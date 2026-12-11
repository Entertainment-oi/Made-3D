// Importador de proyectos de Prisma 3D (.prisma, .prisma3d y .proj/.pclip/.pobject/.meta).
import { Object3D } from '../core/Object3D.js';
import { Mesh } from '../objects/Mesh.js';
import { SkinnedMesh } from '../objects/SkinnedMesh.js';
import { Skeleton } from '../objects/Skeleton.js';
import { Bone } from '../objects/Bone.js';
import { Geometry } from '../geometry/Geometry.js';
import { TextGeometry } from '../geometry/TextGeometry.js';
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
import { Vec3 } from '../math/Vec3.js';
import { Quat } from '../math/Quat.js';
import { Mat4 } from '../math/Mat4.js';
import { Color } from '../math/Color.js';
import {
  AnimationClip,
  VectorKeyframeTrack,
  QuaternionKeyframeTrack,
  NumberKeyframeTrack,
  ColorKeyframeTrack,
  BooleanKeyframeTrack,
} from '../animation/AnimationClip.js';
import { createTwoBoneChainData } from '../objects/rigging/ikSolver.js';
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
  geo.ensureOutwardWinding({ hadExplicitNormals: Boolean(Array.isArray(rawNormals) && rawNormals.length > 0 && geo.attributes.normal) });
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
    if (
      lower === 'ptext' ||
      lower === 'text' ||
      lower === 'text3d' ||
      lower === 'textmesh' ||
      lower.includes('ptext') ||
      lower.includes('text3d') ||
      lower.includes('textmesh')
    ) {
      const textStr = String(props.Text ?? props.text ?? props.Value ?? props.value ?? 'Texto');
      const size = Math.max(0.05, Number(props.Size ?? props.size ?? props.FontSize ?? props.fontSize) || 0.72);
      const depth = Math.max(0.01, Number(props.Depth ?? props.depth ?? props.Extrude ?? props.extrude ?? props.Thickness ?? props.thickness) || 0.16);
      const align = String(props.Align ?? props.align ?? 'center').toLowerCase();
      return new TextGeometry(textStr, {
        size,
        depth,
        align: align === 'left' || align === 'right' ? align : 'center',
        letterSpacing: Number(props.LetterSpacing ?? props.letterSpacing) || 0,
        lineHeight: Number(props.LineHeight ?? props.lineHeight) || 1.18,
      });
    }
    if (lower.includes('mesh') && !lower.includes('meshrenderer')) {
      const custom = buildCustomMeshGeometry(props);
      if (custom) return custom;
    }
  }
  return null;
}

