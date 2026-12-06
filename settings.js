import {
  PAINT_DEFAULT_PALETTE,
  parseHexColor,
  rgbToHex,
  hexToHsv,
  hsvToHex,
  generateColorWheelBuffer,
  polarPointOnColorWheel,
  sampleColorWheelPoint,
} from './src/modules/paint.js';
import {
  VERSION,
  clientToLocalPoint,
  isMobilePhoneDevice,
} from './made3d.module.js';
import { createMobileLandscapeController } from './editor/ui/mobileLandscape.js';
import { bindRangeControls, syncRangeVisual } from './editor/ui/rangeControls.js';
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
  bindSafeAreaSync,
  SAFE_AREA_STORAGE_KEY,
  SCREEN_CORNERS_STORAGE_KEY,
  readScreenCornersPreference,
  writeScreenCornersPreference,
  syncSafeAreaInsets,
  ensureScreenCornersPrompt,
} from './editor/ui/safeArea.js';
import {
  DEFAULT_THEME_CONFIG,
  THEME_PRESETS,
  readThemeConfig,
  writeThemeConfig,
  applyThemeToDocument,
  syncThemeAcrossTabs,
  readEditorLayoutMode,
  writeEditorLayoutMode,
} from './editor/ui/themePreferences.js';
import { initPWA } from './editor/ui/pwa.js';
import {
  LAYOUT_DOCK_POSITION_LABELS,
  ALL_LAYOUT_ITEM_IDS,
  readLayoutProfiles,
  setActiveLayoutProfile,
  createLayoutProfile,
  renameLayoutProfile,
  deleteLayoutProfile,
  resetAllLayoutProfiles,
  importLayoutProfileJson,
  serializeLayoutProfileJson,
  countLayoutCustomizations,
} from './editor/ui/layoutConfig.js';
import {
  listProjects,
  saveProject,
  formatRelativeTime,
} from './editor/projectStorage.js';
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
  saveOrDownloadBlob,
} from './editor/deviceStorage.js';

const toastEl = document.getElementById('settings-toast');
let _toastTimer = 0;

function showToast(message, isError = false, duration = 2600) {
  if (!toastEl || !message) return;
  if (_toastTimer) clearTimeout(_toastTimer);
  toastEl.textContent = message;
  toastEl.classList.toggle('is-error', Boolean(isError));
  toastEl.hidden = false;
  if (duration > 0) {
    _toastTimer = setTimeout(() => {
      toastEl.hidden = true;
      _toastTimer = 0;
    }, duration);
  }
}

// ============================================================
// Navegación entre secciones (barra izquierda)
// ============================================================
const navButtons = Array.from(document.querySelectorAll('[data-settings-section]'));
const panelSections = Array.from(document.querySelectorAll('[data-settings-panel]'));
let _activeSection = 'preferencias';
let _renderThemeWheelFn = () => {};
let _syncScrollbarsFn = () => {};
let _syncEditorLayoutFn = () => {};
let _refreshStorageStatusFn = () => {};

function setActiveSection(sectionId, { updateUrl = true } = {}) {
  const valid = navButtons.some((btn) => btn.dataset.settingsSection === sectionId)
    ? sectionId
    : 'preferencias';
  _activeSection = valid;

  for (const btn of navButtons) {
    const isMatch = btn.dataset.settingsSection === valid;
    btn.classList.toggle('is-active', isMatch);
    btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
  }
  for (const panel of panelSections) {
    panel.hidden = panel.dataset.settingsPanel !== valid;
  }

  if (updateUrl && typeof window !== 'undefined' && window.history?.replaceState) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('section', valid);
      window.history.replaceState({}, '', url.toString());
    } catch (_) {}
  }

  requestAnimationFrame(() => {
    if (valid === 'tema') _renderThemeWheelFn();
    _syncScrollbarsFn();
  });
}

for (const btn of navButtons) {
  btn.addEventListener('click', () => {
    setActiveSection(btn.dataset.settingsSection || 'preferencias');
  });
}

// ============================================================
// Sección 1: Preferencias (Subsecciones: Orientación / Almacenamiento)
// ============================================================
const prefTabButtons = Array.from(document.querySelectorAll('[data-pref-tab]'));
const prefPanes = Array.from(document.querySelectorAll('[data-pref-pane]'));
let _activePrefTab = 'orientacion';

function setActivePrefTab(tabId, { updateUrl = true } = {}) {
  const valid = prefTabButtons.some((btn) => btn.dataset.prefTab === tabId)
    ? tabId
    : 'orientacion';
  _activePrefTab = valid;

  for (const btn of prefTabButtons) {
    const match = btn.dataset.prefTab === valid;
    btn.classList.toggle('is-active', match);
    btn.setAttribute('aria-selected', match ? 'true' : 'false');
  }
  for (const pane of prefPanes) {
    pane.hidden = pane.dataset.prefPane !== valid;
  }

  if (updateUrl && typeof window !== 'undefined' && window.history?.replaceState) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('pref', valid);
      window.history.replaceState({}, '', url.toString());
    } catch (_) {}
  }

  requestAnimationFrame(() => {
    _syncScrollbarsFn();
  });
}

for (const btn of prefTabButtons) {
  btn.addEventListener('click', () => {
    setActivePrefTab(btn.dataset.prefTab || 'orientacion');
  });
}

const mobileOrientCtrl = createMobileLandscapeController({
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
      if (_activeSection === 'tema') _renderThemeWheelFn();
      _syncScrollbarsFn();
    });
  },
  onStatus: (msg) => showToast(msg),
});

function initScreenCornersSection() {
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
    requestAnimationFrame(() => _syncScrollbarsFn());
  };

  btnRounded?.addEventListener('click', () => handleSelect('rounded'));
  btnSquare?.addEventListener('click', () => handleSelect('square'));

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', syncUI);
    window.addEventListener('orientationchange', syncUI);
    window.matchMedia?.('(pointer: coarse)')?.addEventListener?.('change', syncUI);
  }

  syncUI();
  return { syncUI };
}

