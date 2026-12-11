export function isCssLandscape90(doc = typeof document !== 'undefined' ? document : null) {
  return Boolean(doc?.documentElement?.classList?.contains('is-mobile-landscape-90'));
}

export function getVisibleViewportSize(
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null
) {
  const iw = Number(win?.innerWidth || 0);
  const ih = Number(win?.innerHeight || 0);
  const docEl = doc?.documentElement;
  const cw = Number(docEl?.clientWidth || 0);
  const ch = Number(docEl?.clientHeight || 0);

  const vv = win?.visualViewport;
  const rawScale = Number(vv?.scale || 1);
  const scale = Number.isFinite(rawScale) && rawScale > 0.25 && rawScale < 8 ? rawScale : 1;
  const scaleMul = scale > 1.05 ? scale : 1;
  const vvW = Number(vv?.width || 0) > 0 ? Number(vv.width) * scaleMul : 0;
  const vvH = Number(vv?.height || 0) > 0 ? Number(vv.height) * scaleMul : 0;

  const activeEl = doc?.activeElement;
  const nativeTyping = Boolean(
    activeEl &&
      (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') &&
      !activeEl.readOnly
  );
  const useVvH = vvH >= 100 && !(nativeTyping && ih >= 240 && vvH < ih * 0.72);

  const wCandidates = [vvW >= 100 ? vvW : 0, iw >= 100 ? iw : 0, cw >= 100 ? cw : 0].filter((v) => v > 0);
  const hCandidates = [useVvH ? vvH : 0, ih >= 100 ? ih : 0, ch >= 100 ? ch : 0].filter((v) => v > 0);

  let width = wCandidates.length ? Math.min(...wCandidates) : Math.max(0, iw, vvW, cw);
  let height = hCandidates.length ? Math.min(...hCandidates) : Math.max(0, ih, vvH, ch);

  const dpr = Number(win?.devicePixelRatio || 1);
  let sw = Number(win?.screen?.width || 0);
  let sh = Number(win?.screen?.height || 0);
  let saw = Number(win?.screen?.availWidth || 0);
  let sah = Number(win?.screen?.availHeight || 0);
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

  const isPortrait = width > 0 && height > 0 ? width <= height : sw <= sh;
  const screenW = sw > 0 && sh > 0 ? (isPortrait ? Math.min(sw, sh) : Math.max(sw, sh)) : 0;
  const screenH = sw > 0 && sh > 0 ? (isPortrait ? Math.max(sw, sh) : Math.min(sw, sh)) : 0;
  const availH = saw > 0 && sah > 0 ? (isPortrait ? Math.max(saw, sah) : Math.min(saw, sah)) : 0;

  let hasFullscreen = Boolean(doc?.fullscreenElement);
  if (!hasFullscreen) {
    try {
      if (win?.parent && win.parent !== win && win.parent.__MADE3D_SHELL_HOST__) {
        hasFullscreen = Boolean(win.parent.document?.fullscreenElement);
      }
    } catch (_) {}
  }
  if (!hasFullscreen) {
    try {
      if (typeof win?.matchMedia === 'function' && win.matchMedia('(display-mode: fullscreen)')?.matches) {
        hasFullscreen = true;
      }
    } catch (_) {}
  }

  if (screenW >= 200 && screenH >= 200) {
    const looksPhoneScreen = Math.min(sw, sh) <= 600 || isMobilePhoneDevice({ window: win, navigator: win?.navigator });
    if (looksPhoneScreen) {
      if (width > screenW) width = screenW;
      if (height > screenH) {
        height = !hasFullscreen && availH >= 200 && availH < screenH ? availH : screenH;
      }
    }
  }

  return {
    width: Math.round(width),
    height: Math.round(height),
    isPortrait: width > 0 && height > 0 ? width <= height : isPortrait,
  };
}

export function getLogicalViewportSize(
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null
) {
  const { width, height } = getVisibleViewportSize(win, doc);
  if (isCssLandscape90(doc)) {
    return { width: height, height: width };
  }
  return { width, height };
}

export function clientToViewportPoint(
  e,
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null
) {
  const cx = Number(e?.clientX ?? 0);
  const cy = Number(e?.clientY ?? 0);
  if (isCssLandscape90(doc)) {
    const { width } = getVisibleViewportSize(win, doc);
    return { x: cy, y: width - cx };
  }
  return { x: cx, y: cy };
}

export function clientToLocalPointFromRect(
  rect,
  e,
  targetWidth = null,
  targetHeight = null,
  doc = typeof document !== 'undefined' ? document : null
) {
  if (!rect) return [Number(e?.clientX ?? 0), Number(e?.clientY ?? 0)];
  const cx = Number(e?.clientX ?? 0);
  const cy = Number(e?.clientY ?? 0);
  if (isCssLandscape90(doc)) {
    const w = targetWidth ?? (rect.height || 1);
    const h = targetHeight ?? (rect.width || 1);
    return [
      ((cy - rect.top) / (rect.height || 1)) * w,
      ((rect.right - cx) / (rect.width || 1)) * h,
    ];
  }
  const w = targetWidth ?? (rect.width || 1);
  const h = targetHeight ?? (rect.height || 1);
  return [
    ((cx - rect.left) / (rect.width || 1)) * w,
    ((cy - rect.top) / (rect.height || 1)) * h,
  ];
}

export function clientToLocalPoint(
  el,
  e,
  targetWidth = null,
  targetHeight = null,
  doc = typeof document !== 'undefined' ? document : null
) {
  if (!el || typeof el.getBoundingClientRect !== 'function') {
    return [Number(e?.clientX ?? 0), Number(e?.clientY ?? 0)];
  }
  const rect = el.getBoundingClientRect();
  const w = targetWidth ?? (el.clientWidth || (isCssLandscape90(doc) ? rect.height : rect.width) || 1);
  const h = targetHeight ?? (el.clientHeight || (isCssLandscape90(doc) ? rect.width : rect.height) || 1);
  return clientToLocalPointFromRect(rect, e, w, h, doc);
}

export function isMobilePhoneDevice(env = {}) {
  const nav = env.navigator !== undefined ? env.navigator : (typeof navigator !== 'undefined' ? navigator : null);
  const win = env.window !== undefined ? env.window : (typeof window !== 'undefined' ? window : null);
  if (!nav || !win) return false;

  if (nav.userAgentData && typeof nav.userAgentData.mobile === 'boolean') {
    if (nav.userAgentData.mobile) return true;
  }

  const ua = String(nav.userAgent || '');
  const isPhoneUA =
    /iphone|ipod|windows phone|iemobile|blackberry|bb10|opera mini|mobile.*firefox/i.test(ua) ||
    (/android/i.test(ua) && /mobile/i.test(ua));
  if (isPhoneUA) return true;

  const isTabletUA = /ipad|tablet|playbook|silk/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua));
  if (isTabletUA) return false;

  if (
    nav.userAgentData &&
    nav.userAgentData.mobile === false &&
    /windows nt|macintosh|cros|x11|linux x86_64/i.test(ua)
  ) {
    return false;
  }

  const coarse = typeof win.matchMedia === 'function' ? Boolean(win.matchMedia('(pointer: coarse)')?.matches) : false;
  const touchPoints = Number(nav.maxTouchPoints || 0);
  const sw = Number(win.screen?.width || win.innerWidth || 0);
  const sh = Number(win.screen?.height || win.innerHeight || 0);
  const shortSide = Math.min(sw || Infinity, sh || Infinity);
  return Boolean(coarse && touchPoints > 0 && shortSide <= 600);
}

