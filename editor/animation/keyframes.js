import { setStatus } from '../dom.js';
import { viewport, sceneStore, cameraView, timeline } from '../store.js';
import { history } from '../history.js';
import {
  UNIFIED_TRANSFORM_PROPS,
  INTERP_LABELS,
  PROP_LABELS,
  _animHooks,
  _uiHooks,
  animUiState,
  getEffectiveClipContext,
} from './constants.js';
import {
  getActiveToolKeyframeProperties,
  getClipOwner,
  syncSceneClipListToStore,
  evaluateActiveAnimationsAt,
} from './playback.js';
import { findIkConfigForBone } from '../../src/modules/rigging.js';

function getIkKeyframeTargets(target) {
  if (!target || !target.isBone) return [target].filter(Boolean);
  const cfg = findIkConfigForBone(target, viewport.scene);
  if (!cfg || !cfg.chain || (cfg.role !== 'effector' && cfg.role !== 'pole')) {
    return [target];
  }
  const out = [target];
  for (const b of [cfg.chain.upper, cfg.chain.mid, cfg.chain.end]) {
    if (b && !out.includes(b)) out.push(b);
  }
  return out;
}

export function getClipKeyframeTimes(clip, property = null, target = null, owner = null) {
  return clip ? clip.getKeyframeTimes({ property, target, owner }) : [];
}

export function isPlayheadOnKeyframe(
  clip = timeline.currentClip,
  time = timeline.currentTime,
  properties = null
) {
  if (!clip) return false;
  const ctx = getEffectiveClipContext();
  if (clip === ctx.clip && ctx.filterTarget) {
    return clip.hasKeyframeAt(time, {
      properties,
      target: ctx.filterTarget,
      owner: ctx.owner,
      eps: timeline.keyframeHitEps,
    });
  }
  return clip.hasKeyframeAt(time, { properties, eps: timeline.keyframeHitEps });
}

export function getClipInterpolation(clip = timeline.currentClip) {
  return clip ? clip.getInterpolation() : 'linear';
}

export function applyInterpolation(interp) {
  const clip = timeline.currentClip;
  if (!clip) return;
  const before = clip.captureSnapshot();
  clip.setInterpolation(interp);
  const after = clip.captureSnapshot();
  history.push({
    type: 'animClip',
    clip,
    owner: getClipOwner(clip),
    before,
    after,
    label: `Curva: ${INTERP_LABELS[interp] || interp}`,
  });
  evaluateActiveAnimationsAt(timeline.currentTime);
  _uiHooks.syncAnimationUI?.();
}

export function insertKeyframeAt(
  obj,
  time = timeline.currentTime,
  { properties = null, recordHistory = true } = {}
) {
  if (!obj) {
    setStatus('Selecciona un objeto para agregar un keyframe.', true);
    return false;
  }
  const props =
    Array.isArray(properties) && properties.length
      ? properties
      : getActiveToolKeyframeProperties() || ['position', 'quaternion', 'scale'];

  const res = timeline.insertKeyframe(obj, time, { properties: props });
  if (!res.ok) return false;

  if (recordHistory) {
    const propLabel = props.length === 1 ? (PROP_LABELS[props[0]] || props[0]) : 'Transformación';
    const pushEntries = () => {
      if (res.createdNewClip && res.beforeState && res.afterState) {
        history.push({
          type: 'animState',
          before: res.beforeState,
          after: res.afterState,
          label: 'Crear clip',
        });
      }
      history.push({
        type: 'animClip',
        clip: res.clip,
        owner: res.owner || res.target,
        before: res.beforeClip,
        after: res.afterClip,
        label: `Keyframe ${propLabel} en ${res.time.toFixed(2)}s`,
      });
    };
    if (res.createdNewClip) {
      history.runGrouped(`Keyframe ${propLabel} en ${res.time.toFixed(2)}s`, pushEntries);
    } else {
      pushEntries();
    }
  }
  syncSceneClipListToStore();
  _uiHooks.syncAnimationUI?.();
  return true;
}

export function removeKeyframeAt(
  clip = timeline.currentClip,
  time = timeline.currentTime,
  { properties = null } = {}
) {
  if (!clip) return false;
  const ctx = getEffectiveClipContext();
  const target = clip === ctx.clip ? ctx.filterTarget : null;
  const owner = clip === ctx.clip ? ctx.owner : getClipOwner(clip);
  const targets = target ? getIkKeyframeTargets(target) : [null];

  const before = clip.captureSnapshot();
  let anyRemoved = false;
  for (const t of targets) {
    if (
      clip.removeKeyframeAt(time, {
        properties,
        target: t,
        owner,
        eps: timeline.keyframeHitEps,
      })
    ) {
      anyRemoved = true;
    }
  }
  if (!anyRemoved) return false;

  const after = clip.captureSnapshot();
  history.push({
    type: 'animClip',
    clip,
    owner: getClipOwner(clip),
    before,
    after,
    label: 'Quitar keyframe',
  });
  evaluateActiveAnimationsAt(timeline.currentTime);
  _uiHooks.syncAnimationUI?.();
  return true;
}

