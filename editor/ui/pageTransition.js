import { isMobilePhoneDevice, getVisibleViewportSize } from '../../made3d.module.js';
import { syncSafeAreaInsets } from './safeArea.js';
import {
  requestImmersiveFullscreen,
  getShellHostWindow,
  getShellHostDocument,
  isShellChildWindow,
  isNativeDisplayFullscreen,
} from './pwa.js';

const STORAGE_KEY = 'made3d_mobile_landscape_90';
const TRANSITION_MSG_KEY = 'made3d_transition_msg';
const FULLSCREEN_SESSION_KEY = 'made3d_was_fullscreen';
const PRELOAD_PARAM = 'made3d_preload';
const READY_EVENT_TYPE = 'made3d:preload-ready';
const SHELL_FRAME_ID = 'm3d-shell-frame';
const SHELL_NAVIGATE_EVENT = 'made3d:shell-navigate';
const SHELL_READY_EVENT = 'made3d:shell-ready';
const SHELL_URL_SYNC_EVENT = 'made3d:shell-url-sync';

let _navigating = false;
let _bootHideTimer = 0;
let _navResetTimer = 0;
let _lifecycleBound = false;
let _shellDeactivateHandler = null;
let _shellListenerBound = false;
let _shellActiveFrame = null;
let _shellNavSeq = 0;

function isAndroidPhoneEnv() {
  if (typeof navigator === 'undefined') return false;
  const ua = String(navigator.userAgent || '').toLowerCase();
  if (!ua.includes('android') || /iphone|ipad|ipod/.test(ua)) return false;
  if (typeof navigator.userAgentData?.mobile === 'boolean') {
    return navigator.userAgentData.mobile;
  }
  return ua.includes('mobile') || isMobilePhoneDevice();
}

function shouldAutoRestoreImmersive() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (isPreloadMode() || !isAndroidPhoneEnv()) return false;
  if (isNativeDisplayFullscreen(getShellHostWindow(window) || window)) return false;
  const isStandalone =
    Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches) ||
    Boolean(window.matchMedia?.('(display-mode: fullscreen)')?.matches) ||
    window.navigator?.standalone === true;
  let wasFs = false;
  try {
    wasFs = typeof sessionStorage !== 'undefined' && sessionStorage.getItem(FULLSCREEN_SESSION_KEY) === '1';
  } catch (_) {
    wasFs = false;
  }
  let landscapeEnabled = false;
  try {
    landscapeEnabled = typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY) === '1';
  } catch (_) {
    landscapeEnabled = false;
  }
  return isStandalone || wasFs || landscapeEnabled;
}

function preserveFullscreenBeforeUnload() {
  if (typeof window !== 'undefined') {
    window.__made3dNavigating = true;
  }
  try {
    const activeFsDoc = getShellHostDocument(typeof window !== 'undefined' ? window : null) || (typeof document !== 'undefined' ? document : null);
    if (typeof sessionStorage !== 'undefined' && activeFsDoc?.fullscreenElement) {
      sessionStorage.setItem(FULLSCREEN_SESSION_KEY, '1');
    }
  } catch (_) {}
}

export function registerShellDeactivateHandler(handler) {
  _shellDeactivateHandler = typeof handler === 'function' ? handler : null;
  if (typeof window !== 'undefined') {
    window.__made3dShellPrepareUnload = () => {
      try {
        _shellDeactivateHandler?.();
      } catch (_) {}
    };
  }
}

export function syncShellHistoryUrl(targetUrl) {
  if (typeof window === 'undefined') return;
  if (!isShellChildWindow(window)) return;
  try {
    const resolved = new URL(targetUrl, window.location.href).toString();
    getShellHostWindow(window)?.postMessage(
      { type: SHELL_URL_SYNC_EVENT, url: resolved },
      window.location.origin
    );
  } catch (_) {}
}

