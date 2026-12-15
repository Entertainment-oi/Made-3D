import { ensureJsonSerializableSceneData } from './project/serializer/buffers.js';
import { markBrowserDownloadActive } from './ui/pwa.js';

export const STORAGE_PREFS_KEY = 'made3d_storage_mode_v1';
export const REQUIRED_STORAGE_FOLDERS = Object.freeze([
  'proyectos',
  'controles',
  'exportaciones',
  'Mis cosas',
]);

const HANDLE_DB_NAME = 'made3d_device_storage_db';
const HANDLE_DB_VERSION = 1;
const HANDLE_STORE_NAME = 'handles';
const ROOT_HANDLE_KEY = 'workspace_root';

let _handleDbPromise = null;
const _pendingControlSyncTimers = new Map();

export function createDefaultStoragePreferences() {
  return {
    mode: 'browser',
    folderName: '',
    lastSyncAt: 0,
    subfolders: {
      proyectos: false,
      controles: false,
      exportaciones: false,
      'Mis cosas': false,
    },
    subfolderStatuses: {
      proyectos: 'pending',
      controles: 'pending',
      exportaciones: 'pending',
      'Mis cosas': 'pending',
    },
  };
}

export function normalizeStoragePreferences(raw) {
  const base = createDefaultStoragePreferences();
  if (!raw || typeof raw !== 'object') return base;
  const mode = raw.mode === 'folder' ? 'folder' : 'browser';
  const folderName = typeof raw.folderName === 'string' ? raw.folderName.trim().slice(0, 120) : '';
  const lastSyncAt = Number.isFinite(Number(raw.lastSyncAt)) ? Math.max(0, Number(raw.lastSyncAt)) : 0;

  const subfolders = {};
  const subfolderStatuses = {};
  for (const name of REQUIRED_STORAGE_FOLDERS) {
    subfolders[name] = Boolean(raw.subfolders?.[name]);
    const st = raw.subfolderStatuses?.[name];
    subfolderStatuses[name] =
      st === 'existing' || st === 'created' || st === 'error' ? st : subfolders[name] ? 'existing' : 'pending';
  }

  return {
    mode,
    folderName,
    lastSyncAt,
    subfolders,
    subfolderStatuses,
  };
}

export function readStoragePreferences(
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  if (!storage) return createDefaultStoragePreferences();
  try {
    const raw = storage.getItem(STORAGE_PREFS_KEY);
    if (!raw) return createDefaultStoragePreferences();
    return normalizeStoragePreferences(JSON.parse(raw));
  } catch (_) {
    return createDefaultStoragePreferences();
  }
}

