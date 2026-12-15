import { isCssLandscape90, isMobilePhoneDevice, getVisibleViewportSize } from '../../src/core/viewportCoords.js';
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

export const APP_WORKSPACES = Object.freeze([
  'pose',
  'modelar',
  'edicion',
  'pintar',
  'esqueleto',
  'animacion',
]);

export const APP_WORKSPACE_LABELS = Object.freeze({
  pose: 'General',
  modelar: 'Esculpido',
  edicion: 'Edición',
  pintar: 'Pintar',
  esqueleto: 'Esqueleto',
  animacion: 'Animación',
});

export const RIG_SUBMODES = Object.freeze(['fk', 'weights', 'ik']);

export const RIG_SUBMODE_LABELS = Object.freeze({
  fk: 'FK (Huesos)',
  weights: 'Pesos',
  ik: 'IK 2D',
});

export const MODE_LAYOUT_BAR_META = Object.freeze({
  'sculpt-brush-bar': {
    workspace: 'modelar',
    label: 'Pinceles de esculpido',
    shortLabel: 'Pinceles',
    longMenu: true,
    defaultAnchor: 'left',
    defaultOrient: 'vertical',
    supportsOrient: true,
    hideable: false,
    defaultItems: Object.freeze([
      'sculpt-tool-draw',
      'sculpt-tool-carve',
      'sculpt-tool-clay',
      'sculpt-tool-crease',
      'sculpt-tool-grab',
      'sculpt-tool-smooth',
      'sculpt-tool-inflate',
      'sculpt-tool-deflate',
      'sculpt-tool-flatten',
      'sculpt-tool-pinch',
    ]),
  },
  'sculpt-params-bar': {
    workspace: 'modelar',
    label: 'Radio, Fuerza y Opciones',
    shortLabel: 'Ajustes',
    longMenu: true,
    defaultAnchor: 'right',
    defaultOrient: 'vertical',
    supportsOrient: true,
    hideable: false,
    defaultItems: Object.freeze([
      'sculpt-param-radius',
      'sculpt-param-strength',
      'btn-sculpt-more',
    ]),
  },
  'edit-sel-bar': {
    workspace: 'edicion',
    label: 'Caras / Aristas / Vértices',
    shortLabel: 'Selección',
    longMenu: false,
    defaultAnchor: 'top-left',
    defaultOrient: 'horizontal',
    supportsOrient: true,
    hideable: false,
    defaultItems: Object.freeze([
      'edit-sel-face',
      'edit-sel-edge',
      'edit-sel-vertex',
    ]),
  },
  'edit-tool-bar': {
    workspace: 'edicion',
    label: 'Herramientas de edición',
    shortLabel: 'Edición',
    longMenu: true,
    defaultAnchor: 'left',
    defaultOrient: 'vertical',
    supportsOrient: true,
    hideable: false,
    defaultItems: Object.freeze([
      'btn-edit-extrude',
      'btn-edit-cut-toggle',
      'btn-edit-subdivide',
      'btn-edit-smooth-toggle',
      'btn-edit-merge-toggle',
      'btn-edit-more',
    ]),
  },
  'paint-top-left': {
    workspace: 'pintar',
    label: 'Menú de texturas',
    defaultAnchor: 'top-left',
    defaultOrient: 'horizontal',
    supportsOrient: false,
    isWidget: true,
    hideable: true,
    defaultItems: Object.freeze([]),
  },
  'paint-uv-card': {
    workspace: 'pintar',
    label: 'Vista previa UV',
    defaultAnchor: 'top-left',
    defaultOrient: 'horizontal',
    supportsOrient: false,
    isWidget: true,
    hideable: true,
    defaultItems: Object.freeze([]),
  },
  'paint-brush-bar': {
    workspace: 'pintar',
    label: 'Pinceles de pintura',
    shortLabel: 'Pinceles',
    longMenu: true,
    defaultAnchor: 'left',
    defaultOrient: 'vertical',
    supportsOrient: true,
    hideable: false,
    defaultItems: Object.freeze([
      'paint-tool-brush',
      'paint-tool-airbrush',
      'paint-tool-blur',
      'paint-tool-smudge',
      'paint-tool-fill',
      'paint-tool-eraser',
      'paint-tool-picker',
    ]),
  },
  'paint-params-bar': {
    workspace: 'pintar',
    label: 'Color, Radio y Opciones',
    shortLabel: 'Ajustes',
    longMenu: true,
    defaultAnchor: 'right',
    defaultOrient: 'vertical',
    supportsOrient: true,
    hideable: false,
    defaultItems: Object.freeze([
      'btn-paint-color',
      'paint-param-radius',
      'paint-param-strength',
      'btn-paint-more',
    ]),
  },
  'rig-tool-bar': {
    workspace: 'esqueleto',
    rigSub: 'fk',
    label: 'Herramientas FK',
    shortLabel: 'Huesos',
    longMenu: true,
    defaultAnchor: 'left',
    defaultOrient: 'vertical',
    supportsOrient: true,
    hideable: false,
    defaultItems: Object.freeze([
      'btn-rig-bone',
      'btn-rig-mirror',
      'btn-rig-magnet',
      'btn-rig-bind',
      'btn-rig-weights',
    ]),
  },
  'rig-weights-bar': {
    workspace: 'esqueleto',
    rigSub: 'weights',
    label: 'Pincel de pesos',
    shortLabel: 'Pesos',
    longMenu: true,
    defaultAnchor: 'right',
    defaultOrient: 'vertical',
    supportsOrient: true,
    hideable: false,
    defaultItems: Object.freeze([
      'rig-param-size',
      'rig-param-strength',
      'btn-rig-smooth-weights',
      'btn-rig-eraser',
    ]),
  },
  'rig-ik-bar': {
    workspace: 'esqueleto',
    rigSub: 'ik',
    label: 'Acciones IK 2D',
    shortLabel: 'IK 2D',
    longMenu: false,
    defaultAnchor: 'left',
    defaultOrient: 'vertical',
    supportsOrient: true,
    hideable: false,
    defaultItems: Object.freeze([
      'btn-ik-mirror',
      'btn-ik-accept',
      'btn-ik-cancel',
    ]),
  },
  'ik-view-gizmo': {
    workspace: 'esqueleto',
    rigSub: 'ik',
    label: 'Flechas de vista IK',
    defaultAnchor: 'top-right',
    defaultOrient: 'horizontal',
    supportsOrient: false,
    isWidget: true,
    hideable: true,
    defaultItems: Object.freeze([]),
  },
  'anim-top-left': {
    workspace: 'animacion',
    label: 'Menú animaciones (☰)',
    defaultAnchor: 'top-left',
    defaultOrient: 'horizontal',
    supportsOrient: false,
    isWidget: true,
    hideable: true,
    defaultItems: Object.freeze([]),
  },
  'anim-timeline': {
    workspace: 'animacion',
    label: 'Línea de tiempo',
    shortLabel: 'Tiempo',
    longMenu: true,
    defaultAnchor: 'bottom-center',
    defaultOrient: 'horizontal',
    supportsOrient: false,
    isTimeline: true,
    hideable: false,
    allowedAnchors: Object.freeze([
      'top-left',
      'top-center',
      'top-right',
      'bottom-left',
      'bottom-center',
      'bottom-right',
    ]),
    defaultItems: Object.freeze([
      'btn-tl-more',
      'btn-tl-curve',
      'btn-tl-zoom-out',
      'btn-tl-zoom-in',
      'btn-tl-zero',
      'btn-tl-prev-kf',
      'btn-tl-play',
      'btn-tl-next-kf',
      'btn-tl-keyframe',
    ]),
  },
});

