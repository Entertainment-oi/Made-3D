import { quantKey, buildTriBVH, minDistTriToBVH, rayCountBVH, _PARITY_DIRS } from "./bvhSpatial.js";
import { computeFaceShellIds } from "./volumetricUnion.js";
import { computeFaceUnitNormal } from "./topologyCleanup.js";
import { decimateMeshQEM } from "./qemDecimate.js";

function sminPoly(a, b, k) {
  if (k <= 1e-8) return a < b ? a : b;
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

export function performOrganicSdfUnion(editableMesh, {
  shellIds = null,
  seamSmooth = 0.5,
  solidity = 0.8,
  resolution = 48,
} = {}) {
  if (!editableMesh || editableMesh.faces.length < 4) return { performed: false };

  let fShells = shellIds;
  let shellCount = 0;
  if (!fShells || fShells.length !== editableMesh.faces.length) {
    const comp = computeFaceShellIds(editableMesh);
    fShells = comp.shellIds;
    shellCount = comp.shellCount;
  } else {
    let maxId = -1;
    for (let i = 0; i < fShells.length; i++) {
      if (fShells[i] > maxId) maxId = fShells[i];
    }
    shellCount = maxId + 1;
  }
  if (shellCount < 2) return { performed: false };

  const verts = editableMesh.verts;
  let gMinX = Infinity, gMinY = Infinity, gMinZ = Infinity;
  let gMaxX = -Infinity, gMaxY = -Infinity, gMaxZ = -Infinity;
  for (let i = 0; i < verts.length; i++) {
    const p = verts[i];
    if (p.x < gMinX) gMinX = p.x; if (p.x > gMaxX) gMaxX = p.x;
    if (p.y < gMinY) gMinY = p.y; if (p.y > gMaxY) gMaxY = p.y;
    if (p.z < gMinZ) gMinZ = p.z; if (p.z > gMaxZ) gMaxZ = p.z;
  }
  const sizeX = gMaxX - gMinX;
  const sizeY = gMaxY - gMinY;
  const sizeZ = gMaxZ - gMinZ;
  const maxSpan = Math.max(sizeX, sizeY, sizeZ, 1e-4);
  const diag = Math.hypot(sizeX, sizeY, sizeZ) || 1;
  const invPosEps = 1 / Math.max(1e-6, diag * 1e-5);

  const trisByShell = Array.from({ length: shellCount }, () => []);
  const edgeCountByShell = Array.from({ length: shellCount }, () => new Map());

  const countShellEdge = (sId, a, b) => {
    const pa = verts[a], pb = verts[b];
    const ka = quantKey(pa.x, pa.y, pa.z, invPosEps);
    const kb = quantKey(pb.x, pb.y, pb.z, invPosEps);
    if (ka === kb) return;
    const map = edgeCountByShell[sId];
    const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    map.set(k, (map.get(k) || 0) + 1);
  };

  for (let fi = 0; fi < editableMesh.faces.length; fi++) {
    const f = editableMesh.faces[fi];
    if (!f || f.length < 3) continue;
    const sId = fShells[fi];
    for (let i = 0; i < f.length; i++) {
      countShellEdge(sId, f[i], f[(i + 1) % f.length]);
    }
    const pushT = (ia, ib, ic) => {
      const pa = verts[ia], pb = verts[ib], pc = verts[ic];
      const e1x = pb.x - pa.x, e1y = pb.y - pa.y, e1z = pb.z - pa.z;
      const e2x = pc.x - pa.x, e2y = pc.y - pa.y, e2z = pc.z - pa.z;
      const l = Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
      if (l > 1e-11) trisByShell[sId].push({ a: ia, b: ib, c: ic });
    };
    if (f.length === 3) {
      pushT(f[0], f[1], f[2]);
    } else if (f.length === 4) {
      pushT(f[0], f[1], f[2]);
      pushT(f[0], f[2], f[3]);
    } else {
      for (let i = 1; i + 1 < f.length; i++) pushT(f[0], f[i], f[i + 1]);
    }
  }

  const shellInfos = [];
  for (let s = 0; s < shellCount; s++) {
    const sTris = trisByShell[s];
    if (sTris.length < 4) return { performed: false };
    let openEdges = 0;
    for (const c of edgeCountByShell[s].values()) {
      if (c === 1) { openEdges++; break; }
    }
    if (openEdges > 0) {
      return { performed: false };
    }
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < sTris.length; i++) {
      const t = sTris[i];
      for (const vi of [t.a, t.b, t.c]) {
        const p = verts[vi];
        if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
        if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
      }
    }
    shellInfos.push({
      tris: sTris,
      verts,
      bvh: buildTriBVH(sTris, verts),
      minX, minY, minZ, maxX, maxY, maxZ,
    });
  }

  const sNorm = Math.max(0, Math.min(1, Number(seamSmooth) || 0));
  const blendK = sNorm <= 0.01 ? 0 : maxSpan * (0.012 + 0.13 * Math.pow(sNorm, 1.15));
  const res = Math.max(36, Math.min(72, Math.round(resolution)));
  const h = maxSpan / (res - 6);
  const pad = h * 3 + blendK * 0.4;

  const ox = gMinX - pad;
  const oy = gMinY - pad;
  const oz = gMinZ - pad;
  const nx = Math.max(12, Math.ceil((sizeX + pad * 2) / h) + 2);
  const ny = Math.max(12, Math.ceil((sizeY + pad * 2) / h) + 2);
  const nz = Math.max(12, Math.ceil((sizeZ + pad * 2) / h) + 2);

  const minUnsignedDistAnyShell = (px, py, pz, maxCutoff) => {
    let bestSq = maxCutoff * maxCutoff;
    for (let i = 0; i < shellInfos.length; i++) {
      const sh = shellInfos[i];
      const dx = px < sh.minX ? sh.minX - px : (px > sh.maxX ? px - sh.maxX : 0);
      const dy = py < sh.minY ? sh.minY - py : (py > sh.maxY ? py - sh.maxY : 0);
      const dz = pz < sh.minZ ? sh.minZ - pz : (pz > sh.maxZ ? pz - sh.maxZ : 0);
      if (dx * dx + dy * dy + dz * dz >= bestSq) continue;
      const r = minDistTriToBVH(px, py, pz, sh.bvh, sh.tris, sh.verts, bestSq);
      if (r.distSq < bestSq) bestSq = r.distSq;
    }
    return Math.sqrt(bestSq);
  };

  const bandCutoff = h * 2.2 + blendK * 0.55;
  const bandCutoffSq = bandCutoff * bandCutoff;
  const evalShellSDF = (px, py, pz, sh) => {
    const dx = px < sh.minX ? sh.minX - px : (px > sh.maxX ? px - sh.maxX : 0);
    const dy = py < sh.minY ? sh.minY - py : (py > sh.maxY ? py - sh.maxY : 0);
    const dz = pz < sh.minZ ? sh.minZ - pz : (pz > sh.maxZ ? pz - sh.maxZ : 0);
    const boxSq = dx * dx + dy * dy + dz * dz;
    if (boxSq > 0) {
      if (boxSq >= bandCutoffSq) return Math.sqrt(boxSq);
      const r = minDistTriToBVH(px, py, pz, sh.bvh, sh.tris, sh.verts, bandCutoffSq);
      return Math.sqrt(r.distSq);
    }
    const r = minDistTriToBVH(px, py, pz, sh.bvh, sh.tris, sh.verts, bandCutoffSq);
    const dist = Math.sqrt(r.distSq);
    let odd = 0;
    for (let ri = 0; ri < 3; ri++) {
      const dir = _PARITY_DIRS[ri];
      if ((rayCountBVH(px, py, pz, dir[0], dir[1], dir[2], sh.bvh, sh.tris, sh.verts) & 1) === 1) {
        odd++;
      }
      if (ri === 1 && odd === 0) break;
      if (ri === 1 && odd === 2) break;
    }
    return odd >= 2 ? -dist : dist;
  };

  const evalCombinedSDF = (px, py, pz) => {
    let acc = evalShellSDF(px, py, pz, shellInfos[0]);
    for (let i = 1; i < shellInfos.length; i++) {
      const d = evalShellSDF(px, py, pz, shellInfos[i]);
      acc = sminPoly(acc, d, blendK);
    }
    return acc;
  };

  const c8Margin = h * 4 * Math.sqrt(3) + h * 1.6 + blendK * 0.35;
  const c4Margin = h * 2 * Math.sqrt(3) + h * 1.4 + blendK * 0.35;
  const activeFineCells = [];

  for (let bx = 0; bx < nx; bx += 8) {
    const xEnd = Math.min(nx - 1, bx + 8);
    for (let by = 0; by < ny; by += 8) {
      const yEnd = Math.min(ny - 1, by + 8);
      for (let bz = 0; bz < nz; bz += 8) {
        const zEnd = Math.min(nz - 1, bz + 8);
        const cx8 = ox + ((bx + xEnd) * 0.5) * h;
        const cy8 = oy + ((by + yEnd) * 0.5) * h;
        const cz8 = oz + ((bz + zEnd) * 0.5) * h;
        if (minUnsignedDistAnyShell(cx8, cy8, cz8, c8Margin + 1e-5) > c8Margin) continue;

        for (let sx = bx; sx < xEnd; sx += 4) {
          const sxEnd = Math.min(xEnd, sx + 4);
          for (let sy = by; sy < yEnd; sy += 4) {
            const syEnd = Math.min(yEnd, sy + 4);
            for (let sz = bz; sz < zEnd; sz += 4) {
              const szEnd = Math.min(zEnd, sz + 4);
              const cx4 = ox + ((sx + sxEnd) * 0.5) * h;
              const cy4 = oy + ((sy + syEnd) * 0.5) * h;
              const cz4 = oz + ((sz + szEnd) * 0.5) * h;
              if (minUnsignedDistAnyShell(cx4, cy4, cz4, c4Margin + 1e-5) > c4Margin) continue;

              for (let ix = sx; ix < sxEnd; ix++) {
                for (let iy = sy; iy < syEnd; iy++) {
                  for (let iz = sz; iz < szEnd; iz++) {
                    activeFineCells.push([ix, iy, iz]);
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  if (!activeFineCells.length) return { performed: false };

  const strideZ = nz + 1;
  const strideYZ = (ny + 1) * strideZ;
  const cornerKey = (ix, iy, iz) => ix * strideYZ + iy * strideZ + iz;

  const field = new Map();
  const sampleCorner = (ix, iy, iz) => {
    const k = cornerKey(ix, iy, iz);
    let val = field.get(k);
    if (val === undefined) {
      val = evalCombinedSDF(ox + ix * h, oy + iy * h, oz + iz * h);
      field.set(k, val);
    }
    return val;
  };

  const CUBE_EDGES = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const CORNER_OFF = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ];

  const outVerts = [];
  const cellVertMap = new Map();
  const surfaceCells = [];

  for (let ci = 0; ci < activeFineCells.length; ci++) {
    const [ix, iy, iz] = activeFineCells[ci];
    const cVals = new Float64Array(8);
    let mask = 0;
    for (let c = 0; c < 8; c++) {
      const off = CORNER_OFF[c];
      const v = sampleCorner(ix + off[0], iy + off[1], iz + off[2]);
      cVals[c] = v;
      if (v <= 0) mask |= (1 << c);
    }
    if (mask === 0 || mask === 255) continue;

    let sx = 0, sy = 0, sz = 0, crossCount = 0;
    for (let ei = 0; ei < 12; ei++) {
      const [ca, cb] = CUBE_EDGES[ei];
      const inA = (mask & (1 << ca)) !== 0;
      const inB = (mask & (1 << cb)) !== 0;
      if (inA === inB) continue;
      const va = cVals[ca], vb = cVals[cb];
      const t = Math.max(0.02, Math.min(0.98, Math.abs(va - vb) > 1e-12 ? -va / (vb - va) : 0.5));
      const oa = CORNER_OFF[ca], ob = CORNER_OFF[cb];
      sx += oa[0] + (ob[0] - oa[0]) * t;
      sy += oa[1] + (ob[1] - oa[1]) * t;
      sz += oa[2] + (ob[2] - oa[2]) * t;
      crossCount++;
    }
    if (!crossCount) continue;
    const inv = 1 / crossCount;
    const vi = outVerts.length;
    outVerts.push({
      x: ox + (ix + sx * inv) * h,
      y: oy + (iy + sy * inv) * h,
      z: oz + (iz + sz * inv) * h,
    });
    cellVertMap.set(cornerKey(ix, iy, iz), vi);
    surfaceCells.push([ix, iy, iz]);
  }

  if (outVerts.length < 8) return { performed: false };

  const outFaces = [];
  const emittedEdge = new Set();
  const tryQuad = (v0, v1, v2, v3, flip) => {
    if (v0 === undefined || v1 === undefined || v2 === undefined || v3 === undefined) return;
    outFaces.push(flip ? [v0, v3, v2, v1] : [v0, v1, v2, v3]);
  };

  for (let ci = 0; ci < surfaceCells.length; ci++) {
    const [ix, iy, iz] = surfaceCells[ci];

    for (let dy = 0; dy <= 1; dy++) {
      const y = iy + dy;
      if (y < 1 || y >= ny) continue;
      for (let dz = 0; dz <= 1; dz++) {
        const z = iz + dz;
        if (z < 1 || z >= nz) continue;
        const ek = `X_${ix}_${y}_${z}`;
        if (emittedEdge.has(ek)) continue;
        const v0 = field.get(cornerKey(ix, y, z));
        const v1 = field.get(cornerKey(ix + 1, y, z));
        if (v0 === undefined || v1 === undefined) continue;
        const in0 = v0 <= 0, in1 = v1 <= 0;
        if (in0 === in1) continue;
        emittedEdge.add(ek);
        const c0 = cellVertMap.get(cornerKey(ix, y - 1, z - 1));
        const c1 = cellVertMap.get(cornerKey(ix, y, z - 1));
        const c2 = cellVertMap.get(cornerKey(ix, y, z));
        const c3 = cellVertMap.get(cornerKey(ix, y - 1, z));
        tryQuad(c0, c1, c2, c3, !in0);
      }
    }

    for (let dx = 0; dx <= 1; dx++) {
      const x = ix + dx;
      if (x < 1 || x >= nx) continue;
      for (let dz = 0; dz <= 1; dz++) {
        const z = iz + dz;
        if (z < 1 || z >= nz) continue;
        const ek = `Y_${x}_${iy}_${z}`;
        if (emittedEdge.has(ek)) continue;
        const v0 = field.get(cornerKey(x, iy, z));
        const v1 = field.get(cornerKey(x, iy + 1, z));
        if (v0 === undefined || v1 === undefined) continue;
        const in0 = v0 <= 0, in1 = v1 <= 0;
        if (in0 === in1) continue;
        emittedEdge.add(ek);
        const c0 = cellVertMap.get(cornerKey(x - 1, iy, z - 1));
        const c1 = cellVertMap.get(cornerKey(x - 1, iy, z));
        const c2 = cellVertMap.get(cornerKey(x, iy, z));
        const c3 = cellVertMap.get(cornerKey(x, iy, z - 1));
        tryQuad(c0, c1, c2, c3, !in0);
      }
    }

    for (let dx = 0; dx <= 1; dx++) {
      const x = ix + dx;
      if (x < 1 || x >= nx) continue;
      for (let dy = 0; dy <= 1; dy++) {
        const y = iy + dy;
        if (y < 1 || y >= ny) continue;
        const ek = `Z_${x}_${y}_${iz}`;
        if (emittedEdge.has(ek)) continue;
        const v0 = field.get(cornerKey(x, y, iz));
        const v1 = field.get(cornerKey(x, y, iz + 1));
        if (v0 === undefined || v1 === undefined) continue;
        const in0 = v0 <= 0, in1 = v1 <= 0;
        if (in0 === in1) continue;
        emittedEdge.add(ek);
        const c0 = cellVertMap.get(cornerKey(x - 1, y - 1, iz));
        const c1 = cellVertMap.get(cornerKey(x, y - 1, iz));
        const c2 = cellVertMap.get(cornerKey(x, y, iz));
        const c3 = cellVertMap.get(cornerKey(x - 1, y, iz));
        tryQuad(c0, c1, c2, c3, !in0);
      }
    }
  }

  if (outFaces.length < 6) return { performed: false };

  const Vout = outVerts.length;
  const nbrSets = Array.from({ length: Vout }, () => new Set());
  for (let fi = 0; fi < outFaces.length; fi++) {
    const f = outFaces[fi];
    for (let k = 0; k < f.length; k++) {
      const a = f[k], b = f[(k + 1) % f.length];
      nbrSets[a].add(b);
      nbrSets[b].add(a);
    }
  }
  const nbrLists = nbrSets.map((set) => [...set]);
  const origVerts = outVerts.map((v) => ({ x: v.x, y: v.y, z: v.z }));
  const smoothX = new Float64Array(Vout);
  const smoothY = new Float64Array(Vout);
  const smoothZ = new Float64Array(Vout);
  const bX = new Float64Array(Vout);
  const bY = new Float64Array(Vout);
  const bZ = new Float64Array(Vout);

  const runHCPass = (alpha, beta) => {
    for (let vi = 0; vi < Vout; vi++) {
      const nbrs = nbrLists[vi];
      const p = outVerts[vi], op = origVerts[vi];
      if (!nbrs.length) {
        smoothX[vi] = p.x; smoothY[vi] = p.y; smoothZ[vi] = p.z;
        bX[vi] = 0; bY[vi] = 0; bZ[vi] = 0;
        continue;
      }
      let ax = 0, ay = 0, az = 0;
      for (let k = 0; k < nbrs.length; k++) {
        const q = outVerts[nbrs[k]];
        ax += q.x; ay += q.y; az += q.z;
      }
      const inv = 1 / nbrs.length;
      const sx = ax * inv, sy = ay * inv, sz = az * inv;
      smoothX[vi] = sx; smoothY[vi] = sy; smoothZ[vi] = sz;
      bX[vi] = sx - (alpha * op.x + (1 - alpha) * p.x);
      bY[vi] = sy - (alpha * op.y + (1 - alpha) * p.y);
      bZ[vi] = sz - (alpha * op.z + (1 - alpha) * p.z);
    }
    for (let vi = 0; vi < Vout; vi++) {
      const nbrs = nbrLists[vi];
      if (!nbrs.length) continue;
      let nbx = 0, nby = 0, nbz = 0;
      for (let k = 0; k < nbrs.length; k++) {
        const j = nbrs[k];
        nbx += bX[j]; nby += bY[j]; nbz += bZ[j];
      }
      const inv = 1 / nbrs.length;
      outVerts[vi].x = smoothX[vi] - (beta * bX[vi] + (1 - beta) * (nbx * inv));
      outVerts[vi].y = smoothY[vi] - (beta * bY[vi] + (1 - beta) * (nby * inv));
      outVerts[vi].z = smoothZ[vi] - (beta * bZ[vi] + (1 - beta) * (nbz * inv));
    }
  };

  for (let p = 0; p < 4; p++) runHCPass(0.2, 0.55);

  const trilinearSampleAndGrad = (px, py, pz) => {
    const gx = (px - ox) / h;
    const gy = (py - oy) / h;
    const gz = (pz - oz) / h;
    const ix = Math.max(0, Math.min(nx - 1, Math.floor(gx)));
    const iy = Math.max(0, Math.min(ny - 1, Math.floor(gy)));
    const iz = Math.max(0, Math.min(nz - 1, Math.floor(gz)));
    const tx = Math.max(0, Math.min(1, gx - ix));
    const ty = Math.max(0, Math.min(1, gy - iy));
    const tz = Math.max(0, Math.min(1, gz - iz));

    const v000 = sampleCorner(ix, iy, iz);
    const v100 = sampleCorner(ix + 1, iy, iz);
    const v010 = sampleCorner(ix, iy + 1, iz);
    const v110 = sampleCorner(ix + 1, iy + 1, iz);
    const v001 = sampleCorner(ix, iy, iz + 1);
    const v101 = sampleCorner(ix + 1, iy, iz + 1);
    const v011 = sampleCorner(ix, iy + 1, iz + 1);
    const v111 = sampleCorner(ix + 1, iy + 1, iz + 1);

    const itx = 1 - tx, ity = 1 - ty, itz = 1 - tz;
    const f =
      v000 * itx * ity * itz + v100 * tx * ity * itz +
      v010 * itx * ty * itz + v110 * tx * ty * itz +
      v001 * itx * ity * tz + v101 * tx * ity * tz +
      v011 * itx * ty * tz + v111 * tx * ty * tz;

    const dfx = (
      (v100 - v000) * ity * itz + (v110 - v010) * ty * itz +
      (v101 - v001) * ity * tz + (v111 - v011) * ty * tz
    ) / h;
    const dfy = (
      (v010 - v000) * itx * itz + (v110 - v100) * tx * itz +
      (v011 - v001) * itx * tz + (v111 - v101) * tx * tz
    ) / h;
    const dfz = (
      (v001 - v000) * itx * ity + (v101 - v100) * tx * ity +
      (v011 - v010) * itx * ty + (v111 - v110) * tx * ty
    ) / h;

    return { f, dfx, dfy, dfz };
  };

  for (let step = 0; step < 2; step++) {
    for (let vi = 0; vi < Vout; vi++) {
      const p = outVerts[vi];
      const { f, dfx, dfy, dfz } = trilinearSampleAndGrad(p.x, p.y, p.z);
      const g2 = dfx * dfx + dfy * dfy + dfz * dfz;
      if (g2 < 1e-12) continue;
      const dStep = Math.max(-0.35 * h, Math.min(0.35 * h, -f / Math.sqrt(g2)));
      const invG = 1 / Math.sqrt(g2);
      p.x += dfx * invG * dStep;
      p.y += dfy * invG * dStep;
      p.z += dfz * invG * dStep;
    }
  }

  for (let p = 0; p < 2; p++) runHCPass(0.25, 0.5);

  const origFaceCount = editableMesh.faces.length;
  const origVertCount = verts.length;
  editableMesh.verts = outVerts;
  editableMesh.faces = outFaces;
  editableMesh.faceUvs = [];
  editableMesh.looseEdges = [];
  editableMesh.creases = new Map();
  editableMesh.invalidateTopology();

  // Paso 5: Simplificación QEM adaptativa por curvatura (reutilizando decimateMeshQEM)
  const sol = Math.max(0, Math.min(1, Number(solidity ?? 0.8)));
  if (sol > 0 && outVerts.length > 280) {
    const baseTarget = Math.min(2000, Math.max(750, Math.round(origVertCount * 0.95)));
    const solFactor = Math.max(0.45, 1.7 - 1.15 * sol);
    const targetVerts = Math.max(240, Math.min(outVerts.length - 1, Math.round(baseTarget * solFactor)));
    if (outVerts.length > targetVerts) {
      decimateMeshQEM(editableMesh, targetVerts, {
        preserveUvs: false,
        preserveCreases: false,
        protectBoundaries: false,
      });
    }
  }

  const finalVerts = editableMesh.verts;
  const finalFaces = editableMesh.faces;

  // Verificar volumen con signo positivo (devanado CCW hacia afuera)
  let signedVol = 0;
  for (let fi = 0; fi < finalFaces.length; fi++) {
    const f = finalFaces[fi];
    const p0 = finalVerts[f[0]];
    for (let k = 1; k + 1 < f.length; k++) {
      const p1 = finalVerts[f[k]], p2 = finalVerts[f[k + 1]];
      signedVol +=
        p0.x * (p1.y * p2.z - p1.z * p2.y) -
        p0.y * (p1.x * p2.z - p1.z * p2.x) +
        p0.z * (p1.x * p2.y - p1.y * p2.x);
    }
  }
  if (signedVol < 0) {
    for (let fi = 0; fi < finalFaces.length; fi++) finalFaces[fi].reverse();
  }

  // Generar UVs triplanares continuas normalizadas al rango de la malla
  const outUvs = new Array(finalFaces.length);
  const invSpan = 1 / maxSpan;
  for (let fi = 0; fi < finalFaces.length; fi++) {
    const f = finalFaces[fi];
    const n = computeFaceUnitNormal(f, finalVerts) || { x: 0, y: 1, z: 0 };
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    outUvs[fi] = f.map((vi) => {
      const p = finalVerts[vi];
      if (ax >= ay && ax >= az) {
        return [(p.z - gMinZ) * invSpan, (p.y - gMinY) * invSpan];
      }
      if (ay >= ax && ay >= az) {
        return [(p.x - gMinX) * invSpan, (p.z - gMinZ) * invSpan];
      }
      return [(p.x - gMinX) * invSpan, (p.y - gMinY) * invSpan];
    });
  }

  editableMesh.faceUvs = outUvs;
  editableMesh.looseEdges = [];
  editableMesh.creases = new Map();
  editableMesh.invalidateTopology();

  return {
    performed: true,
    removedInsideCount: origFaceCount,
    splitFaceCount: finalFaces.length,
  };
}

