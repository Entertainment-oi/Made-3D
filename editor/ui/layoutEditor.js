import {
  clientToLocalPoint,
  clientToViewportPoint,
  getLogicalViewportSize,
  getLogicalSafeAreaInsets,
} from '../../made3d.module.js';
import { dom, setStatus, escapeHtml } from '../dom.js';
import { viewport, sceneStore, sculpt, edit, rig, paint } from '../store.js';
import { setSculptMode } from '../sculptController.js';
import { setEditMode } from '../editController.js';
import { setPaintMode } from '../paintController.js';
import { setRigMode, setRigLayoutSubmode } from '../rigController.js';
import { isIkSetupActive } from '../rig/ikSetup.js';
import { drawTimelineCanvas } from '../animationController.js';
import { syncAppModeUI, closeAllPopovers } from './popovers.js';
import { navigateWithPreload } from './pageTransition.js';
import { bindScrollbar } from './scrollbars.js';
import { bindRangeControls, syncAllRanges } from './rangeControls.js';
import {
  LAYOUT_CONTAINERS,
  LAYOUT_CONTAINER_LABELS,
  LAYOUT_DOCK_POSITIONS,
  LAYOUT_DOCK_POSITION_LABELS,
  LAYOUT_ITEM_META,
  ALL_LAYOUT_ITEM_IDS,
  APP_WORKSPACES,
  APP_WORKSPACE_LABELS,
  RIG_SUBMODES,
  RIG_SUBMODE_LABELS,
  MODE_LAYOUT_BAR_META,
  MODE_LAYOUT_ITEM_META,
  createDefaultItemStyle,
  createDefaultContainerStyle,
  createDefaultModeBarConfig,
  createDefaultLayoutConfig,
  normalizeLayoutConfig,
  getLayoutProfileById,
  saveLayoutProfileConfig,
  moveLayoutItem,
  shiftLayoutItemInContainer,
  setGizmoDockPosition,
  updateLayoutItemStyle,
  updateLayoutContainerStyle,
  resetLayoutItem,
  resetLayoutContainer,
  isLayoutContainerVertical,
  createLayoutHistory,
  findItemContainer,
  applyLayoutConfigToDom,
  getLayoutItemElement,
  getModeBarsForWorkspace,
  getModeItemsForWorkspace,
  findModeItemIndex,
  updateModeBarConfig,
  resetModeBar,
  flipModeBarsSide,
  moveModeItemToIndex,
  shiftModeItem,
  updateModeItemStyle,
  resetModeItem,
  resetWorkspaceModeLayout,
  isBarCollapsible,
  getModeBarElement,
  getModeItemElement,
  getModeItemSlotElement,
} from './layoutConfig.js';

const LONG_PRESS_MS = 420;
const DRAG_THRESHOLD_PX = 8;

const SNAP_GRID_CELLS = [
  { pos: 'top-left', label: 'Arriba Izq', arrow: '↖' },
  { pos: 'top-center', label: 'Arriba Centro', arrow: '↑' },
  { pos: 'top-right', label: 'Arriba Der', arrow: '↗' },
  { pos: 'left', label: 'Izquierda', arrow: '←' },
  { pos: null, label: 'Visor', arrow: '◇' },
  { pos: 'right', label: 'Derecha', arrow: '→' },
  { pos: 'bottom-left', label: 'Abajo Izq', arrow: '↙' },
  { pos: 'bottom-center', label: 'Abajo Centro', arrow: '↓' },
  { pos: 'bottom-right', label: 'Abajo Der', arrow: '↘' },
];

const WORKSPACE_SHORT_LABELS = {
  pose: 'General',
  modelar: 'Esculpido',
  edicion: 'Edición',
  pintar: 'Pintar',
  esqueleto: 'Esqueleto',
  animacion: 'Animación',
};

const RIG_SUB_SHORT_LABELS = {
  fk: 'FK',
  weights: 'Pesos',
  ik: 'IK 2D',
};

export function getLayoutEditorParams() {
  if (typeof window === 'undefined') return { mode: '', profileId: '' };
  try {
    const sp = new URLSearchParams(window.location.search);
    const val = sp.get('layoutEditor');
    const mode = val === 'horizontal' || val === 'vertical' ? val : '';
    const profileId = mode ? sp.get('profileId') || '' : '';
    return { mode, profileId };
  } catch (_) {
    return { mode: '', profileId: '' };
  }
}

export function getLayoutEditorMode() {
  return getLayoutEditorParams().mode;
}

function getLogicalPointInContainer(container, clientEvent) {
  const [lx, ly] = clientToLocalPoint(container, clientEvent);
  return { x: lx, y: ly };
}

function measureLogicalRect(el) {
  const rect = el.getBoundingClientRect();
  const tl = clientToViewportPoint({ clientX: rect.left, clientY: rect.top });
  const br = clientToViewportPoint({ clientX: rect.right, clientY: rect.bottom });
  const left = Math.min(tl.x, br.x);
  const right = Math.max(tl.x, br.x);
  const top = Math.min(tl.y, br.y);
  const bottom = Math.max(tl.y, br.y);
  return {
    left,
    top,
    right,
    bottom,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
    cx: (left + right) * 0.5,
    cy: (top + bottom) * 0.5,
  };
}

