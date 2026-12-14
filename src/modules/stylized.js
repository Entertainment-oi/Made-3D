export {
  ToonMaterial,
  HologramMaterial,
  MatcapMaterial,
  FresnelMaterial,
  DissolveMaterial,
  MirrorMaterial,
} from '../materials/StylizedMaterials.js';
export { NodeShaderMaterial } from '../materials/NodeShaderMaterial.js';
export {
  SHADER_NODE_CATEGORIES,
  SHADER_NODE_DEFS,
  SHADER_TEMPLATES,
  SOCKET_TYPES,
  MATH_OPERATIONS,
  MIX_RGB_MODES,
  WAVE_TYPES,
  WAVE_AXES,
  RAMP_INTERPOLATIONS,
  areSocketsCompatible,
  createShaderNodeInstance,
  createDefaultShaderGraph,
  cloneShaderGraph,
} from '../shaders/ShaderNodeRegistry.js';
export { compileShaderGraph, packGraphUniformParams } from '../shaders/ShaderNodeCompiler.js';
export { convertMaterial, applyMaterialType } from '../materials/convertMaterial.js';
