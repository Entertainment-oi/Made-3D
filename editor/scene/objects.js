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
  Mesh,
  ParticleEmitter,
  Object3D,
  Fog,
  Color,
  loadTextGeometry,
} from '../../made3d.module.js';
import {
  Rigger,
  Skeleton,
  SkeletonHelper,
  cloneObject,
} from '../../src/modules/rigging.js';
import { dom, setStatus } from '../dom.js';
import {
  viewport,
  sceneStore,
  lighting,
  cameraView,
  sculpt,
  edit,
  paint,
  rig,
  timeline,
  shaderEditor,
  getCameraMeta,
  setCameraMeta,
  isInScene,
  isDescendantOrSelf,
  snapshotLocal,
  restoreLocal,
  markUserNode,
  findOwningUserRoot,
} from '../store.js';
import { history } from '../history.js';
import {
  syncCameraHelperSelection,
  selectObject,
  resetCamera,
  setGizmoMode,
  syncShadowResolutionUI,
  applyStudioPreferencesToUI,
} from '../viewport.js';
import { readStudioPreferences } from '../ui/studioPreferences.js';
import { syncAllRanges } from '../ui/rangeControls.js';
import {
  enterCameraView,
  exitCameraView,
  stopCameraVideo,
} from '../cameraView.js';
import {
  setSculptMode,
  syncSculptUI,
} from '../sculptController.js';
import {
  setEditMode,
  syncEditUI,
} from '../editController.js';
import {
  syncSelectedUI,
  syncAppModeUI,
  syncGizmoXyzPanel,
  renderObjectList,
} from '../inspectorUI.js';
import {
  cleanupClipsForObject,
  clearAllCustomClips,
  syncAnimationUI,
} from '../animationController.js';
import { proceduralTexture, applyEnvironmentPreset } from './environment.js';
import {
  clearNodeLightVisibilityState,
  clearDefaultLightVisibilityStates,
  setLightVisibility,
  setGlobalShadowsEnabled,
  setNeutralLightingMode,
} from './lighting.js';
import {
  restoreMediaNodeRuntime,
  getMediaRuntime,
} from '../media/videoRuntime.js';
import {
  collectSceneAudioNodes,
  findLinkedAudioNode,
  restoreAudioMediaRuntime,
  stopAllAudioMediaPlayback,
} from '../media/audioRuntime.js';
import { cloneVideoSegments } from '../media/videoSegments.js';

