import { wrapUnit } from './colorUtils.js';
import { getPaintTriData, ensurePaintSeamLinks } from './uvAtlas.js';

function dilateDirtyGutter(painter, st, gutterSource, w, h, dirtyMinX, dirtyMinY, dirtyMaxX, dirtyMaxY, pad = 4) {
  if (!gutterSource || dirtyMaxX < dirtyMinX || dirtyMaxY < dirtyMinY) {
    return { minX: dirtyMinX, minY: dirtyMinY, maxX: dirtyMaxX, maxY: dirtyMaxY };
  }
  const data = st.data;
  const acc = st.accumData;
  const touchedStamp = st.touchedStamp;
  const stampId = st.stampId;
  const gx0 = Math.max(0, dirtyMinX - pad);
  const gx1 = Math.min(w - 1, dirtyMaxX + pad);
  const gy0 = Math.max(0, dirtyMinY - pad);
  const gy1 = Math.min(h - 1, dirtyMaxY + pad);

  let outMinX = dirtyMinX, outMaxX = dirtyMaxX, outMinY = dirtyMinY, outMaxY = dirtyMaxY;
  for (let py = gy0; py <= gy1; py++) {
    const row = py * w;
    for (let px = gx0; px <= gx1; px++) {
      const gIdx = row + px;
      const srcIdx = gutterSource[gIdx];
      if (srcIdx < 0 || touchedStamp[srcIdx] !== stampId) continue;
      if (touchedStamp[gIdx] !== stampId) {
        painter._touchTexel(st, gIdx);
      }
      const so = srcIdx * 4;
      const go = gIdx * 4;
      data[go] = data[so];
      data[go + 1] = data[so + 1];
      data[go + 2] = data[so + 2];
      data[go + 3] = data[so + 3];
      if (acc) {
        acc[go] = acc[so];
        acc[go + 1] = acc[so + 1];
        acc[go + 2] = acc[so + 2];
        acc[go + 3] = acc[so + 3];
      }
      if (px < outMinX) outMinX = px;
      if (px > outMaxX) outMaxX = px;
      if (py < outMinY) outMinY = py;
      if (py > outMaxY) outMaxY = py;
    }
  }
  return { minX: outMinX, minY: outMinY, maxX: outMaxX, maxY: outMaxY };
}

export function hash2Seed(ix, iy, seed) {
  let n = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177) | 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function fillSplatterDrops(seed, out) {
  // 7 organic droplets stored in out[0..20]: [uOffset, vOffset, dropRadius]
  for (let i = 0; i < 7; i++) {
    const a = hash2Seed(i * 13 + 1, seed, seed + 7) * Math.PI * 2;
    const dist = i === 0 ? 0.08 * hash2Seed(3, i, seed) : 0.18 + 0.66 * Math.sqrt(hash2Seed(i * 7 + 5, seed + 19, i));
    const r = i === 0
      ? 0.24 + 0.1 * hash2Seed(11, i, seed)
      : 0.08 + 0.14 * hash2Seed(i * 23 + 3, seed + 31, i + 2);
    const o = i * 3;
    out[o] = Math.cos(a) * dist;
    out[o + 1] = Math.sin(a) * dist;
    out[o + 2] = r;
  }
}

export function evalBrushFalloff(t, hardness = 0.35) {
  if (t >= 1) return 0;
  if (t <= 0) return 1;
  const h = Math.max(0, Math.min(0.98, Number(hardness) || 0));
  const inner = h * 0.9;
  if (t <= inner) return 1;
  const u = Math.max(0, Math.min(1, (1 - t) / Math.max(1e-4, 1 - inner)));
  return u * u * u * (u * (u * 6 - 15) + 10);
}

export function evalPresetFalloff(preset, d, ddx, ddy, ddz, d2, invLocalR, hardness, splatterDrops, dabSeed) {
  if (preset === 'round') {
    return evalBrushFalloff(Math.sqrt(d2) * invLocalR, hardness);
  }
  if (preset === 'hard') {
    return evalBrushFalloff(Math.sqrt(d2) * invLocalR, Math.max(0.88, hardness));
  }
  if (preset === 'soft') {
    const f = evalBrushFalloff(Math.sqrt(d2) * invLocalR, Math.min(0.18, hardness * 0.3));
    return f * f * 0.72;
  }

  const u = (ddx * d.tx + ddy * d.ty + ddz * d.tz) * invLocalR;
  const v = (ddx * d.bx + ddy * d.by + ddz * d.bz) * invLocalR;
  const n = (ddx * d.nx + ddy * d.ny + ddz * d.nz) * invLocalR;

  if (preset === 'pixel') {
    const dBox = Math.max(Math.abs(u), Math.abs(v), Math.abs(n) * 1.15);
    if (dBox >= 0.94) return 0;
    if (dBox <= 0.80) return 1;
    return (0.94 - dBox) / 0.14;
  }

  if (preset === 'chisel') {
    const ur = u * 0.819152 - v * 0.573576;
    const vr = u * 0.573576 + v * 0.819152;
    const ed = Math.hypot(ur, vr * 2.9, n * 1.15);
    return evalBrushFalloff(ed, Math.max(0.72, hardness));
  }

  if (preset === 'stipple') {
    const env = evalBrushFalloff(Math.sqrt(d2) * invLocalR, Math.min(0.65, hardness));
    if (env <= 0) return 0;
    const gx = Math.floor((u + 1.5) * 8.5 + (dabSeed % 5) * 0.31);
    const gy = Math.floor((v + 1.5) * 8.5 + (dabSeed % 7) * 0.27);
    const rnd = hash2Seed(gx, gy, dabSeed);
    if (rnd > 0.24 + env * 0.58) return 0;
    const grain = 0.52 + 0.48 * hash2Seed(gx + 19, gy - 11, dabSeed + 3);
    return env * grain;
  }

  if (preset === 'splatter') {
    if (Math.abs(n) > 0.75) return 0;
    let best = 0;
    const dropHard = Math.max(0.72, hardness);
    for (let k = 0; k < 21; k += 3) {
      const du = u - splatterDrops[k];
      const dv = v - splatterDrops[k + 1];
      const dr = splatterDrops[k + 2];
      const distSq = du * du + dv * dv;
      if (distSq < dr * dr) {
        const f = evalBrushFalloff(Math.sqrt(distSq) / dr, dropHard);
        if (f > best) best = f;
      }
    }
    return best;
  }

  if (preset === 'rake') {
    const env = evalBrushFalloff(Math.sqrt(d2) * invLocalR, Math.max(0.55, hardness));
    if (env <= 0) return 0;
    const wave = Math.abs(Math.sin(v * Math.PI * 5.0));
    if (wave <= 0.22) return 0;
    const strand = Math.pow((wave - 0.22) / 0.78, 0.85);
    return env * strand;
  }

  return evalBrushFalloff(Math.sqrt(d2) * invLocalR, hardness);
}

