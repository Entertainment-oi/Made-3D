import {
  Geometry,
  BufferAttribute,
  loadTextGeometry,
} from '../../../made3d.module.js';
import { EditableMesh } from '../../../src/modules/modeling.js';
import { encodeTypedArray, decodeTypedArray } from './buffers.js';

export function serializeEditableMesh(em) {
  if (!em) return null;
  return {
    verts: em.verts.map((v) => [v.x, v.y, v.z]),
    faces: em.faces.map((f) => f.slice()),
    faceUvs: em.faceUvs ? em.faceUvs.map((uvs) => uvs.map((uv) => [uv[0], uv[1]])) : null,
    looseEdges: em.looseEdges ? em.looseEdges.map((e) => [e[0], e[1]]) : [],
    creases: em.creases && em.creases.size ? Array.from(em.creases.entries()) : [],
    autoSmoothCos: em.autoSmoothCos ?? null,
  };
}

export function deserializeEditableMesh(data) {
  if (!data) return null;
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
