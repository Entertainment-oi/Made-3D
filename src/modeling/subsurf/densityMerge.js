import { EditableMesh } from '../EditableMesh.js';
import { decimateMeshQEM, computeFaceShellIds } from '../MeshUnion.js';
import { MAX_SUBSURF_FACES, catmullClark, catmullClarkStep } from './catmullClark.js';
import { ensureEditableBase, setMeshSubsurf, snapshotMeshModelingState } from './subsurfState.js';

export const MIN_DENSITY_VERTS = 4;
export const MAX_DENSITY_FACES = 45000;
export const MAX_DENSITY_VERTS = 45000;

function estimateLinearSubdivCounts(editableMesh) {
  if (!editableMesh || !editableMesh.faces.length) {
    return { verts: 0, faces: 0 };
  }
  const topo = editableMesh.getTopology();
  let nextFaces = 0;
  for (let i = 0; i < editableMesh.faces.length; i++) {
    nextFaces += editableMesh.faces[i].length;
  }
  const nextVerts = editableMesh.verts.length + editableMesh.faces.length + topo.edges.length;
  return { verts: nextVerts, faces: nextFaces };
}

export function canIncreaseMeshDensity(editableMesh, maxFaces = MAX_DENSITY_FACES, maxVerts = MAX_DENSITY_VERTS) {
  if (!editableMesh || !editableMesh.faces.length || !editableMesh.verts.length) return false;
  if (editableMesh._densityOrigin && editableMesh.verts.length < editableMesh._densityOrigin.verts.length) {
    return true;
  }
  const est = estimateLinearSubdivCounts(editableMesh);
  return est.faces <= maxFaces && est.verts <= maxVerts;
}

export function canDecreaseMeshDensity(editableMesh) {
  if (!editableMesh || !editableMesh.faces.length || !editableMesh.verts.length) return false;
  return editableMesh.verts.length > 5 && editableMesh.faces.length > 4;
}

function decimateTowardGoal(sourceMesh, beforeVerts, goal, fallbackMesh = null) {
  const work = sourceMesh.clone();
  work._densityOrigin = null;
  const res = decimateMeshQEM(work, goal, {
    preserveUvs: true,
    preserveCreases: true,
    protectBoundaries: true,
  });
  if (res.changed && work.verts.length < beforeVerts) {
    return work;
  }
  if (fallbackMesh && fallbackMesh !== sourceMesh) {
    const fb = fallbackMesh.clone();
    fb._densityOrigin = null;
    const fbRes = decimateMeshQEM(fb, goal, {
      preserveUvs: true,
      preserveCreases: true,
      protectBoundaries: true,
    });
    if (fbRes.changed && fb.verts.length < beforeVerts) {
      return fb;
    }
  }
  return null;
}

function buildIncreasedTowardOrigin(origin, beforeVerts, goal) {
  const originVerts = origin.verts.length;
  if (goal >= originVerts) {
    return origin.clone();
  }
  const work = origin.clone();
  work._densityOrigin = null;
  decimateMeshQEM(work, goal, {
    preserveUvs: true,
    preserveCreases: true,
    protectBoundaries: true,
  });
  if (work.verts.length > beforeVerts) {
    return work;
  }
  const retryTargets = [
    Math.min(originVerts, goal + Math.max(2, Math.round((originVerts - goal) * 0.25))),
    Math.min(originVerts, goal + Math.max(4, Math.round((originVerts - goal) * 0.55))),
  ];
  for (const nextGoal of retryTargets) {
    if (nextGoal >= originVerts) return origin.clone();
    const retry = origin.clone();
    retry._densityOrigin = null;
    decimateMeshQEM(retry, nextGoal, {
      preserveUvs: true,
      preserveCreases: true,
      protectBoundaries: true,
    });
    if (retry.verts.length > beforeVerts) {
      return retry;
    }
  }
  return origin.clone();
}

