import { Mat4 } from '../math/Mat4.js';
import { Vec3 } from '../math/Vec3.js';
import { Frustum } from './Frustum.js';
import { Texture } from '../textures/Texture.js';
import { PerspectiveCamera } from '../cameras/Camera.js';
import { RenderTarget } from './RenderTarget.js';
import { GL2Backend } from './WebGL2/GL2Backend.js';
import {
  MAX_DIR,
  MAX_POINT,
  MAX_SPOT,
  _POINT_SHADOW_FACES,
  cmpOpaque,
  cmpTransparent,
  s2l,
  detectMobile,
  getSkyHorizonSrgb,
  buildLightView,
  computePointShadowMatrices,
  computeLightMatrix,
  disposeRenderObject,
  detectMirrorPlane,
  computeWorldMirrorPlane,
  detectWorldMirrorPlane,
  computeMirrorParallaxRadius,
  buildReflectionMatrix,
  applyObliqueNearPlane,
} from './rendererHelpers.js';

const _RGSS_4 = [
  [-0.125, -0.375],
  [0.375, -0.125],
  [-0.375, 0.125],
  [0.125, 0.375],
];

function _halton(index, base) {
  let result = 0;
  let f = 1 / base;
  let i = index;
  while (i > 0) {
    result += f * (i % base);
    i = Math.floor(i / base);
    f /= base;
  }
  return result;
}

export function getSsaaJitterSamples(count) {
  const n = Math.max(1, Math.min(16, Math.round(count || 1)));
  if (n <= 1) return [[0, 0]];
  if (n === 4) return _RGSS_4;
  const pts = new Array(n);
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    const x = _halton(i + 1, 2) - 0.5;
    const y = _halton(i + 1, 3) - 0.5;
    pts[i] = [x, y];
    sx += x;
    sy += y;
  }
  const mx = sx / n;
  const my = sy / n;
  for (let i = 0; i < n; i++) {
    pts[i][0] -= mx;
    pts[i][1] -= my;
  }
  return pts;
}

export class Renderer {
  /**
   * opts: { canvas, backend: 'webgl2'|'webgpu'|'auto', quality: 'auto'|'high'|'medium'|'low',
   *         colorSpace: 'srgb'|'linear', antialias, alpha, pixelRatio, targetFps, shadowScale }
   */
  constructor(opts = {}) {
    this.domElement = opts.canvas || document.createElement('canvas');
    this.isMobile = detectMobile();
    this.targetFps = opts.targetFps || 60;
    this.clearColor = [0, 0, 0];
    this.contextLost = false;
    this.onContextLost = null;
    this.onContextRestored = null;
    this._colorSpace = opts.colorSpace || 'srgb';
    this.info = {
      backend: 'webgl2',
      calls: 0,
      triangles: 0,
      lines: 0,
      drawn: 0,
      culled: 0,
      instances: 0,
      pixelRatio: 1,
      fps: 0,
      shadowMapSize: 0,
      memory: { geometries: 0, textures: 0, programs: 0, instanceBuffers: 0 },
    };

    this._quality = opts.quality || 'auto';
    this._ratioOverride = opts.pixelRatio;
    this._shadowScaleOverride = opts.shadowScale;
    this.shadowScale = 1;

    this._frustum = new Frustum();
    this._viewProj = new Mat4();
    this._pool = [];
    this._poolN = 0;
    this._opaque = [];
    this._transparent = [];
    this._casters = [];
    this._afterRender = [];
    this._frame = 0;
    this._epoch = 0;
    this._cam = null;
    this._ve = null;
    this._t0 = performance.now();
    this._last = 0;
    this._ema = 0;
    this._cool = 0;
    this._ceil = Infinity;
    this._n = 0;
    this._target = 1000 / this.targetFps;

    const el = this.domElement;
    this._w = el.clientWidth || el.width || 300;
    this._h = el.clientHeight || el.height || 150;
    this._style = !opts.canvas;
    this._styled = false;
    this._rt = null;

    this._globals = {
      uView: null,
      uProjection: null,
      uTime: 0,
      uCameraPos: new Float32Array(3),
      uAmbient: new Float32Array(3),
      uDirColor: new Float32Array(MAX_DIR * 3),
      uDirDir: new Float32Array(MAX_DIR * 3),
      uDirCount: 0,
      uPointPos: new Float32Array(MAX_POINT * 3),
      uPointColor: new Float32Array(MAX_POINT * 3),
      uPointDist: new Float32Array(MAX_POINT),
      uPointDecay: new Float32Array(MAX_POINT),
      uPointCount: 0,
      uSpotPos: new Float32Array(MAX_SPOT * 3),
      uSpotDir: new Float32Array(MAX_SPOT * 3),
      uSpotColor: new Float32Array(MAX_SPOT * 3),
      uSpotDist: new Float32Array(MAX_SPOT),
      uSpotDecay: new Float32Array(MAX_SPOT),
      uSpotCosOuter: new Float32Array(MAX_SPOT),
      uSpotCosInner: new Float32Array(MAX_SPOT),
      uSpotCount: 0,
      uFogColor: new Float32Array(3),
      uFogNear: 0,
      uFogFar: 0,
      uFogDensity: 0,
      uShadowMap: null,
      uShadowMatrix: new Mat4(),
      uShadowBias: 0,
      uShadowRadius: 1.25,
      uShadowStrength: 1,
      uShadowLight: -1,
      uShadowNear: 0.15,
      uShadowFar: 35,
      uEnvMap: null,
      uEnvIntensity: 1,
      uEnvHasMap: 0,
      uEnvMaxMip: 0,
      uEnvGain: 1,
      uEnvSH: new Float32Array(27),
    };
    this._envShVec4 = new Float32Array(36);
    this._pointShadowVPs = Array.from({ length: 6 }, () => new Mat4());
    this._shadowRange = { near: 0.15, far: 35 };
    this._dummyBlackTex = new Texture(null, {
      mipmaps: [{ data: new Uint8Array([0, 0, 0, 255]), width: 1, height: 1 }],
      width: 1,
      height: 1,
      colorSpace: 'linear',
      flipY: false,
      wrapS: 'repeat',
      wrapT: 'clamp',
      minFilter: 'linear',
      magFilter: 'linear',
    });
    this._globals.uEnvMap = this._dummyBlackTex;
    this._nDir = 0;
    this._nPoint = 0;
    this._nSpot = 0;
    this._fogOn = false;
    this._skyOn = false;
    this._skyEnv = null;
    this._skyPreset = 'none';
    this._shadowOn = false;
    this._shadowLightIndex = -1;
    this._shadowLight = null;
    this._lastShadowInfo = null;
    this._lastRenderToCanvasRenderedViewport = false;
    this._lockedCaptureSize = null;
    this._renderingReflection = false;
    this._invertFaceCulling = false;
    this._reflectionExcludeMesh = null;
    this._mirrorTargets = new Map();
    this._mirrorCam = null;
    this._mirrorReflMat = new Mat4();
    this._mirrorReflWorld = new Mat4();
    this._mirrorCenter = [0, 0, 0];
    this._mirrorEye = new Vec3();
    this._mirrorTarget = new Vec3();
    this._mirrorUp = new Vec3();
    this.neutralLighting = Boolean(opts.neutralLighting);
    this.shadowsEnabled = opts.shadowsEnabled !== undefined ? Boolean(opts.shadowsEnabled) : true;
    this.detailMapsEnabled = opts.detailMapsEnabled !== undefined ? Boolean(opts.detailMapsEnabled) : true;
    this._detailMapsOn = this.detailMapsEnabled;
    this.backend = null;

    if (!opts._deferBackend) {
      const req = (opts.backend || 'webgl2').toLowerCase();
      if (req === 'webgpu') {
        throw new Error('Made3D: WebGPU se inicializa de forma asíncrona. Usa `await Renderer.create({ ...opts, backend: "webgpu" })`.');
      }
      this.backend = new GL2Backend(this, opts);
      this.info.backend = this.backend.type;
      this.setQuality(this._quality);
    }
  }

  static async create(opts = {}) {
    const pref = (opts.backend || 'auto').toLowerCase();
    const renderer = new Renderer({ ...opts, _deferBackend: true });

    const tryWebGPU = async () => {
      if (typeof navigator === 'undefined' || !navigator.gpu) {
        throw new Error('Made3D: este navegador no expone navigator.gpu (WebGPU).');
      }
      const { GPUBackend } = await import('./WebGPU/GPUBackend.js');
      return GPUBackend.create(renderer, opts);
    };

    if (pref === 'webgpu') {
      renderer.backend = await tryWebGPU();
    } else if (pref === 'webgl2') {
      renderer.backend = new GL2Backend(renderer, opts);
    } else {
      try {
        renderer.backend = await tryWebGPU();
      } catch (gpuErr) {
        try {
          renderer.backend = new GL2Backend(renderer, opts);
        } catch (glErr) {
          throw new Error(
            `Made3D: no se pudo inicializar WebGPU ni WebGL2 (${gpuErr?.message || gpuErr}; ${glErr?.message || glErr}).`
          );
        }
      }
    }

    renderer.info.backend = renderer.backend.type;
    renderer.setQuality(renderer._quality);
    return renderer;
  }

  static isWebGPUSupported() {
    return typeof navigator !== 'undefined' && Boolean(navigator.gpu);
  }

