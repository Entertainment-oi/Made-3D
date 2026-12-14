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
import { bindScrollbar } from './ui/scrollbars.js';
import { ensureLazyPanel, registerLazyPanelBinder } from './ui/lazyPanels.js';
import {
  resolveTextureSpaceOwner,
  getOrCreatePaintSpaceId,
  createTextureFolder,
  renameTextureFolder,
  toggleTextureFolderCollapsed,
  moveTextureToFolder,
  deleteTextureFolder,
  collectSpaceTextures,
} from './paint/textureSpaces.js';
import {
  layoutPaintColorFlyout,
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
import {
  startFloatingDragGhost,
  updateFloatingDragGhost,
  endFloatingDragGhost,
  updateSceneSaveDropHover,
  isPointOverSceneSaveDrop,
  isPointOutsideElementBounds,
  createDragEdgeAutoScroller,
} from './ui/dragVisual.js';
import { describeTextureForMyThings } from './scene/myThings.js';
import { saveTextureDirectlyToMyThings } from './ui/myThingsUI.js';

export { updatePaintUvPreview };

let _bound = false;
let _pendingTexSetupMesh = null;
let _pendingTexSetupCallback = null;
let _pendingTexSetupForceNew = false;
let _lastTexBgChoice = 'uv-only';
let _declinedSetupMeshes = new WeakSet();
let _inlineFormState = null;
let _texScrollbarCtrl = null;
let _uvEditorHooks = {
  openChoice: null,
  exitUvEditor: null,
  isUvActive: () => false,
  renderOverlay: null,
};

export function registerUvEditorHooks(hooks) {
  if (hooks && typeof hooks === 'object') {
    Object.assign(_uvEditorHooks, hooks);
  }
}

// Estado drag-and-drop de texturas entre carpetas del gestor
let _dragTex = null;
let _dragTexCard = null;
let _dragSpaceId = null;
let _dropFolderTargetEl = null;
let _pointerTexDragging = false;
let _folderElToId = new WeakMap();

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

function getPaintSpaceOwnerForMesh(mesh) {
  return resolveTextureSpaceOwner(mesh, {
    scene: viewport.scene,
    findOwningUserRoot,
  });
}

function registerPaintTexture(tex, spaceOwner = null) {
  if (!tex || !tex.isTexture) return tex;
  if (!tex.userData) tex.userData = {};
  if (spaceOwner) {
    tex.userData.paintSpaceId = getOrCreatePaintSpaceId(spaceOwner);
  }
  if (!Array.isArray(sceneStore.paintTextures)) sceneStore.paintTextures = [];
  if (!sceneStore.paintTextures.includes(tex)) {
    sceneStore.paintTextures.push(tex);
  }
  return tex;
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

function setTexDropTargetHighlight(el) {
  if (_dropFolderTargetEl && _dropFolderTargetEl !== el) {
    _dropFolderTargetEl.classList.remove('is-drop-target');
  }
  _dropFolderTargetEl = el || null;
  if (_dropFolderTargetEl) {
    _dropFolderTargetEl.classList.add('is-drop-target');
  }
}

function updateTexRootDropBar(show) {
  if (!dom.paintTexRootDrop) return;
  const canDropRoot = Boolean(show && _dragTex && _dragTex.userData?.paintFolderId);
  dom.paintTexRootDrop.hidden = !canDropRoot;
  if (!canDropRoot) dom.paintTexRootDrop.classList.remove('is-drop-target');
}

function clearTexDragState() {
  if (_dragTexCard) {
    _dragTexCard.classList.remove('is-dragging', 'is-drag-primed');
    _dragTexCard = null;
  }
  setTexDropTargetHighlight(null);
  endFloatingDragGhost();
  _dragTex = null;
  _dragSpaceId = null;
  _pointerTexDragging = false;
  updateTexRootDropBar(false);
}

function applyTexFolderDrop(tex, spaceId, targetFolderId) {
  if (!tex || !spaceId) return;
  const prevFolderId = tex.userData?.paintFolderId || null;
  const nextFolderId = targetFolderId || null;
  if (prevFolderId === nextFolderId) return;
  moveTextureToFolder(tex, spaceId, nextFolderId);
  if (nextFolderId) {
    toggleTextureFolderCollapsed(sceneStore, spaceId, nextFolderId, false);
  }
  renderPaintManagerList();
  setStatus(
    nextFolderId
      ? `Textura "${getTextureDisplayName(tex)}" movida a la carpeta.`
      : `Textura "${getTextureDisplayName(tex)}" sacada a la raíz.`
  );
}

function beginPointerTexDrag(tex, spaceId, cardEl, pointerId, startClientX = 0, startClientY = 0) {
  if (!tex || _pointerTexDragging) return;
  _pointerTexDragging = true;
  _dragTex = tex;
  _dragSpaceId = spaceId;
  _dragTexCard = cardEl;
  cardEl.draggable = false;
  cardEl.classList.remove('is-drag-primed');
  cardEl.classList.add('is-dragging');
  updateTexRootDropBar(true);

  const sourceFolderId = tex.userData?.paintFolderId || null;
  const sourceFolderEl = sourceFolderId ? (cardEl.closest?.('.paint-tex-folder') || null) : null;
  sourceFolderEl?.classList.add('is-drag-source-folder');

  const texInfo = describeTextureForMyThings(tex);
  const thumbEl = cardEl.querySelector('.paint-tex-thumb');
  const fallbackRect = (!startClientX && !startClientY && typeof cardEl.getBoundingClientRect === 'function')
    ? cardEl.getBoundingClientRect()
    : null;
  const cx = startClientX || (fallbackRect ? fallbackRect.left + fallbackRect.width * 0.35 : 0);
  const cy = startClientY || (fallbackRect ? fallbackRect.top + fallbackRect.height * 0.5 : 0);

  startFloatingDragGhost({
    sourceEl: cardEl,
    clientX: cx,
    clientY: cy,
    label: texInfo.defaultName,
    subtitle: texInfo.summary,
    kind: 'texture',
    previewCanvas: thumbEl,
    allowSceneDrop: true,
    initialHint: 'Arrastra a carpeta o Escena',
  });

  const evaluateTarget = (clientX, clientY) => {
    const overScene = updateSceneSaveDropHover(clientX, clientY);
    if (overScene) {
      sourceFolderEl?.classList.remove('is-exit-warning');
      setTexDropTargetHighlight(null);
      updateFloatingDragGhost(clientX, clientY, {
        hintText: 'Guardar en Escena › Mis Cosas',
        hintTone: 'scene',
      });
      return;
    }

    const hitEl = document.elementFromPoint(clientX, clientY);
    const rootHit = dom.paintTexRootDrop && !dom.paintTexRootDrop.hidden && hitEl?.closest?.('#paint-tex-root-drop');
    if (rootHit) {
      sourceFolderEl?.classList.remove('is-exit-warning');
      setTexDropTargetHighlight(dom.paintTexRootDrop);
      updateFloatingDragGhost(clientX, clientY, {
        hintText: 'Sacar de carpeta',
        hintTone: 'reparent',
      });
      return;
    }
    const folderHit = hitEl?.closest?.('.paint-tex-folder');
    const folderId = folderHit ? _folderElToId.get(folderHit) : null;
    if (folderHit && folderId && _dragTex?.userData?.paintFolderId !== folderId) {
      sourceFolderEl?.classList.remove('is-exit-warning');
      setTexDropTargetHighlight(folderHit);
      updateFloatingDragGhost(clientX, clientY, {
        hintText: 'Mover a carpeta',
        hintTone: 'reparent',
      });
      return;
    }

    if (
      sourceFolderEl &&
      _dragTex?.userData?.paintFolderId &&
      isPointOutsideElementBounds(sourceFolderEl, { clientX, clientY }, 2)
    ) {
      setTexDropTargetHighlight(null);
      sourceFolderEl.classList.add('is-exit-warning');
      updateFloatingDragGhost(clientX, clientY, {
        hintText: 'Soltar para sacar de carpeta',
        hintTone: 'reparent',
      });
      return;
    }

    sourceFolderEl?.classList.remove('is-exit-warning');
    setTexDropTargetHighlight(null);
    updateFloatingDragGhost(clientX, clientY, {
      hintText: 'Arrastra a carpeta o Escena',
      hintTone: '',
    });
  };

  const autoScroller = createDragEdgeAutoScroller(dom.paintTexList, {
    edgePx: 42,
    maxSpeedPx: 12,
    horizontalSlopPx: 44,
    onScroll: (scrollEv) => {
      _texScrollbarCtrl?.sync?.();
      evaluateTarget(scrollEv.clientX, scrollEv.clientY);
    },
  });

  const onMove = (ev) => {
    if (pointerId != null && ev.pointerId !== pointerId) return;
    if (ev.cancelable) ev.preventDefault();
    evaluateTarget(ev.clientX, ev.clientY);
    autoScroller.update(ev);
  };

  const cleanup = () => {
    autoScroller.stop();
    sourceFolderEl?.classList.remove('is-drag-source-folder', 'is-exit-warning');
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true);
  };

  const onUp = (ev) => {
    if (pointerId != null && ev.pointerId !== pointerId) return;
    const exitedSourceFolder = Boolean(
      sourceFolderEl &&
      _dragTex?.userData?.paintFolderId &&
      isPointOutsideElementBounds(sourceFolderEl, ev, 2)
    );
    cleanup();
    const sceneDropHit = isPointOverSceneSaveDrop(ev.clientX, ev.clientY);
    const hitEl = document.elementFromPoint(ev.clientX, ev.clientY);
    const rootHit = dom.paintTexRootDrop && !dom.paintTexRootDrop.hidden && hitEl?.closest?.('#paint-tex-root-drop');
    const folderHit = hitEl?.closest?.('.paint-tex-folder');
    const folderId = folderHit ? _folderElToId.get(folderHit) : null;
    const movingTex = _dragTex;
    const movingSpaceId = _dragSpaceId;
    clearTexDragState();

    if (!movingTex) return;
    if (sceneDropHit) {
      void saveTextureDirectlyToMyThings(movingTex);
      return;
    }
    if (!movingSpaceId) return;
    if (rootHit && movingTex.userData?.paintFolderId) {
      applyTexFolderDrop(movingTex, movingSpaceId, null);
    } else if (folderId && movingTex.userData?.paintFolderId !== folderId) {
      applyTexFolderDrop(movingTex, movingSpaceId, folderId);
    } else if (exitedSourceFolder && movingTex.userData?.paintFolderId) {
      applyTexFolderDrop(movingTex, movingSpaceId, null);
    }
  };

  const onCancel = (ev) => {
    if (pointerId != null && ev.pointerId !== pointerId) return;
    cleanup();
    clearTexDragState();
  };

  window.addEventListener('pointermove', onMove, { passive: false, capture: true });
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onCancel, true);
}

