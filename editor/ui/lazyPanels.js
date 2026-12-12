import { viewport } from '../store.js';
import { syncAllRanges } from './rangeControls.js';
import { bindScrollbars } from './scrollbars.js';
import {
  applyLayoutConfigToDom,
  readLayoutConfig,
  getEffectiveStudioLayoutMode,
} from './layoutConfig.js';
import { readLanguagePreference, translateSubtree } from './languagePreferences.js';

const _mountedPanels = new Set();
const _pendingPanels = new Map();
const _binders = new Map();

/**
 * Registers a one-time initializer/binder callback for a lazy UI panel.
 * If the panel was already mounted before registration, the binder runs immediately.
 */
export function registerLazyPanelBinder(panelName, bindFn) {
  if (!panelName || typeof bindFn !== 'function') return;
  const list = _binders.get(panelName) || [];
  list.push(bindFn);
  _binders.set(panelName, list);
  if (_mountedPanels.has(panelName)) {
    try {
      bindFn();
    } catch (err) {
      console.error(`[lazyPanels] Error binding already-mounted panel "${panelName}":`, err);
    }
  }
}

export function isLazyPanelMounted(panelName) {
  if (_mountedPanels.has(panelName)) return true;
  const def = PANEL_DEFS[panelName];
  if (!def || typeof document === 'undefined') return false;
  return Boolean(def.sentinelId && document.getElementById(def.sentinelId));
}

function insertHtmlNodes(parent, html, { before = null } = {}) {
  if (!parent || !html || typeof document === 'undefined') return [];
  const tpl = document.createElement('template');
  tpl.innerHTML = html.trim();
  const nodes = Array.from(tpl.content.childNodes);
  const frag = tpl.content;
  if (before && before.parentNode === parent) {
    parent.insertBefore(frag, before);
  } else {
    parent.appendChild(frag);
  }
  return nodes.filter((n) => n && n.nodeType === 1);
}

function getViewportMountTarget() {
  const vp = typeof document !== 'undefined' ? document.getElementById('viewport-wrap') : null;
  if (!vp) return { parent: null, before: null };
  const before =
    document.getElementById('gizmo-xyz-panel') ||
    document.getElementById('undo-redo-bar') ||
    document.getElementById('bottom-dock') ||
    null;
  return { parent: vp, before };
}

function getMainMountTarget(beforeId = null) {
  if (typeof document === 'undefined') return { parent: null, before: null };
  const main =
    document.querySelector('main.workspace') ||
    document.querySelector('.workspace') ||
    document.querySelector('main');
  if (!main) return { parent: null, before: null };
  const before = beforeId ? document.getElementById(beforeId) : null;
  return { parent: main, before };
}

function getModalMountTarget() {
  if (typeof document === 'undefined') return { parent: null, before: null };
  const before = document.getElementById('drop-overlay') || document.getElementById('webgl-fallback') || null;
  return { parent: document.body, before };
}

