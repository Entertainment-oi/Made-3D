import { dom, setStatus } from '../dom.js';
import { SkeletonHelper } from '../../src/objects/SkeletonHelper.js';
import { viewport, sceneStore, lighting, cameraView, userNodeSet, isDescendantOrSelf } from '../store.js';
import { history } from '../history.js';
import { selectObject, syncShadowResolutionUI } from '../viewport.js';
import { enterCameraView, exitCameraView } from '../cameraView.js';
import {
  clearUserObjects,
  deleteSelected,
  createFolder,
  reparentObject,
  isLightEnabled,
  setLightVisibility,
  hasAnyActiveShadowCaster,
  assignExclusiveShadowCaster,
  isStageSunActive,
} from '../sceneActions.js';
import { syncAnimationUI, recordAutoKeyframeIfNeeded } from '../animationController.js';
import { closeAllPopovers } from './popovers.js';
import { syncSelectedUI } from './objectInspector.js';
import { syncViewportContextMenu } from './viewportMenu.js';
import { prepareVirtualKeyboardInput } from './virtualKeyboard.js';
import {
  startFloatingDragGhost,
  updateFloatingDragGhost,
  endFloatingDragGhost,
  updateSceneSaveDropHover,
  isPointOverSceneSaveDrop,
  isPointOutsideElementBounds,
  createDragEdgeAutoScroller,
} from './dragVisual.js';
import { describeOutlinerNodeForMyThings } from '../scene/myThings.js';
import { openSaveMyThingModal } from './myThingsUI.js';

function makeEyeSvg(visible) {
  return visible
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"/><circle cx="12" cy="12" r="3"/></svg>`
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a21.77 21.77 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 7 11 7a21.8 21.8 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;
}

