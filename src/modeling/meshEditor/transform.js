import { Vec3 } from '../../math/Vec3.js';
import { Quat } from '../../math/Quat.js';
import { Mat4 } from '../../math/Mat4.js';
import { PAIRS } from '../../gizmo/GizmoRenderer2D.js';
import { closestT, planeHit, initRotateDrag, stepRotateDrag } from '../../gizmo/GizmoTransform.js';
import { syncMeshSubsurf, snapshotMeshModelingState } from '../SubdivisionSurface.js';

const _tmpVec = new Vec3();
const _tmpPos = new Vec3();
const _tmpQuat2 = new Quat();
const _tmpScale = new Vec3();

const fmt = (v) => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(2);
const f2 = (v) => v.toFixed(2);

export function getGizmoAxesImpl(editor) {
  if (!editor.mesh) {
    return {
      x: new Vec3(1, 0, 0),
      y: new Vec3(0, 1, 0),
      z: new Vec3(0, 0, 1),
    };
  }

  editor.mesh.updateWorldMatrix(true, false);
  const bq = new Quat();
  editor.mesh.matrixWorld.decompose(_tmpPos, bq, _tmpScale);
  const objX = new Vec3(1, 0, 0).applyQuaternion(bq).normalize();
  const objY = new Vec3(0, 1, 0).applyQuaternion(bq).normalize();
  const objZ = new Vec3(0, 0, 1).applyQuaternion(bq).normalize();

  if (editor.space !== 'local') {
    return {
      x: new Vec3(1, 0, 0),
      y: new Vec3(0, 1, 0),
      z: new Vec3(0, 0, 1),
    };
  }

  const base = editor.baseMesh;
  if (!base) {
    return { x: objX, y: objY, z: objZ };
  }

  editor.mesh.matrixWorld.normalMatrix(editor._normalMat3);

  const orthoFrameFromNZ = (zAxis, tangentHint) => {
    const z = zAxis.clone().normalize();
    const x = new Vec3();
    const candidates = [];
    if (tangentHint) candidates.push(tangentHint);
    candidates.push(objX, objZ, new Vec3(1, 0, 0), new Vec3(0, 0, 1), new Vec3(0, 1, 0));
    let found = false;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (!c) continue;
      x.copy(c).addScaledVector(z, -c.dot(z));
      if (x.lengthSq() > 1e-8) {
        x.normalize();
        found = true;
        break;
      }
    }
    if (!found) x.set(1, 0, 0);
    const y = new Vec3().crossVectors(z, x).normalize();
    return { x, y, z };
  };

  if (editor.selectionMode === 'face' && editor.selectedFaces.size > 0) {
    const sumN = new Vec3();
    let lastFi = -1;
    for (const fi of editor.selectedFaces) {
      if (fi < 0 || fi >= base.faces.length) continue;
      base.computeFaceAreaNormal(fi, _tmpVec);
      sumN.add(_tmpVec);
      lastFi = fi;
    }
    const zAxis = sumN.lengthSq() > 1e-10
      ? editor._localNormalToWorld(sumN.x, sumN.y, sumN.z, new Vec3())
      : null;
    if (zAxis) {
      let tanW = null;
      if (lastFi >= 0) {
        const f = base.faces[lastFi];
        if (f && f.length >= 2) {
          const va = base.verts[f[0]];
          const vb = base.verts[f[1]];
          tanW = editor._localDirToWorld(vb.x - va.x, vb.y - va.y, vb.z - va.z, new Vec3());
        }
      }
      return orthoFrameFromNZ(zAxis, tanW);
    }
  } else if (editor.selectionMode === 'edge' && editor.selectedEdges.size > 0) {
    const edges = base.getEdges();
    const sumN = new Vec3();
    const faceSeen = new Set();
    let lastEdge = null;
    let edgeCount = 0;
    for (const ei of editor.selectedEdges) {
      const edge = edges[ei];
      if (!edge) continue;
      lastEdge = edge;
      edgeCount++;
      if (edge.faces && edge.faces.length) {
        for (let i = 0; i < edge.faces.length; i++) {
          const fi = edge.faces[i];
          if (faceSeen.has(fi)) continue;
          faceSeen.add(fi);
          base.computeFaceAreaNormal(fi, _tmpVec);
          sumN.add(_tmpVec);
        }
      } else {
        base.computeVertexNormal(edge.a, _tmpVec);
        sumN.add(_tmpVec);
        base.computeVertexNormal(edge.b, _tmpVec);
        sumN.add(_tmpVec);
      }
    }

    const nWorld = sumN.lengthSq() > 1e-10
      ? editor._localNormalToWorld(sumN.x, sumN.y, sumN.z, new Vec3())
      : null;
    const edgeDir = lastEdge
      ? editor._localDirToWorld(
          base.verts[lastEdge.b].x - base.verts[lastEdge.a].x,
          base.verts[lastEdge.b].y - base.verts[lastEdge.a].y,
          base.verts[lastEdge.b].z - base.verts[lastEdge.a].z,
          new Vec3()
        )
      : null;

    if (edgeCount === 1 && edgeDir) {
      const x = edgeDir;
      const z = new Vec3();
      const refList = [nWorld, objZ, objY, new Vec3(0, 1, 0), new Vec3(0, 0, 1)];
      for (let i = 0; i < refList.length; i++) {
        const ref = refList[i];
        if (!ref) continue;
        z.copy(ref).addScaledVector(x, -ref.dot(x));
        if (z.lengthSq() > 1e-8) {
          z.normalize();
          const y = new Vec3().crossVectors(z, x).normalize();
          return { x, y, z };
        }
      }
    }
    if (nWorld) {
      return orthoFrameFromNZ(nWorld, edgeDir);
    }
  } else if (editor.selectionMode === 'vertex' && editor.selectedVertices.size > 0) {
    const sumN = new Vec3();
    for (const vi of editor.selectedVertices) {
      if (vi < 0 || vi >= base.verts.length) continue;
      base.computeVertexNormal(vi, _tmpVec);
      sumN.add(_tmpVec);
    }
    const zAxis = sumN.lengthSq() > 1e-10
      ? editor._localNormalToWorld(sumN.x, sumN.y, sumN.z, new Vec3())
      : null;
    if (zAxis) {
      return orthoFrameFromNZ(zAxis, null);
    }
  }

  return { x: objX, y: objY, z: objZ };
}

