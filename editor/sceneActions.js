import {
  BoxGeometry,
  SphereGeometry,
  PlaneGeometry,
  CylinderGeometry,
  ConeGeometry,
  CapsuleGeometry,
  TorusGeometry,
  TorusKnotGeometry,
  CircleGeometry,
  RingGeometry,
  PyramidGeometry,
  TetrahedronGeometry,
  OctahedronGeometry,
  DodecahedronGeometry,
  IcosahedronGeometry,
  StandardMaterial,
  Texture,
  Mesh,
  Object3D,
  DirectionalLight,
  PointLight,
  SpotLight,
  Fog,
  Color,
  autoScaleObject,
  loadTextGeometry,
} from '../made3d.module.js';
import {
  Rigger,
  Skeleton,
  SkeletonHelper,
  cloneObject,
} from '../src/modules/rigging.js';
import {
  createProceduralEnvironment,
  loadEnvironmentFromFile,
} from '../src/modules/environment.js';
import { dom, setStatus } from './dom.js';
import {
  viewport,
  sceneStore,
  lighting,
  sculpt,
  edit,
  rig,
  timeline,
  getCameraMeta,
  setCameraMeta,
  isInScene,
  isDescendantOrSelf,
  snapshotLocal,
  restoreLocal,
  markUserNode,
  findOwningUserRoot,
} from './store.js';
import { history } from './history.js';
import {
  syncCameraHelperSelection,
  selectObject,
  resetCamera,
  setGizmoMode,
  syncShadowResolutionUI,
} from './viewport.js';
import { syncRangeVisual, syncAllRanges } from './ui/rangeControls.js';
import {
  exitCameraView,
  stopCameraVideo,
} from './cameraView.js';
import {
  setSculptMode,
  syncSculptUI,
} from './sculptController.js';
import {
  setEditMode,
  syncEditUI,
} from './editController.js';
import {
  syncSelectedUI,
  syncAppModeUI,
  syncGizmoXyzPanel,
  renderObjectList,
} from './inspectorUI.js';
import {
  cleanupClipsForObject,
  clearAllCustomClips,
  syncAnimationUI,
} from './animationController.js';

export { mergeSelectedObjects } from './meshMerge.js';
export { buildExportTarget, handleModelFiles, exportSceneFormat } from './ioActions.js';

const _texturePresetCache = new Map();

export const TEXTURE_PRESET_IDS = ['checker', 'grid', 'stripes', 'brick', 'wood', 'noise', 'uv'];

export function getTexturePreset(presetId = 'checker') {
  const id = TEXTURE_PRESET_IDS.includes(presetId) ? presetId : 'checker';
  let tex = _texturePresetCache.get(id);
  if (!tex) {
    tex = Texture.createPreset(id);
    _texturePresetCache.set(id, tex);
  }
  return tex;
}

export const proceduralTexture = getTexturePreset('checker');

const _savedLightVisibility = new WeakMap();

export function isLightEnabled(light) {
  if (!light) return false;
  if (lighting.neutralMode) {
    if (_savedLightVisibility.has(light)) return Boolean(_savedLightVisibility.get(light));
    if (light.userData?.enabled !== undefined) return Boolean(light.userData.enabled);
    return light.visible !== false;
  }
  if (light.userData?.enabled === false) return false;
  return light.visible !== false;
}

export function setLightVisibility(light, visible) {
  if (!light) return;
  const next = Boolean(visible);
  if (!light.userData) light.userData = {};
  light.userData.enabled = next;
  if (lighting.neutralMode) {
    _savedLightVisibility.set(light, next);
    light.visible = false;
  } else {
    _savedLightVisibility.delete(light);
    light.visible = next;
  }
}

export function captureSceneLightingOverrides() {
  if (!viewport.scene) return null;
  const prevVis = [];
  viewport.scene.traverse((node) => {
    if (!node || !node.isLight) return;
    prevVis.push([node, node.visible]);
    node.visible = isLightEnabled(node);
  });
  return () => {
    for (let i = 0; i < prevVis.length; i++) {
      prevVis[i][0].visible = prevVis[i][1];
    }
  };
}

export function isStageSunActive() {
  const dir = lighting.dirLight;
  return Boolean(dir && isLightEnabled(dir) && Number(dir.intensity || 0) > 0);
}

export function setStageSunEnabled(enabled, { defaultIntensity = 1.2 } = {}) {
  const dir = lighting.dirLight;
  if (!dir) return false;
  const next = Boolean(enabled);
  const wasActive = !lighting.neutralMode && isStageSunActive();
  if (next) {
    if (lighting.neutralMode) {
      setNeutralLightingMode(false, { silent: true });
    }
    setLightVisibility(dir, true);
    if (!(dir.intensity > 0)) {
      dir.intensity = defaultIntensity;
      if (dom.dirIntensity) {
        dom.dirIntensity.value = String(defaultIntensity);
        syncRangeVisual(dom.dirIntensity);
      }
      if (dom.dirIntensityVal) dom.dirIntensityVal.textContent = defaultIntensity.toFixed(1);
    }
    if (!wasActive) {
      if (lighting.shadowsEnabled && !hasAnyActiveShadowCaster()) {
        assignExclusiveShadowCaster(dir);
      } else if (!lighting.shadowsEnabled) {
        dir.castShadow = false;
      }
    }
  } else {
    setLightVisibility(dir, false);
  }
  if (dom.dirEnabled) dom.dirEnabled.checked = !lighting.neutralMode && isStageSunActive();
  if (dom.dirShadows) dom.dirShadows.checked = Boolean(lighting.shadowsEnabled && dir.castShadow);
  syncShadowResolutionUI();
  if (sceneStore.selected === dir) syncSelectedUI();
  return isStageSunActive();
}