  get gl() { return this.backend && this.backend.gl ? this.backend.gl : null; }
  get device() { return this.backend && this.backend.device ? this.backend.device : null; }
  get backendType() { return this.backend ? this.backend.type : 'webgl2'; }
  get isWebGPU() { return this.backendType === 'webgpu'; }
  get isWebGL2() { return this.backendType === 'webgl2'; }
  get _frameId() { return this._frame; }

  isContextLost() {
    return this.contextLost || !this.backend || this.backend.isContextLost();
  }

  async waitForGpu(timeoutMs) {
    if (this.isContextLost() || !this.backend || typeof this.backend.waitForGpu !== 'function') return;
    await this.backend.waitForGpu(timeoutMs);
  }

  async readOffscreenRgba() {
    if (this.isContextLost() || !this.backend || typeof this.backend.readOffscreenRgba !== 'function') {
      return null;
    }
    return this.backend.readOffscreenRgba();
  }

  setRenderTarget(rt) {
    this._rt = rt || null;
    if (rt && this.backend) this.backend.prepareRenderTarget(rt);
    return this;
  }
  get renderTarget() { return this._rt; }

  getCapabilities() {
    if (this.backend) return this.backend.getCapabilities();
    return {
      backend: 'none',
      maxTextureSize: 4096,
      maxRenderbufferSize: 4096,
      maxViewportWidth: 4096,
      maxViewportHeight: 4096,
      maxRenderWidth: 4096,
      maxRenderHeight: 4096,
    };
  }

  clampRenderSize(width, height, opts = {}) {
    const caps = this.getCapabilities();
    const minSize = Math.max(1, Math.round(opts.minSize || 1));
    const maxOpt = opts.maxSize > 0 ? opts.maxSize : Infinity;
    const maxTex = caps.maxTextureSize > 0 ? caps.maxTextureSize : Infinity;
    const rbCap = opts.depthBuffer === false ? Infinity : (caps.maxRenderbufferSize > 0 ? caps.maxRenderbufferSize : maxTex);
    const vpW = opts.forTarget ? Infinity : (caps.maxViewportWidth > 0 ? caps.maxViewportWidth : maxTex);
    const vpH = opts.forTarget ? Infinity : (caps.maxViewportHeight > 0 ? caps.maxViewportHeight : maxTex);
    const capW = Math.max(minSize, Math.min(maxTex, rbCap, vpW, maxOpt));
    const capH = Math.max(minSize, Math.min(maxTex, rbCap, vpH, maxOpt));

    const reqW = Math.round(Number(width) || 1);
    const reqH = Math.round(Number(height) || 1);
    let w = Math.max(minSize, Math.min(capW, reqW));
    let h = Math.max(minSize, Math.min(capH, reqH));

    if (opts.preserveAspect && (reqW > capW || reqH > capH)) {
      const scale = Math.min(capW / Math.max(1, reqW), capH / Math.max(1, reqH));
      w = Math.max(minSize, Math.floor(reqW * scale));
      h = Math.max(minSize, Math.floor(reqH * scale));
    }
    if (opts.even) {
      w = Math.max(2, w - (w % 2));
      h = Math.max(2, h - (h % 2));
    }
    return {
      width: w,
      height: h,
      clamped: w !== reqW || h !== reqH,
      maxWidth: capW,
      maxHeight: capH,
      capabilities: caps,
    };
  }

  get quality() { return this._quality; }
  setQuality(q) {
    this._quality = q;
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    let max;
    switch (q) {
      case 'high': max = Math.min(dpr, 3); break;
      case 'medium': max = Math.min(dpr, 1.5); break;
      case 'low': max = Math.min(dpr, 1) * 0.75; break;
      default: max = this.isMobile ? Math.min(dpr, 1.5) : Math.min(dpr, 2);
    }
    if (this._shadowScaleOverride !== undefined) {
      this.shadowScale = this._shadowScaleOverride;
    } else {
      switch (q) {
        case 'high': this.shadowScale = 2; break;
        case 'medium': this.shadowScale = 1; break;
        case 'low': this.shadowScale = 0.5; break;
        default: this.shadowScale = this.isMobile ? 0.5 : 1;
      }
    }
    if (this._ratioOverride) max = this._ratioOverride;
    this.maxPixelRatio = max;
    this.minPixelRatio = Math.min(0.6, max);
    this.adaptive = q === 'auto';
    this._ceil = Infinity;
    this._target = 1000 / this.targetFps;
    this._n = 0;
    this._ema = 0;
    this._cool = 0;
    this._dropFrom = null;
    this.pixelRatio = max;
    this._resize();
  }

  get colorSpace() { return this._colorSpace; }
  set colorSpace(v) {
    if (v !== this._colorSpace) {
      this._colorSpace = v;
      this._epoch++;
    }
  }

  setSize(w, h, updateStyle = true) {
    this._w = w;
    this._h = h;
    this._style = updateStyle;
    if (!updateStyle && this._styled && this.domElement.style) {
      this.domElement.style.width = '';
      this.domElement.style.height = '';
      this._styled = false;
    }
    this._resize();
  }
  get aspect() { return this._w / this._h; }

  beginRecordingSession(width, height) {
    if (this.backend && this.backend.supportsOffscreenCapture) {
      this._lockedCaptureSize = null;
      return false;
    }
    const clamped = this.clampRenderSize(width || this._w || 1920, height || this._h || 1080, {
      minSize: 2,
      even: true,
    });
    this._lockedCaptureSize = { width: clamped.width, height: clamped.height };
    const c = this.domElement;
    if (c.width !== clamped.width) c.width = clamped.width;
    if (c.height !== clamped.height) c.height = clamped.height;
    return true;
  }

  endRecordingSession() {
    if (!this._lockedCaptureSize) return;
    this._lockedCaptureSize = null;
    this._resize();
  }

  _resize() {
    const c = this.domElement;
    if (this._lockedCaptureSize) {
      if (c.width !== this._lockedCaptureSize.width) c.width = this._lockedCaptureSize.width;
      if (c.height !== this._lockedCaptureSize.height) c.height = this._lockedCaptureSize.height;
      this.info.pixelRatio = this.pixelRatio;
      return;
    }
    const nw = Math.max(1, Math.floor(this._w * this.pixelRatio));
    const nh = Math.max(1, Math.floor(this._h * this.pixelRatio));
    if (c.width !== nw) c.width = nw;
    if (c.height !== nh) c.height = nh;
    if (this._style && c.style) {
      c.style.width = this._w + 'px';
      c.style.height = this._h + 'px';
      this._styled = true;
    }
    this.info.pixelRatio = this.pixelRatio;
  }

  _adapt() {
    const now = performance.now();
    let dt = 0;
    if (this._last) {
      dt = now - this._last;
      if (dt > 0 && dt < 2000) {
        this._ema = this._ema ? this._ema * 0.85 + dt * 0.15 : dt;
        this._n++;
        this.info.fps = Math.max(1, Math.round(1000 / this._ema));
      }
    }
    this._last = now;
    if (!this.adaptive || dt >= 250 || this._n < 60 || ++this._cool < 45) return;
    const target = this._target;
    if (this._ema > target * 1.3) {
      if (this.pixelRatio > this.minPixelRatio) {
        if (this._dropFrom === null) this._dropFrom = this.pixelRatio;
        this._ceil = this.pixelRatio - 0.01;
        this.pixelRatio = Math.max(this.minPixelRatio, this.pixelRatio - 0.15);
        this._cool = 0;
        this._resize();
      } else {
        this._target = this._ema;
        this._ceil = this.minPixelRatio;
        this._cool = 0;
        this._dropFrom = null;
      }
    } else if (this._ema < target * 1.08 && this.pixelRatio < Math.min(this.maxPixelRatio, this._ceil)) {
      this.pixelRatio = Math.min(this.maxPixelRatio, this._ceil, this.pixelRatio + 0.1);
      this._cool = 0;
      this._resize();
    }
  }

