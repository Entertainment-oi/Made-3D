import { bindRangeControls } from '../editor/ui/rangeControls.js';
import { bindWebControls } from '../editor/ui/webControls.js';
import { initNativeLandscapeGuard } from '../editor/ui/mobileLandscape.js';
import { bindScrollbars } from '../editor/ui/scrollbars.js';
import {
  isPreloadMode,
  notifyPreloadReady,
  finishPageBoot,
  navigateWithPreload,
  verifyOrientationBeforeSwitch,
  settleFullscreenBeforeBoot,
} from '../editor/ui/pageTransition.js';
import {
  bindSafeAreaSync,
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
  initPWA,
  markFilePickerOpen,
  isFileImportOrPickerActive,
} from '../editor/ui/pwa.js';
import { initZoomGuard } from '../editor/ui/zoomGuard.js';
import { ensureInitialStoragePrompt } from '../editor/ui/storagePrompt.js';
import { initProjectsTutorials } from '../editor/ui/tutorial.js';
import {
  ui,
  state,
  showToast,
  closeModal,
  closeAllModals,
} from '../editor/hub/state.js';
import { renderProjects, refreshProjects } from '../editor/hub/cards.js';
import {
  openNewProjectModal,
  handleCreateNewProject,
  handleRenameSubmit,
  handleExportMade3d,
  handleExportGlb,
  handleExportGltf,
  handleConfirmDelete,
} from '../editor/hub/modals.js';
import { handleImportFiles } from '../editor/hub/importExport.js';

applyThemeToDocument();
syncThemeAcrossTabs();
applyLanguageToDocument();
syncLanguageAcrossTabs();

function bindEvents() {
  ui.search?.addEventListener('input', () => {
    state.searchQuery = ui.search.value || '';
    renderProjects();
  });

  ui.sort?.addEventListener('change', () => {
    state.sortBy = ui.sort.value || 'recent';
    renderProjects();
  });

  ui.btnNew?.addEventListener('click', openNewProjectModal);
  ui.btnEmptyNew?.addEventListener('click', openNewProjectModal);

  const triggerImport = () => {
    markFilePickerOpen();
    ui.importInput?.click();
  };
  ui.btnImport?.addEventListener('click', triggerImport);
  ui.btnEmptyImport?.addEventListener('click', triggerImport);

  ui.importInput?.addEventListener('change', async (e) => {
    const input = e.target;
    const files = input?.files ? Array.from(input.files) : [];
    if (!files.length) {
      if (input) input.value = '';
      return;
    }
    try {
      await handleImportFiles(files);
    } finally {
      if (input) input.value = '';
    }
  });

  ui.templateGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('.template-option');
    if (!btn) return;
    state.selectedTemplate = btn.dataset.template || 'cube';
    for (const item of ui.templateGrid.querySelectorAll('.template-option')) {
      item.classList.toggle('is-active', item === btn);
    }
  });

  ui.formNew?.addEventListener('submit', (e) => void handleCreateNewProject(e));
  ui.formRename?.addEventListener('submit', (e) => void handleRenameSubmit(e));
  ui.btnExportMade3d?.addEventListener('click', () => void handleExportMade3d());
  ui.btnExportGlb?.addEventListener('click', () => void handleExportGlb());
  ui.btnExportGltf?.addEventListener('click', () => void handleExportGltf());
  ui.btnConfirmDelete?.addEventListener('click', () => void handleConfirmDelete());

  // Cerrar modales con botón, clic fuera o Escape
  for (const closeBtn of document.querySelectorAll('[data-close-modal]')) {
    closeBtn.addEventListener('click', () => {
      const id = closeBtn.getAttribute('data-close-modal');
      closeModal(document.getElementById(id));
      state.targetProjectId = null;
    });
  }

  for (const modalEl of [ui.modalNew, ui.modalRename, ui.modalExport, ui.modalDelete]) {
    modalEl?.addEventListener('click', (e) => {
      if (e.target === modalEl) closeAllModals();
    });
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllModals();
  });

  // Arrastrar y soltar en toda la página
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth++;
    if (ui.dropOverlay) ui.dropOverlay.hidden = false;
  });

  window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });

  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0 && ui.dropOverlay) ui.dropOverlay.hidden = true;
  });

  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    if (ui.dropOverlay) ui.dropOverlay.hidden = true;
    const files = e.dataTransfer?.files;
    if (files && files.length) void handleImportFiles(files);
  });

  let _scrollbarHandles = [];
  const syncAllScrollbars = () => {
    for (const h of _scrollbarHandles) h?.sync?.();
  };

  const projectsTutorials = !isPreloadMode()
    ? initProjectsTutorials({
        triggerBtn: document.getElementById('btn-hub-tutorial'),
      })
    : null;

  const syncInitialPrompts = () => {
    if (isPreloadMode()) return;
    const cornersModal = ensureScreenCornersPrompt({
      onChange: () => requestAnimationFrame(syncAllScrollbars),
      onSelect: () => syncInitialPrompts(),
    });
    if (cornersModal) return;
    const storageModal = ensureInitialStoragePrompt({
      onSelect: async (res) => {
        if (res?.mode === 'folder') {
          await refreshProjects();
          const folderLabel = res.folderName ? `"${res.folderName}"` : 'del dispositivo';
          showToast(`Carpeta ${folderLabel} conectada con proyectos/, controles/, exportaciones/ y Mis cosas/.`);
        } else {
          showToast('Guardado en el navegador activado.');
        }
        requestAnimationFrame(syncAllScrollbars);
        projectsTutorials?.maybeShowWelcome();
      },
    });
    if (storageModal) return;
    projectsTutorials?.maybeShowWelcome();
  };

  let lastReturnResyncAt = 0;
  const resyncOnReturn = (ev) => {
    if (typeof window !== 'undefined' && window.__MADE3D_SHELL_HOST__) return;
    const now = Date.now();
    if (!ev?.persisted && now - lastReturnResyncAt < 200) return;
    lastReturnResyncAt = now;
    dragDepth = 0;
    if (ui.dropOverlay) ui.dropOverlay.hidden = true;
    verifyOrientationBeforeSwitch();
    applyThemeToDocument();
    applyLanguageToDocument();
    if (!state.busy && !isFileImportOrPickerActive()) {
      syncInitialPrompts();
      void refreshProjects();
    }
    if (ev && ev.persisted) {
      finishPageBoot({ immediate: true });
    }
    requestAnimationFrame(syncAllScrollbars);
  };

  window.addEventListener('focus', resyncOnReturn);
  window.addEventListener('pageshow', resyncOnReturn);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      resyncOnReturn();
    }
  });

  ui.btnHubSettings?.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const targetHref = ui.btnHubSettings.getAttribute('href') || './settings.html';
    void navigateWithPreload(targetHref, {
      targetKind: 'settings',
      message: 'Abriendo configuración...',
      preloadMessage: 'Verificando orientación y cargando configuración...',
      nextBootMessage: 'Abriendo configuración...',
    });
  });

  verifyOrientationBeforeSwitch();
  bindSafeAreaSync(() => requestAnimationFrame(syncAllScrollbars));
  const handleViewportSync = () => {
    verifyOrientationBeforeSwitch();
    requestAnimationFrame(syncAllScrollbars);
  };
  window.addEventListener('resize', handleViewportSync);
  window.addEventListener('orientationchange', handleViewportSync);
  window.visualViewport?.addEventListener?.('resize', handleViewportSync);
  window.addEventListener('storage', (e) => {
    if (
      !e ||
      !e.key ||
      e.key === SAFE_AREA_STORAGE_KEY ||
      e.key === SCREEN_CORNERS_STORAGE_KEY
    ) {
      handleViewportSync();
    }
  });
  if (typeof MutationObserver === 'function' && document.documentElement) {
    const docObs = new MutationObserver(() => requestAnimationFrame(syncAllScrollbars));
    docObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }

  applyThemeToDocument();
  syncThemeAcrossTabs();

  bindRangeControls();
  bindWebControls();
  _scrollbarHandles = bindScrollbars(['.hub-scroll', '.hub-modal-card'], { axis: 'y' });
  return syncInitialPrompts;
}

