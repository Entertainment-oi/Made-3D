import { StandardMaterial } from '../../made3d.module.js';
import { viewport, sceneStore, shaderEditor } from '../store.js';
import {
  NodeShaderMaterial,
  SHADER_TEMPLATES,
  createDefaultShaderGraph,
  cloneShaderGraph,
  compileShaderGraph,
} from '../../src/modules/stylized.js';
import { getTexturePreset } from '../sceneActions.js';

function nextShaderId() {
  let maxN = sceneStore.shaderCounter || 0;
  for (const s of sceneStore.shaders) {
    const m = String(s?.id || '').match(/^shader_(\d+)$/);
    if (m) maxN = Math.max(maxN, Number(m[1]));
  }
  sceneStore.shaderCounter = maxN + 1;
  return `shader_${sceneStore.shaderCounter}`;
}

export function listShaders() {
  return sceneStore.shaders;
}

export function findShaderById(id) {
  if (!id) return null;
  return sceneStore.shaders.find((s) => s && s.id === id) || null;
}

export function createShaderAsset({
  id = null,
  name = '',
  templateId = 'principled',
  graph = null,
  color = null,
  roughness = null,
  metallic = null,
} = {}) {
  const finalId = id && !findShaderById(id) ? id : nextShaderId();
  const tpl = SHADER_TEMPLATES.find((t) => t.id === templateId);
  const index = sceneStore.shaders.length + 1;
  const baseName = String(name || '').trim() || (tpl && templateId !== 'principled' ? tpl.name : `Shader ${index}`);
  const finalGraph = graph
    ? cloneShaderGraph(graph)
    : createDefaultShaderGraph(templateId, {
      color: color || '#60a5fa',
      roughness: roughness ?? 0.42,
      metallic: metallic ?? 0.0,
    });
  const asset = {
    id: finalId,
    name: baseName,
    graph: finalGraph,
  };
  sceneStore.shaders.push(asset);
  return asset;
}

export function duplicateShaderAsset(shaderId) {
  const src = findShaderById(shaderId);
  if (!src) return null;
  return createShaderAsset({
    name: `${src.name} copia`,
    graph: src.graph,
  });
}

export function renameShaderAsset(shaderId, nextName) {
  const asset = findShaderById(shaderId);
  if (!asset) return null;
  const clean = String(nextName || '').trim();
  if (!clean) return asset;
  asset.name = clean;
  forEachSceneMaterial((mat) => {
    if (mat?.isNodeShaderMaterial && mat.shaderId === shaderId) {
      mat.shaderName = clean;
      mat.name = clean;
    }
  });
  return asset;
}

export function deleteShaderAsset(shaderId) {
  const idx = sceneStore.shaders.findIndex((s) => s && s.id === shaderId);
  if (idx < 0) return false;
  sceneStore.shaders.splice(idx, 1);

  if (shaderEditor.activeShaderId === shaderId) {
    shaderEditor.activeShaderId = sceneStore.shaders[0]?.id || null;
  }

  forEachSceneMesh((mesh) => {
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let changed = false;
    const next = mats.map((mat) => {
      if (mat?.isNodeShaderMaterial && mat.shaderId === shaderId) {
        changed = true;
        return new StandardMaterial({
          name: mat.name || '',
          color: mat.color ? mat.color.getHex() : 0x60a5fa,
          roughness: mat.roughness ?? 0.45,
          metalness: mat.metalness ?? 0,
          opacity: mat.opacity ?? 1,
          map: mat.map || null,
        });
      }
      return mat;
    });
    if (changed) {
      mesh.material = Array.isArray(mesh.material) ? next : next[0];
    }
  });
  return true;
}

