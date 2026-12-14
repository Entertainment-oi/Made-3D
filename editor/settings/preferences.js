import { isMobilePhoneDevice } from '../../made3d.module.js';
import { createMobileLandscapeController } from '../ui/mobileLandscape.js';
import {
  readScreenCornersPreference,
  writeScreenCornersPreference,
  syncSafeAreaInsets,
} from '../ui/safeArea.js';
import {
  DISPLAY_MODE_STORAGE_KEY,
  readDisplayModePreference,
  applyDisplayModePreference,
  isFullscreenSupported,
  isNativeDisplayFullscreen,
  getShellHostWindow,
  getShellHostDocument,
} from '../ui/pwa.js';
import { readLayoutProfiles } from '../ui/layoutConfig.js';
import {
  listProjects,
  saveProject,
  formatRelativeTime,
} from '../projectStorage.js';
import {
  listMyThings,
  saveMyThing,
} from '../myThingsStorage.js';
import {
  REQUIRED_STORAGE_FOLDERS,
  readStoragePreferences,
  writeStoragePreferences,
  syncStoragePreferencesAcrossTabs,
  getDeviceFolderCapability,
  isDeviceFolderSupported,
  getDeviceStorageStatus,
  pickDeviceFolderAndPrepare,
  syncAllExistingToDeviceFolder,
} from '../deviceStorage.js';
import {
  readLanguagePreference,
  writeLanguagePreference,
  getLanguageLabel,
  tSettings,
  applyLanguageToDocument,
  syncLanguageAcrossTabs,
} from '../ui/languagePreferences.js';
import {
  readLearnedWords,
  readBlockedWords,
  learnKeyboardWord,
  removeLearnedWord,
  clearLearnedWords,
  clearBlockedWords,
  syncKeyboardDictionaryAcrossTabs,
} from '../ui/virtualKeyboardDictionary.js';
import { showToast, settingsRuntime } from './state.js';

export function initOrientationSection() {
  return createMobileLandscapeController({
    btnVertical: document.getElementById('btn-pref-orient-vertical'),
    btnHorizontal: document.getElementById('btn-pref-orient-horizontal'),
    stateLabel: document.getElementById('pref-orient-state'),
    deviceHintEl: document.getElementById('pref-orient-hint'),
    modal: document.getElementById('mobile-rotate-modal'),
    countdownEl: document.getElementById('mobile-rotate-countdown'),
    btnNow: document.getElementById('btn-mobile-rotate-now'),
    btnCancel: document.getElementById('btn-mobile-rotate-cancel'),
    onSyncLayout: () => {
      requestAnimationFrame(() => {
        if (settingsRuntime.activeSection === 'tema') settingsRuntime.renderThemeWheel();
        settingsRuntime.syncScrollbars();
      });
    },
    onStatus: (msg) => showToast(msg),
  });
}

