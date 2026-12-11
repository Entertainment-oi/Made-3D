import { clientToViewportPoint, clientToLocalPoint } from '../../made3d.module.js';
import { dom } from '../dom.js';

let _ghostEl = null;
let _badgeEl = null;
let _offsetX = 48;
let _offsetY = 20;
let _allowSceneDrop = false;
let _sceneDropActive = false;

function getAppShellOrBody() {
  if (typeof document === 'undefined') return null;
  return document.querySelector('.app-shell') || document.body;
}

function measureLogicalRect(el) {
  if (!el || typeof el.getBoundingClientRect !== 'function') {
    return { left: 0, top: 0, width: 220, height: 42 };
  }
  const rect = el.getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0)) {
    return { left: 0, top: 0, width: 220, height: 42 };
  }
  const tl = clientToViewportPoint({ clientX: rect.left, clientY: rect.top });
  const br = clientToViewportPoint({ clientX: rect.right, clientY: rect.bottom });
  const left = Math.min(tl.x, br.x);
  const right = Math.max(tl.x, br.x);
  const top = Math.min(tl.y, br.y);
  const bottom = Math.max(tl.y, br.y);
  return {
    left,
    top,
    width: Math.max(80, right - left),
    height: Math.max(30, bottom - top),
  };
}

function setSceneDropTargetsVisible(show) {
  _allowSceneDrop = Boolean(show);
  if (dom.btnNavScene) {
    dom.btnNavScene.classList.toggle('is-scene-drop-ready', _allowSceneDrop);
    if (!_allowSceneDrop) dom.btnNavScene.classList.remove('is-scene-drop-hover');
  }
  if (dom.sceneSaveDropZone) {
    dom.sceneSaveDropZone.hidden = !_allowSceneDrop;
    if (!_allowSceneDrop) dom.sceneSaveDropZone.classList.remove('is-drop-target');
  }
  if (dom.sceneMyThingsDropzone) {
    dom.sceneMyThingsDropzone.classList.toggle('is-scene-drop-ready', _allowSceneDrop);
    if (!_allowSceneDrop) dom.sceneMyThingsDropzone.classList.remove('is-drop-target');
  }
}

export function isPointOverSceneSaveDrop(clientX, clientY) {
  if (!_allowSceneDrop || typeof document === 'undefined' || typeof document.elementFromPoint !== 'function') {
    return false;
  }
  const hitEl = document.elementFromPoint(clientX, clientY);
  if (!hitEl || typeof hitEl.closest !== 'function') return false;
  if (dom.btnNavScene && hitEl.closest('#btn-nav-scene')) return true;
  if (dom.sceneSaveDropZone && !dom.sceneSaveDropZone.hidden && hitEl.closest('#scene-save-drop-zone')) return true;
  if (dom.sceneMyThingsDropzone && hitEl.closest('#scene-mythings-dropzone')) return true;
  return false;
}

export function updateSceneSaveDropHover(clientX, clientY) {
  const hovered = isPointOverSceneSaveDrop(clientX, clientY);
  _sceneDropActive = hovered;
  if (dom.btnNavScene) {
    dom.btnNavScene.classList.toggle('is-scene-drop-hover', hovered);
  }
  if (dom.sceneSaveDropZone && !dom.sceneSaveDropZone.hidden) {
    dom.sceneSaveDropZone.classList.toggle('is-drop-target', hovered);
  }
  if (dom.sceneMyThingsDropzone) {
    dom.sceneMyThingsDropzone.classList.toggle('is-drop-target', hovered);
  }
  return hovered;
}

export function setFloatingDragHint(text = '', tone = '') {
  if (!_badgeEl) return;
  const clean = String(text || '').trim();
  _badgeEl.textContent = clean;
  _badgeEl.hidden = !clean;
  _badgeEl.dataset.tone = tone || '';
}

