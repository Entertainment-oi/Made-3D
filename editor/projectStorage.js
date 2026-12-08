import {
  syncProjectToDeviceFolder,
  removeProjectFromDeviceFolder,
} from './deviceStorage.js';

const DB_NAME = 'made3d_studio_db';
const DB_VERSION = 1;
const STORE_NAME = 'projects';
const ACTIVE_PROJECT_KEY = 'made3d_active_project_id';
const ACTIVE_BOXEL_PROJECT_KEY = 'made3d_active_boxel_project_id';

export function normalizeProjectEditorType(raw) {
  return String(raw || '').trim().toLowerCase() === 'boxel' ? 'boxel' : 'studio';
}

function resolveActiveProjectKey(editorType = 'studio') {
  return normalizeProjectEditorType(editorType) === 'boxel'
    ? ACTIVE_BOXEL_PROJECT_KEY
    : ACTIVE_PROJECT_KEY;
}

let _dbPromise = null;

function openDatabase() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no está disponible en este navegador.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
        store.createIndex('name', 'name', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('No se pudo abrir la base de datos de proyectos.'));
  });
  return _dbPromise;
}

export function generateProjectId(editorType = 'studio') {
  const prefix = normalizeProjectEditorType(editorType) === 'boxel' ? 'boxel' : 'proj';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function getActiveProjectId(editorType = 'studio') {
  try {
    return localStorage.getItem(resolveActiveProjectKey(editorType)) || '';
  } catch (_) {
    return '';
  }
}

export function setActiveProjectId(id, editorType = 'studio') {
  const key = resolveActiveProjectKey(editorType);
  try {
    if (id) localStorage.setItem(key, String(id));
    else localStorage.removeItem(key);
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

export async function listProjects({ editorType = null } = {}) {
  const db = await openDatabase();
  const targetType = editorType ? normalizeProjectEditorType(editorType) : null;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      let rows = Array.isArray(req.result) ? req.result : [];
      if (targetType) {
        rows = rows.filter((row) => normalizeProjectEditorType(row?.editorType) === targetType);
      }
      rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      resolve(rows);
    };
    req.onerror = () => reject(req.error || new Error('Error listando proyectos.'));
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

export async function saveProject(record, { requestFolderPermission = false, skipDeviceSync = false } = {}) {
  if (!record || !record.id) {
    throw new Error('El proyecto necesita un identificador válido.');
  }
  const db = await openDatabase();
  const now = Date.now();
  const editorType = normalizeProjectEditorType(record.editorType);
  const clean = {
    id: String(record.id),
    editorType,
    name: String(record.name || 'Proyecto sin título').trim() || 'Proyecto sin título',
    createdAt: Number(record.createdAt) || now,
    updatedAt: Number(record.updatedAt) || now,
    thumbnail: record.thumbnail || null,
    objectCount: Math.max(0, Number(record.objectCount) || 0),
    clipCount: Math.max(0, Number(record.clipCount) || 0),
    template: record.template || null,
    sceneData: record.sceneData || null,
    boxelData: editorType === 'boxel' ? record.boxelData || null : record.boxelData || null,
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
    void syncProjectToDeviceFolder(saved, { requestPermission: requestFolderPermission });
  }
  return saved;
}

export async function createProject({
  editorType = 'studio',
  id = '',
  name = '',
  thumbnail = null,
  sceneData = null,
  boxelData = null,
  objectCount = 0,
  clipCount = 0,
  template = null,
  requestFolderPermission = false,
} = {}) {
  const normalizedType = normalizeProjectEditorType(editorType);
  const resolvedId = id || generateProjectId(normalizedType);
  let finalName = String(name || '').trim();
  if (!finalName) {
    const existing = await listProjects({ editorType: normalizedType }).catch(() => []);
    finalName =
      normalizedType === 'boxel'
        ? `Boxel ${existing.length + 1}`
        : `Proyecto ${existing.length + 1}`;
  }
  const now = Date.now();
  return saveProject(
    {
      id: resolvedId,
      editorType: normalizedType,
      name: finalName,
      createdAt: now,
      updatedAt: now,
      thumbnail,
      objectCount,
      clipCount,
      template,
      sceneData,
      boxelData,
    },
    { requestFolderPermission }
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
  const editorType = normalizeProjectEditorType(existing.editorType);
  const now = Date.now();
  const cloneVal = (v) =>
    v
      ? typeof structuredClone === 'function'
        ? structuredClone(v)
        : JSON.parse(JSON.stringify(v))
      : null;
  return saveProject({
    ...existing,
    editorType,
    id: generateProjectId(editorType),
    name: `${existing.name} (copia)`,
    createdAt: now,
    updatedAt: now,
    sceneData: cloneVal(existing.sceneData),
    boxelData: cloneVal(existing.boxelData),
  });
}

export async function deleteProject(id) {
  if (!id) return false;
  const existing = await getProject(id).catch(() => null);
  const editorType = existing ? normalizeProjectEditorType(existing.editorType) : null;
  const db = await openDatabase();
  const deleted = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);
    req.onsuccess = () => {
      if (getActiveProjectId('studio') === id) {
        setActiveProjectId('', 'studio');
      }
      if (getActiveProjectId('boxel') === id) {
        setActiveProjectId('', 'boxel');
      }
      resolve(true);
    };
    req.onerror = () => reject(req.error || new Error('No se pudo eliminar el proyecto.'));
  });
  if (deleted) {
    void removeProjectFromDeviceFolder(id, { editorType });
  }
  return deleted;
}

export async function getStorageSummary({ editorType = null } = {}) {
  const projects = await listProjects({ editorType });
  let totalBytes = 0;
  for (const p of projects) totalBytes += Number(p.sizeBytes) || 0;
  return { count: projects.length, totalBytes };
}
