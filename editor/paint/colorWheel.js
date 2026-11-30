import {
  PAINT_DEFAULT_PALETTE,
  parseHexColor,
  rgbToHex,
  hexToHsv,
  hsvToHex,
  generateColorWheelBuffer,
  polarPointOnColorWheel,
  sampleColorWheelPoint,
} from '../../src/modules/paint.js';
import { clientToLocalPoint } from '../../made3d.module.js';
import { dom } from '../dom.js';
import { paint } from '../store.js';

const _wheelHsv = { h: 0, s: 0.71, v: 0.94 };
let _baseWheelCanvas = null;
let _baseWheelSize = 0;

function ensureBaseColorWheel(pxSize) {
  if (typeof document === 'undefined') return null;
  if (_baseWheelCanvas && _baseWheelSize === pxSize) return _baseWheelCanvas;
  const cv = document.createElement('canvas');
  cv.width = pxSize;
  cv.height = pxSize;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(pxSize, pxSize);
  generateColorWheelBuffer(pxSize, img.data);
  ctx.putImageData(img, 0, 0);
  _baseWheelCanvas = cv;
  _baseWheelSize = pxSize;
  return cv;
}

export function renderColorWheel() {
  const cv = dom.paintColorWheel;
  const wrap = dom.paintColorWheelWrap;
  if (!cv || !wrap) return;
  const cssSize = Math.max(120, Math.round(wrap.clientWidth || cv.clientWidth || 176));
  const dpr = Math.min((typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1, 2);
  const pxSize = Math.round(cssSize * dpr);
  if (cv.width !== pxSize || cv.height !== pxSize) {
    cv.width = pxSize;
    cv.height = pxSize;
  }
  const ctx = cv.getContext('2d');
  if (!ctx) return;

  const base = ensureBaseColorWheel(pxSize);
  ctx.clearRect(0, 0, pxSize, pxSize);
  ctx.save();
  ctx.beginPath();
  ctx.arc(pxSize * 0.5, pxSize * 0.5, Math.max(1, pxSize * 0.5 - 2 * dpr), 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, pxSize, pxSize);
  if (base) {
    ctx.globalAlpha = Math.max(0, Math.min(1, _wheelHsv.v));
    ctx.drawImage(base, 0, 0, pxSize, pxSize);
  }
  ctx.restore();

  const { x: cx, y: cy } = polarPointOnColorWheel(_wheelHsv.h, _wheelHsv.s, cssSize, 3);
  const currentHex = hsvToHex(_wheelHsv.h, _wheelHsv.s, _wheelHsv.v);
  if (dom.paintWheelCursor) {
    dom.paintWheelCursor.style.left = `${cx.toFixed(1)}px`;
    dom.paintWheelCursor.style.top = `${cy.toFixed(1)}px`;
    dom.paintWheelCursor.style.background = currentHex;
  }
  if (dom.paintColorValue) {
    const fullBrightHex = hsvToHex(_wheelHsv.h, _wheelHsv.s, 1);
    dom.paintColorValue.style.setProperty('--val-full-color', fullBrightHex);
  }
}

export function updateColorControls(hex, { syncHsvFromHex = true } = {}) {
  const normalized = paint.painter.setColor(hex);
  if (syncHsvFromHex) {
    const nextHsv = hexToHsv(normalized);
    if (nextHsv.s > 0.01 && nextHsv.v > 0.01) _wheelHsv.h = nextHsv.h;
    if (nextHsv.v > 0.01) _wheelHsv.s = nextHsv.s;
    _wheelHsv.v = nextHsv.v;
  }

  const upper = normalized.toUpperCase();
  if (dom.paintColor) dom.paintColor.value = normalized;
  if (dom.paintColorPreview) dom.paintColorPreview.style.background = normalized;
  if (dom.paintWheelSwatch) dom.paintWheelSwatch.style.background = normalized;
  if (dom.paintColorHexBadge) dom.paintColorHexBadge.textContent = upper;
  if (dom.paintHexInput && document.activeElement !== dom.paintHexInput) {
    dom.paintHexInput.value = upper;
  }
  if (dom.paintColorValue) {
    const vPct = Math.round(_wheelHsv.v * 100);
    if (document.activeElement !== dom.paintColorValue) {
      dom.paintColorValue.value = String(vPct);
    }
    if (dom.paintColorValueNum) dom.paintColorValueNum.textContent = `${vPct}%`;
  }
  if (dom.popPaintColor && !dom.popPaintColor.hidden) {
    renderColorWheel();
  }
  dom.paintPaletteGrid?.querySelectorAll('[data-paint-swatch]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.paintSwatch.toLowerCase() === normalized.toLowerCase());
  });
}