const syncInitialPrompts = bindEvents();
const _preload = isPreloadMode();
if (!_preload) {
  try {
    initZoomGuard();
  } catch (_) {}
  try {
    initPWA();
  } catch (_) {}
  try {
    initNativeLandscapeGuard();
  } catch (_) {}
}

try {
  const refreshRace =
    typeof setTimeout === 'function'
      ? new Promise((resolve) => {
          const t = setTimeout(() => resolve('timeout'), 5000);
          t?.unref?.();
          Promise.resolve(refreshProjects()).then(
            () => {
              clearTimeout(t);
              resolve('ok');
            },
            () => {
              clearTimeout(t);
              resolve('err');
            }
          );
        })
      : refreshProjects();
  await refreshRace;
} catch (_) {
  try {
    renderProjects();
  } catch (__) {}
}

if (_preload) {
  notifyPreloadReady('projects');
} else {
  try {
    await settleFullscreenBeforeBoot();
  } catch (_) {}
  try {
    syncInitialPrompts();
  } catch (_) {}
  let bootFinished = false;
  let bootFallbackTimer = 0;
  const completeBoot = () => {
    if (bootFinished) return;
    bootFinished = true;
    if (bootFallbackTimer && typeof clearTimeout === 'function') {
      clearTimeout(bootFallbackTimer);
      bootFallbackTimer = 0;
    }
    finishPageBoot();
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(completeBoot);
  }
  if (typeof setTimeout === 'function') {
    bootFallbackTimer = setTimeout(completeBoot, 140);
    bootFallbackTimer?.unref?.();
  }
  if (typeof requestAnimationFrame !== 'function' && typeof setTimeout !== 'function') {
    completeBoot();
  }
}