  render(scene, camera, opts = {}) {
    if (this.isContextLost()) return;
    if (!opts._reflectionPass) {
      scene.updateMatrixWorld();
      if (!opts.preserveCameraMatrices) {
        if (!camera.parent) camera.updateMatrixWorld();
        camera.updateViewMatrix();
      }
      if (!this._renderingReflection && opts.renderReflections !== false) {
        this._renderMirrorReflections(scene, camera, opts);
      }
    } else {
      scene.updateMatrixWorld();
      if (!opts.preserveCameraMatrices) {
        if (!camera.parent) camera.updateMatrixWorld();
        camera.updateViewMatrix();
      }
    }

    const info = this.info;
    if (!opts.skipAdapt && !opts._reflectionPass) this._adapt();
    info.calls = 0;
    info.triangles = 0;
    info.lines = 0;
    info.drawn = 0;
    info.culled = 0;
    info.instances = 0;
    this._frame++;

    this._viewProj.multiplyMatrices(camera.projectionMatrix, camera.viewMatrix);
    this._frustum.setFromMatrix(this._viewProj);
    this._ve = camera.viewMatrix.elements;

    const ce = camera.matrixWorld.elements;
    const g = this._globals;
    g.uView = camera.viewMatrix.elements;
    g.uProjection = camera.projectionMatrix.elements;
    g.uCameraPos[0] = ce[12];
    g.uCameraPos[1] = ce[13];
    g.uCameraPos[2] = ce[14];
    g.uTime = typeof opts.time === 'number' && Number.isFinite(opts.time)
      ? opts.time
      : (performance.now() - this._t0) / 1000;
    g.uAmbient[0] = g.uAmbient[1] = g.uAmbient[2] = 0;
    this._nDir = 0;

    this._cam = camera;
    this._poolN = 0;
    this._opaque.length = 0;
    this._transparent.length = 0;
    this._casters.length = 0;
    this._afterRender.length = 0;
    this._nPoint = 0;
    this._nSpot = 0;
    this._shadowLightIndex = -1;
    this._shadowLight = null;
    this._collect(scene);
    if (this.neutralLighting) {
      g.uAmbient[0] = g.uAmbient[1] = g.uAmbient[2] = 1;
      g.uDirCount = 0;
      g.uPointCount = 0;
      g.uSpotCount = 0;
      this._nDir = 0;
      this._nPoint = 0;
      this._nSpot = 0;
      this._shadowLightIndex = -1;
      this._shadowLight = null;
    } else {
      g.uDirCount = this._nDir;
      g.uPointCount = this._nPoint;
      g.uSpotCount = this._nSpot;
    }

    const skyOn = scene.backgroundMode === 'sky';
    const skyEnv = skyOn ? (scene.environment || null) : null;
    const skyPreset = skyEnv?.userData?.ibl?.preset || scene.environmentPreset || 'none';
    this._skyOn = skyOn;
    this._skyEnv = skyEnv;
    this._skyPreset = skyPreset;

    const fog = scene.fog;
    this._fogOn = !!fog;
    if (fog) {
      if (skyOn) {
        const horiz = this._getSkyHorizonSrgb(skyEnv);
        g.uFogColor[0] = horiz[0];
        g.uFogColor[1] = horiz[1];
        g.uFogColor[2] = horiz[2];
      } else {
        g.uFogColor[0] = fog.color.r;
        g.uFogColor[1] = fog.color.g;
        g.uFogColor[2] = fog.color.b;
      }
      g.uFogNear = fog.near || 0;
      g.uFogFar = fog.far || 0;
      g.uFogDensity = fog.density || 0;
    }

    const useDetailMaps =
      opts.detailMapsEnabled !== undefined ? Boolean(opts.detailMapsEnabled) : this.detailMapsEnabled !== false;
    this._detailMapsOn = useDetailMaps;

    this._shadowOn = false;
    info.shadowMapSize = 0;
    if (useDetailMaps && this._shadowLightIndex >= 0 && this._shadowLight) {
      let sm = null;
      const isPointShadow = this._shadowLight.type === 'point' || this._shadowLight.isPointLight;
      const prevShadow = this._lastShadowInfo;
      if (
        opts.reuseShadowMap &&
        prevShadow &&
        prevShadow.scene === scene &&
        prevShadow.light === this._shadowLight &&
        prevShadow.frame === this._frame - 1 &&
        Boolean(prevShadow.isPoint) === Boolean(isPointShadow) &&
        prevShadow.size === this.getShadowMapSize(this._shadowLight) &&
        typeof this.backend.reuseShadowMap === 'function'
      ) {
        this._shadowRange.near = prevShadow.near;
        this._shadowRange.far = prevShadow.far;
        sm = this.backend.reuseShadowMap(
          this._shadowLight,
          isPointShadow ? prevShadow.lightVPs : prevShadow.lightVP
        );
        if (sm) prevShadow.frame = this._frame;
      } else {
        const lightVP = this._lightMatrix(this._shadowLight);
        sm = this.backend.renderShadowMap(this._shadowLight, this._casters, lightVP);
        if (sm) {
          if (!this._lastShadowInfo) {
            this._lastShadowInfo = {
              scene,
              light: this._shadowLight,
              frame: this._frame,
              isPoint: false,
              size: 0,
              near: 0.15,
              far: 35,
              lightVP: new Mat4(),
              lightVPs: Array.from({ length: 6 }, () => new Mat4()),
            };
          }
          this._lastShadowInfo.scene = scene;
          this._lastShadowInfo.light = this._shadowLight;
          this._lastShadowInfo.frame = this._frame;
          this._lastShadowInfo.isPoint = Boolean(isPointShadow);
          this._lastShadowInfo.size = sm.size || this.getShadowMapSize(this._shadowLight);
          this._lastShadowInfo.near = this._shadowRange.near;
          this._lastShadowInfo.far = this._shadowRange.far;
          if (Array.isArray(sm.matrix)) {
            for (let f = 0; f < 6; f++) this._lastShadowInfo.lightVPs[f].copy(sm.matrix[f]);
          } else {
            this._lastShadowInfo.lightVP.copy(sm.matrix);
          }
        } else {
          this._lastShadowInfo = null;
        }
      }
      if (sm) {
        const shCfg = this._shadowLight.shadow || {};
        const isPersp = this._shadowLightIndex >= 4;
        const rawBias = shCfg.bias ?? 0.002;
        this._shadowOn = true;
        info.shadowMapSize = sm.size || 0;
        g.uShadowMap = sm.texture;
        if (Array.isArray(sm.matrix)) g.uShadowMatrix.identity();
        else g.uShadowMatrix.copy(sm.matrix);
        g.uShadowBias = isPersp ? rawBias * 0.22 : rawBias;
        g.uShadowRadius = shCfg.radius ?? 1.25;
        g.uShadowStrength = shCfg.strength ?? 1;
        g.uShadowNear = this._shadowRange.near;
        g.uShadowFar = this._shadowRange.far;
        g.uShadowLight = this._shadowLightIndex;
      }
    } else {
      this._lastShadowInfo = null;
      g.uShadowMap = null;
      g.uShadowLight = -1;
    }

    const envTex = this.neutralLighting ? null : (scene.environment || null);
    if (envTex) {
      g.uEnvMap = envTex;
      g.uEnvHasMap = 1;
      g.uEnvIntensity = scene.environmentIntensity ?? 1.0;
      const ibl = envTex.userData && envTex.userData.ibl ? envTex.userData.ibl : null;
      g.uEnvMaxMip = ibl && typeof ibl.maxMip === 'number'
        ? ibl.maxMip
        : (Array.isArray(envTex.mipmaps) && envTex.mipmaps.length > 1 ? envTex.mipmaps.length - 1 : 6);
      g.uEnvGain = ibl && typeof ibl.gain === 'number' ? ibl.gain : 1.0;
      if (ibl && ibl.sh && ibl.sh.length >= 36) {
        this._envShVec4.set(ibl.sh.subarray(0, 36));
        for (let k = 0; k < 9; k++) {
          g.uEnvSH[k * 3 + 0] = ibl.sh[k * 4 + 0];
          g.uEnvSH[k * 3 + 1] = ibl.sh[k * 4 + 1];
          g.uEnvSH[k * 3 + 2] = ibl.sh[k * 4 + 2];
        }
      } else {
        this._envShVec4.fill(0);
        g.uEnvSH.fill(0);
        this._envShVec4[0] = this._envShVec4[1] = this._envShVec4[2] = 0.45;
        g.uEnvSH[0] = g.uEnvSH[1] = g.uEnvSH[2] = 0.45;
      }
    } else {
      g.uEnvMap = this._dummyBlackTex;
      g.uEnvHasMap = 0;
      g.uEnvIntensity = 0;
      g.uEnvMaxMip = 0;
      g.uEnvGain = 1;
      this._envShVec4.fill(0);
      g.uEnvSH.fill(0);
    }

    const bg = scene.background;
    const c = this.clearColor;
    const clearRGB = bg ? [bg.r, bg.g, bg.b] : [c[0], c[1], c[2]];

    this.backend.beginMainPass(clearRGB, this._rt, opts.targetRect || null);
    if (this._skyOn && typeof this.backend.drawSky === 'function') {
      this.backend.drawSky();
    }
    this._opaque.sort(cmpOpaque);
    this._transparent.sort(cmpTransparent);
    for (let i = 0; i < this._opaque.length; i++) this.backend.drawItem(this._opaque[i]);
    for (let i = 0; i < this._transparent.length; i++) this.backend.drawItem(this._transparent[i]);
    this.backend.endMainPass();

    if (!this._rt && !opts._reflectionPass && this._afterRender.length) {
      for (let i = 0; i < this._afterRender.length; i++) {
        this._afterRender[i].onAfterRender(this, scene, camera);
      }
    }

    for (let i = 0; i < this._poolN; i++) {
      const it = this._pool[i];
      it.mesh = null;
      it.material = null;
      it.alphaPass = 'all';
    }
    this._opaque.length = 0;
    this._transparent.length = 0;
    this._casters.length = 0;
    this._afterRender.length = 0;
    this._cam = null;
  }

  _collectMirrorPairs(obj, out) {
    if (!obj || obj.visible === false) return;
    if (obj.isMesh && obj.geometry && obj.geometry.attributes && obj.geometry.attributes.position && obj.material) {
      if (Array.isArray(obj.material)) {
        for (let i = 0; i < obj.material.length; i++) {
          const m = obj.material[i];
          if (m && m.visible !== false && (m.isMirrorMaterial || m.type === 'mirror')) {
            out.push({ mesh: obj, mat: m });
          }
        }
      } else {
        const m = obj.material;
        if (m.visible !== false && (m.isMirrorMaterial || m.type === 'mirror')) {
          out.push({ mesh: obj, mat: m });
        }
      }
    }
    const ch = obj.children;
    if (ch) {
      for (let i = 0; i < ch.length; i++) this._collectMirrorPairs(ch[i], out);
    }
  }