export function hasExplicitStoragePreference(
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  if (!storage || typeof storage.getItem !== 'function') return false;
  try {
    const raw = storage.getItem(STORAGE_PREFS_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return Boolean(
      parsed &&
        typeof parsed === 'object' &&
        (parsed.mode === 'browser' || parsed.mode === 'folder')
    );
  } catch (_) {
    return false;
  }
}

export function writeStoragePreferences(
  patchOrPrefs,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const current = readStoragePreferences(storage);
  const merged = normalizeStoragePreferences({
    ...current,
    ...(patchOrPrefs && typeof patchOrPrefs === 'object' ? patchOrPrefs : {}),
    subfolders: {
      ...current.subfolders,
      ...(patchOrPrefs?.subfolders || {}),
    },
    subfolderStatuses: {
      ...current.subfolderStatuses,
      ...(patchOrPrefs?.subfolderStatuses || {}),
    },
  });
  if (storage) {
    try {
      storage.setItem(STORAGE_PREFS_KEY, JSON.stringify(merged));
    } catch (_) {
      /* ignore */
    }
  }
  return merged;
}

export function syncStoragePreferencesAcrossTabs(onChange) {
  if (typeof window === 'undefined' || typeof onChange !== 'function') {
    return () => {};
  }
  const handler = (e) => {
    if (e.key === STORAGE_PREFS_KEY) {
      onChange(readStoragePreferences());
    }
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}

export function isCrossOriginIframe(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return false;
  try {
    if (!win.top || win.self === win.top) return false;
  } catch (_) {
    return true;
  }
  try {
    const ancestorOrigins = win.location?.ancestorOrigins;
    if (ancestorOrigins && ancestorOrigins.length > 0) {
      const ownOrigin = win.location.origin;
      for (let i = 0; i < ancestorOrigins.length; i++) {
        if (ancestorOrigins[i] !== ownOrigin) return true;
      }
    }
    void win.top.location.href;
    return false;
  } catch (_) {
    return true;
  }
}

export function getDeviceFolderCapability(win = typeof window !== 'undefined' ? window : null) {
  const hasPickerApi = Boolean(win && typeof win.showDirectoryPicker === 'function');
  const blockedByIframe = isCrossOriginIframe(win);
  return {
    hasPickerApi,
    blockedByIframe,
    supported: hasPickerApi && !blockedByIframe,
  };
}

export function isDeviceFolderSupported(win = typeof window !== 'undefined' ? window : null) {
  return getDeviceFolderCapability(win).supported;
}

export function sanitizeStorageId(id) {
  return String(id || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_');
}

export function sanitizeStorageFilename(rawName, fallback = 'archivo') {
  const cleaned = String(rawName || '')
    .replace(/\0/g, '')
    .replace(/\.\.+/g, '_')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  if (!cleaned) return fallback;
  return cleaned.slice(0, 140);
}

export function buildProjectStorageFilename(project) {
  const safeId = sanitizeStorageId(project?.id) || 'sin_id';
  const rawName = String(project?.name || 'proyecto').trim() || 'proyecto';
  const base = sanitizeStorageFilename(rawName, 'proyecto').slice(0, 80);
  return `${base}__${safeId}.made3d`;
}

export function buildMyThingStorageFilename(record) {
  const safeId = sanitizeStorageId(record?.id) || 'sin_id';
  const rawName = String(record?.name || 'elemento').trim() || 'elemento';
  const base = sanitizeStorageFilename(rawName, 'elemento').slice(0, 80);
  return `${base}__${safeId}.m3dthing.json`;
}

const HANDLE_DB_TIMEOUT_MS = 3000;

function openHandleDatabase() {
  if (_handleDbPromise) return _handleDbPromise;
  _handleDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined' || !indexedDB || typeof indexedDB.open !== 'function') {
      _handleDbPromise = null;
      reject(new Error('IndexedDB no disponible.'));
      return;
    }
    let settled = false;
    let timer = null;
    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      _handleDbPromise = null;
      reject(err);
    };
    if (typeof setTimeout === 'function') {
      timer = setTimeout(() => {
        fail(new Error('Tiempo agotado al abrir almacenamiento de carpeta.'));
      }, HANDLE_DB_TIMEOUT_MS);
      timer?.unref?.();
    }
    let req;
    try {
      req = indexedDB.open(HANDLE_DB_NAME, HANDLE_DB_VERSION);
    } catch (err) {
      fail(err || new Error('No se pudo abrir almacenamiento de carpeta.'));
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(HANDLE_STORE_NAME)) {
        db.createObjectStore(HANDLE_STORE_NAME);
      }
    };
    req.onsuccess = () => {
      if (settled) {
        try {
          req.result?.close?.();
        } catch (_) {}
        return;
      }
      settled = true;
      cleanup();
      const db = req.result;
      if (db) {
        db.onversionchange = () => {
          try {
            db.close();
          } catch (_) {}
          _handleDbPromise = null;
        };
        db.onclose = () => {
          _handleDbPromise = null;
        };
      }
      resolve(db);
    };
    req.onerror = () => fail(req.error || new Error('No se pudo abrir almacenamiento de carpeta.'));
    req.onblocked = () => fail(new Error('El almacenamiento de carpeta está bloqueado.'));
  });
  return _handleDbPromise;
}

export async function saveDirectoryHandle(handle) {
  if (!handle || typeof indexedDB === 'undefined') return false;
  try {
    const db = await openHandleDatabase();
    return await new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(val);
      };
      const timer = typeof setTimeout === 'function' ? setTimeout(() => done(false), HANDLE_DB_TIMEOUT_MS) : null;
      timer?.unref?.();
      const tx = db.transaction(HANDLE_STORE_NAME, 'readwrite');
      tx.onerror = () => done(false);
      tx.onabort = () => done(false);
      const store = tx.objectStore(HANDLE_STORE_NAME);
      const req = store.put(handle, ROOT_HANDLE_KEY);
      req.onsuccess = () => done(true);
      req.onerror = () => done(false);
    });
  } catch (_) {
    return false;
  }
}

