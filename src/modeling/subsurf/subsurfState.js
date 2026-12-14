import { BufferAttribute } from '../../geometry/BufferAttribute.js';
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

function preserveMorphAttributes(prevGeo, nextGeo) {
  if (!prevGeo || !nextGeo || prevGeo === nextGeo) return;
  const prevMorphPos = prevGeo.morphAttributes?.position;
  if (!Array.isArray(prevMorphPos) || !prevMorphPos.length) return;
  if (Array.isArray(nextGeo.morphAttributes?.position) && nextGeo.morphAttributes.position.length > 0) return;

  const prevPos = prevGeo.attributes?.position?.array;
  const nextPos = nextGeo.attributes?.position?.array;
  if (!prevPos || !nextPos || !nextPos.length) return;

  const prevMorphNor = Array.isArray(prevGeo.morphAttributes?.normal) ? prevGeo.morphAttributes.normal : [];
  nextGeo.morphTargetsRelative = prevGeo.morphTargetsRelative !== false;

  // Camino rápido: misma longitud y correspondencia directa por índice (subsurf→subsurf o undo/redo de movimiento)
  const sameLength = prevPos.length === nextPos.length;
  let directCopy = false;
  if (sameLength && prevGeo._isGeneratedSubsurf && nextGeo._isGeneratedSubsurf) {
    directCopy = true;
  } else if (sameLength) {
    const prevCount = Math.floor(prevPos.length / 3);
    const step = Math.max(1, Math.floor(prevCount / 48));
    let exactHits = 0;
    let totalChecks = 0;
    for (let i = 0; i < prevCount; i += step) {
      const i3 = i * 3;
      const dx = prevPos[i3] - nextPos[i3];
      const dy = prevPos[i3 + 1] - nextPos[i3 + 1];
      const dz = prevPos[i3 + 2] - nextPos[i3 + 2];
      if (dx * dx + dy * dy + dz * dz < 1e-6) exactHits++;
      totalChecks++;
    }
    directCopy = totalChecks > 0 && exactHits / totalChecks >= 0.75;
  }

  if (directCopy) {
    nextGeo.morphAttributes = {
      position: prevMorphPos.map((a) => new BufferAttribute(a.array.slice(), a.itemSize || 3)),
      normal: prevMorphNor.map((a) => new BufferAttribute(a.array.slice(), a.itemSize || 3)),
    };
    return;
  }

  // Remapeo espacial O(N) cuando cambia el orden o la cantidad de vértices
  const prevCount = Math.floor(prevPos.length / 3);
  const nextCount = Math.floor(nextPos.length / 3);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < prevCount; i++) {
    const o = i * 3;
    const x = prevPos[o], y = prevPos[o + 1], z = prevPos[o + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const span = Math.max(1e-3, maxX - minX, maxY - minY, maxZ - minZ);
  const cellSize = Math.max(1e-4, span * 0.08);
  const invCell = 1 / cellSize;
  const maxDistSq = Math.pow(span * 0.08, 2);

  const grid = new Map();
  for (let i = 0; i < prevCount; i++) {
    const o = i * 3;
    const key = `${Math.floor(prevPos[o] * invCell)},${Math.floor(prevPos[o + 1] * invCell)},${Math.floor(prevPos[o + 2] * invCell)}`;
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(i);
  }

  const mapped = new Int32Array(nextCount);
  mapped.fill(-1);
  for (let j = 0; j < nextCount; j++) {
    const j3 = j * 3;
    const x = nextPos[j3], y = nextPos[j3 + 1], z = nextPos[j3 + 2];
    const cx = Math.floor(x * invCell);
    const cy = Math.floor(y * invCell);
    const cz = Math.floor(z * invCell);
    let best = -1;
    let bestD2 = maxDistSq;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const idx = bucket[b];
            const o = idx * 3;
            const ex = prevPos[o] - x;
            const ey = prevPos[o + 1] - y;
            const ez = prevPos[o + 2] - z;
            const d2 = ex * ex + ey * ey + ez * ez;
            if (d2 < bestD2) {
              bestD2 = d2;
              best = idx;
            }
          }
        }
      }
    }
    if (best < 0 && sameLength) {
      best = j;
    }
    mapped[j] = best;
  }

  const nextMorphPos = prevMorphPos.map((attr) => {
    const src = attr.array;
    const dst = new Float32Array(nextCount * 3);
    for (let j = 0; j < nextCount; j++) {
      const m = mapped[j];
      if (m < 0 || m * 3 + 2 >= src.length) continue;
      const d3 = j * 3;
      const s3 = m * 3;
      dst[d3] = src[s3];
      dst[d3 + 1] = src[s3 + 1];
      dst[d3 + 2] = src[s3 + 2];
    }
    return new BufferAttribute(dst, attr.itemSize || 3);
  });

  const nextMorphNor = prevMorphNor.map((attr) => {
    const src = attr.array;
    const dst = new Float32Array(nextCount * 3);
    for (let j = 0; j < nextCount; j++) {
      const m = mapped[j];
      if (m < 0 || m * 3 + 2 >= src.length) continue;
      const d3 = j * 3;
      const s3 = m * 3;
      dst[d3] = src[s3];
      dst[d3 + 1] = src[s3 + 1];
      dst[d3 + 2] = src[s3 + 2];
    }
    return new BufferAttribute(dst, attr.itemSize || 3);
  });

  nextGeo.morphAttributes = {
    position: nextMorphPos,
    normal: nextMorphNor,
  };
}

function assignMeshGeometry(mesh, nextGeo) {
  const prevGeo = mesh.geometry;
  preserveMorphAttributes(prevGeo, nextGeo);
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