export function setGlobalShadowsEnabled(enabled) {
  const next = Boolean(enabled);
  lighting.shadowsEnabled = next;
  if (viewport.renderer) {
    viewport.renderer.shadowsEnabled = next;
  }
  if (next && !hasAnyActiveShadowCaster()) {
    const target = pickShadowFallbackLight();
    if (target) {
      assignExclusiveShadowCaster(target);
    }
  }
  return Boolean(lighting.shadowsEnabled);
}

export function hasAnyActiveShadowCaster() {
  if (!viewport.scene || lighting.neutralMode || !lighting.shadowsEnabled) return false;
  let found = false;
  viewport.scene.traverse((node) => {
    if (found || !node || !node.isLight || node.isAmbientLight) return;
    if (isLightEnabled(node) && Number(node.intensity || 0) > 0 && node.castShadow) {
      found = true;
    }
  });
  return found;
}

export function clearAllSceneShadows() {
  if (!viewport.scene) return;
  viewport.scene.traverse((node) => {
    if (node && node.isLight && !node.isAmbientLight) {
      node.castShadow = false;
    }
  });
}

export function assignExclusiveShadowCaster(targetLight) {
  if (!targetLight || !targetLight.isLight || targetLight.isAmbientLight) return false;
  clearAllSceneShadows();
  targetLight.castShadow = true;
  return true;
}

export function pickShadowFallbackLight() {
  if (!viewport.scene || lighting.neutralMode) return null;
  const sel = sceneStore.selected;
  if (
    sel &&
    sel.isLight &&
    !sel.isAmbientLight &&
    isLightEnabled(sel) &&
    Number(sel.intensity || 0) > 0
  ) {
    return sel;
  }
  const activeUserLights = [];
  viewport.scene.traverse((node) => {
    if (!node || !node.isLight || node.isAmbientLight) return;
    if (!isLightEnabled(node) || !(Number(node.intensity || 0) > 0)) return;
    if (node !== lighting.dirLight && node !== lighting.pointLight) {
      activeUserLights.push(node);
    }
  });
  if (activeUserLights.length) {
    return (
      activeUserLights.find((l) => l.isSpotLight || l.isPointLight) ||
      activeUserLights[0]
    );
  }
  if (lighting.pointLight && isLightEnabled(lighting.pointLight) && Number(lighting.pointLight.intensity || 0) > 0) {
    return lighting.pointLight;
  }
  if (lighting.dirLight && isLightEnabled(lighting.dirLight) && Number(lighting.dirLight.intensity || 0) > 0) {
    return lighting.dirLight;
  }
  return null;
}

export function hasAnyActiveSceneLight() {
  if (!viewport.scene) return false;
  let found = false;
  viewport.scene.traverse((node) => {
    if (found || !node || !node.isLight) return;
    if (isLightEnabled(node) && Number(node.intensity || 0) > 0) {
      found = true;
    }
  });
  return found;
}

export function setNeutralLightingMode(enabled, { silent = false } = {}) {
  const next = Boolean(enabled);
  lighting.neutralMode = next;
  if (viewport.renderer) {
    viewport.renderer.neutralLighting = next;
  }

  if (viewport.scene) {
    viewport.scene.traverse((node) => {
      if (!node || !node.isLight) return;
      if (next) {
        if (!_savedLightVisibility.has(node)) {
          const prev = node.userData?.enabled !== undefined
            ? Boolean(node.userData.enabled)
            : node.visible !== false;
          _savedLightVisibility.set(node, prev);
        }
        node.visible = false;
      } else {
        const prevVis = _savedLightVisibility.has(node)
          ? _savedLightVisibility.get(node)
          : (node.userData?.enabled !== undefined ? Boolean(node.userData.enabled) : node.visible !== false);
        _savedLightVisibility.delete(node);
        node.visible = Boolean(prevVis);
        if (!node.userData) node.userData = {};
        node.userData.enabled = node.visible;
      }
    });
  }

  if (dom.neutralLighting) {
    dom.neutralLighting.checked = next;
  }
  if (!silent) {
    if (next) {
      setStatus('Luces desactivadas: vista neutra sin reflejos ni sombras.');
    } else if (!hasAnyActiveSceneLight() && !viewport.scene?.environment) {
      setStatus('Modo neutro desactivado. Sube una luz o elige un HDRI para iluminar la escena.');
    } else {
      setStatus('Luces de la escena activadas.');
    }
  }
  return next;
}

