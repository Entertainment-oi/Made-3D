import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeHex6,
  rectToLogicalRect,
  computePopoverPosition,
} from '../editor/ui/webControls.js';
import { getLogicalSafeAreaInsets } from '../made3d.module.js';
import { readFileSync } from 'node:fs';
import {
  detectVirtualKeyboardMode,
  getNumericFieldSpec,
  parseValidNumericBuffer,
  normalizeHexBuffer,
  applyVirtualKeyAction,
  resolveCaretIndexFromRects,
} from '../editor/ui/virtualKeyboard.js';
import {
  computeTextSuggestions,
  hasBuiltinWord,
} from '../editor/ui/virtualKeyboardSuggestions.js';
import {
  VK_LEARNED_WORDS_KEY,
  VK_LEGACY_RECENT_KEY,
  VK_BLOCKED_WORDS_KEY,
  normalizeLearnedWord,
  readLearnedWords,
  readBlockedWords,
  learnKeyboardWord,
  learnWordsFromText,
  removeLearnedWord,
  forgetKeyboardSuggestion,
  clearLearnedWords,
  clearBlockedWords,
} from '../editor/ui/virtualKeyboardDictionary.js';

test('rectToLogicalRect y computePopoverPosition adaptan rectángulos y popovers a 90°', () => {
  const phys = { left: 100, right: 132, top: 40, bottom: 200, width: 32, height: 160 };
  const logical = rectToLogicalRect(phys, { isRot90: true, innerWidth: 360 });
  assert.equal(logical.left, 40);
  assert.equal(logical.right, 200);
  assert.equal(logical.top, 228);
  assert.equal(logical.bottom, 260);
  assert.equal(logical.width, 160);
  assert.equal(logical.height, 32);

  const pos = computePopoverPosition({
    anchorLogicalRect: logical,
    panelW: 220,
    panelH: 200,
    viewportW: 780,
    viewportH: 360,
    margin: 8,
  });
  assert.ok(pos.left >= 8 && pos.left + pos.width <= 772);
  assert.ok(pos.top >= 8 && pos.top + 92 <= 352);
});

test('computePopoverPosition y getLogicalSafeAreaInsets respetan márgenes seguros en esquinas curvas', () => {
  assert.deepEqual(getLogicalSafeAreaInsets(null, null), {
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    barTop: 0,
    topbarH: 42,
  });

  const mockDoc = {
    documentElement: {},
    body: null,
  };
  const mockWin = {
    getComputedStyle: () => ({
      getPropertyValue: (name) => ({
        '--safe-top': '10px',
        '--safe-right': '18px',
        '--safe-bottom': '16px',
        '--safe-left': '18px',
        '--safe-bar-top': '4px',
        '--topbar-h': '36px',
      }[name] || ''),
    }),
  };
  const safe = getLogicalSafeAreaInsets(mockDoc, mockWin);
  assert.deepEqual(safe, {
    top: 10,
    right: 18,
    bottom: 16,
    left: 18,
    barTop: 4,
    topbarH: 36,
  });

  const edgePos = computePopoverPosition({
    anchorLogicalRect: { left: 2, right: 34, top: 4, bottom: 28, width: 32, height: 24 },
    panelW: 200,
    panelH: 180,
    viewportW: 780,
    viewportH: 360,
    margin: 8,
    insets: safe,
  });
  assert.ok(edgePos.left >= 26);
  assert.ok(edgePos.top >= 18);
  assert.ok(edgePos.left + edgePos.width <= 780 - 26);
  assert.ok(edgePos.maxHeight <= 360 - 18 - 24);
});

test('normalizeHex6 normaliza formatos cortos y rgb()', () => {
  assert.equal(normalizeHex6('#F0A'), '#ff00aa');
  assert.equal(normalizeHex6('rgb(16, 32, 255)'), '#1020ff');
  assert.equal(normalizeHex6('#4F86F7'), '#4f86f7');
});