const PANEL_DEFS = {
  edit: {
    sentinelId: 'edit-tool-bar',
    applyLayout: true,
    load: () => import('./templates/editModeTemplate.js'),
    mount: (mod) => {
      const vp = getViewportMountTarget();
      return insertHtmlNodes(vp.parent, mod.EDIT_MODE_HTML, { before: vp.before });
    },
  },
  sculpt: {
    sentinelId: 'sculpt-brush-bar',
    applyLayout: true,
    scrollbars: [{ selectors: '#sculpt-brush-bar', options: { axis: 'y' } }],
    load: () => import('./templates/sculptModeTemplate.js'),
    mount: (mod) => {
      const vp = getViewportMountTarget();
      return insertHtmlNodes(vp.parent, mod.SCULPT_MODE_HTML, { before: vp.before });
    },
  },
  paint: {
    sentinelId: 'paint-brush-bar',
    applyLayout: true,
    scrollbars: [{ selectors: '#paint-brush-bar', options: { axis: 'y' } }],
    load: () => import('./templates/paintModeTemplate.js'),
    mount: (mod) => {
      const roots = [];
      const vp = getViewportMountTarget();
      roots.push(...insertHtmlNodes(vp.parent, mod.PAINT_MODE_HTML, { before: vp.before }));
      const modals = getModalMountTarget();
      roots.push(...insertHtmlNodes(modals.parent, mod.PAINT_MODALS_HTML, { before: modals.before }));
      return roots;
    },
  },
  uv: {
    sentinelId: 'uv-editor-panel',
    applyLayout: false,
    load: () => import('./templates/uvEditorTemplate.js'),
    mount: (mod) => {
      const roots = [];
      const vp = typeof document !== 'undefined' ? document.getElementById('viewport-wrap') : null;
      roots.push(...insertHtmlNodes(vp, mod.UV_RESTORE_PILL_HTML));
      const main = getMainMountTarget('shader-split-resizer');
      roots.push(...insertHtmlNodes(main.parent, mod.UV_EDITOR_HTML, { before: main.before }));
      const modals = getModalMountTarget();
      roots.push(...insertHtmlNodes(modals.parent, mod.UV_MODALS_HTML, { before: modals.before }));
      return roots;
    },
  },
  rig: {
    sentinelId: 'rig-tool-bar',
    applyLayout: true,
    scrollbars: [
      { selectors: '#rig-tool-bar', options: { axis: 'y' } },
      { selectors: '#rig-weights-bar', options: { axis: 'y', showRail: false, touchPanAlways: true } },
    ],
    load: () => import('./templates/rigModeTemplate.js'),
    mount: (mod) => {
      const roots = [];
      const vp = getViewportMountTarget();
      roots.push(...insertHtmlNodes(vp.parent, mod.RIG_MODE_HTML, { before: vp.before }));
      const modals = getModalMountTarget();
      roots.push(...insertHtmlNodes(modals.parent, mod.RIG_MODALS_HTML, { before: modals.before }));
      return roots;
    },
  },
  animation: {
    sentinelId: 'anim-timeline',
    applyLayout: true,
    load: () => import('./templates/animationModeTemplate.js'),
    mount: (mod) => {
      const roots = [];
      const vp = typeof document !== 'undefined' ? document.getElementById('viewport-wrap') : null;
      const beforeTop = document.getElementById('btn-view-camera-quick') || null;
      roots.push(...insertHtmlNodes(vp, mod.ANIM_TOP_LEFT_HTML, { before: beforeTop }));
      const beforeTimeline =
        document.getElementById('undo-redo-bar') ||
        document.getElementById('bottom-dock') ||
        null;
      roots.push(...insertHtmlNodes(vp, mod.ANIM_TIMELINE_HTML, { before: beforeTimeline }));
      return roots;
    },
  },
  shader: {
    sentinelId: 'shader-editor-panel',
    applyLayout: false,
    load: () => import('./templates/shaderEditorTemplate.js'),
    mount: (mod) => {
      const roots = [];
      const vp = typeof document !== 'undefined' ? document.getElementById('viewport-wrap') : null;
      roots.push(...insertHtmlNodes(vp, mod.SHADER_RESTORE_PILL_HTML));
      const main = getMainMountTarget();
      roots.push(...insertHtmlNodes(main.parent, mod.SHADER_EDITOR_HTML, { before: main.before }));
      const modals = getModalMountTarget();
      roots.push(...insertHtmlNodes(modals.parent, mod.SHADER_MODALS_HTML, { before: modals.before }));
      return roots;
    },
  },
  renderPreviewModal: {
    sentinelId: 'render-preview-modal',
    applyLayout: false,
    load: () => import('./templates/renderPreviewModalTemplate.js'),
    mount: (mod) => {
      const modals = getModalMountTarget();
      return insertHtmlNodes(modals.parent, mod.RENDER_PREVIEW_MODAL_HTML, { before: modals.before });
    },
  },
  exportModal: {
    sentinelId: 'export-options-modal',
    applyLayout: false,
    scrollbars: [
      { selectors: ['#export-options-modal .studio-modal-card', '#export-opt-anim-list'], options: { axis: 'y' } },
    ],
    load: () => import('./templates/exportModalTemplate.js'),
    mount: (mod) => {
      const modals = getModalMountTarget();
      return insertHtmlNodes(modals.parent, mod.EXPORT_MODAL_HTML, { before: modals.before });
    },
  },
  mediaModal: {
    sentinelId: 'media-editor-modal',
    applyLayout: false,
    scrollbars: [{ selectors: '#media-editor-modal .studio-modal-card', options: { axis: 'y' } }],
    load: () => import('./templates/mediaModalTemplate.js'),
    mount: (mod) => {
      const modals = getModalMountTarget();
      return insertHtmlNodes(modals.parent, mod.MEDIA_MODAL_HTML, { before: modals.before });
    },
  },
  saveMyThingModal: {
    sentinelId: 'save-my-thing-modal',
    applyLayout: false,
    scrollbars: [{ selectors: '#save-my-thing-modal .studio-modal-card', options: { axis: 'y' } }],
    load: () => import('./templates/saveMyThingModalTemplate.js'),
    mount: (mod) => {
      const modals = getModalMountTarget();
      return insertHtmlNodes(modals.parent, mod.SAVE_MY_THING_MODAL_HTML, { before: modals.before });
    },
  },
};

