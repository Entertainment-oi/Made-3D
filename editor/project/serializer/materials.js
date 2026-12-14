import {
  StandardMaterial,
  BasicMaterial,
} from '../../../made3d.module.js';
import {
  ToonMaterial,
  HologramMaterial,
  MatcapMaterial,
  FresnelMaterial,
  DissolveMaterial,
  MirrorMaterial,
  NodeShaderMaterial,
  cloneShaderGraph,
} from '../../../src/modules/stylized.js';
import { serializeTexturePool } from './textures.js';

export function serializeMaterialPool(matPool, matMap, texPool, texMap, mat) {
  if (!mat) return null;
  if (Array.isArray(mat)) {
    return { isArray: true, items: mat.map((m) => serializeMaterialPool(matPool, matMap, texPool, texMap, m)) };
  }
  if (matMap.has(mat)) return matMap.get(mat);
  const idx = matPool.length;
  matMap.set(mat, idx);

  const data = {
    type: mat.type || 'standard',
    name: mat.name || '',
    visible: mat.visible !== false,
    color: mat.color ? mat.color.getHex() : 0xffffff,
    opacity: mat.opacity ?? 1,
    softCutout: Boolean(mat.softCutout),
    transparent: Boolean(mat.transparent),
    depthWrite: mat._depthWrite,
    side: mat.side || 'front',
    blending: mat.blending || 'normal',
    twoPass: mat.twoPass !== false,
    frustumCulled: mat.frustumCulled !== false,
    wireframe: Boolean(mat.wireframe),
    fog: mat.fog !== false,
    receiveShadow: mat.receiveShadow !== false,
    vertexColors: Boolean(mat.vertexColors),
    alphaTest: mat.alphaTest || 0,
    shininess: typeof mat.getShininess === 'function' ? mat.getShininess() : (mat.shininess ?? 36),
    specular: mat.specular ?? 1,
    map: serializeTexturePool(texPool, texMap, mat.map),
  };

  if (mat.type === 'standard') {
    data.hasPbr = Boolean(mat.hasPbr);
    data.roughness = mat.roughness ?? 1;
    data.metalness = mat.metalness ?? 0;
    data.emissive = mat.emissive ? mat.emissive.getHex() : 0x000000;
    data.normalScale = [mat.normalScale?.x ?? 1, mat.normalScale?.y ?? 1];
    data.aoMapIntensity = mat.aoMapIntensity ?? 1;
    data.envMapIntensity = mat.envMapIntensity ?? 1;
    data.normalMap = serializeTexturePool(texPool, texMap, mat.normalMap);
    data.roughnessMap = serializeTexturePool(texPool, texMap, mat.roughnessMap);
    data.metalnessMap = serializeTexturePool(texPool, texMap, mat.metalnessMap);
    data.metallicRoughnessMap = serializeTexturePool(texPool, texMap, mat.metallicRoughnessMap);
    data.aoMap = serializeTexturePool(texPool, texMap, mat.aoMap);
    data.emissiveMap = serializeTexturePool(texPool, texMap, mat.emissiveMap);
  } else if (mat.type === 'toon') {
    data.steps = mat.steps ?? 3;
    data.smoothness = mat.smoothness ?? 0.06;
    data.shadowColor = mat.shadowColor ? mat.shadowColor.getHex() : 0x4b4a7a;
    data.shadowTint = mat.shadowTint ?? 0.45;
    data.rimColor = mat.rimColor ? mat.rimColor.getHex() : 0xffffff;
    data.rimPower = mat.rimPower ?? 3.5;
    data.rimStrength = mat.rimStrength ?? 0.7;
    data.inkColor = mat.inkColor ? mat.inkColor.getHex() : 0x111522;
    data.inkWidth = mat.inkWidth ?? 0.22;
  } else if (mat.type === 'hologram') {
    data.stripeColor = mat.stripeColor ? mat.stripeColor.getHex() : 0x7dd3fc;
    data.fresnelPower = mat.fresnelPower ?? 2.2;
    data.scanlineDensity = mat.scanlineDensity ?? 18;
    data.scanlineSpeed = mat.scanlineSpeed ?? 2.4;
    data.glitchStrength = mat.glitchStrength ?? 0.35;
  } else if (mat.type === 'matcap') {
    data.matcap = serializeTexturePool(texPool, texMap, mat.matcap);
    data.rimColor = mat.rimColor ? mat.rimColor.getHex() : 0xdbeafe;
    data.glossiness = mat.glossiness ?? 0.55;
    data.metalness = mat.metalness ?? 0.25;
  } else if (mat.type === 'fresnel') {
    data.rimColor = mat.rimColor ? mat.rimColor.getHex() : 0x38bdf8;
    data.fresnelPower = mat.fresnelPower ?? 2.6;
    data.fresnelIntensity = mat.fresnelIntensity ?? 1.6;
    data.iridescence = mat.iridescence ?? 0.55;
    data.pulseSpeed = mat.pulseSpeed ?? 1.8;
  } else if (mat.type === 'dissolve') {
    data.progress = mat.progress ?? 0.35;
    data.autoAnimate = mat.autoAnimate !== false;
    data.speed = mat.speed ?? 0.45;
    data.edgeColor = mat.edgeColor ? mat.edgeColor.getHex() : 0xff5a1f;
    data.edgeWidth = mat.edgeWidth ?? 0.09;
    data.noiseScale = mat.noiseScale ?? 3.8;
  } else if (mat.type === 'mirror') {
    data.reflectivity = mat.reflectivity ?? 0.92;
    data.roughness = mat.roughness ?? 0.02;
    data.fresnel = mat.fresnel ?? 0.35;
    data.distortion = mat.distortion ?? 0.0;
    data.reflectionMode = mat.reflectionMode || 'auto';
    data.resolution = mat.resolution ?? 512;
    data.clipBias = mat.clipBias ?? 0.002;
  } else if (mat.type === 'node_shader' || mat.isNodeShaderMaterial) {
    data.type = 'node_shader';
    data.shaderId = mat.shaderId || null;
    data.shaderName = mat.shaderName || mat.name || '';
    data.emissive = mat.emissive ? mat.emissive.getHex() : 0x000000;
    data.roughness = mat.roughness ?? 0.45;
    data.metalness = mat.metalness ?? 0;
    data.graph = mat.graph ? cloneShaderGraph(mat.graph) : null;
  }

  matPool.push(data);
  return idx;
}