const screenCornersCtrl = initScreenCornersSection();

function initStorageSection() {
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
          'Tus proyectos y controles se guardan internamente en el navegador y las exportaciones se descargan normal. Se recomienda usar una carpeta del dispositivo para respaldarlos en proyectos/, controles/ y exportaciones/.';
      } else if (canOpenStandaloneForPicker) {
        hintEl.textContent =
          'El navegador bloquea el selector de carpetas cuando la web está dentro de una vista embebida (iframe). Ábrela en una pestaña nueva para elegir una carpeta del dispositivo, o sigue usando el guardado en el navegador.';
      } else if (!supported) {
        hintEl.textContent =
          'Este navegador no permite seleccionar carpetas locales del dispositivo. Se mantendrá el guardado seguro en el navegador hasta que uses un navegador compatible.';
      } else {
        hintEl.textContent =
          'Los proyectos, controles y exportaciones se guardan en las subcarpetas proyectos/, controles/ y exportaciones/ de tu carpeta elegida.';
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
          'Elige una carpeta de tu dispositivo. Si faltan proyectos/, controles/ o exportaciones/, se crearán automáticamente.';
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

    requestAnimationFrame(() => _syncScrollbarsFn());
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
        showToast(`${createdNote}${synced.writtenProjects} proyecto(s) y controles sincronizados.`);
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
      await pickFolderAndSync();
      return;
    }

    writeStoragePreferences({ mode: 'folder' });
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
        `Sincronizado (${synced.writtenProjects} proyectos, ${synced.writtenControls} perfiles).${createdInfo}`
      );
    } finally {
      _busy = false;
      await refreshStorageStatus();
    }
  });

  _refreshStorageStatusFn = () => {
    void refreshStorageStatus();
  };

  syncStoragePreferencesAcrossTabs(() => {
    void refreshStorageStatus();
  });

  void refreshStorageStatus();
}

