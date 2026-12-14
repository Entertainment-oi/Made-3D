import { Vec3 as Vector3 } from '../math/Vec3.js';
import { Quat as Quaternion } from '../math/Quat.js';
import { Mat4 as Matrix4 } from '../math/Mat4.js';
import { PAIRS } from './GizmoRenderer2D.js';
import {
  findIkBodyControlContext,
  captureChainTargets,
  solvePelvisMove,
  solveSpineBendTarget,
  solveSocketDrag,
  solveTwoBoneChain,
  updateChainPoleFromMidWorld,
} from '../objects/rigging/ikSolver.js';

export const SNAP_DEFAULT = { translation: 0.5, rotation: Math.PI / 12, scale: 0.1 };
export const LABEL = {
  select: 'Seleccionar',
  translate: 'Mover',
  rotate: 'Rotar',
  scale: 'Escalar',
  pivot: 'Pivote',
};

const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const fmt = (v) => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(2);
const f2 = (v) => v.toFixed(2);

const _tmpPos = new Vector3();
const _tmpQuat = new Quaternion();
const _tmpScale = new Vector3();
const _tmpVec = new Vector3();
const _tmpQuat2 = new Quaternion();
const _tmpTarget = new Vector3();
const _tmpLocal = new Vector3();

// Scratch exclusivos para setWorldTransform (evita colisión si el llamador pasa _tmpQuat / _tmpTarget).
const _swInvParent = new Matrix4();
const _swPos = new Vector3();
const _swQuat = new Quaternion();
const _swScale = new Vector3();
const _swLocal = new Vector3();

function hasInvertibleMatrix3(m) {
  const e = m.elements;
  const det =
    e[0] * (e[5] * e[10] - e[9] * e[6]) -
    e[4] * (e[1] * e[10] - e[9] * e[2]) +
    e[8] * (e[1] * e[6] - e[5] * e[2]);
  return Number.isFinite(det) && Math.abs(det) > 1e-12;
}

function quatFromUnitVectors(from, to, out = new Quaternion()) {
  let r = from.x * to.x + from.y * to.y + from.z * to.z + 1;
  if (r < 1e-6) {
    r = 0;
    if (Math.abs(from.x) > Math.abs(from.z)) {
      out.set(-from.y, from.x, 0, r);
    } else {
      out.set(0, -from.z, from.y, r);
    }
  } else {
    out.set(
      from.y * to.z - from.z * to.y,
      from.z * to.x - from.x * to.z,
      from.x * to.y - from.y * to.x,
      r
    );
  }
  return out.normalize();
}

export function screenRay(camera, raycaster, x, y, W, H) {
  camera.updateWorldMatrix(true, false);
  if (camera.updateViewMatrix) camera.updateViewMatrix();
  raycaster.setFromCamera({ x: (x / W) * 2 - 1, y: -(y / H) * 2 + 1 }, camera);
  return raycaster.ray;
}

export function closestT(P, D, { origin: O, direction: R }) {
  const b = D.dot(R);
  const x = P.x - O.x;
  const y = P.y - O.y;
  const z = P.z - O.z;
  const d = D.x * x + D.y * y + D.z * z;
  const e = R.x * x + R.y * y + R.z * z;
  const den = 1 - b * b;
  return den < 1e-6 ? null : (b * e - d) / den;
}

export function planeHit(P, n, { origin: O, direction: R }) {
  const den = R.dot(n);
  if (Math.abs(den) < 1e-6) return null;
  const s = ((P.x - O.x) * n.x + (P.y - O.y) * n.y + (P.z - O.z) * n.z) / den;
  return V(O.x + R.x * s, O.y + R.y * s, O.z + R.z * s);
}

/**
 * Posiciona/orienta `o` en el mundo de modo que su pivote quede en `worldPivotPos`
 * y su rotación mundial sea `worldQuat`, respetando el transform del padre y `o.pivot`.
 */