/**
 * Aumenta o disminuye la densidad de vértices de un EditableMesh conservando la forma original, UVs y durezas.
 */
export function adjustMeshVertexDensity(editableMesh, {
  mode = 'target',
  factor = 1,
  targetVerts = null,
  reference = 'current',
  maxFaces = MAX_DENSITY_FACES,
  maxVerts = MAX_DENSITY_VERTS,
} = {}) {
  if (!editableMesh || !editableMesh.verts.length || !editableMesh.faces.length) {
    return { changed: false, error: 'No hay geometría editable activa.' };
  }

  const origin = editableMesh._densityOrigin
    ? editableMesh._densityOrigin.clone()
    : editableMesh.clone();
  origin._densityOrigin = null;
  const originVerts = origin.verts.length;
  const beforeVerts = editableMesh.verts.length;

  const applyFromEditable = (nextMesh) => {
    editableMesh.verts = nextMesh.verts;
    editableMesh.faces = nextMesh.faces;
    editableMesh.faceUvs = nextMesh.faceUvs;
    editableMesh.looseEdges = nextMesh.looseEdges;
    editableMesh.creases = nextMesh.creases;
    editableMesh.invalidateTopology();
    editableMesh._densityOrigin = origin;
  };

  if (mode === 'inc') {
    if (beforeVerts < originVerts) {
      const stepRatio = Number(factor) > 0 && Number(factor) < 1 ? Number(factor) : 0.65;
      let goal = Math.max(beforeVerts + 1, Math.round(beforeVerts / stepRatio));
      if (goal >= Math.round(originVerts * 0.9) || goal >= originVerts) {
        goal = originVerts;
      }
      const nextMesh = goal >= originVerts
        ? origin.clone()
        : buildIncreasedTowardOrigin(origin, beforeVerts, goal);
      if (!nextMesh || nextMesh.verts.length <= beforeVerts) {
        return { changed: false, error: 'No se pudo aumentar más la densidad.' };
      }
      applyFromEditable(nextMesh);
      return {
        changed: true,
        beforeVerts,
        afterVerts: editableMesh.verts.length,
        originVerts,
        faceCount: editableMesh.faces.length,
      };
    }

    if (!canIncreaseMeshDensity(editableMesh, maxFaces, maxVerts)) {
      return { changed: false, error: 'Se alcanzó el límite seguro de densidad de vértices.' };
    }
    const next = catmullClarkStep(editableMesh, 0);
    if (next.verts.length <= beforeVerts) {
      return { changed: false, error: 'No se pudo aumentar más la densidad.' };
    }
    applyFromEditable(next);
    return {
      changed: true,
      beforeVerts,
      afterVerts: editableMesh.verts.length,
      originVerts,
      faceCount: editableMesh.faces.length,
    };
  }

  if (mode === 'dec') {
    if (!canDecreaseMeshDensity(editableMesh)) {
      return { changed: false, error: 'La malla ya tiene la densidad mínima posible.' };
    }
    const ratio = Number(factor) > 0 && Number(factor) < 1 ? Number(factor) : 0.65;
    let goal = Math.max(MIN_DENSITY_VERTS, Math.min(beforeVerts - 1, Math.round(beforeVerts * ratio)));
    if (beforeVerts > originVerts && goal < originVerts && goal >= Math.round(originVerts * 0.85)) {
      goal = originVerts;
    }

    let nextMesh = null;
    if (goal === originVerts && beforeVerts > originVerts) {
      nextMesh = origin.clone();
    } else if (goal < originVerts) {
      nextMesh = decimateTowardGoal(origin, beforeVerts, goal, editableMesh);
    } else {
      nextMesh = decimateTowardGoal(editableMesh, beforeVerts, goal, null);
    }

    if (!nextMesh || nextMesh.verts.length >= beforeVerts) {
      return { changed: false, error: 'No se pudo reducir más sin deformar la malla.' };
    }
    applyFromEditable(nextMesh);
    return {
      changed: true,
      beforeVerts,
      afterVerts: editableMesh.verts.length,
      originVerts,
      faceCount: editableMesh.faces.length,
    };
  }

  const refVerts = reference === 'origin' ? originVerts : beforeVerts;
  const rawGoal = targetVerts !== null && targetVerts !== undefined
    ? Math.round(Number(targetVerts))
    : Math.round(refVerts * (Number(factor) || 1));
  if (!Number.isFinite(rawGoal)) {
    return { changed: false, error: 'Cantidad de vértices inválida.' };
  }
  const effectiveMaxVerts = Math.max(maxVerts, originVerts);
  const goal = Math.max(MIN_DENSITY_VERTS, Math.min(effectiveMaxVerts, rawGoal));

  if (goal === beforeVerts) {
    return { changed: false, error: 'La densidad solicitada ya coincide con la actual.' };
  }

  if (goal === originVerts) {
    applyFromEditable(origin.clone());
    return {
      changed: true,
      beforeVerts,
      afterVerts: editableMesh.verts.length,
      originVerts,
      faceCount: editableMesh.faces.length,
    };
  }

  if (goal < beforeVerts) {
    if (!canDecreaseMeshDensity(editableMesh)) {
      return { changed: false, error: 'La malla ya tiene la densidad mínima posible.' };
    }
    const nextMesh = goal < originVerts
      ? decimateTowardGoal(origin, beforeVerts, goal, editableMesh)
      : decimateTowardGoal(editableMesh, beforeVerts, goal, null);
    if (!nextMesh || nextMesh.verts.length >= beforeVerts) {
      return { changed: false, error: 'No se pudo reducir más sin deformar la silueta.' };
    }
    applyFromEditable(nextMesh);
    return {
      changed: true,
      beforeVerts,
      afterVerts: editableMesh.verts.length,
      originVerts,
      faceCount: editableMesh.faces.length,
    };
  }

  if (goal < originVerts) {
    const nextMesh = buildIncreasedTowardOrigin(origin, beforeVerts, goal);
    if (!nextMesh || nextMesh.verts.length <= beforeVerts) {
      return { changed: false, error: 'No se pudo aumentar más la densidad.' };
    }
    applyFromEditable(nextMesh);
    return {
      changed: true,
      beforeVerts,
      afterVerts: editableMesh.verts.length,
      originVerts,
      faceCount: editableMesh.faces.length,
    };
  }

  let current = beforeVerts >= originVerts ? editableMesh.clone() : origin.clone();
  current._densityOrigin = null;
  for (let pass = 0; pass < 3; pass++) {
    if (current.verts.length >= goal) break;
    if (!canIncreaseMeshDensity(current, maxFaces, maxVerts)) break;
    current = catmullClarkStep(current, 0);
  }

  if (current.verts.length <= beforeVerts) {
    return { changed: false, error: 'Se alcanzó el límite seguro de densidad de vértices.' };
  }

  if (current.verts.length > goal && goal > beforeVerts && current.verts.length * 0.88 > goal) {
    const work = current.clone();
    work._densityOrigin = null;
    decimateMeshQEM(work, goal, {
      preserveUvs: true,
      preserveCreases: true,
      protectBoundaries: true,
    });
    if (work.verts.length > beforeVerts) {
      current = work;
    }
  }

  applyFromEditable(current);
  return {
    changed: editableMesh.verts.length !== beforeVerts,
    beforeVerts,
    afterVerts: editableMesh.verts.length,
    originVerts,
    faceCount: editableMesh.faces.length,
  };
}