// ============================================================
// Sección 2: Tema (Presets + Círculo cromático existente)
// ============================================================
function initThemeSection() {
  const presetsGrid = document.getElementById('theme-presets-grid');
  const activeBadge = document.getElementById('theme-active-badge');
  const previewHex = document.getElementById('theme-preview-hex');
  const btnReset = document.getElementById('btn-theme-reset');

  const wheelWrap = document.getElementById('theme-color-wheel-wrap');
  const wheelCanvas = document.getElementById('theme-color-wheel');
  const wheelCursor = document.getElementById('theme-wheel-cursor');
  const valueSlider = document.getElementById('theme-color-value');
  const valueNum = document.getElementById('theme-color-value-num');
  const wheelSwatch = document.getElementById('theme-wheel-swatch');
  const hexInput = document.getElementById('theme-hex-input');
  const paletteGrid = document.getElementById('theme-palette-grid');

  let currentConfig = readThemeConfig();
  const appliedInit = applyThemeToDocument(currentConfig);
  const wheelHsv = { ...hexToHsv(appliedInit.accentHex) };
  if (wheelHsv.v < 0.25) wheelHsv.v = 0.96;

  let _baseWheelCanvas = null;
  let _baseWheelSize = 0;

  function ensureBaseWheel(pxSize) {
    if (_baseWheelCanvas && _baseWheelSize === pxSize) return _baseWheelCanvas;
    const cv = document.createElement('canvas');
    cv.width = pxSize;
    cv.height = pxSize;
    const ctx = cv.getContext('2d');
    if (!ctx) return null;
    const img = ctx.createImageData(pxSize, pxSize);
    generateColorWheelBuffer(pxSize, img.data);
    ctx.putImageData(img, 0, 0);
    _baseWheelCanvas = cv;
    _baseWheelSize = pxSize;
    return cv;
  }

  function renderThemeWheel() {
    if (!wheelCanvas || !wheelWrap) return;
    const cssSize = Math.max(112, Math.round(wheelWrap.clientWidth || wheelCanvas.clientWidth || 176));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pxSize = Math.round(cssSize * dpr);
    if (wheelCanvas.width !== pxSize || wheelCanvas.height !== pxSize) {
      wheelCanvas.width = pxSize;
      wheelCanvas.height = pxSize;
    }
    const ctx = wheelCanvas.getContext('2d');
    if (!ctx) return;

    const base = ensureBaseWheel(pxSize);
    ctx.clearRect(0, 0, pxSize, pxSize);
    ctx.save();
    ctx.beginPath();
    ctx.arc(pxSize * 0.5, pxSize * 0.5, Math.max(1, pxSize * 0.5 - 2 * dpr), 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, pxSize, pxSize);
    if (base) {
      ctx.globalAlpha = Math.max(0.25, Math.min(1, wheelHsv.v));
      ctx.drawImage(base, 0, 0, pxSize, pxSize);
    }
    ctx.restore();

    const { x: cx, y: cy } = polarPointOnColorWheel(wheelHsv.h, wheelHsv.s, cssSize, 3);
    const currentHex = hsvToHex(wheelHsv.h, wheelHsv.s, wheelHsv.v);
    if (wheelCursor) {
      wheelCursor.style.left = `${cx.toFixed(1)}px`;
      wheelCursor.style.top = `${cy.toFixed(1)}px`;
      wheelCursor.style.background = currentHex;
    }
    if (valueSlider) {
      const fullBrightHex = hsvToHex(wheelHsv.h, wheelHsv.s, 1);
      valueSlider.style.setProperty('--val-full-color', fullBrightHex);
    }
  }
  _renderThemeWheelFn = renderThemeWheel;

  function renderPresetCards() {
    if (!presetsGrid) return;
    presetsGrid.innerHTML = '';
    for (const preset of THEME_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'theme-preset-card';
      btn.dataset.presetId = preset.id;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', currentConfig.presetId === preset.id ? 'true' : 'false');
      if (currentConfig.presetId === preset.id) btn.classList.add('is-active');

      const sw = document.createElement('span');
      sw.className = 'theme-preset-swatch';
      sw.style.background = `linear-gradient(135deg, ${preset.accent} 0%, ${preset.accentStrong} 100%)`;

      const meta = document.createElement('div');
      meta.className = 'theme-preset-meta';
      const title = document.createElement('strong');
      title.textContent = preset.name;
      const desc = document.createElement('small');
      desc.textContent = preset.description;
      meta.append(title, desc);

      btn.append(sw, meta);
      btn.addEventListener('click', () => {
        applyAndSaveTheme({ presetId: preset.id, customHex: preset.accent }, { syncHsv: true });
        showToast(`Tema aplicado: ${preset.name}`);
      });
      presetsGrid.appendChild(btn);
    }
  }

  function renderPaletteSwatches() {
    if (!paletteGrid) return;
    paletteGrid.innerHTML = '';
    for (const hex of PAINT_DEFAULT_PALETTE) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'theme-swatch-btn';
      btn.dataset.themeSwatch = hex.toLowerCase();
      btn.style.background = hex;
      btn.title = hex.toUpperCase();
      btn.setAttribute('aria-label', `Color ${hex.toUpperCase()}`);
      btn.addEventListener('click', () => {
        applyAndSaveTheme({ presetId: 'custom', customHex: hex }, { syncHsv: true });
      });
      paletteGrid.appendChild(btn);
    }
  }

  function syncThemeUI(applied, { syncHsv = false } = {}) {
    currentConfig = applied.config;
    const accentHex = applied.accentHex.toLowerCase();
    const upper = accentHex.toUpperCase();

    if (syncHsv) {
      const nextHsv = hexToHsv(accentHex);
      if (nextHsv.s > 0.01 && nextHsv.v > 0.01) wheelHsv.h = nextHsv.h;
      if (nextHsv.v > 0.01) wheelHsv.s = nextHsv.s;
      wheelHsv.v = Math.max(0.25, nextHsv.v);
    }

    const activePreset = THEME_PRESETS.find((p) => p.id === currentConfig.presetId);
    if (activeBadge) {
      activeBadge.textContent = activePreset ? activePreset.name : `Personalizado · ${upper}`;
    }
    if (previewHex) previewHex.textContent = upper;
    if (wheelSwatch) wheelSwatch.style.background = accentHex;
    if (hexInput && document.activeElement !== hexInput) {
      hexInput.value = upper;
    }

    const vPct = Math.round(wheelHsv.v * 100);
    if (valueSlider) {
      if (document.activeElement !== valueSlider) {
        valueSlider.value = String(vPct);
      }
      syncRangeVisual(valueSlider);
    }
    if (valueNum) valueNum.textContent = `${vPct}%`;

    presetsGrid?.querySelectorAll('[data-preset-id]').forEach((el) => {
      const active = el.dataset.presetId === currentConfig.presetId;
      el.classList.toggle('is-active', active);
      el.setAttribute('aria-checked', active ? 'true' : 'false');
    });

    paletteGrid?.querySelectorAll('[data-theme-swatch]').forEach((el) => {
      el.classList.toggle('is-active', el.dataset.themeSwatch === accentHex);
    });

    renderThemeWheel();
  }

  function applyAndSaveTheme(nextConfig, { syncHsv = false } = {}) {
    const saved = writeThemeConfig(nextConfig);
    const applied = applyThemeToDocument(saved);
    syncThemeUI(applied, { syncHsv });
  }

  renderPresetCards();
  renderPaletteSwatches();
  syncThemeUI(appliedInit, { syncHsv: true });

  if (wheelWrap) {
    let wheelPointerId = null;
    const pickFromWheelEvent = (e) => {
      const w = wheelWrap.clientWidth || 176;
      const h = wheelWrap.clientHeight || 176;
      if (!w || !h) return;
      const [lx, ly] = clientToLocalPoint(wheelWrap, e, w, h);
      const sampled = sampleColorWheelPoint(lx, ly, w, h, 3);
      wheelHsv.h = sampled.h;
      wheelHsv.s = sampled.s;
      if (wheelHsv.v < 0.25) wheelHsv.v = 0.96;
      const nextHex = hsvToHex(wheelHsv.h, wheelHsv.s, wheelHsv.v);
      applyAndSaveTheme({ presetId: 'custom', customHex: nextHex }, { syncHsv: false });
    };

    wheelWrap.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      wheelPointerId = e.pointerId;
      try { wheelWrap.setPointerCapture(e.pointerId); } catch (_) {}
      pickFromWheelEvent(e);
    });
    wheelWrap.addEventListener('pointermove', (e) => {
      if (wheelPointerId !== e.pointerId) return;
      pickFromWheelEvent(e);
    });
    const endDrag = (e) => {
      if (wheelPointerId !== e.pointerId) return;
      wheelPointerId = null;
      try {
        if (wheelWrap.hasPointerCapture?.(e.pointerId)) {
          wheelWrap.releasePointerCapture(e.pointerId);
        }
      } catch (_) {}
    };
    wheelWrap.addEventListener('pointerup', endDrag);
    wheelWrap.addEventListener('pointercancel', endDrag);
  }

  valueSlider?.addEventListener('input', (e) => {
    const pct = Math.max(25, Math.min(100, Number(e.target.value) || 100));
    wheelHsv.v = pct / 100;
    const nextHex = hsvToHex(wheelHsv.h, wheelHsv.s, wheelHsv.v);
    applyAndSaveTheme({ presetId: 'custom', customHex: nextHex }, { syncHsv: false });
  });

  hexInput?.addEventListener('change', (e) => {
    const raw = String(e.target.value || '').trim();
    const cleaned = raw.startsWith('#') ? raw : `#${raw}`;
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(cleaned)) {
      const [r, g, b] = parseHexColor(cleaned);
      applyAndSaveTheme({ presetId: 'custom', customHex: rgbToHex(r, g, b) }, { syncHsv: true });
      showToast('Color personalizado aplicado.');
    } else {
      e.target.value = (currentConfig.customHex || '#F59E0B').toUpperCase();
    }
  });

  btnReset?.addEventListener('click', () => {
    applyAndSaveTheme({ ...DEFAULT_THEME_CONFIG }, { syncHsv: true });
    showToast('Tema restablecido al valor predeterminado.');
  });

  syncThemeAcrossTabs((applied) => {
    syncThemeUI(applied, { syncHsv: true });
  });
}

