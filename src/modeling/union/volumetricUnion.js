import { edgeKey } from "../EditableMesh.js";
import { quantKey, buildTriBVH, queryBVHBox, minDistTriToBVH, rayCountBVH, classifyPointVsClosedShell, _PARITY_DIRS } from "./bvhSpatial.js";
import { computePolygonBasis3D, isConvexCCW2D, polyPolySegments, triTriSegments, collectCoplanarFaceOverlapSegs, collectCoplanarTriBoundarySegs, splitConvexPolygonWithSegments } from "./polySplit.js";

export function computeFaceShellIds(editableMesh) {
  const F = editableMesh.faces.length;
  const shellIds = new Int32Array(F);
  shellIds.fill(-1);
  if (!F) return { shellIds, shellCount: 0 };

  const topo = editableMesh.getTopology();
  let curShell = 0;
  for (let seed = 0; seed < F; seed++) {
    if (shellIds[seed] >= 0) continue;
    shellIds[seed] = curShell;
    const stack = [seed];
    while (stack.length) {
      const fi = stack.pop();
      const fe = topo.faceEdges[fi] || [];
      for (let i = 0; i < fe.length; i++) {
        const e = topo.edges[fe[i]];
        if (!e) continue;
        for (let j = 0; j < e.faces.length; j++) {
          const nfi = e.faces[j];
          if (shellIds[nfi] < 0) {
            shellIds[nfi] = curShell;
            stack.push(nfi);
          }
        }
      }
    }
    curShell++;
  }
  return { shellIds, shellCount: curShell };
}

