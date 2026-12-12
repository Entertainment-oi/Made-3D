import { clientToLocalPoint } from '../made3d.module.js';
import { dom, setStatus } from './dom.js';
import { viewport, sceneStore, shaderEditor, lighting } from './store.js';
import { ensureLazyPanel, registerLazyPanelBinder } from './ui/lazyPanels.js';
import {
  SHADER_NODE_CATEGORIES,
  SHADER_NODE_DEFS,
  SHADER_TEMPLATES,
  createDefaultShaderGraph,
  compileShaderGraph,
} from '../src/modules/stylized.js';
import { ShaderNodeCanvas } from './shader/nodeCanvas.js';
import { ShaderGraphHistory } from './shader/shaderHistory.js';
import {
  listShaders,
  findShaderById,
  createShaderAsset,
  renameShaderAsset,
  deleteShaderAsset,
  assignShaderToObject,
  removeShaderFromObject,
  assignShaderToScene,
  removeShaderFromScene,
  applyShaderGraphUpdate,
  ensureActiveShader,
  getObjectShaderId,
  getFirstMesh,
  getSceneMeshCount,
  getShaderAssignedObjects,
  isShaderAppliedToWholeScene,
} from './shader/shaderLibrary.js';
import { selectObject, resizeRenderer } from './viewport.js';
import { hasAnyActiveSceneLight } from './scene/lighting.js';
import { prepareVirtualKeyboardInput } from './ui/virtualKeyboard.js';
import { bindScrollbar } from './ui/scrollbars.js';

const SHADER_PENCIL_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
const SHADER_CODE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>';
const SHADER_TRASH_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';
const SHADER_DOTS_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>';

let _canvas = null;
const _shaderHistory = new ShaderGraphHistory({ maxDepth: 60 });
let _callbacks = {
  syncMaterialUI: null,
  syncPopoverMode: null,
  onProjectDirty: null,
};
let _codeTab = 'glsl';
let _codeModalShaderId = null;
let _openMoreShaderId = null;
let _infoShaderId = null;
let _seenShaderEpoch = Number(sceneStore.shaderSessionEpoch) || 0;

function notifyProjectDirty() {
  _callbacks.onProjectDirty?.();
}

function checkShaderHistoryEpoch() {
  const epoch = Number(sceneStore.shaderSessionEpoch) || 0;
  if (epoch !== _seenShaderEpoch) {
    _seenShaderEpoch = epoch;
    _shaderHistory.clearAll();
  }
}

export function registerShaderCallbacks({ syncMaterialUI = null, syncPopoverMode = null, onProjectDirty = null } = {}) {
  if (syncMaterialUI) _callbacks.syncMaterialUI = syncMaterialUI;
  if (syncPopoverMode) _callbacks.syncPopoverMode = syncPopoverMode;
  if (onProjectDirty) _callbacks.onProjectDirty = onProjectDirty;
}

function getWorkspaceEl() {
  return dom.shaderEditorPanel?.parentElement || document.querySelector('.workspace');
}

function clampSplitRatio(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0.38;
  return Math.max(0.22, Math.min(0.72, n));
}

function scheduleLayoutRefresh({ fit = false } = {}) {
  requestAnimationFrame(() => {
    resizeRenderer();
    if (fit) {
      _canvas?.fitView({ keepAutoFit: true });
    } else {
      _canvas?._renderWires();
    }
  });
}

export function syncShaderSplitLayout() {
  const ws = getWorkspaceEl();
  const active = Boolean(shaderEditor.active);
  if (shaderEditor.previewCollapsed && shaderEditor.panelCollapsed) {
    shaderEditor.panelCollapsed = false;
  }
  const previewCollapsed = active && Boolean(shaderEditor.previewCollapsed);
  const panelCollapsed = active && Boolean(shaderEditor.panelCollapsed);
  const swapSides = active && Boolean(shaderEditor.swapSides);
  shaderEditor.splitRatio = clampSplitRatio(shaderEditor.splitRatio);

  if (ws) {
    ws.classList.toggle('is-shader-mode', active);
    ws.classList.toggle('is-shader-swapped', swapSides);
    ws.classList.toggle('is-shader-preview-collapsed', previewCollapsed);
    ws.classList.toggle('is-shader-panel-collapsed', panelCollapsed);
    if (active) {
      ws.style.setProperty('--shader-preview-basis', `${(shaderEditor.splitRatio * 100).toFixed(2)}%`);
    } else {
      ws.style.removeProperty('--shader-preview-basis');
    }
  }

  if (dom.viewportWrap) {
    dom.viewportWrap.classList.toggle('is-shader-preview', active);
    dom.viewportWrap.classList.toggle('is-shader-preview-collapsed', previewCollapsed);
  }
  if (dom.shaderEditorPanel) {
    dom.shaderEditorPanel.hidden = !active;
  }
  if (dom.shaderSplitResizer) {
    dom.shaderSplitResizer.hidden = !active || previewCollapsed || panelCollapsed;
  }
  if (dom.btnShaderRestorePreview) {
    dom.btnShaderRestorePreview.hidden = !previewCollapsed;
  }
  if (dom.btnShaderRestorePanel) {
    dom.btnShaderRestorePanel.hidden = !panelCollapsed;
  }
  if (dom.btnShaderTogglePreview) {
    dom.btnShaderTogglePreview.classList.toggle('is-active', !shaderEditor.previewCollapsed);
    dom.btnShaderTogglePreview.textContent = '3D';
    dom.btnShaderTogglePreview.title = shaderEditor.previewCollapsed ? 'Volver a mostrar vista 3D' : 'Ocultar vista 3D';
  }
  if (dom.btnShaderSwapSides) {
    dom.btnShaderSwapSides.classList.toggle('is-active', Boolean(shaderEditor.swapSides));
    dom.btnShaderSwapSides.title = shaderEditor.swapSides
      ? 'Volver paneles a su lado original'
      : 'Intercambiar lado de la vista 3D y nodos';
  }
  if (dom.btnShaderTogglePanel) {
    dom.btnShaderTogglePanel.classList.toggle('is-active', !shaderEditor.panelCollapsed);
    dom.btnShaderTogglePanel.title = shaderEditor.panelCollapsed
      ? 'Volver al editor de nodos'
      : 'Ocultar panel de nodos para ver 3D completo';
  }
}

