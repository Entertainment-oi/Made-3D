import { isCssLandscape90, isMobilePhoneDevice } from '../../made3d.module.js';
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
  ['á', 'é', 'í', 'ó', 'ú', 'ü', '?', '!', { type: 'backspace' }],
  [
    { type: 'symbols', label: 'ABC' },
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
        } else {
          next.buffer = `${next.buffer}.`;
        }
        next.selStart = next.buffer.length;
        next.selEnd = next.buffer.length;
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

function renderKeyboardPreview() {
  if (!_vkEl || !_activeSession) return;
  const { labelEl, modeBadgeEl, previewValEl, previewBox } = _vkEl;
  const modeNames = { number: 'NÚMERO', hex: 'HEX', text: 'TEXTO' };
  labelEl.textContent = getFieldLabel(_activeInput);
  modeBadgeEl.textContent = modeNames[_activeSession.mode] || 'TEXTO';

  const buf = _activeSession.buffer;
  const s0 = Math.max(0, Math.min(buf.length, _activeSession.selStart));
  const before = buf.slice(0, s0);
  const after = buf.slice(s0);

  previewValEl.innerHTML = '';
  const beforeNode = document.createTextNode(before);
  const caretSpan = document.createElement('span');
  caretSpan.className = 'm3d-vk-caret';
  const afterNode = document.createTextNode(after);
  previewValEl.append(beforeNode, caretSpan, afterNode);
  if (!buf) {
    previewBox.classList.add('is-empty');
  } else {
    previewBox.classList.remove('is-empty');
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

  const meta = document.createElement('div');
  meta.className = 'm3d-vk-meta';
  const labelEl = document.createElement('span');
  labelEl.className = 'm3d-vk-label';
  const modeBadgeEl = document.createElement('span');
  modeBadgeEl.className = 'm3d-vk-mode-badge';
  meta.append(modeBadgeEl, labelEl);

  const previewBox = document.createElement('div');
  previewBox.className = 'm3d-vk-preview';
  const previewValEl = document.createElement('span');
  previewValEl.className = 'm3d-vk-preview-val';
  previewBox.appendChild(previewValEl);

  const headActions = document.createElement('div');
  headActions.className = 'm3d-vk-head-actions';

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
  headActions.append(clearBtn, doneBtn, hideBtn);

  head.append(meta, previewBox, headActions);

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

export function openVirtualKeyboardFor(el) {
  if (!isPhoneLandscape90Active() || !isEditableTextTarget(el)) return;
  if (_activeInput === el && _vkEl && !_vkEl.root.hidden) {
    renderKeyboardPreview();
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
