import { getVisibleViewportSize } from '../../src/core/viewportCoords.js';

let _initialized = false;
let _deferredPrompt = null;
let _isInstalled = false;
let _isIOS = false;
let _iosModalEl = null;
let _styleInjected = false;
let _lastWindowBlurOrHideAt = 0;
let _lastGestureLandscapeTryAt = 0;
let _lastGesturePointerUpAt = 0;
let _hasUserInteracted = false;

function injectPWAStyles() {
  if (_styleInjected || typeof document === 'undefined') return;
  _styleInjected = true;
  const style = document.createElement('style');
  style.id = 'made3d-pwa-styles';
  style.textContent = `
    .pwa-ios-backdrop {
      position: fixed;
      inset: 0;
      z-index: 200;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: calc(16px + var(--safe-top, 0px)) calc(16px + var(--safe-right, 0px)) calc(16px + var(--safe-bottom, 0px)) calc(16px + var(--safe-left, 0px));
      background: rgba(0, 0, 0, 0.64);
      backdrop-filter: blur(6px);
    }
    .pwa-ios-card {
      width: 100%;
      max-width: min(360px, calc(var(--app-vw, 100vw) - 32px - var(--safe-left, 0px) - var(--safe-right, 0px)));
      border-radius: 14px;
      border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.17));
      background: var(--panel-solid, #16181f);
      color: var(--text, #eef0f4);
      padding: 18px 20px;
      box-shadow: var(--shadow, 0 16px 40px rgba(0, 0, 0, 0.58));
      font-family: var(--font, sans-serif);
    }
    .pwa-ios-card h3 {
      margin: 0 0 8px;
      font-size: 15px;
      font-weight: 700;
    }
    .pwa-ios-card p {
      margin: 0;
      font-size: 13px;
      line-height: 1.5;
      color: var(--text-dim, #a0a7b5);
    }
    .pwa-ios-close {
      margin-top: 14px;
      width: 100%;
      height: 36px;
      border-radius: 8px;
      border: 1px solid var(--accent, #f59e0b);
      background: var(--accent, #f59e0b);
      color: var(--accent-contrast, #111215);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
  `;
  document.head?.appendChild(style);
}

const FULLSCREEN_SESSION_KEY = 'made3d_was_fullscreen';
export const MOBILE_LANDSCAPE_STORAGE_KEY = 'made3d_mobile_landscape_90';
export const DISPLAY_MODE_STORAGE_KEY = 'made3d_display_mode_v1';
export const VALID_DISPLAY_MODES = Object.freeze(['normal', 'fullscreen']);
let _inFlightFullscreenPromise = null;
let _programmaticFullscreenExit = false;
let _userExitedFullscreenThisSession = false;
let _suppressNextFullscreenLock = false;
let _keepPortraitAfterFsToggle = false;

function getDefaultDisplayStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch (_) {
    return null;
  }
}

export function normalizeDisplayModePreference(raw) {
  return raw === 'fullscreen' ? 'fullscreen' : 'normal';
}

export function readDisplayModePreference(storage = getDefaultDisplayStorage()) {
  if (!storage || typeof storage.getItem !== 'function') {
    return 'normal';
  }
  try {
    const raw = storage.getItem(DISPLAY_MODE_STORAGE_KEY);
    return raw ? normalizeDisplayModePreference(raw) : 'fullscreen';
  } catch (_) {
    return 'normal';
  }
}

export function writeDisplayModePreference(mode, storage = getDefaultDisplayStorage()) {
  const normalized = normalizeDisplayModePreference(mode);
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(DISPLAY_MODE_STORAGE_KEY, normalized);
    } catch (_) {
      /* ignore storage errors */
    }
  }
  return normalized;
}

function readSessionFullscreenFlag() {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(FULLSCREEN_SESSION_KEY) === '1';
  } catch (_) {
    return false;
  }
}

function writeSessionFullscreenFlag(enabled = false) {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (enabled) sessionStorage.setItem(FULLSCREEN_SESSION_KEY, '1');
    else sessionStorage.removeItem(FULLSCREEN_SESSION_KEY);
  } catch (_) {}
}

export function isMobileLandscapeStored(storage = getDefaultDisplayStorage()) {
  try {
    return Boolean(storage && typeof storage.getItem === 'function' && storage.getItem(MOBILE_LANDSCAPE_STORAGE_KEY) === '1');
  } catch (_) {
    return false;
  }
}

