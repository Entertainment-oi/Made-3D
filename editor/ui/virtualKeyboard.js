import {
  clientToViewportPoint,
  getVisibleViewportSize,
  isCssLandscape90,
  isMobilePhoneDevice,
} from '../../made3d.module.js';
import { ensurePortalLayer } from './webControls.js';
import {
  computeTextSuggestions,
  hasBuiltinWord,
  normalizeWordKey,
} from './virtualKeyboardSuggestions.js';
import {
  learnKeyboardWord,
  learnWordsFromText,
  forgetKeyboardSuggestion,
  readBlockedWords,
  readLearnedWords,
  syncKeyboardDictionaryAcrossTabs,
} from './virtualKeyboardDictionary.js';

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

let _holdDeleteState = null;
let _activeKeyPop = null;
let _sugDragState = null;

function rememberCommittedWord(word) {
  const clean = String(word || '').trim();
  if (!clean) return;
  const norm = normalizeWordKey(clean);
  if (!norm) return;
  if (_activeSession?.learnedInSession?.has(norm)) return;
  const res = learnKeyboardWord(clean, { source: 'typed' });
  if (res.ok && _activeSession?.learnedInSession) {
    _activeSession.learnedInSession.add(norm);
  }
}

function collectDocumentContextWords() {
  if (typeof document === 'undefined') return [];
  const words = new Set();
  try {
    document.querySelectorAll('.outliner-item-name, .project-card-title, [data-vk-context]').forEach((el) => {
      const txt = String(el.textContent || '').trim();
      for (const part of txt.split(/\s+/)) {
        const clean = part.replace(/[^a-zA-Z0-9áéíóúüÁÉÍÓÚÜñÑ_]/g, '');
        if (clean.length >= 3) words.add(clean);
      }
    });
  } catch (_) {}
  return Array.from(words).slice(0, 80);
}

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
    next.justInsertedSuggestionSpace = false;
    next.suppressedWord = '';
    return next;
  }

  if (action.type === 'moveCaret') {
    const pos = Math.max(0, Math.min(next.buffer.length, Math.round(Number(action.index) || 0)));
    next.selStart = pos;
    next.selEnd = pos;
    next.replaceAll = false;
    next.justInsertedSuggestionSpace = false;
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
    next.justInsertedSuggestionSpace = false;
    return next;
  }

  if (action.type === 'applySuggestion') {
    const text = String(action.insertText ?? '');
    const start = Math.max(0, Math.min(next.buffer.length, Number(action.replaceStart ?? next.selStart)));
    const end = Math.max(start, Math.min(next.buffer.length, Number(action.replaceEnd ?? next.selEnd)));
    const appendSpace = Boolean(action.appendSpace) && next.buffer[end] !== ' ';
    const inserted = appendSpace ? `${text} ` : text;
    next.buffer = next.buffer.slice(0, start) + inserted + next.buffer.slice(end);
    const caret = start + inserted.length;
    next.selStart = caret;
    next.selEnd = caret;
    next.replaceAll = false;
    next.shift = false;
    next.justInsertedSuggestionSpace = appendSpace;
    if (action.keepOriginal) {
      next.suppressedWord = text;
    } else {
      next.suppressedWord = '';
    }
    return next;
  }

  if (action.type === 'trimTrailingSuggestionSpace') {
    if (
      next.justInsertedSuggestionSpace &&
      next.selStart === next.selEnd &&
      next.selStart > 0 &&
      next.buffer[next.selStart - 1] === ' '
    ) {
      const pos = next.selStart;
      next.buffer = next.buffer.slice(0, pos - 1) + next.buffer.slice(pos);
      next.selStart = pos - 1;
      next.selEnd = pos - 1;
    }
    next.justInsertedSuggestionSpace = false;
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
    next.justInsertedSuggestionSpace = false;
    next.suppressedWord = '';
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
    next.justInsertedSuggestionSpace = false;
    if (ch !== ' ') {
      next.suppressedWord = '';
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
  renderSuggestionsBar();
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

function getActiveSuggestionsState() {
  if (!_activeSession || _activeSession.mode !== 'text') {
    return { slots: [null, null, null], autoCorrectCandidate: null, wordContext: null };
  }
  return computeTextSuggestions({
    buffer: _activeSession.buffer,
    selStart: _activeSession.selStart,
    shift: _activeSession.shift || _activeSession.capsLock,
    extraWords: _activeSession.contextWords || [],
    learnedWords: readLearnedWords(),
    blockedWords: readBlockedWords(),
    suppressedWord: _activeSession.suppressedWord || '',
  });
}

function isLogicalPointOverTrash(pt) {
  if (!_vkEl?.trashZone || _vkEl.trashZone.hidden || !pt) return false;
  const rect = rectToLogicalViewport(_vkEl.trashZone.getBoundingClientRect());
  if (rect.right <= rect.left || rect.bottom <= rect.top) return false;
  const pad = 14;
  return (
    pt.x >= rect.left - pad &&
    pt.x <= rect.right + pad &&
    pt.y >= rect.top - pad &&
    pt.y <= rect.bottom + pad
  );
}

function updateSuggestionDragVisual(state, pt) {
  if (!state || !state.active || !_vkEl?.root) return;
  state.curPt = pt;
  const over = isLogicalPointOverTrash(pt);
  state.overTrash = over;

  if (_vkEl.trashZone) {
    _vkEl.trashZone.classList.toggle('is-hot', over);
    const lbl = _vkEl.trashZone.querySelector('.m3d-vk-trash-label');
    if (lbl) {
      lbl.textContent = over ? '¡Suelta para eliminar!' : 'Arrastra aquí para olvidar';
    }
  }

  if (state.chipEl) {
    const dockRect = rectToLogicalViewport(_vkEl.root.getBoundingClientRect());
    const relX = pt.x - dockRect.left;
    const relY = pt.y - dockRect.top;
    state.chipEl.style.left = `${relX}px`;
    state.chipEl.style.top = `${relY}px`;
    state.chipEl.classList.toggle('is-over-trash', over);
  }
}

function clearSuggestionDragState() {
  const st = _sugDragState;
  _sugDragState = null;
  if (st?.timer) {
    clearTimeout(st.timer);
  }
  if (st?.btn) {
    st.btn.classList.remove('is-dragging-source');
    try {
      if (st.pointerId != null && st.btn.hasPointerCapture?.(st.pointerId)) {
        st.btn.releasePointerCapture(st.pointerId);
      }
    } catch (_) {}
  }
  if (st?.chipEl && st.chipEl.parentNode) {
    st.chipEl.remove();
  }
  if (_vkEl?.trashZone) {
    _vkEl.trashZone.hidden = true;
    _vkEl.trashZone.setAttribute('aria-hidden', 'true');
    _vkEl.trashZone.classList.remove('is-hot');
    const lbl = _vkEl.trashZone.querySelector('.m3d-vk-trash-label');
    if (lbl) lbl.textContent = 'Arrastra aquí para olvidar';
  }
}

function activateSuggestionDrag(state) {
  if (!state || _sugDragState !== state || state.cancelled || !_vkEl?.root) return;
  state.timer = null;
  state.active = true;
  state.btn.classList.add('is-dragging-source');

  if (_vkEl.trashZone) {
    _vkEl.trashZone.hidden = false;
    _vkEl.trashZone.setAttribute('aria-hidden', 'false');
    _vkEl.trashZone.classList.remove('is-hot');
  }

  const chip = document.createElement('div');
  chip.className = 'm3d-vk-drag-chip';
  chip.setAttribute('aria-hidden', 'true');
  chip.textContent = state.slot.insertText || state.slot.label;
  _vkEl.root.appendChild(chip);
  state.chipEl = chip;

  try {
    navigator.vibrate?.(12);
  } catch (_) {}

  updateSuggestionDragVisual(state, state.curPt);
}

function handleSuggestionPointerDown(e, btn, slot) {
  e.preventDefault();
  e.stopPropagation();

  if (slot.kind === 'keep') {
    handleSuggestionSelect(slot);
    return;
  }

  clearSuggestionDragState();
  const startPt = clientToViewportPoint(e);
  const state = {
    pointerId: e.pointerId,
    btn,
    slot,
    startPt,
    curPt: startPt,
    active: false,
    overTrash: false,
    cancelled: false,
    movedBeforeHold: false,
    chipEl: null,
    timer: null,
  };
  _sugDragState = state;
  try {
    btn.setPointerCapture?.(e.pointerId);
  } catch (_) {}

  state.timer = setTimeout(() => {
    activateSuggestionDrag(state);
  }, 300);
}

function handleSuggestionPointerMoveWindow(e) {
  const st = _sugDragState;
  if (!st || st.pointerId !== e.pointerId) return;
  const pt = clientToViewportPoint(e);
  if (!st.active) {
    if (Math.hypot(pt.x - st.startPt.x, pt.y - st.startPt.y) > 18) {
      st.movedBeforeHold = true;
      st.cancelled = true;
      clearSuggestionDragState();
    } else {
      st.curPt = pt;
    }
    return;
  }
  e.preventDefault();
  updateSuggestionDragVisual(st, pt);
}

function handleSuggestionPointerEndWindow(e) {
  const st = _sugDragState;
  if (!st || st.pointerId !== e.pointerId) return;
  const isCancel = e.type === 'pointercancel';
  if (st.active && !isCancel) {
    const pt = clientToViewportPoint(e);
    updateSuggestionDragVisual(st, pt);
    const shouldForget = st.overTrash || isLogicalPointOverTrash(pt);
    const wordToForget = st.slot?.insertText || '';
    clearSuggestionDragState();
    if (shouldForget && wordToForget) {
      forgetKeyboardSuggestion(wordToForget, {
        isBuiltin: hasBuiltinWord(wordToForget),
      });
      renderSuggestionsBar();
    }
    return;
  }

  const slot = st.slot;
  const shouldTap = !isCancel && !st.active && !st.movedBeforeHold && !st.cancelled;
  clearSuggestionDragState();
  if (shouldTap && slot) {
    handleSuggestionSelect(slot);
  }
}

function renderSuggestionsBar() {
  if (!_vkEl || !_vkEl.suggestionsBar) return;
  const bar = _vkEl.suggestionsBar;
  if (!_activeSession || _activeSession.mode !== 'text') {
    clearSuggestionDragState();
    bar.hidden = true;
    bar.innerHTML = '';
    return;
  }

  bar.hidden = false;
  const { slots } = getActiveSuggestionsState();
  bar.innerHTML = '';

  const slotNames = ['left', 'center', 'right'];
  for (let i = 0; i < 3; i++) {
    const slot = slots[i] || null;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.vkSlot = slotNames[i];
    btn.className = 'm3d-vk-sug-btn';
    if (i === 1) btn.classList.add('is-center');

    if (!slot) {
      btn.classList.add('is-empty');
      btn.disabled = true;
      btn.textContent = '';
    } else {
      btn.textContent = slot.label;
      btn.dataset.vkSugWord = slot.insertText;
      if (slot.kind === 'autocorrect') {
        btn.classList.add('is-autocorrect');
      } else if (slot.kind === 'completion' && i === 1) {
        btn.classList.add('is-primary');
      } else if (slot.kind === 'keep') {
        btn.classList.add('is-keep');
      }
      btn.addEventListener('pointerdown', (e) => handleSuggestionPointerDown(e, btn, slot));
    }
    bar.appendChild(btn);
  }
}

function handleSuggestionSelect(slot) {
  if (!_activeInput || !_activeSession || !slot) return;
  const isKeep = slot.kind === 'keep';
  const appendSpace = !isKeep;
  if (!isKeep) {
    rememberCommittedWord(slot.insertText);
  }
  const prevModeState = `${_activeSession.shift}-${_activeSession.capsLock}-${_activeSession.symbols}`;
  _activeSession = applyVirtualKeyAction(_activeSession, {
    type: 'applySuggestion',
    insertText: slot.insertText,
    replaceStart: slot.replaceStart,
    replaceEnd: slot.replaceEnd,
    appendSpace,
    keepOriginal: isKeep,
  });
  const nextModeState = `${_activeSession.shift}-${_activeSession.capsLock}-${_activeSession.symbols}`;
  syncInputFromSession({ commit: false });
  if (prevModeState !== nextModeState) {
    renderKeyboardKeys();
  }
}

function applyAutoCorrectAtBoundaryIfNeeded({ onCommit = false } = {}) {
  if (!_activeSession || _activeSession.mode !== 'text') return false;
  if (_activeSession.replaceAll || _activeSession.selStart !== _activeSession.selEnd) return false;
  const { autoCorrectCandidate, wordContext } = getActiveSuggestionsState();
  if (
    autoCorrectCandidate &&
    wordContext &&
    _activeSession.selStart === autoCorrectCandidate.replaceEnd
  ) {
    rememberCommittedWord(autoCorrectCandidate.to);
    _activeSession = applyVirtualKeyAction(_activeSession, {
      type: 'applySuggestion',
      insertText: autoCorrectCandidate.to,
      replaceStart: autoCorrectCandidate.replaceStart,
      replaceEnd: autoCorrectCandidate.replaceEnd,
      appendSpace: false,
      keepOriginal: false,
    });
    return true;
  }
  if (wordContext?.word && (!onCommit || _activeSession.buffer !== _activeSession.initialValue)) {
    rememberCommittedWord(wordContext.word);
  }
  return false;
}

function stopHoldDelete() {
  if (!_holdDeleteState) return;
  if (_holdDeleteState.timer) {
    clearTimeout(_holdDeleteState.timer);
  }
  _holdDeleteState = null;
}

function startHoldDelete() {
  stopHoldDelete();
  const state = { ticks: 0, timer: null, cancelled: false };
  _holdDeleteState = state;

  const scheduleNext = (delay) => {
    if (state.cancelled || _holdDeleteState !== state) return;
    state.timer = setTimeout(() => {
      if (state.cancelled || _holdDeleteState !== state) return;
      if (!_activeInput || !_activeSession) {
        stopHoldDelete();
        return;
      }
      if (_activeSession.selStart === 0 && _activeSession.selEnd === 0) {
        stopHoldDelete();
        return;
      }
      handleVirtualKeyPress({ type: 'backspace' });
      state.ticks += 1;
      const nextDelay = state.ticks < 5 ? 90 : state.ticks < 13 ? 55 : 34;
      scheduleNext(nextDelay);
    }, delay);
  };

  scheduleNext(380);
}

function clearKeyPopElement(btn) {
  if (!btn) return;
  btn.classList.remove('is-pressing');
  btn.querySelectorAll('.m3d-vk-key-pop').forEach((n) => n.remove());
}

function dismissActiveKeyPop({ immediate = false } = {}) {
  const cur = _activeKeyPop;
  if (!cur) return;
  if (cur.timer) {
    clearTimeout(cur.timer);
    cur.timer = null;
  }
  const removeNow = () => {
    if (cur.btn) clearKeyPopElement(cur.btn);
    if (_activeKeyPop === cur) _activeKeyPop = null;
  };
  if (immediate) {
    removeNow();
    return;
  }
  const elapsed = Date.now() - cur.startedAt;
  const remain = Math.max(0, 105 - elapsed);
  if (remain === 0) {
    removeNow();
  } else {
    cur.timer = setTimeout(removeNow, remain);
  }
}

function mountKeyPopBubble(btn, label, edgeClass = '') {
  if (!btn) return;
  clearKeyPopElement(btn);
  btn.classList.add('is-pressing');
  const pop = document.createElement('span');
  pop.className = `m3d-vk-key-pop ${edgeClass}`.trim();
  pop.setAttribute('aria-hidden', 'true');
  pop.textContent = label;
  btn.appendChild(pop);
}

function showKeyPop(btn, keyId, label, edgeClass = '') {
  if (_activeKeyPop && _activeKeyPop.btn !== btn) {
    dismissActiveKeyPop({ immediate: true });
  } else if (_activeKeyPop?.timer) {
    clearTimeout(_activeKeyPop.timer);
  }
  const popState = {
    keyId,
    label,
    edgeClass,
    btn,
    startedAt: Date.now(),
    released: false,
    timer: null,
  };
  _activeKeyPop = popState;
  mountKeyPopBubble(btn, label, edgeClass);
}

function releaseKeyPop(keyId) {
  if (!_activeKeyPop || (keyId && _activeKeyPop.keyId !== keyId)) return;
  _activeKeyPop.released = true;
  dismissActiveKeyPop({ immediate: false });
}

function createKeyButton({
  label,
  extraClass = '',
  action,
  ariaLabel = '',
  popPreview = false,
  keyId = '',
  edgeClass = '',
}) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `m3d-vk-key ${extraClass}`.trim();
  btn.textContent = label;
  if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);
  if (keyId) btn.dataset.vkKeyId = keyId;

  const isBackspace = action?.type === 'backspace';

  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (popPreview) {
      showKeyPop(btn, keyId || label, label, edgeClass);
    }
    try { btn.setPointerCapture?.(e.pointerId); } catch (_) {}
    handleVirtualKeyPress(action);
    if (isBackspace) {
      startHoldDelete();
    }
  });

  const handleRelease = (e) => {
    if (isBackspace) stopHoldDelete();
    if (popPreview) releaseKeyPop(keyId || label);
    try {
      if (e?.pointerId != null && btn.hasPointerCapture?.(e.pointerId)) {
        btn.releasePointerCapture(e.pointerId);
      }
    } catch (_) {}
  };

  btn.addEventListener('pointerup', handleRelease);
  btn.addEventListener('pointercancel', handleRelease);
  btn.addEventListener('lostpointercapture', () => {
    if (isBackspace) stopHoldDelete();
    if (popPreview) releaseKeyPop(keyId || label);
  });

  return btn;
}

