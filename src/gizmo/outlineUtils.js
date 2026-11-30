import { Vec3 as Vector3 } from '../math/Vec3.js';
import { Mat4 } from '../math/Mat4.js';

export const DEFAULT_MAX_MASK_PIXELS = 1920 * 1080;
export const MAX_RADIUS_PX = 10;
export const MAX_INSTANCES_OUTLINE = 256;
export const IDENTITY_MAT = new Mat4();

const _SILHOUETTE_CACHE = new WeakMap();

export function parseColor(c, out) {
  if (typeof c === 'string') {
    let hex = c.trim();
    if (hex[0] === '#') hex = hex.slice(1);
    if (hex.length === 3) {
      out[0] = parseInt(hex[0] + hex[0], 16) / 255;
      out[1] = parseInt(hex[1] + hex[1], 16) / 255;
      out[2] = parseInt(hex[2] + hex[2], 16) / 255;
      out[3] = 1;
      return out;
    }
    if (hex.length >= 6) {
      out[0] = parseInt(hex.slice(0, 2), 16) / 255;
      out[1] = parseInt(hex.slice(2, 4), 16) / 255;
      out[2] = parseInt(hex.slice(4, 6), 16) / 255;
      out[3] = 1;
      return out;
    }
  } else if (typeof c === 'number') {
    out[0] = ((c >> 16) & 255) / 255;
    out[1] = ((c >> 8) & 255) / 255;
    out[2] = (c & 255) / 255;
    out[3] = 1;
    return out;
  } else if (c && c.r !== undefined) {
    out[0] = c.r; out[1] = c.g; out[2] = c.b; out[3] = 1;
    return out;
  }
  out[0] = 1; out[1] = 0.667; out[2] = 0.251; out[3] = 1;
  return out;
}

export function buildSilhouetteCache(geo) {
  const posAttr = geo.attributes?.position;
  if (!posAttr || posAttr.count < 3) return null;
  const vCount = posAttr.count;
  const pos = posAttr.array;
  const idxAttr = geo.index || null;
  const idx = idxAttr ? idxAttr.array : null;
  const idxVer = idxAttr ? idxAttr.version : -1;

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const x = pos[o], y = pos[o + 1], z = pos[o + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) || 1;
  const invEps = 1 / Math.max(1e-6, diag * 1e-5);

  const vertMap = new Map();
  const weldOf = new Int32Array(vCount);
  const repRawList = [];
  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const key = `${Math.round(pos[o] * invEps)},${Math.round(pos[o + 1] * invEps)},${Math.round(pos[o + 2] * invEps)}`;
    let w = vertMap.get(key);
    if (w === undefined) {
      w = repRawList.length;
      vertMap.set(key, w);
      repRawList.push(i);
    }
    weldOf[i] = w;
  }

  const W = repRawList.length;
  const repRawIndex = new Int32Array(repRawList);
  const rawTris = idx ? (idx.length / 3) | 0 : (vCount / 3) | 0;
  const triList = [];

  for (let t = 0; t < rawTris; t++) {
    const t3 = t * 3;
    const ia = idx ? idx[t3] : t3;
    const ib = idx ? idx[t3 + 1] : t3 + 1;
    const ic = idx ? idx[t3 + 2] : t3 + 2;
    const wa = weldOf[ia], wb = weldOf[ib], wc = weldOf[ic];
    if (wa === wb || wb === wc || wc === wa) continue;
    const ao = ia * 3, bo = ib * 3, co = ic * 3;
    const e1x = pos[bo] - pos[ao], e1y = pos[bo + 1] - pos[ao + 1], e1z = pos[bo + 2] - pos[ao + 2];
    const e2x = pos[co] - pos[ao], e2y = pos[co + 1] - pos[ao + 1], e2z = pos[co + 2] - pos[ao + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    if (nx * nx + ny * ny + nz * nz <= 1e-20) continue;
    triList.push(wa, wb, wc);
  }

  const triCount = (triList.length / 3) | 0;
  const triW = new Int32Array(triList);

  const edgeMap = new Map();
  const edgeAList = [];
  const edgeBList = [];
  const edgeT0List = [];
  const edgeT1List = [];
  let edgeExtraFaces = null;

  const addEdge = (u, v, triIdx) => {
    const lo = u < v ? u : v;
    const hi = u < v ? v : u;
    const key = lo * W + hi;
    const existing = edgeMap.get(key);
    if (existing === undefined) {
      const ei = edgeAList.length;
      edgeMap.set(key, ei);
      edgeAList.push(lo);
      edgeBList.push(hi);
      edgeT0List.push(triIdx);
      edgeT1List.push(-1);
    } else if (edgeT1List[existing] < 0) {
      edgeT1List[existing] = triIdx;
    } else {
      if (!edgeExtraFaces) edgeExtraFaces = new Map();
      let arr = edgeExtraFaces.get(existing);
      if (!arr) { arr = []; edgeExtraFaces.set(existing, arr); }
      arr.push(triIdx);
    }
  };

  for (let t = 0; t < triCount; t++) {
    const t3 = t * 3;
    const wa = triW[t3], wb = triW[t3 + 1], wc = triW[t3 + 2];
    addEdge(wa, wb, t);
    addEdge(wb, wc, t);
    addEdge(wc, wa, t);
  }

  const edgeCount = edgeAList.length;
  return {
    vCount,
    idxVer,
    W,
    repRawIndex,
    triCount,
    triW,
    edgeCount,
    edgeA: new Int32Array(edgeAList),
    edgeB: new Int32Array(edgeBList),
    edgeT0: new Int32Array(edgeT0List),
    edgeT1: new Int32Array(edgeT1List),
    edgeExtraFaces,
    weldPos: new Float32Array(W * 3),
    triNormals: new Float32Array(triCount * 3),
    triCenters: new Float32Array(triCount * 3),
    triFront: new Uint8Array(triCount),
    posVer: -1,
    skinWeldPos: null,
    skinTriNormals: null,
    skinTriCenters: null,
  };
}

