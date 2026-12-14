import { PerspectiveCamera, HistoryManager } from '../made3d.module.js';
import { CameraHelper } from '../src/modules/helpers.js';
import { dom, DEFAULT_HUD_HINT, setStatus, downloadBlob } from './dom.js';
import {
  clock,
  viewport,
  sceneStore,
  cameraView,
  recorder,
  timeline,
  getCameraMeta,
  setCameraMeta,
  isInScene,
  snapshotLocal,
  cloneLocalState,
} from './store.js';
import { history } from './history.js';
import { syncCameraHelperSelection, selectObject } from './viewport.js';
import {
  syncSelectedUI,
  syncTransformInputs,
  renderObjectList,
  closeAllPopovers,
  syncViewCameraQuickBtn,
} from './inspectorUI.js';
import { ensureLazyPanel, registerLazyPanelBinder } from './ui/lazyPanels.js';
import { registerUserObject, captureSceneLightingOverrides } from './sceneActions.js';
import {
  getMaxSceneAnimationDuration,
  beginCameraTimelinePlayback,
  stepCameraTimelinePlayback,
  closeTimelineSubpopovers,
  recordAutoKeyframeIfNeeded,
} from './animationController.js';
import {
  hasAudibleSceneAudio,
  stopAllAudioMediaPlayback,
} from './media/audioRuntime.js';
import {
  renderSceneAudioMixBuffer,
  encodeAudioBufferToWebCodecs,
  createRealtimeAudioStreamBundle,
} from './media/audioExport.js';
import { readStudioPreferences } from './ui/studioPreferences.js';
import { markBrowserDownloadActive, recoverFullscreenAfterDownload } from './ui/pwa.js';

const _camCtrlSession = {
  controls: null,
  cam: null,
  before: null,
  waitingDamping: false,
};

function commitCameraControlSession() {
  const cam = _camCtrlSession.cam;
  const before = _camCtrlSession.before;
  _camCtrlSession.cam = null;
  _camCtrlSession.before = null;
  _camCtrlSession.waitingDamping = false;
  if (!cam || !before || !isInScene(cam)) return false;

  const after = snapshotLocal(cam);
  if (!HistoryManager.hasTransformChanged(before, after, { includePivot: false })) {
    return false;
  }

  history.runGrouped('Mover cámara', () => {
    history.push({
      type: 'transform',
      os: [cam],
      before: [cloneLocalState(before)],
      after: [cloneLocalState(after)],
    });
    recordAutoKeyframeIfNeeded([cam], { beforeList: [before], afterList: [after] });
  });
  history.updateButtons();
  if (sceneStore.selected === cam) syncTransformInputs();
  return true;
}

export function bindCameraViewControls(controls) {
  if (!controls || _camCtrlSession.controls === controls) return;
  _camCtrlSession.controls = controls;

  controls.on('start', () => {
    const cam = cameraView.activeSceneCam;
    if (!cam || cameraView.camViewLocked || controls.camera !== cam) return;
    if (_camCtrlSession.cam && _camCtrlSession.cam !== cam) {
      commitCameraControlSession();
    }
    if (!_camCtrlSession.cam) {
      _camCtrlSession.cam = cam;
      _camCtrlSession.before = snapshotLocal(cam);
    }
    _camCtrlSession.waitingDamping = false;
  });

  controls.on('end', () => {
    const cam = _camCtrlSession.cam;
    if (!cam || controls.camera !== cam) {
      _camCtrlSession.cam = null;
      _camCtrlSession.before = null;
      _camCtrlSession.waitingDamping = false;
      return;
    }
    const hasDamping =
      controls.enableDamping &&
      (Math.abs(controls._dTheta || 0) >= 1e-5 || Math.abs(controls._dPhi || 0) >= 1e-5);
    if (hasDamping) {
      _camCtrlSession.waitingDamping = true;
    } else {
      commitCameraControlSession();
    }
  });
}

export function updateCameraViewControlSession() {
  if (!_camCtrlSession.waitingDamping || !_camCtrlSession.cam) return false;
  const controls = _camCtrlSession.controls || viewport.controls;
  if (!controls || controls.camera !== _camCtrlSession.cam) {
    return commitCameraControlSession();
  }
  if (
    !controls._didInteract &&
    Math.abs(controls._dTheta || 0) < 1e-5 &&
    Math.abs(controls._dPhi || 0) < 1e-5
  ) {
    return commitCameraControlSession();
  }
  return false;
}

export function flushPendingCameraControlSession() {
  if (!_camCtrlSession.cam) return false;
  const controls = _camCtrlSession.controls || viewport.controls;
  if (controls && controls.camera === _camCtrlSession.cam) {
    controls._dTheta = 0;
    controls._dPhi = 0;
    controls._didInteract = false;
    controls._hasSession = false;
    controls.update();
  }
  return commitCameraControlSession();
}