function detectStandalone() {
  if (typeof window === 'undefined') return false;
  return (
    Boolean(window.matchMedia?.('(display-mode: standalone)').matches) ||
    Boolean(window.matchMedia?.('(display-mode: fullscreen)').matches) ||
    window.navigator?.standalone === true
  );
}

export function isNativeDisplayFullscreen(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return false;
  let isDisplayFs = false;
  try {
    isDisplayFs = Boolean(win.matchMedia?.('(display-mode: fullscreen)')?.matches);
  } catch (_) {
    isDisplayFs = false;
  }
  if (!isDisplayFs) return false;
  try {
    const iw = Number(win.innerWidth || 0);
    const ih = Number(win.innerHeight || 0);
    const vvH = Number(win.visualViewport?.height || 0);
    const vpH = vvH >= 100 && ih >= 100 ? Math.min(vvH, ih) : Math.max(vvH, ih);
    const dpr = Number(win.devicePixelRatio || 1);
    let sw = Number(win.screen?.width || 0);
    let sh = Number(win.screen?.height || 0);
    let saw = Number(win.screen?.availWidth || 0);
    let sah = Number(win.screen?.availHeight || 0);
    if (
      Number.isFinite(dpr) &&
      dpr > 1 &&
      sw > 0 &&
      sh > 0 &&
      iw > 0 &&
      ih > 0 &&
      Math.min(sw, sh) > Math.min(iw, ih) * 1.4
    ) {
      sw /= dpr;
      sh /= dpr;
      saw /= dpr;
      sah /= dpr;
    }
    const isPortrait = iw <= ih;
    const scrH = sw > 0 && sh > 0 ? (isPortrait ? Math.max(sw, sh) : Math.min(sw, sh)) : 0;
    const avH = saw > 0 && sah > 0 ? (isPortrait ? Math.max(saw, sah) : Math.min(saw, sah)) : 0;
    if (scrH >= 200 && vpH >= 100) {
      return vpH >= scrH - 64 || (avH >= 200 && avH < scrH - 24 && vpH > avH + 16);
    }
  } catch (_) {}
  return true;
}

function detectIOS() {
  if (typeof navigator === 'undefined') return false;
  const ua = String(navigator.userAgent || '').toLowerCase();
  const isTouchMac = ua.includes('macintosh') && Number(navigator.maxTouchPoints || 0) > 1;
  return /iphone|ipad|ipod/.test(ua) || isTouchMac;
}

function detectAndroidMobile() {
  if (typeof navigator === 'undefined') return false;
  const ua = String(navigator.userAgent || '').toLowerCase();
  if (!ua.includes('android')) return false;
  if (typeof navigator.userAgentData?.mobile === 'boolean') {
    return navigator.userAgentData.mobile;
  }
  return ua.includes('mobile') || (typeof window !== 'undefined' && Number(window.screen?.width || 0) < 900);
}

export function getShellHostWindow(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return null;
  try {
    if (win.__MADE3D_SHELL_HOST__) return win;
    if (win.parent && win.parent !== win && win.parent.__MADE3D_SHELL_HOST__) {
      return win.parent;
    }
  } catch (_) {}
  return null;
}

export function getShellHostDocument(win = typeof window !== 'undefined' ? window : null) {
  const hostWin = getShellHostWindow(win);
  try {
    return hostWin?.document || null;
  } catch (_) {
    return null;
  }
}

export function isShellChildWindow(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return false;
  const hostWin = getShellHostWindow(win);
  return Boolean(hostWin && hostWin !== win);
}

export function isFullscreenSupported(
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null
) {
  const targetDoc = getShellHostDocument(win) || doc;
  const targetEl = targetDoc?.documentElement;
  if (!targetEl || typeof targetEl.requestFullscreen !== 'function') return false;
  if (targetDoc && targetDoc.fullscreenEnabled === false) return false;
  return true;
}

export async function tryLockNativeLandscape({ force = false } = {}) {
  if (typeof window === 'undefined') return false;
  if (detectIOS()) return false;
  if (!force && !isMobileLandscapeStored()) return false;
  const hostWin = getShellHostWindow(window);
  const candidates = hostWin && hostWin !== window ? [hostWin, window] : [window];
  for (const targetWin of candidates) {
    const targetScreen = targetWin?.screen || (typeof screen !== 'undefined' ? screen : null);
    try {
      if (targetScreen?.orientation && typeof targetScreen.orientation.lock === 'function') {
        await targetScreen.orientation.lock('landscape');
        return true;
      }
    } catch (_) {
      /* Not supported or requires fullscreen/standalone gesture */
    }
  }
  return false;
}

