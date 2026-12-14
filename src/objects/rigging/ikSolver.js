import { Vec3 } from '../../math/Vec3.js';
import { Quat } from '../../math/Quat.js';
import { Mat4 } from '../../math/Mat4.js';

export const IK_COLOR_HEX = Object.freeze({
  blue: '#38bdf8',
  orange: '#f97316',
  red: '#ef4444',
});

/**
 * Plantilla anatómica estándar para el modo IK 2D:
 * - Azul (`blue`): Espalda / Cabeza / Pelvis (nunca usan espejo)
 * - Naranja (`orange`): Pegues y extremos (Hombro, Muñeca, Cadera, Pie)
 * - Rojo (`red`): Articulaciones medias (Codo, Rodilla)
 */
export const IK_TEMPLATE_JOINTS = Object.freeze([
  { id: 'pelvis', name: 'Pelvis', label: 'Pelvis', color: 'blue', role: 'spine', mirrorable: false, nx: 0, ny: 0.46 },
  { id: 'spine', name: 'Espalda', label: 'Espalda', color: 'blue', role: 'spine', mirrorable: false, nx: 0, ny: 0.58 },
  { id: 'chest', name: 'Pecho', label: 'Pecho', color: 'blue', role: 'spine', mirrorable: false, nx: 0, ny: 0.71 },
  { id: 'head', name: 'Cabeza', label: 'Cabeza', color: 'blue', role: 'head', mirrorable: false, nx: 0, ny: 0.87 },

  { id: 'shoulder_L', name: 'Hombro_L', label: 'Hombro', side: 'L', mirrorId: 'shoulder_R', color: 'orange', role: 'upper', chainId: 'arm_L', mirrorable: true, nx: -0.20, ny: 0.72 },
  { id: 'shoulder_R', name: 'Hombro_R', label: 'Hombro', side: 'R', mirrorId: 'shoulder_L', color: 'orange', role: 'upper', chainId: 'arm_R', mirrorable: true, nx: 0.20, ny: 0.72 },
  { id: 'elbow_L', name: 'Codo_L', label: 'Codo', side: 'L', mirrorId: 'elbow_R', color: 'red', role: 'pole', chainId: 'arm_L', mirrorable: true, nx: -0.32, ny: 0.58 },
  { id: 'elbow_R', name: 'Codo_R', label: 'Codo', side: 'R', mirrorId: 'elbow_L', color: 'red', role: 'pole', chainId: 'arm_R', mirrorable: true, nx: 0.32, ny: 0.58 },
  { id: 'wrist_L', name: 'Muñeca_L', label: 'Muñeca', side: 'L', mirrorId: 'wrist_R', color: 'orange', role: 'effector', chainId: 'arm_L', mirrorable: true, nx: -0.42, ny: 0.45 },
  { id: 'wrist_R', name: 'Muñeca_R', label: 'Muñeca', side: 'R', mirrorId: 'wrist_L', color: 'orange', role: 'effector', chainId: 'arm_R', mirrorable: true, nx: 0.42, ny: 0.45 },

  { id: 'hip_L', name: 'Cadera_L', label: 'Cadera', side: 'L', mirrorId: 'hip_R', color: 'orange', role: 'upper', chainId: 'leg_L', mirrorable: true, nx: -0.13, ny: 0.45 },
  { id: 'hip_R', name: 'Cadera_R', label: 'Cadera', side: 'R', mirrorId: 'hip_L', color: 'orange', role: 'upper', chainId: 'leg_R', mirrorable: true, nx: 0.13, ny: 0.45 },
  { id: 'knee_L', name: 'Rodilla_L', label: 'Rodilla', side: 'L', mirrorId: 'knee_R', color: 'red', role: 'pole', chainId: 'leg_L', mirrorable: true, nx: -0.15, ny: 0.25 },
  { id: 'knee_R', name: 'Rodilla_R', label: 'Rodilla', side: 'R', mirrorId: 'knee_L', color: 'red', role: 'pole', chainId: 'leg_R', mirrorable: true, nx: 0.15, ny: 0.25 },
  { id: 'foot_L', name: 'Pie_L', label: 'Pie', side: 'L', mirrorId: 'foot_R', color: 'orange', role: 'effector', chainId: 'leg_L', mirrorable: true, nx: -0.16, ny: 0.06 },
  { id: 'foot_R', name: 'Pie_R', label: 'Pie', side: 'R', mirrorId: 'foot_L', color: 'orange', role: 'effector', chainId: 'leg_R', mirrorable: true, nx: 0.16, ny: 0.06 },
]);

export const IK_TEMPLATE_LINKS = Object.freeze([
  ['pelvis', 'spine'],
  ['spine', 'chest'],
  ['chest', 'head'],
  ['chest', 'shoulder_L'],
  ['shoulder_L', 'elbow_L'],
  ['elbow_L', 'wrist_L'],
  ['chest', 'shoulder_R'],
  ['shoulder_R', 'elbow_R'],
  ['elbow_R', 'wrist_R'],
  ['pelvis', 'hip_L'],
  ['hip_L', 'knee_L'],
  ['knee_L', 'foot_L'],
  ['pelvis', 'hip_R'],
  ['hip_R', 'knee_R'],
  ['knee_R', 'foot_R'],
]);

export const IK_CHAIN_DEFS = Object.freeze([
  { id: 'arm_L', upperId: 'shoulder_L', midId: 'elbow_L', endId: 'wrist_L', defaultPoleZ: -1 },
  { id: 'arm_R', upperId: 'shoulder_R', midId: 'elbow_R', endId: 'wrist_R', defaultPoleZ: -1 },
  { id: 'leg_L', upperId: 'hip_L', midId: 'knee_L', endId: 'foot_L', defaultPoleZ: 1 },
  { id: 'leg_R', upperId: 'hip_R', midId: 'knee_R', endId: 'foot_R', defaultPoleZ: 1 },
]);

const _p0 = new Vec3();
const _p1 = new Vec3();
const _p2 = new Vec3();
const _vA = new Vec3();
const _vB = new Vec3();
const _vC = new Vec3();
const _limbDir = new Vec3();
const _bendDir = new Vec3();
const _hinge = new Vec3();
const _yAxis = new Vec3();
const _dir1 = new Vec3();
const _dir2 = new Vec3();
const _midTarget = new Vec3();
const _endTarget = new Vec3();
const _poleWorld = new Vec3();
const _rootPos = new Vec3();
const _rootQuat = new Quat();
const _rootScale = new Vec3();
const _parPos = new Vec3();
const _parQuat = new Quat();
const _parScale = new Vec3();
const _qBoneW = new Quat();
const _qEndW = new Quat();
const _qRef = new Quat();
const _qTargetW = new Quat();
const _qInv = new Quat();
const _mat = new Mat4();

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

function quatFromBasis(colX, colY, colZ, out = new Quat()) {
  const e = _mat.elements;
  e[0] = colX.x; e[4] = colY.x; e[8] = colZ.x; e[12] = 0;
  e[1] = colX.y; e[5] = colY.y; e[9] = colZ.y; e[13] = 0;
  e[2] = colX.z; e[6] = colY.z; e[10] = colZ.z; e[14] = 0;
  e[3] = 0; e[7] = 0; e[11] = 0; e[15] = 1;
  return out.setFromRotationMatrix(_mat).normalize();
}