export function renderPaletteSwatches(syncPaintUI) {
  const grid = dom.paintPaletteGrid;
  if (!grid) return;
  grid.innerHTML = '';
  const colors = paint.painter.palette || PAINT_DEFAULT_PALETTE;
  for (const hex of colors) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'paint-palette-swatch';
    btn.dataset.paintSwatch = hex;
    btn.style.background = hex;
    btn.title = hex.toUpperCase();
    btn.setAttribute('aria-label', `Color ${hex.toUpperCase()}`);
    btn.addEventListener('click', () => {
      updateColorControls(hex);
      if (paint.painter.tool === 'eraser' || paint.painter.tool === 'picker') {
        paint.painter.tool = 'brush';
        syncPaintUI();
      }
    });
    grid.appendChild(btn);
  }
}

export function bindPaintColorControls(syncPaintUI) {
  renderPaletteSwatches(syncPaintUI);

  if (dom.paintColorWheelWrap) {
    let wheelPointerId = null;
    const pickFromWheelEvent = (e) => {
      const w = dom.paintColorWheelWrap.clientWidth || 176;
      const h = dom.paintColorWheelWrap.clientHeight || 176;
      if (!w || !h) return;
      const [lx, ly] = clientToLocalPoint(dom.paintColorWheelWrap, e, w, h);
      const sampled = sampleColorWheelPoint(lx, ly, w, h, 3);
      _wheelHsv.h = sampled.h;
      _wheelHsv.s = sampled.s;
      if (_wheelHsv.v < 0.02) _wheelHsv.v = 1;
      const nextHex = hsvToHex(_wheelHsv.h, _wheelHsv.s, _wheelHsv.v);
      updateColorControls(nextHex, { syncHsvFromHex: false });
      if (paint.painter.tool === 'eraser' || paint.painter.tool === 'picker') {
        paint.painter.tool = 'brush';
        syncPaintUI();
      }
    };

    dom.paintColorWheelWrap.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      wheelPointerId = e.pointerId;
      try { dom.paintColorWheelWrap.setPointerCapture(e.pointerId); } catch (_) {}
      pickFromWheelEvent(e);
    });
    dom.paintColorWheelWrap.addEventListener('pointermove', (e) => {
      if (wheelPointerId !== e.pointerId) return;
      pickFromWheelEvent(e);
    });
    const endWheelDrag = (e) => {
      if (wheelPointerId !== e.pointerId) return;
      wheelPointerId = null;
      try {
        if (dom.paintColorWheelWrap.hasPointerCapture?.(e.pointerId)) {
          dom.paintColorWheelWrap.releasePointerCapture(e.pointerId);
        }
      } catch (_) {}
    };
    dom.paintColorWheelWrap.addEventListener('pointerup', endWheelDrag);
    dom.paintColorWheelWrap.addEventListener('pointercancel', endWheelDrag);
  }

  dom.paintColorValue?.addEventListener('input', (e) => {
    const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
    _wheelHsv.v = pct / 100;
    const nextHex = hsvToHex(_wheelHsv.h, _wheelHsv.s, _wheelHsv.v);
    updateColorControls(nextHex, { syncHsvFromHex: false });
    if (paint.painter.tool === 'eraser' || paint.painter.tool === 'picker') {
      paint.painter.tool = 'brush';
      syncPaintUI();
    }
  });

  dom.paintColor?.addEventListener('input', (e) => {
    updateColorControls(e.target.value);
    if (paint.painter.tool === 'eraser' || paint.painter.tool === 'picker') {
      paint.painter.tool = 'brush';
      syncPaintUI();
    }
  });

  dom.paintHexInput?.addEventListener('change', (e) => {
    const raw = String(e.target.value || '').trim();
    const cleaned = raw.startsWith('#') ? raw : `#${raw}`;
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(cleaned)) {
      const [r, g, b] = parseHexColor(cleaned);
      updateColorControls(rgbToHex(r, g, b));
    } else {
      e.target.value = paint.painter.color.toUpperCase();
    }
  });
}
