import { BufferAttribute } from '../../../src/geometry/BufferAttribute.js';
import { dom, setStatus } from '../../dom.js';
import { sceneStore, viewport, sculpt, edit, paint, rig, timeline } from '../../store.js';
import { history } from '../../history.js';
import { setSculptMode } from '../../sculptController.js';
import { setEditMode } from '../../editController.js';
import { recordAutoKeyframeIfNeeded, insertKeyframeAt } from '../../animationController.js';
import { syncRangeVisual } from '../rangeControls.js';
import { prepareVirtualKeyboardInput } from '../virtualKeyboard.js';

export const MAX_SHAPE_KEYS = 32;

const BACK_ARROW_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>`;
const KEYFRAME_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><polygon points="12,3 21,12 12,21 3,12"/></svg>`;

// Estado de UI del panel de detalle y sesión de edición activa
let _detailIndex = null;
let _detailMesh = null;
let _editSession = null; // { mesh, index, name, basePos, baseNor, prevInfluences }
let _createOpen = false;
let _bannerConfirmOpen = false;
let _uiHooks = {
  syncAppModeUI: null,
  syncShapeModeLocks: null,
  closeAllPopovers: null,
};

export function registerShapeKeyHooks({ syncAppModeUI = null, syncShapeModeLocks = null, closeAllPopovers = null } = {}) {
  if (syncAppModeUI) _uiHooks.syncAppModeUI = syncAppModeUI;
  if (syncShapeModeLocks) _uiHooks.syncShapeModeLocks = syncShapeModeLocks;
  if (closeAllPopovers) _uiHooks.closeAllPopovers = closeAllPopovers;
}

export function isShapeKeySupported(obj) {
  return Boolean(obj && obj.isMesh && obj.geometry?.attributes?.position?.array);
}

export function getActiveShapeKeyEditSession() {
  return _editSession;
}

export function isModeAllowedDuringShapeEdit(mode) {
  return mode === 'modelar' || mode === 'edicion';
}

export function ensureMeshMorphArrays(mesh) {
  if (!isShapeKeySupported(mesh)) return null;
  const geo = mesh.geometry;
  if (!geo.morphAttributes) {
    geo.morphAttributes = { position: [], normal: [] };
  }
  if (!Array.isArray(geo.morphAttributes.position)) geo.morphAttributes.position = [];
  if (!Array.isArray(geo.morphAttributes.normal)) geo.morphAttributes.normal = [];
  geo.morphTargetsRelative = true;
  if (!Array.isArray(mesh.morphTargetInfluences)) mesh.morphTargetInfluences = [];
  if (!mesh.morphTargetDictionary || typeof mesh.morphTargetDictionary !== 'object') {
    mesh.morphTargetDictionary = {};
  }

  const count = geo.morphAttributes.position.length;
  const vLen = geo.attributes.position.array.length;
  while (mesh.morphTargetInfluences.length < count) mesh.morphTargetInfluences.push(0);
  if (mesh.morphTargetInfluences.length > count) mesh.morphTargetInfluences.length = count;

  // Normalizar nombres faltantes si llegaron morphs desde GLTF sin diccionario completo
  const usedIndices = new Set(Object.values(mesh.morphTargetDictionary));
  for (let i = 0; i < count; i++) {
    if (!usedIndices.has(i)) {
      let fallback = `Forma ${i + 1}`;
      let n = i + 1;
      while (Object.prototype.hasOwnProperty.call(mesh.morphTargetDictionary, fallback)) {
        n++;
        fallback = `Forma ${n}`;
      }
      mesh.morphTargetDictionary[fallback] = i;
      usedIndices.add(i);
    }
    if (!geo.morphAttributes.normal[i] || geo.morphAttributes.normal[i].array.length !== vLen) {
      geo.morphAttributes.normal[i] = new BufferAttribute(new Float32Array(vLen), 3);
    }
  }
  return geo;
}

export function getShapeKeyNamesArray(mesh) {
  if (!mesh || !mesh.geometry?.morphAttributes?.position) return [];
  const count = mesh.geometry.morphAttributes.position.length;
  const names = new Array(count);
  const dict = mesh.morphTargetDictionary || {};
  for (const [name, idx] of Object.entries(dict)) {
    const i = Number(idx);
    if (Number.isInteger(i) && i >= 0 && i < count) {
      names[i] = name;
    }
  }
  for (let i = 0; i < count; i++) {
    if (!names[i]) names[i] = `Forma ${i + 1}`;
  }
  return names;
}

