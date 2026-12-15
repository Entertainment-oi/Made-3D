import { resetStudioPreferences } from '../ui/studioPreferences.js';
import {
  LAYOUT_CONFIG_STORAGE_PREFIX,
  resetAllLayoutProfiles,
} from '../ui/layoutConfig.js';
import {
  THEME_STORAGE_KEY,
  APP_ICON_STORAGE_KEY,
  EDITOR_LAYOUT_MODE_KEY,
  DEFAULT_THEME_CONFIG,
  applyThemeToDocument,
} from '../ui/themePreferences.js';
import {
  SAFE_AREA_STORAGE_KEY,
  SCREEN_CORNERS_STORAGE_KEY,
} from '../ui/safeArea.js';
import { TUTORIAL_STORAGE_KEY } from '../ui/tutorial.js';
import {
  STORAGE_PREFS_KEY,
  clearSavedDirectoryHandle,
} from '../deviceStorage.js';
import {
  DISPLAY_MODE_STORAGE_KEY,
  MOBILE_LANDSCAPE_STORAGE_KEY,
  exitImmersiveFullscreen,
  tryUnlockNativeOrientation,
} from '../ui/pwa.js';
import {
  clearAllProjects,
  getStorageSummary,
  formatBytes,
} from '../projectStorage.js';
import { showToast, settingsRuntime } from './state.js';

export const RESET_CATEGORY_KEYS = Object.freeze([
  'studioPrefs',
  'controls',
  'theme',
  'tutorials',
  'displayStorage',
  'projects',
]);

export const DEFAULT_RESET_SELECTION = Object.freeze({
  studioPrefs: true,
  controls: true,
  theme: true,
  tutorials: true,
  displayStorage: false,
  projects: false,
});

export function normalizeResetSelection(raw = {}) {
  const out = {};
  for (const key of RESET_CATEGORY_KEYS) {
    out[key] = raw && key in raw ? Boolean(raw[key]) : Boolean(DEFAULT_RESET_SELECTION[key]);
  }
  return out;
}

function removeKey(storage, key) {
  if (!storage || typeof storage.removeItem !== 'function') return;
  try {
    storage.removeItem(key);
  } catch (_) {
    /* ignore storage errors */
  }
}

export async function performEditorReset(
  selectionInput = DEFAULT_RESET_SELECTION,
  {
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    doc = typeof document !== 'undefined' ? document : null,
    clearProjectsFn = clearAllProjects,
    clearDirectoryHandleFn = clearSavedDirectoryHandle,
  } = {}
) {
  const selection = normalizeResetSelection(selectionInput);
  const resetCategories = [];
  let clearedProjectsCount = 0;
  let deviceFilesRemoved = 0;

  // 1. Borrar proyectos antes de desvincular la carpeta del dispositivo (si ambos están marcados)
  if (selection.projects) {
    const res = await clearProjectsFn({ clearDeviceFolder: true });
    clearedProjectsCount = Math.max(0, Number(res?.clearedCount) || 0);
    deviceFilesRemoved = Math.max(0, Number(res?.deviceFilesRemoved) || 0);
    resetCategories.push('projects');
  }

  // 2. Preferencias del estudio (Gizmo, cámara, snap, motor gráfico)
  if (selection.studioPrefs) {
    resetStudioPreferences(storage);
    resetCategories.push('studioPrefs');
  }

  // 3. Controles personalizados y distribución (Horizontal + Vertical)
  if (selection.controls) {
    resetAllLayoutProfiles('horizontal', storage);
    resetAllLayoutProfiles('vertical', storage);
    removeKey(storage, `${LAYOUT_CONFIG_STORAGE_PREFIX}horizontal`);
    removeKey(storage, `${LAYOUT_CONFIG_STORAGE_PREFIX}vertical`);
    removeKey(storage, EDITOR_LAYOUT_MODE_KEY);
    resetCategories.push('controls');
  }

  // 4. Tema visual y colores
  if (selection.theme) {
    removeKey(storage, THEME_STORAGE_KEY);
    removeKey(storage, APP_ICON_STORAGE_KEY);
    if (doc) {
      applyThemeToDocument(DEFAULT_THEME_CONFIG, doc);
    }
    resetCategories.push('theme');
  }

  // 5. Tutoriales y guía inicial
  if (selection.tutorials) {
    removeKey(storage, TUTORIAL_STORAGE_KEY);
    resetCategories.push('tutorials');
  }

  // 6. Modo de pantalla, orientación, esquinas de pantalla y ubicación de almacenamiento
  if (selection.displayStorage) {
    removeKey(storage, DISPLAY_MODE_STORAGE_KEY);
    removeKey(storage, MOBILE_LANDSCAPE_STORAGE_KEY);
    removeKey(storage, SCREEN_CORNERS_STORAGE_KEY);
    removeKey(storage, SAFE_AREA_STORAGE_KEY);
    removeKey(storage, STORAGE_PREFS_KEY);
    tryUnlockNativeOrientation();
    if (doc?.fullscreenElement) {
      try {
        await exitImmersiveFullscreen();
      } catch (_) {
        /* ignore exit fullscreen errors */
      }
    }
    try {
      await clearDirectoryHandleFn();
    } catch (_) {
      /* ignore handle clear errors */
    }
    resetCategories.push('displayStorage');
  }

  return {
    selection,
    resetCategories,
    clearedProjectsCount,
    deviceFilesRemoved,
  };
}

