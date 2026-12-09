import { Quat } from '../math/Quat.js';
import { Vec3 } from '../math/Vec3.js';
import { Color } from '../math/Color.js';
import {
  BOOLEAN_PROPS,
  OBJECT_PROPS,
  COLOR_PROPS,
  NUMBER_PROPS,
  roundKeyframeTime,
  splitTrackNameAndProperty,
  getAnimatedPropertyKind,
  readObjectPropertyValues,
  applyAnimatedProperty,
  trackMatchesProperty,
  isDescendantOrSelfNode,
  evaluateTrackWithParentGuard,
  KeyframeTrack,
  VectorKeyframeTrack,
  QuaternionKeyframeTrack,
  NumberKeyframeTrack,
  ColorKeyframeTrack,
  BooleanKeyframeTrack,
  ObjectKeyframeTrack,
  NumberArrayKeyframeTrack,
} from './KeyframeTracks.js';
import { refreshSkeletonsForRoot } from '../objects/rigging/ikSolver.js';

export {
  splitTrackNameAndProperty,
  getAnimatedPropertyKind,
  readObjectPropertyValues,
  applyAnimatedProperty,
  evaluateTrackWithParentGuard,
  KeyframeTrack,
  VectorKeyframeTrack,
  QuaternionKeyframeTrack,
  NumberKeyframeTrack,
  ColorKeyframeTrack,
  BooleanKeyframeTrack,
  ObjectKeyframeTrack,
  NumberArrayKeyframeTrack,
};

const _evalV3 = new Vec3();
const _evalQuat = new Quat();
const _evalColor = new Color();

/**
 * Clip de animación: un grupo de pistas con una duración común.
 */
export class AnimationClip {
  constructor(name = '', duration = -1, tracks = []) {
    this.name = name;
    this.tracks = Array.isArray(tracks) ? tracks.slice() : [];
    this.duration = duration;
  }

  static trackMatchesTarget(track, target, fallbackRoot = null) {
    if (!target) return true;
    if (!track) return false;
    if (track.target) return track.target === target;
    const resolved = AnimationClip.resolveTrackTarget(track, fallbackRoot);
    return Boolean(resolved && resolved.object === target);
  }

  static resolveTrackTarget(track, fallbackRoot = null) {
    if (!track) return null;
    if (track.target) {
      const { property } = splitTrackNameAndProperty(track.name, track.property);
      return { object: track.target, property };
    }
    const { nodePath, property } = splitTrackNameAndProperty(track.name, track.property);
    const root = fallbackRoot;
    let obj = null;
    if (!nodePath) {
      obj = root;
    } else if (root) {
      if (nodePath.indexOf('/') >= 0) {
        let cur = root;
        for (const part of nodePath.split('/')) {
          if (!cur || !cur.children) { cur = null; break; }
          cur = cur.children.find((c) => c.name === part) || null;
        }
        obj = cur;
      } else if (root.name === nodePath) {
        obj = root;
      } else if (typeof root.getObjectByName === 'function') {
        obj = root.getObjectByName(nodePath);
      }
    }
    return obj ? { object: obj, property } : null;
  }

  static detectChangedProperties(beforeState, afterState, eps = 1e-5) {
    if (!beforeState || !afterState) return ['position', 'quaternion', 'scale'];
    const changed = [];
    const bp = beforeState.p || beforeState.position;
    const ap = afterState.p || afterState.position;
    if (bp && ap && bp.distanceTo(ap) > eps) changed.push('position');

    const bq = beforeState.q || beforeState.quaternion;
    const aq = afterState.q || afterState.quaternion;
    if (bq && aq && Math.abs(bq.dot(aq)) < 1 - eps * 0.1) changed.push('quaternion');

    const bs = beforeState.s || beforeState.scale;
    const as = afterState.s || afterState.scale;
    if (bs && as && bs.distanceTo(as) > eps) changed.push('scale');
    return changed;
  }

  static getMaxDuration(clips = []) {
    let maxDur = 0;
    for (const clip of clips) {
      if (!clip || !clip.tracks) continue;
      const hasKf = clip.tracks.some((tr) => tr.times && tr.times.length > 0);
      if (!hasKf) continue;
      const d = clip.getEffectiveDuration();
      if (d > maxDur) maxDur = d;
    }
    return maxDur;
  }

  addTrack(track) {
    this.tracks.push(track);
    if (track.duration > this.duration) this.duration = track.duration;
    return this;
  }

  getTrack(name) {
    for (const t of this.tracks) if (t.name === name) return t;
    return null;
  }

