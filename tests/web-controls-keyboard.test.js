import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeHex6,
  rectToLogicalRect,
  computePopoverPosition,
} from '../editor/ui/webControls.js';
import {
  detectVirtualKeyboardMode,
  getNumericFieldSpec,
  parseValidNumericBuffer,
  normalizeHexBuffer,
  applyVirtualKeyAction,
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
