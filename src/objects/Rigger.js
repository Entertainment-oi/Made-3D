import { Vec3 } from '../math/Vec3.js';
import { Mat4 } from '../math/Mat4.js';
import { clientToLocalPoint } from '../core/viewportCoords.js';
import { BufferAttribute } from '../geometry/BufferAttribute.js';
import { SphereGeometry } from '../geometry/primitives.js';
import { StandardMaterial } from '../materials/BuiltinMaterials.js';
import { Bone } from './Bone.js';
import { Skeleton } from './Skeleton.js';
import { SkeletonHelper } from './SkeletonHelper.js';
import { SkinnedMesh } from './SkinnedMesh.js';
import {
  _vC,
  _vD,
  clamp,
  collectRigBones,
  collectRigContext,
  collectRigMeshes,
  getBoneTipWorld,
  getMirrorCenterThreshold,
  hasChildBone,
  isPointOnMirrorCenter,
  isRigMesh,
  isSkinnedWithWeights,
  mirrorWorldPoint,
  orientBoneWorld,
  pickRigSurface,
  projectScreenToWorldPlane,
  rootLocalToWorld,
  setBoneWorldPosition,
  worldToRootLocal,
} from './rigging/rigMath.js';
import {
  RIG_STRENGTH_MIN,
  RIG_STRENGTH_MAX,
  applyWeightBrushAt,
  bindMeshesToSkeleton,
  computeAutoSkinWeights,
  formatRigStrength,
  rigSliderToStrength,
  rigStrengthToSlider,
  updateMeshWeightHeatmap,
  weightToHeatRgb,
} from './rigging/skinWeights.js';
import {
  drawBoneDiamond,
  drawBrushCircle2D,
  drawRigOverlay,
  getScreenEndpoints,
  pickBoneSegment2D,
  pickEndpoint2D,
  renderRigOverlay,
} from './rigging/rigOverlay.js';
import { createSampleIkModel } from './rigging/ikSampleModel.js';

export {
  RIG_STRENGTH_MIN,
  RIG_STRENGTH_MAX,
  computeAutoSkinWeights,
  weightToHeatRgb,
  updateMeshWeightHeatmap,
  applyWeightBrushAt,
  bindMeshesToSkeleton,
  rigSliderToStrength,
  rigStrengthToSlider,
  formatRigStrength,
};

/**
 * Herramienta interactiva de rigging y pintura de pesos de Made3D.
 *
 * Encapsula toda la lógica de dominio sin depender del DOM del editor:
 * - Creación rápida de huesos en cadena, espejo (`_L` / `_R`) e imán centrado dentro de la malla.
 * - Cálculo automático de pesos (`computeAutoSkinWeights`) y fijado a `SkinnedMesh` (`bindRig`).
 * - Pintura y borrado de pesos con mapa de calor por vértice (`applyWeightBrushAt`).
 * - Dibujo del overlay 2D de huesos y brocha, y manejo opcional de eventos de puntero vía `attach()`.
 */
export class Rigger {
  constructor(opts = {}) {
    this.enabled = Boolean(opts.enabled);
    this.boneTool = Boolean(opts.boneTool);
    this.mirror = Boolean(opts.mirror);
    this.magnet = Boolean(opts.magnet);
    this.weightPaint = Boolean(opts.weightPaint);
    this.weightBrushMode = opts.weightBrushMode === 'erase' || opts.weightBrushMode === 'smooth'
      ? opts.weightBrushMode
      : (opts.eraser ? 'erase' : 'paint');
    this.brushSize = opts.brushSize ?? 0.4;
    this.brushStrength = opts.brushStrength ?? 0.2;

    this.activeTipBone = null;
    this.activeTipAttach = 'head';
    this.selectedBone = null;
    this.hover = null;
    this.isPainting = false;

    this._mirrorPairs = new WeakMap();
    this._savedWeightState = new WeakMap();
    this._savedBonePoses = new Map();
    this._weightPaintMeshes = new Set();
    this._pointers = new Set();
    this._pointerState = null;
    this._attached = null;
    this._cleanup = null;
  }

  get eraser() {
    return this.weightBrushMode === 'erase';
  }

  set eraser(on) {
    if (on) this.weightBrushMode = 'erase';
    else if (this.weightBrushMode === 'erase') this.weightBrushMode = 'paint';
  }

  static isRigMesh(m) {
    return isRigMesh(m);
  }

  static isSkinnedWithWeights(mesh) {
    return isSkinnedWithWeights(mesh);
  }

  static hasChildBone(bone) {
    return hasChildBone(bone);
  }

  static collectMeshes(root) {
    return collectRigMeshes(root);
  }

  static collectBones(root, extraMeshes = []) {
    return collectRigBones(root, extraMeshes);
  }

  static collectContext(root, selected = null, isNodeValid = null) {
    return collectRigContext(root, selected, isNodeValid);
  }

  static worldToRootLocal(root, worldPt, out = new Vec3()) {
    return worldToRootLocal(root, worldPt, out);
  }

  static rootLocalToWorld(root, localPt, out = new Vec3()) {
    return rootLocalToWorld(root, localPt, out);
  }

  static mirrorWorldPoint(root, worldPt, out = new Vec3()) {
    return mirrorWorldPoint(root, worldPt, out);
  }

  static getMirrorCenterThreshold(root, primaryMesh = null) {
    return getMirrorCenterThreshold(root, primaryMesh);
  }

  static isPointOnMirrorCenter(root, worldPt, primaryMesh = null) {
    return isPointOnMirrorCenter(root, worldPt, primaryMesh);
  }

  static orientBoneWorld(bone, worldHead, worldTail) {
    return orientBoneWorld(bone, worldHead, worldTail);
  }

  static setBoneWorldPosition(bone, worldPt, keepWorldRotation = false) {
    return setBoneWorldPosition(bone, worldPt, keepWorldRotation);
  }

  static getBoneTipWorld(bone, attach = 'tail', out = new Vec3()) {
    return getBoneTipWorld(bone, attach, out);
  }

  static pickSurface(camera, ndcX, ndcY, meshes, opts = {}) {
    return pickRigSurface(camera, ndcX, ndcY, meshes, opts);
  }

  static getScreenEndpoints(bones, camera, W, H) {
    return getScreenEndpoints(bones, camera, W, H);
  }

  static pickEndpoint2D(localX, localY, W, H, camera, bones, opts = {}) {
    return pickEndpoint2D(localX, localY, W, H, camera, bones, opts);
  }

  static pickBoneSegment2D(localX, localY, W, H, camera, bones, opts = {}) {
    return pickBoneSegment2D(localX, localY, W, H, camera, bones, opts);
  }

  _nextBoneName(bones, suffix = '') {
    const existing = new Set((bones || []).map((b) => b.name));
    let idx = (bones?.length || 0) + 1;
    while (existing.has(`Hueso ${idx}${suffix}`)) idx++;
    return `Hueso ${idx}${suffix}`;
  }

  _isNodeAlive(node) {
    if (!node) return false;
    const cfg = this._attached;
    if (cfg && typeof cfg.isNodeAlive === 'function') {
      return Boolean(cfg.isNodeAlive(node));
    }
    const scene = cfg && typeof cfg.getScene === 'function' ? cfg.getScene() : cfg?.scene;
    if (!scene) return true;
    let cur = node;
    while (cur) {
      if (cur === scene) return true;
      cur = cur.parent;
    }
    return false;
  }

