import { BufferAttribute } from '../../geometry/BufferAttribute.js';
import { prepareSculptGeometry } from '../../sculpt/Sculptor.js';
import { Skeleton } from '../Skeleton.js';
import { SkinnedMesh } from '../SkinnedMesh.js';
import {
  _vA,
  clamp,
  getBoneTipWorld,
  hasChildBone,
  isRigMesh,
  pointSegmentDistanceSq3D,
  replaceObjectInHierarchy,
} from './rigMath.js';

function getBoneSideTag(bone) {
  if (!bone) return '';
  const uSide = bone.userData?.side;
  if (uSide === 'L' || uSide === 'R') return uSide;
  const name = typeof bone.name === 'string' ? bone.name : '';
  if (!name) return '';
  if (/(?:^|[._:\-\s])(L|Left|Izq)(?:$|[._:\-\s])/i.test(name) || /^left(?=[A-Z0-9_.\-\s]|$)/i.test(name)) {
    return 'L';
  }
  if (/(?:^|[._:\-\s])(R|Right|Der)(?:$|[._:\-\s])/i.test(name) || /^right(?=[A-Z0-9_.\-\s]|$)/i.test(name)) {
    return 'R';
  }
  return '';
}

function buildBoneHopMatrix(bones) {
  const n = bones.length;
  const indexMap = new Map();
  const adj = new Array(n);
  for (let i = 0; i < n; i++) {
    indexMap.set(bones[i], i);
    adj[i] = [];
  }
  for (let i = 0; i < n; i++) {
    const p = bones[i]?.parent;
    if (p && p.isBone) {
      const pi = indexMap.get(p);
      if (pi !== undefined && pi !== i) {
        adj[i].push(pi);
        adj[pi].push(i);
      }
    }
  }
  const dist = new Uint16Array(n * n);
  dist.fill(0xffff);
  const queue = new Int32Array(n);
  for (let src = 0; src < n; src++) {
    let head = 0;
    let tail = 0;
    dist[src * n + src] = 0;
    queue[tail++] = src;
    while (head < tail) {
      const u = queue[head++];
      const dNext = dist[src * n + u] + 1;
      const neighbors = adj[u];
      for (let k = 0; k < neighbors.length; k++) {
        const v = neighbors[k];
        if (dist[src * n + v] === 0xffff) {
          dist[src * n + v] = dNext;
          queue[tail++] = v;
        }
      }
    }
  }
  return dist;
}

/**
 * Calcula pesos automáticos (`skinIndex`, `skinWeight` de 4 componentes) para una geometría
 * a partir de una lista de huesos usando margen Voronoi en distancia al cuadrado adaptativo a escala,
 * afinidad jerárquica/lateral (evita fugas entre extremidades opuestas o torso/brazos) y suavizado topológico.
 */