export function tryUnlockNativeOrientation() {
  if (typeof window === 'undefined') return false;
  const targetWin = getShellHostWindow(window) || window;
  const targetScreen = targetWin?.screen || (typeof screen !== 'undefined' ? screen : null);
  try {
    if (targetScreen?.orientation && typeof targetScreen.orientation.unlock === 'function') {
      targetScreen.orientation.unlock();
      return true;
    }
  } catch (_) {
    /* ignore unlock errors */
  }
  return false;
}

export async function requestImmersiveFullscreen({ force = false, lockOrientation = true } = {}) {
  if (typeof document === 'undefined') return false;
  if (lockOrientation) {
    _keepPortraitAfterFsToggle = false;
  }
  const targetWin =
    getShellHostWindow(typeof window !== 'undefined' ? window : null) ||
    (typeof window !== 'undefined' ? window : null);
  const targetDoc = getShellHostDocument(typeof window !== 'undefined' ? window : null) || document;
  const pref = readDisplayModePreference();
  if (targetDoc?.fullscreenElement || isNativeDisplayFullscreen(targetWin)) {
    writeSessionFullscreenFlag(pref === 'fullscreen');
    if (lockOrientation && !detectIOS() && isMobileLandscapeStored()) {
      const vp = getVisibleViewportSize(targetWin, targetDoc);
      if (!vp.width || !vp.height || vp.isPortrait) {
        void tryLockNativeLandscape();
      }
    }
    return true;
  }
  if (!force && pref !== 'fullscreen') {
    writeSessionFullscreenFlag(false);
    return false;
  }
  if (!force && isFilePickerOrImportInProgress()) {
    return false;
  }
  const targetEl = targetDoc?.documentElement;
  if (!targetEl || typeof targetEl.requestFullscreen !== 'function' || targetDoc?.fullscreenEnabled === false) {
    return false;
  }
  if (_inFlightFullscreenPromise) {
    return _inFlightFullscreenPromise;
  }
  _inFlightFullscreenPromise = (async () => {
    let fsTimer = 0;
    const runFullscreen = async () => {
      try {
        await targetEl.requestFullscreen({ navigationUI: 'hide' });
        return true;
      } catch (_) {
        try {
          await targetEl.requestFullscreen();
          return true;
        } catch (__) {
          return false;
        }
      }
    };
    try {
      const ok = await Promise.race([
        runFullscreen(),
        new Promise((resolve) => {
          fsTimer = setTimeout(() => {
            fsTimer = 0;
            resolve(false);
          }, 1400);
        }),
      ]);
      if (!ok) {
        const activeNow = Boolean(targetDoc?.fullscreenElement || isNativeDisplayFullscreen(targetWin));
        if (!activeNow) return false;
      }
    } finally {
      if (fsTimer) clearTimeout(fsTimer);
    }
    const active = Boolean(targetDoc?.fullscreenElement || isNativeDisplayFullscreen(targetWin));
    if (active) {
      _userExitedFullscreenThisSession = false;
      writeSessionFullscreenFlag(true);
      if (lockOrientation) {
        await tryLockNativeLandscape();
      }
    }
    return active;
  })().finally(() => {
    _inFlightFullscreenPromise = null;
  });
  return _inFlightFullscreenPromise;
}

export async function exitImmersiveFullscreen() {
  if (typeof document === 'undefined') return false;
  const targetWin =
    getShellHostWindow(typeof window !== 'undefined' ? window : null) ||
    (typeof window !== 'undefined' ? window : null);
  const targetDoc = getShellHostDocument(typeof window !== 'undefined' ? window : null) || document;
  writeSessionFullscreenFlag(false);
  _programmaticFullscreenExit = true;
  try {
    if (targetDoc?.fullscreenElement && typeof targetDoc.exitFullscreen === 'function') {
      await targetDoc.exitFullscreen();
    } else if (document?.fullscreenElement && typeof document.exitFullscreen === 'function') {
      await document.exitFullscreen();
    }
  } catch (_) {
    /* ignore exit errors */
  } finally {
    _programmaticFullscreenExit = false;
  }
  return Boolean(targetDoc?.fullscreenElement || isNativeDisplayFullscreen(targetWin));
}

