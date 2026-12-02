import { isCssLandscape90, isMobilePhoneDevice } from '../../src/core/viewportCoords.js';
import { scheduleControlsSyncToDeviceFolder } from '../deviceStorage.js';

export const LAYOUT_CONFIG_VERSION = 1;
export const LAYOUT_CONFIG_STORAGE_PREFIX = 'made3d_editor_layout_v1_';
export const LAYOUT_PROFILES_STORAGE_PREFIX = 'made3d_editor_profiles_v1_';

export const LAYOUT_CONTAINERS = Object.freeze([
  'topbar-left',
  'topbar-right',
  'bottom-dock',
  'undo-redo-bar',
]);

export const LAYOUT_DOCK_POSITIONS = Object.freeze([
  'top-left',
  'top-center',
  'top-right',
  'left',
  'right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
]);

export const LAYOUT_DOCK_POSITION_LABELS = Object.freeze({
  'top-left': 'Arriba · Izquierda',
  'top-center': 'Arriba · Centro',
  'top-right': 'Arriba · Derecha',
  left: 'Lateral · Izquierda',
  right: 'Lateral · Derecha',
  'bottom-left': 'Abajo · Izquierda',
  'bottom-center': 'Abajo · Centro',
  'bottom-right': 'Abajo · Derecha',
});

export const LAYOUT_CONTAINER_LABELS = Object.freeze({
  'topbar-left': 'Barra superior izquierda',
  'topbar-right': 'Barra superior derecha',
  'bottom-dock': 'Barra del Gizmo',
  'undo-redo-bar': 'Barra Deshacer / Rehacer',
});

export const DEFAULT_LAYOUT_CONTAINERS = Object.freeze({
  'topbar-left': Object.freeze([
    'btn-nav-projects',
    'btn-nav-scene',
    'btn-nav-object',
    'btn-nav-mode',
  ]),
  'topbar-right': Object.freeze([
    'btn-refresh-camera',
    'btn-quick-save-project',
    'btn-nav-settings',
    'btn-nav-outliner',
  ]),
  'bottom-dock': Object.freeze([
    'dock-mode-select',
    'dock-mode-translate',
    'dock-mode-rotate',
    'dock-mode-scale',
    'btn-dock-duplicate',
    'btn-toolbar-delete',
    'btn-reset-camera',
  ]),
  'undo-redo-bar': Object.freeze([
    'btn-undo',
    'btn-redo',
  ]),
});

export const LAYOUT_ITEM_META = Object.freeze({
  'btn-nav-projects': { label: 'Proyectos', defaultContainer: 'topbar-left' },
  'btn-nav-scene': { label: 'Escena', defaultContainer: 'topbar-left' },
  'btn-nav-object': { label: 'Objeto', defaultContainer: 'topbar-left' },
  'btn-nav-mode': { label: 'Modo', defaultContainer: 'topbar-left' },
  'btn-refresh-camera': { label: 'Refrescar cámara', defaultContainer: 'topbar-right' },
  'btn-quick-save-project': { label: 'Guardar', defaultContainer: 'topbar-right' },
  'btn-nav-settings': { label: 'Ajustes', defaultContainer: 'topbar-right' },
  'btn-nav-outliner': { label: 'Lista / Outliner', defaultContainer: 'topbar-right' },
  'dock-mode-select': { label: 'Cursor', defaultContainer: 'bottom-dock' },
  'dock-mode-translate': { label: 'Mover', defaultContainer: 'bottom-dock' },
  'dock-mode-rotate': { label: 'Rotar', defaultContainer: 'bottom-dock' },
  'dock-mode-scale': { label: 'Escalar', defaultContainer: 'bottom-dock' },
  'btn-dock-duplicate': { label: 'Copiar', defaultContainer: 'bottom-dock' },
  'btn-toolbar-delete': { label: 'Borrar', defaultContainer: 'bottom-dock' },
  'btn-reset-camera': { label: 'Centrar', defaultContainer: 'bottom-dock' },
  'btn-undo': { label: 'Deshacer', defaultContainer: 'undo-redo-bar' },
  'btn-redo': { label: 'Rehacer', defaultContainer: 'undo-redo-bar' },
});

export const ALL_LAYOUT_ITEM_IDS = Object.freeze(Object.keys(LAYOUT_ITEM_META));