export function buildProxyGizmoStateImpl(editor, camera, W, H) {
  const P = editor._getSelectionCentroidWorld(new Vec3());
  if (!P || !camera) return null;

  const ax = editor.getGizmoAxes();

  camera.updateWorldMatrix(true, false);
  if (camera.updateViewMatrix) camera.updateViewMatrix();
  const e = camera.matrixWorld.elements;
  const cp = new Vec3(e[12], e[13], e[14]);
  const dist = Math.max(1e-3, cp.distanceTo(P));
  const px = editor.size <= 1 ? editor.size * H : editor.size;
  const worldH = camera.fov
    ? 2 * dist * Math.tan((camera.fov * Math.PI) / 360)
    : Math.abs((camera.top ?? 1) - (camera.bottom ?? -1));

  const pr = editor._renderer2d.project(camera, P, W, H);
  const frame = {
    P,
    ax,
    L: (px * worldH) / Math.max(1, H),
    view: new Vec3().copy(P).sub(cp).normalize(),
    vis: pr.w > 0.01,
    back: new Vec3(e[8], e[9], e[10]).normalize(),
    right: new Vec3(e[0], e[1], e[2]).normalize(),
    up: new Vec3(e[4], e[5], e[6]).normalize(),
    isPivotEdit: false,
  };

  const proxy = {
    _mode: editor.transformMode,
    objects: editor.mesh ? [editor.mesh] : [],
    editPivot: false,
    _space: editor.space,
    camera,
    W,
    H,
    size: editor.size,
    look: editor.look,
    show: editor.show,
    hover: editor.hoverGizmo,
    drag: editor.drag,
  };

  return { proxy, frame };
}

