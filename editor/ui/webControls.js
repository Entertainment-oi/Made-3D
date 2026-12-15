import {
  isCssLandscape90,
  getLogicalViewportSize,
  getLogicalSafeAreaInsets,
  clientToLocalPoint,
} from '../../src/core/viewportCoords.js';
import {
  PAINT_DEFAULT_PALETTE,
  parseHexColor,
  rgbToHex,
  hexToHsv,
  hsvToHex,
  generateColorWheelBuffer,
  polarPointOnColorWheel,
  sampleColorWheelPoint,
} from '../../src/paint/colorUtils.js';
import { syncRangeVisual } from './rangeControls.js';
import { bindScrollbar } from './scrollbars.js';

const PORTAL_ID = 'm3d-portal-layer';

let _bound = false;
let _portalLayer = null;
let _selectOverlay = null;
let _colorOverlay = null;
let _docObserver = null;

const _enhancedSelects = new WeakMap(); // select -> { trigger, labelEl, observer }
const _enhancedColors = new WeakMap();  // input -> { trigger, swatchEl, observer, isPaintNative }

let _activeSelect = null;
let _activeColorSession = null;
let _baseWheelCanvas = null;
let _baseWheelSize = 0;

/**
 * Normaliza cualquier color CSS (#rgb, #rrggbb, rgb(...)) a #rrggbb en minúsculas.
 */
export function normalizeHex6(raw, fallback = '#ffffff') {
  const s = String(raw || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  const m = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (m) {
    return rgbToHex(Number(m[1]), Number(m[2]), Number(m[3])).toLowerCase();
  }
  try {
    const [r, g, b] = parseHexColor(s);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return rgbToHex(r, g, b).toLowerCase();
    }
  } catch (_) {
    /* ignore */
  }
  return fallback;
}

/**
 * Convierte un DOMRect físico en coordenadas lógicas del viewport
 * (conserva compatibilidad opcional con isRot90 para utilidades internas).
 */
