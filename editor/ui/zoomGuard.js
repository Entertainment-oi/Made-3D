export const ALLOWED_ZOOM_SELECTOR =
  '#viewport, #gl-canvas, #uv-stage-wrap, #shader-node-stage';

const ZOOM_GUARD_CLEANUP_KEY = '__made3dZoomGuardCleanup';

function resolveTargetElement(target) {
  if (!target) return null;
  if (target.nodeType === 3) return target.parentElement || null;
  return target;
}

export function isAllowedZoomTarget(target) {
  const el = resolveTargetElement(target);
  if (!el || typeof el.closest !== 'function') return false;
  return Boolean(el.closest(ALLOWED_ZOOM_SELECTOR));
}

export function isMultiTouchZoomAllowed(e) {
  if (!e || !isAllowedZoomTarget(e.target)) return false;
  const touches = e.touches;
  if (touches && typeof touches.length === 'number' && touches.length > 0) {
    for (let i = 0; i < touches.length; i++) {
      const t = touches[i];
      if (!isAllowedZoomTarget(t?.target || e.target)) {
        return false;
      }
    }
  }
  return true;
}

export function isBrowserZoomShortcut(e) {
  if (!e || (!e.ctrlKey && !e.metaKey) || e.altKey) return false;
  const key = String(e.key || '');
  if (key === '+' || key === '=' || key === '-' || key === '_' || key === '0') {
    return true;
  }
  const code = String(e.code || '');
  return (
    code === 'Equal' ||
    code === 'Minus' ||
    code === 'Digit0' ||
    code === 'NumpadAdd' ||
    code === 'NumpadSubtract' ||
    code === 'Numpad0'
  );
}

export function initZoomGuard(
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null
) {
  if (!doc || !win) return () => {};
  if (typeof win[ZOOM_GUARD_CLEANUP_KEY] === 'function') {
    return win[ZOOM_GUARD_CLEANUP_KEY];
  }

  const onWheel = (e) => {
    if ((e.ctrlKey || e.metaKey) && !isAllowedZoomTarget(e.target)) {
      e.preventDefault();
    }
  };

  const onTouchMulti = (e) => {
    if (e.touches && e.touches.length >= 2 && !isMultiTouchZoomAllowed(e)) {
      e.preventDefault();
    }
  };

  const onGesture = (e) => {
    e.preventDefault();
  };

  const isImageContextTarget = (target) => {
    const el = resolveTargetElement(target);
    if (!el) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'IMG') return true;
    if (typeof el.closest === 'function') {
      return Boolean(el.closest('img, .mything-thumb-wrap, .project-thumb-btn'));
    }
    return false;
  };

  const onContextMenu = (e) => {
    if (isImageContextTarget(e?.target)) {
      e.preventDefault();
    }
  };

  const onDragStart = (e) => {
    const el = resolveTargetElement(e?.target);
    if (el && String(el.tagName || '').toUpperCase() === 'IMG') {
      e.preventDefault();
    }
  };

  const onKeyDown = (e) => {
    if (isBrowserZoomShortcut(e)) {
      e.preventDefault();
    }
  };

  win.addEventListener?.('wheel', onWheel, { passive: false, capture: true });
  doc.addEventListener?.('touchstart', onTouchMulti, { passive: false, capture: true });
  doc.addEventListener?.('touchmove', onTouchMulti, { passive: false, capture: true });
  doc.addEventListener?.('gesturestart', onGesture, { passive: false, capture: true });
  doc.addEventListener?.('gesturechange', onGesture, { passive: false, capture: true });
  doc.addEventListener?.('gestureend', onGesture, { passive: false, capture: true });
  doc.addEventListener?.('contextmenu', onContextMenu, { capture: true });
  doc.addEventListener?.('dragstart', onDragStart, { capture: true });
  win.addEventListener?.('keydown', onKeyDown, { capture: true });

  const cleanup = () => {
    win.removeEventListener?.('wheel', onWheel, { capture: true });
    doc.removeEventListener?.('touchstart', onTouchMulti, { capture: true });
    doc.removeEventListener?.('touchmove', onTouchMulti, { capture: true });
    doc.removeEventListener?.('gesturestart', onGesture, { capture: true });
    doc.removeEventListener?.('gesturechange', onGesture, { capture: true });
    doc.removeEventListener?.('gestureend', onGesture, { capture: true });
    doc.removeEventListener?.('contextmenu', onContextMenu, { capture: true });
    doc.removeEventListener?.('dragstart', onDragStart, { capture: true });
    win.removeEventListener?.('keydown', onKeyDown, { capture: true });
    if (win[ZOOM_GUARD_CLEANUP_KEY] === cleanup) {
      delete win[ZOOM_GUARD_CLEANUP_KEY];
    }
  };

  win[ZOOM_GUARD_CLEANUP_KEY] = cleanup;
  return cleanup;
}