export function ensureShaderAssetForMaterial(mat) {
  if (!mat) return null;
  if (mat.isNodeShaderMaterial && mat.shaderId) {
    const existing = findShaderById(mat.shaderId);
    if (existing) return existing;
  }
  const colorHex = mat.color ? `#${mat.color.getHexString()}` : '#60a5fa';
  const asset = createShaderAsset({
    id: mat.shaderId || null,
    name: mat.shaderName || mat.name || '',
    templateId: 'principled',
    graph: mat.isNodeShaderMaterial ? mat.graph : null,
    color: colorHex,
    roughness: mat.roughness ?? 0.42,
    metallic: mat.metalness ?? 0.0,
  });
  if (mat.isNodeShaderMaterial) {
    mat.shaderId = asset.id;
    mat.shaderName = asset.name;
  }
  return asset;
}

export function getFirstMesh(obj) {
  if (!obj) return null;
  if (obj.isMesh) return obj;
  let found = null;
  obj.traverse?.((n) => {
    if (!found && n.isMesh && !n.userData?.isSkeletonHelper && !n.userData?.isIkHelper) {
      found = n;
    }
  });
  return found;
}

export function getObjectShaderId(obj) {
  const mesh = getFirstMesh(obj);
  if (!mesh || !mesh.material) return null;
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  return mat?.isNodeShaderMaterial ? (mat.shaderId || null) : null;
}

function forEachSceneMesh(cb) {
  const visited = new Set();
  const walk = (root) => {
    root?.traverse?.((n) => {
      if (!n?.isMesh || visited.has(n)) return;
      if (n.userData?.isSkeletonHelper || n.userData?.isIkHelper) return;
      visited.add(n);
      cb(n);
    });
  };
  for (const root of sceneStore.userObjects || []) walk(root);
  if (visited.size === 0 && viewport.scene) walk(viewport.scene);
}

function forEachSceneMaterial(cb) {
  const seen = new Set();
  forEachSceneMesh((mesh) => {
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (mat && !seen.has(mat)) {
        seen.add(mat);
        cb(mat, mesh);
      }
    }
  });
}

function createMaterialInstanceFromAsset(asset, prevMat = null) {
  const mat = new NodeShaderMaterial({
    name: asset.name,
    shaderId: asset.id,
    shaderName: asset.name,
    graph: asset.graph,
    map: prevMat?.map || null,
    opacity: prevMat?.opacity ?? 1,
    wireframe: Boolean(prevMat?.wireframe),
    side: prevMat?.side || 'front',
    fog: prevMat?.fog ?? true,
    receiveShadow: prevMat?.receiveShadow ?? true,
  });
  if (prevMat?.userData?.texturePreset && prevMat.userData.texturePreset !== 'none') {
    mat.userData = { ...(mat.userData || {}), texturePreset: prevMat.userData.texturePreset };
    mat.map = getTexturePreset(prevMat.userData.texturePreset);
  }
  return mat;
}

export function assignShaderToObject(obj, shaderId) {
  const asset = findShaderById(shaderId);
  if (!obj || !asset) return 0;
  let updatedMeshes = 0;
  const cache = new Map();
  obj.traverse?.((node) => {
    if (!node?.isMesh) return;
    if (node.userData?.isSkeletonHelper || node.userData?.isIkHelper) return;
    const convertOne = (prevMat) => {
      if (!prevMat) return createMaterialInstanceFromAsset(asset, null);
      if (prevMat.isNodeShaderMaterial && prevMat.shaderId === asset.id) {
        prevMat.shaderName = asset.name;
        prevMat.setGraph(asset.graph, { structural: true });
        return prevMat;
      }
      const key = prevMat.map ? `m_${prevMat.map.id || prevMat.id}` : `plain_${prevMat.side || 'front'}_${prevMat.wireframe ? 1 : 0}`;
      let created = cache.get(key);
      if (!created) {
        created = createMaterialInstanceFromAsset(asset, prevMat);
        cache.set(key, created);
      }
      return created;
    };
    if (Array.isArray(node.material)) {
      node.material = node.material.map(convertOne);
    } else {
      node.material = convertOne(node.material);
    }
    updatedMeshes++;
  });
  return updatedMeshes;
}

