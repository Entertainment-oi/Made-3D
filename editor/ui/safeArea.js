import { isMobilePhoneDevice } from '../../made3d.module.js';

export const SAFE_AREA_STORAGE_KEY = 'made3d_safe_area_insets_v1';
const EDGES = ['top', 'right', 'bottom', 'left'];
const MAX_SAFE_INSET_PX = 120;

let _envProbe = null;
let _boundCleanup = null;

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

export function getSafeAreaBucket(win = typeof window !== 'undefined' ? window : null) {
  const w = Number(win?.innerWidth || 0);
  const h = Number(win?.innerHeight || 0);
  return w > h ? 'landscape' : 'portrait';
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

export function syncSafeAreaInsets({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  isPhoneOverride = null,
} = {}) {
  const bucket = getSafeAreaBucket(win);
  const isPhone =
    typeof isPhoneOverride === 'boolean'
      ? isPhoneOverride
      : isMobilePhoneDevice({ navigator: nav, window: win });

  const root = doc?.documentElement;
  root?.classList?.toggle?.('is-mobile-phone', isPhone);

  if (!isPhone) {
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
    }
    return { isPhone: false, bucket, insets: createZeroInsets(), changed: cleared };
  }

  const saved = readSavedSafeAreaInsets(storage);
  const currentBucket = { ...saved[bucket] };
  const isPreload = isPreloadSearch(win);

  const live = !isPreload ? measureLiveSafeAreaInsets(doc, win) : null;
  let storageUpdated = false;
  if (live) {
    for (const edge of EDGES) {
      if (live[edge] > currentBucket[edge]) {
        currentBucket[edge] = live[edge];
        storageUpdated = true;
      }
    }
  }

  if (storageUpdated) {
    writeSavedSafeAreaInsets({ ...saved, [bucket]: currentBucket }, storage);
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
  }

  return {
    isPhone: true,
    bucket,
    insets: currentBucket,
    changed: storageUpdated || cssChanged,
  };
}

export function bindSafeAreaSync(onChange = null) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const runSync = () => {
    const res = syncSafeAreaInsets();
    if (res.changed && typeof onChange === 'function') {
      onChange(res);
    }
    return res;
  };

  if (_boundCleanup) {
    runSync();
    return _boundCleanup;
  }

  runSync();
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(runSync);
  }

  const onStorage = (e) => {
    if (!e || !e.key || e.key === SAFE_AREA_STORAGE_KEY) {
      runSync();
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      runSync();
    }
  };

  window.addEventListener('resize', runSync);
  window.addEventListener('orientationchange', runSync);
  window.addEventListener('pageshow', runSync);
  window.addEventListener('focus', runSync);
  window.addEventListener('storage', onStorage);
  document.addEventListener?.('fullscreenchange', runSync);
  document.addEventListener?.('visibilitychange', onVisibility);

  _boundCleanup = () => {
    window.removeEventListener('resize', runSync);
    window.removeEventListener('orientationchange', runSync);
    window.removeEventListener('pageshow', runSync);
    window.removeEventListener('focus', runSync);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener?.('fullscreenchange', runSync);
    document.removeEventListener?.('visibilitychange', onVisibility);
    _boundCleanup = null;
  };

  return _boundCleanup;
}
