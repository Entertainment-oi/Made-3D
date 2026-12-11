import { HistoryManager } from '../core/HistoryManager.js';
import { Texture } from '../textures/Texture.js';
import { parseHexColor, rgbToHex, wrapUnit } from './colorUtils.js';
import {
  GUTTER_RADIUS,
  _triCache,
  getMeshPrimaryMaterial,
  hasOverlappingOrMissingUVs,
  buildWeldedTopology,
  tryDualHemisphereSmoothAtlas,
  buildChartedAtlas,
  commitUnwrappedUVs,
  unwrapSmartAtlas,
  getPaintTriData,
  readTextureRgbaBytes,
  sampleRgbaBilinear,
} from './uvAtlas.js';
import { Painter } from './Painter.js';

function getTexBackgroundMode(tex) {
  const m = tex?.userData?.backgroundMode;
  if (m === 'transparent' || m === 'uv-only') return m;
  return 'solid';
}

function getIslandFillRgba(tex, mat) {
  if (getTexBackgroundMode(tex) === 'transparent') {
    return [0, 0, 0, 0];
  }
  const hex = tex?.userData?.baseColorHex;
  if (hex) {
    const [r, g, b] = parseHexColor(hex);
    return [r, g, b, 255];
  }
  if (mat?.color) {
    return [
      Math.max(0, Math.min(255, Math.round(mat.color.r * 255))),
      Math.max(0, Math.min(255, Math.round(mat.color.g * 255))),
      Math.max(0, Math.min(255, Math.round(mat.color.b * 255))),
      255,
    ];
  }
  return [255, 255, 255, 255];
}

function getOuterBackgroundRgba(tex, mat) {
  const mode = getTexBackgroundMode(tex);
  if (mode === 'transparent' || mode === 'uv-only') {
    return [0, 0, 0, 0];
  }
  return getIslandFillRgba(tex, mat);
}

function hasNonIdentityTexTransform(tex) {
  if (!tex) return false;
  const rx = tex.repeat?.x ?? 1;
  const ry = tex.repeat?.y ?? 1;
  const ox = tex.offset?.x ?? 0;
  const oy = tex.offset?.y ?? 0;
  const rot = tex.rotation || 0;
  return (
    Math.abs(rx - 1) > 1e-5 ||
    Math.abs(ry - 1) > 1e-5 ||
    Math.abs(ox) > 1e-5 ||
    Math.abs(oy) > 1e-5 ||
    Math.abs(rot) > 1e-5
  );
}

function resetTexUvTransform(tex, { clampWrap = true } = {}) {
  if (!tex) return;
  if (tex.repeat?.set) tex.repeat.set(1, 1);
  if (tex.offset?.set) tex.offset.set(0, 0);
  if (tex.center?.set) tex.center.set(0, 0);
  tex.rotation = 0;
  tex.texCoord = 0;
  tex.flipY = false;
  if (clampWrap) {
    tex.wrapS = 'clamp';
    tex.wrapT = 'clamp';
  }
}

function captureTexState(tex) {
  if (!tex) return null;
  return {
    wrapS: tex.wrapS || 'clamp',
    wrapT: tex.wrapT || 'clamp',
    repeat: [tex.repeat?.x ?? 1, tex.repeat?.y ?? 1],
    offset: [tex.offset?.x ?? 0, tex.offset?.y ?? 0],
    center: [tex.center?.x ?? 0, tex.center?.y ?? 0],
    rotation: tex.rotation || 0,
    texCoord: tex.texCoord || 0,
  };
}

function restoreTexState(tex, state) {
  if (!tex || !state) return;
  tex.wrapS = state.wrapS || 'clamp';
  tex.wrapT = state.wrapT || 'clamp';
  if (tex.repeat?.set && state.repeat) tex.repeat.set(state.repeat[0], state.repeat[1]);
  if (tex.offset?.set && state.offset) tex.offset.set(state.offset[0], state.offset[1]);
  if (tex.center?.set && state.center) tex.center.set(state.center[0], state.center[1]);
  tex.rotation = state.rotation || 0;
  tex.texCoord = state.texCoord || 0;
}

function dilateGutterFull(data, baseData, owner, gutter, W, H, minX = 0, minY = 0, maxX = W - 1, maxY = H - 1) {
  if (!owner || !gutter) return;
  const x0 = Math.max(0, minX);
  const y0 = Math.max(0, minY);
  const x1 = Math.min(W - 1, maxX);
  const y1 = Math.min(H - 1, maxY);
  for (let py = y0; py <= y1; py++) {
    const row = py * W;
    for (let px = x0; px <= x1; px++) {
      const pIdx = row + px;
      if (owner[pIdx] !== -1) continue;
      const srcIdx = gutter[pIdx];
      if (srcIdx < 0) continue;
      const po = pIdx * 4;
      const so = srcIdx * 4;
      data[po] = data[so];
      data[po + 1] = data[so + 1];
      data[po + 2] = data[so + 2];
      data[po + 3] = data[so + 3];
      if (baseData) {
        baseData[po] = baseData[so];
        baseData[po + 1] = baseData[so + 1];
        baseData[po + 2] = baseData[so + 2];
        baseData[po + 3] = baseData[so + 3];
      }
    }
  }
}

/**
 * Agrupa los triángulos de una geometría en islas conectadas en el espacio UV.
 * - Un cubo desplegado devuelve 6 islas (una por cara).
 * - Una esfera bi-hemisférica devuelve 2 islas (2 círculos).
 */
export function buildUvIslands(geo) {
  const posAttr = geo?.attributes?.position;
  const uvAttr = geo?.attributes?.uv;
  if (!posAttr || !uvAttr || !uvAttr.array) {
    return { triCount: 0, triIsland: new Int32Array(0), islandTris: [] };
  }
  const idx = geo.index ? geo.index.array : null;
  const tris = idx ? (idx.length / 3) | 0 : (posAttr.count / 3) | 0;
  if (!tris) {
    return { triCount: 0, triIsland: new Int32Array(0), islandTris: [] };
  }

  const uv = uvAttr.array;
  const vertToTris = new Map();
  const uvKeyToTris = new Map();

  for (let t = 0; t < tris; t++) {
    const t3 = t * 3;
    for (let k = 0; k < 3; k++) {
      const vi = idx ? idx[t3 + k] : t3 + k;
      let listV = vertToTris.get(vi);
      if (!listV) {
        listV = [];
        vertToTris.set(vi, listV);
      }
      listV.push(t);

      const u = uv[vi * 2];
      const v = uv[vi * 2 + 1];
      const uk = `${Math.round(u * 10000)},${Math.round(v * 10000)}`;
      let listUv = uvKeyToTris.get(uk);
      if (!listUv) {
        listUv = [];
        uvKeyToTris.set(uk, listUv);
      }
      listUv.push(t);
    }
  }

  const triIsland = new Int32Array(tris).fill(-1);
  const islandTris = [];
  const queue = [];

  for (let start = 0; start < tris; start++) {
    if (triIsland[start] !== -1) continue;
    const cid = islandTris.length;
    const group = [];
    triIsland[start] = cid;
    queue.length = 0;
    queue.push(start);
    let qHead = 0;

    while (qHead < queue.length) {
      const cur = queue[qHead++];
      group.push(cur);
      const t3 = cur * 3;
      for (let k = 0; k < 3; k++) {
        const vi = idx ? idx[t3 + k] : t3 + k;
        const nbs = vertToTris.get(vi);
        if (nbs) {
          for (let i = 0; i < nbs.length; i++) {
            const nt = nbs[i];
            if (triIsland[nt] === -1) {
              triIsland[nt] = cid;
              queue.push(nt);
            }
          }
        }
        const u = uv[vi * 2];
        const v = uv[vi * 2 + 1];
        const uk = `${Math.round(u * 10000)},${Math.round(v * 10000)}`;
        const uNbs = uvKeyToTris.get(uk);
        if (uNbs && uNbs.length > 1) {
          // Conectar si comparten dos esquinas UV (misma arista cosida)
          const viNext = idx ? idx[t3 + ((k + 1) % 3)] : t3 + ((k + 1) % 3);
          const uNext = uv[viNext * 2];
          const vNext = uv[viNext * 2 + 1];
          for (let i = 0; i < uNbs.length; i++) {
            const nt = uNbs[i];
            if (triIsland[nt] !== -1) continue;
            const nt3 = nt * 3;
            let matchesOther = false;
            for (let m = 0; m < 3; m++) {
              const nv = idx ? idx[nt3 + m] : nt3 + m;
              if (
                Math.abs(uv[nv * 2] - uNext) < 2e-4 &&
                Math.abs(uv[nv * 2 + 1] - vNext) < 2e-4
              ) {
                matchesOther = true;
                break;
              }
            }
            if (matchesOther) {
              triIsland[nt] = cid;
              queue.push(nt);
            }
          }
        }
      }
    }
    islandTris.push(group);
  }

  return { triCount: tris, triIsland, islandTris };
}

/**
 * Aísla cada triángulo de la geometría para que sus vértices UV sean independientes
 * y cada triángulo pueda moverse/escalarse/rotarse individualmente.
 */
