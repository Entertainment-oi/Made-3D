import { SkeletonHelper } from '../src/modules/rigging.js';
import { dom, setStatus } from '../editor/dom.js';
import {
  clock,
  viewport,
  sceneStore,
  lighting,
  cameraView,
  recorder,
  sculpt,
  edit,
  paint,
  rig,
  uvEditor,
  debug,
  timeline,
  getCameraMeta,
  isDescendantOrSelf,
} from '../editor/store.js';
import { SystemScheduler } from '../editor/loop.js';
import { history } from '../editor/history.js';
import {
  initEngine,
  buildGizmo,
  selectObject,
  syncCameraHelperSelection,
  syncShadowResolutionUI,
  applyStudioPreferencesToUI,
  resizeRenderer,
  scheduleSettledResize,
  syncDetailMapsCameraState,
} from '../editor/viewport.js';
import {
  updateViewfinderOverlay,
  exitCameraView,
  stopCameraVideo,
  updateVideoRecordingUI,
  updateCameraViewControlSession,
  flushPendingCameraControlSession,
} from '../editor/cameraView.js';
import {
  setSculptMode,
  syncSculptUI,
  renderSculptOverlay,
} from '../editor/sculptController.js';
import {
  setPaintMode,
  syncPaintUI,
  renderPaintOverlay,
  renderPaintManagerList,
  updatePaintUvPreview,
} from '../editor/paintController.js';
import { exitUvEditor } from '../editor/paint/uvEditor.js';
import {
  setEditMode,
  syncEditUI,
  renderEditOverlay,
} from '../editor/editController.js';
import {
  setRigMode,
  syncRigUI,
  renderRigOverlay,
  ensureRigWeightPaintRestored,
} from '../editor/rigController.js';
import { syncShaderUIOnSelection } from '../editor/shaderController.js';
import { isIkSetupActive } from '../editor/rig/ikSetup.js';
import {
  initStudioProject,
} from '../editor/projectController.js';
import {
  bindUI,
  syncSelectedUI,
  syncTransformInputs,
  syncAnimatedInspectorValues,
  syncAnimatedSettingsLights,
  renderObjectList,
} from '../editor/inspectorUI.js';
import {
  isPreloadMode,
  notifyPreloadReady,
  finishPageBoot,
  verifyOrientationBeforeSwitch,
  settleFullscreenBeforeBoot,
  registerShellDeactivateHandler,
} from '../editor/ui/pageTransition.js';
import {
  bindSafeAreaSync,
  syncSafeAreaInsets,
  SAFE_AREA_STORAGE_KEY,
  SCREEN_CORNERS_STORAGE_KEY,
  ensureScreenCornersPrompt,
} from '../editor/ui/safeArea.js';
import {
  applyThemeToDocument,
  syncThemeAcrossTabs,
} from '../editor/ui/themePreferences.js';
import {
  applyLanguageToDocument,
  syncLanguageAcrossTabs,
} from '../editor/ui/languagePreferences.js';
import {
  STUDIO_PREFERENCES_STORAGE_KEY,
  readStudioPreferences,
} from '../editor/ui/studioPreferences.js';
import { syncCameraRenderPreferencesUI } from '../editor/ui/inspector/lightCamera.js';
import {
  initPWA,
  isFileImportOrPickerActive,
  recoverFullscreenAfterDownload,
} from '../editor/ui/pwa.js';
import { initNativeLandscapeGuard } from '../editor/ui/mobileLandscape.js';
import { initZoomGuard } from '../editor/ui/zoomGuard.js';
import { ensureInitialStoragePrompt } from '../editor/ui/storagePrompt.js';
import { initStudioTutorials } from '../editor/ui/tutorial.js';
import { closeAllPopovers, syncAppModeUI } from '../editor/ui/popovers.js';
import { bindMyThingsUI, renderMyThingsList } from '../editor/ui/myThingsUI.js';
import {
  applyLayoutConfigToDom,
  readLayoutConfig,
  getEffectiveStudioLayoutMode,
  LAYOUT_CONFIG_STORAGE_PREFIX,
  LAYOUT_PROFILES_STORAGE_PREFIX,
} from '../editor/ui/layoutConfig.js';
import {
  getLayoutEditorMode,
  initLayoutEditor,
} from '../editor/ui/layoutEditor.js';
import { ensureAllModePanels } from '../editor/ui/lazyPanels.js';
import {
  bindAnimationUI,
  syncAnimationUI,
  stepAnimationTimeline,
  stepCameraTimelinePlayback,
  getMaxSceneAnimationDuration,
  restoreClipState,
  captureAnimStateSnapshot,
  restoreAnimStateSnapshot,
  setAnimationHooks,
} from '../editor/animationController.js';

