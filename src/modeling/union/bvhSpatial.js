export function quantKey(x, y, z, invEps) {
  return `${Math.round(x * invEps)},${Math.round(y * invEps)},${Math.round(z * invEps)}`;
}

// ============================================================================
// BVH ligero sobre arreglo de triángulos (para intersección y ray-parity O(log N))
// ============================================================================

export function buildTriBVH(tris, verts) {
  const n = tris.length;
  if (!n) return null;

  const order = new Int32Array(n);
  const bMinX = new Float64Array(n);
  const bMinY = new Float64Array(n);
  const bMinZ = new Float64Array(n);
  const bMaxX = new Float64Array(n);
  const bMaxY = new Float64Array(n);
  const bMaxZ = new Float64Array(n);
  const cX = new Float64Array(n);
  const cY = new Float64Array(n);
  const cZ = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    order[i] = i;
    const t = tris[i];
    const p0 = verts[t.a];
    const p1 = verts[t.b];
    const p2 = verts[t.c];
    bMinX[i] = Math.min(p0.x, p1.x, p2.x);
    bMinY[i] = Math.min(p0.y, p1.y, p2.y);
    bMinZ[i] = Math.min(p0.z, p1.z, p2.z);
    bMaxX[i] = Math.max(p0.x, p1.x, p2.x);
    bMaxY[i] = Math.max(p0.y, p1.y, p2.y);
    bMaxZ[i] = Math.max(p0.z, p1.z, p2.z);
    cX[i] = (p0.x + p1.x + p2.x) / 3;
    cY[i] = (p0.y + p1.y + p2.y) / 3;
    cZ[i] = (p0.z + p1.z + p2.z) / 3;
  }

  const LEAF = 6;
  const build = (start, end) => {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let k = start; k < end; k++) {
      const i = order[k];
      if (bMinX[i] < minX) minX = bMinX[i];
      if (bMinY[i] < minY) minY = bMinY[i];
      if (bMinZ[i] < minZ) minZ = bMinZ[i];
      if (bMaxX[i] > maxX) maxX = bMaxX[i];
      if (bMaxY[i] > maxY) maxY = bMaxY[i];
      if (bMaxZ[i] > maxZ) maxZ = bMaxZ[i];
    }
    const count = end - start;
    if (count <= LEAF) {
      return { minX, minY, minZ, maxX, maxY, maxZ, start, end, left: null, right: null };
    }
    const dx = maxX - minX, dy = maxY - minY, dz = maxZ - minZ;
    const cArr = dx >= dy && dx >= dz ? cX : (dy >= dz ? cY : cZ);
    const slice = order.subarray(start, end);
    slice.sort((a, b) => cArr[a] - cArr[b]);
    const mid = (start + end) >> 1;
    if (mid <= start || mid >= end) {
      return { minX, minY, minZ, maxX, maxY, maxZ, start, end, left: null, right: null };
    }
    return {
      minX, minY, minZ, maxX, maxY, maxZ,
      start: -1, end: -1,
      left: build(start, mid),
      right: build(mid, end),
    };
  };

  return {
    root: build(0, n),
    order,
    bMinX, bMinY, bMinZ, bMaxX, bMaxY, bMaxZ,
  };
}

export function queryBVHBox(bvh, minX, minY, minZ, maxX, maxY, maxZ, onTri) {
  if (!bvh || !bvh.root) return;
  const stack = [bvh.root];
  const { order, bMinX, bMinY, bMinZ, bMaxX, bMaxY, bMaxZ } = bvh;
  while (stack.length) {
    const node = stack.pop();
    if (
      node.maxX < minX || node.minX > maxX ||
      node.maxY < minY || node.minY > maxY ||
      node.maxZ < minZ || node.minZ > maxZ
    ) {
      continue;
    }
    if (node.left === null) {
      for (let k = node.start; k < node.end; k++) {
        const ti = order[k];
        if (
          bMaxX[ti] < minX || bMinX[ti] > maxX ||
          bMaxY[ti] < minY || bMinY[ti] > maxY ||
          bMaxZ[ti] < minZ || bMinZ[ti] > maxZ
        ) {
          continue;
        }
        onTri(ti);
      }
    } else {
      stack.push(node.left, node.right);
    }
  }
}

export function pointTriDistSq(px, py, pz, a, b, c) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const acx = c.x - a.x, acy = c.y - a.y, acz = c.z - a.z;
  const apx = px - a.x, apy = py - a.y, apz = pz - a.z;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return apx * apx + apy * apy + apz * apz;

  const bpx = px - b.x, bpy = py - b.y, bpz = pz - b.z;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return bpx * bpx + bpy * bpy + bpz * bpz;

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const qx = a.x + v * abx - px;
    const qy = a.y + v * aby - py;
    const qz = a.z + v * abz - pz;
    return qx * qx + qy * qy + qz * qz;
  }

  const cpx = px - c.x, cpy = py - c.y, cpz = pz - c.z;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return cpx * cpx + cpy * cpy + cpz * cpz;

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const qx = a.x + w * acx - px;
    const qy = a.y + w * acy - py;
    const qz = a.z + w * acz - pz;
    return qx * qx + qy * qy + qz * qz;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    const qx = b.x + w * (c.x - b.x) - px;
    const qy = b.y + w * (c.y - b.y) - py;
    const qz = b.z + w * (c.z - b.z) - pz;
    return qx * qx + qy * qy + qz * qz;
  }

  const denom = 1 / (va + vb + vc || 1e-18);
  const v = vb * denom;
  const w = vc * denom;
  const qx = a.x + abx * v + acx * w - px;
  const qy = a.y + aby * v + acy * w - py;
  const qz = a.z + abz * v + acz * w - pz;
  return qx * qx + qy * qy + qz * qz;
}