export function createDefaultItemStyle() {
  return {
    scale: 1,
    length: 1,
    opacity: 1,
    labelMode: 'auto',
    hidden: false,
  };
}

export function createDefaultContainerStyle() {
  return {
    scale: 1,
  };
}

function clamp(n, min, max, fallback) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function normalizeLayoutMode(mode) {
  return mode === 'vertical' ? 'vertical' : 'horizontal';
}

export function getLayoutStorageKey(mode = 'horizontal') {
  return `${LAYOUT_CONFIG_STORAGE_PREFIX}${normalizeLayoutMode(mode)}`;
}

export function createDefaultLayoutConfig(mode = 'horizontal') {
  const containers = {};
  const containerStyles = {};
  for (const cid of LAYOUT_CONTAINERS) {
    containers[cid] = [...DEFAULT_LAYOUT_CONTAINERS[cid]];
    containerStyles[cid] = createDefaultContainerStyle();
  }
  const items = {};
  for (const id of ALL_LAYOUT_ITEM_IDS) {
    items[id] = createDefaultItemStyle();
  }
  return {
    version: LAYOUT_CONFIG_VERSION,
    mode: normalizeLayoutMode(mode),
    gizmoDockPosition: 'bottom-center',
    containers,
    containerStyles,
    items,
  };
}

export function normalizeLayoutItemStyle(raw) {
  if (!raw || typeof raw !== 'object') return createDefaultItemStyle();
  const labelMode =
    raw.labelMode === 'show' || raw.labelMode === 'hide' ? raw.labelMode : 'auto';
  return {
    scale: Number(clamp(raw.scale, 0.65, 1.55, 1).toFixed(2)),
    length: Number(clamp(raw.length, 0.7, 2.2, 1).toFixed(2)),
    opacity: Number(clamp(raw.opacity, 0.25, 1, 1).toFixed(2)),
    labelMode,
    hidden: Boolean(raw.hidden),
  };
}

export function normalizeLayoutContainerStyle(raw) {
  if (!raw || typeof raw !== 'object') return createDefaultContainerStyle();
  return {
    scale: Number(clamp(raw.scale, 0.75, 1.35, 1).toFixed(2)),
  };
}

export function normalizeLayoutConfig(raw, fallbackMode = 'horizontal') {
  const base = createDefaultLayoutConfig(fallbackMode);
  if (!raw || typeof raw !== 'object') return base;

  const mode = normalizeLayoutMode(raw.mode || fallbackMode);
  const gizmoDockPosition = LAYOUT_DOCK_POSITIONS.includes(raw.gizmoDockPosition)
    ? raw.gizmoDockPosition
    : base.gizmoDockPosition;

  const containers = {
    'topbar-left': [],
    'topbar-right': [],
    'bottom-dock': [],
    'undo-redo-bar': [],
  };
  const assigned = new Set();

  if (raw.containers && typeof raw.containers === 'object') {
    for (const cid of LAYOUT_CONTAINERS) {
      const list = Array.isArray(raw.containers[cid]) ? raw.containers[cid] : [];
      for (const itemId of list) {
        if (typeof itemId !== 'string') continue;
        if (!LAYOUT_ITEM_META[itemId] || assigned.has(itemId)) continue;
        assigned.add(itemId);
        containers[cid].push(itemId);
      }
    }
  }

  for (const cid of LAYOUT_CONTAINERS) {
    for (const itemId of DEFAULT_LAYOUT_CONTAINERS[cid]) {
      if (!assigned.has(itemId)) {
        assigned.add(itemId);
        containers[cid].push(itemId);
      }
    }
  }

  const containerStyles = {};
  const rawContainerStyles =
    raw.containerStyles && typeof raw.containerStyles === 'object' ? raw.containerStyles : {};
  for (const cid of LAYOUT_CONTAINERS) {
    containerStyles[cid] = normalizeLayoutContainerStyle(rawContainerStyles[cid]);
  }

  const items = {};
  const rawItems = raw.items && typeof raw.items === 'object' ? raw.items : {};
  for (const id of ALL_LAYOUT_ITEM_IDS) {
    items[id] = normalizeLayoutItemStyle(rawItems[id]);
  }

  return {
    version: LAYOUT_CONFIG_VERSION,
    mode,
    gizmoDockPosition,
    containers,
    containerStyles,
    items,
  };
}