export function clearUserObjects({ dispose = false, keepSceneLights = false } = {}) {
  if (viewport.gizmo?.drag) viewport.gizmo.cancel();
  if (stopCameraVideo) stopCameraVideo({ cancel: true });
  exitCameraView({ restoreSnapshot: false });
  if (dom.gizmoReadout) dom.gizmoReadout.hidden = true;
  if (viewport.gizmo) {
    viewport.gizmo.setMultiSelectMode?.(false);
    viewport.gizmo.detach();
  }
  if (!keepSceneLights) {
    if (lighting.dirLight) _savedLightVisibility.delete(lighting.dirLight);
    if (lighting.pointLight) _savedLightVisibility.delete(lighting.pointLight);
    if (lighting.ambientLight) _savedLightVisibility.delete(lighting.ambientLight);
  }
  const kept = [];
  for (const obj of sceneStore.userObjects) {
    if (keepSceneLights && obj.isLight) {
      kept.push(obj);
      continue;
    }
    obj.traverse?.((n) => {
      if (n?.isLight) _savedLightVisibility.delete(n);
    });
    obj.removeFromParent();
    if (dispose && !obj.isLight) viewport.renderer?.disposeObject(obj);
  }
  sceneStore.userObjects = kept;
  sceneStore.spinObjects.clear();
  sceneStore.selected = null;
  sceneStore.selectedList = [];
  sceneStore.folderCounter = 0;
  sceneStore.cameraCounter = 0;
  sceneStore.mixer = null;
  sceneStore.animations = [];
  sceneStore.activeAction = null;
  sceneStore.activeClipIndex = 0;
  clearAllCustomClips();
  if (dom.animGroup) dom.animGroup.hidden = true;
  if (dom.animSelect) dom.animSelect.innerHTML = '';
  if (viewport.picker) viewport.picker.setMixer(null);
  if (edit.active) setEditMode(false);
  if (sculpt.active) setSculptMode(false);
  if (rig.active) history._hooks.setRigMode?.(false);
  rig.rigger.activeTipBone = null;
  rig.rigger.selectedBone = null;
  rig.rigger.hover = null;
  syncAppModeUI('pose');
  syncCameraHelperSelection();
  syncSelectedUI();
  syncSculptUI();
  syncEditUI();
  history._hooks.syncRigUI?.();
  syncAnimationUI();
  renderObjectList();
}

export function registerUserObject(obj, name, recordHistory = false) {
  const prevSelected = sceneStore.selected;
  sceneStore.objectCounter++;
  obj.name = name || obj.name || `Objeto ${sceneStore.objectCounter}`;
  markUserNode(obj);
  if (obj.parent !== viewport.scene) {
    viewport.scene.add(obj);
  }
  if (!sceneStore.userObjects.includes(obj)) {
    sceneStore.userObjects.push(obj);
  }
  let cmd = null;
  if (recordHistory) {
    cmd = {
      type: 'add',
      obj,
      parent: viewport.scene,
      index: viewport.scene.children.indexOf(obj),
      wasUserObject: true,
      userIndex: sceneStore.userObjects.length - 1,
      prevSelected,
    };
    history.push(cmd);
  }
  renderObjectList();
  return cmd ? { obj, cmd } : obj;
}

export function addSceneLight(kind = 'point', opts = {}) {
  sceneStore.lightCounter++;
  const n = sceneStore.lightCounter;
  let light;
  if (kind === 'directional') {
    let dirCount = 0;
    viewport.scene?.traverse((node) => { if (node.isDirectionalLight) dirCount++; });
    if (dirCount >= 4) {
      setStatus('Aviso: el motor renderiza hasta 4 soles activos simultáneamente.');
    }
    light = new DirectionalLight(opts.color ?? 0xfff5e4, opts.intensity ?? 1.1);
    light.position.set(opts.x ?? 0, opts.y ?? 0, opts.z ?? 0);
    light.target.set(0, -1, 0);
    light.castShadow = false;
    light.name = opts.name || `Sol ${n + 1}`;
    if (!lighting.dirLight) lighting.dirLight = light;
  } else if (kind === 'spot') {
    let spotCount = 0;
    viewport.scene?.traverse((node) => { if (node.isSpotLight) spotCount++; });
    if (spotCount >= 4) {
      setStatus('Aviso: el motor renderiza hasta 4 luces direccionales activas simultáneamente.');
    }
    light = new SpotLight(
      opts.color ?? 0xfff1d6,
      opts.intensity ?? 14,
      opts.distance ?? 18,
      opts.angle ?? Math.PI / 6,
      opts.penumbra ?? 0.3,
      opts.decay ?? 2
    );
    light.position.set(opts.x ?? 0, opts.y ?? 0, opts.z ?? 0);
    if (opts.rotation) {
      light.rotation.set(opts.rotation[0], opts.rotation[1], opts.rotation[2]);
    }
    light.name = opts.name || `Luz direccional ${n + 1}`;
  } else {
    let ptCount = 0;
    viewport.scene?.traverse((node) => { if (node.isPointLight) ptCount++; });
    if (ptCount >= 4) {
      setStatus('Aviso: el motor renderiza hasta 4 luces puntuales activas simultáneamente.');
    }
    light = new PointLight(opts.color ?? 0xffe4b5, opts.intensity ?? 8, opts.distance ?? 10, opts.decay ?? 2);
    light.position.set(opts.x ?? 0, opts.y ?? 0, opts.z ?? 0);
    light.name = opts.name || `Luz puntual ${n + 1}`;
    if (!lighting.pointLight) lighting.pointLight = light;
  }

  if (lighting.neutralMode) {
    setNeutralLightingMode(false, { silent: true });
  }
  if (lighting.shadowsEnabled && !hasAnyActiveShadowCaster()) {
    assignExclusiveShadowCaster(light);
  }
  registerUserObject(light, light.name, opts.recordHistory !== false);
  if (opts.select !== false) selectObject(light);
  setStatus(`${light.name} añadida. Toca "Objeto → Luz" para editar color, alcance e intensidad.`);
  return light;
}