export function rectToLogicalRect(rect, { isRot90 = false, innerWidth = 0 } = {}) {
  if (!rect) return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
  if (!isRot90) {
    const width = Number(rect.width ?? (rect.right - rect.left) ?? 0);
    const height = Number(rect.height ?? (rect.bottom - rect.top) ?? 0);
    return {
      left: Number(rect.left || 0),
      right: Number(rect.right ?? (Number(rect.left || 0) + width)),
      top: Number(rect.top || 0),
      bottom: Number(rect.bottom ?? (Number(rect.top || 0) + height)),
      width,
      height,
    };
  }
  const iw = Number(innerWidth || 0);
  const left = Number(rect.top || 0);
  const right = Number(rect.bottom ?? left + Number(rect.height || 0));
  const top = iw - Number(rect.right ?? (Number(rect.left || 0) + Number(rect.width || 0)));
  const bottom = iw - Number(rect.left || 0);
  return {
    left,
    right,
    top,
    bottom,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

/**
 * Calcula la posición óptima (left, top, maxHeight) de un menú o popover
 * dentro del viewport lógico, evitando desbordes tanto a 0° como a 90°.
 */
export function computePopoverPosition({
  anchorLogicalRect,
  panelW = 220,
  panelH = 260,
  viewportW = 360,
  viewportH = 640,
  margin = 8,
  insets = null,
  preferSide = 'vertical',
} = {}) {
  const safeVpW = Math.max(120, Number(viewportW || 360));
  const safeVpH = Math.max(120, Number(viewportH || 640));
  const m = Math.max(4, Number(margin || 8));
  const padLeft = m + Math.max(0, Number(insets?.left || 0));
  const padRight = m + Math.max(0, Number(insets?.right || 0));
  const padTop = m + Math.max(0, Number(insets?.top || 0));
  const padBottom = m + Math.max(0, Number(insets?.bottom || 0));
  const maxW = Math.max(110, safeVpW - padLeft - padRight);
  const maxH = Math.max(96, safeVpH - padTop - padBottom);
  const w = Math.min(maxW, Math.max(80, Number(panelW || 220)));

  if (!anchorLogicalRect) {
    const h = Math.min(maxH, Number(panelH || 260));
    return {
      left: Math.round(padLeft + Math.max(0, (safeVpW - padLeft - padRight - w) * 0.5)),
      top: Math.round(padTop + Math.max(0, (safeVpH - padTop - padBottom - h) * 0.5)),
      width: Math.round(w),
      maxHeight: Math.round(maxH),
    };
  }

  const a = anchorLogicalRect;

  if (preferSide === 'horizontal') {
    const spaceRight = safeVpW - a.right - padRight - 6;
    const spaceLeft = a.left - padLeft - 6;
    let left;
    if (spaceRight >= w || spaceRight >= spaceLeft) {
      left = Math.min(safeVpW - w - padRight, a.right + 6);
    } else {
      left = Math.max(padLeft, a.left - w - 6);
    }
    const h = Math.min(maxH, Number(panelH || 260));
    const top = Math.max(padTop, Math.min(safeVpH - h - padBottom, a.top));
    return {
      left: Math.round(left),
      top: Math.round(top),
      width: Math.round(w),
      maxHeight: Math.round(maxH),
    };
  }

  const spaceBelow = safeVpH - a.bottom - padBottom - 4;
  const spaceAbove = a.top - padTop - 4;
  const openBelow = spaceBelow >= Math.min(panelH, 160) || spaceBelow >= spaceAbove;
  const availH = Math.max(92, Math.min(maxH, openBelow ? spaceBelow : spaceAbove));
  const usedH = Math.min(availH, Number(panelH || availH));

  let top = openBelow ? a.bottom + 4 : a.top - usedH - 4;
  top = Math.max(padTop, Math.min(safeVpH - usedH - padBottom, top));

  let left = a.left;
  if (left + w > safeVpW - padRight) {
    left = a.right - w;
  }
  left = Math.max(padLeft, Math.min(safeVpW - w - padRight, left));

  return {
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(w),
    maxHeight: Math.round(availH),
  };
}

/**
 * Calcula orientación (horizontal/vertical), tamaño del círculo cromático y dimensiones
 * del selector de color web para que quepa completo en pantalla sin barra desplazadora.
 */
export function computeColorPanelLayout({
  viewportW = 360,
  viewportH = 640,
  insets = null,
  isRot90 = false,
} = {}) {
  const safeVpW = Math.max(200, Number(viewportW || 360));
  const safeVpH = Math.max(180, Number(viewportH || 640));
  const margin = safeVpH < 440 || safeVpW < 360 ? 8 : 10;
  const padLeft = margin + Math.max(0, Number(insets?.left || 0));
  const padRight = margin + Math.max(0, Number(insets?.right || 0));
  const padTop = margin + Math.max(0, Number(insets?.top || 0));
  const padBottom = margin + Math.max(0, Number(insets?.bottom || 0));
  const availW = Math.max(180, safeVpW - padLeft - padRight);
  const availH = Math.max(160, safeVpH - padTop - padBottom);

  const isHorizontal = Boolean(isRot90 || (safeVpW > safeVpH && availW >= 280));
  const isCompact = isHorizontal
    ? availH < 252 || availW < 328
    : availH < 395 || availW < 252;

  let wheelSize;
  let panelW;
  if (isHorizontal) {
    const maxWheelByH = Math.max(76, availH - (isCompact ? 46 : 58));
    const maxWheelByW = Math.max(76, Math.floor((availW - (isCompact ? 26 : 34)) * 0.42));
    wheelSize = Math.round(Math.max(76, Math.min(164, maxWheelByH, maxWheelByW)));
    const targetW = wheelSize + (isCompact ? 186 : 212);
    panelW = Math.round(Math.min(availW, Math.max(Math.min(availW, 256), Math.min(384, targetW))));
  } else {
    const fixedVerticalOverhead = isCompact ? 194 : 222;
    const maxWheelByH = Math.max(80, availH - fixedVerticalOverhead);
    const maxWheelByW = Math.max(80, availW - (isCompact ? 30 : 42));
    wheelSize = Math.round(Math.max(80, Math.min(168, maxWheelByH, maxWheelByW)));
    const targetW = Math.max(246, wheelSize + (isCompact ? 82 : 104));
    panelW = Math.round(Math.min(availW, Math.min(276, targetW)));
  }

  return {
    isHorizontal,
    isCompact,
    wheelSize,
    panelW,
    availW: Math.round(availW),
    availH: Math.round(availH),
    padLeft: Math.round(padLeft),
    padRight: Math.round(padRight),
    padTop: Math.round(padTop),
    padBottom: Math.round(padBottom),
  };
}

export function ensurePortalLayer() {
  if (typeof document === 'undefined') return null;
  if (_portalLayer && _portalLayer.isConnected) return _portalLayer;
  let existing = document.getElementById(PORTAL_ID);
  if (!existing) {
    existing = document.createElement('div');
    existing.id = PORTAL_ID;
    existing.className = 'm3d-portal-layer';
    document.body.appendChild(existing);
  }
  _portalLayer = existing;
  return _portalLayer;
}

function getLabelTextForControl(control) {
  if (!control) return '';
  if (control.id) {
    const lbl = document.querySelector(`label[for="${CSS.escape(control.id)}"]`);
    if (lbl) {
      const clone = lbl.cloneNode(true);
      clone.querySelectorAll('.val-num, input, select').forEach((n) => n.remove());
      const txt = String(clone.textContent || '').trim();
      if (txt) return txt;
    }
  }
  const aria = control.getAttribute?.('aria-label');
  if (aria) return aria;
  const title = control.getAttribute?.('title');
  if (title) return title;
  return '';
}

function dispatchControlEvents(el, events = []) {
  if (!el) return;
  for (const evName of events) {
    if (evName === 'pointerdown' && typeof PointerEvent !== 'undefined') {
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    } else if (evName === 'focus') {
      el.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
    } else if (evName === 'blur') {
      el.dispatchEvent(new FocusEvent('blur', { bubbles: false }));
    } else {
      el.dispatchEvent(new Event(evName, { bubbles: true }));
    }
  }
}

/* ============================================================
   SELECT WEB NATIVO (CERO MENÚS DEL NAVEGADOR)
   ============================================================ */

function getSelectedOptionLabel(select) {
  if (!select) return '';
  const idx = select.selectedIndex;
  const opt = idx >= 0 ? select.options[idx] : select.options[0];
  return opt ? (opt.textContent || opt.label || opt.value || '') : '';
}

function syncSelectTrigger(select) {
  const entry = _enhancedSelects.get(select);
  if (!entry) return;
  const { trigger, labelEl } = entry;
  labelEl.textContent = getSelectedOptionLabel(select);
  trigger.disabled = Boolean(select.disabled);
  trigger.hidden = Boolean(select.hidden);
  trigger.title = select.title || labelEl.textContent || '';
  const aria = select.getAttribute('aria-label');
  if (aria) trigger.setAttribute('aria-label', aria);

  // Mantener clases relevantes de diseño si cambian dinámicamente
  for (const cls of ['input-select', 'input-select-compact', 'obj-parent-select', 'hub-select']) {
    trigger.classList.toggle(cls, select.classList.contains(cls));
  }
  trigger.setAttribute('aria-expanded', _activeSelect === select ? 'true' : 'false');
  trigger.classList.toggle('is-open', _activeSelect === select);
}

function wrapSelectProperty(select, propName) {
  const protoDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, propName);
  if (!protoDesc || !protoDesc.get || !protoDesc.set) return;
  try {
    Object.defineProperty(select, propName, {
      configurable: true,
      enumerable: true,
      get() {
        return protoDesc.get.call(this);
      },
      set(val) {
        protoDesc.set.call(this, val);
        syncSelectTrigger(this);
        if (_activeSelect === this) renderSelectMenuOptions(this);
      },
    });
  } catch (_) {
    /* ignore */
  }
}

function ensureSelectOverlay() {
  if (_selectOverlay && _selectOverlay.root.isConnected) return _selectOverlay;
  const portal = ensurePortalLayer();
  if (!portal) return null;

  const root = document.createElement('div');
  root.id = 'm3d-select-overlay';
  root.className = 'm3d-overlay-root';
  root.hidden = true;

  const backdrop = document.createElement('div');
  backdrop.className = 'm3d-overlay-backdrop m3d-select-backdrop';
  backdrop.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeSelectMenu();
  });

  const menu = document.createElement('div');
  menu.className = 'm3d-select-menu';
  menu.setAttribute('role', 'listbox');

  const header = document.createElement('div');
  header.className = 'm3d-select-menu-head';
  const titleEl = document.createElement('span');
  titleEl.className = 'm3d-select-menu-title';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'm3d-mini-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', 'Cerrar lista');
  closeBtn.addEventListener('click', () => closeSelectMenu());
  header.append(titleEl, closeBtn);

  const list = document.createElement('div');
  list.className = 'm3d-select-options';

  menu.append(header, list);
  root.append(backdrop, menu);
  portal.appendChild(root);

  const listScrollbar = bindScrollbar(list, { axis: 'y' });
  _selectOverlay = { root, backdrop, menu, header, titleEl, list, listScrollbar };
  return _selectOverlay;
}

