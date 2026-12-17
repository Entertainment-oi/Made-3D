import { Vec3 } from '../math/Vec3.js';
import { Mat4 } from '../math/Mat4.js';
import { Raycaster } from '../core/Raycaster.js';
import { clientToLocalPoint } from '../core/viewportCoords.js';
import { syncEditableBaseFromGeometry } from '../modeling/SubdivisionSurface.js';
import {
  markGeometrySculpted,
  evalFalloff,
  prepareSculptGeometry,
  computeWeldedNormals,
  subdivideGeometry,
} from './sculptGeometry.js';
import {
  applySculptBrushAt,
  drawSculptCursor,
  renderSculptOverlay,
} from './sculptBrushes.js';

export { prepareSculptGeometry, computeWeldedNormals, subdivideGeometry };

export const SCULPT_TOOLS = ['draw', 'carve', 'clay', 'crease', 'grab', 'smooth', 'inflate', 'deflate', 'flatten', 'pinch'];
export const SCULPT_SYMMETRIES = ['none', 'x', 'y', 'z'];
export const SCULPT_FALLOFFS = ['smooth', 'sphere', 'tip'];

const _invMat = new Mat4();
const _raycaster = new Raycaster();
const _v0 = new Vec3();
const _v1 = new Vec3();

/**
 * Motor de esculpido / modelado orgánico con pinceles 3D para cualquier Mesh de Made3D.
 */
export class Sculptor {
  constructor(opts = {}) {
    this.tool = SCULPT_TOOLS.includes(opts.tool) ? opts.tool : 'draw';
    this.radius = Math.max(0.02, opts.radius ?? 0.45);
    this.strength = Math.max(0.01, Math.min(1, opts.strength ?? 0.55));
    this.invert = Boolean(opts.invert);
    this.symmetry = SCULPT_SYMMETRIES.includes(opts.symmetry) ? opts.symmetry : 'x';
    this.falloff = SCULPT_FALLOFFS.includes(opts.falloff) ? opts.falloff : 'smooth';
    this.frontFacesOnly = Boolean(opts.frontFacesOnly);
    this.enabled = Boolean(opts.enabled);
    this.hover = null;
    this.shift = false;
    this.alt = false;
    this._pointers = new Set();
    this._activePointerId = null;
    this._captureEl = null;
    this._attached = null;
    this._cleanup = null;
    this._stroke = null;
  }

  static isSculptable(obj) {
    return Boolean(
      obj &&
      obj.isMesh &&
      !obj.isInstancedMesh &&
      !(obj.isHelper?.() || obj.isGridHelper || obj.isCameraHelper || obj.isSkeletonHelper) &&
      (typeof obj.isPickable === 'function' ? obj.isPickable() : true)
    );
  }

  get isStroking() {
    return Boolean(this._stroke);
  }

  get activeMesh() {
    return this._stroke ? this._stroke.mesh : null;
  }

  _getSymmetryAxisIndex() {
    if (this.symmetry === 'x') return 0;
    if (this.symmetry === 'y') return 1;
    if (this.symmetry === 'z') return 2;
    return -1;
  }

  pickSurface(camera, ndcX, ndcY, target) {
    if (!camera || !target) return null;
    _raycaster.setFromCamera({ x: ndcX, y: ndcY }, camera);
    const hits = Array.isArray(target)
      ? _raycaster.intersectObjects(target, true, [])
      : _raycaster.intersectObject(target, true, []);
    if (!hits.length) return null;

    let hit = null;
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      if (Sculptor.isSculptable(h.object)) {
        hit = h;
        break;
      }
    }
    if (!hit) return null;