  _invalidateScene(opts = {}) {
    const cfg = this._attached || {};
    const scene = opts.scene || (typeof cfg.getScene === 'function' ? cfg.getScene() : cfg.scene);
    const gizmo = opts.gizmo || (typeof cfg.getGizmo === 'function' ? cfg.getGizmo() : cfg.gizmo);
    const picker = opts.picker || (typeof cfg.getPicker === 'function' ? cfg.getPicker() : cfg.picker);
    const mixer = opts.mixer || (typeof cfg.getMixer === 'function' ? cfg.getMixer() : cfg.mixer);
    SkeletonHelper.invalidateScene(scene, { gizmo, picker, mixer });
    if (typeof cfg.onInvalidate === 'function') cfg.onInvalidate();
  }

  _emitStatus(msg, isWarn = false) {
    if (msg && this._attached && typeof this._attached.onStatus === 'function') {
      this._attached.onStatus(msg, isWarn);
    }
  }

  _emitStateChange() {
    if (this._attached && typeof this._attached.onStateChange === 'function') {
      this._attached.onStateChange(this);
    }
  }

  setBrushSize(v) {
    const num = Number(v);
    if (!Number.isFinite(num)) return this.brushSize;
    this.brushSize = clamp(num, 0.05, 3.0);
    return this.brushSize;
  }

  setBrushStrength(v) {
    const num = Number(v);
    if (!Number.isFinite(num)) return this.brushStrength;
    this.brushStrength = clamp(num, 0.001, 1.0);
    return this.brushStrength;
  }

  setMirror(on) {
    this.mirror = Boolean(on);
    return this.mirror;
  }

  setMagnet(on) {
    this.magnet = Boolean(on);
    return this.magnet;
  }

  setWeightBrushMode(mode) {
    this.weightBrushMode = mode === 'erase' || mode === 'smooth' ? mode : 'paint';
    return this.weightBrushMode;
  }

  setEraser(on) {
    this.setWeightBrushMode(on ? 'erase' : 'paint');
    return this.eraser;
  }

  resolveMirrorBone(bone, bones = [], root = null, primaryMesh = null) {
    if (!bone || !bones || !bones.length) return null;
    const boneSet = new Set(bones);

    const paired = this._mirrorPairs.get(bone);
    if (paired && boneSet.has(paired) && this._isNodeAlive(paired)) {
      return paired;
    }

    const name = typeof bone.name === 'string' ? bone.name : '';
    if (name) {
      const candidates = new Set();
      const suffixMatch = name.match(/^(.*)([._:\-\s])([LlRr])$/);
      if (suffixMatch) {
        const opp = suffixMatch[3] === 'L' ? 'R' : suffixMatch[3] === 'R' ? 'L' : suffixMatch[3] === 'l' ? 'r' : 'l';
        candidates.add(`${suffixMatch[1]}${suffixMatch[2]}${opp}`);
      }
      const prefixMatch = name.match(/^([LlRr])([._:\-\s])(.*)$/);
      if (prefixMatch) {
        const opp = prefixMatch[1] === 'L' ? 'R' : prefixMatch[1] === 'R' ? 'L' : prefixMatch[1] === 'l' ? 'r' : 'l';
        candidates.add(`${opp}${prefixMatch[2]}${prefixMatch[3]}`);
      }
      const wordMatch = name.replace(/(Left|Right|LEFT|RIGHT|left|right|Izq|Der|IZQ|DER|izq|der)/g, (tok) => {
        if (tok === 'Left') return 'Right';
        if (tok === 'Right') return 'Left';
        if (tok === 'LEFT') return 'RIGHT';
        if (tok === 'RIGHT') return 'LEFT';
        if (tok === 'left') return 'right';
        if (tok === 'right') return 'left';
        if (tok === 'Izq') return 'Der';
        if (tok === 'Der') return 'Izq';
        if (tok === 'IZQ') return 'DER';
        if (tok === 'DER') return 'IZQ';
        if (tok === 'izq') return 'der';
        return 'izq';
      });
      if (wordMatch !== name) candidates.add(wordMatch);

      if (candidates.size > 0) {
        for (const cand of bones) {
          if (cand && cand !== bone && candidates.has(cand.name)) {
            return cand;
          }
        }
      }
    }

    const refRoot = root || primaryMesh;
    if (refRoot) {
      bone.updateWorldMatrix(true, false);
      const boneWorld = bone.getWorldPosition(new Vec3());
      const localBone = worldToRootLocal(refRoot, boneWorld, new Vec3());
      const centerThresh = getMirrorCenterThreshold(refRoot, primaryMesh);
      if (Math.abs(localBone.x) <= centerThresh) {
        return bone;
      }

      const targetLocalX = -localBone.x;
      const targetLocalY = localBone.y;
      const targetLocalZ = localBone.z;
      const maxTolerance = Math.max(0.15, Math.abs(localBone.x) * 0.65);
      let bestBone = null;
      let bestDist = Infinity;

      for (const cand of bones) {
        if (!cand || cand === bone || !cand.isBone) continue;
        cand.updateWorldMatrix(true, false);
        const candLocal = worldToRootLocal(refRoot, cand.getWorldPosition(_vD), _vC);
        const dist = Math.hypot(
          candLocal.x - targetLocalX,
          candLocal.y - targetLocalY,
          candLocal.z - targetLocalZ
        );
        if (dist <= maxTolerance && dist < bestDist) {
          bestDist = dist;
          bestBone = cand;
        }
      }
      if (bestBone) return bestBone;
    }

    return null;
  }

  applyWeightBrushStrokeAt(skMesh, hitPoint, bone, root = null) {
    if (!skMesh || !hitPoint) return false;
    const mode = this.weightBrushMode;
    if (mode !== 'smooth' && !bone) return false;

    let anyChanged = applyWeightBrushAt(
      skMesh,
      hitPoint,
      bone,
      this.brushSize,
      this.brushStrength,
      mode,
      { refreshHeatmap: true }
    );

    if (this.mirror) {
      const mirrorRoot = root || skMesh;
      const mirrorPt = mirrorWorldPoint(mirrorRoot, hitPoint, new Vec3());
      const overlapCenter = hitPoint.distanceTo(mirrorPt) < this.brushSize * 0.35;
      const bones = skMesh.skeleton?.bones || [];

      if (mode === 'smooth') {
        if (!overlapCenter) {
          const mirrorChanged = applyWeightBrushAt(
            skMesh,
            mirrorPt,
            bone,
            this.brushSize,
            this.brushStrength,
            'smooth',
            { refreshHeatmap: true }
          );
          if (mirrorChanged) anyChanged = true;
        }
      } else {
        const mirrorBone = this.resolveMirrorBone(bone, bones, mirrorRoot, skMesh);
        if (mirrorBone && !(mirrorBone === bone && overlapCenter)) {
          const mirrorChanged = applyWeightBrushAt(
            skMesh,
            mirrorPt,
            mirrorBone,
            this.brushSize,
            this.brushStrength,
            mode,
            { refreshHeatmap: mirrorBone === bone }
          );
          if (mirrorChanged) {
            anyChanged = true;
            if (mirrorBone !== bone) {
              updateMeshWeightHeatmap(skMesh, bone);
            }
          }
        }
      }
    }

    return anyChanged;
  }