export async function applyDisplayModePreference(
  mode,
  { fromUserClick = true, storage = getDefaultDisplayStorage() } = {}
) {
  const normalized = writeDisplayModePreference(mode, storage);
  const supported = isFullscreenSupported();
  if (normalized === 'fullscreen') {
    _userExitedFullscreenThisSession = false;
    let active = false;
    if (fromUserClick) {
      const fsWin =
        getShellHostWindow(typeof window !== 'undefined' ? window : null) ||
        (typeof window !== 'undefined' ? window : null);
      const fsDoc =
        getShellHostDocument(typeof window !== 'undefined' ? window : null) ||
        (typeof document !== 'undefined' ? document : null);
      const curVp = fsWin ? getVisibleViewportSize(fsWin, fsDoc) : { width: 0, height: 0, isPortrait: false };
      _keepPortraitAfterFsToggle = Boolean(
        curVp.width > 0 && curVp.height > 0
          ? curVp.isPortrait
          : fsWin && Number(fsWin.innerWidth || 0) <= Number(fsWin.innerHeight || 0)
      );
      _suppressNextFullscreenLock = true;
      try {
        active = await requestImmersiveFullscreen({ force: true, lockOrientation: false });
      } finally {
        setTimeout(() => {
          _suppressNextFullscreenLock = false;
        }, 400);
      }
    } else {
      const targetWin =
        getShellHostWindow(typeof window !== 'undefined' ? window : null) ||
        (typeof window !== 'undefined' ? window : null);
      const targetDoc = getShellHostDocument(typeof window !== 'undefined' ? window : null) || document;
      active = Boolean(targetDoc?.fullscreenElement || isNativeDisplayFullscreen(targetWin));
    }
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(
          new CustomEvent('made3d:recover-viewport-layout', {
            detail: { restoreFullscreen: false, reason: 'display-mode-fullscreen' },
          })
        );
      } catch (_) {}
    }
    return { mode: normalized, active, supported };
  }
  const activeWin =
    getShellHostWindow(typeof window !== 'undefined' ? window : null) ||
    (typeof window !== 'undefined' ? window : null);
  const activeDoc =
    getShellHostDocument(typeof window !== 'undefined' ? window : null) ||
    (typeof document !== 'undefined' ? document : null);
  const beforeVp = activeWin ? getVisibleViewportSize(activeWin, activeDoc) : { width: 0, height: 0, isPortrait: false };
  const wasLandscape = Boolean(
    beforeVp.width > 0 && beforeVp.height > 0
      ? !beforeVp.isPortrait
      : activeWin && Number(activeWin.innerWidth || 0) > Number(activeWin.innerHeight || 0)
  );
  const wantsLandscape = !_isIOS && (wasLandscape || isMobileLandscapeStored(storage));
  _userExitedFullscreenThisSession = false;
  await exitImmersiveFullscreen();
  let landscapeLocked = false;
  if (fromUserClick && wantsLandscape) {
    landscapeLocked = await tryLockNativeLandscape({ force: true });
  }
  const orientationUnlocked = Boolean(fromUserClick && wasLandscape && !_isIOS && !landscapeLocked);
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(
        new CustomEvent('made3d:recover-viewport-layout', {
          detail: { restoreFullscreen: false, reason: 'display-mode-normal' },
        })
      );
      if (fromUserClick && wasLandscape && !_isIOS) {
        window.dispatchEvent(
          new CustomEvent('made3d:orientation-unlocked-by-exit', {
            detail: { wasLandscape: true, lockSucceeded: landscapeLocked },
          })
        );
      }
    } catch (_) {}
  }
  return { mode: normalized, active: false, supported, orientationUnlocked };
}

