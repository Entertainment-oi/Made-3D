import { Painter } from '../../src/modules/paint.js';

let _spaceSeq = 0;

export function resolveTextureSpaceOwner(mesh, { scene = null, findOwningUserRoot = null } = {}) {
  if (!mesh) return null;
  let cur = mesh.parent;
  let folderOwner = null;
  while (cur && cur !== scene) {
    if (cur.isFolder) {
      folderOwner = cur;
      break;
    }
    cur = cur.parent;
  }
  if (folderOwner) return folderOwner;

  if (typeof findOwningUserRoot === 'function') {
    const userRoot = findOwningUserRoot(mesh);
    if (userRoot && userRoot !== mesh && Painter.collectTargets(userRoot).length >= 2) {
      return userRoot;
    }
  }
  return mesh;
}

export function getOrCreatePaintSpaceId(owner) {
  if (!owner) return 'spc_none';
  if (!owner.userData) owner.userData = {};
  if (!owner.userData.paintSpaceId) {
    _spaceSeq += 1;
    const raw = owner.uuid || owner.id || `${Date.now().toString(36)}_${_spaceSeq}`;
    owner.userData.paintSpaceId = `spc_${String(raw)}`;
  }
  return String(owner.userData.paintSpaceId);
}

export function ensureTextureSpaceState(sceneStore, spaceId) {
  if (!sceneStore) return { folderCounter: 0, folders: [] };
  if (!sceneStore.textureSpaces || typeof sceneStore.textureSpaces !== 'object') {
    sceneStore.textureSpaces = {};
  }
  const key = String(spaceId || 'spc_none');
  let entry = sceneStore.textureSpaces[key];
  if (!entry || typeof entry !== 'object') {
    entry = { folderCounter: 0, folders: [] };
    sceneStore.textureSpaces[key] = entry;
  }
  if (!Array.isArray(entry.folders)) entry.folders = [];
  if (!Number.isFinite(entry.folderCounter)) entry.folderCounter = entry.folders.length;
  return entry;
}

export function createTextureFolder(sceneStore, spaceId, name) {
  const space = ensureTextureSpaceState(sceneStore, spaceId);
  space.folderCounter += 1;
  const clean = String(name || '').trim() || `Carpeta ${space.folderCounter}`;
  const folder = {
    id: `tfol_${space.folderCounter}_${Date.now().toString(36)}`,
    name: clean,
    collapsed: false,
  };
  space.folders.push(folder);
  return folder;
}

export function renameTextureFolder(sceneStore, spaceId, folderId, nextName) {
  const space = ensureTextureSpaceState(sceneStore, spaceId);
  const folder = space.folders.find((f) => f.id === folderId);
  const clean = String(nextName || '').trim();
  if (!folder || !clean) return null;
  folder.name = clean;
  return folder;
}

export function toggleTextureFolderCollapsed(sceneStore, spaceId, folderId, forceState = null) {
  const space = ensureTextureSpaceState(sceneStore, spaceId);
  const folder = space.folders.find((f) => f.id === folderId);
  if (!folder) return null;
  folder.collapsed = forceState === null ? !folder.collapsed : Boolean(forceState);
  return folder;
}

export function moveTextureToFolder(tex, spaceId, folderId = null) {
  if (!tex) return false;
  if (!tex.userData) tex.userData = {};
  if (spaceId) tex.userData.paintSpaceId = String(spaceId);
  tex.userData.paintFolderId = folderId ? String(folderId) : null;
  return true;
}

export function deleteTextureFolder(sceneStore, spaceId, folderId, spaceTextures = []) {
  const space = ensureTextureSpaceState(sceneStore, spaceId);
  const target = space.folders.find((f) => f.id === folderId);
  if (!target) return null;
  for (const tex of spaceTextures || []) {
    if (tex?.userData?.paintFolderId === folderId) {
      tex.userData.paintFolderId = null;
    }
  }
  for (const tex of sceneStore?.paintTextures || []) {
    if (tex?.userData?.paintSpaceId === spaceId && tex?.userData?.paintFolderId === folderId) {
      tex.userData.paintFolderId = null;
    }
  }
  space.folders = space.folders.filter((f) => f.id !== folderId);
  return target;
}

export function collectSpaceTextures(spaceOwner, { sceneStore } = {}) {
  if (!spaceOwner) return { spaceId: null, space: null, textures: [] };
  const spaceId = getOrCreatePaintSpaceId(spaceOwner);
  const space = ensureTextureSpaceState(sceneStore, spaceId);
  const validFolderIds = new Set(space.folders.map((f) => f.id));

  const seen = new Set();
  const list = [];
  const pushTex = (tex, fallbackLabel, adoptUnscoped = false) => {
    if (!tex || !tex.isTexture || seen.has(tex)) return;
    if (!tex.userData) tex.userData = {};
    if (!tex.userData.paintSpaceId && adoptUnscoped) {
      tex.userData.paintSpaceId = spaceId;
    }
    if (tex.userData.paintSpaceId !== spaceId) return;
    seen.add(tex);
    if (tex.userData.paintFolderId && !validFolderIds.has(tex.userData.paintFolderId)) {
      tex.userData.paintFolderId = null;
    }
    if (!tex.userData.customName && !tex.name && fallbackLabel) {
      tex.userData.customName = fallbackLabel;
    }
    list.push(tex);
  };

  const targets = Painter.collectTargets(spaceOwner);
  const nodes = targets.length ? targets : [spaceOwner];
  for (const node of nodes) {
    if (!node || !node.isMesh) continue;
    const mats = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
    for (const m of mats) {
      if (m?.map) pushTex(m.map, node.name || 'Textura', true);
    }
  }

  if (Array.isArray(sceneStore?.paintTextures)) {
    for (const tex of sceneStore.paintTextures) {
      pushTex(tex, 'Textura', false);
    }
  }

  return { spaceId, space, textures: list };
}
