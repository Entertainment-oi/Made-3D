let _initialized = false;
let _deferredPrompt = null;
let _isInstalled = false;
let _isIOS = false;
let _iosModalEl = null;
let _offlineEl = null;
let _styleInjected = false;

function injectPWAStyles() {
  if (_styleInjected || typeof document === 'undefined') return;
  _styleInjected = true;
  const style = document.createElement('style');
  style.id = 'made3d-pwa-styles';
  style.textContent = `
    .pwa-offline-pill {
      position: fixed;
      left: calc(14px + var(--safe-left, 0px));
      bottom: calc(14px + var(--safe-bottom, 0px));
      max-width: calc(100vw - 28px - var(--safe-left, 0px) - var(--safe-right, 0px));
      z-index: 120;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 7px 12px;
      border-radius: 999px;
      border: 1px solid var(--accent-border, rgba(255, 255, 255, 0.22));
      background: var(--panel-solid, #16181f);
      color: var(--text, #eef0f4);
      font-family: var(--font, sans-serif);
      font-size: 12px;
      font-weight: 600;
      box-shadow: var(--shadow, 0 12px 28px rgba(0, 0, 0, 0.55));
      pointer-events: none;
    }
    html.is-mobile-landscape-90 .pwa-offline-pill {
      left: calc(14px + var(--safe-left, 24px));
      bottom: calc(14px + var(--safe-bottom, 20px));
      max-width: calc(100vw - 28px - var(--safe-left, 24px) - var(--safe-right, 24px));
    }
    .pwa-offline-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--accent, #f59e0b);
      animation: pwaPulse 1.6s ease-in-out infinite;
    }
    @keyframes pwaPulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.45; transform: scale(0.82); }
    }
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
    html.is-mobile-landscape-90 .pwa-ios-backdrop {
      top: 0;
      left: 0;
      right: auto;
      bottom: auto;
      width: var(--app-vw, 100vh);
      height: var(--app-vh, 100vw);
      transform-origin: top left;
      transform: translate3d(100vw, 0, 0) rotate(90deg);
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
const MOBILE_LANDSCAPE_STORAGE_KEY = 'made3d_mobile_landscape_90';
let _inFlightFullscreenPromise = null;

function readSessionFullscreenFlag() {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(FULLSCREEN_SESSION_KEY) === '1';
  } catch (_) {
    return false;
  }
}

function writeSessionFullscreenFlag(active) {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (active) sessionStorage.setItem(FULLSCREEN_SESSION_KEY, '1');
    else sessionStorage.removeItem(FULLSCREEN_SESSION_KEY);
  } catch (_) {}
}

function isMobileLandscapeStored() {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(MOBILE_LANDSCAPE_STORAGE_KEY) === '1';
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

export async function requestImmersiveFullscreen() {
  if (typeof document === 'undefined') return false;
  const targetWin =
    getShellHostWindow(typeof window !== 'undefined' ? window : null) ||
    (typeof window !== 'undefined' ? window : null);
  const targetDoc = getShellHostDocument(typeof window !== 'undefined' ? window : null) || document;
  if (isNativeDisplayFullscreen(targetWin)) {
    writeSessionFullscreenFlag(true);
    return true;
  }
  const root = targetDoc?.documentElement;
  if (!root || typeof root.requestFullscreen !== 'function') return false;
  if (targetDoc.fullscreenElement) {
    writeSessionFullscreenFlag(true);
    return true;
  }
  if (targetDoc.fullscreenEnabled === false) return false;

  const earlyPromise = targetWin ? targetWin.__made3dEarlyFsPromise : null;
  if (earlyPromise && typeof earlyPromise.then === 'function') {
    try {
      const ok = await earlyPromise;
      if (ok || targetDoc.fullscreenElement) {
        writeSessionFullscreenFlag(true);
        return true;
      }
    } catch (_) {}
  }

  if (_inFlightFullscreenPromise) {
    return _inFlightFullscreenPromise;
  }

  _inFlightFullscreenPromise = (async () => {
    try {
      await root.requestFullscreen({ navigationUI: 'hide' });
      writeSessionFullscreenFlag(true);
      return true;
    } catch (_) {
      try {
        await root.requestFullscreen();
        writeSessionFullscreenFlag(true);
        return true;
      } catch (__) {
        return false;
      }
    } finally {
      _inFlightFullscreenPromise = null;
    }
  })();

  return _inFlightFullscreenPromise;
}

let _immersiveFullscreenBound = false;
function bindAndroidImmersiveFullscreen() {
  if (_immersiveFullscreenBound || typeof window === 'undefined' || typeof document === 'undefined') return;
  if (_isIOS || !detectAndroidMobile()) return;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('made3d_preload') === '1') return;
  } catch (_) {}

  _immersiveFullscreenBound = true;
  const getActiveFsDoc = () => getShellHostDocument(window) || document;
  const getActiveFsWin = () => getShellHostWindow(window) || window;
  const hasAnyImmersive = () =>
    Boolean(getActiveFsDoc()?.fullscreenElement || isNativeDisplayFullscreen(getActiveFsWin()));
  const shouldKeepHidden = () => true;
  const shouldAutoRequestWithoutGesture = () =>
    _isInstalled || detectStandalone() || readSessionFullscreenFlag() || isMobileLandscapeStored();
  const tryEnter = (target = null) => {
    if (!shouldKeepHidden()) return;
    if (hasAnyImmersive() || document.visibilityState === 'hidden') return;
    if (isFileImportOrPickerActive()) return;
    if (target?.closest?.('input, select, textarea, [contenteditable], .m3d-select, .m3d-select-trigger, [type="file"], label')) {
      return;
    }
    void requestImmersiveFullscreen();
  };

  if (!isShellChildWindow(window) && shouldAutoRequestWithoutGesture()) {
    void requestImmersiveFullscreen();
  }

  document.addEventListener?.('fullscreenchange', () => {
    if (getActiveFsDoc()?.fullscreenElement) {
      writeSessionFullscreenFlag(true);
    }
  });

  document.addEventListener('touchend', (e) => tryEnter(e.target), { capture: true, passive: true });
  document.addEventListener('pointerup', (e) => tryEnter(e.target), { capture: true, passive: true });
  document.addEventListener('click', (e) => tryEnter(e.target), { capture: true, passive: true });
  window.addEventListener('pageshow', () => {
    if (shouldAutoRequestWithoutGesture()) tryEnter(null);
  });
  window.addEventListener('focus', () => {
    if (shouldAutoRequestWithoutGesture()) tryEnter(null);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && shouldAutoRequestWithoutGesture()) {
      tryEnter(null);
    }
  });
  window.addEventListener('appinstalled', () => {
    setTimeout(() => tryEnter(null), 50);
  });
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

function syncOfflineBanner() {
  if (typeof document === 'undefined' || typeof navigator === 'undefined') return;
  const online = navigator.onLine !== false;
  if (online) {
    if (_offlineEl) _offlineEl.hidden = true;
    return;
  }
  injectPWAStyles();
  if (!_offlineEl) {
    const pill = document.createElement('div');
    pill.id = 'pwa-offline-indicator';
    pill.className = 'pwa-offline-pill';
    pill.setAttribute('role', 'status');
    pill.setAttribute('aria-live', 'polite');
    pill.innerHTML = `
      <span class="pwa-offline-dot" aria-hidden="true"></span>
      <span>Modo sin conexión · Caché local activa</span>
    `;
    document.body.appendChild(pill);
    _offlineEl = pill;
  }
  _offlineEl.hidden = false;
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
    return { busyCount: 0, pickerOpenUntil: 0, graceUntil: 0 };
  }
  if (!window.__made3dFileImportGuard) {
    window.__made3dFileImportGuard = {
      busyCount: 0,
      pickerOpenUntil: 0,
      graceUntil: 0,
    };
  }
  return window.__made3dFileImportGuard;
}

export function markFilePickerOpen(durationMs = DEFAULT_PICKER_GUARD_MS) {
  const guard = getSharedImportGuard();
  const ms = Math.max(5000, Number(durationMs) || DEFAULT_PICKER_GUARD_MS);
  guard.pickerOpenUntil = Math.max(guard.pickerOpenUntil, Date.now() + ms);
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
  }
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
    syncOfflineBanner();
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
    }
  };
  window.addEventListener('focus', onPickerReturnSignal);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      onPickerReturnSignal();
    }
  });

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
        isFileImportOrPickerActive() ||
        isStudioRuntimePage() ||
        window.__MADE3D_SHELL_HOST__ ||
        isShellChildWindow(window)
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
      if (registration?.waiting && !isFileImportOrPickerActive() && !isStudioRuntimePage()) {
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
                  !isFileImportOrPickerActive() &&
                  !isStudioRuntimePage()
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

  window.addEventListener('online', syncOfflineBanner);
  window.addEventListener('offline', syncOfflineBanner);

  syncInstallButtons();
  syncOfflineBanner();
  bindAndroidImmersiveFullscreen();
}