// ============================================================
// Sección 3: Editor (Controles personalizados por modo)
// ============================================================
function initEditorSection() {
  const btnVertical = document.getElementById('btn-editor-layout-vertical');
  const btnHorizontal = document.getElementById('btn-editor-layout-horizontal');
  const stateLabel = document.getElementById('editor-layout-state');
  const hintEl = document.getElementById('editor-layout-hint');

  const profilesTitleEl = document.getElementById('editor-profiles-title');
  const profilesSubtitleEl = document.getElementById('editor-profiles-subtitle');
  const profilesGrid = document.getElementById('editor-profiles-grid');
  const btnNewProfile = document.getElementById('btn-editor-new-profile');
  const btnImportProfile = document.getElementById('btn-editor-import-profile');
  const btnResetAll = document.getElementById('btn-editor-reset-all');

  // Modales web nativos
  const nameModal = document.getElementById('editor-name-modal');
  const nameTitleEl = document.getElementById('editor-name-title');
  const nameDescEl = document.getElementById('editor-name-desc');
  const nameInputEl = document.getElementById('editor-name-input');
  const btnNameCancel = document.getElementById('btn-editor-name-cancel');
  const btnNameSave = document.getElementById('btn-editor-name-save');
  const btnNameSaveOpen = document.getElementById('btn-editor-name-save-open');

  const exportModal = document.getElementById('editor-export-modal');
  const exportTitleEl = document.getElementById('editor-export-title');
  const exportJsonEl = document.getElementById('editor-export-json');
  const btnExportClose = document.getElementById('btn-editor-export-close');
  const btnExportCopy = document.getElementById('btn-editor-export-copy');
  const btnExportDownload = document.getElementById('btn-editor-export-download');

  const importModal = document.getElementById('editor-import-modal');
  const importFileEl = document.getElementById('editor-import-file');
  const btnImportPick = document.getElementById('btn-editor-import-pick');
  const importFileNameEl = document.getElementById('editor-import-file-name');
  const importNameEl = document.getElementById('editor-import-name');
  const importJsonEl = document.getElementById('editor-import-json');
  const importErrorEl = document.getElementById('editor-import-error');
  const btnImportCancel = document.getElementById('btn-editor-import-cancel');
  const btnImportConfirm = document.getElementById('btn-editor-import-confirm');

  const confirmModal = document.getElementById('editor-confirm-modal');
  const confirmTitleEl = document.getElementById('editor-confirm-title');
  const confirmMsgEl = document.getElementById('editor-confirm-msg');
  const btnConfirmCancel = document.getElementById('btn-editor-confirm-cancel');
  const btnConfirmOk = document.getElementById('btn-editor-confirm-ok');

  let activeMode = (() => {
    const isPhone = isMobilePhoneDevice();
    try {
      const urlMode = new URLSearchParams(window.location.search).get('editorMode');
      if (urlMode === 'vertical' && isPhone) {
        writeEditorLayoutMode('vertical', true);
        return 'vertical';
      }
      if (urlMode === 'horizontal') {
        writeEditorLayoutMode('horizontal', isPhone);
        return 'horizontal';
      }
    } catch (_) {}
    return readEditorLayoutMode(isPhone);
  })();

  let _nameAction = null;
  let _exportProfile = null;
  let _confirmAction = null;

  function openLayoutEditorForProfile(mode, profileId) {
    const isPhone = isMobilePhoneDevice();
    const targetMode = mode === 'vertical' && isPhone ? 'vertical' : 'horizontal';
    setActiveLayoutProfile(targetMode, profileId);
    writeEditorLayoutMode(targetMode, isPhone);

    const url = `./studio.html?layoutEditor=${targetMode}&profileId=${encodeURIComponent(profileId)}`;
    void navigateWithPreload(url, {
      targetKind: 'studio',
      message: `Abriendo editor (${targetMode === 'vertical' ? 'Vertical' : 'Horizontal'})...`,
      preloadMessage: 'Verificando orientación y preparando vista previa del estudio...',
      nextBootMessage: 'Abriendo editor de controles...',
    });
  }

  function closeAllEditorModals() {
    if (nameModal) nameModal.hidden = true;
    if (exportModal) exportModal.hidden = true;
    if (importModal) importModal.hidden = true;
    if (confirmModal) confirmModal.hidden = true;
    _nameAction = null;
    _exportProfile = null;
    _confirmAction = null;
  }

  function openNameModal({ mode, title, desc, initialValue, showSaveOpen, onSave }) {
    if (!nameModal) return;
    closeAllEditorModals();
    _nameAction = onSave;
    if (nameTitleEl) nameTitleEl.textContent = title;
    if (nameDescEl) nameDescEl.textContent = desc;
    if (btnNameSaveOpen) btnNameSaveOpen.hidden = !showSaveOpen;
    if (btnNameSave) {
      btnNameSave.classList.toggle('is-primary', !showSaveOpen);
      btnNameSave.textContent = mode === 'rename' ? 'Renombrar' : 'Solo guardar';
    }
    if (nameInputEl) {
      nameInputEl.value = initialValue || '';
    }
    nameModal.hidden = false;
    requestAnimationFrame(() => nameInputEl?.focus());
  }

  function openExportModal(profile) {
    if (!exportModal || !profile) return;
    closeAllEditorModals();
    _exportProfile = profile;
    if (exportTitleEl) exportTitleEl.textContent = `Exportar "${profile.name}"`;
    if (exportJsonEl) {
      exportJsonEl.value = serializeLayoutProfileJson({ ...profile, mode: activeMode });
    }
    exportModal.hidden = false;
  }

  function openImportModal() {
    if (!importModal) return;
    closeAllEditorModals();
    if (importFileEl) importFileEl.value = '';
    if (importFileNameEl) importFileNameEl.textContent = 'Ningún archivo elegido';
    if (importNameEl) importNameEl.value = '';
    if (importJsonEl) importJsonEl.value = '';
    if (importErrorEl) {
      importErrorEl.hidden = true;
      importErrorEl.textContent = '';
    }
    importModal.hidden = false;
  }

  function openConfirmModal({ title, message, confirmLabel = 'Confirmar', onConfirm }) {
    if (!confirmModal) return;
    closeAllEditorModals();
    _confirmAction = onConfirm;
    if (confirmTitleEl) confirmTitleEl.textContent = title;
    if (confirmMsgEl) confirmMsgEl.textContent = message;
    if (btnConfirmOk) btnConfirmOk.textContent = confirmLabel;
    confirmModal.hidden = false;
  }

  function buildChipElements(itemIds, config, { isDock = false } = {}) {
    const frag = document.createDocumentFragment();
    for (const id of itemIds) {
      const style = config.items?.[id];
      if (style?.hidden) continue;
      const chip = document.createElement('span');
      chip.className = 'ep-prev-chip';
      if (isDock) chip.classList.add('is-dock-item');
      if (
        id === 'btn-quick-save-project' ||
        id === 'dock-mode-translate' ||
        id === 'btn-nav-object'
      ) {
        chip.classList.add('is-accent');
      }
      if (style && style.scale !== 1) {
        const s = Math.max(0.75, Math.min(1.25, style.scale));
        chip.style.transform = `scale(${s.toFixed(2)})`;
      }
      if (style && style.opacity < 1) {
        chip.style.opacity = String(Math.max(0.35, style.opacity));
      }
      frag.appendChild(chip);
    }
    return frag;
  }

  function buildProfilePreviewNode(profile, mode) {
    const cfg = profile.config;
    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'ep-preview-btn';
    previewBtn.title = `Abrir editor visual para "${profile.name}"`;
    previewBtn.setAttribute('aria-label', `Editar "${profile.name}"`);

    const stage = document.createElement('div');
    stage.className = `ep-preview${mode === 'vertical' ? ' is-vertical' : ''}`;

    const grid = document.createElement('div');
    grid.className = 'ep-prev-grid';

    const cube = document.createElement('div');
    cube.className = 'ep-prev-cube';

    const topbar = document.createElement('div');
    topbar.className = 'ep-prev-topbar';

    const leftBar = document.createElement('div');
    leftBar.className = 'ep-prev-bar-left';
    const leftChips = buildChipElements(cfg.containers['topbar-left'] || [], cfg);
    leftBar.appendChild(leftChips);
    if (!leftBar.childElementCount) leftBar.classList.add('is-empty');

    const rightBar = document.createElement('div');
    rightBar.className = 'ep-prev-bar-right';
    const rightChips = buildChipElements(cfg.containers['topbar-right'] || [], cfg);
    rightBar.appendChild(rightChips);
    if (!rightBar.childElementCount) rightBar.classList.add('is-empty');

    topbar.append(leftBar, rightBar);

    const dock = document.createElement('div');
    dock.className = 'ep-prev-dock';
    dock.dataset.dockPos = cfg.gizmoDockPosition || 'bottom-center';
    const dockChips = buildChipElements(cfg.containers['bottom-dock'] || [], cfg, { isDock: true });
    dock.appendChild(dockChips);

    const undoBar = document.createElement('div');
    undoBar.className = 'ep-prev-undo';
    const undoChips = buildChipElements(cfg.containers['undo-redo-bar'] || [], cfg, {
      isDock: mode === 'horizontal',
    });
    undoBar.appendChild(undoChips);

    const modeBadge = document.createElement('span');
    modeBadge.className = 'ep-preview-badge';
    modeBadge.textContent = mode === 'vertical' ? '9:16' : '16:9';

    if (mode === 'horizontal' && undoBar.childElementCount > 0) {
      if (dock.childElementCount > 0) {
        const sep = document.createElement('span');
        sep.className = 'ep-prev-sep';
        dock.appendChild(sep);
      }
      while (undoBar.firstChild) {
        dock.appendChild(undoBar.firstChild);
      }
    }

    stage.append(grid, cube, topbar, dock);
    if (undoBar.childElementCount > 0) {
      stage.appendChild(undoBar);
    }
    stage.appendChild(modeBadge);

    previewBtn.appendChild(stage);
    previewBtn.addEventListener('click', () => openLayoutEditorForProfile(mode, profile.id));
    return previewBtn;
  }

  function formatProfileSummary(config) {
    const dockLabel = LAYOUT_DOCK_POSITION_LABELS[config.gizmoDockPosition] || 'Abajo · Centro';
    const hiddenCount = ALL_LAYOUT_ITEM_IDS.filter((id) => config.items?.[id]?.hidden).length;
    const customCount = countLayoutCustomizations(config);
    const parts = [`Gizmo: ${dockLabel}`];
    if (hiddenCount > 0) parts.push(`${hiddenCount} oculto${hiddenCount === 1 ? '' : 's'}`);
    if (customCount === 0) parts.push('Sin cambios');
    else parts.push(`${customCount} ajuste${customCount === 1 ? '' : 's'}`);
    return parts.join(' · ');
  }

  function renderProfilesGrid() {
    if (!profilesGrid) return;
    const store = readLayoutProfiles(activeMode);
    profilesGrid.innerHTML = '';

    for (const profile of store.profiles) {
      const isActive = profile.id === store.activeProfileId;
      const card = document.createElement('article');
      card.className = `editor-profile-card${isActive ? ' is-active' : ''}`;
      card.setAttribute('role', 'listitem');

      const preview = buildProfilePreviewNode(profile, activeMode);

      const head = document.createElement('div');
      head.className = 'ep-card-head';

      const titles = document.createElement('div');
      titles.className = 'ep-card-titles';
      const titleEl = document.createElement('h3');
      titleEl.className = 'ep-card-name';
      titleEl.textContent = profile.name;
      const metaEl = document.createElement('span');
      metaEl.className = 'ep-card-meta';
      metaEl.textContent = formatProfileSummary(profile.config);
      titles.append(titleEl, metaEl);
      head.appendChild(titles);

      if (isActive) {
        const badge = document.createElement('span');
        badge.className = 'ep-card-badge';
        badge.textContent = 'Activo';
        head.appendChild(badge);
      } else {
        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.className = 'hub-btn is-sm';
        useBtn.textContent = 'Usar';
        useBtn.addEventListener('click', () => {
          setActiveLayoutProfile(activeMode, profile.id);
          renderProfilesGrid();
          showToast(`Control activo: ${profile.name}`);
        });
        head.appendChild(useBtn);
      }

      const actions = document.createElement('div');
      actions.className = 'ep-card-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'hub-btn is-sm is-primary';
      editBtn.textContent = 'Editar';
      editBtn.addEventListener('click', () => openLayoutEditorForProfile(activeMode, profile.id));

      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'hub-btn is-sm';
      renameBtn.textContent = 'Renombrar';
      renameBtn.addEventListener('click', () => {
        openNameModal({
          mode: 'rename',
          title: 'Renombrar control',
          desc: `Escribe el nuevo nombre para "${profile.name}".`,
          initialValue: profile.name,
          showSaveOpen: false,
          onSave: (newName) => {
            renameLayoutProfile(activeMode, profile.id, newName);
            renderProfilesGrid();
            showToast(`Renombrado a "${newName}".`);
          },
        });
      });

      const exportBtn = document.createElement('button');
      exportBtn.type = 'button';
      exportBtn.className = 'hub-btn is-sm';
      exportBtn.textContent = 'Exportar';
      exportBtn.addEventListener('click', () => openExportModal(profile));

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'hub-btn is-sm is-danger';
      deleteBtn.textContent = store.profiles.length <= 1 ? 'Restablecer' : 'Borrar';
      deleteBtn.addEventListener('click', () => {
        const isLast = store.profiles.length <= 1;
        openConfirmModal({
          title: isLast ? 'Restablecer control único' : 'Borrar control personalizado',
          message: isLast
            ? `¿Restablecer "${profile.name}" a los valores de fábrica?`
            : `¿Seguro que quieres borrar "${profile.name}"? Esta acción no se puede deshacer.`,
          confirmLabel: isLast ? 'Restablecer' : 'Borrar',
          onConfirm: () => {
            deleteLayoutProfile(activeMode, profile.id);
            renderProfilesGrid();
            showToast(isLast ? 'Control restablecido.' : `Control "${profile.name}" borrado.`);
          },
        });
      });

      actions.append(editBtn, renameBtn, exportBtn, deleteBtn);
      card.append(preview, head, actions);
      profilesGrid.appendChild(card);
    }

    requestAnimationFrame(() => _syncScrollbarsFn());
  }

  const syncEditorLayoutUI = () => {
    const isPhone = isMobilePhoneDevice();
    if (!isPhone) {
      activeMode = 'horizontal';
    }

    if (btnHorizontal) {
      btnHorizontal.disabled = false;
      const active = !isPhone || activeMode === 'horizontal';
      btnHorizontal.classList.toggle('is-active', active);
      btnHorizontal.setAttribute('aria-pressed', active ? 'true' : 'false');
      btnHorizontal.title = 'Ver y editar controles personalizados del modo horizontal';
    }

    if (btnVertical) {
      btnVertical.disabled = !isPhone;
      const active = isPhone && activeMode === 'vertical';
      btnVertical.classList.toggle('is-active', active);
      btnVertical.setAttribute('aria-pressed', active ? 'true' : 'false');
      btnVertical.title = isPhone
        ? 'Ver y editar controles personalizados del modo vertical'
        : 'Solo disponible en teléfonos móviles';
    }

    if (stateLabel) {
      stateLabel.textContent = !isPhone
        ? 'Horizontal (Laptop)'
        : activeMode === 'vertical'
        ? 'Vertical (Móvil)'
        : 'Horizontal (Móvil)';
    }

    if (hintEl) {
      hintEl.textContent = isPhone
        ? 'Teléfono detectado: Horizontal y Vertical tienen sus propios controles guardados. Selecciona un modo para ver sus tarjetas o toca Editar en cualquiera.'
        : 'Tu laptop usa pantalla apaisada, así que toma la configuración Horizontal (el modo vertical es exclusivo para teléfonos). Administra tus diseños de controles abajo o crea uno nuevo.';
    }

    if (profilesTitleEl) {
      profilesTitleEl.textContent =
        activeMode === 'vertical'
          ? 'Controles personalizados · Modo vertical'
          : 'Controles personalizados · Modo horizontal';
    }
    if (profilesSubtitleEl) {
      profilesSubtitleEl.textContent =
        activeMode === 'vertical'
          ? 'Diseños guardados para pantallas verticales de teléfono.'
          : 'Diseños guardados para laptop y móvil en horizontal.';
    }

    renderProfilesGrid();
  };

  function selectEditorMode(nextMode) {
    const isPhone = isMobilePhoneDevice();
    const resolved = nextMode === 'vertical' && isPhone ? 'vertical' : 'horizontal';
    activeMode = resolved;
    writeEditorLayoutMode(resolved, isPhone);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('editorMode', resolved);
      window.history.replaceState({}, '', url.toString());
    } catch (_) {}
    syncEditorLayoutUI();
  }

  btnVertical?.addEventListener('click', () => {
    if (!isMobilePhoneDevice()) {
      syncEditorLayoutUI();
      return;
    }
    selectEditorMode('vertical');
  });

  btnHorizontal?.addEventListener('click', () => {
    selectEditorMode('horizontal');
  });

  btnNewProfile?.addEventListener('click', () => {
    const store = readLayoutProfiles(activeMode);
    const defaultName = `Mi diseño ${store.profiles.length + 1}`;
    openNameModal({
      mode: 'create',
      title: `Nuevo control (${activeMode === 'vertical' ? 'Vertical' : 'Horizontal'})`,
      desc: 'Se creará a partir de la distribución base para que puedas mover, escalar u ocultar cada botón.',
      initialValue: defaultName,
      showSaveOpen: true,
      onSave: (name, openAfter) => {
        const res = createLayoutProfile(activeMode, { name, activate: true });
        renderProfilesGrid();
        if (openAfter && res.profile) {
          openLayoutEditorForProfile(activeMode, res.profile.id);
        } else {
          showToast(`Control "${res.profile?.name || name}" creado.`);
        }
      },
    });
  });

  btnImportProfile?.addEventListener('click', openImportModal);

  btnResetAll?.addEventListener('click', () => {
    const modeLabel = activeMode === 'vertical' ? 'Modo vertical' : 'Modo horizontal';
    openConfirmModal({
      title: `Restablecer todo (${modeLabel})`,
      message: `¿Seguro que quieres borrar todos los controles personalizados de ${modeLabel} y volver al diseño "Predeterminado"?`,
      confirmLabel: 'Restablecer todo',
      onConfirm: () => {
        resetAllLayoutProfiles(activeMode);
        renderProfilesGrid();
        showToast(`Controles de ${modeLabel} restablecidos.`);
      },
    });
  });

  // Eventos del modal Crear / Renombrar
  btnNameCancel?.addEventListener('click', closeAllEditorModals);
  btnNameSave?.addEventListener('click', () => {
    const val = String(nameInputEl?.value || '').trim();
    if (!val) {
      showToast('Escribe un nombre para continuar.', true);
      return;
    }
    const cb = _nameAction;
    closeAllEditorModals();
    cb?.(val, false);
  });
  btnNameSaveOpen?.addEventListener('click', () => {
    const val = String(nameInputEl?.value || '').trim();
    if (!val) {
      showToast('Escribe un nombre para continuar.', true);
      return;
    }
    const cb = _nameAction;
    closeAllEditorModals();
    cb?.(val, true);
  });

  // Eventos del modal Exportar JSON
  btnExportClose?.addEventListener('click', closeAllEditorModals);
  btnExportCopy?.addEventListener('click', async () => {
    const text = exportJsonEl?.value || '';
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        showToast('JSON copiado al portapapeles.');
        return;
      }
    } catch (_) {}
    try {
      exportJsonEl.select();
      document.execCommand('copy');
      showToast('JSON copiado.');
    } catch (_) {
      showToast('Selecciona el texto y cópialo manualmente.', true);
    }
  });
  btnExportDownload?.addEventListener('click', () => {
    if (!_exportProfile || !exportJsonEl?.value) return;
    const slug =
      String(_exportProfile.name || 'controles')
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'controles';
    const blob = new Blob([exportJsonEl.value], { type: 'application/json' });
    const filename = `made3d-${activeMode}-${slug}.json`;
    void saveOrDownloadBlob(blob, filename, {
      subfolder: 'controles',
      requestPermission: true,
      onSavedToFolder: (res) => {
        showToast(`Guardado en carpeta (${res.path}).`);
      },
      onFallbackDownload: () => {
        showToast('Archivo .json descargado.');
      },
    });
  });

  // Eventos del modal Importar JSON
  btnImportCancel?.addEventListener('click', closeAllEditorModals);
  btnImportPick?.addEventListener('click', () => importFileEl?.click());
  importFileEl?.addEventListener('change', async () => {
    const file = importFileEl.files?.[0];
    if (!file) return;
    if (importFileNameEl) importFileNameEl.textContent = file.name;
    try {
      const text = await file.text();
      if (importJsonEl) importJsonEl.value = text;
      if (importErrorEl) importErrorEl.hidden = true;
    } catch (_) {
      if (importErrorEl) {
        importErrorEl.textContent = 'No se pudo leer el archivo seleccionado.';
        importErrorEl.hidden = false;
      }
    }
  });
  btnImportConfirm?.addEventListener('click', () => {
    const jsonText = importJsonEl?.value || '';
    const customName = importNameEl?.value || '';
    const res = importLayoutProfileJson(activeMode, jsonText, { name: customName, activate: true });
    if (!res.ok) {
      if (importErrorEl) {
        importErrorEl.textContent = res.error || 'JSON inválido.';
        importErrorEl.hidden = false;
      }
      return;
    }
    closeAllEditorModals();
    renderProfilesGrid();
    showToast(`Control "${res.profile.name}" importado.`);
  });

  // Eventos del modal Confirmar
  btnConfirmCancel?.addEventListener('click', closeAllEditorModals);
  btnConfirmOk?.addEventListener('click', () => {
    const cb = _confirmAction;
    closeAllEditorModals();
    cb?.();
  });

  // Cerrar modales al hacer clic fuera de la tarjeta
  [nameModal, exportModal, importModal, confirmModal].forEach((modalEl) => {
    modalEl?.addEventListener('click', (e) => {
      if (e.target === modalEl) closeAllEditorModals();
    });
  });

  window.addEventListener('resize', syncEditorLayoutUI);
  window.addEventListener('orientationchange', syncEditorLayoutUI);
  if (typeof window.matchMedia === 'function') {
    window.matchMedia('(pointer: coarse)').addEventListener?.('change', syncEditorLayoutUI);
  }

  _syncEditorLayoutFn = syncEditorLayoutUI;
  syncEditorLayoutUI();
}

