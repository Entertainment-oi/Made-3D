import { isMobilePhoneDevice, getVisibleViewportSize } from '../../src/core/viewportCoords.js';
import { syncSafeAreaInsets } from './safeArea.js';
import {
  MOBILE_LANDSCAPE_STORAGE_KEY,
  applyDisplayModePreference,
  isFullscreenSupported,
  isNativeDisplayFullscreen,
  readDisplayModePreference,
  requestImmersiveFullscreen,
  tryLockNativeLandscape,
  tryUnlockNativeOrientation,
  getShellHostWindow,
  getShellHostDocument,
} from './pwa.js';
import { readLanguagePreference } from './languagePreferences.js';

export { MOBILE_LANDSCAPE_STORAGE_KEY };

const PORTRAIT_OVERLAY_ID = 'm3d-rotate-phone-overlay';
const PORTRAIT_STYLE_ID = 'm3d-rotate-phone-styles';

let _overlayEl = null;
let _styleInjected = false;
let _guardBound = false;

function getDefaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch (_) {
    return null;
  }
}

export function readMobileLandscapePreference(storage = getDefaultStorage()) {
  if (!storage || typeof storage.getItem !== 'function') return false;
  try {
    return storage.getItem(MOBILE_LANDSCAPE_STORAGE_KEY) === '1';
  } catch (_) {
    return false;
  }
}

export function writeMobileLandscapePreference(enabled, storage = getDefaultStorage()) {
  const next = Boolean(enabled);
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(MOBILE_LANDSCAPE_STORAGE_KEY, next ? '1' : '0');
    } catch (_) {
      /* ignore storage errors */
    }
  }
  return next;
}

function isIOSDevice() {
  if (typeof navigator === 'undefined') return false;
  const ua = String(navigator.userAgent || '').toLowerCase();
  const isTouchMac = ua.includes('macintosh') && Number(navigator.maxTouchPoints || 0) > 1;
  return /iphone|ipod|ipad/.test(ua) || isTouchMac;
}

function canLockNativeLandscape() {
  if (isIOSDevice()) return false;
  const targetWin =
    getShellHostWindow(typeof window !== 'undefined' ? window : null) ||
    (typeof window !== 'undefined' ? window : null);
  const targetScreen = targetWin?.screen || (typeof screen !== 'undefined' ? screen : null);
  if (!targetScreen) return false;
  return typeof targetScreen.orientation?.lock === 'function';
}

function isPreloadSearch() {
  try {
    return new URLSearchParams(window.location.search).get('made3d_preload') === '1';
  } catch (_) {
    return false;
  }
}

function getLayoutEditorMode() {
  try {
    const val = new URLSearchParams(window.location.search).get('layoutEditor');
    return val === 'horizontal' || val === 'vertical' ? val : '';
  } catch (_) {
    return '';
  }
}

function dispatchOrientationPreferenceEvent(enabled, { fromApply = false } = {}) {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent('made3d:orientationchange', {
          detail: { horizontal: Boolean(enabled), fromApply },
        })
      );
    }
  } catch (_) {}
}