const PENCIL_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
const TRASH_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>`;

function svgIcon(paths) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

const OUTLINER_ICONS = {
  folderClosed: svgIcon(`<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" fill="currentColor" fill-opacity="0.16"/>`),
  folderOpen: svgIcon(`<path d="M3 7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1"/><path d="M3 17V9h17.5a1.2 1.2 0 0 1 1.15 1.54l-1.9 6.5A2 2 0 0 1 17.83 19H5a2 2 0 0 1-2-2Z" fill="currentColor" fill-opacity="0.16"/>`),
  bone: svgIcon(`<path d="M17 10c.7-.7 1.69 0 2.5 0a2.5 2.5 0 1 0 0-5 .5.5 0 0 1-.5-.5 2.5 2.5 0 1 0-5 0c0 .81.7 1.8 0 2.5l-7 7c-.7.7-1.69 0-2.5 0a2.5 2.5 0 0 0 0 5c.28 0 .5.22.5.5a2.5 2.5 0 1 0 5 0c0-.81-.7-1.8 0-2.5Z" fill="currentColor" fill-opacity="0.18"/>`),
  audio: svgIcon(`<path d="M11 5 6 9H3v6h3l5 4V5Z" fill="currentColor" fill-opacity="0.2"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>`),
  video: svgIcon(`<rect x="3" y="4.5" width="18" height="15" rx="2.5" fill="currentColor" fill-opacity="0.14"/><path d="m10 9 5.5 3-5.5 3V9Z" fill="currentColor"/>`),
  image: svgIcon(`<rect x="3" y="4.5" width="18" height="15" rx="2.5" fill="currentColor" fill-opacity="0.12"/><circle cx="8.5" cy="9.5" r="1.5" fill="currentColor"/><path d="m21 15-4.5-4.5a1.5 1.5 0 0 0-2.1 0L7 18"/>`),
  sunLight: svgIcon(`<circle cx="12" cy="12" r="4" fill="currentColor" fill-opacity="0.22"/><path d="M12 2.5v2.5M12 19v2.5M4.93 4.93l1.77 1.77M17.3 17.3l1.77 1.77M2.5 12H5M19 12h2.5M4.93 19.07l1.77-1.77M17.3 6.7l1.77-1.77"/>`),
  spotLight: svgIcon(`<path d="M9 3h6l2 4H7l2-4Z" fill="currentColor" fill-opacity="0.2"/><path d="M7 7 3.5 20h17L17 7"/><path d="M9 14h6" stroke-dasharray="2 2"/>`),
  pointLight: svgIcon(`<path d="M12 3a6 6 0 0 0-3.5 10.88c.63.48 1 1.21 1 2V16h5v-.12c0-.79.37-1.52 1-2A6 6 0 0 0 12 3Z" fill="currentColor" fill-opacity="0.18"/><path d="M9 18.5h6M10 21h4"/>`),
  particles: svgIcon(`<path d="M12 3.5l1.6 4.4L18 9.5l-4.4 1.6L12 15.5l-1.6-4.4L6 9.5l4.4-1.6Z" fill="currentColor" fill-opacity="0.22"/><circle cx="18.5" cy="17" r="1.5" fill="currentColor"/><circle cx="5.5" cy="18.5" r="1.2" fill="currentColor"/>`),
  camera: svgIcon(`<rect x="2.5" y="6.5" width="13.5" height="11" rx="2" fill="currentColor" fill-opacity="0.16"/><path d="m16 10.5 5.5-3v9l-5.5-3"/>`),
  text: svgIcon(`<path d="M5 7V5h14v2M12 5v14M9 19h6"/>`),
  skinned: svgIcon(`<circle cx="12" cy="5.5" r="2.3" fill="currentColor" fill-opacity="0.22"/><path d="M6 10h12M12 10v5.5M12 15.5 8.5 21M12 15.5l3.5 5.5"/>`),
  instanced: svgIcon(`<path d="M12 3 4 7.5 12 12l8-4.5L12 3Z" fill="currentColor" fill-opacity="0.18"/><path d="m4 12 8 4.5 8-4.5M4 16.5 12 21l8-4.5"/>`),
  mesh: svgIcon(`<path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z" fill="currentColor" fill-opacity="0.16"/><path d="M12 12 4 7.5M12 12l8-4.5M12 12v9"/>`),
  empty: svgIcon(`<path d="M12 3.5v17M3.5 12h17"/><circle cx="12" cy="12" r="2.6" fill="currentColor" fill-opacity="0.2"/>`),
  // Primitivas 3D
  box: svgIcon(`<path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z" fill="currentColor" fill-opacity="0.16"/><path d="M12 12 4 7.5M12 12l8-4.5M12 12v9"/>`),
  sphere: svgIcon(`<circle cx="12" cy="12" r="8.5" fill="currentColor" fill-opacity="0.15"/><ellipse cx="12" cy="12" rx="8.5" ry="3.2"/><ellipse cx="12" cy="12" rx="3.4" ry="8.5"/>`),
  cylinder: svgIcon(`<ellipse cx="12" cy="6" rx="7" ry="2.7" fill="currentColor" fill-opacity="0.2"/><path d="M5 6v12c0 1.49 3.13 2.7 7 2.7s7-1.21 7-2.7V6"/>`),
  cone: svgIcon(`<path d="M12 3.5 5 17.6c0 1.55 3.13 2.9 7 2.9s7-1.35 7-2.9L12 3.5Z" fill="currentColor" fill-opacity="0.16"/>`),
  capsule: svgIcon(`<rect x="7" y="3" width="10" height="18" rx="5" fill="currentColor" fill-opacity="0.16"/><path d="M7 12c1.6 1.1 8.4 1.1 10 0"/>`),
  torus: svgIcon(`<ellipse cx="12" cy="12" rx="9" ry="5.8" fill="currentColor" fill-opacity="0.16"/><ellipse cx="12" cy="12" rx="3.8" ry="1.9" fill="none"/>`),
  torusKnot: svgIcon(`<path d="M12 3.6c2.6 0 4.3 2 3.7 4.4-.5 2-2.4 3.1-3.7 4-1.3-.9-3.2-2-3.7-4-.6-2.4 1.1-4.4 3.7-4.4Z" fill="currentColor" fill-opacity="0.14"/><path d="M4.6 16.5c-1.2-2.2-.1-4.7 2.2-5.3 2-.5 3.9.6 5.2 1.4-.1 1.6-.2 3.8-1.8 5.2-1.9 1.6-4.4 1-5.6-1.3Z" fill="currentColor" fill-opacity="0.14"/><path d="M19.4 16.5c-1.2 2.3-3.7 2.9-5.6 1.3-1.6-1.4-1.7-3.6-1.8-5.2 1.3-.8 3.2-1.9 5.2-1.4 2.3.6 3.4 3.1 2.2 5.3Z" fill="currentColor" fill-opacity="0.14"/>`),
  pyramid: svgIcon(`<path d="M12 3 3.5 17.2 12 21l8.5-3.8L12 3Z" fill="currentColor" fill-opacity="0.16"/><path d="M12 3v18"/>`),
  plane: svgIcon(`<path d="M7.5 6h12.5l-3.5 12H4L7.5 6Z" fill="currentColor" fill-opacity="0.16"/>`),
  circle: svgIcon(`<ellipse cx="12" cy="12" rx="8.5" ry="5.5" fill="currentColor" fill-opacity="0.18"/>`),
  ring: svgIcon(`<circle cx="12" cy="12" r="8.5" fill="currentColor" fill-opacity="0.14"/><circle cx="12" cy="12" r="4.2" fill="none"/>`),
  tetrahedron: svgIcon(`<path d="M12 3.2 3.8 18.5h16.4L12 3.2Z" fill="currentColor" fill-opacity="0.16"/><path d="M12 3.2v10.6M3.8 18.5l8.2-4.7M20.2 18.5 12 13.8"/>`),
  octahedron: svgIcon(`<path d="M12 2.8 4.2 12 12 21.2 19.8 12 12 2.8Z" fill="currentColor" fill-opacity="0.16"/><path d="M4.2 12 12 14.2 19.8 12M12 2.8v18.4"/>`),
  dodecahedron: svgIcon(`<polygon points="12,3 19.8,8.7 16.8,18.2 7.2,18.2 4.2,8.7" fill="currentColor" fill-opacity="0.15"/><polygon points="12,7.8 15.8,10.6 14.3,15.1 9.7,15.1 8.2,10.6" fill="none"/><path d="M12 3v4.8M19.8 8.7l-4 1.9M16.8 18.2l-2.5-3.1M7.2 18.2l2.5-3.1M4.2 8.7l4 1.9"/>`),
  icosahedron: svgIcon(`<polygon points="12,2.8 19.8,7.3 19.8,16.7 12,21.2 4.2,16.7 4.2,7.3" fill="currentColor" fill-opacity="0.15"/><polygon points="12,7.5 16.6,15 7.4,15" fill="none"/><path d="M12 2.8v4.7M19.8 7.3 12 7.5M4.2 7.3 12 7.5M19.8 7.3 16.6 15M19.8 16.7 16.6 15M12 21.2 16.6 15M12 21.2 7.4 15M4.2 16.7 7.4 15M4.2 7.3 7.4 15"/>`),
  clay: svgIcon(`<path d="M12 3.5c4.6 0 8.5 3.3 8.5 7.8 0 2.9-1.4 4.8-2.8 6.4-1.6 1.8-3.5 2.8-5.7 2.8-3.6 0-7.5-2.6-8.3-6.7-.9-4.5 2.2-10.3 8.3-10.3Z" fill="currentColor" fill-opacity="0.22"/><path d="M8.5 9.8c1.2-1.4 3.1-1.9 4.8-1.4"/>`),
};