export async function getSavedDirectoryHandle() {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openHandleDatabase();
    return await new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(val);
      };
      const timer = typeof setTimeout === 'function' ? setTimeout(() => done(null), HANDLE_DB_TIMEOUT_MS) : null;
      timer?.unref?.();
      const tx = db.transaction(HANDLE_STORE_NAME, 'readonly');
      tx.onerror = () => done(null);
      tx.onabort = () => done(null);
      const store = tx.objectStore(HANDLE_STORE_NAME);
      const req = store.get(ROOT_HANDLE_KEY);
      req.onsuccess = () => done(req.result || null);
      req.onerror = () => done(null);
    });
  } catch (_) {
    return null;
  }
}

export async function clearSavedDirectoryHandle() {
  if (typeof indexedDB === 'undefined') return false;
  try {
    const db = await openHandleDatabase();
    return await new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(val);
      };
      const timer = typeof setTimeout === 'function' ? setTimeout(() => done(false), HANDLE_DB_TIMEOUT_MS) : null;
      timer?.unref?.();
      const tx = db.transaction(HANDLE_STORE_NAME, 'readwrite');
      tx.onerror = () => done(false);
      tx.onabort = () => done(false);
      const store = tx.objectStore(HANDLE_STORE_NAME);
      const req = store.delete(ROOT_HANDLE_KEY);
      req.onsuccess = () => done(true);
      req.onerror = () => done(false);
    });
  } catch (_) {
    return false;
  }
}

export async function verifyDirectoryPermission(handle, { request = false } = {}) {
  if (!handle) return 'unavailable';
  const opts = { mode: 'readwrite' };
  try {
    let perm = 'granted';
    if (typeof handle.queryPermission === 'function') {
      perm = await handle.queryPermission(opts);
    }
    if (perm === 'granted') return 'granted';
    if (request && typeof handle.requestPermission === 'function') {
      perm = await handle.requestPermission(opts);
    }
    return perm || 'prompt';
  } catch (_) {
    return 'denied';
  }
}

export async function inspectAndEnsureSubfolders(rootHandle, { createMissing = true, storage } = {}) {
  if (!rootHandle || typeof rootHandle.getDirectoryHandle !== 'function') {
    const errorStatuses = {};
    for (const folder of REQUIRED_STORAGE_FOLDERS) errorStatuses[folder] = 'error';
    return {
      ok: false,
      folderName: '',
      statuses: errorStatuses,
      existing: [],
      created: [],
      missing: [...REQUIRED_STORAGE_FOLDERS],
      handles: {},
    };
  }

  const statuses = {};
  const subfolders = {};
  const existing = [];
  const created = [];
  const missing = [];
  const handles = {};

  for (const folderName of REQUIRED_STORAGE_FOLDERS) {
    try {
      const dir = await rootHandle.getDirectoryHandle(folderName, { create: false });
      statuses[folderName] = 'existing';
      subfolders[folderName] = true;
      handles[folderName] = dir;
      existing.push(folderName);
    } catch (err) {
      if (!createMissing) {
        statuses[folderName] = 'pending';
        subfolders[folderName] = false;
        missing.push(folderName);
        continue;
      }
      try {
        const dir = await rootHandle.getDirectoryHandle(folderName, { create: true });
        statuses[folderName] = 'created';
        subfolders[folderName] = true;
        handles[folderName] = dir;
        created.push(folderName);
      } catch (_) {
        statuses[folderName] = 'error';
        subfolders[folderName] = false;
        missing.push(folderName);
      }
    }
  }

  const folderName = String(rootHandle.name || '').trim() || 'Carpeta seleccionada';
  if (storage !== null) {
    writeStoragePreferences(
      {
        folderName,
        subfolders,
        subfolderStatuses: statuses,
      },
      storage
    );
  }

  return {
    ok: missing.length === 0,
    folderName,
    statuses,
    existing,
    created,
    missing,
    handles,
  };
}

