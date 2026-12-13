import { AnimationMixer } from '../../src/modules/animation.js';
import {
  isCssLandscape90,
  clientToLocalPoint,
  clientToViewportPoint,
  getLogicalViewportSize,
} from '../../made3d.module.js';
import { dom, setStatus } from '../dom.js';
import { viewport, sceneStore, cameraView, timeline, animState } from '../store.js';
import { registerLazyPanelBinder } from '../ui/lazyPanels.js';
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
  getActiveTimelineVideoNode,
  getActiveTimelineMediaNodes,
  getActiveMediaTrackKind,
  setActiveMediaTrackKind,
  getVideoTimelineLayout,
  drawTimelineCanvas,
  syncAnimationHeader,
  renderAnimationManagerList,
  closeKeyframeContextMenu,
  openKeyframeContextMenu,
  closeTimelineSubpopovers,
  syncTimelineLayering,
} from './timelineCanvas.js';
import {
  cloneVideoSegments,
  getSegmentTimelineEnd,
  getVideoMediaTotalEnd,
  evaluateVideoSegmentAt,
  trimVideoSegmentStart,
  trimVideoSegmentEnd,
  moveVideoSegment,
  splitVideoSegmentAt,
  deleteVideoSegment,
  rippleCloseVideoGaps,
} from '../media/videoSegments.js';
import { syncAllVideoMediaFrames, requestVideoFilmstripThumbnails } from '../media/videoRuntime.js';
import {
  syncAllAudioMediaPlayback,
  updateAudioMediaNode,
} from '../media/audioRuntime.js';
import { openMediaEditorForNode } from '../ioActions.js';
import { syncSelectedUI } from '../ui/objectInspector.js';

function getEditMediaTarget() {
  const { videoNode, audioNode, activeKind } = getActiveTimelineMediaNodes();
  if (activeKind === 'audio' && audioNode?.userData?.audioMedia) {
    return { kind: 'audio', node: audioNode, meta: audioNode.userData.audioMedia };
  }
  if (videoNode?.userData?.videoMedia) {
    return { kind: 'video', node: videoNode, meta: videoNode.userData.videoMedia };
  }
  if (audioNode?.userData?.audioMedia) {
    return { kind: 'audio', node: audioNode, meta: audioNode.userData.audioMedia };
  }
  return null;
}

function getMaxTimelineMediaEnd() {
  const { videoNode, audioNode } = getActiveTimelineMediaNodes();
  return Math.max(
    getVideoMediaTotalEnd(videoNode?.userData?.videoMedia),
    getVideoMediaTotalEnd(audioNode?.userData?.audioMedia)
  );
}

function syncMediaTimelineDurationAfterEdit(node, prevEnd) {
  const nextEnd = Math.max(0.2, getMaxTimelineMediaEnd());
  timeline.defaultDuration = nextEnd;
  const clip = timeline.currentClip;
  if (clip && getClipOwner(clip) === node) {
    const kfs = clip.getKeyframeTimes?.() || [];
    const maxKf = kfs.length ? kfs[kfs.length - 1] : 0;
    if (Math.abs((clip.duration || 0) - prevEnd) < 0.15 || (clip.duration || 0) < nextEnd) {
      clip.duration = Math.max(nextEnd, maxKf);
    }
  }
}

function applyMediaSegmentsState(kind, node, segments, selectedId = null, nextDuration = null) {
  const meta = kind === 'audio' ? node?.userData?.audioMedia : node?.userData?.videoMedia;
  if (!meta) return;
  meta.segments = cloneVideoSegments(segments);
  if (selectedId && meta.segments.some((s) => s.id === selectedId)) {
    meta.selectedSegmentId = selectedId;
  } else if (!meta.segments.some((s) => s.id === meta.selectedSegmentId)) {
    meta.selectedSegmentId = meta.segments[0]?.id || null;
  }
  const end = nextDuration ?? Math.max(0.2, getMaxTimelineMediaEnd());
  timeline.defaultDuration = end;
  if (kind === 'audio') {
    syncAllAudioMediaPlayback(sceneStore.userObjects, timeline.currentTime, timeline.playing, timeline.speed || 1);
  } else {
    syncAllVideoMediaFrames(node, timeline.currentTime, false);
  }
  syncAnimationHeader();
  drawTimelineCanvas();
}

