import { dom, setStatus } from './dom.js';
import {
  viewport,
  sceneStore,
  lighting,
  cameraView,
  timeline,
  sculpt,
  edit,
  rig,
  paint,
  getCameraMeta,
  setCameraMeta,
  markUserNode,
} from './store.js';
import {
  suspendRigWeightPaintForSave,
  resumeRigWeightPaintAfterSave,
  exitRigWeightPaintOnLeave,
} from './rigController.js';
import { setEditMode } from './editController.js';
import { setSculptMode } from './sculptController.js';
import { setPaintMode } from './paintController.js';
import { registerShaderCallbacks, closeShaderCodeModal } from './shaderController.js';
import { history } from './history.js';
import {
  selectObject,
  syncShadowResolutionUI,
} from './viewport.js';
import { enterCameraView } from './cameraView.js';
import {
  clearUserObjects,
  applyEnvironmentPreset,
  setNeutralLightingMode,
  initDefaultScene,
} from './sceneActions.js';
import {
  syncSelectedUI,
  renderObjectList,
  closeAllPopovers,
  syncViewportContextMenu,
} from './inspectorUI.js';
import { syncAnimationUI } from './animationController.js';
import {
  getProject,
  saveProject,
  createProject,
  getActiveProjectId,
  setActiveProjectId,
  generateProjectId,
  warmProjectDatabase,
} from './projectStorage.js';
import {
  captureViewportThumbnailAsync,
  prewarmSceneTextureCache,
  serializeStudioScene,
  restoreProjectSceneData,
} from './projectSerializer.js';
import { navigateWithPreload, syncShellHistoryUrl } from './ui/pageTransition.js';
import { getLayoutEditorMode } from './ui/layoutEditor.js';
import { isFileImportOrPickerActive } from './ui/pwa.js';

export const projectState = {
  currentProject: null,
  dirty: false,
  cameraDirty: false,
  saving: false,
  savePromise: null,
  saveTimer: 0,
  idleHandle: 0,
};

function syncProjectHeaderUI() {
  const saveBtn = document.getElementById('btn-quick-save-project');
  if (saveBtn && projectState.currentProject) {
    const projectName = projectState.currentProject.name || 'Proyecto';
    saveBtn.title = `Guardar proyecto (${projectName})`;
    saveBtn.setAttribute('aria-label', `Guardar proyecto: ${projectName}`);
  }
}

function isUserActivelyInteracting() {
  return Boolean(
    viewport.gizmo?.drag ||
      sculpt.sculptor?.isStroking ||
      paint.painter?.isStroking ||
      rig.rigger?.isPainting ||
      edit.editor?.drag
  );
}

function scheduleBackgroundAutoSave(delayMs = 4500) {
  if (projectState.saveTimer) clearTimeout(projectState.saveTimer);
  if (projectState.idleHandle && typeof cancelIdleCallback === 'function') {
    cancelIdleCallback(projectState.idleHandle);
    projectState.idleHandle = 0;
  }
  projectState.saveTimer = setTimeout(() => {
    projectState.saveTimer = 0;
    if (isUserActivelyInteracting() || projectState.saving) {
      scheduleBackgroundAutoSave(3000);
      return;
    }
    const runSave = () => {
      projectState.idleHandle = 0;
      if (isUserActivelyInteracting()) {
        scheduleBackgroundAutoSave(3000);
        return;
      }
      if (projectState.dirty || projectState.cameraDirty) {
        void saveCurrentProject({ silent: true });
      }
    };
    if (typeof requestIdleCallback === 'function') {
      projectState.idleHandle = requestIdleCallback(runSave, { timeout: 1500 });
    } else {
      runSave();
    }
  }, delayMs);
}

export function markProjectDirty() {
  if (viewport.isLayoutEditor || getLayoutEditorMode()) return;
  projectState.dirty = true;
  scheduleBackgroundAutoSave(4500);
}

