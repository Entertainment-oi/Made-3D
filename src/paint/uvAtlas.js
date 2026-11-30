import { Mat4 } from '../math/Mat4.js';

const _invMat = new Mat4();
export const _triCache = new WeakMap();

/**
 * Detecta si la geometría carece de UVs válidas o tiene solapamientos fuertes (p. ej. BoxGeometry o CylinderGeometry).
 */
export function hasOverlappingOrMissingUVs(geo) {
  if (!geo || !geo.attributes || !geo.attributes.position) return false;
  const uvAttr = geo.attributes.uv;
  if (!uvAttr || uvAttr.count < 3) return true;

  const pos = geo.attributes.position;
  const idx = geo.index ? geo.index.array : null;
  const tris = idx ? (idx.length / 3) | 0 : (pos.count / 3) | 0;
  if (!tris) return true;

  const uv = uvAttr.array;
  let totalArea = 0;
  for (let t = 0; t < tris; t++) {
    const t3 = t * 3;
    const ia = idx ? idx[t3] : t3;
    const ib = idx ? idx[t3 + 1] : t3 + 1;
    const ic = idx ? idx[t3 + 2] : t3 + 2;
    const ua = uv[ia * 2], va = uv[ia * 2 + 1];
    const ub = uv[ib * 2], vb = uv[ib * 2 + 1];
    const uc = uv[ic * 2], vc = uv[ic * 2 + 1];
    totalArea += Math.abs((ub - ua) * (vc - va) - (uc - ua) * (vb - va)) * 0.5;
  }

  if (totalArea < 1e-5) return true;
  if (totalArea > 1.08) return true;
  return false;
}

/**
 * Desenvuelve una geometría con un atlas triplanar de 6 caras sin solapamientos ni sangrado entre islas.
 */
