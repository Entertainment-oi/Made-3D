import {
  getMeshSubsurf,
  setMeshSubsurf,
  applyMeshSubsurf,
  snapshotMeshModelingState,
  isSubsurfSupported,
  canIncrementSubsurf,
  getMeshDensityInfo,
  hasModelingStateChanged,
} from '../../src/modules/modeling.js';
import { dom, setStatus } from '../dom.js';
import { sceneStore, edit } from '../store.js';
import { history } from '../history.js';
import { syncSelectedUI } from '../inspectorUI.js';
import { simplifyMeshWithWasm } from '../meshSimplify.js';
import { getEditablePrimaryMesh } from './mergeTargets.js';

export function syncSubsurfUI() {
  const obj = sceneStore.selected;
  const supported = Boolean(obj && isSubsurfSupported(obj));
  const isSubsurfTabActive =
    typeof document?.querySelector === 'function'
      ? document.querySelector('#object-subtabs [data-obj-sub].is-active')?.dataset?.objSub === 'subsurf'
      : false;
  if (dom.subsurfGroup) dom.subsurfGroup.hidden = !supported || !isSubsurfTabActive;
  if (!supported) return;

  const mod = getMeshSubsurf(obj);
  const level = mod ? mod.level : 0;
  const smoothnessPct = Math.round((mod?.smoothness ?? 1) * 100);
  const showCage = mod ? mod.showCage !== false : true;
  const alwaysShowCage = Boolean(mod && mod.alwaysShowCage);
  const smoothShading = mod ? mod.smoothShading !== false : true;
  const canInc = canIncrementSubsurf(obj);

  if (dom.btnSubsurfDec) dom.btnSubsurfDec.disabled = level <= 0;
  if (dom.btnSubsurfInc) dom.btnSubsurfInc.disabled = !canInc;
  if (dom.subsurfLevelVal) dom.subsurfLevelVal.textContent = `×${level}`;
  if (dom.subsurfLevelBadge) {
    dom.subsurfLevelBadge.textContent = level > 0 ? `Suave ×${level}` : 'Original';
  }
  if (dom.subsurfSmoothness && document.activeElement !== dom.subsurfSmoothness) {
    dom.subsurfSmoothness.value = String(smoothnessPct);
  }
  if (dom.subsurfSmoothnessNum && document.activeElement !== dom.subsurfSmoothnessNum) {
    dom.subsurfSmoothnessNum.value = String(smoothnessPct);
  }
  if (dom.subsurfShowCage) dom.subsurfShowCage.checked = showCage;
  if (dom.subsurfAlwaysCage) dom.subsurfAlwaysCage.checked = alwaysShowCage;
  if (dom.subsurfSmoothShading) dom.subsurfSmoothShading.checked = smoothShading;
  if (dom.btnSubsurfApply) dom.btnSubsurfApply.disabled = level <= 0;

  const tris = obj.geometry?.triangleCount || 0;
  const canSimplify = tris > 4;
  if (dom.objSimplifyBadge) {
    dom.objSimplifyBadge.textContent = `${tris.toLocaleString('es-ES')} tri.`;
  }
  if (dom.btnObjSimplify) dom.btnObjSimplify.disabled = !canSimplify;
  if (dom.objSimplifyRatio) dom.objSimplifyRatio.disabled = !canSimplify;
}

export function updateEditDensityPreview(meshOverride = null, { syncInputs = false, forceSyncInputs = false } = {}) {
  const active = Boolean(edit.active);
  const targetMesh = meshOverride || (active ? edit.editor.mesh : getEditablePrimaryMesh());
  const baseOverride = active && edit.editor.mesh === targetMesh ? edit.editor.baseMesh : null;
  const requestedPct = syncInputs ? null : (dom.editDensityScaleNum?.value ?? dom.editDensityScale?.value ?? null);
  const info = getMeshDensityInfo(targetMesh, requestedPct, {
    isEditable: active,
    baseMeshOverride: baseOverride,
  });

  if (dom.editDensityScale) dom.editDensityScale.max = String(info.maxPct);
  if (dom.editDensityScaleNum) dom.editDensityScaleNum.max = String(info.maxPct);

  const isEditingScaleInput =
    document.activeElement === dom.editDensityScale ||
    document.activeElement === dom.editDensityScaleNum;

  let effectiveInfo = info;
  if (syncInputs && (forceSyncInputs || !isEditingScaleInput)) {
    const syncVal = String(info.currentPct);
    if (dom.editDensityScale) dom.editDensityScale.value = syncVal;
    if (dom.editDensityScaleNum) dom.editDensityScaleNum.value = syncVal;
    effectiveInfo = getMeshDensityInfo(targetMesh, info.currentPct, {
      isEditable: active,
      baseMeshOverride: baseOverride,
    });
  } else if (syncInputs) {
    effectiveInfo = getMeshDensityInfo(
      targetMesh,
      dom.editDensityScaleNum?.value ?? dom.editDensityScale?.value ?? info.currentPct,
      { isEditable: active, baseMeshOverride: baseOverride }
    );
  }

  const { base, baseVerts, originVerts, targetVerts, canDec, canInc, canScale } = effectiveInfo;

  if (dom.editDensityBadge) {
    dom.editDensityBadge.textContent =
      originVerts && originVerts !== baseVerts
        ? `${baseVerts} / ${originVerts} V`
        : `${baseVerts} V`;
  }
  if (dom.editDensityVal) {
    dom.editDensityVal.textContent = !baseVerts || targetVerts === baseVerts
      ? `${baseVerts} V`
      : `${baseVerts} → ${targetVerts === originVerts ? originVerts : `~${targetVerts}`} V`;
  }
  if (dom.btnEditDensityDec) dom.btnEditDensityDec.disabled = !canDec;
  if (dom.btnEditDensityInc) dom.btnEditDensityInc.disabled = !canInc;
  if (dom.editDensityScale) dom.editDensityScale.disabled = !active || !base;
  if (dom.editDensityScaleNum) dom.editDensityScaleNum.disabled = !active || !base;
  if (dom.btnEditDensityApply) dom.btnEditDensityApply.disabled = !canScale;
}

