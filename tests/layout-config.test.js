import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LAYOUT_CONTAINERS,
  LAYOUT_DOCK_POSITIONS,
  DEFAULT_LAYOUT_CONTAINERS,
  ALL_LAYOUT_ITEM_IDS,
  createDefaultLayoutConfig,
  normalizeLayoutConfig,
  moveLayoutItem,
  setGizmoDockPosition,
  updateLayoutItemStyle,
  updateLayoutContainerStyle,
  resetLayoutItem,
  resetLayoutContainer,
  shiftLayoutItemInContainer,
  isLayoutContainerVertical,
  createLayoutHistory,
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
  applyLayoutConfigToDom,
  APP_WORKSPACES,
  MODE_LAYOUT_BAR_META,
  ALL_MODE_BAR_IDS,
  MODE_LAYOUT_ITEM_META,
  ALL_MODE_ITEM_IDS,
  getModeBarsForWorkspace,
  getModeItemsForWorkspace,
  findModeItemIndex,
  updateModeBarConfig,
  resetModeBar,
  flipModeBarsSide,
  moveModeItemToIndex,
  shiftModeItem,
  updateModeItemStyle,
  resetModeItem,
  resetWorkspaceModeLayout,
  countModeCustomizations,
  isBarCollapsible,
} from '../editor/ui/layoutConfig.js';
import {
  readEditorLayoutMode,
  writeEditorLayoutMode,
} from '../editor/ui/themePreferences.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

