import test from 'node:test';
import assert from 'node:assert/strict';

import {
  REQUIRED_STORAGE_FOLDERS,
  readStoragePreferences,
  hasExplicitStoragePreference,
  writeStoragePreferences,
  isCrossOriginIframe,
  getDeviceFolderCapability,
  isDeviceFolderSupported,
  getDeviceStorageStatus,
  sanitizeStorageFilename,
  buildProjectStorageFilename,
  buildMyThingStorageFilename,
  inspectAndEnsureSubfolders,
  pickDeviceFolderAndPrepare,
  syncProjectToDeviceFolder,
  removeProjectFromDeviceFolder,
  syncMyThingToDeviceFolder,
  removeMyThingFromDeviceFolder,
  syncControlsToDeviceFolder,
  saveExportToDeviceFolder,
  syncAllExistingToDeviceFolder,
  readProjectsFromDeviceFolder,
  readMyThingsFromDeviceFolder,
} from '../editor/deviceStorage.js';
import { ensureInitialStoragePrompt } from '../editor/ui/storagePrompt.js';
import fs from 'node:fs';
import path from 'node:path';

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

function createMockFileHandle(name, initialData = '') {
  let content = initialData;
  return {
    kind: 'file',
    name,
    async getFile() {
      return {
        name,
        async text() {
          if (typeof content === 'string') return content;
          if (content && typeof content.text === 'function') return content.text();
          return String(content || '');
        },
      };
    },
    async createWritable() {
      let draft = '';
      return {
        async write(data) {
          if (typeof data === 'string') {
            draft = data;
          } else if (data && typeof data.text === 'function') {
            draft = await data.text();
          } else if (data instanceof Uint8Array) {
            draft = new TextDecoder().decode(data);
          } else {
            draft = String(data ?? '');
          }
        },
        async close() {
          content = draft;
        },
        async abort() {},
      };
    },
    _readRaw() {
      return content;
    },
  };
}

function createMockDirectoryHandle(name = 'Made3D_Folder', { initialDirs = [] } = {}) {
  const dirs = new Map();
  const files = new Map();

  for (const dirName of initialDirs) {
    dirs.set(dirName, createMockDirectoryHandle(dirName));
  }

  return {
    kind: 'directory',
    name,
    async queryPermission() {
      return 'granted';
    },
    async requestPermission() {
      return 'granted';
    },
    async getDirectoryHandle(subName, { create = false } = {}) {
      if (dirs.has(subName)) return dirs.get(subName);
      if (!create) {
        const err = new Error(`Directory not found: ${subName}`);
        err.name = 'NotFoundError';
        throw err;
      }
      const next = createMockDirectoryHandle(subName);
      dirs.set(subName, next);
      return next;
    },
    async getFileHandle(fileName, { create = false } = {}) {
      if (files.has(fileName)) return files.get(fileName);
      if (!create) {
        const err = new Error(`File not found: ${fileName}`);
        err.name = 'NotFoundError';
        throw err;
      }
      const fh = createMockFileHandle(fileName);
      files.set(fileName, fh);
      return fh;
    },
    async removeEntry(entryName) {
      files.delete(entryName);
      dirs.delete(entryName);
    },
    async *keys() {
      for (const k of files.keys()) yield k;
      for (const k of dirs.keys()) yield k;
    },
    async *values() {
      for (const f of files.values()) yield f;
      for (const d of dirs.values()) yield d;
    },
    _dirs: dirs,
    _files: files,
  };
}

test('storage preferences default to browser and persist folder mode safely', () => {
  const mem = createMemoryStorage();
  const initial = readStoragePreferences(mem);
  assert.equal(initial.mode, 'browser');
  assert.equal(initial.folderName, '');

  const updated = writeStoragePreferences(
    {
      mode: 'folder',
      folderName: 'MiCarpeta3D',
      subfolders: { proyectos: true, controles: true, exportaciones: true, 'Mis cosas': true },
    },
    mem
  );
  assert.equal(updated.mode, 'folder');
  assert.equal(updated.folderName, 'MiCarpeta3D');
  assert.deepEqual(readStoragePreferences(mem).subfolders, {
    proyectos: true,
    controles: true,
    exportaciones: true,
    'Mis cosas': true,
  });
});