export function splitGeometryTrianglesIsolated(geo) {
  const posAttr = geo?.attributes?.position;
  if (!posAttr || !posAttr.array) {
    return { triCount: 0, triIsland: new Int32Array(0), islandTris: [] };
  }
  const idx = geo.index ? geo.index.array : null;
  const tris = idx ? (idx.length / 3) | 0 : (posAttr.count / 3) | 0;
  const newVCount = tris * 3;

  const isAlreadyIsolated =
    idx &&
    posAttr.count === newVCount &&
    idx.length === newVCount &&
    idx[0] === 0 &&
    idx[newVCount - 1] === newVCount - 1;

  if (!isAlreadyIsolated) {
    const copyAttr = (attr, fallbackSize) => {
      if (!attr || !attr.array) return null;
      const s = attr.itemSize || fallbackSize;
      const src = attr.array;
      const dst = new Float32Array(newVCount * s);
      for (let t = 0; t < tris; t++) {
        const t3 = t * 3;
        for (let k = 0; k < 3; k++) {
          const si = (idx ? idx[t3 + k] : t3 + k) * s;
          const di = (t3 + k) * s;
          for (let j = 0; j < s; j++) dst[di + j] = src[si + j];
        }
      }
      return dst;
    };

    const posNew = copyAttr(geo.attributes.position, 3);
    const norNew = copyAttr(geo.attributes.normal, 3);
    const uvNew = copyAttr(geo.attributes.uv, 2);
    const uv1New = copyAttr(geo.attributes.uv1, 2);
    const colNew = copyAttr(geo.attributes.color, geo.attributes.color?.itemSize || 3);
    const skinIdxNew = copyAttr(geo.attributes.skinIndex, 4);
    const skinWtNew = copyAttr(geo.attributes.skinWeight, 4);

    if (posNew) geo.setAttribute('position', posNew, 3);
    if (norNew) geo.setAttribute('normal', norNew, 3);
    if (uvNew) geo.setAttribute('uv', uvNew, 2);
    if (uv1New) geo.setAttribute('uv1', uv1New, 2);
    if (colNew) geo.setAttribute('color', colNew, geo.attributes.color.itemSize || 3);
    if (skinIdxNew) geo.setAttribute('skinIndex', skinIdxNew, 4);
    if (skinWtNew) geo.setAttribute('skinWeight', skinWtNew, 4);

    const newIndices = newVCount <= 65535 ? new Uint16Array(newVCount) : new Uint32Array(newVCount);
    for (let i = 0; i < newVCount; i++) newIndices[i] = i;
    geo.setIndex(newIndices);
    geo.boundingBox = null;
    geo.boundingSphere = null;
  }

  geo._customUnwrappedUvs = true;
  geo._dualHemiUvAtlas = false;
  _triCache.delete(geo);

  const triIsland = new Int32Array(tris);
  const islandTris = new Array(tris);
  for (let t = 0; t < tris; t++) {
    triIsland[t] = t;
    islandTris[t] = [t];
  }
  return { triCount: tris, triIsland, islandTris };
}

function splitSharedVerticesAcrossUnits(geo, units) {
  const posAttr = geo?.attributes?.position;
  const uvAttr = geo?.attributes?.uv;
  if (!posAttr || !uvAttr || !units || !units.length) return false;
  const idxAttr = geo.index || null;
  const idx = idxAttr ? idxAttr.array : null;
  const tris = idx ? (idx.length / 3) | 0 : (posAttr.count / 3) | 0;
  if (!tris) return false;

  const vCount = posAttr.count;
  const vertFirstUnit = new Int32Array(vCount).fill(-1);
  const triUnit = new Int32Array(tris).fill(0);
  let needsSplit = false;

  for (let ui = 0; ui < units.length; ui++) {
    const trisList = units[ui];
    for (let ti = 0; ti < trisList.length; ti++) {
      const t = trisList[ti];
      if (t < 0 || t >= tris) continue;
      triUnit[t] = ui;
      const t3 = t * 3;
      for (let k = 0; k < 3; k++) {
        const vi = idx ? idx[t3 + k] : t3 + k;
        if (vertFirstUnit[vi] === -1) vertFirstUnit[vi] = ui;
        else if (vertFirstUnit[vi] !== ui) needsSplit = true;
      }
    }
  }

  if (!needsSplit) return false;

  const pairToNewVert = new Map();
  const newIndices = new Uint32Array(tris * 3);
  const srcOrigList = [];

  for (let t = 0; t < tris; t++) {
    const uId = triUnit[t];
    const t3 = t * 3;
    for (let k = 0; k < 3; k++) {
      const vi = idx ? idx[t3 + k] : t3 + k;
      const key = `${vi}_${uId}`;
      let nvi = pairToNewVert.get(key);
      if (nvi === undefined) {
        nvi = srcOrigList.length;
        pairToNewVert.set(key, nvi);
        srcOrigList.push(vi);
      }
      newIndices[t3 + k] = nvi;
    }
  }

  const newVCount = srcOrigList.length;
  const copyAttr = (attr, fallbackSize) => {
    if (!attr || !attr.array) return null;
    const s = attr.itemSize || fallbackSize;
    const src = attr.array;
    const dst = new Float32Array(newVCount * s);
    for (let i = 0; i < newVCount; i++) {
      const si = srcOrigList[i] * s;
      const di = i * s;
      for (let j = 0; j < s; j++) dst[di + j] = src[si + j];
    }
    return dst;
  };

  const posNew = copyAttr(geo.attributes.position, 3);
  const norNew = copyAttr(geo.attributes.normal, 3);
  const uvNew = copyAttr(geo.attributes.uv, 2);
  const uv1New = copyAttr(geo.attributes.uv1, 2);
  const colNew = copyAttr(geo.attributes.color, geo.attributes.color?.itemSize || 3);
  const skinIdxNew = copyAttr(geo.attributes.skinIndex, 4);
  const skinWtNew = copyAttr(geo.attributes.skinWeight, 4);

  if (posNew) geo.setAttribute('position', posNew, 3);
  if (norNew) geo.setAttribute('normal', norNew, 3);
  if (uvNew) geo.setAttribute('uv', uvNew, 2);
  if (uv1New) geo.setAttribute('uv1', uv1New, 2);
  if (colNew) geo.setAttribute('color', colNew, geo.attributes.color.itemSize || 3);
  if (skinIdxNew) geo.setAttribute('skinIndex', skinIdxNew, 4);
  if (skinWtNew) geo.setAttribute('skinWeight', skinWtNew, 4);

  geo.setIndex(newVCount <= 65535 ? new Uint16Array(newIndices) : newIndices);
  geo.boundingBox = null;
  geo.boundingSphere = null;
  _triCache.delete(geo);
  return true;
}

function buildUnitTangentCoords(posArr, idx, trisList) {
  let anx = 0;
  let any = 0;
  let anz = 0;
  const verts = [];
  const seen = new Set();

  for (let ti = 0; ti < trisList.length; ti++) {
    const t = trisList[ti];
    const t3 = t * 3;
    const ia = idx ? idx[t3] : t3;
    const ib = idx ? idx[t3 + 1] : t3 + 1;
    const ic = idx ? idx[t3 + 2] : t3 + 2;
    for (const vi of [ia, ib, ic]) {
      if (!seen.has(vi)) {
        seen.add(vi);
        verts.push(vi);
      }
    }
    const pa = ia * 3, pb = ib * 3, pc = ic * 3;
    const ax = posArr[pa], ay = posArr[pa + 1], az = posArr[pa + 2];
    const e1x = posArr[pb] - ax, e1y = posArr[pb + 1] - ay, e1z = posArr[pb + 2] - az;
    const e2x = posArr[pc] - ax, e2y = posArr[pc + 1] - ay, e2z = posArr[pc + 2] - az;
    anx += e1y * e2z - e1z * e2y;
    any += e1z * e2x - e1x * e2z;
    anz += e1x * e2y - e1y * e2x;
  }

  const nLen = Math.hypot(anx, any, anz);
  const nx = nLen > 1e-12 ? anx / nLen : 0;
  const ny = nLen > 1e-12 ? any / nLen : 1;
  const nz = nLen > 1e-12 ? anz / nLen : 0;

  let rx = 0, ry = 1, rz = 0;
  if (Math.abs(ny) > 0.85) {
    rx = 1;
    ry = 0;
    rz = 0;
  }
  let ux = ry * nz - rz * ny;
  let uy = rz * nx - rx * nz;
  let uz = rx * ny - ry * nx;
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul;
  uy /= ul;
  uz /= ul;

  let vx = ny * uz - nz * uy;
  let vy = nz * ux - nx * uz;
  let vz = nx * uy - ny * ux;
  const vl = Math.hypot(vx, vy, vz) || 1;
  vx /= vl;
  vy /= vl;
  vz /= vl;

  const coords = new Map();
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;

  for (let i = 0; i < verts.length; i++) {
    const vi = verts[i];
    const o = vi * 3;
    const px = posArr[o], py = posArr[o + 1], pz = posArr[o + 2];
    const pu = px * ux + py * uy + pz * uz;
    const pv = px * vx + py * vy + pz * vz;
    coords.set(vi, [pu, pv]);
    if (pu < minU) minU = pu;
    if (pu > maxU) maxU = pu;
    if (pv < minV) minV = pv;
    if (pv > maxV) maxV = pv;
  }

  const spanU = Math.max(1e-5, maxU - minU);
  const spanV = Math.max(1e-5, maxV - minV);
  for (const [vi, pt] of coords.entries()) {
    pt[0] -= minU;
    pt[1] -= minV;
    void vi;
  }
  return { coords, spanU, spanV, verts };
}