function positionSelectMenu(select) {
  const overlay = _selectOverlay;
  const entry = _enhancedSelects.get(select);
  if (!overlay || !entry) return;

  const isRot90 = isCssLandscape90();
  const { width: vpW, height: vpH } = getLogicalViewportSize();
  const logicalAnchor = rectToLogicalRect(entry.trigger.getBoundingClientRect(), {
    isRot90,
    innerWidth: window.innerWidth,
  });

  const desiredW = Math.max(185, Math.min(310, Math.max(logicalAnchor.width, 210)));
  const estH = Math.min(320, Math.max(120, overlay.menu.offsetHeight || 240));
  const safe = getLogicalSafeAreaInsets();
  const pos = computePopoverPosition({
    anchorLogicalRect: logicalAnchor,
    panelW: desiredW,
    panelH: estH,
    viewportW: vpW,
    viewportH: vpH,
    margin: 8,
    insets: safe,
  });

  overlay.menu.style.width = `${pos.width}px`;
  overlay.menu.style.maxHeight = `${pos.maxHeight}px`;
  overlay.menu.style.left = `${pos.left}px`;
  overlay.menu.style.top = `${pos.top}px`;
  overlay.listScrollbar?.sync();
}

function renderSelectMenuOptions(select) {
  const overlay = ensureSelectOverlay();
  if (!overlay || !select) return;

  const lbl = getLabelTextForControl(select);
  overlay.titleEl.textContent = lbl || 'Seleccionar opción';
  overlay.header.hidden = !lbl && !isCssLandscape90();
  overlay.list.innerHTML = '';

  const appendOptionBtn = (opt) => {
    if (!opt || opt.hidden) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'm3d-select-option' + (opt.selected ? ' is-selected' : '');
    btn.disabled = Boolean(opt.disabled || opt.parentElement?.disabled);
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', opt.selected ? 'true' : 'false');

    const textSpan = document.createElement('span');
    textSpan.className = 'm3d-select-option-text';
    textSpan.textContent = opt.textContent || opt.label || opt.value || '';

    const checkSpan = document.createElement('span');
    checkSpan.className = 'm3d-select-option-check';
    checkSpan.textContent = opt.selected ? '✓' : '';

    btn.append(textSpan, checkSpan);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      const changed = select.value !== opt.value || !opt.selected;
      select.value = opt.value;
      syncSelectTrigger(select);
      closeSelectMenu();
      if (changed) {
        dispatchControlEvents(select, ['input', 'change']);
      }
    });
    overlay.list.appendChild(btn);
  };

  for (const child of Array.from(select.children)) {
    if (child.tagName === 'OPTGROUP') {
      if (child.hidden) continue;
      const grp = document.createElement('div');
      grp.className = 'm3d-select-optgroup';
      grp.textContent = child.label || '';
      overlay.list.appendChild(grp);
      for (const opt of Array.from(child.children)) {
        if (opt.tagName === 'OPTION') appendOptionBtn(opt);
      }
    } else if (child.tagName === 'OPTION') {
      appendOptionBtn(child);
    }
  }

  requestAnimationFrame(() => {
    if (_activeSelect !== select) return;
    positionSelectMenu(select);
    const selectedBtn = overlay.list.querySelector('.m3d-select-option.is-selected');
    selectedBtn?.scrollIntoView?.({ block: 'nearest' });
  });
}