test('sanitizeStorageFilename prevents path traversal and invalid characters', () => {
  assert.equal(sanitizeStorageFilename('../../secret/file?.glb'), 'secret_file_.glb');
  assert.equal(sanitizeStorageFilename('   '), 'archivo');
  assert.equal(
    buildProjectStorageFilename({ id: 'proj_123', name: 'Mi Nave / v2' }),
    'Mi_Nave___v2__proj_123.made3d'
  );
  assert.equal(
    buildMyThingStorageFilename({ id: 'thing_456', name: 'Espada / 01' }),
    'Espada___01__thing_456.m3dthing.json'
  );
});

test('inspectAndEnsureSubfolders detects existing folders and creates missing ones', async () => {
  const mem = createMemoryStorage();
  const root = createMockDirectoryHandle('Workspace3D', {
    initialDirs: ['exportaciones'],
  });

  const result = await inspectAndEnsureSubfolders(root, { createMissing: true, storage: mem });
  assert.equal(result.ok, true);
  assert.equal(result.statuses.exportaciones, 'existing');
  assert.equal(result.statuses.proyectos, 'created');
  assert.equal(result.statuses.controles, 'created');
  assert.equal(result.statuses['Mis cosas'], 'created');
  assert.deepEqual(result.existing, ['exportaciones']);
  assert.deepEqual(result.created, ['proyectos', 'controles', 'Mis cosas']);

  for (const sub of REQUIRED_STORAGE_FOLDERS) {
    assert.equal(root._dirs.has(sub), true);
  }
});

test('pickDeviceFolderAndPrepare sets folder mode and creates required subfolders', async () => {
  const mem = createMemoryStorage();
  const mockDir = createMockDirectoryHandle('MisProyectos3D');

  const res = await pickDeviceFolderAndPrepare({
    pickerFn: async () => mockDir,
    storage: mem,
    persistHandle: false,
  });

  assert.equal(res.ok, true);
  assert.equal(res.folderName, 'MisProyectos3D');
  assert.equal(readStoragePreferences(mem).mode, 'folder');
  assert.deepEqual(res.created, ['proyectos', 'controles', 'exportaciones', 'Mis cosas']);
});

