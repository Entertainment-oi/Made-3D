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
import {
  clientToLocalPoint,
  getLogicalSafeAreaInsets,
  getLogicalViewportSize,
  isCssLandscape90,
} from '../../made3d.module.js';
import { dom } from '../dom.js';
import { paint } from '../store.js';
import { rectToLogicalRect } from '../ui/webControls.js';

const _wheelHsv = { h: 0, s: 0.71, v: 0.94 };
let _baseWheelCanvas = null;
let _baseWheelSize = 0;
let _paintWheelResizeBound = false;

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

export function computePaintColorFlyoutLayout({
  availW = 280,
  availH = 420,
  isHorizontalViewport = false,
  isRot90 = false,
} = {}) {
  const safeW = Math.max(180, Number(availW || 280));
  const safeH = Math.max(160, Number(availH || 420));
  const isHorizontal = Boolean(isRot90 || (isHorizontalViewport && safeW >= 272));
  const isCompact = isHorizontal
    ? safeH < 244 || safeW < 328
    : safeH < 365 || safeW < 236;

  let wheelSize;
  let flyoutW;
  if (isHorizontal) {
    const maxWheelByH = Math.max(76, safeH - (isCompact ? 46 : 56));
    const maxWheelByW = Math.max(76, Math.floor((safeW - (isCompact ? 26 : 34)) * 0.44));
    wheelSize = Math.round(Math.max(76, Math.min(168, maxWheelByH, maxWheelByW)));
    const targetW = wheelSize + (isCompact ? 174 : 196);
    flyoutW = Math.round(Math.min(safeW, Math.max(Math.min(safeW, 252), Math.min(364, targetW))));
  } else {
    const fixedVerticalOverhead = isCompact ? 156 : 182;
    const maxWheelByH = Math.max(80, safeH - fixedVerticalOverhead);
    const maxWheelByW = Math.max(80, safeW - (isCompact ? 26 : 36));
    wheelSize = Math.round(Math.max(80, Math.min(176, maxWheelByH, maxWheelByW)));
    const targetW = Math.max(210, wheelSize + (isCompact ? 42 : 52));
    flyoutW = Math.round(Math.min(safeW, Math.min(246, targetW)));
  }

  return {
    isHorizontal,
    isCompact,
    wheelSize,
    flyoutW,
    availW: Math.round(safeW),
    availH: Math.round(safeH),
  };
}