const PRIMITIVE_LABELS = {
  box: 'Cubo',
  sphere: 'Esfera',
  cylinder: 'Cilindro',
  cone: 'Cono',
  capsule: 'Cápsula',
  torus: 'Toroide',
  torusKnot: 'Nudo',
  pyramid: 'Pirámide',
  plane: 'Plano',
  circle: 'Círculo',
  ring: 'Anillo',
  tetrahedron: 'Tetraedro',
  octahedron: 'Octaedro',
  dodecahedron: 'Dodecaedro',
  icosahedron: 'Icosaedro',
  clay: 'Arcilla',
};

const GEO_CTOR_TO_PRIMITIVE = {
  BoxGeometry: 'box',
  SphereGeometry: 'sphere',
  CylinderGeometry: 'cylinder',
  ConeGeometry: 'cone',
  CapsuleGeometry: 'capsule',
  TorusGeometry: 'torus',
  TorusKnotGeometry: 'torusKnot',
  PyramidGeometry: 'pyramid',
  PlaneGeometry: 'plane',
  CircleGeometry: 'circle',
  RingGeometry: 'ring',
  TetrahedronGeometry: 'tetrahedron',
  OctahedronGeometry: 'octahedron',
  DodecahedronGeometry: 'dodecahedron',
  IcosahedronGeometry: 'icosahedron',
};

function resolvePrimitiveType(obj) {
  const tag = obj.userData?.primitiveType;
  if (tag && PRIMITIVE_LABELS[tag]) return tag;
  const ctorName = obj.geometry?.constructor?.name;
  if (ctorName && GEO_CTOR_TO_PRIMITIVE[ctorName]) return GEO_CTOR_TO_PRIMITIVE[ctorName];
  return null;
}

function getOutlinerIconMeta(obj, isOpenFolder = false) {
  if (obj.isFolder) {
    return {
      cls: 'is-folder',
      svg: isOpenFolder ? OUTLINER_ICONS.folderOpen : OUTLINER_ICONS.folderClosed,
      label: 'Carpeta',
    };
  }
  if (obj.isBone) {
    const isIk = obj.userData?.rigType === 'ik';
    return {
      cls: isIk ? 'is-bone is-ik-bone' : 'is-bone',
      svg: OUTLINER_ICONS.bone,
      label: isIk ? 'Hueso IK' : 'Hueso',
    };
  }
  if (obj.userData?.audioMedia) {
    return { cls: 'is-audio', svg: OUTLINER_ICONS.audio, label: 'Audio' };
  }
  if (obj.userData?.videoMedia) {
    return { cls: 'is-video', svg: OUTLINER_ICONS.video, label: 'Video' };
  }
  if (obj.userData?.imageMedia) {
    return { cls: 'is-image', svg: OUTLINER_ICONS.image, label: 'Imagen' };
  }
  if (obj.isLight) {
    if (obj.isDirectionalLight || obj.type === 'directional') {
      return { cls: 'is-light', svg: OUTLINER_ICONS.sunLight, label: 'Luz direccional' };
    }
    if (obj.isSpotLight || obj.type === 'spot') {
      return { cls: 'is-light', svg: OUTLINER_ICONS.spotLight, label: 'Luz focal' };
    }
    return { cls: 'is-light', svg: OUTLINER_ICONS.pointLight, label: 'Luz puntual' };
  }
  if (obj.isParticleEmitter) {
    return { cls: 'is-particles', svg: OUTLINER_ICONS.particles, label: 'Partículas' };
  }
  if (obj.isCamera) {
    return { cls: 'is-camera', svg: OUTLINER_ICONS.camera, label: 'Cámara' };
  }
  if (obj.geometry?.isTextGeometry || obj.isText) {
    return { cls: 'is-text', svg: OUTLINER_ICONS.text, label: 'Texto 3D' };
  }
  if (obj.isSkinnedMesh) {
    return { cls: 'is-skinned', svg: OUTLINER_ICONS.skinned, label: 'Malla con rig' };
  }
  if (obj.isInstancedMesh) {
    return { cls: 'is-instanced', svg: OUTLINER_ICONS.instanced, label: 'Instancias' };
  }
  if (obj.isMesh) {
    const prim = resolvePrimitiveType(obj);
    if (prim && OUTLINER_ICONS[prim]) {
      return {
        cls: prim === 'clay' ? 'is-mesh is-clay' : `is-mesh is-prim-${prim}`,
        svg: OUTLINER_ICONS[prim],
        label: PRIMITIVE_LABELS[prim],
      };
    }
    return { cls: 'is-mesh', svg: OUTLINER_ICONS.mesh, label: 'Figura 3D' };
  }
  return { cls: 'is-empty', svg: OUTLINER_ICONS.empty, label: 'Grupo / Nodo' };
}

