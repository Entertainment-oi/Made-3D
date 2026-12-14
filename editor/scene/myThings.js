import {
  Scene,
  PerspectiveCamera,
  AmbientLight,
  DirectionalLight,
  PointLight,
  SpotLight,
  Color,
  Mat4,
  Vec3,
  Geometry,
  PlaneGeometry,
  Object3D,
  Mesh,
  StandardMaterial,
  ParticleEmitter,
  Fog,
} from '../../made3d.module.js';
import {
  Bone,
  Skeleton,
  SkinnedMesh,
  SkeletonHelper,
  serializeIkRigData,
  deserializeIkRigData,
} from '../../src/modules/rigging.js';
import { syncMeshSubsurf, isUntouchedDefaultSubsurf } from '../../src/modules/modeling.js';
import { CameraHelper } from '../../src/modules/helpers.js';
import { Painter } from '../../src/modules/paint.js';
import {
  AnimationClip,
  VectorKeyframeTrack,
  QuaternionKeyframeTrack,
  NumberArrayKeyframeTrack,
  NumberKeyframeTrack,
  ColorKeyframeTrack,
  BooleanKeyframeTrack,
  ObjectKeyframeTrack,
} from '../../src/modules/animation.js';
import {
  viewport,
  sceneStore,
  markUserNode,
  getCameraMeta,
  setCameraMeta,
  timeline,
} from '../store.js';
import { setStatus } from '../dom.js';
import { selectObject } from '../viewport.js';
import { syncSceneClipListToStore, syncAnimationUI } from '../animationController.js';
import { registerUserObject } from './objects.js';
import { isInternalHelperNode } from '../project/serializer/buffers.js';
import {
  canvasToDataUrlAsync,
  textureToCanvas,
  textureImageToDataUrl,
  prewarmSceneTextureCache,
  serializeTexturePool,
  deserializeTextureEntry,
} from '../project/serializer/textures.js';
import {
  serializeEditableMesh,
  deserializeEditableMesh,
  serializeGeometry,
  deserializeGeometry,
} from '../project/serializer/geometry.js';
import { serializeMaterialPool, deserializeMaterialEntry } from '../project/serializer/materials.js';
import { exportShaderLibraryData, ensureShaderAssetForMaterial } from '../shader/shaderLibrary.js';
import { restoreMediaNodeRuntime } from '../media/videoRuntime.js';
import { restoreAudioMediaRuntime } from '../media/audioRuntime.js';
import { normalizeVideoSegments } from '../media/videoSegments.js';
import { getOrCreatePaintSpaceId } from '../paint/textureSpaces.js';
import {
  listMyThings,
  getMyThing,
  saveMyThing,
  renameMyThing,
  deleteMyThing,
} from '../myThingsStorage.js';

export { listMyThings, getMyThing, renameMyThing, deleteMyThing };

export const MY_THING_KIND_LABELS = {
  object: 'Objeto',
  folder: 'Carpeta',
  bone: 'Hueso',
  texture: 'Textura',
  light: 'Luz',
  camera: 'Cámara',
  particles: 'Partículas',
};

function isRenderableMeshNode(node) {
  if (!node || isInternalHelperNode(node)) return false;
  return Boolean(node.isMesh || node.isSkinnedMesh || node.isParticleEmitter);
}

function collectSubtreeStats(rootNode) {
  const stats = {
    totalNodes: 0,
    childCount: 0,
    meshCount: 0,
    boneCount: 0,
    lightCount: 0,
    cameraCount: 0,
    particleCount: 0,
    hasRenderableGeometry: false,
  };
  if (!rootNode) return stats;

  const walk = (node, isRoot) => {
    if (!node || isInternalHelperNode(node)) return;
    stats.totalNodes++;
    if (!isRoot) stats.childCount++;
    if (node.isMesh || node.isSkinnedMesh) {
      stats.meshCount++;
      stats.hasRenderableGeometry = true;
    }
    if (node.isParticleEmitter) {
      stats.particleCount++;
      stats.hasRenderableGeometry = true;
    }
    if (node.isBone) stats.boneCount++;
    if (node.isLight) stats.lightCount++;
    if (node.isCamera) stats.cameraCount++;
    if (Array.isArray(node.children)) {
      for (const ch of node.children) walk(ch, false);
    }
  };
  walk(rootNode, true);
  return stats;
}

export function describeOutlinerNodeForMyThings(node) {
  if (!node) {
    return {
      kind: 'object',
      kindLabel: 'Objeto',
      defaultName: 'Objeto',
      summary: 'Elemento',
      stats: collectSubtreeStats(null),
    };
  }
  const stats = collectSubtreeStats(node);
  let kind = 'object';
  let defaultName = node.name || `Objeto #${node.id || ''}`.trim();
  let summary = 'Objeto 3D';

  if (node.isFolder) {
    kind = 'folder';
    defaultName = node.name || `Carpeta #${node.id || ''}`.trim();
    if (stats.childCount === 0) summary = 'Carpeta vacía';
    else summary = `Carpeta · ${stats.childCount} elemento${stats.childCount === 1 ? '' : 's'}`;
  } else if (node.isBone) {
    kind = 'bone';
    defaultName = node.name || `Hueso #${node.id || ''}`.trim();
    summary = stats.boneCount > 1
      ? `Cadena de ${stats.boneCount} huesos`
      : 'Hueso de esqueleto';
  } else if (node.isLight) {
    kind = 'light';
    defaultName = node.name || 'Luz';
    summary = node.isDirectionalLight ? 'Luz direccional' : node.isSpotLight ? 'Luz focal' : 'Luz puntual';
  } else if (node.isCamera) {
    kind = 'camera';
    defaultName = node.name || 'Cámara';
    summary = 'Cámara de escena';
  } else if (node.isParticleEmitter) {
    kind = 'particles';
    defaultName = node.name || 'Partículas';
    summary = 'Emisor de partículas';
  } else if (node.isSkinnedMesh) {
    kind = 'object';
    defaultName = node.name || 'Personaje';
    summary = stats.boneCount > 0 ? `Malla con ${stats.boneCount} huesos` : 'Malla con piel';
  } else if (stats.childCount > 0) {
    summary = `Objeto · ${stats.childCount + 1} piezas`;
  }

  return {
    kind,
    kindLabel: MY_THING_KIND_LABELS[kind] || 'Objeto',
    defaultName,
    summary,
    stats,
  };
}

export function describeTextureForMyThings(tex) {
  const name = tex?.userData?.customName || tex?.name || 'Textura';
  const w = tex?.mipmaps?.[0]?.width || tex?.image?.naturalWidth || tex?.image?.width || tex?.width || 0;
  const h = tex?.mipmaps?.[0]?.height || tex?.image?.naturalHeight || tex?.image?.height || tex?.height || 0;
  const dims = w && h ? `${w}×${h}` : 'Imagen';
  const summary = tex?.userData?.sharedFolderAtlas ? `Textura Atlas · ${dims}` : `Textura · ${dims}`;
  return {
    kind: 'texture',
    kindLabel: 'Textura',
    defaultName: name,
    summary,
  };
}

function drawPreviewBackdrop(ctx, size, accentHex = '#f59e0b') {
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, '#181c26');
  grad.addColorStop(1, '#10131a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(255,255,255,0.045)';
  ctx.lineWidth = 1;
  const step = Math.max(16, Math.round(size / 6));
  for (let x = step; x < size; x += step) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, size);
    ctx.stroke();
  }
  for (let y = step; y < size; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(size, y + 0.5);
    ctx.stroke();
  }

  const rad = ctx.createRadialGradient(size * 0.5, size * 0.48, 4, size * 0.5, size * 0.48, size * 0.52);
  rad.addColorStop(0, `${accentHex}2a`);
  rad.addColorStop(1, 'transparent');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, size, size);
}

/**
 * Vista previa de hueso o cadena de huesos (solo se usa cuando no hay mallas visibles que mostrar).
 */