  _getMirrorTarget(key, w, h) {
    let entry = this._mirrorTargets.get(key);
    if (!entry) {
      const rt = new RenderTarget(w, h, { depthBuffer: true, colorSpace: 'srgb' });
      rt.texture.wrapS = 'clamp';
      rt.texture.wrapT = 'clamp';
      rt.texture.minFilter = 'linear';
      rt.texture.magFilter = 'linear';
      entry = { rt, lastFrame: this._frame };
      this._mirrorTargets.set(key, entry);
    } else {
      entry.rt.setSize(w, h);
      entry.lastFrame = this._frame;
    }
    return entry.rt;
  }

  _renderMirrorReflections(scene, camera, opts = {}) {
    const pairs = [];
    this._collectMirrorPairs(scene, pairs);
    if (!pairs.length) return;

    const ce = camera.matrixWorld.elements;
    const camPos = [ce[12], ce[13], ce[14]];
    const timeVal = typeof opts.time === 'number' && Number.isFinite(opts.time)
      ? opts.time
      : (performance.now() - this._t0) / 1000;
    if (!this._mirrorCam) {
      this._mirrorCam = new PerspectiveCamera(camera.fov || 50, camera.aspect || 1, camera.near || 0.1, camera.far || 500);
    }
    const reflCam = this._mirrorCam;

    const prevRt = this._rt;
    const prevCam = this._cam;
    const prevInvert = this._invertFaceCulling;
    const prevExclude = this._reflectionExcludeMesh;
    const prevShadowInfo = this._lastShadowInfo;
    let renderedAnyShadow = false;

    this._renderingReflection = true;
    try {
      for (let i = 0; i < pairs.length; i++) {
        const { mesh, mat } = pairs[i];
        const geo = mesh.geometry;
        const planeInfo = detectMirrorPlane(geo);
        const worldPlane = detectWorldMirrorPlane(mesh, mat, camPos, planeInfo);
        const reqMode = mat.reflectionMode || 'auto';
        const usePlanar = reqMode === 'planar' || (reqMode === 'auto' && worldPlane.isPlanar);
        const rawRes = Math.max(128, Math.min(2048, Math.round(Number(mat.resolution) || 512)));
        const res = this.isMobile ? Math.min(rawRes, 512) : rawRes;
        const targetKey = `${mesh.id}:${mat.id}:${usePlanar ? 'p' : 'c'}`;

        if (usePlanar) {
          const plane = worldPlane.plane || computeWorldMirrorPlane(mesh, mat, camPos, planeInfo);
          if (!plane) continue;
          if (!worldPlane.isSlab && (mat.side || 'front') === 'front' && plane.facing <= 0) continue;

          const rt = this._getMirrorTarget(targetKey, res, res);
          const bias = Number.isFinite(+mat.clipBias) ? +mat.clipBias : 0.002;
          const R = buildReflectionMatrix(plane.nx, plane.ny, plane.nz, plane.d, this._mirrorReflMat);

          reflCam.viewMatrix.multiplyMatrices(camera.viewMatrix, R);
          reflCam.matrixWorld.multiplyMatrices(R, camera.matrixWorld);
          reflCam.projectionMatrix.copy(camera.projectionMatrix);
          applyObliqueNearPlane(
            reflCam.projectionMatrix,
            reflCam.matrixWorld,
            plane.nx,
            plane.ny,
            plane.nz,
            plane.d + bias
          );

          if (mat._mirrorMatrix && typeof mat._mirrorMatrix.set === 'function') {
            this._mirrorReflWorld.multiplyMatrices(reflCam.projectionMatrix, reflCam.viewMatrix);
            mat._mirrorMatrix.set(this._mirrorReflWorld.elements);
          }
          if (mat._mirrorBounds && typeof mat._mirrorBounds.fill === 'function') {
            mat._mirrorBounds.fill(0);
          }
          mat._mirrorModeCode = 0;

          this._rt = rt;
          this._invertFaceCulling = true;
          this._reflectionExcludeMesh = mesh;
          this._lastShadowInfo = null;
          this.render(scene, reflCam, {
            skipAdapt: true,
            preserveCameraMatrices: true,
            time: timeVal,
            detailMapsEnabled: opts.detailMapsEnabled,
            _reflectionPass: true,
          });
          if (this._shadowOn) renderedAnyShadow = true;
          mat.reflectionMap = rt.texture;
        } else {
          const tile = Math.max(64, Math.min(512, Math.round(res * 0.5)));
          const atlasW = tile * 3;
          const atlasH = tile * 2;
          const rt = this._getMirrorTarget(targetKey, atlasW, atlasH);

          const bs = typeof geo.getBoundingSphere === 'function' ? geo.getBoundingSphere() : mesh.boundingSphere;
          const e = mesh.matrixWorld.elements;
          const c = bs ? bs.center : { x: 0, y: 0, z: 0 };
          const cx = e[0] * c.x + e[4] * c.y + e[8] * c.z + e[12];
          const cy = e[1] * c.x + e[5] * c.y + e[9] * c.z + e[13];
          const cz = e[2] * c.x + e[6] * c.y + e[10] * c.z + e[14];
          const worldRadius = Math.max(0.1, (bs ? bs.radius : 1) * mesh.matrixWorld.getMaxScale());
          const parallaxRadius = computeMirrorParallaxRadius(scene, mesh, cx, cy, cz, worldRadius);

          if (mat._mirrorBounds && mat._mirrorBounds.length >= 4) {
            mat._mirrorBounds[0] = cx;
            mat._mirrorBounds[1] = cy;
            mat._mirrorBounds[2] = cz;
            mat._mirrorBounds[3] = parallaxRadius;
          }

          reflCam.fov = 90;
          reflCam.aspect = 1;
          reflCam.near = Math.max(0.05, camera.near || 0.05);
          reflCam.far = Math.max(40, camera.far || 200);
          reflCam.updateProjection();

          mat._mirrorModeCode = 1;
          this._rt = rt;
          this._invertFaceCulling = false;
          this._reflectionExcludeMesh = mesh;

          for (let f = 0; f < 6; f++) {
            const face = _POINT_SHADOW_FACES[f];
            this._mirrorEye.set(cx, cy, cz);
            this._mirrorTarget.set(cx + face.dir[0], cy + face.dir[1], cz + face.dir[2]);
            this._mirrorUp.set(face.up[0], face.up[1], face.up[2]);
            reflCam.matrixWorld.identity();
            reflCam.matrixWorld.lookAt(this._mirrorEye, this._mirrorTarget, this._mirrorUp);
            const me = reflCam.matrixWorld.elements;
            me[12] = cx;
            me[13] = cy;
            me[14] = cz;
            me[15] = 1;
            reflCam.viewMatrix.copyInverse(reflCam.matrixWorld);

            const col = f % 3;
            const row = (f / 3) | 0;
            const x0 = Math.floor((col * atlasW) / 3);
            const x1 = Math.floor(((col + 1) * atlasW) / 3);
            const y0 = Math.floor((row * atlasH) / 2);
            const y1 = Math.floor(((row + 1) * atlasH) / 2);

            this._lastShadowInfo = null;
            this.render(scene, reflCam, {
              skipAdapt: true,
              preserveCameraMatrices: true,
              time: timeVal,
              detailMapsEnabled: false,
              targetRect: {
                x: x0,
                y: y0,
                w: Math.max(1, x1 - x0),
                h: Math.max(1, y1 - y0),
                load: f > 0,
              },
              _reflectionPass: true,
            });
          }
          mat.reflectionMap = rt.texture;
        }
      }
    } finally {
      this._renderingReflection = false;
      this._rt = prevRt;
      this._cam = prevCam;
      this._invertFaceCulling = prevInvert;
      this._reflectionExcludeMesh = prevExclude;
      this._lastShadowInfo = renderedAnyShadow ? null : prevShadowInfo;
      if (this._mirrorTargets.size > 16) {
        const cutoff = this._frame - 120;
        for (const [k, v] of this._mirrorTargets) {
          if (v.lastFrame < cutoff) {
            v.rt.dispose();
            this._mirrorTargets.delete(k);
          }
        }
      }
    }
  }

  _getSkyHorizonSrgb(envTex) {
    return getSkyHorizonSrgb(envTex);
  }

  _collect(obj) {
    if (!obj.visible) return;
    if (obj.onBeforeRender) obj.onBeforeRender(this, this._cam);
    if (obj.onAfterRender) this._afterRender.push(obj);
    if (obj.isMesh) {
      this._addMesh(obj);
      if (
        obj.castShadow &&
        obj.geometry &&
        obj.geometry.attributes.position &&
        (!obj.material || (obj.material.visible !== false && !(obj.material.transparent && !(obj.material.alphaTest > 0)))) &&
        (!obj.drawMode || obj.drawMode === 'triangles')
      ) {
        this._casters.push(obj);
      }
    } else if (obj.isLight && !this.neutralLighting) {
      this._addLight(obj);
    }
    const ch = obj.children;
    for (let i = 0; i < ch.length; i++) this._collect(ch[i]);
  }