const _collapsedNodes = new WeakMap();
const _rowToNode = new WeakMap();
const _groupToFolder = new WeakMap();
const _nodeToFolderGroup = new WeakMap();

let _dragNode = null;
let _dragRow = null;
let _dropTargetEl = null;
let _pointerDragging = false;
let _suppressNextClick = false;
let _outlinerDirty = false;

function isInternalHelper(node) {
  if (!node) return true;
  if (typeof node.isHelper === 'function' && node.isHelper()) return true;
  if (
    node.isGizmo ||
    node.isSelectionOutline ||
    node.isSkeletonHelper ||
    node.isCameraHelper ||
    node.isLightOverlay ||
    node.isCameraOverlay ||
    node.isParticleMesh
  ) {
    return true;
  }
  if (node === sceneStore.grid || node === sceneStore.floor) return true;
  return false;
}

function getVisibleChildren(node) {
  if (!node || !Array.isArray(node.children)) return [];
  return node.children.filter((ch) => !isInternalHelper(ch));
}

function hasNonBoneDescendant(node, memo) {
  if (!node) return false;
  if (memo && memo.has(node)) return memo.get(node);
  let res = false;
  const ch = node.children;
  if (Array.isArray(ch)) {
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i];
      if (isInternalHelper(c)) continue;
      if (!c.isBone || hasNonBoneDescendant(c, memo)) {
        res = true;
        break;
      }
    }
  }
  if (memo) memo.set(node, res);
  return res;
}

function isNodeExpanded(node, children, memo) {
  if (!children.length) return false;
  if (_collapsedNodes.has(node)) return !_collapsedNodes.get(node);
  if (sceneStore.selected && sceneStore.selected !== node && isDescendantOrSelf(sceneStore.selected, node)) {
    return true;
  }
  if (node.isBone) {
    for (let i = 0; i < children.length; i++) {
      const ch = children[i];
      if (!ch.isBone || hasNonBoneDescendant(ch, memo)) return true;
    }
    return false;
  }
  return true;
}

function canDropOnto(dragNode, targetParent) {
  if (!dragNode || !targetParent || dragNode === targetParent) return false;
  if (isDescendantOrSelf(targetParent, dragNode)) return false;
  if (dragNode.parent === targetParent) return false;
  return true;
}

function setDropTargetHighlight(el) {
  if (_dropTargetEl && _dropTargetEl !== el) {
    _dropTargetEl.classList.remove('is-drop-target');
  }
  _dropTargetEl = el || null;
  if (_dropTargetEl) {
    _dropTargetEl.classList.add('is-drop-target');
  }
}

function updateRootDropBar(show) {
  if (!dom.outlinerRootDrop) return;
  const canDropRoot = Boolean(show && _dragNode && _dragNode.parent && _dragNode.parent !== viewport.scene);
  dom.outlinerRootDrop.hidden = !canDropRoot;
  if (!canDropRoot) dom.outlinerRootDrop.classList.remove('is-drop-target');
}

function clearDragState() {
  if (_dragRow) {
    _dragRow.classList.remove('is-dragging', 'is-drag-primed');
    _dragRow = null;
  }
  setDropTargetHighlight(null);
  endFloatingDragGhost();
  _dragNode = null;
  _pointerDragging = false;
  updateRootDropBar(false);
}

