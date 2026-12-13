import { Object3D } from '../core/Object3D.js';
import { Raycaster } from '../core/Raycaster.js';
import { Vec3 as Vector3 } from '../math/Vec3.js';
import { SelectionOutline } from './SelectionOutline.js';
import { SkeletonHelper } from '../objects/SkeletonHelper.js';
import { clientToLocalPointFromRect } from '../core/viewportCoords.js';
import {
  GizmoRenderer2D,
  clamp,
  COL,
  HOT,
  PAIRS,
  PCOL,
  ORANGE,
  ORANGE_ACTIVE,
} from './GizmoRenderer2D.js';
import {
  SNAP_DEFAULT,
  LABEL,
  screenRay,
  closestT,
  planeHit,
  setWorldTransform,
  beginDrag,
  updateDrag,
} from './GizmoTransform.js';

export { clamp, COL, HOT, PAIRS, PCOL };

const MODES = ['select', 'translate', 'rotate', 'scale'];
const _tmpVec = new Vector3();

/**
 * Motor común de los gizmos de Made3D. Se dibuja en un canvas 2D encima del WebGL/WebGPU (NO son modelos 3D):
 * líneas finas, resaltado, arcos y lectura numérica, con soporte de edición no destructiva de pivote (`editPivot`).
 * El contorno de selección se renderiza en GPU mediante SelectionOutline y el rigging se delega a SkeletonHelper.
 */
export class GizmoBase extends Object3D {
  static SIZE = 120;
  static LOOK = {};

