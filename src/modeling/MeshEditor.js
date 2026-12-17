import { Vec3 } from '../math/Vec3.js';
import { Quat } from '../math/Quat.js';
import { Mat4 } from '../math/Mat4.js';
import { DEG2RAD } from '../math/utils.js';
import { Raycaster } from '../core/Raycaster.js';
import { clientToLocalPoint } from '../core/viewportCoords.js';
import { GizmoMade3d } from '../gizmo/GizmoMade3d.js';
import { GizmoRenderer2D } from '../gizmo/GizmoRenderer2D.js';
import { screenRay, SNAP_DEFAULT, LABEL } from '../gizmo/GizmoTransform.js';
import {
  ensureEditableBase,
  syncMeshSubsurf,
  snapshotMeshModelingState,
  restoreMeshModelingState,
  isSubsurfSupported,
  isUntouchedDefaultSubsurf,
  adjustMeshVertexDensity,
} from './SubdivisionSurface.js';
import {
  pickGizmoImpl,
  pickElementImpl,
  selectElementsInBoxImpl,
} from './meshEditor/picking.js';
import {
  getGizmoAxesImpl,
  buildProxyGizmoStateImpl,
  beginDragImpl,
  updateDragImpl,
} from './meshEditor/transform.js';
import {
  buildCutContextImpl,
  buildLoopPlanFromDragImpl,
} from './meshEditor/cutPreview.js';
import {
  projectBaseVertsImpl,
  drawMeshEditorOverlayImpl,
  drawBoxSelectRectImpl,
  drawCutPreviewImpl,
  drawPassiveCageImpl,
  drawActiveEditMeshImpl,
} from './meshEditor/overlay.js';

export const EDIT_SELECTION_MODES = ['vertex', 'edge', 'face'];
export const EDIT_TRANSFORM_MODES = ['select', 'translate', 'rotate', 'scale'];
export const EDIT_CUT_MODES = ['knife', 'loop'];

const _tmpVec = new Vec3();
const _numRel = new Vec3();
const _numQx = new Quat();
const _numQy = new Quat();
const _numQz = new Quat();
const _numDq = new Quat();

/**
 * Controlador interactivo de Edición 3D (vértices, aristas, caras, mover, rotar, escalar, extruir, dividir)
 * y renderizador 2D de jaulas de control para mallas con Subdivisión Suave.
 */
export class MeshEditor {
  constructor(opts = {}) {
    this.enabled = Boolean(opts.enabled);
    this.mesh = null;
    this.selectionMode = EDIT_SELECTION_MODES.includes(opts.selectionMode) ? opts.selectionMode : 'face';
    this.transformMode = EDIT_TRANSFORM_MODES.includes(opts.transformMode) ? opts.transformMode : 'translate';
    this.cutMode = EDIT_CUT_MODES.includes(opts.cutMode) ? opts.cutMode : 'knife';
    this.cutTool = null; // null | 'knife' | 'loop'
    this.space = opts.space === 'world' ? 'world' : 'local';
    this.snap = Boolean(opts.snap);
    this.size = opts.size ?? GizmoMade3d.SIZE;
    this.look = GizmoMade3d.LOOK;
    this.show = { X: true, Y: true, Z: true };

    this.selectedVertices = new Set();
    this.selectedEdges = new Set();
    this.selectedFaces = new Set();

    this.multiSelectMode = false;
    this.boxSelectMode = false;
    this.snapDivision = opts.snapDivision !== undefined ? Boolean(opts.snapDivision) : true;
    this.freeTopologyCut = opts.freeTopologyCut !== undefined ? Boolean(opts.freeTopologyCut) : false;
    this.longPressMs = opts.longPressMs ?? 360;
    this.boxSelectHoldMs = opts.boxSelectHoldMs ?? 1500;

    this.hoverElement = null; // { type, index }
    this.hoverGizmo = null;
    this.drag = null;
    this.cutDrag = null;
    this.boxDrag = null;
    this.info = { mode: 'select', key: null, text: '' };
    this.shift = false;

    this._renderer2d = new GizmoRenderer2D();
    this._ray = new Raycaster();
    this._cutInvMat = new Mat4();
    this._pointers = new Set();
    this._pointerTypes = new Map();
    this._tap = null;
    this._holdState = null;
    this._autoMultiSnapshot = null;
    this._longPressTimer = null;
    this._boxHoldTimer = null;
    this._captureEl = null;
    this._attached = null;
    this._cleanup = null;
    this._W = 1;
    this._H = 1;
    this._dpr = 1;
    this._normalMat3 = new Float32Array(9);
    this._lastSpaceTap = 0;
    this._numericSession = null;
  }

  static isEditable(obj) {
    return isSubsurfSupported(obj);
  }

  get baseMesh() {
    if (!this.mesh) return null;
    if (
      !this.mesh._subsurf ||
      !this.mesh._subsurf.baseMesh ||
      this.mesh._subsurfDirtyFromGeometry ||
      (this.mesh.geometry && this.mesh.geometry._modifiedBySculpt && !this.mesh.geometry._isGeneratedSubsurf)
    ) {
      ensureEditableBase(this.mesh);
    }
    return this.mesh._subsurf?.baseMesh || null;
  }

  getActiveSelectionSet() {
    if (this.selectionMode === 'vertex') return this.selectedVertices;
    if (this.selectionMode === 'edge') return this.selectedEdges;
    return this.selectedFaces;
  }

  setActiveSelectionSet(nextSet) {
    if (this.selectionMode === 'vertex') this.selectedVertices = nextSet;
    else if (this.selectionMode === 'edge') this.selectedEdges = nextSet;
    else this.selectedFaces = nextSet;
  }

  getSelectionCount() {
    return this.getActiveSelectionSet().size;
  }

  getStats() {
    const base = this.baseMesh;
    if (!base) return { verts: 0, edges: 0, faces: 0, selectedCount: 0, selectedVerts: 0 };
    const selVerts = base.getSelectedVertexIndices(this.selectionMode, this.getActiveSelectionSet());
    return {
      verts: base.verts.length,
      edges: base.getEdges().length,
      faces: base.faces.length,
      selectedCount: this.getSelectionCount(),
      selectedVerts: selVerts.size,
    };
  }

  setMesh(mesh) {
    if (this.drag) this.cancelDrag();
    if (this.cutDrag) this.cancelCutDrag();
    this.resetNumericSession();
    this.clearSelection();
    this.hoverElement = null;
    this.hoverGizmo = null;
    const prevMesh = this.mesh;
    if (prevMesh && prevMesh !== mesh && isUntouchedDefaultSubsurf(prevMesh)) {
      prevMesh._subsurf = null;
      prevMesh._subsurfDirtyFromGeometry = false;
    }
    if (!mesh || !isSubsurfSupported(mesh)) {
      this.mesh = null;
      this._attached?.onSelectionChange?.(this.getStats());
      return null;
    }
    ensureEditableBase(mesh);
    this.mesh = mesh;
    this._attached?.onSelectionChange?.(this.getStats());
    return mesh;
  }

