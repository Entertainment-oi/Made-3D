import { edgeKey } from "../EditableMesh.js";
import { computePolygonBasis3D } from "./polySplit.js";

export function computeFaceUnitNormal(face, verts) {
  const n = face.length;
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < n; i++) {
    const p = verts[face[i]];
    const q = verts[face[(i + 1) % n]];
    nx += (p.y - q.y) * (p.z + q.z);
    ny += (p.z - q.z) * (p.x + q.x);
    nz += (p.x - q.x) * (p.y + q.y);
  }
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-12) return null;
  return { x: nx / len, y: ny / len, z: nz / len };
}

function analyzeMergedRing2D(ring, verts, planeTol) {
  const n = ring.length;
  if (n < 3) return null;
  const pts = new Array(n);
  for (let i = 0; i < n; i++) pts[i] = verts[ring[i]];
  const basis = computePolygonBasis3D(pts);
  if (!basis || basis.area2 <= 1e-12) return null;
  if (basis.maxPlaneDist > planeTol) return null;

  const { pts2D } = basis;
  let trueCorners = 0;
  for (let i = 0; i < n; i++) {
    const prev = pts2D[(i - 1 + n) % n];
    const curr = pts2D[i];
    const next = pts2D[(i + 1) % n];
    const e1x = curr.x - prev.x, e1y = curr.y - prev.y;
    const e2x = next.x - curr.x, e2y = next.y - curr.y;
    const l1 = Math.hypot(e1x, e1y);
    const l2 = Math.hypot(e2x, e2y);
    if (l1 < 1e-8 || l2 < 1e-8) return null;
    const inv = 1 / (l1 * l2);
    const sinTurn = (e1x * e2y - e1y * e2x) * inv;
    const cosTurn = (e1x * e2x + e1y * e2y) * inv;
    if (sinTurn < -0.008) return null; // Esquina cóncava / reflex no permitida
    if (Math.abs(sinTurn) > 0.015 || cosTurn < 0.999) trueCorners++;
  }
  return { trueCorners, basis };
}

function tryBuildMergedFace(fA, uvA, fB, uvB, u, v, verts, planeTol) {
  const nA = fA.length, nB = fB.length;
  let ia = -1, p = -1, q = -1;
  for (let i = 0; i < nA; i++) {
    const a = fA[i], b = fA[(i + 1) % nA];
    if ((a === u && b === v) || (a === v && b === u)) {
      ia = i; p = a; q = b;
      break;
    }
  }
  if (ia < 0) return null;

  let ib = -1;
  for (let i = 0; i < nB; i++) {
    if (fB[i] === q && fB[(i + 1) % nB] === p) {
      ib = i;
      break;
    }
  }
  if (ib < 0) return null;

  const ring = [];
  const uvs = [];
  for (let k = 1; k <= nA; k++) {
    const idx = (ia + k) % nA;
    ring.push(fA[idx]);
    uvs.push((uvA[idx] || [0, 0]).slice());
  }
  for (let k = 2; k < nB; k++) {
    const idx = (ib + k) % nB;
    ring.push(fB[idx]);
    uvs.push((uvB[idx] || [0, 0]).slice());
  }

  if (ring.length < 3) return null;
  if (new Set(ring).size !== ring.length) return null;

  const info = analyzeMergedRing2D(ring, verts, planeTol);
  if (!info) return null;
  return { ring, uvs, trueCorners: info.trueCorners };
}

