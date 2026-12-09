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

function ensureUniqueShaderName(desiredName) {
  const raw = String(desiredName || '').trim() || 'Shader';
  const existing = new Set(
    (sceneStore.shaders || [])
      .map((s) => String(s?.name || '').trim().toLowerCase())
      .filter(Boolean)
  );
  if (!existing.has(raw.toLowerCase())) return raw;
  let n = 2;
  while (existing.has(`${raw} ${n}`.toLowerCase())) {
    n++;
  }
  return `${raw} ${n}`;
}

export function createShaderAsset({
  id = null,
  name = '',
  templateId = 'principled',
  graph = null,
  color = null,
  roughness = null,
  metallic = null,
  forObject = null,
} = {}) {
  const finalId = id && !findShaderById(id) ? id : nextShaderId();
  const tpl = SHADER_TEMPLATES.find((t) => t.id === templateId);
  const index = sceneStore.shaders.length + 1;
  const fallbackName = forObject?.name
    ? `Shader ${forObject.name}`
    : (tpl && templateId !== 'principled' ? tpl.name : `Shader ${index}`);
  const baseName = ensureUniqueShaderName(String(name || '').trim() || fallbackName);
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

function createStandardMaterialFromNode(mat) {
  const std = new StandardMaterial({
    name: mat.name || '',
    color: mat.color ? mat.color.getHex() : 0x60a5fa,
    roughness: mat.roughness ?? 0.45,
    metalness: mat.metalness ?? 0,
    opacity: mat.opacity ?? 1,
    wireframe: Boolean(mat.wireframe),
    side: mat.side || 'front',
    fog: mat.fog ?? true,
    receiveShadow: mat.receiveShadow ?? true,
    map: mat.map || null,
  });
  if (mat.userData?.texturePreset && mat.userData.texturePreset !== 'none') {
    std.userData = { ...(std.userData || {}), texturePreset: mat.userData.texturePreset };
  }
  return std;
}

export function deleteShaderAsset(shaderId) {
  const idx = sceneStore.shaders.findIndex((s) => s && s.id === shaderId);
  if (idx < 0) return false;
  sceneStore.shaders.splice(idx, 1);

  if (shaderEditor.activeShaderId === shaderId) {
    shaderEditor.activeShaderId = sceneStore.shaders[0]?.id || null;
  }
  if (sceneStore.sceneShaderId === shaderId) {
    sceneStore.sceneShaderId = null;
  }

  forEachSceneMesh((mesh) => {
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let changed = false;
    const next = mats.map((mat) => {
      if (mat?.isNodeShaderMaterial && mat.shaderId === shaderId) {
        changed = true;
        if (mesh.isParticleMesh && mesh.userData?.particleEmitter) {
          return mesh.userData.particleEmitter.restoreDefaultMaterial();
        }
        return createStandardMaterialFromNode(mat);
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

export function getSceneMeshCount() {
  let count = 0;
  forEachSceneMesh(() => { count++; });
  return count;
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

function createMaterialInstanceFromAsset(asset, prevMat = null, mesh = null) {
  const isParticleQuad = Boolean(mesh?.isParticleMesh && mesh.userData?.particleEmitter?.shape === 'quad');
  const mat = new NodeShaderMaterial({
    name: asset.name,
    shaderId: asset.id,
    shaderName: asset.name,
    graph: asset.graph,
    map: prevMat?.map || null,
    opacity: prevMat?.opacity ?? 1,
    wireframe: Boolean(prevMat?.wireframe),
    side: isParticleQuad ? 'double' : (prevMat?.side || 'front'),
    fog: prevMat?.fog ?? true,
    receiveShadow: prevMat?.receiveShadow ?? true,
  });
  if (prevMat?.userData?.texturePreset && prevMat.userData.texturePreset !== 'none') {
    mat.userData = { ...(mat.userData || {}), texturePreset: prevMat.userData.texturePreset };
    mat.map = getTexturePreset(prevMat.userData.texturePreset);
  }
  return mat;
}

function collectAssignableObjects(nodes = sceneStore.userObjects, out = [], seen = new Set()) {
  for (const node of nodes || []) {
    if (!node || seen.has(node)) continue;
    if (node.isFolder) {
      collectAssignableObjects(node.children || [], out, seen);
    } else {
      seen.add(node);
      out.push(node);
    }
  }
  return out;
}

export function getShaderAssignedObjects(shaderId) {
  if (!shaderId) return [];
  const objs = collectAssignableObjects();
  const matched = [];
  for (const obj of objs) {
    let hasShader = false;
    obj.traverse?.((node) => {
      if (hasShader || !node?.isMesh) return;
      if (node.userData?.isSkeletonHelper || node.userData?.isIkHelper) return;
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const mat of mats) {
        if (mat?.isNodeShaderMaterial && mat.shaderId === shaderId) {
          hasShader = true;
          break;
        }
      }
    });
    if (hasShader) matched.push(obj);
  }
  return matched;
}

export function isShaderAppliedToWholeScene(shaderId) {
  if (!shaderId || sceneStore.sceneShaderId !== shaderId) return false;
  let meshCount = 0;
  let allUseShader = true;
  forEachSceneMesh((mesh) => {
    meshCount++;
    if (!allUseShader) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const validMats = mats.filter(Boolean);
    if (!validMats.length) {
      allUseShader = false;
      return;
    }
    for (const mat of validMats) {
      if (!mat.isNodeShaderMaterial || mat.shaderId !== shaderId) {
        allUseShader = false;
        return;
      }
    }
  });
  return meshCount > 0 && allUseShader;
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
      if (!prevMat) return createMaterialInstanceFromAsset(asset, null, node);
      if (prevMat.isNodeShaderMaterial && prevMat.shaderId === asset.id) {
        prevMat.shaderName = asset.name;
        prevMat.setGraph(asset.graph, { structural: true });
        return prevMat;
      }
      const isPQuad = node.isParticleMesh && node.userData?.particleEmitter?.shape === 'quad';
      const key = `${prevMat.map ? `m_${prevMat.map.id || prevMat.id}` : `plain_${prevMat.side || 'front'}_${prevMat.wireframe ? 1 : 0}`}_${isPQuad ? 'pq' : 'm'}`;
      let created = cache.get(key);
      if (!created) {
        created = createMaterialInstanceFromAsset(asset, prevMat, node);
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
  if (updatedMeshes > 0 && sceneStore.sceneShaderId) {
    sceneStore.sceneShaderId = null;
  }
  return updatedMeshes;
}

export function removeShaderFromObject(obj, shaderId = null) {
  const targetId = shaderId || getObjectShaderId(obj);
  if (!obj || !targetId) return 0;
  let updatedMeshes = 0;
  obj.traverse?.((node) => {
    if (!node?.isMesh) return;
    if (node.userData?.isSkeletonHelper || node.userData?.isIkHelper) return;
    const mats = Array.isArray(node.material) ? node.material : [node.material];
    let changed = false;
    const next = mats.map((mat) => {
      if (mat?.isNodeShaderMaterial && mat.shaderId === targetId) {
        changed = true;
        if (node.isParticleMesh && node.userData?.particleEmitter) {
          return node.userData.particleEmitter.restoreDefaultMaterial();
        }
        return createStandardMaterialFromNode(mat);
      }
      return mat;
    });
    if (changed) {
      node.material = Array.isArray(node.material) ? next : next[0];
      updatedMeshes++;
    }
  });
  if (updatedMeshes > 0 && sceneStore.sceneShaderId === shaderId) {
    sceneStore.sceneShaderId = null;
  }
  return updatedMeshes;
}

export function assignShaderToScene(shaderId) {
  const asset = findShaderById(shaderId);
  if (!asset) return 0;
  let count = 0;
  for (const obj of sceneStore.userObjects || []) {
    count += assignShaderToObject(obj, shaderId);
  }
  if (count > 0) {
    sceneStore.sceneShaderId = shaderId;
  }
  return count;
}

export function removeShaderFromScene(shaderId) {
  if (!shaderId) return 0;
  let updatedMeshes = 0;
  forEachSceneMesh((mesh) => {
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let changed = false;
    const next = mats.map((mat) => {
      if (mat?.isNodeShaderMaterial && mat.shaderId === shaderId) {
        changed = true;
        if (mesh.isParticleMesh && mesh.userData?.particleEmitter) {
          return mesh.userData.particleEmitter.restoreDefaultMaterial();
        }
        return createStandardMaterialFromNode(mat);
      }
      return mat;
    });
    if (changed) {
      mesh.material = Array.isArray(mesh.material) ? next : next[0];
      updatedMeshes++;
    }
  });
  if (sceneStore.sceneShaderId === shaderId) {
    sceneStore.sceneShaderId = null;
  }
  return updatedMeshes;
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
    if (getFirstMesh(forObject)) {
      const asset = convertObjectToNodeShader(forObject, 'principled');
      shaderEditor.activeShaderId = asset.id;
      return asset;
    }
  }
  if (shaderEditor.activeShaderId && findShaderById(shaderEditor.activeShaderId)) {
    return findShaderById(shaderEditor.activeShaderId);
  }
  if (sceneStore.shaders.length > 0) {
    shaderEditor.activeShaderId = sceneStore.shaders[0].id;
    return sceneStore.shaders[0];
  }
  const asset = createShaderAsset({ name: 'Shader 1', templateId: 'principled' });
  shaderEditor.activeShaderId = asset.id;
  return asset;
}

export function exportShaderLibraryData() {
  return {
    shaderCounter: sceneStore.shaderCounter || 0,
    sceneShaderId: sceneStore.sceneShaderId || null,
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
  sceneStore.sceneShaderId = data?.sceneShaderId ? String(data.sceneShaderId) : null;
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