  setSelectionMode(mode) {
    if (!EDIT_SELECTION_MODES.includes(mode) || mode === this.selectionMode) return this;
    const prevMode = this.selectionMode;
    const base = this.baseMesh;
    if (base) {
      const prevSet = this.getActiveSelectionSet();
      const nextSet = new Set();
      const topo = base.getTopology();

      if (prevMode === 'vertex') {
        if (mode === 'edge') {
          for (let ei = 0; ei < topo.edges.length; ei++) {
            const e = topo.edges[ei];
            if (prevSet.has(e.a) && prevSet.has(e.b)) nextSet.add(ei);
          }
        } else if (mode === 'face') {
          for (let fi = 0; fi < base.faces.length; fi++) {
            if (base.faces[fi].every((vi) => prevSet.has(vi))) nextSet.add(fi);
          }
        }
      } else if (prevMode === 'edge') {
        if (mode === 'vertex') {
          for (const ei of prevSet) {
            const e = topo.edges[ei];
            if (e) { nextSet.add(e.a); nextSet.add(e.b); }
          }
        } else if (mode === 'face') {
          for (let fi = 0; fi < base.faces.length; fi++) {
            const fe = topo.faceEdges[fi] || [];
            if (fe.length && fe.every((ei) => prevSet.has(ei))) nextSet.add(fi);
          }
        }
      } else if (prevMode === 'face') {
        if (mode === 'vertex') {
          for (const fi of prevSet) {
            const f = base.faces[fi];
            if (f) f.forEach((vi) => nextSet.add(vi));
          }
        } else if (mode === 'edge') {
          for (const fi of prevSet) {
            const fe = topo.faceEdges[fi] || [];
            fe.forEach((ei) => nextSet.add(ei));
          }
        }
      }

      this.selectionMode = mode;
      this.setActiveSelectionSet(nextSet);
    } else {
      this.selectionMode = mode;
    }

    this.resetNumericSession();
    this.hoverElement = null;
    this.hoverGizmo = null;
    this._attached?.onSelectionChange?.(this.getStats());
    return this;
  }

  setTransformMode(mode) {
    if (!EDIT_TRANSFORM_MODES.includes(mode)) return this;
    if (this.drag) this.cancelDrag();
    if (this.cutDrag) this.cancelCutDrag();
    this.resetNumericSession();
    this.cutTool = null;
    this.transformMode = mode;
    this.hoverGizmo = null;
    this._syncControlsForCutTool();
    this._attached?.onModeChange?.(mode);
    return this;
  }

  setCutMode(mode) {
    if (!EDIT_CUT_MODES.includes(mode)) return this;
    this.cutMode = mode;
    if (this.cutTool) this.cutTool = mode;
    this._syncControlsForCutTool();
    this._attached?.onModeChange?.(this.cutTool || this.transformMode);
    return this;
  }

  setCutTool(modeOrNull) {
    if (this.drag) this.cancelDrag();
    if (this.cutDrag) this.cancelCutDrag();
    if (!modeOrNull) {
      this.cutTool = null;
    } else {
      const m = EDIT_CUT_MODES.includes(modeOrNull) ? modeOrNull : this.cutMode;
      this.cutMode = m;
      this.cutTool = m;
    }
    this.hoverGizmo = null;
    const targetEl =
      typeof this._attached?.pointerDownTarget === 'function'
        ? this._attached.pointerDownTarget()
        : this._attached?.pointerDownTarget;
    if (targetEl && !this.cutTool) targetEl.style.cursor = '';
    this._syncControlsForCutTool();
    this._attached?.onModeChange?.(this.cutTool || this.transformMode);
    return this;
  }

  setSnapDivision(on) {
    this.snapDivision = Boolean(on);
    this._attached?.onModeChange?.(this.cutTool || this.transformMode);
    return this;
  }

  setFreeTopologyCut(on) {
    this.freeTopologyCut = Boolean(on);
    this._attached?.onModeChange?.(this.cutTool || this.transformMode);
    return this;
  }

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

  _syncControlsForCutTool() {
    const ctrl = this._attached?.getControls?.();
    if (!ctrl) return;
    if (this.enabled && this.cutTool === 'knife') {
      ctrl.enabled = false;
      if ('_dTheta' in ctrl) ctrl._dTheta = 0;
      if ('_dPhi' in ctrl) ctrl._dPhi = 0;
    } else {
      ctrl.enabled = this._attached?.getControlsEnabled ? Boolean(this._attached.getControlsEnabled()) : true;
    }
  }

  setSpace(space) {
    this.space = space === 'local' ? 'local' : 'world';
    this.resetNumericSession();
    return this;
  }

  setSnap(on) {
    this.snap = Boolean(on);
    return this;
  }

  setMultiSelectMode(on) {
    const next = Boolean(on);
    if (this.multiSelectMode === next) return this;
    this.multiSelectMode = next;
    this._attached?.onSelectionChange?.(this.getStats());
    this._attached?.onModeChange?.(this.cutTool || this.transformMode);
    return this;
  }

  setBoxSelectMode(on) {
    const next = Boolean(on);
    if (this.boxSelectMode === next) return this;
    this.boxSelectMode = next;
    if (!next && this.boxDrag) this.cancelBoxDrag();
    this._attached?.onModeChange?.(this.cutTool || this.transformMode);
    return this;
  }

  clearSelection({ exitMultiSelect = true } = {}) {
    this.selectedVertices.clear();
    this.selectedEdges.clear();
    this.selectedFaces.clear();
    this.resetNumericSession();
    if (exitMultiSelect) this.multiSelectMode = false;
    this._attached?.onSelectionChange?.(this.getStats());
  }

  selectAll() {
    const base = this.baseMesh;
    if (!base) return;
    this.resetNumericSession();
    const set = this.getActiveSelectionSet();
    const count =
      this.selectionMode === 'vertex'
        ? base.verts.length
        : this.selectionMode === 'edge'
        ? base.getEdges().length
        : base.faces.length;
    if (set.size === count && count > 0) {
      set.clear();
    } else {
      set.clear();
      for (let i = 0; i < count; i++) set.add(i);
    }
    this._attached?.onSelectionChange?.(this.getStats());
  }

  invertSelection() {
    const base = this.baseMesh;
    if (!base) return;
    this.resetNumericSession();
    const set = this.getActiveSelectionSet();
    const count =
      this.selectionMode === 'vertex'
        ? base.verts.length
        : this.selectionMode === 'edge'
        ? base.getEdges().length
        : base.faces.length;
    const next = new Set();
    for (let i = 0; i < count; i++) {
      if (!set.has(i)) next.add(i);
    }
    this.setActiveSelectionSet(next);
    this._attached?.onSelectionChange?.(this.getStats());
  }

  subdivideSelection(cuts = 1) {
    const mesh = this.mesh;
    const base = this.baseMesh;
    if (!mesh || !base) return { changed: false };

    const beforeState = snapshotMeshModelingState(mesh);
    const res = base.subdivideSelection(this.selectionMode, this.getActiveSelectionSet(), cuts);
    if (!res.changed) return res;

    this.resetNumericSession();
    this.setActiveSelectionSet(res.selected);
    syncMeshSubsurf(mesh);
    const afterState = snapshotMeshModelingState(mesh);

    this._attached?.onEditCommit?.({
      mesh,
      beforeState,
      afterState,
      label: 'Dividir geometría',
    });
    this._attached?.onSelectionChange?.(this.getStats());
    return { changed: true, stats: this.getStats() };
  }

  extrudeSelection(distance = 0.06) {
    const mesh = this.mesh;
    const base = this.baseMesh;
    if (!mesh || !base) return { changed: false };
    const sel = this.getActiveSelectionSet();
    if (!sel.size) return { changed: false, error: 'Selecciona primero caras, aristas o vértices para extruir.' };

    const beforeState = snapshotMeshModelingState(mesh);
    const res = base.extrudeSelection(this.selectionMode, sel, distance);
    if (!res.changed) return res;

    this.resetNumericSession();
    this.setActiveSelectionSet(res.selected);
    syncMeshSubsurf(mesh);
    const afterState = snapshotMeshModelingState(mesh);

    if (this.transformMode === 'select') {
      this.setTransformMode('translate');
    }

    this._attached?.onEditCommit?.({
      mesh,
      beforeState,
      afterState,
      label: 'Extruir selección',
    });
    this._attached?.onSelectionChange?.(this.getStats());
    return { changed: true, stats: this.getStats() };
  }