export function resetNavigationState() {
  _navigating = false;
  if (typeof window !== 'undefined') {
    window.__made3dNavigating = false;
  }
  if (_navResetTimer) {
    clearTimeout(_navResetTimer);
    _navResetTimer = 0;
  }
}

export function isPreloadMode() {
  try {
    return new URLSearchParams(window.location.search).get(PRELOAD_PARAM) === '1';
  } catch (_) {
    return false;
  }
}

function getLayoutEditorPreviewMode() {
  try {
    const val = new URLSearchParams(window.location.search).get('layoutEditor');
    return val === 'horizontal' || val === 'vertical' ? val : '';
  } catch (_) {
    return '';
  }
}

export function verifyOrientationBeforeSwitch() {
  const isPhone = isMobilePhoneDevice();
  let landscapeEnabled = false;
  try {
    if (isPhone) {
      landscapeEnabled = localStorage.getItem(STORAGE_KEY) === '1';
    }
  } catch (_) {
    landscapeEnabled = false;
  }
  const leMode = getLayoutEditorPreviewMode();
  const forcePreview = isPhone && leMode === 'horizontal';
  const forceVertical = isPhone && leMode === 'vertical';
  const vp =
    typeof window !== 'undefined'
      ? getVisibleViewportSize(window, typeof document !== 'undefined' ? document : null)
      : { width: 0, height: 0, isPortrait: false };
  const isPortrait =
    typeof window !== 'undefined'
      ? vp.width > 0 && vp.height > 0
        ? vp.isPortrait
        : window.innerWidth <= window.innerHeight
      : false;
  const shouldRotate = Boolean(isPhone && !forceVertical && (landscapeEnabled || forcePreview) && isPortrait);
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('is-mobile-landscape-90', shouldRotate);
  }
  const safeRes = syncSafeAreaInsets({ isPhoneOverride: isPhone });
  return {
    isPhone,
    landscapeEnabled: !forceVertical && (landscapeEnabled || forcePreview),
    shouldRotate,
    viewportChanged: Boolean(safeRes?.changed),
  };
}

export async function settleFullscreenBeforeBoot({ maxWaitMs = 260 } = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined' || isPreloadMode()) {
    return false;
  }
  if (!isAndroidPhoneEnv()) {
    const activeDoc = getShellHostDocument(window) || document;
    const activeWin = getShellHostWindow(window) || window;
    return Boolean(activeDoc.fullscreenElement || isNativeDisplayFullscreen(activeWin));
  }

  if (isNativeDisplayFullscreen(getShellHostWindow(window) || window)) {
    verifyOrientationBeforeSwitch();
    return true;
  }

  if (isShellChildWindow(window)) {
    const hostWin = getShellHostWindow(window);
    const hostDoc = getShellHostDocument(window);
    if (hostDoc?.fullscreenElement || isNativeDisplayFullscreen(hostWin)) {
      verifyOrientationBeforeSwitch();
      return true;
    }
    const hostPromise = hostWin?.__made3dEarlyFsPromise || null;
    if (hostPromise && typeof hostPromise.then === 'function') {
      let settleTimer = 0;
      try {
        await Promise.race([
          hostPromise.catch(() => false),
          new Promise((resolve) => {
            settleTimer = setTimeout(() => {
              settleTimer = 0;
              resolve(false);
            }, maxWaitMs);
          }),
        ]);
      } finally {
        if (settleTimer) clearTimeout(settleTimer);
      }
    }
    verifyOrientationBeforeSwitch();
    return Boolean(hostDoc?.fullscreenElement);
  }

  let fsPromise = window.__made3dEarlyFsPromise || null;
  if (!document.fullscreenElement && !fsPromise && shouldAutoRestoreImmersive()) {
    fsPromise = requestImmersiveFullscreen();
  }

  let entered = Boolean(document.fullscreenElement);
  if (!entered && fsPromise && typeof fsPromise.then === 'function') {
    let settleTimer = 0;
    try {
      entered = await Promise.race([
        fsPromise.then((ok) => Boolean(ok || (typeof document !== 'undefined' && document.fullscreenElement))).catch(() => false),
        new Promise((resolve) => {
          settleTimer = setTimeout(() => {
            settleTimer = 0;
            resolve(Boolean(typeof document !== 'undefined' && document.fullscreenElement));
          }, maxWaitMs);
        }),
      ]);
    } finally {
      if (settleTimer) {
        clearTimeout(settleTimer);
        settleTimer = 0;
      }
    }
  }

  if (entered || (typeof document !== 'undefined' && document.fullscreenElement)) {
    if (typeof requestAnimationFrame === 'function') {
      await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    }
    verifyOrientationBeforeSwitch();
  }
  return Boolean(entered || document.fullscreenElement);
}