function fallbackPerpendicular(dir, out = new Vec3()) {
  if (Math.abs(dir.z) < 0.9) out.set(0, 0, 1);
  else out.set(1, 0, 0);
  out.crossVectors(dir, out);
  if (out.lengthSq() < 1e-8) out.set(0, 1, 0).cross(dir);
  return out.normalize();
}

function getWorldPositionOfBone(bone, out = new Vec3()) {
  bone.updateWorldMatrix(true, false);
  return out.setFromMatrixPosition(bone.matrixWorld);
}

function getWorldQuatOfBone(bone, out = new Quat()) {
  bone.updateWorldMatrix(true, false);
  bone.matrixWorld.decompose(_parPos, out, _parScale);
  return out.normalize();
}

function getRootWorldQuat(rootNode, out = new Quat()) {
  if (!rootNode) return out.identity();
  rootNode.updateWorldMatrix(true, false);
  rootNode.matrixWorld.decompose(_rootPos, out, _rootScale);
  return out.normalize();
}

function getChainWorldScale(upper, rootNode = null) {
  const ref = upper?.parent || rootNode || upper;
  if (!ref) return 1;
  ref.updateWorldMatrix(true, false);
  const s = typeof ref.matrixWorld?.getMaxScale === 'function' ? ref.matrixWorld.getMaxScale() : 1;
  return Number.isFinite(s) && s > 1e-6 ? s : 1;
}

export function isIkBone(bone) {
  return Boolean(bone && bone.isBone && bone.userData && bone.userData.rigType === 'ik');
}

export function getIkBoneColor(bone) {
  if (!isIkBone(bone)) return null;
  const key = bone.userData.ikColor;
  if (key && IK_COLOR_HEX[key]) return IK_COLOR_HEX[key];
  const role = bone.userData.ikRole;
  if (role === 'pole') return IK_COLOR_HEX.red;
  if (role === 'upper' || role === 'effector') return IK_COLOR_HEX.orange;
  return IK_COLOR_HEX.blue;
}

export function hasAnyIkRig(root) {
  if (!root) return false;
  if (root.userData && root.userData.ikRig && Array.isArray(root.userData.ikRig.chains) && root.userData.ikRig.chains.length > 0) {
    return true;
  }
  let found = false;
  if (typeof root.traverse === 'function') {
    root.traverse((n) => {
      if (!found && isIkBone(n)) found = true;
    });
  }
  return found;
}

export function collectIkRootNodes(nodeOrScene) {
  const roots = [];
  const seen = new Set();
  const pushIfValid = (n) => {
    if (!n || seen.has(n)) return;
    if (n.userData && n.userData.ikRig && Array.isArray(n.userData.ikRig.chains)) {
      seen.add(n);
      roots.push(n);
    }
  };
  let cur = nodeOrScene;
  while (cur) {
    pushIfValid(cur);
    cur = cur.parent;
  }
  if (nodeOrScene && typeof nodeOrScene.traverse === 'function') {
    nodeOrScene.traverse((n) => pushIfValid(n));
  }
  return roots;
}

/**
 * Busca la cadena IK y el rol correspondiente para un hueso dado dentro del modelo o escena.
 */
export function findIkConfigForBone(bone, sceneOrRoot = null) {
  if (!isIkBone(bone)) return null;
  const role = bone.userData.ikRole || '';
  const chainId = bone.userData.ikChainId || '';

  const candidates = [];
  let p = bone;
  while (p) {
    if (p.userData && p.userData.ikRig && Array.isArray(p.userData.ikRig.chains)) {
      candidates.push(p);
    }
    p = p.parent;
  }
  if (sceneOrRoot) {
    for (const r of collectIkRootNodes(sceneOrRoot)) {
      if (!candidates.includes(r)) candidates.push(r);
    }
  }

  for (const root of candidates) {
    const chains = root.userData.ikRig.chains;
    for (let i = 0; i < chains.length; i++) {
      const chain = chains[i];
      if (!chain) continue;
      if (chain.end === bone) return { root, chain, role: 'effector' };
      if (chain.mid === bone) return { root, chain, role: 'pole' };
      if (chain.upper === bone) return { root, chain, role: 'upper' };
    }
  }

  // Respaldo estructural si la cadena no se encontró en el root inmediato
  if (chainId && (role === 'effector' || role === 'pole' || role === 'upper')) {
    let end = null;
    let mid = null;
    let upper = null;
    if (role === 'effector' && bone.parent?.isBone && bone.parent.parent?.isBone) {
      end = bone;
      mid = bone.parent;
      upper = bone.parent.parent;
    } else if (role === 'pole' && bone.parent?.isBone) {
      mid = bone;
      upper = bone.parent;
      end = bone.children.find((c) => isIkBone(c) && c.userData.ikChainId === chainId) || null;
    } else if (role === 'upper') {
      upper = bone;
      mid = bone.children.find((c) => isIkBone(c) && c.userData.ikChainId === chainId) || null;
      end = mid ? (mid.children.find((c) => isIkBone(c) && c.userData.ikChainId === chainId) || null) : null;
    }
    if (upper && mid && end) {
      let root = upper;
      while (root.parent && root.parent.isBone) root = root.parent;
      if (root.parent && !root.parent.isScene) root = root.parent;
      const chain = createTwoBoneChainData(chainId, upper, mid, end, root, {
        defaultPoleZ: chainId.startsWith('leg') ? 1 : -1,
      });
      if (root.userData) {
        if (!root.userData.ikRig) root.userData.ikRig = { version: 1, chains: [] };
        if (!Array.isArray(root.userData.ikRig.chains)) root.userData.ikRig.chains = [];
        root.userData.ikRig.chains.push(chain);
      }
      return { root, chain, role };
    }
  }

  return null;
}

/**
 * Precalcula las longitudes y offsets de orientación en reposo para resolver una cadena de 2 huesos
 * de manera analítica y sin deriva de giro (twist drift).
 */
