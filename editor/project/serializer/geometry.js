import {
  Geometry,
  BufferAttribute,
  loadTextGeometry,
} from '../../../made3d.module.js';
import { EditableMesh } from '../../../src/modules/modeling.js';
import { encodeTypedArray, decodeTypedArray } from './buffers.js';

export function serializeEditableMesh(em, { binaryTypedArrays = false } = {}) {
  if (!em) return null;
  const vertCount = em.verts ? em.verts.length : 0;
  const vertsArr = new Float32Array(vertCount * 3);
  for (let i = 0; i < vertCount; i++) {
    const v = em.verts[i];
    vertsArr[i * 3] = v.x;
    vertsArr[i * 3 + 1] = v.y;
    vertsArr[i * 3 + 2] = v.z;
  }

  const faces = em.faces || [];
  let totalFaceIndices = 0;
  let maxFaceVertIdx = 0;
  let maxFaceSize = 0;
  let uniformSize = faces.length ? faces[0].length : 0;
  for (let i = 0; i < faces.length; i++) {
    const f = faces[i];
    const fLen = f.length;
    totalFaceIndices += fLen;
    if (fLen !== uniformSize) uniformSize = 0;
    if (fLen > maxFaceSize) maxFaceSize = fLen;
    for (let j = 0; j < fLen; j++) {
      if (f[j] > maxFaceVertIdx) maxFaceVertIdx = f[j];
    }
  }

  const useU16 = maxFaceVertIdx < 65536 && vertCount < 65536;
  const faceIdxArr = useU16 ? new Uint16Array(totalFaceIndices) : new Uint32Array(totalFaceIndices);
  const faceSizesArr =
    uniformSize > 0
      ? null
      : maxFaceSize > 255
      ? new Uint16Array(faces.length)
      : new Uint8Array(faces.length);
  let cursor = 0;
  for (let i = 0; i < faces.length; i++) {
    const f = faces[i];
    if (faceSizesArr) faceSizesArr[i] = f.length;
    for (let j = 0; j < f.length; j++) {
      faceIdxArr[cursor++] = f[j];
    }
  }

  let faceUvsEnc = null;
  if (em.faceUvs && em.faceUvs.length === faces.length && totalFaceIndices > 0) {
    const uvArr = new Float32Array(totalFaceIndices * 2);
    let uvCursor = 0;
    let validUvs = true;
    for (let i = 0; i < faces.length; i++) {
      const uvs = em.faceUvs[i];
      if (!uvs || uvs.length !== faces[i].length) {
        validUvs = false;
        break;
      }
      for (let j = 0; j < uvs.length; j++) {
        uvArr[uvCursor++] = uvs[j][0];
        uvArr[uvCursor++] = uvs[j][1];
      }
    }
    if (validUvs) {
      faceUvsEnc = encodeTypedArray(uvArr, { binary: binaryTypedArrays });
    }
  }

  const looseCount = em.looseEdges ? em.looseEdges.length : 0;
  let looseEnc = null;
  if (looseCount > 0) {
    let maxLooseIdx = 0;
    for (let i = 0; i < looseCount; i++) {
      const e = em.looseEdges[i];
      if (e[0] > maxLooseIdx) maxLooseIdx = e[0];
      if (e[1] > maxLooseIdx) maxLooseIdx = e[1];
    }
    const looseArr =
      maxLooseIdx < 65536 && vertCount < 65536
        ? new Uint16Array(looseCount * 2)
        : new Uint32Array(looseCount * 2);
    for (let i = 0; i < looseCount; i++) {
      looseArr[i * 2] = em.looseEdges[i][0];
      looseArr[i * 2 + 1] = em.looseEdges[i][1];
    }
    looseEnc = encodeTypedArray(looseArr, { binary: binaryTypedArrays });
  }

  const out = {
    __m3dMesh: 1,
    verts: encodeTypedArray(vertsArr, { binary: binaryTypedArrays }),
    faces: encodeTypedArray(faceIdxArr, { binary: binaryTypedArrays }),
  };
  if (uniformSize > 0) out.uniformFaceSize = uniformSize;
  else if (faceSizesArr && faceSizesArr.length > 0) {
    out.faceSizes = encodeTypedArray(faceSizesArr, { binary: binaryTypedArrays });
  }
  if (faceUvsEnc) out.faceUvs = faceUvsEnc;
  if (looseEnc) out.looseEdges = looseEnc;
  if (em.creases && em.creases.size) {
    out.creases = Array.from(em.creases.entries());
  }
  if (em.autoSmoothCos !== undefined && em.autoSmoothCos !== null) {
    out.autoSmoothCos = em.autoSmoothCos;
  }
  return out;
}