function syncShaderUndoRedoButtons() {
  const id = shaderEditor.activeShaderId;
  if (dom.btnShaderUndo) {
    dom.btnShaderUndo.disabled = !id || !_shaderHistory.canUndo(id);
  }
  if (dom.btnShaderRedo) {
    dom.btnShaderRedo.disabled = !id || !_shaderHistory.canRedo(id);
  }
}

export function undoShaderGraph() {
  checkShaderHistoryEpoch();
  const active = findShaderById(shaderEditor.activeShaderId);
  if (!active) return false;
  const restored = _shaderHistory.undo(active.id, active.graph);
  if (!restored) return false;
  const res = applyShaderGraphUpdate(active.id, restored.graph, { structural: true });
  _canvas?.setGraph(active.graph, { fit: false, preserveSelection: true });
  updateShaderStatusUI(active, res);
  syncShaderUndoRedoButtons();
  _callbacks.syncMaterialUI?.();
  notifyProjectDirty();
  if (restored.label) setStatus(`Deshecho: ${restored.label}`);
  return true;
}

export function redoShaderGraph() {
  checkShaderHistoryEpoch();
  const active = findShaderById(shaderEditor.activeShaderId);
  if (!active) return false;
  const restored = _shaderHistory.redo(active.id, active.graph);
  if (!restored) return false;
  const res = applyShaderGraphUpdate(active.id, restored.graph, { structural: true });
  _canvas?.setGraph(active.graph, { fit: false, preserveSelection: true });
  updateShaderStatusUI(active, res);
  syncShaderUndoRedoButtons();
  _callbacks.syncMaterialUI?.();
  notifyProjectDirty();
  if (restored.label) setStatus(`Rehecho: ${restored.label}`);
  return true;
}

export function ensureShaderCanvas() {
  checkShaderHistoryEpoch();
  if (_canvas || !dom.shaderNodeStage) return _canvas;
  _canvas = new ShaderNodeCanvas(dom.shaderNodeStage, {
    onChange({ graph, structural, commitHistory, beforeGraph, label }) {
      const active = findShaderById(shaderEditor.activeShaderId);
      if (!active) return;
      if (commitHistory && beforeGraph) {
        _shaderHistory.push(active.id, beforeGraph, label || 'Editar shader');
        syncShaderUndoRedoButtons();
      }
      const res = applyShaderGraphUpdate(active.id, graph, { structural });
      updateShaderStatusUI(active, res);
      if (structural) {
        _callbacks.syncMaterialUI?.();
      }
      notifyProjectDirty();
    },
    onLayoutChange(graph, meta = null) {
      const active = findShaderById(shaderEditor.activeShaderId);
      if (!active) return;
      if (meta?.commitHistory && meta.beforeGraph) {
        _shaderHistory.push(active.id, meta.beforeGraph, meta.label || 'Mover nodo');
        syncShaderUndoRedoButtons();
      }
      active.graph = graph;
      notifyProjectDirty();
    },
    onSelectionChange(sel) {
      if (dom.btnShaderDelNode) {
        const canDel = Boolean(sel?.deletableNode || sel?.linkId);
        dom.btnShaderDelNode.disabled = !canDel;
        dom.btnShaderDelNode.title = sel?.linkId ? 'Quitar cable seleccionado' : 'Eliminar nodo seleccionado';
      }
    },
    onViewChange({ zoom }) {
      if (dom.btnShaderFit && Number.isFinite(zoom)) {
        const pct = Math.round(zoom * 100);
        dom.btnShaderFit.textContent = `${pct}%`;
        dom.btnShaderFit.title = `Zoom actual: ${pct}% (toca para centrar grafo)`;
      }
    },
    onStatus(msg) {
      setStatus(msg, true);
    },
  });
  return _canvas;
}

export function formatSelectedShaderSummary(sel = sceneStore.selected) {
  if (!sel) {
    return { text: 'Sin objeto seleccionado', hasMesh: false, shaderId: null, shaderName: null, assigned: false };
  }
  const hasMesh = Boolean(getFirstMesh(sel));
  const objName = sel.name || `#${sel.id}`;
  if (!hasMesh) {
    return { text: `${objName} · Sin malla`, hasMesh: false, shaderId: null, shaderName: null, assigned: false };
  }
  const shaderId = getObjectShaderId(sel);
  if (shaderId) {
    const asset = findShaderById(shaderId);
    const shaderName = asset?.name || sel.getPrimaryMaterial?.()?.shaderName || 'Personalizado';
    return {
      text: `${objName} · Shader: ${shaderName}`,
      hasMesh: true,
      shaderId,
      shaderName,
      assigned: true,
    };
  }
  return {
    text: `${objName} · Sin shader`,
    hasMesh: true,
    shaderId: null,
    shaderName: null,
    assigned: false,
  };
}

function updateSelectedShaderIndicators(sel = sceneStore.selected) {
  const summary = formatSelectedShaderSummary(sel);
  if (dom.shaderMgrTarget) {
    dom.shaderMgrTarget.textContent = summary.text;
    dom.shaderMgrTarget.classList.toggle('is-assigned', summary.assigned);
  }
  if (dom.shaderObjectStatus) {
    dom.shaderObjectStatus.textContent = summary.text;
    dom.shaderObjectStatus.classList.toggle('is-assigned', summary.assigned);
    dom.shaderObjectStatus.title = summary.text;
  }
  return summary;
}

function updateShaderStatusUI(asset, compileRes = null) {
  if (!dom.shaderStatusBadge) return;
  if (!asset) {
    dom.shaderStatusBadge.textContent = 'Sin shader';
    dom.shaderStatusBadge.classList.remove('is-warn');
    return;
  }
  const nCount = asset.graph?.nodes?.length || 0;
  const lCount = asset.graph?.links?.length || 0;
  const warns = compileRes?.warnings || [];
  if (warns.length) {
    dom.shaderStatusBadge.textContent = warns[0];
    dom.shaderStatusBadge.classList.add('is-warn');
  } else {
    dom.shaderStatusBadge.textContent = `${nCount}n · ${lCount}c`;
    dom.shaderStatusBadge.classList.remove('is-warn');
  }
}