  _addMesh(mesh) {
    if (mesh === this._reflectionExcludeMesh) return;
    const geo = mesh.geometry, mat = mesh.material;
    if (!geo || !mat || mat.visible === false || !geo.attributes.position) return;
    const instanced = !!mesh.isInstancedMesh, e = mesh.matrixWorld.elements;
    let x = e[12], y = e[13], z = e[14];
    const bs = mesh.boundingSphere || (instanced ? null : geo.getBoundingSphere());
    if (this._isGpuSkin(mesh)) {
      const sk = mesh.skeleton;
      sk.updateOnce(this._frame);
      x = sk.center.x; y = sk.center.y; z = sk.center.z;
      if (
        mesh.frustumCulled &&
        mat.frustumCulled !== false &&
        !this._frustum.intersectsSphere(x, y, z, sk.radius + mesh.skinPad * sk.maxScale)
      ) {
        this.info.culled++;
        return;
      }
    } else if (bs) {
      const c = bs.center;
      x = e[0] * c.x + e[4] * c.y + e[8] * c.z + e[12];
      y = e[1] * c.x + e[5] * c.y + e[9] * c.z + e[13];
      z = e[2] * c.x + e[6] * c.y + e[10] * c.z + e[14];
      const morphPad = this._hasMorph(mesh) ? 1.5 : 1;
      if (
        mesh.frustumCulled &&
        mat.frustumCulled !== false &&
        !this._frustum.intersectsSphere(x, y, z, bs.radius * mesh.matrixWorld.getMaxScale() * morphPad)
      ) {
        this.info.culled++;
        return;
      }
    }
    const v = this._ve;
    const depth = -(v[2] * x + v[6] * y + v[10] * z + v[14]);
    const drawMode = mesh.drawMode || (mat.wireframe ? 'wireframe' : 'triangles');
    const pushItem = (alphaPass, queue) => {
      let it = this._pool[this._poolN];
      if (!it) {
        it = { mesh: null, material: null, depth: 0, order: 0, alphaPass: 'all' };
        this._pool.push(it);
      }
      this._poolN++;
      it.mesh = mesh;
      it.material = mat;
      it.order = mesh.renderOrder;
      it.depth = depth;
      it.alphaPass = alphaPass;
      queue.push(it);
    };

    if (mat.softCutout && drawMode === 'triangles') {
      pushItem('core', this._opaque);
      pushItem('fringe', this._transparent);
    } else {
      pushItem('all', mat.transparent ? this._transparent : this._opaque);
    }
  }

  _addLight(l) {
    const g = this._globals, k = l.intensity, c = l.color, srgb = this._colorSpace === 'srgb';
    const r = srgb ? s2l(c.r) : c.r, gg = srgb ? s2l(c.g) : c.g, b = srgb ? s2l(c.b) : c.b;
    if (l.type === 'ambient') {
      g.uAmbient[0] += r * k;
      g.uAmbient[1] += gg * k;
      g.uAmbient[2] += b * k;
    } else if (l.type === 'directional' && this._nDir < MAX_DIR) {
      const e = l.matrixWorld.elements, t = l.target;
      const dx = t.x - e[12], dy = t.y - e[13], dz = t.z - e[14];
      const len = Math.hypot(dx, dy, dz) || 1;
      const o = this._nDir * 3;
      g.uDirDir[o] = dx / len;
      g.uDirDir[o + 1] = dy / len;
      g.uDirDir[o + 2] = dz / len;
      g.uDirColor[o] = r * k;
      g.uDirColor[o + 1] = gg * k;
      g.uDirColor[o + 2] = b * k;
      if (this.shadowsEnabled && l.castShadow && k > 0 && this._shadowLightIndex < 0) {
        this._shadowLightIndex = this._nDir;
        this._shadowLight = l;
      }
      this._nDir++;
    } else if (l.type === 'point' && this._nPoint < MAX_POINT) {
      const e = l.matrixWorld.elements, o = this._nPoint * 3;
      g.uPointPos[o] = e[12];
      g.uPointPos[o + 1] = e[13];
      g.uPointPos[o + 2] = e[14];
      g.uPointColor[o] = r * k;
      g.uPointColor[o + 1] = gg * k;
      g.uPointColor[o + 2] = b * k;
      g.uPointDist[this._nPoint] = l.distance || 0;
      g.uPointDecay[this._nPoint] = l.decay === undefined ? 2 : l.decay;
      if (this.shadowsEnabled && l.castShadow && k > 0 && this._shadowLightIndex < 0) {
        this._shadowLightIndex = 8 + this._nPoint;
        this._shadowLight = l;
      }
      this._nPoint++;
    } else if (l.type === 'spot' && this._nSpot < MAX_SPOT) {
      const e = l.matrixWorld.elements, o = this._nSpot * 3;
      let dx = -e[8], dy = -e[9], dz = -e[10];
      const dlen = Math.hypot(dx, dy, dz) || 1;
      dx /= dlen; dy /= dlen; dz /= dlen;
      const angle = Math.max(0.01, Math.min(Math.PI * 0.495, Number(l.angle ?? Math.PI / 6)));
      const pen = Math.max(0, Math.min(1, Number(l.penumbra ?? 0.3)));
      const cosOuter = Math.cos(angle);
      const cosInner = Math.cos(angle * (1 - pen));
      g.uSpotPos[o] = e[12];
      g.uSpotPos[o + 1] = e[13];
      g.uSpotPos[o + 2] = e[14];
      g.uSpotDir[o] = dx;
      g.uSpotDir[o + 1] = dy;
      g.uSpotDir[o + 2] = dz;
      g.uSpotColor[o] = r * k;
      g.uSpotColor[o + 1] = gg * k;
      g.uSpotColor[o + 2] = b * k;
      g.uSpotDist[this._nSpot] = l.distance || 0;
      g.uSpotDecay[this._nSpot] = l.decay === undefined ? 2 : l.decay;
      g.uSpotCosOuter[this._nSpot] = cosOuter;
      g.uSpotCosInner[this._nSpot] = Math.max(cosOuter + 1e-4, cosInner);
      if (this.shadowsEnabled && l.castShadow && k > 0 && this._shadowLightIndex < 0) {
        this._shadowLightIndex = 4 + this._nSpot;
        this._shadowLight = l;
      }
      this._nSpot++;
    }
  }

  getShadowMapSize(light) {
    return this.backend ? this.backend.getShadowMapSize(light) : 0;
  }

  _buildLightView(ex, ey, ez, tx, ty, tz, upVec) {
    buildLightView(ex, ey, ez, tx, ty, tz, upVec);
  }

  _pointShadowMatrices(light) {
    return computePointShadowMatrices(light, this._shadowRange, this._pointShadowVPs);
  }

  _lightMatrix(light) {
    return computeLightMatrix(light, this._shadowRange, this._pointShadowVPs);
  }

  _hasMorph(mesh) {
    const inf = mesh.morphTargetInfluences;
    const ma = mesh.geometry && mesh.geometry.morphAttributes;
    return !!(inf && inf.length > 0 && ma && ma.position && ma.position.length > 0);
  }

  _isGpuSkin(mesh) {
    if (!mesh.isSkinnedMesh || !mesh.gpuSkinning || mesh.isInstancedMesh) return false;
    const sk = mesh.skeleton, a = mesh.geometry && mesh.geometry.attributes;
    return !!(sk && sk.bones.length && a && a.skinIndex && a.skinWeight);
  }

  renderOutline(params) {
    if (!this.isContextLost() && this.backend && typeof this.backend.renderOutline === 'function') {
      this.backend.renderOutline(params);
    }
  }

  async runComputeSculptBrush(positionsArray, normalsArray, params) {
    if (!this.isWebGPU || !this.backend || typeof this.backend.runComputeSculptBrush !== 'function') {
      return null;
    }
    return this.backend.runComputeSculptBrush(positionsArray, normalsArray, params);
  }

  disposeObject(root) {
    disposeRenderObject(root);
  }

  _computeTiledCapturePlan(width, height, opts = {}) {
    const reqW = Math.max(1, Math.round(Number(width) || this._w || 1920));
    const reqH = Math.max(1, Math.round(Number(height) || this._h || 1080));
    const maxOpt = opts.maxSize > 0 ? opts.maxSize : 8192;
    const fullW = Math.min(maxOpt, reqW);
    const fullH = Math.min(maxOpt, reqH);
    const caps = this.getCapabilities();
    const gpuCapW = Math.max(256, Math.min(caps.maxTextureSize || 4096, caps.maxRenderbufferSize || 4096, caps.maxViewportWidth || 4096));
    const gpuCapH = Math.max(256, Math.min(caps.maxTextureSize || 4096, caps.maxRenderbufferSize || 4096, caps.maxViewportHeight || 4096));
    const needsTile =
      !opts._isTile &&
      !opts.pixelReadback &&
      !opts.disableTiling &&
      (fullW > gpuCapW || fullH > gpuCapH || fullW > 4096 || fullH > 4096);
    if (!needsTile) return null;

    const safeMemCap = this.isMobile ? 2048 : 3840;
    const tileMaxW = Math.max(256, Math.min(gpuCapW, safeMemCap));
    const tileMaxH = Math.max(256, Math.min(gpuCapH, safeMemCap));
    const cols = Math.max(1, Math.ceil(fullW / tileMaxW));
    const rows = Math.max(1, Math.ceil(fullH / tileMaxH));
    const tiles = [];
    for (let r = 0; r < rows; r++) {
      const y0 = Math.floor((r * fullH) / rows);
      const y1 = Math.floor(((r + 1) * fullH) / rows);
      const th = Math.max(1, y1 - y0);
      for (let c = 0; c < cols; c++) {
        const x0 = Math.floor((c * fullW) / cols);
        const x1 = Math.floor(((c + 1) * fullW) / cols);
        const tw = Math.max(1, x1 - x0);
        tiles.push({ x: x0, y: y0, w: tw, h: th });
      }
    }
    return { fullW, fullH, cols, rows, tiles };
  }