  setBoneTool(on, sceneForRestore = null) {
    const next = Boolean(on);
    this.boneTool = next;
    if (next && this.weightPaint) {
      this.weightPaint = false;
      this.hover = null;
      this.restoreWeightPaint(sceneForRestore);
    }
    return this.boneTool;
  }

  setWeightPaint(on, context = null, sceneForRestore = null) {
    const next = Boolean(on);
    if (next) {
      if (!context || !context.hasSkinnedWeights) {
        return { ok: false, message: 'Fija primero un esqueleto a la malla para editar sus pesos.' };
      }
      this.boneTool = false;
      this.weightPaint = true;
      this.enterWeightPaint(context);
      return {
        ok: true,
        message: `Pesos activo (${this.selectedBone?.name || 'Hueso'}). Pinta en la malla o toca otro hueso.`,
      };
    }
    this.weightPaint = false;
    this.hover = null;
    this.restoreWeightPaint(sceneForRestore || context?.skinnedMeshes);
    return { ok: true, message: 'Editor de pesos cerrado.' };
  }

  _getNodeDepth(node) {
    let depth = 0;
    let p = node?.parent || null;
    while (p) {
      depth++;
      p = p.parent;
    }
    return depth;
  }

  _captureAndResetBindPose(context) {
    const meshes = context?.skinnedMeshes;
    if (!meshes || !meshes.length) return false;

    const meshWorld = new Mat4();
    const bindInv = new Mat4();
    const invBoneInv = new Mat4();
    const curSkin = new Mat4();
    const targetWorld = new Mat4();
    const parentInv = new Mat4();
    const localMat = new Mat4();

    const boneTargets = new Map();
    let needsReset = false;

    for (const sm of meshes) {
      const sk = sm?.skeleton;
      if (!sk || !Array.isArray(sk.bones) || !sk.bones.length) continue;
      this._weightPaintMeshes.add(sm);

      sm.updateWorldMatrix(true, false);
      meshWorld.copy(sm.matrixWorld);
      bindInv.copyInverse(sm.bindMatrix);

      for (let i = 0; i < sk.bones.length; i++) {
        const bone = sk.bones[i];
        const inv = sk.boneInverses?.[i];
        if (!bone || !inv) continue;

        const ie = inv.elements;
        const det3 =
          ie[0] * (ie[5] * ie[10] - ie[9] * ie[6]) -
          ie[4] * (ie[1] * ie[10] - ie[9] * ie[2]) +
          ie[8] * (ie[1] * ie[6] - ie[5] * ie[2]);
        if (!Number.isFinite(det3) || Math.abs(det3) <= 1e-12) continue;

        bone.updateWorldMatrix(true, false);
        curSkin.multiplyMatrices(bone.matrixWorld, inv).multiply(sm.bindMatrix);

        let maxDiff = 0;
        const ce = curSkin.elements;
        const me = meshWorld.elements;
        for (let k = 0; k < 16; k++) {
          const d = Math.abs(ce[k] - me[k]);
          if (d > maxDiff) maxDiff = d;
        }
        if (maxDiff > 1e-3) needsReset = true;

        if (!boneTargets.has(bone)) {
          invBoneInv.copyInverse(inv);
          const tw = new Mat4().multiplyMatrices(meshWorld, bindInv).multiply(invBoneInv);
          boneTargets.set(bone, tw);
        }
      }
    }

    if (!needsReset || !boneTargets.size) return false;

    for (const bone of boneTargets.keys()) {
      if (!this._savedBonePoses.has(bone)) {
        this._savedBonePoses.set(bone, {
          position: bone.position.clone(),
          quaternion: bone.quaternion.clone(),
          scale: bone.scale.clone(),
        });
      }
    }

    const sortedBones = Array.from(boneTargets.keys()).sort(
      (a, b) => this._getNodeDepth(a) - this._getNodeDepth(b)
    );

    for (const bone of sortedBones) {
      targetWorld.copy(boneTargets.get(bone));
      if (bone.parent) {
        bone.parent.updateWorldMatrix(true, false);
        parentInv.copyInverse(bone.parent.matrixWorld);
        localMat.multiplyMatrices(parentInv, targetWorld);
      } else {
        localMat.copy(targetWorld);
      }
      localMat.decompose(bone.position, bone.quaternion, bone.scale);
      bone.updateMatrixWorld(true, false);
    }

    for (const sm of meshes) {
      if (sm?.skeleton) {
        sm.skeleton.update();
        sm.refreshSkinning();
      }
    }
    return true;
  }

  _restoreBonePoses(target = null) {
    if (!this._savedBonePoses.size) {
      this._weightPaintMeshes.clear();
      return false;
    }

    const sortedBones = Array.from(this._savedBonePoses.keys()).sort(
      (a, b) => this._getNodeDepth(a) - this._getNodeDepth(b)
    );

    for (const bone of sortedBones) {
      const pose = this._savedBonePoses.get(bone);
      if (!bone || !pose) continue;
      bone.position.copy(pose.position);
      bone.quaternion.copy(pose.quaternion);
      bone.scale.copy(pose.scale);
      bone.updateMatrixWorld(true, false);
    }
    this._savedBonePoses.clear();

    const refreshed = new Set();
    const refreshMesh = (sm) => {
      if (!sm || !sm.isSkinnedMesh || !sm.skeleton || refreshed.has(sm)) return;
      refreshed.add(sm);
      sm.skeleton.update();
      sm.refreshSkinning();
    };

    for (const sm of this._weightPaintMeshes) {
      refreshMesh(sm);
    }
    this._weightPaintMeshes.clear();

    if (Array.isArray(target)) {
      for (const m of target) refreshMesh(m);
    } else if (target && typeof target.traverse === 'function') {
      target.traverse(refreshMesh);
    } else if (target) {
      refreshMesh(target);
    }
    return true;
  }

  enterWeightPaint(context) {
    if (!context || !context.hasSkinnedWeights) return false;

    this._captureAndResetBindPose(context);

    if (!this.selectedBone || !context.skinnedMeshes.some((sm) => sm.skeleton.bones.includes(this.selectedBone))) {
      this.selectedBone = context.skinnedMeshes[0]?.skeleton?.bones?.[0] || null;
    }

    for (const sm of context.skinnedMeshes) {
      const vCount = sm.geometry?.attributes?.position?.count || 0;
      let saved = this._savedWeightState.get(sm);
      if (!saved) {
        const origColorAttr = sm.geometry?.attributes?.color || null;
        const heatmapAttr = new BufferAttribute(new Float32Array(vCount * 3), 3);
        saved = {
          material: sm.material,
          colorAttr: origColorAttr,
          heatmapAttr,
        };
        this._savedWeightState.set(sm, saved);
        sm.material = new StandardMaterial({
          color: 0xffffff,
          vertexColors: true,
          shininess: 16,
        });
      } else if (!saved.heatmapAttr || saved.heatmapAttr.count !== vCount) {
        saved.heatmapAttr = new BufferAttribute(new Float32Array(vCount * 3), 3);
      }
      if (sm.geometry) {
        sm.geometry.attributes.color = saved.heatmapAttr;
      }
      updateMeshWeightHeatmap(sm, this.selectedBone);
    }
    return true;
  }

