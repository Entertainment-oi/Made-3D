import { Mat4 } from '../math/Mat4.js';
import { Texture } from '../textures/Texture.js';
import { parseHexColor, rgbToHex, wrapUnit } from './colorUtils.js';

const _invMat = new Mat4();
export const _triCache = new WeakMap();

export const GUTTER_RADIUS = 6;

export function getMeshPrimaryMaterial(mesh) {
  if (!mesh || !mesh.material) return null;
  return Array.isArray(mesh.material) ? (mesh.material.find(Boolean) || null) : mesh.material;
}

export function getMeshUvAttribute(mesh, geo = mesh?.geometry) {
  if (!geo || !geo.attributes) return null;
  const mat = getMeshPrimaryMaterial(mesh);
  if (mat?.map?.texCoord === 1 && geo.attributes.uv1) {
    return geo.attributes.uv1;
  }
  return geo.attributes.uv || null;
}

function hasNonIdentityUvTransform(tex) {
  if (!tex) return false;
  const rx = tex.repeat?.x ?? 1;
  const ry = tex.repeat?.y ?? 1;
  const ox = tex.offset?.x ?? 0;
  const oy = tex.offset?.y ?? 0;
  const rot = tex.rotation || 0;
  return Math.abs(rx - 1) > 1e-5 || Math.abs(ry - 1) > 1e-5 ||
    Math.abs(ox) > 1e-5 || Math.abs(oy) > 1e-5 || Math.abs(rot) > 1e-5;
}

function getUvSourceSignature(tex, uvAttr) {
  const tc = tex?.texCoord === 1 ? 1 : 0;
  const name = uvAttr === null ? 'none' : (tc === 1 ? 'uv1' : 'uv');
  if (!tex || !hasNonIdentityUvTransform(tex)) return `${name}|id`;
  const rx = (tex.repeat?.x ?? 1).toFixed(5);
  const ry = (tex.repeat?.y ?? 1).toFixed(5);
  const ox = (tex.offset?.x ?? 0).toFixed(5);
  const oy = (tex.offset?.y ?? 0).toFixed(5);
  const cx = (tex.center?.x ?? 0).toFixed(5);
  const cy = (tex.center?.y ?? 0).toFixed(5);
  const rot = (tex.rotation || 0).toFixed(5);
  return `${name}|${rx},${ry},${ox},${oy},${cx},${cy},${rot}`;
}

/**
 * Detecta si la geometría carece de UVs válidas, salen de rango o tienen solapamientos reales.
 */
export function hasOverlappingOrMissingUVs(geo, texCoord = 0) {
  if (!geo || !geo.attributes || !geo.attributes.position) return false;
  const uvAttr = (texCoord === 1 && geo.attributes.uv1) ? geo.attributes.uv1 : geo.attributes.uv;
  if (!uvAttr || uvAttr.count < 3) return true;

  const posAttr = geo.attributes.position;
  const pos = posAttr.array;
  const idx = geo.index ? geo.index.array : null;
  const tris = idx ? (idx.length / 3) | 0 : (posAttr.count / 3) | 0;
  if (!tris) return true;

  const uv = uvAttr.array;
  let totalArea = 0;
  let collapsedUvTris = 0;

  for (let t = 0; t < tris; t++) {
    const t3 = t * 3;
    const ia = idx ? idx[t3] : t3;
    const ib = idx ? idx[t3 + 1] : t3 + 1;
    const ic = idx ? idx[t3 + 2] : t3 + 2;
    const ua = uv[ia * 2], va = uv[ia * 2 + 1];
    const ub = uv[ib * 2], vb = uv[ib * 2 + 1];
    const uc = uv[ic * 2], vc = uv[ic * 2 + 1];

    if (
      !Number.isFinite(ua) || !Number.isFinite(va) ||
      !Number.isFinite(ub) || !Number.isFinite(vb) ||
      !Number.isFinite(uc) || !Number.isFinite(vc)
    ) {
      return true;
    }
    if (
      ua < -0.02 || ua > 1.02 || va < -0.02 || va > 1.02 ||
      ub < -0.02 || ub > 1.02 || vb < -0.02 || vb > 1.02 ||
      uc < -0.02 || uc > 1.02 || vc < -0.02 || vc > 1.02
    ) {
      return true;
    }

    const areaUv = Math.abs((ub - ua) * (vc - va) - (uc - ua) * (vb - va)) * 0.5;
    totalArea += areaUv;

    if (areaUv < 1e-9) {
      const pa = ia * 3, pb = ib * 3, pc = ic * 3;
      const e1x = pos[pb] - pos[pa], e1y = pos[pb + 1] - pos[pa + 1], e1z = pos[pb + 2] - pos[pa + 2];
      const e2x = pos[pc] - pos[pa], e2y = pos[pc + 1] - pos[pa + 1], e2z = pos[pc + 2] - pos[pa + 2];
      const cx = e1y * e2z - e1z * e2y;
      const cy = e1z * e2x - e1x * e2z;
      const cz = e1x * e2y - e1y * e2x;
      if (cx * cx + cy * cy + cz * cz > 1e-16) {
        collapsedUvTris++;
      }
    }
  }

  if (totalArea < 1e-5) return true;
  if (totalArea > 1.08) return true;
  if (collapsedUvTris > Math.max(2, Math.floor(tris * 0.05))) return true;

  // Comprobación rápida de solapamiento interior estricto en cuadrícula 128x128
  const gridN = 128;
  const occ = new Int32Array(gridN * gridN).fill(-1);
  let overlapCount = 0;

  for (let t = 0; t < tris; t++) {
    const t3 = t * 3;
    const ia = (idx ? idx[t3] : t3) * 2;
    const ib = (idx ? idx[t3 + 1] : t3 + 1) * 2;
    const ic = (idx ? idx[t3 + 2] : t3 + 2) * 2;
    const ua = uv[ia], va = uv[ia + 1];
    const ub = uv[ib], vb = uv[ib + 1];
    const uc = uv[ic], vc = uv[ic + 1];
    const u0x = ub - ua, u0y = vb - va;
    const u1x = uc - ua, u1y = vc - va;
    const det = u0x * u1y - u1x * u0y;
    if (Math.abs(det) < 1e-8) continue;
    const invDet = 1 / det;

    const minU = Math.min(ua, ub, uc), maxU = Math.max(ua, ub, uc);
    const minV = Math.min(va, vb, vc), maxV = Math.max(va, vb, vc);
    const x0 = Math.max(0, Math.floor(minU * gridN));
    const x1 = Math.min(gridN - 1, Math.floor(maxU * gridN));
    const y0 = Math.max(0, Math.floor(minV * gridN));
    const y1 = Math.min(gridN - 1, Math.floor(maxV * gridN));

    for (let py = y0; py <= y1; py++) {
      const pv = (py + 0.5) / gridN;
      const dy = pv - va;
      const row = py * gridN;
      for (let px = x0; px <= x1; px++) {
        const pu = (px + 0.5) / gridN;
        const dx = pu - ua;
        const w1 = (dx * u1y - u1x * dy) * invDet;
        const w2 = (u0x * dy - dx * u0y) * invDet;
        const w0 = 1 - w1 - w2;
        if (w0 > 0.06 && w1 > 0.06 && w2 > 0.06) {
          const cell = row + px;
          const prev = occ[cell];
          if (prev !== -1 && prev !== t) {
            overlapCount++;
            if (overlapCount > 2) return true;
          } else {
            occ[cell] = t;
          }
        }
      }
    }
  }

  return false;
}

function edgeKeyPair(a, b) {
  return a < b ? a * 4294967296 + b : b * 4294967296 + a;
}

export function buildWeldedTopology(geo, pos, vCount, idx, tris) {
  const bb = geo.getBoundingBox();
  const dx = bb ? bb.max.x - bb.min.x : 1;
  const dy = bb ? bb.max.y - bb.min.y : 1;
  const dz = bb ? bb.max.z - bb.min.z : 1;
  const diag = Math.hypot(dx, dy, dz) || 1;
  const eps = Math.max(1e-6, diag * 1e-5);
  const invEps = 1 / eps;

  const map = new Map();
  const weldOf = new Int32Array(vCount);
  const wVerts = [];

  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const x = pos[o], y = pos[o + 1], z = pos[o + 2];
    const key = `${Math.round(x * invEps)},${Math.round(y * invEps)},${Math.round(z * invEps)}`;
    let w = map.get(key);
    if (w === undefined) {
      w = (wVerts.length / 3) | 0;
      map.set(key, w);
      wVerts.push(x, y, z);
    }
    weldOf[i] = w;
  }

  const triWeld = new Int32Array(tris * 3);
  const triNormals = new Float64Array(tris * 3);
  const triAreas = new Float64Array(tris);
  const edgeMap = new Map();
  const edges = [];
  const triEdges = new Int32Array(tris * 3);

  for (let t = 0; t < tris; t++) {
    const t3 = t * 3;
    const ia = idx ? idx[t3] : t3;
    const ib = idx ? idx[t3 + 1] : t3 + 1;
    const ic = idx ? idx[t3 + 2] : t3 + 2;
    const wa = weldOf[ia];
    const wb = weldOf[ib];
    const wc = weldOf[ic];
    triWeld[t3] = wa;
    triWeld[t3 + 1] = wb;
    triWeld[t3 + 2] = wc;

    const pa = wa * 3, pb = wb * 3, pc = wc * 3;
    const ax = wVerts[pa], ay = wVerts[pa + 1], az = wVerts[pa + 2];
    const e1x = wVerts[pb] - ax, e1y = wVerts[pb + 1] - ay, e1z = wVerts[pb + 2] - az;
    const e2x = wVerts[pc] - ax, e2y = wVerts[pc + 1] - ay, e2z = wVerts[pc + 2] - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    triAreas[t] = len * 0.5;
    if (len > 1e-12) {
      triNormals[t3] = nx / len;
      triNormals[t3 + 1] = ny / len;
      triNormals[t3 + 2] = nz / len;
    } else {
      triNormals[t3] = 0;
      triNormals[t3 + 1] = 1;
      triNormals[t3 + 2] = 0;
    }

    const vs = [wa, wb, wc];
    for (let k = 0; k < 3; k++) {
      const u = vs[k];
      const v = vs[(k + 1) % 3];
      if (u === v) {
        triEdges[t3 + k] = -1;
        continue;
      }
      const ek = edgeKeyPair(u, v);
      let ei = edgeMap.get(ek);
      if (ei === undefined) {
        ei = edges.length;
        edgeMap.set(ek, ei);
        edges.push({ a: u < v ? u : v, b: u < v ? v : u, tris: [t] });
      } else {
        edges[ei].tris.push(t);
      }
      triEdges[t3 + k] = ei;
    }
  }

  return { diag, bb, weldOf, wVerts, wCount: (wVerts.length / 3) | 0, triWeld, triNormals, triAreas, edges, triEdges };
}