export const ALL_MODE_BAR_IDS = Object.freeze(Object.keys(MODE_LAYOUT_BAR_META));

export const MODE_LAYOUT_ITEM_META = Object.freeze({
  // Esculpido
  'sculpt-tool-draw': { workspace: 'modelar', barId: 'sculpt-brush-bar', label: 'Dibujar' },
  'sculpt-tool-carve': { workspace: 'modelar', barId: 'sculpt-brush-bar', label: 'Hundir' },
  'sculpt-tool-clay': { workspace: 'modelar', barId: 'sculpt-brush-bar', label: 'Arcilla' },
  'sculpt-tool-crease': { workspace: 'modelar', barId: 'sculpt-brush-bar', label: 'Surco' },
  'sculpt-tool-grab': { workspace: 'modelar', barId: 'sculpt-brush-bar', label: 'Agarrar' },
  'sculpt-tool-smooth': { workspace: 'modelar', barId: 'sculpt-brush-bar', label: 'Suavizar' },
  'sculpt-tool-inflate': { workspace: 'modelar', barId: 'sculpt-brush-bar', label: 'Inflar' },
  'sculpt-tool-deflate': { workspace: 'modelar', barId: 'sculpt-brush-bar', label: 'Desinflar' },
  'sculpt-tool-flatten': { workspace: 'modelar', barId: 'sculpt-brush-bar', label: 'Aplanar' },
  'sculpt-tool-pinch': { workspace: 'modelar', barId: 'sculpt-brush-bar', label: 'Pellizcar' },
  'sculpt-param-radius': { workspace: 'modelar', barId: 'sculpt-params-bar', label: 'Slider Radio', isSlider: true },
  'sculpt-param-strength': { workspace: 'modelar', barId: 'sculpt-params-bar', label: 'Slider Fuerza', isSlider: true },
  'btn-sculpt-more': { workspace: 'modelar', barId: 'sculpt-params-bar', label: 'Opciones ⋯' },

  // Edición
  'edit-sel-face': { workspace: 'edicion', barId: 'edit-sel-bar', label: 'Caras' },
  'edit-sel-edge': { workspace: 'edicion', barId: 'edit-sel-bar', label: 'Aristas' },
  'edit-sel-vertex': { workspace: 'edicion', barId: 'edit-sel-bar', label: 'Vértices' },
  'btn-edit-extrude': { workspace: 'edicion', barId: 'edit-tool-bar', label: 'Extruir' },
  'btn-edit-cut-toggle': { workspace: 'edicion', barId: 'edit-tool-bar', label: 'Dividir' },
  'btn-edit-subdivide': { workspace: 'edicion', barId: 'edit-tool-bar', label: 'Div. ÷4' },
  'btn-edit-smooth-toggle': { workspace: 'edicion', barId: 'edit-tool-bar', label: 'Alisar' },
  'btn-edit-merge-toggle': { workspace: 'edicion', barId: 'edit-tool-bar', label: 'Fusionar' },
  'btn-edit-more': { workspace: 'edicion', barId: 'edit-tool-bar', label: 'Más herramientas ⋯' },

  // Pintar
  'paint-tool-brush': { workspace: 'pintar', barId: 'paint-brush-bar', label: 'Pincel' },
  'paint-tool-airbrush': { workspace: 'pintar', barId: 'paint-brush-bar', label: 'Spray' },
  'paint-tool-blur': { workspace: 'pintar', barId: 'paint-brush-bar', label: 'Difuminar' },
  'paint-tool-smudge': { workspace: 'pintar', barId: 'paint-brush-bar', label: 'Mezclar' },
  'paint-tool-fill': { workspace: 'pintar', barId: 'paint-brush-bar', label: 'Relleno' },
  'paint-tool-eraser': { workspace: 'pintar', barId: 'paint-brush-bar', label: 'Borrador' },
  'paint-tool-picker': { workspace: 'pintar', barId: 'paint-brush-bar', label: 'Gotero' },
  'btn-paint-color': { workspace: 'pintar', barId: 'paint-params-bar', label: 'Color' },
  'paint-param-radius': { workspace: 'pintar', barId: 'paint-params-bar', label: 'Slider Radio', isSlider: true },
  'paint-param-strength': { workspace: 'pintar', barId: 'paint-params-bar', label: 'Slider Opacidad', isSlider: true },
  'btn-paint-more': { workspace: 'pintar', barId: 'paint-params-bar', label: 'Opciones ⋯' },

  // Esqueleto
  'btn-rig-bone': { workspace: 'esqueleto', rigSub: 'fk', barId: 'rig-tool-bar', label: 'Hueso' },
  'btn-rig-mirror': { workspace: 'esqueleto', rigSub: 'fk', barId: 'rig-tool-bar', label: 'Espejo' },
  'btn-rig-magnet': { workspace: 'esqueleto', rigSub: 'fk', barId: 'rig-tool-bar', label: 'Imán' },
  'btn-rig-bind': { workspace: 'esqueleto', rigSub: 'fk', barId: 'rig-tool-bar', label: 'Fijar' },
  'btn-rig-weights': { workspace: 'esqueleto', rigSub: 'fk', barId: 'rig-tool-bar', label: 'Pesos' },
  'rig-param-size': { workspace: 'esqueleto', rigSub: 'weights', barId: 'rig-weights-bar', label: 'Slider Pincel', isSlider: true },
  'rig-param-strength': { workspace: 'esqueleto', rigSub: 'weights', barId: 'rig-weights-bar', label: 'Slider Fuerza', isSlider: true },
  'btn-rig-smooth-weights': { workspace: 'esqueleto', rigSub: 'weights', barId: 'rig-weights-bar', label: 'Suavizar pesos' },
  'btn-rig-eraser': { workspace: 'esqueleto', rigSub: 'weights', barId: 'rig-weights-bar', label: 'Borrar pesos' },
  'btn-ik-mirror': { workspace: 'esqueleto', rigSub: 'ik', barId: 'rig-ik-bar', label: 'Espejo IK' },
  'btn-ik-accept': { workspace: 'esqueleto', rigSub: 'ik', barId: 'rig-ik-bar', label: 'Aceptar IK' },
  'btn-ik-cancel': { workspace: 'esqueleto', rigSub: 'ik', barId: 'rig-ik-bar', label: 'Cancelar IK' },

  // Animación
  'btn-tl-more': { workspace: 'animacion', barId: 'anim-timeline', label: 'Ajustes ⋯' },
  'btn-tl-curve': { workspace: 'animacion', barId: 'anim-timeline', label: 'Curva' },
  'btn-tl-zoom-out': { workspace: 'animacion', barId: 'anim-timeline', label: 'Alejar −' },
  'btn-tl-zoom-in': { workspace: 'animacion', barId: 'anim-timeline', label: 'Acercar +' },
  'btn-tl-zero': { workspace: 'animacion', barId: 'anim-timeline', label: 'Inicio 0s' },
  'btn-tl-prev-kf': { workspace: 'animacion', barId: 'anim-timeline', label: 'Keyframe anterior' },
  'btn-tl-play': { workspace: 'animacion', barId: 'anim-timeline', label: 'Reproducir / Pausa' },
  'btn-tl-next-kf': { workspace: 'animacion', barId: 'anim-timeline', label: 'Keyframe siguiente' },
  'btn-tl-keyframe': { workspace: 'animacion', barId: 'anim-timeline', label: 'Insertar Keyframe', fixedOrder: true },
});