export function computeAutoSkinWeights(geo, meshWorldMatrix, bones, options = {}) {
  const posAttr = geo?.attributes?.position;
  const count = posAttr ? posAttr.count : 0;
  const pos = posAttr ? posAttr.array : null;
  const skinIndex = new Float32Array(count * 4);
  const skinWeight = new Float32Array(count * 4);

  if (!pos || !count || !bones || !bones.length) return { skinIndex, skinWeight };

  const sigmaRatio = options.sigmaRatio ?? 0.16;
  const cutoff = options.cutoff ?? 0.015;
  const useTopoAffinity = options.topologyPenalty !== false && bones.length > 2;

  const segs = [];
  const positiveLens = [];
  for (let bi = 0; bi < bones.length; bi++) {
    const b = bones[bi];
    b.updateWorldMatrix(true, false);
    const e = b.matrixWorld.elements;
    const ax = e[12], ay = e[13], az = e[14];
    const hasChild = hasChildBone(b);
    const subSegs = [];
    let maxLen = 0;

    if (b.length > 1e-5) {
      const tail = getBoneTipWorld(b, 'tail', _vA);
      const len = Math.hypot(tail.x - ax, tail.y - ay, tail.z - az);
      subSegs.push({ ax, ay, az, bx: tail.x, by: tail.y, bz: tail.z, len });
      if (len > maxLen) maxLen = len;
    } else if (hasChild) {
      const bIsIkSpine = b.userData?.rigType === 'ik' && b.userData?.ikRole === 'spine';
      const spineChildren = bIsIkSpine
        ? b.children.filter((c) => c && c.isBone && c.visible !== false && (c.userData?.ikRole === 'spine' || c.userData?.ikRole === 'head'))
        : null;
      const iterChildren = spineChildren && spineChildren.length ? spineChildren : b.children;
      for (const c of iterChildren) {
        if (!c || !c.isBone || c.visible === false) continue;
        c.updateWorldMatrix(true, false);
        const ce = c.matrixWorld.elements;
        const cIsLeaf = !hasChildBone(c) && c.length <= 1e-5;
        const tEnd = cIsLeaf ? 0.58 : 0.9;
        const bx = ax + (ce[12] - ax) * tEnd;
        const by = ay + (ce[13] - ay) * tEnd;
        const bz = az + (ce[14] - az) * tEnd;
        const len = Math.hypot(bx - ax, by - ay, bz - az);
        subSegs.push({ ax, ay, az, bx, by, bz, len });
        if (len > maxLen) maxLen = len;
      }
      if (!subSegs.length) {
        subSegs.push({ ax, ay, az, bx: ax, by: ay, bz: az, len: 0 });
      }
    } else {
      subSegs.push({ ax, ay, az, bx: ax, by: ay, bz: az, len: 0 });
    }

    const skip = maxLen <= 1e-5 && hasChild && bones.length > 1;
    if (!skip && maxLen > 1e-5) positiveLens.push(maxLen);
    segs.push({ subSegs, len: maxLen, skip });
  }

  let medianLen = 0.5;
  if (positiveLens.length > 0) {
    positiveLens.sort((a, b) => a - b);
    medianLen = positiveLens[positiveLens.length >> 1];
  }
  const minSigma = options.minSigma ?? clamp(medianLen * 0.06, 0.002, 0.03);
  const maxSigma = options.maxSigma ?? Math.max(0.24, medianLen * 0.48);

  const activeSegs = [];
  for (let bi = 0; bi < segs.length; bi++) {
    if (!segs[bi].skip) activeSegs.push(bi);
  }
  if (!activeSegs.length) activeSegs.push(0);

  const boneSides = useTopoAffinity ? bones.map(getBoneSideTag) : null;
  const boneHops = useTopoAffinity ? buildBoneHopMatrix(bones) : null;
  const boneChains = useTopoAffinity ? bones.map((b) => (b?.userData?.rigType === 'ik' ? (b.userData.ikChainId || '') : '')) : null;
  const boneIsIk = useTopoAffinity ? bones.map((b) => Boolean(b?.userData?.rigType === 'ik')) : null;
  const nBones = bones.length;

  const we = meshWorldMatrix.elements;
  const d2Arr = new Float64Array(segs.length);
  const segLens = new Float64Array(segs.length);
  const topIdx = new Int32Array(4);
  const topScore = new Float32Array(4);

  for (let v = 0; v < count; v++) {
    const o = v * 3;
    const lx = pos[o], ly = pos[o + 1], lz = pos[o + 2];
    const wx = we[0] * lx + we[4] * ly + we[8] * lz + we[12];
    const wy = we[1] * lx + we[5] * ly + we[9] * lz + we[13];
    const wz = we[2] * lx + we[6] * ly + we[10] * lz + we[14];

    let minIdx = activeSegs[0];
    let minD2 = Infinity;
    for (let k = 0; k < activeSegs.length; k++) {
      const bi = activeSegs[k];
      const subSegs = segs[bi].subSegs;
      let bestSubD2 = Infinity;
      let bestSubLen = segs[bi].len;
      for (let si = 0; si < subSegs.length; si++) {
        const s = subSegs[si];
        const d2 = pointSegmentDistanceSq3D(wx, wy, wz, s.ax, s.ay, s.az, s.bx, s.by, s.bz);
        if (d2 < bestSubD2) {
          bestSubD2 = d2;
          bestSubLen = s.len;
        }
      }
      d2Arr[bi] = bestSubD2;
      segLens[bi] = bestSubLen;
      if (bestSubD2 < minD2) {
        minD2 = bestSubD2;
        minIdx = bi;
      }
    }

    const minLen = segLens[minIdx];
    const minSide = boneSides ? boneSides[minIdx] : '';
    const minChain = boneChains ? boneChains[minIdx] : '';
    const minIsIk = boneIsIk ? boneIsIk[minIdx] : false;
    const minHopRow = boneHops ? minIdx * nBones : 0;
    topIdx.fill(0);
    topScore.fill(0);

    for (let k = 0; k < activeSegs.length; k++) {
      const bi = activeSegs[k];
      const diff = Math.max(0, d2Arr[bi] - minD2);
      let score = 1;
      if (bi !== minIdx) {
        const sLen = segLens[bi];
        const baseLen = minLen > 1e-4 && sLen > 1e-4
          ? Math.min(minLen, sLen)
          : Math.max(minLen, sLen, medianLen * 0.24, 0.04);
        let sigma = clamp(baseLen * sigmaRatio, minSigma, maxSigma);
        let penalty = 1;
        if (useTopoAffinity) {
          const bSide = boneSides[bi];
          const bChain = boneChains[bi];
          const bIsIk = boneIsIk[bi];
          const hop = boneHops[minHopRow + bi];
          if (minChain && bChain && minChain !== bChain) {
            penalty = 14.0;
          } else if (minSide && bSide && minSide !== bSide) {
            penalty = 4.2;
          } else if (minIsIk && bIsIk && Boolean(minChain) !== Boolean(bChain)) {
            // Frontera entre torso y extremidad IK: transición suave solo en la articulación directa (hop=1)
            if (hop <= 1) {
              penalty = 1.65;
              sigma *= 0.78;
            } else {
              penalty = 7.5;
            }
          } else {
            if (hop <= 1) penalty = 1;
            else if (hop === 2) penalty = 1.3;
            else penalty = 2.4;
          }
        }
        score = Math.exp(-(diff * penalty) / (2 * sigma * sigma));
        if (score < cutoff) continue;
      }

      if (score > topScore[3]) {
        let posSlot = 3;
        while (posSlot > 0 && score > topScore[posSlot - 1]) {
          topScore[posSlot] = topScore[posSlot - 1];
          topIdx[posSlot] = topIdx[posSlot - 1];
          posSlot--;
        }
        topScore[posSlot] = score;
        topIdx[posSlot] = bi;
      }
    }

    const sum = topScore[0] + topScore[1] + topScore[2] + topScore[3];
    const b4 = v * 4;
    if (sum > 1e-12) {
      for (let k = 0; k < 4; k++) {
        skinIndex[b4 + k] = topScore[k] > 0 ? topIdx[k] : 0;
        skinWeight[b4 + k] = topScore[k] / sum;
      }
    } else {
      skinIndex[b4] = minIdx;
      skinWeight[b4] = 1;
    }
  }

  const smoothPasses = bones.length > 2 ? Math.max(0, Math.min(3, options.smoothPasses ?? 1)) : 0;
  if (smoothPasses > 0 && count >= 3) {
    const topo = prepareSculptGeometry(geo);
    if (topo && topo.W > 0) {
      const { W, weldOffsets, weldMembers, adjOffsets, adjNeighbors } = topo;
      const smoothAlpha = clamp(options.smoothAlpha ?? 0.24, 0, 0.85);
      const bIds = [];
      const bCur = [];
      const bAvg = [];
      const bBlend = [];
      const addEntry = (id, curAdd, avgAdd) => {
        for (let i = 0; i < bIds.length; i++) {
          if (bIds[i] === id) {
            bCur[i] += curAdd;
            bAvg[i] += avgAdd;
            return;
          }
        }
        bIds.push(id);
        bCur.push(curAdd);
        bAvg.push(avgAdd);
      };

      for (let pass = 0; pass < smoothPasses; pass++) {
        const prevIdx = skinIndex.slice();
        const prevWt = skinWeight.slice();
        for (let w = 0; w < W; w++) {
          const rep = weldMembers[weldOffsets[w]];
          const adjStart = adjOffsets[w];
          const adjEnd = adjOffsets[w + 1];
          const deg = adjEnd - adjStart;
          if (deg <= 0) continue;

          bIds.length = 0;
          bCur.length = 0;
          bAvg.length = 0;

          const rb4 = rep * 4;
          for (let j = 0; j < 4; j++) {
            const cw = prevWt[rb4 + j];
            if (!(cw > 1e-6)) continue;
            const bi = Math.round(prevIdx[rb4 + j]) | 0;
            if (bi >= 0 && bi < nBones) addEntry(bi, cw, 0);
          }

          let avgSum = 0;
          const invDeg = 1 / deg;
          for (let a = adjStart; a < adjEnd; a++) {
            const nRep = weldMembers[weldOffsets[adjNeighbors[a]]];
            const nb4 = nRep * 4;
            for (let j = 0; j < 4; j++) {
              const nwVal = prevWt[nb4 + j];
              if (!(nwVal > 1e-6)) continue;
              const bi = Math.round(prevIdx[nb4 + j]) | 0;
              if (bi >= 0 && bi < nBones) {
                const c = nwVal * invDeg;
                addEntry(bi, 0, c);
                avgSum += c;
              }
            }
          }
          if (avgSum <= 1e-6) continue;
          const normAvg = 1 / avgSum;

          bBlend.length = bIds.length;
          for (let i = 0; i < bIds.length; i++) {
            bBlend[i] = bCur[i] * (1 - smoothAlpha) + (bAvg[i] * normAvg) * smoothAlpha;
          }
          for (let i = 0; i < bIds.length - 1; i++) {
            for (let j = i + 1; j < bIds.length; j++) {
              if (bBlend[j] > bBlend[i]) {
                const tb = bBlend[i]; bBlend[i] = bBlend[j]; bBlend[j] = tb;
                const ti = bIds[i]; bIds[i] = bIds[j]; bIds[j] = ti;
              }
            }
          }

          const keep = Math.min(4, bIds.length);
          let keepSum = 0;
          for (let i = 0; i < keep; i++) {
            if (bBlend[i] > 1e-5) keepSum += bBlend[i];
          }
          if (keepSum <= 1e-6) continue;

          const start = weldOffsets[w];
          const end = weldOffsets[w + 1];
          for (let k = start; k < end; k++) {
            const b4 = weldMembers[k] * 4;
            for (let j = 0; j < 4; j++) {
              if (j < keep && bBlend[j] > 1e-5) {
                skinIndex[b4 + j] = bIds[j];
                skinWeight[b4 + j] = bBlend[j] / keepSum;
              } else {
                skinIndex[b4 + j] = 0;
                skinWeight[b4 + j] = 0;
              }
            }
          }
        }
      }
    }
  }

  return { skinIndex, skinWeight };
}

