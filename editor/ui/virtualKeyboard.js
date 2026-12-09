import {
  clientToViewportPoint,
  getVisibleViewportSize,
  isCssLandscape90,
  isMobilePhoneDevice,
} from '../../made3d.module.js';
import { ensurePortalLayer } from './webControls.js';

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'date',
  'datetime-local',
  'file',
  'hidden',
  'image',
  'month',
  'radio',
  'range',
  'reset',
  'submit',
  'time',
  'week',
]);

const LETTERS_ROWS = [
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'ñ'],
  [{ type: 'shift' }, 'z', 'x', 'c', 'v', 'b', 'n', 'm', { type: 'backspace' }],
  [
    { type: 'symbols', label: '?123' },
    ',',
    { type: 'space', label: 'Espacio' },
    '.',
    { type: 'enter' },
  ],
];

const SYMBOLS_ROWS = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['-', '/', ':', ';', '(', ')', '_', '&', '@', '#'],
  ['á', 'é', 'í', 'ó', 'ú', 'ü', '¿', '?', '!', { type: 'backspace' }],
  [
    { type: 'symbols', label: 'ABC' },
    '¡',
    "'",
    { type: 'space', label: 'Espacio' },
    '+',
    { type: 'enter' },
  ],
];

const HEX_ROWS = [
  ['1', '2', '3', 'A', 'B', { type: 'backspace' }],
  ['4', '5', '6', 'C', 'D', { type: 'clear', label: 'Limpiar' }],
  ['7', '8', '9', 'E', 'F', { type: 'done', label: 'Listo' }],
  ['#', '0', { type: 'close', label: 'Cerrar' }],
];

let _bound = false;
let _vkEl = null;
let _vkObserver = null;
let _activeInput = null;
let _activeSession = null;

/**
 * Determina el modo adaptativo del teclado virtual según el tipo/atributos del campo.
 */
export function detectVirtualKeyboardMode(el) {
  if (!el) return 'text';
  const explicit = String(el.dataset?.vkMode || '').toLowerCase();
  if (explicit === 'number' || explicit === 'hex' || explicit === 'text') {
    return explicit;
  }
  if (el.id === 'paint-hex-input' || el.classList?.contains('m3d-color-hex-input')) {
    return 'hex';
  }
  const type = String(el.type || '').toLowerCase();
  const inputMode = String(el.inputMode || el.getAttribute?.('inputmode') || '').toLowerCase();
  if (type === 'number' || inputMode === 'numeric' || inputMode === 'decimal') {
    return 'number';
  }
  return 'text';
}

export function getNumericFieldSpec(el) {
  const minRaw = el?.min;
  const maxRaw = el?.max;
  const stepRaw = el?.step;
  const min = minRaw !== '' && minRaw != null && Number.isFinite(Number(minRaw)) ? Number(minRaw) : null;
  const max = maxRaw !== '' && maxRaw != null && Number.isFinite(Number(maxRaw)) ? Number(maxRaw) : null;
  const stepNum = stepRaw && stepRaw !== 'any' && Number.isFinite(Number(stepRaw)) && Number(stepRaw) > 0
    ? Number(stepRaw)
    : 1;
  const stepDec = stepRaw && stepRaw !== 'any' && String(stepRaw).includes('.')
    ? (String(stepRaw).split('.')[1] || '').length
    : 0;
  const allowNegative = min === null || min < 0;
  const allowDecimal = stepRaw === 'any' || !stepRaw || String(stepRaw).includes('.');
  return {
    min,
    max,
    step: stepNum,
    stepDecimals: stepDec,
    allowNegative,
    allowDecimal,
  };
}

export function parseValidNumericBuffer(buffer, spec = {}) {
  const s = String(buffer ?? '').trim();
  if (s === '' || s === '-' || s === '.' || s === '-.') {
    return { valid: false, value: s, num: null };
  }
  if (s.endsWith('.')) {
    return { valid: false, value: s, num: null };
  }
  const n = Number(s);
  if (!Number.isFinite(n)) {
    return { valid: false, value: s, num: null };
  }
  let clamped = n;
  if (typeof spec.min === 'number' && clamped < spec.min) clamped = spec.min;
  if (typeof spec.max === 'number' && clamped > spec.max) clamped = spec.max;
  return { valid: true, value: s, num: clamped };
}

export function normalizeHexBuffer(buffer) {
  const cleaned = String(buffer ?? '').replace(/[^0-9a-f]/gi, '').slice(0, 6).toUpperCase();
  return `#${cleaned}`;
}

function formatStepNumber(n, spec = {}) {
  const dec = Math.max(Number(spec.stepDecimals || 0), 2);
  const rounded = Number(n.toFixed(Math.min(4, dec)));
  if (Object.is(rounded, -0)) return '0';
  return String(rounded);
}

/**
 * Función pura que procesa pulsaciones sobre el estado del teclado virtual.
 */
