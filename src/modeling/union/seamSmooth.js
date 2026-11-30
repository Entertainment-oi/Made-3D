import { edgeKey } from "../EditableMesh.js";
import { computePolygonBasis3D, earClipSimplePoly } from "./polySplit.js";
import { computeFaceUnitNormal } from "./topologyCleanup.js";

export function smoothUnionSeam(editableMesh, faceOrigins = null, seamSmooth = 0) {
  const s = Math.max(0, Math.min(1, Number(seamSmooth) || 0));
  if (s <= 0 || !editableMesh || editableMesh.faces.length < 4) {
    return { smoothed: false, refinedFaces: 0 };
  }
  if (!faceOrigins || faceOrigins.length !== editableMesh.faces.length) {
    return { smoothed: false, refinedFaces: 0 };
  }

  const collectSeamData = () => {
    const topo = editableMesh.getTopology();
    const seamVerts = new Set();
    const seamEdgeLens = [];
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      if (e.faces.length < 2) continue;
      let s0 = -1;
      let multiShell = false;
      for (let i = 0; i < e.faces.length; i++) {
        const sh = faceOrigins[e.faces[i]]?.shell ?? -1;
        if (sh < 0) continue;
        if (s0 < 0) s0 = sh;
        else if (sh !== s0) { multiShell = true; break; }
      }
      if (multiShell) {
        seamVerts.add(e.a);
        seamVerts.add(e.b);
        const pa = editableMesh.verts[e.a], pb = editableMesh.verts[e.b];
        const l = Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
        if (l > 1e-8) seamEdgeLens.push(l);
      }
    }
    for (let vi = 0; vi < editableMesh.verts.length; vi++) {
      if (seamVerts.has(vi)) continue;
      const inc = topo.vertFaces[vi] || [];
      let s0 = -1;
      for (let i = 0; i < inc.length; i++) {
        const sh = faceOrigins[inc[i]]?.shell ?? -1;
        if (sh < 0) continue;
        if (s0 < 0) s0 = sh;
        else if (sh !== s0) { seamVerts.add(vi); break; }
      }
    }
    return { topo, seamVerts, seamEdgeLens };
  };

  let { topo, seamVerts, seamEdgeLens } = collectSeamData();
  if (!seamVerts.size) return { smoothed: false, refinedFaces: 0 };

  // 0. Triangular N-gonos (>=5 vértices) que tocan la costura para que el remallado sea válido
  {
    let splitNgons = false;
    const nextFaces = [];
    const nextUvs = [];
    const nextOrigins = [];
    for (let fi = 0; fi < editableMesh.faces.length; fi++) {
      const f = editableMesh.faces[fi];
      const fUv = editableMesh.faceUvs[fi] || f.map(() => [0, 0]);
      const orig = faceOrigins[fi] || { origFaceId: -1, shell: -1, wasTouched: false };
      if (f.length >= 5 && f.some((vi) => seamVerts.has(vi))) {
        const pts3D = f.map((vi) => editableMesh.verts[vi]);
        const basis = computePolygonBasis3D(pts3D);
        if (basis && basis.pts2D) {
          const tris2D = earClipSimplePoly(f.map((_, idx) => idx), basis.pts2D);
          if (tris2D.length) {
            splitNgons = true;
            for (let t = 0; t < tris2D.length; t++) {
              const [ia, ib, ic] = tris2D[t];
              nextFaces.push([f[ia], f[ib], f[ic]]);
              nextUvs.push([(fUv[ia] || [0, 0]).slice(), (fUv[ib] || [0, 0]).slice(), (fUv[ic] || [0, 0]).slice()]);
              nextOrigins.push({ origFaceId: -1, shell: orig.shell, wasTouched: true });
            }
            continue;
          }
        }
      }
      nextFaces.push(f);
      nextUvs.push(fUv);
      nextOrigins.push(orig);
    }
    if (splitNgons) {
      editableMesh.faces = nextFaces;
      editableMesh.faceUvs = nextUvs;
      faceOrigins.splice(0, faceOrigins.length, ...nextOrigins);
      editableMesh.invalidateTopology();
      ({ topo, seamVerts, seamEdgeLens } = collectSeamData());
    }
  }

  // Calcular escala de la malla y radio geodésico del collar de transición
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < editableMesh.verts.length; i++) {
    const p = editableMesh.verts[i];
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
  }
  const diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) || 1;
  seamEdgeLens.sort((a, b) => a - b);
  const medSeamLen = seamEdgeLens.length ? seamEdgeLens[(seamEdgeLens.length * 0.5) | 0] : diag * 0.03;
  const filletRadius = Math.max(diag * 0.015, Math.min(diag * 0.075, medSeamLen * (0.65 + 1.05 * s)));
  const bandRadius = filletRadius * 1.25;

  // Dijkstra geodésico desde los vértices de costura hasta maxRadius
  const computeGeodesicDist = (maxDist) => {
    const V = editableMesh.verts.length;
    const dist = new Float64Array(V);
    dist.fill(Infinity);
    const curTopo = editableMesh.getTopology();
    const heap = []; // min-heap [d, vi]
    const pushHeap = (d, vi) => {
      heap.push([d, vi]);
      let idx = heap.length - 1;
      while (idx > 0) {
        const p = (idx - 1) >> 1;
        if (heap[p][0] <= heap[idx][0]) break;
        const tmp = heap[p]; heap[p] = heap[idx]; heap[idx] = tmp;
        idx = p;
      }
    };
    const popHeap = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let idx = 0;
        const n = heap.length;
        while (true) {
          let best = idx;
          const l = idx * 2 + 1, r = idx * 2 + 2;
          if (l < n && heap[l][0] < heap[best][0]) best = l;
          if (r < n && heap[r][0] < heap[best][0]) best = r;
          if (best === idx) break;
          const tmp = heap[idx]; heap[idx] = heap[best]; heap[best] = tmp;
          idx = best;
        }
      }
      return top;
    };

    for (const vi of seamVerts) {
      if (vi >= 0 && vi < V) {
        dist[vi] = 0;
        pushHeap(0, vi);
      }
    }

    const verts = editableMesh.verts;
    while (heap.length) {
      const [du, u] = popHeap();
      if (du > dist[u] || du >= maxDist) continue;
      const incE = curTopo.vertEdges[u] || [];
      const pu = verts[u];
      for (let i = 0; i < incE.length; i++) {
        const e = curTopo.edges[incE[i]];
        if (!e) continue;
        const w = e.a === u ? e.b : e.a;
        const pw = verts[w];
        const nd = du + Math.hypot(pw.x - pu.x, pw.y - pu.y, pw.z - pu.z);
        if (nd < dist[w] && nd <= maxDist) {
          dist[w] = nd;
          pushHeap(nd, w);
        }
      }
    }
    return { dist, topo: curTopo };
  };

  // Detectar aristas agudas pre-existentes de las propias piezas (misma shell, dihedral < 0.68)
  // para evitar deformar filos de cajas o tapas de cilindros al suavizar la costura.
  const sharpFeatureEdges = new Set();
  const buildFeatureMaps = () => {
    const fNorms = editableMesh.faces.map((f) => computeFaceUnitNormal(f, editableMesh.verts));
    const vCount = editableMesh.verts.length;
    const featAdj = Array.from({ length: vCount }, () => []);
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      if (e.faces.length !== 2) continue;
      if (sharpFeatureEdges.has(e.key)) {
        featAdj[e.a].push(e.b);
        featAdj[e.b].push(e.a);
        continue;
      }
      const sh0 = faceOrigins[e.faces[0]]?.shell ?? -1;
      const sh1 = faceOrigins[e.faces[1]]?.shell ?? -1;
      if (sh0 < 0 || sh0 !== sh1) continue;
      const n0 = fNorms[e.faces[0]], n1 = fNorms[e.faces[1]];
      if (n0 && n1 && (n0.x * n1.x + n0.y * n1.y + n0.z * n1.z) < 0.68) {
        sharpFeatureEdges.add(e.key);
        featAdj[e.a].push(e.b);
        featAdj[e.b].push(e.a);
      }
    }
    return featAdj;
  };
  let featAdj = buildFeatureMaps();

  let { dist: geoDist } = computeGeodesicDist(bandRadius * 1.2);

  // 1. Subdividir quads en el collar geodésico y ejecutar remallado isotrópico local
  let refinedFaces = 0;
  {
    const nextFaces = [];
    const nextUvs = [];
    const nextOrigins = [];
    const verts = editableMesh.verts;
    const triQual = (a, b, c) => {
      const pa = verts[a], pb = verts[b], pc = verts[c];
      const e1x = pb.x - pa.x, e1y = pb.y - pa.y, e1z = pb.z - pa.z;
      const e2x = pc.x - pa.x, e2y = pc.y - pa.y, e2z = pc.z - pa.z;
      const cx = e1y * e2z - e1z * e2y;
      const cy = e1z * e2x - e1x * e2z;
      const cz = e1x * e2y - e1y * e2x;
      const area2 = Math.hypot(cx, cy, cz);
      const lSq = (e1x * e1x + e1y * e1y + e1z * e1z) + (e2x * e2x + e2y * e2y + e2z * e2z) +
        ((pc.x - pb.x) ** 2 + (pc.y - pb.y) ** 2 + (pc.z - pb.z) ** 2);
      return area2 / (lSq || 1e-12);
    };

    for (let fi = 0; fi < editableMesh.faces.length; fi++) {
      const f = editableMesh.faces[fi];
      const fUv = editableMesh.faceUvs[fi] || f.map(() => [0, 0]);
      const orig = faceOrigins[fi] || { origFaceId: -1, shell: -1, wasTouched: false };
      if (f.length === 4 && f.some((vi) => geoDist[vi] <= bandRadius * 1.55)) {
        const q02 = Math.min(triQual(f[0], f[1], f[2]), triQual(f[0], f[2], f[3]));
        const q13 = Math.min(triQual(f[1], f[2], f[3]), triQual(f[1], f[3], f[0]));
        const u0 = fUv[0] || [0, 0], u1 = fUv[1] || [0, 0], u2 = fUv[2] || [0, 0], u3 = fUv[3] || [0, 0];
        if (q02 >= q13) {
          nextFaces.push([f[0], f[1], f[2]], [f[0], f[2], f[3]]);
          nextUvs.push([u0.slice(), u1.slice(), u2.slice()], [u0.slice(), u2.slice(), u3.slice()]);
        } else {
          nextFaces.push([f[1], f[2], f[3]], [f[1], f[3], f[0]]);
          nextUvs.push([u1.slice(), u2.slice(), u3.slice()], [u1.slice(), u3.slice(), u0.slice()]);
        }
        nextOrigins.push({ origFaceId: -1, shell: orig.shell, wasTouched: true }, { origFaceId: -1, shell: orig.shell, wasTouched: true });
        refinedFaces++;
      } else {
        nextFaces.push(f);
        nextUvs.push(fUv);
        nextOrigins.push(orig);
      }
    }
    if (refinedFaces > 0) {
      editableMesh.faces = nextFaces;
      editableMesh.faceUvs = nextUvs;
      faceOrigins.splice(0, faceOrigins.length, ...nextOrigins);
      editableMesh.invalidateTopology();
      ({ topo, seamVerts } = collectSeamData());
      ({ dist: geoDist } = computeGeodesicDist(bandRadius));
      featAdj = buildFeatureMaps();
    }
  }

  // Remallado isotrópico local dentro de geoDist <= bandRadius (Edge Split -> Collapse -> Edge Flip -> Tangential Relax)
  const targetLen = Math.max(diag * 0.008, Math.min(filletRadius * 0.42, medSeamLen * 1.05));
  const remeshIters = 5;
  for (let rIter = 0; rIter < remeshIters; rIter++) {
    if (editableMesh.faces.length >= 35000) break;

    // A) Edge Split en aristas largas dentro de la banda (intercalado con colapso y volteo en cada iteración)
    {
      ({ dist: geoDist, topo } = computeGeodesicDist(bandRadius * 1.15));
      const maxLen = targetLen * 1.42;
      const splitMap = new Map(); // edgeKey -> { u, v, midVi }
      for (let ei = 0; ei < topo.edges.length; ei++) {
        const e = topo.edges[ei];
        if (e.faces.length !== 2) continue;
        const fa = editableMesh.faces[e.faces[0]], fb = editableMesh.faces[e.faces[1]];
        if (!fa || !fb || fa.length !== 3 || fb.length !== 3) continue;
        const pa = editableMesh.verts[e.a], pb = editableMesh.verts[e.b];
        const len = Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
        const endInBand = geoDist[e.a] <= bandRadius || geoDist[e.b] <= bandRadius;
        if (!endInBand) {
          if (len <= maxLen * 1.55) continue;
          const oppInBand =
            fa.some((vi) => geoDist[vi] <= bandRadius * 1.05) ||
            fb.some((vi) => geoDist[vi] <= bandRadius * 1.05);
          if (!oppInBand) continue;
        } else if (len <= maxLen) {
          continue;
        }
        const midVi = editableMesh.verts.length;
        editableMesh.verts.push({
          x: (pa.x + pb.x) * 0.5,
          y: (pa.y + pb.y) * 0.5,
          z: (pa.z + pb.z) * 0.5,
        });
        if (sharpFeatureEdges.has(e.key)) {
          sharpFeatureEdges.delete(e.key);
          sharpFeatureEdges.add(edgeKey(e.a, midVi));
          sharpFeatureEdges.add(edgeKey(midVi, e.b));
        }
        splitMap.set(e.key, { u: e.a, v: e.b, midVi });
      }

      if (splitMap.size > 0 && editableMesh.faces.length + splitMap.size * 2 < 35000) {

      const nextFaces = [];
      const nextUvs = [];
      const nextOrigins = [];
      const distSqV = (vi, vj) => {
        const a = editableMesh.verts[vi], b = editableMesh.verts[vj];
        return (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
      };
      for (let fi = 0; fi < editableMesh.faces.length; fi++) {
        const f = editableMesh.faces[fi];
        const fUv = editableMesh.faceUvs[fi] || f.map(() => [0, 0]);
        const orig = faceOrigins[fi] || { origFaceId: -1, shell: -1, wasTouched: false };
        if (f.length !== 3) {
          nextFaces.push(f); nextUvs.push(fUv); nextOrigins.push(orig);
          continue;
        }
        const splits = new Array(3);
        let cnt = 0;
        for (let k = 0; k < 3; k++) {
          const sp = splitMap.get(edgeKey(f[k], f[(k + 1) % 3]));
          if (sp) {
            const ua = fUv[k] || [0, 0], ub = fUv[(k + 1) % 3] || [0, 0];
            splits[k] = { midVi: sp.midVi, uv: [(ua[0] + ub[0]) * 0.5, (ua[1] + ub[1]) * 0.5] };
            cnt++;
          } else {
            splits[k] = null;
          }
        }
        if (cnt === 0) {
          nextFaces.push(f); nextUvs.push(fUv); nextOrigins.push(orig);
          continue;
        }
        refinedFaces++;
        const pushTri = (vertsArr, uvsArr) => {
          nextFaces.push(vertsArr);
          nextUvs.push(uvsArr);
          nextOrigins.push({ origFaceId: -1, shell: orig.shell, wasTouched: true });
        };
        const [v0, v1, v2] = f;
        const [u0, u1, u2] = [fUv[0] || [0, 0], fUv[1] || [0, 0], fUv[2] || [0, 0]];
        const [s0, s1, s2] = splits;
        if (cnt === 3) {
          pushTri([v0, s0.midVi, s2.midVi], [u0.slice(), s0.uv.slice(), s2.uv.slice()]);
          pushTri([s0.midVi, v1, s1.midVi], [s0.uv.slice(), u1.slice(), s1.uv.slice()]);
          pushTri([s2.midVi, s1.midVi, v2], [s2.uv.slice(), s1.uv.slice(), u2.slice()]);
          pushTri([s0.midVi, s1.midVi, s2.midVi], [s0.uv.slice(), s1.uv.slice(), s2.uv.slice()]);
        } else if (cnt === 2) {
          const rot = !s1 ? 0 : (!s2 ? 1 : 2);
          const rv = [f[rot], f[(rot + 1) % 3], f[(rot + 2) % 3]];
          const ru = [fUv[rot] || [0, 0], fUv[(rot + 1) % 3] || [0, 0], fUv[(rot + 2) % 3] || [0, 0]];
          const sa = splits[rot], sb = splits[(rot + 2) % 3];
          pushTri([rv[0], sa.midVi, sb.midVi], [ru[0].slice(), sa.uv.slice(), sb.uv.slice()]);
          if (distSqV(sa.midVi, rv[2]) <= distSqV(sb.midVi, rv[1])) {
            pushTri([sa.midVi, rv[1], rv[2]], [sa.uv.slice(), ru[1].slice(), ru[2].slice()]);
            pushTri([sa.midVi, rv[2], sb.midVi], [sa.uv.slice(), ru[2].slice(), sb.uv.slice()]);
          } else {
            pushTri([sa.midVi, rv[1], sb.midVi], [sa.uv.slice(), ru[1].slice(), sb.uv.slice()]);
            pushTri([sb.midVi, rv[1], rv[2]], [sb.uv.slice(), ru[1].slice(), ru[2].slice()]);
          }
        } else {
          const rot = s0 ? 0 : (s1 ? 1 : 2);
          const rv = [f[rot], f[(rot + 1) % 3], f[(rot + 2) % 3]];
          const ru = [fUv[rot] || [0, 0], fUv[(rot + 1) % 3] || [0, 0], fUv[(rot + 2) % 3] || [0, 0]];
          const sm = splits[rot];
          pushTri([rv[0], sm.midVi, rv[2]], [ru[0].slice(), sm.uv.slice(), ru[2].slice()]);
          pushTri([sm.midVi, rv[1], rv[2]], [sm.uv.slice(), ru[1].slice(), ru[2].slice()]);
        }
      }
        editableMesh.faces = nextFaces;
        editableMesh.faceUvs = nextUvs;
        faceOrigins.splice(0, faceOrigins.length, ...nextOrigins);
        editableMesh.invalidateTopology();
        ({ topo, seamVerts } = collectSeamData());
        featAdj = buildFeatureMaps();
      }
    }

    // B) Colapso de aristas cortas o esquirlas dentro de la banda
    ({ dist: geoDist, topo } = computeGeodesicDist(bandRadius));
    const V = editableMesh.verts.length;
    const minLen = targetLen * 0.42;
    const sliverLenCap = targetLen * 0.78;
    const isBoundaryVert = new Uint8Array(V);
    const vertNeighbors = Array.from({ length: V }, () => new Set());
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      vertNeighbors[e.a].add(e.b);
      vertNeighbors[e.b].add(e.a);
      if (e.faces.length !== 2) {
        isBoundaryVert[e.a] = 1;
        isBoundaryVert[e.b] = 1;
      }
    }
    const faceNormals = editableMesh.faces.map((f) => computeFaceUnitNormal(f, editableMesh.verts));
    const triQCol = (f) => {
      if (!f || f.length !== 3) return 1;
      const p0 = editableMesh.verts[f[0]], p1 = editableMesh.verts[f[1]], p2 = editableMesh.verts[f[2]];
      const e1x = p1.x - p0.x, e1y = p1.y - p0.y, e1z = p1.z - p0.z;
      const e2x = p2.x - p0.x, e2y = p2.y - p0.y, e2z = p2.z - p0.z;
      const area2 = Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
      const l01 = e1x * e1x + e1y * e1y + e1z * e1z;
      const l20 = e2x * e2x + e2y * e2y + e2z * e2z;
      const l12 = (p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2 + (p2.z - p1.z) ** 2;
      return area2 / ((l01 + l20 + l12) || 1e-12);
    };
    const droppedFace = new Uint8Array(editableMesh.faces.length);
    const dirtyVert = new Uint8Array(V);
    const candidates = [];
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      if (e.faces.length !== 2) continue;
      if (isBoundaryVert[e.a] || isBoundaryVert[e.b]) continue;
      if (Math.min(geoDist[e.a], geoDist[e.b]) > bandRadius * 0.94) continue;
      const fa = editableMesh.faces[e.faces[0]], fb = editableMesh.faces[e.faces[1]];
      if (!fa || !fb || fa.length !== 3 || fb.length !== 3) continue;
      const pa = editableMesh.verts[e.a], pb = editableMesh.verts[e.b];
      const len = Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
      const isBadSliver = Math.min(triQCol(fa), triQCol(fb)) < 0.045;
      if (len < minLen || (isBadSliver && len < sliverLenCap)) candidates.push({ ei, len });
    }
    candidates.sort((x, y) => x.len - y.len);
    let collapsedHere = 0;
    for (let ci = 0; ci < candidates.length; ci++) {
      const e = topo.edges[candidates[ci].ei];
      const u = e.a, v = e.b;
      if (dirtyVert[u] || dirtyVert[v]) continue;
      const [fa, fb] = e.faces;
      if (droppedFace[fa] || droppedFace[fb]) continue;

      const fDegU = featAdj[u]?.length || 0;
      const fDegV = featAdj[v]?.length || 0;
      // Proteger esquinas rígidas fuera de la costura
      if ((fDegU >= 3 && !seamVerts.has(u)) && (fDegV >= 3 && !seamVerts.has(v))) continue;

      let common = 0;
      const nu = vertNeighbors[u], nv = vertNeighbors[v];
      for (const w of nu) {
        if (nv.has(w)) common++;
      }
      if (common !== 2) continue;

      const seamU = seamVerts.has(u), seamV = seamVerts.has(v);
      const pu = editableMesh.verts[u], pv = editableMesh.verts[v];
      let target;
      if (fDegU >= 3 && !seamU) target = { x: pu.x, y: pu.y, z: pu.z };
      else if (fDegV >= 3 && !seamV) target = { x: pv.x, y: pv.y, z: pv.z };
      else if (seamU && !seamV) target = { x: pu.x, y: pu.y, z: pu.z };
      else if (!seamU && seamV) target = { x: pv.x, y: pv.y, z: pv.z };
      else if (fDegU > 0 && fDegV === 0) target = { x: pu.x, y: pu.y, z: pu.z };
      else if (fDegV > 0 && fDegU === 0) target = { x: pv.x, y: pv.y, z: pv.z };
      else target = { x: (pu.x + pv.x) * 0.5, y: (pu.y + pv.y) * 0.5, z: (pu.z + pv.z) * 0.5 };

      const incFaces = new Set([...(topo.vertFaces[u] || []), ...(topo.vertFaces[v] || [])]);
      let valid = true;
      for (const fi of incFaces) {
        if (fi === fa || fi === fb || droppedFace[fi]) continue;
        const oldN = faceNormals[fi];
        if (!oldN) { valid = false; break; }
        const f = editableMesh.faces[fi];
        const pts = f.map((vi) => ((vi === u || vi === v) ? target : editableMesh.verts[vi]));
        const curN = computeFaceUnitNormal([0, 1, 2], pts);
        if (!curN || curN.x * oldN.x + curN.y * oldN.y + curN.z * oldN.z <= 0.4) {
          valid = false; break;
        }
      }
      if (!valid) continue;

      const kept = Math.min(u, v), drop = Math.max(u, v);
      editableMesh.verts[kept] = target;
      droppedFace[fa] = 1;
      droppedFace[fb] = 1;
      for (const fi of incFaces) {
        if (fi === fa || fi === fb || droppedFace[fi]) continue;
        const f = editableMesh.faces[fi];
        for (let k = 0; k < f.length; k++) {
          if (f[k] === drop) f[k] = kept;
        }
        if (faceOrigins[fi]) faceOrigins[fi].wasTouched = true;
      }
      // Remapear sharpFeatureEdges de drop -> kept
      if (sharpFeatureEdges.size > 0) {
        for (const ck of [...sharpFeatureEdges]) {
          const sep = ck.indexOf('_');
          const ca = Number(ck.slice(0, sep)), cb = Number(ck.slice(sep + 1));
          if (ca !== drop && cb !== drop) continue;
          sharpFeatureEdges.delete(ck);
          const na = ca === drop ? kept : ca;
          const nb = cb === drop ? kept : cb;
          if (na !== nb) sharpFeatureEdges.add(edgeKey(na, nb));
        }
      }
      dirtyVert[u] = 1; dirtyVert[v] = 1;
      for (const w of nu) dirtyVert[w] = 1;
      for (const w of nv) dirtyVert[w] = 1;
      collapsedHere++;
    }
    if (collapsedHere > 0) {
      const nextFaces = [], nextUvs = [], nextOrigins = [];
      for (let fi = 0; fi < editableMesh.faces.length; fi++) {
        if (droppedFace[fi]) continue;
        nextFaces.push(editableMesh.faces[fi]);
        nextUvs.push(editableMesh.faceUvs[fi] || editableMesh.faces[fi].map(() => [0, 0]));
        nextOrigins.push(faceOrigins[fi]);
      }
      editableMesh.faces = nextFaces;
      editableMesh.faceUvs = nextUvs;
      faceOrigins.splice(0, faceOrigins.length, ...nextOrigins);
      editableMesh.invalidateTopology();
      ({ topo, seamVerts } = collectSeamData());
      featAdj = buildFeatureMaps();
    }

    // C) Edge Flip guiado por eliminación de esquirlas + valencia (objetivo = 6) con guarda diedral (> 0.72)
    ({ dist: geoDist, topo } = computeGeodesicDist(bandRadius));
    const Vflip = editableMesh.verts.length;
    const deg = new Int32Array(Vflip);
    const vNeighbors = Array.from({ length: Vflip }, () => new Set());
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      deg[e.a]++; deg[e.b]++;
      vNeighbors[e.a].add(e.b);
      vNeighbors[e.b].add(e.a);
    }
    const faceTouched = new Uint8Array(editableMesh.faces.length);
    const vertsArr = editableMesh.verts;
    const triQuality = (p0, p1, p2) => {
      const e1x = p1.x - p0.x, e1y = p1.y - p0.y, e1z = p1.z - p0.z;
      const e2x = p2.x - p0.x, e2y = p2.y - p0.y, e2z = p2.z - p0.z;
      const cx = e1y * e2z - e1z * e2y;
      const cy = e1z * e2x - e1x * e2z;
      const cz = e1x * e2y - e1y * e2x;
      const area2 = Math.hypot(cx, cy, cz);
      if (area2 < 1e-12) return { q: 0, n: null };
      const sumSq =
        (e1x * e1x + e1y * e1y + e1z * e1z) +
        (e2x * e2x + e2y * e2y + e2z * e2z) +
        ((p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2 + (p2.z - p1.z) ** 2);
      return { q: area2 / (sumSq || 1e-12), n: { x: cx / area2, y: cy / area2, z: cz / area2 } };
    };
    let flips = 0;
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      if (e.faces.length !== 2) continue;
      if (sharpFeatureEdges.has(e.key)) continue;
      if (geoDist[e.a] > bandRadius && geoDist[e.b] > bandRadius) continue;
      const [fi0, fi1] = e.faces;
      if (faceTouched[fi0] || faceTouched[fi1]) continue;
      const f0 = editableMesh.faces[fi0], f1 = editableMesh.faces[fi1];
      if (!f0 || !f1 || f0.length !== 3 || f1.length !== 3) continue;

      const iu0 = f0.indexOf(e.a), iv0 = f0.indexOf(e.b);
      if (iu0 < 0 || iv0 < 0) continue;
      const uFirstInF0 = ((iu0 + 1) % 3) === iv0;
      const a = uFirstInF0 ? e.a : e.b;
      const b = uFirstInF0 ? e.b : e.a;
      const c = f0[3 - f0.indexOf(a) - f0.indexOf(b)];
      const d = f1[3 - f1.indexOf(a) - f1.indexOf(b)];
      if (c === d || vNeighbors[c].has(d)) continue;
      if (deg[a] <= 3 || deg[b] <= 3) continue;

      const t0 = triQuality(vertsArr[a], vertsArr[b], vertsArr[c]);
      const t1 = triQuality(vertsArr[b], vertsArr[a], vertsArr[d]);
      const minQBefore = Math.min(t0.q, t1.q);
      const maxQBefore = Math.max(t0.q, t1.q);
      const n0 = triQuality(vertsArr[a], vertsArr[d], vertsArr[c]);
      const n1 = triQuality(vertsArr[d], vertsArr[b], vertsArr[c]);
      if (!n0.n || !n1.n) continue;
      if (n0.n.x * n1.n.x + n0.n.y * n1.n.y + n0.n.z * n1.n.z < 0.72) continue;

      const regularValid =
        t0.n && t1.n &&
        (t0.n.x * t1.n.x + t0.n.y * t1.n.y + t0.n.z * t1.n.z >= 0.72) &&
        (n0.n.x * t0.n.x + n0.n.y * t0.n.y + n0.n.z * t0.n.z >= 0.55) &&
        (n1.n.x * t1.n.x + n1.n.y * t1.n.y + n1.n.z * t1.n.z >= 0.55);

      let sliverValid = false;
      if (!regularValid && minQBefore < 0.03 && maxQBefore >= 0.01) {
        const refN = t0.q >= t1.q ? t0.n : t1.n;
        if (
          refN &&
          n0.n.x * refN.x + n0.n.y * refN.y + n0.n.z * refN.z >= 0.82 &&
          n1.n.x * refN.x + n1.n.y * refN.y + n1.n.z * refN.z >= 0.82 &&
          n0.n.x * n1.n.x + n0.n.y * n1.n.y + n0.n.z * n1.n.z >= 0.85 &&
          Math.min(n0.q, n1.q) >= Math.max(0.005, minQBefore * 2.5)
        ) {
          // Confirmar que los dos triángulos resultantes conservan la misma orientación alrededor de refN
          const pa = vertsArr[a], pb = vertsArr[b], pc = vertsArr[c], pd = vertsArr[d];
          const slivV = t0.q < t1.q ? pc : pd;
          const e1x = pb.x - pa.x, e1y = pb.y - pa.y, e1z = pb.z - pa.z;
          const e2x = slivV.x - pa.x, e2y = slivV.y - pa.y, e2z = slivV.z - pa.z;
          const sgn = t0.q < t1.q ? 1 : -1;
          const cx = (e1y * e2z - e1z * e2y) * sgn;
          const cy = (e1z * e2x - e1x * e2z) * sgn;
          const cz = (e1x * e2y - e1y * e2x) * sgn;
          const refOpp = t0.q < t1.q ? pd : pc;
          const r1x = pb.x - pa.x, r1y = pb.y - pa.y, r1z = pb.z - pa.z;
          const r2x = refOpp.x - pa.x, r2y = refOpp.y - pa.y, r2z = refOpp.z - pa.z;
          const refArea2 = Math.hypot(r1y * r2z - r1z * r2y, r1z * r2x - r1x * r2z, r1x * r2y - r1y * r2x);
          if (cx * refN.x + cy * refN.y + cz * refN.z >= -0.05 * refArea2) {
            sliverValid = true;
          }
        }
      }
      if (!regularValid && !sliverValid) continue;

      const errBefore = (deg[a] - 6) ** 2 + (deg[b] - 6) ** 2 + (deg[c] - 6) ** 2 + (deg[d] - 6) ** 2;
      const errAfter = (deg[a] - 7) ** 2 + (deg[b] - 7) ** 2 + (deg[c] - 5) ** 2 + (deg[d] - 5) ** 2;
      const minQAfter = Math.min(n0.q, n1.q);
      if (minQAfter < minQBefore * 0.65) continue;
      const fixesSliver = sliverValid || (minQBefore < 0.14 && minQAfter > Math.max(minQBefore * 1.2, 0.05) && errAfter <= errBefore + 4) || minQAfter > minQBefore * 1.75;
      if (!fixesSliver && !(errAfter < errBefore || (errAfter === errBefore && minQAfter > minQBefore * 1.06))) continue;

      const uv0 = editableMesh.faceUvs[fi0] || [[0, 0], [0, 0], [0, 0]];
      const uv1 = editableMesh.faceUvs[fi1] || [[0, 0], [0, 0], [0, 0]];
      const getUv = (face, uvs, vi) => {
        const idx = face.indexOf(vi);
        return idx >= 0 && uvs[idx] ? uvs[idx].slice() : [0, 0];
      };
      const uvA = getUv(f0, uv0, a), uvB = getUv(f0, uv0, b), uvC = getUv(f0, uv0, c), uvD = getUv(f1, uv1, d);
      editableMesh.faces[fi0] = [a, d, c];
      editableMesh.faceUvs[fi0] = [uvA, uvD, uvC];
      editableMesh.faces[fi1] = [d, b, c];
      editableMesh.faceUvs[fi1] = [uvD.slice(), uvB, uvC.slice()];
      if (faceOrigins[fi0]) faceOrigins[fi0].wasTouched = true;
      if (faceOrigins[fi1]) faceOrigins[fi1].wasTouched = true;

      deg[a]--; deg[b]--; deg[c]++; deg[d]++;
      vNeighbors[a].delete(b); vNeighbors[b].delete(a);
      vNeighbors[c].add(d); vNeighbors[d].add(c);
      faceTouched[fi0] = 1; faceTouched[fi1] = 1;
      flips++;
    }
    if (flips > 0) {
      editableMesh.invalidateTopology();
      ({ topo, seamVerts } = collectSeamData());
    }

    // D) Relajación tangencial suave en la banda (preservando esquinas y filos)
    ({ dist: geoDist, topo } = computeGeodesicDist(bandRadius));
    featAdj = buildFeatureMaps();
    const Vrel = editableMesh.verts.length;
    const isBnd = new Uint8Array(Vrel);
    const vNbrs = Array.from({ length: Vrel }, () => new Set());
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      vNbrs[e.a].add(e.b); vNbrs[e.b].add(e.a);
      if (e.faces.length !== 2) { isBnd[e.a] = 1; isBnd[e.b] = 1; }
    }
    const fNormalsRel = editableMesh.faces.map((f) => computeFaceUnitNormal(f, editableMesh.verts));
    for (let vi = 0; vi < Vrel; vi++) {
      if (isBnd[vi] || geoDist[vi] >= bandRadius * 0.95) continue;
      const fList = featAdj[vi] || [];
      // Preservar filos rígidos originales de la pieza fuera de la costura booleana
      if (!seamVerts.has(vi) && fList.length > 0) continue;
      const nbrs = vNbrs[vi];
      if (!nbrs.size) continue;
      let ax = 0, ay = 0, az = 0;
      for (const w of nbrs) {
        const pw = editableMesh.verts[w];
        ax += pw.x; ay += pw.y; az += pw.z;
      }
      const inv = 1 / nbrs.size;
      ax *= inv; ay *= inv; az *= inv;
      const p = editableMesh.verts[vi];
      let dx = ax - p.x, dy = ay - p.y, dz = az - p.z;
      const incF = topo.vertFaces[vi] || [];
      if (seamVerts.has(vi) || fList.length === 0) {
        let vnx = 0, vny = 0, vnz = 0;
        for (let k = 0; k < incF.length; k++) {
          const fn = fNormalsRel[incF[k]];
          if (fn) { vnx += fn.x; vny += fn.y; vnz += fn.z; }
        }
        const vnl = Math.hypot(vnx, vny, vnz);
        if (vnl > 1e-6) {
          vnx /= vnl; vny /= vnl; vnz /= vnl;
          const proj = dx * vnx + dy * vny + dz * vnz;
          dx -= proj * vnx; dy -= proj * vny; dz -= proj * vnz;
        }
      }
      const faceAreaShape = (f) => {
        if (!f || f.length !== 3) return 1;
        const p0 = editableMesh.verts[f[0]], p1 = editableMesh.verts[f[1]], p2 = editableMesh.verts[f[2]];
        const e1x = p1.x - p0.x, e1y = p1.y - p0.y, e1z = p1.z - p0.z;
        const e2x = p2.x - p0.x, e2y = p2.y - p0.y, e2z = p2.z - p0.z;
        const area2 = Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
        const sSq = (e1x * e1x + e1y * e1y + e1z * e1z) + (e2x * e2x + e2y * e2y + e2z * e2z) +
          ((p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2 + (p2.z - p1.z) ** 2);
        return area2 / (sSq || 1e-12);
      };
      const preQRel = incF.map((fi) => faceAreaShape(editableMesh.faces[fi]));
      const ox = p.x, oy = p.y, oz = p.z;
      p.x = ox + dx * 0.35; p.y = oy + dy * 0.35; p.z = oz + dz * 0.35;
      const incE = topo.vertEdges[vi] || [];
      let flipped = false;
      const curNormRel = new Map();
      for (let k = 0; k < incF.length; k++) {
        const fi = incF[k];
        const refN = fNormalsRel[fi];
        if (!refN) continue;
        const curN = computeFaceUnitNormal(editableMesh.faces[fi], editableMesh.verts);
        if (!curN || curN.x * refN.x + curN.y * refN.y + curN.z * refN.z < 0.45) {
          flipped = true; break;
        }
        const qAfter = faceAreaShape(editableMesh.faces[fi]);
        if (qAfter < Math.min(preQRel[k] * 0.45, 0.02)) {
          flipped = true; break;
        }
        curNormRel.set(fi, curN);
      }
      if (!flipped) {
        for (let k = 0; k < incE.length; k++) {
          const e = topo.edges[incE[k]];
          if (!e || e.faces.length !== 2 || sharpFeatureEdges.has(e.key)) continue;
          const [fi0, fi1] = e.faces;
          const pre0 = fNormalsRel[fi0], pre1 = fNormalsRel[fi1];
          const preDot = pre0 && pre1 ? (pre0.x * pre1.x + pre0.y * pre1.y + pre0.z * pre1.z) : 1;
          const cn0 = curNormRel.get(fi0) || pre0;
          const cn1 = curNormRel.get(fi1) || pre1;
          const curDot = cn0 && cn1 ? (cn0.x * cn1.x + cn0.y * cn1.y + cn0.z * cn1.z) : 1;
          if (curDot < -0.1 && preDot > curDot + 0.02) {
            flipped = true; break;
          }
        }
      }
      if (flipped) { p.x = ox; p.y = oy; p.z = oz; }
    }
  }

  // 2. Suavizado HC-Smoothing (Vollmer 1999) con caída coseno geodésica y preservación de volumen y filos
  ({ topo, seamVerts } = collectSeamData());
  ({ dist: geoDist } = computeGeodesicDist(filletRadius));
  featAdj = buildFeatureMaps();

  const V = editableMesh.verts.length;
  const boundaryVert = new Uint8Array(V);
  for (let ei = 0; ei < topo.edges.length; ei++) {
    const e = topo.edges[ei];
    if (e.faces.length !== 2) {
      boundaryVert[e.a] = 1;
      boundaryVert[e.b] = 1;
    }
  }

  const smoothWeight = new Float32Array(V);
  const isFlatRing = new Uint8Array(V);
  const preSmoothFaceNormals = editableMesh.faces.map((f) => computeFaceUnitNormal(f, editableMesh.verts));
  const activeVerts = [];
  for (let vi = 0; vi < V; vi++) {
    const d = geoDist[vi];
    if (boundaryVert[vi] || d >= filletRadius) continue;
    const fDeg = featAdj[vi]?.length || 0;
    // Fijar esquinas y filos rígidos originales de la pieza fuera de la costura
    if (!seamVerts.has(vi) && fDeg > 0) continue;
    const w = 0.5 * (1 + Math.cos((Math.PI * d) / filletRadius));
    if (w > 1e-3) {
      smoothWeight[vi] = w;
      activeVerts.push(vi);
      if (!seamVerts.has(vi)) {
        const incF = topo.vertFaces[vi] || [];
        let minFD = 1;
        const fn0 = incF.length ? preSmoothFaceNormals[incF[0]] : null;
        if (fn0) {
          for (let k = 1; k < incF.length; k++) {
            const fnk = preSmoothFaceNormals[incF[k]];
            if (fnk) {
              const dt = fn0.x * fnk.x + fn0.y * fnk.y + fn0.z * fnk.z;
              if (dt < minFD) minFD = dt;
            }
          }
          if (minFD >= 0.992) isFlatRing[vi] = 1;
        }
      }
    }
  }

  if (!activeVerts.length) return { smoothed: refinedFaces > 0, refinedFaces };

  const activeFaceSet = new Set();
  const nbrSets = new Map();
  for (let i = 0; i < activeVerts.length; i++) {
    const vi = activeVerts[i];
    const incF = topo.vertFaces[vi] || [];
    for (let k = 0; k < incF.length; k++) activeFaceSet.add(incF[k]);
    const incE = topo.vertEdges[vi] || [];
    const sNbr = new Set();
    for (let k = 0; k < incE.length; k++) {
      const e = topo.edges[incE[k]];
      if (e) sNbr.add(e.a === vi ? e.b : e.a);
    }
    nbrSets.set(vi, [...sNbr]);
  }
  const activeFaces = [...activeFaceSet];

  const verts = editableMesh.verts;
  const origPos = verts.map((v) => ({ x: v.x, y: v.y, z: v.z }));

  const accumX = new Float64Array(V);
  const accumY = new Float64Array(V);
  const accumZ = new Float64Array(V);
  const accumW = new Float64Array(V);

  const smoothX = new Float64Array(V);
  const smoothY = new Float64Array(V);
  const smoothZ = new Float64Array(V);
  const bX = new Float64Array(V);
  const bY = new Float64Array(V);
  const bZ = new Float64Array(V);
  const nextX = new Float64Array(V);
  const nextY = new Float64Array(V);
  const nextZ = new Float64Array(V);

  const addEdgeCot = (u, v, w) => {
    const pu = verts[u], pv = verts[v];
    if (smoothWeight[u] > 0) {
      accumX[u] += pv.x * w; accumY[u] += pv.y * w; accumZ[u] += pv.z * w; accumW[u] += w;
    }
    if (smoothWeight[v] > 0) {
      accumX[v] += pu.x * w; accumY[v] += pu.y * w; accumZ[v] += pu.z * w; accumW[v] += w;
    }
  };

  const cotAt = (pa, pb, pc) => {
    const ax = pa.x - pc.x, ay = pa.y - pc.y, az = pa.z - pc.z;
    const bx = pb.x - pc.x, by = pb.y - pc.y, bz = pb.z - pc.z;
    const dot = ax * bx + ay * by + az * bz;
    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    const area2 = Math.hypot(cx, cy, cz);
    if (area2 < 1e-12) return 0.25;
    return Math.max(0.05, Math.min(8.0, dot / area2));
  };

  const alpha = 0.2;
  const beta = 0.6;
  const stepScale = 0.65 * (0.45 + 0.55 * Math.min(1, s / 0.5));
  const hcIters = Math.max(4, Math.round(5 + 12 * s));

  for (let it = 0; it < hcIters; it++) {
    // Guardar normales inmediatas previas al paso (nunca permitir pliegue hacia atrás)
    const preNormals = new Map();
    for (let i = 0; i < activeFaces.length; i++) {
      const fi = activeFaces[i];
      const n = computeFaceUnitNormal(editableMesh.faces[fi], verts);
      if (n) preNormals.set(fi, n);
    }

    for (let i = 0; i < activeVerts.length; i++) {
      const vi = activeVerts[i];
      accumX[vi] = 0; accumY[vi] = 0; accumZ[vi] = 0; accumW[vi] = 0;
      bX[vi] = 0; bY[vi] = 0; bZ[vi] = 0;
    }

    for (let i = 0; i < activeFaces.length; i++) {
      const f = editableMesh.faces[activeFaces[i]];
      const n = f.length;
      if (n === 3) {
        const i0 = f[0], i1 = f[1], i2 = f[2];
        const p0 = verts[i0], p1 = verts[i1], p2 = verts[i2];
        addEdgeCot(i0, i1, cotAt(p0, p1, p2));
        addEdgeCot(i1, i2, cotAt(p1, p2, p0));
        addEdgeCot(i2, i0, cotAt(p2, p0, p1));
      } else {
        for (let k = 0; k < n; k++) {
          addEdgeCot(f[k], f[(k + 1) % n], 0.5);
        }
      }
    }

    // Paso 1 HC: promedio Laplaciano cotangente & vector de corrección b[vi]
    for (let i = 0; i < activeVerts.length; i++) {
      const vi = activeVerts[i];
      const p = verts[vi];
      const op = origPos[vi];
      const wSum = accumW[vi];
      if (wSum <= 1e-10) {
        smoothX[vi] = p.x; smoothY[vi] = p.y; smoothZ[vi] = p.z;
        continue;
      }
      const sx = accumX[vi] / wSum;
      const sy = accumY[vi] / wSum;
      const sz = accumZ[vi] / wSum;
      smoothX[vi] = sx; smoothY[vi] = sy; smoothZ[vi] = sz;
      if (!isFlatRing[vi]) {
        bX[vi] = sx - (alpha * op.x + (1 - alpha) * p.x);
        bY[vi] = sy - (alpha * op.y + (1 - alpha) * p.y);
        bZ[vi] = sz - (alpha * op.z + (1 - alpha) * p.z);
      }
    }

    // Paso 2 HC: devolver volumen compensando en zonas curvas sin abultar paredes planas
    for (let i = 0; i < activeVerts.length; i++) {
      const vi = activeVerts[i];
      const p = verts[vi];
      let targetX = smoothX[vi];
      let targetY = smoothY[vi];
      let targetZ = smoothZ[vi];
      if (!isFlatRing[vi]) {
        const nbrs = nbrSets.get(vi) || [];
        let nbx = 0, nby = 0, nbz = 0;
        let nbCnt = 0;
        for (let k = 0; k < nbrs.length; k++) {
          const j = nbrs[k];
          if (isFlatRing[j]) continue;
          nbx += bX[j]; nby += bY[j]; nbz += bZ[j];
          nbCnt++;
        }
        const inv = nbCnt ? 1 / nbCnt : 0;
        targetX -= beta * bX[vi] + (1 - beta) * (nbx * inv);
        targetY -= beta * bY[vi] + (1 - beta) * (nby * inv);
        targetZ -= beta * bZ[vi] + (1 - beta) * (nbz * inv);
      }

      const blend = smoothWeight[vi] * stepScale;
      nextX[vi] = p.x + (targetX - p.x) * blend;
      nextY[vi] = p.y + (targetY - p.y) * blend;
      nextZ[vi] = p.z + (targetZ - p.z) * blend;
    }

    // Aplicar con verificación estricta de no-inversión y sin pellizcos diedrales
    for (let i = 0; i < activeVerts.length; i++) {
      const vi = activeVerts[i];
      const p = verts[vi];
      const ox = p.x, oy = p.y, oz = p.z;
      const tx = nextX[vi], ty = nextY[vi], tz = nextZ[vi];
      if (tx === ox && ty === oy && tz === oz) continue;
      const incF = topo.vertFaces[vi] || [];
      const incE = topo.vertEdges[vi] || [];

      const triShapeOf = (f) => {
        if (!f || f.length !== 3) return 1;
        const p0 = verts[f[0]], p1 = verts[f[1]], p2 = verts[f[2]];
        const e1x = p1.x - p0.x, e1y = p1.y - p0.y, e1z = p1.z - p0.z;
        const e2x = p2.x - p0.x, e2y = p2.y - p0.y, e2z = p2.z - p0.z;
        const area2 = Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
        const sSq = (e1x * e1x + e1y * e1y + e1z * e1z) + (e2x * e2x + e2y * e2y + e2z * e2z) +
          ((p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2 + (p2.z - p1.z) ** 2);
        return area2 / (sSq || 1e-12);
      };
      const preShapes = incF.map((fi) => triShapeOf(editableMesh.faces[fi]));
      let accepted = false;
      for (const frac of [1.0, 0.5]) {
        p.x = ox + (tx - ox) * frac;
        p.y = oy + (ty - oy) * frac;
        p.z = oz + (tz - oz) * frac;
        let flipped = false;
        const curFaceNorms = new Map();
        for (let k = 0; k < incF.length; k++) {
          const fi = incF[k];
          const refN = preNormals.get(fi);
          if (!refN) continue;
          const curN = computeFaceUnitNormal(editableMesh.faces[fi], verts);
          if (!curN || curN.x * refN.x + curN.y * refN.y + curN.z * refN.z < 0.35) {
            flipped = true;
            break;
          }
          const origN = preSmoothFaceNormals[fi];
          if (origN && curN.x * origN.x + curN.y * origN.y + curN.z * origN.z < -0.05) {
            flipped = true;
            break;
          }
          const qAfter = triShapeOf(editableMesh.faces[fi]);
          if (qAfter < Math.min(preShapes[k] * 0.45, 0.02)) {
            flipped = true;
            break;
          }
          curFaceNorms.set(fi, curN);
        }
        if (!flipped) {
          for (let k = 0; k < incE.length; k++) {
            const e = topo.edges[incE[k]];
            if (!e || e.faces.length !== 2 || sharpFeatureEdges.has(e.key)) continue;
            const [fi0, fi1] = e.faces;
            const pre0 = preNormals.get(fi0) || computeFaceUnitNormal(editableMesh.faces[fi0], verts);
            const pre1 = preNormals.get(fi1) || computeFaceUnitNormal(editableMesh.faces[fi1], verts);
            const preDot = pre0 && pre1 ? (pre0.x * pre1.x + pre0.y * pre1.y + pre0.z * pre1.z) : 1;
            const cn0 = curFaceNorms.get(fi0) || pre0;
            const cn1 = curFaceNorms.get(fi1) || pre1;
            const curDot = cn0 && cn1 ? (cn0.x * cn1.x + cn0.y * cn1.y + cn0.z * cn1.z) : 1;
            if (curDot < -0.05 && preDot >= curDot) {
              flipped = true;
              break;
            }
          }
        }
        if (!flipped) {
          accepted = true;
          break;
        }
      }
      if (!accepted) {
        p.x = ox; p.y = oy; p.z = oz;
      }
    }
  }

  // 3. Pulido final de aristas en la banda y halo coplanar para eliminar esquirlas tras suavizado HC
  for (let polPass = 0; polPass < 3; polPass++) {
    ({ dist: geoDist, topo } = computeGeodesicDist(bandRadius * 1.6));
    const Vpol = editableMesh.verts.length;
    const vNbrsPol = Array.from({ length: Vpol }, () => new Set());
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      vNbrsPol[e.a].add(e.b);
      vNbrsPol[e.b].add(e.a);
    }
    const triQPol = (p0, p1, p2) => {
      const e1x = p1.x - p0.x, e1y = p1.y - p0.y, e1z = p1.z - p0.z;
      const e2x = p2.x - p0.x, e2y = p2.y - p0.y, e2z = p2.z - p0.z;
      const cx = e1y * e2z - e1z * e2y;
      const cy = e1z * e2x - e1x * e2z;
      const cz = e1x * e2y - e1y * e2x;
      const area2 = Math.hypot(cx, cy, cz);
      if (area2 < 1e-12) return { q: 0, n: null };
      const sumSq =
        (e1x * e1x + e1y * e1y + e1z * e1z) +
        (e2x * e2x + e2y * e2y + e2z * e2z) +
        ((p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2 + (p2.z - p1.z) ** 2);
      return { q: area2 / (sumSq || 1e-12), n: { x: cx / area2, y: cy / area2, z: cz / area2 } };
    };
    const vertsPol = editableMesh.verts;
    const faceTouchedPol = new Uint8Array(editableMesh.faces.length);
    let flippedPol = false;
    for (let ei = 0; ei < topo.edges.length; ei++) {
      const e = topo.edges[ei];
      if (e.faces.length !== 2 || sharpFeatureEdges.has(e.key)) continue;
      const [fi0, fi1] = e.faces;
      if (faceTouchedPol[fi0] || faceTouchedPol[fi1]) continue;
      const f0 = editableMesh.faces[fi0], f1 = editableMesh.faces[fi1];
      if (!f0 || !f1 || f0.length !== 3 || f1.length !== 3) continue;
      const inBand =
        geoDist[e.a] <= bandRadius * 1.5 ||
        geoDist[e.b] <= bandRadius * 1.5 ||
        f0.some((vi) => geoDist[vi] <= bandRadius * 1.5) ||
        f1.some((vi) => geoDist[vi] <= bandRadius * 1.5) ||
        Boolean(faceOrigins[fi0]?.wasTouched || faceOrigins[fi1]?.wasTouched);
      if (!inBand) continue;
      const iu0 = f0.indexOf(e.a), iv0 = f0.indexOf(e.b);
      if (iu0 < 0 || iv0 < 0) continue;
      const uFirst = ((iu0 + 1) % 3) === iv0;
      const a = uFirst ? e.a : e.b, b = uFirst ? e.b : e.a;
      const c = f0[3 - f0.indexOf(a) - f0.indexOf(b)];
      const d = f1[3 - f1.indexOf(a) - f1.indexOf(b)];
      if (c === d || vNbrsPol[c].has(d)) continue;
      const t0 = triQPol(vertsPol[a], vertsPol[b], vertsPol[c]);
      const t1 = triQPol(vertsPol[b], vertsPol[a], vertsPol[d]);
      const minQBefore = Math.min(t0.q, t1.q);
      if (minQBefore >= 0.14) continue;
      // Fuera de la banda directa solo corregir esquirlas muy estrechas coplanares
      const nearBand = geoDist[e.a] <= bandRadius * 1.5 || geoDist[e.b] <= bandRadius * 1.5;
      if (!nearBand && minQBefore >= 0.03) continue;
      const n0 = triQPol(vertsPol[a], vertsPol[d], vertsPol[c]);
      const n1 = triQPol(vertsPol[d], vertsPol[b], vertsPol[c]);
      if (!n0.n || !n1.n) continue;
      if (n0.n.x * n1.n.x + n0.n.y * n1.n.y + n0.n.z * n1.n.z < 0.78) continue;

      const regularPol =
        nearBand &&
        t0.n && t1.n &&
        t0.n.x * t1.n.x + t0.n.y * t1.n.y + t0.n.z * t1.n.z >= 0.86 &&
        n0.n.x * t0.n.x + n0.n.y * t0.n.y + n0.n.z * t0.n.z >= 0.72 &&
        n1.n.x * t1.n.x + n1.n.y * t1.n.y + n1.n.z * t1.n.z >= 0.72;

      let sliverPol = false;
      if (!regularPol && minQBefore < 0.03 && Math.max(t0.q, t1.q) >= 0.01) {
        const refN = t0.q >= t1.q ? t0.n : t1.n;
        if (
          refN &&
          n0.n.x * refN.x + n0.n.y * refN.y + n0.n.z * refN.z >= 0.84 &&
          n1.n.x * refN.x + n1.n.y * refN.y + n1.n.z * refN.z >= 0.84 &&
          n0.n.x * n1.n.x + n0.n.y * n1.n.y + n0.n.z * n1.n.z >= 0.86 &&
          Math.min(n0.q, n1.q) >= Math.max(0.005, minQBefore * 2.5)
        ) {
          const pa = vertsPol[a], pb = vertsPol[b], pc = vertsPol[c], pd = vertsPol[d];
          const slivV = t0.q < t1.q ? pc : pd;
          const e1x = pb.x - pa.x, e1y = pb.y - pa.y, e1z = pb.z - pa.z;
          const e2x = slivV.x - pa.x, e2y = slivV.y - pa.y, e2z = slivV.z - pa.z;
          const sgn = t0.q < t1.q ? 1 : -1;
          const cx = (e1y * e2z - e1z * e2y) * sgn;
          const cy = (e1z * e2x - e1x * e2z) * sgn;
          const cz = (e1x * e2y - e1y * e2x) * sgn;
          const refOpp = t0.q < t1.q ? pd : pc;
          const r2x = refOpp.x - pa.x, r2y = refOpp.y - pa.y, r2z = refOpp.z - pa.z;
          const refArea2 = Math.hypot(e1y * r2z - e1z * r2y, e1z * r2x - e1x * r2z, e1x * r2y - e1y * r2x);
          if (cx * refN.x + cy * refN.y + cz * refN.z >= -0.05 * refArea2) {
            sliverPol = true;
          }
        }
      }
      if (!regularPol && !sliverPol) continue;
      const minQAfter = Math.min(n0.q, n1.q);
      if (minQAfter <= minQBefore * 1.35) continue;
      const uv0 = editableMesh.faceUvs[fi0] || [[0, 0], [0, 0], [0, 0]];
      const uv1 = editableMesh.faceUvs[fi1] || [[0, 0], [0, 0], [0, 0]];
      const getUv = (face, uvs, vi) => {
        const idx = face.indexOf(vi);
        return idx >= 0 && uvs[idx] ? uvs[idx].slice() : [0, 0];
      };
      const uvA = getUv(f0, uv0, a), uvB = getUv(f0, uv0, b), uvC = getUv(f0, uv0, c), uvD = getUv(f1, uv1, d);
      editableMesh.faces[fi0] = [a, d, c];
      editableMesh.faceUvs[fi0] = [uvA, uvD, uvC];
      editableMesh.faces[fi1] = [d, b, c];
      editableMesh.faceUvs[fi1] = [uvD.slice(), uvB, uvC.slice()];
      if (faceOrigins[fi0]) faceOrigins[fi0].wasTouched = true;
      if (faceOrigins[fi1]) faceOrigins[fi1].wasTouched = true;
      vNbrsPol[a].delete(b); vNbrsPol[b].delete(a);
      vNbrsPol[c].add(d); vNbrsPol[d].add(c);
      faceTouchedPol[fi0] = 1; faceTouchedPol[fi1] = 1;
      flippedPol = true;
    }
    if (!flippedPol) break;
    editableMesh.invalidateTopology();
  }

  // 4. Limpiar durezas residuales en la costura suavizada para sombreado continuo
  if (editableMesh.creases && editableMesh.creases.size > 0) {
    for (const ck of [...editableMesh.creases.keys()]) {
      const sep = ck.indexOf('_');
      if (sep < 0) continue;
      const a = Number(ck.slice(0, sep));
      const b = Number(ck.slice(sep + 1));
      if (smoothWeight[a] > 0.25 && smoothWeight[b] > 0.25) {
        editableMesh.creases.delete(ck);
      }
    }
  }

  editableMesh.invalidateTopology();
  return { smoothed: true, refinedFaces };
}