test('detectVirtualKeyboardMode elige numérico, hexadecimal o texto según el campo', () => {
  assert.equal(detectVirtualKeyboardMode({ type: 'number', dataset: {} }), 'number');
  assert.equal(detectVirtualKeyboardMode({ type: 'text', inputMode: 'decimal', dataset: {} }), 'number');
  assert.equal(detectVirtualKeyboardMode({ id: 'paint-hex-input', type: 'text', dataset: {} }), 'hex');
  assert.equal(detectVirtualKeyboardMode({ type: 'text', dataset: { vkMode: 'hex' } }), 'hex');
  assert.equal(detectVirtualKeyboardMode({ type: 'search', dataset: {} }), 'text');
  assert.equal(detectVirtualKeyboardMode({ tagName: 'TEXTAREA', type: 'textarea', dataset: {} }), 'text');
});

test('applyVirtualKeyAction gestiona modo numérico con decimales, signo y pasos', () => {
  const spec = getNumericFieldSpec({ min: '', max: '', step: '0.1' });
  assert.equal(spec.allowNegative, true);
  assert.equal(spec.allowDecimal, true);

  let st = { mode: 'number', buffer: '0.00', selStart: 4, selEnd: 4, replaceAll: true };
  st = applyVirtualKeyAction(st, { type: 'char', value: '2' }, spec);
  st = applyVirtualKeyAction(st, { type: 'char', value: '.' }, spec);
  // Punto pendiente aún no es número final válido para sobrescribir input[type=number]
  assert.equal(st.buffer, '2.');
  assert.equal(parseValidNumericBuffer(st.buffer, spec).valid, false);

  st = applyVirtualKeyAction(st, { type: 'char', value: '5' }, spec);
  assert.equal(st.buffer, '2.5');
  assert.equal(parseValidNumericBuffer(st.buffer, spec).num, 2.5);

  st = applyVirtualKeyAction(st, { type: 'toggleSign' }, spec);
  assert.equal(st.buffer, '-2.5');

  st = applyVirtualKeyAction(st, { type: 'step', delta: 1 }, spec);
  assert.equal(st.buffer, '-2.4');

  const intSpec = getNumericFieldSpec({ min: '1', max: '4', step: '1' });
  assert.equal(intSpec.allowNegative, false);
  assert.equal(intSpec.allowDecimal, false);
  let intSt = { mode: 'number', buffer: '2', selStart: 1, selEnd: 1, replaceAll: false };
  intSt = applyVirtualKeyAction(intSt, { type: 'char', value: '.' }, intSpec);
  assert.equal(intSt.buffer, '2');
  intSt = applyVirtualKeyAction(intSt, { type: 'toggleSign' }, intSpec);
  assert.equal(intSt.buffer, '2');
});

test('applyVirtualKeyAction gestiona modo hexadecimal y teclado español de texto', () => {
  let hexSt = { mode: 'hex', buffer: '#EF4444', selStart: 7, selEnd: 7, replaceAll: true };
  hexSt = applyVirtualKeyAction(hexSt, { type: 'char', value: 'a' });
  hexSt = applyVirtualKeyAction(hexSt, { type: 'char', value: 'z' }); // inválido ignorado
  hexSt = applyVirtualKeyAction(hexSt, { type: 'char', value: '1' });
  assert.equal(hexSt.buffer, '#A1');
  assert.equal(normalizeHexBuffer('ff00cc'), '#FF00CC');

  let txtSt = { mode: 'text', buffer: '', selStart: 0, selEnd: 0, shift: true, capsLock: false, symbols: false, replaceAll: false };
  txtSt = applyVirtualKeyAction(txtSt, { type: 'char', value: 'h' });
  txtSt = applyVirtualKeyAction(txtSt, { type: 'char', value: 'o' });
  txtSt = applyVirtualKeyAction(txtSt, { type: 'char', value: 'l' });
  txtSt = applyVirtualKeyAction(txtSt, { type: 'char', value: 'a' });
  txtSt = applyVirtualKeyAction(txtSt, { type: 'char', value: 'ñ' });
  assert.equal(txtSt.buffer, 'Holañ');
  assert.equal(txtSt.shift, false);

  txtSt = applyVirtualKeyAction(txtSt, { type: 'backspace' });
  assert.equal(txtSt.buffer, 'Hola');
});