function runPanelPostMount(panelName, def, roots) {
  const activeLang = readLanguagePreference();
  for (const root of roots) {
    if (root) {
      syncAllRanges(root);
      if (activeLang === 'en') translateSubtree(root, activeLang);
    }
  }
  if (Array.isArray(def.scrollbars)) {
    for (const sb of def.scrollbars) {
      bindScrollbars(sb.selectors, sb.options);
    }
  }
  if (roots.some((r) => r?.classList?.contains('studio-modal'))) {
    bindScrollbars('.studio-modal-card', { axis: 'y' });
  }
  if (def.applyLayout) {
    applyLayoutConfigToDom(readLayoutConfig(getEffectiveStudioLayoutMode()), document, {
      isLayoutEditor: Boolean(viewport.isLayoutEditor),
    });
  }
  _mountedPanels.add(panelName);
  const list = _binders.get(panelName);
  if (list && list.length) {
    for (const fn of list) {
      try {
        fn();
      } catch (err) {
        console.error(`[lazyPanels] Error binding panel "${panelName}":`, err);
      }
    }
  }
}

/**
 * Ensures a lazy UI panel is loaded via dynamic import(), injected into the DOM,
 * synced with range/scrollbar/layout systems, and bound exactly once.
 */
export function ensureLazyPanel(panelName) {
  const def = PANEL_DEFS[panelName];
  if (!def) return Promise.resolve(false);
  if (_mountedPanels.has(panelName)) return Promise.resolve(true);
  if (typeof document === 'undefined') return Promise.resolve(false);
  if (def.sentinelId && document.getElementById(def.sentinelId)) {
    _mountedPanels.add(panelName);
    const list = _binders.get(panelName);
    if (list && list.length) {
      for (const fn of list) {
        try {
          fn();
        } catch (err) {
          console.error(`[lazyPanels] Error binding pre-existing panel "${panelName}":`, err);
        }
      }
    }
    return Promise.resolve(true);
  }
  if (_pendingPanels.has(panelName)) {
    return _pendingPanels.get(panelName);
  }
  const promise = def
    .load()
    .then((mod) => {
      if (_mountedPanels.has(panelName)) return true;
      const roots = def.sentinelId && document.getElementById(def.sentinelId) ? [] : def.mount(mod);
      runPanelPostMount(panelName, def, roots);
      return true;
    })
    .catch((err) => {
      console.error(`[lazyPanels] Failed to load panel "${panelName}":`, err);
      return false;
    })
    .finally(() => {
      _pendingPanels.delete(panelName);
    });
  _pendingPanels.set(panelName, promise);
  return promise;
}

export const MODE_LAYOUT_PANELS = Object.freeze([
  'edit',
  'sculpt',
  'paint',
  'rig',
  'animation',
]);

export function ensureAllModePanels() {
  return Promise.all(MODE_LAYOUT_PANELS.map((name) => ensureLazyPanel(name)));
}

export const LAZY_PANEL_NAMES = Object.freeze(Object.keys(PANEL_DEFS));