export const ALL_MODE_ITEM_IDS = Object.freeze(Object.keys(MODE_LAYOUT_ITEM_META));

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
    collapsible: 'auto',
    collapsed: false,
  };
}

export function createDefaultModeBarConfig(barId) {
  const meta = MODE_LAYOUT_BAR_META[barId];
  return {
    anchor: meta?.defaultAnchor || 'left',
    orientation: meta?.defaultOrient || 'vertical',
    scale: 1,
    opacity: 1,
    offsetX: 0,
    offsetY: 0,
    hidden: false,
    collapsible: 'auto',
    collapsed: false,
    items: meta ? [...meta.defaultItems] : [],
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
  const modeBars = {};
  for (const barId of ALL_MODE_BAR_IDS) {
    modeBars[barId] = createDefaultModeBarConfig(barId);
  }
  const modeItems = {};
  for (const itemId of ALL_MODE_ITEM_IDS) {
    modeItems[itemId] = createDefaultItemStyle();
  }
  return {
    version: LAYOUT_CONFIG_VERSION,
    mode: normalizeLayoutMode(mode),
    gizmoDockPosition: 'bottom-center',
    containers,
    containerStyles,
    items,
    modeBars,
    modeItems,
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
  const collapsible =
    raw.collapsible === 'on' || raw.collapsible === 'off' ? raw.collapsible : 'auto';
  return {
    scale: Number(clamp(raw.scale, 0.75, 1.35, 1).toFixed(2)),
    collapsible,
    collapsed: Boolean(raw.collapsed),
  };
}

export function normalizeModeBarConfig(barId, raw) {
  const meta = MODE_LAYOUT_BAR_META[barId];
  const def = createDefaultModeBarConfig(barId);
  if (!meta || !raw || typeof raw !== 'object') return def;

  const allowedAnchors = meta.allowedAnchors || LAYOUT_DOCK_POSITIONS;
  const anchor = allowedAnchors.includes(raw.anchor) ? raw.anchor : def.anchor;
  const orientation = meta.supportsOrient
    ? (raw.orientation === 'horizontal' || raw.orientation === 'vertical' ? raw.orientation : def.orientation)
    : def.orientation;

  const validSet = new Set(meta.defaultItems);
  const items = [];
  const seen = new Set();
  if (Array.isArray(raw.items)) {
    for (const id of raw.items) {
      if (typeof id !== 'string' || !validSet.has(id) || seen.has(id)) continue;
      if (MODE_LAYOUT_ITEM_META[id]?.fixedOrder) continue;
      seen.add(id);
      items.push(id);
    }
  }
  for (const id of meta.defaultItems) {
    if (seen.has(id)) continue;
    seen.add(id);
    items.push(id);
  }

  const collapsible =
    !meta.isWidget && (raw.collapsible === 'on' || raw.collapsible === 'off')
      ? raw.collapsible
      : 'auto';
  const collapsed = !meta.isWidget ? Boolean(raw.collapsed) : false;

  return {
    anchor,
    orientation,
    scale: Number(clamp(raw.scale, 0.7, 1.35, 1).toFixed(2)),
    opacity: Number(clamp(raw.opacity, 0.25, 1, 1).toFixed(2)),
    offsetX: Math.round(clamp(raw.offsetX, -140, 140, 0)),
    offsetY: Math.round(clamp(raw.offsetY, -140, 140, 0)),
    hidden: meta.hideable ? Boolean(raw.hidden) : false,
    collapsible,
    collapsed,
    items,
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
    const st = normalizeLayoutContainerStyle(rawContainerStyles[cid]);
    containerStyles[cid] =
      cid === 'bottom-dock' ? st : { scale: st.scale, collapsible: 'auto', collapsed: false };
  }

  const items = {};
  const rawItems = raw.items && typeof raw.items === 'object' ? raw.items : {};
  for (const id of ALL_LAYOUT_ITEM_IDS) {
    items[id] = normalizeLayoutItemStyle(rawItems[id]);
  }

  const modeBars = {};
  const rawModeBars = raw.modeBars && typeof raw.modeBars === 'object' ? raw.modeBars : {};
  for (const barId of ALL_MODE_BAR_IDS) {
    modeBars[barId] = normalizeModeBarConfig(barId, rawModeBars[barId]);
  }

  const modeItems = {};
  const rawModeItems = raw.modeItems && typeof raw.modeItems === 'object' ? raw.modeItems : {};
  for (const itemId of ALL_MODE_ITEM_IDS) {
    modeItems[itemId] = normalizeLayoutItemStyle(rawModeItems[itemId]);
  }

  return {
    version: LAYOUT_CONFIG_VERSION,
    mode,
    gizmoDockPosition,
    containers,
    containerStyles,
    items,
    modeBars,
    modeItems,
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
  const nextRaw = { ...current, ...patch };
  if (containerId !== 'bottom-dock') {
    nextRaw.collapsible = 'auto';
    nextRaw.collapsed = false;
  }
  cfg.containerStyles[containerId] = normalizeLayoutContainerStyle(nextRaw);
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
    const isHorizLayout = cfg.mode === 'horizontal';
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
    if (
      !rawCfg.containers &&
      !rawCfg.gizmoDockPosition &&
      !rawCfg.items &&
      !rawCfg.containerStyles &&
      !rawCfg.modeBars &&
      !rawCfg.modeItems
    ) {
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

export function getModeBarsForWorkspace(workspace, rigSubmode = null) {
  return ALL_MODE_BAR_IDS.filter((barId) => {
    const meta = MODE_LAYOUT_BAR_META[barId];
    if (!meta || meta.workspace !== workspace) return false;
    if (workspace === 'esqueleto' && rigSubmode && meta.rigSub) {
      return meta.rigSub === rigSubmode;
    }
    return true;
  });
}

export function getModeItemsForWorkspace(workspace, rigSubmode = null) {
  return ALL_MODE_ITEM_IDS.filter((itemId) => {
    const meta = MODE_LAYOUT_ITEM_META[itemId];
    if (!meta || meta.workspace !== workspace) return false;
    if (workspace === 'esqueleto' && rigSubmode && meta.rigSub) {
      return meta.rigSub === rigSubmode;
    }
    return true;
  });
}

export function findModeItemIndex(config, itemId) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  const meta = MODE_LAYOUT_ITEM_META[itemId];
  if (!meta) return null;
  const bar = cfg.modeBars?.[meta.barId];
  if (!bar) return null;
  const index = bar.items.indexOf(itemId);
  return index >= 0 ? { barId: meta.barId, index } : null;
}

export function updateModeBarConfig(config, barId, patch = {}) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  const meta = MODE_LAYOUT_BAR_META[barId];
  if (!meta) return cfg;
  const current = cfg.modeBars[barId] || createDefaultModeBarConfig(barId);
  const nextRaw = { ...current, ...patch };
  if (
    patch.anchor &&
    patch.orientation == null &&
    meta.supportsOrient &&
    patch.anchor !== current.anchor
  ) {
    nextRaw.orientation =
      patch.anchor === 'left' || patch.anchor === 'right' ? 'vertical' : 'horizontal';
  }
  cfg.modeBars[barId] = normalizeModeBarConfig(barId, nextRaw);
  return cfg;
}

export function resetModeBar(config, barId) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  if (!MODE_LAYOUT_BAR_META[barId]) return cfg;
  cfg.modeBars[barId] = createDefaultModeBarConfig(barId);
  return cfg;
}

const ANCHOR_HORIZONTAL_MIRROR = Object.freeze({
  'top-left': 'top-right',
  'top-right': 'top-left',
  left: 'right',
  right: 'left',
  'bottom-left': 'bottom-right',
  'bottom-right': 'bottom-left',
  'top-center': 'top-center',
  'bottom-center': 'bottom-center',
});

export function flipModeBarsSide(config, workspace, rigSubmode = null) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  const barIds = getModeBarsForWorkspace(workspace, rigSubmode);
  for (const barId of barIds) {
    const bar = cfg.modeBars[barId];
    if (!bar) continue;
    const nextAnchor = ANCHOR_HORIZONTAL_MIRROR[bar.anchor] || bar.anchor;
    const nextOffsetX = bar.offsetX ? -bar.offsetX : 0;
    cfg.modeBars[barId] = normalizeModeBarConfig(barId, {
      ...bar,
      anchor: nextAnchor,
      offsetX: nextOffsetX,
    });
  }
  return cfg;
}

export function moveModeItemToIndex(config, itemId, targetIndex = null) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  const meta = MODE_LAYOUT_ITEM_META[itemId];
  if (!meta || meta.fixedOrder) return cfg;
  const bar = cfg.modeBars[meta.barId];
  if (!bar) return cfg;

  const fixedTail = bar.items.filter((id) => MODE_LAYOUT_ITEM_META[id]?.fixedOrder);
  const movable = bar.items.filter((id) => !MODE_LAYOUT_ITEM_META[id]?.fixedOrder);
  const prevIndex = movable.indexOf(itemId);
  if (prevIndex < 0) return cfg;
  movable.splice(prevIndex, 1);

  let insertAt = targetIndex == null ? movable.length : Number(targetIndex);
  if (!Number.isFinite(insertAt)) insertAt = movable.length;
  if (insertAt > prevIndex) insertAt -= 1;
  insertAt = Math.max(0, Math.min(movable.length, Math.round(insertAt)));
  movable.splice(insertAt, 0, itemId);
  bar.items = [...movable, ...fixedTail];
  return cfg;
}

