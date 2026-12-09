export { mergeSelectedObjects } from './meshMerge.js';
export { buildExportTarget, handleModelFiles, exportSceneFormat } from './ioActions.js';
export {
  TEXTURE_PRESET_IDS,
  getTexturePreset,
  proceduralTexture,
  applyEnvironmentPreset,
  loadEnvironmentFile,
} from './scene/environment.js';
export {
  isLightEnabled,
  setLightVisibility,
  captureSceneLightingOverrides,
  isStageSunActive,
  setStageSunEnabled,
  setGlobalShadowsEnabled,
  hasAnyActiveShadowCaster,
  clearAllSceneShadows,
  assignExclusiveShadowCaster,
  pickShadowFallbackLight,
  hasAnyActiveSceneLight,
  setNeutralLightingMode,
  addSceneLight,
} from './scene/lighting.js';
export {
  clearUserObjects,
  registerUserObject,
  duplicateSelected,
  deleteSelected,
  reparentObject,
  createFolder,
  ungroupFolder,
  addPrimitive,
  addText3D,
  addTestRig,
  addParticleEmitter,
  initDefaultScene,
  playAnimationClip,
  loadShowcaseScene,
} from './scene/objects.js';
