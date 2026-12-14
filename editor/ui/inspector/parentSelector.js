import { HistoryManager } from '../../../made3d.module.js';
import { SkeletonHelper } from '../../../src/objects/SkeletonHelper.js';
import { dom, setStatus } from '../../dom.js';
import {
  viewport,
  sceneStore,
  lighting,
  userNodeSet,
  isDescendantOrSelf,
  snapshotLocal,
} from '../../store.js';
import { history } from '../../history.js';
import { focusOnObject, syncShadowResolutionUI } from '../../viewport.js';
import {
  duplicateSelected,
  deleteSelected,
  reparentObject,
  ungroupFolder,
  isLightEnabled,
  setLightVisibility,
  isStageSunActive,
  hasAnyActiveShadowCaster,
  assignExclusiveShadowCaster,
} from '../../sceneActions.js';
import { recordAutoKeyframeIfNeeded } from '../../animationController.js';
import { closeAllPopovers } from '../popovers.js';
import { renderObjectList } from '../outliner.js';
import { syncGizmoXyzPanel } from '../gizmoPanel.js';
import { syncViewportContextMenu } from '../viewportMenu.js';

const _parentCandidateById = new Map();

function isValidParentCandidate(node) {
  if (!node) return false;
  if (typeof node.isHelper === 'function' && node.isHelper()) return false;
  if (
    node.isGizmo ||
    node.isSelectionOutline ||
    node.isSkeletonHelper ||
    node.isCameraHelper ||
    node.isLightOverlay ||
    node.isCameraOverlay ||
    node.isParticleMesh
  ) {
    return false;
  }
  if (node === sceneStore.grid || node === sceneStore.floor) return false;
  return true;
}

export function syncParentSelectorUI(o) {
  if (!dom.objParentRow || !dom.objParentSelect) return;
  if (!o || !viewport.scene) {
    dom.objParentRow.hidden = true;
    return;
  }
  dom.objParentRow.hidden = false;
  _parentCandidateById.clear();
  dom.objParentSelect.innerHTML = '';

  const rootOpt = document.createElement('option');
  rootOpt.value = '';
  rootOpt.textContent = 'Escena (Raíz)';
  dom.objParentSelect.appendChild(rootOpt);

  const appendCandidates = (node, depth) => {
    if (!isValidParentCandidate(node)) return;
    if (node === o || isDescendantOrSelf(node, o)) return;
    const idStr = String(node.id);
    _parentCandidateById.set(idStr, node);

    const opt = document.createElement('option');
    opt.value = idStr;
    const indent = depth > 0 ? `${'  '.repeat(depth)}↳ ` : '';
    const tag = node.isFolder ? '[Carpeta] ' : node.isBone ? '[Hueso] ' : node.isParticleEmitter ? '[Partículas] ' : '';
    opt.textContent = `${indent}${tag}${node.name || `Objeto #${node.id}`}`;
    dom.objParentSelect.appendChild(opt);

    if (Array.isArray(node.children)) {
      for (const ch of node.children) {
        appendCandidates(ch, depth + 1);
      }
    }
  };

  for (const ch of viewport.scene.children) {
    if (!isValidParentCandidate(ch)) continue;
    if (sceneStore.userObjects.includes(ch) || userNodeSet.has(ch)) {
      appendCandidates(ch, 0);
    }
  }

  const curParentId = o.parent && o.parent !== viewport.scene ? String(o.parent.id) : '';
  if (document.activeElement !== dom.objParentSelect) {
    dom.objParentSelect.value = _parentCandidateById.has(curParentId) ? curParentId : '';
  }
  if (dom.btnObjUnparent) {
    dom.btnObjUnparent.disabled = !o.parent || o.parent === viewport.scene;
  }
}

