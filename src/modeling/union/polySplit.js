function cross2(ax, ay, bx, by, cx, cy) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

export function computePolygonBasis3D(pts) {
  const n = pts.length;
  if (n < 3) return null;
  let nx = 0, ny = 0, nz = 0;
  let ox = 0, oy = 0, oz = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    nx += (p.y - q.y) * (p.z + q.z);
    ny += (p.z - q.z) * (p.x + q.x);
    nz += (p.x - q.x) * (p.y + q.y);
    ox += p.x; oy += p.y; oz += p.z;
  }
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen < 1e-11) return null;
  const invN = 1 / nLen;
  const normal = { x: nx * invN, y: ny * invN, z: nz * invN };
  const origin = { x: ox / n, y: oy / n, z: oz / n };

  // Eje U ortogonal a normal usando la dirección más larga desde el origen
  let bestUx = 0, bestUy = 0, bestUz = 0, bestSq = -1;
  for (let i = 0; i < n; i++) {
    const rx = pts[i].x - origin.x;
    const ry = pts[i].y - origin.y;
    const rz = pts[i].z - origin.z;
    const dot = rx * normal.x + ry * normal.y + rz * normal.z;
    const px = rx - dot * normal.x;
    const py = ry - dot * normal.y;
    const pz = rz - dot * normal.z;
    const sq = px * px + py * py + pz * pz;
    if (sq > bestSq) {
      bestSq = sq;
      bestUx = px; bestUy = py; bestUz = pz;
    }
  }
  const uLen = Math.sqrt(bestSq);
  if (uLen < 1e-11) return null;
  const uAxis = { x: bestUx / uLen, y: bestUy / uLen, z: bestUz / uLen };
  let vAxis = {
    x: normal.y * uAxis.z - normal.z * uAxis.y,
    y: normal.z * uAxis.x - normal.x * uAxis.z,
    z: normal.x * uAxis.y - normal.y * uAxis.x,
  };

  const pts2D = new Array(n);
  let maxPlaneDist = 0;
  for (let i = 0; i < n; i++) {
    const rx = pts[i].x - origin.x;
    const ry = pts[i].y - origin.y;
    const rz = pts[i].z - origin.z;
    const dPlane = Math.abs(rx * normal.x + ry * normal.y + rz * normal.z);
    if (dPlane > maxPlaneDist) maxPlaneDist = dPlane;
    pts2D[i] = {
      x: rx * uAxis.x + ry * uAxis.y + rz * uAxis.z,
      y: rx * vAxis.x + ry * vAxis.y + rz * vAxis.z,
    };
  }

  let signedArea = 0;
  for (let i = 0; i < n; i++) {
    const p = pts2D[i], q = pts2D[(i + 1) % n];
    signedArea += p.x * q.y - q.x * p.y;
  }
  if (signedArea < 0) {
    vAxis = { x: -vAxis.x, y: -vAxis.y, z: -vAxis.z };
    for (let i = 0; i < n; i++) pts2D[i].y = -pts2D[i].y;
    signedArea = -signedArea;
  }

  return { normal, origin, uAxis, vAxis, pts2D, maxPlaneDist, area2: signedArea };
}

export function isConvexCCW2D(pts2D) {
  const n = pts2D.length;
  if (n < 3) return false;
  if (n === 3) return true;
  let maxSpan = 0;
  for (let i = 0; i < n; i++) {
    const a = pts2D[i], b = pts2D[(i + 1) % n];
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l > maxSpan) maxSpan = l;
  }
  const tol = -Math.max(1e-10, maxSpan * maxSpan * 1e-6);
  for (let i = 0; i < n; i++) {
    const a = pts2D[i];
    const b = pts2D[(i + 1) % n];
    const c = pts2D[(i + 2) % n];
    if (cross2(a.x, a.y, b.x, b.y, c.x, c.y) < tol) return false;
  }
  return true;
}

function clipConvexPolyEdgesAgainstPlane(pts, dists) {
  const n = pts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[i], p1 = pts[(i + 1) % n];
    const d0 = dists[i], d1 = dists[(i + 1) % n];
    if (Math.abs(d0) <= 1e-8) {
      out.push({ x: p0.x, y: p0.y, z: p0.z });
    }
    if ((d0 > 1e-8 && d1 < -1e-8) || (d0 < -1e-8 && d1 > 1e-8)) {
      const t = d0 / (d0 - d1);
      out.push({
        x: p0.x + (p1.x - p0.x) * t,
        y: p0.y + (p1.y - p0.y) * t,
        z: p0.z + (p1.z - p0.z) * t,
      });
    }
  }
  if (out.length < 2) return null;
  let bestD = -1, pA = out[0], pB = out[1];
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const dx = out[j].x - out[i].x, dy = out[j].y - out[i].y, dz = out[j].z - out[i].z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d > bestD) { bestD = d; pA = out[i]; pB = out[j]; }
    }
  }
  return bestD > 1e-14 ? [pA, pB] : null;
}

function clipSegmentToConvexPoly2D(ax, ay, bx, by, polyPts2D) {
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dy = by - ay;
  const n = polyPts2D.length;
  for (let i = 0; i < n; i++) {
    const e0 = polyPts2D[i];
    const e1 = polyPts2D[(i + 1) % n];
    const ex = e1.x - e0.x;
    const ey = e1.y - e0.y;
    const edgeLen = Math.hypot(ex, ey);
    const enx = -ey;
    const eny = ex;
    const num = (ax - e0.x) * enx + (ay - e0.y) * eny;
    const den = dx * enx + dy * eny;
    const eps = Math.max(1e-9, edgeLen * 1e-7);
    if (Math.abs(den) < 1e-12) {
      if (num < -eps) return null;
    } else {
      const t = -num / den;
      if (den > 0) {
        if (t > t0) t0 = t;
      } else {
        if (t < t1) t1 = t;
      }
      if (t0 > t1 + 1e-7) return null;
    }
  }
  if (t1 - t0 <= 1e-6) return null;
  t0 = Math.max(0, Math.min(1, t0));
  t1 = Math.max(0, Math.min(1, t1));
  if (t1 - t0 <= 1e-6) return null;
  return [t0, t1];
}