export async function pickDeviceFolderAndPrepare({
  pickerFn = undefined,
  win = typeof window !== 'undefined' ? window : null,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  persistHandle = true,
} = {}) {
  const usingDefaultPicker = typeof pickerFn !== 'function';
  const capability = usingDefaultPicker ? getDeviceFolderCapability(win) : null;
  const resolvedPickerFn = usingDefaultPicker
    ? capability.supported
      ? (opts) => win.showDirectoryPicker(opts)
      : null
    : pickerFn;

  if (usingDefaultPicker && capability.blockedByIframe) {
    return {
      ok: false,
      unsupported: true,
      blockedByIframe: true,
      cancelled: false,
      error:
        'El navegador bloquea elegir carpetas dentro de una vista embebida. Ábrelo en una pestaña nueva.',
    };
  }

  if (!resolvedPickerFn) {
    return {
      ok: false,
      unsupported: true,
      blockedByIframe: false,
      cancelled: false,
      error: 'Tu navegador actual no permite elegir carpetas locales directamente.',
    };
  }

  let handle = null;
  try {
    try {
      handle = await resolvedPickerFn({ id: 'made3d_workspace', mode: 'readwrite' });
    } catch (firstErr) {
      if (firstErr?.name === 'TypeError') {
        handle = await resolvedPickerFn({ mode: 'readwrite' });
      } else {
        throw firstErr;
      }
    }
  } catch (err) {
    if (err?.name === 'AbortError') {
      return {
        ok: false,
        cancelled: true,
        unsupported: false,
        blockedByIframe: false,
        error: '',
      };
    }
    const msg = String(err?.message || '');
    const isIframeSecurityErr = /cross[- ]origin|sub[- ]?frames/i.test(msg);
    if (isIframeSecurityErr) {
      return {
        ok: false,
        cancelled: false,
        unsupported: true,
        blockedByIframe: true,
        error:
          'El navegador bloquea elegir carpetas dentro de una vista embebida. Ábrelo en una pestaña nueva.',
      };
    }
    if (/user gesture|user activation/i.test(msg)) {
      return {
        ok: false,
        cancelled: false,
        unsupported: false,
        blockedByIframe: false,
        error: 'Pulsa directamente el botón "Elegir carpeta" para abrir el selector del dispositivo.',
      };
    }
    if (err?.name === 'SecurityError' || err?.name === 'NotAllowedError') {
      return {
        ok: false,
        cancelled: false,
        unsupported: false,
        blockedByIframe: false,
        error:
          'El navegador no permitió acceder a esa carpeta. Prueba eligiendo o creando una subcarpeta dentro de Documentos.',
      };
    }
    return {
      ok: false,
      cancelled: false,
      unsupported: false,
      blockedByIframe: false,
      error: msg || 'No se pudo abrir el selector de carpetas.',
    };
  }

  if (!handle) {
    return {
      ok: false,
      cancelled: true,
      unsupported: false,
      blockedByIframe: false,
      error: '',
    };
  }

  const permission = await verifyDirectoryPermission(handle, { request: true });
  if (permission !== 'granted') {
    return {
      ok: false,
      cancelled: false,
      permission,
      error: 'Se necesita permiso de lectura y escritura en la carpeta.',
    };
  }

  if (persistHandle) {
    await saveDirectoryHandle(handle);
  }

  const inspected = await inspectAndEnsureSubfolders(handle, {
    createMissing: true,
    storage,
  });

  const nextSubfolders = {};
  for (const folder of REQUIRED_STORAGE_FOLDERS) {
    nextSubfolders[folder] = inspected.statuses[folder] !== 'error';
  }

  const prefs = writeStoragePreferences(
    {
      mode: 'folder',
      folderName: inspected.folderName || handle.name || 'Carpeta local',
      subfolders: nextSubfolders,
      subfolderStatuses: inspected.statuses,
    },
    storage
  );

  return {
    ok: inspected.ok,
    handle,
    permission,
    prefs,
    ...inspected,
  };
}

