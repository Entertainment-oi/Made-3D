import { isMobilePhoneDevice, getVisibleViewportSize } from '../../src/core/viewportCoords.js';
import {
  getShellHostWindow,
  getShellHostDocument,
  isNativeDisplayFullscreen,
  readDisplayModePreference,
  isFileImportOrPickerActive,
} from './pwa.js';

export const SAFE_AREA_STORAGE_KEY = 'made3d_safe_area_insets_v1';
export const SCREEN_CORNERS_STORAGE_KEY = 'made3d_screen_corners_v1';
const FULLSCREEN_VP_SESSION_KEY = 'made3d_fs_vp_v1';
const FULLSCREEN_VP_LOCAL_KEY = 'made3d_pwa_fs_vp_v1';
const EDGES = ['top', 'right', 'bottom', 'left'];
const MAX_SAFE_INSET_PX = 120;

let _envProbe = null;
let _fixedViewportProbe = null;
let _boundCleanup = null;
let _cornersStyleInjected = false;
let _cornersModalEl = null;
let _seenFullscreenInPage = false;
let _wasFullscreenLastSync = false;
let _lastFsEnterAt = 0;
let _lastSyncBucket = '';
let _fullscreenVpCache = { portrait: null, landscape: null };

function createZeroInsets() {
  return { top: 0, right: 0, bottom: 0, left: 0 };
}

function clampInsetPx(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(MAX_SAFE_INSET_PX, Math.round(n * 10) / 10);
}

function normalizeEdgeGroup(raw) {
  const out = createZeroInsets();
  if (!raw || typeof raw !== 'object') return out;
  for (const edge of EDGES) {
    out[edge] = clampInsetPx(raw[edge]);
  }
  return out;
}

export function normalizeScreenCorners(value) {
  if (value === 'rounded' || value === 'square') return value;
  return null;
}

export function readScreenCornersPreference(
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    return normalizeScreenCorners(storage.getItem(SCREEN_CORNERS_STORAGE_KEY));
  } catch (_) {
    return null;
  }
}

export function writeScreenCornersPreference(
  value,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const normalized = normalizeScreenCorners(value);
  if (storage) {
    try {
      if (normalized) {
        storage.setItem?.(SCREEN_CORNERS_STORAGE_KEY, normalized);
      } else {
        storage.removeItem?.(SCREEN_CORNERS_STORAGE_KEY);
      }
    } catch (_) {
      /* ignore quota / privacy errors */
    }
  }
  return normalized;
}

export function getSafeAreaBucket(
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null
) {
  const { width, height, isPortrait } = getVisibleViewportSize(win, doc);
  if (width > 0 && height > 0) {
    return isPortrait ? 'portrait' : 'landscape';
  }
  const w = Number(win?.innerWidth || 0);
  const h = Number(win?.innerHeight || 0);
  return w > h ? 'landscape' : 'portrait';
}

function isStandaloneDisplayMode(
  win = typeof window !== 'undefined' ? window : null,
  nav = typeof navigator !== 'undefined' ? navigator : null
) {
  try {
    if (nav?.standalone === true) return true;
    return Boolean(
      typeof win?.matchMedia === 'function' &&
        (win.matchMedia('(display-mode: standalone)')?.matches ||
          win.matchMedia('(display-mode: fullscreen)')?.matches)
    );
  } catch (_) {
    return false;
  }
}

function readFullscreenSessionViewport(
  win = typeof window !== 'undefined' ? window : null,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const out = {
    portrait: _fullscreenVpCache.portrait ? { ..._fullscreenVpCache.portrait } : null,
    landscape: _fullscreenVpCache.landscape ? { ..._fullscreenVpCache.landscape } : null,
  };
  const mergeRaw = (raw) => {
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      for (const b of ['portrait', 'landscape']) {
        const item = parsed?.[b];
        const w = Math.round(Number(item?.width || 0));
        const h = Math.round(Number(item?.height || 0));
        if (w >= 100 && h >= 100 && (!out[b] || (w >= out[b].width && h >= out[b].height))) {
          out[b] = { width: w, height: h };
        }
      }
    } catch (_) {}
  };
  try {
    const ss = win?.sessionStorage || (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
    mergeRaw(ss?.getItem?.(FULLSCREEN_VP_SESSION_KEY));
  } catch (_) {}
  try {
    mergeRaw(storage?.getItem?.(FULLSCREEN_VP_LOCAL_KEY));
  } catch (_) {}
  return out;
}