export function duplicateSelected() {
  const o = sceneStore.selected;
  if (!o || o.isBone || o.isInstancedMesh) return;
  const prevSelected = o;
  const copy = cloneObject(o, { cloneMaterial: true, scene: viewport.scene });

  if (!copy) return;

  if (o.isCamera) {
    const meta = getCameraMeta(o);
    const helper = copy.children.find((c) => c.isCameraHelper) || null;
    setCameraMeta(copy, { showThirds: meta.showThirds, includeGrid: meta.includeGrid, helper });
    sceneStore.cameraCounter++;
  }

  const isTopLevel = !o.parent || o.parent === viewport.scene;
  copy.name = `${o.name || 'Objeto'} copia`;
  copy.position.copy(o.position);

  if (isTopLevel) {
    const reg = registerUserObject(copy, copy.name, true);
    if (reg?.cmd) reg.cmd.prevSelected = prevSelected;
  } else {
    markUserNode(copy);
    o.parent.add(copy);
    copy.updateMatrixWorld();
    history.push({
      type: 'add',
      obj: copy,
      parent: o.parent,
      index: o.parent.children.indexOf(copy),
      wasUserObject: false,
      userIndex: -1,
      prevSelected,
    });
    renderObjectList();
  }
  selectObject(copy);
  setStatus(`Duplicado: ${copy.name}`);
}

export function deleteSelected(explicitTarget = null) {
  if (viewport.gizmo?.drag) viewport.gizmo.cancel();

  const targets = explicitTarget
    ? [explicitTarget]
    : viewport.gizmo && viewport.gizmo.objects.length > 1
    ? viewport.gizmo.objects.slice()
    : sceneStore.selected
    ? [sceneStore.selected]
    : [];

  if (!targets.length) return;

  history._hooks.ensureRigWeightPaintRestored?.();
  const sceneMeta = history.captureSceneMeta();
  const skeletonPatches = [];
  const removals = [];
  let nextOwner = null;

  for (const o of targets) {
    if (!isInScene(o)) continue;
    const isBone = Boolean(o.isBone);
    if (isBone && !nextOwner) {
      nextOwner = findOwningUserRoot(o.parent) || (o.parent && o.parent !== viewport.scene ? o.parent : null);
    }
    skeletonPatches.push(...Skeleton.collectRemovalPatches(viewport.scene, o));
    const mainRec = history.buildRemovalRecord(o);
    history.applyRemoval(mainRec);
    removals.push(mainRec);
    cleanupClipsForObject(o);

    if (!isBone && !mainRec.wasUserObject && mainRec.parent) {
      const owner = findOwningUserRoot(mainRec.parent);
      if (
        owner &&
        !owner.isFolder &&
        !owner.isMesh &&
        !owner.isLight &&
        !owner.isCamera &&
        !owner.hasMeshDescendant()
      ) {
        const ownerRec = history.buildRemovalRecord(owner);
        history.applyRemoval(ownerRec);
        removals.push(ownerRec);
        cleanupClipsForObject(owner);
      }
    }
    if (o === lighting.dirLight) lighting.dirLight = null;
    if (o === lighting.pointLight) lighting.pointLight = null;
  }

  if (!removals.length) return;

  history.applySkeletonPatches(skeletonPatches, true);
  SkeletonHelper.invalidateScene(viewport.scene, {
    gizmo: viewport.gizmo,
    picker: viewport.picker,
    mixer: sceneStore.mixer,
  });

  if (sceneStore.mixer && sceneStore.mixer.root && !isInScene(sceneStore.mixer.root)) {
    sceneStore.mixer = null;
    sceneStore.animations = [];
    sceneStore.activeAction = null;
    sceneStore.activeClipIndex = 0;
    if (viewport.picker) viewport.picker.setMixer(null);
    if (dom.animSelect) dom.animSelect.innerHTML = '';
    if (dom.animGroup) dom.animGroup.hidden = true;
  }

  const afterSelected = nextOwner && isInScene(nextOwner) ? nextOwner : null;
  if (afterSelected) {
    selectObject(afterSelected);
  } else {
    syncSelectedUI();
    syncSculptUI();
    syncEditUI();
    history._hooks.syncRigUI?.();
    syncAnimationUI();
    renderObjectList();
  }

  const afterSceneMeta = history.captureSceneMeta();
  history.push({
    type: 'delete',
    removals,
    skeletonPatches,
    prevSelected: targets[targets.length - 1],
    afterSelected,
    sceneMeta,
    afterSceneMeta,
  });
  const label =
    targets.length > 1
      ? `${targets.length} objetos`
      : targets[0].name || (targets[0].isBone ? 'Hueso' : 'Objeto');
  setStatus(`Eliminado: ${label} (Ctrl+Z para deshacer)`);
}

function syncUserRootMembership(node, parentNode, preferredIndex = -1) {
  if (!node || !viewport.scene) return;
  markUserNode(node);
  if (parentNode === viewport.scene) {
    if (!sceneStore.userObjects.includes(node)) {
      const idx =
        preferredIndex >= 0
          ? Math.min(preferredIndex, sceneStore.userObjects.length)
          : sceneStore.userObjects.length;
      sceneStore.userObjects.splice(idx, 0, node);
    }
  } else {
    sceneStore.userObjects = sceneStore.userObjects.filter((u) => u !== node);
  }
}