export function polyPolySegments(fA, fB, verts, planeTol) {
  const nA = fA.normal, nB = fB.normal;
  const oA = fA.origin, oB = fB.origin;
  const dotN = nA.x * nB.x + nA.y * nB.y + nA.z * nB.z;

  const da = new Float64Array(fA.indices.length);
  let minDa = Infinity, maxDa = -Infinity, maxAbsDa = 0;
  for (let i = 0; i < fA.indices.length; i++) {
    const p = verts[fA.indices[i]];
    const d = (p.x - oB.x) * nB.x + (p.y - oB.y) * nB.y + (p.z - oB.z) * nB.z;
    da[i] = d;
    if (d < minDa) minDa = d;
    if (d > maxDa) maxDa = d;
    const ad = Math.abs(d);
    if (ad > maxAbsDa) maxAbsDa = ad;
  }

  const db = new Float64Array(fB.indices.length);
  let minDb = Infinity, maxDb = -Infinity, maxAbsDb = 0;
  for (let i = 0; i < fB.indices.length; i++) {
    const p = verts[fB.indices[i]];
    const d = (p.x - oA.x) * nA.x + (p.y - oA.y) * nA.y + (p.z - oA.z) * nA.z;
    db[i] = d;
    if (d < minDb) minDb = d;
    if (d > maxDb) maxDb = d;
    const ad = Math.abs(d);
    if (ad > maxAbsDb) maxAbsDb = ad;
  }

  if (Math.abs(dotN) > 0.992 && maxAbsDa <= planeTol && maxAbsDb <= planeTol) {
    return { coplanar: true };
  }

  const crossX = nA.y * nB.z - nA.z * nB.y;
  const crossY = nA.z * nB.x - nA.x * nB.z;
  const crossZ = nA.x * nB.y - nA.y * nB.x;
  const crossLenSq = crossX * crossX + crossY * crossY + crossZ * crossZ;
  if (crossLenSq < 1e-10) return null;

  const eps = 1e-6;
  if (maxDa < -eps || minDa > eps) return null;
  if (maxDb < -eps || minDb > eps) return null;

  const strictA = minDa < -eps && maxDa > eps;
  const strictB = minDb < -eps && maxDb > eps;
  if (!strictA && !strictB) return null;

  const ptsA = fA.indices.map((vi) => verts[vi]);
  const ptsB = fB.indices.map((vi) => verts[vi]);
  const segA = clipConvexPolyEdgesAgainstPlane(ptsA, da);
  if (!segA) return null;
  const segB = clipConvexPolyEdgesAgainstPlane(ptsB, db);
  if (!segB) return null;

  const invL = 1 / Math.sqrt(crossLenSq);
  const dx = crossX * invL, dy = crossY * invL, dz = crossZ * invL;
  const proj = (p) => p.x * dx + p.y * dy + p.z * dz;

  let aT0 = proj(segA[0]), aT1 = proj(segA[1]);
  let aP0 = segA[0], aP1 = segA[1];
  if (aT0 > aT1) { [aT0, aT1] = [aT1, aT0]; [aP0, aP1] = [aP1, aP0]; }

  let bT0 = proj(segB[0]), bT1 = proj(segB[1]);
  let bP0 = segB[0], bP1 = segB[1];
  if (bT0 > bT1) { [bT0, bT1] = [bT1, bT0]; [bP0, bP1] = [bP1, bP0]; }

  const lo = Math.max(aT0, bT0);
  const hi = Math.min(aT1, bT1);
  if (hi - lo <= 1e-6) return null;

  const lerp = (p, q, t) => ({
    x: p.x + (q.x - p.x) * t,
    y: p.y + (q.y - p.y) * t,
    z: p.z + (q.z - p.z) * t,
  });

  const P = lo === aT0 ? aP0 : (aT1 > aT0 ? lerp(aP0, aP1, (lo - aT0) / (aT1 - aT0)) : bP0);
  const Q = hi === aT1 ? aP1 : (aT1 > aT0 ? lerp(aP0, aP1, (hi - aT0) / (aT1 - aT0)) : bP1);
  if (Math.hypot(Q.x - P.x, Q.y - P.y, Q.z - P.z) <= 1e-6) return null;

  return { coplanar: false, segment: [P, Q] };
}