  deleteSelectedElements() {
    const mesh = this.mesh;
    const base = this.baseMesh;
    if (!mesh || !base) return { changed: false };
    const sel = this.getActiveSelectionSet();
    if (!sel.size) return { changed: false, error: 'No hay elementos seleccionados para eliminar.' };

    const beforeState = snapshotMeshModelingState(mesh);
    const res = base.deleteSelection(this.selectionMode, sel);
    if (!res.changed) return res;

    this.clearSelection();
    syncMeshSubsurf(mesh);
    const afterState = snapshotMeshModelingState(mesh);

    this._attached?.onEditCommit?.({
      mesh,
      beforeState,
      afterState,
      label: 'Eliminar elementos',
    });
    this._attached?.onSelectionChange?.(this.getStats());
    return { changed: true, stats: this.getStats() };
  }

  bevelSelection(width = 0.08, segments = 1) {
    const mesh = this.mesh;
    const base = this.baseMesh;
    if (!mesh || !base) return { changed: false };
    const sel = this.getActiveSelectionSet();
    if (!sel.size) return { changed: false, error: 'Selecciona caras, aristas o vértices para biselar.' };

    const beforeState = snapshotMeshModelingState(mesh);
    const res = base.bevelSelection(this.selectionMode, sel, width, segments);
    if (!res.changed) return res;

    this.resetNumericSession();
    this.setActiveSelectionSet(res.selected || new Set());
    syncMeshSubsurf(mesh);
    const afterState = snapshotMeshModelingState(mesh);

    this._attached?.onEditCommit?.({
      mesh,
      beforeState,
      afterState,
      label: 'Biselar selección',
    });
    this._attached?.onSelectionChange?.(this.getStats());
    return { changed: true, stats: this.getStats() };
  }

  fillOrBridgeSelection() {
    const mesh = this.mesh;
    const base = this.baseMesh;
    if (!mesh || !base) return { changed: false };
    const sel = this.getActiveSelectionSet();
    if (!sel.size) {
      return { changed: false, error: 'Selecciona un contorno abierto para rellenar o 2 bucles/caras para puente.' };
    }

    const beforeState = snapshotMeshModelingState(mesh);
    const res = base.fillOrBridge(this.selectionMode, sel);
    if (!res.changed) return res;

    this.resetNumericSession();
    if (res.selected && res.selected.size) {
      this.setActiveSelectionSet(res.selected);
    }
    syncMeshSubsurf(mesh);
    const afterState = snapshotMeshModelingState(mesh);

    this._attached?.onEditCommit?.({
      mesh,
      beforeState,
      afterState,
      label: res.op === 'bridge' ? 'Puente poligonal' : 'Rellenar hueco',
    });
    this._attached?.onSelectionChange?.(this.getStats());
    return { changed: true, op: res.op, createdFaces: res.createdFaces, stats: this.getStats() };
  }

  mergeByDistance(threshold = 0.005) {
    const mesh = this.mesh;
    const base = this.baseMesh;
    if (!mesh || !base) return { changed: false };
    const sel = this.getActiveSelectionSet();
    const selVerts = sel.size ? base.getSelectedVertexIndices(this.selectionMode, sel) : null;
    const targetVerts = selVerts && selVerts.size >= 2 ? selVerts : null;

    const beforeState = snapshotMeshModelingState(mesh);
    const res = base.mergeByDistance(threshold, targetVerts);
    if (!res.changed) {
      return { changed: false, error: 'No se encontraron vértices dentro de esa distancia para fusionar.' };
    }

    this.resetNumericSession();
    if (this.selectionMode === 'vertex' && res.selected?.size) {
      this.selectedVertices = res.selected;
    } else {
      this.clearSelection({ exitMultiSelect: false });
    }
    syncMeshSubsurf(mesh);
    const afterState = snapshotMeshModelingState(mesh);

    this._attached?.onEditCommit?.({
      mesh,
      beforeState,
      afterState,
      label: `Fusionar ${res.mergedCount} vértice(s)`,
    });
    this._attached?.onSelectionChange?.(this.getStats());
    return { changed: true, mergedCount: res.mergedCount, stats: this.getStats() };
  }

  setSelectionCrease(value) {
    const mesh = this.mesh;
    const base = this.baseMesh;
    if (!mesh || !base) return { changed: false };
    const sel = this.getActiveSelectionSet();
    if (!sel.size) return { changed: false, error: 'Selecciona aristas, caras o vértices primero.' };

    const beforeState = snapshotMeshModelingState(mesh);
    const res = base.setSelectionCrease(this.selectionMode, sel, value);
    if (!res.changed) return res;

    syncMeshSubsurf(mesh);
    const afterState = snapshotMeshModelingState(mesh);

    this._attached?.onEditCommit?.({
      mesh,
      beforeState,
      afterState,
      label: `Dureza de arista (${Math.round(res.value * 100)}%)`,
    });
    this._attached?.onSelectionChange?.(this.getStats());
    return { changed: true, count: res.count, value: res.value };
  }

  getSelectionAverageCrease() {
    const base = this.baseMesh;
    if (!base) return 0;
    return base.getSelectionAverageCrease(this.selectionMode, this.getActiveSelectionSet());
  }

  adjustVertexDensity(opts = {}) {
    const mesh = this.mesh;
    const base = this.baseMesh;
    if (!mesh || !base) return { changed: false, error: 'No hay malla activa para editar.' };

    const beforeState = snapshotMeshModelingState(mesh);
    const res = adjustMeshVertexDensity(base, opts);
    if (!res.changed) return res;

    this.clearSelection({ exitMultiSelect: false });
    syncMeshSubsurf(mesh);
    const afterState = snapshotMeshModelingState(mesh);

    this._attached?.onEditCommit?.({
      mesh,
      beforeState,
      afterState,
      label: `Ajustar densidad (${res.beforeVerts} → ${res.afterVerts} V)`,
    });
    this._attached?.onSelectionChange?.(this.getStats());
    return {
      changed: true,
      beforeVerts: res.beforeVerts,
      afterVerts: res.afterVerts,
      originVerts: res.originVerts,
      faceCount: res.faceCount,
      stats: this.getStats(),
    };
  }

  getSelectionCentroidLocal(out = new Vec3()) {
    const base = this.baseMesh;
    if (!base) return null;
    const selVerts = base.getSelectedVertexIndices(this.selectionMode, this.getActiveSelectionSet());
    if (!selVerts.size) return null;
    out.set(0, 0, 0);
    for (const vi of selVerts) {
      const v = base.verts[vi];
      if (!v) continue;
      out.x += v.x;
      out.y += v.y;
      out.z += v.z;
    }
    out.multiplyScalar(1 / selVerts.size);
    return out;
  }

  resetNumericSession() {
    this._numericSession = null;
    return this;
  }

  _getNumericSelectionSignature() {
    const base = this.baseMesh;
    if (!this.mesh || !base) return '';
    const sel = this.getActiveSelectionSet();
    if (!sel || !sel.size) return '';
    const ids = Array.from(sel).sort((a, b) => a - b);
    return `${this.mesh.id}:${this.selectionMode}:${this.space}:${ids.join(',')}`;
  }