applyThemeToDocument();
syncThemeAcrossTabs();
applyLanguageToDocument();
syncLanguageAcrossTabs();

setAnimationHooks({
  syncTransformInputs,
  updateViewfinderOverlay,
  syncCameraHelperSelection,
  flushCameraControlSession: flushPendingCameraControlSession,
  syncAnimatedUI: (updatedObjects) => {
    syncAnimatedInspectorValues(updatedObjects);
    syncAnimatedSettingsLights();
    if (dom.menuOutliner && !dom.menuOutliner.hidden) {
      renderObjectList();
    }
  },
});

history.setHooks({
  selectObject,
  syncTransformInputs,
  syncCameraHelperSelection,
  syncSelectedUI,
  syncSculptUI,
  setPaintMode,
  syncPaintUI,
  onUvEditRestored: (cmd) => {
    if (cmd?.mesh) {
      updatePaintUvPreview(cmd.mesh, { force: true });
      renderPaintManagerList();
    }
  },
  syncEditUI,
  setEditMode,
  setRigMode,
  syncRigUI,
  syncShaderUI: syncShaderUIOnSelection,
  ensureRigWeightPaintRestored,
  renderObjectList,
  invalidateRigHelpers: () =>
    SkeletonHelper.invalidateScene(viewport.scene, {
      gizmo: viewport.gizmo,
      picker: viewport.picker,
      mixer: sceneStore.mixer,
    }),
  exitCameraView,
  stopCameraVideo,
  flushCameraControlSession: flushPendingCameraControlSession,
  syncAnimationUI,
  restoreAnimClip: restoreClipState,
  captureAnimState: captureAnimStateSnapshot,
  restoreAnimState: restoreAnimStateSnapshot,
});

export const scheduler = new SystemScheduler({ clock, debug });
viewport.scheduler = scheduler;

scheduler.register('lightOrbit', (_dt, ctx) => {
  if (lighting.orbitLight && lighting.dirLight) {
    lighting.dirLight.position.set(
      Math.cos(ctx.elapsed * 0.65) * 9,
      9.5,
      Math.sin(ctx.elapsed * 0.65) * 9
    );
  }
});

scheduler.register('spinObjects', (dt) => {
  const sculptingMesh =
    sculpt.active && sculpt.sculptor.isStroking ? sculpt.sculptor.activeMesh : null;
  const paintingMesh =
    paint.active && paint.painter.isStroking ? paint.painter.activeMesh : null;
  const editingMesh =
    edit.active && edit.editor.drag ? edit.editor.mesh : null;
  const uvEditingMesh =
    uvEditor.active ? uvEditor.mesh : null;
  for (const obj of sceneStore.spinObjects) {
    const dragging = viewport.gizmo?.drag && viewport.gizmo.objects.includes(obj);
    const beingSculpted =
      Boolean(sculptingMesh) && (obj === sculptingMesh || isDescendantOrSelf(sculptingMesh, obj));
    const beingPainted =
      Boolean(paintingMesh) && (obj === paintingMesh || isDescendantOrSelf(paintingMesh, obj));
    const beingEdited =
      Boolean(editingMesh) && (obj === editingMesh || isDescendantOrSelf(editingMesh, obj));
    const beingUvEdited =
      Boolean(uvEditingMesh) && (obj === uvEditingMesh || isDescendantOrSelf(uvEditingMesh, obj));
    if (!dragging && !beingSculpted && !beingPainted && !beingEdited && !beingUvEdited) {
      obj.rotation.y += dt * 0.85;
      if (obj === sceneStore.selected) syncTransformInputs();
    }
  }
});

