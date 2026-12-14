import { Vec3 } from "../math/Vec3.js";
import { _vA, _vD, _rayLocalOrigin, _rayLocalDir, edgeKey, rayTriangleLocal } from "./editable/mathHelpers.js";
import { fromGeometryImpl, toGeometryImpl } from "./editable/geometryBridge.js";
import { subdivideSelectionImpl, extrudeSelectionImpl, deleteSelectionImpl } from "./editable/subdivideExtrude.js";
import { knifeCutImpl, computeLoopCutPlanImpl, loopCutImpl, sliceByPlaneLocalImpl } from "./editable/cutSliceOps.js";
import { fillOrBridgeImpl, bevelSelectionImpl } from "./editable/bevelBridgeOps.js";
import { mergeByDistanceImpl, weldShellsImpl, mergeMeshesImpl } from "./editable/mergeWeldOps.js";

export { edgeKey };

/**
 * Malla poligonal topológica (vértices soldados, aristas únicas, caras N-gon / quads)
 * para edición 3D interactiva y subdivisión Catmull-Clark no destructiva.
 */
export class EditableMesh {
  constructor(verts = [], faces = [], faceUvs = null, looseEdges = [], creases = null) {
    this.verts = verts; // Array<{ x, y, z }>
    this.faces = faces; // Array<number[]>
    this.faceUvs = faceUvs || faces.map((f) => f.map(() => [0, 0]));
    this.looseEdges = looseEdges; // Array<[number, number]>
    this.creases = creases instanceof Map ? new Map(creases) : new Map(); // edgeKey -> weight [0..1]
    this._topologyCache = null;
    this._densityOrigin = null;
    this.autoSmoothCos = null;
  }

  invalidateTopology() {
    this._topologyCache = null;
    this._densityOrigin = null;
  }

  getEdgeCrease(a, b) {
    return this.creases.get(edgeKey(a, b)) || 0;
  }

  setEdgeCrease(a, b, value) {
    if (a === b || a < 0 || b < 0 || a >= this.verts.length || b >= this.verts.length) return 0;
    const v = Math.max(0, Math.min(1, Number(value) || 0));
    const k = edgeKey(a, b);
    if (v <= 1e-4) {
      this.creases.delete(k);
      return 0;
    }
    this.creases.set(k, v);
    return v;
  }

  _collectTargetEdgesForCrease(mode, selection) {
    const edges = this.getEdges();
    const out = [];
    if (!selection || !selection.size) return out;
    if (mode === 'edge') {
      for (const ei of selection) {
        if (edges[ei]) out.push(edges[ei]);
      }
      return out;
    }
    if (mode === 'vertex') {
      for (let ei = 0; ei < edges.length; ei++) {
        const e = edges[ei];
        if (selection.has(e.a) && selection.has(e.b)) out.push(e);
      }
      if (!out.length) {
        for (let ei = 0; ei < edges.length; ei++) {
          const e = edges[ei];
          if (selection.has(e.a) || selection.has(e.b)) out.push(e);
        }
      }
      return out;
    }
    // mode === 'face'
    const selFaces = new Set(selection);
    const allInside = [];
    for (let ei = 0; ei < edges.length; ei++) {
      const e = edges[ei];
      let selCount = 0;
      for (let i = 0; i < e.faces.length; i++) {
        if (selFaces.has(e.faces[i])) selCount++;
      }
      if (selCount > 0) allInside.push({ edge: e, isBorder: selCount < e.faces.length || e.faces.length === 1 });
    }
    const borders = allInside.filter((it) => it.isBorder).map((it) => it.edge);
    return borders.length ? borders : allInside.map((it) => it.edge);
  }

  setSelectionCrease(mode, selection, value) {
    const targets = this._collectTargetEdgesForCrease(mode, selection);
    if (!targets.length) return { changed: false, count: 0, value: 0 };
    const v = Math.max(0, Math.min(1, Number(value) || 0));
    for (let i = 0; i < targets.length; i++) {
      this.setEdgeCrease(targets[i].a, targets[i].b, v);
    }
    this._densityOrigin = null;
    return { changed: true, count: targets.length, value: v };
  }

  getSelectionAverageCrease(mode, selection) {
    const targets = this._collectTargetEdgesForCrease(mode, selection);
    if (!targets.length) return 0;
    let sum = 0;
    for (let i = 0; i < targets.length; i++) {
      sum += this.getEdgeCrease(targets[i].a, targets[i].b);
    }
    return sum / targets.length;
  }

