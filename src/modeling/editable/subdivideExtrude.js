import { Vec3 } from "../../math/Vec3.js";
import { _vA, edgeKey, directedKey } from "./mathHelpers.js";

export function subdivideSelectionImpl(mesh, mode, selection, cuts = 1) {
  const nCuts = Math.max(1, Math.min(4, cuts | 0));
  const topo = mesh.getTopology();
  const { edges, edgeMap } = topo;

  const targetFaces = new Set();
  const targetEdges = new Set();

  if (mode === 'face') {
    if (selection && selection.size) {
      for (const fi of selection) {
        if (fi >= 0 && fi < mesh.faces.length) targetFaces.add(fi);
      }
    } else {
      for (let fi = 0; fi < mesh.faces.length; fi++) targetFaces.add(fi);
    }
    for (const fi of targetFaces) {
      const fe = topo.faceEdges[fi] || [];
      for (let i = 0; i < fe.length; i++) targetEdges.add(fe[i]);
    }
  } else if (mode === 'edge') {
    if (selection && selection.size) {
      for (const ei of selection) {
        if (ei >= 0 && ei < edges.length) targetEdges.add(ei);
      }
    } else {
      for (let fi = 0; fi < mesh.faces.length; fi++) targetFaces.add(fi);
      for (let ei = 0; ei < edges.length; ei++) targetEdges.add(ei);
    }
  } else {
    // mode === 'vertex'
    const vSel = selection || new Set();
    if (vSel.size >= 2) {
      for (let ei = 0; ei < edges.length; ei++) {
        if (vSel.has(edges[ei].a) && vSel.has(edges[ei].b)) targetEdges.add(ei);
      }
    }
    if (!targetEdges.size) {
      for (let fi = 0; fi < mesh.faces.length; fi++) targetFaces.add(fi);
      for (let ei = 0; ei < edges.length; ei++) targetEdges.add(ei);
    }
  }

  if (!targetFaces.size && !targetEdges.size) {
    return { changed: false, selected: new Set() };
  }

  // Si en modo arista una cara tiene todas sus aristas seleccionadas, subdividir la cara completa
  if (mode === 'edge' && !targetFaces.size) {
    for (let fi = 0; fi < mesh.faces.length; fi++) {
      const fe = topo.faceEdges[fi];
      if (fe && fe.length && fe.every((ei) => targetEdges.has(ei))) {
        targetFaces.add(fi);
      }
    }
  }

  // Crear los vértices de corte a lo largo de cada arista objetivo (ordenados lo -> hi)
  const edgeSplits = new Map(); // edgeKey -> number[] (vértices internos de corte)
  for (const ei of targetEdges) {
    const e = edges[ei];
    const va = mesh.verts[e.a];
    const vb = mesh.verts[e.b];
    const mids = [];
    for (let k = 1; k <= nCuts; k++) {
      const t = k / (nCuts + 1);
      const vi = mesh.verts.length;
      mesh.verts.push({
        x: va.x + (vb.x - va.x) * t,
        y: va.y + (vb.y - va.y) * t,
        z: va.z + (vb.z - va.z) * t,
      });
      mids.push(vi);
    }
    edgeSplits.set(e.key, mids);
  }

  const getEdgeChain = (a, b) => {
    const mids = edgeSplits.get(edgeKey(a, b));
    if (!mids || !mids.length) return [];
    return a < b ? mids : mids.slice().reverse();
  };

  const nextFaces = [];
  const nextFaceUvs = [];
  const newSelectedFaces = new Set();
  const newSelectedEdgesKeys = new Set();
  const newSelectedVerts = new Set();

  for (const arr of edgeSplits.values()) {
    for (let i = 0; i < arr.length; i++) newSelectedVerts.add(arr[i]);
  }

  const N = nCuts + 1;

  for (let fi = 0; fi < mesh.faces.length; fi++) {
    const f = mesh.faces[fi];
    const fUv = mesh.faceUvs[fi] || f.map(() => [0, 0]);
    const fe = topo.faceEdges[fi] || [];

    if (targetFaces.has(fi)) {
      if (f.length === 4) {
        const [v0, v1, v2, v3] = f;
        const top = [v0, ...getEdgeChain(v0, v1), v1]; // i=0..N de v0 -> v1
        const bottom = [v3, ...getEdgeChain(v3, v2), v2]; // i=0..N de v3 -> v2
        const left = [v0, ...getEdgeChain(v0, v3), v3]; // j=0..N de v0 -> v3
        const right = [v1, ...getEdgeChain(v1, v2), v2]; // j=0..N de v1 -> v2

        const hasQuadCorners = new Set([v0, v1, v2, v3]).size === 4;
        const validSides =
          hasQuadCorners &&
          top.length === N + 1 &&
          bottom.length === N + 1 &&
          left.length === N + 1 &&
          right.length === N + 1;

        if (validSides) {
          // Subdivisión en rejilla N x N para quads
          const [uv0, uv1, uv2, uv3] = fUv;
          const grid = Array.from({ length: N + 1 }, () => new Int32Array(N + 1).fill(-1));
          const gridUv = Array.from({ length: N + 1 }, () => new Array(N + 1));

          for (let j = 0; j <= N; j++) {
            const vFrac = j / N;
            for (let i = 0; i <= N; i++) {
              const uFrac = i / N;
              const u = (1 - uFrac) * (1 - vFrac) * uv0[0] + uFrac * (1 - vFrac) * uv1[0] + uFrac * vFrac * uv2[0] + (1 - uFrac) * vFrac * uv3[0];
              const v = (1 - uFrac) * (1 - vFrac) * uv0[1] + uFrac * (1 - vFrac) * uv1[1] + uFrac * vFrac * uv2[1] + (1 - uFrac) * vFrac * uv3[1];
              gridUv[j][i] = [u, v];

              if (j === 0) grid[j][i] = top[i];
              else if (j === N) grid[j][i] = bottom[i];
              else if (i === 0) grid[j][i] = left[j];
              else if (i === N) grid[j][i] = right[j];
              else {
                const p0 = mesh.verts[v0], p1 = mesh.verts[v1], p2 = mesh.verts[v2], p3 = mesh.verts[v3];
                const vi = mesh.verts.length;
                mesh.verts.push({
                  x: (1 - uFrac) * (1 - vFrac) * p0.x + uFrac * (1 - vFrac) * p1.x + uFrac * vFrac * p2.x + (1 - uFrac) * vFrac * p3.x,
                  y: (1 - uFrac) * (1 - vFrac) * p0.y + uFrac * (1 - vFrac) * p1.y + uFrac * vFrac * p2.y + (1 - uFrac) * vFrac * p3.y,
                  z: (1 - uFrac) * (1 - vFrac) * p0.z + uFrac * (1 - vFrac) * p1.z + uFrac * vFrac * p2.z + (1 - uFrac) * vFrac * p3.z,
                });
                grid[j][i] = vi;
                newSelectedVerts.add(vi);
              }
            }
          }

          for (let j = 0; j < N; j++) {
            for (let i = 0; i < N; i++) {
              const qa = grid[j][i], qb = grid[j][i + 1], qc = grid[j + 1][i + 1], qd = grid[j + 1][i];
              if (qa < 0 || qb < 0 || qc < 0 || qd < 0) continue;
              const qIdx = nextFaces.length;
              nextFaces.push([qa, qb, qc, qd]);
              nextFaceUvs.push([gridUv[j][i], gridUv[j][i + 1], gridUv[j + 1][i + 1], gridUv[j + 1][i]]);
              newSelectedFaces.add(qIdx);
            }
          }
          continue;
        }
      }

      // Polígono no-quad (triángulo, N-gon o quad irregular):
      // Respetar siempre los cortes existentes en edgeSplits sin sobrescribirlos
      const k = f.length;
      if (k < 3) continue;

      let cx = 0, cy = 0, cz = 0, cu = 0, cv = 0;
      for (let i = 0; i < k; i++) {
        const p = mesh.verts[f[i]];
        const uv = fUv[i] || [0, 0];
        cx += p.x; cy += p.y; cz += p.z;
        cu += uv[0]; cv += uv[1];
      }
      const fc = mesh.verts.length;
      mesh.verts.push({ x: cx / k, y: cy / k, z: cz / k });
      newSelectedVerts.add(fc);
      const fcUv = [cu / k, cv / k];

      if (nCuts === 1) {
        const mids = new Array(k);
        const midUvs = new Array(k);
        let allMidReady = true;
        for (let i = 0; i < k; i++) {
          const a = f[i], b = f[(i + 1) % k];
          const chain = getEdgeChain(a, b);
          if (chain.length !== 1) {
            allMidReady = false;
            break;
          }
          mids[i] = chain[0];
          const uvA = fUv[i] || [0, 0];
          const uvB = fUv[(i + 1) % k] || [0, 0];
          midUvs[i] = [(uvA[0] + uvB[0]) * 0.5, (uvA[1] + uvB[1]) * 0.5];
        }
        if (allMidReady) {
          for (let i = 0; i < k; i++) {
            const prev = (i - 1 + k) % k;
            const uvCorner = (fUv[i] || [0, 0]).slice();
            const qIdx = nextFaces.length;
            nextFaces.push([f[i], mids[i], fc, mids[prev]]);
            nextFaceUvs.push([uvCorner, midUvs[i].slice(), fcUv.slice(), midUvs[prev].slice()]);
            newSelectedFaces.add(qIdx);
          }
          continue;
        }
      }

      // Subdivisión concéntrica conforme al borde para nCuts >= 2 (o cadenas mixtas)
      const boundary = [];
      const boundaryUv = [];
      for (let i = 0; i < k; i++) {
        const a = f[i];
        const b = f[(i + 1) % k];
        const uvA = fUv[i] || [0, 0];
        const uvB = fUv[(i + 1) % k] || [0, 0];
        boundary.push(a);
        boundaryUv.push(uvA.slice());
        const chain = getEdgeChain(a, b);
        for (let s = 0; s < chain.length; s++) {
          const frac = (s + 1) / (chain.length + 1);
          boundary.push(chain[s]);
          boundaryUv.push([uvA[0] + (uvB[0] - uvA[0]) * frac, uvA[1] + (uvB[1] - uvA[1]) * frac]);
        }
      }

      const M = boundary.length;
      if (M < 3) continue;

      const fcPos = mesh.verts[fc];
      const rings = [boundary];
      const ringsUv = [boundaryUv];

      for (let step = 1; step <= nCuts; step++) {
        const alpha = step / (nCuts + 1);
        const invAlpha = 1 - alpha;
        const rVerts = new Array(M);
        const rUvs = new Array(M);
        for (let m = 0; m < M; m++) {
          const bp = mesh.verts[boundary[m]];
          const buv = boundaryUv[m];
          const nvi = mesh.verts.length;
          mesh.verts.push({
            x: bp.x * invAlpha + fcPos.x * alpha,
            y: bp.y * invAlpha + fcPos.y * alpha,
            z: bp.z * invAlpha + fcPos.z * alpha,
          });
          rVerts[m] = nvi;
          rUvs[m] = [buv[0] * invAlpha + fcUv[0] * alpha, buv[1] * invAlpha + fcUv[1] * alpha];
          newSelectedVerts.add(nvi);
        }
        rings.push(rVerts);
        ringsUv.push(rUvs);
      }

      // Anillos de quads entre anillos concéntricos
      for (let r = 0; r < rings.length - 1; r++) {
        const rOut = rings[r];
        const rIn = rings[r + 1];
        const uvOut = ringsUv[r];
        const uvIn = ringsUv[r + 1];
        for (let m = 0; m < M; m++) {
          const mNext = (m + 1) % M;
          const a = rOut[m], b = rOut[mNext], c = rIn[mNext], d = rIn[m];
          if (new Set([a, b, c, d]).size < 3) continue;
          const qIdx = nextFaces.length;
          nextFaces.push([a, b, c, d]);
          nextFaceUvs.push([uvOut[m].slice(), uvOut[mNext].slice(), uvIn[mNext].slice(), uvIn[m].slice()]);
          newSelectedFaces.add(qIdx);
        }
      }

      // Abanico central hacia fc
      const inner = rings[rings.length - 1];
      const innerUv = ringsUv[ringsUv.length - 1];
      for (let m = 0; m < M; m++) {
        const mNext = (m + 1) % M;
        const a = inner[m], b = inner[mNext];
        if (a === b || a === fc || b === fc) continue;
        const qIdx = nextFaces.length;
        nextFaces.push([a, b, fc]);
        nextFaceUvs.push([innerUv[m].slice(), innerUv[mNext].slice(), fcUv.slice()]);
        newSelectedFaces.add(qIdx);
      }
      continue;
    }

    // En modo arista: si un quad tiene exactamente 2 aristas opuestas seleccionadas, cortar en tiras (loop/ring cut)
    if (mode === 'edge' && f.length === 4) {
      const s0 = targetEdges.has(fe[0]);
      const s1 = targetEdges.has(fe[1]);
      const s2 = targetEdges.has(fe[2]);
      const s3 = targetEdges.has(fe[3]);
      if (s0 && s2 && !s1 && !s3) {
        const top = [f[0], ...getEdgeChain(f[0], f[1]), f[1]];
        const bot = [f[3], ...getEdgeChain(f[3], f[2]), f[2]];
        for (let i = 0; i < N; i++) {
          const t0 = i / N, t1 = (i + 1) / N;
          const uvA = [fUv[0][0] + (fUv[1][0] - fUv[0][0]) * t0, fUv[0][1] + (fUv[1][1] - fUv[0][1]) * t0];
          const uvB = [fUv[0][0] + (fUv[1][0] - fUv[0][0]) * t1, fUv[0][1] + (fUv[1][1] - fUv[0][1]) * t1];
          const uvC = [fUv[3][0] + (fUv[2][0] - fUv[3][0]) * t1, fUv[3][1] + (fUv[2][1] - fUv[3][1]) * t1];
          const uvD = [fUv[3][0] + (fUv[2][0] - fUv[3][0]) * t0, fUv[3][1] + (fUv[2][1] - fUv[3][1]) * t0];
          nextFaces.push([top[i], top[i + 1], bot[i + 1], bot[i]]);
          nextFaceUvs.push([uvA, uvB, uvC, uvD]);
          if (i > 0) newSelectedEdgesKeys.add(edgeKey(top[i], bot[i]));
        }
        continue;
      }
      if (s1 && s3 && !s0 && !s2) {
        const right = [f[1], ...getEdgeChain(f[1], f[2]), f[2]];
        const left = [f[0], ...getEdgeChain(f[0], f[3]), f[3]];
        for (let j = 0; j < N; j++) {
          const t0 = j / N, t1 = (j + 1) / N;
          const uvA = [fUv[0][0] + (fUv[3][0] - fUv[0][0]) * t0, fUv[0][1] + (fUv[3][1] - fUv[0][1]) * t0];
          const uvB = [fUv[1][0] + (fUv[2][0] - fUv[1][0]) * t0, fUv[1][1] + (fUv[2][1] - fUv[1][1]) * t0];
          const uvC = [fUv[1][0] + (fUv[2][0] - fUv[1][0]) * t1, fUv[1][1] + (fUv[2][1] - fUv[1][1]) * t1];
          const uvD = [fUv[0][0] + (fUv[3][0] - fUv[0][0]) * t1, fUv[0][1] + (fUv[3][1] - fUv[0][1]) * t1];
          nextFaces.push([left[j], right[j], right[j + 1], left[j + 1]]);
          nextFaceUvs.push([uvA, uvB, uvC, uvD]);
          if (j > 0) newSelectedEdgesKeys.add(edgeKey(left[j], right[j]));
        }
        continue;
      }
    }

    // Cara no seleccionada (o parcialmente dividida): insertar los vértices de corte de sus aristas vecinas para no crear grietas
    const ring = [];
    const ringUv = [];
    for (let i = 0; i < f.length; i++) {
      const a = f[i];
      const b = f[(i + 1) % f.length];
      const uvA = fUv[i] || [0, 0];
      const uvB = fUv[(i + 1) % f.length] || [0, 0];
      ring.push(a);
      ringUv.push(uvA.slice());
      const chain = getEdgeChain(a, b);
      for (let k = 0; k < chain.length; k++) {
        const t = (k + 1) / (chain.length + 1);
        ring.push(chain[k]);
        ringUv.push([uvA[0] + (uvB[0] - uvA[0]) * t, uvA[1] + (uvB[1] - uvA[1]) * t]);
      }
    }
    nextFaces.push(ring);
    nextFaceUvs.push(ringUv);
  }

  // Actualizar aristas sueltas si alguna se dividió
  const nextLoose = [];
  for (let li = 0; li < mesh.looseEdges.length; li++) {
    const [a, b] = mesh.looseEdges[li];
    const chain = getEdgeChain(a, b);
    if (!chain.length) {
      nextLoose.push([a, b]);
    } else {
      const full = [a, ...chain, b];
      for (let i = 0; i < full.length - 1; i++) {
        nextLoose.push([full[i], full[i + 1]]);
        newSelectedEdgesKeys.add(edgeKey(full[i], full[i + 1]));
      }
    }
  }

  // Recolectar aristas seleccionadas tras subdividir
  for (const ei of targetEdges) {
    const e = edges[ei];
    const chain = getEdgeChain(e.a, e.b);
    const full = [e.a, ...chain, e.b];
    for (let i = 0; i < full.length - 1; i++) {
      newSelectedEdgesKeys.add(edgeKey(full[i], full[i + 1]));
    }
  }

  // Propagar y dividir dureza (crease) en aristas divididas
  for (const [k, chain] of edgeSplits.entries()) {
    const w = mesh.creases.get(k);
    if (!w) continue;
    const sep = k.indexOf('_');
    const a = Number(k.slice(0, sep));
    const b = Number(k.slice(sep + 1));
    mesh.creases.delete(k);
    const full = [a, ...chain, b];
    for (let i = 0; i < full.length - 1; i++) {
      mesh.creases.set(edgeKey(full[i], full[i + 1]), w);
    }
  }

  mesh.faces = nextFaces;
  mesh.faceUvs = nextFaceUvs;
  mesh.looseEdges = nextLoose;
  mesh.invalidateTopology();

  if (mode === 'face') {
    return { changed: true, selected: newSelectedFaces };
  }
  if (mode === 'edge') {
    const nextTopo = mesh.getTopology();
    const edgeSel = new Set();
    for (const k of newSelectedEdgesKeys) {
      const ei = nextTopo.edgeMap.get(k);
      if (ei !== undefined) edgeSel.add(ei);
    }
    return { changed: true, selected: edgeSel };
  }
  return { changed: true, selected: newSelectedVerts };
}