  restoreWeightPaint(sceneOrMeshes = null) {
    const restoreNode = (n) => {
      if (!n) return;
      const saved = this._savedWeightState.get(n);
      if (!saved) return;
      n.material = saved.material;
      if (n.geometry) {
        if (saved.colorAttr) {
          n.geometry.attributes.color = saved.colorAttr;
          saved.colorAttr.needsUpdate = true;
        } else {
          delete n.geometry.attributes.color;
        }
      }
      this._savedWeightState.delete(n);
    };

    const target = sceneOrMeshes
      || (this._attached && (typeof this._attached.getScene === 'function' ? this._attached.getScene() : this._attached.scene));
    if (target) {
      if (Array.isArray(target)) {
        for (const m of target) restoreNode(m);
      } else if (typeof target.traverse === 'function') {
        target.traverse(restoreNode);
      } else {
        restoreNode(target);
      }
    }
    this._restoreBonePoses(target);
  }

  refreshHeatmaps(context) {
    if (!this.weightPaint || !context) return false;
    for (const sm of context.skinnedMeshes) {
      if (this._savedWeightState.has(sm)) {
        updateMeshWeightHeatmap(sm, this.selectedBone);
      }
    }
    return true;
  }

  selectWeightBone(bone, context = null) {
    if (!bone || !bone.isBone) return false;
    this.selectedBone = bone;
    if (context) this.refreshHeatmaps(context);
    return true;
  }

  beginWeightStroke(skMesh) {
    if (!skMesh || !skMesh.geometry) return null;
    const si = skMesh.geometry.attributes.skinIndex;
    const sw = skMesh.geometry.attributes.skinWeight;
    if (!si || !sw) return null;
    return {
      skMesh,
      beforeIdx: si.array.slice(),
      beforeWt: sw.array.slice(),
      changed: false,
    };
  }

  endWeightStroke(stroke, opts = {}) {
    if (!stroke || !stroke.changed) return null;
    const skMesh = stroke.skMesh;
    const geo = skMesh.geometry;
    const afterIdx = geo.attributes.skinIndex.array.slice();
    const afterWt = geo.attributes.skinWeight.array.slice();
    const beforeIdx = stroke.beforeIdx;
    const beforeWt = stroke.beforeWt;
    const getContext = typeof opts.getContext === 'function' ? opts.getContext : null;

    const applyArrays = (idxArr, wtArr) => {
      const si = geo.attributes.skinIndex;
      const sw = geo.attributes.skinWeight;
      if (!si || !sw) return;
      si.array.set(idxArr);
      sw.array.set(wtArr);
      si.needsUpdate = true;
      sw.needsUpdate = true;
      skMesh.refreshSkinning();
      const ctx = getContext ? getContext() : null;
      if (ctx) this.refreshHeatmaps(ctx);
      else if (this.weightPaint) updateMeshWeightHeatmap(skMesh, this.selectedBone);
    };

    const label = this.weightBrushMode === 'erase'
      ? 'Borrar pesos'
      : this.weightBrushMode === 'smooth'
      ? 'Suavizar pesos'
      : 'Pintar pesos';

    return {
      type: 'weightPaint',
      label,
      undo: () => applyArrays(beforeIdx, beforeWt),
      redo: () => applyArrays(afterIdx, afterWt),
    };
  }

