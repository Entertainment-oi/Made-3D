import { Mat4 } from '../math/Mat4.js';
import { Vec3 } from '../math/Vec3.js';

export const MAX_DIR = 4;
export const MAX_POINT = 4;
export const MAX_SPOT = 4;

const _lv = new Mat4(), _lview = new Mat4(), _lproj = new Mat4(), _lvp = new Mat4();
const _eye = new Vec3(), _up = new Vec3(0, 1, 0), _target = new Vec3(), _upTmp = new Vec3();

export const _POINT_SHADOW_FACES = [
  { dir: [1, 0, 0], up: [0, 1, 0] },   // +X (col 0, row 0)
  { dir: [-1, 0, 0], up: [0, 1, 0] },  // -X (col 1, row 0)
  { dir: [0, 1, 0], up: [0, 0, 1] },   // +Y (col 2, row 0)
  { dir: [0, -1, 0], up: [0, 0, -1] }, // -Y (col 0, row 1)
  { dir: [0, 0, 1], up: [0, 1, 0] },   // +Z (col 1, row 1)
  { dir: [0, 0, -1], up: [0, 1, 0] },  // -Z (col 2, row 1)
];

export const cmpOpaque = (a, b) => a.order - b.order || a.material.id - b.material.id || a.depth - b.depth;
export const cmpTransparent = (a, b) => a.order - b.order || b.depth - a.depth;

export const s2l = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
export const l2s = (v) => {
  const c = v <= 0 ? 0 : v >= 1 ? 1 : v;
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
};