function packUnitsUniformExact(items, texW, texH) {
  // items: [{ index, w, h }] -> devuelve { scale, placements: [{ x, y, w, h }] } conservando relación de aspecto exacta y separación segura para gutter
  const n = items.length;
  if (!n) return { scale: 1, placements: [] };

  const minDim = Math.max(64, Math.min(texW || 512, texH || 512));
  const estCols = Math.max(1, Math.ceil(Math.sqrt(n)));
  const desiredGap = (GUTTER_RADIUS * 2 + 4) / minDim;
  const gapNorm = Math.max(2 / minDim, Math.min(desiredGap, 0.36 / estCols));
  const outerPad = Math.max(1.5 / minDim, Math.min((GUTTER_RADIUS + 3) / minDim, gapNorm * 0.65));
  const usable = Math.max(0.1, 1 - outerPad * 2);

  if (n === 1) {
    const it = items[0];
    const s = Math.min(usable / Math.max(1e-5, it.w), usable / Math.max(1e-5, it.h));
    const pw = it.w * s;
    const ph = it.h * s;
    return {
      scale: s,
      placements: [
        {
          x: outerPad + (usable - pw) * 0.5,
          y: outerPad + (usable - ph) * 0.5,
          w: pw,
          h: ph,
        },
      ],
    };
  }

  const order = items.slice().sort((a, b) => b.h - a.h || b.w - a.w);
  let totalRawArea = 0;
  let maxRawW = 0;
  for (let i = 0; i < order.length; i++) {
    const it = order[i];
    totalRawArea += it.w * it.h;
    if (it.w > maxRawW) maxRawW = it.w;
  }
  const sideRef = Math.max(1e-5, maxRawW, Math.sqrt(totalRawArea));

  const tryShelfPartition = (targetRawW) => {
    const rows = [];
    let curRow = { items: [], sumW: 0, maxH: 0 };

    for (let i = 0; i < order.length; i++) {
      const it = order[i];
      if (curRow.items.length > 0 && curRow.sumW + it.w > targetRawW) {
        rows.push(curRow);
        curRow = { items: [], sumW: 0, maxH: 0 };
      }
      curRow.items.push(it);
      curRow.sumW += it.w;
      if (it.h > curRow.maxH) curRow.maxH = it.h;
    }
    if (curRow.items.length > 0) rows.push(curRow);

    let sumRowMaxH = 0;
    let maxScale = Infinity;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const rowGapSpace = Math.max(0, row.items.length - 1) * gapNorm;
      const availW = usable - rowGapSpace;
      if (availW <= 1e-4) return null;
      const rowScale = availW / Math.max(1e-5, row.sumW);
      if (rowScale < maxScale) maxScale = rowScale;
      sumRowMaxH += row.maxH;
    }

    const colGapSpace = Math.max(0, rows.length - 1) * gapNorm;
    const availH = usable - colGapSpace;
    if (availH <= 1e-4) return null;
    const hScale = availH / Math.max(1e-5, sumRowMaxH);
    if (hScale < maxScale) maxScale = hScale;
    if (!Number.isFinite(maxScale) || maxScale <= 0) return null;

    const usedH = sumRowMaxH * maxScale + colGapSpace;
    let maxUsedW = 0;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const rw = row.sumW * maxScale + Math.max(0, row.items.length - 1) * gapNorm;
      if (rw > maxUsedW) maxUsedW = rw;
    }

    return { scale: maxScale, rows, usedW: maxUsedW, usedH };
  };

  let best = null;
  const steps = 18;
  for (let s = 0; s <= steps; s++) {
    const f = 0.75 + (s / steps) * 2.1;
    const cand = tryShelfPartition(Math.max(maxRawW, sideRef * f));
    if (cand && (!best || cand.scale > best.scale)) {
      best = cand;
    }
  }

  // Fallback robusto por si hay muchas piezas en una fila estrecha
  if (!best) {
    const rows = order.map((it) => ({ items: [it], sumW: it.w, maxH: it.h }));
    const colGapSpace = Math.max(0, rows.length - 1) * gapNorm;
    const availH = Math.max(0.02, usable - colGapSpace);
    const sumH = rows.reduce((acc, r) => acc + r.maxH, 0) || 1;
    const fallbackScale = Math.min(availH / sumH, usable / Math.max(1e-5, maxRawW));
    best = {
      scale: fallbackScale,
      rows,
      usedW: maxRawW * fallbackScale,
      usedH: sumH * fallbackScale + colGapSpace,
    };
  }

  const s = best.scale;
  const offX = outerPad + Math.max(0, (usable - best.usedW) * 0.5);
  const offY = outerPad + Math.max(0, (usable - best.usedH) * 0.5);
  const placements = new Array(n);

  let yCursor = offY;
  for (let r = 0; r < best.rows.length; r++) {
    const row = best.rows[r];
    let xCursor = offX;
    for (let j = 0; j < row.items.length; j++) {
      const it = row.items[j];
      const pw = it.w * s;
      const ph = it.h * s;
      placements[it.index] = {
        x: xCursor,
        y: yCursor,
        w: pw,
        h: ph,
      };
      xCursor += pw + gapNorm;
    }
    yCursor += row.maxH * s + gapNorm;
  }

  return { scale: s, placements };
}

function bakeOldTextureOntoCurrentUvs(
  oldUvArr,
  oldIdxArr,
  oldRgba,
  oldW,
  oldH,
  mesh,
  dstData,
  dstBaseData,
  W,
  H,
  outerBgRgba,
  opts = {}
) {
  const wrapS = opts.wrapS || 'clamp';
  const wrapT = opts.wrapT || 'clamp';
  const oldBaseRgba = opts.oldBaseRgba || null;
  const uvMatrix = opts.uvMatrix || null;
  const bg0 = outerBgRgba[0] ?? 0;
  const bg1 = outerBgRgba[1] ?? 0;
  const bg2 = outerBgRgba[2] ?? 0;
  const bg3 = outerBgRgba[3] ?? 0;

  const totalPx = W * H;
  for (let i = 0; i < totalPx; i++) {
    const o = i * 4;
    dstData[o] = bg0;
    dstData[o + 1] = bg1;
    dstData[o + 2] = bg2;
    dstData[o + 3] = bg3;
    if (dstBaseData) {
      dstBaseData[o] = bg0;
      dstBaseData[o + 1] = bg1;
      dstBaseData[o + 2] = bg2;
      dstBaseData[o + 3] = bg3;
    }
  }

  if (!oldRgba || !oldUvArr) return;
  const td = getPaintTriData(mesh, W, H, true);
  if (!td || !td.pixelTriOwner) return;
  const owner = td.pixelTriOwner;
  const gutter = td.gutterSource;
  const triData = td.triUvData;

  for (let py = 0; py < H; py++) {
    const pv = (py + 0.5) / H;
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const pIdx = row + px;
      const t = owner[pIdx];
      if (t < 0) continue;
      const t3 = t * 3;
      const ia = oldIdxArr ? oldIdxArr[t3] : t3;
      const ib = oldIdxArr ? oldIdxArr[t3 + 1] : t3 + 1;
      const ic = oldIdxArr ? oldIdxArr[t3 + 2] : t3 + 2;

      let uOld;
      let vOld;
      if (triData && td.triUvValid?.[t]) {
        const uo = t * 11;
        const pu = (px + 0.5) / W;
        const du = pu - triData[uo];
        const dv = pv - triData[uo + 1];
        const rawW1 = (du * triData[uo + 5] - triData[uo + 4] * dv) * triData[uo + 6];
        const rawW2 = (triData[uo + 2] * dv - du * triData[uo + 3]) * triData[uo + 6];
        const rawW0 = 1 - rawW1 - rawW2;
        const w0 = rawW0 > 0 ? rawW0 : 0;
        const w1 = rawW1 > 0 ? rawW1 : 0;
        const w2 = rawW2 > 0 ? rawW2 : 0;
        const ws = w0 + w1 + w2 || 1;
        const bw0 = w0 / ws;
        const bw1 = w1 / ws;
        const bw2 = w2 / ws;
        uOld = oldUvArr[ia * 2] * bw0 + oldUvArr[ib * 2] * bw1 + oldUvArr[ic * 2] * bw2;
        vOld = oldUvArr[ia * 2 + 1] * bw0 + oldUvArr[ib * 2 + 1] * bw1 + oldUvArr[ic * 2 + 1] * bw2;
      } else {
        uOld = oldUvArr[ia * 2];
        vOld = oldUvArr[ia * 2 + 1];
      }

      if (uvMatrix) {
        const uu = uvMatrix[0] * uOld + uvMatrix[3] * vOld + uvMatrix[6];
        const vv = uvMatrix[1] * uOld + uvMatrix[4] * vOld + uvMatrix[7];
        uOld = uu;
        vOld = vv;
      }

      const rgba = sampleRgbaBilinear(oldRgba, oldW, oldH, uOld, vOld, wrapS, wrapT);
      const po = pIdx * 4;
      dstData[po] = rgba[0];
      dstData[po + 1] = rgba[1];
      dstData[po + 2] = rgba[2];
      dstData[po + 3] = rgba[3];

      if (dstBaseData) {
        const baseRgba = oldBaseRgba
          ? sampleRgbaBilinear(oldBaseRgba, oldW, oldH, uOld, vOld, wrapS, wrapT)
          : rgba;
        dstBaseData[po] = baseRgba[0];
        dstBaseData[po + 1] = baseRgba[1];
        dstBaseData[po + 2] = baseRgba[2];
        dstBaseData[po + 3] = baseRgba[3];
      }
    }
  }

  dilateGutterFull(dstData, dstBaseData, owner, gutter, W, H);
}

/**
 * Prepara una sesión interactiva de edición de UV para una malla en modo `'island'` (por caras/islas)
 * o `'triangle'` (cada triángulo independiente).
 */
