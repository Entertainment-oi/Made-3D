import { clientToLocalPoint } from '../made3d.module.js';
import { dom, setStatus } from './dom.js';
import { viewport, sceneStore, shaderEditor, lighting } from './store.js';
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
  duplicateShaderAsset,
  renameShaderAsset,
  deleteShaderAsset,
  assignShaderToObject,
  assignShaderToScene,
  applyShaderGraphUpdate,
  ensureActiveShader,
  getObjectShaderId,
} from './shader/shaderLibrary.js';
import { getFirstMesh } from './shader/shaderLibrary.js';
import { selectObject, resizeRenderer } from './viewport.js';
import { hasAnyActiveSceneLight } from './scene/lighting.js';

let _canvas = null;
const _shaderHistory = new ShaderGraphHistory({ maxDepth: 60 });
let _callbacks = {
  syncMaterialUI: null,
  syncPopoverMode: null,
  onProjectDirty: null,
};
let _codeTab = 'glsl';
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

export function syncShaderUI({ fit = false } = {}) {
  checkShaderHistoryEpoch();
  const shaders = listShaders();
  let active = findShaderById(shaderEditor.activeShaderId);
  if (!active && shaders.length) {
    active = shaders[0];
    shaderEditor.activeShaderId = active.id;
  }

  if (dom.shaderSelect) {
    dom.shaderSelect.innerHTML = '';
    if (!shaders.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Sin shaders';
      dom.shaderSelect.appendChild(opt);
      dom.shaderSelect.disabled = true;
    } else {
      dom.shaderSelect.disabled = false;
      for (const s of shaders) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.name;
        opt.selected = Boolean(active && s.id === active.id);
        dom.shaderSelect.appendChild(opt);
      }
    }
  }

  if (dom.shaderNameInput) {
    dom.shaderNameInput.value = active ? active.name : '';
    dom.shaderNameInput.disabled = !active;
  }

  const hasMeshSel = Boolean(getFirstMesh(sceneStore.selected));
  const selShaderId = hasMeshSel ? getObjectShaderId(sceneStore.selected) : null;
  if (dom.btnShaderApplyObj) {
    dom.btnShaderApplyObj.disabled = !active || !hasMeshSel;
    dom.btnShaderApplyObj.textContent = selShaderId && active && selShaderId === active.id
      ? 'En objeto ✓'
      : 'Al objeto';
    dom.btnShaderApplyObj.classList.toggle('is-assigned', Boolean(selShaderId && active && selShaderId === active.id));
  }
  if (dom.btnShaderApplyScene) {
    dom.btnShaderApplyScene.disabled = !active || !sceneStore.userObjects.length;
  }
  if (dom.btnShaderDup) dom.btnShaderDup.disabled = !active;
  if (dom.btnShaderDel) dom.btnShaderDel.disabled = !active || shaders.length <= 1;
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
    const prevCount = sceneStore.shaders.length;
    const prevObjShaderId = sceneStore.selected ? getObjectShaderId(sceneStore.selected) : null;
    const asset = ensureActiveShader({ forObject: sceneStore.selected });
    shaderEditor.activeShaderId = asset?.id || null;
    const afterObjShaderId = sceneStore.selected ? getObjectShaderId(sceneStore.selected) : null;
    if (sceneStore.shaders.length !== prevCount || prevObjShaderId !== afterObjShaderId) {
      notifyProjectDirty();
    }
    syncShaderUI({ fit: true });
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
    asset = createShaderAsset({ templateId });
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