  tapBoneTool(localX, localY, W, H, camera, context, opts = {}) {
    const touch = Boolean(opts.touch);
    if (!context || !context.mesh) {
      return { action: 'noMesh', isWarn: true, message: 'Agrega o selecciona una malla primero para crear huesos.' };
    }

    const activeTip = this.activeTipBone && this._isNodeAlive(this.activeTipBone) ? this.activeTipBone : null;

    const ep = pickEndpoint2D(localX, localY, W, H, camera, context.allBones, { touch });
    if (ep) {
      if (activeTip && ep.bone === activeTip && (!ep.isTail || this.activeTipAttach === 'tail')) {
        this.activeTipBone = null;
        this.activeTipAttach = 'head';
        return {
          action: 'deselectTip',
          message: 'Hueso deseleccionado. Toca la malla para crear un hueso independiente o toca otro hueso.',
        };
      }

      if (
        activeTip &&
        ep.bone !== activeTip &&
        !(ep.bone.parent && ep.bone.parent.isBone) &&
        !(activeTip._isAncestor && activeTip._isAncestor(ep.bone))
      ) {
        const connectSingle = (parentBone, targetBone) => {
          targetBone.updateWorldMatrix(true, false);
          const worldPos = targetBone.getWorldPosition(new Vec3());
          const beforeParent = targetBone.parent;
          const beforeIndex = beforeParent ? beforeParent.children.indexOf(targetBone) : -1;
          const beforePos = targetBone.position.clone();
          const beforeQuat = targetBone.quaternion.clone();
          const beforeScale = targetBone.scale.clone();

          parentBone.add(targetBone);
          setBoneWorldPosition(targetBone, worldPos, true);

          return {
            bone: targetBone,
            beforeParent,
            beforeIndex,
            beforePos,
            beforeQuat,
            beforeScale,
            afterParent: parentBone,
            afterIndex: parentBone.children.indexOf(targetBone),
            afterPos: targetBone.position.clone(),
            afterQuat: targetBone.quaternion.clone(),
            afterScale: targetBone.scale.clone(),
          };
        };

        const recs = [connectSingle(activeTip, ep.bone)];

        if (this.mirror) {
          activeTip.updateWorldMatrix(true, false);
          const activeW = activeTip.getWorldPosition(new Vec3());
          let mParent = this._mirrorPairs.get(activeTip);
          if (!mParent) {
            if (isPointOnMirrorCenter(context.root, activeW, context.mesh)) {
              mParent = activeTip;
            } else {
              mParent = this.resolveMirrorBone(activeTip, context.allBones, context.root, context.mesh);
            }
          }
          let mTarget = this._mirrorPairs.get(ep.bone);
          if (!mTarget) {
            mTarget = this.resolveMirrorBone(ep.bone, context.allBones, context.root, context.mesh);
          }
          if (
            mParent &&
            mTarget &&
            this._isNodeAlive(mParent) &&
            this._isNodeAlive(mTarget) &&
            mParent !== mTarget &&
            mTarget !== ep.bone &&
            !(mTarget.parent && mTarget.parent.isBone) &&
            !(mParent._isAncestor && mParent._isAncestor(mTarget))
          ) {
            recs.push(connectSingle(mParent, mTarget));
          }
        }

        this.activeTipBone = ep.bone;
        this.activeTipAttach = 'head';
        this.selectedBone = ep.bone;
        this._invalidateScene(opts);

        const applyRec = (r, useAfter) => {
          const p = useAfter ? r.afterParent : r.beforeParent;
          const idx = useAfter ? r.afterIndex : r.beforeIndex;
          r.bone.removeFromParent();
          if (p) {
            const at = idx >= 0 ? Math.min(idx, p.children.length) : p.children.length;
            p.children.splice(at, 0, r.bone);
            r.bone.parent = p;
          }
          r.bone.position.copy(useAfter ? r.afterPos : r.beforePos);
          r.bone.quaternion.copy(useAfter ? r.afterQuat : r.beforeQuat);
          r.bone.scale.copy(useAfter ? r.afterScale : r.beforeScale);
          r.bone.updateMatrixWorld(true, true);
        };

        const command = {
          type: 'rigBoneConnect',
          label: 'Conectar huesos',
          undo: () => {
            for (let i = recs.length - 1; i >= 0; i--) applyRec(recs[i], false);
            this._invalidateScene(opts);
          },
          redo: () => {
            for (let i = 0; i < recs.length; i++) applyRec(recs[i], true);
            this._invalidateScene(opts);
          },
        };

        return {
          action: 'connectBones',
          bone: ep.bone,
          parentBone: activeTip,
          mirrorBone: recs[1]?.bone || null,
          command,
          message: `${activeTip.name} conectado con ${ep.bone.name}.`,
        };
      }

      this.activeTipBone = ep.bone;
      this.activeTipAttach = ep.attach || 'head';
      this.selectedBone = ep.bone;
      return {
        action: 'selectTip',
        bone: ep.bone,
        attach: this.activeTipAttach,
        message: `Hueso seleccionado (${ep.bone.name || 'Hueso'}). Toca la malla o un hueso libre para conectar.`,
      };
    }

    const ndcX = (localX / Math.max(1, W)) * 2 - 1;
    const ndcY = -(localY / Math.max(1, H)) * 2 + 1;
    const hit = pickRigSurface(camera, ndcX, ndcY, context.meshes, { magnet: this.magnet });
    if (!hit) {
      if (this.activeTipBone) {
        this.activeTipBone = null;
        this.activeTipAttach = 'head';
        return {
          action: 'deselectTip',
          message: 'Hueso deseleccionado. Toca la malla o un hueso para seguir editando.',
        };
      }
      return {
        action: 'miss',
        message: 'Toca sobre la malla (no el vacío) para colocar un hueso.',
      };
    }

    const worldPt = hit.point;
    const parentContainer = context.meshes.length === 1 && context.mesh ? context.mesh : context.root;
    if (!parentContainer) return { action: 'noContainer' };

    if (!activeTip) {
      const useMirror = this.mirror && !isPointOnMirrorCenter(context.root, worldPt, context.mesh);
      const b0 = new Bone();
      b0.name = this._nextBoneName(context.allBones, useMirror ? '_L' : '');
      parentContainer.add(b0);
      setBoneWorldPosition(b0, worldPt);

      const added = [{ obj: b0, parent: parentContainer, index: parentContainer.children.indexOf(b0) }];
      let bm = null;

      if (useMirror) {
        const mPt = mirrorWorldPoint(context.root, worldPt, new Vec3());
        bm = new Bone();
        bm.name = b0.name.replace(/_L$/, '_R');
        parentContainer.add(bm);
        setBoneWorldPosition(bm, mPt);
        this._mirrorPairs.set(b0, bm);
        this._mirrorPairs.set(bm, b0);
        added.push({ obj: bm, parent: parentContainer, index: parentContainer.children.indexOf(bm) });
      }

      this.activeTipBone = b0;
      this.activeTipAttach = 'head';
      this.selectedBone = b0;
      this._invalidateScene(opts);

      const command = {
        type: 'rigBoneAdd',
        label: 'Crear hueso',
        added,
        undo: () => {
          for (let i = added.length - 1; i >= 0; i--) {
            const { obj } = added[i];
            obj.removeFromParent();
          }
          this._invalidateScene(opts);
        },
        redo: () => {
          for (const { obj, parent, index } of added) {
            if (!parent.children.includes(obj)) {
              const at = index >= 0 ? Math.min(index, parent.children.length) : parent.children.length;
              parent.children.splice(at, 0, obj);
            }
            obj.parent = parent;
            obj.updateWorldMatrix(true, true);
          }
          this._invalidateScene(opts);
        },
      };

      return {
        action: 'startRoot',
        bone: b0,
        mirrorBone: bm,
        added,
        command,
        message: `${b0.name} colocado. Toca otro punto de la malla para crear y conectar el siguiente hueso.`,
      };
    }

    activeTip.updateWorldMatrix(true, false);
    const activeW = activeTip.getWorldPosition(new Vec3());
    const isSymmetricTarget = this.mirror && !isPointOnMirrorCenter(context.root, worldPt, context.mesh);

    let mirrorParent = null;
    if (isSymmetricTarget) {
      const twin = this._mirrorPairs.get(activeTip)
        || this.resolveMirrorBone(activeTip, context.allBones, context.root, context.mesh);
      if (twin && this._isNodeAlive(twin)) {
        mirrorParent = twin;
      } else if (isPointOnMirrorCenter(context.root, activeW, context.mesh)) {
        mirrorParent = activeTip;
      }
    }

    const bChild = new Bone();
    bChild.name = this._nextBoneName(context.allBones, mirrorParent ? '_L' : '');
    activeTip.add(bChild);
    setBoneWorldPosition(bChild, worldPt);

    const added = [{ obj: bChild, parent: activeTip, index: activeTip.children.indexOf(bChild) }];
    let bMirror = null;

    if (mirrorParent) {
      const mPt = mirrorWorldPoint(context.root, worldPt, new Vec3());
      bMirror = new Bone();
      bMirror.name = bChild.name.replace(/_L$/, '_R');
      mirrorParent.add(bMirror);
      setBoneWorldPosition(bMirror, mPt);
      this._mirrorPairs.set(bChild, bMirror);
      this._mirrorPairs.set(bMirror, bChild);
      added.push({ obj: bMirror, parent: mirrorParent, index: mirrorParent.children.indexOf(bMirror) });
    }

    this.activeTipBone = bChild;
    this.activeTipAttach = 'head';
    this.selectedBone = bChild;
    this._invalidateScene(opts);

    const command = {
      type: 'rigBoneAdd',
      label: 'Crear hueso conectado',
      added,
      undo: () => {
        for (let i = added.length - 1; i >= 0; i--) {
          added[i].obj.removeFromParent();
        }
        this._invalidateScene(opts);
      },
      redo: () => {
        for (const { obj, parent, index } of added) {
          if (!parent.children.includes(obj)) {
            const at = index >= 0 ? Math.min(index, parent.children.length) : parent.children.length;
            parent.children.splice(at, 0, obj);
          }
          obj.parent = parent;
          obj.updateWorldMatrix(true, true);
        }
        this._invalidateScene(opts);
      },
    };

    return {
      action: 'chainChild',
      bone: bChild,
      mirrorBone: bMirror,
      added,
      command,
      message: `${bChild.name} conectado a ${activeTip.name}.`,
    };
  }

  bindRig(context, options = {}) {
    this.restoreWeightPaint(options.scene || context?.skinnedMeshes);

    if (!context || !context.meshes || !context.meshes.length) {
      return { ok: false, isWarn: true, message: 'No hay una malla válida en la escena para fijar el esqueleto.' };
    }
    if (!context.allBones || !context.allBones.length) {
      return { ok: false, isWarn: true, message: 'Crea primero al menos un hueso con la herramienta "Hueso".' };
    }

    const res = bindMeshesToSkeleton(context.meshes, context.allBones, options);
    if (!res.ok) {
      return { ok: false, isWarn: true, message: 'No se pudo fijar el esqueleto.' };
    }

    this.boneTool = false;
    this.activeTipBone = null;
    this._invalidateScene(options);

    const undo = () => {
      this.restoreWeightPaint(options.scene || context?.skinnedMeshes);
      const undoMap = res.undo();
      this._invalidateScene(options);
      return undoMap;
    };

    const redo = () => {
      this.restoreWeightPaint(options.scene || context?.skinnedMeshes);
      const redoMap = res.redo();
      this._invalidateScene(options);
      return redoMap;
    };

    return {
      ...res,
      undo,
      redo,
      message: `Esqueleto fijado con pesos automáticos (${res.bones.length} huesos). Listo para posar en General o editar Pesos.`,
    };
  }

