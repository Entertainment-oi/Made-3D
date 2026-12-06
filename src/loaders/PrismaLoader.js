// Importador de proyectos de Prisma 3D (.prisma, .prisma3d y .proj/.pclip/.pobject/.meta).
import { Object3D } from '../core/Object3D.js';
import { Mesh } from '../objects/Mesh.js';
import { Bone } from '../objects/Bone.js';
import { Geometry } from '../geometry/Geometry.js';
import {
  BoxGeometry,
  SphereGeometry,
  PlaneGeometry,
  CylinderGeometry,
  ConeGeometry,
  CapsuleGeometry,
  TorusGeometry,
  PyramidGeometry,
} from '../geometry/primitives.js';
import { StandardMaterial } from '../materials/BuiltinMaterials.js';
import { Texture } from '../textures/Texture.js';
import { DirectionalLight, PointLight, SpotLight } from '../lights/Lights.js';
import { PerspectiveCamera } from '../cameras/Camera.js';
import { Quat } from '../math/Quat.js';
import { Color } from '../math/Color.js';
import {
  AnimationClip,
  VectorKeyframeTrack,
  QuaternionKeyframeTrack,
} from '../animation/AnimationClip.js';
import { computeBounds as computeExactBounds, autoScaleObject } from '../core/autoScale.js';

const DEG2RAD = Math.PI / 180;
const textDecoder = new TextDecoder('utf-8');

function normalizePath(p) {
  const parts = String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').split('/');
  const out = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length) out.pop();
    } else {
      out.push(part);
    }
  }
  return out.join('/');
}

function stripUuidPrefix(p) {
  const norm = normalizePath(p);
  const parts = norm.split('/');
  if (parts.length > 1 && /^[0-9a-f]{32}$/i.test(parts[0])) {
    return parts.slice(1).join('/');
  }
  return norm;
}

function buildResourceIndex(files, mainFile = null) {
  const byPath = new Map();
  const byRelNoUuid = new Map();
  const byName = new Map();

  for (const f of files) {
    if (!f) continue;
    const rawRel = normalizePath(f.relativePath || f.webkitRelativePath || f.name || '');
    if (rawRel) {
      byPath.set(rawRel.toLowerCase(), f);
      const noUuid = stripUuidPrefix(rawRel);
      if (noUuid) byRelNoUuid.set(noUuid.toLowerCase(), f);
    }
    const base = String(f.name || '').split('/').pop();
    if (base && !byName.has(base.toLowerCase())) {
      byName.set(base.toLowerCase(), f);
    }
  }

  const mainRel = mainFile ? normalizePath(mainFile.relativePath || mainFile.webkitRelativePath || '') : '';
  const slash = mainRel.lastIndexOf('/');
  const baseDir = slash >= 0 ? mainRel.slice(0, slash + 1) : '';
  return { byPath, byRelNoUuid, byName, baseDir };
}

function resolveResourceFile(index, refPath) {
  if (!refPath || typeof refPath !== 'string') return null;
  const clean = normalizePath(refPath);
  if (!clean) return null;
  const lower = clean.toLowerCase();
  if (index.baseDir) {
    const joined = normalizePath(index.baseDir + clean).toLowerCase();
    if (index.byPath.has(joined)) return index.byPath.get(joined);
  }
  if (index.byPath.has(lower)) return index.byPath.get(lower);
  if (index.byRelNoUuid.has(lower)) return index.byRelNoUuid.get(lower);
  const base = clean.split('/').pop().toLowerCase();
  if (base && index.byName.has(base)) return index.byName.get(base);
  return null;
}

function mimeFromFilename(name = '') {
  const lower = String(name).toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
}

/**
 * Decodificador compacto y completo de MessagePack en JavaScript puro.
 */