export function applyVirtualKeyAction(state, action, spec = {}) {
  const next = {
    ...state,
    buffer: String(state.buffer ?? ''),
    selStart: Number(state.selStart ?? String(state.buffer ?? '').length),
    selEnd: Number(state.selEnd ?? String(state.buffer ?? '').length),
  };

  const replaceRange = (insertStr) => {
    const start = Math.max(0, Math.min(next.buffer.length, next.selStart));
    const end = Math.max(start, Math.min(next.buffer.length, next.selEnd));
    next.buffer = next.buffer.slice(0, start) + insertStr + next.buffer.slice(end);
    const caret = start + insertStr.length;
    next.selStart = caret;
    next.selEnd = caret;
  };

  if (action.type === 'clear') {
    next.buffer = '';
    next.selStart = 0;
    next.selEnd = 0;
    next.replaceAll = false;
    return next;
  }

  if (action.type === 'moveCaret') {
    const pos = Math.max(0, Math.min(next.buffer.length, Math.round(Number(action.index) || 0)));
    next.selStart = pos;
    next.selEnd = pos;
    next.replaceAll = false;
    return next;
  }

  if (action.type === 'stepCaret') {
    const delta = Math.round(Number(action.delta) || 0);
    const base = next.selEnd > next.selStart
      ? (delta < 0 ? next.selStart : next.selEnd)
      : next.selStart;
    const pos = Math.max(0, Math.min(next.buffer.length, base + delta));
    next.selStart = pos;
    next.selEnd = pos;
    next.replaceAll = false;
    return next;
  }

  if (action.type === 'toggleShift') {
    if (next.capsLock) {
      next.capsLock = false;
      next.shift = false;
    } else if (next.shift) {
      next.capsLock = true;
    } else {
      next.shift = true;
    }
    return next;
  }

  if (action.type === 'toggleSymbols') {
    next.symbols = !next.symbols;
    return next;
  }

  if (action.type === 'backspace') {
    next.replaceAll = false;
    if (next.selEnd > next.selStart) {
      replaceRange('');
      return next;
    }
    if (next.selStart > 0) {
      const pos = next.selStart;
      next.buffer = next.buffer.slice(0, pos - 1) + next.buffer.slice(pos);
      next.selStart = pos - 1;
      next.selEnd = pos - 1;
    }
    return next;
  }

  if (action.type === 'toggleSign' && next.mode === 'number') {
    next.replaceAll = false;
    if (spec.allowNegative === false) return next;
    if (next.buffer.startsWith('-')) {
      next.buffer = next.buffer.slice(1);
      next.selStart = Math.max(0, next.selStart - 1);
      next.selEnd = Math.max(0, next.selEnd - 1);
    } else {
      next.buffer = `-${next.buffer}`;
      next.selStart += 1;
      next.selEnd += 1;
    }
    return next;
  }

  if (action.type === 'step' && next.mode === 'number') {
    next.replaceAll = false;
    const step = Number(spec.step || 1);
    const cur = Number.isFinite(Number(next.buffer)) && next.buffer.trim() !== '' ? Number(next.buffer) : 0;
    let target = cur + Number(action.delta || 0) * step;
    if (typeof spec.min === 'number') target = Math.max(spec.min, target);
    if (typeof spec.max === 'number') target = Math.min(spec.max, target);
    if (spec.allowNegative === false && target < 0) target = 0;
    next.buffer = formatStepNumber(target, spec);
    next.selStart = next.buffer.length;
    next.selEnd = next.buffer.length;
    return next;
  }

  if (action.type === 'char') {
    let ch = String(action.value ?? '');
    if (!ch) return next;

    if (next.mode === 'number') {
      if (next.replaceAll) {
        next.buffer = '';
        next.selStart = 0;
        next.selEnd = 0;
        next.replaceAll = false;
      }
      if (ch === ',') ch = '.';
      if (ch === '-') {
        if (spec.allowNegative === false) return next;
        if (!next.buffer.startsWith('-')) {
          next.buffer = `-${next.buffer}`;
          next.selStart = next.buffer.length;
          next.selEnd = next.buffer.length;
        }
        return next;
      }
      if (ch === '.') {
        if (spec.allowDecimal === false) return next;
        if (next.buffer.includes('.')) return next;
        if (next.buffer === '' || next.buffer === '-') {
          next.buffer = `${next.buffer}0.`;
          next.selStart = next.buffer.length;
          next.selEnd = next.buffer.length;
        } else {
          if (next.buffer.startsWith('-') && next.selStart === 0) {
            next.selStart = 1;
            next.selEnd = 1;
          }
          replaceRange('.');
        }
        return next;
      }
      if (!/^[0-9]$/.test(ch)) return next;
      replaceRange(ch);
      return next;
    }

    if (next.mode === 'hex') {
      if (next.replaceAll) {
        next.buffer = '#';
        next.selStart = 1;
        next.selEnd = 1;
        next.replaceAll = false;
      }
      if (ch === '#') {
        if (!next.buffer.startsWith('#')) {
          next.buffer = normalizeHexBuffer(next.buffer);
        }
        next.selStart = next.buffer.length;
        next.selEnd = next.buffer.length;
        return next;
      }
      if (!/^[0-9a-f]$/i.test(ch)) return next;
      const upper = ch.toUpperCase();
      replaceRange(upper);
      next.buffer = normalizeHexBuffer(next.buffer);
      next.selStart = Math.min(next.buffer.length, Math.max(1, next.selStart));
      next.selEnd = next.selStart;
      return next;
    }

    // Modo texto general
    if (next.replaceAll) {
      next.buffer = '';
      next.selStart = 0;
      next.selEnd = 0;
      next.replaceAll = false;
    }
    if (!next.symbols && (next.shift || next.capsLock) && /^[a-zñáéíóúü]$/i.test(ch)) {
      ch = ch.toUpperCase();
    }
    const maxLen = typeof spec.maxLength === 'number' && spec.maxLength > 0 ? spec.maxLength : null;
    if (maxLen && next.buffer.length - (next.selEnd - next.selStart) >= maxLen) {
      return next;
    }
    replaceRange(ch);
    if (next.shift && !next.capsLock && ch !== ' ') {
      next.shift = false;
    }
    return next;
  }

  return next;
}

