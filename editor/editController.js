import {
  ensureEditableBase,
  getMeshSubsurf,
  canIncrementSubsurf,
} from '../src/modules/modeling.js';
import { drawLightsOverlay, drawCamerasOverlay, drawParticlesOverlay } from '../src/modules/gizmo.js';
import { dom, setStatus, syncMeshTargetSelect, escapeHtml } from './dom.js';
import {
  viewport,
  sceneStore,
  cameraView,
  sculpt,
  edit,
  rig,
  paint,
} from './store.js';
import { history } from './history.js';
import { setSculptMode } from './sculptController.js';
import { exitCameraView } from './cameraView.js';
import { syncSelectedUI, syncAppModeUI, syncGizmoXyzPanel, renderObjectList } from './inspectorUI.js';
import { syncAllRanges } from './ui/rangeControls.js';
import { ensureLazyPanel } from './ui/lazyPanels.js';
import {
  getEditablePrimaryMesh,
  getEditableTargets,
  getSelectedMergeTargetMeshes,
  renderMergeTargetsList,
} from './edit/mergeTargets.js';
import {
  syncSubsurfUI,
  updateEditDensityPreview,
  runEditDensityStep as runEditDensityStepImpl,
  runEditDensityScale as runEditDensityScaleImpl,
  setSelectedSubsurfOptions as setSelectedSubsurfOptionsImpl,
  stepSelectedSubsurf as stepSelectedSubsurfImpl,
  applySelectedSubsurf as applySelectedSubsurfImpl,
  simplifyObjectMesh as simplifyObjectMeshImpl,
} from './edit/subsurfDensity.js';

export {
  getEditablePrimaryMesh,
  getEditableTargets,
  getSelectedMergeTargetMeshes,
  renderMergeTargetsList,
  syncSubsurfUI,
  updateEditDensityPreview,
};

function syncEditToolbarFlyoutState() {
  const hasOpen = Boolean(
    (dom.popEditExtrude && !dom.popEditExtrude.hidden) ||
    (dom.popEditSubdivide && !dom.popEditSubdivide.hidden) ||
    (dom.popEditSmooth && !dom.popEditSmooth.hidden) ||
    (dom.popEditMerge && !dom.popEditMerge.hidden) ||
    (dom.popEditMore && !dom.popEditMore.hidden) ||
    (dom.editCutSubbar && !dom.editCutSubbar.hidden)
  );
  dom.editToolBar?.classList.toggle('has-open-flyout', hasOpen);
}

export function closeEditFlyouts(exceptId = null) {
  const flyouts = [
    dom.popEditExtrude,
    dom.popEditSubdivide,
    dom.popEditSmooth,
    dom.popEditMerge,
    dom.popEditMore,
  ];
  for (const f of flyouts) {
    if (f && f.id !== exceptId) f.hidden = true;
  }
  dom.btnEditSmoothToggle?.classList.toggle('is-active', Boolean(dom.popEditSmooth && !dom.popEditSmooth.hidden));
  dom.btnEditMergeToggle?.classList.toggle('is-active', Boolean(dom.popEditMerge && !dom.popEditMerge.hidden));
  dom.btnEditMore?.classList.toggle('is-active', Boolean(dom.popEditMore && !dom.popEditMore.hidden));
  syncEditToolbarFlyoutState();
}

export function toggleEditFlyout(flyoutEl) {
  if (!flyoutEl) return;
  const willOpen = flyoutEl.hidden;
  closeEditFlyouts(willOpen ? flyoutEl.id : null);
  flyoutEl.hidden = !willOpen;
  if (willOpen && flyoutEl === dom.popEditMerge) {
    renderMergeTargetsList();
  }
  if (willOpen) syncAllRanges(flyoutEl);
  dom.btnEditSmoothToggle?.classList.toggle('is-active', Boolean(dom.popEditSmooth && !dom.popEditSmooth.hidden));
  dom.btnEditMergeToggle?.classList.toggle('is-active', Boolean(dom.popEditMerge && !dom.popEditMerge.hidden));
  dom.btnEditMore?.classList.toggle('is-active', Boolean(dom.popEditMore && !dom.popEditMore.hidden));
  syncEditToolbarFlyoutState();
}