export function toggleKeyframeAtCurrentTime() {
  _animHooks.flushCameraControlSession?.();
  flushAutoKeyframeSessions();
  const sel = sceneStore.selected || cameraView.activeSceneCam;
  const ctx = getEffectiveClipContext();
  if (ctx.clip && timeline.hasKeyframeAtSelection(sel, timeline.currentTime, null)) {
    removeKeyframeAt(ctx.clip, timeline.currentTime, { properties: null });
    setStatus(`Keyframe eliminado en ${timeline.currentTime.toFixed(2)}s`);
    return;
  }
  const target = sel || getClipOwner(ctx.clip);
  if (!target) {
    setStatus('Selecciona un objeto para insertar un keyframe.', true);
    return;
  }
  const isCam = Boolean(target.isCamera && Number.isFinite(target.fov));
  const baseProps = isCam ? ['position', 'quaternion', 'fov'] : UNIFIED_TRANSFORM_PROPS;
  const propsToInsert = baseProps.slice();
  if (ctx.clip) {
    for (const tr of ctx.clip.tracks) {
      if (!tr || !tr.times || !tr.times.length) continue;
      const resolved = ctx.clip.constructor.resolveTrackTarget(tr, ctx.owner || target);
      if (resolved && resolved.object === target && resolved.property && !propsToInsert.includes(resolved.property)) {
        propsToInsert.push(resolved.property);
      }
    }
  }
  const targets = getIkKeyframeTargets(target);
  let ok = false;
  if (targets.length > 1) {
    history.runGrouped(`Keyframe IK en ${timeline.currentTime.toFixed(2)}s`, () => {
      for (const bone of targets) {
        if (insertKeyframeAt(bone, timeline.currentTime, { properties: propsToInsert, recordHistory: true })) {
          ok = true;
        }
      }
    });
  } else {
    ok = insertKeyframeAt(target, timeline.currentTime, { properties: propsToInsert, recordHistory: true });
  }
  if (ok) {
    const extraCount = propsToInsert.length - baseProps.length;
    setStatus(
      targets.length > 1
        ? `Keyframe IK guardado en ${timeline.currentTime.toFixed(2)}s`
        : extraCount > 0
        ? `Keyframe guardado en ${timeline.currentTime.toFixed(2)}s (transformación y ${extraCount} ajuste${extraCount === 1 ? '' : 's'})`
        : isCam
        ? `Keyframe de cámara guardado en ${timeline.currentTime.toFixed(2)}s (posición, rotación y FOV)`
        : `Keyframe guardado en ${timeline.currentTime.toFixed(2)}s (posición, rotación y escala)`
    );
  }
}

function pushRecordedKeyframeHistory(res, propLabel) {
  const pushEntries = () => {
    if (res.createdNewClip && res.beforeState && res.afterState) {
      history.push({
        type: 'animState',
        before: res.beforeState,
        after: res.afterState,
        label: 'Crear clip',
      });
    }
    history.push({
      type: 'animClip',
      clip: res.clip,
      owner: res.owner || res.target,
      before: res.beforeClip,
      after: res.afterClip,
      label: `Keyframe ${propLabel} en ${res.time.toFixed(2)}s`,
    });
  };
  if (res.createdNewClip) {
    history.runGrouped(`Keyframe ${propLabel} en ${res.time.toFixed(2)}s`, pushEntries);
  } else {
    pushEntries();
  }
}

export function flushAutoKeyframeSessions() {
  for (const commit of Array.from(animUiState.activePropertySessions)) {
    commit();
  }
}

_uiHooks.flushAutoKeyframeSessions = flushAutoKeyframeSessions;

