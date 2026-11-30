import { dom } from '../dom.js';
import { sceneStore } from '../store.js';
import { syncSubsurfUI } from '../editController.js';
import { isLightEnabled } from '../sceneActions.js';
import { syncViewCameraQuickBtn } from './popovers.js';
import { syncGizmoXyzPanel } from './gizmoPanel.js';
import { syncAllRanges, syncRangeVisual } from './rangeControls.js';
import { syncParentSelectorUI, bindParentAndCommonControls } from './inspector/parentSelector.js';
import {
  syncLightInspectorControls,
  syncCameraInspectorControls,
  bindLightAndCameraControls,
} from './inspector/lightCamera.js';
import { syncTextInspectorControls, bindTextInspectorControls } from './inspector/textObject.js';
import {
  syncAnimatedMaterialControls,
  syncMaterialInspectorControls,
  bindMaterialInspectorControls,
} from './inspector/material.js';

let _activeObjSub = 'material';

export function switchObjectSubtab(subName) {
  _activeObjSub = subName;
  document.querySelectorAll('#object-subtabs [data-obj-sub]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.objSub === subName);
  });
  document.querySelectorAll('#menu-object [data-obj-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.objPanel !== subName;
  });
}

export function syncAnimatedInspectorValues() {
  const o = sceneStore.selected;
  if (!o) return;

  if (dom.objVisible && document.activeElement !== dom.objVisible) {
    dom.objVisible.checked = o.isLight ? isLightEnabled(o) : o.visible !== false;
  }
  syncParentSelectorUI(o);
  if (dom.objCastShadow && document.activeElement !== dom.objCastShadow) {
    dom.objCastShadow.checked = o.hasShadowCaster();
  }

  if (o.isLight) {
    syncLightInspectorControls(o, { respectFocus: true });
    return;
  }

  if (o.isCamera) {
    const fov = Math.round(o.fov || 50);
    if (dom.sceneCamFov && document.activeElement !== dom.sceneCamFov) {
      dom.sceneCamFov.value = String(fov);
      syncRangeVisual(dom.sceneCamFov);
    }
    if (dom.sceneCamFovVal) dom.sceneCamFovVal.textContent = `${fov}°`;
    return;
  }

  const mat = o.getPrimaryMaterial?.();
  if (mat) {
    syncAnimatedMaterialControls(mat);
  }
}