export function applyBucketFillImpl(painter, hit) {
  const st = painter._stroke;
  if (!st) return;
  const [tr, tg, tb] = st.rgb;
  const alpha = Math.max(0.05, Math.min(1, Number(painter.strength) || 1));

  if (st.mode === 'vertex') {
    const posAttr = st.geometry.attributes.position;
    const arr = st.colAttr.array;
    const stride = st.colAttr.itemSize || 4;
    const rF = tr / 255, gF = tg / 255, bF = tb / 255;

    const seedIdx = hit.face ? hit.face.a : 0;
    const so = seedIdx * stride;
    const sr = arr[so], sg = arr[so + 1], sb = arr[so + 2];
    const tolSq = 0.08;
    for (let i = 0; i < posAttr.count; i++) {
      const vo = i * stride;
      const dr = arr[vo] - sr, dg = arr[vo + 1] - sg, db = arr[vo + 2] - sb;
      if (dr * dr + dg * dg + db * db <= tolSq) {
        painter._recordVertex(st, i);
        arr[vo] = arr[vo] + (rF - arr[vo]) * alpha;
        arr[vo + 1] = arr[vo + 1] + (gF - arr[vo + 1]) * alpha;
        arr[vo + 2] = arr[vo + 2] + (bF - arr[vo + 2]) * alpha;
        if (stride === 4) arr[vo + 3] = 1;
      }
    }
    st.colAttr.needsUpdate = true;
    return;
  }

  const w = st.width;
  const h = st.height;
  const data = st.data;
  const triData = getPaintTriData(st.mesh, w, h, true);
  const owner = triData?.pixelTriOwner || null;
  const gutterSource = triData?.gutterSource || null;
  const seamLinks = triData ? ensurePaintSeamLinks(triData, w, h) : null;

  const uv = hit.uv || { x: 0.5, y: 0.5 };
  const sx = Math.max(0, Math.min(w - 1, Math.floor(wrapUnit(uv.x) * w)));
  const sy = Math.max(0, Math.min(h - 1, Math.floor(wrapUnit(uv.y) * h)));
  const seed = sy * w + sx;
  const seedOff = seed * 4;
  const sr = data[seedOff], sg = data[seedOff + 1], sb = data[seedOff + 2];
  const tol = Math.round(14 + (1 - Math.max(0, Math.min(1, painter.hardness))) * 46);
  const tolSq = tol * tol * 3;

  const visited = new Uint8Array(w * h);
  const queue = [seed];
  visited[seed] = 1;
  let qHead = 0;
  let dirtyMinX = w, dirtyMinY = h, dirtyMaxX = -1, dirtyMaxY = -1;

  while (qHead < queue.length) {
    const cur = queue[qHead++];
    const co = cur * 4;
    const cr = data[co], cg = data[co + 1], cb = data[co + 2];
    const dr = cr - sr, dg = cg - sg, db = cb - sb;
    if (dr * dr + dg * dg + db * db > tolSq) continue;

    painter._touchTexel(st, cur);
    const sa = data[co + 3] / 255;
    const outA = alpha + sa * (1 - alpha);
    if (outA > 1e-5) {
      const wSrc = (sa * (1 - alpha)) / outA;
      const wDst = alpha / outA;
      data[co] = Math.min(255, Math.round(cr * wSrc + tr * wDst));
      data[co + 1] = Math.min(255, Math.round(cg * wSrc + tg * wDst));
      data[co + 2] = Math.min(255, Math.round(cb * wSrc + tb * wDst));
    }
    data[co + 3] = Math.min(255, Math.round(outA * 255));

    const x = cur % w;
    const y = (cur - x) / w;
    if (x < dirtyMinX) dirtyMinX = x;
    if (x > dirtyMaxX) dirtyMaxX = x;
    if (y < dirtyMinY) dirtyMinY = y;
    if (y > dirtyMaxY) dirtyMaxY = y;

    if (x > 0) {
      const nb = cur - 1;
      if (!visited[nb] && (!owner || owner[nb] !== -1)) { visited[nb] = 1; queue.push(nb); }
    }
    if (x + 1 < w) {
      const nb = cur + 1;
      if (!visited[nb] && (!owner || owner[nb] !== -1)) { visited[nb] = 1; queue.push(nb); }
    }
    if (y > 0) {
      const nb = cur - w;
      if (!visited[nb] && (!owner || owner[nb] !== -1)) { visited[nb] = 1; queue.push(nb); }
    }
    if (y + 1 < h) {
      const nb = cur + w;
      if (!visited[nb] && (!owner || owner[nb] !== -1)) { visited[nb] = 1; queue.push(nb); }
    }
    if (seamLinks) {
      const cross = seamLinks.get(cur);
      if (cross) {
        for (let ci = 0; ci < cross.length; ci++) {
          const nb = cross[ci];
          if (!visited[nb]) { visited[nb] = 1; queue.push(nb); }
        }
      }
    }
  }

  if (gutterSource && dirtyMaxX >= dirtyMinX) {
    dilateDirtyGutter(painter, st, gutterSource, w, h, dirtyMinX, dirtyMinY, dirtyMaxX, dirtyMaxY, 6);
  }

  st.texture.needsUpdate = true;
}

export function applyVertexSegmentsImpl(painter, st, segs, segCount, localR, r2, strength, hardness, flowScale = 1) {
  const triData = getPaintTriData(st.mesh, 0, 0, false);
  if (!triData) return;
  const posArr = triData.posArr;
  const norArr = triData.norArr;
  const vCount = (posArr.length / 3) | 0;
  const arr = st.colAttr.array;
  const stride = st.colAttr.itemSize || 4;
  const startSnap = st.startSnap;
  const baseSnap = st.baseSnap;
  const mask = st.mask;
  const tool = st.tool;
  const preset = tool === 'brush' ? (st.brushPreset || 'round') : 'round';
  const invLocalR = 1 / localR;
  const [tr, tg, tb] = st.rgb;
  const targetR = tr / 255, targetG = tg / 255, targetB = tb / 255;
  const frontOnly = painter.frontFacesOnly;

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let s = 0; s < segCount; s++) {
    const seg = segs[s];
    if (seg.minX < minX) minX = seg.minX;
    if (seg.minY < minY) minY = seg.minY;
    if (seg.minZ < minZ) minZ = seg.minZ;
    if (seg.maxX > maxX) maxX = seg.maxX;
    if (seg.maxY > maxY) maxY = seg.maxY;
    if (seg.maxZ > maxZ) maxZ = seg.maxZ;
  }

  let changed = false;
  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const vx = posArr[o], vy = posArr[o + 1], vz = posArr[o + 2];
    if (vx < minX || vx > maxX || vy < minY || vy > maxY || vz < minZ || vz > maxZ) continue;

    let bestD2 = r2;
    let bestSeg = null;
    let bestDdx = 0, bestDdy = 0, bestDdz = 0;
    for (let s = 0; s < segCount; s++) {
      const seg = segs[s];
      if (vx < seg.minX || vx > seg.maxX || vy < seg.minY || vy > seg.maxY || vz < seg.minZ || vz > seg.maxZ) continue;
      if (frontOnly && norArr) {
        const dot = norArr[o] * seg.nx + norArr[o + 1] * seg.ny + norArr[o + 2] * seg.nz;
        if (dot < -0.15) continue;
      }
      const px0 = vx - seg.ax, py0 = vy - seg.ay, pz0 = vz - seg.az;
      let t = seg.invLenSq > 0 ? (px0 * seg.abx + py0 * seg.aby + pz0 * seg.abz) * seg.invLenSq : 0;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const ddx = vx - (seg.ax + seg.abx * t);
      const ddy = vy - (seg.ay + seg.aby * t);
      const ddz = vz - (seg.az + seg.abz * t);
      const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestSeg = seg;
        bestDdx = ddx; bestDdy = ddy; bestDdz = ddz;
      }
    }
    if (!bestSeg) continue;

    const f = evalPresetFalloff(
      preset,
      { nx: bestSeg.nx, ny: bestSeg.ny, nz: bestSeg.nz, tx: bestSeg.tx, ty: bestSeg.ty, tz: bestSeg.tz, bx: bestSeg.bxv, by: bestSeg.byv, bz: bestSeg.bzv },
      bestDdx, bestDdy, bestDdz, bestD2, invLocalR, hardness, painter._splatterDrops, st.dabSeed || 1
    );
    if (f <= 0) continue;

    painter._recordVertex(st, i);
    const co = i * stride;
    if (tool === 'airbrush') {
      const a = Math.min(1, f * strength * 0.32 * flowScale);
      arr[co] += (targetR - arr[co]) * a;
      arr[co + 1] += (targetG - arr[co + 1]) * a;
      arr[co + 2] += (targetB - arr[co + 2]) * a;
    } else if (tool === 'eraser') {
      const nextA = Math.min(1, f * strength);
      if (nextA > mask[i]) mask[i] = nextA;
      const a = mask[i];
      arr[co] = startSnap[co] + (baseSnap[co] - startSnap[co]) * a;
      arr[co + 1] = startSnap[co + 1] + (baseSnap[co + 1] - startSnap[co + 1]) * a;
      arr[co + 2] = startSnap[co + 2] + (baseSnap[co + 2] - startSnap[co + 2]) * a;
    } else {
      const nextA = Math.min(1, f * strength);
      if (nextA > mask[i]) mask[i] = nextA;
      const a = mask[i];
      arr[co] = startSnap[co] + (targetR - startSnap[co]) * a;
      arr[co + 1] = startSnap[co + 1] + (targetG - startSnap[co + 1]) * a;
      arr[co + 2] = startSnap[co + 2] + (targetB - startSnap[co + 2]) * a;
    }
    if (stride === 4) arr[co + 3] = 1;
    changed = true;
  }
  if (changed) st.colAttr.needsUpdate = true;
}