export function decodeMsgPack(input, startOffset = 0) {
  const bytes =
    input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = startOffset | 0;

  function readStr(len) {
    if (pos + len > bytes.byteLength) {
      throw new Error('PrismaLoader: cadena MessagePack truncada.');
    }
    const s = textDecoder.decode(bytes.subarray(pos, pos + len));
    pos += len;
    return s;
  }

  function readBin(len) {
    if (pos + len > bytes.byteLength) {
      throw new Error('PrismaLoader: bloque binario MessagePack truncado.');
    }
    const slice = bytes.slice(pos, pos + len);
    pos += len;
    return slice;
  }

  function readArray(len) {
    const arr = new Array(len);
    for (let i = 0; i < len; i++) arr[i] = readValue();
    return arr;
  }

  function readMap(len) {
    const obj = {};
    for (let i = 0; i < len; i++) {
      const k = readValue();
      const v = readValue();
      obj[String(k)] = v;
    }
    return obj;
  }

  function readValue() {
    if (pos >= bytes.byteLength) {
      throw new Error('PrismaLoader: fin inesperado de datos MessagePack.');
    }
    const b = bytes[pos++];

    if (b <= 0x7f) return b;
    if (b >= 0xe0) return b - 256;
    if ((b & 0xf0) === 0x80) return readMap(b & 0x0f);
    if ((b & 0xf0) === 0x90) return readArray(b & 0x0f);
    if ((b & 0xe0) === 0xa0) return readStr(b & 0x1f);

    switch (b) {
      case 0xc0: return null;
      case 0xc1: throw new Error('PrismaLoader: etiqueta MessagePack inválida (0xc1).');
      case 0xc2: return false;
      case 0xc3: return true;
      case 0xc4: return readBin(bytes[pos++]);
      case 0xc5: { const l = dv.getUint16(pos, false); pos += 2; return readBin(l); }
      case 0xc6: { const l = dv.getUint32(pos, false); pos += 4; return readBin(l); }
      case 0xc7: { const l = bytes[pos++]; pos += 1; return readBin(l); }
      case 0xc8: { const l = dv.getUint16(pos, false); pos += 2; pos += 1; return readBin(l); }
      case 0xc9: { const l = dv.getUint32(pos, false); pos += 4; pos += 1; return readBin(l); }
      case 0xca: { const v = dv.getFloat32(pos, false); pos += 4; return v; }
      case 0xcb: { const v = dv.getFloat64(pos, false); pos += 8; return v; }
      case 0xcc: return bytes[pos++];
      case 0xcd: { const v = dv.getUint16(pos, false); pos += 2; return v; }
      case 0xce: { const v = dv.getUint32(pos, false); pos += 4; return v; }
      case 0xcf: { const v = Number(dv.getBigUint64(pos, false)); pos += 8; return v; }
      case 0xd0: { const v = dv.getInt8(pos); pos += 1; return v; }
      case 0xd1: { const v = dv.getInt16(pos, false); pos += 2; return v; }
      case 0xd2: { const v = dv.getInt32(pos, false); pos += 4; return v; }
      case 0xd3: { const v = Number(dv.getBigInt64(pos, false)); pos += 8; return v; }
      case 0xd4: pos += 2; return null;
      case 0xd5: pos += 3; return null;
      case 0xd6: pos += 5; return null;
      case 0xd7: pos += 9; return null;
      case 0xd8: pos += 17; return null;
      case 0xd9: return readStr(bytes[pos++]);
      case 0xda: { const l = dv.getUint16(pos, false); pos += 2; return readStr(l); }
      case 0xdb: { const l = dv.getUint32(pos, false); pos += 4; return readStr(l); }
      case 0xdc: { const l = dv.getUint16(pos, false); pos += 2; return readArray(l); }
      case 0xdd: { const l = dv.getUint32(pos, false); pos += 4; return readArray(l); }
      case 0xde: { const l = dv.getUint16(pos, false); pos += 2; return readMap(l); }
      case 0xdf: { const l = dv.getUint32(pos, false); pos += 4; return readMap(l); }
      default:
        throw new Error(`PrismaLoader: etiqueta MessagePack no soportada (0x${b.toString(16)}).`);
    }
  }

  const value = readValue();
  return { value, bytesRead: pos };
}

function decodePrismaBinaryRecord(bufferOrBytes) {
  const bytes =
    bufferOrBytes instanceof Uint8Array
      ? bufferOrBytes
      : new Uint8Array(bufferOrBytes);
  if (!bytes.byteLength) {
    throw new Error('PrismaLoader: archivo vacío.');
  }

  // Fallback si algún archivo viene en JSON plano
  if (bytes[0] === 0x7b || bytes[0] === 0x5b) {
    try {
      return JSON.parse(textDecoder.decode(bytes));
    } catch (_) {
      /* continuar con decodificación binaria */
    }
  }

  const offsets =
    bytes.byteLength >= 4 && bytes[0] === 0x14 && bytes[1] === 0xd3 && bytes[2] === 0x82
      ? [4, 0]
      : [0, 4];

  let lastErr = null;
  for (const off of offsets) {
    if (off >= bytes.byteLength) continue;
    try {
      const { value, bytesRead } = decodeMsgPack(bytes, off);
      if (bytesRead === bytes.byteLength || off === 4) {
        return value;
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('PrismaLoader: no se pudo decodificar el formato Prisma 3D.');
}

function parsePrismaValue(raw, typeHint = '') {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        return JSON.parse(trimmed);
      } catch (_) {
        return raw;
      }
    }
    if (typeHint === 'Boolean' || trimmed === 'True' || trimmed === 'False') {
      if (trimmed === 'True' || trimmed === 'true') return true;
      if (trimmed === 'False' || trimmed === 'false') return false;
    }
    if (typeHint === 'Single' || typeHint === 'Double' || typeHint === 'Int32' || typeHint === 'Int64') {
      const n = Number(trimmed);
      if (Number.isFinite(n)) return n;
    }
  }
  return raw;
}

function extractPropsMap(propsList) {
  const out = {};
  if (!Array.isArray(propsList)) return out;
  for (const entry of propsList) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const key = String(entry[0]);
    const typeHint = entry.length >= 3 ? String(entry[2] || '') : '';
    out[key] = parsePrismaValue(entry[1], typeHint);
  }
  return out;
}