export function bindParentAndCommonControls() {
  dom.btnFocusObj?.addEventListener('click', () => {
    focusOnObject(sceneStore.selected);
    closeAllPopovers();
  });
  dom.btnDuplicateObj?.addEventListener('click', duplicateSelected);
  dom.btnDeleteObj?.addEventListener('click', () => deleteSelected());

  const applyPivotPreset = (action, label) => {
    const o = sceneStore.selected;
    if (!o || !o.pivot) return;
    const before = snapshotLocal(o);
    action(o);
    const after = snapshotLocal(o);
    if (HistoryManager.hasTransformChanged(before, after, { includePivot: true })) {
      history.push({ type: 'transform', os: [o], before: [before], after: [after] });
    }
    syncGizmoXyzPanel();
    setStatus(label);
  };
  dom.btnPivotCenter?.addEventListener('click', () =>
    applyPivotPreset((o) => o.centerPivot({ yAlign: 'center', keepWorld: true }), 'Pivote centrado.')
  );
  dom.btnPivotBase?.addEventListener('click', () =>
    applyPivotPreset((o) => o.centerPivot({ yAlign: 'bottom', keepWorld: true }), 'Pivote en la base.')
  );
  dom.btnPivotReset?.addEventListener('click', () =>
    applyPivotPreset((o) => o.resetPivot(true), 'Pivote restablecido.')
  );

  dom.objVisible?.addEventListener('change', (e) => {
    const o = sceneStore.selected;
    if (!o) return;
    if (o.isLight) {
      const wasEnabled = isLightEnabled(o);
      const next = Boolean(e.target.checked);
      setLightVisibility(o, next);
      if (next && !wasEnabled && lighting.shadowsEnabled && !hasAnyActiveShadowCaster()) {
        assignExclusiveShadowCaster(o);
      }
      const casts = Boolean(lighting.shadowsEnabled && o.castShadow);
      if (dom.selLightEnabled) dom.selLightEnabled.checked = isLightEnabled(o);
      if (dom.dirEnabled) dom.dirEnabled.checked = !lighting.neutralMode && isStageSunActive();
      if (dom.selLightShadows) dom.selLightShadows.checked = casts;
      if (dom.selLightShadowSoft) dom.selLightShadowSoft.disabled = !casts;
      if (dom.dirShadows) dom.dirShadows.checked = Boolean(lighting.shadowsEnabled && lighting.dirLight?.castShadow);
      if (dom.pointShadows) dom.pointShadows.checked = Boolean(lighting.shadowsEnabled && lighting.pointLight?.castShadow);
      syncShadowResolutionUI();
      syncViewportContextMenu();
    } else {
      o.visible = e.target.checked;
    }
    if (viewport.scene) {
      SkeletonHelper.invalidateScene(viewport.scene, {
        gizmo: viewport.gizmo,
        picker: viewport.picker,
      });
    }
    renderObjectList();
    recordAutoKeyframeIfNeeded([o], { properties: ['visible'] });
  });

  dom.objParentSelect?.addEventListener('change', (e) => {
    const o = sceneStore.selected;
    if (!o) return;
    const val = e.target.value;
    const nextParent = val ? (_parentCandidateById.get(val) || null) : viewport.scene;
    if (val && !nextParent) return;
    reparentObject(o, nextParent, { keepWorld: true });
  });

  dom.btnObjUnparent?.addEventListener('click', () => {
    const o = sceneStore.selected;
    if (!o || !viewport.scene) return;
    reparentObject(o, viewport.scene, { keepWorld: true });
  });

  dom.folderSelectGroup?.addEventListener('change', (e) => {
    const o = sceneStore.selected;
    if (!o || !o.isFolder) return;
    o.selectChildrenAsGroup = Boolean(e.target.checked);
    setStatus(
      o.selectChildrenAsGroup
        ? 'Al tocar cualquier hijo en el visor se seleccionará toda la carpeta.'
        : 'Ahora puedes tocar hijos individuales de esta carpeta en el visor.'
    );
  });

  dom.btnFolderUngroup?.addEventListener('click', () => {
    const o = sceneStore.selected;
    if (o && o.isFolder) ungroupFolder(o);
  });
}