const _previewState = {
  url: null,
  blob: null,
  filename: '',
  bound: false,
  pausedScheduler: false,
};

function dispatchViewportLayoutRecovery({ restoreFullscreen = false, reason = 'render-preview-close' } = {}) {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  const fire = () => {
    try {
      window.dispatchEvent(
        new CustomEvent('made3d:recover-viewport-layout', {
          detail: { restoreFullscreen, reason },
        })
      );
    } catch (_) {}
  };
  fire();
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fire);
  setTimeout(fire, 240);
  if (restoreFullscreen) setTimeout(fire, 780);
}

export function closeRenderPreview({ afterDownload = false } = {}) {
  if (dom.renderPreviewVideo) {
    dom.renderPreviewVideo.pause();
    dom.renderPreviewVideo.removeAttribute('src');
    try { dom.renderPreviewVideo.load(); } catch (_) { /* ignore */ }
    dom.renderPreviewVideo.hidden = true;
  }
  if (dom.renderPreviewImg) {
    dom.renderPreviewImg.removeAttribute('src');
    dom.renderPreviewImg.hidden = true;
  }
  if (_previewState.url) {
    URL.revokeObjectURL(_previewState.url);
    _previewState.url = null;
  }
  _previewState.blob = null;
  _previewState.filename = '';
  if (dom.renderPreviewModal) dom.renderPreviewModal.hidden = true;
  if (_previewState.pausedScheduler) {
    _previewState.pausedScheduler = false;
    if (!(recorder.instance && recorder.mode === 'fixed')) {
      resumeSchedulerAfterFixed();
    }
  }
  dispatchViewportLayoutRecovery({
    restoreFullscreen: Boolean(afterDownload),
    reason: afterDownload ? 'render-preview-download' : 'render-preview-close',
  });
}

function bindRenderPreviewModalDom() {
  if (_previewState.bound || !dom.renderPreviewModal) return;
  _previewState.bound = true;
  dom.btnRenderPreviewClose?.addEventListener('click', () => closeRenderPreview());
  dom.btnRenderPreviewX?.addEventListener('click', () => closeRenderPreview());
  dom.renderPreviewModal?.addEventListener('click', (e) => {
    if (e.target === dom.renderPreviewModal) closeRenderPreview();
  });
  dom.btnRenderPreviewDownload?.addEventListener('click', () => {
    const hadDownload = Boolean(_previewState.blob && _previewState.filename);
    if (hadDownload) {
      markBrowserDownloadActive(5000);
      downloadBlob(_previewState.blob, _previewState.filename);
      setStatus(`Descargado: ${_previewState.filename}`);
    }
    closeRenderPreview({ afterDownload: hadDownload });
    if (hadDownload) {
      void recoverFullscreenAfterDownload({ force: true });
    }
  });
}

let _previewBinderRegistered = false;
export function bindRenderPreviewModal() {
  if (!_previewBinderRegistered) {
    _previewBinderRegistered = true;
    registerLazyPanelBinder('renderPreviewModal', bindRenderPreviewModalDom);
  }
  bindRenderPreviewModalDom();
}

function showRenderPreviewNow({ kind = 'image', blob, filename, title = 'Resultado del render', metaText = '' }) {
  bindRenderPreviewModal();
  closeRenderPreview();
  if (!dom.renderPreviewModal) {
    downloadBlob(blob, filename);
    return;
  }
  const url = URL.createObjectURL(blob);
  _previewState.url = url;
  _previewState.blob = blob;
  _previewState.filename = filename;

  if (viewport.scheduler && viewport.scheduler.running) {
    viewport.scheduler.stop();
    _previewState.pausedScheduler = true;
  }

  if (dom.renderPreviewTitle) dom.renderPreviewTitle.textContent = title;
  if (dom.renderPreviewMeta) dom.renderPreviewMeta.textContent = metaText;
  dom.renderPreviewModal.hidden = false;
  if (kind === 'video' && dom.renderPreviewVideo) {
    dom.renderPreviewVideo.preload = 'auto';
    dom.renderPreviewVideo.src = url;
    dom.renderPreviewVideo.hidden = false;
    dom.renderPreviewVideo.play?.().catch(() => {});
  } else if (dom.renderPreviewImg) {
    dom.renderPreviewImg.src = url;
    dom.renderPreviewImg.hidden = false;
  }
}

export function openRenderPreview(opts = {}) {
  if (!opts?.blob) return Promise.resolve();
  if (dom.renderPreviewModal) {
    showRenderPreviewNow(opts);
    return Promise.resolve();
  }
  return ensureLazyPanel('renderPreviewModal').then(() => {
    showRenderPreviewNow(opts);
  });
}

