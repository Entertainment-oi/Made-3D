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
  serializeLayoutProfileJson,
  parseLayoutConfigJson,
  readLayoutConfig,
  writeLayoutConfig,
  resetLayoutConfig,
  readLayoutProfiles,
  setActiveLayoutProfile,
  createLayoutProfile,
  renameLayoutProfile,
  saveLayoutProfileConfig,
  deleteLayoutProfile,
  resetAllLayoutProfiles,
  importLayoutProfileJson,
  countLayoutCustomizations,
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

test('custom layout profiles support create, rename, activate, export/import, delete, and reset all per mode', () => {
  const storage = createMemoryStorage();

  // Separate stores per mode
  const hInit = readLayoutProfiles('horizontal', storage);
  const vInit = readLayoutProfiles('vertical', storage);
  assert.equal(hInit.profiles.length, 1);
  assert.equal(vInit.profiles.length, 1);
  assert.equal(hInit.profiles[0].name, 'Predeterminado');

  // Create & customize profile in horizontal
  const created = createLayoutProfile('horizontal', { name: 'Mi Estilo Pro', activate: true }, storage);
  assert.equal(created.store.profiles.length, 2);
  assert.equal(created.store.activeProfileId, created.profile.id);

  let editedCfg = setGizmoDockPosition(created.profile.config, 'top-right');
  editedCfg = updateLayoutItemStyle(editedCfg, 'btn-reset-camera', { hidden: true });
  saveLayoutProfileConfig('horizontal', created.profile.id, editedCfg, storage);

  // Syncs active horizontal layout config immediately
  assert.equal(readLayoutConfig('horizontal', storage).gizmoDockPosition, 'top-right');
  assert.equal(countLayoutCustomizations(editedCfg), 2);

  // Rename profile
  const renamed = renameLayoutProfile('horizontal', created.profile.id, 'Estilo Compacto', storage);
  assert.equal(renamed.profiles.find((p) => p.id === created.profile.id).name, 'Estilo Compacto');

  // Export profile JSON & import into vertical mode
  const exportedJson = serializeLayoutProfileJson(
    renamed.profiles.find((p) => p.id === created.profile.id)
  );
  const imported = importLayoutProfileJson('vertical', exportedJson, { activate: true }, storage);
  assert.equal(imported.ok, true);
  assert.equal(imported.profile.name, 'Estilo Compacto');
  assert.equal(imported.profile.config.mode, 'vertical');
  assert.equal(imported.profile.config.gizmoDockPosition, 'top-right');

  // Switch active back to default horizontal
  const switched = setActiveLayoutProfile('horizontal', hInit.profiles[0].id, storage);
  assert.equal(switched.activeProfileId, hInit.profiles[0].id);
  assert.equal(readLayoutConfig('horizontal', storage).gizmoDockPosition, 'bottom-center');

  // Delete profile; deleting last remaining profile restores Predeterminado
  let afterDel = deleteLayoutProfile('horizontal', created.profile.id, storage);
  assert.equal(afterDel.profiles.length, 1);
  afterDel = deleteLayoutProfile('horizontal', afterDel.profiles[0].id, storage);
  assert.equal(afterDel.profiles.length, 1);
  assert.equal(afterDel.profiles[0].name, 'Predeterminado');

  // Reset all in vertical wipes imported preset cleanly
  const vReset = resetAllLayoutProfiles('vertical', storage);
  assert.equal(vReset.profiles.length, 1);
  assert.equal(vReset.profiles[0].name, 'Predeterminado');
  assert.equal(readLayoutConfig('vertical', storage).gizmoDockPosition, 'bottom-center');
});
