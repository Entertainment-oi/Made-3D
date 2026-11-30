import { EditableMesh, edgeKey } from '../EditableMesh.js';

export const MAX_SUBSURF_FACES = 80000;

/**
 * Ejecuta un paso de subdivisión Catmull-Clark sobre un EditableMesh,
 * produciendo una malla compuesta únicamente de caras cuadrangulares suaves.
 */
export function catmullClarkStep(mesh, smoothness = 1) {
  if (!mesh || !mesh.faces.length) return mesh ? mesh.clone() : new EditableMesh();
  const s = Number.isFinite(Number(smoothness)) ? Math.max(0, Math.min(1, Number(smoothness))) : 1;

  const V = mesh.verts.length;
  const F = mesh.faces.length;
  const topo = mesh.getTopology();
  const { edges, vertFaces, vertEdges } = topo;
  const E = edges.length;

  const facePoints = new Array(F);
  const faceUvs = new Array(F);
  for (let fi = 0; fi < F; fi++) {
    const f = mesh.faces[fi];
    const uvList = mesh.faceUvs[fi] || [];
    const k = f.length || 1;
    let sx = 0, sy = 0, sz = 0, su = 0, sv = 0;
    for (let i = 0; i < f.length; i++) {
      const p = mesh.verts[f[i]];
      sx += p.x; sy += p.y; sz += p.z;
      const uv = uvList[i];
      if (uv) { su += uv[0]; sv += uv[1]; }
    }
    const inv = 1 / k;
    facePoints[fi] = { x: sx * inv, y: sy * inv, z: sz * inv };
    faceUvs[fi] = [su * inv, sv * inv];
  }

  const edgePoints = new Array(E);
  const edgeMidPoints = new Array(E);
  const edgeMidUvs = new Array(E);
  const edgeCreases = new Float32Array(E);
  const isBoundaryEdge = new Uint8Array(E);

  for (let ei = 0; ei < E; ei++) {
    const e = edges[ei];
    const cr = mesh.getEdgeCrease ? mesh.getEdgeCrease(e.a, e.b) : 0;
    edgeCreases[ei] = cr;
    const sharpWeight = Math.max(0, Math.min(1, cr));
    const effectiveSmooth = s * (1 - sharpWeight);

    const va = mesh.verts[e.a];
    const vb = mesh.verts[e.b];
    const mx = (va.x + vb.x) * 0.5;
    const my = (va.y + vb.y) * 0.5;
    const mz = (va.z + vb.z) * 0.5;
    edgeMidPoints[ei] = { x: mx, y: my, z: mz };

    let ua = 0, vaUv = 0, ub = 0, vbUv = 0;
    if (e.faces.length > 0) {
      const f0 = mesh.faces[e.faces[0]];
      const uv0 = mesh.faceUvs[e.faces[0]] || [];
      for (let i = 0; i < f0.length; i++) {
        if (f0[i] === e.a && uv0[i]) { ua = uv0[i][0]; vaUv = uv0[i][1]; }
        if (f0[i] === e.b && uv0[i]) { ub = uv0[i][0]; vbUv = uv0[i][1]; }
      }
    }
    edgeMidUvs[ei] = [(ua + ub) * 0.5, (vaUv + vbUv) * 0.5];

    if (e.faces.length === 2) {
      const fp0 = facePoints[e.faces[0]];
      const fp1 = facePoints[e.faces[1]];
      const cx = (va.x + vb.x + fp0.x + fp1.x) * 0.25;
      const cy = (va.y + vb.y + fp0.y + fp1.y) * 0.25;
      const cz = (va.z + vb.z + fp0.z + fp1.z) * 0.25;
      edgePoints[ei] = {
        x: mx + (cx - mx) * effectiveSmooth,
        y: my + (cy - my) * effectiveSmooth,
        z: mz + (cz - mz) * effectiveSmooth,
      };
    } else if (e.faces.length > 2) {
      let sx = va.x + vb.x, sy = va.y + vb.y, sz = va.z + vb.z;
      for (let i = 0; i < e.faces.length; i++) {
        const fp = facePoints[e.faces[i]];
        sx += fp.x; sy += fp.y; sz += fp.z;
      }
      const inv = 1 / (2 + e.faces.length);
      const cx = sx * inv, cy = sy * inv, cz = sz * inv;
      edgePoints[ei] = {
        x: mx + (cx - mx) * effectiveSmooth,
        y: my + (cy - my) * effectiveSmooth,
        z: mz + (cz - mz) * effectiveSmooth,
      };
    } else {
      isBoundaryEdge[ei] = 1;
      edgePoints[ei] = { x: mx, y: my, z: mz };
    }
  }

  const newVerts = new Array(V + F + E);
  for (let vi = 0; vi < V; vi++) {
    const p = mesh.verts[vi];
    const incFaces = vertFaces[vi] || [];
    const incEdges = vertEdges[vi] || [];

    const boundaryEdges = [];
    const sharpEdges = [];
    for (let i = 0; i < incEdges.length; i++) {
      const ei = incEdges[i];
      if (isBoundaryEdge[ei]) boundaryEdges.push(ei);
      if (edgeCreases[ei] > 0.001) sharpEdges.push({ ei, w: edgeCreases[ei] });
    }

    let smoothPos;
    if (boundaryEdges.length >= 2) {
      let bx = 0, by = 0, bz = 0;
      for (let i = 0; i < boundaryEdges.length; i++) {
        const m = edgeMidPoints[boundaryEdges[i]];
        bx += m.x; by += m.y; bz += m.z;
      }
      const invB = 1 / boundaryEdges.length;
      const cx = p.x * 0.75 + bx * invB * 0.25;
      const cy = p.y * 0.75 + by * invB * 0.25;
      const cz = p.z * 0.75 + bz * invB * 0.25;
      smoothPos = {
        x: p.x + (cx - p.x) * s,
        y: p.y + (cy - p.y) * s,
        z: p.z + (cz - p.z) * s,
      };
    } else {
      const n = incFaces.length;
      const m = incEdges.length;
      if (n >= 3 && n === m) {
        let qx = 0, qy = 0, qz = 0;
        for (let i = 0; i < n; i++) {
          const fp = facePoints[incFaces[i]];
          qx += fp.x; qy += fp.y; qz += fp.z;
        }
        let rx = 0, ry = 0, rz = 0;
        for (let i = 0; i < m; i++) {
          const em = edgeMidPoints[incEdges[i]];
          rx += em.x; ry += em.y; rz += em.z;
        }
        const invN = 1 / n;
        qx *= invN; qy *= invN; qz *= invN;
        rx *= invN; ry *= invN; rz *= invN;
        const cx = (qx + 2 * rx + (n - 3) * p.x) * invN;
        const cy = (qy + 2 * ry + (n - 3) * p.y) * invN;
        const cz = (qz + 2 * rz + (n - 3) * p.z) * invN;
        smoothPos = {
          x: p.x + (cx - p.x) * s,
          y: p.y + (cy - p.y) * s,
          z: p.z + (cz - p.z) * s,
        };
      } else {
        smoothPos = { x: p.x, y: p.y, z: p.z };
      }
    }

    if (sharpEdges.length === 2 && boundaryEdges.length === 0) {
      const cMin = Math.min(sharpEdges[0].w, sharpEdges[1].w);
      const m0 = edgeMidPoints[sharpEdges[0].ei];
      const m1 = edgeMidPoints[sharpEdges[1].ei];
      const creaseX = 0.5 * p.x + 0.25 * (m0.x + m1.x);
      const creaseY = 0.5 * p.y + 0.25 * (m0.y + m1.y);
      const creaseZ = 0.5 * p.z + 0.25 * (m0.z + m1.z);
      const csX = p.x + (creaseX - p.x) * s;
      const csY = p.y + (creaseY - p.y) * s;
      const csZ = p.z + (creaseZ - p.z) * s;
      newVerts[vi] = {
        x: smoothPos.x + (csX - smoothPos.x) * cMin,
        y: smoothPos.y + (csY - smoothPos.y) * cMin,
        z: smoothPos.z + (csZ - smoothPos.z) * cMin,
      };
    } else if (sharpEdges.length >= 3) {
      let wSum = 0;
      for (let i = 0; i < sharpEdges.length; i++) wSum += sharpEdges[i].w;
      const avgW = Math.min(1, wSum / sharpEdges.length);
      newVerts[vi] = {
        x: smoothPos.x + (p.x - smoothPos.x) * avgW,
        y: smoothPos.y + (p.y - smoothPos.y) * avgW,
        z: smoothPos.z + (p.z - smoothPos.z) * avgW,
      };
    } else {
      newVerts[vi] = smoothPos;
    }
  }

  for (let fi = 0; fi < F; fi++) newVerts[V + fi] = facePoints[fi];
  for (let ei = 0; ei < E; ei++) newVerts[V + F + ei] = edgePoints[ei];

  const outFaces = [];
  const outFaceUvs = [];
  const outCreases = new Map();
  const { edgeMap } = topo;

  for (let ei = 0; ei < E; ei++) {
    const cr = edgeCreases[ei];
    if (cr <= 0.001) continue;
    const childCrease = cr >= 0.99 ? 1 : Math.max(0, cr - 0.35);
    if (childCrease > 0.001) {
      const e = edges[ei];
      const eVert = V + F + ei;
      outCreases.set(edgeKey(e.a, eVert), childCrease);
      outCreases.set(edgeKey(e.b, eVert), childCrease);
    }
  }

  for (let fi = 0; fi < F; fi++) {
    const f = mesh.faces[fi];
    const uvList = mesh.faceUvs[fi] || [];
    const k = f.length;
    const fVert = V + fi;
    const fUv = faceUvs[fi];

    for (let i = 0; i < k; i++) {
      const vCurr = f[i];
      const vNext = f[(i + 1) % k];
      const vPrev = f[(i - 1 + k) % k];
      const eNext = edgeMap.get(edgeKey(vCurr, vNext));
      const ePrev = edgeMap.get(edgeKey(vPrev, vCurr));
      if (eNext === undefined || ePrev === undefined) continue;

      const cUv = uvList[i] ? uvList[i].slice() : [0, 0];
      outFaces.push([vCurr, V + F + eNext, fVert, V + F + ePrev]);
      outFaceUvs.push([
        cUv,
        edgeMidUvs[eNext].slice(),
        fUv.slice(),
        edgeMidUvs[ePrev].slice(),
      ]);
    }
  }

  return new EditableMesh(
    newVerts,
    outFaces,
    outFaceUvs,
    mesh.looseEdges.map((e) => [e[0], e[1]]),
    outCreases
  );
}

