export const PROJECT_FORMAT_VERSION = 1;

export function isInternalHelperNode(node) {
  if (!node) return true;
  if (typeof node.isHelper === 'function' && node.isHelper()) return true;
  return Boolean(
    node.isGizmo ||
      node.isTransformGizmo ||
      node.isSelectionOutline ||
      node.isSkeletonHelper ||
      node.isCameraHelper ||
      node.isLightOverlay ||
      node.isCameraOverlay ||
      node.isParticleMesh ||
      node.isGridHelper ||
      node.isFloor
  );
}

export function uint8ToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToUint8(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function encodeTypedArray(arr, { binary = false } = {}) {
  if (!arr) return null;
  let typed = arr;
  if (Array.isArray(arr)) typed = new Float32Array(arr);
  const typeName = typed.constructor?.name || 'Float32Array';
  if (binary) {
    return { __m3dTyped: typeName, data: typed };
  }
  const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
  return { __m3dTyped: typeName, b64: uint8ToBase64(bytes) };
}

export function decodeTypedArray(enc) {
  if (!enc) return null;
  if (ArrayBuffer.isView(enc)) return enc;
  if (Array.isArray(enc)) return new Float32Array(enc);
  if (enc.__m3dTyped && ArrayBuffer.isView(enc.data)) return enc.data;
  if (enc.__m3dTyped && typeof enc.b64 === 'string') {
    const bytes = base64ToUint8(enc.b64);
    const buf = bytes.buffer;
    switch (enc.__m3dTyped) {
      case 'Uint32Array':
        return new Uint32Array(buf);
      case 'Uint16Array':
        return new Uint16Array(buf);
      case 'Int32Array':
        return new Int32Array(buf);
      case 'Uint8Array':
        return bytes;
      case 'Float32Array':
      default:
        return new Float32Array(buf);
    }
  }
  return null;
}

function convertTypedEncodingsToJson(val) {
  if (!val || typeof val !== 'object') return val;
  if (val.__m3dTyped && ArrayBuffer.isView(val.data)) {
    return encodeTypedArray(val.data, { binary: false });
  }
  if (Array.isArray(val)) {
    return val.map(convertTypedEncodingsToJson);
  }
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    out[k] = convertTypedEncodingsToJson(v);
  }
  return out;
}

export function ensureJsonSerializableSceneData(sceneData) {
  if (!sceneData || typeof sceneData !== 'object') return sceneData;
  return convertTypedEncodingsToJson(sceneData);
}