export function unwrapBoxAtlas(geo) {
  if (!geo || !geo.attributes || !geo.attributes.position) return false;
  const posAttr = geo.attributes.position;
  const pos = posAttr.array;
  const vCount = posAttr.count;
  const idxAttr = geo.index || null;
  const idx = idxAttr ? idxAttr.array : null;
  const tris = idx ? (idx.length / 3) | 0 : (vCount / 3) | 0;
  if (!tris) return false;

  const bb = geo.getBoundingBox();
  const minX = bb ? bb.min.x : -0.5;
  const minY = bb ? bb.min.y : -0.5;
  const minZ = bb ? bb.min.z : -0.5;
  const sx = bb ? Math.max(1e-4, bb.max.x - bb.min.x) : 1;
  const sy = bb ? Math.max(1e-4, bb.max.y - bb.min.y) : 1;
  const sz = bb ? Math.max(1e-4, bb.max.z - bb.min.z) : 1;

  const triChart = new Uint8Array(tris);
  const usedChartsMask = new Uint8Array(6);

  for (let t = 0; t < tris; t++) {
    const t3 = t * 3;
    const ia = (idx ? idx[t3] : t3) * 3;
    const ib = (idx ? idx[t3 + 1] : t3 + 1) * 3;
    const ic = (idx ? idx[t3 + 2] : t3 + 2) * 3;
    const e1x = pos[ib] - pos[ia], e1y = pos[ib + 1] - pos[ia + 1], e1z = pos[ib + 2] - pos[ia + 2];
    const e2x = pos[ic] - pos[ia], e2y = pos[ic + 1] - pos[ia + 1], e2z = pos[ic + 2] - pos[ia + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    let chart;
    if (ax >= ay && ax >= az) chart = nx >= 0 ? 0 : 1;
    else if (ay >= ax && ay >= az) chart = ny >= 0 ? 2 : 3;
    else chart = nz >= 0 ? 4 : 5;
    triChart[t] = chart;
    usedChartsMask[chart] = 1;
  }

  const activeCharts = [];
  const chartSlot = new Int8Array(6).fill(-1);
  for (let c = 0; c < 6; c++) {
    if (usedChartsMask[c]) {
      chartSlot[c] = activeCharts.length;
      activeCharts.push(c);
    }
  }

  const count = activeCharts.length;
  const cols = count <= 1 ? 1 : count <= 4 ? 2 : 3;
  const rows = Math.max(1, Math.ceil(count / cols));
  const pad = 0.03;
  const cellW = 1 / cols;
  const cellH = 1 / rows;

  const projectVertexToChart = (vi, chart) => {
    const o = vi * 3;
    const nx = (pos[o] - minX) / sx;
    const ny = (pos[o + 1] - minY) / sy;
    const nz = (pos[o + 2] - minZ) / sz;
    let lu = 0.5;
    let lv = 0.5;
    switch (chart) {
      case 0: lu = 1 - nz; lv = ny; break;      // +X
      case 1: lu = nz; lv = ny; break;          // -X
      case 2: lu = nx; lv = 1 - nz; break;      // +Y
      case 3: lu = nx; lv = nz; break;          // -Y
      case 4: lu = nx; lv = ny; break;          // +Z
      default: lu = 1 - nx; lv = ny; break;     // -Z
    }
    const slot = chartSlot[chart];
    const cx = slot % cols;
    const cy = Math.floor(slot / cols);
    const u = (cx + pad + lu * (1 - 2 * pad)) * cellW;
    const v = (cy + pad + lv * (1 - 2 * pad)) * cellH;
    return [u, v];
  };

  // Comprobar si algún vértice pertenece a más de un chart; si es así, duplicar solo los vértices divididos.
  const vertFirstChart = new Int8Array(vCount).fill(-1);
  let needsSplit = false;
  for (let t = 0; t < tris; t++) {
    const c = triChart[t];
    const t3 = t * 3;
    for (let k = 0; k < 3; k++) {
      const vi = idx ? idx[t3 + k] : t3 + k;
      if (vertFirstChart[vi] === -1) vertFirstChart[vi] = c;
      else if (vertFirstChart[vi] !== c) { needsSplit = true; break; }
    }
    if (needsSplit) break;
  }

  if (!needsSplit) {
    const uvArr = new Float32Array(vCount * 2);
    for (let t = 0; t < tris; t++) {
      const c = triChart[t];
      const t3 = t * 3;
      for (let k = 0; k < 3; k++) {
        const vi = idx ? idx[t3 + k] : t3 + k;
        const [u, v] = projectVertexToChart(vi, c);
        uvArr[vi * 2] = u;
        uvArr[vi * 2 + 1] = v;
      }
    }
    geo.setAttribute('uv', uvArr, 2);
    _triCache.delete(geo);
    return true;
  }

  // Reconstruir vértices separando (origVert, chart) cuando un vértice cruza frontera de chart
  const pairToNewVert = new Map();
  const newIndices = new Uint32Array(tris * 3);
  const srcOrigList = [];
  const newUvList = [];

  for (let t = 0; t < tris; t++) {
    const c = triChart[t];
    const t3 = t * 3;
    for (let k = 0; k < 3; k++) {
      const vi = idx ? idx[t3 + k] : t3 + k;
      const key = vi * 8 + c;
      let nvi = pairToNewVert.get(key);
      if (nvi === undefined) {
        nvi = srcOrigList.length;
        pairToNewVert.set(key, nvi);
        srcOrigList.push(vi);
        const [u, v] = projectVertexToChart(vi, c);
        newUvList.push(u, v);
      }
      newIndices[t3 + k] = nvi;
    }
  }

  const newVCount = srcOrigList.length;
  const copyAttr = (attr) => {
    if (!attr || !attr.array) return null;
    const s = attr.itemSize || 3;
    const src = attr.array;
    const dst = new Float32Array(newVCount * s);
    for (let i = 0; i < newVCount; i++) {
      const si = srcOrigList[i] * s;
      const di = i * s;
      for (let j = 0; j < s; j++) dst[di + j] = src[si + j];
    }
    return dst;
  };

  const posNew = copyAttr(geo.attributes.position);
  const norNew = copyAttr(geo.attributes.normal);
  const colNew = copyAttr(geo.attributes.color);
  const uv1New = copyAttr(geo.attributes.uv1);
  const skinIdxNew = copyAttr(geo.attributes.skinIndex);
  const skinWtNew = copyAttr(geo.attributes.skinWeight);

  if (posNew) geo.setAttribute('position', posNew, 3);
  if (norNew) geo.setAttribute('normal', norNew, 3);
  geo.setAttribute('uv', new Float32Array(newUvList), 2);
  if (uv1New) geo.setAttribute('uv1', uv1New, 2);
  if (colNew) geo.setAttribute('color', colNew, geo.attributes.color.itemSize);
  if (skinIdxNew) geo.setAttribute('skinIndex', skinIdxNew, 4);
  if (skinWtNew) geo.setAttribute('skinWeight', skinWtNew, 4);
  geo.setIndex(newVCount <= 65535 ? new Uint16Array(newIndices) : newIndices);
  geo.boundingBox = null;
  geo.boundingSphere = null;
  _triCache.delete(geo);
  return true;
}

/**
 * Construye o reutiliza el mapa de caché geométrico/UV de triángulos y propiedad de píxeles.
 */
export function ensurePixelTriOwner(entry, texW, texH) {
  if (!entry || !entry.uvArr || texW <= 0 || texH <= 0) return null;
  if (entry.pixelTriOwner && entry.ownerW === texW && entry.ownerH === texH) {
    return entry.pixelTriOwner;
  }
  const { tris, idx, uvArr } = entry;
  const pixelTriOwner = new Int32Array(texW * texH).fill(-1);
  for (let t = 0; t < tris; t++) {
    const t3 = t * 3;
    const ia = (idx ? idx[t3] : t3) * 2;
    const ib = (idx ? idx[t3 + 1] : t3 + 1) * 2;
    const ic = (idx ? idx[t3 + 2] : t3 + 2) * 2;
    const ua = uvArr[ia], va = uvArr[ia + 1];
    const ub = uvArr[ib], vb = uvArr[ib + 1];
    const uc = uvArr[ic], vc = uvArr[ic + 1];
    const u0x = ub - ua, u0y = vb - va;
    const u1x = uc - ua, u1y = vc - va;
    const det = u0x * u1y - u1x * u0y;
    if (Math.abs(det) < 1e-10) continue;
    const invDet = 1 / det;

    const minU = Math.min(ua, ub, uc);
    const maxU = Math.max(ua, ub, uc);
    const minV = Math.min(va, vb, vc);
    const maxV = Math.max(va, vb, vc);

    const x0 = Math.max(0, Math.floor(minU * texW) - 1);
    const x1 = Math.min(texW - 1, Math.ceil(maxU * texW) + 1);
    const y0 = Math.max(0, Math.floor(minV * texH) - 1);
    const y1 = Math.min(texH - 1, Math.ceil(maxV * texH) + 1);

    for (let py = y0; py <= y1; py++) {
      const pv = (py + 0.5) / texH;
      const rowOff = py * texW;
      for (let px = x0; px <= x1; px++) {
        const pu = (px + 0.5) / texW;
        const dx = pu - ua, dy = pv - va;
        const w1 = (dx * u1y - u1x * dy) * invDet;
        const w2 = (u0x * dy - dx * u0y) * invDet;
        const w0 = 1 - w1 - w2;
        if (w0 >= -0.02 && w1 >= -0.02 && w2 >= -0.02) {
          pixelTriOwner[rowOff + px] = t;
        }
      }
    }
  }
  entry.pixelTriOwner = pixelTriOwner;
  entry.ownerW = texW;
  entry.ownerH = texH;
  return pixelTriOwner;
}

export function buildSpatialGrid(tris, triAabb, minX, minY, minZ, maxX, maxY, maxZ) {
  if (tris <= 24) return null;
  const g = tris >= 2000 ? 16 : tris >= 64 ? 10 : 4;
  const pad = 1e-4;
  const gx0 = minX - pad, gy0 = minY - pad, gz0 = minZ - pad;
  const sx = Math.max(1e-4, (maxX + pad) - gx0);
  const sy = Math.max(1e-4, (maxY + pad) - gy0);
  const sz = Math.max(1e-4, (maxZ + pad) - gz0);
  const invX = g / sx, invY = g / sy, invZ = g / sz;
  const g2 = g * g;
  const totalCells = g * g2;
  const counts = new Int32Array(totalCells);
  let totalRefs = 0;

  for (let t = 0; t < tris; t++) {
    const b6 = t * 6;
    let cx0 = Math.floor((triAabb[b6] - gx0) * invX);
    let cy0 = Math.floor((triAabb[b6 + 1] - gy0) * invY);
    let cz0 = Math.floor((triAabb[b6 + 2] - gz0) * invZ);
    let cx1 = Math.floor((triAabb[b6 + 3] - gx0) * invX);
    let cy1 = Math.floor((triAabb[b6 + 4] - gy0) * invY);
    let cz1 = Math.floor((triAabb[b6 + 5] - gz0) * invZ);
    if (cx0 < 0) cx0 = 0; else if (cx0 >= g) cx0 = g - 1;
    if (cy0 < 0) cy0 = 0; else if (cy0 >= g) cy0 = g - 1;
    if (cz0 < 0) cz0 = 0; else if (cz0 >= g) cz0 = g - 1;
    if (cx1 < 0) cx1 = 0; else if (cx1 >= g) cx1 = g - 1;
    if (cy1 < 0) cy1 = 0; else if (cy1 >= g) cy1 = g - 1;
    if (cz1 < 0) cz1 = 0; else if (cz1 >= g) cz1 = g - 1;

    for (let z = cz0; z <= cz1; z++) {
      const zOff = z * g2;
      for (let y = cy0; y <= cy1; y++) {
        const yOff = zOff + y * g;
        for (let x = cx0; x <= cx1; x++) {
          counts[yOff + x]++;
          totalRefs++;
        }
      }
    }
  }

  const cellStarts = new Int32Array(totalCells + 1);
  for (let i = 0; i < totalCells; i++) {
    cellStarts[i + 1] = cellStarts[i] + counts[i];
  }
  const writeCursor = cellStarts.slice(0, totalCells);
  const cellTris = new Int32Array(totalRefs);

  for (let t = 0; t < tris; t++) {
    const b6 = t * 6;
    let cx0 = Math.floor((triAabb[b6] - gx0) * invX);
    let cy0 = Math.floor((triAabb[b6 + 1] - gy0) * invY);
    let cz0 = Math.floor((triAabb[b6 + 2] - gz0) * invZ);
    let cx1 = Math.floor((triAabb[b6 + 3] - gx0) * invX);
    let cy1 = Math.floor((triAabb[b6 + 4] - gy0) * invY);
    let cz1 = Math.floor((triAabb[b6 + 5] - gz0) * invZ);
    if (cx0 < 0) cx0 = 0; else if (cx0 >= g) cx0 = g - 1;
    if (cy0 < 0) cy0 = 0; else if (cy0 >= g) cy0 = g - 1;
    if (cz0 < 0) cz0 = 0; else if (cz0 >= g) cz0 = g - 1;
    if (cx1 < 0) cx1 = 0; else if (cx1 >= g) cx1 = g - 1;
    if (cy1 < 0) cy1 = 0; else if (cy1 >= g) cy1 = g - 1;
    if (cz1 < 0) cz1 = 0; else if (cz1 >= g) cz1 = g - 1;

    for (let z = cz0; z <= cz1; z++) {
      const zOff = z * g2;
      for (let y = cy0; y <= cy1; y++) {
        const yOff = zOff + y * g;
        for (let x = cx0; x <= cx1; x++) {
          const ci = yOff + x;
          cellTris[writeCursor[ci]++] = t;
        }
      }
    }
  }

  return {
    g,
    g2,
    minX: gx0,
    minY: gy0,
    minZ: gz0,
    maxX: gx0 + sx,
    maxY: gy0 + sy,
    maxZ: gz0 + sz,
    cellX: sx / g,
    cellY: sy / g,
    cellZ: sz / g,
    invX,
    invY,
    invZ,
    cellStarts,
    cellTris,
  };
}

/**
 * Construye o reutiliza el mapa de caché geométrico/UV de triángulos y cuadrícula espacial 3D.
 */
export function getPaintTriData(mesh, texW = 0, texH = 0, needOwner = false) {
  const geo = mesh?.geometry;
  if (!geo || !geo.attributes || !geo.attributes.position) return null;
  const posAttr = geo.attributes.position;
  const norAttr = geo.attributes.normal || null;
  const uvAttr = geo.attributes.uv || null;
  const idxAttr = geo.index || null;

  const posVer = posAttr.version ?? 0;
  const uvVer = uvAttr ? (uvAttr.version ?? 0) : -1;
  const idxVer = idxAttr ? (idxAttr.version ?? 0) : -1;

  // Para mallas con esqueleto deformables, calculamos posiciones locales deformadas al vuelo
  const isDynamicSkin = Boolean(mesh.isSkinnedMesh && mesh.skeleton);
  let entry = !isDynamicSkin ? _triCache.get(geo) : null;

  if (
    entry &&
    entry.posVer === posVer &&
    entry.uvVer === uvVer &&
    entry.idxVer === idxVer
  ) {
    if (needOwner && texW > 0 && texH > 0) {
      ensurePixelTriOwner(entry, texW, texH);
    }
    return entry;
  }

  const posCount = posAttr.count;
  let posArr = posAttr.array;
  const norArr = norAttr ? norAttr.array : null;

  if (isDynamicSkin) {
    const deformedWorld = new Float32Array(posCount * 3);
    mesh.computeSkinnedWorld(deformedWorld, posCount);
    _invMat.copyInverse(mesh.matrixWorld);
    const inv = _invMat.elements;
    const localDef = new Float32Array(posCount * 3);
    for (let i = 0; i < posCount; i++) {
      const o = i * 3;
      const wx = deformedWorld[o], wy = deformedWorld[o + 1], wz = deformedWorld[o + 2];
      localDef[o] = inv[0] * wx + inv[4] * wy + inv[8] * wz + inv[12];
      localDef[o + 1] = inv[1] * wx + inv[5] * wy + inv[9] * wz + inv[13];
      localDef[o + 2] = inv[2] * wx + inv[6] * wy + inv[10] * wz + inv[14];
    }
    posArr = localDef;
  }

  const idx = idxAttr ? idxAttr.array : null;
  const tris = idx ? (idx.length / 3) | 0 : (posCount / 3) | 0;
  const uvArr = uvAttr ? uvAttr.array : null;

  const triAabb = new Float32Array(tris * 6);
  const triFaceNormal = new Float32Array(tris * 3);
  const triUvData = uvArr ? new Float32Array(tris * 11) : null;
  const triUvValid = uvArr ? new Uint8Array(tris) : null;

  let gMinX = Infinity, gMinY = Infinity, gMinZ = Infinity;
  let gMaxX = -Infinity, gMaxY = -Infinity, gMaxZ = -Infinity;

  for (let t = 0; t < tris; t++) {
    const t3 = t * 3;
    const ia = idx ? idx[t3] : t3;
    const ib = idx ? idx[t3 + 1] : t3 + 1;
    const ic = idx ? idx[t3 + 2] : t3 + 2;
    const pa = ia * 3, pb = ib * 3, pc = ic * 3;
    const ax = posArr[pa], ay = posArr[pa + 1], az = posArr[pa + 2];
    const bx = posArr[pb], by = posArr[pb + 1], bz = posArr[pb + 2];
    const cx = posArr[pc], cy = posArr[pc + 1], cz = posArr[pc + 2];

    const tMinX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx);
    const tMinY = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy);
    const tMinZ = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz);
    const tMaxX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
    const tMaxY = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy);
    const tMaxZ = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);

    const b6 = t * 6;
    triAabb[b6] = tMinX;
    triAabb[b6 + 1] = tMinY;
    triAabb[b6 + 2] = tMinZ;
    triAabb[b6 + 3] = tMaxX;
    triAabb[b6 + 4] = tMaxY;
    triAabb[b6 + 5] = tMaxZ;

    if (tMinX < gMinX) gMinX = tMinX;
    if (tMinY < gMinY) gMinY = tMinY;
    if (tMinZ < gMinZ) gMinZ = tMinZ;
    if (tMaxX > gMaxX) gMaxX = tMaxX;
    if (tMaxY > gMaxY) gMaxY = tMaxY;
    if (tMaxZ > gMaxZ) gMaxZ = tMaxZ;

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    let fnx = e1y * e2z - e1z * e2y;
    let fny = e1z * e2x - e1x * e2z;
    let fnz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(fnx, fny, fnz) || 1;
    fnx /= len; fny /= len; fnz /= len;
    triFaceNormal[t3] = fnx;
    triFaceNormal[t3 + 1] = fny;
    triFaceNormal[t3 + 2] = fnz;

    if (uvArr) {
      const uva = ia * 2, uvb = ib * 2, uvc = ic * 2;
      const ua = uvArr[uva], va = uvArr[uva + 1];
      const ub = uvArr[uvb], vb = uvArr[uvb + 1];
      const uc = uvArr[uvc], vc = uvArr[uvc + 1];
      const u0x = ub - ua, u0y = vb - va;
      const u1x = uc - ua, u1y = vc - va;
      const det = u0x * u1y - u1x * u0y;
      if (Math.abs(det) >= 1e-10) {
        triUvValid[t] = 1;
        const uo = t * 11;
        triUvData[uo] = ua;
        triUvData[uo + 1] = va;
        triUvData[uo + 2] = u0x;
        triUvData[uo + 3] = u0y;
        triUvData[uo + 4] = u1x;
        triUvData[uo + 5] = u1y;
        triUvData[uo + 6] = 1 / det;
        triUvData[uo + 7] = ua < ub ? (ua < uc ? ua : uc) : (ub < uc ? ub : uc);
        triUvData[uo + 8] = ua > ub ? (ua > uc ? ua : uc) : (ub > uc ? ub : uc);
        triUvData[uo + 9] = va < vb ? (va < vc ? va : vc) : (vb < vc ? vb : vc);
        triUvData[uo + 10] = va > vb ? (va > vc ? va : vc) : (vb > vc ? vb : vc);
      }
    }
  }

  const grid = tris > 0 && Number.isFinite(gMinX)
    ? buildSpatialGrid(tris, triAabb, gMinX, gMinY, gMinZ, gMaxX, gMaxY, gMaxZ)
    : null;

  entry = {
    posVer,
    uvVer,
    idxVer,
    tris,
    idx,
    posArr,
    norArr,
    uvArr,
    triAabb,
    triFaceNormal,
    triUvData,
    triUvValid,
    grid,
    pixelTriOwner: null,
    ownerW: 0,
    ownerH: 0,
  };
  if (needOwner && uvArr && texW > 0 && texH > 0) {
    ensurePixelTriOwner(entry, texW, texH);
  }
  if (!isDynamicSkin) _triCache.set(geo, entry);
  return entry;
}

export function readTextureRgbaBytes(tex) {
  if (!tex) return null;
  if (!tex.compressed && Array.isArray(tex.mipmaps) && tex.mipmaps[0]?.data) {
    const m = tex.mipmaps[0];
    return { width: m.width, height: m.height, data: new Uint8Array(m.data) };
  }
  const img = tex.image;
  if (!img || typeof document === 'undefined') return null;
  const w = img.naturalWidth || img.videoWidth || img.width || 0;
  const h = img.naturalHeight || img.videoHeight || img.height || 0;
  if (!w || !h) return null;
  try {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d');
    if (!ctx) return null;
    if (tex.flipY !== false) {
      ctx.translate(0, h);
      ctx.scale(1, -1);
    }
    ctx.drawImage(img, 0, 0, w, h);
    const id = ctx.getImageData(0, 0, w, h);
    return { width: w, height: h, data: new Uint8Array(id.data.buffer.slice(0)) };
  } catch (_) {
    return null;
  }
}
