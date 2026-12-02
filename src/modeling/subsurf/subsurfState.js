import { EditableMesh } from '../EditableMesh.js';
import {
  MAX_SUBSURF_FACES,
  catmullClark,
  estimateCatmullClarkFaces,
  getMaxAllowedSubsurfLevel,
} from './catmullClark.js';

export function canIncrementSubsurf(mesh) {
  if (!isSubsurfSupported(mesh)) return false;
  const mod = mesh._subsurf;
  if (!mod || !mod.baseMesh) {
    const geo = mesh.geometry;
    const triCount = geo?.index
      ? Math.floor(geo.index.count / 3)
      : Math.floor((geo?.attributes?.position?.count || 0) / 3);
    if (triCount <= 0) return false;
    if (triCount * 2 > MAX_SUBSURF_FACES) return false;
    if (triCount * 3 <= MAX_SUBSURF_FACES) return true;
    if (geo?._modifiedBySculpt && triCount > 24000) return false;
    const est = EditableMesh.fromGeometry(geo, { reconstructQuads: triCount <= 24000 });
    return estimateCatmullClarkFaces(est, 1) <= MAX_SUBSURF_FACES;
  }
  const nextLevel = (mod.level | 0) + 1;
  return estimateCatmullClarkFaces(mod.baseMesh, nextLevel) <= MAX_SUBSURF_FACES;
}

export function getMeshSubsurf(mesh) {
  return mesh && mesh._subsurf ? mesh._subsurf : null;
}

export function isSubsurfSupported(mesh) {
  return Boolean(
    mesh &&
    mesh.isMesh &&
    !mesh.isInstancedMesh &&
    !mesh.isSkinnedMesh &&
    !(mesh.isHelper?.() || mesh.isGridHelper || mesh.isCameraHelper || mesh.isSkeletonHelper) &&
    (typeof mesh.isPickable === 'function' ? mesh.isPickable() : true) &&
    mesh.geometry?.attributes?.position
  );
}

export function isUntouchedDefaultSubsurf(mesh) {
  const mod = mesh?._subsurf;
  if (!mod || !mod._untouched) return false;
  return (
    (mod.level | 0) === 0 &&
    Math.abs((mod.smoothness ?? 1) - 1) <= 1e-6 &&
    mod.smoothShading === true &&
    mod.showCage === true &&
    !mod.alwaysShowCage &&
    !mesh.geometry?._isGeneratedSubsurf
  );
}

export function markSubsurfTouched(mesh) {
  if (mesh?._subsurf && mesh._subsurf._untouched) {
    mesh._subsurf._untouched = false;
  }
}

export function syncEditableBaseFromGeometry(mesh) {
  if (!isSubsurfSupported(mesh)) return null;
  const geo = mesh.geometry;
  const triCount = geo?.index
    ? Math.floor(geo.index.count / 3)
    : Math.floor((geo?.attributes?.position?.count || 0) / 3);
  const skipQuadMerge = Boolean(geo?._modifiedBySculpt && triCount > 24000);
  const nextBase = EditableMesh.fromGeometry(geo, { reconstructQuads: !skipQuadMerge });
  if (!mesh._subsurf) {
    mesh._subsurf = {
      level: 0,
      smoothness: 1,
      smoothShading: true,
      showCage: true,
      alwaysShowCage: false,
      baseMesh: nextBase,
      _untouched: false,
    };
  } else {
    mesh._subsurf.baseMesh = nextBase;
    mesh._subsurf.level = 0;
    mesh._subsurf._untouched = false;
    if (mesh._subsurf.alwaysShowCage === undefined) mesh._subsurf.alwaysShowCage = false;
    if (mesh._subsurf.smoothness === undefined) mesh._subsurf.smoothness = 1;
  }
  mesh._subsurfDirtyFromGeometry = false;
  if (mesh.geometry) {
    mesh.geometry._modifiedBySculpt = false;
    mesh.geometry._isGeneratedSubsurf = false;
  }
  return mesh._subsurf;
}

