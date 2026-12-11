import { Scene, Object3D, Mesh, Texture } from '../../made3d.module.js';
import { InstancedMesh } from '../../src/objects/InstancedMesh.js';
import { SkinnedMesh } from '../../src/objects/SkinnedMesh.js';
import { Bone } from '../../src/objects/Bone.js';
import { Skeleton } from '../../src/objects/Skeleton.js';
import { AnimationClip } from '../../src/animation/AnimationClip.js';
import { convertMaterial } from '../../src/materials/convertMaterial.js';
import { Painter } from '../../src/paint/Painter.js';
import { getMeshPrimaryMaterial, unwrapSmartAtlas, getPaintTriData } from '../../src/paint/uvAtlas.js';

function isHelperNode(o) {
  return Boolean(
    !o ||
      o.isGizmo ||
      o.isTransformGizmo ||
      o.isFloor ||
      o.isGridHelper ||
      o.isSkeletonHelper ||
      o.isCameraHelper ||
      o.isParticleMesh
  );
}

function isExportableSubtreeNode(node) {
  if (!node || isHelperNode(node)) return false;
  if (node.exportable === false) return false;
  if (node.userData && node.userData.exportable === false) return false;
  return true;
}

function cloneMaterialSafely(mat) {
  if (!mat) return null;
  if (Array.isArray(mat)) {
    return mat.map((item) => (item ? cloneMaterialSafely(item) : null));
  }
  if (typeof mat.clone === 'function') {
    return mat.clone();
  }
  return convertMaterial(mat);
}