function injectPortraitOverlayStyles(doc = document) {
  if (_styleInjected || !doc?.head || doc.getElementById?.(PORTRAIT_STYLE_ID)) {
    _styleInjected = true;
    return;
  }
  _styleInjected = true;
  const style = doc.createElement('style');
  style.id = PORTRAIT_STYLE_ID;
  style.textContent = `
    .m3d-rotate-overlay {
      position: fixed;
      inset: 0;
      z-index: 9999;
      display: flex;
      align-items: center;
      justify-content: center;
      padding:
        calc(24px + env(safe-area-inset-top, 0px))
        calc(24px + env(safe-area-inset-right, 0px))
        calc(24px + env(safe-area-inset-bottom, 0px))
        calc(24px + env(safe-area-inset-left, 0px));
      background:
        radial-gradient(circle at 50% 35%, var(--accent-soft, rgba(245, 158, 11, 0.14)), transparent 60%),
        var(--bg, #0d0e12);
      color: var(--text, #eef0f4);
      font-family: var(--font, 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif);
      text-align: center;
      opacity: 1;
      transition: opacity 0.2s ease;
    }
    .m3d-rotate-overlay[hidden] {
      display: none !important;
    }
    @media (orientation: landscape) {
      .m3d-rotate-overlay {
        display: none !important;
      }
    }
    .m3d-rotate-card {
      width: 100%;
      max-width: 340px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 14px;
      padding: 26px 22px 22px;
      border-radius: 20px;
      background: var(--panel-solid, #16181f);
      border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.14));
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
    }
    .m3d-rotate-stage {
      width: 90px;
      height: 90px;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 24px;
      background: var(--accent-soft, rgba(245, 158, 11, 0.14));
      border: 1px solid var(--accent-border, rgba(245, 158, 11, 0.35));
      color: var(--accent, #f59e0b);
    }
    .m3d-rotate-phone-svg {
      width: 50px;
      height: 50px;
      transform-origin: center center;
      animation: m3d-rotate-phone-hint 2.4s cubic-bezier(0.45, 0.05, 0.25, 1) infinite;
    }
    @keyframes m3d-rotate-phone-hint {
      0%, 16% {
        transform: rotate(0deg);
      }
      45%, 76% {
        transform: rotate(-90deg);
      }
      100% {
        transform: rotate(0deg);
      }
    }
    .m3d-rotate-title {
      margin: 0;
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: var(--text, #eef0f4);
      line-height: 1.2;
    }
    .m3d-rotate-desc {
      margin: 0;
      font-size: 13.5px;
      line-height: 1.5;
      color: var(--text-dim, #a0a7b5);
    }
    .m3d-rotate-tip {
      margin: 0;
      font-size: 12px;
      line-height: 1.45;
      color: var(--text-dim, #8d95a6);
      padding: 10px 12px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(255, 255, 255, 0.07);
    }
    .m3d-rotate-actions {
      width: 100%;
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-top: 2px;
    }
    .m3d-rotate-btn {
      width: 100%;
      min-height: 42px;
      padding: 10px 16px;
      border-radius: 12px;
      border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.16));
      background: var(--panel-hover, rgba(255, 255, 255, 0.08));
      color: var(--text, #eef0f4);
      font-family: inherit;
      font-size: 13.5px;
      font-weight: 600;
      cursor: pointer;
      transition: transform 0.14s ease, background 0.14s ease;
    }
    .m3d-rotate-btn.is-primary {
      background: var(--accent, #f59e0b);
      border-color: var(--accent, #f59e0b);
      color: var(--accent-contrast, #111215);
      font-weight: 700;
    }
    .m3d-rotate-btn:active {
      transform: scale(0.98);
    }
    @media (prefers-reduced-motion: reduce) {
      .m3d-rotate-phone-svg {
        animation: none;
        transform: rotate(-90deg);
      }
    }
  `;
  doc.head.appendChild(style);
}

function getCopy({ androidExitFlip = false } = {}) {
  const isEn = readLanguagePreference() === 'en';
  if (androidExitFlip) {
    return isEn
      ? {
          title: 'Left landscape mode',
          desc: 'Your browser released the landscape lock when leaving fullscreen. Tap below to return to landscape or continue in portrait.',
          tip: 'If required by your browser, returning to landscape will also re-enable fullscreen.',
          landscapeBtn: 'Return to landscape',
          portraitBtn: 'Use in portrait',
        }
      : {
          title: 'Se salió del modo horizontal',
          desc: 'Tu navegador quitó el bloqueo horizontal al salir de pantalla completa. Pulsa abajo para volver a horizontal o continuar en vertical.',
          tip: 'Si tu navegador lo requiere, al volver a horizontal también se activará pantalla completa.',
          landscapeBtn: 'Volver a horizontal',
          portraitBtn: 'Usar en vertical',
        };
  }
  return isEn
    ? {
        title: 'Turn your phone sideways',
        desc: 'Landscape mode is enabled. Rotate your iPhone sideways to use Made3D Studio in native landscape.',
        tip: 'Make sure Orientation Lock is turned off in iPhone Control Center.',
        landscapeBtn: 'Return to landscape',
        portraitBtn: 'Use in portrait',
      }
    : {
        title: 'Voltea tu teléfono',
        desc: 'Tienes activado el modo horizontal. Gira tu iPhone de lado para usar Made3D Studio en horizontal nativo.',
        tip: 'Asegúrate de no tener activado el bloqueo de orientación en el Centro de control de iPhone.',
        landscapeBtn: 'Volver a horizontal',
        portraitBtn: 'Usar en vertical',
      };
}