  _beginTiledCaptureSession(scene, camera, plan, opts = {}) {
    const { fullW, fullH } = plan;
    const out = opts.targetCanvas || (typeof document !== 'undefined' ? document.createElement('canvas') : null);
    if (!out) return null;
    if (out.width !== fullW) out.width = fullW;
    if (out.height !== fullH) out.height = fullH;
    const opaque = opts.opaque !== false;
    const outCtx = typeof out.getContext === 'function'
      ? (out._m3dCtx2d || (out._m3dCtx2d = (out.getContext('2d', opaque ? { alpha: false } : undefined) || out.getContext('2d'))))
      : null;
    if (outCtx) {
      if ('imageSmoothingEnabled' in outCtx) outCtx.imageSmoothingEnabled = false;
      if (!opaque) outCtx.clearRect(0, 0, fullW, fullH);
    }

    const tileCanvas = typeof document !== 'undefined'
      ? document.createElement('canvas')
      : { width: 0, height: 0 };

    const hideHelpers = opts.hideHelpers !== false;
    const includeGrid = opts.includeGrid === true;
    const hidden = [];
    if (hideHelpers && scene.traverse) {
      scene.traverse((o) => {
        if (!o) return;
        if (o.isGizmo || o.isTransformGizmo) {
          hidden.push([o, o._vis, true, o.outline]);
          o._vis = false;
          o.outline = false;
        } else if (o.isSkeletonHelper || o.isCameraHelper || (o.isGridHelper && !includeGrid)) {
          hidden.push([o, o.visible, false, undefined]);
          o.visible = false;
        }
      });
    }

    let restoreCapture = null;
    if (typeof opts.onBeforeCapture === 'function') {
      const res = opts.onBeforeCapture(scene, camera);
      if (typeof res === 'function') restoreCapture = res;
    }

    const captureTime = typeof opts.time === 'number' && Number.isFinite(opts.time)
      ? opts.time
      : (performance.now() - this._t0) / 1000;

    return {
      out,
      outCtx,
      tileCanvas,
      hidden,
      restoreCapture,
      captureTime,
    };
  }

  _finishTiledCaptureSession(scene, camera, session, opts = {}) {
    if (typeof opts.onAfterCapture === 'function') {
      try { opts.onAfterCapture(scene, camera); } catch (_) { /* ignore */ }
    }
    if (typeof session.restoreCapture === 'function') {
      try { session.restoreCapture(); } catch (_) { /* ignore */ }
    }
    for (let i = 0; i < session.hidden.length; i++) {
      const [o, vis, isGizmo, prevOutline] = session.hidden[i];
      if (isGizmo) {
        o._vis = vis;
        if (prevOutline !== undefined) o.outline = prevOutline;
      } else {
        o.visible = vis;
      }
    }
    if (opts.viewportCamera && !opts.deferViewportRender) {
      this.render(scene, opts.viewportCamera, { skipAdapt: true, reuseShadowMap: true, time: session.captureTime });
      this._lastRenderToCanvasRenderedViewport = true;
    }
  }

  _buildTileRenderOpts(plan, tile, session, opts = {}) {
    return {
      ...opts,
      _isTile: true,
      targetCanvas: session.tileCanvas,
      time: session.captureTime,
      hideHelpers: false,
      onBeforeCapture: null,
      onAfterCapture: null,
      onFrameReady: null,
      deferViewportRender: true,
      projectionCrop: {
        fullW: plan.fullW,
        fullH: plan.fullH,
        tileX: tile.x,
        tileY: tile.y,
        tileW: tile.w,
        tileH: tile.h,
      },
    };
  }

  _prepareSingleCapture(scene, camera, width = 1920, height = 1080, opts = {}) {
    const clamped = this.clampRenderSize(
      width || this._w || 1920,
      height || this._h || 1080,
      { maxSize: opts.maxSize || 8192, minSize: 1 }
    );
    const w = clamped.width;
    const h = clamped.height;

    const prevW = this._w, prevH = this._h;
    const prevStyle = this._style, prevStyled = this._styled;
    const prevPR = this.pixelRatio, prevAdaptive = this.adaptive, prevRt = this._rt;
    const prevLast = this._last;
    const prevAspect = camera.aspect;
    const prevLeft = camera.left, prevRight = camera.right, prevTop = camera.top, prevBottom = camera.bottom;
    const prevProj = camera.projectionMatrix ? new Float32Array(camera.projectionMatrix.elements) : null;
    const hasNeutralOverride = opts.neutralLighting !== undefined;
    const prevNeutralLighting = this.neutralLighting;
    const hasDetailOverride = opts.detailMapsEnabled !== undefined;
    const prevDetailMaps = this.detailMapsEnabled;
    const hasShadowScaleOverride = opts.shadowScale !== undefined;
    const prevShadowScale = this.shadowScale;

    const out = opts.targetCanvas || (typeof document !== 'undefined' ? document.createElement('canvas') : null);
    if (!out) return null;

    const hideHelpers = opts.hideHelpers !== false;
    const includeGrid = opts.includeGrid === true;
    const hidden = [];
    if (hideHelpers && scene.traverse) {
      scene.traverse((o) => {
        if (!o) return;
        if (o.isGizmo || o.isTransformGizmo) {
          hidden.push([o, o._vis, true, o.outline]);
          o._vis = false;
          o.outline = false;
        } else if (o.isSkeletonHelper || o.isCameraHelper || (o.isGridHelper && !includeGrid)) {
          hidden.push([o, o.visible, false, undefined]);
          o.visible = false;
        }
      });
    }

    const ctx = {
      scene,
      camera,
      opts,
      w,
      h,
      out,
      hidden,
      usedOffscreen: false,
      canvasResized: false,
      restoreCapture: null,
      baseProj: null,
      effectiveSsaa: 1,
      jitters: [[0, 0]],
      captureTime: 0,
      hasNeutralOverride,
      prevNeutralLighting,
      hasDetailOverride,
      prevDetailMaps,
      hasShadowScaleOverride,
      prevShadowScale,
      prevW,
      prevH,
      prevStyle,
      prevStyled,
      prevPR,
      prevAdaptive,
      prevRt,
      prevLast,
      prevAspect,
      prevLeft,
      prevRight,
      prevTop,
      prevBottom,
      prevProj,
    };

    this._lastRenderToCanvasRenderedViewport = false;
    try {
      this._rt = null;
      this.adaptive = false;
      this.pixelRatio = 1;
      this._style = false;
      this._w = w;
      this._h = h;
      if (hasNeutralOverride) {
        this.neutralLighting = Boolean(opts.neutralLighting);
      }
      if (hasDetailOverride) {
        this.detailMapsEnabled = Boolean(opts.detailMapsEnabled);
      }
      if (hasShadowScaleOverride) {
        this.shadowScale = Math.max(0.25, Number(opts.shadowScale) || 1);
      }
      if (typeof opts.onBeforeCapture === 'function') {
        const res = opts.onBeforeCapture(scene, camera);
        if (typeof res === 'function') ctx.restoreCapture = res;
      }

      const wantSsaa = Math.max(1, Math.min(16, Math.round(opts.supersample || 1)));
      const ssaaCapable = Boolean(this.backend && this.backend.supportsNativeSsaa && typeof this.backend.beginOffscreenCapture === 'function');
      const requestedSsaa = ssaaCapable ? wantSsaa : 1;

      const canOffscreen = Boolean(this.backend && typeof this.backend.beginOffscreenCapture === 'function');
      if (canOffscreen && this.backend.supportsOffscreenCapture) {
        ctx.usedOffscreen = this.backend.beginOffscreenCapture(w, h, {
          pixelReadback: Boolean(opts.pixelReadback),
          supersample: requestedSsaa,
          offscreenMsaa: Boolean(opts.offscreenMsaa),
        });
      }
      // Con captura offscreen (SSAA/MSAA o capturas puntuales fuera de grabación directa de canvas)
      // se renderiza en buffers internos y se lee de ahí sin tocar el lienzo visible, evitando estiramiento.
      const wantPreResizeOffscreen =
        requestedSsaa > 1 ||
        Boolean(opts.offscreenMsaa) ||
        (opts.skipTargetCopy !== true && !this._lockedCaptureSize);
      let triedPreResizeOffscreen = false;
      if (!ctx.usedOffscreen && canOffscreen && wantPreResizeOffscreen) {
        triedPreResizeOffscreen = true;
        ctx.usedOffscreen = this.backend.beginOffscreenCapture(w, h, {
          supersample: requestedSsaa,
          offscreenMsaa: Boolean(opts.offscreenMsaa),
          forceResolveRead: true,
        });
      }
      if (!ctx.usedOffscreen) {
        if (this.domElement.width !== w || this.domElement.height !== h) {
          ctx.canvasResized = true;
        }
        if (this.domElement.width !== w) this.domElement.width = w;
        if (this.domElement.height !== h) this.domElement.height = h;
        const gl = this.backend && this.backend.gl;
        const dbMismatch = Boolean(
          gl &&
          ((gl.drawingBufferWidth && gl.drawingBufferWidth !== w) ||
            (gl.drawingBufferHeight && gl.drawingBufferHeight !== h))
        );
        if (
          canOffscreen &&
          ((!triedPreResizeOffscreen && (requestedSsaa > 1 || opts.offscreenMsaa)) || dbMismatch)
        ) {
          ctx.usedOffscreen = this.backend.beginOffscreenCapture(w, h, {
            supersample: requestedSsaa,
            offscreenMsaa: Boolean(opts.offscreenMsaa),
            forceResolveRead: Boolean(opts.offscreenMsaa || requestedSsaa > 1 || dbMismatch),
          });
        }
      }

      const projCrop = opts.projectionCrop;
      const targetAspect = projCrop ? (projCrop.fullW / Math.max(1, projCrop.fullH)) : (w / h);
      if (camera.fov !== undefined) {
        camera.aspect = targetAspect;
        if (camera.updateProjection) camera.updateProjection();
      } else if (camera.left !== undefined) {
        const cx = (prevLeft + prevRight) * 0.5;
        const hh = Math.abs(prevTop - prevBottom) * 0.5 || 1;
        const hw = hh * targetAspect;
        camera.left = cx - hw;
        camera.right = cx + hw;
        if (camera.updateProjection) camera.updateProjection();
      }

      if (projCrop && camera.projectionMatrix) {
        const sx = projCrop.fullW / projCrop.tileW;
        const sy = projCrop.fullH / projCrop.tileH;
        const tx = (projCrop.fullW - 2 * projCrop.tileX - projCrop.tileW) / projCrop.tileW;
        const ty = (2 * projCrop.tileY + projCrop.tileH - projCrop.fullH) / projCrop.tileH;
        const pe = camera.projectionMatrix.elements;
        for (let col = 0; col < 4; col++) {
          const c = col * 4;
          pe[c] = sx * pe[c] + tx * pe[c + 3];
          pe[c + 1] = sy * pe[c + 1] + ty * pe[c + 3];
        }
      }

      ctx.baseProj = camera.projectionMatrix ? new Float32Array(camera.projectionMatrix.elements) : null;
      ctx.effectiveSsaa = (ctx.usedOffscreen && requestedSsaa > 1 && typeof this.backend?.beginSsaaPass === 'function')
        ? requestedSsaa
        : 1;
      ctx.jitters = getSsaaJitterSamples(ctx.effectiveSsaa);
      ctx.captureTime = typeof opts.time === 'number' && Number.isFinite(opts.time)
        ? opts.time
        : (performance.now() - this._t0) / 1000;
      return ctx;
    } catch (err) {
      this._cleanupSingleCapture(ctx);
      throw err;
    }
  }

