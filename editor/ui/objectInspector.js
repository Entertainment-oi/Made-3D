import { dom } from '../dom.js';
import { sceneStore, viewport } from '../store.js';
import { syncSubsurfUI } from '../editController.js';
import { isLightEnabled } from '../sceneActions.js';
import { syncViewCameraQuickBtn, syncAppModeUI, syncShapeModeLocks } from './popovers.js';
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
import {
  syncParticleInspectorControls,
  bindParticleInspectorControls,
} from './inspector/particles.js';
import { updateAudioMediaNode, clampAudioVolume } from '../media/audioRuntime.js';
import { getVideoMediaTotalEnd } from '../media/videoSegments.js';
import { recordAutoKeyframeIfNeeded, syncAnimationUI } from '../animationController.js';
import { drawTimelineCanvas, syncAnimationHeader } from '../animation/timelineCanvas.js';
import {
  isShapeKeySupported,
  syncShapeKeysUI,
  syncAnimatedShapeKeyValues,
  bindShapeKeysUI,
  registerShapeKeyHooks,
  closeShapeKeyDetail,
} from './inspector/shapeKeys.js';

let _activeObjSub = 'material';

export function resetObjectInspectorShellScroll() {
  if (dom.menuObject) {
    if (dom.menuObject.scrollTop !== 0) dom.menuObject.scrollTop = 0;
    if (dom.menuObject.scrollLeft !== 0) dom.menuObject.scrollLeft = 0;
  }
  if (dom.objectEditor) {
    if (dom.objectEditor.scrollTop !== 0) dom.objectEditor.scrollTop = 0;
    if (dom.objectEditor.scrollLeft !== 0) dom.objectEditor.scrollLeft = 0;
  }
}

export function switchObjectSubtab(subName) {
  _activeObjSub = subName;
  document.querySelectorAll('#object-subtabs [data-obj-sub]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.objSub === subName);
  });
  document.querySelectorAll('#menu-object [data-obj-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.objPanel !== subName;
  });
  resetObjectInspectorShellScroll();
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
  const animPrimaryMat = o.getPrimaryMaterial?.();
  if (dom.objReceiveShadow && document.activeElement !== dom.objReceiveShadow) {
    const recvMesh = typeof o.hasShadowReceiver === 'function' ? o.hasShadowReceiver() : o.receiveShadow !== false;
    dom.objReceiveShadow.checked = Boolean(recvMesh && (!animPrimaryMat || animPrimaryMat.receiveShadow !== false));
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

  if (o.userData?.audioMedia) {
    const am = o.userData.audioMedia;
    const pct = Math.round(clampAudioVolume(am.volume ?? 1) * 100);
    if (dom.audioVolume && document.activeElement !== dom.audioVolume) {
      dom.audioVolume.value = String(pct);
      syncRangeVisual(dom.audioVolume);
    }
    if (dom.audioVolumeVal) dom.audioVolumeVal.textContent = `${pct}%`;
    if (dom.audioMuted && document.activeElement !== dom.audioMuted) {
      dom.audioMuted.checked = Boolean(am.muted);
    }
    return;
  }

  if (o.isParticleEmitter) {
    syncParticleInspectorControls(o, { respectFocus: true });
  }

  const mat = o.getPrimaryMaterial?.();
  if (mat) {
    syncAnimatedMaterialControls(mat);
  }
  if (isShapeKeySupported(o)) {
    syncAnimatedShapeKeyValues(o);
  }
}

