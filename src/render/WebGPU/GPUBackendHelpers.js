import { BASIC_WGSL, STANDARD_WGSL, SKY_WGSL } from '../../shaders/WGSL/builtin.js';
import {
  TOON_WGSL,
  HOLOGRAM_WGSL,
  MATCAP_WGSL,
  FRESNEL_WGSL,
  DISSOLVE_WGSL,
  MIRROR_WGSL,
} from '../../shaders/WGSL/stylized.js';
import { SCULPT_BRUSH_COMPUTE_WGSL } from '../../shaders/WGSL/compute.js';

export const s2l = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));

export const BUILTIN_WGSL = {
  basic: BASIC_WGSL,
  standard: STANDARD_WGSL,
  toon: TOON_WGSL,
  hologram: HOLOGRAM_WGSL,
  matcap: MATCAP_WGSL,
  fresnel: FRESNEL_WGSL,
  dissolve: DISSOLVE_WGSL,
  mirror: MIRROR_WGSL,
};

export function remapProjZeroToOne(m, out) {
  out.set(m);
  out[2] = 0.5 * m[2] + 0.5 * m[3];
  out[6] = 0.5 * m[6] + 0.5 * m[7];
  out[10] = 0.5 * m[10] + 0.5 * m[11];
  out[14] = 0.5 * m[14] + 0.5 * m[15];
  return out;
}

export function mapTopology(mode) {
  switch (mode) {
    case 'wireframe':
    case 'lines':
    case 'lineLoop':
    case 'line_loop':
      return 'line-list';
    case 'lineStrip':
    case 'line_strip':
      return 'line-strip';
    case 'points':
      return 'point-list';
    default:
      return 'triangle-list';
  }
}

export function resolveWgslTemplate(material) {
  if (material.wgslShader) return { template: material.wgslShader, custom: Boolean(material.isShaderMaterial) };
  const builtin = BUILTIN_WGSL[material.type];
  if (builtin) return { template: builtin, custom: false };
  throw new Error(`Made3D WebGPU: el material '${material.type}' no tiene shader WGSL definido (asigna 'wgslShader' al ShaderMaterial o usa el backend WebGL2).`);
}

export function getTexMask(material, defs) {
  let mask = 0;
  if (defs.USE_MAP) mask |= 1;
  if (defs.USE_NORMALMAP) mask |= 2;
  if (defs.USE_EMISSIVEMAP) mask |= 4;
  if (defs.USE_AOMAP) mask |= 8;
  if (defs.USE_MRMAP) mask |= 16;
  if (defs.USE_MATCAP) mask |= 32;
  if (defs.USE_ROUGHNESSMAP) mask |= 64;
  if (defs.USE_METALNESSMAP) mask |= 128;
  if (defs.USE_REFLECTIONMAP) mask |= 256;
  return mask;
}

export function writeObjectUniforms(mesh, slot, skin, morph, res, nmScratch) {
  const buf = slot.slab.cpu;
  const u32 = slot.slab.cpuU32;
  const o = slot.floatOffset;

  buf.set(mesh.matrixWorld.elements, o + 0);

  const nm = mesh.matrixWorld.normalMatrix(nmScratch);
  buf[o + 16] = nm[0]; buf[o + 17] = nm[1]; buf[o + 18] = nm[2]; buf[o + 19] = 0;
  buf[o + 20] = nm[3]; buf[o + 21] = nm[4]; buf[o + 22] = nm[5]; buf[o + 23] = 0;
  buf[o + 24] = nm[6]; buf[o + 25] = nm[7]; buf[o + 26] = nm[8]; buf[o + 27] = 0;

  if (skin && mesh.bindMatrix) {
    buf.set(mesh.bindMatrix.elements, o + 28);
  } else {
    buf.fill(0, o + 28, o + 44);
    buf[o + 28] = buf[o + 33] = buf[o + 38] = buf[o + 43] = 1;
  }

  if (morph) {
    const mt = res.getMorphData(mesh.geometry);
    u32[o + 44] = mt.count;
    u32[o + 45] = mt.vCount;
    u32[o + 46] = mt.hasNormals;
    u32[o + 47] = mesh.geometry.morphTargetsRelative === false ? 0 : 1;
    buf.fill(0, o + 48, o + 80);
    const inf = mesh.morphTargetInfluences;
    const n = Math.min(mt.count, inf.length);
    for (let i = 0; i < n; i++) buf[o + 48 + i] = inf[i] || 0;
  } else {
    u32[o + 44] = 0; u32[o + 45] = 0; u32[o + 46] = 0; u32[o + 47] = 0;
  }
}