  _ensureNumericSession(mode) {
    const sig = this._getNumericSelectionSignature();
    if (!sig) {
      this._numericSession = null;
      return null;
    }
    const existing = this._numericSession;
    if (existing && existing.sig === sig && existing.mode === mode) {
      return existing;
    }
    const base = this.baseMesh;
    const mesh = this.mesh;
    if (!base || !mesh) return null;
    const selVerts = base.getSelectedVertexIndices(this.selectionMode, this.getActiveSelectionSet());
    if (!selVerts.size) return null;

    mesh.updateWorldMatrix(true, false);
    const matWorld = mesh.matrixWorld.clone();
    const invWorld = new Mat4().copyInverse(matWorld);
    const P0 = this._getSelectionCentroidWorld(new Vec3());
    if (!P0) return null;
    const rawAx = this.getGizmoAxes();
    const ax = {
      x: rawAx.x.clone().normalize(),
      y: rawAx.y.clone().normalize(),
      z: rawAx.z.clone().normalize(),
    };
    const startWorld = new Map();
    for (const vi of selVerts) {
      const v = base.verts[vi];
      if (!v) continue;
      startWorld.set(vi, new Vec3(v.x, v.y, v.z).applyMatrix4(matWorld));
    }

    this._numericSession = {
      sig,
      mode,
      matWorld,
      invWorld,
      P0,
      ax,
      startWorld,
      rotDeg: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    };
    return this._numericSession;
  }

  getSelectionNumericRotateDeg() {
    const sig = this._getNumericSelectionSignature();
    const s = this._numericSession;
    if (s && sig && s.sig === sig && s.mode === 'rotate') {
      return { x: s.rotDeg.x, y: s.rotDeg.y, z: s.rotDeg.z };
    }
    return { x: 0, y: 0, z: 0 };
  }

  getSelectionNumericScale() {
    const sig = this._getNumericSelectionSignature();
    const s = this._numericSession;
    if (s && sig && s.sig === sig && s.mode === 'scale') {
      return { x: s.scale.x, y: s.scale.y, z: s.scale.z };
    }
    return { x: 1, y: 1, z: 1 };
  }

  setSelectionNumericRotateAxis(axis, degValue) {
    if (axis !== 'x' && axis !== 'y' && axis !== 'z') return false;
    const deg = Number(degValue);
    if (!Number.isFinite(deg)) return false;
    const s = this._ensureNumericSession('rotate');
    if (!s) return false;
    const base = this.baseMesh;
    const mesh = this.mesh;
    if (!base || !mesh) return false;
    s.rotDeg[axis] = deg;

    const qx = _numQx.setFromAxisAngle(s.ax.x, s.rotDeg.x * DEG2RAD);
    const qy = _numQy.setFromAxisAngle(s.ax.y, s.rotDeg.y * DEG2RAD);
    const qz = _numQz.setFromAxisAngle(s.ax.z, s.rotDeg.z * DEG2RAD);
    const dq = _numDq.copy(qz).multiply(qy).multiply(qx).normalize();

    for (const [vi, w0] of s.startWorld.entries()) {
      const v = base.verts[vi];
      if (!v) continue;
      _tmpVec.copy(w0).sub(s.P0).applyQuaternion(dq).add(s.P0).applyMatrix4(s.invWorld);
      v.x = _tmpVec.x;
      v.y = _tmpVec.y;
      v.z = _tmpVec.z;
    }
    base.invalidateTopology();
    syncMeshSubsurf(mesh);
    return true;
  }

  setSelectionNumericScaleAxis(axis, scaleValue) {
    if (axis !== 'x' && axis !== 'y' && axis !== 'z') return false;
    const raw = Number(scaleValue);
    if (!Number.isFinite(raw)) return false;
    const s = this._ensureNumericSession('scale');
    if (!s) return false;
    const base = this.baseMesh;
    const mesh = this.mesh;
    if (!base || !mesh) return false;
    const safe = Math.abs(raw) < 1e-4 ? (raw < 0 ? -1e-4 : 1e-4) : raw;
    s.scale[axis] = safe;

    const sx = s.scale.x;
    const sy = s.scale.y;
    const sz = s.scale.z;

    for (const [vi, w0] of s.startWorld.entries()) {
      const v = base.verts[vi];
      if (!v) continue;
      const rel = _numRel.copy(w0).sub(s.P0);
      const cx = rel.dot(s.ax.x) * sx;
      const cy = rel.dot(s.ax.y) * sy;
      const cz = rel.dot(s.ax.z) * sz;
      _tmpVec
        .copy(s.P0)
        .addScaledVector(s.ax.x, cx)
        .addScaledVector(s.ax.y, cy)
        .addScaledVector(s.ax.z, cz)
        .applyMatrix4(s.invWorld);
      v.x = _tmpVec.x;
      v.y = _tmpVec.y;
      v.z = _tmpVec.z;
    }
    base.invalidateTopology();
    syncMeshSubsurf(mesh);
    return true;
  }

  translateSelectionLocal(dx = 0, dy = 0, dz = 0) {
    const mesh = this.mesh;
    const base = this.baseMesh;
    if (!mesh || !base) return false;
    const selVerts = base.getSelectedVertexIndices(this.selectionMode, this.getActiveSelectionSet());
    if (!selVerts.size) return false;
    this.resetNumericSession();
    for (const vi of selVerts) {
      const v = base.verts[vi];
      if (!v) continue;
      v.x += dx;
      v.y += dy;
      v.z += dz;
    }
    base.invalidateTopology();
    syncMeshSubsurf(mesh);
    return true;
  }

  setSelectionCentroidAxis(axis, value) {
    if (axis !== 'x' && axis !== 'y' && axis !== 'z') return false;
    const val = Number(value);
    if (!Number.isFinite(val)) return false;
    const c = this.getSelectionCentroidLocal(_tmpVec);
    if (!c) return false;
    const delta = val - c[axis];
    return this.translateSelectionLocal(
      axis === 'x' ? delta : 0,
      axis === 'y' ? delta : 0,
      axis === 'z' ? delta : 0
    );
  }

  _getSelectionCentroidWorld(out = new Vec3()) {
    const mesh = this.mesh;
    const base = this.baseMesh;
    if (!mesh || !base) return null;
    const selVerts = base.getSelectedVertexIndices(this.selectionMode, this.getActiveSelectionSet());
    if (!selVerts.size) return null;
    mesh.updateWorldMatrix(true, false);
    out.set(0, 0, 0);
    for (const vi of selVerts) {
      const v = base.verts[vi];
      _tmpVec.set(v.x, v.y, v.z).applyMatrix4(mesh.matrixWorld);
      out.add(_tmpVec);
    }
    out.multiplyScalar(1 / selVerts.size);
    return out;
  }

  _localDirToWorld(lx, ly, lz, out = new Vec3()) {
    const e = this.mesh.matrixWorld.elements;
    out.set(
      e[0] * lx + e[4] * ly + e[8] * lz,
      e[1] * lx + e[5] * ly + e[9] * lz,
      e[2] * lx + e[6] * ly + e[10] * lz
    );
    const len = out.length();
    return len > 1e-8 ? out.multiplyScalar(1 / len) : null;
  }

  _localNormalToWorld(lx, ly, lz, out = new Vec3()) {
    const m = this._normalMat3;
    out.set(
      m[0] * lx + m[3] * ly + m[6] * lz,
      m[1] * lx + m[4] * ly + m[7] * lz,
      m[2] * lx + m[5] * ly + m[8] * lz
    );
    const len = out.length();
    return len > 1e-8 ? out.multiplyScalar(1 / len) : null;
  }

  getGizmoAxes() {
    return getGizmoAxesImpl(this);
  }

  _buildProxyGizmoState(camera, W, H) {
    return buildProxyGizmoStateImpl(this, camera, W, H);
  }

