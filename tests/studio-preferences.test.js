import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshEditor } from '../src/modeling/MeshEditor.js';
import { GizmoBase } from '../src/gizmo/GizmoBase.js';
import {
  DEFAULT_STUDIO_PREFERENCES,
  STUDIO_PREFERENCES_STORAGE_KEY,
  normalizeStudioPreferences,
  readStudioPreferences,
  writeStudioPreferences,
  updateStudioPreferences,
  resetStudioPreferences,
} from '../editor/ui/studioPreferences.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

test('default Gizmo space is local across preferences, MeshEditor, GizmoBase, and studio.html', () => {
  assert.equal(DEFAULT_STUDIO_PREFERENCES.gizmoSpace, 'local');

  const editor = new MeshEditor();
  assert.equal(editor.space, 'local');

  const worldEditor = new MeshEditor({ space: 'world' });
  assert.equal(worldEditor.space, 'world');

  // Verify GizmoBase instantiates with _space === 'local' when space is omitted
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  let gizmoLocal = null;
  let gizmoWorld = null;
  try {
    globalThis.document = {
      addEventListener() {},
      removeEventListener() {},
      createElement: () => ({
        style: {},
        getContext: () => ({}),
        width: 1,
        height: 1,
        getBoundingClientRect: () => ({ width: 320, height: 240, left: 0, top: 0 }),
      }),
    };
    globalThis.window = {
      addEventListener() {},
      removeEventListener() {},
    };
    const fakeCam = {
      isCamera: true,
      position: { x: 0, y: 0, z: 5 },
      matrixWorldInverse: { elements: new Float32Array(16) },
      projectionMatrix: { elements: new Float32Array(16) },
    };
    const fakeEl = {
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ width: 320, height: 240, left: 0, top: 0 }),
      parentNode: null,
    };
    gizmoLocal = new GizmoBase(fakeCam, fakeEl, { trackHistory: false });
    assert.equal(gizmoLocal.space, 'local');

    gizmoWorld = new GizmoBase(fakeCam, fakeEl, { space: 'world', trackHistory: false });
    assert.equal(gizmoWorld.space, 'world');
  } finally {
    gizmoLocal?.dispose?.();
    gizmoWorld?.dispose?.();
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }

  const studioHtml = fs.readFileSync(path.join(ROOT_DIR, 'studio.html'), 'utf8');
  assert.match(studioHtml, /<button[^>]*id="btn-space"[^>]*is-active[^>]*>Espacio: Local<\/button>/);
});

test('normalizeStudioPreferences validates, clamps, and falls back cleanly on invalid inputs', () => {
  assert.deepEqual(normalizeStudioPreferences(null), DEFAULT_STUDIO_PREFERENCES);
  assert.deepEqual(normalizeStudioPreferences('corrupt'), DEFAULT_STUDIO_PREFERENCES);

  const normalized = normalizeStudioPreferences({
    gizmoSpace: 'world',
    gizmoStyle: 'classic',
    snapOn: 1,
    renderQuality: 'ultra-fake',
    renderBackend: 'webgpu',
    viewportCameraType: 'orthographic',
    viewportCameraFov: 120,
    cameraWidth: 12000,
    cameraHeight: 16,
    cameraShowThirds: false,
    cameraIncludeGrid: true,
    cameraImageFormat: 'image/webp',
    cameraVideoFps: 120,
    cameraVideoDuration: -5,
    cameraVideoFormat: 'mp4',
    cameraVideoMode: 'realtime',
  });

  assert.deepEqual(normalized, {
    gizmoSpace: 'world',
    gizmoStyle: 'classic',
    snapOn: true,
    renderQuality: 'auto',
    renderBackend: 'webgpu',
    viewportCameraType: 'orthographic',
    viewportCameraFov: 90,
    cameraWidth: 7680,
    cameraHeight: 64,
    cameraShowThirds: false,
    cameraIncludeGrid: true,
    cameraImageFormat: 'image/webp',
    cameraVideoFps: 60,
    cameraVideoDuration: 0,
    cameraVideoFormat: 'mp4',
    cameraVideoMode: 'realtime',
  });
});

