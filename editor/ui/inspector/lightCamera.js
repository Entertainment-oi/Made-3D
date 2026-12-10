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
import { readStudioPreferences, updateStudioPreferences } from '../studioPreferences.js';

let _videoFormatsPopulated = false;

export function syncCameraRenderPreferencesUI(prefs = readStudioPreferences()) {
  if (dom.sceneCamFormat) {
    dom.sceneCamFormat.value = prefs.cameraImageFormat;
  }
  if (dom.sceneCamFps) {
    dom.sceneCamFps.value = String(prefs.cameraVideoFps);
  }
  if (dom.sceneCamDuration) {
    dom.sceneCamDuration.value = String(prefs.cameraVideoDuration);
  }
  if (dom.sceneCamVideoMode) {
    dom.sceneCamVideoMode.value = prefs.cameraVideoMode;
  }
  if (dom.sceneCamVideoFormat) {
    if (dom.sceneCamVideoFormat.dataset) {
      dom.sceneCamVideoFormat.dataset.preferredValue = prefs.cameraVideoFormat;
    }
    const hasOpt = [...(dom.sceneCamVideoFormat.options || [])].some(
      (opt) => opt.value === prefs.cameraVideoFormat && !opt.disabled
    );
    if (hasOpt) {
      dom.sceneCamVideoFormat.value = prefs.cameraVideoFormat;
    }
  }
}

