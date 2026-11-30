import { Vec3 } from "../../math/Vec3.js";
import { Mat4 } from "../../math/Mat4.js";
import { edgeKey } from "./mathHelpers.js";
import {
  performVolumetricUnionIfNeeded,
  performOrganicSdfUnion,
  simplifyUnionTopology,
  pruneNonManifoldFlaps,
  collapseTinySeamSlivers,
  smoothUnionSeam,
} from "../MeshUnion.js";

export function mergeByDistanceImpl(mesh, threshold = 0.005, onlyVertices = null, { dedupeFaces = true, iterative = true, faceTags = null } = {}) {
  const distTol = Math.max(1e-7, Number(threshold) || 0.005);
  const tolSq = distTol * distTol;
  const cell = distTol;
  const invCell = 1 / cell;

  let activeFilter = null;
  if (onlyVertices && onlyVertices.size >= 2) {
    activeFilter = new Set();
    for (const vi of onlyVertices) {
      if (vi >= 0 && vi < mesh.verts.length) activeFilter.add(vi);
    }
    if (activeFilter.size < 2) return { changed: false, mergedCount: 0, selected: new Set() };
  }

  let totalMerged = 0;
  const mergedRepRefs = new Set();
  const maxIters = iterative ? 8 : 1;

  for (let iter = 0; iter < maxIters; iter++) {
    const V = mesh.verts.length;
    if (V < 2) break;

    const candidates = [];
    if (activeFilter) {
      for (const vi of activeFilter) {
        if (vi >= 0 && vi < V) candidates.push(vi);
      }
      candidates.sort((a, b) => a - b);
    } else {
      for (let vi = 0; vi < V; vi++) candidates.push(vi);
    }
    if (candidates.length < 2) break;

    const buckets = new Map();
    const parent = new Int32Array(V);
    for (let i = 0; i < V; i++) parent[i] = i;

    const find = (x) => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const unite = (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra === rb) return;
      if (ra < rb) parent[rb] = ra;
      else parent[ra] = rb;
    };

    for (let ci = 0; ci < candidates.length; ci++) {
      const vi = candidates[ci];
      const p = mesh.verts[vi];
      const gx = Math.floor(p.x * invCell);
      const gy = Math.floor(p.y * invCell);
      const gz = Math.floor(p.z * invCell);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const key = `${gx + dx},${gy + dy},${gz + dz}`;
            const list = buckets.get(key);
            if (!list) continue;
            for (let j = 0; j < list.length; j++) {
              const uj = list[j];
              const q = mesh.verts[uj];
              const ddx = p.x - q.x, ddy = p.y - q.y, ddz = p.z - q.z;
              if (ddx * ddx + ddy * ddy + ddz * ddz <= tolSq) {
                unite(vi, uj);
              }
            }
          }
        }
      }
      const ownKey = `${gx},${gy},${gz}`;
      let arr = buckets.get(ownKey);
      if (!arr) { arr = []; buckets.set(ownKey, arr); }
      arr.push(vi);
    }

    const clusters = new Map();
    for (let ci = 0; ci < candidates.length; ci++) {
      const vi = candidates[ci];
      const r = find(vi);
      let grp = clusters.get(r);
      if (!grp) { grp = []; clusters.set(r, grp); }
      grp.push(vi);
    }

    let mergedCount = 0;
    const rawRemap = new Int32Array(V);
    for (let i = 0; i < V; i++) rawRemap[i] = i;

    for (const [rep, grp] of clusters.entries()) {
      if (grp.length <= 1) continue;
      mergedCount += grp.length - 1;
      let sx = 0, sy = 0, sz = 0;
      for (let i = 0; i < grp.length; i++) {
        const p = mesh.verts[grp[i]];
        sx += p.x; sy += p.y; sz += p.z;
        rawRemap[grp[i]] = rep;
      }
      const inv = 1 / grp.length;
      const repObj = { x: sx * inv, y: sy * inv, z: sz * inv };
      mesh.verts[rep] = repObj;
      mergedRepRefs.add(repObj);
    }

    if (mergedCount === 0) break;
    totalMerged += mergedCount;

    const nextFaces = [];
    const nextFaceUvs = [];
    const nextFaceTags = Array.isArray(faceTags) ? [] : null;
    const seenFaces = new Set();

    for (let fi = 0; fi < mesh.faces.length; fi++) {
      const f = mesh.faces[fi];
      const fUv = mesh.faceUvs[fi] || [];
      const ring = [];
      const ringUv = [];
      for (let i = 0; i < f.length; i++) {
        const nv = rawRemap[f[i]];
        if (!ring.length || ring[ring.length - 1] !== nv) {
          ring.push(nv);
          ringUv.push((fUv[i] || [0, 0]).slice());
        }
      }
      if (ring.length > 1 && ring[ring.length - 1] === ring[0]) {
        ring.pop();
        ringUv.pop();
      }
      const uniq = new Set(ring);
      if (ring.length < 3 || uniq.size < 3) continue;
      if (dedupeFaces) {
        const canon = ring.slice().sort((a, b) => a - b).join(',');
        if (seenFaces.has(canon)) continue;
        seenFaces.add(canon);
      }
      nextFaces.push(ring);
      nextFaceUvs.push(ringUv);
      if (nextFaceTags) nextFaceTags.push(faceTags[fi]);
    }

    const looseSet = new Set();
    const nextLoose = [];
    for (let li = 0; li < mesh.looseEdges.length; li++) {
      const a = rawRemap[mesh.looseEdges[li][0]];
      const b = rawRemap[mesh.looseEdges[li][1]];
      if (a === b) continue;
      const k = edgeKey(a, b);
      if (!looseSet.has(k)) {
        looseSet.add(k);
        nextLoose.push([a, b]);
      }
    }

    const filterRefs = activeFilter ? [...activeFilter].map((vi) => mesh.verts[rawRemap[vi]]) : null;

    mesh.faces = nextFaces;
    mesh.faceUvs = nextFaceUvs;
    if (nextFaceTags) {
      faceTags.splice(0, faceTags.length, ...nextFaceTags);
    }
    mesh.looseEdges = nextLoose;
    mesh._remapCreases(rawRemap);
    mesh.pruneUnusedVertices();

    if (filterRefs) {
      activeFilter = new Set();
      for (let i = 0; i < filterRefs.length; i++) {
        const idx = mesh.verts.indexOf(filterRefs[i]);
        if (idx >= 0) activeFilter.add(idx);
      }
    }
  }

  if (totalMerged === 0) {
    return { changed: false, mergedCount: 0, selected: new Set() };
  }

  const selectedVerts = new Set();
  for (const ref of mergedRepRefs) {
    const idx = mesh.verts.indexOf(ref);
    if (idx >= 0) selectedVerts.add(idx);
  }

  return { changed: true, mergedCount: totalMerged, selected: selectedVerts };
}

