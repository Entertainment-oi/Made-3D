import {
  Painter,
  PAINT_BRUSH_PRESETS,
  PAINT_SYMMETRIES,
  PAINT_MODES,
  PAINT_RESOLUTIONS,
  rgbToHex,
} from '../src/modules/paint.js';
import { isCssLandscape90 } from '../made3d.module.js';
import { rectToLogicalRect } from './ui/webControls.js';
import { dom, setStatus, syncMeshTargetSelect, escapeHtml, downloadBlob } from './dom.js';
import {
  viewport,
  sceneStore,
  cameraView,
  sculpt,
  edit,
  rig,
  paint,
  isMeshVisibleInHierarchy,
  findOwningUserRoot,
} from './store.js';
import { history } from './history.js';
import { selectObject } from './viewport.js';
import { exitCameraView } from './cameraView.js';
import { setSculptMode } from './sculptController.js';
import { setEditMode } from './editController.js';
import { syncSelectedUI, syncAppModeUI, syncGizmoXyzPanel, renderObjectList } from './inspectorUI.js';
import { syncRangeVisual, syncAllRanges } from './ui/rangeControls.js';
import {
  renderColorWheel,
  updateColorControls,
  bindPaintColorControls,
} from './paint/colorWheel.js';
import {
  clearPendingUvPreviewTimers,
  clearPendingUvTimerOnly,
  updatePaintUvPreview,
  scheduleUvPreviewUpdate,
  closePaintUvModal,
  bindPaintUvControls,
} from './paint/uvPreview.js';

let _bound = false;
let _pendingTexSetupMesh = null;
let _pendingTexSetupCallback = null;
let _pendingTexSetupForceNew = false;
let _lastTexBgChoice = 'uv-only';
let _declinedSetupMeshes = new WeakSet();
let _activeGroupFilter = 'all';
let _inlineFormState = null;

function getPrimaryMat(mesh) {
  return Array.isArray(mesh?.material) ? mesh.material[0] : mesh?.material;
}

function getPrimaryTex(mesh) {
  return getPrimaryMat(mesh)?.map || null;
}

export function hasMeshTexture(mesh) {
  return Boolean(getPrimaryTex(mesh));
}

function getMeshBaseColorHex(mesh) {
  const c = getPrimaryMat(mesh)?.color;
  if (!c) return '#ffffff';
  return rgbToHex(c.r * 255, c.g * 255, c.b * 255);
}

function ensureTextureGroups() {
  if (!Array.isArray(sceneStore.textureGroups) || !sceneStore.textureGroups.length) {
    sceneStore.textureGroups = [{ id: 'default', name: 'General' }];
  }
  if (!sceneStore.textureGroups.some((g) => g.id === 'default')) {
    sceneStore.textureGroups.unshift({ id: 'default', name: 'General' });
  }
  return sceneStore.textureGroups;
}

function createTextureGroupRecord(name) {
  const groups = ensureTextureGroups();
  const clean = String(name || '').trim() || `Grupo ${groups.length + 1}`;
  const existing = groups.find((g) => g.name.toLowerCase() === clean.toLowerCase());
  if (existing) return existing;
  sceneStore.textureGroupCounter = (sceneStore.textureGroupCounter || groups.length) + 1;
  const group = {
    id: `grp_${sceneStore.textureGroupCounter}_${Date.now().toString(36)}`,
    name: clean,
  };
  groups.push(group);
  return group;
}

function registerPaintTexture(tex) {
  if (!tex || !tex.isTexture) return tex;
  if (!Array.isArray(sceneStore.paintTextures)) sceneStore.paintTextures = [];
  if (!sceneStore.paintTextures.includes(tex)) {
    sceneStore.paintTextures.push(tex);
  }
  return tex;
}

function collectAllSceneTextures() {
  const seen = new Set();
  const list = [];
  const pushTex = (tex, ownerLabel) => {
    if (!tex || !tex.isTexture || seen.has(tex)) return;
    seen.add(tex);
    if (!tex.userData) tex.userData = {};
    if (!tex.userData.paintGroupId) tex.userData.paintGroupId = 'default';
    if (!tex.userData.customName && !tex.name && ownerLabel) {
      tex.userData.customName = ownerLabel;
    }
    list.push(tex);
  };

  for (const root of sceneStore.userObjects || []) {
    root?.traverse?.((node) => {
      if (!node || !node.isMesh) return;
      const mats = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
      for (const m of mats) {
        if (m?.map) pushTex(m.map, node.name || 'Textura');
      }
    });
  }
  if (Array.isArray(sceneStore.paintTextures)) {
    for (const tex of sceneStore.paintTextures) {
      pushTex(tex, 'Textura');
    }
  }
  return list;
}

function getTextureDisplayName(tex, index = 0) {
  return tex?.userData?.customName || tex?.name || `Textura ${index + 1}`;
}

function countMeshesUsingTexture(tex) {
  if (!tex) return 0;
  let count = 0;
  for (const root of sceneStore.userObjects || []) {
    root?.traverse?.((node) => {
      if (!node || !node.isMesh) return;
      if (getPrimaryTex(node) === tex) count++;
    });
  }
  return count;
}

function getOwningFolderNode(mesh) {
  if (!mesh || !viewport.scene) return null;
  let cur = mesh.parent;
  let fallbackGroup = null;
  while (cur && cur !== viewport.scene) {
    const parts = Painter.collectTargets(cur);
    if (parts.length >= 2) {
      if (cur.isFolder) return cur;
      if (!fallbackGroup) fallbackGroup = cur;
    }
    cur = cur.parent;
  }
  const userRoot = findOwningUserRoot(mesh);
  if (userRoot && userRoot !== mesh && Painter.collectTargets(userRoot).length >= 2) {
    return userRoot;
  }
  return fallbackGroup;
}

function getFolderPaintContext(mesh) {
  const folder = getOwningFolderNode(mesh);
  if (!folder) return null;
  const meshes = Painter.collectTargets(folder);
  if (meshes.length < 2) return null;

  const atlasCounts = new Map();
  let sharedAtlasTex = null;
  let bestCount = 0;

  for (const m of meshes) {
    const tex = getPrimaryTex(m);
    if (!tex) continue;
    if (tex.userData?.sharedFolderAtlas) {
      sharedAtlasTex = tex;
      break;
    }
    const nextCount = (atlasCounts.get(tex) || 0) + 1;
    atlasCounts.set(tex, nextCount);
    if (nextCount > bestCount && nextCount >= 2) {
      bestCount = nextCount;
      sharedAtlasTex = tex;
    }
  }

  const unsyncedMeshes = sharedAtlasTex
    ? meshes.filter((m) => getPrimaryTex(m) !== sharedAtlasTex)
    : [];

  return {
    folder,
    meshes,
    sharedAtlasTex,
    unsyncedMeshes,
  };
}

function populateGroupSelect(selectEl, selectedId, { includeAll = false } = {}) {
  if (!selectEl) return;
  const groups = ensureTextureGroups();
  selectEl.innerHTML = '';
  if (includeAll) {
    const optAll = document.createElement('option');
    optAll.value = 'all';
    optAll.textContent = 'Todos los grupos';
    optAll.selected = selectedId === 'all';
    selectEl.appendChild(optAll);
  }
  for (const g of groups) {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = g.name;
    opt.selected = g.id === selectedId;
    selectEl.appendChild(opt);
  }
}

