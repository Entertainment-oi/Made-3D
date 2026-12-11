import { rgbToHex } from './colorUtils.js';
import { getMeshPrimaryMaterial, getMeshUvAttribute } from './uvAtlas.js';

const _uvWireCache = new WeakMap();
const _uvCheckerCache = new Map();

function drawMeshUvWireframe(ctx, mesh, w, h, wireColor, lineWidth) {
  const geo = mesh?.geometry;
  const uvAttr = getMeshUvAttribute(mesh, geo);
  if (!uvAttr || !uvAttr.array) return;

  const mat = getMeshPrimaryMaterial(mesh);
  const tex = mat?.map || null;
  let uv = uvAttr.array;
  let uvTransformSig = 'id';
  if (tex && typeof tex.getUvMatrix === 'function') {
    const rx = tex.repeat?.x ?? 1;
    const ry = tex.repeat?.y ?? 1;
    const ox = tex.offset?.x ?? 0;
    const oy = tex.offset?.y ?? 0;
    const rot = tex.rotation || 0;
    if (Math.abs(rx - 1) > 1e-5 || Math.abs(ry - 1) > 1e-5 || Math.abs(ox) > 1e-5 || Math.abs(oy) > 1e-5 || Math.abs(rot) > 1e-5) {
      const m = tex.getUvMatrix();
      const xformed = new Float32Array(uv.length);
      for (let i = 0; i < uv.length; i += 2) {
        const u0 = uv[i], v0 = uv[i + 1];
        xformed[i] = m[0] * u0 + m[3] * v0 + m[6];
        xformed[i + 1] = m[1] * u0 + m[4] * v0 + m[7];
      }
      uv = xformed;
      uvTransformSig = `${rx.toFixed(4)},${ry.toFixed(4)},${ox.toFixed(4)},${oy.toFixed(4)},${rot.toFixed(4)}`;
    }
  }

  const idx = geo.index ? geo.index.array : null;
  const tris = idx ? (idx.length / 3) | 0 : ((uvAttr.count / 3) | 0);
  if (!tris) return;

  const uvVer = uvAttr.version ?? 0;
  const idxVer = geo.index ? (geo.index.version ?? 0) : -1;
  const tc = tex?.texCoord === 1 ? 1 : 0;
  const wireKey = `${tc}|${uvVer}|${idxVer}|${uvTransformSig}|${w}|${h}|${wireColor}|${lineWidth}`;

  let geoMap = _uvWireCache.get(geo);
  let wireCanvas = geoMap?.get(wireKey);
  if (!wireCanvas && typeof document !== 'undefined') {
    wireCanvas = document.createElement('canvas');
    wireCanvas.width = w;
    wireCanvas.height = h;
    const wctx = wireCanvas.getContext('2d');
    if (wctx) {
      const seenEdges = new Set();
      wctx.strokeStyle = wireColor;
      wctx.lineWidth = lineWidth;
      wctx.beginPath();
      for (let t = 0; t < tris; t++) {
        const t3 = t * 3;
        const ia = idx ? idx[t3] : t3;
        const ib = idx ? idx[t3 + 1] : t3 + 1;
        const ic = idx ? idx[t3 + 2] : t3 + 2;
        const pairs = [[ia, ib], [ib, ic], [ic, ia]];
        for (let p = 0; p < 3; p++) {
          const e0 = pairs[p][0];
          const e1 = pairs[p][1];
          const key = e0 < e1 ? (e0 * 1048576 + e1) : (e1 * 1048576 + e0);
          if (seenEdges.has(key)) continue;
          seenEdges.add(key);
          const u0 = uv[e0 * 2], v0 = uv[e0 * 2 + 1];
          const u1 = uv[e1 * 2], v1 = uv[e1 * 2 + 1];
          if (!Number.isFinite(u0) || !Number.isFinite(v0) || !Number.isFinite(u1) || !Number.isFinite(v1)) continue;
          wctx.moveTo(u0 * w, (1 - v0) * h);
          wctx.lineTo(u1 * w, (1 - v1) * h);
        }
      }
      wctx.stroke();
    }
    if (!geoMap) {
      geoMap = new Map();
      _uvWireCache.set(geo, geoMap);
    } else if (geoMap.size >= 6) {
      geoMap.clear();
    }
    geoMap.set(wireKey, wireCanvas);
  }

  if (wireCanvas) {
    ctx.drawImage(wireCanvas, 0, 0);
  } else {
    const seenEdges = new Set();
    ctx.save();
    ctx.strokeStyle = wireColor;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    for (let t = 0; t < tris; t++) {
      const t3 = t * 3;
      const ia = idx ? idx[t3] : t3;
      const ib = idx ? idx[t3 + 1] : t3 + 1;
      const ic = idx ? idx[t3 + 2] : t3 + 2;
      const pairs = [[ia, ib], [ib, ic], [ic, ia]];
      for (let p = 0; p < 3; p++) {
        const e0 = pairs[p][0];
        const e1 = pairs[p][1];
        const key = e0 < e1 ? (e0 * 1048576 + e1) : (e1 * 1048576 + e0);
        if (seenEdges.has(key)) continue;
        seenEdges.add(key);
        const u0 = uv[e0 * 2], v0 = uv[e0 * 2 + 1];
        const u1 = uv[e1 * 2], v1 = uv[e1 * 2 + 1];
        if (!Number.isFinite(u0) || !Number.isFinite(v0) || !Number.isFinite(u1) || !Number.isFinite(v1)) continue;
        ctx.moveTo(u0 * w, (1 - v0) * h);
        ctx.lineTo(u1 * w, (1 - v1) * h);
      }
    }
    ctx.stroke();
    ctx.restore();
  }
}