export function weldShellsImpl(mesh, {
  threshold = 0.02,
  removeInteriorFaces = true,
  stitchTJunctions = true,
  solidity = 0.8,
  seamSmooth = 0,
  remeshOrganic = false,
  shellIds = null,
} = {}) {
  const tol = Math.max(1e-6, Number(threshold) || 0.02);
  const prevVertCount = mesh.verts.length;
  let totalMergedVerts = 0;
  let totalRemovedInterior = 0;
  let totalStitchedEdges = 0;
  let didUnion = false;
  let didOrganicUnion = false;
  let faceOrigins = null;

  // Escala de la malla para proteger triángulos finos de corte booleano frente a colapsos
  let gMinX = Infinity, gMinY = Infinity, gMinZ = Infinity;
  let gMaxX = -Infinity, gMaxY = -Infinity, gMaxZ = -Infinity;
  for (let i = 0; i < mesh.verts.length; i++) {
    const p = mesh.verts[i];
    if (p.x < gMinX) gMinX = p.x; if (p.x > gMaxX) gMaxX = p.x;
    if (p.y < gMinY) gMinY = p.y; if (p.y > gMaxY) gMaxY = p.y;
    if (p.z < gMinZ) gMinZ = p.z; if (p.z > gMaxZ) gMaxZ = p.z;
  }
  const diag = Math.hypot(gMaxX - gMinX, gMaxY - gMinY, gMaxZ - gMinZ) || 1;

  // 0. Unión orgánica única (SDF + Surface Nets) o unión booleana sólida si existen 2+ shells
  if (removeInteriorFaces && mesh.faces.length >= 2) {
    if (remeshOrganic) {
      const organicRes = performOrganicSdfUnion(mesh, {
        shellIds,
        seamSmooth,
        solidity,
      });
      if (organicRes && organicRes.performed) {
        didUnion = true;
        didOrganicUnion = true;
        totalRemovedInterior += organicRes.removedInsideCount || 0;
      }
    }
    if (!didOrganicUnion) {
      const unionRes = performVolumetricUnionIfNeeded(mesh, {
        threshold: tol,
        shellIds,
      });
      if (unionRes && unionRes.performed) {
        didUnion = true;
        totalRemovedInterior += unionRes.removedInsideCount || 0;
        faceOrigins = unionRes.faceOrigins || null;
      }
    }
  }

  if (!didOrganicUnion) {

  // Tras un corte booleano exacto, limitar el soldado posterior a tolerancia de costura fina para
  // no colapsar micro-triángulos legítimos en la curva de intersección (evita aristas de 4 caras).
  const activeTol = didUnion ? Math.min(tol, Math.max(2e-5, diag * 2.5e-4)) : tol;
  const activeTolSq = activeTol * activeTol;

  // 1. Soldar vértices cercanos o apilados iterativamente hasta converger (conservando paredes opuestas aún)
  const firstMerge = mesh.mergeByDistance(activeTol, null, {
    dedupeFaces: !removeInteriorFaces,
    iterative: true,
    faceTags: faceOrigins,
  });
  if (firstMerge.changed) {
    totalMergedVerts += firstMerge.mergedCount;
  }

  // 1b. Podar pestañas colgantes y triángulos puente no-manifold tras la fusión de costura
  if (didUnion && mesh.faces.length >= 3) {
    const prunedFlaps = pruneNonManifoldFlaps(mesh, faceOrigins, { sealPinholes: true });
    totalRemovedInterior += prunedFlaps.removed;
  }

  // 2. Costura de uniones en T (restringida estrictamente a aristas de borde abiertas c===1 para no dañar mallas cerradas)
  if (stitchTJunctions && mesh.faces.length >= 2 && mesh.verts.length <= 30000) {
    const splitInserts = new Map(); // edgeKey -> Array<{ vi, t }>
    const topo = mesh.getTopology();
    const boundaryVerts = new Set();
    const boundaryEdges = [];
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      if (e.faces.length === 1) {
        boundaryEdges.push(e);
        boundaryVerts.add(e.a);
        boundaryVerts.add(e.b);
      }
    }

    if (boundaryEdges.length > 0) {
      for (let ei = 0; ei < boundaryEdges.length; ei++) {
        const e = boundaryEdges[ei];
        const pa = mesh.verts[e.a];
        const pb = mesh.verts[e.b];
        const ex = pb.x - pa.x, ey = pb.y - pa.y, ez = pb.z - pa.z;
        const lenSq = ex * ex + ey * ey + ez * ez;
        if (lenSq <= activeTolSq * 4) continue;
        const edgeLen = Math.sqrt(lenSq);
        const endMargin = Math.min(0.015, Math.max(1e-4, (activeTol * 1.05) / edgeLen));
        const minX = Math.min(pa.x, pb.x) - activeTol, maxX = Math.max(pa.x, pb.x) + activeTol;
        const minY = Math.min(pa.y, pb.y) - activeTol, maxY = Math.max(pa.y, pb.y) + activeTol;
        const minZ = Math.min(pa.z, pb.z) - activeTol, maxZ = Math.max(pa.z, pb.z) + activeTol;

        for (const vi of boundaryVerts) {
          if (vi === e.a || vi === e.b) continue;
          const p = mesh.verts[vi];
          if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY || p.z < minZ || p.z > maxZ) continue;
          const t = ((p.x - pa.x) * ex + (p.y - pa.y) * ey + (p.z - pa.z) * ez) / lenSq;
          if (t <= endMargin || t >= 1 - endMargin) continue;
          const qx = pa.x + ex * t, qy = pa.y + ey * t, qz = pa.z + ez * t;
          const dSq = (p.x - qx) ** 2 + (p.y - qy) ** 2 + (p.z - qz) ** 2;
          if (dSq <= activeTolSq) {
            let arr = splitInserts.get(e.key);
            if (!arr) { arr = []; splitInserts.set(e.key, arr); }
            arr.push({ vi, t: e.a < e.b ? t : 1 - t });
          }
        }
      }
    }

    if (splitInserts.size > 0) {
      const nextFaces = [];
      const nextUvs = [];
      const nextOrigins = faceOrigins ? [] : null;
      for (let fi = 0; fi < mesh.faces.length; fi++) {
        const f = mesh.faces[fi];
        const fUv = mesh.faceUvs[fi] || f.map(() => [0, 0]);
        const ring = [];
        const ringUv = [];
        let modified = false;
        for (let i = 0; i < f.length; i++) {
          const a = f[i];
          const b = f[(i + 1) % f.length];
          const uvA = fUv[i] || [0, 0];
          const uvB = fUv[(i + 1) % f.length] || [0, 0];
          ring.push(a);
          ringUv.push(uvA.slice());
          const k = edgeKey(a, b);
          const inserts = splitInserts.get(k);
          if (inserts && inserts.length) {
            const lo = Math.min(a, b);
            const ordered = inserts
              .map((it) => ({
                vi: it.vi,
                frac: a === lo ? it.t : 1 - it.t,
              }))
              .sort((u, v) => u.frac - v.frac);
            for (const ins of ordered) {
              if (!ring.includes(ins.vi)) {
                ring.push(ins.vi);
                ringUv.push([
                  uvA[0] + (uvB[0] - uvA[0]) * ins.frac,
                  uvA[1] + (uvB[1] - uvA[1]) * ins.frac,
                ]);
                totalStitchedEdges++;
                modified = true;
              }
            }
          }
        }
        nextFaces.push(ring);
        nextUvs.push(ringUv);
        if (nextOrigins) {
          const orig = faceOrigins[fi];
          nextOrigins.push(modified ? { origFaceId: orig?.origFaceId ?? -1, shell: orig?.shell ?? -1, wasTouched: true } : orig);
        }
      }
      mesh.faces = nextFaces;
      mesh.faceUvs = nextUvs;
      if (faceOrigins && nextOrigins) {
        faceOrigins.splice(0, faceOrigins.length, ...nextOrigins);
      }
      mesh.invalidateTopology();

      // Resoldar en caso de que la costura dejara vértices duplicados adyacentes
      const postStitchWeld = mesh.mergeByDistance(activeTol, null, {
        dedupeFaces: !removeInteriorFaces,
        iterative: true,
        faceTags: faceOrigins,
      });
      if (postStitchWeld.changed) {
        totalMergedVerts += postStitchWeld.mergedCount;
        if (didUnion) {
          const postPrune = pruneNonManifoldFlaps(mesh, faceOrigins, { sealPinholes: true });
          totalRemovedInterior += postPrune.removed;
        }
      }
    }
  }

  const tolSq = activeTolSq;

  // 3. Eliminar caras interiores superpuestas o encontradas frente a frente entre piezas unidas
  if (removeInteriorFaces && mesh.faces.length >= 2) {
    const removed = new Uint8Array(mesh.faces.length);
    const normals = new Array(mesh.faces.length);
    const centroids = new Array(mesh.faces.length);
    const sigGroups = new Map();

    for (let fi = 0; fi < mesh.faces.length; fi++) {
      const f = mesh.faces[fi];
      normals[fi] = mesh.computeFaceNormal(fi, new Vec3());
      centroids[fi] = mesh.computeFaceCenter(fi, new Vec3());
      const sig = f.slice().sort((a, b) => a - b).join(',');
      let list = sigGroups.get(sig);
      if (!list) { list = []; sigGroups.set(sig, list); }
      list.push(fi);
    }

    // 3a. Coincidencia exacta de conjunto de vértices:
    // Opuestas -> pared interior (borrar ambas). Mismo sentido -> cara coplanar duplicada (conservar una).
    let removedHere = 0;
    for (const list of sigGroups.values()) {
      if (list.length < 2) continue;
      for (let i = 0; i < list.length; i++) {
        const fa = list[i];
        if (removed[fa]) continue;
        for (let j = i + 1; j < list.length; j++) {
          const fb = list[j];
          if (removed[fb]) continue;
          const dot = normals[fa].dot(normals[fb]);
          if (dot < -0.5) {
            removed[fa] = 1;
            removed[fb] = 1;
            totalRemovedInterior += 2;
            removedHere += 2;
            break;
          } else if (dot > 0.8) {
            removed[fb] = 1;
            removedHere += 1;
          }
        }
      }
    }

    // 3b. Coincidencia geométrica aproximada dentro de tol (opuestas o duplicadas superpuestas)
    for (let i = 0; i < mesh.faces.length; i++) {
      if (removed[i]) continue;
      const ci = centroids[i];
      const ni = normals[i];
      const fLen = mesh.faces[i].length;
      for (let j = i + 1; j < mesh.faces.length; j++) {
        if (removed[j] || mesh.faces[j].length !== fLen) continue;
        const dot = ni.dot(normals[j]);
        if (Math.abs(dot) < 0.92) continue;
        const cj = centroids[j];
        const dSq = (ci.x - cj.x) ** 2 + (ci.y - cj.y) ** 2 + (ci.z - cj.z) ** 2;
        if (dSq > tolSq * 2.25) continue;
        const fiVerts = mesh.faces[i];
        const fjVerts = mesh.faces[j];
        let allMatch = true;
        for (let k = 0; k < fjVerts.length; k++) {
          const pj = mesh.verts[fjVerts[k]];
          let best = Infinity;
          for (let m = 0; m < fiVerts.length; m++) {
            const pi = mesh.verts[fiVerts[m]];
            const vd = (pi.x - pj.x) ** 2 + (pi.y - pj.y) ** 2 + (pi.z - pj.z) ** 2;
            if (vd < best) best = vd;
          }
          if (best > tolSq * 2.25) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) {
          if (dot < -0.92) {
            removed[i] = 1;
            removed[j] = 1;
            totalRemovedInterior += 2;
            removedHere += 2;
            break;
          } else if (dot > 0.92) {
            removed[j] = 1;
            removedHere += 1;
          }
        }
      }
    }

    if (removedHere > 0) {
      const nextFaces = [];
      const nextUvs = [];
      const nextOrigins = faceOrigins ? [] : null;
      for (let fi = 0; fi < mesh.faces.length; fi++) {
        if (removed[fi]) continue;
        nextFaces.push(mesh.faces[fi]);
        nextUvs.push(mesh.faceUvs[fi] || mesh.faces[fi].map(() => [0, 0]));
        if (nextOrigins) nextOrigins.push(faceOrigins[fi]);
      }
      mesh.faces = nextFaces;
      mesh.faceUvs = nextUvs;
      if (nextOrigins) {
        faceOrigins.splice(0, faceOrigins.length, ...nextOrigins);
      }
      mesh.invalidateTopology();
    }
  }

  // 4. Simplificar topología booleana según el nivel de solidez deseado
  if (didUnion && mesh.faces.length >= 2) {
    simplifyUnionTopology(mesh, faceOrigins, {
      planeTol: Math.min(tol * 0.5, Math.max(1e-4, diag * 3e-4)),
      edgeTol: activeTol * 2,
      solidity,
    });

    if (solidity > 0) {
      collapseTinySeamSlivers(mesh, faceOrigins, {
        maxEdgeLen: Math.max(activeTol * 6, diag * 4e-3),
      });
    }

    const finalPrune = pruneNonManifoldFlaps(mesh, faceOrigins, { sealPinholes: true });
    totalRemovedInterior += finalPrune.removed;

    if (seamSmooth > 0) {
      smoothUnionSeam(mesh, faceOrigins, seamSmooth);
    }

    mesh.autoSmoothCos = Math.cos((50 * Math.PI) / 180);
  }
  } // end if (!didOrganicUnion)

  // 5. Limpieza final obligatoria: borrar todo vértice interior, suelto o huérfano y fusionar duplicados residuales
  mesh.pruneUnusedVertices();
  const prunedCount = Math.max(0, prevVertCount - mesh.verts.length);
  mesh.invalidateTopology();

  return {
    changed: didUnion || totalMergedVerts > 0 || totalRemovedInterior > 0 || totalStitchedEdges > 0 || prunedCount > 0,
    mergedVertices: totalMergedVerts,
    removedInteriorFaces: totalRemovedInterior,
    stitchedEdges: totalStitchedEdges,
  };
}

