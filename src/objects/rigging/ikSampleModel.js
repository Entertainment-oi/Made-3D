import { Geometry } from '../../geometry/Geometry.js';
import { StandardMaterial } from '../../materials/BuiltinMaterials.js';
import { Vec3 } from '../../math/Vec3.js';
import { Bone } from '../Bone.js';
import { Skeleton } from '../Skeleton.js';
import { SkinnedMesh } from '../SkinnedMesh.js';
import { IK_CHAIN_DEFS, IK_TEMPLATE_JOINTS, createTwoBoneChainData } from './ikSolver.js';

const JOINT_POSITIONS = Object.freeze({
  pelvis: [0, 0.96, 0],
  spine: [0, 1.15, 0],
  chest: [0, 1.38, 0],
  head: [0, 1.62, 0],

  shoulder_L: [-0.24, 1.44, 0],
  elbow_L: [-0.50, 1.24, -0.05],
  wrist_L: [-0.74, 1.04, 0.03],

  shoulder_R: [0.24, 1.44, 0],
  elbow_R: [0.50, 1.24, -0.05],
  wrist_R: [0.74, 1.04, 0.03],

  hip_L: [-0.14, 0.90, 0],
  knee_L: [-0.15, 0.50, 0.06],
  foot_L: [-0.15, 0.09, 0.0],

  hip_R: [0.14, 0.90, 0],
  knee_R: [0.15, 0.50, 0.06],
  foot_R: [0.15, 0.09, 0.0],
});

const JOINT_PARENT = Object.freeze({
  pelvis: null,
  spine: 'pelvis',
  chest: 'spine',
  head: 'chest',
  shoulder_L: 'chest',
  elbow_L: 'shoulder_L',
  wrist_L: 'elbow_L',
  shoulder_R: 'chest',
  elbow_R: 'shoulder_R',
  wrist_R: 'elbow_R',
  hip_L: 'pelvis',
  knee_L: 'hip_L',
  foot_L: 'knee_L',
  hip_R: 'pelvis',
  knee_R: 'hip_R',
  foot_R: 'knee_R',
});