export function createTwoBoneChainData(id, upper, mid, end, rootNode = null, opts = {}) {
  upper.updateWorldMatrix(true, true);
  mid.updateWorldMatrix(true, false);
  end.updateWorldMatrix(true, false);

  const p0 = getWorldPositionOfBone(upper, _p0).clone();
  const p1 = getWorldPositionOfBone(mid, _p1).clone();
  const p2 = getWorldPositionOfBone(end, _p2).clone();

  const len1 = Math.max(1e-4, p0.distanceTo(p1));
  const len2 = Math.max(1e-4, p1.distanceTo(p2));

  _limbDir.subVectors(p2, p0);
  if (_limbDir.lengthSq() < 1e-8) _limbDir.set(0, -1, 0);
  else _limbDir.normalize();

  _dir1.subVectors(p1, p0);
  if (_dir1.lengthSq() < 1e-8) _dir1.copy(_limbDir);
  else _dir1.normalize();

  _poleWorld.copy(_dir1).addScaledVector(_limbDir, -_dir1.dot(_limbDir));
  if (_poleWorld.lengthSq() < 0.0064) {
    if (opts.defaultPoleDir) {
      _vB.copy(opts.defaultPoleDir);
    } else {
      const defZ = opts.defaultPoleZ ?? (String(id).startsWith('leg') ? 1 : -1);
      getRootWorldQuat(rootNode, _rootQuat);
      _vB.set(0, 0, defZ).applyQuaternion(_rootQuat);
    }
    _poleWorld.copy(_vB).addScaledVector(_limbDir, -_vB.dot(_limbDir));
    if (_poleWorld.lengthSq() < 1e-6) {
      fallbackPerpendicular(_limbDir, _poleWorld);
    }
  }
  _poleWorld.normalize();

  getRootWorldQuat(rootNode, _rootQuat);
  const poleLocal = _poleWorld.clone().applyQuaternion(_qInv.copy(_rootQuat).invert()).normalize();

  _hinge.crossVectors(_dir1, _poleWorld);
  if (_hinge.lengthSq() < 1e-8) fallbackPerpendicular(_dir1, _hinge);
  else _hinge.normalize();
  _yAxis.crossVectors(_hinge, _dir1).normalize();
  quatFromBasis(_dir1, _yAxis, _hinge, _qRef);

  const upperW = getWorldQuatOfBone(upper, _qBoneW);
  const upperBasisToBone = _qRef.clone().invert().multiply(upperW).normalize();

  _dir2.subVectors(p2, p1);
  if (_dir2.lengthSq() < 1e-8) _dir2.copy(_dir1);
  else _dir2.normalize();

  _hinge.crossVectors(_dir2, _poleWorld);
  if (_hinge.lengthSq() < 1e-8) {
    // Usar la misma bisagra si la extremidad está recta
    _hinge.crossVectors(_dir1, _poleWorld);
    if (_hinge.lengthSq() < 1e-8) fallbackPerpendicular(_dir2, _hinge);
    else _hinge.normalize();
  } else {
    _hinge.normalize();
  }
  _yAxis.crossVectors(_hinge, _dir2).normalize();
  quatFromBasis(_dir2, _yAxis, _hinge, _qRef);

  const midW = getWorldQuatOfBone(mid, _qBoneW);
  const midBasisToBone = _qRef.clone().invert().multiply(midW).normalize();

  const bindScale = getChainWorldScale(upper, rootNode);

  return {
    id,
    upper,
    mid,
    end,
    len1,
    len2,
    bindScale,
    poleLocal: { x: poleLocal.x, y: poleLocal.y, z: poleLocal.z },
    upperBasisToBone: [upperBasisToBone.x, upperBasisToBone.y, upperBasisToBone.z, upperBasisToBone.w],
    midBasisToBone: [midBasisToBone.x, midBasisToBone.y, midBasisToBone.z, midBasisToBone.w],
  };
}

/**
 * Resuelve analíticamente la cadena de 2 huesos (upper -> mid -> end) para alcanzar `targetWorldPos`.
 */