export async function getDeviceStorageStatus({
  requestPermission = false,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  handleOverride = null,
  win = typeof window !== 'undefined' ? window : null,
} = {}) {
  const prefs = readStoragePreferences(storage);
  const capability = getDeviceFolderCapability(win);
  const supported = capability.supported;
  const handle = handleOverride || (await getSavedDirectoryHandle());

  if (!handle) {
    return {
      supported,
      hasPickerApi: capability.hasPickerApi,
      blockedByIframe: capability.blockedByIframe,
      prefs,
      hasHandle: false,
      permission: 'unavailable',
      handle: null,
    };
  }

  const permission = await verifyDirectoryPermission(handle, { request: requestPermission });
  let inspected = null;
  if (permission === 'granted') {
    inspected = await inspectAndEnsureSubfolders(handle, { createMissing: false, storage });
  }

  return {
    supported,
    hasPickerApi: capability.hasPickerApi,
    blockedByIframe: capability.blockedByIframe,
    prefs: readStoragePreferences(storage),
    hasHandle: true,
    permission,
    handle,
    inspected,
  };
}

export async function writeFileInSubfolder(rootHandle, subfolderName, filename, dataOrBlob) {
  if (!rootHandle || !REQUIRED_STORAGE_FOLDERS.includes(subfolderName)) {
    throw new Error('Subcarpeta de almacenamiento inválida.');
  }
  const safeName = sanitizeStorageFilename(filename, 'archivo');
  const subDir = await rootHandle.getDirectoryHandle(subfolderName, { create: true });
  const fileHandle = await subDir.getFileHandle(safeName, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(dataOrBlob);
    await writable.close();
  } catch (err) {
    try {
      await writable.abort?.();
    } catch (_) {
      /* ignore */
    }
    throw err;
  }
  return { subfolder: subfolderName, filename: safeName };
}

export async function removeProjectFilesById(rootHandle, projectId) {
  const safeId = sanitizeStorageId(projectId);
  if (!rootHandle || !safeId) return 0;
  let removed = 0;
  const suffix = `__${safeId}.made3d`;
  try {
    const dir = await rootHandle.getDirectoryHandle('proyectos', { create: false });
    const matches = [];
    if (typeof dir.keys === 'function') {
      for await (const entryName of dir.keys()) {
        if (typeof entryName === 'string' && entryName.endsWith(suffix)) {
          matches.push(entryName);
        }
      }
    } else if (typeof dir.entries === 'function') {
      for await (const [entryName] of dir.entries()) {
        if (typeof entryName === 'string' && entryName.endsWith(suffix)) {
          matches.push(entryName);
        }
      }
    }
    for (const name of matches) {
      if (typeof dir.removeEntry === 'function') {
        await dir.removeEntry(name);
        removed++;
      }
    }
  } catch (_) {
    /* dir missing or removeEntry unsupported */
  }
  return removed;
}

export function serializeProjectForDeviceFile(record) {
  const payload = {
    format: 'made3d-project',
    version: 1,
    exportedAt: Date.now(),
    project: {
      id: String(record.id),
      name: record.name || 'Proyecto sin título',
      createdAt: Number(record.createdAt) || Date.now(),
      updatedAt: Number(record.updatedAt) || Date.now(),
      thumbnail: record.thumbnail || null,
      objectCount: Math.max(0, Number(record.objectCount) || 0),
      clipCount: Math.max(0, Number(record.clipCount) || 0),
      template: record.template || null,
      sceneData: record.sceneData ? ensureJsonSerializableSceneData(record.sceneData) : null,
    },
  };
  return JSON.stringify(payload);
}

async function resolveWritableFolderHandle({
  rootHandle = null,
  requestPermission = false,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
} = {}) {
  const prefs = readStoragePreferences(storage);
  if (prefs.mode !== 'folder' && !rootHandle) return null;
  const handle = rootHandle || (await getSavedDirectoryHandle());
  if (!handle) return null;
  const perm = await verifyDirectoryPermission(handle, { request: requestPermission });
  if (perm !== 'granted') return null;
  return handle;
}