export function findItemContainer(config, itemId) {
  const cfg = normalizeLayoutConfig(config);
  for (const cid of LAYOUT_CONTAINERS) {
    const idx = cfg.containers[cid].indexOf(itemId);
    if (idx >= 0) return { containerId: cid, index: idx };
  }
  return null;
}

export function moveLayoutItem(config, itemId, targetContainer, targetIndex = null) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  if (!LAYOUT_ITEM_META[itemId] || !LAYOUT_CONTAINERS.includes(targetContainer)) {
    return cfg;
  }

  let prevContainer = null;
  let prevIndex = -1;
  for (const cid of LAYOUT_CONTAINERS) {
    const idx = cfg.containers[cid].indexOf(itemId);
    if (idx >= 0) {
      prevContainer = cid;
      prevIndex = idx;
      cfg.containers[cid].splice(idx, 1);
      break;
    }
  }

  const targetList = cfg.containers[targetContainer];
  let insertAt = targetIndex == null ? targetList.length : Number(targetIndex);
  if (!Number.isFinite(insertAt)) insertAt = targetList.length;
  if (prevContainer === targetContainer && prevIndex >= 0 && insertAt > prevIndex) {
    insertAt -= 1;
  }
  insertAt = Math.max(0, Math.min(targetList.length, Math.round(insertAt)));
  targetList.splice(insertAt, 0, itemId);
  return cfg;
}

export function setGizmoDockPosition(config, position) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  if (LAYOUT_DOCK_POSITIONS.includes(position)) {
    cfg.gizmoDockPosition = position;
  }
  return cfg;
}

export function updateLayoutItemStyle(config, itemId, patch = {}) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  if (!LAYOUT_ITEM_META[itemId]) return cfg;
  const current = cfg.items[itemId] || createDefaultItemStyle();
  cfg.items[itemId] = normalizeLayoutItemStyle({ ...current, ...patch });
  return cfg;
}

export function updateLayoutContainerStyle(config, containerId, patch = {}) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  if (!LAYOUT_CONTAINERS.includes(containerId)) return cfg;
  const current = cfg.containerStyles?.[containerId] || createDefaultContainerStyle();
  cfg.containerStyles[containerId] = normalizeLayoutContainerStyle({ ...current, ...patch });
  return cfg;
}

export function resetLayoutContainer(config, containerId) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  if (!LAYOUT_CONTAINERS.includes(containerId)) return cfg;
  cfg.containerStyles[containerId] = createDefaultContainerStyle();
  return cfg;
}

export function shiftLayoutItemInContainer(config, itemId, delta = 0) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  const step = Number(delta) < 0 ? -1 : Number(delta) > 0 ? 1 : 0;
  if (!step) return cfg;
  const loc = findItemContainer(cfg, itemId);
  if (!loc) return cfg;
  const list = cfg.containers[loc.containerId];
  const nextIndex = loc.index + step;
  if (nextIndex < 0 || nextIndex >= list.length) return cfg;
  const tmp = list[loc.index];
  list[loc.index] = list[nextIndex];
  list[nextIndex] = tmp;
  return cfg;
}

export function isLayoutContainerVertical(config, containerId, doc = null) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  const pos = cfg.gizmoDockPosition;
  const isDockVertical = pos === 'left' || pos === 'right';
  if (containerId === 'bottom-dock') return isDockVertical;
  if (containerId === 'undo-redo-bar') {
    const isHorizLayout =
      cfg.mode === 'horizontal' ||
      Boolean(doc?.documentElement?.classList?.contains('is-mobile-landscape-90'));
    if (isHorizLayout && isDockVertical) return true;
  }
  return false;
}