export function closeSelectMenu() {
  const prev = _activeSelect;
  _activeSelect = null;
  if (_selectOverlay) {
    _selectOverlay.root.hidden = true;
  }
  if (prev) syncSelectTrigger(prev);
}

function openSelectMenu(select) {
  if (!select || select.disabled) return;
  if (_activeSelect === select && _selectOverlay && !_selectOverlay.root.hidden) {
    closeSelectMenu();
    return;
  }

  closeColorOverlay(false);

  // Dispara listeners que pueblan opciones bajo demanda (ej. ensureVideoFormatsPopulated)
  dispatchControlEvents(select, ['pointerdown', 'focus']);

  const prev = _activeSelect;
  _activeSelect = select;
  if (prev && prev !== select) syncSelectTrigger(prev);

  const overlay = ensureSelectOverlay();
  if (!overlay) return;
  overlay.root.hidden = false;
  syncSelectTrigger(select);
  renderSelectMenuOptions(select);
  positionSelectMenu(select);
}

export function enhanceSelectElement(select) {
  if (!select || select.tagName !== 'SELECT' || _enhancedSelects.has(select)) return;
  if (select.multiple || Number(select.size || 1) > 1) return;

  select.dataset.m3dEnhanced = '1';
  select.classList.add('m3d-native-select-hidden');
  select.tabIndex = -1;

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'm3d-select-trigger';
  if (select.id) trigger.dataset.forSelect = select.id;

  const labelEl = document.createElement('span');
  labelEl.className = 'm3d-select-trigger-label';

  const chev = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  chev.setAttribute('viewBox', '0 0 24 24');
  chev.setAttribute('fill', 'none');
  chev.setAttribute('stroke', 'currentColor');
  chev.setAttribute('stroke-width', '2.1');
  chev.setAttribute('class', 'm3d-select-trigger-chev');
  chev.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M6 9l6 6 6-6');
  chev.appendChild(path);

  trigger.append(labelEl, chev);
  select.insertAdjacentElement('afterend', trigger);

  const observer = new MutationObserver(() => {
    syncSelectTrigger(select);
    if (_activeSelect === select && _selectOverlay && !_selectOverlay.root.hidden) {
      renderSelectMenuOptions(select);
    }
  });
  observer.observe(select, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['disabled', 'hidden', 'selected', 'label', 'title', 'aria-label', 'class'],
  });

  _enhancedSelects.set(select, { trigger, labelEl, observer });
  wrapSelectProperty(select, 'value');
  wrapSelectProperty(select, 'selectedIndex');
  syncSelectTrigger(select);

  trigger.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openSelectMenu(select);
  });

  select.addEventListener('change', () => syncSelectTrigger(select));
  select.addEventListener('input', () => syncSelectTrigger(select));
}

/* ============================================================
   SELECTOR DE COLOR WEB (CERO PANEL NATIVO DEL NAVEGADOR)
   ============================================================ */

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

function syncColorTrigger(input) {
  const entry = _enhancedColors.get(input);
  if (!entry) return;
  const hex = normalizeHex6(input.value, '#ffffff');
  if (entry.isPaintNative) {
    const labelBtn = input.closest('.paint-native-picker-btn');
    if (labelBtn) {
      labelBtn.title = 'Selector de color web';
      labelBtn.classList.toggle('is-open', _activeColorSession?.input === input);
    }
    return;
  }
  const { trigger, swatchEl } = entry;
  trigger.disabled = Boolean(input.disabled);
  trigger.hidden = Boolean(input.hidden);
  trigger.title = `${getLabelTextForControl(input) || 'Color'}: ${hex.toUpperCase()}`;
  swatchEl.style.background = hex;
  trigger.classList.toggle('is-open', _activeColorSession?.input === input);
}