/**
 * Extruye las caras, aristas o vértices seleccionados a lo largo de la normal (o desplazamiento).
 */
export function extrudeSelectionImpl(mesh, mode, selection, distance = 0.06) {
  if (!selection || !selection.size) return { changed: false, selected: new Set() };

  if (mode === 'face') {
    const selFaces = new Set();
    for (const fi of selection) {
      if (fi >= 0 && fi < mesh.faces.length) selFaces.add(fi);
    }
    if (!selFaces.size) return { changed: false, selected: new Set() };

    // Half-edges de caras seleccionadas
    const halfEdgeOwner = new Map();
    const selVerts = new Set();
    const avgN = new Vec3();
    const vNormals = new Map();

    for (const fi of selFaces) {
      const f = mesh.faces[fi];
      const fn = mesh.computeFaceNormal(fi, _vA);
      avgN.add(fn);
      for (let i = 0; i < f.length; i++) {
        const u = f[i];
        const v = f[(i + 1) % f.length];
        selVerts.add(u);
        let vn = vNormals.get(u);
        if (!vn) { vn = new Vec3(); vNormals.set(u, vn); }
        vn.add(fn);
        halfEdgeOwner.set(directedKey(u, v), { fi, i, u, v });
      }
    }

    const avgLen = avgN.length();
    const useRegionDir = avgLen > 0.25 * Math.max(1, selFaces.size * 0.35);
    if (useRegionDir) avgN.multiplyScalar(1 / avgLen);

    // Clonar vértices para la tapa extruida
    const vertCopy = new Map();
    for (const vi of selVerts) {
      const src = mesh.verts[vi];
      let dir = avgN;
      if (!useRegionDir) {
        const vn = vNormals.get(vi);
        dir = vn ? vn.clone() : new Vec3(0, 1, 0);
        if (dir.lengthSq() < 1e-8) dir.set(0, 1, 0);
        else dir.normalize();
      }
      const nv = mesh.verts.length;
      mesh.verts.push({
        x: src.x + dir.x * distance,
        y: src.y + dir.y * distance,
        z: src.z + dir.z * distance,
      });
      vertCopy.set(vi, nv);
    }

    // Paredes laterales para cada borde exterior de la región seleccionada
    const sideFaces = [];
    const sideUvs = [];
    for (const info of halfEdgeOwner.values()) {
      if (halfEdgeOwner.has(directedKey(info.v, info.u))) continue; // borde interno entre 2 caras seleccionadas
      const uNew = vertCopy.get(info.u);
      const vNew = vertCopy.get(info.v);
      if (uNew === undefined || vNew === undefined || info.u === info.v) continue;
      const origFace = mesh.faces[info.fi];
      const fUv = mesh.faceUvs[info.fi] || [];
      const uvU = fUv[info.i] || [0, 0];
      const uvV = fUv[(info.i + 1) % origFace.length] || [1, 0];
      sideFaces.push([info.u, info.v, vNew, uNew]);
      sideUvs.push([uvU.slice(), uvV.slice(), [uvV[0], uvV[1] + 0.5], [uvU[0], uvU[1] + 0.5]]);
    }

    // Reemplazar vértices de las caras seleccionadas por las copias extruidas
    for (const fi of selFaces) {
      const f = mesh.faces[fi];
      for (let i = 0; i < f.length; i++) {
        const mapped = vertCopy.get(f[i]);
        if (mapped !== undefined) f[i] = mapped;
      }
    }

    while (mesh.faceUvs.length < mesh.faces.length) {
      mesh.faceUvs.push(mesh.faces[mesh.faceUvs.length].map(() => [0, 0]));
    }
    for (let i = 0; i < sideFaces.length; i++) {
      mesh.faces.push(sideFaces[i]);
      mesh.faceUvs.push(sideUvs[i]);
    }

    mesh.pruneUnusedVertices();
    mesh.invalidateTopology();
    return { changed: true, selected: selFaces };
  }

  if (mode === 'edge') {
    const topo = mesh.getTopology();
    const selEdges = [];
    const vertSet = new Set();
    for (const ei of selection) {
      const e = topo.edges[ei];
      if (e) {
        selEdges.push(e);
        vertSet.add(e.a);
        vertSet.add(e.b);
      }
    }
    if (!selEdges.length) return { changed: false, selected: new Set() };

    const vertCopy = new Map();
    for (const vi of vertSet) {
      const src = mesh.verts[vi];
      const nrm = mesh.computeVertexNormal(vi, _vA);
      const nv = mesh.verts.length;
      mesh.verts.push({
        x: src.x + nrm.x * distance,
        y: src.y + nrm.y * distance,
        z: src.z + nrm.z * distance,
      });
      vertCopy.set(vi, nv);
    }

    const newEdgeKeys = [];
    for (let i = 0; i < selEdges.length; i++) {
      const e = selEdges[i];
      let u = e.a;
      let v = e.b;
      // Respetar orientación opuesta si tiene exactamente 1 cara incidente (borde abierto)
      if (e.faces.length === 1) {
        const f = mesh.faces[e.faces[0]];
        for (let k = 0; k < f.length; k++) {
          if (f[k] === e.a && f[(k + 1) % f.length] === e.b) {
            u = e.b;
            v = e.a;
            break;
          }
        }
      }
      const uNew = vertCopy.get(u);
      const vNew = vertCopy.get(v);
      mesh.faces.push([u, v, vNew, uNew]);
      mesh.faceUvs.push([[0, 0], [1, 0], [1, 1], [0, 1]]);
      newEdgeKeys.push(edgeKey(uNew, vNew));
    }

    mesh.invalidateTopology();
    const nextTopo = mesh.getTopology();
    const nextSel = new Set();
    for (let i = 0; i < newEdgeKeys.length; i++) {
      const ei = nextTopo.edgeMap.get(newEdgeKeys[i]);
      if (ei !== undefined) nextSel.add(ei);
    }
    return { changed: true, selected: nextSel };
  }

  // mode === 'vertex'
  const selVerts = [];
  for (const vi of selection) {
    if (vi >= 0 && vi < mesh.verts.length) selVerts.push(vi);
  }
  if (!selVerts.length) return { changed: false, selected: new Set() };

  const nextVerts = new Set();
  const copyMap = new Map();
  for (let i = 0; i < selVerts.length; i++) {
    const vi = selVerts[i];
    const src = mesh.verts[vi];
    const nrm = mesh.computeVertexNormal(vi, _vA);
    const nv = mesh.verts.length;
    mesh.verts.push({
      x: src.x + nrm.x * distance,
      y: src.y + nrm.y * distance,
      z: src.z + nrm.z * distance,
    });
    copyMap.set(vi, nv);
    nextVerts.add(nv);
  }
  // Si dos vértices seleccionados formaban una arista, crear también cara puente
  const topo = mesh.getTopology();
  const bridgedVerts = new Set();
  for (let i = 0; i < topo.edges.length; i++) {
    const e = topo.edges[i];
    if (copyMap.has(e.a) && copyMap.has(e.b)) {
      const aNew = copyMap.get(e.a);
      const bNew = copyMap.get(e.b);
      mesh.faces.push([e.a, e.b, bNew, aNew]);
      mesh.faceUvs.push([[0, 0], [1, 0], [1, 1], [0, 1]]);
      bridgedVerts.add(e.a);
      bridgedVerts.add(e.b);
    }
  }
  for (const [vi, nv] of copyMap.entries()) {
    if (!bridgedVerts.has(vi)) {
      mesh.looseEdges.push([vi, nv]);
    }
  }

  mesh.invalidateTopology();
  return { changed: true, selected: nextVerts };
}