function buildShaderInfoBox(shader, { isWholeScene = false } = {}) {
  const box = document.createElement('div');
  box.className = 'shader-mgr-info-box';

  const owners = getShaderAssignedObjects(shader.id);
  const ownerNames = owners.length
    ? owners.map((o) => o.name || `#${o.id}`).join(', ')
    : 'Ninguno';
  const nodes = Array.isArray(shader.graph?.nodes) ? shader.graph.nodes : [];
  const links = Array.isArray(shader.graph?.links) ? shader.graph.links : [];
  const nodeTitles = [];
  for (const n of nodes) {
    const title = SHADER_NODE_DEFS[n.type]?.title || n.type;
    if (!nodeTitles.includes(title)) nodeTitles.push(title);
  }

  const rows = [
    { label: 'Nombre', value: shader.name || 'Shader', accent: true },
    { label: 'En escena', value: isWholeScene ? 'Sí (toda la escena)' : 'No', accent: isWholeScene },
    { label: `Objetos (${owners.length})`, value: ownerNames, accent: owners.length > 0 },
    {
      label: 'Grafo',
      value: `${nodes.length} nodos · ${links.length} cables${nodeTitles.length ? ` (${nodeTitles.join(', ')})` : ''}`,
      accent: false,
    },
  ];

  for (const r of rows) {
    const rowEl = document.createElement('div');
    rowEl.className = 'shader-mgr-info-row';
    const k = document.createElement('span');
    k.className = 'shader-mgr-info-k';
    k.textContent = r.label;
    const v = document.createElement('span');
    v.className = 'shader-mgr-info-v' + (r.accent ? ' is-accent' : '');
    v.textContent = r.value;
    rowEl.append(k, v);
    box.appendChild(rowEl);
  }

  return box;
}

function startInlineShaderRename(asset, nameSpan) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'object-rename-input';
  input.value = asset.name || 'Shader';
  prepareVirtualKeyboardInput(input);
  nameSpan.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  const commit = (save) => {
    if (done) return;
    done = true;
    if (save) {
      renameShaderAsset(asset.id, input.value);
      syncShaderUI({ fit: false });
      _callbacks.syncMaterialUI?.();
      notifyProjectDirty();
    } else {
      renderShaderManagerList();
    }
  };
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(true); }
    else if (e.key === 'Escape') { e.preventDefault(); commit(false); }
  });
  input.addEventListener('blur', () => commit(true));
}

