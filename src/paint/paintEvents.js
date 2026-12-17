import { Vec3 } from '../math/Vec3.js';
import { clientToLocalPoint } from '../core/viewportCoords.js';

const _vTanRef = new Vec3();
const _tan = new Vec3();
const _bitan = new Vec3();
const _proj = new Vec3();

export function drawPainterCursor(painter, ctx, camera, width, height) {
  const hit = painter.hover;
  if (!ctx || !camera || !hit || !hit.point) return;

  const toolColor = painter.tool === 'eraser' ? '#f8fafc' : painter.color;
  const isSpecial = painter.tool === 'picker' || painter.tool === 'fill';

  const drawRing3D = (center, normal, rWorld, dashed = false, alpha = 1) => {
    const n = normal || new Vec3(0, 1, 0);
    const ref = Math.abs(n.y) < 0.9 ? _vTanRef.set(0, 1, 0) : _vTanRef.set(1, 0, 0);
    _tan.crossVectors(ref, n).normalize();
    _bitan.crossVectors(n, _tan).normalize();

    const preset = painter.tool === 'brush' ? painter.brushPreset : 'round';
    const steps = preset === 'pixel' ? 4 : 40;
    const strokeLoop = (lw, color, globalAlpha, dashArr = null) => {
      ctx.save();
      ctx.globalAlpha = globalAlpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      if (dashArr) ctx.setLineDash(dashArr);
      ctx.beginPath();
      let started = false;
      for (let i = 0; i <= steps; i++) {
        let ca = 0, sa = 0;
        if (preset === 'pixel') {
          const corner = i % 4;
          ca = (corner === 0 || corner === 3 ? 1 : -1) * rWorld;
          sa = (corner === 0 || corner === 1 ? 1 : -1) * rWorld;
        } else if (preset === 'chisel') {
          const a = (i / steps) * Math.PI * 2;
          const lx = Math.cos(a) * rWorld;
          const ly = Math.sin(a) * rWorld * 0.36;
          ca = lx * 0.819152 + ly * 0.573576;
          sa = -lx * 0.573576 + ly * 0.819152;
        } else {
          const a = (i / steps) * Math.PI * 2;
          ca = Math.cos(a) * rWorld;
          sa = Math.sin(a) * rWorld;
        }
        _proj.set(
          center.x + _tan.x * ca + _bitan.x * sa,
          center.y + _tan.y * ca + _bitan.y * sa,
          center.z + _tan.z * ca + _bitan.z * sa
        ).project(camera);
        if (!Number.isFinite(_proj.x) || !Number.isFinite(_proj.y) || _proj.z < -1 || _proj.z > 1) {
          started = false;
          continue;
        }
        const sx = (_proj.x * 0.5 + 0.5) * width;
        const sy = (-_proj.y * 0.5 + 0.5) * height;
        if (!started) { ctx.moveTo(sx, sy); started = true; }
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
      ctx.restore();
    };

    const dash = dashed || painter.tool === 'eraser' || painter.tool === 'fill'
      ? [5, 4]
      : (preset === 'stipple' || preset === 'splatter' ? [2, 4] : null);
    strokeLoop(dashed ? 2.6 : 3.6, 'rgba(0, 0, 0, 0.72)', alpha * 0.85, dash);
    strokeLoop(dashed ? 1.5 : 2.1, toolColor, alpha, dash);

    if (!dashed && !isSpecial && preset !== 'pixel' && preset !== 'chisel') {
      const ir = rWorld * Math.max(0.14, Math.min(0.92, painter.strength));
      ctx.save();
      ctx.globalAlpha = 0.48;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i <= 28; i++) {
        const a = (i / 28) * Math.PI * 2;
        const ca = Math.cos(a) * ir;
        const sa = Math.sin(a) * ir;
        _proj.set(
          center.x + _tan.x * ca + _bitan.x * sa,
          center.y + _tan.y * ca + _bitan.y * sa,
          center.z + _tan.z * ca + _bitan.z * sa
        ).project(camera);
        if (!Number.isFinite(_proj.x) || !Number.isFinite(_proj.y) || _proj.z < -1 || _proj.z > 1) {
          started = false;
          continue;
        }
        const sx = (_proj.x * 0.5 + 0.5) * width;
        const sy = (-_proj.y * 0.5 + 0.5) * height;
        if (!started) { ctx.moveTo(sx, sy); started = true; }
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
      ctx.restore();
    }

    if (!dashed) {
      _proj.copy(center).project(camera);
      if (Number.isFinite(_proj.x) && Number.isFinite(_proj.y) && _proj.z >= -1 && _proj.z <= 1) {
        const cx2 = (_proj.x * 0.5 + 0.5) * width;
        const cy2 = (-_proj.y * 0.5 + 0.5) * height;
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.beginPath();
        ctx.arc(cx2, cy2, isSpecial ? 4.4 : 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = toolColor;
        ctx.beginPath();
        ctx.arc(cx2, cy2, isSpecial ? 3.2 : 2.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  };

  const rWorld = isSpecial ? Math.max(0.06, Math.min(0.14, painter.radius * 0.3)) : painter.radius;
  drawRing3D(hit.point, hit.normal, rWorld, false, 0.96);

  if (painter.symmetry !== 'none' && !isSpecial && hit.localPoint && hit.mesh) {
    const symLocal = hit.localPoint.clone();
    const symN = (hit.localNormal || new Vec3(0, 1, 0)).clone();
    if (painter.symmetry === 'x') { symLocal.x = -symLocal.x; symN.x = -symN.x; }
    else if (painter.symmetry === 'y') { symLocal.y = -symLocal.y; symN.y = -symN.y; }
    else if (painter.symmetry === 'z') { symLocal.z = -symLocal.z; symN.z = -symN.z; }
    if (symLocal.distanceTo(hit.localPoint) > 1e-3) {
      const symWorld = symLocal.applyMatrix4(hit.mesh.matrixWorld);
      const me = hit.mesh.matrixWorld.elements;
      const symWorldN = new Vec3(
        me[0] * symN.x + me[4] * symN.y + me[8] * symN.z,
        me[1] * symN.x + me[5] * symN.y + me[9] * symN.z,
        me[2] * symN.x + me[6] * symN.y + me[10] * symN.z
      ).normalize();
      drawRing3D(symWorld, symWorldN, rWorld, true, 0.65);
    }
  }
}

export function drawPainterScreenFallbackCursor(painter, ctx, width, height) {
  const pt = painter._pointerScreen;
  if (!ctx || !pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return;
  if (pt.x < 0 || pt.y < 0 || pt.x > width || pt.y > height) return;

  const toolColor = painter.tool === 'eraser' ? '#f8fafc' : painter.color;
  const isSpecial = painter.tool === 'picker' || painter.tool === 'fill';
  const rPx = isSpecial
    ? 10
    : Math.max(8, Math.min(64, painter.radius * Math.min(width, height) * 0.09));

  ctx.save();
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(pt.x, pt.y, rPx, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = toolColor;
  ctx.lineWidth = 1.75;
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  ctx.arc(pt.x, pt.y, rPx, 0, Math.PI * 2);
  ctx.stroke();

  ctx.setLineDash([]);
  ctx.fillStyle = toolColor;
  ctx.beginPath();
  ctx.arc(pt.x, pt.y, 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function renderPainterOverlay(painter, canvas, camera, opts = {}) {
  if (!canvas || canvas.hidden || !camera) return false;
  if (painter._isMobile && painter.isStroking) {
    if (painter._overlayWasDrawn) {
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
      painter._overlayWasDrawn = false;
      painter._overlaySig = '';
    }
    return false;
  }

  const refEl = opts.referenceElement || canvas;
  const cssW = Math.max(1, opts.width || refEl.clientWidth || canvas.clientWidth || canvas.width || 1);
  const cssH = Math.max(1, opts.height || refEl.clientHeight || canvas.clientHeight || canvas.height || 1);
  const maxDpr = opts.maxDpr ?? (painter._isMobile ? 1.5 : 2);
  const dpr = Math.min((typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1, maxDpr);
  const bw = Math.round(cssW * dpr);
  const bh = Math.round(cssH * dpr);

  const hv = painter.hover;
  const ps = painter._pointerScreen;
  const cm = camera.matrixWorld?.elements;
  const camSig = cm ? `${cm[0].toFixed(3)},${cm[5].toFixed(3)},${cm[10].toFixed(3)},${cm[12].toFixed(3)},${cm[13].toFixed(3)},${cm[14].toFixed(3)}` : '';
  const hvSig = hv?.point ? `${hv.point.x.toFixed(4)},${hv.point.y.toFixed(4)},${hv.point.z.toFixed(4)}` : 'n';
  const psSig = ps ? `${ps.x.toFixed(1)},${ps.y.toFixed(1)}` : 'n';
  const sig = `${bw}x${bh}|${camSig}|${hvSig}|${psSig}|${painter.tool}|${painter.brushPreset}|${painter.color}|${painter.radius}|${painter.strength}|${painter.symmetry}`;
  if (sig === painter._overlaySig && canvas.width === bw && canvas.height === bh) {
    return false;
  }
  painter._overlaySig = sig;

  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  if (hv) {
    painter.drawCursor(ctx, camera, cssW, cssH);
    painter._overlayWasDrawn = true;
  } else if (ps) {
    painter.drawScreenFallbackCursor(ctx, cssW, cssH);
    painter._overlayWasDrawn = true;
  } else {
    painter._overlayWasDrawn = false;
  }
  return true;
}

export function attachPainterEvents(painter, opts = {}) {
  painter.detach();
  const domElement = opts.domElement;
  if (!domElement) return painter;
  painter._attached = opts;

  const resolveTarget = () =>
    (typeof opts.pointerDownTarget === 'function' ? opts.pointerDownTarget() : opts.pointerDownTarget) || domElement;
  const resolveCamera = () => (typeof opts.getCamera === 'function' ? opts.getCamera() : opts.camera);
  const resolveControls = () => (typeof opts.getControls === 'function' ? opts.getControls() : opts.controls);
  const resolveScene = () => (typeof opts.getScene === 'function' ? opts.getScene() : opts.scene);
  const resolveControlsEnabled = () =>
    typeof opts.getControlsEnabled === 'function' ? Boolean(opts.getControlsEnabled()) : true;

  const toNdc = (e) => {
    const targetEl = resolveTarget() || domElement;
    const [nx, ny] = clientToLocalPoint(targetEl, e, 1, 1);
    return { x: nx * 2 - 1, y: -ny * 2 + 1 };
  };

  const emitStrokeEnd = (res) => {
    if (res && typeof opts.onStrokeEnd === 'function') opts.onStrokeEnd(res);
  };

  const flushPendingMoves = () => {
    painter._moveRaf = 0;
    if (!painter.enabled || !painter.isStroking || !painter._pendingMoves.length) return;
    const cam = resolveCamera();
    if (!cam) {
      painter._pendingMoves.length = 0;
      return;
    }
    const pts = painter._pendingMoves;
    let lastHit = null;
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      const hit = painter.stepStroke(cam, pt.x, pt.y, { onStrokeStep: opts.onStrokeStep });
      if (hit) lastHit = hit;
    }
    pts.length = 0;
    if (lastHit) painter.hover = lastHit;
  };

  const scheduleStrokeFlush = () => {
    if (painter._moveRaf) return;
    if (typeof requestAnimationFrame === 'function') {
      painter._moveRaf = requestAnimationFrame(flushPendingMoves);
    } else {
      flushPendingMoves();
    }
  };

  const onPointerDown = (e) => {
    const targetEl = resolveTarget();
    if (targetEl && e.target !== targetEl) return;
    if (e.pointerType === 'touch' && e.isPrimary === true) {
      painter._pointers.clear();
    }
    painter._pointers.add(e.pointerId);
    if (!painter.enabled) return;

    const ctrl = resolveControls();
    if (painter._pointers.size > 1) {
      if (painter.isStroking) {
        flushPendingMoves();
        const res = painter.commitStroke();
        emitStrokeEnd(res);
        painter._releasePointerCapture();
        painter._activePointerId = null;
      }
      if (ctrl) ctrl.enabled = true;
      return;
    }

    if (e.pointerType === 'mouse' && e.button !== 0) {
      if (ctrl) ctrl.enabled = true;
      return;
    }

    const targets = typeof opts.getTargets === 'function' ? opts.getTargets() : (opts.targets || []);
    const cam = resolveCamera();
    if (!targets.length || !cam) {
      if (ctrl) ctrl.enabled = true;
      return;
    }

    const { x: ndcX, y: ndcY } = toNdc(e);
    const targetElRect = resolveTarget() || domElement;
    const [sx, sy] = clientToLocalPoint(targetElRect, e);
    painter._pointerScreen = { x: sx, y: sy };

    const hit = painter.pickSurface(cam, ndcX, ndcY, targets);
    if (!hit) {
      if (e.pointerType === 'touch') painter.hover = null;
      if (ctrl) ctrl.enabled = true;
      return;
    }

    e.preventDefault();
    if (ctrl) ctrl.enabled = false;
    painter.hover = hit;
    painter._cancelPendingMove();
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    painter._smoothFilter = { x: ndcX, y: ndcY, t: nowMs };
    opts.onSelect?.(hit.mesh, hit);

    if (typeof opts.beforeBeginStroke === 'function' && opts.beforeBeginStroke(hit.mesh, hit, cam) === false) {
      if (ctrl) ctrl.enabled = resolveControlsEnabled();
      return;
    }

    const scene = resolveScene();
    const started = painter.beginStroke(hit.mesh, hit, cam, {
      scene,
      onColorPick: opts.onColorPick,
      onStrokeStep: opts.onStrokeStep,
    });

    if (started) {
      painter._activePointerId = e.pointerId;
      painter._captureEl = targetEl || domElement;
      try {
        painter._captureEl.setPointerCapture(e.pointerId);
      } catch (_) {}
    } else if (ctrl) {
      ctrl.enabled = resolveControlsEnabled();
    }
  };

  const onPointerMove = (e) => {
    if (!painter.enabled) return;
    const cam = resolveCamera();
    if (!cam) return;
    const targetElRect = resolveTarget() || domElement;

    if (painter.isStroking && e.pointerId === painter._activePointerId) {
      const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
      const list = events && events.length ? events : [e];
      const nowBase = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const evLast = list[list.length - 1];
      const [sx, sy] = clientToLocalPoint(targetElRect, evLast);
      painter._pointerScreen = { x: sx, y: sy };

      if (list.length >= 2) {
        const midEv = list[list.length >> 1];
        const midNdc = toNdc(midEv);
        const midSm = painter._filterStrokePoint(midNdc.x, midNdc.y, nowBase - 4);
        const endNdc = toNdc(evLast);
        const endSm = painter._filterStrokePoint(endNdc.x, endNdc.y, nowBase);
        painter._pendingMoves[0] = midSm;
        painter._pendingMoves[1] = endSm;
        painter._pendingMoves.length = 2;
      } else {
        const endNdc = toNdc(evLast);
        const endSm = painter._filterStrokePoint(endNdc.x, endNdc.y, nowBase);
        painter._pendingMoves[0] = endSm;
        painter._pendingMoves.length = 1;
      }
      scheduleStrokeFlush();
      return;
    }

    const [sx, sy] = clientToLocalPoint(targetElRect, e);
    painter._pointerScreen = { x: sx, y: sy };
    if (!painter.isStroking && e.pointerType !== 'touch') {
      const { x: ndcX, y: ndcY } = toNdc(e);
      const targets = typeof opts.getTargets === 'function' ? opts.getTargets() : (opts.targets || []);
      painter.hover = targets.length ? painter.pickSurface(cam, ndcX, ndcY, targets) : null;
    }
  };

  const finishPointer = (e) => {
    painter._pointers.delete(e.pointerId);
    if (!painter.enabled) return;
    if (e.pointerId === painter._activePointerId) {
      if (painter.isStroking) {
        const endNdc = toNdc(e);
        const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const f = painter._smoothFilter;
        const tail = f
          ? { x: f.x + (endNdc.x - f.x) * 0.72, y: f.y + (endNdc.y - f.y) * 0.72 }
          : painter._filterStrokePoint(endNdc.x, endNdc.y, nowMs);
        if (!painter._pendingMoves.length) {
          painter._pendingMoves.push(tail);
        } else {
          painter._pendingMoves[painter._pendingMoves.length - 1] = tail;
        }
        flushPendingMoves();
      }
      painter._activePointerId = null;
      const res = painter.commitStroke();
      emitStrokeEnd(res);
      const ctrl = resolveControls();
      if (ctrl) ctrl.enabled = resolveControlsEnabled();
      painter._releasePointerCapture(e.pointerId);
      if (e.pointerType === 'touch') painter._pointerScreen = null;
    }
  };

  const onPointerLeave = () => {
    painter._pointerScreen = null;
    if (!painter.isStroking) painter.hover = null;
  };

  const onKeyDown = (e) => {
    if (!painter.enabled) return;
    if (e.key === 'Escape' && !e.defaultPrevented && opts.exitOnEscape !== false) {
      e.preventDefault();
      if (painter.isStroking) {
        painter.cancelStroke();
        painter._releasePointerCapture(painter._activePointerId);
        painter._activePointerId = null;
        const ctrl = resolveControls();
        if (ctrl) ctrl.enabled = resolveControlsEnabled();
        opts.onStrokeCancel?.();
      } else {
        opts.onExit?.();
      }
      return;
    }

    if (opts.handleHotkeys !== false && (e.key === '[' || e.key === ']')) {
      const tag = typeof document !== 'undefined' ? document.activeElement?.tagName : '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      e.preventDefault();
      const nextR = e.key === '[' ? Math.max(0.05, painter.radius * 0.85) : Math.min(2.5, painter.radius * 1.18);
      painter.radius = Number(nextR.toFixed(2));
      opts.onRadiusChange?.(painter.radius);
    }
  };

  const onBlur = () => {
    painter._cancelPendingMove();
    painter._pointers.clear();
    if (painter.isStroking) {
      const res = painter.commitStroke();
      emitStrokeEnd(res);
    }
    if (painter._activePointerId !== null && painter._activePointerId !== undefined) {
      painter._releasePointerCapture(painter._activePointerId);
      painter._activePointerId = null;
    } else {
      painter._releasePointerCapture();
    }
    painter._pointerScreen = null;
    const ctrl = resolveControls();
    if (ctrl && painter.enabled) ctrl.enabled = resolveControlsEnabled();
  };
  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.hidden) onBlur();
  };

  domElement.addEventListener('pointerdown', onPointerDown, { capture: true });
  domElement.addEventListener('pointermove', onPointerMove);
  domElement.addEventListener('pointerup', finishPointer);
  domElement.addEventListener('pointercancel', finishPointer);
  domElement.addEventListener('lostpointercapture', finishPointer);
  domElement.addEventListener('pointerleave', onPointerLeave);
  if (typeof window !== 'undefined') {
    window.addEventListener('pointerup', finishPointer);
    window.addEventListener('pointercancel', finishPointer);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onBlur);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  painter._cleanup = () => {
    painter._cancelPendingMove();
    domElement.removeEventListener('pointerdown', onPointerDown, { capture: true });
    domElement.removeEventListener('pointermove', onPointerMove);
    domElement.removeEventListener('pointerup', finishPointer);
    domElement.removeEventListener('pointercancel', finishPointer);
    domElement.removeEventListener('lostpointercapture', finishPointer);
    domElement.removeEventListener('pointerleave', onPointerLeave);
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerup', finishPointer);
      window.removeEventListener('pointercancel', finishPointer);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onBlur);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  };
  return painter;
}
