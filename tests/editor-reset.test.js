import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_RESET_SELECTION,
  normalizeResetSelection,
  performEditorReset,
  formatResetResultMessage,
} from '../editor/settings/resetEditor.js';
import {
  STUDIO_PREFERENCES_STORAGE_KEY,
  writeStudioPreferences,
  readStudioPreferences,
  DEFAULT_STUDIO_PREFERENCES,
} from '../editor/ui/studioPreferences.js';
import {
  LAYOUT_CONFIG_STORAGE_PREFIX,
  LAYOUT_PROFILES_STORAGE_PREFIX,
  createLayoutProfile,
  readLayoutProfiles,
} from '../editor/ui/layoutConfig.js';
import {
  THEME_STORAGE_KEY,
  EDITOR_LAYOUT_MODE_KEY,
} from '../editor/ui/themePreferences.js';
import {
  SAFE_AREA_STORAGE_KEY,
  SCREEN_CORNERS_STORAGE_KEY,
} from '../editor/ui/safeArea.js';
import { TUTORIAL_STORAGE_KEY } from '../editor/ui/tutorial.js';
import { STORAGE_PREFS_KEY } from '../editor/deviceStorage.js';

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

test('DEFAULT_RESET_SELECTION keeps projects unchecked by default and normalizeResetSelection coerces fields', () => {
  assert.equal(DEFAULT_RESET_SELECTION.projects, false);
  assert.equal(DEFAULT_RESET_SELECTION.displayStorage, false);
  assert.equal(DEFAULT_RESET_SELECTION.studioPrefs, true);
  assert.equal(DEFAULT_RESET_SELECTION.controls, true);
  assert.equal(DEFAULT_RESET_SELECTION.theme, true);
  assert.equal(DEFAULT_RESET_SELECTION.tutorials, true);

  const custom = normalizeResetSelection({ projects: 1, studioPrefs: 0, theme: false });
  assert.equal(custom.projects, true);
  assert.equal(custom.studioPrefs, false);
  assert.equal(custom.theme, false);
  assert.equal(custom.controls, true);
});

test('performEditorReset resets only selected categories and leaves unselected data intact', async () => {
  const storage = createMemoryStorage({
    [THEME_STORAGE_KEY]: JSON.stringify({ presetId: 'ocean', customHex: '#38bdf8' }),
    [EDITOR_LAYOUT_MODE_KEY]: 'vertical',
    [TUTORIAL_STORAGE_KEY]: JSON.stringify({ welcomeAsked: true, completed: { studio: true } }),
    made3d_mobile_landscape_90: '1',
    [SCREEN_CORNERS_STORAGE_KEY]: 'rounded',
    [SAFE_AREA_STORAGE_KEY]: JSON.stringify({ portrait: { top: 24 } }),
    [STORAGE_PREFS_KEY]: JSON.stringify({ mode: 'folder', folderName: 'Made3D' }),
  });

  writeStudioPreferences({ gizmoSpace: 'world', cameraWidth: 3840, cameraHeight: 2160 }, storage);
  createLayoutProfile('horizontal', { name: 'Custom H', activate: true }, storage);
  createLayoutProfile('vertical', { name: 'Custom V', activate: true }, storage);
  storage.setItem(`${LAYOUT_CONFIG_STORAGE_PREFIX}horizontal`, '{"legacy":1}');

  let clearedProjectsCalled = 0;
  let clearedHandleCalled = 0;

  // Reset only studioPrefs + controls; leave theme, tutorials, displayStorage, and projects untouched
  const res = await performEditorReset(
    {
      studioPrefs: true,
      controls: true,
      theme: false,
      tutorials: false,
      displayStorage: false,
      projects: false,
    },
    {
      storage,
      doc: null,
      clearProjectsFn: async () => {
        clearedProjectsCalled++;
        return { clearedCount: 3, deviceFilesRemoved: 0 };
      },
      clearDirectoryHandleFn: async () => {
        clearedHandleCalled++;
        return true;
      },
    }
  );

  assert.deepEqual(res.resetCategories, ['studioPrefs', 'controls']);
  assert.equal(clearedProjectsCalled, 0);
  assert.equal(clearedHandleCalled, 0);

  // studioPrefs and controls are reset
  assert.equal(storage.getItem(STUDIO_PREFERENCES_STORAGE_KEY), null);
  assert.deepEqual(readStudioPreferences(storage), DEFAULT_STUDIO_PREFERENCES);
  assert.equal(readLayoutProfiles('horizontal', storage).profiles.length, 1);
  assert.equal(readLayoutProfiles('vertical', storage).profiles.length, 1);
  assert.equal(storage.getItem(`${LAYOUT_CONFIG_STORAGE_PREFIX}horizontal`), null);
  assert.equal(storage.getItem(EDITOR_LAYOUT_MODE_KEY), null);

  // Unselected categories remain intact
  assert.ok(storage.getItem(THEME_STORAGE_KEY));
  assert.ok(storage.getItem(TUTORIAL_STORAGE_KEY));
  assert.equal(storage.getItem('made3d_mobile_landscape_90'), '1');
  assert.equal(storage.getItem(SCREEN_CORNERS_STORAGE_KEY), 'rounded');
  assert.ok(storage.getItem(STORAGE_PREFS_KEY));
});