scheduler.register('animationMixer', (dt, ctx) => {
  if (ctx.skipAnimationMixer) return;
  const recDrivesTimeline =
    Boolean(recorder.instance && recorder.instance.recording && !recorder.stopping && recorder.mode === 'realtime') &&
    (recorder.autoAnimStop || getMaxSceneAnimationDuration() > 0);
  if (recDrivesTimeline) return;

  if (timeline.playing) {
    stepAnimationTimeline(dt);
  }
  if (sceneStore.mixer && sceneStore.animPlaying) {
    sceneStore.mixer.update(dt);
  }
});

scheduler.register('cameraViewfinder', (_dt, ctx) => {
  let activeViewportCam = viewport.camera;
  if (cameraView.activeSceneCam) {
    const cam = cameraView.activeSceneCam;
    if (!cameraView.camViewLocked && viewport.controls.update()) {
      if (sceneStore.selected === cam) syncTransformInputs();
    }
    updateCameraViewControlSession();
    const vf = updateViewfinderOverlay();
    if (vf && cameraView.viewCam) {
      cameraView.viewCam.syncFromViewfinder(cam, vf.vpW, vf.vpH, vf.frameH);
      if (viewport.gizmo) viewport.gizmo.camera = cameraView.viewCam;
      activeViewportCam = cameraView.viewCam;
    } else {
      activeViewportCam = cam;
    }
  } else if (viewport.controls) {
    viewport.controls.update();
  }
  syncDetailMapsCameraState(activeViewportCam);
  ctx.activeViewportCam = activeViewportCam;
});

scheduler.register('particles', (dt, ctx) => {
  if (!viewport.scene) return;
  const billboardCam =
    recorder.instance && recorder.instance.recording && !recorder.stopping && recorder.camera
      ? recorder.camera
      : (ctx.activeViewportCam || viewport.camera);
  viewport.scene.traverse((n) => {
    if (n?.isParticleEmitter) {
      n.step(dt, billboardCam);
    }
  });
});

scheduler.register('videoRecorder', (dt, ctx) => {
  if (ctx.skipVideoRecorder) return;
  if (recorder.instance && recorder.instance.recording && !recorder.stopping) {
    if (recorder.mode === 'realtime' && (recorder.autoAnimStop || getMaxSceneAnimationDuration() > 0)) {
      stepCameraTimelinePlayback(dt);
    }
    recorder.instance.includeGrid = Boolean(getCameraMeta(recorder.camera).includeGrid);
    ctx.didCaptureFrame = recorder.instance.captureFrame(false, {
      viewportCamera: ctx.activeViewportCam,
      deferViewportRender: true,
    });
    ctx.alreadyRenderedViewport = ctx.didCaptureFrame && recorder.instance.didRenderViewport;
    recorder.recordElapsed += dt;
    updateVideoRecordingUI();
    const hitManualDuration = recorder.duration > 0 && recorder.instance.elapsed >= recorder.duration;
    const hitAutoAnimEnd =
      recorder.autoAnimStop &&
      recorder.targetAnimDuration > 0 &&
      recorder.recordElapsed >= recorder.targetAnimDuration;
    if (hitManualDuration || hitAutoAnimEnd) {
      stopCameraVideo();
    }
  }
});

scheduler.register('render', (_dt, ctx) => {
  if (ctx.skipRender) return;
  if (!ctx.alreadyRenderedViewport && viewport.renderer && viewport.scene && ctx.activeViewportCam) {
    const reuseDuringPaint =
      paint.active &&
      paint.painter.isStroking &&
      !lighting.orbitLight &&
      !timeline.playing &&
      !sceneStore.animPlaying &&
      sceneStore.spinObjects.size === 0;
    viewport.renderer.render(viewport.scene, ctx.activeViewportCam, {
      reuseShadowMap: Boolean(ctx.didCaptureFrame || reuseDuringPaint),
    });
  }
});