export function solveTwoBoneChain(chain, targetWorldPos, rootNode = null, opts = {}) {
  if (!chain || !chain.upper || !chain.mid || !chain.end || !targetWorldPos) return false;
  const { upper, mid, end } = chain;
  const keepEndWorldRot = opts.keepEndWorldRot !== false;

  if (keepEndWorldRot) {
    getWorldQuatOfBone(end, _qEndW);
  }

  if (upper.parent) upper.parent.updateWorldMatrix(true, false);
  getWorldPositionOfBone(upper, _p0);
  getWorldPositionOfBone(mid, _p1);
  getWorldPositionOfBone(end, _p2);

  const baseLen1 = Math.max(1e-4, chain.len1 || _p0.distanceTo(_p1));
  const baseLen2 = Math.max(1e-4, chain.len2 || _p1.distanceTo(_p2));
  const scaleRatio = Number.isFinite(chain.bindScale) && chain.bindScale > 1e-6
    ? getChainWorldScale(upper, rootNode) / chain.bindScale
    : 1;
  const len1 = Math.max(1e-4, baseLen1 * scaleRatio);
  const len2 = Math.max(1e-4, baseLen2 * scaleRatio);

  getRootWorldQuat(rootNode, _rootQuat);
  const pl = chain.poleLocal || { x: 0, y: 0, z: 1 };
  _poleWorld.set(pl.x, pl.y, pl.z).applyQuaternion(_rootQuat);
  if (_poleWorld.lengthSq() < 1e-8) _poleWorld.set(0, 0, 1);
  else _poleWorld.normalize();

  _vA.subVectors(targetWorldPos, _p0);
  const rawDist = _vA.length();
  if (rawDist > 1e-6) {
    _limbDir.copy(_vA).multiplyScalar(1 / rawDist);
  } else {
    _limbDir.subVectors(_p2, _p0);
    if (_limbDir.lengthSq() < 1e-6) _limbDir.set(0, -1, 0);
    else _limbDir.normalize();
  }

  const minReach = Math.max(1e-4, Math.abs(len1 - len2) + 1e-4);
  const totalLen = len1 + len2;
  const maxReach = Math.max(minReach + 1e-4, totalLen * 0.9995);
  let dist = clamp(rawDist, minReach, maxReach);
  if (opts.softIk !== false && maxReach > minReach + 1e-4) {
    const softStart = Math.max(minReach, totalLen * 0.975);
    const softZone = maxReach - softStart;
    if (softZone > 1e-6 && rawDist > softStart) {
      const over = rawDist - softStart;
      dist = clamp(softStart + softZone * (1 - Math.exp(-over / softZone)), minReach, maxReach);
    }
  }

  _bendDir.copy(_poleWorld).addScaledVector(_limbDir, -_poleWorld.dot(_limbDir));
  if (_bendDir.lengthSq() < 1e-6) {
    _vB.subVectors(_p1, _p0);
    _vB.addScaledVector(_limbDir, -_vB.dot(_limbDir));
    if (_vB.lengthSq() > 1e-6) _bendDir.copy(_vB).normalize();
    else fallbackPerpendicular(_limbDir, _bendDir);
  } else {
    _bendDir.normalize();
  }

  const cosA = clamp((len1 * len1 + dist * dist - len2 * len2) / (2 * len1 * dist), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  _midTarget
    .copy(_p0)
    .addScaledVector(_limbDir, len1 * cosA)
    .addScaledVector(_bendDir, len1 * sinA);
  _endTarget.copy(_p0).addScaledVector(_limbDir, dist);

  // 1) Orientar hueso superior (upper)
  _dir1.subVectors(_midTarget, _p0);
  if (_dir1.lengthSq() < 1e-8) _dir1.copy(_limbDir);
  else _dir1.normalize();

  _hinge.crossVectors(_dir1, _bendDir);
  if (_hinge.lengthSq() < 1e-8) fallbackPerpendicular(_dir1, _hinge);
  else _hinge.normalize();
  _yAxis.crossVectors(_hinge, _dir1).normalize();
  quatFromBasis(_dir1, _yAxis, _hinge, _qRef);

  const uOff = chain.upperBasisToBone || [0, 0, 0, 1];
  _qTargetW.copy(_qRef).multiply(_qBoneW.set(uOff[0], uOff[1], uOff[2], uOff[3])).normalize();

  if (upper.parent) {
    upper.parent.updateWorldMatrix(true, false);
    upper.parent.matrixWorld.decompose(_parPos, _parQuat, _parScale);
    _parQuat.normalize();
    upper.quaternion.copy(_qInv.copy(_parQuat).invert().multiply(_qTargetW)).normalize();
  } else {
    upper.quaternion.copy(_qTargetW);
  }
  upper.updateMatrixWorld(true, false);

  // 2) Orientar hueso medio (mid) hacia el efector
  getWorldPositionOfBone(mid, _p1);
  _dir2.subVectors(_endTarget, _p1);
  if (_dir2.lengthSq() < 1e-8) _dir2.subVectors(_endTarget, _midTarget);
  if (_dir2.lengthSq() < 1e-8) _dir2.copy(_dir1);
  else _dir2.normalize();

  _vC.crossVectors(_dir2, _bendDir);
  if (_vC.lengthSq() > 1e-8) {
    _hinge.copy(_vC).normalize();
  }
  _yAxis.crossVectors(_hinge, _dir2).normalize();
  quatFromBasis(_dir2, _yAxis, _hinge, _qRef);

  const mOff = chain.midBasisToBone || [0, 0, 0, 1];
  _qTargetW.copy(_qRef).multiply(_qBoneW.set(mOff[0], mOff[1], mOff[2], mOff[3])).normalize();

  upper.matrixWorld.decompose(_parPos, _parQuat, _parScale);
  _parQuat.normalize();
  mid.quaternion.copy(_qInv.copy(_parQuat).invert().multiply(_qTargetW)).normalize();
  mid.updateMatrixWorld(true, false);

  // 3) Preservar orientación mundial de muñeca/pie
  if (keepEndWorldRot) {
    mid.matrixWorld.decompose(_parPos, _parQuat, _parScale);
    _parQuat.normalize();
    end.quaternion.copy(_qInv.copy(_parQuat).invert().multiply(_qEndW)).normalize();
  }
  end.updateMatrixWorld(true, true);

  if (opts.refreshSkin !== false && rootNode) {
    refreshSkeletonsForRoot(rootNode);
  }
  return true;
}

/**
 * Actualiza el vector polo (dirección de doblez de codo/rodilla) a partir de una posición deseada
 * del punto rojo manteniendo el efector (muñeca/pie) en su posición mundial actual.
 */
export function updateChainPoleFromMidWorld(chain, desiredMidWorld, rootNode = null, opts = {}) {
  if (!chain || !chain.upper || !chain.mid || !chain.end || !desiredMidWorld) return false;
  getWorldPositionOfBone(chain.upper, _p0);
  const currentEndWorld = getWorldPositionOfBone(chain.end, _p2).clone();

  _limbDir.subVectors(currentEndWorld, _p0);
  if (_limbDir.lengthSq() < 1e-8) return false;
  _limbDir.normalize();

  _vA.subVectors(desiredMidWorld, _p0);
  _poleWorld.copy(_vA).addScaledVector(_limbDir, -_vA.dot(_limbDir));
  if (_poleWorld.lengthSq() < 1e-6) return false;
  _poleWorld.normalize();

  getRootWorldQuat(rootNode, _rootQuat);
  const poleLocal = _poleWorld.clone().applyQuaternion(_qInv.copy(_rootQuat).invert()).normalize();
  chain.poleLocal = { x: poleLocal.x, y: poleLocal.y, z: poleLocal.z };

  return solveTwoBoneChain(chain, currentEndWorld, rootNode, opts);
}

/**
 * Calcula la posición mundial visual del objetivo de polo (estilo Blender) flotando por fuera del codo o rodilla.
 */
export function getChainPoleWorldPosition(chain, rootNode = null, out = new Vec3(), customOffset = null) {
  if (!chain || !chain.upper || !chain.mid || !chain.end) return out.set(0, 0, 0);
  getWorldPositionOfBone(chain.upper, _p0);
  getWorldPositionOfBone(chain.mid, _p1);
  getWorldPositionOfBone(chain.end, _p2);

  _limbDir.subVectors(_p2, _p0);
  const span = _limbDir.length();
  if (span > 1e-6) _limbDir.multiplyScalar(1 / span);
  else _limbDir.set(0, -1, 0);

  getRootWorldQuat(rootNode, _rootQuat);
  const pl = chain.poleLocal || { x: 0, y: 0, z: String(chain.id || '').startsWith('leg') ? 1 : -1 };
  _poleWorld.set(pl.x, pl.y, pl.z).applyQuaternion(_rootQuat);
  if (_poleWorld.lengthSq() < 1e-8) _poleWorld.set(0, 0, String(chain.id || '').startsWith('leg') ? 1 : -1);
  else _poleWorld.normalize();

  _bendDir.copy(_poleWorld).addScaledVector(_limbDir, -_poleWorld.dot(_limbDir));
  if (_bendDir.lengthSq() < 1e-6) {
    _vA.subVectors(_p1, _p0);
    _vA.addScaledVector(_limbDir, -_vA.dot(_limbDir));
    if (_vA.lengthSq() > 1e-6) _bendDir.copy(_vA).normalize();
    else fallbackPerpendicular(_limbDir, _bendDir);
  } else {
    _bendDir.normalize();
  }

  const scaleRatio = Number.isFinite(chain.bindScale) && chain.bindScale > 1e-6
    ? getChainWorldScale(chain.upper, rootNode) / chain.bindScale
    : 1;
  const totalLen = Math.max(1e-3, ((chain.len1 || _p0.distanceTo(_p1)) + (chain.len2 || _p1.distanceTo(_p2))) * scaleRatio);
  const offset = Number.isFinite(customOffset) && customOffset > 0
    ? customOffset
    : Math.max(0.14 * scaleRatio, totalLen * 0.34);

  // Punto sobre la línea upper->end proyectado perpendicularmente desde mid + offset en dirección del polo
  _vA.subVectors(_p1, _p0);
  const along = _vA.dot(_limbDir);
  const baseProj = _vB.copy(_p0).addScaledVector(_limbDir, along);
  const midOut = Math.max(0, _vA.subVectors(_p1, baseProj).dot(_bendDir));
  return out.copy(baseProj).addScaledVector(_bendDir, Math.max(offset, midOut + totalLen * 0.16));
}

function collectOrderedSpineChainToBone(bone, rootNode = null) {
  const chain = [];
  let cur = bone;
  while (cur && cur.isBone) {
    const role = cur.userData?.ikRole;
    if (isIkBone(cur) && (role === 'spine' || role === 'head')) {
      chain.unshift(cur);
    }
    if (rootNode && cur.parent === rootNode) break;
    cur = cur.parent;
  }
  return chain;
}

function findRootNodeForIkBone(bone, sceneOrRoot = null) {
  let p = bone;
  while (p) {
    if (p.userData && p.userData.ikRig && Array.isArray(p.userData.ikRig.chains)) {
      return p;
    }
    p = p.parent;
  }
  if (sceneOrRoot) {
    for (const r of collectIkRootNodes(sceneOrRoot)) {
      if (r) return r;
    }
  }
  let top = bone;
  while (top?.parent && top.parent.isBone) top = top.parent;
  if (top?.parent && !top.parent.isScene) return top.parent;
  return top || null;
}

/**
 * Devuelve el contexto completo de control IK de cuerpo entero para cualquier hueso IK seleccionado:
 * - `'chain'` (`effector` / `pole`): cadena de brazo o pierna + cadenas de piernas si aplica
 * - `'pelvis'`: raíz pélvica + cadenas de piernas para mantener los pies plantados al agacharse
 * - `'spine'`: cadena de columna (Pelvis -> Espalda -> Pecho -> Cabeza) para doblar sin estirar la malla
 * - `'socket'`: hombro o cadera para inclinar suavemente sin desencajar el miembro de su articulación
 */
export function findIkBodyControlContext(bone, sceneOrRoot = null) {
  if (!isIkBone(bone)) return null;
  const direct = findIkConfigForBone(bone, sceneOrRoot);
  const root = direct?.root || findRootNodeForIkBone(bone, sceneOrRoot);
  const chains = Array.isArray(root?.userData?.ikRig?.chains) ? root.userData.ikRig.chains : [];
  const legChains = chains.filter((c) => c && String(c.id || '').startsWith('leg'));
  const armChains = chains.filter((c) => c && String(c.id || '').startsWith('arm'));
  const ikId = bone.userData?.ikId || '';
  const role = direct?.role || bone.userData?.ikRole || '';

  if (direct && (role === 'effector' || role === 'pole')) {
    const bones = [];
    for (const b of [direct.chain.upper, direct.chain.mid, direct.chain.end]) {
      if (b && !bones.includes(b)) bones.push(b);
    }
    return {
      type: 'chain',
      role,
      root,
      bone,
      chain: direct.chain,
      legChains,
      armChains,
      bones,
    };
  }

  const isPelvis = ikId === 'pelvis' || (role === 'spine' && !(bone.parent && isIkBone(bone.parent)));
  if (isPelvis) {
    const bones = [bone];
    for (const lc of legChains) {
      for (const b of [lc.upper, lc.mid, lc.end]) {
        if (b && !bones.includes(b)) bones.push(b);
      }
    }
    return {
      type: 'pelvis',
      role: 'pelvis',
      root,
      bone,
      legChains,
      armChains,
      bones,
    };
  }

  if (role === 'upper' && direct?.chain) {
    const spineChain = collectOrderedSpineChainToBone(bone.parent, root);
    const bones = [];
    for (const b of spineChain) {
      if (b && !bones.includes(b)) bones.push(b);
    }
    for (const b of [direct.chain.upper, direct.chain.mid, direct.chain.end]) {
      if (b && !bones.includes(b)) bones.push(b);
    }
    for (const ac of [...legChains, ...armChains]) {
      for (const b of [ac.upper, ac.mid, ac.end]) {
        if (b && !bones.includes(b)) bones.push(b);
      }
    }
    return {
      type: 'socket',
      role: 'upper',
      root,
      bone,
      chain: direct.chain,
      spineChain,
      legChains,
      armChains,
      bones,
    };
  }

  if (role === 'spine' || role === 'head') {
    const spineChain = collectOrderedSpineChainToBone(bone, root);
    if (!spineChain.includes(bone)) spineChain.push(bone);
    const bones = [];
    for (const b of spineChain) {
      if (b && !bones.includes(b)) bones.push(b);
    }
    if (spineChain[0] && spineChain[0].userData?.ikId === 'pelvis') {
      for (const lc of legChains) {
        for (const b of [lc.upper, lc.mid, lc.end]) {
          if (b && !bones.includes(b)) bones.push(b);
        }
      }
    }
    return {
      type: 'spine',
      role,
      root,
      bone,
      spineChain,
      legChains,
      armChains,
      bones,
    };
  }

  return null;
}

/**
 * Captura posición y rotación mundial actuales de los efectores de una lista de cadenas IK.
 */
export function captureChainTargets(chains = []) {
  const out = [];
  for (let i = 0; i < chains.length; i++) {
    const c = chains[i];
    if (!c || !c.end) continue;
    out.push({
      chain: c,
      pos: getWorldPositionOfBone(c.end, new Vec3()).clone(),
      quat: getWorldQuatOfBone(c.end, new Quat()).clone(),
    });
  }
  return out;
}

function restoreEndWorldQuat(endBone, targetQuat) {
  if (!endBone || !targetQuat) return;
  if (endBone.parent) {
    endBone.parent.updateWorldMatrix(true, false);
    endBone.parent.matrixWorld.decompose(_parPos, _parQuat, _parScale);
    _parQuat.normalize();
    endBone.quaternion.copy(_qInv.copy(_parQuat).invert().multiply(targetQuat)).normalize();
  } else {
    endBone.quaternion.copy(targetQuat);
  }
  endBone.updateMatrixWorld(true, true);
}

/**
 * Mueve la Pelvis al destino manteniendo ambos pies plantados en sus objetivos capturados
 * mediante IK de piernas (sin estirar la malla al agacharse o balancear la cadera).
 */
export function solvePelvisMove(ctx, targetWorldPos, anchoredLegs = [], opts = {}) {
  if (!ctx || !ctx.bone || !targetWorldPos) return false;
  const pelvis = ctx.bone;
  const pa = pelvis.parent;
  if (pa) {
    pa.updateWorldMatrix(true, false);
    _mat.copyInverse(pa.matrixWorld);
    _vA.copy(targetWorldPos).applyMatrix4(_mat);
    pelvis.position.copy(_vA);
  } else {
    pelvis.position.copy(targetWorldPos);
  }
  pelvis.updateMatrixWorld(true, true);

  for (let i = 0; i < anchoredLegs.length; i++) {
    const entry = anchoredLegs[i];
    if (!entry || !entry.chain) continue;
    solveTwoBoneChain(entry.chain, entry.pos, ctx.root, {
      keepEndWorldRot: false,
      refreshSkin: false,
      softIk: opts.softIk !== false,
    });
    if (entry.quat) restoreEndWorldQuat(entry.chain.end, entry.quat);
  }

  if (opts.refreshSkin !== false && ctx.root) {
    refreshSkeletonsForRoot(ctx.root);
  }
  return true;
}

const _spDeltaQ = new Quat();
const _spPivotW = new Vec3();
const _spCurW = new Vec3();
const _spToEnd = new Vec3();
const _spToTarget = new Vec3();
const _spAxis = new Vec3();
const _spBoneW = new Quat();
const _spNewW = new Quat();

function applyWorldDeltaRotationToBone(bone, deltaWorldQuat) {
  if (!bone || !deltaWorldQuat) return;
  getWorldQuatOfBone(bone, _spBoneW);
  _spNewW.copy(deltaWorldQuat).multiply(_spBoneW).normalize();
  if (bone.parent) {
    bone.parent.updateWorldMatrix(true, false);
    bone.parent.matrixWorld.decompose(_parPos, _parQuat, _parScale);
    _parQuat.normalize();
    bone.quaternion.copy(_qInv.copy(_parQuat).invert().multiply(_spNewW)).normalize();
  } else {
    bone.quaternion.copy(_spNewW);
  }
  bone.updateMatrixWorld(true, true);
}

/**
 * Dobla suavemente la columna (Pelvis -> Espalda -> Pecho -> Cabeza) hacia `targetWorldPos`
 * distribuyendo la curvatura sin traducir huesos ni estirar la malla.
 */
export function solveSpineBendTarget(ctx, targetWorldPos, opts = {}) {
  if (!ctx || !ctx.bone || !targetWorldPos) return false;
  const chain = Array.isArray(ctx.spineChain) ? ctx.spineChain : [];
  if (!chain.length) return false;

  const endBone = ctx.bone;
  const endIdx = chain.indexOf(endBone);
  const activeCount = endIdx >= 0 ? endIdx : chain.length - 1;
  if (activeCount <= 0) return false;

  const maxStepRad = Number.isFinite(opts.maxStepRad) ? opts.maxStepRad : 0.42;
  const iterations = opts.iterations ?? 4;

  // Restaurar estado inicial del arrastre si se proveyó para evitar deriva acumulativa
  if (Array.isArray(opts.initialQuats)) {
    for (let i = 0; i < chain.length; i++) {
      if (opts.initialQuats[i]) {
        chain[i].quaternion.copy(opts.initialQuats[i]);
      }
    }
    chain[0].updateMatrixWorld(true, true);
  }

  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < activeCount; i++) {
      const joint = chain[i];
      const isRootPelvis = i === 0 && joint.userData?.ikId === 'pelvis';
      // Peso anatómico: la pelvis participa suavemente (~22%) cuando hay vértebras encima, lumbar/pecho llevan el arco principal
      const weight = isRootPelvis && activeCount > 1
        ? 0.22
        : 0.48 + 0.14 * (i / Math.max(1, activeCount - 1));

      getWorldPositionOfBone(joint, _spPivotW);
      getWorldPositionOfBone(endBone, _spCurW);
      _spToEnd.subVectors(_spCurW, _spPivotW);
      _spToTarget.subVectors(targetWorldPos, _spPivotW);

      const lenA = _spToEnd.length();
      const lenB = _spToTarget.length();
      if (lenA < 1e-4 || lenB < 1e-4) continue;
      _spToEnd.multiplyScalar(1 / lenA);
      _spToTarget.multiplyScalar(1 / lenB);

      const dot = clamp(_spToEnd.dot(_spToTarget), -1, 1);
      let angle = Math.acos(dot);
      if (angle < 1e-4) continue;
      angle = Math.min(angle * weight, maxStepRad);

      _spAxis.crossVectors(_spToEnd, _spToTarget);
      if (_spAxis.lengthSq() < 1e-8) continue;
      _spAxis.normalize();

      _spDeltaQ.setFromAxisAngle(_spAxis, angle);
      applyWorldDeltaRotationToBone(joint, _spDeltaQ);
    }
  }

  if (Array.isArray(opts.anchoredLegs) && opts.anchoredLegs.length) {
    for (let i = 0; i < opts.anchoredLegs.length; i++) {
      const entry = opts.anchoredLegs[i];
      if (!entry || !entry.chain) continue;
      solveTwoBoneChain(entry.chain, entry.pos, ctx.root, {
        keepEndWorldRot: false,
        refreshSkin: false,
        softIk: true,
      });
      if (entry.quat) restoreEndWorldQuat(entry.chain.end, entry.quat);
    }
  }

  if (opts.refreshSkin !== false && ctx.root) {
    refreshSkeletonsForRoot(ctx.root);
  }
  return true;
}