function beginPointerDrag(obj, li, pointerId, startClientX = 0, startClientY = 0) {
  if (!obj || _pointerDragging) return;
  _pointerDragging = true;
  _dragNode = obj;
  _dragRow = li;
  li.draggable = false;
  li.classList.remove('is-drag-primed');
  li.classList.add('is-dragging');
  updateRootDropBar(true);

  const sourceParentFolder =
    obj.parent && obj.parent !== viewport.scene && obj.parent.isFolder
      ? obj.parent
      : null;
  const sourceFolderGroup = sourceParentFolder
    ? (_nodeToFolderGroup.get(sourceParentFolder) || li.closest?.('.outliner-folder-group') || null)
    : null;
  sourceFolderGroup?.classList.add('is-drag-source-folder');

  const info = describeOutlinerNodeForMyThings(obj);
  const displayName = obj.name || info.defaultName;
  const fallbackRect = (!startClientX && !startClientY && typeof li.getBoundingClientRect === 'function')
    ? li.getBoundingClientRect()
    : null;
  const cx = startClientX || (fallbackRect ? fallbackRect.left + fallbackRect.width * 0.35 : 0);
  const cy = startClientY || (fallbackRect ? fallbackRect.top + fallbackRect.height * 0.5 : 0);

  startFloatingDragGhost({
    sourceEl: li,
    clientX: cx,
    clientY: cy,
    label: displayName,
    subtitle: info.summary,
    kind: info.kind,
    allowSceneDrop: true,
    initialHint: '',
  });

  const evaluateTarget = (clientX, clientY) => {
    const overScene = updateSceneSaveDropHover(clientX, clientY);
    if (overScene) {
      sourceFolderGroup?.classList.remove('is-exit-warning');
      setDropTargetHighlight(null);
      updateFloatingDragGhost(clientX, clientY, {
        hintText: 'Guardar en Escena › Mis Cosas',
        hintTone: 'scene',
      });
      return;
    }

    const hitEl = document.elementFromPoint(clientX, clientY);
    const rootHit = dom.outlinerRootDrop && !dom.outlinerRootDrop.hidden && hitEl?.closest?.('#outliner-root-drop');
    if (rootHit) {
      sourceFolderGroup?.classList.remove('is-exit-warning');
      setDropTargetHighlight(dom.outlinerRootDrop);
      updateFloatingDragGhost(clientX, clientY, {
        hintText: 'Sacar a la raíz',
        hintTone: 'reparent',
      });
      return;
    }

    const rowHit = hitEl?.closest?.('.object-item');
    const targetNode = rowHit ? _rowToNode.get(rowHit) : null;
    if (rowHit && targetNode && canDropOnto(_dragNode, targetNode)) {
      sourceFolderGroup?.classList.remove('is-exit-warning');
      setDropTargetHighlight(rowHit);
      updateFloatingDragGhost(clientX, clientY, {
        hintText: `Meter en ${targetNode.name || 'destino'}`,
        hintTone: 'reparent',
      });
      return;
    }

    const groupHit = hitEl?.closest?.('.outliner-folder-group');
    const groupFolder = groupHit ? _groupToFolder.get(groupHit) : null;
    if (groupHit && groupFolder && canDropOnto(_dragNode, groupFolder)) {
      sourceFolderGroup?.classList.remove('is-exit-warning');
      setDropTargetHighlight(groupHit);
      updateFloatingDragGhost(clientX, clientY, {
        hintText: `Meter en ${groupFolder.name || 'carpeta'}`,
        hintTone: 'reparent',
      });
      return;
    }

    if (
      sourceFolderGroup &&
      sourceParentFolder &&
      isPointOutsideElementBounds(sourceFolderGroup, { clientX, clientY }, 2)
    ) {
      setDropTargetHighlight(null);
      sourceFolderGroup.classList.add('is-exit-warning');
      const exitsToParentFolder = Boolean(sourceParentFolder.parent && sourceParentFolder.parent !== viewport.scene);
      updateFloatingDragGhost(clientX, clientY, {
        hintText: exitsToParentFolder ? 'Soltar para sacar a carpeta padre' : 'Soltar para sacar de carpeta',
        hintTone: 'reparent',
      });
      return;
    }

    sourceFolderGroup?.classList.remove('is-exit-warning');
    setDropTargetHighlight(null);
    updateFloatingDragGhost(clientX, clientY, {
      hintText: '',
      hintTone: '',
    });
  };

  const autoScroller = createDragEdgeAutoScroller(dom.objectList, {
    edgePx: 44,
    maxSpeedPx: 12,
    horizontalSlopPx: 48,
    onScroll: (scrollEv) => {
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
    sourceFolderGroup?.classList.remove('is-drag-source-folder', 'is-exit-warning');
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true);
  };

  const onUp = (ev) => {
    if (pointerId != null && ev.pointerId !== pointerId) return;
    const exitedSourceFolder = Boolean(
      sourceFolderGroup &&
      sourceParentFolder &&
      isPointOutsideElementBounds(sourceFolderGroup, ev, 2)
    );
    cleanup();
    const sceneDropHit = isPointOverSceneSaveDrop(ev.clientX, ev.clientY);
    const hitEl = document.elementFromPoint(ev.clientX, ev.clientY);
    const rootHit = dom.outlinerRootDrop && !dom.outlinerRootDrop.hidden && hitEl?.closest?.('#outliner-root-drop');
    const rowHit = hitEl?.closest?.('.object-item');
    const targetNode = rowHit ? _rowToNode.get(rowHit) : null;
    const groupHit = hitEl?.closest?.('.outliner-folder-group');
    const groupFolder = groupHit ? _groupToFolder.get(groupHit) : null;
    const moving = _dragNode;
    clearDragState();

    if (!moving) return;
    if (sceneDropHit) {
      void openSaveMyThingModal(moving);
      return;
    }
    if (rootHit && moving.parent && moving.parent !== viewport.scene) {
      reparentObject(moving, viewport.scene, { keepWorld: true });
    } else if (targetNode && canDropOnto(moving, targetNode)) {
      _collapsedNodes.set(targetNode, false);
      reparentObject(moving, targetNode, { keepWorld: true });
    } else if (groupFolder && canDropOnto(moving, groupFolder)) {
      _collapsedNodes.set(groupFolder, false);
      reparentObject(moving, groupFolder, { keepWorld: true });
    } else if (exitedSourceFolder && sourceParentFolder && moving.parent === sourceParentFolder) {
      reparentObject(moving, sourceParentFolder.parent || viewport.scene, { keepWorld: true });
    }
  };

  const onCancel = (ev) => {
    if (pointerId != null && ev.pointerId !== pointerId) return;
    cleanup();
    clearDragState();
  };

  window.addEventListener('pointermove', onMove, { passive: false, capture: true });
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onCancel, true);
}

