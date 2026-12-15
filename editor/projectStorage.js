import {
  syncProjectToDeviceFolder,
  removeProjectFromDeviceFolder,
} from './deviceStorage.js';

const DB_NAME = 'made3d_studio_db';
const DB_VERSION = 1;
const STORE_NAME = 'projects';
const ACTIVE_PROJECT_KEY = 'made3d_active_project_id';

const IDB_OPEN_TIMEOUT_MS = 4000;
const IDB_TX_TIMEOUT_MS = 4000;

let _dbPromise = null;

function openDatabase() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined' || !indexedDB || typeof indexedDB.open !== 'function') {
      _dbPromise = null;
      reject(new Error('IndexedDB no está disponible en este navegador.'));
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
      _dbPromise = null;
      reject(err);
    };
    if (typeof setTimeout === 'function') {
      timer = setTimeout(() => {
        fail(new Error('Tiempo de espera agotado al abrir la base de datos de proyectos.'));
      }, IDB_OPEN_TIMEOUT_MS);
      timer?.unref?.();
    }
    let req;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      fail(err || new Error('No se pudo abrir la base de datos de proyectos.'));
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
        store.createIndex('name', 'name', { unique: false });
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
          _dbPromise = null;
        };
        db.onclose = () => {
          _dbPromise = null;
        };
      }
      resolve(db);
    };
    req.onerror = () => fail(req.error || new Error('No se pudo abrir la base de datos de proyectos.'));
    req.onblocked = () => fail(new Error('La base de datos de proyectos está bloqueada por otra pestaña.'));
  });
  return _dbPromise;
}

export function warmProjectDatabase() {
  return openDatabase().catch(() => null);
}