export function bindAutoKeyframeControl(elInput, getTarget, getProperties) {
  if (!elInput) return;
  let session = null;

  const commit = () => {
    animUiState.activePropertySessions.delete(commit);
    if (!session) return;
    const done = session;
    session = null;
    if (!done.dirty || !done.clip) return;
    const afterClip = done.clip.captureSnapshot();
    const propLabel =
      done.properties.length === 1
        ? (PROP_LABELS[done.properties[0]] || done.properties[0])
        : 'Propiedades';
    pushRecordedKeyframeHistory(
      {
        createdNewClip: done.createdNewClip,
        beforeState: done.beforeState,
        afterState: done.afterState,
        clip: done.clip,
        target: done.target,
        beforeClip: done.beforeClip,
        afterClip,
        time: done.time,
      },
      propLabel
    );
    syncSceneClipListToStore();
    _uiHooks.syncAnimationUI?.();
  };

  const begin = () => {
    if (viewport.appMode !== 'animacion' || !timeline.autoKeyframe || timeline.playing) return null;
    const target = typeof getTarget === 'function' ? getTarget() : null;
    if (!target) return null;
    const rawProps = typeof getProperties === 'function' ? getProperties(target) : getProperties;
    const properties = Array.isArray(rawProps) ? rawProps.filter(Boolean) : rawProps ? [rawProps] : [];
    if (!properties.length) return null;

    if (session && session.target === target) return session;
    if (session) commit();

    const ctx = timeline.resolveClipContext(target);
    session = {
      target,
      properties,
      createdNewClip: !ctx.clip,
      beforeState: !ctx.clip ? timeline.captureStateSnapshot() : null,
      afterState: null,
      beforeClip: ctx.clip ? ctx.clip.captureSnapshot() : null,
      clip: ctx.clip,
      time: timeline.snapTime(timeline.currentTime),
      dirty: false,
    };
    animUiState.activePropertySessions.add(commit);
    return session;
  };

  const update = () => {
    const s = begin();
    if (!s) return;
    const res = timeline.insertKeyframe(s.target, s.time, { properties: s.properties });
    if (!res.ok) return;
    s.dirty = true;
    s.clip = res.clip;
    if (res.createdNewClip) {
      s.createdNewClip = true;
      s.afterState = res.afterState || timeline.captureStateSnapshot();
    }
    syncSceneClipListToStore();
    _uiHooks.syncAnimationHeader?.();
    _uiHooks.drawTimelineCanvas?.();
  };

  elInput.addEventListener('pointerdown', begin);
  elInput.addEventListener('focus', begin);
  elInput.addEventListener('input', update);
  elInput.addEventListener('change', commit);
  elInput.addEventListener('blur', commit);
}

export function recordAutoKeyframeIfNeeded(targets = [], opts = {}) {
  if (viewport.appMode !== 'animacion' || !timeline.autoKeyframe || timeline.playing) return;
  const list = Array.isArray(targets) && targets.length ? targets : sceneStore.selected ? [sceneStore.selected] : [];

  const recorded = timeline.recordAutoKeyframe(list, {
    beforeList: opts.beforeList || null,
    afterList: opts.afterList || null,
    properties: opts.properties || null,
    unified: true,
    time: timeline.currentTime,
  });
  if (!recorded.length) return;

  for (const res of recorded) {
    const propLabel = res.properties.length === 1
      ? (PROP_LABELS[res.properties[0]] || res.properties[0])
      : 'Transformación';
    pushRecordedKeyframeHistory(res, propLabel);
  }
  syncSceneClipListToStore();
  _uiHooks.syncAnimationUI?.();
}

export function copyKeyframeFromTimeline(clip, time, properties = null) {
  if (!clip) return false;
  const ctx = getEffectiveClipContext();
  const data = clip.extractKeyframeData(time, {
    properties,
    target: clip === ctx.clip ? ctx.filterTarget : null,
    owner: clip === ctx.clip ? ctx.owner : getClipOwner(clip),
    eps: timeline.keyframeHitEps,
  });
  if (!data) {
    setStatus('No hay keyframe en ese punto para copiar.', true);
    return false;
  }
  timeline.copiedKeyframe = data;
  const names = Object.keys(data.properties).map((p) => PROP_LABELS[p] || p).join(', ');
  setStatus(`Keyframe copiado (${names}) de ${data.sourceTime.toFixed(2)}s.`);
  return true;
}

export function pasteKeyframeAtCurrentTime(targetObj = null, time = timeline.currentTime) {
  const obj = targetObj || sceneStore.selected || cameraView.activeSceneCam || getClipOwner(timeline.currentClip);
  const res = timeline.pasteKeyframe(obj, time, {
    roots: sceneStore.userObjects,
    fallbackRoot: viewport.scene,
  });
  if (!res.ok) {
    if (res.reason === 'empty-clipboard') {
      setStatus('No has copiado ningún keyframe todavía. Mantén presionado un keyframe para copiarlo.', true);
    } else if (res.reason === 'no-target') {
      setStatus('Selecciona un objeto para pegar el keyframe.', true);
    }
    return false;
  }

  const pushEntries = () => {
    if (res.createdNewClip && res.beforeState && res.afterState) {
      history.push({
        type: 'animState',
        before: res.beforeState,
        after: res.afterState,
        label: 'Crear clip',
      });
    }
    history.push({
      type: 'animClip',
      clip: res.clip,
      owner: res.owner,
      before: res.beforeClip,
      after: res.afterClip,
      label: `Pegar keyframe en ${res.time.toFixed(2)}s`,
    });
  };
  if (res.createdNewClip) {
    history.runGrouped(`Pegar keyframe en ${res.time.toFixed(2)}s`, pushEntries);
  } else {
    pushEntries();
  }

  _animHooks.syncTransformInputs?.();
  _animHooks.syncCameraHelperSelection?.();
  _animHooks.syncAnimatedUI?.();
  syncSceneClipListToStore();
  _uiHooks.syncAnimationUI?.();
  const names = res.pasted.map((p) => PROP_LABELS[p] || p).join(', ');
  setStatus(`Keyframe pegado (${names}) en ${res.time.toFixed(2)}s.`);
  return true;
}