test('read, write, update, and reset Studio preferences persist cleanly across reloads', () => {
  const storage = createMemoryStorage();

  // Empty storage returns defaults (including gizmoSpace: 'local')
  assert.deepEqual(readStudioPreferences(storage), DEFAULT_STUDIO_PREFERENCES);

  // Corrupt JSON does not throw and restores defaults
  storage.setItem(STUDIO_PREFERENCES_STORAGE_KEY, '{bad-json');
  assert.deepEqual(readStudioPreferences(storage), DEFAULT_STUDIO_PREFERENCES);

  // Write and partial update preserve untouched keys
  writeStudioPreferences(
    {
      gizmoSpace: 'world',
      cameraWidth: 3840,
      cameraHeight: 2160,
      cameraImageFormat: 'image/jpeg',
    },
    storage
  );
  const updated = updateStudioPreferences(
    {
      snapOn: true,
      cameraVideoFps: 60,
      cameraVideoMode: 'realtime',
      viewportCameraFov: 35,
    },
    storage
  );

  assert.equal(updated.gizmoSpace, 'world');
  assert.equal(updated.cameraWidth, 3840);
  assert.equal(updated.cameraHeight, 2160);
  assert.equal(updated.cameraImageFormat, 'image/jpeg');
  assert.equal(updated.snapOn, true);
  assert.equal(updated.cameraVideoFps, 60);
  assert.equal(updated.cameraVideoMode, 'realtime');
  assert.equal(updated.viewportCameraFov, 35);

  // Re-reading from fresh call returns the persisted settings
  const reloaded = readStudioPreferences(storage);
  assert.deepEqual(reloaded, updated);

  // Reset returns defaults and clears storage key
  const afterReset = resetStudioPreferences(storage);
  assert.deepEqual(afterReset, DEFAULT_STUDIO_PREFERENCES);
  assert.equal(storage.getItem(STUDIO_PREFERENCES_STORAGE_KEY), null);
});

test('addSceneCamera applies saved camera resolution and framing preferences by default', async () => {
  const prevStorage = globalThis.localStorage;
  const prevDoc = globalThis.document;
  const storage = createMemoryStorage();
  globalThis.localStorage = storage;

  try {
    writeStudioPreferences(
      {
        gizmoSpace: 'world',
        cameraWidth: 1080,
        cameraHeight: 1920,
        cameraShowThirds: false,
        cameraIncludeGrid: true,
      },
      storage
    );

    const { Scene } = await import('../made3d.module.js');
    const { viewport, sceneStore, getCameraMeta } = await import('../editor/store.js');
    const { addSceneCamera } = await import('../editor/cameraView.js');

    globalThis.document = {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      activeElement: null,
      createElement: () => ({
        style: {},
        width: 256,
        height: 256,
        getContext: () => ({
          fillStyle: '',
          strokeStyle: '',
          lineWidth: 1,
          fillRect() {},
          strokeRect() {},
        }),
      }),
    };

    const prevScene = viewport.scene;
    const prevUserObjects = sceneStore.userObjects;
    const prevCounter = sceneStore.cameraCounter;
    const prevSelected = sceneStore.selected;

    try {
      viewport.scene = new Scene();
      sceneStore.userObjects = [];
      sceneStore.cameraCounter = 0;

      const cam = addSceneCamera({ recordHistory: false });
      assert.equal(cam.renderWidth, 1080);
      assert.equal(cam.renderHeight, 1920);
      assert.ok(Math.abs(cam.aspect - 1080 / 1920) < 1e-5);
      const meta = getCameraMeta(cam);
      assert.equal(meta.showThirds, false);
      assert.equal(meta.includeGrid, true);

      // Explicit options still override saved defaults
      const customCam = addSceneCamera({
        width: 2560,
        height: 1440,
        showThirds: true,
        includeGrid: false,
        recordHistory: false,
      });
      assert.equal(customCam.renderWidth, 2560);
      assert.equal(customCam.renderHeight, 1440);
      const customMeta = getCameraMeta(customCam);
      assert.equal(customMeta.showThirds, true);
      assert.equal(customMeta.includeGrid, false);
    } finally {
      viewport.scene = prevScene;
      sceneStore.userObjects = prevUserObjects;
      sceneStore.cameraCounter = prevCounter;
      sceneStore.selected = prevSelected;
    }
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.document = prevDoc;
  }
});