export function isPhoneLandscape90Active() {
  return Boolean(isMobilePhoneDevice() && isCssLandscape90());
}

export function isEditableTextTarget(el) {
  if (!el || el.nodeType !== 1 || el.disabled) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') {
    if (el.readOnly && el.dataset.m3dVkGuarded !== '1') return false;
    return true;
  }
  if (tag === 'INPUT') {
    const type = String(el.type || 'text').toLowerCase();
    if (NON_TEXT_INPUT_TYPES.has(type)) return false;
    if (el.readOnly && el.dataset.m3dVkGuarded !== '1') return false;
    return true;
  }
  return false;
}

function guardSingleInput(el) {
  if (!el || el.nodeType !== 1) return;
  const tag = el.tagName;
  if (tag !== 'INPUT' && tag !== 'TEXTAREA') return;
  if (tag === 'INPUT' && NON_TEXT_INPUT_TYPES.has(String(el.type || 'text').toLowerCase())) return;
  if (el.dataset.m3dVkGuarded === '1') return;
  if (el.readOnly) return; // Respeta readonly nativo previo

  el.dataset.m3dVkGuarded = '1';
  if (el.hasAttribute('inputmode')) {
    el.dataset.m3dOrigInputmode = el.getAttribute('inputmode') || '';
  }
  el.readOnly = true;
  el.inputMode = 'none';
}

function unguardSingleInput(el) {
  if (!el || el.dataset?.m3dVkGuarded !== '1') return;
  delete el.dataset.m3dVkGuarded;
  el.readOnly = false;
  if (el.dataset.m3dOrigInputmode !== undefined) {
    el.setAttribute('inputmode', el.dataset.m3dOrigInputmode);
    delete el.dataset.m3dOrigInputmode;
  } else {
    el.removeAttribute('inputmode');
  }
}

export function prepareVirtualKeyboardInput(el) {
  if (isPhoneLandscape90Active()) {
    guardSingleInput(el);
  }
}

export function isVirtualKeyboardOpen() {
  return Boolean(_vkEl && !_vkEl.root.hidden && _activeInput);
}

function getFieldLabel(el) {
  if (!el) return 'Entrada';
  if (el.id) {
    const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (lbl) {
      const clone = lbl.cloneNode(true);
      clone.querySelectorAll('.val-num, input, select').forEach((n) => n.remove());
      const txt = String(clone.textContent || '').trim();
      if (txt) return txt;
    }
  }
  return (
    el.getAttribute('aria-label') ||
    el.getAttribute('placeholder') ||
    el.getAttribute('title') ||
    (el.classList.contains('object-rename-input') ? 'Renombrar' : '') ||
    'Escribir'
  );
}

