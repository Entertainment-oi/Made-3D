import {
  HistoryManager,
  DEG2RAD,
  RAD2DEG,
  loadVideoRecorder,
} from '../../../made3d.module.js';
import { dom, setStatus } from '../../dom.js';
import {
  viewport,
  sceneStore,
  lighting,
  cameraView,
  recorder,
  setCameraMeta,
  getCameraMeta,
  snapshotLocal,
} from '../../store.js';
import { history } from '../../history.js';
import { syncShadowResolutionUI } from '../../viewport.js';
import {
  getCameraResolution,
  updateViewfinderOverlay,
  updateSceneCameraProps,
  setCamViewLocked,
  enterCameraView,
  exitCameraView,
  renderCameraSnapshot,
  startCameraVideo,
  stopCameraVideo,
} from '../../cameraView.js';
import {
  playAnimationClip,
  setNeutralLightingMode,
  isLightEnabled,
  setLightVisibility,
  isStageSunActive,
  setGlobalShadowsEnabled,
  hasAnyActiveShadowCaster,
  assignExclusiveShadowCaster,
} from '../../sceneActions.js';
import { recordAutoKeyframeIfNeeded, bindAutoKeyframeControl } from '../../animationController.js';
import { closeAllPopovers } from '../popovers.js';
import { renderObjectList } from '../outliner.js';
import { syncGizmoXyzPanel } from '../gizmoPanel.js';
import { syncRangeVisual } from '../rangeControls.js';
import { syncViewportContextMenu } from '../viewportMenu.js';

let _videoFormatsPopulated = false;

export function ensureVideoFormatsPopulated() {
  if (_videoFormatsPopulated || !dom.sceneCamVideoFormat) return;
  _videoFormatsPopulated = true;
  loadVideoRecorder()
    .then(({ getSupportedVideoFormats }) => {
      if (!dom.sceneCamVideoFormat) return;
      const prev = dom.sceneCamVideoFormat.value || 'auto';
      const vfSupport = getSupportedVideoFormats();
      const hasMp4 = vfSupport.webcodecs || vfSupport.formats.some((m) => m.includes('mp4'));
      const hasWebm = vfSupport.webcodecs || vfSupport.formats.some((m) => m.includes('webm'));
      dom.sceneCamVideoFormat.innerHTML = '';
      const opts = [
        { value: 'auto', label: 'Automático (MP4/WebM)', disabled: !vfSupport.supported },
        { value: 'mp4', label: hasMp4 ? 'MP4 (H.264)' : 'MP4 (no soportado)', disabled: !hasMp4 },
        { value: 'webm', label: hasWebm ? 'WebM (VP8/VP9)' : 'WebM (no soportado)', disabled: !hasWebm },
      ];
      opts.forEach((item) => {
        const opt = document.createElement('option');
        opt.value = item.value;
        opt.textContent = item.label;
        opt.disabled = item.disabled;
        if (item.value === prev && !item.disabled) opt.selected = true;
        dom.sceneCamVideoFormat.appendChild(opt);
      });
    })
    .catch(() => {
      _videoFormatsPopulated = false;
    });
}