export function renderShaderManagerList() {
  const listEl = dom.shaderManagerList;
  if (!listEl) return;

  const shaders = listShaders();
  const activeId = shaderEditor.activeShaderId;
  const sel = sceneStore.selected;
  const summary = updateSelectedShaderIndicators(sel);
  const hasMeshSel = summary.hasMesh;
  const selShaderId = summary.shaderId;
  const sceneMeshCount = getSceneMeshCount();

  if (_openMoreShaderId && !findShaderById(_openMoreShaderId)) {
    _openMoreShaderId = null;
  }
  if (_infoShaderId && !findShaderById(_infoShaderId)) {
    _infoShaderId = null;
  }

  listEl.innerHTML = '';
  if (!shaders.length) {
    const empty = document.createElement('div');
    empty.className = 'helper-text';
    empty.textContent = 'No hay shaders aún. Pulsa "+ Nuevo" para crear uno.';
    listEl.appendChild(empty);
    return;
  }

  for (const s of shaders) {
    const isActive = s.id === activeId;
    const isWholeScene = isShaderAppliedToWholeScene(s.id);
    const isAssignedToSel = Boolean(selShaderId && selShaderId === s.id);
    const owners = getShaderAssignedObjects(s.id);
    const ownersCount = owners.length;
    const isMoreOpen = _openMoreShaderId === s.id;

    const wrap = document.createElement('div');
    wrap.className =
      'shader-mgr-item-wrap' +
      (isActive ? ' is-active' : '') +
      (isAssignedToSel ? ' is-assigned' : '');

    const row = document.createElement('div');
    row.className = 'shader-mgr-item';

    const main = document.createElement('div');
    main.className = 'shader-mgr-item-main';

    const nameRow = document.createElement('div');
    nameRow.className = 'shader-mgr-name-row';
    if (isWholeScene) {
      const dot = document.createElement('span');
      dot.className = 'shader-scene-dot';
      dot.title = 'Aplicado a toda la escena';
      dot.setAttribute('aria-label', 'Aplicado a toda la escena');
      nameRow.appendChild(dot);
    }

    const nameSpan = document.createElement('span');
    nameSpan.className = 'shader-mgr-item-name';
    nameSpan.textContent = s.name || 'Shader';
    nameRow.appendChild(nameSpan);

    if (isAssignedToSel) {
      const badge = document.createElement('span');
      badge.className = 'shader-assigned-badge';
      badge.textContent = 'Puesto';
      nameRow.appendChild(badge);
    }

    const nCount = s.graph?.nodes?.length || 0;
    const metaParts = [`${nCount} nodos`];
    if (isWholeScene) metaParts.push('Escena');
    else if (ownersCount > 0) metaParts.push(`${ownersCount} obj`);

    const metaSpan = document.createElement('span');
    metaSpan.className = 'shader-mgr-item-meta';
    metaSpan.textContent = metaParts.join(' · ');

    main.append(nameRow, metaSpan);
    main.addEventListener('click', () => {
      shaderEditor.activeShaderId = s.id;
      syncShaderUI({ fit: true });
    });

    const actions = document.createElement('div');
    actions.className = 'shader-mgr-item-actions';

    const renBtn = document.createElement('button');
    renBtn.type = 'button';
    renBtn.className = 'shader-mgr-icon-btn';
    renBtn.title = 'Renombrar shader';
    renBtn.setAttribute('aria-label', `Renombrar ${s.name}`);
    renBtn.innerHTML = SHADER_PENCIL_SVG;
    renBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      startInlineShaderRename(s, nameSpan);
    });

    const codeBtn = document.createElement('button');
    codeBtn.type = 'button';
    codeBtn.className = 'shader-mgr-icon-btn';
    codeBtn.title = 'Ver código del shader';
    codeBtn.setAttribute('aria-label', `Ver código de ${s.name}`);
    codeBtn.innerHTML = SHADER_CODE_SVG;
    codeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openShaderCodeModal(s.id);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'shader-mgr-icon-btn is-danger';
    delBtn.title = shaders.length <= 1 ? 'Debe existir al menos un shader' : 'Borrar shader';
    delBtn.setAttribute('aria-label', `Borrar ${s.name}`);
    delBtn.disabled = shaders.length <= 1;
    delBtn.innerHTML = SHADER_TRASH_SVG;
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (listShaders().length <= 1) return;
      const oldName = s.name;
      if (_openMoreShaderId === s.id) _openMoreShaderId = null;
      if (_infoShaderId === s.id) _infoShaderId = null;
      _shaderHistory.clearShader(s.id);
      deleteShaderAsset(s.id);
      syncShaderUI({ fit: true });
      _callbacks.syncMaterialUI?.();
      notifyProjectDirty();
      setStatus(`Shader "${oldName}" eliminado`);
    });

    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'shader-mgr-icon-btn' + (isMoreOpen ? ' is-active' : '');
    moreBtn.title = 'Opciones de aplicación';
    moreBtn.setAttribute('aria-label', `Más opciones para ${s.name}`);
    moreBtn.setAttribute('aria-expanded', isMoreOpen ? 'true' : 'false');
    moreBtn.innerHTML = SHADER_DOTS_SVG;
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      _openMoreShaderId = _openMoreShaderId === s.id ? null : s.id;
      if (_openMoreShaderId !== s.id) {
        _infoShaderId = null;
      }
      renderShaderManagerList();
    });

    actions.append(renBtn, codeBtn, delBtn, moreBtn);
    row.append(main, actions);
    wrap.appendChild(row);

    if (isMoreOpen) {
      const sub = document.createElement('div');
      sub.className = 'shader-mgr-subopts';

      const objRow = document.createElement('div');
      objRow.className = 'shader-mgr-subopts-row is-two';

      const putObjBtn = document.createElement('button');
      putObjBtn.type = 'button';
      putObjBtn.className = 'shader-mgr-opt-btn' + (isAssignedToSel ? ' is-assigned' : '');
      putObjBtn.dataset.shaderOpt = 'put-object';
      putObjBtn.textContent = 'Al objeto';
      putObjBtn.disabled = !hasMeshSel || isAssignedToSel;
      putObjBtn.title = !hasMeshSel
        ? 'Selecciona un objeto con malla'
        : isAssignedToSel
          ? 'Este shader ya está puesto en el objeto'
          : 'Poner este shader solo al objeto seleccionado';
      putObjBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (putObjBtn.disabled || !sceneStore.selected || !getFirstMesh(sceneStore.selected)) return;
        const n = assignShaderToObject(sceneStore.selected, s.id);
        if (n > 0) {
          shaderEditor.activeShaderId = s.id;
          syncShaderUI({ fit: false });
          _callbacks.syncMaterialUI?.();
          notifyProjectDirty();
          setStatus(`"${s.name}" puesto en ${sceneStore.selected.name || 'objeto'}`);
        }
      });

      const removeObjBtn = document.createElement('button');
      removeObjBtn.type = 'button';
      removeObjBtn.className = 'shader-mgr-opt-btn is-danger-opt';
      removeObjBtn.dataset.shaderOpt = 'remove-object';
      removeObjBtn.textContent = 'Quitar objeto';
      removeObjBtn.disabled = !hasMeshSel || !isAssignedToSel;
      removeObjBtn.title = !hasMeshSel
        ? 'Selecciona un objeto con malla'
        : !isAssignedToSel
          ? 'El objeto seleccionado no tiene puesto este shader'
          : 'Quitar este shader del objeto seleccionado';
      removeObjBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (removeObjBtn.disabled || !sceneStore.selected) return;
        const removed = removeShaderFromObject(sceneStore.selected, s.id);
        if (removed > 0) {
          syncShaderUI({ fit: false });
          _callbacks.syncMaterialUI?.();
          notifyProjectDirty();
          setStatus(`"${s.name}" quitado de ${sceneStore.selected.name || 'objeto'}`);
        }
      });

      objRow.append(putObjBtn, removeObjBtn);

      const sceneRow = document.createElement('div');
      sceneRow.className = 'shader-mgr-subopts-row';

      const putSceneBtn = document.createElement('button');
      putSceneBtn.type = 'button';
      putSceneBtn.className = 'shader-mgr-opt-btn' + (isWholeScene ? ' is-assigned' : '');
      putSceneBtn.dataset.shaderOpt = 'put-scene';
      putSceneBtn.textContent = 'A la escena';
      putSceneBtn.disabled = sceneMeshCount === 0 || isWholeScene;
      putSceneBtn.title = sceneMeshCount === 0
        ? 'No hay mallas en la escena'
        : isWholeScene
          ? 'Este shader ya está aplicado a toda la escena'
          : 'Aplicar este shader a todos los objetos de la escena';
      putSceneBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (putSceneBtn.disabled) return;
        const n = assignShaderToScene(s.id);
        if (n > 0) {
          shaderEditor.activeShaderId = s.id;
          syncShaderUI({ fit: false });
          _callbacks.syncMaterialUI?.();
          notifyProjectDirty();
          setStatus(`"${s.name}" aplicado a toda la escena (${n} mallas)`);
        }
      });

      const removeSceneBtn = document.createElement('button');
      removeSceneBtn.type = 'button';
      removeSceneBtn.className = 'shader-mgr-opt-btn is-danger-opt';
      removeSceneBtn.dataset.shaderOpt = 'remove-scene';
      removeSceneBtn.textContent = 'Quitar escena';
      removeSceneBtn.disabled = sceneMeshCount === 0 || ownersCount === 0;
      removeSceneBtn.title = ownersCount === 0
        ? 'Ningún objeto de la escena usa este shader'
        : 'Quitar este shader de toda la escena';
      removeSceneBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (removeSceneBtn.disabled) return;
        const removed = removeShaderFromScene(s.id);
        if (removed > 0) {
          syncShaderUI({ fit: false });
          _callbacks.syncMaterialUI?.();
          notifyProjectDirty();
          setStatus(`"${s.name}" quitado de la escena`);
        }
      });

      const isInfoOpen = _infoShaderId === s.id;
      const infoBtn = document.createElement('button');
      infoBtn.type = 'button';
      infoBtn.className = 'shader-mgr-opt-btn shader-mgr-info-btn' + (isInfoOpen ? ' is-active' : '');
      infoBtn.textContent = '?';
      infoBtn.title = 'Ver información y objetos que usan este shader';
      infoBtn.setAttribute('aria-label', `Información de ${s.name || 'shader'}`);
      infoBtn.setAttribute('aria-expanded', isInfoOpen ? 'true' : 'false');
      infoBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        _infoShaderId = _infoShaderId === s.id ? null : s.id;
        _openMoreShaderId = s.id;
        renderShaderManagerList();
      });

      sceneRow.append(putSceneBtn, removeSceneBtn, infoBtn);
      sub.append(objRow, sceneRow);

      if (isInfoOpen) {
        sub.appendChild(buildShaderInfoBox(s, { isWholeScene }));
      }

      wrap.appendChild(sub);
    }

    listEl.appendChild(wrap);
  }
}