function openInlineForm(mode, initialValue, targetId = null, spaceId = null) {
  if (!dom.paintMgrInlineForm || !dom.paintMgrInlineInput) return;
  _inlineFormState = { mode, targetId, spaceId };
  dom.paintMgrInlineForm.hidden = false;
  dom.paintMgrInlineInput.value = initialValue || '';
  dom.paintMgrInlineInput.placeholder =
    mode === 'new-folder'
      ? 'Nombre de la carpeta...'
      : mode === 'rename-folder'
      ? 'Nuevo nombre de la carpeta...'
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
  if (st.mode === 'new-folder' && st.spaceId) {
    const created = createTextureFolder(sceneStore, st.spaceId, value);
    setStatus(`Carpeta "${created.name}" creada.`);
  } else if (st.mode === 'rename-folder' && st.spaceId && st.targetId) {
    const updated = renameTextureFolder(sceneStore, st.spaceId, st.targetId, value);
    if (updated) setStatus(`Carpeta renombrada a "${updated.name}".`);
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
  if (tex.userData?.backgroundMode) {
    if (tex.userData.backgroundMode !== 'solid') {
      mat.transparent = true;
    } else if (tex.userData?.isPaintTexture && !(typeof mat.opacity === 'number' && mat.opacity < 1)) {
      mat.transparent = false;
    }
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

function createTextureCardElement(tex, idx, { primary, activeTex, spaceId, isChild = false }) {
  const item = document.createElement('div');
  item.className = 'paint-tex-item' + (isChild ? ' is-child' : '');
  if (tex === activeTex) item.classList.add('is-active');
  item.draggable = false;

  const top = document.createElement('div');
  top.className = 'paint-tex-item-top';

  const handle = document.createElement('span');
  handle.className = 'paint-tex-drag-handle';
  handle.title = 'Arrastra para agrupar o guardar en Escena';
  handle.textContent = '⋮⋮';
  handle.addEventListener('pointerdown', (e) => {
    if (e.button && e.button !== 0) return;
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
    beginPointerTexDrag(tex, spaceId, item, e.pointerId, e.clientX, e.clientY);
  });

  // Arrastrar desde la tarjeta: umbral inmediato en ratón o pulsación corta en táctil
  item.addEventListener('pointerdown', (e) => {
    if (e.button && e.button !== 0) return;
    if (e.target?.closest?.('button,input,select,.paint-tex-drag-handle')) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const pid = e.pointerId;
    const isMouse = e.pointerType === 'mouse';
    let holdTimer = 0;
    let primeTimer = 0;

    const cleanupWatch = () => {
      clearTimeout(holdTimer);
      clearTimeout(primeTimer);
      item.classList.remove('is-drag-primed');
      window.removeEventListener('pointermove', onWatchMove, true);
      window.removeEventListener('pointerup', cleanupWatch, true);
      window.removeEventListener('pointercancel', cleanupWatch, true);
    };

    const onWatchMove = (mv) => {
      if (mv.pointerId !== pid) return;
      const dist = Math.hypot(mv.clientX - startX, mv.clientY - startY);
      if (isMouse) {
        if (dist >= 5) {
          cleanupWatch();
          beginPointerTexDrag(tex, spaceId, item, pid, mv.clientX, mv.clientY);
        }
        return;
      }
      if (dist > 8) cleanupWatch();
    };

    if (!isMouse) {
      primeTimer = setTimeout(() => {
        item.classList.add('is-drag-primed');
      }, 90);
      holdTimer = setTimeout(() => {
        cleanupWatch();
        try { navigator.vibrate?.(15); } catch {}
        beginPointerTexDrag(tex, spaceId, item, pid, startX, startY);
      }, 210);
    }

    window.addEventListener('pointermove', onWatchMove, true);
    window.addEventListener('pointerup', cleanupWatch, true);
    window.addEventListener('pointercancel', cleanupWatch, true);
  });

  item.addEventListener('dragstart', (e) => {
    if (_pointerTexDragging) {
      e.preventDefault();
      return;
    }
    _dragTex = tex;
    _dragSpaceId = spaceId;
    _dragTexCard = item;
    item.classList.add('is-dragging');
    updateTexRootDropBar(true);
    try {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', getTextureDisplayName(tex, idx));
    } catch (_) {}
  });
  item.addEventListener('dragend', () => clearTexDragState());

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
  const tags = [w && h ? `${w}×${h}` : 'Imagen'];
  if (tex.userData?.sharedFolderAtlas) tags.push('Atlas');
  if (useCount > 0) tags.push(`${useCount} pieza${useCount === 1 ? '' : 's'}`);

  const metaEl = document.createElement('div');
  metaEl.className = 'paint-tex-item-meta';
  metaEl.textContent = tags.join(' · ');

  info.appendChild(nameEl);
  info.appendChild(metaEl);
  top.appendChild(handle);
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
    openInlineForm('rename-tex', getTextureDisplayName(tex, idx), tex, spaceId);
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

  actions.appendChild(btnUse);
  actions.appendChild(btnRen);
  actions.appendChild(btnExp);
  actions.appendChild(btnDel);

  item.appendChild(top);
  item.appendChild(actions);
  return item;
}

export function renderPaintManagerList() {
  const primary = getPaintPrimaryMesh();
  const spaceOwner = getPaintSpaceOwnerForMesh(primary);
  const activeTex = getPrimaryTex(primary);
  const folderCtx = getFolderPaintContext(primary);

  if (dom.paintMgrOwner) {
    dom.paintMgrOwner.textContent = folderCtx
      ? `${folderCtx.folder.name || 'Carpeta'} (${folderCtx.meshes.length} piezas)`
      : spaceOwner
      ? (spaceOwner.name || `Malla #${spaceOwner.id}`)
      : 'Sin selección';
  }
  if (dom.btnPaintFolderAdd) {
    dom.btnPaintFolderAdd.disabled = !spaceOwner;
  }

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
  dom.paintTexList.innerHTML = '';
  _folderElToId = new WeakMap();

  if (!spaceOwner) {
    const empty = document.createElement('div');
    empty.className = 'paint-tex-empty';
    empty.textContent = 'Selecciona un objeto para ver sus texturas y carpetas.';
    dom.paintTexList.appendChild(empty);
    _texScrollbarCtrl?.sync?.();
    return;
  }

  const { spaceId, space, textures } = collectSpaceTextures(spaceOwner, { sceneStore });
  const folders = space?.folders || [];

  if (!textures.length && !folders.length) {
    const empty = document.createElement('div');
    empty.className = 'paint-tex-empty';
    empty.textContent = 'Este objeto aún no tiene texturas. Usa "+ Nueva" o "+ Carpeta".';
    dom.paintTexList.appendChild(empty);
    _texScrollbarCtrl?.sync?.();
    return;
  }

  // 1. Carpetas de este espacio de texturas
  folders.forEach((folder) => {
    const folderTextures = textures.filter((t) => t.userData?.paintFolderId === folder.id);
    const box = document.createElement('div');
    box.className = 'paint-tex-folder';
    _folderElToId.set(box, folder.id);

    box.addEventListener('dragover', (e) => {
      if (!_dragTex || _dragSpaceId !== spaceId || _dragTex.userData?.paintFolderId === folder.id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setTexDropTargetHighlight(box);
    });
    box.addEventListener('dragleave', (e) => {
      if (_dropFolderTargetEl === box && !box.contains(e.relatedTarget)) {
        setTexDropTargetHighlight(null);
      }
    });
    box.addEventListener('drop', (e) => {
      if (!_dragTex || _dragSpaceId !== spaceId || _dragTex.userData?.paintFolderId === folder.id) return;
      e.preventDefault();
      const movingTex = _dragTex;
      clearTexDragState();
      applyTexFolderDrop(movingTex, spaceId, folder.id);
    });

    const head = document.createElement('div');
    head.className = 'paint-tex-folder-head';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'paint-tex-folder-toggle';
    toggleBtn.textContent = folder.collapsed ? '▸' : '▾';
    toggleBtn.title = folder.collapsed ? 'Expandir carpeta' : 'Contraer carpeta';
    toggleBtn.addEventListener('click', () => {
      toggleTextureFolderCollapsed(sceneStore, spaceId, folder.id);
      renderPaintManagerList();
    });

    const nameEl = document.createElement('span');
    nameEl.className = 'paint-tex-folder-name';
    nameEl.textContent = folder.name;

    const countEl = document.createElement('span');
    countEl.className = 'paint-tex-folder-count';
    countEl.textContent = String(folderTextures.length);

    const btnRen = document.createElement('button');
    btnRen.type = 'button';
    btnRen.className = 'paint-mgr-icon-btn';
    btnRen.textContent = 'Ren.';
    btnRen.title = 'Renombrar carpeta';
    btnRen.addEventListener('click', () => {
      openInlineForm('rename-folder', folder.name, folder.id, spaceId);
    });

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'paint-mgr-icon-btn is-danger';
    btnDel.textContent = '×';
    btnDel.title = 'Eliminar carpeta (las texturas vuelven a la raíz)';
    btnDel.addEventListener('click', () => {
      const removed = deleteTextureFolder(sceneStore, spaceId, folder.id, textures);
      renderPaintManagerList();
      if (removed) setStatus(`Carpeta "${removed.name}" eliminada.`);
    });

    head.append(toggleBtn, nameEl, countEl, btnRen, btnDel);
    box.appendChild(head);

    const childrenWrap = document.createElement('div');
    childrenWrap.className = 'paint-tex-folder-children';
    childrenWrap.hidden = Boolean(folder.collapsed);
    if (!folderTextures.length) {
      const hint = document.createElement('div');
      hint.className = 'paint-tex-item-meta';
      hint.textContent = 'Arrastra aquí texturas para agruparlas.';
      childrenWrap.appendChild(hint);
    } else {
      folderTextures.forEach((tex) => {
        const idx = textures.indexOf(tex);
        childrenWrap.appendChild(
          createTextureCardElement(tex, idx, { primary, activeTex, spaceId, isChild: true })
        );
      });
    }
    box.appendChild(childrenWrap);
    dom.paintTexList.appendChild(box);
  });

  // 2. Texturas sueltas en la raíz de este objeto / modelo
  const rootTextures = textures.filter((t) => !t.userData?.paintFolderId);
  rootTextures.forEach((tex) => {
    const idx = textures.indexOf(tex);
    dom.paintTexList.appendChild(
      createTextureCardElement(tex, idx, { primary, activeTex, spaceId, isChild: false })
    );
  });

  requestAnimationFrame(() => _texScrollbarCtrl?.sync?.());
}

export function closePaintTextureSetupModal({ markDeclined = false } = {}) {
  if (markDeclined && _pendingTexSetupMesh) {
    _declinedSetupMeshes.add(_pendingTexSetupMesh);
  }
  _pendingTexSetupMesh = null;
  _pendingTexSetupCallback = null;
  _pendingTexSetupForceNew = false;
  if (dom.paintTexSetupModal) {
    dom.paintTexSetupModal.hidden = true;
  }
}

export function openPaintTextureSetupModal(
  mesh,
  { onCreated = null, allowExisting = false, forceNew = false } = {}
) {
  if (!mesh || !Painter.isPaintable(mesh)) return false;
  if (!dom.paintTexSetupModal) {
    if (typeof document !== 'undefined' && document.getElementById('viewport-wrap')) {
      void ensureLazyPanel('paint').then(() => {
        if (dom.paintTexSetupModal) {
          openPaintTextureSetupModal(mesh, { onCreated, allowExisting, forceNew });
        }
      });
    }
    return false;
  }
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

  // Nombre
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
  const folderCtx = getFolderPaintContext(mesh);
  const spaceOwner = getPaintSpaceOwnerForMesh(mesh);
  const spaceId = getOrCreatePaintSpaceId(spaceOwner);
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
    const packRes = Painter.packSharedFolderUvAtlas(folderCtx.meshes, {
      width,
      height,
      backgroundMode,
      baseColor,
      preserveExisting,
      name: texName,
      folderName: folderCtx.folder?.name || '',
      scene: viewport.scene,
    });
    tex = packRes?.isTexture ? packRes : (packRes?.texture || null);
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
        scene: viewport.scene,
      });
      if (upgraded) {
        tex = Painter.resizePaintTexture(mesh, { width, height }, viewport.scene) || upgraded;
      }
    } else {
      if (existing) registerPaintTexture(existing, spaceOwner);
      tex = Painter.ensurePaintTexture(mesh, {
        width,
        height,
        backgroundMode,
        baseColor,
        name: texName,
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
    tex.userData.paintSpaceId = spaceId;
    if (!tex.userData.paintFolderId) tex.userData.paintFolderId = null;
    registerPaintTexture(tex, spaceOwner);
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

function syncPaintFlyoutLayering() {
  const colorOpen = Boolean(dom.popPaintColor && !dom.popPaintColor.hidden);
  const moreOpen = Boolean(dom.popPaintMore && !dom.popPaintMore.hidden);
  const mgrOpen = Boolean(dom.paintManagerPopover && !dom.paintManagerPopover.hidden);
  dom.paintParamsBar?.classList.toggle('has-open-flyout', colorOpen || moreOpen);
  dom.paintTopLeft?.classList.toggle('has-open-flyout', mgrOpen);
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
  syncPaintFlyoutLayering();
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
  } else {
    syncPaintFlyoutLayering();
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
  if (dom.btnPaintEditUv) {
    dom.btnPaintEditUv.disabled = !targetMesh;
  }

  if (dom.paintMeshInfo) {
    if (targetMesh) {
      const vCount = targetMesh.geometry?.attributes?.position?.count || 0;
      const tex = getPrimaryTex(targetMesh);
      const spaceOwner = getPaintSpaceOwnerForMesh(targetMesh);
      if (tex) registerPaintTexture(tex, spaceOwner);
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

  if (!next && _uvEditorHooks.isUvActive?.()) {
    _uvEditorHooks.exitUvEditor?.({ commit: false, silent: true });
  }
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
  if (next && !dom.paintBrushBar && typeof document !== 'undefined' && document.getElementById('viewport-wrap')) {
    void ensureLazyPanel('paint').then(() => {
      if (paint.active || viewport.isLayoutEditor) syncPaintUI();
    });
  }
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
  if (_uvEditorHooks.isUvActive?.()) {
    _uvEditorHooks.renderOverlay?.(camera);
    return;
  }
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

let _paintDomBound = false;
function bindPaintModeDom() {
  if (_paintDomBound || !dom.paintBrushBar) return;
  _paintDomBound = true;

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

  // Menú hamburguesa superior izquierda (Gestor de texturas y carpetas)
  dom.btnPaintMenu?.addEventListener('click', () => {
    if (!dom.paintManagerPopover) return;
    const willOpen = dom.paintManagerPopover.hidden;
    closePaintFlyouts(willOpen ? dom.paintManagerPopover.id : null);
    dom.paintManagerPopover.hidden = !willOpen;
    dom.btnPaintMenu.classList.toggle('is-active', willOpen);
    dom.btnPaintMenu.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    syncPaintFlyoutLayering();
    if (willOpen) {
      closeInlineForm();
      renderPaintManagerList();
      if (!_texScrollbarCtrl && dom.paintTexList) {
        _texScrollbarCtrl = bindScrollbar(dom.paintTexList, { axis: 'y', inset: 3, edgeOffset: 2 });
      }
      requestAnimationFrame(() => _texScrollbarCtrl?.sync?.());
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
  dom.btnPaintFolderAdd?.addEventListener('click', () => {
    const primary = getPaintPrimaryMesh();
    const spaceOwner = getPaintSpaceOwnerForMesh(primary);
    if (!spaceOwner) return;
    const spaceId = getOrCreatePaintSpaceId(spaceOwner);
    const { space } = collectSpaceTextures(spaceOwner, { sceneStore });
    const nextIdx = (space?.folders?.length || 0) + 1;
    openInlineForm('new-folder', `Carpeta ${nextIdx}`, null, spaceId);
  });

  if (dom.paintTexRootDrop) {
    dom.paintTexRootDrop.addEventListener('dragover', (e) => {
      if (!_dragTex || !_dragTex.userData?.paintFolderId) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setTexDropTargetHighlight(dom.paintTexRootDrop);
    });
    dom.paintTexRootDrop.addEventListener('dragleave', () => {
      if (_dropFolderTargetEl === dom.paintTexRootDrop) setTexDropTargetHighlight(null);
    });
    dom.paintTexRootDrop.addEventListener('drop', (e) => {
      if (!_dragTex || !_dragSpaceId || !_dragTex.userData?.paintFolderId) return;
      e.preventDefault();
      const movingTex = _dragTex;
      const movingSpaceId = _dragSpaceId;
      clearTexDragState();
      applyTexFolderDrop(movingTex, movingSpaceId, null);
    });
  }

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
    syncPaintFlyoutLayering();
    if (willOpen) {
      syncAllRanges(dom.popPaintColor);
      updateColorControls(paint.painter.color);
      layoutPaintColorFlyout();
      requestAnimationFrame(() => layoutPaintColorFlyout());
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
    syncPaintFlyoutLayering();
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
  dom.btnPaintEditUv?.addEventListener('click', () => {
    closePaintFlyouts();
    const mesh = getPaintPrimaryMesh();
    if (!mesh) {
      setStatus('Selecciona un objeto para editar sus UVs.', true);
      return;
    }
    _uvEditorHooks.openChoice?.(mesh);
  });

  // Modal de configuración de textura
  dom.paintTexBgColor?.addEventListener('input', (e) => {
    const hex = String(e.target.value || '#ffffff').toUpperCase();
    if (dom.paintTexSetupSwatch) {
      dom.paintTexSetupSwatch.style.background = hex;
    }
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
}

export function bindPaintControls() {
  if (_bound) return;
  _bound = true;

  registerLazyPanelBinder('paint', bindPaintModeDom);
  bindPaintModeDom();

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
        if (res.texture) registerPaintTexture(res.texture, getPaintSpaceOwnerForMesh(res.mesh));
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