export function createUvEditSession(mesh, mode = 'island', opts = {}) {
  if (!mesh || !mesh.geometry?.attributes?.position) return null;
  Painter.ensureUniqueResources(mesh, opts.scene || null);

  const normalizedMode = mode === 'triangle' ? 'triangle' : 'island';
  const mat = getMeshPrimaryMaterial(mesh);
  if (!mat) return null;

  const beforeGeo = mesh.geometry.clone();
  const beforeSubsurf = HistoryManager.captureSubsurfSnapshot(mesh);
  const beforeMatColorHex = mat.color?.getHex ? mat.color.getHex() : 0xffffff;
  const beforeMatTransparent = Boolean(mat.transparent);
  const hadMap = Boolean(mat.map);
  const oldMap = mat.map || null;
  const beforeTexState = captureTexState(oldMap);
  const oldBytes = oldMap ? readTextureRgbaBytes(oldMap) : null;
  const oldTexData = oldBytes?.data ? new Uint8Array(oldBytes.data) : null;
  const oldW = oldBytes?.width || Math.max(64, Math.min(2048, Number(opts.defaultRes) || 512));
  const oldH = oldBytes?.height || oldW;
  const beforeBasePixels = oldMap?.userData?.basePixels ? new Uint8Array(oldMap.userData.basePixels) : null;

  const geo = mesh.geometry;
  const posAttr = geo.attributes.position;
  const idxAttr = geo.index || null;
  const idx = idxAttr ? idxAttr.array : null;
  const tris = idx ? (idx.length / 3) | 0 : (posAttr.count / 3) | 0;
  if (!tris) return null;

  const srcUvAttr = (oldMap?.texCoord === 1 && geo.attributes.uv1) ? geo.attributes.uv1 : geo.attributes.uv;
  if (oldMap?.texCoord === 1 && srcUvAttr && !geo.attributes.uv) {
    geo.setAttribute('uv', new Float32Array(srcUvAttr.array), 2);
  }
  const oldUvCopy = srcUvAttr?.array ? new Float32Array(srcUvAttr.array) : null;
  const oldIdxCopy = idx ? new Uint32Array(idx) : null;
  const oldVertCount = posAttr.count;
  const fillRgba = getIslandFillRgba(oldMap, mat);
  const outerBgRgba = getOuterBackgroundRgba(oldMap, mat);
  const bgRgba = fillRgba;

  let shouldRebake = false;

  if (normalizedMode === 'island') {
    const topo = buildWeldedTopology(geo, posAttr.array, oldVertCount, idx, tris);
    const existingIslands = buildUvIslands(geo);
    const dual = tryDualHemisphereSmoothAtlas(topo, tris);

    if (
      dual &&
      ((!geo._dualHemiUvAtlas && existingIslands.islandTris.length < 2) || hasOverlappingOrMissingUVs(geo))
    ) {
      commitUnwrappedUVs(geo, posAttr, idx, tris, dual.triChart, dual.triVertexUv);
      geo._dualHemiUvAtlas = true;
      shouldRebake = Boolean(hadMap && oldTexData && oldUvCopy);
    } else if (hasOverlappingOrMissingUVs(geo)) {
      const charted = buildChartedAtlas(topo, tris);
      if (charted) {
        commitUnwrappedUVs(geo, posAttr, idx, tris, charted.triChart, charted.triVertexUv);
        geo._dualHemiUvAtlas = false;
        shouldRebake = Boolean(hadMap && oldTexData && oldUvCopy);
      }
    }
  } else {
    if (hasOverlappingOrMissingUVs(geo)) {
      const unwrapped = unwrapSmartAtlas(geo);
      if (unwrapped) {
        shouldRebake = Boolean(hadMap && oldTexData && oldUvCopy);
      }
    }
  }

  // Para hornear píxeles de oldUvCopy -> nuevo geo, necesitamos correspondencia de índice por triángulo ANTES de aislar en modo triangle
  let bakeSourceUv = oldUvCopy;
  let bakeSourceIdx = oldIdxCopy;
  if (normalizedMode === 'island' && shouldRebake && oldUvCopy) {
    const perCornerUv = new Float32Array(tris * 6);
    for (let t = 0; t < tris; t++) {
      const t3 = t * 3;
      for (let k = 0; k < 3; k++) {
        const vi = oldIdxCopy ? oldIdxCopy[t3 + k] : t3 + k;
        perCornerUv[(t3 + k) * 2] = oldUvCopy[vi * 2];
        perCornerUv[(t3 + k) * 2 + 1] = oldUvCopy[vi * 2 + 1];
      }
    }
    bakeSourceUv = perCornerUv;
    bakeSourceIdx = null;
  }

  if (normalizedMode === 'triangle') {
    const preSplitUv = geo.attributes.uv?.array ? new Float32Array(geo.attributes.uv.array) : null;
    splitGeometryTrianglesIsolated(geo);
    if (shouldRebake && oldUvCopy) {
      const perCornerUv = new Float32Array(tris * 6);
      for (let t = 0; t < tris; t++) {
        const t3 = t * 3;
        for (let k = 0; k < 3; k++) {
          const vi = oldIdxCopy ? oldIdxCopy[t3 + k] : t3 + k;
          perCornerUv[(t3 + k) * 2] = oldUvCopy[vi * 2];
          perCornerUv[(t3 + k) * 2 + 1] = oldUvCopy[vi * 2 + 1];
        }
      }
      bakeSourceUv = perCornerUv;
      bakeSourceIdx = null;
    } else if (preSplitUv && hadMap && !shouldRebake) {
      bakeSourceUv = null;
    } else if (!preSplitUv) {
      bakeSourceUv = null;
    }
  }

  let tex = oldMap;
  const W = oldW;
  const H = oldH;
  let workingData;
  let workingBase;
  const oldUvMatrix = (oldMap && hasNonIdentityTexTransform(oldMap) && typeof oldMap.getUvMatrix === 'function')
    ? oldMap.getUvMatrix()
    : null;

  if (!tex || !tex.mipmaps?.[0]?.data || !(tex.mipmaps[0].data instanceof Uint8Array || tex.mipmaps[0].data instanceof Uint8ClampedArray)) {
    workingData = new Uint8Array(W * H * 4);
    workingBase = new Uint8Array(W * H * 4);
    if (oldTexData) {
      workingData.set(oldTexData);
      workingBase.set(oldTexData);
    } else {
      for (let i = 0; i < W * H; i++) {
        const o = i * 4;
        workingData[o] = fillRgba[0];
        workingData[o + 1] = fillRgba[1];
        workingData[o + 2] = fillRgba[2];
        workingData[o + 3] = fillRgba[3];
        workingBase[o] = fillRgba[0];
        workingBase[o + 1] = fillRgba[1];
        workingBase[o + 2] = fillRgba[2];
        workingBase[o + 3] = fillRgba[3];
      }
    }
    tex = new Texture(null, {
      mipmaps: [{ data: workingData, width: W, height: H }],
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
        customName: oldMap?.userData?.customName || `UV · ${mesh.name || 'Malla'}`,
        backgroundMode: oldMap?.userData?.backgroundMode || 'solid',
        baseColorHex: rgbToHex(fillRgba[0], fillRgba[1], fillRgba[2]),
        basePixels: workingBase,
      },
    });
    mat.map = tex;
    if (!hadMap && mat.color?.setHex && tex.userData?.backgroundMode !== 'transparent') {
      mat.color.setHex(0xffffff);
    }
    mat.needsUpdate = true;
    mat.invalidate?.();
  } else {
    workingData = new Uint8Array(oldTexData || tex.mipmaps[0].data);
    workingBase = beforeBasePixels ? new Uint8Array(beforeBasePixels) : new Uint8Array(workingData);
    tex.mipmaps = [{ data: workingData, width: W, height: H }];
    tex.width = W;
    tex.height = H;
    tex.flipY = false;
    tex.userData = {
      ...(tex.userData || {}),
      isPaintTexture: true,
      baseColorHex: tex.userData?.baseColorHex || rgbToHex(fillRgba[0], fillRgba[1], fillRgba[2]),
      basePixels: workingBase,
    };
  }

  if (shouldRebake && oldTexData && bakeSourceUv) {
    bakeOldTextureOntoCurrentUvs(
      bakeSourceUv,
      bakeSourceIdx,
      oldTexData,
      oldW,
      oldH,
      mesh,
      workingData,
      workingBase,
      W,
      H,
      outerBgRgba,
      {
        wrapS: beforeTexState?.wrapS || 'clamp',
        wrapT: beforeTexState?.wrapT || 'clamp',
        oldBaseRgba: beforeBasePixels,
        uvMatrix: oldUvMatrix,
      }
    );
    resetTexUvTransform(tex, { clampWrap: true });
  }
  tex.needsUpdate = true;

  const islands = normalizedMode === 'triangle'
    ? (() => {
        const triIsland = new Int32Array(tris);
        const islandTris = new Array(tris);
        for (let t = 0; t < tris; t++) {
          triIsland[t] = t;
          islandTris[t] = [t];
        }
        return { triCount: tris, triIsland, islandTris };
      })()
    : buildUvIslands(geo);

  return {
    mesh,
    mode: normalizedMode,
    tex,
    width: W,
    height: H,
    bgRgba: fillRgba,
    fillRgba,
    outerBgRgba,
    hadMap,
    beforeGeo,
    beforeSubsurf,
    beforeMatColorHex,
    beforeMatTransparent,
    beforeTexState,
    beforeTexData: oldTexData,
    beforeTexW: oldW,
    beforeTexH: oldH,
    beforeBasePixels,
    triCount: islands.triCount,
    triIsland: islands.triIsland,
    islandTris: islands.islandTris,
    selectedTris: new Uint8Array(islands.triCount),
  };
}

export function getUvUnitTris(session, triIndex) {
  if (!session || triIndex < 0 || triIndex >= session.triCount) return [];
  const cid = session.triIsland[triIndex];
  return session.islandTris[cid] || [triIndex];
}