// ============================================================
// Enlaces de navegación con pantalla de carga y verificación
// ============================================================
document.getElementById('btn-settings-projects')?.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const href = e.currentTarget.getAttribute('href') || './index.html';
  void navigateWithPreload(href, {
    targetKind: 'projects',
    message: 'Volviendo a proyectos...',
    preloadMessage: 'Verificando orientación y cargando proyectos...',
    nextBootMessage: 'Abriendo gestor de proyectos...',
  });
});

document.getElementById('btn-settings-studio')?.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const href = e.currentTarget.getAttribute('href') || './studio.html';
  void navigateWithPreload(href, {
    targetKind: 'studio',
    message: 'Abriendo estudio 3D...',
    preloadMessage: 'Verificando orientación y cargando escena...',
    nextBootMessage: 'Abriendo estudio 3D...',
  });
});

window.addEventListener('resize', () => {
  if (_activeSection === 'tema') _renderThemeWheelFn();
});

// ============================================================
// Sección 4: Información
// ============================================================
function initInfoSection() {
  const versionText = `v${VERSION || '0.1.0'} Beta`;
  const heroVersionEl = document.getElementById('info-app-version');
  const detailVersionEl = document.getElementById('info-detail-version');
  if (heroVersionEl) heroVersionEl.textContent = versionText;
  if (detailVersionEl) detailVersionEl.textContent = versionText;

  const copyBtn = document.getElementById('btn-info-copy-creator');
  copyBtn?.addEventListener('click', async () => {
    const creator = 'Entertainment-oi';
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(creator);
        showToast(`Usuario "${creator}" copiado al portapapeles.`);
        return;
      }
    } catch (_) {}

    try {
      const tmp = document.createElement('textarea');
      tmp.value = creator;
      tmp.setAttribute('readonly', 'true');
      tmp.style.position = 'fixed';
      tmp.style.opacity = '0';
      document.body.appendChild(tmp);
      tmp.select();
      document.execCommand('copy');
      tmp.remove();
      showToast(`Usuario "${creator}" copiado.`);
    } catch (_) {
      showToast('No se pudo copiar automáticamente: Entertainment-oi', true);
    }
  });
}