export function getShapeKeysList(mesh) {
  if (!isShapeKeySupported(mesh)) return [];
  const posList = mesh.geometry.morphAttributes?.position;
  if (!Array.isArray(posList) || !posList.length) return [];
  const names = getShapeKeyNamesArray(mesh);
  const inf = Array.isArray(mesh.morphTargetInfluences) ? mesh.morphTargetInfluences : [];
  return posList.map((attr, index) => ({
    index,
    name: names[index] || `Forma ${index + 1}`,
    weight: Number.isFinite(inf[index]) ? inf[index] : 0,
    hasDelta: hasNonZeroDelta(attr?.array),
  }));
}

function hasNonZeroDelta(arr) {
  if (!arr || !arr.length) return false;
  for (let i = 0; i < arr.length; i++) {
    if (Math.abs(arr[i]) > 1e-6) return true;
  }
  return false;
}

function makeUniqueShapeName(mesh, rawName, ignoreIndex = -1) {
  const base = String(rawName || '').trim() || `Forma ${(mesh.geometry?.morphAttributes?.position?.length || 0) + 1}`;
  const dict = mesh.morphTargetDictionary || {};
  const taken = new Set();
  for (const [k, v] of Object.entries(dict)) {
    if (Number(v) !== ignoreIndex) taken.add(k);
  }
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

function rebuildDictionaryFromNames(mesh, names) {
  const dict = {};
  for (let i = 0; i < names.length; i++) {
    dict[names[i]] = i;
  }
  mesh.morphTargetDictionary = dict;
}

function markMeshGeometryDirty(mesh) {
  const geo = mesh?.geometry;
  if (!geo) return;
  if (geo.attributes.position) geo.attributes.position.version++;
  if (geo.attributes.normal) geo.attributes.normal.version++;
  geo._modifiedBySculpt = true;
  if (typeof geo.computeBoundingBox === 'function') geo.computeBoundingBox();
  if (typeof geo.computeBoundingSphere === 'function') geo.computeBoundingSphere();
}

export function createShapeKey(mesh, rawName) {
  const geo = ensureMeshMorphArrays(mesh);
  if (!geo) return null;
  if (geo.morphAttributes.position.length >= MAX_SHAPE_KEYS) {
    return { error: `Límite máximo de ${MAX_SHAPE_KEYS} formas por malla alcanzado.` };
  }
  const vLen = geo.attributes.position.array.length;
  const name = makeUniqueShapeName(mesh, rawName);
  const index = geo.morphAttributes.position.length;
  geo.morphAttributes.position.push(new BufferAttribute(new Float32Array(vLen), 3));
  geo.morphAttributes.normal.push(new BufferAttribute(new Float32Array(vLen), 3));
  mesh.morphTargetInfluences.push(0);
  mesh.morphTargetDictionary[name] = index;
  return { index, name };
}

export function renameShapeKey(mesh, index, rawName) {
  const geo = ensureMeshMorphArrays(mesh);
  if (!geo) return null;
  const names = getShapeKeyNamesArray(mesh);
  if (index < 0 || index >= names.length) return null;
  const nextName = makeUniqueShapeName(mesh, rawName, index);
  names[index] = nextName;
  rebuildDictionaryFromNames(mesh, names);
  if (_editSession && _editSession.mesh === mesh && _editSession.index === index) {
    _editSession.name = nextName;
  }
  return nextName;
}

export function duplicateShapeKey(mesh, index) {
  const geo = ensureMeshMorphArrays(mesh);
  if (!geo) return null;
  const names = getShapeKeyNamesArray(mesh);
  if (index < 0 || index >= names.length) return null;
  if (geo.morphAttributes.position.length >= MAX_SHAPE_KEYS) {
    return { error: `Límite máximo de ${MAX_SHAPE_KEYS} formas por malla alcanzado.` };
  }
  const srcPos = geo.morphAttributes.position[index];
  const srcNor = geo.morphAttributes.normal[index];
  const name = makeUniqueShapeName(mesh, `${names[index]} copia`);
  const newIndex = geo.morphAttributes.position.length;
  geo.morphAttributes.position.push(new BufferAttribute(srcPos.array.slice(), 3));
  geo.morphAttributes.normal.push(
    new BufferAttribute(srcNor ? srcNor.array.slice() : new Float32Array(srcPos.array.length), 3)
  );
  mesh.morphTargetInfluences.push(0);
  mesh.morphTargetDictionary[name] = newIndex;
  return { index: newIndex, name };
}

export function resetShapeKey(mesh, index) {
  const geo = ensureMeshMorphArrays(mesh);
  if (!geo) return false;
  const posAttr = geo.morphAttributes.position[index];
  const norAttr = geo.morphAttributes.normal[index];
  if (!posAttr) return false;
  posAttr.array.fill(0);
  posAttr.version++;
  if (norAttr) {
    norAttr.array.fill(0);
    norAttr.version++;
  }
  if (_editSession && _editSession.mesh === mesh && _editSession.index === index) {
    geo.attributes.position.array.set(_editSession.basePos);
    if (_editSession.baseNor && geo.attributes.normal) {
      geo.attributes.normal.array.set(_editSession.baseNor);
    }
    markMeshGeometryDirty(mesh);
    refreshEditModeMeshIfActive(mesh);
  }
  return true;
}

export function deleteShapeKey(mesh, index) {
  const geo = ensureMeshMorphArrays(mesh);
  if (!geo) return false;
  const names = getShapeKeyNamesArray(mesh);
  if (index < 0 || index >= names.length) return false;

  if (_editSession && _editSession.mesh === mesh) {
    if (_editSession.index === index) {
      cancelShapeKeyEdit({ silent: true });
    } else if (_editSession.index > index) {
      _editSession.index -= 1;
      if (_editSession.prevInfluences.length > index) {
        _editSession.prevInfluences.splice(index, 1);
      }
    }
  }

  geo.morphAttributes.position.splice(index, 1);
  if (geo.morphAttributes.normal.length > index) {
    geo.morphAttributes.normal.splice(index, 1);
  }
  mesh.morphTargetInfluences.splice(index, 1);
  names.splice(index, 1);
  rebuildDictionaryFromNames(mesh, names);
  return true;
}

export function mirrorShapeKeyX(mesh, index) {
  const geo = ensureMeshMorphArrays(mesh);
  if (!geo) return { ok: false, matched: 0 };
  const basePos = _editSession && _editSession.mesh === mesh ? _editSession.basePos : geo.attributes.position.array;
  const posAttr = geo.morphAttributes.position[index];
  const norAttr = geo.morphAttributes.normal[index];
  if (!posAttr) return { ok: false, matched: 0 };

  const vCount = Math.floor(basePos.length / 3);
  const srcP = posAttr.array.slice();
  const srcN = norAttr ? norAttr.array.slice() : null;
  const dstP = new Float32Array(srcP.length);
  const dstN = srcN ? new Float32Array(srcN.length) : null;

  // Buscar rango para tolerancia adaptativa
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < vCount; i++) {
    const x = basePos[i * 3], y = basePos[i * 3 + 1], z = basePos[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const span = Math.max(1e-3, maxX - minX, maxY - minY, maxZ - minZ);
  const maxDistSq = Math.pow(span * 0.04, 2);

  let matched = 0;
  for (let i = 0; i < vCount; i++) {
    const tx = -basePos[i * 3];
    const ty = basePos[i * 3 + 1];
    const tz = basePos[i * 3 + 2];
    let best = i;
    let bestD2 = maxDistSq;
    for (let j = 0; j < vCount; j++) {
      const dx = basePos[j * 3] - tx;
      const dy = basePos[j * 3 + 1] - ty;
      const dz = basePos[j * 3 + 2] - tz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = j;
      }
    }
    if (best !== i || Math.abs(basePos[i * 3]) <= span * 0.01) matched++;
    const i3 = i * 3;
    const b3 = best * 3;
    dstP[i3] = -srcP[b3];
    dstP[i3 + 1] = srcP[b3 + 1];
    dstP[i3 + 2] = srcP[b3 + 2];
    if (dstN && srcN) {
      dstN[i3] = -srcN[b3];
      dstN[i3 + 1] = srcN[b3 + 1];
      dstN[i3 + 2] = srcN[b3 + 2];
    }
  }

  posAttr.array.set(dstP);
  posAttr.version++;
  if (norAttr && dstN) {
    norAttr.array.set(dstN);
    norAttr.version++;
  }
  if (_editSession && _editSession.mesh === mesh && _editSession.index === index) {
    const curP = geo.attributes.position.array;
    for (let i = 0; i < curP.length; i++) curP[i] = _editSession.basePos[i] + dstP[i];
    if (_editSession.baseNor && geo.attributes.normal && dstN) {
      const curN = geo.attributes.normal.array;
      for (let i = 0; i < curN.length; i++) curN[i] = _editSession.baseNor[i] + dstN[i];
    }
    markMeshGeometryDirty(mesh);
    refreshEditModeMeshIfActive(mesh);
  }
  return { ok: true, matched };
}

function refreshEditModeMeshIfActive(mesh) {
  if (edit.active && edit.editor && edit.editor.mesh === mesh) {
    edit.editor.setMesh(mesh);
  }
}

export function startShapeKeyEdit(mesh, index) {
  const geo = ensureMeshMorphArrays(mesh);
  if (!geo) return false;
  const names = getShapeKeyNamesArray(mesh);
  if (index < 0 || index >= names.length) return false;

  if (_editSession && _editSession.mesh === mesh && _editSession.index === index) {
    syncShapeEditBanner();
    return true;
  }
  if (_editSession) {
    cancelShapeKeyEdit({ silent: true });
  }

  const basePos = geo.attributes.position.array.slice();
  const baseNor = geo.attributes.normal ? geo.attributes.normal.array.slice() : null;
  const prevInfluences = mesh.morphTargetInfluences.slice();
  const targetPos = geo.morphAttributes.position[index]?.array;
  const targetNor = geo.morphAttributes.normal[index]?.array;

  // Desactivar pesos temporalmente para no duplicar el desplazamiento en el shader
  mesh.morphTargetInfluences.fill(0);

  if (targetPos && targetPos.length === basePos.length) {
    const pArr = geo.attributes.position.array;
    for (let i = 0; i < pArr.length; i++) {
      pArr[i] = basePos[i] + targetPos[i];
    }
  }
  if (baseNor && targetNor && targetNor.length === baseNor.length) {
    const nArr = geo.attributes.normal.array;
    for (let i = 0; i < nArr.length; i++) {
      nArr[i] = baseNor[i] + targetNor[i];
    }
  } else if (targetPos && hasNonZeroDelta(targetPos) && typeof geo.computeVertexNormals === 'function') {
    geo.computeVertexNormals();
  }

  _editSession = {
    mesh,
    index,
    name: names[index],
    basePos,
    baseNor,
    prevInfluences,
  };
  _detailMesh = mesh;
  _detailIndex = index;
  _bannerConfirmOpen = false;

  markMeshGeometryDirty(mesh);
  refreshEditModeMeshIfActive(mesh);
  syncShapeEditBanner();
  _uiHooks.syncShapeModeLocks?.();
  setStatus(`Editando forma "${names[index]}". Esculpe o mueve vértices y guarda cuando termines.`);
  return true;
}

export function saveShapeKeyEdit() {
  if (!_editSession) return false;
  const { mesh, index, name, basePos, baseNor, prevInfluences } = _editSession;
  const geo = ensureMeshMorphArrays(mesh);
  if (!geo) {
    _editSession = null;
    _bannerConfirmOpen = false;
    syncShapeEditBanner();
    _uiHooks.syncShapeModeLocks?.();
    return false;
  }

  const curPos = geo.attributes.position.array;
  if (curPos.length !== basePos.length) {
    setStatus(
      `No se pudo guardar "${name}": cambió el número de vértices. Descarta los cambios o usa Esculpido / mover vértices sin extruir ni cortar.`,
      true
    );
    return false;
  }

  const posTarget = geo.morphAttributes.position[index];
  const norTarget = geo.morphAttributes.normal[index];
  if (!posTarget) {
    _editSession = null;
    _bannerConfirmOpen = false;
    syncShapeEditBanner();
    _uiHooks.syncShapeModeLocks?.();
    return false;
  }

  // Asegurar normales actualizadas del estado esculpido antes de restar
  if (baseNor && typeof geo.computeVertexNormals === 'function') {
    geo.computeVertexNormals();
  }
  const curNor = geo.attributes.normal ? geo.attributes.normal.array : null;

  const dPos = posTarget.array;
  for (let i = 0; i < basePos.length; i++) {
    dPos[i] = curPos[i] - basePos[i];
  }
  posTarget.version++;

  if (norTarget && baseNor && curNor && curNor.length === baseNor.length) {
    const dNor = norTarget.array;
    for (let i = 0; i < baseNor.length; i++) {
      dNor[i] = curNor[i] - baseNor[i];
    }
    norTarget.version++;
  }

  // Restaurar la malla base y dejar la forma guardada en 1.0 para ver el resultado al instante
  curPos.set(basePos);
  if (baseNor && geo.attributes.normal) {
    geo.attributes.normal.array.set(baseNor);
  }
  for (let i = 0; i < mesh.morphTargetInfluences.length; i++) {
    mesh.morphTargetInfluences[i] = prevInfluences[i] ?? 0;
  }
  if (index >= 0 && index < mesh.morphTargetInfluences.length) {
    mesh.morphTargetInfluences[index] = 1;
  }

  _editSession = null;
  _bannerConfirmOpen = false;
  markMeshGeometryDirty(mesh);
  refreshEditModeMeshIfActive(mesh);
  syncShapeEditBanner();
  _uiHooks.syncShapeModeLocks?.();
  syncShapeKeysUI();
  setStatus(`Forma "${name}" guardada correctamente.`);
  return true;
}

export function cancelShapeKeyEdit({ silent = false } = {}) {
  if (!_editSession) return false;
  const { mesh, name, basePos, baseNor, prevInfluences } = _editSession;
  const geo = mesh?.geometry;
  if (geo?.attributes?.position?.array && geo.attributes.position.array.length === basePos.length) {
    geo.attributes.position.array.set(basePos);
  }
  if (baseNor && geo?.attributes?.normal?.array && geo.attributes.normal.array.length === baseNor.length) {
    geo.attributes.normal.array.set(baseNor);
  }
  if (Array.isArray(mesh?.morphTargetInfluences)) {
    for (let i = 0; i < mesh.morphTargetInfluences.length; i++) {
      mesh.morphTargetInfluences[i] = prevInfluences[i] ?? 0;
    }
  }
  _editSession = null;
  _bannerConfirmOpen = false;
  markMeshGeometryDirty(mesh);
  refreshEditModeMeshIfActive(mesh);
  syncShapeEditBanner();
  _uiHooks.syncShapeModeLocks?.();
  syncShapeKeysUI();
  if (!silent) {
    setStatus(`Cambios descartados en "${name}".`);
  }
  return true;
}

export function setShapeKeyWeight(mesh, index, weight, { recordAnim = true } = {}) {
  const geo = ensureMeshMorphArrays(mesh);
  if (!geo) return;
  if (index < 0 || index >= mesh.morphTargetInfluences.length) return;
  const w = Math.max(0, Math.min(1, Number(weight) || 0));
  mesh.morphTargetInfluences[index] = w;
  if (recordAnim) {
    recordAutoKeyframeIfNeeded([mesh], { properties: ['morphTargetInfluences'] });
  }
}

export function closeShapeKeyDetail() {
  _detailIndex = null;
  _detailMesh = null;
  if (dom.shapeKeyDetail) dom.shapeKeyDetail.hidden = true;
  if (dom.objectEditor && sceneStore.selected) dom.objectEditor.hidden = false;
  if (dom.objectEmpty && !sceneStore.selected) dom.objectEmpty.hidden = false;
}

export function openShapeKeyDetail(mesh, index) {
  if (!isShapeKeySupported(mesh)) return;
  const list = getShapeKeysList(mesh);
  if (index < 0 || index >= list.length) return;
  _detailMesh = mesh;
  _detailIndex = index;
  syncShapeKeysUI();
}

function getWorkMode() {
  if (sculpt.active) return 'modelar';
  if (edit.active) return 'edicion';
  return 'pose';
}

function switchWorkMode(mode) {
  if (_editSession && !isModeAllowedDuringShapeEdit(mode)) {
    setStatus('Guarda o descarta la forma antes de cambiar a otro modo.', true);
    return;
  }
  if (mode === 'modelar') {
    setSculptMode(true);
  } else if (mode === 'edicion') {
    setEditMode(true);
  } else {
    if (edit.active) setEditMode(false);
    if (sculpt.active) setSculptMode(false);
    if (paint.active) history._hooks.setPaintMode?.(false);
    if (rig.active) history._hooks.setRigMode?.(false);
    _uiHooks.syncAppModeUI?.('pose');
  }
  syncShapeEditBanner();
  syncShapeKeysUI();
}

export function syncShapeEditBanner() {
  const banner = dom.shapeEditBanner;
  if (!banner) return;
  if (!_editSession) {
    _bannerConfirmOpen = false;
    banner.hidden = true;
    banner.classList.remove('is-confirming');
    if (dom.shapeBannerMain) dom.shapeBannerMain.hidden = false;
    if (dom.shapeBannerConfirm) dom.shapeBannerConfirm.hidden = true;
    return;
  }
  banner.hidden = false;
  banner.classList.toggle('is-confirming', _bannerConfirmOpen);
  if (dom.shapeBannerMain) dom.shapeBannerMain.hidden = _bannerConfirmOpen;
  if (dom.shapeBannerConfirm) dom.shapeBannerConfirm.hidden = !_bannerConfirmOpen;
  if (dom.shapeEditBannerName) {
    dom.shapeEditBannerName.textContent = _editSession.name;
  }
  const curMode = getWorkMode();
  if (dom.btnShapeBannerSculpt) {
    dom.btnShapeBannerSculpt.classList.toggle('is-active', curMode === 'modelar');
  }
  if (dom.btnShapeBannerEdit) {
    dom.btnShapeBannerEdit.classList.toggle('is-active', curMode === 'edicion');
  }
}

export function onObjectMenuOpened() {
  // Al abrir el panel Objeto mientras se edita una forma, mostrar directo la vista completa para guardar/salir
  if (_editSession && sceneStore.selected === _editSession.mesh) {
    _detailMesh = _editSession.mesh;
    _detailIndex = _editSession.index;
    syncShapeKeysUI();
  }
}

export function syncAnimatedShapeKeyValues(mesh) {
  if (!isShapeKeySupported(mesh)) return;
  const inf = Array.isArray(mesh.morphTargetInfluences) ? mesh.morphTargetInfluences : [];
  if (dom.shapesList) {
    dom.shapesList.querySelectorAll('[data-shape-idx]').forEach((row) => {
      const idx = Number(row.dataset.shapeIdx);
      const w = Number.isFinite(inf[idx]) ? inf[idx] : 0;
      const range = row.querySelector('.shape-row-range');
      const val = row.querySelector('.shape-row-val');
      if (range && document.activeElement !== range) {
        range.value = w.toFixed(2);
        syncRangeVisual(range);
      }
      if (val) val.textContent = w.toFixed(2);
    });
  }
  if (_detailMesh === mesh && _detailIndex !== null && dom.shapeKeyDetail && !dom.shapeKeyDetail.hidden) {
    const w = Number.isFinite(inf[_detailIndex]) ? inf[_detailIndex] : 0;
    if (dom.shapeDetailWeight && document.activeElement !== dom.shapeDetailWeight) {
      dom.shapeDetailWeight.value = w.toFixed(2);
      syncRangeVisual(dom.shapeDetailWeight);
    }
    if (dom.shapeDetailWeightVal) dom.shapeDetailWeightVal.textContent = w.toFixed(2);
  }
}

export function syncShapeKeysUI() {
  const sel = sceneStore.selected;

  // Si se cambió de objeto mientras se editaba una forma, restaurar la malla anterior sin perder nada
  if (_editSession && sel !== _editSession.mesh) {
    cancelShapeKeyEdit({ silent: true });
  }
  if (_detailMesh && sel !== _detailMesh) {
    _detailMesh = null;
    _detailIndex = null;
  }

  const supported = isShapeKeySupported(sel);
  if (!supported) {
    if (dom.shapeKeyDetail) dom.shapeKeyDetail.hidden = true;
    syncShapeEditBanner();
    return;
  }

  // Vista completa de detalle cubriendo todo #menu-object
  const showDetail = _detailMesh === sel && _detailIndex !== null;
  if (dom.shapeKeyDetail && dom.objectEditor) {
    const list = getShapeKeysList(sel);
    if (showDetail && _detailIndex >= 0 && _detailIndex < list.length) {
      const item = list[_detailIndex];
      const isEditingThis = Boolean(_editSession && _editSession.mesh === sel && _editSession.index === item.index);
      const curMode = getWorkMode();

      dom.objectEditor.hidden = true;
      dom.shapeKeyDetail.hidden = false;
      if (dom.shapeDetailBackIcon && !dom.shapeDetailBackIcon.innerHTML) {
        dom.shapeDetailBackIcon.innerHTML = BACK_ARROW_SVG;
      }
      if (dom.btnShapeDetailKeyframe && !dom.btnShapeDetailKeyframe.innerHTML.includes('<svg')) {
        dom.btnShapeDetailKeyframe.innerHTML = `${KEYFRAME_SVG}<span>Keyframe</span>`;
      }
      if (dom.shapeDetailName && document.activeElement !== dom.shapeDetailName) {
        dom.shapeDetailName.value = item.name;
      }
      if (dom.shapeDetailBadge) {
        dom.shapeDetailBadge.textContent = isEditingThis ? 'Editando' : item.hasDelta ? 'Guardada' : 'Vacía';
        dom.shapeDetailBadge.className = 'shape-detail-badge' + (isEditingThis ? ' is-editing' : item.hasDelta ? ' is-saved' : '');
      }
      if (dom.shapeDetailWeight && document.activeElement !== dom.shapeDetailWeight) {
        dom.shapeDetailWeight.value = item.weight.toFixed(2);
        syncRangeVisual(dom.shapeDetailWeight);
      }
      if (dom.shapeDetailWeightVal) {
        dom.shapeDetailWeightVal.textContent = item.weight.toFixed(2);
      }
      if (dom.shapeDetailWeightSection) {
        dom.shapeDetailWeightSection.classList.toggle('is-disabled', isEditingThis);
      }
      if (dom.shapeDetailWeight) {
        dom.shapeDetailWeight.disabled = isEditingThis;
      }
      if (dom.btnShapeDetailEdit) dom.btnShapeDetailEdit.hidden = isEditingThis;
      if (dom.shapeDetailSaveRow) dom.shapeDetailSaveRow.hidden = !isEditingThis;
      if (dom.shapeDetailModeHint) {
        dom.shapeDetailModeHint.textContent = isEditingThis
          ? 'Alterna entre Esculpido y Edición para moldear esta forma. Cuando termines, pulsa Guardar forma.'
          : 'Pulsa Editar forma para modificar esta expresión en Esculpido o Edición.';
      }
      if (dom.btnShapeDetailModeSculpt) dom.btnShapeDetailModeSculpt.classList.toggle('is-active', curMode === 'modelar');
      if (dom.btnShapeDetailModeEdit) dom.btnShapeDetailModeEdit.classList.toggle('is-active', curMode === 'edicion');
      syncShapeEditBanner();
      return;
    }
    dom.shapeKeyDetail.hidden = true;
    dom.objectEditor.hidden = false;
  }

  // Vista de lista en la subpestaña Formas
  if (dom.shapeCreateBox) dom.shapeCreateBox.hidden = !_createOpen;
  if (!dom.shapesList) {
    syncShapeEditBanner();
    return;
  }

  const list = getShapeKeysList(sel);
  if (dom.shapesCountBadge) {
    dom.shapesCountBadge.textContent = `${list.length}/${MAX_SHAPE_KEYS}`;
  }
  dom.shapesList.innerHTML = '';

  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'helper-text shape-empty-hint';
    empty.textContent = 'Sin formas aún. Pulsa + para crear una expresión (ej. Parpadeo, Sonrisa).';
    dom.shapesList.appendChild(empty);
    syncShapeEditBanner();
    return;
  }

  for (const item of list) {
    const isEditingThis = Boolean(_editSession && _editSession.mesh === sel && _editSession.index === item.index);
    const row = document.createElement('div');
    row.className = 'shape-row' + (isEditingThis ? ' is-editing' : '');
    row.dataset.shapeIdx = String(item.index);

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'shape-row-open';
    openBtn.title = `Abrir y editar "${item.name}"`;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'shape-row-name';
    nameSpan.textContent = item.name;

    const statusSpan = document.createElement('span');
    statusSpan.className = 'shape-row-status' + (isEditingThis ? ' is-editing' : '');
    statusSpan.textContent = isEditingThis ? 'Editando' : '›';

    openBtn.append(nameSpan, statusSpan);
    openBtn.addEventListener('click', () => openShapeKeyDetail(sel, item.index));

    const sliderRow = document.createElement('div');
    sliderRow.className = 'shape-row-slider';

    const range = document.createElement('input');
    range.type = 'range';
    range.className = 'shape-row-range';
    range.min = '0';
    range.max = '1';
    range.step = '0.01';
    range.value = item.weight.toFixed(2);
    range.disabled = isEditingThis;
    range.setAttribute('aria-label', `Peso de ${item.name}`);

    const val = document.createElement('span');
    val.className = 'shape-row-val';
    val.textContent = item.weight.toFixed(2);

    range.addEventListener('input', (e) => {
      const next = Number(e.target.value) || 0;
      setShapeKeyWeight(sel, item.index, next, { recordAnim: true });
      val.textContent = next.toFixed(2);
      syncRangeVisual(range);
    });

    sliderRow.append(range, val);
    row.append(openBtn, sliderRow);
    dom.shapesList.appendChild(row);
    syncRangeVisual(range);
  }

  syncShapeEditBanner();
}