export function syncEditUI() {
  const active = Boolean(edit.active);
  const cutActive = active && Boolean(edit.editor.cutTool);

  if (dom.editSelBar) dom.editSelBar.hidden = !active;
  if (dom.editToolBar) dom.editToolBar.hidden = !active;
  if (!active) closeEditFlyouts();

  document.querySelectorAll('[data-edit-sel]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.editSel === edit.editor.selectionMode);
  });

  if (active) {
    document.querySelectorAll('.seg-btn[data-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', !cutActive && btn.dataset.mode === edit.editor.transformMode);
    });
  }

  const targetMesh = active ? edit.editor.mesh : getEditablePrimaryMesh();
  const stats = active && edit.editor.mesh === targetMesh ? edit.editor.getStats() : null;
  const hasMesh = Boolean(targetMesh);
  const hasSelection = Boolean(stats && stats.selectedCount > 0);
  const multiActive = Boolean(active && edit.editor.multiSelectMode);

  if (dom.btnEditMultiSelect) {
    dom.btnEditMultiSelect.disabled = !hasMesh;
    dom.btnEditMultiSelect.classList.toggle('is-active', multiActive);
    dom.btnEditMultiSelect.classList.toggle('is-yellow-active', multiActive);
  }
  if (dom.btnEditBoxSelect) {
    dom.btnEditBoxSelect.disabled = !hasMesh;
    dom.btnEditBoxSelect.classList.toggle('is-active', Boolean(active && edit.editor.boxSelectMode));
  }

  if (dom.btnEditExtrude) dom.btnEditExtrude.disabled = !hasMesh || (active && !hasSelection);
  if (dom.btnEditBevel) dom.btnEditBevel.disabled = !hasMesh || !active || !hasSelection;
  if (dom.btnEditBridgeFill) dom.btnEditBridgeFill.disabled = !hasMesh || !active || !hasSelection;
  if (dom.btnEditMerge) dom.btnEditMerge.disabled = !hasMesh || !active;

  const avgCrease = active && hasSelection ? edit.editor.getSelectionAverageCrease() : 0;
  const creasePct = Math.round(avgCrease * 100);
  if (dom.editCreaseRange) {
    dom.editCreaseRange.disabled = !active || !hasSelection;
    if (document.activeElement !== dom.editCreaseRange) {
      dom.editCreaseRange.value = String(creasePct);
    }
  }
  if (dom.editCreaseVal) dom.editCreaseVal.textContent = `${creasePct}%`;
  document.querySelectorAll('[data-edit-crease]').forEach((btn) => {
    btn.disabled = !active || !hasSelection;
  });

  if (dom.btnEditCutToggle) {
    dom.btnEditCutToggle.disabled = !hasMesh;
    dom.btnEditCutToggle.classList.toggle('is-active', cutActive);
  }
  if (dom.editCutSubbar) {
    dom.editCutSubbar.hidden = !cutActive;
  }
  syncEditToolbarFlyoutState();
  document.querySelectorAll('[data-edit-cut-mode]').forEach((btn) => {
    btn.disabled = !hasMesh;
    btn.classList.toggle('is-active', cutActive && btn.dataset.editCutMode === edit.editor.cutTool);
  });
  if (dom.editSnapDivision) {
    dom.editSnapDivision.disabled = !hasMesh || Boolean(edit.editor.freeTopologyCut);
    dom.editSnapDivision.checked = edit.editor.snapDivision !== false;
  }
  if (dom.editFreeTopologyCut) {
    dom.editFreeTopologyCut.disabled = !hasMesh;
    dom.editFreeTopologyCut.checked = Boolean(edit.editor.freeTopologyCut);
  }
  if (dom.btnEditMoreFreeCut) {
    dom.btnEditMoreFreeCut.disabled = !hasMesh;
    dom.btnEditMoreFreeCut.classList.toggle('is-active', cutActive && edit.editor.cutTool === 'knife');
  }

  if (dom.btnEditSubdivide) dom.btnEditSubdivide.disabled = !hasMesh;
  if (dom.btnEditDelete) dom.btnEditDelete.disabled = !active || !hasSelection;
  if (dom.btnToolbarDelete) dom.btnToolbarDelete.disabled = active ? !hasSelection : !sceneStore.selected;
  if (dom.btnEditSelectAll) dom.btnEditSelectAll.disabled = !active;
  if (dom.btnEditInvert) dom.btnEditInvert.disabled = !active;
  if (dom.btnEditClearSel) dom.btnEditClearSel.disabled = !active || !hasSelection;
  const editableTargets = getEditableTargets();
  syncMeshTargetSelect(dom.editTargetMesh, editableTargets, targetMesh, 'Sin mallas');
  renderMergeTargetsList();

  if (dom.editMeshInfo) {
    if (active && stats && targetMesh) {
      const unitLabel =
        edit.editor.selectionMode === 'vertex'
          ? 'vértice(s)'
          : edit.editor.selectionMode === 'edge'
          ? 'arista(s)'
          : 'cara(s)';
      const multiSuffix = editableTargets.length > 1 ? `<br>${editableTargets.length} mallas disponibles` : '';
      dom.editMeshInfo.innerHTML =
        `<strong>${escapeHtml(targetMesh.name || `Malla #${targetMesh.id}`)}</strong><br>` +
        `${stats.verts} V · ${stats.edges} A · ${stats.faces} C · Sel: ${stats.selectedCount} ${unitLabel}${multiSuffix}`;
    } else {
      dom.editMeshInfo.textContent = '';
    }
  }

  const mod = targetMesh ? getMeshSubsurf(targetMesh) : null;
  const level = mod ? mod.level : 0;
  const smoothnessPct = Math.round((mod?.smoothness ?? 1) * 100);
  const canInc = Boolean(targetMesh && canIncrementSubsurf(targetMesh));
  if (dom.btnEditSubsurfDec) dom.btnEditSubsurfDec.disabled = !hasMesh || level <= 0;
  if (dom.btnEditSubsurfInc) dom.btnEditSubsurfInc.disabled = !hasMesh || !canInc;
  if (dom.editSubsurfVal) dom.editSubsurfVal.textContent = `×${level}`;
  if (dom.editSubsurfBadge) {
    dom.editSubsurfBadge.textContent = level > 0 ? `Suave ×${level}` : 'Original';
  }
  if (dom.editSubsurfSmoothness) {
    dom.editSubsurfSmoothness.disabled = !hasMesh;
    if (document.activeElement !== dom.editSubsurfSmoothness) {
      dom.editSubsurfSmoothness.value = String(smoothnessPct);
    }
  }
  if (dom.editSubsurfSmoothnessNum) {
    dom.editSubsurfSmoothnessNum.disabled = !hasMesh;
    if (document.activeElement !== dom.editSubsurfSmoothnessNum) {
      dom.editSubsurfSmoothnessNum.value = String(smoothnessPct);
    }
  }
  if (dom.editSubsurfCage) {
    dom.editSubsurfCage.disabled = !hasMesh;
    dom.editSubsurfCage.checked = mod ? mod.showCage !== false : true;
  }
  if (dom.editSubsurfAlwaysCage) {
    dom.editSubsurfAlwaysCage.disabled = !hasMesh;
    dom.editSubsurfAlwaysCage.checked = Boolean(mod && mod.alwaysShowCage);
  }

  updateEditDensityPreview(targetMesh, { syncInputs: true });

  syncSubsurfUI();
  syncGizmoXyzPanel();
  syncAllRanges();
}