  _pickGizmo(camera, x, y, touch) {
    return pickGizmoImpl(this, camera, x, y, touch);
  }

  _pickElement(camera, x, y, touch) {
    return pickElementImpl(this, camera, x, y, touch);
  }

  _snapVal(kind) {
    const on = this.snap !== this.shift;
    return on ? SNAP_DEFAULT[kind] : null;
  }

  _beginDrag(pickRes, x, y, e) {
    return beginDragImpl(this, pickRes, x, y, e);
  }

  _updateDrag(d, ray, x, y) {
    return updateDragImpl(this, d, ray, x, y);
  }

  cancelDrag() {
    const d = this.drag;
    if (!d) return false;
    restoreMeshModelingState(this.mesh, d.beforeState);
    this.drag = null;
    this.info = { mode: this.transformMode, key: null, text: '' };
    const ctrl = this._attached?.getControls?.();
    if (ctrl) ctrl.enabled = this._attached?.getControlsEnabled ? Boolean(this._attached.getControlsEnabled()) : d.ctrl;
    this._releasePointerCapture(d.id);
    this._attached?.onReadoutChange?.('');
    return true;
  }

  cancelCutDrag() {
    const cd = this.cutDrag;
    if (!cd) return false;
    this.cutDrag = null;
    const ctrl = this._attached?.getControls?.();
    if (ctrl) ctrl.enabled = this._attached?.getControlsEnabled ? Boolean(this._attached.getControlsEnabled()) : cd.ctrl;
    this._releasePointerCapture(cd.id);
    this._attached?.onReadoutChange?.('');
    return true;
  }

  cancelBoxDrag() {
    const bd = this.boxDrag;
    if (!bd) return false;
    this.boxDrag = null;
    const ctrl = this._attached?.getControls?.();
    if (ctrl) ctrl.enabled = this._attached?.getControlsEnabled ? Boolean(this._attached.getControlsEnabled()) : bd.ctrl;
    this._releasePointerCapture(bd.id);
    this._attached?.onReadoutChange?.('');
    return true;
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
    if (this.drag && this.drag.id === pointerId) this.cancelDrag();
    if (this.cutDrag && this.cutDrag.id === pointerId) this.cancelCutDrag();
    if (this.boxDrag && this.boxDrag.id === pointerId) this.cancelBoxDrag();
    this._releasePointerCapture(pointerId);
  }

  _clearLongPress() {
    if (this._longPressTimer) {
      clearTimeout(this._longPressTimer);
      this._longPressTimer = null;
    }
    if (this._boxHoldTimer) {
      clearTimeout(this._boxHoldTimer);
      this._boxHoldTimer = null;
    }
  }

  revertAutoMultiIfFromPress(pointerId = null) {
    const snap = this._autoMultiSnapshot;
    if (!snap) return false;
    if (pointerId != null && snap.id !== pointerId) return false;
    this._autoMultiSnapshot = null;
    this.multiSelectMode = snap.hadMulti;
    if (this.selectionMode === snap.mode) {
      this.setActiveSelectionSet(new Set(snap.prevSet));
    }
    this._attached?.onSelectionChange?.(this.getStats());
    this._attached?.onModeChange?.(this.cutTool || this.transformMode);
    return true;
  }

  _selectElementsInBox(camera, x0, y0, x1, y1, additive = false) {
    return selectElementsInBoxImpl(this, camera, x0, y0, x1, y1, additive);
  }

  setEnabled(on) {
    const next = Boolean(on);
    if (!next && this.drag) this.cancelDrag();
    if (!next && this.cutDrag) this.cancelCutDrag();
    if (!next && this.boxDrag) this.cancelBoxDrag();
    this._clearLongPress();
    this._holdState = null;
    this._autoMultiSnapshot = null;
    this.enabled = next;
    if (!next) {
      this.cutTool = null;
      this.boxSelectMode = false;
      this.multiSelectMode = false;
      this._releasePointerCapture();
      this._pointers.clear();
      this._pointerTypes.clear();
      this._tap = null;
      this.hoverElement = null;
      this.hoverGizmo = null;
    }
    this._syncControlsForCutTool();
    return this;
  }