export async function saveCurrentProject({
  silent = false,
  asNew = false,
  customName = '',
  fast = false,
  awaitDeviceSync = false,
} = {}) {
  if (viewport.isLayoutEditor || getLayoutEditorMode()) return null;
  if (!viewport.scene || !viewport.renderer) return null;
  if (projectState.saving && projectState.savePromise) {
    await projectState.savePromise;
    if (!asNew && !customName && !projectState.dirty && !projectState.cameraDirty) {
      return projectState.currentProject;
    }
  }
  projectState.saving = true;
  const restoreWeightPaintAfterSave = suspendRigWeightPaintForSave();

  const runPromise = (async () => {
    try {
      if (projectState.saveTimer) {
        clearTimeout(projectState.saveTimer);
        projectState.saveTimer = 0;
      }
      if (projectState.idleHandle && typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(projectState.idleHandle);
        projectState.idleHandle = 0;
      }

      if (!fast) {
        await prewarmSceneTextureCache({ sceneStore, timeline, viewport });
      }
      const thumbnail = fast
        ? (projectState.currentProject?.thumbnail || null)
        : ((await captureViewportThumbnailAsync(viewport, sceneStore, cameraView)) ||
          projectState.currentProject?.thumbnail ||
          null);

      const sceneData = serializeStudioScene({
        viewport,
        sceneStore,
        lighting,
        cameraView,
        timeline,
        getCameraMeta,
        binaryTypedArrays: true,
      });
      const objectCount = (sceneStore.userObjects || []).length;
      const clipCount = (timeline ? timeline.getAllClips(sceneStore.animations) : sceneStore.animations || []).length;

      let saved;
      if (asNew || !projectState.currentProject) {
        const baseName = customName || (asNew && projectState.currentProject ? `${projectState.currentProject.name} (copia)` : '');
        saved = await createProject({
          id: generateProjectId(),
          name: baseName,
          thumbnail,
          sceneData,
          objectCount,
          clipCount,
          requestFolderPermission: !silent,
          awaitDeviceSync,
        });
      } else {
        saved = await saveProject(
          {
            ...projectState.currentProject,
            name: customName || projectState.currentProject.name,
            updatedAt: Date.now(),
            thumbnail,
            objectCount,
            clipCount,
            sceneData,
          },
          { requestFolderPermission: !silent, awaitDeviceSync }
        );
      }

      projectState.currentProject = saved;
      projectState.dirty = false;
      projectState.cameraDirty = false;
      setActiveProjectId(saved.id);
      syncProjectHeaderUI();
      if (!silent) {
        setStatus(`Proyecto guardado: "${saved.name}"`);
      }
      return saved;
    } catch (err) {
      if (!silent) {
        setStatus(`No se pudo guardar el proyecto: ${err?.message || err}`, true);
      }
      return null;
    } finally {
      resumeRigWeightPaintAfterSave(restoreWeightPaintAfterSave);
      projectState.saving = false;
      projectState.savePromise = null;
    }
  })();

  projectState.savePromise = runPromise;
  return runPromise;
}

export async function initStudioProject({ preload = false } = {}) {
  if (!preload && (viewport.isLayoutEditor || getLayoutEditorMode())) {
    viewport.isLayoutEditor = true;
    initDefaultScene();
    syncViewportContextMenu();
    return;
  }
  void warmProjectDatabase();

  let targetId = '';
  let isNewFlag = false;
  try {
    const params = new URLSearchParams(window.location.search);
    targetId = params.get('project') || '';
    isNewFlag = params.get('new') === '1';
  } catch (_) {
    /* ignore */
  }

  let loaded = null;
  if (!isNewFlag) {
    const lookupId = targetId || getActiveProjectId();
    if (lookupId) {
      loaded = await getProject(lookupId).catch(() => null);
    }
  }

  if (loaded) {
    projectState.currentProject = loaded;
    if (!preload) setActiveProjectId(loaded.id);
    if (loaded.sceneData) {
      await restoreProjectSceneData(loaded.sceneData, {
        viewport,
        sceneStore,
        lighting,
        cameraView,
        timeline,
        dom,
        clearUserObjects,
        setCameraMeta,
        markUserNode,
        applyEnvironmentPreset,
        setNeutralLightingMode,
        syncSelectedUI,
        syncShadowResolutionUI,
        syncAnimationUI,
        renderObjectList,
        selectObject,
        enterCameraView,
        history,
      });
    } else {
      initDefaultScene();
    }
    syncProjectHeaderUI();
    if (!preload && targetId) {
      try {
        const cleanUrl = `${window.location.pathname}?project=${encodeURIComponent(loaded.id)}`;
        window.history.replaceState(null, '', cleanUrl);
        syncShellHistoryUrl(cleanUrl);
      } catch (_) {
        /* ignore */
      }
    }
    if (!preload && !loaded.thumbnail) {
      requestAnimationFrame(() => {
        void saveCurrentProject({ silent: true });
      });
    }
  } else {
    initDefaultScene();
    if (!preload) {
      const created = await saveCurrentProject({ silent: true, asNew: true });
      if (created) {
        try {
          const createdUrl = `${window.location.pathname}?project=${encodeURIComponent(created.id)}`;
          window.history.replaceState(null, '', createdUrl);
          syncShellHistoryUrl(createdUrl);
        } catch (_) {
          /* ignore */
        }
      }
    }
  }

  projectState.dirty = false;
  projectState.cameraDirty = false;
  syncViewportContextMenu();
  if (!preload) {
    bindProjectUI();
  }
}