function openInlineForm(mode, initialValue, targetId = null) {
  if (!dom.paintMgrInlineForm || !dom.paintMgrInlineInput) return;
  _inlineFormState = { mode, targetId };
  dom.paintMgrInlineForm.hidden = false;
  dom.paintMgrInlineInput.value = initialValue || '';
  dom.paintMgrInlineInput.placeholder =
    mode === 'new-group'
      ? 'Nombre del nuevo grupo...'
      : mode === 'rename-group'
      ? 'Nuevo nombre del grupo...'
      : 'Nuevo nombre de la textura...';
  requestAnimationFrame(() => {
    dom.paintMgrInlineInput?.focus();
    dom.paintMgrInlineInput?.select();
  });
}

function closeInlineForm() {
  _inlineFormState = null;
  if (dom.paintMgrInlineForm) dom.paintMgrInlineForm.hidden = true;
}

function submitInlineForm() {
  const st = _inlineFormState;
  if (!st || !dom.paintMgrInlineInput) {
    closeInlineForm();
    return;
  }
  const value = dom.paintMgrInlineInput.value.trim();
  if (!value) {
    closeInlineForm();
    return;
  }
  if (st.mode === 'new-group') {
    const created = createTextureGroupRecord(value);
    _activeGroupFilter = created.id;
    setStatus(`Grupo creado: "${created.name}".`);
  } else if (st.mode === 'rename-group') {
    const groups = ensureTextureGroups();
    const grp = groups.find((g) => g.id === st.targetId);
    if (grp) {
      grp.name = value;
      setStatus(`Grupo renombrado a "${value}".`);
    }
  } else if (st.mode === 'rename-tex' && st.targetId) {
    const tex = st.targetId;
    tex.name = value;
    if (!tex.userData) tex.userData = {};
    tex.userData.customName = value;
    setStatus(`Textura renombrada a "${value}".`);
  }
  closeInlineForm();
  renderPaintManagerList();
  syncPaintUI();
}

function applyTextureToMesh(mesh, tex) {
  if (!mesh || !tex || !Painter.isPaintable(mesh)) return;
  Painter.ensureUniqueResources(mesh, viewport.scene);
  const mat = getPrimaryMat(mesh);
  if (!mat) return;
  mat.map = tex;
  if (tex.userData?.isPaintTexture && mat.color && typeof mat.color.setHex === 'function') {
    mat.color.setHex(0xffffff);
  }
  if (tex.userData?.backgroundMode && tex.userData.backgroundMode !== 'solid') {
    mat.transparent = true;
  }
  if (typeof mat.invalidate === 'function') mat.invalidate();
  mat.needsUpdate = true;
  _declinedSetupMeshes.delete(mesh);
  syncSelectedUI();
  syncPaintUI();
  updatePaintUvPreview(mesh);
}

async function exportIndividualTexture(tex, idx = 0) {
  if (!tex) return;
  const blob = await Painter.exportTextureBlob(tex);
  if (!blob) {
    setStatus('No se pudo exportar esta textura.', true);
    return;
  }
  const name = getTextureDisplayName(tex, idx).replace(/[^\w\-áéíóúÁÉÍÓÚñÑ]+/g, '_');
  const w = tex.mipmaps?.[0]?.width || tex.image?.width || tex.width || 1024;
  const h = tex.mipmaps?.[0]?.height || tex.image?.height || tex.height || 1024;
  const filename = `${name}_${w}x${h}.png`;
  downloadBlob(blob, filename);
  setStatus(`Textura exportada: ${filename}`);
}

function deleteManagedTexture(tex) {
  if (!tex) return;
  if (Array.isArray(sceneStore.paintTextures)) {
    sceneStore.paintTextures = sceneStore.paintTextures.filter((t) => t !== tex);
  }
  let clearedCount = 0;
  for (const root of sceneStore.userObjects || []) {
    root?.traverse?.((node) => {
      if (!node || !node.isMesh) return;
      const mats = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
      for (const m of mats) {
        if (m && m.map === tex) {
          m.map = null;
          m.invalidate?.();
          m.needsUpdate = true;
          clearedCount++;
        }
      }
    });
  }
  if (typeof tex.dispose === 'function') {
    try { tex.dispose(); } catch (_) {}
  }
  renderPaintManagerList();
  syncSelectedUI();
  syncPaintUI();
  setStatus(
    clearedCount
      ? `Textura eliminada y desvinculada de ${clearedCount} malla${clearedCount === 1 ? '' : 's'}.`
      : 'Textura eliminada.'
  );
}