// Unity Quaternion.Euler(x, y, z): orden Z -> X -> Y (R = Ry * Rx * Rz).
function unityEulerDegToQuat(dx = 0, dy = 0, dz = 0, target = new Quat()) {
  const rx = (Number(dx) || 0) * DEG2RAD * 0.5;
  const ry = (Number(dy) || 0) * DEG2RAD * 0.5;
  const rz = (Number(dz) || 0) * DEG2RAD * 0.5;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  // qY * qX * qZ
  const x = cy * sx * cz + sy * cx * sz;
  const y = sy * cx * cz - cy * sx * sz;
  const z = cy * cx * sz - sy * sx * cz;
  const w = cy * cx * cz + sy * sx * sz;
  return target.set(x, y, z, w).normalize();
}

function makeFlatXZPlaneGeometry(w = 1, h = 1, ws = 1, hs = 1) {
  const geo = new PlaneGeometry(w, h, ws, hs);
  const pos = geo.attributes.position?.array;
  const nor = geo.attributes.normal?.array;
  if (pos) {
    for (let i = 0; i < pos.length; i += 3) {
      const y = pos[i + 1];
      const z = pos[i + 2];
      pos[i + 1] = z;
      pos[i + 2] = -y;
    }
  }
  if (nor) {
    for (let i = 0; i < nor.length; i += 3) {
      const y = nor[i + 1];
      const z = nor[i + 2];
      nor[i + 1] = z;
      nor[i + 2] = -y;
    }
  }
  return geo;
}

function buildCustomMeshGeometry(props) {
  const rawVerts = props.vertices || props.Vertices || props.positions || props.Positions;
  const rawIndices = props.triangles || props.Triangles || props.indices || props.Indices || props.faces || props.Faces;
  if (!Array.isArray(rawVerts) && !ArrayBuffer.isView(rawVerts)) return null;

  const pos = [];
  if (rawVerts.length > 0 && typeof rawVerts[0] === 'object' && rawVerts[0] !== null) {
    for (const v of rawVerts) {
      pos.push(Number(v.x) || 0, Number(v.y) || 0, Number(v.z) || 0);
    }
  } else {
    for (let i = 0; i < rawVerts.length; i++) pos.push(Number(rawVerts[i]) || 0);
  }
  if (pos.length < 9) return null;

  const geo = new Geometry();
  geo.setAttribute('position', new Float32Array(pos), 3);

  const rawUvs = props.uv || props.uvs || props.UV || props.UVs;
  if (Array.isArray(rawUvs) && rawUvs.length > 0) {
    const uvs = [];
    if (typeof rawUvs[0] === 'object' && rawUvs[0] !== null) {
      for (const t of rawUvs) uvs.push(Number(t.x ?? t.u) || 0, Number(t.y ?? t.v) || 0);
    } else {
      for (let i = 0; i < rawUvs.length; i++) uvs.push(Number(rawUvs[i]) || 0);
    }
    if (uvs.length / 2 === pos.length / 3) {
      geo.setAttribute('uv', new Float32Array(uvs), 2);
    }
  }

  if (Array.isArray(rawIndices) || ArrayBuffer.isView(rawIndices)) {
    const idx = [];
    for (let i = 0; i < rawIndices.length; i++) {
      const entry = rawIndices[i];
      if (Array.isArray(entry)) {
        for (let k = 1; k + 1 < entry.length; k++) {
          idx.push(entry[0] | 0, entry[k] | 0, entry[k + 1] | 0);
        }
      } else {
        idx.push(entry | 0);
      }
    }
    if (idx.length >= 3) geo.setIndex(idx);
  }

  const rawNormals = props.normals || props.Normals;
  if (Array.isArray(rawNormals) && rawNormals.length > 0) {
    const nor = [];
    if (typeof rawNormals[0] === 'object' && rawNormals[0] !== null) {
      for (const n of rawNormals) nor.push(Number(n.x) || 0, Number(n.y) || 0, Number(n.z) || 0);
    } else {
      for (let i = 0; i < rawNormals.length; i++) nor.push(Number(rawNormals[i]) || 0);
    }
    if (nor.length === pos.length) {
      geo.setAttribute('normal', new Float32Array(nor), 3);
    } else {
      geo.computeNormals();
    }
  } else {
    geo.computeNormals();
  }
  return geo;
}

