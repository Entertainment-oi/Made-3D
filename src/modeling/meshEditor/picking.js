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

function clipSegFraction2D(ax, ay, bx, by, minX, minY, maxX, maxY) {
  const dx = bx - ax;
  const dy = by - ay;
  if (dx * dx + dy * dy < 1e-4) {
    const mx = (ax + bx) * 0.5;
    const my = (ay + by) * 0.5;
    return mx >= minX && mx <= maxX && my >= minY && my <= maxY ? 1 : 0;
  }
  let t0 = 0;
  let t1 = 1;
  const clip = (p, q) => {
    if (Math.abs(p) < 1e-9) return q >= 0;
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
  if (
    !clip(-dx, ax - minX) ||
    !clip(dx, maxX - ax) ||
    !clip(-dy, ay - minY) ||
    !clip(dy, maxY - ay)
  ) {
    return 0;
  }
  return Math.max(0, t1 - t0);
}

function polygonArea2D(poly) {
  if (!poly || poly.length < 3) return 0;
  let sum = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    sum += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
  }
  return Math.abs(sum) * 0.5;
}

function clipPolyToRect2D(poly, minX, minY, maxX, maxY) {
  const clipEdge = (pts, inside, intersect) => {
    if (!pts.length) return [];
    const out = [];
    let s = pts[pts.length - 1];
    let sIn = inside(s);
    for (let i = 0; i < pts.length; i++) {
      const e = pts[i];
      const eIn = inside(e);
      if (eIn) {
        if (!sIn) out.push(intersect(s, e));
        out.push(e);
      } else if (sIn) {
        out.push(intersect(s, e));
      }
      s = e;
      sIn = eIn;
    }
    return out;
  };

  let res = poly;
  res = clipEdge(
    res,
    (p) => p.x >= minX,
    (a, b) => {
      const dx = b.x - a.x;
      const t = Math.abs(dx) < 1e-9 ? 0 : (minX - a.x) / dx;
      return { x: minX, y: a.y + (b.y - a.y) * t };
    }
  );
  res = clipEdge(
    res,
    (p) => p.x <= maxX,
    (a, b) => {
      const dx = b.x - a.x;
      const t = Math.abs(dx) < 1e-9 ? 0 : (maxX - a.x) / dx;
      return { x: maxX, y: a.y + (b.y - a.y) * t };
    }
  );
  res = clipEdge(
    res,
    (p) => p.y >= minY,
    (a, b) => {
      const dy = b.y - a.y;
      const t = Math.abs(dy) < 1e-9 ? 0 : (minY - a.y) / dy;
      return { x: a.x + (b.x - a.x) * t, y: minY };
    }
  );
  res = clipEdge(
    res,
    (p) => p.y <= maxY,
    (a, b) => {
      const dy = b.y - a.y;
      const t = Math.abs(dy) < 1e-9 ? 0 : (maxY - a.y) / dy;
      return { x: a.x + (b.x - a.x) * t, y: maxY };
    }
  );
  return res;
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
  const COVERAGE_THRESHOLD = 0.5 - 1e-6;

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
      if (clipSegFraction2D(pa.x, pa.y, pb.x, pb.y, minX, minY, maxX, maxY) >= COVERAGE_THRESHOLD) {
        if (!set.has(ei)) added++;
        set.add(ei);
      }
    }
  } else {
    for (let fi = 0; fi < base.faces.length; fi++) {
      const f = base.faces[fi];
      if (!f || f.length < 3) continue;
      const poly = new Array(f.length);
      let cx = 0;
      let cy = 0;
      let ok = true;
      for (let i = 0; i < f.length; i++) {
        const p = pts[f[i]];
        if (!p || p.w <= 0.01) { ok = false; break; }
        poly[i] = { x: p.x, y: p.y };
        cx += p.x;
        cy += p.y;
      }
      if (!ok) continue;

      const faceArea = polygonArea2D(poly);
      let selected = false;
      if (faceArea > 1.0) {
        const clipped = clipPolyToRect2D(poly, minX, minY, maxX, maxY);
        const overlapArea = polygonArea2D(clipped);
        selected = overlapArea / faceArea >= COVERAGE_THRESHOLD;
      } else {
        // Cara casi de canto respecto a la cámara: evaluar fracción de aristas dentro del recuadro
        let totalLen = 0;
        let insideLen = 0;
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i];
          const b = poly[(i + 1) % poly.length];
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          if (len > 1e-4) {
            totalLen += len;
            insideLen += len * clipSegFraction2D(a.x, a.y, b.x, b.y, minX, minY, maxX, maxY);
          }
        }
        if (totalLen > 1.0) {
          selected = insideLen / totalLen >= COVERAGE_THRESHOLD;
        } else {
          cx /= f.length;
          cy /= f.length;
          selected = cx >= minX && cx <= maxX && cy >= minY && cy <= maxY;
        }
      }

      if (selected) {
        if (!set.has(fi)) added++;
        set.add(fi);
      }
    }
  }

  editor.resetNumericSession?.();
  editor._attached?.onSelectionChange?.(editor.getStats());
  return added;
}
