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

const KEYBOARD_SKIP_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'range',
  'color',
  'file',
  'button',
  'submit',
  'reset',
  'image',
  'hidden',
]);

function isEditableElement(el) {
  if (!el) return false;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (
    el.isContentEditable === true ||
    el.getAttribute?.('contenteditable') === 'true' ||
    el.getAttribute?.('contenteditable') === ''
  ) {
    return true;
  }
  if (tag === 'INPUT') {
    const type = String(el.type || el.getAttribute?.('type') || 'text').toLowerCase();
    return !KEYBOARD_SKIP_INPUT_TYPES.has(type);
  }
  return false;
}

export function disableElementKeyboardSuggestions(el) {
  if (!el || typeof el.setAttribute !== 'function') return;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'FORM') {
    el.setAttribute('autocomplete', 'off');
    return;
  }
  const isEditable =
    tag === 'TEXTAREA' ||
    el.isContentEditable === true ||
    el.getAttribute?.('contenteditable') === 'true' ||
    el.getAttribute?.('contenteditable') === '';
  const isTextInput =
    tag === 'INPUT' &&
    !KEYBOARD_SKIP_INPUT_TYPES.has(String(el.type || el.getAttribute?.('type') || 'text').toLowerCase());
  if (!isEditable && !isTextInput) return;

  el.setAttribute('autocomplete', 'off');
  el.setAttribute('autocorrect', 'off');
  el.setAttribute('autocapitalize', 'off');
  el.setAttribute('spellcheck', 'false');
  el.setAttribute('writingsuggestions', 'false');
  el.setAttribute('aria-autocomplete', 'none');
  if ('spellcheck' in el) el.spellcheck = false;
  if ('writingSuggestions' in el) {
    try {
      el.writingSuggestions = false;
    } catch (_) {}
  }
}

export function initKeyboardSuggestionGuard(
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null
) {
  if (!doc) return () => {};
  const applyInside = (root) => {
    if (!root) return;
    if (root.nodeType === 1) disableElementKeyboardSuggestions(root);
    if (typeof root.querySelectorAll === 'function') {
      const nodes = root.querySelectorAll('form, input, textarea, [contenteditable]');
      for (let i = 0; i < nodes.length; i++) {
        disableElementKeyboardSuggestions(nodes[i]);
      }
    }
  };

  applyInside(doc);

  const onFocusIn = (e) => {
    const el = resolveTargetElement(e?.target);
    if (el) disableElementKeyboardSuggestions(el);
  };
  doc.addEventListener?.('focusin', onFocusIn, { capture: true });

  let obs = null;
  const Observer = win?.MutationObserver || (typeof MutationObserver === 'function' ? MutationObserver : null);
  const rootEl = doc.documentElement || doc.body;
  if (Observer && rootEl) {
    obs = new Observer((records) => {
      for (const rec of records) {
        for (const node of rec.addedNodes || []) {
          if (node && node.nodeType === 1) applyInside(node);
        }
      }
    });
    obs.observe(rootEl, { childList: true, subtree: true });
  }

  return () => {
    doc.removeEventListener?.('focusin', onFocusIn, { capture: true });
    obs?.disconnect?.();
  };
}

export function initZoomGuard(
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null
) {
  if (!doc || !win) return () => {};
  if (typeof win[ZOOM_GUARD_CLEANUP_KEY] === 'function') {
    return win[ZOOM_GUARD_CLEANUP_KEY];
  }

  const cleanupKeyboardGuard = initKeyboardSuggestionGuard(doc, win);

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

  const clampRootScroll = () => {
    if (isEditableElement(resolveTargetElement(doc.activeElement))) return;
    try {
      if ((win.scrollX || 0) !== 0 || (win.scrollY || 0) !== 0) {
        win.scrollTo?.(0, 0);
      }
      if (doc.documentElement) {
        if (doc.documentElement.scrollTop) doc.documentElement.scrollTop = 0;
        if (doc.documentElement.scrollLeft) doc.documentElement.scrollLeft = 0;
      }
      if (doc.body) {
        if (doc.body.scrollTop) doc.body.scrollTop = 0;
        if (doc.body.scrollLeft) doc.body.scrollLeft = 0;
      }
    } catch (_) {}
  };

  win.addEventListener?.('wheel', onWheel, { passive: false, capture: true });
  win.addEventListener?.('scroll', clampRootScroll, { passive: true, capture: true });
  doc.addEventListener?.('scroll', clampRootScroll, { passive: true });
  win.visualViewport?.addEventListener?.('scroll', clampRootScroll, { passive: true });
  win.visualViewport?.addEventListener?.('resize', clampRootScroll, { passive: true });
  doc.addEventListener?.('touchstart', onTouchMulti, { passive: false, capture: true });
  doc.addEventListener?.('touchmove', onTouchMulti, { passive: false, capture: true });
  doc.addEventListener?.('gesturestart', onGesture, { passive: false, capture: true });
  doc.addEventListener?.('gesturechange', onGesture, { passive: false, capture: true });
  doc.addEventListener?.('gestureend', onGesture, { passive: false, capture: true });
  doc.addEventListener?.('contextmenu', onContextMenu, { capture: true });
  doc.addEventListener?.('dragstart', onDragStart, { capture: true });
  win.addEventListener?.('keydown', onKeyDown, { capture: true });

  const cleanup = () => {
    cleanupKeyboardGuard();
    win.removeEventListener?.('wheel', onWheel, { capture: true });
    win.removeEventListener?.('scroll', clampRootScroll, { capture: true });
    doc.removeEventListener?.('scroll', clampRootScroll);
    win.visualViewport?.removeEventListener?.('scroll', clampRootScroll);
    win.visualViewport?.removeEventListener?.('resize', clampRootScroll);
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