export function triTriSegments(a0, a1, a2, nA, b0, b1, b2, nB, planeTol) {
  const dotN = nA.x * nB.x + nA.y * nB.y + nA.z * nB.z;
  const da0 = (a0.x - b0.x) * nB.x + (a0.y - b0.y) * nB.y + (a0.z - b0.z) * nB.z;
  const da1 = (a1.x - b0.x) * nB.x + (a1.y - b0.y) * nB.y + (a1.z - b0.z) * nB.z;
  const da2 = (a2.x - b0.x) * nB.x + (a2.y - b0.y) * nB.y + (a2.z - b0.z) * nB.z;

  const db0 = (b0.x - a0.x) * nA.x + (b0.y - a0.y) * nA.y + (b0.z - a0.z) * nA.z;
  const db1 = (b1.x - a0.x) * nA.x + (b1.y - a0.y) * nA.y + (b1.z - a0.z) * nA.z;
  const db2 = (b2.x - a0.x) * nA.x + (b2.y - a0.y) * nA.y + (b2.z - a0.z) * nA.z;

  if (
    Math.abs(dotN) > 0.992 &&
    Math.max(Math.abs(db0), Math.abs(db1), Math.abs(db2)) <= planeTol &&
    Math.max(Math.abs(da0), Math.abs(da1), Math.abs(da2)) <= planeTol
  ) {
    return { coplanar: true };
  }

  const crossX = nA.y * nB.z - nA.z * nB.y;
  const crossY = nA.z * nB.x - nA.x * nB.z;
  const crossZ = nA.x * nB.y - nA.y * nB.x;
  const crossLenSq = crossX * crossX + crossY * crossY + crossZ * crossZ;
  if (crossLenSq < 1e-10) return null;

  const eps = 1e-6;
  const minDa = Math.min(da0, da1, da2);
  const maxDa = Math.max(da0, da1, da2);
  const minDb = Math.min(db0, db1, db2);
  const maxDb = Math.max(db0, db1, db2);

  if (maxDa < -eps || minDa > eps) return null;
  if (maxDb < -eps || minDb > eps) return null;

  const strictA = minDa < -eps && maxDa > eps;
  const strictB = minDb < -eps && maxDb > eps;
  if (!strictA && !strictB) return null;

  const segA = clipConvexPolyEdgesAgainstPlane([a0, a1, a2], [da0, da1, da2]);
  if (!segA) return null;
  const segB = clipConvexPolyEdgesAgainstPlane([b0, b1, b2], [db0, db1, db2]);
  if (!segB) return null;

  const invL = 1 / Math.sqrt(crossLenSq);
  const dx = crossX * invL, dy = crossY * invL, dz = crossZ * invL;
  const proj = (p) => p.x * dx + p.y * dy + p.z * dz;

  let aT0 = proj(segA[0]), aT1 = proj(segA[1]);
  let aP0 = segA[0], aP1 = segA[1];
  if (aT0 > aT1) { [aT0, aT1] = [aT1, aT0]; [aP0, aP1] = [aP1, aP0]; }

  let bT0 = proj(segB[0]), bT1 = proj(segB[1]);
  let bP0 = segB[0], bP1 = segB[1];
  if (bT0 > bT1) { [bT0, bT1] = [bT1, bT0]; [bP0, bP1] = [bP1, bP0]; }

  const lo = Math.max(aT0, bT0);
  const hi = Math.min(aT1, bT1);
  if (hi - lo <= 1e-6) return null;

  const lerp = (p, q, t) => ({
    x: p.x + (q.x - p.x) * t,
    y: p.y + (q.y - p.y) * t,
    z: p.z + (q.z - p.z) * t,
  });

  const P = lo === aT0 ? aP0 : (aT1 > aT0 ? lerp(aP0, aP1, (lo - aT0) / (aT1 - aT0)) : bP0);
  const Q = hi === aT1 ? aP1 : (aT1 > aT0 ? lerp(aP0, aP1, (hi - aT0) / (aT1 - aT0)) : bP1);
  if (Math.hypot(Q.x - P.x, Q.y - P.y, Q.z - P.z) <= 1e-6) return null;

  return { coplanar: false, segment: [P, Q] };
}

export function collectCoplanarFaceOverlapSegs(fA, fB, verts) {
  // Recorta únicamente las aristas reales del polígono B contra A y viceversa (sin diagonales internas)
  const { origin, uAxis, vAxis, pts2D: a2D } = fA;
  const toA2D = (p) => {
    const rx = p.x - origin.x, ry = p.y - origin.y, rz = p.z - origin.z;
    return { x: rx * uAxis.x + ry * uAxis.y + rz * uAxis.z, y: rx * vAxis.x + ry * vAxis.y + rz * vAxis.z };
  };

  const bPts = fB.indices.map((vi) => verts[vi]);
  const b2D = bPts.map(toA2D);
  let bArea = 0;
  for (let i = 0; i < b2D.length; i++) {
    const p = b2D[i], q = b2D[(i + 1) % b2D.length];
    bArea += p.x * q.y - q.x * p.y;
  }
  const b2DCCW = bArea >= 0 ? b2D : b2D.slice().reverse();

  const segsForA = [];
  for (let i = 0; i < bPts.length; i++) {
    const p0 = bPts[i], p1 = bPts[(i + 1) % bPts.length];
    const q0 = b2D[i], q1 = b2D[(i + 1) % bPts.length];
    const span = clipSegmentToConvexPoly2D(q0.x, q0.y, q1.x, q1.y, a2D);
    if (span) {
      const [t0, t1] = span;
      segsForA.push([
        { x: p0.x + (p1.x - p0.x) * t0, y: p0.y + (p1.y - p0.y) * t0, z: p0.z + (p1.z - p0.z) * t0 },
        { x: p0.x + (p1.x - p0.x) * t1, y: p0.y + (p1.y - p0.y) * t1, z: p0.z + (p1.z - p0.z) * t1 },
      ]);
    }
  }

  const segsForB = [];
  const aPts = fA.indices.map((vi) => verts[vi]);
  for (let i = 0; i < aPts.length; i++) {
    const p0 = aPts[i], p1 = aPts[(i + 1) % aPts.length];
    const q0 = a2D[i], q1 = a2D[(i + 1) % aPts.length];
    const span = clipSegmentToConvexPoly2D(q0.x, q0.y, q1.x, q1.y, b2DCCW);
    if (span) {
      const [t0, t1] = span;
      segsForB.push([
        { x: p0.x + (p1.x - p0.x) * t0, y: p0.y + (p1.y - p0.y) * t0, z: p0.z + (p1.z - p0.z) * t0 },
        { x: p0.x + (p1.x - p0.x) * t1, y: p0.y + (p1.y - p0.y) * t1, z: p0.z + (p1.z - p0.z) * t1 },
      ]);
    }
  }

  return { segsForA, segsForB };
}