function buildPMeshParts(pmesh, meshRenderer, materialsById, defaultMaterial) {
  if (!Array.isArray(pmesh) || pmesh.length < 9) return null;

  const faceMatIdx = Array.isArray(pmesh[1]) ? pmesh[1] : [];
  const faceCornerCounts = Array.isArray(pmesh[2]) ? pmesh[2] : [];
  const faceNormals = Array.isArray(pmesh[3]) ? pmesh[3] : [];
  const cornerVertIdx = Array.isArray(pmesh[4]) ? pmesh[4] : [];
  const cornerUVs = Array.isArray(pmesh[5]) ? pmesh[5] : [];
  const faceTris = Array.isArray(pmesh[7]) ? pmesh[7] : [];
  const rawVerts = Array.isArray(pmesh[8]) ? pmesh[8] : [];
  const rawBoneWeights = Array.isArray(pmesh[9]) ? pmesh[9] : null;
  const rawBindposes = Array.isArray(pmesh[10]) ? pmesh[10] : null;

  const faceCount = faceCornerCounts.length;
  const vertCount = rawVerts.length;
  if (!faceCount || !vertCount || !cornerVertIdx.length || !faceTris.length) return null;

  const matIds = Array.isArray(meshRenderer?.materials?.ids) ? meshRenderer.materials.ids : [];
  const isSkinned = Boolean(
    (meshRenderer?.isSkinned || rawBindposes?.length) &&
      Array.isArray(rawBoneWeights) &&
      rawBoneWeights.length >= vertCount
  );
  const skinBoneCount = Array.isArray(meshRenderer?.skinBones?.ids)
    ? meshRenderer.skinBones.ids.length
    : (rawBindposes?.length || 0);

  const breakDeg = Number(meshRenderer?.normalBreakAngle ?? 30);
  const clampedDeg = Number.isFinite(breakDeg) ? Math.max(0, Math.min(180, breakDeg)) : 30;
  const cosThresh = Math.cos(clampedDeg * DEG2RAD) - 1e-4;

  // Asegurar normal unitaria válida por cada cara
  const resolvedFaceNormals = new Float32Array(faceCount * 3);
  const vertIncidentFaces = Array.from({ length: vertCount }, () => []);
  const faceCornerOffsets = new Int32Array(faceCount);
  const faceTriOffsets = new Int32Array(faceCount);

  let cornerOff = 0;
  let triOff = 0;
  for (let f = 0; f < faceCount; f++) {
    const cc = faceCornerCounts[f] | 0;
    faceCornerOffsets[f] = cornerOff;
    faceTriOffsets[f] = triOff;

    const fn = faceNormals[f];
    let nx = Array.isArray(fn) ? Number(fn[0]) || 0 : 0;
    let ny = Array.isArray(fn) ? Number(fn[1]) || 0 : 0;
    let nz = Array.isArray(fn) ? Number(fn[2]) || 0 : 0;
    let nLen = Math.hypot(nx, ny, nz);

    if (nLen <= 1e-6 && cc >= 3 && cornerOff + 2 < cornerVertIdx.length) {
      const i0 = cornerVertIdx[cornerOff] | 0;
      const i1 = cornerVertIdx[cornerOff + 1] | 0;
      const i2 = cornerVertIdx[cornerOff + 2] | 0;
      const v0 = rawVerts[i0];
      const v1 = rawVerts[i1];
      const v2 = rawVerts[i2];
      if (v0 && v1 && v2) {
        const ax = (v1[0] || 0) - (v0[0] || 0);
        const ay = (v1[1] || 0) - (v0[1] || 0);
        const az = (v1[2] || 0) - (v0[2] || 0);
        const bx = (v2[0] || 0) - (v0[0] || 0);
        const by = (v2[1] || 0) - (v0[1] || 0);
        const bz = (v2[2] || 0) - (v0[2] || 0);
        nx = ay * bz - az * by;
        ny = az * bx - ax * bz;
        nz = ax * by - ay * bx;
        nLen = Math.hypot(nx, ny, nz);
      }
    }

    if (nLen > 1e-6) {
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;
    } else {
      nx = 0;
      ny = 1;
      nz = 0;
    }
    resolvedFaceNormals[f * 3] = nx;
    resolvedFaceNormals[f * 3 + 1] = ny;
    resolvedFaceNormals[f * 3 + 2] = nz;

    for (let c = 0; c < cc; c++) {
      const vi = cornerVertIdx[cornerOff + c] | 0;
      if (vi >= 0 && vi < vertCount) {
        vertIncidentFaces[vi].push(f);
      }
    }

    cornerOff += cc;
    triOff += Math.max(0, cc - 2) * 3;
  }

  // Agrupar caras por slot de material para mantener compatibilidad con 1 material por Mesh
  const facesByMatSlot = new Map();
  for (let f = 0; f < faceCount; f++) {
    const slot = Number.isInteger(faceMatIdx[f]) && faceMatIdx[f] >= 0 ? faceMatIdx[f] : 0;
    let list = facesByMatSlot.get(slot);
    if (!list) {
      list = [];
      facesByMatSlot.set(slot, list);
    }
    list.push(f);
  }

  const parts = [];
  for (const [matSlot, faceList] of facesByMatSlot.entries()) {
    const pos = [];
    const nor = [];
    const uv = [];
    const skinIdx = isSkinned ? [] : null;
    const skinWt = isSkinned ? [] : null;
    const indices = [];
    const vertCache = new Map();

    const emitCorner = (faceIdx, globalCornerIdx) => {
      const vi = cornerVertIdx[globalCornerIdx] | 0;
      if (vi < 0 || vi >= vertCount) return 0;

      const fnx = resolvedFaceNormals[faceIdx * 3];
      const fny = resolvedFaceNormals[faceIdx * 3 + 1];
      const fnz = resolvedFaceNormals[faceIdx * 3 + 2];

      let sx = 0;
      let sy = 0;
      let sz = 0;
      const inc = vertIncidentFaces[vi];
      for (let i = 0; i < inc.length; i++) {
        const of = inc[i];
        const onx = resolvedFaceNormals[of * 3];
        const ony = resolvedFaceNormals[of * 3 + 1];
        const onz = resolvedFaceNormals[of * 3 + 2];
        if (fnx * onx + fny * ony + fnz * onz >= cosThresh) {
          sx += onx;
          sy += ony;
          sz += onz;
        }
      }
      const sLen = Math.hypot(sx, sy, sz);
      if (sLen > 1e-6) {
        sx /= sLen;
        sy /= sLen;
        sz /= sLen;
      } else {
        sx = fnx;
        sy = fny;
        sz = fnz;
      }

      const rawUv = cornerUVs[globalCornerIdx];
      const u = Array.isArray(rawUv) ? Number(rawUv[0]) || 0 : 0;
      const v = Array.isArray(rawUv) ? Number(rawUv[1]) || 0 : 0;

      const key = `${vi}|${Math.round(sx * 2048)},${Math.round(sy * 2048)},${Math.round(sz * 2048)}|${Math.round(u * 16384)},${Math.round(v * 16384)}`;
      const existing = vertCache.get(key);
      if (existing !== undefined) return existing;

      const outIdx = pos.length / 3;
      const rv = rawVerts[vi];
      pos.push(Number(rv?.[0]) || 0, Number(rv?.[1]) || 0, Number(rv?.[2]) || 0);
      nor.push(sx, sy, sz);
      uv.push(u, v);

      if (isSkinned) {
        const bw = rawBoneWeights[vi];
        const maxBi = Math.max(0, skinBoneCount - 1);
        const clampBi = (b) => {
          const n = Math.round(Number(b) || 0);
          return n < 0 ? 0 : n > maxBi ? maxBi : n;
        };
        const b0 = clampBi(bw?.[0]);
        const b1 = clampBi(bw?.[1]);
        const b2 = clampBi(bw?.[2]);
        const b3 = clampBi(bw?.[3]);
        let w0 = Math.max(0, Number(bw?.[4]) || 0);
        let w1 = Math.max(0, Number(bw?.[5]) || 0);
        let w2 = Math.max(0, Number(bw?.[6]) || 0);
        let w3 = Math.max(0, Number(bw?.[7]) || 0);
        const wSum = w0 + w1 + w2 + w3;
        if (wSum > 1e-6) {
          w0 /= wSum;
          w1 /= wSum;
          w2 /= wSum;
          w3 /= wSum;
        } else {
          w0 = 1;
          w1 = 0;
          w2 = 0;
          w3 = 0;
        }
        skinIdx.push(b0, b1, b2, b3);
        skinWt.push(w0, w1, w2, w3);
      }

      vertCache.set(key, outIdx);
      return outIdx;
    };

    for (let i = 0; i < faceList.length; i++) {
      const f = faceList[i];
      const cc = faceCornerCounts[f] | 0;
      const cOff = faceCornerOffsets[f];
      const tOff = faceTriOffsets[f];
      const faceTriLen = Math.max(0, cc - 2);
      if (faceTriLen > 0 && tOff + faceTriLen * 3 <= faceTris.length) {
        for (let t = 0; t < faceTriLen; t++) {
          const k0 = cOff + (faceTris[tOff + t * 3] | 0);
          const k1 = cOff + (faceTris[tOff + t * 3 + 1] | 0);
          const k2 = cOff + (faceTris[tOff + t * 3 + 2] | 0);
          if (k0 >= cornerVertIdx.length || k1 >= cornerVertIdx.length || k2 >= cornerVertIdx.length) continue;
          indices.push(emitCorner(f, k0), emitCorner(f, k1), emitCorner(f, k2));
        }
      } else if (cc >= 3) {
        for (let t = 1; t + 1 < cc; t++) {
          indices.push(emitCorner(f, cOff), emitCorner(f, cOff + t), emitCorner(f, cOff + t + 1));
        }
      }
    }

    if (pos.length < 9 || indices.length < 3) continue;

    const geo = new Geometry();
    geo.setAttribute('position', new Float32Array(pos), 3);
    geo.setAttribute('normal', new Float32Array(nor), 3);
    geo.setAttribute('uv', new Float32Array(uv), 2);
    if (isSkinned) {
      geo.setAttribute('skinIndex', new Float32Array(skinIdx), 4);
      geo.setAttribute('skinWeight', new Float32Array(skinWt), 4);
    }
    geo.setIndex(indices);
    geo.ensureOutwardWinding({ hadExplicitNormals: true });

    const matId = matIds[matSlot] ?? matIds[0];
    const material = (matId && materialsById.get(matId)) || defaultMaterial;
    parts.push({ geometry: geo, material, matSlot });
  }

  if (!parts.length) return null;
  return { parts, isSkinned, bindposes: rawBindposes };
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

function collectSampledCurveTimes(curves = [], { maxDepth = 3, relTol = 0.015 } = {}) {
  const baseTimes = [];
  let minVal = Infinity;
  let maxVal = -Infinity;
  let hasCurveTangents = false;

  for (const curve of curves) {
    const kfs = Array.isArray(curve) && Array.isArray(curve[0]) ? curve[0] : [];
    for (const kf of kfs) {
      if (!Array.isArray(kf)) continue;
      const t = Number(kf[0]);
      const v = Number(kf[1]);
      if (Number.isFinite(t)) baseTimes.push(Math.max(0, t));
      if (Number.isFinite(v)) {
        if (v < minVal) minVal = v;
        if (v > maxVal) maxVal = v;
      }
      if (Number.isFinite(Number(kf[2])) || Number.isFinite(Number(kf[3]))) {
        hasCurveTangents = true;
      }
    }
  }

  baseTimes.sort((a, b) => a - b);
  const anchors = [];
  for (const t of baseTimes) {
    if (!anchors.length || Math.abs(t - anchors[anchors.length - 1]) > 1e-5) {
      anchors.push(t);
    }
  }
  if (!hasCurveTangents || anchors.length < 2) return anchors;

  const spanScale = Math.max(1, Number.isFinite(maxVal - minVal) ? maxVal - minVal : 1);
  const tol = spanScale * relTol;
  const out = [];

  const subdivide = (t0, t1, depth) => {
    if (depth >= maxDepth || t1 - t0 <= 1 / 60) return;
    const mid = (t0 + t1) * 0.5;
    const q1 = t0 + (t1 - t0) * 0.25;
    const q3 = t0 + (t1 - t0) * 0.75;
    let maxDev = 0;
    for (let c = 0; c < curves.length; c++) {
      const curve = curves[c];
      if (!Array.isArray(curve) || !Array.isArray(curve[0]) || curve[0].length < 2) continue;
      const v0 = evalAnimationCurve(curve, t0);
      const v1 = evalAnimationCurve(curve, t1);
      const vMid = evalAnimationCurve(curve, mid);
      const vQ1 = evalAnimationCurve(curve, q1);
      const vQ3 = evalAnimationCurve(curve, q3);
      const dev = Math.max(
        Math.abs(vMid - (v0 + v1) * 0.5),
        Math.abs(vQ1 - (v0 * 0.75 + v1 * 0.25)),
        Math.abs(vQ3 - (v0 * 0.25 + v1 * 0.75))
      );
      if (dev > maxDev) maxDev = dev;
    }
    if (maxDev > tol) {
      subdivide(t0, mid, depth + 1);
      out.push(mid);
      subdivide(mid, t1, depth + 1);
    }
  };

  for (let i = 0; i < anchors.length - 1; i++) {
    out.push(anchors[i]);
    subdivide(anchors[i], anchors[i + 1], 0);
  }
  out.push(anchors[anchors.length - 1]);
  out.sort((a, b) => a - b);

  const uniq = [];
  for (const t of out) {
    if (!uniq.length || Math.abs(t - uniq[uniq.length - 1]) > 1e-5) {
      uniq.push(t);
    }
  }
  return uniq;
}

function parsePrismaColorValue(raw, fallback = null) {
  if (!raw || typeof raw !== 'object') return fallback;
  const r = Number(raw.r);
  const g = Number(raw.g);
  const b = Number(raw.b);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return fallback;
  return new Color(Math.max(0, Math.min(1, r)), Math.max(0, Math.min(1, g)), Math.max(0, Math.min(1, b)));
}

function parsePrismaEnvironment(sceneSettings) {
  if (!Array.isArray(sceneSettings)) return null;
  const flatProps = {};
  for (const item of sceneSettings) {
    if (!Array.isArray(item)) continue;
    if (typeof item[0] === 'string') {
      const hint = item.length >= 3 ? String(item[2] || '') : '';
      flatProps[item[0]] = parsePrismaValue(item[1], hint);
    } else if (Array.isArray(item[0])) {
      Object.assign(flatProps, extractPropsMap(item));
    }
  }
  if (!Object.keys(flatProps).length) return null;
  const bg = parsePrismaColorValue(flatProps.backgroundColor ?? flatProps.skyColor ?? flatProps.clearColor);
  const ambient = parsePrismaColorValue(flatProps.ambientColor ?? flatProps.ambientLight);
  const fogColor = parsePrismaColorValue(flatProps.fogColor);
  const fogEnabled = Boolean(flatProps.fog ?? flatProps.fogEnabled);
  return {
    backgroundColor: bg ? bg.getHex() : null,
    ambientColor: ambient ? ambient.getHex() : null,
    fogEnabled,
    fogColor: fogColor ? fogColor.getHex() : null,
    fogDensity: Number.isFinite(Number(flatProps.fogDensity)) ? Number(flatProps.fogDensity) : null,
    fogNear: Number.isFinite(Number(flatProps.fogStart ?? flatProps.fogNear)) ? Number(flatProps.fogStart ?? flatProps.fogNear) : null,
    fogFar: Number.isFinite(Number(flatProps.fogEnd ?? flatProps.fogFar)) ? Number(flatProps.fogEnd ?? flatProps.fogFar) : null,
    raw: flatProps,
  };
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
    const parseMaterialsList = async (matList) => {
      if (!Array.isArray(matList)) return;
      for (const matEntry of matList) {
        if (!Array.isArray(matEntry) || typeof matEntry[0] !== 'string') continue;
        const matId = matEntry[0];
        if (materialsById.has(matId)) continue;
        const matName = String(matEntry[1] || 'Material');
        const props = extractPropsMap(matEntry[2]);

        const col = props.color || props.albedoColor || props._Color || {};
        const r = Number.isFinite(Number(col.r)) ? Number(col.r) : 1;
        const g = Number.isFinite(Number(col.g)) ? Number(col.g) : 1;
        const b = Number.isFinite(Number(col.b)) ? Number(col.b) : 1;
        const colorAlpha = Number.isFinite(Number(col.a)) ? Number(col.a) : 1;
        const alphaProp = Number.isFinite(Number(props.alpha)) ? Number(props.alpha) : 1;
        const opacity = Math.max(0, Math.min(1, colorAlpha * alphaProp));

        const glossiness = Math.max(0, Math.min(1, Number(props.glossiness) || 0));
        const hasExplicitMetal = props.metallic !== undefined || props.metalness !== undefined || props._Metallic !== undefined;
        const rawMetal = Number(props.metallic ?? props.metalness ?? props._Metallic ?? 0);
        const metalness = Number.isFinite(rawMetal) ? Math.max(0, Math.min(1, rawMetal)) : 0;

        const hasExplicitRough = props.roughness !== undefined || props._Roughness !== undefined || props.smoothness !== undefined;
        let roughness;
        if (props.roughness !== undefined || props._Roughness !== undefined) {
          roughness = Math.max(0.04, Math.min(1, Number(props.roughness ?? props._Roughness) || 0.5));
        } else if (props.smoothness !== undefined) {
          roughness = Math.max(0.04, Math.min(1, 1 - (Number(props.smoothness) || 0)));
        } else {
          roughness = Math.max(0.08, 1 - glossiness * 0.88);
        }

        const specular = Math.max(0, Math.min(1, Number(props.specular) || 0));
        const pixelBlending = props.pixelBlending !== false;
        const alphaCutoff = Number(props.alphaCutoff ?? props.alphaTest ?? props.cutoff ?? 0);

        const emCol = props.emissive ?? props.emission ?? props.emissionColor ?? props._EmissionColor ?? null;
        const emIntensity = Number.isFinite(Number(props.emissiveIntensity ?? props.emissionIntensity))
          ? Math.max(0, Number(props.emissiveIntensity ?? props.emissionIntensity))
          : 1;
        let emissive = 0x000000;
        if (emCol && typeof emCol === 'object') {
          emissive = new Color(
            Math.max(0, Math.min(1, (Number(emCol.r) || 0) * emIntensity)),
            Math.max(0, Math.min(1, (Number(emCol.g) || 0) * emIntensity)),
            Math.max(0, Math.min(1, (Number(emCol.b) || 0) * emIntensity))
          );
        } else if (Number.isFinite(Number(emCol)) && Number(emCol) > 0) {
          emissive = Number(emCol);
        }

        const texPath = typeof props.texture === 'string'
          ? props.texture
          : typeof props.albedoMap === 'string'
          ? props.albedoMap
          : typeof props.mainTex === 'string'
          ? props.mainTex
          : null;
        const normalPath = typeof props.normalMap === 'string'
          ? props.normalMap
          : typeof props.bumpMap === 'string'
          ? props.bumpMap
          : null;
        const metalMapPath = typeof props.metallicMap === 'string'
          ? props.metallicMap
          : typeof props.metalnessMap === 'string'
          ? props.metalnessMap
          : null;
        const roughMapPath = typeof props.roughnessMap === 'string' ? props.roughnessMap : null;
        const mrMapPath = typeof props.metallicRoughnessMap === 'string' ? props.metallicRoughnessMap : null;
        const emissiveMapPath = typeof props.emissiveMap === 'string'
          ? props.emissiveMap
          : typeof props.emissionMap === 'string'
          ? props.emissionMap
          : null;
        const aoMapPath = typeof props.aoMap === 'string'
          ? props.aoMap
          : typeof props.occlusionMap === 'string'
          ? props.occlusionMap
          : null;

        const hasPbr = Boolean(
          hasExplicitMetal ||
          hasExplicitRough ||
          metalMapPath ||
          roughMapPath ||
          mrMapPath ||
          aoMapPath ||
          normalPath ||
          emissiveMapPath
        );

        const mat = new StandardMaterial({
          name: matName,
          color: new Color(r, g, b),
          emissive,
          opacity,
          transparent: opacity < 0.999,
          alphaTest: Number.isFinite(alphaCutoff) && alphaCutoff > 0 ? Math.max(0, Math.min(1, alphaCutoff)) : 0,
          hasPbr,
          roughness,
          metalness,
          specular: specular > 0 ? specular : 0.25,
          shininess: Math.round(8 + glossiness * 90),
          aoMapIntensity: Number.isFinite(Number(props.aoIntensity ?? props.occlusionStrength))
            ? Math.max(0, Number(props.aoIntensity ?? props.occlusionStrength))
            : 1,
        });
        mat.name = matName;
        if (Number.isFinite(Number(props.normalScale))) {
          const ns = Number(props.normalScale);
          mat.normalScale?.set(ns, ns);
        }

        const cullMode = String(props.cullMode || 'Back');
        if (cullMode === 'Off') mat.side = 'double';
        else if (cullMode === 'Front') mat.side = 'back';
        else mat.side = 'front';

        if (texPath) mat.map = await resolveTexture(texPath, 'srgb', pixelBlending);
        if (normalPath) mat.normalMap = await resolveTexture(normalPath, 'linear', pixelBlending);
        if (metalMapPath) mat.metalnessMap = await resolveTexture(metalMapPath, 'linear', pixelBlending);
        if (roughMapPath) mat.roughnessMap = await resolveTexture(roughMapPath, 'linear', pixelBlending);
        if (mrMapPath) mat.metallicRoughnessMap = await resolveTexture(mrMapPath, 'linear', pixelBlending);
        if (emissiveMapPath) mat.emissiveMap = await resolveTexture(emissiveMapPath, 'srgb', pixelBlending);
        if (aoMapPath) mat.aoMap = await resolveTexture(aoMapPath, 'linear', pixelBlending);

        materialsById.set(matId, mat);
      }
    };

    await parseMaterialsList(rawMaterials);

    // Cargar prefabs/objetos completos y PMesh desde archivos content/<id>.pobject
    const pobjectsById = new Map();
    const pmeshesById = new Map();
    const allResourceFiles = [
      ...Array.from(resources.byPath.values()),
      ...Array.from(resources.byName.values()),
    ];
    const seenPobjectFiles = new Set();
    for (const f of allResourceFiles) {
      if (!f || seenPobjectFiles.has(f) || !/\.pobject$/i.test(f.name || f.relativePath || '')) continue;
      seenPobjectFiles.add(f);
      try {
        const pobBytes = new Uint8Array(await f.arrayBuffer());
        const decoded = decodePrismaBinaryRecord(pobBytes);
        if (!Array.isArray(decoded) || typeof decoded[0] !== 'string') continue;
        const rootId = decoded[0];
        const pobRecord = {
          rootId,
          objects: Array.isArray(decoded[1]) ? decoded[1] : [],
          meshes: Array.isArray(decoded[2]) ? decoded[2] : [],
          materials: Array.isArray(decoded[3]) ? decoded[3] : [],
        };
        pobjectsById.set(rootId, pobRecord);
        const fileStem = String(f.name || f.relativePath || '').split('/').pop().replace(/\.pobject$/i, '');
        if (fileStem && !pobjectsById.has(fileStem)) {
          pobjectsById.set(fileStem, pobRecord);
        }
        for (const pm of pobRecord.meshes) {
          if (Array.isArray(pm) && typeof pm[0] === 'string') {
            pmeshesById.set(pm[0], pm);
          }
        }
        await parseMaterialsList(pobRecord.materials);
      } catch (_) {
        /* ignorar pobject corrupto */
      }
    }

    // Por compatibilidad si algún .proj incluye PMesh directos en bloques adicionales
    for (let idx = 4; idx < projData.length; idx++) {
      if (Array.isArray(projData[idx])) {
        for (const item of projData[idx]) {
          if (Array.isArray(item) && typeof item[0] === 'string' && Array.isArray(item[8])) {
            pmeshesById.set(item[0], item);
          }
        }
      }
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
    const pendingSkinned = [];
    const nodeComponents = new Map();
    const root = new Object3D();
    root.name = String(meta?.projectName || fallbackName || 'Proyecto Prisma 3D').trim() || 'Proyecto Prisma 3D';
    root.userData.prismaProject = {
      settings: sceneSettings,
      environment: parsePrismaEnvironment(sceneSettings),
      meta,
    };

    const mergeCompsFromEntry = (entry, compMap) => {
      const rawComponents = Array.isArray(entry?.[2]) ? entry[2] : [];
      for (const comp of rawComponents) {
        if (!Array.isArray(comp) || typeof comp[0] !== 'string') continue;
        const cName = comp[0];
        const parsed = extractPropsMap(comp[1]);
        const prev = compMap.get(cName);
        compMap.set(cName, prev ? { ...prev, ...parsed } : parsed);
      }
    };

    const buildObject = (objEntry, parentNode = root, { isPobjectChild = false } = {}) => {
      if (!Array.isArray(objEntry) || typeof objEntry[0] !== 'string') return null;
      const objId = objEntry[0];
      if (objectsById.has(objId)) return objectsById.get(objId);

      const pob = !isPobjectChild ? pobjectsById.get(objId) : null;
      const pobRootEntry = pob
        ? pob.objects.find((e) => Array.isArray(e) && e[0] === objId) ||
          pob.objects.find((e) => Array.isArray(e) && (e[3] === null || e[3] === undefined)) ||
          null
        : null;

      const objName = String(objEntry[1] ?? pobRootEntry?.[1] ?? 'Objeto');
      const rawChildrenField = objEntry[3];
      const visible = objEntry[4] !== undefined ? objEntry[4] !== false : pobRootEntry?.[4] !== false;
      const explicitParentId =
        typeof objEntry[5] === 'string'
          ? objEntry[5]
          : typeof rawChildrenField === 'string'
          ? rawChildrenField
          : null;

      const compMap = new Map();
      if (pobRootEntry) mergeCompsFromEntry(pobRootEntry, compMap);
      mergeCompsFromEntry(objEntry, compMap);

      const meshRenderer = compMap.get('PMeshRenderer');
      const pmeshId = meshRenderer?.pMesh?.id;
      const pmesh = pmeshId ? pmeshesById.get(pmeshId) : null;
      const pmeshResult = pmesh ? buildPMeshParts(pmesh, meshRenderer, materialsById, defaultMaterial) : null;
      const primitiveGeo = pmeshResult ? null : buildPrismaGeometry(compMap);
      const lightProps = compMap.get('PLight') || compMap.get('Light');
      const camProps = compMap.get('PCamera') || compMap.get('Camera');
      const isBone = compMap.has('PBone') || compMap.has('Bone');

      let node;
      const spawnedSkinMeshes = [];
      if (pmeshResult) {
        const { parts, isSkinned, bindposes } = pmeshResult;
        const skinBoneIds = Array.isArray(meshRenderer?.skinBones?.ids) ? meshRenderer.skinBones.ids : [];
        const createPartMesh = (part) => {
          const m = isSkinned
            ? new SkinnedMesh(part.geometry, part.material)
            : new Mesh(part.geometry, part.material);
          m.castShadow = true;
          m.receiveShadow = true;
          return m;
        };

        node = createPartMesh(parts[0]);
        if (isSkinned) spawnedSkinMeshes.push(node);

        for (let pi = 1; pi < parts.length; pi++) {
          const sub = createPartMesh(parts[pi]);
          sub.name = `${objName}_mat${pi}`;
          sub.visible = visible;
          node.add(sub);
          if (isSkinned) spawnedSkinMeshes.push(sub);
        }

        if (isSkinned && spawnedSkinMeshes.length) {
          pendingSkinned.push({
            meshes: spawnedSkinMeshes,
            skinBoneIds,
            bindposes,
          });
        }
      } else if (primitiveGeo) {
        const matIds = Array.isArray(meshRenderer?.materials?.ids) ? meshRenderer.materials.ids : [];
        let mat = defaultMaterial;
        for (const id of matIds) {
          if (materialsById.has(id)) {
            mat = materialsById.get(id);
            break;
          }
        }
        const textProps =
          compMap.get('PText') ||
          compMap.get('Text3D') ||
          compMap.get('TextMesh') ||
          compMap.get('Text') ||
          null;
        if (textProps && mat === defaultMaterial && textProps.color && typeof textProps.color === 'object') {
          mat = defaultMaterial.clone({
            color: parsePrismaColorValue(textProps.color, new Color(0xf8fafc)).getHex(),
          });
        }
        node = new Mesh(primitiveGeo, mat);
        node.castShadow = true;
        node.receiveShadow = true;
        if (textProps) {
          node.userData.prismaText = {
            text: String(textProps.Text ?? textProps.text ?? textProps.Value ?? textProps.value ?? ''),
            size: Number(textProps.Size ?? textProps.size ?? textProps.FontSize ?? textProps.fontSize) || 0.72,
            depth: Number(textProps.Depth ?? textProps.depth ?? textProps.Extrude ?? textProps.extrude ?? textProps.Thickness ?? textProps.thickness) || 0.16,
          };
        }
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
        node.length = 0;
      } else {
        node = new Object3D();
        node.isGroup = true;
      }

      node.name = objName;
      node.visible = visible;
      node.userData.prismaId = objId;
      nodeComponents.set(node, compMap);

      const tr = compMap.get('PTransform') || compMap.get('Transform');
      if (tr) {
        const lp = tr.localPosition;
        if (lp && typeof lp === 'object') {
          node.position.set(Number(lp.x) || 0, Number(lp.y) || 0, Number(lp.z) || 0);
        }
        const lr = tr.localRotation;
        const le = tr.localEulerAnglesHint || tr.localEulerAngles;
        if (lr && typeof lr === 'object' && lr.w !== undefined) {
          const rw = Number(lr.w);
          node.quaternion.set(
            Number(lr.x) || 0,
            Number(lr.y) || 0,
            Number(lr.z) || 0,
            Number.isFinite(rw) ? rw : 1
          ).normalize();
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
        pendingChildren.push({ node, parentId: explicitParentId, fallbackParent: parentNode });
      } else {
        parentNode.add(node);
      }

      if (Array.isArray(rawChildrenField)) {
        for (const child of rawChildrenField) {
          if (Array.isArray(child) && typeof child[0] === 'string') {
            buildObject(child, node);
          } else if (typeof child === 'string') {
            pendingChildren.push({ childId: child, parentNode: node });
          }
        }
      }

      // Instanciar los sub-objetos del .pobject que acompañan al nodo raíz
      if (pob && Array.isArray(pob.objects)) {
        for (const childEntry of pob.objects) {
          if (!Array.isArray(childEntry) || typeof childEntry[0] !== 'string') continue;
          if (childEntry[0] === objId || objectsById.has(childEntry[0])) continue;
          buildObject(childEntry, node, { isPobjectChild: true });
        }
      }

      return node;
    };

    for (const objEntry of rawObjects) {
      buildObject(objEntry, root);
    }

    for (const rel of pendingChildren) {
      if (rel.node && rel.parentId) {
        const targetParent = objectsById.get(rel.parentId) || rel.fallbackParent || root;
        targetParent.add(rel.node);
      } else if (rel.childId && rel.parentNode) {
        const childNode = objectsById.get(rel.childId);
        if (childNode) rel.parentNode.add(childNode);
      }
    }

    root.updateMatrixWorld(true);

    // Enlazar Skeletons con sus bindposes exactas de Prisma 3D (m[10])
    for (const skinJob of pendingSkinned) {
      const bones = skinJob.skinBoneIds.map((id) => objectsById.get(id) || new Bone());
      if (!bones.length) continue;

      const inverses = bones.map((b, bi) => {
        const bp = Array.isArray(skinJob.bindposes) ? skinJob.bindposes[bi] : null;
        if (Array.isArray(bp) && bp.length === 16) {
          const mat = new Mat4();
          mat.elements.set(bp);
          return mat;
        }
        b.updateWorldMatrix(true, false);
        return new Mat4().copyInverse(b.matrixWorld);
      });

      const skeleton = new Skeleton(bones, inverses);
      skeleton.autoInverses = false;
      for (const sm of skinJob.meshes) {
        sm.bind(skeleton, new Mat4());
        sm.skeleton.update();
        if (typeof sm.refreshSkinning === 'function') sm.refreshSkinning();
      }
    }

    // Configurar IK de Prisma (IK.Spine, IK.LookAt, IK.Arm, IK.Leg) sobre ikRig compatible con Made3D
    const prismaIkChains = [];
    const prismaIkMarkers = [];
    const prismaTwistConstraints = [];
    const prismaLookAtConstraints = [];
    const usedChainIds = new Set();
    const seenMarkerIds = new Set();
    const seenTwistBones = new Set();
    const markIkBone = (bone, metaPatch) => {
      if (!bone || !bone.isBone) return;
      if (!bone.userData) bone.userData = {};
      bone.userData.rigType = 'ik';
      Object.assign(bone.userData, metaPatch);
    };
    const pushIkMarker = (id, bone) => {
      if (!id || !bone || seenMarkerIds.has(id)) return;
      seenMarkerIds.add(id);
      bone.updateWorldMatrix(true, false);
      const lp = bone.getWorldPosition(new Vec3());
      prismaIkMarkers.push({ id, localPos: [lp.x, lp.y, lp.z] });
    };
    const computeLocalBoneAxis = (sourceBone, nextBone) => {
      if (!sourceBone || !nextBone) return [0, 1, 0];
      sourceBone.updateWorldMatrix(true, false);
      nextBone.updateWorldMatrix(true, false);
      const sp = sourceBone.getWorldPosition(new Vec3());
      const np = nextBone.getWorldPosition(new Vec3());
      const dirW = new Vec3().subVectors(np, sp);
      if (dirW.lengthSq() < 1e-8) return [0, 1, 0];
      const qInv = sourceBone.getWorldQuaternion(new Quat()).invert();
      dirW.applyQuaternion(qInv).normalize();
      return [dirW.x, dirW.y, dirW.z];
    };
    const registerTwistConstraint = (twistBone, sourceBone, nextBone, factor = 0.5) => {
      if (!twistBone || !sourceBone || twistBone === sourceBone || seenTwistBones.has(twistBone)) return;
      seenTwistBones.add(twistBone);
      prismaTwistConstraints.push({
        twistBone,
        sourceBone,
        factor: Number.isFinite(Number(factor)) ? Number(factor) : 0.5,
        axisLocal: computeLocalBoneAxis(sourceBone, nextBone),
        bindSourceQuat: [
          sourceBone.quaternion.x,
          sourceBone.quaternion.y,
          sourceBone.quaternion.z,
          sourceBone.quaternion.w,
        ],
        bindTwistQuat: [
          twistBone.quaternion.x,
          twistBone.quaternion.y,
          twistBone.quaternion.z,
          twistBone.quaternion.w,
        ],
      });
    };

    for (const [, compMap] of nodeComponents.entries()) {
      const spineProps = compMap.get('IK.Spine');
      if (spineProps) {
        const hipB = objectsById.get(spineProps.BoneHip?.id);
        const waistB = objectsById.get(spineProps.BoneWaist?.id);
        const chestB = objectsById.get(spineProps.BoneChest?.id);
        const shoulderB = objectsById.get(spineProps.BoneShoulder?.id);
        const neckB = objectsById.get(spineProps.BoneNeck?.id);
        if (hipB) {
          markIkBone(hipB, { ikId: 'pelvis', ikRole: 'spine', ikColor: 'blue' });
          pushIkMarker('pelvis', hipB);
        }
        for (const sb of [waistB, chestB, shoulderB, neckB]) {
          if (sb) markIkBone(sb, { ikId: 'spine', ikRole: 'spine', ikColor: 'blue' });
        }
        if (chestB || waistB) pushIkMarker('spine', chestB || waistB);
      }

      const lookAtProps = compMap.get('IK.LookAt');
      if (lookAtProps) {
        const neckB = objectsById.get(lookAtProps.BoneNeck?.id);
        const headB = objectsById.get(lookAtProps.BoneHead?.id);
        const topB = objectsById.get(lookAtProps.BoneHeadTop?.id);
        if (neckB) markIkBone(neckB, { ikId: 'spine', ikRole: 'spine', ikColor: 'blue' });
        if (headB) {
          markIkBone(headB, { ikId: 'head', ikRole: 'head', ikColor: 'blue' });
          pushIkMarker('head', headB);
        }
        if (topB) {
          markIkBone(topB, { ikId: 'head_top', ikRole: 'twist', ikColor: 'blue', pickable: false });
          topB.pickable = false;
        }
        const targetId = lookAtProps.Target?.id ?? lookAtProps.LookAtTarget?.id ?? lookAtProps.target?.id;
        const targetBone = targetId ? objectsById.get(targetId) : null;
        if (headB && targetBone && targetBone !== headB) {
          const maxDeg = Number(lookAtProps.MaxAngle ?? lookAtProps.maxAngle);
          prismaLookAtConstraints.push({
            bone: headB,
            targetBone,
            weight: Number.isFinite(Number(lookAtProps.Weight ?? lookAtProps.weight))
              ? Math.max(0, Math.min(1, Number(lookAtProps.Weight ?? lookAtProps.weight)))
              : 1,
            maxAngleRad: Number.isFinite(maxDeg) ? Math.max(0.05, maxDeg * DEG2RAD) : Math.PI * 0.45,
            forwardLocal: [0, 0, 1],
            bindLocalQuat: [headB.quaternion.x, headB.quaternion.y, headB.quaternion.z, headB.quaternion.w],
          });
        }
      }
    }

    for (const [, compMap] of nodeComponents.entries()) {
      for (const compName of ['IK.Arm', 'IK.Leg']) {
        const ikProps = compMap.get(compName);
        if (!ikProps) continue;
        const isLeg = compName === 'IK.Leg';
        const side = ikProps.Side ? 'R' : 'L';
        const b0 = objectsById.get(ikProps.Bone0?.id);
        const b1 = objectsById.get(ikProps.Bone1?.id);
        const b2 = objectsById.get(ikProps.Bone2?.id);
        if (!b0 || !b1 || !b2) continue;

        let chainId = `${isLeg ? 'leg' : 'arm'}_${side}`;
        let suffix = 2;
        while (usedChainIds.has(chainId)) {
          chainId = `${isLeg ? 'leg' : 'arm'}_${side}_${suffix++}`;
        }
        usedChainIds.add(chainId);

        const bShoulder = objectsById.get(ikProps.BoneShoulder?.id);
        if (bShoulder && bShoulder !== b0) {
          markIkBone(bShoulder, { ikRole: 'spine', ikSide: side, ikColor: 'blue' });
        }

        const twistPairs = [
          { ref: ikProps.Bone0Twist, src: b0, next: b1, factor: ikProps.TwistFactor0 ?? 0.5 },
          { ref: ikProps.Bone1Twist, src: b1, next: b2, factor: ikProps.TwistFactor1 ?? 0.5 },
        ];
        for (const tp of twistPairs) {
          const tb = objectsById.get(tp.ref?.id);
          if (tb && tb !== b0 && tb !== b1 && tb !== b2) {
            markIkBone(tb, { ikRole: 'twist', ikSide: side, ikChainId: chainId, pickable: false });
            tb.pickable = false;
            registerTwistConstraint(tb, tp.src, tp.next, tp.factor);
          }
        }

        const upperId = `${isLeg ? 'hip' : 'shoulder'}_${side}`;
        const midId = `${isLeg ? 'knee' : 'elbow'}_${side}`;
        const endId = `${isLeg ? 'foot' : 'wrist'}_${side}`;
        markIkBone(b0, { ikId: upperId, ikRole: 'upper', ikSide: side, ikChainId: chainId, ikColor: 'orange' });
        markIkBone(b1, { ikId: midId, ikRole: 'pole', ikSide: side, ikChainId: chainId, ikColor: 'red' });
        markIkBone(b2, { ikId: endId, ikRole: 'effector', ikSide: side, ikChainId: chainId, ikColor: 'orange' });
        pushIkMarker(upperId, b0);
        pushIkMarker(midId, b1);
        pushIkMarker(endId, b2);

        const defaultPoleZ = isLeg ? 1 : -1;
        let defaultPoleDir = new Vec3(0, 0, defaultPoleZ);
        const localBend = ikProps.LocalBendNormal || ikProps.DefaultLocalBendNormal;
        if (localBend && typeof localBend === 'object') {
          b0.updateWorldMatrix(true, false);
          b2.updateWorldMatrix(true, false);
          const p0W = b0.getWorldPosition(new Vec3());
          const p2W = b2.getWorldPosition(new Vec3());
          const limbW = new Vec3().subVectors(p2W, p0W);
          const q0 = b0.getWorldQuaternion(new Quat());
          const hingeW = new Vec3(
            Number(localBend.x) || 0,
            Number(localBend.y) || 0,
            Number(localBend.z) || 0
          ).applyQuaternion(q0);
          const poleCand = new Vec3().crossVectors(hingeW, limbW);
          if (poleCand.lengthSq() > 1e-6) {
            poleCand.normalize();
            if (poleCand.z * defaultPoleZ < -0.1) poleCand.multiplyScalar(-1);
            defaultPoleDir = poleCand;
          }
        }

        const chainData = createTwoBoneChainData(chainId, b0, b1, b2, root, {
          defaultPoleZ,
          defaultPoleDir,
        });
        prismaIkChains.push(chainData);
      }
    }

    if (prismaIkChains.length > 0 || prismaTwistConstraints.length > 0 || prismaLookAtConstraints.length > 0) {
      root.userData.ikRig = {
        version: 1,
        mirror: true,
        chains: prismaIkChains,
        markers: prismaIkMarkers,
        ...(prismaTwistConstraints.length ? { twistConstraints: prismaTwistConstraints } : {}),
        ...(prismaLookAtConstraints.length ? { lookAtConstraints: prismaLookAtConstraints } : {}),
      };
    }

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

    const addEulerTrack = (clip, targetNode, targetPrefix, c0, c1, c2) => {
      const curves = [c0, c1, c2];
      const times = collectSampledCurveTimes(curves);
      if (!times.length) return;
      const vals = new Float32Array(times.length * 4);
      const q = new Quat();
      let prevX = 0, prevY = 0, prevZ = 0, prevW = 1;
      for (let i = 0; i < times.length; i++) {
        const t = times[i];
        unityEulerDegToQuat(
          evalAnimationCurve(c0, t),
          evalAnimationCurve(c1, t),
          evalAnimationCurve(c2, t),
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
    };

    const addQuatTrack = (clip, targetNode, targetPrefix, c0, c1, c2, c3) => {
      const curves = [c0, c1, c2, c3];
      const times = collectSampledCurveTimes(curves);
      if (!times.length) return;
      const vals = new Float32Array(times.length * 4);
      const q = new Quat();
      let prevX = 0, prevY = 0, prevZ = 0, prevW = 1;
      for (let i = 0; i < times.length; i++) {
        const t = times[i];
        q.set(
          evalAnimationCurve(c0, t),
          evalAnimationCurve(c1, t),
          evalAnimationCurve(c2, t),
          evalAnimationCurve(c3, t)
        ).normalize();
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
    };

    const addVec3Track = (clip, targetNode, targetPrefix, property, c0, c1, c2, fallback = [0, 0, 0]) => {
      const curves = [c0, c1, c2].filter(Boolean);
      const times = collectSampledCurveTimes(curves);
      if (!times.length) return;
      const vals = new Float32Array(times.length * 3);
      for (let i = 0; i < times.length; i++) {
        const t = times[i];
        vals[i * 3] = c0 ? evalAnimationCurve(c0, t) : fallback[0];
        vals[i * 3 + 1] = c1 ? evalAnimationCurve(c1, t) : fallback[1];
        vals[i * 3 + 2] = c2 ? evalAnimationCurve(c2, t) : fallback[2];
      }
      const track = new VectorKeyframeTrack(`${targetPrefix}.${property}`, times, vals, 'linear');
      track.target = targetNode;
      track.property = property;
      clip.addTrack(track);
    };

    const addColorTrack = (clip, targetNode, targetPrefix, property, c0, c1, c2) => {
      const curves = [c0, c1, c2].filter(Boolean);
      const times = collectSampledCurveTimes(curves);
      if (!times.length) return;
      const vals = new Float32Array(times.length * 3);
      for (let i = 0; i < times.length; i++) {
        const t = times[i];
        vals[i * 3] = c0 ? Math.max(0, Math.min(1, evalAnimationCurve(c0, t))) : 1;
        vals[i * 3 + 1] = c1 ? Math.max(0, Math.min(1, evalAnimationCurve(c1, t))) : 1;
        vals[i * 3 + 2] = c2 ? Math.max(0, Math.min(1, evalAnimationCurve(c2, t))) : 1;
      }
      const track = new ColorKeyframeTrack(`${targetPrefix}.${property}`, times, vals, 'linear');
      track.target = targetNode;
      track.property = property;
      clip.addTrack(track);
    };

    const addNumberTrack = (clip, targetNode, targetPrefix, property, curve, transformVal = null) => {
      const times = collectSampledCurveTimes([curve]);
      if (!times.length) return;
      const vals = new Float32Array(times.length);
      for (let i = 0; i < times.length; i++) {
        const v = evalAnimationCurve(curve, times[i]);
        vals[i] = transformVal ? transformVal(v) : v;
      }
      const track = new NumberKeyframeTrack(`${targetPrefix}.${property}`, times, vals, 'linear');
      track.target = targetNode;
      track.property = property;
      clip.addTrack(track);
    };

    const addBooleanTrack = (clip, targetNode, targetPrefix, property, curve) => {
      const kfs = Array.isArray(curve?.[0]) ? curve[0] : [];
      if (!kfs.length) return;
      const times = [];
      const vals = [];
      for (const kf of kfs) {
        if (!Array.isArray(kf) || !Number.isFinite(Number(kf[0]))) continue;
        times.push(Math.max(0, Number(kf[0])));
        vals.push(Number(kf[1]) >= 0.5 ? 1 : 0);
      }
      if (!times.length) return;
      const track = new BooleanKeyframeTrack(`${targetPrefix}.${property}`, times, vals, 'step');
      track.target = targetNode;
      track.property = property;
      clip.addTrack(track);
    };

    for (const cid of clipOrder) {
      const rawClip = clipsById.get(cid);
      if (!rawClip) continue;
      const clipName = String(rawClip[1] || 'Animación');
      const trackMap = rawClip[2] || {};
      const explicitDuration = Number(rawClip[3]);
      const clip = new AnimationClip(clipName, Number.isFinite(explicitDuration) && explicitDuration > 0 ? explicitDuration : -1);
      const splitComponentGroups = new Map();

      for (const [trackKey, trackPayload] of Object.entries(trackMap)) {
        if (!Array.isArray(trackPayload) || !Array.isArray(trackPayload[0])) continue;
        const slashIdx = trackKey.indexOf('/');
        if (slashIdx < 0) continue;
        const targetId = trackKey.slice(0, slashIdx);
        const propPath = trackKey.slice(slashIdx + 1);
        const targetNode = objectsById.get(targetId);
        if (!targetNode) continue;

        const curves = Array.isArray(trackPayload[0][0]) && typeof trackPayload[0][0][0] === 'number'
          ? [trackPayload[0]]
          : trackPayload[0];
        if (!Array.isArray(curves) || !curves.length) continue;

        const targetPrefix = targetNode.name || `Obj_${targetNode.id}`;
        const lowerProp = propPath.toLowerCase();

        if (lowerProp === 'transform.localposition' || lowerProp === 'transform.position') {
          if (curves.length >= 3) addVec3Track(clip, targetNode, targetPrefix, 'position', curves[0], curves[1], curves[2]);
        } else if (lowerProp === 'transform.localscale' || lowerProp === 'transform.scale') {
          if (curves.length >= 3) addVec3Track(clip, targetNode, targetPrefix, 'scale', curves[0], curves[1], curves[2], [1, 1, 1]);
        } else if (lowerProp === 'transform.localrotation' || lowerProp === 'transform.rotation') {
          if (curves.length >= 4) addQuatTrack(clip, targetNode, targetPrefix, curves[0], curves[1], curves[2], curves[3]);
        } else if (lowerProp === 'transform.localeulerangleshint' || lowerProp === 'transform.localeulerangles') {
          if (curves.length >= 3) addEulerTrack(clip, targetNode, targetPrefix, curves[0], curves[1], curves[2]);
        } else if (
          lowerProp === 'visible' ||
          lowerProp === 'active' ||
          lowerProp === 'enabled' ||
          lowerProp === 'gameobject.m_isactive' ||
          lowerProp.endsWith('.m_isactive') ||
          lowerProp.endsWith('.active') ||
          lowerProp.endsWith('.visible')
        ) {
          addBooleanTrack(clip, targetNode, targetPrefix, 'visible', curves[0]);
        } else if (lowerProp === 'fov' || lowerProp === 'fieldofview' || lowerProp === 'camera.fov' || lowerProp === 'camera.fieldofview' || lowerProp === 'pcamera.fov' || lowerProp === 'pcamera.fieldofview') {
          addNumberTrack(clip, targetNode, targetPrefix, 'fov', curves[0]);
        } else if (lowerProp === 'intensity' || lowerProp === 'light.intensity' || lowerProp === 'plight.intensity') {
          addNumberTrack(clip, targetNode, targetPrefix, 'intensity', curves[0]);
        } else if (lowerProp === 'light.color' || lowerProp === 'plight.color' || (lowerProp === 'color' && targetNode.isLight)) {
          if (curves.length >= 3) addColorTrack(clip, targetNode, targetPrefix, 'color', curves[0], curves[1], curves[2]);
        } else if (lowerProp === 'material.color' || lowerProp === 'material._color' || lowerProp === 'pmeshrenderer.material.color' || lowerProp === 'renderer.material.color' || (lowerProp === 'color' && targetNode.isMesh)) {
          if (curves.length >= 3) addColorTrack(clip, targetNode, targetPrefix, 'material.color', curves[0], curves[1], curves[2]);
          if (curves.length >= 4) addNumberTrack(clip, targetNode, targetPrefix, 'material.opacity', curves[3], (v) => Math.max(0, Math.min(1, v)));
        } else if (lowerProp === 'material.opacity' || lowerProp === 'material.alpha' || lowerProp === 'alpha' || lowerProp === 'opacity') {
          addNumberTrack(clip, targetNode, targetPrefix, 'material.opacity', curves[0], (v) => Math.max(0, Math.min(1, v)));
        } else if (lowerProp === 'material.emissive' || lowerProp === 'material.emissioncolor' || lowerProp === 'material._emissioncolor') {
          if (curves.length >= 3) addColorTrack(clip, targetNode, targetPrefix, 'material.emissive', curves[0], curves[1], curves[2]);
        } else if (lowerProp === 'material.roughness' || lowerProp === 'material.smoothness' || lowerProp === 'material.glossiness') {
          const invert = !lowerProp.endsWith('roughness');
          addNumberTrack(clip, targetNode, targetPrefix, 'material.roughness', curves[0], (v) => {
            const c = Math.max(0, Math.min(1, v));
            return invert ? 1 - c : c;
          });
        } else if (lowerProp === 'material.metalness' || lowerProp === 'material.metallic' || lowerProp === 'material._metallic') {
          addNumberTrack(clip, targetNode, targetPrefix, 'material.metalness', curves[0], (v) => Math.max(0, Math.min(1, v)));
        } else {
          // Agrupar pistas escalares por componente (.x/.y/.z/.w o .r/.g/.b/.a)
          const compMatch = lowerProp.match(/^(.*)\.(x|y|z|w|r|g|b|a)$/);
          if (compMatch) {
            const baseProp = compMatch[1];
            const axis = compMatch[2];
            const gKey = `${targetId}|${baseProp}`;
            let grp = splitComponentGroups.get(gKey);
            if (!grp) {
              grp = { targetNode, targetPrefix, baseProp, axes: {} };
              splitComponentGroups.set(gKey, grp);
            }
            grp.axes[axis] = curves[0];
          }
        }
      }

      for (const grp of splitComponentGroups.values()) {
        const { targetNode, targetPrefix, baseProp, axes } = grp;
        if (baseProp === 'transform.localposition' || baseProp === 'transform.position') {
          addVec3Track(clip, targetNode, targetPrefix, 'position', axes.x, axes.y, axes.z);
        } else if (baseProp === 'transform.localscale' || baseProp === 'transform.scale') {
          addVec3Track(clip, targetNode, targetPrefix, 'scale', axes.x, axes.y, axes.z, [1, 1, 1]);
        } else if (baseProp === 'transform.localrotation' || baseProp === 'transform.rotation') {
          if (axes.x && axes.y && axes.z && axes.w) addQuatTrack(clip, targetNode, targetPrefix, axes.x, axes.y, axes.z, axes.w);
        } else if (baseProp === 'transform.localeulerangleshint' || baseProp === 'transform.localeulerangles') {
          addEulerTrack(clip, targetNode, targetPrefix, axes.x, axes.y, axes.z);
        } else if (baseProp === 'light.color' || baseProp === 'plight.color' || (baseProp === 'color' && targetNode.isLight)) {
          addColorTrack(clip, targetNode, targetPrefix, 'color', axes.r, axes.g, axes.b);
        } else if (baseProp === 'material.color' || baseProp === 'material._color' || baseProp === 'renderer.material.color' || (baseProp === 'color' && targetNode.isMesh)) {
          addColorTrack(clip, targetNode, targetPrefix, 'material.color', axes.r, axes.g, axes.b);
          if (axes.a) addNumberTrack(clip, targetNode, targetPrefix, 'material.opacity', axes.a, (v) => Math.max(0, Math.min(1, v)));
        } else if (baseProp === 'material.emissive' || baseProp === 'material.emissioncolor' || baseProp === 'material._emissioncolor') {
          addColorTrack(clip, targetNode, targetPrefix, 'material.emissive', axes.r, axes.g, axes.b);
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