export function detectMobile() {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') ||
    (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
}

export function getSkyHorizonSrgb(envTex) {
  if (!envTex) return [0.584, 0.708, 0.844];
  const ud = envTex.userData || (envTex.userData = {});
  if (Array.isArray(ud._skyHorizonSrgb)) return ud._skyHorizonSrgb;
  const ibl = ud.ibl || null;
  const gain = Math.max(ibl && typeof ibl.gain === 'number' ? ibl.gain : 1.0, 1.0);
  const mip0 = envTex.mipmaps && envTex.mipmaps[0];
  let rLin = 0.05, gLin = 0.06, bLin = 0.09;
  if (mip0 && mip0.data && mip0.width > 0 && mip0.height > 0) {
    const w = mip0.width, h = mip0.height, d = mip0.data;
    const y = Math.min(h - 1, Math.max(0, Math.floor(h * 0.5)));
    const step = Math.max(1, Math.floor(w / 32));
    let sr = 0, sg = 0, sb = 0, n = 0;
    const isSrgbTex = envTex.colorSpace === 'srgb';
    for (let x = 0; x < w; x += step) {
      const o = (y * w + x) * 4;
      const rr = d[o] / 255, gg = d[o + 1] / 255, bb = d[o + 2] / 255;
      sr += (isSrgbTex ? s2l(rr) : rr) * gain;
      sg += (isSrgbTex ? s2l(gg) : gg) * gain;
      sb += (isSrgbTex ? s2l(bb) : bb) * gain;
      n++;
    }
    if (n > 0) {
      rLin = sr / n; gLin = sg / n; bLin = sb / n;
    }
  } else if (ibl && ibl.sh && ibl.sh.length >= 3) {
    rLin = Math.max(0, ibl.sh[0]);
    gLin = Math.max(0, ibl.sh[1]);
    bLin = Math.max(0, ibl.sh[2]);
  }
  const tone = (v) => v / (1 + v * 0.32);
  const res = [l2s(tone(rLin)), l2s(tone(gLin)), l2s(tone(bLin))];
  ud._skyHorizonSrgb = res;
  return res;
}

export function buildLightView(ex, ey, ez, tx, ty, tz, upVec) {
  _target.set(tx, ty, tz);
  _lv.lookAt(_eye.set(ex, ey, ez), _target, upVec);
  const ve = _lv.elements, we = _lview.elements;
  we[0] = ve[0]; we[1] = ve[4]; we[2] = ve[8]; we[3] = 0;
  we[4] = ve[1]; we[5] = ve[5]; we[6] = ve[9]; we[7] = 0;
  we[8] = ve[2]; we[9] = ve[6]; we[10] = ve[10]; we[11] = 0;
  we[12] = -(ve[0] * ex + ve[1] * ey + ve[2] * ez);
  we[13] = -(ve[4] * ex + ve[5] * ey + ve[6] * ez);
  we[14] = -(ve[8] * ex + ve[9] * ey + ve[10] * ez);
  we[15] = 1;
}

export function computePointShadowMatrices(light, shadowRange, pointShadowVPs) {
  const e = light.matrixWorld.elements;
  const ex = e[12], ey = e[13], ez = e[14];
  const sh = light.shadow || {};
  const far = Math.max(2, light.distance > 0 ? light.distance : (sh.far ?? 35));
  const near = Math.max(0.08, Math.min(far * 0.25, sh.near ?? Math.max(0.15, Math.min(0.35, far * 0.015))));
  shadowRange.near = near;
  shadowRange.far = far;
  _lproj.perspective(Math.PI * 0.5, 1, near, far);
  for (let f = 0; f < 6; f++) {
    const face = _POINT_SHADOW_FACES[f];
    _upTmp.set(face.up[0], face.up[1], face.up[2]);
    buildLightView(ex, ey, ez, ex + face.dir[0], ey + face.dir[1], ez + face.dir[2], _upTmp);
    pointShadowVPs[f].multiplyMatrices(_lproj, _lview);
  }
  return pointShadowVPs;
}

export function computeLightMatrix(light, shadowRange, pointShadowVPs) {
  if (light.type === 'point' || light.isPointLight) {
    return computePointShadowMatrices(light, shadowRange, pointShadowVPs);
  }
  const e = light.matrixWorld.elements;
  const ex = e[12], ey = e[13], ez = e[14];
  const sh = light.shadow || {};
  if (light.type === 'spot' || light.isSpotLight) {
    let dx = -e[8], dy = -e[9], dz = -e[10];
    const dlen = Math.hypot(dx, dy, dz) || 1;
    dx /= dlen; dy /= dlen; dz /= dlen;
    let ux = e[4], uy = e[5], uz = e[6];
    const ulen = Math.hypot(ux, uy, uz);
    if (ulen > 1e-4) {
      ux /= ulen; uy /= ulen; uz /= ulen;
    } else {
      ux = 0; uy = 1; uz = 0;
    }
    if (Math.abs(dx * ux + dy * uy + dz * uz) > 0.985) {
      if (Math.abs(dy) > 0.9) { ux = 0; uy = 0; uz = 1; }
      else { ux = 0; uy = 1; uz = 0; }
    }
    _upTmp.set(ux, uy, uz);
    buildLightView(ex, ey, ez, ex + dx, ey + dy, ez + dz, _upTmp);
    const angle = Math.max(0.01, Math.min(Math.PI * 0.495, Number(light.angle ?? Math.PI / 6)));
    const fov = Math.min(Math.PI * 0.98, Math.max(0.04, angle * 2));
    const far = Math.max(2, light.distance > 0 ? light.distance : (sh.far ?? 35));
    const near = Math.max(0.08, Math.min(far * 0.25, sh.near ?? Math.max(0.15, Math.min(0.35, far * 0.015))));
    shadowRange.near = near;
    shadowRange.far = far;
    _lproj.perspective(fov, 1, near, far);
    return _lvp.multiplyMatrices(_lproj, _lview);
  }
  const t = light.target;
  buildLightView(ex, ey, ez, t.x, t.y, t.z, _up);
  const d = Math.hypot(t.x - ex, t.y - ey, t.z - ez) || 1;
  const c = sh.camera;
  const half = c ? (c.right - c.left) / 2 : Math.max(2, d);
  const near = c ? c.near : Math.max(0.1, d * 0.05);
  const far = c ? c.far : d * 3 + 10;
  shadowRange.near = near;
  shadowRange.far = far;
  _lproj.orthographic(c ? c.left : -half, c ? c.right : half, c ? c.top : half, c ? c.bottom : -half, near, far);
  return _lvp.multiplyMatrices(_lproj, _lview);
}

export function mat4Det3Sign(e) {
  if (!e) return 1;
  const det = e[0] * (e[5] * e[10] - e[9] * e[6])
    - e[4] * (e[1] * e[10] - e[9] * e[2])
    + e[8] * (e[1] * e[6] - e[5] * e[2]);
  return det < 0 ? -1 : 1;
}

export function getSkinnedDominantBoneIndex(mesh) {
  const geo = mesh?.geometry;
  if (!geo) return 0;
  if (Number.isInteger(geo._domBoneIdx)) return geo._domBoneIdx;
  const si = geo.attributes?.skinIndex?.array;
  const sw = geo.attributes?.skinWeight?.array;
  let best = 0;
  if (si && sw && si.length >= 4 && sw.length >= 4) {
    let bestW = -1;
    const vCount = Math.min((si.length / 4) | 0, (sw.length / 4) | 0);
    const step = Math.max(1, Math.floor(vCount / 32));
    for (let i = 0; i < vCount; i += step) {
      const o = i * 4;
      for (let j = 0; j < 4; j++) {
        const w = sw[o + j];
        if (w > bestW) {
          bestW = w;
          best = Math.max(0, Math.round(si[o + j]) | 0);
        }
      }
    }
  }
  geo._domBoneIdx = best;
  return best;
}

export function resolveEffectiveSide(side, mesh, instanced, skinned) {
  if ((side !== 'front' && side !== 'back') || !mesh) return side;
  if (instanced) {
    const parentSign = mat4Det3Sign(mesh.matrixWorld?.elements);
    const attr = mesh.instanceMatrix;
    const a = attr?.array;
    const total = a ? Math.min(mesh.count || 0, (a.length / 16) | 0) : 0;
    let instState = 1;
    if (total > 0) {
      if (attr._detSignVer === attr.version && attr._detSignCount === total && attr._detSignState !== undefined) {
        instState = attr._detSignState;
      } else {
        let firstSign = 0;
        for (let i = 0; i < total; i++) {
          const o = i * 16;
          const det = a[o] * (a[o + 5] * a[o + 10] - a[o + 9] * a[o + 6])
            - a[o + 4] * (a[o + 1] * a[o + 10] - a[o + 9] * a[o + 2])
            + a[o + 8] * (a[o + 1] * a[o + 6] - a[o + 5] * a[o + 2]);
          const s = det < 0 ? -1 : 1;
          if (firstSign === 0) firstSign = s;
          else if (s !== firstSign) { firstSign = 0; break; }
        }
        instState = firstSign;
        attr._detSignVer = attr.version;
        attr._detSignCount = total;
        attr._detSignState = instState;
      }
    }
    const effSign = instState * parentSign;
    if (effSign === 0) return 'double';
    if (effSign < 0) return side === 'front' ? 'back' : 'front';
    return side;
  }

  let sign = 1;
  if (mesh.isSkinnedMesh && mesh.skeleton?.bones?.length) {
    const skel = mesh.skeleton;
    const bm = skel.boneMatrices;
    const bi = Math.min(skel.bones.length - 1, Math.max(0, getSkinnedDominantBoneIndex(mesh)));
    const bindDet = mat4Det3Sign(mesh.bindMatrix?.elements);
    if (bm && bm.length >= (bi + 1) * 16) {
      const o = bi * 16;
      const bDet = bm[o] * (bm[o + 5] * bm[o + 10] - bm[o + 9] * bm[o + 6])
        - bm[o + 4] * (bm[o + 1] * bm[o + 10] - bm[o + 9] * bm[o + 2])
        + bm[o + 8] * (bm[o + 1] * bm[o + 6] - bm[o + 5] * bm[o + 2]);
      sign = (bDet < 0 ? -1 : 1) * bindDet;
    } else {
      sign = mat4Det3Sign(mesh.matrixWorld?.elements);
    }
  } else if (mesh.matrixWorld?.elements) {
    sign = mat4Det3Sign(mesh.matrixWorld.elements);
  }
  if (sign < 0) return side === 'front' ? 'back' : 'front';
  return side;
}

export function disposeRenderObject(root) {
  root.traverse((o) => {
    if (o.isMesh) {
      if (o.geometry) o.geometry.dispose();
      const m = o.material;
      if (m) {
        if (m.dispose) m.dispose();
        if (m.map) m.map.dispose();
        if (m.normalMap) m.normalMap.dispose();
        if (m.emissiveMap) m.emissiveMap.dispose();
        if (m.aoMap) m.aoMap.dispose();
        if (m.metallicRoughnessMap) m.metallicRoughnessMap.dispose();
        if (m.roughnessMap) m.roughnessMap.dispose();
        if (m.metalnessMap) m.metalnessMap.dispose();
        if (m.matcap) m.matcap.dispose();
      }
      if (o.isInstancedMesh) o.dispose();
      if (o.isSkinnedMesh && o.skeleton) o.skeleton.dispose();
    }
  });
}

// ───────── helpers para espejos en tiempo real ─────────
export function detectMirrorPlane(geo) {
  const posAttr = geo && geo.attributes && geo.attributes.position;
  if (!posAttr || !posAttr.array || posAttr.count < 3) {
    return { planar: false, origin: [0, 0, 0], normal: [0, 0, 1] };
  }
  const cache = geo._mirrorPlaneInfo;
  if (cache && cache.version === posAttr.version) return cache;

  const box = geo.getBoundingBox();
  const min = box.min;
  const max = box.max;
  const dx = max.x - min.x;
  const dy = max.y - min.y;
  const dz = max.z - min.z;
  const maxDim = Math.max(dx, dy, dz, 1e-4);
  const ox = (min.x + max.x) * 0.5;
  const oy = (min.y + max.y) * 0.5;
  const oz = (min.z + max.z) * 0.5;

  let nx = 0, ny = 0, nz = 1;
  let hasCandidate = false;
  const normAttr = geo.attributes.normal;
  if (normAttr && normAttr.array && normAttr.count >= 3) {
    const na = normAttr.array;
    const step = Math.max(1, Math.floor(normAttr.count / 64));
    let sx = 0, sy = 0, sz = 0;
    for (let i = 0; i < normAttr.count; i += step) {
      const o = i * 3;
      sx += na[o];
      sy += na[o + 1];
      sz += na[o + 2];
    }
    const len = Math.hypot(sx, sy, sz);
    if (len > 1e-4) {
      nx = sx / len;
      ny = sy / len;
      nz = sz / len;
      hasCandidate = true;
    }
  }
  if (!hasCandidate) {
    if (dx <= dy && dx <= dz) { nx = 1; ny = 0; nz = 0; }
    else if (dy <= dx && dy <= dz) { nx = 0; ny = 1; nz = 0; }
    else { nx = 0; ny = 0; nz = 1; }
  }

  let planar = true;
  const pa = posAttr.array;
  const tol = maxDim * 0.015;
  const pStep = Math.max(1, Math.floor(posAttr.count / 96));
  for (let i = 0; i < posAttr.count; i += pStep) {
    const o = i * 3;
    const dist = Math.abs((pa[o] - ox) * nx + (pa[o + 1] - oy) * ny + (pa[o + 2] - oz) * nz);
    if (dist > tol) {
      planar = false;
      break;
    }
  }
  if (planar && normAttr && normAttr.array) {
    const na = normAttr.array;
    const nStep = Math.max(1, Math.floor(normAttr.count / 64));
    for (let i = 0; i < normAttr.count; i += nStep) {
      const o = i * 3;
      const nl = Math.hypot(na[o], na[o + 1], na[o + 2]) || 1;
      const d = (na[o] * nx + na[o + 1] * ny + na[o + 2] * nz) / nl;
      if (d < 0.96) {
        planar = false;
        break;
      }
    }
  }

  const info = {
    version: posAttr.version,
    planar,
    origin: [ox, oy, oz],
    normal: [nx, ny, nz],
  };
  geo._mirrorPlaneInfo = info;
  return info;
}

export function computeWorldMirrorPlane(mesh, mat, camPos, planeInfo) {
  const e = mesh.matrixWorld.elements;
  const [lx, ly, lz] = planeInfo.origin;
  const px = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
  const py = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
  const pz = e[2] * lx + e[6] * ly + e[10] * lz + e[14];

  // Cofactor de la submatriz 3x3 (= det * (M^-1)^T) para transformar normales correctamente con escala no uniforme
  const c00 = e[5] * e[10] - e[9] * e[6];
  const c10 = e[6] * e[8] - e[10] * e[4];
  const c20 = e[4] * e[9] - e[8] * e[5];
  const c01 = e[9] * e[2] - e[1] * e[10];
  const c11 = e[10] * e[0] - e[2] * e[8];
  const c21 = e[8] * e[1] - e[0] * e[9];
  const c02 = e[1] * e[6] - e[5] * e[2];
  const c12 = e[2] * e[4] - e[6] * e[0];
  const c22 = e[0] * e[5] - e[4] * e[1];

  const [lnx, lny, lnz] = planeInfo.normal;
  let nx = c00 * lnx + c01 * lny + c02 * lnz;
  let ny = c10 * lnx + c11 * lny + c12 * lnz;
  let nz = c20 * lnx + c21 * lny + c22 * lnz;
  const len = Math.hypot(nx, ny, nz);
  if (!(len > 1e-8)) return null;
  nx /= len;
  ny /= len;
  nz /= len;

  const side = mat?.side || 'front';
  let facing = (camPos[0] - px) * nx + (camPos[1] - py) * ny + (camPos[2] - pz) * nz;
  if (side === 'back') {
    nx = -nx; ny = -ny; nz = -nz;
    facing = -facing;
  } else if (side === 'double' && facing < 0) {
    nx = -nx; ny = -ny; nz = -nz;
    facing = -facing;
  }

  const d = -(nx * px + ny * py + nz * pz);
  return { px, py, pz, nx, ny, nz, d, facing };
}

export function detectWorldMirrorPlane(mesh, mat, camPos, planeInfo) {
  if (planeInfo && planeInfo.planar) {
    const plane = computeWorldMirrorPlane(mesh, mat, camPos, planeInfo);
    return { isPlanar: Boolean(plane), isSlab: false, plane };
  }
  const geo = mesh && mesh.geometry;
  const box = geo && typeof geo.getBoundingBox === 'function' ? geo.getBoundingBox() : null;
  if (!box || !mesh.matrixWorld || !mesh.matrixWorld.elements) {
    const plane = planeInfo ? computeWorldMirrorPlane(mesh, mat, camPos, planeInfo) : null;
    return { isPlanar: false, isSlab: false, plane };
  }

  const min = box.min;
  const max = box.max;
  const hx0 = Math.max(1e-5, (max.x - min.x) * 0.5);
  const hy0 = Math.max(1e-5, (max.y - min.y) * 0.5);
  const hz0 = Math.max(1e-5, (max.z - min.z) * 0.5);
  const lcx = (min.x + max.x) * 0.5;
  const lcy = (min.y + max.y) * 0.5;
  const lcz = (min.z + max.z) * 0.5;

  const e = mesh.matrixWorld.elements;
  const cx = e[0] * lcx + e[4] * lcy + e[8] * lcz + e[12];
  const cy = e[1] * lcx + e[5] * lcy + e[9] * lcz + e[13];
  const cz = e[2] * lcx + e[6] * lcy + e[10] * lcz + e[14];

  const axes = [
    [e[0] * hx0, e[1] * hx0, e[2] * hx0],
    [e[4] * hy0, e[5] * hy0, e[6] * hy0],
    [e[8] * hz0, e[9] * hz0, e[10] * hz0],
  ];
  const lens = [
    Math.hypot(axes[0][0], axes[0][1], axes[0][2]),
    Math.hypot(axes[1][0], axes[1][1], axes[1][2]),
    Math.hypot(axes[2][0], axes[2][1], axes[2][2]),
  ];
  const order = [0, 1, 2].sort((a, b) => lens[a] - lens[b]);
  const thinIdx = order[0];
  const uIdx = order[1];
  const vIdx = order[2];
  const minH = lens[thinIdx];
  const midH = lens[uIdx];
  const maxH = lens[vIdx];
  const isSlab = maxH > 1e-5 && minH <= maxH * 0.22 && midH >= minH * 2.2;

  const u = axes[uIdx];
  const v = axes[vIdx];
  let nx = u[1] * v[2] - u[2] * v[1];
  let ny = u[2] * v[0] - u[0] * v[2];
  let nz = u[0] * v[1] - u[1] * v[0];
  let nLen = Math.hypot(nx, ny, nz);
  if (!(nLen > 1e-8)) {
    const t = axes[thinIdx];
    nx = t[0]; ny = t[1]; nz = t[2];
    nLen = Math.hypot(nx, ny, nz);
  }
  if (!(nLen > 1e-8)) {
    nx = 0; ny = 0; nz = 1; nLen = 1;
  }
  nx /= nLen;
  ny /= nLen;
  nz /= nLen;

  const side = mat?.side || 'front';
  const toCam = (camPos[0] - cx) * nx + (camPos[1] - cy) * ny + (camPos[2] - cz) * nz;
  if (toCam < 0) {
    nx = -nx; ny = -ny; nz = -nz;
  }
  if (side === 'back') {
    nx = -nx; ny = -ny; nz = -nz;
  }

  const thinAxis = axes[thinIdx];
  const slabHalf = Math.abs(thinAxis[0] * nx + thinAxis[1] * ny + thinAxis[2] * nz);
  const px = cx + nx * slabHalf;
  const py = cy + ny * slabHalf;
  const pz = cz + nz * slabHalf;
  const facing = (camPos[0] - px) * nx + (camPos[1] - py) * ny + (camPos[2] - pz) * nz;
  const d = -(nx * px + ny * py + nz * pz);

  return {
    isPlanar: isSlab,
    isSlab: true,
    plane: { px, py, pz, nx, ny, nz, d, facing },
  };
}

export function computeMirrorParallaxRadius(scene, mirrorMesh, cx, cy, cz, worldRadius) {
  const minSafe = Math.max(0.25, worldRadius * 1.55);
  const maxSafe = Math.max(minSafe * 2.5, worldRadius * 5.0, 12.0);
  let minDist = Infinity;

  if (scene && typeof scene.traverse === 'function') {
    scene.traverse((o) => {
      if (!o || o === mirrorMesh || o.visible === false) return false;
      if (!o.isMesh || !o.geometry || o.isGizmo || o.isTransformGizmo || o.isCameraHelper || o.isSkeletonHelper || o.isGridHelper) {
        return;
      }
      const bs = typeof o.geometry.getBoundingSphere === 'function' ? o.geometry.getBoundingSphere() : null;
      if (!bs || !o.matrixWorld || !o.matrixWorld.elements) return;
      const oe = o.matrixWorld.elements;
      const oc = bs.center;
      const ox = oe[0] * oc.x + oe[4] * oc.y + oe[8] * oc.z + oe[12];
      const oy = oe[1] * oc.x + oe[5] * oc.y + oe[9] * oc.z + oe[13];
      const oz = oe[2] * oc.x + oe[6] * oc.y + oe[10] * oc.z + oe[14];
      const orad = Math.max(0.05, (bs.radius || 0.5) * o.matrixWorld.getMaxScale());
      if (orad > worldRadius * 6.0) return;
      const dist = Math.hypot(ox - cx, oy - cy, oz - cz);
      if (dist > worldRadius * 0.45) {
        const est = Math.max(minSafe, dist - orad * 0.45);
        if (est < minDist) minDist = est;
      }
    });
  }

  if (Number.isFinite(minDist)) {
    return Math.max(minSafe, Math.min(maxSafe, minDist));
  }
  return Math.max(worldRadius * 3.0, 6.0);
}

export function buildReflectionMatrix(nx, ny, nz, d, outMat) {
  const r = outMat.elements;
  r[0] = 1 - 2 * nx * nx;
  r[1] = -2 * ny * nx;
  r[2] = -2 * nz * nx;
  r[3] = 0;

  r[4] = -2 * nx * ny;
  r[5] = 1 - 2 * ny * ny;
  r[6] = -2 * nz * ny;
  r[7] = 0;

  r[8] = -2 * nx * nz;
  r[9] = -2 * ny * nz;
  r[10] = 1 - 2 * nz * nz;
  r[11] = 0;

  r[12] = -2 * d * nx;
  r[13] = -2 * d * ny;
  r[14] = -2 * d * nz;
  r[15] = 1;
  return outMat;
}

const _obliqueInvProj = new Mat4();

export function applyObliqueNearPlane(projMat, reflWorldMat, nx, ny, nz, d) {
  const p = projMat.elements;
  // Solo aplica en cámaras en perspectiva (p[15] === 0)
  if (Math.abs(p[15]) > 1e-6) return false;
  if (!_obliqueInvProj.copyInverse(projMat)) return false;

  // L_v = reflWorldMat^T * L_w  (porque X_w = reflWorldMat * x_v => L_w · X_w = (M^T L_w) · x_v)
  const m = reflWorldMat.elements;
  const lvx = m[0] * nx + m[1] * ny + m[2] * nz + m[3] * d;
  const lvy = m[4] * nx + m[5] * ny + m[6] * nz + m[7] * d;
  const lvz = m[8] * nx + m[9] * ny + m[10] * nz + m[11] * d;
  const lvw = m[12] * nx + m[13] * ny + m[14] * nz + m[15] * d;

  const qx = lvx > 0 ? 1 : (lvx < 0 ? -1 : 0);
  const qy = lvy > 0 ? 1 : (lvy < 0 ? -1 : 0);
  const ip = _obliqueInvProj.elements;
  const qvx = ip[0] * qx + ip[4] * qy + ip[8] + ip[12];
  const qvy = ip[1] * qx + ip[5] * qy + ip[9] + ip[13];
  const qvz = ip[2] * qx + ip[6] * qy + ip[10] + ip[14];
  const qvw = ip[3] * qx + ip[7] * qy + ip[11] + ip[15];

  const denom = lvx * qvx + lvy * qvy + lvz * qvz + lvw * qvw;
  if (!(denom > 1e-4) || !Number.isFinite(denom)) return false;

  const scale = 2.0 / denom;
  // Reemplaza fila 2 de projMat: M'[row2] = L_v * (2 / dot(L_v, q_v)) - M[row3]
  p[2] = lvx * scale - p[3];
  p[6] = lvy * scale - p[7];
  p[10] = lvz * scale - p[11];
  p[14] = lvw * scale - p[15];
  return true;
}