    const mesh = hit.object;
    mesh.updateMatrixWorld();
    const axis = this._getSymmetryAxisIndex();
    let mirrorPoint = null;
    let mirrorNormal = null;
    if (axis >= 0) {
      _invMat.copyInverse(mesh.matrixWorld);
      const lp = _v0.copy(hit.point).applyMatrix4(_invMat);
      if (axis === 0) lp.x = -lp.x;
      else if (axis === 1) lp.y = -lp.y;
      else lp.z = -lp.z;
      mirrorPoint = lp.clone().applyMatrix4(mesh.matrixWorld);

      const wn = hit.normal || new Vec3(0, 1, 0);
      const we = mesh.matrixWorld.elements;
      let lnx = we[0] * wn.x + we[1] * wn.y + we[2] * wn.z;
      let lny = we[4] * wn.x + we[5] * wn.y + we[6] * wn.z;
      let lnz = we[8] * wn.x + we[9] * wn.y + we[10] * wn.z;
      if (axis === 0) lnx = -lnx;
      else if (axis === 1) lny = -lny;
      else lnz = -lnz;
      const ie = _invMat.elements;
      const wx = ie[0] * lnx + ie[1] * lny + ie[2] * lnz;
      const wy = ie[4] * lnx + ie[5] * lny + ie[6] * lnz;
      const wz = ie[8] * lnx + ie[9] * lny + ie[10] * lnz;
      const wl = Math.hypot(wx, wy, wz) || 1;
      mirrorNormal = new Vec3(wx / wl, wy / wl, wz / wl);
    }