function createTempVertexColorTexture(mesh, resolution = 512) {
  const geo = mesh?.geometry;
  const colAttr = geo?.attributes?.color;
  if (!geo || !colAttr || !colAttr.array) return null;

  if (!geo.attributes.uv || geo.attributes.uv.count < 3) {
    unwrapSmartAtlas(geo);
  }
  const td = getPaintTriData(mesh, resolution, resolution, true);
  if (!td || !td.pixelTriOwner || !td.triUvData) return null;

  const W = resolution;
  const H = resolution;
  const data = new Uint8Array(W * H * 4);
  const owner = td.pixelTriOwner;
  const gutter = td.gutterSource;
  const idx = td.idx;
  const triData = td.triUvData;
  const cArr = colAttr.array;
  const stride = colAttr.itemSize >= 4 ? 4 : 3;
  const mat = getMeshPrimaryMaterial(mesh);
  const mr = mat?.color ? mat.color.r : 1;
  const mg = mat?.color ? mat.color.g : 1;
  const mb = mat?.color ? mat.color.b : 1;

  for (let py = 0; py < H; py++) {
    const pv = (py + 0.5) / H;
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const pIdx = row + px;
      const t = owner[pIdx];
      if (t < 0) continue;
      const t3 = t * 3;
      const ia = idx ? idx[t3] : t3;
      const ib = idx ? idx[t3 + 1] : t3 + 1;
      const ic = idx ? idx[t3 + 2] : t3 + 2;

      let w0 = 1 / 3;
      let w1 = 1 / 3;
      let w2 = 1 / 3;
      if (td.triUvValid?.[t]) {
        const uo = t * 11;
        const pu = (px + 0.5) / W;
        const du = pu - triData[uo];
        const dv = pv - triData[uo + 1];
        const a1 = Math.max(0, Math.min(1, (du * triData[uo + 5] - triData[uo + 4] * dv) * triData[uo + 6]));
        const a2 = Math.max(0, Math.min(1, (triData[uo + 2] * dv - du * triData[uo + 3]) * triData[uo + 6]));
        const a0 = Math.max(0, 1 - a1 - a2);
        const sum = a0 + a1 + a2 || 1;
        w0 = a0 / sum;
        w1 = a1 / sum;
        w2 = a2 / sum;
      }

      const ca = ia * stride;
      const cb = ib * stride;
      const cc = ic * stride;
      const r = (cArr[ca] * w0 + cArr[cb] * w1 + cArr[cc] * w2) * mr;
      const g = (cArr[ca + 1] * w0 + cArr[cb + 1] * w1 + cArr[cc + 1] * w2) * mg;
      const b = (cArr[ca + 2] * w0 + cArr[cb + 2] * w1 + cArr[cc + 2] * w2) * mb;
      const po = pIdx * 4;
      data[po] = Math.max(0, Math.min(255, Math.round(r * 255)));
      data[po + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
      data[po + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
      data[po + 3] = 255;
    }
  }

  if (gutter) {
    for (let i = 0; i < W * H; i++) {
      if (owner[i] !== -1) continue;
      const srcIdx = gutter[i];
      if (srcIdx < 0) continue;
      const po = i * 4;
      const so = srcIdx * 4;
      data[po] = data[so];
      data[po + 1] = data[so + 1];
      data[po + 2] = data[so + 2];
      data[po + 3] = data[so + 3];
    }
  }

  const tex = new Texture(null, {
    mipmaps: [{ data, width: W, height: H }],
    width: W,
    height: H,
    wrapS: 'clamp',
    wrapT: 'clamp',
    flipY: false,
    colorSpace: 'srgb',
  });
  tex.needsUpdate = true;
  return tex;
}

/**
 * Inspecciona el objetivo a exportar para detectar cuántas texturas o mallas pintadas/coloreadas contiene.
 */
export function inspectExportTextureStats(target) {
  let meshCount = 0;
  let texturedOrColoredMeshCount = 0;
  const distinctTextures = new Set();

  if (target && typeof target.traverse === 'function') {
    target.traverse((node) => {
      if (!node || !node.isMesh || !isExportableSubtreeNode(node)) return;
      meshCount++;
      const mat = getMeshPrimaryMaterial(node);
      let meshHasVisualSurface = false;
      if (mat) {
        const maps = [
          mat.map,
          mat.normalMap,
          mat.roughnessMap,
          mat.metalnessMap,
          mat.metallicRoughnessMap,
          mat.aoMap,
          mat.emissiveMap,
        ];
        for (const tex of maps) {
          if (tex) {
            distinctTextures.add(tex);
            meshHasVisualSurface = true;
          }
        }
        if (mat.color && (mat.color.r < 0.99 || mat.color.g < 0.99 || mat.color.b < 0.99)) {
          meshHasVisualSurface = true;
        }
      }
      if (node.geometry?.attributes?.color && mat?.vertexColors) {
        meshHasVisualSurface = true;
      }
      if (meshHasVisualSurface) {
        texturedOrColoredMeshCount++;
      }
    });
  }

  const distinctTexCount = distinctTextures.size;
  const hasMultipleTextures =
    distinctTexCount > 1 ||
    (distinctTexCount >= 1 && texturedOrColoredMeshCount > 1) ||
    (meshCount > 1 && texturedOrColoredMeshCount > 1);

  return {
    meshCount,
    distinctTexCount,
    texturedOrColoredMeshCount,
    hasMultipleTextures,
  };
}

/**
 * Clona no destructivamente el objetivo de exportación, fusiona todas las texturas/colores
 * de sus mallas en un único atlas UV compartido y devuelve el nuevo objetivo junto a `dispose()`.
 */
export function createMergedTexturesExportTarget(target, animations = [], opts = {}) {
  const nodeMap = new Map();
  const clonedGeos = new Set();
  const clonedMats = new Set();
  const tempTextures = new Set();
  const clonedMeshes = [];

  const trackMat = (mat) => {
    if (!mat) return;
    if (Array.isArray(mat)) {
      for (const item of mat) if (item) clonedMats.add(item);
    } else {
      clonedMats.add(mat);
    }
  };

  const cloneExportNode = (src) => {
    if (!isExportableSubtreeNode(src)) return null;
    let clone;
    const cGeo = src.geometry ? src.geometry.clone() : null;
    if (cGeo) clonedGeos.add(cGeo);
    const cMat = src.material ? cloneMaterialSafely(src.material) : null;
    trackMat(cMat);

    if (src.isSkinnedMesh) {
      clone = new SkinnedMesh(cGeo, cMat);
    } else if (src.isInstancedMesh) {
      const maxCount = src.instanceMatrix ? ((src.instanceMatrix.array.length / 16) | 0) : (src.count || 0);
      clone = new InstancedMesh(cGeo, cMat, Math.max(maxCount, src.count || 0));
      clone.count = src.count;
      clone.cullInstances = src.cullInstances !== false;
      if (src.instanceMatrix) {
        clone.instanceMatrix.array.set(src.instanceMatrix.array.subarray(0, clone.instanceMatrix.array.length));
        clone.instanceMatrix.needsUpdate = true;
      }
    } else if (src.isMesh) {
      clone = new Mesh(cGeo, cMat);
    } else if (src.isBone) {
      clone = new Bone();
      clone.length = src.length;
    } else if (typeof src.clone === 'function' && !src.isScene) {
      clone = src.clone(false);
    } else {
      clone = new Object3D();
    }

    clone.name = src.name || '';
    clone.visible = src.visible !== false;
    clone.castShadow = src.castShadow;
    clone.receiveShadow = src.receiveShadow;
    clone.pickable = src.pickable !== false;
    clone.exportable = src.exportable !== false;
    clone.userData = { ...(src.userData || {}) };
    if (clone.position && src.position) clone.position.copy(src.position);
    if (clone.pivot && src.pivot) clone.pivot.copy(src.pivot);
    if (clone.quaternion && src.quaternion) clone.quaternion.copy(src.quaternion);
    if (clone.scale && src.scale) clone.scale.copy(src.scale);
    clone.matrixAutoUpdate = src.matrixAutoUpdate;

    if (src.isMesh) {
      clone.frustumCulled = src.frustumCulled;
      clone.renderOrder = src.renderOrder;
      if (Array.isArray(src.morphTargetInfluences)) clone.morphTargetInfluences = src.morphTargetInfluences.slice();
      if (src.morphTargetDictionary) clone.morphTargetDictionary = { ...src.morphTargetDictionary };
      if (Painter.isPaintable(clone) && getMeshPrimaryMaterial(clone)) {
        clonedMeshes.push(clone);
      }
    }

    nodeMap.set(src, clone);
    for (const child of (src.children || [])) {
      const childClone = cloneExportNode(child);
      if (childClone) clone.add(childClone);
    }
    return clone;
  };

  let rootClone;
  if (target?.isScene) {
    rootClone = new Scene({
      backgroundMode: target.backgroundMode,
      environment: target.environment,
      environmentIntensity: target.environmentIntensity,
      environmentPreset: target.environmentPreset,
    });
    rootClone.name = target.name || 'escena_made3d';
    const exportables = typeof target.getExportables === 'function'
      ? target.getExportables({ recursive: false, onlyVisible: false })
      : (target.children || []);
    for (const ch of exportables) {
      const chClone = cloneExportNode(ch);
      if (chClone) rootClone.add(chClone);
    }
  } else {
    rootClone = cloneExportNode(target);
  }

  if (rootClone && typeof rootClone.updateMatrixWorld === 'function') {
    rootClone.updateMatrixWorld(true);
  }

  // Remapear esqueletos hacia los huesos clonados
  if (target && typeof target.traverse === 'function') {
    const skeletons = new Map();
    target.traverse((o) => {
      if (!o || !o.isSkinnedMesh || !o.skeleton) return;
      const clonedSkinned = nodeMap.get(o);
      if (!clonedSkinned) return;
      let sk = skeletons.get(o.skeleton);
      if (!sk) {
        const mappedBones = (o.skeleton.bones || []).map((b) => nodeMap.get(b) || b);
        sk = new Skeleton(
          mappedBones,
          (o.skeleton.boneInverses || []).map((m) => (m && typeof m.clone === 'function' ? m.clone() : m))
        );
        skeletons.set(o.skeleton, sk);
      }
      clonedSkinned.gpuSkinning = o.gpuSkinning;
      clonedSkinned.bind(sk, o.bindMatrix, o.skinPad);
      if (o._bind) clonedSkinned._bind = o._bind.slice();
      if (o._bindNormal) clonedSkinned._bindNormal = o._bindNormal.slice();
    });
  }

  // Si hay mallas con colores por vértice sin textura de mapa, los horneamos en mapa temporal para fusionarlos
  for (const mesh of clonedMeshes) {
    const mat = getMeshPrimaryMaterial(mesh);
    if (!mat) continue;
    if (!mat.map && mat.vertexColors && mesh.geometry?.attributes?.color) {
      const bakedTex = createTempVertexColorTexture(mesh, 512);
      if (bakedTex) {
        tempTextures.add(bakedTex);
        mat.map = bakedTex;
        mat.vertexColors = false;
        if (mat.color && typeof mat.color.setHex === 'function') mat.color.setHex(0xffffff);
      }
    }
  }

  let sharedTex = null;
  if (clonedMeshes.length > 0) {
    const dim = Number(opts.resolution) || (clonedMeshes.length > 4 ? 2048 : 1024);
    const atlasName = `${(opts.baseName || 'modelo').replace(/\s+/g, '_')}_merged`;
    sharedTex = Painter.packSharedFolderUvAtlas(clonedMeshes, {
      width: dim,
      height: dim,
      preserveExisting: true,
      baseColor: '#ffffff',
      name: atlasName,
    });
    for (const mesh of clonedMeshes) {
      const mat = getMeshPrimaryMaterial(mesh);
      if (mat && mat.vertexColors) {
        mat.vertexColors = false;
      }
    }
  }

  // Remapear clips de animación a los nodos clonados
  const remappedClips = (Array.isArray(animations) ? animations : []).map((clip) => {
    if (!clip) return clip;
    const remappedTracks = (clip.tracks || []).map((tr) => {
      if (!tr) return tr;
      const clonedTrack = Object.create(Object.getPrototypeOf(tr));
      Object.assign(clonedTrack, tr);
      if (tr.target && nodeMap.has(tr.target)) {
        clonedTrack.target = nodeMap.get(tr.target);
      }
      return clonedTrack;
    });
    return new AnimationClip(clip.name, clip.duration, remappedTracks);
  });

  const dispose = () => {
    if (sharedTex && typeof sharedTex.dispose === 'function') {
      sharedTex.dispose();
    }
    for (const tex of tempTextures) {
      tex?.dispose?.();
    }
    for (const geo of clonedGeos) {
      geo?.dispose?.();
    }
    for (const mat of clonedMats) {
      mat?.dispose?.();
    }
    clonedGeos.clear();
    clonedMats.clear();
    tempTextures.clear();
    nodeMap.clear();
  };

  return {
    target: rootClone || target,
    animations: remappedClips,
    sharedTexture: sharedTex,
    dispose,
  };
}