  _syncOverlaySize(canvas, opts = {}) {
    const refEl = opts.referenceElement || canvas;
    const cssW = Math.max(1, opts.width || refEl.clientWidth || canvas.clientWidth || 1);
    const cssH = Math.max(1, opts.height || refEl.clientHeight || canvas.clientHeight || 1);
    const dpr = Math.min((typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1, opts.maxDpr ?? 2);
    const pw = Math.round(cssW * dpr);
    const ph = Math.round(cssH * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    this._W = cssW;
    this._H = cssH;
    this._dpr = dpr;
    return { cssW, cssH, dpr };
  }

  _buildCutContext(camera, x0, y0, x1, y1) {
    return buildCutContextImpl(this, camera, x0, y0, x1, y1);
  }

  _buildLoopPlanFromDrag(camera, x0, y0, x1, y1, lockedVertical = null) {
    return buildLoopPlanFromDragImpl(this, camera, x0, y0, x1, y1, lockedVertical);
  }

  drawOverlay(canvas, camera, cageMeshes = [], opts = {}) {
    return drawMeshEditorOverlayImpl(this, canvas, camera, cageMeshes, opts);
  }

  _drawBoxSelectRect(ctx, bd) {
    drawBoxSelectRectImpl(this, ctx, bd);
  }

  _drawCutPreview(ctx, camera, mesh, cd, W, H) {
    drawCutPreviewImpl(this, ctx, camera, mesh, cd, W, H);
  }

  _projectBaseVerts(camera, mesh, base, W, H) {
    return projectBaseVertsImpl(this, camera, mesh, base, W, H);
  }

  _drawPassiveCage(ctx, camera, mesh, base, W, H, isSelected, isMulti = false) {
    drawPassiveCageImpl(this, ctx, camera, mesh, base, W, H, isSelected, isMulti);
  }

  _drawActiveEditMesh(ctx, camera, mesh, base, W, H) {
    drawActiveEditMeshImpl(this, ctx, camera, mesh, base, W, H);
  }

  _pickSwitchTarget(camera, x, y, targets) {
    if (!camera || !Array.isArray(targets) || !targets.length) return null;
    const candidates = [];
    for (let i = 0; i < targets.length; i++) {
      const m = targets[i];
      if (m && m !== this.mesh && MeshEditor.isEditable(m)) {
        candidates.push(m);
      }
    }
    if (!candidates.length) return null;
    const ndcX = (x / Math.max(1, this._W || 1)) * 2 - 1;
    const ndcY = -(y / Math.max(1, this._H || 1)) * 2 + 1;
    this._ray.setFromCamera({ x: ndcX, y: ndcY }, camera);
    const hits = this._ray.intersectObjects(candidates, false);
    for (let i = 0; i < hits.length; i++) {
      const obj = hits[i]?.object;
      if (obj && obj !== this.mesh && MeshEditor.isEditable(obj)) {
        return obj;
      }
    }
    return null;
  }

  _releasePointerCapture(pointerId = null) {
    if (!this._captureEl) return;
    try {
      if (pointerId !== null && this._captureEl.hasPointerCapture?.(pointerId)) {
        this._captureEl.releasePointerCapture(pointerId);
      }
    } catch (_) {}
    this._captureEl = null;
  }

  attach(opts = {}) {
    this.detach();
    const domElement = opts.domElement;
    if (!domElement || typeof domElement.addEventListener !== 'function') return this;
    this._attached = opts;

    const resolveTarget = () =>
      typeof opts.pointerDownTarget === 'function'
        ? opts.pointerDownTarget()
        : (opts.pointerDownTarget || domElement);
    const resolveCamera = () => (typeof opts.getCamera === 'function' ? opts.getCamera() : opts.camera);
    const resolveControls = () => (typeof opts.getControls === 'function' ? opts.getControls() : opts.controls);
    const resolveControlsEnabled = () =>
      typeof opts.getControlsEnabled === 'function' ? Boolean(opts.getControlsEnabled()) : true;

    const toXY = (e) => {
      const rectEl = resolveTarget() || domElement;
      return clientToLocalPoint(rectEl, e, this._W, this._H);
    };

    const onPointerDown = (e) => {
      if (!this.enabled) return;
      const targetEl = resolveTarget();
      if (targetEl && e.target !== targetEl) return;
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

      if (this._pointers.size > 1) {
        this._clearLongPress();
        this._tap = null;
        this._holdState = null;
        this._autoMultiSnapshot = null;
        if (this.drag) this.cancelDrag();
        if (this.cutDrag) this.cancelCutDrag();
        if (this.boxDrag) this.cancelBoxDrag();
        const ctrl = resolveControls();
        if (ctrl) ctrl.enabled = resolveControlsEnabled();
        return;
      }

      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const cam = resolveCamera();
      if (!cam || !this.mesh) return;
      const [x, y] = toXY(e);
      const touch = e.pointerType !== 'mouse';

      if (this.cutTool) {
        if (this.cutTool === 'loop') {
          this.mesh.updateWorldMatrix(true, false);
          const ray = screenRay(cam, this._ray, x, y, this._W, this._H);
          this._cutInvMat.copyInverse(this.mesh.matrixWorld);
          const hitBase = this.baseMesh ? this.baseMesh.raycastFace(ray, this._cutInvMat) : null;
          const hitMesh = hitBase ? null : this._ray.intersectObject(this.mesh, false);
          if (!hitBase && (!hitMesh || !hitMesh.length)) {
            return;
          }
        }
        e.stopImmediatePropagation();
        e.preventDefault();
        const ctrl = resolveControls();
        this.cutDrag = {
          mode: this.cutTool,
          x0: x,
          y0: y,
          x1: x,
          y1: y,
          id: e.pointerId,
          ctrl: ctrl?.enabled ?? true,
          lockedVertical: null,
          preview: null,
        };
        if (ctrl) ctrl.enabled = false;
        this._captureEl = targetEl || domElement;
        try { this._captureEl.setPointerCapture(e.pointerId); } catch (_) {}
        this._attached?.onReadoutChange?.(
          this.cutTool === 'loop'
            ? 'Arrastra → corte vertical · Arrastra ↑↓ corte horizontal'
            : 'Traza una línea sobre las caras para cortar'
        );
        return;
      }

      const gPick = this._pickGizmo(cam, x, y, touch);
      if (gPick) {
        const d = this._beginDrag(gPick, x, y, e);
        if (d) {
          e.stopImmediatePropagation();
          e.preventDefault();
          this.drag = d;
          this._tap = null;
          this._holdState = null;
          this._autoMultiSnapshot = null;
          this._clearLongPress();
          const ctrl = resolveControls();
          if (ctrl) ctrl.enabled = false;
          this._captureEl = targetEl || domElement;
          try { this._captureEl.setPointerCapture(e.pointerId); } catch (_) {}
          this.info = { mode: d.type, key: d.key, text: '' };
          this._attached?.onReadoutChange?.('');
          return;
        }
      }

      const useBoxDrag = this.boxSelectMode;
      if (useBoxDrag) {
        e.stopImmediatePropagation();
        e.preventDefault();
        const ctrl = resolveControls();
        this.boxDrag = {
          x0: x,
          y0: y,
          x1: x,
          y1: y,
          clientX0: e.clientX,
          clientY0: e.clientY,
          id: e.pointerId,
          shift: !!e.shiftKey,
          additive: Boolean(e.shiftKey || this.multiSelectMode),
          touch,
          armed: false,
          started: false,
          vibrated: false,
          ctrl: ctrl?.enabled ?? true,
        };
        if (ctrl) ctrl.enabled = false;
        this._captureEl = targetEl || domElement;
        try { this._captureEl.setPointerCapture(e.pointerId); } catch (_) {}
      }

      this._tap = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, shift: !!e.shiftKey };
      this._holdState = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: x, ly: y, shift: !!e.shiftKey, touch };
      this._autoMultiSnapshot = null;
      this._clearLongPress();
      const pointerId = e.pointerId;
      const startClientX = e.clientX;
      const startClientY = e.clientY;
      this._longPressTimer = setTimeout(() => {
        this._longPressTimer = null;
        if (!this.enabled || this.drag || this.cutDrag || this.boxDrag?.started) return;
        const activeTap = this._tap;
        if (!activeTap || activeTap.id !== pointerId) return;
        const activeCam = resolveCamera();
        if (!activeCam || !this.mesh) return;
        const rectEl = resolveTarget() || domElement;
        const [px, py] = clientToLocalPoint(
          rectEl,
          { clientX: startClientX, clientY: startClientY },
          this._W,
          this._H
        );
        const hit = this._pickElement(activeCam, px, py, touch);
        if (!hit) return;

        this._autoMultiSnapshot = {
          id: pointerId,
          hadMulti: this.multiSelectMode,
          mode: this.selectionMode,
          prevSet: new Set(this.getActiveSelectionSet()),
        };
        this.multiSelectMode = true;
        this._tap = null;
        if (this.boxDrag && this.boxDrag.id === pointerId && !this.boxDrag.started) {
          this.cancelBoxDrag();
        }
        const ctrl = resolveControls();
        if (ctrl && typeof ctrl.cancelPointer === 'function') {
          ctrl.cancelPointer(pointerId);
        }
        const set = this.getActiveSelectionSet();
        set.add(hit.index);
        this._attached?.onSelectionChange?.(this.getStats());
        this._attached?.onModeChange?.(this.cutTool || this.transformMode);
        this._attached?.onReadoutChange?.('Selección múltiple activa (amarillo) · Toca más elementos');
      }, this.longPressMs);

      if (!useBoxDrag && this.boxSelectHoldMs > 0) {
        this._boxHoldTimer = setTimeout(() => {
          this._boxHoldTimer = null;
          if (!this.enabled || this.drag || this.cutDrag || this.boxDrag) return;
          const hold = this._holdState;
          if (!hold || hold.id !== pointerId) return;
          this.revertAutoMultiIfFromPress(pointerId);
          this._tap = null;
          const ctrl = resolveControls();
          const ctrlEnabledBefore = resolveControlsEnabled();
          if (ctrl && typeof ctrl.cancelPointer === 'function') {
            ctrl.cancelPointer(pointerId);
          }
          if (ctrl) ctrl.enabled = false;
          this._captureEl = targetEl || domElement;
          try { this._captureEl.setPointerCapture(pointerId); } catch (_) {}
          this.boxDrag = {
            x0: hold.lx,
            y0: hold.ly,
            x1: hold.lx,
            y1: hold.ly,
            clientX0: hold.x,
            clientY0: hold.y,
            id: pointerId,
            shift: hold.shift || this.shift,
            additive: Boolean(hold.shift || this.shift || this.multiSelectMode),
            touch: hold.touch,
            armed: true,
            started: false,
            vibrated: false,
            ctrl: ctrlEnabledBefore,
          };
          if (this._vibrateBoxSelect(hold.touch)) {
            this.boxDrag.vibrated = true;
          }
          this._attached?.onReadoutChange?.('Recuadro activo · Arrastra para seleccionar');
        }, this.boxSelectHoldMs);
      }
    };

    const onPointerMove = (e) => {
      if (!this.enabled) return;
      this.shift = e.shiftKey;
      const cam = resolveCamera();
      if (!cam || !this.mesh) return;
      const [x, y] = toXY(e);

      if (this._holdState && e.pointerId === this._holdState.id) {
        const moveTol = e.pointerType !== 'mouse' ? 10 : 5;
        if (Math.hypot(e.clientX - this._holdState.x, e.clientY - this._holdState.y) > moveTol) {
          this._clearLongPress();
          this._holdState = null;
        }
      }

      if (this.cutDrag && e.pointerId === this.cutDrag.id) {
        this.cutDrag.x1 = x;
        this.cutDrag.y1 = y;
        const dist = Math.hypot(x - this.cutDrag.x0, y - this.cutDrag.y0);
        if (this.cutDrag.mode === 'loop' && dist >= 6) {
          if (this.cutDrag.lockedVertical === null && dist >= 8) {
            this.cutDrag.lockedVertical = Math.abs(x - this.cutDrag.x0) >= Math.abs(y - this.cutDrag.y0);
          }
          const plan = this._buildLoopPlanFromDrag(
            cam,
            this.cutDrag.x0,
            this.cutDrag.y0,
            x,
            y,
            this.cutDrag.lockedVertical
          );
          this.cutDrag.preview = plan;
          if (plan) {
            this._attached?.onReadoutChange?.(
              plan.isVerticalCut ? 'Bucle 360° · Corte VERTICAL (fijado)' : 'Bucle 360° · Corte HORIZONTAL (fijado)'
            );
          }
        } else if (this.cutDrag.mode === 'knife' && dist >= 6) {
          this._attached?.onReadoutChange?.(`Corte libre · ${Math.round(dist)} px`);
        }
        return;
      }

      if (this.boxDrag && e.pointerId === this.boxDrag.id) {
        this.boxDrag.x1 = x;
        this.boxDrag.y1 = y;
        const dist = Math.hypot(x - this.boxDrag.x0, y - this.boxDrag.y0);
        const startTol = this.boxDrag.armed ? 4 : 6;
        if (!this.boxDrag.started && dist >= startTol) {
          this.boxDrag.started = true;
          if (!this.boxDrag.vibrated) {
            this._vibrateBoxSelect(this.boxDrag.touch);
            this.boxDrag.vibrated = true;
          }
          this._clearLongPress();
          this._holdState = null;
          this._tap = null;
        }
        if (this.boxDrag.started) {
          const w = Math.abs(this.boxDrag.x1 - this.boxDrag.x0);
          const h = Math.abs(this.boxDrag.y1 - this.boxDrag.y0);
          this._attached?.onReadoutChange?.(`Recuadro · ${Math.round(w)}×${Math.round(h)} px`);
        }
        return;
      }

      if (this.drag && e.pointerId === this.drag.id) {
        if (!this.drag.moved && Math.hypot(x - this.drag.x0, y - this.drag.y0) < 3) return;
        this.drag.moved = true;
        const ray = screenRay(cam, this._ray, x, y, this._W, this._H);
        this._updateDrag(this.drag, ray, x, y);
        return;
      }

      if (e.pointerType === 'mouse') {
        if (this.cutTool || this.boxSelectMode) {
          const tEl = resolveTarget();
          if (tEl) tEl.style.cursor = 'crosshair';
          this.hoverElement = null;
          this.hoverGizmo = null;
          return;
        }
        const gPick = this._pickGizmo(cam, x, y, false);
        if (gPick) {
          this.hoverGizmo = gPick.shape.key;
          this.hoverElement = null;
          const tEl = resolveTarget();
          if (tEl) tEl.style.cursor = 'pointer';
          return;
        }
        this.hoverGizmo = null;
        const elPick = this._pickElement(cam, x, y, false);
        this.hoverElement = elPick;
        const tEl = resolveTarget();
        if (tEl) {
          if (elPick) {
            tEl.style.cursor = 'pointer';
          } else if (typeof opts.getSwitchTargets === 'function') {
            const hoverSwitch = this._pickSwitchTarget(cam, x, y, opts.getSwitchTargets());
            tEl.style.cursor = hoverSwitch ? 'pointer' : '';
          } else {
            tEl.style.cursor = '';
          }
        }
      }
    };

    const onPointerUp = (e) => {
      const pid = e.pointerId ?? 1;
      const tracked =
        this._pointers.has(pid) ||
        (this.drag && this.drag.id === pid) ||
        (this.cutDrag && this.cutDrag.id === pid) ||
        (this.boxDrag && this.boxDrag.id === pid) ||
        (this._holdState && this._holdState.id === pid) ||
        (this._tap && this._tap.id === pid);
      if (!tracked) return;
      this._pointers.delete(pid);
      this._pointerTypes.delete(pid);
      this._clearLongPress();
      if (this._holdState && this._holdState.id === pid) this._holdState = null;
      if (this._autoMultiSnapshot && this._autoMultiSnapshot.id === pid) this._autoMultiSnapshot = null;
      if (!this.enabled) return;
      const isCancel = e.type === 'pointercancel';
      if (isCancel) {
        if (this.boxDrag && this.boxDrag.id === pid) this.cancelBoxDrag();
        if (this.cutDrag && this.cutDrag.id === pid) this.cancelCutDrag();
        if (this.drag && this.drag.id === pid) this.cancelDrag();
        if (this._tap && this._tap.id === pid) this._tap = null;
        return;
      }

      const bd = this.boxDrag;
      if (bd && e.pointerId === bd.id) {
        this.boxDrag = null;
        this._releasePointerCapture(e.pointerId);
        const ctrl = resolveControls();
        if (ctrl) ctrl.enabled = resolveControlsEnabled();
        this._attached?.onReadoutChange?.('');

        if (bd.started) {
          this._tap = null;
          const cam = resolveCamera();
          if (cam && this.mesh && this.baseMesh) {
            this._selectElementsInBox(cam, bd.x0, bd.y0, bd.x1, bd.y1, bd.additive ?? (this.multiSelectMode || bd.shift));
          }
          return;
        }
        if (bd.armed) {
          this._tap = null;
          return;
        }
      }

      const cd = this.cutDrag;
      if (cd && e.pointerId === cd.id) {
        this.cutDrag = null;
        this._releasePointerCapture(e.pointerId);
        const ctrl = resolveControls();
        if (ctrl) ctrl.enabled = resolveControlsEnabled();
        this._attached?.onReadoutChange?.('');

        const cam = resolveCamera();
        const dist = Math.hypot(cd.x1 - cd.x0, cd.y1 - cd.y0);
        if (cam && this.mesh && this.baseMesh && dist >= 6) {
          const beforeState = snapshotMeshModelingState(this.mesh);
          let res = { changed: false };
          let label = 'Dividir caras';

          if (cd.mode === 'loop') {
            const plan = cd.preview || this._buildLoopPlanFromDrag(cam, cd.x0, cd.y0, cd.x1, cd.y1, cd.lockedVertical);
            res = this.baseMesh.loopCut(plan);
            label = plan?.isVerticalCut ? 'Corte en bucle vertical' : 'Corte en bucle horizontal';
          } else {
            const ctx = this._buildCutContext(cam, cd.x0, cd.y0, cd.x1, cd.y1);
            if (ctx && ctx.planePointLocal && ctx.planeNormalLocal) {
              res = this.baseMesh.knifeCut({
                projVerts: ctx.projVerts,
                faceFrontMask: ctx.faceFrontMask,
                planePointLocal: ctx.planePointLocal,
                planeNormalLocal: ctx.planeNormalLocal,
                ray0Local: ctx.ray0Local,
                ray1Local: ctx.ray1Local,
                x0: cd.x0,
                y0: cd.y0,
                x1: cd.x1,
                y1: cd.y1,
              });
              label = 'Corte libre de caras';
            }
          }

          if (res.changed) {
            if (this.selectionMode === 'edge' && res.selectedEdges?.size) {
              this.selectedEdges = res.selectedEdges;
            } else if (this.selectionMode === 'face' && res.selectedFaces?.size) {
              this.selectedFaces = res.selectedFaces;
            } else if (res.selectedEdges?.size) {
              this.selectedEdges = res.selectedEdges;
              if (this.selectionMode === 'vertex') {
                const edges = this.baseMesh.getEdges();
                const vs = new Set();
                for (const ei of res.selectedEdges) {
                  if (edges[ei]) { vs.add(edges[ei].a); vs.add(edges[ei].b); }
                }
                this.selectedVertices = vs;
              }
            }
            this.resetNumericSession();
            syncMeshSubsurf(this.mesh);
            const afterState = snapshotMeshModelingState(this.mesh);
            this._attached?.onEditCommit?.({
              mesh: this.mesh,
              beforeState,
              afterState,
              label,
            });
            this._attached?.onSelectionChange?.(this.getStats());
          }
        }
        return;
      }

      const d = this.drag;
      if (d && e.pointerId === d.id) {
        this.drag = null;
        this._releasePointerCapture(e.pointerId);
        const ctrl = resolveControls();
        if (ctrl) ctrl.enabled = resolveControlsEnabled();
        this._attached?.onReadoutChange?.('');

        if (d.moved) {
          this.resetNumericSession();
          const afterState = snapshotMeshModelingState(this.mesh);
          this._attached?.onEditCommit?.({
            mesh: this.mesh,
            beforeState: d.beforeState,
            afterState,
            label: `${LABEL[d.type] || d.type} ${this.selectionMode === 'vertex' ? 'vértices' : this.selectionMode === 'edge' ? 'aristas' : 'caras'}`,
          });
        } else if (d.key === 'free' || d.key === 'uni') {
          const now = performance.now();
          if (now - this._lastSpaceTap < 350) {
            const nextSpace = this.space === 'world' ? 'local' : 'world';
            this.setSpace(nextSpace);
            this._attached?.onSpaceChange?.(nextSpace);
            this._lastSpaceTap = 0;
          } else {
            this._lastSpaceTap = now;
          }
        }
        return;
      }

      const tp = this._tap;
      if (tp && e.pointerId === tp.id) {
        this._tap = null;
        const touch = e.pointerType !== 'mouse';
        const tol = touch ? 14 : 6;
        const dt = performance.now() - tp.t;
        if (Math.hypot(e.clientX - tp.x, e.clientY - tp.y) <= tol && dt < 1500) {
          const cam = resolveCamera();
          if (!cam) return;
          const [x, y] = toXY(e);
          const hit = this._pickElement(cam, x, y, touch);
          const set = this.getActiveSelectionSet();
          const additive = this.multiSelectMode || tp.shift;
          if (!hit) {
            if (!additive && !this.cutTool && dt < 650 && typeof opts.getSwitchTargets === 'function') {
              const nextMesh = this._pickSwitchTarget(cam, x, y, opts.getSwitchTargets());
              if (nextMesh && nextMesh !== this.mesh) {
                opts.onSwitchMesh?.(nextMesh);
                return;
              }
            }
            if (!tp.shift && (set.size > 0 || this.multiSelectMode)) {
              const hadMulti = this.multiSelectMode;
              set.clear();
              this.multiSelectMode = false;
              this.resetNumericSession();
              this._attached?.onSelectionChange?.(this.getStats());
              if (hadMulti) this._attached?.onModeChange?.(this.cutTool || this.transformMode);
              this._attached?.onReadoutChange?.('');
            }
          } else if (dt < 650) {
            this.resetNumericSession();
            if (additive) {
              if (set.has(hit.index)) set.delete(hit.index);
              else set.add(hit.index);
              this._attached?.onSelectionChange?.(this.getStats());
            } else {
              set.clear();
              set.add(hit.index);
              this._attached?.onSelectionChange?.(this.getStats());
            }
          }
        }
      }
    };

    const onPointerLeave = () => {
      if (!this.drag && !this.cutDrag && !this.boxDrag) {
        this.hoverElement = null;
        this.hoverGizmo = null;
      }
    };

    const onKeyDown = (e) => {
      this.shift = e.shiftKey;
      if (!this.enabled) return;
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        this._clearLongPress();
        if (this.boxDrag) {
          this.cancelBoxDrag();
        } else if (this.cutDrag) {
          this.cancelCutDrag();
        } else if (this.cutTool) {
          this.setCutTool(null);
        } else if (this.drag) {
          this.cancelDrag();
        } else {
          opts.onExit?.();
        }
      }
    };