function mergeCoplanarFacesPass(
  editableMesh,
  faceOrigins,
  planeTol,
  allowCrossFace,
  normalDotMin = 0.9997,
  maxCrossCorners = 4
) {
  const verts = editableMesh.verts;
  let totalMerged = 0;

  for (let iter = 0; iter < 64; iter++) {
    const F = editableMesh.faces.length;
    if (F < 2) break;
    const topo = editableMesh.getTopology();
    const normals = new Array(F);
    for (let fi = 0; fi < F; fi++) {
      normals[fi] = computeFaceUnitNormal(editableMesh.faces[fi], verts);
    }

    // Buscar el mejor par candidato (priorizando mismo origFaceId -> quads <= 4 esquinas -> aristas más largas)
    const candidates = [];
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      if (!e || e.faces.length !== 2) continue;
      const fa = e.faces[0], fb = e.faces[1];
      if (fa === fb) continue;
      const normA = normals[fa], normB = normals[fb];
      if (!normA || !normB) continue;
      if (normA.x * normB.x + normA.y * normB.y + normA.z * normB.z < normalDotMin) continue;

      const origA = faceOrigins ? faceOrigins[fa] : null;
      const origB = faceOrigins ? faceOrigins[fb] : null;
      const sameOrig = Boolean(origA && origB && origA.origFaceId >= 0 && origA.origFaceId === origB.origFaceId);
      if (!sameOrig) {
        if (!allowCrossFace) continue;
        if (origA && origB && !origA.wasTouched && !origB.wasTouched) continue;
      }

      const merged = tryBuildMergedFace(
        editableMesh.faces[fa],
        editableMesh.faceUvs[fa] || [],
        editableMesh.faces[fb],
        editableMesh.faceUvs[fb] || [],
        e.a,
        e.b,
        verts,
        planeTol
      );
      if (!merged) continue;
      if (!sameOrig && merged.trueCorners > maxCrossCorners) continue;

      const pa = verts[e.a], pb = verts[e.b];
      const edgeLenSq = (pb.x - pa.x) ** 2 + (pb.y - pa.y) ** 2 + (pb.z - pa.z) ** 2;
      const priority =
        (sameOrig ? 1e6 : 0) +
        (merged.trueCorners <= 4 ? 1e4 : 0) -
        merged.trueCorners * 100 +
        Math.min(100, edgeLenSq);

      candidates.push({ fa, fb, merged, origA, origB, priority });
    }

    if (!candidates.length) break;
    candidates.sort((x, y) => y.priority - x.priority);

    const usedFace = new Uint8Array(F);
    const replaceWith = new Map();
    const dropFace = new Uint8Array(F);
    let mergedThisPass = 0;

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (usedFace[c.fa] || usedFace[c.fb]) continue;
      usedFace[c.fa] = 1;
      usedFace[c.fb] = 1;
      dropFace[c.fb] = 1;
      replaceWith.set(c.fa, c);
      mergedThisPass++;
    }

    if (!mergedThisPass) break;
    totalMerged += mergedThisPass;

    const nextFaces = [];
    const nextUvs = [];
    const nextOrigins = faceOrigins ? [] : null;
    for (let fi = 0; fi < F; fi++) {
      if (dropFace[fi]) continue;
      const rep = replaceWith.get(fi);
      if (rep) {
        nextFaces.push(rep.merged.ring);
        nextUvs.push(rep.merged.uvs);
        if (nextOrigins) {
          nextOrigins.push({
            origFaceId: rep.origA && rep.origB && rep.origA.origFaceId === rep.origB.origFaceId
              ? rep.origA.origFaceId
              : -1,
            shell: rep.origA ? rep.origA.shell : -1,
            wasTouched: true,
          });
        }
      } else {
        nextFaces.push(editableMesh.faces[fi]);
        nextUvs.push(editableMesh.faceUvs[fi] || editableMesh.faces[fi].map(() => [0, 0]));
        if (nextOrigins) nextOrigins.push(faceOrigins[fi]);
      }
    }
    editableMesh.faces = nextFaces;
    editableMesh.faceUvs = nextUvs;
    if (faceOrigins && nextOrigins) {
      faceOrigins.splice(0, faceOrigins.length, ...nextOrigins);
    }
    editableMesh.invalidateTopology();
  }

  return totalMerged;
}

