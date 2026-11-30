// Fachada modular para el sistema de unión booleana, limpieza topológica, QEM y SDF orgánico.
export { computeFaceShellIds, performVolumetricUnionIfNeeded } from "./union/volumetricUnion.js";
export { simplifyUnionTopology, pruneNonManifoldFlaps } from "./union/topologyCleanup.js";
export { collapseTinySeamSlivers } from "./union/seamSlivers.js";
export { smoothUnionSeam } from "./union/seamSmooth.js";
export { decimateMeshQEM } from "./union/qemDecimate.js";
export { performOrganicSdfUnion } from "./union/organicSdfUnion.js";