export function ensureEditableBase(mesh) {
  if (!isSubsurfSupported(mesh)) return null;
  if (!mesh._subsurf) {
    const baseMesh = EditableMesh.fromGeometry(mesh.geometry);
    mesh._subsurf = {
      level: 0,
      smoothness: 1,
      smoothShading: true,
      showCage: true,
      alwaysShowCage: false,
      baseMesh,
      _untouched: true,
    };
    mesh._subsurfDirtyFromGeometry = false;
    if (mesh.geometry) mesh.geometry._modifiedBySculpt = false;
  } else if (
    mesh._subsurfDirtyFromGeometry ||
    (mesh.geometry && mesh.geometry._modifiedBySculpt && !mesh.geometry._isGeneratedSubsurf)
  ) {
    return syncEditableBaseFromGeometry(mesh);
  } else {
    if (!mesh._subsurf.baseMesh) {
      mesh._subsurf.baseMesh = EditableMesh.fromGeometry(mesh.geometry);
    }
    if (mesh._subsurf.alwaysShowCage === undefined) {
      mesh._subsurf.alwaysShowCage = false;
    }
    if (mesh._subsurf.smoothness === undefined) {
      mesh._subsurf.smoothness = 1;
    }
  }
  return mesh._subsurf;
}

function assignMeshGeometry(mesh, nextGeo) {
  const prevGeo = mesh.geometry;
  nextGeo._isGeneratedSubsurf = true;
  if (typeof mesh.setGeometry === 'function') mesh.setGeometry(nextGeo);
  else mesh.geometry = nextGeo;
  if (prevGeo && prevGeo !== nextGeo && prevGeo._isGeneratedSubsurf && typeof prevGeo.dispose === 'function') {
    prevGeo.dispose();
  }
}

/**
 * Reconstruye la geometría suavizada visible a partir de la jaula base `baseMesh`.
 */
export function syncMeshSubsurf(mesh) {
  const mod = mesh?._subsurf;
  if (!mod || !mod.baseMesh) return null;
  mod._untouched = false;
  const smoothness = mod.smoothness !== undefined ? Math.max(0, Math.min(1, Number(mod.smoothness))) : 1;
  const subdiv = mod.level > 0 ? catmullClark(mod.baseMesh, mod.level, MAX_SUBSURF_FACES, smoothness) : mod.baseMesh;
  const flatShading = !mod.smoothShading;
  const nextGeo = subdiv.toGeometry({ flatShading });
  assignMeshGeometry(mesh, nextGeo);
  return nextGeo;
}

/**
 * Configura el modificador de Subdivisión Suave (alisado no destructivo) en un Mesh.
 */
export function setMeshSubsurf(mesh, options = {}) {
  if (!isSubsurfSupported(mesh)) return null;
  const mod = ensureEditableBase(mesh);
  if (!mod) return null;
  mod._untouched = false;

  if (options.baseMesh) {
    mod.baseMesh = options.baseMesh;
    mesh._subsurfDirtyFromGeometry = false;
    if (mesh.geometry) mesh.geometry._modifiedBySculpt = false;
  }
  if (options.level !== undefined) {
    const maxLv = Math.max(mod.level | 0, getMaxAllowedSubsurfLevel(mod.baseMesh));
    mod.level = Math.max(0, Math.min(maxLv, options.level | 0));
  }
  if (options.smoothness !== undefined) {
    const raw = Number(options.smoothness);
    if (Number.isFinite(raw)) {
      mod.smoothness = Math.max(0, Math.min(1, raw));
    }
  }
  if (options.smoothShading !== undefined) {
    mod.smoothShading = Boolean(options.smoothShading);
  }
  if (options.showCage !== undefined) {
    mod.showCage = Boolean(options.showCage);
  }
  if (options.alwaysShowCage !== undefined) {
    mod.alwaysShowCage = Boolean(options.alwaysShowCage);
  }

  syncMeshSubsurf(mesh);
  return mod;
}