export function collectCoplanarTriBoundarySegs(tA, tB, verts, clipBEdgesOnly = true) {
  const a0 = verts[tA.a], a1 = verts[tA.b], a2 = verts[tA.c];
  const nA = tA.normal;
  const e1x = a1.x - a0.x, e1y = a1.y - a0.y, e1z = a1.z - a0.z;
  const uLen = Math.hypot(e1x, e1y, e1z);
  if (uLen < 1e-10) return null;
  const ux = e1x / uLen, uy = e1y / uLen, uz = e1z / uLen;
  const vx = nA.y * uz - nA.z * uy;
  const vy = nA.z * ux - nA.x * uz;
  const vz = nA.x * uy - nA.y * ux;

  const to2D = (p) => {
    const rx = p.x - a0.x, ry = p.y - a0.y, rz = p.z - a0.z;
    return { x: rx * ux + ry * uy + rz * uz, y: rx * vx + ry * vy + rz * vz };
  };

  const aPts = [a0, a1, a2];
  const a2D = [{ x: 0, y: 0 }, to2D(a1), to2D(a2)];

  const bPts = [verts[tB.a], verts[tB.b], verts[tB.c]];
  const b2D = bPts.map(to2D);
  const bArea = cross2(b2D[0].x, b2D[0].y, b2D[1].x, b2D[1].y, b2D[2].x, b2D[2].y);
  const b2DCCW = bArea >= 0 ? b2D : [b2D[0], b2D[2], b2D[1]];

  const segsForA = [];
  for (let i = 0; i < 3; i++) {
    if (clipBEdgesOnly && tB.edgeIsBoundary && !tB.edgeIsBoundary[i]) continue;
    const p0 = bPts[i], p1 = bPts[(i + 1) % 3];
    const q0 = b2D[i], q1 = b2D[(i + 1) % 3];
    const span = clipSegmentToConvexPoly2D(q0.x, q0.y, q1.x, q1.y, a2D);
    if (span) {
      const [t0, t1] = span;
      segsForA.push([
        { x: p0.x + (p1.x - p0.x) * t0, y: p0.y + (p1.y - p0.y) * t0, z: p0.z + (p1.z - p0.z) * t0 },
        { x: p0.x + (p1.x - p0.x) * t1, y: p0.y + (p1.y - p0.y) * t1, z: p0.z + (p1.z - p0.z) * t1 },
      ]);
    }
  }

  const segsForB = [];
  for (let i = 0; i < 3; i++) {
    if (clipBEdgesOnly && tA.edgeIsBoundary && !tA.edgeIsBoundary[i]) continue;
    const p0 = aPts[i], p1 = aPts[(i + 1) % 3];
    const q0 = a2D[i], q1 = a2D[(i + 1) % 3];
    const span = clipSegmentToConvexPoly2D(q0.x, q0.y, q1.x, q1.y, b2DCCW);
    if (span) {
      const [t0, t1] = span;
      segsForB.push([
        { x: p0.x + (p1.x - p0.x) * t0, y: p0.y + (p1.y - p0.y) * t0, z: p0.z + (p1.z - p0.z) * t0 },
        { x: p0.x + (p1.x - p0.x) * t1, y: p0.y + (p1.y - p0.y) * t1, z: p0.z + (p1.z - p0.z) * t1 },
      ]);
    }
  }

  return { segsForA, segsForB };
}

// ============================================================================
// Subdivisión Planar 2D de un Polígono Convexo con Segmentos de Corte (PSLG)
// ============================================================================

export function earClipSimplePoly(poly, pts2D) {
  if (poly.length < 3) return [];
  if (poly.length === 3) return [[poly[0], poly[1], poly[2]]];
  let signedArea = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = pts2D[poly[i]], q = pts2D[poly[(i + 1) % poly.length]];
    signedArea += p.x * q.y - q.x * p.y;
  }
  const ring = signedArea >= 0 ? poly.slice() : poly.slice().reverse();
  const out = [];
  let guard = ring.length * ring.length + 16;

  while (ring.length > 3 && guard-- > 0) {
    let clipped = false;
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const prev = ring[(i - 1 + n) % n];
      const curr = ring[i];
      const next = ring[(i + 1) % n];
      const a = pts2D[prev], b = pts2D[curr], c = pts2D[next];
      const area = cross2(a.x, a.y, b.x, b.y, c.x, c.y);
      if (area <= 1e-12) continue;

      let containsOther = false;
      for (let j = 0; j < n; j++) {
        const idx = ring[j];
        if (idx === prev || idx === curr || idx === next) continue;
        const p = pts2D[idx];
        if (
          cross2(a.x, a.y, b.x, b.y, p.x, p.y) > -1e-11 &&
          cross2(b.x, b.y, c.x, c.y, p.x, p.y) > -1e-11 &&
          cross2(c.x, c.y, a.x, a.y, p.x, p.y) > -1e-11
        ) {
          containsOther = true;
          break;
        }
      }
      if (!containsOther) {
        out.push([prev, curr, next]);
        ring.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) {
      for (let i = 1; i + 1 < ring.length; i++) {
        out.push([ring[0], ring[i], ring[i + 1]]);
      }
      break;
    }
  }
  if (ring.length === 3) out.push([ring[0], ring[1], ring[2]]);
  return out;
}