/**
 * Convierte un peso `[0..1]` a color RGB del mapa de calor (sin influencia = gris).
 */
export function weightToHeatRgb(w, out, offset = 0) {
  if (!(w > 0.001)) {
    out[offset] = 0.45;
    out[offset + 1] = 0.45;
    out[offset + 2] = 0.48;
    return out;
  }
  const t = clamp(w, 0, 1);
  let r, g, b;
  if (t < 0.25) {
    const k = t / 0.25;
    r = 0.1 + (0.06 - 0.1) * k;
    g = 0.28 + (0.8 - 0.28) * k;
    b = 0.94;
  } else if (t < 0.5) {
    const k = (t - 0.25) / 0.25;
    r = 0.06 + (0.16 - 0.06) * k;
    g = 0.8 + (0.86 - 0.8) * k;
    b = 0.94 + (0.32 - 0.94) * k;
  } else if (t < 0.75) {
    const k = (t - 0.5) / 0.25;
    r = 0.16 + (0.98 - 0.16) * k;
    g = 0.86 + (0.84 - 0.86) * k;
    b = 0.32 + (0.12 - 0.32) * k;
  } else {
    const k = (t - 0.75) / 0.25;
    r = 0.98 + (0.96 - 0.98) * k;
    g = 0.84 + (0.16 - 0.84) * k;
    b = 0.12 + (0.14 - 0.12) * k;
  }
  out[offset] = r;
  out[offset + 1] = g;
  out[offset + 2] = b;
  return out;
}