function ensureOverlayElement() {
  if (typeof document === 'undefined' || !document.body) return null;
  if (_overlayEl && _overlayEl.isConnected) return _overlayEl;
  injectPortraitOverlayStyles(document);

  let el = document.getElementById(PORTRAIT_OVERLAY_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = PORTRAIT_OVERLAY_ID;
    el.className = 'm3d-rotate-overlay';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'm3d-rotate-title');
    el.hidden = true;
    el.innerHTML = `
      <div class="m3d-rotate-card">
        <div class="m3d-rotate-stage" aria-hidden="true">
          <svg class="m3d-rotate-phone-svg" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
            <rect x="18" y="8" width="28" height="48" rx="6" />
            <line x1="27" y1="14" x2="37" y2="14" stroke-width="2.5" />
            <circle cx="32" cy="49" r="1.8" fill="currentColor" stroke="none" />
          </svg>
        </div>
        <h2 id="m3d-rotate-title" class="m3d-rotate-title"></h2>
        <p id="m3d-rotate-desc" class="m3d-rotate-desc"></p>
        <p id="m3d-rotate-tip" class="m3d-rotate-tip"></p>
        <div class="m3d-rotate-actions">
          <button type="button" id="m3d-rotate-landscape-btn" class="m3d-rotate-btn is-primary" hidden></button>
          <button type="button" id="m3d-rotate-portrait-btn" class="m3d-rotate-btn"></button>
        </div>
      </div>
    `;
    const landscapeBtn = el.querySelector?.('#m3d-rotate-landscape-btn');
    landscapeBtn?.addEventListener?.('click', async () => {
      _androidNormalExitFlip = false;
      _androidNormalExitSeenPortrait = false;
      _androidNormalExitAt = 0;
      writeMobileLandscapePreference(true);
      let locked = await tryLockNativeLandscape({ force: true });
      if (!locked && isFullscreenSupported()) {
        const fsRes = await applyDisplayModePreference('fullscreen', { fromUserClick: true });
        if (fsRes?.active) {
          locked = await tryLockNativeLandscape({ force: true });
        }
      }
      dispatchOrientationPreferenceEvent(true, { fromApply: true });
      syncSafeAreaInsets({ isPhoneOverride: isMobilePhoneDevice() });
      syncPortraitRotateOverlay();
    });
    const portraitBtn = el.querySelector?.('#m3d-rotate-portrait-btn');
    portraitBtn?.addEventListener?.('click', () => {
      _androidNormalExitFlip = false;
      _androidNormalExitSeenPortrait = false;
      _androidNormalExitAt = 0;
      writeMobileLandscapePreference(false);
      tryUnlockNativeOrientation();
      dispatchOrientationPreferenceEvent(false);
      syncPortraitRotateOverlay();
    });
    document.body.appendChild(el);
  }
  _overlayEl = el;
  return el;
}

let _androidNormalExitFlip = false;
let _androidNormalExitAt = 0;
let _androidNormalExitSeenPortrait = false;