function hitTestMediaSegmentsInRow(kind, node, meta, x, y, top, rowH, handleTol) {
  if (!node || !meta || y < top || y > top + rowH) return null;
  const segs = Array.isArray(meta.segments) ? meta.segments : [];
  for (const seg of segs) {
    const x0 = timeToX(seg.timelineStart);
    const x1 = timeToX(getSegmentTimelineEnd(seg));
    if (x < x0 - handleTol || x > x1 + handleTol) continue;
    if (Math.abs(x - x0) <= handleTol && (x1 - x0 > handleTol * 1.4 || x <= (x0 + x1) * 0.5)) {
      return { kind, node, meta, seg, part: 'trimStart' };
    }
    if (Math.abs(x - x1) <= handleTol) {
      return { kind, node, meta, seg, part: 'trimEnd' };
    }
    if (x >= x0 && x <= x1) {
      return { kind, node, meta, seg, part: 'move' };
    }
  }
  return null;
}

function hitTestMediaSegment(x, y, handleTol = 11) {
  const layout = getVideoTimelineLayout();
  if (layout.hasVideoRow && layout.videoNode?.userData?.videoMedia) {
    const hitV = hitTestMediaSegmentsInRow(
      'video',
      layout.videoNode,
      layout.videoNode.userData.videoMedia,
      x,
      y,
      layout.videoTop,
      layout.videoRowH,
      handleTol
    );
    if (hitV) return hitV;
  }
  if (layout.hasAudioRow && layout.audioNode?.userData?.audioMedia) {
    const hitA = hitTestMediaSegmentsInRow(
      'audio',
      layout.audioNode,
      layout.audioNode.userData.audioMedia,
      x,
      y,
      layout.audioTop,
      layout.audioRowH,
      handleTol
    );
    if (hitA) return hitA;
  }
  return null;
}

let _bound = false;
let _domBound = false;
let _ro = null;