export function generateProjectId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `proj_${crypto.randomUUID()}`;
  }
  return `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function getActiveProjectId() {
  try {
    return localStorage.getItem(ACTIVE_PROJECT_KEY) || '';
  } catch (_) {
    return '';
  }
}

export function setActiveProjectId(id) {
  try {
    if (id) localStorage.setItem(ACTIVE_PROJECT_KEY, String(id));
    else localStorage.removeItem(ACTIVE_PROJECT_KEY);
  } catch (_) {
    /* ignore */
  }
}

function estimateValueBytes(val, depth = 0) {
  if (val == null || depth > 24) return 4;
  if (typeof val === 'string') return val.length + 2;
  if (typeof val === 'number' || typeof val === 'boolean') return 8;
  if (ArrayBuffer.isView(val)) return val.byteLength || 0;
  if (Array.isArray(val)) {
    let sum = 16;
    for (let i = 0; i < val.length; i++) {
      sum += estimateValueBytes(val[i], depth + 1);
    }
    return sum;
  }
  if (typeof val === 'object') {
    let sum = 16;
    for (const k of Object.keys(val)) {
      sum += k.length + 4 + estimateValueBytes(val[k], depth + 1);
    }
    return sum;
  }
  return 8;
}

export function estimateProjectBytes(record) {
  try {
    return estimateValueBytes(record, 0);
  } catch (_) {
    return 0;
  }
}

export function formatBytes(bytes = 0) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatRelativeTime(timestamp) {
  const ts = Number(timestamp) || Date.now();
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'Justo ahora';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Hace ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Hace ${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Ayer';
  if (diffDays < 7) return `Hace ${diffDays} días`;
  try {
    return new Intl.DateTimeFormat('es', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(new Date(ts));
  } catch (_) {
    return new Date(ts).toLocaleDateString();
  }
}

export async function listProjects() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const finishOk = (rows) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      resolve(rows);
    };
    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      reject(err);
    };
    if (typeof setTimeout === 'function') {
      timer = setTimeout(() => {
        finishErr(new Error('Tiempo de espera agotado leyendo los proyectos.'));
      }, IDB_TX_TIMEOUT_MS);
      timer?.unref?.();
    }
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      tx.onerror = () => finishErr(tx.error || new Error('Error listando proyectos.'));
      tx.onabort = () => finishErr(tx.error || new Error('Transacción cancelada listando proyectos.'));
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (Array.isArray(req.result) ? req.result : []).filter(
          (row) => String(row?.editorType || '').trim().toLowerCase() !== 'boxel'
        );
        rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        finishOk(rows);
      };
      req.onerror = () => finishErr(req.error || new Error('Error listando proyectos.'));
    } catch (err) {
      _dbPromise = null;
      finishErr(err || new Error('Error listando proyectos.'));
    }
  });
}

export async function getProject(id) {
  if (!id) return null;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error || new Error('Error leyendo el proyecto.'));
  });
}

export async function saveProject(
  record,
  { requestFolderPermission = false, skipDeviceSync = false, awaitDeviceSync = false } = {}
) {
  if (!record || !record.id) {
    throw new Error('El proyecto necesita un identificador válido.');
  }
  const db = await openDatabase();
  const now = Date.now();
  const clean = {
    id: String(record.id),
    name: String(record.name || 'Proyecto sin título').trim() || 'Proyecto sin título',
    createdAt: Number(record.createdAt) || now,
    updatedAt: Number(record.updatedAt) || now,
    thumbnail: record.thumbnail || null,
    objectCount: Math.max(0, Number(record.objectCount) || 0),
    clipCount: Math.max(0, Number(record.clipCount) || 0),
    template: record.template || null,
    sceneData: record.sceneData || null,
    sizeBytes: 0,
  };
  clean.sizeBytes = estimateProjectBytes(clean);

  const saved = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(clean);
    req.onsuccess = () => resolve(clean);
    req.onerror = () => reject(req.error || new Error('No se pudo guardar el proyecto.'));
  });

  if (!skipDeviceSync) {
    const syncPromise = syncProjectToDeviceFolder(saved, { requestPermission: requestFolderPermission });
    if (awaitDeviceSync) {
      await syncPromise;
    } else {
      void syncPromise;
    }
  }
  return saved;
}

export async function createProject({
  id = '',
  name = '',
  thumbnail = null,
  sceneData = null,
  objectCount = 0,
  clipCount = 0,
  template = null,
  requestFolderPermission = false,
  awaitDeviceSync = false,
} = {}) {
  const resolvedId = id || generateProjectId();
  let finalName = String(name || '').trim();
  if (!finalName) {
    const existing = await listProjects().catch(() => []);
    finalName = `Proyecto ${existing.length + 1}`;
  }
  const now = Date.now();
  return saveProject(
    {
      id: resolvedId,
      name: finalName,
      createdAt: now,
      updatedAt: now,
      thumbnail,
      objectCount,
      clipCount,
      template,
      sceneData,
    },
    { requestFolderPermission, awaitDeviceSync }
  );
}

export async function renameProject(id, nextName) {
  const existing = await getProject(id);
  if (!existing) throw new Error('Proyecto no encontrado.');
  const trimmed = String(nextName || '').trim();
  if (!trimmed) throw new Error('El nombre no puede estar vacío.');
  return saveProject({
    ...existing,
    name: trimmed,
    updatedAt: Date.now(),
  });
}

export async function duplicateProject(id) {
  const existing = await getProject(id);
  if (!existing) throw new Error('Proyecto no encontrado.');
  const now = Date.now();
  const cloneScene = existing.sceneData
    ? typeof structuredClone === 'function'
      ? structuredClone(existing.sceneData)
      : JSON.parse(JSON.stringify(existing.sceneData))
    : null;
  return saveProject({
    ...existing,
    id: generateProjectId(),
    name: `${existing.name} (copia)`,
    createdAt: now,
    updatedAt: now,
    sceneData: cloneScene,
  });
}

export async function deleteProject(id) {
  if (!id) return false;
  const db = await openDatabase();
  const deleted = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);
    req.onsuccess = () => {
      if (getActiveProjectId() === id) {
        setActiveProjectId('');
      }
      resolve(true);
    };
    req.onerror = () => reject(req.error || new Error('No se pudo eliminar el proyecto.'));
  });
  if (deleted) {
    void removeProjectFromDeviceFolder(id);
  }
  return deleted;
}

export async function clearAllProjects({ clearDeviceFolder = true } = {}) {
  const existing = await listProjects().catch(() => []);
  const db = await openDatabase();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.clear();
    req.onsuccess = () => resolve(true);
    req.onerror = () => reject(req.error || new Error('No se pudieron borrar los proyectos.'));
  });
  setActiveProjectId('');

  let deviceFilesRemoved = 0;
  if (clearDeviceFolder && existing.length > 0) {
    for (const proj of existing) {
      if (!proj?.id) continue;
      try {
        const res = await removeProjectFromDeviceFolder(proj.id);
        if (res?.ok && Number.isFinite(res.removed)) {
          deviceFilesRemoved += res.removed;
        }
      } catch (_) {
        /* ignore individual device removal errors */
      }
    }
  }

  return { clearedCount: existing.length, deviceFilesRemoved };
}

export async function getStorageSummary() {
  const projects = await listProjects();
  let totalBytes = 0;
  for (const p of projects) totalBytes += Number(p.sizeBytes) || 0;
  return { count: projects.length, totalBytes };
}