/**
 * Al arrastrar Hombro o Cadera en modo Mover, inclina suavemente el torso/pelvis sin arrancar el hueso
 * de su articulación y mantiene las extremidades resueltas en IK.
 */
export function solveSocketDrag(ctx, targetWorldPos, opts = {}) {
  if (!ctx || !ctx.bone || !targetWorldPos) return false;
  const bone = ctx.bone;
  const spineChain = Array.isArray(ctx.spineChain) ? ctx.spineChain : [];

  if (Array.isArray(opts.initialBones) && Array.isArray(opts.initialQuats)) {
    for (let i = 0; i < opts.initialBones.length; i++) {
      if (opts.initialBones[i] && opts.initialQuats[i]) {
        opts.initialBones[i].quaternion.copy(opts.initialQuats[i]);
      }
    }
    if (opts.initialBones[0]) opts.initialBones[0].updateMatrixWorld(true, true);
  }

  const pivotBone = spineChain[spineChain.length - 1] || bone.parent;
  if (pivotBone && pivotBone.isBone) {
    for (let it = 0; it < 3; it++) {
      const joints = spineChain.length ? spineChain : [pivotBone];
      for (let i = 0; i < joints.length; i++) {
        const j = joints[i];
        const isRootPelvis = i === 0 && j.userData?.ikId === 'pelvis' && joints.length > 1;
        const w = isRootPelvis ? 0.25 : 0.42;
        getWorldPositionOfBone(j, _spPivotW);
        getWorldPositionOfBone(bone, _spCurW);
        _spToEnd.subVectors(_spCurW, _spPivotW);
        _spToTarget.subVectors(targetWorldPos, _spPivotW);
        const lenA = _spToEnd.length();
        const lenB = _spToTarget.length();
        if (lenA < 1e-4 || lenB < 1e-4) continue;
        _spToEnd.multiplyScalar(1 / lenA);
        _spToTarget.multiplyScalar(1 / lenB);
        const dot = clamp(_spToEnd.dot(_spToTarget), -1, 1);
        let angle = Math.acos(dot);
        if (angle < 1e-4) continue;
        angle = Math.min(angle * w, 0.22);
        _spAxis.crossVectors(_spToEnd, _spToTarget);
        if (_spAxis.lengthSq() < 1e-8) continue;
        _spAxis.normalize();
        _spDeltaQ.setFromAxisAngle(_spAxis, angle);
        applyWorldDeltaRotationToBone(j, _spDeltaQ);
      }
    }
  }

  if (Array.isArray(opts.anchoredChains)) {
    for (let i = 0; i < opts.anchoredChains.length; i++) {
      const entry = opts.anchoredChains[i];
      if (!entry || !entry.chain) continue;
      solveTwoBoneChain(entry.chain, entry.pos, ctx.root, {
        keepEndWorldRot: false,
        refreshSkin: false,
        softIk: true,
      });
      if (entry.quat) restoreEndWorldQuat(entry.chain.end, entry.quat);
    }
  }

  if (opts.refreshSkin !== false && ctx.root) {
    refreshSkeletonsForRoot(ctx.root);
  }
  return true;
}

