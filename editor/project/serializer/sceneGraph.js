import {
  Fog,
  Color,
  Mat4,
  Geometry,
  PerspectiveCamera,
  Object3D,
  Mesh,
  StandardMaterial,
  DirectionalLight,
  PointLight,
  SpotLight,
  ParticleEmitter,
} from '../../../made3d.module.js';
import {
  Bone,
  Skeleton,
  SkinnedMesh,
  SkeletonHelper,
  serializeIkRigData,
  deserializeIkRigData,
} from '../../../src/modules/rigging.js';
import { syncMeshSubsurf, isUntouchedDefaultSubsurf } from '../../../src/modules/modeling.js';
import { CameraHelper } from '../../../src/modules/helpers.js';
import {
  AnimationClip,
  VectorKeyframeTrack,
  QuaternionKeyframeTrack,
  NumberArrayKeyframeTrack,
  NumberKeyframeTrack,
  ColorKeyframeTrack,
  BooleanKeyframeTrack,
  ObjectKeyframeTrack,
} from '../../../src/modules/animation.js';
import {
  createEnvironmentFromImage,
  createEnvironmentFromLinearImage,
} from '../../../src/modules/environment.js';
import { syncAllRanges } from '../../ui/rangeControls.js';
import { PROJECT_FORMAT_VERSION, isInternalHelperNode } from './buffers.js';
import {
  textureImageToDataUrl,
  loadImageAsync,
  serializeTexturePool,
  deserializeTextureEntry,
} from './textures.js';
import {
  serializeEditableMesh,
  deserializeEditableMesh,
  serializeGeometry,
  deserializeGeometry,
} from './geometry.js';
import { serializeMaterialPool, deserializeMaterialEntry } from './materials.js';
import { restoreMediaNodeRuntime } from '../../media/videoRuntime.js';
import { restoreAudioMediaRuntime } from '../../media/audioRuntime.js';
import { normalizeVideoSegments } from '../../media/videoSegments.js';
import {
  exportShaderLibraryData,
  restoreShaderLibraryData,
  ensureShaderAssetForMaterial,
} from '../../shader/shaderLibrary.js';