function getRootObjects() {
  if (!viewport.scene) return sceneStore.userObjects.slice();
  const roots = [];
  const seen = new Set();
  for (const ch of viewport.scene.children) {
    if (isInternalHelper(ch)) continue;
    if (sceneStore.userObjects.includes(ch) || userNodeSet.has(ch)) {
      roots.push(ch);
      seen.add(ch);
    }
  }
  for (const u of sceneStore.userObjects) {
    if (!u || seen.has(u)) continue;
    if (!u.parent || u.parent === viewport.scene) {
      roots.push(u);
      seen.add(u);
    }
  }
  return roots;
}

function startInlineRename(obj, nameSpan) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'object-rename-input';
  input.value = obj.name || `Objeto #${obj.id}`;
  prepareVirtualKeyboardInput(input);
  nameSpan.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  const commit = (save) => {
    if (done) return;
    done = true;
    if (save) {
      const next = input.value.trim();
      if (next) obj.name = next;
    }
    syncSelectedUI();
    syncAnimationUI();
    renderObjectList();
  };
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(true); }
    else if (e.key === 'Escape') { e.preventDefault(); commit(false); }
  });
  input.addEventListener('blur', () => commit(true));
}

export function renderObjectListIfDirty() {
  if (_outlinerDirty) {
    renderObjectList();
  }
}