  drawBrushCircle2D(c, camera, W, H, center, normal, radius, modeOrErase = false) {
    drawBrushCircle2D(c, camera, W, H, center, normal, radius, modeOrErase);
  }

  _drawBoneDiamond(c, ax, ay, bx, by, active) {
    drawBoneDiamond(c, ax, ay, bx, by, active);
  }

  drawOverlay(c, camera, W, H, bones = []) {
    return drawRigOverlay(this, c, camera, W, H, bones);
  }

  renderOverlay(canvas, camera, bones, opts = {}) {
    return renderRigOverlay(this, canvas, camera, bones, opts);
  }

  drawAttachedOverlay(camera) {
    const cfg = this._attached;
    if (!cfg || !cfg.overlay || !this.enabled || cfg.overlay.hidden || !camera) return false;
    const ctx = typeof cfg.getContext === 'function' ? cfg.getContext() : null;
    const bones = ctx?.allBones || [];
    return this.renderOverlay(cfg.overlay, camera, bones, {
      referenceElement: cfg.referenceElement || cfg.domElement,
    });
  }

  setEnabled(on) {
    const next = Boolean(on);
    if (!next) {
      if (this._pointerState?.weightStroke?.changed) {
        const cmd = this.endWeightStroke(this._pointerState.weightStroke, {
          getContext: this._attached?.getContext,
        });
        if (cmd) this._attached?.onHistoryCommand?.(cmd);
      }
      if (this._pointerState?.controlsPaused && this._attached) {
        const ctrl = typeof this._attached.getControls === 'function' ? this._attached.getControls() : this._attached.controls;
        const canEnable = typeof this._attached.getControlsEnabled === 'function' ? Boolean(this._attached.getControlsEnabled()) : true;
        if (ctrl) ctrl.enabled = canEnable;
      }
      this._pointerState = null;
      this._pointers.clear();
      this.isPainting = false;
      this.weightPaint = false;
      this.boneTool = false;
      this.hover = null;
      this.restoreWeightPaint();
    }
    this.enabled = next;
    const cfg = this._attached;
    if (cfg?.overlay) {
      cfg.overlay.hidden = !next;
      if (!next) {
        const c = cfg.overlay.getContext('2d');
        if (c) c.clearRect(0, 0, cfg.overlay.width, cfg.overlay.height);
      }
    }
    return this;
  }