function dissolveFlatInteriorVertices(editableMesh, faceOrigins, planeTol, normalDotMin = 0.9997) {
  let dissolved = 0;
  const verts = editableMesh.verts;

  for (let pass = 0; pass < 8; pass++) {
    let changedPass = false;
    const topo = editableMesh.getTopology();
    const F = editableMesh.faces.length;
    const normals = new Array(F);
    for (let fi = 0; fi < F; fi++) {
      normals[fi] = computeFaceUnitNormal(editableMesh.faces[fi], verts);
    }

    const removedFaces = new Uint8Array(F);
    const addedFaces = [];
    const addedUvs = [];
    const addedOrigins = [];

    for (let vi = 0; vi < verts.length; vi++) {
      const incEdges = topo.vertEdges[vi];
      const incFaces = topo.vertFaces[vi];
      if (!incEdges || !incFaces || incFaces.length < 3 || incFaces.length !== incEdges.length) continue;

      let skip = false;
      let anyTouched = !faceOrigins;
      for (let i = 0; i < incEdges.length; i++) {
        const e = topo.edges[incEdges[i]];
        if (!e || e.faces.length !== 2) { skip = true; break; }
      }
      if (skip) continue;

      for (let i = 0; i < incFaces.length; i++) {
        const fi = incFaces[i];
        if (removedFaces[fi] || !normals[fi]) { skip = true; break; }
        if (faceOrigins && faceOrigins[fi]?.wasTouched) anyTouched = true;
      }
      if (skip || !anyTouched) continue;

      const refN = normals[incFaces[0]];
      const pV = verts[vi];
      let coplanar = true;
      for (let i = 0; i < incFaces.length; i++) {
        const fi = incFaces[i];
        const ni = normals[fi];
        if (ni.x * refN.x + ni.y * refN.y + ni.z * refN.z < normalDotMin) {
          coplanar = false;
          break;
        }
        const f = editableMesh.faces[fi];
        for (let k = 0; k < f.length; k++) {
          const p = verts[f[k]];
          const d = Math.abs((p.x - pV.x) * refN.x + (p.y - pV.y) * refN.y + (p.z - pV.z) * refN.z);
          if (d > planeTol) { coplanar = false; break; }
        }
        if (!coplanar) break;
      }
      if (!coplanar) continue;

      // Construir anillo exterior ordenado alrededor de vi
      const byStart = new Map();
      let validRing = true;
      for (let i = 0; i < incFaces.length; i++) {
        const fi = incFaces[i];
        const f = editableMesh.faces[fi];
        const fUv = editableMesh.faceUvs[fi] || f.map(() => [0, 0]);
        const pos = f.indexOf(vi);
        if (pos < 0) { validRing = false; break; }
        const n = f.length;
        const startV = f[(pos + 1) % n];
        const endV = f[(pos - 1 + n) % n];
        if (byStart.has(startV)) { validRing = false; break; }
        const chain = [];
        const chainUv = [];
        for (let step = 1; step < n - 1; step++) {
          const idx = (pos + step) % n;
          chain.push(f[idx]);
          chainUv.push((fUv[idx] || [0, 0]).slice());
        }
        byStart.set(startV, { startV, endV, chain, chainUv, origId: faceOrigins ? faceOrigins[fi]?.origFaceId : -1 });
      }
      if (!validRing || byStart.size !== incFaces.length) continue;

      const firstEntry = byStart.values().next().value;
      const loop = [];
      const loopUv = [];
      let cur = firstEntry;
      let visited = 0;
      const origSet = new Set();
      while (cur && visited < incFaces.length) {
        visited++;
        origSet.add(cur.origId);
        for (let k = 0; k < cur.chain.length; k++) {
          loop.push(cur.chain[k]);
          loopUv.push(cur.chainUv[k]);
        }
        cur = byStart.get(cur.endV);
      }
      if (visited !== incFaces.length || !cur || cur.startV !== firstEntry.startV) continue;
      if (loop.length < 3 || new Set(loop).size !== loop.length) continue;

      const ringInfo = analyzeMergedRing2D(loop, verts, planeTol);
      const sameOrigAll = origSet.size === 1 && !origSet.has(-1);
      if (ringInfo && (sameOrigAll || ringInfo.trueCorners <= 6)) {
        for (let i = 0; i < incFaces.length; i++) removedFaces[incFaces[i]] = 1;
        addedFaces.push(loop);
        addedUvs.push(loopUv);
        addedOrigins.push({
          origFaceId: sameOrigAll ? firstEntry.origId : -1,
          shell: faceOrigins ? faceOrigins[incFaces[0]]?.shell ?? -1 : -1,
          wasTouched: true,
        });
        dissolved++;
        changedPass = true;
      }
    }

    if (!changedPass) break;

    const nextFaces = [];
    const nextUvs = [];
    const nextOrigins = faceOrigins ? [] : null;
    for (let fi = 0; fi < F; fi++) {
      if (removedFaces[fi]) continue;
      nextFaces.push(editableMesh.faces[fi]);
      nextUvs.push(editableMesh.faceUvs[fi] || editableMesh.faces[fi].map(() => [0, 0]));
      if (nextOrigins) nextOrigins.push(faceOrigins[fi]);
    }
    for (let i = 0; i < addedFaces.length; i++) {
      nextFaces.push(addedFaces[i]);
      nextUvs.push(addedUvs[i]);
      if (nextOrigins) nextOrigins.push(addedOrigins[i]);
    }
    editableMesh.faces = nextFaces;
    editableMesh.faceUvs = nextUvs;
    if (faceOrigins && nextOrigins) {
      faceOrigins.splice(0, faceOrigins.length, ...nextOrigins);
    }
    editableMesh.invalidateTopology();
  }

  return dissolved;
}