export function setWorldTransform(o, worldPivotPos, worldQuat) {
  const pa = o.parent;
  if (!pa) {
    if (worldPivotPos) {
      const pv = o.pivot;
      if (pv) o.position.set(worldPivotPos.x - pv.x, worldPivotPos.y - pv.y, worldPivotPos.z - pv.z);
      else o.position.copy(worldPivotPos);
    }
    if (worldQuat) o.quaternion.copy(worldQuat);
    return;
  }
  pa.updateWorldMatrix(true, false);
  _swInvParent.copyInverse(pa.matrixWorld);
  if (worldPivotPos) {
    _swLocal.copy(worldPivotPos).applyMatrix4(_swInvParent);
    const pv = o.pivot;
    if (pv) o.position.set(_swLocal.x - pv.x, _swLocal.y - pv.y, _swLocal.z - pv.z);
    else o.position.copy(_swLocal);
  }
  if (worldQuat) {
    pa.matrixWorld.decompose(_swPos, _swQuat, _swScale);
    o.quaternion.copy(_swQuat.invert().multiply(worldQuat));
  }
}

export function initRotateDrag(d, axis, F, ray, ringRadius = 1) {
  d.A = axis;
  const den = ray && ray.direction ? ray.direction.dot(d.A) : 0;
  const nDot = Math.abs(den);
  if (nDot >= 0.14 && ray && ray.origin) {
    const s =
      ((F.P.x - ray.origin.x) * d.A.x +
        (F.P.y - ray.origin.y) * d.A.y +
        (F.P.z - ray.origin.z) * d.A.z) /
      den;
    if (s > 0) {
      const h = V(
        ray.origin.x + ray.direction.x * s,
        ray.origin.y + ray.direction.y * s,
        ray.origin.z + ray.direction.z * s
      );
      const rel = h.sub(F.P);
      const lenSq = rel.lengthSq();
      const maxR = Math.max(1e-3, ringRadius) * 4;
      if (lenSq > 1e-8 && lenSq <= maxR * maxR) {
        d.v0 = rel.normalize();
        return true;
      }
    }
  }
  const edgePlaneN = F.back.clone();
  const h0 = planeHit(F.P, edgePlaneN, ray);
  if (!h0) return false;
  const frontVec = _tmpVec.copy(F.back).addScaledVector(d.A, -F.back.dot(d.A));
  if (frontVec.lengthSq() < 1e-6) {
    frontVec.copy(F.right).addScaledVector(d.A, -F.right.dot(d.A));
  }
  if (frontVec.lengthSq() < 1e-6) {
    frontVec.copy(F.up).addScaledVector(d.A, -F.up.dot(d.A));
  }
  if (frontVec.lengthSq() < 1e-6) return false;
  frontVec.normalize();
  const edgeTangent = new Vector3().crossVectors(d.A, frontVec);
  if (edgeTangent.lengthSq() < 1e-6) return false;
  edgeTangent.normalize();
  d.v0 = frontVec.clone();
  d.edgePlaneN = edgePlaneN;
  d.edgeH0 = h0;
  d.edgeTangent = edgeTangent;
  d.edgeRadius = Math.max(1e-4, ringRadius);
  return true;
}

export function stepRotateDrag(d, ray, snapStep = null) {
  let a;
  if (d.edgeTangent) {
    const h = planeHit(d.P0, d.edgePlaneN, ray);
    if (!h) return null;
    const delta = h.sub(d.edgeH0).dot(d.edgeTangent);
    a = delta / d.edgeRadius;
    d.acc = a;
  } else {
    const den = ray && ray.direction ? ray.direction.dot(d.A) : 0;
    if (Math.abs(den) < 1e-6) return null;
    const s =
      ((d.P0.x - ray.origin.x) * d.A.x +
        (d.P0.y - ray.origin.y) * d.A.y +
        (d.P0.z - ray.origin.z) * d.A.z) /
      den;
    if (s <= 0) return null;
    const h = _tmpTarget.set(
      ray.origin.x + ray.direction.x * s,
      ray.origin.y + ray.direction.y * s,
      ray.origin.z + ray.direction.z * s
    );
    h.sub(d.P0);
    if (h.lengthSq() < 1e-8) return null;
    h.normalize();
    const raw = Math.atan2(d.A.dot(_tmpVec.crossVectors(d.v0, h)), d.v0.dot(h));
    let da = raw - d.raw;
    if (da > Math.PI) da -= 2 * Math.PI;
    if (da < -Math.PI) da += 2 * Math.PI;
    d.raw = raw;
    d.acc += da;
    a = d.acc;
  }
  const snapped = !!snapStep;
  if (snapStep) a = Math.round(a / snapStep) * snapStep;
  d.accShown = a;
  return { angle: a, snapped };
}