export function applyTextureSegmentsImpl(painter, st, segs, segCount, localR, r2, strength, hardness, flowScale = 1) {
  const w = st.width;
  const h = st.height;
  const triData = getPaintTriData(st.mesh, w, h, true);
  if (!triData || !triData.uvArr) return;

  const { tris, idx, posArr, triAabb, triFaceNormal, triUvData, triUvValid, grid, gutterSource } = triData;
  const data = st.data;
  const startSnap = st.startSnap;
  const baseSnap = st.baseSnap;
  const alphaMask = st.alphaMask;
  const touchedStamp = st.touchedStamp;
  const stampId = st.stampId;
  const touched = st.touched;
  const acc = st.accumData;
  const tool = st.tool;
  const preset = tool === 'brush' ? (st.brushPreset || 'round') : 'round';
  const [tr, tg, tb] = st.rgb;
  const frontOnly = painter.frontFacesOnly;
  const invLocalR = 1 / localR;
  const isSimpleCapsule = preset === 'round' || preset === 'hard' || preset === 'soft';
  const capHardness = preset === 'hard' ? Math.max(0.88, hardness) : preset === 'soft' ? Math.min(0.18, hardness * 0.3) : hardness;
  const isSoftPreset = preset === 'soft';
  const isAirbrush = tool === 'airbrush';
  const isEraser = tool === 'eraser';
  const airFactor = strength * 0.24 * flowScale;
  const dabStampId = painter._nextDabStamp(w * h);
  const dabStamp = painter._dabStamp;
  const invW = 1 / w;
  const invH = 1 / h;

  let dirtyMinX = w, dirtyMinY = h, dirtyMaxX = -1, dirtyMaxY = -1;
  const nearSegIdx = new Int32Array(segCount);

  const processTri = (t) => {
    if (!triUvValid[t]) return;
    const b6 = t * 6;
    const minX = triAabb[b6], minY = triAabb[b6 + 1], minZ = triAabb[b6 + 2];
    const maxX = triAabb[b6 + 3], maxY = triAabb[b6 + 4], maxZ = triAabb[b6 + 5];
    const t3 = t * 3;
    const fnx = triFaceNormal[t3], fny = triFaceNormal[t3 + 1], fnz = triFaceNormal[t3 + 2];

    let nearCount = 0;
    for (let s = 0; s < segCount; s++) {
      const seg = segs[s];
      if (maxX < seg.minX || minX > seg.maxX || maxY < seg.minY || minY > seg.maxY || maxZ < seg.minZ || minZ > seg.maxZ) {
        continue;
      }
      if (frontOnly && (fnx * seg.nx + fny * seg.ny + fnz * seg.nz) < -0.26) continue;
      nearSegIdx[nearCount++] = s;
    }
    if (nearCount === 0) return;

    const ia = idx ? idx[t3] : t3;
    const ib = idx ? idx[t3 + 1] : t3 + 1;
    const ic = idx ? idx[t3 + 2] : t3 + 2;

    const pa = ia * 3, pb = ib * 3, pc = ic * 3;
    const ax = posArr[pa], ay = posArr[pa + 1], az = posArr[pa + 2];
    const bx = posArr[pb], by = posArr[pb + 1], bz = posArr[pb + 2];
    const cx = posArr[pc], cy = posArr[pc + 1], cz = posArr[pc + 2];

    const uo = t * 11;
    const ua = triUvData[uo], va = triUvData[uo + 1];
    const u0x = triUvData[uo + 2], u0y = triUvData[uo + 3];
    const u1x = triUvData[uo + 4], u1y = triUvData[uo + 5];
    const invDet = triUvData[uo + 6];
    const minU = triUvData[uo + 7], maxU = triUvData[uo + 8];
    const minV = triUvData[uo + 9], maxV = triUvData[uo + 10];

    let cMinU = minU, cMaxU = maxU, cMinV = minV, cMaxV = maxV;
    const rawW = Math.max(0, Math.ceil(maxU * w) - Math.floor(minU * w) + 2);
    const rawH = Math.max(0, Math.ceil(maxV * h) - Math.floor(minV * h) + 2);

    if (rawW * rawH > 196) {
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      const E11 = e1x * e1x + e1y * e1y + e1z * e1z;
      const E12 = e1x * e2x + e1y * e2y + e1z * e2z;
      const E22 = e2x * e2x + e2y * e2y + e2z * e2z;
      const detE = E11 * E22 - E12 * E12;
      if (detE > 1e-12) {
        const invDetE = 1 / detE;
        const g1x = (E22 * e1x - E12 * e2x) * invDetE;
        const g1y = (E22 * e1y - E12 * e2y) * invDetE;
        const g1z = (E22 * e1z - E12 * e2z) * invDetE;
        const g2x = (E11 * e2x - E12 * e1x) * invDetE;
        const g2y = (E11 * e2y - E12 * e1y) * invDetE;
        const g2z = (E11 * e2z - E12 * e1z) * invDetE;

        const gradUx = u0x * g1x + u1x * g2x;
        const gradUy = u0x * g1y + u1x * g2y;
        const gradUz = u0x * g1z + u1x * g2z;
        const gradVx = u0y * g1x + u1y * g2x;
        const gradVy = u0y * g1y + u1y * g2y;
        const gradVz = u0y * g1z + u1y * g2z;

        const padU = Math.hypot(gradUx, gradUy, gradUz) * localR + 3 * invW;
        const padV = Math.hypot(gradVx, gradVy, gradVz) * localR + 3 * invH;
        let gMinU = Infinity, gMaxU = -Infinity, gMinV = Infinity, gMaxV = -Infinity;
        for (let ni = 0; ni < nearCount; ni++) {
          const seg = segs[nearSegIdx[ni]];
          let dxP = seg.ax - ax, dyP = seg.ay - ay, dzP = seg.az - az;
          let uP = ua + dxP * gradUx + dyP * gradUy + dzP * gradUz;
          let vP = va + dxP * gradVx + dyP * gradVy + dzP * gradVz;
          if (uP < gMinU) gMinU = uP; if (uP > gMaxU) gMaxU = uP;
          if (vP < gMinV) gMinV = vP; if (vP > gMaxV) gMaxV = vP;
          if (seg.lenSq > 1e-12) {
            dxP = seg.bx - ax; dyP = seg.by - ay; dzP = seg.bz - az;
            uP = ua + dxP * gradUx + dyP * gradUy + dzP * gradUz;
            vP = va + dxP * gradVx + dyP * gradVy + dzP * gradVz;
            if (uP < gMinU) gMinU = uP; if (uP > gMaxU) gMaxU = uP;
            if (vP < gMinV) gMinV = vP; if (vP > gMaxV) gMaxV = vP;
          }
        }
        cMinU = Math.max(minU, gMinU - padU);
        cMaxU = Math.min(maxU, gMaxU + padU);
        cMinV = Math.max(minV, gMinV - padV);
        cMaxV = Math.min(maxV, gMaxV + padV);
        if (cMinU > cMaxU || cMinV > cMaxV) return;
      }
    }

    const triUvSpan = Math.max(1e-4, Math.max((maxU - minU) * w, (maxV - minV) * h));
    const baryPad = -Math.min(0.14, 2.25 / triUvSpan);

    let tx0 = Math.floor(cMinU);
    let tx1 = Math.floor(cMaxU);
    let ty0 = Math.floor(cMinV);
    let ty1 = Math.floor(cMaxV);
    if (tx1 - tx0 > 6 || ty1 - ty0 > 6) {
      const cuT = Math.floor((cMinU + cMaxU) * 0.5);
      const cvT = Math.floor((cMinV + cMaxV) * 0.5);
      tx0 = cuT; tx1 = cuT;
      ty0 = cvT; ty1 = cvT;
    }

    for (let ty = ty0; ty <= ty1; ty++) {
      const vaS = va - ty;
      const y0 = Math.max(0, Math.floor((cMinV - ty) * h) - 1);
      const y1 = Math.min(h - 1, Math.ceil((cMaxV - ty) * h) + 1);
      if (y0 > y1) continue;
      for (let tx = tx0; tx <= tx1; tx++) {
        const uaS = ua - tx;
        const x0 = Math.max(0, Math.floor((cMinU - tx) * w) - 1);
        const x1 = Math.min(w - 1, Math.ceil((cMaxU - tx) * w) + 1);
        if (x0 > x1) continue;

        for (let py = y0; py <= y1; py++) {
          const pv = (py + 0.5) * invH;
          const dv = pv - vaS;
          const rowOff = py * w;
          for (let px = x0; px <= x1; px++) {
            const pxIdx = rowOff + px;
            const pu = (px + 0.5) * invW;
            const du = pu - uaS;
            let w1 = (du * u1y - u1x * dv) * invDet;
            let w2 = (u0x * dv - du * u0y) * invDet;
            let w0 = 1 - w1 - w2;
            const strictlyInside = w0 >= 0 && w1 >= 0 && w2 >= 0;
            if (!strictlyInside) {
              if (w0 < baryPad || w1 < baryPad || w2 < baryPad) continue;
              if (dabStamp[pxIdx] === dabStampId) continue;
              w0 = w0 < 0 ? 0 : w0;
              w1 = w1 < 0 ? 0 : w1;
              w2 = w2 < 0 ? 0 : w2;
              const ws = w0 + w1 + w2 || 1;
              w0 /= ws; w1 /= ws; w2 /= ws;
            }

            const wx = ax * w0 + bx * w1 + cx * w2;
            const wy = ay * w0 + by * w1 + cy * w2;
            const wz = az * w0 + bz * w1 + cz * w2;

            let bestD2 = r2;
            let bestSeg = null;
            let bestDdx = 0, bestDdy = 0, bestDdz = 0;

            for (let ni = 0; ni < nearCount; ni++) {
              const seg = segs[nearSegIdx[ni]];
              const px0 = wx - seg.ax, py0 = wy - seg.ay, pz0 = wz - seg.az;
              let stParam = seg.invLenSq > 0 ? (px0 * seg.abx + py0 * seg.aby + pz0 * seg.abz) * seg.invLenSq : 0;
              if (stParam < 0) stParam = 0; else if (stParam > 1) stParam = 1;
              const ddx = wx - (seg.ax + seg.abx * stParam);
              const ddy = wy - (seg.ay + seg.aby * stParam);
              const ddz = wz - (seg.az + seg.abz * stParam);
              const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
              if (d2 < bestD2) {
                bestD2 = d2;
                bestSeg = seg;
                bestDdx = ddx; bestDdy = ddy; bestDdz = ddz;
              }
            }
            if (!bestSeg) continue;

            let bestF;
            if (isSimpleCapsule) {
              bestF = evalBrushFalloff(Math.sqrt(bestD2) * invLocalR, capHardness);
              if (isSoftPreset) bestF = bestF * bestF * 0.72;
            } else {
              bestF = evalPresetFalloff(
                preset,
                { nx: bestSeg.nx, ny: bestSeg.ny, nz: bestSeg.nz, tx: bestSeg.tx, ty: bestSeg.ty, tz: bestSeg.tz, bx: bestSeg.bxv, by: bestSeg.byv, bz: bestSeg.bzv },
                bestDdx, bestDdy, bestDdz, bestD2, invLocalR, hardness, painter._splatterDrops, st.dabSeed || 1
              );
            }
            if (bestF <= 0) continue;
            if (!strictlyInside && dabStamp[pxIdx] === dabStampId) continue;
            if (strictlyInside) dabStamp[pxIdx] = dabStampId;

            const po = pxIdx * 4;
            if (touchedStamp[pxIdx] !== stampId) {
              touchedStamp[pxIdx] = stampId;
              touched.push(pxIdx);
              alphaMask[pxIdx] = 0;
              startSnap[po] = data[po];
              startSnap[po + 1] = data[po + 1];
              startSnap[po + 2] = data[po + 2];
              startSnap[po + 3] = data[po + 3];
              if (acc) {
                acc[po] = data[po];
                acc[po + 1] = data[po + 1];
                acc[po + 2] = data[po + 2];
                acc[po + 3] = data[po + 3];
              }
            }

            if (isAirbrush) {
              const a = Math.min(1, bestF * airFactor);
              const sa = acc[po + 3] / 255;
              const outA = a + sa * (1 - a);
              if (outA > 1e-5) {
                const wSrc = (sa * (1 - a)) / outA;
                const wDst = a / outA;
                acc[po] = acc[po] * wSrc + tr * wDst;
                acc[po + 1] = acc[po + 1] * wSrc + tg * wDst;
                acc[po + 2] = acc[po + 2] * wSrc + tb * wDst;
              } else {
                acc[po] = tr; acc[po + 1] = tg; acc[po + 2] = tb;
              }
              acc[po + 3] = outA * 255;
              data[po] = (acc[po] + 0.5) | 0;
              data[po + 1] = (acc[po + 1] + 0.5) | 0;
              data[po + 2] = (acc[po + 2] + 0.5) | 0;
              data[po + 3] = Math.min(255, (acc[po + 3] + 0.5) | 0);
            } else if (isEraser) {
              const nextA = Math.min(1, bestF * strength);
              if (nextA > alphaMask[pxIdx]) alphaMask[pxIdx] = nextA;
              if (baseSnap) {
                const a = alphaMask[pxIdx];
                data[po] = (startSnap[po] + (baseSnap[po] - startSnap[po]) * a + 0.5) | 0;
                data[po + 1] = (startSnap[po + 1] + (baseSnap[po + 1] - startSnap[po + 1]) * a + 0.5) | 0;
                data[po + 2] = (startSnap[po + 2] + (baseSnap[po + 2] - startSnap[po + 2]) * a + 0.5) | 0;
                data[po + 3] = (startSnap[po + 3] + (baseSnap[po + 3] - startSnap[po + 3]) * a + 0.5) | 0;
              }
            } else {
              const nextA = Math.min(1, bestF * strength);
              if (nextA > alphaMask[pxIdx]) alphaMask[pxIdx] = nextA;
              const a = alphaMask[pxIdx];
              const sa = startSnap[po + 3] / 255;
              const outA = a + sa * (1 - a);
              if (outA > 1e-5) {
                const wSrc = (sa * (1 - a)) / outA;
                const wDst = a / outA;
                data[po] = (startSnap[po] * wSrc + tr * wDst + 0.5) | 0;
                data[po + 1] = (startSnap[po + 1] * wSrc + tg * wDst + 0.5) | 0;
                data[po + 2] = (startSnap[po + 2] * wSrc + tb * wDst + 0.5) | 0;
              } else {
                data[po] = tr; data[po + 1] = tg; data[po + 2] = tb;
              }
              data[po + 3] = Math.min(255, (outA * 255 + 0.5) | 0);
            }
            if (px < dirtyMinX) dirtyMinX = px;
            if (px > dirtyMaxX) dirtyMaxX = px;
            if (py < dirtyMinY) dirtyMinY = py;
            if (py > dirtyMaxY) dirtyMaxY = py;
          }
        }
      }
    }
  };

  if (grid) {
    const triStampId = painter._nextTriStamp(tris);
    const triStamp = painter._triStamp;
    const g = grid.g;
    const g2 = grid.g2;
    const { cellStarts, cellTris } = grid;
    for (let s = 0; s < segCount; s++) {
      const seg = segs[s];
      let cx0 = Math.floor((seg.minX - grid.minX) * grid.invX);
      let cy0 = Math.floor((seg.minY - grid.minY) * grid.invY);
      let cz0 = Math.floor((seg.minZ - grid.minZ) * grid.invZ);
      let cx1 = Math.floor((seg.maxX - grid.minX) * grid.invX);
      let cy1 = Math.floor((seg.maxY - grid.minY) * grid.invY);
      let cz1 = Math.floor((seg.maxZ - grid.minZ) * grid.invZ);
      if (cx1 < 0 || cx0 >= g || cy1 < 0 || cy0 >= g || cz1 < 0 || cz0 >= g) continue;
      if (cx0 < 0) cx0 = 0; if (cx1 >= g) cx1 = g - 1;
      if (cy0 < 0) cy0 = 0; if (cy1 >= g) cy1 = g - 1;
      if (cz0 < 0) cz0 = 0; if (cz1 >= g) cz1 = g - 1;
      for (let z = cz0; z <= cz1; z++) {
        const zOff = z * g2;
        for (let y = cy0; y <= cy1; y++) {
          const yOff = zOff + y * g;
          for (let x = cx0; x <= cx1; x++) {
            const ci = yOff + x;
            const start = cellStarts[ci];
            const end = cellStarts[ci + 1];
            for (let k = start; k < end; k++) {
              const t = cellTris[k];
              if (triStamp[t] === triStampId) continue;
              triStamp[t] = triStampId;
              processTri(t);
            }
          }
        }
      }
    }
  } else {
    for (let t = 0; t < tris; t++) processTri(t);
  }

  if (dirtyMaxX >= dirtyMinX) {
    const dilated = dilateDirtyGutter(painter, st, gutterSource, w, h, dirtyMinX, dirtyMinY, dirtyMaxX, dirtyMaxY, 6);
    st.texture.markRegionDirty(dilated.minX, dilated.minY, dilated.maxX, dilated.maxY, true);
  }
}

