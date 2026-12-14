import { alignUp } from './GPUDevice.js';

const SLAB_CAPACITY = 256;
const IDENTITY_UV_MAT = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);

export function padFloatBytes(src) {
  const bytes = src.byteLength;
  const aligned = (bytes + 3) & ~3;
  if (aligned === bytes) return src;
  const out = new Uint8Array(aligned);
  out.set(new Uint8Array(src.buffer, src.byteOffset, bytes));
  return out;
}

export function flipRowsRgba(src, w, h) {
  const rowBytes = w * 4;
  const out = new Uint8Array(src.length);
  for (let y = 0; y < h; y++) {
    const sy = h - 1 - y;
    out.set(src.subarray(sy * rowBytes, (sy + 1) * rowBytes), y * rowBytes);
  }
  return out;
}

export class DynamicUniformArena {
  constructor(device, structBytes, minAlign) {
    this.device = device;
    this.stride = alignUp(structBytes, Math.max(256, minAlign || 256));
    this.strideFloats = this.stride >> 2;
    this.slabs = [];
    this.cursor = 0;
  }

  reset() {
    this.cursor = 0;
    for (let i = 0; i < this.slabs.length; i++) {
      this.slabs[i].usedFloats = 0;
      this.slabs[i].flushedFloats = 0;
    }
  }

  alloc() {
    const slabIdx = Math.floor(this.cursor / SLAB_CAPACITY);
    const localIdx = this.cursor % SLAB_CAPACITY;
    let slab = this.slabs[slabIdx];
    if (!slab) {
      const byteSize = this.stride * SLAB_CAPACITY;
      slab = {
        buffer: this.device.createBuffer({
          size: byteSize,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        }),
        cpu: new Float32Array(byteSize >> 2),
        cpuU32: null,
        usedFloats: 0,
        flushedFloats: 0,
      };
      slab.cpuU32 = new Uint32Array(slab.cpu.buffer);
      this.slabs.push(slab);
    }
    this.cursor++;
    const floatOffset = localIdx * this.strideFloats;
    slab.usedFloats = Math.max(slab.usedFloats, floatOffset + this.strideFloats);
    return {
      slabIdx,
      slab,
      buffer: slab.buffer,
      dynamicOffset: localIdx * this.stride,
      floatOffset,
    };
  }

  flush() {
    for (let i = 0; i < this.slabs.length; i++) {
      const s = this.slabs[i];
      if (s.usedFloats > s.flushedFloats) {
        const start = s.flushedFloats;
        this.device.queue.writeBuffer(s.buffer, start * 4, s.cpu, start, s.usedFloats - start);
        s.flushedFloats = s.usedFloats;
      }
    }
  }

  dispose() {
    for (let i = 0; i < this.slabs.length; i++) this.slabs[i].buffer.destroy();
    this.slabs.length = 0;
  }
}

export class ShadowTextureGPU {
  constructor(map) {
    this.isTexture = true;
    this.isShadowTexture = true;
    this.map = map;
    this.version = 0;
    this.colorSpace = 'linear';
  }
  isReady() { return true; }
  set needsUpdate(_v) {}
}