  _runSingleCapturePass(ctx, p) {
    const { scene, camera, opts, w, h, baseProj, effectiveSsaa, jitters, captureTime, hasDetailOverride } = ctx;
    if (effectiveSsaa > 1) {
      this.backend.beginSsaaPass(p, effectiveSsaa);
    }
    if (baseProj && camera.projectionMatrix) {
      camera.projectionMatrix.elements.set(baseProj);
      const [jx, jy] = jitters[p];
      if (effectiveSsaa > 1 && (jx !== 0 || jy !== 0)) {
        const pe = camera.projectionMatrix.elements;
        const ox = (2 * jx) / w;
        const oy = (2 * jy) / h;
        pe[0] += ox * pe[3];
        pe[4] += ox * pe[7];
        pe[8] += ox * pe[11];
        pe[12] += ox * pe[15];
        pe[1] += oy * pe[3];
        pe[5] += oy * pe[7];
        pe[9] += oy * pe[11];
        pe[13] += oy * pe[15];
      }
    }
    this.render(scene, camera, {
      skipAdapt: true,
      time: captureTime,
      ...(hasDetailOverride ? { detailMapsEnabled: opts.detailMapsEnabled } : {}),
      reuseShadowMap: p > 0,
    });
  }

  _completeSingleCapture(ctx) {
    const { opts, usedOffscreen, out, w, h } = ctx;
    if (usedOffscreen && opts.pixelReadback) {
      return out;
    }
    const glIncomplete = Boolean(
      this.backend &&
      this.backend._glCapture &&
      !this.backend._glCapture.blittedToDefault
    );
    const skipTargetCopy = opts.skipTargetCopy === true && !glIncomplete;
    if (!skipTargetCopy) {
      this.backend.copyCanvasTo2D(out, w, h, { opaque: opts.opaque });
    }
    if (typeof opts.onFrameReady === 'function') {
      const capSrc = skipTargetCopy
        ? (usedOffscreen && typeof this.backend.getCaptureCanvas === 'function'
          ? this.backend.getCaptureCanvas()
          : this.domElement)
        : out;
      opts.onFrameReady(capSrc, w, h);
    }
    return out;
  }

  _cleanupSingleCapture(ctx) {
    if (!ctx) return;
    const { scene, camera, opts, hidden } = ctx;
    if (typeof opts.onAfterCapture === 'function') {
      try { opts.onAfterCapture(scene, camera); } catch (_) { /* ignore */ }
    }
    if (typeof ctx.restoreCapture === 'function') {
      try { ctx.restoreCapture(); } catch (_) { /* ignore */ }
    }
    if (ctx.hasNeutralOverride) {
      this.neutralLighting = ctx.prevNeutralLighting;
    }
    if (ctx.hasDetailOverride) {
      this.detailMapsEnabled = ctx.prevDetailMaps;
    }
    if (ctx.hasShadowScaleOverride) {
      this.shadowScale = ctx.prevShadowScale;
    }
    if (ctx.usedOffscreen && typeof this.backend.endOffscreenCapture === 'function') {
      this.backend.endOffscreenCapture();
    }
    for (let i = 0; i < hidden.length; i++) {
      const [o, vis, isGizmo, prevOutline] = hidden[i];
      if (isGizmo) {
        o._vis = vis;
        if (prevOutline !== undefined) o.outline = prevOutline;
      } else {
        o.visible = vis;
      }
    }
    if (camera.fov !== undefined) {
      camera.aspect = ctx.prevAspect;
      if (camera.updateProjection) camera.updateProjection();
    } else if (camera.left !== undefined) {
      camera.left = ctx.prevLeft;
      camera.right = ctx.prevRight;
      camera.top = ctx.prevTop;
      camera.bottom = ctx.prevBottom;
      if (camera.updateProjection) camera.updateProjection();
    }
    if (ctx.prevProj && camera.projectionMatrix) {
      camera.projectionMatrix.elements.set(ctx.prevProj);
    }
    this._rt = ctx.prevRt;
    this.adaptive = ctx.prevAdaptive;
    this.pixelRatio = ctx.prevPR;
    this._style = ctx.prevStyle;
    this._styled = ctx.prevStyled;
    this._w = ctx.prevW;
    this._h = ctx.prevH;
    this._last = ctx.prevLast;
    // Si el lienzo se redimensionó al tamaño del render, hay que restaurarlo siempre,
    // aunque después se haya usado captura offscreen (p. ej. por dbMismatch); si no, queda estirado.
    if ((!ctx.usedOffscreen || ctx.canvasResized) && !this._lockedCaptureSize) {
      this._resize();
    }
    if (opts.viewportCamera && !opts.deferViewportRender) {
      this.render(scene, opts.viewportCamera, { skipAdapt: true, reuseShadowMap: true, time: opts.time });
      this._lastRenderToCanvasRenderedViewport = true;
    }
  }

  renderToCanvas(scene, camera, width = 1920, height = 1080, opts = {}) {
    if (!scene || !camera || this.isContextLost()) return null;

    const tilePlan = this._computeTiledCapturePlan(width, height, opts);
    if (tilePlan) {
      const session = this._beginTiledCaptureSession(scene, camera, tilePlan, opts);
      if (!session) return null;
      try {
        for (let i = 0; i < tilePlan.tiles.length; i++) {
          const tile = tilePlan.tiles[i];
          const cv = this.renderToCanvas(
            scene,
            camera,
            tile.w,
            tile.h,
            this._buildTileRenderOpts(tilePlan, tile, session, opts)
          );
          if (cv && session.outCtx) {
            session.outCtx.drawImage(cv, 0, 0, tile.w, tile.h, tile.x, tile.y, tile.w, tile.h);
          }
          if (typeof opts.onProgress === 'function') {
            opts.onProgress(i + 1, tilePlan.tiles.length);
          }
        }
        if (typeof opts.onFrameReady === 'function') {
          opts.onFrameReady(session.out, tilePlan.fullW, tilePlan.fullH);
        }
        return session.out;
      } finally {
        this._finishTiledCaptureSession(scene, camera, session, opts);
      }
    }

    const ctx = this._prepareSingleCapture(scene, camera, width, height, opts);
    if (!ctx) return null;
    try {
      for (let p = 0; p < ctx.effectiveSsaa; p++) {
        this._runSingleCapturePass(ctx, p);
        if (!opts._isTile && typeof opts.onProgress === 'function') {
          opts.onProgress(p + 1, ctx.effectiveSsaa);
        }
      }
      return this._completeSingleCapture(ctx);
    } finally {
      this._cleanupSingleCapture(ctx);
    }
  }

