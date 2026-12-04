import { AnimationMixer } from '../../src/modules/animation.js';
import {
  isCssLandscape90,
  clientToLocalPoint,
  clientToViewportPoint,
  getLogicalViewportSize,
} from '../../made3d.module.js';
import { dom, setStatus } from '../dom.js';
import { viewport, sceneStore, cameraView, timeline, animState } from '../store.js';
import { history } from '../history.js';
import {
  MIN_PX_PER_SEC,
  MAX_PX_PER_SEC,
  LONG_PRESS_MS,
  LONG_PRESS_MOVE_PX,
  RULER_H,
  getEffectiveClipContext,
  getTimelineGridSteps,
} from './constants.js';
import {
  snapTimelineTime,
  getClipOwner,
  createClipForObject,
  evaluateActiveAnimationsAt,
  setTimelineTime,
  getActiveClipDuration,
  jumpToZeroTime,
  jumpPrevKeyframe,
  jumpNextKeyframe,
  setTimelinePlaying,
  toggleTimelinePlayback,
} from './playback.js';
import {
  applyInterpolation,
  toggleKeyframeAtCurrentTime,
} from './keyframes.js';
import {
  getTimelineCanvasMetrics,
  setTimelineHoverZone,
  timeToX,
  hitTestTimelineKeyframe,
  drawTimelineCanvas,
  syncAnimationHeader,
  renderAnimationManagerList,
  closeKeyframeContextMenu,
  openKeyframeContextMenu,
  closeTimelineSubpopovers,
} from './timelineCanvas.js';

let _bound = false;
let _ro = null;