function wrapColorProperty(input) {
  const protoDesc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  if (!protoDesc || !protoDesc.get || !protoDesc.set) return;
  try {
    Object.defineProperty(input, 'value', {
      configurable: true,
      enumerable: true,
      get() {
        return protoDesc.get.call(this);
      },
      set(val) {
        protoDesc.set.call(this, val);
        syncColorTrigger(this);
      },
    });
  } catch (_) {
    /* ignore */
  }
}

function renderColorOverlayVisuals() {
  const overlay = _colorOverlay;
  const session = _activeColorSession;
  if (!overlay || !session) return;

  const { hsv, hex } = session;
  const wrap = overlay.wheelWrap;
  const cv = overlay.wheelCanvas;
  const fallbackSize = parseFloat(overlay.panel.style.getPropertyValue('--m3d-wheel-size')) || 156;
  const cssSize = Math.max(64, Math.round(wrap.clientWidth || fallbackSize));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pxSize = Math.round(cssSize * dpr);

  if (cv.width !== pxSize || cv.height !== pxSize) {
    cv.width = pxSize;
    cv.height = pxSize;
  }
  const ctx = cv.getContext('2d');
  if (ctx) {
    const base = ensureBaseColorWheel(pxSize);
    ctx.clearRect(0, 0, pxSize, pxSize);
    ctx.save();
    ctx.beginPath();
    ctx.arc(pxSize * 0.5, pxSize * 0.5, Math.max(1, pxSize * 0.5 - 2 * dpr), 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, pxSize, pxSize);
    if (base) {
      ctx.globalAlpha = Math.max(0, Math.min(1, hsv.v));
      ctx.drawImage(base, 0, 0, pxSize, pxSize);
    }
    ctx.restore();
  }

  const { x: cx, y: cy } = polarPointOnColorWheel(hsv.h, hsv.s, cssSize, 3);
  overlay.wheelCursor.style.left = `${cx.toFixed(1)}px`;
  overlay.wheelCursor.style.top = `${cy.toFixed(1)}px`;
  overlay.wheelCursor.style.background = hex;

  overlay.previewSwatch.style.background = hex;
  overlay.hexBadge.textContent = hex.toUpperCase();
  if (document.activeElement !== overlay.hexInput) {
    overlay.hexInput.value = hex.toUpperCase();
  }

  const fullBright = hsvToHex(hsv.h, hsv.s, 1);
  overlay.valueRange.style.setProperty('--val-full-color', fullBright);
  const vPct = Math.round(hsv.v * 100);
  if (document.activeElement !== overlay.valueRange) {
    overlay.valueRange.value = String(vPct);
  }
  syncRangeVisual(overlay.valueRange);
  overlay.valueNum.textContent = `${vPct}%`;

  overlay.swatches.querySelectorAll('[data-web-swatch]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.webSwatch.toLowerCase() === hex.toLowerCase());
  });
}

function applyColorSessionHex(nextHex, { syncHsv = true } = {}) {
  const session = _activeColorSession;
  if (!session) return;
  const normalized = normalizeHex6(nextHex, session.hex);
  session.hex = normalized;
  if (syncHsv) {
    const parsed = hexToHsv(normalized);
    if (parsed.s > 0.01 && parsed.v > 0.01) session.hsv.h = parsed.h;
    if (parsed.v > 0.01) session.hsv.s = parsed.s;
    session.hsv.v = parsed.v;
  }
  if (session.input.value !== normalized) {
    session.input.value = normalized;
    syncColorTrigger(session.input);
    dispatchControlEvents(session.input, ['input']);
  } else {
    syncColorTrigger(session.input);
  }
  renderColorOverlayVisuals();
}

