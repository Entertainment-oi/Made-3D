import { Vec3 } from '../../math/Vec3.js';
import { Mat4 } from '../../math/Mat4.js';
import { Raycaster } from '../../core/Raycaster.js';
import { screenRay } from '../../gizmo/GizmoTransform.js';

const _tmpVec = new Vec3();
const _tmpVec2 = new Vec3();
const _tmpVec3 = new Vec3();
const _invMat = new Mat4();
const _rayTmp0 = new Raycaster();
const _rayTmp1 = new Raycaster();
const _rayLocal0 = { origin: new Vec3(), direction: new Vec3(0, 0, -1) };
const _rayLocal1 = { origin: new Vec3(), direction: new Vec3(0, 0, -1) };

export function buildCutContextImpl(editor, camera, x0, y0, x1, y1) {
  const mesh = editor.mesh;
  const base = editor.baseMesh;
  if (!mesh || !base || !camera) return null;

  mesh.updateWorldMatrix(true, false);
  camera.updateWorldMatrix(true, false);
  if (camera.updateViewMatrix) camera.updateViewMatrix();
  _invMat.copyInverse(mesh.matrixWorld);

  const projVerts = editor._projectBaseVerts(camera, mesh, base, editor._W, editor._H);

  const allowBackfaces = mesh.material?.side === 'double';
  const ce = camera.matrixWorld.elements;
  const camPosW = new Vec3(ce[12], ce[13], ce[14]);
  const camBackW = new Vec3(ce[8], ce[9], ce[10]).normalize();
  const camRightW = new Vec3(ce[0], ce[1], ce[2]).normalize();
  const camUpW = new Vec3(ce[4], ce[5], ce[6]).normalize();

  const worldVerts = new Array(base.verts.length);
  for (let i = 0; i < base.verts.length; i++) {
    const v = base.verts[i];
    worldVerts[i] = new Vec3(v.x, v.y, v.z).applyMatrix4(mesh.matrixWorld);
  }

  const me = mesh.matrixWorld.elements;
  const det3 = me[0] * (me[5] * me[10] - me[9] * me[6])
    - me[4] * (me[1] * me[10] - me[9] * me[2])
    + me[8] * (me[1] * me[6] - me[5] * me[2]);
  const sign = det3 < 0 ? -1 : 1;

  const faceFrontMask = new Uint8Array(base.faces.length);
  for (let fi = 0; fi < base.faces.length; fi++) {
    if (allowBackfaces) {
      faceFrontMask[fi] = 1;
      continue;
    }
    const f = base.faces[fi];
    if (!f || f.length < 3) continue;
    let nx = 0, ny = 0, nz = 0;
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < f.length; i++) {
      const a = worldVerts[f[i]];
      const b = worldVerts[f[(i + 1) % f.length]];
      cx += a.x; cy += a.y; cz += a.z;
      nx += (a.y - b.y) * (a.z + b.z);
      ny += (a.z - b.z) * (a.x + b.x);
      nz += (a.x - b.x) * (a.y + b.y);
    }
    nx *= sign; ny *= sign; nz *= sign;
    cx /= f.length; cy /= f.length; cz /= f.length;
    if (camera.fov) {
      const tx = camPosW.x - cx, ty = camPosW.y - cy, tz = camPosW.z - cz;
      faceFrontMask[fi] = nx * tx + ny * ty + nz * tz > 1e-6 ? 1 : 0;
    } else {
      faceFrontMask[fi] = nx * camBackW.x + ny * camBackW.y + nz * camBackW.z > 1e-6 ? 1 : 0;
    }
  }

  const r0 = screenRay(camera, _rayTmp0, x0, y0, editor._W, editor._H);
  const r1 = screenRay(camera, _rayTmp1, x1, y1, editor._W, editor._H);

  const toLocalRay = (wRay, outRay) => {
    outRay.origin.copy(wRay.origin).applyMatrix4(_invMat);
    _tmpVec.copy(wRay.origin).add(wRay.direction).applyMatrix4(_invMat);
    outRay.direction.copy(_tmpVec).sub(outRay.origin).normalize();
  };
  toLocalRay(r0, _rayLocal0);
  toLocalRay(r1, _rayLocal1);

  let planeNormalLocal = null;
  let planePointLocal = null;
  if (Math.hypot(x1 - x0, y1 - y0) >= 2) {
    const p0W = r0.origin;
    const p1W = _tmpVec2.copy(r0.origin).add(r0.direction);
    const p2W = camera.fov
      ? _tmpVec3.copy(r1.origin).add(r1.direction)
      : _tmpVec3.copy(r1.origin);
    const p0L = p0W.clone().applyMatrix4(_invMat);
    const p1L = p1W.clone().applyMatrix4(_invMat);
    const p2L = p2W.clone().applyMatrix4(_invMat);
    const e1 = p1L.clone().sub(p0L);
    const e2 = p2L.clone().sub(p0L);
    const nL = e1.cross(e2);
    if (nL.lengthSq() > 1e-12) {
      planePointLocal = p0L;
      planeNormalLocal = nL.normalize();
    }
  }

  return {
    projVerts,
    worldVerts,
    faceFrontMask,
    camRightW,
    camUpW,
    planePointLocal,
    planeNormalLocal,
    ray0Local: _rayLocal0,
    ray1Local: _rayLocal1,
  };
}