test('projects, controls, and exports write into their respective subfolders', async () => {
  const mem = createMemoryStorage();
  const root = createMockDirectoryHandle('WorkspaceMade');
  writeStoragePreferences({ mode: 'folder', folderName: 'WorkspaceMade' }, mem);

  const proj = {
    id: 'proj_abc',
    name: 'Escena Robot',
    createdAt: 1000,
    updatedAt: 2000,
    objectCount: 2,
    clipCount: 1,
    sceneData: { nodes: [] },
  };
  const projRes = await syncProjectToDeviceFolder(proj, { rootHandle: root, storage: mem });
  assert.equal(projRes.ok, true);
  assert.equal(projRes.subfolder, 'proyectos');
  assert.equal(projRes.filename, 'Escena_Robot__proj_abc.made3d');

  // Renaming updates filename and removes stale file with same project id
  const renamedRes = await syncProjectToDeviceFolder(
    { ...proj, name: 'Robot Dorado' },
    { rootHandle: root, storage: mem }
  );
  assert.equal(renamedRes.ok, true);
  const proyectosDir = root._dirs.get('proyectos');
  assert.equal(proyectosDir._files.has('Escena_Robot__proj_abc.made3d'), false);
  assert.equal(proyectosDir._files.has('Robot_Dorado__proj_abc.made3d'), true);

  // Reading projects back from folder
  const loadedFromDir = await readProjectsFromDeviceFolder(root);
  assert.equal(loadedFromDir.length, 1);
  assert.equal(loadedFromDir[0].name, 'Robot Dorado');

  // Deleting removes from proyectos/
  const delRes = await removeProjectFromDeviceFolder('proj_abc', { rootHandle: root, storage: mem });
  assert.equal(delRes.ok, true);
  assert.equal(proyectosDir._files.size, 0);

  // Syncing controls writes into controles/
  const ctrlRes = await syncControlsToDeviceFolder(
    'horizontal',
    { activeProfileId: 'p1', profiles: [{ id: 'p1', name: 'Pro' }] },
    { rootHandle: root, storage: mem }
  );
  assert.equal(ctrlRes.ok, true);
  assert.equal(ctrlRes.subfolder, 'controles');
  assert.equal(root._dirs.get('controles')._files.has('controles-horizontal.json'), true);

  // Saving an export writes into exportaciones/
  const expRes = await saveExportToDeviceFolder('nave.glb', new Uint8Array([1, 2, 3]), {
    rootHandle: root,
    storage: mem,
  });
  assert.equal(expRes.ok, true);
  assert.equal(expRes.path, 'exportaciones/nave.glb');
  assert.equal(root._dirs.get('exportaciones')._files.has('nave.glb'), true);
  // Saving/renaming/reading/removing Mis cosas inside "Mis cosas/"
  const thing = {
    id: 'thing_xyz',
    name: 'Caballero',
    kind: 'folder',
    summary: 'Carpeta · 3 elementos',
    createdAt: 1500,
    updatedAt: 2500,
    payload: { type: 'sceneNodes', version: 2, nodes: [] },
  };
  const thingRes = await syncMyThingToDeviceFolder(thing, { rootHandle: root, storage: mem });
  assert.equal(thingRes.ok, true);
  assert.equal(thingRes.subfolder, 'Mis cosas');
  assert.equal(thingRes.filename, 'Caballero__thing_xyz.m3dthing.json');

  const thingRenamedRes = await syncMyThingToDeviceFolder(
    { ...thing, name: 'Caballero Real' },
    { rootHandle: root, storage: mem }
  );
  assert.equal(thingRenamedRes.ok, true);
  const misCosasDir = root._dirs.get('Mis cosas');
  assert.equal(misCosasDir._files.has('Caballero__thing_xyz.m3dthing.json'), false);
  assert.equal(misCosasDir._files.has('Caballero_Real__thing_xyz.m3dthing.json'), true);

  const loadedThings = await readMyThingsFromDeviceFolder(root);
  assert.equal(loadedThings.length, 1);
  assert.equal(loadedThings[0].name, 'Caballero Real');

  const delThingRes = await removeMyThingFromDeviceFolder('thing_xyz', { rootHandle: root, storage: mem });
  assert.equal(delThingRes.ok, true);
  assert.equal(misCosasDir._files.size, 0);
});

