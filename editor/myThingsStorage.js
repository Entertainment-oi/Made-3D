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

export async function saveMyThing(record) {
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
    updatedAt: now,
  };

  const db = await openMyThingsDb();
  if (!db) {
    const list = readLocalFallback().filter((item) => item && item.id !== next.id);
    list.unshift(next);
    writeLocalFallback(list);
    return next;
  }

  return new Promise((resolve, reject) => {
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

export async function renameMyThing(id, newName) {
  const clean = String(newName || '').trim();
  if (!id || !clean) return null;
  const existing = await getMyThing(id);
  if (!existing) return null;
  return saveMyThing({
    ...existing,
    name: clean,
    updatedAt: Date.now(),
  });
}

export async function deleteMyThing(id) {
  if (!id) return false;
  const db = await openMyThingsDb();
  if (!db) {
    const prev = readLocalFallback();
    const next = prev.filter((item) => item && item.id !== id);
    writeLocalFallback(next);
    return next.length !== prev.length;
  }

  return new Promise((resolve) => {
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