  attach(opts = {}) {
    this.detach();
    const domElement = opts.domElement;
    if (!domElement || typeof domElement.addEventListener !== 'function') return this;

    this._attached = opts;

    const resolveTarget = () =>
      typeof opts.pointerDownTarget === 'function'
        ? opts.pointerDownTarget()
        : (opts.pointerDownTarget || domElement);
    const resolveCamera = () => (typeof opts.getCamera === 'function' ? opts.getCamera() : opts.camera);
    const resolveControls = () => (typeof opts.getControls === 'function' ? opts.getControls() : opts.controls);
    const resolveControlsEnabled = () =>
      typeof opts.getControlsEnabled === 'function' ? Boolean(opts.getControlsEnabled()) : true;
    const resolveContext = () => (typeof opts.getContext === 'function' ? opts.getContext() : null);
    const getDims = () => ({
      W: Math.max(1, (opts.referenceElement || domElement).clientWidth || 1),
      H: Math.max(1, (opts.referenceElement || domElement).clientHeight || 1),
    });

    const onPointerDown = (e) => {
      if (!this.enabled) return;
      const targetEl = resolveTarget();
      if (targetEl && e.target !== targetEl) return;
      this._pointers.add(e.pointerId);

      const ctrl = resolveControls();
      if (this._pointers.size > 1) {
        if (this._pointerState?.controlsPaused && ctrl) {
          ctrl.enabled = resolveControlsEnabled();
        }
        if (this._pointerState?.weightStroke?.changed) {
          const cmd = this.endWeightStroke(this._pointerState.weightStroke, { getContext: resolveContext });
          if (cmd) opts.onHistoryCommand?.(cmd);
        }
        this._pointerState = null;
        this.isPainting = false;
        return;
      }

      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const [lx, ly] = clientToLocalPoint(opts.referenceElement || domElement, e);
      const isTouch = e.pointerType !== 'mouse';

      if (this.boneTool) {
        const ctx = resolveContext();
        const cam = resolveCamera();
        let drag = null;
        let controlsPaused = false;
        const controlsWereEnabled = ctrl ? ctrl.enabled : true;

        if (ctx && cam && ctx.allBones?.length) {
          const { W, H } = getDims();
          const ep = pickEndpoint2D(lx, ly, W, H, cam, ctx.allBones, { touch: isTouch });
          if (ep && !ep.isTail && ep.bone) {
            const bone = ep.bone;
            bone.updateWorldMatrix(true, false);
            const startWorld = bone.getWorldPosition(new Vec3());
            const captureChildren = (parentBone) => {
              const list = [];
              if (!parentBone.children) return list;
              for (const ch of parentBone.children) {
                if (!ch || !ch.isBone) continue;
                ch.updateWorldMatrix(true, false);
                list.push({
                  bone: ch,
                  startWorld: ch.getWorldPosition(new Vec3()),
                  beforePos: ch.position.clone(),
                  beforeQuat: ch.quaternion.clone(),
                  beforeScale: ch.scale.clone(),
                });
              }
              return list;
            };

            let mirrorBone = null;
            if (this.mirror && !isPointOnMirrorCenter(ctx.root, startWorld, ctx.mesh)) {
              const resolved = this.resolveMirrorBone(bone, ctx.allBones, ctx.root, ctx.mesh);
              if (resolved && resolved !== bone && this._isNodeAlive(resolved)) {
                mirrorBone = resolved;
                mirrorBone.updateWorldMatrix(true, false);
              }
            }

            drag = {
              bone,
              startWorld,
              beforePos: bone.position.clone(),
              beforeQuat: bone.quaternion.clone(),
              beforeScale: bone.scale.clone(),
              children: captureChildren(bone),
              mirrorBone,
              mirrorStartWorld: mirrorBone ? mirrorBone.getWorldPosition(new Vec3()) : null,
              beforeMirrorPos: mirrorBone ? mirrorBone.position.clone() : null,
              beforeMirrorQuat: mirrorBone ? mirrorBone.quaternion.clone() : null,
              beforeMirrorScale: mirrorBone ? mirrorBone.scale.clone() : null,
              mirrorChildren: mirrorBone ? captureChildren(mirrorBone) : [],
              didApply: false,
            };

            if (ctrl) {
              if (typeof ctrl.cancelPointer === 'function') ctrl.cancelPointer(e.pointerId);
              ctrl.enabled = false;
              controlsPaused = true;
            }
          }
        }

        this._pointerState = {
          mode: 'bone',
          id: e.pointerId,
          startX: lx,
          startY: ly,
          moved: false,
          isTouch,
          drag,
          controlsPaused,
          controlsWereEnabled,
        };
        return;
      }

      if (this.weightPaint) {
        const ctx = resolveContext();
        const cam = resolveCamera();
        if (!ctx?.hasSkinnedWeights || !cam) return;

        const { W, H } = getDims();
        const boneEp = pickEndpoint2D(lx, ly, W, H, cam, ctx.allBones, { touch: isTouch });
        const boneSeg = boneEp ? boneEp.displayBone : pickBoneSegment2D(lx, ly, W, H, cam, ctx.allBones, { touch: isTouch });
        const ndcX = (lx / W) * 2 - 1;
        const ndcY = -(ly / H) * 2 + 1;
        const hit = pickRigSurface(cam, ndcX, ndcY, ctx.skinnedMeshes, { magnet: false });

        if (!hit && !boneSeg) return;

        const controlsWereEnabled = ctrl ? ctrl.enabled : true;
        if (ctrl) {
          if (typeof ctrl.cancelPointer === 'function') ctrl.cancelPointer(e.pointerId);
          ctrl.enabled = false;
        }

        const stroke = hit ? this.beginWeightStroke(hit.mesh) : null;
        let paintedNow = false;
        if (hit && !boneSeg && stroke && (this.selectedBone || this.weightBrushMode === 'smooth')) {
          if (this.applyWeightBrushStrokeAt(hit.mesh, hit.point, this.selectedBone, ctx.root)) {
            stroke.changed = true;
            paintedNow = true;
          }
        }

        this.isPainting = Boolean(hit && !boneSeg);
        if (hit) this.hover = { point: hit.point, normal: hit.normal, mesh: hit.mesh };

        this._pointerState = {
          mode: 'weights',
          id: e.pointerId,
          startX: lx,
          startY: ly,
          moved: false,
          isTouch,
          boneCandidate: boneSeg,
          weightStroke: stroke,
          paintedNow,
          controlsPaused: Boolean(ctrl),
          controlsWereEnabled,
        };
      }
    };

    const onPointerMove = (e) => {
      if (!this.enabled) return;
      const cam = resolveCamera();
      if (!cam) return;
      const [lx, ly] = clientToLocalPoint(opts.referenceElement || domElement, e);
      const { W, H } = getDims();
      const ndcX = (lx / W) * 2 - 1;
      const ndcY = -(ly / H) * 2 + 1;

      if (this.weightPaint && !this._pointerState && e.pointerType === 'mouse') {
        const ctx = resolveContext();
        if (ctx?.hasSkinnedWeights) {
          const hit = pickRigSurface(cam, ndcX, ndcY, ctx.skinnedMeshes, { magnet: false });
          this.hover = hit ? { point: hit.point, normal: hit.normal, mesh: hit.mesh } : null;
        }
      }

      if (!this._pointerState || this._pointerState.id !== e.pointerId) return;

      const dist = Math.hypot(lx - this._pointerState.startX, ly - this._pointerState.startY);
      if (dist > 6) this._pointerState.moved = true;

      if (this._pointerState.mode === 'bone' && this._pointerState.moved && this._pointerState.drag) {
        const drag = this._pointerState.drag;
        const ctx = resolveContext();
        let targetWorld = null;
        if (this.magnet && ctx?.meshes?.length) {
          const hit = pickRigSurface(cam, ndcX, ndcY, ctx.meshes, { magnet: true });
          if (hit) targetWorld = hit.point;
        }
        if (!targetWorld) {
          targetWorld = projectScreenToWorldPlane(cam, ndcX, ndcY, drag.startWorld, new Vec3());
        }

        setBoneWorldPosition(drag.bone, targetWorld, true);
        for (const c of drag.children) {
          setBoneWorldPosition(c.bone, c.startWorld, true);
        }

        if (drag.mirrorBone) {
          const mRoot = ctx?.root || ctx?.mesh || drag.bone;
          const mWorld = mirrorWorldPoint(mRoot, targetWorld, new Vec3());
          setBoneWorldPosition(drag.mirrorBone, mWorld, true);
          for (const c of drag.mirrorChildren) {
            setBoneWorldPosition(c.bone, c.startWorld, true);
          }
        }

        if (ctx?.skinnedMeshes?.length) {
          for (const sm of ctx.skinnedMeshes) {
            if (sm?.skeleton) {
              sm.skeleton.update();
              sm.refreshSkinning();
            }
          }
        }

        drag.didApply = true;
        this.activeTipBone = drag.bone;
        this.activeTipAttach = 'head';
        this.selectedBone = drag.bone;
        this._invalidateScene();
        return;
      }

      if (this._pointerState.mode === 'weights' && this._pointerState.moved) {
        const ctx = resolveContext();
        const hit = ctx?.skinnedMeshes?.length
          ? pickRigSurface(cam, ndcX, ndcY, ctx.skinnedMeshes, { magnet: false })
          : null;
        this.hover = hit ? { point: hit.point, normal: hit.normal, mesh: hit.mesh } : null;

        if (hit) {
          if (!this._pointerState.weightStroke || this._pointerState.weightStroke.skMesh !== hit.mesh) {
            if (this._pointerState.weightStroke?.changed) {
              const cmd = this.endWeightStroke(this._pointerState.weightStroke, { getContext: resolveContext });
              if (cmd) opts.onHistoryCommand?.(cmd);
            }
            this._pointerState.weightStroke = this.beginWeightStroke(hit.mesh);
          }
          const ctrl = resolveControls();
          if (ctrl) {
            if (typeof ctrl.cancelPointer === 'function') ctrl.cancelPointer(e.pointerId);
            ctrl.enabled = false;
            this._pointerState.controlsPaused = true;
          }
          this.isPainting = true;
          if (this._pointerState.weightStroke && (this.selectedBone || this.weightBrushMode === 'smooth')) {
            if (this.applyWeightBrushStrokeAt(hit.mesh, hit.point, this.selectedBone, ctx?.root)) {
              this._pointerState.weightStroke.changed = true;
            }
          }
        }
      }
    };

    const endPointer = (e) => {
      this._pointers.delete(e.pointerId);
      if (!this._pointerState || this._pointerState.id !== e.pointerId) return;

      const st = this._pointerState;
      this._pointerState = null;
      this.isPainting = false;

      if (st.controlsPaused) {
        const ctrl = resolveControls();
        if (ctrl) ctrl.enabled = st.controlsWereEnabled && resolveControlsEnabled();
      }

      if (st.mode === 'bone') {
        if (!st.moved) {
          const [lx, ly] = clientToLocalPoint(opts.referenceElement || domElement, e);
          const { W, H } = getDims();
          const cam = resolveCamera();
          const ctx = resolveContext();
          const res = this.tapBoneTool(lx, ly, W, H, cam, ctx, { touch: st.isTouch });
          if (res.command) opts.onHistoryCommand?.(res.command);
          if (res.message) this._emitStatus(res.message, Boolean(res.isWarn));
          this._emitStateChange();
          return;
        }
        if (st.drag?.didApply) {
          const drag = st.drag;
          const snapshots = [
            {
              bone: drag.bone,
              beforePos: drag.beforePos,
              beforeQuat: drag.beforeQuat,
              beforeScale: drag.beforeScale,
              afterPos: drag.bone.position.clone(),
              afterQuat: drag.bone.quaternion.clone(),
              afterScale: drag.bone.scale.clone(),
            },
            ...drag.children.map((c) => ({
              bone: c.bone,
              beforePos: c.beforePos,
              beforeQuat: c.beforeQuat,
              beforeScale: c.beforeScale,
              afterPos: c.bone.position.clone(),
              afterQuat: c.bone.quaternion.clone(),
              afterScale: c.bone.scale.clone(),
            })),
          ];
          if (drag.mirrorBone) {
            snapshots.push({
              bone: drag.mirrorBone,
              beforePos: drag.beforeMirrorPos,
              beforeQuat: drag.beforeMirrorQuat,
              beforeScale: drag.beforeMirrorScale,
              afterPos: drag.mirrorBone.position.clone(),
              afterQuat: drag.mirrorBone.quaternion.clone(),
              afterScale: drag.mirrorBone.scale.clone(),
            });
            for (const c of drag.mirrorChildren) {
              snapshots.push({
                bone: c.bone,
                beforePos: c.beforePos,
                beforeQuat: c.beforeQuat,
                beforeScale: c.beforeScale,
                afterPos: c.bone.position.clone(),
                afterQuat: c.bone.quaternion.clone(),
                afterScale: c.bone.scale.clone(),
              });
            }
          }

          const applySnapshots = (useAfter) => {
            for (const s of snapshots) {
              s.bone.position.copy(useAfter ? s.afterPos : s.beforePos);
              s.bone.quaternion.copy(useAfter ? s.afterQuat : s.beforeQuat);
              s.bone.scale.copy(useAfter ? s.afterScale : s.beforeScale);
              s.bone.updateMatrixWorld(true, true);
            }
            const ctx = resolveContext();
            if (ctx?.skinnedMeshes?.length) {
              for (const sm of ctx.skinnedMeshes) {
                if (sm?.skeleton) {
                  sm.skeleton.update();
                  sm.refreshSkinning();
                }
              }
            }
            this._invalidateScene();
          };

          opts.onHistoryCommand?.({
            type: 'rigBoneMove',
            label: 'Mover articulación',
            undo: () => applySnapshots(false),
            redo: () => applySnapshots(true),
          });
          this._emitStatus(`Articulación reposicionada (${drag.bone.name || 'Hueso'}).`);
          this._emitStateChange();
        }
        return;
      }

      if (st.mode === 'weights') {
        if (!st.moved && st.boneCandidate) {
          const ctx = resolveContext();
          this.selectWeightBone(st.boneCandidate, ctx);
          opts.onSelectBone?.(st.boneCandidate);
          this._emitStatus(`Pesos del hueso: ${st.boneCandidate.name || `Hueso #${st.boneCandidate.id}`}`);
          this._emitStateChange();
        } else if (st.weightStroke?.changed) {
          const cmd = this.endWeightStroke(st.weightStroke, { getContext: resolveContext });
          if (cmd) opts.onHistoryCommand?.(cmd);
        }
      }
    };

    const onBlur = () => {
      for (const pid of this._pointers.keys?.() || this._pointers) {
        try {
          if (domElement.hasPointerCapture?.(pid)) domElement.releasePointerCapture(pid);
        } catch (_) {}
      }
      this._pointers.clear();
      if (this._pointerState?.controlsPaused || this.enabled) {
        const ctrl = resolveControls();
        if (ctrl) ctrl.enabled = resolveControlsEnabled();
      }
      if (this._pointerState?.weightStroke?.changed) {
        const cmd = this.endWeightStroke(this._pointerState.weightStroke, { getContext: resolveContext });
        if (cmd) opts.onHistoryCommand?.(cmd);
      }
      this._pointerState = null;
      this.isPainting = false;
    };
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) onBlur();
    };