test('applyVirtualKeyAction permite mover el cursor sin borrar e insertar ¿/¡ en medio del texto', () => {
  let st = {
    mode: 'text',
    buffer: 'hola como estás?',
    selStart: 16,
    selEnd: 16,
    shift: false,
    capsLock: false,
    symbols: false,
    replaceAll: false,
  };
  st = applyVirtualKeyAction(st, { type: 'moveCaret', index: 0 });
  assert.equal(st.selStart, 0);
  assert.equal(st.buffer, 'hola como estás?');

  st = applyVirtualKeyAction(st, { type: 'toggleSymbols' });
  st = applyVirtualKeyAction(st, { type: 'char', value: '¿' });
  assert.equal(st.buffer, '¿hola como estás?');
  assert.equal(st.selStart, 1);

  st = applyVirtualKeyAction(st, { type: 'stepCaret', delta: 4 });
  assert.equal(st.selStart, 5);
  st = applyVirtualKeyAction(st, { type: 'char', value: ',' });
  assert.equal(st.buffer, '¿hola, como estás?');

  // También desactiva replaceAll al mover el cursor manualmente
  let ren = { mode: 'text', buffer: 'Cubo', selStart: 4, selEnd: 4, shift: false, capsLock: false, symbols: false, replaceAll: true };
  ren = applyVirtualKeyAction(ren, { type: 'stepCaret', delta: -1 });
  assert.equal(ren.replaceAll, false);
  ren = applyVirtualKeyAction(ren, { type: 'char', value: 'X' });
  assert.equal(ren.buffer, 'CubXo');
});

test('resolveCaretIndexFromRects ubica el cursor en múltiples líneas (hasta 5 líneas y líneas vacías)', () => {
  // 5 líneas simuladas: "ab\n\ncd\nef\ngh" (length = 12)
  const lineRects = [
    { start: 0, end: 2, left: 10, right: 34, top: 10, bottom: 26 },
    { start: 3, end: 3, left: 10, right: 10, top: 26, bottom: 42 }, // línea vacía
    { start: 4, end: 6, left: 10, right: 34, top: 42, bottom: 58 },
    { start: 7, end: 9, left: 10, right: 34, top: 58, bottom: 74 },
    { start: 10, end: 12, left: 10, right: 34, top: 74, bottom: 90 },
  ];
  const charRects = [
    { idx: 0, left: 10, right: 20, top: 10, bottom: 26 }, // 'a'
    { idx: 1, left: 20, right: 30, top: 10, bottom: 26 }, // 'b'
    { idx: 4, left: 10, right: 20, top: 42, bottom: 58 }, // 'c'
    { idx: 5, left: 20, right: 30, top: 42, bottom: 58 }, // 'd'
    { idx: 7, left: 10, right: 20, top: 58, bottom: 74 }, // 'e'
    { idx: 8, left: 20, right: 30, top: 58, bottom: 74 }, // 'f'
    { idx: 10, left: 10, right: 20, top: 74, bottom: 90 }, // 'g'
    { idx: 11, left: 20, right: 30, top: 74, bottom: 90 }, // 'h'
  ];

  // Toque antes de 'a'
  assert.equal(resolveCaretIndexFromRects(charRects, lineRects, { x: 8, y: 18 }, 12), 0);
  // Mitad derecha de 'a' -> entre 'a' y 'b' (índice 1)
  assert.equal(resolveCaretIndexFromRects(charRects, lineRects, { x: 18, y: 18 }, 12), 1);
  // Línea 2 vacía
  assert.equal(resolveCaretIndexFromRects(charRects, lineRects, { x: 25, y: 34 }, 12), 3);
  // Línea 4 mitad derecha de 'e' -> índice 8
  assert.equal(resolveCaretIndexFromRects(charRects, lineRects, { x: 17, y: 66 }, 12), 8);
  // Final de línea 5 después de 'h'
  assert.equal(resolveCaretIndexFromRects(charRects, lineRects, { x: 50, y: 82 }, 12), 12);
});