function writeFullscreenSessionViewport(
  bucket,
  width,
  height,
  win = typeof window !== 'undefined' ? window : null,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const w = Math.round(Number(width || 0));
  const h = Math.round(Number(height || 0));
  if (w < 100 || h < 100 || (bucket !== 'portrait' && bucket !== 'landscape')) return;
  _fullscreenVpCache[bucket] = { width: w, height: h };
  const prev = readFullscreenSessionViewport(win, storage);
  prev[bucket] = { width: w, height: h };
  const serialized = JSON.stringify(prev);
  try {
    const ss = win?.sessionStorage || (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
    ss?.setItem?.(FULLSCREEN_VP_SESSION_KEY, serialized);
  } catch (_) {}
  try {
    storage?.setItem?.(FULLSCREEN_VP_LOCAL_KEY, serialized);
  } catch (_) {}
}

function isPreloadSearch(win = typeof window !== 'undefined' ? window : null) {
  try {
    return new URLSearchParams(win?.location?.search || '').get('made3d_preload') === '1';
  } catch (_) {
    return false;
  }
}

export function readSavedSafeAreaInsets(
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const empty = {
    portrait: createZeroInsets(),
    landscape: createZeroInsets(),
  };
  if (!storage || typeof storage.getItem !== 'function') return empty;
  try {
    const raw = storage.getItem(SAFE_AREA_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return empty;
    return {
      portrait: normalizeEdgeGroup(parsed.portrait),
      landscape: normalizeEdgeGroup(parsed.landscape),
    };
  } catch (_) {
    return empty;
  }
}

export function writeSavedSafeAreaInsets(
  data,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const normalized = {
    portrait: normalizeEdgeGroup(data?.portrait),
    landscape: normalizeEdgeGroup(data?.landscape),
  };
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(SAFE_AREA_STORAGE_KEY, JSON.stringify(normalized));
    } catch (_) {
      /* ignore quota / privacy errors */
    }
  }
  return normalized;
}

export function measureLiveSafeAreaInsets(
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null
) {
  if (!doc || !win || typeof win.getComputedStyle !== 'function') return null;
  const host = doc.body || doc.documentElement;
  if (!host || typeof host.appendChild !== 'function' || typeof doc.createElement !== 'function') {
    return null;
  }

  try {
    if (!_envProbe || _envProbe.ownerDocument !== doc || !_envProbe.isConnected) {
      _envProbe = doc.createElement('div');
      _envProbe.setAttribute?.('aria-hidden', 'true');
      _envProbe.style.cssText =
        'position:fixed;left:0;top:0;width:0;height:0;margin:0;border:0;' +
        'visibility:hidden;pointer-events:none;z-index:-1;' +
        'padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) ' +
        'env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);';
      host.appendChild(_envProbe);
    }

    const cs = win.getComputedStyle(_envProbe);
    if (!cs) return null;
    return {
      top: clampInsetPx(parseFloat(cs.paddingTop)),
      right: clampInsetPx(parseFloat(cs.paddingRight)),
      bottom: clampInsetPx(parseFloat(cs.paddingBottom)),
      left: clampInsetPx(parseFloat(cs.paddingLeft)),
    };
  } catch (_) {
    return null;
  }
}

