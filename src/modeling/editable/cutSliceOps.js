import { _vA, _vD, edgeKey, segIntersect2D, pointInPoly2D, isConvexQuad } from "./mathHelpers.js";

export function knifeCutImpl(mesh, {
  projVerts,
  faceFrontMask,
  planePointLocal,
  planeNormalLocal,
  ray0Local,
  ray1Local,
  x0,
  y0,
  x1,
  y1,
}) {
  if (!mesh.faces.length || !projVerts || !planePointLocal || !planeNormalLocal) {
    return { changed: false, selectedFaces: new Set(), selectedEdges: new Set() };
  }
  if (Math.hypot(x1 - x0, y1 - y0) < 4) {
    return { changed: false, selectedFaces: new Set(), selectedEdges: new Set() };
  }

  const topo = mesh.getTopology();
  const { edges, edgeMap } = topo;

  // Distancias firmadas de vértices al plano de corte local
  const vertSide = new Float64Array(mesh.verts.length);
  for (let vi = 0; vi < mesh.verts.length; vi++) {
    const p = mesh.verts[vi];
    vertSide[vi] =
      (p.x - planePointLocal.x) * planeNormalLocal.x +
      (p.y - planePointLocal.y) * planeNormalLocal.y +
      (p.z - planePointLocal.z) * planeNormalLocal.z;
  }

  const edgeCutVert = new Map(); // edgeKey -> vi
  const edgeCutMap = new Map(); // edgeKey -> { vi, tLo }
  const faceOperations = new Map(); // fi -> { cutsOnEdges: Map<ei, vi>, interiorPoints: Array<{ vi, uv, t }> }
  const createdEdgePairs = [];

  const getOrCutEdge = (ei, fallbackU = 0.5, refA = null) => {
    const e = edges[ei];
    if (!e) return null;
    const existing = edgeCutVert.get(e.key);
    if (existing !== undefined) return existing;

    const da = vertSide[e.a];
    const db = vertSide[e.b];
    let t = fallbackU;
    if (Math.abs(da - db) > 1e-8) {
      t = da / (da - db);
    } else if (refA !== null && refA !== e.a) {
      t = 1 - fallbackU;
    }
    t = Math.max(0, Math.min(1, t));

    if (t <= 0.025) {
      edgeCutVert.set(e.key, e.a);
      return e.a;
    }
    if (t >= 0.975) {
      edgeCutVert.set(e.key, e.b);
      return e.b;
    }

    const va = mesh.verts[e.a];
    const vb = mesh.verts[e.b];
    const vi = mesh.verts.length;
    mesh.verts.push({
      x: va.x + (vb.x - va.x) * t,
      y: va.y + (vb.y - va.y) * t,
      z: va.z + (vb.z - va.z) * t,
    });
    edgeCutVert.set(e.key, vi);
    edgeCutMap.set(e.key, { vi, tLo: t });
    return vi;
  };

  const rayToFacePoint = (fi, rayLocal) => {
    const fn = mesh.computeFaceNormal(fi, _vA);
    const fc = mesh.computeFaceCenter(fi, _vD);
    const denom = fn.x * rayLocal.direction.x + fn.y * rayLocal.direction.y + fn.z * rayLocal.direction.z;
    if (Math.abs(denom) < 1e-7) return null;
    const num =
      (fc.x - rayLocal.origin.x) * fn.x +
      (fc.y - rayLocal.origin.y) * fn.y +
      (fc.z - rayLocal.origin.z) * fn.z;
    const tr = num / denom;
    if (!Number.isFinite(tr) || tr <= 0) return null;
    const px = rayLocal.origin.x + rayLocal.direction.x * tr;
    const py = rayLocal.origin.y + rayLocal.direction.y * tr;
    const pz = rayLocal.origin.z + rayLocal.direction.z * tr;
    return { x: px, y: py, z: pz, uv: mesh._interpolateFaceUv(fi, px, py, pz) };
  };

  for (let fi = 0; fi < mesh.faces.length; fi++) {
    if (faceFrontMask && !faceFrontMask[fi]) continue;
    const f = mesh.faces[fi];
    if (!f || f.length < 3) continue;

    const poly2D = [];
    let validPoly = true;
    for (let i = 0; i < f.length; i++) {
      const p = projVerts[f[i]];
      if (!p || p.w <= 0.01) { validPoly = false; break; }
      poly2D.push(p);
    }
    if (!validPoly) continue;

    const edgeCrossings = [];
    for (let i = 0; i < f.length; i++) {
      const a = f[i];
      const b = f[(i + 1) % f.length];
      const pa = poly2D[i];
      const pb = poly2D[(i + 1) % f.length];
      const hit = segIntersect2D(x0, y0, x1, y1, pa.x, pa.y, pb.x, pb.y);
      if (hit) {
        const ei = edgeMap.get(edgeKey(a, b));
        if (ei !== undefined) {
          edgeCrossings.push({ ei, a, b, tSeg: hit.t, uEdge: hit.u });
        }
      }
    }

    const startInside = pointInPoly2D(x0, y0, poly2D);
    const endInside = pointInPoly2D(x1, y1, poly2D);

    if (!edgeCrossings.length && !startInside && !endInside) continue;

    edgeCrossings.sort((a, b) => a.tSeg - b.tSeg);
    const cutVertsOrdered = [];
    const seenVerts = new Set();
    for (let i = 0; i < edgeCrossings.length; i++) {
      const c = edgeCrossings[i];
      const vi = getOrCutEdge(c.ei, c.uEdge, c.a);
      if (vi !== null && !seenVerts.has(vi)) {
        seenVerts.add(vi);
        cutVertsOrdered.push({ vi, isInterior: false, tSeg: c.tSeg });
      }
    }

    const interiorPoints = [];
    if (startInside && ray0Local) {
      const pt = rayToFacePoint(fi, ray0Local);
      if (pt) {
        // Evitar duplicar si está casi encima de un vértice de borde cortado
        let nearExisting = -1;
        let minD = 1e-3;
        for (const cv of cutVertsOrdered) {
          const v = mesh.verts[cv.vi];
          const d = Math.hypot(v.x - pt.x, v.y - pt.y, v.z - pt.z);
          if (d < minD) { minD = d; nearExisting = cv.vi; }
        }
        if (nearExisting < 0) {
          const vi = mesh.verts.length;
          mesh.verts.push({ x: pt.x, y: pt.y, z: pt.z });
          interiorPoints.push({ vi, uv: pt.uv, tSeg: 0 });
        }
      }
    }
    if (endInside && ray1Local) {
      const pt = rayToFacePoint(fi, ray1Local);
      if (pt) {
        let nearExisting = -1;
        let minD = 1e-3;
        for (const cv of cutVertsOrdered) {
          const v = mesh.verts[cv.vi];
          const d = Math.hypot(v.x - pt.x, v.y - pt.y, v.z - pt.z);
          if (d < minD) { minD = d; nearExisting = cv.vi; }
        }
        for (const ip of interiorPoints) {
          const v = mesh.verts[ip.vi];
          const d = Math.hypot(v.x - pt.x, v.y - pt.y, v.z - pt.z);
          if (d < minD) { minD = d; nearExisting = ip.vi; }
        }
        if (nearExisting < 0) {
          const vi = mesh.verts.length;
          mesh.verts.push({ x: pt.x, y: pt.y, z: pt.z });
          interiorPoints.push({ vi, uv: pt.uv, tSeg: 1 });
        }
      }
    }

    if (cutVertsOrdered.length >= 2 || (cutVertsOrdered.length >= 1 && interiorPoints.length >= 1) || interiorPoints.length >= 2) {
      faceOperations.set(fi, { cutVertsOrdered, interiorPoints });
    }
  }

  if (!faceOperations.size && !edgeCutMap.size) {
    return { changed: false, selectedFaces: new Set(), selectedEdges: new Set() };
  }

  const nextFaces = [];
  const nextFaceUvs = [];
  const selectedFaces = new Set();

  const getEdgeChainVert = (a, b) => {
    const info = edgeCutMap.get(edgeKey(a, b));
    if (!info) return null;
    return info.vi;
  };

  const buildRingWithEdgeCuts = (fi) => {
    const f = mesh.faces[fi];
    const fUv = mesh.faceUvs[fi] || f.map(() => [0, 0]);
    const ring = [];
    const ringUv = [];
    for (let i = 0; i < f.length; i++) {
      const a = f[i];
      const b = f[(i + 1) % f.length];
      const uvA = fUv[i] || [0, 0];
      const uvB = fUv[(i + 1) % f.length] || [0, 0];
      if (!ring.length || ring[ring.length - 1] !== a) {
        ring.push(a);
        ringUv.push(uvA.slice());
      }
      const midVi = getEdgeChainVert(a, b);
      if (midVi !== null && midVi !== a && midVi !== b) {
        const info = edgeCutMap.get(edgeKey(a, b));
        const frac = a < b ? info.tLo : 1 - info.tLo;
        ring.push(midVi);
        ringUv.push([uvA[0] + (uvB[0] - uvA[0]) * frac, uvA[1] + (uvB[1] - uvA[1]) * frac]);
      }
    }
    if (ring.length > 1 && ring[ring.length - 1] === ring[0]) {
      ring.pop();
      ringUv.pop();
    }
    return { ring, ringUv };
  };

  for (let fi = 0; fi < mesh.faces.length; fi++) {
    const { ring, ringUv } = buildRingWithEdgeCuts(fi);
    const op = faceOperations.get(fi);
    if (!op) {
      nextFaces.push(ring);
      nextFaceUvs.push(ringUv);
      continue;
    }

    const { cutVertsOrdered, interiorPoints } = op;

    // Caso A: al menos 2 puntos en el contorno de la cara -> dividir cara en 2 polígonos por cuerda
    if (cutVertsOrdered.length >= 2 && interiorPoints.length === 0) {
      const vA = cutVertsOrdered[0].vi;
      const vB = cutVertsOrdered[cutVertsOrdered.length - 1].vi;
      const idxA = ring.indexOf(vA);
      const idxB = ring.indexOf(vB);
      if (idxA >= 0 && idxB >= 0 && idxA !== idxB) {
        const n = ring.length;
        const poly1 = [], uv1 = [];
        for (let i = idxA; ; i = (i + 1) % n) {
          poly1.push(ring[i]);
          uv1.push(ringUv[i].slice());
          if (i === idxB) break;
        }
        const poly2 = [], uv2 = [];
        for (let i = idxB; ; i = (i + 1) % n) {
          poly2.push(ring[i]);
          uv2.push(ringUv[i].slice());
          if (i === idxA) break;
        }
        if (poly1.length >= 3 && poly2.length >= 3) {
          selectedFaces.add(nextFaces.length);
          nextFaces.push(poly1);
          nextFaceUvs.push(uv1);
          selectedFaces.add(nextFaces.length);
          nextFaces.push(poly2);
          nextFaceUvs.push(uv2);
          createdEdgePairs.push([vA, vB]);
          continue;
        }
      }
    }

    // Caso B: 1 punto en el contorno + 1 punto interior (tocó un poco esta cara y terminó dentro)
    if (cutVertsOrdered.length >= 1 && interiorPoints.length >= 1) {
      const vEdge = cutVertsOrdered[0].vi;
      const pInfo = interiorPoints[interiorPoints.length - 1];
      const vInt = pInfo.vi;
      const uvInt = pInfo.uv;
      const idxE = ring.indexOf(vEdge);
      if (idxE >= 0 && ring.length >= 3) {
        // Rotar anillo para empezar en vEdge y dividir en abanico alrededor de vInt conservando la arista (vEdge, vInt)
        const rotR = [];
        const rotUv = [];
        for (let i = 0; i < ring.length; i++) {
          const k = (idxE + i) % ring.length;
          rotR.push(ring[k]);
          rotUv.push(ringUv[k]);
        }
        const fn = mesh.computeFaceNormal(fi, _vA);
        let i = 0;
        while (i < rotR.length) {
          const a = rotR[i];
          const b = rotR[(i + 1) % rotR.length];
          const uvA = rotUv[i];
          const uvB = rotUv[(i + 1) % rotR.length];
          // Intentar agrupar en quad si NO cruza el origen y es convexo
          if (i + 2 < rotR.length) {
            const c = rotR[i + 2];
            const uvC = rotUv[i + 2];
            if (
              a !== b && b !== c && c !== vInt &&
              isConvexQuad(mesh.verts[a], mesh.verts[b], mesh.verts[c], mesh.verts[vInt], fn)
            ) {
              selectedFaces.add(nextFaces.length);
              nextFaces.push([a, b, c, vInt]);
              nextFaceUvs.push([uvA.slice(), uvB.slice(), uvC.slice(), uvInt.slice()]);
              i += 2;
              continue;
            }
          }
          if (a !== b && b !== vInt && a !== vInt) {
            selectedFaces.add(nextFaces.length);
            nextFaces.push([a, b, vInt]);
            nextFaceUvs.push([uvA.slice(), uvB.slice(), uvInt.slice()]);
          }
          i += 1;
        }
        createdEdgePairs.push([vEdge, vInt]);
        // Si además entró y salió o tuvo otro corte parcial, conectar si había segundo punto interior
        continue;
      }
    }

    // Caso C: ambos extremos dentro de la misma cara
    if (interiorPoints.length >= 2 && ring.length >= 3) {
      const pA = interiorPoints[0];
      const pB = interiorPoints[interiorPoints.length - 1];
      const vA = mesh.verts[pA.vi];
      const vB = mesh.verts[pB.vi];
      let ux = vB.x - vA.x, uy = vB.y - vA.y, uz = vB.z - vA.z;
      const uLen = Math.hypot(ux, uy, uz) || 1;
      ux /= uLen; uy /= uLen; uz /= uLen;

      let iMin = 0, iMax = 0, minProj = Infinity, maxProj = -Infinity;
      for (let i = 0; i < ring.length; i++) {
        const pv = mesh.verts[ring[i]];
        const pr = (pv.x - vA.x) * ux + (pv.y - vA.y) * uy + (pv.z - vA.z) * uz;
        if (pr < minProj) { minProj = pr; iMin = i; }
        if (pr > maxProj) { maxProj = pr; iMax = i; }
      }
      if (iMin === iMax) iMax = (iMin + 1) % ring.length;

      const n = ring.length;
      const poly1 = [], uv1 = [];
      for (let i = iMin; ; i = (i + 1) % n) {
        poly1.push(ring[i]);
        uv1.push(ringUv[i].slice());
        if (i === iMax) break;
      }
      poly1.push(pB.vi, pA.vi);
      uv1.push(pB.uv.slice(), pA.uv.slice());

      const poly2 = [], uv2 = [];
      for (let i = iMax; ; i = (i + 1) % n) {
        poly2.push(ring[i]);
        uv2.push(ringUv[i].slice());
        if (i === iMin) break;
      }
      poly2.push(pA.vi, pB.vi);
      uv2.push(pA.uv.slice(), pB.uv.slice());

      selectedFaces.add(nextFaces.length);
      nextFaces.push(poly1);
      nextFaceUvs.push(uv1);
      selectedFaces.add(nextFaces.length);
      nextFaces.push(poly2);
      nextFaceUvs.push(uv2);
      createdEdgePairs.push([pA.vi, pB.vi]);
      continue;
    }

    nextFaces.push(ring);
    nextFaceUvs.push(ringUv);
  }

  for (const [k, info] of edgeCutMap.entries()) {
    const w = mesh.creases.get(k);
    if (!w) continue;
    const sep = k.indexOf('_');
    const a = Number(k.slice(0, sep));
    const b = Number(k.slice(sep + 1));
    if (info.vi !== a && info.vi !== b) {
      mesh.creases.delete(k);
      mesh.creases.set(edgeKey(a, info.vi), w);
      mesh.creases.set(edgeKey(info.vi, b), w);
    }
  }

  mesh.faces = nextFaces;
  mesh.faceUvs = nextFaceUvs;
  mesh.invalidateTopology();

  const nextTopo = mesh.getTopology();
  const selectedEdges = new Set();
  for (let i = 0; i < createdEdgePairs.length; i++) {
    const [a, b] = createdEdgePairs[i];
    const ei = nextTopo.edgeMap.get(edgeKey(a, b));
    if (ei !== undefined) selectedEdges.add(ei);
  }

  return {
    changed: true,
    selectedFaces,
    selectedEdges,
  };
}

