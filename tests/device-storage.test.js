import test from 'node:test';
import assert from 'node:assert/strict';

import {
  REQUIRED_STORAGE_FOLDERS,
  readStoragePreferences,
  writeStoragePreferences,
  isCrossOriginIframe,
  getDeviceFolderCapability,
  isDeviceFolderSupported,
  getDeviceStorageStatus,
  sanitizeStorageFilename,
  buildProjectStorageFilename,
  inspectAndEnsureSubfolders,
  pickDeviceFolderAndPrepare,
  syncProjectToDeviceFolder,
  removeProjectFromDeviceFolder,
  syncControlsToDeviceFolder,
  saveExportToDeviceFolder,
  syncAllExistingToDeviceFolder,
  readProjectsFromDeviceFolder,
} from '../editor/deviceStorage.js';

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
      subfolders: { proyectos: true, controles: true, exportaciones: true },
    },
    mem
  );
  assert.equal(updated.mode, 'folder');
  assert.equal(updated.folderName, 'MiCarpeta3D');
  assert.deepEqual(readStoragePreferences(mem).subfolders, {
    proyectos: true,
    controles: true,
    exportaciones: true,
  });
});

test('sanitizeStorageFilename prevents path traversal and invalid characters', () => {
  assert.equal(sanitizeStorageFilename('../../secret/file?.glb'), 'secret_file_.glb');
  assert.equal(sanitizeStorageFilename('   '), 'archivo');
  assert.equal(
    buildProjectStorageFilename({ id: 'proj_123', name: 'Mi Nave / v2' }),
    'Mi_Nave___v2__proj_123.made3d'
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
  assert.deepEqual(result.existing, ['exportaciones']);
  assert.deepEqual(result.created, ['proyectos', 'controles']);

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
  assert.deepEqual(res.created, ['proyectos', 'controles', 'exportaciones']);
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
});

test('syncAllExistingToDeviceFolder pushes all projects and both control modes and creates missing folders', async () => {
  const mem = createMemoryStorage();
  const root = createMockDirectoryHandle('SyncRoot');

  const res = await syncAllExistingToDeviceFolder({
    rootHandle: root,
    storage: mem,
    projects: [
      { id: 'p1', name: 'Uno', sceneData: { nodes: [] } },
      { id: 'p2', name: 'Dos', sceneData: { nodes: [] } },
    ],
    profilesByMode: {
      horizontal: { activeProfileId: 'h1', profiles: [{ id: 'h1', name: 'H1' }] },
      vertical: { activeProfileId: 'v1', profiles: [{ id: 'v1', name: 'V1' }] },
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.writtenProjects, 2);
  assert.equal(res.writtenControls, 2);
  assert.equal(root._dirs.get('proyectos')._files.size, 2);
  assert.equal(root._dirs.get('controles')._files.size, 2);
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