scheduler.register('editOverlay', (_dt, ctx) => {
  renderEditOverlay(ctx.activeViewportCam);
});

scheduler.register('sculptOverlay', (_dt, ctx) => {
  renderSculptOverlay(ctx.activeViewportCam);
});

scheduler.register('paintOverlay', (_dt, ctx) => {
  renderPaintOverlay(ctx.activeViewportCam);
});

scheduler.register('rigOverlay', (_dt, ctx) => {
  renderRigOverlay(ctx.activeViewportCam);
});

const _preload = isPreloadMode();
if (!_preload) {
  initZoomGuard();
  initPWA();
  initNativeLandscapeGuard();
}
const _layoutEditorMode = !_preload ? getLayoutEditorMode() : '';
if (_layoutEditorMode) {
  viewport.isLayoutEditor = true;
}

let lastAppliedStudioLayoutMode = '';
const syncSavedStudioLayout = () => {
  if (_preload || _layoutEditorMode) return;
  const nextMode = getEffectiveStudioLayoutMode();
  lastAppliedStudioLayoutMode = nextMode;
  applyLayoutConfigToDom(readLayoutConfig(nextMode), document, {
    isLayoutEditor: false,
  });
};

const handleCornerPromptChange = () => {
  syncSavedStudioLayout();
  scheduleSettledResize();
};

const activateTutorialSection = (sectionId) => {
  closeAllPopovers();
  if (uvEditor.active) exitUvEditor({ commit: false, silent: true });
  if (sectionId === 'studio') {
    if (edit.active) setEditMode(false);
    if (sculpt.active) setSculptMode(false);
    if (paint.active) setPaintMode(false);
    if (rig.active) setRigMode(false);
    syncAppModeUI('pose');
    return true;
  }
  if (sectionId === 'animacion') {
    if (edit.active) setEditMode(false);
    if (sculpt.active) setSculptMode(false);
    if (paint.active) setPaintMode(false);
    if (rig.active) setRigMode(false);
    syncAppModeUI('animacion');
    return true;
  }
  if (sectionId === 'modelar') {
    setSculptMode(true);
    return Boolean(sculpt.active);
  }
  if (sectionId === 'edicion') {
    setEditMode(true);
    return Boolean(edit.active);
  }
  if (sectionId === 'pintar') {
    setPaintMode(true);
    return Boolean(paint.active);
  }
  if (sectionId === 'shaders') {
    if (edit.active) setEditMode(false);
    if (sculpt.active) setSculptMode(false);
    if (paint.active) setPaintMode(false);
    if (rig.active) setRigMode(false);
    syncAppModeUI('shaders');
    return true;
  }
  if (sectionId === 'esqueleto') {
    setRigMode(true);
    return Boolean(
      rig.active ||
        isIkSetupActive() ||
        (dom.rigModeChoiceModal && !dom.rigModeChoiceModal.hidden)
    );
  }
  return true;
};

const studioTutorials =
  !_preload && !_layoutEditorMode
    ? initStudioTutorials({
        triggerBtn: dom.btnNavTutorial,
        activateSection: activateTutorialSection,
        getActiveMode: () => viewport.appMode || 'pose',
      })
    : null;

const syncStudioInitialPrompts = () => {
  if (_preload || _layoutEditorMode) return;
  const cornersModal = ensureScreenCornersPrompt({
    onChange: handleCornerPromptChange,
    onSelect: () => syncStudioInitialPrompts(),
  });
  if (cornersModal) return;
  const storageModal = ensureInitialStoragePrompt({
    onSelect: (res) => {
      if (res?.mode === 'folder') {
        const folderLabel = res.folderName ? `"${res.folderName}"` : 'del dispositivo';
        setStatus(`Carpeta ${folderLabel} conectada (proyectos/, controles/, exportaciones/, Mis cosas/).`);
        void renderMyThingsList();
      } else {
        setStatus('Guardado en el navegador activado.');
      }
      studioTutorials?.maybeShowWelcome();
    },
  });
  if (storageModal) return;
  studioTutorials?.maybeShowWelcome();
};