export function ensureVideoFormatsPopulated() {
  if (_videoFormatsPopulated || !dom.sceneCamVideoFormat) return;
  _videoFormatsPopulated = true;
  loadVideoRecorder()
    .then(({ getSupportedVideoFormats }) => {
      if (!dom.sceneCamVideoFormat) return;
      const savedPref = readStudioPreferences().cameraVideoFormat;
      const datasetPref = dom.sceneCamVideoFormat.dataset?.preferredValue;
      const prev =
        datasetPref ||
        (dom.sceneCamVideoFormat.value && dom.sceneCamVideoFormat.value !== 'auto'
          ? dom.sceneCamVideoFormat.value
          : savedPref) ||
        'auto';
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
  if (dom.btnCamEnter) {
    dom.btnCamEnter.textContent = isActiveCam ? 'Salir vista cámara' : 'Entrar a cámara';
    dom.btnCamEnter.classList.toggle('is-active', isActiveCam);
  }
  if (dom.btnCamAlign) dom.btnCamAlign.disabled = isActiveCam;
  const fov = Math.round(o.fov || 50);
  if (dom.sceneCamFov) {
    dom.sceneCamFov.value = fov;
    syncRangeVisual(dom.sceneCamFov);
  }
  if (dom.sceneCamFovVal) dom.sceneCamFovVal.textContent = `${fov}°`;

  const { w, h } = getCameraResolution(o);
  if (dom.sceneCamWidth) dom.sceneCamWidth.value = w;
  if (dom.sceneCamHeight) dom.sceneCamHeight.value = h;
  if (dom.sceneCamPreset) {
    const presetKey = `${w}x${h}`;
    const hasPreset = [...(dom.sceneCamPreset.options || [])].some((opt) => opt.value === presetKey);
    dom.sceneCamPreset.value = hasPreset ? presetKey : 'custom';
  }

  const meta = getCameraMeta(o);
  if (dom.sceneCamThirds) dom.sceneCamThirds.checked = meta.showThirds !== false;
  if (dom.sceneCamIncludeGrid) dom.sceneCamIncludeGrid.checked = Boolean(meta.includeGrid);
  if (dom.sceneCamLock) dom.sceneCamLock.checked = cameraView.camViewLocked;
  syncCameraRenderPreferencesUI();
}

export function bindLightAndCameraControls() {
  syncCameraRenderPreferencesUI();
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
    history._hooks.onProjectDirty?.();
  });

  dom.selLightColor?.addEventListener('input', (e) => {
    const l = sceneStore.selected;
    if (!l || !l.isLight || !l.color) return;
    l.color.set(e.target.value);
    if (l === lighting.dirLight && dom.dirColor) dom.dirColor.value = e.target.value;
    if (l === lighting.pointLight && dom.pointColor) dom.pointColor.value = e.target.value;
    history._hooks.onProjectDirty?.();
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
    history._hooks.onProjectDirty?.();
  });
  bindAutoKeyframeControl(dom.selLightIntensity, getSelected, 'intensity');

  dom.selLightDistance?.addEventListener('input', (e) => {
    const l = sceneStore.selected;
    if (!l || (!l.isPointLight && !l.isSpotLight)) return;
    const v = Number(e.target.value);
    l.distance = v;
    if (dom.selLightDistanceVal) dom.selLightDistanceVal.textContent = v > 0 ? v.toFixed(1) : '∞ (3.5)';
    history._hooks.onProjectDirty?.();
  });
  bindAutoKeyframeControl(dom.selLightDistance, getSelected, 'distance');

  dom.selLightDecay?.addEventListener('input', (e) => {
    const l = sceneStore.selected;
    if (!l || (!l.isPointLight && !l.isSpotLight)) return;
    const v = Number(e.target.value);
    l.decay = v;
    if (dom.selLightDecayVal) dom.selLightDecayVal.textContent = v.toFixed(1);
    history._hooks.onProjectDirty?.();
  });
  bindAutoKeyframeControl(dom.selLightDecay, getSelected, 'decay');

  dom.selLightAngle?.addEventListener('input', (e) => {
    const l = sceneStore.selected;
    if (!l || !l.isSpotLight) return;
    const deg = Number(e.target.value);
    l.angle = deg * DEG2RAD;
    if (dom.selLightAngleVal) dom.selLightAngleVal.textContent = `${Math.round(deg)}°`;
    history._hooks.onProjectDirty?.();
  });
  bindAutoKeyframeControl(dom.selLightAngle, getSelected, 'angle');

  dom.selLightPenumbra?.addEventListener('input', (e) => {
    const l = sceneStore.selected;
    if (!l || !l.isSpotLight) return;
    const v = Number(e.target.value);
    l.penumbra = v;
    if (dom.selLightPenumbraVal) dom.selLightPenumbraVal.textContent = v.toFixed(2);
    history._hooks.onProjectDirty?.();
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
    history._hooks.onProjectDirty?.();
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
    history._hooks.onProjectDirty?.();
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
    history._hooks.onProjectDirty?.();
  });
  bindAutoKeyframeControl(dom.sceneCamFov, getSelected, 'fov');

  dom.sceneCamPreset?.addEventListener('change', (e) => {
    if (e.target.value === 'custom') return;
    const [rw, rh] = e.target.value.split('x').map((n) => parseInt(n, 10));
    if (!rw || !rh) return;
    const clamped = getCameraResolution({ renderWidth: rw, renderHeight: rh });
    dom.sceneCamWidth.value = clamped.w;
    dom.sceneCamHeight.value = clamped.h;
    updateStudioPreferences({ cameraWidth: clamped.w, cameraHeight: clamped.h });
    const cam = sceneStore.selected;
    if (cam && cam.isCamera) {
      cam.renderWidth = clamped.w;
      cam.renderHeight = clamped.h;
      cam.aspect = clamped.w / clamped.h;
      updateSceneCameraProps(cam);
      history._hooks.onProjectDirty?.();
    }
  });

  const applyCustomCameraRes = ({ commit = false } = {}) => {
    const parsedW = parseFloat(dom.sceneCamWidth?.value);
    const parsedH = parseFloat(dom.sceneCamHeight?.value);
    const fallback = readStudioPreferences();
    const rawW = Number.isFinite(parsedW) && parsedW > 0
      ? Math.max(64, Math.min(7680, Math.round(parsedW)))
      : fallback.cameraWidth;
    const rawH = Number.isFinite(parsedH) && parsedH > 0
      ? Math.max(64, Math.min(7680, Math.round(parsedH)))
      : fallback.cameraHeight;
    const clamped = getCameraResolution({ renderWidth: rawW, renderHeight: rawH });

    if (commit) {
      if (dom.sceneCamWidth) dom.sceneCamWidth.value = clamped.w;
      if (dom.sceneCamHeight) dom.sceneCamHeight.value = clamped.h;
    }

    const canPersistW = Number.isFinite(parsedW) && parsedW >= 64 && parsedW <= 7680;
    const canPersistH = Number.isFinite(parsedH) && parsedH >= 64 && parsedH <= 7680;
    if (commit || (canPersistW && canPersistH)) {
      updateStudioPreferences({ cameraWidth: clamped.w, cameraHeight: clamped.h });
    }

    const cam = sceneStore.selected;
    if (!cam || !cam.isCamera) return;
    cam.renderWidth = clamped.w;
    cam.renderHeight = clamped.h;
    cam.aspect = clamped.w / clamped.h;
    const key = `${clamped.w}x${clamped.h}`;
    if (dom.sceneCamPreset) {
      dom.sceneCamPreset.value = [...dom.sceneCamPreset.options].some((opt) => opt.value === key) ? key : 'custom';
    }
    updateSceneCameraProps(cam);
    history._hooks.onProjectDirty?.();
  };
  dom.sceneCamWidth?.addEventListener('input', () => applyCustomCameraRes({ commit: false }));
  dom.sceneCamHeight?.addEventListener('input', () => applyCustomCameraRes({ commit: false }));
  dom.sceneCamWidth?.addEventListener('change', () => applyCustomCameraRes({ commit: true }));
  dom.sceneCamHeight?.addEventListener('change', () => applyCustomCameraRes({ commit: true }));
  dom.sceneCamThirds?.addEventListener('change', (e) => {
    const checked = Boolean(e.target.checked);
    updateStudioPreferences({ cameraShowThirds: checked });
    const cam = sceneStore.selected;
    if (!cam || !cam.isCamera) return;
    setCameraMeta(cam, { showThirds: checked });
    if (cameraView.activeSceneCam === cam) updateViewfinderOverlay();
    history._hooks.onProjectDirty?.();
  });
  dom.sceneCamIncludeGrid?.addEventListener('change', (e) => {
    const checked = Boolean(e.target.checked);
    updateStudioPreferences({ cameraIncludeGrid: checked });
    const cam = sceneStore.selected;
    if (cam && cam.isCamera) {
      setCameraMeta(cam, { includeGrid: checked });
      history._hooks.onProjectDirty?.();
    }
  });
  dom.sceneCamFormat?.addEventListener('change', (e) => {
    updateStudioPreferences({ cameraImageFormat: e.target.value });
  });
  const applyFpsPref = ({ commit = false } = {}) => {
    const raw = parseFloat(dom.sceneCamFps?.value);
    if (!commit && (!Number.isFinite(raw) || raw < 12 || raw > 60)) return;
    const saved = updateStudioPreferences({
      cameraVideoFps: Number.isFinite(raw) ? raw : readStudioPreferences().cameraVideoFps,
    });
    if (commit && dom.sceneCamFps) dom.sceneCamFps.value = String(saved.cameraVideoFps);
  };
  dom.sceneCamFps?.addEventListener('input', () => applyFpsPref({ commit: false }));
  dom.sceneCamFps?.addEventListener('change', () => applyFpsPref({ commit: true }));
  const applyDurationPref = ({ commit = false } = {}) => {
    const raw = parseFloat(dom.sceneCamDuration?.value);
    if (!commit && (!Number.isFinite(raw) || raw < 0)) return;
    const saved = updateStudioPreferences({
      cameraVideoDuration: Number.isFinite(raw) ? raw : readStudioPreferences().cameraVideoDuration,
    });
    if (commit && dom.sceneCamDuration) dom.sceneCamDuration.value = String(saved.cameraVideoDuration);
  };
  dom.sceneCamDuration?.addEventListener('input', () => applyDurationPref({ commit: false }));
  dom.sceneCamDuration?.addEventListener('change', () => applyDurationPref({ commit: true }));
  dom.sceneCamVideoFormat?.addEventListener('change', (e) => {
    if (dom.sceneCamVideoFormat.dataset) {
      dom.sceneCamVideoFormat.dataset.preferredValue = e.target.value;
    }
    updateStudioPreferences({ cameraVideoFormat: e.target.value });
  });
  dom.sceneCamVideoMode?.addEventListener('change', (e) => {
    updateStudioPreferences({ cameraVideoMode: e.target.value });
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