export function getCameraResolution(cam, opts = {}) {
  const allowTiled = opts.allowTiled !== false;
  const reqW = Math.max(64, Math.min(7680, Math.round(Number(cam?.renderWidth) || 1920)));
  const reqH = Math.max(64, Math.min(7680, Math.round(Number(cam?.renderHeight) || 1080)));
  const safe =
    cam && typeof cam.getSafeRenderSize === 'function'
      ? cam.getSafeRenderSize(viewport.renderer, { allowTiled })
      : (!allowTiled && viewport.renderer?.clampRenderSize(reqW, reqH, {
          minSize: 64,
          maxSize: 7680,
          preserveAspect: true,
        })) || { width: reqW, height: reqH, clamped: false, maxWidth: 7680, maxHeight: 7680 };
  return {
    w: safe.width,
    h: safe.height,
    clamped: safe.clamped,
    maxW: safe.maxWidth,
    maxH: safe.maxHeight,
  };
}

export function addSceneCamera(opts = {}) {
  const refCam = cameraView.activeSceneCam || viewport.camera || viewport.perspCam;
  const stepFront = Number.isFinite(opts.offsetFront) ? opts.offsetFront : 2.5;
  const spawnPose = refCam ? refCam.getSpawnPoseInFront(stepFront) : null;

  if (cameraView.activeSceneCam) {
    exitCameraView({ restoreSnapshot: false });
  }

  sceneStore.cameraCounter++;
  const cam = new PerspectiveCamera(viewport.perspCam ? viewport.perspCam.fov : 50, 16 / 9, 0.1, 400);
  if (opts.position) {
    cam.position.set(opts.position[0], opts.position[1], opts.position[2]);
  } else if (spawnPose) {
    cam.position.copy(spawnPose.position);
  } else {
    cam.position.set(0, 0, -2.5);
  }
  if (opts.quaternion) {
    cam.quaternion.copy(opts.quaternion);
  } else if (opts.rotation) {
    cam.rotation.set(opts.rotation[0], opts.rotation[1], opts.rotation[2]);
  } else if (spawnPose) {
    cam.quaternion.copy(spawnPose.quaternion);
  }
  const prefs = readStudioPreferences();
  const initRes = getCameraResolution({
    renderWidth: opts.width ?? prefs.cameraWidth,
    renderHeight: opts.height ?? prefs.cameraHeight,
  });
  cam.renderWidth = initRes.w;
  cam.renderHeight = initRes.h;
  cam.aspect = cam.renderWidth / cam.renderHeight;
  cam.updateProjection();

  const helper = new CameraHelper(cam);
  cam.add(helper);
  setCameraMeta(cam, {
    showThirds: opts.showThirds !== undefined ? Boolean(opts.showThirds) : prefs.cameraShowThirds,
    includeGrid: opts.includeGrid !== undefined ? Boolean(opts.includeGrid) : prefs.cameraIncludeGrid,
    helper,
  });

  const camName = opts.name || `Cámara ${sceneStore.cameraCounter}`;
  registerUserObject(cam, camName, opts.recordHistory !== false);
  selectObject(cam);
  setStatus(`"${camName}" creada frente a tu vista actual. Pulsa "Entrar a cámara" o muévela con el gizmo.`);
  return cam;
}

let _lastVfKey = '';

export function updateViewfinderOverlay() {
  const cam = cameraView.activeSceneCam;
  if (!cam) {
    if (dom.cameraViewfinder && !dom.cameraViewfinder.hidden) dom.cameraViewfinder.hidden = true;
    _lastVfKey = '';
    return null;
  }
  if (dom.cameraViewfinder && dom.cameraViewfinder.hidden) dom.cameraViewfinder.hidden = false;
  const vpW = Math.max(1, dom.viewportWrap?.clientWidth || dom.canvas?.clientWidth || 1);
  const vpH = Math.max(1, dom.viewportWrap?.clientHeight || dom.canvas?.clientHeight || 1);
  const { w: rw, h: rh } = getCameraResolution(cam);
  const frame = PerspectiveCamera.computeViewfinderFrame(vpW, vpH, rw / rh);
  const meta = getCameraMeta(cam);
  const showThirds = meta.showThirds !== false;
  const camName = cam.name || 'Cámara';
  const fovDeg = Math.round(cam.fov);
  const locked = Boolean(cameraView.camViewLocked);
  const key = `${vpW}|${vpH}|${rw}|${rh}|${showThirds ? 1 : 0}|${camName}|${fovDeg}|${locked ? 1 : 0}`;

  if (key !== _lastVfKey) {
    _lastVfKey = key;
    if (dom.vfMaskTop) dom.vfMaskTop.style.cssText = `left:0;top:0;width:100%;height:${Math.max(0, frame.top)}px;`;
    if (dom.vfMaskBottom) dom.vfMaskBottom.style.cssText = `left:0;top:${frame.bottom}px;width:100%;height:${Math.max(0, vpH - frame.bottom)}px;`;
    if (dom.vfMaskLeft) dom.vfMaskLeft.style.cssText = `left:0;top:${Math.max(0, frame.top)}px;width:${Math.max(0, frame.left)}px;height:${frame.height}px;`;
    if (dom.vfMaskRight) dom.vfMaskRight.style.cssText = `left:${frame.right}px;top:${Math.max(0, frame.top)}px;width:${Math.max(0, vpW - frame.right)}px;height:${frame.height}px;`;
    if (dom.vfFrame) dom.vfFrame.style.cssText = `left:${frame.left}px;top:${frame.top}px;width:${frame.width}px;height:${frame.height}px;`;

    if (dom.vfThirds) dom.vfThirds.hidden = !showThirds;
    if (dom.vfLabel) dom.vfLabel.textContent = `${camName} · ${rw}×${rh} · FOV ${fovDeg}°`;
    if (dom.btnVfLock) {
      dom.btnVfLock.classList.toggle('is-active', locked);
      dom.btnVfLock.textContent = locked ? 'Cámara fijada' : 'Fijar cámara';
    }
  }

  return { vpW, vpH, frameW: frame.width, frameH: frame.height };
}

