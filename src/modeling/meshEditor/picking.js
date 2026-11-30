import { Vec3 } from '../../math/Vec3.js';
import { Mat4 } from '../../math/Mat4.js';
import { clamp } from '../../gizmo/GizmoRenderer2D.js';
import { screenRay } from '../../gizmo/GizmoTransform.js';

const _tmpVec = new Vec3();
const _tmpPos = new Vec3();
const _invMat = new Mat4();

export function distToSegment2D(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function pickGizmoImpl(editor, camera, x, y, touch) {
  if (editor.transformMode === 'select') return null;
  const state = editor._buildProxyGizmoState(camera, editor._W, editor._H);
  if (!state || !state.frame.vis) return null;
  const ray = screenRay(camera, editor._ray, x, y, editor._W, editor._H);
  const shapes = editor._renderer2d.buildShapes(state.proxy, state.frame);
  const best = editor._renderer2d.pickFromShapes(shapes, x, y, touch, ray.direction);
  return best ? { shape: best, frame: state.frame, ray } : null;
}

export function pickElementImpl(editor, camera, x, y, touch) {
  const mesh = editor.mesh;
  const base = editor.baseMesh;
  if (!mesh || !base || !camera) return null;

  mesh.updateWorldMatrix(true, false);
  _invMat.copyInverse(mesh.matrixWorld);
  const ray = screenRay(camera, editor._ray, x, y, editor._W, editor._H);
  const faceHit = base.raycastFace(ray, _invMat);

  if (editor.selectionMode === 'face') {
    return faceHit ? { type: 'face', index: faceHit.faceIndex } : null;
  }

  const hitFaceVerts = new Set();
  const hitFaceEdgeKeys = new Set();
  if (faceHit) {
    const f = base.faces[faceHit.faceIndex];
    if (f) {
      for (let i = 0; i < f.length; i++) {
        const a = f[i], b = f[(i + 1) % f.length];
        hitFaceVerts.add(a);
        hitFaceEdgeKeys.add(a < b ? `${a}_${b}` : `${b}_${a}`);
      }
    }
  }

  if (editor.selectionMode === 'vertex') {
    const tol = touch ? 20 : 13;
    let best = null;
    let bestScore = Infinity;
    for (let vi = 0; vi < base.verts.length; vi++) {
      const v = base.verts[vi];
      _tmpVec.set(v.x, v.y, v.z).applyMatrix4(mesh.matrixWorld);
      const p = editor._renderer2d.project(camera, _tmpVec, editor._W, editor._H);
      if (p.w <= 0.01) continue;
      const dist2D = Math.hypot(x - p.x, y - p.y);
      if (dist2D > tol) continue;
      const onHitFace = hitFaceVerts.has(vi) ? 0 : 18;
      const score = dist2D + onHitFace + p.w * 0.05;
      if (score < bestScore) {
        bestScore = score;
        best = { type: 'vertex', index: vi };
      }
    }
    return best;
  }

  const tol = touch ? 17 : 11;
  const edges = base.getEdges();
  let best = null;
  let bestScore = Infinity;
  for (let ei = 0; ei < edges.length; ei++) {
    const e = edges[ei];
    const va = base.verts[e.a];
    const vb = base.verts[e.b];
    _tmpPos.set(va.x, va.y, va.z).applyMatrix4(mesh.matrixWorld);
    _tmpVec.set(vb.x, vb.y, vb.z).applyMatrix4(mesh.matrixWorld);
    const pa = editor._renderer2d.project(camera, _tmpPos, editor._W, editor._H);
    const pb = editor._renderer2d.project(camera, _tmpVec, editor._W, editor._H);
    if (pa.w <= 0.01 || pb.w <= 0.01) continue;
    const dist2D = distToSegment2D(x, y, pa.x, pa.y, pb.x, pb.y);
    if (dist2D > tol) continue;
    const onHitFace = hitFaceEdgeKeys.has(e.key) ? 0 : 16;
    const midW = (pa.w + pb.w) * 0.5;
    const score = dist2D + onHitFace + midW * 0.05;
    if (score < bestScore) {
      bestScore = score;
      best = { type: 'edge', index: ei };
    }
  }
  return best;
}

export function selectElementsInBoxImpl(editor, camera, x0, y0, x1, y1, additive = false) {
  const mesh = editor.mesh;
  const base = editor.baseMesh;
  if (!mesh || !base || !camera) return 0;
  const minX = Math.min(x0, x1);
  const maxX = Math.max(x0, x1);
  const minY = Math.min(y0, y1);
  const maxY = Math.max(y0, y1);

  const pts = editor._projectBaseVerts(camera, mesh, base, editor._W, editor._H);
  const set = editor.getActiveSelectionSet();
  if (!additive) set.clear();

  const inBox = (p) => p && p.w > 0.01 && p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;
  const segHitsBox = (ax, ay, bx, by) => {
    if (ax >= minX && ax <= maxX && ay >= minY && ay <= maxY) return true;
    if (bx >= minX && bx <= maxX && by >= minY && by <= maxY) return true;
    const clipEdge = (xA, yA, xB, yB, cx0, cy0, cx1, cy1) => {
      const ddx = xB - xA, ddy = yB - yA;
      const edx = cx1 - cx0, edy = cy1 - cy0;
      const den = ddx * edy - ddy * edx;
      if (Math.abs(den) < 1e-8) return false;
      const t = ((cx0 - xA) * edy - (cy0 - yA) * edx) / den;
      const u = ((cx0 - xA) * ddy - (cy0 - yA) * ddx) / den;
      return t >= 0 && t <= 1 && u >= 0 && u <= 1;
    };
    return (
      clipEdge(ax, ay, bx, by, minX, minY, maxX, minY) ||
      clipEdge(ax, ay, bx, by, maxX, minY, maxX, maxY) ||
      clipEdge(ax, ay, bx, by, maxX, maxY, minX, maxY) ||
      clipEdge(ax, ay, bx, by, minX, maxY, minX, minY)
    );
  };

  let added = 0;
  if (editor.selectionMode === 'vertex') {
    for (let vi = 0; vi < pts.length; vi++) {
      if (inBox(pts[vi])) {
        if (!set.has(vi)) added++;
        set.add(vi);
      }
    }
  } else if (editor.selectionMode === 'edge') {
    const edges = base.getEdges();
    for (let ei = 0; ei < edges.length; ei++) {
      const pa = pts[edges[ei].a];
      const pb = pts[edges[ei].b];
      if (!pa || !pb || pa.w <= 0.01 || pb.w <= 0.01) continue;
      if (segHitsBox(pa.x, pa.y, pb.x, pb.y)) {
        if (!set.has(ei)) added++;
        set.add(ei);
      }
    }
  } else {
    for (let fi = 0; fi < base.faces.length; fi++) {
      const f = base.faces[fi];
      let cx = 0, cy = 0, ok = true, anyVertIn = false;
      for (let i = 0; i < f.length; i++) {
        const p = pts[f[i]];
        if (!p || p.w <= 0.01) { ok = false; break; }
        cx += p.x; cy += p.y;
        if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) anyVertIn = true;
      }
      if (!ok || !f.length) continue;
      cx /= f.length; cy /= f.length;
      const centerIn = cx >= minX && cx <= maxX && cy >= minY && cy <= maxY;
      let edgeCross = false;
      if (!centerIn && !anyVertIn) {
        for (let i = 0; i < f.length; i++) {
          const pa = pts[f[i]], pb = pts[f[(i + 1) % f.length]];
          if (segHitsBox(pa.x, pa.y, pb.x, pb.y)) { edgeCross = true; break; }
        }
      }
      if (centerIn || anyVertIn || edgeCross) {
        if (!set.has(fi)) added++;
        set.add(fi);
      }
    }
  }

  editor._attached?.onSelectionChange?.(editor.getStats());
  return added;
}