function syncInputFromSession({ commit = false } = {}) {
  if (!_activeInput || !_activeSession) return;
  const el = _activeInput;
  const state = _activeSession;

  if (state.mode === 'number') {
    const spec = getNumericFieldSpec(el);
    const parsed = parseValidNumericBuffer(state.buffer, spec);
    if (parsed.valid) {
      const targetStr = commit ? String(parsed.num) : parsed.value;
      if (el.value !== targetStr) {
        el.value = targetStr;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (commit) {
        state.buffer = targetStr;
      }
    } else if (commit) {
      const fallback = state.initialValue !== '' ? state.initialValue : (typeof spec.min === 'number' ? String(spec.min) : '0');
      el.value = fallback;
      state.buffer = fallback;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  } else {
    if (el.value !== state.buffer) {
      el.value = state.buffer;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    try {
      if (el.type !== 'number' && typeof el.setSelectionRange === 'function') {
        el.setSelectionRange(state.selStart, state.selEnd);
      }
    } catch (_) {
      /* ignore */
    }
  }

  renderKeyboardPreview();
}

function rectToLogicalViewport(rect) {
  if (!rect) return { left: 0, right: 0, top: 0, bottom: 0 };
  if (isCssLandscape90()) {
    const { width } = getVisibleViewportSize();
    return {
      left: rect.top,
      right: rect.bottom,
      top: width - rect.right,
      bottom: width - rect.left,
    };
  }
  return {
    left: rect.left,
    right: rect.right,
    top: rect.top,
    bottom: rect.bottom,
  };
}

/**
 * Resuelve la posición exacta del cursor dentro de un bloque multilínea/envuelto
 * usando rectángulos lógicos de caracteres y líneas.
 */
export function resolveCaretIndexFromRects(charRects = [], lineRects = [], pt = { x: 0, y: 0 }, bufferLength = 0) {
  const maxLen = Math.max(0, Number(bufferLength) || 0);
  if (maxLen === 0) return 0;

  const visualRows = [];
  let curRow = null;
  for (const ch of charRects) {
    if (!ch || ch.right <= ch.left) continue;
    const chCy = (ch.top + ch.bottom) * 0.5;
    const chH = Math.max(10, ch.bottom - ch.top);
    if (!curRow || Math.abs(chCy - curRow.cy) > Math.max(6, chH * 0.55)) {
      curRow = {
        top: ch.top,
        bottom: ch.bottom,
        cy: chCy,
        chars: [ch],
        emptyIndex: null,
      };
      visualRows.push(curRow);
    } else {
      curRow.top = Math.min(curRow.top, ch.top);
      curRow.bottom = Math.max(curRow.bottom, ch.bottom);
      curRow.cy = (curRow.top + curRow.bottom) * 0.5;
      curRow.chars.push(ch);
    }
  }

  for (const ln of lineRects) {
    if (!ln || ln.start !== ln.end) continue;
    visualRows.push({
      top: ln.top,
      bottom: ln.bottom,
      cy: (ln.top + ln.bottom) * 0.5,
      chars: [],
      emptyIndex: Math.max(0, Math.min(maxLen, ln.end)),
    });
  }

  if (!visualRows.length) return maxLen;
  visualRows.sort((a, b) => a.top - b.top);

  let targetRow = null;
  let bestDist = Infinity;
  for (const row of visualRows) {
    if (pt.y >= row.top - 2 && pt.y <= row.bottom + 2) {
      targetRow = row;
      break;
    }
    const dist = Math.abs(pt.y - row.cy);
    if (dist < bestDist) {
      bestDist = dist;
      targetRow = row;
    }
  }
  if (!targetRow) return maxLen;
  if (!targetRow.chars.length) {
    return targetRow.emptyIndex ?? maxLen;
  }

  const chars = targetRow.chars.slice().sort((a, b) => a.left - b.left);
  if (pt.x <= chars[0].left) return Math.max(0, Math.min(maxLen, chars[0].idx));
  const last = chars[chars.length - 1];
  if (pt.x >= last.right) return Math.max(0, Math.min(maxLen, last.idx + 1));

  let bestChar = chars[0];
  let bestXDist = Infinity;
  for (const ch of chars) {
    if (pt.x >= ch.left && pt.x <= ch.right) {
      bestChar = ch;
      bestXDist = 0;
      break;
    }
    const cx = (ch.left + ch.right) * 0.5;
    const d = Math.abs(pt.x - cx);
    if (d < bestXDist) {
      bestXDist = d;
      bestChar = ch;
    }
  }

  const mid = (bestChar.left + bestChar.right) * 0.5;
  const idx = pt.x < mid ? bestChar.idx : bestChar.idx + 1;
  return Math.max(0, Math.min(maxLen, idx));
}

function resolveCaretIndexFromPointer(previewBox, e, buffer) {
  const len = String(buffer ?? '').length;
  if (!previewBox || len === 0) return 0;

  const charRects = [];
  previewBox.querySelectorAll('.m3d-vk-ch').forEach((span) => {
    const idx = Number(span.dataset.vkIdx);
    if (!Number.isFinite(idx)) return;
    const lr = rectToLogicalViewport(span.getBoundingClientRect());
    charRects.push({ idx, ...lr });
  });

  const lineRects = [];
  previewBox.querySelectorAll('.m3d-vk-line').forEach((lineEl) => {
    const start = Number(lineEl.dataset.lineStart);
    const end = Number(lineEl.dataset.lineEnd);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return;
    const lr = rectToLogicalViewport(lineEl.getBoundingClientRect());
    lineRects.push({ start, end, ...lr });
  });

  const pt = clientToViewportPoint(e);
  return resolveCaretIndexFromRects(charRects, lineRects, pt, len);
}

function scrollPreviewCaretIntoView(previewBox, caretSpan) {
  if (!previewBox || !caretSpan) return;
  try {
    const caretTop = caretSpan.offsetTop;
    const caretBottom = caretTop + Math.max(14, caretSpan.offsetHeight || 16);
    const curTop = previewBox.scrollTop;
    const viewH = previewBox.clientHeight;
    if (viewH <= 0) return;
    if (caretTop < curTop + 3) {
      previewBox.scrollTop = Math.max(0, caretTop - 4);
    } else if (caretBottom > curTop + viewH - 3) {
      previewBox.scrollTop = Math.max(0, caretBottom - viewH + 4);
    }
  } catch (_) {}
}

function renderKeyboardPreview() {
  if (!_vkEl || !_activeSession) return;
  const { labelEl, modeBadgeEl, previewValEl, previewBox } = _vkEl;
  const modeNames = { number: 'NÚMERO', hex: 'HEX', text: 'TEXTO' };
  labelEl.textContent = getFieldLabel(_activeInput);
  modeBadgeEl.textContent = modeNames[_activeSession.mode] || 'TEXTO';
  previewBox.classList.toggle('is-single-line', _activeSession.mode !== 'text');

  const buf = _activeSession.buffer;
  const s0 = Math.max(0, Math.min(buf.length, _activeSession.selStart));

  previewValEl.innerHTML = '';
  const caretSpan = document.createElement('span');
  caretSpan.className = 'm3d-vk-caret';

  const lines = buf.split('\n');
  let offset = 0;
  for (let li = 0; li < lines.length; li++) {
    const lineText = lines[li];
    const lineStart = offset;
    const lineEnd = lineStart + lineText.length;

    const lineEl = document.createElement('div');
    lineEl.className = 'm3d-vk-line';
    lineEl.dataset.lineStart = String(lineStart);
    lineEl.dataset.lineEnd = String(lineEnd);

    for (let k = 0; k < lineText.length; k++) {
      const charIdx = lineStart + k;
      if (charIdx === s0) {
        lineEl.appendChild(caretSpan);
      }
      const chSpan = document.createElement('span');
      chSpan.className = 'm3d-vk-ch';
      chSpan.dataset.vkIdx = String(charIdx);
      chSpan.textContent = lineText[k];
      lineEl.appendChild(chSpan);
    }

    if (s0 === lineEnd) {
      lineEl.appendChild(caretSpan);
    }

    previewValEl.appendChild(lineEl);
    offset = lineEnd + 1;
  }

  if (!buf) {
    previewBox.classList.add('is-empty');
  } else {
    previewBox.classList.remove('is-empty');
  }

  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => scrollPreviewCaretIntoView(previewBox, caretSpan));
  }
}

function createKeyButton({ label, extraClass = '', action, ariaLabel = '' }) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `m3d-vk-key ${extraClass}`.trim();
  btn.textContent = label;
  if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);

  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    handleVirtualKeyPress(action);
  });
  return btn;
}