export function toggleUvSelection(session, triIndex, { forceSelect = null } = {}) {
  if (!session || triIndex < 0 || triIndex >= session.triCount) return false;
  const tris = getUvUnitTris(session, triIndex);
  if (!tris.length) return false;
  const nextVal = forceSelect === null ? (session.selectedTris[triIndex] ? 0 : 1) : (forceSelect ? 1 : 0);
  let changed = false;
  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    if (session.selectedTris[t] !== nextVal) {
      session.selectedTris[t] = nextVal;
      changed = true;
    }
  }
  return changed;
}

export function selectAllUvs(session) {
  if (!session) return;
  session.selectedTris.fill(1);
}

export function clearUvSelection(session) {
  if (!session) return;
  session.selectedTris.fill(0);
}

export function invertUvSelection(session) {
  if (!session) return;
  for (let t = 0; t < session.triCount; t++) {
    session.selectedTris[t] = session.selectedTris[t] ? 0 : 1;
  }
}

export function getSelectedUvTris(session) {
  if (!session) return [];
  const list = [];
  for (let t = 0; t < session.triCount; t++) {
    if (session.selectedTris[t]) list.push(t);
  }
  return list;
}

export function getSelectedUvVerts(session) {
  const geo = session?.mesh?.geometry;
  const uvArr = geo?.attributes?.uv?.array;
  if (!geo || !uvArr) return [];
  const idx = geo.index ? geo.index.array : null;
  const seen = new Set();
  const verts = [];
  for (let t = 0; t < session.triCount; t++) {
    if (!session.selectedTris[t]) continue;
    const t3 = t * 3;
    for (let k = 0; k < 3; k++) {
      const vi = idx ? idx[t3 + k] : t3 + k;
      if (!seen.has(vi)) {
        seen.add(vi);
        verts.push(vi);
      }
    }
  }
  return verts;
}

export function getSelectedUvBounds(session) {
  const geo = session?.mesh?.geometry;
  const uvArr = geo?.attributes?.uv?.array;
  if (!geo || !uvArr) return null;
  const idx = geo.index ? geo.index.array : null;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  let count = 0;

  for (let t = 0; t < session.triCount; t++) {
    if (!session.selectedTris[t]) continue;
    count++;
    const t3 = t * 3;
    for (let k = 0; k < 3; k++) {
      const vi = idx ? idx[t3 + k] : t3 + k;
      const u = uvArr[vi * 2];
      const v = uvArr[vi * 2 + 1];
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  }

  if (!count || !Number.isFinite(minU)) return null;
  return {
    count,
    minU,
    maxU,
    minV,
    maxV,
    spanU: Math.max(1e-4, maxU - minU),
    spanV: Math.max(1e-4, maxV - minV),
    centerU: (minU + maxU) * 0.5,
    centerV: (minV + maxV) * 0.5,
  };
}

function pointTriDistSq(px, py, ax, ay, bx, by, cx, cy) {
  const segDistSq = (x0, y0, x1, y1) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len2 = dx * dx + dy * dy;
    if (len2 <= 1e-12) return (px - x0) * (px - x0) + (py - y0) * (py - y0);
    const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len2));
    const qx = x0 + t * dx;
    const qy = y0 + t * dy;
    return (px - qx) * (px - qx) + (py - qy) * (py - qy);
  };
  return Math.min(segDistSq(ax, ay, bx, by), segDistSq(bx, by, cx, cy), segDistSq(cx, cy, ax, ay));
}

/**
 * Busca qué triángulo UV contiene (u, v) o está dentro de la tolerancia `edgeTol`.
 */
export function hitTestUvPoint(session, u, v, edgeTol = 0.015) {
  const geo = session?.mesh?.geometry;
  const uvArr = geo?.attributes?.uv?.array;
  if (!geo || !uvArr) return -1;
  const idx = geo.index ? geo.index.array : null;

  // Priorizar triángulos ya seleccionados si están justo bajo el cursor
  for (let pass = 0; pass < 2; pass++) {
    const wantSelected = pass === 0 ? 1 : 0;
    for (let t = session.triCount - 1; t >= 0; t--) {
      if ((session.selectedTris[t] ? 1 : 0) !== wantSelected) continue;
      const t3 = t * 3;
      const ia = (idx ? idx[t3] : t3) * 2;
      const ib = (idx ? idx[t3 + 1] : t3 + 1) * 2;
      const ic = (idx ? idx[t3 + 2] : t3 + 2) * 2;
      const ax = uvArr[ia], ay = uvArr[ia + 1];
      const bx = uvArr[ib], by = uvArr[ib + 1];
      const cx = uvArr[ic], cy = uvArr[ic + 1];
      const v0x = cx - ax, v0y = cy - ay;
      const v1x = bx - ax, v1y = by - ay;
      const v2x = u - ax, v2y = v - ay;
      const dot00 = v0x * v0x + v0y * v0y;
      const dot01 = v0x * v1x + v0y * v1y;
      const dot02 = v0x * v2x + v0y * v2y;
      const dot11 = v1x * v1x + v1y * v1y;
      const dot12 = v1x * v2x + v1y * v2y;
      const denom = dot00 * dot11 - dot01 * dot01;
      if (Math.abs(denom) > 1e-12) {
        const inv = 1 / denom;
        const bu = (dot11 * dot02 - dot01 * dot12) * inv;
        const bv = (dot00 * dot12 - dot01 * dot02) * inv;
        if (bu >= -1e-4 && bv >= -1e-4 && bu + bv <= 1 + 1e-4) {
          return t;
        }
      }
    }
  }

  let bestTri = -1;
  let bestD2 = edgeTol * edgeTol;
  for (let t = 0; t < session.triCount; t++) {
    const t3 = t * 3;
    const ia = (idx ? idx[t3] : t3) * 2;
    const ib = (idx ? idx[t3 + 1] : t3 + 1) * 2;
    const ic = (idx ? idx[t3 + 2] : t3 + 2) * 2;
    const d2 = pointTriDistSq(
      u,
      v,
      uvArr[ia], uvArr[ia + 1],
      uvArr[ib], uvArr[ib + 1],
      uvArr[ic], uvArr[ic + 1]
    );
    if (d2 <= bestD2) {
      bestD2 = d2;
      bestTri = t;
    }
  }
  return bestTri;
}

function markTriangleMask(uvArr, idx, trisList, W, H, outMask, padPx = 0) {
  outMask.fill(0);
  for (let ti = 0; ti < trisList.length; ti++) {
    const t = trisList[ti];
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

    const x0 = Math.max(0, Math.floor(minU * W) - padPx);
    const x1 = Math.min(W - 1, Math.ceil(maxU * W) + padPx);
    const y0 = Math.max(0, Math.floor(minV * H) - padPx);
    const y1 = Math.min(H - 1, Math.ceil(maxV * H) + padPx);

    const padNorm = padPx > 0 ? -Math.min(0.08, padPx / Math.max(4, Math.max((maxU - minU) * W, (maxV - minV) * H))) : -0.015;
    for (let py = y0; py <= y1; py++) {
      const pv = (py + 0.5) / H;
      const dy = pv - va;
      const row = py * W;
      for (let px = x0; px <= x1; px++) {
        const pu = (px + 0.5) / W;
        const dx = pu - ua;
        const w1 = (dx * u1y - u1x * dy) * invDet;
        const w2 = (u0x * dy - dx * u0y) * invDet;
        const w0 = 1 - w1 - w2;
        if (w0 >= padNorm && w1 >= padNorm && w2 >= padNorm) {
          outMask[row + px] = 1;
        }
      }
    }
  }
}

/**
 * Captura el estado previo a un movimiento/escala/rotación en 2D para transformar suavemente
 * y reubicar la pintura (`carryPaint`) desde las coordenadas originales sin degradación acumulativa.
 */
export function beginUvTransformSnapshot(session) {
  const geo = session?.mesh?.geometry;
  const uvArr = geo?.attributes?.uv?.array;
  const texData = session?.tex?.mipmaps?.[0]?.data;
  if (!geo || !uvArr || !texData) return null;

  const idx = geo.index ? geo.index.array : null;
  const bounds = getSelectedUvBounds(session);
  if (!bounds) return null;

  const selectedTris = getSelectedUvTris(session);
  const selectedVerts = getSelectedUvVerts(session);
  const unselectedTris = [];
  for (let t = 0; t < session.triCount; t++) {
    if (!session.selectedTris[t]) unselectedTris.push(t);
  }

  const W = session.width;
  const H = session.height;
  const selMask = new Uint8Array(W * H);
  const keepMask = new Uint8Array(W * H);
  markTriangleMask(uvArr, idx, selectedTris, W, H, selMask, GUTTER_RADIUS);
  if (unselectedTris.length) {
    markTriangleMask(uvArr, idx, unselectedTris, W, H, keepMask, 1);
  }

  const vacatedMask = new Uint8Array(W * H);
  let vacCount = 0;
  let vacMinX = W;
  let vacMinY = H;
  let vacMaxX = -1;
  let vacMaxY = -1;
  for (let py = 0; py < H; py++) {
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const i = row + px;
      if (selMask[i] && !keepMask[i]) {
        vacatedMask[i] = 1;
        vacCount++;
        if (px < vacMinX) vacMinX = px;
        if (px > vacMaxX) vacMaxX = px;
        if (py < vacMinY) vacMinY = py;
        if (py > vacMaxY) vacMaxY = py;
      }
    }
  }

  const vacatedIndices = new Uint32Array(vacCount);
  let viPos = 0;
  if (vacCount > 0) {
    for (let i = 0; i < W * H; i++) {
      if (vacatedMask[i]) vacatedIndices[viPos++] = i;
    }
  }
  const vacatedBounds = vacCount > 0
    ? { minX: vacMinX, minY: vacMinY, maxX: vacMaxX, maxY: vacMaxY }
    : null;

  const beforeUv = new Float32Array(uvArr);
  const beforeRgba = new Uint8Array(texData);
  const beforeBaseRgba = session.tex.userData?.basePixels
    ? new Uint8Array(session.tex.userData.basePixels)
    : new Uint8Array(texData);

  return {
    beforeUv,
    beforeRgba,
    beforeBaseRgba,
    selectedTris,
    selectedVerts,
    vacatedMask,
    vacatedIndices,
    vacatedBounds,
    _didVacate: false,
    _prevWriteBounds: null,
    _pixelsTouched: false,
    pivotU: bounds.centerU,
    pivotV: bounds.centerV,
    bounds,
  };
}