const _texCanvasCache = new WeakMap();

export function drawTextureToCanvas(ctx, tex, w, h, smooth = true) {
  if (!ctx || !tex) return false;
  const hasMip = Boolean(!tex.compressed && Array.isArray(tex.mipmaps) && tex.mipmaps[0]?.data);
  if (hasMip) {
    const mip = tex.mipmaps[0];
    const mw = mip.width;
    const mh = mip.height;
    const data = mip.data;
    if (mw > 0 && mh > 0 && data && data.length >= mw * mh * 4 && typeof document !== 'undefined') {
      const ver = tex.version ?? 0;
      const flip = tex.flipY === false;
      const maxDim = 2048;
      const cw = mw > maxDim ? maxDim : mw;
      const ch = mh > maxDim ? maxDim : mh;
      let entry = _texCanvasCache.get(tex);
      if (
        !entry ||
        entry.ver !== ver ||
        entry.mw !== mw ||
        entry.mh !== mh ||
        entry.cw !== cw ||
        entry.ch !== ch ||
        entry.flip !== flip
      ) {
        const canvas = entry?.canvas || document.createElement('canvas');
        if (canvas.width !== cw) canvas.width = cw;
        if (canvas.height !== ch) canvas.height = ch;
        const sctx = canvas.getContext('2d');
        if (!sctx || typeof sctx.createImageData !== 'function' || typeof sctx.putImageData !== 'function') {
          return false;
        }
        let imgData = entry?.imgData;
        if (!imgData || imgData.width !== cw || imgData.height !== ch) {
          imgData = sctx.createImageData(cw, ch);
        }
        const dst = imgData.data;
        if (cw === mw && ch === mh) {
          const rowBytes = mw * 4;
          if (flip) {
            for (let row = 0; row < mh; row++) {
              const srcOff = (mh - 1 - row) * rowBytes;
              dst.set(data.subarray(srcOff, srcOff + rowBytes), row * rowBytes);
            }
          } else {
            dst.set(data.subarray(0, mw * mh * 4));
          }
        } else {
          const scaleX = mw / cw;
          const scaleY = mh / ch;
          for (let y = 0; y < ch; y++) {
            const sy = flip
              ? Math.max(0, Math.min(mh - 1, mh - 1 - Math.floor((y + 0.5) * scaleY)))
              : Math.max(0, Math.min(mh - 1, Math.floor((y + 0.5) * scaleY)));
            const srcRow = sy * mw;
            const dstRow = y * cw;
            for (let x = 0; x < cw; x++) {
              const sx = Math.max(0, Math.min(mw - 1, Math.floor((x + 0.5) * scaleX)));
              const so = (srcRow + sx) * 4;
              const doff = (dstRow + x) * 4;
              dst[doff] = data[so];
              dst[doff + 1] = data[so + 1];
              dst[doff + 2] = data[so + 2];
              dst[doff + 3] = data[so + 3];
            }
          }
        }
        sctx.putImageData(imgData, 0, 0);
        entry = { canvas, sctx, imgData, ver, mw, mh, cw, ch, flip };
        _texCanvasCache.set(tex, entry);
      }
      ctx.save();
      ctx.imageSmoothingEnabled = smooth !== false;
      ctx.drawImage(entry.canvas, 0, 0, w, h);
      ctx.restore();
      return true;
    }
  } else if (tex?.image) {
    const img = tex.image;
    const iw = img.naturalWidth || img.videoWidth || img.width || 0;
    const ih = img.naturalHeight || img.videoHeight || img.height || 0;
    if (iw > 0 && ih > 0) {
      ctx.save();
      if (tex.flipY === false) {
        ctx.translate(0, h);
        ctx.scale(1, -1);
      }
      ctx.drawImage(img, 0, 0, w, h);
      ctx.restore();
      return true;
    }
  }
  return false;
}