export function reparentObject(
  child,
  newParent = null,
  { keepWorld = true, index = -1, recordHistory = true } = {}
) {
  if (!child || !viewport.scene || child === viewport.scene) return false;
  const targetParent = newParent || viewport.scene;

  if (targetParent === child || isDescendantOrSelf(targetParent, child)) {
    setStatus('No puedes meter un objeto dentro de sí mismo ni de uno de sus hijos.', true);
    return false;
  }
  if (child.isBone && !targetParent.isBone && !targetParent.isSkinnedMesh) {
    setStatus('Un hueso solo puede moverse dentro de su mismo esqueleto.', true);
    return false;
  }

  const oldParent = child.parent || viewport.scene;
  const oldChildIndex = Array.isArray(oldParent?.children) ? oldParent.children.indexOf(child) : -1;
  if (oldParent === targetParent && (index < 0 || index === oldChildIndex)) {
    return false;
  }

  const wasUserObject = sceneStore.userObjects.includes(child);
  const oldUserIndex = sceneStore.userObjects.indexOf(child);
  const beforeLocal = snapshotLocal(child);

  const shouldAnimKey =
    viewport.appMode === 'animacion' &&
    timeline.autoKeyframe &&
    !timeline.playing &&
    oldParent !== targetParent;

  let t = 0;
  let clip = null;
  let createdNewClip = false;
  let beforeState = null;
  let afterState = null;
  let beforeClipSnap = null;
  let afterClipSnap = null;

  if (shouldAnimKey) {
    t = timeline.snapTime(timeline.currentTime);
    const ctx = timeline.resolveClipContext(child);
    clip = ctx.clip;
    createdNewClip = !clip;
    if (createdNewClip) {
      beforeState = timeline.captureStateSnapshot();
      clip = timeline.createClip(timeline.resolveClipOwner(child), '', {
        duration: Math.max(timeline.defaultDuration || 3.0, Math.ceil(t + 0.5)),
        select: true,
      });
      afterState = timeline.captureStateSnapshot();
    } else {
      timeline.currentClip = clip;
    }
    beforeClipSnap = clip.captureSnapshot();

    const parentTrack = clip.getTrackByTarget(child, 'parent');
    const hasPriorParentKey = Boolean(
      parentTrack && parentTrack.times?.length && parentTrack.times[0] <= t + 1e-4
    );
    if (t > 0.001 && !hasPriorParentKey) {
      const clipOwner = timeline.getClipOwner(clip) || child;
      const seedProps = ['parent'];
      for (const tp of ['position', 'quaternion', 'scale']) {
        if (!clip.hasKeyframeAt(0, { properties: [tp], target: child, owner: clipOwner, eps: 0.035 })) {
          seedProps.push(tp);
        }
      }
      clip.setObjectKeyframe(child, 0, seedProps, {
        mergeEps: timeline.keyframeHitEps,
        autoExpand: true,
      });
    }
  }

  const applyHierarchyState = (parentNode, childIdx, localTransform, userIdx = -1) => {
    if (typeof child.reparent === 'function') {
      child.reparent(parentNode, { keepWorld: false, index: childIdx });
    } else {
      child.removeFromParent();
      if (parentNode) parentNode.add(child);
    }
    if (localTransform) restoreLocal(child, localTransform);
    child.updateWorldMatrix(true, true);
    syncUserRootMembership(child, parentNode, userIdx);
    SkeletonHelper.invalidateScene(viewport.scene, {
      gizmo: viewport.gizmo,
      picker: viewport.picker,
      mixer: sceneStore.mixer,
    });
    sceneStore.mixer?.invalidateCache?.();
  };

  if (typeof child.reparent === 'function') {
    child.reparent(targetParent, { keepWorld, index });
  } else {
    child.removeFromParent();
    targetParent.add(child);
    child.updateWorldMatrix(true, true);
  }
  syncUserRootMembership(child, targetParent);
  SkeletonHelper.invalidateScene(viewport.scene, {
    gizmo: viewport.gizmo,
    picker: viewport.picker,
    mixer: sceneStore.mixer,
  });
  sceneStore.mixer?.invalidateCache?.();

  const afterLocal = snapshotLocal(child);
  const afterChildIndex = targetParent.children.indexOf(child);

  if (shouldAnimKey && clip) {
    clip.setObjectKeyframe(child, t, ['parent', 'position', 'quaternion', 'scale'], {
      mergeEps: timeline.keyframeHitEps,
      autoExpand: true,
    });
    afterClipSnap = clip.captureSnapshot();
  }

  if (recordHistory) {
    const pushAll = () => {
      history.push({
        type: 'reparent',
        label: `Emparentar "${child.name || 'objeto'}"`,
        undo() {
          applyHierarchyState(oldParent, oldChildIndex, beforeLocal, wasUserObject ? oldUserIndex : -1);
        },
        redo() {
          applyHierarchyState(targetParent, afterChildIndex, afterLocal);
        },
      });
      if (shouldAnimKey && clip) {
        if (createdNewClip && beforeState && afterState) {
          history.push({
            type: 'animState',
            before: beforeState,
            after: afterState,
            label: 'Crear clip',
          });
        }
        history.push({
          type: 'animClip',
          clip,
          owner: timeline.getClipOwner(clip) || child,
          before: beforeClipSnap,
          after: afterClipSnap,
          label: `Keyframe Padre en ${t.toFixed(2)}s`,
        });
      }
    };
    if (shouldAnimKey) {
      history.runGrouped(`Emparentar y keyframe en ${t.toFixed(2)}s`, pushAll);
    } else {
      pushAll();
    }
  }

  syncCameraHelperSelection();
  syncSelectedUI();
  syncGizmoXyzPanel();
  syncAnimationUI();
  renderObjectList();

  const destName = targetParent === viewport.scene ? 'Raíz de la escena' : (targetParent.name || 'objeto');
  if (shouldAnimKey) {
    setStatus(`"${child.name || 'Objeto'}" emparentado a "${destName}" + keyframe en ${t.toFixed(2)}s.`);
  } else {
    setStatus(`"${child.name || 'Objeto'}" movido dentro de "${destName}".`);
  }
  return true;
}