export function applyVertexDabImpl(painter, st, symDabs, symCount, localR, r2, strength, hardness, flowScale = 1) {
  const triData = getPaintTriData(st.mesh, 0, 0, false);
  if (!triData) return;
  const posArr = triData.posArr;
  const norArr = triData.norArr;
  const vCount = (posArr.length / 3) | 0;
  const arr = st.colAttr.array;
  const stride = st.colAttr.itemSize || 4;
  const startSnap = st.startSnap;
  const baseSnap = st.baseSnap;
  const mask = st.mask;
  const tool = st.tool;
  const preset = tool === 'brush' ? (st.brushPreset || 'round') : 'round';
  const invLocalR = 1 / localR;
  const splatterDrops = painter._splatterDrops;
  const dabSeed = st.dabSeed || 1;
  const [tr, tg, tb] = st.rgb;
  const targetR = tr / 255, targetG = tg / 255, targetB = tb / 255;

  if (tool === 'smudge' && !st.smudgeColor) {
    let bestI = 0;
    let bestD2 = Infinity;
    const d0 = symDabs[0];
    for (let i = 0; i < vCount; i++) {
      const o = i * 3;
      const dx = posArr[o] - d0.cx, dy = posArr[o + 1] - d0.cy, dz = posArr[o + 2] - d0.cz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; bestI = i; }
    }
    const bo = bestI * stride;
    st.smudgeColor = [arr[bo], arr[bo + 1], arr[bo + 2]];
  }

  let avgR = 0, avgG = 0, avgB = 0, avgW = 0;
  if (tool === 'blur') {
    for (let i = 0; i < vCount; i++) {
      const o = i * 3;
      const vx = posArr[o], vy = posArr[o + 1], vz = posArr[o + 2];
      let bestF = 0;
      for (let s = 0; s < symCount; s++) {
        const d = symDabs[s];
        const dx = vx - d.cx, dy = vy - d.cy, dz = vz - d.cz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < r2) {
          const f = evalBrushFalloff(Math.sqrt(d2) / localR, hardness);
          if (f > bestF) bestF = f;
        }
      }
      if (bestF > 0) {
        const co = i * stride;
        avgR += arr[co] * bestF;
        avgG += arr[co + 1] * bestF;
        avgB += arr[co + 2] * bestF;
        avgW += bestF;
      }
    }
    if (avgW > 0) { avgR /= avgW; avgG /= avgW; avgB /= avgW; }
  }

  let changed = false;
  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const vx = posArr[o], vy = posArr[o + 1], vz = posArr[o + 2];
    let bestF = 0;
    for (let s = 0; s < symCount; s++) {
      const d = symDabs[s];
      const dx = vx - d.cx, dy = vy - d.cy, dz = vz - d.cz;
      if (Math.abs(dx) > localR || Math.abs(dy) > localR || Math.abs(dz) > localR) continue;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= r2) continue;
      if (painter.frontFacesOnly && norArr) {
        const dot = norArr[o] * d.nx + norArr[o + 1] * d.ny + norArr[o + 2] * d.nz;
        if (dot < -0.15) continue;
      }
      const f = evalPresetFalloff(preset, d, dx, dy, dz, d2, invLocalR, hardness, splatterDrops, dabSeed);
      if (f > bestF) bestF = f;
    }
    if (bestF <= 0) continue;

    painter._recordVertex(st, i);
    const co = i * stride;
    if (tool === 'airbrush') {
      const a = Math.min(1, bestF * strength * 0.35 * flowScale);
      arr[co] += (targetR - arr[co]) * a;
      arr[co + 1] += (targetG - arr[co + 1]) * a;
      arr[co + 2] += (targetB - arr[co + 2]) * a;
    } else if (tool === 'blur' && avgW > 0) {
      const a = Math.min(1, bestF * strength * 0.45);
      arr[co] += (avgR - arr[co]) * a;
      arr[co + 1] += (avgG - arr[co + 1]) * a;
      arr[co + 2] += (avgB - arr[co + 2]) * a;
    } else if (tool === 'smudge' && st.smudgeColor) {
      const a = Math.min(1, bestF * strength * 0.55);
      const or = arr[co], og = arr[co + 1], ob = arr[co + 2];
      arr[co] = or + (st.smudgeColor[0] - or) * a;
      arr[co + 1] = og + (st.smudgeColor[1] - og) * a;
      arr[co + 2] = ob + (st.smudgeColor[2] - ob) * a;
      st.smudgeColor[0] += (or - st.smudgeColor[0]) * 0.08 * bestF;
      st.smudgeColor[1] += (og - st.smudgeColor[1]) * 0.08 * bestF;
      st.smudgeColor[2] += (ob - st.smudgeColor[2]) * 0.08 * bestF;
    } else if (tool === 'eraser') {
      const nextA = Math.min(1, bestF * strength);
      if (nextA > mask[i]) mask[i] = nextA;
      const a = mask[i];
      arr[co] = startSnap[co] + (baseSnap[co] - startSnap[co]) * a;
      arr[co + 1] = startSnap[co + 1] + (baseSnap[co + 1] - startSnap[co + 1]) * a;
      arr[co + 2] = startSnap[co + 2] + (baseSnap[co + 2] - startSnap[co + 2]) * a;
    } else {
      const nextA = Math.min(1, bestF * strength);
      if (nextA > mask[i]) mask[i] = nextA;
      const a = mask[i];
      arr[co] = startSnap[co] + (targetR - startSnap[co]) * a;
      arr[co + 1] = startSnap[co + 1] + (targetG - startSnap[co + 1]) * a;
      arr[co + 2] = startSnap[co + 2] + (targetB - startSnap[co + 2]) * a;
    }
    if (stride === 4) arr[co + 3] = 1;
    changed = true;
  }

  if (changed) st.colAttr.needsUpdate = true;
}