const _twDelta = new Quat();
const _twBindInv = new Quat();
const _twTwist = new Quat();
const _twId = new Quat();
const _twAxis = new Vec3();
const _laBonePos = new Vec3();
const _laTargetPos = new Vec3();
const _laDirW = new Vec3();
const _laFwdW = new Vec3();
const _laParQuat = new Quat();
const _laDeltaW = new Quat();
const _laBindQuat = new Quat();

function swingTwistQuaternion(q, axis, out = new Quat()) {
  const vx = q.x;
  const vy = q.y;
  const vz = q.z;
  const d = vx * axis.x + vy * axis.y + vz * axis.z;
  out.set(axis.x * d, axis.y * d, axis.z * d, q.w);
  const lenSq = out.x * out.x + out.y * out.y + out.z * out.z + out.w * out.w;
  if (lenSq < 1e-10) {
    return out.identity();
  }
  const invLen = 1 / Math.sqrt(lenSq);
  out.x *= invLen;
  out.y *= invLen;
  out.z *= invLen;
  out.w *= invLen;
  if (out.w < 0) {
    out.x = -out.x;
    out.y = -out.y;
    out.z = -out.z;
    out.w = -out.w;
  }
  return out;
}

/**
 * Actualiza restricciones secundarias de rigging:
 * - Twist bones (comparten fracción de torsión axial de su hueso fuente)
 * - LookAt constraints (cabeza/cuello mirando hacia un objetivo cuando existe)
 */