export function updateSceneCameraProps(cam) {
  if (!cam || !cam.isCamera) return;
  cam.updateProjection();
  const meta = getCameraMeta(cam);
  if (meta.helper) meta.helper.update();
  if (cameraView.activeSceneCam === cam) updateViewfinderOverlay();
}

export function setCamViewLocked(locked) {
  const nextLocked = Boolean(locked);
  if (nextLocked) {
    flushPendingCameraControlSession();
  }
  cameraView.camViewLocked = nextLocked;
  if (dom.sceneCamLock) dom.sceneCamLock.checked = cameraView.camViewLocked;
  if (viewport.controls) viewport.controls.enabled = !(cameraView.activeSceneCam && cameraView.camViewLocked);
  if (cameraView.activeSceneCam) updateViewfinderOverlay();
}

export function enterCameraView(cam) {
  if (!cam || !cam.isCamera) return;
  flushPendingCameraControlSession();
  if (!cameraView.activeSceneCam) {
    cameraView.editorViewSnapshot = {
      position: viewport.camera.position.clone(),
      target: viewport.controls.target.clone(),
      isOrtho: viewport.camera === viewport.orthoCam,
      fov: viewport.perspCam ? viewport.perspCam.fov : 50,
    };
  }
  if (viewport.camera === viewport.orthoCam && viewport.perspCam) {
    viewport.camera = viewport.perspCam;
    if (dom.cameraType) dom.cameraType.value = 'perspective';
    if (dom.fovRow) dom.fovRow.hidden = false;
  }

  cameraView.activeSceneCam = cam;
  if (!cameraView.viewCam) {
    cameraView.viewCam = new PerspectiveCamera(cam.fov, 16 / 9, 0.05, 800);
  }
  cameraView.viewCam.sourceCamera = cam;

  cam.updateWorldMatrix(true, false);
  const baseDist = cameraView.editorViewSnapshot
    ? cameraView.editorViewSnapshot.position.distanceTo(cameraView.editorViewSnapshot.target)
    : 6;
  const dist = Math.max(2, Math.min(24, baseDist || 6));
  viewport.controls.camera = cam;
  viewport.controls.syncTargetFromCamera(dist, { preservePose: true });
  viewport.controls.enabled = !cameraView.camViewLocked;

  if (viewport.gizmo) {
    viewport.gizmo.camera = cameraView.viewCam;
    viewport.gizmo.visible = sceneStore.selected !== cam;
    viewport.gizmo.deselectOnEscape = false;
  }
  if (recorder.instance) {
    recorder.instance.viewportCamera = cameraView.viewCam;
  }

  closeAllPopovers();
  closeTimelineSubpopovers();
  if (dom.viewportWrap) dom.viewportWrap.classList.add('is-camera-view');
  if (dom.hudHint) dom.hudHint.textContent = '';
  updateViewfinderOverlay();
  syncViewCameraQuickBtn();
  syncSelectedUI();
  renderObjectList();
  setStatus(`Viendo desde "${cam.name || 'Cámara'}". Pulsa Esc o "Salir" para volver.`);
}