export function createLayoutHistory({ maxEntries = 60 } = {}) {
  const undoStack = [];
  const redoStack = [];
  const snapshot = (cfg) => normalizeLayoutConfig(cfg, cfg?.mode);

  return {
    push(prevConfig, nextConfig) {
      const prevSnap = snapshot(prevConfig);
      const nextSnap = snapshot(nextConfig);
      if (JSON.stringify(prevSnap) === JSON.stringify(nextSnap)) return false;
      undoStack.push(prevSnap);
      if (undoStack.length > maxEntries) {
        undoStack.shift();
      }
      redoStack.length = 0;
      return true;
    },
    canUndo() {
      return undoStack.length > 0;
    },
    canRedo() {
      return redoStack.length > 0;
    },
    undo(currentConfig) {
      if (!undoStack.length) return null;
      const prev = undoStack.pop();
      redoStack.push(snapshot(currentConfig));
      return snapshot(prev);
    },
    redo(currentConfig) {
      if (!redoStack.length) return null;
      const next = redoStack.pop();
      undoStack.push(snapshot(currentConfig));
      return snapshot(next);
    },
    clear() {
      undoStack.length = 0;
      redoStack.length = 0;
    },
  };
}

export function resetLayoutItem(config, itemId) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  if (!LAYOUT_ITEM_META[itemId]) return cfg;
  cfg.items[itemId] = createDefaultItemStyle();
  const defContainer = LAYOUT_ITEM_META[itemId].defaultContainer;
  const defIndex = DEFAULT_LAYOUT_CONTAINERS[defContainer].indexOf(itemId);
  return moveLayoutItem(cfg, itemId, defContainer, defIndex);
}

export function serializeLayoutConfigJson(config) {
  const normalized = normalizeLayoutConfig(config, config?.mode);
  return JSON.stringify(normalized, null, 2);
}