function getBoneWeightForVertex(si, sw, vertexIndex, boneIndex) {
  const b4 = vertexIndex * 4;
  let total = 0;
  for (let j = 0; j < 4; j++) {
    const w = sw[b4 + j];
    const bi = Math.round(si[b4 + j]) | 0;
    if (Number.isFinite(w) && w > 0 && bi === boneIndex) {
      total += w;
    }
  }
  return total;
}

/**
 * Actualiza el atributo `color` de la geometría de un `SkinnedMesh` para mostrar el mapa
 * de calor de influencias del hueso indicado.
 */
export function updateMeshWeightHeatmap(skMesh, bone) {
  if (!skMesh || !skMesh.geometry || !skMesh.skeleton) return false;
  const geo = skMesh.geometry;
  const pos = geo.attributes.position;
  const si = geo.attributes.skinIndex?.array;
  const sw = geo.attributes.skinWeight?.array;
  if (!pos || !si || !sw) return false;

  const boneIndex = skMesh.skeleton.bones.indexOf(bone);
  const vCount = pos.count;
  let colorAttr = geo.attributes.color;
  if (!colorAttr || colorAttr.itemSize !== 3 || colorAttr.count !== vCount) {
    colorAttr = new BufferAttribute(new Float32Array(vCount * 3), 3);
    geo.attributes.color = colorAttr;
  }
  const arr = colorAttr.array;

  for (let v = 0; v < vCount; v++) {
    const w = boneIndex >= 0 ? getBoneWeightForVertex(si, sw, v, boneIndex) : 0;
    weightToHeatRgb(w, arr, v * 3);
  }
  colorAttr.needsUpdate = true;
  return true;
}

export const RIG_STRENGTH_MIN = 0.005;
export const RIG_STRENGTH_MAX = 1.0;

export function rigSliderToStrength(sliderValue) {
  const num = Number(sliderValue);
  const t = Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : 0;
  const raw = RIG_STRENGTH_MIN + (RIG_STRENGTH_MAX - RIG_STRENGTH_MIN) * (t * t);
  return Math.round(raw * 1000) / 1000;
}

export function rigStrengthToSlider(strength) {
  const num = Number(strength);
  if (!Number.isFinite(num)) return 0.443;
  const clamped = Math.max(RIG_STRENGTH_MIN, Math.min(RIG_STRENGTH_MAX, num));
  const norm = (clamped - RIG_STRENGTH_MIN) / (RIG_STRENGTH_MAX - RIG_STRENGTH_MIN);
  return Math.sqrt(norm);
}