test('createDefaultLayoutConfig assigns all 17 Pose controls without duplicates', () => {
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

function createFakeEl(id = '') {
  const classes = new Set();
  const el = {
    id,
    dataset: {},
    hidden: false,
    children: [],
    parentElement: null,
    style: {
      vars: {},
      setProperty(k, v) {
        this.vars[k] = v;
      },
    },
    classList: {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => {
        const next = force === undefined ? !classes.has(c) : Boolean(force);
        if (next) classes.add(c);
        else classes.delete(c);
        return next;
      },
      contains: (c) => classes.has(c),
    },
    appendChild(child) {
      if (child.parentElement && child.parentElement !== el) {
        const idx = child.parentElement.children.indexOf(child);
        if (idx >= 0) child.parentElement.children.splice(idx, 1);
      } else if (child.parentElement === el) {
        const idx = el.children.indexOf(child);
        if (idx >= 0) el.children.splice(idx, 1);
      }
      child.parentElement = el;
      el.children.push(child);
      return child;
    },
    insertBefore(newNode, refNode) {
      if (newNode.parentElement) {
        const idx = newNode.parentElement.children.indexOf(newNode);
        if (idx >= 0) newNode.parentElement.children.splice(idx, 1);
      }
      newNode.parentElement = el;
      const refIdx = refNode ? el.children.indexOf(refNode) : -1;
      if (refIdx >= 0) el.children.splice(refIdx, 0, newNode);
      else el.children.push(newNode);
      return newNode;
    },
    querySelectorAll() {
      return [];
    },
  };
  return el;
}

function createFakeLayoutDom({ mobileLandscape90 = false } = {}) {
  const htmlEl = createFakeEl('html');
  if (mobileLandscape90) htmlEl.classList.add('is-mobile-landscape-90');

  const viewportWrap = createFakeEl('viewport-wrap');
  const topbarLeft = createFakeEl('topbar-left');
  const topbarRight = createFakeEl('topbar-right');
  const bottomDock = createFakeEl('bottom-dock');
  const undoRedoBar = createFakeEl('undo-redo-bar');
  const dockUndoSep = createFakeEl('dock-undo-sep');

  bottomDock.appendChild(dockUndoSep);
  viewportWrap.appendChild(undoRedoBar);
  viewportWrap.appendChild(bottomDock);

  const byId = new Map([
    ['topbar-left', topbarLeft],
    ['topbar-right', topbarRight],
    ['bottom-dock', bottomDock],
    ['undo-redo-bar', undoRedoBar],
    ['dock-undo-sep', dockUndoSep],
  ]);

  for (const itemId of ALL_LAYOUT_ITEM_IDS) {
    const itemEl = createFakeEl(itemId);
    itemEl.dataset.layoutId = itemId;
    byId.set(itemId, itemEl);
  }

  const doc = {
    documentElement: htmlEl,
    getElementById: (id) => byId.get(id) || null,
    querySelector: (selector) => {
      const m = selector.match(/^\[data-layout-id="([^"]+)"\]$/);
      if (m) return byId.get(m[1]) || null;
      if (selector === '.topbar-left') return topbarLeft;
      if (selector === '.topbar-right') return topbarRight;
      return null;
    },
  };

  return { doc, viewportWrap, topbarLeft, topbarRight, bottomDock, undoRedoBar, dockUndoSep, byId };
}

test('applyLayoutConfigToDom keeps empty undo-redo-bar visible in layout editor and hides it when empty outside layout editor', () => {
  let cfg = createDefaultLayoutConfig('horizontal');
  cfg = moveLayoutItem(cfg, 'btn-undo', 'topbar-right', 0);
  cfg = moveLayoutItem(cfg, 'btn-redo', 'topbar-right', 1);

  const domInEditor = createFakeLayoutDom();
  applyLayoutConfigToDom(cfg, domInEditor.doc, { isLayoutEditor: true });
  assert.equal(domInEditor.undoRedoBar.classList.contains('is-empty'), false);

  const domLive = createFakeLayoutDom();
  applyLayoutConfigToDom(cfg, domLive.doc, { isLayoutEditor: false });
  assert.equal(domLive.undoRedoBar.classList.contains('is-empty'), true);
});

test('applyLayoutConfigToDom automatically joins undo-redo-bar into bottom-dock in horizontal mode and keeps it separate in vertical mode', () => {
  // Desktop / native horizontal mode (no is-mobile-landscape-90) joins undo-redo-bar into bottom-dock
  const horizDefault = createDefaultLayoutConfig('horizontal');
  const domDesktopHoriz = createFakeLayoutDom({ mobileLandscape90: false });
  applyLayoutConfigToDom(horizDefault, domDesktopHoriz.doc, { isLayoutEditor: false });
  assert.equal(domDesktopHoriz.undoRedoBar.parentElement, domDesktopHoriz.bottomDock);
  assert.equal(domDesktopHoriz.dockUndoSep.hidden, false);
  assert.equal(domDesktopHoriz.undoRedoBar.classList.contains('is-empty'), false);

  // Customized horizontal dock position still keeps undo-redo-bar joined in bottom-dock
  const horizCustomPos = setGizmoDockPosition(horizDefault, 'top-center');
  const domCustomPos = createFakeLayoutDom({ mobileLandscape90: false });
  applyLayoutConfigToDom(horizCustomPos, domCustomPos.doc, { isLayoutEditor: false });
  assert.equal(domCustomPos.undoRedoBar.parentElement, domCustomPos.bottomDock);
  assert.equal(domCustomPos.dockUndoSep.hidden, false);
  assert.equal(domCustomPos.undoRedoBar.classList.contains('is-empty'), false);

  // Mobile 90° rotated horizontal mode also joins undo-redo-bar into bottom-dock
  const domMobile90 = createFakeLayoutDom({ mobileLandscape90: true });
  applyLayoutConfigToDom(horizCustomPos, domMobile90.doc, { isLayoutEditor: false });
  assert.equal(domMobile90.undoRedoBar.parentElement, domMobile90.bottomDock);
  assert.equal(domMobile90.dockUndoSep.hidden, false);

  // Vertical mode (portrait phone) keeps undo-redo-bar separate from bottom-dock
  const verticalCfg = createDefaultLayoutConfig('vertical');
  const domVertical = createFakeLayoutDom({ mobileLandscape90: false });
  applyLayoutConfigToDom(verticalCfg, domVertical.doc, { isLayoutEditor: false });
  assert.equal(domVertical.undoRedoBar.parentElement, domVertical.viewportWrap);
  assert.equal(domVertical.dockUndoSep.hidden, true);
  assert.equal(domVertical.undoRedoBar.classList.contains('is-empty'), false);

  // Horizontal layout editor also keeps undo-redo-bar unified inside bottom-dock
  const domHorizEditor = createFakeLayoutDom({ mobileLandscape90: true });
  applyLayoutConfigToDom(horizDefault, domHorizEditor.doc, { isLayoutEditor: true });
  assert.equal(domHorizEditor.undoRedoBar.parentElement, domHorizEditor.bottomDock);
  assert.equal(domHorizEditor.dockUndoSep.hidden, false);
  assert.equal(domHorizEditor.undoRedoBar.classList.contains('is-empty'), false);

  // Vertical layout editor keeps undo-redo-bar as its own separate drop container
  const domVertEditor = createFakeLayoutDom({ mobileLandscape90: false });
  applyLayoutConfigToDom(verticalCfg, domVertEditor.doc, { isLayoutEditor: true });
  assert.equal(domVertEditor.undoRedoBar.parentElement, domVertEditor.viewportWrap);
  assert.equal(domVertEditor.dockUndoSep.hidden, true);
  assert.equal(domVertEditor.undoRedoBar.classList.contains('is-empty'), false);
});

test('applyLayoutConfigToDom handles horizontal mode when all gizmo buttons are moved or hidden while undo-redo remains', () => {
  let cfg = createDefaultLayoutConfig('horizontal');
  for (const id of [...cfg.containers['bottom-dock']]) {
    cfg = moveLayoutItem(cfg, id, 'topbar-right');
  }
  const dom = createFakeLayoutDom({ mobileLandscape90: false });
  applyLayoutConfigToDom(cfg, dom.doc, { isLayoutEditor: false });
  assert.equal(dom.undoRedoBar.parentElement, dom.bottomDock);
  assert.equal(dom.dockUndoSep.hidden, true);
  assert.equal(dom.bottomDock.classList.contains('is-dock-empty'), false);
  assert.equal(dom.undoRedoBar.classList.contains('is-empty'), false);
});

test('CSS defines global inline .bottom-dock .undo-redo-bar layout and preserves standalone mobile-landscape-90 placement', () => {
  const dockCss = fs.readFileSync(path.join(ROOT_DIR, 'styles/dock-and-popovers.css'), 'utf8');
  assert.match(dockCss, /\.bottom-dock\s+\.undo-redo-bar[\s\S]*position:\s*static/);

  const mobileCss = fs.readFileSync(path.join(ROOT_DIR, 'styles/mobile-landscape.css'), 'utf8');
  assert.ok(
    !/html\.is-mobile-landscape-90\s+\.undo-redo-bar\s*\{[^}]*position\s*:\s*static/.test(mobileCss),
    'mobile-landscape.css must not force position: static on standalone .undo-redo-bar'
  );
  assert.match(mobileCss, /html\.is-mobile-landscape-90\s+\.bottom-dock\s+\.undo-redo-bar/);
  assert.match(mobileCss, /html\.is-mobile-landscape-90\s+\.viewport-wrap\s*>\s*\.undo-redo-bar/);
});

test('item directional length, container bar scaling, order shifting, and axis orientation work cleanly', () => {
  let cfg = createDefaultLayoutConfig('horizontal');

  cfg = updateLayoutItemStyle(cfg, 'dock-mode-move', { length: 1.5 }); // ignored invalid id
  cfg = updateLayoutItemStyle(cfg, 'dock-mode-translate', { length: 1.65 });
  assert.equal(cfg.items['dock-mode-translate'].length, 1.65);

  cfg = updateLayoutContainerStyle(cfg, 'bottom-dock', { scale: 1.2 });
  assert.equal(cfg.containerStyles['bottom-dock'].scale, 1.2);
  assert.equal(countLayoutCustomizations(cfg), 2);

  // Horizontal dock orientation -> horizontal axis
  assert.equal(isLayoutContainerVertical(cfg, 'bottom-dock'), false);
  assert.equal(isLayoutContainerVertical(cfg, 'topbar-left'), false);

  // Move dock to left -> bottom-dock AND unified horizontal undo-redo-bar become vertical
  cfg = setGizmoDockPosition(cfg, 'left');
  assert.equal(isLayoutContainerVertical(cfg, 'bottom-dock'), true);
  assert.equal(isLayoutContainerVertical(cfg, 'undo-redo-bar'), true);
  assert.equal(isLayoutContainerVertical(cfg, 'topbar-right'), false);

  // Shift order within bottom-dock
  const beforeSecond = cfg.containers['bottom-dock'][1];
  cfg = shiftLayoutItemInContainer(cfg, beforeSecond, -1);
  assert.equal(cfg.containers['bottom-dock'][0], beforeSecond);

  // Apply to DOM sets --le-bar-scale, --le-btn-len, and axis metadata
  const dom = createFakeLayoutDom();
  applyLayoutConfigToDom(cfg, dom.doc, { isLayoutEditor: true });
  assert.equal(dom.bottomDock.style.vars['--le-bar-scale'], '1.2');
  assert.equal(dom.bottomDock.dataset.leOrientation, 'vertical');
  assert.equal(dom.byId.get('dock-mode-translate').style.vars['--le-btn-len'], '1.65');
  assert.equal(dom.byId.get('dock-mode-translate').dataset.leAxis, 'vertical');

  cfg = resetLayoutContainer(cfg, 'bottom-dock');
  assert.equal(cfg.containerStyles['bottom-dock'].scale, 1);
});

test('createLayoutHistory supports undo and redo across layout edits', () => {
  const history = createLayoutHistory({ maxEntries: 10 });
  const c0 = createDefaultLayoutConfig('horizontal');
  const c1 = setGizmoDockPosition(c0, 'right');
  const c2 = updateLayoutItemStyle(c1, 'btn-undo', { length: 1.4, opacity: 0.6 });

  assert.equal(history.push(c0, c0), false);
  assert.equal(history.push(c0, c1), true);
  assert.equal(history.push(c1, c2), true);
  assert.equal(history.canUndo(), true);
  assert.equal(history.canRedo(), false);

  const u1 = history.undo(c2);
  assert.equal(u1.gizmoDockPosition, 'right');
  assert.equal(u1.items['btn-undo'].length, 1);
  assert.equal(history.canRedo(), true);

  const u0 = history.undo(u1);
  assert.equal(u0.gizmoDockPosition, 'bottom-center');
  assert.equal(history.canUndo(), false);

  const r1 = history.redo(u0);
  assert.equal(r1.gizmoDockPosition, 'right');
  const r2 = history.redo(r1);
  assert.equal(r2.items['btn-undo'].length, 1.4);
  assert.equal(r2.items['btn-undo'].opacity, 0.6);
});

test('top-right camera refresh button has a clean refresh icon, stays in place on refresh, recalculates distance to center, and reveals detail maps only while camera is still', async () => {
  const studioHtml = fs.readFileSync(path.join(ROOT_DIR, 'studio.html'), 'utf8');
  const topbarRightMatch = studioHtml.match(/<div id="topbar-right"[^>]*>([\s\S]*?)<\/header>/);
  assert.ok(topbarRightMatch, 'topbar-right section must exist in studio.html');
  const btnMatch = topbarRightMatch[1].match(/<button\b[^>]*id="btn-refresh-camera"[\s\S]*?<\/button>/);
  assert.ok(btnMatch, 'btn-refresh-camera markup must exist inside topbar-right');
  assert.match(btnMatch[0], /class="top-icon-btn"/);
  assert.doesNotMatch(btnMatch[0], /<circle\b/, 'refresh icon must not contain the awkward center dot');
  assert.equal((btnMatch[0].match(/<polyline\b/g) || []).length, 2);

  assert.ok(DEFAULT_LAYOUT_CONTAINERS['topbar-right'].includes('btn-refresh-camera'));
  assert.ok(ALL_LAYOUT_ITEM_IDS.includes('btn-refresh-camera'));

  const domSrc = fs.readFileSync(path.join(ROOT_DIR, 'editor/dom.js'), 'utf8');
  assert.match(domSrc, /btnRefreshCam:\s*el\('btn-refresh-camera'\)/);

  const gizmoPanelSrc = fs.readFileSync(path.join(ROOT_DIR, 'editor/ui/gizmoPanel.js'), 'utf8');
  assert.match(gizmoPanelSrc, /dom\.btnRefreshCam\?\.addEventListener\('click',[\s\S]*refreshCamera\(\)/);

  const { PerspectiveCamera, OrbitControls } = await import('../made3d.module.js');
  const { viewport, cameraView } = await import('../editor/store.js');
  const { refreshCamera, syncDetailMapsCameraState, hideDetailMaps } = await import('../editor/viewport.js');

  const prev = {
    perspCam: viewport.perspCam,
    orthoCam: viewport.orthoCam,
    camera: viewport.camera,
    controls: viewport.controls,
    renderer: viewport.renderer,
    gizmo: viewport.gizmo,
    pose: viewport._detailMapsCamPose,
    activeSceneCam: cameraView.activeSceneCam,
    viewCam: cameraView.viewCam,
  };

  let controls = null;
  try {
    const persp = new PerspectiveCamera(50, 16 / 9, 0.05, 800);
    persp.position.set(10, 5, 10);
    persp.lookAt(0, 0, 0);

    const fakeDom = {
      style: {},
      clientHeight: 600,
      addEventListener() {},
      removeEventListener() {},
    };
    controls = new OrbitControls(persp, fakeDom);
    controls.minDistance = 0.05;
    controls.maxDistance = 400;
    // Simulate zoom/pan trap: target stuck right in front of camera far away from (0, 0, 0)
    controls.target.set(9.96, 4.98, 9.96);
    controls.syncFromCamera();
    assert.ok(controls.radius < 0.1, 'controls should start trapped at tiny radius away from center');

    const mockRenderer = {
      detailMapsEnabled: false,
      setSize() {},
    };

    viewport.perspCam = persp;
    viewport.orthoCam = null;
    viewport.camera = persp;
    viewport.controls = controls;
    viewport.renderer = mockRenderer;
    viewport.gizmo = { _rect: { left: 10, top: 10, width: 100, height: 100 } };
    cameraView.activeSceneCam = null;

    const startPos = [persp.position.x, persp.position.y, persp.position.z];
    const startQuat = [persp.quaternion.x, persp.quaternion.y, persp.quaternion.z, persp.quaternion.w];

    refreshCamera();

    // Camera must NOT teleport or rotate when refreshed
    assert.deepEqual([persp.position.x, persp.position.y, persp.position.z], startPos);
    assert.deepEqual([persp.quaternion.x, persp.quaternion.y, persp.quaternion.z, persp.quaternion.w], startQuat);
    // Distance to center (0, 0, 0) = sqrt(10^2 + 5^2 + 10^2) = 15 must be recalculated
    assert.ok(Math.abs(controls.radius - 15) < 1e-4, `expected radius ~15, got ${controls.radius}`);
    assert.ok(controls.target.length() < 1e-2, 'target should realign to center along view ray');
    assert.equal(mockRenderer.detailMapsEnabled, true);
    assert.equal(viewport.gizmo._rect, null);

    // Still camera keeps detail maps visible
    assert.equal(syncDetailMapsCameraState(persp), true);
    assert.equal(mockRenderer.detailMapsEnabled, true);

    // Moving camera hides detail maps immediately
    persp.position.x += 0.25;
    assert.equal(syncDetailMapsCameraState(persp), false);
    assert.equal(mockRenderer.detailMapsEnabled, false);

    // Refresh again while still, then verify rotating hides detail maps
    refreshCamera();
    assert.equal(mockRenderer.detailMapsEnabled, true);
    persp.rotation.y += 0.1;
    assert.equal(syncDetailMapsCameraState(persp), false);
    assert.equal(mockRenderer.detailMapsEnabled, false);

    // Manual scene camera also keeps its pose and hides detail maps when moved
    const manualCam = new PerspectiveCamera(35, 16 / 9, 0.1, 400);
    manualCam.position.set(0, 4, 12);
    manualCam.lookAt(0, 1, 0);
    cameraView.activeSceneCam = manualCam;
    cameraView.viewCam = null;
    controls.camera = manualCam;
    controls.syncTargetFromCamera(3);

    refreshCamera();
    assert.equal(cameraView.activeSceneCam, manualCam);
    assert.deepEqual([manualCam.position.x, manualCam.position.y, manualCam.position.z], [0, 4, 12]);
    assert.equal(mockRenderer.detailMapsEnabled, true);
    assert.equal(syncDetailMapsCameraState(manualCam), true);

    manualCam.position.z -= 0.5;
    assert.equal(syncDetailMapsCameraState(manualCam), false);
    assert.equal(mockRenderer.detailMapsEnabled, false);

    hideDetailMaps();
  } finally {
    controls?.dispose?.();
    viewport.perspCam = prev.perspCam;
    viewport.orthoCam = prev.orthoCam;
    viewport.camera = prev.camera;
    viewport.controls = prev.controls;
    viewport.renderer = prev.renderer;
    viewport.gizmo = prev.gizmo;
    viewport._detailMapsCamPose = prev.pose;
    cameraView.activeSceneCam = prev.activeSceneCam;
    cameraView.viewCam = prev.viewCam;
  }
});

test('CSS expands portrait topbar buttons/icons proportionally without overflow while preserving 90-degree landscape sizing', () => {
  const mobileCss = fs.readFileSync(path.join(ROOT_DIR, 'styles/mobile-landscape.css'), 'utf8');
  assert.match(mobileCss, /@media\s*\(max-width:\s*680px\)[\s\S]*html:not\(\.is-mobile-landscape-90\)\s*\{\s*--topbar-h:\s*42px;/);
  assert.match(mobileCss, /html:not\(\.is-mobile-landscape-90\)\s+\.topbar-left,\s*html:not\(\.is-mobile-landscape-90\)\s+\.topbar-right\s*\{[\s\S]*flex:\s*1 1 auto;[\s\S]*min-width:\s*0;[\s\S]*overflow:\s*hidden;/);
  assert.match(mobileCss, /@media\s*\(max-width:\s*390px\)[\s\S]*html:not\(\.is-mobile-landscape-90\)\s+\.top-icon-btn[\s\S]*flex:\s*1 1 28px;[\s\S]*width:\s*auto;/);
  assert.match(mobileCss, /html\.is-mobile-landscape-90\s+\.top-icon-btn\s*\{\s*width:\s*30px;/);

  const layoutCss = fs.readFileSync(path.join(ROOT_DIR, 'styles/layout-editor.css'), 'utf8');
  assert.match(layoutCss, /@media\s*\(max-width:\s*680px\)[\s\S]*html:not\(\.is-mobile-landscape-90\)\s+#topbar-left,\s*html:not\(\.is-mobile-landscape-90\)\s+#topbar-right\s*\{[\s\S]*flex:\s*1 1 auto;[\s\S]*min-width:\s*0;[\s\S]*overflow:\s*hidden;/);
  assert.match(layoutCss, /@media\s*\(max-width:\s*680px\)[\s\S]*html:not\(\.is-mobile-landscape-90\)\s+#topbar-left\s+\[data-layout-id\]/);
  assert.match(layoutCss, /@media\s*\(max-width:\s*390px\)[\s\S]*html:not\(\.is-mobile-landscape-90\)\s+#topbar-right\s+\.top-icon-btn\[data-layout-id\]:not\(\[data-le-label="show"\]\)[\s\S]*flex:\s*1 1 calc\(28px/);
});

test('multi-mode layout defaults cover all workspaces, 14 bars/widgets, and all mode items with zero initial customizations', () => {
  const cfg = createDefaultLayoutConfig('horizontal');
  assert.equal(APP_WORKSPACES.length, 6);
  assert.equal(ALL_MODE_BAR_IDS.length, 14);
  assert.ok(ALL_MODE_ITEM_IDS.length >= 50);
  assert.equal(countLayoutCustomizations(cfg), 0);
  assert.equal(countModeCustomizations(cfg), 0);
  assert.equal(MODE_LAYOUT_BAR_META['paint-top-left']?.workspace, 'pintar');
  assert.equal(MODE_LAYOUT_BAR_META['paint-top-left']?.hideable, true);

  for (const barId of ALL_MODE_BAR_IDS) {
    assert.ok(cfg.modeBars[barId], `missing modeBar ${barId}`);
    assert.deepEqual(cfg.modeBars[barId].items, [...MODE_LAYOUT_BAR_META[barId].defaultItems]);
  }
  for (const itemId of ALL_MODE_ITEM_IDS) {
    assert.ok(cfg.modeItems[itemId], `missing modeItem ${itemId}`);
    assert.equal(cfg.modeItems[itemId].scale, 1);
  }

  assert.deepEqual(getModeBarsForWorkspace('esqueleto', 'fk'), ['rig-tool-bar']);
  assert.deepEqual(getModeBarsForWorkspace('esqueleto', 'weights'), ['rig-weights-bar']);
  assert.deepEqual(getModeBarsForWorkspace('esqueleto', 'ik'), ['rig-ik-bar', 'ik-view-gizmo']);
  assert.ok(getModeItemsForWorkspace('modelar').includes('sculpt-tool-draw'));
  assert.ok(getModeItemsForWorkspace('modelar').includes('sculpt-param-radius'));
});

test('updateModeBarConfig enforces allowedAnchors, hideable guard, bounds clamping, and auto orientation', () => {
  let cfg = createDefaultLayoutConfig('horizontal');

  // Moving a supportsOrient bar to top-center auto-switches orientation to horizontal
  cfg = updateModeBarConfig(cfg, 'sculpt-brush-bar', {
    anchor: 'top-center',
    scale: 3,
    opacity: 0.05,
    offsetX: 500,
    offsetY: -500,
    hidden: true, // hideable: false -> ignored
  });
  assert.equal(cfg.modeBars['sculpt-brush-bar'].anchor, 'top-center');
  assert.equal(cfg.modeBars['sculpt-brush-bar'].orientation, 'horizontal');
  assert.equal(cfg.modeBars['sculpt-brush-bar'].scale, 1.35);
  assert.equal(cfg.modeBars['sculpt-brush-bar'].opacity, 0.25);
  assert.equal(cfg.modeBars['sculpt-brush-bar'].offsetX, 140);
  assert.equal(cfg.modeBars['sculpt-brush-bar'].offsetY, -140);
  assert.equal(cfg.modeBars['sculpt-brush-bar'].hidden, false);

  // Moving back to right auto-switches orientation to vertical
  cfg = updateModeBarConfig(cfg, 'sculpt-brush-bar', { anchor: 'right' });
  assert.equal(cfg.modeBars['sculpt-brush-bar'].orientation, 'vertical');

  // Hideable widgets (paint-top-left, paint-uv-card, ik-view-gizmo, anim-top-left) can be hidden
  cfg = updateModeBarConfig(cfg, 'paint-top-left', { hidden: true });
  assert.equal(cfg.modeBars['paint-top-left'].hidden, true);
  cfg = updateModeBarConfig(cfg, 'paint-uv-card', { hidden: true });
  assert.equal(cfg.modeBars['paint-uv-card'].hidden, true);

  // anim-timeline disallows 'left' / 'right' and keeps defaultAnchor fallback
  cfg = updateModeBarConfig(cfg, 'anim-timeline', { anchor: 'left' });
  assert.equal(cfg.modeBars['anim-timeline'].anchor, 'bottom-center');
  cfg = updateModeBarConfig(cfg, 'anim-timeline', { anchor: 'top-center' });
  assert.equal(cfg.modeBars['anim-timeline'].anchor, 'top-center');

  cfg = resetModeBar(cfg, 'sculpt-brush-bar');
  assert.equal(cfg.modeBars['sculpt-brush-bar'].anchor, 'left');
  assert.equal(cfg.modeBars['sculpt-brush-bar'].offsetX, 0);
});

test('flipModeBarsSide mirrors left/right anchors and X offsets for left-handed ergonomics', () => {
  let cfg = createDefaultLayoutConfig('horizontal');
  cfg = updateModeBarConfig(cfg, 'sculpt-brush-bar', { offsetX: 24 });
  cfg = updateModeBarConfig(cfg, 'sculpt-params-bar', { offsetX: -12 });

  cfg = flipModeBarsSide(cfg, 'modelar');
  assert.equal(cfg.modeBars['sculpt-brush-bar'].anchor, 'right');
  assert.equal(cfg.modeBars['sculpt-brush-bar'].offsetX, -24);
  assert.equal(cfg.modeBars['sculpt-params-bar'].anchor, 'left');
  assert.equal(cfg.modeBars['sculpt-params-bar'].offsetX, 12);
});

test('mode item reordering, fixedOrder lock on btn-tl-keyframe, styling, and JSON round-trip work cleanly', () => {
  let cfg = createDefaultLayoutConfig('horizontal');

  cfg = moveModeItemToIndex(cfg, 'btn-tl-play', 0);
  assert.equal(cfg.modeBars['anim-timeline'].items[0], 'btn-tl-play');

  // btn-tl-keyframe has fixedOrder: true and must stay anchored at the end
  cfg = moveModeItemToIndex(cfg, 'btn-tl-keyframe', 0);
  const tlItems = cfg.modeBars['anim-timeline'].items;
  assert.equal(tlItems[tlItems.length - 1], 'btn-tl-keyframe');

  cfg = shiftModeItem(cfg, 'btn-tl-play', 1);
  assert.equal(findModeItemIndex(cfg, 'btn-tl-play').index, 1);

  cfg = updateModeItemStyle(cfg, 'sculpt-param-radius', {
    scale: 1.25,
    length: 1.4,
    opacity: 0.75,
    hidden: true,
    labelMode: 'hide',
  });
  assert.equal(cfg.modeItems['sculpt-param-radius'].scale, 1.25);
  assert.equal(cfg.modeItems['sculpt-param-radius'].length, 1.4);
  assert.equal(cfg.modeItems['sculpt-param-radius'].opacity, 0.75);
  assert.equal(cfg.modeItems['sculpt-param-radius'].hidden, true);

  // Serialization round-trip preserves both General and mode layouts
  const json = serializeLayoutConfigJson(cfg);
  const parsed = parseLayoutConfigJson(json, 'horizontal');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.config.modeBars['anim-timeline'].items[1], 'btn-tl-play');
  assert.equal(parsed.config.modeItems['sculpt-param-radius'].length, 1.4);
  assert.ok(countModeCustomizations(parsed.config, 'animacion') >= 1);
  assert.ok(countModeCustomizations(parsed.config, 'modelar') >= 1);

  cfg = resetModeItem(cfg, 'sculpt-param-radius');
  assert.equal(cfg.modeItems['sculpt-param-radius'].scale, 1);
  assert.equal(cfg.modeItems['sculpt-param-radius'].hidden, false);

  cfg = resetWorkspaceModeLayout(cfg, 'animacion');
  assert.equal(countModeCustomizations(cfg, 'animacion'), 0);
});

test('applyLayoutConfigToDom applies custom mode bars, CSS vars, order, and editor hidden markers', () => {
  const layoutDom = createFakeLayoutDom();
  const sculptBar = createFakeEl('sculpt-brush-bar');
  const drawBtn = createFakeEl('sculpt-tool-draw');
  const carveBtn = createFakeEl('sculpt-tool-carve');
  sculptBar.appendChild(drawBtn);
  sculptBar.appendChild(carveBtn);

  const uvCard = createFakeEl('paint-uv-card');

  const baseGetById = layoutDom.doc.getElementById;
  layoutDom.doc.getElementById = (id) => {
    if (id === 'sculpt-brush-bar') return sculptBar;
    if (id === 'sculpt-tool-draw') return drawBtn;
    if (id === 'sculpt-tool-carve') return carveBtn;
    if (id === 'paint-uv-card') return uvCard;
    return baseGetById(id);
  };
  const baseQuerySelector = layoutDom.doc.querySelector;
  layoutDom.doc.querySelector = (sel) => {
    if (sel === '#sculpt-tool-draw') return drawBtn;
    if (sel === '#sculpt-tool-carve') return carveBtn;
    if (sel === '#paint-uv-card') return uvCard;
    return baseQuerySelector(sel);
  };

  let cfg = createDefaultLayoutConfig('horizontal');
  cfg = updateModeBarConfig(cfg, 'sculpt-brush-bar', {
    anchor: 'top-center',
    scale: 1.15,
    opacity: 0.85,
    offsetX: 14,
    offsetY: -8,
  });
  cfg = moveModeItemToIndex(cfg, 'sculpt-tool-carve', 0);
  cfg = updateModeItemStyle(cfg, 'sculpt-tool-carve', { scale: 1.2, length: 1.3 });
  cfg = updateModeBarConfig(cfg, 'paint-uv-card', { hidden: true });

  applyLayoutConfigToDom(cfg, layoutDom.doc, { isLayoutEditor: true });

  assert.equal(sculptBar.dataset.leBarPos, 'top-center');
  assert.equal(sculptBar.dataset.leBarOrient, 'horizontal');
  assert.equal(sculptBar.style.vars['--le-bar-scale'], '1.15');
  assert.equal(sculptBar.style.vars['--le-bar-opacity'], '0.85');
  assert.equal(sculptBar.style.vars['--le-bar-ox'], '14px');
  assert.equal(sculptBar.style.vars['--le-bar-oy'], '-8px');
  assert.equal(sculptBar.children[0], carveBtn);
  assert.equal(carveBtn.style.vars['--le-scale'], '1.2');
  assert.equal(carveBtn.style.vars['--le-btn-len'], '1.3');
  assert.equal(uvCard.dataset.leBarHidden, 'true');
  assert.equal(uvCard.dataset.leBarEditorHidden, 'true');
});

test('isBarCollapsible handles auto corner/top rules, explicit overrides, widget guard, and JSON round-trip', () => {
  let cfg = createDefaultLayoutConfig('horizontal');
  assert.equal(isBarCollapsible('bottom-dock', cfg), false);
  assert.equal(isBarCollapsible('sculpt-brush-bar', cfg), false);
  assert.equal(isBarCollapsible('edit-sel-bar', cfg), false);
  assert.equal(isBarCollapsible('anim-timeline', cfg), false);
  assert.equal(isBarCollapsible('paint-uv-card', cfg), false);

  // Placing long bars / dock into top corners enables collapsible automatically under 'auto'
  cfg = setGizmoDockPosition(cfg, 'top-left');
  assert.equal(isBarCollapsible('bottom-dock', cfg), true);
  cfg = updateLayoutContainerStyle(cfg, 'bottom-dock', { collapsible: 'off' });
  assert.equal(isBarCollapsible('bottom-dock', cfg), false);
  cfg = setGizmoDockPosition(cfg, 'bottom-center');
  cfg = updateLayoutContainerStyle(cfg, 'bottom-dock', { collapsible: 'on', collapsed: true });
  assert.equal(isBarCollapsible('bottom-dock', cfg), true);

  cfg = updateModeBarConfig(cfg, 'sculpt-brush-bar', { anchor: 'top-right' });
  assert.equal(isBarCollapsible('sculpt-brush-bar', cfg), true);
  cfg = updateModeBarConfig(cfg, 'anim-timeline', { anchor: 'top-center', collapsed: true });
  assert.equal(isBarCollapsible('anim-timeline', cfg), true);

  // Short bar edit-sel-bar only collapses when explicitly set to 'on'
  cfg = updateModeBarConfig(cfg, 'edit-sel-bar', { collapsible: 'on' });
  assert.equal(isBarCollapsible('edit-sel-bar', cfg), true);

  // Widgets remain non-collapsible even if 'on' is passed
  cfg = updateModeBarConfig(cfg, 'paint-uv-card', { collapsible: 'on', collapsed: true });
  assert.equal(isBarCollapsible('paint-uv-card', cfg), false);
  assert.equal(cfg.modeBars['paint-uv-card'].collapsed, false);

  const parsed = parseLayoutConfigJson(serializeLayoutConfigJson(cfg), 'horizontal');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.config.containerStyles['bottom-dock'].collapsible, 'on');
  assert.equal(parsed.config.containerStyles['bottom-dock'].collapsed, true);
  assert.equal(parsed.config.modeBars['anim-timeline'].collapsed, true);
  assert.ok(countLayoutCustomizations(parsed.config) >= 3);
});

test('applyLayoutConfigToDom injects collapse toggle button, honors initial collapsed state, and preserves user toggles across resyncs', () => {
  function createRichEl(id = '', tagName = 'div') {
    const base = createFakeEl(id);
    const listeners = new Map();
    const attrs = new Map();
    let labelEl = null;
    const rich = {
      ...base,
      tagName: tagName.toUpperCase(),
      className: '',
      title: '',
      textContent: '',
      set innerHTML(val) {
        if (String(val).includes('le-bar-collapse-label')) {
          labelEl = createRichEl('', 'span');
          labelEl.className = 'le-bar-collapse-label';
        }
      },
      get firstElementChild() {
        return rich.children[0] || null;
      },
      get lastElementChild() {
        return rich.children[rich.children.length - 1] || null;
      },
      get nextElementSibling() {
        if (!rich.parentElement) return null;
        const idx = rich.parentElement.children.indexOf(rich);
        return idx >= 0 ? rich.parentElement.children[idx + 1] || null : null;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type) {
        for (const fn of listeners.get(type) || []) {
          fn({ preventDefault() {}, stopPropagation() {} });
        }
      },
      remove() {
        if (rich.parentElement) {
          const idx = rich.parentElement.children.indexOf(rich);
          if (idx >= 0) rich.parentElement.children.splice(idx, 1);
          rich.parentElement = null;
        }
      },
      querySelector(sel) {
        if (sel === '.le-bar-collapse-label') return labelEl;
        if (sel.includes('.le-bar-collapse-btn')) {
          return rich.children.find((c) => String(c.className).includes('le-bar-collapse-btn')) || null;
        }
        return null;
      },
      querySelectorAll(sel) {
        if (sel === '.seg-btn[data-mode]') return [];
        return [];
      },
    };
    rich.appendChild = (child) => {
      if (child.parentElement) {
        const idx = child.parentElement.children.indexOf(child);
        if (idx >= 0) child.parentElement.children.splice(idx, 1);
      }
      child.parentElement = rich;
      rich.children.push(child);
      return child;
    };
    rich.insertBefore = (newNode, refNode) => {
      if (newNode.parentElement) {
        const idx = newNode.parentElement.children.indexOf(newNode);
        if (idx >= 0) newNode.parentElement.children.splice(idx, 1);
      }
      newNode.parentElement = rich;
      const refIdx = refNode ? rich.children.indexOf(refNode) : -1;
      if (refIdx >= 0) rich.children.splice(refIdx, 0, newNode);
      else rich.children.push(newNode);
      return newNode;
    };
    return rich;
  }

  const dom = createFakeLayoutDom();
  const richDock = createRichEl('bottom-dock');
  const richSep = createRichEl('dock-undo-sep');
  richDock.appendChild(richSep);
  dom.viewportWrap.appendChild(richDock);

  const sculptBar = createRichEl('sculpt-brush-bar');
  const drawBtn = createRichEl('sculpt-tool-draw', 'button');
  sculptBar.appendChild(drawBtn);

  const origGetById = dom.doc.getElementById;
  dom.doc.getElementById = (id) => {
    if (id === 'bottom-dock') return richDock;
    if (id === 'dock-undo-sep') return richSep;
    if (id === 'sculpt-brush-bar') return sculptBar;
    if (id === 'sculpt-tool-draw') return drawBtn;
    return origGetById(id);
  };
  const origQuery = dom.doc.querySelector;
  dom.doc.querySelector = (sel) => {
    if (sel === '#sculpt-tool-draw') return drawBtn;
    return origQuery(sel);
  };
  dom.doc.createElement = (tag) => createRichEl('', tag);

  let cfg = createDefaultLayoutConfig('horizontal');
  cfg = setGizmoDockPosition(cfg, 'top-left');
  cfg = updateModeBarConfig(cfg, 'sculpt-brush-bar', {
    anchor: 'top-right',
    collapsed: true,
  });

  applyLayoutConfigToDom(cfg, dom.doc, { isLayoutEditor: false });

  const dockToggle = richDock.querySelector(':scope > .le-bar-collapse-btn');
  const sculptToggle = sculptBar.querySelector(':scope > .le-bar-collapse-btn');
  assert.ok(dockToggle, 'bottom-dock at top-left must receive a collapse button');
  assert.ok(sculptToggle, 'sculpt-brush-bar at top-right must receive a collapse button');
  assert.equal(richDock.classList.contains('is-bar-collapsed'), false);
  assert.equal(sculptBar.classList.contains('is-bar-collapsed'), true);
  assert.equal(sculptToggle.getAttribute('aria-expanded'), 'false');

  // Simulate user expanding sculptBar in live studio
  sculptToggle.dispatch('click');
  assert.equal(sculptBar.classList.contains('is-bar-collapsed'), false);
  assert.equal(sculptToggle.getAttribute('aria-expanded'), 'true');

  // Resync (as done on window resize/focus) must preserve user's expanded toggle
  applyLayoutConfigToDom(cfg, dom.doc, { isLayoutEditor: false });
  assert.equal(sculptBar.classList.contains('is-bar-collapsed'), false);
});

test('layout editor removes floating quick-nav banner and disables topbar mode dropdown trigger', () => {
  const editorSrc = fs.readFileSync(path.join(ROOT_DIR, 'editor/ui/layoutEditor.js'), 'utf8');
  assert.doesNotMatch(editorSrc, /le-mode-banner/);
  const sandboxBlock = editorSrc.match(/const ALLOWED_IN_SANDBOX_CLICK = \[([\s\S]*?)\]\.join/);
  assert.ok(sandboxBlock, 'ALLOWED_IN_SANDBOX_CLICK must exist');
  assert.doesNotMatch(sandboxBlock[1], /#btn-nav-mode/);
  assert.doesNotMatch(sandboxBlock[1], /#menu-mode/);
  assert.match(sandboxBlock[1], /\.le-bar-collapse-btn/);

  const cssSrc = fs.readFileSync(path.join(ROOT_DIR, 'styles/layout-editor.css'), 'utf8');
  assert.doesNotMatch(cssSrc, /\.le-mode-banner/);
  assert.match(cssSrc, /\.le-bar-collapse-btn/);
  assert.match(cssSrc, /\.is-bar-collapsed/);
});