function jacobiSymmetric3x3(cxx, cyy, czz, cxy, cxz, cyz) {
  const m = [
    [cxx, cxy, cxz],
    [cxy, cyy, cyz],
    [cxz, cyz, czz],
  ];
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let iter = 0; iter < 18; iter++) {
    let p = 0, q = 1;
    let best = Math.abs(m[0][1]);
    if (Math.abs(m[0][2]) > best) { best = Math.abs(m[0][2]); p = 0; q = 2; }
    if (Math.abs(m[1][2]) > best) { best = Math.abs(m[1][2]); p = 1; q = 2; }
    if (best < 1e-14) break;
    const app = m[p][p], aqq = m[q][q], apq = m[p][q];
    const tau = (aqq - app) / (2 * apq);
    const t = tau >= 0 ? 1 / (tau + Math.sqrt(1 + tau * tau)) : -1 / (-tau + Math.sqrt(1 + tau * tau));
    const c = 1 / Math.sqrt(1 + t * t);
    const s = t * c;
    m[p][p] = app - t * apq;
    m[q][q] = aqq + t * apq;
    m[p][q] = 0;
    m[q][p] = 0;
    for (let r = 0; r < 3; r++) {
      if (r !== p && r !== q) {
        const mrp = m[r][p], mrq = m[r][q];
        m[r][p] = c * mrp - s * mrq;
        m[p][r] = m[r][p];
        m[r][q] = s * mrp + c * mrq;
        m[q][r] = m[r][q];
      }
      const vrp = v[r][p], vrq = v[r][q];
      v[r][p] = c * vrp - s * vrq;
      v[r][q] = s * vrp + c * vrq;
    }
  }
  const cols = [0, 1, 2].map((i) => ({
    val: Math.max(0, m[i][i]),
    vec: [v[0][i], v[1][i], v[2][i]],
  }));
  cols.sort((a, b) => a.val - b.val);
  return cols;
}

function makeTangentBasis(nx, ny, nz) {
  let rx = 0, ry = 1, rz = 0;
  if (Math.abs(ny) > 0.85) { rx = 1; ry = 0; rz = 0; }
  // U = normalize(cross(ref, N)), V = cross(N, U) => U x V = N
  let ux = ry * nz - rz * ny;
  let uy = rz * nx - rx * nz;
  let uz = rx * ny - ry * nx;
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul; uy /= ul; uz /= ul;
  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;
  const vl = Math.hypot(vx, vy, vz) || 1;
  return {
    u: [ux, uy, uz],
    v: [vx / vl, vy / vl, vz / vl],
    n: [nx, ny, nz],
  };
}