export function updateNormalsAndCenters(rawPos, outWeldPos, outNormals, outCenters, cache) {
  const { W, repRawIndex, triCount, triW } = cache;
  for (let w = 0; w < W; w++) {
    const ro = repRawIndex[w] * 3;
    const wo = w * 3;
    outWeldPos[wo] = rawPos[ro];
    outWeldPos[wo + 1] = rawPos[ro + 1];
    outWeldPos[wo + 2] = rawPos[ro + 2];
  }
  for (let t = 0; t < triCount; t++) {
    const t3 = t * 3;
    const ao = triW[t3] * 3;
    const bo = triW[t3 + 1] * 3;
    const co = triW[t3 + 2] * 3;
    const ax = outWeldPos[ao], ay = outWeldPos[ao + 1], az = outWeldPos[ao + 2];
    const bx = outWeldPos[bo], by = outWeldPos[bo + 1], bz = outWeldPos[bo + 2];
    const cx = outWeldPos[co], cy = outWeldPos[co + 1], cz = outWeldPos[co + 2];
    outCenters[t3] = (ax + bx + cx) / 3;
    outCenters[t3 + 1] = (ay + by + cy) / 3;
    outCenters[t3 + 2] = (az + bz + cz) / 3;

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz) || 1;
    outNormals[t3] = nx / len;
    outNormals[t3 + 1] = ny / len;
    outNormals[t3 + 2] = nz / len;
  }
}

export function getOrUpdateSilhouetteCache(geo) {
  if (!geo || !geo.attributes || !geo.attributes.position) return null;
  const posAttr = geo.attributes.position;
  const idxAttr = geo.index || null;
  const idxVer = idxAttr ? idxAttr.version : -1;
  let cache = _SILHOUETTE_CACHE.get(geo);
  if (!cache || cache.vCount !== posAttr.count || cache.idxVer !== idxVer) {
    cache = buildSilhouetteCache(geo);
    if (!cache) return null;
    _SILHOUETTE_CACHE.set(geo, cache);
  }
  if (cache.posVer !== posAttr.version) {
    updateNormalsAndCenters(posAttr.array, cache.weldPos, cache.triNormals, cache.triCenters, cache);
    cache.posVer = posAttr.version;
  }
  return cache;
}