export function runEditDensityStep(delta) {
  runEditDensityStepImpl(delta, { setEditMode, syncEditUI });
}

export function runEditDensityScale(rawPct) {
  runEditDensityScaleImpl(rawPct, { setEditMode, syncEditUI });
}

export function setSelectedSubsurfOptions(opts, options = {}) {
  setSelectedSubsurfOptionsImpl(opts, options, { syncEditUI });
}

export function stepSelectedSubsurf(delta) {
  stepSelectedSubsurfImpl(delta, { syncEditUI });
}

export function applySelectedSubsurf() {
  applySelectedSubsurfImpl({ syncEditUI });
}

export function simplifyObjectMesh(ratioPct) {
  return simplifyObjectMeshImpl(ratioPct, { syncEditUI });
}

export function setEditMode(enabled) {
  const next = Boolean(enabled);

  if (next) {
    if (cameraView.activeSceneCam) exitCameraView();
    if (sculpt.active) setSculptMode(false);
    if (paint.active) history._hooks.setPaintMode?.(false);
    if (rig.active) history._hooks.setRigMode?.(false);
    if (viewport.gizmo?.drag) {
      viewport.gizmo.cancel();
      if (dom.gizmoReadout) dom.gizmoReadout.hidden = true;
    }

    const candidate = getEditablePrimaryMesh();
    if (!candidate && !viewport.isLayoutEditor) {
      setStatus('Selecciona o crea una malla editable primero.', true);
      syncAppModeUI(sculpt.active ? 'modelar' : paint.active ? 'pintar' : rig.active ? 'esqueleto' : viewport.appMode === 'animacion' ? 'animacion' : 'pose');
      return false;
    }

    if (candidate && sceneStore.selected !== candidate) {
      sceneStore.selected = candidate;
      sceneStore.selectedList = [candidate];
      if (viewport.gizmo) viewport.gizmo.attach(candidate);
      renderObjectList();
      syncSelectedUI();
    }

    edit.editor.setMesh(candidate || null);
    if (viewport.gizmo) {
      edit.editor.setSpace(viewport.gizmo.space);
      edit.editor.setSnap(viewport.snapOn);
    }
  } else {
    edit.editor.setMesh(null);
    if (dom.gizmoReadout) dom.gizmoReadout.hidden = true;
    closeEditFlyouts();
  }

  const wasActive = edit.active;
  edit.active = next;
  edit.editor.setEnabled(next && !viewport.isLayoutEditor);

  if (viewport.controls) {
    viewport.controls.enabled = !(cameraView.activeSceneCam && cameraView.camViewLocked) && !(next && edit.editor.cutTool === 'knife');
  }
  if (viewport.gizmo) {
    const rigHidingGizmo = rig.active && (rig.rigger.boneTool || rig.rigger.weightPaint);
    viewport.gizmo.enabled = !viewport.isLayoutEditor && !next && !sculpt.active && !paint.active && !rigHidingGizmo;
    viewport.gizmo.visible = !next && !sculpt.active && !paint.active && !rigHidingGizmo && !(cameraView.activeSceneCam && sceneStore.selected === cameraView.activeSceneCam);
    viewport.gizmo.outlineWhenHidden = !next;
    if (!next) {
      document.querySelectorAll('.seg-btn[data-mode]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.mode === viewport.gizmo.mode);
      });
    }
  }

  const nextMode = next
    ? 'edicion'
    : sculpt.active
    ? 'modelar'
    : paint.active
    ? 'pintar'
    : rig.active
    ? 'esqueleto'
    : !wasActive && viewport.appMode === 'animacion'
    ? 'animacion'
    : 'pose';
  syncAppModeUI(nextMode);
  if (next && !dom.editToolBar && typeof document !== 'undefined' && document.getElementById('viewport-wrap')) {
    void ensureLazyPanel('edit').then(() => {
      if (edit.active || viewport.isLayoutEditor) syncEditUI();
    });
  }
  syncEditUI();
  return true;
}