export function applyTextureDabImpl(painter, st, symDabs, symCount, localR, r2, strength, hardness, flowScale = 1) {
  const w = st.width;
  const h = st.height;
  const triData = getPaintTriData(st.mesh, w, h, true);
  if (!triData || !triData.uvArr) return;

  const { tris, idx, posArr, uvArr, triAabb, triFaceNormal, triUvData, triUvValid, grid, pixelTriOwner, gutterSource } = triData;
  const data = st.data;
  const startSnap = st.startSnap;
  const baseSnap = st.baseSnap;
  const alphaMask = st.alphaMask;
  const touchedStamp = st.touchedStamp;
  const stampId = st.stampId;
  const touched = st.touched;
  const acc = st.accumData;
  const tool = st.tool;
  const preset = tool === 'brush' ? (st.brushPreset || 'round') : 'round';
  const splatterDrops = painter._splatterDrops;
  const dabSeed = st.dabSeed || 1;
  const [tr, tg, tb] = st.rgb;
  const frontOnly = painter.frontFacesOnly;
  const invLocalR = 1 / localR;
  const invW = 1 / w;
  const invH = 1 / h;

  if (tool === 'smudge' && !st.smudgeColor) {
    let sampleX = 0, sampleY = 0;
    if (st.hitUv) {
      sampleX = Math.max(0, Math.min(w - 1, Math.floor(wrapUnit(st.hitUv.x) * w)));
      sampleY = Math.max(0, Math.min(h - 1, Math.floor(wrapUnit(st.hitUv.y) * h)));
    } else {
      const d0 = symDabs[0];
      let bestDist2 = Infinity;
      for (let t = 0; t < tris; t++) {
        const b6 = t * 6;
        const cx = Math.max(triAabb[b6], Math.min(d0.cx, triAabb[b6 + 3]));
        const cy = Math.max(triAabb[b6 + 1], Math.min(d0.cy, triAabb[b6 + 4]));
        const cz = Math.max(triAabb[b6 + 2], Math.min(d0.cz, triAabb[b6 + 5]));
        const d2 = (cx - d0.cx) ** 2 + (cy - d0.cy) ** 2 + (cz - d0.cz) ** 2;
        if (d2 < bestDist2) {
          bestDist2 = d2;
          const t3 = t * 3;
          const ia = (idx ? idx[t3] : t3) * 2;
          sampleX = Math.max(0, Math.min(w - 1, Math.floor(wrapUnit(uvArr[ia]) * w)));
          sampleY = Math.max(0, Math.min(h - 1, Math.floor(wrapUnit(uvArr[ia + 1]) * h)));
        }
      }
    }
    const so = (sampleY * w + sampleX) * 4;
    st.smudgeColor = [data[so], data[so + 1], data[so + 2]];
  }

  const dabStampId = painter._nextDabStamp(w * h);
  const dabStamp = painter._dabStamp;
  let dirtyMinX = w, dirtyMinY = h, dirtyMaxX = -1, dirtyMaxY = -1;
  const nearDabs = [0, 0];

  const processTri = (t) => {
    if (!triUvValid[t]) return;
    const b6 = t * 6;
    const minX = triAabb[b6], minY = triAabb[b6 + 1], minZ = triAabb[b6 + 2];
    const maxX = triAabb[b6 + 3], maxY = triAabb[b6 + 4], maxZ = triAabb[b6 + 5];

    const t3 = t * 3;
    const fnx = triFaceNormal[t3], fny = triFaceNormal[t3 + 1], fnz = triFaceNormal[t3 + 2];
    let nearCount = 0;
    for (let s = 0; s < symCount; s++) {
      const d = symDabs[s];
      const cx = d.cx < minX ? minX : d.cx > maxX ? maxX : d.cx;
      const cy = d.cy < minY ? minY : d.cy > maxY ? maxY : d.cy;
      const cz = d.cz < minZ ? minZ : d.cz > maxZ ? maxZ : d.cz;
      const dx = cx - d.cx, dy = cy - d.cy, dz = cz - d.cz;
      if (dx * dx + dy * dy + dz * dz <= r2) {
        if (!frontOnly || (fnx * d.nx + fny * d.ny + fnz * d.nz) >= -0.26) {
          nearDabs[nearCount++] = s;
        }
      }
    }
    if (nearCount === 0) return;

    const ia = idx ? idx[t3] : t3;
    const ib = idx ? idx[t3 + 1] : t3 + 1;
    const ic = idx ? idx[t3 + 2] : t3 + 2;

    const pa = ia * 3, pb = ib * 3, pc = ic * 3;
    const ax = posArr[pa], ay = posArr[pa + 1], az = posArr[pa + 2];
    const bx = posArr[pb], by = posArr[pb + 1], bz = posArr[pb + 2];
    const cx = posArr[pc], cy = posArr[pc + 1], cz = posArr[pc + 2];

    const uo = t * 11;
    const ua = triUvData[uo], va = triUvData[uo + 1];
    const u0x = triUvData[uo + 2], u0y = triUvData[uo + 3];
    const u1x = triUvData[uo + 4], u1y = triUvData[uo + 5];
    const invDet = triUvData[uo + 6];
    const minU = triUvData[uo + 7], maxU = triUvData[uo + 8];
    const minV = triUvData[uo + 9], maxV = triUvData[uo + 10];

    let cMinU = minU, cMaxU = maxU, cMinV = minV, cMaxV = maxV;
    const rawW = Math.max(0, Math.ceil(maxU * w) - Math.floor(minU * w) + 2);
    const rawH = Math.max(0, Math.ceil(maxV * h) - Math.floor(minV * h) + 2);

    if (rawW * rawH > 196) {
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      const E11 = e1x * e1x + e1y * e1y + e1z * e1z;
      const E12 = e1x * e2x + e1y * e2y + e1z * e2z;
      const E22 = e2x * e2x + e2y * e2y + e2z * e2z;
      const detE = E11 * E22 - E12 * E12;
      if (detE > 1e-12) {
        const invDetE = 1 / detE;
        const g1x = (E22 * e1x - E12 * e2x) * invDetE;
        const g1y = (E22 * e1y - E12 * e2y) * invDetE;
        const g1z = (E22 * e1z - E12 * e2z) * invDetE;
        const g2x = (E11 * e2x - E12 * e1x) * invDetE;
        const g2y = (E11 * e2y - E12 * e1y) * invDetE;
        const g2z = (E11 * e2z - E12 * e1z) * invDetE;
        const gradUx = u0x * g1x + u1x * g2x, gradUy = u0x * g1y + u1x * g2y, gradUz = u0x * g1z + u1x * g2z;
        const gradVx = u0y * g1x + u1y * g2x, gradVy = u0y * g1y + u1y * g2y, gradVz = u0y * g1z + u1y * g2z;
        const padU = Math.hypot(gradUx, gradUy, gradUz) * localR + 3 * invW;
        const padV = Math.hypot(gradVx, gradVy, gradVz) * localR + 3 * invH;
        let gMinU = Infinity, gMaxU = -Infinity, gMinV = Infinity, gMaxV = -Infinity;
        for (let ni = 0; ni < nearCount; ni++) {
          const d = symDabs[nearDabs[ni]];
          const dxP = d.cx - ax, dyP = d.cy - ay, dzP = d.cz - az;
          const uP = ua + dxP * gradUx + dyP * gradUy + dzP * gradUz;
          const vP = va + dxP * gradVx + dyP * gradVy + dzP * gradVz;
          if (uP < gMinU) gMinU = uP; if (uP > gMaxU) gMaxU = uP;
          if (vP < gMinV) gMinV = vP; if (vP > gMaxV) gMaxV = vP;
        }
        cMinU = Math.max(minU, gMinU - padU);
        cMaxU = Math.min(maxU, gMaxU + padU);
        cMinV = Math.max(minV, gMinV - padV);
        cMaxV = Math.min(maxV, gMaxV + padV);
        if (cMinU > cMaxU || cMinV > cMaxV) return;
      }
    }

    const triUvSpan = Math.max(1e-4, Math.max((maxU - minU) * w, (maxV - minV) * h));
    const baryPad = -Math.min(0.14, 2.25 / triUvSpan);

    let tx0 = Math.floor(cMinU);
    let tx1 = Math.floor(cMaxU);
    let ty0 = Math.floor(cMinV);
    let ty1 = Math.floor(cMaxV);
    if (tx1 - tx0 > 6 || ty1 - ty0 > 6) {
      const cuT = Math.floor((cMinU + cMaxU) * 0.5);
      const cvT = Math.floor((cMinV + cMaxV) * 0.5);
      tx0 = cuT; tx1 = cuT;
      ty0 = cvT; ty1 = cvT;
    }

    for (let ty = ty0; ty <= ty1; ty++) {
      const vaS = va - ty;
      const y0 = Math.max(0, Math.floor((cMinV - ty) * h) - 1);
      const y1 = Math.min(h - 1, Math.ceil((cMaxV - ty) * h) + 1);
      if (y0 > y1) continue;
      for (let tx = tx0; tx <= tx1; tx++) {
        const uaS = ua - tx;
        const x0 = Math.max(0, Math.floor((cMinU - tx) * w) - 1);
        const x1 = Math.min(w - 1, Math.ceil((cMaxU - tx) * w) + 1);
        if (x0 > x1) continue;

        for (let py = y0; py <= y1; py++) {
          const pv = (py + 0.5) * invH;
          const dv = pv - vaS;
          const rowOff = py * w;
          for (let px = x0; px <= x1; px++) {
            const pxIdx = rowOff + px;
            const pu = (px + 0.5) * invW;
            const du = pu - uaS;
            let w1 = (du * u1y - u1x * dv) * invDet;
            let w2 = (u0x * dv - du * u0y) * invDet;
            let w0 = 1 - w1 - w2;
            const strictlyInside = w0 >= 0 && w1 >= 0 && w2 >= 0;
            if (!strictlyInside) {
              if (w0 < baryPad || w1 < baryPad || w2 < baryPad) continue;
              if (dabStamp[pxIdx] === dabStampId) continue;
              w0 = w0 < 0 ? 0 : w0;
              w1 = w1 < 0 ? 0 : w1;
              w2 = w2 < 0 ? 0 : w2;
              const ws = w0 + w1 + w2 || 1;
              w0 /= ws; w1 /= ws; w2 /= ws;
            }

            const wx = ax * w0 + bx * w1 + cx * w2;
            const wy = ay * w0 + by * w1 + cy * w2;
            const wz = az * w0 + bz * w1 + cz * w2;

            let bestF = 0;
            for (let ni = 0; ni < nearCount; ni++) {
              const d = symDabs[nearDabs[ni]];
              const ddx = wx - d.cx, ddy = wy - d.cy, ddz = wz - d.cz;
              const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
              if (d2 >= r2) continue;
              const f = evalPresetFalloff(preset, d, ddx, ddy, ddz, d2, invLocalR, hardness, splatterDrops, dabSeed);
              if (f > bestF) bestF = f;
            }
            if (bestF <= 0) continue;
            if (!strictlyInside && dabStamp[pxIdx] === dabStampId) continue;
            if (strictlyInside) dabStamp[pxIdx] = dabStampId;

            const po = pxIdx * 4;
            if (touchedStamp[pxIdx] !== stampId) {
              touchedStamp[pxIdx] = stampId;
              touched.push(pxIdx);
              alphaMask[pxIdx] = 0;
              startSnap[po] = data[po];
              startSnap[po + 1] = data[po + 1];
              startSnap[po + 2] = data[po + 2];
              startSnap[po + 3] = data[po + 3];
              if (acc) {
                acc[po] = data[po];
                acc[po + 1] = data[po + 1];
                acc[po + 2] = data[po + 2];
                acc[po + 3] = data[po + 3];
              }
            }

            if (tool === 'airbrush') {
              const a = Math.min(1, bestF * strength * 0.24 * flowScale);
              const sa = acc[po + 3] / 255;
              const outA = a + sa * (1 - a);
              if (outA > 1e-5) {
                const wSrc = (sa * (1 - a)) / outA;
                const wDst = a / outA;
                acc[po] = acc[po] * wSrc + tr * wDst;
                acc[po + 1] = acc[po + 1] * wSrc + tg * wDst;
                acc[po + 2] = acc[po + 2] * wSrc + tb * wDst;
              } else {
                acc[po] = tr; acc[po + 1] = tg; acc[po + 2] = tb;
              }
              acc[po + 3] = outA * 255;
              data[po] = (acc[po] + 0.5) | 0;
              data[po + 1] = (acc[po + 1] + 0.5) | 0;
              data[po + 2] = (acc[po + 2] + 0.5) | 0;
              data[po + 3] = Math.min(255, (acc[po + 3] + 0.5) | 0);
            } else if (tool === 'blur') {
              const a = Math.min(1, bestF * strength * 0.35 * flowScale);
              let sr = 0, sg = 0, sb = 0, sAlpha = 0, sw = 0;
              for (let oy = -1; oy <= 1; oy++) {
                const ny = py + oy;
                if (ny < 0 || ny >= h) continue;
                const wy2 = oy === 0 ? 2 : 1;
                const nRow = ny * w;
                for (let ox = -1; ox <= 1; ox++) {
                  const nx = px + ox;
                  if (nx < 0 || nx >= w) continue;
                  const kw = wy2 * (ox === 0 ? 2 : 1);
                  const nIdx = nRow + nx;
                  if (pixelTriOwner && pixelTriOwner[nIdx] === -1) continue;
                  const no = nIdx * 4;
                  const srcBuf = touchedStamp[nIdx] === stampId ? acc : data;
                  sr += srcBuf[no] * kw;
                  sg += srcBuf[no + 1] * kw;
                  sb += srcBuf[no + 2] * kw;
                  sAlpha += srcBuf[no + 3] * kw;
                  sw += kw;
                }
              }
              if (sw > 0) {
                const nr = acc[po] + (sr / sw - acc[po]) * a;
                const ng = acc[po + 1] + (sg / sw - acc[po + 1]) * a;
                const nb = acc[po + 2] + (sb / sw - acc[po + 2]) * a;
                const na = acc[po + 3] + (sAlpha / sw - acc[po + 3]) * a;
                acc[po] = nr; acc[po + 1] = ng; acc[po + 2] = nb; acc[po + 3] = na;
                data[po] = (nr + 0.5) | 0;
                data[po + 1] = (ng + 0.5) | 0;
                data[po + 2] = (nb + 0.5) | 0;
                data[po + 3] = Math.min(255, (na + 0.5) | 0);
              }
            } else if (tool === 'smudge' && st.smudgeColor) {
              const a = Math.min(1, bestF * strength * 0.42 * flowScale);
              const or = acc[po], og = acc[po + 1], ob = acc[po + 2];
              const nr = or + (st.smudgeColor[0] - or) * a;
              const ng = og + (st.smudgeColor[1] - og) * a;
              const nb = ob + (st.smudgeColor[2] - ob) * a;
              acc[po] = nr; acc[po + 1] = ng; acc[po + 2] = nb; acc[po + 3] = Math.max(acc[po + 3], a * 255);
              data[po] = (nr + 0.5) | 0;
              data[po + 1] = (ng + 0.5) | 0;
              data[po + 2] = (nb + 0.5) | 0;
              data[po + 3] = Math.min(255, (acc[po + 3] + 0.5) | 0);
              const mix = 0.03 * bestF * flowScale;
              st.smudgeColor[0] += (or - st.smudgeColor[0]) * mix;
              st.smudgeColor[1] += (og - st.smudgeColor[1]) * mix;
              st.smudgeColor[2] += (ob - st.smudgeColor[2]) * mix;
            } else if (tool === 'eraser') {
              const nextA = Math.min(1, bestF * strength);
              if (nextA > alphaMask[pxIdx]) alphaMask[pxIdx] = nextA;
              if (baseSnap) {
                const a = alphaMask[pxIdx];
                data[po] = (startSnap[po] + (baseSnap[po] - startSnap[po]) * a + 0.5) | 0;
                data[po + 1] = (startSnap[po + 1] + (baseSnap[po + 1] - startSnap[po + 1]) * a + 0.5) | 0;
                data[po + 2] = (startSnap[po + 2] + (baseSnap[po + 2] - startSnap[po + 2]) * a + 0.5) | 0;
                data[po + 3] = (startSnap[po + 3] + (baseSnap[po + 3] - startSnap[po + 3]) * a + 0.5) | 0;
              }
            } else {
              const nextA = Math.min(1, bestF * strength);
              if (nextA > alphaMask[pxIdx]) alphaMask[pxIdx] = nextA;
              const a = alphaMask[pxIdx];
              const sa = startSnap[po + 3] / 255;
              const outA = a + sa * (1 - a);
              if (outA > 1e-5) {
                const wSrc = (sa * (1 - a)) / outA;
                const wDst = a / outA;
                data[po] = (startSnap[po] * wSrc + tr * wDst + 0.5) | 0;
                data[po + 1] = (startSnap[po + 1] * wSrc + tg * wDst + 0.5) | 0;
                data[po + 2] = (startSnap[po + 2] * wSrc + tb * wDst + 0.5) | 0;
              } else {
                data[po] = tr; data[po + 1] = tg; data[po + 2] = tb;
              }
              data[po + 3] = Math.min(255, (outA * 255 + 0.5) | 0);
            }
            if (px < dirtyMinX) dirtyMinX = px;
            if (px > dirtyMaxX) dirtyMaxX = px;
            if (py < dirtyMinY) dirtyMinY = py;
            if (py > dirtyMaxY) dirtyMaxY = py;
          }
        }
      }
    }
  };

  if (grid) {
    const triStampId = painter._nextTriStamp(tris);
    const triStamp = painter._triStamp;
    const g = grid.g;
    const g2 = grid.g2;
    const { cellStarts, cellTris } = grid;
    for (let s = 0; s < symCount; s++) {
      const d = symDabs[s];
      let cx0 = Math.floor((d.cx - localR - grid.minX) * grid.invX);
      let cy0 = Math.floor((d.cy - localR - grid.minY) * grid.invY);
      let cz0 = Math.floor((d.cz - localR - grid.minZ) * grid.invZ);
      let cx1 = Math.floor((d.cx + localR - grid.minX) * grid.invX);
      let cy1 = Math.floor((d.cy + localR - grid.minY) * grid.invY);
      let cz1 = Math.floor((d.cz + localR - grid.minZ) * grid.invZ);
      if (cx1 < 0 || cx0 >= g || cy1 < 0 || cy0 >= g || cz1 < 0 || cz0 >= g) continue;
      if (cx0 < 0) cx0 = 0; if (cx1 >= g) cx1 = g - 1;
      if (cy0 < 0) cy0 = 0; if (cy1 >= g) cy1 = g - 1;
      if (cz0 < 0) cz0 = 0; if (cz1 >= g) cz1 = g - 1;
      for (let z = cz0; z <= cz1; z++) {
        const zOff = z * g2;
        for (let y = cy0; y <= cy1; y++) {
          const yOff = zOff + y * g;
          for (let x = cx0; x <= cx1; x++) {
            const ci = yOff + x;
            const start = cellStarts[ci];
            const end = cellStarts[ci + 1];
            for (let k = start; k < end; k++) {
              const t = cellTris[k];
              if (triStamp[t] === triStampId) continue;
              triStamp[t] = triStampId;
              processTri(t);
            }
          }
        }
      }
    }
  } else {
    for (let t = 0; t < tris; t++) processTri(t);
  }

  if (dirtyMaxX >= dirtyMinX) {
    const dilated = dilateDirtyGutter(painter, st, gutterSource, w, h, dirtyMinX, dirtyMinY, dirtyMaxX, dirtyMaxY, 6);
    st.texture.markRegionDirty(dilated.minX, dilated.minY, dilated.maxX, dilated.maxY, true);
  }
}