export function syncSelectedUI() {
  const o = sceneStore.selected;
  const multiCount = sceneStore.selectedList.length;
  const hasSelection = Boolean(o);
  const isBone = Boolean(o && o.isBone);
  const isFolder = Boolean(o && o.isFolder);
  const isAudio = Boolean(o && o.userData?.audioMedia);
  const isCam = Boolean(o && o.isCamera);
  const isLight = Boolean(o && o.isLight);
  const isParticles = Boolean(o && o.isParticleEmitter);
  const canDup = hasSelection && !o.isInstancedMesh;

  if (dom.btnToolbarDelete) dom.btnToolbarDelete.disabled = !hasSelection;
  if (dom.btnDockDuplicate) dom.btnDockDuplicate.disabled = !canDup;
  if (dom.btnDeleteObj) dom.btnDeleteObj.disabled = !hasSelection;
  if (dom.btnDuplicateObj) dom.btnDuplicateObj.disabled = !canDup;
  if (dom.btnFocusObj) dom.btnFocusObj.disabled = !hasSelection;

  if (!o) {
    closeShapeKeyDetail();
    if (dom.objectEmpty) dom.objectEmpty.hidden = false;
    if (dom.objectEditor) dom.objectEditor.hidden = true;
    syncShapeKeysUI();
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
      : isParticles
      ? 'Emisor de Partículas'
      : o.isPointLight
      ? 'Luz puntual'
      : o.isSpotLight
      ? 'Luz direccional'
      : o.isDirectionalLight
      ? 'Sol'
      : o.isSkinnedMesh
      ? 'SkinnedMesh'
      : isAudio
      ? 'Pista de Audio'
      : o.userData?.videoMedia
      ? 'Video 3D'
      : o.userData?.imageMedia
      ? 'Imagen 3D'
      : o.geometry?.isTextGeometry
      ? 'Texto 3D'
      : o.isMesh
      ? 'Malla'
      : 'Objeto 3D';
  }

  syncParentSelectorUI(o);

  const mat = !isCam && !isLight && !isFolder && !isAudio ? o.getPrimaryMaterial?.() : null;
  const isTextMesh = Boolean(o.isMesh && o.geometry?.isTextGeometry);
  const hasSubsurf = Boolean(!isCam && !isLight && !isFolder && !isAudio && !isParticles && o.isMesh);
  const hasShapes = isShapeKeySupported(o);

  const tabMat = document.getElementById('tab-btn-obj-material');
  const tabSub = document.getElementById('tab-btn-obj-subsurf');
  const tabShapes = document.getElementById('tab-btn-obj-shapes');
  const tabTxt = document.getElementById('tab-btn-obj-text');
  const tabCam = document.getElementById('tab-btn-obj-camera');
  const tabLight = document.getElementById('tab-btn-obj-light');
  const tabParticles = document.getElementById('tab-btn-obj-particles');
  const tabAudio = document.getElementById('tab-btn-obj-audio');
  const tabFolder = document.getElementById('tab-btn-obj-folder');
  const tabPiv = document.getElementById('tab-btn-obj-pivot');

  if (tabMat) tabMat.hidden = !mat;
  if (tabSub) tabSub.hidden = !hasSubsurf;
  if (tabShapes) tabShapes.hidden = !hasShapes;
  if (tabTxt) tabTxt.hidden = !isTextMesh;
  if (tabCam) tabCam.hidden = !isCam;
  if (tabLight) tabLight.hidden = !isLight;
  if (tabParticles) tabParticles.hidden = !isParticles;
  if (tabAudio) tabAudio.hidden = !isAudio;
  if (tabFolder) tabFolder.hidden = !isFolder;
  if (tabPiv) tabPiv.hidden = isBone || isAudio;

  const validSubs = [];
  if (isParticles) validSubs.push('particles');
  if (isAudio) validSubs.push('audio');
  if (isFolder) validSubs.push('folder');
  if (mat) validSubs.push('material');
  if (hasSubsurf) validSubs.push('subsurf');
  if (hasShapes) validSubs.push('shapes');
  if (isTextMesh) validSubs.push('text');
  if (isCam) validSubs.push('camera');
  if (isLight) validSubs.push('light');
  if (!isBone && !isAudio) validSubs.push('pivot');

  if (!validSubs.includes(_activeObjSub)) {
    switchObjectSubtab(validSubs[0] || 'pivot');
  } else {
    switchObjectSubtab(_activeObjSub);
  }

  if (dom.objVisible) dom.objVisible.checked = isLight ? isLightEnabled(o) : o.visible !== false;

  if (isAudio) {
    const am = o.userData.audioMedia;
    const pct = Math.round(clampAudioVolume(am.volume ?? 1) * 100);
    if (dom.audioVolume) {
      dom.audioVolume.value = String(pct);
      syncRangeVisual(dom.audioVolume);
    }
    if (dom.audioVolumeVal) dom.audioVolumeVal.textContent = `${pct}%`;
    if (dom.audioMuted) dom.audioMuted.checked = Boolean(am.muted);
    if (dom.audioInfo) {
      const totalEnd = getVideoMediaTotalEnd(am);
      const segCount = Array.isArray(am.segments) ? am.segments.length : 1;
      const linkedTxt = am.linkedVideoName ? ` · Video: ${am.linkedVideoName}` : '';
      dom.audioInfo.textContent = `${totalEnd.toFixed(1)}s · ${segCount} tramo${segCount === 1 ? '' : 's'}${linkedTxt}`;
    }
  }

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
  syncShapeKeysUI();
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

  if (isParticles) {
    syncParticleInspectorControls(o);
  }

  if (mat) {
    syncMaterialInspectorControls(mat);
  }

  if (dom.objCastShadow) dom.objCastShadow.checked = o.hasShadowCaster();
  if (dom.objReceiveShadow) {
    const recvMesh = typeof o.hasShadowReceiver === 'function' ? o.hasShadowReceiver() : o.receiveShadow !== false;
    dom.objReceiveShadow.checked = Boolean(recvMesh && (!mat || mat.receiveShadow !== false));
  }
  if (dom.objAutoSpin) dom.objAutoSpin.checked = sceneStore.spinObjects.has(o);
  syncAllRanges(dom.objectEditor || document);
}

export function bindObjectInspector() {
  registerShapeKeyHooks({ syncAppModeUI, syncShapeModeLocks });
  bindParentAndCommonControls();
  bindLightAndCameraControls();
  bindParticleInspectorControls();
  bindTextInspectorControls();
  bindShapeKeysUI();
  bindMaterialInspectorControls({ onSyncSelectedUI: syncSelectedUI });

  [dom.menuObject, dom.objectEditor].forEach((shell) => {
    if (!shell) return;
    shell.addEventListener('scroll', resetObjectInspectorShellScroll, { passive: true });
    shell.addEventListener('focusin', () => {
      resetObjectInspectorShellScroll();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(resetObjectInspectorShellScroll);
      }
    });
  });

  dom.audioVolume?.addEventListener('input', (e) => {
    const sel = sceneStore.selected;
    if (!sel?.userData?.audioMedia) return;
    const pct = Math.max(0, Math.min(200, Number(e.target.value) || 0));
    const vol = pct / 100;
    updateAudioMediaNode(sel, { volume: vol });
    if (dom.audioVolumeVal) dom.audioVolumeVal.textContent = `${Math.round(pct)}%`;
    syncRangeVisual(dom.audioVolume);
    drawTimelineCanvas();
    recordAutoKeyframeIfNeeded([sel], { properties: ['audio.volume'] });
  });

  dom.audioMuted?.addEventListener('change', (e) => {
    const sel = sceneStore.selected;
    if (!sel?.userData?.audioMedia) return;
    updateAudioMediaNode(sel, { muted: e.target.checked });
    syncAnimationHeader();
    drawTimelineCanvas();
  });

  dom.btnAudioOpenAnim?.addEventListener('click', () => {
    if (viewport.appMode !== 'animacion') {
      syncAppModeUI('animacion');
    } else {
      syncAnimationUI();
    }
  });
}