export function bindShapeKeysUI() {
  if (dom.shapeNewName) prepareVirtualKeyboardInput(dom.shapeNewName);
  if (dom.shapeDetailName) prepareVirtualKeyboardInput(dom.shapeDetailName);

  const getMesh = () => (isShapeKeySupported(sceneStore.selected) ? sceneStore.selected : null);

  dom.btnShapeAdd?.addEventListener('click', () => {
    const mesh = getMesh();
    if (!mesh) return;
    _createOpen = true;
    syncShapeKeysUI();
    if (dom.shapeNewName) {
      dom.shapeNewName.value = `Forma ${getShapeKeysList(mesh).length + 1}`;
      dom.shapeNewName.focus();
      dom.shapeNewName.select();
    }
  });

  const confirmCreate = () => {
    const mesh = getMesh();
    if (!mesh) return;
    const raw = dom.shapeNewName?.value || '';
    const res = createShapeKey(mesh, raw);
    if (!res) return;
    if (res.error) {
      setStatus(res.error, true);
      return;
    }
    _createOpen = false;
    // Al crear una forma nueva, entrar directo en su panel completo y en modo edición de forma
    startShapeKeyEdit(mesh, res.index);
    syncShapeKeysUI();
  };

  dom.btnShapeCreateConfirm?.addEventListener('click', confirmCreate);
  dom.shapeNewName?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      confirmCreate();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      _createOpen = false;
      syncShapeKeysUI();
    }
  });
  dom.btnShapeCreateCancel?.addEventListener('click', () => {
    _createOpen = false;
    syncShapeKeysUI();
  });

  // Panel completo de detalle
  dom.btnShapeDetailBack?.addEventListener('click', () => {
    closeShapeKeyDetail();
    syncShapeKeysUI();
  });

  const commitDetailRename = () => {
    if (_detailMesh === null || _detailIndex === null) return;
    const next = dom.shapeDetailName?.value?.trim();
    if (!next) return;
    renameShapeKey(_detailMesh, _detailIndex, next);
    syncShapeKeysUI();
    syncShapeEditBanner();
  };
  dom.shapeDetailName?.addEventListener('change', commitDetailRename);
  dom.shapeDetailName?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      dom.shapeDetailName.blur();
    }
  });

  dom.shapeDetailWeight?.addEventListener('input', (e) => {
    if (!_detailMesh || _detailIndex === null) return;
    const w = Number(e.target.value) || 0;
    setShapeKeyWeight(_detailMesh, _detailIndex, w, { recordAnim: true });
    if (dom.shapeDetailWeightVal) dom.shapeDetailWeightVal.textContent = w.toFixed(2);
    syncRangeVisual(dom.shapeDetailWeight);
  });

  dom.shapeDetailWeightPresets?.querySelectorAll('[data-shape-weight]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!_detailMesh || _detailIndex === null || (_editSession && _editSession.mesh === _detailMesh && _editSession.index === _detailIndex)) return;
      const w = Number(btn.dataset.shapeWeight) || 0;
      setShapeKeyWeight(_detailMesh, _detailIndex, w, { recordAnim: true });
      syncShapeKeysUI();
    });
  });

  dom.btnShapeDetailKeyframe?.addEventListener('click', () => {
    if (!_detailMesh) return;
    insertKeyframeAt(_detailMesh, timeline.currentTime, { properties: ['morphTargetInfluences'] });
  });

  dom.btnShapeDetailModeSculpt?.addEventListener('click', () => {
    if (!_detailMesh) return;
    switchWorkMode('modelar');
  });
  dom.btnShapeDetailModeEdit?.addEventListener('click', () => {
    if (!_detailMesh) return;
    switchWorkMode('edicion');
  });

  dom.btnShapeDetailEdit?.addEventListener('click', () => {
    if (!_detailMesh || _detailIndex === null) return;
    startShapeKeyEdit(_detailMesh, _detailIndex);
    syncShapeKeysUI();
  });

  dom.btnShapeDetailSave?.addEventListener('click', () => {
    saveShapeKeyEdit();
    syncShapeKeysUI();
  });

  dom.btnShapeDetailCancel?.addEventListener('click', () => {
    cancelShapeKeyEdit();
    syncShapeKeysUI();
  });

  dom.btnShapeDetailDup?.addEventListener('click', () => {
    if (!_detailMesh || _detailIndex === null) return;
    const res = duplicateShapeKey(_detailMesh, _detailIndex);
    if (!res) return;
    if (res.error) {
      setStatus(res.error, true);
      return;
    }
    _detailIndex = res.index;
    syncShapeKeysUI();
    setStatus(`Forma duplicada como "${res.name}".`);
  });

  dom.btnShapeDetailMirror?.addEventListener('click', () => {
    if (!_detailMesh || _detailIndex === null) return;
    const res = mirrorShapeKeyX(_detailMesh, _detailIndex);
    if (res.ok) {
      syncShapeKeysUI();
      setStatus('Forma reflejada en espejo X.');
    }
  });

  dom.btnShapeDetailReset?.addEventListener('click', () => {
    if (!_detailMesh || _detailIndex === null) return;
    resetShapeKey(_detailMesh, _detailIndex);
    syncShapeKeysUI();
    setStatus('Forma restablecida a Base.');
  });

  dom.btnShapeDetailDelete?.addEventListener('click', () => {
    if (!_detailMesh || _detailIndex === null) return;
    const mesh = _detailMesh;
    const idx = _detailIndex;
    const name = getShapeKeyNamesArray(mesh)[idx] || 'forma';
    deleteShapeKey(mesh, idx);
    closeShapeKeyDetail();
    syncShapeKeysUI();
    setStatus(`Forma "${name}" eliminada.`);
  });

  // Banner flotante en visor
  dom.btnShapeBannerSculpt?.addEventListener('click', () => switchWorkMode('modelar'));
  dom.btnShapeBannerEdit?.addEventListener('click', () => switchWorkMode('edicion'));
  dom.btnShapeBannerSave?.addEventListener('click', () => {
    saveShapeKeyEdit();
    syncShapeKeysUI();
  });
  dom.btnShapeBannerCancel?.addEventListener('click', () => {
    if (!_editSession) return;
    _bannerConfirmOpen = true;
    syncShapeEditBanner();
  });
  dom.btnShapeBannerConfirmSave?.addEventListener('click', () => {
    saveShapeKeyEdit();
    syncShapeKeysUI();
  });
  dom.btnShapeBannerConfirmDiscard?.addEventListener('click', () => {
    cancelShapeKeyEdit();
    syncShapeKeysUI();
  });
  dom.btnShapeBannerConfirmKeep?.addEventListener('click', () => {
    _bannerConfirmOpen = false;
    syncShapeEditBanner();
  });

  // Mantener sincronizado el banner cuando cambia el modo desde cualquier botón del editor
  if (typeof window !== 'undefined') {
    window.addEventListener('made3d:app-mode-change', () => {
      syncShapeEditBanner();
      if (_detailMesh && _detailIndex !== null) syncShapeKeysUI();
    });
  }
}