export function syncLightInspectorControls(light, { respectFocus = false } = {}) {
  if (!light || !dom.lightObjGroup) return;
  if (dom.selLightEnabled && (!respectFocus || document.activeElement !== dom.selLightEnabled)) {
    dom.selLightEnabled.checked = isLightEnabled(light);
  }
  if (dom.selLightColor && light.color && (!respectFocus || document.activeElement !== dom.selLightColor)) {
    dom.selLightColor.value = light.color.getStyle();
  }
  if (dom.selLightIntensity) {
    if (!respectFocus || document.activeElement !== dom.selLightIntensity) {
      dom.selLightIntensity.value = String(light.intensity ?? 1);
      syncRangeVisual(dom.selLightIntensity);
    }
    if (dom.selLightIntensityVal) dom.selLightIntensityVal.textContent = (light.intensity ?? 1).toFixed(1);
  }
  const isPoint = Boolean(light.isPointLight);
  const isSpot = Boolean(light.isSpotLight);
  const isDir = Boolean(light.isDirectionalLight);
  if (dom.selLightPointFields) dom.selLightPointFields.hidden = !(isPoint || isSpot);
  if (dom.selLightSpotFields) dom.selLightSpotFields.hidden = !isSpot;
  if (dom.selLightDirFields) dom.selLightDirFields.hidden = !(isDir || isSpot || isPoint);
  if (isPoint || isSpot) {
    const dist = light.distance ?? 0;
    const decay = light.decay ?? 2;
    if (dom.selLightDistance) {
      if (!respectFocus || document.activeElement !== dom.selLightDistance) {
        dom.selLightDistance.value = String(dist);
        syncRangeVisual(dom.selLightDistance);
      }
    }
    if (dom.selLightDistanceVal) dom.selLightDistanceVal.textContent = dist > 0 ? dist.toFixed(1) : '∞ (3.5)';
    if (dom.selLightDecay) {
      if (!respectFocus || document.activeElement !== dom.selLightDecay) {
        dom.selLightDecay.value = String(decay);
        syncRangeVisual(dom.selLightDecay);
      }
    }
    if (dom.selLightDecayVal) dom.selLightDecayVal.textContent = decay.toFixed(1);
  }
  if (isSpot) {
    const deg = Math.round((light.angle ?? Math.PI / 6) * RAD2DEG);
    const pen = light.penumbra ?? 0.3;
    if (dom.selLightAngle) {
      if (!respectFocus || document.activeElement !== dom.selLightAngle) {
        dom.selLightAngle.value = String(deg);
        syncRangeVisual(dom.selLightAngle);
      }
    }
    if (dom.selLightAngleVal) dom.selLightAngleVal.textContent = `${deg}°`;
    if (dom.selLightPenumbra) {
      if (!respectFocus || document.activeElement !== dom.selLightPenumbra) {
        dom.selLightPenumbra.value = String(pen);
        syncRangeVisual(dom.selLightPenumbra);
      }
    }
    if (dom.selLightPenumbraVal) dom.selLightPenumbraVal.textContent = pen.toFixed(2);
  }
  if (isDir || isSpot || isPoint) {
    const casts = Boolean(lighting.shadowsEnabled && light.castShadow);
    if (dom.selLightShadows && (!respectFocus || document.activeElement !== dom.selLightShadows)) {
      dom.selLightShadows.checked = casts;
    }
    const soft = light.shadow?.radius ?? 1.25;
    if (dom.selLightShadowSoft) {
      if (!respectFocus || document.activeElement !== dom.selLightShadowSoft) {
        dom.selLightShadowSoft.value = String(soft);
        syncRangeVisual(dom.selLightShadowSoft);
      }
      dom.selLightShadowSoft.disabled = !casts;
    }
    if (dom.selLightShadowSoftVal) dom.selLightShadowSoftVal.textContent = soft.toFixed(2);
  }
}

export function syncCameraInspectorControls(o) {
  ensureVideoFormatsPopulated();
  const isActiveCam = cameraView.activeSceneCam === o;
  dom.btnCamEnter.textContent = isActiveCam ? 'Salir vista cámara' : 'Entrar a cámara';
  dom.btnCamEnter.classList.toggle('is-active', isActiveCam);
  if (dom.btnCamAlign) dom.btnCamAlign.disabled = isActiveCam;
  const fov = Math.round(o.fov || 50);
  dom.sceneCamFov.value = fov;
  syncRangeVisual(dom.sceneCamFov);
  dom.sceneCamFovVal.textContent = `${fov}°`;

  const { w, h } = getCameraResolution(o);
  dom.sceneCamWidth.value = w;
  dom.sceneCamHeight.value = h;
  const presetKey = `${w}x${h}`;
  const hasPreset = [...dom.sceneCamPreset.options].some((opt) => opt.value === presetKey);
  dom.sceneCamPreset.value = hasPreset ? presetKey : 'custom';

  const meta = getCameraMeta(o);
  dom.sceneCamThirds.checked = meta.showThirds !== false;
  dom.sceneCamIncludeGrid.checked = Boolean(meta.includeGrid);
  dom.sceneCamLock.checked = cameraView.camViewLocked;
}