export function beginDragImpl(editor, pickRes, x, y, e) {
  const base = editor.baseMesh;
  const mesh = editor.mesh;
  if (!base || !mesh) return null;
  editor.resetNumericSession?.();

  const selVerts = base.getSelectedVertexIndices(editor.selectionMode, editor.getActiveSelectionSet());
  if (!selVerts.size) return null;

  mesh.updateWorldMatrix(true, false);
  const matWorld = mesh.matrixWorld.clone();
  const invWorld = new Mat4().copyInverse(matWorld);
  const beforeState = snapshotMeshModelingState(mesh);

  const startLocal = new Map();
  const startWorld = new Map();
  for (const vi of selVerts) {
    const v = base.verts[vi];
    const lv = new Vec3(v.x, v.y, v.z);
    const wv = lv.clone().applyMatrix4(matWorld);
    startLocal.set(vi, lv);
    startWorld.set(vi, wv);
  }

  const { shape, frame: F, ray } = pickRes;
  const key = shape.key;
  const m = editor.transformMode;
  const axn = /^[xyz][+-]?$/.test(key) ? key[0] : null;
  const sg = key[1] === '-' ? -1 : 1;
  const A = axn ? new Vec3().copy(F.ax[axn]).multiplyScalar(sg) : null;

  const d = {
    key,
    axis: axn,
    sg,
    type: m,
    P0: F.P.clone(),
    L: F.L,
    ax: F.ax,
    x0: x,
    y0: y,
    clientX0: e.clientX,
    clientY0: e.clientY,
    id: e.pointerId,
    moved: false,
    text: '',
    raw: 0,
    acc: 0,
    accShown: 0,
    beforeState,
    startLocal,
    startWorld,
    matWorld,
    invWorld,
    ctrl: editor._attached?.getControls?.()?.enabled ?? true,
  };

  if (m === 'rotate') {
    const ringR = (key === 'view' ? editor.look?.viewR : editor.look?.ringR) ?? 0.85;
    if (!initRotateDrag(d, key === 'view' ? F.back : A, F, ray, ringR * F.L)) return null;
  } else if (A) {
    d.A = A;
    d.t0 = closestT(F.P, A, ray);
    if (d.t0 === null) return null;
  } else if (PAIRS[key]) {
    const [u, v, n] = PAIRS[key];
    d.n = F.ax[n];
    d.u = F.ax[u];
    d.w = F.ax[v];
    d.un = u;
    d.wn = v;
    d.axes = [u, v];
    d.h0 = planeHit(F.P, d.n, ray);
    if (!d.h0) return null;
    if (m === 'scale') {
      d.len0 = _tmpVec.subVectors(d.h0, F.P).length();
      if (d.len0 < 1e-6) return null;
    }
  } else if (key === 'free') {
    d.n = F.back;
    d.h0 = planeHit(F.P, d.n, ray);
    if (!d.h0) return null;
  }

  return d;
}