export function serializeStudioScene({
  viewport,
  sceneStore,
  lighting,
  cameraView,
  timeline,
  getCameraMeta,
  binaryTypedArrays = false,
}) {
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

  // Pre-asignar UIDs para referencias cruzadas (huesos, animaciones, parent tracks)
  const assignRecursive = (node) => {
    if (!node || isInternalHelperNode(node)) return;
    getUid(node);
    if (Array.isArray(node.children)) {
      for (const ch of node.children) assignRecursive(ch);
    }
  };
  for (const root of sceneStore.userObjects || []) assignRecursive(root);

  const textures = [];
  const texMap = new WeakMap();
  const materials = [];
  const matMap = new WeakMap();

  const serializeNode = (node) => {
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
      const meta = typeof getCameraMeta === 'function' ? getCameraMeta(node) : {};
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
            Object.values(node.geometry.morphAttributes).some(
              (list) => Array.isArray(list) && list.length > 0
            ))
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
        : serializeGeometry(node.geometry, { binaryTypedArrays });
      out.material = serializeMaterialPool(materials, matMap, textures, texMap, node.material);
      if (node._subsurf && !omitUntouchedSubsurf) {
        out.subsurf = {
          level: node._subsurf.level | 0,
          smoothness: node._subsurf.smoothness ?? 1,
          smoothShading: node._subsurf.smoothShading !== false,
          showCage: node._subsurf.showCage !== false,
          alwaysShowCage: Boolean(node._subsurf.alwaysShowCage),
          baseMesh: node._subsurf.baseMesh
            ? serializeEditableMesh(node._subsurf.baseMesh, { binaryTypedArrays })
            : null,
        };
      }
      if (out.kind === 'skinnedMesh' && node.skeleton) {
        out.gpuSkinning = node.gpuSkinning !== false;
        out.skeleton = {
          boneUids: node.skeleton.bones.map((b) => getUid(b)),
          boneInverses: node.skeleton.boneInverses.map((m) => Array.from(m.elements)),
          autoInverses: Boolean(node.skeleton.autoInverses),
          bindMatrix: node.bindMatrix ? Array.from(node.bindMatrix.elements) : null,
        };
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

    if (Array.isArray(node.children)) {
      for (const ch of node.children) {
        const ser = serializeNode(ch);
        if (ser) out.children.push(ser);
      }
    }
    return out;
  };

  const nodes = [];
  for (const root of sceneStore.userObjects || []) {
    const ser = serializeNode(root);
    if (ser) nodes.push(ser);
  }

  // Serializar animaciones del timeline
  const allClips = timeline ? timeline.getAllClips(sceneStore.animations) : (sceneStore.animations || []);
  const clips = allClips.map((clip) => {
    const owner = timeline?.getClipOwner(clip) || null;
    return {
      name: clip.name || 'Animación',
      duration: clip.duration ?? 3.0,
      ownerUid: owner ? getUid(owner) : null,
      tracks: (clip.tracks || []).map((tr) => {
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
            if (v.isObject3D) return { ref: 'node', uid: getUid(v) };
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
          targetUid: tr.target ? getUid(tr.target) : null,
          interpolation: tr.interpolation || 'linear',
          valueSize: tr.valueSize || 3,
          times: Array.from(tr.times || []),
          values: valuesOut,
        };
      }),
    };
  });

  const activeClipIdx = timeline?.currentClip ? allClips.indexOf(timeline.currentClip) : -1;

  // Cámara del visor ("lo último que viste")
  const activeCam = viewport.camera || viewport.perspCam;
  const isOrtho = Boolean(activeCam && viewport.orthoCam && activeCam === viewport.orthoCam);
  const envTex = viewport.scene?.environment;
  const envPreset = viewport.scene?.environmentPreset || 'none';
  const envCustomDataUrl =
    envPreset === 'custom' && envTex ? textureImageToDataUrl(envTex) : null;
  const envCustomName =
    envPreset === 'custom' && envTex ? (envTex.userData?.customName || envTex.name || '') : '';

  return {
    version: PROJECT_FORMAT_VERSION,
    savedAt: Date.now(),
    counters: {
      objectCounter: sceneStore.objectCounter || 0,
      folderCounter: sceneStore.folderCounter || 0,
      cameraCounter: sceneStore.cameraCounter || 0,
      lightCounter: sceneStore.lightCounter || 0,
      particleCounter: sceneStore.particleCounter || 0,
    },
    viewportCamera: {
      type: isOrtho ? 'orthographic' : 'perspective',
      fov: viewport.perspCam?.fov ?? 50,
      orthoHalfH: viewport.orthoHalfH ?? 5.5,
      position: activeCam ? [activeCam.position.x, activeCam.position.y, activeCam.position.z] : [6.5, 4.8, 8.2],
      target: viewport.controls?.target
        ? [viewport.controls.target.x, viewport.controls.target.y, viewport.controls.target.z]
        : [0, 0, 0],
      activeSceneCameraUid: cameraView?.activeSceneCam ? getUid(cameraView.activeSceneCam) : null,
    },
    environment: {
      preset: envPreset,
      intensity: viewport.scene?.environmentIntensity ?? 0.65,
      customDataUrl: envCustomDataUrl,
      iblGain: envPreset === 'custom' ? (envTex?.userData?.ibl?.gain ?? null) : null,
      isLinear: envPreset === 'custom' ? envTex?.colorSpace === 'linear' : null,
      customName: envCustomName,
    },
    stage: {
      bgMode: viewport.scene?.backgroundMode === 'solid' ? 'solid' : (lighting.bgMode === 'solid' ? 'solid' : 'sky'),
      bgColor: lighting.fogColorHex || '#000000',
      fogEnabled: Boolean(lighting.fogEnabled),
      fogFar: lighting.fogFar ?? 38,
      gridVisible: sceneStore.grid ? sceneStore.grid.visible !== false : true,
      floorVisible: sceneStore.floor ? sceneStore.floor.visible !== false : true,
      neutralMode: Boolean(lighting.neutralMode),
      shadowsEnabled: Boolean(lighting.shadowsEnabled),
      orbitLight: Boolean(lighting.orbitLight),
      ambientIntensity: lighting.ambientLight?.intensity ?? 0,
      dirLight: lighting.dirLight
        ? {
            visible: lighting.dirLight.userData?.enabled !== undefined
              ? Boolean(lighting.dirLight.userData.enabled)
              : lighting.dirLight.visible !== false,
            intensity: lighting.dirLight.intensity ?? 0,
            color: lighting.dirLight.color ? lighting.dirLight.color.getHex() : 0xfff3df,
            castShadow: Boolean(lighting.dirLight.castShadow),
            mapSize: lighting.dirLight.shadow?.mapSize ?? 1024,
            autoQuality: lighting.dirLight.shadow?.autoQuality !== false,
            radius: lighting.dirLight.shadow?.radius ?? 1.25,
            position: [
              lighting.dirLight.position.x,
              lighting.dirLight.position.y,
              lighting.dirLight.position.z,
            ],
          }
        : null,
      pointLight: lighting.pointLight
        ? {
            visible: lighting.pointLight.userData?.enabled !== undefined
              ? Boolean(lighting.pointLight.userData.enabled)
              : lighting.pointLight.visible !== false,
            intensity: lighting.pointLight.intensity ?? 0,
            color: lighting.pointLight.color ? lighting.pointLight.color.getHex() : 0xffffff,
            castShadow: Boolean(lighting.pointLight.castShadow),
            mapSize: lighting.pointLight.shadow?.mapSize ?? 1024,
            autoQuality: lighting.pointLight.shadow?.autoQuality !== false,
            radius: lighting.pointLight.shadow?.radius ?? 1.25,
            position: [
              lighting.pointLight.position.x,
              lighting.pointLight.position.y,
              lighting.pointLight.position.z,
            ],
          }
        : null,
    },
    textures,
    textureSpaces: (() => {
      const out = {};
      const spaces = sceneStore.textureSpaces || {};
      for (const [spaceId, sp] of Object.entries(spaces)) {
        if (!sp) continue;
        out[spaceId] = {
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
      return out;
    })(),
    paintTextureEntries: (Array.isArray(sceneStore.paintTextures) ? sceneStore.paintTextures : [])
      .map((t) => serializeTexturePool(textures, texMap, t))
      .filter((idx) => idx != null),
    materials,
    shaderLibrary: exportShaderLibraryData(),
    nodes,
    timeline: timeline
      ? {
          currentTime: timeline.currentTime || 0,
          defaultDuration: timeline.defaultDuration || 3.0,
          loopMode: timeline.loopMode || 'repeat',
          speed: timeline.speed ?? 1,
          autoKeyframe: timeline.autoKeyframe !== false,
          snap: timeline.snap !== false,
          activeClipIndex: activeClipIdx,
        }
      : null,
    clips,
  };
}

export async function restoreProjectSceneData(sceneData, {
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
} = {}) {
  if (!sceneData || !viewport?.scene) return false;

  clearUserObjects?.({ dispose: true });
  history?.clear?.();
  restoreShaderLibraryData(sceneData.shaderLibrary || null);

  const textures = [];
  for (const tEntry of sceneData.textures || []) {
    textures.push(await deserializeTextureEntry(tEntry));
  }
  const materials = (sceneData.materials || []).map((mEntry) => {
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
  uidToNode.set('__SCENE__', viewport.scene);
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
        if (baseMesh && !geo) {
          syncMeshSubsurf(obj);
        }
      }
      if (!obj.geometry) {
        obj.geometry = new Geometry();
      }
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
      const helper = new CameraHelper(obj);
      obj.add(helper);
      setCameraMeta?.(obj, {
        showThirds: nd.showThirds !== false,
        includeGrid: Boolean(nd.includeGrid),
        helper,
      });
    } else if (nd.kind === 'dirLight') {
      obj = new DirectionalLight(nd.color ?? 0xfff5e4, nd.intensity ?? 1.1);
      if (nd.target) obj.target.set(nd.target[0], nd.target[1], nd.target[2]);
      if (nd.shadow) {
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
      obj = new SpotLight(
        nd.color ?? 0xfff1d6,
        nd.intensity ?? 14,
        nd.distance ?? 18,
        nd.angle ?? Math.PI / 6,
        nd.penumbra ?? 0.3,
        nd.decay ?? 2
      );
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
      if (obj.enabled && obj.prewarm) {
        obj.prewarmSimulation();
      }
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
    obj.exportable = obj.isLight && !obj.isAmbientLight ? true : nd.exportable !== false;
    obj.outline = nd.outline !== false;
    obj.isFolder = Boolean(nd.isFolder);
    obj.isGroup = Boolean(nd.isGroup);
    obj.selectChildrenAsGroup = nd.selectChildrenAsGroup !== false;
    if (nd.position) obj.position.set(nd.position[0], nd.position[1], nd.position[2]);
    if (nd.pivot && obj.pivot) obj.pivot.set(nd.pivot[0], nd.pivot[1], nd.pivot[2]);
    if (nd.quaternion) obj.quaternion.set(nd.quaternion[0], nd.quaternion[1], nd.quaternion[2], nd.quaternion[3]);
    if (nd.scale) obj.scale.set(nd.scale[0], nd.scale[1], nd.scale[2]);
    markUserNode?.(obj);
    if (nd.isSpinning) sceneStore.spinObjects.add(obj);
    if (nd.uid) uidToNode.set(nd.uid, obj);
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
    if (nd.ikRig) {
      ikRigRestores.push({ node: obj, rawIkRig: nd.ikRig });
    }
    if (nd.imageMedia) {
      if (!obj.userData) obj.userData = {};
      obj.userData.imageMedia = {
        ...nd.imageMedia,
        chroma: nd.imageMedia.chroma ? { ...nd.imageMedia.chroma } : undefined,
      };
      mediaRestores.push(obj);
    }
    if (nd.videoMedia) {
      if (!obj.userData) obj.userData = {};
      const segs = normalizeVideoSegments(nd.videoMedia.segments || [], nd.videoMedia.duration);
      obj.userData.videoMedia = {
        ...nd.videoMedia,
        chroma: nd.videoMedia.chroma ? { ...nd.videoMedia.chroma } : undefined,
        segments: segs,
        selectedSegmentId:
          nd.videoMedia.selectedSegmentId && segs.some((s) => s.id === nd.videoMedia.selectedSegmentId)
            ? nd.videoMedia.selectedSegmentId
            : (segs[0]?.id || null),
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
        selectedSegmentId:
          nd.audioMedia.selectedSegmentId && segs.some((s) => s.id === nd.audioMedia.selectedSegmentId)
            ? nd.audioMedia.selectedSegmentId
            : (segs[0]?.id || null),
      };
      mediaRestores.push(obj);
    }

    for (const ch of nd.children || []) {
      const childObj = await buildNode(ch);
      if (childObj) obj.add(childObj);
    }
    return obj;
  };

  for (const rootData of sceneData.nodes || []) {
    const rootObj = await buildNode(rootData);
    if (rootObj) {
      viewport.scene.add(rootObj);
      sceneStore.userObjects.push(rootObj);
    }
  }

  // Vincular Skeletons tras construir todo el árbol
  viewport.scene.updateMatrixWorld(true);
  for (const { mesh, skeletonData } of skinnedBindings) {
    const bones = (skeletonData.boneUids || []).map((uid) => uidToNode.get(uid) || null);
    const hasSavedInverses =
      Array.isArray(skeletonData.boneInverses) &&
      skeletonData.boneInverses.length === bones.length &&
      bones.length > 0;
    const inverses = hasSavedInverses
      ? skeletonData.boneInverses.map((arr) => {
          const m = new Mat4();
          if (Array.isArray(arr) && arr.length === 16) m.elements.set(arr);
          return m;
        })
      : null;
    const sk = new Skeleton(bones, inverses);
    // Si ya existen inversas guardadas, no recalcularlas al ligar para mantener alineación tras mover o posar.
    sk.autoInverses = hasSavedInverses ? false : Boolean(skeletonData.autoInverses);
    let bindMat = null;
    if (Array.isArray(skeletonData.bindMatrix) && skeletonData.bindMatrix.length === 16) {
      bindMat = new Mat4();
      bindMat.elements.set(skeletonData.bindMatrix);
    } else if (skeletonData.autoInverses) {
      mesh.updateWorldMatrix(true, false);
      if (hasSavedInverses && bones[0] && inverses[0]) {
        bones[0].updateWorldMatrix(true, false);
        const relBone = new Mat4().copyInverse(mesh.matrixWorld).multiply(bones[0].matrixWorld);
        const relInv = new Mat4().copyInverse(relBone);
        const bone0BindWorld = new Mat4().copyInverse(inverses[0]);
        bindMat = new Mat4().multiplyMatrices(bone0BindWorld, relInv);
      } else {
        bindMat = mesh.matrixWorld.clone();
      }
    }
    mesh.bind(sk, bindMat);
  }
  for (const { node, rawIkRig } of ikRigRestores) {
    const ikData = deserializeIkRigData(rawIkRig, uidToNode);
    if (ikData) {
      if (!node.userData) node.userData = {};
      node.userData.ikRig = ikData;
    }
  }
  SkeletonHelper.invalidateScene(viewport.scene, {
    gizmo: viewport.gizmo,
    picker: viewport.picker,
    mixer: sceneStore.mixer,
  });

  // Contadores y grupos de texturas
  if (sceneData.counters) {
    sceneStore.objectCounter = sceneData.counters.objectCounter || sceneStore.userObjects.length;
    sceneStore.folderCounter = sceneData.counters.folderCounter || 0;
    sceneStore.cameraCounter = sceneData.counters.cameraCounter || 0;
    sceneStore.lightCounter = sceneData.counters.lightCounter || 0;
    sceneStore.particleCounter = sceneData.counters.particleCounter || 0;
  }
  // Espacios y carpetas de texturas por objeto / grupo
  sceneStore.textureSpaces = {};
  if (sceneData.textureSpaces && typeof sceneData.textureSpaces === 'object') {
    for (const [spaceId, raw] of Object.entries(sceneData.textureSpaces)) {
      if (!raw || typeof raw !== 'object') continue;
      const folders = Array.isArray(raw.folders)
        ? raw.folders
            .filter((f) => f && f.id)
            .map((f) => ({
              id: String(f.id),
              name: String(f.name || 'Carpeta'),
              collapsed: Boolean(f.collapsed),
            }))
        : [];
      sceneStore.textureSpaces[String(spaceId)] = {
        folderCounter: Math.max(folders.length, Number(raw.folderCounter) || folders.length),
        folders,
      };
    }
  }
  sceneStore.paintTextures = [];
  if (Array.isArray(sceneData.paintTextureEntries)) {
    for (const idx of sceneData.paintTextureEntries) {
      const pt = textures[idx];
      if (pt && pt.isTexture && !sceneStore.paintTextures.includes(pt)) {
        sceneStore.paintTextures.push(pt);
      }
    }
  }

  // Entorno
  const env = sceneData.environment || {};
  if (env.preset === 'custom' && env.customDataUrl) {
    const img = await loadImageAsync(env.customDataUrl);
    if (img) {
      const prevEnv = viewport.scene.environment;
      const gain = Number(env.iblGain);
      const tex =
        Number.isFinite(gain) && gain > 0 && env.isLinear !== false
          ? createEnvironmentFromLinearImage(img, gain, 'custom')
          : createEnvironmentFromImage(img, 'custom');
      if (env.customName) {
        tex.name = env.customName;
        tex.userData.customName = env.customName;
      }
      viewport.scene.environment = tex;
      viewport.scene.environmentPreset = 'custom';
      viewport.scene.environmentIntensity = env.intensity ?? 1.0;
      if (prevEnv && prevEnv !== tex && typeof prevEnv.dispose === 'function') {
        prevEnv.dispose();
      }
      if (dom?.envPreset) {
        const customOpt = dom.envPreset.querySelector('option[value="custom"]');
        if (customOpt) {
          customOpt.hidden = false;
          customOpt.textContent = env.customName
            ? `Archivo: ${env.customName.slice(0, 22)}`
            : 'Archivo personalizado';
        }
        dom.envPreset.value = 'custom';
      }
      if (dom?.envIntensity) dom.envIntensity.value = String(viewport.scene.environmentIntensity);
      if (dom?.envIntensityVal) dom.envIntensityVal.textContent = viewport.scene.environmentIntensity.toFixed(2);
    } else {
      applyEnvironmentPreset?.('none', { intensity: env.intensity ?? 0.65, preserveNeutral: true });
    }
  } else {
    applyEnvironmentPreset?.(env.preset || 'none', { intensity: env.intensity ?? 0.65, preserveNeutral: true });
  }

  // Escenario y Luces
  const st = sceneData.stage || {};
  const nextBgMode = st.bgMode === 'solid' ? 'solid' : 'sky';
  lighting.bgMode = nextBgMode;
  viewport.scene.backgroundMode = nextBgMode;
  if (dom?.bgMode) dom.bgMode.value = nextBgMode;
  if (dom?.bgColorRow) dom.bgColorRow.hidden = nextBgMode === 'sky';
  if (st.bgColor) {
    const normalizedBg = st.bgColor.toLowerCase() === '#121110' ? '#000000' : st.bgColor;
    lighting.fogColorHex = normalizedBg;
    viewport.scene.background = new Color(normalizedBg);
    if (dom?.bgColor) dom.bgColor.value = normalizedBg;
  }
  lighting.fogEnabled = st.fogEnabled !== undefined ? Boolean(st.fogEnabled) : true;
  lighting.fogFar = st.fogFar ?? 38;
  viewport.scene.fog = lighting.fogEnabled ? new Fog(lighting.fogColorHex, 8, lighting.fogFar) : null;
  if (dom?.fogEnabled) dom.fogEnabled.checked = lighting.fogEnabled;
  if (dom?.fogFar) dom.fogFar.value = String(lighting.fogFar);
  if (dom?.fogFarVal) dom.fogFarVal.textContent = String(lighting.fogFar);

  if (sceneStore.grid) {
    sceneStore.grid.visible = st.gridVisible !== false;
    if (dom?.gridVisible) dom.gridVisible.checked = sceneStore.grid.visible;
  }
  if (sceneStore.floor) {
    sceneStore.floor.visible = st.floorVisible !== false;
    if (dom?.floorVisible) dom.floorVisible.checked = sceneStore.floor.visible;
  }
  if (lighting.ambientLight) {
    const ambInt = st.ambientIntensity !== undefined ? st.ambientIntensity : 0;
    lighting.ambientLight.intensity = ambInt;
    if (!lighting.ambientLight.userData) lighting.ambientLight.userData = {};
    lighting.ambientLight.userData.enabled = true;
    lighting.ambientLight.visible = true;
    if (dom?.ambIntensity) dom.ambIntensity.value = String(ambInt);
    if (dom?.ambIntensityVal) dom.ambIntensityVal.textContent = Number(ambInt).toFixed(2);
  }
  const nextNeutral = st.neutralMode !== undefined ? Boolean(st.neutralMode) : true;
  if (lighting.dirLight) {
    const dCfg = st.dirLight || {};
    lighting.dirLight.intensity = dCfg.intensity ?? 0;
    const dirVis = dCfg.visible !== undefined ? Boolean(dCfg.visible) : Number(lighting.dirLight.intensity || 0) > 0;
    if (!lighting.dirLight.userData) lighting.dirLight.userData = {};
    lighting.dirLight.userData.enabled = dirVis;
    lighting.dirLight.visible = dirVis;
    lighting.dirLight.color.set(dCfg.color ?? 0xfff3df);
    lighting.dirLight.castShadow = Boolean(dCfg.castShadow);
    lighting.dirLight.shadow.mapSize = dCfg.mapSize ?? 1024;
    lighting.dirLight.shadow.autoQuality = dCfg.autoQuality !== false;
    lighting.dirLight.shadow.radius = dCfg.radius ?? 1.25;
    if (dCfg.position) {
      lighting.dirLight.position.set(dCfg.position[0], dCfg.position[1], dCfg.position[2]);
    }
    if (dom?.dirEnabled) {
      dom.dirEnabled.checked = Boolean(!nextNeutral && dirVis && Number(lighting.dirLight.intensity || 0) > 0);
    }
    if (dom?.dirIntensity) dom.dirIntensity.value = String(lighting.dirLight.intensity);
    if (dom?.dirIntensityVal) dom.dirIntensityVal.textContent = Number(lighting.dirLight.intensity).toFixed(1);
    if (dom?.dirColor) dom.dirColor.value = lighting.dirLight.color.getStyle();
    if (dom?.dirShadows) dom.dirShadows.checked = lighting.dirLight.castShadow;
    if (dom?.dirShadowSoft) dom.dirShadowSoft.value = String(lighting.dirLight.shadow.radius);
    if (dom?.dirShadowSoftVal) dom.dirShadowSoftVal.textContent = Number(lighting.dirLight.shadow.radius).toFixed(2);
    syncShadowResolutionUI?.();
  }
  if (lighting.pointLight) {
    const pCfg = st.pointLight || {};
    lighting.pointLight.intensity = pCfg.intensity ?? 0;
    const ptVis = pCfg.visible !== undefined ? Boolean(pCfg.visible) : Number(lighting.pointLight.intensity || 0) > 0;
    if (!lighting.pointLight.userData) lighting.pointLight.userData = {};
    lighting.pointLight.userData.enabled = ptVis;
    lighting.pointLight.visible = ptVis;
    lighting.pointLight.color.set(pCfg.color ?? 0xffffff);
    lighting.pointLight.castShadow = Boolean(pCfg.castShadow);
    if (lighting.pointLight.shadow) {
      lighting.pointLight.shadow.mapSize = pCfg.mapSize ?? 1024;
      lighting.pointLight.shadow.autoQuality = pCfg.autoQuality !== false;
      lighting.pointLight.shadow.radius = pCfg.radius ?? 1.25;
    }
    if (pCfg.position) {
      lighting.pointLight.position.set(pCfg.position[0], pCfg.position[1], pCfg.position[2]);
    }
    if (dom?.pointIntensity) dom.pointIntensity.value = String(lighting.pointLight.intensity);
    if (dom?.pointIntensityVal) dom.pointIntensityVal.textContent = Number(lighting.pointLight.intensity).toFixed(1);
    if (dom?.pointColor) dom.pointColor.value = lighting.pointLight.color.getStyle();
    if (dom?.pointShadows) dom.pointShadows.checked = lighting.pointLight.castShadow;
  }
  lighting.orbitLight = Boolean(st.orbitLight);
  if (dom?.dirOrbit) dom.dirOrbit.checked = lighting.orbitLight;
  let hasRestoredShadowCaster = Boolean(
    lighting.dirLight?.castShadow || lighting.pointLight?.castShadow
  );
  if (!hasRestoredShadowCaster && Array.isArray(sceneStore.userObjects)) {
    for (const uo of sceneStore.userObjects) {
      uo?.traverse?.((n) => {
        if (n?.isLight && n.castShadow) hasRestoredShadowCaster = true;
      });
      if (hasRestoredShadowCaster) break;
    }
  }
  const nextShadows = st.shadowsEnabled !== undefined
    ? Boolean(st.shadowsEnabled)
    : hasRestoredShadowCaster;
  lighting.shadowsEnabled = nextShadows;
  if (viewport.renderer) {
    viewport.renderer.shadowsEnabled = nextShadows;
  }
  if (dom?.dirShadows && lighting.dirLight) {
    dom.dirShadows.checked = Boolean(nextShadows && lighting.dirLight.castShadow);
    syncShadowResolutionUI?.();
  }
  if (dom?.pointShadows && lighting.pointLight) {
    dom.pointShadows.checked = Boolean(nextShadows && lighting.pointLight.castShadow);
  }
  setNeutralLightingMode?.(nextNeutral, { silent: true });

  // Restaurar animaciones
  if (timeline) {
    timeline.clearAllClips();
    const tlState = sceneData.timeline || {};
    timeline.defaultDuration = tlState.defaultDuration || 3.0;
    timeline.loopMode = tlState.loopMode || 'repeat';
    timeline.speed = tlState.speed ?? 1;
    timeline.autoKeyframe = tlState.autoKeyframe !== false;
    timeline.snap = tlState.snap !== false;

    const restoredClips = [];
    for (const cData of sceneData.clips || []) {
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
          track = new NumberArrayKeyframeTrack(tData.name, tData.times, tData.values, tData.valueSize || 1, tData.interpolation);
        } else {
          track = new VectorKeyframeTrack(tData.name, tData.times, tData.values, tData.interpolation);
        }
        if (tData.property) track.property = tData.property;
        if (tData.targetUid && uidToNode.has(tData.targetUid)) {
          track.target = uidToNode.get(tData.targetUid);
        }
        clip.addTrack(track);
      }
      const owner = cData.ownerUid ? uidToNode.get(cData.ownerUid) || null : null;
      if (owner) {
        timeline.registerImportedClips(owner, [clip]);
      } else {
        timeline.allClips.push(clip);
      }
      restoredClips.push(clip);
    }

    const activeIdx = tlState.activeClipIndex ?? -1;
    if (activeIdx >= 0 && restoredClips[activeIdx]) {
      timeline.currentClip = restoredClips[activeIdx];
    } else {
      timeline.currentClip = restoredClips[0] || null;
    }
    timeline.currentTime = tlState.currentTime || 0;
    sceneStore.animations = timeline.getAllClips();
    if (mediaRestores.length) {
      await Promise.all(
        mediaRestores.map((n) =>
          n.userData?.audioMedia
            ? restoreAudioMediaRuntime(n, viewport.scene)
            : restoreMediaNodeRuntime(n, timeline.currentTime || 0)
        )
      );
    }
    if (timeline.currentTime > 0 && restoredClips.length) {
      timeline.evaluateAt(timeline.currentTime, sceneStore.userObjects, viewport.scene);
    }
  } else if (mediaRestores.length) {
    await Promise.all(
      mediaRestores.map((n) =>
        n.userData?.audioMedia ? restoreAudioMediaRuntime(n, viewport.scene) : restoreMediaNodeRuntime(n, 0)
      )
    );
  }

  // Restaurar cámara del visor
  const vc = sceneData.viewportCamera;
  if (vc) {
    const useOrtho = vc.type === 'orthographic';
    if (vc.fov && viewport.perspCam) {
      viewport.perspCam.fov = vc.fov;
      viewport.perspCam.updateProjection();
      if (dom?.cameraFov) dom.cameraFov.value = String(vc.fov);
      if (dom?.cameraFovVal) dom.cameraFovVal.textContent = `${vc.fov}°`;
    }
    if (vc.orthoHalfH) viewport.orthoHalfH = vc.orthoHalfH;
    const cam = useOrtho ? viewport.orthoCam : viewport.perspCam;
    if (cam) {
      viewport.camera = cam;
      if (vc.position) cam.position.set(vc.position[0], vc.position[1], vc.position[2]);
      if (viewport.controls) {
        viewport.controls.camera = cam;
        if (vc.target) viewport.controls.target.set(vc.target[0], vc.target[1], vc.target[2]);
        viewport.controls.syncFromCamera();
      }
      if (viewport.gizmo) viewport.gizmo.camera = cam;
      if (dom?.cameraType) dom.cameraType.value = useOrtho ? 'orthographic' : 'perspective';
      if (dom?.fovRow) dom.fovRow.hidden = useOrtho;
    }
    if (vc.activeSceneCameraUid && uidToNode.has(vc.activeSceneCameraUid)) {
      const sceneCam = uidToNode.get(vc.activeSceneCameraUid);
      if (sceneCam?.isCamera) enterCameraView?.(sceneCam);
    }
  }

  selectObject?.(null);
  syncSelectedUI?.();
  syncAnimationUI?.();
  renderObjectList?.();
  syncAllRanges();
  return true;
}
