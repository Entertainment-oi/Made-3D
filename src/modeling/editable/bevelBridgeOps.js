import { Vec3 } from "../../math/Vec3.js";
import { _vA, edgeKey, directedKey } from "./mathHelpers.js";

export function fillOrBridgeImpl(mesh, mode, selection) {
  if (!selection || !selection.size) {
    return { changed: false, error: 'Selecciona un borde abierto (para rellenar) o 2 bucles/caras (para puente).' };
  }

  const topo = mesh.getTopology();
  const existingEdgeDirs = new Set();
  const existingFaceSigs = new Set();
  for (let fi = 0; fi < mesh.faces.length; fi++) {
    const f = mesh.faces[fi];
    for (let i = 0; i < f.length; i++) {
      existingEdgeDirs.add(directedKey(f[i], f[(i + 1) % f.length]));
    }
    existingFaceSigs.add(f.slice().sort((a, b) => a - b).join(','));
  }

  const alignLoopWinding = (vertsLoop) => {
    let agree = 0;
    let oppose = 0;
    for (let i = 0; i < vertsLoop.length; i++) {
      const u = vertsLoop[i];
      const v = vertsLoop[(i + 1) % vertsLoop.length];
      if (existingEdgeDirs.has(directedKey(v, u))) agree++;
      if (existingEdgeDirs.has(directedKey(u, v))) oppose++;
    }
    if (oppose > agree) return vertsLoop.slice().reverse();
    return vertsLoop;
  };

  const distSq = (ia, ib) => {
    const a = mesh.verts[ia], b = mesh.verts[ib];
    const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
    return dx * dx + dy * dy + dz * dz;
  };

  // Extraer componentes de aristas según modo de selección
  let selectedEdgePairs = [];
  let removedFacesForBridge = null;

  if (mode === 'face') {
    const selFaces = [];
    for (const fi of selection) {
      if (fi >= 0 && fi < mesh.faces.length) selFaces.push(fi);
    }
    if (selFaces.length < 2) {
      return { changed: false, error: 'En modo Cara selecciona al menos 2 caras enfrentadas/separadas para crear un puente.' };
    }
    // Agrupar caras seleccionadas en regiones conectadas por arista
    const selSet = new Set(selFaces);
    const visitedF = new Set();
    const regions = [];
    for (const seed of selFaces) {
      if (visitedF.has(seed)) continue;
      const reg = [];
      const q = [seed];
      visitedF.add(seed);
      while (q.length) {
        const fi = q.pop();
        reg.push(fi);
        const fe = topo.faceEdges[fi] || [];
        for (let i = 0; i < fe.length; i++) {
          const e = topo.edges[fe[i]];
          for (let j = 0; j < e.faces.length; j++) {
            const nfi = e.faces[j];
            if (selSet.has(nfi) && !visitedF.has(nfi)) {
              visitedF.add(nfi);
              q.push(nfi);
            }
          }
        }
      }
      regions.push(reg);
    }
    if (regions.length < 2) {
      return { changed: false, error: 'Selecciona 2 caras separadas (no adyacentes) para unirlas con un puente.' };
    }
    // Tomar las fronteras de las 2 primeras regiones y eliminar esas caras tapa
    const targetRegs = [regions[0], regions[1]];
    removedFacesForBridge = new Set([...targetRegs[0], ...targetRegs[1]]);
    for (const reg of targetRegs) {
      const regSet = new Set(reg);
      const dirEdges = new Set();
      for (const fi of reg) {
        const f = mesh.faces[fi];
        for (let i = 0; i < f.length; i++) {
          const u = f[i], v = f[(i + 1) % f.length];
          const ei = topo.edgeMap.get(edgeKey(u, v));
          const e = topo.edges[ei];
          const internalCount = e ? e.faces.filter((x) => regSet.has(x)).length : 1;
          if (internalCount <= 1) {
            const pair = [u, v];
            selectedEdgePairs.push(pair);
            dirEdges.add(directedKey(u, v));
          }
        }
      }
    }
  } else if (mode === 'edge') {
    for (const ei of selection) {
      const e = topo.edges[ei];
      if (e) selectedEdgePairs.push([e.a, e.b]);
    }
  } else {
    // mode === 'vertex'
    const vSel = new Set(selection);
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      if (vSel.has(e.a) && vSel.has(e.b)) selectedEdgePairs.push([e.a, e.b]);
    }
    // Si seleccionaron >= 3 vértices sin aristas entre sí (por ej. esquina o anillo suelto), rellenar ordenando por ángulo
    if (!selectedEdgePairs.length && vSel.size >= 3) {
      const list = [...vSel].filter((vi) => vi >= 0 && vi < mesh.verts.length);
      let cx = 0, cy = 0, cz = 0;
      for (const vi of list) { cx += mesh.verts[vi].x; cy += mesh.verts[vi].y; cz += mesh.verts[vi].z; }
      cx /= list.length; cy /= list.length; cz /= list.length;
      // Normal promedio de vértices
      let nx = 0, ny = 0, nz = 0;
      for (const vi of list) {
        const vn = mesh.computeVertexNormal(vi, _vA);
        nx += vn.x; ny += vn.y; nz += vn.z;
      }
      const nLen = Math.hypot(nx, ny, nz);
      if (nLen > 1e-6) { nx /= nLen; ny /= nLen; nz /= nLen; }
      else { nx = 0; ny = 1; nz = 0; }
      const ref = Math.abs(nx) < 0.9 ? new Vec3(1, 0, 0) : new Vec3(0, 1, 0);
      const nVec = new Vec3(nx, ny, nz);
      const tU = new Vec3().crossVectors(ref, nVec).normalize();
      const tV = new Vec3().crossVectors(nVec, tU).normalize();
      list.sort((ia, ib) => {
        const pa = mesh.verts[ia], pb = mesh.verts[ib];
        const aa = Math.atan2((pa.x - cx) * tV.x + (pa.y - cy) * tV.y + (pa.z - cz) * tV.z, (pa.x - cx) * tU.x + (pa.y - cy) * tU.y + (pa.z - cz) * tU.z);
        const ab = Math.atan2((pb.x - cx) * tV.x + (pb.y - cy) * tV.y + (pb.z - cz) * tV.z, (pb.x - cx) * tU.x + (pb.y - cy) * tU.y + (pb.z - cz) * tU.z);
        return aa - ab;
      });
      const sig = list.slice().sort((a, b) => a - b).join(',');
      if (existingFaceSigs.has(sig)) return { changed: false, error: 'Esa cara ya existe en la malla.' };
      const fi = mesh.faces.length;
      mesh.faces.push(alignLoopWinding(list));
      mesh.faceUvs.push(list.map((_, i) => [Math.cos((i / list.length) * Math.PI * 2) * 0.5 + 0.5, Math.sin((i / list.length) * Math.PI * 2) * 0.5 + 0.5]));
      mesh.invalidateTopology();
      return { changed: true, op: 'fill', createdFaces: 1, selected: new Set([fi]) };
    }
  }

  if (!selectedEdgePairs.length) {
    return { changed: false, error: 'Selecciona aristas conectadas (relleno) o 2 bucles separados (puente).' };
  }

  // Construir grafo no dirigido con `selectedEdgePairs` y separar componentes conexas
  const adj = new Map();
  const addAdj = (u, v) => {
    let s = adj.get(u);
    if (!s) { s = new Set(); adj.set(u, s); }
    s.add(v);
  };
  for (let i = 0; i < selectedEdgePairs.length; i++) {
    const [u, v] = selectedEdgePairs[i];
    if (u === v) continue;
    addAdj(u, v);
    addAdj(v, u);
  }

  const visitedV = new Set();
  const chains = [];
  for (const startV of adj.keys()) {
    if (visitedV.has(startV)) continue;
    const compVerts = [];
    const stack = [startV];
    visitedV.add(startV);
    while (stack.length) {
      const u = stack.pop();
      compVerts.push(u);
      for (const w of adj.get(u)) {
        if (!visitedV.has(w)) {
          visitedV.add(w);
          stack.push(w);
        }
      }
    }
    // Ordenar componente como camino o ciclo
    let ends = compVerts.filter((v) => adj.get(v).size === 1);
    const closed = ends.length === 0;
    const cur0 = ends.length ? ends[0] : compVerts[0];
    const ordered = [cur0];
    const walked = new Set([cur0]);
    let curr = cur0;
    while (true) {
      let next = null;
      for (const nb of adj.get(curr)) {
        if (!walked.has(nb)) { next = nb; break; }
      }
      if (next === null) break;
      ordered.push(next);
      walked.add(next);
      curr = next;
    }
    chains.push({ verts: ordered, closed });
  }

  // CASO A: PUENTE (2 cadenas/bucles)
  if (chains.length === 2) {
    const A = chains[0];
    const B = chains[1];
    if (A.verts.length < 2 || B.verts.length < 2) {
      return { changed: false, error: 'Cada bucle o cadena para el puente necesita al menos 2 vértices.' };
    }

    if (removedFacesForBridge && removedFacesForBridge.size) {
      const nextFaces = [];
      const nextUvs = [];
      for (let fi = 0; fi < mesh.faces.length; fi++) {
        if (!removedFacesForBridge.has(fi)) {
          nextFaces.push(mesh.faces[fi]);
          nextUvs.push(mesh.faceUvs[fi]);
        }
      }
      mesh.faces = nextFaces;
      mesh.faceUvs = nextUvs;
      existingEdgeDirs.clear();
      for (let fi = 0; fi < mesh.faces.length; fi++) {
        const f = mesh.faces[fi];
        for (let i = 0; i < f.length; i++) {
          existingEdgeDirs.add(directedKey(f[i], f[(i + 1) % f.length]));
        }
      }
    }

    const listA = A.verts.slice();
    let listB = B.verts.slice();

    if (A.closed && B.closed) {
      // Encontrar rotación + dirección en B que minimice distancia total entre parejas
      let bestListB = listB;
      let bestCost = Infinity;
      for (let rev = 0; rev < 2; rev++) {
        const cand = rev === 0 ? listB : listB.slice().reverse();
        for (let shift = 0; shift < cand.length; shift++) {
          let cost = 0;
          const n = Math.max(listA.length, cand.length);
          for (let k = 0; k < n; k++) {
            const ia = listA[Math.floor((k * listA.length) / n)];
            const ib = cand[(Math.floor((k * cand.length) / n) + shift) % cand.length];
            cost += distSq(ia, ib);
          }
          if (cost < bestCost) {
            bestCost = cost;
            bestListB = cand.map((_, idx) => cand[(idx + shift) % cand.length]);
          }
        }
      }
      listB = bestListB;
    } else {
      // Cadenas abiertas: elegir orientación directa o invertida
      const costFwd = distSq(listA[0], listB[0]) + distSq(listA[listA.length - 1], listB[listB.length - 1]);
      const costRev = distSq(listA[0], listB[listB.length - 1]) + distSq(listA[listA.length - 1], listB[0]);
      if (costRev < costFwd) listB.reverse();
    }

    const segA = A.closed ? listA.length : listA.length - 1;
    const segB = B.closed ? listB.length : listB.length - 1;
    const steps = Math.max(segA, segB);

    const bridgeFaces = [];
    const bridgeUvs = [];
    let revAgree = 0;
    let fwdAgree = 0;

    for (let s = 0; s < steps; s++) {
      const iA0 = Math.floor((s * segA) / steps);
      const iA1 = Math.floor(((s + 1) * segA) / steps);
      const iB0 = Math.floor((s * segB) / steps);
      const iB1 = Math.floor(((s + 1) * segB) / steps);

      const a0 = listA[iA0 % listA.length];
      const a1 = listA[iA1 % listA.length];
      const b0 = listB[iB0 % listB.length];
      const b1 = listB[iB1 % listB.length];

      const poly = [];
      if (a0 !== a1) poly.push(a0, a1);
      else poly.push(a0);
      if (b1 !== b0) poly.push(b1, b0);
      else if (b0 !== poly[poly.length - 1]) poly.push(b0);

      if (poly.length < 3) continue;
      // Verificar orientación contra las caras vecinas existentes en borde A
      if (a0 !== a1) {
        if (existingEdgeDirs.has(directedKey(a0, a1))) fwdAgree++;
        if (existingEdgeDirs.has(directedKey(a1, a0))) revAgree++;
      }
      if (b0 !== b1) {
        if (existingEdgeDirs.has(directedKey(b1, b0))) fwdAgree++;
        if (existingEdgeDirs.has(directedKey(b0, b1))) revAgree++;
      }
      bridgeFaces.push(poly);
      bridgeUvs.push(
        poly.length === 4
          ? [[s / steps, 0], [(s + 1) / steps, 0], [(s + 1) / steps, 1], [s / steps, 1]]
          : [[s / steps, 0], [(s + 1) / steps, 0], [0.5, 1]]
      );
    }

    if (!bridgeFaces.length) {
      return { changed: false, error: 'No se pudieron construir caras válidas para el puente.' };
    }

    // Si las aristas existentes siguen la dirección `a0 -> a1`, la cara nueva debe ir `a1 -> a0` (invertir)
    const shouldFlip = fwdAgree > revAgree;
    const createdFaceIndices = new Set();
    for (let i = 0; i < bridgeFaces.length; i++) {
      const f = shouldFlip ? bridgeFaces[i].slice().reverse() : bridgeFaces[i];
      const uvs = shouldFlip ? bridgeUvs[i].slice().reverse() : bridgeUvs[i];
      createdFaceIndices.add(mesh.faces.length);
      mesh.faces.push(f);
      mesh.faceUvs.push(uvs);
    }

    mesh.pruneUnusedVertices();
    return {
      changed: true,
      op: 'bridge',
      createdFaces: bridgeFaces.length,
      selected: mode === 'face' ? createdFaceIndices : new Set(),
    };
  }

  // CASO B: RELLENO (Fill) de 1 bucle o cadena de >= 3 vértices
  if (chains.length === 1 && chains[0].verts.length >= 3) {
    const cycle = alignLoopWinding(chains[0].verts);
    const sig = cycle.slice().sort((a, b) => a - b).join(',');
    if (existingFaceSigs.has(sig)) {
      return { changed: false, error: 'Ese contorno ya está cubierto por una cara.' };
    }
    const n = cycle.length;
    const fi = mesh.faces.length;
    mesh.faces.push(cycle);
    mesh.faceUvs.push(
      cycle.map((_, i) => [
        0.5 + 0.5 * Math.cos((i / n) * Math.PI * 2),
        0.5 + 0.5 * Math.sin((i / n) * Math.PI * 2),
      ])
    );
    mesh.invalidateTopology();
    return {
      changed: true,
      op: 'fill',
      createdFaces: 1,
      selected: mode === 'face' ? new Set([fi]) : new Set(),
    };
  }

  return {
    changed: false,
    error: chains.length > 2
      ? 'Selecciona exactamente 2 bucles separados para Puente o 1 contorno cerrado para Rellenar.'
      : 'El contorno seleccionado necesita al menos 3 vértices para rellenar.',
  };
}