let _immersiveFullscreenBound = false;
function bindAndroidImmersiveFullscreen() {
  if (_immersiveFullscreenBound || typeof window === 'undefined' || typeof document === 'undefined') return;
  _immersiveFullscreenBound = true;

  if (readDisplayModePreference() !== 'fullscreen') {
    writeSessionFullscreenFlag(false);
  }

  const hostDoc = getShellHostDocument(window);
  const docs = hostDoc && hostDoc !== document ? [document, hostDoc] : [document];

  const onWindowInterrupted = () => {
    _lastWindowBlurOrHideAt = Date.now();
  };

  const dispatchViewportRecover = (detail) => {
    try {
      window.dispatchEvent(
        new CustomEvent('made3d:recover-viewport-layout', {
          detail,
        })
      );
    } catch (_) {}
  };

  const onFullscreenChange = () => {
    const activeDoc = getShellHostDocument(window) || document;
    const activeWin = getShellHostWindow(window) || window;
    const isFs = Boolean(activeDoc?.fullscreenElement || isNativeDisplayFullscreen(activeWin));
    if (isFs) {
      _userExitedFullscreenThisSession = false;
      if (readDisplayModePreference() === 'fullscreen') {
        writeSessionFullscreenFlag(true);
      }
      if (!_isIOS && !_suppressNextFullscreenLock && !_keepPortraitAfterFsToggle && isMobileLandscapeStored()) {
        void tryLockNativeLandscape();
      }
      dispatchViewportRecover({ restoreFullscreen: false, reason: 'fullscreen-enter' });
    } else if (!_programmaticFullscreenExit && !isFileImportOrPickerActive()) {
      if (isBrowserDownloadActive()) {
        if (readDisplayModePreference() === 'fullscreen') {
          _userExitedFullscreenThisSession = false;
          setTimeout(() => {
            void recoverFullscreenAfterDownload({ force: true });
          }, 320);
        }
        dispatchViewportRecover({
          restoreFullscreen: document.visibilityState === 'visible',
          reason: 'download-fullscreenchange',
        });
        return;
      }
      const droppedBySystemOverlay =
        document.visibilityState !== 'visible' ||
        Date.now() - _lastWindowBlurOrHideAt < 2500;
      if (droppedBySystemOverlay && readDisplayModePreference() === 'fullscreen') {
        _userExitedFullscreenThisSession = false;
        const canRestoreImmediately =
          document.visibilityState === 'visible' &&
          (typeof document.hasFocus !== 'function' || document.hasFocus());
        dispatchViewportRecover({
          restoreFullscreen: canRestoreImmediately,
          reason: 'system-ui-fullscreen-drop',
        });
        return;
      }
      writeSessionFullscreenFlag(false);
      if (readDisplayModePreference() === 'fullscreen') {
        _userExitedFullscreenThisSession = true;
      }
      dispatchViewportRecover({ restoreFullscreen: false, reason: 'fullscreen-exit' });
    }
  };

  const onWindowResumeFromSystemUI = () => {
    const activeDoc = getShellHostDocument(window) || document;
    const activeWin = getShellHostWindow(window) || window;
    const interruptedRecently =
      _lastWindowBlurOrHideAt > 0 && Date.now() - _lastWindowBlurOrHideAt < 15000;
    if (
      interruptedRecently &&
      readDisplayModePreference() === 'fullscreen' &&
      !isFilePickerOrImportInProgress()
    ) {
      _userExitedFullscreenThisSession = false;
    }
    if (!_isIOS && isMobileLandscapeStored()) {
      const vp = getVisibleViewportSize(activeWin, activeDoc);
      if (!vp.width || !vp.height || vp.isPortrait) {
        void tryLockNativeLandscape();
      }
    }
    if (
      document.visibilityState === 'visible' &&
      readDisplayModePreference() === 'fullscreen' &&
      !_userExitedFullscreenThisSession &&
      !isFilePickerOrImportInProgress()
    ) {
      if (!activeDoc?.fullscreenElement && !isNativeDisplayFullscreen(activeWin)) {
        void requestImmersiveFullscreen();
      }
    }
    if (interruptedRecently) {
      dispatchViewportRecover({ restoreFullscreen: false, reason: 'window-resume' });
    }
  };

  for (const d of docs) {
    d?.addEventListener?.('fullscreenchange', onFullscreenChange);
  }
  window.addEventListener('blur', onWindowInterrupted);
  window.addEventListener('focus', onWindowResumeFromSystemUI);
  window.addEventListener('pageshow', onWindowResumeFromSystemUI);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      onWindowInterrupted();
    } else if (document.visibilityState === 'visible') {
      onWindowResumeFromSystemUI();
    }
  });

  const markUserInteracted = () => {
    _hasUserInteracted = true;
  };

  const maybeRestoreFullscreenOnGesture = (e) => {
    _hasUserInteracted = true;
    const nowTap = Date.now();
    if (e?.type === 'pointerup') {
      _lastGesturePointerUpAt = nowTap;
    } else if (e?.type === 'click' && nowTap - _lastGesturePointerUpAt < 350) {
      return;
    }
    if (isFilePickerOrImportInProgress()) return;
    const isTogglingDisplayMode = Boolean(
      e?.target?.closest?.('#btn-pref-display-normal, #btn-pref-display-fullscreen, #btn-studio-display-mode')
    );
    const activeDoc = getShellHostDocument(window) || document;
    const activeWin = getShellHostWindow(window) || window;
    const wantsLandscape = !_isIOS && isMobileLandscapeStored();
    const alreadyFs = Boolean(activeDoc?.fullscreenElement || isNativeDisplayFullscreen(activeWin));
    const wantsFs =
      readDisplayModePreference() === 'fullscreen' &&
      !_userExitedFullscreenThisSession &&
      !isTogglingDisplayMode &&
      !alreadyFs &&
      isFullscreenSupported(window, document);

    const tryLockIfPortrait = () => {
      if (!wantsLandscape || _keepPortraitAfterFsToggle || isTogglingDisplayMode) return;
      const vp = getVisibleViewportSize(activeWin, activeDoc);
      const now = Date.now();
      if ((!vp.width || !vp.height || vp.isPortrait) && now - _lastGestureLandscapeTryAt > 80) {
        _lastGestureLandscapeTryAt = now;
        void tryLockNativeLandscape();
      }
    };

    if (wantsFs) {
      const vp = getVisibleViewportSize(activeWin, activeDoc);
      if (wantsLandscape && (!vp.width || !vp.height || vp.isPortrait)) {
        _lastGestureLandscapeTryAt = Date.now();
      }
      void requestImmersiveFullscreen().then((entered) => {
        if (!entered) {
          tryLockIfPortrait();
        }
      });
      return;
    }

    tryLockIfPortrait();
  };

  for (const d of docs) {
    d?.addEventListener?.('pointerdown', markUserInteracted, { capture: true, passive: true });
    d?.addEventListener?.('keydown', markUserInteracted, { capture: true, passive: true });
    d?.addEventListener?.('pointerup', maybeRestoreFullscreenOnGesture, {
      capture: true,
      passive: true,
    });
    d?.addEventListener?.('click', maybeRestoreFullscreenOnGesture, {
      capture: true,
      passive: true,
    });
  }
}