export function formatResetResultMessage(result) {
  const count = result?.resetCategories?.length || 0;
  if (!count) return 'No se seleccionó ninguna categoría para restablecer.';
  if (result.resetCategories.includes('projects')) {
    const pCount = result.clearedProjectsCount || 0;
    const otherCount = count - 1;
    if (otherCount > 0) {
      return `Editor restablecido y ${pCount} proyecto${pCount === 1 ? '' : 's'} borrado${pCount === 1 ? '' : 's'}.`;
    }
    return pCount > 0
      ? `Se eliminaron ${pCount} proyecto${pCount === 1 ? '' : 's'} guardado${pCount === 1 ? '' : 's'}.`
      : 'No había proyectos guardados para eliminar.';
  }
  if (count >= RESET_CATEGORY_KEYS.length - 1) {
    return 'Ajustes del editor restablecidos a los valores de fábrica.';
  }
  return `Se restablecieron ${count} categoría${count === 1 ? '' : 's'} del editor.`;
}

export function initEditorResetSection({ onAfterReset = null } = {}) {
  const btnOpenModal = document.getElementById('btn-editor-open-reset-modal');
  const modal = document.getElementById('editor-factory-reset-modal');
  const btnClose = document.getElementById('btn-editor-reset-cancel');
  const btnConfirm = document.getElementById('btn-editor-reset-confirm');
  const btnSelectAll = document.getElementById('btn-editor-reset-select-all');
  const btnSelectNone = document.getElementById('btn-editor-reset-select-none');
  const projectsMetaEl = document.getElementById('editor-reset-projects-meta');
  const projectsWarningEl = document.getElementById('editor-reset-projects-warning');

  const confirmModal = document.getElementById('editor-confirm-modal');
  const confirmTitleEl = document.getElementById('editor-confirm-title');
  const confirmMsgEl = document.getElementById('editor-confirm-msg');
  const btnConfirmModalCancel = document.getElementById('btn-editor-confirm-cancel');
  const btnConfirmModalOk = document.getElementById('btn-editor-confirm-ok');

  const checkboxes = Array.from(
    document.querySelectorAll('input[type="checkbox"][data-reset-category]')
  );

  let _cachedProjectSummary = { count: 0, totalBytes: 0 };
  let _awaitingProjectsConfirm = false;
  let _busy = false;

  const getSelectionFromDom = () => {
    const sel = {};
    for (const cb of checkboxes) {
      const key = cb.dataset.resetCategory;
      if (key && RESET_CATEGORY_KEYS.includes(key)) {
        sel[key] = Boolean(cb.checked);
      }
    }
    return normalizeResetSelection(sel);
  };

  const syncModalState = () => {
    const sel = getSelectionFromDom();
    const selectedCount = RESET_CATEGORY_KEYS.filter((k) => sel[k]).length;
    if (projectsWarningEl) {
      projectsWarningEl.hidden = !sel.projects;
    }
    if (btnConfirm) {
      btnConfirm.disabled = _busy || selectedCount === 0;
      btnConfirm.textContent =
        _busy
          ? 'Restableciendo...'
          : selectedCount > 0
            ? `Restablecer selección (${selectedCount})`
            : 'Elige al menos una opción';
    }
    for (const cb of checkboxes) {
      cb.closest('.editor-reset-option')?.classList.toggle('is-selected', Boolean(cb.checked));
    }
  };

  const applyDefaultCheckboxes = () => {
    for (const cb of checkboxes) {
      const key = cb.dataset.resetCategory;
      cb.checked = Boolean(DEFAULT_RESET_SELECTION[key]);
    }
    syncModalState();
  };

  const refreshProjectsMeta = async () => {
    if (!projectsMetaEl) return;
    projectsMetaEl.textContent = 'Comprobando proyectos guardados...';
    try {
      const summary = await getStorageSummary();
      _cachedProjectSummary = summary;
      if (!summary.count) {
        projectsMetaEl.textContent = 'Actualmente no tienes proyectos guardados.';
      } else {
        projectsMetaEl.textContent = `Actualmente tienes ${summary.count} proyecto${summary.count === 1 ? '' : 's'} (${formatBytes(summary.totalBytes)}). Esta acción los borra de forma permanente.`;
      }
    } catch (_) {
      projectsMetaEl.textContent = 'Elimina permanentemente todos los proyectos y escenas guardadas.';
    }
  };

  const closeResetModal = () => {
    if (modal) modal.hidden = true;
  };

  const executeReset = async (selection) => {
    if (_busy) return;
    _busy = true;
    syncModalState();
    try {
      const result = await performEditorReset(selection);
      closeResetModal();

      if (result.resetCategories.includes('theme')) {
        settingsRuntime.syncThemeUI?.();
      }
      if (result.resetCategories.includes('controls')) {
        settingsRuntime.syncEditorLayout?.();
      }
      if (result.resetCategories.includes('displayStorage')) {
        settingsRuntime.syncDisplayMode?.();
        settingsRuntime.syncScreenCorners?.();
        settingsRuntime.refreshStorageStatus?.();
      }
      await onAfterReset?.(result);
      requestAnimationFrame(() => settingsRuntime.syncScrollbars?.());
      showToast(formatResetResultMessage(result));
    } catch (err) {
      showToast(err?.message || 'No se pudo completar el restablecimiento.', true);
    } finally {
      _busy = false;
      syncModalState();
    }
  };

  btnOpenModal?.addEventListener('click', () => {
    applyDefaultCheckboxes();
    if (modal) modal.hidden = false;
    void refreshProjectsMeta();
    requestAnimationFrame(() => settingsRuntime.syncScrollbars?.());
  });

  btnClose?.addEventListener('click', closeResetModal);
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) closeResetModal();
  });

  for (const cb of checkboxes) {
    cb.addEventListener('change', syncModalState);
  }

  btnSelectAll?.addEventListener('click', () => {
    for (const cb of checkboxes) cb.checked = true;
    syncModalState();
  });

  btnSelectNone?.addEventListener('click', () => {
    for (const cb of checkboxes) cb.checked = false;
    syncModalState();
  });

  btnConfirm?.addEventListener('click', () => {
    const sel = getSelectionFromDom();
    const selectedCount = RESET_CATEGORY_KEYS.filter((k) => sel[k]).length;
    if (!selectedCount || _busy) return;

    if (sel.projects && confirmModal) {
      const pCount = _cachedProjectSummary.count;
      const countText =
        pCount > 0
          ? `${pCount} proyecto${pCount === 1 ? '' : 's'} guardado${pCount === 1 ? '' : 's'}`
          : 'todos los proyectos guardados';
      _awaitingProjectsConfirm = true;
      closeResetModal();
      if (confirmTitleEl) confirmTitleEl.textContent = 'Confirmar borrado y restablecimiento';
      if (confirmMsgEl) {
        confirmMsgEl.textContent = `Se eliminarán permanentemente ${countText} del navegador y de la carpeta vinculada (si aplica), además de restablecer el resto de opciones marcadas. ¿Continuar?`;
      }
      if (btnConfirmModalOk) btnConfirmModalOk.textContent = 'Sí, borrar y restablecer';
      confirmModal.hidden = false;
      return;
    }

    void executeReset(sel);
  });

  btnConfirmModalCancel?.addEventListener('click', () => {
    _awaitingProjectsConfirm = false;
  });

  confirmModal?.addEventListener('click', (e) => {
    if (e.target === confirmModal) _awaitingProjectsConfirm = false;
  });

  btnConfirmModalOk?.addEventListener(
    'click',
    () => {
      if (!_awaitingProjectsConfirm) return;
      _awaitingProjectsConfirm = false;
      if (confirmModal) confirmModal.hidden = true;
      const sel = getSelectionFromDom();
      void executeReset(sel);
    },
    true
  );

  applyDefaultCheckboxes();
}