export function renderPaintManagerList() {
  const groups = ensureTextureGroups();
  const primary = getPaintPrimaryMesh();
  const activeTex = getPrimaryTex(primary);
  const folderCtx = getFolderPaintContext(primary);

  if (dom.paintMgrOwner) {
    dom.paintMgrOwner.textContent = folderCtx
      ? `${folderCtx.folder.name || 'Carpeta'} (${folderCtx.meshes.length} piezas)`
      : primary
      ? (primary.name || `Malla #${primary.id}`)
      : 'Sin selección';
  }

  if (_activeGroupFilter !== 'all' && !groups.some((g) => g.id === _activeGroupFilter)) {
    _activeGroupFilter = 'all';
  }
  populateGroupSelect(dom.paintGroupFilter, _activeGroupFilter, { includeAll: true });

  const canModifyGroup = _activeGroupFilter !== 'all';
  if (dom.btnPaintGroupRename) dom.btnPaintGroupRename.disabled = !canModifyGroup;
  if (dom.btnPaintGroupDel) dom.btnPaintGroupDel.disabled = _activeGroupFilter === 'all' || _activeGroupFilter === 'default';

  if (dom.paintAtlasSyncRow) {
    const unsynced = folderCtx?.unsyncedMeshes || [];
    dom.paintAtlasSyncRow.hidden = !folderCtx?.sharedAtlasTex || unsynced.length === 0;
    if (!dom.paintAtlasSyncRow.hidden && dom.paintAtlasSyncText) {
      dom.paintAtlasSyncText.textContent =
        unsynced.length === 1
          ? `1 pieza nueva ("${unsynced[0].name || 'Malla'}") sin integrar al atlas.`
          : `${unsynced.length} piezas nuevas en esta carpeta sin integrar al atlas.`;
    }
  }

  if (!dom.paintTexList) return;
  const allTextures = collectAllSceneTextures();
  const filtered = _activeGroupFilter === 'all'
    ? allTextures
    : allTextures.filter((t) => (t.userData?.paintGroupId || 'default') === _activeGroupFilter);

  dom.paintTexList.innerHTML = '';
  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'paint-tex-empty';
    empty.textContent =
      _activeGroupFilter === 'all'
        ? 'No hay texturas aún. Usa "+ Nueva" o toca el modelo para crear una.'
        : 'No hay texturas en este grupo todavía.';
    dom.paintTexList.appendChild(empty);
    return;
  }

  filtered.forEach((tex, idx) => {
    const item = document.createElement('div');
    item.className = 'paint-tex-item';
    if (tex === activeTex) item.classList.add('is-active');

    const top = document.createElement('div');
    top.className = 'paint-tex-item-top';

    const thumb = document.createElement('canvas');
    thumb.className = 'paint-tex-thumb';
    thumb.width = 40;
    thumb.height = 40;
    Painter.renderUvPreview(thumb, { material: { map: tex }, geometry: null }, {
      width: 40,
      height: 40,
      showWireframe: false,
    });

    const info = document.createElement('div');
    info.className = 'paint-tex-item-info';

    const nameEl = document.createElement('div');
    nameEl.className = 'paint-tex-item-name';
    nameEl.textContent = getTextureDisplayName(tex, idx);

    const w = tex.mipmaps?.[0]?.width || tex.image?.naturalWidth || tex.image?.width || tex.width || 0;
    const h = tex.mipmaps?.[0]?.height || tex.image?.naturalHeight || tex.image?.height || tex.height || 0;
    const useCount = countMeshesUsingTexture(tex);
    const groupObj = groups.find((g) => g.id === (tex.userData?.paintGroupId || 'default'));
    const tags = [w && h ? `${w}×${h}` : 'Imagen'];
    if (tex.userData?.sharedFolderAtlas) tags.push('Atlas');
    if (useCount > 0) tags.push(`${useCount} pieza${useCount === 1 ? '' : 's'}`);
    if (_activeGroupFilter === 'all' && groupObj) tags.push(groupObj.name);

    const metaEl = document.createElement('div');
    metaEl.className = 'paint-tex-item-meta';
    metaEl.textContent = tags.join(' · ');

    info.appendChild(nameEl);
    info.appendChild(metaEl);
    top.appendChild(thumb);
    top.appendChild(info);

    const actions = document.createElement('div');
    actions.className = 'paint-tex-item-actions';

    const btnUse = document.createElement('button');
    btnUse.type = 'button';
    btnUse.className = 'paint-mgr-icon-btn';
    btnUse.textContent = tex === activeTex ? 'Activa' : 'Usar';
    btnUse.disabled = !primary || tex === activeTex;
    btnUse.addEventListener('click', () => {
      if (!primary) return;
      applyTextureToMesh(primary, tex);
      renderPaintManagerList();
      setStatus(`Textura "${getTextureDisplayName(tex, idx)}" aplicada a "${primary.name || 'malla'}".`);
    });

    const btnRen = document.createElement('button');
    btnRen.type = 'button';
    btnRen.className = 'paint-mgr-icon-btn';
    btnRen.textContent = 'Renombrar';
    btnRen.addEventListener('click', () => {
      openInlineForm('rename-tex', getTextureDisplayName(tex, idx), tex);
    });

    const btnExp = document.createElement('button');
    btnExp.type = 'button';
    btnExp.className = 'paint-mgr-icon-btn';
    btnExp.textContent = 'PNG';
    btnExp.title = 'Exportar esta textura individual en PNG';
    btnExp.addEventListener('click', () => {
      void exportIndividualTexture(tex, idx);
    });

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'paint-mgr-icon-btn is-danger';
    btnDel.textContent = '×';
    btnDel.title = 'Eliminar textura';
    btnDel.addEventListener('click', () => {
      deleteManagedTexture(tex);
    });

    const groupSel = document.createElement('select');
    groupSel.className = 'input-select paint-tex-item-group-sel';
    groupSel.setAttribute('aria-label', 'Mover a grupo de texturas');
    populateGroupSelect(groupSel, tex.userData?.paintGroupId || 'default');
    groupSel.addEventListener('change', () => {
      if (!tex.userData) tex.userData = {};
      tex.userData.paintGroupId = groupSel.value || 'default';
      renderPaintManagerList();
      const targetGrp = groups.find((g) => g.id === tex.userData.paintGroupId);
      setStatus(`"${getTextureDisplayName(tex, idx)}" movida al grupo "${targetGrp?.name || 'General'}".`);
    });

    actions.appendChild(btnUse);
    actions.appendChild(btnRen);
    actions.appendChild(btnExp);
    actions.appendChild(btnDel);
    actions.appendChild(groupSel);

    item.appendChild(top);
    item.appendChild(actions);
    dom.paintTexList.appendChild(item);
  });
}

export function closePaintTextureSetupModal({ markDeclined = false } = {}) {
  if (markDeclined && _pendingTexSetupMesh) {
    _declinedSetupMeshes.add(_pendingTexSetupMesh);
  }
  _pendingTexSetupMesh = null;
  _pendingTexSetupCallback = null;
  _pendingTexSetupForceNew = false;
  if (dom.paintTexNewGroupRow) dom.paintTexNewGroupRow.hidden = true;
  if (dom.paintTexSetupModal) {
    dom.paintTexSetupModal.hidden = true;
  }
}

export function openPaintTextureSetupModal(
  mesh,
  { onCreated = null, allowExisting = false, forceNew = false } = {}
) {
  if (!mesh || !Painter.isPaintable(mesh) || !dom.paintTexSetupModal) return false;
  if (hasMeshTexture(mesh) && !allowExisting && !forceNew) {
    onCreated?.(getPrimaryTex(mesh), mesh);
    return false;
  }
  _pendingTexSetupMesh = mesh;
  _pendingTexSetupCallback = typeof onCreated === 'function' ? onCreated : null;
  _pendingTexSetupForceNew = Boolean(forceNew);

  const existingTex = getPrimaryTex(mesh);
  const folderCtx = getFolderPaintContext(mesh);
  const meshLabel = mesh.name || `Malla #${mesh.id}`;

  if (dom.paintTexSetupMesh) {
    dom.paintTexSetupMesh.textContent = existingTex && !forceNew
      ? `Configura cómo crear o adaptar la textura de "${meshLabel}".`
      : `"${meshLabel}" necesita una textura. Configura cómo deseas crearla.`;
  }

  // Nombre y grupo
  const folderName = folderCtx?.folder?.name || '';
  const defaultName =
    existingTex && !forceNew
      ? (existingTex.userData?.customName || existingTex.name || meshLabel)
      : folderCtx
      ? `${folderName || 'Modelo'}_atlas`
      : `${meshLabel}_tex`;
  if (dom.paintTexNameInput) {
    dom.paintTexNameInput.value = defaultName;
  }

  const preferredGroupId =
    existingTex?.userData?.paintGroupId ||
    (_activeGroupFilter !== 'all' ? _activeGroupFilter : null) ||
    folderCtx?.meshes.map((m) => getPrimaryTex(m)?.userData?.paintGroupId).find(Boolean) ||
    'default';
  populateGroupSelect(dom.paintTexGroupSelect, preferredGroupId);
  if (dom.paintTexNewGroupRow) dom.paintTexNewGroupRow.hidden = true;
  if (dom.paintTexNewGroupInput) dom.paintTexNewGroupInput.value = '';

  // Alcance: carpeta completa vs objeto seleccionado
  if (dom.paintTexScopeRow) {
    if (folderCtx && folderCtx.meshes.length >= 2) {
      dom.paintTexScopeRow.hidden = false;
      if (dom.paintTexScopeDesc) {
        dom.paintTexScopeDesc.textContent =
          `"${folderName || 'Carpeta'}" tiene ${folderCtx.meshes.length} piezas. ¿Quieres 1 sola textura compartida para todo el modelo o solo para "${meshLabel}"?`;
      }
      const preferFolder = Boolean(folderCtx.sharedAtlasTex || !existingTex || folderCtx.meshes.some((m) => !hasMeshTexture(m)));
      if (dom.paintTexScopeFolder) dom.paintTexScopeFolder.checked = preferFolder;
      if (dom.paintTexScopeSingle) dom.paintTexScopeSingle.checked = !preferFolder;
    } else {
      dom.paintTexScopeRow.hidden = true;
      if (dom.paintTexScopeSingle) dom.paintTexScopeSingle.checked = true;
      if (dom.paintTexScopeFolder) dom.paintTexScopeFolder.checked = false;
    }
  }

  // Resolución
  const curW = existingTex?.mipmaps?.[0]?.width || existingTex?.width || Number(paint.painter.resolution) || 1024;
  const curH = existingTex?.mipmaps?.[0]?.height || existingTex?.height || curW;
  const defW = Math.max(64, Math.min(4096, Math.round(curW)));
  const defH = Math.max(64, Math.min(4096, Math.round(curH)));
  const presetVal = `${defW}x${defH}`;
  if (dom.paintTexSetupPreset) {
    const hasOpt = Array.from(dom.paintTexSetupPreset.options).some((o) => o.value === presetVal);
    dom.paintTexSetupPreset.value = hasOpt ? presetVal : 'custom';
  }
  if (dom.paintTexSetupWidth) dom.paintTexSetupWidth.value = String(defW);
  if (dom.paintTexSetupHeight) dom.paintTexSetupHeight.value = String(defH);

  // Color base y modo de fondo
  const baseHex = existingTex?.userData?.baseColorHex || getMeshBaseColorHex(mesh);
  if (dom.paintTexBgColor) dom.paintTexBgColor.value = baseHex;
  if (dom.paintTexSetupSwatch) dom.paintTexSetupSwatch.style.background = baseHex;
  if (dom.paintTexSetupBaseLabel) {
    dom.paintTexSetupBaseLabel.textContent = `Color base: ${baseHex.toUpperCase()}`;
  }

  const curBgMode = existingTex?.userData?.backgroundMode || _lastTexBgChoice;
  if (dom.paintTexBgTransparent) dom.paintTexBgTransparent.checked = curBgMode === 'transparent';
  if (dom.paintTexBgUv) dom.paintTexBgUv.checked = curBgMode === 'uv-only';
  if (dom.paintTexBgSolid) dom.paintTexBgSolid.checked = curBgMode === 'solid';

  const hasAnyExistingTex = Boolean(
    existingTex || folderCtx?.meshes?.some((m) => hasMeshTexture(m))
  );
  if (dom.paintTexPreserveRow) {
    dom.paintTexPreserveRow.hidden = !hasAnyExistingTex;
  }
  if (dom.paintTexPreserveCheck) {
    dom.paintTexPreserveCheck.checked = hasAnyExistingTex && !forceNew;
  }

  dom.paintTexSetupModal.hidden = false;
  return true;
}