  _remapCreases(remap) {
    if (!this.creases || !this.creases.size) return;
    const next = new Map();
    for (const [k, w] of this.creases.entries()) {
      const sep = k.indexOf('_');
      if (sep < 0) continue;
      const a0 = Number(k.slice(0, sep));
      const b0 = Number(k.slice(sep + 1));
      const a = remap[a0];
      const b = remap[b0];
      if (a === undefined || b === undefined || a < 0 || b < 0 || a === b) continue;
      const nk = edgeKey(a, b);
      const prev = next.get(nk) || 0;
      if (w > prev) next.set(nk, w);
    }
    this.creases = next;
  }

  clone() {
    const verts = this.verts.map((v) => ({ x: v.x, y: v.y, z: v.z }));
    const faces = this.faces.map((f) => f.slice());
    const faceUvs = this.faceUvs.map((uvs) => uvs.map((uv) => [uv[0], uv[1]]));
    const looseEdges = this.looseEdges.map((e) => [e[0], e[1]]);
    const copy = new EditableMesh(verts, faces, faceUvs, looseEdges, this.creases);
    copy.autoSmoothCos = this.autoSmoothCos;
    if (this._densityOrigin) {
      const originCopy = this._densityOrigin.clone();
      originCopy._densityOrigin = null;
      copy._densityOrigin = originCopy;
    }
    return copy;
  }

  copyPositionsFrom(other) {
    if (!other || other.verts.length !== this.verts.length) return false;
    for (let i = 0; i < this.verts.length; i++) {
      this.verts[i].x = other.verts[i].x;
      this.verts[i].y = other.verts[i].y;
      this.verts[i].z = other.verts[i].z;
    }
    this.invalidateTopology();
    return true;
  }


  static fromGeometry(geo, opts = {}) {
    return fromGeometryImpl(EditableMesh, geo, opts);
  }

  getTopology() {
    if (this._topologyCache) return this._topologyCache;

    const edgeMap = new Map();
    const edges = [];
    const vertFaces = Array.from({ length: this.verts.length }, () => []);
    const vertEdges = Array.from({ length: this.verts.length }, () => []);
    const faceEdges = new Array(this.faces.length);

    for (let fi = 0; fi < this.faces.length; fi++) {
      const f = this.faces[fi];
      const fe = [];
      for (let i = 0; i < f.length; i++) {
        const a = f[i];
        const b = f[(i + 1) % f.length];
        if (!vertFaces[a].includes(fi)) vertFaces[a].push(fi);

        const key = edgeKey(a, b);
        let ei = edgeMap.get(key);
        if (ei === undefined) {
          ei = edges.length;
          const lo = a < b ? a : b;
          const hi = a < b ? b : a;
          edgeMap.set(key, ei);
          edges.push({ key, a: lo, b: hi, faces: [], loose: false });
          vertEdges[lo].push(ei);
          vertEdges[hi].push(ei);
        }
        edges[ei].faces.push(fi);
        fe.push(ei);
      }
      faceEdges[fi] = fe;
    }

    for (let li = 0; li < this.looseEdges.length; li++) {
      const [a, b] = this.looseEdges[li];
      if (a === b || a < 0 || b < 0 || a >= this.verts.length || b >= this.verts.length) continue;
      const key = edgeKey(a, b);
      if (edgeMap.has(key)) continue;
      const ei = edges.length;
      const lo = a < b ? a : b;
      const hi = a < b ? b : a;
      edgeMap.set(key, ei);
      edges.push({ key, a: lo, b: hi, faces: [], loose: true });
      vertEdges[lo].push(ei);
      vertEdges[hi].push(ei);
    }

    this._topologyCache = { edges, edgeMap, vertFaces, vertEdges, faceEdges };
    return this._topologyCache;
  }

  getEdges() {
    return this.getTopology().edges;
  }