  getEffectiveDuration() {
    let d = this.duration > 0 ? this.duration : 0;
    for (const tr of this.tracks) {
      if (tr.times && tr.times.length && tr.times[tr.times.length - 1] > d) {
        d = tr.times[tr.times.length - 1];
      }
    }
    return d;
  }

  getInterpolation() {
    if (!this.tracks.length) return 'linear';
    const continuous = this.tracks.find((tr) => !tr.isBooleanTrack && !tr.isObjectTrack);
    return (continuous || this.tracks[0]).interpolation || 'linear';
  }

  setInterpolation(interpolation = 'linear') {
    for (const tr of this.tracks) {
      if (tr.isBooleanTrack || tr.isObjectTrack) continue;
      tr.interpolation = interpolation;
    }
    return this;
  }

  getTrackByTarget(obj, property) {
    if (!obj) return null;
    const baseName = `${obj.name || `Obj_${obj.id}`}.${property}`;
    return (
      this.tracks.find((tr) => {
        if (tr.target) return tr.target === obj && tr.property === property;
        return tr.name === baseName;
      }) || null
    );
  }

  getOrCreateTrack(obj, property, valueSize = null, sampleValues = null) {
    let track = this.getTrackByTarget(obj, property);
    if (!track) {
      const baseName = `${obj.name || `Obj_${obj.id}`}.${property}`;
      const defaultInterp = this.getInterpolation();
      const kind = getAnimatedPropertyKind(property, valueSize, sampleValues);
      if (kind === 'quaternion') {
        track = new QuaternionKeyframeTrack(baseName, [], [], defaultInterp);
      } else if (kind === 'boolean') {
        track = new BooleanKeyframeTrack(baseName, [], [], 'step');
      } else if (kind === 'object') {
        track = new ObjectKeyframeTrack(baseName, [], [], 'step');
      } else if (kind === 'color') {
        track = new ColorKeyframeTrack(baseName, [], [], defaultInterp);
      } else if (kind === 'number') {
        track = new NumberKeyframeTrack(baseName, [], [], defaultInterp);
      } else if (kind === 'numberArray') {
        const size = Math.max(1, (valueSize | 0) || obj?.morphTargetInfluences?.length || 1);
        track = new NumberArrayKeyframeTrack(baseName, [], [], size, defaultInterp);
      } else {
        track = new VectorKeyframeTrack(baseName, [], [], defaultInterp);
      }
      track.target = obj;
      track.property = property;
      this.tracks.push(track);
    }
    return track;
  }

  hasTracksForTarget(target, owner = null) {
    if (!target || !this.tracks.length) return false;
    return this.tracks.some(
      (tr) => tr.times && tr.times.length > 0 && AnimationClip.trackMatchesTarget(tr, target, owner)
    );
  }

  getKeyframeTimes(propertyOrOpts = null) {
    let property = propertyOrOpts;
    let target = null;
    let owner = null;
    if (propertyOrOpts && typeof propertyOrOpts === 'object' && !Array.isArray(propertyOrOpts)) {
      property = propertyOrOpts.properties ?? propertyOrOpts.property ?? null;
      target = propertyOrOpts.target ?? null;
      owner = propertyOrOpts.owner ?? null;
    }
    const raw = [];
    for (const tr of this.tracks) {
      if (!trackMatchesProperty(tr, property)) continue;
      if (target && !AnimationClip.trackMatchesTarget(tr, target, owner)) continue;
      for (let i = 0; i < tr.times.length; i++) {
        raw.push(tr.times[i]);
      }
    }
    raw.sort((a, b) => a - b);
    const uniq = [];
    for (const t of raw) {
      if (!uniq.length || Math.abs(t - uniq[uniq.length - 1]) > 0.008) {
        uniq.push(t);
      }
    }
    return uniq;
  }

  hasKeyframeAt(time, { properties = null, target = null, owner = null, eps = 0.035 } = {}) {
    for (const tr of this.tracks) {
      if (!trackMatchesProperty(tr, properties)) continue;
      if (target && !AnimationClip.trackMatchesTarget(tr, target, owner)) continue;
      if (tr.hasKeyframeAt(time, eps)) return true;
    }
    return false;
  }

