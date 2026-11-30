import { Quat } from '../math/Quat.js';

export const GLB_MAGIC = 0x46546c67;
export const CHUNK_JSON = 0x4e4f534a;
export const CHUNK_BIN = 0x004e4942;

export const COMPONENT_FLOAT = 5126;
export const COMPONENT_USHORT = 5123;
export const COMPONENT_UINT = 5125;

export const TARGET_ARRAY_BUFFER = 34962;
export const TARGET_ELEMENT_ARRAY_BUFFER = 34963;

export const WRAP = {
  clamp: 33071,
  mirror: 33648,
  repeat: 10497,
};

export const s2l = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

export function pad4(n) {
  return (n + 3) & ~3;
}

export function bytesToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  if (typeof btoa === 'function') return btoa(bin);
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  throw new Error('GLTFExporter: base64 no soportado en este entorno.');
}

export async function imageToPngBytes(image, flipY) {
  if (typeof document === 'undefined') return null;
  const w = image.naturalWidth || image.videoWidth || image.width || 0;
  const h = image.naturalHeight || image.videoHeight || image.height || 0;
  if (!w || !h) return null;

  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;

  try {
    if (flipY) {
      ctx.translate(0, h);
      ctx.scale(1, -1);
    }
    ctx.drawImage(image, 0, 0, w, h);

    const blob = await new Promise((resolve) => cv.toBlob(resolve, 'image/png'));
    if (!blob) return null;
    return new Uint8Array(await blob.arrayBuffer());
  } catch (_) {
    return null;
  }
}

export async function rgbaMipToPngBytes(mip, flipY = false) {
  if (typeof document === 'undefined' || !mip || !mip.data || !mip.width || !mip.height) return null;
  const { width: w, height: h, data } = mip;
  if (data.length < w * h * 4) return null;

  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;

  try {
    const clamped = new Uint8ClampedArray(w * h * 4);
    if (flipY) {
      const rowBytes = w * 4;
      for (let y = 0; y < h; y++) {
        const srcOff = (h - 1 - y) * rowBytes;
        clamped.set(data.subarray(srcOff, srcOff + rowBytes), y * rowBytes);
      }
    } else {
      clamped.set(data.subarray(0, w * h * 4));
    }
    ctx.putImageData(new ImageData(clamped, w, h), 0, 0);

    const blob = await new Promise((resolve) => cv.toBlob(resolve, 'image/png'));
    if (!blob) return null;
    return new Uint8Array(await blob.arrayBuffer());
  } catch (_) {
    return null;
  }
}

export function isExportableNode(obj, onlyVisible) {
  if (!obj) return false;
  if (onlyVisible && !obj.visible) return false;
  if (obj.isExportable) return obj.isExportable();
  if (obj.exportable === false) return false;
  if (obj.userData && obj.userData.exportable === false) return false;
  return true;
}

export function isNodeChainExportable(node, rootSet, onlyVisible, forceExportRoots = false) {
  let cur = node;
  while (cur) {
    if (rootSet.has(cur) && cur.isScene) return true;
    const isForcedRoot = forceExportRoots && rootSet.has(cur) && (!onlyVisible || cur.visible);
    if (!isForcedRoot && !isExportableNode(cur, onlyVisible)) return false;
    if (rootSet.has(cur)) return true;
    cur = cur.parent;
  }
  return false;
}

export function quatFromNegZToDir(dx, dy, dz) {
  const len = Math.hypot(dx, dy, dz);
  if (!(len > 1e-6)) return null;
  const tx = dx / len, ty = dy / len, tz = dz / len;
  const dot = -tz;
  if (dot > 0.999999) return new Quat(0, 0, 0, 1);
  if (dot < -0.999999) return new Quat(0, 1, 0, 0);
  return new Quat(ty, -tx, 0, 1 + dot).normalize();
}

export function approxRoughness(shininess) {
  if (!shininess || shininess <= 4) return 0.95;
  const t = Math.max(0, Math.min(1, Math.sqrt(Math.max(0, shininess - 4) / 90)));
  return Math.max(0.05, Math.min(0.95, 1 - t));
}

export function encodeGLB(jsonObj, binBytes) {
  const jsonStr = JSON.stringify(jsonObj);
  const rawJson = new TextEncoder().encode(jsonStr);
  const jsonPadLen = pad4(rawJson.length);
  const binPadLen = binBytes.length ? pad4(binBytes.length) : 0;

  const totalLen = 12 + 8 + jsonPadLen + (binPadLen ? 8 + binPadLen : 0);
  const out = new ArrayBuffer(totalLen);
  const dv = new DataView(out);
  const u8 = new Uint8Array(out);

  dv.setUint32(0, GLB_MAGIC, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);

  let off = 12;
  dv.setUint32(off, jsonPadLen, true);
  dv.setUint32(off + 4, CHUNK_JSON, true);
  u8.set(rawJson, off + 8);
  for (let i = rawJson.length; i < jsonPadLen; i++) u8[off + 8 + i] = 0x20;
  off += 8 + jsonPadLen;

  if (binPadLen) {
    dv.setUint32(off, binPadLen, true);
    dv.setUint32(off + 4, CHUNK_BIN, true);
    u8.set(binBytes, off + 8);
  }

  return out;
}

export function computeAccessorMinMax(typed, itemSize, count) {
  const min = new Array(itemSize).fill(Infinity);
  const max = new Array(itemSize).fill(-Infinity);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < itemSize; k++) {
      const v = typed[i * itemSize + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  return { min, max };
}

export function resolveSingleMaterial(mat) {
  return Array.isArray(mat) ? (mat.find(Boolean) || null) : mat;
}