export function exitCameraView({ restoreSnapshot = true } = {}) {
  if (!cameraView.activeSceneCam) return;
  flushPendingCameraControlSession();
  const prevCam = cameraView.activeSceneCam;
  cameraView.activeSceneCam = null;
  if (dom.cameraViewfinder) dom.cameraViewfinder.hidden = true;
  if (viewport.controls) viewport.controls.enabled = true;

  if (restoreSnapshot && cameraView.editorViewSnapshot) {
    const snap = cameraView.editorViewSnapshot;
    if (snap.isOrtho && viewport.orthoCam) {
      viewport.camera = viewport.orthoCam;
      if (dom.cameraType) dom.cameraType.value = 'orthographic';
      if (dom.fovRow) dom.fovRow.hidden = true;
    } else if (viewport.perspCam) {
      viewport.camera = viewport.perspCam;
      if (dom.cameraType) dom.cameraType.value = 'perspective';
      if (dom.fovRow) dom.fovRow.hidden = false;
    }
    if (viewport.perspCam && Number.isFinite(snap.fov)) {
      viewport.perspCam.fov = snap.fov;
      viewport.perspCam.updateProjection();
      if (dom.cameraFov) dom.cameraFov.value = Math.round(snap.fov);
      if (dom.cameraFovVal) dom.cameraFovVal.textContent = `${Math.round(snap.fov)}°`;
    }
    viewport.camera.position.copy(snap.position);
    viewport.controls.camera = viewport.camera;
    viewport.controls.target.copy(snap.target);
    viewport.controls.syncFromCamera();
  } else if (viewport.controls) {
    viewport.controls.camera = viewport.camera;
    viewport.controls.syncFromCamera();
  }
  cameraView.editorViewSnapshot = null;

  if (viewport.gizmo) {
    viewport.gizmo.camera = viewport.camera;
    viewport.gizmo.visible = true;
    viewport.gizmo.deselectOnEscape = true;
    if (sceneStore.selected === prevCam && isInScene(prevCam)) {
      viewport.gizmo.attach(prevCam);
    }
  }
  if (recorder.instance) {
    recorder.instance.viewportCamera = viewport.camera;
  }
  if (dom.viewportWrap) dom.viewportWrap.classList.remove('is-camera-view');
  if (dom.hudHint) dom.hudHint.textContent = DEFAULT_HUD_HINT;
  syncCameraHelperSelection();
  syncViewCameraQuickBtn();
  syncSelectedUI();
  renderObjectList();
}

let _imageRenderActive = false;

function updateImageRenderProgressUI({ visible, pct = 0, label = '', sub = '' } = {}) {
  if (dom.renderProgress) {
    dom.renderProgress.hidden = !visible;
  }
  const clampedPct = Math.max(0, Math.min(100, Math.round(pct)));
  if (dom.renderProgressPct) {
    dom.renderProgressPct.textContent = `${clampedPct}%`;
  }
  if (dom.renderProgressFill) {
    dom.renderProgressFill.style.width = `${clampedPct}%`;
  }
  if (label && dom.renderProgressLabel) {
    dom.renderProgressLabel.textContent = label;
  }
  if (dom.renderProgressSub) {
    dom.renderProgressSub.textContent = sub;
  }
}