export function splitConvexPolygonWithSegments(
  polyPts3D,
  polyUvs,
  polyPts2D,
  origin,
  uAxis,
  vAxis,
  segments,
  snapTol,
  origVertIndices
) {
  const m = polyPts3D.length;
  if (m < 3 || !segments.length) return null;

  const to2D = (p) => {
    const rx = p.x - origin.x, ry = p.y - origin.y, rz = p.z - origin.z;
    return {
      x: rx * uAxis.x + ry * uAxis.y + rz * uAxis.z,
      y: rx * vAxis.x + ry * vAxis.y + rz * vAxis.z,
    };
  };

  let scale = 0;
  for (let i = 0; i < m; i++) {
    const a = polyPts2D[i], b = polyPts2D[(i + 1) % m];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d > scale) scale = d;
  }
  if (scale < 1e-8) return null;

  const snap = Math.max(1e-6, Math.min(snapTol, scale * 1e-3));
  const snapSq = snap * snap;

  // Recortar todos los segmentos al contorno convexo [0..m-1]
  const rawSegs = [];
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const q0 = to2D(s[0]);
    const q1 = to2D(s[1]);
    const span = clipSegmentToConvexPoly2D(q0.x, q0.y, q1.x, q1.y, polyPts2D);
    if (!span) continue;
    const [t0, t1] = span;
    const ax = q0.x + (q1.x - q0.x) * t0, ay = q0.y + (q1.y - q0.y) * t0;
    const bx = q0.x + (q1.x - q0.x) * t1, by = q0.y + (q1.y - q0.y) * t1;
    if ((bx - ax) ** 2 + (by - ay) ** 2 <= snapSq * 0.25) continue;
    rawSegs.push([{ x: ax, y: ay }, { x: bx, y: by }]);
  }
  if (!rawSegs.length) return null;

  const pts2D = polyPts2D.map((p) => ({ x: p.x, y: p.y }));
  const polyEdges = [];
  for (let i = 0; i < m; i++) polyEdges.push([i, (i + 1) % m]);

  const addPoint = (x, y) => {
    for (let i = 0; i < pts2D.length; i++) {
      const dx = x - pts2D[i].x, dy = y - pts2D[i].y;
      if (dx * dx + dy * dy <= snapSq) return i;
    }

    let sx = x, sy = y;
    for (let e = 0; e < m; e++) {
      const va = pts2D[polyEdges[e][0]], vb = pts2D[polyEdges[e][1]];
      const ex = vb.x - va.x, ey = vb.y - va.y;
      const lSq = ex * ex + ey * ey;
      if (lSq < 1e-14) continue;
      const t = ((sx - va.x) * ex + (sy - va.y) * ey) / lSq;
      if (t >= 0 && t <= 1) {
        const px = va.x + ex * t, py = va.y + ey * t;
        if ((sx - px) ** 2 + (sy - py) ** 2 <= snapSq) {
          sx = px; sy = py;
          break;
        }
      }
    }

    // Clamp suave hacia adentro del polígono convexo [0..m-1] si el punto se salió levemente
    for (let pass = 0; pass < 2; pass++) {
      for (let e = 0; e < m; e++) {
        const va = polyPts2D[e], vb = polyPts2D[(e + 1) % m];
        const ex = vb.x - va.x, ey = vb.y - va.y;
        const lSq = ex * ex + ey * ey;
        if (lSq < 1e-14) continue;
        const c = ex * (sy - va.y) - ey * (sx - va.x);
        if (c < -1e-6 * lSq) {
          const t = Math.max(0, Math.min(1, ((sx - va.x) * ex + (sy - va.y) * ey) / lSq));
          sx = va.x + ex * t;
          sy = va.y + ey * t;
        }
      }
    }

    for (let i = 0; i < pts2D.length; i++) {
      const dx = sx - pts2D[i].x, dy = sy - pts2D[i].y;
      if (dx * dx + dy * dy <= snapSq) return i;
    }
    pts2D.push({ x: sx, y: sy });
    return pts2D.length - 1;
  };

  let segPairs = [];
  for (let i = 0; i < rawSegs.length; i++) {
    const ia = addPoint(rawSegs[i][0].x, rawSegs[i][0].y);
    const ib = addPoint(rawSegs[i][1].x, rawSegs[i][1].y);
    if (ia !== ib) segPairs.push([ia, ib]);
  }
  if (!segPairs.length && pts2D.length === m) return null;

  // Dividir segmentos en cruces mutuos y puntos intermedios colineales
  let changedSegs = true;
  let iterGuard = 0;
  while (changedSegs && iterGuard++ < 8) {
    changedSegs = false;
    for (let i = 0; i < segPairs.length; i++) {
      for (let j = i + 1; j < segPairs.length; j++) {
        const [a0, a1] = segPairs[i];
        const [b0, b1] = segPairs[j];
        if (a0 === b0 || a0 === b1 || a1 === b0 || a1 === b1) continue;
        const pa = pts2D[a0], pb = pts2D[a1], pc = pts2D[b0], pd = pts2D[b1];
        const rdx = pb.x - pa.x, rdy = pb.y - pa.y;
        const sdx = pd.x - pc.x, sdy = pd.y - pc.y;
        const den = rdx * sdy - rdy * sdx;
        if (Math.abs(den) < 1e-12) continue;
        const qpx = pc.x - pa.x, qpy = pc.y - pa.y;
        const t = (qpx * sdy - qpy * sdx) / den;
        const u = (qpx * rdy - qpy * rdx) / den;
        if (t > 1e-4 && t < 1 - 1e-4 && u > 1e-4 && u < 1 - 1e-4) {
          addPoint(pa.x + rdx * t, pa.y + rdy * t);
          changedSegs = true;
        }
      }
    }

    const nextPairs = [];
    const seenEdge = new Set();
    for (let i = 0; i < segPairs.length; i++) {
      const [sa, sb] = segPairs[i];
      if (sa === sb) continue;
      const pa = pts2D[sa], pb = pts2D[sb];
      const ex = pb.x - pa.x, ey = pb.y - pa.y;
      const lSq = ex * ex + ey * ey;
      if (lSq < snapSq * 0.25) continue;

      const cuts = [{ vi: sa, t: 0 }, { vi: sb, t: 1 }];
      for (let vi = 0; vi < pts2D.length; vi++) {
        if (vi === sa || vi === sb) continue;
        const p = pts2D[vi];
        const t = ((p.x - pa.x) * ex + (p.y - pa.y) * ey) / lSq;
        if (t <= 1e-4 || t >= 1 - 1e-4) continue;
        const qx = pa.x + ex * t, qy = pa.y + ey * t;
        if ((p.x - qx) ** 2 + (p.y - qy) ** 2 <= snapSq) {
          cuts.push({ vi, t });
          changedSegs = true;
        }
      }
      cuts.sort((u, v) => u.t - v.t);
      for (let k = 0; k + 1 < cuts.length; k++) {
        const u = cuts[k].vi, v = cuts[k + 1].vi;
        if (u === v) continue;
        const ek = u < v ? `${u}_${v}` : `${v}_${u}`;
        if (!seenEdge.has(ek)) {
          seenEdge.add(ek);
          nextPairs.push([u, v]);
        }
      }
    }
    segPairs = nextPairs;
  }

  // Triangulación base del polígono [0..m-1] sin puntos interiores extra
  const baseRing = Array.from({ length: m }, (_, i) => i);
  const initTris = m === 3 ? [[0, 1, 2]] : earClipSimplePoly(baseRing, pts2D);
  let tris = initTris.map((t) => [t[0], t[1], t[2]]);

  const bary = (px, py, ia, ib, ic) => {
    const va = pts2D[ia], vb = pts2D[ib], vc = pts2D[ic];
    const area = cross2(va.x, va.y, vb.x, vb.y, vc.x, vc.y);
    if (Math.abs(area) < 1e-13) return null;
    const inv = 1 / area;
    const w0 = cross2(vb.x, vb.y, vc.x, vc.y, px, py) * inv;
    const w1 = cross2(vc.x, vc.y, va.x, va.y, px, py) * inv;
    const w2 = 1 - w0 - w1;
    return [w0, w1, w2];
  };

  // Paso 1: Insertar puntos nuevos vi >= m en la triangulación
  for (let vi = m; vi < pts2D.length; vi++) {
    const p = pts2D[vi];
    let hitEdge = null;
    let bestEdgeDist = snap;
    for (let ti = 0; ti < tris.length; ti++) {
      const t = tris[ti];
      for (let e = 0; e < 3; e++) {
        const u = t[e], v = t[(e + 1) % 3];
        if (u === vi || v === vi) continue;
        const pu = pts2D[u], pv = pts2D[v];
        const ex = pv.x - pu.x, ey = pv.y - pu.y;
        const lSq = ex * ex + ey * ey;
        if (lSq < 1e-14) continue;
        const frac = ((p.x - pu.x) * ex + (p.y - pu.y) * ey) / lSq;
        if (frac > 1e-4 && frac < 1 - 1e-4) {
          const d = Math.hypot(p.x - (pu.x + ex * frac), p.y - (pu.y + ey * frac));
          if (d < bestEdgeDist) {
            bestEdgeDist = d;
            hitEdge = u < v ? `${u}_${v}` : `${v}_${u}`;
          }
        }
      }
    }

    if (hitEdge) {
      const [su, sv] = hitEdge.split('_').map(Number);
      const nextTris = [];
      for (let ti = 0; ti < tris.length; ti++) {
        const t = tris[ti];
        const iu = t.indexOf(su), iv = t.indexOf(sv);
        if (iu >= 0 && iv >= 0) {
          const iOpp = 3 - iu - iv;
          const a = t[iOpp], b = t[(iOpp + 1) % 3], cTri = t[(iOpp + 2) % 3];
          nextTris.push([a, b, vi], [a, vi, cTri]);
        } else {
          nextTris.push(t);
        }
      }
      tris = nextTris;
      continue;
    }

    let bestTi = -1;
    let bestMinW = -1e-3;
    for (let ti = 0; ti < tris.length; ti++) {
      const t = tris[ti];
      if (t[0] === vi || t[1] === vi || t[2] === vi) {
        bestTi = -2;
        break;
      }
      const bw = bary(p.x, p.y, t[0], t[1], t[2]);
      if (bw) {
        const minW = Math.min(bw[0], bw[1], bw[2]);
        if (minW > bestMinW) {
          bestMinW = minW;
          bestTi = ti;
        }
      }
    }
    if (bestTi >= 0) {
      const t = tris[bestTi];
      tris.splice(bestTi, 1, [t[0], t[1], vi], [t[1], t[2], vi], [t[2], t[0], vi]);
    }
  }

  // Paso 2: Forzar segmentos mediante retriangulación de cavidades cruzadas
  const hasEdgeInTris = (u, v) => {
    for (let ti = 0; ti < tris.length; ti++) {
      const t = tris[ti];
      if ((t[0] === u || t[1] === u || t[2] === u) && (t[0] === v || t[1] === v || t[2] === v)) {
        return true;
      }
    }
    return false;
  };

  for (let si = 0; si < segPairs.length; si++) {
    const [sp, sq] = segPairs[si];
    if (sp === sq || hasEdgeInTris(sp, sq)) continue;

    const pS = pts2D[sp], pQ = pts2D[sq];
    const crossedIdx = new Set();
    for (let ti = 0; ti < tris.length; ti++) {
      const t = tris[ti];
      for (let e = 0; e < 3; e++) {
        const ea = t[e], eb = t[(e + 1) % 3];
        if (ea === sp || ea === sq || eb === sp || eb === sq) continue;
        const pA = pts2D[ea], pB = pts2D[eb];
        const rdx = pQ.x - pS.x, rdy = pQ.y - pS.y;
        const sdx = pB.x - pA.x, sdy = pB.y - pA.y;
        const den = rdx * sdy - rdy * sdx;
        if (Math.abs(den) < 1e-12) continue;
        const qpx = pA.x - pS.x, qpy = pA.y - pS.y;
        const tt = (qpx * sdy - qpy * sdx) / den;
        const uu = (qpx * rdy - qpy * rdx) / den;
        if (tt > 1e-6 && tt < 1 - 1e-6 && uu > 1e-6 && uu < 1 - 1e-6) {
          crossedIdx.add(ti);
          break;
        }
      }
    }

    if (!crossedIdx.size) continue;

    const dirSet = new Set();
    const boundaryEdges = [];
    const nextTris = [];
    for (let ti = 0; ti < tris.length; ti++) {
      if (!crossedIdx.has(ti)) {
        nextTris.push(tris[ti]);
        continue;
      }
      const t = tris[ti];
      for (let e = 0; e < 3; e++) {
        dirSet.add(`${t[e]}>${t[(e + 1) % 3]}`);
      }
    }
    for (const ti of crossedIdx) {
      const t = tris[ti];
      for (let e = 0; e < 3; e++) {
        const u = t[e], v = t[(e + 1) % 3];
        if (!dirSet.has(`${v}>${u}`)) {
          boundaryEdges.push([u, v]);
        }
      }
    }

    const nextVert = new Map();
    for (const [u, v] of boundaryEdges) nextVert.set(u, v);
    const loop = [];
    if (nextVert.has(sp)) {
      let cur = sp;
      const seen = new Set();
      while (cur !== undefined && !seen.has(cur) && loop.length <= boundaryEdges.length + 2) {
        seen.add(cur);
        loop.push(cur);
        cur = nextVert.get(cur);
      }
    }
    const idxQ = loop.indexOf(sq);
    if (loop.length >= 4 && idxQ > 0 && idxQ < loop.length) {
      const upper = loop.slice(0, idxQ + 1);
      const lower = [sq, ...loop.slice(idxQ + 1), sp];
      const tUpper = earClipSimplePoly(upper, pts2D);
      const tLower = earClipSimplePoly(lower, pts2D);
      if (tUpper.length && tLower.length) {
        tris = nextTris.concat(tUpper, tLower);
      }
    }
  }

  // Normalizar devanado CCW 2D de todos los triángulos
  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    const area2 = cross2(pts2D[t[0]].x, pts2D[t[0]].y, pts2D[t[1]].x, pts2D[t[1]].y, pts2D[t[2]].x, pts2D[t[2]].y);
    if (area2 < 0) {
      const tmp = t[1]; t[1] = t[2]; t[2] = tmp;
    }
  }

  // Paso 3: Legalización Constrained Delaunay (Lawson Edge-Flipping)
  // Elimina triángulos aguja (0.1°) maximizando el ángulo mínimo sin cruzar segmentos de corte
  if (tris.length >= 2) {
    const constrained = new Set();
    for (let i = 0; i < m; i++) {
      const u = i, v = (i + 1) % m;
      constrained.add(u < v ? `${u}_${v}` : `${v}_${u}`);
    }
    for (let i = 0; i < segPairs.length; i++) {
      const u = segPairs[i][0], v = segPairs[i][1];
      if (u !== v) constrained.add(u < v ? `${u}_${v}` : `${v}_${u}`);
    }
    // Proteger también aristas sobre los bordes originales partidos por puntos nuevos
    for (let e = 0; e < m; e++) {
      const va = pts2D[e], vb = pts2D[(e + 1) % m];
      const ex = vb.x - va.x, ey = vb.y - va.y;
      const lSq = ex * ex + ey * ey;
      if (lSq < 1e-14) continue;
      const onEdge = [{ vi: e, t: 0 }, { vi: (e + 1) % m, t: 1 }];
      for (let vi = m; vi < pts2D.length; vi++) {
        const p = pts2D[vi];
        const t = ((p.x - va.x) * ex + (p.y - va.y) * ey) / lSq;
        if (t <= 1e-4 || t >= 1 - 1e-4) continue;
        const dx = p.x - (va.x + ex * t), dy = p.y - (va.y + ey * t);
        if (dx * dx + dy * dy <= snapSq * 1.1) onEdge.push({ vi, t });
      }
      if (onEdge.length > 2) {
        onEdge.sort((u, v) => u.t - v.t);
        for (let k = 0; k + 1 < onEdge.length; k++) {
          const u = onEdge[k].vi, v = onEdge[k + 1].vi;
          if (u !== v) constrained.add(u < v ? `${u}_${v}` : `${v}_${u}`);
        }
      }
    }

    const triMinSinSq = (ia, ib, ic) => {
      const pa = pts2D[ia], pb = pts2D[ib], pc = pts2D[ic];
      const area2 = cross2(pa.x, pa.y, pb.x, pb.y, pc.x, pc.y);
      if (area2 <= 1e-13) return 0;
      const l01 = (pb.x - pa.x) ** 2 + (pb.y - pa.y) ** 2;
      const l12 = (pc.x - pb.x) ** 2 + (pc.y - pb.y) ** 2;
      const l20 = (pa.x - pc.x) ** 2 + (pa.y - pc.y) ** 2;
      const maxProd = Math.max(l01 * l12, l12 * l20, l20 * l01);
      return maxProd > 1e-24 ? (area2 * area2) / maxProd : 0;
    };

    const maxPasses = Math.min(12, Math.max(4, tris.length));
    for (let pass = 0; pass < maxPasses; pass++) {
      let flippedHere = false;
      const edgeToTris = new Map();
      for (let ti = 0; ti < tris.length; ti++) {
        const t = tris[ti];
        for (let e = 0; e < 3; e++) {
          const u = t[e], v = t[(e + 1) % 3];
          if (u === v) continue;
          const ek = u < v ? `${u}_${v}` : `${v}_${u}`;
          let arr = edgeToTris.get(ek);
          if (!arr) { arr = []; edgeToTris.set(ek, arr); }
          arr.push(ti);
        }
      }

      const dirtyTri = new Uint8Array(tris.length);
      for (const [ek, list] of edgeToTris.entries()) {
        if (list.length !== 2 || constrained.has(ek)) continue;
        const ti0 = list[0], ti1 = list[1];
        if (dirtyTri[ti0] || dirtyTri[ti1]) continue;
        const t0 = tris[ti0], t1 = tris[ti1];
        const sep = ek.indexOf('_');
        const ea = Number(ek.slice(0, sep)), eb = Number(ek.slice(sep + 1));
        const ia0 = t0.indexOf(ea), ib0 = t0.indexOf(eb);
        if (ia0 < 0 || ib0 < 0) continue;
        const uFirst = ((ia0 + 1) % 3) === ib0;
        const a = uFirst ? ea : eb;
        const b = uFirst ? eb : ea;
        const c = t0[3 - ia0 - ib0];
        const ia1 = t1.indexOf(a), ib1 = t1.indexOf(b);
        if (ia1 < 0 || ib1 < 0) continue;
        const d = t1[3 - ia1 - ib1];
        if (c === d || a === c || b === c || a === d || b === d) continue;

        const pa = pts2D[a], pb = pts2D[b], pc = pts2D[c], pd = pts2D[d];
        // Verificar convexidad estricta del quad CCW [a, d, b, c]
        if (
          cross2(pa.x, pa.y, pd.x, pd.y, pb.x, pb.y) <= 1e-12 ||
          cross2(pb.x, pb.y, pc.x, pc.y, pa.x, pa.y) <= 1e-12 ||
          cross2(pc.x, pc.y, pa.x, pa.y, pd.x, pd.y) <= 1e-12 ||
          cross2(pd.x, pd.y, pb.x, pb.y, pc.x, pc.y) <= 1e-12
        ) continue;

        const qBefore = Math.min(triMinSinSq(a, b, c), triMinSinSq(b, a, d));
        const qAfter = Math.min(triMinSinSq(a, d, c), triMinSinSq(d, b, c));
        if (qAfter > qBefore * 1.01) {
          tris[ti0] = [a, d, c];
          tris[ti1] = [d, b, c];
          dirtyTri[ti0] = 1;
          dirtyTri[ti1] = 1;
          flippedHere = true;
        }
      }
      if (!flippedHere) break;
    }
  }

  // Reconstruir vértices 3D + UVs reutilizando esquinas originales 0..m-1 sin duplicarlas
  const outNewVerts = [];
  const vertGlobalIndices = new Int32Array(pts2D.length);
  const outUvs = new Array(pts2D.length);

  for (let vi = 0; vi < m; vi++) {
    vertGlobalIndices[vi] = origVertIndices ? origVertIndices[vi] : vi;
    outUvs[vi] = polyUvs[vi].slice();
  }

  for (let vi = m; vi < pts2D.length; vi++) {
    const p = pts2D[vi];
    let bestTri = initTris[0];
    let bestW = [1, 0, 0];
    let bestScore = -Infinity;
    for (let k = 0; k < initTris.length; k++) {
      const it = initTris[k];
      const bw = bary(p.x, p.y, it[0], it[1], it[2]);
      if (!bw) continue;
      const minW = Math.min(bw[0], bw[1], bw[2]);
      if (minW > bestScore) {
        bestScore = minW;
        bestTri = it;
        bestW = bw;
      }
    }
    const cw0 = Math.max(0, bestW[0]);
    const cw1 = Math.max(0, bestW[1]);
    const cw2 = Math.max(0, bestW[2]);
    const sum = cw0 + cw1 + cw2 || 1;
    const w0 = cw0 / sum, w1 = cw1 / sum, w2 = cw2 / sum;
    const p0 = polyPts3D[bestTri[0]], p1 = polyPts3D[bestTri[1]], p2 = polyPts3D[bestTri[2]];
    const uv0 = polyUvs[bestTri[0]], uv1 = polyUvs[bestTri[1]], uv2 = polyUvs[bestTri[2]];
    vertGlobalIndices[vi] = -(outNewVerts.length + 1); // indicador temporal relativo
    outNewVerts.push({
      x: p0.x * w0 + p1.x * w1 + p2.x * w2,
      y: p0.y * w0 + p1.y * w1 + p2.y * w2,
      z: p0.z * w0 + p1.z * w1 + p2.z * w2,
    });
    outUvs[vi] = [
      uv0[0] * w0 + uv1[0] * w1 + uv2[0] * w2,
      uv0[1] * w0 + uv1[1] * w1 + uv2[1] * w2,
    ];
  }

  const cleanTris = [];
  for (let i = 0; i < tris.length; i++) {
    const [ia, ib, ic] = tris[i];
    if (ia === ib || ib === ic || ic === ia) continue;
    const area2 = cross2(pts2D[ia].x, pts2D[ia].y, pts2D[ib].x, pts2D[ib].y, pts2D[ic].x, pts2D[ic].y);
    if (Math.abs(area2) <= 1e-13) continue;
    cleanTris.push(area2 > 0 ? [ia, ib, ic] : [ia, ic, ib]);
  }

  return { newVerts: outNewVerts, vertGlobalIndices, uvs: outUvs, tris: cleanTris };
}