    domElement.addEventListener('pointerdown', onPointerDown);
    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', endPointer);
      window.addEventListener('pointercancel', endPointer);
      window.addEventListener('blur', onBlur);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    this._cleanup = () => {
      domElement.removeEventListener('pointerdown', onPointerDown);
      if (typeof window !== 'undefined') {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', endPointer);
        window.removeEventListener('pointercancel', endPointer);
        window.removeEventListener('blur', onBlur);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
    return this;
  }

  detach() {
    if (this._cleanup) {
      this._cleanup();
      this._cleanup = null;
    }
    this._pointers.clear();
    this._pointerState = null;
    this._attached = null;
    return this;
  }

  /**
   * Construye un personaje de prueba articulado con piel deformada, pesos de skinning
   * y una jerarquía de huesos-punto listos para animar y probar en escena.
   */
  static createSampleRig({ color = 0x38bdf8, shininess = 42, position = null } = {}) {
    const geo = new SphereGeometry(0.85, 24, 18);
    const posAttr = geo.attributes.position;
    const arr = posAttr.array;
    const count = posAttr.count;
    const skinIndex = new Float32Array(count * 4);
    const skinWeight = new Float32Array(count * 4);

    const yCenterOffset = 1.2325;
    for (let i = 0; i < count; i++) {
      const x = arr[i * 3] * 0.72;
      const yRaw = (arr[i * 3 + 1] + 0.85) * 1.45;
      const y = yRaw - yCenterOffset;
      const z = arr[i * 3 + 2] * 0.72;
      arr[i * 3] = x;
      arr[i * 3 + 1] = y;
      arr[i * 3 + 2] = z;

      if (yRaw < 0.95) {
        skinIndex[i * 4] = 2;
        skinWeight[i * 4] = 1;
      } else if (yRaw < 1.75) {
        const t = (yRaw - 0.95) / 0.8;
        skinIndex[i * 4] = 2;
        skinIndex[i * 4 + 1] = 3;
        skinWeight[i * 4] = 1 - t;
        skinWeight[i * 4 + 1] = t;
      } else {
        const t = Math.min(1, (yRaw - 1.75) / 0.7);
        skinIndex[i * 4] = 3;
        skinIndex[i * 4 + 1] = 4;
        skinWeight[i * 4] = 1 - t;
        skinWeight[i * 4 + 1] = t;
      }
    }
    posAttr.needsUpdate = true;
    geo.setAttribute('skinIndex', skinIndex, 4);
    geo.setAttribute('skinWeight', skinWeight, 4);

    const mat = new StandardMaterial({ color, shininess });
    const skinned = new SkinnedMesh(geo, mat);
    skinned.castShadow = true;
    skinned.receiveShadow = true;

    const boneRaiz = new Bone();
    boneRaiz.name = 'Raiz';
    boneRaiz.position.set(0, 0.4 - yCenterOffset, 0);

    const boneCadera = new Bone();
    boneCadera.name = 'Cadera';
    boneCadera.position.set(0, 0, 0);

    const boneBaseFK = new Bone();
    boneBaseFK.name = 'Base_FK';
    boneBaseFK.position.set(0, 0, 0);

    const boneTorso = new Bone();
    boneTorso.name = 'Torso';
    boneTorso.position.set(0, 0.95, 0);

    const boneCabeza = new Bone();
    boneCabeza.name = 'Cabeza';
    boneCabeza.position.set(0, 0.8, 0);

    boneRaiz.add(boneCadera);
    boneCadera.add(boneBaseFK);
    boneBaseFK.add(boneTorso);
    boneTorso.add(boneCabeza);

    skinned.add(boneRaiz);
    if (Array.isArray(position)) {
      skinned.position.set(position[0] || 0, position[1] || 0, position[2] || 0);
    } else if (position && position.x !== undefined) {
      skinned.position.copy(position);
    } else {
      skinned.position.set(0, 0, 0);
    }
    skinned.updateWorldMatrix(true, true);
    skinned.bind(
      new Skeleton([boneRaiz, boneCadera, boneBaseFK, boneTorso, boneCabeza]),
      skinned.matrixWorld.clone()
    );
    return skinned;
  }

  /**
   * Construye un modelo humanoide de prueba con rig IK completo de 15 huesos (brazos, piernas,
   * espalda, pelvis y cabeza) listo para posar y animar en modo IK.
   */
  static createSampleIkModel(opts = {}) {
    return createSampleIkModel(opts);
  }
}