function writeClampedBilinearPixel(srcData, W, H, w1, h1, u, v, outData, po) {
  const wu = u < 0 ? 0 : u > 0.999999 ? 0.999999 : u;
  const wv = v < 0 ? 0 : v > 0.999999 ? 0.999999 : v;
  const fx = wu * W - 0.5;
  const fy = wv * H - 0.5;
  const fxFloor = Math.floor(fx);
  const fyFloor = Math.floor(fy);
  const x0 = fxFloor < 0 ? 0 : fxFloor > w1 ? w1 : fxFloor;
  const y0 = fyFloor < 0 ? 0 : fyFloor > h1 ? h1 : fyFloor;
  const x1 = x0 < w1 ? x0 + 1 : w1;
  const y1 = y0 < h1 ? y0 + 1 : h1;
  const txRaw = fx - x0;
  const tyRaw = fy - y0;
  const tx = txRaw < 0 ? 0 : txRaw > 1 ? 1 : txRaw;
  const ty = tyRaw < 0 ? 0 : tyRaw > 1 ? 1 : tyRaw;
  const wx0 = 1 - tx;
  const wy0 = 1 - ty;

  const i00 = (y0 * W + x0) * 4;
  const i10 = (y0 * W + x1) * 4;
  const i01 = (y1 * W + x0) * 4;
  const i11 = (y1 * W + x1) * 4;

  const w00 = wx0 * wy0;
  const w10 = tx * wy0;
  const w01 = wx0 * ty;
  const w11 = tx * ty;

  outData[po] = Math.round(srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11);
  outData[po + 1] = Math.round(srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11);
  outData[po + 2] = Math.round(srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11);
  outData[po + 3] = Math.round(srcData[i00 + 3] * w00 + srcData[i10 + 3] * w10 + srcData[i01 + 3] * w01 + srcData[i11 + 3] * w11);
}

/**
 * Aplica traslación, escala y rotación respecto al snapshot y opcionalmente traslada lo pintado.
 */
export function applyUvTransformFromSnapshot(
  session,
  snapshot,
  {
    du = 0,
    dv = 0,
    scaleX = 1,
    scaleY = 1,
    angle = 0,
    pivotU = snapshot?.pivotU ?? 0.5,
    pivotV = snapshot?.pivotV ?? 0.5,
    carryPaint = true,
    previewOnly = false,
  } = {}
) {
  const geo = session?.mesh?.geometry;
  const uvAttr = geo?.attributes?.uv;
  if (!geo || !uvAttr || !uvAttr.array || !snapshot) return false;

  const uvArr = uvAttr.array;
  const beforeUv = snapshot.beforeUv;
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);

  for (let i = 0; i < snapshot.selectedVerts.length; i++) {
    const vi = snapshot.selectedVerts[i];
    const u0 = beforeUv[vi * 2];
    const v0 = beforeUv[vi * 2 + 1];
    const lx = (u0 - pivotU) * scaleX;
    const ly = (v0 - pivotV) * scaleY;
    const rx = lx * ca - ly * sa;
    const ry = lx * sa + ly * ca;
    uvArr[vi * 2] = Math.max(-0.5, Math.min(1.5, pivotU + rx + du));
    uvArr[vi * 2 + 1] = Math.max(-0.5, Math.min(1.5, pivotV + ry + dv));
  }

  uvAttr.needsUpdate = true;
  if (typeof uvAttr.version === 'number') uvAttr.version++;
  if (!previewOnly) {
    _triCache.delete(geo);
  }

  const mip = session.tex?.mipmaps?.[0];
  if (mip && mip.data) {
    const W = session.width;
    const H = session.height;
    const w1 = W - 1;
    const h1 = H - 1;
    const dst = mip.data;
    const baseDst = session.tex.userData?.basePixels;
    const srcRgba = snapshot.beforeRgba;
    const srcBase = snapshot.beforeBaseRgba;
    const bg = session.outerBgRgba || getOuterBackgroundRgba(session.tex, null);
    const vac = snapshot.vacatedMask;
    const vacIdx = snapshot.vacatedIndices;

    if (!carryPaint) {
      if (snapshot._pixelsTouched) {
        dst.set(srcRgba);
        if (baseDst) baseDst.set(srcBase);
        snapshot._didVacate = false;
        snapshot._prevWriteBounds = null;
        snapshot._pixelsTouched = false;
        session.tex.needsUpdate = true;
      }
      return true;
    }

    if (previewOnly) {
      const pb = snapshot._prevWriteBounds;
      if (pb) {
        const bg0 = bg[0], bg1 = bg[1], bg2 = bg[2], bg3 = bg[3];
        for (let py = pb.minY; py <= pb.maxY; py++) {
          const row = py * W;
          const startOff = (row + pb.minX) * 4;
          const endOff = (row + pb.maxX + 1) * 4;
          dst.set(srcRgba.subarray(startOff, endOff), startOff);
          for (let px = pb.minX; px <= pb.maxX; px++) {
            const pIdx = row + px;
            if (!vac[pIdx]) continue;
            const po = pIdx * 4;
            dst[po] = bg0;
            dst[po + 1] = bg1;
            dst[po + 2] = bg2;
            dst[po + 3] = bg3;
          }
        }
      }
      if (!snapshot._didVacate && vacIdx && vacIdx.length) {
        const bg0 = bg[0], bg1 = bg[1], bg2 = bg[2], bg3 = bg[3];
        for (let i = 0; i < vacIdx.length; i++) {
          const po = vacIdx[i] * 4;
          dst[po] = bg0;
          dst[po + 1] = bg1;
          dst[po + 2] = bg2;
          dst[po + 3] = bg3;
        }
      }

      const idx = geo.index ? geo.index.array : null;
      const padPx = 1;
      const edgePad = -0.025;
      let curMinX = W;
      let curMinY = H;
      let curMaxX = -1;
      let curMaxY = -1;

      for (let ti = 0; ti < snapshot.selectedTris.length; ti++) {
        const t = snapshot.selectedTris[ti];
        const t3 = t * 3;
        const ia = idx ? idx[t3] : t3;
        const ib = idx ? idx[t3 + 1] : t3 + 1;
        const ic = idx ? idx[t3 + 2] : t3 + 2;

        const ua = uvArr[ia * 2], va = uvArr[ia * 2 + 1];
        const ub = uvArr[ib * 2], vb = uvArr[ib * 2 + 1];
        const uc = uvArr[ic * 2], vc = uvArr[ic * 2 + 1];
        const u0x = ub - ua, u0y = vb - va;
        const u1x = uc - ua, u1y = vc - va;
        const det = u0x * u1y - u1x * u0y;
        if (Math.abs(det) < 1e-10) continue;
        const invDet = 1 / det;

        const oldUa = beforeUv[ia * 2], oldVa = beforeUv[ia * 2 + 1];
        const oldUb = beforeUv[ib * 2], oldVb = beforeUv[ib * 2 + 1];
        const oldUc = beforeUv[ic * 2], oldVc = beforeUv[ic * 2 + 1];

        const minU = Math.min(ua, ub, uc);
        const maxU = Math.max(ua, ub, uc);
        const minV = Math.min(va, vb, vc);
        const maxV = Math.max(va, vb, vc);
        const x0 = Math.max(0, Math.floor(minU * W) - padPx);
        const x1 = Math.min(w1, Math.ceil(maxU * W) + padPx);
        const y0 = Math.max(0, Math.floor(minV * H) - padPx);
        const y1 = Math.min(h1, Math.ceil(maxV * H) + padPx);
        if (x0 > x1 || y0 > y1) continue;

        if (x0 < curMinX) curMinX = x0;
        if (x1 > curMaxX) curMaxX = x1;
        if (y0 < curMinY) curMinY = y0;
        if (y1 > curMaxY) curMaxY = y1;

        for (let py = y0; py <= y1; py++) {
          const pv = (py + 0.5) / H;
          const dy = pv - va;
          const row = py * W;
          for (let px = x0; px <= x1; px++) {
            const pu = (px + 0.5) / W;
            const dx = pu - ua;
            const wB1 = (dx * u1y - u1x * dy) * invDet;
            const wB2 = (u0x * dy - dx * u0y) * invDet;
            const wB0 = 1 - wB1 - wB2;
            if (wB0 < edgePad || wB1 < edgePad || wB2 < edgePad) continue;

            const cw1 = wB1 < 0 ? 0 : wB1 > 1 ? 1 : wB1;
            const cw2 = wB2 < 0 ? 0 : wB2 > 1 ? 1 : wB2;
            const cw0Raw = 1 - cw1 - cw2;
            const cw0 = cw0Raw < 0 ? 0 : cw0Raw;
            const ws = cw0 + cw1 + cw2 || 1;
            const bw0 = cw0 / ws;
            const bw1 = cw1 / ws;
            const bw2 = cw2 / ws;

            const uOld = oldUa * bw0 + oldUb * bw1 + oldUc * bw2;
            const vOld = oldVa * bw0 + oldVb * bw1 + oldVc * bw2;
            writeClampedBilinearPixel(srcRgba, W, H, w1, h1, uOld, vOld, dst, (row + px) * 4);
          }
        }
      }

      const hasCur = curMaxX >= curMinX && curMaxY >= curMinY;
      let dMinX = hasCur ? curMinX : W;
      let dMinY = hasCur ? curMinY : H;
      let dMaxX = hasCur ? curMaxX : -1;
      let dMaxY = hasCur ? curMaxY : -1;

      if (pb) {
        if (pb.minX < dMinX) dMinX = pb.minX;
        if (pb.minY < dMinY) dMinY = pb.minY;
        if (pb.maxX > dMaxX) dMaxX = pb.maxX;
        if (pb.maxY > dMaxY) dMaxY = pb.maxY;
      }
      if (!snapshot._didVacate && snapshot.vacatedBounds) {
        const vb = snapshot.vacatedBounds;
        if (vb.minX < dMinX) dMinX = vb.minX;
        if (vb.minY < dMinY) dMinY = vb.minY;
        if (vb.maxX > dMaxX) dMaxX = vb.maxX;
        if (vb.maxY > dMaxY) dMaxY = vb.maxY;
      }

      snapshot._prevWriteBounds = hasCur ? { minX: curMinX, minY: curMinY, maxX: curMaxX, maxY: curMaxY } : null;
      snapshot._didVacate = true;
      snapshot._pixelsTouched = true;

      if (dMaxX >= dMinX && dMaxY >= dMinY && typeof session.tex.markRegionDirty === 'function') {
        session.tex.markRegionDirty(dMinX, dMinY, dMaxX, dMaxY, true);
      } else {
        session.tex.needsUpdate = true;
      }
      return true;
    }

    // Confirmación final (!previewOnly): restauración completa, doble buffer (mip + basePixels) y dilatación de sangrado
    dst.set(srcRgba);
    if (baseDst) baseDst.set(srcBase);

    const bg0 = bg[0], bg1 = bg[1], bg2 = bg[2], bg3 = bg[3];
    if (vacIdx && vacIdx.length) {
      for (let i = 0; i < vacIdx.length; i++) {
        const o = vacIdx[i] * 4;
        dst[o] = bg0;
        dst[o + 1] = bg1;
        dst[o + 2] = bg2;
        dst[o + 3] = bg3;
        if (baseDst) {
          baseDst[o] = bg0;
          baseDst[o + 1] = bg1;
          baseDst[o + 2] = bg2;
          baseDst[o + 3] = bg3;
        }
      }
    } else {
      for (let i = 0; i < W * H; i++) {
        if (!vac[i]) continue;
        const o = i * 4;
        dst[o] = bg0;
        dst[o + 1] = bg1;
        dst[o + 2] = bg2;
        dst[o + 3] = bg3;
        if (baseDst) {
          baseDst[o] = bg0;
          baseDst[o + 1] = bg1;
          baseDst[o + 2] = bg2;
          baseDst[o + 3] = bg3;
        }
      }
    }

    const idx = geo.index ? geo.index.array : null;
    const padPx = 2;
    const edgePad = -0.04;

    for (let ti = 0; ti < snapshot.selectedTris.length; ti++) {
      const t = snapshot.selectedTris[ti];
      const t3 = t * 3;
      const ia = idx ? idx[t3] : t3;
      const ib = idx ? idx[t3 + 1] : t3 + 1;
      const ic = idx ? idx[t3 + 2] : t3 + 2;

      const ua = uvArr[ia * 2], va = uvArr[ia * 2 + 1];
      const ub = uvArr[ib * 2], vb = uvArr[ib * 2 + 1];
      const uc = uvArr[ic * 2], vc = uvArr[ic * 2 + 1];
      const u0x = ub - ua, u0y = vb - va;
      const u1x = uc - ua, u1y = vc - va;
      const det = u0x * u1y - u1x * u0y;
      if (Math.abs(det) < 1e-10) continue;
      const invDet = 1 / det;

      const oldUa = beforeUv[ia * 2], oldVa = beforeUv[ia * 2 + 1];
      const oldUb = beforeUv[ib * 2], oldVb = beforeUv[ib * 2 + 1];
      const oldUc = beforeUv[ic * 2], oldVc = beforeUv[ic * 2 + 1];

      const minU = Math.min(ua, ub, uc);
      const maxU = Math.max(ua, ub, uc);
      const minV = Math.min(va, vb, vc);
      const maxV = Math.max(va, vb, vc);
      const x0 = Math.max(0, Math.floor(minU * W) - padPx);
      const x1 = Math.min(w1, Math.ceil(maxU * W) + padPx);
      const y0 = Math.max(0, Math.floor(minV * H) - padPx);
      const y1 = Math.min(h1, Math.ceil(maxV * H) + padPx);

      for (let py = y0; py <= y1; py++) {
        const pv = (py + 0.5) / H;
        const dy = pv - va;
        const row = py * W;
        for (let px = x0; px <= x1; px++) {
          const pu = (px + 0.5) / W;
          const dx = pu - ua;
          const wB1 = (dx * u1y - u1x * dy) * invDet;
          const wB2 = (u0x * dy - dx * u0y) * invDet;
          const wB0 = 1 - wB1 - wB2;
          if (wB0 < edgePad || wB1 < edgePad || wB2 < edgePad) continue;

          const cw1 = wB1 < 0 ? 0 : wB1 > 1 ? 1 : wB1;
          const cw2 = wB2 < 0 ? 0 : wB2 > 1 ? 1 : wB2;
          const cw0Raw = 1 - cw1 - cw2;
          const cw0 = cw0Raw < 0 ? 0 : cw0Raw;
          const ws = cw0 + cw1 + cw2 || 1;
          const bw0 = cw0 / ws;
          const bw1 = cw1 / ws;
          const bw2 = cw2 / ws;

          const uOld = oldUa * bw0 + oldUb * bw1 + oldUc * bw2;
          const vOld = oldVa * bw0 + oldVb * bw1 + oldVc * bw2;
          const po = (row + px) * 4;
          writeClampedBilinearPixel(srcRgba, W, H, w1, h1, uOld, vOld, dst, po);
          if (baseDst) {
            writeClampedBilinearPixel(srcBase, W, H, w1, h1, uOld, vOld, baseDst, po);
          }
        }
      }
    }

    const td = getPaintTriData(session.mesh, W, H, true);
    if (td?.pixelTriOwner && td?.gutterSource) {
      dilateGutterFull(dst, baseDst, td.pixelTriOwner, td.gutterSource, W, H);
    }

    snapshot._didVacate = false;
    snapshot._prevWriteBounds = null;
    snapshot._pixelsTouched = false;
    session.tex.needsUpdate = true;
  }

  return true;
}

