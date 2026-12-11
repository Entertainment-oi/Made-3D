import { isMobilePhoneDevice, getVisibleViewportSize } from '../../made3d.module.js';
import { syncSafeAreaInsets } from './safeArea.js';
import { requestImmersiveFullscreen } from './pwa.js';

const STORAGE_KEY = 'made3d_mobile_landscape_90';
const TRANSITION_MSG_KEY = 'made3d_transition_msg';
const FULLSCREEN_SESSION_KEY = 'made3d_was_fullscreen';
const PRELOAD_PARAM = 'made3d_preload';
const READY_EVENT_TYPE = 'made3d:preload-ready';

let _navigating = false;
let _bootHideTimer = 0;
let _navResetTimer = 0;
let _lifecycleBound = false;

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
    if (typeof sessionStorage !== 'undefined' && typeof document !== 'undefined' && document.fullscreenElement) {
      sessionStorage.setItem(FULLSCREEN_SESSION_KEY, '1');
    }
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
    return Boolean(document.fullscreenElement);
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
    if (shouldAutoRestoreImmersive() && typeof document !== 'undefined' && !document.fullscreenElement) {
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
    if (shouldAutoRestoreImmersive() && typeof document !== 'undefined' && !document.fullscreenElement) {
      void requestImmersiveFullscreen();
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