export async function syncProjectToDeviceFolder(record, options = {}) {
  if (!record || !record.id) return { ok: false, skipped: true };
  try {
    const handle = await resolveWritableFolderHandle(options);
    if (!handle) return { ok: false, skipped: true };
    await removeProjectFilesById(handle, record.id);
    const filename = buildProjectStorageFilename(record);
    const json = serializeProjectForDeviceFile(record);
    const written = await writeFileInSubfolder(handle, 'proyectos', filename, json);
    return { ok: true, ...written };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

export async function removeProjectFromDeviceFolder(projectId, options = {}) {
  if (!projectId) return { ok: false, skipped: true };
  try {
    const handle = await resolveWritableFolderHandle(options);
    if (!handle) return { ok: false, skipped: true };
    const removed = await removeProjectFilesById(handle, projectId);
    return { ok: true, removed };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

export async function removeMyThingFilesById(rootHandle, thingId) {
  const safeId = sanitizeStorageId(thingId);
  if (!rootHandle || !safeId) return 0;
  let removed = 0;
  const suffix = `__${safeId}.m3dthing.json`;
  try {
    const dir = await rootHandle.getDirectoryHandle('Mis cosas', { create: false });
    const matches = [];
    if (typeof dir.keys === 'function') {
      for await (const entryName of dir.keys()) {
        if (typeof entryName === 'string' && entryName.endsWith(suffix)) {
          matches.push(entryName);
        }
      }
    } else if (typeof dir.entries === 'function') {
      for await (const [entryName] of dir.entries()) {
        if (typeof entryName === 'string' && entryName.endsWith(suffix)) {
          matches.push(entryName);
        }
      }
    }
    for (const name of matches) {
      if (typeof dir.removeEntry === 'function') {
        await dir.removeEntry(name);
        removed++;
      }
    }
  } catch (_) {
    /* dir missing or removeEntry unsupported */
  }
  return removed;
}

export function serializeMyThingForDeviceFile(record) {
  const payload = {
    format: 'made3d-my-thing',
    version: 1,
    exportedAt: Date.now(),
    item: {
      id: String(record.id),
      name: record.name || 'Elemento',
      kind: record.kind || 'object',
      summary: String(record.summary || ''),
      previewDataUrl: record.previewDataUrl || null,
      createdAt: Number(record.createdAt) || Date.now(),
      updatedAt: Number(record.updatedAt) || Date.now(),
      payload: record.payload ? ensureJsonSerializableSceneData(record.payload) : null,
    },
  };
  return JSON.stringify(payload);
}

export async function syncMyThingToDeviceFolder(record, options = {}) {
  if (!record || !record.id) return { ok: false, skipped: true };
  try {
    const handle = await resolveWritableFolderHandle(options);
    if (!handle) return { ok: false, skipped: true };
    await removeMyThingFilesById(handle, record.id);
    const filename = buildMyThingStorageFilename(record);
    const json = serializeMyThingForDeviceFile(record);
    const written = await writeFileInSubfolder(handle, 'Mis cosas', filename, json);
    return { ok: true, ...written };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

export async function removeMyThingFromDeviceFolder(thingId, options = {}) {
  if (!thingId) return { ok: false, skipped: true };
  try {
    const handle = await resolveWritableFolderHandle(options);
    if (!handle) return { ok: false, skipped: true };
    const removed = await removeMyThingFilesById(handle, thingId);
    return { ok: true, removed };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

export async function syncControlsToDeviceFolder(mode, profilesStore, options = {}) {
  const normalizedMode = mode === 'vertical' ? 'vertical' : 'horizontal';
  if (!profilesStore || !Array.isArray(profilesStore.profiles)) {
    return { ok: false, skipped: true };
  }
  try {
    const handle = await resolveWritableFolderHandle(options);
    if (!handle) return { ok: false, skipped: true };
    const payload = {
      version: 1,
      mode: normalizedMode,
      updatedAt: Date.now(),
      activeProfileId: profilesStore.activeProfileId,
      profiles: profilesStore.profiles,
    };
    const filename = `controles-${normalizedMode}.json`;
    const written = await writeFileInSubfolder(
      handle,
      'controles',
      filename,
      JSON.stringify(payload, null, 2)
    );
    return { ok: true, ...written };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

export function scheduleControlsSyncToDeviceFolder(mode, profilesStore) {
  if (typeof window === 'undefined') return;
  const prefs = readStoragePreferences();
  if (prefs.mode !== 'folder') return;
  const normalizedMode = mode === 'vertical' ? 'vertical' : 'horizontal';
  const prevTimer = _pendingControlSyncTimers.get(normalizedMode);
  if (prevTimer) clearTimeout(prevTimer);
  const timer = setTimeout(() => {
    _pendingControlSyncTimers.delete(normalizedMode);
    void syncControlsToDeviceFolder(normalizedMode, profilesStore);
  }, 320);
  _pendingControlSyncTimers.set(normalizedMode, timer);
}

export async function saveExportToDeviceFolder(filename, dataOrBlob, options = {}) {
  const subfolder = REQUIRED_STORAGE_FOLDERS.includes(options.subfolder)
    ? options.subfolder
    : 'exportaciones';
  try {
    const handle = await resolveWritableFolderHandle(options);
    if (!handle) return { ok: false, skipped: true };
    const written = await writeFileInSubfolder(handle, subfolder, filename, dataOrBlob);
    return {
      ok: true,
      path: `${written.subfolder}/${written.filename}`,
      ...written,
    };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

function scheduleDownloadViewportRecovery() {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  const emit = () => {
    try {
      window.dispatchEvent(
        new CustomEvent('made3d:recover-viewport-layout', {
          detail: { restoreFullscreen: true, reason: 'browser-download' },
        })
      );
    } catch (_) {}
  };
  setTimeout(emit, 220);
  setTimeout(emit, 750);
}

export function triggerBrowserDownload(blob, filename) {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return false;
  markBrowserDownloadActive(4500);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sanitizeStorageFilename(filename, 'exportacion');
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  scheduleDownloadViewportRecovery();
  return true;
}

export async function saveOrDownloadBlob(
  blob,
  filename,
  {
    subfolder = 'exportaciones',
    requestPermission = true,
    onSavedToFolder = null,
    onFallbackDownload = null,
  } = {}
) {
  const prefs = readStoragePreferences();
  if (prefs.mode === 'folder') {
    const res = await saveExportToDeviceFolder(filename, blob, {
      subfolder,
      requestPermission,
    });
    if (res.ok) {
      onSavedToFolder?.(res);
      return { savedToFolder: true, downloaded: false, ...res };
    }
  }
  triggerBrowserDownload(blob, filename);
  onFallbackDownload?.(filename);
  return { savedToFolder: false, downloaded: true, filename };
}

export async function readProjectsFromDeviceFolder(rootHandle) {
  if (!rootHandle) return [];
  const imported = [];
  try {
    const dir = await rootHandle.getDirectoryHandle('proyectos', { create: false });
    const entries = [];
    if (typeof dir.values === 'function') {
      for await (const entry of dir.values()) {
        entries.push(entry);
      }
    } else if (typeof dir.entries === 'function') {
      for await (const [, entry] of dir.entries()) {
        entries.push(entry);
      }
    }
    for (const entry of entries) {
      if (!entry || entry.kind !== 'file') continue;
      if (!String(entry.name || '').toLowerCase().endsWith('.made3d')) continue;
      try {
        const file = await entry.getFile();
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (parsed?.format !== 'made3d-project' || !parsed?.project) continue;
        const p = parsed.project;
        if (!p.id && !p.name) continue;
        imported.push(p);
      } catch (_) {
        /* ignore malformed project file */
      }
    }
  } catch (_) {
    /* folder absent */
  }
  return imported;
}

export async function readMyThingsFromDeviceFolder(rootHandle) {
  if (!rootHandle) return [];
  const imported = [];
  try {
    const dir = await rootHandle.getDirectoryHandle('Mis cosas', { create: false });
    const entries = [];
    if (typeof dir.values === 'function') {
      for await (const entry of dir.values()) {
        entries.push(entry);
      }
    } else if (typeof dir.entries === 'function') {
      for await (const [, entry] of dir.entries()) {
        entries.push(entry);
      }
    }
    for (const entry of entries) {
      if (!entry || entry.kind !== 'file') continue;
      if (!String(entry.name || '').toLowerCase().endsWith('.m3dthing.json')) continue;
      try {
        const file = await entry.getFile();
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (parsed?.format !== 'made3d-my-thing' || !parsed?.item) continue;
        const it = parsed.item;
        if (!it.id && !it.name) continue;
        imported.push(it);
      } catch (_) {
        /* ignore malformed thing file */
      }
    }
  } catch (_) {
    /* folder absent */
  }
  return imported;
}

export async function syncAllExistingToDeviceFolder({
  rootHandle = null,
  requestPermission = false,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  projects = null,
  listProjectsFn = null,
  importProjectFn = null,
  myThings = null,
  listMyThingsFn = null,
  importMyThingFn = null,
  profilesByMode = null,
  readLayoutProfilesFn = null,
} = {}) {
  const handle = rootHandle || (await getSavedDirectoryHandle());
  if (!handle) {
    return { ok: false, error: 'No hay ninguna carpeta seleccionada.' };
  }
  const permission = await verifyDirectoryPermission(handle, { request: requestPermission });
  if (permission !== 'granted') {
    return { ok: false, permission, error: 'Permiso de carpeta no concedido.' };
  }

  const inspected = await inspectAndEnsureSubfolders(handle, { createMissing: true, storage });

  // 1. Leer proyectos existentes del dispositivo que falten en el navegador
  let currentProjects = Array.isArray(projects)
    ? [...projects]
    : typeof listProjectsFn === 'function'
      ? await listProjectsFn()
      : [];

  if (typeof importProjectFn === 'function') {
    const folderProjects = await readProjectsFromDeviceFolder(handle);
    const byId = new Map(currentProjects.map((p) => [p.id, p]));
    let importedCount = 0;
    for (const fp of folderProjects) {
      if (!fp.id) continue;
      const localMatch = byId.get(fp.id);
      if (!localMatch) {
        const saved = await importProjectFn(fp);
        if (saved) {
          byId.set(saved.id, saved);
          importedCount++;
        }
      }
    }
    if (importedCount > 0) {
      currentProjects = Array.from(byId.values());
    }
  }

  // 2. Guardar todos los proyectos actuales en proyectos/
  let writtenProjects = 0;
  for (const proj of currentProjects) {
    const res = await syncProjectToDeviceFolder(proj, {
      rootHandle: handle,
      storage,
    });
    if (res.ok) writtenProjects++;
  }

  // 3. Leer elementos de Mis cosas existentes del dispositivo que falten en el navegador
  let currentMyThings = Array.isArray(myThings)
    ? [...myThings]
    : typeof listMyThingsFn === 'function'
      ? await listMyThingsFn()
      : [];

  if (typeof importMyThingFn === 'function') {
    const folderThings = await readMyThingsFromDeviceFolder(handle);
    const byId = new Map(currentMyThings.map((item) => [item.id, item]));
    let importedThingsCount = 0;
    for (const ft of folderThings) {
      if (!ft.id) continue;
      const localMatch = byId.get(ft.id);
      if (!localMatch || (Number(ft.updatedAt) || 0) > (Number(localMatch.updatedAt) || 0)) {
        const saved = await importMyThingFn(ft);
        if (saved) {
          byId.set(saved.id, saved);
          importedThingsCount++;
        }
      }
    }
    if (importedThingsCount > 0) {
      currentMyThings = Array.from(byId.values());
    }
  }

  // 4. Guardar todos los elementos de Mis cosas en Mis cosas/
  let writtenMyThings = 0;
  for (const item of currentMyThings) {
    const res = await syncMyThingToDeviceFolder(item, {
      rootHandle: handle,
      storage,
    });
    if (res.ok) writtenMyThings++;
  }

  // 5. Guardar perfiles de controles horizontal y vertical en controles/
  let writtenControls = 0;
  for (const mode of ['horizontal', 'vertical']) {
    const store = profilesByMode?.[mode] || (readLayoutProfilesFn ? readLayoutProfilesFn(mode, storage) : null);
    if (store) {
      const res = await syncControlsToDeviceFolder(mode, store, {
        rootHandle: handle,
        storage,
      });
      if (res.ok) writtenControls++;
    }
  }

  const nextSubfolders = {};
  for (const folder of REQUIRED_STORAGE_FOLDERS) {
    nextSubfolders[folder] = inspected.statuses[folder] !== 'error';
  }

  const prefs = writeStoragePreferences(
    {
      mode: 'folder',
      folderName: inspected.folderName,
      lastSyncAt: Date.now(),
      subfolders: nextSubfolders,
      subfolderStatuses: inspected.statuses,
    },
    storage
  );

  return {
    ok: inspected.ok,
    prefs,
    ...inspected,
    writtenProjects,
    writtenMyThings,
    writtenControls,
  };
}