  setObjectKeyframe(obj, time, properties = ['position', 'quaternion', 'scale'], { mergeEps = 0.035, autoExpand = true } = {}) {
    if (!obj) return false;
    const props = Array.isArray(properties) && properties.length ? properties : ['position', 'quaternion', 'scale'];
    const t = roundKeyframeTime(time);
    if (autoExpand && t > this.duration) {
      this.duration = Math.max(0.2, Number((t + 0.25).toFixed(2)));
    }
    let updated = false;
    for (const prop of props) {
      const valArr = readObjectPropertyValues(obj, prop);
      if (!valArr || !valArr.length) continue;
      const tr = this.getOrCreateTrack(obj, prop, valArr.length, valArr);
      tr.setKeyframe(t, valArr, { mergeEps });
      updated = true;
    }
    return updated;
  }

  removeKeyframeAt(time, { properties = null, target = null, owner = null, eps = 0.035 } = {}) {
    let anyRemoved = false;
    for (const tr of this.tracks) {
      if (!trackMatchesProperty(tr, properties)) continue;
      if (target && !AnimationClip.trackMatchesTarget(tr, target, owner)) continue;
      if (tr.removeKeyframeAt(time, eps)) anyRemoved = true;
    }
    return anyRemoved;
  }

  captureSnapshot() {
    return {
      name: this.name,
      duration: this.duration,
      tracks: this.tracks.map((tr) => tr.captureSnapshot()),
    };
  }

  restoreSnapshot(snap) {
    if (!snap) return this;
    this.name = snap.name;
    this.duration = snap.duration;
    const nextTracks = [];
    for (const item of snap.tracks || []) {
      const tr = item.trackRef;
      if (tr && typeof tr.restoreSnapshot === 'function') {
        tr.restoreSnapshot(item);
        nextTracks.push(tr);
      }
    }
    this.tracks = nextTracks;
    return this;
  }

  previewMoveKeyframe(beforeSnapshot, fromTime, toTime, { properties = null, target = null, owner = null, eps = 0.035 } = {}) {
    if (beforeSnapshot) this.restoreSnapshot(beforeSnapshot);
    let moved = false;
    for (const tr of this.tracks) {
      if (!trackMatchesProperty(tr, properties)) continue;
      if (target && !AnimationClip.trackMatchesTarget(tr, target, owner)) continue;
      if (tr.moveKeyframe(fromTime, toTime, { eps, merge: false })) moved = true;
    }
    return moved;
  }

  commitMoveKeyframe(beforeSnapshot, fromTime, toTime, { properties = null, target = null, owner = null, eps = 0.035, mergeEps = 0.025 } = {}) {
    if (beforeSnapshot) this.restoreSnapshot(beforeSnapshot);
    let moved = false;
    for (const tr of this.tracks) {
      if (!trackMatchesProperty(tr, properties)) continue;
      if (target && !AnimationClip.trackMatchesTarget(tr, target, owner)) continue;
      if (tr.moveKeyframe(fromTime, toTime, { eps, mergeEps, merge: true })) moved = true;
    }
    return moved;
  }

  extractKeyframeData(time, { properties = null, target = null, owner = null, eps = 0.035 } = {}) {
    const outProps = {};
    let count = 0;
    for (const tr of this.tracks) {
      if (!trackMatchesProperty(tr, properties)) continue;
      if (target && !AnimationClip.trackMatchesTarget(tr, target, owner)) continue;
      const kf = tr.getKeyframeValueAt(time, eps);
      if (!kf) continue;
      const { property: prop } = splitTrackNameAndProperty(tr.name, tr.property);
      if (!prop) continue;
      outProps[prop] = {
        values: kf.values.slice(),
        valueSize: tr.valueSize,
        interpolation: tr.interpolation || 'linear',
      };
      count++;
    }
    if (!count) return null;
    return {
      sourceClipName: this.name || '',
      sourceTime: roundKeyframeTime(time),
      properties: outProps,
    };
  }

  applyKeyframeData(obj, data, time, { mergeEps = 0.035, autoExpand = true } = {}) {
    if (!obj || !data || !data.properties) return [];
    const t = roundKeyframeTime(time);
    if (autoExpand && t > this.duration) {
      this.duration = Math.max(0.2, Number((t + 0.25).toFixed(2)));
    }
    const pasted = [];
    for (const [prop, entry] of Object.entries(data.properties)) {
      if (!entry || !Array.isArray(entry.values) || !entry.values.length) continue;
      const tr = this.getOrCreateTrack(obj, prop, entry.valueSize || entry.values.length, entry.values);
      if (entry.interpolation && !tr.times.length && !tr.isBooleanTrack && !tr.isObjectTrack) {
        tr.interpolation = entry.interpolation;
      }
      tr.setKeyframe(t, entry.values, { mergeEps });
      pasted.push(prop);
    }
    if (pasted.length) {
      this.evaluateAt(t, obj);
    }
    return pasted;
  }