export function initLayoutEditor() {
  const { mode, profileId } = getLayoutEditorParams();
  if (!mode) return null;

  viewport.isLayoutEditor = true;
  if (viewport.gizmo) {
    viewport.gizmo.enabled = false;
  }

  document.documentElement.classList.add('is-layout-editor');
  document.documentElement.dataset.layoutEditorMode = mode;

  bindRangeControls();

  let activeProfile = getLayoutProfileById(mode, profileId);
  let config = activeProfile.config;
  const history = createLayoutHistory({ maxEntries: 60 });
  let sliderStartConfig = null;
  let activeTab = 'botones';
  let activeWorkspace = 'pose';
  let activeRigSub = 'fk';
  let selectedItemId = null;
  let selectedContainerId = 'bottom-dock';
  let selectedModeItemId = null;
  let selectedModeBarId = null;
  let suppressClickUntil = 0;
  let lastSandboxNoticeAt = 0;
  let resetConfirmArmed = false;
  let resetConfirmTimer = 0;

  const appShell = document.querySelector('.app-shell');
  const workspace = document.querySelector('.workspace');
  const topbarLeft = document.getElementById('topbar-left');
  const topbarRight = document.getElementById('topbar-right');
  const bottomDock = document.getElementById('bottom-dock');
  const undoRedoBar = document.getElementById('undo-redo-bar');

  const containerEls = {
    'topbar-left': topbarLeft,
    'topbar-right': topbarRight,
    'bottom-dock': bottomDock,
    'undo-redo-bar': undoRedoBar,
  };

  // Inject Dock Drag Handle
  let dockHandle = document.getElementById('le-dock-handle');
  if (!dockHandle && bottomDock) {
    dockHandle = document.createElement('button');
    dockHandle.type = 'button';
    dockHandle.id = 'le-dock-handle';
    dockHandle.className = 'le-dock-handle';
    dockHandle.title = 'Arrastra para mover toda la barra de lugar';
    dockHandle.innerHTML =
      '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
      '<circle cx="5" cy="4" r="1.25"/><circle cx="11" cy="4" r="1.25"/>' +
      '<circle cx="5" cy="8" r="1.25"/><circle cx="11" cy="8" r="1.25"/>' +
      '<circle cx="5" cy="12" r="1.25"/><circle cx="11" cy="12" r="1.25"/>' +
      '</svg><span>Barra</span>';
    bottomDock.insertBefore(dockHandle, bottomDock.firstChild);
  }

  const modeLabel = mode === 'vertical' ? 'Vertical' : 'Horizontal';

  // 8-zone Snap Overlay for moving #bottom-dock and mode bars/widgets
  const snapOverlay = document.createElement('div');
  snapOverlay.id = 'le-snap-overlay';
  snapOverlay.className = 'le-snap-overlay';
  snapOverlay.hidden = true;
  const snapZoneEls = new Map();
  for (const pos of LAYOUT_DOCK_POSITIONS) {
    const z = document.createElement('div');
    z.className = 'le-snap-zone';
    z.dataset.snapPos = pos;
    z.innerHTML = `<span>${LAYOUT_DOCK_POSITION_LABELS[pos]}</span>`;
    snapOverlay.appendChild(z);
    snapZoneEls.set(pos, z);
  }
  workspace?.appendChild(snapOverlay);

  // Floating Draggable Hamburger Button & Inspector Panel
  const fabBtn = document.createElement('button');
  fabBtn.type = 'button';
  fabBtn.id = 'le-fab-btn';
  fabBtn.className = 'le-fab-btn';
  fabBtn.setAttribute('aria-label', 'Abrir menú del editor de controles');
  fabBtn.setAttribute('aria-expanded', 'false');
  fabBtn.title = 'Menú del editor (arrastra para mover)';
  fabBtn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">' +
    '<path d="M4 7h16M4 12h16M4 17h16"/>' +
    '</svg>';

  const fabPanel = document.createElement('aside');
  fabPanel.id = 'le-fab-panel';
  fabPanel.className = 'le-fab-panel';
  fabPanel.setAttribute('aria-label', 'Configuración del editor de controles');
  fabPanel.hidden = true;
  fabPanel.innerHTML = `
    <div class="le-fab-head" id="le-fab-head">
      <div class="le-fab-title-wrap">
        <strong id="le-fab-profile-title">${escapeHtml(activeProfile.name)}</strong>
        <small id="le-fab-subtitle">Editor · ${modeLabel} · General</small>
      </div>
      <div class="le-fab-head-actions">
        <button type="button" id="le-editor-undo" class="le-head-icon-btn" title="Deshacer edición (Ctrl+Z)" aria-label="Deshacer edición" disabled>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <path d="M9 14L4 9l5-5" />
            <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
          </svg>
        </button>
        <button type="button" id="le-editor-redo" class="le-head-icon-btn" title="Rehacer edición (Ctrl+Y)" aria-label="Rehacer edición" disabled>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <path d="M15 14l5-5-5-5" />
            <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
          </svg>
        </button>
        <button type="button" id="le-fab-close" class="xyz-panel-close" aria-label="Cerrar menú">×</button>
      </div>
    </div>

    <div class="le-fab-mode-strip">
      <div class="le-fab-mode-row" role="group" aria-label="Modo de trabajo">
        ${APP_WORKSPACES.map(
          (ws) =>
            `<button type="button" class="le-mode-pill${ws === 'pose' ? ' is-active' : ''}" data-le-switch-mode="${ws}">${WORKSPACE_SHORT_LABELS[ws]}</button>`
        ).join('')}
      </div>
      <div class="le-fab-submode-row" id="le-fab-rig-subs" hidden role="group" aria-label="Submodo de esqueleto">
        ${RIG_SUBMODES.map(
          (sub) =>
            `<button type="button" class="le-sub-pill${sub === 'fk' ? ' is-active' : ''}" data-le-rig-sub="${sub}">${RIG_SUBMODE_LABELS[sub]}</button>`
        ).join('')}
      </div>
    </div>

    <div class="le-fab-tabs" role="tablist" aria-label="Secciones del editor">
      <button type="button" role="tab" class="le-fab-tab is-active" data-le-tab="botones" aria-selected="true">Botones</button>
      <button type="button" role="tab" class="le-fab-tab" data-le-tab="posicion" aria-selected="false">Posición</button>
      <button type="button" role="tab" class="le-fab-tab" data-le-tab="preferencias" aria-selected="false">Preferencias</button>
    </div>

    <div class="le-fab-scroll" id="le-fab-scroll">
      <!-- ==================== TAB 1: BOTONES ==================== -->
      <div class="le-tab-pane" data-le-pane="botones">
        <!-- POSE SCOPE -->
        <div class="le-scope-block" data-le-scope="pose">
          <div class="le-fab-sec">
            <div class="le-sec-head">
              <span>Botón seleccionado</span>
              <span id="le-selected-badge" class="le-badge">Ninguno</span>
            </div>
            <select id="le-item-select" class="le-select" aria-label="Elegir botón a editar"></select>
            <div id="le-item-editor" class="le-item-editor" hidden>
              <div class="le-field-row">
                <span>Tamaño</span>
                <strong id="le-scale-val">100%</strong>
              </div>
              <input type="range" id="le-scale-range" min="0.65" max="1.55" step="0.05" value="1" />

              <div class="le-field-row">
                <span id="le-length-label">Largo ↔ (horizontal)</span>
                <strong id="le-length-val">100%</strong>
              </div>
              <input type="range" id="le-length-range" min="0.7" max="2.2" step="0.05" value="1" />

              <div class="le-field-row">
                <span>Opacidad</span>
                <strong id="le-opacity-val">100%</strong>
              </div>
              <input type="range" id="le-opacity-range" min="0.25" max="1" step="0.05" value="1" />
            </div>
            <p id="le-item-empty-hint" class="le-empty-hint">
              Toca o mantén pulsado un botón (o elígelo arriba) para ajustar su tamaño, largo según la barra y opacidad.
            </p>
          </div>

          <div class="le-fab-sec">
            <div class="le-sec-head">
              <span>Barra / Contenedor</span>
              <span id="le-container-orient-badge" class="le-badge">Horizontal</span>
            </div>
            <select id="le-container-select" class="le-select" aria-label="Elegir barra o contenedor"></select>
            <div class="le-field-row">
              <span>Tamaño de la barra</span>
              <strong id="le-bar-scale-val">100%</strong>
            </div>
            <input type="range" id="le-bar-scale-range" min="0.75" max="1.35" step="0.05" value="1" />
            <div id="le-dock-collapse-wrap" class="le-item-editor">
              <div class="le-field-row">
                <span>Menú contraíble</span>
                <strong id="le-dock-collapse-state">No</strong>
              </div>
              <div class="le-seg-row" role="group" aria-label="Contraer barra del Gizmo">
                <button type="button" class="le-seg-btn" data-le-dock-collapsible="auto">Auto</button>
                <button type="button" class="le-seg-btn" data-le-dock-collapsible="on">Siempre</button>
                <button type="button" class="le-seg-btn" data-le-dock-collapsible="off">No</button>
              </div>
              <label class="le-check-row" id="le-dock-collapsed-row">
                <input type="checkbox" id="le-dock-collapsed" />
                <span>Iniciar contraído</span>
              </label>
            </div>
            <div class="le-item-actions">
              <span class="le-inline-note">Escala la barra sin deformar sus botones</span>
              <button type="button" id="le-container-reset" class="le-mini-btn">Restablecer barra</button>
            </div>
          </div>
        </div>

        <!-- MODE STUDIO SCOPE -->
        <div class="le-scope-block" data-le-scope="mode" hidden>
          <div class="le-fab-sec" id="le-mode-item-sec">
            <div class="le-sec-head">
              <span>Control del modo</span>
              <span id="le-mode-selected-badge" class="le-badge">Ninguno</span>
            </div>
            <select id="le-mode-item-select" class="le-select" aria-label="Elegir control del modo"></select>
            <div id="le-mode-item-editor" class="le-item-editor" hidden>
              <div class="le-field-row">
                <span>Tamaño</span>
                <strong id="le-mode-scale-val">100%</strong>
              </div>
              <input type="range" id="le-mode-scale-range" min="0.65" max="1.55" step="0.05" value="1" />

              <div class="le-field-row">
                <span id="le-mode-length-label">Largo del control</span>
                <strong id="le-mode-length-val">100%</strong>
              </div>
              <input type="range" id="le-mode-length-range" min="0.7" max="2.2" step="0.05" value="1" />

              <div class="le-field-row">
                <span>Opacidad</span>
                <strong id="le-mode-opacity-val">100%</strong>
              </div>
              <input type="range" id="le-mode-opacity-range" min="0.25" max="1" step="0.05" value="1" />
            </div>
            <p id="le-mode-item-empty-hint" class="le-empty-hint">
              Toca cualquier botón o deslizador en pantalla (o elígelo arriba) para personalizar su tamaño y opacidad.
            </p>
          </div>

          <div class="le-fab-sec">
            <div class="le-sec-head">
              <span>Barra / Widget del modo</span>
              <span id="le-mode-bar-orient-badge" class="le-badge">Vertical</span>
            </div>
            <select id="le-mode-bar-select" class="le-select" aria-label="Elegir barra o widget del modo"></select>

            <div id="le-mode-bar-orient-row" class="le-field-row">
              <span>Orientación</span>
              <div class="le-seg-row le-seg-2" role="group" aria-label="Orientación de la barra">
                <button type="button" class="le-seg-btn" data-le-mode-orient="vertical">Vertical</button>
                <button type="button" class="le-seg-btn" data-le-mode-orient="horizontal">Horizontal</button>
              </div>
            </div>

            <div class="le-field-row">
              <span>Tamaño de barra</span>
              <strong id="le-mode-bar-scale-val">100%</strong>
            </div>
            <input type="range" id="le-mode-bar-scale-range" min="0.7" max="1.35" step="0.05" value="1" />

            <div class="le-field-row">
              <span>Opacidad de barra</span>
              <strong id="le-mode-bar-opacity-val">100%</strong>
            </div>
            <input type="range" id="le-mode-bar-opacity-range" min="0.25" max="1" step="0.05" value="1" />

            <div id="le-mode-bar-collapse-wrap" class="le-item-editor">
              <div class="le-field-row">
                <span>Menú contraíble</span>
                <strong id="le-mode-bar-collapse-state">No</strong>
              </div>
              <div class="le-seg-row" role="group" aria-label="Contraer barra del modo">
                <button type="button" class="le-seg-btn" data-le-mode-collapsible="auto">Auto</button>
                <button type="button" class="le-seg-btn" data-le-mode-collapsible="on">Siempre</button>
                <button type="button" class="le-seg-btn" data-le-mode-collapsible="off">No</button>
              </div>
              <label class="le-check-row" id="le-mode-bar-collapsed-row">
                <input type="checkbox" id="le-mode-bar-collapsed" />
                <span>Iniciar contraído</span>
              </label>
            </div>

            <div class="le-item-actions">
              <span class="le-inline-note">Arrastra su pestaña o elígela arriba</span>
              <button type="button" id="le-mode-bar-reset" class="le-mini-btn">Restablecer barra</button>
            </div>
          </div>
        </div>
      </div>

      <!-- ==================== TAB 2: POSICIÓN ==================== -->
      <div class="le-tab-pane" data-le-pane="posicion" hidden>
        <!-- POSE SCOPE -->
        <div class="le-scope-block" data-le-scope="pose">
          <div class="le-fab-sec">
            <div class="le-sec-head">
              <span>Posición barra del Gizmo</span>
              <span id="le-dock-pos-badge" class="le-badge">Abajo · Centro</span>
            </div>
            <div class="le-pos-grid" id="le-pos-grid">
              ${SNAP_GRID_CELLS.map((cell) =>
                cell.pos
                  ? `<button type="button" class="le-pos-btn" data-le-dock-pos="${cell.pos}" title="${cell.label}">${cell.arrow}</button>`
                  : `<div class="le-pos-center" aria-hidden="true">${cell.arrow}</div>`
              ).join('')}
            </div>
          </div>

          <div class="le-fab-sec">
            <div class="le-sec-head">
              <span>Ubicar botón</span>
              <span id="le-pos-item-badge" class="le-badge">Ninguno</span>
            </div>
            <select id="le-item-select-pos" class="le-select" aria-label="Elegir botón para mover"></select>
            <div id="le-pos-item-controls" class="le-item-editor" hidden>
              <div class="le-field-row">
                <span>Mover a barra</span>
              </div>
              <div class="le-move-grid" id="le-move-grid">
                <button type="button" class="le-mini-btn" data-le-move-to="topbar-left">Sup. Izq</button>
                <button type="button" class="le-mini-btn" data-le-move-to="topbar-right">Sup. Der</button>
                <button type="button" class="le-mini-btn" data-le-move-to="bottom-dock">Gizmo</button>
                <button type="button" class="le-mini-btn" data-le-move-to="undo-redo-bar">Deshacer</button>
              </div>
              <div class="le-field-row">
                <span>Orden dentro de su barra</span>
              </div>
              <div class="le-order-row">
                <button type="button" id="le-order-prev" class="le-mini-btn">← Anterior</button>
                <button type="button" id="le-order-next" class="le-mini-btn">Siguiente →</button>
              </div>
            </div>
            <p id="le-pos-empty-hint" class="le-empty-hint">
              Elige un botón arriba o arrástralo directamente entre barras para reordenarlo.
            </p>
          </div>
        </div>

        <!-- MODE STUDIO SCOPE -->
        <div class="le-scope-block" data-le-scope="mode" hidden>
          <div class="le-fab-sec">
            <div class="le-sec-head">
              <span id="le-mode-pos-title">Anclaje en pantalla</span>
              <span id="le-mode-pos-badge" class="le-badge">Izquierda</span>
            </div>
            <select id="le-mode-bar-select-pos" class="le-select" aria-label="Elegir barra para ubicar"></select>
            <div class="le-pos-grid" id="le-mode-pos-grid">
              ${SNAP_GRID_CELLS.map((cell) =>
                cell.pos
                  ? `<button type="button" class="le-pos-btn" data-le-mode-bar-pos="${cell.pos}" title="${cell.label}">${cell.arrow}</button>`
                  : `<div class="le-pos-center" aria-hidden="true">${cell.arrow}</div>`
              ).join('')}
            </div>

            <div class="le-field-row">
              <span>Desplazar X</span>
              <strong id="le-mode-ox-val">0 px</strong>
            </div>
            <input type="range" id="le-mode-ox-range" min="-140" max="140" step="2" value="0" />

            <div class="le-field-row">
              <span>Desplazar Y</span>
              <strong id="le-mode-oy-val">0 px</strong>
            </div>
            <input type="range" id="le-mode-oy-range" min="-140" max="140" step="2" value="0" />

            <div class="le-item-actions">
              <button type="button" id="le-mode-flip-sides" class="le-mini-btn is-accent" title="Intercambia izquierda y derecha en 1 toque">Invertir lados ↔</button>
              <button type="button" id="le-mode-zero-offset" class="le-mini-btn">Centrar (0,0)</button>
            </div>
          </div>

          <div class="le-fab-sec">
            <div class="le-sec-head">
              <span>Orden dentro de la barra</span>
              <span id="le-mode-pos-item-badge" class="le-badge">Ninguno</span>
            </div>
            <select id="le-mode-item-select-pos" class="le-select" aria-label="Elegir control para ordenar"></select>
            <div id="le-mode-pos-item-controls" class="le-item-editor" hidden>
              <div class="le-order-row">
                <button type="button" id="le-mode-order-prev" class="le-mini-btn">← Anterior</button>
                <button type="button" id="le-mode-order-next" class="le-mini-btn">Siguiente →</button>
              </div>
              <p id="le-mode-order-note" class="le-empty-hint"></p>
            </div>
            <p id="le-mode-pos-empty-hint" class="le-empty-hint">
              También puedes arrastrar directamente cualquier botón dentro de su barra para cambiar su orden.
            </p>
          </div>
        </div>
      </div>

      <!-- ==================== TAB 3: PREFERENCIAS ==================== -->
      <div class="le-tab-pane" data-le-pane="preferencias" hidden>
        <!-- POSE SCOPE -->
        <div class="le-scope-block" data-le-scope="pose">
          <div class="le-fab-sec">
            <div class="le-sec-head">
              <span>Nombre y visibilidad</span>
              <span id="le-pref-item-badge" class="le-badge">Ninguno</span>
            </div>
            <select id="le-item-select-pref" class="le-select" aria-label="Elegir botón para preferencias"></select>
            <div id="le-pref-item-controls" class="le-item-editor" hidden>
              <div class="le-field-row">
                <span>Nombre en el botón</span>
              </div>
              <div class="le-seg-row" id="le-label-seg" role="group" aria-label="Nombre del botón">
                <button type="button" class="le-seg-btn" data-le-label-mode="show">Mostrar</button>
                <button type="button" class="le-seg-btn" data-le-label-mode="auto">Auto</button>
                <button type="button" class="le-seg-btn" data-le-label-mode="hide">Ocultar</button>
              </div>
              <p class="le-empty-hint">
                El texto se ajusta automáticamente para caber dentro de la barra donde esté el botón.
              </p>
              <div class="le-item-actions">
                <label class="le-check-row">
                  <input type="checkbox" id="le-item-hidden" />
                  <span>Ocultar botón</span>
                </label>
                <button type="button" id="le-item-reset" class="le-mini-btn">Restablecer botón</button>
              </div>
            </div>
            <p id="le-pref-empty-hint" class="le-empty-hint">
              Selecciona un botón arriba para activar o desactivar su nombre, ocultarlo o restablecerlo.
            </p>
          </div>
        </div>

        <!-- MODE STUDIO SCOPE -->
        <div class="le-scope-block" data-le-scope="mode" hidden>
          <div class="le-fab-sec">
            <div class="le-sec-head">
              <span>Control del modo</span>
              <span id="le-mode-pref-item-badge" class="le-badge">Ninguno</span>
            </div>
            <select id="le-mode-item-select-pref" class="le-select" aria-label="Elegir control para preferencias"></select>
            <div id="le-mode-pref-item-controls" class="le-item-editor" hidden>
              <div id="le-mode-label-wrap">
                <div class="le-field-row">
                  <span>Nombre en el botón</span>
                </div>
                <div class="le-seg-row" id="le-mode-label-seg" role="group" aria-label="Nombre del control">
                  <button type="button" class="le-seg-btn" data-le-mode-label-mode="show">Mostrar</button>
                  <button type="button" class="le-seg-btn" data-le-mode-label-mode="auto">Auto</button>
                  <button type="button" class="le-seg-btn" data-le-mode-label-mode="hide">Ocultar</button>
                </div>
              </div>
              <div class="le-item-actions">
                <label class="le-check-row">
                  <input type="checkbox" id="le-mode-item-hidden" />
                  <span>Ocultar control</span>
                </label>
                <button type="button" id="le-mode-item-reset" class="le-mini-btn">Restablecer control</button>
              </div>
            </div>
            <p id="le-mode-pref-empty-hint" class="le-empty-hint">
              Elige un botón o slider arriba para ocultar su texto, ocultarlo o restablecerlo.
            </p>
          </div>

          <div class="le-fab-sec" id="le-mode-bar-hide-sec" hidden>
            <div class="le-sec-head">
              <span>Visibilidad del widget</span>
              <span id="le-mode-bar-hide-badge" class="le-badge">Visible</span>
            </div>
            <label class="le-check-row">
              <input type="checkbox" id="le-mode-bar-hidden" />
              <span id="le-mode-bar-hidden-label">Ocultar widget en este modo</span>
            </label>
          </div>
        </div>

        <div class="le-fab-sec">
          <div class="le-sec-head">
            <span>Restablecer</span>
          </div>
          <button type="button" id="le-reset-current-mode" class="le-action-btn" hidden>Restablecer este modo</button>
          <button type="button" id="le-reset-all" class="le-action-btn is-danger">Restablecer todo</button>
        </div>
      </div>
    </div>

    <div class="le-fab-foot">
      <button type="button" id="le-exit-editor" class="le-action-btn is-primary">Salir de editar</button>
    </div>
  `;

  (appShell || document.body).appendChild(fabBtn);
  (appShell || document.body).appendChild(fabPanel);

  const fabScrollEl = fabPanel.querySelector('#le-fab-scroll');
  const fabScrollbar = bindScrollbar(fabScrollEl, { axis: 'y' });

  // Floating button position in logical viewport space
  const initialSize = getLogicalViewportSize();
  const initialSafe = getLogicalSafeAreaInsets();
  const fabPos = {
    x: Math.max(12 + initialSafe.left, initialSize.width - 66 - initialSafe.right),
    y: Math.max(initialSafe.topbarH + initialSafe.barTop + 16, Math.round(initialSize.height * 0.42)),
  };

  function clampAndPlaceFab() {
    const vp = getLogicalViewportSize();
    const safe = getLogicalSafeAreaInsets();
    const btnW = fabBtn.offsetWidth || 46;
    const btnH = fabBtn.offsetHeight || 46;
    const minX = 8 + safe.left;
    const maxX = Math.max(minX, vp.width - btnW - 8 - safe.right);
    const minY = safe.topbarH + safe.barTop + 8;
    const maxY = Math.max(minY, vp.height - btnH - 8 - safe.bottom);
    fabPos.x = Math.max(minX, Math.min(maxX, fabPos.x));
    fabPos.y = Math.max(minY, Math.min(maxY, fabPos.y));
    fabBtn.style.left = `${Math.round(fabPos.x)}px`;
    fabBtn.style.top = `${Math.round(fabPos.y)}px`;
    positionFabPanel();
  }

  function positionFabPanel() {
    if (fabPanel.hidden) return;
    const vp = getLogicalViewportSize();
    const safe = getLogicalSafeAreaInsets();
    const pad = 10;
    const padLeft = pad + safe.left;
    const padRight = pad + safe.right;
    const minTop = safe.topbarH + safe.barTop + 8;
    const padBottom = pad + safe.bottom;
    const panelW = Math.min(312, Math.max(200, vp.width - padLeft - padRight));
    const maxPanelH = Math.max(180, vp.height - minTop - padBottom);
    fabPanel.style.width = `${panelW}px`;
    fabPanel.style.maxHeight = `${maxPanelH}px`;

    const panelH = Math.min(maxPanelH, fabPanel.offsetHeight || 380);
    const btnW = fabBtn.offsetWidth || 46;
    const btnH = fabBtn.offsetHeight || 46;

    let px = fabPos.x > vp.width * 0.5 ? fabPos.x - panelW - 10 : fabPos.x + btnW + 10;
    if (px < padLeft || px + panelW > vp.width - padRight) {
      px = Math.max(padLeft, Math.min(vp.width - panelW - padRight, fabPos.x + btnW * 0.5 - panelW * 0.5));
    }
    let py = fabPos.y + btnH * 0.5 - panelH * 0.45;
    py = Math.max(minTop, Math.min(vp.height - panelH - padBottom, py));

    fabPanel.style.left = `${Math.round(px)}px`;
    fabPanel.style.top = `${Math.round(py)}px`;
    fabScrollbar?.sync();
  }

  function setFabPanelOpen(open) {
    fabPanel.hidden = !open;
    fabBtn.classList.toggle('is-open', open);
    fabBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) {
      syncFabInspectorUI();
      requestAnimationFrame(() => {
        positionFabPanel();
        syncAllRanges(fabPanel);
        fabScrollbar?.sync();
      });
    }
  }

  function setActiveTab(tabName) {
    if (tabName !== 'botones' && tabName !== 'posicion' && tabName !== 'preferencias') return;
    activeTab = tabName;
    fabPanel.querySelectorAll('[data-le-tab]').forEach((btn) => {
      const isActive = btn.dataset.leTab === tabName;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
    fabPanel.querySelectorAll('[data-le-pane]').forEach((pane) => {
      pane.hidden = pane.dataset.lePane !== tabName;
    });
    syncFabInspectorUI();
    requestAnimationFrame(() => {
      positionFabPanel();
      syncAllRanges(fabPanel);
      fabScrollbar?.sync();
    });
  }

  function notifySandbox(msg = 'Vista de editor: los botones no modifican el proyecto ni la escena.') {
    const now = Date.now();
    if (now - lastSandboxNoticeAt < 1100) return;
    lastSandboxNoticeAt = now;
    setStatus(msg);
  }

  function ensureDockHandleFirst() {
    if (dockHandle && bottomDock && bottomDock.firstElementChild !== dockHandle) {
      bottomDock.insertBefore(dockHandle, bottomDock.firstChild);
    }
  }

  function ensureModeBarHandles() {
    for (const barId of Object.keys(MODE_LAYOUT_BAR_META)) {
      const meta = MODE_LAYOUT_BAR_META[barId];
      if (!meta || meta.isWidget) continue;
      const barEl = getModeBarElement(barId, document);
      if (!barEl) continue;

      let handle = barEl.querySelector(`.le-mode-bar-handle[data-le-bar-handle="${barId}"]`);
      if (!handle) {
        handle = document.createElement('button');
        handle.type = 'button';
        handle.className = 'le-mode-bar-handle';
        handle.dataset.leBarHandle = barId;
        handle.title = `Arrastra para mover "${meta.label}" o toca para editar`;
        handle.innerHTML =
          '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
          '<circle cx="5" cy="4" r="1.25"/><circle cx="11" cy="4" r="1.25"/>' +
          '<circle cx="5" cy="8" r="1.25"/><circle cx="11" cy="8" r="1.25"/>' +
          '<circle cx="5" cy="12" r="1.25"/><circle cx="11" cy="12" r="1.25"/>' +
          '</svg>' +
          (meta.isTimeline ? '<span>Mover línea</span>' : '');
      }

      if (meta.isTimeline) {
        const rightZone = barEl.querySelector('.anim-tl-header .anim-tl-right');
        if (rightZone) {
          if (handle.parentElement !== rightZone || rightZone.firstElementChild !== handle) {
            rightZone.insertBefore(handle, rightZone.firstChild);
          }
        }
      } else if (barEl.firstElementChild !== handle) {
        barEl.insertBefore(handle, barEl.firstChild);
      }
    }
  }

  function syncFabModeState() {
    fabPanel.querySelectorAll('[data-le-switch-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.leSwitchMode === activeWorkspace);
    });
    const fabRigSubs = fabPanel.querySelector('#le-fab-rig-subs');
    if (fabRigSubs) {
      fabRigSubs.hidden = activeWorkspace !== 'esqueleto';
      fabRigSubs.querySelectorAll('[data-le-rig-sub]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.leRigSub === activeRigSub);
      });
    }
    const subLabel =
      activeWorkspace === 'esqueleto'
        ? `${APP_WORKSPACE_LABELS.esqueleto} · ${RIG_SUB_SHORT_LABELS[activeRigSub]}`
        : APP_WORKSPACE_LABELS[activeWorkspace] || 'General';
    const fabSubtitle = fabPanel.querySelector('#le-fab-subtitle');
    if (fabSubtitle) {
      fabSubtitle.textContent = `Editor · ${modeLabel} · ${subLabel}`;
    }
  }

  function syncHistoryButtons() {
    const undoBtn = fabPanel.querySelector('#le-editor-undo');
    const redoBtn = fabPanel.querySelector('#le-editor-redo');
    if (undoBtn) undoBtn.disabled = !history.canUndo();
    if (redoBtn) redoBtn.disabled = !history.canRedo();
  }

  function commitSliderGesture() {
    if (!sliderStartConfig) return;
    history.push(sliderStartConfig, config);
    sliderStartConfig = null;
    syncHistoryButtons();
  }

  function highlightSelectedElement() {
    document.querySelectorAll('[data-layout-id].is-le-selected').forEach((el) => {
      el.classList.remove('is-le-selected');
    });
    document.querySelectorAll('[data-mode-item-id].is-le-selected').forEach((el) => {
      el.classList.remove('is-le-selected');
    });
    document.querySelectorAll('[data-mode-bar-id].is-le-bar-selected').forEach((el) => {
      el.classList.remove('is-le-bar-selected');
    });

    if (activeWorkspace === 'pose') {
      if (selectedItemId) {
        const el = getLayoutItemElement(selectedItemId, document);
        if (el) el.classList.add('is-le-selected');
      }
    } else {
      if (selectedModeItemId) {
        const el = getModeItemElement(selectedModeItemId, document);
        if (el) el.classList.add('is-le-selected');
      }
      if (selectedModeBarId) {
        const barEl = getModeBarElement(selectedModeBarId, document);
        if (barEl) barEl.classList.add('is-le-bar-selected');
      }
    }
  }

  function ensureActiveModeDefaults() {
    if (activeWorkspace === 'pose') return;
    const bars = getModeBarsForWorkspace(activeWorkspace, activeWorkspace === 'esqueleto' ? activeRigSub : null);
    if (!selectedModeBarId || !bars.includes(selectedModeBarId)) {
      selectedModeBarId = bars[0] || null;
    }
    const items = getModeItemsForWorkspace(activeWorkspace, activeWorkspace === 'esqueleto' ? activeRigSub : null);
    if (selectedModeItemId && !items.includes(selectedModeItemId)) {
      selectedModeItemId = null;
    }
  }

  function populateModeDropdowns() {
    const scopeBars =
      activeWorkspace === 'pose'
        ? []
        : getModeBarsForWorkspace(activeWorkspace, activeWorkspace === 'esqueleto' ? activeRigSub : null);
    const scopeItems =
      activeWorkspace === 'pose'
        ? []
        : getModeItemsForWorkspace(activeWorkspace, activeWorkspace === 'esqueleto' ? activeRigSub : null);

    const modeItemSelects = [
      fabPanel.querySelector('#le-mode-item-select'),
      fabPanel.querySelector('#le-mode-item-select-pos'),
      fabPanel.querySelector('#le-mode-item-select-pref'),
    ].filter(Boolean);

    for (const sel of modeItemSelects) {
      sel.innerHTML = '';
      const emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = scopeItems.length ? '— Elige un control o tócalo —' : '— Solo ajuste de widget —';
      sel.appendChild(emptyOpt);
      for (const itemId of scopeItems) {
        const opt = document.createElement('option');
        opt.value = itemId;
        opt.textContent = MODE_LAYOUT_ITEM_META[itemId]?.label || itemId;
        sel.appendChild(opt);
      }
      sel.disabled = scopeItems.length === 0;
    }

    const modeBarSelects = [
      fabPanel.querySelector('#le-mode-bar-select'),
      fabPanel.querySelector('#le-mode-bar-select-pos'),
    ].filter(Boolean);

    for (const sel of modeBarSelects) {
      sel.innerHTML = '';
      for (const barId of scopeBars) {
        const opt = document.createElement('option');
        opt.value = barId;
        opt.textContent = MODE_LAYOUT_BAR_META[barId]?.label || barId;
        sel.appendChild(opt);
      }
    }
  }

  function applyAndSave(nextConfig, { skipSave = false } = {}) {
    config = applyLayoutConfigToDom(nextConfig, document, { isLayoutEditor: true });
    ensureDockHandleFirst();
    ensureModeBarHandles();
    if (!skipSave) {
      saveLayoutProfileConfig(mode, activeProfile.id, config);
    }
    syncFabModeState();
    highlightSelectedElement();
    syncFabInspectorUI();
    if (activeWorkspace === 'animacion') {
      requestAnimationFrame(() => drawTimelineCanvas());
    }
  }

  function commitChange(nextConfig) {
    commitSliderGesture();
    const prev = normalizeLayoutConfig(config, mode);
    applyAndSave(nextConfig);
    history.push(prev, config);
    syncHistoryButtons();
  }

  function handleEditorUndo() {
    commitSliderGesture();
    const prev = history.undo(config);
    if (!prev) return;
    applyAndSave(prev);
    syncHistoryButtons();
    setStatus('Edición deshecha.');
  }

  function handleEditorRedo() {
    commitSliderGesture();
    const next = history.redo(config);
    if (!next) return;
    applyAndSave(next);
    syncHistoryButtons();
    setStatus('Edición rehecha.');
  }

  function selectControl(itemId, { openMenu = false } = {}) {
    selectedItemId = itemId && LAYOUT_ITEM_META[itemId] ? itemId : null;
    if (selectedItemId) {
      const loc = findItemContainer(config, selectedItemId);
      if (loc?.containerId) {
        selectedContainerId = loc.containerId;
      }
    }
    highlightSelectedElement();
    syncFabInspectorUI();
    if (openMenu) {
      setFabPanelOpen(true);
    }
  }

  function selectModeControl(itemId, { openMenu = false } = {}) {
    selectedModeItemId = itemId && MODE_LAYOUT_ITEM_META[itemId] ? itemId : null;
    if (selectedModeItemId) {
      selectedModeBarId = MODE_LAYOUT_ITEM_META[selectedModeItemId].barId;
    }
    highlightSelectedElement();
    syncFabInspectorUI();
    if (openMenu) {
      setFabPanelOpen(true);
    }
  }

  function selectModeBar(barId, { openMenu = false } = {}) {
    selectedModeBarId = barId && MODE_LAYOUT_BAR_META[barId] ? barId : null;
    highlightSelectedElement();
    syncFabInspectorUI();
    if (openMenu) {
      setFabPanelOpen(true);
    }
  }

  function ensurePreviewMeshSelected() {
    if (sceneStore.selected || !Array.isArray(sceneStore.userObjects)) return;
    const first = sceneStore.userObjects.find(Boolean);
    if (first) {
      sceneStore.selected = first;
      sceneStore.selectedList = [first];
    }
  }

  function syncWorkspaceFromExternalMode(modeName) {
    const ws = APP_WORKSPACES.includes(modeName) ? modeName : 'pose';
    let rigSub = activeRigSub;
    if (ws === 'esqueleto') {
      if (isIkSetupActive() || viewport._leRigSubmode === 'ik') rigSub = 'ik';
      else if (rig.rigger?.weightPaint || viewport._leRigSubmode === 'weights') rigSub = 'weights';
      else rigSub = 'fk';
    }
    activeWorkspace = ws;
    activeRigSub = rigSub;
    ensureActiveModeDefaults();
    populateModeDropdowns();
    ensureModeBarHandles();
    applyLayoutConfigToDom(config, document, { isLayoutEditor: true });
    syncFabModeState();
    highlightSelectedElement();
    syncFabInspectorUI();
    if (ws === 'animacion') {
      requestAnimationFrame(() => drawTimelineCanvas());
    }
  }

  function switchEditorWorkspace(nextWorkspace, nextRigSub = null) {
    const ws = APP_WORKSPACES.includes(nextWorkspace) ? nextWorkspace : 'pose';
    closeAllPopovers();
    commitSliderGesture();
    ensurePreviewMeshSelected();

    if (ws === 'pose') {
      if (edit.active) setEditMode(false);
      if (sculpt.active) setSculptMode(false);
      if (paint.active) setPaintMode(false);
      if (rig.active || isIkSetupActive()) setRigMode(false);
      syncAppModeUI('pose');
    } else if (ws === 'animacion') {
      if (edit.active) setEditMode(false);
      if (sculpt.active) setSculptMode(false);
      if (paint.active) setPaintMode(false);
      if (rig.active || isIkSetupActive()) setRigMode(false);
      syncAppModeUI('animacion');
    } else if (ws === 'modelar') {
      setSculptMode(true);
    } else if (ws === 'edicion') {
      setEditMode(true);
    } else if (ws === 'pintar') {
      setPaintMode(true);
    } else if (ws === 'esqueleto') {
      const sub = RIG_SUBMODES.includes(nextRigSub) ? nextRigSub : activeRigSub || 'fk';
      activeRigSub = sub;
      setRigLayoutSubmode(sub);
    }

    syncWorkspaceFromExternalMode(ws);
    if (!fabPanel.hidden) {
      requestAnimationFrame(() => {
        positionFabPanel();
        syncAllRanges(fabPanel);
        fabScrollbar?.sync();
      });
    }
    const label =
      ws === 'esqueleto'
        ? `${APP_WORKSPACE_LABELS.esqueleto} (${RIG_SUB_SHORT_LABELS[activeRigSub]})`
        : APP_WORKSPACE_LABELS[ws];
    setStatus(`Editando controles de modo: ${label}`);
  }

  // Populate General (pose) dropdowns once
  const itemSelectEls = [
    fabPanel.querySelector('#le-item-select'),
    fabPanel.querySelector('#le-item-select-pos'),
    fabPanel.querySelector('#le-item-select-pref'),
  ].filter(Boolean);

  for (const sel of itemSelectEls) {
    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = '— Elige un botón o tócalo —';
    sel.appendChild(emptyOpt);
    for (const id of ALL_LAYOUT_ITEM_IDS) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = LAYOUT_ITEM_META[id]?.label || id;
      sel.appendChild(opt);
    }
  }

  const containerSelectEl = fabPanel.querySelector('#le-container-select');
  if (containerSelectEl) {
    for (const cid of LAYOUT_CONTAINERS) {
      const opt = document.createElement('option');
      opt.value = cid;
      opt.textContent = LAYOUT_CONTAINER_LABELS[cid] || cid;
      containerSelectEl.appendChild(opt);
    }
  }

  function syncFabInspectorUI() {
    const isPose = activeWorkspace === 'pose';
    fabPanel.querySelectorAll('[data-le-scope="pose"]').forEach((el) => {
      el.hidden = !isPose;
    });
    fabPanel.querySelectorAll('[data-le-scope="mode"]').forEach((el) => {
      el.hidden = isPose;
    });

    const resetModeBtn = fabPanel.querySelector('#le-reset-current-mode');
    if (resetModeBtn) {
      resetModeBtn.hidden = isPose;
      const modeName = APP_WORKSPACE_LABELS[activeWorkspace] || activeWorkspace;
      resetModeBtn.textContent = `Restablecer modo ${modeName}`;
    }

    if (isPose) {
      const selectedBadge = fabPanel.querySelector('#le-selected-badge');
      const posItemBadge = fabPanel.querySelector('#le-pos-item-badge');
      const prefItemBadge = fabPanel.querySelector('#le-pref-item-badge');
      const itemEditor = fabPanel.querySelector('#le-item-editor');
      const emptyHint = fabPanel.querySelector('#le-item-empty-hint');
      const posItemControls = fabPanel.querySelector('#le-pos-item-controls');
      const posEmptyHint = fabPanel.querySelector('#le-pos-empty-hint');
      const prefItemControls = fabPanel.querySelector('#le-pref-item-controls');
      const prefEmptyHint = fabPanel.querySelector('#le-pref-empty-hint');

      const scaleRange = fabPanel.querySelector('#le-scale-range');
      const scaleVal = fabPanel.querySelector('#le-scale-val');
      const lengthLabel = fabPanel.querySelector('#le-length-label');
      const lengthRange = fabPanel.querySelector('#le-length-range');
      const lengthVal = fabPanel.querySelector('#le-length-val');
      const opacityRange = fabPanel.querySelector('#le-opacity-range');
      const opacityVal = fabPanel.querySelector('#le-opacity-val');

      const barScaleRange = fabPanel.querySelector('#le-bar-scale-range');
      const barScaleVal = fabPanel.querySelector('#le-bar-scale-val');
      const containerOrientBadge = fabPanel.querySelector('#le-container-orient-badge');

      const orderPrevBtn = fabPanel.querySelector('#le-order-prev');
      const orderNextBtn = fabPanel.querySelector('#le-order-next');
      const hiddenChk = fabPanel.querySelector('#le-item-hidden');
      const dockPosBadge = fabPanel.querySelector('#le-dock-pos-badge');

      for (const sel of itemSelectEls) {
        sel.value = selectedItemId || '';
      }

      const hasSel = Boolean(selectedItemId && LAYOUT_ITEM_META[selectedItemId]);
      const selLabel = hasSel ? LAYOUT_ITEM_META[selectedItemId].label : 'Ninguno';
      if (selectedBadge) selectedBadge.textContent = selLabel;
      if (posItemBadge) posItemBadge.textContent = selLabel;
      if (prefItemBadge) prefItemBadge.textContent = selLabel;

      if (itemEditor) itemEditor.hidden = !hasSel;
      if (emptyHint) emptyHint.hidden = hasSel;
      if (posItemControls) posItemControls.hidden = !hasSel;
      if (posEmptyHint) posEmptyHint.hidden = hasSel;
      if (prefItemControls) prefItemControls.hidden = !hasSel;
      if (prefEmptyHint) prefEmptyHint.hidden = hasSel;

      if (hasSel) {
        const style = config.items[selectedItemId] || createDefaultItemStyle();
        const loc = findItemContainer(config, selectedItemId);
        const itemVertical = loc ? isLayoutContainerVertical(config, loc.containerId, document) : false;

        if (scaleRange) scaleRange.value = String(style.scale);
        if (scaleVal) scaleVal.textContent = `${Math.round(style.scale * 100)}%`;

        const itemLen = style.length ?? 1;
        if (lengthLabel) {
          lengthLabel.textContent = itemVertical
            ? 'Alto ↕ (barra vertical)'
            : 'Largo ↔ (barra horizontal)';
        }
        if (lengthRange) lengthRange.value = String(itemLen);
        if (lengthVal) lengthVal.textContent = `${Math.round(itemLen * 100)}%`;

        if (opacityRange) opacityRange.value = String(style.opacity);
        if (opacityVal) opacityVal.textContent = `${Math.round(style.opacity * 100)}%`;
        if (hiddenChk) hiddenChk.checked = Boolean(style.hidden);

        fabPanel.querySelectorAll('[data-le-label-mode]').forEach((btn) => {
          btn.classList.toggle('is-active', btn.dataset.leLabelMode === style.labelMode);
        });
        fabPanel.querySelectorAll('[data-le-move-to]').forEach((btn) => {
          btn.classList.toggle('is-active', loc?.containerId === btn.dataset.leMoveTo);
        });

        const listLen = loc ? (config.containers[loc.containerId]?.length || 0) : 0;
        if (orderPrevBtn) {
          orderPrevBtn.textContent = itemVertical ? '↑ Subir' : '← Anterior';
          orderPrevBtn.disabled = !loc || loc.index <= 0;
        }
        if (orderNextBtn) {
          orderNextBtn.textContent = itemVertical ? 'Bajar ↓' : 'Siguiente →';
          orderNextBtn.disabled = !loc || loc.index >= listLen - 1;
        }
      }

      if (!LAYOUT_CONTAINERS.includes(selectedContainerId)) {
        selectedContainerId = 'bottom-dock';
      }
      if (containerSelectEl) {
        containerSelectEl.value = selectedContainerId;
      }
      const barStyle = config.containerStyles?.[selectedContainerId] || createDefaultContainerStyle();
      const isContainerVert = isLayoutContainerVertical(config, selectedContainerId, document);
      if (containerOrientBadge) {
        containerOrientBadge.textContent = isContainerVert ? 'Vertical' : 'Horizontal';
      }
      if (barScaleRange) barScaleRange.value = String(barStyle.scale);
      if (barScaleVal) barScaleVal.textContent = `${Math.round(barStyle.scale * 100)}%`;

      const dockCollapseWrap = fabPanel.querySelector('#le-dock-collapse-wrap');
      const dockCollapseState = fabPanel.querySelector('#le-dock-collapse-state');
      const dockCollapsedChk = fabPanel.querySelector('#le-dock-collapsed');
      const dockCollapsedRow = fabPanel.querySelector('#le-dock-collapsed-row');
      const isDockSelected = selectedContainerId === 'bottom-dock';
      if (dockCollapseWrap) dockCollapseWrap.hidden = !isDockSelected;
      if (isDockSelected) {
        const canCollapseDock = isBarCollapsible('bottom-dock', config);
        const modeVal = barStyle.collapsible || 'auto';
        if (dockCollapseState) {
          dockCollapseState.textContent = canCollapseDock
            ? (modeVal === 'auto' ? 'Sí (auto)' : 'Sí')
            : 'No';
        }
        fabPanel.querySelectorAll('[data-le-dock-collapsible]').forEach((btn) => {
          btn.classList.toggle('is-active', btn.dataset.leDockCollapsible === modeVal);
        });
        if (dockCollapsedChk) {
          dockCollapsedChk.checked = Boolean(barStyle.collapsed);
          dockCollapsedChk.disabled = !canCollapseDock;
        }
        if (dockCollapsedRow) {
          dockCollapsedRow.style.opacity = canCollapseDock ? '' : '0.45';
        }
      }

      if (dockPosBadge) {
        dockPosBadge.textContent = LAYOUT_DOCK_POSITION_LABELS[config.gizmoDockPosition] || config.gizmoDockPosition;
      }
      fabPanel.querySelectorAll('[data-le-dock-pos]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.leDockPos === config.gizmoDockPosition);
      });
    } else {
      ensureActiveModeDefaults();
      const modeItemSelect = fabPanel.querySelector('#le-mode-item-select');
      const modeItemSelectPos = fabPanel.querySelector('#le-mode-item-select-pos');
      const modeItemSelectPref = fabPanel.querySelector('#le-mode-item-select-pref');
      for (const sel of [modeItemSelect, modeItemSelectPos, modeItemSelectPref]) {
        if (sel) sel.value = selectedModeItemId || '';
      }

      const modeBarSelect = fabPanel.querySelector('#le-mode-bar-select');
      const modeBarSelectPos = fabPanel.querySelector('#le-mode-bar-select-pos');
      for (const sel of [modeBarSelect, modeBarSelectPos]) {
        if (sel) sel.value = selectedModeBarId || '';
      }

      const itemMeta = selectedModeItemId ? MODE_LAYOUT_ITEM_META[selectedModeItemId] : null;
      const hasItem = Boolean(itemMeta);
      const itemLabel = hasItem ? itemMeta.label : 'Ninguno';
      const itemCfg = hasItem
        ? config.modeItems?.[selectedModeItemId] || createDefaultItemStyle()
        : createDefaultItemStyle();

      const selBadge = fabPanel.querySelector('#le-mode-selected-badge');
      const posItemBadge = fabPanel.querySelector('#le-mode-pos-item-badge');
      const prefItemBadge = fabPanel.querySelector('#le-mode-pref-item-badge');
      if (selBadge) selBadge.textContent = itemLabel;
      if (posItemBadge) posItemBadge.textContent = itemLabel;
      if (prefItemBadge) prefItemBadge.textContent = itemLabel;

      const modeItemEditor = fabPanel.querySelector('#le-mode-item-editor');
      const modeItemHint = fabPanel.querySelector('#le-mode-item-empty-hint');
      const modePosItemControls = fabPanel.querySelector('#le-mode-pos-item-controls');
      const modePosEmptyHint = fabPanel.querySelector('#le-mode-pos-empty-hint');
      const modePrefItemControls = fabPanel.querySelector('#le-mode-pref-item-controls');
      const modePrefEmptyHint = fabPanel.querySelector('#le-mode-pref-empty-hint');

      if (modeItemEditor) modeItemEditor.hidden = !hasItem;
      if (modeItemHint) modeItemHint.hidden = hasItem;
      if (modePosItemControls) modePosItemControls.hidden = !hasItem;
      if (modePosEmptyHint) modePosEmptyHint.hidden = hasItem;
      if (modePrefItemControls) modePrefItemControls.hidden = !hasItem;
      if (modePrefEmptyHint) modePrefEmptyHint.hidden = hasItem;

      if (hasItem) {
        const parentBarCfg = config.modeBars?.[itemMeta.barId] || createDefaultModeBarConfig(itemMeta.barId);
        const itemVert = parentBarCfg.orientation === 'vertical';

        const scaleR = fabPanel.querySelector('#le-mode-scale-range');
        const scaleV = fabPanel.querySelector('#le-mode-scale-val');
        const lenLabel = fabPanel.querySelector('#le-mode-length-label');
        const lenR = fabPanel.querySelector('#le-mode-length-range');
        const lenV = fabPanel.querySelector('#le-mode-length-val');
        const opR = fabPanel.querySelector('#le-mode-opacity-range');
        const opV = fabPanel.querySelector('#le-mode-opacity-val');

        if (scaleR) scaleR.value = String(itemCfg.scale);
        if (scaleV) scaleV.textContent = `${Math.round(itemCfg.scale * 100)}%`;
        if (lenLabel) {
          lenLabel.textContent = itemMeta.isSlider
            ? 'Largo del slider'
            : itemVert
            ? 'Alto ↕ (vertical)'
            : 'Largo ↔ (horizontal)';
        }
        const lenNum = itemCfg.length ?? 1;
        if (lenR) lenR.value = String(lenNum);
        if (lenV) lenV.textContent = `${Math.round(lenNum * 100)}%`;
        if (opR) opR.value = String(itemCfg.opacity);
        if (opV) opV.textContent = `${Math.round(itemCfg.opacity * 100)}%`;

        const orderPrev = fabPanel.querySelector('#le-mode-order-prev');
        const orderNext = fabPanel.querySelector('#le-mode-order-next');
        const orderNote = fabPanel.querySelector('#le-mode-order-note');
        const loc = findModeItemIndex(config, selectedModeItemId);
        const barItems = parentBarCfg.items || [];
        const movableCount = barItems.filter((id) => !MODE_LAYOUT_ITEM_META[id]?.fixedOrder).length;
        const isFixed = Boolean(itemMeta.fixedOrder);

        if (orderPrev) {
          orderPrev.textContent = itemVert ? '↑ Subir' : '← Anterior';
          orderPrev.disabled = isFixed || !loc || loc.index <= 0;
        }
        if (orderNext) {
          orderNext.textContent = itemVert ? 'Bajar ↓' : 'Siguiente →';
          orderNext.disabled = isFixed || !loc || loc.index >= movableCount - 1;
        }
        if (orderNote) {
          orderNote.textContent = isFixed
            ? 'Este botón permanece fijo en la esquina derecha para no tapar el título del clip.'
            : '';
          orderNote.hidden = !isFixed;
        }

        const labelWrap = fabPanel.querySelector('#le-mode-label-wrap');
        if (labelWrap) labelWrap.hidden = Boolean(itemMeta.isSlider);
        fabPanel.querySelectorAll('[data-le-mode-label-mode]').forEach((btn) => {
          btn.classList.toggle('is-active', btn.dataset.leModeLabelMode === itemCfg.labelMode);
        });
        const modeHiddenChk = fabPanel.querySelector('#le-mode-item-hidden');
        if (modeHiddenChk) modeHiddenChk.checked = Boolean(itemCfg.hidden);
      }

      const barMeta = selectedModeBarId ? MODE_LAYOUT_BAR_META[selectedModeBarId] : null;
      const barCfg = selectedModeBarId
        ? config.modeBars?.[selectedModeBarId] || createDefaultModeBarConfig(selectedModeBarId)
        : createDefaultModeBarConfig('sculpt-brush-bar');

      const barOrientBadge = fabPanel.querySelector('#le-mode-bar-orient-badge');
      const barOrientRow = fabPanel.querySelector('#le-mode-bar-orient-row');
      if (barOrientBadge) {
        barOrientBadge.textContent = barMeta?.isWidget
          ? 'Widget'
          : barCfg.orientation === 'vertical'
          ? 'Vertical'
          : 'Horizontal';
      }
      if (barOrientRow) {
        barOrientRow.hidden = !barMeta?.supportsOrient;
      }
      fabPanel.querySelectorAll('[data-le-mode-orient]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.leModeOrient === barCfg.orientation);
      });

      const barScaleR = fabPanel.querySelector('#le-mode-bar-scale-range');
      const barScaleV = fabPanel.querySelector('#le-mode-bar-scale-val');
      const barOpR = fabPanel.querySelector('#le-mode-bar-opacity-range');
      const barOpV = fabPanel.querySelector('#le-mode-bar-opacity-val');
      if (barScaleR) barScaleR.value = String(barCfg.scale);
      if (barScaleV) barScaleV.textContent = `${Math.round(barCfg.scale * 100)}%`;
      if (barOpR) barOpR.value = String(barCfg.opacity);
      if (barOpV) barOpV.textContent = `${Math.round(barCfg.opacity * 100)}%`;

      const modeCollapseWrap = fabPanel.querySelector('#le-mode-bar-collapse-wrap');
      const modeCollapseState = fabPanel.querySelector('#le-mode-bar-collapse-state');
      const modeCollapsedChk = fabPanel.querySelector('#le-mode-bar-collapsed');
      const modeCollapsedRow = fabPanel.querySelector('#le-mode-bar-collapsed-row');
      const supportsCollapse = Boolean(selectedModeBarId && barMeta && !barMeta.isWidget);
      if (modeCollapseWrap) modeCollapseWrap.hidden = !supportsCollapse;
      if (supportsCollapse) {
        const canCollapseMode = isBarCollapsible(selectedModeBarId, config);
        const modeVal = barCfg.collapsible || 'auto';
        if (modeCollapseState) {
          modeCollapseState.textContent = canCollapseMode
            ? (modeVal === 'auto' ? 'Sí (auto)' : 'Sí')
            : 'No';
        }
        fabPanel.querySelectorAll('[data-le-mode-collapsible]').forEach((btn) => {
          btn.classList.toggle('is-active', btn.dataset.leModeCollapsible === modeVal);
        });
        if (modeCollapsedChk) {
          modeCollapsedChk.checked = Boolean(barCfg.collapsed);
          modeCollapsedChk.disabled = !canCollapseMode;
        }
        if (modeCollapsedRow) {
          modeCollapsedRow.style.opacity = canCollapseMode ? '' : '0.45';
        }
      }

      const posBadge = fabPanel.querySelector('#le-mode-pos-badge');
      if (posBadge) {
        posBadge.textContent = LAYOUT_DOCK_POSITION_LABELS[barCfg.anchor] || barCfg.anchor;
      }
      const allowedAnchors = barMeta?.allowedAnchors || LAYOUT_DOCK_POSITIONS;
      fabPanel.querySelectorAll('[data-le-mode-bar-pos]').forEach((btn) => {
        const pos = btn.dataset.leModeBarPos;
        btn.disabled = !allowedAnchors.includes(pos);
        btn.classList.toggle('is-active', pos === barCfg.anchor);
      });

      const oxR = fabPanel.querySelector('#le-mode-ox-range');
      const oxV = fabPanel.querySelector('#le-mode-ox-val');
      const oyR = fabPanel.querySelector('#le-mode-oy-range');
      const oyV = fabPanel.querySelector('#le-mode-oy-val');
      if (oxR) oxR.value = String(barCfg.offsetX || 0);
      if (oxV) oxV.textContent = `${barCfg.offsetX || 0} px`;
      if (oyR) oyR.value = String(barCfg.offsetY || 0);
      if (oyV) oyV.textContent = `${barCfg.offsetY || 0} px`;

      const barHideSec = fabPanel.querySelector('#le-mode-bar-hide-sec');
      const barHideChk = fabPanel.querySelector('#le-mode-bar-hidden');
      const barHideBadge = fabPanel.querySelector('#le-mode-bar-hide-badge');
      const barHideLabel = fabPanel.querySelector('#le-mode-bar-hidden-label');
      if (barHideSec) barHideSec.hidden = !barMeta?.hideable;
      if (barHideChk) barHideChk.checked = Boolean(barCfg.hidden);
      if (barHideBadge) barHideBadge.textContent = barCfg.hidden ? 'Oculto' : 'Visible';
      if (barHideLabel && barMeta) {
        barHideLabel.textContent = `Ocultar "${barMeta.label}"`;
      }
    }

    syncHistoryButtons();
    syncAllRanges(fabPanel);
    fabScrollbar?.sync();
  }

  // Bind FAB mode switcher
  const handleModeSwitchClick = (e) => {
    const modeBtn = e.target.closest('[data-le-switch-mode]');
    if (modeBtn) {
      e.preventDefault();
      e.stopPropagation();
      const ws = modeBtn.dataset.leSwitchMode;
      switchEditorWorkspace(ws, ws === 'esqueleto' ? activeRigSub : null);
      return;
    }
    const subBtn = e.target.closest('[data-le-rig-sub]');
    if (subBtn) {
      e.preventDefault();
      e.stopPropagation();
      const sub = subBtn.dataset.leRigSub;
      switchEditorWorkspace('esqueleto', sub);
    }
  };
  fabPanel.querySelector('.le-fab-mode-strip')?.addEventListener('click', handleModeSwitchClick);

  window.addEventListener('made3d:app-mode-change', (e) => {
    const nextMode = e?.detail?.mode;
    if (nextMode && nextMode !== activeWorkspace) {
      syncWorkspaceFromExternalMode(nextMode);
    }
  });

  // Bind inspector controls inside #le-fab-panel
  fabPanel.querySelector('#le-fab-close')?.addEventListener('click', () => setFabPanelOpen(false));
  fabPanel.querySelector('#le-editor-undo')?.addEventListener('click', handleEditorUndo);
  fabPanel.querySelector('#le-editor-redo')?.addEventListener('click', handleEditorRedo);

  fabPanel.querySelectorAll('[data-le-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.leTab));
  });

  for (const sel of itemSelectEls) {
    sel.addEventListener('change', (e) => {
      selectControl(e.target.value || null, { openMenu: false });
    });
  }

  containerSelectEl?.addEventListener('change', (e) => {
    const nextCid = e.target.value;
    if (LAYOUT_CONTAINERS.includes(nextCid)) {
      selectedContainerId = nextCid;
      syncFabInspectorUI();
    }
  });

  for (const sel of [
    fabPanel.querySelector('#le-mode-item-select'),
    fabPanel.querySelector('#le-mode-item-select-pos'),
    fabPanel.querySelector('#le-mode-item-select-pref'),
  ].filter(Boolean)) {
    sel.addEventListener('change', (e) => {
      selectModeControl(e.target.value || null, { openMenu: false });
    });
  }

  for (const sel of [
    fabPanel.querySelector('#le-mode-bar-select'),
    fabPanel.querySelector('#le-mode-bar-select-pos'),
  ].filter(Boolean)) {
    sel.addEventListener('change', (e) => {
      const nextBarId = e.target.value;
      if (MODE_LAYOUT_BAR_META[nextBarId]) {
        selectModeBar(nextBarId, { openMenu: false });
      }
    });
  }

  const bindRangeEdit = (selector, makeNextConfig) => {
    const input = fabPanel.querySelector(selector);
    if (!input) return;
    input.addEventListener('input', (e) => {
      const nextCfg = makeNextConfig(Number(e.target.value));
      if (!nextCfg) return;
      if (!sliderStartConfig) {
        sliderStartConfig = normalizeLayoutConfig(config, mode);
      }
      applyAndSave(nextCfg);
    });
    input.addEventListener('change', () => {
      commitSliderGesture();
    });
  };

  // Pose range bindings
  bindRangeEdit('#le-scale-range', (val) =>
    selectedItemId ? updateLayoutItemStyle(config, selectedItemId, { scale: val }) : null
  );
  bindRangeEdit('#le-length-range', (val) =>
    selectedItemId ? updateLayoutItemStyle(config, selectedItemId, { length: val }) : null
  );
  bindRangeEdit('#le-opacity-range', (val) =>
    selectedItemId ? updateLayoutItemStyle(config, selectedItemId, { opacity: val }) : null
  );
  bindRangeEdit('#le-bar-scale-range', (val) =>
    updateLayoutContainerStyle(config, selectedContainerId, { scale: val })
  );

  // Mode studio range bindings
  bindRangeEdit('#le-mode-scale-range', (val) =>
    selectedModeItemId ? updateModeItemStyle(config, selectedModeItemId, { scale: val }) : null
  );
  bindRangeEdit('#le-mode-length-range', (val) =>
    selectedModeItemId ? updateModeItemStyle(config, selectedModeItemId, { length: val }) : null
  );
  bindRangeEdit('#le-mode-opacity-range', (val) =>
    selectedModeItemId ? updateModeItemStyle(config, selectedModeItemId, { opacity: val }) : null
  );
  bindRangeEdit('#le-mode-bar-scale-range', (val) =>
    selectedModeBarId ? updateModeBarConfig(config, selectedModeBarId, { scale: val }) : null
  );
  bindRangeEdit('#le-mode-bar-opacity-range', (val) =>
    selectedModeBarId ? updateModeBarConfig(config, selectedModeBarId, { opacity: val }) : null
  );
  bindRangeEdit('#le-mode-ox-range', (val) =>
    selectedModeBarId ? updateModeBarConfig(config, selectedModeBarId, { offsetX: val }) : null
  );
  bindRangeEdit('#le-mode-oy-range', (val) =>
    selectedModeBarId ? updateModeBarConfig(config, selectedModeBarId, { offsetY: val }) : null
  );

  fabPanel.querySelector('#le-container-reset')?.addEventListener('click', () => {
    commitChange(resetLayoutContainer(config, selectedContainerId));
    setStatus(`${LAYOUT_CONTAINER_LABELS[selectedContainerId] || 'Barra'} restablecida.`);
  });

  fabPanel.querySelector('#le-mode-bar-reset')?.addEventListener('click', () => {
    if (!selectedModeBarId) return;
    commitChange(resetModeBar(config, selectedModeBarId));
    setStatus(`${MODE_LAYOUT_BAR_META[selectedModeBarId]?.label || 'Barra'} restablecida.`);
  });

  fabPanel.querySelectorAll('[data-le-mode-orient]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!selectedModeBarId) return;
      commitChange(updateModeBarConfig(config, selectedModeBarId, { orientation: btn.dataset.leModeOrient }));
    });
  });

  fabPanel.querySelectorAll('[data-le-dock-collapsible]').forEach((btn) => {
    btn.addEventListener('click', () => {
      commitChange(
        updateLayoutContainerStyle(config, 'bottom-dock', { collapsible: btn.dataset.leDockCollapsible })
      );
    });
  });

  fabPanel.querySelector('#le-dock-collapsed')?.addEventListener('change', (e) => {
    commitChange(
      updateLayoutContainerStyle(config, 'bottom-dock', { collapsed: Boolean(e.target.checked) })
    );
  });

  fabPanel.querySelectorAll('[data-le-mode-collapsible]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!selectedModeBarId) return;
      commitChange(
        updateModeBarConfig(config, selectedModeBarId, { collapsible: btn.dataset.leModeCollapsible })
      );
    });
  });

  fabPanel.querySelector('#le-mode-bar-collapsed')?.addEventListener('change', (e) => {
    if (!selectedModeBarId) return;
    commitChange(
      updateModeBarConfig(config, selectedModeBarId, { collapsed: Boolean(e.target.checked) })
    );
  });

  fabPanel.querySelectorAll('[data-le-label-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!selectedItemId) return;
      commitChange(updateLayoutItemStyle(config, selectedItemId, { labelMode: btn.dataset.leLabelMode }));
    });
  });

  fabPanel.querySelectorAll('[data-le-mode-label-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!selectedModeItemId) return;
      commitChange(updateModeItemStyle(config, selectedModeItemId, { labelMode: btn.dataset.leModeLabelMode }));
    });
  });

  fabPanel.querySelectorAll('[data-le-move-to]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!selectedItemId) return;
      const targetCid = btn.dataset.leMoveTo;
      selectedContainerId = targetCid;
      commitChange(moveLayoutItem(config, selectedItemId, targetCid));
      setStatus(`Botón "${LAYOUT_ITEM_META[selectedItemId]?.label}" movido a ${LAYOUT_CONTAINER_LABELS[targetCid]}.`);
    });
  });

  fabPanel.querySelector('#le-order-prev')?.addEventListener('click', () => {
    if (!selectedItemId) return;
    commitChange(shiftLayoutItemInContainer(config, selectedItemId, -1));
  });
  fabPanel.querySelector('#le-order-next')?.addEventListener('click', () => {
    if (!selectedItemId) return;
    commitChange(shiftLayoutItemInContainer(config, selectedItemId, 1));
  });

  fabPanel.querySelector('#le-mode-order-prev')?.addEventListener('click', () => {
    if (!selectedModeItemId) return;
    commitChange(shiftModeItem(config, selectedModeItemId, -1));
  });
  fabPanel.querySelector('#le-mode-order-next')?.addEventListener('click', () => {
    if (!selectedModeItemId) return;
    commitChange(shiftModeItem(config, selectedModeItemId, 1));
  });

  fabPanel.querySelector('#le-item-hidden')?.addEventListener('change', (e) => {
    if (!selectedItemId) return;
    commitChange(updateLayoutItemStyle(config, selectedItemId, { hidden: Boolean(e.target.checked) }));
  });

  fabPanel.querySelector('#le-mode-item-hidden')?.addEventListener('change', (e) => {
    if (!selectedModeItemId) return;
    commitChange(updateModeItemStyle(config, selectedModeItemId, { hidden: Boolean(e.target.checked) }));
  });

  fabPanel.querySelector('#le-mode-bar-hidden')?.addEventListener('change', (e) => {
    if (!selectedModeBarId) return;
    commitChange(updateModeBarConfig(config, selectedModeBarId, { hidden: Boolean(e.target.checked) }));
  });

  fabPanel.querySelector('#le-item-reset')?.addEventListener('click', () => {
    if (!selectedItemId) return;
    const label = LAYOUT_ITEM_META[selectedItemId]?.label || selectedItemId;
    const defCid = LAYOUT_ITEM_META[selectedItemId]?.defaultContainer;
    if (defCid) selectedContainerId = defCid;
    commitChange(resetLayoutItem(config, selectedItemId));
    setStatus(`Botón "${label}" restablecido.`);
  });

  fabPanel.querySelector('#le-mode-item-reset')?.addEventListener('click', () => {
    if (!selectedModeItemId) return;
    const label = MODE_LAYOUT_ITEM_META[selectedModeItemId]?.label || selectedModeItemId;
    commitChange(resetModeItem(config, selectedModeItemId));
    setStatus(`Control "${label}" restablecido.`);
  });

  fabPanel.querySelectorAll('[data-le-dock-pos]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextPos = btn.dataset.leDockPos;
      commitChange(setGizmoDockPosition(config, nextPos));
      setStatus(`Barra del Gizmo movida a: ${LAYOUT_DOCK_POSITION_LABELS[nextPos]}.`);
    });
  });

  fabPanel.querySelectorAll('[data-le-mode-bar-pos]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!selectedModeBarId) return;
      const nextPos = btn.dataset.leModeBarPos;
      commitChange(updateModeBarConfig(config, selectedModeBarId, { anchor: nextPos }));
      setStatus(`${MODE_LAYOUT_BAR_META[selectedModeBarId]?.label || 'Barra'} movida a: ${LAYOUT_DOCK_POSITION_LABELS[nextPos]}.`);
    });
  });

  fabPanel.querySelector('#le-mode-flip-sides')?.addEventListener('click', () => {
    if (activeWorkspace === 'pose') return;
    commitChange(flipModeBarsSide(config, activeWorkspace, activeWorkspace === 'esqueleto' ? activeRigSub : null));
    setStatus('Lados de las barras invertidos (izquierda ↔ derecha).');
  });

  fabPanel.querySelector('#le-mode-zero-offset')?.addEventListener('click', () => {
    if (!selectedModeBarId) return;
    commitChange(updateModeBarConfig(config, selectedModeBarId, { offsetX: 0, offsetY: 0 }));
  });

  fabPanel.querySelector('#le-reset-current-mode')?.addEventListener('click', () => {
    commitChange(
      resetWorkspaceModeLayout(config, activeWorkspace, activeWorkspace === 'esqueleto' ? activeRigSub : null)
    );
    setStatus(`Controles de modo ${APP_WORKSPACE_LABELS[activeWorkspace]} restablecidos.`);
  });

  const resetAllBtn = fabPanel.querySelector('#le-reset-all');
  resetAllBtn?.addEventListener('click', () => {
    if (!resetConfirmArmed) {
      resetConfirmArmed = true;
      resetAllBtn.textContent = 'Confirmar restablecer';
      resetAllBtn.classList.add('is-armed');
      clearTimeout(resetConfirmTimer);
      resetConfirmTimer = setTimeout(() => {
        resetConfirmArmed = false;
        resetAllBtn.textContent = 'Restablecer todo';
        resetAllBtn.classList.remove('is-armed');
      }, 3200);
      return;
    }
    clearTimeout(resetConfirmTimer);
    resetConfirmArmed = false;
    resetAllBtn.textContent = 'Restablecer todo';
    resetAllBtn.classList.remove('is-armed');
    selectedItemId = null;
    selectedContainerId = 'bottom-dock';
    selectedModeItemId = null;
    commitChange(createDefaultLayoutConfig(mode));
    setStatus('Todos los controles de este perfil fueron restablecidos.');
  });

  fabPanel.querySelector('#le-exit-editor')?.addEventListener('click', () => {
    commitSliderGesture();
    saveLayoutProfileConfig(mode, activeProfile.id, config);
    setFabPanelOpen(false);
    void navigateWithPreload(`./settings.html?section=editor&editorMode=${encodeURIComponent(mode)}`, {
      targetKind: 'settings',
      message: 'Guardando distribución y volviendo a Configuración...',
      preloadMessage: 'Verificando orientación y cargando configuración...',
      nextBootMessage: 'Volviendo a Configuración...',
    });
  });

  // Floating Hamburger Drag & Tap Behavior
  let fabDrag = null;
  fabBtn.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const pt = clientToViewportPoint(e);
    fabDrag = {
      pointerId: e.pointerId,
      startX: pt.x,
      startY: pt.y,
      originX: fabPos.x,
      originY: fabPos.y,
      moved: false,
    };
    fabBtn.setPointerCapture?.(e.pointerId);
  });

  window.addEventListener('pointermove', (e) => {
    if (!fabDrag || e.pointerId !== fabDrag.pointerId) return;
    const pt = clientToViewportPoint(e);
    const dx = pt.x - fabDrag.startX;
    const dy = pt.y - fabDrag.startY;
    if (!fabDrag.moved && Math.hypot(dx, dy) >= 6) {
      fabDrag.moved = true;
      fabBtn.classList.add('is-dragging');
    }
    if (fabDrag.moved) {
      fabPos.x = fabDrag.originX + dx;
      fabPos.y = fabDrag.originY + dy;
      clampAndPlaceFab();
    }
  });

  const endFabDrag = (e) => {
    if (!fabDrag || e.pointerId !== fabDrag.pointerId) return;
    const wasMoved = fabDrag.moved;
    fabDrag = null;
    fabBtn.classList.remove('is-dragging');
    if (!wasMoved) {
      setFabPanelOpen(fabPanel.hidden);
    }
  };
  window.addEventListener('pointerup', endFabDrag);
  window.addEventListener('pointercancel', endFabDrag);

  // Dragging entire #bottom-dock OR any mode bar handle / floating widget across 8 anchor zones
  let dockDrag = null;

  function configureSnapZones(allowedAnchors = LAYOUT_DOCK_POSITIONS) {
    for (const [zPos, zEl] of snapZoneEls.entries()) {
      zEl.classList.toggle('is-disabled', !allowedAnchors.includes(zPos));
      zEl.classList.remove('is-hovered');
    }
  }

  function getSnapZoneAtPoint(e, allowedAnchors = LAYOUT_DOCK_POSITIONS) {
    const wsRect = workspace ? measureLogicalRect(workspace) : null;
    if (!wsRect) return allowedAnchors[0] || 'bottom-center';
    const pt = getLogicalPointInContainer(workspace, e);
    const rx = Math.max(0, Math.min(1, pt.x / Math.max(1, wsRect.width)));
    const ry = Math.max(0, Math.min(1, pt.y / Math.max(1, wsRect.height)));

    let candidate = 'bottom-center';
    if (ry < 0.28) {
      candidate = rx < 0.34 ? 'top-left' : rx > 0.66 ? 'top-right' : 'top-center';
    } else if (ry > 0.66) {
      candidate = rx < 0.34 ? 'bottom-left' : rx > 0.66 ? 'bottom-right' : 'bottom-center';
    } else if (allowedAnchors.includes('left') || allowedAnchors.includes('right')) {
      candidate = rx < 0.5 ? 'left' : 'right';
    } else {
      const row = ry < 0.5 ? 'top' : 'bottom';
      candidate = rx < 0.34 ? `${row}-left` : rx > 0.66 ? `${row}-right` : `${row}-center`;
    }

    if (!allowedAnchors.includes(candidate)) {
      const row = candidate.startsWith('top-') ? 'top' : 'bottom';
      return `${row}-center`;
    }
    return candidate;
  }

  function startBarAnchorDrag(e, { kind, barId = null, targetEl, allowedAnchors, currentAnchor }) {
    const pt = clientToViewportPoint(e);
    dockDrag = {
      pointerId: e.pointerId,
      kind,
      barId,
      targetEl,
      allowedAnchors: allowedAnchors || LAYOUT_DOCK_POSITIONS,
      startX: pt.x,
      startY: pt.y,
      active: false,
      hoverPos: currentAnchor,
    };
  }

  dockHandle?.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    startBarAnchorDrag(e, {
      kind: 'pose-dock',
      targetEl: bottomDock,
      allowedAnchors: LAYOUT_DOCK_POSITIONS,
      currentAnchor: config.gizmoDockPosition,
    });
    dockHandle.setPointerCapture?.(e.pointerId);
  });

  // Capture mode bar handle or widget drag start
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (e.target.closest('#le-fab-btn, #le-fab-panel, .le-bar-collapse-btn')) return;

      const barHandle = e.target.closest('.le-mode-bar-handle');
      if (barHandle) {
        const barId = barHandle.dataset.leBarHandle;
        const meta = MODE_LAYOUT_BAR_META[barId];
        if (!meta) return;
        e.preventDefault();
        e.stopPropagation();
        const barEl = getModeBarElement(barId, document);
        const curAnchor = config.modeBars?.[barId]?.anchor || meta.defaultAnchor;
        startBarAnchorDrag(e, {
          kind: 'mode-bar',
          barId,
          targetEl: barEl,
          allowedAnchors: meta.allowedAnchors || LAYOUT_DOCK_POSITIONS,
          currentAnchor: curAnchor,
        });
        return;
      }

      // Direct widget drag / tap (#paint-top-left, #paint-uv-card, #ik-view-gizmo, #anim-top-left / #btn-anim-menu)
      const widgetEl = e.target.closest(
        '#paint-top-left, #paint-uv-card, #ik-view-gizmo, #anim-top-left'
      );
      if (widgetEl) {
        const barId = widgetEl.dataset.modeBarId || widgetEl.id;
        const meta = MODE_LAYOUT_BAR_META[barId];
        if (!meta) return;
        e.preventDefault();
        e.stopPropagation();
        const curAnchor = config.modeBars?.[barId]?.anchor || meta.defaultAnchor;
        startBarAnchorDrag(e, {
          kind: 'mode-widget',
          barId,
          targetEl: widgetEl,
          allowedAnchors: meta.allowedAnchors || LAYOUT_DOCK_POSITIONS,
          currentAnchor: curAnchor,
        });
      }
    },
    true
  );

  window.addEventListener('pointermove', (e) => {
    if (!dockDrag || e.pointerId !== dockDrag.pointerId) return;
    const pt = clientToViewportPoint(e);
    if (!dockDrag.active && Math.hypot(pt.x - dockDrag.startX, pt.y - dockDrag.startY) >= 6) {
      dockDrag.active = true;
      suppressClickUntil = performance.now() + 550;
      configureSnapZones(dockDrag.allowedAnchors);
      snapOverlay.hidden = false;
      dockDrag.targetEl?.classList.add('is-dock-moving');
    }
    if (dockDrag.active) {
      const pos = getSnapZoneAtPoint(e, dockDrag.allowedAnchors);
      dockDrag.hoverPos = pos;
      for (const [zPos, zEl] of snapZoneEls.entries()) {
        zEl.classList.toggle('is-hovered', zPos === pos);
      }
    }
  });

  const endDockDrag = (e) => {
    if (!dockDrag || e.pointerId !== dockDrag.pointerId) return;
    const d = dockDrag;
    dockDrag = null;
    snapOverlay.hidden = true;
    d.targetEl?.classList.remove('is-dock-moving');
    if (d.active && d.hoverPos) {
      suppressClickUntil = performance.now() + 500;
      if (d.kind === 'pose-dock') {
        commitChange(setGizmoDockPosition(config, d.hoverPos));
        setStatus(`Barra del Gizmo movida a: ${LAYOUT_DOCK_POSITION_LABELS[d.hoverPos]}.`);
      } else if (d.barId) {
        selectModeBar(d.barId, { openMenu: false });
        commitChange(updateModeBarConfig(config, d.barId, { anchor: d.hoverPos }));
        setStatus(`${MODE_LAYOUT_BAR_META[d.barId]?.label || 'Barra'} movida a: ${LAYOUT_DOCK_POSITION_LABELS[d.hoverPos]}.`);
      }
    } else if (d.barId) {
      suppressClickUntil = performance.now() + 300;
      selectModeBar(d.barId, { openMenu: false });
      setStatus(`Barra seleccionada: ${MODE_LAYOUT_BAR_META[d.barId]?.label || d.barId}`);
    }
  };
  window.addEventListener('pointerup', endDockDrag);
  window.addEventListener('pointercancel', endDockDrag);

  // Individual Button Drag & Reorder + Stretchy Drop Preview + Long-Press Selection (Pose + Modes)
  let itemGesture = null;
  let dropPreviewEl = null;

  function removeDropPreview() {
    if (dropPreviewEl && dropPreviewEl.parentElement) {
      dropPreviewEl.remove();
    }
    dropPreviewEl = null;
  }

  function clearDropHighlights() {
    for (const cid of LAYOUT_CONTAINERS) {
      containerEls[cid]?.classList.remove('is-le-drop-target');
    }
    document.querySelectorAll('[data-mode-bar-id].is-le-drop-target').forEach((el) => {
      el.classList.remove('is-le-drop-target');
    });
  }

  function findDropTarget(e, dragState) {
    const vpPt = clientToViewportPoint(e);
    if (dragState.scope === 'mode') {
      const meta = MODE_LAYOUT_ITEM_META[dragState.itemId];
      if (!meta || meta.fixedOrder) return null;
      const barEl = getModeBarElement(meta.barId, document);
      if (!barEl) return null;
      const isTimeline = Boolean(MODE_LAYOUT_BAR_META[meta.barId]?.isTimeline);
      const listTarget = isTimeline
        ? barEl.querySelector('.anim-tl-controls-left') || barEl
        : barEl;

      const slotList = Array.from(listTarget.children).filter((child) => {
        if (child === dragState.slotEl) return false;
        if (child.classList.contains('le-mode-bar-handle')) return false;
        if (child.classList.contains('le-bar-collapse-btn')) return false;
        if (child.classList.contains('le-drop-preview')) return false;
        if (child.classList.contains('tl-sep')) return false;
        const inner = child.matches('[data-mode-item-id]')
          ? child
          : child.querySelector('[data-mode-item-id]');
        if (!inner) return false;
        const m = MODE_LAYOUT_ITEM_META[inner.dataset.modeItemId];
        return Boolean(m && !m.fixedOrder);
      });

      const barCfg = config.modeBars?.[meta.barId] || createDefaultModeBarConfig(meta.barId);
      const isVertical = barCfg.orientation === 'vertical';
      let insertIndex = slotList.length;
      for (let i = 0; i < slotList.length; i++) {
        const ir = measureLogicalRect(slotList[i]);
        if (isVertical) {
          if (vpPt.y < ir.cy) {
            insertIndex = i;
            break;
          }
        } else if (vpPt.x < ir.cx) {
          insertIndex = i;
          break;
        }
      }

      return {
        scope: 'mode',
        barId: meta.barId,
        containerEl: listTarget,
        highlightEl: barEl,
        items: slotList,
        insertIndex,
      };
    }

    let bestCid = null;
    let bestDist = Infinity;

    for (const cid of LAYOUT_CONTAINERS) {
      const container = containerEls[cid];
      if (!container) continue;
      const isNestedUndo = Boolean(
        cid === 'undo-redo-bar' && bottomDock && container.parentElement === bottomDock
      );
      const r = measureLogicalRect(container);
      const pad = isNestedUndo ? 4 : 22;
      if (
        vpPt.x >= r.left - pad &&
        vpPt.x <= r.right + pad &&
        vpPt.y >= r.top - pad &&
        vpPt.y <= r.bottom + pad
      ) {
        const dx = Math.max(0, r.left - vpPt.x, vpPt.x - r.right);
        const dy = Math.max(0, r.top - vpPt.y, vpPt.y - r.bottom);
        const dist = dx + dy;
        if (dist < bestDist || (isNestedUndo && dist === 0 && bestDist === 0)) {
          bestDist = dist;
          bestCid = cid;
        }
      }
    }

    if (!bestCid) return null;

    const targetContainer = containerEls[bestCid];
    const items = Array.from(targetContainer.querySelectorAll(':scope > [data-layout-id]')).filter(
      (el) => el !== dragState.el
    );

    const isVerticalDock =
      bestCid === 'bottom-dock' &&
      (config.gizmoDockPosition === 'left' || config.gizmoDockPosition === 'right');

    let insertIndex = items.length;
    for (let i = 0; i < items.length; i++) {
      const ir = measureLogicalRect(items[i]);
      if (isVerticalDock) {
        if (vpPt.y < ir.cy) {
          insertIndex = i;
          break;
        }
      } else if (vpPt.x < ir.cx) {
        insertIndex = i;
        break;
      }
    }

    return {
      scope: 'pose',
      containerId: bestCid,
      containerEl: targetContainer,
      highlightEl: targetContainer,
      items,
      insertIndex,
    };
  }

  function updateDropPreview(dropInfo, dragState) {
    clearDropHighlights();
    if (!dropInfo) {
      removeDropPreview();
      return;
    }

    const { scope, containerId, containerEl, highlightEl, items, insertIndex } = dropInfo;
    (highlightEl || containerEl).classList.add('is-le-drop-target');

    if (!dropPreviewEl) {
      dropPreviewEl = document.createElement('div');
      dropPreviewEl.className = 'le-drop-preview';
    }

    if (scope === 'mode') {
      dropPreviewEl.style.width = `${Math.max(26, Math.round(dragState.dragW))}px`;
      dropPreviewEl.style.height = `${Math.max(26, Math.round(dragState.dragH))}px`;
      const refNode = items[insertIndex] || null;
      if (refNode && refNode.parentElement === containerEl) {
        containerEl.insertBefore(dropPreviewEl, refNode);
      } else {
        containerEl.appendChild(dropPreviewEl);
      }
      return;
    }

    const isTargetTopbar = containerId === 'topbar-left' || containerId === 'topbar-right';
    const targetW = isTargetTopbar
      ? Math.max(30, Math.min(110, Math.round(dragState.dragW * 0.92)))
      : Math.max(36, Math.round(dragState.dragW));
    const targetH = isTargetTopbar ? 28 : Math.max(34, Math.round(dragState.dragH));
    dropPreviewEl.style.width = `${targetW}px`;
    dropPreviewEl.style.height = `${targetH}px`;

    const refNode = items[insertIndex] || (containerId === 'bottom-dock' ? dom.dockUndoSep : null);
    if (refNode && refNode.parentElement === containerEl) {
      containerEl.insertBefore(dropPreviewEl, refNode);
    } else {
      containerEl.appendChild(dropPreviewEl);
    }
  }

  function startItemDragVisual(dragState, pt) {
    const targetForRect = dragState.slotEl || dragState.el;
    const rect = measureLogicalRect(targetForRect);
    dragState.dragW = rect.width;
    dragState.dragH = rect.height;
    dragState.offsetX = Math.max(8, Math.min(rect.width - 8, pt.x - rect.left));
    dragState.offsetY = Math.max(8, Math.min(rect.height - 8, pt.y - rect.top));

    const ghost = dragState.el.cloneNode(true);
    ghost.removeAttribute('id');
    ghost.classList.add('le-drag-ghost');
    ghost.classList.remove('is-le-selected', 'is-le-dragging-src');
    ghost.style.width = `${Math.round(rect.width)}px`;
    ghost.style.height = `${Math.round(rect.height)}px`;
    ghost.style.left = `${Math.round(pt.x - dragState.offsetX)}px`;
    ghost.style.top = `${Math.round(pt.y - dragState.offsetY)}px`;
    (appShell || document.body).appendChild(ghost);

    dragState.ghostEl = ghost;
    dragState.el.classList.add('is-le-dragging-src');
    document.body.classList.add('is-le-dragging');
  }

  function cleanupItemGesture() {
    if (!itemGesture) return;
    if (itemGesture.holdTimer) clearTimeout(itemGesture.holdTimer);
    itemGesture.el?.classList.remove('is-le-dragging-src', 'is-le-holding');
    itemGesture.ghostEl?.remove();
    removeDropPreview();
    clearDropHighlights();
    document.body.classList.remove('is-le-dragging');
    itemGesture = null;
  }

  document.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (e.target.closest('#le-dock-handle, .le-mode-bar-handle, .le-bar-collapse-btn, #le-fab-btn, #le-fab-panel')) return;

      const poseItemEl = e.target.closest('[data-layout-id]');
      if (poseItemEl && LAYOUT_CONTAINERS.includes(poseItemEl.parentElement?.id)) {
        const itemId = poseItemEl.dataset.layoutId;
        if (!itemId || !LAYOUT_ITEM_META[itemId]) return;

        const pt = clientToViewportPoint(e);
        cleanupItemGesture();

        poseItemEl.classList.add('is-le-holding');
        const gesture = {
          scope: 'pose',
          pointerId: e.pointerId,
          itemId,
          el: poseItemEl,
          slotEl: poseItemEl,
          canDragReorder: true,
          startX: pt.x,
          startY: pt.y,
          dragging: false,
          heldTriggered: false,
          ghostEl: null,
          lastDrop: null,
          dragW: poseItemEl.offsetWidth || 42,
          dragH: poseItemEl.offsetHeight || 34,
          offsetX: 20,
          offsetY: 16,
          holdTimer: 0,
        };

        gesture.holdTimer = setTimeout(() => {
          if (!itemGesture || itemGesture !== gesture || gesture.dragging) return;
          gesture.heldTriggered = true;
          suppressClickUntil = performance.now() + 500;
          poseItemEl.classList.remove('is-le-holding');
          try {
            navigator.vibrate?.(18);
          } catch (_) {}
          selectControl(itemId, { openMenu: true });
          setStatus(`Botón seleccionado: ${LAYOUT_ITEM_META[itemId]?.label || itemId}`);
        }, LONG_PRESS_MS);

        itemGesture = gesture;
        return;
      }

      const modeItemEl = e.target.closest('[data-mode-item-id]');
      if (modeItemEl) {
        const itemId = modeItemEl.dataset.modeItemId;
        const meta = MODE_LAYOUT_ITEM_META[itemId];
        if (!meta) return;

        const pt = clientToViewportPoint(e);
        cleanupItemGesture();

        modeItemEl.classList.add('is-le-holding');
        const slotEl = getModeItemSlotElement(modeItemEl);
        const gesture = {
          scope: 'mode',
          pointerId: e.pointerId,
          itemId,
          el: modeItemEl,
          slotEl,
          canDragReorder: !meta.fixedOrder,
          startX: pt.x,
          startY: pt.y,
          dragging: false,
          heldTriggered: false,
          ghostEl: null,
          lastDrop: null,
          dragW: modeItemEl.offsetWidth || 44,
          dragH: modeItemEl.offsetHeight || 36,
          offsetX: 20,
          offsetY: 18,
          holdTimer: 0,
        };

        gesture.holdTimer = setTimeout(() => {
          if (!itemGesture || itemGesture !== gesture || gesture.dragging) return;
          gesture.heldTriggered = true;
          suppressClickUntil = performance.now() + 500;
          modeItemEl.classList.remove('is-le-holding');
          try {
            navigator.vibrate?.(18);
          } catch (_) {}
          selectModeControl(itemId, { openMenu: true });
          setStatus(`Control seleccionado: ${meta.label}`);
        }, LONG_PRESS_MS);

        itemGesture = gesture;
      }
    },
    true
  );

  window.addEventListener(
    'pointermove',
    (e) => {
      if (!itemGesture || e.pointerId !== itemGesture.pointerId) return;
      const pt = clientToViewportPoint(e);
      const dist = Math.hypot(pt.x - itemGesture.startX, pt.y - itemGesture.startY);

      if (!itemGesture.dragging && dist >= DRAG_THRESHOLD_PX) {
        clearTimeout(itemGesture.holdTimer);
        itemGesture.holdTimer = 0;
        itemGesture.el.classList.remove('is-le-holding');
        if (itemGesture.heldTriggered || !itemGesture.canDragReorder) return;
        itemGesture.dragging = true;
        suppressClickUntil = performance.now() + 550;
        startItemDragVisual(itemGesture, pt);
      }

      if (itemGesture.dragging) {
        e.preventDefault();
        if (itemGesture.ghostEl) {
          itemGesture.ghostEl.style.left = `${Math.round(pt.x - itemGesture.offsetX)}px`;
          itemGesture.ghostEl.style.top = `${Math.round(pt.y - itemGesture.offsetY)}px`;
        }
        const dropInfo = findDropTarget(e, itemGesture);
        itemGesture.lastDrop = dropInfo;
        updateDropPreview(dropInfo, itemGesture);
      }
    },
    { capture: true, passive: false }
  );

  const finishItemGesture = (e) => {
    if (!itemGesture || e.pointerId !== itemGesture.pointerId) return;
    const g = itemGesture;
    if (g.dragging) {
      suppressClickUntil = performance.now() + 550;
      const drop = g.lastDrop || findDropTarget(e, g);
      cleanupItemGesture();
      if (drop && g.scope === 'pose') {
        const nextCfg = moveLayoutItem(config, g.itemId, drop.containerId, drop.insertIndex);
        commitChange(nextCfg);
        selectControl(g.itemId, { openMenu: false });
      } else if (drop && g.scope === 'mode') {
        const locBefore = findModeItemIndex(config, g.itemId);
        let rawInsert = drop.insertIndex;
        if (locBefore && rawInsert > locBefore.index) {
          rawInsert += 1;
        }
        const nextCfg = moveModeItemToIndex(config, g.itemId, rawInsert);
        commitChange(nextCfg);
        selectModeControl(g.itemId, { openMenu: false });
      }
    } else {
      cleanupItemGesture();
    }
  };
  window.addEventListener('pointerup', finishItemGesture, true);
  window.addEventListener('pointercancel', finishItemGesture, true);

  // Non-destructive Sandbox Guard
  const ALLOWED_IN_SANDBOX_CLICK = [
    '#le-fab-btn',
    '#le-fab-panel',
    '#le-dock-handle',
    '.le-mode-bar-handle',
    '.le-bar-collapse-btn',
    '#le-snap-overlay',
    '#btn-nav-scene',
    '#btn-nav-object',
    '#btn-nav-settings',
    '#btn-nav-outliner',
    '#popover-backdrop',
    '#btn-close-outliner',
    '#btn-export-sub-toggle',
    '[data-scene-sec]',
    '[data-malla-sub]',
    '[data-obj-sub]',
    '[data-set-sub]',
    '#rig-mode-choice-modal button',
  ].join(', ');

  document.addEventListener(
    'click',
    (e) => {
      if (performance.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        return;
      }

      if (e.target.closest(ALLOWED_IN_SANDBOX_CLICK)) {
        return;
      }

      const modeItemEl = e.target.closest('[data-mode-item-id]');
      if (modeItemEl) {
        const itemId = modeItemEl.dataset.modeItemId;
        if (itemId && MODE_LAYOUT_ITEM_META[itemId]) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          selectModeControl(itemId, { openMenu: false });
          setStatus(`Control seleccionado: ${MODE_LAYOUT_ITEM_META[itemId].label}`);
          return;
        }
      }

      const widgetEl = e.target.closest('[data-mode-bar-id]');
      if (widgetEl && MODE_LAYOUT_BAR_META[widgetEl.dataset.modeBarId]?.isWidget) {
        const barId = widgetEl.dataset.modeBarId;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        selectModeBar(barId, { openMenu: false });
        setStatus(`Widget seleccionado: ${MODE_LAYOUT_BAR_META[barId].label}`);
        return;
      }

      const itemEl = e.target.closest('[data-layout-id]');
      if (itemEl) {
        const itemId = itemEl.dataset.layoutId;
        if (itemId && LAYOUT_ITEM_META[itemId]) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          selectControl(itemId, { openMenu: false });
          setStatus(`Botón seleccionado: ${LAYOUT_ITEM_META[itemId].label}`);
          return;
        }
      }

      if (e.target.closest('.app-shell')) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        notifySandbox();
      }
    },
    true
  );

  // Block editing input changes inside studio menus (still allow Layout Editor FAB controls)
  const blockFormMutation = (e) => {
    if (e.target.closest('#le-fab-panel')) return;
    if (e.target.closest('.app-shell')) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      notifySandbox('Modo editor de interfaz: los ajustes de escena no se modifican aquí.');
    }
  };
  document.addEventListener('change', blockFormMutation, true);
  document.addEventListener('submit', blockFormMutation, true);

  window.addEventListener(
    'keydown',
    (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const key = String(e.key || '').toLowerCase();
        if (key === 'z') {
          e.preventDefault();
          e.stopPropagation();
          if (e.shiftKey) handleEditorRedo();
          else handleEditorUndo();
          return;
        }
        if (key === 'y') {
          e.preventDefault();
          e.stopPropagation();
          handleEditorRedo();
          return;
        }
      }
      if (e.target.closest('#le-fab-panel')) return;
      if (e.key === 'Escape') {
        if (!fabPanel.hidden) {
          setFabPanelOpen(false);
        }
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    },
    true
  );

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-le-collapse-target="anim-timeline"]')) {
      requestAnimationFrame(() => drawTimelineCanvas());
    }
  });

  window.addEventListener('resize', () => {
    clampAndPlaceFab();
  });

  closeAllPopovers();
  applyAndSave(config, { skipSave: true });
  requestAnimationFrame(() => clampAndPlaceFab());

  return {
    getConfig: () => config,
    applyAndSave,
    switchEditorWorkspace,
  };
}