export function deserializeEditableMesh(data) {
  if (!data) return null;
  if (data.__m3dMesh === 1) {
    const vertsArr = decodeTypedArray(data.verts) || [];
    const vertCount = Math.floor(vertsArr.length / 3);
    const verts = new Array(vertCount);
    for (let i = 0; i < vertCount; i++) {
      verts[i] = { x: vertsArr[i * 3], y: vertsArr[i * 3 + 1], z: vertsArr[i * 3 + 2] };
    }

    const faceIdxArr = decodeTypedArray(data.faces) || [];
    const uniformSize = Number(data.uniformFaceSize) | 0;
    const faceSizesArr = data.faceSizes ? decodeTypedArray(data.faceSizes) : null;
    const faces = [];
    if (uniformSize > 0) {
      const fCount = Math.floor(faceIdxArr.length / uniformSize);
      for (let i = 0; i < fCount; i++) {
        const off = i * uniformSize;
        const f = new Array(uniformSize);
        for (let j = 0; j < uniformSize; j++) f[j] = faceIdxArr[off + j];
        faces.push(f);
      }
    } else if (faceSizesArr) {
      let cursor = 0;
      for (let i = 0; i < faceSizesArr.length; i++) {
        const len = faceSizesArr[i] | 0;
        const f = new Array(len);
        for (let j = 0; j < len; j++) f[j] = faceIdxArr[cursor++];
        faces.push(f);
      }
    }

    let faceUvs = null;
    if (data.faceUvs) {
      const uvArr = decodeTypedArray(data.faceUvs);
      if (uvArr) {
        faceUvs = new Array(faces.length);
        let uvCursor = 0;
        for (let i = 0; i < faces.length; i++) {
          const len = faces[i].length;
          const uvs = new Array(len);
          for (let j = 0; j < len; j++) {
            uvs[j] = [uvArr[uvCursor++], uvArr[uvCursor++]];
          }
          faceUvs[i] = uvs;
        }
      }
    }

    const looseEdges = [];
    if (data.looseEdges) {
      const looseArr = decodeTypedArray(data.looseEdges);
      if (looseArr) {
        for (let i = 0; i + 1 < looseArr.length; i += 2) {
          looseEdges.push([looseArr[i], looseArr[i + 1]]);
        }
      }
    }

    const creases = new Map(data.creases || []);
    const em = new EditableMesh(verts, faces, faceUvs, looseEdges, creases);
    if (data.autoSmoothCos !== undefined && data.autoSmoothCos !== null) {
      em.autoSmoothCos = data.autoSmoothCos;
    }
    return em;
  }

  const verts = (data.verts || []).map((v) => ({ x: v[0], y: v[1], z: v[2] }));
  const faces = (data.faces || []).map((f) => f.slice());
  const faceUvs = data.faceUvs ? data.faceUvs.map((uvs) => uvs.map((uv) => [uv[0], uv[1]])) : null;
  const looseEdges = (data.looseEdges || []).map((e) => [e[0], e[1]]);
  const creases = new Map(data.creases || []);
  const em = new EditableMesh(verts, faces, faceUvs, looseEdges, creases);
  if (data.autoSmoothCos !== undefined && data.autoSmoothCos !== null) {
    em.autoSmoothCos = data.autoSmoothCos;
  }
  return em;
}

export function serializeGeometry(geo, { binaryTypedArrays = false } = {}) {
  if (!geo) return null;
  if (geo.isTextGeometry && geo.textOptions) {
    return {
      kind: 'text',
      textOptions: { ...geo.textOptions },
    };
  }

  const attributes = {};
  for (const [name, attr] of Object.entries(geo.attributes || {})) {
    if (!attr || !attr.array) continue;
    attributes[name] = {
      itemSize: attr.itemSize,
      normalized: Boolean(attr.normalized),
      data: encodeTypedArray(attr.array, { binary: binaryTypedArrays }),
    };
  }

  const morphAttributes = {};
  if (geo.morphAttributes) {
    for (const [key, list] of Object.entries(geo.morphAttributes)) {
      if (!Array.isArray(list) || !list.length) continue;
      morphAttributes[key] = list.map((attr) => ({
        itemSize: attr.itemSize,
        normalized: Boolean(attr.normalized),
        data: encodeTypedArray(attr.array, { binary: binaryTypedArrays }),
      }));
    }
  }

  return {
    kind: 'buffer',
    attributes,
    index: geo.index && geo.index.array ? encodeTypedArray(geo.index.array, { binary: binaryTypedArrays }) : null,
    morphAttributes,
    morphTargetsRelative: geo.morphTargetsRelative !== false,
    modifiedBySculpt: Boolean(geo._modifiedBySculpt),
  };
}

export async function deserializeGeometry(data) {
  if (!data) return null;
  if (data.kind === 'text' && data.textOptions) {
    const { TextGeometry } = await loadTextGeometry();
    return new TextGeometry({ ...data.textOptions });
  }
  const geo = new Geometry();
  geo.morphTargetsRelative = data.morphTargetsRelative !== false;
  if (data.modifiedBySculpt) geo._modifiedBySculpt = true;

  for (const [name, attr] of Object.entries(data.attributes || {})) {
    const arr = decodeTypedArray(attr.data);
    if (arr) {
      const ba = new BufferAttribute(arr, attr.itemSize || 3, Boolean(attr.normalized));
      geo.attributes[name] = ba;
    }
  }
  if (data.index) {
    const idxArr = decodeTypedArray(data.index);
    if (idxArr) geo.setIndex(idxArr);
  }
  if (data.morphAttributes) {
    for (const [key, list] of Object.entries(data.morphAttributes)) {
      geo.morphAttributes[key] = (list || []).map((attr) => {
        const arr = decodeTypedArray(attr.data);
        return new BufferAttribute(arr, attr.itemSize || 3, Boolean(attr.normalized));
      });
    }
  }
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}