function confirmPaintTextureSetup() {
  const mesh = _pendingTexSetupMesh;
  const cb = _pendingTexSetupCallback;
  const forceNew = _pendingTexSetupForceNew;
  if (!mesh || !Painter.isPaintable(mesh)) {
    closePaintTextureSetupModal();
    return;
  }
  const width = Math.max(64, Math.min(4096, Math.round(Number(dom.paintTexSetupWidth?.value) || 1024)));
  const height = Math.max(64, Math.min(4096, Math.round(Number(dom.paintTexSetupHeight?.value) || 1024)));
  const backgroundMode = dom.paintTexBgTransparent?.checked
    ? 'transparent'
    : dom.paintTexBgSolid?.checked
    ? 'solid'
    : 'uv-only';
  const baseColor = dom.paintTexBgColor?.value || getMeshBaseColorHex(mesh);
  const texName = dom.paintTexNameInput?.value?.trim() || `${mesh.name || 'Textura'}`;
  const groupId = dom.paintTexGroupSelect?.value || 'default';
  const folderCtx = getFolderPaintContext(mesh);
  const useFolderScope = Boolean(
    folderCtx &&
      folderCtx.meshes.length >= 2 &&
      dom.paintTexScopeRow &&
      !dom.paintTexScopeRow.hidden &&
      dom.paintTexScopeFolder?.checked
  );
  const preserveExisting = Boolean(
    dom.paintTexPreserveRow &&
      !dom.paintTexPreserveRow.hidden &&
      dom.paintTexPreserveCheck?.checked
  );

  _lastTexBgChoice = backgroundMode;
  _declinedSetupMeshes.delete(mesh);

  let tex = null;

  if (useFolderScope) {
    const prevShared = folderCtx.sharedAtlasTex;
    if (prevShared && preserveExisting && !forceNew && folderCtx.unsyncedMeshes.length === 0) {
      // Mismas piezas en el atlas compartido; re-hornear / redimensionar preservando todo
      const packRes = Painter.packSharedFolderUvAtlas(folderCtx.meshes, {
        width,
        height,
        backgroundMode,
        baseColor,
        preserveExisting: true,
        name: texName,
        groupId,
        folderName: folderCtx.folder?.name || '',
        scene: viewport.scene,
      });
      tex = packRes?.texture || null;
    } else {
      const packRes = Painter.packSharedFolderUvAtlas(folderCtx.meshes, {
        width,
        height,
        backgroundMode,
        baseColor,
        preserveExisting,
        name: texName,
        groupId,
        folderName: folderCtx.folder?.name || '',
        scene: viewport.scene,
      });
      tex = packRes?.texture || null;
    }
    if (tex) {
      for (const m of folderCtx.meshes) _declinedSetupMeshes.delete(m);
    }
  } else {
    const existing = getPrimaryTex(mesh);
    if (existing && preserveExisting && !forceNew) {
      const upgraded = Painter.ensurePaintTexture(mesh, {
        width,
        height,
        backgroundMode,
        baseColor,
        name: texName,
        groupId,
        scene: viewport.scene,
      });
      if (upgraded) {
        tex = Painter.resizePaintTexture(mesh, { width, height }, viewport.scene) || upgraded;
      }
    } else {
      if (existing) registerPaintTexture(existing);
      tex = Painter.ensurePaintTexture(mesh, {
        width,
        height,
        backgroundMode,
        baseColor,
        name: texName,
        groupId,
        forceCreate: true,
        scene: viewport.scene,
      });
    }
  }

  if (width === height && PAINT_RESOLUTIONS.includes(width)) {
    paint.painter.resolution = width;
  }

  if (tex) {
    tex.name = texName;
    if (!tex.userData) tex.userData = {};
    tex.userData.customName = texName;
    tex.userData.paintGroupId = groupId;
    registerPaintTexture(tex);
  }

  closePaintTextureSetupModal();

  if (tex) {
    syncSelectedUI();
    syncPaintUI();
    updatePaintUvPreview(mesh);
    if (dom.paintManagerPopover && !dom.paintManagerPopover.hidden) {
      renderPaintManagerList();
    }
    const bgLabel =
      backgroundMode === 'transparent'
        ? 'transparente'
        : backgroundMode === 'uv-only'
        ? 'solo UVs'
        : 'fondo completo';
    setStatus(
      useFolderScope
        ? `Atlas compartido "${texName}" (${width}×${height} px, ${folderCtx.meshes.length} piezas, ${bgLabel}) listo.`
        : `Textura "${texName}" (${width}×${height} px, ${bgLabel}) lista.`
    );
    cb?.(tex, mesh);
  }
}

const SYMMETRY_LABELS = { none: 'Ninguna', x: 'Eje X', y: 'Eje Y', z: 'Eje Z' };
const MODE_LABELS = { texture: 'Textura (UV)', vertex: 'Vértices' };
const PRESET_LABELS = {
  round: 'Redondo',
  hard: 'Duro',
  soft: 'Suave',
  chisel: 'Biselado',
  stipple: 'Tiza',
  splatter: 'Salpicar',
  pixel: 'Píxel',
  rake: 'Cerdas',
};

export function getPaintTargets() {
  const seen = new Set();
  const out = [];
  const pushVisible = (source) => {
    const parts = Painter.collectTargets(source);
    for (const m of parts) {
      if (!m || seen.has(m)) continue;
      if (!isMeshVisibleInHierarchy(m)) continue;
      seen.add(m);
      out.push(m);
    }
  };
  if (sceneStore.selected) pushVisible(sceneStore.selected);
  pushVisible(sceneStore.userObjects);
  return out;
}

