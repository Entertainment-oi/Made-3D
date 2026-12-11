import {
  readStoragePreferences,
  getSavedDirectoryHandle,
  verifyDirectoryPermission,
  syncMyThingToDeviceFolder,
  removeMyThingFromDeviceFolder,
  readMyThingsFromDeviceFolder,
} from './deviceStorage.js';

const DB_NAME = 'made3d_assets_db';
const DB_VERSION = 1;
const STORE_NAME = 'my_things';
const LS_FALLBACK_KEY = 'made3d_my_things_v1';

let _dbPromise = null;

function hasIndexedDb() {
  return typeof indexedDB !== 'undefined' && indexedDB && typeof indexedDB.open === 'function';
}

function readLocalFallback() {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(LS_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function writeLocalFallback(list) {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(Array.isArray(list) ? list : []));
    return true;
  } catch (_) {
    return false;
  }
}

function sortMyThings(list) {
  return (Array.isArray(list) ? list : [])
    .filter((item) => item && item.id)
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
}

export function openMyThingsDb() {
  if (!hasIndexedDb()) {
    return Promise.resolve(null);
  }
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        _dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        _dbPromise = null;
        resolve(null);
      };
    } catch (_) {
      _dbPromise = null;
      resolve(null);
    }
  });
  return _dbPromise;
}

export async function listMyThings() {
  const db = await openMyThingsDb();
  if (!db) {
    return sortMyThings(readLocalFallback());
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve(sortMyThings(req.result || []));
      req.onerror = () => resolve(sortMyThings(readLocalFallback()));
    } catch (_) {
      resolve(sortMyThings(readLocalFallback()));
    }
  });
}

export async function getMyThing(id) {
  if (!id) return null;
  const db = await openMyThingsDb();
  if (!db) {
    return readLocalFallback().find((item) => item && item.id === id) || null;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(readLocalFallback().find((item) => item && item.id === id) || null);
    } catch (_) {
      resolve(readLocalFallback().find((item) => item && item.id === id) || null);
    }
  });
}

export async function saveMyThing(
  record,
  { requestFolderPermission = false, skipDeviceSync = false, awaitDeviceSync = false } = {}
) {
  if (!record || typeof record !== 'object') return null;
  const now = Date.now();
  const next = {
    ...record,
    id: record.id || `thing_${now}_${Math.random().toString(36).slice(2, 8)}`,
    name: String(record.name || 'Elemento').trim() || 'Elemento',
    kind: record.kind || 'object',
    summary: String(record.summary || ''),
    previewDataUrl: record.previewDataUrl || null,
    createdAt: Number(record.createdAt) || now,
    updatedAt: Number(record.updatedAt) || now,
  };

  let saved = null;
  const db = await openMyThingsDb();
  if (!db) {
    const list = readLocalFallback().filter((item) => item && item.id !== next.id);
    list.unshift(next);
    writeLocalFallback(list);
    saved = next;
  } else {
    saved = await new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(next);
        tx.oncomplete = () => resolve(next);
        tx.onerror = () => {
          const list = readLocalFallback().filter((item) => item && item.id !== next.id);
          list.unshift(next);
          if (writeLocalFallback(list)) resolve(next);
          else reject(tx.error || new Error('No se pudo guardar en Mis Cosas'));
        };
      } catch (err) {
        reject(err);
      }
    });
  }

  if (saved && !skipDeviceSync) {
    const syncPromise = syncMyThingToDeviceFolder(saved, {
      requestPermission: requestFolderPermission,
    });
    if (awaitDeviceSync) {
      await syncPromise;
    } else {
      void syncPromise;
    }
  }
  return saved;
}

export async function renameMyThing(id, newName, options = {}) {
  const clean = String(newName || '').trim();
  if (!id || !clean) return null;
  const existing = await getMyThing(id);
  if (!existing) return null;
  return saveMyThing(
    {
      ...existing,
      name: clean,
      updatedAt: Date.now(),
    },
    options
  );
}

export async function deleteMyThing(
  id,
  { requestFolderPermission = false, skipDeviceSync = false } = {}
) {
  if (!id) return false;
  const db = await openMyThingsDb();
  let deleted = false;
  if (!db) {
    const prev = readLocalFallback();
    const next = prev.filter((item) => item && item.id !== id);
    writeLocalFallback(next);
    deleted = next.length !== prev.length;
  } else {
    deleted = await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }
  if (deleted && !skipDeviceSync) {
    void removeMyThingFromDeviceFolder(id, { requestPermission: requestFolderPermission });
  }
  return deleted;
}

export async function hydrateMyThingsFromDeviceFolder({ requestPermission = false } = {}) {
  const prefs = readStoragePreferences();
  if (prefs.mode !== 'folder') return { ok: false, skipped: true, imported: 0 };
  const handle = await getSavedDirectoryHandle();
  if (!handle) return { ok: false, skipped: true, imported: 0 };
  const perm = await verifyDirectoryPermission(handle, { request: requestPermission });
  if (perm !== 'granted') return { ok: false, permission: perm, imported: 0 };

  const folderItems = await readMyThingsFromDeviceFolder(handle);
  if (!folderItems.length) return { ok: true, imported: 0 };

  const localItems = await listMyThings();
  const byId = new Map(localItems.map((item) => [item.id, item]));
  let imported = 0;

  for (const fi of folderItems) {
    if (!fi || !fi.id) continue;
    const localMatch = byId.get(fi.id);
    if (!localMatch || (Number(fi.updatedAt) || 0) > (Number(localMatch.updatedAt) || 0)) {
      const saved = await saveMyThing(fi, { skipDeviceSync: true });
      if (saved) imported++;
    }
  }
  return { ok: true, imported };
}