export function updateDragImpl(editor, d, ray, x, y) {
  const base = editor.baseMesh;
  const mesh = editor.mesh;
  if (!base || !mesh) return false;

  let text = '';
  let snapped = false;

  if (d.type === 'translate') {
    const sn = editor._snapVal('translation');
    snapped = !!sn;
    const del = new Vec3();
    if (d.A) {
      const t = closestT(d.P0, d.A, ray);
      if (t === null) return false;
      let k = t - d.t0;
      if (sn) k = Math.round(k / sn) * sn;
      del.addScaledVector(d.A, k);
      text = `${d.axis.toUpperCase()}  ${fmt(k * d.sg)}`;
    } else {
      const h = planeHit(d.P0, d.n, ray);
      if (!h) return false;
      h.sub(d.h0);
      const q = (v) => (sn ? Math.round(v / sn) * sn : v);
      if (d.u) {
        const a = q(h.dot(d.u));
        const b = q(h.dot(d.w));
        del.addScaledVector(d.u, a).addScaledVector(d.w, b);
        text = `Δ${d.un.toUpperCase()} ${fmt(a)}   Δ${d.wn.toUpperCase()} ${fmt(b)}`;
      } else {
        del.set(q(h.x), q(h.y), q(h.z));
        text = `Δ ${del.length().toFixed(2)}`;
      }
    }

    for (const [vi, w0] of d.startWorld.entries()) {
      _tmpVec.copy(w0).add(del).applyMatrix4(d.invWorld);
      base.verts[vi].x = _tmpVec.x;
      base.verts[vi].y = _tmpVec.y;
      base.verts[vi].z = _tmpVec.z;
    }
  } else if (d.type === 'rotate') {
    const sn = editor._snapVal('rotation');
    const step = stepRotateDrag(d, ray, sn);
    if (!step) return false;
    const a = step.angle;
    snapped = step.snapped;
    const dq = _tmpQuat2.setFromAxisAngle(d.A, a);

    for (const [vi, w0] of d.startWorld.entries()) {
      _tmpVec.copy(w0).sub(d.P0).applyQuaternion(dq).add(d.P0).applyMatrix4(d.invWorld);
      base.verts[vi].x = _tmpVec.x;
      base.verts[vi].y = _tmpVec.y;
      base.verts[vi].z = _tmpVec.z;
    }
    text = `${((a * 180) / Math.PI).toFixed(1)}°`;
  } else if (d.type === 'scale') {
    let f;
    if (d.A) {
      const t = closestT(d.P0, d.A, ray);
      if (t === null) return false;
      f = 1 + (t - d.t0) / d.L;
    } else if (d.axes) {
      const h = planeHit(d.P0, d.n, ray);
      if (!h) return false;
      f = _tmpVec.subVectors(h, d.P0).length() / d.len0;
    } else {
      f = Math.exp(((x - d.x0) - (y - d.y0)) / 150);
    }
    const sn = editor._snapVal('scale');
    snapped = !!sn;
    if (sn) f = Math.round(f / sn) * sn;
    f = Math.max(0.01, f);

    const scaleX = !d.axis && !d.axes ? f : (d.axis === 'x' || d.axes?.includes('x') ? f : 1);
    const scaleY = !d.axis && !d.axes ? f : (d.axis === 'y' || d.axes?.includes('y') ? f : 1);
    const scaleZ = !d.axis && !d.axes ? f : (d.axis === 'z' || d.axes?.includes('z') ? f : 1);

    for (const [vi, w0] of d.startWorld.entries()) {
      const rel = _tmpPos.copy(w0).sub(d.P0);
      const cx = rel.dot(d.ax.x) * scaleX;
      const cy = rel.dot(d.ax.y) * scaleY;
      const cz = rel.dot(d.ax.z) * scaleZ;
      _tmpVec
        .copy(d.P0)
        .addScaledVector(d.ax.x, cx)
        .addScaledVector(d.ax.y, cy)
        .addScaledVector(d.ax.z, cz)
        .applyMatrix4(d.invWorld);
      base.verts[vi].x = _tmpVec.x;
      base.verts[vi].y = _tmpVec.y;
      base.verts[vi].z = _tmpVec.z;
    }
    text = `×${f2(f)}`;
  }

  base.invalidateTopology();
  syncMeshSubsurf(mesh);

  d.text = text + (snapped ? '  · snap' : '');
  editor.info = { mode: d.type, key: d.key, text: d.text };
  editor._attached?.onReadoutChange?.(editor.info.text);
  return true;
}