/**
 * Hornea ("Aplica") la subdivisión actual dentro de la malla base editable y reinicia el nivel a 0.
 */
export function applyMeshSubsurf(mesh) {
  const mod = ensureEditableBase(mesh);
  if (!mod || !mod.baseMesh || mod.level <= 0) return false;
  mod._untouched = false;
  const smoothness = mod.smoothness !== undefined ? Math.max(0, Math.min(1, Number(mod.smoothness))) : 1;
  mod.baseMesh = catmullClark(mod.baseMesh, mod.level, MAX_SUBSURF_FACES, smoothness);
  mod.level = 0;
  syncMeshSubsurf(mesh);
  return true;
}

export function snapshotMeshModelingState(mesh) {
  if (!isSubsurfSupported(mesh)) return null;
  const mod = ensureEditableBase(mesh);
  return {
    baseMesh: mod.baseMesh.clone(),
    level: mod.level,
    smoothness: mod.smoothness !== undefined ? mod.smoothness : 1,
    smoothShading: mod.smoothShading,
    showCage: mod.showCage,
    alwaysShowCage: Boolean(mod.alwaysShowCage),
    _untouched: Boolean(mod._untouched),
  };
}

export function restoreMeshModelingState(mesh, state) {
  if (!mesh || !state || !state.baseMesh) return false;
  const untouched = Boolean(state._untouched);
  mesh._subsurf = {
    baseMesh: state.baseMesh.clone(),
    level: state.level | 0,
    smoothness: state.smoothness !== undefined ? Math.max(0, Math.min(1, Number(state.smoothness))) : 1,
    smoothShading: Boolean(state.smoothShading),
    showCage: Boolean(state.showCage),
    alwaysShowCage: Boolean(state.alwaysShowCage),
    _untouched: untouched,
  };
  mesh._subsurfDirtyFromGeometry = false;
  if (!untouched || mesh.geometry?._isGeneratedSubsurf) {
    syncMeshSubsurf(mesh);
  }
  return true;
}

export function cloneSubsurfState(srcMesh, dstMesh) {
  if (!srcMesh || !dstMesh || !srcMesh._subsurf) return;
  if (
    srcMesh._subsurfDirtyFromGeometry ||
    (srcMesh.geometry && srcMesh.geometry._modifiedBySculpt && !srcMesh.geometry._isGeneratedSubsurf)
  ) {
    syncEditableBaseFromGeometry(srcMesh);
  }
  dstMesh._subsurf = {
    level: srcMesh._subsurf.level | 0,
    smoothness: srcMesh._subsurf.smoothness !== undefined ? Math.max(0, Math.min(1, Number(srcMesh._subsurf.smoothness))) : 1,
    smoothShading: Boolean(srcMesh._subsurf.smoothShading),
    showCage: Boolean(srcMesh._subsurf.showCage),
    alwaysShowCage: Boolean(srcMesh._subsurf.alwaysShowCage),
    baseMesh: srcMesh._subsurf.baseMesh ? srcMesh._subsurf.baseMesh.clone() : null,
    _untouched: Boolean(srcMesh._subsurf._untouched),
  };
  dstMesh._subsurfDirtyFromGeometry = false;
  if (dstMesh._subsurf.baseMesh && dstMesh._subsurf.level > 0) {
    syncMeshSubsurf(dstMesh);
  }
}

export function hasModelingStateChanged(beforeState, afterState, eps = 1e-4) {
  if (!beforeState || !afterState) return false;
  return (
    beforeState.level !== afterState.level ||
    Math.abs((beforeState.smoothness ?? 1) - (afterState.smoothness ?? 1)) > eps ||
    beforeState.smoothShading !== afterState.smoothShading ||
    beforeState.showCage !== afterState.showCage ||
    Boolean(beforeState.alwaysShowCage) !== Boolean(afterState.alwaysShowCage)
  );
}
