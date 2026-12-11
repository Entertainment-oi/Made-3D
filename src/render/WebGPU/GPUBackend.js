import {
  createGPUContext,
  GPUPipelineCache,
  GLOBAL_UNIFORM_BYTES,
} from './GPUDevice.js';
import { GPUResources } from './GPUResources.js';
import { GPUOutline } from './GPUOutline.js';
import { SHADOW_WGSL, SKY_WGSL } from '../../shaders/WGSL/builtin.js';
import { SSAA_ACCUM_WGSL, SSAA_RESOLVE_WGSL } from '../../shaders/WGSL/compute.js';
import {
  s2l,
  remapProjZeroToOne,
  mapTopology,
  resolveWgslTemplate,
  getTexMask,
  writeObjectUniforms,
  packGlobalUniforms,
  runComputeSculptBrushTask,
} from './GPUBackendHelpers.js';

function mat4Det3Sign(e) {
  if (!e) return 1;
  const det = e[0] * (e[5] * e[10] - e[9] * e[6])
    - e[4] * (e[1] * e[10] - e[9] * e[2])
    + e[8] * (e[1] * e[6] - e[5] * e[2]);
  return det < 0 ? -1 : 1;
}

function getSkinnedDominantBoneIndex(mesh) {
  const geo = mesh?.geometry;
  if (!geo) return 0;
  if (Number.isInteger(geo._domBoneIdx)) return geo._domBoneIdx;
  const si = geo.attributes?.skinIndex?.array;
  const sw = geo.attributes?.skinWeight?.array;
  let best = 0;
  if (si && sw && si.length >= 4 && sw.length >= 4) {
    let bestW = -1;
    const vCount = Math.min((si.length / 4) | 0, (sw.length / 4) | 0);
    const step = Math.max(1, Math.floor(vCount / 32));
    for (let i = 0; i < vCount; i += step) {
      const o = i * 4;
      for (let j = 0; j < 4; j++) {
        const w = sw[o + j];
        if (w > bestW) {
          bestW = w;
          best = Math.max(0, Math.round(si[o + j]) | 0);
        }
      }
    }
  }
  geo._domBoneIdx = best;
  return best;
}

function resolveEffectiveSide(side, mesh, instanced, skinned) {
  if (instanced || (side !== 'front' && side !== 'back') || !mesh) return side;
  let sign = 1;
  if (mesh.isSkinnedMesh && mesh.skeleton?.bones?.length) {
    const skel = mesh.skeleton;
    const bm = skel.boneMatrices;
    const bi = Math.min(skel.bones.length - 1, Math.max(0, getSkinnedDominantBoneIndex(mesh)));
    const bindDet = mat4Det3Sign(mesh.bindMatrix?.elements);
    if (bm && bm.length >= (bi + 1) * 16) {
      const o = bi * 16;
      const bDet = bm[o] * (bm[o + 5] * bm[o + 10] - bm[o + 9] * bm[o + 6])
        - bm[o + 4] * (bm[o + 1] * bm[o + 10] - bm[o + 9] * bm[o + 2])
        + bm[o + 8] * (bm[o + 1] * bm[o + 6] - bm[o + 5] * bm[o + 2]);
      sign = (bDet < 0 ? -1 : 1) * bindDet;
    } else {
      sign = mat4Det3Sign(mesh.matrixWorld?.elements);
    }
  } else if (mesh.matrixWorld?.elements) {
    sign = mat4Det3Sign(mesh.matrixWorld.elements);
  }
  if (sign < 0) return side === 'front' ? 'back' : 'front';
  return side;
}

