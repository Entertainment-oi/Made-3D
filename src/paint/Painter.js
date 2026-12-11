import { Vec3 } from '../math/Vec3.js';
import { Mat4 } from '../math/Mat4.js';
import { Raycaster } from '../core/Raycaster.js';
import { clientToLocalPoint } from '../core/viewportCoords.js';
import { BufferAttribute } from '../geometry/BufferAttribute.js';
import { Texture } from '../textures/Texture.js';
import {
  PAINT_TOOLS,
  PAINT_BRUSH_PRESETS,
  PAINT_SYMMETRIES,
  PAINT_MODES,
  PAINT_RESOLUTIONS,
  PAINT_DEFAULT_PALETTE,
  wrapUnit,
  parseHexColor,
  rgbToHex,
  rgbToHsv,
  hsvToRgb,
  hexToHsv,
  hsvToHex,
  generateColorWheelBuffer,
  polarPointOnColorWheel,
  sampleColorWheelPoint,
} from './colorUtils.js';
import {
  _triCache,
  getMeshPrimaryMaterial,
  hasOverlappingOrMissingUVs,
  unwrapBoxAtlas,
  unwrapSmartAtlas,
  getPaintTriData,
  readTextureRgbaBytes,
  packSharedFolderUvAtlas,
  syncNewMeshesIntoSharedAtlas,
} from './uvAtlas.js';
import { renderUvPreviewImpl, exportUvTextureBlobImpl, exportTextureBlobImpl } from './uvPreview.js';
import {
  fillSplatterDrops,
  applyBucketFillImpl,
  applyVertexSegmentsImpl,
  applyTextureSegmentsImpl,
  applyVertexDabImpl,
  applyTextureDabImpl,
} from './brushKernels.js';
import {
  drawPainterCursor,
  drawPainterScreenFallbackCursor,
  renderPainterOverlay,
  attachPainterEvents,
} from './paintEvents.js';

export {
  PAINT_TOOLS,
  PAINT_BRUSH_PRESETS,
  PAINT_SYMMETRIES,
  PAINT_MODES,
  PAINT_RESOLUTIONS,
  PAINT_DEFAULT_PALETTE,
  parseHexColor,
  rgbToHex,
  rgbToHsv,
  hsvToRgb,
  hexToHsv,
  hsvToHex,
  generateColorWheelBuffer,
  polarPointOnColorWheel,
  sampleColorWheelPoint,
  hasOverlappingOrMissingUVs,
  unwrapBoxAtlas,
  unwrapSmartAtlas,
  packSharedFolderUvAtlas,
  syncNewMeshesIntoSharedAtlas,
};

const _invMat = new Mat4();
const _raycaster = new Raycaster();
const _tmpLocal = new Vec3();
const _tmpNormal = new Vec3();
const _proj = new Vec3();