export function formatRigStrength(strength) {
  const num = Number(strength);
  const clamped = Number.isFinite(num)
    ? Math.max(0.001, Math.min(RIG_STRENGTH_MAX, num))
    : RIG_STRENGTH_MIN;
  return clamped < 0.1 ? clamped.toFixed(3) : clamped.toFixed(2);
}

/**
 * Pinta o borra pesos de un hueso sobre los vértices dentro de un radio esférico alrededor de `hitPoint`.
 */
export function applyWeightBrushAt(skMesh, hitPoint, bone, radius, strength = 0.42, modeOrErase = false, options = {}) {
  if (!skMesh || !skMesh.geometry || !skMesh.skeleton || !hitPoint) return false;
  const mode = typeof modeOrErase === 'string'
    ? (modeOrErase === 'erase' || modeOrErase === 'smooth' ? modeOrErase : 'paint')
    : (modeOrErase ? 'erase' : 'paint');

  const bones = skMesh.skeleton.bones || [];
  const boneIndex = bone ? bones.indexOf(bone) : -1;
  if (mode !== 'smooth' && boneIndex < 0) return false;
  if (mode === 'smooth' && !bones.length) return false;

  const geo = skMesh.geometry;
  const posAttr = geo.attributes.position;
  const siAttr = geo.attributes.skinIndex;
  const swAttr = geo.attributes.skinWeight;
  if (!posAttr || !siAttr || !swAttr) return false;

  const vCount = posAttr.count;
  const si = siAttr.array;
  const sw = swAttr.array;
  for (let i = 0; i < bones.length; i++) {
    bones[i]?.updateWorldMatrix(true, false);
  }
  skMesh.skeleton.update();

  if (!skMesh._world || skMesh._world.length < vCount * 3) {
    skMesh._world = new Float32Array(vCount * 3);
  }
  skMesh.computeSkinnedWorld(skMesh._world, vCount);
  const worldPos = skMesh._world;

  const topo = prepareSculptGeometry(geo);
  const r2 = radius * radius;
  const hx = hitPoint.x, hy = hitPoint.y, hz = hitPoint.z;
  let changed = false;

  if (mode === 'smooth') {
    if (!topo) return false;
    const { W, weldOffsets, weldMembers, adjOffsets, adjNeighbors } = topo;
    const prevSi = si.slice();
    const prevSw = sw.slice();
    const bIds = [];
    const bCur = [];
    const bAvg = [];
    const bBlend = [];

    const addWeightEntry = (id, curAdd, avgAdd) => {
      for (let i = 0; i < bIds.length; i++) {
        if (bIds[i] === id) {
          bCur[i] += curAdd;
          bAvg[i] += avgAdd;
          return;
        }
      }
      bIds.push(id);
      bCur.push(curAdd);
      bAvg.push(avgAdd);
    };

    for (let w = 0; w < W; w++) {
      const rep = weldMembers[weldOffsets[w]];
      const o = rep * 3;
      const dx = worldPos[o] - hx;
      const dy = worldPos[o + 1] - hy;
      const dz = worldPos[o + 2] - hz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;

      const adjStart = adjOffsets[w];
      const adjEnd = adjOffsets[w + 1];
      const deg = adjEnd - adjStart;
      if (deg <= 0) continue;

      const t = Math.sqrt(d2) / radius;
      const falloff = (1 - t * t) * (1 - t * t);
      const alpha = clamp(strength * falloff, 0, 1);
      if (alpha <= 1e-5) continue;

      bIds.length = 0;
      bCur.length = 0;
      bAvg.length = 0;

      const rb4 = rep * 4;
      for (let j = 0; j < 4; j++) {
        const cw = prevSw[rb4 + j];
        if (!Number.isFinite(cw) || cw <= 1e-6) continue;
        const bi = Math.round(prevSi[rb4 + j]) | 0;
        if (bi < 0 || bi >= bones.length) continue;
        addWeightEntry(bi, cw, 0);
      }

      let avgSum = 0;
      const invDeg = 1 / deg;
      for (let a = adjStart; a < adjEnd; a++) {
        const nw = adjNeighbors[a];
        const nRep = weldMembers[weldOffsets[nw]];
        const nb4 = nRep * 4;
        for (let j = 0; j < 4; j++) {
          const nwVal = prevSw[nb4 + j];
          if (!Number.isFinite(nwVal) || nwVal <= 1e-6) continue;
          const bi = Math.round(prevSi[nb4 + j]) | 0;
          if (bi < 0 || bi >= bones.length) continue;
          const contrib = nwVal * invDeg;
          addWeightEntry(bi, 0, contrib);
          avgSum += contrib;
        }
      }

      if (avgSum <= 1e-6) continue;
      const normAvg = 1 / avgSum;

      bBlend.length = bIds.length;
      for (let i = 0; i < bIds.length; i++) {
        bBlend[i] = bCur[i] * (1 - alpha) + (bAvg[i] * normAvg) * alpha;
      }

      for (let i = 0; i < bIds.length - 1; i++) {
        for (let j = i + 1; j < bIds.length; j++) {
          if (bBlend[j] > bBlend[i]) {
            const tb = bBlend[i]; bBlend[i] = bBlend[j]; bBlend[j] = tb;
            const ti = bIds[i]; bIds[i] = bIds[j]; bIds[j] = ti;
          }
        }
      }

      const keep = Math.min(4, bIds.length);
      let keepSum = 0;
      for (let i = 0; i < keep; i++) {
        if (bBlend[i] > 1e-5) keepSum += bBlend[i];
      }
      if (keepSum <= 1e-6) continue;

      const start = weldOffsets[w];
      const end = weldOffsets[w + 1];
      let vertChanged = false;
      for (let j = 0; j < 4; j++) {
        const nextIdx = j < keep && bBlend[j] > 1e-5 ? bIds[j] : 0;
        const nextWt = j < keep && bBlend[j] > 1e-5 ? bBlend[j] / keepSum : 0;
        if (
          Math.abs(nextWt - prevSw[rb4 + j]) > 1e-5 ||
          (nextWt > 1e-5 && (Math.round(prevSi[rb4 + j]) | 0) !== nextIdx)
        ) {
          vertChanged = true;
          break;
        }
      }
      if (!vertChanged) continue;

      for (let k = start; k < end; k++) {
        const b4 = weldMembers[k] * 4;
        for (let j = 0; j < 4; j++) {
          if (j < keep && bBlend[j] > 1e-5) {
            si[b4 + j] = bIds[j];
            sw[b4 + j] = bBlend[j] / keepSum;
          } else {
            si[b4 + j] = 0;
            sw[b4 + j] = 0;
          }
        }
      }
      changed = true;
    }
  } else {
    let fallbackBoneIndex = -1;
    if (mode === 'erase' && bones.length > 1) {
      if (bone.parent && bone.parent.isBone) {
        fallbackBoneIndex = bones.indexOf(bone.parent);
      }
      if (fallbackBoneIndex < 0 && bone.children) {
        for (const ch of bone.children) {
          if (ch && ch.isBone) {
            const ci = bones.indexOf(ch);
            if (ci >= 0 && ci !== boneIndex) {
              fallbackBoneIndex = ci;
              break;
            }
          }
        }
      }
      if (fallbackBoneIndex < 0) {
        fallbackBoneIndex = bones.findIndex((b, idx) => idx !== boneIndex && Boolean(b));
      }
    }

    const idxs = new Int32Array(4);
    const wts = new Float32Array(4);

    const editVertex = (v, amount) => {
      const b4 = v * 4;
      let curW = 0;
      let sumOther = 0;
      let count = 0;

      for (let j = 0; j < 4; j++) {
        const w = sw[b4 + j];
        const bi = Math.round(si[b4 + j]) | 0;
        if (!Number.isFinite(w) || w <= 1e-6 || bi < 0 || bi >= bones.length) continue;
        if (bi === boneIndex) {
          curW += w;
        } else {
          let merged = false;
          for (let k = 0; k < count; k++) {
            if (idxs[k] === bi) {
              wts[k] += w;
              merged = true;
              break;
            }
          }
          if (!merged && count < 4) {
            idxs[count] = bi;
            wts[count] = w;
            count++;
          }
          sumOther += w;
        }
      }

      let nextW;
      if (mode === 'erase') {
        if (curW <= 1e-6) return false;
        if (sumOther > 1e-5) {
          nextW = Math.max(0, curW - amount);
          if (nextW < 0.015) nextW = 0;
        } else if (fallbackBoneIndex >= 0) {
          nextW = Math.max(0, curW - amount);
          if (nextW < 0.015) nextW = 0;
          idxs[0] = fallbackBoneIndex;
          wts[0] = 1 - nextW;
          count = 1;
          sumOther = wts[0];
        } else {
          return false;
        }
      } else {
        nextW = Math.min(1, curW + amount);
        if (sumOther <= 1e-5) nextW = 1;
      }

      if (Math.abs(nextW - curW) <= 1e-5) return false;

      const outIdx = [];
      const outWt = [];

      if (nextW > 1e-5) {
        outIdx.push(boneIndex);
        outWt.push(nextW);
      }

      if (count > 0) {
        const remainingTarget = nextW > 1e-5 ? Math.max(0, 1 - nextW) : 1;
        if (remainingTarget > 1e-5 && sumOther > 1e-6) {
          const maxOther = nextW > 1e-5 ? 3 : 4;
          if (count > maxOther) {
            for (let a = 0; a < count - 1; a++) {
              for (let b = a + 1; b < count; b++) {
                if (wts[b] > wts[a]) {
                  const tw = wts[a]; wts[a] = wts[b]; wts[b] = tw;
                  const ti = idxs[a]; idxs[a] = idxs[b]; idxs[b] = ti;
                }
              }
            }
            count = maxOther;
            sumOther = 0;
            for (let k = 0; k < count; k++) sumOther += wts[k];
          }
          const scale = sumOther > 1e-6 ? remainingTarget / sumOther : 0;
          for (let k = 0; k < count; k++) {
            const wScaled = wts[k] * scale;
            if (wScaled > 1e-5) {
              outIdx.push(idxs[k]);
              outWt.push(wScaled);
            }
          }
        }
      }

      if (outIdx.length === 0) {
        const safeBone = fallbackBoneIndex >= 0 ? fallbackBoneIndex : boneIndex;
        if (safeBone >= 0 && safeBone < bones.length) {
          outIdx.push(safeBone);
          outWt.push(1);
        }
      }

      for (let j = 0; j < 4; j++) {
        if (j < outIdx.length) {
          si[b4 + j] = outIdx[j];
          sw[b4 + j] = outWt[j];
        } else {
          si[b4 + j] = 0;
          sw[b4 + j] = 0;
        }
      }
      return true;
    };

    if (topo) {
      const { W, weldOffsets, weldMembers } = topo;
      for (let w = 0; w < W; w++) {
        const rep = weldMembers[weldOffsets[w]];
        const o = rep * 3;
        const dx = worldPos[o] - hx;
        const dy = worldPos[o + 1] - hy;
        const dz = worldPos[o + 2] - hz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= r2) continue;
        const t = Math.sqrt(d2) / radius;
        const falloff = (1 - t * t) * (1 - t * t);
        const amount = strength * falloff;
        const start = weldOffsets[w];
        const end = weldOffsets[w + 1];
        for (let k = start; k < end; k++) {
          if (editVertex(weldMembers[k], amount)) changed = true;
        }
      }
    } else {
      for (let v = 0; v < vCount; v++) {
        const o = v * 3;
        const dx = worldPos[o] - hx;
        const dy = worldPos[o + 1] - hy;
        const dz = worldPos[o + 2] - hz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= r2) continue;
        const t = Math.sqrt(d2) / radius;
        const falloff = (1 - t * t) * (1 - t * t);
        if (editVertex(v, strength * falloff)) changed = true;
      }
    }
  }

  if (changed) {
    siAttr.needsUpdate = true;
    swAttr.needsUpdate = true;
    skMesh.refreshSkinning();
    if (options.refreshHeatmap !== false && bone) {
      updateMeshWeightHeatmap(skMesh, bone);
    }
  }
  return changed;
}

