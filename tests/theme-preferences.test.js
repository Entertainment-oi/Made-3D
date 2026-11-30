import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_THEME_CONFIG,
  THEME_PRESETS,
  normalizeHexColor,
  normalizeThemeConfig,
  buildThemeCssVars,
  applyThemeToDocument,
} from '../editor/ui/themePreferences.js';

test('normalizeHexColor validates and normalizes 3/6 digit hex colors', () => {
  assert.equal(normalizeHexColor('#ABC'), '#aabbcc');
  assert.equal(normalizeHexColor('38bdf8'), '#38bdf8');
  assert.equal(normalizeHexColor('invalid', '#f59e0b'), '#f59e0b');
});

test('normalizeThemeConfig falls back cleanly on invalid inputs', () => {
  assert.deepEqual(normalizeThemeConfig(null), DEFAULT_THEME_CONFIG);
  assert.deepEqual(normalizeThemeConfig({ presetId: 'unknown' }), DEFAULT_THEME_CONFIG);
  assert.deepEqual(
    normalizeThemeConfig({ presetId: 'ocean', customHex: '#123456' }),
    { presetId: 'ocean', customHex: '#123456' }
  );
  assert.deepEqual(
    normalizeThemeConfig({ presetId: 'custom', customHex: '#4f46e5' }),
    { presetId: 'custom', customHex: '#4f46e5' }
  );
});

test('buildThemeCssVars produces preset variables for all built-in themes', () => {
  for (const preset of THEME_PRESETS) {
    const built = buildThemeCssVars({ presetId: preset.id });
    assert.equal(built.presetId, preset.id);
    assert.equal(built.accentHex, preset.accent);
    assert.equal(built.vars['--accent'], preset.accent);
    assert.equal(built.vars['--accent-strong'], preset.accentStrong);
    assert.equal(built.vars['--bg'], preset.bg);
    assert.ok(built.vars['--accent-soft'].startsWith('rgba('));
  }
});

test('buildThemeCssVars derives harmonious surface and accent tokens for custom hex color', () => {
  const built = buildThemeCssVars({ presetId: 'custom', customHex: '#22d3ee' });
  assert.equal(built.presetId, 'custom');
  assert.equal(built.accentHex, '#22d3ee');
  assert.equal(built.vars['--accent'], '#22d3ee');
  assert.match(built.vars['--accent-strong'], /^#[0-9a-f]{6}$/);
  assert.match(built.vars['--bg'], /^#[0-9a-f]{6}$/);
  assert.match(built.vars['--panel-solid'], /^#[0-9a-f]{6}$/);
  assert.equal(built.vars['--accent-soft'], 'rgba(34, 211, 238, 0.16)');
});

test('applyThemeToDocument writes CSS variables to documentElement.style', () => {
  const props = new Map();
  const fakeDoc = {
    documentElement: {
      dataset: {},
      style: {
        setProperty: (k, v) => props.set(k, v),
      },
    },
  };

  const res = applyThemeToDocument({ presetId: 'violet' }, fakeDoc);
  assert.equal(res.presetId, 'violet');
  assert.equal(fakeDoc.documentElement.dataset.themePreset, 'violet');
  assert.equal(props.get('--accent'), '#a78bfa');
  assert.equal(props.get('--accent-strong'), '#7c3aed');
});