export function clearUserObjects({ dispose = false, keepSceneLights = false } = {}) {
  if (viewport.gizmo?.drag) viewport.gizmo.cancel();
  stopAllAudioMediaPlayback();
  if (stopCameraVideo) stopCameraVideo({ cancel: true });
  exitCameraView({ restoreSnapshot: false });
  if (dom.gizmoReadout) dom.gizmoReadout.hidden = true;
  if (viewport.gizmo) {
    viewport.gizmo.setMultiSelectMode?.(false);
    viewport.gizmo.detach();
  }
  if (!keepSceneLights) {
    clearDefaultLightVisibilityStates();
  }
  const kept = [];
  for (const obj of sceneStore.userObjects) {
    if (keepSceneLights && obj.isLight) {
      kept.push(obj);
      continue;
    }
    obj.traverse?.((n) => {
      if (n?.isLight) clearNodeLightVisibilityState(n);
      const mrt = getMediaRuntime(n);
      if (mrt?.videoEl && typeof mrt.videoEl.pause === 'function') {
        try { mrt.videoEl.pause(); } catch {}
      }
      if (mrt?.thumbVideoEl && typeof mrt.thumbVideoEl.pause === 'function') {
        try { mrt.thumbVideoEl.pause(); } catch {}
      }
    });
    obj.removeFromParent();
    if (dispose && !obj.isLight) {
      obj.traverse?.((n) => {
        if (n?.isParticleEmitter) n.dispose?.();
      });
      viewport.renderer?.disposeObject(obj);
    }
  }
  sceneStore.userObjects = kept;
  sceneStore.spinObjects.clear();
  sceneStore.selected = null;
  sceneStore.selectedList = [];
  sceneStore.folderCounter = 0;
  sceneStore.cameraCounter = 0;
  sceneStore.particleCounter = 0;
  sceneStore.mixer = null;
  sceneStore.animations = [];
  sceneStore.activeAction = null;
  sceneStore.activeClipIndex = 0;
  if (!keepSceneLights) {
    sceneStore.shaders = [];
    sceneStore.shaderCounter = 0;
    sceneStore.textureSpaces = {};
    sceneStore.paintTextures = [];
    shaderEditor.activeShaderId = null;
    shaderEditor.pendingSocket = null;
  }
  clearAllCustomClips();
  if (dom.animGroup) dom.animGroup.hidden = true;
  if (dom.animSelect) dom.animSelect.innerHTML = '';
  if (viewport.picker) viewport.picker.setMixer(null);
  if (edit.active) setEditMode(false);
  if (sculpt.active) setSculptMode(false);
  if (paint.active) history._hooks.setPaintMode?.(false);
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

export function duplicateSelected() {
  const o = sceneStore.selected;
  if (!o || o.isInstancedMesh) return;
  const prevSelected = o;
  const copy = cloneObject(o, {
    cloneMaterial: true,
    scene: viewport.scene,
    ignoreBonesInPlainClone: !o.isBone,
  });

  if (!copy) return;

  const ownedIkBones = new Set();
  copy.traverse?.((node) => {
    const chains = node?.userData?.ikRig?.chains;
    if (Array.isArray(chains)) {
      for (const ch of chains) {
        if (ch?.upper) ownedIkBones.add(ch.upper);
        if (ch?.mid) ownedIkBones.add(ch.mid);
        if (ch?.end) ownedIkBones.add(ch.end);
      }
    }
  });
  const hasAncestorIkRig = (node) => {
    let cur = node;
    while (cur) {
      if (cur.userData?.ikRig) return true;
      if (cur === copy) break;
      cur = cur.parent;
    }
    return false;
  };

  let hasBones = Boolean(copy.isBone);
  const mediaRestores = [];
  const audioRestores = [];
  copy.traverse?.((node) => {
    if (!node) return;
    if (node.isBone) {
      hasBones = true;
      if (
        node.userData?.rigType === 'ik' &&
        !ownedIkBones.has(node) &&
        !hasAncestorIkRig(node)
      ) {
        const cleanData = { ...node.userData };
        delete cleanData.rigType;
        delete cleanData.ikId;
        delete cleanData.ikRole;
        delete cleanData.ikChainId;
        delete cleanData.ikColor;
        node.userData = cleanData;
      }
    }
    if (node.isCamera && node !== copy) {
      const helper = node.children?.find((c) => c.isCameraHelper) || null;
      setCameraMeta(node, { showThirds: true, includeGrid: true, helper });
      sceneStore.cameraCounter++;
    }
    if (!node.userData) return;
    if (node.userData.imageMedia) {
      const im = node.userData.imageMedia;
      node.userData = {
        ...node.userData,
        imageMedia: {
          ...im,
          chroma: im.chroma ? { ...im.chroma } : undefined,
        },
      };
      mediaRestores.push(node);
    }
    if (node.userData.videoMedia) {
      const vm = node.userData.videoMedia;
      const segs = cloneVideoSegments(vm.segments || []).map((s, idx) => ({
        ...s,
        id: `${s.id}_copy_${idx}`,
      }));
      node.userData = {
        ...node.userData,
        videoMedia: {
          ...vm,
          chroma: vm.chroma ? { ...vm.chroma } : undefined,
          segments: segs,
          selectedSegmentId: segs[0]?.id || null,
        },
      };
      mediaRestores.push(node);
    }
    if (node.userData.audioMedia) {
      const am = node.userData.audioMedia;
      const segs = cloneVideoSegments(am.segments || []).map((s, idx) => ({
        ...s,
        id: `${s.id}_copy_${idx}`,
      }));
      node.isAudio = true;
      node.pickable = false;
      node.exportable = false;
      node.outline = false;
      node.userData = {
        ...node.userData,
        audioMedia: {
          ...am,
          peaks: Array.isArray(am.peaks) ? am.peaks.slice() : [],
          segments: segs,
          selectedSegmentId: segs[0]?.id || null,
        },
      };
      audioRestores.push(node);
    }
  });
  for (const mn of mediaRestores) {
    void restoreMediaNodeRuntime(mn, timeline.currentTime || 0);
  }
  for (const an of audioRestores) {
    void restoreAudioMediaRuntime(an);
  }

  if (o.isCamera) {
    const meta = getCameraMeta(o);
    const helper = copy.children.find((c) => c.isCameraHelper) || null;
    setCameraMeta(copy, { showThirds: meta.showThirds, includeGrid: meta.includeGrid, helper });
    sceneStore.cameraCounter++;
  }

  const isTopLevel = !o.parent || o.parent === viewport.scene;
  copy.name = `${o.name || (o.isBone ? 'Hueso' : 'Objeto')} copia`;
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
  if (hasBones) {
    SkeletonHelper.invalidateScene(viewport.scene, {
      gizmo: viewport.gizmo,
      picker: viewport.picker,
      mixer: sceneStore.mixer,
    });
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
    o.traverse?.((n) => {
      if (n?.userData?.audioMedia) stopAllAudioMediaPlayback();
      const mrt = getMediaRuntime(n);
      if (mrt?.videoEl && typeof mrt.videoEl.pause === 'function') {
        try { mrt.videoEl.pause(); } catch {}
      }
      if (n?.userData?.videoMedia?.dataUrl) {
        const deletedVideoUrl = n.userData.videoMedia.dataUrl;
        const survivingAudio = collectSceneAudioNodes(sceneStore.userObjects).filter(
          (an) => !isDescendantOrSelf(an, o) && !an.userData?.audioMedia?.dataUrl
        );
        const linked = findLinkedAudioNode(n, survivingAudio);
        if (linked?.userData?.audioMedia) {
          linked.userData.audioMedia.dataUrl = deletedVideoUrl;
        }
      }
    });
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
        !owner.isParticleEmitter &&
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

function collectDetachedBonePatches(boneNode, targetParent) {
  if (!boneNode || !boneNode.isBone || !viewport.scene) return [];
  const movingBones = new Set();
  if (boneNode.traverse) {
    boneNode.traverse((n) => {
      if (n.isBone) movingBones.add(n);
    });
  } else {
    movingBones.add(boneNode);
  }
  if (!movingBones.size) return [];

  const bySkel = new Map();
  viewport.scene.traverse((n) => {
    if (!n.isSkinnedMesh || !n.skeleton || !Array.isArray(n.skeleton.bones)) return;
    const sk = n.skeleton;
    if (!sk.bones.some((b) => movingBones.has(b))) return;

    const staysInSameMesh = Boolean(targetParent && isDescendantOrSelf(targetParent, n));
    const staysInSameSkeletonBone = Boolean(
      targetParent?.isBone && !movingBones.has(targetParent) && sk.bones.includes(targetParent)
    );
    if (staysInSameMesh || staysInSameSkeletonBone) return;

    let entry = bySkel.get(sk);
    if (!entry) {
      entry = { skeleton: sk, meshes: [] };
      bySkel.set(sk, entry);
    }
    entry.meshes.push(n);
  });

  const patches = [];
  for (const { skeleton: sk, meshes } of bySkel.values()) {
    const patch = sk.createBoneRemovalPatch(movingBones, meshes);
    if (patch && patch.removedCount > 0) patches.push(patch);
  }
  return patches;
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

  const oldParent = child.parent || viewport.scene;
  const oldChildIndex = Array.isArray(oldParent?.children) ? oldParent.children.indexOf(child) : -1;
  if (oldParent === targetParent && (index < 0 || index === oldChildIndex)) {
    return false;
  }

  const wasUserObject = sceneStore.userObjects.includes(child);
  const oldUserIndex = sceneStore.userObjects.indexOf(child);
  const beforeLocal = snapshotLocal(child);
  const skeletonPatches = child.isBone ? collectDetachedBonePatches(child, targetParent) : [];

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

  const applyHierarchyState = (parentNode, childIdx, localTransform, userIdx = -1, patchUseAfter = null) => {
    if (typeof child.reparent === 'function') {
      child.reparent(parentNode, { keepWorld: false, index: childIdx });
    } else {
      child.removeFromParent();
      if (parentNode) parentNode.add(child);
    }
    if (localTransform) restoreLocal(child, localTransform);
    child.updateWorldMatrix(true, true);
    syncUserRootMembership(child, parentNode, userIdx);
    if (patchUseAfter !== null && skeletonPatches.length) {
      history.applySkeletonPatches(skeletonPatches, patchUseAfter);
    }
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
  if (skeletonPatches.length) {
    history.applySkeletonPatches(skeletonPatches, true);
  }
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
          applyHierarchyState(oldParent, oldChildIndex, beforeLocal, wasUserObject ? oldUserIndex : -1, false);
        },
        redo() {
          applyHierarchyState(targetParent, afterChildIndex, afterLocal, -1, true);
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
    (c) => c && c !== folder && c !== viewport.scene && isInScene(c)
  );
  // Evitar agrupar a la vez un padre y su propio hijo
  const topChildren = childrenToGroup.filter(
    (c) => !childrenToGroup.some((other) => other !== c && isDescendantOrSelf(c, other))
  );

  if (topChildren.length) {
    Object3D.computeWorldCentroid(topChildren, folder.position);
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
  if (!mesh.userData) mesh.userData = {};
  mesh.userData.primitiveType = [
    'sphere', 'plane', 'cylinder', 'cone', 'capsule',
    'torus', 'torusKnot', 'circle', 'ring', 'pyramid',
    'tetrahedron', 'octahedron', 'dodecahedron', 'icosahedron',
  ].includes(kind) ? kind : 'box';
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
  const skinned = Rigger.createSampleIkModel({
    color: opts.color ?? 0x38bdf8,
    shininess: opts.shininess ?? 42,
    position: opts.position ?? null,
  });
  registerUserObject(skinned, 'Personaje IK', Boolean(opts.recordHistory));
  selectObject(skinned);
  setGizmoMode('translate');
  setStatus('Modelo IK de prueba añadido.');
  return skinned;
}

export function addParticleEmitter(opts = {}) {
  const n = ++sceneStore.particleCounter;
  const emitter = new ParticleEmitter({
    preset: opts.preset || 'sparks',
    name: opts.name || `Partículas ${n}`,
    prewarm: opts.prewarm !== false,
  });

  if (opts.position) {
    emitter.position.set(opts.position[0], opts.position[1], opts.position[2]);
  } else if (sceneStore.selected && sceneStore.selected !== viewport.scene && !sceneStore.selected.isBone) {
    sceneStore.selected.updateWorldMatrix?.(true, false);
    const wp = sceneStore.selected.getWorldPosition?.();
    if (wp) emitter.position.copy(wp);
    else emitter.position.set(0, 0.4, 0);
  } else {
    emitter.position.set(0, 0.4, 0);
  }

  registerUserObject(emitter, emitter.name, Boolean(opts.recordHistory));
  if (opts.select !== false) selectObject(emitter);
  setGizmoMode('translate');
  setStatus(`Emisor "${emitter.name}" añadido.`);
  return emitter;
}

export function initDefaultScene() {
  clearUserObjects({ dispose: true });
  history.clear();
  sceneStore.objectCounter = 0;
  sceneStore.folderCounter = 0;
  sceneStore.particleCounter = 0;
  sceneStore.textureSpaces = {};
  sceneStore.paintTextures = [];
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

  const prefs = readStudioPreferences();
  if (viewport.perspCam) {
    viewport.perspCam.fov = prefs.viewportCameraFov;
    viewport.perspCam.updateProjection();
  }
  if (viewport.perspCam && viewport.orthoCam) {
    const nextCam = prefs.viewportCameraType === 'orthographic' ? viewport.orthoCam : viewport.perspCam;
    viewport.camera = nextCam;
    if (viewport.controls) {
      viewport.controls.camera = nextCam;
      viewport.controls.syncFromCamera?.();
    }
    if (viewport.gizmo) viewport.gizmo.camera = nextCam;
  }
  applyStudioPreferencesToUI(prefs);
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

export async function loadShowcaseScene() {
  const { createBlankProjectSceneData } = await import('../projectSerializer.js');
  const { restoreProjectSceneData } = await import('../project/serializer/sceneGraph.js');
  const sceneData = createBlankProjectSceneData('showcase');
  await restoreProjectSceneData(sceneData, {
    viewport,
    sceneStore,
    lighting,
    cameraView,
    timeline,
    dom,
    clearUserObjects,
    setCameraMeta,
    markUserNode,
    applyEnvironmentPreset,
    setNeutralLightingMode,
    syncSelectedUI,
    syncShadowResolutionUI,
    syncAnimationUI,
    renderObjectList,
    selectObject,
    enterCameraView,
    history,
  });
  setStatus('¡Escena demo (Showcase) cargada con éxito!');
  return sceneData;
}