function isMobileDevice() {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') ||
    (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
}

export class Painter {
  constructor(opts = {}) {
    this._isMobile = opts.isMobile ?? isMobileDevice();
    this.tool = opts.tool || 'brush';
    this.brushPreset = PAINT_BRUSH_PRESETS.includes(opts.brushPreset) ? opts.brushPreset : 'round';
    this.color = opts.color || '#ef4444';
    this.radius = opts.radius ?? 0.32;
    this.strength = opts.strength ?? 0.85;
    this.hardness = opts.hardness ?? 0.45;
    this.symmetry = opts.symmetry || 'none';
    this.frontFacesOnly = opts.frontFacesOnly ?? true;
    this.paintMode = opts.paintMode || 'texture'; // 'texture' | 'vertex'
    this.resolution = opts.resolution ?? (this._isMobile ? 512 : 1024);
    this.enabled = opts.enabled ?? false;
    this.hover = null;
    this.palette = Array.isArray(opts.palette) ? opts.palette.slice() : PAINT_DEFAULT_PALETTE.slice();
    this._stroke = null;
    this._attached = null;
    this._cleanup = null;
    this._activePointerId = null;
    this._captureEl = null;
    this._pointers = new Set();
    this._alphaMask = null;
    this._startSnapTex = null;
    this._accumTex = null;
    this._touchedStamp = null;
    this._touchedStampId = 1;
    this._dabStamp = null;
    this._dabStampId = 1;
    this._triStamp = null;
    this._triStampId = 1;
    this._symDabs = [
      { cx: 0, cy: 0, cz: 0, nx: 0, ny: 1, nz: 0, tx: 1, ty: 0, tz: 0, bx: 0, by: 0, bz: 1 },
      { cx: 0, cy: 0, cz: 0, nx: 0, ny: 1, nz: 0, tx: 1, ty: 0, tz: 0, bx: 0, by: 0, bz: 1 },
    ];
    this._symCount = 1;
    this._segPool = Array.from({ length: 16 }, () => ({
      ax: 0, ay: 0, az: 0,
      bx: 0, by: 0, bz: 0,
      abx: 0, aby: 0, abz: 0,
      lenSq: 0, invLenSq: 0,
      nx: 0, ny: 1, nz: 0,
      tx: 1, ty: 0, tz: 0,
      bxv: 0, byv: 0, bzv: 1,
      minX: 0, minY: 0, minZ: 0,
      maxX: 0, maxY: 0, maxZ: 0,
    }));
    this._splatterDrops = new Float32Array(21);
    this._pointerScreen = null;
    this._smoothFilter = null;
    this._pendingMoves = [];
    this._moveRaf = 0;
    this._overlaySig = '';
    this._overlayWasDrawn = false;
  }

  get isStroking() {
    return Boolean(this._stroke);
  }

  get activeMesh() {
    return this._stroke ? this._stroke.mesh : null;
  }

  setEnabled(enabled) {
    const next = Boolean(enabled);
    if (!next && this.isStroking) {
      this.commitStroke();
    }
    this.enabled = next;
    if (!next) {
      this._cancelPendingMove();
      this._smoothFilter = null;
      this.hover = null;
      this._pointerScreen = null;
      this._pointers.clear();
      this._releasePointerCapture();
      this._activePointerId = null;
      this._overlaySig = '';
    }
    return this;
  }

  setBrushPreset(preset) {
    this.brushPreset = PAINT_BRUSH_PRESETS.includes(preset) ? preset : 'round';
    return this.brushPreset;
  }

  setColor(hex) {
    const [r, g, b] = parseHexColor(hex);
    this.color = rgbToHex(r, g, b);
    return this.color;
  }

  static isPaintable(obj) {
    return Boolean(
      obj &&
        obj.isMesh &&
        !obj.isFloor &&
        !obj.isGizmo &&
        !obj.isInstancedMesh &&
        obj.geometry &&
        obj.geometry.attributes &&
        obj.geometry.attributes.position
    );
  }

  static collectTargets(source) {
    if (!source) return [];
    const seen = new Set();
    const out = [];
    const visit = (node) => {
      if (!node) return;
      if (Painter.isPaintable(node) && !seen.has(node)) {
        seen.add(node);
        out.push(node);
      }
      if (Array.isArray(node.children)) {
        for (const ch of node.children) visit(ch);
      }
    };
    if (Array.isArray(source)) {
      for (const item of source) visit(item);
    } else {
      visit(source);
    }
    return out;
  }

  static ensureUniqueResources(mesh, scene = null) {
    if (!mesh || !mesh.geometry) return mesh;
    const primaryMat = getMeshPrimaryMaterial(mesh);
    if (scene && typeof scene.traverse === 'function') {
      let geoShared = false;
      let matShared = false;
      scene.traverse((n) => {
        if (n === mesh) return;
        if (n.geometry === mesh.geometry) geoShared = true;
        if (primaryMat) {
          if (Array.isArray(n.material)) {
            if (n.material.includes(primaryMat)) matShared = true;
          } else if (n.material === primaryMat) {
            matShared = true;
          }
        }
      });
      if (geoShared) {
        const cloned = mesh.geometry.clone();
        if (typeof mesh.setGeometry === 'function') mesh.setGeometry(cloned);
        else mesh.geometry = cloned;
      }
      if (matShared && primaryMat && typeof primaryMat.clone === 'function') {
        mesh.material = primaryMat.clone();
      } else if (Array.isArray(mesh.material) && primaryMat && typeof primaryMat.clone === 'function') {
        mesh.material = primaryMat.clone();
      }
    } else if (Array.isArray(mesh.material) && primaryMat && typeof primaryMat.clone === 'function') {
      mesh.material = primaryMat.clone();
    }
    return mesh;
  }

  static ensurePaintTexture(mesh, opts = {}) {
    const primaryMat = getMeshPrimaryMaterial(mesh);
    if (!Painter.isPaintable(mesh) || !primaryMat) return null;
    Painter.ensureUniqueResources(mesh, opts.scene || null);
    const mat = getMeshPrimaryMaterial(mesh);
    const clampDim = (val, fallback) => Math.max(64, Math.min(4096, Math.round(Number(val) || fallback)));
    const fallbackRes = clampDim(opts.resolution, 1024);
    const desiredW = clampDim(opts.width, fallbackRes);
    const desiredH = clampDim(opts.height, fallbackRes);
    const backgroundMode = opts.backgroundMode === 'transparent'
      ? 'transparent'
      : (opts.backgroundMode === 'uv-only' ? 'uv-only' : 'solid');
    const forceCreate = Boolean(opts.forceCreate);

    if (
      !forceCreate &&
      mat.map &&
      mat.map.userData?.isPaintTexture &&
      Array.isArray(mat.map.mipmaps) &&
      mat.map.mipmaps[0]?.data
    ) {
      return mat.map;
    }

    const baseColor = opts.baseColor
      ? (() => {
          const [r, g, b] = parseHexColor(opts.baseColor);
          return { r: r / 255, g: g / 255, b: b / 255 };
        })()
      : (mat.color ? { r: mat.color.r, g: mat.color.g, b: mat.color.b } : { r: 1, g: 1, b: 1 });
    const baseColorHex = rgbToHex(baseColor.r * 255, baseColor.g * 255, baseColor.b * 255);

    if (mat.map && !forceCreate) {
      const existingBytes = readTextureRgbaBytes(mat.map);
      if (!existingBytes) {
        // No sobrescribir silenciosamente mapas externos no legibles o comprimidos
        return null;
      }
      const { width: w, height: h, data } = existingBytes;
      const oldMap = mat.map;
      const prevBgMode = oldMap.userData?.backgroundMode || 'solid';
      const prevExternal = oldMap.userData?.isPaintTexture
        ? Boolean(oldMap.userData?.hadExternalMap)
        : true;
      if (mat.color && (mat.color.r < 0.996 || mat.color.g < 0.996 || mat.color.b < 0.996)) {
        for (let i = 0; i < data.length; i += 4) {
          data[i] = Math.round(data[i] * mat.color.r);
          data[i + 1] = Math.round(data[i + 1] * mat.color.g);
          data[i + 2] = Math.round(data[i + 2] * mat.color.b);
        }
        if (typeof mat.color.setHex === 'function') mat.color.setHex(0xffffff);
      }
      let anyTrans = Boolean(mat.transparent || prevBgMode !== 'solid');
      if (!anyTrans) {
        for (let i = 3; i < data.length; i += 4) {
          if (data[i] < 252) { anyTrans = true; break; }
        }
      }
      const tex = new Texture(null, {
        mipmaps: [{ data, width: w, height: h }],
        width: w,
        height: h,
        wrapS: oldMap.wrapS || 'clamp',
        wrapT: oldMap.wrapT || 'clamp',
        texCoord: oldMap.texCoord ?? 0,
        repeat: oldMap.repeat ? { x: oldMap.repeat.x, y: oldMap.repeat.y } : undefined,
        offset: oldMap.offset ? { x: oldMap.offset.x, y: oldMap.offset.y } : undefined,
        center: oldMap.center ? { x: oldMap.center.x, y: oldMap.center.y } : undefined,
        rotation: oldMap.rotation ?? 0,
        minFilter: 'linear-mipmap',
        magFilter: 'linear',
        flipY: false,
        colorSpace: 'srgb',
        userData: {
          ...(oldMap.userData || {}),
          isPaintTexture: true,
          basePixels: new Uint8Array(data),
          hadExternalMap: prevExternal,
          backgroundMode: prevBgMode,
          customName: opts.name || oldMap.userData?.customName || oldMap.name || '',
          paintGroupId: opts.groupId || oldMap.userData?.paintGroupId || 'default',
        },
      });
      if (oldMap.name) tex.name = oldMap.name;
      tex.needsUpdate = true;
      mat.map = tex;
      if (anyTrans) mat.transparent = true;
      if (typeof mat.invalidate === 'function') mat.invalidate();
      return tex;
    }

    if (hasOverlappingOrMissingUVs(mesh.geometry)) {
      unwrapSmartAtlas(mesh.geometry);
    }

    const totalPixels = desiredW * desiredH;
    const data = new Uint8Array(totalPixels * 4);
    const br = Math.max(0, Math.min(255, Math.round(baseColor.r * 255)));
    const bg = Math.max(0, Math.min(255, Math.round(baseColor.g * 255)));
    const bb = Math.max(0, Math.min(255, Math.round(baseColor.b * 255)));

    if (backgroundMode === 'transparent') {
      // Lienzo 100% transparente (RGBA = 0)
    } else if (backgroundMode === 'uv-only') {
      const td = getPaintTriData(mesh, desiredW, desiredH, true);
      const owner = td?.pixelTriOwner || null;
      const gutter = td?.gutterSource || null;
      if (owner) {
        for (let i = 0; i < totalPixels; i++) {
          if (owner[i] === -1 && (!gutter || gutter[i] < 0)) continue;
          const o = i * 4;
          data[o] = br;
          data[o + 1] = bg;
          data[o + 2] = bb;
          data[o + 3] = 255;
        }
      } else {
        for (let i = 0; i < totalPixels; i++) {
          const o = i * 4;
          data[o] = br;
          data[o + 1] = bg;
          data[o + 2] = bb;
          data[o + 3] = 255;
        }
      }
    } else {
      for (let i = 0; i < totalPixels; i++) {
        const o = i * 4;
        data[o] = br;
        data[o + 1] = bg;
        data[o + 2] = bb;
        data[o + 3] = 255;
      }
    }

    if (mat.color && typeof mat.color.setHex === 'function') {
      mat.color.setHex(0xffffff);
    }

    const tex = new Texture(null, {
      mipmaps: [{ data, width: desiredW, height: desiredH }],
      width: desiredW,
      height: desiredH,
      wrapS: 'clamp',
      wrapT: 'clamp',
      minFilter: 'linear-mipmap',
      magFilter: 'linear',
      flipY: false,
      colorSpace: 'srgb',
      userData: {
        isPaintTexture: true,
        basePixels: new Uint8Array(data),
        hadExternalMap: false,
        backgroundMode,
        baseColorHex,
        customName: opts.name || '',
        paintGroupId: opts.groupId || 'default',
      },
    });
    if (opts.name) tex.name = opts.name;
    tex.needsUpdate = true;
    mat.map = tex;
    if (backgroundMode !== 'solid') {
      mat.transparent = true;
    } else if (!(typeof mat.opacity === 'number' && mat.opacity < 1)) {
      mat.transparent = false;
    }
    if (typeof mat.invalidate === 'function') mat.invalidate();
    return tex;
  }

  static ensureVertexColors(mesh, opts = {}) {
    if (!Painter.isPaintable(mesh) || !mesh.material) return null;
    Painter.ensureUniqueResources(mesh, opts.scene || null);
    const geo = mesh.geometry;
    const mat = mesh.material;
    const pos = geo.attributes.position;
    if (!pos) return null;
    const vCount = pos.count;

    let colAttr = geo.attributes.color;
    if (!colAttr || colAttr.count !== vCount) {
      const baseColor = mat.color ? { r: mat.color.r, g: mat.color.g, b: mat.color.b } : { r: 1, g: 1, b: 1 };
      const arr = new Float32Array(vCount * 4);
      for (let i = 0; i < vCount; i++) {
        const o = i * 4;
        arr[o] = baseColor.r;
        arr[o + 1] = baseColor.g;
        arr[o + 2] = baseColor.b;
        arr[o + 3] = 1;
      }
      colAttr = new BufferAttribute(arr, 4);
      geo.attributes.color = colAttr;
      geo._paintBaseColors = new Float32Array(arr);
      if (mat.color && typeof mat.color.setHex === 'function') {
        mat.color.setHex(0xffffff);
      }
    } else if (!geo._paintBaseColors || geo._paintBaseColors.length !== colAttr.array.length) {
      geo._paintBaseColors = new Float32Array(colAttr.array);
    }

    if (!mat.vertexColors) {
      mat.vertexColors = true;
      if (typeof mat.invalidate === 'function') mat.invalidate();
    }
    return colAttr;
  }

  static resizePaintTexture(mesh, nextSize, scene = null) {
    const clampDim = (val, fallback) => Math.max(64, Math.min(4096, Math.round(Number(val) || fallback)));
    const targetW = typeof nextSize === 'object' && nextSize !== null
      ? clampDim(nextSize.width, 1024)
      : clampDim(nextSize, 1024);
    const targetH = typeof nextSize === 'object' && nextSize !== null
      ? clampDim(nextSize.height, targetW)
      : targetW;
    const tex = Painter.ensurePaintTexture(mesh, { width: targetW, height: targetH, scene });
    if (!tex || !tex.mipmaps?.[0]?.data) return null;
    const oldW = tex.mipmaps[0].width;
    const oldH = tex.mipmaps[0].height;
    if (oldW === targetW && oldH === targetH) return tex;

    const oldData = tex.mipmaps[0].data;
    const oldBase = tex.userData?.basePixels || oldData;
    const newData = new Uint8Array(targetW * targetH * 4);
    const newBase = new Uint8Array(targetW * targetH * 4);

    const resample = (src, dst) => {
      const scaleX = oldW / targetW;
      const scaleY = oldH / targetH;
      for (let y = 0; y < targetH; y++) {
        const fy = (y + 0.5) * scaleY - 0.5;
        const y0 = Math.max(0, Math.min(oldH - 1, Math.floor(fy)));
        const y1 = Math.max(0, Math.min(oldH - 1, y0 + 1));
        const wy = Math.max(0, Math.min(1, fy - y0));
        const wy0 = 1 - wy;
        for (let x = 0; x < targetW; x++) {
          const fx = (x + 0.5) * scaleX - 0.5;
          const x0 = Math.max(0, Math.min(oldW - 1, Math.floor(fx)));
          const x1 = Math.max(0, Math.min(oldW - 1, x0 + 1));
          const wx = Math.max(0, Math.min(1, fx - x0));
          const wx0 = 1 - wx;

          const i00 = (y0 * oldW + x0) * 4;
          const i10 = (y0 * oldW + x1) * 4;
          const i01 = (y1 * oldW + x0) * 4;
          const i11 = (y1 * oldW + x1) * 4;

          const w00 = wx0 * wy0;
          const w10 = wx * wy0;
          const w01 = wx0 * wy;
          const w11 = wx * wy;

          const di = (y * targetW + x) * 4;
          dst[di] = Math.round(src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11);
          dst[di + 1] = Math.round(src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11);
          dst[di + 2] = Math.round(src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11);
          dst[di + 3] = Math.round(src[i00 + 3] * w00 + src[i10 + 3] * w10 + src[i01 + 3] * w01 + src[i11 + 3] * w11);
        }
      }
    };

    resample(oldData, newData);
    resample(oldBase, newBase);

    tex.mipmaps = [{ data: newData, width: targetW, height: targetH }];
    tex.width = targetW;
    tex.height = targetH;
    tex.userData.basePixels = newBase;
    tex.needsUpdate = true;
    _triCache.delete(mesh.geometry);
    return tex;
  }

  static applyDiff(cmd, useAfter = false) {
    if (!cmd || !cmd.diff) return false;
    const { diff } = cmd;
    if (diff.mode === 'texture' && cmd.texture?.mipmaps?.[0]?.data) {
      const data = cmd.texture.mipmaps[0].data;
      const src = useAfter ? diff.after : diff.before;
      const indices = diff.indices;
      if (!indices || !src) return false;
      for (let i = 0; i < indices.length; i++) {
        const po = indices[i] * 4;
        const so = i * 4;
        if (po + 3 >= data.length) continue;
        data[po] = src[so];
        data[po + 1] = src[so + 1];
        data[po + 2] = src[so + 2];
        data[po + 3] = src[so + 3];
      }
      cmd.texture.needsUpdate = true;
      return true;
    }

    if (diff.mode === 'vertex' && cmd.geometry?.attributes?.color) {
      const colAttr = cmd.geometry.attributes.color;
      const arr = colAttr.array;
      const stride = colAttr.itemSize || 4;
      const src = useAfter ? diff.after : diff.before;
      const indices = diff.indices;
      if (!indices || !src) return false;
      for (let i = 0; i < indices.length; i++) {
        const vo = indices[i] * stride;
        const so = i * stride;
        for (let k = 0; k < stride; k++) {
          arr[vo + k] = src[so + k];
        }
      }
      colAttr.needsUpdate = true;
      return true;
    }
    return false;
  }

  static renderUvPreview(canvas, mesh, opts = {}) {
    return renderUvPreviewImpl(canvas, mesh, opts);
  }

  static async exportUvTextureBlob(mesh, opts = {}) {
    return exportUvTextureBlobImpl(mesh, opts);
  }

  static async exportTextureBlob(tex, opts = {}) {
    return exportTextureBlobImpl(tex, opts);
  }

  static packSharedFolderUvAtlas(meshes, opts = {}) {
    return packSharedFolderUvAtlas(meshes, opts);
  }

  static syncNewMeshesIntoSharedAtlas(sharedTex, allFolderMeshes, opts = {}) {
    return syncNewMeshesIntoSharedAtlas(sharedTex, allFolderMeshes, opts);
  }

  _nextTriStamp(tris) {
    if (!this._triStamp || this._triStamp.length < tris) {
      this._triStamp = new Uint32Array(tris);
      this._triStampId = 1;
    } else if (++this._triStampId >= 0x7ffffff0) {
      this._triStamp.fill(0);
      this._triStampId = 1;
    }
    return this._triStampId;
  }

  _nextDabStamp(totalPx) {
    if (!this._dabStamp || this._dabStamp.length < totalPx) {
      this._dabStamp = new Uint32Array(totalPx);
      this._dabStampId = 1;
    } else if (++this._dabStampId >= 0x7ffffff0) {
      this._dabStamp.fill(0);
      this._dabStampId = 1;
    }
    return this._dabStampId;
  }

  _pickSingleMeshFast(camera, ndcX, ndcY, mesh) {
    if (!Painter.isPaintable(mesh) || (mesh.isSkinnedMesh && mesh.skeleton)) return null;
    const triData = getPaintTriData(mesh, 0, 0, false);
    if (!triData || !triData.grid) return null;

    const grid = triData.grid;
    _raycaster.setFromCamera({ x: ndcX, y: ndcY }, camera);
    const r = _raycaster.ray;
    const rox = r.origin.x, roy = r.origin.y, roz = r.origin.z;
    const rdx = r.direction.x, rdy = r.direction.y, rdz = r.direction.z;
    const near = _raycaster.near, far = _raycaster.far;

    mesh.updateWorldMatrix(true, false);
    const wm = mesh.matrixWorld;
    const we = wm.elements;
    _invMat.copyInverse(wm);
    const ie = _invMat.elements;

    const ox = ie[0] * rox + ie[4] * roy + ie[8] * roz + ie[12];
    const oy = ie[1] * rox + ie[5] * roy + ie[9] * roz + ie[13];
    const oz = ie[2] * rox + ie[6] * roy + ie[10] * roz + ie[14];
    const dx = ie[0] * rdx + ie[4] * rdy + ie[8] * rdz;
    const dy = ie[1] * rdx + ie[5] * rdy + ie[9] * rdz;
    const dz = ie[2] * rdx + ie[6] * rdy + ie[10] * rdz;

    let tmin = 0, tmax = Infinity;
    if (Math.abs(dx) > 1e-20) {
      const inv = 1 / dx;
      const t1 = (grid.minX - ox) * inv;
      const t2 = (grid.maxX - ox) * inv;
      tmin = Math.max(tmin, Math.min(t1, t2));
      tmax = Math.min(tmax, Math.max(t1, t2));
    } else if (ox < grid.minX || ox > grid.maxX) {
      return null;
    }
    if (Math.abs(dy) > 1e-20) {
      const inv = 1 / dy;
      const t1 = (grid.minY - oy) * inv;
      const t2 = (grid.maxY - oy) * inv;
      tmin = Math.max(tmin, Math.min(t1, t2));
      tmax = Math.min(tmax, Math.max(t1, t2));
    } else if (oy < grid.minY || oy > grid.maxY) {
      return null;
    }
    if (Math.abs(dz) > 1e-20) {
      const inv = 1 / dz;
      const t1 = (grid.minZ - oz) * inv;
      const t2 = (grid.maxZ - oz) * inv;
      tmin = Math.max(tmin, Math.min(t1, t2));
      tmax = Math.min(tmax, Math.max(t1, t2));
    } else if (oz < grid.minZ || oz > grid.maxZ) {
      return null;
    }
    if (tmax < tmin || tmax < 0) return null;

    const mat = getMeshPrimaryMaterial(mesh);
    const side = mat ? mat.side : 'front';
    let cull = side === 'double' ? 0 : side === 'back' ? 2 : 1;
    if (cull !== 0) {
      const det3 = we[0] * (we[5] * we[10] - we[9] * we[6]) - we[4] * (we[1] * we[10] - we[9] * we[2]) + we[8] * (we[1] * we[6] - we[5] * we[2]);
      if (det3 < 0) cull = cull === 1 ? 2 : 1;
    }

    const g = grid.g;
    const g2 = grid.g2;
    const tEnter = Math.max(0, tmin);
    const sx = ox + dx * tEnter;
    const sy = oy + dy * tEnter;
    const sz = oz + dz * tEnter;
    let ix = Math.floor((sx - grid.minX) * grid.invX);
    let iy = Math.floor((sy - grid.minY) * grid.invY);
    let iz = Math.floor((sz - grid.minZ) * grid.invZ);
    if (ix < 0) ix = 0; else if (ix >= g) ix = g - 1;
    if (iy < 0) iy = 0; else if (iy >= g) iy = g - 1;
    if (iz < 0) iz = 0; else if (iz >= g) iz = g - 1;

    const stepX = dx > 1e-20 ? 1 : dx < -1e-20 ? -1 : 0;
    const stepY = dy > 1e-20 ? 1 : dy < -1e-20 ? -1 : 0;
    const stepZ = dz > 1e-20 ? 1 : dz < -1e-20 ? -1 : 0;
    const tDeltaX = stepX !== 0 ? Math.abs(grid.cellX / dx) : Infinity;
    const tDeltaY = stepY !== 0 ? Math.abs(grid.cellY / dy) : Infinity;
    const tDeltaZ = stepZ !== 0 ? Math.abs(grid.cellZ / dz) : Infinity;
    let tMaxX = stepX > 0 ? ((grid.minX + (ix + 1) * grid.cellX - ox) / dx) : stepX < 0 ? ((grid.minX + ix * grid.cellX - ox) / dx) : Infinity;
    let tMaxY = stepY > 0 ? ((grid.minY + (iy + 1) * grid.cellY - oy) / dy) : stepY < 0 ? ((grid.minY + iy * grid.cellY - oy) / dy) : Infinity;
    let tMaxZ = stepZ > 0 ? ((grid.minZ + (iz + 1) * grid.cellZ - oz) / dz) : stepZ < 0 ? ((grid.minZ + iz * grid.cellZ - oz) / dz) : Infinity;
    if (tMaxX < tEnter) tMaxX = tEnter;
    if (tMaxY < tEnter) tMaxY = tEnter;
    if (tMaxZ < tEnter) tMaxZ = tEnter;

    const { tris, idx, posArr, uvArr, triFaceNormal } = triData;
    const { cellStarts, cellTris } = grid;
    const stampId = this._nextTriStamp(tris);
    const triStamp = this._triStamp;

    let bestDist = Infinity;
    let bestTri = -1;
    let bestU = 0, bestV = 0, bestLocalT = Infinity;
    let bestIa = 0, bestIb = 0, bestIc = 0;
    let bestLx = 0, bestLy = 0, bestLz = 0;
    let bestWx = 0, bestWy = 0, bestWz = 0;

    let guard = g * 4 + 8;
    while (guard-- > 0) {
      const ci = iz * g2 + iy * g + ix;
      const start = cellStarts[ci];
      const end = cellStarts[ci + 1];
      for (let k = start; k < end; k++) {
        const t = cellTris[k];
        if (triStamp[t] === stampId) continue;
        triStamp[t] = stampId;

        const t3 = t * 3;
        const ia = idx ? idx[t3] : t3;
        const ib = idx ? idx[t3 + 1] : t3 + 1;
        const ic = idx ? idx[t3 + 2] : t3 + 2;
        const a3 = ia * 3, b3 = ib * 3, c3 = ic * 3;
        const lax = posArr[a3], lay = posArr[a3 + 1], laz = posArr[a3 + 2];
        const lbx = posArr[b3], lby = posArr[b3 + 1], lbz = posArr[b3 + 2];
        const lcx = posArr[c3], lcy = posArr[c3 + 1], lcz = posArr[c3 + 2];

        const e1x = lbx - lax, e1y = lby - lay, e1z = lbz - laz;
        const e2x = lcx - lax, e2y = lcy - lay, e2z = lcz - laz;
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-12 && det < 1e-12) continue;
        if (cull === 1 && det < 0) continue;
        if (cull === 2 && det > 0) continue;
        const inv = 1 / det;
        const tx = ox - lax, ty = oy - lay, tz = oz - laz;
        const u = (tx * px + ty * py + tz * pz) * inv;
        if (u < -1e-6 || u > 1 + 1e-6) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < -1e-6 || u + v > 1 + 1e-6) continue;
        const hitT = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (hitT < 0) continue;

        const w = 1 - u - v;
        const lx = lax * w + lbx * u + lcx * v;
        const ly = lay * w + lby * u + lcy * v;
        const lz = laz * w + lbz * u + lcz * v;
        const wx = we[0] * lx + we[4] * ly + we[8] * lz + we[12];
        const wy = we[1] * lx + we[5] * ly + we[9] * lz + we[13];
        const wz = we[2] * lx + we[6] * ly + we[10] * lz + we[14];
        const dist = (wx - rox) * rdx + (wy - roy) * rdy + (wz - roz) * rdz;
        if (dist < near || dist > far || dist >= bestDist) continue;

        bestDist = dist;
        bestLocalT = hitT;
        bestTri = t;
        bestU = u;
        bestV = v;
        bestIa = ia;
        bestIb = ib;
        bestIc = ic;
        bestLx = lx; bestLy = ly; bestLz = lz;
        bestWx = wx; bestWy = wy; bestWz = wz;
      }

      const nextBoundaryT = tMaxX < tMaxY ? (tMaxX < tMaxZ ? tMaxX : tMaxZ) : (tMaxY < tMaxZ ? tMaxY : tMaxZ);
      if (bestTri >= 0 && bestLocalT <= nextBoundaryT + 1e-5) break;
      if (nextBoundaryT > tmax) break;

      if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
        ix += stepX;
        tMaxX += tDeltaX;
        if (ix < 0 || ix >= g) break;
      } else if (tMaxY <= tMaxZ) {
        iy += stepY;
        tMaxY += tDeltaY;
        if (iy < 0 || iy >= g) break;
      } else {
        iz += stepZ;
        tMaxZ += tDeltaZ;
        if (iz < 0 || iz >= g) break;
      }
    }

    if (bestTri < 0) return null;

    const fnOff = bestTri * 3;
    const fnx = triFaceNormal[fnOff], fny = triFaceNormal[fnOff + 1], fnz = triFaceNormal[fnOff + 2];
    const localNormal = new Vec3(fnx, fny, fnz);
    let wnx = ie[0] * fnx + ie[1] * fny + ie[2] * fnz;
    let wny = ie[4] * fnx + ie[5] * fny + ie[6] * fnz;
    let wnz = ie[8] * fnx + ie[9] * fny + ie[10] * fnz;
    const wnl = Math.hypot(wnx, wny, wnz) || 1;
    wnx /= wnl; wny /= wnl; wnz /= wnl;

    let uv = null;
    if (uvArr) {
      const bw = 1 - bestU - bestV;
      uv = {
        x: uvArr[bestIa * 2] * bw + uvArr[bestIb * 2] * bestU + uvArr[bestIc * 2] * bestV,
        y: uvArr[bestIa * 2 + 1] * bw + uvArr[bestIb * 2 + 1] * bestU + uvArr[bestIc * 2 + 1] * bestV,
        clone() { return { x: this.x, y: this.y, clone: this.clone }; },
      };
    }

    return {
      mesh,
      point: new Vec3(bestWx, bestWy, bestWz),
      normal: new Vec3(wnx, wny, wnz),
      localPoint: new Vec3(bestLx, bestLy, bestLz),
      localNormal,
      uv,
      face: { a: bestIa, b: bestIb, c: bestIc, normal: localNormal, materialIndex: 0 },
      faceIndex: bestTri,
      distance: bestDist,
    };
  }

  pickSurface(camera, ndcX, ndcY, targets) {
    if (!camera || !targets || !targets.length) return null;
    const list = Array.isArray(targets) ? targets : [targets];
    if (list.length === 1 && Painter.isPaintable(list[0]) && !(list[0].isSkinnedMesh && list[0].skeleton)) {
      const triData = getPaintTriData(list[0], 0, 0, false);
      if (triData && triData.grid) {
        return this._pickSingleMeshFast(camera, ndcX, ndcY, list[0]);
      }
    }
    _raycaster.setFromCamera({ x: ndcX, y: ndcY }, camera);
    const hits = _raycaster.intersectObjects(list, false);
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      if (!Painter.isPaintable(hit.object)) continue;
      const mesh = hit.object;
      mesh.updateWorldMatrix(true, false);
      _invMat.copyInverse(mesh.matrixWorld);
      const localPt = hit.point.clone().applyMatrix4(_invMat);
      let localNormal = null;
      if (hit.face?.normal && typeof hit.face.normal.clone === 'function') {
        localNormal = hit.face.normal.clone().normalize();
      } else {
        const ie = _invMat.elements;
        const n0 = hit.normal || { x: 0, y: 1, z: 0 };
        localNormal = new Vec3(
          ie[0] * n0.x + ie[1] * n0.y + ie[2] * n0.z,
          ie[4] * n0.x + ie[5] * n0.y + ie[6] * n0.z,
          ie[8] * n0.x + ie[9] * n0.y + ie[10] * n0.z
        ).normalize();
      }
      let uv = hit.uv ? hit.uv.clone() : null;
      const mat = getMeshPrimaryMaterial(mesh);
      const tex = mat?.map || null;
      if (uv && tex && typeof tex.getUvMatrix === 'function') {
        const rx = tex.repeat?.x ?? 1;
        const ry = tex.repeat?.y ?? 1;
        const ox = tex.offset?.x ?? 0;
        const oy = tex.offset?.y ?? 0;
        const rot = tex.rotation || 0;
        if (Math.abs(rx - 1) > 1e-5 || Math.abs(ry - 1) > 1e-5 || Math.abs(ox) > 1e-5 || Math.abs(oy) > 1e-5 || Math.abs(rot) > 1e-5) {
          const m = tex.getUvMatrix();
          const u0 = uv.x, v0 = uv.y;
          uv.x = m[0] * u0 + m[3] * v0 + m[6];
          uv.y = m[1] * u0 + m[4] * v0 + m[7];
        }
      }
      return {
        mesh,
        point: hit.point.clone(),
        normal: hit.normal ? hit.normal.clone() : new Vec3(0, 1, 0),
        localPoint: localPt,
        localNormal,
        uv,
        face: hit.face || null,
        faceIndex: hit.faceIndex ?? -1,
        distance: hit.distance,
      };
    }
    return null;
  }

  previewHoverAtCenter(camera, targets) {
    if (!camera || !targets || !targets.length) return null;
    const list = Array.isArray(targets) ? targets : [targets];
    for (let i = 0; i < list.length; i++) {
      const obj = list[i];
      if (!Painter.isPaintable(obj)) continue;
      obj.updateWorldMatrix(true, false);
      const geo = obj.geometry;
      const bs = geo.getBoundingSphere ? geo.getBoundingSphere() : null;
      const localC = bs ? bs.center : new Vec3(0, 0, 0);
      const worldC = localC.clone().applyMatrix4(obj.matrixWorld);
      _proj.copy(worldC).project(camera);
      if (Number.isFinite(_proj.x) && Number.isFinite(_proj.y)) {
        const hit = this.pickSurface(camera, _proj.x, _proj.y, list);
        if (hit) {
          this.hover = hit;
          return hit;
        }
      }
    }
    const fallback = this.pickSurface(camera, 0, 0, list);
    if (fallback) this.hover = fallback;
    return fallback;
  }

  _fillTangentBasis(d, tangentVec) {
    const nx = d.nx, ny = d.ny, nz = d.nz;
    let tx = 0, ty = 0, tz = 0;
    if (tangentVec) {
      const dot = tangentVec.x * nx + tangentVec.y * ny + tangentVec.z * nz;
      tx = tangentVec.x - nx * dot;
      ty = tangentVec.y - ny * dot;
      tz = tangentVec.z - nz * dot;
    }
    let tLen = Math.hypot(tx, ty, tz);
    if (tLen < 1e-4) {
      const rx = Math.abs(ny) < 0.9 ? 0 : 1;
      const ry = Math.abs(ny) < 0.9 ? 1 : 0;
      const rz = 0;
      tx = ry * nz - rz * ny;
      ty = rz * nx - rx * nz;
      tz = rx * ny - ry * nx;
      tLen = Math.hypot(tx, ty, tz) || 1;
    }
    tx /= tLen; ty /= tLen; tz /= tLen;
    const bx = ny * tz - nz * ty;
    const by = nz * tx - nx * tz;
    const bz = nx * ty - ny * tx;
    const bLen = Math.hypot(bx, by, bz) || 1;
    d.tx = tx; d.ty = ty; d.tz = tz;
    d.bx = bx / bLen; d.by = by / bLen; d.bz = bz / bLen;
  }

  _fillSymmetryDabs(localPoint, localNormal, tangentVec = null) {
    const d0 = this._symDabs[0];
    d0.cx = localPoint.x; d0.cy = localPoint.y; d0.cz = localPoint.z;
    d0.nx = localNormal.x; d0.ny = localNormal.y; d0.nz = localNormal.z;
    this._fillTangentBasis(d0, tangentVec);
    let count = 1;
    const d1 = this._symDabs[1];
    if (this.symmetry === 'x' && Math.abs(localPoint.x) > 1e-4) {
      d1.cx = -localPoint.x; d1.cy = localPoint.y; d1.cz = localPoint.z;
      d1.nx = -localNormal.x; d1.ny = localNormal.y; d1.nz = localNormal.z;
      d1.tx = -d0.tx; d1.ty = d0.ty; d1.tz = d0.tz;
      d1.bx = -d0.bx; d1.by = d0.by; d1.bz = d0.bz;
      count = 2;
    } else if (this.symmetry === 'y' && Math.abs(localPoint.y) > 1e-4) {
      d1.cx = localPoint.x; d1.cy = -localPoint.y; d1.cz = localPoint.z;
      d1.nx = localNormal.x; d1.ny = -localNormal.y; d1.nz = localNormal.z;
      d1.tx = d0.tx; d1.ty = -d0.ty; d1.tz = d0.tz;
      d1.bx = d0.bx; d1.by = -d0.by; d1.bz = d0.bz;
      count = 2;
    } else if (this.symmetry === 'z' && Math.abs(localPoint.z) > 1e-4) {
      d1.cx = localPoint.x; d1.cy = localPoint.y; d1.cz = -localPoint.z;
      d1.nx = localNormal.x; d1.ny = localNormal.y; d1.nz = -localNormal.z;
      d1.tx = d0.tx; d1.ty = d0.ty; d1.tz = -d0.tz;
      d1.bx = d0.bx; d1.by = d0.by; d1.bz = -d0.bz;
      count = 2;
    }
    this._symCount = count;
    return count;
  }

  _computeLocalRadius(mesh) {
    const e = mesh.matrixWorld.elements;
    const sx = Math.hypot(e[0], e[1], e[2]);
    const sy = Math.hypot(e[4], e[5], e[6]);
    const sz = Math.hypot(e[8], e[9], e[10]);
    const maxS = Math.max(1e-4, sx, sy, sz);
    return Math.max(0.01, this.radius / maxS);
  }

  _sampleColorAtHit(mesh, hit, scene = null) {
    const mode = this.paintMode === 'vertex' ? 'vertex' : 'texture';
    const mat = getMeshPrimaryMaterial(mesh);
    if (mode === 'vertex') {
      const colAttr = mesh.geometry?.attributes?.color;
      if (colAttr && hit.face) {
        const stride = colAttr.itemSize || 4;
        const ia = hit.face.a * stride;
        const arr = colAttr.array;
        return rgbToHex(arr[ia] * 255, arr[ia + 1] * 255, arr[ia + 2] * 255);
      }
      if (mat?.color) {
        return rgbToHex(mat.color.r * 255, mat.color.g * 255, mat.color.b * 255);
      }
      return this.color;
    }

    if (mat?.map) {
      const tex = Painter.ensurePaintTexture(mesh, { resolution: this.resolution, scene });
      if (tex && tex.mipmaps?.[0]?.data && hit.uv) {
        const mip = tex.mipmaps[0];
        const u = wrapUnit(hit.uv.x);
        const v = wrapUnit(hit.uv.y);
        const px = Math.max(0, Math.min(mip.width - 1, Math.floor(u * mip.width)));
        const py = Math.max(0, Math.min(mip.height - 1, Math.floor(v * mip.height)));
        const o = (py * mip.width + px) * 4;
        if (mip.data[o + 3] > 0) {
          return rgbToHex(mip.data[o], mip.data[o + 1], mip.data[o + 2]);
        }
      }
    }
    if (mat?.color) {
      return rgbToHex(mat.color.r * 255, mat.color.g * 255, mat.color.b * 255);
    }
    return this.color;
  }

  _nextTouchedStamp(totalPx) {
    if (!this._touchedStamp || this._touchedStamp.length < totalPx) {
      this._touchedStamp = new Uint32Array(totalPx);
      this._touchedStampId = 1;
    } else if (++this._touchedStampId >= 0x7ffffff0) {
      this._touchedStamp.fill(0);
      this._touchedStampId = 1;
    }
    return this._touchedStampId;
  }

  _cancelPendingMove() {
    if (this._moveRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._moveRaf);
    }
    this._moveRaf = 0;
    this._pendingMoves.length = 0;
  }

  _filterStrokePoint(ndcX, ndcY, nowMs) {
    const f = this._smoothFilter;
    if (!f) {
      this._smoothFilter = { x: ndcX, y: ndcY, t: nowMs };
      return { x: ndcX, y: ndcY };
    }
    const dtSec = Math.max(1 / 240, Math.min(0.1, (nowMs - f.t) * 0.001));
    const dist = Math.hypot(ndcX - f.x, ndcY - f.y);
    const speed = dist / dtSec;
    const tFast = Math.max(0, Math.min(1, (speed - 0.1) / 1.65));
    const alpha = this._isMobile
      ? (0.34 + 0.58 * tFast)
      : (0.44 + 0.5 * tFast);
    f.x += (ndcX - f.x) * alpha;
    f.y += (ndcY - f.y) * alpha;
    f.t = nowMs;
    return { x: f.x, y: f.y };
  }

  _isSegmentCapableTool(tool, preset) {
    if (tool === 'eraser' || tool === 'airbrush') return true;
    if (tool === 'brush') {
      return preset === 'round' || preset === 'hard' || preset === 'soft' ||
        preset === 'pixel' || preset === 'chisel' || preset === 'rake';
    }
    return false;
  }

  beginStroke(mesh, hit, camera, opts = {}) {
    if (!Painter.isPaintable(mesh) || !hit) return false;
    if (this._stroke) this.commitStroke();

    const scene = opts.scene || null;
    if (this.tool === 'picker') {
      const picked = this._sampleColorAtHit(mesh, hit, scene);
      this.setColor(picked);
      opts.onColorPick?.(this.color, mesh, hit);
      return false;
    }

    const mode = this.paintMode === 'vertex' ? 'vertex' : 'texture';
    Painter.ensureUniqueResources(mesh, scene);

    if (mode === 'vertex') {
      const colAttr = Painter.ensureVertexColors(mesh, { scene });
      if (!colAttr) return false;
      const vCount = colAttr.count;
      const startSnap = new Float32Array(colAttr.array);
      const mask = new Float32Array(vCount);
      const touchedFlag = new Uint8Array(vCount);
      const touched = [];

      this._stroke = {
        mode: 'vertex',
        tool: this.tool,
        brushPreset: this.tool === 'brush' ? this.brushPreset : 'round',
        dabSeed: 1,
        mesh,
        geometry: mesh.geometry,
        colAttr,
        startSnap,
        baseSnap: mesh.geometry._paintBaseColors || startSnap,
        mask,
        touchedFlag,
        touched,
        rgb: parseHexColor(this.color),
        smudgeColor: null,
        lastLocal: hit.localPoint.clone(),
        lastNormal: hit.localNormal.clone(),
        lastTangent: new Vec3(0, 0, 0),
        hasTangent: false,
        hitUv: hit.uv ? hit.uv.clone() : null,
        camera,
      };
    } else {
      const tex = Painter.ensurePaintTexture(mesh, { resolution: this.resolution, scene });
      if (!tex || !tex.mipmaps?.[0]?.data) return false;
      const mip = tex.mipmaps[0];
      const totalPx = mip.width * mip.height;
      const needBytes = totalPx * 4;

      if (!this._alphaMask || this._alphaMask.length < totalPx || !(this._alphaMask instanceof Float32Array)) {
        this._alphaMask = new Float32Array(totalPx);
      }
      if (!this._startSnapTex || this._startSnapTex.length < needBytes) {
        this._startSnapTex = new Uint8Array(needBytes);
      }
      const needAccum = this.tool === 'airbrush' || this.tool === 'blur' || this.tool === 'smudge';
      if (needAccum && (!this._accumTex || this._accumTex.length < needBytes)) {
        this._accumTex = new Float32Array(needBytes);
      }
      const stampId = this._nextTouchedStamp(totalPx);
      const baseSnap = tex.userData?.basePixels || null;

      this._stroke = {
        mode: 'texture',
        tool: this.tool,
        brushPreset: this.tool === 'brush' ? this.brushPreset : 'round',
        dabSeed: 1,
        mesh,
        geometry: mesh.geometry,
        texture: tex,
        width: mip.width,
        height: mip.height,
        data: mip.data,
        accumData: needAccum ? this._accumTex : null,
        startSnap: this._startSnapTex,
        baseSnap,
        alphaMask: this._alphaMask,
        touchedStamp: this._touchedStamp,
        stampId,
        touched: [],
        rgb: parseHexColor(this.color),
        smudgeColor: null,
        lastLocal: hit.localPoint.clone(),
        lastNormal: hit.localNormal.clone(),
        lastTangent: new Vec3(0, 0, 0),
        hasTangent: false,
        hitUv: hit.uv ? hit.uv.clone() : null,
        camera,
      };
    }

    if (this.tool === 'fill') {
      applyBucketFillImpl(this, hit);
    } else {
      this._applyDab(hit.localPoint, hit.localNormal, 1);
    }
    (opts.onStrokeStep || this._attached?.onStrokeStep)?.(this._stroke);
    return true;
  }

  stepStroke(camera, ndcX, ndcY, opts = {}) {
    if (!this._stroke) return null;
    if (this._stroke.tool === 'fill') return this.hover;

    const st = this._stroke;
    const hit = this.pickSurface(camera, ndcX, ndcY, [st.mesh]);
    if (!hit) return null;

    const prev = st.lastLocal;
    const curr = hit.localPoint;
    const dx = curr.x - prev.x;
    const dy = curr.y - prev.y;
    const dz = curr.z - prev.z;
    const dist = Math.hypot(dx, dy, dz);
    const localR = this._computeLocalRadius(st.mesh);
    const isMobile = this._isMobile;
    const preset = st.tool === 'brush' ? (st.brushPreset || 'round') : 'round';

    let dirX = 0, dirY = 0, dirZ = 0;
    if (dist > 1e-5) {
      const invD = 1 / dist;
      dirX = dx * invD;
      dirY = dy * invD;
      dirZ = dz * invD;
    }

    if (this._isSegmentCapableTool(st.tool, preset)) {
      if (dist <= 1e-5) {
        this._applyDab(curr, hit.localNormal, 0.35);
      } else {
        const subSegs = dist <= localR * 0.35
          ? 1
          : Math.min(isMobile ? 4 : 6, Math.max(2, Math.ceil(dist / Math.max(0.03, localR * 0.6))));

        const prevTan = st.hasTangent ? st.lastTangent : null;
        const m0x = prevTan ? prevTan.x * dist * 0.5 : dx * 0.5;
        const m0y = prevTan ? prevTan.y * dist * 0.5 : dy * 0.5;
        const m0z = prevTan ? prevTan.z * dist * 0.5 : dz * 0.5;
        const endTanX = prevTan ? (prevTan.x * 0.25 + dirX * 0.75) : dirX;
        const endTanY = prevTan ? (prevTan.y * 0.25 + dirY * 0.75) : dirY;
        const endTanZ = prevTan ? (prevTan.z * 0.25 + dirZ * 0.75) : dirZ;
        const endTanLen = Math.hypot(endTanX, endTanY, endTanZ) || 1;
        const m1x = (endTanX / endTanLen) * dist * 0.5;
        const m1y = (endTanY / endTanLen) * dist * 0.5;
        const m1z = (endTanZ / endTanLen) * dist * 0.5;

        const prevN = st.lastNormal;
        const currN = hit.localNormal;
        let lx0 = prev.x, ly0 = prev.y, lz0 = prev.z;
        for (let s = 1; s <= subSegs; s++) {
          const t = s / subSegs;
          let lx1, ly1, lz1;
          if (subSegs === 1) {
            lx1 = curr.x; ly1 = curr.y; lz1 = curr.z;
          } else {
            const t2 = t * t, t3 = t2 * t;
            const h00 = 2 * t3 - 3 * t2 + 1;
            const h10 = t3 - 2 * t2 + t;
            const h01 = -2 * t3 + 3 * t2;
            const h11 = t3 - t2;
            lx1 = h00 * prev.x + h10 * m0x + h01 * curr.x + h11 * m1x;
            ly1 = h00 * prev.y + h10 * m0y + h01 * curr.y + h11 * m1y;
            lz1 = h00 * prev.z + h10 * m0z + h01 * curr.z + h11 * m1z;
          }
          const tMid = (s - 0.5) / subSegs;
          let nx = prevN.x + (currN.x - prevN.x) * tMid;
          let ny = prevN.y + (currN.y - prevN.y) * tMid;
          let nz = prevN.z + (currN.z - prevN.z) * tMid;
          const nLen = Math.hypot(nx, ny, nz) || 1;
          nx /= nLen; ny /= nLen; nz /= nLen;

          const seg = this._segPool[s - 1];
          this._initSegment(seg, lx0, ly0, lz0, lx1, ly1, lz1, nx, ny, nz, localR);
          lx0 = lx1; ly0 = ly1; lz0 = lz1;
        }
        const airFlow = st.tool === 'airbrush'
          ? Math.max(0.35, Math.min(1.6, dist / Math.max(0.002, localR * 0.28)))
          : 1;
        this._applySegments(subSegs, localR, airFlow);
      }
      if (dist > 1e-5) {
        if (st.hasTangent) {
          const lt = st.lastTangent;
          lt.set(lt.x * 0.42 + dirX * 0.58, lt.y * 0.42 + dirY * 0.58, lt.z * 0.42 + dirZ * 0.58).normalize();
        } else {
          st.lastTangent.set(dirX, dirY, dirZ);
          st.hasTangent = true;
        }
      }
    } else {
      const isScatter = preset === 'stipple' || preset === 'splatter';
      const refStep = Math.max(0.002, localR * (isMobile ? 0.16 : 0.12));
      const stepSize = isScatter
        ? Math.max(0.003, localR * (isMobile ? 0.34 : 0.22))
        : Math.max(0.002, localR * (isMobile ? 0.24 : 0.13));
      const maxSteps = isMobile ? (isScatter ? 12 : 16) : (isScatter ? 28 : 40);

      if (dist > 1e-5) {
        if (st.hasTangent) {
          const lt = st.lastTangent;
          lt.set(lt.x * 0.45 + dirX * 0.55, lt.y * 0.45 + dirY * 0.55, lt.z * 0.45 + dirZ * 0.55).normalize();
        } else {
          st.lastTangent.set(dirX, dirY, dirZ);
          st.hasTangent = true;
        }
      }

      if (dist > stepSize) {
        const steps = Math.min(maxSteps, Math.ceil(dist / stepSize));
        const actualStepDist = dist / steps;
        const flowScale = Math.max(0.3, Math.min(1, actualStepDist / refStep));
        const prevTan = st.hasTangent ? st.lastTangent : null;
        const m0x = prevTan ? prevTan.x * dist * 0.5 : dx * 0.5;
        const m0y = prevTan ? prevTan.y * dist * 0.5 : dy * 0.5;
        const m0z = prevTan ? prevTan.z * dist * 0.5 : dz * 0.5;
        const m1x = dirX * dist * 0.5;
        const m1y = dirY * dist * 0.5;
        const m1z = dirZ * dist * 0.5;

        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const t2 = t * t, t3 = t2 * t;
          const h00 = 2 * t3 - 3 * t2 + 1;
          const h10 = t3 - 2 * t2 + t;
          const h01 = -2 * t3 + 3 * t2;
          const h11 = t3 - t2;

          _tmpLocal.set(
            h00 * prev.x + h10 * m0x + h01 * curr.x + h11 * m1x,
            h00 * prev.y + h10 * m0y + h01 * curr.y + h11 * m1y,
            h00 * prev.z + h10 * m0z + h01 * curr.z + h11 * m1z
          );
          _tmpNormal.copy(st.lastNormal).lerp(hit.localNormal, t).normalize();
          this._applyDab(_tmpLocal, _tmpNormal, flowScale);
        }
        st.lastTangent.set(dirX, dirY, dirZ);
        st.hasTangent = true;
      } else {
        const flowScale = Math.max(0.35, Math.min(1, dist > 1e-5 ? dist / refStep : 1));
        this._applyDab(curr, hit.localNormal, flowScale);
      }
    }

    st.lastLocal.copy(curr);
    st.lastNormal.copy(hit.localNormal);
    if (hit.uv && st.hitUv) {
      st.hitUv.x = hit.uv.x;
      st.hitUv.y = hit.uv.y;
    }
    (opts.onStrokeStep || this._attached?.onStrokeStep)?.(st);
    return hit;
  }

  _initSegment(seg, ax, ay, az, bx, by, bz, nx, ny, nz, pad) {
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const lenSq = abx * abx + aby * aby + abz * abz;
    seg.ax = ax; seg.ay = ay; seg.az = az;
    seg.bx = bx; seg.by = by; seg.bz = bz;
    seg.abx = abx; seg.aby = aby; seg.abz = abz;
    seg.lenSq = lenSq;
    seg.invLenSq = lenSq > 1e-12 ? 1 / lenSq : 0;
    seg.nx = nx; seg.ny = ny; seg.nz = nz;

    let tx = 0, ty = 0, tz = 0;
    if (lenSq > 1e-12) {
      const dot = abx * nx + aby * ny + abz * nz;
      tx = abx - nx * dot;
      ty = aby - ny * dot;
      tz = abz - nz * dot;
    }
    let tLen = Math.hypot(tx, ty, tz);
    if (tLen < 1e-4) {
      const rx = Math.abs(ny) < 0.9 ? 0 : 1;
      const ry = Math.abs(ny) < 0.9 ? 1 : 0;
      tx = ry * nz;
      ty = -rx * nz;
      tz = rx * ny - ry * nx;
      tLen = Math.hypot(tx, ty, tz) || 1;
    }
    tx /= tLen; ty /= tLen; tz /= tLen;
    const bxv = ny * tz - nz * ty;
    const byv = nz * tx - nx * tz;
    const bzv = nx * ty - ny * tx;
    const bLen = Math.hypot(bxv, byv, bzv) || 1;
    seg.tx = tx; seg.ty = ty; seg.tz = tz;
    seg.bxv = bxv / bLen; seg.byv = byv / bLen; seg.bzv = bzv / bLen;
    seg.minX = (ax < bx ? ax : bx) - pad;
    seg.minY = (ay < by ? ay : by) - pad;
    seg.minZ = (az < bz ? az : bz) - pad;
    seg.maxX = (ax > bx ? ax : bx) + pad;
    seg.maxY = (ay > by ? ay : by) + pad;
    seg.maxZ = (az > bz ? az : bz) + pad;
  }

  _cloneMirroredSegment(src, dst, sym, pad) {
    let ax = src.ax, ay = src.ay, az = src.az;
    let bx = src.bx, by = src.by, bz = src.bz;
    let nx = src.nx, ny = src.ny, nz = src.nz;
    let tx = src.tx, ty = src.ty, tz = src.tz;
    let bxv = src.bxv, byv = src.byv, bzv = src.bzv;
    if (sym === 'x') {
      ax = -ax; bx = -bx; nx = -nx; tx = -tx; bxv = -bxv;
    } else if (sym === 'y') {
      ay = -ay; by = -by; ny = -ny; ty = -ty; byv = -byv;
    } else if (sym === 'z') {
      az = -az; bz = -bz; nz = -nz; tz = -tz; bzv = -bzv;
    }
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    dst.ax = ax; dst.ay = ay; dst.az = az;
    dst.bx = bx; dst.by = by; dst.bz = bz;
    dst.abx = abx; dst.aby = aby; dst.abz = abz;
    dst.lenSq = src.lenSq; dst.invLenSq = src.invLenSq;
    dst.nx = nx; dst.ny = ny; dst.nz = nz;
    dst.tx = tx; dst.ty = ty; dst.tz = tz;
    dst.bxv = bxv; dst.byv = byv; dst.bzv = bzv;
    dst.minX = (ax < bx ? ax : bx) - pad;
    dst.minY = (ay < by ? ay : by) - pad;
    dst.minZ = (az < bz ? az : bz) - pad;
    dst.maxX = (ax > bx ? ax : bx) + pad;
    dst.maxY = (ay > by ? ay : by) + pad;
    dst.maxZ = (az > bz ? az : bz) + pad;
  }

  _recordVertex(st, vIdx) {
    if (!st.touchedFlag[vIdx]) {
      st.touchedFlag[vIdx] = 1;
      st.touched.push(vIdx);
    }
  }

  _touchTexel(st, pxIdx) {
    if (st.touchedStamp[pxIdx] !== st.stampId) {
      st.touchedStamp[pxIdx] = st.stampId;
      st.touched.push(pxIdx);
      st.alphaMask[pxIdx] = 0;
      const po = pxIdx * 4;
      const data = st.data;
      const snap = st.startSnap;
      snap[po] = data[po];
      snap[po + 1] = data[po + 1];
      snap[po + 2] = data[po + 2];
      snap[po + 3] = data[po + 3];
      if (st.accumData) {
        const acc = st.accumData;
        acc[po] = data[po];
        acc[po + 1] = data[po + 1];
        acc[po + 2] = data[po + 2];
        acc[po + 3] = data[po + 3];
      }
    }
  }

  _applySegments(segCount, localR, flowScale = 1) {
    const st = this._stroke;
    if (!st || segCount <= 0) return;

    let totalSegs = segCount;
    const sym = this.symmetry;
    if (sym === 'x' || sym === 'y' || sym === 'z') {
      let mirrorAxisSign = false;
      for (let i = 0; i < segCount; i++) {
        const s = this._segPool[i];
        const v0 = sym === 'x' ? s.ax : sym === 'y' ? s.ay : s.az;
        const v1 = sym === 'x' ? s.bx : sym === 'y' ? s.by : s.bz;
        if (Math.abs(v0) > 1e-4 || Math.abs(v1) > 1e-4) { mirrorAxisSign = true; break; }
      }
      if (mirrorAxisSign) {
        for (let i = 0; i < segCount; i++) {
          this._cloneMirroredSegment(this._segPool[i], this._segPool[segCount + i], sym, localR);
        }
        totalSegs = segCount * 2;
      }
    }

    const r2 = localR * localR;
    const strength = Math.max(0.02, Math.min(1, Number(this.strength) || 0.5));
    const hardness = Math.max(0, Math.min(1, Number(this.hardness) ?? 0.45));

    if (st.mode === 'vertex') {
      applyVertexSegmentsImpl(this, st, this._segPool, totalSegs, localR, r2, strength, hardness, flowScale);
      return;
    }
    applyTextureSegmentsImpl(this, st, this._segPool, totalSegs, localR, r2, strength, hardness, flowScale);
  }

  _applyDab(localPoint, localNormal, flowScale = 1) {
    const st = this._stroke;
    if (!st) return;

    const localR = this._computeLocalRadius(st.mesh);
    const r2 = localR * localR;
    const symCount = this._fillSymmetryDabs(
      localPoint,
      localNormal,
      st.hasTangent ? st.lastTangent : null
    );
    st.dabSeed = ((st.dabSeed || 0) + 1) | 0;
    if (st.brushPreset === 'splatter') {
      fillSplatterDrops(st.dabSeed, this._splatterDrops);
    }
    const strength = Math.max(0.02, Math.min(1, Number(this.strength) || 0.5));
    const hardness = Math.max(0, Math.min(1, Number(this.hardness) ?? 0.45));

    if (st.mode === 'vertex') {
      applyVertexDabImpl(this, st, this._symDabs, symCount, localR, r2, strength, hardness, flowScale);
      return;
    }
    applyTextureDabImpl(this, st, this._symDabs, symCount, localR, r2, strength, hardness, flowScale);
  }

  commitStroke() {
    this._cancelPendingMove();
    this._smoothFilter = null;
    const st = this._stroke;
    if (!st) return null;
    this._stroke = null;

    if (st.mode === 'texture' && st.texture?._deferMipmaps) {
      st.texture.needsUpdate = true;
    }

    if (!st.touched.length) return null;
    const indices = new Uint32Array(st.touched);

    if (st.mode === 'vertex') {
      const stride = st.colAttr.itemSize || 4;
      const before = new Float32Array(indices.length * stride);
      const after = new Float32Array(indices.length * stride);
      const cur = st.colAttr.array;
      let dirty = false;
      for (let i = 0; i < indices.length; i++) {
        const vo = indices[i] * stride;
        const doff = i * stride;
        for (let k = 0; k < stride; k++) {
          before[doff + k] = st.startSnap[vo + k];
          after[doff + k] = cur[vo + k];
          if (Math.abs(before[doff + k] - after[doff + k]) > 1e-5) dirty = true;
        }
      }
      if (!dirty) return null;
      return {
        mesh: st.mesh,
        geometry: st.geometry,
        diff: { mode: 'vertex', indices, before, after },
      };
    }

    const before = new Uint8Array(indices.length * 4);
    const after = new Uint8Array(indices.length * 4);
    const cur = st.data;
    const snap = st.startSnap;
    let dirty = false;
    for (let i = 0; i < indices.length; i++) {
      const po = indices[i] * 4;
      const doff = i * 4;
      const r0 = snap[po], g0 = snap[po + 1], b0 = snap[po + 2], a0 = snap[po + 3];
      const r1 = cur[po], g1 = cur[po + 1], b1 = cur[po + 2], a1 = cur[po + 3];
      before[doff] = r0; before[doff + 1] = g0; before[doff + 2] = b0; before[doff + 3] = a0;
      after[doff] = r1; after[doff + 1] = g1; after[doff + 2] = b1; after[doff + 3] = a1;
      if (r0 !== r1 || g0 !== g1 || b0 !== b1 || a0 !== a1) dirty = true;
    }
    if (!dirty) return null;
    return {
      mesh: st.mesh,
      geometry: st.geometry,
      texture: st.texture,
      diff: { mode: 'texture', indices, before, after },
    };
  }

  cancelStroke() {
    this._cancelPendingMove();
    this._smoothFilter = null;
    const st = this._stroke;
    if (!st) return false;
    this._stroke = null;
    if (st.mode === 'vertex') {
      st.colAttr.array.set(st.startSnap);
      st.colAttr.needsUpdate = true;
    } else if (st.texture && st.data) {
      const data = st.data;
      const snap = st.startSnap;
      const touched = st.touched;
      for (let i = 0; i < touched.length; i++) {
        const po = touched[i] * 4;
        data[po] = snap[po];
        data[po + 1] = snap[po + 1];
        data[po + 2] = snap[po + 2];
        data[po + 3] = snap[po + 3];
      }
      st.texture.needsUpdate = true;
    }
    return true;
  }

  fillAll(mesh, colorHex = this.color, scene = null) {
    if (!Painter.isPaintable(mesh)) return null;
    Painter.ensureUniqueResources(mesh, scene);
    const [tr, tg, tb] = parseHexColor(colorHex);
    const mode = this.paintMode === 'vertex' ? 'vertex' : 'texture';

    if (mode === 'vertex') {
      const colAttr = Painter.ensureVertexColors(mesh, { scene });
      if (!colAttr) return null;
      const count = colAttr.count;
      const stride = colAttr.itemSize || 4;
      const arr = colAttr.array;
      const before = new Float32Array(arr);
      const rF = tr / 255, gF = tg / 255, bF = tb / 255;
      for (let i = 0; i < count; i++) {
        const o = i * stride;
        arr[o] = rF; arr[o + 1] = gF; arr[o + 2] = bF;
        if (stride === 4) arr[o + 3] = 1;
      }
      colAttr.needsUpdate = true;
      const indices = new Uint32Array(count);
      for (let i = 0; i < count; i++) indices[i] = i;
      return {
        mesh,
        geometry: mesh.geometry,
        diff: { mode: 'vertex', indices, before, after: new Float32Array(arr) },
      };
    }

    const tex = Painter.ensurePaintTexture(mesh, { resolution: this.resolution, scene });
    if (!tex || !tex.mipmaps?.[0]?.data) return null;
    const mip = tex.mipmaps[0];
    const data = mip.data;
    const before = new Uint8Array(data);
    const total = (data.length / 4) | 0;
    const uvOnly = tex.userData?.backgroundMode === 'uv-only' || tex.userData?.backgroundMode === 'transparent';
    const td = uvOnly ? getPaintTriData(mesh, mip.width, mip.height, true) : null;
    const owner = td?.pixelTriOwner || null;
    const gutter = td?.gutterSource || null;

    if (uvOnly && owner) {
      const tmp = new Uint32Array(total);
      let count = 0;
      for (let i = 0; i < total; i++) {
        if (owner[i] === -1 && (!gutter || gutter[i] < 0)) continue;
        tmp[count++] = i;
        const o = i * 4;
        data[o] = tr; data[o + 1] = tg; data[o + 2] = tb; data[o + 3] = 255;
      }
      const indices = count === total ? tmp : tmp.slice(0, count);
      tex.needsUpdate = true;
      return {
        mesh,
        geometry: mesh.geometry,
        texture: tex,
        diff: { mode: 'texture', indices, before, after: new Uint8Array(data) },
      };
    }

    const indices = new Uint32Array(total);
    for (let i = 0; i < total; i++) {
      indices[i] = i;
      const o = i * 4;
      data[o] = tr; data[o + 1] = tg; data[o + 2] = tb; data[o + 3] = 255;
    }
    tex.needsUpdate = true;
    return {
      mesh,
      geometry: mesh.geometry,
      texture: tex,
      diff: { mode: 'texture', indices, before, after: new Uint8Array(data) },
    };
  }

  clearPaint(mesh, scene = null) {
    if (!Painter.isPaintable(mesh)) return null;
    const mode = this.paintMode === 'vertex' ? 'vertex' : 'texture';

    if (mode === 'vertex') {
      const colAttr = mesh.geometry?.attributes?.color;
      if (!colAttr) return null;
      const base = mesh.geometry._paintBaseColors;
      const before = new Float32Array(colAttr.array);
      const count = colAttr.count;
      const indices = new Uint32Array(count);
      if (base && base.length === colAttr.array.length) {
        colAttr.array.set(base);
      } else {
        colAttr.array.fill(1);
      }
      for (let i = 0; i < count; i++) indices[i] = i;
      colAttr.needsUpdate = true;
      return {
        mesh,
        geometry: mesh.geometry,
        diff: { mode: 'vertex', indices, before, after: new Float32Array(colAttr.array) },
      };
    }

    const mat = getMeshPrimaryMaterial(mesh);
    const tex = mat?.map;
    if (!tex || !tex.userData?.isPaintTexture || !tex.mipmaps?.[0]?.data) {
      Painter.ensurePaintTexture(mesh, { resolution: this.resolution, scene });
      return null;
    }
    const data = tex.mipmaps[0].data;
    const base = tex.userData.basePixels;
    if (!base || base.length !== data.length) return null;
    const before = new Uint8Array(data);
    data.set(base);
    tex.needsUpdate = true;
    const total = (data.length / 4) | 0;
    const indices = new Uint32Array(total);
    for (let i = 0; i < total; i++) indices[i] = i;
    return {
      mesh,
      geometry: mesh.geometry,
      texture: tex,
      diff: { mode: 'texture', indices, before, after: new Uint8Array(data) },
    };
  }

  drawCursor(ctx, camera, width, height) {
    drawPainterCursor(this, ctx, camera, width, height);
  }

  drawScreenFallbackCursor(ctx, width, height) {
    drawPainterScreenFallbackCursor(this, ctx, width, height);
  }

  renderOverlay(canvas, camera, opts = {}) {
    return renderPainterOverlay(this, canvas, camera, opts);
  }

  drawAttachedOverlay(camera) {
    const cfg = this._attached;
    if (!this.enabled || !cfg || !cfg.overlay || cfg.overlay.hidden || !camera) return false;
    const targetEl = typeof cfg.pointerDownTarget === 'function'
      ? cfg.pointerDownTarget()
      : (cfg.pointerDownTarget || cfg.domElement);
    return this.renderOverlay(cfg.overlay, camera, {
      referenceElement: cfg.referenceElement || targetEl,
    });
  }

  _releasePointerCapture(pointerId = this._activePointerId) {
    if (this._captureEl && pointerId !== null && pointerId !== undefined) {
      try {
        if (this._captureEl.hasPointerCapture?.(pointerId)) {
          this._captureEl.releasePointerCapture(pointerId);
        }
      } catch (_) {}
    }
    this._captureEl = null;
  }

  attach(opts = {}) {
    return attachPainterEvents(this, opts);
  }

  detach() {
    this._cancelPendingMove();
    this._smoothFilter = null;
    if (this._cleanup) {
      this._cleanup();
      this._cleanup = null;
    }
    this._releasePointerCapture();
    this._activePointerId = null;
    this._pointers.clear();
    this._attached = null;
    return this;
  }
}