/**
 * Renderiza una vista previa 2D de la textura activa y las islas UV de `mesh` sobre un canvas.
 */
export function renderUvPreviewImpl(canvas, mesh, opts = {}) {
  if (!canvas || typeof canvas.getContext !== 'function') return false;
  const w = Math.max(1, Number(opts.width) || canvas.width || 256);
  const h = Math.max(1, Number(opts.height) || canvas.height || 256);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  ctx.clearRect(0, 0, w, h);

  // Fondo de tablero sutil cacheado por tamaño
  const checkerKey = `${w}x${h}`;
  let checker = _uvCheckerCache.get(checkerKey);
  if (!checker && typeof document !== 'undefined') {
    checker = document.createElement('canvas');
    checker.width = w;
    checker.height = h;
    const cctx = checker.getContext('2d');
    if (cctx) {
      const tile = Math.max(8, Math.round(w / 16));
      cctx.fillStyle = '#181a20';
      cctx.fillRect(0, 0, w, h);
      cctx.fillStyle = '#20232b';
      for (let y = 0; y < h; y += tile) {
        for (let x = ((y / tile) & 1) ? tile : 0; x < w; x += tile * 2) {
          cctx.fillRect(x, y, tile, tile);
        }
      }
    }
    if (_uvCheckerCache.size > 6) _uvCheckerCache.clear();
    _uvCheckerCache.set(checkerKey, checker);
  }
  if (checker) {
    ctx.drawImage(checker, 0, 0);
  } else {
    const tile = Math.max(8, Math.round(w / 16));
    ctx.fillStyle = '#181a20';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#20232b';
    for (let y = 0; y < h; y += tile) {
      for (let x = ((y / tile) & 1) ? tile : 0; x < w; x += tile * 2) {
        ctx.fillRect(x, y, tile, tile);
      }
    }
  }

  if (!mesh) return true;

  const mat = getMeshPrimaryMaterial(mesh);
  const tex = mat?.map || null;
  const drewTex = drawTextureToCanvas(ctx, tex, w, h, opts.smooth !== false);
  if (!drewTex && mat?.color && mat?.vertexColors && mesh.geometry?.attributes?.color) {
    ctx.fillStyle = rgbToHex(mat.color.r * 255, mat.color.g * 255, mat.color.b * 255);
    ctx.fillRect(0, 0, w, h);
  }

  const geo = mesh.geometry;
  const uvAttr = getMeshUvAttribute(mesh, geo);
  if (!uvAttr || !uvAttr.array) return true;

  const uv = uvAttr.array;
  const idx = geo.index ? geo.index.array : null;
  const tris = idx ? (idx.length / 3) | 0 : ((uvAttr.count / 3) | 0);
  if (!tris) return true;

  const colAttr = geo.attributes?.color || null;
  if (!drewTex && colAttr && colAttr.array && mat?.vertexColors) {
    const ca = colAttr.array;
    const cs = colAttr.itemSize || 4;
    for (let t = 0; t < tris; t++) {
      const t3 = t * 3;
      const ia = idx ? idx[t3] : t3;
      const ib = idx ? idx[t3 + 1] : t3 + 1;
      const ic = idx ? idx[t3 + 2] : t3 + 2;
      const r = Math.round(((ca[ia * cs] + ca[ib * cs] + ca[ic * cs]) / 3) * 255);
      const g = Math.round(((ca[ia * cs + 1] + ca[ib * cs + 1] + ca[ic * cs + 1]) / 3) * 255);
      const b = Math.round(((ca[ia * cs + 2] + ca[ib * cs + 2] + ca[ic * cs + 2]) / 3) * 255);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.beginPath();
      ctx.moveTo(uv[ia * 2] * w, (1 - uv[ia * 2 + 1]) * h);
      ctx.lineTo(uv[ib * 2] * w, (1 - uv[ib * 2 + 1]) * h);
      ctx.lineTo(uv[ic * 2] * w, (1 - uv[ic * 2 + 1]) * h);
      ctx.closePath();
      ctx.fill();
    }
  }

  if (opts.showWireframe !== false) {
    const wireColor = opts.wireColor || 'rgba(255, 255, 255, 0.48)';
    const sibWireColor = opts.siblingWireColor || 'rgba(255, 255, 255, 0.22)';
    const lineWidth = Math.max(0.75, opts.lineWidth || (w >= 400 ? 1.15 : 0.8));

    if (Array.isArray(opts.siblingMeshes)) {
      for (const sib of opts.siblingMeshes) {
        if (!sib || sib === mesh) continue;
        drawMeshUvWireframe(ctx, sib, w, h, sibWireColor, Math.max(0.6, lineWidth * 0.85));
      }
    }
    drawMeshUvWireframe(ctx, mesh, w, h, wireColor, lineWidth);
  }

  return true;
}