export function syncShaderUI({ fit = false } = {}) {
  checkShaderHistoryEpoch();
  const shaders = listShaders();
  let active = findShaderById(shaderEditor.activeShaderId);
  if (!active && shaders.length) {
    active = shaders[0];
    shaderEditor.activeShaderId = active.id;
  }

  updateSelectedShaderIndicators();

  if (dom.shaderActiveLabel) {
    dom.shaderActiveLabel.textContent = active ? active.name : 'Sin shader';
    dom.shaderActiveLabel.title = active
      ? `Shader en edición: ${active.name} (toca para abrir lista)`
      : 'Abrir menú de shaders';
  }

  if (dom.shaderManagerPopover && !dom.shaderManagerPopover.hidden) {
    renderShaderManagerList();
  }
  syncShaderUndoRedoButtons();

  if (shaderEditor.active && dom.shaderNodeStage) {
    const canvas = ensureShaderCanvas();
    if (active) {
      canvas.setGraph(active.graph, { fit });
      updateShaderStatusUI(active, compileShaderGraph(active.graph));
    }
  } else {
    updateShaderStatusUI(active);
  }
}

export function setShaderModeLayout(active) {
  shaderEditor.active = Boolean(active);
  syncShaderSplitLayout();

  if (shaderEditor.active) {
    const objShaderId = sceneStore.selected ? getObjectShaderId(sceneStore.selected) : null;
    if (objShaderId && findShaderById(objShaderId)) {
      shaderEditor.activeShaderId = objShaderId;
    } else if (!shaderEditor.activeShaderId || !findShaderById(shaderEditor.activeShaderId)) {
      if (sceneStore.shaders.length > 0) {
        shaderEditor.activeShaderId = sceneStore.shaders[0].id;
      } else {
        const asset = createShaderAsset({ name: 'Shader 1', templateId: 'principled' });
        shaderEditor.activeShaderId = asset.id;
        notifyProjectDirty();
      }
    }
    syncShaderUI({ fit: true });
    if (
      !dom.shaderEditorPanel &&
      typeof document !== 'undefined' &&
      typeof document.getElementById === 'function' &&
      document.getElementById('viewport-wrap')
    ) {
      void ensureLazyPanel('shader').then(() => {
        if (shaderEditor.active) {
          syncShaderSplitLayout();
          syncShaderUI({ fit: true });
          scheduleLayoutRefresh({ fit: true });
        }
      });
    }
    if (!lighting.neutralMode && !hasAnyActiveSceneLight() && !viewport.scene?.environment) {
      setStatus('Modo neutro apagado y sin luces: activa Modo neutro o el Sol para iluminar la escena.');
    }
    scheduleLayoutRefresh({ fit: true });
  } else {
    closeShaderPopovers();
    closeShaderCodeModal();
    requestAnimationFrame(() => resizeRenderer());
  }
}

export function syncShaderUIOnSelection(obj = sceneStore.selected) {
  if (!shaderEditor.active) {
    syncShaderUI({ fit: false });
    return;
  }
  const objShaderId = getObjectShaderId(obj);
  if (objShaderId && findShaderById(objShaderId) && shaderEditor.activeShaderId !== objShaderId) {
    shaderEditor.activeShaderId = objShaderId;
    syncShaderUI({ fit: true });
    return;
  }
  syncShaderUI({ fit: false });
}

export function openShaderEditorForObject(obj = sceneStore.selected, { templateId = null } = {}) {
  if (obj) {
    selectObject(obj);
  }
  let asset = null;
  let mutated = false;
  if (templateId) {
    asset = createShaderAsset({ templateId, forObject: obj });
    if (obj) assignShaderToObject(obj, asset.id);
    mutated = true;
  } else {
    const prevCount = sceneStore.shaders.length;
    const prevObjId = obj ? getObjectShaderId(obj) : null;
    asset = ensureActiveShader({ forObject: obj });
    if (obj && asset && getObjectShaderId(obj) !== asset.id) {
      assignShaderToObject(obj, asset.id);
      mutated = true;
    } else if (sceneStore.shaders.length !== prevCount || (obj && getObjectShaderId(obj) !== prevObjId)) {
      mutated = true;
    }
  }
  shaderEditor.activeShaderId = asset?.id || null;
  if (_callbacks.syncPopoverMode) {
    _callbacks.syncPopoverMode('shaders');
  } else {
    setShaderModeLayout(true);
  }
  syncShaderUI({ fit: true });
  _callbacks.syncMaterialUI?.();
  if (mutated) notifyProjectDirty();
}

function resetPopoverPosition(pop) {
  if (!pop) return;
  pop.style.left = '';
  pop.style.top = '';
  pop.style.right = '';
  pop.style.bottom = '';
}