function buildPrismaGeometry(componentsMap) {
  for (const [compName, props] of componentsMap.entries()) {
    const lower = compName.toLowerCase();
    if (lower.includes('primitivebox') || lower === 'box') {
      const seg = props.Segments || props.segments || {};
      return new BoxGeometry(
        Number(props.Width ?? props.width) || 1,
        Number(props.Height ?? props.height) || 1,
        Number(props.Depth ?? props.depth) || 1,
        Math.max(1, Math.round(Number(seg.x) || 1)),
        Math.max(1, Math.round(Number(seg.y) || 1)),
        Math.max(1, Math.round(Number(seg.z) || 1))
      );
    }
    if (lower.includes('primitivesphere') || lower === 'sphere') {
      const seg = props.Segments || props.segments || {};
      const r = Number(props.Radius ?? props.radius) || 0.5;
      const ws = Math.max(8, Math.round(Number(seg.x ?? props.LongitudeSegments) || 24));
      const hs = Math.max(6, Math.round(Number(seg.y ?? props.LatitudeSegments) || 16));
      return new SphereGeometry(r, ws, hs);
    }
    if (lower.includes('primitiveplane') || lower === 'plane') {
      const seg = props.Segments || props.segments || {};
      const w = Number(props.Width ?? props.width) || 1;
      const d = Number(props.Height ?? props.Depth ?? props.depth ?? props.height) || 1;
      return makeFlatXZPlaneGeometry(
        w,
        d,
        Math.max(1, Math.round(Number(seg.x) || 1)),
        Math.max(1, Math.round(Number(seg.y ?? seg.z) || 1))
      );
    }
    if (lower.includes('primitivecylinder') || lower === 'cylinder') {
      const seg = props.Segments || props.segments || {};
      const rt = Number(props.RadiusTop ?? props.Radius ?? props.radius) || 0.5;
      const rb = Number(props.RadiusBottom ?? props.Radius ?? props.radius) || 0.5;
      const h = Number(props.Height ?? props.height) || 1;
      return new CylinderGeometry(
        rt,
        rb,
        h,
        Math.max(6, Math.round(Number(seg.x) || 24)),
        Math.max(1, Math.round(Number(seg.y) || 1))
      );
    }
    if (lower.includes('primitivecone') || lower === 'cone') {
      const seg = props.Segments || props.segments || {};
      const r = Number(props.Radius ?? props.radius) || 0.5;
      const h = Number(props.Height ?? props.height) || 1;
      return new ConeGeometry(
        r,
        h,
        Math.max(6, Math.round(Number(seg.x) || 24)),
        Math.max(1, Math.round(Number(seg.y) || 1))
      );
    }
    if (lower.includes('primitivecapsule') || lower === 'capsule') {
      const r = Number(props.Radius ?? props.radius) || 0.5;
      const len = Number(props.Height ?? props.Length ?? props.length) || 1;
      return new CapsuleGeometry(r, len, 8, 20);
    }
    if (lower.includes('primitivetorus') || lower === 'torus') {
      const r = Number(props.Radius ?? props.MajorRadius) || 0.5;
      const tube = Number(props.TubeRadius ?? props.MinorRadius) || 0.18;
      return new TorusGeometry(r, tube, 16, 28);
    }
    if (lower.includes('primitivepyramid') || lower === 'pyramid') {
      const r = Number(props.Radius ?? props.Width) || 0.5;
      const h = Number(props.Height ?? props.height) || 1;
      return new PyramidGeometry(r, h, 4);
    }
    if (lower.includes('mesh') && !lower.includes('meshrenderer')) {
      const custom = buildCustomMeshGeometry(props);
      if (custom) return custom;
    }
  }
  return null;
}

function evalAnimationCurve(curve, time) {
  if (!Array.isArray(curve) || !Array.isArray(curve[0]) || !curve[0].length) return 0;
  const kfs = curve[0];
  if (kfs.length === 1 || time <= kfs[0][0]) return Number(kfs[0][1]) || 0;
  const last = kfs[kfs.length - 1];
  if (time >= last[0]) return Number(last[1]) || 0;

  for (let i = 0; i + 1 < kfs.length; i++) {
    const k0 = kfs[i];
    const k1 = kfs[i + 1];
    const t0 = Number(k0[0]) || 0;
    const t1 = Number(k1[0]) || 0;
    if (time <= t1) {
      const dt = t1 - t0;
      if (dt <= 1e-7) return Number(k1[1]) || 0;
      const u = (time - t0) / dt;
      const v0 = Number(k0[1]) || 0;
      const v1 = Number(k1[1]) || 0;
      const outTan = Number(k0[3]);
      const inTan = Number(k1[2]);
      if (Number.isFinite(outTan) && Number.isFinite(inTan)) {
        const u2 = u * u;
        const u3 = u2 * u;
        const h00 = 2 * u3 - 3 * u2 + 1;
        const h10 = u3 - 2 * u2 + u;
        const h01 = -2 * u3 + 3 * u2;
        const h11 = u3 - u2;
        return h00 * v0 + h10 * dt * outTan + h01 * v1 + h11 * dt * inTan;
      }
      return v0 + (v1 - v0) * u;
    }
  }
  return Number(last[1]) || 0;
}

function collectCurveTimes(curves = []) {
  const raw = [];
  for (const curve of curves) {
    const kfs = Array.isArray(curve) && Array.isArray(curve[0]) ? curve[0] : [];
    for (const kf of kfs) {
      if (Array.isArray(kf) && Number.isFinite(Number(kf[0]))) {
        raw.push(Math.max(0, Number(kf[0])));
      }
    }
  }
  raw.sort((a, b) => a - b);
  const uniq = [];
  for (const t of raw) {
    if (!uniq.length || Math.abs(t - uniq[uniq.length - 1]) > 1e-5) {
      uniq.push(t);
    }
  }
  return uniq;
}