/**
 * Calcula un bucle completo (anillo de aristas en quads o plano 360°) para previsualización o ejecución.
 */
export function computeLoopCutPlanImpl(mesh, {
  projVerts,
  faceFrontMask,
  anchorFace,
  anchorLocal,
  isVerticalCut,
  snapDivision = true,
  snapVertices = snapDivision,
  freeTopologyCut = false,
  planeNormalLocal,
  planePointLocal,
}) {
  const topo = mesh.getTopology();
  const { edges, faceEdges } = topo;

  // 1. Intentar anillo topológico de quads cuando la cara ancla es un cuadrilátero
  if (!freeTopologyCut && anchorFace >= 0 && anchorFace < mesh.faces.length && mesh.faces[anchorFace].length === 4) {
    const f = mesh.faces[anchorFace];
    const fe = faceEdges[anchorFace];

    const edgeScreenScore = (ei) => {
      const e = edges[ei];
      const pa = projVerts[e.a], pb = projVerts[e.b];
      if (!pa || !pb) return 0;
      const ex = pb.x - pa.x, ey = pb.y - pa.y;
      const len = Math.hypot(ex, ey) || 1;
      // Corte vertical (|): corta a través de las aristas más horizontales (|ex|/len alto)
      // Corte horizontal (—): corta a través de las aristas más verticales (|ey|/len alto)
      return isVerticalCut ? Math.abs(ex) / len : Math.abs(ey) / len;
    };

    const scorePair02 = (edgeScreenScore(fe[0]) + edgeScreenScore(fe[2])) * 0.5;
    const scorePair13 = (edgeScreenScore(fe[1]) + edgeScreenScore(fe[3])) * 0.5;
    const k0 = scorePair02 >= scorePair13 ? 0 : 1;
    const startEdge = fe[k0];

    // Fracción t a lo largo de startEdge usando la posición exacta del cursor sobre el quad ancla
    let startT = 0.5;
    if (anchorLocal) {
      const eS = edges[startEdge];
      const p0 = mesh.verts[f[k0]];
      const p1 = mesh.verts[f[(k0 + 1) % 4]];
      const p2 = mesh.verts[f[(k0 + 2) % 4]];
      const p3 = mesh.verts[f[(k0 + 3) % 4]];
      const vx = ((p3.x - p0.x) + (p2.x - p1.x)) * 0.5;
      const vy = ((p3.y - p0.y) + (p2.y - p1.y)) * 0.5;
      const vz = ((p3.z - p0.z) + (p2.z - p1.z)) * 0.5;
      const vSq = vx * vx + vy * vy + vz * vz;
      let vFrac = 0.5;
      if (vSq > 1e-8) {
        const fc = mesh.computeFaceCenter(anchorFace, _vD);
        vFrac = 0.5 + ((anchorLocal.x - fc.x) * vx + (anchorLocal.y - fc.y) * vy + (anchorLocal.z - fc.z) * vz) / vSq;
        vFrac = Math.max(0, Math.min(1, vFrac));
      }
      const q0x = p0.x + (p3.x - p0.x) * vFrac;
      const q0y = p0.y + (p3.y - p0.y) * vFrac;
      const q0z = p0.z + (p3.z - p0.z) * vFrac;
      const q1x = p1.x + (p2.x - p1.x) * vFrac;
      const q1y = p1.y + (p2.y - p1.y) * vFrac;
      const q1z = p1.z + (p2.z - p1.z) * vFrac;
      const ex = q1x - q0x, ey = q1y - q0y, ez = q1z - q0z;
      const eSq = ex * ex + ey * ey + ez * ez;
      if (eSq > 1e-8) {
        const uFace = ((anchorLocal.x - q0x) * ex + (anchorLocal.y - q0y) * ey + (anchorLocal.z - q0z) * ez) / eSq;
        const minMargin = snapDivision ? 0.04 : 1e-4;
        const clampedFaceU = Math.max(minMargin, Math.min(1 - minMargin, uFace));
        startT = eS.a === f[k0] ? clampedFaceU : 1 - clampedFaceU;
      }
    }

    // Recorrer el anillo de aristas opuestas en ambos sentidos desde startEdge
    const edgeFractions = new Map();
    edgeFractions.set(startEdge, startT);
    const queue = [{ ei: startEdge, t: startT, fromFace: -1 }];

    while (queue.length) {
      const cur = queue.shift();
      const incFaces = edges[cur.ei].faces;
      for (let fiIdx = 0; fiIdx < incFaces.length; fiIdx++) {
        const fi = incFaces[fiIdx];
        if (fi === cur.fromFace) continue;
        const qf = mesh.faces[fi];
        if (!qf || qf.length !== 4) continue;
        const qfe = faceEdges[fi];
        let k = -1;
        for (let s = 0; s < 4; s++) {
          if (qfe[s] === cur.ei) { k = s; break; }
        }
        if (k < 0) continue;

        const a = qf[k];
        const b = qf[(k + 1) % 4];
        const c = qf[(k + 2) % 4];
        const oppEi = qfe[(k + 2) % 4];

        const curE = edges[cur.ei];
        const tAB = a === curE.a ? cur.t : 1 - cur.t;
        const oppE = edges[oppEi];
        const tOpp = c === oppE.a ? 1 - tAB : tAB;

        if (!edgeFractions.has(oppEi)) {
          edgeFractions.set(oppEi, tOpp);
          queue.push({ ei: oppEi, t: tOpp, fromFace: fi });
        }
      }
    }

    if (edgeFractions.size >= 2) {
      const previewSegments = [];
      for (let fi = 0; fi < mesh.faces.length; fi++) {
        const qf = mesh.faces[fi];
        if (!qf || qf.length !== 4) continue;
        const qfe = faceEdges[fi];
        const pairA = edgeFractions.has(qfe[0]) && edgeFractions.has(qfe[2]);
        const pairB = edgeFractions.has(qfe[1]) && edgeFractions.has(qfe[3]);
        if (pairA) {
          const e0 = edges[qfe[0]], t0 = edgeFractions.get(qfe[0]);
          const e2 = edges[qfe[2]], t2 = edgeFractions.get(qfe[2]);
          previewSegments.push([
            {
              x: mesh.verts[e0.a].x + (mesh.verts[e0.b].x - mesh.verts[e0.a].x) * t0,
              y: mesh.verts[e0.a].y + (mesh.verts[e0.b].y - mesh.verts[e0.a].y) * t0,
              z: mesh.verts[e0.a].z + (mesh.verts[e0.b].z - mesh.verts[e0.a].z) * t0,
            },
            {
              x: mesh.verts[e2.a].x + (mesh.verts[e2.b].x - mesh.verts[e2.a].x) * t2,
              y: mesh.verts[e2.a].y + (mesh.verts[e2.b].y - mesh.verts[e2.a].y) * t2,
              z: mesh.verts[e2.a].z + (mesh.verts[e2.b].z - mesh.verts[e2.a].z) * t2,
            },
          ]);
        } else if (pairB) {
          const e1 = edges[qfe[1]], t1 = edgeFractions.get(qfe[1]);
          const e3 = edges[qfe[3]], t3 = edgeFractions.get(qfe[3]);
          previewSegments.push([
            {
              x: mesh.verts[e1.a].x + (mesh.verts[e1.b].x - mesh.verts[e1.a].x) * t1,
              y: mesh.verts[e1.a].y + (mesh.verts[e1.b].y - mesh.verts[e1.a].y) * t1,
              z: mesh.verts[e1.a].z + (mesh.verts[e1.b].z - mesh.verts[e1.a].z) * t1,
            },
            {
              x: mesh.verts[e3.a].x + (mesh.verts[e3.b].x - mesh.verts[e3.a].x) * t3,
              y: mesh.verts[e3.a].y + (mesh.verts[e3.b].y - mesh.verts[e3.a].y) * t3,
              z: mesh.verts[e3.a].z + (mesh.verts[e3.b].z - mesh.verts[e3.a].z) * t3,
            },
          ]);
        }
      }
      if (previewSegments.length >= 1) {
        return { kind: 'ring', edgeFractions, previewSegments };
      }
    }
  }

  // 2. Respaldo 360° por plano infinito (para triángulos / N-gonos / mallas irregulares)
  if (planePointLocal && planeNormalLocal) {
    const previewSegments = [];
    const vertSide = new Float64Array(mesh.verts.length);
    for (let vi = 0; vi < mesh.verts.length; vi++) {
      const p = mesh.verts[vi];
      vertSide[vi] =
        (p.x - planePointLocal.x) * planeNormalLocal.x +
        (p.y - planePointLocal.y) * planeNormalLocal.y +
        (p.z - planePointLocal.z) * planeNormalLocal.z;
    }
    for (let fi = 0; fi < mesh.faces.length; fi++) {
      const f = mesh.faces[fi];
      const hits = [];
      for (let i = 0; i < f.length; i++) {
        const a = f[i], b = f[(i + 1) % f.length];
        const da = vertSide[a], db = vertSide[b];
        if ((da >= 0 && db < 0) || (da < 0 && db >= 0)) {
          const t = da / (da - db);
          const va = mesh.verts[a], vb = mesh.verts[b];
          hits.push({
            x: va.x + (vb.x - va.x) * t,
            y: va.y + (vb.y - va.y) * t,
            z: va.z + (vb.z - va.z) * t,
          });
        }
      }
      if (hits.length >= 2) {
        previewSegments.push([hits[0], hits[hits.length - 1]]);
      }
    }
    if (previewSegments.length >= 1) {
      return { kind: 'plane', planePointLocal, planeNormalLocal, previewSegments, snapVertices };
    }
  }

  return null;
}