export function startFloatingDragGhost({
  sourceEl = null,
  clientX = 0,
  clientY = 0,
  label = '',
  subtitle = '',
  kind = 'object',
  previewCanvas = null,
  allowSceneDrop = true,
  initialHint = '',
} = {}) {
  endFloatingDragGhost();

  if (typeof document === 'undefined') return null;
  const host = getAppShellOrBody();
  if (!host) return null;

  const pt = clientToViewportPoint({ clientX, clientY });
  const rect = measureLogicalRect(sourceEl);
  _offsetX = Math.max(18, Math.min(rect.width - 18, pt.x - rect.left));
  _offsetY = Math.max(12, Math.min(rect.height - 10, pt.y - rect.top));
  if (!Number.isFinite(_offsetX) || _offsetX <= 0) _offsetX = Math.round(rect.width * 0.35);
  if (!Number.isFinite(_offsetY) || _offsetY <= 0) _offsetY = Math.round(rect.height * 0.5);

  const ghost = document.createElement('div');
  ghost.id = 'm3d-drag-ghost';
  ghost.className = `m3d-drag-ghost is-kind-${kind || 'object'}`;
  ghost.style.width = `${Math.max(168, Math.min(290, Math.round(rect.width)))}px`;
  ghost.style.left = `${Math.round(pt.x - _offsetX)}px`;
  ghost.style.top = `${Math.round(pt.y - _offsetY)}px`;

  if (sourceEl && typeof sourceEl.cloneNode === 'function') {
    const body = document.createElement('div');
    body.className = 'm3d-drag-ghost-body';

    if (previewCanvas) {
      try {
        const thumbCopy = document.createElement('canvas');
        thumbCopy.className = 'm3d-drag-ghost-thumb';
        thumbCopy.width = previewCanvas.width || 40;
        thumbCopy.height = previewCanvas.height || 40;
        const ctx = thumbCopy.getContext('2d');
        if (ctx) ctx.drawImage(previewCanvas, 0, 0, thumbCopy.width, thumbCopy.height);
        body.appendChild(thumbCopy);
      } catch (_) {}
    } else {
      const dot = document.createElement('span');
      dot.className = `m3d-drag-ghost-dot is-kind-${kind || 'object'}`;
      body.appendChild(dot);
    }

    const textCol = document.createElement('div');
    textCol.className = 'm3d-drag-ghost-text';
    const titleEl = document.createElement('div');
    titleEl.className = 'm3d-drag-ghost-title';
    titleEl.textContent = label || sourceEl.textContent?.trim() || 'Elemento';
    textCol.appendChild(titleEl);
    if (subtitle) {
      const subEl = document.createElement('div');
      subEl.className = 'm3d-drag-ghost-sub';
      subEl.textContent = subtitle;
      textCol.appendChild(subEl);
    }
    body.appendChild(textCol);
    ghost.appendChild(body);
  }

  const badge = document.createElement('div');
  badge.className = 'm3d-drag-ghost-badge';
  badge.hidden = !initialHint;
  badge.textContent = initialHint || '';
  ghost.appendChild(badge);

  host.appendChild(ghost);
  _ghostEl = ghost;
  _badgeEl = badge;

  document.body?.classList.add('is-m3d-item-dragging');
  setSceneDropTargetsVisible(allowSceneDrop);

  // Trigger smooth pickup lift on next frame
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      if (_ghostEl === ghost) ghost.classList.add('is-lifted');
    });
  } else {
    ghost.classList.add('is-lifted');
  }

  return ghost;
}

export function updateFloatingDragGhost(clientX, clientY, { hintText = undefined, hintTone = '' } = {}) {
  if (!_ghostEl) return;
  const pt = clientToViewportPoint({ clientX, clientY });
  _ghostEl.style.left = `${Math.round(pt.x - _offsetX)}px`;
  _ghostEl.style.top = `${Math.round(pt.y - _offsetY)}px`;
  if (hintText !== undefined) {
    setFloatingDragHint(hintText, hintTone);
    _ghostEl.classList.toggle('is-over-scene', hintTone === 'scene');
  }
}

export function endFloatingDragGhost() {
  if (_ghostEl) {
    _ghostEl.remove();
    _ghostEl = null;
  }
  _badgeEl = null;
  _sceneDropActive = false;
  if (typeof document !== 'undefined') {
    document.body?.classList.remove('is-m3d-item-dragging');
  }
  setSceneDropTargetsVisible(false);
}

export function isSceneDropCurrentlyHovered() {
  return _sceneDropActive;
}

export function isPointOutsideElementBounds(el, ev, margin = 2) {
  if (!el || typeof el.getBoundingClientRect !== 'function' || !ev) return false;
  const rect = el.getBoundingClientRect();
  if (!rect || (rect.width <= 0 && rect.height <= 0)) return false;
  const cx = Number(ev.clientX ?? 0);
  const cy = Number(ev.clientY ?? 0);
  return (
    cx < rect.left - margin ||
    cx > rect.right + margin ||
    cy < rect.top - margin ||
    cy > rect.bottom + margin
  );
}

export function createDragEdgeAutoScroller(
  container,
  {
    edgePx = 44,
    maxSpeedPx = 12,
    horizontalSlopPx = 44,
    onScroll = null,
  } = {}
) {
  let rafId = 0;
  let lastEv = null;

  const stop = () => {
    if (rafId) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastEv = null;
  };

  const step = () => {
    rafId = 0;
    if (!container || !lastEv || typeof requestAnimationFrame !== 'function') return;
    const maxScroll = Math.max(0, (container.scrollHeight || 0) - (container.clientHeight || 0));
    if (maxScroll > 1) {
      const cw = container.clientWidth || 1;
      const ch = container.clientHeight || 1;
      const [lx, ly] = clientToLocalPoint(container, lastEv, cw, ch);
      if (lx >= -horizontalSlopPx && lx <= cw + horizontalSlopPx) {
        let delta = 0;
        if (ly >= -horizontalSlopPx && ly < edgePx) {
          const clampedLy = Math.max(0, ly);
          const ratio = Math.max(0.15, Math.min(1, (edgePx - clampedLy) / edgePx));
          delta = -Math.max(2, Math.round(maxSpeedPx * ratio * ratio + 2 * ratio));
        } else if (ly > ch - edgePx && ly <= ch + horizontalSlopPx) {
          const clampedLy = Math.min(ch, ly);
          const ratio = Math.max(0.15, Math.min(1, (clampedLy - (ch - edgePx)) / edgePx));
          delta = Math.max(2, Math.round(maxSpeedPx * ratio * ratio + 2 * ratio));
        }
        if (delta !== 0) {
          const prev = container.scrollTop || 0;
          const next = Math.max(0, Math.min(maxScroll, prev + delta));
          if (next !== prev) {
            container.scrollTop = next;
            onScroll?.(lastEv, next);
          }
        }
      }
    }
    rafId = requestAnimationFrame(step);
  };

  return {
    update(ev) {
      if (!ev) return;
      lastEv = {
        clientX: Number(ev.clientX ?? 0),
        clientY: Number(ev.clientY ?? 0),
        pointerId: ev.pointerId,
      };
      if (!rafId && typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(step);
      }
    },
    stop,
  };
}