function closeShaderStagePopovers() {
  if (dom.popShaderAddNode) {
    dom.popShaderAddNode.hidden = true;
    resetPopoverPosition(dom.popShaderAddNode);
  }
  if (dom.popShaderTemplates) {
    dom.popShaderTemplates.hidden = true;
    resetPopoverPosition(dom.popShaderTemplates);
  }
  dom.btnShaderAddNode?.classList.remove('is-active');
  dom.btnShaderTemplates?.classList.remove('is-active');
}

function closeShaderManagerPopover() {
  if (dom.shaderManagerPopover) {
    dom.shaderManagerPopover.hidden = true;
  }
  dom.btnShaderMenu?.classList.remove('is-active');
  dom.btnShaderMenu?.setAttribute('aria-expanded', 'false');
  _infoShaderId = null;
}

function openShaderManagerPopover() {
  if (!dom.shaderManagerPopover) return;
  closeShaderStagePopovers();
  if (dom.shaderTopbar) {
    dom.shaderManagerPopover.style.top = `${Math.max(32, dom.shaderTopbar.offsetHeight + 4)}px`;
  }
  renderShaderManagerList();
  dom.shaderManagerPopover.hidden = false;
  dom.btnShaderMenu?.classList.add('is-active');
  dom.btnShaderMenu?.setAttribute('aria-expanded', 'true');
}

function closeShaderPopovers() {
  closeShaderStagePopovers();
  closeShaderManagerPopover();
}

function buildAddNodeMenu(filterText = '') {
  if (!dom.shaderAddNodeList) return;
  dom.shaderAddNodeList.innerHTML = '';
  const q = String(filterText || '').trim().toLowerCase();

  for (const cat of SHADER_NODE_CATEGORIES) {
    const items = Object.values(SHADER_NODE_DEFS).filter((d) => {
      if (d.type === 'material_output') return false;
      if (d.category !== cat.id) return false;
      if (!q) return true;
      return d.title.toLowerCase().includes(q) || d.type.toLowerCase().includes(q);
    });
    if (!items.length) continue;

    const grp = document.createElement('div');
    grp.className = 'sn-picker-group';
    const title = document.createElement('div');
    title.className = 'sn-picker-title';
    title.style.setProperty('--cat-col', cat.color);
    title.textContent = cat.label;
    grp.appendChild(title);

    const grid = document.createElement('div');
    grid.className = 'sn-picker-grid';
    for (const def of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sn-picker-item';
      btn.textContent = def.title;
      btn.addEventListener('click', () => {
        ensureShaderCanvas()?.addNode(def.type);
        closeShaderPopovers();
      });
      grid.appendChild(btn);
    }
    grp.appendChild(grid);
    dom.shaderAddNodeList.appendChild(grp);
  }

  if (!dom.shaderAddNodeList.children.length) {
    const empty = document.createElement('div');
    empty.className = 'sn-picker-empty';
    empty.textContent = 'No se encontraron nodos.';
    dom.shaderAddNodeList.appendChild(empty);
  }
}

function buildTemplatesMenu() {
  if (!dom.shaderTemplatesList) return;
  dom.shaderTemplatesList.innerHTML = '';
  for (const tpl of SHADER_TEMPLATES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sn-tpl-item';
    btn.innerHTML = `<strong>${tpl.name}</strong><small>${tpl.description}</small>`;
    btn.addEventListener('click', () => {
      const active = findShaderById(shaderEditor.activeShaderId);
      const nextGraph = createDefaultShaderGraph(tpl.id);
      if (active) {
        _shaderHistory.push(active.id, active.graph, `Plantilla ${tpl.name}`);
        const res = applyShaderGraphUpdate(active.id, nextGraph, { structural: true });
        updateShaderStatusUI(active, res);
        syncShaderUI({ fit: true });
        setStatus(`Plantilla "${tpl.name}" cargada en "${active.name}"`);
      } else {
        const created = createShaderAsset({ templateId: tpl.id });
        shaderEditor.activeShaderId = created.id;
        syncShaderUI({ fit: true });
      }
      _callbacks.syncMaterialUI?.();
      notifyProjectDirty();
      closeShaderPopovers();
    });
    dom.shaderTemplatesList.appendChild(btn);
  }
}

function openShaderCodeModal(shaderId = shaderEditor.activeShaderId) {
  _codeModalShaderId = shaderId || shaderEditor.activeShaderId;
  closeShaderPopovers();
  if (dom.shaderCodeModal) {
    dom.shaderCodeModal.hidden = false;
    renderShaderCodeModal(_codeModalShaderId);
  }
}

function renderShaderCodeModal(shaderId = _codeModalShaderId || shaderEditor.activeShaderId) {
  if (!dom.shaderCodeModal || !dom.shaderCodePre) return;
  const target = findShaderById(shaderId) || findShaderById(shaderEditor.activeShaderId);
  if (!target) return;
  _codeModalShaderId = target.id;
  if (dom.shaderCodeTitle) {
    dom.shaderCodeTitle.textContent = `Código: ${target.name || 'Shader'}`;
  }
  const compiled = compileShaderGraph(target.graph);
  if (dom.btnCodeTabGlsl) dom.btnCodeTabGlsl.classList.toggle('is-active', _codeTab === 'glsl');
  if (dom.btnCodeTabWgsl) dom.btnCodeTabWgsl.classList.toggle('is-active', _codeTab === 'wgsl');

  if (_codeTab === 'wgsl') {
    dom.shaderCodePre.textContent = compiled.wgslShader;
  } else {
    dom.shaderCodePre.textContent = `// === VERTEX SHADER (GLSL ES 3.00) ===\n${compiled.vertexShader}\n\n// === FRAGMENT SHADER (GLSL ES 3.00) ===\n${compiled.fragmentShader}`;
  }
}

export function closeShaderCodeModal() {
  if (dom.shaderCodeModal) dom.shaderCodeModal.hidden = true;
  _codeModalShaderId = null;
}

export function hasOpenShaderModal() {
  return Boolean(dom.shaderCodeModal && !dom.shaderCodeModal.hidden);
}

