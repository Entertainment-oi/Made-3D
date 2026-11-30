import { Geometry } from "../../geometry/Geometry.js";
import { _vA, directedKey, isConvexQuad } from "./mathHelpers.js";

export function fromGeometryImpl(EditableMesh, geo, opts = {}) {
  if (!geo || !geo.attributes || !geo.attributes.position) {
    return new EditableMesh();
  }
  const posAttr = geo.attributes.position;
  const pos = posAttr.array;
  const uvAttr = geo.attributes.uv || null;
  const uvArr = uvAttr ? uvAttr.array : null;
  const vCount = posAttr.count;
  const idxAttr = geo.index || null;
  const idx = idxAttr ? idxAttr.array : null;

  const bb = geo.getBoundingBox();
  const dx = bb ? bb.max.x - bb.min.x : 1;
  const dy = bb ? bb.max.y - bb.min.y : 1;
  const dz = bb ? bb.max.z - bb.min.z : 1;
  const diag = Math.hypot(dx, dy, dz) || 1;
  const eps = Math.max(1e-6, diag * 1e-5);
  const invEps = 1 / eps;

  const map = new Map();
  const weldOf = new Int32Array(vCount);
  const verts = [];

  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const x = pos[o], y = pos[o + 1], z = pos[o + 2];
    const key = `${Math.round(x * invEps)},${Math.round(y * invEps)},${Math.round(z * invEps)}`;
    let w = map.get(key);
    if (w === undefined) {
      w = verts.length;
      map.set(key, w);
      verts.push({ x, y, z });
    }
    weldOf[i] = w;
  }

  const triCount = idx ? (idx.length / 3) | 0 : (vCount / 3) | 0;
  const tris = [];
  const triUvs = [];
  const triNormals = [];

  for (let t = 0; t < triCount; t++) {
    const t3 = t * 3;
    const ia = idx ? idx[t3] : t3;
    const ib = idx ? idx[t3 + 1] : t3 + 1;
    const ic = idx ? idx[t3 + 2] : t3 + 2;
    const a = weldOf[ia];
    const b = weldOf[ib];
    const c = weldOf[ic];
    if (a === b || b === c || c === a) continue;

    const pa = verts[a], pb = verts[b], pc = verts[c];
    const e1x = pb.x - pa.x, e1y = pb.y - pa.y, e1z = pb.z - pa.z;
    const e2x = pc.x - pa.x, e2y = pc.y - pa.y, e2z = pc.z - pa.z;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-10) continue;

    tris.push([a, b, c]);
    triUvs.push([
      uvArr ? [uvArr[ia * 2], uvArr[ia * 2 + 1]] : [0, 0],
      uvArr ? [uvArr[ib * 2], uvArr[ib * 2 + 1]] : [0, 0],
      uvArr ? [uvArr[ic * 2], uvArr[ic * 2 + 1]] : [0, 0],
    ]);
    triNormals.push({ x: nx / len, y: ny / len, z: nz / len });
  }

  if (opts.reconstructQuads === false) {
    return new EditableMesh(verts, tris, triUvs, []);
  }

  const used = new Uint8Array(tris.length);
  const faces = [];
  const faceUvs = [];

  const tryMergePair = (t0, t1) => {
    if (t0 === t1 || used[t0] || used[t1]) return false;
    const n0 = triNormals[t0];
    const n1 = triNormals[t1];
    if (n0.x * n1.x + n0.y * n1.y + n0.z * n1.z < 0.9985) return false;

    const f0 = tris[t0];
    const f1 = tris[t1];
    const uv0 = triUvs[t0];
    const uv1 = triUvs[t1];

    for (let i = 0; i < 3; i++) {
      const u = f0[i];
      const v = f0[(i + 1) % 3];
      for (let j = 0; j < 3; j++) {
        if (f1[j] === v && f1[(j + 1) % 3] === u) {
          const c = f0[(i + 2) % 3];
          const d = f1[(j + 2) % 3];
          if (c === d) continue;
          // Orden CCW del quad: u -> d -> v -> c
          if (!isConvexQuad(verts[u], verts[d], verts[v], verts[c], n0)) return false;
          faces.push([u, d, v, c]);
          faceUvs.push([
            uv0[i].slice(),
            uv1[(j + 2) % 3].slice(),
            uv0[(i + 1) % 3].slice(),
            uv0[(i + 2) % 3].slice(),
          ]);
          used[t0] = 1;
          used[t1] = 1;
          return true;
        }
      }
    }
    return false;
  };

  // Paso 1: parear triángulos consecutivos (patrón estándar de primitivas Box/Plane/Sphere/Cylinder/Torus)
  for (let t = 0; t + 1 < tris.length; t += 2) {
    tryMergePair(t, t + 1);
  }

  // Paso 2: parear cualquier otro par coplanar restante por arista compartida más larga (diagonal)
  const dirMap = new Map();
  for (let t = 0; t < tris.length; t++) {
    if (used[t]) continue;
    const f = tris[t];
    for (let i = 0; i < 3; i++) {
      const k = directedKey(f[i], f[(i + 1) % 3]);
      if (!dirMap.has(k)) dirMap.set(k, t);
    }
  }

  const candidates = [];
  for (let t0 = 0; t0 < tris.length; t0++) {
    if (used[t0]) continue;
    const f0 = tris[t0];
    for (let i = 0; i < 3; i++) {
      const u = f0[i];
      const v = f0[(i + 1) % 3];
      const t1 = dirMap.get(directedKey(v, u));
      if (t1 === undefined || t1 <= t0 || used[t1]) continue;
      const n0 = triNormals[t0];
      const n1 = triNormals[t1];
      const dot = n0.x * n1.x + n0.y * n1.y + n0.z * n1.z;
      if (dot < 0.9985) continue;
      const pu = verts[u], pv = verts[v];
      const lenSq = (pu.x - pv.x) ** 2 + (pu.y - pv.y) ** 2 + (pu.z - pv.z) ** 2;
      candidates.push({ t0, t1, score: dot * 10 + lenSq });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  for (let i = 0; i < candidates.length; i++) {
    tryMergePair(candidates[i].t0, candidates[i].t1);
  }

  for (let t = 0; t < tris.length; t++) {
    if (!used[t]) {
      faces.push(tris[t].slice());
      faceUvs.push(triUvs[t].map((uv) => uv.slice()));
    }
  }

  return new EditableMesh(verts, faces, faceUvs, []);
}

export function toGeometryImpl(mesh, { flatShading = false, creaseThreshold = 0.5, autoSmoothCos = mesh.autoSmoothCos } = {}) {
  const geo = new Geometry();
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  let hasSharpCreases = false;
  if (!flatShading && mesh.creases && mesh.creases.size > 0) {
    for (const w of mesh.creases.values()) {
      if (w >= creaseThreshold) {
        hasSharpCreases = true;
        break;
      }
    }
  }
  const useAutoSmooth = !flatShading && autoSmoothCos !== null && Number.isFinite(autoSmoothCos) && autoSmoothCos > -1;
  const effAutoCos = useAutoSmooth ? Number(autoSmoothCos) : -2;

  const faceNormals = new Array(mesh.faces.length);
  const faceAreas = !flatShading ? new Float64Array(mesh.faces.length) : null;
  const faceCornerAngles = !flatShading ? new Array(mesh.faces.length) : null;

  for (let fi = 0; fi < mesh.faces.length; fi++) {
    const an = mesh.computeFaceAreaNormal(fi, _vA);
    const len = Math.hypot(an.x, an.y, an.z) || 1;
    const fn = [an.x / len, an.y / len, an.z / len];
    faceNormals[fi] = fn;
    if (faceAreas) faceAreas[fi] = len * 0.5;
    if (!flatShading) {
      const f = mesh.faces[fi];
      const kLen = f.length;
      const angles = new Float64Array(kLen);
      for (let i = 0; i < kLen; i++) {
        const pCurr = mesh.verts[f[i]];
        const pPrev = mesh.verts[f[(i - 1 + kLen) % kLen]];
        const pNext = mesh.verts[f[(i + 1) % kLen]];
        const ax = pPrev.x - pCurr.x, ay = pPrev.y - pCurr.y, az = pPrev.z - pCurr.z;
        const bx = pNext.x - pCurr.x, by = pNext.y - pCurr.y, bz = pNext.z - pCurr.z;
        const la = Math.hypot(ax, ay, az);
        const lb = Math.hypot(bx, by, bz);
        const ang = (la > 1e-12 && lb > 1e-12)
          ? Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (la * lb))))
          : 0;
        angles[i] = ang;
      }
      faceCornerAngles[fi] = angles;
    }
  }

  let hasAutoSharpEdges = false;
  const topoForNormals = !flatShading && (hasSharpCreases || useAutoSmooth) ? mesh.getTopology() : null;
  if (useAutoSmooth && topoForNormals) {
    for (let ei = 0; ei < topoForNormals.edges.length; ei++) {
      const e = topoForNormals.edges[ei];
      if (e.faces.length !== 2) continue;
      const n0 = faceNormals[e.faces[0]];
      const n1 = faceNormals[e.faces[1]];
      if (n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2] < effAutoCos) {
        hasAutoSharpEdges = true;
        break;
      }
    }
  }

  const useSplitNormals = !flatShading && (hasSharpCreases || hasAutoSharpEdges);
  const vertNormals = !flatShading && !useSplitNormals
    ? Array.from({ length: mesh.verts.length }, () => [0, 0, 0])
    : null;

  if (vertNormals) {
    for (let fi = 0; fi < mesh.faces.length; fi++) {
      const f = mesh.faces[fi];
      const fn = faceNormals[fi];
      const angles = faceCornerAngles[fi];
      for (let i = 0; i < f.length; i++) {
        const vn = vertNormals[f[i]];
        const ang = angles[i];
        vn[0] += fn[0] * ang; vn[1] += fn[1] * ang; vn[2] += fn[2] * ang;
      }
    }
    for (let i = 0; i < vertNormals.length; i++) {
      const vn = vertNormals[i];
      const l = Math.hypot(vn[0], vn[1], vn[2]);
      if (l > 1e-10) {
        vn[0] /= l; vn[1] /= l; vn[2] /= l;
      } else {
        vn[0] = 0; vn[1] = 1; vn[2] = 0;
      }
    }
  }

  // Si existen aristas con dureza >= creaseThreshold o quiebre > autoSmoothCos, agrupar abanicos de caras lisas por vértice
  const cornerNormals = useSplitNormals ? new Array(mesh.faces.length) : null;
  if (useSplitNormals) {
    const topo = topoForNormals;
    for (let fi = 0; fi < mesh.faces.length; fi++) {
      cornerNormals[fi] = new Array(mesh.faces[fi].length);
    }

    for (let vi = 0; vi < mesh.verts.length; vi++) {
      const incFaces = topo.vertFaces[vi];
      if (!incFaces || !incFaces.length) continue;
      if (incFaces.length === 1) {
        const fi = incFaces[0];
        const f = mesh.faces[fi];
        const n = faceNormals[fi];
        for (let k = 0; k < f.length; k++) {
          if (f[k] === vi) cornerNormals[fi][k] = n;
        }
        continue;
      }

      // Construir adyacencia suave entre caras incidentes a `vi` (caras mayores primero para fijar paredes planas)
      const incSet = new Set(incFaces);
      const orderedInc = hasAutoSharpEdges && faceAreas
        ? incFaces.slice().sort((a, b) => faceAreas[b] - faceAreas[a])
        : incFaces;
      const visited = new Set();
      for (let startIdx = 0; startIdx < orderedInc.length; startIdx++) {
        const seed = orderedInc[startIdx];
        if (visited.has(seed)) continue;
        const group = [];
        const queue = [seed];
        visited.add(seed);
        const seedFn = faceNormals[seed];
        let sx = 0, sy = 0, sz = 0;

        while (queue.length) {
          const curFi = queue.pop();
          group.push(curFi);
          const fCur = mesh.faces[curFi];
          const angs = faceCornerAngles[curFi];
          const fn = faceNormals[curFi];
          let weightSum = 0;
          for (let k = 0; k < fCur.length; k++) {
            if (fCur[k] === vi) weightSum += angs[k];
          }
          if (weightSum < 1e-8) weightSum = 1e-4;
          sx += fn[0] * weightSum; sy += fn[1] * weightSum; sz += fn[2] * weightSum;

          const gsLen = Math.hypot(sx, sy, sz) || 1;
          const gx = sx / gsLen, gy = sy / gsLen, gz = sz / gsLen;
          const fe = topo.faceEdges[curFi] || [];
          for (let eiIdx = 0; eiIdx < fe.length; eiIdx++) {
            const e = topo.edges[fe[eiIdx]];
            if (!e || (e.a !== vi && e.b !== vi)) continue;
            if (hasSharpCreases && mesh.getEdgeCrease(e.a, e.b) >= creaseThreshold) continue;
            for (let nfIdx = 0; nfIdx < e.faces.length; nfIdx++) {
              const nfi = e.faces[nfIdx];
              if (!incSet.has(nfi) || visited.has(nfi)) continue;
              if (hasAutoSharpEdges) {
                const fnNbr = faceNormals[nfi];
                if (fn[0] * fnNbr[0] + fn[1] * fnNbr[1] + fn[2] * fnNbr[2] < effAutoCos) continue;
                if (seedFn[0] * fnNbr[0] + seedFn[1] * fnNbr[1] + seedFn[2] * fnNbr[2] < 0.34) continue;
                if (gx * fnNbr[0] + gy * fnNbr[1] + gz * fnNbr[2] < 0.52) continue;
              }
              visited.add(nfi);
              queue.push(nfi);
            }
          }
        }

        const len = Math.hypot(sx, sy, sz);
        const gn = len > 1e-10 ? [sx / len, sy / len, sz / len] : faceNormals[seed];
        for (let gi = 0; gi < group.length; gi++) {
          const gfi = group[gi];
          const f = mesh.faces[gfi];
          for (let k = 0; k < f.length; k++) {
            if (f[k] === vi) cornerNormals[gfi][k] = gn;
          }
        }
      }
    }
  }

  const cornerCache = new Map();
  const emitCorner = (vi, uv, nrm) => {
    if (!flatShading) {
      const uq = Math.round(uv[0] * 10000);
      const vq = Math.round(uv[1] * 10000);
      const key = useSplitNormals
        ? `${vi}_${uq}_${vq}_${Math.round(nrm[0] * 1000)}_${Math.round(nrm[1] * 1000)}_${Math.round(nrm[2] * 1000)}`
        : `${vi}_${uq}_${vq}`;
      const existing = cornerCache.get(key);
      if (existing !== undefined) return existing;
      const idx = (positions.length / 3) | 0;
      const p = mesh.verts[vi];
      positions.push(p.x, p.y, p.z);
      normals.push(nrm[0], nrm[1], nrm[2]);
      uvs.push(uv[0], uv[1]);
      cornerCache.set(key, idx);
      return idx;
    }
    const idx = (positions.length / 3) | 0;
    const p = mesh.verts[vi];
    positions.push(p.x, p.y, p.z);
    normals.push(nrm[0], nrm[1], nrm[2]);
    uvs.push(uv[0], uv[1]);
    return idx;
  };

  const emitCustomVertex = (x, y, z, uv, nrm) => {
    const idx = (positions.length / 3) | 0;
    positions.push(x, y, z);
    normals.push(nrm[0], nrm[1], nrm[2]);
    uvs.push(uv[0], uv[1]);
    return idx;
  };

  const triAlignScore = (a, b, c, refN) => {
    const e1x = b.x - a.x, e1y = b.y - a.y, e1z = b.z - a.z;
    const e2x = c.x - a.x, e2y = c.y - a.y, e2z = c.z - a.z;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-10) return -1;
    return (nx * refN[0] + ny * refN[1] + nz * refN[2]) / l;
  };

  for (let fi = 0; fi < mesh.faces.length; fi++) {
    const f = mesh.faces[fi];
    if (!f || f.length < 3) continue;
    const fUv = mesh.faceUvs[fi] || f.map(() => [0, 0]);
    const fn = faceNormals[fi];

    const cornerIndices = new Array(f.length);
    for (let i = 0; i < f.length; i++) {
      const vi = f[i];
      const nrm = flatShading ? fn : (useSplitNormals ? (cornerNormals[fi][i] || fn) : vertNormals[vi]);
      cornerIndices[i] = emitCorner(vi, fUv[i] || [0, 0], nrm);
    }

    if (f.length === 3) {
      indices.push(cornerIndices[0], cornerIndices[1], cornerIndices[2]);
    } else if (f.length === 4) {
      const p0 = mesh.verts[f[0]], p1 = mesh.verts[f[1]], p2 = mesh.verts[f[2]], p3 = mesh.verts[f[3]];
      const s02 = Math.min(triAlignScore(p0, p1, p2, fn), triAlignScore(p0, p2, p3, fn));
      const s13 = Math.min(triAlignScore(p1, p2, p3, fn), triAlignScore(p1, p3, p0, fn));
      // Mantener la diagonal 0-2 consistente al mover aristas y solo alternar a 1-3 si el quad se vuelve cóncavo/invertido
      if (s02 < 0.1 && s13 > s02 + 0.15) {
        indices.push(
          cornerIndices[1], cornerIndices[2], cornerIndices[3],
          cornerIndices[1], cornerIndices[3], cornerIndices[0]
        );
      } else {
        indices.push(
          cornerIndices[0], cornerIndices[1], cornerIndices[2],
          cornerIndices[0], cornerIndices[2], cornerIndices[3]
        );
      }
    } else {
      // N-gon (>= 5 vértices): triangulación por ear-clipping en plano local reutilizando esquinas (sin picos de centroide)
      const n = f.length;
      const pts = f.map((vi) => mesh.verts[vi]);
      const p0 = pts[0];
      let bestUx = 0, bestUy = 0, bestUz = 0, bestSq = -1;
      for (let i = 1; i < n; i++) {
        const rx = pts[i].x - p0.x, ry = pts[i].y - p0.y, rz = pts[i].z - p0.z;
        const dot = rx * fn[0] + ry * fn[1] + rz * fn[2];
        const px = rx - dot * fn[0], py = ry - dot * fn[1], pz = rz - dot * fn[2];
        const sq = px * px + py * py + pz * pz;
        if (sq > bestSq) { bestSq = sq; bestUx = px; bestUy = py; bestUz = pz; }
      }
      let earClipped = false;
      if (bestSq > 1e-14) {
        const uLen = Math.sqrt(bestSq);
        const ux = bestUx / uLen, uy = bestUy / uLen, uz = bestUz / uLen;
        const vx = fn[1] * uz - fn[2] * uy;
        const vy = fn[2] * ux - fn[0] * uz;
        const vz = fn[0] * uy - fn[1] * ux;
        const pts2D = new Array(n);
        let signedArea = 0;
        for (let i = 0; i < n; i++) {
          const rx = pts[i].x - p0.x, ry = pts[i].y - p0.y, rz = pts[i].z - p0.z;
          pts2D[i] = { x: rx * ux + ry * uy + rz * uz, y: rx * vx + ry * vy + rz * vz };
        }
        for (let i = 0; i < n; i++) {
          const a = pts2D[i], b = pts2D[(i + 1) % n];
          signedArea += a.x * b.y - b.x * a.y;
        }
        const flipSign = signedArea < 0 ? -1 : 1;
        if (Math.abs(signedArea) > 1e-12) {
          const ring = Array.from({ length: n }, (_, idx) => idx);
          const cross2D = (a, b, c) => ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * flipSign;
          let guard = n * n + 8;
          while (ring.length > 3 && guard-- > 0) {
            let bestEarIdx = -1;
            let bestEarScore = -Infinity;
            const m = ring.length;
            if (m === 4) {
              const [r0, r1, r2, r3] = ring;
              const d02A = triAlignScore(pts[r0], pts[r1], pts[r2], fn);
              const d02B = triAlignScore(pts[r0], pts[r2], pts[r3], fn);
              const d13A = triAlignScore(pts[r1], pts[r2], pts[r3], fn);
              const d13B = triAlignScore(pts[r1], pts[r3], pts[r0], fn);
              const s02 = Math.min(d02A, d02B);
              const s13 = Math.min(d13A, d13B);
              // Verificar además calidad de forma si ambas diagonales alinean bien
              const shapeOf = (ia, ib, ic) => {
                const pa = pts[ia], pb = pts[ib], pc = pts[ic];
                const e1x = pb.x - pa.x, e1y = pb.y - pa.y, e1z = pb.z - pa.z;
                const e2x = pc.x - pa.x, e2y = pc.y - pa.y, e2z = pc.z - pa.z;
                const e3x = pc.x - pb.x, e3y = pc.y - pb.y, e3z = pc.z - pb.z;
                const area3 = Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
                const sumSq3 = (e1x * e1x + e1y * e1y + e1z * e1z) + (e2x * e2x + e2y * e2y + e2z * e2z) + (e3x * e3x + e3y * e3y + e3z * e3z);
                return area3 / (sumSq3 || 1e-12);
              };
              const q02 = (s02 < 0.75 ? s02 - 1.5 : s02) + Math.min(shapeOf(r0, r1, r2), shapeOf(r0, r2, r3)) * 0.8;
              const q13 = (s13 < 0.75 ? s13 - 1.5 : s13) + Math.min(shapeOf(r1, r2, r3), shapeOf(r1, r3, r0)) * 0.8;
              const p02A = pts2D[r0], p02B = pts2D[r1], p02C = pts2D[r2], p02D = pts2D[r3];
              const ok02 = cross2D(p02A, p02B, p02C) > 1e-12 && cross2D(p02A, p02C, p02D) > 1e-12;
              const ok13 = cross2D(p02B, p02C, p02D) > 1e-12 && cross2D(p02B, p02D, p02A) > 1e-12;
              if (ok02 && (!ok13 || q02 >= q13)) {
                indices.push(cornerIndices[r0], cornerIndices[r1], cornerIndices[r2], cornerIndices[r0], cornerIndices[r2], cornerIndices[r3]);
                ring.length = 0;
                earClipped = true;
                break;
              } else if (ok13) {
                indices.push(cornerIndices[r1], cornerIndices[r2], cornerIndices[r3], cornerIndices[r1], cornerIndices[r3], cornerIndices[r0]);
                ring.length = 0;
                earClipped = true;
                break;
              }
            }
            for (let i = 0; i < m; i++) {
              const prev = ring[(i - 1 + m) % m];
              const curr = ring[i];
              const next = ring[(i + 1) % m];
              const a = pts2D[prev], b = pts2D[curr], c = pts2D[next];
              const area2 = cross2D(a, b, c);
              if (area2 <= 1e-12) continue;
              let hasInside = false;
              for (let j = 0; j < m; j++) {
                const idx = ring[j];
                if (idx === prev || idx === curr || idx === next) continue;
                const q = pts2D[idx];
                if (cross2D(a, b, q) >= -1e-11 && cross2D(b, c, q) >= -1e-11 && cross2D(c, a, q) >= -1e-11) {
                  hasInside = true;
                  break;
                }
              }
              if (hasInside) continue;
              const align = triAlignScore(pts[prev], pts[curr], pts[next], fn);
              const pa = pts[prev], pb = pts[curr], pc = pts[next];
              const e1x = pb.x - pa.x, e1y = pb.y - pa.y, e1z = pb.z - pa.z;
              const e2x = pc.x - pa.x, e2y = pc.y - pa.y, e2z = pc.z - pa.z;
              const e3x = pc.x - pb.x, e3y = pc.y - pb.y, e3z = pc.z - pb.z;
              const area3 = Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
              const sumSq3 = (e1x * e1x + e1y * e1y + e1z * e1z) + (e2x * e2x + e2y * e2y + e2z * e2z) + (e3x * e3x + e3y * e3y + e3z * e3z);
              const shape = area3 / (sumSq3 || 1e-12);
              const earScore = (align < 0.75 ? align - 1.5 : align) + shape * 1.4;
              if (earScore > bestEarScore) {
                bestEarScore = earScore;
                bestEarIdx = i;
              }
            }
            if (bestEarIdx < 0) break;
            const prev = ring[(bestEarIdx - 1 + m) % m];
            const curr = ring[bestEarIdx];
            const next = ring[(bestEarIdx + 1) % m];
            indices.push(cornerIndices[prev], cornerIndices[curr], cornerIndices[next]);
            ring.splice(bestEarIdx, 1);
          }
          if (ring.length === 0) {
            earClipped = true;
          } else if (ring.length === 3) {
            indices.push(cornerIndices[ring[0]], cornerIndices[ring[1]], cornerIndices[ring[2]]);
            earClipped = true;
          } else if (ring.length > 3) {
            for (let i = 1; i + 1 < ring.length; i++) {
              indices.push(cornerIndices[ring[0]], cornerIndices[ring[i]], cornerIndices[ring[i + 1]]);
            }
            earClipped = true;
          }
        }
      }
      if (!earClipped) {
        for (let i = 1; i + 1 < n; i++) {
          indices.push(cornerIndices[0], cornerIndices[i], cornerIndices[i + 1]);
        }
      }
    }
  }

  if (!positions.length) {
    positions.push(0, 0, 0, 0, 0, 0, 0, 0, 0);
    normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    uvs.push(0, 0, 0, 0, 0, 0);
    indices.push(0, 1, 2);
  }

  geo.setAttribute('position', new Float32Array(positions), 3);
  geo.setAttribute('normal', new Float32Array(normals), 3);
  geo.setAttribute('uv', new Float32Array(uvs), 2);
  geo.setIndex(indices);
  return geo;
}