function positionColorOverlayPanel() {
  const overlay = _colorOverlay;
  const session = _activeColorSession;
  if (!overlay || !session) return;

  const isRot90 = isCssLandscape90();
  const { width: vpW, height: vpH } = getLogicalViewportSize();
  const safe = getLogicalSafeAreaInsets();
  const entry = _enhancedColors.get(session.input);
  const anchorEl = entry?.isPaintNative
    ? session.input.closest('.paint-native-picker-btn') || session.input
    : entry?.trigger || session.input;

  const logicalAnchor = rectToLogicalRect(anchorEl.getBoundingClientRect(), {
    isRot90,
    innerWidth: window.innerWidth,
  });

  const layout = computeColorPanelLayout({
    viewportW: vpW,
    viewportH: vpH,
    insets: safe,
    isRot90,
  });

  const panel = overlay.panel;
  panel.classList.toggle('is-horizontal', layout.isHorizontal);
  panel.classList.toggle('is-compact', layout.isCompact);
  panel.classList.remove('is-scroll-fallback');
  panel.style.maxHeight = '';
  panel.style.width = `${layout.panelW}px`;
  panel.style.setProperty('--m3d-wheel-size', `${layout.wheelSize}px`);

  let cardW = panel.offsetWidth || layout.panelW;
  let cardH = panel.offsetHeight || (layout.isHorizontal ? 228 : 346);

  if (cardH > layout.availH) {
    const shrunkWheel = Math.max(72, layout.wheelSize - Math.ceil(cardH - layout.availH) - 2);
    if (shrunkWheel < layout.wheelSize) {
      panel.style.setProperty('--m3d-wheel-size', `${shrunkWheel}px`);
      cardW = panel.offsetWidth || cardW;
      cardH = panel.offsetHeight || cardH;
    }
  }

  if (cardH > layout.availH) {
    panel.classList.add('is-scroll-fallback');
    panel.style.maxHeight = `${layout.availH}px`;
    cardH = layout.availH;
  }

  const minX = layout.padLeft;
  const maxX = Math.max(minX, vpW - cardW - layout.padRight);
  const minY = layout.padTop;
  const maxY = Math.max(minY, vpH - cardH - layout.padBottom);

  let left;
  let top;

  if (layout.isHorizontal || vpW > 540) {
    const spaceRight = vpW - logicalAnchor.right - layout.padRight - 8;
    const spaceLeft = logicalAnchor.left - layout.padLeft - 8;
    if (spaceRight >= cardW) {
      left = logicalAnchor.right + 8;
    } else if (spaceLeft >= cardW) {
      left = logicalAnchor.left - cardW - 8;
    } else {
      left = layout.padLeft + (layout.availW - cardW) * 0.5;
    }
    top = logicalAnchor.top;
  } else {
    const belowTop = logicalAnchor.bottom + 6;
    const aboveTop = logicalAnchor.top - cardH - 6;
    if (belowTop + cardH <= vpH - layout.padBottom) {
      top = belowTop;
    } else if (aboveTop >= layout.padTop) {
      top = aboveTop;
    } else {
      top = layout.padTop + (layout.availH - cardH) * 0.5;
    }
    left = logicalAnchor.left;
    if (left + cardW > vpW - layout.padRight) {
      left = logicalAnchor.right - cardW;
    }
  }

  panel.style.left = `${Math.round(Math.min(maxX, Math.max(minX, left)))}px`;
  panel.style.top = `${Math.round(Math.min(maxY, Math.max(minY, top)))}px`;
}