export function getPaintPrimaryMesh() {
  if (Painter.isPaintable(sceneStore.selected)) return sceneStore.selected;
  if (sceneStore.selected) {
    const parts = Painter.collectTargets(sceneStore.selected);
    const visible = parts.find(isMeshVisibleInHierarchy);
    if (visible) return visible;
    if (parts.length) return parts[0];
  }
  const all = getPaintTargets();
  if (all.length) return all[0];
  const any = Painter.collectTargets(sceneStore.userObjects);
  return any.length ? any[0] : null;
}

export function closePaintFlyouts(exceptId = null) {
  const flyouts = [dom.popPaintBrushes, dom.popPaintColor, dom.popPaintMore, dom.paintManagerPopover];
  for (const f of flyouts) {
    if (f && f.id !== exceptId) f.hidden = true;
  }
  const colorOpen = Boolean(dom.popPaintColor && !dom.popPaintColor.hidden);
  const moreOpen = Boolean(dom.popPaintMore && !dom.popPaintMore.hidden);
  const mgrOpen = Boolean(dom.paintManagerPopover && !dom.paintManagerPopover.hidden);
  dom.btnPaintColor?.classList.toggle('is-active', colorOpen);
  dom.btnPaintColor?.setAttribute('aria-expanded', colorOpen ? 'true' : 'false');
  dom.btnPaintMore?.classList.toggle('is-active', moreOpen);
  dom.btnPaintMenu?.classList.toggle('is-active', mgrOpen);
  dom.btnPaintMenu?.setAttribute('aria-expanded', mgrOpen ? 'true' : 'false');
}

function positionPaintBrushFlyout() {
  const flyout = dom.popPaintBrushes;
  const wrap = dom.viewportWrap;
  const btn = dom.btnPaintBrush || dom.paintBrushBar;
  if (!flyout || !wrap || !btn) return;
  const isRot90 = isCssLandscape90();
  const wrapRect = rectToLogicalRect(wrap.getBoundingClientRect(), {
    isRot90,
    innerWidth: window.innerWidth,
  });
  const btnRect = rectToLogicalRect(btn.getBoundingClientRect(), {
    isRot90,
    innerWidth: window.innerWidth,
  });
  if (!wrapRect.width || !wrapRect.height || !btnRect.height) return;
  const flyW = flyout.offsetWidth || 248;
  const estH = flyout.offsetHeight || 240;
  const btnRelLeft = btnRect.left - wrapRect.left;
  const btnRelRight = btnRect.right - wrapRect.left;
  const onRightSide = btnRelLeft + btnRect.width * 0.5 > wrapRect.width * 0.55;
  let nextLeft = onRightSide ? btnRelLeft - flyW - 10 : btnRelRight + 10;
  nextLeft = Math.max(10, Math.min(Math.max(10, wrapRect.width - flyW - 10), nextLeft));

  const centerY = btnRect.top + btnRect.height * 0.5 - wrapRect.top;
  const minCenter = estH * 0.5 + 10;
  const maxCenter = Math.max(minCenter, wrapRect.height - estH * 0.5 - 66);
  const clamped = Math.max(minCenter, Math.min(maxCenter, centerY));
  flyout.style.left = `${Math.round(nextLeft)}px`;
  flyout.style.right = 'auto';
  flyout.style.top = `${Math.round(clamped)}px`;
  flyout.style.transform = 'translateY(-50%)';
}

function openPaintBrushFlyout() {
  if (!dom.popPaintBrushes) return;
  closePaintFlyouts(dom.popPaintBrushes.id);
  dom.popPaintBrushes.hidden = false;
  syncPaintUI();
  requestAnimationFrame(() => positionPaintBrushFlyout());
}

export function syncPaintUI() {
  const active = Boolean(paint.active);
  const painter = paint.painter;

  if (dom.paintTopLeft) dom.paintTopLeft.hidden = !active;
  if (dom.paintBrushBar) dom.paintBrushBar.hidden = !active;
  if (dom.paintParamsBar) dom.paintParamsBar.hidden = !active;
  if (dom.paintUvCard) dom.paintUvCard.hidden = !active;
  if (!active) {
    closePaintFlyouts();
    closePaintUvModal();
    closeInlineForm();
  }

  document.querySelectorAll('[data-paint-tool]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.paintTool === painter.tool);
  });

  const activePreset = PAINT_BRUSH_PRESETS.includes(painter.brushPreset) ? painter.brushPreset : 'round';
  const presetLabel = PRESET_LABELS[activePreset] || 'Redondo';
  document.querySelectorAll('[data-paint-brush-preset]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.paintBrushPreset === activePreset);
  });
  if (dom.paintBrushPresetBadge) dom.paintBrushPresetBadge.textContent = presetLabel;
  if (dom.btnPaintBrush) {
    dom.btnPaintBrush.title = `Pincel · ${presetLabel} (2× clic para cambiar tipo)`;
  }

  updateColorControls(painter.color);

  if (dom.paintRadius) {
    dom.paintRadius.value = String(painter.radius);
    syncRangeVisual(dom.paintRadius);
    if (dom.paintRadiusVal) dom.paintRadiusVal.textContent = painter.radius.toFixed(2);
  }
  if (dom.paintStrength) {
    dom.paintStrength.value = String(painter.strength);
    syncRangeVisual(dom.paintStrength);
    if (dom.paintStrengthVal) dom.paintStrengthVal.textContent = painter.strength.toFixed(2);
  }
  if (dom.paintHardness) {
    dom.paintHardness.value = String(painter.hardness);
    syncRangeVisual(dom.paintHardness);
    if (dom.paintHardnessVal) dom.paintHardnessVal.textContent = painter.hardness.toFixed(2);
  }
  if (dom.paintSymmetry) dom.paintSymmetry.value = painter.symmetry;
  if (dom.paintMode) dom.paintMode.value = painter.paintMode;
  if (dom.paintResolution) {
    dom.paintResolution.value = String(painter.resolution);
    dom.paintResolution.disabled = painter.paintMode === 'vertex';
  }
  if (dom.paintFrontOnly) dom.paintFrontOnly.checked = Boolean(painter.frontFacesOnly);

  const paintTargets = getPaintTargets();
  const targetMesh = getPaintPrimaryMesh();
  syncMeshTargetSelect(dom.paintTargetMesh, paintTargets, targetMesh, 'Sin mallas');
  if (dom.btnPaintFillAll) dom.btnPaintFillAll.disabled = !targetMesh;
  if (dom.btnPaintClear) dom.btnPaintClear.disabled = !targetMesh;
  if (dom.btnPaintCreateTex) {
    dom.btnPaintCreateTex.hidden = !targetMesh || painter.paintMode !== 'texture';
  }

  if (dom.paintMeshInfo) {
    if (targetMesh) {
      const vCount = targetMesh.geometry?.attributes?.position?.count || 0;
      const tex = getPrimaryTex(targetMesh);
      if (tex) registerPaintTexture(tex);
      const isPaintTex = Boolean(tex?.userData?.isPaintTexture && tex?.mipmaps?.[0]);
      const bgHint = tex?.userData?.backgroundMode === 'uv-only'
        ? ' · Solo UVs'
        : tex?.userData?.backgroundMode === 'transparent'
        ? ' · Transparente'
        : '';
      const uvHint = tex?.userData?.sharedFolderAtlas
        ? ' · Atlas compartido'
        : targetMesh.geometry?._customUnwrappedUvs
        ? ' · Atlas UV auto'
        : '';
      const detail =
        painter.paintMode === 'vertex'
          ? `${vCount.toLocaleString('es-ES')} vértices`
          : isPaintTex
          ? `Textura ${tex.mipmaps[0].width}×${tex.mipmaps[0].height} px${bgHint}${uvHint}`
          : tex?.image?.width
          ? `Textura ${tex.image.width}×${tex.image.height} px${bgHint}${uvHint}`
          : 'Sin textura aún (toca para crear)';
      const lowPolyTip =
        painter.paintMode === 'vertex' && vCount < 400
          ? '<br><em>Pocos vértices: usa Textura (UV) para trazos nítidos.</em>'
          : '';
      const multiSuffix = paintTargets.length > 1 ? `<br>${paintTargets.length} mallas pintables` : '';
      dom.paintMeshInfo.innerHTML =
        `<strong>${escapeHtml(targetMesh.name || `Malla #${targetMesh.id}`)}</strong><br>${detail}${lowPolyTip}${multiSuffix}`;
    } else {
      dom.paintMeshInfo.textContent = 'Selecciona o crea una malla para pintar.';
    }
  }

  if (active) {
    updatePaintUvPreview(targetMesh);
    if (dom.paintManagerPopover && !dom.paintManagerPopover.hidden) {
      renderPaintManagerList();
    }
  }
}