// Arranque inicial
const _preload = isPreloadMode();
verifyOrientationBeforeSwitch();
initStorageSection();
initThemeSection();
initEditorSection();
initInfoSection();
bindRangeControls();
bindWebControls();
bindVirtualKeyboard();
const _scrollbarHandles = bindScrollbars(['.settings-sidebar', '.settings-content', '.hub-modal-card'], { axis: 'y' });
_syncScrollbarsFn = () => {
  for (const h of _scrollbarHandles) h.sync();
};
bindSafeAreaSync(() => requestAnimationFrame(() => _syncScrollbarsFn()));

const resyncSettingsOnReturn = (ev) => {
  verifyOrientationBeforeSwitch();
  mobileOrientCtrl.syncFromStorage?.();
  screenCornersCtrl.syncUI();
  if (!_preload) {
    ensureScreenCornersPrompt({
      onChange: () => {
        screenCornersCtrl.syncUI();
        requestAnimationFrame(() => _syncScrollbarsFn());
      },
    });
  }
  applyThemeToDocument();
  if (_activeSection === 'tema') _renderThemeWheelFn();
  _syncEditorLayoutFn();
  _refreshStorageStatusFn();
  if (ev && ev.persisted) {
    finishPageBoot({ immediate: true });
  }
  requestAnimationFrame(() => _syncScrollbarsFn());
};