export function collectOutlineMeshes(node, out) {
  if (!node || !node.visible) return;
  if (
    node.isGizmo ||
    node.isTransformGizmo ||
    node.isSkeletonHelper ||
    node.isGridHelper ||
    node.isCameraHelper ||
    node.isLight ||
    node.isCamera
  ) {
    return;
  }
  if (node.isOutlineEnabled ? !node.isOutlineEnabled() : (node.outline === false || (node.userData && node.userData.noOutline))) return;
  if (node.isMesh && node.geometry && node.geometry.attributes?.position &&
      (!node.material || node.material.visible !== false)) {
    out.push(node);
  }
  const ch = node.children;
  for (let i = 0; i < ch.length; i++) collectOutlineMeshes(ch[i], out);
}

export function projectSphereNdc(cx, cy, cz, r, camera, bounds) {
  if (bounds.full) return;
  const ve = camera.viewMatrix.elements;
  const vx = ve[0] * cx + ve[4] * cy + ve[8] * cz + ve[12];
  const vy = ve[1] * cx + ve[5] * cy + ve[9] * cz + ve[13];
  const vz = ve[2] * cx + ve[6] * cy + ve[10] * cz + ve[14];
  const near = Math.max(1e-4, camera.near || 0.05);
  if (vz + r >= -near * 1.05) {
    bounds.full = true;
    return;
  }
  const pe = camera.projectionMatrix.elements;
  for (let xi = -1; xi <= 1; xi += 2) {
    const px = vx + xi * r;
    for (let yi = -1; yi <= 1; yi += 2) {
      const py = vy + yi * r;
      for (let zi = -1; zi <= 1; zi += 2) {
        const pz = vz + zi * r;
        const cw = pe[3] * px + pe[7] * py + pe[11] * pz + pe[15];
        if (cw <= 1e-4) {
          bounds.full = true;
          return;
        }
        const nx = (pe[0] * px + pe[4] * py + pe[8] * pz + pe[12]) / cw;
        const ny = (pe[1] * px + pe[5] * py + pe[9] * pz + pe[13]) / cw;
        if (nx < bounds.minX) bounds.minX = nx;
        if (nx > bounds.maxX) bounds.maxX = nx;
        if (ny < bounds.minY) bounds.minY = ny;
        if (ny > bounds.maxY) bounds.maxY = ny;
      }
    }
  }
}

export function projectBoxNdc(vpMat, mvpScratch, bb, matrixWorld, bounds) {
  if (bounds.full) return;
  mvpScratch.multiplyMatrices(vpMat, matrixWorld);
  const me = mvpScratch.elements;
  const x0 = bb.min.x, x1 = bb.max.x;
  const y0 = bb.min.y, y1 = bb.max.y;
  const z0 = bb.min.z, z1 = bb.max.z;
  for (let i = 0; i < 8; i++) {
    const x = (i & 1) ? x1 : x0;
    const y = (i & 2) ? y1 : y0;
    const z = (i & 4) ? z1 : z0;
    const cw = me[3] * x + me[7] * y + me[11] * z + me[15];
    if (cw <= 1e-4) {
      bounds.full = true;
      return;
    }
    const nx = (me[0] * x + me[4] * y + me[8] * z + me[12]) / cw;
    const ny = (me[1] * x + me[5] * y + me[9] * z + me[13]) / cw;
    if (nx < bounds.minX) bounds.minX = nx;
    if (nx > bounds.maxX) bounds.maxX = nx;
    if (ny < bounds.minY) bounds.minY = ny;
    if (ny > bounds.maxY) bounds.maxY = ny;
  }
}
export { Vector3 };