function syncDensityScaleInputsToCurrent() {
  updateEditDensityPreview(null, { syncInputs: true, forceSyncInputs: true });
}

export function runEditDensityStep(delta, { setEditMode, syncEditUI }) {
  if (!edit.active && !setEditMode(true)) return;
  const mode = delta > 0 ? 'inc' : 'dec';
  const res = edit.editor.adjustVertexDensity({ mode });
  if (!res.changed) {
    syncDensityScaleInputsToCurrent();
    setStatus(res.error || 'No se pudo modificar la densidad de vértices.', true);
    syncEditUI();
    return;
  }
  syncEditUI();
  syncDensityScaleInputsToCurrent();
  syncSelectedUI();
  setStatus(
    `Densidad ${delta > 0 ? 'aumentada' : 'disminuida'}: ${res.beforeVerts} → ${res.afterVerts} vértices.`
  );
}

export function runEditDensityScale(rawPct, { setEditMode, syncEditUI }) {
  if (!edit.active && !setEditMode(true)) return;
  const info = getMeshDensityInfo(edit.editor.mesh, rawPct, {
    isEditable: true,
    baseMeshOverride: edit.editor.baseMesh,
  });
  const pct = info.targetPct;
  const res = edit.editor.adjustVertexDensity({ mode: 'scale', factor: pct / 100, reference: 'origin' });
  if (!res.changed) {
    syncDensityScaleInputsToCurrent();
    setStatus(res.error || 'No se pudo ajustar la densidad de vértices.', true);
    syncEditUI();
    return;
  }
  syncEditUI();
  syncDensityScaleInputsToCurrent();
  syncSelectedUI();
  setStatus(`Densidad ajustada (${pct}%): ${res.beforeVerts} → ${res.afterVerts} vértices.`);
}

export function setSelectedSubsurfOptions(
  opts,
  { commitHistory = true, beforeState: externalBefore = null } = {},
  { syncEditUI } = {}
) {
  const target = edit.active && edit.editor.mesh ? edit.editor.mesh : getEditablePrimaryMesh();
  if (!target || !isSubsurfSupported(target)) return;

  const beforeState = externalBefore || (commitHistory ? snapshotMeshModelingState(target) : null);
  const mod = setMeshSubsurf(target, opts);
  if (!mod) return;

  if (commitHistory) {
    const afterState = snapshotMeshModelingState(target);
    if (hasModelingStateChanged(beforeState, afterState)) {
      history.push({
        type: 'meshEdit',
        mesh: target,
        beforeState,
        afterState,
        label: 'Alisar objeto',
      });
    }
  }

  syncEditUI?.();
  syncSelectedUI();
  if (opts.level !== undefined) {
    setStatus(
      mod.level > 0
        ? `Alisado ×${mod.level} aplicado sobre la jaula original.`
        : 'Alisado desactivado (malla original visible).'
    );
  }
}

export function stepSelectedSubsurf(delta, { syncEditUI }) {
  const target = edit.active && edit.editor.mesh ? edit.editor.mesh : getEditablePrimaryMesh();
  if (!target || !isSubsurfSupported(target)) return;
  const current = getMeshSubsurf(target)?.level ?? 0;
  if (delta > 0) {
    if (!canIncrementSubsurf(target)) {
      setStatus('Se alcanzó el límite seguro de densidad de malla.', true);
      return;
    }
    setSelectedSubsurfOptions({ level: current + 1 }, {}, { syncEditUI });
  } else if (delta < 0) {
    if (current <= 0) return;
    setSelectedSubsurfOptions({ level: current - 1 }, {}, { syncEditUI });
  }
}

export function applySelectedSubsurf({ syncEditUI }) {
  const target = edit.active && edit.editor.mesh ? edit.editor.mesh : getEditablePrimaryMesh();
  if (!target) return;
  const mod = getMeshSubsurf(target);
  if (!mod || mod.level <= 0) return;

  const beforeState = snapshotMeshModelingState(target);
  if (applyMeshSubsurf(target)) {
    if (edit.active && edit.editor.mesh === target) {
      edit.editor.clearSelection();
    }
    const afterState = snapshotMeshModelingState(target);
    history.push({
      type: 'meshEdit',
      mesh: target,
      beforeState,
      afterState,
      label: 'Aplicar alisado',
    });
    syncEditUI();
    syncSelectedUI();
    setStatus('Alisado horneado permanentemente en la geometría.');
  }
}

export async function simplifyObjectMesh(ratioPct = 50, { syncEditUI } = {}) {
  const target = edit.active && edit.editor.mesh ? edit.editor.mesh : getEditablePrimaryMesh();
  if (!target) {
    setStatus('Selecciona una malla para simplificar.', true);
    return null;
  }
  return simplifyMeshWithWasm(target, ratioPct, {
    onApplied: () => {
      syncEditUI?.();
      syncSelectedUI();
    },
  });
}