export function syncPortraitRotateOverlay() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (isPreloadSearch()) return false;

  const isPhone = isMobilePhoneDevice();
  const horizontalEnabled = readMobileLandscapePreference();
  const isIOS = isIOSDevice();
  const leMode = getLayoutEditorMode();
  const vp = getVisibleViewportSize(window, document);
  const isPortrait =
    vp.width > 0 && vp.height > 0 ? vp.isPortrait : window.innerWidth <= window.innerHeight;

  if (readDisplayModePreference() === 'fullscreen') {
    _androidNormalExitFlip = false;
    _androidNormalExitSeenPortrait = false;
    _androidNormalExitAt = 0;
  } else if (_androidNormalExitFlip) {
    if (isPortrait) {
      _androidNormalExitSeenPortrait = true;
    } else if (_androidNormalExitSeenPortrait || Date.now() - _androidNormalExitAt > 2500) {
      _androidNormalExitFlip = false;
      _androidNormalExitSeenPortrait = false;
      _androidNormalExitAt = 0;
    }
  }

  // En iPhone/iOS aparece cuando el modo horizontal está activo en vertical.
  // En Android solo aparece si al salir de pantalla completa a normal el navegador soltó el giro horizontal.
  const showForIOS = Boolean(isPhone && isIOS && horizontalEnabled && isPortrait && leMode !== 'vertical');
  const showForAndroidExit = Boolean(isPhone && !isIOS && _androidNormalExitFlip && isPortrait && leMode !== 'vertical');
  const shouldShow = showForIOS || showForAndroidExit;

  if (!shouldShow) {
    if (_overlayEl) _overlayEl.hidden = true;
    document.documentElement?.classList?.remove('needs-native-rotate');
    return false;
  }

  const el = ensureOverlayElement();
  if (!el) return false;
  const copy = getCopy({ androidExitFlip: showForAndroidExit });
  const titleEl = el.querySelector?.('#m3d-rotate-title');
  const descEl = el.querySelector?.('#m3d-rotate-desc');
  const tipEl = el.querySelector?.('#m3d-rotate-tip');
  const landscapeBtnEl = el.querySelector?.('#m3d-rotate-landscape-btn');
  const portraitBtnEl = el.querySelector?.('#m3d-rotate-portrait-btn');
  if (titleEl) titleEl.textContent = copy.title;
  if (descEl) descEl.textContent = copy.desc;
  if (tipEl) tipEl.textContent = copy.tip;
  if (landscapeBtnEl) {
    landscapeBtnEl.textContent = copy.landscapeBtn;
    landscapeBtnEl.hidden = !showForAndroidExit;
  }
  if (portraitBtnEl) portraitBtnEl.textContent = copy.portraitBtn;

  el.hidden = false;
  document.documentElement?.classList?.add('needs-native-rotate');
  return true;
}

export function initNativeLandscapeGuard() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const applyStoredOrientation = () => {
    const isPhone = isMobilePhoneDevice();
    if (isPhone && readMobileLandscapePreference()) {
      if (canLockNativeLandscape()) {
        void tryLockNativeLandscape();
      }
    } else if (isPhone && !readMobileLandscapePreference()) {
      tryUnlockNativeOrientation();
    }
  };

  if (_guardBound) {
    applyStoredOrientation();
    syncPortraitRotateOverlay();
    return;
  }
  _guardBound = true;

  let _settleTimer = null;
  let _lastGestureTryAt = 0;

  const onSync = () => {
    syncSafeAreaInsets({ isPhoneOverride: isMobilePhoneDevice() });
    syncPortraitRotateOverlay();
    if (_settleTimer) clearTimeout(_settleTimer);
    _settleTimer = setTimeout(() => {
      _settleTimer = null;
      syncSafeAreaInsets({ isPhoneOverride: isMobilePhoneDevice() });
      syncPortraitRotateOverlay();
    }, 180);
  };

  const onResume = (ev) => {
    if (!ev?.detail?.fromApply) {
      applyStoredOrientation();
    }
    onSync();
  };

  const onGestureLock = () => {
    const isPhone = isMobilePhoneDevice();
    if (!isPhone || isIOSDevice() || !readMobileLandscapePreference()) return;
    const vp = getVisibleViewportSize(window, document);
    const isPortrait =
      vp.width > 0 && vp.height > 0 ? vp.isPortrait : window.innerWidth <= window.innerHeight;
    if (!isPortrait) return;
    const activeWin = getShellHostWindow(window) || window;
    const activeDoc = getShellHostDocument(window) || document;
    const isFsActive = Boolean(activeDoc?.fullscreenElement || isNativeDisplayFullscreen(activeWin));
    if (!isFsActive && readDisplayModePreference() === 'fullscreen' && isFullscreenSupported(window, document)) {
      // pwa.js enters fullscreen on the same user gesture and immediately awaits landscape lock
      return;
    }
    const now = Date.now();
    if (now - _lastGestureTryAt < 80) return;
    _lastGestureTryAt = now;
    if (canLockNativeLandscape()) {
      void tryLockNativeLandscape();
    }
  };

  window.addEventListener('resize', onSync);
  window.addEventListener('orientationchange', onSync);
  window.visualViewport?.addEventListener?.('resize', onSync);
  window.addEventListener('focus', onResume);
  window.addEventListener('made3d:languagechange', syncPortraitRotateOverlay);
  window.addEventListener('made3d:orientationchange', onResume);
  window.addEventListener('made3d:orientation-unlocked-by-exit', () => {
    _androidNormalExitFlip = true;
    _androidNormalExitAt = Date.now();
    _androidNormalExitSeenPortrait = false;
    onSync();
    setTimeout(onSync, 350);
    setTimeout(onSync, 850);
  });
  window.addEventListener('pageshow', onResume);
  window.addEventListener('storage', (e) => {
    if (!e || !e.key || e.key === MOBILE_LANDSCAPE_STORAGE_KEY) {
      onResume();
    }
  });
  document.addEventListener('fullscreenchange', onResume);
  document.addEventListener('pointerup', onGestureLock, { capture: true, passive: true });
  document.addEventListener('click', onGestureLock, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      onResume();
    }
  });

  applyStoredOrientation();
  syncPortraitRotateOverlay();
}