export function minDistTriToBVH(px, py, pz, bvh, tris, verts, cutoffSq) {
  let best = cutoffSq;
  let bestTri = null;
  const boxDistSq = (node) => {
    const dx = px < node.minX ? node.minX - px : (px > node.maxX ? px - node.maxX : 0);
    const dy = py < node.minY ? node.minY - py : (py > node.maxY ? py - node.maxY : 0);
    const dz = pz < node.minZ ? node.minZ - pz : (pz > node.maxZ ? pz - node.maxZ : 0);
    return dx * dx + dy * dy + dz * dz;
  };
  const stack = [bvh.root];
  const { order } = bvh;
  while (stack.length) {
    const node = stack.pop();
    if (boxDistSq(node) >= best) continue;
    if (node.left === null) {
      for (let k = node.start; k < node.end; k++) {
        const t = tris[order[k]];
        const d2 = pointTriDistSq(px, py, pz, verts[t.a], verts[t.b], verts[t.c]);
        if (d2 < best) {
          best = d2;
          bestTri = t;
        }
      }
    } else {
      const dl = boxDistSq(node.left);
      const dr = boxDistSq(node.right);
      if (dl < dr) {
        if (dr < best) stack.push(node.right);
        if (dl < best) stack.push(node.left);
      } else {
        if (dl < best) stack.push(node.left);
        if (dr < best) stack.push(node.right);
      }
    }
  }
  return { distSq: best, tri: bestTri };
}

export function rayAABBHit(ox, oy, oz, invDx, invDy, invDz, node) {
  const tx1 = (node.minX - ox) * invDx;
  const tx2 = (node.maxX - ox) * invDx;
  let tmin = tx1 < tx2 ? tx1 : tx2;
  let tmax = tx1 > tx2 ? tx1 : tx2;

  const ty1 = (node.minY - oy) * invDy;
  const ty2 = (node.maxY - oy) * invDy;
  tmin = Math.max(tmin, ty1 < ty2 ? ty1 : ty2);
  tmax = Math.min(tmax, ty1 > ty2 ? ty1 : ty2);

  const tz1 = (node.minZ - oz) * invDz;
  const tz2 = (node.maxZ - oz) * invDz;
  tmin = Math.max(tmin, tz1 < tz2 ? tz1 : tz2);
  tmax = Math.min(tmax, tz1 > tz2 ? tz1 : tz2);

  return tmax >= Math.max(0, tmin);
}

export function rayCountBVH(ox, oy, oz, dx, dy, dz, bvh, tris, verts) {
  const invDx = 1 / (Math.abs(dx) > 1e-12 ? dx : 1e-12);
  const invDy = 1 / (Math.abs(dy) > 1e-12 ? dy : 1e-12);
  const invDz = 1 / (Math.abs(dz) > 1e-12 ? dz : 1e-12);
  let hits = 0;
  const stack = [bvh.root];
  const { order } = bvh;

  while (stack.length) {
    const node = stack.pop();
    if (!rayAABBHit(ox, oy, oz, invDx, invDy, invDz, node)) continue;
    if (node.left === null) {
      for (let k = node.start; k < node.end; k++) {
        const t = tris[order[k]];
        const a = verts[t.a], b = verts[t.b], c = verts[t.c];
        const e1x = b.x - a.x, e1y = b.y - a.y, e1z = b.z - a.z;
        const e2x = c.x - a.x, e2y = c.y - a.y, e2z = c.z - a.z;
        const px = dy * e2z - dz * e2y;
        const py = dz * e2x - dx * e2z;
        const pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-11) continue;
        const invDet = 1 / det;
        const tx = ox - a.x, ty = oy - a.y, tz = oz - a.z;
        const u = (tx * px + ty * py + tz * pz) * invDet;
        if (u < -1e-7 || u > 1 + 1e-7) continue;
        const qx = ty * e1z - tz * e1y;
        const qy = tz * e1x - tx * e1z;
        const qz = tx * e1y - ty * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * invDet;
        if (v < -1e-7 || u + v > 1 + 1e-7) continue;
        const dist = (e2x * qx + e2y * qy + e2z * qz) * invDet;
        if (dist > 1e-6) hits++;
      }
    } else {
      stack.push(node.left, node.right);
    }
  }
  return hits;
}

export const _PARITY_DIRS = [
  [0.9412, 0.2147, 0.2608],
  [0.1973, 0.9481, 0.2491],
  [0.2419, 0.1843, 0.9527],
];

export function classifyPointVsClosedShell(px, py, pz, shellInfo, surfTolSq, outSurfaceTri = null) {
  const { bvh, tris, verts, minX, minY, minZ, maxX, maxY, maxZ } = shellInfo;
  if (!bvh || !bvh.root) return 'outside';
  const pad = Math.sqrt(surfTolSq);
  if (
    px < minX - pad || px > maxX + pad ||
    py < minY - pad || py > maxY + pad ||
    pz < minZ - pad || pz > maxZ + pad
  ) {
    return 'outside';
  }
  const hitSurf = minDistTriToBVH(px, py, pz, bvh, tris, verts, surfTolSq);
  if (hitSurf.tri && hitSurf.distSq < surfTolSq) {
    if (outSurfaceTri) outSurfaceTri.tri = hitSurf.tri;
    return 'surface';
  }

  let odd = 0;
  for (let i = 0; i < 3; i++) {
    const dir = _PARITY_DIRS[i];
    if ((rayCountBVH(px, py, pz, dir[0], dir[1], dir[2], bvh, tris, verts) & 1) === 1) {
      odd++;
    }
  }
  return odd >= 2 ? 'inside' : 'outside';
}

// ============================================================================
// Geometría Planar 2D / Polígonos Convexos e Intersección Polígono-Polígono
// ============================================================================