function dissolveCollinearVertices(editableMesh, faceOrigins, edgeTol, collinearDotMax = -0.9999) {
  let dissolved = 0;
  const verts = editableMesh.verts;

  for (let pass = 0; pass < 12; pass++) {
    let changedPass = false;
    const topo = editableMesh.getTopology();
    const activeEdges = new Set();

    for (let vi = 0; vi < verts.length; vi++) {
      const incEdges = topo.vertEdges[vi];
      const incFaces = topo.vertFaces[vi];
      if (!incEdges || !incFaces || incEdges.length !== 2 || incFaces.length !== 2) continue;
      if (incFaces[0] === incFaces[1]) continue;

      const e0 = topo.edges[incEdges[0]];
      const e1 = topo.edges[incEdges[1]];
      if (!e0 || !e1 || e0.faces.length !== 2 || e1.faces.length !== 2) continue;

      const a = e0.a === vi ? e0.b : e0.a;
      const b = e1.a === vi ? e1.b : e1.a;
      if (a === b) continue;

      const f0 = editableMesh.faces[incFaces[0]];
      const f1 = editableMesh.faces[incFaces[1]];
      if (!f0 || !f1 || f0.length < 4 || f1.length < 4) continue;

      const abKey = edgeKey(a, b);
      if (topo.edgeMap.has(abKey) || activeEdges.has(abKey)) continue;

      if (faceOrigins && !faceOrigins[incFaces[0]]?.wasTouched && !faceOrigins[incFaces[1]]?.wasTouched) continue;

      const pv = verts[vi], pa = verts[a], pb = verts[b];
      const dax = pa.x - pv.x, day = pa.y - pv.y, daz = pa.z - pv.z;
      const dbx = pb.x - pv.x, dby = pb.y - pv.y, dbz = pb.z - pv.z;
      const la = Math.hypot(dax, day, daz);
      const lb = Math.hypot(dbx, dby, dbz);
      if (la < 1e-8 || lb < 1e-8) continue;
      const dot = (dax * dbx + day * dby + daz * dbz) / (la * lb);
      if (dot > collinearDotMax) continue;

      // Comprobar distancia perpendicular de pv al segmento ab
      const abx = pb.x - pa.x, aby = pb.y - pa.y, abz = pb.z - pa.z;
      const abSq = abx * abx + aby * aby + abz * abz;
      if (abSq < 1e-14) continue;
      const t = ((pv.x - pa.x) * abx + (pv.y - pa.y) * aby + (pv.z - pa.z) * abz) / abSq;
      if (t <= 0 || t >= 1) continue;
      const px = pa.x + abx * t, py = pa.y + aby * t, pz = pa.z + abz * t;
      if (Math.hypot(pv.x - px, pv.y - py, pv.z - pz) > edgeTol * 0.5) continue;

      const pos0 = f0.indexOf(vi);
      const pos1 = f1.indexOf(vi);
      if (pos0 < 0 || pos1 < 0) continue;
      const prev0 = f0[(pos0 - 1 + f0.length) % f0.length];
      const next0 = f0[(pos0 + 1) % f0.length];
      const prev1 = f1[(pos1 - 1 + f1.length) % f1.length];
      const next1 = f1[(pos1 + 1) % f1.length];
      if (!((prev0 === a && next0 === b) || (prev0 === b && next0 === a))) continue;
      if (!((prev1 === a && next1 === b) || (prev1 === b && next1 === a))) continue;

      f0.splice(pos0, 1);
      if (editableMesh.faceUvs[incFaces[0]]) editableMesh.faceUvs[incFaces[0]].splice(pos0, 1);
      f1.splice(pos1, 1);
      if (editableMesh.faceUvs[incFaces[1]]) editableMesh.faceUvs[incFaces[1]].splice(pos1, 1);
      if (faceOrigins) {
        faceOrigins[incFaces[0]].wasTouched = true;
        faceOrigins[incFaces[1]].wasTouched = true;
      }
      activeEdges.add(abKey);
      dissolved++;
      changedPass = true;
      break; // re-indexar topología de forma segura tras modificar caras
    }

    if (!changedPass) break;
    editableMesh.invalidateTopology();
  }

  return dissolved;
}