/**
 * Fija una lista de mallas (`Mesh` o `SkinnedMesh`) a un esqueleto de huesos calculando
 * sus pesos automáticos. Convierte mallas estáticas en `SkinnedMesh` y devuelve funciones
 * `undo()` / `redo()` listas para historial.
 */
export function bindMeshesToSkeleton(meshes, bones, options = {}) {
  const meshList = Array.isArray(meshes) ? meshes.filter(isRigMesh) : [];
  const orderedBones = Array.isArray(bones) ? bones.filter((b) => b && b.isBone) : [];
  if (!meshList.length || !orderedBones.length) {
    return { ok: false, records: [], bones: [], primarySkinned: null, replaceMap: new Map() };
  }

  for (const b of orderedBones) b.updateWorldMatrix(true, false);

  const scene = options.scene || null;
  const onReplaceMesh = typeof options.onReplaceMesh === 'function' ? options.onReplaceMesh : null;
  const records = [];
  const replaceMap = new Map();

  for (const srcMesh of meshList) {
    const parent = srcMesh.parent;
    const isAlreadySkinned = Boolean(srcMesh.isSkinnedMesh);

    const prevGeo = srcMesh.geometry;
    let uniqueGeo = prevGeo;
    if (scene && typeof scene.traverse === 'function') {
      let shareCount = 0;
      scene.traverse((n) => {
        if (n !== srcMesh && n.isMesh && n.geometry === prevGeo) shareCount++;
      });
      if (shareCount > 0 && typeof prevGeo.clone === 'function') {
        uniqueGeo = prevGeo.clone();
        if (typeof srcMesh.setGeometry === 'function') srcMesh.setGeometry(uniqueGeo);
        else srcMesh.geometry = uniqueGeo;
      }
    }

    srcMesh.updateWorldMatrix(true, false);

    const prevSkinIdx = uniqueGeo.attributes.skinIndex ? uniqueGeo.attributes.skinIndex.array.slice() : null;
    const prevSkinWt = uniqueGeo.attributes.skinWeight ? uniqueGeo.attributes.skinWeight.array.slice() : null;
    const prevSkeleton = isAlreadySkinned ? srcMesh.skeleton : null;
    const prevBindMatrix = isAlreadySkinned ? srcMesh.bindMatrix.clone() : null;

    const { skinIndex, skinWeight } = computeAutoSkinWeights(
      uniqueGeo,
      srcMesh.matrixWorld,
      orderedBones,
      options.weightOptions
    );
    uniqueGeo.setAttribute('skinIndex', skinIndex, 4);
    uniqueGeo.setAttribute('skinWeight', skinWeight, 4);

    let targetSkinned = srcMesh;
    if (!isAlreadySkinned) {
      targetSkinned = new SkinnedMesh(uniqueGeo, srcMesh.material);
      targetSkinned.name = srcMesh.name;
      targetSkinned.position.copy(srcMesh.position);
      targetSkinned.quaternion.copy(srcMesh.quaternion);
      targetSkinned.scale.copy(srcMesh.scale);
      if (srcMesh.pivot && targetSkinned.pivot) targetSkinned.pivot.copy(srcMesh.pivot);
      targetSkinned.castShadow = srcMesh.castShadow;
      targetSkinned.receiveShadow = srcMesh.receiveShadow;
      targetSkinned.visible = srcMesh.visible;
      targetSkinned.frustumCulled = srcMesh.frustumCulled;
      targetSkinned.renderOrder = srcMesh.renderOrder;
      if (srcMesh.userData) targetSkinned.userData = { ...srcMesh.userData };
      replaceObjectInHierarchy(srcMesh, targetSkinned, onReplaceMesh);
      replaceMap.set(srcMesh, targetSkinned);
    }

    const skeleton = new Skeleton(orderedBones);
    targetSkinned.bind(skeleton, targetSkinned.matrixWorld.clone());
    targetSkinned.refreshSkinning();

    records.push({
      srcMesh,
      targetSkinned,
      parent,
      replaced: !isAlreadySkinned,
      prevGeo,
      uniqueGeo,
      prevSkinIdx,
      prevSkinWt,
      afterSkinIdx: skinIndex.slice(),
      afterSkinWt: skinWeight.slice(),
      prevSkeleton,
      prevBindMatrix,
      afterSkeleton: skeleton,
      afterBindMatrix: targetSkinned.bindMatrix.clone(),
    });
  }

  const undo = () => {
    const undoMap = new Map();
    for (const rec of records) {
      if (rec.replaced) {
        replaceObjectInHierarchy(rec.targetSkinned, rec.srcMesh, onReplaceMesh);
        undoMap.set(rec.targetSkinned, rec.srcMesh);
      }
      const geo = rec.srcMesh.geometry;
      if (rec.srcMesh.geometry !== rec.prevGeo) {
        if (typeof rec.srcMesh.setGeometry === 'function') rec.srcMesh.setGeometry(rec.prevGeo);
        else rec.srcMesh.geometry = rec.prevGeo;
      }
      if (geo === rec.uniqueGeo) {
        if (rec.prevSkinIdx) geo.setAttribute('skinIndex', rec.prevSkinIdx.slice(), 4);
        else delete geo.attributes.skinIndex;
        if (rec.prevSkinWt) geo.setAttribute('skinWeight', rec.prevSkinWt.slice(), 4);
        else delete geo.attributes.skinWeight;
      }
      if (!rec.replaced && rec.srcMesh.isSkinnedMesh) {
        if (rec.prevSkeleton) rec.srcMesh.bind(rec.prevSkeleton, rec.prevBindMatrix);
        else rec.srcMesh.skeleton = null;
        rec.srcMesh.refreshSkinning();
      }
    }
    return undoMap;
  };

  const redo = () => {
    for (const rec of records) {
      if (rec.replaced) {
        replaceObjectInHierarchy(rec.srcMesh, rec.targetSkinned, onReplaceMesh);
      }
      const mesh = rec.targetSkinned;
      if (mesh.geometry !== rec.uniqueGeo) {
        if (typeof mesh.setGeometry === 'function') mesh.setGeometry(rec.uniqueGeo);
        else mesh.geometry = rec.uniqueGeo;
      }
      rec.uniqueGeo.setAttribute('skinIndex', rec.afterSkinIdx.slice(), 4);
      rec.uniqueGeo.setAttribute('skinWeight', rec.afterSkinWt.slice(), 4);
      for (const b of rec.afterSkeleton.bones) b.updateWorldMatrix(true, false);
      mesh.bind(rec.afterSkeleton, rec.afterBindMatrix);
      mesh.refreshSkinning();
    }
    return replaceMap;
  };

  return {
    ok: true,
    records,
    bones: orderedBones,
    primarySkinned: records[0]?.targetSkinned || null,
    replaceMap,
    undo,
    redo,
  };
}