test('performEditorReset deletes projects before clearing device folder handle when both are selected', async () => {
  const storage = createMemoryStorage({
    [THEME_STORAGE_KEY]: JSON.stringify({ presetId: 'violet', customHex: '#a78bfa' }),
    [TUTORIAL_STORAGE_KEY]: JSON.stringify({ welcomeAsked: true }),
    made3d_display_mode_v1: 'fullscreen',
    made3d_mobile_landscape_90: '1',
    [SCREEN_CORNERS_STORAGE_KEY]: 'square',
    [SAFE_AREA_STORAGE_KEY]: '{}',
    [STORAGE_PREFS_KEY]: JSON.stringify({ mode: 'folder', folderName: 'Made3D' }),
  });

  const callOrder = [];
  const docStyleVars = new Map();
  const fakeDoc = {
    documentElement: {
      dataset: {},
      style: {
        setProperty: (k, v) => docStyleVars.set(k, v),
      },
    },
  };

  const res = await performEditorReset(
    {
      studioPrefs: true,
      controls: true,
      theme: true,
      tutorials: true,
      displayStorage: true,
      projects: true,
    },
    {
      storage,
      doc: fakeDoc,
      clearProjectsFn: async () => {
        callOrder.push(`projects:${storage.getItem(STORAGE_PREFS_KEY) ? 'hasPrefs' : 'noPrefs'}`);
        return { clearedCount: 4, deviceFilesRemoved: 4 };
      },
      clearDirectoryHandleFn: async () => {
        callOrder.push('clearHandle');
        return true;
      },
    }
  );

  assert.equal(res.clearedProjectsCount, 4);
  assert.equal(res.deviceFilesRemoved, 4);
  assert.deepEqual(callOrder, ['projects:hasPrefs', 'clearHandle']);

  // Theme reset also restores default CSS vars on documentElement
  assert.equal(storage.getItem(THEME_STORAGE_KEY), null);
  assert.equal(fakeDoc.documentElement.dataset.themePreset, 'amber');
  assert.equal(docStyleVars.get('--accent'), '#f59e0b');

  // Display, storage, and tutorials cleared
  assert.equal(storage.getItem(TUTORIAL_STORAGE_KEY), null);
  assert.equal(storage.getItem('made3d_display_mode_v1'), null);
  assert.equal(storage.getItem('made3d_mobile_landscape_90'), null);
  assert.equal(storage.getItem(SCREEN_CORNERS_STORAGE_KEY), null);
  assert.equal(storage.getItem(SAFE_AREA_STORAGE_KEY), null);
  assert.equal(storage.getItem(STORAGE_PREFS_KEY), null);
  assert.ok(storage.getItem(`${LAYOUT_PROFILES_STORAGE_PREFIX}horizontal`));

  assert.match(formatResetResultMessage(res), /4 proyectos borrados/);
});

test('settings.html places Restablecer editor at the bottom of Editor section and modal outside .settings-shell', () => {
  const settingsHtml = fs.readFileSync(path.join(ROOT_DIR, 'settings.html'), 'utf8');
  const sectionEditorStart = settingsHtml.indexOf('id="section-editor"');
  const sectionInfoStart = settingsHtml.indexOf('id="section-informacion"');
  const profilesCardPos = settingsHtml.indexOf('id="editor-studio-profiles-card"');
  const resetCardPos = settingsHtml.indexOf('id="editor-factory-reset-card"');
  const settingsShellEnd = settingsHtml.indexOf('<!-- Modal: Giro 90° en móvil -->');
  const resetModalPos = settingsHtml.indexOf('id="editor-factory-reset-modal"');

  assert.ok(sectionEditorStart > 0 && sectionInfoStart > sectionEditorStart);
  assert.ok(profilesCardPos > sectionEditorStart);
  assert.ok(resetCardPos > profilesCardPos && resetCardPos < sectionInfoStart);
  assert.ok(resetModalPos > settingsShellEnd);

  for (const cat of ['studioPrefs', 'controls', 'theme', 'tutorials', 'displayStorage', 'projects']) {
    assert.match(settingsHtml, new RegExp(`data-reset-category="${cat}"`));
  }

  const settingsJs = fs.readFileSync(path.join(ROOT_DIR, 'pages/settings.js'), 'utf8');
  assert.match(settingsJs, /initEditorResetSection\(/);

  const swJs = fs.readFileSync(path.join(ROOT_DIR, 'sw.js'), 'utf8');
  assert.ok(swJs.includes("'./editor/settings/resetEditor.js'"));
});