function handleVirtualKeyPress(action) {
  if (!_activeInput || !_activeSession) return;

  if (action.type === 'moveCaret' || action.type === 'stepCaret') {
    _activeSession = applyVirtualKeyAction(_activeSession, action);
    try {
      if (_activeInput.type !== 'number' && typeof _activeInput.setSelectionRange === 'function') {
        _activeInput.setSelectionRange(_activeSession.selStart, _activeSession.selEnd);
      }
    } catch (_) {}
    renderKeyboardPreview();
    return;
  }

  if (action.type === 'close' || action.type === 'done') {
    closeVirtualKeyboard({ commit: true, blurInput: true });
    return;
  }

  if (action.type === 'enter') {
    if (_activeInput.tagName === 'TEXTAREA') {
      _activeSession = applyVirtualKeyAction(
        _activeSession,
        { type: 'char', value: '\n' },
        { maxLength: _activeInput.maxLength }
      );
      syncInputFromSession({ commit: false });
      return;
    }
    syncInputFromSession({ commit: true });
    const target = _activeInput;
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    closeVirtualKeyboard({ commit: false, blurInput: true });
    return;
  }

  const spec = _activeSession.mode === 'number'
    ? getNumericFieldSpec(_activeInput)
    : { maxLength: _activeInput.maxLength };

  const prevModeState = `${_activeSession.shift}-${_activeSession.capsLock}-${_activeSession.symbols}`;
  _activeSession = applyVirtualKeyAction(_activeSession, action, spec);
  const nextModeState = `${_activeSession.shift}-${_activeSession.capsLock}-${_activeSession.symbols}`;

  syncInputFromSession({ commit: false });
  if (prevModeState !== nextModeState) {
    renderKeyboardKeys();
  }
}