export function deserializeMaterialEntry(d, textures) {
  if (!d) return new StandardMaterial({ color: 0x4f86f7 });
  const getTex = (idx) => (idx != null && textures[idx] ? textures[idx] : null);
  const base = {
    name: d.name || '',
    visible: d.visible !== false,
    color: d.color ?? 0xffffff,
    opacity: d.opacity ?? 1,
    softCutout: Boolean(d.softCutout),
    transparent: d.softCutout ? false : Boolean(d.transparent),
    depthWrite: d.depthWrite,
    side: d.side || 'front',
    blending: d.blending || 'normal',
    twoPass: d.twoPass !== false,
    frustumCulled: d.frustumCulled !== false,
    wireframe: Boolean(d.wireframe),
    fog: d.fog !== false,
    receiveShadow: d.receiveShadow !== false,
    vertexColors: Boolean(d.vertexColors),
    alphaTest: d.alphaTest || 0,
    shininess: d.shininess ?? 36,
    specular: d.specular ?? 1,
    map: getTex(d.map),
  };

  let mat;
  if (d.type === 'basic') {
    mat = new BasicMaterial(base);
  } else if (d.type === 'toon') {
    mat = new ToonMaterial({
      ...base,
      steps: d.steps ?? 3,
      smoothness: d.smoothness ?? 0.06,
      shadowColor: d.shadowColor ?? 0x4b4a7a,
      shadowTint: d.shadowTint ?? 0.45,
      rimColor: d.rimColor ?? 0xffffff,
      rimPower: d.rimPower ?? 3.5,
      rimStrength: d.rimStrength ?? 0.7,
      inkColor: d.inkColor ?? 0x111522,
      inkWidth: d.inkWidth ?? 0.22,
    });
  } else if (d.type === 'hologram') {
    mat = new HologramMaterial({
      ...base,
      stripeColor: d.stripeColor ?? 0x7dd3fc,
      fresnelPower: d.fresnelPower ?? 2.2,
      scanlineDensity: d.scanlineDensity ?? 18,
      scanlineSpeed: d.scanlineSpeed ?? 2.4,
      glitchStrength: d.glitchStrength ?? 0.35,
    });
  } else if (d.type === 'matcap') {
    mat = new MatcapMaterial({
      ...base,
      matcap: getTex(d.matcap),
      rimColor: d.rimColor ?? 0xdbeafe,
      glossiness: d.glossiness ?? 0.55,
      metalness: d.metalness ?? 0.25,
    });
  } else if (d.type === 'fresnel') {
    mat = new FresnelMaterial({
      ...base,
      rimColor: d.rimColor ?? 0x38bdf8,
      fresnelPower: d.fresnelPower ?? 2.6,
      fresnelIntensity: d.fresnelIntensity ?? 1.6,
      iridescence: d.iridescence ?? 0.55,
      pulseSpeed: d.pulseSpeed ?? 1.8,
    });
  } else if (d.type === 'dissolve') {
    mat = new DissolveMaterial({
      ...base,
      progress: d.progress ?? 0.35,
      autoAnimate: d.autoAnimate !== false,
      speed: d.speed ?? 0.45,
      edgeColor: d.edgeColor ?? 0xff5a1f,
      edgeWidth: d.edgeWidth ?? 0.09,
      noiseScale: d.noiseScale ?? 3.8,
    });
  } else if (d.type === 'mirror') {
    mat = new MirrorMaterial({
      ...base,
      reflectivity: d.reflectivity ?? 0.92,
      roughness: d.roughness ?? 0.02,
      fresnel: d.fresnel ?? 0.35,
      distortion: d.distortion ?? 0.0,
      reflectionMode: d.reflectionMode || 'auto',
      resolution: d.resolution ?? 512,
      clipBias: d.clipBias ?? 0.002,
    });
  } else if (d.type === 'node_shader') {
    mat = new NodeShaderMaterial({
      ...base,
      shaderId: d.shaderId || null,
      shaderName: d.shaderName || d.name || 'Shader Personalizado',
      emissive: d.emissive ?? 0x000000,
      roughness: d.roughness ?? 0.45,
      metalness: d.metalness ?? 0,
      graph: d.graph || undefined,
      transparent: d.softCutout ? false : (d.transparent ? true : undefined),
    });
  } else {
    const stdOpts = {
      ...base,
      emissive: d.emissive ?? 0x000000,
      normalScale: d.normalScale ? { x: d.normalScale[0], y: d.normalScale[1] } : 1,
      aoMapIntensity: d.aoMapIntensity ?? 1,
      envMapIntensity: d.envMapIntensity ?? 1,
      normalMap: getTex(d.normalMap),
      roughnessMap: getTex(d.roughnessMap),
      metalnessMap: getTex(d.metalnessMap),
      metallicRoughnessMap: getTex(d.metallicRoughnessMap),
      aoMap: getTex(d.aoMap),
      emissiveMap: getTex(d.emissiveMap),
    };
    if (d.hasPbr) {
      stdOpts.hasPbr = true;
      stdOpts.roughness = d.roughness ?? 1;
      stdOpts.metalness = d.metalness ?? 0;
    }
    mat = new StandardMaterial(stdOpts);
  }
  if (d.opacity !== undefined && d.opacity < 0.999) {
    mat.setOpacity(d.opacity);
  }
  return mat;
}