let _safeProbe = null;

export function getLogicalSafeAreaInsets(
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null
) {
  const zero = { top: 0, right: 0, bottom: 0, left: 0, barTop: 0, topbarH: 42 };
  if (!doc?.documentElement || typeof win?.getComputedStyle !== 'function') {
    return zero;
  }

  const num = (v, fallback = 0) => {
    const n = parseFloat(v);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };

  if (doc.body && typeof doc.createElement === 'function') {
    if (!_safeProbe || _safeProbe.ownerDocument !== doc || !_safeProbe.isConnected) {
      _safeProbe = doc.createElement('div');
      _safeProbe.setAttribute('aria-hidden', 'true');
      _safeProbe.style.cssText =
        'position:fixed;visibility:hidden;pointer-events:none;width:0;margin:0;border:0;' +
        'top:var(--safe-bar-top,0px);height:var(--topbar-h,42px);' +
        'padding:var(--safe-top,0px) var(--safe-right,0px) var(--safe-bottom,0px) var(--safe-left,0px);';
      doc.body.appendChild(_safeProbe);
    }
    const cs = win.getComputedStyle(_safeProbe);
    return {
      top: num(cs.paddingTop, 0),
      right: num(cs.paddingRight, 0),
      bottom: num(cs.paddingBottom, 0),
      left: num(cs.paddingLeft, 0),
      barTop: num(cs.top, 0),
      topbarH: num(cs.height, 42) || 42,
    };
  }

  const rootStyle = win.getComputedStyle(doc.documentElement);
  return {
    top: num(rootStyle.getPropertyValue('--safe-top'), 0),
    right: num(rootStyle.getPropertyValue('--safe-right'), 0),
    bottom: num(rootStyle.getPropertyValue('--safe-bottom'), 0),
    left: num(rootStyle.getPropertyValue('--safe-left'), 0),
    barTop: num(rootStyle.getPropertyValue('--safe-bar-top'), 0),
    topbarH: num(rootStyle.getPropertyValue('--topbar-h'), 42) || 42,
  };
}