  constructor(camera, domElement, o = {}) {
    super();
    this.camera = camera;
    this.domElement = domElement;
    this.controls = o.controls || null;
    this.size = o.size ?? this.constructor.SIZE;
    this.look = { ...this.constructor.LOOK, ...(o.look || {}) };
    this.enabled = true;
    this.show = { X: true, Y: true, Z: true };
    this.boneHelper = o.boneHelper || null;
    this._autoBoneHelper = null;
    this.picker = o.picker || null;
    this.selectionRoot = o.selectionRoot || o.scene || null;
    this.autoSelect = o.autoSelect ?? !!o.picker;
    this.showRig = o.showRig !== false;
    this.pickRigBones = o.pickRigBones !== false;
    this.cycleOverlap = o.cycleOverlap !== false;
    this.deselectOnEscape = o.deselectOnEscape !== false;
    this.deselectOnEmpty = o.deselectOnEmpty !== false;
    this.deselectOnRightClick = o.deselectOnRightClick !== false;
    this.deselectOnDoubleTap = o.deselectOnDoubleTap !== false;
    this.longPressMs = o.longPressMs ?? 360;
    this.boxSelectHoldMs = o.boxSelectHoldMs ?? 1500;
    this.multiSelectMode = false;
    this._longPressTimer = 0;
    this._boxHoldTimer = 0;
    this._holdState = null;
    this._autoMultiSnapshot = null;
    this.translationSnap = null;
    this.rotationSnap = null;
    this.scaleSnap = null;
    this.shift = false;
    this.maxPixelRatio = o.maxPixelRatio ?? 2;
    this.outline = o.outline !== false;
    this.outlineWhenHidden = Boolean(o.outlineWhenHidden);
    this.outliner = new SelectionOutline(o.outlinerMode ? { mode: o.outlinerMode } : undefined);
    this._renderer2d = new GizmoRenderer2D();

    this.objects = [];
    this.hover = null;
    this._hoverBone = null;
    this.drag = null;
    this.boxDrag = null;
    this.history = o.history || null;
    this.trackHistory = o.trackHistory !== false;
    this.undoStack = [];
    this.redoStack = [];
    this.info = { mode: '', key: null, text: '' };
    this.W = 1;
    this.H = 1;
    this.dpr = 1;
    this._mode = MODES.includes(o.mode) ? o.mode : 'translate';
    this._space = o.space === 'world' ? 'world' : 'local';
    this._editPivot = Boolean(o.editPivot);
    this._tap = null;
    this._rightTap = null;
    this._pointers = new Set();
    this._pointerTypes = new Map();
    this._lastMoveEv = null;
    this._lastUpEv = null;
    this._lastTap = 0;
    this._lastSelectTap = { t: 0, obj: null };
    this.exportable = false;
    this._disposed = false;
    this._lastFrame = -1;
    this._lastGpuOutlineFrame = -1;
    this._vis = true;
    this._box = '';
    this._rect = null;
    this._rectTime = -1;
    this.ray = new Raycaster();

    this._own = !o.overlay;
    this.ov = o.overlay || this._makeOverlay();
    this.ctx = this.ov.getContext('2d');
    this._layout();

    this._onDown = (e) => { if (!this._disposed) this._down(e); };
    this._onMove = (e) => {
      if (this._disposed) return;
      if (e && e === this._lastMoveEv) return;
      this._lastMoveEv = e || null;
      this._move(e);
    };
    this._onUp = (e) => {
      if (this._disposed) return;
      if (e && e === this._lastUpEv) return;
      this._lastUpEv = e || null;
      this._up(e);
    };
    this._onLeave = () => {
      if (this._disposed) return;
      if (!this.drag && (this.hover || this._hoverBone)) {
        this.hover = null;
        this._hoverBone = null;
        this._fire('change');
      }
    };
    this._onInvalidateRect = () => { this._rect = null; };
    this._onKey = (e) => {
      if (this._disposed) return;
      if (e.key === 'Shift') this.shift = e.type === 'keydown';
      else if (e.key === 'Escape' && e.type === 'keydown') {
        if (this.drag) {
          e.preventDefault();
          this.cancel();
        } else if (this._editPivot) {
          e.preventDefault();
          this.setEditPivot(false);
        } else if (this.deselectOnEscape && this.objects.length) {
          this.detach();
          this._lastSelectTap = { t: 0, obj: null };
          this._fire('pick', { hit: null, object: null, objects: [] });
        }
      }
    };
    this._onBlur = () => {
      if (this._disposed) return;
      this._clearLongPress();
      this.shift = false;
      this._pointers.clear();
      this._pointerTypes.clear();
      this._lastMoveEv = null;
      this._lastUpEv = null;
      this._tap = null;
      this._holdState = null;
      this._autoMultiSnapshot = null;
      this._rightTap = null;
      if (this.boxDrag) this.cancelBoxDrag();
      if (this.drag) this.cancel();
    };
    this._onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) this._onBlur();
    };

    domElement.addEventListener('pointerdown', this._onDown, { capture: true });
    domElement.addEventListener('pointermove', this._onMove);
    domElement.addEventListener('pointerup', this._onUp);
    domElement.addEventListener('pointercancel', this._onUp);
    domElement.addEventListener('pointerleave', this._onLeave);
    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', this._onMove);
      window.addEventListener('pointerup', this._onUp, { capture: true });
      window.addEventListener('pointercancel', this._onUp, { capture: true });
      window.addEventListener('keydown', this._onKey);
      window.addEventListener('keyup', this._onKey);
      window.addEventListener('blur', this._onBlur);
      window.addEventListener('resize', this._onInvalidateRect, { passive: true });
      window.addEventListener('scroll', this._onInvalidateRect, { passive: true });
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }
  }

  get isGizmo() { return true; }
  get isTransformGizmo() { return true; }

  // El renderer solo llama a onBeforeRender de objetos visibles: `visible` siempre se ve true y el ocultar se maneja aquí.
  get visible() { return true; }
  set visible(v) { this._vis = !!v; if (!this._vis && this.ctx) this._clear(); }

  // ---------- API pública ----------
  get object() { return this.objects.length ? this.objects[this.objects.length - 1] : null; }
  get mode() { return this._mode; }
  set mode(m) { this.setMode(m); }
  get space() { return this._space; }
  set space(s) { this.setSpace(s); }
  get editPivot() { return this._editPivot; }
  set editPivot(v) { this.setEditPivot(v); }

  _fire(type, data) { this.emit(type, data); }

  setPicker(picker, root = null) {
    this.picker = picker || null;
    if (root !== null) this.selectionRoot = root;
    this.autoSelect = !!this.picker;
    return this;
  }

  _sceneRoot() {
    let r = this.parent;
    while (r && r.parent) r = r.parent;
    return r;
  }

  _isDescendantOf(node, ancestor) {
    let p = node;
    while (p) { if (p === ancestor) return true; p = p.parent; }
    return false;
  }

  _has3DSkeletonHelper() {
    return !!(this.boneHelper && this.boneHelper.isSkeletonHelper && this.boneHelper.parent && this.boneHelper.visible);
  }

  _getRigHelper() {
    if (this.boneHelper) return this.boneHelper;
    if (!this._autoBoneHelper) this._autoBoneHelper = new SkeletonHelper(null, { autoHide: false });
    return this._autoBoneHelper;
  }

  invalidateRig() {
    if (this._autoBoneHelper && this._autoBoneHelper.invalidateRig) this._autoBoneHelper.invalidateRig();
    if (this.boneHelper && this.boneHelper.invalidateRig) this.boneHelper.invalidateRig();
    return this;
  }

  _selectRigBone(rigHit, shift = false) {
    const candidates = rigHit.candidates && rigHit.candidates.length ? rigHit.candidates : [rigHit.bone];
    let bone = rigHit.bone;
    const now = performance.now();
    if (!shift && this.cycleOverlap && candidates.length > 1) {
      const curIdx = this.objects.length === 1 ? candidates.indexOf(this.objects[0]) : -1;
      bone = curIdx >= 0 ? candidates[(curIdx + 1) % candidates.length] : candidates[0];
    }
    if (shift) {
      const cur = this.objects.slice();
      const pos = cur.indexOf(bone);
      if (pos >= 0) cur.splice(pos, 1); else cur.push(bone);
      this.attach(cur);
      this._fire('pick', { hit: { type: 'bone', object: bone, bone, screenDistance: rigHit.px, candidates }, object: this.object, objects: this.objects.slice() });
    } else if (
      this.deselectOnDoubleTap &&
      candidates.length <= 1 &&
      this.objects.length === 1 &&
      this.objects[0] === bone &&
      now - this._lastSelectTap.t < 380 &&
      this._lastSelectTap.obj === bone
    ) {
      this.detach();
      this._lastSelectTap = { t: 0, obj: null };
      this._fire('pick', { hit: null, object: null, objects: [] });
    } else {
      this.attach(bone);
      this._lastSelectTap = { t: now, obj: bone };
      const anims = this.picker && this.picker.mixer ? this.picker.mixer.findTracks(bone) : [];
      const hit = {
        type: 'bone',
        object: bone,
        bone,
        screenDistance: rigHit.px,
        candidates,
        distance: this._proj(_tmpVec.setFromMatrixPosition(bone.matrixWorld)).w,
        animations: anims,
        animation: anims.length && this.picker ? this.picker._animInfo(anims[0]) : null,
      };
      this._fire('pick', { hit, object: bone, objects: this.objects.slice() });
    }
  }

  setMultiSelectMode(enabled) {
    const next = Boolean(enabled);
    if (this.multiSelectMode === next) return this;
    this.multiSelectMode = next;
    this._fire('multiSelectChange', { value: next });
    this._fire('change');
    return this;
  }

  _clearLongPress() {
    if (this._longPressTimer) {
      clearTimeout(this._longPressTimer);
      this._longPressTimer = 0;
    }
    if (this._boxHoldTimer) {
      clearTimeout(this._boxHoldTimer);
      this._boxHoldTimer = 0;
    }
  }

  revertAutoMultiIfFromPress(pointerId = null) {
    const snap = this._autoMultiSnapshot;
    if (!snap) return false;
    if (pointerId != null && snap.id !== pointerId) return false;
    this._autoMultiSnapshot = null;
    this.multiSelectMode = snap.hadMulti;
    this.attach(snap.prevObjects);
    return true;
  }

  cancelBoxDrag() {
    const bd = this.boxDrag;
    if (!bd) return false;
    this.boxDrag = null;
    if (this.controls) this.controls.enabled = bd.ctrl;
    try {
      if (this.domElement.hasPointerCapture && this.domElement.hasPointerCapture(bd.id)) {
        this.domElement.releasePointerCapture(bd.id);
      }
    } catch (_) { /* nada */ }
    this._fire('boxselect-cancel');
    this._fire('change');
    return true;
  }

  _selectObjectsInBox(x0, y0, x1, y1, additive = false) {
    const root = this.selectionRoot || this._sceneRoot();
    if (!root || !this.camera) return this.objects.slice();
    const minX = Math.min(x0, x1);
    const maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1);
    const maxY = Math.max(y0, y1);

    this.camera.updateWorldMatrix(true, false);
    if (this.camera.updateViewMatrix) this.camera.updateViewMatrix();
    const isPersp = this.camera.fov !== undefined;

    const segHitsRect2D = (ax, ay, bx, by) => {
      const dx = bx - ax;
      const dy = by - ay;
      let t0 = 0;
      let t1 = 1;
      const clip = (p, q) => {
        if (Math.abs(p) < 1e-12) return q >= 0;
        const r = q / p;
        if (p < 0) {
          if (r > t1) return false;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return false;
          if (r < t1) t1 = r;
        }
        return true;
      };
      return (
        clip(-dx, ax - minX) &&
        clip(dx, maxX - ax) &&
        clip(-dy, ay - minY) &&
        clip(dy, maxY - ay) &&
        t0 <= t1
      );
    };

    const ptInTri2D = (px, py, ax, ay, bx, by, cx, cy) => {
      const s1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
      const s2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
      const s3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
      const hasNeg = s1 < -1e-6 || s2 < -1e-6 || s3 < -1e-6;
      const hasPos = s1 > 1e-6 || s2 > 1e-6 || s3 > 1e-6;
      return !(hasNeg && hasPos);
    };

    const matched = [];
    const seen = new Set();
    const addTarget = (obj) => {
      if (!obj || seen.has(obj)) return;
      seen.add(obj);
      matched.push(obj);
    };

    const isAllowed = (o) => {
      if (!o || o.visible === false) return false;
      if (
        o.isGizmo ||
        o.isTransformGizmo ||
        o.isSelectionOutline ||
        o.isSkeletonHelper ||
        o.isGridHelper ||
        o.isCameraHelper ||
        o.isLightOverlay ||
        o.isCameraOverlay ||
        o.isParticleMesh ||
        o.isFloor ||
        o.isAudio ||
        o.userData?.audioMedia ||
        o.isAmbientLight ||
        o.isHemisphereLight
      ) {
        return false;
      }
      if (typeof o.isHelper === 'function' && o.isHelper()) return false;
      if (this.picker && typeof this.picker._isPickAllowed === 'function') {
        return this.picker._isPickAllowed(o, this.camera);
      }
      if (o.isPickable ? !o.isPickable() : (o.pickable === false || o.userData?.pickable === false || o.userData?.noPick === true)) {
        return false;
      }
      return true;
    };

    const pointInBox = (wp) => {
      const p = this._proj(wp);
      if (!p || (isPersp && p.w <= 0.01)) return false;
      return p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;
    };

    const walk = (o) => {
      if (!o || o.visible === false) return;
      if (!isAllowed(o)) return;

      if (o.isLight && (o.isPointLight || o.isDirectionalLight || o.isSpotLight)) {
        o.updateWorldMatrix(true, false);
        if (pointInBox(_tmpVec.setFromMatrixPosition(o.matrixWorld))) addTarget(o);
      } else if (o.isCamera) {
        const isSelf =
          o === this.camera ||
          o === this.camera.sourceCamera ||
          (this.camera.userData && o === this.camera.userData.sourceCamera);
        if (!isSelf) {
          o.updateWorldMatrix(true, false);
          if (pointInBox(_tmpVec.setFromMatrixPosition(o.matrixWorld))) addTarget(o);
        }
      } else if (o.isParticleEmitter) {
        o.updateWorldMatrix(true, false);
        if (pointInBox(_tmpVec.setFromMatrixPosition(o.matrixWorld))) addTarget(o);
        return;
      } else if (o.isMesh && o.geometry?.attributes?.position) {
        o.updateWorldMatrix(true, false);
        const pos = o.geometry.attributes.position;
        const count = pos.count || 0;
        if (count > 0) {
          const step = count > 1024 ? Math.ceil(count / 1024) : 1;
          const isSkinned = Boolean(o.isSkinnedMesh && o.skeleton);
          if (isSkinned) o.skeleton.update();
          const e = o.matrixWorld.elements;
          const arr = pos.array;
          const proj = step === 1 && count <= 2048 ? new Array(count) : null;
          let validCount = 0;
          let touchesBox = false;
          let objMinX = Infinity;
          let objMaxX = -Infinity;
          let objMinY = Infinity;
          let objMaxY = -Infinity;
          for (let i = 0; i < count; i += step) {
            if (isSkinned) {
              o.skinnedWorld(i, _tmpVec);
            } else {
              const idx = i * 3;
              const vx = arr[idx];
              const vy = arr[idx + 1];
              const vz = arr[idx + 2];
              _tmpVec.set(
                e[0] * vx + e[4] * vy + e[8] * vz + e[12],
                e[1] * vx + e[5] * vy + e[9] * vz + e[13],
                e[2] * vx + e[6] * vy + e[10] * vz + e[14]
              );
            }
            const p = this._proj(_tmpVec);
            if (!p || (isPersp && p.w <= 0.01)) continue;
            if (proj) proj[i] = p;
            validCount++;
            if (p.x < objMinX) objMinX = p.x;
            if (p.x > objMaxX) objMaxX = p.x;
            if (p.y < objMinY) objMinY = p.y;
            if (p.y > objMaxY) objMaxY = p.y;
            if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) {
              touchesBox = true;
              break;
            }
          }
          if (!touchesBox && validCount > 0) {
            const interW = Math.max(0, Math.min(maxX, objMaxX) - Math.max(minX, objMinX));
            const interH = Math.max(0, Math.min(maxY, objMaxY) - Math.max(minY, objMinY));
            if (interW > 0 && interH > 0) {
              if (proj) {
                const indexArr = o.geometry.index?.array || null;
                const triCount = indexArr ? Math.floor(indexArr.length / 3) : Math.floor(count / 3);
                if (triCount > 0 && triCount <= 4096) {
                  const boxMidX = (minX + maxX) * 0.5;
                  const boxMidY = (minY + maxY) * 0.5;
                  for (let ti = 0; ti < triCount; ti++) {
                    const base = ti * 3;
                    const ia = indexArr ? indexArr[base] : base;
                    const ib = indexArr ? indexArr[base + 1] : base + 1;
                    const ic = indexArr ? indexArr[base + 2] : base + 2;
                    const pa = proj[ia], pb = proj[ib], pc = proj[ic];
                    if (!pa || !pb || !pc) continue;
                    if (
                      segHitsRect2D(pa.x, pa.y, pb.x, pb.y) ||
                      segHitsRect2D(pb.x, pb.y, pc.x, pc.y) ||
                      segHitsRect2D(pc.x, pc.y, pa.x, pa.y) ||
                      ptInTri2D(boxMidX, boxMidY, pa.x, pa.y, pb.x, pb.y, pc.x, pc.y) ||
                      ptInTri2D(minX, minY, pa.x, pa.y, pb.x, pb.y, pc.x, pc.y)
                    ) {
                      touchesBox = true;
                      break;
                    }
                  }
                } else {
                  touchesBox = true;
                }
              } else {
                touchesBox = true;
              }
            }
          }
          if (touchesBox) {
            const target = o.getPickTarget ? o.getPickTarget() : (o.userData?.pickTarget || o);
            addTarget(target);
          }
        }
      }

      if (Array.isArray(o.children)) {
        for (let i = 0; i < o.children.length; i++) walk(o.children[i]);
      }
    };

    walk(root);

    const nextList = additive ? this.objects.slice() : [];
    for (let i = 0; i < matched.length; i++) {
      if (!nextList.includes(matched[i])) nextList.push(matched[i]);
    }
    this.attach(nextList);
    this._fire('pick', {
      hit: nextList.length ? { type: 'box', object: nextList[nextList.length - 1], objects: nextList.slice() } : null,
      object: this.object,
      objects: this.objects.slice(),
    });
    return this.objects.slice();
  }

  // attach(objeto) · attach([a, b, c]) · attach(hueso) · attach(null)
  attach(o) {
    const list = !o ? [] : Array.isArray(o) ? o.filter(Boolean) : [o];
    const same = list.length === this.objects.length && list.every((x, i) => x === this.objects[i]);
    if (!list.length) this.multiSelectMode = false;
    this.objects = list;
    this.hover = null;
    this._hoverBone = null;
    const last = list.length ? list[list.length - 1] : null;
    const targetArg = list.length ? (list.length === 1 ? list[0] : list) : null;
    const selectedBone = last && last.isBone ? last : null;
    if (this.boneHelper) {
      if (this.boneHelper.setTarget) this.boneHelper.setTarget(targetArg);
      if (this.boneHelper.setSelected) this.boneHelper.setSelected(selectedBone);
    }
    if (this._autoBoneHelper) {
      this._autoBoneHelper.setTarget(targetArg);
      this._autoBoneHelper.setSelected(selectedBone);
    }
    if (!same) this._fire('select', { object: last, objects: list.slice() });
    this._fire('change');
    return this;
  }

  detach() {
    this._clearLongPress();
    this.multiSelectMode = false;
    if (this.picker) this.picker._lastBonePick = null;
    return this.attach(null);
  }

  setMode(m) {
    if (MODES.includes(m) && m !== this._mode) {
      if (this.drag) this.cancel();
      this._mode = m;
      this.hover = null;
      this._fire('change');
    }
    return this;
  }

  setEditPivot(on) {
    const next = Boolean(on);
    if (next !== this._editPivot) {
      if (this.drag) this.cancel();
      this._editPivot = next;
      this.hover = null;
      this._fire('editPivotChange', { value: next });
      this._fire('change');
    }
    return this;
  }

  setSpace(s) { if (s !== this._space) { this._space = s; this._fire('spaceChange', { value: s }); this._fire('change'); } return this; }
  setSize(s) { this.size = s; return this; }

  setSnap(on, { translation = SNAP_DEFAULT.translation, rotation = SNAP_DEFAULT.rotation, scale = SNAP_DEFAULT.scale } = {}) {
    this.translationSnap = on ? translation : null;
    this.rotationSnap = on ? rotation : null;
    this.scaleSnap = on ? scale : null;
    return this;
  }

  undo() {
    if (this.history && typeof this.history.undo === 'function') {
      const cmd = this.history.undo();
      if (cmd) {
        this._changed();
        this._fire('history', { action: 'undo', entry: cmd });
      }
      return cmd;
    }
    const h = this.undoStack.pop();
    if (h) {
      this._restore(h.os, h.before);
      if (h.ikPolePatch?.chain && h.ikPolePatch.before) {
        h.ikPolePatch.chain.poleLocal = { ...h.ikPolePatch.before };
      }
      this.redoStack.push(h);
      this._changed();
      this._fire('history', { action: 'undo', entry: h });
    }
    return h || null;
  }

  redo() {
    if (this.history && typeof this.history.redo === 'function') {
      const cmd = this.history.redo();
      if (cmd) {
        this._changed();
        this._fire('history', { action: 'redo', entry: cmd });
      }
      return cmd;
    }
    const h = this.redoStack.pop();
    if (h) {
      this._restore(h.os, h.after);
      if (h.ikPolePatch?.chain && h.ikPolePatch.after) {
        h.ikPolePatch.chain.poleLocal = { ...h.ikPolePatch.after };
      }
      this.undoStack.push(h);
      this._changed();
      this._fire('history', { action: 'redo', entry: h });
    }
    return h || null;
  }

  cancel() {
    const d = this.drag;
    if (!d) return;
    this._restore(d.st.map((s) => s.o), d.before);
    if (d.ikMatch?.chain && d.ikPoleBefore) {
      d.ikMatch.chain.poleLocal = { ...d.ikPoleBefore };
    }
    if (d.key === 'boneTail' && !d.wasSelected && d.prevObjects) {
      this.attach(d.prevObjects);
    }
    this._end(d);
    try {
      if (this.domElement.hasPointerCapture && this.domElement.hasPointerCapture(d.id)) {
        this.domElement.releasePointerCapture(d.id);
      }
    } catch (_) { /* nada */ }
    this._changed();
    this._fire('dragging-changed', { value: false });
  }

  cancelPointer(pointerId) {
    if (pointerId == null) return;
    this._pointers.delete(pointerId);
    this._pointerTypes.delete(pointerId);
    if ((this._tap && this._tap.id === pointerId) || (this._holdState && this._holdState.id === pointerId)) {
      this._clearLongPress();
      this._tap = null;
      this._holdState = null;
    }
    if (this._autoMultiSnapshot && this._autoMultiSnapshot.id === pointerId) {
      this._autoMultiSnapshot = null;
    }
    if (this._rightTap && this._rightTap.id === pointerId) {
      this._rightTap = null;
    }
    if (this.boxDrag && this.boxDrag.id === pointerId) {
      this.cancelBoxDrag();
      return;
    }
    if (this.drag && this.drag.id === pointerId) {
      this.cancel();
      return;
    }
    try {
      if (this.domElement.hasPointerCapture && this.domElement.hasPointerCapture(pointerId)) {
        this.domElement.releasePointerCapture(pointerId);
      }
    } catch (_) { /* nada */ }
  }

  dispose() {
    if (this._disposed) return;
    this._clearLongPress();
    if (this.boxDrag) this.cancelBoxDrag();
    if (this.drag) this.cancel();
    this._disposed = true;
    this.enabled = false;
    this._pointers.clear();
    this._pointerTypes.clear();
    this._lastMoveEv = null;
    this._lastUpEv = null;
    this._tap = null;
    this._holdState = null;
    this._autoMultiSnapshot = null;
    this._rightTap = null;
    const d = this.domElement;
    d.removeEventListener('pointerdown', this._onDown, { capture: true });
    d.removeEventListener('pointermove', this._onMove);
    d.removeEventListener('pointerup', this._onUp);
    d.removeEventListener('pointercancel', this._onUp);
    d.removeEventListener('pointerleave', this._onLeave);
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', this._onMove);
      window.removeEventListener('pointerup', this._onUp, { capture: true });
      window.removeEventListener('pointercancel', this._onUp, { capture: true });
      window.removeEventListener('keydown', this._onKey);
      window.removeEventListener('keyup', this._onKey);
      window.removeEventListener('blur', this._onBlur);
      window.removeEventListener('resize', this._onInvalidateRect);
      window.removeEventListener('scroll', this._onInvalidateRect);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
    this.objects.length = 0;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    if (this._autoBoneHelper) { this._autoBoneHelper.dispose(); this._autoBoneHelper = null; }
    if (this._own && this.ov.parentNode) this.ov.parentNode.removeChild(this.ov);
    this.removeFromParent();
  }

  // El renderer llama onBeforeRender antes de dibujar la escena 3D y onAfterRender después.
  onBeforeRender(renderer, camera) {
    if (camera !== this.camera) return;
    const fid = renderer && renderer._frameId;
    if (fid !== undefined && fid === this._lastFrame) return;
    this._lastFrame = fid;
    this._draw2D(this.outliner.mode === 'gpu');
  }

  onAfterRender(renderer, scene, camera) {
    if (this.outliner.mode !== 'gpu') return;
    if (camera !== this.camera || !this.outline || !this.objects.length) return;
    if (!this._vis && !this.outlineWhenHidden) return;
    const fid = renderer && renderer._frameId;
    if (fid !== undefined && fid === this._lastGpuOutlineFrame) return;
    this._lastGpuOutlineFrame = fid;
    const yellowMulti = this.multiSelectMode || this.objects.length > 1;
    this.outliner.render(renderer, this.camera, this.objects, {
      activeColor: yellowMulti ? '#facc15' : ORANGE_ACTIVE,
      secondaryColor: yellowMulti ? '#fde047' : ORANGE,
    });
  }

  // ---------- historial y cancelación ----------
  _local(o) {
    return {
      p: o.position.clone(),
      q: o.quaternion.clone(),
      s: o.scale.clone(),
      pv: o.pivot ? o.pivot.clone() : new Vector3(),
    };
  }
  _restore(os, st) {
    os.forEach((o, i) => {
      o.position.copy(st[i].p);
      o.quaternion.copy(st[i].q);
      o.scale.copy(st[i].s);
      if (o.pivot && st[i].pv) o.pivot.copy(st[i].pv);
      if (o.updateMatrixWorld) o.updateMatrixWorld();
    });
  }
  _end(d) { this.drag = null; if (this.controls) this.controls.enabled = d.ctrl; }
  _changed() { this._fire('objectChange'); this._fire('change'); }
  _snap(kind) { const v = this[kind + 'Snap'], on = v != null; return on !== this.shift ? (v ?? SNAP_DEFAULT[kind]) : null; }

  // ---------- canvas superpuesto ----------
  _makeOverlay() {
    const cv = document.createElement('canvas');
    Object.assign(cv.style, { position: 'absolute', pointerEvents: 'none', left: '0px', top: '0px' });
    const p = this.domElement.parentNode;
    if (p) p.insertBefore(cv, this.domElement.nextSibling);
    return cv;
  }

  _layout() {
    const el = this.domElement;
    const W = el.clientWidth || el.width || 1;
    const H = el.clientHeight || el.height || 1;
    const dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, this.maxPixelRatio);
    const ov = this.ov;
    const pw = Math.max(1, Math.round(W * dpr));
    const ph = Math.max(1, Math.round(H * dpr));
    if (ov.width !== pw || ov.height !== ph) { ov.width = pw; ov.height = ph; this._rect = null; }
    this.W = W;
    this.H = H;
    this.dpr = dpr;
    if (this._own) {
      const box = el.offsetLeft + ',' + el.offsetTop + ',' + W + ',' + H;
      if (box !== this._box) {
        this._box = box;
        this._rect = null;
        const s = ov.style;
        s.left = el.offsetLeft + 'px';
        s.top = el.offsetTop + 'px';
        s.width = W + 'px';
        s.height = H + 'px';
      }
    }
  }

  _clear() {
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.ov.width, this.ov.height);
  }

  // ---------- delegaciones de proyección / picking / dibujo / transform ----------
  _proj(p) { return this._renderer2d.project(this.camera, p, this.W, this.H); }
  _frame() { return this._renderer2d.computeFrame(this); }
  _shapes(F) { return this._renderer2d.buildShapes(this, F); }
  _dist(s, x, y) { return this._renderer2d.distToShape(s, x, y); }
  _pick(x, y, touch) { return this._renderer2d.pick(this, x, y, touch, this._ray(x, y).direction); }
  _pickWithFrame(x, y, touch) { return this._renderer2d.pickWithFrame(this, x, y, touch, this._ray(x, y).direction); }

  draw(renderer = null) {
    if (this.outliner.mode === 'gpu' && renderer && !renderer.isContextLost?.() && typeof renderer.renderOutline === 'function' && this.outline && (this._vis || this.outlineWhenHidden) && this.objects.length) {
      const fid = renderer._frameId;
      if (fid === undefined || fid !== this._lastGpuOutlineFrame) {
        this._lastGpuOutlineFrame = fid;
        const yellowMulti = this.multiSelectMode || this.objects.length > 1;
        this.outliner.render(renderer, this.camera, this.objects, {
          activeColor: yellowMulti ? '#facc15' : ORANGE_ACTIVE,
          secondaryColor: yellowMulti ? '#fde047' : ORANGE,
        });
      }
      this._draw2D(true);
      return;
    }
    this._draw2D(false);
  }

  _draw2D(skipOutline) { this._renderer2d.draw2D(this, skipOutline); }

  _xy(e, forceRect = false) {
    const now = performance.now();
    if (forceRect || !this._rect || now - this._rectTime > 250) {
      this._layout();
      this._rect = this.domElement.getBoundingClientRect();
      this._rectTime = now;
    }
    return clientToLocalPointFromRect(this._rect, e, this.W, this.H);
  }

  _ray(x, y) { return screenRay(this.camera, this.ray, x, y, this.W, this.H); }
  _closestT(P, D, ray) { return closestT(P, D, ray); }
  _planeHit(P, n, ray) { return planeHit(P, n, ray); }
  _setWorld(o, pos, quat) { setWorldTransform(o, pos, quat); }

  _vibrateBoxSelect(isTouch = false) {
    const coarse =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
    if (!isTouch && !coarse) return false;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false;
    try {
      navigator.vibrate(45);
      return true;
    } catch (_) {
      return false;
    }
  }

  // ---------- interacción ----------
  _down(e) {
    if (!this.enabled) return;
    const pid = e.pointerId ?? 1;
    const pType = e.pointerType || 'mouse';
    if (pType === 'mouse' && (e.buttons === undefined || (e.buttons & ~1) === 0)) {
      for (const [id, pt] of this._pointerTypes) {
        if (id !== pid && pt === 'mouse') {
          this._pointers.delete(id);
          this._pointerTypes.delete(id);
        }
      }
    } else if (pType === 'touch' && e.isPrimary === true) {
      for (const [id, pt] of this._pointerTypes) {
        if (id !== pid && pt === 'touch') {
          this._pointers.delete(id);
          this._pointerTypes.delete(id);
        }
      }
    }
    this._pointers.add(pid);
    this._pointerTypes.set(pid, pType);
    this._clearLongPress();
    if (this._pointers.size > 1) {
      this._tap = null;
      this._holdState = null;
      this._autoMultiSnapshot = null;
      this._rightTap = null;
      if (this.boxDrag) this.cancelBoxDrag();
      if (this.drag) this.cancel();
      return;
    }
    if (e.pointerType === 'mouse' && e.button === 2) {
      this._rightTap = { x: e.clientX, y: e.clientY, t: performance.now(), id: pid };
      return;
    }

    const [x, y] = this._xy(e, true);
    const touch = e.pointerType !== 'mouse';

    if ((this.boneHelper || this.autoSelect || this.pickRigBones) && (e.pointerType !== 'mouse' || e.button === 0)) {
      this._tap = { x: e.clientX, y: e.clientY, t: performance.now(), id: pid, shift: !!e.shiftKey, longPressed: false };
      this._holdState = { id: pid, x: e.clientX, y: e.clientY, lx: x, ly: y, shift: !!e.shiftKey, touch };
      this._autoMultiSnapshot = null;

      if (this.autoSelect && this.picker && this.longPressMs > 0) {
        const snapClientX = e.clientX;
        const snapClientY = e.clientY;
        this._longPressTimer = setTimeout(() => {
          this._longPressTimer = 0;
          if (!this._tap || this._tap.id !== pid || this.drag || this.boxDrag || this._disposed || !this.enabled) return;
          const root = this.selectionRoot || this._sceneRoot();
          if (!root) return;
          const hit = this.picker.pick({ clientX: snapClientX, clientY: snapClientY }, this.camera, root);
          if (!hit) return;
          const targetObj = hit.type === 'bone' ? hit.bone : hit.object;
          if (!targetObj) return;
          this._autoMultiSnapshot = {
            id: pid,
            hadMulti: this.multiSelectMode,
            prevObjects: this.objects.slice(),
          };
          this._tap.longPressed = true;
          this._tap = null;
          if (this.controls && typeof this.controls.cancelPointer === 'function') {
            this.controls.cancelPointer(pid);
          }
          this.setMultiSelectMode(true);
          const cur = this.objects.slice();
          const pos = cur.indexOf(targetObj);
          if (pos < 0) cur.push(targetObj);
          else if (cur.length > 1) cur.splice(pos, 1);
          this.attach(cur);
          if (touch && typeof navigator !== 'undefined' && navigator.vibrate) {
            try { navigator.vibrate(18); } catch (_) {}
          }
          this._fire('pick', { hit, object: this.object, objects: this.objects.slice() });
        }, this.longPressMs);
      }

      if (this.autoSelect && this.boxSelectHoldMs > 0) {
        const holdPtrId = pid;
        this._boxHoldTimer = setTimeout(() => {
          this._boxHoldTimer = 0;
          const hold = this._holdState;
          if (!hold || hold.id !== holdPtrId || this.drag || this.boxDrag || this._disposed || !this.enabled) return;
          const root = this.selectionRoot || this._sceneRoot();
          if (!root) return;
          this.revertAutoMultiIfFromPress(holdPtrId);
          this._tap = null;
          const ctrlBefore = this.controls ? this.controls.enabled : true;
          if (this.controls && typeof this.controls.cancelPointer === 'function') {
            this.controls.cancelPointer(holdPtrId);
          }
          if (this.controls) this.controls.enabled = false;
          try { this.domElement.setPointerCapture(holdPtrId); } catch (_) { /* sin captura */ }
          this.boxDrag = {
            x0: hold.lx,
            y0: hold.ly,
            x1: hold.lx,
            y1: hold.ly,
            clientX0: hold.x,
            clientY0: hold.y,
            id: holdPtrId,
            shift: hold.shift || this.shift,
            additive: Boolean(hold.shift || this.shift || this.multiSelectMode),
            touch: hold.touch,
            armed: true,
            started: false,
            vibrated: false,
            ctrl: ctrlBefore,
          };
          if (this._vibrateBoxSelect(hold.touch)) {
            this.boxDrag.vibrated = true;
          }
          this._fire('boxselect-armed', { boxDrag: this.boxDrag });
          this._fire('change');
        }, this.boxSelectHoldMs);
      }
    }
    if (
      !this._vis ||
      (!this._editPivot && this._mode === 'select') ||
      !this.objects.length ||
      this.drag ||
      (e.pointerType === 'mouse' && e.button !== 0)
    ) {
      return;
    }

    const picked = this._pickWithFrame(x, y, touch);
    const s = picked ? picked.shape : null;
    const F = picked ? picked.frame : null;

    let rigHit = null;
    if (this.pickRigBones && !this._has3DSkeletonHelper() && !this._editPivot) {
      const rigHelper = this._getRigHelper();
      if (rigHelper && rigHelper.pickScreen) {
        rigHit = rigHelper.pickScreen(x, y, touch);
      }
    }

    if (
      rigHit &&
      rigHit.hitKind === 'tail' &&
      !e.shiftKey &&
      !this.multiSelectMode &&
      (!s || rigHit.px <= (touch ? 8 : 6))
    ) {
      const prevObjects = this.objects.slice();
      const wasSelected = this.objects.length === 1 && this.objects[0] === rigHit.bone;
      if (!wasSelected) this.attach(rigHit.bone);
      const rigF = F || this._frame();
      const r = rigF ? this._ray(x, y) : null;
      const d = rigF ? beginDrag(this, 'boneTail', rigF, r, x, y, e) : null;
      if (d) {
        d.rigHit = rigHit;
        d.wasSelected = wasSelected;
        d.prevObjects = prevObjects;
        e.stopImmediatePropagation();
        e.preventDefault();
        this._clearLongPress();
        this._tap = null;
        this._holdState = null;
        this._autoMultiSnapshot = null;
        this._rightTap = null;
        this.drag = d;
        if (this.controls) this.controls.enabled = false;
        try { this.domElement.setPointerCapture(e.pointerId); } catch (_) { /* sin captura */ }
        this.info = { mode: d.type, key: d.key, text: '' };
        this._fire('dragging-changed', { value: true });
        this._fire('dragstart', { mode: d.type, key: d.key, objects: this.objects.slice(), before: d.before });
        this._fire('change');
        return;
      }
      if (!wasSelected) this.attach(prevObjects);
    }

    if (!s || !F) return;

    const r = this._ray(x, y);
    const d = beginDrag(this, s.key, F, r, x, y, e);
    if (!d) return;

    e.stopImmediatePropagation();
    e.preventDefault();
    this._clearLongPress();
    this._tap = null;
    this._holdState = null;
    this._autoMultiSnapshot = null;
    this._rightTap = null;
    this.drag = d;
    if (this.controls) this.controls.enabled = false;
    try { this.domElement.setPointerCapture(e.pointerId); } catch (_) { /* sin captura */ }
    this.info = { mode: d.type, key: d.key, text: '' };
    this._fire('dragging-changed', { value: true });
    this._fire('dragstart', { mode: d.type, key: d.key, objects: this.objects.slice(), before: d.before });
    this._fire('change');
  }

  _move(e) {
    if (this._holdState && e.pointerId === this._holdState.id) {
      const tapTol = e.pointerType !== 'mouse' ? 10 : 5;
      if (Math.hypot(e.clientX - this._holdState.x, e.clientY - this._holdState.y) > tapTol) {
        this._clearLongPress();
        this._holdState = null;
      }
    }
    const bd = this.boxDrag;
    if (bd && e.pointerId === bd.id) {
      const [x, y] = this._xy(e);
      bd.x1 = x;
      bd.y1 = y;
      if (!bd.started && Math.hypot(x - bd.x0, y - bd.y0) >= 4) {
        bd.started = true;
        if (!bd.vibrated) {
          this._vibrateBoxSelect(bd.touch);
          bd.vibrated = true;
        }
        this._clearLongPress();
        this._holdState = null;
        this._tap = null;
      }
      this._fire('change');
      return;
    }
    const d = this.drag;
    if (!d) {
      if (e.pointerType === 'mouse' && this.enabled && this._vis && this.objects.length) {
        const [x, y] = this._xy(e);
        const s = this._pick(x, y, false);
        let h = s ? s.key : null;
        let hb = null;
        if (this.pickRigBones && !this._has3DSkeletonHelper()) {
          const rigHelper = this._getRigHelper();
          const rh = rigHelper && rigHelper.pickScreen ? rigHelper.pickScreen(x, y, false) : null;
          if (rh && (
            !h ||
            (rh.hitKind === 'tail' && !this._editPivot && this._mode !== 'select' && rh.px <= 6)
          )) {
            hb = rh.bone;
            h = null;
          }
        }
        if (h !== this.hover || hb !== this._hoverBone) {
          this.hover = h;
          this._hoverBone = hb;
          this.domElement.style.cursor = h || hb ? 'pointer' : '';
          this._fire('change');
        }
      }
      return;
    }
    if (e.pointerId !== d.id) return;
    const [x, y] = this._xy(e);
    if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < 3) return;
    d.moved = true;
    const r = this._ray(x, y);
    if (!updateDrag(this, d, r, x, y)) return;
    this._fire('drag', { text: d.text });
    this._changed();
  }

  _up(e) {
    const pid = e.pointerId ?? 1;
    const tracked =
      this._pointers.has(pid) ||
      (this.drag && this.drag.id === pid) ||
      (this.boxDrag && this.boxDrag.id === pid) ||
      (this._holdState && this._holdState.id === pid) ||
      (this._tap && this._tap.id === pid) ||
      (this._rightTap && this._rightTap.id === pid);
    if (!tracked) return;
    this._pointers.delete(pid);
    this._pointerTypes.delete(pid);
    this._clearLongPress();
    if (this._holdState && this._holdState.id === pid) this._holdState = null;
    if (this._autoMultiSnapshot && this._autoMultiSnapshot.id === pid) this._autoMultiSnapshot = null;
    const isCancel = e.type === 'pointercancel';
    const bd = this.boxDrag;
    if (bd && pid === bd.id) {
      this.boxDrag = null;
      if (this.controls) this.controls.enabled = bd.ctrl;
      try {
        if (this.domElement.hasPointerCapture && this.domElement.hasPointerCapture(pid)) {
          this.domElement.releasePointerCapture(pid);
        }
      } catch (_) { /* nada */ }
      if (!isCancel && bd.started) {
        this._tap = null;
        const selected = this._selectObjectsInBox(bd.x0, bd.y0, bd.x1, bd.y1, bd.additive);
        this._fire('boxselect-end', { objects: selected.slice() });
        this._fire('change');
        return;
      }
      this._tap = null;
      this._fire('boxselect-cancel');
      this._fire('change');
      return;
    }
    const onCanvas = !e.target || e.target === this.domElement;
    const rt = this._rightTap;
    if (rt && pid === rt.id) {
      this._rightTap = null;
      if (
        !isCancel &&
        onCanvas &&
        !this.drag &&
        this.deselectOnRightClick &&
        this.objects.length &&
        Math.hypot(e.clientX - rt.x, e.clientY - rt.y) <= 5 &&
        performance.now() - rt.t < 350
      ) {
        this.detach();
        this._lastSelectTap = { t: 0, obj: null };
        this._fire('pick', { hit: null, object: null, objects: [] });
        return;
      }
    }
    const tp = this._tap;
    if (tp && pid === tp.id) {
      this._tap = null;
      const touch = e.pointerType !== 'mouse';
      const tapTol = touch ? 14 : 6;
      const now = performance.now();
      if (!isCancel && onCanvas && !this.drag && Math.hypot(e.clientX - tp.x, e.clientY - tp.y) <= tapTol && now - tp.t < 900) {
        const [x, y] = this._xy(e);
        if (this._has3DSkeletonHelper() && this.boneHelper.pick) {
          this._ray(x, y);
          const bone = this.boneHelper.pick(this.ray.ray);
          if (bone) {
            this.attach(bone);
            this._lastSelectTap = { t: now, obj: bone };
            this._fire('pick', { hit: { type: 'bone', object: bone, bone }, object: bone, objects: this.objects.slice() });
            return;
          }
        }
        if (this.pickRigBones && this.objects.length && !this._has3DSkeletonHelper()) {
          const rigHelper = this._getRigHelper();
          const rigHit = rigHelper && rigHelper.pickScreen ? rigHelper.pickScreen(x, y, touch) : null;
          if (rigHit) {
            this._selectRigBone(rigHit, tp.shift || this.multiSelectMode);
            return;
          }
        }
        if (this.autoSelect && this.picker) {
          const root = this.selectionRoot || this._sceneRoot();
          if (root) {
            const hit = this.picker.pick(e, this.camera, root);
            if (!hit) {
              if (this.deselectOnEmpty && (!tp.shift || this.multiSelectMode) && (this.objects.length || this.multiSelectMode)) {
                this.detach();
              }
              this._lastSelectTap = { t: 0, obj: null };
              this._fire('pick', { hit: null, object: null, objects: [] });
            } else {
              const targetObj = hit.type === 'bone' ? hit.bone : hit.object;
              if (tp.shift || this.multiSelectMode) {
                const cur = this.objects.slice();
                const pos = cur.indexOf(targetObj);
                if (pos >= 0) cur.splice(pos, 1); else cur.push(targetObj);
                this.attach(cur);
                this._fire('pick', { hit, object: this.object, objects: this.objects.slice() });
              } else if (
                this.deselectOnDoubleTap &&
                !(hit.candidates && hit.candidates.length > 1) &&
                this.objects.length === 1 &&
                (this.objects[0] === targetObj || this._isDescendantOf(targetObj, this.objects[0])) &&
                now - this._lastSelectTap.t < 380 &&
                this._lastSelectTap.obj === this.objects[0]
              ) {
                this.detach();
                this._lastSelectTap = { t: 0, obj: null };
                this._fire('pick', { hit: null, object: null, objects: [] });
              } else {
                this.attach(targetObj);
                this._lastSelectTap = { t: now, obj: targetObj };
                this._fire('pick', { hit, object: targetObj, objects: this.objects.slice() });
              }
            }
            return;
          }
        }
      }
    }
    const d = this.drag;
    if (!d) {
      if (e.pointerType !== 'mouse') { this.hover = null; this._hoverBone = null; }
      return;
    }
    if (pid !== d.id) return;
    if (isCancel) {
      this.cancel();
      if (e.pointerType !== 'mouse') { this.hover = null; this._hoverBone = null; }
      return;
    }
    this._end(d);
    try { this.domElement.releasePointerCapture(pid); } catch (_) { /* nada */ }
    if (d.moved) {
      const ikPolePatch =
        d.ikMatch?.chain && d.ikPoleBefore && d.ikMatch.chain.poleLocal
          ? {
              chain: d.ikMatch.chain,
              before: { ...d.ikPoleBefore },
              after: {
                x: d.ikMatch.chain.poleLocal.x,
                y: d.ikMatch.chain.poleLocal.y,
                z: d.ikMatch.chain.poleLocal.z,
              },
            }
          : null;
      const h = { os: d.st.map((s) => s.o), before: d.before, after: d.st.map((s) => this._local(s.o)), ikPolePatch };
      this._fire('dragend', h);
      if (this.trackHistory) {
        if (this.history && typeof this.history.push === 'function') {
          this.history.push({ type: 'transform', os: h.os, before: h.before, after: h.after, ikPolePatch });
        } else {
          this.undoStack.push(h);
          this.redoStack.length = 0;
        }
        this._fire('history', { action: 'push', entry: h });
      }
    } else {
      const touch = e.pointerType !== 'mouse';
      const tapTol = touch ? 14 : 6;
      const isTap = Math.hypot(e.clientX - d.clientX0, e.clientY - d.clientY0) <= tapTol;
      if (d.key === 'boneTail' && d.rigHit) {
        if (isTap) {
          if (d.wasSelected) {
            this._selectRigBone(d.rigHit, d.shift);
          } else {
            const bone = d.rigHit.bone;
            const candidates = d.rigHit.candidates && d.rigHit.candidates.length ? d.rigHit.candidates : [bone];
            this._lastSelectTap = { t: performance.now(), obj: bone };
            const anims = this.picker && this.picker.mixer ? this.picker.mixer.findTracks(bone) : [];
            const hit = {
              type: 'bone',
              object: bone,
              bone,
              screenDistance: d.rigHit.px,
              candidates,
              distance: this._proj(_tmpVec.setFromMatrixPosition(bone.matrixWorld)).w,
              animations: anims,
              animation: anims.length && this.picker ? this.picker._animInfo(anims[0]) : null,
            };
            this._fire('pick', { hit, object: bone, objects: this.objects.slice() });
          }
        }
      } else {
        const canRigPick = isTap && this.pickRigBones && !this._has3DSkeletonHelper();
        const rigHelper = canRigPick ? this._getRigHelper() : null;
        const rigHit = rigHelper && rigHelper.pickScreen ? rigHelper.pickScreen(...this._xy(e), touch) : null;
        const isCenter = d.key === 'free' || d.key === 'uni';
        if (rigHit && (!isCenter || rigHit.bone !== this.object || (this.cycleOverlap && rigHit.candidates && rigHit.candidates.length > 1))) {
          this._selectRigBone(rigHit, d.shift);
        } else if (isCenter) {
          const now = performance.now();
          if (now - this._lastTap < 350) {
            this.setSpace(this._space === 'world' ? 'local' : 'world');
            this._lastTap = 0;
          } else {
            this._lastTap = now;
          }
        }
      }
    }
    if (e.pointerType !== 'mouse') { this.hover = null; this._hoverBone = null; }
    this._fire('dragging-changed', { value: false });
    this._fire('change');
  }
}