export function simplifyUnionTopology(editableMesh, faceOrigins = null, {
  planeTol = 1e-4,
  edgeTol = 1e-3,
  solidity = 0.8,
} = {}) {
  if (!editableMesh || editableMesh.faces.length < 2) return { mergedFaces: 0, dissolvedVerts: 0 };

  const rawSolidity = Number(solidity);
  const s = Number.isFinite(rawSolidity) ? Math.max(0, Math.min(1, rawSolidity)) : 0.8;
  if (s <= 0) {
    return { mergedFaces: 0, dissolvedVerts: 0 };
  }

  const allowCrossFace = s >= 0.45;
  const allowCollinearDissolve = s >= 0.45;
  const normalDotMin = s >= 0.85
    ? 0.9996 - ((s - 0.85) / 0.15) * 0.0026
    : 0.9999 - s * 0.0003;
  const effPlaneTol = planeTol * (s >= 0.85 ? 1 + ((s - 0.85) / 0.15) * 1.5 : 0.5 + s * 0.625);
  const effEdgeTol = edgeTol * (s >= 0.85 ? 1 + ((s - 0.85) / 0.15) * 0.75 : 0.6 + s * 0.5);
  const maxCrossCorners = s >= 0.95 ? 6 : 4;
  const collinearDotMax = -(0.99995 - s * 0.00025);

  let mergedFaces = 0;
  let dissolvedVerts = 0;

  for (let outer = 0; outer < 4; outer++) {
    let changed = false;
    // 1. Restaurar sub-triángulos de una misma cara original (sin diagonales internas innecesarias)
    const m1 = mergeCoplanarFacesPass(editableMesh, faceOrigins, effPlaneTol, false, normalDotMin, maxCrossCorners);
    if (m1 > 0) { mergedFaces += m1; changed = true; }

    // 2. Eliminar vértices interiores coplanares atrapados entre sub-parches
    const d1 = dissolveFlatInteriorVertices(editableMesh, faceOrigins, effPlaneTol, normalDotMin);
    if (d1 > 0) { dissolvedVerts += d1; changed = true; }

    // 3. Fusionar caras coplanares alineadas entre parches vecinos formando rectángulos/quads limpios
    if (allowCrossFace) {
      const m2 = mergeCoplanarFacesPass(editableMesh, faceOrigins, effPlaneTol, true, normalDotMin, maxCrossCorners);
      if (m2 > 0) { mergedFaces += m2; changed = true; }
    }

    // 4. Eliminar vértices de costura colineales de grado 2 sobre aristas rectas
    if (allowCollinearDissolve) {
      const d2 = dissolveCollinearVertices(editableMesh, faceOrigins, effEdgeTol, collinearDotMax);
      if (d2 > 0) { dissolvedVerts += d2; changed = true; }
    }

    if (!changed) break;
  }

  return { mergedFaces, dissolvedVerts };
}

// ============================================================================
// Saneamiento No-Manifold, Colapso de Astillas y Suavizado de Pegue (Fillet)
// ============================================================================

function computeFaceAreaSq3D(face, verts) {
  if (!face || face.length < 3) return 0;
  const p0 = verts[face[0]];
  let nx = 0, ny = 0, nz = 0;
  for (let i = 1; i + 1 < face.length; i++) {
    const p1 = verts[face[i]];
    const p2 = verts[face[i + 1]];
    const ax = p1.x - p0.x, ay = p1.y - p0.y, az = p1.z - p0.z;
    const bx = p2.x - p0.x, by = p2.y - p0.y, bz = p2.z - p0.z;
    nx += ay * bz - az * by;
    ny += az * bx - ax * bz;
    nz += ax * by - ay * bx;
  }
  return 0.25 * (nx * nx + ny * ny + nz * nz);
}