export function shiftModeItem(config, itemId, delta = 0) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  const meta = MODE_LAYOUT_ITEM_META[itemId];
  if (!meta || meta.fixedOrder) return cfg;
  const step = Number(delta) < 0 ? -1 : Number(delta) > 0 ? 1 : 0;
  if (!step) return cfg;
  const bar = cfg.modeBars[meta.barId];
  if (!bar) return cfg;
  const movableCount = bar.items.filter((id) => !MODE_LAYOUT_ITEM_META[id]?.fixedOrder).length;
  const idx = bar.items.indexOf(itemId);
  const nextIdx = idx + step;
  if (idx < 0 || nextIdx < 0 || nextIdx >= movableCount) return cfg;
  const tmp = bar.items[idx];
  bar.items[idx] = bar.items[nextIdx];
  bar.items[nextIdx] = tmp;
  return cfg;
}

export function updateModeItemStyle(config, itemId, patch = {}) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  if (!MODE_LAYOUT_ITEM_META[itemId]) return cfg;
  const current = cfg.modeItems[itemId] || createDefaultItemStyle();
  cfg.modeItems[itemId] = normalizeLayoutItemStyle({ ...current, ...patch });
  return cfg;
}

export function resetModeItem(config, itemId) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  const meta = MODE_LAYOUT_ITEM_META[itemId];
  if (!meta) return cfg;
  cfg.modeItems[itemId] = createDefaultItemStyle();
  if (!meta.fixedOrder) {
    const defIdx = MODE_LAYOUT_BAR_META[meta.barId]?.defaultItems?.indexOf(itemId) ?? -1;
    if (defIdx >= 0) {
      const bar = cfg.modeBars[meta.barId];
      const fixedTail = bar.items.filter((id) => MODE_LAYOUT_ITEM_META[id]?.fixedOrder);
      const movable = bar.items.filter((id) => !MODE_LAYOUT_ITEM_META[id]?.fixedOrder && id !== itemId);
      const insertAt = Math.max(0, Math.min(movable.length, defIdx));
      movable.splice(insertAt, 0, itemId);
      bar.items = [...movable, ...fixedTail];
    }
  }
  return cfg;
}