const syncStudioPreferencesFromStorage = () => {
  const prefs = readStudioPreferences();
  if (viewport.gizmo) {
    if ((viewport.gizmoStyle || 'made3d') !== prefs.gizmoStyle) {
      buildGizmo(prefs.gizmoStyle);
    }
    if (viewport.gizmo.space !== prefs.gizmoSpace) {
      viewport.gizmo.setSpace(prefs.gizmoSpace);
    }
    viewport.snapOn = Boolean(prefs.snapOn);
    viewport.gizmo.setSnap(viewport.snapOn);
  } else {
    viewport.snapOn = Boolean(prefs.snapOn);
    viewport.gizmoStyle = prefs.gizmoStyle;
  }
  edit.editor?.setSpace?.(prefs.gizmoSpace);
  edit.editor?.setSnap?.(Boolean(prefs.snapOn));
  if (viewport.renderer && viewport.renderer.quality !== prefs.renderQuality) {
    viewport.renderer.setQuality(prefs.renderQuality);
    syncShadowResolutionUI();
  }
  applyStudioPreferencesToUI(prefs);
  syncCameraRenderPreferencesUI(prefs);
};

let lastStudioReturnSyncAt = 0;
const resyncStudioOnReturn = (ev) => {
  if (typeof window !== 'undefined' && window.__MADE3D_SHELL_HOST__) return;
  const now = Date.now();
  const isRecoverEvent = ev?.type === 'made3d:recover-viewport-layout';
  const isImmediateTrigger =
    ev?.persisted ||
    isRecoverEvent ||
    ev?.type === 'fullscreenchange' ||
    ev?.type === 'resize' ||
    ev?.type === 'orientationchange' ||
    ev?.type === 'storage' ||
    (typeof window !== 'undefined' && window.visualViewport && ev?.target === window.visualViewport);
  if (!isImmediateTrigger && now - lastStudioReturnSyncAt < 180) return;
  lastStudioReturnSyncAt = now;

  if (
    isRecoverEvent &&
    ev?.detail?.restoreFullscreen &&
    document.visibilityState === 'visible' &&
    (typeof document.hasFocus !== 'function' || document.hasFocus())
  ) {
    void recoverFullscreenAfterDownload();
  }

  try {
    if ((window.scrollX || 0) !== 0 || (window.scrollY || 0) !== 0) {
      window.scrollTo?.(0, 0);
    }
    if (document.documentElement) {
      if (document.documentElement.scrollTop) document.documentElement.scrollTop = 0;
      if (document.documentElement.scrollLeft) document.documentElement.scrollLeft = 0;
    }
  } catch (_) {}

  const orientRes = verifyOrientationBeforeSwitch();
  syncSafeAreaInsets();
  applyThemeToDocument();
  applyLanguageToDocument();
  if (ev?.type === 'storage' && (!ev.key || ev.key === STUDIO_PREFERENCES_STORAGE_KEY)) {
    syncStudioPreferencesFromStorage();
  }
  if (!isFileImportOrPickerActive()) {
    syncStudioInitialPrompts();
  }
  const shouldUpdateLayout =
    Boolean(orientRes?.viewportChanged) ||
    getEffectiveStudioLayoutMode() !== lastAppliedStudioLayoutMode ||
    isRecoverEvent ||
    ev?.type === 'made3d:orientationchange' ||
    ev?.type === 'fullscreenchange' ||
    ev?.type === 'resize' ||
    ev?.type === 'focus' ||
    ev?.type === 'visibilitychange' ||
    ev?.type === 'pageshow' ||
    ev?.type === 'orientationchange' ||
    ev?.type === 'storage' ||
    (typeof window !== 'undefined' && window.visualViewport && ev?.target === window.visualViewport);
  if (shouldUpdateLayout) {
    syncSavedStudioLayout();
    scheduleSettledResize();
  }
  if (ev && ev.persisted) {
    finishPageBoot({ immediate: true });
  }
};