export function buildLoopPlanFromDragImpl(editor, camera, x0, y0, x1, y1, lockedVertical = null) {
  const base = editor.baseMesh;
  const mesh = editor.mesh;
  if (!base || !mesh || !camera) return null;
  const ctx = buildCutContextImpl(editor, camera, x0, y0, x1, y1);
  if (!ctx) return null;

  const dx = x1 - x0;
  const dy = y1 - y0;
  const isVerticalCut = typeof lockedVertical === 'boolean' ? lockedVertical : Math.abs(dx) >= Math.abs(dy);

  const freeTopologyCut = Boolean(editor.freeTopologyCut);
  const snapDivision = editor.snapDivision !== false;

  const tryPickFaceAt = (px, py) => {
    const r = screenRay(camera, editor._ray, px, py, editor._W, editor._H);
    return base.raycastFace(r, _invMat);
  };

  let hit = snapDivision
    ? (tryPickFaceAt(x1, y1) || tryPickFaceAt((x0 + x1) * 0.5, (y0 + y1) * 0.5) || tryPickFaceAt(x0, y0))
    : tryPickFaceAt(x1, y1);
  let anchorFace = hit ? hit.faceIndex : -1;
  let anchorLocal = hit ? hit.localPoint : null;

  if (anchorFace < 0) {
    let bestDist = Infinity;
    for (let fi = 0; fi < base.faces.length; fi++) {
      if (!ctx.faceFrontMask[fi]) continue;
      const f = base.faces[fi];
      let sx = 0, sy = 0, ok = true;
      for (let i = 0; i < f.length; i++) {
        const p = ctx.projVerts[f[i]];
        if (!p || p.w <= 0.01) { ok = false; break; }
        sx += p.x; sy += p.y;
      }
      if (!ok || !f.length) continue;
      const d = Math.hypot(sx / f.length - x1, sy / f.length - y1);
      if (d < bestDist) {
        bestDist = d;
        anchorFace = fi;
      }
    }
    if (anchorFace >= 0) {
      const fc = base.computeFaceCenter(anchorFace, new Vec3());
      if (snapDivision) {
        anchorLocal = fc;
      } else {
        const fn = base.computeFaceNormal(anchorFace, new Vec3());
        const rayL = ctx.ray1Local;
        const denom = fn.x * rayL.direction.x + fn.y * rayL.direction.y + fn.z * rayL.direction.z;
        if (Math.abs(denom) > 1e-4) {
          const tRay = ((fc.x - rayL.origin.x) * fn.x + (fc.y - rayL.origin.y) * fn.y + (fc.z - rayL.origin.z) * fn.z) / denom;
          if (Number.isFinite(tRay) && tRay > 0) {
            anchorLocal = new Vec3(
              rayL.origin.x + rayL.direction.x * tRay,
              rayL.origin.y + rayL.direction.y * tRay,
              rayL.origin.z + rayL.direction.z * tRay
            );
          }
        }
        if (!anchorLocal) {
          const fallbackHit = tryPickFaceAt((x0 + x1) * 0.5, (y0 + y1) * 0.5) || tryPickFaceAt(x0, y0);
          if (fallbackHit) {
            anchorFace = fallbackHit.faceIndex;
            anchorLocal = fallbackHit.localPoint;
          } else {
            anchorLocal = fc;
          }
        }
      }
    }
  }

  let fallbackPointL = anchorLocal ? anchorLocal.clone() : new Vec3(0, 0, 0);
  if (snapDivision && !freeTopologyCut && anchorFace >= 0 && base.faces[anchorFace]?.length !== 4) {
    fallbackPointL = base.computeFaceCenter(anchorFace, new Vec3());
  }
  if (!anchorLocal && base.verts.length) {
    fallbackPointL.set(0, 0, 0);
    for (let i = 0; i < base.verts.length; i++) {
      fallbackPointL.x += base.verts[i].x;
      fallbackPointL.y += base.verts[i].y;
      fallbackPointL.z += base.verts[i].z;
    }
    fallbackPointL.multiplyScalar(1 / base.verts.length);
  }

  const fallbackPointW = fallbackPointL.clone().applyMatrix4(mesh.matrixWorld);
  const wAxis = isVerticalCut ? ctx.camRightW : ctx.camUpW;
  const tA = isVerticalCut ? ctx.camUpW : ctx.camRightW;
  const tB = new Vec3().crossVectors(wAxis, tA).normalize();
  const p0L = fallbackPointW.clone().applyMatrix4(_invMat);
  const p1L = fallbackPointW.clone().add(tA).applyMatrix4(_invMat).sub(p0L);
  const p2L = fallbackPointW.clone().add(tB).applyMatrix4(_invMat).sub(p0L);
  const planeNormalLocal = new Vec3().crossVectors(p1L, p2L).normalize();

  const plan = base.computeLoopCutPlan({
    projVerts: ctx.projVerts,
    faceFrontMask: ctx.faceFrontMask,
    anchorFace,
    anchorLocal,
    isVerticalCut,
    snapDivision: !freeTopologyCut && snapDivision,
    snapVertices: snapDivision,
    freeTopologyCut,
    planePointLocal: p0L,
    planeNormalLocal,
  });
  if (plan) plan.isVerticalCut = isVerticalCut;
  return plan;
}