/**
 * Genera un PNG Blob de una textura individual respetando su canal alfa transparente.
 */
export async function exportTextureBlobImpl(tex, opts = {}) {
  if (typeof document === 'undefined' || !tex) return null;
  const baseW = tex?.mipmaps?.[0]?.width || tex?.image?.naturalWidth || tex?.image?.width || opts.size || 1024;
  const baseH = tex?.mipmaps?.[0]?.height || tex?.image?.naturalHeight || tex?.image?.height || opts.size || 1024;
  const w = Math.max(64, Math.min(8192, Math.round(Number(opts.width) || baseW)));
  const h = Math.max(64, Math.min(8192, Math.round(Number(opts.height) || baseH)));
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, w, h);
  if (!drawTextureToCanvas(ctx, tex, w, h, opts.smooth !== false)) return null;
  return await new Promise((resolve) => cv.toBlob(resolve, 'image/png'));
}

/**
 * Genera un PNG Blob de la textura pintada o del canvas de mapa UV del modelo activo.
 */
export async function exportUvTextureBlobImpl(mesh, opts = {}) {
  if (typeof document === 'undefined' || !mesh) return null;
  const mat = getMeshPrimaryMaterial(mesh);
  const tex = mat?.map || null;
  if (!opts.includeWireframe && tex) {
    const rawBlob = await exportTextureBlobImpl(tex, opts);
    if (rawBlob) return rawBlob;
  }
  const baseW = tex?.mipmaps?.[0]?.width || tex?.image?.width || opts.size || 1024;
  const baseH = tex?.mipmaps?.[0]?.height || tex?.image?.height || opts.size || 1024;
  const w = Math.max(64, Math.min(8192, Math.round(Number(opts.width) || baseW)));
  const h = Math.max(64, Math.min(8192, Math.round(Number(opts.height) || baseH)));
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  renderUvPreviewImpl(cv, mesh, {
    width: w,
    height: h,
    showWireframe: Boolean(opts.includeWireframe),
    wireColor: opts.wireColor,
    siblingMeshes: opts.siblingMeshes,
  });
  return await new Promise((resolve) => cv.toBlob(resolve, 'image/png'));
}

