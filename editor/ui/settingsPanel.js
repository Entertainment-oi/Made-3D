import { Renderer, Fog, Color, SHADOW_RESOLUTIONS, SHADOW_QUALITY } from '../../made3d.module.js';
import { createMobileLandscapeController } from './mobileLandscape.js';
import {
  applyLayoutConfigToDom,
  readLayoutConfig,
  getEffectiveStudioLayoutMode,
} from './layoutConfig.js';
import { dom, setStatus } from '../dom.js';
import { viewport, sceneStore, lighting, cameraView } from '../store.js';
import { history } from '../history.js';
import { resizeRenderer, syncShadowResolutionUI, switchRenderBackend } from '../viewport.js';
import { exitCameraView } from '../cameraView.js';
import {
  applyEnvironmentPreset,
  loadEnvironmentFile,
  setNeutralLightingMode,
  isLightEnabled,
  setLightVisibility,
  isStageSunActive,
  setStageSunEnabled,
  setGlobalShadowsEnabled,
  hasAnyActiveShadowCaster,
  assignExclusiveShadowCaster,
} from '../sceneActions.js';
import { closeAllPopovers } from './popovers.js';
import {
  drawTimelineCanvas,
  syncAnimationUI,
  bindAutoKeyframeControl,
  recordAutoKeyframeIfNeeded,
} from '../animationController.js';
import { syncAnimatedInspectorValues } from './objectInspector.js';
import { syncRangeVisual } from './rangeControls.js';
import { syncViewportContextMenu } from './viewportMenu.js';
import {
  markFilePickerOpen,
  setFileImportBusy,
  DISPLAY_MODE_STORAGE_KEY,
  readDisplayModePreference,
  applyDisplayModePreference,
  getShellHostDocument,
} from './pwa.js';
import { syncSafeAreaInsets } from './safeArea.js';
import { updateStudioPreferences } from './studioPreferences.js';

function exitNeutralModeIfNeeded() {
  if (lighting.neutralMode) {
    setNeutralLightingMode(false, { silent: true });
  }
}

export function syncAnimatedSettingsLights() {
  const dir = lighting.dirLight;
  if (dir) {
    if (dom.dirEnabled && document.activeElement !== dom.dirEnabled) {
      dom.dirEnabled.checked = !lighting.neutralMode && isStageSunActive();
    }
    if (dom.dirIntensity) {
      if (document.activeElement !== dom.dirIntensity) {
        dom.dirIntensity.value = String(dir.intensity ?? 1);
        syncRangeVisual(dom.dirIntensity);
      }
      if (dom.dirIntensityVal) dom.dirIntensityVal.textContent = (dir.intensity ?? 1).toFixed(1);
    }
    if (dom.dirColor && dir.color && document.activeElement !== dom.dirColor) {
      dom.dirColor.value = dir.color.getStyle();
    }
    if (dom.dirShadows && document.activeElement !== dom.dirShadows) {
      dom.dirShadows.checked = Boolean(lighting.shadowsEnabled && dir.castShadow);
      syncShadowResolutionUI();
    }
    if (dom.dirShadowSoft && dir.shadow) {
      const soft = dir.shadow.radius ?? 1.25;
      if (document.activeElement !== dom.dirShadowSoft) {
        dom.dirShadowSoft.value = String(soft);
        syncRangeVisual(dom.dirShadowSoft);
      }
      if (dom.dirShadowSoftVal) dom.dirShadowSoftVal.textContent = soft.toFixed(2);
    }
  }
  const pt = lighting.pointLight;
  if (pt) {
    if (dom.pointIntensity) {
      if (document.activeElement !== dom.pointIntensity) {
        dom.pointIntensity.value = String(pt.intensity ?? 1);
        syncRangeVisual(dom.pointIntensity);
      }
      if (dom.pointIntensityVal) dom.pointIntensityVal.textContent = (pt.intensity ?? 1).toFixed(1);
    }
    if (dom.pointColor && pt.color && document.activeElement !== dom.pointColor) {
      dom.pointColor.value = pt.color.getStyle();
    }
    if (dom.pointShadows && document.activeElement !== dom.pointShadows) {
      dom.pointShadows.checked = Boolean(lighting.shadowsEnabled && pt.castShadow);
    }
  }
}