export function createFolder(opts = {}) {
  if (!viewport.scene) return null;
  const n = ++sceneStore.folderCounter;
  const folder = new Object3D();
  folder.isFolder = true;
  folder.isGroup = true;
  folder.selectChildrenAsGroup = true;
  folder.name = opts.name || `Carpeta ${n}`;

  const rawChildren = Array.isArray(opts.children)
    ? opts.children
    : opts.groupSelected && sceneStore.selectedList.length
    ? sceneStore.selectedList
    : [];
  const childrenToGroup = rawChildren.filter(
    (c) => c && !c.isBone && c !== folder && c !== viewport.scene && isInScene(c)
  );
  // Evitar agrupar a la vez un padre y su propio hijo
  const topChildren = childrenToGroup.filter(
    (c) => !childrenToGroup.some((other) => other !== c && isDescendantOrSelf(c, other))
  );

  if (topChildren.length) {
    let sx = 0, sy = 0, sz = 0;
    for (const c of topChildren) {
      c.updateWorldMatrix(true, false);
      const wp = c.getWorldPosition();
      sx += wp.x; sy += wp.y; sz += wp.z;
    }
    folder.position.set(sx / topChildren.length, sy / topChildren.length, sz / topChildren.length);
  }

  const recordHistory = opts.recordHistory !== false;
  const prevSelected = sceneStore.selected;
  const build = () => {
    const reg = registerUserObject(folder, folder.name, recordHistory);
    if (reg?.cmd) reg.cmd.prevSelected = prevSelected;
    for (const child of topChildren) {
      reparentObject(child, folder, { keepWorld: true, recordHistory });
    }
  };

  if (recordHistory && topChildren.length) {
    history.runGrouped(`Crear ${folder.name}`, build);
  } else {
    build();
  }

  if (opts.select !== false) {
    selectObject(folder);
  } else {
    renderObjectList();
  }
  setStatus(
    topChildren.length
      ? `${folder.name} creada con ${topChildren.length} elemento${topChildren.length === 1 ? '' : 's'}.`
      : `${folder.name} creada. Arrastra objetos dentro desde la lista ☰.`
  );
  return folder;
}

export function ungroupFolder(folder, { recordHistory = true } = {}) {
  if (!folder || !folder.isFolder || !viewport.scene) return false;
  const targetParent = folder.parent || viewport.scene;
  const children = folder.children.slice();

  const run = () => {
    for (const ch of children) {
      reparentObject(ch, targetParent, { keepWorld: true, recordHistory });
    }
    if (recordHistory) {
      const remRec = history.buildRemovalRecord(folder);
      history.applyRemoval(remRec);
      history.push({
        type: 'delete',
        removals: [remRec],
        skeletonPatches: [],
        prevSelected: folder,
        afterSelected: children[0] || null,
        label: `Desagrupar ${folder.name || 'carpeta'}`,
      });
    } else {
      folder.removeFromParent();
      sceneStore.userObjects = sceneStore.userObjects.filter((u) => u !== folder);
    }
  };

  if (recordHistory) {
    history.runGrouped(`Desagrupar ${folder.name || 'carpeta'}`, run);
  } else {
    run();
  }

  if (children[0] && isInScene(children[0])) selectObject(children[0]);
  else selectObject(null);
  setStatus(`Carpeta "${folder.name || 'Carpeta'}" desagrupada.`);
  return true;
}