/**
 * Reubica automáticamente todas las islas/triángulos sin solapamientos dentro de [0, 1].
 * - `preservePaint: true`: re-hornea la pintura actual a las nuevas posiciones UV.
 * - `preservePaint: false`: genera un lienzo nuevo limpio con el color base.
 */
export function autoRepackUvSession(session, { preservePaint = true } = {}) {
  const geo = session?.mesh?.geometry;
  const uvAttr0 = geo?.attributes?.uv;
  const mip = session?.tex?.mipmaps?.[0];
  if (!geo || !uvAttr0 || !uvAttr0.array || !mip?.data) return false;

  const units = session.islandTris || [];
  if (!units.length) return false;

  const tex = session.tex;
  const W = session.width;
  const H = session.height;
  const prevWrapS = tex.wrapS || 'clamp';
  const prevWrapT = tex.wrapT || 'clamp';
  const prevMatrix = (hasNonIdentityTexTransform(tex) && typeof tex.getUvMatrix === 'function')
    ? tex.getUvMatrix()
    : null;

  const prevRgba = preservePaint ? new Uint8Array(mip.data) : null;
  const prevBaseRgba = (preservePaint && tex.userData?.basePixels)
    ? new Uint8Array(tex.userData.basePixels)
    : null;

  // Garantizar que ninguna pareja de unidades comparta un mismo índice de vértice (evita deformación y duplicación entre islas)
  splitSharedVerticesAcrossUnits(geo, units);

  const uvAttr = geo.attributes.uv;
  const uvArr = uvAttr.array;
  const idx = geo.index ? geo.index.array : null;
  const posArr = geo.attributes.position?.array || null;

  let prevUv;
  if (prevMatrix) {
    prevUv = new Float32Array(uvArr.length);
    for (let i = 0; i < uvArr.length; i += 2) {
      const u = uvArr[i];
      const v = uvArr[i + 1];
      prevUv[i] = prevMatrix[0] * u + prevMatrix[3] * v + prevMatrix[6];
      prevUv[i + 1] = prevMatrix[1] * u + prevMatrix[4] * v + prevMatrix[7];
    }
  } else {
    prevUv = new Float32Array(uvArr);
  }

  const unitLayouts = new Array(units.length);
  const packItems = new Array(units.length);

  for (let ui = 0; ui < units.length; ui++) {
    const trisList = units[ui];
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    let areaUvSum = 0;
    let area3dSum = 0;
    const verts = [];
    const seenVerts = new Set();

    for (let ti = 0; ti < trisList.length; ti++) {
      const t = trisList[ti];
      const t3 = t * 3;
      const ia = idx ? idx[t3] : t3;
      const ib = idx ? idx[t3 + 1] : t3 + 1;
      const ic = idx ? idx[t3 + 2] : t3 + 2;

      for (const vi of [ia, ib, ic]) {
        if (!seenVerts.has(vi)) {
          seenVerts.add(vi);
          verts.push(vi);
        }
      }

      const ua = prevUv[ia * 2], va = prevUv[ia * 2 + 1];
      const ub = prevUv[ib * 2], vb = prevUv[ib * 2 + 1];
      const uc = prevUv[ic * 2], vc = prevUv[ic * 2 + 1];

      if (ua < minU) minU = ua; if (ua > maxU) maxU = ua;
      if (ub < minU) minU = ub; if (ub > maxU) maxU = ub;
      if (uc < minU) minU = uc; if (uc > maxU) maxU = uc;
      if (va < minV) minV = va; if (va > maxV) maxV = va;
      if (vb < minV) minV = vb; if (vb > maxV) maxV = vb;
      if (vc < minV) minV = vc; if (vc > maxV) maxV = vc;

      areaUvSum += Math.abs((ub - ua) * (vc - va) - (uc - ua) * (vb - va)) * 0.5;

      if (posArr) {
        const pa = ia * 3, pb = ib * 3, pc = ic * 3;
        const ax = posArr[pa], ay = posArr[pa + 1], az = posArr[pa + 2];
        const e1x = posArr[pb] - ax, e1y = posArr[pb + 1] - ay, e1z = posArr[pb + 2] - az;
        const e2x = posArr[pc] - ax, e2y = posArr[pc + 1] - ay, e2z = posArr[pc + 2] - az;
        const cx = e1y * e2z - e1z * e2y;
        const cy = e1z * e2x - e1x * e2z;
        const cz = e1x * e2y - e1y * e2x;
        area3dSum += Math.hypot(cx, cy, cz) * 0.5;
      }
    }

    let localCoords = null;
    let rawW = maxU - minU;
    let rawH = maxV - minV;

    if ((areaUvSum < 1e-8 || (rawW < 1e-5 && rawH < 1e-5)) && posArr && area3dSum > 1e-10) {
      const tangent = buildUnitTangentCoords(posArr, idx, trisList);
      localCoords = tangent.coords;
      rawW = tangent.spanU;
      rawH = tangent.spanV;
    } else {
      localCoords = new Map();
      for (let i = 0; i < verts.length; i++) {
        const vi = verts[i];
        localCoords.set(vi, [prevUv[vi * 2] - minU, prevUv[vi * 2 + 1] - minV]);
      }
    }

    rawW = Math.max(1e-4, rawW);
    rawH = Math.max(1e-4, rawH);

    // En modo limpio, equilibrar densidad de texels según área 3D real sin distorsionar proporción interna
    let weightScale = 1;
    if (!preservePaint && area3dSum > 1e-10) {
      const curArea = Math.max(1e-8, areaUvSum > 1e-8 ? areaUvSum : rawW * rawH);
      weightScale = Math.sqrt(area3dSum / curArea);
      rawW *= weightScale;
      rawH *= weightScale;
      for (const pt of localCoords.values()) {
        pt[0] *= weightScale;
        pt[1] *= weightScale;
      }
    }

    // Orientación óptima sin distorsión (rotación 90° CCW preservando determinante) para islas muy altas
    const rot90 = rawH > rawW * 1.25;
    if (rot90) {
      const hBefore = rawH;
      for (const pt of localCoords.values()) {
        const x0 = pt[0];
        const y0 = pt[1];
        pt[0] = hBefore - y0;
        pt[1] = x0;
      }
      const tmp = rawW;
      rawW = rawH;
      rawH = tmp;
    }

    unitLayouts[ui] = { verts, localCoords };
    packItems[ui] = { index: ui, w: rawW, h: rawH };
  }

  const packed = packUnitsUniformExact(packItems, W, H);
  const scale = packed.scale;

  for (let ui = 0; ui < units.length; ui++) {
    const layout = unitLayouts[ui];
    const pl = packed.placements[ui];
    for (let i = 0; i < layout.verts.length; i++) {
      const vi = layout.verts[i];
      const pt = layout.localCoords.get(vi);
      uvArr[vi * 2] = pl.x + pt[0] * scale;
      uvArr[vi * 2 + 1] = pl.y + pt[1] * scale;
    }
  }

  uvAttr.needsUpdate = true;
  if (typeof uvAttr.version === 'number') uvAttr.version++;
  geo._customUnwrappedUvs = true;
  _triCache.delete(geo);

  resetTexUvTransform(tex, { clampWrap: true });

  const dst = mip.data;
  const baseDst = tex.userData?.basePixels;
  const mode = getTexBackgroundMode(tex);
  const fillBg = session.fillRgba || session.bgRgba;
  const outerBg = session.outerBgRgba || getOuterBackgroundRgba(tex, null);

  if (preservePaint && prevRgba) {
    bakeOldTextureOntoCurrentUvs(
      prevUv,
      idx,
      prevRgba,
      W,
      H,
      session.mesh,
      dst,
      baseDst,
      W,
      H,
      outerBg,
      {
        wrapS: prevWrapS,
        wrapT: prevWrapT,
        oldBaseRgba: prevBaseRgba,
      }
    );
  } else if (mode === 'uv-only') {
    const td = getPaintTriData(session.mesh, W, H, true);
    const owner = td?.pixelTriOwner || null;
    const gutter = td?.gutterSource || null;
    const totalPx = W * H;
    for (let i = 0; i < totalPx; i++) {
      const inside = !owner || owner[i] !== -1 || (gutter && gutter[i] >= 0);
      const px = inside ? fillBg : [0, 0, 0, 0];
      const o = i * 4;
      dst[o] = px[0];
      dst[o + 1] = px[1];
      dst[o + 2] = px[2];
      dst[o + 3] = px[3];
      if (baseDst) {
        baseDst[o] = px[0];
        baseDst[o + 1] = px[1];
        baseDst[o + 2] = px[2];
        baseDst[o + 3] = px[3];
      }
    }
  } else {
    const cleanPx = mode === 'transparent' ? [0, 0, 0, 0] : fillBg;
    const totalPx = W * H;
    for (let i = 0; i < totalPx; i++) {
      const o = i * 4;
      dst[o] = cleanPx[0];
      dst[o + 1] = cleanPx[1];
      dst[o + 2] = cleanPx[2];
      dst[o + 3] = cleanPx[3];
      if (baseDst) {
        baseDst[o] = cleanPx[0];
        baseDst[o + 1] = cleanPx[1];
        baseDst[o + 2] = cleanPx[2];
        baseDst[o + 3] = cleanPx[3];
      }
    }
  }

  tex.needsUpdate = true;
  return true;
}