export function bindSettingsPanel() {
  if (dom.dirShadowRes) {
    const qualityTags = {};
    const qualityLabels = { low: 'Baja', medium: 'Media', high: 'Alta', ultra: 'Ultra' };
    for (const [k, sz] of Object.entries(SHADOW_QUALITY)) {
      if (!qualityTags[sz]) qualityTags[sz] = qualityLabels[k] || k;
    }
    dom.dirShadowRes.innerHTML = '';
    const autoOpt = document.createElement('option');
    autoOpt.value = 'auto';
    autoOpt.textContent = 'Automática';
    autoOpt.selected = true;
    dom.dirShadowRes.appendChild(autoOpt);
    SHADOW_RESOLUTIONS.forEach((res) => {
      const opt = document.createElement('option');
      opt.value = String(res);
      const tag = res === 256 ? 'Mínima' : (qualityTags[res] || '');
      opt.textContent = tag ? `${res} px (${tag})` : `${res} px`;
      dom.dirShadowRes.appendChild(opt);
    });
  }

  if (dom.renderBackend) {
    const webgpuOk = Renderer.isWebGPUSupported();
    const webgpuOpt = dom.renderBackend.querySelector('option[value="webgpu"]');
    if (webgpuOpt) {
      webgpuOpt.disabled = !webgpuOk;
      webgpuOpt.textContent = webgpuOk ? 'WebGPU' : 'WebGPU (no soportado)';
    }
  }

  // HDRI
  dom.envPreset?.addEventListener('change', (e) => {
    const val = e.target.value;
    if (val === 'custom') return;
    applyEnvironmentPreset(val);
    syncViewportContextMenu();
    history._hooks.onProjectDirty?.();
    setStatus(val === 'none' ? 'HDRI/IBL desactivado.' : `Entorno IBL: ${e.target.selectedOptions?.[0]?.textContent || val}`);
  });
  dom.envIntensity?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    if (dom.envIntensityVal) dom.envIntensityVal.textContent = v.toFixed(2);
    if (viewport.scene) viewport.scene.environmentIntensity = v;
    if (v > 0 && viewport.scene?.environment) {
      exitNeutralModeIfNeeded();
      syncViewportContextMenu();
    }
    history._hooks.onProjectDirty?.();
  });
  dom.btnEnvUpload?.addEventListener('click', () => {
    markFilePickerOpen();
    dom.envFileInput?.click();
  });
  dom.envFileInput?.addEventListener('change', async (e) => {
    const input = e.target;
    const file = input?.files?.[0];
    if (!file) {
      if (input) input.value = '';
      return;
    }
    setFileImportBusy(true);
    try {
      await loadEnvironmentFile(file);
      syncViewportContextMenu();
      history._hooks.onProjectDirty?.();
    } catch (err) {
      setStatus(`Error cargando HDRI: ${err.message}`, true);
    } finally {
      setFileImportBusy(false);
      if (input) input.value = '';
    }
  });
  dom.btnEnvClear?.addEventListener('click', () => {
    applyEnvironmentPreset('none');
    syncViewportContextMenu();
    history._hooks.onProjectDirty?.();
    setStatus('HDRI/IBL quitado.');
  });

  // Luces
  const getDirLight = () => lighting.dirLight;
  const getPointLight = () => lighting.pointLight;

  dom.dirEnabled?.addEventListener('change', (e) => {
    const active = setStageSunEnabled(e.target.checked);
    syncViewportContextMenu();
    history._hooks.onProjectDirty?.();
    setStatus(active ? 'Sol activado.' : 'Sol desactivado (modo noche listo para tus luces).');
  });

  dom.dirIntensity?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    dom.dirIntensityVal.textContent = v.toFixed(1);
    if (lighting.dirLight) {
      const wasSunActive = !lighting.neutralMode && isStageSunActive();
      lighting.dirLight.intensity = v;
      if (v > 0) {
        exitNeutralModeIfNeeded();
        setLightVisibility(lighting.dirLight, true);
        if (!wasSunActive) {
          if (lighting.shadowsEnabled && !hasAnyActiveShadowCaster()) {
            assignExclusiveShadowCaster(lighting.dirLight);
          } else if (!lighting.shadowsEnabled) {
            lighting.dirLight.castShadow = false;
          }
        }
      }
      if (dom.dirEnabled) dom.dirEnabled.checked = !lighting.neutralMode && isStageSunActive();
      if (dom.dirShadows) dom.dirShadows.checked = Boolean(lighting.shadowsEnabled && lighting.dirLight.castShadow);
      syncShadowResolutionUI();
      if (sceneStore.selected === lighting.dirLight) syncAnimatedInspectorValues();
      syncViewportContextMenu();
      history._hooks.onProjectDirty?.();
    }
  });
  bindAutoKeyframeControl(dom.dirIntensity, getDirLight, 'intensity');

  dom.dirColor?.addEventListener('input', (e) => {
    if (lighting.dirLight) {
      lighting.dirLight.color.set(e.target.value);
      if (sceneStore.selected === lighting.dirLight) syncAnimatedInspectorValues();
      history._hooks.onProjectDirty?.();
    }
  });
  bindAutoKeyframeControl(dom.dirColor, getDirLight, 'color');

  dom.dirShadows?.addEventListener('change', (e) => {
    if (!lighting.dirLight) return;
    const on = Boolean(e.target.checked);
    if (on) {
      assignExclusiveShadowCaster(lighting.dirLight);
      setGlobalShadowsEnabled(true);
    } else {
      lighting.dirLight.castShadow = false;
    }
    if (dom.dirEnabled) dom.dirEnabled.checked = !lighting.neutralMode && isStageSunActive();
    if (dom.pointShadows) dom.pointShadows.checked = Boolean(lighting.shadowsEnabled && lighting.pointLight?.castShadow);
    syncShadowResolutionUI();
    syncViewportContextMenu();
    if (sceneStore.selected?.isLight) syncAnimatedInspectorValues();
    recordAutoKeyframeIfNeeded([lighting.dirLight], { properties: ['castShadow'] });
    history._hooks.onProjectDirty?.();
  });
  dom.dirShadowRes?.addEventListener('change', (e) => {
    if (!lighting.dirLight) return;
    const val = e.target.value;
    if (val === 'auto') {
      lighting.dirLight.shadow.mapSize = 1024;
      lighting.dirLight.shadow.autoQuality = true;
    } else {
      const size = Math.max(64, parseInt(val, 10) || 1024);
      lighting.dirLight.shadow.mapSize = size;
      lighting.dirLight.shadow.autoQuality = false;
    }
    syncShadowResolutionUI();
    history._hooks.onProjectDirty?.();
  });
  dom.dirShadowSoft?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    dom.dirShadowSoftVal.textContent = v.toFixed(2);
    if (lighting.dirLight?.shadow) {
      lighting.dirLight.shadow.radius = v;
      if (sceneStore.selected === lighting.dirLight) syncAnimatedInspectorValues();
      history._hooks.onProjectDirty?.();
    }
  });
  bindAutoKeyframeControl(dom.dirShadowSoft, getDirLight, 'shadow.radius');

  dom.dirOrbit?.addEventListener('change', (e) => {
    const on = Boolean(e.target.checked);
    lighting.orbitLight = on;
    if (on && lighting.dirLight) {
      setStageSunEnabled(true);
      syncViewportContextMenu();
    }
    history._hooks.onProjectDirty?.();
  });

  dom.pointIntensity?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    dom.pointIntensityVal.textContent = v.toFixed(1);
    if (lighting.pointLight) {
      const wasPtActive = !lighting.neutralMode && isLightEnabled(lighting.pointLight) && Number(lighting.pointLight.intensity || 0) > 0;
      lighting.pointLight.intensity = v;
      if (v > 0) {
        exitNeutralModeIfNeeded();
        setLightVisibility(lighting.pointLight, true);
        if (!wasPtActive) {
          if (lighting.shadowsEnabled && !hasAnyActiveShadowCaster()) {
            assignExclusiveShadowCaster(lighting.pointLight);
          } else if (!lighting.shadowsEnabled) {
            lighting.pointLight.castShadow = false;
          }
        }
      }
      if (dom.pointShadows) dom.pointShadows.checked = Boolean(lighting.shadowsEnabled && lighting.pointLight.castShadow);
      if (sceneStore.selected === lighting.pointLight) syncAnimatedInspectorValues();
      syncViewportContextMenu();
      history._hooks.onProjectDirty?.();
    }
  });
  bindAutoKeyframeControl(dom.pointIntensity, getPointLight, 'intensity');

  dom.pointColor?.addEventListener('input', (e) => {
    if (lighting.pointLight) {
      lighting.pointLight.color.set(e.target.value);
      if (sceneStore.selected === lighting.pointLight) syncAnimatedInspectorValues();
      history._hooks.onProjectDirty?.();
    }
  });
  bindAutoKeyframeControl(dom.pointColor, getPointLight, 'color');

  dom.pointShadows?.addEventListener('change', (e) => {
    if (!lighting.pointLight) return;
    const on = Boolean(e.target.checked);
    if (on) {
      assignExclusiveShadowCaster(lighting.pointLight);
      setGlobalShadowsEnabled(true);
    } else {
      lighting.pointLight.castShadow = false;
    }
    if (dom.dirShadows) dom.dirShadows.checked = Boolean(lighting.shadowsEnabled && lighting.dirLight?.castShadow);
    syncShadowResolutionUI();
    syncViewportContextMenu();
    if (sceneStore.selected?.isLight) syncAnimatedInspectorValues();
    recordAutoKeyframeIfNeeded([lighting.pointLight], { properties: ['castShadow'] });
    history._hooks.onProjectDirty?.();
  });

  dom.ambIntensity?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    dom.ambIntensityVal.textContent = v.toFixed(2);
    if (lighting.ambientLight) {
      lighting.ambientLight.intensity = v;
      if (v > 0) {
        exitNeutralModeIfNeeded();
        setLightVisibility(lighting.ambientLight, true);
      }
      syncViewportContextMenu();
      history._hooks.onProjectDirty?.();
    }
  });
  dom.neutralLighting?.addEventListener('change', (e) => {
    setNeutralLightingMode(e.target.checked);
    if (dom.dirEnabled) dom.dirEnabled.checked = !lighting.neutralMode && isStageSunActive();
    syncViewportContextMenu();
    history._hooks.onProjectDirty?.();
  });

  // Escenario
  const applyFog = () => {
    viewport.scene.fog = lighting.fogEnabled ? new Fog(lighting.fogColorHex, 8, lighting.fogFar) : null;
  };
  dom.fogEnabled?.addEventListener('change', (e) => {
    lighting.fogEnabled = e.target.checked;
    applyFog();
    history._hooks.onProjectDirty?.();
  });
  dom.fogFar?.addEventListener('input', (e) => {
    lighting.fogFar = Number(e.target.value);
    dom.fogFarVal.textContent = String(lighting.fogFar);
    applyFog();
    history._hooks.onProjectDirty?.();
  });
  dom.bgMode?.addEventListener('change', (e) => {
    const mode = e.target.value === 'solid' ? 'solid' : 'sky';
    lighting.bgMode = mode;
    if (viewport.scene) viewport.scene.backgroundMode = mode;
    if (dom.bgColorRow) dom.bgColorRow.hidden = mode === 'sky';
    applyFog();
    history._hooks.onProjectDirty?.();
  });
  dom.bgColor?.addEventListener('input', (e) => {
    lighting.fogColorHex = e.target.value;
    viewport.scene.background = new Color(lighting.fogColorHex);
    applyFog();
    history._hooks.onProjectDirty?.();
  });
  dom.gridVisible?.addEventListener('change', (e) => {
    sceneStore.grid.visible = e.target.checked;
    history._hooks.onProjectDirty?.();
  });
  dom.floorVisible?.addEventListener('change', (e) => {
    sceneStore.floor.visible = e.target.checked;
    history._hooks.onProjectDirty?.();
  });

  // Visor & Motor
  dom.cameraType?.addEventListener('change', (e) => {
    if (cameraView.activeSceneCam) exitCameraView({ restoreSnapshot: false });
    const useOrtho = e.target.value === 'orthographic';
    const prevCam = viewport.camera;
    const nextCam = useOrtho ? viewport.orthoCam : viewport.perspCam;
    nextCam.position.copy(prevCam.position);
    viewport.camera = nextCam;
    viewport.controls.camera = nextCam;
    viewport.controls.syncFromCamera();
    if (viewport.gizmo) viewport.gizmo.camera = nextCam;
    dom.fovRow.hidden = useOrtho;
    resizeRenderer();
    updateStudioPreferences({ viewportCameraType: useOrtho ? 'orthographic' : 'perspective' });
    history._hooks.onProjectDirty?.();
  });
  dom.cameraFov?.addEventListener('input', (e) => {
    const fov = Number(e.target.value);
    dom.cameraFovVal.textContent = `${fov}°`;
    viewport.perspCam.fov = fov;
    viewport.perspCam.updateProjection();
    updateStudioPreferences({ viewportCameraFov: fov });
    history._hooks.onProjectDirty?.();
  });
  dom.renderQuality?.addEventListener('change', (e) => {
    viewport.renderer.setQuality(e.target.value);
    resizeRenderer();
    syncShadowResolutionUI();
    updateStudioPreferences({ renderQuality: e.target.value });
  });
  dom.renderBackend?.addEventListener('change', async (e) => {
    const pref = e.target.value;
    const prevBackend = viewport.renderer ? viewport.renderer.backendType : 'webgl2';
    try {
      setStatus(`Cambiando motor gráfico a ${pref.toUpperCase()}...`);
      const next = await switchRenderBackend(pref);
      if (next) {
        updateStudioPreferences({ renderBackend: pref });
        setStatus(`Motor activo: ${next.isWebGPU ? 'WebGPU' : 'WebGL2'}.`);
      }
    } catch (err) {
      if (dom.renderBackend) dom.renderBackend.value = prevBackend;
      setStatus(err && err.message ? err.message : 'No se pudo cambiar de motor gráfico.', true);
    }
  });
  dom.btnRetryWebgl?.addEventListener('click', () => window.location.reload());

  createMobileLandscapeController({
    btnToggle: dom.btnMobileLandscape,
    stateLabel: dom.mobileLandscapeState,
    modal: dom.mobileRotateModal,
    countdownEl: dom.mobileRotateCountdown,
    btnNow: dom.btnMobileRotateNow,
    btnCancel: dom.btnMobileRotateCancel,
    onStatus: (msg) => {
      if (msg.includes('activado')) {
        setStatus('Modo horizontal móvil (90°) activado. Toca de nuevo en Ajustes para desactivar.');
      } else {
        setStatus('Modo horizontal móvil (90°) desactivado.');
      }
    },
    onSyncLayout: () => {
      applyLayoutConfigToDom(readLayoutConfig(getEffectiveStudioLayoutMode()), document, {
        isLayoutEditor: Boolean(viewport.isLayoutEditor),
      });
      if (viewport.gizmo) viewport.gizmo._rect = null;
      resizeRenderer();
      if (viewport.appMode === 'animacion') {
        syncAnimationUI();
        requestAnimationFrame(() => drawTimelineCanvas());
      }
    },
  });

  const syncStudioDisplayModeUI = () => {
    const pref = readDisplayModePreference();
    const isFs = pref === 'fullscreen';
    if (dom.btnStudioDisplayMode) {
      dom.btnStudioDisplayMode.classList.toggle('is-active', isFs);
      dom.btnStudioDisplayMode.setAttribute('aria-pressed', isFs ? 'true' : 'false');
    }
    if (dom.studioDisplayModeState) {
      dom.studioDisplayModeState.textContent = isFs ? 'Pantalla completa' : 'Normal';
    }
  };

  dom.btnStudioDisplayMode?.addEventListener('click', async () => {
    const nextMode = readDisplayModePreference() === 'fullscreen' ? 'normal' : 'fullscreen';
    const res = await applyDisplayModePreference(nextMode, { fromUserClick: true });
    syncSafeAreaInsets();
    syncStudioDisplayModeUI();
    if (viewport.gizmo) viewport.gizmo._rect = null;
    resizeRenderer();
    if (res.mode === 'fullscreen') {
      if (res.active) {
        setStatus('Pantalla completa activada.');
      } else if (!res.supported) {
        setStatus('Este navegador no permite pantalla completa directa.', true);
      } else {
        setStatus('Preferencia de pantalla completa guardada.');
      }
    } else {
      setStatus('Modo de pantalla normal activado.');
    }
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('fullscreenchange', syncStudioDisplayModeUI);
    const hostDoc = getShellHostDocument(typeof window !== 'undefined' ? window : null);
    if (hostDoc && hostDoc !== document) {
      hostDoc.addEventListener('fullscreenchange', syncStudioDisplayModeUI);
    }
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => {
      if (!e || !e.key || e.key === DISPLAY_MODE_STORAGE_KEY) {
        syncStudioDisplayModeUI();
      }
    });
  }
  syncStudioDisplayModeUI();
}
