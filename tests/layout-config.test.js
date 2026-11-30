import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LAYOUT_CONTAINERS,
  LAYOUT_DOCK_POSITIONS,
  ALL_LAYOUT_ITEM_IDS,
  createDefaultLayoutConfig,
  normalizeLayoutConfig,
  moveLayoutItem,
  setGizmoDockPosition,
  updateLayoutItemStyle,
  resetLayoutItem,
  serializeLayoutConfigJson,
  parseLayoutConfigJson,
  readLayoutConfig,
  writeLayoutConfig,
  resetLayoutConfig,
  isDefaultLayoutStructure,
} from '../editor/ui/layoutConfig.js';
import {
  readEditorLayoutMode,
  writeEditorLayoutMode,
} from '../editor/ui/themePreferences.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

test('createDefaultLayoutConfig assigns all 16 Pose controls without duplicates', () => {
  const cfg = createDefaultLayoutConfig('horizontal');
  assert.equal(cfg.mode, 'horizontal');
  assert.equal(cfg.gizmoDockPosition, 'bottom-center');

  const flattened = LAYOUT_CONTAINERS.flatMap((cid) => cfg.containers[cid]);
  assert.equal(flattened.length, ALL_LAYOUT_ITEM_IDS.length);
  assert.equal(new Set(flattened).size, ALL_LAYOUT_ITEM_IDS.length);
  assert.equal(isDefaultLayoutStructure(cfg), true);
});

test('moveLayoutItem moves buttons across bottom-dock and topbar cleanly', () => {
  let cfg = createDefaultLayoutConfig('horizontal');

  // Move Rotate from bottom-dock up to topbar-right at index 1
  cfg = moveLayoutItem(cfg, 'dock-mode-rotate', 'topbar-right', 1);
  assert.ok(!cfg.containers['bottom-dock'].includes('dock-mode-rotate'));
  assert.equal(cfg.containers['topbar-right'][1], 'dock-mode-rotate');

  // Move Settings from topbar-right down into bottom-dock
  cfg = moveLayoutItem(cfg, 'btn-nav-settings', 'bottom-dock', 0);
  assert.equal(cfg.containers['bottom-dock'][0], 'btn-nav-settings');
  assert.ok(!cfg.containers['topbar-right'].includes('btn-nav-settings'));
  assert.equal(isDefaultLayoutStructure(cfg), false);

  // Reordering within the same container accounts for previous index
  cfg = moveLayoutItem(cfg, 'btn-nav-settings', 'bottom-dock', 3);
  assert.equal(cfg.containers['bottom-dock'][2], 'btn-nav-settings');
});

test('setGizmoDockPosition supports all 8 viewport anchor positions', () => {
  let cfg = createDefaultLayoutConfig('horizontal');
  for (const pos of LAYOUT_DOCK_POSITIONS) {
    cfg = setGizmoDockPosition(cfg, pos);
    assert.equal(cfg.gizmoDockPosition, pos);
  }
  cfg = setGizmoDockPosition(cfg, 'invalid-corner');
  assert.equal(cfg.gizmoDockPosition, 'bottom-right');
});

test('updateLayoutItemStyle and resetLayoutItem clamp and restore individual button state', () => {
  let cfg = createDefaultLayoutConfig('horizontal');
  cfg = moveLayoutItem(cfg, 'btn-undo', 'topbar-left', 0);
  cfg = updateLayoutItemStyle(cfg, 'btn-undo', {
    scale: 2.5,
    opacity: 0.1,
    labelMode: 'show',
    hidden: true,
  });

  assert.equal(cfg.items['btn-undo'].scale, 1.55);
  assert.equal(cfg.items['btn-undo'].opacity, 0.25);
  assert.equal(cfg.items['btn-undo'].labelMode, 'show');
  assert.equal(cfg.items['btn-undo'].hidden, true);
  assert.equal(cfg.containers['topbar-left'][0], 'btn-undo');

  cfg = resetLayoutItem(cfg, 'btn-undo');
  assert.equal(cfg.items['btn-undo'].scale, 1);
  assert.equal(cfg.items['btn-undo'].opacity, 1);
  assert.equal(cfg.items['btn-undo'].labelMode, 'auto');
  assert.equal(cfg.items['btn-undo'].hidden, false);
  assert.equal(cfg.containers['undo-redo-bar'][0], 'btn-undo');
});

test('JSON export/import round-trips configuration and rejects invalid payloads', () => {
  let cfg = createDefaultLayoutConfig('horizontal');
  cfg = setGizmoDockPosition(cfg, 'right');
  cfg = moveLayoutItem(cfg, 'dock-mode-scale', 'topbar-left', 2);
  cfg = updateLayoutItemStyle(cfg, 'dock-mode-scale', { scale: 1.25, labelMode: 'hide' });

  const json = serializeLayoutConfigJson(cfg);
  const parsed = parseLayoutConfigJson(json, 'horizontal');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.config.gizmoDockPosition, 'right');
  assert.equal(parsed.config.containers['topbar-left'][2], 'dock-mode-scale');
  assert.equal(parsed.config.items['dock-mode-scale'].scale, 1.25);
  assert.equal(parsed.config.items['dock-mode-scale'].labelMode, 'hide');

  const badJson = parseLayoutConfigJson('{invalid', 'horizontal');
  assert.equal(badJson.ok, false);
  const unrelatedObj = parseLayoutConfigJson('{"foo": 123}', 'horizontal');
  assert.equal(unrelatedObj.ok, false);
});

test('readLayoutConfig, writeLayoutConfig, and resetLayoutConfig persist via storage', () => {
  const storage = createMemoryStorage();
  let cfg = readLayoutConfig('horizontal', storage);
  cfg = setGizmoDockPosition(cfg, 'top-left');
  writeLayoutConfig(cfg, storage);

  const reloaded = readLayoutConfig('horizontal', storage);
  assert.equal(reloaded.gizmoDockPosition, 'top-left');

  const reset = resetLayoutConfig('horizontal', storage);
  assert.equal(reset.gizmoDockPosition, 'bottom-center');
  assert.equal(isDefaultLayoutStructure(readLayoutConfig('horizontal', storage)), true);
});

test('normalizeLayoutConfig deduplicates and restores missing controls', () => {
  const partial = {
    mode: 'horizontal',
    gizmoDockPosition: 'left',
    containers: {
      'topbar-left': ['btn-undo', 'btn-undo', 'unknown-id'],
    },
  };
  const normalized = normalizeLayoutConfig(partial, 'horizontal');
  const allIds = LAYOUT_CONTAINERS.flatMap((c) => normalized.containers[c]);
  assert.equal(allIds.length, ALL_LAYOUT_ITEM_IDS.length);
  assert.equal(new Set(allIds).size, ALL_LAYOUT_ITEM_IDS.length);
  assert.equal(normalized.containers['topbar-left'][0], 'btn-undo');
});

test('laptops use horizontal layout mode while phones can switch horizontal/vertical', () => {
  const storage = createMemoryStorage();
  assert.equal(readEditorLayoutMode(false, storage), 'horizontal');
  assert.equal(writeEditorLayoutMode('vertical', false, storage), 'horizontal');
  assert.equal(readEditorLayoutMode(false, storage), 'horizontal');

  assert.equal(writeEditorLayoutMode('vertical', true, storage), 'vertical');
  assert.equal(readEditorLayoutMode(true, storage), 'vertical');
  assert.equal(writeEditorLayoutMode('horizontal', true, storage), 'horizontal');
  assert.equal(readEditorLayoutMode(true, storage), 'horizontal');
});