function closeShaderPopovers() {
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

function renderShaderCodeModal() {
  if (!dom.shaderCodeModal || !dom.shaderCodePre) return;
  const active = findShaderById(shaderEditor.activeShaderId);
  if (!active) return;
  const compiled = compileShaderGraph(active.graph);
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
}

export function hasOpenShaderModal() {
  return Boolean(dom.shaderCodeModal && !dom.shaderCodeModal.hidden);
}

export function bindShaderController() {
  buildAddNodeMenu('');
  buildTemplatesMenu();

  dom.shaderSelect?.addEventListener('change', () => {
    const id = dom.shaderSelect.value;
    if (!id) return;
    shaderEditor.activeShaderId = id;
    syncShaderUI({ fit: true });
  });

  dom.shaderNameInput?.addEventListener('change', () => {
    const active = findShaderById(shaderEditor.activeShaderId);
    if (!active) return;
    renameShaderAsset(active.id, dom.shaderNameInput.value);
    syncShaderUI({ fit: false });
    _callbacks.syncMaterialUI?.();
    notifyProjectDirty();
  });

  dom.btnShaderNew?.addEventListener('click', () => {
    const created = createShaderAsset({ templateId: 'principled' });
    shaderEditor.activeShaderId = created.id;
    syncShaderUI({ fit: true });
    _callbacks.syncMaterialUI?.();
    notifyProjectDirty();
    setStatus(`Shader "${created.name}" creado`);
  });

  dom.btnShaderDup?.addEventListener('click', () => {
    const dup = duplicateShaderAsset(shaderEditor.activeShaderId);
    if (!dup) return;
    shaderEditor.activeShaderId = dup.id;
    syncShaderUI({ fit: true });
    _callbacks.syncMaterialUI?.();
    notifyProjectDirty();
    setStatus(`Shader "${dup.name}" duplicado`);
  });

  dom.btnShaderDel?.addEventListener('click', () => {
    const active = findShaderById(shaderEditor.activeShaderId);
    if (!active || listShaders().length <= 1) return;
    const oldName = active.name;
    _shaderHistory.clearShader(active.id);
    deleteShaderAsset(active.id);
    syncShaderUI({ fit: true });
    _callbacks.syncMaterialUI?.();
    notifyProjectDirty();
    setStatus(`Shader "${oldName}" eliminado`);
  });

  dom.btnShaderApplyObj?.addEventListener('click', () => {
    const active = findShaderById(shaderEditor.activeShaderId);
    if (!active || !sceneStore.selected) return;
    const n = assignShaderToObject(sceneStore.selected, active.id);
    if (n > 0) {
      syncShaderUI({ fit: false });
      _callbacks.syncMaterialUI?.();
      notifyProjectDirty();
      setStatus(`"${active.name}" aplicado a ${sceneStore.selected.name || 'objeto'}`);
    } else {
      setStatus('Selecciona un objeto con malla para aplicar el shader.', true);
    }
  });

  dom.btnShaderApplyScene?.addEventListener('click', () => {
    const active = findShaderById(shaderEditor.activeShaderId);
    if (!active) return;
    const n = assignShaderToScene(active.id);
    syncShaderUI({ fit: false });
    _callbacks.syncMaterialUI?.();
    if (n > 0) notifyProjectDirty();
    setStatus(n > 0 ? `"${active.name}" aplicado a ${n} mallas de la escena` : 'No hay mallas en la escena.', n === 0);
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
      if (e.button && e.button !== 0) return;
      const ws = getWorkspaceEl();
      if (!ws || !shaderEditor.active) return;
      e.preventDefault();
      e.stopPropagation();
      ws.classList.add('is-resizing');
      splitDrag = { pointerId: e.pointerId };
      try { dom.shaderSplitResizer.setPointerCapture(e.pointerId); } catch (_) {}
    });

    dom.shaderSplitResizer.addEventListener('pointermove', (e) => {
      if (!splitDrag || splitDrag.pointerId !== e.pointerId) return;
      const ws = getWorkspaceEl();
      if (!ws) return;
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
    });

    const endSplitDrag = (e) => {
      if (!splitDrag || splitDrag.pointerId !== e.pointerId) return;
      splitDrag = null;
      getWorkspaceEl()?.classList.remove('is-resizing');
      try { dom.shaderSplitResizer.releasePointerCapture(e.pointerId); } catch (_) {}
      scheduleLayoutRefresh({ fit: false });
    };
    dom.shaderSplitResizer.addEventListener('pointerup', endSplitDrag);
    dom.shaderSplitResizer.addEventListener('pointercancel', endSplitDrag);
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
    closeShaderPopovers();
    if (dom.shaderCodeModal) {
      dom.shaderCodeModal.hidden = false;
      renderShaderCodeModal();
    }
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

  // Close node/template popovers when clicking elsewhere inside shader panel
  dom.shaderEditorPanel?.addEventListener('pointerdown', (e) => {
    if (
      !e.target.closest('#pop-shader-add-node') &&
      !e.target.closest('#btn-shader-add-node') &&
      !e.target.closest('#pop-shader-templates') &&
      !e.target.closest('#btn-shader-templates')
    ) {
      closeShaderPopovers();
    }
  });

  // Exit button back to General mode
  dom.btnShaderExit?.addEventListener('click', () => {
    _callbacks.syncPopoverMode?.('pose');
  });
}