export function getMeshDensityInfo(
  mesh,
  requestedPct = null,
  { isEditable = false, baseMeshOverride = null } = {}
) {
  const mod = mesh
    ? (mesh._subsurf?.baseMesh ? mesh._subsurf : (isEditable ? ensureEditableBase(mesh) : null))
    : null;
  const base = baseMeshOverride || mod?.baseMesh || null;
  const baseVerts = base ? base.verts.length : 0;
  const originVerts = base ? (base._densityOrigin ? base._densityOrigin.verts.length : baseVerts) : 0;
  const currentPct = originVerts > 0 ? Math.max(1, Math.round((baseVerts / originVerts) * 100)) : 100;
  const maxPct = Math.max(400, currentPct);
  const rawPct = requestedPct != null && Number.isFinite(Number(requestedPct))
    ? Number(requestedPct)
    : currentPct;
  const targetPct = Math.round(Math.max(1, Math.min(maxPct, rawPct)));
  const effectiveMaxVerts = Math.max(MAX_DENSITY_VERTS, originVerts);
  const targetVerts = originVerts
    ? Math.max(MIN_DENSITY_VERTS, Math.min(effectiveMaxVerts, Math.round(originVerts * (targetPct / 100))))
    : 0;

  const canDec = Boolean(isEditable && base && canDecreaseMeshDensity(base));
  const canInc = Boolean(isEditable && base && canIncreaseMeshDensity(base));
  const canScale = Boolean(
    isEditable &&
    base &&
    targetVerts !== baseVerts &&
    ((targetVerts < baseVerts && canDecreaseMeshDensity(base)) ||
      (targetVerts > baseVerts && (targetVerts <= originVerts || canIncreaseMeshDensity(base._densityOrigin || base))))
  );

  return {
    base,
    baseVerts,
    originVerts,
    currentPct,
    maxPct,
    targetPct,
    targetVerts,
    canDec,
    canInc,
    canScale,
  };
}

