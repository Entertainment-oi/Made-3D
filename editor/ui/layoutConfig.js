import { isCssLandscape90, isMobilePhoneDevice } from '../../src/core/viewportCoords.js';

export const LAYOUT_CONFIG_VERSION = 1;
export const LAYOUT_CONFIG_STORAGE_PREFIX = 'made3d_editor_layout_v1_';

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
    opacity: 1,
    labelMode: 'auto',
    hidden: false,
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
  for (const cid of LAYOUT_CONTAINERS) {
    containers[cid] = [...DEFAULT_LAYOUT_CONTAINERS[cid]];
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
    items,
  };
}

export function normalizeLayoutItemStyle(raw) {
  if (!raw || typeof raw !== 'object') return createDefaultItemStyle();
  const labelMode =
    raw.labelMode === 'show' || raw.labelMode === 'hide' ? raw.labelMode : 'auto';
  return {
    scale: Number(clamp(raw.scale, 0.65, 1.55, 1).toFixed(2)),
    opacity: Number(clamp(raw.opacity, 0.25, 1, 1).toFixed(2)),
    labelMode,
    hidden: Boolean(raw.hidden),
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

export function parseLayoutConfigJson(jsonText, fallbackMode = 'horizontal') {
  try {
    const parsed = JSON.parse(String(jsonText || ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, config: null, error: 'El JSON debe ser un objeto válido.' };
    }
    if (!parsed.containers && !parsed.gizmoDockPosition && !parsed.items) {
      return { ok: false, config: null, error: 'El JSON no contiene configuración de controles de Made3D.' };
    }
    return {
      ok: true,
      config: normalizeLayoutConfig(parsed, parsed.mode || fallbackMode),
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      config: null,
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
  { unifyMobileLandscapeUndoRedo = true, isLayoutEditor = false } = {}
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

  for (const cid of LAYOUT_CONTAINERS) {
    const container = containerMap[cid];
    if (!container) continue;
    const isTopbar = cid === 'topbar-left' || cid === 'topbar-right';
    const anchorSep = cid === 'bottom-dock' ? dockUndoSep : null;

    for (const itemId of cfg.containers[cid]) {
      const el = getLayoutItemElement(itemId, doc);
      if (!el) continue;

      el.classList.toggle('is-in-topbar', isTopbar);
      el.classList.toggle('is-in-dock', !isTopbar);
      el.dataset.layoutContainer = cid;

      const itemCfg = cfg.items[itemId] || createDefaultItemStyle();
      el.style?.setProperty('--le-scale', String(itemCfg.scale));
      el.style?.setProperty('--le-opacity', String(itemCfg.opacity));
      el.dataset.leLabel = itemCfg.labelMode;
      el.dataset.leHidden = itemCfg.hidden ? 'true' : 'false';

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

  const shouldUnifyUndo =
    !isLayoutEditor &&
    unifyMobileLandscapeUndoRedo &&
    doc.documentElement?.classList?.contains('is-mobile-landscape-90') &&
    cfg.gizmoDockPosition === 'bottom-center' &&
    isDefaultLayoutStructure(cfg);

  if (undoRedoBar && bottomDock) {
    if (shouldUnifyUndo && undoCount > 0) {
      if (dockUndoSep) dockUndoSep.hidden = false;
      bottomDock.appendChild(undoRedoBar);
      undoRedoBar.classList.remove('is-empty');
    } else {
      undoRedoBar.classList.toggle('is-empty', undoCount === 0);
    }
  }

  if (bottomDock) {
    const visibleDockItems = cfg.containers['bottom-dock'].filter((id) => {
      const el = getLayoutItemElement(id, doc);
      return el && el.dataset.leHidden !== 'true';
    }).length;
    bottomDock.classList.toggle('is-dock-empty', !isLayoutEditor && visibleDockItems === 0);
  }

  return cfg;
}