const AUTO_CORRECT_BOUNDARY_CHARS = new Set([' ', '.', ',', '?', '!']);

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
    renderSuggestionsBar();
    return;
  }

  if (action.type === 'close' || action.type === 'done') {
    if (action.type === 'done' && _activeSession.mode === 'text') {
      _activeSession = applyVirtualKeyAction(_activeSession, { type: 'trimTrailingSuggestionSpace' });
      applyAutoCorrectAtBoundaryIfNeeded({ onCommit: true });
      syncInputFromSession({ commit: false });
    }
    closeVirtualKeyboard({ commit: true, blurInput: true });
    return;
  }

  if (action.type === 'enter') {
    if (_activeInput.tagName === 'TEXTAREA') {
      applyAutoCorrectAtBoundaryIfNeeded({ onCommit: false });
      _activeSession = applyVirtualKeyAction(
        _activeSession,
        { type: 'char', value: '\n' },
        { maxLength: _activeInput.maxLength }
      );
      syncInputFromSession({ commit: false });
      return;
    }
    if (_activeSession.mode === 'text') {
      _activeSession = applyVirtualKeyAction(_activeSession, { type: 'trimTrailingSuggestionSpace' });
      applyAutoCorrectAtBoundaryIfNeeded({ onCommit: true });
      if (_activeSession.buffer && _activeSession.buffer !== _activeSession.initialValue) {
        learnWordsFromText(_activeSession.buffer, { skipNorms: _activeSession.learnedInSession });
      }
    }
    syncInputFromSession({ commit: true });
    const target = _activeInput;
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    closeVirtualKeyboard({ commit: false, blurInput: true });
    return;
  }

  if (
    action.type === 'char' &&
    _activeSession.mode === 'text' &&
    AUTO_CORRECT_BOUNDARY_CHARS.has(String(action.value ?? ''))
  ) {
    applyAutoCorrectAtBoundaryIfNeeded({ onCommit: false });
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
        { label: '7', action: { type: 'char', value: '7' }, popPreview: true, keyId: 'num:7' },
        { label: '8', action: { type: 'char', value: '8' }, popPreview: true, keyId: 'num:8' },
        { label: '9', action: { type: 'char', value: '9' }, popPreview: true, keyId: 'num:9' },
        { label: '⌫', extraClass: 'is-fn', action: { type: 'backspace' }, ariaLabel: 'Borrar' },
      ],
      [
        { label: '4', action: { type: 'char', value: '4' }, popPreview: true, keyId: 'num:4' },
        { label: '5', action: { type: 'char', value: '5' }, popPreview: true, keyId: 'num:5' },
        { label: '6', action: { type: 'char', value: '6' }, popPreview: true, keyId: 'num:6' },
        { label: 'C', extraClass: 'is-fn', action: { type: 'clear' }, ariaLabel: 'Limpiar' },
      ],
      [
        { label: '1', action: { type: 'char', value: '1' }, popPreview: true, keyId: 'num:1' },
        { label: '2', action: { type: 'char', value: '2' }, popPreview: true, keyId: 'num:2' },
        { label: '3', action: { type: 'char', value: '3' }, popPreview: true, keyId: 'num:3' },
        spec.allowNegative
          ? { label: '− / +', extraClass: 'is-fn', action: { type: 'toggleSign' }, ariaLabel: 'Cambiar signo' }
          : { label: `−${stepStr}`, extraClass: 'is-fn', action: { type: 'step', delta: -1 } },
      ],
      [
        { label: '0', action: { type: 'char', value: '0' }, popPreview: true, keyId: 'num:0' },
        spec.allowDecimal
          ? { label: '.', action: { type: 'char', value: '.' }, popPreview: true, keyId: 'num:.' }
          : { label: `−${stepStr}`, extraClass: 'is-fn', action: { type: 'step', delta: -1 } },
        { label: `+${stepStr}`, extraClass: 'is-fn', action: { type: 'step', delta: 1 } },
        { label: '✓ Listo', extraClass: 'is-accent', action: { type: 'done' } },
      ],
    ];
    for (const row of rows) {
      const rowEl = document.createElement('div');
      rowEl.className = 'm3d-vk-row is-num';
      row.forEach((item, idx) => {
        const edgeClass = idx === 0 ? 'is-edge-left' : idx === row.length - 1 ? 'is-edge-right' : '';
        rowEl.appendChild(createKeyButton({ ...item, edgeClass }));
      });
      keysWrap.appendChild(rowEl);
    }
    return;
  }

  if (_activeSession.mode === 'hex') {
    for (const row of HEX_ROWS) {
      const rowEl = document.createElement('div');
      rowEl.className = 'm3d-vk-row is-hex';
      row.forEach((item, idx) => {
        const edgeClass = idx === 0 ? 'is-edge-left' : idx === row.length - 1 ? 'is-edge-right' : '';
        if (typeof item === 'string') {
          rowEl.appendChild(createKeyButton({
            label: item,
            action: { type: 'char', value: item },
            popPreview: true,
            keyId: `hex:${item}`,
            edgeClass,
          }));
        } else if (item.type === 'backspace') {
          rowEl.appendChild(createKeyButton({ label: '⌫', extraClass: 'is-fn', action: { type: 'backspace' }, ariaLabel: 'Borrar' }));
        } else if (item.type === 'clear') {
          rowEl.appendChild(createKeyButton({ label: item.label, extraClass: 'is-fn', action: { type: 'clear' } }));
        } else if (item.type === 'done') {
          rowEl.appendChild(createKeyButton({ label: '✓ Listo', extraClass: 'is-accent', action: { type: 'done' } }));
        } else if (item.type === 'close') {
          rowEl.appendChild(createKeyButton({ label: 'Cerrar', extraClass: 'is-fn', action: { type: 'close' } }));
        }
      });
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
    row.forEach((item, idx) => {
      const edgeClass = idx === 0 ? 'is-edge-left' : idx === row.length - 1 ? 'is-edge-right' : '';
      if (typeof item === 'string') {
        const display = !_activeSession.symbols && (_activeSession.shift || _activeSession.capsLock)
          ? item.toUpperCase()
          : item;
        rowEl.appendChild(createKeyButton({
          label: display,
          action: { type: 'char', value: item },
          popPreview: true,
          keyId: `char:${item}`,
          edgeClass,
        }));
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
    });
    keysWrap.appendChild(rowEl);
  }

  // Re-adjuntar la burbuja de tecla activa si un cambio de Shift reconstruyó las teclas durante la pulsación
  if (_activeKeyPop && _activeKeyPop.keyId && !_activeKeyPop.released) {
    const escaped = typeof CSS !== 'undefined' && CSS.escape
      ? CSS.escape(_activeKeyPop.keyId)
      : _activeKeyPop.keyId;
    const matchBtn = keysWrap.querySelector(`[data-vk-key-id="${escaped}"]`);
    if (matchBtn) {
      _activeKeyPop.btn = matchBtn;
      mountKeyPopBubble(matchBtn, _activeKeyPop.label, _activeKeyPop.edgeClass);
    }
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

  const trashZone = document.createElement('div');
  trashZone.id = 'm3d-vk-trash-zone';
  trashZone.className = 'm3d-vk-trash-zone';
  trashZone.setAttribute('aria-hidden', 'true');
  trashZone.hidden = true;
  trashZone.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
      <polyline points="3 6 5 6 21 6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <line x1="10" y1="11" x2="10" y2="17" />
      <line x1="14" y1="11" x2="14" y2="17" />
    </svg>
    <span class="m3d-vk-trash-label">Arrastra aquí para olvidar</span>
  `;

  const suggestionsBar = document.createElement('div');
  suggestionsBar.className = 'm3d-vk-suggestions';
  suggestionsBar.setAttribute('role', 'listbox');
  suggestionsBar.setAttribute('aria-label', 'Sugerencias de texto');
  suggestionsBar.hidden = true;

  const keysWrap = document.createElement('div');
  keysWrap.className = 'm3d-vk-keys';

  root.append(head, trashZone, suggestionsBar, keysWrap);
  portal.appendChild(root);

  _vkEl = { root, labelEl, modeBadgeEl, previewBox, previewValEl, trashZone, suggestionsBar, keysWrap };
  return _vkEl;
}

export function closeVirtualKeyboard({ commit = true, blurInput = false } = {}) {
  stopHoldDelete();
  clearSuggestionDragState();
  dismissActiveKeyPop({ immediate: true });
  const target = _activeInput;
  const session = _activeSession;
  if (!target || !session) {
    if (_vkEl) _vkEl.root.hidden = true;
    return;
  }

  if (commit) {
    if (session.mode === 'text' && session.buffer && session.buffer !== session.initialValue) {
      learnWordsFromText(session.buffer, { skipNorms: session.learnedInSession });
    }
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
      renderSuggestionsBar();
    }
  } catch (_) {}
}

export function openVirtualKeyboardFor(el) {
  if (!isPhoneLandscape90Active() || !isEditableTextTarget(el)) return;
  if (_activeInput === el && _vkEl && !_vkEl.root.hidden) {
    renderKeyboardPreview();
    renderSuggestionsBar();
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
    suppressedWord: '',
    justInsertedSuggestionSpace: false,
    learnedInSession: new Set(),
    contextWords: mode === 'text' ? collectDocumentContextWords() : [],
  };

  const vk = ensureVirtualKeyboardDom();
  if (!vk) return;
  vk.root.hidden = false;
  document.documentElement.classList.add('has-m3d-vk-open');

  renderKeyboardPreview();
  renderSuggestionsBar();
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

  window.addEventListener('pointermove', handleSuggestionPointerMoveWindow, true);
  window.addEventListener('pointerup', handleSuggestionPointerEndWindow, true);
  window.addEventListener('pointercancel', handleSuggestionPointerEndWindow, true);
  window.addEventListener('pointerup', stopHoldDelete, true);
  window.addEventListener('pointercancel', stopHoldDelete, true);
  window.addEventListener('blur', () => {
    stopHoldDelete();
    clearSuggestionDragState();
    dismissActiveKeyPop({ immediate: true });
  });
  syncKeyboardDictionaryAcrossTabs(() => {
    if (isVirtualKeyboardOpen()) {
      renderSuggestionsBar();
    }
  });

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