function measureFixedViewportRect(
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null
) {
  if (!doc || !win) return null;
  const host = doc.body || doc.documentElement;
  if (!host || typeof host.appendChild !== 'function' || typeof doc.createElement !== 'function') {
    return null;
  }

  try {
    if (
      !_fixedViewportProbe ||
      _fixedViewportProbe.ownerDocument !== doc ||
      !_fixedViewportProbe.isConnected
    ) {
      _fixedViewportProbe = doc.createElement('div');
      _fixedViewportProbe.setAttribute?.('aria-hidden', 'true');
      _fixedViewportProbe.style.cssText =
        'position:fixed;top:0;right:0;bottom:0;left:0;margin:0;padding:0;border:0;' +
        'visibility:hidden;pointer-events:none;z-index:-1;';
      host.appendChild(_fixedViewportProbe);
    }
    if (typeof _fixedViewportProbe.getBoundingClientRect !== 'function') return null;
    const rect = _fixedViewportProbe.getBoundingClientRect();
    const width = Math.round(Number(rect?.width || 0));
    const height = Math.round(Number(rect?.height || 0));
    if (width < 100 || height < 100) return null;
    return { width, height };
  } catch (_) {
    return null;
  }
}

function syncClassToggle(classList, className, active) {
  if (!classList) return false;
  const had = typeof classList.contains === 'function' ? classList.contains(className) : false;
  if (typeof classList.toggle === 'function') {
    classList.toggle(className, Boolean(active));
  } else if (active) {
    classList.add?.(className);
  } else {
    classList.remove?.(className);
  }
  return had !== Boolean(active);
}