export function addPrimitive(kind, opts = {}) {
  const num = sceneStore.objectCounter + 1;
  let geo;
  let defaultName;
  let doubleSided = false;

  switch (kind) {
    case 'sphere':
      geo = new SphereGeometry(0.75, 28, 20);
      defaultName = `Esfera ${num}`;
      break;
    case 'plane':
      geo = new PlaneGeometry(2.2, 2.2);
      defaultName = `Plano ${num}`;
      doubleSided = true;
      break;
    case 'cylinder':
      geo = new CylinderGeometry(0.55, 0.55, 1.4, 28, 1);
      defaultName = `Cilindro ${num}`;
      break;
    case 'cone':
      geo = new ConeGeometry(0.65, 1.4, 28, 1);
      defaultName = `Cono ${num}`;
      break;
    case 'capsule':
      geo = new CapsuleGeometry(0.42, 0.85, 8, 24);
      defaultName = `Cápsula ${num}`;
      break;
    case 'torus':
      geo = new TorusGeometry(0.65, 0.22, 18, 40);
      defaultName = `Toroide ${num}`;
      break;
    case 'torusKnot':
      geo = new TorusKnotGeometry(0.52, 0.16, 80, 14, 2, 3);
      defaultName = `Nudo ${num}`;
      break;
    case 'circle':
      geo = new CircleGeometry(0.85, 32);
      defaultName = `Círculo ${num}`;
      doubleSided = true;
      break;
    case 'ring':
      geo = new RingGeometry(0.42, 0.9, 32, 1);
      defaultName = `Anillo ${num}`;
      doubleSided = true;
      break;
    case 'pyramid':
      geo = new PyramidGeometry(1.3, 1.3, 1.3);
      defaultName = `Pirámide ${num}`;
      break;
    case 'tetrahedron':
      geo = new TetrahedronGeometry(0.82, 0);
      defaultName = `Tetraedro ${num}`;
      break;
    case 'octahedron':
      geo = new OctahedronGeometry(0.82, 0);
      defaultName = `Octaedro ${num}`;
      break;
    case 'dodecahedron':
      geo = new DodecahedronGeometry(0.82, 0);
      defaultName = `Dodecaedro ${num}`;
      break;
    case 'icosahedron':
      geo = new IcosahedronGeometry(0.82, 0);
      defaultName = `Icosaedro ${num}`;
      break;
    default:
      geo = new BoxGeometry(1.3, 1.3, 1.3);
      defaultName = `Cubo ${num}`;
      break;
  }

  const palette = [0x4f86f7, 0xf59e0b, 0x10b981, 0xec4899, 0x8b5cf6, 0x06b6d4];
  const color = opts.color ?? palette[sceneStore.objectCounter % palette.length];

  const mat = new StandardMaterial({
    color,
    shininess: opts.shininess ?? 36,
    side: doubleSided ? 'double' : 'front',
    map: opts.textured ? proceduralTexture : null,
    ...(opts.hasPbr
      ? {
          hasPbr: true,
          roughness: opts.roughness ?? 0.5,
          metalness: opts.metalness ?? 0,
        }
      : {}),
  });

  const mesh = new Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (opts.position) {
    mesh.position.set(opts.position[0], opts.position[1], opts.position[2]);
  } else {
    mesh.position.set(0, 0, 0);
  }
  if (opts.rotation) {
    mesh.rotation.set(opts.rotation[0], opts.rotation[1], opts.rotation[2]);
  }

  registerUserObject(mesh, opts.name || defaultName, Boolean(opts.recordHistory));
  if (opts.spin) sceneStore.spinObjects.add(mesh);
  if (opts.select !== false) selectObject(mesh);
  return mesh;
}

export async function addText3D(opts = {}) {
  const text = opts.text ?? 'Made3D';
  const { TextGeometry } = await loadTextGeometry();
  const geo = new TextGeometry({
    text,
    size: opts.size ?? 0.72,
    depth: opts.depth ?? 0.18,
    fontFamily: opts.fontFamily ?? 'Plus Jakarta Sans, system-ui, -apple-system, sans-serif',
    fontWeight: opts.fontWeight ?? '700',
    fontStyle: opts.fontStyle ?? 'normal',
    align: opts.align ?? 'center',
    letterSpacing: opts.letterSpacing ?? 0,
  });

  const palette = [0x4f86f7, 0xf59e0b, 0x10b981, 0xec4899, 0x8b5cf6, 0x06b6d4];
  const color = opts.color ?? palette[sceneStore.objectCounter % palette.length];
  const mat = new StandardMaterial({
    color,
    shininess: opts.shininess ?? 44,
  });

  const mesh = new Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (opts.position) {
    mesh.position.set(opts.position[0], opts.position[1], opts.position[2]);
  } else {
    mesh.position.set(0, 0, 0);
  }
  if (opts.rotation) {
    mesh.rotation.set(opts.rotation[0], opts.rotation[1], opts.rotation[2]);
  }

  const short = String(text).replace(/\s+/g, ' ').trim().slice(0, 16) || 'Vacío';
  registerUserObject(mesh, opts.name || `Texto: ${short}`, Boolean(opts.recordHistory));
  if (opts.select !== false) selectObject(mesh);
  setStatus('Texto 3D creado.');
  return mesh;
}

export function addTestRig(opts = {}) {
  const skinned = Rigger.createSampleRig({
    color: opts.color ?? 0x38bdf8,
    shininess: opts.shininess ?? 42,
    position: opts.position ?? null,
  });
  registerUserObject(skinned, 'Rig prueba', Boolean(opts.recordHistory));
  selectObject(skinned);
  setGizmoMode('rotate');
  setStatus('Rig de prueba añadido con huesos.');
  return skinned;
}

export function applyEnvironmentPreset(preset = 'none', opts = {}) {
  const scene = viewport.scene;
  if (!scene) return null;
  const prev = scene.environment;
  if (preset === 'none' || !preset) {
    scene.environment = null;
    scene.environmentPreset = 'none';
    if (opts.intensity !== undefined) scene.environmentIntensity = opts.intensity;
  } else {
    lighting.lastEnvPreset = preset;
    const tex = createProceduralEnvironment(preset, 128, 64);
    scene.environment = tex;
    scene.environmentPreset = preset;
    scene.environmentIntensity =
      opts.intensity ?? (scene.environmentIntensity > 0 ? scene.environmentIntensity : 0.65);
    if (!opts.preserveNeutral && lighting.neutralMode) {
      setNeutralLightingMode(false, { silent: true });
    }
  }
  if (prev && prev !== scene.environment && typeof prev.dispose === 'function') {
    prev.dispose();
  }
  if (dom.envPreset) {
    const customOpt = dom.envPreset.querySelector('option[value="custom"]');
    if (customOpt) customOpt.hidden = scene.environmentPreset !== 'custom';
    dom.envPreset.value = scene.environmentPreset || 'none';
  }
  if (dom.envIntensity) {
    dom.envIntensity.value = String(scene.environmentIntensity ?? 0.65);
    syncRangeVisual(dom.envIntensity);
  }
  if (dom.envIntensityVal) dom.envIntensityVal.textContent = (scene.environmentIntensity ?? 0.65).toFixed(2);
  return scene.environment;
}