export function serializeLayoutProfileJson(profile) {
  const mode = normalizeLayoutMode(profile?.config?.mode || profile?.mode);
  const payload = {
    version: LAYOUT_CONFIG_VERSION,
    name: String(profile?.name || 'Controles').trim() || 'Controles',
    mode,
    config: normalizeLayoutConfig(profile?.config, mode),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseLayoutConfigJson(jsonText, fallbackMode = 'horizontal') {
  try {
    const parsed = JSON.parse(String(jsonText || ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, config: null, name: null, error: 'El JSON debe ser un objeto válido.' };
    }
    const rawCfg =
      parsed.config && typeof parsed.config === 'object' && !Array.isArray(parsed.config)
        ? parsed.config
        : parsed;
    if (!rawCfg.containers && !rawCfg.gizmoDockPosition && !rawCfg.items && !rawCfg.containerStyles) {
      return {
        ok: false,
        config: null,
        name: null,
        error: 'El JSON no contiene configuración de controles de Made3D.',
      };
    }
    const mode = normalizeLayoutMode(rawCfg.mode || parsed.mode || fallbackMode);
    const importedName =
      typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim().slice(0, 48) : null;
    return {
      ok: true,
      config: normalizeLayoutConfig(rawCfg, mode),
      name: importedName,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      config: null,
      name: null,
      error: err?.message || 'Formato JSON inválido.',
    };
  }
}

export function readLayoutConfig(
  mode = 'horizontal',
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const normalizedMode = normalizeLayoutMode(mode);
  if (!storage) return createDefaultLayoutConfig(normalizedMode);
  try {
    const raw = storage.getItem(getLayoutStorageKey(normalizedMode));
    if (!raw) return createDefaultLayoutConfig(normalizedMode);
    return normalizeLayoutConfig(JSON.parse(raw), normalizedMode);
  } catch (_) {
    return createDefaultLayoutConfig(normalizedMode);
  }
}

export function writeLayoutConfig(
  config,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const normalized = normalizeLayoutConfig(config, config?.mode);
  if (storage) {
    try {
      storage.setItem(getLayoutStorageKey(normalized.mode), JSON.stringify(normalized));
    } catch (_) {
      /* ignore storage errors */
    }
  }
  return normalized;
}

export function resetLayoutConfig(
  mode = 'horizontal',
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const defaults = createDefaultLayoutConfig(mode);
  return writeLayoutConfig(defaults, storage);
}

export function getLayoutProfilesStorageKey(mode = 'horizontal') {
  return `${LAYOUT_PROFILES_STORAGE_PREFIX}${normalizeLayoutMode(mode)}`;
}

function generateProfileId() {
  return `prof_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function createDefaultProfile(mode = 'horizontal', configOverride = null) {
  const normalizedMode = normalizeLayoutMode(mode);
  return {
    id: `default-${normalizedMode}`,
    name: 'Predeterminado',
    isDefault: true,
    updatedAt: Date.now(),
    config: normalizeLayoutConfig(configOverride || createDefaultLayoutConfig(normalizedMode), normalizedMode),
  };
}

export function readLayoutProfiles(
  mode = 'horizontal',
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const normalizedMode = normalizeLayoutMode(mode);
  const fallbackStore = () => {
    const seed = createDefaultProfile(normalizedMode, readLayoutConfig(normalizedMode, storage));
    return { activeProfileId: seed.id, profiles: [seed] };
  };

  if (!storage) return fallbackStore();
  try {
    const raw = storage.getItem(getLayoutProfilesStorageKey(normalizedMode));
    if (!raw) {
      const seeded = fallbackStore();
      writeLayoutProfiles(normalizedMode, seeded, storage);
      return seeded;
    }
    const parsed = JSON.parse(raw);
    const listRaw = Array.isArray(parsed?.profiles) ? parsed.profiles : [];
    const seen = new Set();
    const profiles = [];
    for (const item of listRaw) {
      if (!item || typeof item !== 'object') continue;
      const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : generateProfileId();
      if (seen.has(id)) continue;
      seen.add(id);
      const name =
        typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 48) : 'Control personalizado';
      profiles.push({
        id,
        name,
        isDefault: Boolean(item.isDefault),
        updatedAt: Number(item.updatedAt) || Date.now(),
        config: normalizeLayoutConfig(item.config, normalizedMode),
      });
    }
    if (!profiles.length) {
      const seeded = fallbackStore();
      writeLayoutProfiles(normalizedMode, seeded, storage);
      return seeded;
    }
    const activeExists = profiles.some((p) => p.id === parsed?.activeProfileId);
    return {
      activeProfileId: activeExists ? parsed.activeProfileId : profiles[0].id,
      profiles,
    };
  } catch (_) {
    return fallbackStore();
  }
}

export function writeLayoutProfiles(
  mode = 'horizontal',
  store,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const normalizedMode = normalizeLayoutMode(mode);
  let profiles = Array.isArray(store?.profiles) ? store.profiles : [];
  if (!profiles.length) {
    profiles = [createDefaultProfile(normalizedMode)];
  }
  const normalizedProfiles = profiles.map((p, idx) => ({
    id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : generateProfileId(),
    name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 48) : `Control ${idx + 1}`,
    isDefault: Boolean(p.isDefault),
    updatedAt: Number(p.updatedAt) || Date.now(),
    config: normalizeLayoutConfig(p.config, normalizedMode),
  }));
  const active =
    normalizedProfiles.find((p) => p.id === store?.activeProfileId) || normalizedProfiles[0];
  const nextStore = {
    activeProfileId: active.id,
    profiles: normalizedProfiles,
  };
  if (storage) {
    try {
      storage.setItem(getLayoutProfilesStorageKey(normalizedMode), JSON.stringify(nextStore));
    } catch (_) {
      /* ignore */
    }
    if (typeof window !== 'undefined' && typeof localStorage !== 'undefined' && storage === localStorage) {
      scheduleControlsSyncToDeviceFolder(normalizedMode, nextStore);
    }
  }
  writeLayoutConfig(active.config, storage);
  return nextStore;
}

export function getLayoutProfileById(
  mode = 'horizontal',
  profileId = '',
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const store = readLayoutProfiles(mode, storage);
  const found = profileId ? store.profiles.find((p) => p.id === profileId) : null;
  return found || store.profiles.find((p) => p.id === store.activeProfileId) || store.profiles[0];
}

export function setActiveLayoutProfile(
  mode = 'horizontal',
  profileId,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const store = readLayoutProfiles(mode, storage);
  if (!store.profiles.some((p) => p.id === profileId)) return store;
  return writeLayoutProfiles(mode, { ...store, activeProfileId: profileId }, storage);
}

export function createLayoutProfile(
  mode = 'horizontal',
  { name = '', config = null, activate = true } = {},
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const normalizedMode = normalizeLayoutMode(mode);
  const store = readLayoutProfiles(normalizedMode, storage);
  const cleanName =
    String(name || '').trim().slice(0, 48) || `Mi diseño ${store.profiles.length + 1}`;
  const profile = {
    id: generateProfileId(),
    name: cleanName,
    isDefault: false,
    updatedAt: Date.now(),
    config: normalizeLayoutConfig(config || createDefaultLayoutConfig(normalizedMode), normalizedMode),
  };
  const nextStore = writeLayoutProfiles(
    normalizedMode,
    {
      activeProfileId: activate ? profile.id : store.activeProfileId,
      profiles: [...store.profiles, profile],
    },
    storage
  );
  return {
    store: nextStore,
    profile: nextStore.profiles.find((p) => p.id === profile.id) || profile,
  };
}

export function renameLayoutProfile(
  mode = 'horizontal',
  profileId,
  newName,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const store = readLayoutProfiles(mode, storage);
  const clean = String(newName || '').trim().slice(0, 48);
  if (!clean) return store;
  const profiles = store.profiles.map((p) =>
    p.id === profileId ? { ...p, name: clean, updatedAt: Date.now() } : p
  );
  return writeLayoutProfiles(mode, { ...store, profiles }, storage);
}

export function saveLayoutProfileConfig(
  mode = 'horizontal',
  profileId,
  nextConfig,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const normalizedMode = normalizeLayoutMode(mode);
  const store = readLayoutProfiles(normalizedMode, storage);
  const targetId = profileId || store.activeProfileId;
  let found = false;
  const profiles = store.profiles.map((p) => {
    if (p.id !== targetId) return p;
    found = true;
    return {
      ...p,
      updatedAt: Date.now(),
      config: normalizeLayoutConfig(nextConfig, normalizedMode),
    };
  });
  if (!found && profiles.length) {
    profiles[0] = {
      ...profiles[0],
      updatedAt: Date.now(),
      config: normalizeLayoutConfig(nextConfig, normalizedMode),
    };
  }
  return writeLayoutProfiles(normalizedMode, { ...store, profiles }, storage);
}

export function deleteLayoutProfile(
  mode = 'horizontal',
  profileId,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const normalizedMode = normalizeLayoutMode(mode);
  const store = readLayoutProfiles(normalizedMode, storage);
  const remaining = store.profiles.filter((p) => p.id !== profileId);
  if (!remaining.length) {
    return resetAllLayoutProfiles(normalizedMode, storage);
  }
  const activeProfileId = remaining.some((p) => p.id === store.activeProfileId)
    ? store.activeProfileId
    : remaining[0].id;
  return writeLayoutProfiles(normalizedMode, { activeProfileId, profiles: remaining }, storage);
}

export function resetAllLayoutProfiles(
  mode = 'horizontal',
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const normalizedMode = normalizeLayoutMode(mode);
  const def = createDefaultProfile(normalizedMode);
  return writeLayoutProfiles(
    normalizedMode,
    { activeProfileId: def.id, profiles: [def] },
    storage
  );
}

export function importLayoutProfileJson(
  mode = 'horizontal',
  jsonText,
  { name = '', activate = true } = {},
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const normalizedMode = normalizeLayoutMode(mode);
  const parsed = parseLayoutConfigJson(jsonText, normalizedMode);
  if (!parsed.ok) {
    return { ok: false, store: null, profile: null, error: parsed.error };
  }
  const finalName =
    String(name || '').trim() || parsed.name || `Importado (${normalizedMode === 'vertical' ? 'Vert.' : 'Horiz.'})`;
  const res = createLayoutProfile(
    normalizedMode,
    { name: finalName, config: { ...parsed.config, mode: normalizedMode }, activate },
    storage
  );
  return { ok: true, store: res.store, profile: res.profile, error: null };
}

export function countLayoutCustomizations(config) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  let changes = 0;
  if (cfg.gizmoDockPosition !== 'bottom-center') changes += 1;
  for (const cid of LAYOUT_CONTAINERS) {
    const actual = cfg.containers[cid];
    const expected = DEFAULT_LAYOUT_CONTAINERS[cid];
    if (actual.length !== expected.length || actual.some((id, idx) => id !== expected[idx])) {
      changes += 1;
    }
    if ((cfg.containerStyles?.[cid]?.scale ?? 1) !== 1) {
      changes += 1;
    }
  }
  for (const id of ALL_LAYOUT_ITEM_IDS) {
    const st = cfg.items[id];
    if (
      st.hidden ||
      st.scale !== 1 ||
      st.length !== 1 ||
      st.opacity !== 1 ||
      st.labelMode !== 'auto'
    ) {
      changes += 1;
    }
  }
  return changes;
}

export function isDefaultLayoutStructure(config) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  if (cfg.gizmoDockPosition !== 'bottom-center') return false;
  for (const cid of LAYOUT_CONTAINERS) {
    const actual = cfg.containers[cid];
    const expected = DEFAULT_LAYOUT_CONTAINERS[cid];
    if (actual.length !== expected.length) return false;
    for (let i = 0; i < expected.length; i++) {
      if (actual[i] !== expected[i]) return false;
    }
  }
  return true;
}

export function getEffectiveStudioLayoutMode() {
  if (!isMobilePhoneDevice()) return 'horizontal';
  if (typeof window === 'undefined') return 'vertical';
  if (isCssLandscape90() || window.innerWidth > window.innerHeight) {
    return 'horizontal';
  }
  return 'vertical';
}

export function ensureLayoutIdsOnDom(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc) return;
  const dock = doc.getElementById('bottom-dock');
  if (dock) {
    const map = {
      select: 'dock-mode-select',
      translate: 'dock-mode-translate',
      rotate: 'dock-mode-rotate',
      scale: 'dock-mode-scale',
    };
    dock.querySelectorAll('.seg-btn[data-mode]').forEach((btn) => {
      const mode = btn.dataset?.mode;
      if (mode && map[mode] && !btn.dataset.layoutId) {
        btn.dataset.layoutId = map[mode];
      }
    });
  }
  for (const id of ALL_LAYOUT_ITEM_IDS) {
    if (id.startsWith('dock-mode-')) continue;
    const el = doc.getElementById(id);
    if (el && !el.dataset.layoutId) {
      el.dataset.layoutId = id;
    }
  }
}

export function getLayoutItemElement(itemId, doc = typeof document !== 'undefined' ? document : null) {
  if (!doc || !itemId) return null;
  return (
    doc.querySelector(`[data-layout-id="${itemId}"]`) ||
    doc.getElementById(itemId) ||
    null
  );
}

export function applyLayoutConfigToDom(
  config,
  doc = typeof document !== 'undefined' ? document : null,
  { unifyHorizontalUndoRedo = true, unifyMobileLandscapeUndoRedo = true, isLayoutEditor = false } = {}
) {
  if (!doc) return normalizeLayoutConfig(config);
  ensureLayoutIdsOnDom(doc);
  const cfg = normalizeLayoutConfig(config, config?.mode);

  const topbarLeft = doc.getElementById('topbar-left') || doc.querySelector('.topbar-left');
  const topbarRight = doc.getElementById('topbar-right') || doc.querySelector('.topbar-right');
  const bottomDock = doc.getElementById('bottom-dock');
  const undoRedoBar = doc.getElementById('undo-redo-bar');
  const dockUndoSep = doc.getElementById('dock-undo-sep');

  const containerMap = {
    'topbar-left': topbarLeft,
    'topbar-right': topbarRight,
    'bottom-dock': bottomDock,
    'undo-redo-bar': undoRedoBar,
  };

  // Ensure undoRedoBar sits directly in workspace (not nested inside bottomDock) before arranging
  if (
    undoRedoBar &&
    bottomDock &&
    undoRedoBar.parentElement === bottomDock &&
    bottomDock.parentElement
  ) {
    bottomDock.parentElement.insertBefore(undoRedoBar, bottomDock);
  }
  if (dockUndoSep) dockUndoSep.hidden = true;

  if (bottomDock) {
    bottomDock.dataset.dockPos = cfg.gizmoDockPosition;
    bottomDock.querySelectorAll(':scope > .dock-group, :scope > .dock-sep').forEach((el) => {
      el.hidden = true;
    });
  }

  const isHorizontalLayout =
    cfg.mode === 'horizontal' ||
    Boolean(doc.documentElement?.classList?.contains('is-mobile-landscape-90'));

  const shouldUnifyUndo =
    unifyHorizontalUndoRedo &&
    unifyMobileLandscapeUndoRedo &&
    isHorizontalLayout;

  const isDockVertical =
    cfg.gizmoDockPosition === 'left' || cfg.gizmoDockPosition === 'right';

  const dockBarScale = cfg.containerStyles?.['bottom-dock']?.scale ?? 1;

  for (const cid of LAYOUT_CONTAINERS) {
    const container = containerMap[cid];
    if (!container) continue;
    const isTopbar = cid === 'topbar-left' || cid === 'topbar-right';
    const anchorSep = cid === 'bottom-dock' ? dockUndoSep : null;
    const rawBarScale = cfg.containerStyles?.[cid]?.scale ?? 1;
    const effectiveBarScale =
      cid === 'undo-redo-bar' && shouldUnifyUndo && rawBarScale === 1
        ? dockBarScale
        : rawBarScale;
    const isVerticalBar =
      (cid === 'bottom-dock' && isDockVertical) ||
      (cid === 'undo-redo-bar' && shouldUnifyUndo && isDockVertical);

    container.style?.setProperty('--le-bar-scale', String(effectiveBarScale));
    if (container.dataset) {
      container.dataset.leOrientation = isVerticalBar ? 'vertical' : 'horizontal';
    }

    for (const itemId of cfg.containers[cid]) {
      const el = getLayoutItemElement(itemId, doc);
      if (!el) continue;

      el.classList.toggle('is-in-topbar', isTopbar);
      el.classList.toggle('is-in-dock', !isTopbar);
      el.dataset.layoutContainer = cid;

      const itemCfg = cfg.items[itemId] || createDefaultItemStyle();
      el.style?.setProperty('--le-scale', String(itemCfg.scale));
      el.style?.setProperty('--le-btn-len', String(itemCfg.length ?? 1));
      el.style?.setProperty('--le-opacity', String(itemCfg.opacity));
      el.dataset.leAxis = isVerticalBar ? 'vertical' : 'horizontal';
      el.dataset.leLabel = itemCfg.labelMode;
      el.dataset.leHidden = itemCfg.hidden ? 'true' : 'false';

      if (typeof doc.createElement === 'function' && typeof el.querySelector === 'function') {
        const nativeLabel = el.querySelector(
          '.dock-label:not(.le-auto-label), .projects-nav-label, :scope > span:not(.chev-icon):not(.le-auto-label)'
        );
        const existingAuto = el.querySelector(':scope > .le-auto-label');
        if (!nativeLabel) {
          if (itemCfg.labelMode === 'show') {
            if (!existingAuto) {
              const span = doc.createElement('span');
              span.className = 'dock-label le-auto-label';
              span.textContent = LAYOUT_ITEM_META[itemId]?.label || itemId;
              el.appendChild(span);
            } else {
              existingAuto.textContent = LAYOUT_ITEM_META[itemId]?.label || itemId;
              existingAuto.hidden = false;
            }
          } else if (existingAuto) {
            existingAuto.remove();
          }
        }
      }

      if (anchorSep && anchorSep.parentElement === container) {
        container.insertBefore(el, anchorSep);
      } else {
        container.appendChild(el);
      }
    }
  }

  const undoCount = cfg.containers['undo-redo-bar'].filter((id) => {
    const el = getLayoutItemElement(id, doc);
    return el && el.dataset.leHidden !== 'true';
  }).length;

  const visibleDockItems = cfg.containers['bottom-dock'].filter((id) => {
    const el = getLayoutItemElement(id, doc);
    return el && el.dataset.leHidden !== 'true';
  }).length;

  const editorUndoCount = isLayoutEditor
    ? cfg.containers['undo-redo-bar'].filter((id) => Boolean(getLayoutItemElement(id, doc))).length
    : undoCount;

  const editorDockCount = isLayoutEditor
    ? cfg.containers['bottom-dock'].filter((id) => Boolean(getLayoutItemElement(id, doc))).length
    : visibleDockItems;

  if (undoRedoBar && bottomDock) {
    if (shouldUnifyUndo && (isLayoutEditor || undoCount > 0)) {
      if (dockUndoSep) {
        dockUndoSep.hidden = editorDockCount === 0 || editorUndoCount === 0;
      }
      bottomDock.appendChild(undoRedoBar);
      undoRedoBar.classList.remove('is-empty');
    } else {
      undoRedoBar.classList.toggle('is-empty', !isLayoutEditor && undoCount === 0);
    }
  }

  if (bottomDock) {
    const hasUnifiedUndo = Boolean(undoRedoBar && shouldUnifyUndo && undoCount > 0);
    bottomDock.classList.toggle('is-dock-empty', !isLayoutEditor && visibleDockItems === 0 && !hasUnifiedUndo);
  }

  return cfg;
}