export function createMobileLandscapeController({
  btnVertical = null,
  btnHorizontal = null,
  stateLabel = null,
  deviceHintEl = null,
  onSyncLayout = null,
  onStatus = null,
} = {}) {
  initNativeLandscapeGuard();

  const syncUI = () => {
    const isPhone = isMobilePhoneDevice();
    const prefEnabled = readMobileLandscapePreference();
    const ios = isIOSDevice();
    const isEn = readLanguagePreference() === 'en';
    const horizontalActive = isPhone && prefEnabled;

    if (btnVertical) {
      btnVertical.disabled = !isPhone;
      btnVertical.classList.toggle('is-active', !isPhone || !prefEnabled);
      btnVertical.setAttribute('aria-pressed', !isPhone || !prefEnabled ? 'true' : 'false');
    }
    if (btnHorizontal) {
      btnHorizontal.disabled = !isPhone;
      btnHorizontal.classList.toggle('is-active', horizontalActive);
      btnHorizontal.setAttribute('aria-pressed', horizontalActive ? 'true' : 'false');
    }
    if (stateLabel) {
      if (!isPhone) {
        stateLabel.textContent = isEn ? 'Phone only' : 'Solo teléfono';
      } else if (prefEnabled) {
        stateLabel.textContent = isEn ? 'Landscape' : 'Horizontal';
      } else {
        stateLabel.textContent = isEn ? 'Portrait' : 'Vertical';
      }
    }
    if (deviceHintEl) {
      if (!isPhone) {
        deviceHintEl.textContent = isEn
          ? 'On laptops and desktops the view always stays standard. Switching between landscape and portrait is only enabled on mobile phones.'
          : 'En laptops y escritorio la vista permanece estándar. El cambio entre horizontal y vertical solo se habilita en teléfonos móviles.';
      } else if (ios) {
        deviceHintEl.textContent = prefEnabled
          ? isEn
            ? 'Landscape enabled: turn your iPhone sideways (with Orientation Lock off) for native landscape.'
            : 'Modo horizontal activado: gira tu iPhone de lado (sin bloqueo de orientación) para usar horizontal nativo.'
          : isEn
            ? 'Portrait mode active. Select Landscape if you want Made3D Studio to prompt for sideways orientation on iPhone.'
            : 'Modo vertical activo. Elige Horizontal si quieres que Made3D use orientación horizontal en tu iPhone.';
      } else {
        deviceHintEl.textContent = prefEnabled
          ? isEn
            ? 'Native landscape enabled: the Android PWA and fullscreen view rotate horizontally with your system status bar and keyboard.'
            : 'Horizontal nativo activado: la PWA y pantalla completa giran nativamente a horizontal con la hora y teclado en horizontal.'
          : isEn
            ? 'Portrait mode active. Enable Landscape to rotate the installed PWA natively to horizontal.'
            : 'Modo vertical activo. Activa Horizontal para que la PWA gire nativamente a horizontal.';
      }
    }
  };

  const enable = async () => {
    const isPhone = isMobilePhoneDevice();
    if (!isPhone) return false;

    writeMobileLandscapePreference(true);
    let locked = false;
    if (!isIOSDevice()) {
      locked = await tryLockNativeLandscape({ force: true });
      if (!locked && isFullscreenSupported()) {
        const fsOk = await requestImmersiveFullscreen({ force: true });
        if (fsOk) {
          locked = await tryLockNativeLandscape({ force: true });
        }
      }
    }

    dispatchOrientationPreferenceEvent(true, { fromApply: true });
    syncPortraitRotateOverlay();
    syncUI();
    if (typeof onSyncLayout === 'function') onSyncLayout(true, false);

    if (typeof onStatus === 'function') {
      const isEn = readLanguagePreference() === 'en';
      if (isIOSDevice()) {
        onStatus(
          isEn
            ? 'Landscape enabled: turn your iPhone sideways to continue.'
            : 'Modo horizontal activado: gira tu iPhone de lado.'
        );
      } else if (locked) {
        onStatus(isEn ? 'Native landscape enabled.' : 'Modo horizontal nativo activado.');
      } else {
        onStatus(
          isEn
            ? 'Landscape preference saved (install PWA or rotate device for native lock).'
            : 'Preferencia horizontal guardada (en la PWA instalada gira automáticamente).'
        );
      }
    }
    return true;
  };

  const disable = () => {
    _androidNormalExitFlip = false;
    _androidNormalExitSeenPortrait = false;
    _androidNormalExitAt = 0;
    writeMobileLandscapePreference(false);
    tryUnlockNativeOrientation();
    dispatchOrientationPreferenceEvent(false, { fromApply: true });
    syncPortraitRotateOverlay();
    syncUI();
    if (typeof onSyncLayout === 'function') onSyncLayout(false, false);

    if (typeof onStatus === 'function') {
      const isEn = readLanguagePreference() === 'en';
      onStatus(isEn ? 'Portrait mode enabled.' : 'Modo vertical activado.');
    }
    return false;
  };

  const toggle = () => (readMobileLandscapePreference() ? disable() : enable());

  const syncFromStorage = () => {
    const prefEnabled = readMobileLandscapePreference();
    if (isMobilePhoneDevice()) {
      if (prefEnabled && canLockNativeLandscape()) {
        void tryLockNativeLandscape();
      } else if (!prefEnabled) {
        tryUnlockNativeOrientation();
      }
    }
    syncPortraitRotateOverlay();
    syncUI();
    if (typeof onSyncLayout === 'function') onSyncLayout(prefEnabled, false);
  };

  btnVertical?.addEventListener('click', () => {
    disable();
  });
  btnHorizontal?.addEventListener('click', () => {
    void enable();
  });

  if (typeof window !== 'undefined') {
    const onWindowSync = () => {
      syncPortraitRotateOverlay();
      syncUI();
    };
    window.addEventListener('resize', onWindowSync);
    window.addEventListener('orientationchange', onWindowSync);
    window.addEventListener('made3d:languagechange', onWindowSync);
    window.addEventListener('made3d:orientationchange', syncUI);
    window.addEventListener('storage', (e) => {
      if (!e || !e.key || e.key === MOBILE_LANDSCAPE_STORAGE_KEY) {
        syncFromStorage();
      }
    });
  }

  syncUI();

  return {
    isEnabled: () => {
      if (typeof window === 'undefined') return false;
      const vp = getVisibleViewportSize(window, typeof document !== 'undefined' ? document : null);
      return !vp.isPortrait;
    },
    enable,
    disable,
    toggle,
    syncUI,
    syncFromStorage,
    getDeviceState: () => {
      const vp =
        typeof window !== 'undefined'
          ? getVisibleViewportSize(window, typeof document !== 'undefined' ? document : null)
          : { isPortrait: false };
      return {
        isPhone: isMobilePhoneDevice(),
        isIOS: isIOSDevice(),
        preferenceEnabled: readMobileLandscapePreference(),
        landscape90: false,
        isCssRotated: false,
        isPortrait: vp.isPortrait,
      };
    },
  };
}
