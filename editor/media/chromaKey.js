export const CHROMA_PRESETS = Object.freeze({
  none: { id: 'none', label: 'Original', color: '#000000' },
  green: { id: 'green', label: 'Verde', color: '#00b140' },
  white: { id: 'white', label: 'Blanco', color: '#ffffff' },
  black: { id: 'black', label: 'Negro', color: '#000000' },
  blue: { id: 'blue', label: 'Azul', color: '#0047bb' },
  custom: { id: 'custom', label: 'Color', color: '#00b140' },
});

const SQRT3 = Math.sqrt(3);

export function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

export function parseHexColor(hex = '#00b140') {
  const clean = String(hex || '')
    .trim()
    .replace(/^#/, '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return { r, g, b };
    }
  }
  if (clean.length === 6) {
    const num = parseInt(clean, 16);
    if (Number.isFinite(num)) {
      return {
        r: (num >> 16) & 0xff,
        g: (num >> 8) & 0xff,
        b: num & 0xff,
      };
    }
  }
  return { r: 0, g: 177, b: 64 };
}

export function rgbToHex(r, g, b) {
  const toByte = (v) =>
    Math.max(0, Math.min(255, Math.round(Number(v) || 0)))
      .toString(16)
      .padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

export function normalizeChromaConfig(cfg = {}) {
  const preset = cfg?.preset && cfg.preset in CHROMA_PRESETS ? cfg.preset : 'none';
  const presetInfo = CHROMA_PRESETS[preset];
  const color =
    preset === 'custom'
      ? rgbToHex(...Object.values(parseHexColor(cfg?.color || presetInfo.color)))
      : preset === 'none'
      ? rgbToHex(...Object.values(parseHexColor(cfg?.color || '#00b140')))
      : presetInfo.color;
  const tolerance = cfg?.tolerance !== undefined ? clamp01(cfg.tolerance) : 0.26;
  const softness = cfg?.softness !== undefined ? clamp01(cfg.softness) : 0.12;
  return { preset, color, tolerance, softness };
}

export function applyChromaKeyToImageData(srcImageData, dstImageData = null, opts = {}) {
  const src = srcImageData?.data ? srcImageData.data : srcImageData;
  if (!src) return dstImageData;

  const dst = dstImageData?.data ? dstImageData.data : (dstImageData || new Uint8ClampedArray(src.length));
  const chroma = normalizeChromaConfig(opts);
  const opacity = opts?.opacity !== undefined ? clamp01(opts.opacity) : 1;

  if (chroma.preset === 'none') {
    if (opacity >= 0.999) {
      if (dst !== src) dst.set(src);
      return dstImageData || dst;
    }
    for (let i = 0; i < src.length; i += 4) {
      dst[i] = src[i];
      dst[i + 1] = src[i + 1];
      dst[i + 2] = src[i + 2];
      dst[i + 3] = Math.round(src[i + 3] * opacity);
    }
    return dstImageData || dst;
  }

  const target = parseHexColor(chroma.color);
  const tr = target.r / 255;
  const tg = target.g / 255;
  const tb = target.b / 255;

  const tol = Math.max(0.005, Math.min(0.95, chroma.tolerance));
  const soft = Math.max(0.001, Math.min(0.65, chroma.softness));
  const high = tol + soft;
  const invSoft = 1 / (high - tol);

  const isGreenKey = chroma.preset === 'green' || (chroma.preset === 'custom' && tg > tr + 0.14 && tg > tb + 0.14);
  const isBlueKey = chroma.preset === 'blue' || (chroma.preset === 'custom' && tb > tr + 0.14 && tb > tg + 0.14);

  for (let i = 0; i < src.length; i += 4) {
    let r = src[i];
    let g = src[i + 1];
    let b = src[i + 2];
    const srcA = src[i + 3];

    if (srcA === 0) {
      dst[i] = r;
      dst[i + 1] = g;
      dst[i + 2] = b;
      dst[i + 3] = 0;
      continue;
    }

    const nr = r / 255;
    const ng = g / 255;
    const nb = b / 255;
    const dr = nr - tr;
    const dg = ng - tg;
    const db = nb - tb;
    const dist = Math.sqrt(dr * dr + dg * dg + db * db) / SQRT3;

    let keyAlpha = 1;
    if (dist <= tol) {
      keyAlpha = 0;
    } else if (dist < high) {
      const t = (dist - tol) * invSoft;
      keyAlpha = t * t * (3 - 2 * t);
      if (isGreenKey) {
        const avgRB = (r + b) * 0.5;
        if (g > avgRB) g = Math.round(avgRB + (g - avgRB) * keyAlpha);
      } else if (isBlueKey) {
        const avgRG = (r + g) * 0.5;
        if (b > avgRG) b = Math.round(avgRG + (b - avgRG) * keyAlpha);
      }
    }

    dst[i] = r;
    dst[i + 1] = g;
    dst[i + 2] = b;
    dst[i + 3] = Math.round(srcA * keyAlpha * opacity);
  }

  return dstImageData || dst;
}

const _scratchByTarget = typeof WeakMap === 'function' ? new WeakMap() : null;

function getSourceDimensions(source) {
  if (!source) return { width: 0, height: 0 };
  const width = source.naturalWidth || source.videoWidth || source.width || 0;
  const height = source.naturalHeight || source.videoHeight || source.height || 0;
  return { width, height };
}

export function renderSourceToChromaCanvas(source, targetCanvas, opts = {}) {
  if (!source || !targetCanvas || typeof document === 'undefined') return null;
  const { width: rawW, height: rawH } = getSourceDimensions(source);
  if (!(rawW > 0) || !(rawH > 0)) return null;

  const maxDim = Math.max(64, Number(opts.maxDim) || 1920);
  const scale = Math.max(rawW, rawH) > maxDim ? maxDim / Math.max(rawW, rawH) : 1;
  const w = Math.max(1, Math.round(rawW * scale));
  const h = Math.max(1, Math.round(rawH * scale));

  if (targetCanvas.width !== w) targetCanvas.width = w;
  if (targetCanvas.height !== h) targetCanvas.height = h;

  const dstCtx = targetCanvas.getContext('2d', { willReadFrequently: true });
  if (!dstCtx) return null;

  const chroma = normalizeChromaConfig(opts);
  const opacity = opts?.opacity !== undefined ? clamp01(opts.opacity) : 1;

  if (chroma.preset === 'none' && opacity >= 0.999) {
    dstCtx.clearRect(0, 0, w, h);
    dstCtx.drawImage(source, 0, 0, w, h);
    return targetCanvas;
  }

  if (chroma.preset === 'none') {
    dstCtx.clearRect(0, 0, w, h);
    dstCtx.save();
    dstCtx.globalAlpha = opacity;
    dstCtx.drawImage(source, 0, 0, w, h);
    dstCtx.restore();
    return targetCanvas;
  }

  let scratch = _scratchByTarget?.get(targetCanvas);
  if (!scratch) {
    scratch = document.createElement('canvas');
    _scratchByTarget?.set(targetCanvas, scratch);
  }
  if (scratch.width !== w) scratch.width = w;
  if (scratch.height !== h) scratch.height = h;
  const sCtx = scratch.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return null;

  sCtx.clearRect(0, 0, w, h);
  sCtx.drawImage(source, 0, 0, w, h);
  const imgData = sCtx.getImageData(0, 0, w, h);
  applyChromaKeyToImageData(imgData, imgData, { ...chroma, opacity });
  dstCtx.clearRect(0, 0, w, h);
  dstCtx.putImageData(imgData, 0, 0);
  return targetCanvas;
}

export function sampleSourceColorAtNormalizedPoint(source, u = 0.5, v = 0.5) {
  if (!source || typeof document === 'undefined') return null;
  const { width, height } = getSourceDimensions(source);
  if (!(width > 0) || !(height > 0)) return null;

  const cv = document.createElement('canvas');
  cv.width = 1;
  cv.height = 1;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;

  const sx = Math.max(0, Math.min(width - 1, Math.floor(clamp01(u) * (width - 1))));
  const sy = Math.max(0, Math.min(height - 1, Math.floor(clamp01(v) * (height - 1))));
  ctx.drawImage(source, sx, sy, 1, 1, 0, 0, 1, 1);
  const px = ctx.getImageData(0, 0, 1, 1).data;
  return rgbToHex(px[0], px[1], px[2]);
}