export function mergeObjectMeshes(
  candidates = [],
  {
    primary = null,
    threshold = 0.015,
    removeInteriorFaces = true,
    stitchTJunctions = true,
    solidity = 0.8,
    seamSmooth = 0.5,
    remeshOrganic = true,
  } = {}
) {
  const valid = [];
  const seen = new Set();
  for (const o of candidates || []) {
    if (!o || seen.has(o)) continue;
    if (o.isMesh && o.geometry && !o.isFloor && !o.isSkinnedMesh) {
      seen.add(o);
      valid.push(o);
    }
  }
  if (valid.length < 2) return { ok: false, reason: 'insufficient-meshes' };

  const target = primary && valid.includes(primary) ? primary : valid[valid.length - 1];
  const others = valid.filter((c) => c !== target);
  target.updateWorldMatrix(true, false);
  const beforeState = snapshotMeshModelingState(target);

  let anyBakedSubsurf = false;
  let anySmoothShading = false;
  const items = valid.map((m) => {
    m.updateWorldMatrix(true, false);
    if (m._subsurfDirtyFromGeometry || (m.geometry && m.geometry._modifiedBySculpt && !m.geometry._isGeneratedSubsurf)) {
      ensureEditableBase(m);
    }
    let editableMesh = m._subsurf?.baseMesh || null;
    if (m._subsurf && m._subsurf.level > 0 && editableMesh) {
      editableMesh = catmullClark(editableMesh, m._subsurf.level, MAX_SUBSURF_FACES, m._subsurf.smoothness ?? 1);
      anyBakedSubsurf = true;
      if (m._subsurf.smoothShading !== false) anySmoothShading = true;
    } else if (m._subsurf?.smoothShading) {
      anySmoothShading = true;
    }
    return {
      editableMesh,
      geometry: m.geometry,
      matrixWorld: m.matrixWorld,
    };
  });

  const mergeRes = EditableMesh.mergeMeshes(items, {
    targetMatrixWorld: target.matrixWorld,
    threshold,
    removeInteriorFaces,
    stitchTJunctions,
    solidity,
    seamSmooth,
    remeshOrganic,
  });
  const merged = mergeRes && mergeRes.mesh ? mergeRes.mesh : null;
  if (!merged || !merged.verts.length) {
    return { ok: false, reason: 'merge-failed' };
  }

  const prevMod = target._subsurf;
  const prevLevel = anyBakedSubsurf ? 0 : (prevMod?.level ?? 0);
  const prevSmoothness = prevMod?.smoothness ?? 1.0;
  const prevShading = anyBakedSubsurf
    ? (anySmoothShading || prevMod?.smoothShading !== false)
    : (prevMod?.smoothShading ?? Boolean(target.geometry?.attributes?.normal));
  const prevShowCage = prevMod ? prevMod.showCage !== false : true;
  const prevAlwaysCage = Boolean(prevMod && prevMod.alwaysShowCage);

  target._subsurf = null;
  setMeshSubsurf(target, {
    baseMesh: merged,
    level: prevLevel,
    smoothness: prevSmoothness,
    smoothShading: prevShading,
    showCage: prevShowCage,
    alwaysShowCage: prevAlwaysCage,
  });
  if (!prevLevel) {
    const geo = merged.toGeometry({ flatShading: !prevShading });
    if (typeof target.setGeometry === 'function') target.setGeometry(geo);
    else target.geometry = geo;
  }

  const afterState = snapshotMeshModelingState(target);
  return {
    ok: true,
    primary: target,
    others,
    mergedCount: valid.length,
    beforeState,
    afterState,
  };
}