export function estimateCatmullClarkFaces(editableMesh, levels = 1) {
  if (!editableMesh || !editableMesh.faces.length) return 0;
  const lv = Math.max(0, levels | 0);
  if (lv === 0) return editableMesh.faces.length;
  let firstStep = 0;
  for (let i = 0; i < editableMesh.faces.length; i++) {
    firstStep += editableMesh.faces[i].length;
  }
  return firstStep * Math.pow(4, lv - 1);
}

/**
 * Aplica N niveles de subdivisión Catmull-Clark controlando el presupuesto máximo de caras.
 */
export function catmullClark(editableMesh, levels = 1, maxFaces = MAX_SUBSURF_FACES, smoothness = 1) {
  if (!editableMesh) return new EditableMesh();
  const steps = Math.max(0, levels | 0);
  if (steps === 0) return editableMesh.clone();

  let current = editableMesh;
  for (let lv = 0; lv < steps; lv++) {
    let projectedQuads = 0;
    for (let fi = 0; fi < current.faces.length; fi++) {
      projectedQuads += current.faces[fi].length;
    }
    if (projectedQuads > maxFaces) break;
    current = catmullClarkStep(current, smoothness);
  }
  return current;
}

export function getMaxAllowedSubsurfLevel(editableMesh, maxFaces = MAX_SUBSURF_FACES) {
  if (!editableMesh || !editableMesh.faces.length) return 0;
  let lv = 0;
  let projected = 0;
  for (let i = 0; i < editableMesh.faces.length; i++) {
    projected += editableMesh.faces[i].length;
  }
  while (projected <= maxFaces && lv < 10) {
    lv++;
    projected *= 4;
  }
  return lv;
}