export function commitUnwrappedUVs(geo, posAttr, idx, tris, triChart, triVertexUv) {
  const vCount = posAttr.count;
  const vertFirstChart = new Int32Array(vCount).fill(-1);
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
      const t3 = t * 3;
      for (let k = 0; k < 3; k++) {
        const vi = idx ? idx[t3 + k] : t3 + k;
        const uvOff = (t3 + k) * 2;
        uvArr[vi * 2] = triVertexUv[uvOff];
        uvArr[vi * 2 + 1] = triVertexUv[uvOff + 1];
      }
    }
    geo.setAttribute('uv', uvArr, 2);
    geo._customUnwrappedUvs = true;
    _triCache.delete(geo);
    return true;
  }

  const pairToNewVert = new Map();
  const newIndices = new Uint32Array(tris * 3);
  const srcOrigList = [];
  const newUvList = [];

  for (let t = 0; t < tris; t++) {
    const c = triChart[t];
    const t3 = t * 3;
    for (let k = 0; k < 3; k++) {
      const vi = idx ? idx[t3 + k] : t3 + k;
      const key = `${vi}_${c}`;
      let nvi = pairToNewVert.get(key);
      if (nvi === undefined) {
        nvi = srcOrigList.length;
        pairToNewVert.set(key, nvi);
        srcOrigList.push(vi);
        const uvOff = (t3 + k) * 2;
        newUvList.push(triVertexUv[uvOff], triVertexUv[uvOff + 1]);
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
  geo._customUnwrappedUvs = true;
  _triCache.delete(geo);
  return true;
}

/**
 * Estrategia A: Atlas bi-hemisférico Lambert de áreas iguales para superficies suaves y cerradas
 * (p. ej. cubo alisado convertido en esfera, esferas esculpidas, icosaedros) sin trazos del cubo original.
 */
export function tryDualHemisphereSmoothAtlas(topo, tris) {
  if (tris < 12) return null;
  const { wVerts, wCount, triWeld, triNormals, triAreas, edges } = topo;

  // Requiere malla cerrada sin bordes abiertos ni pliegues agudos
  for (let ei = 0; ei < edges.length; ei++) {
    const e = edges[ei];
    if (e.tris.length !== 2) return null;
    const a3 = e.tris[0] * 3;
    const b3 = e.tris[1] * 3;
    const dot =
      triNormals[a3] * triNormals[b3] +
      triNormals[a3 + 1] * triNormals[b3 + 1] +
      triNormals[a3 + 2] * triNormals[b3 + 2];
    if (dot < 0.35) return null;
  }

  // Centroide ponderado por área y comprobación de forma estrellada convexa
  let cx = 0, cy = 0, cz = 0, totalArea = 0;
  for (let t = 0; t < tris; t++) {
    const a = triAreas[t];
    if (a <= 1e-12) return null;
    const t3 = t * 3;
    const wa = triWeld[t3] * 3, wb = triWeld[t3 + 1] * 3, wc = triWeld[t3 + 2] * 3;
    const mx = (wVerts[wa] + wVerts[wb] + wVerts[wc]) / 3;
    const my = (wVerts[wa + 1] + wVerts[wb + 1] + wVerts[wc + 1]) / 3;
    const mz = (wVerts[wa + 2] + wVerts[wb + 2] + wVerts[wc + 2]) / 3;
    cx += mx * a; cy += my * a; cz += mz * a;
    totalArea += a;
  }
  if (totalArea <= 1e-12) return null;
  cx /= totalArea; cy /= totalArea; cz /= totalArea;

  let cxx = 0, cyy = 0, czz = 0, cxy = 0, cxz = 0, cyz = 0;
  for (let t = 0; t < tris; t++) {
    const a = triAreas[t];
    const t3 = t * 3;
    const wa = triWeld[t3] * 3, wb = triWeld[t3 + 1] * 3, wc = triWeld[t3 + 2] * 3;
    const rx = (wVerts[wa] + wVerts[wb] + wVerts[wc]) / 3 - cx;
    const ry = (wVerts[wa + 1] + wVerts[wb + 1] + wVerts[wc + 1]) / 3 - cy;
    const rz = (wVerts[wa + 2] + wVerts[wb + 2] + wVerts[wc + 2]) / 3 - cz;
    const rl = Math.hypot(rx, ry, rz);
    if (rl <= 1e-10) return null;
    const dotN = rx * triNormals[t3] + ry * triNormals[t3 + 1] + rz * triNormals[t3 + 2];
    if (dotN <= rl * 0.15) return null;

    cxx += rx * rx * a; cyy += ry * ry * a; czz += rz * rz * a;
    cxy += rx * ry * a; cxz += rx * rz * a; cyz += ry * rz * a;
  }

  const eigen = jacobiSymmetric3x3(cxx / totalArea, cyy / totalArea, czz / totalArea, cxy / totalArea, cxz / totalArea, cyz / totalArea);
  const ratio = eigen[2].val / Math.max(1e-10, eigen[0].val);
  let axis = eigen[0].vec;
  if (ratio < 1.35) {
    axis = [0, 1, 0];
  } else {
    const al = Math.hypot(axis[0], axis[1], axis[2]) || 1;
    axis = [axis[0] / al, axis[1] / al, axis[2] / al];
  }

  // Escala elipsoidal por ejes PCA para mapear formas ovaladas con densidad de texels uniforme
  const e0 = eigen[0].vec, e1 = eigen[1].vec, e2 = eigen[2].vec;
  const s0 = Math.sqrt(Math.max(1e-8, eigen[0].val));
  const s1 = Math.sqrt(Math.max(1e-8, eigen[1].val));
  const s2 = Math.sqrt(Math.max(1e-8, eigen[2].val));
  const useEllipsoidNorm = ratio >= 1.25;

  const vertDir = new Float64Array(wCount * 3);
  for (let wi = 0; wi < wCount; wi++) {
    const o = wi * 3;
    const dx = wVerts[o] - cx;
    const dy = wVerts[o + 1] - cy;
    const dz = wVerts[o + 2] - cz;
    let nx, ny, nz;
    if (useEllipsoidNorm) {
      const p0 = (dx * e0[0] + dy * e0[1] + dz * e0[2]) / s0;
      const p1 = (dx * e1[0] + dy * e1[1] + dz * e1[2]) / s1;
      const p2 = (dx * e2[0] + dy * e2[1] + dz * e2[2]) / s2;
      nx = p0 * e0[0] + p1 * e1[0] + p2 * e2[0];
      ny = p0 * e0[1] + p1 * e1[1] + p2 * e2[1];
      nz = p0 * e0[2] + p1 * e1[2] + p2 * e2[2];
    } else {
      nx = dx; ny = dy; nz = dz;
    }
    const nl = Math.hypot(nx, ny, nz) || 1;
    vertDir[o] = nx / nl;
    vertDir[o + 1] = ny / nl;
    vertDir[o + 2] = nz / nl;
  }

  const triChart = new Int32Array(tris);
  let count0 = 0, count1 = 0;
  for (let t = 0; t < tris; t++) {
    const t3 = t * 3;
    const wa = triWeld[t3] * 3, wb = triWeld[t3 + 1] * 3, wc = triWeld[t3 + 2] * 3;
    const mx = (wVerts[wa] + wVerts[wb] + wVerts[wc]) / 3 - cx;
    const my = (wVerts[wa + 1] + wVerts[wb + 1] + wVerts[wc + 1]) / 3 - cy;
    const mz = (wVerts[wa + 2] + wVerts[wb + 2] + wVerts[wc + 2]) / 3 - cz;
    const side = mx * axis[0] + my * axis[1] + mz * axis[2];
    if (side >= 0) { triChart[t] = 0; count0++; }
    else { triChart[t] = 1; count1++; }
  }
  if (!count0 || !count1) return null;

  const base = makeTangentBasis(axis[0], axis[1], axis[2]);
  const basisFor = [
    { u: base.u, v: base.v, w: base.n },
    { u: [-base.u[0], -base.u[1], -base.u[2]], v: base.v, w: [-base.n[0], -base.n[1], -base.n[2]] },
  ];

  const rawUv = new Float64Array(tris * 6);
  const maxR = [0, 0];

  for (let t = 0; t < tris; t++) {
    const c = triChart[t];
    const b = basisFor[c];
    const t3 = t * 3;
    for (let k = 0; k < 3; k++) {
      const wo = triWeld[t3 + k] * 3;
      const dx = vertDir[wo], dy = vertDir[wo + 1], dz = vertDir[wo + 2];
      const x = dx * b.u[0] + dy * b.u[1] + dz * b.u[2];
      const y = dx * b.v[0] + dy * b.v[1] + dz * b.v[2];
      const z = Math.max(-0.999, Math.min(1, dx * b.w[0] + dy * b.w[1] + dz * b.w[2]));
      if (z < -0.65) return null;

      const rHoriz = Math.hypot(x, y);
      const rDisk = Math.sqrt(Math.max(0, 1 - z));
      const lu = rHoriz > 1e-8 ? (x / rHoriz) * rDisk : 0;
      const lv = rHoriz > 1e-8 ? (y / rHoriz) * rDisk : 0;
      const outOff = (t3 + k) * 2;
      rawUv[outOff] = lu;
      rawUv[outOff + 1] = lv;
      const rMag = Math.hypot(lu, lv);
      if (rMag > maxR[c]) maxR[c] = rMag;
    }

    // Verificar orientación CCW positiva en 2D para evitar pliegues cerca del ecuador
    const u0 = rawUv[t3 * 2], v0 = rawUv[t3 * 2 + 1];
    const u1 = rawUv[(t3 + 1) * 2], v1 = rawUv[(t3 + 1) * 2 + 1];
    const u2 = rawUv[(t3 + 2) * 2], v2 = rawUv[(t3 + 2) * 2 + 1];
    const det = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
    if (det <= 1e-9) return null;
  }

  // Empacar ambos discos en diagonal en [0.025..0.975] maximizando la resolución de texels
  // Distancia entre centros (0.28, 0.72) y (0.72, 0.28) es 0.6222 -> radio 0.255 deja ~0.112 de margen
  const diskRadius = 0.255;
  const centers = [
    [0.28, 0.72],
    [0.72, 0.28],
  ];
  const triVertexUv = new Float32Array(tris * 6);
  const sharedR = Math.max(1e-4, maxR[0], maxR[1]);
  const scale = diskRadius / sharedR;

  for (let t = 0; t < tris; t++) {
    const c = triChart[t];
    const [cxUv, cyUv] = centers[c];
    const t3 = t * 3;
    for (let k = 0; k < 3; k++) {
      const o = (t3 + k) * 2;
      triVertexUv[o] = cxUv + rawUv[o] * scale;
      triVertexUv[o + 1] = cyUv + rawUv[o + 1] * scale;
    }
  }

  return { triChart, triVertexUv };
}

function segmentsIntersect2D(ax, ay, bx, by, cx, cy, dx, dy) {
  const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  if ((d1 > 1e-10 && d2 > 1e-10) || (d1 < -1e-10 && d2 < -1e-10)) return false;
  const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  if ((d3 > 1e-10 && d4 > 1e-10) || (d3 < -1e-10 && d4 < -1e-10)) return false;
  return (d1 * d2 < -1e-14) && (d3 * d4 < -1e-14);
}

function pointStrictlyInTri2D(px, py, ax, ay, bx, by, cx, cy) {
  const c0 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  const c1 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
  const c2 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
  return c0 > 1e-10 && c1 > 1e-10 && c2 > 1e-10;
}

function trianglesOverlap2D(a0x, a0y, a1x, a1y, a2x, a2y, b0x, b0y, b1x, b1y, b2x, b2y) {
  const aMinX = Math.min(a0x, a1x, a2x), aMaxX = Math.max(a0x, a1x, a2x);
  const bMinX = Math.min(b0x, b1x, b2x), bMaxX = Math.max(b0x, b1x, b2x);
  if (aMaxX <= bMinX || bMaxX <= aMinX) return false;
  const aMinY = Math.min(a0y, a1y, a2y), aMaxY = Math.max(a0y, a1y, a2y);
  const bMinY = Math.min(b0y, b1y, b2y), bMaxY = Math.max(b0y, b1y, b2y);
  if (aMaxY <= bMinY || bMaxY <= aMinY) return false;

  const amx = (a0x + a1x + a2x) / 3, amy = (a0y + a1y + a2y) / 3;
  if (pointStrictlyInTri2D(amx, amy, b0x, b0y, b1x, b1y, b2x, b2y)) return true;
  const bmx = (b0x + b1x + b2x) / 3, bmy = (b0y + b1y + b2y) / 3;
  if (pointStrictlyInTri2D(bmx, bmy, a0x, a0y, a1x, a1y, a2x, a2y)) return true;

  const ae = [[a0x, a0y, a1x, a1y], [a1x, a1y, a2x, a2y], [a2x, a2y, a0x, a0y]];
  const be = [[b0x, b0y, b1x, b1y], [b1x, b1y, b2x, b2y], [b2x, b2y, b0x, b0y]];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      if (segmentsIntersect2D(
        ae[i][0], ae[i][1], ae[i][2], ae[i][3],
        be[j][0], be[j][1], be[j][2], be[j][3]
      )) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Estrategia B: Segmentación por islas conectadas de normales, proyección tangente PCA que conserva
 * proporciones reales, relajación laplaciana segura contra pliegues y empaquetado óptimo por estantes.
 */
export function buildChartedAtlas(topo, tris) {
  const { wVerts, triWeld, triNormals, triAreas, edges, triEdges } = topo;

  const triOrder = Array.from({ length: tris }, (_, i) => i);
  triOrder.sort((a, b) => triAreas[b] - triAreas[a]);

  const triChart = new Int32Array(tris).fill(-1);
  const charts = [];

  for (let oi = 0; oi < triOrder.length; oi++) {
    const seed = triOrder[oi];
    if (triChart[seed] !== -1) continue;

    const cid = charts.length;
    const s3 = seed * 3;
    const snx = triNormals[s3], sny = triNormals[s3 + 1], snz = triNormals[s3 + 2];
    const basis = makeTangentBasis(snx, sny, snz);
    const seedArea = Math.max(1e-12, triAreas[seed]);

    let sumNx = snx * seedArea, sumNy = sny * seedArea, sumNz = snz * seedArea;
    const projCache = new Map();
    const getProj = (wi) => {
      let uv = projCache.get(wi);
      if (!uv) {
        const o = wi * 3;
        const px = wVerts[o], py = wVerts[o + 1], pz = wVerts[o + 2];
        uv = [
          px * basis.u[0] + py * basis.u[1] + pz * basis.u[2],
          px * basis.v[0] + py * basis.v[1] + pz * basis.v[2],
        ];
        projCache.set(wi, uv);
      }
      return uv;
    };

    const chartTris = [seed];
    triChart[seed] = cid;
    const sVerts = [triWeld[s3], triWeld[s3 + 1], triWeld[s3 + 2]];
    const s0 = getProj(sVerts[0]), s1 = getProj(sVerts[1]), s2 = getProj(sVerts[2]);
    const chartTriCoords = [[s0[0], s0[1], s1[0], s1[1], s2[0], s2[1]]];

    const queue = [seed];
    let qHead = 0;

    while (qHead < queue.length && chartTris.length < 384) {
      const curT = queue[qHead++];
      const cur3 = curT * 3;
      const cnx = triNormals[cur3], cny = triNormals[cur3 + 1], cnz = triNormals[cur3 + 2];
      const nLen = Math.hypot(sumNx, sumNy, sumNz) || 1;
      const avgNx = sumNx / nLen, avgNy = sumNy / nLen, avgNz = sumNz / nLen;

      for (let k = 0; k < 3; k++) {
        const ei = triEdges[cur3 + k];
        if (ei < 0) continue;
        const e = edges[ei];
        for (let ni = 0; ni < e.tris.length; ni++) {
          const nt = e.tris[ni];
          if (triChart[nt] !== -1) continue;
          const nt3 = nt * 3;
          const nnx = triNormals[nt3], nny = triNormals[nt3 + 1], nnz = triNormals[nt3 + 2];

          // Quebrar en aristas duras (> ~73°) y evitar que la isla se doble sobre sí misma (> ~77°)
          if (cnx * nnx + cny * nny + cnz * nnz < 0.28) continue;
          if (avgNx * nnx + avgNy * nny + avgNz * nnz < 0.22) continue;

          const wa = triWeld[nt3], wb = triWeld[nt3 + 1], wc = triWeld[nt3 + 2];
          const p0 = getProj(wa), p1 = getProj(wb), p2 = getProj(wc);
          const det2 = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1]);
          const areaN = Math.max(1e-12, triAreas[nt]);
          if (det2 <= areaN * 0.28) continue;

          // Evitar auto-solapamiento dentro de la misma isla curva
          let overlaps = false;
          for (let ci = 0; ci < chartTriCoords.length; ci++) {
            const ct = chartTriCoords[ci];
            if (trianglesOverlap2D(
              p0[0], p0[1], p1[0], p1[1], p2[0], p2[1],
              ct[0], ct[1], ct[2], ct[3], ct[4], ct[5]
            )) {
              overlaps = true;
              break;
            }
          }
          if (overlaps) continue;

          triChart[nt] = cid;
          chartTris.push(nt);
          chartTriCoords.push([p0[0], p0[1], p1[0], p1[1], p2[0], p2[1]]);
          sumNx += nnx * areaN;
          sumNy += nny * areaN;
          sumNz += nnz * areaN;
          queue.push(nt);
        }
      }
    }

    charts.push({
      cid,
      tris: chartTris,
      seedBasis: basis,
      avgNormal: [sumNx, sumNy, sumNz],
    });
  }

  // Proyectar cada isla en su mejor marco tangente + relajación laplaciana interior + rotación OBB mínima
  const chartLayouts = new Array(charts.length);

  for (let c = 0; c < charts.length; c++) {
    const ch = charts[c];
    const cTris = ch.tris;
    const nLen = Math.hypot(ch.avgNormal[0], ch.avgNormal[1], ch.avgNormal[2]);
    const avgBasis = nLen > 1e-10
      ? makeTangentBasis(ch.avgNormal[0] / nLen, ch.avgNormal[1] / nLen, ch.avgNormal[2] / nLen)
      : ch.seedBasis;

    const projectWithBasis = (basis) => {
      const uvMap = new Map();
      let minDet = Infinity;
      for (let ti = 0; ti < cTris.length; ti++) {
        const t = cTris[ti];
        const t3 = t * 3;
        const pts = [];
        for (let k = 0; k < 3; k++) {
          const wi = triWeld[t3 + k];
          let uv = uvMap.get(wi);
          if (!uv) {
            const o = wi * 3;
            const px = wVerts[o], py = wVerts[o + 1], pz = wVerts[o + 2];
            uv = [
              px * basis.u[0] + py * basis.u[1] + pz * basis.u[2],
              px * basis.v[0] + py * basis.v[1] + pz * basis.v[2],
            ];
            uvMap.set(wi, uv);
          }
          pts.push(uv);
        }
        const det = (pts[1][0] - pts[0][0]) * (pts[2][1] - pts[0][1]) - (pts[2][0] - pts[0][0]) * (pts[1][1] - pts[0][1]);
        if (det < minDet) minDet = det;
      }
      return { uvMap, minDet };
    };

    let proj = projectWithBasis(avgBasis);
    if (proj.minDet <= 1e-10) {
      proj = projectWithBasis(ch.seedBasis);
    }
    const uvMap = proj.uvMap;

    // Relajación laplaciana segura en vértices estrictamente interiores (congela frontera)
    if (cTris.length >= 6) {
      const chartEdgeCount = new Map();
      const vertTris = new Map();
      const vertNbrs = new Map();
      for (let ti = 0; ti < cTris.length; ti++) {
        const t = cTris[ti];
        const t3 = t * 3;
        const vs = [triWeld[t3], triWeld[t3 + 1], triWeld[t3 + 2]];
        for (let k = 0; k < 3; k++) {
          const va = vs[k], vb = vs[(k + 1) % 3];
          const ek = edgeKeyPair(va, vb);
          chartEdgeCount.set(ek, (chartEdgeCount.get(ek) || 0) + 1);
          if (!vertTris.has(va)) vertTris.set(va, []);
          vertTris.get(va).push(t);
          if (!vertNbrs.has(va)) vertNbrs.set(va, new Set());
          if (!vertNbrs.has(vb)) vertNbrs.set(vb, new Set());
          vertNbrs.get(va).add(vb);
          vertNbrs.get(vb).add(va);
        }
      }
      const boundaryVerts = new Set();
      for (let ti = 0; ti < cTris.length; ti++) {
        const t3 = cTris[ti] * 3;
        const vs = [triWeld[t3], triWeld[t3 + 1], triWeld[t3 + 2]];
        for (let k = 0; k < 3; k++) {
          const va = vs[k], vb = vs[(k + 1) % 3];
          if (chartEdgeCount.get(edgeKeyPair(va, vb)) !== 2) {
            boundaryVerts.add(va);
            boundaryVerts.add(vb);
          }
        }
      }

      const interiorVerts = [];
      for (const wi of uvMap.keys()) {
        if (!boundaryVerts.has(wi)) interiorVerts.push(wi);
      }

      if (interiorVerts.length > 0) {
        const minSafeDet = Math.max(1e-10, proj.minDet * 0.45);
        for (let iter = 0; iter < 4; iter++) {
          for (let ii = 0; ii < interiorVerts.length; ii++) {
            const wi = interiorVerts[ii];
            const nbrs = vertNbrs.get(wi);
            if (!nbrs || nbrs.size < 3) continue;
            let sx = 0, sy = 0;
            for (const nb of nbrs) {
              const nuv = uvMap.get(nb);
              sx += nuv[0]; sy += nuv[1];
            }
            const cur = uvMap.get(wi);
            const invN = 1 / nbrs.size;
            const nx = cur[0] + (sx * invN - cur[0]) * 0.35;
            const ny = cur[1] + (sy * invN - cur[1]) * 0.35;

            const prevX = cur[0], prevY = cur[1];
            cur[0] = nx; cur[1] = ny;
            let ok = true;
            const inc = vertTris.get(wi);
            for (let ti = 0; ti < inc.length; ti++) {
              const t3 = inc[ti] * 3;
              const p0 = uvMap.get(triWeld[t3]);
              const p1 = uvMap.get(triWeld[t3 + 1]);
              const p2 = uvMap.get(triWeld[t3 + 2]);
              const det = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1]);
              if (det < minSafeDet) { ok = false; break; }
            }
            if (!ok) { cur[0] = prevX; cur[1] = prevY; }
          }
        }
      }
    }

    // Orientar caja delimitadora mínima en 2D manteniendo ejes 0° cuando el ajuste es equivalente
    const coords = Array.from(uvMap.values());
    let bestAngle = 0;
    let bestArea = Infinity;
    let zeroArea = Infinity;
    let bestBounds = null;

    const evalAngle = (ang) => {
      const ca = Math.cos(ang), sa = Math.sin(ang);
      let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
      for (let i = 0; i < coords.length; i++) {
        const u = coords[i][0] * ca - coords[i][1] * sa;
        const v = coords[i][0] * sa + coords[i][1] * ca;
        if (u < minU) minU = u; if (u > maxU) maxU = u;
        if (v < minV) minV = v; if (v > maxV) maxV = v;
      }
      const w = Math.max(1e-5, maxU - minU);
      const h = Math.max(1e-5, maxV - minV);
      return { w, h, area: w * h, minU, minV, ca, sa };
    };

    const zeroB = evalAngle(0);
    zeroArea = zeroB.area;
    bestArea = zeroArea;
    bestBounds = zeroB;

    const steps = 15;
    for (let s = 1; s < steps; s++) {
      const ang = (s / steps) * (Math.PI * 0.5);
      const b = evalAngle(ang);
      if (b.area < bestArea) {
        bestArea = b.area;
        bestAngle = ang;
        bestBounds = b;
      }
    }
    if (bestAngle !== 0 && bestArea > zeroArea * 0.96) {
      bestBounds = zeroB;
    }

    let width = bestBounds.w;
    let height = bestBounds.h;
    const { ca, sa, minU, minV } = bestBounds;
    const localUvs = new Map();
    const rotExtra90 = height > width * 1.15;
    for (const [wi, uv] of uvMap.entries()) {
      const rx = uv[0] * ca - uv[1] * sa - minU;
      const ry = uv[0] * sa + uv[1] * ca - minV;
      if (rotExtra90) {
        // Girar 90° antihorario manteniendo orientación CCW (x' = height - ry, y' = rx)
        localUvs.set(wi, [height - ry, rx]);
      } else {
        localUvs.set(wi, [rx, ry]);
      }
    }
    if (rotExtra90) {
      const tmp = width; width = height; height = tmp;
    }

    chartLayouts[c] = { cid: c, tris: cTris, localUvs, width, height };
  }

  // Empaquetado por estantes (shelf packing) conservando escala uniforme 3D -> UV
  const packOrder = chartLayouts.slice().sort((a, b) => b.height - a.height || b.width - a.width);
  let totalBoxArea = 0;
  let maxItemW = 0;
  let maxItemH = 0;
  for (let i = 0; i < packOrder.length; i++) {
    const it = packOrder[i];
    totalBoxArea += it.width * it.height;
    if (it.width > maxItemW) maxItemW = it.width;
    if (it.height > maxItemH) maxItemH = it.height;
  }
  const baseSide = Math.max(1e-4, maxItemW, maxItemH, Math.sqrt(totalBoxArea));
  const gap = baseSide * 0.024;

  const tryShelfPack = (targetW) => {
    let x = 0, y = 0, shelfH = 0;
    let maxUsedW = 0;
    const placements = new Array(packOrder.length);
    for (let i = 0; i < packOrder.length; i++) {
      const it = packOrder[i];
      if (x > 0 && x + it.width > targetW) {
        x = 0;
        y += shelfH + gap;
        shelfH = 0;
      }
      placements[it.cid] = { x, y };
      if (x + it.width > maxUsedW) maxUsedW = x + it.width;
      if (it.height > shelfH) shelfH = it.height;
      x += it.width + gap;
    }
    const totalH = y + shelfH;
    const span = Math.max(1e-4, maxUsedW, totalH);
    return { span, usedW: maxUsedW, usedH: totalH, placements };
  };

  const candFactors = [0.95, 1.1, 1.25, 1.45, 1.7, 2.0];
  let bestPack = null;
  for (let i = 0; i < candFactors.length; i++) {
    const wCand = Math.max(maxItemW, baseSide * candFactors[i]);
    const res = tryShelfPack(wCand);
    if (!bestPack || res.span < bestPack.span) bestPack = res;
  }

  const outerPad = 0.02;
  const usable = 1 - outerPad * 2;
  const normScale = usable / bestPack.span;
  const offX = outerPad + (usable - bestPack.usedW * normScale) * 0.5;
  const offY = outerPad + (usable - bestPack.usedH * normScale) * 0.5;

  const triVertexUv = new Float32Array(tris * 6);
  for (let c = 0; c < chartLayouts.length; c++) {
    const ch = chartLayouts[c];
    const pl = bestPack.placements[c];
    for (let ti = 0; ti < ch.tris.length; ti++) {
      const t = ch.tris[ti];
      const t3 = t * 3;
      for (let k = 0; k < 3; k++) {
        const wi = triWeld[t3 + k];
        const luv = ch.localUvs.get(wi);
        const o = (t3 + k) * 2;
        triVertexUv[o] = offX + (pl.x + luv[0]) * normScale;
        triVertexUv[o + 1] = offY + (pl.y + luv[1]) * normScale;
      }
    }
  }

  return { triChart, triVertexUv };
}

