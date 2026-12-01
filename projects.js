import { bindRangeControls } from './editor/ui/rangeControls.js';
import { bindWebControls } from './editor/ui/webControls.js';
import { bindVirtualKeyboard } from './editor/ui/virtualKeyboard.js';
import { bindScrollbars } from './editor/ui/scrollbars.js';
import {
  isPreloadMode,
  notifyPreloadReady,
  finishPageBoot,
  navigateWithPreload,
  verifyOrientationBeforeSwitch,
} from './editor/ui/pageTransition.js';
import {
  applyThemeToDocument,
  syncThemeAcrossTabs,
} from './editor/ui/themePreferences.js';
import { initPWA } from './editor/ui/pwa.js';
import {
  ui,
  state,
  closeModal,
  closeAllModals,
} from './editor/hub/state.js';
import { renderProjects, refreshProjects } from './editor/hub/cards.js';
import {
  openNewProjectModal,
  handleCreateNewProject,
  handleRenameSubmit,
  handleExportMade3d,
  handleExportGlb,
  handleExportGltf,
  handleConfirmDelete,
} from './editor/hub/modals.js';
import { handleImportFiles } from './editor/hub/importExport.js';

applyThemeToDocument();
syncThemeAcrossTabs();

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

  const triggerImport = () => ui.importInput?.click();
  ui.btnImport?.addEventListener('click', triggerImport);
  ui.btnEmptyImport?.addEventListener('click', triggerImport);

  ui.importInput?.addEventListener('change', (e) => {
    const files = e.target?.files;
    if (files && files.length) void handleImportFiles(files);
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

  window.addEventListener('focus', () => void refreshProjects());
  window.addEventListener('pageshow', () => void refreshProjects());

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

  ui.btnBackStudio?.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const targetHref = ui.btnBackStudio.getAttribute('href') || './studio.html';
    void navigateWithPreload(targetHref, {
      targetKind: 'studio',
      message: 'Abriendo estudio 3D...',
      preloadMessage: 'Verificando orientación y cargando escena...',
      nextBootMessage: 'Abriendo estudio 3D...',
    });
  });

  verifyOrientationBeforeSwitch();
  window.addEventListener('resize', verifyOrientationBeforeSwitch);
  window.addEventListener('orientationchange', verifyOrientationBeforeSwitch);

  applyThemeToDocument();
  syncThemeAcrossTabs();

  bindRangeControls();
  bindWebControls();
  bindVirtualKeyboard();
  bindScrollbars(['.hub-scroll', '.hub-modal-card'], { axis: 'y' });
}

bindEvents();
const _preload = isPreloadMode();
if (!_preload) {
  initPWA();
}
await refreshProjects();
if (_preload) {
  notifyPreloadReady('projects');
} else {
  requestAnimationFrame(() => finishPageBoot());
}