export function initDisplayModeSection() {
  const stateBadge = document.getElementById('pref-display-state');
  const btnNormal = document.getElementById('btn-pref-display-normal');
  const btnFullscreen = document.getElementById('btn-pref-display-fullscreen');
  const hintEl = document.getElementById('pref-display-hint');

  const getIsActiveFullscreen = () => {
    const targetWin =
      getShellHostWindow(typeof window !== 'undefined' ? window : null) ||
      (typeof window !== 'undefined' ? window : null);
    const targetDoc =
      getShellHostDocument(typeof window !== 'undefined' ? window : null) ||
      (typeof document !== 'undefined' ? document : null);
    return Boolean(targetDoc?.fullscreenElement || isNativeDisplayFullscreen(targetWin));
  };

  const syncUI = () => {
    const pref = readDisplayModePreference();
    const isFsPref = pref === 'fullscreen';
    const supported = isFullscreenSupported();
    const activeFs = getIsActiveFullscreen();

    if (btnNormal) {
      btnNormal.classList.toggle('is-active', !isFsPref);
      btnNormal.setAttribute('aria-pressed', !isFsPref ? 'true' : 'false');
    }
    if (btnFullscreen) {
      btnFullscreen.classList.toggle('is-active', isFsPref);
      btnFullscreen.setAttribute('aria-pressed', isFsPref ? 'true' : 'false');
    }
    if (stateBadge) {
      stateBadge.textContent = isFsPref ? 'Pantalla completa' : 'Normal';
    }
    if (hintEl) {
      if (!isFsPref) {
        hintEl.textContent =
          'En modo normal no aparece el aviso de pantalla completa de Google Chrome. Si prefieres ocultar la barra del navegador, activa Pantalla completa.';
      } else if (!supported && !activeFs) {
        hintEl.textContent =
          'Preferencia guardada en Pantalla completa, aunque este navegador no permite activarla directamente (puedes instalar la app para usarla sin barras).';
      } else if (activeFs) {
        hintEl.textContent =
          'Pantalla completa activa: se oculta la barra del navegador en el Gestor, Configuración y el Estudio.';
      } else {
        hintEl.textContent =
          'Preferencia en Pantalla completa: toca de nuevo "Pantalla completa" o cualquier sección para activarla ahora.';
      }
    }
  };

  const handleSelect = async (mode) => {
    const res = await applyDisplayModePreference(mode, { fromUserClick: true });
    syncSafeAreaInsets();
    syncUI();
    if (res.mode === 'fullscreen') {
      if (res.active) {
        showToast('Pantalla completa activada.');
      } else if (!res.supported) {
        showToast('Este navegador no permite pantalla completa directa.', true);
      } else {
        showToast('Preferencia guardada en Pantalla completa.');
      }
    } else {
      showToast('Modo de pantalla cambiado a Normal.');
    }
    requestAnimationFrame(() => settingsRuntime.syncScrollbars());
  };

  btnNormal?.addEventListener('click', () => {
    void handleSelect('normal');
  });
  btnFullscreen?.addEventListener('click', () => {
    void handleSelect('fullscreen');
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('fullscreenchange', syncUI);
    const hostDoc = getShellHostDocument(typeof window !== 'undefined' ? window : null);
    if (hostDoc && hostDoc !== document) {
      hostDoc.addEventListener('fullscreenchange', syncUI);
    }
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => {
      if (!e || !e.key || e.key === DISPLAY_MODE_STORAGE_KEY) {
        syncUI();
      }
    });
  }

  settingsRuntime.syncDisplayMode = syncUI;
  syncUI();
  return { syncUI };
}

export function initScreenCornersSection() {
  const stateBadge = document.getElementById('pref-corners-state');
  const btnRounded = document.getElementById('btn-pref-corners-rounded');
  const btnSquare = document.getElementById('btn-pref-corners-square');
  const hintEl = document.getElementById('pref-corners-hint');

  const syncUI = () => {
    const isPhone = isMobilePhoneDevice();
    const pref = readScreenCornersPreference();

    if (btnRounded) {
      btnRounded.disabled = !isPhone;
      btnRounded.classList.toggle('is-active', isPhone && pref === 'rounded');
      btnRounded.setAttribute('aria-pressed', isPhone && pref === 'rounded' ? 'true' : 'false');
    }
    if (btnSquare) {
      btnSquare.disabled = !isPhone;
      btnSquare.classList.toggle('is-active', isPhone && pref === 'square');
      btnSquare.setAttribute('aria-pressed', isPhone && pref === 'square' ? 'true' : 'false');
    }
    if (stateBadge) {
      if (!isPhone) {
        stateBadge.textContent = 'Solo teléfono';
      } else if (pref === 'rounded') {
        stateBadge.textContent = 'Redondeadas';
      } else if (pref === 'square') {
        stateBadge.textContent = 'Cuadradas';
      } else {
        stateBadge.textContent = 'Sin definir';
      }
    }
    if (hintEl) {
      if (!isPhone) {
        hintEl.textContent =
          'Esta opción aplica únicamente en teléfonos móviles con pantalla redondeada o cuadrada.';
      } else if (pref === 'rounded') {
        hintEl.textContent =
          'Seguro activo: se aplican márgenes extra en las esquinas en el Gestor, el Estudio y Configuración.';
      } else if (pref === 'square') {
        hintEl.textContent =
          'Sin margen extra: la interfaz aprovecha hasta el borde estándar de la pantalla.';
      } else {
        hintEl.textContent =
          'Elige si tu teléfono tiene esquinas redondeadas o cuadradas para guardar esta preferencia en toda la app.';
      }
    }
  };

  const handleSelect = (choice) => {
    if (!isMobilePhoneDevice()) return;
    const saved = writeScreenCornersPreference(choice);
    syncSafeAreaInsets({ isPhoneOverride: true });
    syncUI();
    showToast(
      saved === 'rounded'
        ? 'Esquinas redondeadas guardadas: margen de seguridad activado.'
        : 'Esquinas cuadradas guardadas: margen estándar activado.'
    );
    requestAnimationFrame(() => settingsRuntime.syncScrollbars());
  };

  btnRounded?.addEventListener('click', () => handleSelect('rounded'));
  btnSquare?.addEventListener('click', () => handleSelect('square'));

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', syncUI);
    window.addEventListener('orientationchange', syncUI);
    window.matchMedia?.('(pointer: coarse)')?.addEventListener?.('change', syncUI);
  }

  settingsRuntime.syncScreenCorners = syncUI;
  syncUI();
  return { syncUI };
}

