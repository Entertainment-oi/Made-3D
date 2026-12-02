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

test('CSS compacts topbar and [data-layout-id] topbar buttons on vertical mobile screens while preserving 90-degree landscape sizing', () => {
  const mobileCss = fs.readFileSync(path.join(ROOT_DIR, 'styles/mobile-landscape.css'), 'utf8');
  assert.match(mobileCss, /@media\s*\(max-width:\s*560px\)[\s\S]*html:not\(\.is-mobile-landscape-90\)\s*\{\s*--topbar-h:\s*36px;/);
  assert.match(mobileCss, /@media\s*\(max-width:\s*390px\)[\s\S]*html:not\(\.is-mobile-landscape-90\)\s+\.top-icon-btn[\s\S]*width:\s*22px;/);
  assert.match(mobileCss, /html\.is-mobile-landscape-90\s+\.top-icon-btn\s*\{\s*width:\s*30px;/);

  const layoutCss = fs.readFileSync(path.join(ROOT_DIR, 'styles/layout-editor.css'), 'utf8');
  assert.match(layoutCss, /@media\s*\(max-width:\s*560px\)[\s\S]*html:not\(\.is-mobile-landscape-90\)\s+#topbar-left\s+\[data-layout-id\]/);
  assert.match(layoutCss, /@media\s*\(max-width:\s*390px\)[\s\S]*html:not\(\.is-mobile-landscape-90\)\s+#topbar-right\s+\.top-icon-btn\[data-layout-id\]:not\(\[data-le-label="show"\]\)[\s\S]*width:\s*calc\(21px/);
});