export function syncSafeAreaInsets({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  isPhoneOverride = null,
} = {}) {
  const vp = getVisibleViewportSize(win, doc);
  let vpW = vp.width;
  let vpH = vp.height;
  const bucket = vpW > 0 && vpH > 0 ? (vp.isPortrait ? 'portrait' : 'landscape') : getSafeAreaBucket(win, doc);
  const isPhone =
    typeof isPhoneOverride === 'boolean'
      ? isPhoneOverride
      : isMobilePhoneDevice({ navigator: nav, window: win });

  const root = doc?.documentElement;
  const cornersPref = readScreenCornersPreference(storage);
  let classChanged = syncClassToggle(root?.classList, 'is-mobile-phone', isPhone);

  if (!isPhone) {
    _seenFullscreenInPage = false;
    _wasFullscreenLastSync = false;
    _lastFsEnterAt = 0;
    _lastSyncBucket = '';
    _fullscreenVpCache = { portrait: null, landscape: null };
    classChanged = syncClassToggle(root?.classList, 'is-rounded-corners', false) || classChanged;
    classChanged = syncClassToggle(root?.classList, 'is-square-corners', false) || classChanged;
    classChanged = syncClassToggle(root?.classList, 'is-display-fullscreen', false) || classChanged;
    let cleared = false;
    const style = root?.style;
    if (style && typeof style.removeProperty === 'function') {
      for (const edge of EDGES) {
        const prop = `--safe-env-${edge}`;
        if (typeof style.getPropertyValue === 'function' && style.getPropertyValue(prop)) {
          cleared = true;
        }
        style.removeProperty(prop);
      }
      for (const vpProp of ['--app-vw', '--app-vh']) {
        if (typeof style.getPropertyValue === 'function' && style.getPropertyValue(vpProp)) {
          cleared = true;
        }
        style.removeProperty(vpProp);
      }
    }
    return {
      isPhone: false,
      bucket,
      corners: cornersPref,
      insets: createZeroInsets(),
      viewport: { width: vpW, height: vpH },
      changed: cleared || classChanged,
    };
  }

  const activeEl = doc?.activeElement;
  const nativeTyping = Boolean(
    activeEl &&
      (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') &&
      !activeEl.readOnly
  );
  const hostWin = getShellHostWindow(win);
  const hostDoc = getShellHostDocument(win);
  const isShellChild = Boolean(hostWin && hostWin !== win);
  const activeWin = hostWin || win;
  let isDisplayFs = false;
  try {
    isDisplayFs = Boolean(activeWin?.matchMedia?.('(display-mode: fullscreen)')?.matches);
  } catch (_) {
    isDisplayFs = false;
  }
  let parentFs = false;
  if (isShellChild && hostDoc) {
    try {
      parentFs = Boolean(hostDoc.fullscreenElement);
    } catch (_) {
      parentFs = false;
    }
  }
  const isNativeDisplayFs = isNativeDisplayFullscreen(activeWin);
  const isFullscreenNow = Boolean(
    doc?.fullscreenElement || hostDoc?.fullscreenElement || isNativeDisplayFs || parentFs
  );
  const standaloneMode = isStandaloneDisplayMode(win, nav);
  const displayModePref = readDisplayModePreference(storage);
  const isDisplayFullscreen = Boolean(isFullscreenNow || standaloneMode || isDisplayFs);
  classChanged =
    syncClassToggle(root?.classList, 'is-display-fullscreen', isDisplayFullscreen) || classChanged;

  if (isFullscreenNow && !_wasFullscreenLastSync) {
    _lastFsEnterAt = Date.now();
  }
  _wasFullscreenLastSync = isFullscreenNow;

  let sw = Number(win?.screen?.width || 0);
  let sh = Number(win?.screen?.height || 0);
  let saw = Number(win?.screen?.availWidth || 0);
  let sah = Number(win?.screen?.availHeight || 0);
  const iw = Number(win?.innerWidth || 0);
  const ih = Number(win?.innerHeight || 0);
  const dpr = Number(win?.devicePixelRatio || 1);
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
  const scrW = sw > 0 && sh > 0 ? (bucket === 'portrait' ? Math.min(sw, sh) : Math.max(sw, sh)) : 0;
  const scrH = sw > 0 && sh > 0 ? (bucket === 'portrait' ? Math.max(sw, sh) : Math.min(sw, sh)) : 0;
  const avH = saw > 0 && sah > 0 ? (bucket === 'portrait' ? Math.max(saw, sah) : Math.min(saw, sah)) : 0;
  const systemBarsVisible = avH >= 200 && scrH >= 200 && avH < scrH - 24 && vpH <= avH + 16;

  const isLockedWithinScreen = (locked) => {
    if (!locked || locked.width < 100 || locked.height < 100) return false;
    if (sw < 200 || sh < 200) return true;
    return locked.width <= Math.round(scrW) + 2 && locked.height <= Math.round(scrH) + 2;
  };

  if (isFullscreenNow) {
    _seenFullscreenInPage = true;
    {
      const savedFs = readFullscreenSessionViewport(win, storage);
      const locked = savedFs[bucket];
      const inFsAnimation = Date.now() - _lastFsEnterAt < 350;
      const isVisibleDoc = !doc?.visibilityState || doc.visibilityState === 'visible';
      const isFullScreenSized = scrH < 200 || vpH >= scrH - 24;
      if (!nativeTyping && isLockedWithinScreen(locked)) {
        const dw = locked.width - vpW;
        const dh = locked.height - vpH;
        const smallDip =
          bucket === 'portrait'
            ? dw >= 0 && dh >= 0 && dh <= 180 && dw <= 96
            : dw >= 0 && dh >= 0 && dw <= 180 && dh <= 96;
        if ((dw > 0 || dh > 0) && smallDip && inFsAnimation) {
          vpW = locked.width;
          vpH = locked.height;
        } else if (
          vpW >= 100 &&
          vpH >= 100 &&
          isVisibleDoc &&
          (isFullScreenSized || (vpW >= locked.width && vpH >= locked.height - 16))
        ) {
          writeFullscreenSessionViewport(bucket, vpW, vpH, win, storage);
        }
      } else if (vpW >= 100 && vpH >= 100 && isVisibleDoc && isFullScreenSized) {
        writeFullscreenSessionViewport(bucket, vpW, vpH, win, storage);
      }
    }
  } else if (
    !nativeTyping &&
    !isFileImportOrPickerActive() &&
    vpW >= 100 &&
    vpH >= 100 &&
    displayModePref !== 'normal' &&
    !systemBarsVisible &&
    (_lastSyncBucket === '' || _lastSyncBucket === bucket) &&
    (_seenFullscreenInPage || isNativeDisplayFs)
  ) {
    const savedFs = readFullscreenSessionViewport(win, storage);
    const locked = savedFs[bucket];
    if (isLockedWithinScreen(locked)) {
      const dw = locked.width - vpW;
      const dh = locked.height - vpH;
      const smallDip =
        bucket === 'portrait'
          ? dw >= 0 && dh >= 0 && dh <= 72 && dw <= 72
          : dw >= 0 && dh >= 0 && dw <= 48 && dh <= 24;
      if ((dw > 0 || dh > 0) && smallDip) {
        vpW = locked.width;
        vpH = locked.height;
      } else if (standaloneMode && vpW >= locked.width && vpH >= locked.height) {
        writeFullscreenSessionViewport(bucket, vpW, vpH, win, storage);
      }
    }
  }
  _lastSyncBucket = bucket;

  classChanged =
    syncClassToggle(root?.classList, 'is-rounded-corners', cornersPref === 'rounded') || classChanged;
  classChanged =
    syncClassToggle(root?.classList, 'is-square-corners', cornersPref === 'square') || classChanged;

  const shouldRestoreCachedInsets = Boolean(
    isDisplayFullscreen || _seenFullscreenInPage || displayModePref === 'fullscreen'
  );
  const saved = readSavedSafeAreaInsets(storage);
  const currentBucket = shouldRestoreCachedInsets ? { ...saved[bucket] } : createZeroInsets();
  const isPreload = isPreloadSearch(win);

  let live = !isPreload ? measureLiveSafeAreaInsets(doc, win) : null;
  if (
    isShellChild &&
    hostDoc &&
    hostWin &&
    (!live || (live.top === 0 && live.right === 0 && live.bottom === 0 && live.left === 0))
  ) {
    const hostLive = measureLiveSafeAreaInsets(hostDoc, hostWin);
    if (hostLive) live = hostLive;
  }
  let storageUpdated = false;
  if (live) {
    for (const edge of EDGES) {
      if (
        (bucket === 'landscape' && edge === 'top') ||
        (bucket === 'portrait' && (edge === 'left' || edge === 'right'))
      ) {
        if (currentBucket[edge] !== live[edge]) {
          currentBucket[edge] = live[edge];
          if (shouldRestoreCachedInsets) {
            storageUpdated = true;
          }
        }
      } else if (live[edge] > currentBucket[edge]) {
        currentBucket[edge] = live[edge];
        if (shouldRestoreCachedInsets) {
          storageUpdated = true;
        }
      }
    }
  }

  if (storageUpdated && shouldRestoreCachedInsets) {
    writeSavedSafeAreaInsets({ ...saved, [bucket]: currentBucket }, storage);
  }

  if (bucket === 'portrait' && !isFullscreenNow && !nativeTyping && iw >= 100 && vpW > iw) {
    vpW = iw;
  }

  let cssChanged = false;
  const style = root?.style;
  if (style) {
    for (const edge of EDGES) {
      const prop = `--safe-env-${edge}`;
      const val = Math.round(currentBucket[edge]);
      const prev = typeof style.getPropertyValue === 'function' ? style.getPropertyValue(prop) : '';
      if (val > 0) {
        const nextExpr = `max(env(safe-area-inset-${edge}, 0px), ${val}px)`;
        if (prev !== nextExpr) {
          style.setProperty?.(prop, nextExpr);
          cssChanged = true;
        }
      } else if (prev) {
        style.removeProperty?.(prop);
        cssChanged = true;
      }
    }

    if (vpW >= 100 && vpH >= 100) {
      const targetAppVw = `${Math.round(vpW)}px`;
      const targetAppVh = `${Math.round(vpH)}px`;
      const prevVw = typeof style.getPropertyValue === 'function' ? style.getPropertyValue('--app-vw') : '';
      const prevVh = typeof style.getPropertyValue === 'function' ? style.getPropertyValue('--app-vh') : '';
      if (prevVw !== targetAppVw) {
        style.setProperty?.('--app-vw', targetAppVw);
        cssChanged = true;
      }
      if (prevVh !== targetAppVh) {
        style.setProperty?.('--app-vh', targetAppVh);
        cssChanged = true;
      }
    }
  }

  return {
    isPhone: true,
    bucket,
    corners: cornersPref,
    insets: currentBucket,
    viewport: { width: vpW, height: vpH },
    changed: storageUpdated || cssChanged || classChanged,
  };
}

export function bindSafeAreaSync(onChange = null) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  let settlingCssTimer = 0;
  const markSettling = () => {
    const root = document.documentElement;
    if (!root?.classList) return;
    root.classList.add('is-viewport-settling');
    if (settlingCssTimer) clearTimeout(settlingCssTimer);
    settlingCssTimer = setTimeout(() => {
      settlingCssTimer = 0;
      root.classList.remove('is-viewport-settling');
    }, 240);
  };

  const runSync = () => {
    const res = syncSafeAreaInsets();
    if (res.changed) {
      markSettling();
      if (typeof onChange === 'function') {
        onChange(res);
      }
    }
    return res;
  };

  if (_boundCleanup) {
    runSync();
    return _boundCleanup;
  }

  let settleTimer = 0;
  let settleRaf = 0;
  const runSettleSync = () => {
    runSync();
    if (typeof requestAnimationFrame === 'function') {
      if (settleRaf && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(settleRaf);
      }
      settleRaf = requestAnimationFrame(() => {
        settleRaf = 0;
        runSync();
      });
    }
    if (typeof setTimeout === 'function') {
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        settleTimer = 0;
        runSync();
      }, 240);
    }
  };

  runSync();
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(runSync);
  }
  const lateTimer = typeof setTimeout === 'function' ? setTimeout(runSync, 180) : 0;

  const onStorage = (e) => {
    if (!e || !e.key || e.key === SAFE_AREA_STORAGE_KEY || e.key === SCREEN_CORNERS_STORAGE_KEY) {
      runSync();
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      runSettleSync();
    }
  };

  const vv = window.visualViewport;
  const hostDoc = getShellHostDocument(window);
  const watchHostFs = Boolean(hostDoc && hostDoc !== document);
  window.addEventListener('load', runSettleSync);
  window.addEventListener('resize', runSync);
  window.addEventListener('orientationchange', runSettleSync);
  window.addEventListener('pageshow', runSettleSync);
  window.addEventListener('focus', runSettleSync);
  window.addEventListener('storage', onStorage);
  vv?.addEventListener?.('resize', runSync);
  vv?.addEventListener?.('scroll', runSync);
  document.addEventListener?.('fullscreenchange', runSettleSync);
  if (watchHostFs) {
    hostDoc.addEventListener?.('fullscreenchange', runSettleSync);
  }
  document.addEventListener?.('visibilitychange', onVisibility);

  _boundCleanup = () => {
    if (lateTimer) clearTimeout(lateTimer);
    if (settleTimer) clearTimeout(settleTimer);
    if (settlingCssTimer) clearTimeout(settlingCssTimer);
    document.documentElement?.classList?.remove('is-viewport-settling');
    if (settleRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(settleRaf);
    }
    window.removeEventListener('load', runSettleSync);
    window.removeEventListener('resize', runSync);
    window.removeEventListener('orientationchange', runSettleSync);
    window.removeEventListener('pageshow', runSettleSync);
    window.removeEventListener('focus', runSettleSync);
    window.removeEventListener('storage', onStorage);
    vv?.removeEventListener?.('resize', runSync);
    vv?.removeEventListener?.('scroll', runSync);
    document.removeEventListener?.('fullscreenchange', runSettleSync);
    if (watchHostFs) {
      hostDoc.removeEventListener?.('fullscreenchange', runSettleSync);
    }
    document.removeEventListener?.('visibilitychange', onVisibility);
    _boundCleanup = null;
  };

  return _boundCleanup;
}