export function initStorageSection() {
  const badgeEl = document.getElementById('pref-storage-badge');
  const btnBrowser = document.getElementById('btn-storage-mode-browser');
  const btnFolder = document.getElementById('btn-storage-mode-folder');
  const hintEl = document.getElementById('pref-storage-hint');

  const folderCard = document.getElementById('pref-storage-folder-card');
  const folderTitleEl = document.getElementById('pref-storage-folder-title');
  const folderSubtitleEl = document.getElementById('pref-storage-folder-subtitle');
  const permBadgeEl = document.getElementById('pref-storage-perm-badge');
  const btnPickFolder = document.getElementById('btn-storage-pick-folder');
  const btnPickLabel = document.getElementById('btn-storage-pick-label');
  const btnOpenStandalone = document.getElementById('btn-storage-open-standalone');
  const btnCopyUrl = document.getElementById('btn-storage-copy-url');
  const btnReauth = document.getElementById('btn-storage-reauth');
  const btnSync = document.getElementById('btn-storage-sync');
  const syncNoteEl = document.getElementById('pref-storage-sync-note');

  const subfolderPills = {
    proyectos: document.getElementById('pref-sub-status-proyectos'),
    controles: document.getElementById('pref-sub-status-controles'),
    exportaciones: document.getElementById('pref-sub-status-exportaciones'),
    'Mis cosas': document.getElementById('pref-sub-status-miscosas'),
  };

  let _busy = false;
  let _lastStatus = null;

  if (btnOpenStandalone && typeof window !== 'undefined') {
    try {
      const standaloneUrl = new URL('./settings.html', window.location.href);
      standaloneUrl.searchParams.set('section', 'preferencias');
      standaloneUrl.searchParams.set('pref', 'almacenamiento');
      btnOpenStandalone.href = standaloneUrl.toString();
    } catch (_) {}
  }

  function renderSubfolderPill(el, status, hasFolder) {
    if (!el) return;
    el.classList.remove('is-ok', 'is-created', 'is-error');
    if (!hasFolder) {
      el.textContent = 'Pendiente';
      return;
    }
    if (status === 'existing') {
      el.textContent = 'Existente';
      el.classList.add('is-ok');
    } else if (status === 'created') {
      el.textContent = 'Creada';
      el.classList.add('is-created');
    } else if (status === 'error') {
      el.textContent = 'Error';
      el.classList.add('is-error');
    } else {
      el.textContent = 'Pendiente';
    }
  }

  function renderStorageUI(status) {
    _lastStatus = status;
    const prefs = status?.prefs || readStoragePreferences();
    const isFolderMode = prefs.mode === 'folder';
    const supported = Boolean(status?.supported ?? isDeviceFolderSupported());
    const blockedByIframe = Boolean(status?.blockedByIframe);
    const hasPickerApi = status?.hasPickerApi !== undefined ? Boolean(status.hasPickerApi) : supported;
    const canOpenStandaloneForPicker = blockedByIframe && hasPickerApi;
    const hasHandle = Boolean(status?.hasHandle);
    const permission = status?.permission || 'unavailable';
    const folderName = prefs.folderName || status?.handle?.name || '';

    btnBrowser?.classList.toggle('is-active', !isFolderMode);
    btnBrowser?.setAttribute('aria-pressed', isFolderMode ? 'false' : 'true');
    btnFolder?.classList.toggle('is-active', isFolderMode);
    btnFolder?.setAttribute('aria-pressed', isFolderMode ? 'true' : 'false');

    if (badgeEl) {
      badgeEl.textContent = isFolderMode
        ? folderName
          ? `Carpeta · ${folderName}`
          : blockedByIframe
            ? 'Vista embebida'
            : 'Carpeta local'
        : 'Navegador';
    }

    if (hintEl) {
      if (!isFolderMode) {
        hintEl.textContent =
          'Tus proyectos, controles y Mis cosas se guardan internamente en el navegador y las exportaciones se descargan normal. Se recomienda usar una carpeta del dispositivo para respaldarlos en proyectos/, controles/, exportaciones/ y Mis cosas/.';
      } else if (canOpenStandaloneForPicker) {
        hintEl.textContent =
          'El navegador bloquea el selector de carpetas cuando la web está dentro de una vista embebida (iframe). Ábrela en una pestaña nueva para elegir una carpeta del dispositivo, o sigue usando el guardado en el navegador.';
      } else if (!supported) {
        hintEl.textContent =
          'Este navegador no permite seleccionar carpetas locales del dispositivo. Se mantendrá el guardado seguro en el navegador hasta que uses un navegador compatible.';
      } else {
        hintEl.textContent =
          'Los proyectos, controles, exportaciones y Mis cosas se guardan organizados en proyectos/, controles/, exportaciones/ y Mis cosas/.';
      }
    }

    if (folderCard) {
      folderCard.hidden = !isFolderMode;
    }

    if (folderTitleEl) {
      folderTitleEl.textContent = folderName
        ? `Carpeta: ${folderName}`
        : 'Carpeta del dispositivo';
    }
    if (folderSubtitleEl) {
      if (canOpenStandaloneForPicker) {
        folderSubtitleEl.textContent =
          'Por seguridad del navegador, las vistas embebidas (iframe) no pueden abrir el selector de carpetas. Pulsa "Abrir en pestaña nueva" para elegir tu carpeta directamente.';
      } else if (!supported) {
        folderSubtitleEl.textContent =
          'La API de acceso a carpetas del sistema no está disponible en este navegador o vista embebida.';
      } else if (hasHandle && permission === 'granted') {
        folderSubtitleEl.textContent =
          'Carpeta conectada. Las subcarpetas se verifican y actualizan automáticamente al guardar o exportar.';
      } else if (hasHandle && permission === 'prompt') {
        folderSubtitleEl.textContent =
          'Carpeta vinculada, pero el navegador requiere confirmar el permiso de escritura tras recargar.';
      } else {
        folderSubtitleEl.textContent =
          'Elige una carpeta de tu dispositivo. Si faltan proyectos/, controles/, exportaciones/ o Mis cosas/, se crearán automáticamente.';
      }
    }

    if (permBadgeEl) {
      if (blockedByIframe) permBadgeEl.textContent = 'Vista embebida';
      else if (!supported) permBadgeEl.textContent = 'No compatible';
      else if (!hasHandle) permBadgeEl.textContent = 'Sin carpeta';
      else if (permission === 'granted') permBadgeEl.textContent = 'Permiso activo';
      else if (permission === 'prompt') permBadgeEl.textContent = 'Requiere permiso';
      else permBadgeEl.textContent = 'Permiso denegado';
    }

    if (btnPickFolder) {
      btnPickFolder.hidden = canOpenStandaloneForPicker;
      btnPickFolder.disabled = !supported || _busy;
    }
    if (btnPickLabel) {
      btnPickLabel.textContent = hasHandle ? 'Cambiar carpeta' : 'Elegir carpeta';
    }
    if (btnOpenStandalone) {
      btnOpenStandalone.hidden = !canOpenStandaloneForPicker;
    }
    if (btnCopyUrl) {
      btnCopyUrl.hidden = !canOpenStandaloneForPicker;
    }
    if (btnReauth) {
      btnReauth.hidden = !supported || !hasHandle || permission === 'granted';
      btnReauth.disabled = _busy;
    }
    if (btnSync) {
      btnSync.hidden = !supported || !hasHandle || permission !== 'granted';
      btnSync.disabled = _busy;
    }

    const readySubfolders = hasHandle && permission === 'granted';
    for (const folder of REQUIRED_STORAGE_FOLDERS) {
      const st = status?.inspected?.statuses?.[folder] || prefs.subfolderStatuses?.[folder] || 'pending';
      renderSubfolderPill(subfolderPills[folder], st, readySubfolders || Boolean(folderName && prefs.subfolders?.[folder]));
    }

    if (syncNoteEl) {
      if (prefs.lastSyncAt > 0 && isFolderMode) {
        syncNoteEl.hidden = false;
        syncNoteEl.textContent = `Última sincronización: ${formatRelativeTime(prefs.lastSyncAt)}.`;
      } else {
        syncNoteEl.hidden = true;
      }
    }

    requestAnimationFrame(() => settingsRuntime.syncScrollbars());
  }

  async function refreshStorageStatus({ requestPermission = false } = {}) {
    const status = await getDeviceStorageStatus({ requestPermission });
    renderStorageUI(status);
    return status;
  }

  async function runSyncWithHandle(handle, { requestPermission = false } = {}) {
    return syncAllExistingToDeviceFolder({
      rootHandle: handle,
      requestPermission,
      listProjectsFn: listProjects,
      importProjectFn: (proj) => saveProject(proj, { skipDeviceSync: true }),
      listMyThingsFn: listMyThings,
      importMyThingFn: (item) => saveMyThing(item, { skipDeviceSync: true }),
      readLayoutProfilesFn: (mode) => readLayoutProfiles(mode),
    });
  }

  async function pickFolderAndSync() {
    if (_busy) return;
    _busy = true;
    renderStorageUI(_lastStatus);
    try {
      const picked = await pickDeviceFolderAndPrepare();
      if (picked.unsupported) {
        await refreshStorageStatus();
        showToast(
          picked.error || 'Este navegador no soporta elegir carpetas.',
          true,
          picked.blockedByIframe ? 3600 : 2600
        );
        return;
      }
      if (picked.cancelled) {
        await refreshStorageStatus();
        showToast('No se seleccionó ninguna carpeta.');
        return;
      }
      if (!picked.ok && picked.error) {
        await refreshStorageStatus();
        showToast(picked.error, true);
        return;
      }

      const synced = await runSyncWithHandle(picked.handle, { requestPermission: false });
      await refreshStorageStatus();

      const createdNote =
        picked.created && picked.created.length
          ? `Carpetas creadas: ${picked.created.join(', ')}. `
          : 'Carpetas listas. ';
      if (synced.ok) {
        showToast(`${createdNote}${synced.writtenProjects} proyecto(s), ${synced.writtenMyThings || 0} de Mis cosas y controles sincronizados.`);
      } else {
        showToast(createdNote + 'Carpeta conectada.', false);
      }
    } catch (err) {
      showToast(`Error al configurar carpeta: ${err?.message || err}`, true);
    } finally {
      _busy = false;
      await refreshStorageStatus();
    }
  }

  btnBrowser?.addEventListener('click', async () => {
    writeStoragePreferences({ mode: 'browser' });
    await refreshStorageStatus();
    showToast('Almacenamiento cambiado a En el navegador.');
  });

  btnFolder?.addEventListener('click', async () => {
    if (_busy) return;
    const capability = getDeviceFolderCapability();
    if (!capability.supported) {
      writeStoragePreferences({ mode: 'folder' });
      await refreshStorageStatus();
      settingsRuntime.openAccordionItem?.('pref-almacenamiento', 'folder');
      showToast(
        capability.blockedByIframe && capability.hasPickerApi
          ? 'Las vistas embebidas bloquean elegir carpetas. Pulsa "Abrir en pestaña nueva".'
          : 'Este navegador no permite elegir carpetas locales.',
        true,
        3600
      );
      return;
    }

    if (!_lastStatus?.hasHandle) {
      writeStoragePreferences({ mode: 'folder' });
      settingsRuntime.openAccordionItem?.('pref-almacenamiento', 'folder');
      await pickFolderAndSync();
      return;
    }

    writeStoragePreferences({ mode: 'folder' });
    settingsRuntime.openAccordionItem?.('pref-almacenamiento', 'folder');
    const granted = await getDeviceStorageStatus({ requestPermission: true });
    if (granted.permission === 'granted' && granted.handle) {
      const synced = await runSyncWithHandle(granted.handle, { requestPermission: false });
      await refreshStorageStatus();
      if (synced.ok) {
        showToast(`Carpeta "${granted.prefs.folderName}" activa y sincronizada.`);
        return;
      }
    }
    await refreshStorageStatus();
  });

  btnPickFolder?.addEventListener('click', () => {
    void pickFolderAndSync();
  });

  btnCopyUrl?.addEventListener('click', async () => {
    const url = btnOpenStandalone?.href || window.location.href;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        showToast('Enlace copiado. Ábrelo en una pestaña nueva del navegador.');
        return;
      }
    } catch (_) {}
    showToast(`Abre este enlace en tu navegador: ${url}`, false, 6000);
  });

  btnReauth?.addEventListener('click', async () => {
    if (_busy) return;
    _busy = true;
    try {
      const status = await getDeviceStorageStatus({ requestPermission: true });
      if (status.permission === 'granted' && status.handle) {
        const synced = await runSyncWithHandle(status.handle, { requestPermission: false });
        await refreshStorageStatus();
        showToast(
          synced.ok
            ? `Acceso autorizado. ${synced.writtenProjects} proyecto(s) sincronizado(s).`
            : 'Acceso a carpeta autorizado.'
        );
      } else {
        await refreshStorageStatus();
        showToast('No se obtuvo permiso para escribir en la carpeta.', true);
      }
    } finally {
      _busy = false;
      await refreshStorageStatus();
    }
  });

  btnSync?.addEventListener('click', async () => {
    if (_busy) return;
    _busy = true;
    renderStorageUI(_lastStatus);
    try {
      const synced = await syncAllExistingToDeviceFolder({
        requestPermission: true,
        listProjectsFn: listProjects,
        importProjectFn: (proj) => saveProject(proj, { skipDeviceSync: true }),
        listMyThingsFn: listMyThings,
        importMyThingFn: (item) => saveMyThing(item, { skipDeviceSync: true }),
        readLayoutProfilesFn: (mode) => readLayoutProfiles(mode),
      });
      await refreshStorageStatus();
      if (!synced.ok) {
        showToast(synced.error || 'No se pudo sincronizar la carpeta.', true);
        return;
      }
      const createdInfo =
        synced.created && synced.created.length
          ? ` Se crearon: ${synced.created.join(', ')}.`
          : '';
      showToast(
        `Sincronizado (${synced.writtenProjects} proyectos, ${synced.writtenMyThings || 0} Mis cosas, ${synced.writtenControls} perfiles).${createdInfo}`
      );
    } finally {
      _busy = false;
      await refreshStorageStatus();
    }
  });

  settingsRuntime.refreshStorageStatus = () => {
    void refreshStorageStatus();
  };

  syncStoragePreferencesAcrossTabs(() => {
    void refreshStorageStatus();
  });

  void refreshStorageStatus();
}