export function performVolumetricUnionIfNeeded(editableMesh, {
  threshold = 0.015,
  shellIds = null,
} = {}) {
  if (!editableMesh || editableMesh.faces.length < 2) return { performed: false };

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

  const tol = Math.max(1e-6, Number(threshold) || 0.015);
  const verts = editableMesh.verts;

  let gMinX = Infinity, gMinY = Infinity, gMinZ = Infinity;
  let gMaxX = -Infinity, gMaxY = -Infinity, gMaxZ = -Infinity;
  for (let i = 0; i < verts.length; i++) {
    const p = verts[i];
    if (p.x < gMinX) gMinX = p.x; if (p.x > gMaxX) gMaxX = p.x;
    if (p.y < gMinY) gMinY = p.y; if (p.y > gMaxY) gMaxY = p.y;
    if (p.z < gMinZ) gMinZ = p.z; if (p.z > gMaxZ) gMaxZ = p.z;
  }
  const diag = Math.hypot(gMaxX - gMinX, gMaxY - gMinY, gMaxZ - gMinZ) || 1;
  const planeTol = Math.min(tol * 0.5, diag * 1e-4);
  const polyPlanarTol = Math.min(planeTol * 0.25, diag * 2e-5);

  const allTris = [];
  const facesMeta = new Array(editableMesh.faces.length);
  const trisByShell = Array.from({ length: shellCount }, () => []);
  const edgeCountByShell = Array.from({ length: shellCount }, () => new Map());

  const invPosEps = 1 / Math.max(1e-6, diag * 1e-5);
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
    const fUv = editableMesh.faceUvs[fi] || f.map(() => [0, 0]);
    for (let i = 0; i < f.length; i++) {
      countShellEdge(sId, f[i], f[(i + 1) % f.length]);
    }

    const pts3D = f.map((vi) => verts[vi]);
    const basis = computePolygonBasis3D(pts3D);
    const isPlanarConvex = Boolean(
      basis &&
      basis.area2 > 1e-12 &&
      (f.length === 3 || (basis.maxPlaneDist <= polyPlanarTol && isConvexCCW2D(basis.pts2D)))
    );

    const triRefs = [];
    const boundaryEdgeSet = new Set();
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length];
      boundaryEdgeSet.add(edgeKey(a, b));
    }

    const pushTri = (ia, ib, ic, ua, ub, uc) => {
      const pa = verts[ia], pb = verts[ib], pc = verts[ic];
      const e1x = pb.x - pa.x, e1y = pb.y - pa.y, e1z = pb.z - pa.z;
      const e2x = pc.x - pa.x, e2y = pc.y - pa.y, e2z = pc.z - pa.z;
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-11) return;
      const triObj = {
        index: allTris.length,
        faceIndex: fi,
        shell: sId,
        a: ia, b: ib, c: ic,
        uva: ua.slice(), uvb: ub.slice(), uvc: uc.slice(),
        normal: { x: nx / l, y: ny / l, z: nz / l },
        edgeIsBoundary: [
          boundaryEdgeSet.has(edgeKey(ia, ib)),
          boundaryEdgeSet.has(edgeKey(ib, ic)),
          boundaryEdgeSet.has(edgeKey(ic, ia)),
        ],
      };
      allTris.push(triObj);
      trisByShell[sId].push(triObj);
      triRefs.push(triObj);
    };

    if (f.length === 3) {
      pushTri(f[0], f[1], f[2], fUv[0] || [0, 0], fUv[1] || [0, 0], fUv[2] || [0, 0]);
    } else if (f.length === 4) {
      pushTri(f[0], f[1], f[2], fUv[0] || [0, 0], fUv[1] || [0, 0], fUv[2] || [0, 0]);
      pushTri(f[0], f[2], f[3], fUv[0] || [0, 0], fUv[2] || [0, 0], fUv[3] || [0, 0]);
    } else {
      for (let i = 1; i + 1 < f.length; i++) {
        pushTri(f[0], f[i], f[i + 1], fUv[0] || [0, 0], fUv[i] || [0, 0], fUv[i + 1] || [0, 0]);
      }
    }

    facesMeta[fi] = {
      fi,
      shell: sId,
      indices: f,
      uvs: fUv,
      normal: basis ? basis.normal : (triRefs[0] ? triRefs[0].normal : { x: 0, y: 1, z: 0 }),
      origin: basis ? basis.origin : pts3D[0],
      uAxis: basis ? basis.uAxis : { x: 1, y: 0, z: 0 },
      vAxis: basis ? basis.vAxis : { x: 0, y: 0, z: 1 },
      pts2D: basis ? basis.pts2D : null,
      isPlanarConvex,
      triRefs,
    };
  }

  // Construir info & BVH por shell
  const shellInfos = new Array(shellCount);
  for (let s = 0; s < shellCount; s++) {
    const sTris = trisByShell[s];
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
    let openEdges = 0;
    for (const c of edgeCountByShell[s].values()) {
      if (c === 1) openEdges++;
    }
    shellInfos[s] = {
      shell: s,
      tris: sTris,
      verts,
      bvh: buildTriBVH(sTris, verts),
      minX, minY, minZ, maxX, maxY, maxZ,
      isClosed: sTris.length >= 4 && openEdges === 0,
    };
  }

  if (!shellInfos.some((s) => s.isClosed)) {
    return { performed: false };
  }

  // Colectar segmentos por cara planar convexa (`faceSegs`) o por triángulo fallback (`triSegs`)
  const faceSegs = new Map();
  const triSegs = new Map();
  const pushFaceSeg = (fi, seg) => {
    let arr = faceSegs.get(fi);
    if (!arr) { arr = []; faceSegs.set(fi, arr); }
    arr.push(seg);
  };
  const pushTriSeg = (triIdx, seg) => {
    let arr = triSegs.get(triIdx);
    if (!arr) { arr = []; triSegs.set(triIdx, arr); }
    arr.push(seg);
  };

  let hasTransverseCross = false;
  let hasStrictlyInside = false;
  const coplanarFacePairs = [];
  const coplanarTriPairs = [];
  const seenFacePairs = new Set();
  const surfTol = Math.max(1e-6, Math.min(tol * 0.05, diag * 1e-4));
  const surfTolSq = surfTol * surfTol;

  for (let sA = 0; sA < shellCount; sA++) {
    const infoA = shellInfos[sA];
    if (!infoA.tris.length) continue;
    for (let sB = sA + 1; sB < shellCount; sB++) {
      const infoB = shellInfos[sB];
      if (!infoB.tris.length) continue;
      if (
        infoA.maxX < infoB.minX - tol || infoA.minX > infoB.maxX + tol ||
        infoA.maxY < infoB.minY - tol || infoA.minY > infoB.maxY + tol ||
        infoA.maxZ < infoB.minZ - tol || infoA.minZ > infoB.maxZ + tol
      ) {
        continue;
      }

      for (let i = 0; i < infoA.tris.length; i++) {
        const tA = infoA.tris[i];
        const a0 = verts[tA.a], a1 = verts[tA.b], a2 = verts[tA.c];
        const minX = Math.min(a0.x, a1.x, a2.x) - planeTol;
        const minY = Math.min(a0.y, a1.y, a2.y) - planeTol;
        const minZ = Math.min(a0.z, a1.z, a2.z) - planeTol;
        const maxX = Math.max(a0.x, a1.x, a2.x) + planeTol;
        const maxY = Math.max(a0.y, a1.y, a2.y) + planeTol;
        const maxZ = Math.max(a0.z, a1.z, a2.z) + planeTol;

        const fA = facesMeta[tA.faceIndex];

        queryBVHBox(infoB.bvh, minX, minY, minZ, maxX, maxY, maxZ, (localIdxB) => {
          const tB = infoB.tris[localIdxB];
          const fB = facesMeta[tB.faceIndex];

          // Vía rápida limpia a nivel de polígono planar convexo (evita cortes fantasma contra diagonales de quads)
          if (fA && fB && fA.isPlanarConvex && fB.isPlanarConvex) {
            const pk = fA.fi < fB.fi ? `${fA.fi}_${fB.fi}` : `${fB.fi}_${fA.fi}`;
            if (seenFacePairs.has(pk)) return;
            seenFacePairs.add(pk);

            const hit = polyPolySegments(fA, fB, verts, planeTol);
            if (!hit) return;
            if (hit.coplanar) {
              coplanarFacePairs.push([fA, fB]);
            } else if (hit.segment) {
              hasTransverseCross = true;
              pushFaceSeg(fA.fi, hit.segment);
              pushFaceSeg(fB.fi, hit.segment);
            }
            return;
          }

          // Fallback triángulo-triángulo para caras no planares o cóncavas
          const b0 = verts[tB.a], b1 = verts[tB.b], b2 = verts[tB.c];
          const hit = triTriSegments(a0, a1, a2, tA.normal, b0, b1, b2, tB.normal, planeTol);
          if (!hit) return;
          if (hit.coplanar) {
            coplanarTriPairs.push([tA, tB]);
          } else if (hit.segment) {
            hasTransverseCross = true;
            if (fA && fA.isPlanarConvex) pushFaceSeg(fA.fi, hit.segment);
            else pushTriSeg(tA.index, hit.segment);
            if (fB && fB.isPlanarConvex) pushFaceSeg(fB.fi, hit.segment);
            else pushTriSeg(tB.index, hit.segment);
          }
        });
      }

      if (!hasStrictlyInside && infoB.isClosed) {
        for (let i = 0; i < infoA.tris.length; i++) {
          const t = infoA.tris[i];
          const cx = (verts[t.a].x + verts[t.b].x + verts[t.c].x) / 3;
          const cy = (verts[t.a].y + verts[t.b].y + verts[t.c].y) / 3;
          const cz = (verts[t.a].z + verts[t.b].z + verts[t.c].z) / 3;
          if (classifyPointVsClosedShell(cx, cy, cz, infoB, surfTolSq) === 'inside') {
            hasStrictlyInside = true;
            break;
          }
        }
      }
      if (!hasStrictlyInside && infoA.isClosed) {
        for (let i = 0; i < infoB.tris.length; i++) {
          const t = infoB.tris[i];
          const cx = (verts[t.a].x + verts[t.b].x + verts[t.c].x) / 3;
          const cy = (verts[t.a].y + verts[t.b].y + verts[t.c].y) / 3;
          const cz = (verts[t.a].z + verts[t.b].z + verts[t.c].z) / 3;
          if (classifyPointVsClosedShell(cx, cy, cz, infoA, surfTolSq) === 'inside') {
            hasStrictlyInside = true;
            break;
          }
        }
      }
    }
  }

  if (!hasTransverseCross && !hasStrictlyInside) {
    return { performed: false };
  }

  // Agregar segmentos coplanares usando únicamente aristas exteriores reales
  for (let i = 0; i < coplanarFacePairs.length; i++) {
    const [fA, fB] = coplanarFacePairs[i];
    const co = collectCoplanarFaceOverlapSegs(fA, fB, verts);
    for (let k = 0; k < co.segsForA.length; k++) pushFaceSeg(fA.fi, co.segsForA[k]);
    for (let k = 0; k < co.segsForB.length; k++) pushFaceSeg(fB.fi, co.segsForB[k]);
  }
  for (let i = 0; i < coplanarTriPairs.length; i++) {
    const [tA, tB] = coplanarTriPairs[i];
    const co = collectCoplanarTriBoundarySegs(tA, tB, verts, true);
    if (!co) continue;
    const fA = facesMeta[tA.faceIndex], fB = facesMeta[tB.faceIndex];
    for (let k = 0; k < co.segsForA.length; k++) {
      if (fA && fA.isPlanarConvex) pushFaceSeg(fA.fi, co.segsForA[k]);
      else pushTriSeg(tA.index, co.segsForA[k]);
    }
    for (let k = 0; k < co.segsForB.length; k++) {
      if (fB && fB.isPlanarConvex) pushFaceSeg(fB.fi, co.segsForB[k]);
      else pushTriSeg(tB.index, co.segsForB[k]);
    }
  }

  const coplanarTouchedFaces = new Set();
  for (let i = 0; i < coplanarFacePairs.length; i++) {
    coplanarTouchedFaces.add(coplanarFacePairs[i][0].fi);
    coplanarTouchedFaces.add(coplanarFacePairs[i][1].fi);
  }
  for (let i = 0; i < coplanarTriPairs.length; i++) {
    coplanarTouchedFaces.add(coplanarTriPairs[i][0].faceIndex);
    coplanarTouchedFaces.add(coplanarTriPairs[i][1].faceIndex);
  }

  const seamSnap = Math.max(1e-5, Math.min(tol * 0.25, diag * 2e-4));
  const chordVertTolSq = (seamSnap * 2.5) * (seamSnap * 2.5);

  const classifySubTriKeep = (pa, pb, pc, stNormal, stShell) => {
    const cx = (pa.x + pb.x + pc.x) / 3;
    const cy = (pa.y + pb.y + pc.y) / 3;
    const cz = (pa.z + pb.z + pc.z) / 3;
    const surfHolder = { tri: null };
    for (let s = 0; s < shellCount; s++) {
      if (s === stShell) continue;
      const sInfo = shellInfos[s];
      if (!sInfo.isClosed) continue;
      surfHolder.tri = null;
      const cls = classifyPointVsClosedShell(cx, cy, cz, sInfo, surfTolSq, surfHolder);
      if (cls === 'inside') return false;
      if (cls === 'surface' && surfHolder.tri) {
        const sn = surfHolder.tri.normal;
        const dot = sn.x * stNormal.x + sn.y * stNormal.y + sn.z * stNormal.z;
        if (dot < -0.9 || (dot > 0.9 && stShell > s)) {
          return false;
        }
        // Detectar sub-triángulos puente ("chord-bridge") sobre curvas transversales de intersección:
        // los 3 vértices caen sobre la otra malla y el centroide queda ligeramente dentro por sagitta
        if (Math.abs(dot) <= 0.9) {
          const da = minDistTriToBVH(pa.x, pa.y, pa.z, sInfo.bvh, sInfo.tris, sInfo.verts, chordVertTolSq);
          if (da.tri) {
            const db = minDistTriToBVH(pb.x, pb.y, pb.z, sInfo.bvh, sInfo.tris, sInfo.verts, chordVertTolSq);
            if (db.tri) {
              const dc = minDistTriToBVH(pc.x, pc.y, pc.z, sInfo.bvh, sInfo.tris, sInfo.verts, chordVertTolSq);
              if (dc.tri) {
                let odd = 0;
                for (let r = 0; r < 3; r++) {
                  const dir = _PARITY_DIRS[r];
                  if ((rayCountBVH(cx, cy, cz, dir[0], dir[1], dir[2], sInfo.bvh, sInfo.tris, sInfo.verts) & 1) === 1) {
                    odd++;
                  }
                }
                if (odd >= 2) return false;
              }
            }
          }
        }
      }
    }
    return true;
  };

  // Subdividir caras cortadas preservando intactas las caras no cortadas
  const splitVerts = verts.map((v) => ({ x: v.x, y: v.y, z: v.z }));

  const keptFaces = [];
  const keptUvs = [];
  const faceOrigins = [];
  let removedInsideCount = 0;

  for (let fi = 0; fi < editableMesh.faces.length; fi++) {
    const fInfo = facesMeta[fi];
    if (!fInfo) continue;

    const fSegs = faceSegs.get(fi);
    const anyTriSplit = fInfo.triRefs.some((t) => triSegs.has(t.index));

    // Caso 1: Cara planar convexa con segmentos de corte (split a nivel polígono sin diagonales falsas)
    if (fInfo.isPlanarConvex && fSegs && fSegs.length) {
      const polyPts3D = fInfo.indices.map((vi) => verts[vi]);
      const splitRes = splitConvexPolygonWithSegments(
        polyPts3D,
        fInfo.uvs,
        fInfo.pts2D,
        fInfo.origin,
        fInfo.uAxis,
        fInfo.vAxis,
        fSegs,
        seamSnap,
        fInfo.indices
      );
      if (splitRes && splitRes.tris.length) {
        const baseNewIdx = splitVerts.length;
        for (let k = 0; k < splitRes.newVerts.length; k++) {
          splitVerts.push(splitRes.newVerts[k]);
        }
        const mapLocalVert = (localVi) => {
          const g = splitRes.vertGlobalIndices[localVi];
          return g >= 0 ? g : baseNewIdx + (-g - 1);
        };
        for (let k = 0; k < splitRes.tris.length; k++) {
          const [ia, ib, ic] = splitRes.tris[k];
          const ga = mapLocalVert(ia);
          const gb = mapLocalVert(ib);
          const gc = mapLocalVert(ic);
          if (!classifySubTriKeep(splitVerts[ga], splitVerts[gb], splitVerts[gc], fInfo.normal, fInfo.shell)) {
            removedInsideCount++;
            continue;
          }
          keptFaces.push([ga, gb, gc]);
          keptUvs.push([splitRes.uvs[ia].slice(), splitRes.uvs[ib].slice(), splitRes.uvs[ic].slice()]);
          faceOrigins.push({ origFaceId: fi, shell: fInfo.shell, wasTouched: true });
        }
        continue;
      }
    }

    // Caso 2: Cara sin ningún corte -> preservar el polígono original completo (quad/N-gono) si sobrevive íntegro
    if ((!fSegs || !fSegs.length) && !anyTriSplit) {
      const triFlags = fInfo.triRefs.map((t) =>
        classifySubTriKeep(verts[t.a], verts[t.b], verts[t.c], t.normal, fInfo.shell)
      );
      const keepAll = triFlags.length > 0 && triFlags.every(Boolean);
      const dropAll = triFlags.length > 0 && triFlags.every((fl) => !fl);
      if (keepAll) {
        keptFaces.push(fInfo.indices.slice());
        keptUvs.push(fInfo.uvs.map((u) => u.slice()));
        faceOrigins.push({
          origFaceId: fi,
          shell: fInfo.shell,
          wasTouched: coplanarTouchedFaces.has(fi),
        });
        continue;
      }
      if (dropAll) {
        removedInsideCount += triFlags.length;
        continue;
      }
    }

    // Caso 3: Cara no planar / cóncava o parcialmente cortada por triángulos fallback
    for (let ti = 0; ti < fInfo.triRefs.length; ti++) {
      const t = fInfo.triRefs[ti];
      const tSegs = triSegs.get(t.index);
      if (tSegs && tSegs.length) {
        const triBasis = computePolygonBasis3D([verts[t.a], verts[t.b], verts[t.c]]);
        if (triBasis) {
          const splitRes = splitConvexPolygonWithSegments(
            [verts[t.a], verts[t.b], verts[t.c]],
            [t.uva, t.uvb, t.uvc],
            triBasis.pts2D,
            triBasis.origin,
            triBasis.uAxis,
            triBasis.vAxis,
            tSegs,
            seamSnap,
            [t.a, t.b, t.c]
          );
          if (splitRes && splitRes.tris.length) {
            const baseNewIdx = splitVerts.length;
            for (let k = 0; k < splitRes.newVerts.length; k++) {
              splitVerts.push(splitRes.newVerts[k]);
            }
            const mapLocalVert = (localVi) => {
              const g = splitRes.vertGlobalIndices[localVi];
              return g >= 0 ? g : baseNewIdx + (-g - 1);
            };
            for (let k = 0; k < splitRes.tris.length; k++) {
              const [ia, ib, ic] = splitRes.tris[k];
              const ga = mapLocalVert(ia);
              const gb = mapLocalVert(ib);
              const gc = mapLocalVert(ic);
              if (!classifySubTriKeep(splitVerts[ga], splitVerts[gb], splitVerts[gc], t.normal, t.shell)) {
                removedInsideCount++;
                continue;
              }
              keptFaces.push([ga, gb, gc]);
              keptUvs.push([splitRes.uvs[ia].slice(), splitRes.uvs[ib].slice(), splitRes.uvs[ic].slice()]);
              faceOrigins.push({ origFaceId: fi, shell: t.shell, wasTouched: true });
            }
            continue;
          }
        }
      }

      if (!classifySubTriKeep(verts[t.a], verts[t.b], verts[t.c], t.normal, t.shell)) {
        removedInsideCount++;
        continue;
      }
      keptFaces.push([t.a, t.b, t.c]);
      keptUvs.push([t.uva.slice(), t.uvb.slice(), t.uvc.slice()]);
      faceOrigins.push({
        origFaceId: fi,
        shell: t.shell,
        wasTouched: coplanarTouchedFaces.has(fi) || Boolean(anyTriSplit),
      });
    }
  }

  editableMesh.verts = splitVerts;
  editableMesh.faces = keptFaces;
  editableMesh.faceUvs = keptUvs;
  editableMesh.looseEdges = [];
  editableMesh.creases = new Map();
  editableMesh.invalidateTopology();

  return {
    performed: true,
    removedInsideCount,
    splitFaceCount: keptFaces.length,
    faceOrigins,
  };
}