/**
 * Restaura la malla y su textura exactamente al estado anterior a la sesión de edición UV.
 */
export function restoreUvSessionBeforeState(session) {
  if (!session?.mesh) return false;
  const { mesh } = session;
  if (typeof mesh.setGeometry === 'function') mesh.setGeometry(session.beforeGeo);
  else mesh.geometry = session.beforeGeo;
  HistoryManager.restoreSubsurfSnapshot(mesh, session.beforeSubsurf, session.beforeGeo);
  _triCache.delete(session.beforeGeo);

  const mat = getMeshPrimaryMaterial(mesh);
  if (mat) {
    if (!session.hadMap) {
      mat.map = null;
      session.tex?.dispose?.();
    } else if (session.tex && session.beforeTexData) {
      mat.map = session.tex;
      session.tex.mipmaps = [{ data: new Uint8Array(session.beforeTexData), width: session.beforeTexW, height: session.beforeTexH }];
      session.tex.width = session.beforeTexW;
      session.tex.height = session.beforeTexH;
      session.tex.flipY = false;
      restoreTexState(session.tex, session.beforeTexState);
      if (session.tex.userData) {
        if (session.beforeBasePixels) session.tex.userData.basePixels = new Uint8Array(session.beforeBasePixels);
        else delete session.tex.userData.basePixels;
      }
      session.tex.needsUpdate = true;
    }
    if (mat.color?.setHex) mat.color.setHex(session.beforeMatColorHex);
    mat.transparent = session.beforeMatTransparent;
    mat.needsUpdate = true;
    mat.invalidate?.();
  }
  return true;
}

/**
 * Construye el comando de historial único (`type: 'uvEdit'`) al confirmar la sesión.
 */
export function buildUvEditHistoryCommand(session) {
  if (!session?.mesh) return null;
  const mesh = session.mesh;
  const mat = getMeshPrimaryMaterial(mesh);
  const mip = session.tex?.mipmaps?.[0];
  const afterGeo = mesh.geometry.clone();
  const afterSubsurf = HistoryManager.captureSubsurfSnapshot(mesh);
  const afterTexData = mip?.data ? new Uint8Array(mip.data) : null;
  const afterBasePixels = session.tex?.userData?.basePixels ? new Uint8Array(session.tex.userData.basePixels) : null;

  return {
    type: 'uvEdit',
    label: session.mode === 'triangle' ? 'Edición UV por triángulos' : 'Edición UV por islas',
    mesh,
    beforeGeo: session.beforeGeo,
    afterGeo,
    beforeSubsurf: session.beforeSubsurf,
    afterSubsurf,
    tex: session.tex,
    hadMap: session.hadMap,
    beforeTexData: session.beforeTexData,
    afterTexData,
    beforeTexW: session.beforeTexW,
    beforeTexH: session.beforeTexH,
    afterTexW: session.width,
    afterTexH: session.height,
    beforeBasePixels: session.beforeBasePixels,
    afterBasePixels,
    beforeMatColorHex: session.beforeMatColorHex,
    afterMatColorHex: mat?.color?.getHex ? mat.color.getHex() : 0xffffff,
    beforeMatTransparent: session.beforeMatTransparent,
    afterMatTransparent: Boolean(mat?.transparent),
  };
}