export function pruneNonManifoldFlaps(editableMesh, faceOrigins = null, { sealPinholes = false } = {}) {
  if (!editableMesh || editableMesh.faces.length < 2) {
    return { removed: 0, sealed: 0 };
  }

  let removedTotal = 0;
  let sealedTotal = 0;
  const verts = editableMesh.verts;

  // 1. Eliminar caras exactamente duplicadas o con el mismo conjunto de vértices en sentido opuesto
  {
    const F = editableMesh.faces.length;
    const removed = new Uint8Array(F);
    const sigGroups = new Map();
    const normals = new Array(F);
    for (let fi = 0; fi < F; fi++) {
      const f = editableMesh.faces[fi];
      normals[fi] = computeFaceUnitNormal(f, verts);
      const sig = f.slice().sort((a, b) => a - b).join(',');
      let list = sigGroups.get(sig);
      if (!list) { list = []; sigGroups.set(sig, list); }
      list.push(fi);
    }
    let dropped = 0;
    for (const list of sigGroups.values()) {
      if (list.length < 2) continue;
      for (let i = 0; i < list.length; i++) {
        const fa = list[i];
        if (removed[fa] || !normals[fa]) continue;
        for (let j = i + 1; j < list.length; j++) {
          const fb = list[j];
          if (removed[fb] || !normals[fb]) continue;
          const dot = normals[fa].x * normals[fb].x + normals[fa].y * normals[fb].y + normals[fa].z * normals[fb].z;
          if (dot < -0.5) {
            removed[fa] = 1;
            removed[fb] = 1;
            dropped += 2;
            break;
          } else if (dot > 0.8) {
            removed[fb] = 1;
            dropped += 1;
          }
        }
      }
    }
    if (dropped > 0) {
      const nextFaces = [];
      const nextUvs = [];
      const nextOrigins = faceOrigins ? [] : null;
      for (let fi = 0; fi < F; fi++) {
        if (removed[fi]) continue;
        nextFaces.push(editableMesh.faces[fi]);
        nextUvs.push(editableMesh.faceUvs[fi] || editableMesh.faces[fi].map(() => [0, 0]));
        if (nextOrigins) nextOrigins.push(faceOrigins[fi]);
      }
      editableMesh.faces = nextFaces;
      editableMesh.faceUvs = nextUvs;
      if (faceOrigins && nextOrigins) faceOrigins.splice(0, faceOrigins.length, ...nextOrigins);
      editableMesh.invalidateTopology();
      removedTotal += dropped;
    }
  }

  // 2. Poda voraz basada en reducción de defecto de arista:
  // Elimina pestañas colgantes y triángulos puente en aristas con >= 3 caras sin abrir mallas válidas.
  const edgeDefect = (c) => (c <= 0 || c === 2 ? 0 : c === 1 ? 1 : (c - 2) * 1.5);

  for (let pass = 0; pass < 16; pass++) {
    const F = editableMesh.faces.length;
    if (F < 3) break;
    const topo = editableMesh.getTopology();
    let hasNonManifold = false;
    for (let ei = 0; ei < topo.edges.length; ei++) {
      if (topo.edges[ei].faces.length >= 3) {
        hasNonManifold = true;
        break;
      }
    }
    if (!hasNonManifold) break;

    const edgeCounts = new Int32Array(topo.edges.length);
    for (let ei = 0; ei < topo.edges.length; ei++) {
      edgeCounts[ei] = topo.edges[ei].faces.length;
    }

    const candidates = [];
    const candidateSeen = new Uint8Array(F);
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      if (e.faces.length < 3) continue;
      for (let k = 0; k < e.faces.length; k++) {
        const fi = e.faces[k];
        if (candidateSeen[fi]) continue;
        candidateSeen[fi] = 1;
        const fe = topo.faceEdges[fi] || [];
        const uniqueEdges = [];
        const edgeSeen = new Set();
        let gain = 0;
        for (let m = 0; m < fe.length; m++) {
          const eIdx = fe[m];
          if (edgeSeen.has(eIdx)) continue;
          edgeSeen.add(eIdx);
          uniqueEdges.push(eIdx);
          const c = edgeCounts[eIdx];
          gain += edgeDefect(c) - edgeDefect(c - 1);
        }
        if (gain > 0.05) {
          candidates.push({
            fi,
            uniqueEdges,
            gain,
            wasTouched: faceOrigins?.[fi]?.wasTouched ? 1 : 0,
            areaSq: computeFaceAreaSq3D(editableMesh.faces[fi], verts),
          });
        }
      }
    }

    if (!candidates.length) break;
    candidates.sort((a, b) => {
      const dg = Math.round(b.gain * 100) - Math.round(a.gain * 100);
      if (dg !== 0) return dg;
      if (b.wasTouched !== a.wasTouched) return b.wasTouched - a.wasTouched;
      return a.areaSq - b.areaSq;
    });

    const removed = new Uint8Array(F);
    let removedHere = 0;
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      let touchesNM = false;
      let curGain = 0;
      for (let m = 0; m < cand.uniqueEdges.length; m++) {
        const eIdx = cand.uniqueEdges[m];
        const c = edgeCounts[eIdx];
        if (c >= 3) touchesNM = true;
        curGain += edgeDefect(c) - edgeDefect(c - 1);
      }
      if (!touchesNM || curGain <= 0.05) continue;
      removed[cand.fi] = 1;
      removedHere++;
      for (let m = 0; m < cand.uniqueEdges.length; m++) {
        edgeCounts[cand.uniqueEdges[m]]--;
      }
    }

    if (!removedHere) break;
    removedTotal += removedHere;

    const nextFaces = [];
    const nextUvs = [];
    const nextOrigins = faceOrigins ? [] : null;
    for (let fi = 0; fi < F; fi++) {
      if (removed[fi]) continue;
      nextFaces.push(editableMesh.faces[fi]);
      nextUvs.push(editableMesh.faceUvs[fi] || editableMesh.faces[fi].map(() => [0, 0]));
      if (nextOrigins) nextOrigins.push(faceOrigins[fi]);
    }
    editableMesh.faces = nextFaces;
    editableMesh.faceUvs = nextUvs;
    if (faceOrigins && nextOrigins) faceOrigins.splice(0, faceOrigins.length, ...nextOrigins);
    editableMesh.invalidateTopology();
  }

  // 3. Sellar poros aislados de exactamente 3 aristas de borde (1 triángulo faltante)
  if (sealPinholes && editableMesh.faces.length >= 6) {
    const topo = editableMesh.getTopology();
    const bAdj = new Map();
    const addAdj = (u, v, fi) => {
      let arr = bAdj.get(u);
      if (!arr) { arr = []; bAdj.set(u, arr); }
      arr.push({ other: v, fi });
    };
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      if (e.faces.length !== 1) continue;
      addAdj(e.a, e.b, e.faces[0]);
      addAdj(e.b, e.a, e.faces[0]);
    }

    if (bAdj.size >= 3) {
      const existingTriSigs = new Set();
      for (let fi = 0; fi < editableMesh.faces.length; fi++) {
        const f = editableMesh.faces[fi];
        if (f.length === 3) {
          existingTriSigs.add(f.slice().sort((x, y) => x - y).join(','));
        }
      }
      const visitedTri = new Set();
      let added = 0;
      for (const [a, listA] of bAdj.entries()) {
        if (listA.length !== 2) continue;
        const b = listA[0].other;
        const c = listA[1].other;
        if (b === c || a === b || a === c) continue;
        const listB = bAdj.get(b);
        const listC = bAdj.get(c);
        if (!listB || !listC || listB.length !== 2 || listC.length !== 2) continue;
        if (!listB.some((x) => x.other === c)) continue;

        const sig = [a, b, c].sort((x, y) => x - y).join(',');
        if (visitedTri.has(sig) || existingTriSigs.has(sig)) continue;
        visitedTri.add(sig);

        // Determinar devanado opuesto a la cara adyacente sobre la arista (a, b)
        const adjFace = editableMesh.faces[listA[0].fi];
        const idxA = adjFace.indexOf(a);
        const nextV = adjFace[(idxA + 1) % adjFace.length];
        const newFace = nextV === b ? [b, a, c] : [a, b, c];
        if (computeFaceAreaSq3D(newFace, verts) <= 1e-16) continue;

        editableMesh.faces.push(newFace);
        editableMesh.faceUvs.push([[0, 0], [0, 0], [0, 0]]);
        if (faceOrigins) {
          faceOrigins.push({
            origFaceId: -1,
            shell: faceOrigins[listA[0].fi]?.shell ?? -1,
            wasTouched: true,
          });
        }
        existingTriSigs.add(sig);
        added++;
        sealedTotal++;
      }
      if (added > 0) editableMesh.invalidateTopology();
    }
  }

  return { removed: removedTotal, sealed: sealedTotal };
}