export function toggleEditCutTool(mode = null) {
  if (!edit.active && !setEditMode(true)) return;
  if (mode) {
    edit.editor.setCutTool(edit.editor.cutTool === mode ? null : mode);
  } else {
    edit.editor.setCutTool(edit.editor.cutTool ? null : (edit.editor.cutMode || 'knife'));
  }
  syncEditUI();
  if (edit.editor.cutTool) {
    setStatus(
      edit.editor.cutTool === 'loop'
        ? 'Corte 360° activo: arrastra sobre el objeto para dividir (cámara libre).'
        : 'Corte por línea activo: cámara bloqueada, traza sobre las caras del modelo.'
    );
  }
}

export function setEditCutMode(mode) {
  edit.editor.setCutMode(mode);
  if (!edit.active && !setEditMode(true)) return;
  edit.editor.setCutTool(mode);
  syncEditUI();
  setStatus(
    mode === 'loop'
      ? 'Modo Bucle 360° activo: arrastra sobre la malla para dividir (cámara libre).'
      : 'Modo Línea libre activo: cámara bloqueada, traza sobre las caras.'
  );
}

export function runEditExtrude() {
  if (!edit.active && !setEditMode(true)) return;
  const raw = Number(dom.editExtrudeDist?.value);
  const dist = Number.isFinite(raw) ? raw : 0.25;
  const res = edit.editor.extrudeSelection(dist);
  if (!res.changed) {
    setStatus(res.error || 'Selecciona caras, aristas o vértices para extruir.', true);
    return;
  }
  syncEditUI();
  setStatus(`Extrusión aplicada (${dist.toFixed(2)}).`);
}