  async renderToCanvasAsync(scene, camera, width = 1920, height = 1080, opts = {}) {
    if (!scene || !camera || this.isContextLost()) return null;
    const tilePlan = this._computeTiledCapturePlan(width, height, opts);
    if (!tilePlan) {
      const ctx = this._prepareSingleCapture(scene, camera, width, height, opts);
      if (!ctx) return null;
      try {
        if (!opts._isTile && typeof opts.onStepProgress === 'function') {
          opts.onStepProgress({ fraction: 0, mode: 'pass', pass: 0, passes: ctx.effectiveSsaa });
        }
        for (let p = 0; p < ctx.effectiveSsaa; p++) {
          this._runSingleCapturePass(ctx, p);
          if (!opts._isTile && typeof opts.onProgress === 'function') {
            opts.onProgress(p + 1, ctx.effectiveSsaa);
          }
          if (!opts._isTile && typeof opts.onStepProgress === 'function') {
            opts.onStepProgress({
              fraction: (p + 1) / ctx.effectiveSsaa,
              mode: 'pass',
              pass: p + 1,
              passes: ctx.effectiveSsaa,
            });
          }
          if (p + 1 < ctx.effectiveSsaa) {
            await new Promise((r) => setTimeout(r, 0));
          }
        }
        return this._completeSingleCapture(ctx);
      } finally {
        this._cleanupSingleCapture(ctx);
      }
    }

    const session = this._beginTiledCaptureSession(scene, camera, tilePlan, opts);
    if (!session) return null;
    try {
      const totalTiles = tilePlan.tiles.length;
      if (typeof opts.onStepProgress === 'function') {
        opts.onStepProgress({ fraction: 0, mode: 'tile', tile: 0, tiles: totalTiles, pass: 0, passes: 1 });
      }
      for (let i = 0; i < totalTiles; i++) {
        const tile = tilePlan.tiles[i];
        const tileOpts = this._buildTileRenderOpts(tilePlan, tile, session, opts);
        const tileCtx = this._prepareSingleCapture(scene, camera, tile.w, tile.h, tileOpts);
        let cv = null;
        if (tileCtx) {
          try {
            for (let p = 0; p < tileCtx.effectiveSsaa; p++) {
              this._runSingleCapturePass(tileCtx, p);
              if (typeof opts.onStepProgress === 'function') {
                opts.onStepProgress({
                  fraction: (i + (p + 1) / tileCtx.effectiveSsaa) / totalTiles,
                  mode: 'tile',
                  tile: i + 1,
                  tiles: totalTiles,
                  pass: p + 1,
                  passes: tileCtx.effectiveSsaa,
                });
              }
              if (p + 1 < tileCtx.effectiveSsaa) {
                await new Promise((r) => setTimeout(r, 0));
              }
            }
            cv = this._completeSingleCapture(tileCtx);
          } finally {
            this._cleanupSingleCapture(tileCtx);
          }
        }
        if (cv && session.outCtx) {
          session.outCtx.drawImage(cv, 0, 0, tile.w, tile.h, tile.x, tile.y, tile.w, tile.h);
        }
        if (typeof opts.onProgress === 'function') {
          opts.onProgress(i + 1, totalTiles);
        }
        if (i + 1 < totalTiles) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      if (typeof opts.onFrameReady === 'function') {
        opts.onFrameReady(session.out, tilePlan.fullW, tilePlan.fullH);
      }
      return session.out;
    } finally {
      this._finishTiledCaptureSession(scene, camera, session, opts);
    }
  }

  async captureBlob(scene, camera, width = 1920, height = 1080, opts = {}) {
    const rw = Math.round(Number(width) || 1920);
    const rh = Math.round(Number(height) || 1080);
    const isHiRes = rw >= 2560 || rh >= 1440;
    const isUltraRes = rw > 4096 || rh > 4096;
    const capOpts = {
      ...opts,
      detailMapsEnabled: opts.detailMapsEnabled !== undefined ? opts.detailMapsEnabled : true,
      shadowScale: opts.shadowScale !== undefined ? opts.shadowScale : Math.max(this.shadowScale || 1, isUltraRes ? 4 : isHiRes ? 2 : 1.5),
      supersample: opts.supersample !== undefined ? opts.supersample : (isHiRes ? 8 : 4),
      offscreenMsaa: opts.offscreenMsaa !== undefined ? opts.offscreenMsaa : true,
    };
    const cv = await this.renderToCanvasAsync(scene, camera, width, height, capOpts);
    if (!cv) return null;
    if (typeof capOpts.onStepProgress === 'function') {
      capOpts.onStepProgress({ fraction: 1, mode: 'encode' });
    }
    const mime = capOpts.mimeType || 'image/png';
    const quality = capOpts.quality ?? 0.95;
    return await new Promise((resolve) => {
      if (cv.toBlob) cv.toBlob((blob) => resolve(blob), mime, quality);
      else resolve(null);
    });
  }

  async createVideoRecorderAsync(scene, camera, width = 1920, height = 1080, opts = {}) {
    if (!Renderer._VideoRecorderClass) {
      const mod = await import('./VideoRecorder.js');
      Renderer._VideoRecorderClass = mod.VideoRecorder;
    }
    return new Renderer._VideoRecorderClass(this, scene, camera, width, height, opts);
  }

  createVideoRecorder(scene, camera, width = 1920, height = 1080, opts = {}) {
    const RecorderCtor = opts.VideoRecorder || Renderer._VideoRecorderClass;
    if (!RecorderCtor) {
      throw new Error('Made3D: VideoRecorder se carga bajo demanda. Usa `await renderer.createVideoRecorderAsync(...)` o `await loadVideoRecorder()`.');
    }
    return new RecorderCtor(this, scene, camera, width, height, opts);
  }

  async recordVideo(scene, camera, width = 1920, height = 1080, opts = {}) {
    const duration = Math.max(0.2, Number(opts.duration ?? 5));
    const recOpts = opts.mode ? opts : { ...opts, mode: 'fixed' };
    const recorder = await this.createVideoRecorderAsync(scene, camera, width, height, recOpts);
    if (typeof recorder.prepare === 'function') {
      await recorder.prepare();
    }
    if (recorder.mode === 'fixed' && !recorder._useWebCodecs) {
      recorder.mode = 'realtime';
    }
    recorder.start();

    if (recorder.mode === 'fixed' && recorder._useWebCodecs) {
      try {
        return await recorder.runFixedLoop({
          duration,
          viewportCamera: opts.viewportCamera,
          previewIntervalMs: opts.previewIntervalMs ?? 80,
          deferViewportRender: Boolean(opts.viewportCamera),
          signal: opts.signal,
          autoStop: true,
          onStep: typeof opts.onBeforeFrame === 'function'
            ? (fixedDt, simElapsed, frameIdx) => opts.onBeforeFrame(fixedDt, simElapsed, frameIdx)
            : null,
          onFrame: typeof opts.onProgress === 'function'
            ? (info) => opts.onProgress(info.progress, info.elapsed, info.frames)
            : null,
        });
      } catch (err) {
        recorder.cancel();
        throw err;
      }
    }

    return new Promise((resolve, reject) => {
      let lastT = performance.now();
      let stopped = false;

      const finish = () => {
        if (stopped) return;
        stopped = true;
        if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
        recorder.stop().then(resolve, reject);
      };

      const onAbort = () => {
        if (stopped) return;
        stopped = true;
        recorder.cancel();
        reject(new Error('Grabación de video cancelada.'));
      };
      if (opts.signal) {
        if (opts.signal.aborted) {
          onAbort();
          return;
        }
        opts.signal.addEventListener('abort', onAbort, { once: true });
      }

      const step = () => {
        if (stopped || !recorder.recording) return;
        const now = performance.now();
        const dt = Math.min(0.1, (now - lastT) / 1000);
        lastT = now;
        const elapsed = (now - recorder._startTime) / 1000;

        if (typeof opts.onBeforeFrame === 'function') {
          try {
            opts.onBeforeFrame(dt, elapsed, recorder.frames);
          } catch (err) {
            stopped = true;
            recorder.cancel();
            reject(err);
            return;
          }
        }

        recorder.captureFrame(false, { viewportCamera: opts.viewportCamera, time: elapsed });

        if (typeof opts.onProgress === 'function') {
          opts.onProgress(Math.min(1, recorder.elapsed / duration), recorder.elapsed, recorder.frames);
        }

        if (recorder.elapsed >= duration) {
          finish();
          return;
        }
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(step);
        else setTimeout(step, Math.max(8, Math.round(1000 / recorder.fps)));
      };

      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(step);
      else setTimeout(step, Math.max(8, Math.round(1000 / recorder.fps)));
    });
  }

  dispose() {
    this._rt = null;
    this._cam = null;
    this._skyEnv = null;
    this._shadowLight = null;
    this._lastShadowInfo = null;
    this._globals.uShadowMap = null;
    this._globals.uEnvMap = null;
    this._globals.uView = null;
    this._globals.uProjection = null;
    if (this._mirrorTargets && this._mirrorTargets.size) {
      for (const entry of this._mirrorTargets.values()) {
        if (entry && entry.rt) entry.rt.dispose();
      }
      this._mirrorTargets.clear();
    }
    this._mirrorCam = null;
    if (this._dummyBlackTex) {
      this._dummyBlackTex.dispose();
      this._dummyBlackTex = null;
    }
    if (this.backend) {
      this.backend.dispose();
      this.backend = null;
    }
  }
}

export class WebGPURenderer {
  constructor() {
    throw new Error('Made3D: usa `await WebGPURenderer.create(opts)` o `await Renderer.create({ ...opts, backend: "webgpu" })`.');
  }
  static create(opts = {}) {
    return Renderer.create({ ...opts, backend: 'webgpu' });
  }
  static isSupported() {
    return Renderer.isWebGPUSupported();
  }
}