/**
 * Elimina las caras, aristas o vértices seleccionados manteniendo la malla válida.
 */
export function deleteSelectionImpl(mesh, mode, selection) {
  if (!selection || !selection.size) return { changed: false, selected: new Set() };

  const removeFaces = new Set();
  if (mode === 'face') {
    for (const fi of selection) removeFaces.add(fi);
  } else if (mode === 'edge') {
    const edges = mesh.getEdges();
    const removeLooseKeys = new Set();
    for (const ei of selection) {
      const e = edges[ei];
      if (!e) continue;
      removeLooseKeys.add(e.key);
      for (let i = 0; i < e.faces.length; i++) removeFaces.add(e.faces[i]);
    }
    mesh.looseEdges = mesh.looseEdges.filter(([a, b]) => !removeLooseKeys.has(edgeKey(a, b)));
  } else {
    for (let fi = 0; fi < mesh.faces.length; fi++) {
      const f = mesh.faces[fi];
      if (f.some((vi) => selection.has(vi))) removeFaces.add(fi);
    }
    mesh.looseEdges = mesh.looseEdges.filter(([a, b]) => !selection.has(a) && !selection.has(b));
  }

  if (removeFaces.size >= mesh.faces.length && mesh.looseEdges.length === 0) {
    return { changed: false, error: 'No puedes eliminar todas las caras del objeto.' };
  }

  const nextFaces = [];
  const nextFaceUvs = [];
  for (let fi = 0; fi < mesh.faces.length; fi++) {
    if (!removeFaces.has(fi)) {
      nextFaces.push(mesh.faces[fi]);
      nextFaceUvs.push(mesh.faceUvs[fi]);
    }
  }

  if (nextFaces.length === mesh.faces.length && mode !== 'edge' && mode !== 'vertex') {
    return { changed: false, selected: new Set() };
  }

  mesh.faces = nextFaces;
  mesh.faceUvs = nextFaceUvs;
  mesh.pruneUnusedVertices();
  mesh.invalidateTopology();
  return { changed: true, selected: new Set() };
}