export function bindLightAndCameraControls() {
  if (dom.sceneCamVideoFormat) {
    dom.sceneCamVideoFormat.addEventListener('pointerdown', ensureVideoFormatsPopulated);
    dom.sceneCamVideoFormat.addEventListener('focus', ensureVideoFormatsPopulated);
  }

  const getSelected = () => sceneStore.selected;
  dom.selLightEnabled?.addEventListener('change', (e) => {
    const l = sceneStore.selected;
    if (!l || !l.isLight) return;
    const wasEnabled = isLightEnabled(l);
    const next = Boolean(e.target.checked);
    setLightVisibility(l, next);
    if (next && !wasEnabled && lighting.shadowsEnabled && !hasAnyActiveShadowCaster()) {
      assignExclusiveShadowCaster(l);
    }
    const casts = Boolean(lighting.shadowsEnabled && l.castShadow);
    if (dom.objVisible) dom.objVisible.checked = isLightEnabled(l);
    if (dom.dirEnabled) dom.dirEnabled.checked = !lighting.neutralMode && isStageSunActive();
    if (dom.selLightShadows) dom.selLightShadows.checked = casts;
    if (dom.selLightShadowSoft) dom.selLightShadowSoft.disabled = !casts;
    if (dom.dirShadows) dom.dirShadows.checked = Boolean(lighting.shadowsEnabled && lighting.dirLight?.castShadow);
    if (dom.pointShadows) dom.pointShadows.checked = Boolean(lighting.shadowsEnabled && lighting.pointLight?.castShadow);
    syncShadowResolutionUI();
    syncViewportContextMenu();
    renderObjectList();
    recordAutoKeyframeIfNeeded([l], { properties: ['visible'] });
  });

  dom.selLightColor?.addEventListener('input', (e) => {
    const l = sceneStore.selected;
    if (!l || !l.isLight || !l.color) return;
    l.color.set(e.target.value);
    if (l === lighting.dirLight && dom.dirColor) dom.dirColor.value = e.target.value;
    if (l === lighting.pointLight && dom.pointColor) dom.pointColor.value = e.target.value;
  });
  bindAutoKeyframeControl(dom.selLightColor, getSelected, 'color');

  dom.selLightIntensity?.addEventListener('input', (e) => {
    const l = sceneStore.selected;
    if (!l || !l.isLight) return;
    const wasActive = !lighting.neutralMode && isLightEnabled(l) && Number(l.intensity || 0) > 0;
    const v = Number(e.target.value);
    l.intensity = v;
    if (v > 0) {
      if (lighting.neutralMode) setNeutralLightingMode(false, { silent: true });
      setLightVisibility(l, true);
      if (!wasActive && lighting.shadowsEnabled && !hasAnyActiveShadowCaster()) {
        assignExclusiveShadowCaster(l);
      }
      if (dom.objVisible) dom.objVisible.checked = true;
      if (dom.selLightEnabled) dom.selLightEnabled.checked = true;
      if (dom.dirEnabled) dom.dirEnabled.checked = !lighting.neutralMode && isStageSunActive();
      syncViewportContextMenu();
      renderObjectList();
    } else {
      syncViewportContextMenu();
    }
    const casts = Boolean(lighting.shadowsEnabled && l.castShadow);
    if (dom.selLightShadows) dom.selLightShadows.checked = casts;
    if (dom.selLightShadowSoft) dom.selLightShadowSoft.disabled = !casts;
    if (dom.dirShadows) dom.dirShadows.checked = Boolean(lighting.shadowsEnabled && lighting.dirLight?.castShadow);
    if (dom.pointShadows) dom.pointShadows.checked = Boolean(lighting.shadowsEnabled && lighting.pointLight?.castShadow);
    syncShadowResolutionUI();
    if (dom.selLightIntensityVal) dom.selLightIntensityVal.textContent = v.toFixed(1);
    if (l === lighting.dirLight && dom.dirIntensity) {
      dom.dirIntensity.value = String(v);
      syncRangeVisual(dom.dirIntensity);
      if (dom.dirIntensityVal) dom.dirIntensityVal.textContent = v.toFixed(1);
    }
    if (l === lighting.pointLight && dom.pointIntensity) {
      dom.pointIntensity.value = String(v);
      syncRangeVisual(dom.pointIntensity);
      if (dom.pointIntensityVal) dom.pointIntensityVal.textContent = v.toFixed(1);
    }
  });
  bindAutoKeyframeControl(dom.selLightIntensity, getSelected, 'intensity');

  dom.selLightDistance?.addEventListener('input', (e) => {
    const l = sceneStore.selected;
    if (!l || (!l.isPointLight && !l.isSpotLight)) return;
    const v = Number(e.target.value);
    l.distance = v;
    if (dom.selLightDistanceVal) dom.selLightDistanceVal.textContent = v > 0 ? v.toFixed(1) : '∞ (3.5)';
  });
  bindAutoKeyframeControl(dom.selLightDistance, getSelected, 'distance');

  dom.selLightDecay?.addEventListener('input', (e) => {
    const l = sceneStore.selected;
    if (!l || (!l.isPointLight && !l.isSpotLight)) return;
    const v = Number(e.target.value);
    l.decay = v;
    if (dom.selLightDecayVal) dom.selLightDecayVal.textContent = v.toFixed(1);
  });
  bindAutoKeyframeControl(dom.selLightDecay, getSelected, 'decay');

  dom.selLightAngle?.addEventListener('input', (e) => {
    const l = sceneStore.selected;
    if (!l || !l.isSpotLight) return;
    const deg = Number(e.target.value);
    l.angle = deg * DEG2RAD;
    if (dom.selLightAngleVal) dom.selLightAngleVal.textContent = `${Math.round(deg)}°`;
  });
  bindAutoKeyframeControl(dom.selLightAngle, getSelected, 'angle');

  dom.selLightPenumbra?.addEventListener('input', (e) => {
    const l = sceneStore.selected;
    if (!l || !l.isSpotLight) return;
    const v = Number(e.target.value);
    l.penumbra = v;
    if (dom.selLightPenumbraVal) dom.selLightPenumbraVal.textContent = v.toFixed(2);
  });
  bindAutoKeyframeControl(dom.selLightPenumbra, getSelected, 'penumbra');

  dom.selLightShadows?.addEventListener('change', (e) => {
    const l = sceneStore.selected;
    if (!l || !(l.isDirectionalLight || l.isSpotLight || l.isPointLight)) return;
    const on = Boolean(e.target.checked);
    if (on) {
      assignExclusiveShadowCaster(l);
      setGlobalShadowsEnabled(true);
    } else {
      l.castShadow = false;
    }
    const casts = Boolean(lighting.shadowsEnabled && l.castShadow);
    if (dom.selLightShadowSoft) dom.selLightShadowSoft.disabled = !casts;
    if (dom.dirEnabled) dom.dirEnabled.checked = !lighting.neutralMode && isStageSunActive();
    if (dom.dirShadows) {
      dom.dirShadows.checked = Boolean(lighting.shadowsEnabled && lighting.dirLight?.castShadow);
      syncShadowResolutionUI();
    }
    if (dom.pointShadows) {
      dom.pointShadows.checked = Boolean(lighting.shadowsEnabled && lighting.pointLight?.castShadow);
    }
    syncViewportContextMenu();
    recordAutoKeyframeIfNeeded([l], { properties: ['castShadow'] });
  });
  dom.selLightShadowSoft?.addEventListener('input', (e) => {
    const l = sceneStore.selected;
    if (!l || !(l.isDirectionalLight || l.isSpotLight || l.isPointLight) || !l.shadow) return;
    const v = Number(e.target.value);
    l.shadow.radius = v;
    if (dom.selLightShadowSoftVal) dom.selLightShadowSoftVal.textContent = v.toFixed(2);
    if (l === lighting.dirLight && dom.dirShadowSoft) {
      dom.dirShadowSoft.value = String(v);
      syncRangeVisual(dom.dirShadowSoft);
      if (dom.dirShadowSoftVal) dom.dirShadowSoftVal.textContent = v.toFixed(2);
    }
  });
  bindAutoKeyframeControl(dom.selLightShadowSoft, getSelected, 'shadow.radius');

  // Animaciones importadas legado
  dom.animSelect?.addEventListener('change', (e) => playAnimationClip(Number(e.target.value)));
  dom.btnAnimPlay?.addEventListener('click', () => {
    if (!sceneStore.activeAction) return;
    sceneStore.animPlaying = !sceneStore.animPlaying;
    if (sceneStore.animPlaying) sceneStore.activeAction.play();
    else sceneStore.activeAction.pause();
    dom.btnAnimPlay.textContent = sceneStore.animPlaying ? 'Pausar' : 'Reproducir';
  });
  dom.btnAnimReset?.addEventListener('click', () => {
    if (!sceneStore.activeAction) return;
    sceneStore.activeAction.reset();
    sceneStore.activeAction.play();
    sceneStore.animPlaying = true;
    dom.btnAnimPlay.textContent = 'Pausar';
  });

  // Cámara & Viewfinder
  dom.btnCamEnter?.addEventListener('click', () => {
    if (!sceneStore.selected || !sceneStore.selected.isCamera) return;
    closeAllPopovers();
    if (cameraView.activeSceneCam === sceneStore.selected) exitCameraView();
    else enterCameraView(sceneStore.selected);
  });

  dom.btnCamAlign?.addEventListener('click', () => {
    const cam = sceneStore.selected;
    if (!cam || !cam.isCamera || cameraView.activeSceneCam === cam) return;
    const beforeState = snapshotLocal(cam);
    const refCam = cameraView.activeSceneCam || viewport.camera;
    cam.copyWorldTransformFrom(refCam);
    const afterState = snapshotLocal(cam);
    if (HistoryManager.hasTransformChanged(beforeState, afterState, { includePivot: false })) {
      history.runGrouped('Alinear cámara', () => {
        history.push({ type: 'transform', os: [cam], before: [beforeState], after: [afterState] });
        recordAutoKeyframeIfNeeded([cam], { beforeList: [beforeState], afterList: [afterState] });
      });
    }
    syncGizmoXyzPanel();
    setStatus(`"${cam.name || 'Cámara'}" alineada con la vista actual.`);
  });

  dom.sceneCamFov?.addEventListener('input', (e) => {
    const cam = sceneStore.selected;
    if (!cam || !cam.isCamera) return;
    const fov = Number(e.target.value);
    cam.fov = fov;
    dom.sceneCamFovVal.textContent = `${fov}°`;
    updateSceneCameraProps(cam);
  });
  bindAutoKeyframeControl(dom.sceneCamFov, getSelected, 'fov');

  dom.sceneCamPreset?.addEventListener('change', (e) => {
    const cam = sceneStore.selected;
    if (!cam || !cam.isCamera || e.target.value === 'custom') return;
    const [rw, rh] = e.target.value.split('x').map((n) => parseInt(n, 10));
    if (!rw || !rh) return;
    const clamped = getCameraResolution({ renderWidth: rw, renderHeight: rh });
    cam.renderWidth = clamped.w;
    cam.renderHeight = clamped.h;
    cam.aspect = clamped.w / clamped.h;
    dom.sceneCamWidth.value = clamped.w;
    dom.sceneCamHeight.value = clamped.h;
    updateSceneCameraProps(cam);
  });

  const applyCustomCameraRes = () => {
    const cam = sceneStore.selected;
    if (!cam || !cam.isCamera) return;
    const rawW = Math.max(64, Math.min(7680, Math.round(parseFloat(dom.sceneCamWidth.value) || 1920)));
    const rawH = Math.max(64, Math.min(7680, Math.round(parseFloat(dom.sceneCamHeight.value) || 1080)));
    const clamped = getCameraResolution({ renderWidth: rawW, renderHeight: rawH });
    cam.renderWidth = clamped.w;
    cam.renderHeight = clamped.h;
    cam.aspect = clamped.w / clamped.h;
    const key = `${clamped.w}x${clamped.h}`;
    dom.sceneCamPreset.value = [...dom.sceneCamPreset.options].some((opt) => opt.value === key) ? key : 'custom';
    updateSceneCameraProps(cam);
  };
  dom.sceneCamWidth?.addEventListener('input', applyCustomCameraRes);
  dom.sceneCamHeight?.addEventListener('input', applyCustomCameraRes);
  dom.sceneCamThirds?.addEventListener('change', (e) => {
    const cam = sceneStore.selected;
    if (!cam || !cam.isCamera) return;
    setCameraMeta(cam, { showThirds: e.target.checked });
    if (cameraView.activeSceneCam === cam) updateViewfinderOverlay();
  });
  dom.sceneCamIncludeGrid?.addEventListener('change', (e) => {
    const cam = sceneStore.selected;
    if (cam && cam.isCamera) setCameraMeta(cam, { includeGrid: e.target.checked });
  });
  dom.sceneCamLock?.addEventListener('change', (e) => setCamViewLocked(e.target.checked));
  dom.btnVfLock?.addEventListener('click', () => setCamViewLocked(!cameraView.camViewLocked));
  dom.btnCamRender?.addEventListener('click', () => {
    const cam = sceneStore.selected?.isCamera ? sceneStore.selected : cameraView.activeSceneCam;
    if (cam) renderCameraSnapshot(cam);
  });
  dom.btnVfRender?.addEventListener('click', () => {
    const cam = cameraView.activeSceneCam || (sceneStore.selected?.isCamera ? sceneStore.selected : null);
    if (cam) renderCameraSnapshot(cam);
  });
  dom.btnCamVideo?.addEventListener('click', () => {
    if (recorder.instance) { stopCameraVideo(); return; }
    const cam = sceneStore.selected?.isCamera ? sceneStore.selected : cameraView.activeSceneCam;
    if (cam) startCameraVideo(cam);
  });
  dom.btnVfVideo?.addEventListener('click', () => {
    if (recorder.instance) { stopCameraVideo(); return; }
    const cam = cameraView.activeSceneCam || (sceneStore.selected?.isCamera ? sceneStore.selected : null);
    if (cam) startCameraVideo(cam);
  });
  dom.btnVfExit?.addEventListener('click', () => exitCameraView());
}