function injectScreenCornersPromptStyles(doc = document) {
  if (_cornersStyleInjected || !doc?.head || typeof doc.createElement !== 'function') return;
  if (doc.getElementById?.('made3d-corners-prompt-styles')) {
    _cornersStyleInjected = true;
    return;
  }
  _cornersStyleInjected = true;
  const style = doc.createElement('style');
  style.id = 'made3d-corners-prompt-styles';
  style.textContent = `
    .m3d-corners-modal {
      position: fixed;
      inset: 0;
      z-index: 220;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: calc(16px + var(--safe-top, 0px)) calc(16px + var(--safe-right, 0px)) calc(16px + var(--safe-bottom, 0px)) calc(16px + var(--safe-left, 0px));
      background: rgba(8, 10, 14, 0.72);
      backdrop-filter: blur(8px);
      font-family: var(--font, -apple-system, BlinkMacSystemFont, sans-serif);
    }
    .m3d-corners-modal[hidden] {
      display: none;
    }
    .m3d-corners-card {
      width: 100%;
      max-width: min(420px, calc(var(--app-vw, 100vw) - 28px - var(--safe-left, 0px) - var(--safe-right, 0px)));
      max-height: calc(var(--app-vh, 100vh) - 24px - var(--safe-top, 0px) - var(--safe-bottom, 0px));
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 18px 18px 16px;
      border-radius: var(--radius-lg, 15px);
      background: var(--panel-solid, #16181f);
      border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.17));
      box-shadow: var(--shadow, 0 16px 40px rgba(0, 0, 0, 0.58));
      color: var(--text, #eef0f4);
      text-align: center;
    }
    .m3d-corners-title {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      color: var(--text, #eef0f4);
      line-height: 1.25;
    }
    .m3d-corners-desc {
      margin: 0;
      font-size: 12.5px;
      line-height: 1.45;
      color: var(--text-dim, #a0a7b5);
    }
    .m3d-corners-options {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
      margin-top: 2px;
    }
    .m3d-corners-btn {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-start;
      gap: 8px;
      padding: 13px 10px;
      border-radius: var(--radius-md, 12px);
      border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.17));
      background: var(--panel-hover, #1c1f29);
      color: var(--text, #eef0f4);
      cursor: pointer;
      text-align: center;
      transition: background 140ms ease, border-color 140ms ease, transform 120ms ease;
    }
    .m3d-corners-btn:hover,
    .m3d-corners-btn:focus-visible {
      background: var(--accent-soft, rgba(255, 255, 255, 0.12));
      border-color: var(--accent-border, var(--accent, #f59e0b));
    }
    .m3d-corners-btn:active {
      transform: scale(0.985);
    }
    .m3d-corners-icon {
      width: 44px;
      height: 44px;
      border-radius: 11px;
      background: var(--accent-soft, rgba(255, 255, 255, 0.08));
      border: 1px solid var(--accent-border, rgba(255, 255, 255, 0.2));
      color: var(--accent-ink, var(--text, #eef0f4));
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .m3d-corners-icon svg {
      width: 24px;
      height: 24px;
    }
    .m3d-corners-btn strong {
      font-size: 13px;
      font-weight: 700;
      line-height: 1.2;
    }
    .m3d-corners-btn small {
      font-size: 11px;
      line-height: 1.35;
      color: var(--text-dim, #a0a7b5);
    }
    .m3d-corners-note {
      margin: 0;
      font-size: 11px;
      line-height: 1.4;
      color: var(--text-muted, #6c7385);
    }
    @media (max-width: 360px) {
      .m3d-corners-options {
        grid-template-columns: 1fr;
      }
    }
  `;
  doc.head.appendChild(style);
}