function syncInstallButtons() {
  if (typeof document === 'undefined') return;
  const buttons = document.querySelectorAll('#btn-pwa-install, [data-pwa-install]');
  const visible = !_isInstalled && (Boolean(_deferredPrompt) || _isIOS);
  for (const btn of buttons) {
    btn.hidden = !visible;
    const labelEl = btn.querySelector('[data-pwa-install-label]');
    if (labelEl) {
      labelEl.textContent = _isIOS && !_deferredPrompt ? 'Instalar en iOS' : 'Instalar app';
    }
  }
}

function showIOSInstallModal() {
  if (typeof document === 'undefined') return;
  injectPWAStyles();
  if (!_iosModalEl) {
    const backdrop = document.createElement('div');
    backdrop.id = 'pwa-ios-modal';
    backdrop.className = 'pwa-ios-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'pwa-ios-title');
    backdrop.innerHTML = `
      <div class="pwa-ios-card">
        <h3 id="pwa-ios-title">Instalar Made3D Studio Beta en iPhone / iPad</h3>
        <p>
          1. Toca el botón <strong>Compartir</strong> en la barra de Safari.<br />
          2. Desliza y pulsa <strong>Añadir a pantalla de inicio</strong>.
        </p>
        <button type="button" class="pwa-ios-close" id="btn-pwa-ios-close">Entendido</button>
      </div>
    `;
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop || e.target?.id === 'btn-pwa-ios-close') {
        backdrop.hidden = true;
      }
    });
    document.body.appendChild(backdrop);
    _iosModalEl = backdrop;
  }
  _iosModalEl.hidden = false;
}

export async function triggerPWAInstall({ onInstalled } = {}) {
  if (_isInstalled) return false;
  if (_deferredPrompt) {
    await _deferredPrompt.prompt();
    const choice = await _deferredPrompt.userChoice;
    if (choice?.outcome === 'accepted') {
      _isInstalled = true;
      _deferredPrompt = null;
      syncInstallButtons();
      onInstalled?.();
      return true;
    }
    return false;
  }
  if (_isIOS) {
    showIOSInstallModal();
    return false;
  }
  return false;
}

const DEFAULT_PICKER_GUARD_MS = 120000;
const RETURN_GRACE_MS = 8000;
const POST_IMPORT_GRACE_MS = 5000;

function getSharedImportGuard() {
  if (typeof window === 'undefined') {
    return { busyCount: 0, pickerOpenUntil: 0, graceUntil: 0, downloadUntil: 0 };
  }
  if (!window.__made3dFileImportGuard) {
    window.__made3dFileImportGuard = {
      busyCount: 0,
      pickerOpenUntil: 0,
      graceUntil: 0,
      downloadUntil: 0,
    };
  }
  return window.__made3dFileImportGuard;
}

