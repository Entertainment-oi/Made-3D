export const PAINT_TOOLS = ['brush', 'airbrush', 'blur', 'smudge', 'fill', 'eraser', 'picker'];
export const PAINT_BRUSH_PRESETS = ['round', 'hard', 'soft', 'chisel', 'stipple', 'splatter', 'pixel', 'rake'];
export const PAINT_SYMMETRIES = ['none', 'x', 'y', 'z'];
export const PAINT_MODES = ['texture', 'vertex'];
export const PAINT_RESOLUTIONS = [512, 1024, 2048];
export const PAINT_DEFAULT_PALETTE = [
  '#ef4444',
  '#f59e0b',
  '#facc15',
  '#22c55e',
  '#38bdf8',
  '#3b82f6',
  '#a855f7',
  '#ec4899',
  '#ffffff',
  '#94a3b8',
  '#475569',
  '#18181b',
];

export function wrapUnit(v) {
  const f = v - Math.floor(v);
  return f < 0 ? f + 1 : f;
}

export function parseHexColor(input) {
  if (Array.isArray(input)) {
    return [
      Math.max(0, Math.min(255, Math.round(input[0] ?? 255))),
      Math.max(0, Math.min(255, Math.round(input[1] ?? 255))),
      Math.max(0, Math.min(255, Math.round(input[2] ?? 255))),
    ];
  }
  const str = String(input || '#ef4444').trim();
  const m6 = /^#([0-9a-f]{6})$/i.exec(str);
  if (m6) {
    const n = parseInt(m6[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m3 = /^#([0-9a-f]{3})$/i.exec(str);
  if (m3) {
    const s = m3[1];
    return [
      parseInt(s[0] + s[0], 16),
      parseInt(s[1] + s[1], 16),
      parseInt(s[2] + s[2], 16),
    ];
  }
  return [239, 68, 68];
}

export function rgbToHex(r, g, b) {
  const clampByte = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const hex = (v) => clampByte(v).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export function rgbToHsv(r, g, b) {
  const rn = Math.max(0, Math.min(1, r / 255));
  const gn = Math.max(0, Math.min(1, g / 255));
  const bn = Math.max(0, Math.min(1, b / 255));
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }
  const s = max <= 1e-6 ? 0 : d / max;
  return { h: (h % 360 + 360) % 360, s, v: max };
}

export function hsvToRgb(h, s, v) {
  const hue = ((Number(h) || 0) % 360 + 360) % 360;
  const sat = Math.max(0, Math.min(1, Number(s) || 0));
  const val = Math.max(0, Math.min(1, Number(v) || 0));
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  let rp = 0, gp = 0, bp = 0;
  if (hue < 60) { rp = c; gp = x; }
  else if (hue < 120) { rp = x; gp = c; }
  else if (hue < 180) { gp = c; bp = x; }
  else if (hue < 240) { gp = x; bp = c; }
  else if (hue < 300) { rp = x; bp = c; }
  else { rp = c; bp = x; }
  return [
    Math.max(0, Math.min(255, Math.round((rp + m) * 255))),
    Math.max(0, Math.min(255, Math.round((gp + m) * 255))),
    Math.max(0, Math.min(255, Math.round((bp + m) * 255))),
  ];
}

export function hexToHsv(hex) {
  const [r, g, b] = parseHexColor(hex);
  return rgbToHsv(r, g, b);
}

export function hsvToHex(h, s, v) {
  const [r, g, b] = hsvToRgb(h, s, v);
  return rgbToHex(r, g, b);
}

/**
 * Genera el buffer RGBA (Uint8ClampedArray) de una rueda HSV cuadrada de `pxSize` x `pxSize`.
 */
export function generateColorWheelBuffer(pxSize, targetBuffer = null) {
  const size = Math.max(1, Math.round(pxSize));
  const out = targetBuffer && targetBuffer.length === size * size * 4
    ? targetBuffer
    : new Uint8ClampedArray(size * size * 4);
  const half = size * 0.5;
  const radius = Math.max(1, half - 2);

  for (let y = 0; y < size; y++) {
    const dy = y + 0.5 - half;
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - half;
      const dist = Math.hypot(dx, dy);
      const o = (y * size + x) * 4;
      if (dist > radius + 1.2) {
        out[o] = 0;
        out[o + 1] = 0;
        out[o + 2] = 0;
        out[o + 3] = 0;
        continue;
      }
      const sat = Math.min(1, dist / radius);
      const hue = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
      const [r, g, b] = hsvToRgb(hue, sat, 1);
      const edgeAlpha = dist <= radius
        ? 255
        : Math.max(0, Math.min(255, Math.round((1 - (dist - radius) / 1.2) * 255)));
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = edgeAlpha;
    }
  }
  return out;
}

export function polarPointOnColorWheel(hueDeg, saturation, size, padding = 3) {
  const rad = ((Number(hueDeg) || 0) * Math.PI) / 180;
  const maxR = Math.max(4, size * 0.5 - padding);
  const rPx = Math.max(0, Math.min(1, Number(saturation) || 0)) * maxR;
  return {
    x: size * 0.5 + Math.cos(rad) * rPx,
    y: size * 0.5 + Math.sin(rad) * rPx,
  };
}

export function sampleColorWheelPoint(offsetX, offsetY, width, height, padding = 3) {
  const dx = offsetX - width * 0.5;
  const dy = offsetY - height * 0.5;
  const maxR = Math.max(4, Math.min(width, height) * 0.5 - padding);
  const dist = Math.hypot(dx, dy);
  return {
    h: ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360,
    s: Math.max(0, Math.min(1, dist / maxR)),
  };
}