export function setPaintMode(enabled) {
  const next = Boolean(enabled);
  const wasActive = paint.active;

  if (next && cameraView.activeSceneCam) exitCameraView();
  if (next && edit.active) setEditMode(false);
  if (next && sculpt.active) setSculptMode(false);
  if (next && rig.active) history._hooks.setRigMode?.(false);

  if (viewport.gizmo?.drag) {
    viewport.gizmo.cancel();
    if (dom.gizmoReadout) dom.gizmoReadout.hidden = true;
  }

  if (next && !Painter.isPaintable(sceneStore.selected)) {
    const candidate = getPaintPrimaryMesh();
    if (candidate) {
      sceneStore.selected = candidate;
      sceneStore.selectedList = [candidate];
      if (viewport.gizmo) viewport.gizmo.attach(candidate);
      renderObjectList();
      syncSelectedUI();
    }
  }

  paint.active = next;
  paint.painter.setEnabled(next && !viewport.isLayoutEditor);
  if (next) {
    paint.painter.previewHoverAtCenter?.(viewport.camera, getPaintTargets());
  } else {
    clearPendingUvPreviewTimers();
    closePaintTextureSetupModal();
    _declinedSetupMeshes = new WeakSet();
  }

  if (viewport.controls) {
    viewport.controls.enabled = !(cameraView.activeSceneCam && cameraView.camViewLocked);
  }
  if (viewport.gizmo) {
    const rigHidingGizmo = rig.active && (rig.rigger.boneTool || rig.rigger.weightPaint);
    viewport.gizmo.enabled = !viewport.isLayoutEditor && !next && !sculpt.active && !edit.active && !rigHidingGizmo;
    viewport.gizmo.visible =
      !next &&
      !sculpt.active &&
      !edit.active &&
      !rigHidingGizmo &&
      !(cameraView.activeSceneCam && sceneStore.selected === cameraView.activeSceneCam);
  }

  if (dom.paintOverlay) {
    dom.paintOverlay.hidden = !next;
    if (!next) {
      const ctx = dom.paintOverlay.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, dom.paintOverlay.width, dom.paintOverlay.height);
    }
  }
  dom.viewportWrap?.classList.toggle('is-paint-cursor', next);

  const nextMode = next
    ? 'pintar'
    : sculpt.active
    ? 'modelar'
    : edit.active
    ? 'edicion'
    : rig.active
    ? 'esqueleto'
    : !wasActive && viewport.appMode === 'animacion'
    ? 'animacion'
    : 'pose';

  syncAppModeUI(nextMode);
  syncPaintUI();
  syncGizmoXyzPanel();

  if (next && paint.painter.paintMode === 'texture' && !viewport.isLayoutEditor) {
    const primary = getPaintPrimaryMesh();
    if (primary && !hasMeshTexture(primary) && !_declinedSetupMeshes.has(primary)) {
      openPaintTextureSetupModal(primary);
    }
  }
}

export function renderPaintOverlay(camera) {
  if (!paint.active || !camera) return;
  paint.painter.drawAttachedOverlay(camera);
}

export function fillPaintTargetAll() {
  const mesh = getPaintPrimaryMesh();
  if (!mesh) {
    setStatus('Selecciona una malla para rellenar.', true);
    return;
  }
  if (paint.painter.paintMode === 'texture' && !hasMeshTexture(mesh)) {
    openPaintTextureSetupModal(mesh, {
      onCreated: () => fillPaintTargetAll(),
    });
    return;
  }
  if (paint.painter.isStroking) paint.painter.commitStroke();
  const res = paint.painter.fillAll(mesh, paint.painter.color, viewport.scene);
  if (res && res.diff) {
    history.push({
      type: 'paint',
      label: 'Relleno total',
      mesh: res.mesh,
      geometry: res.geometry,
      texture: res.texture,
      diff: res.diff,
    });
    syncSelectedUI();
    syncPaintUI();
    setStatus(`Color ${paint.painter.color.toUpperCase()} aplicado a "${mesh.name || 'malla'}".`);
  }
}

export function clearPaintTarget() {
  const mesh = getPaintPrimaryMesh();
  if (!mesh) {
    setStatus('Selecciona una malla para limpiar.', true);
    return;
  }
  if (paint.painter.isStroking) paint.painter.commitStroke();
  const res = paint.painter.clearPaint(mesh, viewport.scene);
  if (res && res.diff) {
    history.push({
      type: 'paint',
      label: 'Limpiar pintura',
      mesh: res.mesh,
      geometry: res.geometry,
      texture: res.texture,
      diff: res.diff,
    });
    syncSelectedUI();
    syncPaintUI();
    setStatus(`Pintura limpiada en "${mesh.name || 'malla'}".`);
  } else {
    setStatus('La malla ya se encuentra en su color base.');
  }
}