export function packGlobalUniforms(backend) {
  const r = backend.renderer, g = r._globals, buf = backend._globalCpu;
  buf.set(g.uView, 0);
  remapProjZeroToOne(g.uProjection, backend._projRemap);
  buf.set(backend._projRemap, 16);
  if (r._shadowOn) {
    buf.set(backend._shadowRemap, 32);
  } else {
    buf.fill(0, 32, 48);
  }

  buf[48] = g.uCameraPos[0]; buf[49] = g.uCameraPos[1]; buf[50] = g.uCameraPos[2]; buf[51] = g.uTime;
  buf[52] = g.uAmbient[0]; buf[53] = g.uAmbient[1]; buf[54] = g.uAmbient[2]; buf[55] = g.uDirCount;
  buf[56] = g.uFogColor[0]; buf[57] = g.uFogColor[1]; buf[58] = g.uFogColor[2]; buf[59] = g.uFogNear;
  buf[60] = g.uFogFar; buf[61] = g.uFogDensity; buf[62] = g.uPointCount; buf[63] = g.uShadowLight;
  buf[64] = g.uShadowBias; buf[65] = g.uShadowRadius; buf[66] = g.uShadowStrength;
  buf[67] = backend._activeShadow ? backend._activeShadow.size : 1;

  for (let i = 0; i < 4; i++) {
    const s = i * 3, d = 68 + i * 4;
    buf[d + 0] = g.uDirColor[s]; buf[d + 1] = g.uDirColor[s + 1]; buf[d + 2] = g.uDirColor[s + 2]; buf[d + 3] = 0;
    const d2 = 84 + i * 4;
    buf[d2 + 0] = g.uDirDir[s]; buf[d2 + 1] = g.uDirDir[s + 1]; buf[d2 + 2] = g.uDirDir[s + 2]; buf[d2 + 3] = 0;
    const d3 = 100 + i * 4;
    buf[d3 + 0] = g.uPointPos[s]; buf[d3 + 1] = g.uPointPos[s + 1]; buf[d3 + 2] = g.uPointPos[s + 2]; buf[d3 + 3] = g.uPointDist[i];
    const d4 = 116 + i * 4;
    buf[d4 + 0] = g.uPointColor[s]; buf[d4 + 1] = g.uPointColor[s + 1]; buf[d4 + 2] = g.uPointColor[s + 2]; buf[d4 + 3] = g.uPointDecay[i];
  }

  const skyHasEnv = Boolean(r._skyOn && r._skyEnv);
  const skyIbl = skyHasEnv ? (r._skyEnv.userData?.ibl || null) : null;
  const skyGain = skyHasEnv
    ? Math.max(skyIbl && typeof skyIbl.gain === 'number' ? skyIbl.gain : 1.0, 1.0)
    : (g.uEnvGain ?? 1);
  const skyMode = !r._skyOn
    ? 0
    : (!skyHasEnv ? 1 : (String(r._skyPreset || '').toLowerCase() === 'night' ? 3 : 2));

  buf[132] = g.uEnvIntensity ?? 0;
  buf[133] = g.uEnvHasMap ?? 0;
  buf[134] = g.uEnvMaxMip ?? 0;
  buf[135] = skyGain;
  buf.set(r._envShVec4, 136);

  buf[172] = g.uSpotCount ?? 0;
  buf[173] = g.uShadowNear ?? 0.15;
  buf[174] = g.uShadowFar ?? 35;
  buf[175] = skyMode;
  const offSsaa = backend._offscreenCapture;
  const ssaaCount = offSsaa && offSsaa.ssaaCount > 1 ? offSsaa.ssaaCount : 1;
  const ssaaPass = ssaaCount > 1 ? (offSsaa.passIdx || 0) : 0;
  for (let i = 0; i < 4; i++) {
    const s = i * 3;
    const pOff = 176 + i * 4;
    buf[pOff + 0] = g.uSpotPos[s]; buf[pOff + 1] = g.uSpotPos[s + 1]; buf[pOff + 2] = g.uSpotPos[s + 2]; buf[pOff + 3] = g.uSpotDist[i];
    const dOff = 192 + i * 4;
    buf[dOff + 0] = g.uSpotDir[s]; buf[dOff + 1] = g.uSpotDir[s + 1]; buf[dOff + 2] = g.uSpotDir[s + 2]; buf[dOff + 3] = g.uSpotDecay[i];
    const cOff = 208 + i * 4;
    buf[cOff + 0] = g.uSpotColor[s]; buf[cOff + 1] = g.uSpotColor[s + 1]; buf[cOff + 2] = g.uSpotColor[s + 2]; buf[cOff + 3] = g.uSpotCosOuter[i];
    const kOff = 224 + i * 4;
    buf[kOff + 0] = g.uSpotCosInner[i];
    buf[kOff + 1] = i === 0 ? ssaaPass : 0;
    buf[kOff + 2] = i === 0 ? ssaaCount : 0;
    buf[kOff + 3] = 0;
  }

  backend.device.queue.writeBuffer(backend.globalUniformBuf, 0, buf);
}