  evaluateAt(time, fallbackRoot = null) {
    if (!this.tracks.length) return [];
    const dur = Math.max(0, this.duration || 0);
    const localTime = dur > 0 ? Math.max(0, Math.min(dur, time)) : Math.max(0, time);
    const updated = new Set();

    const entries = [];
    const parentTrackByObj = new Map();
    for (const track of this.tracks) {
      if (!track.times || !track.times.length) continue;
      const resolved = AnimationClip.resolveTrackTarget(track, fallbackRoot);
      if (!resolved || !resolved.object) continue;
      const prop = resolved.property === 'weights' ? 'morphTargetInfluences' : resolved.property;
      entries.push({ track, object: resolved.object, prop });
      if (prop === 'parent') {
        parentTrackByObj.set(resolved.object, track);
      }
    }

    for (const { track, object, prop } of entries) {
      if (prop !== 'parent') continue;
      const objVal = track.evaluate(localTime);
      if (applyAnimatedProperty(object, prop, objVal)) updated.add(object);
    }

    for (const { track, object, prop } of entries) {
      if (prop === 'parent') continue;

      if (track.isObjectTrack || OBJECT_PROPS.has(prop)) {
        const objVal = track.evaluate(localTime);
        if (applyAnimatedProperty(object, prop, objVal)) updated.add(object);
        continue;
      }
      if (track.isBooleanTrack || BOOLEAN_PROPS.has(prop)) {
        const boolVal = Boolean(track.evaluate(localTime));
        if (applyAnimatedProperty(object, prop, boolVal)) updated.add(object);
        continue;
      }
      if (track.isNumberTrack || NUMBER_PROPS.has(prop) || (track.valueSize === 1 && !Array.isArray(object[prop]) && !ArrayBuffer.isView(object[prop]))) {
        const numVal = track.evaluate(localTime);
        if (applyAnimatedProperty(object, prop, numVal)) updated.add(object);
        continue;
      }
      if (track.isColorTrack || COLOR_PROPS.has(prop)) {
        track.evaluate(localTime, _evalColor);
        if (applyAnimatedProperty(object, prop, _evalColor)) updated.add(object);
        continue;
      }

      const targetVal = object[prop];
      if (!targetVal) continue;
      const parentTrack =
        prop === 'position' || prop === 'quaternion' || prop === 'rotation' || prop === 'scale'
          ? (parentTrackByObj.get(object) || null)
          : null;

      if (Array.isArray(targetVal) || ArrayBuffer.isView(targetVal)) {
        const arr = track.evaluate(localTime, []);
        for (let i = 0; i < targetVal.length && i < arr.length; i++) {
          targetVal[i] = arr[i];
        }
      } else if (prop === 'quaternion' && track.valueSize === 4) {
        evaluateTrackWithParentGuard(track, localTime, _evalQuat, parentTrack);
        targetVal.set(_evalQuat.x, _evalQuat.y, _evalQuat.z, _evalQuat.w);
      } else {
        evaluateTrackWithParentGuard(track, localTime, _evalV3, parentTrack);
        targetVal.set(_evalV3.x, _evalV3.y, _evalV3.z);
      }
      updated.add(object);
    }

    for (const obj of updated) {
      obj.updateWorldMatrix(true, true);
    }
    if (updated.size) {
      const ikRoots = new Set();
      for (const obj of updated) {
        let cur = obj;
        while (cur) {
          const rig = cur.userData?.ikRig;
          if (rig && ((rig.twistConstraints && rig.twistConstraints.length) || (rig.lookAtConstraints && rig.lookAtConstraints.length))) {
            ikRoots.add(cur);
          }
          cur = cur.parent;
        }
      }
      for (const ikRoot of ikRoots) {
        refreshSkeletonsForRoot(ikRoot);
      }
    }
    return Array.from(updated);
  }

  targetsObject(target, owner = null) {
    if (!target || !this.tracks.length) return false;
    const hasKeys = this.tracks.some((tr) => tr.times && tr.times.length > 0);
    if (!hasKeys) return false;
    if (owner && isDescendantOrSelfNode(owner, target)) return true;
    return this.tracks.some((tr) => {
      if (tr.target && isDescendantOrSelfNode(tr.target, target)) return true;
      if (tr.name && target.getObjectByName) {
        const { nodePath } = splitTrackNameAndProperty(tr.name, tr.property);
        const rootName = nodePath.includes('/') ? nodePath.split('/')[0] : nodePath;
        if (rootName && (target.name === rootName || target.getObjectByName(rootName))) return true;
      }
      return false;
    });
  }
}