export function runEditSubdivide() {
  if (!edit.active && !setEditMode(true)) return;
  const cuts = Math.max(1, Math.min(4, parseInt(dom.editSubdivideCuts?.value ?? '1', 10) || 1));
  const res = edit.editor.subdivideSelection(cuts);
  if (!res.changed) {
    setStatus('No se pudo dividir la selección.', true);
    return;
  }
  syncEditUI();
  setStatus(`Malla dividida (${cuts} corte${cuts > 1 ? 's' : ''}).`);
}

export function toggleEditMultiSelect(force = null) {
  if (!edit.active && !setEditMode(true)) return;
  const next = force !== null ? Boolean(force) : !edit.editor.multiSelectMode;
  edit.editor.setMultiSelectMode(next);
  syncEditUI();
  setStatus(
    next
      ? 'Selección múltiple activa (amarillo).'
      : 'Selección múltiple desactivada.'
  );
}

export function toggleEditBoxSelect(force = null) {
  if (!edit.active && !setEditMode(true)) return;
  const next = force !== null ? Boolean(force) : !edit.editor.boxSelectMode;
  edit.editor.setBoxSelectMode(next);
  syncEditUI();
  setStatus(
    next
      ? 'Recuadro activo: arrastra para seleccionar elementos.'
      : 'Recuadro desactivado.'
  );
}

export function runEditBevel() {
  if (!edit.active && !setEditMode(true)) return;
  const rawW = Number(dom.editBevelWidth?.value);
  const width = Number.isFinite(rawW) && rawW > 0 ? rawW : 0.08;
  const rawSeg = parseInt(dom.editBevelSegments?.value ?? '1', 10);
  const segments = Number.isFinite(rawSeg) ? Math.max(1, Math.min(4, rawSeg)) : 1;
  const res = edit.editor.bevelSelection(width, segments);
  if (!res.changed) {
    setStatus(res.error || 'Selecciona caras, aristas o vértices para biselar.', true);
    return;
  }
  syncEditUI();
  setStatus(`Biselado aplicado (${width.toFixed(2)}, ${segments} seg.).`);
}

export function runEditBridgeFill() {
  if (!edit.active && !setEditMode(true)) return;
  const res = edit.editor.fillOrBridgeSelection();
  if (!res.changed) {
    setStatus(res.error || 'Selecciona un borde abierto para rellenar o 2 caras para puente.', true);
    return;
  }
  syncEditUI();
  setStatus(
    res.op === 'bridge'
      ? `Puente creado (${res.createdFaces} caras).`
      : 'Hueco rellenado.'
  );
}