export function markFilePickerOpen(durationMs = DEFAULT_PICKER_GUARD_MS) {
  const guard = getSharedImportGuard();
  const ms = Math.max(5000, Number(durationMs) || DEFAULT_PICKER_GUARD_MS);
  guard.pickerOpenUntil = Math.max(guard.pickerOpenUntil, Date.now() + ms);
}

export function markBrowserDownloadActive(durationMs = 4500) {
  const guard = getSharedImportGuard();
  const ms = Math.max(1500, Number(durationMs) || 4500);
  guard.downloadUntil = Math.max(guard.downloadUntil || 0, Date.now() + ms);
}

export function isBrowserDownloadActive() {
  const guard = getSharedImportGuard();
  return Date.now() < (guard.downloadUntil || 0);
}

export async function recoverFullscreenAfterDownload({ force = false } = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (readDisplayModePreference() !== 'fullscreen') return false;
  if (isFileImportOrPickerActive()) return false;
  if (force || isBrowserDownloadActive()) {
    _userExitedFullscreenThisSession = false;
  }
  if (_userExitedFullscreenThisSession) return false;
  const activeDoc = getShellHostDocument(window) || document;
  const activeWin = getShellHostWindow(window) || window;
  if (activeDoc?.fullscreenElement || isNativeDisplayFullscreen(activeWin)) return true;
  return requestImmersiveFullscreen();
}

export function setFileImportBusy(busy) {
  const guard = getSharedImportGuard();
  if (busy) {
    guard.busyCount = (guard.busyCount || 0) + 1;
    guard.pickerOpenUntil = 0;
  } else {
    guard.busyCount = Math.max(0, (guard.busyCount || 0) - 1);
    guard.pickerOpenUntil = 0;
    guard.graceUntil = Math.max(guard.graceUntil, Date.now() + POST_IMPORT_GRACE_MS);
    if (guard.busyCount === 0 && typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      try {
        window.dispatchEvent(
          new CustomEvent('made3d:recover-viewport-layout', {
            detail: { restoreFullscreen: false, reason: 'file-import-complete' },
          })
        );
      } catch (_) {}
    }
  }
}

export function isFilePickerOrImportInProgress() {
  const guard = getSharedImportGuard();
  const now = Date.now();
  return (guard.busyCount || 0) > 0 || now < (guard.pickerOpenUntil || 0);
}

export function isFileImportOrPickerActive() {
  const guard = getSharedImportGuard();
  const now = Date.now();
  return (
    (guard.busyCount || 0) > 0 ||
    now < (guard.pickerOpenUntil || 0) ||
    now < (guard.graceUntil || 0)
  );
}

function isStudioRuntimePage() {
  if (typeof window === 'undefined') return false;
  try {
    return String(window.location?.pathname || '').toLowerCase().endsWith('/studio.html');
  } catch (_) {
    return false;
  }
}

function resolveServiceWorkerTarget() {
  if (typeof window === 'undefined') {
    return { scriptUrl: './sw.js', scope: './' };
  }
  try {
    const loc = new URL(window.location.href);
    const lastSeg = loc.pathname.split('/').pop() || '';
    const baseDirUrl =
      loc.pathname.endsWith('/') || lastSeg.includes('.')
        ? new URL('./', loc.href)
        : new URL(`${loc.pathname}/`, loc.origin);
    return {
      scriptUrl: new URL('sw.js', baseDirUrl.href).href,
      scope: baseDirUrl.href,
    };
  } catch (_) {
    return { scriptUrl: './sw.js', scope: './' };
  }
}