    const onKeyUp = (e) => {
      this.shift = e.shiftKey;
    };

    const onBlur = () => {
      this._clearLongPress();
      this.shift = false;
      this._pointers.clear();
      this._pointerTypes.clear();
      this._tap = null;
      this._holdState = null;
      this._autoMultiSnapshot = null;
      if (this.boxDrag) this.cancelBoxDrag();
      if (this.cutDrag) this.cancelCutDrag();
      if (this.drag) this.cancelDrag();
      this._releasePointerCapture();
      const ctrl = resolveControls();
      if (ctrl) ctrl.enabled = resolveControlsEnabled();
    };
    const onLostCapture = (e) => {
      const pid = e?.pointerId;
      if (pid != null) {
        this._pointers.delete(pid);
        this._pointerTypes.delete(pid);
      }
      if (this.boxDrag && (pid == null || this.boxDrag.id === pid)) this.cancelBoxDrag();
      if (this.cutDrag && (pid == null || this.cutDrag.id === pid)) this.cancelCutDrag();
      if (this.drag && (pid == null || this.drag.id === pid)) this.cancelDrag();
    };
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) onBlur();
    };

    const moveUpHost = typeof window !== 'undefined' ? window : domElement;
    domElement.addEventListener('pointerdown', onPointerDown, { capture: true });
    moveUpHost.addEventListener('pointermove', onPointerMove);
    moveUpHost.addEventListener('pointerup', onPointerUp);
    moveUpHost.addEventListener('pointercancel', onPointerUp);
    domElement.addEventListener('lostpointercapture', onLostCapture);
    domElement.addEventListener('pointerleave', onPointerLeave);
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', onBlur);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    this._cleanup = () => {
      domElement.removeEventListener('pointerdown', onPointerDown, { capture: true });
      moveUpHost.removeEventListener('pointermove', onPointerMove);
      moveUpHost.removeEventListener('pointerup', onPointerUp);
      moveUpHost.removeEventListener('pointercancel', onPointerUp);
      domElement.removeEventListener('lostpointercapture', onLostCapture);
      domElement.removeEventListener('pointerleave', onPointerLeave);
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', onBlur);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };

    return this;
  }

  detach() {
    this._clearLongPress();
    if (this.drag) this.cancelDrag();
    if (this.cutDrag) this.cancelCutDrag();
    if (this.boxDrag) this.cancelBoxDrag();
    this._releasePointerCapture();
    this._pointers.clear();
    this._pointerTypes.clear();
    this._tap = null;
    this._holdState = null;
    this._autoMultiSnapshot = null;
    if (this._cleanup) {
      this._cleanup();
      this._cleanup = null;
    }
    this._attached = null;
    return this;
  }
}
