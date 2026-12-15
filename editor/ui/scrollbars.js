import {
  clientToLocalPoint,
  clientToViewportPoint,
  isCssLandscape90,
} from '../../src/core/viewportCoords.js';

const _boundContainersByAxis = {
  x: new WeakMap(),
  y: new WeakMap(),
};

export function computeScrollbarMetrics({
  scrollOffset = 0,
  clientSize = 0,
  scrollSize = 0,
  trackSize = 0,
  minThumbSize = 28,
} = {}) {
  const cSize = Math.max(0, Number(clientSize) || 0);
  const sSize = Math.max(0, Number(scrollSize) || 0);
  const tSize = Math.max(0, Number(trackSize) || 0);
  const maxScroll = Math.max(0, sSize - cSize);

  if (maxScroll <= 2 || cSize <= 0 || tSize <= 0) {
    return {
      visible: false,
      thumbSize: 0,
      thumbOffset: 0,
      maxScroll: 0,
      maxThumbOffset: 0,
    };
  }

  const ratio = Math.max(0, Math.min(1, cSize / sSize));
  const clampedMin = Math.min(minThumbSize, Math.max(12, tSize * 0.5));
  const thumbSize = Math.max(clampedMin, Math.min(tSize, Math.round(tSize * ratio)));
  const maxThumbOffset = Math.max(0, tSize - thumbSize);
  const progress = Math.max(0, Math.min(1, (Number(scrollOffset) || 0) / maxScroll));
  const thumbOffset = progress * maxThumbOffset;

  return {
    visible: true,
    thumbSize,
    thumbOffset,
    maxScroll,
    maxThumbOffset,
  };
}

export function computeScrollOffsetFromPointer({
  pointerLocal = 0,
  dragStartOffset = null,
  trackSize = 0,
  thumbSize = 0,
  maxScroll = 0,
} = {}) {
  const tSize = Math.max(0, Number(trackSize) || 0);
  const thSize = Math.max(0, Math.min(tSize, Number(thumbSize) || 0));
  const mScroll = Math.max(0, Number(maxScroll) || 0);
  const maxThumbOffset = tSize - thSize;
  if (mScroll <= 0 || maxThumbOffset <= 0) return 0;

  const anchor = dragStartOffset == null ? thSize * 0.5 : Number(dragStartOffset) || 0;
  const thumbPos = Math.max(0, Math.min(maxThumbOffset, (Number(pointerLocal) || 0) - anchor));
  return (thumbPos / maxThumbOffset) * mScroll;
}

export function computePanScrollOffset({
  startScrollOffset = 0,
  deltaPointerCoord = 0,
  maxScroll = 0,
} = {}) {
  const mScroll = Math.max(0, Number(maxScroll) || 0);
  const next = (Number(startScrollOffset) || 0) - (Number(deltaPointerCoord) || 0);
  return Math.max(0, Math.min(mScroll, next));
}

function getTranslateOffset(el) {
  if (typeof window === 'undefined' || !el) return [0, 0];
  try {
    const tf = window.getComputedStyle(el).transform;
    if (!tf || tf === 'none') return [0, 0];
    const m2d = tf.match(/^matrix\(([^)]+)\)$/);
    if (m2d) {
      const parts = m2d[1].split(',').map((n) => parseFloat(n.trim()));
      if (parts.length === 6 && Number.isFinite(parts[4]) && Number.isFinite(parts[5])) {
        return [parts[4], parts[5]];
      }
    }
    const m3d = tf.match(/^matrix3d\(([^)]+)\)$/);
    if (m3d) {
      const parts = m3d[1].split(',').map((n) => parseFloat(n.trim()));
      if (parts.length === 16 && Number.isFinite(parts[12]) && Number.isFinite(parts[13])) {
        return [parts[12], parts[13]];
      }
    }
  } catch (_) {}
  return [0, 0];
}