export function initPWA({ onInstalled } = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (_initialized) {
    syncInstallButtons();
    return;
  }
  _initialized = true;

  _isInstalled = detectStandalone();
  _isIOS = detectIOS();

  const onPickerReturnSignal = () => {
    const guard = getSharedImportGuard();
    if ((guard.pickerOpenUntil || 0) > Date.now()) {
      guard.pickerOpenUntil = 0;
      guard.graceUntil = Math.max(guard.graceUntil || 0, Date.now() + RETURN_GRACE_MS);
      try {
        window.dispatchEvent(
          new CustomEvent('made3d:recover-viewport-layout', {
            detail: { restoreFullscreen: false, reason: 'file-picker-return' },
          })
        );
      } catch (_) {}
    }
  };
  window.addEventListener('focus', onPickerReturnSignal);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      onPickerReturnSignal();
    }
  });

  const shouldSuppressBackgroundSwReload = () => {
    const activeWin = getShellHostWindow(window) || window;
    const activeDoc = getShellHostDocument(window) || document;
    return Boolean(
      isFileImportOrPickerActive() ||
        isStudioRuntimePage() ||
        window.__MADE3D_SHELL_HOST__ ||
        isShellChildWindow(window) ||
        window.__made3dNavigating ||
        _hasUserInteracted ||
        _lastGestureLandscapeTryAt > 0 ||
        activeDoc?.fullscreenElement ||
        isNativeDisplayFullscreen(activeWin)
    );
  };

  if ('serviceWorker' in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloadedForController = false;
    let activeRegistration = null;
    navigator.serviceWorker.addEventListener?.('controllerchange', () => {
      if (
        !hadController ||
        reloadedForController ||
        navigator.onLine === false ||
        (document.visibilityState && document.visibilityState !== 'visible') ||
        shouldSuppressBackgroundSwReload()
      ) {
        return;
      }
      try {
        const params = new URLSearchParams(window.location.search);
        if (
          params.get('made3d_preload') === '1' ||
          params.has('__aistudio_auth_token') ||
          params.has('__session_index')
        ) {
          return;
        }
        const lastReload = Number(window.sessionStorage?.getItem('made3d_sw_reload_ts') || 0);
        if (Date.now() - lastReload < 10000) return;
        window.sessionStorage?.setItem('made3d_sw_reload_ts', String(Date.now()));
      } catch (_) {}
      reloadedForController = true;
      window.location.reload();
    });

    const activateWaitingWorker = (registration) => {
      if (registration?.waiting && !shouldSuppressBackgroundSwReload()) {
        registration.waiting.postMessage?.({ type: 'SKIP_WAITING' });
      }
    };

    const safeUpdate = (registration) => {
      if (!registration || navigator.onLine === false || isFileImportOrPickerActive()) return;
      registration.update().catch(() => {});
    };

    const cleanupConflictingRegistrations = async () => {
      if (typeof navigator.serviceWorker.getRegistrations !== 'function') return;
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        regs.map((reg) => {
          const scriptUrl =
            reg?.active?.scriptURL || reg?.waiting?.scriptURL || reg?.installing?.scriptURL || '';
          if (!scriptUrl) return undefined;
          try {
            const parsed = new URL(scriptUrl, window.location.href);
            if (!parsed.pathname.endsWith('/sw.js')) {
              return reg.unregister();
            }
          } catch (_) {}
          return undefined;
        })
      );
    };

    const { scriptUrl, scope } = resolveServiceWorkerTarget();

    cleanupConflictingRegistrations()
      .catch(() => {})
      .finally(() => {
        if (typeof navigator === 'undefined' || !navigator.serviceWorker?.register) return;
        navigator.serviceWorker
          .register(scriptUrl, { scope, updateViaCache: 'none' })
          .then((registration) => {
            if (!registration) return;
            activeRegistration = registration;
            activateWaitingWorker(registration);
            registration.addEventListener?.('updatefound', () => {
              const installing = registration.installing;
              if (!installing) return;
              installing.addEventListener?.('statechange', () => {
                if (
                  installing.state === 'installed' &&
                  navigator.serviceWorker.controller &&
                  !shouldSuppressBackgroundSwReload()
                ) {
                  installing.postMessage?.({ type: 'SKIP_WAITING' });
                }
              });
            });
            const initialUpdateTimer = setTimeout(() => {
              safeUpdate(registration);
            }, 6000);
            initialUpdateTimer?.unref?.();
            window.addEventListener('online', () => {
              safeUpdate(activeRegistration || registration);
            });
            const periodicUpdateTimer = setInterval(() => {
              safeUpdate(registration);
            }, 60 * 60 * 1000);
            periodicUpdateTimer?.unref?.();
          })
          .catch(() => {});
      });
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    _deferredPrompt = e;
    syncInstallButtons();
  });

  window.addEventListener('appinstalled', () => {
    _isInstalled = true;
    _deferredPrompt = null;
    syncInstallButtons();
    onInstalled?.();
  });

  document.addEventListener('click', (e) => {
    const btn = e.target?.closest?.('#btn-pwa-install, [data-pwa-install]');
    if (!btn) return;
    e.preventDefault();
    void triggerPWAInstall({ onInstalled });
  });

  syncInstallButtons();
  bindAndroidImmersiveFullscreen();
  if (!_isIOS && isMobileLandscapeStored()) {
    void tryLockNativeLandscape();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !_isIOS && isMobileLandscapeStored()) {
      void tryLockNativeLandscape();
    }
  });
}