export function writeMaterialUniformSlot(material, slot) {
  const buf = slot.slab.cpu;
  const o = slot.floatOffset;
  const u = material.uniforms || {};

  const col = material.color || u.uColor;
  buf[o + 0] = col ? (col.r ?? 1) : 1;
  buf[o + 1] = col ? (col.g ?? 1) : 1;
  buf[o + 2] = col ? (col.b ?? 1) : 1;
  buf[o + 3] = material.opacity ?? u.uOpacity ?? 1;

  const em = material.emissive || material.inkColor || u.uEmissive || u.uInkColor;
  buf[o + 4] = em ? (em.r ?? 0) : 0;
  buf[o + 5] = em ? (em.g ?? 0) : 0;
  buf[o + 6] = em ? (em.b ?? 0) : 0;
  const rawCutoff = material.alphaTest ?? u.uAlphaCutoff ?? 0;
  buf[o + 7] = rawCutoff > 0 ? rawCutoff : (material.softCutout ? 0.5 : 0);

  const ex0 = material.shadowColor || material.stripeColor || material.edgeColor || u.uShadowColor || u.uStripeColor || u.uEdgeColor;
  buf[o + 8] = ex0 ? (ex0.r ?? 0) : 0;
  buf[o + 9] = ex0 ? (ex0.g ?? 0) : 0;
  buf[o + 10] = ex0 ? (ex0.b ?? 0) : 0;
  buf[o + 11] = material.shininess ?? u.uShininess ?? 0;

  const ex1 = material.rimColor || u.uRimColor;
  buf[o + 12] = ex1 ? (ex1.r ?? 1) : 1;
  buf[o + 13] = ex1 ? (ex1.g ?? 1) : 1;
  buf[o + 14] = ex1 ? (ex1.b ?? 1) : 1;
  buf[o + 15] = material.specular ?? u.uSpecular ?? 1;

  buf[o + 16] = material.roughness ?? u.uRoughness ?? 1;
  buf[o + 17] = material.metalness ?? u.uMetalness ?? 0;
  buf[o + 18] = material.normalScale ? material.normalScale.x : 1;
  buf[o + 19] = material.normalScale ? material.normalScale.y : 1;

  const t = material.type;
  if (t === 'toon') {
    buf[o + 20] = material.steps ?? 3;
    buf[o + 21] = material.smoothness ?? 0.06;
    buf[o + 22] = material.shadowTint ?? 0.45;
    buf[o + 23] = material.rimPower ?? 3.5;
    buf[o + 24] = material.rimStrength ?? 0.7;
    buf[o + 25] = material.inkWidth ?? 0.22;
  } else if (t === 'hologram') {
    buf[o + 20] = material.fresnelPower ?? 2.2;
    buf[o + 21] = material.scanlineDensity ?? 18;
    buf[o + 22] = material.scanlineSpeed ?? 2.4;
    buf[o + 23] = material.glitchStrength ?? 0.35;
  } else if (t === 'fresnel') {
    buf[o + 20] = material.fresnelPower ?? 2.6;
    buf[o + 21] = material.fresnelIntensity ?? 1.6;
    buf[o + 22] = material.iridescence ?? 0.55;
    buf[o + 23] = material.pulseSpeed ?? 1.8;
  } else if (t === 'dissolve') {
    buf[o + 20] = material.progress ?? 0.35;
    buf[o + 21] = material.autoAnimate ? 1 : 0;
    buf[o + 22] = material.speed ?? 0.45;
    buf[o + 23] = material.edgeWidth ?? 0.09;
    buf[o + 24] = material.noiseScale ?? 3.8;
  } else if (t === 'matcap') {
    buf[o + 24] = material.glossiness ?? 0.55;
    buf[o + 25] = material.metalness ?? 0.25;
  } else if (t === 'mirror') {
    buf[o + 20] = material.reflectivity ?? u.uReflectivity ?? 0.92;
    buf[o + 21] = material.roughness ?? u.uRoughness ?? 0.02;
    buf[o + 22] = material.fresnel ?? u.uFresnel ?? 0.35;
    buf[o + 23] = material._mirrorModeCode ?? u.uMirrorMode ?? 0;
    buf[o + 24] = material.distortion ?? u.uDistortion ?? 0;
  } else {
    buf[o + 20] = material.aoMapIntensity ?? 1;
    buf[o + 21] = material.envMapIntensity ?? u.uEnvMapIntensity ?? 1;
  }

  const writeMat3 = (dstOffset, m3, flipRtV) => {
    const m = m3 || IDENTITY_UV_MAT;
    buf[dstOffset + 0] = m[0];
    buf[dstOffset + 1] = flipRtV ? -m[1] : m[1];
    buf[dstOffset + 2] = m[2];
    buf[dstOffset + 3] = 0;
    buf[dstOffset + 4] = m[3];
    buf[dstOffset + 5] = flipRtV ? -m[4] : m[4];
    buf[dstOffset + 6] = m[5];
    buf[dstOffset + 7] = 0;
    buf[dstOffset + 8] = m[6];
    buf[dstOffset + 9] = flipRtV ? 1 - m[7] : m[7];
    buf[dstOffset + 10] = m[8];
    buf[dstOffset + 11] = 0;
  };

  writeMat3(o + 28, u.uUvMatrix, Boolean((material.map || u.uMap)?.isRenderTargetTexture));
  writeMat3(o + 40, u.uNormalUvMatrix, Boolean((material.normalMap || u.uNormalMap)?.isRenderTargetTexture));
  writeMat3(o + 52, u.uEmissiveUvMatrix, Boolean((material.emissiveMap || u.uEmissiveMap)?.isRenderTargetTexture));
  writeMat3(o + 64, u.uAoUvMatrix, Boolean((material.aoMap || u.uAoMap)?.isRenderTargetTexture));
  writeMat3(o + 76, u.uMrUvMatrix, Boolean((material.metallicRoughnessMap || u.uMetallicRoughnessMap)?.isRenderTargetTexture));
  writeMat3(o + 88, u.uRoughnessUvMatrix, Boolean((material.roughnessMap || u.uRoughnessMap)?.isRenderTargetTexture));
  writeMat3(o + 100, u.uMetalnessUvMatrix, Boolean((material.metalnessMap || u.uMetalnessMap)?.isRenderTargetTexture));
  if (t === 'mirror') {
    const mm = material._mirrorMatrix?.elements || material._mirrorMatrix || u.uMirrorMatrix;
    buf.fill(0, o + 112, o + 176);
    if (mm && mm.length >= 16) {
      for (let i = 0; i < 16; i++) buf[o + 112 + i] = mm[i];
    } else {
      buf[o + 112] = buf[o + 117] = buf[o + 122] = buf[o + 127] = 1;
    }
    const mb = material._mirrorBounds || u.uMirrorBounds;
    if (mb && mb.length >= 4) {
      buf[o + 128] = mb[0];
      buf[o + 129] = mb[1];
      buf[o + 130] = mb[2];
      buf[o + 131] = mb[3];
    }
  } else if (material.nodeParams && material.nodeParams.length) {
    const n = Math.min(64, material.nodeParams.length);
    for (let i = 0; i < n; i++) buf[o + 112 + i] = material.nodeParams[i];
  } else {
    buf.fill(0, o + 112, o + 176);
  }
}