let _bound = false;
function bindProjectUI() {
  if (_bound) return;
  _bound = true;

  registerShaderCallbacks({ onProjectDirty: markProjectDirty });
  history.setHooks({ onProjectDirty: markProjectDirty });

  // Auto-guardado solo tras cambios reales en el historial, en momentos inactivos
  history.on('change', (ev) => {
    if (ev?.action === 'clear') return;
    markProjectDirty();
  });

  // Al mover la cámara solo marcamos cameraDirty (sin re-serializar geometrías/texturas cada vez)
  if (viewport.controls && typeof viewport.controls.addEventListener === 'function') {
    viewport.controls.addEventListener('end', () => {
      projectState.cameraDirty = true;
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (
      document.visibilityState === 'hidden' &&
      !isFileImportOrPickerActive() &&
      (projectState.dirty || projectState.cameraDirty)
    ) {
      void saveCurrentProject({ silent: true, fast: true });
    }
  });
  window.addEventListener('pagehide', () => {
    if (projectState.dirty || projectState.cameraDirty) {
      void saveCurrentProject({ silent: true, fast: true });
    }
  });
  window.addEventListener('beforeunload', (e) => {
    if (window.__made3dShellDisposing || isFileImportOrPickerActive()) return;
    const hasUnsavedScene = projectState.dirty || projectState.saving;
    if (projectState.dirty || projectState.cameraDirty) {
      void saveCurrentProject({ silent: true, fast: true });
    }
    if (hasUnsavedScene) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  const goToProjects = (e) => {
    if (e && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return;
    e?.preventDefault?.();
    closeAllPopovers();
    closeShaderCodeModal();
    if (edit.active) setEditMode(false);
    if (sculpt.active) setSculptMode(false);
    if (paint.active) setPaintMode(false);
    exitRigWeightPaintOnLeave();
    const needsSave = Boolean(
      projectState.dirty ||
        projectState.cameraDirty ||
        !projectState.currentProject ||
        !projectState.currentProject.thumbnail
    );
    void navigateWithPreload('./index.html', {
      targetKind: 'projects',
      message: needsSave ? 'Guardando vista del proyecto...' : 'Volviendo a proyectos...',
      preloadMessage: 'Verificando orientación y cargando proyectos...',
      nextBootMessage: 'Abriendo gestor de proyectos...',
      beforePreload: needsSave ? () => saveCurrentProject({ silent: true, awaitDeviceSync: true }) : null,
    });
  };

  const btnNavProjects = document.getElementById('btn-nav-projects');
  const btnOpenProjects = document.getElementById('btn-open-projects');
  const btnSaveProject = document.getElementById('btn-save-project');
  const btnSaveProjectAs = document.getElementById('btn-save-project-as');
  const btnQuickSave = document.getElementById('btn-quick-save-project');

  btnNavProjects?.addEventListener('click', goToProjects);
  btnOpenProjects?.addEventListener('click', goToProjects);

  btnQuickSave?.addEventListener('click', async () => {
    await saveCurrentProject({ silent: false });
  });

  btnSaveProject?.addEventListener('click', async () => {
    closeAllPopovers();
    await saveCurrentProject({ silent: false });
  });

  btnSaveProjectAs?.addEventListener('click', async () => {
    closeAllPopovers();
    await saveCurrentProject({ silent: false, asNew: true });
  });
}