test('Studio modules, app bootstrap, and sw.js wire persistent preferences and dirty-state hooks', () => {
  const viewportCode = fs.readFileSync(path.join(ROOT_DIR, 'editor/viewport.js'), 'utf8');
  assert.match(viewportCode, /readStudioPreferences/);
  assert.match(viewportCode, /updateStudioPreferences\(\{\s*gizmoSpace:\s*value\s*\}\)/);
  assert.match(viewportCode, /updateStudioPreferences\(\{\s*gizmoStyle:\s*normalized\s*\}\)/);
  assert.match(viewportCode, /applyStudioPreferencesToUI/);

  const gizmoPanelCode = fs.readFileSync(path.join(ROOT_DIR, 'editor/ui/gizmoPanel.js'), 'utf8');
  assert.match(gizmoPanelCode, /updateStudioPreferences\(\{\s*gizmoSpace:\s*next\s*\}\)/);
  assert.match(gizmoPanelCode, /updateStudioPreferences\(\{\s*snapOn:\s*viewport\.snapOn\s*\}\)/);

  const shortcutsCode = fs.readFileSync(path.join(ROOT_DIR, 'editor/ui/shortcuts.js'), 'utf8');
  assert.match(shortcutsCode, /updateStudioPreferences\(\{\s*gizmoSpace:\s*nextSpace\s*\}\)/);

  const settingsCode = fs.readFileSync(path.join(ROOT_DIR, 'editor/ui/settingsPanel.js'), 'utf8');
  assert.match(settingsCode, /updateStudioPreferences\(\{\s*viewportCameraType:/);
  assert.match(settingsCode, /updateStudioPreferences\(\{\s*viewportCameraFov:\s*fov\s*\}\)/);
  assert.match(settingsCode, /updateStudioPreferences\(\{\s*renderQuality:\s*e\.target\.value\s*\}\)/);
  assert.match(settingsCode, /updateStudioPreferences\(\{\s*renderBackend:\s*pref\s*\}\)/);
  assert.match(settingsCode, /history\._hooks\.onProjectDirty\?\.\(\)/);

  const lightCameraCode = fs.readFileSync(path.join(ROOT_DIR, 'editor/ui/inspector/lightCamera.js'), 'utf8');
  assert.match(lightCameraCode, /updateStudioPreferences\(\{\s*cameraWidth:/);
  assert.match(lightCameraCode, /updateStudioPreferences\(\{\s*cameraShowThirds:/);
  assert.match(lightCameraCode, /updateStudioPreferences\(\{\s*cameraIncludeGrid:/);
  assert.match(lightCameraCode, /updateStudioPreferences\(\{\s*cameraImageFormat:/);
  assert.match(lightCameraCode, /updateStudioPreferences\(\{\s*cameraVideoFps:/);
  assert.match(lightCameraCode, /updateStudioPreferences\(\{\s*cameraVideoDuration:/);
  assert.match(lightCameraCode, /updateStudioPreferences\(\{\s*cameraVideoFormat:/);
  assert.match(lightCameraCode, /updateStudioPreferences\(\{\s*cameraVideoMode:/);
  assert.match(lightCameraCode, /history\._hooks\.onProjectDirty\?\.\(\)/);

  const projectCtrlCode = fs.readFileSync(path.join(ROOT_DIR, 'editor/projectController.js'), 'utf8');
  assert.match(projectCtrlCode, /history\.setHooks\(\{\s*onProjectDirty:\s*markProjectDirty\s*\}\)/);

  const appCode = fs.readFileSync(path.join(ROOT_DIR, 'pages/app.js'), 'utf8');
  assert.match(appCode, /STUDIO_PREFERENCES_STORAGE_KEY/);
  assert.match(appCode, /syncStudioPreferencesFromStorage/);
  assert.ok(appCode.includes('await initEngine()'));

  const swCode = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');
  assert.ok(swCode.includes("'./editor/ui/studioPreferences.js'"));
});