export function resetWorkspaceModeLayout(config, workspace, rigSubmode = null) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  if (workspace === 'pose') {
    const def = createDefaultLayoutConfig(cfg.mode);
    cfg.gizmoDockPosition = def.gizmoDockPosition;
    cfg.containers = def.containers;
    cfg.containerStyles = def.containerStyles;
    cfg.items = def.items;
    return cfg;
  }
  for (const barId of getModeBarsForWorkspace(workspace, rigSubmode)) {
    cfg.modeBars[barId] = createDefaultModeBarConfig(barId);
  }
  for (const itemId of getModeItemsForWorkspace(workspace, rigSubmode)) {
    cfg.modeItems[itemId] = createDefaultItemStyle();
  }
  return cfg;
}

export function isBarCollapsible(barId, config) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  if (barId === 'bottom-dock') {
    const st = cfg.containerStyles?.['bottom-dock'] || createDefaultContainerStyle();
    if (st.collapsible === 'on') return true;
    if (st.collapsible === 'off') return false;
    const pos = cfg.gizmoDockPosition || 'bottom-center';
    return pos.startsWith('top-') || pos === 'bottom-left' || pos === 'bottom-right';
  }
  const meta = MODE_LAYOUT_BAR_META[barId];
  if (!meta || meta.isWidget) return false;
  const barCfg = cfg.modeBars?.[barId] || createDefaultModeBarConfig(barId);
  if (barCfg.collapsible === 'on') return true;
  if (barCfg.collapsible === 'off') return false;
  const anchor = barCfg.anchor || meta.defaultAnchor;
  if (!meta.longMenu) return false;
  return anchor.startsWith('top-') || anchor === 'bottom-left' || anchor === 'bottom-right' || anchor !== meta.defaultAnchor;
}