/**
 * Desenvuelve una geometría de forma inteligente sin solapamientos ni sangrado entre islas:
 * - Usa mapeo bi-hemisférico Lambert de áreas iguales en superficies suaves cerradas (sin líneas de cubo).
 * - Usa segmentación por normales conectadas + proyección tangente + empaquetado uniforme en el resto.
 */
export function unwrapSmartAtlas(geo) {
  if (!geo || !geo.attributes || !geo.attributes.position) return false;
  const posAttr = geo.attributes.position;
  const pos = posAttr.array;
  const vCount = posAttr.count;
  const idxAttr = geo.index || null;
  const idx = idxAttr ? idxAttr.array : null;
  const tris = idx ? (idx.length / 3) | 0 : (vCount / 3) | 0;
  if (!tris) return false;

  const topo = buildWeldedTopology(geo, pos, vCount, idx, tris);
  const result = tryDualHemisphereSmoothAtlas(topo, tris) || buildChartedAtlas(topo, tris);
  if (!result) return false;

  return commitUnwrappedUVs(geo, posAttr, idx, tris, result.triChart, result.triVertexUv);
}

export function unwrapBoxAtlas(geo) {
  return unwrapSmartAtlas(geo);
}

/**
 * Construye o reutiliza el mapa de propiedad de píxeles por triángulo y el índice de dilatación de bordes.
 */
export function ensurePixelTriOwner(entry, texW, texH) {
  if (!entry || !entry.uvArr || texW <= 0 || texH <= 0) return null;
  if (entry.pixelTriOwner && entry.ownerW === texW && entry.ownerH === texH) {
    return entry.pixelTriOwner;
  }
  const { tris, idx, uvArr } = entry;
  const totalPx = texW * texH;
  const pixelTriOwner = new Int32Array(totalPx).fill(-1);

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

    const triUvSpanPx = Math.max(1, Math.max((maxU - minU) * texW, (maxV - minV) * texH));
    const ownerPad = -Math.min(0.035, 0.75 / triUvSpanPx);

    let tx0 = Math.floor(minU);
    let tx1 = Math.floor(maxU);
    let ty0 = Math.floor(minV);
    let ty1 = Math.floor(maxV);
    if (tx1 - tx0 > 6 || ty1 - ty0 > 6) {
      const cuTile = Math.floor((ua + ub + uc) / 3);
      const cvTile = Math.floor((va + vb + vc) / 3);
      tx0 = cuTile; tx1 = cuTile;
      ty0 = cvTile; ty1 = cvTile;
    }

    let hitAny = false;
    for (let ty = ty0; ty <= ty1; ty++) {
      const vaS = va - ty;
      const y0 = Math.max(0, Math.floor((minV - ty) * texH) - 1);
      const y1 = Math.min(texH - 1, Math.ceil((maxV - ty) * texH) + 1);
      if (y0 > y1) continue;
      for (let tx = tx0; tx <= tx1; tx++) {
        const uaS = ua - tx;
        const x0 = Math.max(0, Math.floor((minU - tx) * texW) - 1);
        const x1 = Math.min(texW - 1, Math.ceil((maxU - tx) * texW) + 1);
        if (x0 > x1) continue;
        for (let py = y0; py <= y1; py++) {
          const pv = (py + 0.5) / texH;
          const rowOff = py * texW;
          const dy = pv - vaS;
          for (let px = x0; px <= x1; px++) {
            const pu = (px + 0.5) / texW;
            const dx = pu - uaS;
            const w1 = (dx * u1y - u1x * dy) * invDet;
            const w2 = (u0x * dy - dx * u0y) * invDet;
            const w0 = 1 - w1 - w2;
            if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
              pixelTriOwner[rowOff + px] = t;
              hitAny = true;
            } else if (w0 >= ownerPad && w1 >= ownerPad && w2 >= ownerPad) {
              if (pixelTriOwner[rowOff + px] === -1) {
                pixelTriOwner[rowOff + px] = t;
              }
              hitAny = true;
            }
          }
        }
      }
    }
    if (!hitAny) {
      const cu = wrapUnit((ua + ub + uc) / 3);
      const cv = wrapUnit((va + vb + vc) / 3);
      const cx = Math.max(0, Math.min(texW - 1, Math.floor(cu * texW)));
      const cy = Math.max(0, Math.min(texH - 1, Math.floor(cv * texH)));
      const ci = cy * texW + cx;
      if (pixelTriOwner[ci] === -1) pixelTriOwner[ci] = t;
    }
  }

  // Precalcular mapa de dilatación de márgenes (gutter) de hasta GUTTER_RADIUS px para evitar sangrado de mipmaps en costuras
  const gutterSource = new Int32Array(totalPx).fill(-1);
  const gutterDist = new Uint8Array(totalPx);
  const queue = [];

  for (let py = 0; py < texH; py++) {
    const rowOff = py * texW;
    for (let px = 0; px < texW; px++) {
      const idxP = rowOff + px;
      if (pixelTriOwner[idxP] !== -1) continue;
      let bestNb = -1;
      for (let oy = -1; oy <= 1 && bestNb === -1; oy++) {
        const ny = py + oy;
        if (ny < 0 || ny >= texH) continue;
        const nRow = ny * texW;
        for (let ox = -1; ox <= 1; ox++) {
          if (ox === 0 && oy === 0) continue;
          const nx = px + ox;
          if (nx < 0 || nx >= texW) continue;
          const nIdx = nRow + nx;
          if (pixelTriOwner[nIdx] !== -1) {
            bestNb = nIdx;
            break;
          }
        }
      }
      if (bestNb !== -1) {
        gutterSource[idxP] = bestNb;
        gutterDist[idxP] = 1;
        queue.push(idxP);
      }
    }
  }

  let qHead = 0;
  while (qHead < queue.length) {
    const cur = queue[qHead++];
    const dist = gutterDist[cur];
    if (dist >= GUTTER_RADIUS) continue;
    const src = gutterSource[cur];
    const cx = cur % texW;
    const cy = (cur - cx) / texW;
    const nextDist = dist + 1;
    for (let oy = -1; oy <= 1; oy++) {
      const ny = cy + oy;
      if (ny < 0 || ny >= texH) continue;
      const nRow = ny * texW;
      for (let ox = -1; ox <= 1; ox++) {
        if (ox === 0 && oy === 0) continue;
        const nx = cx + ox;
        if (nx < 0 || nx >= texW) continue;
        const nb = nRow + nx;
        if (pixelTriOwner[nb] === -1 && gutterSource[nb] === -1) {
          gutterSource[nb] = src;
          gutterDist[nb] = nextDist;
          queue.push(nb);
        }
      }
    }
  }

  entry.pixelTriOwner = pixelTriOwner;
  entry.gutterSource = gutterSource;
  entry.ownerW = texW;
  entry.ownerH = texH;
  entry.seamLinks = null;
  entry.seamW = 0;
  entry.seamH = 0;
  return pixelTriOwner;
}