export async function renderCameraSnapshot(cam) {
  if (!cam || !cam.isCamera || !viewport.renderer || _imageRenderActive) return;
  _imageRenderActive = true;
  const prefs = readStudioPreferences();
  const { w, h } = getCameraResolution(cam);
  const mime = dom.sceneCamFormat ? dom.sceneCamFormat.value : prefs.cameraImageFormat;
  const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
  const includeGrid = Boolean(getCameraMeta(cam).includeGrid);
  const prevCamLabel = dom.btnCamRender ? dom.btnCamRender.textContent : '';
  const prevVfLabel = dom.btnVfRender ? dom.btnVfRender.textContent : '';
  const wasSchedulerRunning = Boolean(viewport.scheduler && viewport.scheduler.running);
  if (wasSchedulerRunning) {
    viewport.scheduler.stop();
  }

  if (dom.btnCamRender) {
    dom.btnCamRender.disabled = true;
    dom.btnCamRender.textContent = `Renderizando ${w}×${h}...`;
  }
  if (dom.btnVfRender) {
    dom.btnVfRender.disabled = true;
    dom.btnVfRender.textContent = 'Renderizando...';
  }
  updateImageRenderProgressUI({
    visible: true,
    pct: 0,
    label: 'Renderizando imagen...',
    sub: `${w}×${h} · Preparando...`,
  });
  setStatus(`Renderizando captura de "${cam.name || 'Cámara'}" a ${w}×${h}...`);

  try {
    const isHiRes = w >= 2560 || h >= 1440;
    const isUltraRes = w > 4096 || h > 4096;
    let outW = w;
    let outH = h;
    const blob = await viewport.renderer.captureBlob(viewport.scene, cam, w, h, {
      mimeType: mime,
      quality: 0.94,
      includeGrid,
      neutralLighting: false,
      detailMapsEnabled: true,
      shadowScale: Math.max(viewport.renderer.shadowScale || 1, isUltraRes ? 4 : isHiRes ? 2 : 1.5),
      supersample: isHiRes ? 8 : 4,
      offscreenMsaa: true,
      onBeforeCapture: captureSceneLightingOverrides,
      viewportCamera: cameraView.activeSceneCam ? cameraView.viewCam : viewport.camera,
      onFrameReady: (outCanvas) => {
        if (outCanvas?.width > 0 && outCanvas?.height > 0) {
          outW = outCanvas.width;
          outH = outCanvas.height;
        }
      },
      onStepProgress: (step) => {
        const pct = Math.max(0, Math.min(100, Math.round((step?.fraction || 0) * 100)));
        if (step?.mode === 'encode') {
          updateImageRenderProgressUI({
            visible: true,
            pct: 100,
            label: 'Generando archivo...',
            sub: `${w}×${h} · ${ext.toUpperCase()}`,
          });
          if (dom.btnCamRender) dom.btnCamRender.textContent = 'Guardando 100%...';
          if (dom.btnVfRender) dom.btnVfRender.textContent = '100%';
          return;
        }
        const subText = step?.mode === 'tile'
          ? `${w}×${h} · Bloque ${step.tile}/${step.tiles}`
          : `${w}×${h} · Pasada ${step?.pass || 0}/${step?.passes || 1}`;
        updateImageRenderProgressUI({
          visible: true,
          pct,
          label: 'Renderizando imagen...',
          sub: subText,
        });
        if (dom.btnCamRender) dom.btnCamRender.textContent = `Renderizando ${pct}%`;
        if (dom.btnVfRender) dom.btnVfRender.textContent = `${pct}%`;
      },
    });
    if (!blob) throw new Error('No se pudo generar la imagen.');
    const safeName = (cam.name || 'render_made3d').replace(/[^\w\-]+/g, '_');
    const filename = `${safeName}_${outW}x${outH}.${ext}`;
    const sizeKb = (blob.size / 1024).toFixed(1);
    await openRenderPreview({
      kind: 'image',
      blob,
      filename,
      title: `Render · ${cam.name || 'Cámara'}`,
      metaText: `${outW}×${outH} · ${ext.toUpperCase()} · ${sizeKb} KB`,
    });
    setStatus(`Render listo: ${filename} (${outW}×${outH}, ${sizeKb} KB)`);
  } catch (err) {
    setStatus(`Error al renderizar: ${err.message}`, true);
  } finally {
    _imageRenderActive = false;
    updateImageRenderProgressUI({ visible: false, pct: 0, sub: '' });
    const recBusy = Boolean(recorder.instance?.recording || recorder.stopping);
    if (dom.btnCamRender) {
      dom.btnCamRender.disabled = recBusy;
      dom.btnCamRender.textContent = prevCamLabel || 'Renderizar';
    }
    if (dom.btnVfRender) {
      dom.btnVfRender.disabled = recBusy;
      dom.btnVfRender.textContent = prevVfLabel || 'Renderizar';
    }
    const previewOpen = Boolean(dom.renderPreviewModal && !dom.renderPreviewModal.hidden);
    if (wasSchedulerRunning && !(recorder.instance && recorder.mode === 'fixed')) {
      if (previewOpen) {
        // El preview ya está abierto (no se creó de forma diferida): el scheduler quedó detenido
        // por este render, así que hay que marcarlo para que closeRenderPreview() lo reanude.
        _previewState.pausedScheduler = true;
      } else {
        resumeSchedulerAfterFixed();
      }
    }
  }
}

function formatRecTime(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0));
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function updateVideoRecordingUI() {
  const rec = recorder.instance;
  const active = Boolean((rec && rec.recording) || recorder.stopping);

  if (dom.btnCamRender) dom.btnCamRender.disabled = active;
  if (dom.btnVfRender) dom.btnVfRender.disabled = active;

  if (!active || !rec) {
    if (dom.recIndicator) dom.recIndicator.hidden = true;
    if (dom.btnCamVideo) {
      dom.btnCamVideo.classList.remove('is-recording');
      dom.btnCamVideo.disabled = false;
      dom.btnCamVideo.textContent = 'Grabar video';
    }
    if (dom.btnVfVideo) {
      dom.btnVfVideo.classList.remove('is-recording');
      dom.btnVfVideo.disabled = false;
      dom.btnVfVideo.textContent = 'Grabar video';
    }
    return;
  }

  const timeStr = formatRecTime(rec.elapsed);
  const shownDur = recorder.duration > 0 ? recorder.duration : (recorder.autoAnimStop ? recorder.targetAnimDuration : 0);
  const durPart = shownDur > 0 ? ` / ${formatRecTime(shownDur)}` : '';
  const liveFps = rec.mode === 'fixed'
    ? `${rec.fps} fps fijos`
    : `${(rec.elapsed > 0.25 ? (rec.encodedFrames || rec.frames) / rec.elapsed : rec.fps).toFixed(0)} fps`;
  if (dom.recIndicator) {
    dom.recIndicator.hidden = false;
    dom.recIndicatorText.textContent = recorder.stopping
      ? 'Finalizando video...'
      : `REC ${timeStr}${durPart} · ${rec.frames} f · ${liveFps}`;
  }

  const btnLabel = recorder.stopping ? 'Guardando video...' : `Detener (${timeStr})`;
  if (dom.btnCamVideo) {
    dom.btnCamVideo.classList.add('is-recording');
    dom.btnCamVideo.disabled = recorder.stopping;
    dom.btnCamVideo.textContent = btnLabel;
  }
  if (dom.btnVfVideo) {
    dom.btnVfVideo.classList.add('is-recording');
    dom.btnVfVideo.disabled = recorder.stopping;
    dom.btnVfVideo.textContent = btnLabel;
  }
}