export function countModeCustomizations(config, workspace = null) {
  const cfg = normalizeLayoutConfig(config, config?.mode);
  let changes = 0;
  for (const barId of ALL_MODE_BAR_IDS) {
    const meta = MODE_LAYOUT_BAR_META[barId];
    if (workspace && meta.workspace !== workspace) continue;
    const actual = cfg.modeBars[barId];
    const def = createDefaultModeBarConfig(barId);
    const itemsChanged =
      actual.items.length !== def.items.length ||
      actual.items.some((id, idx) => id !== def.items[idx]);
    if (
      actual.anchor !== def.anchor ||
      actual.orientation !== def.orientation ||
      actual.scale !== def.scale ||
      actual.opacity !== def.opacity ||
      actual.offsetX !== def.offsetX ||
      actual.offsetY !== def.offsetY ||
      actual.hidden !== def.hidden ||
      actual.collapsible !== def.collapsible ||
      actual.collapsed !== def.collapsed ||
      itemsChanged
    ) {
      changes += 1;
    }
  }
  for (const itemId of ALL_MODE_ITEM_IDS) {
    const meta = MODE_LAYOUT_ITEM_META[itemId];
    if (workspace && meta.workspace !== workspace) continue;
    const st = cfg.modeItems[itemId];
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
    const barStyle = cfg.containerStyles?.[cid];
    if (
      (barStyle?.scale ?? 1) !== 1 ||
      (cid === 'bottom-dock' && ((barStyle?.collapsible ?? 'auto') !== 'auto' || Boolean(barStyle?.collapsed)))
    ) {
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
  changes += countModeCustomizations(cfg);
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
  if (isCssLandscape90()) return 'horizontal';
  const vp = getVisibleViewportSize(window, typeof document !== 'undefined' ? document : null);
  const isLandscape =
    vp.width > 0 && vp.height > 0 ? !vp.isPortrait : window.innerWidth > window.innerHeight;
  return isLandscape ? 'horizontal' : 'vertical';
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

  const isHorizontalLayout = cfg.mode === 'horizontal';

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
    const dockStyle = cfg.containerStyles?.['bottom-dock'] || createDefaultContainerStyle();
    syncCollapsibleBarDom(
      bottomDock,
      {
        barId: 'bottom-dock',
        shortLabel: 'Gizmo',
        collapsible: isBarCollapsible('bottom-dock', cfg),
        defaultCollapsed: Boolean(dockStyle.collapsed),
        isRightSide: String(cfg.gizmoDockPosition || '').endsWith('-right') || cfg.gizmoDockPosition === 'right',
        isVertical: isDockVertical,
        isTimeline: false,
      },
      doc
    );
  }

  applyModeLayoutsToDom(cfg, doc, { isLayoutEditor });

  return cfg;
}

function syncCollapsibleBarDom(
  barEl,
  { barId, shortLabel, collapsible, defaultCollapsed, isRightSide, isVertical, isTimeline },
  doc
) {
  if (!barEl) return;
  const canQuery = typeof barEl.querySelector === 'function';
  const canCreate = typeof doc?.createElement === 'function';
  let btn = canQuery
    ? barEl.querySelector(':scope > .le-bar-collapse-btn, .anim-tl-right > .le-bar-collapse-btn')
    : null;

  if (!collapsible) {
    if (btn && typeof btn.remove === 'function') btn.remove();
    if (barEl.dataset) {
      delete barEl.dataset.leCollapsible;
      delete barEl.dataset.leCollapsed;
      delete barEl.dataset.leDefaultCollapsed;
    }
    barEl.classList?.remove('is-bar-collapsed');
    return;
  }

  if (barEl.dataset) {
    barEl.dataset.leCollapsible = 'true';
    const defStr = defaultCollapsed ? 'true' : 'false';
    if (
      barEl.dataset.leDefaultCollapsed !== defStr ||
      barEl.dataset.leCollapsed === undefined
    ) {
      barEl.dataset.leDefaultCollapsed = defStr;
      barEl.dataset.leCollapsed = defStr;
    }
  }
  const isCollapsed = barEl.dataset?.leCollapsed === 'true';
  barEl.classList?.toggle('is-bar-collapsed', isCollapsed);

  if (!canCreate || !canQuery) return;

  if (!btn) {
    btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'le-bar-collapse-btn';
    btn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M6 9l6 6 6-6"/>' +
      '</svg>' +
      '<span class="le-bar-collapse-label"></span>';
  }
  if (btn.dataset) {
    btn.dataset.leCollapseTarget = barId;
  }
  const labelSpan = typeof btn.querySelector === 'function' ? btn.querySelector('.le-bar-collapse-label') : null;
  if (labelSpan) labelSpan.textContent = shortLabel || 'Menú';

  const actionText = isCollapsed ? `Expandir ${shortLabel || 'menú'}` : `Contraer ${shortLabel || 'menú'}`;
  btn.setAttribute?.('aria-expanded', isCollapsed ? 'false' : 'true');
  btn.title = actionText;
  btn.setAttribute?.('aria-label', actionText);

  if (isTimeline) {
    const rightZone = barEl.querySelector('.anim-tl-header .anim-tl-right');
    if (rightZone && typeof rightZone.appendChild === 'function') {
      if (btn.parentElement !== rightZone || rightZone.lastElementChild !== btn) {
        rightZone.appendChild(btn);
      }
    }
  } else if (isRightSide && !isVertical) {
    if (typeof barEl.appendChild === 'function') {
      barEl.appendChild(btn);
    }
  } else {
    const handle = barEl.querySelector(':scope > .le-dock-handle, :scope > .le-mode-bar-handle');
    const afterHandle = handle ? handle.nextElementSibling : barEl.firstElementChild;
    if (afterHandle && afterHandle !== btn && typeof barEl.insertBefore === 'function') {
      barEl.insertBefore(btn, afterHandle);
    } else if (!afterHandle && typeof barEl.appendChild === 'function') {
      barEl.appendChild(btn);
    }
  }

  if (btn.dataset && !btn.dataset.leCollapseBound && typeof btn.addEventListener === 'function') {
    btn.dataset.leCollapseBound = '1';
    btn.addEventListener('click', (e) => {
      e.preventDefault?.();
      e.stopPropagation?.();
      const nextCollapsed = barEl.dataset.leCollapsed !== 'true';
      barEl.dataset.leCollapsed = nextCollapsed ? 'true' : 'false';
      barEl.classList?.toggle('is-bar-collapsed', nextCollapsed);
      const nextText = nextCollapsed ? `Expandir ${shortLabel || 'menú'}` : `Contraer ${shortLabel || 'menú'}`;
      btn.setAttribute?.('aria-expanded', nextCollapsed ? 'false' : 'true');
      btn.title = nextText;
      btn.setAttribute?.('aria-label', nextText);
      if (nextCollapsed && typeof barEl.querySelectorAll === 'function') {
        barEl.querySelectorAll('.side-flyout, .cut-subbar, .tl-popover').forEach((pop) => {
          pop.hidden = true;
        });
      }
      if (!nextCollapsed && barId === 'anim-timeline' && typeof window !== 'undefined') {
        window.dispatchEvent(new Event('resize'));
      }
    });
  }
}

export function getModeBarElement(barId, doc = typeof document !== 'undefined' ? document : null) {
  if (!doc || !barId) return null;
  return (
    doc.querySelector?.(`[data-mode-bar-id="${barId}"]`) ||
    doc.getElementById?.(barId) ||
    null
  );
}

export function getModeItemElement(itemId, doc = typeof document !== 'undefined' ? document : null) {
  if (!doc || !itemId) return null;
  return (
    doc.querySelector?.(`[data-mode-item-id="${itemId}"]`) ||
    doc.getElementById?.(itemId) ||
    null
  );
}

export function getModeItemSlotElement(itemEl) {
  if (!itemEl) return null;
  if (typeof itemEl.closest === 'function') {
    const slot = itemEl.closest('.tool-slot, .tl-pop-anchor');
    if (slot) return slot;
  }
  return itemEl;
}

export function ensureModeLayoutIdsOnDom(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc || typeof doc.querySelector !== 'function') return;

  for (const barId of ALL_MODE_BAR_IDS) {
    const barEl = doc.getElementById?.(barId);
    if (barEl && barEl.dataset && !barEl.dataset.modeBarId) {
      barEl.dataset.modeBarId = barId;
    }
  }

  const tagSelector = (sel, itemId) => {
    const el = doc.querySelector(sel);
    if (el && el.dataset && !el.dataset.modeItemId) {
      el.dataset.modeItemId = itemId;
    }
  };

  const sculptBar = doc.getElementById?.('sculpt-brush-bar');
  sculptBar?.querySelectorAll?.('[data-sculpt-tool]')?.forEach((btn) => {
    const tool = btn.dataset?.sculptTool;
    if (tool && !btn.dataset.modeItemId) {
      btn.dataset.modeItemId = `sculpt-tool-${tool}`;
    }
  });

  const paintBar = doc.getElementById?.('paint-brush-bar');
  paintBar?.querySelectorAll?.('[data-paint-tool]')?.forEach((btn) => {
    const tool = btn.dataset?.paintTool;
    if (tool && !btn.dataset.modeItemId) {
      btn.dataset.modeItemId = `paint-tool-${tool}`;
    }
  });

  const editSelBar = doc.getElementById?.('edit-sel-bar');
  editSelBar?.querySelectorAll?.('[data-edit-sel]')?.forEach((btn) => {
    const sel = btn.dataset?.editSel;
    if (sel && !btn.dataset.modeItemId) {
      btn.dataset.modeItemId = `edit-sel-${sel}`;
    }
  });

  const tagSliderGroup = (inputId, itemId) => {
    const input = doc.getElementById?.(inputId);
    const group = typeof input?.closest === 'function' ? input.closest('.vslider-group') : null;
    if (group && group.dataset && !group.dataset.modeItemId) {
      group.dataset.modeItemId = itemId;
    }
  };

  tagSliderGroup('sculpt-radius', 'sculpt-param-radius');
  tagSliderGroup('sculpt-strength', 'sculpt-param-strength');
  tagSliderGroup('paint-radius', 'paint-param-radius');
  tagSliderGroup('paint-strength', 'paint-param-strength');
  tagSliderGroup('rig-brush-size', 'rig-param-size');
  tagSliderGroup('rig-brush-strength', 'rig-param-strength');

  for (const itemId of ALL_MODE_ITEM_IDS) {
    if (
      itemId.startsWith('sculpt-tool-') ||
      itemId.startsWith('paint-tool-') ||
      itemId.startsWith('edit-sel-') ||
      itemId.includes('-param-')
    ) {
      continue;
    }
    tagSelector(`#${itemId}`, itemId);
  }
}