export function bindPaintControls() {
  if (_bound) return;
  _bound = true;

  if (dom.paintSymmetry) {
    dom.paintSymmetry.innerHTML = '';
    for (const sym of PAINT_SYMMETRIES) {
      const opt = document.createElement('option');
      opt.value = sym;
      opt.textContent = SYMMETRY_LABELS[sym] || sym;
      opt.selected = sym === paint.painter.symmetry;
      dom.paintSymmetry.appendChild(opt);
    }
  }

  if (dom.paintMode) {
    dom.paintMode.innerHTML = '';
    for (const m of PAINT_MODES) {
      const opt = document.createElement('option');
      opt.value = m;
      opt.textContent = MODE_LABELS[m] || m;
      opt.selected = m === paint.painter.paintMode;
      dom.paintMode.appendChild(opt);
    }
  }

  if (dom.paintResolution) {
    dom.paintResolution.innerHTML = '';
    for (const res of PAINT_RESOLUTIONS) {
      const opt = document.createElement('option');
      opt.value = String(res);
      opt.textContent = `${res} px`;
      opt.selected = res === paint.painter.resolution;
      dom.paintResolution.appendChild(opt);
    }
  }

  bindPaintColorControls(syncPaintUI);

  // Menú hamburguesa superior izquierda (Gestor de texturas y grupos)
  dom.btnPaintMenu?.addEventListener('click', () => {
    if (!dom.paintManagerPopover) return;
    const willOpen = dom.paintManagerPopover.hidden;
    closePaintFlyouts(willOpen ? dom.paintManagerPopover.id : null);
    dom.paintManagerPopover.hidden = !willOpen;
    dom.btnPaintMenu.classList.toggle('is-active', willOpen);
    dom.btnPaintMenu.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    if (willOpen) {
      closeInlineForm();
      renderPaintManagerList();
    }
  });
  dom.btnPaintMgrClose?.addEventListener('click', () => {
    closePaintFlyouts();
    closeInlineForm();
  });
  dom.btnPaintMgrNewTex?.addEventListener('click', () => {
    const mesh = getPaintPrimaryMesh();
    if (!mesh) {
      setStatus('Selecciona un objeto para crear una textura.', true);
      return;
    }
    closePaintFlyouts();
    openPaintTextureSetupModal(mesh, { allowExisting: true, forceNew: true });
  });
  dom.paintGroupFilter?.addEventListener('change', (e) => {
    _activeGroupFilter = e.target.value || 'all';
    closeInlineForm();
    renderPaintManagerList();
  });
  dom.btnPaintGroupAdd?.addEventListener('click', () => {
    const groups = ensureTextureGroups();
    openInlineForm('new-group', `Grupo ${groups.length + 1}`);
  });
  dom.btnPaintGroupRename?.addEventListener('click', () => {
    if (_activeGroupFilter === 'all') return;
    const grp = ensureTextureGroups().find((g) => g.id === _activeGroupFilter);
    if (grp) openInlineForm('rename-group', grp.name, grp.id);
  });
  dom.btnPaintGroupDel?.addEventListener('click', () => {
    if (_activeGroupFilter === 'all' || _activeGroupFilter === 'default') return;
    const groups = ensureTextureGroups();
    const target = groups.find((g) => g.id === _activeGroupFilter);
    for (const tex of collectAllSceneTextures()) {
      if (tex.userData?.paintGroupId === _activeGroupFilter) {
        tex.userData.paintGroupId = 'default';
      }
    }
    sceneStore.textureGroups = groups.filter((g) => g.id !== _activeGroupFilter);
    _activeGroupFilter = 'all';
    renderPaintManagerList();
    setStatus(`Grupo "${target?.name || ''}" eliminado (sus texturas pasaron a General).`);
  });
  dom.btnPaintMgrInlineOk?.addEventListener('click', submitInlineForm);
  dom.btnPaintMgrInlineCancel?.addEventListener('click', closeInlineForm);
  dom.paintMgrInlineInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitInlineForm();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeInlineForm();
    }
  });
  dom.btnPaintAtlasSync?.addEventListener('click', () => {
    const mesh = getPaintPrimaryMesh();
    const folderCtx = getFolderPaintContext(mesh);
    if (!folderCtx?.sharedAtlasTex) return;
    const addedCount = folderCtx.unsyncedMeshes?.length || folderCtx.meshes.filter((m) => getPrimaryTex(m) !== folderCtx.sharedAtlasTex).length;
    const res = Painter.syncNewMeshesIntoSharedAtlas(folderCtx.sharedAtlasTex, folderCtx.meshes, {
      scene: viewport.scene,
    });
    if (res) {
      for (const m of folderCtx.meshes) _declinedSetupMeshes.delete(m);
      syncSelectedUI();
      syncPaintUI();
      updatePaintUvPreview(mesh);
      renderPaintManagerList();
      setStatus(
        `${addedCount} pieza${addedCount === 1 ? '' : 's'} nueva${addedCount === 1 ? '' : 's'} integrada${addedCount === 1 ? '' : 's'} al atlas sin perder lo pintado.`
      );
    }
  });

  let lastBrushTapAt = 0;
  let brushSecondTapTimer = 0;
  document.querySelectorAll('[data-paint-tool]').forEach((btn) => {
    const tool = btn.dataset.paintTool;
    if (tool === 'brush') {
      btn.addEventListener('click', () => {
        if (dom.popPaintBrushes && !dom.popPaintBrushes.hidden) {
          clearTimeout(brushSecondTapTimer);
          lastBrushTapAt = 0;
          closePaintFlyouts();
          return;
        }
        const wasAlreadyBrush = paint.active && paint.painter.tool === 'brush';
        if (!wasAlreadyBrush) {
          paint.painter.tool = 'brush';
          lastBrushTapAt = performance.now();
          if (!paint.active) setPaintMode(true);
          else syncPaintUI();
          return;
        }
        const now = performance.now();
        if (now - lastBrushTapAt <= 380) {
          clearTimeout(brushSecondTapTimer);
          lastBrushTapAt = 0;
          openPaintBrushFlyout();
          return;
        }
        lastBrushTapAt = now;
        clearTimeout(brushSecondTapTimer);
        brushSecondTapTimer = setTimeout(() => {
          lastBrushTapAt = 0;
          openPaintBrushFlyout();
        }, 310);
      });
    } else {
      btn.addEventListener('click', () => {
        clearTimeout(brushSecondTapTimer);
        lastBrushTapAt = 0;
        if (dom.popPaintBrushes) dom.popPaintBrushes.hidden = true;
        paint.painter.tool = tool;
        if (!paint.active) setPaintMode(true);
        else syncPaintUI();
      });
    }
  });

  document.querySelectorAll('[data-paint-brush-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.paintBrushPreset;
      paint.painter.setBrushPreset(preset);
      paint.painter.tool = 'brush';
      closePaintFlyouts();
      if (!paint.active) setPaintMode(true);
      else syncPaintUI();
      setStatus(`Pincel: ${PRESET_LABELS[paint.painter.brushPreset] || paint.painter.brushPreset}`);
    });
  });

  dom.btnPaintColor?.addEventListener('click', () => {
    if (!dom.popPaintColor) return;
    const willOpen = dom.popPaintColor.hidden;
    closePaintFlyouts(willOpen ? dom.popPaintColor.id : null);
    dom.popPaintColor.hidden = !willOpen;
    dom.btnPaintColor.classList.toggle('is-active', willOpen);
    dom.btnPaintColor.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    if (willOpen) {
      syncAllRanges(dom.popPaintColor);
      updateColorControls(paint.painter.color);
      requestAnimationFrame(() => renderColorWheel());
    }
  });

  dom.paintRadius?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    paint.painter.radius = v;
    if (dom.paintRadiusVal) dom.paintRadiusVal.textContent = v.toFixed(2);
  });

  dom.paintStrength?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    paint.painter.strength = v;
    if (dom.paintStrengthVal) dom.paintStrengthVal.textContent = v.toFixed(2);
  });

  dom.paintHardness?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    paint.painter.hardness = v;
    if (dom.paintHardnessVal) dom.paintHardnessVal.textContent = v.toFixed(2);
  });

  dom.btnPaintMore?.addEventListener('click', () => {
    if (!dom.popPaintMore) return;
    const willOpen = dom.popPaintMore.hidden;
    closePaintFlyouts(willOpen ? dom.popPaintMore.id : null);
    dom.popPaintMore.hidden = !willOpen;
    dom.btnPaintMore.classList.toggle('is-active', willOpen);
    if (willOpen) syncPaintUI();
  });

  dom.paintSymmetry?.addEventListener('change', (e) => {
    paint.painter.symmetry = e.target.value;
    paint.painter.hover = null;
  });

  dom.paintMode?.addEventListener('change', (e) => {
    paint.painter.paintMode = e.target.value;
    if (paint.active && paint.painter.paintMode === 'texture') {
      const primary = getPaintPrimaryMesh();
      if (primary && !hasMeshTexture(primary)) {
        openPaintTextureSetupModal(primary);
      }
    }
    syncPaintUI();
    syncSelectedUI();
  });

  dom.paintResolution?.addEventListener('change', (e) => {
    const nextRes = Number(e.target.value) || 1024;
    paint.painter.resolution = nextRes;
    const mesh = getPaintPrimaryMesh();
    const tex = getPrimaryTex(mesh);
    if (mesh && paint.painter.paintMode === 'texture' && tex?.userData?.isPaintTexture) {
      Painter.resizePaintTexture(mesh, nextRes, viewport.scene);
      setStatus(`Resolución de textura ajustada a ${nextRes}×${nextRes} px.`);
    }
    syncPaintUI();
  });

  dom.paintFrontOnly?.addEventListener('change', (e) => {
    paint.painter.frontFacesOnly = e.target.checked;
  });

  dom.paintTargetMesh?.addEventListener('change', (e) => {
    const val = String(e.target.value || '');
    const targets = getPaintTargets();
    const nextMesh = targets.find((m, idx) => String(m.id ?? idx) === val);
    if (!nextMesh) return;
    if (paint.painter.isStroking) paint.painter.commitStroke();
    selectObject(nextMesh);
    paint.painter.previewHoverAtCenter?.(viewport.camera, [nextMesh]);
    if (paint.active && paint.painter.paintMode === 'texture' && !hasMeshTexture(nextMesh)) {
      openPaintTextureSetupModal(nextMesh);
    }
    setStatus(`Pintando: ${nextMesh.name || `Malla #${nextMesh.id}`}`);
  });

  dom.btnPaintFillAll?.addEventListener('click', fillPaintTargetAll);
  dom.btnPaintClear?.addEventListener('click', clearPaintTarget);
  dom.btnPaintCreateTex?.addEventListener('click', () => {
    closePaintFlyouts();
    const mesh = getPaintPrimaryMesh();
    if (mesh) openPaintTextureSetupModal(mesh, { allowExisting: true, forceNew: true });
  });

  // Modal de configuración de textura
  dom.btnPaintTexNewGroup?.addEventListener('click', () => {
    if (!dom.paintTexNewGroupRow) return;
    dom.paintTexNewGroupRow.hidden = !dom.paintTexNewGroupRow.hidden;
    if (!dom.paintTexNewGroupRow.hidden) {
      const groups = ensureTextureGroups();
      if (dom.paintTexNewGroupInput) {
        dom.paintTexNewGroupInput.value = `Grupo ${groups.length + 1}`;
        dom.paintTexNewGroupInput.focus();
        dom.paintTexNewGroupInput.select();
      }
    }
  });
  const confirmModalNewGroup = () => {
    const val = dom.paintTexNewGroupInput?.value?.trim();
    if (!val) return;
    const grp = createTextureGroupRecord(val);
    populateGroupSelect(dom.paintTexGroupSelect, grp.id);
    if (dom.paintTexNewGroupRow) dom.paintTexNewGroupRow.hidden = true;
    setStatus(`Grupo "${grp.name}" añadido.`);
  };
  dom.btnPaintTexNewGroupOk?.addEventListener('click', confirmModalNewGroup);
  dom.paintTexNewGroupInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      confirmModalNewGroup();
    }
  });
  dom.paintTexBgColor?.addEventListener('input', (e) => {
    const hex = String(e.target.value || '#ffffff').toUpperCase();
    if (dom.paintTexSetupBaseLabel) {
      dom.paintTexSetupBaseLabel.textContent = `Color base: ${hex}`;
    }
  });
  dom.paintTexSetupPreset?.addEventListener('change', () => {
    const val = dom.paintTexSetupPreset.value;
    if (val === 'custom') {
      dom.paintTexSetupWidth?.focus();
      return;
    }
    const [pw, ph] = val.split('x').map(Number);
    if (pw > 0 && ph > 0) {
      if (dom.paintTexSetupWidth) dom.paintTexSetupWidth.value = String(pw);
      if (dom.paintTexSetupHeight) dom.paintTexSetupHeight.value = String(ph);
    }
  });
  const onTexSetupDimInput = () => {
    if (dom.paintTexSetupPreset) dom.paintTexSetupPreset.value = 'custom';
  };
  dom.paintTexSetupWidth?.addEventListener('input', onTexSetupDimInput);
  dom.paintTexSetupHeight?.addEventListener('input', onTexSetupDimInput);
  dom.btnPaintTexSetupX?.addEventListener('click', () => closePaintTextureSetupModal({ markDeclined: true }));
  dom.btnPaintTexSetupCancel?.addEventListener('click', () => closePaintTextureSetupModal({ markDeclined: true }));
  dom.paintTexSetupModal?.addEventListener('click', (e) => {
    if (e.target === dom.paintTexSetupModal) closePaintTextureSetupModal({ markDeclined: true });
  });
  dom.btnPaintTexSetupConfirm?.addEventListener('click', confirmPaintTextureSetup);

  bindPaintUvControls(getPaintPrimaryMesh);

  paint.painter.attach({
    domElement: dom.viewportWrap,
    pointerDownTarget: () => dom.canvas,
    overlay: dom.paintOverlay,
    getCamera: () => viewport.camera,
    getControls: () => viewport.controls,
    getScene: () => viewport.scene,
    getTargets: getPaintTargets,
    getControlsEnabled: () => !(cameraView.activeSceneCam && cameraView.camViewLocked),
    onSelect: (mesh) => {
      if (mesh !== sceneStore.selected) {
        sceneStore.selected = mesh;
        sceneStore.selectedList = mesh ? [mesh] : [];
        if (viewport.gizmo) viewport.gizmo.attach(mesh);
        syncSelectedUI();
        renderObjectList();
        syncPaintUI();
      }
    },
    beforeBeginStroke: (mesh) => {
      if (paint.painter.paintMode === 'texture' && paint.painter.tool !== 'picker' && !hasMeshTexture(mesh)) {
        _declinedSetupMeshes.delete(mesh);
        openPaintTextureSetupModal(mesh);
        return false;
      }
      return true;
    },
    onColorPick: (pickedHex) => {
      updateColorControls(pickedHex);
      paint.painter.tool = 'brush';
      syncPaintUI();
      setStatus(`Color capturado: ${pickedHex.toUpperCase()}`);
    },
    onStrokeStep: () => {
      scheduleUvPreviewUpdate(getPaintPrimaryMesh);
    },
    onStrokeEnd: (res) => {
      clearPendingUvTimerOnly();
      if (res && res.diff) {
        if (res.texture) registerPaintTexture(res.texture);
        history.push({
          type: 'paint',
          label: 'Trazo de pintura',
          mesh: res.mesh,
          geometry: res.geometry,
          texture: res.texture,
          diff: res.diff,
        });
        syncSelectedUI();
        syncPaintUI();
      } else if (paint.active) {
        updatePaintUvPreview(getPaintPrimaryMesh());
      }
    },
    onStrokeCancel: () => {
      clearPendingUvTimerOnly();
      if (paint.active) updatePaintUvPreview(getPaintPrimaryMesh());
      setStatus('Trazo cancelado.');
    },
    onRadiusChange: () => syncPaintUI(),
    onExit: () => {
      if (dom.paintTexSetupModal && !dom.paintTexSetupModal.hidden) {
        closePaintTextureSetupModal({ markDeclined: true });
        return;
      }
      if (dom.paintManagerPopover && !dom.paintManagerPopover.hidden) {
        closePaintFlyouts();
        closeInlineForm();
        return;
      }
      if (dom.paintUvModal && !dom.paintUvModal.hidden) {
        closePaintUvModal();
        return;
      }
      setPaintMode(false);
    },
  });
}

