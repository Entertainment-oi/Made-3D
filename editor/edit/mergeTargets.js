import { MeshEditor } from '../../src/modules/modeling.js';
import { dom } from '../dom.js';
import { sceneStore, edit, isMeshVisibleInHierarchy } from '../store.js';

const mergeTargetMeshes = new Set();
let _lastMergePrimary = null;

function collectEditableMeshesFromNode(node, out, seen, { visibleOnly = true } = {}) {
  if (!node) return;
  const parts = typeof node.collectMeshes === 'function'
    ? node.collectMeshes({ includeSelf: true })
    : [node];
  for (const m of parts) {
    if (!m || seen.has(m)) continue;
    if (!MeshEditor.isEditable(m)) continue;
    if (visibleOnly && !isMeshVisibleInHierarchy(m)) continue;
    seen.add(m);
    out.push(m);
  }
}

export function getEditableTargets() {
  const seen = new Set();
  const out = [];
  if (sceneStore.selected) {
    collectEditableMeshesFromNode(sceneStore.selected, out, seen, { visibleOnly: true });
  }
  for (const root of sceneStore.userObjects) {
    collectEditableMeshesFromNode(root, out, seen, { visibleOnly: true });
  }
  return out;
}

export function getEditablePrimaryMesh() {
  if (MeshEditor.isEditable(sceneStore.selected)) return sceneStore.selected;
  if (sceneStore.selected) {
    const parts = sceneStore.selected.collectMeshes({ includeSelf: true }).filter(MeshEditor.isEditable);
    const visible = parts.find(isMeshVisibleInHierarchy);
    if (visible) return visible;
    if (parts.length) return parts[0];
  }
  const visibleTargets = getEditableTargets();
  if (visibleTargets.length) return visibleTargets[0];
  for (const root of sceneStore.userObjects) {
    const parts = root.collectMeshes({ includeSelf: true }).filter(MeshEditor.isEditable);
    if (parts.length) return parts[0];
  }
  return null;
}

function collectMergeableSceneMeshes() {
  const seen = new Set();
  const list = [];
  for (const root of sceneStore.userObjects) {
    if (!root) continue;
    const meshes = root.collectMeshes ? root.collectMeshes({ includeSelf: true }) : [root];
    for (const m of meshes) {
      if (!m || seen.has(m)) continue;
      if (m.isMesh && m.geometry && !m.isFloor && !m.isSkinnedMesh) {
        seen.add(m);
        list.push(m);
      }
    }
  }
  return list;
}

export function getSelectedMergeTargetMeshes() {
  const available = new Set(collectMergeableSceneMeshes());
  const out = [];
  for (const m of mergeTargetMeshes) {
    if (available.has(m)) out.push(m);
  }
  return out;
}

export function renderMergeTargetsList() {
  const container = dom.editMergeTargetsList;
  const available = collectMergeableSceneMeshes();
  const availSet = new Set(available);

  for (const m of [...mergeTargetMeshes]) {
    if (!availSet.has(m)) mergeTargetMeshes.delete(m);
  }

  const activePrimary = edit.active && edit.editor.mesh ? edit.editor.mesh : getEditablePrimaryMesh();
  if (activePrimary && availSet.has(activePrimary) && activePrimary !== _lastMergePrimary) {
    mergeTargetMeshes.add(activePrimary);
    _lastMergePrimary = activePrimary;
  }
  for (const sel of sceneStore.selectedList) {
    if (sel && availSet.has(sel) && sceneStore.selectedList.length > 1) {
      mergeTargetMeshes.add(sel);
    }
  }
  if (!mergeTargetMeshes.size && activePrimary && availSet.has(activePrimary)) {
    mergeTargetMeshes.add(activePrimary);
  }

  if (dom.btnEditMergeMeshes) {
    const checkedCount = getSelectedMergeTargetMeshes().length;
    dom.btnEditMergeMeshes.disabled = !edit.active || available.length < 2;
    dom.btnEditMergeMeshes.textContent = checkedCount >= 2 ? `Mallas (${checkedCount})` : 'Mallas';
  }

  if (!container) return;
  container.innerHTML = '';

  if (available.length < 2) {
    const note = document.createElement('div');
    note.className = 'meta-text';
    note.textContent = 'Agrega al menos 2 mallas en la escena para fusionarlas.';
    container.appendChild(note);
    return;
  }

  for (const mesh of available) {
    const checked = mergeTargetMeshes.has(mesh);
    const label = document.createElement('label');
    label.className = 'merge-target-item' + (checked ? ' is-checked' : '');

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = checked;
    cb.addEventListener('change', () => {
      if (cb.checked) mergeTargetMeshes.add(mesh);
      else mergeTargetMeshes.delete(mesh);
      label.classList.toggle('is-checked', cb.checked);
      if (dom.btnEditMergeMeshes) {
        const count = getSelectedMergeTargetMeshes().length;
        dom.btnEditMergeMeshes.textContent = count >= 2 ? `Mallas (${count})` : 'Mallas';
      }
    });

    const nameSpan = document.createElement('span');
    nameSpan.className = 'merge-target-name';
    nameSpan.textContent = mesh === activePrimary
      ? `${mesh.name || `Malla #${mesh.id}`} (activa)`
      : (mesh.name || `Malla #${mesh.id}`);

    const faceCount = mesh._subsurf?.baseMesh
      ? mesh._subsurf.baseMesh.faces.length
      : Math.floor((mesh.geometry?.getStats?.().triangles) || 0);
    const countSpan = document.createElement('span');
    countSpan.className = 'merge-target-count';
    countSpan.textContent = `${faceCount}c`;

    label.append(cb, nameSpan, countSpan);
    container.appendChild(label);
  }
}