export function beginDrag(gizmo, key, F, ray, x, y, e) {
  const m = gizmo.editPivot ? 'pivot' : gizmo._mode;
  const axn = /^[xyz][+-]?$/.test(key) ? key[0] : null;
  const sg = key[1] === '-' ? -1 : 1;
  const A = axn ? V().copy(F.ax[axn]).multiplyScalar(sg) : null;

  const st = gizmo.objects.map((o) => {
    o.updateWorldMatrix(true, false);
    const p = V();
    if (o.getPivotWorldPosition) o.getPivotWorldPosition(p);
    else p.setFromMatrixPosition(o.matrixWorld);
    const q = new Quaternion();
    o.matrixWorld.decompose(_tmpPos, q, _tmpScale);
    let invWorld = null;
    if (m === 'pivot' && hasInvertibleMatrix3(o.matrixWorld)) {
      invWorld = new Matrix4().copyInverse(o.matrixWorld);
    }
    return { o, p, q, l: gizmo._local(o), invWorld };
  });

  if (m === 'scale' && st.length > 0 && st.every((s) => s.o && s.o.isCamera)) {
    return null;
  }

  let ikMatch = null;
  let ikBodyCtx = null;
  let ikAnchoredLegs = null;
  let ikAnchoredChains = null;
  let ikSpineInitQuats = null;
  let ikChestCouple = null;

  if (st.length === 1 && st[0].o && st[0].o.isBone && (m === 'translate' || m === 'rotate')) {
    const ctx = findIkBodyControlContext(st[0].o, gizmo.selectionRoot || gizmo._sceneRoot());
    if (m === 'translate' && ctx) {
      if (ctx.type === 'chain') {
        ikMatch = ctx;
      } else {
        ikBodyCtx = ctx;
        if (ctx.legChains?.length) {
          ikAnchoredLegs = captureChainTargets(ctx.legChains);
        }
        if (ctx.type === 'spine' && ctx.spineChain?.length) {
          ikSpineInitQuats = ctx.spineChain.map((b) => b.quaternion.clone());
        } else if (ctx.type === 'socket') {
          ikSpineInitQuats = (ctx.spineChain || []).map((b) => b.quaternion.clone());
          const extra = ctx.bone?.userData?.ikId?.startsWith('hip') ? ctx.legChains : [];
          const uniqChains = [];
          for (const ch of [ctx.chain, ...(extra || [])]) {
            if (ch && !uniqChains.includes(ch)) uniqChains.push(ch);
          }
          ikAnchoredChains = captureChainTargets(uniqChains);
        }
      }
    } else if (m === 'rotate' && ctx) {
      if (ctx.type === 'pelvis' && ctx.legChains?.length) {
        ikBodyCtx = ctx;
        ikAnchoredLegs = captureChainTargets(ctx.legChains);
      } else if (
        ctx.type === 'spine' &&
        st[0].o.userData?.ikId === 'chest' &&
        st[0].o.parent?.isBone &&
        st[0].o.parent.userData?.ikId === 'spine'
      ) {
        const sp = st[0].o.parent;
        sp.updateWorldMatrix(true, false);
        const spPos = V().setFromMatrixPosition(sp.matrixWorld);
        const spQ = new Quaternion();
        sp.matrixWorld.decompose(_tmpPos, spQ, _tmpScale);
        ikChestCouple = {
          spine: sp,
          spineState: { o: sp, p: spPos, q: spQ, l: gizmo._local(sp), invWorld: null },
          chestState: st[0],
        };
      }
    }
  }

  let dragStates = st;
  if (ikMatch || ikBodyCtx || ikChestCouple) {
    const extraBones = ikMatch
      ? [ikMatch.chain.upper, ikMatch.chain.mid, ikMatch.chain.end]
      : ikBodyCtx
      ? ikBodyCtx.bones
      : [ikChestCouple.spine, ikChestCouple.chestState.o];
    const seen = new Set();
    dragStates = [];
    for (const b of extraBones) {
      if (!b || seen.has(b)) continue;
      seen.add(b);
      b.updateWorldMatrix(true, false);
      const p = V().setFromMatrixPosition(b.matrixWorld);
      const q = new Quaternion();
      b.matrixWorld.decompose(_tmpPos, q, _tmpScale);
      dragStates.push({ o: b, p, q, l: gizmo._local(b), invWorld: null });
    }
  }

  const d = {
    key,
    axis: axn,
    sg,
    type: m,
    P0: F.P.clone(),
    L: F.L,
    st: dragStates,
    ikMatch,
    ikBodyCtx,
    ikAnchoredLegs,
    ikAnchoredChains,
    ikSpineInitQuats,
    ikChestCouple,
    ikPoleBefore:
      ikMatch?.chain?.poleLocal
        ? {
            x: ikMatch.chain.poleLocal.x,
            y: ikMatch.chain.poleLocal.y,
            z: ikMatch.chain.poleLocal.z,
          }
        : null,
    x0: x,
    y0: y,
    clientX0: e.clientX,
    clientY0: e.clientY,
    shift: !!e.shiftKey,
    id: e.pointerId,
    moved: false,
    text: '',
    before: dragStates.map((q) => q.l),
    ctrl: gizmo.controls ? gizmo.controls.enabled : true,
    raw: 0,
    acc: 0,
  };

  if (key === 'boneTail') {
    const bone = st[0]?.o;
    if (!bone || !bone.isBone) return null;
    const headW = st[0].p.clone();
    const tail0 = bone.getWorldTail(new Vector3());
    const dir0 = new Vector3().subVectors(tail0, headW);
    const len = dir0.length();
    if (len < 1e-6) return null;
    dir0.multiplyScalar(1 / len);
    d.type = 'boneTail';
    d.headW = headW;
    d.tail0 = tail0;
    d.dir0 = dir0;
    d.boneLen = len;
    d.n = F.back;
    d.h0 = planeHit(tail0, d.n, ray);
    if (!d.h0) return null;
    return d;
  }

  if (m === 'rotate') {
    const ringR = (key === 'view' ? gizmo.look?.viewR : gizmo.look?.ringR) ?? 0.85;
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

export function updateDrag(gizmo, d, ray, x, y) {
  const st = d.st;
  let text = '';
  let snapped = false;

  if (d.type === 'translate' || d.type === 'pivot') {
    const sn = gizmo._snap('translation');
    const del = _tmpVec.set(0, 0, 0);
    snapped = !!sn;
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

    if (d.type === 'translate') {
      if (d.ikMatch) {
        _tmpTarget.copy(d.P0).add(del);
        if (d.ikMatch.role === 'effector') {
          solveTwoBoneChain(d.ikMatch.chain, _tmpTarget, d.ikMatch.root, {
            keepEndWorldRot: true,
            refreshSkin: true,
          });
        } else if (d.ikMatch.role === 'pole') {
          updateChainPoleFromMidWorld(d.ikMatch.chain, _tmpTarget, d.ikMatch.root, {
            keepEndWorldRot: true,
            refreshSkin: true,
          });
        }
      } else if (d.ikBodyCtx) {
        _tmpTarget.copy(d.P0).add(del);
        if (d.ikBodyCtx.type === 'pelvis') {
          solvePelvisMove(d.ikBodyCtx, _tmpTarget, d.ikAnchoredLegs || [], { refreshSkin: true });
        } else if (d.ikBodyCtx.type === 'spine') {
          solveSpineBendTarget(d.ikBodyCtx, _tmpTarget, {
            initialQuats: d.ikSpineInitQuats,
            anchoredLegs: d.ikAnchoredLegs || [],
            refreshSkin: true,
          });
        } else if (d.ikBodyCtx.type === 'socket') {
          solveSocketDrag(d.ikBodyCtx, _tmpTarget, {
            initialBones: d.ikBodyCtx.spineChain,
            initialQuats: d.ikSpineInitQuats,
            anchoredChains: d.ikAnchoredChains || [],
            refreshSkin: true,
          });
        }
      } else {
        for (let i = 0; i < st.length; i++) {
          const s = st[i];
          setWorldTransform(s.o, _tmpTarget.copy(s.p).add(del), null);
        }
      }
    } else {
      for (let i = 0; i < st.length; i++) {
        const s = st[i];
        // Partir siempre del estado inicial del arrastre evita deriva numérica acumulada
        s.o.position.copy(s.l.p);
        if (s.o.pivot && s.l.pv) s.o.pivot.copy(s.l.pv);
        _tmpTarget.copy(s.p).add(del);
        if (s.invWorld && s.o.setPivot) {
          _tmpLocal.copy(_tmpTarget).applyMatrix4(s.invWorld);
          s.o.setPivot(_tmpLocal.x, _tmpLocal.y, _tmpLocal.z, true);
        } else if (s.o.setPivotWorld) {
          s.o.setPivotWorld(_tmpTarget, true);
        }
      }
    }
  } else if (d.type === 'boneTail') {
    const h = planeHit(d.tail0, d.n, ray);
    if (!h) return false;
    const dir = _tmpVec.subVectors(h, d.headW);
    const len = dir.length();
    if (len < 1e-5) return false;
    dir.multiplyScalar(1 / len);
    const dq = quatFromUnitVectors(d.dir0, dir, _tmpQuat2);
    const s = st[0];
    const worldQuat = _tmpQuat.copy(s.q).premultiply(dq);
    setWorldTransform(s.o, null, worldQuat);
    s.o.updateMatrixWorld(true, true);
    const deg = (2 * Math.acos(Math.min(1, Math.abs(dq.w))) * 180) / Math.PI;
    text = `${deg.toFixed(1)}°`;
  } else if (d.type === 'rotate') {
    const sn = gizmo._snap('rotation');
    const step = stepRotateDrag(d, ray, sn);
    if (!step) return false;
    const a = step.angle;
    snapped = step.snapped;
    const dq = _tmpQuat2.setFromAxisAngle(d.A, a);
    if (d.ikChestCouple) {
      const spS = d.ikChestCouple.spineState;
      const chS = d.ikChestCouple.chestState;
      const dqSpine = new Quaternion().setFromAxisAngle(d.A, a * 0.36);
      const spWorldQuat = _tmpQuat.copy(spS.q).premultiply(dqSpine);
      setWorldTransform(spS.o, spS.p, spWorldQuat);
      spS.o.updateMatrixWorld(true, true);
      const chWorldQuat = _tmpQuat.copy(chS.q).premultiply(dq);
      setWorldTransform(chS.o, null, chWorldQuat);
      chS.o.updateMatrixWorld(true, true);
    } else if (d.ikBodyCtx && d.ikBodyCtx.type === 'pelvis') {
      const ps = st[0];
      const worldPos = _tmpTarget.copy(ps.p).sub(d.P0).applyQuaternion(dq).add(d.P0);
      const worldQuat = _tmpQuat.copy(ps.q).premultiply(dq);
      setWorldTransform(ps.o, worldPos, worldQuat);
      ps.o.updateMatrixWorld(true, true);
      const anchored = d.ikAnchoredLegs || [];
      for (let i = 0; i < anchored.length; i++) {
        const entry = anchored[i];
        if (!entry || !entry.chain) continue;
        solveTwoBoneChain(entry.chain, entry.pos, d.ikBodyCtx.root, {
          keepEndWorldRot: false,
          refreshSkin: false,
          softIk: true,
        });
        if (entry.quat) setWorldTransform(entry.chain.end, null, entry.quat);
      }
      if (d.ikBodyCtx.root) d.ikBodyCtx.root.updateMatrixWorld(true, true);
    } else {
      for (let i = 0; i < st.length; i++) {
        const s = st[i];
        const worldPos = _tmpTarget.copy(s.p).sub(d.P0).applyQuaternion(dq).add(d.P0);
        const worldQuat = _tmpQuat.copy(s.q).premultiply(dq);
        setWorldTransform(s.o, worldPos, worldQuat);
      }
    }
    text = `${((a * 180) / Math.PI).toFixed(1)}°`;
  } else {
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
    const sn = gizmo._snap('scale');
    snapped = !!sn;
    if (sn) f = Math.round(f / sn) * sn;
    if (d.A) {
      if (Math.abs(f) < 1e-4) f = f < 0 ? -1e-4 : 1e-4;
    } else {
      f = Math.max(0.001, f);
    }
    const axes = d.axis ? [d.axis] : d.axes || ['x', 'y', 'z'];
    for (let i = 0; i < st.length; i++) {
      const s = st[i];
      if (s.o && s.o.isCamera) continue;
      const sc = s.o.scale.copy(s.l.s);
      for (let ai = 0; ai < axes.length; ai++) {
        const k = axes[ai];
        const raw = sc[k] * f;
        const sign = raw < 0 || (raw === 0 && sc[k] < 0) ? -1 : 1;
        sc[k] = Math.abs(raw) < 1e-4 ? sign * 1e-4 : raw;
      }
    }
    text = `×${f2(f)}`;
  }

  d.text = text + (snapped ? '  · snap' : '');
  gizmo.info = { mode: d.type, key: d.key, text: d.text };
  return true;
}
