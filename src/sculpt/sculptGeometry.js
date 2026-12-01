import { Geometry } from '../geometry/Geometry.js';
import { BufferAttribute } from '../geometry/BufferAttribute.js';

const _topoCache = new WeakMap();

export function markGeometrySculpted(mesh, geo) {
  if (geo) {
    geo._modifiedBySculpt = true;
    geo._isGeneratedSubsurf = false;
    geo.boundingBox = null;
    geo.boundingSphere = null;
  }
  if (mesh) {
    mesh._subsurfDirtyFromGeometry = true;
  }
}

export function evalFalloff(t, type) {
  if (t >= 1) return 0;
  if (t <= 0) return 1;
  if (type === 'sphere') return Math.sqrt(Math.max(0, 1 - t * t));
  if (type === 'tip') {
    const u = 1 - t;
    return u * u;
  }
  const u = 1 - t * t;
  return u * u;
}

/**
 * Construye y cachea el mapa de vértices soldados (evita grietas en costuras UV o esquinas)
 * y la lista de adyacencia topológica para el pincel Suavizar y normales suaves.
 */
export function prepareSculptGeometry(geo) {
  if (!geo || !geo.attributes || !geo.attributes.position) return null;
  const posAttr = geo.attributes.position;
  const vCount = posAttr.count;
  const idxAttr = geo.index || null;
  const idxVer = idxAttr ? idxAttr.version : -1;

  let topo = _topoCache.get(geo);
  if (
    topo &&
    topo.vCount === vCount &&
    topo.idxVer === idxVer &&
    topo.posAttr === posAttr &&
    topo.posVer === posAttr.version
  ) {
    return topo;
  }

  const pos = posAttr.array;
  const bb = geo.getBoundingBox();
  const dx = bb ? bb.max.x - bb.min.x : 1;
  const dy = bb ? bb.max.y - bb.min.y : 1;
  const dz = bb ? bb.max.z - bb.min.z : 1;
  const diag = Math.hypot(dx, dy, dz) || 1;
  const eps = Math.max(1e-6, diag * 1e-5);
  const invEps = 1 / eps;

  const map = new Map();
  const weldOf = new Int32Array(vCount);
  const groupCounts = [];

  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const kx = Math.round(pos[o] * invEps);
    const ky = Math.round(pos[o + 1] * invEps);
    const kz = Math.round(pos[o + 2] * invEps);
    const key = `${kx},${ky},${kz}`;
    let w = map.get(key);
    if (w === undefined) {
      w = groupCounts.length;
      map.set(key, w);
      groupCounts.push(0);
    }
    weldOf[i] = w;
    groupCounts[w]++;
  }

  const W = groupCounts.length;
  const weldOffsets = new Int32Array(W + 1);
  for (let w = 0; w < W; w++) weldOffsets[w + 1] = weldOffsets[w] + groupCounts[w];

  const writeCursor = new Int32Array(W);
  const weldMembers = new Int32Array(vCount);
  for (let i = 0; i < vCount; i++) {
    const w = weldOf[i];
    weldMembers[weldOffsets[w] + writeCursor[w]++] = i;
  }

  const idx = idxAttr ? idxAttr.array : null;
  const tris = idx ? (idx.length / 3) | 0 : (vCount / 3) | 0;
  const triWeld = new Int32Array(tris * 3);
  const adjSets = new Array(W);
  for (let w = 0; w < W; w++) adjSets[w] = new Set();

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
    if (wa !== wb) { adjSets[wa].add(wb); adjSets[wb].add(wa); }
    if (wb !== wc) { adjSets[wb].add(wc); adjSets[wc].add(wb); }
    if (wc !== wa) { adjSets[wc].add(wa); adjSets[wa].add(wc); }
  }

  const adjOffsets = new Int32Array(W + 1);
  let totalAdj = 0;
  for (let w = 0; w < W; w++) {
    adjOffsets[w] = totalAdj;
    totalAdj += adjSets[w].size;
  }
  adjOffsets[W] = totalAdj;
  const adjNeighbors = new Int32Array(totalAdj);
  let ptr = 0;
  for (let w = 0; w < W; w++) {
    for (const nb of adjSets[w]) adjNeighbors[ptr++] = nb;
  }

  topo = {
    vCount,
    idxVer,
    posAttr,
    posVer: posAttr.version,
    W,
    tris,
    weldOf,
    weldOffsets,
    weldMembers,
    triWeld,
    adjOffsets,
    adjNeighbors,
    weldNormals: new Float32Array(W * 3),
    smoothBuf: new Float32Array(W * 3),
    activeWelds: new Int32Array(W),
    activeWeights: new Float32Array(W),
    activeCount: 0,
  };
  _topoCache.set(geo, topo);
  return topo;
}

