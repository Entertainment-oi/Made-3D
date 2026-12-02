export {
  MAX_SUBSURF_FACES,
  catmullClarkStep,
  estimateCatmullClarkFaces,
  catmullClark,
  getMaxAllowedSubsurfLevel,
} from './subsurf/catmullClark.js';

export {
  canIncrementSubsurf,
  getMeshSubsurf,
  isSubsurfSupported,
  isUntouchedDefaultSubsurf,
  markSubsurfTouched,
  syncEditableBaseFromGeometry,
  ensureEditableBase,
  syncMeshSubsurf,
  setMeshSubsurf,
  applyMeshSubsurf,
  snapshotMeshModelingState,
  restoreMeshModelingState,
  cloneSubsurfState,
  hasModelingStateChanged,
} from './subsurf/subsurfState.js';

export {
  MIN_DENSITY_VERTS,
  MAX_DENSITY_FACES,
  MAX_DENSITY_VERTS,
  canIncreaseMeshDensity,
  canDecreaseMeshDensity,
  adjustMeshVertexDensity,
  getMeshDensityInfo,
  mergeObjectMeshes,
  weldObjectMesh,
} from './subsurf/densityMerge.js';