export function renderObjectList() {
  if (!dom.objectList) return;
  if (dom.menuOutliner && dom.menuOutliner.hidden) {
    _outlinerDirty = true;
    return;
  }
  _outlinerDirty = false;
  dom.objectList.innerHTML = '';

  const roots = getRootObjects();
  if (!roots.length) {
    const li = document.createElement('li');
    li.className = 'helper-text';
    li.textContent = 'No hay objetos en la escena.';
    dom.objectList.appendChild(li);
    return;
  }

  const isMulti = sceneStore.selectedList.length > 1 || Boolean(viewport.gizmo?.multiSelectMode);
  const nonBoneMemo = new WeakMap();

  const appendNodeRow = (obj, depth, targetContainer = dom.objectList) => {
    const children = getVisibleChildren(obj);
    const expanded = isNodeExpanded(obj, children, nonBoneMemo);
    const isSel = obj === sceneStore.selected || sceneStore.selectedList.includes(obj);

    const isVisible = obj.isLight ? isLightEnabled(obj) : obj.visible !== false;
    const isFolderWrapper = Boolean(obj.isFolder);

    const li = document.createElement(isFolderWrapper ? 'div' : 'li');
    li.className =
      'object-item' +
      (depth > 0 ? ' is-child' : '') +
      (obj.isFolder ? ' is-folder' : '') +
      (isSel ? (isMulti ? ' is-multi' : ' is-selected') : '') +
      (!isVisible ? ' is-hidden-obj' : '');
    li.style.setProperty('--tree-depth', String(Math.min(8, depth)));
    li.draggable = false;
    _rowToNode.set(li, obj);

    if (children.length) {
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'outliner-toggle-btn';
      toggleBtn.title = expanded ? 'Contraer' : 'Expandir';
      toggleBtn.textContent = expanded ? '▾' : '▸';
      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        _collapsedNodes.set(obj, expanded);
        renderObjectList();
      });
      li.appendChild(toggleBtn);
    } else {
      const spacer = document.createElement('span');
      spacer.className = 'outliner-toggle-spacer';
      li.appendChild(spacer);
    }

    const dragHandle = document.createElement('span');
    dragHandle.className = 'outliner-drag-handle';
    dragHandle.title = 'Arrastra para emparentar, mover o guardar en Escena';
    dragHandle.textContent = '⋮⋮';
    dragHandle.addEventListener('click', (e) => e.stopPropagation());
    dragHandle.addEventListener('pointerdown', (e) => {
      if (e.button && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      beginPointerDrag(obj, li, e.pointerId, e.clientX, e.clientY);
    });

    const mainBtn = document.createElement('div');
    mainBtn.className = 'object-item-main';

    mainBtn.addEventListener('pointerdown', (e) => {
      if (e.button && e.button !== 0) return;
      const startX = e.clientX;
      const startY = e.clientY;
      const pid = e.pointerId;
      const isMouse = e.pointerType === 'mouse';
      let holdTimer = null;
      let primeTimer = null;

      const abortHold = () => {
        if (holdTimer) {
          clearTimeout(holdTimer);
          holdTimer = null;
        }
        if (primeTimer) {
          clearTimeout(primeTimer);
          primeTimer = null;
        }
        li.classList.remove('is-drag-primed');
        window.removeEventListener('pointermove', onWatchMove, true);
        window.removeEventListener('pointerup', abortHold, true);
        window.removeEventListener('pointercancel', abortHold, true);
      };

      const onWatchMove = (mv) => {
        if (mv.pointerId !== pid) return;
        const dist = Math.hypot(mv.clientX - startX, mv.clientY - startY);
        if (isMouse) {
          if (dist >= 5) {
            abortHold();
            _suppressNextClick = true;
            beginPointerDrag(obj, li, pid, mv.clientX, mv.clientY);
          }
          return;
        }
        if (dist > 8) {
          abortHold();
        }
      };

      if (!isMouse) {
        primeTimer = setTimeout(() => {
          primeTimer = null;
          li.classList.add('is-drag-primed');
        }, 90);
        holdTimer = setTimeout(() => {
          holdTimer = null;
          abortHold();
          _suppressNextClick = true;
          try { navigator.vibrate?.(15); } catch {}
          beginPointerDrag(obj, li, pid, startX, startY);
        }, 195);
      }

      window.addEventListener('pointermove', onWatchMove, true);
      window.addEventListener('pointerup', abortHold, true);
      window.addEventListener('pointercancel', abortHold, true);
    });

    const iconMeta = getOutlinerIconMeta(obj, Boolean(obj.isFolder && children.length && expanded));
    const dot = document.createElement('span');
    dot.className = `object-item-dot ${iconMeta.cls}`;
    dot.title = iconMeta.label;
    dot.innerHTML = iconMeta.svg;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'object-item-name';
    nameSpan.textContent = obj.name || (obj.isFolder ? `Carpeta #${obj.id}` : obj.isBone ? `Hueso #${obj.id}` : `Objeto #${obj.id}`);

    mainBtn.append(dot, nameSpan);
    mainBtn.addEventListener('click', () => {
      if (_suppressNextClick) {
        _suppressNextClick = false;
        return;
      }
      selectObject(obj);
    });

    const meta = document.createElement('span');
    meta.className = 'object-item-meta';

    if (obj.isCamera) {
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      const isViewing = cameraView.activeSceneCam === obj;
      jumpBtn.className = 'cam-jump-btn' + (isViewing ? ' is-active' : '');
      jumpBtn.textContent = isViewing ? 'Activa' : 'Ver';
      jumpBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (cameraView.activeSceneCam === obj) exitCameraView();
        else {
          selectObject(obj);
          enterCameraView(obj);
          closeAllPopovers();
        }
      });
      meta.appendChild(jumpBtn);
    }

    const eyeBtn = document.createElement('button');
    eyeBtn.type = 'button';
    eyeBtn.className = 'outliner-icon-btn';
    eyeBtn.title = isVisible ? 'Ocultar' : 'Mostrar';
    eyeBtn.innerHTML = makeEyeSvg(isVisible);
    eyeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (obj.isLight) {
        const wasEnabled = isLightEnabled(obj);
        const next = !wasEnabled;
        setLightVisibility(obj, next);
        if (next && !wasEnabled && lighting.shadowsEnabled && !hasAnyActiveShadowCaster()) {
          assignExclusiveShadowCaster(obj);
        }
        if (dom.dirEnabled) dom.dirEnabled.checked = !lighting.neutralMode && isStageSunActive();
        if (dom.dirShadows) dom.dirShadows.checked = Boolean(lighting.shadowsEnabled && lighting.dirLight?.castShadow);
        if (dom.pointShadows) dom.pointShadows.checked = Boolean(lighting.shadowsEnabled && lighting.pointLight?.castShadow);
        syncShadowResolutionUI();
        syncViewportContextMenu();
      } else {
        obj.visible = obj.visible === false;
      }
      if (viewport.scene) {
        SkeletonHelper.invalidateScene(viewport.scene, {
          gizmo: viewport.gizmo,
          picker: viewport.picker,
        });
      }
      renderObjectList();
      if (sceneStore.selected === obj) syncSelectedUI();
      recordAutoKeyframeIfNeeded([obj], { properties: ['visible'] });
    });
    meta.appendChild(eyeBtn);

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'outliner-icon-btn';
    renameBtn.title = 'Renombrar';
    renameBtn.innerHTML = PENCIL_SVG;
    renameBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      li.draggable = false;
      startInlineRename(obj, nameSpan);
    });
    meta.appendChild(renameBtn);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'outliner-icon-btn is-danger';
    delBtn.title = 'Eliminar';
    delBtn.innerHTML = TRASH_SVG;
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteSelected(obj);
    });
    meta.appendChild(delBtn);

    li.append(dragHandle, mainBtn, meta);

    // Drag & Drop HTML5 (escritorio cuando se arrastra desde el cuerpo de la fila)
    li.addEventListener('dragstart', (e) => {
      if (_pointerDragging || e.target?.closest?.('input, button, .outliner-drag-handle')) {
        e.preventDefault();
        return;
      }
      _dragNode = obj;
      _dragRow = li;
      li.classList.add('is-dragging');
      updateRootDropBar(true);
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('application/x-made3d-outliner-node', String(obj.id));
        e.dataTransfer.setData('text/plain', String(obj.id));
      }
    });
    li.addEventListener('dragend', () => clearDragState());
    li.addEventListener('dragenter', (e) => {
      if (!_dragNode) return;
      e.stopPropagation();
      if (canDropOnto(_dragNode, obj)) e.preventDefault();
    });
    li.addEventListener('dragover', (e) => {
      if (!_dragNode) return;
      e.stopPropagation();
      if (!canDropOnto(_dragNode, obj)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      setDropTargetHighlight(li);
    });
    li.addEventListener('dragleave', (e) => {
      if (_dragNode) e.stopPropagation();
      if (_dropTargetEl === li && !li.contains(e.relatedTarget)) {
        setDropTargetHighlight(null);
      }
    });
    li.addEventListener('drop', (e) => {
      if (!_dragNode) return;
      e.preventDefault();
      e.stopPropagation();
      const moving = _dragNode;
      clearDragState();
      if (moving && canDropOnto(moving, obj)) {
        _collapsedNodes.set(obj, false);
        reparentObject(moving, obj, { keepWorld: true });
      }
    });

    if (isFolderWrapper) {
      const folderGroup = document.createElement('li');
      folderGroup.className =
        'outliner-folder-group' +
        (isSel ? (isMulti ? ' is-multi' : ' is-selected') : '');
      folderGroup.dataset.folderId = String(obj.id ?? '');
      _groupToFolder.set(folderGroup, obj);
      _nodeToFolderGroup.set(obj, folderGroup);

      folderGroup.addEventListener('dragenter', (e) => {
        if (!_dragNode) return;
        e.stopPropagation();
        if (canDropOnto(_dragNode, obj)) e.preventDefault();
      });
      folderGroup.addEventListener('dragover', (e) => {
        if (!_dragNode || !canDropOnto(_dragNode, obj)) return;
        e.stopPropagation();
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        setDropTargetHighlight(folderGroup);
      });
      folderGroup.addEventListener('dragleave', (e) => {
        if (_dragNode) e.stopPropagation();
        if (_dropTargetEl === folderGroup && !folderGroup.contains(e.relatedTarget)) {
          setDropTargetHighlight(null);
        }
      });
      folderGroup.addEventListener('drop', (e) => {
        if (!_dragNode) return;
        e.preventDefault();
        e.stopPropagation();
        const moving = _dragNode;
        clearDragState();
        if (moving && canDropOnto(moving, obj)) {
          _collapsedNodes.set(obj, false);
          reparentObject(moving, obj, { keepWorld: true });
        }
      });

      folderGroup.appendChild(li);
      if (expanded) {
        const childList = document.createElement('ul');
        childList.className = 'outliner-folder-children';
        for (const ch of children) {
          appendNodeRow(ch, depth + 1, childList);
        }
        folderGroup.appendChild(childList);
      }
      targetContainer.appendChild(folderGroup);
      return;
    }

    targetContainer.appendChild(li);

    if (expanded) {
      for (const ch of children) {
        appendNodeRow(ch, depth + 1, targetContainer);
      }
    }
  };

  for (const root of roots) {
    appendNodeRow(root, 0, dom.objectList);
  }
}