async function loadTextureFromFile(file, opts = {}) {
  if (!file) return null;
  const texOpts = {
    flipY: true,
    colorSpace: opts.colorSpace || 'srgb',
    minFilter: opts.minFilter || 'linear-mipmap',
    magFilter: opts.magFilter || 'linear',
    wrapS: opts.wrapS || 'repeat',
    wrapT: opts.wrapT || 'repeat',
    userData: {
      customName: file.name || opts.sourcePath || 'textura',
      sourcePath: opts.sourcePath || file.relativePath || file.name || '',
    },
  };

  let image = null;
  if (typeof Blob === 'function' && (typeof createImageBitmap === 'function' || typeof Image === 'function')) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const blob = new Blob([bytes], { type: mimeFromFilename(file.name) });
    if (typeof createImageBitmap === 'function') {
      try {
        image = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      } catch (_) {
        image = await createImageBitmap(blob);
      }
    } else if (typeof Image === 'function' && typeof URL?.createObjectURL === 'function') {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      try {
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = url;
        });
        image = img;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  }

  const tex = new Texture(image, texOpts);
  tex.name = file.name || opts.sourcePath || '';
  if (image) tex.needsUpdate = true;
  return tex;
}

/**
 * Cargador nativo de proyectos de Prisma 3D (`.prisma`, `.prisma3d`, `.proj`).
 * Devuelve `{ scene, animations, meta, project }` compatible con el flujo de `GLTFLoader`.
 */
export class PrismaLoader {
  constructor(opts = {}) {
    this.autoScale = typeof opts.autoScale === 'object' ? opts.autoScale.enabled !== false : !!opts.autoScale;
    this.autoScaleOptions = {
      ...(typeof opts.autoScale === 'object' && opts.autoScale ? opts.autoScale : {}),
      ...(opts.autoScaleOptions || {}),
      ...(opts.scene ? { scene: opts.scene } : {}),
      ...(opts.targetSize !== undefined ? { targetSize: opts.targetSize } : {}),
    };
  }