export async function runComputeSculptBrushTask(backend, positionsArray, normalsArray, params) {
  if (!positionsArray || !normalsArray) return null;
  if (!backend._sculptPipe) {
    const mod = backend.pipes.getShaderModule(SCULPT_BRUSH_COMPUTE_WGSL);
    backend._sculptPipe = backend.device.createComputePipeline({
      layout: 'auto',
      compute: { module: mod, entryPoint: 'cs_main' },
    });
  }
  const vCount = (positionsArray.length / 3) | 0;
  if (!vCount) return null;
  const device = backend.device;
  const posBuf = device.createBuffer({
    size: positionsArray.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
  });
  const norBuf = device.createBuffer({
    size: normalsArray.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const uniBuf = device.createBuffer({
    size: 48,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const readBuf = device.createBuffer({
    size: positionsArray.byteLength,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  try {
    device.queue.writeBuffer(posBuf, 0, positionsArray);
    device.queue.writeBuffer(norBuf, 0, normalsArray);

    const ab = new ArrayBuffer(48);
    const f32 = new Float32Array(ab);
    const u32 = new Uint32Array(ab);
    const dirSign = (params.tool === 'carve' || params.tool === 'deflate') ? -1 : 1;
    f32[0] = params.center?.x || 0; f32[1] = params.center?.y || 0; f32[2] = params.center?.z || 0; f32[3] = params.radius || 0.45;
    f32[4] = params.dir?.x || 0; f32[5] = params.dir?.y || 0; f32[6] = params.dir?.z || 0; f32[7] = (params.strength || 0.5) * dirSign;
    u32[8] = vCount;
    u32[9] = params.falloff === 'sphere' ? 1 : params.falloff === 'tip' ? 2 : 0;
    u32[10] = (params.tool === 'inflate' || params.tool === 'deflate') ? 4 : 0;
    u32[11] = 0;
    device.queue.writeBuffer(uniBuf, 0, ab);

    const bg = device.createBindGroup({
      layout: backend._sculptPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: posBuf } },
        { binding: 1, resource: { buffer: norBuf } },
        { binding: 2, resource: { buffer: uniBuf } },
      ],
    });
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(backend._sculptPipe);
    pass.setBindGroup(0, bg);
    pass.dispatchWorkgroups(Math.ceil(vCount / 64), 1, 1);
    pass.end();
    enc.copyBufferToBuffer(posBuf, 0, readBuf, 0, positionsArray.byteLength);
    device.queue.submit([enc.finish()]);

    await readBuf.mapAsync(GPUMapMode.READ);
    positionsArray.set(new Float32Array(readBuf.getMappedRange()));
    return positionsArray;
  } finally {
    try { if (readBuf.mapState === 'mapped') readBuf.unmap(); } catch (_) {}
    posBuf.destroy();
    norBuf.destroy();
    uniBuf.destroy();
    readBuf.destroy();
  }
}

export { SKY_WGSL };