export function syncSelectedUI() {
  const o = sceneStore.selected;
  const multiCount = sceneStore.selectedList.length;
  const hasSelection = Boolean(o);
  const isBone = Boolean(o && o.isBone);
  const isFolder = Boolean(o && o.isFolder);
  const isCam = Boolean(o && o.isCamera);
  const isLight = Boolean(o && o.isLight);
  const canDup = hasSelection && !isBone && !o.isInstancedMesh;

  if (dom.btnToolbarDelete) dom.btnToolbarDelete.disabled = !hasSelection;
  if (dom.btnDockDuplicate) dom.btnDockDuplicate.disabled = !canDup;
  if (dom.btnDeleteObj) dom.btnDeleteObj.disabled = !hasSelection;
  if (dom.btnDuplicateObj) dom.btnDuplicateObj.disabled = !canDup;
  if (dom.btnFocusObj) dom.btnFocusObj.disabled = !hasSelection;

  if (!o) {
    if (dom.objectEmpty) dom.objectEmpty.hidden = false;
    if (dom.objectEditor) dom.objectEditor.hidden = true;
    syncViewCameraQuickBtn();
    return;
  }

  if (dom.objectEmpty) dom.objectEmpty.hidden = true;
  if (dom.objectEditor) dom.objectEditor.hidden = false;
  if (dom.selectedName) {
    dom.selectedName.textContent =
      multiCount > 1 ? `${o.name || 'Objeto'} (+${multiCount - 1})` : o.name || `Objeto #${o.id}`;
  }
  if (dom.selectedType) {
    dom.selectedType.textContent = isBone
      ? 'Hueso (Bone)'
      : isFolder
      ? 'Carpeta / Grupo'
      : isCam
      ? 'Cámara'
      : o.isPointLight
      ? 'Luz puntual'
      : o.isSpotLight
      ? 'Luz direccional'
      : o.isDirectionalLight
      ? 'Sol'
      : o.isSkinnedMesh
      ? 'SkinnedMesh'
      : o.geometry?.isTextGeometry
      ? 'Texto 3D'
      : o.isMesh
      ? 'Malla'
      : 'Objeto 3D';
  }

  syncParentSelectorUI(o);

  const mat = !isCam && !isLight && !isFolder ? o.getPrimaryMaterial?.() : null;
  const isTextMesh = Boolean(o.isMesh && o.geometry?.isTextGeometry);
  const hasSubsurf = Boolean(!isCam && !isLight && !isFolder && o.isMesh);

  const tabMat = document.getElementById('tab-btn-obj-material');
  const tabSub = document.getElementById('tab-btn-obj-subsurf');
  const tabTxt = document.getElementById('tab-btn-obj-text');
  const tabCam = document.getElementById('tab-btn-obj-camera');
  const tabLight = document.getElementById('tab-btn-obj-light');
  const tabFolder = document.getElementById('tab-btn-obj-folder');
  const tabPiv = document.getElementById('tab-btn-obj-pivot');

  if (tabMat) tabMat.hidden = !mat;
  if (tabSub) tabSub.hidden = !hasSubsurf;
  if (tabTxt) tabTxt.hidden = !isTextMesh;
  if (tabCam) tabCam.hidden = !isCam;
  if (tabLight) tabLight.hidden = !isLight;
  if (tabFolder) tabFolder.hidden = !isFolder;
  if (tabPiv) tabPiv.hidden = isBone;

  const validSubs = [];
  if (isFolder) validSubs.push('folder');
  if (mat) validSubs.push('material');
  if (hasSubsurf) validSubs.push('subsurf');
  if (isTextMesh) validSubs.push('text');
  if (isCam) validSubs.push('camera');
  if (isLight) validSubs.push('light');
  if (!isBone) validSubs.push('pivot');

  if (!validSubs.includes(_activeObjSub)) {
    switchObjectSubtab(validSubs[0] || 'pivot');
  } else {
    switchObjectSubtab(_activeObjSub);
  }

  if (dom.objVisible) dom.objVisible.checked = isLight ? isLightEnabled(o) : o.visible !== false;

  if (isFolder) {
    if (dom.folderSelectGroup) {
      dom.folderSelectGroup.checked = o.selectChildrenAsGroup !== false;
    }
    if (dom.folderChildrenInfo) {
      const directCount = o.children ? o.children.length : 0;
      const meshCount = o.collectMeshes ? o.collectMeshes().length : 0;
      dom.folderChildrenInfo.textContent = `${directCount} hijo${directCount === 1 ? '' : 's'} directo${directCount === 1 ? '' : 's'} (${meshCount} malla${meshCount === 1 ? '' : 's'}).`;
    }
  }

  syncSubsurfUI();
  syncGizmoXyzPanel();
  syncViewCameraQuickBtn();

  if (isLight) {
    syncLightInspectorControls(o);
    syncAllRanges(dom.objectEditor || document);
    return;
  }

  if (isCam) {
    syncCameraInspectorControls(o);
    return;
  }

  if (isTextMesh) {
    syncTextInspectorControls(o);
  }

  if (mat) {
    syncMaterialInspectorControls(mat);
  }

  if (dom.objCastShadow) dom.objCastShadow.checked = o.hasShadowCaster();
  if (dom.objAutoSpin) dom.objAutoSpin.checked = sceneStore.spinObjects.has(o);
  syncAllRanges(dom.objectEditor || document);
}

export function bindObjectInspector() {
  bindParentAndCommonControls();
  bindLightAndCameraControls();
  bindTextInspectorControls();
  bindMaterialInspectorControls({ onSyncSelectedUI: syncSelectedUI });
}
