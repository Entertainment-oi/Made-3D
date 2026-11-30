import { computeFaceUnitNormal } from "./topologyCleanup.js";

export function collapseTinySeamSlivers(editableMesh, faceOrigins = null, { maxEdgeLen = 1e-3 } = {}) {
  if (!editableMesh || editableMesh.faces.length < 4) return { collapsed: 0 };
  const verts = editableMesh.verts;

  const seamLengths = [];
  {
    const topo = editableMesh.getTopology();
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      if (faceOrigins && !faceOrigins[e.faces[0]]?.wasTouched && !faceOrigins[e.faces[1]]?.wasTouched) continue;
      const pa = verts[e.a], pb = verts[e.b];
      const len = Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
      if (len > 1e-8) seamLengths.push(len);
    }
  }
  if (!seamLengths.length) return { collapsed: 0 };
  seamLengths.sort((a, b) => a - b);
  const medSeamLen = seamLengths[(seamLengths.length * 0.5) | 0];
  const sliverCut = Math.min(maxEdgeLen, medSeamLen * 0.18);
  const needleCut = Math.min(maxEdgeLen * 3.0, medSeamLen * 0.35);
  if (sliverCut <= 1e-7) return { collapsed: 0 };

  const triQualityInfo = (f) => {
    const p0 = verts[f[0]], p1 = verts[f[1]], p2 = verts[f[2]];
    const e01 = Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
    const e12 = Math.hypot(p2.x - p1.x, p2.y - p1.y, p2.z - p1.z);
    const e20 = Math.hypot(p0.x - p2.x, p0.y - p2.y, p0.z - p2.z);
    const e1x = p1.x - p0.x, e1y = p1.y - p0.y, e1z = p1.z - p0.z;
    const e2x = p2.x - p0.x, e2y = p2.y - p0.y, e2z = p2.z - p0.z;
    const cx = e1y * e2z - e1z * e2y;
    const cy = e1z * e2x - e1x * e2z;
    const cz = e1x * e2y - e1y * e2x;
    const area2 = Math.hypot(cx, cy, cz);
    const sumSq = e01 * e01 + e12 * e12 + e20 * e20;
    const maxProd = Math.max(e01 * e12, e12 * e20, e20 * e01);
    const q = sumSq > 1e-18 ? area2 / sumSq : 0;
    const sinSq = maxProd > 1e-12 ? (area2 * area2) / (maxProd * maxProd) : 0;
    return { q, sinSq, area2, minE: Math.min(e01, e12, e20), maxE: Math.max(e01, e12, e20) };
  };

  let totalCollapsed = 0;

  // Paso 0: Voltear diagonales entre pares de triángulos coplanares o casi planos tocados por el corte
  for (let fPass = 0; fPass < 3; fPass++) {
    const topo = editableMesh.getTopology();
    const V = verts.length;
    const vNbrs = Array.from({ length: V }, () => new Set());
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      vNbrs[e.a].add(e.b);
      vNbrs[e.b].add(e.a);
    }
    const faceTouched = new Uint8Array(editableMesh.faces.length);
    const fNormals = editableMesh.faces.map((f) => computeFaceUnitNormal(f, verts));
    let flips = 0;
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      if (e.faces.length !== 2) continue;
      const [fi0, fi1] = e.faces;
      if (faceTouched[fi0] || faceTouched[fi1]) continue;
      const f0 = editableMesh.faces[fi0], f1 = editableMesh.faces[fi1];
      if (!f0 || !f1 || f0.length !== 3 || f1.length !== 3) continue;
      if (faceOrigins && !faceOrigins[fi0]?.wasTouched && !faceOrigins[fi1]?.wasTouched) continue;
      if (faceOrigins && faceOrigins[fi0]?.shell !== faceOrigins[fi1]?.shell) continue;
      const n0 = fNormals[fi0], n1 = fNormals[fi1];
      if (!n0 || !n1 || (n0.x * n1.x + n0.y * n1.y + n0.z * n1.z) < 0.992) continue;

      const iu0 = f0.indexOf(e.a), iv0 = f0.indexOf(e.b);
      if (iu0 < 0 || iv0 < 0) continue;
      const uFirst = ((iu0 + 1) % 3) === iv0;
      const a = uFirst ? e.a : e.b;
      const b = uFirst ? e.b : e.a;
      const c = f0[3 - f0.indexOf(a) - f0.indexOf(b)];
      const d = f1[3 - f1.indexOf(a) - f1.indexOf(b)];
      if (c === d || vNbrs[c].has(d)) continue;

      const q0 = triQualityInfo(f0);
      const q1 = triQualityInfo(f1);
      const minSinBefore = Math.min(q0.sinSq, q1.sinSq);
      if (minSinBefore >= 0.03) continue; // ya tiene ángulo >= ~10°

      const nf0 = [a, d, c], nf1 = [d, b, c];
      const nn0 = computeFaceUnitNormal(nf0, verts);
      const nn1 = computeFaceUnitNormal(nf1, verts);
      if (!nn0 || !nn1) continue;
      if (nn0.x * n0.x + nn0.y * n0.y + nn0.z * n0.z < 0.985) continue;
      if (nn1.x * n1.x + nn1.y * n1.y + nn1.z * n1.z < 0.985) continue;
      const nq0 = triQualityInfo(nf0);
      const nq1 = triQualityInfo(nf1);
      const minSinAfter = Math.min(nq0.sinSq, nq1.sinSq);
      if (minSinAfter <= minSinBefore * 1.4) continue;

      const uv0 = editableMesh.faceUvs[fi0] || [[0, 0], [0, 0], [0, 0]];
      const uv1 = editableMesh.faceUvs[fi1] || [[0, 0], [0, 0], [0, 0]];
      const getUv = (face, uvs, vi) => {
        const idx = face.indexOf(vi);
        return idx >= 0 && uvs[idx] ? uvs[idx].slice() : [0, 0];
      };
      const uvA = getUv(f0, uv0, a), uvB = getUv(f0, uv0, b), uvC = getUv(f0, uv0, c), uvD = getUv(f1, uv1, d);
      editableMesh.faces[fi0] = nf0;
      editableMesh.faceUvs[fi0] = [uvA, uvD, uvC];
      editableMesh.faces[fi1] = nf1;
      editableMesh.faceUvs[fi1] = [uvD.slice(), uvB, uvC.slice()];
      if (faceOrigins?.[fi0]) faceOrigins[fi0].wasTouched = true;
      if (faceOrigins?.[fi1]) faceOrigins[fi1].wasTouched = true;
      vNbrs[a].delete(b); vNbrs[b].delete(a);
      vNbrs[c].add(d); vNbrs[d].add(c);
      faceTouched[fi0] = 1; faceTouched[fi1] = 1;
      flips++;
    }
    if (!flips) break;
    editableMesh.invalidateTopology();
  }

  for (let pass = 0; pass < 6; pass++) {
    const topo = editableMesh.getTopology();
    const V = verts.length;
    const F = editableMesh.faces.length;

    const isBoundaryVert = new Uint8Array(V);
    const isSeamVert = new Uint8Array(V);
    const isSharpCorner = new Uint8Array(V);
    const vertNeighbors = Array.from({ length: V }, () => new Set());
    const faceNormals = new Array(F);
    for (let fi = 0; fi < F; fi++) {
      faceNormals[fi] = computeFaceUnitNormal(editableMesh.faces[fi], verts);
    }

    const sharpEdgeDeg = new Int32Array(V);
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      vertNeighbors[e.a].add(e.b);
      vertNeighbors[e.b].add(e.a);
      if (e.faces.length !== 2) {
        isBoundaryVert[e.a] = 1;
        isBoundaryVert[e.b] = 1;
      } else {
        const na = faceNormals[e.faces[0]], nb = faceNormals[e.faces[1]];
        if (na && nb && (na.x * nb.x + na.y * nb.y + na.z * nb.z) < 0.65) {
          sharpEdgeDeg[e.a]++;
          sharpEdgeDeg[e.b]++;
        }
      }
    }
    for (let vi = 0; vi < V; vi++) {
      if (sharpEdgeDeg[vi] >= 3) isSharpCorner[vi] = 1;
    }

    if (faceOrigins) {
      for (let vi = 0; vi < V; vi++) {
        const inc = topo.vertFaces[vi] || [];
        let firstShell = -1;
        for (let i = 0; i < inc.length; i++) {
          const sh = faceOrigins[inc[i]]?.shell ?? -1;
          if (sh < 0) continue;
          if (firstShell < 0) firstShell = sh;
          else if (sh !== firstShell) { isSeamVert[vi] = 1; break; }
        }
      }
    }

    const triInfo = new Array(F);
    for (let fi = 0; fi < F; fi++) {
      if (editableMesh.faces[fi].length === 3) {
        triInfo[fi] = triQualityInfo(editableMesh.faces[fi]);
      }
    }

    const candidates = [];
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      if (e.faces.length !== 2) continue;
      if (isBoundaryVert[e.a] || isBoundaryVert[e.b]) continue;
      const fa = e.faces[0], fb = e.faces[1];
      if (fa === fb) continue;
      const lenA = editableMesh.faces[fa].length;
      const lenB = editableMesh.faces[fb].length;
      if (lenA < 3 || lenB < 3) continue;
      if (faceOrigins && !faceOrigins[fa]?.wasTouched && !faceOrigins[fb]?.wasTouched) continue;
      const pa = verts[e.a], pb = verts[e.b];
      const len = Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);

      const isSharpTri =
        (triInfo[fa] && triInfo[fa].sinSq < 0.06 && Math.abs(len - triInfo[fa].minE) < 1e-7) ||
        (triInfo[fb] && triInfo[fb].sinSq < 0.06 && Math.abs(len - triInfo[fb].minE) < 1e-7);

      if (len < sliverCut || (isSharpTri && len < needleCut)) {
        candidates.push({ ei, u: e.a, v: e.b, fa, fb, len });
      }
    }

    if (!candidates.length) break;
    candidates.sort((a, b) => a.len - b.len);

    const dirtyVert = new Uint8Array(V);
    const droppedFace = new Uint8Array(F);

    let collapsedHere = 0;
    for (let i = 0; i < candidates.length; i++) {
      const { u, v, fa, fb } = candidates[i];
      if (dirtyVert[u] || dirtyVert[v] || droppedFace[fa] || droppedFace[fb]) continue;

      const fA = editableMesh.faces[fa];
      const fB = editableMesh.faces[fb];
      const bothTris = fA.length === 3 && fB.length === 3;
      const expectedCommon = (fA.length === 3 ? 1 : 0) + (fB.length === 3 ? 1 : 0);

      let commonCount = 0;
      const nu = vertNeighbors[u];
      const nv = vertNeighbors[v];
      for (const w of nu) {
        if (nv.has(w)) commonCount++;
      }
      if (commonCount !== expectedCommon) continue;

      if (isSharpCorner[u] && isSharpCorner[v]) continue;

      const seamU = isSeamVert[u], seamV = isSeamVert[v];
      const cornerU = isSharpCorner[u], cornerV = isSharpCorner[v];
      const ridgeU = sharpEdgeDeg[u] > 0, ridgeV = sharpEdgeDeg[v] > 0;
      const pu = verts[u], pv = verts[v];
      let target;
      if (cornerU && !cornerV) {
        target = { x: pu.x, y: pu.y, z: pu.z };
      } else if (!cornerU && cornerV) {
        target = { x: pv.x, y: pv.y, z: pv.z };
      } else if (seamU && !seamV) {
        target = { x: pu.x, y: pu.y, z: pu.z };
      } else if (!seamU && seamV) {
        target = { x: pv.x, y: pv.y, z: pv.z };
      } else if (ridgeU && !ridgeV) {
        target = { x: pu.x, y: pu.y, z: pu.z };
      } else if (!ridgeU && ridgeV) {
        target = { x: pv.x, y: pv.y, z: pv.z };
      } else {
        target = { x: (pu.x + pv.x) * 0.5, y: (pu.y + pv.y) * 0.5, z: (pu.z + pv.z) * 0.5 };
      }

      const dropF1 = fA.length === 3 ? fa : (fB.length === 3 ? fb : -1);
      const dropF2 = bothTris ? fb : -1;

      const incFaces = new Set([...(topo.vertFaces[u] || []), ...(topo.vertFaces[v] || [])]);
      let valid = true;
      for (const fi of incFaces) {
        if (fi === dropF1 || fi === dropF2 || droppedFace[fi]) continue;
        const oldN = faceNormals[fi];
        if (!oldN) { valid = false; break; }
        const f = editableMesh.faces[fi];
        // Si f contiene ambos u y v (ej. quad/N-gono cuando !bothTris), solo quedará kept en lugar de (u,v)
        const mapped = [];
        const seenMapped = new Set();
        for (let k = 0; k < f.length; k++) {
          const vi = f[k];
          const mv = (vi === u || vi === v) ? -1 : vi;
          if (mapped.length && mapped[mapped.length - 1] === mv) continue;
          if (mapped.length && mv === mapped[0] && k === f.length - 1) continue;
          if (seenMapped.has(mv)) { valid = false; break; }
          seenMapped.add(mv);
          mapped.push(mv);
        }
        if (!valid || mapped.length < 3) { valid = false; break; }
        const pts = mapped.map((vi) => (vi === -1 ? target : verts[vi]));
        let nx = 0, ny = 0, nz = 0;
        for (let k = 0; k < pts.length; k++) {
          const p = pts[k], q = pts[(k + 1) % pts.length];
          nx += (p.y - q.y) * (p.z + q.z);
          ny += (p.z - q.z) * (p.x + q.x);
          nz += (p.x - q.x) * (p.y + q.y);
        }
        const nl = Math.hypot(nx, ny, nz);
        if (nl < 1e-12) { valid = false; break; }
        const dot = (nx / nl) * oldN.x + (ny / nl) * oldN.y + (nz / nl) * oldN.z;
        if (dot <= 0.45) { valid = false; break; }
      }
      if (!valid) continue;

      const kept = Math.min(u, v);
      const drop = Math.max(u, v);
      verts[kept] = target;
      droppedFace[dropF1] = 1;
      if (dropF2 >= 0) droppedFace[dropF2] = 1;

      for (const fi of incFaces) {
        if (fi === dropF1 || fi === dropF2 || droppedFace[fi]) continue;
        const f = editableMesh.faces[fi];
        const fUv = editableMesh.faceUvs[fi];
        const nextIdx = [];
        const nextUv = fUv ? [] : null;
        for (let k = 0; k < f.length; k++) {
          const vi = f[k] === drop ? kept : f[k];
          if (nextIdx.length && nextIdx[nextIdx.length - 1] === vi) continue;
          if (nextIdx.length && vi === nextIdx[0] && k === f.length - 1) continue;
          nextIdx.push(vi);
          if (nextUv) nextUv.push((fUv[k] || [0, 0]).slice());
        }
        editableMesh.faces[fi] = nextIdx;
        if (nextUv) editableMesh.faceUvs[fi] = nextUv;
        if (faceOrigins?.[fi]) faceOrigins[fi].wasTouched = true;
      }

      dirtyVert[u] = 1;
      dirtyVert[v] = 1;
      for (const w of nu) dirtyVert[w] = 1;
      for (const w of nv) dirtyVert[w] = 1;
      collapsedHere++;
    }

    if (!collapsedHere) break;
    totalCollapsed += collapsedHere;

    const nextFaces = [];
    const nextUvs = [];
    const nextOrigins = faceOrigins ? [] : null;
    for (let fi = 0; fi < F; fi++) {
      if (droppedFace[fi]) continue;
      nextFaces.push(editableMesh.faces[fi]);
      nextUvs.push(editableMesh.faceUvs[fi] || editableMesh.faces[fi].map(() => [0, 0]));
      if (nextOrigins) nextOrigins.push(faceOrigins[fi]);
    }
    editableMesh.faces = nextFaces;
    editableMesh.faceUvs = nextUvs;
    if (faceOrigins && nextOrigins) faceOrigins.splice(0, faceOrigins.length, ...nextOrigins);
    editableMesh.invalidateTopology();
  }

  return { collapsed: totalCollapsed };
}