function smoothstep01(t) {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

function makeMeshBuilder() {
  const pos = [];
  const nor = [];
  const uv = [];
  const si = [];
  const sw = [];
  const idx = [];

  const pushVert = (x, y, z, nx, ny, nz, u, v, b0, w0, b1, w1) => {
    const nl = Math.hypot(nx, ny, nz) || 1;
    const sum = (w0 || 0) + (w1 || 0);
    const nw0 = sum > 1e-6 ? w0 / sum : 1;
    const nw1 = sum > 1e-6 ? w1 / sum : 0;
    const vertIdx = pos.length / 3;
    pos.push(x, y, z);
    nor.push(nx / nl, ny / nl, nz / nl);
    uv.push(u, v);
    si.push(b0 | 0, b1 | 0, 0, 0);
    sw.push(nw0, nw1, 0, 0);
    return vertIdx;
  };

  const addGridTriangles = (grid, wrapU = true) => {
    const rows = grid.length;
    for (let iy = 0; iy < rows - 1; iy++) {
      const r0 = grid[iy];
      const r1 = grid[iy + 1];
      const cols = r0.length;
      const maxX = wrapU ? cols - 1 : cols - 1;
      for (let ix = 0; ix < maxX; ix++) {
        const a = r0[ix];
        const b = r0[ix + 1];
        const c = r1[ix + 1];
        const d = r1[ix];
        idx.push(a, d, c, a, c, b);
      }
    }
  };

  /**
   * Genera un tubo/cápsula suavizado entre `a` y `b` con anillos de articulación y tapas redondeadas.
   */
  const addLimbCapsule = (a, b, rA, rB, radialSegs, lenSegs, getWeight) => {
    const ax = a[0], ay = a[1], az = a[2];
    const dx = b[0] - ax;
    const dy = b[1] - ay;
    const dz = b[2] - az;
    const len = Math.hypot(dx, dy, dz) || 1;
    const tx = dx / len, ty = dy / len, tz = dz / len;

    // Base ortonormal perpendicular al eje del miembro
    let ux = 0, uy = 0, uz = 1;
    if (Math.abs(tz) > 0.9) {
      ux = 1; uy = 0; uz = 0;
    }
    let rx = uy * tz - uz * ty;
    let ry = uz * tx - ux * tz;
    let rz = ux * ty - uy * tx;
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl; ry /= rl; rz /= rl;
    const bx = ty * rz - tz * ry;
    const by = tz * rx - tx * rz;
    const bz = tx * ry - ty * rx;

    const grid = [];
    const capSteps = 4;

    // Tapa inicial hemisférica
    for (let ci = 0; ci < capSteps; ci++) {
      const ang = (ci / capSteps) * (Math.PI * 0.5);
      const rad = Math.sin(ang) * rA;
      const axial = -Math.cos(ang) * rA;
      const sinC = Math.sin(ang);
      const cosC = Math.cos(ang);
      const [b0, w0, b1, w1] = getWeight(0);
      const row = [];
      for (let ix = 0; ix <= radialSegs; ix++) {
        const u = ix / radialSegs;
        const theta = u * Math.PI * 2;
        const cT = Math.cos(theta);
        const sT = Math.sin(theta);
        const nxDir = rx * cT + bx * sT;
        const nyDir = ry * cT + by * sT;
        const nzDir = rz * cT + bz * sT;
        const px = ax + tx * axial + nxDir * rad;
        const py = ay + ty * axial + nyDir * rad;
        const pz = az + tz * axial + nzDir * rad;
        const nx = nxDir * sinC - tx * cosC;
        const ny = nyDir * sinC - ty * cosC;
        const nz = nzDir * sinC - tz * cosC;
        row.push(pushVert(px, py, pz, nx, ny, nz, u, 0, b0, w0, b1, w1));
      }
      grid.push(row);
    }

    // Segmentos del cuerpo
    for (let iy = 0; iy <= lenSegs; iy++) {
      const t = iy / lenSegs;
      const rad = rA + (rB - rA) * t;
      const cx = ax + dx * t;
      const cy = ay + dy * t;
      const cz = az + dz * t;
      const [b0, w0, b1, w1] = getWeight(t);
      const row = [];
      for (let ix = 0; ix <= radialSegs; ix++) {
        const u = ix / radialSegs;
        const theta = u * Math.PI * 2;
        const cT = Math.cos(theta);
        const sT = Math.sin(theta);
        const nxDir = rx * cT + bx * sT;
        const nyDir = ry * cT + by * sT;
        const nzDir = rz * cT + bz * sT;
        row.push(
          pushVert(
            cx + nxDir * rad,
            cy + nyDir * rad,
            cz + nzDir * rad,
            nxDir,
            nyDir,
            nzDir,
            u,
            t,
            b0,
            w0,
            b1,
            w1
          )
        );
      }
      grid.push(row);
    }

    // Tapa final hemisférica
    for (let ci = 1; ci <= capSteps; ci++) {
      const ang = (ci / capSteps) * (Math.PI * 0.5);
      const rad = Math.cos(ang) * rB;
      const axial = len + Math.sin(ang) * rB;
      const cosC = Math.cos(ang);
      const sinC = Math.sin(ang);
      const [b0, w0, b1, w1] = getWeight(1);
      const row = [];
      for (let ix = 0; ix <= radialSegs; ix++) {
        const u = ix / radialSegs;
        const theta = u * Math.PI * 2;
        const cT = Math.cos(theta);
        const sT = Math.sin(theta);
        const nxDir = rx * cT + bx * sT;
        const nyDir = ry * cT + by * sT;
        const nzDir = rz * cT + bz * sT;
        const px = ax + tx * axial + nxDir * rad;
        const py = ay + ty * axial + nyDir * rad;
        const pz = az + tz * axial + nzDir * rad;
        const nx = nxDir * cosC + tx * sinC;
        const ny = nyDir * cosC + ty * sinC;
        const nz = nzDir * cosC + tz * sinC;
        row.push(pushVert(px, py, pz, nx, ny, nz, u, 1, b0, w0, b1, w1));
      }
      grid.push(row);
    }

    addGridTriangles(grid);
  };

  /**
   * Genera un elipsoide suave (cabeza, manos, pies) orientado a lo largo de ejes dados.
   */
  const addEllipsoid = (cx, cy, cz, rx, ry, rz, wSeg, hSeg, getWeight, axX = null, axY = null, axZ = null) => {
    const ex = axX || [1, 0, 0];
    const ey = axY || [0, 1, 0];
    const ez = axZ || [0, 0, 1];
    const grid = [];
    for (let iy = 0; iy <= hSeg; iy++) {
      const v = iy / hSeg;
      const phi = v * Math.PI;
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      const row = [];
      for (let ix = 0; ix <= wSeg; ix++) {
        const u = ix / wSeg;
        const theta = u * Math.PI * 2;
        const lx = -Math.cos(theta) * sinP;
        const ly = cosP;
        const lz = Math.sin(theta) * sinP;
        const sx = lx * rx;
        const sy = ly * ry;
        const sz = lz * rz;
        const px = cx + ex[0] * sx + ey[0] * sy + ez[0] * sz;
        const py = cy + ex[1] * sx + ey[1] * sy + ez[1] * sz;
        const pz = cz + ex[2] * sx + ey[2] * sy + ez[2] * sz;
        const nLx = lx / rx;
        const nLy = ly / ry;
        const nLz = lz / rz;
        const nx = ex[0] * nLx + ey[0] * nLy + ez[0] * nLz;
        const ny = ex[1] * nLx + ey[1] * nLy + ez[1] * nLz;
        const nz = ex[2] * nLx + ey[2] * nLy + ez[2] * nLz;
        const [b0, w0, b1, w1] = getWeight(v, ly);
        row.push(pushVert(px, py, pz, nx, ny, nz, u, 1 - v, b0, w0, b1, w1));
      }
      grid.push(row);
    }
    for (let iy = 0; iy < hSeg; iy++) {
      for (let ix = 0; ix < wSeg; ix++) {
        const a = grid[iy][ix + 1];
        const b = grid[iy][ix];
        const c = grid[iy + 1][ix];
        const d = grid[iy + 1][ix + 1];
        if (iy !== 0) idx.push(a, b, d);
        if (iy !== hSeg - 1) idx.push(b, c, d);
      }
    }
  };

  /**
   * Genera el torso y cuello anatómicos por perfiles elípticos a lo largo del eje Y.
   */
  const addTorsoProfile = (rings, radialSegs, getWeight) => {
    const grid = [];
    for (let iy = 0; iy < rings.length; iy++) {
      const [y, rx, rz] = rings[iy];
      const v = iy / (rings.length - 1);
      const prev = rings[Math.max(0, iy - 1)];
      const next = rings[Math.min(rings.length - 1, iy + 1)];
      const dy = Math.max(1e-4, next[0] - prev[0]);
      const drx = next[1] - prev[1];
      const drz = next[2] - prev[2];
      const slopeAvg = (drx + drz) * 0.5 / dy;
      const [b0, w0, b1, w1] = getWeight(y);

      const row = [];
      for (let ix = 0; ix <= radialSegs; ix++) {
        const u = ix / radialSegs;
        const theta = u * Math.PI * 2;
        const cT = Math.cos(theta);
        const sT = Math.sin(theta);
        const px = cT * rx;
        const pz = sT * rz;
        let nx = rx > 1e-4 ? cT / rx : cT;
        let nz = rz > 1e-4 ? sT / rz : sT;
        let ny = -slopeAvg;
        if (iy === 0) {
          nx *= 0.25; nz *= 0.25; ny = -1;
        } else if (iy === rings.length - 1) {
          nx *= 0.25; nz *= 0.25; ny = 1;
        }
        row.push(pushVert(px, y, pz, nx, ny, nz, u, v, b0, w0, b1, w1));
      }
      grid.push(row);
    }
    for (let iy = 0; iy < grid.length - 1; iy++) {
      const r0 = grid[iy];
      const r1 = grid[iy + 1];
      for (let ix = 0; ix < radialSegs; ix++) {
        const a = r0[ix];
        const b = r0[ix + 1];
        const c = r1[ix + 1];
        const d = r1[ix];
        idx.push(a, b, c, a, c, d);
      }
    }
  };

  return {
    addLimbCapsule,
    addEllipsoid,
    addTorsoProfile,
    toGeometry() {
      const geo = new Geometry();
      geo.setAttribute('position', new Float32Array(pos), 3);
      geo.setAttribute('normal', new Float32Array(nor), 3);
      geo.setAttribute('uv', new Float32Array(uv), 2);
      geo.setAttribute('skinIndex', new Float32Array(si), 4);
      geo.setAttribute('skinWeight', new Float32Array(sw), 4);
      geo.setIndex(idx);
      geo.computeBoundingBox();
      return geo;
    },
  };
}

function buildBasisAlong(a, b) {
  const dir = new Vec3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  if (dir.lengthSq() < 1e-8) dir.set(0, -1, 0);
  else dir.normalize();
  const upRef = Math.abs(dir.y) < 0.9 ? new Vec3(0, 1, 0) : new Vec3(0, 0, 1);
  const right = new Vec3().crossVectors(upRef, dir).normalize();
  const up = new Vec3().crossVectors(dir, right).normalize();
  return {
    ex: [right.x, right.y, right.z],
    ey: [dir.x, dir.y, dir.z],
    ez: [up.x, up.y, up.z],
  };
}

/**
 * Construye un personaje humanoide de prueba con rig IK anatómico de 16 huesos (4 cadenas IK de 2 huesos
 * para brazos y piernas + pelvis, espalda, pecho y cabeza) listo para posar y animar.
 */
export function createSampleIkModel({ color = 0x38bdf8, shininess = 42, position = null } = {}) {
  const boneIndexById = new Map();
  const bones = [];
  const boneById = new Map();

  for (let i = 0; i < IK_TEMPLATE_JOINTS.length; i++) {
    const def = IK_TEMPLATE_JOINTS[i];
    const b = new Bone();
    b.name = def.name;
    b.length = 0;
    b.userData = {
      rigType: 'ik',
      ikId: def.id,
      ikRole: def.role,
      ikColor: def.color,
      ...(def.side ? { ikSide: def.side } : {}),
      ...(def.chainId ? { ikChainId: def.chainId } : {}),
    };
    boneIndexById.set(def.id, i);
    boneById.set(def.id, b);
    bones.push(b);
  }

  // Jerarquía de huesos y posiciones locales
  for (const def of IK_TEMPLATE_JOINTS) {
    const b = boneById.get(def.id);
    const wp = JOINT_POSITIONS[def.id];
    const pId = JOINT_PARENT[def.id];
    if (pId) {
      const parentBone = boneById.get(pId);
      const pWp = JOINT_POSITIONS[pId];
      b.position.set(wp[0] - pWp[0], wp[1] - pWp[1], wp[2] - pWp[2]);
      parentBone.add(b);
    } else {
      b.position.set(wp[0], wp[1], wp[2]);
    }
  }

  const idxOf = (id) => boneIndexById.get(id) ?? 0;
  const iPelvis = idxOf('pelvis');
  const iSpine = idxOf('spine');
  const iChest = idxOf('chest');
  const iHead = idxOf('head');

  const mb = makeMeshBuilder();

  // 1. Torso + pelvis + espalda + pecho + cuello (anillos bien repartidos para curvatura natural)
  const torsoRings = [
    [0.82, 0.001, 0.001],
    [0.84, 0.145, 0.105],
    [0.91, 0.182, 0.126],
    [0.99, 0.175, 0.122],
    [1.09, 0.155, 0.108],
    [1.20, 0.178, 0.118],
    [1.32, 0.214, 0.134],
    [1.42, 0.228, 0.136],
    [1.49, 0.212, 0.122],
    [1.54, 0.115, 0.095],
    [1.58, 0.068, 0.068],
    [1.65, 0.064, 0.064],
    [1.67, 0.001, 0.001],
  ];
  mb.addTorsoProfile(torsoRings, 20, (y) => {
    if (y <= 1.00) return [iPelvis, 1, iSpine, 0];
    if (y <= 1.20) {
      const t = smoothstep01((y - 1.00) / 0.20);
      return [iPelvis, 1 - t, iSpine, t];
    }
    if (y <= 1.42) {
      const t = smoothstep01((y - 1.20) / 0.22);
      return [iSpine, 1 - t, iChest, t];
    }
    if (y <= 1.54) return [iChest, 1, iHead, 0];
    const tHead = smoothstep01((y - 1.54) / 0.12);
    return [iChest, 1 - tHead, iHead, tHead];
  });

  // 2. Cabeza estilizada
  mb.addEllipsoid(0, 1.77, 0.012, 0.142, 0.172, 0.154, 20, 14, () => [iHead, 1, iChest, 0]);

  // 3. Brazos y manos (izquierdo y derecho)
  const addArm = (shoulderId, elbowId, wristId) => {
    const pS = JOINT_POSITIONS[shoulderId];
    const pE = JOINT_POSITIONS[elbowId];
    const pW = JOINT_POSITIONS[wristId];
    const iS = idxOf(shoulderId);
    const iE = idxOf(elbowId);
    const iW = idxOf(wristId);

    // Brazo superior: Hombro -> Codo (transición acotada en axila/deltoides para evitar estiramiento en pecho)
    mb.addLimbCapsule(pS, pE, 0.072, 0.056, 14, 8, (t) => {
      if (t < 0.14) {
        const k = smoothstep01(t / 0.14) * 0.28 + 0.72;
        return [iS, k, iChest, 1 - k];
      }
      if (t > 0.78) {
        const k = smoothstep01((t - 0.78) / 0.22) * 0.5;
        return [iS, 1 - k, iE, k];
      }
      return [iS, 1, iE, 0];
    });

    // Antebrazo: Codo -> Muñeca
    mb.addLimbCapsule(pE, pW, 0.055, 0.043, 14, 8, (t) => {
      if (t < 0.2) {
        const k = smoothstep01(t / 0.2) * 0.5 + 0.5;
        return [iE, k, iS, 1 - k];
      }
      if (t > 0.82) {
        const k = smoothstep01((t - 0.82) / 0.18) * 0.65;
        return [iE, 1 - k, iW, k];
      }
      return [iE, 1, iW, 0];
    });

    // Mano redondeada extendiéndose desde la muñeca
    const { ex, ey, ez } = buildBasisAlong(pE, pW);
    const handCenter = [
      pW[0] + ey[0] * 0.068,
      pW[1] + ey[1] * 0.068,
      pW[2] + ey[2] * 0.068,
    ];
    mb.addEllipsoid(handCenter[0], handCenter[1], handCenter[2], 0.046, 0.076, 0.032, 14, 10, () => [iW, 1, iE, 0], ex, ey, ez);
  };

  addArm('shoulder_L', 'elbow_L', 'wrist_L');
  addArm('shoulder_R', 'elbow_R', 'wrist_R');

  // 4. Piernas y pies (izquierda y derecha)
  const addLeg = (hipId, kneeId, footId) => {
    const pH = JOINT_POSITIONS[hipId];
    const pK = JOINT_POSITIONS[kneeId];
    const pF = JOINT_POSITIONS[footId];
    const iH = idxOf(hipId);
    const iK = idxOf(kneeId);
    const iF = idxOf(footId);

    // Muslo: Cadera -> Rodilla
    mb.addLimbCapsule(pH, pK, 0.094, 0.072, 16, 8, (t) => {
      if (t < 0.15) {
        const k = smoothstep01(t / 0.15) * 0.30 + 0.70;
        return [iH, k, iPelvis, 1 - k];
      }
      if (t > 0.78) {
        const k = smoothstep01((t - 0.78) / 0.22) * 0.5;
        return [iH, 1 - k, iK, k];
      }
      return [iH, 1, iK, 0];
    });

    // Pantorrilla: Rodilla -> Pie
    mb.addLimbCapsule(pK, pF, 0.070, 0.052, 16, 8, (t) => {
      if (t < 0.2) {
        const k = smoothstep01(t / 0.2) * 0.5 + 0.5;
        return [iK, k, iH, 1 - k];
      }
      if (t > 0.84) {
        const k = smoothstep01((t - 0.84) / 0.16) * 0.7;
        return [iK, 1 - k, iF, k];
      }
      return [iK, 1, iF, 0];
    });

    // Pie apoyado sobre Y = 0
    mb.addEllipsoid(pF[0], 0.052, pF[2] + 0.058, 0.068, 0.052, 0.125, 16, 10, () => [iF, 1, iK, 0]);
  };

  addLeg('hip_L', 'knee_L', 'foot_L');
  addLeg('hip_R', 'knee_R', 'foot_R');

  const geo = mb.toGeometry();
  const mat = new StandardMaterial({ color, shininess });
  const skinned = new SkinnedMesh(geo, mat);
  skinned.name = 'Personaje IK';
  skinned.castShadow = true;
  skinned.receiveShadow = true;

  skinned.add(boneById.get('pelvis'));
  if (Array.isArray(position)) {
    skinned.position.set(position[0] || 0, position[1] || 0, position[2] || 0);
  } else if (position && position.x !== undefined) {
    skinned.position.copy(position);
  } else {
    skinned.position.set(0, 0, 0);
  }

  skinned.updateWorldMatrix(true, true);
  skinned.bind(new Skeleton(bones), skinned.matrixWorld.clone());

  const chains = [];
  for (const cDef of IK_CHAIN_DEFS) {
    const upper = boneById.get(cDef.upperId);
    const mid = boneById.get(cDef.midId);
    const end = boneById.get(cDef.endId);
    if (upper && mid && end) {
      chains.push(
        createTwoBoneChainData(cDef.id, upper, mid, end, skinned, {
          defaultPoleZ: cDef.defaultPoleZ,
        })
      );
    }
  }

  const markers = IK_TEMPLATE_JOINTS.map((def) => ({
    id: def.id,
    localPos: JOINT_POSITIONS[def.id].slice(),
  }));

  skinned.userData = {
    ...(skinned.userData || {}),
    ikRig: {
      version: 1,
      mirror: true,
      chains,
      markers,
    },
  };

  return skinned;
}