export function showBootLoader(message = 'Cargando...') {
  if (_bootHideTimer) {
    clearTimeout(_bootHideTimer);
    _bootHideTimer = 0;
  }
  if (typeof document === 'undefined') return;
  const loader = document.getElementById('app-boot-loader');
  const textEl = document.getElementById('app-boot-loader-text');
  if (textEl && message) textEl.textContent = message;
  document.documentElement?.classList.add('is-booting');
  if (loader) {
    if (loader.style && typeof window !== 'undefined' && window.__MADE3D_SHELL_HOST__) {
      loader.style.zIndex = '250';
    }
    loader.classList.remove('is-leaving');
    loader.hidden = false;
  }
}

export function finishPageBoot({ immediate = false } = {}) {
  if (_bootHideTimer) {
    clearTimeout(_bootHideTimer);
    _bootHideTimer = 0;
  }
  try {
    sessionStorage.removeItem(TRANSITION_MSG_KEY);
  } catch (_) {
    /* ignore */
  }
  if (typeof document === 'undefined') return;
  const loader = document.getElementById('app-boot-loader');
  document.documentElement?.classList.remove('is-booting');

  const inShellChild = typeof window !== 'undefined' && isShellChildWindow(window);
  if (inShellChild) {
    if (loader) {
      loader.hidden = true;
      loader.classList.remove('is-leaving');
    }
    try {
      getShellHostWindow(window)?.postMessage(
        {
          type: SHELL_READY_EVENT,
          title: document.title || '',
          url: window.location?.href || '',
        },
        window.location.origin
      );
    } catch (_) {
      try {
        getShellHostWindow(window)?.postMessage(
          {
            type: SHELL_READY_EVENT,
            title: document.title || '',
            url: window.location?.href || '',
          },
          '*'
        );
      } catch (__) {}
    }
    return;
  }

  if (!loader) return;
  if (immediate || loader.hidden) {
    loader.hidden = true;
    loader.classList.remove('is-leaving');
    return;
  }
  loader.classList.add('is-leaving');
  _bootHideTimer = setTimeout(() => {
    _bootHideTimer = 0;
    loader.hidden = true;
    loader.classList.remove('is-leaving');
  }, 190);
}

function bindPageLifecycle() {
  if (_lifecycleBound || typeof window === 'undefined') return;
  _lifecycleBound = true;

  const resyncWithSettle = () => {
    verifyOrientationBeforeSwitch();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => verifyOrientationBeforeSwitch());
    }
    if (typeof setTimeout === 'function') {
      setTimeout(() => verifyOrientationBeforeSwitch(), 160);
    }
  };

  window.addEventListener('pagehide', () => {
    _navigating = false;
    if (_navResetTimer) {
      clearTimeout(_navResetTimer);
      _navResetTimer = 0;
    }
  });

  window.addEventListener('pageshow', (event) => {
    resetNavigationState();
    const activeDoc = getShellHostDocument(window) || document;
    const activeWin = getShellHostWindow(window) || window;
    if (
      shouldAutoRestoreImmersive() &&
      typeof document !== 'undefined' &&
      !activeDoc?.fullscreenElement &&
      !isNativeDisplayFullscreen(activeWin)
    ) {
      void requestImmersiveFullscreen().then(() => resyncWithSettle());
    }
    resyncWithSettle();
    if (event && event.persisted) {
      finishPageBoot({ immediate: true });
    }
  });

  window.visualViewport?.addEventListener?.('resize', verifyOrientationBeforeSwitch);
}