function bindAnimationModeDom() {
  if (_domBound || !dom.animTimeline) return;
  _domBound = true;

  dom.btnAnimMenu?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!dom.animManagerPopover) return;
    const willOpen = dom.animManagerPopover.hidden;
    closeTimelineSubpopovers(willOpen ? 'anim-manager-popover' : null);
    dom.animManagerPopover.hidden = !willOpen;
    dom.btnAnimMenu.classList.toggle('is-active', willOpen);
    dom.btnAnimMenu.setAttribute('aria-expanded', String(willOpen));
    syncTimelineLayering();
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
    syncTimelineLayering();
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
    syncTimelineLayering();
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

  dom.btnMediaTrackSwitch?.addEventListener('click', () => {
    const { videoNode, audioNode } = getActiveTimelineMediaNodes();
    if (!videoNode || !audioNode) return;
    setActiveMediaTrackKind(getActiveMediaTrackKind() === 'audio' ? 'video' : 'audio');
    syncAnimationHeader();
    drawTimelineCanvas();
  });

  dom.btnVideoMute?.addEventListener('click', () => {
    const { audioNode } = getActiveTimelineMediaNodes();
    const am = audioNode?.userData?.audioMedia;
    if (!audioNode || !am) return;
    const before = Boolean(am.muted);
    const after = !before;
    const setMute = (val) => {
      updateAudioMediaNode(audioNode, { muted: val });
      syncAnimationHeader();
      drawTimelineCanvas();
      if (sceneStore.selected === audioNode) syncSelectedUI();
    };
    setMute(after);
    history.push({
      type: 'audioMute',
      label: after ? 'Silenciar audio' : 'Activar audio',
      undo: () => setMute(before),
      redo: () => setMute(after),
    });
  });

  dom.btnVideoSplit?.addEventListener('click', () => {
    const target = getEditMediaTarget();
    if (!target) return;
    const { kind, node, meta } = target;
    if (timeline.playing) setTimelinePlaying(false);
    const beforeSegs = cloneVideoSegments(meta.segments);
    const beforeSel = meta.selectedSegmentId;
    const res = splitVideoSegmentAt(meta.segments, timeline.currentTime, meta.selectedSegmentId);
    if (!res) {
      setStatus(
        kind === 'audio'
          ? 'Coloca la línea azul dentro de un tramo de audio para dividirlo.'
          : 'Coloca la línea azul dentro de un tramo de video para dividirlo.',
        true
      );
      return;
    }
    meta.segments = res.segments;
    meta.selectedSegmentId = res.rightId;
    if (kind === 'video') syncAllVideoMediaFrames(node, timeline.currentTime, false);
    else syncAllAudioMediaPlayback(sceneStore.userObjects, timeline.currentTime, timeline.playing, timeline.speed || 1);
    syncAnimationHeader();
    drawTimelineCanvas();
    const afterSegs = cloneVideoSegments(meta.segments);
    const afterSel = meta.selectedSegmentId;
    history.push({
      type: 'mediaSegments',
      label: kind === 'audio' ? 'Dividir audio' : 'Dividir video',
      undo: () => applyMediaSegmentsState(kind, node, beforeSegs, beforeSel),
      redo: () => applyMediaSegmentsState(kind, node, afterSegs, afterSel),
    });
    setStatus(`${kind === 'audio' ? 'Audio' : 'Video'} dividido en ${timeline.currentTime.toFixed(2)}s.`);
  });

  dom.btnVideoCut?.addEventListener('click', () => {
    const target = getEditMediaTarget();
    if (!target) return;
    const { kind, node, meta } = target;
    if ((meta.segments?.length || 0) <= 1) return;
    if (timeline.playing) setTimelinePlaying(false);
    const atHead = evaluateVideoSegmentAt(meta, timeline.currentTime).segment;
    const targetId = atHead?.id || meta.selectedSegmentId;
    if (!targetId) return;
    const prevEnd = getMaxTimelineMediaEnd();
    const beforeSegs = cloneVideoSegments(meta.segments);
    const beforeSel = meta.selectedSegmentId;
    const nextSegs = deleteVideoSegment(meta.segments, targetId, { ripple: false });
    if (!nextSegs) return;
    meta.segments = nextSegs;
    meta.selectedSegmentId = nextSegs[0]?.id || null;
    syncMediaTimelineDurationAfterEdit(node, prevEnd);
    if (kind === 'video') syncAllVideoMediaFrames(node, timeline.currentTime, false);
    else syncAllAudioMediaPlayback(sceneStore.userObjects, timeline.currentTime, timeline.playing, timeline.speed || 1);
    syncAnimationHeader();
    drawTimelineCanvas();
    const afterSegs = cloneVideoSegments(meta.segments);
    const afterSel = meta.selectedSegmentId;
    history.push({
      type: 'mediaSegments',
      label: kind === 'audio' ? 'Cortar tramo de audio' : 'Cortar tramo de video',
      undo: () => applyMediaSegmentsState(kind, node, beforeSegs, beforeSel, prevEnd),
      redo: () => applyMediaSegmentsState(kind, node, afterSegs, afterSel),
    });
    setStatus(kind === 'audio' ? 'Tramo de audio recortado.' : 'Tramo de video recortado.');
  });

  dom.btnVideoCloseGaps?.addEventListener('click', () => {
    const target = getEditMediaTarget();
    if (!target) return;
    const { kind, node, meta } = target;
    if (timeline.playing) setTimelinePlaying(false);
    const prevEnd = getMaxTimelineMediaEnd();
    const beforeSegs = cloneVideoSegments(meta.segments);
    const beforeSel = meta.selectedSegmentId;
    meta.segments = rippleCloseVideoGaps(meta.segments);
    syncMediaTimelineDurationAfterEdit(node, prevEnd);
    if (kind === 'video') syncAllVideoMediaFrames(node, timeline.currentTime, false);
    else syncAllAudioMediaPlayback(sceneStore.userObjects, timeline.currentTime, timeline.playing, timeline.speed || 1);
    syncAnimationHeader();
    drawTimelineCanvas();
    const afterSegs = cloneVideoSegments(meta.segments);
    history.push({
      type: 'mediaSegments',
      label: kind === 'audio' ? 'Juntar tramos de audio' : 'Juntar tramos de video',
      undo: () => applyMediaSegmentsState(kind, node, beforeSegs, beforeSel, prevEnd),
      redo: () => applyMediaSegmentsState(kind, node, afterSegs, beforeSel),
    });
    setStatus('Huecos entre tramos cerrados.');
  });

  dom.btnVideoChroma?.addEventListener('click', () => {
    const videoNode = getActiveTimelineVideoNode();
    if (!videoNode) return;
    void openMediaEditorForNode(videoNode);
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

      const mediaHit = hitTestMediaSegment(x, y, isTouch ? 18 : 10);
      if (mediaHit) {
        const { kind, node, meta, seg, part } = mediaHit;
        setActiveMediaTrackKind(kind);
        meta.selectedSegmentId = seg.id;
        syncAnimationHeader();
        drawTimelineCanvas();
        tlDrag = {
          mode: part === 'trimStart' ? 'mediaTrimStart' : part === 'trimEnd' ? 'mediaTrimEnd' : 'mediaMove',
          mediaKind: kind,
          pointerId: e.pointerId,
          pointerType: e.pointerType,
          mediaNode: node,
          segId: seg.id,
          startX: x,
          startY: y,
          origSegStart: seg.timelineStart,
          origSegEnd: getSegmentTimelineEnd(seg),
          prevTotalEnd: getMaxTimelineMediaEnd(),
          beforeSegments: cloneVideoSegments(meta.segments),
          moved: false,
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
        const mediaHit = !overDur ? hitTestMediaSegment(x, y, 10) : null;
        const clip = getEffectiveClipContext().clip;
        const overKf = !overDur && !mediaHit && Boolean(hitTestTimelineKeyframe(clip, x, y, 14));
        const nextZone = overDur
          ? 'duration'
          : mediaHit
          ? `${mediaHit.kind}-${mediaHit.part}`
          : overKf
          ? 'keyframe'
          : null;
        if (nextZone !== getTimelineCanvasMetrics().hoverZone) {
          setTimelineHoverZone(nextZone);
          dom.animTlCanvas.style.cursor =
            overDur || mediaHit?.part === 'trimStart' || mediaHit?.part === 'trimEnd'
              ? 'ew-resize'
              : mediaHit?.part === 'move' || overKf
              ? 'pointer'
              : 'grab';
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
      } else if (
        tlDrag.mode === 'mediaTrimStart' ||
        tlDrag.mode === 'mediaTrimEnd' ||
        tlDrag.mode === 'mediaMove'
      ) {
        if (!tlDrag.moved) return;
        const kind = tlDrag.mediaKind;
        const meta = kind === 'audio' ? tlDrag.mediaNode?.userData?.audioMedia : tlDrag.mediaNode?.userData?.videoMedia;
        if (!meta) return;
        const dtSec = dx / animState.pxPerSec;
        const baseSegs = tlDrag.beforeSegments;
        if (tlDrag.mode === 'mediaTrimStart') {
          const nextStart = timeline.snap ? snapTimelineTime(tlDrag.origSegStart + dtSec) : tlDrag.origSegStart + dtSec;
          meta.segments = trimVideoSegmentStart(baseSegs, tlDrag.segId, nextStart);
        } else if (tlDrag.mode === 'mediaTrimEnd') {
          const nextEnd = timeline.snap ? snapTimelineTime(tlDrag.origSegEnd + dtSec) : tlDrag.origSegEnd + dtSec;
          meta.segments = trimVideoSegmentEnd(baseSegs, tlDrag.segId, nextEnd, meta.duration || Infinity);
        } else {
          const nextStart = timeline.snap ? snapTimelineTime(tlDrag.origSegStart + dtSec) : tlDrag.origSegStart + dtSec;
          meta.segments = moveVideoSegment(baseSegs, tlDrag.segId, nextStart);
        }
        syncMediaTimelineDurationAfterEdit(tlDrag.mediaNode, tlDrag.prevTotalEnd);
        if (kind === 'video') {
          syncAllVideoMediaFrames(tlDrag.mediaNode, timeline.currentTime, false);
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
      } else if (
        finished.mode === 'mediaTrimStart' ||
        finished.mode === 'mediaTrimEnd' ||
        finished.mode === 'mediaMove'
      ) {
        const kind = finished.mediaKind;
        const meta = kind === 'audio' ? finished.mediaNode?.userData?.audioMedia : finished.mediaNode?.userData?.videoMedia;
        if (meta && finished.moved) {
          const afterSegs = cloneVideoSegments(meta.segments);
          const selId = meta.selectedSegmentId;
          const nextEnd = getMaxTimelineMediaEnd();
          const label =
            kind === 'audio'
              ? (finished.mode === 'mediaMove' ? 'Mover tramo de audio' : 'Recortar audio')
              : (finished.mode === 'mediaMove' ? 'Mover tramo de video' : 'Recortar video');
          history.push({
            type: 'mediaSegments',
            label,
            undo: () => applyMediaSegmentsState(kind, finished.mediaNode, finished.beforeSegments, selId, finished.prevTotalEnd),
            redo: () => applyMediaSegmentsState(kind, finished.mediaNode, afterSegs, selId, nextEnd),
          });
          if (kind === 'video') {
            const vidEnd = Math.max(0.2, getVideoMediaTotalEnd(meta));
            const sampleCount = Math.min(18, Math.max(4, Math.ceil(vidEnd * 1.5)));
            const times = Array.from({ length: sampleCount }, (_, i) => (i / sampleCount) * (meta.duration || vidEnd));
            requestVideoFilmstripThumbnails(finished.mediaNode, times, () => drawTimelineCanvas());
          }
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

export function bindAnimationUI() {
  if (_bound) return;
  _bound = true;
  if (viewport.scene && !sceneStore.mixer) {
    sceneStore.mixer = new AnimationMixer(viewport.scene);
  }
  registerLazyPanelBinder('animation', bindAnimationModeDom);
  bindAnimationModeDom();
}