export function bindScrollbar(
  container,
  {
    axis = 'y',
    inset = 3,
    edgeOffset = 2,
    minThumbSize = 28,
    showRail = true,
    touchPanAlways = false,
  } = {}
) {
  if (typeof document === 'undefined' || !container) {
    return { sync: () => {}, destroy: () => {} };
  }

  const isHorizontal = axis === 'x';
  const axisKey = isHorizontal ? 'x' : 'y';
  const boundMap = _boundContainersByAxis[axisKey];
  const existing = boundMap.get(container);
  if (existing) {
    existing.sync();
    return existing;
  }

  const hasRail = showRail !== false;
  const panAlways = Boolean(touchPanAlways);
  const host = hasRail ? (container.offsetParent || container.parentElement) : null;
  if (hasRail && !host) {
    return { sync: () => {}, destroy: () => {} };
  }

  if (hasRail && host) {
    try {
      if (window.getComputedStyle(host).position === 'static') {
        host.style.position = 'relative';
      }
    } catch (_) {}
  }

  container.classList.add('m3d-has-scrollbar');
  if (isHorizontal) container.classList.add('m3d-has-scrollbar-x');
  if (!hasRail) container.classList.add('m3d-no-scrollbar-rail');
  if (panAlways) container.classList.add('m3d-touch-pan');

  let rail = null;
  let thumb = null;
  if (hasRail) {
    rail = document.createElement('div');
    rail.className = `m3d-scrollbar-rail ${isHorizontal ? 'is-x' : 'is-y'}`;
    rail.setAttribute('aria-hidden', 'true');
    rail.hidden = true;

    thumb = document.createElement('div');
    thumb.className = 'm3d-scrollbar-thumb';
    rail.appendChild(thumb);
    host.appendChild(rail);
  }

  let rafId = 0;
  let pointerId = null;
  let dragStartOffset = null;
  let lastMetrics = null;

  // Estado de arrastre táctil para modo horizontal girado (90°) o barras sin rail
  let panState = null;
  let momentumRaf = 0;
  let clickSuppressTimer = 0;
  let clickSuppressHandler = null;

  const clearClickSuppress = () => {
    if (clickSuppressTimer) {
      clearTimeout(clickSuppressTimer);
      clickSuppressTimer = 0;
    }
    if (clickSuppressHandler && typeof window !== 'undefined') {
      window.removeEventListener('click', clickSuppressHandler, { capture: true });
    }
    clickSuppressHandler = null;
  };

  const stopMomentum = () => {
    if (momentumRaf) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(momentumRaf);
      momentumRaf = 0;
    }
  };

  const sync = () => {
    rafId = 0;
    if (!rail || !container.isConnected || !rail.isConnected) return;

    const currentHost = container.offsetParent || container.parentElement;
    if (
      currentHost &&
      currentHost !== rail.parentElement &&
      currentHost !== document.body &&
      currentHost !== document.documentElement
    ) {
      try {
        if (window.getComputedStyle(currentHost).position === 'static') {
          currentHost.style.position = 'relative';
        }
        currentHost.appendChild(rail);
      } catch (_) {}
    }

    const clientWidth = container.clientWidth;
    const clientHeight = container.clientHeight;
    let isHidden = container.hidden || clientWidth <= 0 || clientHeight <= 0;
    if (!isHidden) {
      try {
        const cs = window.getComputedStyle(container);
        if (cs.display === 'none' || cs.visibility === 'hidden') isHidden = true;
      } catch (_) {}
    }

    if (isHidden) {
      rail.hidden = true;
      return;
    }

    const clientSize = isHorizontal ? clientWidth : clientHeight;
    const scrollSize = isHorizontal ? container.scrollWidth : container.scrollHeight;
    const scrollOffset = isHorizontal ? container.scrollLeft : container.scrollTop;
    const trackSize = Math.max(0, clientSize - inset * 2);

    const metrics = computeScrollbarMetrics({
      scrollOffset,
      clientSize,
      scrollSize,
      trackSize,
      minThumbSize,
    });
    lastMetrics = metrics;

    if (isHorizontal) {
      container.classList.toggle('m3d-has-scrollbar-x', Boolean(metrics.visible));
    }

    if (!metrics.visible) {
      rail.hidden = true;
      return;
    }

    const [tx, ty] = getTranslateOffset(container);
    const leftBase = container.offsetLeft + tx;
    const topBase = container.offsetTop + ty;
    const railThickness = 11;

    rail.hidden = false;
    if (isHorizontal) {
      rail.style.left = `${Math.round(leftBase + inset)}px`;
      rail.style.top = `${Math.round(topBase + clientHeight - railThickness - edgeOffset)}px`;
      rail.style.width = `${Math.round(trackSize)}px`;
      rail.style.height = `${railThickness}px`;
      thumb.style.width = `${Math.round(metrics.thumbSize)}px`;
      thumb.style.height = '';
      thumb.style.transform = `translate3d(${metrics.thumbOffset.toFixed(1)}px, 0, 0)`;
    } else {
      rail.style.left = `${Math.round(leftBase + clientWidth - railThickness - edgeOffset)}px`;
      rail.style.top = `${Math.round(topBase + inset)}px`;
      rail.style.width = `${railThickness}px`;
      rail.style.height = `${Math.round(trackSize)}px`;
      thumb.style.height = `${Math.round(metrics.thumbSize)}px`;
      thumb.style.width = '';
      thumb.style.transform = `translate3d(0, ${metrics.thumbOffset.toFixed(1)}px, 0)`;
    }
  };

  const scheduleSync = () => {
    if (!rail || rafId) return;
    let ranSync = false;
    const id = requestAnimationFrame(() => {
      ranSync = true;
      sync();
    });
    if (!ranSync) {
      rafId = id;
    }
  };

  const applyPointerPosition = (e) => {
    if (!rail || !lastMetrics || !lastMetrics.visible) return;
    const rw = rail.clientWidth || 11;
    const rh = rail.clientHeight || 11;
    const [lx, ly] = clientToLocalPoint(rail, e, rw, rh);
    const pointerLocal = isHorizontal ? lx : ly;
    const trackSize = isHorizontal ? rw : rh;
    const nextOffset = computeScrollOffsetFromPointer({
      pointerLocal,
      dragStartOffset,
      trackSize,
      thumbSize: lastMetrics.thumbSize,
      maxScroll: lastMetrics.maxScroll,
    });
    if (isHorizontal) {
      container.scrollLeft = nextOffset;
    } else {
      container.scrollTop = nextOffset;
    }
  };

  const onRailPointerDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!lastMetrics || !lastMetrics.visible) return;
    stopMomentum();
    e.preventDefault();
    e.stopPropagation();
    pointerId = e.pointerId;
    rail.classList.add('is-dragging');
    try { rail.setPointerCapture(e.pointerId); } catch (_) {}

    const rw = rail.clientWidth || 11;
    const rh = rail.clientHeight || 11;
    const [lx, ly] = clientToLocalPoint(rail, e, rw, rh);
    const pointerLocal = isHorizontal ? lx : ly;
    const insideThumb =
      pointerLocal >= lastMetrics.thumbOffset - 4 &&
      pointerLocal <= lastMetrics.thumbOffset + lastMetrics.thumbSize + 4;

    if (insideThumb) {
      dragStartOffset = pointerLocal - lastMetrics.thumbOffset;
    } else {
      dragStartOffset = null;
      applyPointerPosition(e);
      dragStartOffset = lastMetrics.thumbSize * 0.5;
    }
  };

  const onRailPointerMove = (e) => {
    if (pointerId !== e.pointerId) return;
    e.preventDefault();
    applyPointerPosition(e);
  };

  const endRailDrag = (e) => {
    if (pointerId !== e.pointerId) return;
    pointerId = null;
    dragStartOffset = null;
    rail.classList.remove('is-dragging');
    try {
      if (rail.hasPointerCapture?.(e.pointerId)) {
        rail.releasePointerCapture(e.pointerId);
      }
    } catch (_) {}
  };

  // Soporte de desplazamiento táctil con el dedo en modo horizontal girado (90°)
  const startMomentum = (initialVelocity, maxScroll) => {
    stopMomentum();
    if (typeof requestAnimationFrame !== 'function') return;
    let v = Number(initialVelocity) || 0;
    if (Math.abs(v) < 0.6 || maxScroll <= 0) return;
    let lastTs = performance.now();

    const step = (now) => {
      const dt = Math.min(48, Math.max(4, now - lastTs));
      lastTs = now;
      const factor = dt / 16.6667;
      const curr = isHorizontal ? container.scrollLeft : container.scrollTop;
      const next = Math.max(0, Math.min(maxScroll, curr + v * factor));
      if (isHorizontal) {
        container.scrollLeft = next;
      } else {
        container.scrollTop = next;
      }
      v *= Math.pow(0.93, factor);
      if (Math.abs(v) < 0.25 || next <= 0 || next >= maxScroll) {
        momentumRaf = 0;
        return;
      }
      momentumRaf = requestAnimationFrame(step);
    };
    momentumRaf = requestAnimationFrame(step);
  };

  const suppressNextClick = () => {
    clearClickSuppress();
    if (typeof window === 'undefined') return;
    clickSuppressHandler = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    };
    window.addEventListener('click', clickSuppressHandler, { capture: true, once: true });
    clickSuppressTimer = setTimeout(() => {
      clearClickSuppress();
    }, 160);
  };

  const onContainerPointerDown = (e) => {
    if (!panAlways && !isCssLandscape90()) return;
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    if (panState) return;
    const target = e.target;
    if (
      target?.closest?.(
        'input[type="range"], .paint-color-wheel-wrap, .m3d-scrollbar-rail, canvas, textarea, select, [data-no-touch-scroll]'
      ) ||
      (document.documentElement.classList.contains('is-layout-editor') &&
        target?.closest?.('[data-layout-id], #le-dock-handle'))
    ) {
      return;
    }

    stopMomentum();
    const maxScroll = isHorizontal
      ? Math.max(0, container.scrollWidth - container.clientWidth)
      : Math.max(0, container.scrollHeight - container.clientHeight);
    if (maxScroll <= 2) return;

    const pt = clientToViewportPoint(e);
    const primaryCoord = isHorizontal ? pt.x : pt.y;
    panState = {
      pointerId: e.pointerId,
      startPt: pt,
      startScroll: isHorizontal ? container.scrollLeft : container.scrollTop,
      maxScroll,
      locked: false,
      lastCoord: primaryCoord,
      lastTime: performance.now(),
      velocity: 0,
    };
  };

  const onContainerPointerMove = (e) => {
    if (!panState || panState.pointerId !== e.pointerId) return;
    const pt = clientToViewportPoint(e);
    const dx = pt.x - panState.startPt.x;
    const dy = pt.y - panState.startPt.y;
    const primaryDelta = isHorizontal ? dx : dy;
    const crossDelta = isHorizontal ? dy : dx;

    if (!panState.locked) {
      if (Math.hypot(dx, dy) < 7) return;
      if (Math.abs(crossDelta) > Math.abs(primaryDelta) * 1.25) {
        panState = null;
        return;
      }
      panState.locked = true;
      try {
        container.setPointerCapture(e.pointerId);
      } catch (_) {}
    }

    e.preventDefault();
    e.stopPropagation();

    const nextOffset = computePanScrollOffset({
      startScrollOffset: panState.startScroll,
      deltaPointerCoord: primaryDelta,
      maxScroll: panState.maxScroll,
    });
    if (isHorizontal) {
      container.scrollLeft = nextOffset;
    } else {
      container.scrollTop = nextOffset;
    }

    const now = performance.now();
    const dt = Math.max(1, now - panState.lastTime);
    const primaryCoord = isHorizontal ? pt.x : pt.y;
    const instVelocity = ((panState.lastCoord - primaryCoord) / dt) * 16.6667;
    panState.velocity = panState.velocity * 0.35 + instVelocity * 0.65;
    panState.lastCoord = primaryCoord;
    panState.lastTime = now;
  };

  const endContainerPan = (e) => {
    if (!panState || panState.pointerId !== e.pointerId) return;
    const wasLocked = panState.locked;
    const velocity = panState.velocity;
    const maxScroll = panState.maxScroll;
    panState = null;

    if (wasLocked) {
      try {
        if (container.hasPointerCapture?.(e.pointerId)) {
          container.releasePointerCapture(e.pointerId);
        }
      } catch (_) {}
      suppressNextClick();
      if (e.type === 'pointerup') {
        startMomentum(velocity, maxScroll);
      }
    }
  };

  if (rail) {
    rail.addEventListener('pointerdown', onRailPointerDown);
    rail.addEventListener('pointermove', onRailPointerMove);
    rail.addEventListener('pointerup', endRailDrag);
    rail.addEventListener('pointercancel', endRailDrag);
  }

  container.addEventListener('pointerdown', onContainerPointerDown);
  container.addEventListener('pointermove', onContainerPointerMove);
  container.addEventListener('pointerup', endContainerPan);
  container.addEventListener('pointercancel', endContainerPan);

  const onContainerWheel = (e) => {
    if (!isHorizontal || !lastMetrics || !lastMetrics.visible) return;
    if (container.scrollHeight > container.clientHeight + 2) return;
    const absX = Math.abs(Number(e.deltaX) || 0);
    const absY = Math.abs(Number(e.deltaY) || 0);
    if (absY <= absX || absY <= 0) return;
    const next = Math.max(0, Math.min(lastMetrics.maxScroll, container.scrollLeft + e.deltaY));
    if (next !== container.scrollLeft) {
      container.scrollLeft = next;
      e.preventDefault();
    }
  };

  if (rail) {
    container.addEventListener('scroll', scheduleSync, { passive: true });
    if (isHorizontal) {
      container.addEventListener('wheel', onContainerWheel, { passive: false });
    }
    window.addEventListener('resize', scheduleSync);
    window.addEventListener('orientationchange', scheduleSync);
    window.addEventListener('pageshow', scheduleSync);
  }

  let resizeObs = null;
  if (rail && typeof ResizeObserver === 'function') {
    resizeObs = new ResizeObserver(scheduleSync);
    resizeObs.observe(container);
    Array.from(container.children).forEach((ch) => resizeObs.observe(ch));
  }

  let mutationObs = null;
  if (rail && typeof MutationObserver === 'function') {
    mutationObs = new MutationObserver(() => {
      if (resizeObs) {
        Array.from(container.children).forEach((ch) => {
          try { resizeObs.observe(ch); } catch (_) {}
        });
      }
      scheduleSync();
    });
    mutationObs.observe(container, {
      attributes: true,
      attributeFilter: ['hidden', 'class', 'style'],
      childList: true,
      subtree: true,
    });
    let ancestor = container.parentElement;
    while (ancestor && ancestor !== document.documentElement) {
      try {
        mutationObs.observe(ancestor, {
          attributes: true,
          attributeFilter: ['hidden', 'class', 'style'],
        });
      } catch (_) {}
      ancestor = ancestor.parentElement;
    }
    if (document.documentElement) {
      try {
        mutationObs.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['class'],
        });
      } catch (_) {}
    }
  }

  const handle = {
    sync,
    destroy: () => {
      if (rafId) {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
        rafId = 0;
      }
      stopMomentum();
      clearClickSuppress();
      container.removeEventListener('pointerdown', onContainerPointerDown);
      container.removeEventListener('pointermove', onContainerPointerMove);
      container.removeEventListener('pointerup', endContainerPan);
      container.removeEventListener('pointercancel', endContainerPan);
      if (rail) {
        container.removeEventListener('scroll', scheduleSync);
        if (isHorizontal) {
          container.removeEventListener('wheel', onContainerWheel);
        }
        window.removeEventListener('resize', scheduleSync);
        window.removeEventListener('orientationchange', scheduleSync);
        window.removeEventListener('pageshow', scheduleSync);
        rail.removeEventListener('pointerdown', onRailPointerDown);
        rail.removeEventListener('pointermove', onRailPointerMove);
        rail.removeEventListener('pointerup', endRailDrag);
        rail.removeEventListener('pointercancel', endRailDrag);
        rail.remove();
      }
      resizeObs?.disconnect();
      mutationObs?.disconnect();
      boundMap.delete(container);
      const stillBound =
        _boundContainersByAxis.x.has(container) || _boundContainersByAxis.y.has(container);
      if (isHorizontal) {
        container.classList.remove('m3d-has-scrollbar-x');
      }
      if (!stillBound) {
        container.classList.remove(
          'm3d-has-scrollbar',
          'm3d-no-scrollbar-rail',
          'm3d-touch-pan'
        );
      }
    },
  };

  boundMap.set(container, handle);
  if (rail) scheduleSync();
  return handle;
}

export function bindScrollbars(targets, options = {}) {
  if (typeof document === 'undefined' || !targets) return [];
  const handles = [];
  const list = Array.isArray(targets) ? targets : [targets];
  for (const item of list) {
    if (!item) continue;
    if (typeof item === 'string') {
      document.querySelectorAll(item).forEach((el) => {
        handles.push(bindScrollbar(el, options));
      });
    } else {
      handles.push(bindScrollbar(item, options));
    }
  }
  return handles;
}