function resumeSchedulerAfterFixed() {
  if (clock && typeof clock.getDelta === 'function') {
    clock.getDelta();
  }
  if (viewport.scheduler && !viewport.scheduler.running) {
    viewport.scheduler.start();
  }
}

export async function stopCameraVideo({ cancel = false } = {}) {
  const rec = recorder.instance;
  if (!rec) return;
  const wasFixed = recorder.mode === 'fixed';
  if (cancel) {
    rec.cancel();
    timeline.playing = false;
    stopAllAudioMediaPlayback();
    recorder.instance = null;
    recorder.camera = null;
    recorder.duration = 0;
    recorder.autoAnimStop = false;
    recorder.targetAnimDuration = 0;
    recorder.recordElapsed = 0;
    recorder.stopping = false;
    recorder.starting = false;
    recorder.mode = dom.sceneCamVideoMode?.value === 'realtime' ? 'realtime' : 'fixed';
    if (wasFixed) resumeSchedulerAfterFixed();
    updateVideoRecordingUI();
    return;
  }
  if (recorder.stopping) return;

  const cam = recorder.camera;
  recorder.stopping = true;
  timeline.playing = false;
  stopAllAudioMediaPlayback();
  updateVideoRecordingUI();

  try {
    const res = await rec.stop();
    if (res && res.blob && res.blob.size > 0) {
      const safeName = (cam?.name || 'video_made3d').replace(/[^\w\-]+/g, '_');
      const filename = `${safeName}_${res.width}x${res.height}.${res.extension}`;
      const count = res.encodedFrames || res.frames;
      const realFps = res.duration > 0 ? (count / res.duration).toFixed(1) : res.fps;
      const engTag = res.encoder === 'webcodecs' ? 'WebCodecs' : 'MediaRecorder';
      const fmtTag = (res.extension || '').toUpperCase();
      const audTag = res.audioIncluded ? ' · Audio' : '';
      const mbStr = (res.blob.size / (1024 * 1024)).toFixed(2);
      await openRenderPreview({
        kind: 'video',
        blob: res.blob,
        filename,
        title: `Video · ${cam?.name || 'Cámara'}`,
        metaText: `${res.width}×${res.height} · ${res.duration.toFixed(1)}s · ${count} f · ${realFps} fps · ${engTag}${fmtTag ? ' ' + fmtTag : ''}${audTag} · ${mbStr} MB`,
      });
      setStatus(`Video listo para previsualizar y descargar (${filename})`);
    } else {
      setStatus('No se recibieron cuadros de video.', true);
    }
  } catch (err) {
    setStatus(`Error al finalizar video: ${err.message}`, true);
  } finally {
    recorder.instance = null;
    recorder.camera = null;
    recorder.duration = 0;
    recorder.autoAnimStop = false;
    recorder.targetAnimDuration = 0;
    recorder.recordElapsed = 0;
    recorder.stopping = false;
    recorder.starting = false;
    recorder.mode = dom.sceneCamVideoMode?.value === 'realtime' ? 'realtime' : 'fixed';
    const previewOpen = Boolean(dom.renderPreviewModal && !dom.renderPreviewModal.hidden);
    if (wasFixed) {
      if (previewOpen) {
        _previewState.pausedScheduler = true;
      } else {
        resumeSchedulerAfterFixed();
      }
    }
    updateVideoRecordingUI();
  }
}

async function runFixedVideoLoop(rec, duration) {
  const sched = viewport.scheduler;
  if (sched && sched.running) sched.stop();
  stopAllAudioMediaPlayback();
  const hasAnimPlayback = recorder.autoAnimStop || getMaxSceneAnimationDuration() > 0;

  try {
    const res = await rec.runFixedLoop({
      duration,
      startTime: clock ? clock.elapsedTime : 0,
      autoStop: false,
      isCancelled: () => recorder.instance !== rec || recorder.stopping,
      onStep: (fixedDt, simElapsed) => {
        rec.includeGrid = Boolean(getCameraMeta(recorder.camera).includeGrid);
        recorder.recordElapsed += fixedDt;
        if (hasAnimPlayback) {
          stepCameraTimelinePlayback(fixedDt);
        }
        let vpCam = cameraView.activeSceneCam ? cameraView.viewCam : viewport.camera;
        if (sched) {
          if (clock) clock.simElapsed = simElapsed;
          const ctx = sched.step(fixedDt, simElapsed, {
            skipVideoRecorder: true,
            skipRender: true,
            skipAnimationMixer: hasAnimPlayback,
          });
          if (ctx && ctx.activeViewportCam) vpCam = ctx.activeViewportCam;
        }
        return vpCam;
      },
      onFrame: () => {
        updateVideoRecordingUI();
        if (dom.statFps && viewport.renderer?.info) {
          dom.statFps.textContent = `${rec.fps} FPS (fijo)`;
        }
      },
    });
    if (res?.completed && recorder.instance === rec && !recorder.stopping) {
      await stopCameraVideo();
    }
  } catch (err) {
    if (recorder.instance === rec) {
      await stopCameraVideo({ cancel: true });
    }
    setStatus(`Error al grabar video: ${err?.message || err}`, true);
  }
}