window.addEventListener('pageshow', resyncSettingsOnReturn);
window.addEventListener('focus', resyncSettingsOnReturn);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    resyncSettingsOnReturn();
  }
});
window.addEventListener('orientationchange', resyncSettingsOnReturn);
window.visualViewport?.addEventListener?.('resize', resyncSettingsOnReturn);
window.addEventListener('storage', (e) => {
  if (
    !e ||
    !e.key ||
    e.key === 'made3d_mobile_landscape_90' ||
    e.key === SAFE_AREA_STORAGE_KEY ||
    e.key === SCREEN_CORNERS_STORAGE_KEY ||
    e.key.startsWith('made3d_editor_')
  ) {
    resyncSettingsOnReturn(e);
  }
});
if (typeof MutationObserver === 'function' && document.documentElement) {
  const docObs = new MutationObserver(() => {
    if (_activeSection === 'tema') _renderThemeWheelFn();
    requestAnimationFrame(() => _syncScrollbarsFn());
  });
  docObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
}

try {
  const params = new URLSearchParams(window.location.search);
  const initialSection = params.get('section') || 'preferencias';
  const initialPref = params.get('pref') || 'orientacion';
  setActivePrefTab(initialPref, { updateUrl: false });
  setActiveSection(initialSection, { updateUrl: false });
} catch (_) {
  setActivePrefTab('orientacion', { updateUrl: false });
  setActiveSection('preferencias', { updateUrl: false });
}

if (_preload) {
  notifyPreloadReady('settings', {
    section: _activeSection,
    orientState: mobileOrientCtrl.getDeviceState(),
  });
} else {
  initPWA({
    onInstalled: () => showToast('Made3D Studio Beta instalada correctamente.'),
  });
  ensureScreenCornersPrompt({
    onChange: () => {
      screenCornersCtrl.syncUI();
      requestAnimationFrame(() => _syncScrollbarsFn());
    },
  });
  requestAnimationFrame(() => finishPageBoot());
}