bindPageLifecycle();

export function notifyPreloadReady(targetKind, extra = {}) {
  if (!isPreloadMode()) return false;
  const isPhone = isMobilePhoneDevice();
  let landscapeEnabled = false;
  try {
    landscapeEnabled = isPhone && localStorage.getItem(STORAGE_KEY) === '1';
  } catch (_) {
    landscapeEnabled = false;
  }
  const payload = {
    type: READY_EVENT_TYPE,
    target: targetKind,
    isPhone,
    landscapeEnabled,
    isCssRotated: document.documentElement.classList.contains('is-mobile-landscape-90'),
    ...extra,
  };
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(payload, window.location.origin);
    }
  } catch (_) {
    try {
      window.parent?.postMessage(payload, '*');
    } catch (__) {
      /* ignore */
    }
  }
  return true;
}

function buildPreloadUrl(targetUrl) {
  const url = new URL(targetUrl, window.location.href);
  url.searchParams.set(PRELOAD_PARAM, '1');
  return url.toString();
}

function canUsePersistentShell() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (typeof window.history?.pushState !== 'function') return false;
  if (typeof document.querySelector !== 'function' || typeof document.createElement !== 'function') {
    return false;
  }
  try {
    const proto = String(window.location?.protocol || '');
    if (proto && proto !== 'http:' && proto !== 'https:' && proto !== 'file:') {
      return false;
    }
  } catch (_) {}
  return true;
}

function removeOriginalHostViews() {
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
  try {
    const staleNodes = document.querySelectorAll(
      '.hub-shell, .app-shell, .settings-shell, .hub-modal, .studio-modal, .m3d-corners-modal, .m3d-storage-modal, .pwa-offline-pill, .drop-overlay'
    );
    for (const node of staleNodes) {
      node?.remove?.();
    }
  } catch (_) {}
}

function bindShellHostListeners() {
  if (_shellListenerBound || typeof window === 'undefined') return;
  _shellListenerBound = true;

  window.addEventListener('message', (event) => {
    const data = event?.data;
    if (!data || typeof data !== 'object') return;
    if (event.origin && window.location?.origin && event.origin !== window.location.origin) {
      return;
    }
    if (data.type === SHELL_NAVIGATE_EVENT && typeof data.url === 'string') {
      void navigateShellHost(data.url, {
        targetKind: data.targetKind || 'studio',
        message: data.message || 'Cargando...',
        nextBootMessage: data.nextBootMessage || '',
        timeoutMs: Number(data.timeoutMs) || 8000,
      });
    } else if (data.type === SHELL_URL_SYNC_EVENT && typeof data.url === 'string') {
      try {
        const resolved = new URL(data.url, window.location.href).toString();
        if (typeof window.history?.replaceState === 'function') {
          window.history.replaceState({ made3dShellUrl: resolved }, '', resolved);
        }
      } catch (_) {}
    }
  });

  window.addEventListener('popstate', (event) => {
    if (!window.__MADE3D_SHELL_HOST__) return;
    const nextUrl = event?.state?.made3dShellUrl || window.location.href;
    void navigateShellHost(nextUrl, {
      fromPopState: true,
      message: 'Cargando...',
      timeoutMs: 8000,
    });
  });
}