/**
 * Ejecuta un corte en bucle completo (360° horizontal o vertical) sobre todo el modelo.
 */
export function loopCutImpl(mesh, plan) {
  if (!plan) return { changed: false, selectedFaces: new Set(), selectedEdges: new Set() };

  if (plan.kind === 'ring' && plan.edgeFractions?.size) {
    const topo = mesh.getTopology();
    const { edges, faceEdges } = topo;
    const cutVertOfEdge = new Map(); // ei -> vi

    for (const [ei, t] of plan.edgeFractions.entries()) {
      const e = edges[ei];
      if (!e) continue;
      const va = mesh.verts[e.a];
      const vb = mesh.verts[e.b];
      const vi = mesh.verts.length;
      mesh.verts.push({
        x: va.x + (vb.x - va.x) * t,
        y: va.y + (vb.y - va.y) * t,
        z: va.z + (vb.z - va.z) * t,
      });
      cutVertOfEdge.set(ei, vi);
    }

    const nextFaces = [];
    const nextFaceUvs = [];
    const selectedFaces = new Set();
    const createdEdgePairs = [];

    const edgeCutInfo = new Map(); // edgeKey -> { vi, tLo }
    for (const [ei, vi] of cutVertOfEdge.entries()) {
      const e = edges[ei];
      edgeCutInfo.set(e.key, { vi, tLo: plan.edgeFractions.get(ei) });
    }

    const interpEdgeUv = (a, b, uvA, uvB, tLo) => {
      const frac = a < b ? tLo : 1 - tLo;
      return [uvA[0] + (uvB[0] - uvA[0]) * frac, uvA[1] + (uvB[1] - uvA[1]) * frac];
    };

    for (let fi = 0; fi < mesh.faces.length; fi++) {
      const f = mesh.faces[fi];
      const fUv = mesh.faceUvs[fi] || f.map(() => [0, 0]);
      const fe = faceEdges[fi] || [];

      if (f.length === 4) {
        const has02 = cutVertOfEdge.has(fe[0]) && cutVertOfEdge.has(fe[2]);
        const has13 = cutVertOfEdge.has(fe[1]) && cutVertOfEdge.has(fe[3]);

        if (has02) {
          const [v0, v1, v2, v3] = f;
          const [uv0, uv1, uv2, uv3] = fUv;
          const m02 = cutVertOfEdge.get(fe[0]);
          const m23 = cutVertOfEdge.get(fe[2]);
          const uvM02 = interpEdgeUv(v0, v1, uv0, uv1, edgeCutInfo.get(edgeKey(v0, v1)).tLo);
          const uvM23 = interpEdgeUv(v2, v3, uv2, uv3, edgeCutInfo.get(edgeKey(v2, v3)).tLo);

          selectedFaces.add(nextFaces.length);
          nextFaces.push([v0, m02, m23, v3]);
          nextFaceUvs.push([uv0.slice(), uvM02, uvM23, uv3.slice()]);

          selectedFaces.add(nextFaces.length);
          nextFaces.push([m02, v1, v2, m23]);
          nextFaceUvs.push([uvM02.slice(), uv1.slice(), uv2.slice(), uvM23.slice()]);

          createdEdgePairs.push([m02, m23]);
          continue;
        }
        if (has13) {
          const [v0, v1, v2, v3] = f;
          const [uv0, uv1, uv2, uv3] = fUv;
          const m12 = cutVertOfEdge.get(fe[1]);
          const m30 = cutVertOfEdge.get(fe[3]);
          const uvM12 = interpEdgeUv(v1, v2, uv1, uv2, edgeCutInfo.get(edgeKey(v1, v2)).tLo);
          const uvM30 = interpEdgeUv(v3, v0, uv3, uv0, edgeCutInfo.get(edgeKey(v3, v0)).tLo);

          selectedFaces.add(nextFaces.length);
          nextFaces.push([v0, v1, m12, m30]);
          nextFaceUvs.push([uv0.slice(), uv1.slice(), uvM12, uvM30]);

          selectedFaces.add(nextFaces.length);
          nextFaces.push([m30, m12, v2, v3]);
          nextFaceUvs.push([uvM30.slice(), uvM12.slice(), uv2.slice(), uv3.slice()]);

          createdEdgePairs.push([m12, m30]);
          continue;
        }
      }

      // Si es vecina no-quad de una arista cortada, insertar el vértice de corte para no abrir grietas
      const ring = [];
      const ringUv = [];
      for (let i = 0; i < f.length; i++) {
        const a = f[i], b = f[(i + 1) % f.length];
        const uvA = fUv[i] || [0, 0], uvB = fUv[(i + 1) % f.length] || [0, 0];
        ring.push(a);
        ringUv.push(uvA.slice());
        const info = edgeCutInfo.get(edgeKey(a, b));
        if (info) {
          ring.push(info.vi);
          ringUv.push(interpEdgeUv(a, b, uvA, uvB, info.tLo));
        }
      }
      nextFaces.push(ring);
      nextFaceUvs.push(ringUv);
    }

    for (const [k, info] of edgeCutInfo.entries()) {
      const w = mesh.creases.get(k);
      if (!w) continue;
      const sep = k.indexOf('_');
      const a = Number(k.slice(0, sep));
      const b = Number(k.slice(sep + 1));
      if (info.vi !== a && info.vi !== b) {
        mesh.creases.delete(k);
        mesh.creases.set(edgeKey(a, info.vi), w);
        mesh.creases.set(edgeKey(info.vi, b), w);
      }
    }

    mesh.faces = nextFaces;
    mesh.faceUvs = nextFaceUvs;
    mesh.invalidateTopology();

    const nextTopo = mesh.getTopology();
    const selectedEdges = new Set();
    for (let i = 0; i < createdEdgePairs.length; i++) {
      const ei = nextTopo.edgeMap.get(edgeKey(createdEdgePairs[i][0], createdEdgePairs[i][1]));
      if (ei !== undefined) selectedEdges.add(ei);
    }
    return { changed: true, selectedFaces, selectedEdges };
  }

  if (plan.kind === 'plane' && plan.planePointLocal && plan.planeNormalLocal) {
    return mesh.sliceByPlaneLocal(plan.planePointLocal, plan.planeNormalLocal, {
      snapVertices: plan.snapVertices !== false,
    });
  }

  return { changed: false, selectedFaces: new Set(), selectedEdges: new Set() };
}