  async load(url, opts = {}) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`PrismaLoader: no se pudo cargar ${url} (${res.status})`);
    const buffer = await res.arrayBuffer();
    return this.parse(buffer, [], opts);
  }

  async loadFile(file, extraFiles = [], opts = {}) {
    if (!file) throw new Error('PrismaLoader: no se proporcionó archivo.');
    if (/\.(prisma|prisma3d|zip)$/i.test(file.name)) {
      return this.loadArchive(file, extraFiles, opts);
    }
    const resources = buildResourceIndex([file, ...extraFiles], file);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const projData = decodePrismaBinaryRecord(bytes);
    return this._buildFromDecoded(projData, resources, file.name, opts);
  }

  async loadArchive(fileOrBuffer, extraFiles = [], opts = {}) {
    const { ZipLoader } = await import('./ZipLoader.js');
    const zl = new ZipLoader();
    const extracted =
      fileOrBuffer instanceof ArrayBuffer || ArrayBuffer.isView(fileOrBuffer)
        ? await zl.parse(fileOrBuffer)
        : await zl.loadFile(fileOrBuffer);

    const allFiles = [...extracted, ...extraFiles];
    const projFile =
      allFiles.find((f) => /(^|\/)project\.proj$/i.test(f.relativePath || f.name)) ||
      allFiles.find((f) => /\.proj$/i.test(f.name));
    if (!projFile) {
      throw new Error('PrismaLoader: el paquete .prisma no contiene ningún archivo .proj.');
    }
    const resources = buildResourceIndex(allFiles, projFile);
    const bytes = new Uint8Array(await projFile.arrayBuffer());
    const projData = decodePrismaBinaryRecord(bytes);
    const fallbackName =
      typeof fileOrBuffer?.name === 'string'
        ? fileOrBuffer.name.replace(/\.(prisma3d|prisma|zip)$/i, '')
        : 'Proyecto Prisma 3D';
    return this._buildFromDecoded(projData, resources, fallbackName, opts);
  }

  async parse(data, extraFiles = [], opts = {}) {
    const bytes =
      data instanceof Uint8Array
        ? data
        : data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : null;
    if (!bytes) {
      throw new Error('PrismaLoader: se esperaba un ArrayBuffer o Uint8Array.');
    }
    // Si es un archivo .prisma/.zip (firma PK\x03\x04 o 0x60K\x03\x04)
    if (bytes.byteLength >= 4 && (bytes[0] === 0x50 || bytes[0] === 0x60) && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
      return this.loadArchive(bytes, extraFiles, opts);
    }
    const projData = decodePrismaBinaryRecord(bytes);
    const resources = buildResourceIndex(extraFiles, null);
    return this._buildFromDecoded(projData, resources, opts.name || 'Proyecto Prisma 3D', opts);
  }

  async _buildFromDecoded(projData, resources, fallbackName = 'Proyecto Prisma 3D', opts = {}) {
    if (!Array.isArray(projData) || projData.length < 2) {
      throw new Error('PrismaLoader: estructura de proyecto .proj inválida.');
    }

    let meta = null;
    const metaFile =
      resolveResourceFile(resources, '.meta') ||
      Array.from(resources.byName.values()).find((f) => f.name === '.meta');
    if (metaFile) {
      try {
        meta = JSON.parse(await metaFile.text());
      } catch (_) {
        meta = null;
      }
    }

    const sceneSettings = Array.isArray(projData[0]) ? projData[0] : [];
    const rawObjects = Array.isArray(projData[1]) ? projData[1] : [];
    const rawMaterials = Array.isArray(projData[2]) ? projData[2] : [];
    const rawAnimRefs = Array.isArray(projData[3]) ? projData[3] : [];

    // Cargar texturas únicas y materiales
    const textureCache = new Map();
    const resolveTexture = async (texPath, colorSpace, pixelBlending) => {
      if (!texPath || typeof texPath !== 'string') return null;
      const cacheKey = `${texPath}|${colorSpace}|${pixelBlending ? 1 : 0}`;
      if (textureCache.has(cacheKey)) return textureCache.get(cacheKey);
      const texFile = resolveResourceFile(resources, texPath);
      if (!texFile) {
        textureCache.set(cacheKey, null);
        return null;
      }
      const tex = await loadTextureFromFile(texFile, {
        colorSpace,
        sourcePath: texPath,
        minFilter: pixelBlending ? 'linear-mipmap' : 'nearest',
        magFilter: pixelBlending ? 'linear' : 'nearest',
      });
      textureCache.set(cacheKey, tex);
      return tex;
    };

    const materialsById = new Map();
    for (const matEntry of rawMaterials) {
      if (!Array.isArray(matEntry) || typeof matEntry[0] !== 'string') continue;
      const matId = matEntry[0];
      const matName = String(matEntry[1] || 'Material');
      const props = extractPropsMap(matEntry[2]);

      const col = props.color || {};
      const r = Number.isFinite(Number(col.r)) ? Number(col.r) : 1;
      const g = Number.isFinite(Number(col.g)) ? Number(col.g) : 1;
      const b = Number.isFinite(Number(col.b)) ? Number(col.b) : 1;
      const colorAlpha = Number.isFinite(Number(col.a)) ? Number(col.a) : 1;
      const alphaProp = Number.isFinite(Number(props.alpha)) ? Number(props.alpha) : 1;
      const opacity = Math.max(0, Math.min(1, colorAlpha * alphaProp));

      const glossiness = Math.max(0, Math.min(1, Number(props.glossiness) || 0));
      const specular = Math.max(0, Math.min(1, Number(props.specular) || 0));
      const pixelBlending = props.pixelBlending !== false;

      const mat = new StandardMaterial({
        name: matName,
        color: new Color(r, g, b),
        opacity,
        transparent: opacity < 0.999,
        roughness: Math.max(0.08, 1 - glossiness * 0.88),
        metalness: 0,
        specular: specular > 0 ? specular : 0.25,
        shininess: Math.round(8 + glossiness * 90),
      });
      mat.name = matName;

      const cullMode = String(props.cullMode || 'Back');
      if (cullMode === 'Off') mat.side = 'double';
      else if (cullMode === 'Front') mat.side = 'back';
      else mat.side = 'front';

      if (typeof props.texture === 'string') {
        mat.map = await resolveTexture(props.texture, 'srgb', pixelBlending);
      }
      if (typeof props.normalMap === 'string') {
        mat.normalMap = await resolveTexture(props.normalMap, 'linear', pixelBlending);
      }

      materialsById.set(matId, mat);
    }

    const defaultMaterial = new StandardMaterial({
      name: 'Default',
      color: 0xcbd5e1,
      roughness: 0.65,
      shininess: 24,
    });

    // Construir jerarquía de objetos
    const objectsById = new Map();
    const pendingChildren = [];
    const root = new Object3D();
    root.name = String(meta?.projectName || fallbackName || 'Proyecto Prisma 3D').trim() || 'Proyecto Prisma 3D';
    root.userData.prismaProject = {
      settings: sceneSettings,
      meta,
    };

    const buildObject = (objEntry, parentNode = root) => {
      if (!Array.isArray(objEntry) || typeof objEntry[0] !== 'string') return null;
      const objId = objEntry[0];
      const objName = String(objEntry[1] || 'Objeto');
      const rawComponents = Array.isArray(objEntry[2]) ? objEntry[2] : [];
      const rawChildren = objEntry[3];
      const visible = objEntry[4] !== false;
      const explicitParentId = typeof objEntry[5] === 'string' ? objEntry[5] : null;

      const compMap = new Map();
      for (const comp of rawComponents) {
        if (!Array.isArray(comp) || typeof comp[0] !== 'string') continue;
        compMap.set(comp[0], extractPropsMap(comp[1]));
      }

      const geometry = buildPrismaGeometry(compMap);
      const meshRenderer = compMap.get('PMeshRenderer');
      const lightProps = compMap.get('PLight') || compMap.get('Light');
      const camProps = compMap.get('PCamera') || compMap.get('Camera');
      const isBone = compMap.has('PBone') || compMap.has('Bone');

      let node;
      if (geometry) {
        const matIds = Array.isArray(meshRenderer?.materials?.ids) ? meshRenderer.materials.ids : [];
        let mat = defaultMaterial;
        for (const id of matIds) {
          if (materialsById.has(id)) {
            mat = materialsById.get(id);
            break;
          }
        }
        node = new Mesh(geometry, mat);
        node.castShadow = true;
        node.receiveShadow = true;
      } else if (lightProps) {
        const col = lightProps.color || {};
        const hex = new Color(
          Number.isFinite(Number(col.r)) ? Number(col.r) : 1,
          Number.isFinite(Number(col.g)) ? Number(col.g) : 1,
          Number.isFinite(Number(col.b)) ? Number(col.b) : 1
        );
        const intensity = Number(lightProps.intensity) || 1;
        const lType = String(lightProps.type || 'Point').toLowerCase();
        if (lType.includes('dir') || lType.includes('sun')) {
          node = new DirectionalLight(hex, intensity);
        } else if (lType.includes('spot')) {
          node = new SpotLight(hex, intensity, Number(lightProps.range) || 16);
        } else {
          node = new PointLight(hex, intensity, Number(lightProps.range) || 14);
        }
      } else if (camProps) {
        node = new PerspectiveCamera(Number(camProps.fov || camProps.fieldOfView) || 50, 16 / 9, 0.05, 800);
      } else if (isBone) {
        node = new Bone();
      } else {
        node = new Object3D();
        node.isGroup = true;
      }

      node.name = objName;
      node.visible = visible;
      node.userData.prismaId = objId;

      const tr = compMap.get('PTransform') || compMap.get('Transform');
      if (tr) {
        const lp = tr.localPosition;
        if (lp && typeof lp === 'object') {
          node.position.set(Number(lp.x) || 0, Number(lp.y) || 0, Number(lp.z) || 0);
        }
        const lr = tr.localRotation;
        const le = tr.localEulerAnglesHint || tr.localEulerAngles;
        if (lr && typeof lr === 'object' && lr.w !== undefined) {
          node.quaternion.set(Number(lr.x) || 0, Number(lr.y) || 0, Number(lr.z) || 0, Number(lr.w) ?? 1).normalize();
        } else if (le && typeof le === 'object') {
          unityEulerDegToQuat(le.x, le.y, le.z, node.quaternion);
        }
        const ls = tr.localScale;
        if (ls && typeof ls === 'object') {
          node.scale.set(
            Number(ls.x) !== 0 ? Number(ls.x) || 1 : 0,
            Number(ls.y) !== 0 ? Number(ls.y) || 1 : 0,
            Number(ls.z) !== 0 ? Number(ls.z) || 1 : 0
          );
        }
      }

      objectsById.set(objId, node);
      if (explicitParentId) {
        pendingChildren.push({ node, parentId: explicitParentId });
      } else {
        parentNode.add(node);
      }

      if (Array.isArray(rawChildren)) {
        for (const child of rawChildren) {
          if (Array.isArray(child) && typeof child[0] === 'string') {
            buildObject(child, node);
          } else if (typeof child === 'string') {
            pendingChildren.push({ childId: child, parentNode: node });
          }
        }
      }
      return node;
    };

    for (const objEntry of rawObjects) {
      buildObject(objEntry, root);
    }

    for (const rel of pendingChildren) {
      if (rel.node && rel.parentId) {
        const targetParent = objectsById.get(rel.parentId) || root;
        targetParent.add(rel.node);
      } else if (rel.childId && rel.parentNode) {
        const childNode = objectsById.get(rel.childId);
        if (childNode) rel.parentNode.add(childNode);
      }
    }

    root.updateMatrixWorld(true);

    // Cargar animaciones desde archivos clip/<id>.pclip
    const clipsById = new Map();
    const allFiles = [
      ...Array.from(resources.byPath.values()),
      ...Array.from(resources.byName.values()),
    ];
    const seenClipFiles = new Set();

    for (const f of allFiles) {
      if (!f || seenClipFiles.has(f) || !/\.pclip$/i.test(f.name || f.relativePath || '')) continue;
      seenClipFiles.add(f);
      try {
        const clipBytes = new Uint8Array(await f.arrayBuffer());
        const decoded = decodePrismaBinaryRecord(clipBytes);
        if (Array.isArray(decoded) && typeof decoded[0] === 'string' && decoded[2] && typeof decoded[2] === 'object') {
          clipsById.set(decoded[0], decoded);
        }
      } catch (_) {
        /* ignorar clip corrupto */
      }
    }

    const animations = [];
    const clipOrder = [];
    for (const animCtrl of rawAnimRefs) {
      if (!Array.isArray(animCtrl) || !Array.isArray(animCtrl[1])) continue;
      for (const clipMeta of animCtrl[1]) {
        if (Array.isArray(clipMeta) && typeof clipMeta[0] === 'string' && !clipOrder.includes(clipMeta[0])) {
          clipOrder.push(clipMeta[0]);
        }
      }
    }
    for (const cid of clipsById.keys()) {
      if (!clipOrder.includes(cid)) clipOrder.push(cid);
    }

    for (const cid of clipOrder) {
      const rawClip = clipsById.get(cid);
      if (!rawClip) continue;
      const clipName = String(rawClip[1] || 'Animación');
      const trackMap = rawClip[2] || {};
      const explicitDuration = Number(rawClip[3]);
      const clip = new AnimationClip(clipName, Number.isFinite(explicitDuration) && explicitDuration > 0 ? explicitDuration : -1);

      for (const [trackKey, trackPayload] of Object.entries(trackMap)) {
        if (!Array.isArray(trackPayload) || !Array.isArray(trackPayload[0])) continue;
        const slashIdx = trackKey.indexOf('/');
        if (slashIdx < 0) continue;
        const targetId = trackKey.slice(0, slashIdx);
        const propPath = trackKey.slice(slashIdx + 1);
        const targetNode = objectsById.get(targetId);
        if (!targetNode) continue;

        const curves = trackPayload[0];
        if (!Array.isArray(curves) || curves.length < 3) continue;
        const times = collectCurveTimes(curves);
        if (!times.length) continue;

        const targetPrefix = targetNode.name || `Obj_${targetNode.id}`;

        if (propPath === 'transform.localPosition' || propPath === 'transform.position') {
          const vals = new Float32Array(times.length * 3);
          for (let i = 0; i < times.length; i++) {
            const t = times[i];
            vals[i * 3] = evalAnimationCurve(curves[0], t);
            vals[i * 3 + 1] = evalAnimationCurve(curves[1], t);
            vals[i * 3 + 2] = evalAnimationCurve(curves[2], t);
          }
          const track = new VectorKeyframeTrack(`${targetPrefix}.position`, times, vals, 'linear');
          track.target = targetNode;
          track.property = 'position';
          clip.addTrack(track);
        } else if (propPath === 'transform.localScale' || propPath === 'transform.scale') {
          const vals = new Float32Array(times.length * 3);
          for (let i = 0; i < times.length; i++) {
            const t = times[i];
            vals[i * 3] = evalAnimationCurve(curves[0], t);
            vals[i * 3 + 1] = evalAnimationCurve(curves[1], t);
            vals[i * 3 + 2] = evalAnimationCurve(curves[2], t);
          }
          const track = new VectorKeyframeTrack(`${targetPrefix}.scale`, times, vals, 'linear');
          track.target = targetNode;
          track.property = 'scale';
          clip.addTrack(track);
        } else if (propPath === 'transform.localEulerAnglesHint' || propPath === 'transform.localEulerAngles') {
          const vals = new Float32Array(times.length * 4);
          const q = new Quat();
          let prevX = 0, prevY = 0, prevZ = 0, prevW = 1;
          for (let i = 0; i < times.length; i++) {
            const t = times[i];
            unityEulerDegToQuat(
              evalAnimationCurve(curves[0], t),
              evalAnimationCurve(curves[1], t),
              evalAnimationCurve(curves[2], t),
              q
            );
            if (i > 0 && q.x * prevX + q.y * prevY + q.z * prevZ + q.w * prevW < 0) {
              q.set(-q.x, -q.y, -q.z, -q.w);
            }
            vals[i * 4] = q.x;
            vals[i * 4 + 1] = q.y;
            vals[i * 4 + 2] = q.z;
            vals[i * 4 + 3] = q.w;
            prevX = q.x; prevY = q.y; prevZ = q.z; prevW = q.w;
          }
          const track = new QuaternionKeyframeTrack(`${targetPrefix}.quaternion`, times, vals, 'linear');
          track.target = targetNode;
          track.property = 'quaternion';
          clip.addTrack(track);
        }
      }

      if (clip.tracks.length > 0) {
        animations.push(clip);
      }
    }

    const result = { scene: root, animations, meta, project: projData };
    const scaleOpt = opts.autoScale !== undefined ? opts.autoScale : this.autoScale;
    const scaleEnabled = typeof scaleOpt === 'object' ? scaleOpt.enabled !== false : !!scaleOpt;
    if (scaleEnabled) {
      const merged = {
        ...this.autoScaleOptions,
        ...(typeof scaleOpt === 'object' && scaleOpt ? scaleOpt : {}),
        ...opts,
      };
      result.autoScale = autoScaleObject(result.scene, merged);
      result.bounds = computeExactBounds(result.scene);
    }
    return result;
  }
}
