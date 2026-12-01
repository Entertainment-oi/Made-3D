import {
  clientToLocalPoint,
  clientToViewportPoint,
  getLogicalViewportSize,
  getLogicalSafeAreaInsets,
} from '../../made3d.module.js';
import { dom, setStatus } from '../dom.js';
import { viewport } from '../store.js';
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
  createDefaultItemStyle,
  createDefaultContainerStyle,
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

function getLogicalContainerSize(container) {
  if (!container) return { w: 0, h: 0 };
  return {
    w: container.clientWidth || container.offsetWidth || 0,
    h: container.clientHeight || container.offsetHeight || 0,
  };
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
  let selectedItemId = null;
  let selectedContainerId = 'bottom-dock';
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

  // Subtle top editor hint pill
  const modeLabel = mode === 'vertical' ? 'Vertical' : 'Horizontal';
  let editorBanner = document.getElementById('le-mode-banner');
  if (!editorBanner && workspace) {
    editorBanner = document.createElement('div');
    editorBanner.id = 'le-mode-banner';
    editorBanner.className = 'le-mode-banner';
    editorBanner.innerHTML =
      '<span class="le-banner-dot" aria-hidden="true"></span>' +
      `<span id="le-banner-text">Editor ${modeLabel} · ${activeProfile.name} · Arrastra botones o mantén pulsado</span>`;
    workspace.appendChild(editorBanner);
  }

  // 8-zone Snap Overlay for moving #bottom-dock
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
        <strong id="le-fab-profile-title">${activeProfile.name}</strong>
        <small>Editor · Modo ${modeLabel}</small>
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

    <div class="le-fab-tabs" role="tablist" aria-label="Secciones del editor">
      <button type="button" role="tab" class="le-fab-tab is-active" data-le-tab="botones" aria-selected="true">Botones</button>
      <button type="button" role="tab" class="le-fab-tab" data-le-tab="posicion" aria-selected="false">Posición</button>
      <button type="button" role="tab" class="le-fab-tab" data-le-tab="preferencias" aria-selected="false">Preferencias</button>
    </div>

    <div class="le-fab-scroll" id="le-fab-scroll">
      <div class="le-tab-pane" data-le-pane="botones">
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
          <div class="le-item-actions">
            <span class="le-inline-note">Escala la barra sin deformar sus botones</span>
            <button type="button" id="le-container-reset" class="le-mini-btn">Restablecer barra</button>
          </div>
        </div>
      </div>

      <div class="le-tab-pane" data-le-pane="posicion" hidden>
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

      <div class="le-tab-pane" data-le-pane="preferencias" hidden>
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

        <div class="le-fab-sec">
          <div class="le-sec-head">
            <span>Restablecer perfil</span>
          </div>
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
    const panelW = Math.min(308, Math.max(200, vp.width - padLeft - padRight));
    const maxPanelH = Math.max(180, vp.height - minTop - padBottom);
    fabPanel.style.width = `${panelW}px`;
    fabPanel.style.maxHeight = `${maxPanelH}px`;

    const panelH = Math.min(maxPanelH, fabPanel.offsetHeight || 360);
    const btnW = fabBtn.offsetWidth || 46;
    const btnH = fabBtn.offsetHeight || 46;

    // Prefer opening to the left of the FAB button if on right half, else to the right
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

  function applyAndSave(nextConfig, { skipSave = false } = {}) {
    config = applyLayoutConfigToDom(nextConfig, document, { isLayoutEditor: true });
    ensureDockHandleFirst();
    if (editorBanner) {
      editorBanner.classList.toggle('is-bottom', String(config.gizmoDockPosition || '').startsWith('top-'));
    }
    if (!skipSave) {
      saveLayoutProfileConfig(mode, activeProfile.id, config);
    }
    highlightSelectedElement();
    syncFabInspectorUI();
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

  function highlightSelectedElement() {
    document.querySelectorAll('[data-layout-id].is-le-selected').forEach((el) => {
      el.classList.remove('is-le-selected');
    });
    if (!selectedItemId) return;
    const el = getLayoutItemElement(selectedItemId, document);
    if (el) el.classList.add('is-le-selected');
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

  // Populate item dropdowns and container dropdown once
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

    if (dockPosBadge) {
      dockPosBadge.textContent = LAYOUT_DOCK_POSITION_LABELS[config.gizmoDockPosition] || config.gizmoDockPosition;
    }
    fabPanel.querySelectorAll('[data-le-dock-pos]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.leDockPos === config.gizmoDockPosition);
    });

    syncHistoryButtons();
    syncAllRanges(fabPanel);
    fabScrollbar?.sync();
  }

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

  fabPanel.querySelector('#le-container-reset')?.addEventListener('click', () => {
    commitChange(resetLayoutContainer(config, selectedContainerId));
    setStatus(`${LAYOUT_CONTAINER_LABELS[selectedContainerId] || 'Barra'} restablecida.`);
  });

  fabPanel.querySelectorAll('[data-le-label-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!selectedItemId) return;
      commitChange(updateLayoutItemStyle(config, selectedItemId, { labelMode: btn.dataset.leLabelMode }));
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

  fabPanel.querySelector('#le-item-hidden')?.addEventListener('change', (e) => {
    if (!selectedItemId) return;
    commitChange(updateLayoutItemStyle(config, selectedItemId, { hidden: Boolean(e.target.checked) }));
  });

  fabPanel.querySelector('#le-item-reset')?.addEventListener('click', () => {
    if (!selectedItemId) return;
    const label = LAYOUT_ITEM_META[selectedItemId]?.label || selectedItemId;
    const defCid = LAYOUT_ITEM_META[selectedItemId]?.defaultContainer;
    if (defCid) selectedContainerId = defCid;
    commitChange(resetLayoutItem(config, selectedItemId));
    setStatus(`Botón "${label}" restablecido.`);
  });

  fabPanel.querySelectorAll('[data-le-dock-pos]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextPos = btn.dataset.leDockPos;
      commitChange(setGizmoDockPosition(config, nextPos));
      setStatus(`Barra del Gizmo movida a: ${LAYOUT_DOCK_POSITION_LABELS[nextPos]}.`);
    });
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

  // Dragging entire Gizmo Toolbar (#bottom-dock) via #le-dock-handle across 8 anchor zones
  let dockDrag = null;
  function getSnapZoneAtPoint(e) {
    const wsRect = workspace ? measureLogicalRect(workspace) : null;
    if (!wsRect) return 'bottom-center';
    const pt = getLogicalPointInContainer(workspace, e);
    const rx = Math.max(0, Math.min(1, pt.x / Math.max(1, wsRect.width)));
    const ry = Math.max(0, Math.min(1, pt.y / Math.max(1, wsRect.height)));

    if (ry < 0.28) {
      if (rx < 0.34) return 'top-left';
      if (rx > 0.66) return 'top-right';
      return 'top-center';
    }
    if (ry > 0.66) {
      if (rx < 0.34) return 'bottom-left';
      if (rx > 0.66) return 'bottom-right';
      return 'bottom-center';
    }
    return rx < 0.5 ? 'left' : 'right';
  }

  dockHandle?.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const pt = clientToViewportPoint(e);
    dockDrag = {
      pointerId: e.pointerId,
      startX: pt.x,
      startY: pt.y,
      active: false,
      hoverPos: config.gizmoDockPosition,
    };
    dockHandle.setPointerCapture?.(e.pointerId);
  });

  window.addEventListener('pointermove', (e) => {
    if (!dockDrag || e.pointerId !== dockDrag.pointerId) return;
    const pt = clientToViewportPoint(e);
    if (!dockDrag.active && Math.hypot(pt.x - dockDrag.startX, pt.y - dockDrag.startY) >= 6) {
      dockDrag.active = true;
      snapOverlay.hidden = false;
      bottomDock?.classList.add('is-dock-moving');
    }
    if (dockDrag.active) {
      const pos = getSnapZoneAtPoint(e);
      dockDrag.hoverPos = pos;
      for (const [zPos, zEl] of snapZoneEls.entries()) {
        zEl.classList.toggle('is-hovered', zPos === pos);
      }
    }
  });

  const endDockDrag = (e) => {
    if (!dockDrag || e.pointerId !== dockDrag.pointerId) return;
    const wasActive = dockDrag.active;
    const nextPos = dockDrag.hoverPos;
    dockDrag = null;
    snapOverlay.hidden = true;
    bottomDock?.classList.remove('is-dock-moving');
    if (wasActive && nextPos) {
      commitChange(setGizmoDockPosition(config, nextPos));
      setStatus(`Barra del Gizmo movida a: ${LAYOUT_DOCK_POSITION_LABELS[nextPos]}.`);
    }
  };
  window.addEventListener('pointerup', endDockDrag);
  window.addEventListener('pointercancel', endDockDrag);

  // Individual Button Drag & Reorder + Stretchy Drop Preview + Long-Press Selection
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
  }

  function findDropTarget(e, dragState) {
    const vpPt = clientToViewportPoint(e);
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
      containerId: bestCid,
      containerEl: targetContainer,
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

    const { containerId, containerEl, items, insertIndex } = dropInfo;
    containerEl.classList.add('is-le-drop-target');

    if (!dropPreviewEl) {
      dropPreviewEl = document.createElement('div');
      dropPreviewEl.className = 'le-drop-preview';
    }

    // Dynamic preview slot sizing based on dragged button + target context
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
    const rect = measureLogicalRect(dragState.el);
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
      if (e.target.closest('#le-dock-handle, #le-fab-btn, #le-fab-panel')) return;
      const itemEl = e.target.closest('[data-layout-id]');
      if (!itemEl) return;
      const cid = itemEl.parentElement?.id;
      if (!LAYOUT_CONTAINERS.includes(cid)) return;

      const itemId = itemEl.dataset.layoutId;
      if (!itemId || !LAYOUT_ITEM_META[itemId]) return;

      const pt = clientToViewportPoint(e);
      cleanupItemGesture();

      itemEl.classList.add('is-le-holding');
      const gesture = {
        pointerId: e.pointerId,
        itemId,
        el: itemEl,
        startX: pt.x,
        startY: pt.y,
        dragging: false,
        heldTriggered: false,
        ghostEl: null,
        lastDrop: null,
        dragW: itemEl.offsetWidth || 42,
        dragH: itemEl.offsetHeight || 34,
        offsetX: 20,
        offsetY: 16,
        holdTimer: 0,
      };

      gesture.holdTimer = setTimeout(() => {
        if (!itemGesture || itemGesture !== gesture || gesture.dragging) return;
        gesture.heldTriggered = true;
        suppressClickUntil = performance.now() + 500;
        itemEl.classList.remove('is-le-holding');
        try {
          navigator.vibrate?.(18);
        } catch (_) {}
        selectControl(itemId, { openMenu: true });
        setStatus(`Botón seleccionado: ${LAYOUT_ITEM_META[itemId]?.label || itemId}`);
      }, LONG_PRESS_MS);

      itemGesture = gesture;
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
        if (itemGesture.heldTriggered) return;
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
      if (drop) {
        const nextCfg = moveLayoutItem(config, g.itemId, drop.containerId, drop.insertIndex);
        commitChange(nextCfg);
        selectControl(g.itemId, { openMenu: false });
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
    '#le-snap-overlay',
    '#btn-nav-scene',
    '#btn-nav-object',
    '#btn-nav-mode',
    '#btn-nav-settings',
    '#btn-nav-outliner',
    '#popover-backdrop',
    '#btn-close-outliner',
    '#btn-export-sub-toggle',
    '[data-scene-sec]',
    '[data-malla-sub]',
    '[data-obj-sub]',
    '[data-set-sub]',
    '#menu-mode [data-app-mode]',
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

  window.addEventListener('resize', () => {
    clampAndPlaceFab();
  });

  applyAndSave(config, { skipSave: true });
  requestAnimationFrame(() => clampAndPlaceFab());

  return {
    getConfig: () => config,
    applyAndSave,
  };
}
