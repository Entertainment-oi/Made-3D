import { rgbToHex } from './colorUtils.js';

const _uvWireCache = new WeakMap();
const _uvCheckerCache = new Map();
let _uvScratchCanvas = null;
let _uvScratchImgData = null;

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

  const mat = mesh.material;
  const tex = mat?.map || null;
  const hasMip = Boolean(tex && !tex.compressed && Array.isArray(tex.mipmaps) && tex.mipmaps[0]?.data);

  if (hasMip) {
    const mip = tex.mipmaps[0];
    const mw = mip.width;
    const mh = mip.height;
    const data = mip.data;
    if (mw > 0 && mh > 0 && data && data.length >= mw * mh * 4) {
      const dw = Math.min(w, mw);
      const dh = Math.min(h, mh);
      if (!_uvScratchCanvas && typeof document !== 'undefined') {
        _uvScratchCanvas = document.createElement('canvas');
      }
      if (_uvScratchCanvas) {
        if (_uvScratchCanvas.width !== dw) _uvScratchCanvas.width = dw;
        if (_uvScratchCanvas.height !== dh) _uvScratchCanvas.height = dh;
        const sctx = _uvScratchCanvas.getContext('2d');
        if (sctx) {
          if (!_uvScratchImgData || _uvScratchImgData.width !== dw || _uvScratchImgData.height !== dh) {
            _uvScratchImgData = sctx.createImageData(dw, dh);
          }
          const dst = _uvScratchImgData.data;
          const flip = tex.flipY === false;
          if (dw === mw && dh === mh) {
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
            const scaleX = mw / dw;
            const scaleY = mh / dh;
            for (let y = 0; y < dh; y++) {
              const sy = flip
                ? Math.max(0, Math.min(mh - 1, mh - 1 - Math.floor((y + 0.5) * scaleY)))
                : Math.max(0, Math.min(mh - 1, Math.floor((y + 0.5) * scaleY)));
              const srcRow = sy * mw;
              const dstRow = y * dw;
              for (let x = 0; x < dw; x++) {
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
          sctx.putImageData(_uvScratchImgData, 0, 0);
          ctx.save();
          ctx.imageSmoothingEnabled = opts.smooth !== false;
          ctx.drawImage(_uvScratchCanvas, 0, 0, w, h);
          ctx.restore();
        }
      }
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
    }
  } else if (mat?.color && mat?.vertexColors && mesh.geometry?.attributes?.color) {
    ctx.fillStyle = rgbToHex(mat.color.r * 255, mat.color.g * 255, mat.color.b * 255);
    ctx.fillRect(0, 0, w, h);
  }

  const geo = mesh.geometry;
  const uvAttr = geo?.attributes?.uv;
  if (!uvAttr || !uvAttr.array) return true;

  const uv = uvAttr.array;
  const idx = geo.index ? geo.index.array : null;
  const tris = idx ? (idx.length / 3) | 0 : ((uvAttr.count / 3) | 0);
  if (!tris) return true;

  const colAttr = geo.attributes?.color || null;
  if (!hasMip && !tex?.image && colAttr && colAttr.array && mat?.vertexColors) {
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
    const wireColor = opts.wireColor || 'rgba(255, 255, 255, 0.42)';
    const lineWidth = Math.max(0.75, opts.lineWidth || (w >= 400 ? 1.15 : 0.8));
    const uvVer = uvAttr.version ?? 0;
    const idxVer = geo.index ? (geo.index.version ?? 0) : -1;
    const wireKey = `${uvVer}|${idxVer}|${w}|${h}|${wireColor}|${lineWidth}`;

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

  return true;
}

/**
 * Genera un PNG Blob de la textura pintada o del canvas de mapa UV del modelo activo.
 */
export async function exportUvTextureBlobImpl(mesh, opts = {}) {
  if (typeof document === 'undefined' || !mesh) return null;
  const tex = mesh.material?.map;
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
  });
  return await new Promise((resolve) => cv.toBlob(resolve, 'image/png'));
}