export function initLanguageSection() {
  const badgeEl = document.getElementById('pref-lang-state');
  const btnEs = document.getElementById('btn-pref-lang-es');
  const btnEn = document.getElementById('btn-pref-lang-en');

  const syncUI = (langOverride = null) => {
    const lang = langOverride ? applyLanguageToDocument(langOverride) : applyLanguageToDocument(readLanguagePreference());
    const isEn = lang === 'en';
    if (btnEs) {
      btnEs.classList.toggle('is-active', !isEn);
      btnEs.setAttribute('aria-pressed', !isEn ? 'true' : 'false');
    }
    if (btnEn) {
      btnEn.classList.toggle('is-active', isEn);
      btnEn.setAttribute('aria-pressed', isEn ? 'true' : 'false');
    }
    if (badgeEl) {
      badgeEl.textContent = getLanguageLabel(lang);
    }
  };

  const selectLanguage = (lang) => {
    const saved = writeLanguagePreference(lang);
    syncUI(saved);
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('made3d:languagechange', { detail: { language: saved } }));
    }
    showToast(tSettings('toast.langChanged', saved));
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => settingsRuntime.syncScrollbars());
    }
  };

  btnEs?.addEventListener('click', () => selectLanguage('es'));
  btnEn?.addEventListener('click', () => selectLanguage('en'));

  settingsRuntime.syncLanguage = () => syncUI();
  syncLanguageAcrossTabs((next) => syncUI(next));
  syncUI();
  return { syncUI };
}