/**
 * Combina múltiples mallas (con sus transformaciones en mundo) en un único EditableMesh coherente,
 * transformando todo al espacio local del destino y ejecutando unión sólida + soldado estructural.
 */
export function mergeMeshesImpl(EditableMesh, items, opts = {}) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (!list.length) return { mesh: new EditableMesh(), mergedVertices: 0, removedInteriorFaces: 0, stitchedEdges: 0 };

  const invTarget = new Mat4();
  if (opts.targetMatrixWorld) {
    invTarget.copy(opts.targetMatrixWorld).invert();
  }
  const relMat = new Mat4();
  const tmpP = new Vec3();

  const combinedVerts = [];
  const combinedFaces = [];
  const combinedFaceUvs = [];
  const combinedLoose = [];
  const combinedCreases = new Map();
  const combinedShellIds = [];

  for (let k = 0; k < list.length; k++) {
    const entry = list[k];
    const srcGeo = entry.geometry || entry.mesh?.geometry || null;
    const dirtySculpt = Boolean(
      entry.mesh?._subsurfDirtyFromGeometry ||
      (srcGeo && srcGeo._modifiedBySculpt && !srcGeo._isGeneratedSubsurf)
    );
    const em = !dirtySculpt && entry.editableMesh
      ? entry.editableMesh
      : entry.isEditableMesh
      ? entry
      : !dirtySculpt && entry.mesh?._subsurf?.baseMesh
      ? entry.mesh._subsurf.baseMesh
      : srcGeo
      ? EditableMesh.fromGeometry(srcGeo)
      : null;
    if (!em || !em.verts.length) continue;

    const worldMat = entry.matrixWorld || entry.mesh?.matrixWorld || null;
    if (worldMat) {
      if (entry.mesh?.updateWorldMatrix) entry.mesh.updateWorldMatrix(true, false);
      relMat.multiplyMatrices(invTarget, worldMat);
    } else {
      relMat.identity();
    }

    // Detectar si una escala negativa invirtió el devanado de las caras
    const e = relMat.elements;
    const det3 =
      e[0] * (e[5] * e[10] - e[6] * e[9]) -
      e[4] * (e[1] * e[10] - e[2] * e[9]) +
      e[8] * (e[1] * e[6] - e[2] * e[5]);
    const flipWinding = det3 < 0;

    const vOffset = combinedVerts.length;
    for (let vi = 0; vi < em.verts.length; vi++) {
      const src = em.verts[vi];
      tmpP.set(src.x, src.y, src.z).applyMatrix4(relMat);
      combinedVerts.push({ x: tmpP.x, y: tmpP.y, z: tmpP.z });
    }

    for (let fi = 0; fi < em.faces.length; fi++) {
      const f = em.faces[fi].map((vi) => vi + vOffset);
      const uv = (em.faceUvs[fi] || f.map(() => [0, 0])).map((pair) => [pair[0], pair[1]]);
      if (flipWinding) {
        f.reverse();
        uv.reverse();
      }
      combinedFaces.push(f);
      combinedFaceUvs.push(uv);
      combinedShellIds.push(k);
    }

    for (let li = 0; li < em.looseEdges.length; li++) {
      combinedLoose.push([em.looseEdges[li][0] + vOffset, em.looseEdges[li][1] + vOffset]);
    }

    if (em.creases && em.creases.size) {
      for (const [ck, cw] of em.creases.entries()) {
        const sep = ck.indexOf('_');
        const a = Number(ck.slice(0, sep)) + vOffset;
        const b = Number(ck.slice(sep + 1)) + vOffset;
        combinedCreases.set(edgeKey(a, b), cw);
      }
    }
  }

  const merged = new EditableMesh(combinedVerts, combinedFaces, combinedFaceUvs, combinedLoose, combinedCreases);
  const weldRes = merged.weldShells({
    threshold: opts.threshold ?? 0.02,
    removeInteriorFaces: opts.removeInteriorFaces !== false,
    stitchTJunctions: opts.stitchTJunctions !== false,
    solidity: opts.solidity ?? 0.8,
    seamSmooth: opts.seamSmooth ?? 0,
    remeshOrganic: Boolean(opts.remeshOrganic),
    shellIds: combinedShellIds,
  });
  if (!opts.remeshOrganic && opts.autoSmooth !== false) {
    merged.autoSmoothCos = Math.cos((50 * Math.PI) / 180);
  }

  return {
    mesh: merged,
    ...weldRes,
  };
}