export function updateSecondaryIkConstraints(rootNode) {
  const rig = rootNode?.userData?.ikRig;
  if (!rig) return false;
  const twists = Array.isArray(rig.twistConstraints) ? rig.twistConstraints : [];
  const lookAts = Array.isArray(rig.lookAtConstraints) ? rig.lookAtConstraints : [];
  if (!twists.length && !lookAts.length) return false;

  let changed = false;

  for (let i = 0; i < lookAts.length; i++) {
    const lc = lookAts[i];
    if (!lc || !lc.bone || !lc.targetBone || lc.bone === lc.targetBone) continue;
    const weight = Number.isFinite(lc.weight) ? clamp(lc.weight, 0, 1) : 1;
    if (weight <= 1e-4) continue;

    if (lc.bone.parent) lc.bone.parent.updateWorldMatrix(true, false);
    const bq = lc.bindLocalQuat || [0, 0, 0, 1];
    lc.bone.quaternion.set(bq[0] ?? 0, bq[1] ?? 0, bq[2] ?? 0, bq[3] ?? 1).normalize();
    lc.bone.updateMatrixWorld(true, false);

    getWorldPositionOfBone(lc.bone, _laBonePos);
    getWorldPositionOfBone(lc.targetBone, _laTargetPos);
    _laDirW.subVectors(_laTargetPos, _laBonePos);
    if (_laDirW.lengthSq() < 1e-6) continue;
    _laDirW.normalize();

    const fwd = lc.forwardLocal || [0, 0, 1];
    _laFwdW.set(fwd[0] ?? 0, fwd[1] ?? 0, fwd[2] ?? 1);
    if (_laFwdW.lengthSq() < 1e-6) _laFwdW.set(0, 0, 1);
    _laFwdW.normalize();
    getWorldQuatOfBone(lc.bone, _qBoneW);
    _laFwdW.applyQuaternion(_qBoneW).normalize();

    const dot = clamp(_laFwdW.dot(_laDirW), -1, 1);
    let angle = Math.acos(dot);
    if (angle < 1e-4) continue;
    const maxAngle = Number.isFinite(lc.maxAngleRad) ? lc.maxAngleRad : Math.PI * 0.45;
    if (angle > maxAngle) angle = maxAngle;

    _vA.crossVectors(_laFwdW, _laDirW);
    if (_vA.lengthSq() < 1e-8) continue;
    _vA.normalize();
    _laDeltaW.setFromAxisAngle(_vA, angle * weight);
    _qTargetW.copy(_laDeltaW).multiply(_qBoneW).normalize();

    if (lc.bone.parent) {
      getWorldQuatOfBone(lc.bone.parent, _laParQuat);
      lc.bone.quaternion.copy(_qInv.copy(_laParQuat).invert().multiply(_qTargetW)).normalize();
    } else {
      lc.bone.quaternion.copy(_qTargetW);
    }
    lc.bone.updateMatrixWorld(true, false);
    changed = true;
  }

  for (let i = 0; i < twists.length; i++) {
    const tc = twists[i];
    if (!tc || !tc.twistBone || !tc.sourceBone) continue;
    const axisArr = tc.axisLocal || [0, 1, 0];
    _twAxis.set(axisArr[0] ?? 0, axisArr[1] ?? 1, axisArr[2] ?? 0);
    if (_twAxis.lengthSq() < 1e-8) _twAxis.set(0, 1, 0);
    else _twAxis.normalize();

    const sb = tc.bindSourceQuat || [0, 0, 0, 1];
    _twBindInv.set(sb[0] ?? 0, sb[1] ?? 0, sb[2] ?? 0, sb[3] ?? 1).normalize().invert();
    _twDelta.copy(_twBindInv).multiply(tc.sourceBone.quaternion).normalize();
    swingTwistQuaternion(_twDelta, _twAxis, _twTwist);

    const factor = Number.isFinite(tc.factor) ? tc.factor : 0.5;
    const isChild = tc.twistBone.parent === tc.sourceBone;
    const effWeight = isChild ? factor - 1 : factor;

    const tb = tc.bindTwistQuat || [0, 0, 0, 1];
    _laBindQuat.set(tb[0] ?? 0, tb[1] ?? 0, tb[2] ?? 0, tb[3] ?? 1).normalize();

    _twId.identity();
    if (effWeight >= 0) {
      _twId.slerp(_twTwist, clamp(effWeight, 0, 1));
    } else {
      _twTwist.invert();
      _twId.slerp(_twTwist, clamp(-effWeight, 0, 1));
    }

    tc.twistBone.quaternion.copy(_laBindQuat).multiply(_twId).normalize();
    tc.twistBone.updateMatrixWorld(true, false);
    changed = true;
  }

  return changed;
}

export function refreshSkeletonsForRoot(rootNode) {
  if (!rootNode || typeof rootNode.traverse !== 'function') return;
  if (!rootNode._applyingSecondaryIk) {
    rootNode._applyingSecondaryIk = true;
    try {
      updateSecondaryIkConstraints(rootNode);
    } finally {
      rootNode._applyingSecondaryIk = false;
    }
  }
  rootNode.updateMatrixWorld(true, true);
  rootNode.traverse((n) => {
    if (n.isSkinnedMesh && n.skeleton) {
      n.skeleton.update();
      if (typeof n.refreshSkinning === 'function') n.refreshSkinning();
    }
  });
}

export function cloneIkRigData(ikRig, boneMap) {
  if (!ikRig || typeof ikRig !== 'object') return null;
  const chains = Array.isArray(ikRig.chains)
    ? ikRig.chains.map((ch) => {
        if (!ch) return null;
        const upper = boneMap?.get(ch.upper) || ch.upper;
        const mid = boneMap?.get(ch.mid) || ch.mid;
        const end = boneMap?.get(ch.end) || ch.end;
        if (!upper || !mid || !end) return null;
        return {
          id: ch.id,
          upper,
          mid,
          end,
          len1: ch.len1,
          len2: ch.len2,
          ...(Number.isFinite(ch.bindScale) && ch.bindScale > 0 ? { bindScale: ch.bindScale } : {}),
          poleLocal: ch.poleLocal ? { x: ch.poleLocal.x, y: ch.poleLocal.y, z: ch.poleLocal.z } : { x: 0, y: 0, z: 1 },
          upperBasisToBone: Array.isArray(ch.upperBasisToBone) ? ch.upperBasisToBone.slice() : [0, 0, 0, 1],
          midBasisToBone: Array.isArray(ch.midBasisToBone) ? ch.midBasisToBone.slice() : [0, 0, 0, 1],
        };
      }).filter(Boolean)
    : [];

  const markers = Array.isArray(ikRig.markers)
    ? ikRig.markers.map((m) => ({
        id: m.id,
        localPos: Array.isArray(m.localPos) ? m.localPos.slice() : [0, 0, 0],
      }))
    : [];

  const twistConstraints = Array.isArray(ikRig.twistConstraints)
    ? ikRig.twistConstraints.map((tc) => {
        if (!tc) return null;
        const twistBone = boneMap?.get(tc.twistBone) || tc.twistBone;
        const sourceBone = boneMap?.get(tc.sourceBone) || tc.sourceBone;
        if (!twistBone || !sourceBone) return null;
        return {
          twistBone,
          sourceBone,
          factor: tc.factor ?? 0.5,
          axisLocal: Array.isArray(tc.axisLocal) ? tc.axisLocal.slice() : [0, 1, 0],
          bindSourceQuat: Array.isArray(tc.bindSourceQuat) ? tc.bindSourceQuat.slice() : [0, 0, 0, 1],
          bindTwistQuat: Array.isArray(tc.bindTwistQuat) ? tc.bindTwistQuat.slice() : [0, 0, 0, 1],
        };
      }).filter(Boolean)
    : [];

  const lookAtConstraints = Array.isArray(ikRig.lookAtConstraints)
    ? ikRig.lookAtConstraints.map((lc) => {
        if (!lc) return null;
        const bone = boneMap?.get(lc.bone) || lc.bone;
        const targetBone = boneMap?.get(lc.targetBone) || lc.targetBone;
        if (!bone || !targetBone) return null;
        return {
          bone,
          targetBone,
          weight: lc.weight ?? 1,
          maxAngleRad: lc.maxAngleRad ?? Math.PI * 0.45,
          forwardLocal: Array.isArray(lc.forwardLocal) ? lc.forwardLocal.slice() : [0, 0, 1],
          bindLocalQuat: Array.isArray(lc.bindLocalQuat) ? lc.bindLocalQuat.slice() : [0, 0, 0, 1],
        };
      }).filter(Boolean)
    : [];

  return {
    version: ikRig.version || 1,
    mirror: ikRig.mirror !== false,
    chains,
    markers,
    ...(twistConstraints.length ? { twistConstraints } : {}),
    ...(lookAtConstraints.length ? { lookAtConstraints } : {}),
  };
}