export async function startCameraVideo(cam) {
  if (!cam || !cam.isCamera || !viewport.renderer) return;
  if (recorder.instance) {
    await stopCameraVideo();
    return;
  }
  if (recorder.starting) return;

  const prefs = readStudioPreferences();
  const { w, h } = getCameraResolution(cam, { allowTiled: false });
  const fps = Math.max(12, Math.min(60, Number(dom.sceneCamFps?.value ?? prefs.cameraVideoFps ?? 30)));
  const duration = Math.max(0, Number(dom.sceneCamDuration?.value ?? prefs.cameraVideoDuration ?? 0));
  const format = dom.sceneCamVideoFormat?.value || prefs.cameraVideoFormat || 'auto';
  const rawMode = dom.sceneCamVideoMode?.value || prefs.cameraVideoMode;
  const requestedMode = rawMode === 'realtime' ? 'realtime' : 'fixed';
  const includeGrid = Boolean(getCameraMeta(cam).includeGrid);
  const maxAnimDur = getMaxSceneAnimationDuration();
  const sceneHasAudio = hasAudibleSceneAudio(sceneStore.userObjects, timeline);

  recorder.starting = true;
  try {
    const rec = await viewport.renderer.createVideoRecorderAsync(viewport.scene, cam, w, h, {
      fps,
      format,
      mode: requestedMode,
      includeGrid,
      neutralLighting: false,
      detailMapsEnabled: true,
      onBeforeCapture: captureSceneLightingOverrides,
      viewportCamera: cameraView.activeSceneCam ? cameraView.viewCam : viewport.camera,
      hasAudio: sceneHasAudio,
      createAudioBuffer: sceneHasAudio
        ? (finalDur) =>
            renderSceneAudioMixBuffer(sceneStore.userObjects, {
              duration: finalDur,
              speed: timeline.speed || 1,
              timeline,
              startTimelineTime: 0,
            })
        : null,
      encodeAudioBuffer: sceneHasAudio ? encodeAudioBufferToWebCodecs : null,
    });
    await rec.prepare();
    if (rec.mode === 'fixed' && !rec._useWebCodecs) {
      rec.mode = 'realtime';
    }
    if (sceneHasAudio && !rec._useWebCodecs) {
      const rtBundle = createRealtimeAudioStreamBundle(sceneStore.userObjects, {
        getTimelineTime: () => timeline.currentTime,
        getSpeed: () => timeline.speed || 1,
        getIsPlaying: () => true,
      });
      if (rtBundle) {
        rec.realtimeAudioTrack = rtBundle.audioTrack;
        rec.onRealtimeAudioCleanup = () => rtBundle.stop();
      }
    }
    if (maxAnimDur > 0) {
      beginCameraTimelinePlayback();
      if (rec.mode === 'realtime') {
        timeline.playing = true;
      }
    }
    rec.start();
    recorder.instance = rec;
    recorder.camera = cam;
    recorder.duration = duration;
    recorder.autoAnimStop = duration === 0 && maxAnimDur > 0;
    recorder.targetAnimDuration = recorder.autoAnimStop ? maxAnimDur : duration;
    recorder.recordElapsed = 0;
    recorder.stopping = false;
    recorder.mode = rec.mode;
    recorder.starting = false;
    updateVideoRecordingUI();
    const durTxt = duration > 0 ? `${duration}s` : (recorder.autoAnimStop ? `auto ${maxAnimDur.toFixed(1)}s` : 'manual');
    const engTxt = rec.encoderType === 'webcodecs' ? 'WebCodecs' : 'MediaRecorder';
    const modeTxt = rec.mode === 'fixed' ? 'fluido FPS fijos' : 'tiempo real';
    const audTxt = sceneHasAudio ? ' · con audio' : '';
    setStatus(
      `Grabando video de "${cam.name || 'Cámara'}" (${rec.width}×${rec.height} @ ${fps} fps · .${rec.extension} · ${engTxt} · ${modeTxt} · ${durTxt}${audTxt})...`
    );
    if (rec.mode === 'fixed') {
      runFixedVideoLoop(rec, recorder.autoAnimStop ? recorder.targetAnimDuration : duration);
    }
  } catch (err) {
    recorder.starting = false;
    resumeSchedulerAfterFixed();
    setStatus(`Error al iniciar video: ${err.message}`, true);
  }
}