export function bindOutlinerActions() {
  dom.btnOutlinerNewFolder?.addEventListener('click', () => {
    createFolder({
      groupSelected: sceneStore.selectedList.length > 1,
      recordHistory: true,
    });
  });

  if (dom.menuOutliner) {
    dom.menuOutliner.addEventListener('dragenter', (e) => {
      if (_dragNode) e.stopPropagation();
    });
    dom.menuOutliner.addEventListener('dragover', (e) => {
      if (_dragNode) e.stopPropagation();
    });
    dom.menuOutliner.addEventListener('drop', (e) => {
      if (_dragNode) {
        e.stopPropagation();
        e.preventDefault();
      }
    });
  }

  if (dom.outlinerRootDrop) {
    dom.outlinerRootDrop.addEventListener('dragenter', (e) => {
      if (!_dragNode) return;
      e.stopPropagation();
      if (_dragNode.parent && _dragNode.parent !== viewport.scene) e.preventDefault();
    });
    dom.outlinerRootDrop.addEventListener('dragover', (e) => {
      if (!_dragNode) return;
      e.stopPropagation();
      if (!_dragNode.parent || _dragNode.parent === viewport.scene) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      setDropTargetHighlight(dom.outlinerRootDrop);
    });
    dom.outlinerRootDrop.addEventListener('dragleave', (e) => {
      if (_dragNode) e.stopPropagation();
      if (_dropTargetEl === dom.outlinerRootDrop) setDropTargetHighlight(null);
    });
    dom.outlinerRootDrop.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const moving = _dragNode;
      clearDragState();
      if (moving && moving.parent && moving.parent !== viewport.scene) {
        reparentObject(moving, viewport.scene, { keepWorld: true });
      }
    });
  }

  dom.btnClearScene?.addEventListener('click', () => {
    const roots = getRootObjects();
    if (!roots.length) return;
    const prevSelected = sceneStore.selected;
    const removals = roots.map((u) => history.buildRemovalRecord(u));
    const sceneMeta = history.captureSceneMeta();
    clearUserObjects();
    const afterSceneMeta = history.captureSceneMeta();
    history.push({ type: 'delete', removals, prevSelected, sceneMeta, afterSceneMeta });
    setStatus('Escena limpiada (Ctrl+Z para deshacer).');
  });
}