test('syncAllExistingToDeviceFolder pushes all projects, Mis cosas, and both control modes and creates missing folders', async () => {
  const mem = createMemoryStorage();
  const root = createMockDirectoryHandle('SyncRoot');

  const res = await syncAllExistingToDeviceFolder({
    rootHandle: root,
    storage: mem,
    projects: [
      { id: 'p1', name: 'Uno', sceneData: { nodes: [] } },
      { id: 'p2', name: 'Dos', sceneData: { nodes: [] } },
    ],
    myThings: [
      { id: 't1', name: 'Árbol', kind: 'object', payload: { type: 'sceneNodes', version: 2, nodes: [] } },
    ],
    profilesByMode: {
      horizontal: { activeProfileId: 'h1', profiles: [{ id: 'h1', name: 'H1' }] },
      vertical: { activeProfileId: 'v1', profiles: [{ id: 'v1', name: 'V1' }] },
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.writtenProjects, 2);
  assert.equal(res.writtenControls, 2);
  assert.equal(res.writtenMyThings, 1);
  assert.equal(root._dirs.get('proyectos')._files.size, 2);
  assert.equal(root._dirs.get('controles')._files.size, 2);
  assert.equal(root._dirs.get('Mis cosas')._files.size, 1);
  assert.equal(root._dirs.has('exportaciones'), true);
});

test('cross-origin iframe blocks showDirectoryPicker cleanly without throwing SecurityError', async () => {
  const mem = createMemoryStorage();
  let pickerCalled = false;

  const crossOriginIframeWin = {
    self: {},
    top: {
      get location() {
        throw new Error('Blocked a frame with origin from accessing a cross-origin frame.');
      },
    },
    location: {
      origin: 'https://ais-dev.example.run.app',
      ancestorOrigins: ['https://aistudio.google.com'],
    },
    showDirectoryPicker() {
      pickerCalled = true;
      const err = new Error(
        "Failed to execute 'showDirectoryPicker' on 'Window': Cross origin sub frames aren't allowed to show a file picker."
      );
      err.name = 'SecurityError';
      throw err;
    },
  };

  assert.equal(isCrossOriginIframe(crossOriginIframeWin), true);
  assert.deepEqual(getDeviceFolderCapability(crossOriginIframeWin), {
    hasPickerApi: true,
    blockedByIframe: true,
    supported: false,
  });
  assert.equal(isDeviceFolderSupported(crossOriginIframeWin), false);

  const pickRes = await pickDeviceFolderAndPrepare({
    win: crossOriginIframeWin,
    storage: mem,
    persistHandle: false,
  });
  assert.equal(pickerCalled, false);
  assert.equal(pickRes.ok, false);
  assert.equal(pickRes.unsupported, true);
  assert.equal(pickRes.blockedByIframe, true);
  assert.match(pickRes.error, /vista embebida/i);

  const secErrRes = await pickDeviceFolderAndPrepare({
    pickerFn: async () => {
      const err = new Error(
        "Failed to execute 'showDirectoryPicker' on 'Window': Cross origin sub frames aren't allowed to show a file picker."
      );
      err.name = 'SecurityError';
      throw err;
    },
    storage: mem,
    persistHandle: false,
  });
  assert.equal(secErrRes.ok, false);
  assert.equal(secErrRes.unsupported, true);
  assert.equal(secErrRes.blockedByIframe, true);
  assert.match(secErrRes.error, /vista embebida/i);

  const topWin = {};
  topWin.self = topWin;
  topWin.top = topWin;
  topWin.location = { origin: 'https://ais-dev.example.run.app', href: 'https://ais-dev.example.run.app/settings.html' };
  topWin.showDirectoryPicker = async () => createMockDirectoryHandle('PhoneFolder');

  assert.equal(isCrossOriginIframe(topWin), false);
  assert.equal(isDeviceFolderSupported(topWin), true);

  const statusInIframe = await getDeviceStorageStatus({
    win: crossOriginIframeWin,
    storage: mem,
  });
  assert.equal(statusInIframe.supported, false);
  assert.equal(statusInIframe.hasPickerApi, true);
  assert.equal(statusInIframe.blockedByIframe, true);

  const gestureErrRes = await pickDeviceFolderAndPrepare({
    pickerFn: async () => {
      const err = new Error(
        "Failed to execute 'showDirectoryPicker' on 'Window': Must be handling a user gesture to show a file picker."
      );
      err.name = 'SecurityError';
      throw err;
    },
    storage: mem,
    persistHandle: false,
  });
  assert.equal(gestureErrRes.ok, false);
  assert.equal(gestureErrRes.blockedByIframe, false);
  assert.match(gestureErrRes.error, /Elegir carpeta/i);

  let fallbackCalls = 0;
  const fallbackRes = await pickDeviceFolderAndPrepare({
    pickerFn: async (opts) => {
      fallbackCalls++;
      if (opts && 'id' in opts) {
        throw new TypeError('Invalid option id');
      }
      return createMockDirectoryHandle('AndroidDocs');
    },
    storage: mem,
    persistHandle: false,
  });
  assert.equal(fallbackCalls, 2);
  assert.equal(fallbackRes.ok, true);
  assert.equal(fallbackRes.folderName, 'AndroidDocs');
});

test('hasExplicitStoragePreference distinguishes unconfigured users from explicit choices', () => {
  const mem = createMemoryStorage();
  assert.equal(hasExplicitStoragePreference(mem), false);

  mem.setItem('made3d_storage_mode_v1', 'not-json');
  assert.equal(hasExplicitStoragePreference(mem), false);

  writeStoragePreferences({ mode: 'browser' }, mem);
  assert.equal(hasExplicitStoragePreference(mem), true);

  writeStoragePreferences({ mode: 'folder', folderName: 'MiCarpeta' }, mem);
  assert.equal(hasExplicitStoragePreference(mem), true);
});

test('ensureInitialStoragePrompt asks unconfigured users, highlights folder as Recomendado, and creates subfolders on folder choice', async () => {
  function createMockDom() {
    const doc = {
      head: null,
      body: null,
      createElement: null,
      getElementById: null,
    };
    const makeEl = (tagName = 'div') => {
      const attrs = new Map();
      const listeners = new Map();
      const el = {
        tagName: String(tagName).toUpperCase(),
        id: '',
        className: '',
        hidden: false,
        disabled: false,
        href: '',
        textContent: '',
        style: {},
        children: [],
        dataset: {},
        ownerDocument: doc,
        classList: {
          toggle: () => {},
          remove: () => {},
          add: () => {},
        },
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => attrs.get(k) ?? null,
        appendChild: (child) => {
          el.children.push(child);
          return child;
        },
        addEventListener: (type, fn) => {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type).add(fn);
        },
        async trigger(type) {
          for (const fn of listeners.get(type) || []) {
            await fn({ type, target: el });
          }
        },
        querySelector: (sel) => el._selectors?.get(sel) || null,
        set innerHTML(val) {
          el._innerHTML = String(val);
          if (el.id === 'm3d-storage-setup-modal') {
            const folderBtn = makeEl('button');
            folderBtn.id = 'btn-initial-storage-folder';
            const browserBtn = makeEl('button');
            browserBtn.id = 'btn-initial-storage-browser';
            const statusEl = makeEl('p');
            statusEl.id = 'm3d-storage-status';
            el._selectors = new Map([
              ['#btn-initial-storage-folder', folderBtn],
              ['#btn-initial-storage-browser', browserBtn],
              ['#m3d-storage-status', statusEl],
            ]);
          }
        },
        get innerHTML() {
          return el._innerHTML || '';
        },
      };
      return el;
    };
    doc.head = makeEl('head');
    doc.body = makeEl('body');
    doc.createElement = (tag) => makeEl(tag);
    doc.getElementById = (id) =>
      doc.body.children.find((c) => c.id === id) ||
      doc.head.children.find((c) => c.id === id) ||
      null;
    return doc;
  }

  // 1) Skips in preload mode
  const mem1 = createMemoryStorage();
  const docPreload = createMockDom();
  const preloadModal = ensureInitialStoragePrompt({
    doc: docPreload,
    win: { location: { search: '?made3d_preload=1', href: 'https://example.test/' } },
    storage: mem1,
  });
  assert.equal(preloadModal, null);

  // 2) Choosing browser persists choice and suppresses future prompts
  const docBrowser = createMockDom();
  let browserSelected = null;
  const winBrowser = {
    location: { search: '', href: 'https://example.test/' },
    showDirectoryPicker: async () => createMockDirectoryHandle('Ignored'),
    addEventListener: () => {},
  };
  winBrowser.self = winBrowser;
  winBrowser.top = winBrowser;

  const modal1 = ensureInitialStoragePrompt({
    doc: docBrowser,
    win: winBrowser,
    storage: mem1,
    onSelect: (res) => {
      browserSelected = res;
    },
  });
  assert.ok(modal1);
  assert.match(modal1.innerHTML, /Recomendado/);
  assert.match(modal1.innerHTML, /Por qué es mejor guardarlo en una carpeta/);
  assert.equal(/pestaña nueva/i.test(modal1.innerHTML), false);
  assert.match(modal1.innerHTML, /proyectos\/.*controles\/.*exportaciones\/.*Mis cosas\//);

  await modal1.querySelector('#btn-initial-storage-browser').trigger('click');
  assert.equal(modal1.hidden, true);
  assert.equal(browserSelected?.mode, 'browser');
  assert.equal(hasExplicitStoragePreference(mem1), true);
  assert.equal(readStoragePreferences(mem1).mode, 'browser');

  assert.equal(
    ensureInitialStoragePrompt({ doc: docBrowser, win: winBrowser, storage: mem1 }),
    null
  );

  // 3) Choosing folder picks directory, creates subfolders, syncs projects/controls/Mis cosas, and persists folder mode
  const mem2 = createMemoryStorage();
  const docFolder = createMockDom();
  const mockRoot = createMockDirectoryHandle('MisModelos3D');
  let folderSelected = null;
  const winFolder = {
    location: { search: '', href: 'https://example.test/' },
    showDirectoryPicker: async () => mockRoot,
    addEventListener: () => {},
  };
  winFolder.self = winFolder;
  winFolder.top = winFolder;

  const modal2 = ensureInitialStoragePrompt({
    doc: docFolder,
    win: winFolder,
    storage: mem2,
    listProjectsFn: async () => [{ id: 'p_init', name: 'Cubo Demo', sceneData: { nodes: [] } }],
    saveProjectFn: async (p) => p,
    listMyThingsFn: async () => [
      { id: 't_init', name: 'Caja Base', kind: 'object', payload: { type: 'sceneNodes', version: 2, nodes: [] } },
    ],
    readLayoutProfilesFn: (mode) => ({
      activeProfileId: 'default',
      profiles: [{ id: 'default', name: 'Predeterminado', mode }],
    }),
    pickFolderFn: ({ win, storage }) =>
      pickDeviceFolderAndPrepare({ win, storage, persistHandle: false }),
    onSelect: (res) => {
      folderSelected = res;
    },
  });
  assert.ok(modal2);

  await modal2.querySelector('#btn-initial-storage-folder').trigger('click');
  assert.equal(modal2.hidden, true);
  assert.equal(folderSelected?.mode, 'folder');
  assert.equal(folderSelected?.folderName, 'MisModelos3D');
  assert.equal(readStoragePreferences(mem2).mode, 'folder');
  assert.equal(mockRoot._dirs.get('proyectos')._files.size, 1);
  assert.equal(mockRoot._dirs.get('controles')._files.size, 2);
  assert.equal(mockRoot._dirs.get('Mis cosas')._files.size, 1);
  assert.equal(mockRoot._dirs.has('exportaciones'), true);

  // 4) Integration wiring check across entry points and settings
  const rootDir = path.resolve('.');
  const projectsJs = fs.readFileSync(path.join(rootDir, 'pages/projects.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(rootDir, 'pages/app.js'), 'utf8');
  const settingsHtml = fs.readFileSync(path.join(rootDir, 'settings.html'), 'utf8');
  const swJs = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');
  assert.match(projectsJs, /ensureInitialStoragePrompt/);
  assert.match(appJs, /ensureInitialStoragePrompt/);
  assert.match(settingsHtml, /Carpeta del dispositivo \(Recomendado\)/);
  assert.match(swJs, /storagePrompt\.js/);
});