export function assignShaderToScene(shaderId) {
  const asset = findShaderById(shaderId);
  if (!asset) return 0;
  let count = 0;
  for (const obj of sceneStore.userObjects || []) {
    count += assignShaderToObject(obj, shaderId);
  }
  return count;
}

export function convertObjectToNodeShader(obj, templateId = 'principled') {
  const mesh = getFirstMesh(obj);
  const firstMat = mesh ? (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) : null;
  if (firstMat?.isNodeShaderMaterial) {
    const asset = ensureShaderAssetForMaterial(firstMat);
    if (asset) {
      assignShaderToObject(obj, asset.id);
      return asset;
    }
  }
  const colorHex = firstMat?.color ? `#${firstMat.color.getHexString()}` : '#60a5fa';
  const asset = createShaderAsset({
    templateId,
    name: obj?.name ? `Shader ${obj.name}` : '',
    color: colorHex,
    roughness: firstMat?.roughness ?? 0.42,
    metallic: firstMat?.metalness ?? 0.0,
  });
  if (obj) assignShaderToObject(obj, asset.id);
  return asset;
}

export function applyShaderGraphUpdate(shaderId, nextGraph, { structural = true } = {}) {
  const asset = findShaderById(shaderId);
  if (!asset) return null;
  const clean = cloneShaderGraph(nextGraph);
  asset.graph = clean;

  let compileResult = null;
  let appliedAny = false;
  forEachSceneMaterial((mat) => {
    if (mat?.isNodeShaderMaterial && mat.shaderId === shaderId) {
      mat.shaderName = asset.name;
      const res = mat.setGraph(clean, { structural });
      if (res && !compileResult) compileResult = res;
      appliedAny = true;
    }
  });

  if (!appliedAny || !compileResult) {
    compileResult = compileShaderGraph(clean);
  }
  return compileResult;
}

export function ensureActiveShader({ forObject = null } = {}) {
  if (forObject) {
    const objShaderId = getObjectShaderId(forObject);
    if (objShaderId && findShaderById(objShaderId)) {
      shaderEditor.activeShaderId = objShaderId;
      return findShaderById(objShaderId);
    }
  }
  if (shaderEditor.activeShaderId && findShaderById(shaderEditor.activeShaderId)) {
    return findShaderById(shaderEditor.activeShaderId);
  }
  if (sceneStore.shaders.length > 0) {
    shaderEditor.activeShaderId = sceneStore.shaders[0].id;
    return sceneStore.shaders[0];
  }
  if (forObject) {
    const asset = convertObjectToNodeShader(forObject, 'principled');
    shaderEditor.activeShaderId = asset.id;
    return asset;
  }
  const asset = createShaderAsset({ name: 'Shader 1', templateId: 'principled' });
  shaderEditor.activeShaderId = asset.id;
  return asset;
}

export function exportShaderLibraryData() {
  return {
    shaderCounter: sceneStore.shaderCounter || 0,
    shaders: sceneStore.shaders.map((s) => ({
      id: s.id,
      name: s.name,
      graph: cloneShaderGraph(s.graph),
    })),
  };
}

export function restoreShaderLibraryData(data) {
  sceneStore.shaders = [];
  sceneStore.shaderCounter = Number(data?.shaderCounter) || 0;
  sceneStore.shaderSessionEpoch = (Number(sceneStore.shaderSessionEpoch) || 0) + 1;
  const rawList = Array.isArray(data?.shaders) ? data.shaders : [];
  for (const item of rawList) {
    if (!item || !item.id) continue;
    sceneStore.shaders.push({
      id: String(item.id),
      name: String(item.name || 'Shader'),
      graph: cloneShaderGraph(item.graph),
    });
  }
  shaderEditor.activeShaderId = sceneStore.shaders[0]?.id || null;
}