async function navigateShellHost(
  targetUrl,
  {
    targetKind = 'studio',
    message = 'Preparando...',
    nextBootMessage = '',
    beforePreload = null,
    timeoutMs = 8000,
    fromPopState = false,
  } = {}
) {
  const navId = ++_shellNavSeq;
  _navigating = true;
  if (_navResetTimer) {
    clearTimeout(_navResetTimer);
    _navResetTimer = 0;
  }

  try {
    if (!fromPopState && typeof window.history?.replaceState === 'function' && !window.history.state?.made3dShellUrl) {
      try {
        window.history.replaceState({ made3dShellUrl: window.location.href }, '', window.location.href);
      } catch (_) {}
    }

    window.__MADE3D_SHELL_HOST__ = true;
    document.documentElement?.classList?.add('is-shell-host');
    bindShellHostListeners();

    verifyOrientationBeforeSwitch();
    showBootLoader(nextBootMessage || message);

    try {
      if (typeof beforePreload === 'function') {
        await beforePreload();
      }
    } catch (_) {
      /* continue navigation even if pre-step reports non-fatal error */
    }
    if (navId !== _shellNavSeq) return;

    try {
      _shellDeactivateHandler?.();
      _shellDeactivateHandler = null;
    } catch (_) {}

    if (_shellActiveFrame) {
      try {
        _shellActiveFrame.contentWindow?.__made3dShellPrepareUnload?.();
      } catch (_) {}
      try {
        _shellActiveFrame.src = 'about:blank';
        _shellActiveFrame.remove();
      } catch (_) {}
      _shellActiveFrame = null;
    }

    const resolvedUrl = new URL(targetUrl, window.location.href).toString();
    const frame = document.createElement('iframe');
    frame.id = SHELL_FRAME_ID;
    frame.setAttribute('title', targetKind === 'studio' ? 'Made3D Studio' : 'Made3D');
    frame.setAttribute('allow', 'fullscreen; autoplay; clipboard-read; clipboard-write');
    frame.style.cssText =
      'position:fixed;inset:0;width:100%;height:100%;border:0;margin:0;padding:0;background:var(--bg,#0d0e12);z-index:150;';

    let readyTitle = '';
    const maxWait = Math.max(Number(timeoutMs) || 8000, 10000);

    await new Promise((resolve) => {
      let settled = false;
      let mainTimer = 0;
      let loadGraceTimer = 0;

      const cleanup = () => {
        if (mainTimer) {
          clearTimeout(mainTimer);
          mainTimer = 0;
        }
        if (loadGraceTimer) {
          clearTimeout(loadGraceTimer);
          loadGraceTimer = 0;
        }
        window.removeEventListener('message', onReadyMessage);
        frame.removeEventListener?.('load', onFrameLoad);
      };

      const done = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };

      const onReadyMessage = (event) => {
        if (event.source !== frame.contentWindow) return;
        const data = event.data;
        if (!data || data.type !== SHELL_READY_EVENT) return;
        if (typeof data.title === 'string' && data.title) {
          readyTitle = data.title;
        }
        done();
      };

      const onFrameLoad = () => {
        if (settled || loadGraceTimer) return;
        loadGraceTimer = setTimeout(done, 2600);
      };

      window.addEventListener('message', onReadyMessage);
      frame.addEventListener?.('load', onFrameLoad);
      mainTimer = setTimeout(done, maxWait);

      frame.src = resolvedUrl;
      _shellActiveFrame = frame;
      document.body.appendChild(frame);
    });

    if (navId !== _shellNavSeq) {
      try {
        if (_shellActiveFrame !== frame) {
          frame.src = 'about:blank';
          frame.remove();
        }
      } catch (_) {}
      return;
    }

    removeOriginalHostViews();
    if (!fromPopState && typeof window.history?.pushState === 'function') {
      try {
        window.history.pushState({ made3dShellUrl: resolvedUrl }, '', resolvedUrl);
      } catch (_) {}
    }
    if (readyTitle) {
      try {
        document.title = readyTitle;
      } catch (_) {}
    }
    verifyOrientationBeforeSwitch();
    resetNavigationState();
    finishPageBoot();
  } catch (err) {
    if (navId === _shellNavSeq) {
      resetNavigationState();
      finishPageBoot({ immediate: true });
    }
    throw err;
  }
}