export function runEditMerge() {
  if (!edit.active && !setEditMode(true)) return;
  const rawD = Number(dom.editMergeDist?.value);
  const dist = Number.isFinite(rawD) && rawD > 0 ? rawD : 0.015;
  const res = edit.editor.mergeByDistance(dist);
  if (!res.changed) {
    setStatus(res.error || 'No hay vértices cercanos dentro de esa distancia.', true);
    return;
  }
  syncEditUI();
  setStatus(`${res.mergedCount} vértice(s) fusionados.`);
}

export function runEditCrease(value) {
  if (!edit.active && !setEditMode(true)) return;
  const v = Math.max(0, Math.min(1, Number(value) || 0));
  const res = edit.editor.setSelectionCrease(v);
  if (!res.changed) {
    setStatus(res.error || 'Selecciona aristas, caras o vértices primero.', true);
    return;
  }
  syncEditUI();
  setStatus(`Dureza aplicada: ${Math.round(res.value * 100)}%.`);
}

export function runEditDelete() {
  if (!edit.active) return;
  const res = edit.editor.deleteSelectedElements();
  if (!res.changed) {
    setStatus(res.error || 'Selecciona elementos válidos para eliminar.', true);
    return;
  }
  syncEditUI();
  setStatus('Elementos seleccionados eliminados.');
}

export function renderEditOverlay(camera) {
  if (!dom.editOverlay || !camera || !viewport.scene) return;
  const cageMeshes = [];
  const selectedSet = new Set();
  if (sceneStore.selected) selectedSet.add(sceneStore.selected);
  for (const s of sceneStore.selectedList) selectedSet.add(s);

  if (edit.active) {
    viewport.scene.traverse((n) => {
      if (!n || !n.isMesh) return;
      if (n._subsurf && (n._subsurfDirtyFromGeometry || (n.geometry && n.geometry._modifiedBySculpt && !n.geometry._isGeneratedSubsurf))) {
        ensureEditableBase(n);
      }
      if (!n._subsurf || !n._subsurf.baseMesh) return;
      const mod = n._subsurf;
      const isSel = selectedSet.has(n);
      if (mod.alwaysShowCage || (isSel && mod.showCage !== false)) {
        cageMeshes.push(n);
      }
    });
  }

  const multiSelectSet = new Set();
  if (viewport.gizmo?.multiSelectMode || sceneStore.selectedList.length > 1) {
    for (const s of sceneStore.selectedList) multiSelectSet.add(s);
  }

  edit.editor.drawOverlay(dom.editOverlay, camera, cageMeshes, {
    referenceElement: dom.canvas,
    selectedSet,
    multiSelectSet,
    showPassiveCages: Boolean(edit.active),
  });

  const ctx = dom.editOverlay.getContext('2d');
  if (ctx) {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const W = dom.editOverlay.width / dpr;
    const H = dom.editOverlay.height / dpr;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!edit.active && viewport.gizmo && !viewport.gizmo._vis && viewport.gizmo.outline && viewport.gizmo.outliner?.mode !== 'gpu' && sceneStore.selectedList.length) {
      const multiSelect = Boolean(viewport.gizmo.multiSelectMode || sceneStore.selectedList.length > 1);
      viewport.gizmo.outliner.drawCanvas(ctx, camera, sceneStore.selectedList, W, H, {
        multiSelect,
      });
    }
    drawLightsOverlay(
      ctx,
      camera,
      viewport.scene,
      W,
      H,
      {
        selected: sceneStore.selected,
        selectedSet,
        multiSelectSet,
      }
    );
    drawCamerasOverlay(
      ctx,
      camera,
      viewport.scene,
      W,
      H,
      {
        selected: sceneStore.selected,
        selectedSet,
        multiSelectSet,
      }
    );
    drawParticlesOverlay(
      ctx,
      camera,
      viewport.scene,
      W,
      H,
      {
        selected: sceneStore.selected,
        selectedSet,
        multiSelectSet,
      }
    );
    ctx.restore();
  }
}