verifyOrientationBeforeSwitch();
if (!_preload) {
  bindSafeAreaSync(handleCornerPromptChange);
  window.addEventListener('resize', resyncStudioOnReturn);
  window.addEventListener('orientationchange', resyncStudioOnReturn);
  window.addEventListener('made3d:orientationchange', resyncStudioOnReturn);
  window.visualViewport?.addEventListener?.('resize', resyncStudioOnReturn);
  window.addEventListener('pageshow', resyncStudioOnReturn);
  window.addEventListener('focus', resyncStudioOnReturn);
  window.addEventListener('made3d:recover-viewport-layout', resyncStudioOnReturn);
  document.addEventListener('fullscreenchange', resyncStudioOnReturn);
  document.addEventListener('visibilitychange', (e) => {
    if (document.visibilityState === 'visible') {
      resyncStudioOnReturn(e);
    }
  });
  window.addEventListener('storage', (e) => {
    if (
      !e ||
      !e.key ||
      e.key.startsWith(LAYOUT_CONFIG_STORAGE_PREFIX) ||
      e.key.startsWith(LAYOUT_PROFILES_STORAGE_PREFIX) ||
      e.key === SAFE_AREA_STORAGE_KEY ||
      e.key === SCREEN_CORNERS_STORAGE_KEY ||
      e.key === STUDIO_PREFERENCES_STORAGE_KEY
    ) {
      resyncStudioOnReturn(e);
    }
  });
  if (typeof MutationObserver === 'function' && document.documentElement) {
    let prevClassSig = '';
    const readSig = () => {
      const cl = document.documentElement.classList;
      return `${cl.contains('is-mobile-phone')}|${cl.contains('is-rounded-corners')}|${cl.contains('is-square-corners')}`;
    };
    prevClassSig = readSig();
    const docObs = new MutationObserver(() => {
      const nextSig = readSig();
      if (nextSig === prevClassSig) return;
      prevClassSig = nextSig;
      syncSavedStudioLayout();
      scheduleSettledResize();
    });
    docObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }
}

if (!_preload) {
  registerShellDeactivateHandler(() => {
    try {
      window.__made3dShellDisposing = true;
    } catch (_) {}
    try {
      scheduler.stop();
    } catch (_) {}
    try {
      stopCameraVideo();
    } catch (_) {}
    try {
      viewport.renderer?.dispose?.();
    } catch (_) {}
  });
}

if (await initEngine()) {
  applyStudioPreferencesToUI(readStudioPreferences());
  bindUI();
  bindAnimationUI();
  bindMyThingsUI();
  await initStudioProject({ preload: _preload });
  if (_preload) {
    if (viewport.renderer && viewport.scene && viewport.camera) {
      try {
        viewport.renderer.render(viewport.scene, viewport.camera);
      } catch (_) {}
    }
    notifyPreloadReady('studio');
    try {
      viewport.renderer?.dispose?.();
    } catch (_) {}
  } else {
    if (_layoutEditorMode) {
      await ensureAllModePanels();
      initLayoutEditor();
    } else {
      syncSavedStudioLayout();
    }

    if (await settleFullscreenBeforeBoot()) {
      if (viewport.gizmo) viewport.gizmo._rect = null;
      resizeRenderer();
    }
    scheduler.start();
    syncStudioInitialPrompts();
    let studioBootDone = false;
    let studioBootTimer = 0;
    const completeStudioBoot = () => {
      if (studioBootDone) return;
      studioBootDone = true;
      if (studioBootTimer && typeof clearTimeout === 'function') {
        clearTimeout(studioBootTimer);
        studioBootTimer = 0;
      }
      finishPageBoot();
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(completeStudioBoot);
    }
    if (typeof setTimeout === 'function') {
      studioBootTimer = setTimeout(completeStudioBoot, 140);
      studioBootTimer?.unref?.();
    }
  }
} else if (_preload) {
  notifyPreloadReady('studio', { engineOk: false });
} else {
  await settleFullscreenBeforeBoot();
  syncStudioInitialPrompts();
  finishPageBoot();
}
