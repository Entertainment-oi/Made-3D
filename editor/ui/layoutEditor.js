import {
  clientToLocalPoint,
  clientToViewportPoint,
  getLogicalViewportSize,
} from '../../made3d.module.js';
import { dom, setStatus } from '../dom.js';
import { viewport } from '../store.js';
import { navigateWithPreload } from './pageTransition.js';
import { bindScrollbar } from './scrollbars.js';
import {
  LAYOUT_CONTAINERS,
  LAYOUT_CONTAINER_LABELS,
  LAYOUT_DOCK_POSITIONS,
  LAYOUT_DOCK_POSITION_LABELS,
  LAYOUT_ITEM_META,
  ALL_LAYOUT_ITEM_IDS,
  createDefaultItemStyle,
  readLayoutConfig,
  writeLayoutConfig,
  resetLayoutConfig,
  moveLayoutItem,
  setGizmoDockPosition,
  updateLayoutItemStyle,
  resetLayoutItem,
  findItemContainer,
  serializeLayoutConfigJson,
  parseLayoutConfigJson,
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

export function getLayoutEditorMode() {
  if (typeof window === 'undefined') return '';
  try {
    const val = new URLSearchParams(window.location.search).get('layoutEditor');
    return val === 'horizontal' ? 'horizontal' : '';
  } catch (_) {
    return '';
  }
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
  const mode = getLayoutEditorMode();
  if (!mode) return null;

  viewport.isLayoutEditor = true;
  if (viewport.gizmo) {
    viewport.gizmo.enabled = false;
  }

  document.documentElement.classList.add('is-layout-editor');
  document.documentElement.dataset.layoutEditorMode = mode;

  let config = readLayoutConfig(mode);
  let selectedItemId = null;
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
  let editorBanner = document.getElementById('le-mode-banner');
  if (!editorBanner && workspace) {
    editorBanner = document.createElement('div');
    editorBanner.id = 'le-mode-banner';
    editorBanner.className = 'le-mode-banner';
    editorBanner.innerHTML =
      '<span class="le-banner-dot" aria-hidden="true"></span>' +
      '<span>Editor Horizontal · Arrastra botones · Mantén pulsado para editar</span>';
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
        <strong>Editor de controles</strong>
        <small>Modo Horizontal</small>
      </div>
      <button type="button" id="le-fab-close" class="xyz-panel-close" aria-label="Cerrar menú">×</button>
    </div>
    <div class="le-fab-scroll" id="le-fab-scroll">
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
            <span>Opacidad</span>
            <strong id="le-opacity-val">100%</strong>
          </div>
          <input type="range" id="le-opacity-range" min="0.25" max="1" step="0.05" value="1" />

          <div class="le-field-row">
            <span>Texto del botón</span>
          </div>
          <div class="le-seg-row" id="le-label-seg" role="group" aria-label="Texto del botón">
            <button type="button" class="le-seg-btn" data-le-label-mode="auto">Auto</button>
            <button type="button" class="le-seg-btn" data-le-label-mode="show">Mostrar</button>
            <button type="button" class="le-seg-btn" data-le-label-mode="hide">Ocultar</button>
          </div>

          <div class="le-field-row">
            <span>Mover a barra</span>
          </div>
          <div class="le-move-grid" id="le-move-grid">
            <button type="button" class="le-mini-btn" data-le-move-to="topbar-left">Sup. Izq</button>
            <button type="button" class="le-mini-btn" data-le-move-to="topbar-right">Sup. Der</button>
            <button type="button" class="le-mini-btn" data-le-move-to="bottom-dock">Gizmo</button>
            <button type="button" class="le-mini-btn" data-le-move-to="undo-redo-bar">Deshacer</button>
          </div>

          <div class="le-item-actions">
            <label class="le-check-row">
              <input type="checkbox" id="le-item-hidden" />
              <span>Ocultar botón</span>
            </label>
            <button type="button" id="le-item-reset" class="le-mini-btn">Restablecer botón</button>
          </div>
        </div>
        <p id="le-item-empty-hint" class="le-empty-hint">
          Mantén presionado un botón de arriba o del Gizmo (o elígelo arriba) para cambiar su tamaño, visibilidad o barra.
        </p>
      </div>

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
          <span>Compartir controles (JSON)</span>
        </div>
        <div class="le-json-actions">
          <button type="button" id="le-json-copy" class="le-mini-btn">Copiar JSON</button>
          <button type="button" id="le-json-download" class="le-mini-btn">Descargar .json</button>
          <button type="button" id="le-json-upload" class="le-mini-btn">Subir .json</button>
        </div>
        <input type="file" id="le-json-file" class="sr-only" accept=".json,application/json" />
        <textarea id="le-json-text" class="le-json-textarea" rows="4" spellcheck="false" placeholder="Pega aquí un JSON de controles para cargarlo..."></textarea>
        <div class="le-json-apply-row">
          <button type="button" id="le-json-apply" class="le-mini-btn is-accent">Aplicar JSON</button>
        </div>
      </div>

      <div class="le-fab-sec le-fab-footer-actions">
        <button type="button" id="le-reset-all" class="le-action-btn is-danger">Restablecer todo</button>
        <button type="button" id="le-exit-editor" class="le-action-btn is-primary">Salir de editar</button>
      </div>
    </div>
  `;

  (appShell || document.body).appendChild(fabBtn);
  (appShell || document.body).appendChild(fabPanel);

  const fabScrollEl = fabPanel.querySelector('#le-fab-scroll');
  const fabScrollbar = bindScrollbar(fabScrollEl, { axis: 'y' });

  // Floating button position in logical viewport space
  const initialSize = getLogicalViewportSize();
  const fabPos = {
    x: Math.max(12, initialSize.width - 66),
    y: Math.max(58, Math.round(initialSize.height * 0.42)),
  };

  function clampAndPlaceFab() {
    const vp = getLogicalViewportSize();
    const btnW = fabBtn.offsetWidth || 46;
    const btnH = fabBtn.offsetHeight || 46;
    fabPos.x = Math.max(8, Math.min(vp.width - btnW - 8, fabPos.x));
    fabPos.y = Math.max(50, Math.min(vp.height - btnH - 8, fabPos.y));
    fabBtn.style.left = `${Math.round(fabPos.x)}px`;
    fabBtn.style.top = `${Math.round(fabPos.y)}px`;
    positionFabPanel();
  }

  function positionFabPanel() {
    if (fabPanel.hidden) return;
    const vp = getLogicalViewportSize();
    const pad = 10;
    const panelW = Math.min(308, Math.max(230, vp.width - pad * 2));
    const maxPanelH = Math.max(200, vp.height - 68);
    fabPanel.style.width = `${panelW}px`;
    fabPanel.style.maxHeight = `${maxPanelH}px`;

    const panelH = Math.min(maxPanelH, fabPanel.offsetHeight || 360);
    const btnW = fabBtn.offsetWidth || 46;
    const btnH = fabBtn.offsetHeight || 46;

    // Prefer opening to the left of the FAB button if on right half, else to the right
    let px = fabPos.x > vp.width * 0.5 ? fabPos.x - panelW - 10 : fabPos.x + btnW + 10;
    if (px < pad || px + panelW > vp.width - pad) {
      px = Math.max(pad, Math.min(vp.width - panelW - pad, fabPos.x + btnW * 0.5 - panelW * 0.5));
    }
    let py = fabPos.y + btnH * 0.5 - panelH * 0.45;
    py = Math.max(50, Math.min(vp.height - panelH - pad, py));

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
        fabScrollbar?.sync();
      });
    }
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

  function applyAndSave(nextConfig, { skipSave = false } = {}) {
    config = applyLayoutConfigToDom(nextConfig, document, { isLayoutEditor: true });
    ensureDockHandleFirst();
    if (!skipSave) {
      writeLayoutConfig(config);
    }
    highlightSelectedElement();
    syncFabInspectorUI();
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
    highlightSelectedElement();
    syncFabInspectorUI();
    if (openMenu) {
      setFabPanelOpen(true);
    }
  }

  // Populate item dropdown once
  const itemSelectEl = fabPanel.querySelector('#le-item-select');
  if (itemSelectEl) {
    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = '— Elige un botón o mantén pulsado —';
    itemSelectEl.appendChild(emptyOpt);
    for (const id of ALL_LAYOUT_ITEM_IDS) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = LAYOUT_ITEM_META[id]?.label || id;
      itemSelectEl.appendChild(opt);
    }
  }

  function syncFabInspectorUI() {
    const selectedBadge = fabPanel.querySelector('#le-selected-badge');
    const itemEditor = fabPanel.querySelector('#le-item-editor');
    const emptyHint = fabPanel.querySelector('#le-item-empty-hint');
    const scaleRange = fabPanel.querySelector('#le-scale-range');
    const scaleVal = fabPanel.querySelector('#le-scale-val');
    const opacityRange = fabPanel.querySelector('#le-opacity-range');
    const opacityVal = fabPanel.querySelector('#le-opacity-val');
    const hiddenChk = fabPanel.querySelector('#le-item-hidden');
    const dockPosBadge = fabPanel.querySelector('#le-dock-pos-badge');
    const jsonTextarea = fabPanel.querySelector('#le-json-text');

    if (itemSelectEl) itemSelectEl.value = selectedItemId || '';

    const hasSel = Boolean(selectedItemId && LAYOUT_ITEM_META[selectedItemId]);
    if (selectedBadge) {
      selectedBadge.textContent = hasSel ? LAYOUT_ITEM_META[selectedItemId].label : 'Ninguno';
    }
    if (itemEditor) itemEditor.hidden = !hasSel;
    if (emptyHint) emptyHint.hidden = hasSel;

    if (hasSel) {
      const style = config.items[selectedItemId] || createDefaultItemStyle();
      const loc = findItemContainer(config, selectedItemId);

      if (scaleRange) scaleRange.value = String(style.scale);
      if (scaleVal) scaleVal.textContent = `${Math.round(style.scale * 100)}%`;
      if (opacityRange) opacityRange.value = String(style.opacity);
      if (opacityVal) opacityVal.textContent = `${Math.round(style.opacity * 100)}%`;
      if (hiddenChk) hiddenChk.checked = Boolean(style.hidden);

      fabPanel.querySelectorAll('[data-le-label-mode]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.leLabelMode === style.labelMode);
      });
      fabPanel.querySelectorAll('[data-le-move-to]').forEach((btn) => {
        btn.classList.toggle('is-active', loc?.containerId === btn.dataset.leMoveTo);
      });
    }

    if (dockPosBadge) {
      dockPosBadge.textContent = LAYOUT_DOCK_POSITION_LABELS[config.gizmoDockPosition] || config.gizmoDockPosition;
    }
    fabPanel.querySelectorAll('[data-le-dock-pos]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.leDockPos === config.gizmoDockPosition);
    });

    if (jsonTextarea && document.activeElement !== jsonTextarea) {
      jsonTextarea.value = serializeLayoutConfigJson(config);
    }

    fabScrollbar?.sync();
  }

  // Bind inspector controls inside #le-fab-panel
  fabPanel.querySelector('#le-fab-close')?.addEventListener('click', () => setFabPanelOpen(false));
  itemSelectEl?.addEventListener('change', (e) => {
    selectControl(e.target.value || null, { openMenu: false });
  });

  fabPanel.querySelector('#le-scale-range')?.addEventListener('input', (e) => {
    if (!selectedItemId) return;
    applyAndSave(updateLayoutItemStyle(config, selectedItemId, { scale: Number(e.target.value) }));
  });
  fabPanel.querySelector('#le-opacity-range')?.addEventListener('input', (e) => {
    if (!selectedItemId) return;
    applyAndSave(updateLayoutItemStyle(config, selectedItemId, { opacity: Number(e.target.value) }));
  });
  fabPanel.querySelectorAll('[data-le-label-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!selectedItemId) return;
      applyAndSave(updateLayoutItemStyle(config, selectedItemId, { labelMode: btn.dataset.leLabelMode }));
    });
  });
  fabPanel.querySelectorAll('[data-le-move-to]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!selectedItemId) return;
      const targetCid = btn.dataset.leMoveTo;
      applyAndSave(moveLayoutItem(config, selectedItemId, targetCid));
      setStatus(`Botón "${LAYOUT_ITEM_META[selectedItemId]?.label}" movido a ${LAYOUT_CONTAINER_LABELS[targetCid]}.`);
    });
  });
  fabPanel.querySelector('#le-item-hidden')?.addEventListener('change', (e) => {
    if (!selectedItemId) return;
    applyAndSave(updateLayoutItemStyle(config, selectedItemId, { hidden: Boolean(e.target.checked) }));
  });
  fabPanel.querySelector('#le-item-reset')?.addEventListener('click', () => {
    if (!selectedItemId) return;
    const label = LAYOUT_ITEM_META[selectedItemId]?.label || selectedItemId;
    applyAndSave(resetLayoutItem(config, selectedItemId));
    setStatus(`Botón "${label}" restablecido.`);
  });

  fabPanel.querySelectorAll('[data-le-dock-pos]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextPos = btn.dataset.leDockPos;
      applyAndSave(setGizmoDockPosition(config, nextPos));
      setStatus(`Barra del Gizmo movida a: ${LAYOUT_DOCK_POSITION_LABELS[nextPos]}.`);
    });
  });

  fabPanel.querySelector('#le-json-copy')?.addEventListener('click', async () => {
    const json = serializeLayoutConfigJson(config);
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(json);
        copied = true;
      }
    } catch (_) {
      copied = false;
    }
    if (!copied) {
      const ta = fabPanel.querySelector('#le-json-text');
      if (ta) {
        ta.value = json;
        ta.focus();
        ta.select();
        try {
          copied = document.execCommand('copy');
        } catch (_) {
          copied = false;
        }
      }
    }
    setStatus(copied ? 'Configuración JSON copiada al portapapeles.' : 'Selecciona y copia el JSON del recuadro.');
  });

  fabPanel.querySelector('#le-json-download')?.addEventListener('click', () => {
    const json = serializeLayoutConfigJson(config);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `made3d-controls-${mode}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`Archivo made3d-controls-${mode}.json descargado.`);
  });

  const jsonFileInput = fabPanel.querySelector('#le-json-file');
  fabPanel.querySelector('#le-json-upload')?.addEventListener('click', () => {
    jsonFileInput?.click();
  });
  jsonFileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseLayoutConfigJson(text, mode);
      if (!parsed.ok) {
        setStatus(parsed.error || 'Archivo JSON no válido.', true);
        return;
      }
      applyAndSave({ ...parsed.config, mode });
      setStatus('Configuración JSON importada y aplicada.');
    } catch (_) {
      setStatus('No se pudo leer el archivo JSON.', true);
    }
  });

  fabPanel.querySelector('#le-json-apply')?.addEventListener('click', () => {
    const ta = fabPanel.querySelector('#le-json-text');
    const parsed = parseLayoutConfigJson(ta?.value || '', mode);
    if (!parsed.ok) {
      setStatus(parsed.error || 'JSON inválido.', true);
      return;
    }
    applyAndSave({ ...parsed.config, mode });
    setStatus('Configuración JSON aplicada.');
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
    applyAndSave(resetLayoutConfig(mode));
    setStatus('Todos los controles fueron restablecidos a su estado original.');
  });

  fabPanel.querySelector('#le-exit-editor')?.addEventListener('click', () => {
    writeLayoutConfig(config);
    setFabPanelOpen(false);
    void navigateWithPreload('./settings.html?section=editor', {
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
      applyAndSave(setGizmoDockPosition(config, nextPos));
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
      const r = measureLogicalRect(container);
      const pad = 22;
      if (
        vpPt.x >= r.left - pad &&
        vpPt.x <= r.right + pad &&
        vpPt.y >= r.top - pad &&
        vpPt.y <= r.bottom + pad
      ) {
        const dx = Math.max(0, r.left - vpPt.x, vpPt.x - r.right);
        const dy = Math.max(0, r.top - vpPt.y, vpPt.y - r.bottom);
        const dist = dx + dy;
        if (dist < bestDist) {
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
        applyAndSave(nextCfg);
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