export async function navigateWithPreload(
  targetUrl,
  {
    targetKind = 'studio',
    message = 'Preparando...',
    preloadMessage = 'Verificando orientación y cargando...',
    nextBootMessage = '',
    beforePreload = null,
    timeoutMs = 7000,
  } = {}
) {
  if (_navigating) return;
  _navigating = true;
  if (_navResetTimer) {
    clearTimeout(_navResetTimer);
    _navResetTimer = 0;
  }

  try {
    preserveFullscreenBeforeUnload();
    if (isAndroidPhoneEnv() && !isPreloadMode()) {
      const activeFsDoc = getShellHostDocument(window) || document;
      const activeFsWin = getShellHostWindow(window) || window;
      if (!activeFsDoc?.fullscreenElement && !isNativeDisplayFullscreen(activeFsWin)) {
        void requestImmersiveFullscreen();
      }
    }

    if (isShellChildWindow(window)) {
      verifyOrientationBeforeSwitch();
      showBootLoader(message);
      try {
        if (typeof beforePreload === 'function') {
          await beforePreload();
        }
      } catch (_) {
        /* continue navigation even if pre-step reports non-fatal error */
      }
      const resolvedUrl = new URL(targetUrl, window.location.href).toString();
      const hostWin = getShellHostWindow(window);
      const payload = {
        type: SHELL_NAVIGATE_EVENT,
        url: resolvedUrl,
        targetKind,
        message,
        nextBootMessage,
        timeoutMs,
      };
      _navResetTimer = setTimeout(() => {
        resetNavigationState();
      }, 10000);
      try {
        hostWin?.postMessage(payload, window.location.origin);
      } catch (_) {
        hostWin?.postMessage(payload, '*');
      }
      return;
    }

    if (canUsePersistentShell()) {
      await navigateShellHost(targetUrl, {
        targetKind,
        message,
        nextBootMessage,
        beforePreload,
        timeoutMs,
      });
      return;
    }

    verifyOrientationBeforeSwitch();
    showBootLoader(message);

    try {
      if (typeof beforePreload === 'function') {
        await beforePreload();
      }
    } catch (_) {
      /* continue navigation even if pre-step reports non-fatal error */
    }

    verifyOrientationBeforeSwitch();
    showBootLoader(preloadMessage);

    const preloadUrl = buildPreloadUrl(targetUrl);
    const resolvedBootMsg =
      nextBootMessage ||
      (targetKind === 'studio' ? 'Abriendo estudio 3D...' : 'Abriendo gestor de proyectos...');

    try {
      sessionStorage.setItem(TRANSITION_MSG_KEY, resolvedBootMsg);
    } catch (_) {
      /* ignore */
    }

    await new Promise((resolve) => {
      let settled = false;
      let timer = 0;
      const iframe = document.createElement('iframe');

      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = 0;
        }
        window.removeEventListener('message', onMessage);
        try {
          iframe.src = 'about:blank';
          iframe.remove();
        } catch (_) {
          /* ignore */
        }
      };

      const done = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };

      const onMessage = (event) => {
        if (event.source !== iframe.contentWindow) return;
        const data = event.data;
        if (!data || data.type !== READY_EVENT_TYPE) return;
        if (targetKind && data.target && data.target !== targetKind) return;
        verifyOrientationBeforeSwitch();
        done();
      };

      window.addEventListener('message', onMessage);
      timer = setTimeout(done, timeoutMs);

      iframe.setAttribute('aria-hidden', 'true');
      iframe.tabIndex = -1;
      iframe.style.cssText =
        'position:fixed;inset:0;width:100%;height:100%;border:0;opacity:0;pointer-events:none;z-index:-1;';
      iframe.src = preloadUrl;
      document.body.appendChild(iframe);
    });

    preserveFullscreenBeforeUnload();
    _navResetTimer = setTimeout(() => {
      resetNavigationState();
      finishPageBoot({ immediate: true });
    }, 10000);

    window.location.href = targetUrl;
  } catch (err) {
    resetNavigationState();
    finishPageBoot({ immediate: true });
    throw err;
  }
}