export function serializeIkRigData(ikRig, getUid) {
  if (!ikRig || typeof ikRig !== 'object') return null;
  const chains = Array.isArray(ikRig.chains)
    ? ikRig.chains.map((ch) => {
        if (!ch) return null;
        const upperUid = ch.upper ? getUid(ch.upper) : null;
        const midUid = ch.mid ? getUid(ch.mid) : null;
        const endUid = ch.end ? getUid(ch.end) : null;
        if (!upperUid || !midUid || !endUid) return null;
        return {
          id: ch.id,
          upperUid,
          midUid,
          endUid,
          len1: ch.len1,
          len2: ch.len2,
          ...(Number.isFinite(ch.bindScale) && ch.bindScale > 0 ? { bindScale: ch.bindScale } : {}),
          poleLocal: ch.poleLocal ? [ch.poleLocal.x, ch.poleLocal.y, ch.poleLocal.z] : [0, 0, 1],
          upperBasisToBone: Array.isArray(ch.upperBasisToBone) ? ch.upperBasisToBone.slice() : [0, 0, 0, 1],
          midBasisToBone: Array.isArray(ch.midBasisToBone) ? ch.midBasisToBone.slice() : [0, 0, 0, 1],
        };
      }).filter(Boolean)
    : [];

  const markers = Array.isArray(ikRig.markers)
    ? ikRig.markers.map((m) => ({
        id: m.id,
        localPos: Array.isArray(m.localPos) ? m.localPos.slice() : [0, 0, 0],
      }))
    : [];

  const twistConstraints = Array.isArray(ikRig.twistConstraints)
    ? ikRig.twistConstraints.map((tc) => {
        const twistUid = tc?.twistBone ? getUid(tc.twistBone) : null;
        const sourceUid = tc?.sourceBone ? getUid(tc.sourceBone) : null;
        if (!twistUid || !sourceUid) return null;
        return {
          twistUid,
          sourceUid,
          factor: tc.factor ?? 0.5,
          axisLocal: Array.isArray(tc.axisLocal) ? tc.axisLocal.slice() : [0, 1, 0],
          bindSourceQuat: Array.isArray(tc.bindSourceQuat) ? tc.bindSourceQuat.slice() : [0, 0, 0, 1],
          bindTwistQuat: Array.isArray(tc.bindTwistQuat) ? tc.bindTwistQuat.slice() : [0, 0, 0, 1],
        };
      }).filter(Boolean)
    : [];

  const lookAtConstraints = Array.isArray(ikRig.lookAtConstraints)
    ? ikRig.lookAtConstraints.map((lc) => {
        const boneUid = lc?.bone ? getUid(lc.bone) : null;
        const targetUid = lc?.targetBone ? getUid(lc.targetBone) : null;
        if (!boneUid || !targetUid) return null;
        return {
          boneUid,
          targetUid,
          weight: lc.weight ?? 1,
          maxAngleRad: lc.maxAngleRad ?? Math.PI * 0.45,
          forwardLocal: Array.isArray(lc.forwardLocal) ? lc.forwardLocal.slice() : [0, 0, 1],
          bindLocalQuat: Array.isArray(lc.bindLocalQuat) ? lc.bindLocalQuat.slice() : [0, 0, 0, 1],
        };
      }).filter(Boolean)
    : [];

  return {
    version: ikRig.version || 1,
    mirror: ikRig.mirror !== false,
    chains,
    markers,
    ...(twistConstraints.length ? { twistConstraints } : {}),
    ...(lookAtConstraints.length ? { lookAtConstraints } : {}),
  };
}

export function deserializeIkRigData(raw, byUid) {
  if (!raw || typeof raw !== 'object') return null;
  const chains = Array.isArray(raw.chains)
    ? raw.chains.map((ch) => {
        if (!ch) return null;
        const upper = byUid.get(ch.upperUid);
        const mid = byUid.get(ch.midUid);
        const end = byUid.get(ch.endUid);
        if (!upper || !mid || !end) return null;
        const pl = Array.isArray(ch.poleLocal)
          ? { x: ch.poleLocal[0] ?? 0, y: ch.poleLocal[1] ?? 0, z: ch.poleLocal[2] ?? 1 }
          : (ch.poleLocal || { x: 0, y: 0, z: 1 });
        return {
          id: ch.id,
          upper,
          mid,
          end,
          len1: ch.len1,
          len2: ch.len2,
          ...(Number.isFinite(ch.bindScale) && ch.bindScale > 0 ? { bindScale: ch.bindScale } : {}),
          poleLocal: pl,
          upperBasisToBone: Array.isArray(ch.upperBasisToBone) ? ch.upperBasisToBone.slice() : [0, 0, 0, 1],
          midBasisToBone: Array.isArray(ch.midBasisToBone) ? ch.midBasisToBone.slice() : [0, 0, 0, 1],
        };
      }).filter(Boolean)
    : [];

  const markers = Array.isArray(raw.markers)
    ? raw.markers.map((m) => ({
        id: m.id,
        localPos: Array.isArray(m.localPos) ? m.localPos.slice() : [0, 0, 0],
      }))
    : [];

  const twistConstraints = Array.isArray(raw.twistConstraints)
    ? raw.twistConstraints.map((tc) => {
        const twistBone = byUid.get(tc?.twistUid);
        const sourceBone = byUid.get(tc?.sourceUid);
        if (!twistBone || !sourceBone) return null;
        return {
          twistBone,
          sourceBone,
          factor: tc.factor ?? 0.5,
          axisLocal: Array.isArray(tc.axisLocal) ? tc.axisLocal.slice() : [0, 1, 0],
          bindSourceQuat: Array.isArray(tc.bindSourceQuat) ? tc.bindSourceQuat.slice() : [0, 0, 0, 1],
          bindTwistQuat: Array.isArray(tc.bindTwistQuat) ? tc.bindTwistQuat.slice() : [0, 0, 0, 1],
        };
      }).filter(Boolean)
    : [];

  const lookAtConstraints = Array.isArray(raw.lookAtConstraints)
    ? raw.lookAtConstraints.map((lc) => {
        const bone = byUid.get(lc?.boneUid);
        const targetBone = byUid.get(lc?.targetUid);
        if (!bone || !targetBone) return null;
        return {
          bone,
          targetBone,
          weight: lc.weight ?? 1,
          maxAngleRad: lc.maxAngleRad ?? Math.PI * 0.45,
          forwardLocal: Array.isArray(lc.forwardLocal) ? lc.forwardLocal.slice() : [0, 0, 1],
          bindLocalQuat: Array.isArray(lc.bindLocalQuat) ? lc.bindLocalQuat.slice() : [0, 0, 0, 1],
        };
      }).filter(Boolean)
    : [];

  return {
    version: raw.version || 1,
    mirror: raw.mirror !== false,
    chains,
    markers,
    ...(twistConstraints.length ? { twistConstraints } : {}),
    ...(lookAtConstraints.length ? { lookAtConstraints } : {}),
  };
}