/**
 * Corta todo el modelo alrededor con un plano 3D local (respaldo 360° para mallas no-quad).
 */
export function sliceByPlaneLocalImpl(mesh, planePointLocal, planeNormalLocal, { snapVertices = true } = {}) {
  if (!mesh.faces.length || !planePointLocal || !planeNormalLocal) {
    return { changed: false, selectedFaces: new Set(), selectedEdges: new Set() };
  }
  const eps = snapVertices ? 0.02 : 1e-4;
  const topo = mesh.getTopology();
  const { edges } = topo;

  const vertSide = new Float64Array(mesh.verts.length);
  for (let vi = 0; vi < mesh.verts.length; vi++) {
    const p = mesh.verts[vi];
    vertSide[vi] =
      (p.x - planePointLocal.x) * planeNormalLocal.x +
      (p.y - planePointLocal.y) * planeNormalLocal.y +
      (p.z - planePointLocal.z) * planeNormalLocal.z;
  }

  const edgeCutMap = new Map();
  for (let ei = 0; ei < edges.length; ei++) {
    const e = edges[ei];
    const da = vertSide[e.a];
    const db = vertSide[e.b];
    if ((da >= 0 && db < 0) || (da < 0 && db >= 0)) {
      const t = Math.max(0, Math.min(1, da / (da - db)));
      if (t <= eps) {
        edgeCutMap.set(e.key, { vi: e.a, tLo: 0 });
      } else if (t >= 1 - eps) {
        edgeCutMap.set(e.key, { vi: e.b, tLo: 1 });
      } else {
        const va = mesh.verts[e.a], vb = mesh.verts[e.b];
        const vi = mesh.verts.length;
        mesh.verts.push({
          x: va.x + (vb.x - va.x) * t,
          y: va.y + (vb.y - va.y) * t,
          z: va.z + (vb.z - va.z) * t,
        });
        edgeCutMap.set(e.key, { vi, tLo: t });
      }
    }
  }

  if (!edgeCutMap.size) {
    return { changed: false, selectedFaces: new Set(), selectedEdges: new Set() };
  }

  const nextFaces = [];
  const nextFaceUvs = [];
  const selectedFaces = new Set();
  const createdEdgePairs = [];

  for (let fi = 0; fi < mesh.faces.length; fi++) {
    const f = mesh.faces[fi];
    const fUv = mesh.faceUvs[fi] || f.map(() => [0, 0]);
    const ring = [];
    const ringUv = [];
    const cutsInFace = [];

    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length];
      const uvA = fUv[i] || [0, 0], uvB = fUv[(i + 1) % f.length] || [0, 0];
      if (!ring.length || ring[ring.length - 1] !== a) {
        ring.push(a);
        ringUv.push(uvA.slice());
      }
      const info = edgeCutMap.get(edgeKey(a, b));
      if (info && info.vi !== a && info.vi !== b) {
        const frac = a < b ? info.tLo : 1 - info.tLo;
        cutsInFace.push(info.vi);
        ring.push(info.vi);
        ringUv.push([uvA[0] + (uvB[0] - uvA[0]) * frac, uvA[1] + (uvB[1] - uvA[1]) * frac]);
      } else if (info && (info.vi === a || info.vi === b)) {
        if (!cutsInFace.includes(info.vi)) cutsInFace.push(info.vi);
      }
    }
    if (ring.length > 1 && ring[ring.length - 1] === ring[0]) {
      ring.pop();
      ringUv.pop();
    }

    if (cutsInFace.length >= 2) {
      const idxA = ring.indexOf(cutsInFace[0]);
      const idxB = ring.indexOf(cutsInFace[cutsInFace.length - 1]);
      if (idxA >= 0 && idxB >= 0 && idxA !== idxB) {
        const n = ring.length;
        const poly1 = [], uv1 = [];
        for (let i = idxA; ; i = (i + 1) % n) {
          poly1.push(ring[i]);
          uv1.push(ringUv[i].slice());
          if (i === idxB) break;
        }
        const poly2 = [], uv2 = [];
        for (let i = idxB; ; i = (i + 1) % n) {
          poly2.push(ring[i]);
          uv2.push(ringUv[i].slice());
          if (i === idxA) break;
        }
        if (poly1.length >= 3 && poly2.length >= 3) {
          selectedFaces.add(nextFaces.length);
          nextFaces.push(poly1);
          nextFaceUvs.push(uv1);
          selectedFaces.add(nextFaces.length);
          nextFaces.push(poly2);
          nextFaceUvs.push(uv2);
          createdEdgePairs.push([cutsInFace[0], cutsInFace[cutsInFace.length - 1]]);
          continue;
        }
      }
    }

    nextFaces.push(ring);
    nextFaceUvs.push(ringUv);
  }

  for (const [k, info] of edgeCutMap.entries()) {
    const w = mesh.creases.get(k);
    if (!w) continue;
    const sep = k.indexOf('_');
    const a = Number(k.slice(0, sep));
    const b = Number(k.slice(sep + 1));
    if (info.vi !== a && info.vi !== b) {
      mesh.creases.delete(k);
      mesh.creases.set(edgeKey(a, info.vi), w);
      mesh.creases.set(edgeKey(info.vi, b), w);
    }
  }

  mesh.faces = nextFaces;
  mesh.faceUvs = nextFaceUvs;
  mesh.invalidateTopology();

  const nextTopo = mesh.getTopology();
  const selectedEdges = new Set();
  for (let i = 0; i < createdEdgePairs.length; i++) {
    const ei = nextTopo.edgeMap.get(edgeKey(createdEdgePairs[i][0], createdEdgePairs[i][1]));
    if (ei !== undefined) selectedEdges.add(ei);
  }
  return { changed: true, selectedFaces, selectedEdges };
}