  computeFaceNormal(fi, out = new Vec3()) {
    const f = this.faces[fi];
    if (!f || f.length < 3) return out.set(0, 1, 0);
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < f.length; i++) {
      const a = this.verts[f[i]];
      const b = this.verts[f[(i + 1) % f.length]];
      nx += (a.y - b.y) * (a.z + b.z);
      ny += (a.z - b.z) * (a.x + b.x);
      nz += (a.x - b.x) * (a.y + b.y);
    }
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-10) return out.set(0, 1, 0);
    return out.set(nx / len, ny / len, nz / len);
  }

  computeFaceAreaNormal(fi, out = new Vec3()) {
    const f = this.faces[fi];
    if (!f || f.length < 3) return out.set(0, 0, 0);
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < f.length; i++) {
      const a = this.verts[f[i]];
      const b = this.verts[f[(i + 1) % f.length]];
      nx += (a.y - b.y) * (a.z + b.z);
      ny += (a.z - b.z) * (a.x + b.x);
      nz += (a.x - b.x) * (a.y + b.y);
    }
    return out.set(nx * 0.5, ny * 0.5, nz * 0.5);
  }

  computeFaceCenter(fi, out = new Vec3()) {
    const f = this.faces[fi];
    if (!f || !f.length) return out.set(0, 0, 0);
    let sx = 0, sy = 0, sz = 0;
    for (let i = 0; i < f.length; i++) {
      const p = this.verts[f[i]];
      sx += p.x; sy += p.y; sz += p.z;
    }
    const inv = 1 / f.length;
    return out.set(sx * inv, sy * inv, sz * inv);
  }

  computeVertexNormal(vi, out = new Vec3()) {
    const { vertFaces } = this.getTopology();
    const list = vertFaces[vi] || [];
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < list.length; i++) {
      this.computeFaceAreaNormal(list[i], _vA);
      nx += _vA.x; ny += _vA.y; nz += _vA.z;
    }
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-10) return out.set(0, 1, 0);
    return out.set(nx / len, ny / len, nz / len);
  }

  /**
   * Compila la malla poligonal a una Geometry indexada de Made3D.
  /**
   * Compila la malla poligonal a una Geometry indexada de Made3D.
   * Respeta aristas duras (creases >= creaseThreshold) y ángulo auto-suave (`autoSmoothCos`) generando división de normales suave/dura por arista.
   */

  toGeometry(opts = {}) {
    return toGeometryImpl(this, opts);
  }

  /**
   * Lanza un rayo en espacio mundo contra las caras poligonales del EditableMesh.
   */
  raycastFace(ray, invMatrixWorld) {
    if (!ray || !invMatrixWorld || !this.faces.length) return null;
    _rayLocalOrigin.copy(ray.origin).applyMatrix4(invMatrixWorld);
    const ie = invMatrixWorld.elements;
    const dx = ie[0] * ray.direction.x + ie[4] * ray.direction.y + ie[8] * ray.direction.z;
    const dy = ie[1] * ray.direction.x + ie[5] * ray.direction.y + ie[9] * ray.direction.z;
    const dz = ie[2] * ray.direction.x + ie[6] * ray.direction.y + ie[10] * ray.direction.z;
    _rayLocalDir.set(dx, dy, dz);

    let bestT = Infinity;
    let bestFace = -1;

    for (let fi = 0; fi < this.faces.length; fi++) {
      const f = this.faces[fi];
      if (f.length < 3) continue;
      if (f.length <= 4) {
        const a = this.verts[f[0]];
        for (let i = 1; i + 1 < f.length; i++) {
          const t = rayTriangleLocal(
            _rayLocalOrigin.x, _rayLocalOrigin.y, _rayLocalOrigin.z,
            _rayLocalDir.x, _rayLocalDir.y, _rayLocalDir.z,
            a, this.verts[f[i]], this.verts[f[i + 1]]
          );
          if (t !== null && t < bestT) {
            bestT = t;
            bestFace = fi;
          }
        }
      } else {
        const center = this.computeFaceCenter(fi, _vD);
        for (let i = 0; i < f.length; i++) {
          const t = rayTriangleLocal(
            _rayLocalOrigin.x, _rayLocalOrigin.y, _rayLocalOrigin.z,
            _rayLocalDir.x, _rayLocalDir.y, _rayLocalDir.z,
            this.verts[f[i]], this.verts[f[(i + 1) % f.length]], center
          );
          if (t !== null && t < bestT) {
            bestT = t;
            bestFace = fi;
          }
        }
      }
    }

    if (bestFace < 0) return null;
    const localPoint = _rayLocalOrigin.clone().addScaledVector(_rayLocalDir, bestT);
    return { faceIndex: bestFace, t: bestT, localPoint };
  }

  /**
   * Devuelve índices únicos de vértices cubiertos por la selección actual ('vertex' | 'edge' | 'face').
   */
  getSelectedVertexIndices(mode, selection) {
    const out = new Set();
    if (!selection || !selection.size) return out;
    if (mode === 'vertex') {
      for (const vi of selection) {
        if (vi >= 0 && vi < this.verts.length) out.add(vi);
      }
    } else if (mode === 'edge') {
      const edges = this.getEdges();
      for (const ei of selection) {
        const e = edges[ei];
        if (e) { out.add(e.a); out.add(e.b); }
      }
    } else if (mode === 'face') {
      for (const fi of selection) {
        const f = this.faces[fi];
        if (f) {
          for (let i = 0; i < f.length; i++) out.add(f[i]);
        }
      }
    }
    return out;
  }

  /**
   * Elimina vértices huérfanos sin caras ni aristas sueltas asociadas y remapea índices.
   */
  pruneUnusedVertices() {
    const used = new Uint8Array(this.verts.length);
    for (let fi = 0; fi < this.faces.length; fi++) {
      const f = this.faces[fi];
      for (let i = 0; i < f.length; i++) used[f[i]] = 1;
    }
    for (let li = 0; li < this.looseEdges.length; li++) {
      const [a, b] = this.looseEdges[li];
      if (a >= 0 && a < used.length) used[a] = 1;
      if (b >= 0 && b < used.length) used[b] = 1;
    }

    const remap = new Int32Array(this.verts.length);
    remap.fill(-1);
    const nextVerts = [];
    for (let i = 0; i < this.verts.length; i++) {
      if (used[i]) {
        remap[i] = nextVerts.length;
        nextVerts.push(this.verts[i]);
      }
    }
    if (nextVerts.length === this.verts.length) {
      this.invalidateTopology();
      return null;
    }

    this.verts = nextVerts;
    for (let fi = 0; fi < this.faces.length; fi++) {
      const f = this.faces[fi];
      for (let i = 0; i < f.length; i++) f[i] = remap[f[i]];
    }
    this.looseEdges = this.looseEdges
      .map(([a, b]) => [remap[a], remap[b]])
      .filter(([a, b]) => a >= 0 && b >= 0 && a !== b);
    this._remapCreases(remap);
    this.invalidateTopology();
    return remap;
  }

  subdivideSelection(mode, selection, cuts = 1) {
    return subdivideSelectionImpl(this, mode, selection, cuts);
  }

  extrudeSelection(mode, selection, distance = 0.06) {
    return extrudeSelectionImpl(this, mode, selection, distance);
  }

  deleteSelection(mode, selection) {
    return deleteSelectionImpl(this, mode, selection);
  }

  _interpolateFaceUv(fi, px, py, pz) {
    const f = this.faces[fi];
    const fUv = this.faceUvs[fi] || [];
    if (!f || !f.length) return [0, 0];
    let wSum = 0, uSum = 0, vSum = 0;
    for (let i = 0; i < f.length; i++) {
      const v = this.verts[f[i]];
      const d = Math.hypot(px - v.x, py - v.y, pz - v.z);
      if (d < 1e-6) return (fUv[i] || [0, 0]).slice();
      const w = 1 / (d * d);
      const uv = fUv[i] || [0, 0];
      uSum += uv[0] * w;
      vSum += uv[1] * w;
      wSum += w;
    }
    return wSum > 0 ? [uSum / wSum, vSum / wSum] : [0, 0];
  }

  knifeCut(opts) {
    return knifeCutImpl(this, opts);
  }

  computeLoopCutPlan(opts) {
    return computeLoopCutPlanImpl(this, opts);
  }

  loopCut(plan) {
    return loopCutImpl(this, plan);
  }

  sliceByPlaneLocal(planePointLocal, planeNormalLocal, opts) {
    return sliceByPlaneLocalImpl(this, planePointLocal, planeNormalLocal, opts);
  }

  mergeByDistance(threshold = 0.005, onlyVertices = null, opts = {}) {
    return mergeByDistanceImpl(this, threshold, onlyVertices, opts);
  }

  fillOrBridge(mode, selection) {
    return fillOrBridgeImpl(this, mode, selection);
  }

  bevelSelection(mode, selection, width = 0.08, segments = 1) {
    return bevelSelectionImpl(this, mode, selection, width, segments);
  }

  weldShells(opts = {}) {
    return weldShellsImpl(this, opts);
  }

  static mergeMeshes(items, opts = {}) {
    return mergeMeshesImpl(EditableMesh, items, opts);
  }
}