function renderKeyboardKeys() {
  if (!_vkEl || !_activeSession || !_activeInput) return;
  const { keysWrap } = _vkEl;
  keysWrap.innerHTML = '';
  keysWrap.className = `m3d-vk-keys is-mode-${_activeSession.mode}`;

  if (_activeSession.mode === 'number') {
    const spec = getNumericFieldSpec(_activeInput);
    const stepStr = String(spec.step || 1);
    const rows = [
      [
        { label: '7', action: { type: 'char', value: '7' } },
        { label: '8', action: { type: 'char', value: '8' } },
        { label: '9', action: { type: 'char', value: '9' } },
        { label: '⌫', extraClass: 'is-fn', action: { type: 'backspace' }, ariaLabel: 'Borrar' },
      ],
      [
        { label: '4', action: { type: 'char', value: '4' } },
        { label: '5', action: { type: 'char', value: '5' } },
        { label: '6', action: { type: 'char', value: '6' } },
        { label: 'C', extraClass: 'is-fn', action: { type: 'clear' }, ariaLabel: 'Limpiar' },
      ],
      [
        { label: '1', action: { type: 'char', value: '1' } },
        { label: '2', action: { type: 'char', value: '2' } },
        { label: '3', action: { type: 'char', value: '3' } },
        spec.allowNegative
          ? { label: '− / +', extraClass: 'is-fn', action: { type: 'toggleSign' }, ariaLabel: 'Cambiar signo' }
          : { label: `−${stepStr}`, extraClass: 'is-fn', action: { type: 'step', delta: -1 } },
      ],
      [
        { label: '0', action: { type: 'char', value: '0' } },
        spec.allowDecimal
          ? { label: '.', action: { type: 'char', value: '.' } }
          : { label: `−${stepStr}`, extraClass: 'is-fn', action: { type: 'step', delta: -1 } },
        { label: `+${stepStr}`, extraClass: 'is-fn', action: { type: 'step', delta: 1 } },
        { label: '✓ Listo', extraClass: 'is-accent', action: { type: 'done' } },
      ],
    ];
    for (const row of rows) {
      const rowEl = document.createElement('div');
      rowEl.className = 'm3d-vk-row is-num';
      for (const item of row) rowEl.appendChild(createKeyButton(item));
      keysWrap.appendChild(rowEl);
    }
    return;
  }

  if (_activeSession.mode === 'hex') {
    for (const row of HEX_ROWS) {
      const rowEl = document.createElement('div');
      rowEl.className = 'm3d-vk-row is-hex';
      for (const item of row) {
        if (typeof item === 'string') {
          rowEl.appendChild(createKeyButton({ label: item, action: { type: 'char', value: item } }));
        } else if (item.type === 'backspace') {
          rowEl.appendChild(createKeyButton({ label: '⌫', extraClass: 'is-fn', action: { type: 'backspace' }, ariaLabel: 'Borrar' }));
        } else if (item.type === 'clear') {
          rowEl.appendChild(createKeyButton({ label: item.label, extraClass: 'is-fn', action: { type: 'clear' } }));
        } else if (item.type === 'done') {
          rowEl.appendChild(createKeyButton({ label: '✓ Listo', extraClass: 'is-accent', action: { type: 'done' } }));
        } else if (item.type === 'close') {
          rowEl.appendChild(createKeyButton({ label: 'Cerrar', extraClass: 'is-fn', action: { type: 'close' } }));
        }
      }
      keysWrap.appendChild(rowEl);
    }
    return;
  }

  // Modo texto completo (QWERTY español + página símbolos/tildes)
  const rows = _activeSession.symbols ? SYMBOLS_ROWS : LETTERS_ROWS;
  const isTextarea = _activeInput.tagName === 'TEXTAREA';

  for (const row of rows) {
    const rowEl = document.createElement('div');
    rowEl.className = 'm3d-vk-row is-text';
    for (const item of row) {
      if (typeof item === 'string') {
        const display = !_activeSession.symbols && (_activeSession.shift || _activeSession.capsLock)
          ? item.toUpperCase()
          : item;
        rowEl.appendChild(createKeyButton({ label: display, action: { type: 'char', value: item } }));
      } else if (item.type === 'shift') {
        const activeCls = _activeSession.capsLock
          ? 'is-fn is-caps'
          : _activeSession.shift
          ? 'is-fn is-active'
          : 'is-fn';
        rowEl.appendChild(createKeyButton({
          label: _activeSession.capsLock ? '⇪' : '⇧',
          extraClass: `${activeCls} is-wide`,
          action: { type: 'toggleShift' },
          ariaLabel: 'Mayúsculas',
        }));
      } else if (item.type === 'backspace') {
        rowEl.appendChild(createKeyButton({
          label: '⌫',
          extraClass: 'is-fn is-wide',
          action: { type: 'backspace' },
          ariaLabel: 'Borrar',
        }));
      } else if (item.type === 'symbols') {
        rowEl.appendChild(createKeyButton({
          label: item.label,
          extraClass: 'is-fn is-wide',
          action: { type: 'toggleSymbols' },
        }));
      } else if (item.type === 'space') {
        rowEl.appendChild(createKeyButton({
          label: item.label,
          extraClass: 'is-space',
          action: { type: 'char', value: ' ' },
        }));
      } else if (item.type === 'enter') {
        rowEl.appendChild(createKeyButton({
          label: isTextarea ? '↵ Línea' : '↵ Listo',
          extraClass: 'is-accent is-wide',
          action: { type: 'enter' },
        }));
      }
    }
    keysWrap.appendChild(rowEl);
  }
}