function ensureColorOverlay() {
  if (_colorOverlay && _colorOverlay.root.isConnected) return _colorOverlay;
  const portal = ensurePortalLayer();
  if (!portal) return null;

  const root = document.createElement('div');
  root.id = 'm3d-color-overlay';
  root.className = 'm3d-overlay-root';
  root.hidden = true;

  const backdrop = document.createElement('div');
  backdrop.className = 'm3d-overlay-backdrop';
  backdrop.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeColorOverlay(true);
  });

  const panel = document.createElement('div');
  panel.className = 'm3d-color-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Selector de color');

  const head = document.createElement('div');
  head.className = 'm3d-color-head';
  const titleEl = document.createElement('span');
  titleEl.className = 'm3d-color-title';
  titleEl.textContent = 'Selector de color';
  const headRight = document.createElement('div');
  headRight.className = 'm3d-color-head-right';
  const hexBadge = document.createElement('span');
  hexBadge.className = 'm3d-color-hex-badge';
  hexBadge.textContent = '#FFFFFF';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'm3d-mini-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', 'Cerrar selector de color');
  closeBtn.addEventListener('click', () => closeColorOverlay(true));
  headRight.append(hexBadge, closeBtn);
  head.append(titleEl, headRight);

  const body = document.createElement('div');
  body.className = 'm3d-color-body';

  const wheelWrap = document.createElement('div');
  wheelWrap.className = 'm3d-color-wheel-wrap';
  const wheelCanvas = document.createElement('canvas');
  wheelCanvas.className = 'm3d-color-wheel';
  wheelCanvas.width = 164;
  wheelCanvas.height = 164;
  const wheelCursor = document.createElement('span');
  wheelCursor.className = 'm3d-color-wheel-cursor';
  wheelWrap.append(wheelCanvas, wheelCursor);

  const side = document.createElement('div');
  side.className = 'm3d-color-side';

  const sliderRow = document.createElement('div');
  sliderRow.className = 'm3d-color-slider-row';
  const sliderLbl = document.createElement('span');
  sliderLbl.className = 'm3d-color-lbl';
  sliderLbl.textContent = 'Brillo';
  const valueRange = document.createElement('input');
  valueRange.type = 'range';
  valueRange.className = 'paint-value-range m3d-color-val-range';
  valueRange.min = '0';
  valueRange.max = '100';
  valueRange.step = '1';
  valueRange.value = '100';
  valueRange.setAttribute('aria-label', 'Brillo del color');
  const valueNum = document.createElement('span');
  valueNum.className = 'm3d-color-val-num';
  valueNum.textContent = '100%';
  sliderRow.append(sliderLbl, valueRange, valueNum);

  const hexRow = document.createElement('div');
  hexRow.className = 'm3d-color-hex-row';
  const previewSwatch = document.createElement('span');
  previewSwatch.className = 'm3d-color-preview-swatch';
  const hexInput = document.createElement('input');
  hexInput.type = 'text';
  hexInput.className = 'm3d-color-hex-input';
  hexInput.maxLength = 7;
  hexInput.spellcheck = false;
  hexInput.dataset.vkMode = 'hex';
  hexInput.setAttribute('aria-label', 'Código hexadecimal');
  hexRow.append(previewSwatch, hexInput);

  const swatches = document.createElement('div');
  swatches.className = 'm3d-color-swatches';
  for (const hex of PAINT_DEFAULT_PALETTE) {
    const swBtn = document.createElement('button');
    swBtn.type = 'button';
    swBtn.className = 'm3d-color-swatch-btn';
    swBtn.dataset.webSwatch = hex;
    swBtn.style.background = hex;
    swBtn.title = hex.toUpperCase();
    swBtn.setAttribute('aria-label', `Color ${hex.toUpperCase()}`);
    swBtn.addEventListener('click', () => applyColorSessionHex(hex, { syncHsv: true }));
    swatches.appendChild(swBtn);
  }

  const foot = document.createElement('div');
  foot.className = 'm3d-color-foot';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'm3d-btn-secondary';
  cancelBtn.textContent = 'Cancelar';
  cancelBtn.addEventListener('click', () => closeColorOverlay(false));
  const okBtn = document.createElement('button');
  okBtn.type = 'button';
  okBtn.className = 'm3d-btn-primary';
  okBtn.textContent = 'Aceptar';
  okBtn.addEventListener('click', () => closeColorOverlay(true));
  foot.append(cancelBtn, okBtn);

  side.append(sliderRow, hexRow, swatches, foot);
  body.append(wheelWrap, side);
  panel.append(head, body);
  root.append(backdrop, panel);
  portal.appendChild(root);

  let wheelPointerId = null;
  const sampleWheelEvent = (e) => {
    const session = _activeColorSession;
    if (!session) return;
    const w = wheelWrap.clientWidth || 156;
    const h = wheelWrap.clientHeight || 156;
    const [lx, ly] = clientToLocalPoint(wheelWrap, e, w, h);
    const sampled = sampleColorWheelPoint(lx, ly, w, h, 3);
    session.hsv.h = sampled.h;
    session.hsv.s = sampled.s;
    if (session.hsv.v < 0.03) session.hsv.v = 1;
    applyColorSessionHex(hsvToHex(session.hsv.h, session.hsv.s, session.hsv.v), { syncHsv: false });
  };

  wheelWrap.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    wheelPointerId = e.pointerId;
    try { wheelWrap.setPointerCapture(e.pointerId); } catch (_) {}
    sampleWheelEvent(e);
  });
  wheelWrap.addEventListener('pointermove', (e) => {
    if (wheelPointerId !== e.pointerId) return;
    sampleWheelEvent(e);
  });
  const endWheel = (e) => {
    if (wheelPointerId !== e.pointerId) return;
    wheelPointerId = null;
    try {
      if (wheelWrap.hasPointerCapture?.(e.pointerId)) wheelWrap.releasePointerCapture(e.pointerId);
    } catch (_) {}
  };
  wheelWrap.addEventListener('pointerup', endWheel);
  wheelWrap.addEventListener('pointercancel', endWheel);

  valueRange.addEventListener('input', () => {
    const session = _activeColorSession;
    if (!session) return;
    session.hsv.v = Math.max(0, Math.min(100, Number(valueRange.value) || 0)) / 100;
    applyColorSessionHex(hsvToHex(session.hsv.h, session.hsv.s, session.hsv.v), { syncHsv: false });
  });

  const handleHexTyped = (commitOnInvalid = false) => {
    const session = _activeColorSession;
    if (!session) return;
    const raw = String(hexInput.value || '').trim();
    const cleaned = raw.startsWith('#') ? raw : `#${raw}`;
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(cleaned)) {
      const [r, g, b] = parseHexColor(cleaned);
      applyColorSessionHex(rgbToHex(r, g, b), { syncHsv: true });
    } else if (commitOnInvalid) {
      hexInput.value = session.hex.toUpperCase();
    }
  };
  hexInput.addEventListener('input', () => handleHexTyped(false));
  hexInput.addEventListener('change', () => handleHexTyped(true));

  _colorOverlay = {
    root,
    panel,
    titleEl,
    hexBadge,
    wheelWrap,
    wheelCanvas,
    wheelCursor,
    valueRange,
    valueNum,
    previewSwatch,
    hexInput,
    swatches,
  };
  return _colorOverlay;
}

export function closeColorOverlay(commit = true) {
  const session = _activeColorSession;
  if (!session) {
    if (_colorOverlay) _colorOverlay.root.hidden = true;
    return;
  }
  _activeColorSession = null;
  if (_colorOverlay) _colorOverlay.root.hidden = true;

  const { input, initialHex } = session;
  if (!commit) {
    if (input.value !== initialHex) {
      input.value = initialHex;
      dispatchControlEvents(input, ['input']);
    }
  }
  if (input.value !== initialHex) {
    dispatchControlEvents(input, ['change', 'blur']);
  } else {
    dispatchControlEvents(input, ['blur']);
  }
  syncColorTrigger(input);
}