export async function loadEnvironmentFile(file) {
  if (!file || !viewport.scene) return null;
  setStatus(`Cargando mapa de entorno ${file.name}...`);
  const tex = await loadEnvironmentFromFile(file);
  const prev = viewport.scene.environment;
  viewport.scene.environment = tex;
  viewport.scene.environmentPreset = 'custom';
  if (!(viewport.scene.environmentIntensity > 0)) {
    viewport.scene.environmentIntensity = 1.0;
  }
  if (lighting.neutralMode) {
    setNeutralLightingMode(false, { silent: true });
  }
  if (prev && prev !== tex && typeof prev.dispose === 'function') {
    prev.dispose();
  }
  if (dom.envPreset) {
    const customOpt = dom.envPreset.querySelector('option[value="custom"]');
    if (customOpt) {
      customOpt.hidden = false;
      customOpt.textContent = `Archivo: ${file.name.slice(0, 22)}`;
    }
    dom.envPreset.value = 'custom';
  }
  if (dom.envIntensity) {
    dom.envIntensity.value = String(viewport.scene.environmentIntensity);
    syncRangeVisual(dom.envIntensity);
  }
  if (dom.envIntensityVal) dom.envIntensityVal.textContent = viewport.scene.environmentIntensity.toFixed(2);
  setStatus(`Entorno HDRI/IBL cargado: ${file.name}`);
  return tex;
}

export function initDefaultScene() {
  clearUserObjects({ dispose: true });
  history.clear();
  sceneStore.objectCounter = 0;
  sceneStore.folderCounter = 0;
  setStatus('');

  if (lighting.ambientLight) {
    lighting.ambientLight.color?.set?.(0xffffff);
    lighting.ambientLight.intensity = 0;
    setLightVisibility(lighting.ambientLight, true);
    if (dom.ambIntensity) dom.ambIntensity.value = '0';
    if (dom.ambIntensityVal) dom.ambIntensityVal.textContent = '0.00';
  }
  if (lighting.dirLight) {
    lighting.dirLight.color?.set?.(0xfff3df);
    lighting.dirLight.intensity = 0;
    lighting.dirLight.castShadow = false;
    lighting.dirLight.position.set(7, 10, 6);
    setLightVisibility(lighting.dirLight, false);
    if (dom.dirEnabled) dom.dirEnabled.checked = false;
    if (dom.dirIntensity) dom.dirIntensity.value = '0';
    if (dom.dirIntensityVal) dom.dirIntensityVal.textContent = '0.0';
    if (dom.dirColor) dom.dirColor.value = '#fff3df';
    if (dom.dirShadows) dom.dirShadows.checked = false;
    syncShadowResolutionUI();
  }
  if (lighting.pointLight) {
    lighting.pointLight.color?.set?.(0xffffff);
    lighting.pointLight.intensity = 0;
    lighting.pointLight.castShadow = false;
    lighting.pointLight.position.set(-4.5, 3.2, -3.5);
    setLightVisibility(lighting.pointLight, false);
    if (dom.pointIntensity) dom.pointIntensity.value = '0';
    if (dom.pointIntensityVal) dom.pointIntensityVal.textContent = '0.0';
    if (dom.pointColor) dom.pointColor.value = '#ffffff';
    if (dom.pointShadows) dom.pointShadows.checked = false;
  }
  lighting.orbitLight = false;
  if (dom.dirOrbit) dom.dirOrbit.checked = false;
  setGlobalShadowsEnabled(false);

  lighting.fogColorHex = '#000000';
  lighting.bgMode = 'sky';
  lighting.fogEnabled = true;
  lighting.fogFar = 38;
  if (viewport.scene) {
    viewport.scene.background = new Color('#000000');
    viewport.scene.backgroundMode = 'sky';
    viewport.scene.fog = new Fog('#000000', 8, 38);
  }
  if (dom.bgMode) dom.bgMode.value = 'sky';
  if (dom.bgColorRow) dom.bgColorRow.hidden = true;
  if (dom.bgColor) dom.bgColor.value = '#000000';
  if (dom.fogEnabled) dom.fogEnabled.checked = true;
  if (dom.fogFar) dom.fogFar.value = '38';
  if (dom.fogFarVal) dom.fogFarVal.textContent = '38';

  applyEnvironmentPreset('none', { intensity: 0.65, preserveNeutral: true });
  setNeutralLightingMode(true, { silent: true });
  syncAllRanges();

  selectObject(null);
  resetCamera();
}

export function playAnimationClip(index) {
  if (!sceneStore.mixer || !sceneStore.animations[index]) return;
  if (sceneStore.activeAction) sceneStore.activeAction.stop();
  const action = sceneStore.mixer.clipAction(sceneStore.animations[index], 'repeat');
  action.play();
  sceneStore.activeAction = action;
  sceneStore.activeClipIndex = index;
  sceneStore.animPlaying = true;
  if (dom.btnAnimPlay) dom.btnAnimPlay.textContent = 'Pausar';
}