function ensureVirtualKeyboardDom() {
  if (_vkEl && _vkEl.root.isConnected) return _vkEl;
  const portal = ensurePortalLayer();
  if (!portal) return null;

  const root = document.createElement('section');
  root.id = 'm3d-virtual-keyboard';
  root.className = 'm3d-vk-dock';
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Teclado virtual');
  root.hidden = true;

  // Evita que pulsar cualquier parte del teclado robe el foco del input activo
  root.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });

  const head = document.createElement('div');
  head.className = 'm3d-vk-head';

  const headTop = document.createElement('div');
  headTop.className = 'm3d-vk-head-top';

  const meta = document.createElement('div');
  meta.className = 'm3d-vk-meta';
  const labelEl = document.createElement('span');
  labelEl.className = 'm3d-vk-label';
  const modeBadgeEl = document.createElement('span');
  modeBadgeEl.className = 'm3d-vk-mode-badge';
  meta.append(modeBadgeEl, labelEl);

  const previewBox = document.createElement('div');
  previewBox.className = 'm3d-vk-preview';
  previewBox.setAttribute('role', 'textbox');
  previewBox.setAttribute('aria-label', 'Vista previa del texto; toca para mover el cursor');
  const previewValEl = document.createElement('div');
  previewValEl.className = 'm3d-vk-preview-val';
  previewBox.appendChild(previewValEl);

  let previewDrag = null;
  previewBox.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const pt = clientToViewportPoint(e);
    previewDrag = {
      pointerId: e.pointerId,
      startY: pt.y,
      startX: pt.x,
      startScrollTop: previewBox.scrollTop,
      moved: false,
    };
    try { previewBox.setPointerCapture(e.pointerId); } catch (_) {}
  });
  previewBox.addEventListener('pointermove', (e) => {
    if (!previewDrag || previewDrag.pointerId !== e.pointerId) return;
    const pt = clientToViewportPoint(e);
    const dy = pt.y - previewDrag.startY;
    const dx = pt.x - previewDrag.startX;
    if (!previewDrag.moved && Math.hypot(dx, dy) > 6 && previewBox.scrollHeight > previewBox.clientHeight + 2) {
      previewDrag.moved = true;
    }
    if (previewDrag.moved) {
      const maxScroll = Math.max(0, previewBox.scrollHeight - previewBox.clientHeight);
      previewBox.scrollTop = Math.max(0, Math.min(maxScroll, previewDrag.startScrollTop - dy));
    }
  });
  const endPreviewPointer = (e) => {
    if (!previewDrag || previewDrag.pointerId !== e.pointerId) return;
    const wasMoved = previewDrag.moved;
    previewDrag = null;
    try {
      if (previewBox.hasPointerCapture?.(e.pointerId)) {
        previewBox.releasePointerCapture(e.pointerId);
      }
    } catch (_) {}
    if (!wasMoved && _activeSession && e.type === 'pointerup') {
      const idx = resolveCaretIndexFromPointer(previewBox, e, _activeSession.buffer);
      handleVirtualKeyPress({ type: 'moveCaret', index: idx });
    }
  };
  previewBox.addEventListener('pointerup', endPreviewPointer);
  previewBox.addEventListener('pointercancel', endPreviewPointer);

  const headActions = document.createElement('div');
  headActions.className = 'm3d-vk-head-actions';

  const leftCaretBtn = createKeyButton({
    label: '◀',
    extraClass: 'm3d-vk-head-btn',
    action: { type: 'stepCaret', delta: -1 },
    ariaLabel: 'Mover cursor a la izquierda',
  });
  const rightCaretBtn = createKeyButton({
    label: '▶',
    extraClass: 'm3d-vk-head-btn',
    action: { type: 'stepCaret', delta: 1 },
    ariaLabel: 'Mover cursor a la derecha',
  });
  const clearBtn = createKeyButton({
    label: 'C',
    extraClass: 'm3d-vk-head-btn',
    action: { type: 'clear' },
    ariaLabel: 'Limpiar texto',
  });
  const doneBtn = createKeyButton({
    label: 'Listo',
    extraClass: 'm3d-vk-head-btn is-accent',
    action: { type: 'done' },
    ariaLabel: 'Terminar edición',
  });
  const hideBtn = createKeyButton({
    label: '▾',
    extraClass: 'm3d-vk-head-btn',
    action: { type: 'close' },
    ariaLabel: 'Ocultar teclado',
  });
  headActions.append(leftCaretBtn, rightCaretBtn, clearBtn, doneBtn, hideBtn);

  headTop.append(meta, headActions);
  head.append(headTop, previewBox);

  const keysWrap = document.createElement('div');
  keysWrap.className = 'm3d-vk-keys';

  root.append(head, keysWrap);
  portal.appendChild(root);

  _vkEl = { root, labelEl, modeBadgeEl, previewBox, previewValEl, keysWrap };
  return _vkEl;
}

export function closeVirtualKeyboard({ commit = true, blurInput = false } = {}) {
  const target = _activeInput;
  const session = _activeSession;
  if (!target || !session) {
    if (_vkEl) _vkEl.root.hidden = true;
    return;
  }

  if (commit) {
    syncInputFromSession({ commit: true });
    if (target.value !== session.initialValue) {
      target.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  _activeInput = null;
  _activeSession = null;
  if (_vkEl) _vkEl.root.hidden = true;
  document.documentElement.classList.remove('has-m3d-vk-open');

  if (blurInput && document.activeElement === target) {
    try { target.blur(); } catch (_) {}
  }
}

function syncCaretFromActiveInput(el) {
  if (!_activeInput || _activeInput !== el || !_activeSession || !_vkEl || _vkEl.root.hidden) return;
  if (_activeSession.replaceAll || _activeSession.mode === 'number') return;
  try {
    if (el.type === 'number' || typeof el.selectionStart !== 'number') return;
    const maxLen = _activeSession.buffer.length;
    const rawPos = Math.max(0, Math.min(maxLen, el.selectionStart));
    if (rawPos !== _activeSession.selStart || rawPos !== _activeSession.selEnd) {
      _activeSession = applyVirtualKeyAction(_activeSession, { type: 'moveCaret', index: rawPos });
      renderKeyboardPreview();
    }
  } catch (_) {}
}

export function openVirtualKeyboardFor(el) {
  if (!isPhoneLandscape90Active() || !isEditableTextTarget(el)) return;
  if (_activeInput === el && _vkEl && !_vkEl.root.hidden) {
    renderKeyboardPreview();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => syncCaretFromActiveInput(el));
    }
    return;
  }

  if (_activeInput && _activeInput !== el) {
    closeVirtualKeyboard({ commit: true, blurInput: false });
  }

  guardSingleInput(el);
  const mode = detectVirtualKeyboardMode(el);
  const rawVal = String(el.value ?? '');

  _activeInput = el;
  _activeSession = {
    mode,
    initialValue: rawVal,
    buffer: rawVal,
    selStart: rawVal.length,
    selEnd: rawVal.length,
    shift: rawVal.length === 0 && mode === 'text',
    capsLock: false,
    symbols: false,
    replaceAll: mode === 'number' || mode === 'hex' || Boolean(el.classList?.contains('object-rename-input')),
  };

  const vk = ensureVirtualKeyboardDom();
  if (!vk) return;
  vk.root.hidden = false;
  document.documentElement.classList.add('has-m3d-vk-open');

  renderKeyboardPreview();
  renderKeyboardKeys();

  requestAnimationFrame(() => {
    scrollTargetSafelyInContainer(el);
  });
}