function openColorPickerForInput(input) {
  if (!input || input.disabled) return;
  if (_activeColorSession?.input === input && _colorOverlay && !_colorOverlay.root.hidden) {
    closeColorOverlay(true);
    return;
  }

  closeSelectMenu();
  if (_activeColorSession) closeColorOverlay(true);

  const initialHex = normalizeHex6(input.value, '#ffffff');
  const hsv = hexToHsv(initialHex);
  _activeColorSession = {
    input,
    initialHex,
    hex: initialHex,
    hsv: { h: hsv.h || 0, s: hsv.s || 0, v: hsv.v ?? 1 },
  };

  dispatchControlEvents(input, ['pointerdown', 'focus']);

  const overlay = ensureColorOverlay();
  if (!overlay) return;
  overlay.titleEl.textContent = getLabelTextForControl(input) || 'Selector de color';
  overlay.root.hidden = false;
  syncColorTrigger(input);

  requestAnimationFrame(() => {
    if (!_activeColorSession) return;
    positionColorOverlayPanel();
    renderColorOverlayVisuals();
  });
}

export function enhanceColorInput(input) {
  if (!input || input.tagName !== 'INPUT' || input.type !== 'color' || _enhancedColors.has(input)) return;

  input.dataset.m3dEnhanced = '1';
  const isPaintNative = input.classList.contains('paint-color-native') || Boolean(input.closest('.paint-native-picker-btn'));

  if (isPaintNative) {
    const observer = new MutationObserver(() => syncColorTrigger(input));
    observer.observe(input, { attributes: true, attributeFilter: ['disabled', 'hidden', 'value'] });
    _enhancedColors.set(input, { trigger: null, swatchEl: null, observer, isPaintNative: true });
    wrapColorProperty(input);
    syncColorTrigger(input);
    return;
  }

  input.classList.add('m3d-native-color-hidden');
  input.tabIndex = -1;

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'input-color m3d-color-trigger';
  if (input.id) trigger.dataset.forColor = input.id;

  const swatchEl = document.createElement('span');
  swatchEl.className = 'm3d-color-trigger-swatch';
  trigger.appendChild(swatchEl);
  input.insertAdjacentElement('afterend', trigger);

  const observer = new MutationObserver(() => syncColorTrigger(input));
  observer.observe(input, { attributes: true, attributeFilter: ['disabled', 'hidden', 'value', 'title', 'aria-label'] });

  _enhancedColors.set(input, { trigger, swatchEl, observer, isPaintNative: false });
  wrapColorProperty(input);
  syncColorTrigger(input);

  trigger.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openColorPickerForInput(input);
  });
  input.addEventListener('input', () => syncColorTrigger(input));
  input.addEventListener('change', () => syncColorTrigger(input));
}

export function scanAndEnhanceWebControls(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  root.querySelectorAll('select').forEach((sel) => enhanceSelectElement(sel));
  root.querySelectorAll('input[type="color"]').forEach((inp) => enhanceColorInput(inp));
}

export function closeWebOverlays() {
  closeSelectMenu();
  closeColorOverlay(true);
}

export function syncWebControlsLayout() {
  if (_activeSelect && _selectOverlay && !_selectOverlay.root.hidden) {
    positionSelectMenu(_activeSelect);
  }
  if (_activeColorSession && _colorOverlay && !_colorOverlay.root.hidden) {
    positionColorOverlayPanel();
    renderColorOverlayVisuals();
  }
}

export function bindWebControls() {
  if (_bound || typeof document === 'undefined') return;
  _bound = true;

  ensurePortalLayer();
  scanAndEnhanceWebControls(document);

  // Intercepta cualquier intento de abrir selectores nativos del navegador
  document.addEventListener(
    'click',
    (e) => {
      const target = e.target;
      if (!target) return;

      const colorInput = target.tagName === 'INPUT' && target.type === 'color'
        ? target
        : target.closest?.('.paint-native-picker-btn')?.querySelector('input[type="color"]');

      if (colorInput) {
        e.preventDefault();
        e.stopPropagation();
        enhanceColorInput(colorInput);
        openColorPickerForInput(colorInput);
        return;
      }

      if (target.tagName === 'SELECT') {
        e.preventDefault();
        e.stopPropagation();
        enhanceSelectElement(target);
        openSelectMenu(target);
      }
    },
    true
  );

  document.addEventListener(
    'mousedown',
    (e) => {
      if (e.target?.tagName === 'SELECT') {
        e.preventDefault();
      }
    },
    true
  );

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') {
        if (_activeSelect && _selectOverlay && !_selectOverlay.root.hidden) {
          e.preventDefault();
          closeSelectMenu();
          return;
        }
        if (_activeColorSession && _colorOverlay && !_colorOverlay.root.hidden) {
          e.preventDefault();
          closeColorOverlay(false);
        }
      }
    },
    true
  );

  window.addEventListener('resize', syncWebControlsLayout);
  window.addEventListener('orientationchange', syncWebControlsLayout);

  const htmlObserver = new MutationObserver(() => syncWebControlsLayout());
  htmlObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  _docObserver = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (!node || node.nodeType !== 1) continue;
        if (node.tagName === 'SELECT') enhanceSelectElement(node);
        else if (node.tagName === 'INPUT' && node.type === 'color') enhanceColorInput(node);
        else if (typeof node.querySelectorAll === 'function') {
          scanAndEnhanceWebControls(node);
        }
      }
    }
  });
  if (document.body) {
    _docObserver.observe(document.body, { childList: true, subtree: true });
  }
}
