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