export function ensureScreenCornersPrompt({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  isPhoneOverride = null,
  onSelect = null,
  onChange = null,
} = {}) {
  if (!doc || !win || isPreloadSearch(win)) return null;
  const isPhone =
    typeof isPhoneOverride === 'boolean'
      ? isPhoneOverride
      : isMobilePhoneDevice({ navigator: nav, window: win });

  if (!isPhone || readScreenCornersPreference(storage) !== null) {
    if (_cornersModalEl) _cornersModalEl.hidden = true;
    return null;
  }

  const host = doc.body;
  if (!host || typeof host.appendChild !== 'function' || typeof doc.createElement !== 'function') {
    return null;
  }

  injectScreenCornersPromptStyles(doc);

  let modal = _cornersModalEl && _cornersModalEl.ownerDocument === doc
    ? _cornersModalEl
    : doc.getElementById?.('m3d-screen-corners-modal');

  if (!modal) {
    modal = doc.createElement('div');
    modal.id = 'm3d-screen-corners-modal';
    modal.className = 'm3d-corners-modal';
    modal.setAttribute?.('role', 'dialog');
    modal.setAttribute?.('aria-modal', 'true');
    modal.setAttribute?.('aria-labelledby', 'm3d-corners-title');
    modal.innerHTML = `
      <div class="m3d-corners-card">
        <h2 id="m3d-corners-title" class="m3d-corners-title">¿Cómo son las esquinas de tu pantalla?</h2>
        <p class="m3d-corners-desc">
          Detectamos que usas un teléfono. Si tu pantalla tiene esquinas redondeadas, activaremos un margen de seguridad para que alcances los botones de las esquinas sin problema.
        </p>
        <div class="m3d-corners-options">
          <button type="button" class="m3d-corners-btn" data-corners-choice="rounded">
            <span class="m3d-corners-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9">
                <rect x="4" y="3" width="16" height="18" rx="5" />
                <path d="M9 7.5h6M9 16.5h6" stroke-linecap="round" />
              </svg>
            </span>
            <strong>Esquinas redondeadas</strong>
            <small>Activa el margen de seguridad en las esquinas</small>
          </button>
          <button type="button" class="m3d-corners-btn" data-corners-choice="square">
            <span class="m3d-corners-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9">
                <rect x="4" y="3" width="16" height="18" rx="0.5" />
                <path d="M9 7.5h6M9 16.5h6" stroke-linecap="round" />
              </svg>
            </span>
            <strong>Esquinas cuadradas</strong>
            <small>Usa el borde estándar sin margen extra</small>
          </button>
        </div>
        <p class="m3d-corners-note">
          Tu elección se guarda automáticamente y puedes cambiarla cuando quieras en Configuración → Preferencias.
        </p>
      </div>
    `;

    const handleChoice = (choice) => {
      const saved = writeScreenCornersPreference(choice, storage);
      const res = syncSafeAreaInsets({ doc, win, nav, storage, isPhoneOverride: true });
      modal.hidden = true;
      onSelect?.(saved, res);
      onChange?.(res);
    };

    const buttons = modal.querySelectorAll?.('[data-corners-choice]') || [];
    for (const btn of buttons) {
      btn.addEventListener?.('click', () => {
        const choice = btn.dataset?.cornersChoice || btn.getAttribute?.('data-corners-choice');
        if (choice === 'rounded' || choice === 'square') {
          handleChoice(choice);
        }
      });
    }

    const syncModalVisibility = () => {
      const current = readScreenCornersPreference(storage);
      const phoneNow =
        typeof isPhoneOverride === 'boolean'
          ? isPhoneOverride
          : isMobilePhoneDevice({ navigator: nav, window: win });
      if (!phoneNow || current !== null) {
        modal.hidden = true;
      }
    };

    win.addEventListener?.('storage', (e) => {
      if (!e || !e.key || e.key === SCREEN_CORNERS_STORAGE_KEY) {
        syncModalVisibility();
      }
    });
    win.addEventListener?.('pageshow', syncModalVisibility);
    win.addEventListener?.('focus', syncModalVisibility);

    host.appendChild(modal);
    _cornersModalEl = modal;
  }

  modal.hidden = false;
  return modal;
}