export function bindAnimationUI() {
  if (_bound) return;
  _bound = true;

  dom.btnAnimMenu?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!dom.animManagerPopover) return;
    const willOpen = dom.animManagerPopover.hidden;
    closeTimelineSubpopovers(willOpen ? 'anim-manager-popover' : null);
    dom.animManagerPopover.hidden = !willOpen;
    dom.btnAnimMenu.classList.toggle('is-active', willOpen);
    dom.btnAnimMenu.setAttribute('aria-expanded', String(willOpen));
    if (willOpen) renderAnimationManagerList();
  });

  dom.btnAnimMgrClose?.addEventListener('click', () => closeTimelineSubpopovers());

  dom.btnAnimCreate?.addEventListener('click', () => {
    const rawTarget = sceneStore.selected || cameraView.activeSceneCam || sceneStore.userObjects[0];
    const owner = rawTarget ? timeline.resolveClipOwner(rawTarget) : null;
    if (!owner) {
      setStatus('Agrega o selecciona un objeto primero.', true);
      return;
    }
    const clip = createClipForObject(owner, '', { duration: 3.0, select: true });
    setStatus(`Animación "${clip.name}" creada para ${owner.name || 'objeto'}.`);
  });

  dom.btnTlKeyframe?.addEventListener('click', toggleKeyframeAtCurrentTime);
  dom.btnTlZoomIn?.addEventListener('click', () => {
    animState.pxPerSec = Math.min(MAX_PX_PER_SEC, Math.round(animState.pxPerSec * 1.35));
    drawTimelineCanvas();
  });
  dom.btnTlZoomOut?.addEventListener('click', () => {
    animState.pxPerSec = Math.max(MIN_PX_PER_SEC, Math.round(animState.pxPerSec / 1.35));
    drawTimelineCanvas();
  });
  dom.btnTlZero?.addEventListener('click', jumpToZeroTime);
  dom.btnTlPrevKf?.addEventListener('click', jumpPrevKeyframe);
  dom.btnTlPlay?.addEventListener('click', toggleTimelinePlayback);
  dom.btnTlNextKf?.addEventListener('click', jumpNextKeyframe);

  dom.btnTlCurve?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!dom.animCurvePopover) return;
    const willOpen = dom.animCurvePopover.hidden;
    closeTimelineSubpopovers(willOpen ? 'anim-curve-popover' : null);
    dom.animCurvePopover.hidden = !willOpen;
    dom.btnTlCurve.classList.toggle('is-active', willOpen);
  });

  document.querySelectorAll('#anim-curve-popover [data-anim-interp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyInterpolation(btn.dataset.animInterp);
      closeTimelineSubpopovers();
    });
  });

  dom.btnTlMore?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!dom.animSettingsPopover) return;
    const willOpen = dom.animSettingsPopover.hidden;
    closeTimelineSubpopovers(willOpen ? 'anim-settings-popover' : null);
    dom.animSettingsPopover.hidden = !willOpen;
    dom.btnTlMore.classList.toggle('is-active', willOpen);
  });

  dom.animSetSpeed?.addEventListener('input', (e) => {
    timeline.speed = Math.max(0.1, Math.min(3, Number(e.target.value) || 1));
    if (dom.animSetSpeedVal) dom.animSetSpeedVal.textContent = `${timeline.speed.toFixed(2)}×`;
  });

  dom.animSetDuration?.addEventListener('change', (e) => {
    const nextDur = Math.max(0.2, Number(e.target.value) || 3);
    const clip = timeline.currentClip;
    if (!clip) {
      timeline.defaultDuration = nextDur;
      if (timeline.currentTime > nextDur) timeline.currentTime = nextDur;
      syncAnimationHeader();
      drawTimelineCanvas();
      return;
    }
    const before = clip.captureSnapshot();
    clip.duration = nextDur;
    if (timeline.currentTime > nextDur) timeline.currentTime = nextDur;
    const after = clip.captureSnapshot();
    history.push({ type: 'animClip', clip, owner: getClipOwner(clip), before, after, label: 'Duración' });
    syncAnimationHeader();
    drawTimelineCanvas();
  });

  dom.animSetLoop?.addEventListener('change', (e) => {
    timeline.loopMode = e.target.value || 'repeat';
  });
  dom.animSetAutokey?.addEventListener('change', (e) => {
    timeline.autoKeyframe = e.target.checked;
  });
  dom.animSetSnap?.addEventListener('change', (e) => {
    timeline.snap = e.target.checked;
  });

  document.addEventListener('pointerdown', (e) => {
    if (viewport.appMode !== 'animacion') return;
    if (!e.target.closest('#anim-kf-menu')) {
      closeKeyframeContextMenu();
    }
    const inside =
      e.target.closest('#m3d-portal-layer') ||
      e.target.closest('#anim-kf-menu') ||
      e.target.closest('#anim-manager-popover') ||
      e.target.closest('#btn-anim-menu') ||
      e.target.closest('#anim-curve-popover') ||
      e.target.closest('#btn-tl-curve') ||
      e.target.closest('#anim-settings-popover') ||
      e.target.closest('#btn-tl-more');
    if (!inside) closeTimelineSubpopovers();
  });

  dom.animKfMenu?.addEventListener('contextmenu', (e) => e.preventDefault());

  if (dom.animTlResize && dom.animTimeline) {
    let resizeDrag = null;
    dom.animTlResize.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      dom.animTlResize.setPointerCapture(e.pointerId);
      const pt = clientToViewportPoint(e);
      const isMob90 = isCssLandscape90();
      const startH = isMob90 ? (animState.mobileTimelineHeight ?? 90) : animState.timelineHeight;
      resizeDrag = { pointerId: e.pointerId, startY: pt.y, startH, isMob90 };
    });
    dom.animTlResize.addEventListener('pointermove', (e) => {
      if (!resizeDrag || e.pointerId !== resizeDrag.pointerId) return;
      const pt = clientToViewportPoint(e);
      const dy = resizeDrag.startY - pt.y;
      const { height: vpH } = getLogicalViewportSize();
      const minH = resizeDrag.isMob90 ? 74 : 110;
      const maxH = resizeDrag.isMob90
        ? Math.max(96, Math.min(220, vpH - 140))
        : Math.max(160, Math.min(420, vpH - 190));
      const nextH = Math.round(Math.max(minH, Math.min(maxH, resizeDrag.startH + dy)));
      if (resizeDrag.isMob90) animState.mobileTimelineHeight = nextH;
      else animState.timelineHeight = nextH;
      dom.animTimeline.style.setProperty('--anim-tl-height', `${nextH}px`);
      drawTimelineCanvas();
    });
    const endResize = (e) => {
      if (resizeDrag && e.pointerId === resizeDrag.pointerId) {
        resizeDrag = null;
      }
    };
    dom.animTlResize.addEventListener('pointerup', endResize);
    dom.animTlResize.addEventListener('pointercancel', endResize);
  }

  if (dom.animTlCanvas) {
    let tlDrag = null;
    let holdTimer = 0;
    let lastHoldOpenedAt = 0;
    const activePointers = new Map();
    let pinchState = null;

    const clearHoldTimer = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = 0;
      }
    };

    dom.animTlCanvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      clearHoldTimer();
      if (tlDrag?.holdTriggered || performance.now() - lastHoldOpenedAt < 650) {
        return;
      }
      const [x, y] = clientToLocalPoint(dom.animTlCanvas, e);
      const isTouchCtx = Boolean(e.pointerType && e.pointerType !== 'mouse') || Boolean(e.sourceCapabilities?.firesTouchEvents);
      const clip = getEffectiveClipContext().clip;
      const hit = hitTestTimelineKeyframe(clip, x, y, isTouchCtx ? 22 : 16);
      openKeyframeContextMenu({ x, y, hit, clip });
    });

    dom.animTlCanvas.addEventListener('pointerdown', (e) => {
      if (e.button === 2) return;
      e.preventDefault();
      closeTimelineSubpopovers();
      clearHoldTimer();

      const [x, y] = clientToLocalPoint(dom.animTlCanvas, e);
      activePointers.set(e.pointerId, { x, y });

      try {
        dom.animTlCanvas.setPointerCapture(e.pointerId);
      } catch {}

      if (activePointers.size >= 2) {
        const pts = Array.from(activePointers.values());
        const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        pinchState = { startDist: dist, startPxPerSec: animState.pxPerSec };
        tlDrag = null;
        return;
      }

      const isTouch = e.pointerType && e.pointerType !== 'mouse';
      const durHitTol = isTouch ? 24 : 14;
      const kfHitTol = isTouch ? 22 : 13;
      const dur = getActiveClipDuration();
      const xDur = timeToX(dur);
      const clipCtx = getEffectiveClipContext();
      const clip = clipCtx.clip;
      const { width: tlWidth } = getTimelineCanvasMetrics();

      if (timeline.playing) setTimelinePlaying(false);

      if (xDur > tlWidth + 24 && x >= tlWidth - 62 && y <= RULER_H + 6) {
        setTimelineTime(dur);
        return;
      }

      const inDurBadge = y <= RULER_H + 4 && Math.abs(x - xDur) <= Math.max(durHitTol, 28);
      if (Math.abs(x - xDur) <= durHitTol || inDurBadge) {
        tlDrag = {
          mode: 'duration',
          pointerId: e.pointerId,
          startX: x,
          startY: y,
          startDur: dur,
          before: clip ? clip.captureSnapshot() : null,
          holdTriggered: false,
        };
        return;
      }

      const hit = hitTestTimelineKeyframe(clip, x, y, kfHitTol);
      if (hit && clip) {
        tlDrag = {
          mode: 'keyframe',
          pointerId: e.pointerId,
          pointerType: e.pointerType,
          startX: x,
          startY: y,
          origTime: hit.time,
          curTime: hit.time,
          properties: hit.filter ? [hit.filter] : null,
          target: clipCtx.filterTarget,
          owner: clipCtx.owner,
          clip,
          hit,
          moved: false,
          holdTriggered: false,
          before: clip.captureSnapshot(),
        };
        holdTimer = setTimeout(() => {
          if (!tlDrag || tlDrag.pointerId !== e.pointerId || tlDrag.moved) return;
          tlDrag.holdTriggered = true;
          lastHoldOpenedAt = performance.now();
          openKeyframeContextMenu({ x, y, hit: tlDrag.hit, clip: tlDrag.clip });
        }, LONG_PRESS_MS);
        return;
      }

      tlDrag = {
        mode: 'scrub',
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        startX: x,
        startY: y,
        startTime: timeline.currentTime,
        moved: false,
        holdTriggered: false,
      };
      holdTimer = setTimeout(() => {
        if (!tlDrag || tlDrag.pointerId !== e.pointerId || tlDrag.moved) return;
        tlDrag.holdTriggered = true;
        lastHoldOpenedAt = performance.now();
        openKeyframeContextMenu({ x, y, hit: null, clip });
      }, LONG_PRESS_MS);
    });

    dom.animTlCanvas.addEventListener('pointermove', (e) => {
      const [x, y] = clientToLocalPoint(dom.animTlCanvas, e);

      if (activePointers.has(e.pointerId)) {
        activePointers.set(e.pointerId, { x, y });
      }
      if (pinchState && activePointers.size >= 2) {
        const pts = Array.from(activePointers.values());
        const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const nextPx = pinchState.startPxPerSec * (dist / pinchState.startDist);
        animState.pxPerSec = Math.max(MIN_PX_PER_SEC, Math.min(MAX_PX_PER_SEC, nextPx));
        drawTimelineCanvas();
        return;
      }

      if (!tlDrag) {
        const dur = getActiveClipDuration();
        const xDur = timeToX(dur);
        const overDurBadge = y <= RULER_H + 4 && Math.abs(x - xDur) <= 24;
        const overDur = Math.abs(x - xDur) <= 14 || overDurBadge;
        const clip = getEffectiveClipContext().clip;
        const overKf = !overDur && Boolean(hitTestTimelineKeyframe(clip, x, y, 14));
        const nextZone = overDur ? 'duration' : overKf ? 'keyframe' : null;
        if (nextZone !== getTimelineCanvasMetrics().hoverZone) {
          setTimelineHoverZone(nextZone);
          dom.animTlCanvas.style.cursor = overDur ? 'ew-resize' : overKf ? 'pointer' : 'grab';
          drawTimelineCanvas();
        }
        return;
      }

      if (e.pointerId !== tlDrag.pointerId || tlDrag.holdTriggered) return;
      const dx = x - tlDrag.startX;
      const dy = y - tlDrag.startY;
      const moveTol = (tlDrag.pointerType || e.pointerType) === 'mouse' ? LONG_PRESS_MOVE_PX : 14;
      if (Math.hypot(dx, dy) > moveTol) {
        tlDrag.moved = true;
        clearHoldTimer();
      }

      if (tlDrag.mode === 'duration') {
        const rawDur = tlDrag.startDur + dx / animState.pxPerSec;
        let snapped;
        if (timeline.snap) {
          const { subStep } = getTimelineGridSteps(animState.pxPerSec);
          snapped = Math.max(0.2, Math.round(Math.round(rawDur / subStep) * subStep * 1000) / 1000);
        } else {
          snapped = Math.max(0.2, Math.round(rawDur * 100) / 100);
        }
        if (timeline.currentClip) {
          timeline.currentClip.duration = snapped;
        } else {
          timeline.defaultDuration = snapped;
        }
        syncAnimationHeader();
        drawTimelineCanvas();
      } else if (tlDrag.mode === 'keyframe' && tlDrag.clip) {
        if (!tlDrag.moved) return;
        const rawT = tlDrag.origTime + dx / animState.pxPerSec;
        const nextT = Math.min(Math.max(0, getActiveClipDuration()), snapTimelineTime(rawT));
        if (Math.abs(nextT - tlDrag.curTime) > 1e-4) {
          tlDrag.clip.previewMoveKeyframe(tlDrag.before, tlDrag.origTime, nextT, {
            properties: tlDrag.properties,
            target: tlDrag.target,
            owner: tlDrag.owner,
            eps: timeline.keyframeHitEps,
          });
          tlDrag.curTime = nextT;
          evaluateActiveAnimationsAt(timeline.currentTime);
          syncAnimationHeader();
          drawTimelineCanvas();
        }
      } else if (tlDrag.mode === 'scrub') {
        if (!tlDrag.moved) return;
        const rawT = tlDrag.startTime - dx / animState.pxPerSec;
        setTimelineTime(Math.max(0, rawT));
      }
    });

    const endTlDrag = (e) => {
      activePointers.delete(e.pointerId);
      if (activePointers.size < 2) pinchState = null;

      if (!tlDrag || e.pointerId !== tlDrag.pointerId) return;
      clearHoldTimer();
      const finished = tlDrag;
      tlDrag = null;

      if (finished.holdTriggered) return;

      if (finished.mode === 'duration') {
        const finalDur = getActiveClipDuration();
        if (timeline.currentTime > finalDur) {
          timeline.currentTime = finalDur;
          evaluateActiveAnimationsAt(timeline.currentTime);
        }
        if (timeline.currentClip && finished.before && Math.abs(finalDur - finished.startDur) > 1e-3) {
          history.push({
            type: 'animClip',
            clip: timeline.currentClip,
            owner: getClipOwner(timeline.currentClip),
            before: finished.before,
            after: timeline.currentClip.captureSnapshot(),
            label: 'Duración animación',
          });
        }
        syncAnimationHeader();
        drawTimelineCanvas();
      } else if (finished.mode === 'keyframe' && finished.clip && finished.before) {
        if (!finished.moved) {
          setTimelineTime(finished.origTime);
        } else if (Math.abs(finished.curTime - finished.origTime) > 1e-3) {
          finished.clip.commitMoveKeyframe(
            finished.before,
            finished.origTime,
            finished.curTime,
            {
              properties: finished.properties,
              target: finished.target,
              owner: finished.owner,
              eps: timeline.keyframeHitEps,
              mergeEps: 0.025,
            }
          );
          evaluateActiveAnimationsAt(timeline.currentTime);
          syncAnimationHeader();
          drawTimelineCanvas();
          history.push({
            type: 'animClip',
            clip: finished.clip,
            owner: getClipOwner(finished.clip),
            before: finished.before,
            after: finished.clip.captureSnapshot(),
            label: 'Mover keyframe',
          });
        } else {
          finished.clip.restoreSnapshot(finished.before);
          evaluateActiveAnimationsAt(timeline.currentTime);
          drawTimelineCanvas();
        }
      }
      renderAnimationManagerList();
    };

    dom.animTlCanvas.addEventListener('pointerup', endTlDrag);
    dom.animTlCanvas.addEventListener('pointercancel', endTlDrag);

    dom.animTlCanvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        closeKeyframeContextMenu();
        if (e.ctrlKey || e.metaKey) {
          const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
          animState.pxPerSec = Math.max(MIN_PX_PER_SEC, Math.min(MAX_PX_PER_SEC, animState.pxPerSec * factor));
          drawTimelineCanvas();
        } else {
          const deltaSec = (e.deltaX || e.deltaY) / animState.pxPerSec;
          setTimelineTime(timeline.currentTime + deltaSec);
        }
      },
      { passive: false }
    );
  }

  if (dom.animTlTrackWrap && typeof ResizeObserver !== 'undefined') {
    let roRaf = 0;
    _ro = new ResizeObserver(() => {
      if (viewport.appMode !== 'animacion' || roRaf) return;
      roRaf = requestAnimationFrame(() => {
        roRaf = 0;
        if (viewport.appMode === 'animacion') drawTimelineCanvas();
      });
    });
    _ro.observe(dom.animTlTrackWrap);
  }

  if (viewport.scene && !sceneStore.mixer) {
    sceneStore.mixer = new AnimationMixer(viewport.scene);
  }
}