    return {
      mesh,
      point: hit.point.clone(),
      normal: (hit.normal || new Vec3(0, 1, 0)).clone().normalize(),
      distance: hit.distance,
      face: hit.face,
      mirrorPoint,
      mirrorNormal,
    };
  }

  _worldToLocalPointAndNormal(mesh, worldPt, worldNormal) {
    mesh.updateMatrixWorld();
    _invMat.copyInverse(mesh.matrixWorld);
    const localPt = worldPt.clone().applyMatrix4(_invMat);
    const we = mesh.matrixWorld.elements;
    let lnx = we[0] * worldNormal.x + we[1] * worldNormal.y + we[2] * worldNormal.z;
    let lny = we[4] * worldNormal.x + we[5] * worldNormal.y + we[6] * worldNormal.z;
    let lnz = we[8] * worldNormal.x + we[9] * worldNormal.y + we[10] * worldNormal.z;
    const len = Math.hypot(lnx, lny, lnz) || 1;
    const localN = new Vec3(lnx / len, lny / len, lnz / len);
    const worldScale = Math.max(1e-4, mesh.matrixWorld.getMaxScale());
    const localRadius = this.radius / worldScale;
    return { localPt, localN, localRadius };
  }

  beginStroke(mesh, hit, camera = null, opts = {}) {
    if (!mesh || !mesh.geometry || !mesh.geometry.attributes || !mesh.geometry.attributes.position || !hit) {
      return false;
    }
    const geo = mesh.geometry;
    const topo = prepareSculptGeometry(geo);
    if (!topo) return false;
    const posAttr = geo.attributes.position;
    if (!geo.attributes.normal) computeWeldedNormals(geo, topo);

    const beforePos = posAttr.array.slice();
    const { localPt, localN, localRadius } = this._worldToLocalPointAndNormal(mesh, hit.point, hit.normal);

    const stroke = {
      mesh,
      geometry: geo,
      topo,
      beforePos,
      prevDirty: Boolean(mesh._subsurfDirtyFromGeometry),
      prevModFlag: Boolean(geo._modifiedBySculpt),
      prevGenFlag: Boolean(geo._isGeneratedSubsurf),
      prevSubsurf: mesh._subsurf
        ? {
            level: mesh._subsurf.level | 0,
            smoothness: mesh._subsurf.smoothness ?? 1,
            smoothShading: Boolean(mesh._subsurf.smoothShading),
            showCage: Boolean(mesh._subsurf.showCage),
            alwaysShowCage: Boolean(mesh._subsurf.alwaysShowCage),
            baseMesh: mesh._subsurf.baseMesh ? mesh._subsurf.baseMesh.clone() : null,
          }
        : null,
      tool: this.tool,
      lastLocalPt: localPt.clone(),
      grab: null,
    };

    if (this.tool === 'grab' && camera && !opts.shift) {
      const camFwd = new Vec3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
      const entries = [];
      const symAxis = this._getSymmetryAxisIndex();
      const pos = posAttr.array;
      const nor = geo.attributes.normal.array;
      const r = localRadius;
      const r2 = r * r;
      const cx = localPt.x, cy = localPt.y, cz = localPt.z;
      const mx = symAxis === 0 ? -cx : cx;
      const my = symAxis === 1 ? -cy : cy;
      const mz = symAxis === 2 ? -cz : cz;
      const useMirror = symAxis >= 0 && Math.hypot(cx - mx, cy - my, cz - mz) > 1e-4;

      const { W, weldOffsets, weldMembers } = topo;
      for (let w = 0; w < W; w++) {
        const rep = weldMembers[weldOffsets[w]];
        const rep3 = rep * 3;
        const vx = pos[rep3], vy = pos[rep3 + 1], vz = pos[rep3 + 2];
        const dx1 = vx - cx, dy1 = vy - cy, dz1 = vz - cz;
        const d2_1 = dx1 * dx1 + dy1 * dy1 + dz1 * dz1;

        let d2_2 = Infinity;
        if (useMirror) {
          const dx2 = vx - mx, dy2 = vy - my, dz2 = vz - mz;
          d2_2 = dx2 * dx2 + dy2 * dy2 + dz2 * dz2;
        }

        const isMirror = d2_2 < d2_1;
        const bestD2 = isMirror ? d2_2 : d2_1;
        if (bestD2 >= r2) continue;

        if (this.frontFacesOnly) {
          const nx = nor[rep3], ny = nor[rep3 + 1], nz = nor[rep3 + 2];
          const refNx = isMirror && symAxis === 0 ? -localN.x : localN.x;
          const refNy = isMirror && symAxis === 1 ? -localN.y : localN.y;
          const refNz = isMirror && symAxis === 2 ? -localN.z : localN.z;
          if (nx * refNx + ny * refNy + nz * refNz <= -0.15) continue;
        }

        const weight = evalFalloff(Math.sqrt(bestD2) / r, this.falloff);
        if (weight > 0) {
          entries.push({ w, weight, isMirror, x0: vx, y0: vy, z0: vz });
        }
      }

      stroke.grab = {
        worldStart: hit.point.clone(),
        planeNormal: camFwd,
        entries,
      };
    } else {
      const activeTool = opts.shift ? 'smooth' : this.tool;
      const invert = opts.invert !== undefined ? Boolean(opts.invert) : this.invert;
      const symAxis = this._getSymmetryAxisIndex();
      this._applyBrushAt(
        geo, topo, activeTool,
        localPt.x, localPt.y, localPt.z,
        localN.x, localN.y, localN.z,
        localRadius, invert, false
      );
      if (symAxis >= 0) {
        const sx = symAxis === 0 ? -localPt.x : localPt.x;
        const sy = symAxis === 1 ? -localPt.y : localPt.y;
        const sz = symAxis === 2 ? -localPt.z : localPt.z;
        if (Math.hypot(localPt.x - sx, localPt.y - sy, localPt.z - sz) > localRadius * 0.12) {
          const snx = symAxis === 0 ? -localN.x : localN.x;
          const sny = symAxis === 1 ? -localN.y : localN.y;
          const snz = symAxis === 2 ? -localN.z : localN.z;
          this._applyBrushAt(geo, topo, activeTool, sx, sy, sz, snx, sny, snz, localRadius, invert, true);
        }
      }
      posAttr.needsUpdate = true;
      computeWeldedNormals(geo, topo);
      markGeometrySculpted(mesh, geo);
    }

    this._stroke = stroke;
    return true;
  }

  stepStroke(camera, ndcX, ndcY, opts = {}) {
    const s = this._stroke;
    if (!s || !camera) return null;
    const { mesh, geometry: geo, topo } = s;
    const posAttr = geo.attributes.position;
    const pos = posAttr.array;

    if (s.tool === 'grab' && !opts.shift && s.grab) {
      _raycaster.setFromCamera({ x: ndcX, y: ndcY }, camera);
      const ray = _raycaster.ray;
      const n = s.grab.planeNormal;
      const denom = ray.direction.x * n.x + ray.direction.y * n.y + ray.direction.z * n.z;
      if (Math.abs(denom) < 1e-6) return null;
      const ox = s.grab.worldStart.x - ray.origin.x;
      const oy = s.grab.worldStart.y - ray.origin.y;
      const oz = s.grab.worldStart.z - ray.origin.z;
      const t = (ox * n.x + oy * n.y + oz * n.z) / denom;
      if (t <= 0) return null;

      const curWorld = _v0.copy(ray.origin).addScaledVector(ray.direction, t);
      const worldDelta = _v1.copy(curWorld).sub(s.grab.worldStart);

      mesh.updateMatrixWorld();
      _invMat.copyInverse(mesh.matrixWorld);
      const ie = _invMat.elements;
      const ldx = ie[0] * worldDelta.x + ie[4] * worldDelta.y + ie[8] * worldDelta.z;
      const ldy = ie[1] * worldDelta.x + ie[5] * worldDelta.y + ie[9] * worldDelta.z;
      const ldz = ie[2] * worldDelta.x + ie[6] * worldDelta.y + ie[10] * worldDelta.z;

      const symAxis = this._getSymmetryAxisIndex();
      const mdx = symAxis === 0 ? -ldx : ldx;
      const mdy = symAxis === 1 ? -ldy : ldy;
      const mdz = symAxis === 2 ? -ldz : ldz;

      const { weldOffsets, weldMembers } = topo;
      const str = this.strength;
      const entries = s.grab.entries;
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const f = e.weight * (0.35 + 0.65 * str);
        const dx = (e.isMirror ? mdx : ldx) * f;
        const dy = (e.isMirror ? mdy : ldy) * f;
        const dz = (e.isMirror ? mdz : ldz) * f;
        const nx = e.x0 + dx, ny = e.y0 + dy, nz = e.z0 + dz;
        const start = weldOffsets[e.w], end = weldOffsets[e.w + 1];
        for (let k = start; k < end; k++) {
          const m3 = weldMembers[k] * 3;
          pos[m3] = nx; pos[m3 + 1] = ny; pos[m3 + 2] = nz;
        }
      }

      posAttr.needsUpdate = true;
      computeWeldedNormals(geo, topo);
      markGeometrySculpted(mesh, geo);
      return { mesh, point: curWorld.clone(), normal: n.clone(), mirrorPoint: null };
    }

    const hit = this.pickSurface(camera, ndcX, ndcY, mesh);
    if (!hit) return null;

    const activeTool = opts.shift ? 'smooth' : s.tool;
    const invert = opts.invert !== undefined ? Boolean(opts.invert) : this.invert;
    const { localPt, localN, localRadius } = this._worldToLocalPointAndNormal(mesh, hit.point, hit.normal);

    const stepDist = s.lastLocalPt.distanceTo(localPt);
    const maxStep = Math.max(1e-4, localRadius * 0.28);
    const subSteps = Math.max(1, Math.min(6, Math.ceil(stepDist / maxStep)));

    const symAxis = this._getSymmetryAxisIndex();
    for (let st = 1; st <= subSteps; st++) {
      const alpha = st / subSteps;
      const px = s.lastLocalPt.x + (localPt.x - s.lastLocalPt.x) * alpha;
      const py = s.lastLocalPt.y + (localPt.y - s.lastLocalPt.y) * alpha;
      const pz = s.lastLocalPt.z + (localPt.z - s.lastLocalPt.z) * alpha;

      this._applyBrushAt(geo, topo, activeTool, px, py, pz, localN.x, localN.y, localN.z, localRadius, invert, false);

      if (symAxis >= 0) {
        const sx = symAxis === 0 ? -px : px;
        const sy = symAxis === 1 ? -py : py;
        const sz = symAxis === 2 ? -pz : pz;
        if (Math.hypot(px - sx, py - sy, pz - sz) > localRadius * 0.12) {
          const snx = symAxis === 0 ? -localN.x : localN.x;
          const sny = symAxis === 1 ? -localN.y : localN.y;
          const snz = symAxis === 2 ? -localN.z : localN.z;
          this._applyBrushAt(geo, topo, activeTool, sx, sy, sz, snx, sny, snz, localRadius, invert, true);
        }
      }
    }

    s.lastLocalPt.copy(localPt);
    posAttr.needsUpdate = true;
    computeWeldedNormals(geo, topo);
    markGeometrySculpted(mesh, geo);
    return hit;
  }

  _applyBrushAt(geo, topo, tool, cx, cy, cz, lnx, lny, lnz, r, invert, isMirrorPass) {
    applySculptBrushAt(this, geo, topo, tool, cx, cy, cz, lnx, lny, lnz, r, invert, isMirrorPass);
  }

  endStroke() {
    const s = this._stroke;
    this._stroke = null;
    if (!s) return null;

    const afterPos = s.geometry.attributes.position.array;
    const beforePos = s.beforePos;
    const n = afterPos.length;
    const changed = [];
    for (let i = 0; i < n; i++) {
      if (Math.abs(afterPos[i] - beforePos[i]) > 1e-6) changed.push(i);
    }
    if (!changed.length) {
      s.mesh._subsurfDirtyFromGeometry = s.prevDirty;
      s.geometry._modifiedBySculpt = s.prevModFlag;
      s.geometry._isGeneratedSubsurf = s.prevGenFlag;
      return null;
    }

    const indices = new Uint32Array(changed.length);
    const before = new Float32Array(changed.length);
    const after = new Float32Array(changed.length);
    for (let k = 0; k < changed.length; k++) {
      const idx = changed[k];
      indices[k] = idx;
      before[k] = beforePos[idx];
      after[k] = afterPos[idx];
    }

    markGeometrySculpted(s.mesh, s.geometry);
    if (s.mesh._subsurf && s.geometry.attributes.position.count <= 45000) {
      syncEditableBaseFromGeometry(s.mesh);
    }

    const afterSubsurf = s.mesh._subsurf
      ? {
          level: s.mesh._subsurf.level | 0,
          smoothness: s.mesh._subsurf.smoothness ?? 1,
          smoothShading: Boolean(s.mesh._subsurf.smoothShading),
          showCage: Boolean(s.mesh._subsurf.showCage),
          alwaysShowCage: Boolean(s.mesh._subsurf.alwaysShowCage),
          baseMesh: s.mesh._subsurf.baseMesh ? s.mesh._subsurf.baseMesh.clone() : null,
        }
      : null;

    return {
      mesh: s.mesh,
      geometry: s.geometry,
      diff: { indices, before, after },
      beforeState: {
        subsurf: s.prevSubsurf,
        dirty: s.prevDirty,
        modFlag: s.prevModFlag,
        genFlag: s.prevGenFlag,
      },
      afterState: {
        subsurf: afterSubsurf,
        dirty: Boolean(s.mesh._subsurfDirtyFromGeometry),
        modFlag: Boolean(s.geometry._modifiedBySculpt),
        genFlag: Boolean(s.geometry._isGeneratedSubsurf),
      },
    };
  }

  cancelStroke() {
    const s = this._stroke;
    this._stroke = null;
    this._releasePointerCapture();
    this._activePointerId = null;
    if (!s) return false;
    const posAttr = s.geometry.attributes.position;
    posAttr.array.set(s.beforePos);
    posAttr.needsUpdate = true;
    s.geometry.boundingBox = null;
    s.geometry.boundingSphere = null;
    computeWeldedNormals(s.geometry, s.topo);
    s.mesh._subsurfDirtyFromGeometry = s.prevDirty;
    s.geometry._modifiedBySculpt = s.prevModFlag;
    s.geometry._isGeneratedSubsurf = s.prevGenFlag;
    return true;
  }

  static applyDiff(geo, diff, useAfter, mesh = null) {
    if (!geo || !geo.attributes || !geo.attributes.position || !diff) return;
    const posAttr = geo.attributes.position;
    const arr = posAttr.array;
    const src = useAfter ? diff.after : diff.before;
    const indices = diff.indices;
    for (let k = 0; k < indices.length; k++) {
      arr[indices[k]] = src[k];
    }
    posAttr.needsUpdate = true;
    markGeometrySculpted(mesh, geo);
    computeWeldedNormals(geo);
    if (mesh) {
      if (mesh.geometry !== geo) {
        if (typeof mesh.setGeometry === 'function') mesh.setGeometry(geo);
        else mesh.geometry = geo;
      }
      if (mesh._subsurf && geo.attributes.position.count <= 45000) {
        syncEditableBaseFromGeometry(mesh);
      }
    }
  }

  drawCursor(ctx, camera, width, height, hover, opts = {}) {
    drawSculptCursor(this, ctx, camera, width, height, hover, opts);
  }

  static ensureUniqueGeometry(mesh, scene = null) {
    if (!mesh || !mesh.geometry) return null;
    const geo = mesh.geometry;
    let shared = false;
    if (scene && typeof scene.traverse === 'function') {
      scene.traverse((n) => {
        if (n !== mesh && n.isMesh && n.geometry === geo) shared = true;
      });
    }
    if (shared) {
      const cloned = geo.clone();
      if (typeof mesh.setGeometry === 'function') mesh.setGeometry(cloned);
      else mesh.geometry = cloned;
      return cloned;
    }
    return geo;
  }

  renderOverlay(canvas, camera, hover, opts = {}) {
    return renderSculptOverlay(this, canvas, camera, hover, opts);
  }

  _releasePointerCapture(pointerId = this._activePointerId) {
    if (pointerId === null || pointerId === undefined || !this._captureEl) return;
    try {
      if (this._captureEl.hasPointerCapture?.(pointerId)) {
        this._captureEl.releasePointerCapture(pointerId);
      }
    } catch (_) {}
    this._captureEl = null;
  }

  commitStroke() {
    if (!this.isStroking) return null;
    const res = this.endStroke();
    if (res && res.diff && this._attached?.onStrokeEnd) {
      this._attached.onStrokeEnd(res);
    }
    return res;
  }

  setEnabled(on) {
    const next = Boolean(on);
    if (!next) {
      if (this.isStroking) this.commitStroke();
      this._releasePointerCapture();
      this._activePointerId = null;
      this._pointers.clear();
      this.hover = null;
    }
    this.enabled = next;
    const cfg = this._attached;
    if (cfg) {
      if (cfg.overlay) {
        cfg.overlay.hidden = !next;
        if (!next) {
          const ctx = cfg.overlay.getContext('2d');
          if (ctx) ctx.clearRect(0, 0, cfg.overlay.width, cfg.overlay.height);
        }
      }
      const ctrl = typeof cfg.getControls === 'function' ? cfg.getControls() : cfg.controls;
      if (ctrl && typeof cfg.getControlsEnabled === 'function') {
        ctrl.enabled = Boolean(cfg.getControlsEnabled());
      }
    }
    return this;
  }

  drawAttachedOverlay(camera) {
    const cfg = this._attached;
    if (!cfg || !cfg.overlay || !this.enabled || cfg.overlay.hidden || !camera) return false;
    const invert = this.alt ? !this.invert : this.invert;
    const targetEl = typeof cfg.pointerDownTarget === 'function'
      ? cfg.pointerDownTarget()
      : (cfg.pointerDownTarget || cfg.domElement);
    return this.renderOverlay(cfg.overlay, camera, this.hover, {
      referenceElement: cfg.referenceElement || targetEl,
      shift: this.shift,
      invert,
    });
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
    const resolveScene = () => (typeof opts.getScene === 'function' ? opts.getScene() : opts.scene);
    const resolveControlsEnabled = () =>
      typeof opts.getControlsEnabled === 'function' ? Boolean(opts.getControlsEnabled()) : true;
    const toNdc = (e) => {
      const rectEl = resolveTarget() || domElement;
      const [nx, ny] = clientToLocalPoint(rectEl, e, 1, 1);
      return {
        x: nx * 2 - 1,
        y: -ny * 2 + 1,
      };
    };

    const onPointerDown = (e) => {
      const targetEl = resolveTarget();
      if (targetEl && e.target !== targetEl) return;
      if (e.pointerType === 'touch' && e.isPrimary === true) {
        this._pointers.clear();
      }
      this._pointers.add(e.pointerId);
      if (!this.enabled) return;

      const ctrl = resolveControls();
      if (this._pointers.size > 1) {
        if (this.isStroking) {
          this.commitStroke();
          this._releasePointerCapture();
          this._activePointerId = null;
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
      const hit = this.pickSurface(cam, ndcX, ndcY, targets);
      if (!hit) {
        if (ctrl) ctrl.enabled = true;
        return;
      }

      e.preventDefault();
      if (ctrl) ctrl.enabled = false;
      this.hover = hit;
      opts.onSelect?.(hit.mesh, hit);

      Sculptor.ensureUniqueGeometry(hit.mesh, resolveScene());
      const shift = this.shift || e.shiftKey;
      const alt = this.alt || e.altKey;
      const invert = alt ? !this.invert : this.invert;
      const started = this.beginStroke(hit.mesh, hit, cam, { shift, invert });
      if (started) {
        this._activePointerId = e.pointerId;
        this._captureEl = targetEl || domElement;
        try {
          this._captureEl.setPointerCapture(e.pointerId);
        } catch (_) {}
      } else if (ctrl) {
        ctrl.enabled = resolveControlsEnabled();
      }
    };

    const onPointerMove = (e) => {
      if (!this.enabled) return;
      this.shift = e.shiftKey;
      this.alt = e.altKey;
      const cam = resolveCamera();
      if (!cam) return;
      const { x: ndcX, y: ndcY } = toNdc(e);

      if (this.isStroking && e.pointerId === this._activePointerId) {
        const invert = this.alt ? !this.invert : this.invert;
        const hit = this.stepStroke(cam, ndcX, ndcY, { shift: this.shift, invert });
        if (hit) this.hover = hit;
        return;
      }

      if (!this.isStroking && e.pointerType !== 'touch') {
        const targets = typeof opts.getTargets === 'function' ? opts.getTargets() : (opts.targets || []);
        this.hover = targets.length ? this.pickSurface(cam, ndcX, ndcY, targets) : null;
      }
    };

    const finishPointer = (e) => {
      this._pointers.delete(e.pointerId);
      if (!this.enabled) return;
      if (e.pointerId === this._activePointerId) {
        this._activePointerId = null;
        this.commitStroke();
        const ctrl = resolveControls();
        if (ctrl) ctrl.enabled = resolveControlsEnabled();
        this._releasePointerCapture(e.pointerId);
      }
    };

    const onPointerLeave = () => {
      if (!this.isStroking) this.hover = null;
    };

    const onKeyDown = (e) => {
      this.shift = e.shiftKey;
      this.alt = e.altKey;
      if (!this.enabled) return;

      if (e.key === 'Escape' && !e.defaultPrevented && opts.exitOnEscape !== false) {
        e.preventDefault();
        if (this.isStroking) {
          this.cancelStroke();
          this._releasePointerCapture(this._activePointerId);
          this._activePointerId = null;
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
        const nextR = e.key === '[' ? Math.max(0.06, this.radius * 0.85) : Math.min(2.5, this.radius * 1.18);
        this.radius = Number(nextR.toFixed(2));
        opts.onRadiusChange?.(this.radius);
      }
    };

    const onKeyUp = (e) => {
      this.shift = e.shiftKey;
      this.alt = e.altKey;
    };

    const onBlur = () => {
      this.shift = false;
      this.alt = false;
      this._pointers.clear();
      if (this.isStroking) {
        this.commitStroke();
      }
      if (this._activePointerId !== null && this._activePointerId !== undefined) {
        this._releasePointerCapture(this._activePointerId);
        this._activePointerId = null;
      } else {
        this._releasePointerCapture();
      }
      const ctrl = resolveControls();
      if (ctrl && this.enabled) ctrl.enabled = resolveControlsEnabled();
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
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', onBlur);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    this._cleanup = () => {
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
    if (this._cleanup) {
      this._cleanup();
      this._cleanup = null;
    }
    this._releasePointerCapture();
    this._activePointerId = null;
    this._pointers.clear();
    this._attached = null;
    return this;
  }
}