export function applyModeLayoutsToDom(
  config,
  doc = typeof document !== 'undefined' ? document : null,
  { isLayoutEditor = false } = {}
) {
  if (!doc) return;
  ensureModeLayoutIdsOnDom(doc);
  const cfg = normalizeLayoutConfig(config, config?.mode);

  for (const barId of ALL_MODE_BAR_IDS) {
    const meta = MODE_LAYOUT_BAR_META[barId];
    const barEl = getModeBarElement(barId, doc);
    if (!barEl || !meta) continue;

    const barCfg = cfg.modeBars[barId] || createDefaultModeBarConfig(barId);
    const def = createDefaultModeBarConfig(barId);

    if (barEl.dataset) {
      barEl.dataset.modeBarId = barId;
      barEl.dataset.leBarHidden = barCfg.hidden ? 'true' : 'false';
    }

    barEl.style?.setProperty('--le-bar-scale', String(barCfg.scale));
    barEl.style?.setProperty('--le-bar-opacity', String(barCfg.opacity));
    barEl.style?.setProperty('--le-bar-ox', `${barCfg.offsetX}px`);
    barEl.style?.setProperty('--le-bar-oy', `${barCfg.offsetY}px`);

    const isDefaultPos =
      barCfg.anchor === def.anchor &&
      barCfg.orientation === def.orientation &&
      barCfg.offsetX === 0 &&
      barCfg.offsetY === 0;

    if (barEl.dataset) {
      if (isDefaultPos) {
        delete barEl.dataset.leBarPos;
        delete barEl.dataset.leBarOrient;
      } else {
        barEl.dataset.leBarPos = barCfg.anchor;
        barEl.dataset.leBarOrient = barCfg.orientation;
      }
      if (barCfg.scale !== 1) {
        barEl.dataset.leBarScaled = 'true';
      } else {
        delete barEl.dataset.leBarScaled;
      }
    }

    const isTimeline = Boolean(meta.isTimeline);
    const listTarget = isTimeline
      ? (typeof barEl.querySelector === 'function' ? barEl.querySelector('.anim-tl-controls-left') : null) || barEl
      : barEl;
    const tlSep = isTimeline && typeof listTarget.querySelector === 'function'
      ? listTarget.querySelector('.tl-sep')
      : null;

    const effectiveAxis = !isDefaultPos ? barCfg.orientation : meta.defaultOrient;
    const isVertAxis = effectiveAxis === 'vertical';

    for (const itemId of barCfg.items) {
      const itemEl = getModeItemElement(itemId, doc);
      if (!itemEl) continue;

      const itemCfg = cfg.modeItems[itemId] || createDefaultItemStyle();
      const itemMeta = MODE_LAYOUT_ITEM_META[itemId];
      const slotEl = getModeItemSlotElement(itemEl);

      itemEl.style?.setProperty('--le-scale', String(itemCfg.scale));
      itemEl.style?.setProperty('--le-btn-len', String(itemCfg.length ?? 1));
      itemEl.style?.setProperty('--le-opacity', String(itemCfg.opacity));

      if (itemEl.dataset) {
        itemEl.dataset.modeItemId = itemId;
        itemEl.dataset.leAxis = isVertAxis ? 'vertical' : 'horizontal';
        itemEl.dataset.leLabel = itemCfg.labelMode;
        itemEl.dataset.leHidden = itemCfg.hidden ? 'true' : 'false';
      }
      if (slotEl && slotEl !== itemEl && slotEl.dataset) {
        slotEl.dataset.leSlotHidden = itemCfg.hidden ? 'true' : 'false';
      }

      if (
        !itemMeta?.isSlider &&
        typeof doc.createElement === 'function' &&
        typeof itemEl.querySelector === 'function'
      ) {
        const nativeLabel = itemEl.querySelector(
          '.tool-mini-label, :scope > span:not(.le-auto-label):not(.brush-sub-corner):not(.paint-color-preview), .paint-uv-card-badge'
        );
        const existingAuto = itemEl.querySelector(':scope > .le-auto-label');
        if (!nativeLabel) {
          if (itemCfg.labelMode === 'show') {
            if (!existingAuto) {
              const span = doc.createElement('span');
              span.className = 'le-auto-label le-mode-auto-label';
              span.textContent = itemMeta?.label || itemId;
              itemEl.appendChild(span);
            } else {
              existingAuto.textContent = itemMeta?.label || itemId;
              existingAuto.hidden = false;
            }
          } else if (existingAuto) {
            existingAuto.remove();
          }
        }
      }

      if (itemMeta?.fixedOrder) continue;
      if (slotEl && typeof listTarget.appendChild === 'function') {
        listTarget.appendChild(slotEl);
      }
    }

    if (isTimeline && tlSep && typeof listTarget.insertBefore === 'function') {
      const zeroEl = getModeItemElement('btn-tl-zero', doc);
      const zeroSlot = getModeItemSlotElement(zeroEl);
      if (zeroSlot && zeroSlot.parentElement === listTarget && listTarget.firstElementChild !== zeroSlot) {
        listTarget.insertBefore(tlSep, zeroSlot);
        tlSep.hidden = false;
      } else {
        tlSep.hidden = true;
      }
    }

    if (isLayoutEditor && barEl.dataset && barCfg.hidden) {
      barEl.dataset.leBarEditorHidden = 'true';
    } else if (barEl.dataset) {
      delete barEl.dataset.leBarEditorHidden;
    }

    if (!meta.isWidget) {
      const anchor = barCfg.anchor || meta.defaultAnchor;
      syncCollapsibleBarDom(
        barEl,
        {
          barId,
          shortLabel: meta.shortLabel || meta.label,
          collapsible: isBarCollapsible(barId, cfg),
          defaultCollapsed: Boolean(barCfg.collapsed),
          isRightSide: anchor.endsWith('-right') || anchor === 'right',
          isVertical: isVertAxis,
          isTimeline,
        },
        doc
      );
    }
  }
}