export function renderBoneChainPreviewDataUrl(rootNode, size = 160) {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = typeof cv?.getContext === 'function' ? cv.getContext('2d') : null;
  if (!ctx) return null;

  drawPreviewBackdrop(ctx, size, '#a78bfa');

  rootNode?.updateWorldMatrix?.(true, true);
  const rootWorld = new Vec3();
  if (rootNode?.matrixWorld) {
    rootWorld.setFromMatrixPosition(rootNode.matrixWorld);
  }

  const bones = [];
  const collectBones = (node) => {
    if (!node || isInternalHelperNode(node)) return;
    if (node.isBone) bones.push(node);
    if (Array.isArray(node.children)) {
      for (const ch of node.children) collectBones(ch);
    }
  };
  collectBones(rootNode);

  const segments = [];
  const joints = [];
  const pushPoint = (v) => {
    const relX = v.x - rootWorld.x;
    const relY = v.y - rootWorld.y;
    const relZ = v.z - rootWorld.z;
    // Proyección isométrica suave para mostrar altura y profundidad del hueso
    const px = relX * 0.88 + relZ * 0.46;
    const py = relY + relZ * 0.28 - relX * 0.14;
    joints.push({ x: px, y: py });
    return { x: px, y: py };
  };

  for (const b of bones) {
    const headVec = new Vec3();
    if (b.matrixWorld) headVec.setFromMatrixPosition(b.matrixWorld);
    const pHead = pushPoint(headVec);
    const childBones = (b.children || []).filter((c) => c && c.isBone);
    if (childBones.length > 0) {
      for (const cb of childBones) {
        const tailVec = new Vec3();
        if (cb.matrixWorld) tailVec.setFromMatrixPosition(cb.matrixWorld);
        const pTail = pushPoint(tailVec);
        segments.push([pHead, pTail]);
      }
    } else if (b.length && Math.abs(b.length) > 1e-4) {
      const tailVec = typeof b.getWorldTail === 'function' ? b.getWorldTail(new Vec3()) : new Vec3(headVec.x, headVec.y + b.length, headVec.z);
      const pTail = pushPoint(tailVec);
      segments.push([pHead, pTail]);
    }
  }

  ctx.save();
  if (segments.length > 0) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const pt of joints) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
    const spanX = Math.max(0.15, maxX - minX);
    const spanY = Math.max(0.15, maxY - minY);
    const pad = size * 0.22;
    const scale = Math.min((size - pad * 2) / spanX, (size - pad * 2) / spanY);
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const toScreen = (pt) => ({
      x: size * 0.5 + (pt.x - cx) * scale,
      y: size * 0.5 - (pt.y - cy) * scale,
    });

    for (const [a, b] of segments) {
      const sa = toScreen(a);
      const sb = toScreen(b);
      const dx = sb.x - sa.x;
      const dy = sb.y - sa.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const midT = 0.24;
      const mx = sa.x + dx * midT;
      const my = sa.y + dy * midT;
      const halfW = Math.max(4.5, Math.min(11, len * 0.14));

      ctx.beginPath();
      ctx.moveTo(sa.x, sa.y);
      ctx.lineTo(mx + nx * halfW, my + ny * halfW);
      ctx.lineTo(sb.x, sb.y);
      ctx.lineTo(mx - nx * halfW, my - ny * halfW);
      ctx.closePath();
      ctx.fillStyle = 'rgba(167, 139, 250, 0.34)';
      ctx.fill();
      ctx.strokeStyle = '#c4b5fd';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    for (const pt of joints) {
      const sp = toScreen(pt);
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = '#ede9fe';
      ctx.fill();
      ctx.strokeStyle = '#7c3aed';
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
  } else {
    // Hueso individual sin longitud: silueta clásica de hueso octaédrico centrado
    const cx = size * 0.5;
    const topY = size * 0.2;
    const botY = size * 0.8;
    const midY = size * 0.62;
    const w = size * 0.15;

    ctx.beginPath();
    ctx.moveTo(cx, topY);
    ctx.lineTo(cx + w, midY);
    ctx.lineTo(cx, botY);
    ctx.lineTo(cx - w, midY);
    ctx.closePath();
    ctx.fillStyle = 'rgba(167, 139, 250, 0.36)';
    ctx.fill();
    ctx.strokeStyle = '#c4b5fd';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    for (const jy of [botY, topY]) {
      ctx.beginPath();
      ctx.arc(cx, jy, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ede9fe';
      ctx.fill();
      ctx.strokeStyle = '#7c3aed';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  ctx.restore();

  try {
    return cv.toDataURL('image/png');
  } catch (_) {
    return null;
  }
}

export function renderFallbackKindPreviewDataUrl(nodeOrKind, size = 160) {
  if (typeof document === 'undefined') return null;
  if (nodeOrKind && typeof nodeOrKind === 'object') {
    const info = describeOutlinerNodeForMyThings(nodeOrKind);
    if (!info.stats.hasRenderableGeometry && (info.stats.boneCount > 0 || nodeOrKind.isBone)) {
      return renderBoneChainPreviewDataUrl(nodeOrKind, size);
    }
  }
  const kind = typeof nodeOrKind === 'string'
    ? nodeOrKind
    : describeOutlinerNodeForMyThings(nodeOrKind).kind;

  if (kind === 'bone') {
    return renderBoneChainPreviewDataUrl(typeof nodeOrKind === 'object' ? nodeOrKind : null, size);
  }

  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = typeof cv?.getContext === 'function' ? cv.getContext('2d') : null;
  if (!ctx) return null;

  const accentMap = {
    folder: '#fbbf24',
    light: '#fde047',
    camera: '#38bdf8',
    particles: '#fb923c',
    texture: '#34d399',
    object: '#f59e0b',
  };
  const accent = accentMap[kind] || '#f59e0b';
  drawPreviewBackdrop(ctx, size, accent);

  const c = size * 0.5;
  ctx.save();
  ctx.strokeStyle = accent;
  ctx.fillStyle = `${accent}36`;
  ctx.lineWidth = 2.6;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (kind === 'folder') {
    ctx.beginPath();
    ctx.moveTo(c - 34, c - 22);
    ctx.lineTo(c - 10, c - 22);
    ctx.lineTo(c - 2, c - 13);
    ctx.lineTo(c + 34, c - 13);
    ctx.lineTo(c + 34, c + 26);
    ctx.lineTo(c - 34, c + 26);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (kind === 'camera') {
    ctx.beginPath();
    ctx.roundRect?.(c - 34, c - 18, 46, 36, 6);
    if (!ctx.roundRect) ctx.rect(c - 34, c - 18, 46, 36);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(c + 12, c - 8);
    ctx.lineTo(c + 34, c - 18);
    ctx.lineTo(c + 34, c + 18);
    ctx.lineTo(c + 12, c + 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (kind === 'light') {
    ctx.beginPath();
    ctx.arc(c, c, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(c + Math.cos(a) * 23, c + Math.sin(a) * 23);
      ctx.lineTo(c + Math.cos(a) * 33, c + Math.sin(a) * 33);
      ctx.stroke();
    }
  } else if (kind === 'particles') {
    const dots = [
      [-18, -14, 6], [14, -20, 4.5], [22, 6, 7], [-12, 18, 5], [2, -2, 8],
    ];
    for (const [dx, dy, r] of dots) {
      ctx.beginPath();
      ctx.arc(c + dx, c + dy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else {
    // Cubo isométrico limpio
    ctx.beginPath();
    ctx.moveTo(c, c - 34);
    ctx.lineTo(c + 30, c - 17);
    ctx.lineTo(c + 30, c + 17);
    ctx.lineTo(c, c + 34);
    ctx.lineTo(c - 30, c + 17);
    ctx.lineTo(c - 30, c - 17);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(c - 30, c - 17);
    ctx.lineTo(c, c);
    ctx.lineTo(c + 30, c - 17);
    ctx.moveTo(c, c);
    ctx.lineTo(c, c + 34);
    ctx.stroke();
  }
  ctx.restore();

  try {
    return cv.toDataURL('image/png');
  } catch (_) {
    return null;
  }
}

function collectSelectedShaderLibrary(materials) {
  const usedIds = new Set();
  for (const m of materials || []) {
    if (m?.shaderId) usedIds.add(String(m.shaderId));
  }
  if (!usedIds.size) return null;
  const full = exportShaderLibraryData();
  if (!full || !Array.isArray(full.shaders)) return null;
  const filtered = full.shaders.filter((s) => s && usedIds.has(String(s.id)));
  if (!filtered.length) return null;
  return {
    shaderCounter: full.shaderCounter || filtered.length,
    shaders: filtered,
  };
}

function restoreReferencedShaders(shaderLib) {
  if (!shaderLib || !Array.isArray(shaderLib.shaders)) return;
  if (!Array.isArray(sceneStore.shaders)) sceneStore.shaders = [];
  for (const raw of shaderLib.shaders) {
    if (!raw || !raw.id) continue;
    const exists = sceneStore.shaders.some((s) => s && s.id === raw.id);
    if (!exists) {
      sceneStore.shaders.push(JSON.parse(JSON.stringify(raw)));
    }
  }
  sceneStore.shaderCounter = Math.max(sceneStore.shaderCounter || 0, Number(shaderLib.shaderCounter) || sceneStore.shaders.length);
}

const RESERVED_USERDATA_KEYS = new Set([
  'ikRig',
  'imageMedia',
  'videoMedia',
  'audioMedia',
  'paintSpaceId',
  'rigType',
  'ikId',
  'ikRole',
  'ikSide',
  'ikChainId',
  'ikColor',
  'enabled',
]);

function cloneJsonSafeValue(value, depth = 0, seen = null) {
  if (depth > 8) return undefined;
  if (value === null) return null;
  const t = typeof value;
  if (t === 'string' || t === 'boolean') return value;
  if (t === 'number') return Number.isFinite(value) ? value : null;
  if (t === 'undefined' || t === 'function' || t === 'symbol') return undefined;
  if (t !== 'object') return undefined;

  if (
    value.isObject3D ||
    value.isTexture ||
    value.isMaterial ||
    value.isGeometry ||
    typeof value.nodeType === 'number' ||
    typeof value.play === 'function'
  ) {
    return undefined;
  }

  const visited = seen || new WeakSet();
  if (visited.has(value)) return undefined;
  visited.add(value);

  if (Array.isArray(value)) {
    const arr = [];
    for (let i = 0; i < value.length; i++) {
      const cloned = cloneJsonSafeValue(value[i], depth + 1, visited);
      arr.push(cloned === undefined ? null : cloned);
    }
    return arr;
  }

  if (ArrayBuffer.isView(value)) {
    return Array.from(value);
  }

  const proto = Object.getPrototypeOf(value);
  if (proto && proto !== Object.prototype && proto !== null) {
    return undefined;
  }

  const out = {};
  for (const [k, v] of Object.entries(value)) {
    const cloned = cloneJsonSafeValue(v, depth + 1, visited);
    if (cloned !== undefined) out[k] = cloned;
  }
  return out;
}

function extractCustomUserData(userData) {
  if (!userData || typeof userData !== 'object') return null;
  const custom = {};
  let hasKeys = false;
  for (const [k, v] of Object.entries(userData)) {
    if (RESERVED_USERDATA_KEYS.has(k)) continue;
    const cloned = cloneJsonSafeValue(v, 0);
    if (cloned !== undefined) {
      custom[k] = cloned;
      hasKeys = true;
    }
  }
  return hasKeys ? custom : null;
}

export async function serializeNodeSubtreePayload(rootNode) {
  if (!rootNode) return null;
  const preSpaceIds = new Set();
  const collectPreSpaces = (node) => {
    if (!node || isInternalHelperNode(node)) return;
    if (node.userData?.paintSpaceId) preSpaceIds.add(String(node.userData.paintSpaceId));
    if (Array.isArray(node.children)) {
      for (const ch of node.children) collectPreSpaces(ch);
    }
  };
  collectPreSpaces(rootNode);
  const matchingPaintTex = (Array.isArray(sceneStore.paintTextures) ? sceneStore.paintTextures : []).filter(
    (tex) => tex && tex.isTexture && tex.userData?.paintSpaceId && preSpaceIds.has(String(tex.userData.paintSpaceId))
  );
  const prewarmObjects = [rootNode];
  if (matchingPaintTex.length) {
    prewarmObjects.push({
      traverse(fn) {
        for (const t of matchingPaintTex) fn({ material: { map: t } });
      },
    });
  }
  try {
    await prewarmSceneTextureCache({
      sceneStore: {
        userObjects: prewarmObjects,
        animations: timeline ? timeline.getAllClips(sceneStore.animations) : (sceneStore.animations || []),
      },
      timeline,
      viewport,
    });
  } catch (_) {}

  const uidMap = new WeakMap();
  let nextUid = 1;
  const getUid = (node) => {
    if (!node) return null;
    if (node === viewport.scene) return '__SCENE__';
    let uid = uidMap.get(node);
    if (!uid) {
      uid = `n${nextUid++}`;
      uidMap.set(node, uid);
    }
    return uid;
  };

  const assignRecursive = (node) => {
    if (!node || isInternalHelperNode(node)) return;
    getUid(node);
    if (Array.isArray(node.children)) {
      for (const ch of node.children) assignRecursive(ch);
    }
  };
  assignRecursive(rootNode);

  const textures = [];
  const texMap = new WeakMap();
  const materials = [];
  const matMap = new WeakMap();
  const usedSpaceIds = new Set();

  const serializeNode = (node, isRoot = false) => {
    if (!node || isInternalHelperNode(node)) return null;
    const uid = getUid(node);
    const out = {
      uid,
      kind: node.isSkinnedMesh
        ? 'skinnedMesh'
        : node.isParticleEmitter
        ? 'particleEmitter'
        : node.isMesh
        ? 'mesh'
        : node.isBone
        ? 'bone'
        : node.isCamera
        ? 'camera'
        : node.isDirectionalLight
        ? 'dirLight'
        : node.isSpotLight
        ? 'spotLight'
        : node.isPointLight
        ? 'pointLight'
        : 'group',
      name: node.name || '',
      visible: node.isLight && node.userData?.enabled !== undefined
        ? Boolean(node.userData.enabled)
        : node.visible !== false,
      castShadow: Boolean(node.castShadow),
      receiveShadow: node.receiveShadow !== false,
      pickable: node.pickable !== false,
      exportable: node.exportable !== false,
      outline: node.outline !== false,
      isFolder: Boolean(node.isFolder),
      isGroup: Boolean(node.isGroup),
      selectChildrenAsGroup: node.selectChildrenAsGroup !== false,
      isSpinning: Boolean(sceneStore.spinObjects?.has(node)),
      position: [node.position.x, node.position.y, node.position.z],
      pivot: node.pivot ? [node.pivot.x, node.pivot.y, node.pivot.z] : [0, 0, 0],
      rotationOrder: node.rotation?.order || 'XYZ',
      quaternion: [node.quaternion.x, node.quaternion.y, node.quaternion.z, node.quaternion.w],
      scale: [node.scale.x, node.scale.y, node.scale.z],
      children: [],
    };

    if (out.kind === 'bone') {
      out.length = node.length || 0;
      if (node.userData && node.userData.rigType === 'ik') {
        out.ikMeta = {
          rigType: 'ik',
          ikId: node.userData.ikId || null,
          ikRole: node.userData.ikRole || null,
          ikSide: node.userData.ikSide || null,
          ikChainId: node.userData.ikChainId || null,
          ikColor: node.userData.ikColor || null,
        };
      }
    } else if (out.kind === 'camera') {
      const meta = getCameraMeta(node);
      out.fov = node.fov ?? 50;
      out.near = node.near ?? 0.1;
      out.far = node.far ?? 400;
      out.renderWidth = node.renderWidth || 1920;
      out.renderHeight = node.renderHeight || 1080;
      out.showThirds = meta?.showThirds !== false;
      out.includeGrid = Boolean(meta?.includeGrid);
    } else if (out.kind === 'dirLight') {
      out.color = node.color ? node.color.getHex() : 0xfff5e4;
      out.intensity = node.intensity ?? 1.1;
      out.target = node.target ? [node.target.x, node.target.y, node.target.z] : [0, -1, 0];
      out.shadow = {
        mapSize: node.shadow?.mapSize ?? 1024,
        bias: node.shadow?.bias ?? 0.002,
        radius: node.shadow?.radius ?? 1.25,
        autoQuality: Boolean(node.shadow?.autoQuality),
      };
    } else if (out.kind === 'pointLight') {
      out.color = node.color ? node.color.getHex() : 0xffe4b5;
      out.intensity = node.intensity ?? 8;
      out.distance = node.distance ?? 10;
      out.decay = node.decay ?? 2;
      out.shadow = {
        mapSize: node.shadow?.mapSize ?? 1024,
        bias: node.shadow?.bias ?? 0.002,
        radius: node.shadow?.radius ?? 1.25,
        autoQuality: node.shadow?.autoQuality !== false,
      };
    } else if (out.kind === 'spotLight') {
      out.color = node.color ? node.color.getHex() : 0xfff1d6;
      out.intensity = node.intensity ?? 14;
      out.distance = node.distance ?? 18;
      out.angle = node.angle ?? Math.PI / 6;
      out.penumbra = node.penumbra ?? 0.3;
      out.decay = node.decay ?? 2;
      out.shadow = {
        mapSize: node.shadow?.mapSize ?? 1024,
        bias: node.shadow?.bias ?? 0.002,
        radius: node.shadow?.radius ?? 1.25,
        autoQuality: node.shadow?.autoQuality !== false,
      };
    } else if (out.kind === 'mesh' || out.kind === 'skinnedMesh') {
      const omitUntouchedSubsurf = isUntouchedDefaultSubsurf(node);
      const hasExtraGeoData = Boolean(
        node.geometry?.isTextGeometry ||
          node.geometry?._customUnwrappedUvs ||
          node.material?.map?.userData?.isPaintTexture ||
          node.geometry?.attributes?.color ||
          (node.geometry?.morphAttributes &&
            Object.values(node.geometry.morphAttributes).some((list) => Array.isArray(list) && list.length > 0))
      );
      const hasAuthoritativeBase =
        !omitUntouchedSubsurf &&
        out.kind === 'mesh' &&
        Boolean(node._subsurf?.baseMesh) &&
        !node._subsurfDirtyFromGeometry &&
        !node.geometry?._modifiedBySculpt &&
        !hasExtraGeoData;
      out.geometry = hasAuthoritativeBase
        ? null
        : serializeGeometry(node.geometry, { binaryTypedArrays: false });
      out.material = serializeMaterialPool(materials, matMap, textures, texMap, node.material);
      if (node._subsurf && !omitUntouchedSubsurf) {
        out.subsurf = {
          level: node._subsurf.level | 0,
          smoothness: node._subsurf.smoothness ?? 1,
          smoothShading: node._subsurf.smoothShading !== false,
          showCage: node._subsurf.showCage !== false,
          alwaysShowCage: Boolean(node._subsurf.alwaysShowCage),
          baseMesh: node._subsurf.baseMesh
            ? serializeEditableMesh(node._subsurf.baseMesh, { binaryTypedArrays: false })
            : null,
        };
      }
      if (out.kind === 'skinnedMesh' && node.skeleton) {
        const boneUids = node.skeleton.bones.map((b) => uidMap.get(b) || null);
        if (boneUids.every(Boolean)) {
          out.gpuSkinning = node.gpuSkinning !== false;
          out.skeleton = {
            boneUids,
            boneInverses: node.skeleton.boneInverses.map((m) => Array.from(m.elements)),
            autoInverses: Boolean(node.skeleton.autoInverses),
            bindMatrix: node.bindMatrix ? Array.from(node.bindMatrix.elements) : null,
          };
        }
      }
    } else if (out.kind === 'particleEmitter') {
      out.particle = typeof node.toData === 'function' ? node.toData() : {};
      out.usesDefaultMaterial = Boolean(node.material?.userData?.isParticleDefaultMaterial);
      if (!out.usesDefaultMaterial && node.material) {
        out.material = serializeMaterialPool(materials, matMap, textures, texMap, node.material);
      }
    }

    if (node.userData?.paintSpaceId) {
      out.paintSpaceId = String(node.userData.paintSpaceId);
      usedSpaceIds.add(out.paintSpaceId);
    }
    if (node.userData?.primitiveType) {
      out.primitiveType = String(node.userData.primitiveType);
    }
    if (
      node.isMesh &&
      Array.isArray(node.geometry?.morphAttributes?.position) &&
      node.geometry.morphAttributes.position.length > 0
    ) {
      const mCount = node.geometry.morphAttributes.position.length;
      const mNames = new Array(mCount);
      for (const [k, v] of Object.entries(node.morphTargetDictionary || {})) {
        const i = Number(v);
        if (Number.isInteger(i) && i >= 0 && i < mCount) mNames[i] = k;
      }
      for (let i = 0; i < mCount; i++) {
        if (!mNames[i]) mNames[i] = `Forma ${i + 1}`;
      }
      out.morphTargetNames = mNames;
      out.morphTargetInfluences = Array.isArray(node.morphTargetInfluences)
        ? node.morphTargetInfluences.slice(0, mCount)
        : new Array(mCount).fill(0);
    }
    if (node.userData && node.userData.ikRig) {
      const serIk = serializeIkRigData(node.userData.ikRig, getUid);
      if (serIk) out.ikRig = serIk;
    }
    if (node.userData?.imageMedia) {
      const im = node.userData.imageMedia;
      out.imageMedia = {
        ...im,
        chroma: im.chroma ? { ...im.chroma } : null,
        opacity: node.material?.opacity ?? im.opacity ?? 1,
      };
    }
    if (node.userData?.videoMedia) {
      const vm = node.userData.videoMedia;
      out.videoMedia = {
        ...vm,
        chroma: vm.chroma ? { ...vm.chroma } : null,
        opacity: node.material?.opacity ?? vm.opacity ?? 1,
        segments: Array.isArray(vm.segments) ? vm.segments.map((s) => ({ ...s })) : [],
      };
    }
    if (node.userData?.audioMedia) {
      const am = node.userData.audioMedia;
      out.isAudio = true;
      out.audioMedia = {
        ...am,
        peaks: Array.isArray(am.peaks) ? am.peaks.slice() : [],
        segments: Array.isArray(am.segments) ? am.segments.map((s) => ({ ...s })) : [],
      };
    }

    const customUserData = extractCustomUserData(node.userData);
    if (customUserData) {
      out.customUserData = customUserData;
    }

    if (Array.isArray(node.children)) {
      for (const ch of node.children) {
        const ser = serializeNode(ch, false);
        if (ser) out.children.push(ser);
      }
    }
    return out;
  };

  const rootSerialized = serializeNode(rootNode, true);
  if (!rootSerialized) return null;

  const textureSpaces = {};
  for (const sid of usedSpaceIds) {
    const sp = sceneStore.textureSpaces?.[sid];
    if (!sp) continue;
    textureSpaces[sid] = {
      folderCounter: Number(sp.folderCounter) || 0,
      folders: Array.isArray(sp.folders)
        ? sp.folders.map((f) => ({
            id: String(f.id),
            name: String(f.name || 'Carpeta'),
            collapsed: Boolean(f.collapsed),
          }))
        : [],
    };
  }

  const paintTextureEntries = [];
  for (const tex of Array.isArray(sceneStore.paintTextures) ? sceneStore.paintTextures : []) {
    if (!tex || !tex.isTexture) continue;
    const sid = tex.userData?.paintSpaceId ? String(tex.userData.paintSpaceId) : '';
    if (!sid || !usedSpaceIds.has(sid)) continue;
    const idx = serializeTexturePool(textures, texMap, tex);
    if (idx != null && !paintTextureEntries.includes(idx)) {
      paintTextureEntries.push(idx);
    }
  }

  const allClips = timeline
    ? timeline.getAllClips(sceneStore.animations)
    : (Array.isArray(sceneStore.animations) ? sceneStore.animations : []);
  const clips = [];
  for (const clip of allClips) {
    if (!clip) continue;
    const owner = timeline?.getClipOwner?.(clip) || null;
    const ownerInSubtree = Boolean(owner && uidMap.has(owner));
    const subtreeTracks = (clip.tracks || []).filter((tr) => {
      if (!tr) return false;
      if (tr.target && uidMap.has(tr.target)) return true;
      if (tr.isObjectTrack && Array.isArray(tr.values)) {
        return tr.values.some((v) => v?.isObject3D && uidMap.has(v));
      }
      return false;
    });
    if (!ownerInSubtree && !subtreeTracks.length) continue;

    const serializedTracks = subtreeTracks.map((tr) => {
      let trackType = 'vector';
      if (tr.isQuaternionTrack || tr.property === 'quaternion') trackType = 'quaternion';
      else if (tr.isColorTrack) trackType = 'color';
      else if (tr.isBooleanTrack) trackType = 'boolean';
      else if (tr.isObjectTrack) trackType = 'object';
      else if (tr.valueSize === 1) trackType = 'number';
      else if (tr.valueSize && tr.valueSize !== 3) trackType = 'numberArray';

      let valuesOut = null;
      if (trackType === 'object') {
        valuesOut = (tr.values || []).map((v) => {
          if (!v) return null;
          if (v.isObject3D) return uidMap.has(v) ? { ref: 'node', uid: getUid(v) } : null;
          if (v.isTexture) return { ref: 'texture', idx: serializeTexturePool(textures, texMap, v) };
          return null;
        });
      } else {
        valuesOut = Array.from(tr.values || []);
      }

      return {
        trackType,
        name: tr.name || '',
        property: tr.property || null,
        targetUid: tr.target && uidMap.has(tr.target) ? getUid(tr.target) : null,
        interpolation: tr.interpolation || 'linear',
        valueSize: tr.valueSize || 3,
        times: Array.from(tr.times || []),
        values: valuesOut,
      };
    });

    if (!serializedTracks.length && !ownerInSubtree) continue;
    clips.push({
      name: clip.name || 'Animación',
      duration: clip.duration ?? 3.0,
      ownerUid: ownerInSubtree ? getUid(owner) : rootSerialized.uid,
      tracks: serializedTracks,
    });
  }

  return {
    type: 'sceneNodes',
    version: 2,
    textures,
    paintTextureEntries,
    materials,
    shaderLibrary: collectSelectedShaderLibrary(materials),
    textureSpaces,
    clips,
    nodes: [rootSerialized],
  };
}

async function buildNodesFromPayload(payload, { targetScene = null, registerInScene = true } = {}) {
  if (!payload || payload.type !== 'sceneNodes' || !Array.isArray(payload.nodes)) return [];

  restoreReferencedShaders(payload.shaderLibrary || null);

  const textures = [];
  for (const tEntry of payload.textures || []) {
    textures.push(await deserializeTextureEntry(tEntry));
  }
  const materials = (payload.materials || []).map((mEntry) => {
    const mat = deserializeMaterialEntry(mEntry, textures);
    if (mat?.isNodeShaderMaterial) {
      ensureShaderAssetForMaterial(mat);
    }
    return mat;
  });

  const resolveMaterial = (matRef) => {
    if (matRef == null) return new StandardMaterial({ color: 0x4f86f7 });
    if (typeof matRef === 'object' && matRef.isArray) {
      return matRef.items.map((idx) => materials[idx] || new StandardMaterial({ color: 0x4f86f7 }));
    }
    return materials[matRef] || new StandardMaterial({ color: 0x4f86f7 });
  };

  const uidToNode = new Map();
  const skinnedBindings = [];
  const ikRigRestores = [];
  const mediaRestores = [];

  const buildNode = async (nd) => {
    if (!nd) return null;
    let obj;
    if (nd.kind === 'mesh' || nd.kind === 'skinnedMesh') {
      const geo = nd.geometry ? await deserializeGeometry(nd.geometry) : null;
      const mat = resolveMaterial(nd.material);
      obj = nd.kind === 'skinnedMesh' ? new SkinnedMesh(geo, mat) : new Mesh(geo, mat);
      if (nd.subsurf) {
        const baseMesh = nd.subsurf.baseMesh ? deserializeEditableMesh(nd.subsurf.baseMesh) : null;
        obj._subsurf = {
          level: nd.subsurf.level | 0,
          smoothness: nd.subsurf.smoothness ?? 1,
          smoothShading: nd.subsurf.smoothShading !== false,
          showCage: nd.subsurf.showCage !== false,
          alwaysShowCage: Boolean(nd.subsurf.alwaysShowCage),
          baseMesh,
        };
        obj._subsurfDirtyFromGeometry = false;
        if (baseMesh && !geo) syncMeshSubsurf(obj);
      }
      if (!obj.geometry) obj.geometry = new Geometry();
      if (nd.kind === 'skinnedMesh' && nd.skeleton) {
        obj.gpuSkinning = nd.gpuSkinning !== false;
        skinnedBindings.push({ mesh: obj, skeletonData: nd.skeleton });
      }
    } else if (nd.kind === 'bone') {
      obj = new Bone();
      obj.length = nd.length || 0;
      if (nd.ikMeta && nd.ikMeta.rigType === 'ik') {
        if (!obj.userData) obj.userData = {};
        obj.userData.rigType = 'ik';
        if (nd.ikMeta.ikId) obj.userData.ikId = nd.ikMeta.ikId;
        if (nd.ikMeta.ikRole) obj.userData.ikRole = nd.ikMeta.ikRole;
        if (nd.ikMeta.ikSide) obj.userData.ikSide = nd.ikMeta.ikSide;
        if (nd.ikMeta.ikChainId) obj.userData.ikChainId = nd.ikMeta.ikChainId;
        if (nd.ikMeta.ikColor) obj.userData.ikColor = nd.ikMeta.ikColor;
      }
    } else if (nd.kind === 'camera') {
      obj = new PerspectiveCamera(nd.fov ?? 50, (nd.renderWidth || 1920) / (nd.renderHeight || 1080), nd.near ?? 0.1, nd.far ?? 400);
      obj.renderWidth = nd.renderWidth || 1920;
      obj.renderHeight = nd.renderHeight || 1080;
      obj.updateProjection();
      if (registerInScene) {
        const helper = new CameraHelper(obj);
        obj.add(helper);
        setCameraMeta(obj, {
          showThirds: nd.showThirds !== false,
          includeGrid: Boolean(nd.includeGrid),
          helper,
        });
      }
    } else if (nd.kind === 'dirLight') {
      obj = new DirectionalLight(nd.color ?? 0xfff5e4, nd.intensity ?? 1.1);
      if (nd.target) obj.target.set(nd.target[0], nd.target[1], nd.target[2]);
      if (nd.shadow && obj.shadow) {
        obj.shadow.mapSize = nd.shadow.mapSize ?? 1024;
        obj.shadow.bias = nd.shadow.bias ?? 0.002;
        obj.shadow.radius = nd.shadow.radius ?? 1.25;
        obj.shadow.autoQuality = Boolean(nd.shadow.autoQuality);
      }
    } else if (nd.kind === 'pointLight') {
      obj = new PointLight(nd.color ?? 0xffe4b5, nd.intensity ?? 8, nd.distance ?? 10, nd.decay ?? 2);
      if (nd.shadow && obj.shadow) {
        obj.shadow.mapSize = nd.shadow.mapSize ?? 1024;
        obj.shadow.bias = nd.shadow.bias ?? 0.002;
        obj.shadow.radius = nd.shadow.radius ?? 1.25;
        obj.shadow.autoQuality = nd.shadow.autoQuality !== false;
      }
    } else if (nd.kind === 'spotLight') {
      obj = new SpotLight(nd.color ?? 0xfff1d6, nd.intensity ?? 14, nd.distance ?? 18, nd.angle ?? Math.PI / 6, nd.penumbra ?? 0.3, nd.decay ?? 2);
      if (nd.shadow && obj.shadow) {
        obj.shadow.mapSize = nd.shadow.mapSize ?? 1024;
        obj.shadow.bias = nd.shadow.bias ?? 0.002;
        obj.shadow.radius = nd.shadow.radius ?? 1.25;
        obj.shadow.autoQuality = nd.shadow.autoQuality !== false;
      }
    } else if (nd.kind === 'particleEmitter') {
      const customMat = !nd.usesDefaultMaterial && nd.material != null ? resolveMaterial(nd.material) : null;
      obj = new ParticleEmitter({
        ...(nd.particle || {}),
        name: nd.name || 'Partículas',
        material: customMat,
        prewarm: false,
      });
      obj.syncShapeAndMaterial();
      if (obj.enabled) obj.prewarmSimulation?.();
    } else {
      obj = new Object3D();
    }

    obj.name = nd.name || '';
    obj.visible = nd.visible !== false;
    if (obj.isLight) {
      if (!obj.userData) obj.userData = {};
      obj.userData.enabled = obj.visible;
    }
    obj.castShadow = Boolean(nd.castShadow);
    obj.receiveShadow = nd.receiveShadow !== false;
    obj.pickable = nd.pickable !== false;
    obj.exportable = nd.exportable !== false;
    obj.outline = nd.outline !== false;
    obj.isFolder = Boolean(nd.isFolder);
    obj.isGroup = Boolean(nd.isGroup);
    obj.selectChildrenAsGroup = nd.selectChildrenAsGroup !== false;
    if (nd.rotationOrder && obj.rotation) obj.rotation.order = nd.rotationOrder;
    if (nd.position) obj.position.set(nd.position[0], nd.position[1], nd.position[2]);
    if (nd.pivot && obj.pivot) obj.pivot.set(nd.pivot[0], nd.pivot[1], nd.pivot[2]);
    if (nd.quaternion) obj.quaternion.set(nd.quaternion[0], nd.quaternion[1], nd.quaternion[2], nd.quaternion[3]);
    if (nd.scale) obj.scale.set(nd.scale[0], nd.scale[1], nd.scale[2]);
    if (nd.customUserData && typeof nd.customUserData === 'object') {
      if (!obj.userData) obj.userData = {};
      const clonedCustom = cloneJsonSafeValue(nd.customUserData, 0);
      if (clonedCustom && typeof clonedCustom === 'object') {
        Object.assign(obj.userData, clonedCustom);
      }
    }
    if (nd.uid) uidToNode.set(nd.uid, obj);

    if (registerInScene) {
      markUserNode(obj);
      if (nd.isSpinning) sceneStore.spinObjects.add(obj);
      if (nd.paintSpaceId) {
        if (!obj.userData) obj.userData = {};
        obj.userData.paintSpaceId = String(nd.paintSpaceId);
      }
      if (nd.primitiveType) {
        if (!obj.userData) obj.userData = {};
        obj.userData.primitiveType = String(nd.primitiveType);
      }
      if (
        obj.isMesh &&
        Array.isArray(nd.morphTargetNames) &&
        Array.isArray(obj.geometry?.morphAttributes?.position) &&
        obj.geometry.morphAttributes.position.length > 0
      ) {
        const dict = {};
        nd.morphTargetNames.forEach((name, idx) => {
          if (idx < obj.geometry.morphAttributes.position.length) {
            dict[String(name || `Forma ${idx + 1}`)] = idx;
          }
        });
        obj.morphTargetDictionary = dict;
        obj.morphTargetInfluences = obj.geometry.morphAttributes.position.map((_, idx) =>
          Number.isFinite(nd.morphTargetInfluences?.[idx]) ? nd.morphTargetInfluences[idx] : 0
        );
      }
      if (nd.ikRig) ikRigRestores.push({ node: obj, rawIkRig: nd.ikRig });
      if (nd.imageMedia) {
        if (!obj.userData) obj.userData = {};
        obj.userData.imageMedia = { ...nd.imageMedia, chroma: nd.imageMedia.chroma ? { ...nd.imageMedia.chroma } : undefined };
        mediaRestores.push(obj);
      }
      if (nd.videoMedia) {
        if (!obj.userData) obj.userData = {};
        const segs = normalizeVideoSegments(nd.videoMedia.segments || [], nd.videoMedia.duration);
        obj.userData.videoMedia = {
          ...nd.videoMedia,
          chroma: nd.videoMedia.chroma ? { ...nd.videoMedia.chroma } : undefined,
          segments: segs,
          selectedSegmentId: segs[0]?.id || null,
        };
        mediaRestores.push(obj);
      }
      if (nd.audioMedia) {
        if (!obj.userData) obj.userData = {};
        const segs = normalizeVideoSegments(nd.audioMedia.segments || [], nd.audioMedia.duration);
        obj.isAudio = true;
        obj.pickable = false;
        obj.exportable = false;
        obj.outline = false;
        obj.userData.audioMedia = {
          ...nd.audioMedia,
          peaks: Array.isArray(nd.audioMedia.peaks) ? nd.audioMedia.peaks.slice() : [],
          segments: segs,
          selectedSegmentId: segs[0]?.id || null,
        };
        mediaRestores.push(obj);
      }
    }

    for (const ch of nd.children || []) {
      const childObj = await buildNode(ch);
      if (childObj) obj.add(childObj);
    }
    return obj;
  };

  const builtRoots = [];
  for (const nd of payload.nodes) {
    const rootObj = await buildNode(nd);
    if (rootObj) {
      targetScene?.add(rootObj);
      builtRoots.push(rootObj);
    }
  }

  targetScene?.updateMatrixWorld?.(true);
  for (const { mesh, skeletonData } of skinnedBindings) {
    const bones = (skeletonData.boneUids || []).map((uid) => uidToNode.get(uid) || null).filter(Boolean);
    if (!bones.length) continue;
    const hasSavedInverses =
      Array.isArray(skeletonData.boneInverses) &&
      skeletonData.boneInverses.length === bones.length;
    const inverses = hasSavedInverses
      ? skeletonData.boneInverses.map((arr) => {
          const m = new Mat4();
          if (Array.isArray(arr) && arr.length === 16) m.elements.set(arr);
          return m;
        })
      : null;
    const sk = new Skeleton(bones, inverses);
    sk.autoInverses = hasSavedInverses ? false : Boolean(skeletonData.autoInverses);
    let bindMat = null;
    if (Array.isArray(skeletonData.bindMatrix) && skeletonData.bindMatrix.length === 16) {
      bindMat = new Mat4();
      bindMat.elements.set(skeletonData.bindMatrix);
    }
    mesh.bind(sk, bindMat);
  }

  if (registerInScene) {
    for (const { node, rawIkRig } of ikRigRestores) {
      const ikData = deserializeIkRigData(rawIkRig, uidToNode);
      if (ikData) {
        if (!node.userData) node.userData = {};
        node.userData.ikRig = ikData;
      }
    }
    if (payload.textureSpaces && typeof payload.textureSpaces === 'object') {
      if (!sceneStore.textureSpaces) sceneStore.textureSpaces = {};
      for (const [spaceId, raw] of Object.entries(payload.textureSpaces)) {
        if (!raw || typeof raw !== 'object') continue;
        const incomingFolders = Array.isArray(raw.folders) ? raw.folders.map((f) => ({ ...f })) : [];
        if (!sceneStore.textureSpaces[spaceId]) {
          sceneStore.textureSpaces[spaceId] = {
            folderCounter: Math.max(incomingFolders.length, Number(raw.folderCounter) || 0),
            folders: incomingFolders,
          };
        } else {
          const existingSp = sceneStore.textureSpaces[spaceId];
          if (!Array.isArray(existingSp.folders)) existingSp.folders = [];
          for (const inf of incomingFolders) {
            if (!existingSp.folders.some((ef) => ef && ef.id === inf.id)) {
              existingSp.folders.push(inf);
            }
          }
          existingSp.folderCounter = Math.max(
            Number(existingSp.folderCounter) || 0,
            Number(raw.folderCounter) || 0,
            existingSp.folders.length
          );
        }
      }
    }
    if (Array.isArray(payload.paintTextureEntries)) {
      if (!Array.isArray(sceneStore.paintTextures)) sceneStore.paintTextures = [];
      for (const idx of payload.paintTextureEntries) {
        const tex = textures[idx];
        if (tex && tex.isTexture && !sceneStore.paintTextures.includes(tex)) {
          sceneStore.paintTextures.push(tex);
        }
      }
    }
    for (const tex of textures) {
      if (tex && tex.isTexture && tex.userData?.paintSpaceId) {
        if (!Array.isArray(sceneStore.paintTextures)) sceneStore.paintTextures = [];
        if (!sceneStore.paintTextures.includes(tex)) sceneStore.paintTextures.push(tex);
      }
    }

    if (timeline && Array.isArray(payload.clips) && payload.clips.length) {
      for (const cData of payload.clips) {
        const clip = new AnimationClip(cData.name || 'Animación', cData.duration ?? 3.0);
        for (const tData of cData.tracks || []) {
          let track = null;
          if (tData.trackType === 'quaternion') {
            track = new QuaternionKeyframeTrack(tData.name, tData.times, tData.values, tData.interpolation);
          } else if (tData.trackType === 'color') {
            track = new ColorKeyframeTrack(tData.name, tData.times, tData.values, tData.interpolation);
          } else if (tData.trackType === 'boolean') {
            track = new BooleanKeyframeTrack(tData.name, tData.times, tData.values, 'step');
          } else if (tData.trackType === 'object') {
            const vals = (tData.values || []).map((ref) => {
              if (!ref) return null;
              if (ref.ref === 'node') return uidToNode.get(ref.uid) || null;
              if (ref.ref === 'texture') return textures[ref.idx] || null;
              return null;
            });
            track = new ObjectKeyframeTrack(tData.name, tData.times, vals, 'step');
          } else if (tData.trackType === 'number') {
            track = new NumberKeyframeTrack(tData.name, tData.times, tData.values, tData.interpolation);
          } else if (tData.trackType === 'numberArray') {
            track = new NumberArrayKeyframeTrack(
              tData.name,
              tData.times,
              tData.values,
              tData.valueSize || 1,
              tData.interpolation
            );
          } else {
            track = new VectorKeyframeTrack(tData.name, tData.times, tData.values, tData.interpolation);
          }
          if (tData.property) track.property = tData.property;
          if (tData.targetUid && uidToNode.has(tData.targetUid)) {
            track.target = uidToNode.get(tData.targetUid);
          }
          clip.addTrack(track);
        }
        const owner = (cData.ownerUid && uidToNode.get(cData.ownerUid)) || builtRoots[0] || null;
        if (owner) {
          timeline.registerImportedClips(owner, [clip]);
        } else {
          timeline.allClips.push(clip);
        }
      }
      sceneStore.animations = timeline.getAllClips();
    }

    for (const mediaNode of mediaRestores) {
      if (mediaNode.userData?.audioMedia) {
        void restoreAudioMediaRuntime(mediaNode, { sceneStore });
      } else {
        void restoreMediaNodeRuntime(mediaNode, { sceneStore });
      }
    }
  }

  return builtRoots;
}

function computeBoundingBoxForSubtree(root) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let found = false;

  root?.updateMatrixWorld?.(true);
  root?.traverse?.((node) => {
    if (!isRenderableMeshNode(node)) return;
    if (node.isParticleEmitter) {
      const p = new Vec3();
      if (node.matrixWorld) p.setFromMatrixPosition(node.matrixWorld);
      minX = Math.min(minX, p.x - 0.8);
      minY = Math.min(minY, p.y - 0.8);
      minZ = Math.min(minZ, p.z - 0.8);
      maxX = Math.max(maxX, p.x + 0.8);
      maxY = Math.max(maxY, p.y + 0.8);
      maxZ = Math.max(maxZ, p.z + 0.8);
      found = true;
      return;
    }
    const pos = node.geometry?.attributes?.position;
    if (!pos || !pos.array || !pos.count) return;
    const stride = pos.itemSize || 3;
    const mat = node.matrixWorld;
    const v = new Vec3();
    const step = Math.max(1, Math.floor(pos.count / 1200));
    for (let i = 0; i < pos.count; i += step) {
      v.set(
        pos.array[i * stride],
        pos.array[i * stride + 1],
        pos.array[i * stride + 2]
      );
      if (mat) v.applyMatrix4(mat);
      if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) continue;
      minX = Math.min(minX, v.x);
      minY = Math.min(minY, v.y);
      minZ = Math.min(minZ, v.z);
      maxX = Math.max(maxX, v.x);
      maxY = Math.max(maxY, v.y);
      maxZ = Math.max(maxZ, v.z);
      found = true;
    }
  });

  if (!found) {
    return {
      center: new Vec3(0, 0, 0),
      radius: 1,
    };
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const dx = maxX - minX;
  const dy = maxY - minY;
  const dz = maxZ - minZ;
  const radius = Math.max(0.2, Math.hypot(dx, dy, dz) * 0.5);
  return {
    center: new Vec3(cx, cy, cz),
    radius,
  };
}

/**
 * Genera la miniatura del elemento desde jerarquía:
 * - Si tiene mallas/partículas visibles: renderizado 3D aislado.
 * - Si es un hueso o cadena de huesos sin nada más que mostrar: vista previa visual del hueso.
 * - Si es luz/cámara/carpeta vacía: tarjeta gráfica distintiva.
 */
export async function generateNodePreviewDataUrl(node, { payload = null } = {}) {
  const info = describeOutlinerNodeForMyThings(node);
  if (!info.stats.hasRenderableGeometry) {
    if (info.stats.boneCount > 0 || node?.isBone) {
      return renderBoneChainPreviewDataUrl(node, 160);
    }
    return renderFallbackKindPreviewDataUrl(node, 160);
  }

  const renderer = viewport.renderer;
  if (
    !renderer ||
    typeof renderer.renderToCanvas !== 'function' ||
    renderer.isContextLost?.() ||
    typeof document === 'undefined'
  ) {
    return renderFallbackKindPreviewDataUrl(node, 160);
  }

  try {
    const subPayload = payload || (await serializeNodeSubtreePayload(node));
    if (!subPayload) return renderFallbackKindPreviewDataUrl(node, 160);

    const previewScene = new Scene();
    previewScene.backgroundMode = 'solid';
    previewScene.background = new Color('#141822');
    previewScene.fog = new Fog('#141822', 60, 200);

    const amb = new AmbientLight(0xffffff, 1.3);
    const key = new DirectionalLight(0xfff6ea, 1.7);
    key.position.set(4, 6, 5);
    const fill = new DirectionalLight(0x93c5fd, 0.75);
    fill.position.set(-4, 2, -3);
    previewScene.add(amb, key, fill);

    const roots = await buildNodesFromPayload(subPayload, {
      targetScene: previewScene,
      registerInScene: false,
    });
    const previewRoot = roots[0];
    if (!previewRoot) return renderFallbackKindPreviewDataUrl(node, 160);

    const bounds = computeBoundingBoxForSubtree(previewRoot);
    const fov = 34;
    const dist = (bounds.radius / Math.sin((fov * Math.PI) / 360)) * 1.24;
    const cam = new PerspectiveCamera(fov, 1, Math.max(0.02, dist * 0.02), Math.max(120, dist * 12));
    const dir = new Vec3(0.76, 0.54, 0.94).normalize();
    cam.position.set(
      bounds.center.x + dir.x * dist,
      bounds.center.y + dir.y * dist,
      bounds.center.z + dir.z * dist
    );
    cam.lookAt(bounds.center);
    cam.updateMatrixWorld?.(true);

    const canvas = renderer.renderToCanvas(previewScene, cam, 160, 160, {
      hideHelpers: true,
      includeGrid: false,
      neutralLighting: false,
      supersample: 1,
    });
    if (canvas) {
      const url = await canvasToDataUrlAsync(canvas, 'image/png');
      if (url) return url;
    }
  } catch (_) {
    /* fallback below */
  }
  return renderFallbackKindPreviewDataUrl(node, 160);
}

export async function generateTexturePreviewDataUrl(tex, size = 140) {
  if (typeof document === 'undefined') return null;
  try {
    const cv = document.createElement('canvas');
    cv.width = size;
    cv.height = size;
    const ctx = typeof cv?.getContext === 'function' ? cv.getContext('2d') : null;
    if (ctx) {
      // Fondo ajedrezado para apreciar transparencias
      const cell = 14;
      for (let y = 0; y < size; y += cell) {
        for (let x = 0; x < size; x += cell) {
          ctx.fillStyle = ((x / cell + y / cell) & 1) === 0 ? '#232733' : '#171a23';
          ctx.fillRect(x, y, cell, cell);
        }
      }
      const srcCv = textureToCanvas(tex);
      if (srcCv) {
        ctx.drawImage(srcCv, 0, 0, size, size);
        return await canvasToDataUrlAsync(cv, 'image/png');
      }
      if (typeof Painter?.renderUvPreview === 'function') {
        Painter.renderUvPreview(cv, { material: { map: tex }, geometry: null }, {
          width: size,
          height: size,
          showWireframe: false,
        });
        return await canvasToDataUrlAsync(cv, 'image/png');
      }
    }
  } catch (_) {}
  return renderFallbackKindPreviewDataUrl('texture', size);
}

export async function saveOutlinerNodeToMyThings(node, { name = '', previewDataUrl = null } = {}) {
  if (!node) return null;
  const meta = describeOutlinerNodeForMyThings(node);
  const payload = await serializeNodeSubtreePayload(node);
  if (!payload) return null;
  const thumb = previewDataUrl || (await generateNodePreviewDataUrl(node, { payload }));
  return saveMyThing({
    name: String(name || meta.defaultName).trim() || meta.defaultName,
    kind: meta.kind,
    summary: meta.summary,
    previewDataUrl: thumb,
    payload,
  });
}

export async function saveTextureToMyThings(tex, { name = '', previewDataUrl = null } = {}) {
  if (!tex || !tex.isTexture) return null;
  const meta = describeTextureForMyThings(tex);
  const pool = [];
  const map = new WeakMap();
  // Asegurar que texturas comprimidas o con mipmaps tengan dataUrl
  if (!tex.userData?.presetId && !textureImageToDataUrl(tex) && typeof tex._decodeRgbaLevel0 === 'function') {
    try {
      await prewarmSceneTextureCache({
        sceneStore: { userObjects: [{ traverse: (fn) => fn({ material: { map: tex } }) }], animations: [] },
        viewport,
      });
    } catch (_) {}
  }
  serializeTexturePool(pool, map, tex);
  const entry = pool[0];
  if (!entry) return null;
  // Limpiar vínculo a una carpeta/espacio del proyecto original
  if (entry.userData) {
    delete entry.userData.paintFolderId;
    delete entry.userData.paintSpaceId;
  }
  const thumb = previewDataUrl || (await generateTexturePreviewDataUrl(tex));
  return saveMyThing({
    name: String(name || meta.defaultName).trim() || meta.defaultName,
    kind: 'texture',
    summary: meta.summary,
    previewDataUrl: thumb,
    payload: {
      type: 'texture',
      version: 1,
      textureEntry: entry,
    },
  });
}

function findFirstPaintableTarget(node) {
  if (!node) return null;
  if (Painter.isPaintable(node)) return node;
  let found = null;
  node.traverse?.((ch) => {
    if (!found && Painter.isPaintable(ch)) found = ch;
  });
  return found;
}

export async function spawnMyThingIntoScene(
  itemOrId,
  { targetObject = null, recordHistory = true, autoSelect = true } = {}
) {
  const item = typeof itemOrId === 'string' ? await getMyThing(itemOrId) : itemOrId;
  if (!item || !item.payload || !viewport.scene) return null;

  if (item.payload.type === 'texture' && item.payload.textureEntry) {
    const tex = await deserializeTextureEntry(item.payload.textureEntry);
    if (!tex) return null;
    if (!tex.userData) tex.userData = {};
    tex.userData.customName = item.name || tex.userData.customName || tex.name || 'Textura';
    tex.name = tex.userData.customName;

    const candidateTarget = findFirstPaintableTarget(targetObject || sceneStore.selected);
    if (candidateTarget) {
      Painter.ensureUniqueResources(candidateTarget, viewport.scene);
      const mat = Array.isArray(candidateTarget.material)
        ? candidateTarget.material[0]
        : candidateTarget.material;
      if (mat) {
        const spaceId = getOrCreatePaintSpaceId(candidateTarget);
        tex.userData.paintSpaceId = spaceId;
        mat.map = tex;
        if (tex.userData?.isPaintTexture && mat.color?.setHex) {
          mat.color.setHex(0xffffff);
        }
        mat.invalidate?.();
        mat.needsUpdate = true;
        if (!Array.isArray(sceneStore.paintTextures)) sceneStore.paintTextures = [];
        if (!sceneStore.paintTextures.includes(tex)) {
          sceneStore.paintTextures.push(tex);
        }
        if (autoSelect) selectObject(candidateTarget);
        setStatus(`Textura "${item.name}" aplicada a "${candidateTarget.name || 'objeto'}".`);
        return { texture: tex, target: candidateTarget };
      }
    }

    // Sin malla seleccionada: crear un plano texturizado limpio en el centro de la escena
    const w = tex.image?.naturalWidth || tex.image?.width || tex.width || 1;
    const h = tex.image?.naturalHeight || tex.image?.height || tex.height || 1;
    const aspect = Math.max(0.2, Math.min(5, w / Math.max(1, h)));
    const planeW = aspect >= 1 ? 2 : 2 * aspect;
    const planeH = aspect >= 1 ? 2 / aspect : 2;
    const geo = new PlaneGeometry(planeW, planeH);
    const mat = new StandardMaterial({
      color: 0xffffff,
      map: tex,
      transparent: true,
      roughness: 0.72,
      side: 'double',
    });
    const mesh = new Mesh(geo, mat);
    mesh.position.set(0, planeH * 0.5, 0);
    const spaceId = getOrCreatePaintSpaceId(mesh);
    tex.userData.paintSpaceId = spaceId;
    if (!Array.isArray(sceneStore.paintTextures)) sceneStore.paintTextures = [];
    sceneStore.paintTextures.push(tex);

    registerUserObject(mesh, item.name || 'Textura', recordHistory);
    if (autoSelect) selectObject(mesh);
    setStatus(`Textura "${item.name}" agregada como plano en la escena.`);
    return { obj: mesh, texture: tex };
  }

  if (item.payload.type === 'sceneNodes') {
    const roots = await buildNodesFromPayload(item.payload, {
      targetScene: viewport.scene,
      registerInScene: true,
    });
    const rootObj = roots[0] || null;
    if (!rootObj) return null;

    registerUserObject(rootObj, item.name || rootObj.name || 'Objeto', recordHistory);
    SkeletonHelper.invalidateScene(viewport.scene, {
      gizmo: viewport.gizmo,
      picker: viewport.picker,
      mixer: sceneStore.mixer,
    });
    if (Array.isArray(item.payload.clips) && item.payload.clips.length) {
      syncSceneClipListToStore?.();
      syncAnimationUI?.();
    }
    if (autoSelect) selectObject(rootObj);
    setStatus(`"${item.name}" agregado desde Mis Cosas.`);
    return { obj: rootObj };
  }

  return null;
}