function createNewShaderForSelection() {
  const sel = sceneStore.selected;
  const hasMesh = Boolean(getFirstMesh(sel));
  const created = createShaderAsset({
    templateId: 'principled',
    forObject: hasMesh ? sel : null,
  });
  if (hasMesh) {
    assignShaderToObject(sel, created.id);
  }
  shaderEditor.activeShaderId = created.id;
  _openMoreShaderId = null;
  _infoShaderId = null;
  syncShaderUI({ fit: true });
  _callbacks.syncMaterialUI?.();
  notifyProjectDirty();
  setStatus(
    hasMesh
      ? `Shader "${created.name}" creado para ${sel.name || 'objeto'}`
      : `Shader "${created.name}" creado`
  );
  return created;
}

let _shaderDomBound = false;
function bindShaderEditorDom() {
  if (_shaderDomBound || !dom.shaderEditorPanel) return;
  _shaderDomBound = true;
  buildAddNodeMenu('');
  buildTemplatesMenu();
  if (dom.shaderManagerList) {
    bindScrollbar(dom.shaderManagerList, { axis: 'y' });
  }

  dom.btnShaderNew?.addEventListener('click', () => {
    createNewShaderForSelection();
  });

  dom.btnShaderMgrCreate?.addEventListener('click', (e) => {
    e.stopPropagation();
    createNewShaderForSelection();
  });

  const toggleShaderManagerMenu = (e) => {
    e?.stopPropagation?.();
    if (!dom.shaderManagerPopover) return;
    if (dom.shaderManagerPopover.hidden) {
      openShaderManagerPopover();
    } else {
      closeShaderManagerPopover();
    }
  };

  dom.btnShaderMenu?.addEventListener('click', toggleShaderManagerMenu);
  dom.shaderActiveLabel?.addEventListener('click', toggleShaderManagerMenu);
  dom.btnShaderMgrClose?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeShaderManagerPopover();
  });

  dom.btnShaderAddNode?.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = dom.popShaderAddNode?.hidden;
    closeShaderPopovers();
    if (dom.popShaderAddNode && open) {
      buildAddNodeMenu(dom.shaderAddSearch?.value || '');
      dom.popShaderAddNode.hidden = false;
      dom.btnShaderAddNode.classList.add('is-active');
      if (dom.shaderAddSearch) {
        dom.shaderAddSearch.value = '';
        buildAddNodeMenu('');
      }
    }
  });

  dom.shaderAddSearch?.addEventListener('input', () => {
    buildAddNodeMenu(dom.shaderAddSearch.value);
  });

  dom.btnShaderTemplates?.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = dom.popShaderTemplates?.hidden;
    closeShaderPopovers();
    if (dom.popShaderTemplates && open) {
      dom.popShaderTemplates.hidden = false;
      dom.btnShaderTemplates.classList.add('is-active');
    }
  });

  dom.btnShaderUndo?.addEventListener('click', () => {
    undoShaderGraph();
  });

  dom.btnShaderRedo?.addEventListener('click', () => {
    redoShaderGraph();
  });

  dom.btnShaderDelNode?.addEventListener('click', () => {
    _canvas?.deleteSelected();
  });

  dom.btnShaderZoomIn?.addEventListener('click', () => {
    _canvas?.zoomBy(1.16);
  });

  dom.btnShaderZoomOut?.addEventListener('click', () => {
    _canvas?.zoomBy(0.86);
  });

  dom.btnShaderFit?.addEventListener('click', () => {
    _canvas?.fitView();
  });

  const togglePreviewPanel = () => {
    shaderEditor.previewCollapsed = !shaderEditor.previewCollapsed;
    if (shaderEditor.previewCollapsed) shaderEditor.panelCollapsed = false;
    syncShaderSplitLayout();
    scheduleLayoutRefresh({ fit: false });
  };

  dom.btnShaderTogglePreview?.addEventListener('click', togglePreviewPanel);
  dom.btnShaderRestorePreview?.addEventListener('click', () => {
    shaderEditor.previewCollapsed = false;
    syncShaderSplitLayout();
    scheduleLayoutRefresh({ fit: false });
  });

  dom.btnShaderTogglePanel?.addEventListener('click', () => {
    shaderEditor.panelCollapsed = !shaderEditor.panelCollapsed;
    if (shaderEditor.panelCollapsed) {
      shaderEditor.previewCollapsed = false;
      closeShaderPopovers();
    }
    syncShaderSplitLayout();
    scheduleLayoutRefresh({ fit: false });
  });

  dom.btnShaderRestorePanel?.addEventListener('click', () => {
    shaderEditor.panelCollapsed = false;
    syncShaderSplitLayout();
    scheduleLayoutRefresh({ fit: false });
  });

  dom.btnShaderSwapSides?.addEventListener('click', () => {
    shaderEditor.swapSides = !shaderEditor.swapSides;
    syncShaderSplitLayout();
    scheduleLayoutRefresh({ fit: false });
  });

  // Divisor arrastrable entre 3D y Nodos (ratón y táctil, incluso con rotación 90°)
  if (dom.shaderSplitResizer) {
    let splitDrag = null;
    dom.shaderSplitResizer.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const ws = getWorkspaceEl();
      if (!ws || !shaderEditor.active) return;
      e.preventDefault();
      e.stopPropagation();
      ws.classList.add('is-resizing');
      splitDrag = { pointerId: e.pointerId };
      try { dom.shaderSplitResizer.setPointerCapture?.(e.pointerId); } catch (_) {}
    });

    const onSplitMove = (e) => {
      if (!splitDrag || !shaderEditor.active) return;
      if (splitDrag.pointerId !== undefined && e.pointerId !== splitDrag.pointerId) return;
      const ws = getWorkspaceEl();
      if (!ws) return;
      if (e.cancelable) e.preventDefault();
      const w = ws.clientWidth || 1;
      const h = ws.clientHeight || 1;
      const [lx, ly] = clientToLocalPoint(ws, e, w, h);
      const isCol = typeof getComputedStyle === 'function'
        ? getComputedStyle(ws).flexDirection.startsWith('column')
        : false;
      const rawFrac = isCol ? ly / h : lx / w;
      if (!Number.isFinite(rawFrac)) return;
      const previewFrac = shaderEditor.swapSides ? 1 - rawFrac : rawFrac;
      shaderEditor.splitRatio = clampSplitRatio(previewFrac);
      ws.style.setProperty('--shader-preview-basis', `${(shaderEditor.splitRatio * 100).toFixed(2)}%`);
      resizeRenderer();
      _canvas?._renderWires();
    };

    const endSplitDrag = (e) => {
      if (!splitDrag) return;
      if (e?.pointerId !== undefined && splitDrag.pointerId !== undefined && e.pointerId !== splitDrag.pointerId) {
        return;
      }
      const pid = splitDrag.pointerId;
      splitDrag = null;
      getWorkspaceEl()?.classList.remove('is-resizing');
      try {
        if (pid !== undefined && dom.shaderSplitResizer.hasPointerCapture?.(pid)) {
          dom.shaderSplitResizer.releasePointerCapture(pid);
        }
      } catch (_) {}
      if (shaderEditor.active) {
        scheduleLayoutRefresh({ fit: false });
      }
    };
    dom.shaderSplitResizer.addEventListener('pointermove', onSplitMove);
    dom.shaderSplitResizer.addEventListener('pointerup', endSplitDrag);
    dom.shaderSplitResizer.addEventListener('pointercancel', endSplitDrag);
    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', onSplitMove, { passive: false, capture: true });
      window.addEventListener('pointerup', endSplitDrag, true);
      window.addEventListener('pointercancel', endSplitDrag, true);
      window.addEventListener('blur', () => endSplitDrag(null));
    }
  }

  dom.viewportWrap?.addEventListener('transitionend', (e) => {
    if (!shaderEditor.active || e.target !== dom.viewportWrap) return;
    if (e.propertyName === 'flex-basis' || e.propertyName === 'width' || e.propertyName === 'height') {
      resizeRenderer();
      _canvas?._renderWires();
    }
  });

  // Popovers (+ Nodo / Plantillas) arrastrables y con botón de cierre
  const stageWrap = dom.shaderNodeStage?.parentElement;
  for (const pop of [dom.popShaderAddNode, dom.popShaderTemplates]) {
    if (!pop) continue;
    const closeBtn = pop.querySelector('.sn-popover-close');
    closeBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeShaderPopovers();
    });
    const head = pop.querySelector('.sn-popover-head');
    if (head && stageWrap) {
      let popDrag = null;
      head.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.sn-popover-close')) return;
        if (e.button && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const wrapW = stageWrap.clientWidth || 1;
        const wrapH = stageWrap.clientHeight || 1;
        const [lx, ly] = clientToLocalPoint(stageWrap, e, wrapW, wrapH);
        popDrag = {
          pointerId: e.pointerId,
          startX: lx,
          startY: ly,
          origLeft: pop.offsetLeft,
          origTop: pop.offsetTop,
        };
        pop.style.right = 'auto';
        pop.style.left = `${popDrag.origLeft}px`;
        pop.style.top = `${popDrag.origTop}px`;
        try { head.setPointerCapture(e.pointerId); } catch (_) {}
      });
      head.addEventListener('pointermove', (e) => {
        if (!popDrag || popDrag.pointerId !== e.pointerId) return;
        const wrapW = stageWrap.clientWidth || 1;
        const wrapH = stageWrap.clientHeight || 1;
        const [lx, ly] = clientToLocalPoint(stageWrap, e, wrapW, wrapH);
        const maxLeft = Math.max(4, wrapW - pop.offsetWidth - 4);
        const maxTop = Math.max(4, wrapH - pop.offsetHeight - 4);
        const nextLeft = Math.max(4, Math.min(maxLeft, popDrag.origLeft + (lx - popDrag.startX)));
        const nextTop = Math.max(4, Math.min(maxTop, popDrag.origTop + (ly - popDrag.startY)));
        pop.style.left = `${Math.round(nextLeft)}px`;
        pop.style.top = `${Math.round(nextTop)}px`;
      });
      const endPopDrag = (e) => {
        if (!popDrag || popDrag.pointerId !== e.pointerId) return;
        popDrag = null;
        try { head.releasePointerCapture(e.pointerId); } catch (_) {}
      };
      head.addEventListener('pointerup', endPopDrag);
      head.addEventListener('pointercancel', endPopDrag);
      head.addEventListener('dblclick', () => resetPopoverPosition(pop));
    }
  }

  dom.btnShaderCode?.addEventListener('click', () => {
    openShaderCodeModal(shaderEditor.activeShaderId);
  });

  dom.btnCodeTabGlsl?.addEventListener('click', () => {
    _codeTab = 'glsl';
    renderShaderCodeModal();
  });

  dom.btnCodeTabWgsl?.addEventListener('click', () => {
    _codeTab = 'wgsl';
    renderShaderCodeModal();
  });

  dom.btnShaderCodeCopy?.addEventListener('click', async () => {
    const text = dom.shaderCodePre?.textContent || '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Código shader copiado al portapapeles');
    } catch (_) {
      setStatus('No se pudo copiar automáticamente.', true);
    }
  });

  dom.btnShaderCodeX?.addEventListener('click', closeShaderCodeModal);
  dom.btnShaderCodeClose?.addEventListener('click', closeShaderCodeModal);
  dom.shaderCodeModal?.addEventListener('click', (e) => {
    if (e.target === dom.shaderCodeModal) closeShaderCodeModal();
  });

  // Close node/template popovers & shader manager when clicking outside
  dom.shaderEditorPanel?.addEventListener('pointerdown', (e) => {
    if (
      !e.target.closest('#pop-shader-add-node') &&
      !e.target.closest('#btn-shader-add-node') &&
      !e.target.closest('#pop-shader-templates') &&
      !e.target.closest('#btn-shader-templates')
    ) {
      closeShaderStagePopovers();
    }
  });

  document.addEventListener('pointerdown', (e) => {
    if (!dom.shaderManagerPopover || dom.shaderManagerPopover.hidden) return;
    if (
      !e.target.closest('#shader-manager-popover') &&
      !e.target.closest('#btn-shader-menu') &&
      !e.target.closest('#shader-active-label')
    ) {
      closeShaderManagerPopover();
    }
  });
}

let _shaderControllerRegistered = false;
export function bindShaderController() {
  if (!_shaderControllerRegistered) {
    _shaderControllerRegistered = true;
    registerLazyPanelBinder('shader', bindShaderEditorDom);
  }
  bindShaderEditorDom();
}