/**
 * Construye enlaces bidireccionales entre texels enfrentados a través de costuras UV en aristas 3D compartidas
 * para permitir que el bote de pintura cruce costuras sin detenerse.
 */
export function ensurePaintSeamLinks(entry, texW, texH) {
  if (!entry || !entry.uvArr || !entry.posArr || texW <= 0 || texH <= 0) return null;
  ensurePixelTriOwner(entry, texW, texH);
  if (entry.seamLinks && entry.seamW === texW && entry.seamH === texH) {
    return entry.seamLinks;
  }

  const { tris, idx, posArr, uvArr, pixelTriOwner } = entry;
  const posCount = (posArr.length / 3) | 0;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < posCount; i++) {
    const o = i * 3;
    const x = posArr[o], y = posArr[o + 1], z = posArr[o + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) || 1;
  const eps = Math.max(1e-6, diag * 1e-5);
  const invEps = 1 / eps;

  const wMap = new Map();
  const weldOf = new Int32Array(posCount);
  let nextW = 0;
  for (let i = 0; i < posCount; i++) {
    const o = i * 3;
    const key = `${Math.round(posArr[o] * invEps)},${Math.round(posArr[o + 1] * invEps)},${Math.round(posArr[o + 2] * invEps)}`;
    let w = wMap.get(key);
    if (w === undefined) {
      w = nextW++;
      wMap.set(key, w);
    }
    weldOf[i] = w;
  }

  const edgeOcc = new Map();
  for (let t = 0; t < tris; t++) {
    const t3 = t * 3;
    const orig = [
      idx ? idx[t3] : t3,
      idx ? idx[t3 + 1] : t3 + 1,
      idx ? idx[t3 + 2] : t3 + 2,
    ];
    const wv = [weldOf[orig[0]], weldOf[orig[1]], weldOf[orig[2]]];
    for (let k = 0; k < 3; k++) {
      const a = wv[k], b = wv[(k + 1) % 3];
      if (a === b) continue;
      const ek = edgeKeyPair(a, b);
      let list = edgeOcc.get(ek);
      if (!list) {
        list = [];
        edgeOcc.set(ek, list);
      }
      list.push({
        t,
        wa: a,
        wb: b,
        ia: orig[k],
        ib: orig[(k + 1) % 3],
        ic: orig[(k + 2) % 3],
      });
    }
  }

  const seamLinks = new Map();
  const addLink = (a, b) => {
    if (a < 0 || b < 0 || a === b) return;
    let arrA = seamLinks.get(a);
    if (!arrA) { arrA = [b]; seamLinks.set(a, arrA); }
    else if (!arrA.includes(b)) arrA.push(b);
    let arrB = seamLinks.get(b);
    if (!arrB) { arrB = [a]; seamLinks.set(b, arrB); }
    else if (!arrB.includes(a)) arrB.push(a);
  };

  const sampleTriPixel = (rec, sParam) => {
    const uA = uvArr[rec.ia * 2], vA = uvArr[rec.ia * 2 + 1];
    const uB = uvArr[rec.ib * 2], vB = uvArr[rec.ib * 2 + 1];
    const uC = uvArr[rec.ic * 2], vC = uvArr[rec.ic * 2 + 1];
    const eu = uA + (uB - uA) * sParam;
    const ev = vA + (vB - vA) * sParam;
    const inU = uC - eu, inV = vC - ev;
    const inLen = Math.hypot(inU * texW, inV * texH) || 1;
    const nudge = Math.min(0.35, 0.85 / inLen);
    const pu = eu + inU * nudge;
    const pv = ev + inV * nudge;
    const px = Math.max(0, Math.min(texW - 1, Math.floor(pu * texW)));
    const py = Math.max(0, Math.min(texH - 1, Math.floor(pv * texH)));
    const pIdx = py * texW + px;
    if (pixelTriOwner[pIdx] !== -1) return pIdx;
    // Respaldo al centroide del triángulo si el nudging cae fuera por borde muy fino
    const cx = Math.max(0, Math.min(texW - 1, Math.floor(((uA + uB + uC) / 3) * texW)));
    const cy = Math.max(0, Math.min(texH - 1, Math.floor(((vA + vB + vC) / 3) * texH)));
    const cIdx = cy * texW + cx;
    return pixelTriOwner[cIdx] !== -1 ? cIdx : -1;
  };

  for (const list of edgeOcc.values()) {
    if (list.length !== 2) continue;
    const A = list[0];
    const B = list[1];
    const aStartU = uvArr[A.ia * 2], aStartV = uvArr[A.ia * 2 + 1];
    const aEndU = uvArr[A.ib * 2], aEndV = uvArr[A.ib * 2 + 1];
    const sameDir = A.wa === B.wa;
    const bMatchStartU = uvArr[(sameDir ? B.ia : B.ib) * 2];
    const bMatchStartV = uvArr[(sameDir ? B.ia : B.ib) * 2 + 1];
    const bMatchEndU = uvArr[(sameDir ? B.ib : B.ia) * 2];
    const bMatchEndV = uvArr[(sameDir ? B.ib : B.ia) * 2 + 1];

    if (
      Math.abs(aStartU - bMatchStartU) < 1e-4 &&
      Math.abs(aStartV - bMatchStartV) < 1e-4 &&
      Math.abs(aEndU - bMatchEndU) < 1e-4 &&
      Math.abs(aEndV - bMatchEndV) < 1e-4
    ) {
      continue;
    }

    const lenPxA = Math.hypot((aEndU - aStartU) * texW, (aEndV - aStartV) * texH);
    const lenPxB = Math.hypot((bMatchEndU - bMatchStartU) * texW, (bMatchEndV - bMatchStartV) * texH);
    const steps = Math.max(3, Math.min(512, Math.ceil(Math.max(lenPxA, lenPxB) * 1.35)));
    for (let s = 0; s <= steps; s++) {
      const tA = s / steps;
      const tB = sameDir ? tA : (1 - tA);
      const pA = sampleTriPixel(A, tA);
      const pB = sampleTriPixel(B, tB);
      addLink(pA, pB);
    }
  }

  entry.seamLinks = seamLinks;
  entry.seamW = texW;
  entry.seamH = texH;
  return seamLinks;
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
  const mat = getMeshPrimaryMaterial(mesh);
  const tex = mat?.map || null;
  const posAttr = geo.attributes.position;
  const norAttr = geo.attributes.normal || null;
  const uvAttr = getMeshUvAttribute(mesh, geo);
  const idxAttr = geo.index || null;

  const posVer = posAttr.version ?? 0;
  const uvVer = uvAttr ? (uvAttr.version ?? 0) : -1;
  const idxVer = idxAttr ? (idxAttr.version ?? 0) : -1;
  const uvSig = getUvSourceSignature(tex, uvAttr);

  // Para mallas con esqueleto deformables, calculamos posiciones locales deformadas al vuelo
  const isDynamicSkin = Boolean(mesh.isSkinnedMesh && mesh.skeleton);
  let entry = !isDynamicSkin ? _triCache.get(geo) : null;

  if (
    entry &&
    entry.posVer === posVer &&
    entry.uvVer === uvVer &&
    entry.idxVer === idxVer &&
    entry.uvSig === uvSig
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
  let uvArr = uvAttr ? uvAttr.array : null;
  if (uvArr && tex && hasNonIdentityUvTransform(tex) && typeof tex.getUvMatrix === 'function') {
    const m = tex.getUvMatrix();
    const xformed = new Float32Array(uvArr.length);
    for (let i = 0; i < uvArr.length; i += 2) {
      const u = uvArr[i];
      const v = uvArr[i + 1];
      xformed[i] = m[0] * u + m[3] * v + m[6];
      xformed[i + 1] = m[1] * u + m[4] * v + m[7];
    }
    uvArr = xformed;
  }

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
    uvSig,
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
    gutterSource: null,
    ownerW: 0,
    ownerH: 0,
    seamLinks: null,
    seamW: 0,
    seamH: 0,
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
    const copy = new Uint8Array(m.data);
    if (tex.flipY !== false && m.width > 0 && m.height > 1 && copy.length >= m.width * m.height * 4) {
      const rowBytes = m.width * 4;
      const tmp = new Uint8Array(rowBytes);
      for (let y = 0; y < (m.height >> 1); y++) {
        const topOff = y * rowBytes;
        const botOff = (m.height - 1 - y) * rowBytes;
        tmp.set(copy.subarray(topOff, topOff + rowBytes));
        copy.set(copy.subarray(botOff, botOff + rowBytes), topOff);
        copy.set(tmp, botOff);
      }
    }
    return { width: m.width, height: m.height, data: copy };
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

function clampDim(val, fallback) {
  return Math.max(64, Math.min(4096, Math.round(Number(val) || fallback)));
}

function computeMeshWorldSurfaceArea(mesh) {
  const geo = mesh?.geometry;
  const posAttr = geo?.attributes?.position;
  if (!posAttr || !posAttr.array) return 1;
  if (typeof mesh.updateWorldMatrix === 'function') {
    mesh.updateWorldMatrix(true, false);
  }
  const wm = mesh.matrixWorld?.elements;
  const pos = posAttr.array;
  const idx = geo.index ? geo.index.array : null;
  const tris = idx ? (idx.length / 3) | 0 : (posAttr.count / 3) | 0;
  if (!tris) return 1;

  let sx = 1, sy = 1, sz = 1;
  if (wm) {
    sx = Math.hypot(wm[0], wm[1], wm[2]) || 1;
    sy = Math.hypot(wm[4], wm[5], wm[6]) || 1;
    sz = Math.hypot(wm[8], wm[9], wm[10]) || 1;
  }

  let area = 0;
  for (let t = 0; t < tris; t++) {
    const t3 = t * 3;
    const ia = (idx ? idx[t3] : t3) * 3;
    const ib = (idx ? idx[t3 + 1] : t3 + 1) * 3;
    const ic = (idx ? idx[t3 + 2] : t3 + 2) * 3;
    const ax = pos[ia] * sx, ay = pos[ia + 1] * sy, az = pos[ia + 2] * sz;
    const e1x = pos[ib] * sx - ax, e1y = pos[ib + 1] * sy - ay, e1z = pos[ib + 2] * sz - az;
    const e2x = pos[ic] * sx - ax, e2y = pos[ic + 1] * sy - ay, e2z = pos[ic + 2] * sz - az;
    const cx = e1y * e2z - e1z * e2y;
    const cy = e1z * e2x - e1x * e2z;
    const cz = e1x * e2y - e1y * e2x;
    area += Math.hypot(cx, cy, cz) * 0.5;
  }
  return Math.max(1e-4, area);
}

function isolateFolderMeshes(meshes, scene = null) {
  const groupSet = new Set(meshes);
  const usedGeos = new Set();
  const usedMats = new Set();

  if (scene && typeof scene.traverse === 'function') {
    scene.traverse((n) => {
      if (groupSet.has(n)) return;
      if (n.geometry) usedGeos.add(n.geometry);
      if (Array.isArray(n.material)) {
        for (const m of n.material) if (m) usedMats.add(m);
      } else if (n.material) {
        usedMats.add(n.material);
      }
    });
  }

  const seenGeos = new Set();
  const seenMats = new Set();
  for (const mesh of meshes) {
    if (!mesh || !mesh.geometry) continue;
    if (usedGeos.has(mesh.geometry) || seenGeos.has(mesh.geometry)) {
      const cloned = mesh.geometry.clone();
      if (typeof mesh.setGeometry === 'function') mesh.setGeometry(cloned);
      else mesh.geometry = cloned;
    }
    seenGeos.add(mesh.geometry);

    let mat = getMeshPrimaryMaterial(mesh);
    if (!mat) continue;
    if (Array.isArray(mesh.material)) {
      mat = typeof mat.clone === 'function' ? mat.clone() : mat;
      mesh.material = mat;
    } else if (usedMats.has(mat) || seenMats.has(mat)) {
      if (typeof mat.clone === 'function') {
        mat = mat.clone();
        mesh.material = mat;
      }
    }
    seenMats.add(mat);
  }
}

export function computeUvBounds(uvAttr, idxAttr) {
  const arr = uvAttr?.array;
  if (!arr || arr.length < 2) {
    return { minU: 0, maxU: 1, minV: 0, maxV: 1, spanU: 1, spanV: 1 };
  }
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  const idx = idxAttr?.array || null;
  const len = idx ? idx.length : ((arr.length / 2) | 0);
  for (let i = 0; i < len; i++) {
    const vi = (idx ? idx[i] : i) * 2;
    const u = arr[vi], v = arr[vi + 1];
    if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  if (!Number.isFinite(minU) || !Number.isFinite(minV)) {
    return { minU: 0, maxU: 1, minV: 0, maxV: 1, spanU: 1, spanV: 1 };
  }
  const spanU = Math.max(1e-4, maxU - minU);
  const spanV = Math.max(1e-4, maxV - minV);
  return { minU, maxU, minV, maxV, spanU, spanV };
}

export function packDisjointMeshRects(items, width, height) {
  // items: [{ index, weight, aspect }]
  const n = items.length;
  if (!n) return [];
  const weights = items.map((it) => it.weight).slice().sort((a, b) => a - b);
  const medianW = weights[weights.length >> 1] || 1;
  const minW = medianW * 0.35;
  const maxW = medianW * 3.0;

  const boxes = items.map((it, idx) => {
    const wClamped = Math.max(minW, Math.min(maxW, it.weight || medianW));
    const asp = Math.max(0.35, Math.min(2.8, it.aspect || 1));
    const bw = wClamped * Math.sqrt(asp);
    const bh = wClamped / Math.sqrt(asp);
    return { cid: idx, width: bw, height: bh };
  });

  const order = boxes.slice().sort((a, b) => b.height - a.height || b.width - a.width);
  let totalArea = 0;
  let maxWItem = 0;
  let maxHItem = 0;
  for (const b of order) {
    totalArea += b.width * b.height;
    if (b.width > maxWItem) maxWItem = b.width;
    if (b.height > maxHItem) maxHItem = b.height;
  }
  const baseSide = Math.max(1e-4, maxWItem, maxHItem, Math.sqrt(totalArea));
  const minDim = Math.max(64, Math.min(width, height));
  const desiredGapFrac = Math.max(0.012, (GUTTER_RADIUS * 2 + 2) / minDim);
  const gap = baseSide * desiredGapFrac;

  const tryShelf = (targetW) => {
    let x = 0, y = 0, shelfH = 0, maxUsedW = 0;
    const placements = new Array(n);
    for (let i = 0; i < order.length; i++) {
      const it = order[i];
      if (x > 0 && x + it.width > targetW) {
        x = 0;
        y += shelfH + gap;
        shelfH = 0;
      }
      placements[it.cid] = { x, y, w: it.width, h: it.height };
      if (x + it.width > maxUsedW) maxUsedW = x + it.width;
      if (it.height > shelfH) shelfH = it.height;
      x += it.width + gap;
    }
    const totalH = y + shelfH;
    const span = Math.max(1e-4, maxUsedW, totalH);
    return { span, usedW: maxUsedW, usedH: totalH, placements };
  };

  const candFactors = [0.9, 1.05, 1.2, 1.4, 1.65, 1.95];
  let best = null;
  for (const f of candFactors) {
    const res = tryShelf(Math.max(maxWItem, baseSide * f));
    if (!best || res.span < best.span) best = res;
  }

  const outerPad = Math.max(0.015, (GUTTER_RADIUS + 2) / minDim);
  const usable = 1 - outerPad * 2;
  const scale = usable / best.span;
  const offX = outerPad + (usable - best.usedW * scale) * 0.5;
  const offY = outerPad + (usable - best.usedH * scale) * 0.5;

  return best.placements.map((p) => {
    const x0 = offX + p.x * scale;
    const y0 = offY + p.y * scale;
    const x1 = x0 + p.w * scale;
    const y1 = y0 + p.h * scale;
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
  });
}

function remapGeometryUvIntoRect(geo, rect, srcBounds = null) {
  const uvAttr = geo?.attributes?.uv;
  if (!uvAttr || !uvAttr.array) return false;
  const bounds = srcBounds || computeUvBounds(uvAttr, geo.index);
  const src = uvAttr.array;
  const out = new Float32Array(src.length);
  const rectW = Math.max(1e-5, rect.x1 - rect.x0);
  const rectH = Math.max(1e-5, rect.y1 - rect.y0);
  for (let i = 0; i < src.length; i += 2) {
    const nu = Math.max(0, Math.min(1, (src[i] - bounds.minU) / bounds.spanU));
    const nv = Math.max(0, Math.min(1, (src[i + 1] - bounds.minV) / bounds.spanV));
    out[i] = rect.x0 + nu * rectW;
    out[i + 1] = rect.y0 + nv * rectH;
  }
  geo.setAttribute('uv', out, 2);
  geo._customUnwrappedUvs = true;
  _triCache.delete(geo);
  return true;
}

export function sampleRgbaBilinear(srcData, sw, sh, u, v, wrapS = 'repeat', wrapT = 'repeat') {
  const applyWrap = (val, mode) => {
    if (mode === 'clamp') return Math.max(0, Math.min(0.999999, val));
    if (mode === 'mirror') {
      const m = ((val % 2) + 2) % 2;
      return m <= 1 ? m : 2 - m;
    }
    return wrapUnit(val);
  };
  const wu = applyWrap(u, wrapS);
  const wv = applyWrap(v, wrapT);
  const fx = wu * sw - 0.5;
  const fy = wv * sh - 0.5;
  const x0 = Math.max(0, Math.min(sw - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(sh - 1, Math.floor(fy)));
  const x1 = Math.max(0, Math.min(sw - 1, x0 + 1));
  const y1 = Math.max(0, Math.min(sh - 1, y0 + 1));
  const tx = Math.max(0, Math.min(1, fx - x0));
  const ty = Math.max(0, Math.min(1, fy - y0));
  const wx0 = 1 - tx, wy0 = 1 - ty;

  const i00 = (y0 * sw + x0) * 4;
  const i10 = (y0 * sw + x1) * 4;
  const i01 = (y1 * sw + x0) * 4;
  const i11 = (y1 * sw + x1) * 4;

  const w00 = wx0 * wy0;
  const w10 = tx * wy0;
  const w01 = wx0 * ty;
  const w11 = tx * ty;

  return [
    Math.round(srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11),
    Math.round(srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11),
    Math.round(srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11),
    Math.round(srcData[i00 + 3] * w00 + srcData[i10 + 3] * w10 + srcData[i01 + 3] * w01 + srcData[i11 + 3] * w11),
  ];
}

function bakeMeshSnapshotIntoAtlas(data, baseData, W, H, mesh, snap, rect, backgroundMode, defaultBaseRgb, preserveExisting) {
  const td = getPaintTriData(mesh, W, H, true);
  if (!td || !td.pixelTriOwner) return false;
  const owner = td.pixelTriOwner;
  const gutter = td.gutterSource;
  const idx = td.idx;
  const preUv = snap.preUv;
  const oldBytes = snap.oldTexBytes;
  const matRgb = snap.oldMatColor;
  const hasTex = Boolean(preserveExisting && oldBytes && preUv && oldBytes.data && oldBytes.width > 0 && oldBytes.height > 0);
  const isCustomColor = preserveExisting && (matRgb[0] < 252 || matRgb[1] < 252 || matRgb[2] < 252);

  const px0 = Math.max(0, Math.floor(rect.x0 * W) - GUTTER_RADIUS - 2);
  const px1 = Math.min(W - 1, Math.ceil(rect.x1 * W) + GUTTER_RADIUS + 2);
  const py0 = Math.max(0, Math.floor(rect.y0 * H) - GUTTER_RADIUS - 2);
  const py1 = Math.min(H - 1, Math.ceil(rect.y1 * H) + GUTTER_RADIUS + 2);

  const writePixel = (dstOff, r, g, b, a) => {
    data[dstOff] = r;
    data[dstOff + 1] = g;
    data[dstOff + 2] = b;
    data[dstOff + 3] = a;
    if (baseData) {
      baseData[dstOff] = r;
      baseData[dstOff + 1] = g;
      baseData[dstOff + 2] = b;
      baseData[dstOff + 3] = a;
    }
  };

  if (hasTex) {
    const sw = oldBytes.width;
    const sh = oldBytes.height;
    const sData = oldBytes.data;
    const m = snap.oldTexMatrix;
    const mr = matRgb[0] / 255;
    const mg = matRgb[1] / 255;
    const mb = matRgb[2] / 255;
    const triData = td.triUvData;

    for (let py = py0; py <= py1; py++) {
      const pv = (py + 0.5) / H;
      const row = py * W;
      for (let px = px0; px <= px1; px++) {
        const pIdx = row + px;
        const t = owner[pIdx];
        if (t < 0) continue;
        const t3 = t * 3;
        const ia = idx ? idx[t3] : t3;
        const ib = idx ? idx[t3 + 1] : t3 + 1;
        const ic = idx ? idx[t3 + 2] : t3 + 2;

        let uOld, vOld;
        if (triData && td.triUvValid?.[t]) {
          const uo = t * 11;
          const pu = (px + 0.5) / W;
          const du = pu - triData[uo];
          const dv = pv - triData[uo + 1];
          const w1 = Math.max(0, Math.min(1, (du * triData[uo + 5] - triData[uo + 4] * dv) * triData[uo + 6]));
          const w2 = Math.max(0, Math.min(1, (triData[uo + 2] * dv - du * triData[uo + 3]) * triData[uo + 6]));
          const w0 = Math.max(0, 1 - w1 - w2);
          const ws = w0 + w1 + w2 || 1;
          const bw0 = w0 / ws, bw1 = w1 / ws, bw2 = w2 / ws;
          uOld = preUv[ia * 2] * bw0 + preUv[ib * 2] * bw1 + preUv[ic * 2] * bw2;
          vOld = preUv[ia * 2 + 1] * bw0 + preUv[ib * 2 + 1] * bw1 + preUv[ic * 2 + 1] * bw2;
        } else {
          uOld = preUv[ia * 2];
          vOld = preUv[ia * 2 + 1];
        }
        if (m) {
          const uu = m[0] * uOld + m[3] * vOld + m[6];
          const vv = m[1] * uOld + m[4] * vOld + m[7];
          uOld = uu;
          vOld = vv;
        }
        const rgba = sampleRgbaBilinear(sData, sw, sh, uOld, vOld, snap.oldWrapS, snap.oldWrapT);
        const po = pIdx * 4;
        writePixel(
          po,
          Math.min(255, Math.round(rgba[0] * mr)),
          Math.min(255, Math.round(rgba[1] * mg)),
          Math.min(255, Math.round(rgba[2] * mb)),
          rgba[3]
        );
      }
    }
    if (gutter) {
      for (let py = py0; py <= py1; py++) {
        const row = py * W;
        for (let px = px0; px <= px1; px++) {
          const pIdx = row + px;
          const srcIdx = gutter[pIdx];
          if (owner[pIdx] !== -1 || srcIdx < 0) continue;
          const so = srcIdx * 4;
          writePixel(pIdx * 4, data[so], data[so + 1], data[so + 2], data[so + 3]);
        }
      }
    }
    return true;
  }

  let fillR, fillG, fillB, fillA;
  if (isCustomColor) {
    fillR = matRgb[0]; fillG = matRgb[1]; fillB = matRgb[2]; fillA = 255;
  } else if (backgroundMode === 'transparent') {
    fillR = 0; fillG = 0; fillB = 0; fillA = 0;
  } else {
    fillR = defaultBaseRgb[0]; fillG = defaultBaseRgb[1]; fillB = defaultBaseRgb[2]; fillA = 255;
  }

  for (let py = py0; py <= py1; py++) {
    const row = py * W;
    for (let px = px0; px <= px1; px++) {
      const pIdx = row + px;
      if (owner[pIdx] === -1 && (!gutter || gutter[pIdx] < 0)) continue;
      writePixel(pIdx * 4, fillR, fillG, fillB, fillA);
    }
  }
  return fillA < 255;
}

/**
 * Empaqueta múltiples mallas (por ejemplo todas las piezas de una carpeta/modelo de Prisma 3D)
 * en una única textura compartida, recalculando y separando sus UVs sin solapamientos
 * y conservando texturas o colores existentes cuando se solicita.
 */
export function packSharedFolderUvAtlas(meshes, opts = {}) {
  const targets = [];
  const seen = new Set();
  for (const m of (Array.isArray(meshes) ? meshes : [])) {
    if (!m || !m.isMesh || !m.geometry?.attributes?.position || seen.has(m)) continue;
    if (!getMeshPrimaryMaterial(m)) continue;
    seen.add(m);
    targets.push(m);
  }
  if (!targets.length) return null;

  const fallbackRes = clampDim(opts.resolution, 1024);
  const W = clampDim(opts.width, fallbackRes);
  const H = clampDim(opts.height, fallbackRes);
  const backgroundMode = opts.backgroundMode === 'transparent'
    ? 'transparent'
    : (opts.backgroundMode === 'uv-only' ? 'uv-only' : 'solid');
  const preserveExisting = opts.preserveExisting !== false;

  isolateFolderMeshes(targets, opts.scene || null);

  let defaultBaseRgb = parseHexColor(opts.baseColor || '#ffffff');
  if (!opts.baseColor) {
    const firstMat = getMeshPrimaryMaterial(targets[0]);
    if (firstMat?.color) {
      defaultBaseRgb = [
        Math.max(0, Math.min(255, Math.round(firstMat.color.r * 255))),
        Math.max(0, Math.min(255, Math.round(firstMat.color.g * 255))),
        Math.max(0, Math.min(255, Math.round(firstMat.color.b * 255))),
      ];
    }
  }
  const baseColorHex = rgbToHex(defaultBaseRgb[0], defaultBaseRgb[1], defaultBaseRgb[2]);

  const snapshots = [];
  const packItems = [];
  let hadAnyExternal = false;

  for (let i = 0; i < targets.length; i++) {
    const mesh = targets[i];
    const geo = mesh.geometry;
    const mat = getMeshPrimaryMaterial(mesh);
    const oldMap = mat?.map || null;
    const oldTexCoord = oldMap?.texCoord === 1 ? 1 : 0;
    const oldTexBytes = preserveExisting && oldMap ? readTextureRgbaBytes(oldMap) : null;
    if (oldTexBytes) hadAnyExternal = true;
    const oldTexMatrix = (oldTexBytes && oldMap && hasNonIdentityUvTransform(oldMap))
      ? oldMap.getUvMatrix()
      : null;
    const oldMatColor = mat?.color
      ? [
          Math.max(0, Math.min(255, Math.round(mat.color.r * 255))),
          Math.max(0, Math.min(255, Math.round(mat.color.g * 255))),
          Math.max(0, Math.min(255, Math.round(mat.color.b * 255))),
        ]
      : [255, 255, 255];

    const area = computeMeshWorldSurfaceArea(mesh);
    const needsUnwrap = hasOverlappingOrMissingUVs(geo, oldTexCoord);
    let preUv = null;

    if (oldTexBytes) {
      const srcUvAttr = (oldTexCoord === 1 && geo.attributes.uv1) ? geo.attributes.uv1 : geo.attributes.uv;
      if (needsUnwrap && srcUvAttr?.array) {
        if (oldTexCoord === 1 && geo.attributes.uv1) {
          unwrapSmartAtlas(geo);
          preUv = geo.attributes.uv1?.array ? new Float32Array(geo.attributes.uv1.array) : null;
        } else {
          const origUv1 = geo.attributes.uv1 || null;
          geo.setAttribute('uv1', new Float32Array(srcUvAttr.array), 2);
          unwrapSmartAtlas(geo);
          preUv = geo.attributes.uv1?.array ? new Float32Array(geo.attributes.uv1.array) : null;
          if (origUv1) geo.attributes.uv1 = origUv1;
          else delete geo.attributes.uv1;
        }
      } else {
        if (needsUnwrap) unwrapSmartAtlas(geo);
        const curUvAttr = (oldTexCoord === 1 && geo.attributes.uv1) ? geo.attributes.uv1 : geo.attributes.uv;
        preUv = curUvAttr?.array ? new Float32Array(curUvAttr.array) : null;
        if (oldTexCoord === 1 && preUv && !needsUnwrap) {
          geo.setAttribute('uv', new Float32Array(preUv), 2);
        }
      }
    } else if (needsUnwrap) {
      unwrapSmartAtlas(geo);
    }

    const uvBounds = computeUvBounds(geo.attributes.uv, geo.index);
    const aspect = uvBounds.spanU / uvBounds.spanV;
    packItems.push({ index: i, weight: Math.sqrt(area), aspect });
    snapshots.push({
      uvBounds,
      preUv,
      oldTexBytes,
      oldTexMatrix,
      oldWrapS: oldMap?.wrapS || 'repeat',
      oldWrapT: oldMap?.wrapT || 'repeat',
      oldMatColor,
    });
  }

  const rects = packDisjointMeshRects(packItems, W, H);
  const totalPx = W * H;
  const data = new Uint8Array(totalPx * 4);
  const basePixels = new Uint8Array(totalPx * 4);

  if (backgroundMode === 'solid') {
    for (let i = 0; i < totalPx; i++) {
      const o = i * 4;
      data[o] = defaultBaseRgb[0]; data[o + 1] = defaultBaseRgb[1]; data[o + 2] = defaultBaseRgb[2]; data[o + 3] = 255;
      basePixels[o] = defaultBaseRgb[0]; basePixels[o + 1] = defaultBaseRgb[1]; basePixels[o + 2] = defaultBaseRgb[2]; basePixels[o + 3] = 255;
    }
  }

  let hasTransparentPixels = backgroundMode !== 'solid';
  for (let i = 0; i < targets.length; i++) {
    const mesh = targets[i];
    remapGeometryUvIntoRect(mesh.geometry, rects[i], snapshots[i].uvBounds);
    const meshTrans = bakeMeshSnapshotIntoAtlas(
      data,
      basePixels,
      W,
      H,
      mesh,
      snapshots[i],
      rects[i],
      backgroundMode,
      defaultBaseRgb,
      preserveExisting
    );
    if (meshTrans) hasTransparentPixels = true;
  }

  const atlasMeta = {
    version: 1,
    folderName: opts.folderName || '',
    meshUuids: targets.map((m) => m.uuid),
    rects: targets.map((m, idx) => ({
      uuid: m.uuid,
      name: m.name || '',
      x0: rects[idx].x0,
      y0: rects[idx].y0,
      x1: rects[idx].x1,
      y1: rects[idx].y1,
    })),
  };

  const sharedTex = new Texture(null, {
    mipmaps: [{ data, width: W, height: H }],
    width: W,
    height: H,
    wrapS: 'clamp',
    wrapT: 'clamp',
    minFilter: 'linear-mipmap',
    magFilter: 'linear',
    flipY: false,
    colorSpace: 'srgb',
    userData: {
      isPaintTexture: true,
      customName: opts.name || (opts.folderName ? `Atlas · ${opts.folderName}` : 'Atlas compartido'),
      paintGroupId: opts.groupId || 'default',
      backgroundMode,
      baseColorHex,
      basePixels,
      hadExternalMap: hadAnyExternal,
      sharedFolderAtlas: atlasMeta,
    },
  });
  sharedTex.needsUpdate = true;

  for (const mesh of targets) {
    const mat = getMeshPrimaryMaterial(mesh);
    if (!mat) continue;
    mat.map = sharedTex;
    if (mat.color && typeof mat.color.setHex === 'function') mat.color.setHex(0xffffff);
    if (hasTransparentPixels) {
      mat.transparent = true;
    } else if (!(typeof mat.opacity === 'number' && mat.opacity < 1)) {
      mat.transparent = false;
    }
    mat.needsUpdate = true;
    if (typeof mat.invalidate === 'function') mat.invalidate();
  }

  return sharedTex;
}

/**
 * Integra piezas nuevas agregadas dentro de una carpeta/modelo a una textura compartida existente,
 * reempacando los rectángulos UV sin solapamientos y conservando los trazos previos.
 */
export function syncNewMeshesIntoSharedAtlas(sharedTex, allFolderMeshes, opts = {}) {
  if (!sharedTex || !sharedTex.mipmaps?.[0]?.data) return null;
  const targets = [];
  const seen = new Set();
  for (const m of (Array.isArray(allFolderMeshes) ? allFolderMeshes : [])) {
    if (!m || !m.isMesh || !m.geometry?.attributes?.position || seen.has(m)) continue;
    if (!getMeshPrimaryMaterial(m)) continue;
    seen.add(m);
    targets.push(m);
  }
  if (!targets.length) return sharedTex;

  const existingMeshes = [];
  const addedMeshes = [];
  for (const m of targets) {
    const mat = getMeshPrimaryMaterial(m);
    if (mat?.map === sharedTex) existingMeshes.push(m);
    else addedMeshes.push(m);
  }
  if (!addedMeshes.length) return sharedTex;

  const oldMip = sharedTex.mipmaps[0];
  const oldW = oldMip.width;
  const oldH = oldMip.height;
  const oldData = new Uint8Array(oldMip.data);
  const oldBase = sharedTex.userData?.basePixels && sharedTex.userData.basePixels.length === oldData.length
    ? new Uint8Array(sharedTex.userData.basePixels)
    : new Uint8Array(oldData);

  const W = clampDim(opts.width, oldW);
  const H = clampDim(opts.height, oldH);
  const backgroundMode = sharedTex.userData?.backgroundMode === 'transparent'
    ? 'transparent'
    : (sharedTex.userData?.backgroundMode === 'uv-only' ? 'uv-only' : 'solid');
  const defaultBaseRgb = parseHexColor(sharedTex.userData?.baseColorHex || '#ffffff');
  const preserveExisting = opts.preserveExisting !== false;

  isolateFolderMeshes(targets, opts.scene || null);

  const ordered = [];
  const existingSet = new Set(existingMeshes);
  const packItems = [];
  const metaList = [];

  for (let i = 0; i < targets.length; i++) {
    const mesh = targets[i];
    const geo = mesh.geometry;
    const mat = getMeshPrimaryMaterial(mesh);
    const area = computeMeshWorldSurfaceArea(mesh);
    const isExisting = existingSet.has(mesh);

    if (isExisting) {
      const oldBounds = computeUvBounds(geo.attributes.uv, geo.index);
      const oldUvCopy = geo.attributes.uv?.array ? new Float32Array(geo.attributes.uv.array) : null;
      const aspect = oldBounds.spanU / oldBounds.spanV;
      packItems.push({ index: i, weight: Math.sqrt(area), aspect });
      metaList.push({ isExisting: true, oldBounds, oldUvCopy });
    } else {
      const oldMap = mat?.map || null;
      const oldTexCoord = oldMap?.texCoord === 1 ? 1 : 0;
      const oldTexBytes = preserveExisting && oldMap ? readTextureRgbaBytes(oldMap) : null;
      const oldTexMatrix = (oldTexBytes && oldMap && hasNonIdentityUvTransform(oldMap))
        ? oldMap.getUvMatrix()
        : null;
      const oldMatColor = mat?.color
        ? [
            Math.max(0, Math.min(255, Math.round(mat.color.r * 255))),
            Math.max(0, Math.min(255, Math.round(mat.color.g * 255))),
            Math.max(0, Math.min(255, Math.round(mat.color.b * 255))),
          ]
        : [255, 255, 255];

      const needsUnwrap = hasOverlappingOrMissingUVs(geo, oldTexCoord);
      let preUv = null;
      if (oldTexBytes) {
        const srcUvAttr = (oldTexCoord === 1 && geo.attributes.uv1) ? geo.attributes.uv1 : geo.attributes.uv;
        if (needsUnwrap && srcUvAttr?.array) {
          if (oldTexCoord === 1 && geo.attributes.uv1) {
            unwrapSmartAtlas(geo);
            preUv = geo.attributes.uv1?.array ? new Float32Array(geo.attributes.uv1.array) : null;
          } else {
            const origUv1 = geo.attributes.uv1 || null;
            geo.setAttribute('uv1', new Float32Array(srcUvAttr.array), 2);
            unwrapSmartAtlas(geo);
            preUv = geo.attributes.uv1?.array ? new Float32Array(geo.attributes.uv1.array) : null;
            if (origUv1) geo.attributes.uv1 = origUv1;
            else delete geo.attributes.uv1;
          }
        } else {
          if (needsUnwrap) unwrapSmartAtlas(geo);
          const curUvAttr = (oldTexCoord === 1 && geo.attributes.uv1) ? geo.attributes.uv1 : geo.attributes.uv;
          preUv = curUvAttr?.array ? new Float32Array(curUvAttr.array) : null;
          if (oldTexCoord === 1 && preUv && !needsUnwrap) {
            geo.setAttribute('uv', new Float32Array(preUv), 2);
          }
        }
      } else if (needsUnwrap) {
        unwrapSmartAtlas(geo);
      }

      const uvBounds = computeUvBounds(geo.attributes.uv, geo.index);
      const aspect = uvBounds.spanU / uvBounds.spanV;
      packItems.push({ index: i, weight: Math.sqrt(area), aspect });
      metaList.push({
        isExisting: false,
        uvBounds,
        preUv,
        oldTexBytes,
        oldTexMatrix,
        oldWrapS: oldMap?.wrapS || 'repeat',
        oldWrapT: oldMap?.wrapT || 'repeat',
        oldMatColor,
      });
    }
    ordered.push(mesh);
  }

  const newRects = packDisjointMeshRects(packItems, W, H);
  const totalPx = W * H;
  const newData = new Uint8Array(totalPx * 4);
  const newBase = new Uint8Array(totalPx * 4);

  if (backgroundMode === 'solid') {
    for (let i = 0; i < totalPx; i++) {
      const o = i * 4;
      newData[o] = defaultBaseRgb[0]; newData[o + 1] = defaultBaseRgb[1]; newData[o + 2] = defaultBaseRgb[2]; newData[o + 3] = 255;
      newBase[o] = defaultBaseRgb[0]; newBase[o + 1] = defaultBaseRgb[1]; newBase[o + 2] = defaultBaseRgb[2]; newBase[o + 3] = 255;
    }
  }

  for (let i = 0; i < ordered.length; i++) {
    const mesh = ordered[i];
    const meta = metaList[i];
    const rect = newRects[i];
    if (meta.isExisting) {
      remapGeometryUvIntoRect(mesh.geometry, rect, meta.oldBounds);
      const td = getPaintTriData(mesh, W, H, true);
      if (td && td.pixelTriOwner && meta.oldUvCopy) {
        const owner = td.pixelTriOwner;
        const gutter = td.gutterSource;
        const idx = td.idx;
        const triData = td.triUvData;
        const px0 = Math.max(0, Math.floor(rect.x0 * W) - GUTTER_RADIUS - 2);
        const px1 = Math.min(W - 1, Math.ceil(rect.x1 * W) + GUTTER_RADIUS + 2);
        const py0 = Math.max(0, Math.floor(rect.y0 * H) - GUTTER_RADIUS - 2);
        const py1 = Math.min(H - 1, Math.ceil(rect.y1 * H) + GUTTER_RADIUS + 2);
        for (let py = py0; py <= py1; py++) {
          const pv = (py + 0.5) / H;
          const row = py * W;
          for (let px = px0; px <= px1; px++) {
            const pIdx = row + px;
            const t = owner[pIdx];
            if (t < 0) continue;
            const t3 = t * 3;
            const ia = idx ? idx[t3] : t3;
            const ib = idx ? idx[t3 + 1] : t3 + 1;
            const ic = idx ? idx[t3 + 2] : t3 + 2;
            let uOld, vOld;
            if (triData && td.triUvValid?.[t]) {
              const uo = t * 11;
              const pu = (px + 0.5) / W;
              const du = pu - triData[uo];
              const dv = pv - triData[uo + 1];
              const w1 = Math.max(0, Math.min(1, (du * triData[uo + 5] - triData[uo + 4] * dv) * triData[uo + 6]));
              const w2 = Math.max(0, Math.min(1, (triData[uo + 2] * dv - du * triData[uo + 3]) * triData[uo + 6]));
              const w0 = Math.max(0, 1 - w1 - w2);
              const ws = w0 + w1 + w2 || 1;
              const bw0 = w0 / ws, bw1 = w1 / ws, bw2 = w2 / ws;
              uOld = meta.oldUvCopy[ia * 2] * bw0 + meta.oldUvCopy[ib * 2] * bw1 + meta.oldUvCopy[ic * 2] * bw2;
              vOld = meta.oldUvCopy[ia * 2 + 1] * bw0 + meta.oldUvCopy[ib * 2 + 1] * bw1 + meta.oldUvCopy[ic * 2 + 1] * bw2;
            } else {
              uOld = meta.oldUvCopy[ia * 2];
              vOld = meta.oldUvCopy[ia * 2 + 1];
            }
            const cCur = sampleRgbaBilinear(oldData, oldW, oldH, uOld, vOld, 'clamp', 'clamp');
            const cBase = sampleRgbaBilinear(oldBase, oldW, oldH, uOld, vOld, 'clamp', 'clamp');
            const po = pIdx * 4;
            newData[po] = cCur[0]; newData[po + 1] = cCur[1]; newData[po + 2] = cCur[2]; newData[po + 3] = cCur[3];
            newBase[po] = cBase[0]; newBase[po + 1] = cBase[1]; newBase[po + 2] = cBase[2]; newBase[po + 3] = cBase[3];
          }
        }
        if (gutter) {
          for (let py = py0; py <= py1; py++) {
            const row = py * W;
            for (let px = px0; px <= px1; px++) {
              const pIdx = row + px;
              const srcIdx = gutter[pIdx];
              if (owner[pIdx] !== -1 || srcIdx < 0) continue;
              const po = pIdx * 4;
              const so = srcIdx * 4;
              newData[po] = newData[so]; newData[po + 1] = newData[so + 1]; newData[po + 2] = newData[so + 2]; newData[po + 3] = newData[so + 3];
              newBase[po] = newBase[so]; newBase[po + 1] = newBase[so + 1]; newBase[po + 2] = newBase[so + 2]; newBase[po + 3] = newBase[so + 3];
            }
          }
        }
      }
    } else {
      remapGeometryUvIntoRect(mesh.geometry, rect, meta.uvBounds);
      bakeMeshSnapshotIntoAtlas(newData, newBase, W, H, mesh, meta, rect, backgroundMode, defaultBaseRgb, preserveExisting);
      const mat = getMeshPrimaryMaterial(mesh);
      if (mat) {
        mat.map = sharedTex;
        if (mat.color && typeof mat.color.setHex === 'function') mat.color.setHex(0xffffff);
        if (backgroundMode !== 'solid') mat.transparent = true;
        mat.needsUpdate = true;
        if (typeof mat.invalidate === 'function') mat.invalidate();
      }
    }
  }

  sharedTex.mipmaps = [{ data: newData, width: W, height: H }];
  sharedTex.width = W;
  sharedTex.height = H;
  sharedTex.userData = {
    ...(sharedTex.userData || {}),
    isPaintTexture: true,
    basePixels: newBase,
    sharedFolderAtlas: {
      ...(sharedTex.userData?.sharedFolderAtlas || { version: 1 }),
      meshUuids: ordered.map((m) => m.uuid),
      rects: ordered.map((m, idx) => ({
        uuid: m.uuid,
        name: m.name || '',
        x0: newRects[idx].x0,
        y0: newRects[idx].y0,
        x1: newRects[idx].x1,
        y1: newRects[idx].y1,
      })),
    },
  };
  sharedTex.needsUpdate = true;
  return sharedTex;
}