/**
 * Recalcula normales suaves respetando grupos soldados (sin costuras ni aristas rotas).
 */
export function computeWeldedNormals(geo, topo = null) {
  topo = topo || prepareSculptGeometry(geo);
  if (!topo) return;
  const posAttr = geo.attributes.position;
  if (!posAttr) return;
  const pos = posAttr.array;

  let norAttr = geo.attributes.normal;
  if (!norAttr || norAttr.array.length !== pos.length) {
    norAttr = new BufferAttribute(new Float32Array(pos.length), 3);
    geo.attributes.normal = norAttr;
  }
  const nor = norAttr.array;

  const { W, tris, triWeld, weldOffsets, weldMembers, weldNormals } = topo;
  weldNormals.fill(0);

  for (let t = 0; t < tris; t++) {
    const t3 = t * 3;
    const wa = triWeld[t3];
    const wb = triWeld[t3 + 1];
    const wc = triWeld[t3 + 2];
    const ia = weldMembers[weldOffsets[wa]] * 3;
    const ib = weldMembers[weldOffsets[wb]] * 3;
    const ic = weldMembers[weldOffsets[wc]] * 3;

    const ax = pos[ia], ay = pos[ia + 1], az = pos[ia + 2];
    const e1x = pos[ib] - ax, e1y = pos[ib + 1] - ay, e1z = pos[ib + 2] - az;
    const e2x = pos[ic] - ax, e2y = pos[ic + 1] - ay, e2z = pos[ic + 2] - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;

    const wa3 = wa * 3, wb3 = wb * 3, wc3 = wc * 3;
    weldNormals[wa3] += nx; weldNormals[wa3 + 1] += ny; weldNormals[wa3 + 2] += nz;
    weldNormals[wb3] += nx; weldNormals[wb3 + 1] += ny; weldNormals[wb3 + 2] += nz;
    weldNormals[wc3] += nx; weldNormals[wc3 + 1] += ny; weldNormals[wc3 + 2] += nz;
  }

  for (let w = 0; w < W; w++) {
    const w3 = w * 3;
    let nx = weldNormals[w3], ny = weldNormals[w3 + 1], nz = weldNormals[w3 + 2];
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    const start = weldOffsets[w], end = weldOffsets[w + 1];
    for (let k = start; k < end; k++) {
      const m3 = weldMembers[k] * 3;
      nor[m3] = nx; nor[m3 + 1] = ny; nor[m3 + 2] = nz;
    }
  }
  norAttr.needsUpdate = true;
}

/**
 * Subdivide una geometría triangular por punto medio (cada triángulo -> 4 triángulos).
 * Preserva position, normal, uv, uv1 y color; suelda puntos medios de aristas compartidas.
 */