export function weldObjectMesh(
  target,
  {
    threshold = 0.015,
    removeInteriorFaces = true,
    stitchTJunctions = true,
    solidity = 0.8,
    seamSmooth = 0.5,
    remeshOrganic = true,
  } = {}
) {
  if (!target || !target.isMesh || !target.geometry || target.isFloor || target.isSkinnedMesh) {
    return { ok: false, reason: 'invalid-mesh' };
  }

  const beforeState = snapshotMeshModelingState(target);
  if (target._subsurfDirtyFromGeometry || (target.geometry && target.geometry._modifiedBySculpt && !target.geometry._isGeneratedSubsurf)) {
    ensureEditableBase(target);
  }
  const prevMod = target._subsurf;
  let bakedSingleSubsurf = false;
  let em = target._subsurf?.baseMesh ? target._subsurf.baseMesh.clone() : EditableMesh.fromGeometry(target.geometry);
  if (!em) return { ok: false, reason: 'invalid-geometry' };

  if (prevMod && prevMod.level > 0 && target._subsurf?.baseMesh && computeFaceShellIds(em).shellCount >= 2) {
    em = catmullClark(em, prevMod.level, MAX_SUBSURF_FACES, prevMod.smoothness ?? 1);
    bakedSingleSubsurf = true;
  }
  const weldRes = em.weldShells({
    threshold,
    removeInteriorFaces,
    stitchTJunctions,
    solidity,
    seamSmooth,
    remeshOrganic,
  });
  if (!weldRes.changed) {
    return { ok: false, reason: 'no-weld-target' };
  }

  const nextLevel = bakedSingleSubsurf ? 0 : (prevMod?.level ?? 0);
  target._subsurf = null;
  setMeshSubsurf(target, {
    baseMesh: em,
    level: nextLevel,
    smoothness: prevMod?.smoothness ?? 1.0,
    smoothShading: prevMod?.smoothShading ?? true,
    showCage: prevMod ? prevMod.showCage !== false : true,
    alwaysShowCage: Boolean(prevMod && prevMod.alwaysShowCage),
  });
  if (!(nextLevel > 0)) {
    const geo = em.toGeometry({ flatShading: prevMod ? !prevMod.smoothShading : false });
    if (typeof target.setGeometry === 'function') target.setGeometry(geo);
    else target.geometry = geo;
  }

  const afterState = snapshotMeshModelingState(target);
  return {
    ok: true,
    mesh: target,
    mergedVertices: weldRes.mergedVertices ?? 0,
    removedInteriorFaces: weldRes.removedInteriorFaces ?? 0,
    beforeState,
    afterState,
  };
}