function resetClippedAncestorsScroll(el) {
  let cur = el?.parentElement;
  while (cur && cur !== document.documentElement) {
    if (
      cur.id === 'object-editor' ||
      cur.classList?.contains('top-popover') ||
      cur.classList?.contains('outliner-drawer') ||
      cur.classList?.contains('app-shell')
    ) {
      if (cur.scrollTop !== 0) cur.scrollTop = 0;
      if (cur.scrollLeft !== 0) cur.scrollLeft = 0;
    }
    cur = cur.parentElement;
  }
  if (document.documentElement) {
    if (document.documentElement.scrollTop !== 0) document.documentElement.scrollTop = 0;
    if (document.documentElement.scrollLeft !== 0) document.documentElement.scrollLeft = 0;
  }
}

function scrollTargetSafelyInContainer(el) {
  if (!el || typeof window === 'undefined') return;
  resetClippedAncestorsScroll(el);

  let scrollParent = null;
  let cur = el.parentElement;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    try {
      const ovY = window.getComputedStyle(cur).overflowY;
      if ((ovY === 'auto' || ovY === 'scroll') && cur.scrollHeight > cur.clientHeight + 2) {
        scrollParent = cur;
        break;
      }
    } catch (_) {
      break;
    }
    cur = cur.parentElement;
  }

  if (!scrollParent) return;
  const elTop = el.offsetTop;
  const elBottom = elTop + el.offsetHeight;
  const curTop = scrollParent.scrollTop;
  const viewH = scrollParent.clientHeight;
  if (elTop < curTop + 6) {
    scrollParent.scrollTop = Math.max(0, elTop - 8);
  } else if (elBottom > curTop + viewH - 6) {
    scrollParent.scrollTop = Math.max(0, elBottom - viewH + 8);
  }
  resetClippedAncestorsScroll(el);
}

export function syncVirtualKeyboardMode() {
  if (typeof document === 'undefined') return;
  const active90 = isPhoneLandscape90Active();
  if (active90) {
    document.querySelectorAll('input, textarea').forEach((el) => guardSingleInput(el));
    if (_activeInput && (!_activeInput.isConnected || _activeInput.disabled)) {
      closeVirtualKeyboard({ commit: false, blurInput: false });
    }
  } else {
    closeVirtualKeyboard({ commit: true, blurInput: false });
    document.querySelectorAll('[data-m3d-vk-guarded="1"]').forEach((el) => unguardSingleInput(el));
  }
}

export function bindVirtualKeyboard() {
  if (_bound || typeof document === 'undefined') return;
  _bound = true;

  syncVirtualKeyboardMode();

  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!isPhoneLandscape90Active()) return;
      const target = e.target;
      if (!target) return;

      if (target.closest?.('#m3d-virtual-keyboard')) {
        return;
      }

      if (isEditableTextTarget(target)) {
        guardSingleInput(target);
        openVirtualKeyboardFor(target);
        return;
      }

      if (isVirtualKeyboardOpen() && target !== _activeInput) {
        closeVirtualKeyboard({ commit: true, blurInput: true });
      }
    },
    true
  );

  document.addEventListener(
    'pointerup',
    (e) => {
      if (!isPhoneLandscape90Active() || !isVirtualKeyboardOpen()) return;
      if (e.target === _activeInput) {
        const el = _activeInput;
        requestAnimationFrame(() => syncCaretFromActiveInput(el));
      }
    },
    true
  );

  document.addEventListener(
    'focusin',
    (e) => {
      if (!isPhoneLandscape90Active()) return;
      const target = e.target;
      if (!target || target.closest?.('#m3d-virtual-keyboard')) return;
      if (isEditableTextTarget(target)) {
        guardSingleInput(target);
        openVirtualKeyboardFor(target);
      }
    },
    true
  );

  window.addEventListener('resize', syncVirtualKeyboardMode);
  window.addEventListener('orientationchange', syncVirtualKeyboardMode);

  const htmlObserver = new MutationObserver(() => syncVirtualKeyboardMode());
  htmlObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && isVirtualKeyboardOpen()) {
        e.preventDefault();
        closeVirtualKeyboard({ commit: true, blurInput: true });
      }
    },
    true
  );

  _vkObserver = new MutationObserver((mutations) => {
    const active90 = isPhoneLandscape90Active();
    if (active90) {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (!node || node.nodeType !== 1) continue;
          if (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA') {
            guardSingleInput(node);
          } else if (typeof node.querySelectorAll === 'function') {
            node.querySelectorAll('input, textarea').forEach((el) => guardSingleInput(el));
          }
        }
      }
    }
    if (_activeInput && !_activeInput.isConnected) {
      closeVirtualKeyboard({ commit: false, blurInput: false });
    }
  });
  if (document.body) {
    _vkObserver.observe(document.body, { childList: true, subtree: true });
  }
}