export function layoutPaintColorFlyout() {
  const flyout = dom.popPaintColor;
  if (!flyout || flyout.hidden || typeof window === 'undefined') return;

  const isRot90 = isCssLandscape90();
  const { width: vpW, height: vpH } = getLogicalViewportSize();
  const safe = getLogicalSafeAreaInsets();
  const vpWrap = document.getElementById('viewport-wrap');
  const bar = flyout.closest('[data-mode-bar-id], .float-bar');
  const bottomDock = document.getElementById('bottom-dock');

  const wrapRect = vpWrap
    ? rectToLogicalRect(vpWrap.getBoundingClientRect(), { isRot90, innerWidth: window.innerWidth })
    : {
        left: 0,
        top: safe.topbarH + safe.barTop,
        right: vpW,
        bottom: vpH,
        width: vpW,
        height: Math.max(180, vpH - safe.topbarH - safe.barTop),
      };

  const dockVisible = Boolean(bottomDock && !bottomDock.hidden && bottomDock.offsetHeight > 0);
  const dockRect = dockVisible
    ? rectToLogicalRect(bottomDock.getBoundingClientRect(), { isRot90, innerWidth: window.innerWidth })
    : null;

  const minX = wrapRect.left + Math.max(8, safe.left + 6);
  const maxX = wrapRect.right - Math.max(8, safe.right + 6);
  const minY = wrapRect.top + 8;
  let maxY = wrapRect.bottom - Math.max(8, safe.bottom + 8);
  if (dockRect && dockRect.top > wrapRect.top + 100 && dockRect.bottom >= wrapRect.bottom - 24) {
    maxY = Math.min(maxY, dockRect.top - 8);
  }

  const barPos = bar?.getAttribute('data-le-bar-pos') || 'right';
  const barRect = bar
    ? rectToLogicalRect(bar.getBoundingClientRect(), { isRot90, innerWidth: window.innerWidth })
    : null;

  let boundLeft = minX;
  let boundRight = maxX;
  if (barRect && barRect.width > 0) {
    if (barPos === 'right' || barPos === 'top-right' || barPos === 'bottom-right') {
      boundRight = Math.min(boundRight, Math.max(boundLeft + 180, barRect.left - 8));
    } else if (barPos === 'left' || barPos === 'top-left' || barPos === 'bottom-left') {
      boundLeft = Math.max(boundLeft, Math.min(boundRight - 180, barRect.right + 8));
    }
  }

  const availW = Math.max(180, boundRight - boundLeft);
  const availH = Math.max(160, maxY - minY);
  const layout = computePaintColorFlyoutLayout({
    availW,
    availH,
    isHorizontalViewport: vpW > vpH,
    isRot90,
  });

  flyout.classList.toggle('is-horizontal', layout.isHorizontal);
  flyout.classList.toggle('is-compact', layout.isCompact);
  flyout.classList.remove('is-scroll-fallback');
  flyout.style.maxHeight = '';
  flyout.style.width = `${layout.flyoutW}px`;
  flyout.style.setProperty('--paint-wheel-size', `${layout.wheelSize}px`);
  flyout.style.setProperty('--paint-flyout-shift-x', '0px');
  flyout.style.setProperty('--paint-flyout-shift-y', '0px');

  let curH = flyout.offsetHeight || (layout.isHorizontal ? 210 : 320);
  if (curH > availH) {
    const shrunk = Math.max(72, layout.wheelSize - Math.ceil(curH - availH) - 2);
    if (shrunk < layout.wheelSize) {
      flyout.style.setProperty('--paint-wheel-size', `${shrunk}px`);
      curH = flyout.offsetHeight || curH;
    }
  }

  if (curH > availH) {
    flyout.classList.add('is-scroll-fallback');
    flyout.style.maxHeight = `${Math.round(availH)}px`;
  }

  const panelRect = rectToLogicalRect(flyout.getBoundingClientRect(), {
    isRot90,
    innerWidth: window.innerWidth,
  });
  let shiftX = 0;
  let shiftY = 0;
  if (panelRect.right > boundRight) shiftX -= panelRect.right - boundRight;
  if (panelRect.left + shiftX < boundLeft) shiftX += boundLeft - (panelRect.left + shiftX);
  if (panelRect.bottom > maxY) shiftY -= panelRect.bottom - maxY;
  if (panelRect.top + shiftY < minY) shiftY += minY - (panelRect.top + shiftY);

  flyout.style.setProperty('--paint-flyout-shift-x', `${Math.round(shiftX)}px`);
  flyout.style.setProperty('--paint-flyout-shift-y', `${Math.round(shiftY)}px`);
  renderColorWheel();
}

export function renderColorWheel() {
  const cv = dom.paintColorWheel;
  const wrap = dom.paintColorWheelWrap;
  if (!cv || !wrap) return;
  const fallbackSize =
    (dom.popPaintColor && parseFloat(dom.popPaintColor.style.getPropertyValue('--paint-wheel-size'))) || 168;
  const cssSize = Math.max(64, Math.round(wrap.clientWidth || cv.clientWidth || fallbackSize));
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

  if (!_paintWheelResizeBound && typeof window !== 'undefined') {
    _paintWheelResizeBound = true;
    const onViewportSync = () => {
      if (dom.popPaintColor && !dom.popPaintColor.hidden) {
        layoutPaintColorFlyout();
      }
    };
    window.addEventListener('resize', onViewportSync);
    window.addEventListener('orientationchange', onViewportSync);
    if (typeof MutationObserver === 'function' && document.documentElement) {
      const obs = new MutationObserver(onViewportSync);
      obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    }
  }

  if (dom.paintColorWheelWrap) {
    let wheelPointerId = null;
    const pickFromWheelEvent = (e) => {
      const w = dom.paintColorWheelWrap.clientWidth || 168;
      const h = dom.paintColorWheelWrap.clientHeight || 168;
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