/**
 * Bisela las aristas, bordes de caras o vértices seleccionados con ancho y segmentos configurables.
 */
export function bevelSelectionImpl(mesh, mode, selection, width = 0.08, segments = 1) {
  if (!selection || !selection.size) {
    return { changed: false, error: 'Selecciona aristas, caras o vértices para biselar.' };
  }
  const segCount = Math.max(1, Math.min(4, Math.round(Number(segments) || 1)));
  const reqWidth = Math.max(1e-4, Number(width) || 0.08);
  const topo = mesh.getTopology();
  const { edges, edgeMap, vertEdges, vertFaces, faceEdges } = topo;

  // 1. Biselado de vértices (chamfer corner)
  if (mode === 'vertex') {
    const targetVerts = new Set();
    for (const vi of selection) {
      if (vi >= 0 && vi < mesh.verts.length && (vertFaces[vi]?.length || 0) >= 2) targetVerts.add(vi);
    }
    if (!targetVerts.size) return { changed: false, error: 'Selecciona vértices conectados a caras para biselar.' };

    const chamferCornerVerts = new Map(); // `${vi}_${fi}` or `${vi}_${otherEnd}` -> newVertIdx
    const vertexCapList = new Map(); // vi -> Array<newVertIdx>

    const getChamferPoint = (vi, otherVi) => {
      const key = `${vi}>${otherVi}`;
      const existing = chamferCornerVerts.get(key);
      if (existing !== undefined) return existing;
      const p = mesh.verts[vi];
      const q = mesh.verts[otherVi];
      const dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      const step = Math.min(reqWidth, len * 0.42);
      const t = step / len;
      const nv = mesh.verts.length;
      mesh.verts.push({ x: p.x + dx * t, y: p.y + dy * t, z: p.z + dz * t });
      chamferCornerVerts.set(key, nv);
      let arr = vertexCapList.get(vi);
      if (!arr) { arr = []; vertexCapList.set(vi, arr); }
      arr.push(nv);
      return nv;
    };

    const nextFaces = [];
    const nextUvs = [];
    for (let fi = 0; fi < mesh.faces.length; fi++) {
      const f = mesh.faces[fi];
      const fUv = mesh.faceUvs[fi] || f.map(() => [0, 0]);
      const ring = [];
      const ringUv = [];
      for (let i = 0; i < f.length; i++) {
        const vi = f[i];
        const prev = f[(i - 1 + f.length) % f.length];
        const next = f[(i + 1) % f.length];
        if (targetVerts.has(vi)) {
          const pPrev = getChamferPoint(vi, prev);
          const pNext = getChamferPoint(vi, next);
          const uv = fUv[i] || [0, 0];
          ring.push(pPrev, pNext);
          ringUv.push(uv.slice(), uv.slice());
        } else {
          ring.push(vi);
          ringUv.push((fUv[i] || [0, 0]).slice());
        }
      }
      nextFaces.push(ring);
      nextUvs.push(ringUv);
    }

    const capIndices = new Set();
    for (const [vi, capVerts] of vertexCapList.entries()) {
      if (capVerts.length < 3) continue;
      const vn = mesh.computeVertexNormal(vi, _vA);
      const origin = mesh.verts[vi];
      const ref = Math.abs(vn.x) < 0.9 ? new Vec3(1, 0, 0) : new Vec3(0, 1, 0);
      const tU = new Vec3().crossVectors(ref, vn).normalize();
      const tV = new Vec3().crossVectors(vn, tU).normalize();
      capVerts.sort((ia, ib) => {
        const pa = mesh.verts[ia], pb = mesh.verts[ib];
        const aa = Math.atan2((pa.x - origin.x) * tV.x + (pa.y - origin.y) * tV.y + (pa.z - origin.z) * tV.z, (pa.x - origin.x) * tU.x + (pa.y - origin.y) * tU.y + (pa.z - origin.z) * tU.z);
        const ab = Math.atan2((pb.x - origin.x) * tV.x + (pb.y - origin.y) * tV.y + (pb.z - origin.z) * tV.z, (pb.x - origin.x) * tU.x + (pb.y - origin.y) * tU.y + (pb.z - origin.z) * tU.z);
        return aa - ab;
      });
      capIndices.add(nextFaces.length);
      nextFaces.push(capVerts);
      nextUvs.push(capVerts.map((_, i) => [0.5 + 0.5 * Math.cos((i / capVerts.length) * Math.PI * 2), 0.5 + 0.5 * Math.sin((i / capVerts.length) * Math.PI * 2)]));
    }

    mesh.faces = nextFaces;
    mesh.faceUvs = nextUvs;
    const remap = mesh.pruneUnusedVertices();
    const newSel = new Set();
    for (const list of vertexCapList.values()) {
      list.forEach((v) => {
        const rv = remap ? remap[v] : v;
        if (rv >= 0 && rv < mesh.verts.length) newSel.add(rv);
      });
    }
    return { changed: true, selected: newSel };
  }

  // 2. Biselado de aristas (modo Arista o borde de región en modo Cara)
  const bevelEdgeSet = new Set();
  if (mode === 'edge') {
    for (const ei of selection) {
      const e = edges[ei];
      if (e && e.faces.length >= 1) bevelEdgeSet.add(ei);
    }
  } else if (mode === 'face') {
    const selFaces = new Set(selection);
    for (let ei = 0; ei < edges.length; ei++) {
      const e = edges[ei];
      let inSel = 0;
      for (let i = 0; i < e.faces.length; i++) {
        if (selFaces.has(e.faces[i])) inSel++;
      }
      if (inSel === 1) bevelEdgeSet.add(ei);
    }
    if (!bevelEdgeSet.size) {
      for (const fi of selFaces) {
        (faceEdges[fi] || []).forEach((ei) => bevelEdgeSet.add(ei));
      }
    }
  }

  if (!bevelEdgeSet.size) {
    return { changed: false, error: 'No se encontraron aristas válidas para biselar.' };
  }

  // Calcular distancia segura limitada por la arista más corta incidente a cualquier vértice tocado
  const touchedVerts = new Set();
  for (const ei of bevelEdgeSet) {
    touchedVerts.add(edges[ei].a);
    touchedVerts.add(edges[ei].b);
  }

  let safeW = reqWidth;
  for (const vi of touchedVerts) {
    const inc = vertEdges[vi] || [];
    for (let i = 0; i < inc.length; i++) {
      const e = edges[inc[i]];
      const pa = mesh.verts[e.a], pb = mesh.verts[e.b];
      const l = Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
      if (l > 1e-6) safeW = Math.min(safeW, l * 0.42);
    }
  }
  safeW = Math.max(1e-4, safeW);

  // Calcular desplazamiento de cada esquina (fi, vi)
  // - Si una sola arista del par (ePrev, eNext) en cara `fi` está biselada -> deslizar sobre la NO biselada (`edgeSlideVert`)
  // - Si AMBAS aristas (ePrev, eNext) en cara `fi` están biseladas -> desplazar por bisectriz dentro del plano de `fi` (`faceCornerVert`)
  const edgeSlideVert = new Map(); // `${ei}_${vi}` -> newVi (aristas NO biseladas con extremo biselado)
  const faceCornerVert = new Map(); // `${fi}_${vi}` -> newVi (ambas aristas en fi biseladas)
  const vertexCornerPositions = new Map(); // `${vi}` -> Set<newVi> para tapa de esquina cuando >= 2 aristas biseladas confluyen

  const registerCornerVert = (origV, newV) => {
    let s = vertexCornerPositions.get(origV);
    if (!s) { s = new Set(); vertexCornerPositions.set(origV, s); }
    s.add(newV);
  };

  const getOrCreateSlideOnEdge = (ei, vi) => {
    const key = `${ei}_${vi}`;
    const ex = edgeSlideVert.get(key);
    if (ex !== undefined) return ex;
    const e = edges[ei];
    const other = e.a === vi ? e.b : e.a;
    const p = mesh.verts[vi], q = mesh.verts[other];
    const dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const t = Math.min(0.45, safeW / len);
    const nv = mesh.verts.length;
    mesh.verts.push({ x: p.x + dx * t, y: p.y + dy * t, z: p.z + dz * t });
    edgeSlideVert.set(key, nv);
    registerCornerVert(vi, nv);
    return nv;
  };

  const getOrCreateFaceCorner = (fi, cornerIdx) => {
    const f = mesh.faces[fi];
    const vi = f[cornerIdx];
    const key = `${fi}_${vi}`;
    const ex = faceCornerVert.get(key);
    if (ex !== undefined) return ex;

    const prevV = f[(cornerIdx - 1 + f.length) % f.length];
    const nextV = f[(cornerIdx + 1) % f.length];
    const p = mesh.verts[vi], pPrev = mesh.verts[prevV], pNext = mesh.verts[nextV];
    let d1x = pPrev.x - p.x, d1y = pPrev.y - p.y, d1z = pPrev.z - p.z;
    let d2x = pNext.x - p.x, d2y = pNext.y - p.y, d2z = pNext.z - p.z;
    const l1 = Math.hypot(d1x, d1y, d1z) || 1;
    const l2 = Math.hypot(d2x, d2y, d2z) || 1;
    d1x /= l1; d1y /= l1; d1z /= l1;
    d2x /= l2; d2y /= l2; d2z /= l2;

    const fn = mesh.computeFaceNormal(fi, _vA);
    // Normales internas dentro del plano de la cara perpendiculares a cada arista
    const n1x = fn.y * d1z - fn.z * d1y;
    const n1y = fn.z * d1x - fn.x * d1z;
    const n1z = fn.x * d1y - fn.y * d1x;
    // Asegurar hacia el interior (dot con d2 > 0)
    const s1 = n1x * d2x + n1y * d2y + n1z * d2z >= 0 ? 1 : -1;
    const ox = (d1x + d2x);
    const oy = (d1y + d2y);
    const oz = (d1z + d2z);
    let bx = ox, by = oy, bz = oz;
    const bLen = Math.hypot(bx, by, bz);
    let stepLen = safeW;
    if (bLen > 1e-4) {
      bx /= bLen; by /= bLen; bz /= bLen;
      const proj = Math.abs(bx * n1x * s1 + by * n1y * s1 + bz * n1z * s1);
      stepLen = proj > 0.25 ? Math.min(safeW / proj, Math.min(l1, l2) * 0.45) : safeW;
    } else {
      bx = n1x * s1; by = n1y * s1; bz = n1z * s1;
    }
    const nv = mesh.verts.length;
    mesh.verts.push({ x: p.x + bx * stepLen, y: p.y + by * stepLen, z: p.z + bz * stepLen });
    faceCornerVert.set(key, nv);
    registerCornerVert(vi, nv);
    return nv;
  };

  // Primer paso: pre-crear los puntos deslizados en las caras tocadas por aristas biseladas
  const faceCornerOfEdge = new Map(); // `${fi}_${ei}_${vi}` -> newVi
  for (let fi = 0; fi < mesh.faces.length; fi++) {
    const f = mesh.faces[fi];
    const fe = faceEdges[fi] || [];
    for (let i = 0; i < f.length; i++) {
      const vi = f[i];
      const ePrev = fe[(i - 1 + f.length) % f.length];
      const eNext = fe[i];
      const bPrev = bevelEdgeSet.has(ePrev);
      const bNext = bevelEdgeSet.has(eNext);
      if (bPrev && bNext) {
        const nv = getOrCreateFaceCorner(fi, i);
        faceCornerOfEdge.set(`${fi}_${ePrev}_${vi}`, nv);
        faceCornerOfEdge.set(`${fi}_${eNext}_${vi}`, nv);
      } else if (bPrev && !bNext) {
        const nv = getOrCreateSlideOnEdge(eNext, vi);
        faceCornerOfEdge.set(`${fi}_${ePrev}_${vi}`, nv);
      } else if (!bPrev && bNext) {
        const nv = getOrCreateSlideOnEdge(ePrev, vi);
        faceCornerOfEdge.set(`${fi}_${eNext}_${vi}`, nv);
      }
    }
  }

  // Segundo paso: pre-construir cadenas de arco y tiras de bisel para cada arista biselada (con `segCount` segmentos)
  const segChainCache = new Map(); // `${vA}>${vB}` -> Array<int> length segCount+1
  const getOrBuildArcChain = (vStart, vEnd, origVert) => {
    if (segCount <= 1) return [vStart, vEnd];
    const key = `${vStart}>${vEnd}`;
    const ex = segChainCache.get(key);
    if (ex) return ex;
    const revKey = `${vEnd}>${vStart}`;
    const revEx = segChainCache.get(revKey);
    if (revEx) return revEx.slice().reverse();

    const pA = mesh.verts[vStart];
    const pB = mesh.verts[vEnd];
    const pO = mesh.verts[origVert];
    const chain = [vStart];
    for (let s = 1; s < segCount; s++) {
      const t = s / segCount;
      // Perfil redondeado suave: mezcla lineal + desplazamiento hacia pO proporcional a sin(pi*t)
      const lx = pA.x + (pB.x - pA.x) * t;
      const ly = pA.y + (pB.y - pA.y) * t;
      const lz = pA.z + (pB.z - pA.z) * t;
      const midX = (pA.x + pB.x) * 0.5;
      const midY = (pA.y + pB.y) * 0.5;
      const midZ = (pA.z + pB.z) * 0.5;
      const bulge = Math.sin(t * Math.PI) * 0.42;
      const nv = mesh.verts.length;
      mesh.verts.push({
        x: lx + (pO.x - midX) * bulge,
        y: ly + (pO.y - midY) * bulge,
        z: lz + (pO.z - midZ) * bulge,
      });
      chain.push(nv);
    }
    chain.push(vEnd);
    segChainCache.set(key, chain);
    return chain;
  };

  const stripFaces = [];
  const stripUvs = [];
  const newlyCreatedEdgeKeys = [];
  for (const ei of bevelEdgeSet) {
    const e = edges[ei];
    if (e.faces.length !== 2) continue;
    const fi0 = e.faces[0];
    const fi1 = e.faces[1];
    const f0 = mesh.faces[fi0];

    // Determinar orden dirigido (u -> v) en f0
    let u = e.a, v = e.b;
    for (let i = 0; i < f0.length; i++) {
      if (f0[i] === e.a && f0[(i + 1) % f0.length] === e.b) { u = e.a; v = e.b; break; }
      if (f0[i] === e.b && f0[(i + 1) % f0.length] === e.a) { u = e.b; v = e.a; break; }
    }

    const c0u = faceCornerOfEdge.get(`${fi0}_${ei}_${u}`);
    const c0v = faceCornerOfEdge.get(`${fi0}_${ei}_${v}`);
    const c1u = faceCornerOfEdge.get(`${fi1}_${ei}_${u}`);
    const c1v = faceCornerOfEdge.get(`${fi1}_${ei}_${v}`);
    if (c0u === undefined || c0v === undefined || c1u === undefined || c1v === undefined) continue;

    const chainU = getOrBuildArcChain(c0u, c1u, u);
    const chainV = getOrBuildArcChain(c0v, c1v, v);
    for (let s = 0; s < segCount; s++) {
      const a = chainU[s], b = chainU[s + 1], c = chainV[s + 1], d = chainV[s];
      if (new Set([a, b, c, d]).size < 3) continue;
      // En f0 la arista iba u -> v; en el bisel adyacente debe ir v -> u (d -> a -> b -> c)
      stripFaces.push([d, a, b, c]);
      stripUvs.push([[1, s / segCount], [0, s / segCount], [0, (s + 1) / segCount], [1, (s + 1) / segCount]]);
      newlyCreatedEdgeKeys.push(edgeKey(a, d), edgeKey(b, c));
    }
  }

  // Tercer paso: reconstruir las caras originales (incluyendo caras no tocadas cuyas aristas tengan arcos/deslizamientos!)
  const nextFaces = [];
  const nextUvs = [];
  const beveledFaceIndices = new Set();

  for (let fi = 0; fi < mesh.faces.length; fi++) {
    const f = mesh.faces[fi];
    const fUv = mesh.faceUvs[fi] || f.map(() => [0, 0]);
    const fe = faceEdges[fi] || [];
    const ring = [];
    const ringUv = [];

    for (let i = 0; i < f.length; i++) {
      const vi = f[i];
      const uv = fUv[i] || [0, 0];
      const ePrev = fe[(i - 1 + f.length) % f.length];
      const eNext = fe[i];
      const bPrev = bevelEdgeSet.has(ePrev);
      const bNext = bevelEdgeSet.has(eNext);

      if (bPrev && bNext) {
        ring.push(faceCornerVert.get(`${fi}_${vi}`));
        ringUv.push(uv.slice());
      } else if (bPrev && !bNext) {
        ring.push(edgeSlideVert.get(`${eNext}_${vi}`));
        ringUv.push(uv.slice());
      } else if (!bPrev && bNext) {
        ring.push(edgeSlideVert.get(`${ePrev}_${vi}`));
        ringUv.push(uv.slice());
      } else {
        // Ninguna de las 2 aristas en esta cara está biselada, pero otro lado del vértice podría haber deslizado sobre ellas
        const sPrev = edgeSlideVert.get(`${ePrev}_${vi}`);
        const sNext = edgeSlideVert.get(`${eNext}_${vi}`);
        if (sPrev !== undefined && sNext !== undefined) {
          ring.push(sPrev);
          ringUv.push(uv.slice());
          const ch = segChainCache.get(`${sPrev}>${sNext}`) || segChainCache.get(`${sNext}>${sPrev}`)?.slice().reverse();
          if (ch && ch.length > 2) {
            for (let k = 1; k < ch.length - 1; k++) {
              ring.push(ch[k]);
              ringUv.push(uv.slice());
            }
          }
          ring.push(sNext);
          ringUv.push(uv.slice());
        } else if (sPrev !== undefined) {
          ring.push(sPrev, vi);
          ringUv.push(uv.slice(), uv.slice());
        } else if (sNext !== undefined) {
          ring.push(vi, sNext);
          ringUv.push(uv.slice(), uv.slice());
        } else {
          ring.push(vi);
          ringUv.push(uv.slice());
        }
      }
    }

    if (ring.length >= 3) {
      nextFaces.push(ring);
      nextUvs.push(ringUv);
    }
  }

  for (let si = 0; si < stripFaces.length; si++) {
    beveledFaceIndices.add(nextFaces.length);
    nextFaces.push(stripFaces[si]);
    nextUvs.push(stripUvs[si]);
  }

  // Cuarto paso: tapar esquinas donde convergen >= 2 aristas biseladas (p.ej. esquinas de un cubo)
  for (const origV of touchedVerts) {
    let bevIncident = 0;
    const inc = vertEdges[origV] || [];
    for (let i = 0; i < inc.length; i++) {
      if (bevelEdgeSet.has(inc[i])) bevIncident++;
    }
    if (bevIncident < 2) continue;

    const cornersSet = vertexCornerPositions.get(origV);
    if (!cornersSet || cornersSet.size < 3) continue;
    const capVerts = [...cornersSet];
    const vn = mesh.computeVertexNormal(origV, _vA);
    const origin = mesh.verts[origV];
    const ref = Math.abs(vn.x) < 0.9 ? new Vec3(1, 0, 0) : new Vec3(0, 1, 0);
    const tU = new Vec3().crossVectors(ref, vn).normalize();
    const tV = new Vec3().crossVectors(vn, tU).normalize();
    capVerts.sort((ia, ib) => {
      const pa = mesh.verts[ia], pb = mesh.verts[ib];
      const aa = Math.atan2((pa.x - origin.x) * tV.x + (pa.y - origin.y) * tV.y + (pa.z - origin.z) * tV.z, (pa.x - origin.x) * tU.x + (pa.y - origin.y) * tU.y + (pa.z - origin.z) * tU.z);
      const ab = Math.atan2((pb.x - origin.x) * tV.x + (pb.y - origin.y) * tV.y + (pb.z - origin.z) * tV.z, (pb.x - origin.x) * tU.x + (pb.y - origin.y) * tU.y + (pb.z - origin.z) * tU.z);
      return aa - ab;
    });

    // Si segCount > 1 y hay cadenas de arco entre esquinas consecutivas, insertar vértices intermedios del arco!
    const expandedCap = [];
    for (let i = 0; i < capVerts.length; i++) {
      const va = capVerts[i];
      const vb = capVerts[(i + 1) % capVerts.length];
      expandedCap.push(va);
      const ch = segChainCache.get(`${va}>${vb}`) || segChainCache.get(`${vb}>${va}`)?.slice().reverse();
      if (ch && ch.length > 2) {
        for (let k = 1; k < ch.length - 1; k++) expandedCap.push(ch[k]);
      }
    }

    if (expandedCap.length >= 3) {
      const cfi = nextFaces.length;
      nextFaces.push(expandedCap);
      nextUvs.push(expandedCap.map((_, i) => [0.5 + 0.4 * Math.cos((i / expandedCap.length) * Math.PI * 2), 0.5 + 0.4 * Math.sin((i / expandedCap.length) * Math.PI * 2)]));
      beveledFaceIndices.add(cfi);
    }
  }

  mesh.faces = nextFaces;
  mesh.faceUvs = nextUvs;
  mesh.pruneUnusedVertices();

  if (mode === 'face') {
    return { changed: true, selected: beveledFaceIndices };
  }
  const nextTopo = mesh.getTopology();
  const nextEdgeSel = new Set();
  for (let i = 0; i < newlyCreatedEdgeKeys.length; i++) {
    const ei = nextTopo.edgeMap.get(newlyCreatedEdgeKeys[i]);
    if (ei !== undefined) nextEdgeSel.add(ei);
  }
  return { changed: true, selected: nextEdgeSel };
}