export function subdivideGeometry(geo, levels = 1, opts = {}) {
  if (!geo || !geo.attributes || !geo.attributes.position) {
    throw new Error('Geometría inválida para subdividir.');
  }
  const maxTriangles = opts.maxTriangles ?? 250000;
  let curPos = geo.attributes.position.array.slice();
  let curNor = geo.attributes.normal ? geo.attributes.normal.array.slice() : null;
  let curUv = geo.attributes.uv ? geo.attributes.uv.array.slice() : null;
  let curUv1 = geo.attributes.uv1 ? geo.attributes.uv1.array.slice() : null;
  let curCol = geo.attributes.color ? geo.attributes.color.array.slice() : null;
  let curSkinIdx = geo.attributes.skinIndex ? geo.attributes.skinIndex.array.slice() : null;
  let curSkinWt = geo.attributes.skinWeight ? geo.attributes.skinWeight.array.slice() : null;
  const colSize = geo.attributes.color ? geo.attributes.color.itemSize : 0;

  let curIdx;
  if (geo.index) {
    curIdx = Array.from(geo.index.array);
  } else {
    const n = geo.attributes.position.count;
    curIdx = new Array(n);
    for (let i = 0; i < n; i++) curIdx[i] = i;
  }

  const steps = Math.max(1, Math.min(4, levels | 0));
  for (let lv = 0; lv < steps; lv++) {
    const tris = (curIdx.length / 3) | 0;
    if (tris * 4 > maxTriangles) {
      throw new Error(`La subdivisión superaría el límite de ${maxTriangles.toLocaleString()} triángulos.`);
    }

    const pos = Array.from(curPos);
    const nor = curNor ? Array.from(curNor) : null;
    const uv = curUv ? Array.from(curUv) : null;
    const uv1 = curUv1 ? Array.from(curUv1) : null;
    const col = curCol ? Array.from(curCol) : null;
    const skinIdx = curSkinIdx ? Array.from(curSkinIdx) : null;
    const skinWt = curSkinWt ? Array.from(curSkinWt) : null;
    const nextIdx = [];
    const midCache = new Map();

    const getMid = (a, b) => {
      const lo = a < b ? a : b;
      const hi = a < b ? b : a;
      const key = `${lo}_${hi}`;
      let m = midCache.get(key);
      if (m !== undefined) return m;
      m = (pos.length / 3) | 0;
      midCache.set(key, m);

      const a3 = lo * 3, b3 = hi * 3;
      pos.push(
        (pos[a3] + pos[b3]) * 0.5,
        (pos[a3 + 1] + pos[b3 + 1]) * 0.5,
        (pos[a3 + 2] + pos[b3 + 2]) * 0.5
      );
      if (nor) {
        let nx = nor[a3] + nor[b3];
        let ny = nor[a3 + 1] + nor[b3 + 1];
        let nz = nor[a3 + 2] + nor[b3 + 2];
        const l = Math.hypot(nx, ny, nz) || 1;
        nor.push(nx / l, ny / l, nz / l);
      }
      if (uv) {
        const a2 = lo * 2, b2 = hi * 2;
        uv.push((uv[a2] + uv[b2]) * 0.5, (uv[a2 + 1] + uv[b2 + 1]) * 0.5);
      }
      if (uv1) {
        const a2 = lo * 2, b2 = hi * 2;
        uv1.push((uv1[a2] + uv1[b2]) * 0.5, (uv1[a2 + 1] + uv1[b2 + 1]) * 0.5);
      }
      if (col && colSize > 0) {
        const ac = lo * colSize, bc = hi * colSize;
        for (let k = 0; k < colSize; k++) {
          col.push((col[ac + k] + col[bc + k]) * 0.5);
        }
      }
      if (skinIdx && skinWt) {
        const influences = new Map();
        const addSide = (base) => {
          for (let k = 0; k < 4; k++) {
            const w = skinWt[base + k] * 0.5;
            if (w <= 0) continue;
            const bi = Math.round(skinIdx[base + k]) | 0;
            influences.set(bi, (influences.get(bi) || 0) + w);
          }
        };
        addSide(lo * 4);
        addSide(hi * 4);
        const top = Array.from(influences.entries()).sort((x, y) => y[1] - x[1]).slice(0, 4);
        let wSum = 0;
        for (let k = 0; k < top.length; k++) wSum += top[k][1];
        const inv = wSum > 1e-6 ? 1 / wSum : 0;
        for (let k = 0; k < 4; k++) {
          if (k < top.length && inv > 0) {
            skinIdx.push(top[k][0]);
            skinWt.push(top[k][1] * inv);
          } else {
            skinIdx.push(0);
            skinWt.push(0);
          }
        }
      }
      return m;
    };

    for (let t = 0; t < tris; t++) {
      const t3 = t * 3;
      const i0 = curIdx[t3], i1 = curIdx[t3 + 1], i2 = curIdx[t3 + 2];
      const m01 = getMid(i0, i1);
      const m12 = getMid(i1, i2);
      const m20 = getMid(i2, i0);
      nextIdx.push(
        i0, m01, m20,
        m01, i1, m12,
        m20, m12, i2,
        m01, m12, m20
      );
    }

    curPos = new Float32Array(pos);
    if (nor) curNor = new Float32Array(nor);
    if (uv) curUv = new Float32Array(uv);
    if (uv1) curUv1 = new Float32Array(uv1);
    if (col) curCol = new Float32Array(col);
    if (skinIdx) curSkinIdx = new Float32Array(skinIdx);
    if (skinWt) curSkinWt = new Float32Array(skinWt);
    curIdx = nextIdx;
  }

  const out = new Geometry();
  out.setAttribute('position', curPos, 3);
  if (curNor) out.setAttribute('normal', curNor, 3);
  if (curUv) out.setAttribute('uv', curUv, 2);
  if (curUv1) out.setAttribute('uv1', curUv1, 2);
  if (curCol && colSize > 0) out.setAttribute('color', curCol, colSize);
  if (curSkinIdx) out.setAttribute('skinIndex', curSkinIdx, 4);
  if (curSkinWt) out.setAttribute('skinWeight', curSkinWt, 4);
  out.setIndex(curIdx);
  if (!curNor || opts.smoothNormals !== false) {
    computeWeldedNormals(out);
  }
  return out;
}