export function initKeyboardDictionarySection() {
  const countEl = document.getElementById('pref-vk-words-count');
  const formEl = document.getElementById('pref-vk-add-form');
  const inputEl = document.getElementById('pref-vk-word-input');
  const listEl = document.getElementById('pref-vk-words-list');
  const emptyEl = document.getElementById('pref-vk-words-empty');
  const clearBtn = document.getElementById('btn-pref-vk-clear');
  const unblockBtn = document.getElementById('btn-pref-vk-unblock');

  const render = () => {
    const entries = readLearnedWords();
    const blocked = readBlockedWords();
    const isEn = readLanguagePreference() === 'en';

    if (countEl) {
      const n = entries.length;
      countEl.textContent = isEn
        ? `${n} ${n === 1 ? 'word' : 'words'}`
        : `${n} ${n === 1 ? 'palabra' : 'palabras'}`;
    }

    if (listEl) {
      listEl.innerHTML = '';
      listEl.hidden = entries.length === 0;
      for (const entry of entries) {
        const chip = document.createElement('div');
        chip.className = 'pref-vk-word-chip';
        chip.setAttribute('role', 'listitem');
        chip.dataset.vkWordNorm = entry.norm;

        const wordSpan = document.createElement('strong');
        wordSpan.textContent = entry.word;

        const metaSpan = document.createElement('small');
        if (entry.source === 'manual') {
          metaSpan.textContent = entry.count > 1 ? `Manual · ×${entry.count}` : 'Manual';
        } else {
          metaSpan.textContent = `×${entry.count}`;
        }

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'pref-vk-word-remove';
        rmBtn.textContent = '✕';
        rmBtn.setAttribute(
          'aria-label',
          isEn ? `Remove word ${entry.word}` : `Eliminar palabra ${entry.word}`
        );
        rmBtn.title = isEn ? 'Remove word' : 'Eliminar palabra';
        rmBtn.addEventListener('click', () => {
          removeLearnedWord(entry.norm);
          render();
          showToast(
            isEn
              ? `Removed "${entry.word}" from the keyboard dictionary.`
              : `Palabra "${entry.word}" eliminada del teclado.`
          );
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => settingsRuntime.syncScrollbars());
          }
        });

        chip.append(wordSpan, metaSpan, rmBtn);
        listEl.appendChild(chip);
      }
    }

    if (emptyEl) {
      emptyEl.hidden = entries.length > 0;
    }

    if (clearBtn) {
      clearBtn.hidden = entries.length === 0;
    }

    if (unblockBtn) {
      unblockBtn.hidden = blocked.length === 0;
      unblockBtn.textContent = isEn
        ? `Restore hidden (${blocked.length})`
        : `Restaurar ocultas (${blocked.length})`;
    }
  };

  formEl?.addEventListener('submit', (e) => {
    e.preventDefault();
    const isEn = readLanguagePreference() === 'en';
    const raw = String(inputEl?.value || '').trim();
    if (!raw) return;

    const res = learnKeyboardWord(raw, { source: 'manual', forceUnblock: true });
    if (!res.ok) {
      showToast(
        isEn
          ? 'Enter a single valid word with at least 2 letters.'
          : 'Escribe una palabra válida de al menos 2 letras y sin espacios.',
        true
      );
      return;
    }

    if (inputEl) inputEl.value = '';
    render();
    showToast(
      isEn
        ? `Saved "${res.entry.word}" to the keyboard dictionary.`
        : `Palabra "${res.entry.word}" guardada en el teclado.`
    );
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => settingsRuntime.syncScrollbars());
    }
  });

  clearBtn?.addEventListener('click', () => {
    const isEn = readLanguagePreference() === 'en';
    clearLearnedWords();
    render();
    showToast(
      isEn ? 'Learned keyboard words cleared.' : 'Se borraron las palabras aprendidas del teclado.'
    );
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => settingsRuntime.syncScrollbars());
    }
  });

  unblockBtn?.addEventListener('click', () => {
    const isEn = readLanguagePreference() === 'en';
    clearBlockedWords();
    render();
    showToast(
      isEn ? 'Hidden suggestions restored.' : 'Se restauraron las sugerencias ocultas.'
    );
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => settingsRuntime.syncScrollbars());
    }
  });

  settingsRuntime.syncKeyboardDictionary = () => render();
  syncKeyboardDictionaryAcrossTabs(() => render());
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('made3d:languagechange', render);
  }
  render();
  return { render };
}