export class GPUBackend {
  constructor(renderer, gpuCtx, opts = {}) {
    this.type = 'webgpu';
    this.renderer = renderer;
    this.adapter = gpuCtx.adapter;
    this.device = gpuCtx.device;
    this.context = gpuCtx.context;
    this.presentationFormat = gpuCtx.presentationFormat;
    this.alphaMode = gpuCtx.alphaMode;
    this._antialias = opts.antialias !== undefined ? Boolean(opts.antialias) : true;
    this.supportsNativeSsaa = true;
    this._lost = false;

    this.pipes = new GPUPipelineCache(this.device, this.presentationFormat);
    this.res = new GPUResources(this);
    this.outline = new GPUOutline();

    this.globalUniformBuf = this.device.createBuffer({
      size: GLOBAL_UNIFORM_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this._globalCpu = new Float32Array(GLOBAL_UNIFORM_BYTES >> 2);
    this._nm = new Float32Array(9);
    this._scratch = new Float32Array(16 * 256);
    this._projRemap = new Float32Array(16);
    this._shadowRemap = new Float32Array(16);
    this._shadowFaceRemaps = Array.from({ length: 6 }, () => new Float32Array(16));
    this._isPointShadow = false;
    this._pointShadowUniformBufs = null;
    this._pointShadowGroup0s = null;

    // Dummy shadow texture for Group 0 when shadows are inactive
    this._dummyShadowTex = this.device.createTexture({
      size: [1, 1, 1],
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this._dummyShadowView = this._dummyShadowTex.createView();
    this._dummyShadowSamp = this.device.createSampler({ compare: 'less-equal' });

    // Dummy black 1x1 environment texture for Group 0 when scene.environment is null
    this._dummyEnvTex = this.device.createTexture({
      size: [1, 1, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.device.queue.writeTexture(
      { texture: this._dummyEnvTex },
      new Uint8Array([0, 0, 0, 255]),
      { bytesPerRow: 4 },
      [1, 1, 1]
    );
    this._dummyEnvView = this._dummyEnvTex.createView();
    this._dummyEnvSamp = this.device.createSampler({
      addressModeU: 'repeat',
      addressModeV: 'clamp-to-edge',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
    });

    this._group0Cache = new Map();
    this.group0BindGroup = this._createGroup0(
      this._dummyShadowView,
      this._dummyShadowSamp,
      this._dummyEnvView,
      this._dummyEnvSamp
    );

    this._pendingDraws = [];
    this._shadowDraws = [];
    this._activeShadow = null;
    this._skipShadowPass = false;
    this._clearRGB = [0, 0, 0];
    this._activeRt = null;
    this.currentSwapView = null;
    this.supportsOffscreenCapture = typeof document !== 'undefined';
    this._recCanvas = null;
    this._recContext = null;
    this._recTex = null;
    this._recTexView = null;
    this._recReadBuf = null;
    this._recTexInfo = null;
    this._recRgbaBuf = null;
    this._offscreenCapture = null;
    this._ssaaAccumPipe = null;
    this._ssaaResolvePipes = new Map();
    this._ssaaParamsBuf = null;
    this._ssaaResolveBuf = null;
    this._ssaaParamsF32 = new Float32Array(4);

    if (this.device.lost) {
      this.device.lost.then((info) => {
        if (info && info.reason === 'destroyed') return;
        this._lost = true;
        renderer.contextLost = true;
        if (renderer.onContextLost) renderer.onContextLost();
      });
    }
  }

  static async create(renderer, opts = {}) {
    const gpuCtx = await createGPUContext(renderer.domElement, opts);
    return new GPUBackend(renderer, gpuCtx, opts);
  }

  _createGroup0(shadowView, shadowSamp, envView, envSamp) {
    if (!shadowView._m3dId) shadowView._m3dId = ++GPUBackend._nextId;
    if (!shadowSamp._m3dId) shadowSamp._m3dId = ++GPUBackend._nextId;
    if (!envView._m3dId) envView._m3dId = ++GPUBackend._nextId;
    if (!envSamp._m3dId) envSamp._m3dId = ++GPUBackend._nextId;
    const key = `${shadowView._m3dId}|${shadowSamp._m3dId}|${envView._m3dId}|${envSamp._m3dId}`;
    let bg = this._group0Cache.get(key);
    if (bg) return bg;
    bg = this.device.createBindGroup({
      layout: this.pipes.group0Layout,
      entries: [
        { binding: 0, resource: { buffer: this.globalUniformBuf } },
        { binding: 1, resource: shadowView },
        { binding: 2, resource: shadowSamp },
        { binding: 3, resource: envView },
        { binding: 4, resource: envSamp },
      ],
    });
    if (this._group0Cache.size >= 64) this._group0Cache.clear();
    this._group0Cache.set(key, bg);
    return bg;
  }

  isContextLost() {
    return this._lost;
  }

  _ensureOffscreenReadbackResources(w, h) {
    const info = this._recTexInfo;
    if (info && info.w === w && info.h === h && this._recTex && this._recReadBuf) {
      return info;
    }
    if (this._recTex) { try { this._recTex.destroy(); } catch (_) {} this._recTex = null; }
    if (this._recReadBuf) { try { this._recReadBuf.destroy(); } catch (_) {} this._recReadBuf = null; }
    const bytesPerRow = Math.ceil((w * 4) / 256) * 256;
    this._recTex = this.device.createTexture({
      label: 'M3D_VideoOffscreenTex',
      size: [w, h, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    this._recTexView = this._recTex.createView();
    this._recReadBuf = this.device.createBuffer({
      label: 'M3D_VideoReadbackBuf',
      size: bytesPerRow * h,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    this._recTexInfo = { w, h, bytesPerRow, readBuf: this._recReadBuf };
    return this._recTexInfo;
  }

  beginOffscreenCapture(w, h, opts = {}) {
    if (this._lost) return false;
    try {
      const ssaaCount = Math.max(1, Math.min(16, Math.round(opts?.supersample || 1)));
      if (opts && opts.pixelReadback) {
        this._ensureOffscreenReadbackResources(w, h);
        this._offscreenCapture = { w, h, pixelReadback: true, ssaaCount, passIdx: 0 };
        return true;
      }
      if (typeof document === 'undefined') return false;
      if (!this._recCanvas) {
        this._recCanvas = document.createElement('canvas');
        this._recContext = this._recCanvas.getContext('webgpu');
        if (!this._recContext) {
          this._recCanvas = null;
          return false;
        }
        this._recContext.configure({
          device: this.device,
          format: this.presentationFormat,
          alphaMode: this.alphaMode,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        });
      }
      if (this._recCanvas.width !== w) this._recCanvas.width = w;
      if (this._recCanvas.height !== h) this._recCanvas.height = h;
      this._offscreenCapture = { w, h, pixelReadback: false, ssaaCount, passIdx: 0 };
      return true;
    } catch (_) {
      this._offscreenCapture = null;
      return false;
    }
  }

  beginSsaaPass(passIdx, count) {
    if (this._offscreenCapture) {
      this._offscreenCapture.passIdx = passIdx;
      this._offscreenCapture.ssaaCount = Math.max(1, Math.round(count || 1));
    }
  }

  endOffscreenCapture() {
    const off = this._offscreenCapture;
    this._offscreenCapture = null;
    this.currentSwapView = null;
    if (off && (off.ssaaCount > 1 || (off.w * off.h > 2048 * 2048 && !off.pixelReadback))) {
      if (this.res && typeof this.res.disposeRecCaptureExtras === 'function') {
        this.res.disposeRecCaptureExtras();
      }
    }
  }

  getCaptureCanvas() {
    return this._offscreenCapture && !this._offscreenCapture.pixelReadback && this._recCanvas
      ? this._recCanvas
      : this.renderer.domElement;
  }

  async readOffscreenRgba() {
    const info = this._recTexInfo;
    if (!info || !info.readBuf || this._lost) return null;
    const { w, h, bytesPerRow, readBuf } = info;
    await readBuf.mapAsync(GPUMapMode.READ);
    try {
      const mapped = new Uint8Array(readBuf.getMappedRange());
      const tightRow = w * 4;
      const total = tightRow * h;
      if (!this._recRgbaBuf || this._recRgbaBuf.byteLength !== total) {
        this._recRgbaBuf = new Uint8Array(total);
      }
      if (bytesPerRow === tightRow) {
        this._recRgbaBuf.set(mapped.subarray(0, total));
      } else {
        for (let y = 0; y < h; y++) {
          this._recRgbaBuf.set(mapped.subarray(y * bytesPerRow, y * bytesPerRow + tightRow), y * tightRow);
        }
      }
      return { data: this._recRgbaBuf, width: w, height: h };
    } finally {
      try { if (readBuf.mapState === 'mapped') readBuf.unmap(); } catch (_) {}
    }
  }

  async waitForGpu(timeoutMs = 1000) {
    if (this._lost || !this.device || !this.device.queue || typeof this.device.queue.onSubmittedWorkDone !== 'function') {
      return;
    }
    let timer = 0;
    try {
      await Promise.race([
        this.device.queue.onSubmittedWorkDone(),
        new Promise((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
        }),
      ]);
    } catch (_) {
      // ignorar si el dispositivo se perdió durante la espera
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  getCapabilities() {
    const lim = this.device.limits || {};
    const maxTextureSize = lim.maxTextureDimension2D || 8192;
    const maxRenderbufferSize = maxTextureSize;
    return {
      backend: 'webgpu',
      maxTextureSize,
      maxRenderbufferSize,
      maxViewportWidth: maxTextureSize,
      maxViewportHeight: maxTextureSize,
      maxRenderWidth: maxTextureSize,
      maxRenderHeight: maxTextureSize,
    };
  }

  getShadowMapSize(light) {
    if (!light || !light.shadow) return 0;
    const caps = this.getCapabilities();
    const cap = Math.min(caps.maxTextureSize, 4096);
    const base = light.shadow.mapSize || 1024;
    const scale = light.shadow.autoQuality === false ? 1 : (this.renderer.shadowScale || 1);
    return Math.max(64, Math.min(cap, Math.round(base * scale)));
  }

  prepareRenderTarget(rt) {
    this.res.getTarget(rt);
  }

  _remapProjZeroToOne(m, out) {
    return remapProjZeroToOne(m, out);
  }

  _writeObjectUniforms(mesh, slot, skin, morph) {
    writeObjectUniforms(mesh, slot, skin, morph, this.res, this._nm);
  }

  _mapTopology(mode) {
    return mapTopology(mode);
  }

  _bindVertexAndDraw(pass, slotNames, gg, geo, mode, instBuf, instCount, trackStats = true) {
    const r = this.renderer;
    for (let s = 0; s < slotNames.length; s++) {
      const name = slotNames[s];
      if (name === 'instance') {
        pass.setVertexBuffer(s, instBuf);
      } else {
        pass.setVertexBuffer(s, gg.buffers[name].buf);
      }
    }

    if (mode === 'wireframe') {
      const w = this.res.getWire(gg, geo);
      if (w.count > 0) {
        pass.setIndexBuffer(w.buf, 'uint32');
        pass.drawIndexed(w.count, instCount);
        if (trackStats) {
          r.info.calls++; r.info.drawn++;
          if (instBuf) r.info.instances += instCount;
          r.info.lines += (w.count / 2) * instCount;
        }
      }
      return;
    }

    if (mode === 'lineLoop' || mode === 'line_loop') {
      const lw = this.res.getLineLoop(gg, geo);
      if (lw.count > 0) {
        pass.setIndexBuffer(lw.buf, 'uint32');
        pass.drawIndexed(lw.count, instCount);
        if (trackStats) {
          r.info.calls++; r.info.drawn++;
          if (instBuf) r.info.instances += instCount;
          r.info.lines += (lw.count / 2) * instCount;
        }
      }
      return;
    }

    if (gg.indexed) {
      pass.setIndexBuffer(gg.indexBuf, gg.indexFormat);
      pass.drawIndexed(gg.count, instCount);
    } else {
      pass.draw(gg.count, instCount);
    }

    if (trackStats) {
      r.info.calls++; r.info.drawn++;
      if (instBuf) r.info.instances += instCount;
      if (mode === 'triangles') r.info.triangles += (gg.count / 3) * instCount;
      else if (mode === 'lines') r.info.lines += (gg.count / 2) * instCount;
      else if (mode === 'lineStrip' || mode === 'line_strip') r.info.lines += Math.max(0, gg.count - 1) * instCount;
    }
  }

  _prepareInstancedMain(mesh, gg) {
    const r = this.renderer, res = this.res, device = this.device;
    const attr = mesh.instanceMatrix, a = attr.array;
    const total = Math.min(mesh.count, (a.length / 16) | 0);
    const ig = res.ensureInstanced(mesh, attr);
    let n = total, full = true;

    if (mesh.cullInstances && mesh.frustumCulled && mesh.material.frustumCulled !== false) {
      if (this._scratch.length < total * 16) this._scratch = new Float32Array(total * 16);
      const s = this._scratch, f = r._frustum;
      const mw = mesh.matrixWorld, me = mw.elements, ms = mw.getMaxScale();
      const bs = mesh.geometry.getBoundingSphere(), cx = bs.center.x, cy = bs.center.y, cz = bs.center.z, rad = bs.radius * ms;
      n = 0;
      for (let i = 0; i < total; i++) {
        const o = i * 16;
        const ix = a[o] * cx + a[o + 4] * cy + a[o + 8] * cz + a[o + 12];
        const iy = a[o + 1] * cx + a[o + 5] * cy + a[o + 9] * cz + a[o + 13];
        const iz = a[o + 2] * cx + a[o + 6] * cy + a[o + 10] * cz + a[o + 14];
        const wx = me[0] * ix + me[4] * iy + me[8] * iz + me[12];
        const wy = me[1] * ix + me[5] * iy + me[9] * iz + me[13];
        const wz = me[2] * ix + me[6] * iy + me[10] * iz + me[14];
        const s0 = a[o] * a[o] + a[o + 1] * a[o + 1] + a[o + 2] * a[o + 2];
        const s1 = a[o + 4] * a[o + 4] + a[o + 5] * a[o + 5] + a[o + 6] * a[o + 6];
        const s2 = a[o + 8] * a[o + 8] + a[o + 9] * a[o + 9] + a[o + 10] * a[o + 10];
        if (f.intersectsSphere(wx, wy, wz, rad * Math.sqrt(Math.max(s0, s1, s2)))) {
          const w = n * 16;
          for (let k = 0; k < 16; k++) s[w + k] = a[o + k];
          n++;
        }
      }
      full = n === total;
      r.info.culled += total - n;
    }
    if (n === 0) return null;

    if (full) {
      if (ig.version !== attr.version || ig.attr !== attr) {
        if (ig.byteLength < a.byteLength) {
          ig.buf.destroy();
          ig.buf = device.createBuffer({ size: a.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
          ig.byteLength = a.byteLength;
        }
        device.queue.writeBuffer(ig.buf, 0, a, 0, total * 16);
        ig.attr = attr; ig.version = attr.version;
      }
      return { buf: ig.buf, count: total };
    }

    const needBytes = n * 16 * 4;
    if (!ig.culledBuf || ig.culledByteLength < needBytes) {
      if (ig.culledBuf) ig.culledBuf.destroy();
      ig.culledBuf = device.createBuffer({
        size: Math.max(needBytes, a.byteLength),
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
      ig.culledByteLength = Math.max(needBytes, a.byteLength);
    }
    device.queue.writeBuffer(ig.culledBuf, 0, this._scratch, 0, n * 16);
    return { buf: ig.culledBuf, count: n };
  }

  _ensurePointShadowResources() {
    if (this._pointShadowUniformBufs && this._pointShadowGroup0s) return;
    this._pointShadowUniformBufs = [];
    this._pointShadowGroup0s = [];
    for (let f = 0; f < 6; f++) {
      const buf = this.device.createBuffer({
        size: GLOBAL_UNIFORM_BYTES,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      const bg = this.device.createBindGroup({
        layout: this.pipes.group0Layout,
        entries: [
          { binding: 0, resource: { buffer: buf } },
          { binding: 1, resource: this._dummyShadowView },
          { binding: 2, resource: this._dummyShadowSamp },
          { binding: 3, resource: this._dummyEnvView },
          { binding: 4, resource: this._dummyEnvSamp },
        ],
      });
      this._pointShadowUniformBufs.push(buf);
      this._pointShadowGroup0s.push(bg);
    }
  }

  renderShadowMap(light, casters, lightVP) {
    const r = this.renderer, res = this.res, device = this.device;
    const sm = res.getShadowMap(light);
    if (Array.isArray(lightVP) && lightVP.length === 6) {
      this._isPointShadow = true;
      for (let f = 0; f < 6; f++) {
        this._remapProjZeroToOne(lightVP[f].elements, this._shadowFaceRemaps[f]);
      }
    } else {
      this._isPointShadow = false;
      this._remapProjZeroToOne(lightVP.elements, this._shadowRemap);
    }

    this._shadowDraws.length = 0;
    for (let ci = 0; ci < casters.length; ci++) {
      const mesh = casters[ci];
      const inst = !!mesh.isInstancedMesh;
      const skin = r._isGpuSkin(mesh);
      const morph = r._hasMorph(mesh);
      if (skin) mesh.skeleton.updateOnce(r._frame);
      else if (mesh.isSkinnedMesh && mesh.autoUpdateSkin) {
        if (mesh.skeleton) mesh.skeleton.update();
        mesh.updateSkinnedVertices();
      }
      const gg = res.getGeometry(mesh.geometry);
      let instBuf = null, instCount = 1;
      if (inst) {
        const attr = mesh.instanceMatrix, a = attr.array;
        const total = Math.min(mesh.count, (a.length / 16) | 0);
        if (total <= 0) continue;
        const ig = res.ensureInstanced(mesh, attr);
        if (ig.version !== attr.version || ig.attr !== attr) {
          if (ig.byteLength < a.byteLength) {
            ig.buf.destroy();
            ig.buf = device.createBuffer({ size: a.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
            ig.byteLength = a.byteLength;
          }
          device.queue.writeBuffer(ig.buf, 0, a, 0, total * 16);
          ig.attr = attr; ig.version = attr.version;
        }
        instBuf = ig.buf;
        instCount = total;
      }
      const m = mesh.material;
      const alphaTest = Boolean(m && (m.alphaTest > 0 || m.softCutout));
      let shadowDefs = null;
      let shadowTexMask = 0;
      if (alphaTest) {
        const baseDefs = typeof m.getDefines === 'function' ? m.getDefines() : {};
        shadowDefs = { USE_ALPHATEST: 1 };
        if (baseDefs.USE_MAP) {
          shadowDefs.USE_MAP = 1;
          shadowTexMask = 1;
        }
        if (baseDefs.USE_MAP_UV1) shadowDefs.USE_MAP_UV1 = 1;
        if (baseDefs.USE_COLOR) shadowDefs.USE_COLOR = 1;
      }
      this._shadowDraws.push({ mesh, gg, inst, skin, morph, instBuf, instCount, alphaTest, shadowDefs, shadowTexMask });
    }

    this._activeShadow = sm;
    this._skipShadowPass = false;
    return { texture: sm.texture, matrix: lightVP, size: sm.size };
  }

  reuseShadowMap(light, lightVP) {
    const sm = this.res.getShadowMap(light);
    if (Array.isArray(lightVP) && lightVP.length === 6) {
      this._isPointShadow = true;
      for (let f = 0; f < 6; f++) {
        this._remapProjZeroToOne(lightVP[f].elements, this._shadowFaceRemaps[f]);
      }
    } else {
      this._isPointShadow = false;
      this._remapProjZeroToOne(lightVP.elements, this._shadowRemap);
    }
    this._shadowDraws.length = 0;
    this._activeShadow = sm;
    this._skipShadowPass = true;
    return { texture: sm.texture, matrix: lightVP, size: sm.size };
  }

  beginMainPass(clearRGB, rt) {
    this._clearRGB = clearRGB;
    this._activeRt = rt || null;
    this._pendingDraws.length = 0;
    this.res.beginFrame();
    if (!this._activeShadow && this._shadowDraws.length) this._shadowDraws.length = 0;
  }

  _resolveWgslTemplate(material) {
    return resolveWgslTemplate(material);
  }

  _getTexMask(material, defs) {
    return getTexMask(material, defs);
  }

  drawItem(item) {
    const r = this.renderer, res = this.res;
    const mesh = item.mesh, m = item.material;
    const instanced = !!mesh.isInstancedMesh;
    const skin = r._isGpuSkin(mesh);
    const morph = r._hasMorph(mesh);

    if (!skin && mesh.isSkinnedMesh && mesh.autoUpdateSkin && mesh._cpuSkinFrame !== r._frame) {
      if (mesh.skeleton) mesh.skeleton.update();
      mesh.updateSkinnedVertices();
      mesh._cpuSkinFrame = r._frame;
    }

    const gg = res.getGeometry(mesh.geometry);
    let instBuf = null, instCount = 1;
    if (instanced) {
      const prep = this._prepareInstancedMain(mesh, gg);
      if (!prep) return;
      instBuf = prep.buf;
      instCount = prep.count;
    }

    const objSlot = res.objArena.alloc();
    this._writeObjectUniforms(mesh, objSlot, skin, morph, gg);
    const boneBuf = skin ? res.getBoneBuffer(mesh.skeleton) : res.dummyBoneBuf;
    const morphBuf = morph ? res.getMorphData(mesh.geometry).buf : res.dummyMorphBuf;
    const bg1 = res.getGroup1BindGroup(objSlot.slabIdx, objSlot.buffer, boneBuf, morphBuf);

    m.updateUniforms();
    const matSlot = res.matArena.alloc();
    res.writeMaterialUniforms(m, matSlot);

    const baseDefs = m.getDefines();
    const fog = r._fogOn && m.fog !== false;
    const neutral = Boolean(r.neutralLighting && m.lit);
    const noDetail = r._detailMapsOn === false;
    const shadow = !neutral && r._shadowOn && m.lit && m.receiveShadow !== false && mesh.receiveShadow !== false;
    const defs = Object.assign({}, baseDefs);
    if (noDetail) {
      delete defs.USE_NORMALMAP;
      delete defs.USE_NORMALMAP_UV1;
      delete defs.USE_AOMAP;
      delete defs.USE_AOMAP_UV1;
      delete defs.USE_ROUGHNESSMAP;
      delete defs.USE_ROUGHNESSMAP_UV1;
      delete defs.USE_METALNESSMAP;
      delete defs.USE_METALNESSMAP_UV1;
      delete defs.USE_MRMAP;
      delete defs.USE_MRMAP_UV1;
    }
    if (fog) defs.USE_FOG = 1;
    if (shadow) defs.USE_SHADOW = 1;
    if (skin) defs.USE_SKINNING = 1;
    if (morph) defs.USE_MORPH = 1;
    if (neutral) defs.USE_NEUTRAL = 1;
    const alphaPass = item.alphaPass || 'all';
    if (alphaPass === 'core') {
      defs.USE_ALPHATEST = 1;
      defs.USE_ALPHA_CORE = 1;
      delete defs.USE_ALPHA_FRINGE;
    } else if (alphaPass === 'fringe') {
      defs.USE_ALPHATEST = 1;
      defs.USE_ALPHA_FRINGE = 1;
      delete defs.USE_ALPHA_CORE;
    }

    const texMask = this._getTexMask(m, defs);
    const bg2 = res.getGroup2BindGroup(m, texMask, matSlot);

    this._pendingDraws.push({
      mesh, material: m, gg, instanced, skin, morph, noDetail, defs, texMask,
      alphaPass,
      objOffset: objSlot.dynamicOffset, bg1,
      matOffset: matSlot.dynamicOffset, bg2,
      instBuf, instCount,
    });
  }

  _uploadGlobals() {
    packGlobalUniforms(this);
  }

  endMainPass() {
    const r = this.renderer, res = this.res, device = this.device;

    // Alocar slots de ObjectUniforms para sombras dentro del mismo arena de este frame
    const shadowPrepared = [];
    if (this._activeShadow && !this._skipShadowPass && this._shadowDraws.length) {
      for (let i = 0; i < this._shadowDraws.length; i++) {
        const sd = this._shadowDraws[i];
        const objSlot = res.objArena.alloc();
        this._writeObjectUniforms(sd.mesh, objSlot, sd.skin, sd.morph, sd.gg);
        const boneBuf = sd.skin ? res.getBoneBuffer(sd.mesh.skeleton) : res.dummyBoneBuf;
        const morphBuf = sd.morph ? res.getMorphData(sd.mesh.geometry).buf : res.dummyMorphBuf;
        const bg1 = res.getGroup1BindGroup(objSlot.slabIdx, objSlot.buffer, boneBuf, morphBuf);
        let bg2 = null;
        let matOffset = 0;
        if (sd.alphaTest && sd.mesh.material) {
          const smat = sd.mesh.material;
          if (typeof smat.updateUniforms === 'function') smat.updateUniforms();
          const matSlot = res.matArena.alloc();
          res.writeMaterialUniforms(smat, matSlot);
          bg2 = res.getGroup2BindGroup(smat, sd.shadowTexMask, matSlot);
          matOffset = matSlot.dynamicOffset;
        }
        shadowPrepared.push({ ...sd, objOffset: objSlot.dynamicOffset, bg1, matOffset, bg2 });
      }
    }

    this._uploadGlobals();
    if (this._activeShadow && !this._skipShadowPass && this._isPointShadow) {
      this._ensurePointShadowResources();
      for (let f = 0; f < 6; f++) {
        this._globalCpu.set(this._shadowFaceRemaps[f], 32);
        device.queue.writeBuffer(this._pointShadowUniformBufs[f], 0, this._globalCpu);
      }
    }
    res.flushArenas();

    const enc = device.createCommandEncoder({ label: 'M3D_Frame' });

    const issueShadowPass = (sm, bg0, loadOp, vpX, vpY, vpW, vpH) => {
      const sPass = enc.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: {
          view: sm.view,
          depthClearValue: 1.0,
          depthLoadOp: loadOp,
          depthStoreOp: 'store',
        },
      });
      sPass.setViewport(vpX, vpY, vpW, vpH, 0, 1);
      sPass.setBindGroup(0, bg0);
      for (let i = 0; i < shadowPrepared.length; i++) {
        const sd = shadowPrepared[i];
        const defs = sd.shadowDefs ? Object.assign({}, sd.shadowDefs) : {};
        if (sd.skin) defs.USE_SKINNING = 1;
        if (sd.morph) defs.USE_MORPH = 1;
        const ai = sd.gg.attrInfo;
        const rawSide = sd.mesh.material ? sd.mesh.material.side : 'front';
        const effSide = resolveEffectiveSide(rawSide, sd.mesh, sd.inst, sd.skin);
        const cullMode = effSide === 'double' ? 'none' : (effSide === 'back' ? 'front' : 'back');
        const hasAt = Boolean(sd.alphaTest);
        const cacheKey = `shadow|${sd.inst ? 1 : 0}|${sd.skin ? 1 : 0}|${sd.morph ? 1 : 0}|${hasAt ? 1 : 0}|${sd.shadowTexMask || 0}|${defs.USE_MAP_UV1 ? 1 : 0}|${defs.USE_COLOR ? 1 : 0}|${cullMode}|${ai.hasNormal ? 1 : 0}|${ai.hasUv ? 1 : 0}|${ai.colorSize}|${ai.hasUv1 ? 1 : 0}`;
        const pipeEntry = this.pipes.getRenderPipeline({
          cacheKey,
          wgslTemplate: SHADOW_WGSL,
          defines: defs,
          instanced: sd.inst,
          srgb: false,
          custom: false,
          texMask: hasAt ? (sd.shadowTexMask || 0) : 0,
          attrInfo: ai,
          topology: 'triangle-list',
          cullMode,
          blendMode: 'none',
          depthTest: true,
          depthWrite: true,
          colorFormat: null,
          depthFormat: 'depth24plus',
          hasFragment: hasAt,
          layoutOverride: hasAt ? null : this.pipes.shadowPipelineLayout,
        });
        sPass.setPipeline(pipeEntry.pipeline);
        sPass.setBindGroup(1, sd.bg1, [sd.objOffset]);
        if (hasAt && sd.bg2) sPass.setBindGroup(2, sd.bg2, [sd.matOffset]);
        this._bindVertexAndDraw(sPass, pipeEntry.slotNames, sd.gg, sd.mesh.geometry, 'triangles', sd.instBuf, sd.instCount, false);
      }
      sPass.end();
    };

    // Pase de sombras (si está activo y no se reutilizó del mismo cuadro)
    if (this._activeShadow && !this._skipShadowPass) {
      const sm = this._activeShadow;
      if (this._isPointShadow) {
        for (let f = 0; f < 6; f++) {
          const col = f % 3;
          const row = (f / 3) | 0;
          const x0 = Math.floor((col * sm.size) / 3);
          const x1 = Math.floor(((col + 1) * sm.size) / 3);
          const y0 = Math.floor((row * sm.size) / 2);
          const y1 = Math.floor(((row + 1) * sm.size) / 2);
          issueShadowPass(sm, this._pointShadowGroup0s[f], f === 0 ? 'clear' : 'load', x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
        }
      } else {
        issueShadowPass(sm, this.group0BindGroup, 'clear', 0, 0, sm.size, sm.size);
      }
    }

    // Group 0 con el shadow map y el mapa de entorno activos para el pase principal
    const sView = this._activeShadow ? this._activeShadow.view : this._dummyShadowView;
    const sSamp = this._activeShadow ? this._activeShadow.sampler : this._dummyShadowSamp;
    let eView = this._dummyEnvView;
    let eSamp = this._dummyEnvSamp;
    const envTexForG0 = (r._globals.uEnvHasMap > 0.5 && r._globals.uEnvMap)
      ? r._globals.uEnvMap
      : (r._skyOn && r._skyEnv ? r._skyEnv : null);
    if (envTexForG0) {
      const envRes = res.getTextureResource(envTexForG0);
      eView = envRes.view || this._dummyEnvView;
      eSamp = envRes.sampler || this._dummyEnvSamp;
    }
    const g0 = this._createGroup0(sView, sSamp, eView, eSamp);

    const rt = this._activeRt;
    const off = this._offscreenCapture;
    const ssaa = !rt && off && off.ssaaCount > 1 ? off : null;
    let dstView = null, dstColorFormat = this.presentationFormat;
    let colorView, depthView, colorFormat, depthFormat, w, h;
    if (rt) {
      const t = res.getTarget(rt);
      colorView = t.view;
      depthView = t.depthView;
      colorFormat = t.format;
      depthFormat = rt.depthBuffer ? 'depth24plus' : null;
      w = t.w; h = t.h;
      this.currentSwapView = null;
    } else {
      if (off && off.pixelReadback && this._recTexView) {
        dstView = this._recTexView;
        w = off.w;
        h = off.h;
        dstColorFormat = 'rgba8unorm';
        depthFormat = 'depth24plus';
        this.currentSwapView = null;
      } else if (ssaa && ssaa.passIdx < ssaa.ssaaCount - 1) {
        dstView = null;
        w = Math.max(1, off.w);
        h = Math.max(1, off.h);
        dstColorFormat = this.presentationFormat;
        depthFormat = 'depth24plus';
        this.currentSwapView = null;
      } else {
        const targetCtx = off && this._recContext ? this._recContext : this.context;
        const swapTex = targetCtx.getCurrentTexture();
        const swapView = swapTex.createView();
        this.currentSwapView = off ? null : swapView;
        dstView = swapView;
        w = Math.max(1, swapTex.width || (off ? off.w : r.domElement.width));
        h = Math.max(1, swapTex.height || (off ? off.h : r.domElement.height));
        dstColorFormat = this.presentationFormat;
        depthFormat = 'depth24plus';
      }

      if (ssaa && typeof res.getSsaaTargets === 'function') {
        const ssaaTargets = res.getSsaaTargets(w, h);
        colorView = ssaaTargets.sampleView;
        colorFormat = 'rgba8unorm';
      } else {
        colorView = dstView;
        colorFormat = dstColorFormat;
      }
      depthView = off ? res.getRecDepthView(w, h) : res.getMainDepthView(w, h);
    }

    const isLargeMobile = Boolean(r.isMobile) && (w * h > 3_700_000);
    const allowLiveMsaa = r._quality === 'high' || (r._quality === 'auto' && !r.isMobile);
    const wantMsaa =
      !rt &&
      this._antialias !== false &&
      (off ? !(ssaa && ssaa.ssaaCount >= 4 && isLargeMobile) : allowLiveMsaa);

    let sampleCount = 1;
    let msaa = null;
    if (wantMsaa && typeof res.getMsaaViews === 'function') {
      msaa = res.getMsaaViews(off ? 'rec' : 'main', w, h, colorFormat, depthFormat, 4);
      if (msaa) {
        sampleCount = 4;
        if (msaa.depthView) depthView = msaa.depthView;
      }
    }

    // Solo convertir clearColor a lineal si el target/swapchain es -srgb o es un RenderTarget en modo sRGB
    const isSrgbFormat = typeof colorFormat === 'string' && colorFormat.endsWith('-srgb');
    const clearLin = (isSrgbFormat || !!rt) && r._colorSpace === 'srgb';
    const c = this._clearRGB;
    const clearValue = clearLin
      ? { r: s2l(c[0]), g: s2l(c[1]), b: s2l(c[2]), a: 1.0 }
      : { r: c[0], g: c[1], b: c[2], a: 1.0 };

    const passDesc = {
      colorAttachments: [sampleCount > 1
        ? {
            view: msaa.colorView,
            resolveTarget: colorView,
            loadOp: 'clear',
            clearValue,
            storeOp: 'discard',
          }
        : {
            view: colorView,
            loadOp: 'clear',
            clearValue,
            storeOp: 'store',
          }],
    };
    if (depthFormat) {
      passDesc.depthStencilAttachment = {
        view: depthView,
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: sampleCount > 1 ? 'discard' : 'store',
      };
    }

    const pass = enc.beginRenderPass(passDesc);
    pass.setViewport(0, 0, w, h, 0, 1);
    pass.setBindGroup(0, g0);

    const srgb = r._colorSpace === 'srgb' && !rt && !isSrgbFormat;
    const inputSrgb = r._colorSpace === 'srgb' && !rt;
    if (r._skyOn) {
      const skyEntry = this.pipes.getSkyPipeline({
        wgslTemplate: SKY_WGSL,
        srgb,
        colorFormat,
        depthFormat,
        sampleCount,
      });
      pass.setPipeline(skyEntry.pipeline);
      pass.draw(3, 1, 0, 0);
      r.info.calls++;
    }
    let lastPipe = null;

    const issueDraw = (d, side, mode, topology, blendMode, effDepthWrite) => {
      const m = d.material;
      const ai = d.gg.attrInfo;
      const effSide = resolveEffectiveSide(side, d.mesh, d.instanced, d.skin);
      const cullMode = effSide === 'double' ? 'none' : (effSide === 'back' ? 'front' : 'back');
      const passTag = d.defs.USE_ALPHA_CORE ? 'AC' : (d.defs.USE_ALPHA_FRINGE ? 'AF' : 'A0');
      const cacheKey = `${m.programKey}|${d.instanced ? 1 : 0}|${srgb ? 1 : 0}|${inputSrgb ? 1 : 0}|${d.defs.USE_FOG ? 1 : 0}|${d.defs.USE_SHADOW ? 1 : 0}|${d.defs.USE_NEUTRAL ? 1 : 0}|${d.noDetail ? 0 : 1}|${d.skin ? 1 : 0}|${d.morph ? 1 : 0}|${passTag}|${d.texMask}|${ai.hasNormal ? 1 : 0}|${ai.hasUv ? 1 : 0}|${ai.colorSize}|${ai.hasUv1 ? 1 : 0}|${topology}|${cullMode}|${blendMode}|${m.depthTest ? 1 : 0}|${effDepthWrite ? 1 : 0}|${colorFormat}|${depthFormat || 'none'}|ms${sampleCount}`;
      const { template, custom } = this._resolveWgslTemplate(m);
      const pipeDefs = inputSrgb && !srgb ? { ...d.defs, INPUT_SRGB: 1 } : d.defs;

      const pipeEntry = this.pipes.getRenderPipeline({
        cacheKey,
        wgslTemplate: template,
        defines: pipeDefs,
        instanced: d.instanced,
        srgb,
        custom,
        texMask: d.texMask,
        attrInfo: ai,
        topology,
        cullMode,
        blendMode,
        depthTest: m.depthTest,
        depthWrite: effDepthWrite,
        colorFormat,
        depthFormat,
        sampleCount,
      });

      if (lastPipe !== pipeEntry.pipeline) {
        pass.setPipeline(pipeEntry.pipeline);
        lastPipe = pipeEntry.pipeline;
      }
      pass.setBindGroup(1, d.bg1, [d.objOffset]);
      pass.setBindGroup(2, d.bg2, [d.matOffset]);
      this._bindVertexAndDraw(pass, pipeEntry.slotNames, d.gg, d.mesh.geometry, mode, d.instBuf, d.instCount, true);
    };

    for (let i = 0; i < this._pendingDraws.length; i++) {
      const d = this._pendingDraws[i];
      const m = d.material, mesh = d.mesh;
      const mode = mesh.drawMode || (m.wireframe ? 'wireframe' : 'triangles');
      const topology = this._mapTopology(mode);
      const alphaPass = d.alphaPass || 'all';
      const blendMode = alphaPass === 'core'
        ? 'none'
        : alphaPass === 'fringe'
          ? (m.blending || 'normal')
          : (m.transparent ? m.blending : 'none');
      const effDepthWrite = alphaPass === 'core' ? true : alphaPass === 'fringe' ? false : m.depthWrite;
      const isTransparentPass = alphaPass === 'fringe' || (alphaPass !== 'core' && m.transparent);

      if (mode !== 'triangles') {
        issueDraw(d, 'front', mode, topology, blendMode, effDepthWrite);
      } else if (isTransparentPass && m.side === 'double' && m.twoPass !== false) {
        issueDraw(d, 'back', mode, topology, blendMode, effDepthWrite);
        issueDraw(d, 'front', mode, topology, blendMode, effDepthWrite);
      } else {
        issueDraw(d, m.side, mode, topology, blendMode, effDepthWrite);
      }
    }

    pass.end();
    if (ssaa && typeof res.getSsaaTargets === 'function') {
      const ssaaTargets = res.getSsaaTargets(w, h);
      this._encodeSsaaPasses(enc, ssaaTargets, ssaa, dstView, dstColorFormat, w, h, srgb);
    }
    if (
      this._offscreenCapture &&
      this._offscreenCapture.pixelReadback &&
      this._recTex &&
      this._recTexInfo &&
      !rt &&
      (!ssaa || ssaa.passIdx >= ssaa.ssaaCount - 1)
    ) {
      const info = this._recTexInfo;
      if (info.readBuf && info.readBuf.mapState === 'unmapped') {
        enc.copyTextureToBuffer(
          { texture: this._recTex },
          { buffer: info.readBuf, bytesPerRow: info.bytesPerRow, rowsPerImage: info.h },
          [info.w, info.h, 1]
        );
      }
    }
    device.queue.submit([enc.finish()]);
    this._activeShadow = null;
    this._skipShadowPass = false;
    this._shadowDraws.length = 0;
    this._pendingDraws.length = 0;
  }

  _encodeSsaaPasses(enc, targets, ssaa, dstView, dstColorFormat, w, h, sampleIsSrgb) {
    const device = this.device;
    if (!this._ssaaAccumPipe) {
      const mod = this.pipes.getShaderModule(SSAA_ACCUM_WGSL);
      this._ssaaAccumPipe = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module: mod, entryPoint: 'vs_main' },
        fragment: {
          module: mod,
          entryPoint: 'fs_main',
          targets: [{
            format: 'rgba16float',
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
            },
          }],
        },
        primitive: { topology: 'triangle-list' },
      });
    }
    if (!this._ssaaParamsBuf) {
      this._ssaaParamsBuf = device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
    }
    this._ssaaParamsF32[0] = 1 / Math.max(1, ssaa.ssaaCount);
    this._ssaaParamsF32[1] = sampleIsSrgb ? 1.0 : 0.0;
    this._ssaaParamsF32[2] = 0;
    this._ssaaParamsF32[3] = 0;
    device.queue.writeBuffer(this._ssaaParamsBuf, 0, this._ssaaParamsF32);

    const accumBg = device.createBindGroup({
      layout: this._ssaaAccumPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: targets.sampleView },
        { binding: 1, resource: { buffer: this._ssaaParamsBuf } },
      ],
    });
    const accumPass = enc.beginRenderPass({
      colorAttachments: [{
        view: targets.accumView,
        loadOp: ssaa.passIdx === 0 ? 'clear' : 'load',
        clearValue: { r: 0, g: 0, b: 0, a: 0 },
        storeOp: 'store',
      }],
    });
    accumPass.setViewport(0, 0, w, h, 0, 1);
    accumPass.setPipeline(this._ssaaAccumPipe);
    accumPass.setBindGroup(0, accumBg);
    accumPass.draw(3, 1, 0, 0);
    accumPass.end();

    if (ssaa.passIdx >= ssaa.ssaaCount - 1 && dstView) {
      let resolvePipe = this._ssaaResolvePipes.get(dstColorFormat);
      if (!resolvePipe) {
        const mod = this.pipes.getShaderModule(SSAA_RESOLVE_WGSL);
        resolvePipe = device.createRenderPipeline({
          layout: 'auto',
          vertex: { module: mod, entryPoint: 'vs_main' },
          fragment: {
            module: mod,
            entryPoint: 'fs_main',
            targets: [{ format: dstColorFormat }],
          },
          primitive: { topology: 'triangle-list' },
        });
        this._ssaaResolvePipes.set(dstColorFormat, resolvePipe);
      }
      if (!this._ssaaResolveBuf) {
        this._ssaaResolveBuf = device.createBuffer({
          size: 16,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
      }
      const dstIsSrgb = typeof dstColorFormat === 'string' && dstColorFormat.endsWith('-srgb');
      const encodeSrgb = this.renderer._colorSpace === 'srgb' && !dstIsSrgb;
      this._ssaaParamsF32[0] = encodeSrgb ? 1.0 : 0.0;
      this._ssaaParamsF32[1] = 0;
      this._ssaaParamsF32[2] = 0;
      this._ssaaParamsF32[3] = 0;
      device.queue.writeBuffer(this._ssaaResolveBuf, 0, this._ssaaParamsF32);

      const resolveBg = device.createBindGroup({
        layout: resolvePipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: targets.accumView },
          { binding: 1, resource: { buffer: this._ssaaResolveBuf } },
        ],
      });
      const resolvePass = enc.beginRenderPass({
        colorAttachments: [{
          view: dstView,
          loadOp: 'clear',
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
          storeOp: 'store',
        }],
      });
      resolvePass.setViewport(0, 0, w, h, 0, 1);
      resolvePass.setPipeline(resolvePipe);
      resolvePass.setBindGroup(0, resolveBg);
      resolvePass.draw(3, 1, 0, 0);
      resolvePass.end();
    }
  }

  renderOutline(params) {
    this.outline.render(this, params);
  }

  async runComputeSculptBrush(positionsArray, normalsArray, params) {
    return runComputeSculptBrushTask(this, positionsArray, normalsArray, params);
  }

  copyCanvasTo2D(outCanvas, w, h, opts = {}) {
    const src = this._offscreenCapture && this._recCanvas ? this._recCanvas : this.renderer.domElement;
    const dw = src.width || w;
    const dh = src.height || h;
    if (outCanvas.width !== w) outCanvas.width = w;
    if (outCanvas.height !== h) outCanvas.height = h;
    const opaque = opts.opaque !== false && this.alphaMode === 'opaque';
    const ctx = outCanvas._m3dCtx2d || (outCanvas._m3dCtx2d = (
      outCanvas.getContext('2d', opaque ? { alpha: false } : undefined) ||
      outCanvas.getContext('2d')
    ));
    if (ctx) {
      if (!opaque) ctx.clearRect(0, 0, w, h);
      ctx.drawImage(src, 0, 0, dw, dh, 0, 0, w, h);
    }
  }

  dispose() {
    this._offscreenCapture = null;
    this.currentSwapView = null;
    this._recContext = null;
    this._recCanvas = null;
    if (this._recTex) { try { this._recTex.destroy(); } catch (_) {} this._recTex = null; }
    if (this._recReadBuf) { try { this._recReadBuf.destroy(); } catch (_) {} this._recReadBuf = null; }
    if (this._ssaaParamsBuf) { try { this._ssaaParamsBuf.destroy(); } catch (_) {} this._ssaaParamsBuf = null; }
    if (this._ssaaResolveBuf) { try { this._ssaaResolveBuf.destroy(); } catch (_) {} this._ssaaResolveBuf = null; }
    this._ssaaAccumPipe = null;
    if (this._ssaaResolvePipes) this._ssaaResolvePipes.clear();
    this._recTexView = null;
    this._recTexInfo = null;
    this._recRgbaBuf = null;
    this.globalUniformBuf.destroy();
    if (this._pointShadowUniformBufs) {
      for (const b of this._pointShadowUniformBufs) { try { b.destroy(); } catch (_) {} }
      this._pointShadowUniformBufs = null;
      this._pointShadowGroup0s = null;
    }
    this._dummyShadowTex.destroy();
    if (this._dummyEnvTex) this._dummyEnvTex.destroy();
    this._group0Cache.clear();
    if (this.outline && typeof this.outline.dispose === 'function') this.outline.dispose(this);
    this.pipes.clear();
    this.res.disposeAll();
    try { this.device.destroy(); } catch (_) {}
    this._lost = true;
  }
}

GPUBackend._nextId = 0;