test('teclado virtual expone ¿/¡, flechas de cursor y vista previa de hasta 5 líneas', () => {
  const vkSrc = readFileSync(new URL('../editor/ui/virtualKeyboard.js', import.meta.url), 'utf8');
  const cssSrc = readFileSync(new URL('../styles/web-controls.css', import.meta.url), 'utf8');
  const projCss = readFileSync(new URL('../pages/projects.css', import.meta.url), 'utf8');
  const setCss = readFileSync(new URL('../pages/settings.css', import.meta.url), 'utf8');

  assert.match(vkSrc, /'¿'/);
  assert.match(vkSrc, /'¡'/);
  assert.match(vkSrc, /stepCaret/);
  assert.match(vkSrc, /startHoldDelete/);
  assert.match(vkSrc, /m3d-vk-key-pop/);
  assert.match(vkSrc, /m3d-vk-suggestions/);
  assert.match(cssSrc, /\.m3d-vk-preview\s*\{[\s\S]*max-height:\s*calc\(5 \* 1\.32em \+ 10px\)/);
  assert.match(cssSrc, /html\.is-mobile-landscape-90 \.m3d-vk-preview\s*\{[\s\S]*max-height:\s*calc\(5 \* 1\.28em \+ 8px\)/);
  assert.match(cssSrc, /\.m3d-vk-preview-val\s*\{[\s\S]*white-space:\s*pre-wrap;/);
  assert.match(cssSrc, /\.m3d-vk-suggestions\s*\{[\s\S]*repeat\(3,/);
  assert.match(projCss, /\.m3d-vk-key-pop\s*\{/);
  assert.match(setCss, /\.m3d-vk-key-pop\s*\{/);
});

test('sugerencias de texto ofrecen 3 ranuras, autocorrigen errores cercanos y respetan palabras desconocidas', () => {
  // 1) Inicio vacío: 3 sugerencias iniciales
  const startRes = computeTextSuggestions({ buffer: '', selStart: 0, shift: true });
  assert.equal(startRes.slots.length, 3);
  assert.ok(startRes.slots.every((s) => s && s.label.length > 0));
  assert.equal(startRes.autoCorrectCandidate, null);

  // 2) Prefijo parcial "hol": sugiere "hola" en centro y alternativas a los lados
  const prefixRes = computeTextSuggestions({ buffer: 'hol', selStart: 3 });
  assert.equal(prefixRes.slots.length, 3);
  assert.equal(prefixRes.slots[1]?.label, 'hola');

  // 3) Error cercano "hols" -> autocorrección a "hola" en centro y conserva "hols" en izquierda
  const typoRes = computeTextSuggestions({ buffer: 'hols', selStart: 4 });
  assert.equal(typoRes.autoCorrectCandidate?.to, 'hola');
  assert.equal(typoRes.slots[1]?.label, 'hola');
  assert.equal(typoRes.slots[1]?.kind, 'autocorrect');
  assert.equal(typoRes.slots[0]?.insertText, 'hols');

  // 4) Error cercano con mayúscula inicial "Proycto" -> "Proyecto"
  const projTypo = computeTextSuggestions({ buffer: 'Proycto', selStart: 7 });
  assert.equal(projTypo.autoCorrectCandidate?.to, 'Proyecto');

  // 5) Falta tilde exacta "camara" -> "cámara"
  const accentFix = computeTextSuggestions({ buffer: 'camara', selStart: 6 });
  assert.equal(accentFix.autoCorrectCandidate?.to, 'cámara');

  // 6) Palabra inventada / sin coincidencia "asdfqz" -> NO autocorregir, dejar tal cual
  const unknownRes = computeTextSuggestions({ buffer: 'asdfqz', selStart: 6 });
  assert.equal(unknownRes.autoCorrectCandidate, null);
  assert.equal(unknownRes.slots[1]?.insertText, 'asdfqz');
  assert.equal(unknownRes.slots[1]?.kind, 'keep');

  // 7) Si se suprime la autocorrección ("hols"), no vuelve a forzar reemplazo
  const suppressedRes = computeTextSuggestions({ buffer: 'hols', selStart: 4, suppressedWord: 'hols' });
  assert.equal(suppressedRes.autoCorrectCandidate, null);

  // 8) applySuggestion y trimTrailingSuggestionSpace en applyVirtualKeyAction
  let st = {
    mode: 'text',
    buffer: 'Mi proycto',
    selStart: 10,
    selEnd: 10,
    shift: false,
    capsLock: false,
    symbols: false,
    replaceAll: false,
  };
  st = applyVirtualKeyAction(st, {
    type: 'applySuggestion',
    insertText: 'proyecto',
    replaceStart: 3,
    replaceEnd: 10,
    appendSpace: true,
  });
  assert.equal(st.buffer, 'Mi proyecto ');
  assert.equal(st.justInsertedSuggestionSpace, true);
  st = applyVirtualKeyAction(st, { type: 'trimTrailingSuggestionSpace' });
  assert.equal(st.buffer, 'Mi proyecto');
});

test('diccionario personal aprende palabras, migra legacy, permite olvidar sugerencias y respeta bloqueos', () => {
  const map = new Map();
  const memStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };

  // Migración legacy
  memStorage.setItem(VK_LEGACY_RECENT_KEY, JSON.stringify(['kuro', 'nave3d']));
  const migrated = readLearnedWords(memStorage);
  assert.equal(migrated.length, 2);
  assert.ok(memStorage.getItem(VK_LEARNED_WORDS_KEY));

  // Normalización y validación
  assert.equal(normalizeLearnedWord('  ¡holiwis! '), 'holiwis');
  assert.equal(normalizeLearnedWord('1234'), '');
  assert.equal(normalizeLearnedWord('a b'), '');
  assert.equal(normalizeLearnedWord('Made3D'), 'Made3D');

  // Aprender e incrementar contador
  const r1 = learnKeyboardWord('holiwis', { storage: memStorage, dispatch: false });
  assert.equal(r1.ok, true);
  assert.equal(r1.entry.count, 1);
  const r2 = learnKeyboardWord('holiwis', { storage: memStorage, dispatch: false });
  assert.equal(r2.entry.count, 2);

  // Palabra alfanumérica personalizada
  const r3 = learnKeyboardWord('Made3D', { storage: memStorage, source: 'manual', dispatch: false });
  assert.equal(r3.ok, true);
  assert.equal(r3.entry.source, 'manual');

  // learnWordsFromText evita duplicar las ya aprendidas en sesión
  const skip = new Set(['holiwis']);
  const batch = learnWordsFromText('holiwis, superchibi!', { storage: memStorage, skipNorms: skip, dispatch: false });
  assert.equal(batch.length, 1);
  assert.equal(batch[0].word, 'superchibi');

  // computeTextSuggestions sugiere palabras aprendidas e incluso alfanuméricas como Made3D
  const learnedList = readLearnedWords(memStorage);
  const sugPrefix = computeTextSuggestions({ buffer: 'holiw', selStart: 5, learnedWords: learnedList });
  assert.equal(sugPrefix.slots[1]?.label, 'holiwis');

  const sugAlnum = computeTextSuggestions({ buffer: 'Made', selStart: 4, learnedWords: learnedList });
  assert.equal(sugAlnum.slots[1]?.label, 'Made3D');

  // Olvidar sugerencia aprendida + sugerencia integrada (p.ej. "Proyecto")
  assert.equal(hasBuiltinWord('Proyecto'), true);
  assert.equal(hasBuiltinWord('holiwis'), false);

  forgetKeyboardSuggestion('holiwis', { storage: memStorage, isBuiltin: false, dispatch: false });
  assert.equal(readLearnedWords(memStorage).some((e) => e.norm === 'holiwis'), false);

  forgetKeyboardSuggestion('Proyecto', { storage: memStorage, isBuiltin: true, dispatch: false });
  assert.ok(readBlockedWords(memStorage).includes('proyecto'));
  assert.ok(memStorage.getItem(VK_BLOCKED_WORDS_KEY));

  // Una sugerencia bloqueada deja de aparecer en sugerencias y no se desbloquea por escritura casual
  const blockedTry = learnKeyboardWord('Proyecto', { storage: memStorage, source: 'typed', dispatch: false });
  assert.equal(blockedTry.ok, false);
  assert.equal(blockedTry.reason, 'blocked');

  const sugAfterBlock = computeTextSuggestions({
    buffer: '',
    selStart: 0,
    learnedWords: readLearnedWords(memStorage),
    blockedWords: readBlockedWords(memStorage),
  });
  assert.ok(sugAfterBlock.slots.every((s) => !s || s.insertText.toLowerCase() !== 'proyecto'));

  // Agregar manualmente sí desbloquea, y borrar/restaurar limpian correctamente
  const unblockManual = learnKeyboardWord('Proyecto', { storage: memStorage, source: 'manual', forceUnblock: true, dispatch: false });
  assert.equal(unblockManual.ok, true);
  removeLearnedWord('Proyecto', { storage: memStorage, dispatch: false });
  clearLearnedWords({ storage: memStorage, dispatch: false });
  assert.equal(readLearnedWords(memStorage).length, 0);
  clearBlockedWords({ storage: memStorage, dispatch: false });
  assert.equal(readBlockedWords(memStorage).length, 0);
});

test('interfaz de ajustes y teclado virtual exponen papelera superior de sugerencias y apartado Teclado', () => {
  const vkSrc = readFileSync(new URL('../editor/ui/virtualKeyboard.js', import.meta.url), 'utf8');
  const settingsHtml = readFileSync(new URL('../settings.html', import.meta.url), 'utf8');
  const cssSrc = readFileSync(new URL('../styles/web-controls.css', import.meta.url), 'utf8');
  const projCss = readFileSync(new URL('../pages/projects.css', import.meta.url), 'utf8');
  const setCss = readFileSync(new URL('../pages/settings.css', import.meta.url), 'utf8');

  assert.match(vkSrc, /m3d-vk-trash-zone/);
  assert.match(vkSrc, /m3d-vk-drag-chip/);
  assert.match(vkSrc, /forgetKeyboardSuggestion/);
  assert.match(cssSrc, /\.m3d-vk-trash-zone\.is-hot\s*\{/);
  assert.match(projCss, /\.m3d-vk-trash-zone\.is-hot\s*\{/);
  assert.match(setCss, /\.m3d-vk-trash-zone\.is-hot\s*\{/);
  assert.match(setCss, /\.pref-vk-word-chip\s*\{/);

  assert.ok(settingsHtml.includes('id="btn-pref-sub-teclado"'));
  assert.ok(settingsHtml.includes('id="pref-pane-teclado"'));
  assert.ok(settingsHtml.includes('id="pref-vk-word-input"'));
  assert.ok(settingsHtml.includes('id="pref-vk-words-list"'));
  assert.ok(settingsHtml.includes('id="btn-pref-vk-add"'));
  assert.ok(settingsHtml.includes('id="btn-pref-vk-clear"'));
  assert.ok(settingsHtml.includes('id="btn-pref-vk-unblock"'));
});


