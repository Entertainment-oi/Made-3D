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

  assert.match(vkSrc, /'¿'/);
  assert.match(vkSrc, /'¡'/);
  assert.match(vkSrc, /stepCaret/);
  assert.match(cssSrc, /\.m3d-vk-preview\s*\{[\s\S]*max-height:\s*calc\(5 \* 1\.32em \+ 10px\)/);
  assert.match(cssSrc, /html\.is-mobile-landscape-90 \.m3d-vk-preview\s*\{[\s\S]*max-height:\s*calc\(5 \* 1\.28em \+ 8px\)/);
  assert.match(cssSrc, /\.m3d-vk-preview-val\s*\{[\s\S]*white-space:\s*pre-wrap;/);
});
