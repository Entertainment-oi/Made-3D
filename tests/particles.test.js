import test from 'node:test';
import assert from 'node:assert/strict';

import {
  Scene,
  PerspectiveCamera,
  Object3D,
  Picker,
  ParticleEmitter,
  PARTICLE_PRESETS,
} from '../made3d.module.js';
import { MAX_PARTICLE_CAPACITY } from '../src/modules/helpers.js';
import {
  AnimationClip,
  AnimationMixer,
  BooleanKeyframeTrack,
  NumberKeyframeTrack,
  ColorKeyframeTrack,
} from '../src/modules/animation.js';
import { BOOLEAN_PROPS, NUMBER_PROPS } from '../src/animation/KeyframeTracks.js';
import {
  createShaderAsset,
  assignShaderToObject,
  removeShaderFromObject,
  deleteShaderAsset,
  getObjectShaderId,
} from '../editor/shader/shaderLibrary.js';
import { sceneStore, shaderEditor, markUserNode } from '../editor/store.js';
import {
  serializeStudioScene,
  restoreProjectSceneData,
} from '../editor/project/serializer/sceneGraph.js';

test('ParticleEmitter initializes with presets, child InstancedMesh, and safe default material userData', () => {
  for (const key of Object.keys(PARTICLE_PRESETS)) {
    const em = new ParticleEmitter({ preset: key, prewarm: false });
    assert.equal(em.isParticleEmitter, true);
    assert.equal(em.exportable, false);
    assert.equal(em.preset, key);
    assert.ok(em._mesh?.isInstancedMesh);
    assert.equal(em._mesh.isParticleMesh, true);
    assert.equal(em._mesh.pickTarget, em);
    assert.equal(em._mesh.outline, false);
    assert.equal(em.material?.userData?.isParticleDefaultMaterial, true);
    assert.equal(em.material?.side, 'double');
    em.dispose();
  }
});

test('ParticleEmitter steps spawning, gravity, aging, worldSpace, and 3D shape switching', () => {
  const scene = new Scene();
  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(0, 2, 6);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld(true);

  const em = new ParticleEmitter({
    preset: 'sparks',
    rate: 100,
    lifetime: 0.4,
    gravity: -5,
    worldSpace: true,
    prewarm: false,
  });
  em.position.set(2, 1, -1);
  scene.add(em);
  scene.updateMatrixWorld(true);

  em.step(0.05, cam);
  assert.ok(em._particles.length >= 4, 'should spawn particles on step');
  assert.equal(em._mesh.count, em._particles.length);

  // Moving the emitter in worldSpace leaves existing particles near original spawn world position
  const firstParticle = em._particles[0];
  const initialWorldX = firstParticle.x;
  em.position.set(10, 1, -1);
  em.step(0.05, cam);
  assert.ok(Math.abs(firstParticle.x - initialWorldX) < 1.5, 'worldSpace particles should stay detached from emitter translation');

  // Step past lifetime so initial particles expire cleanly
  for (let i = 0; i < 10; i++) {
    em.enabled = false;
    em.step(0.08, cam);
  }
  assert.equal(em._particles.length, 0);
  assert.equal(em._mesh.count, 0);

  // Switch to 3D sphere shape and back
  em.shape = 'sphere';
  em.syncShapeAndMaterial();
  assert.equal(em.material.side, 'front');
  assert.equal(em.material.map, null);

  em.enabled = true;
  em.applyPreset('smoke', { reset: true });
  assert.equal(em.preset, 'smoke');
  assert.equal(em.blending, 'normal');
  assert.ok(em._particles.length > 0, 'prewarm on applyPreset should populate particles');

  em.maxParticles = 9999;
  em.resetParticles({ prewarm: false });
  assert.ok(em._mesh.instanceMatrix.array.length / 16 >= MAX_PARTICLE_CAPACITY);

  em.dispose();
});

test('ParticleEmitter clone and shader assignment / removal lifecycle', () => {
  sceneStore.shaders = [];
  sceneStore.shaderCounter = 0;
  shaderEditor.activeShaderId = null;

  const em = new ParticleEmitter({ preset: 'fire', name: 'FuegoTest', prewarm: false });
  sceneStore.userObjects = [em];

  // Clone with default material preserves isParticleDefaultMaterial
  const defCopy = em.clone();
  assert.equal(defCopy.material?.userData?.isParticleDefaultMaterial, true);
  defCopy.opacity = 0.35;
  defCopy.syncShapeAndMaterial();
  assert.ok(Math.abs(defCopy.material.opacity - 0.35) < 1e-6);

  // Assign a custom NodeShaderMaterial via shaderLibrary
  const asset = createShaderAsset({ name: 'ShaderParticula', templateId: 'principled' });
  const assigned = assignShaderToObject(em, asset.id);
  assert.ok(assigned > 0, 'should assign shader to particle emitter');
  assert.equal(em.material?.isNodeShaderMaterial, true);
  assert.equal(em.material?.side, 'double', 'quad emitter with custom shader should stay double-sided');
  assert.equal(getObjectShaderId(em), asset.id);

  // Clone preserves custom NodeShaderMaterial
  const shaderCopy = em.clone();
  assert.equal(shaderCopy.material?.isNodeShaderMaterial, true);
  assert.equal(shaderCopy.material?.shaderId, asset.id);

  // Removing or deleting shader restores ParticleEmitter default material
  removeShaderFromObject(em);
  assert.equal(em.material?.userData?.isParticleDefaultMaterial, true);
  assert.equal(em.material?.isNodeShaderMaterial, undefined);

  assignShaderToObject(em, asset.id);
  assert.equal(em.material?.isNodeShaderMaterial, true);
  deleteShaderAsset(asset.id);
  assert.equal(em.material?.userData?.isParticleDefaultMaterial, true);

  em.dispose();
  defCopy.dispose();
  shaderCopy.dispose();
  sceneStore.userObjects = [];
  sceneStore.shaders = [];
});

test('Picker detects ParticleEmitter in screen space', () => {
  const scene = new Scene();
  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(0, 0, 5);
  cam.lookAt(0, 0, 0);
  cam.updateWorldMatrix(true, false);
  cam.updateViewMatrix();
  cam.updateProjection();

  const em = new ParticleEmitter({ preset: 'bubbles', prewarm: false });
  em.position.set(0, 0, 0);
  scene.add(em);
  scene.updateMatrixWorld(true);

  const picker = new Picker(null, { particleTolerance: 20 });
  picker.setSize(800, 600);
  const hit = picker.pickNdc(0, 0, cam, scene);
  assert.ok(hit, 'center ray should pick centered particle emitter');
  assert.equal(hit.type, 'particle');
  assert.equal(hit.object, em);
  assert.equal(hit.particleEmitter, em);

  const miss = picker.pickNdc(0.95, 0.95, cam, scene);
  assert.equal(miss, null, 'corner outside tolerance should not pick center emitter');

  em.dispose();
});

test('Keyframe tracks animate ParticleEmitter properties including opacity and color', () => {
  assert.equal(BOOLEAN_PROPS.has('enabled'), true);
  assert.equal(NUMBER_PROPS.has('rate'), true);
  assert.equal(NUMBER_PROPS.has('gravity'), true);
  assert.equal(NUMBER_PROPS.has('opacity'), true);

  const em = new ParticleEmitter({ preset: 'sparks', opacity: 1, color: '#ff9b2f', prewarm: false });
  em.name = 'Chispa';
  const trEnabled = new BooleanKeyframeTrack('Chispa.enabled', [0, 1], [1, 0]);
  trEnabled.target = em;
  const trRate = new NumberKeyframeTrack('Chispa.rate', [0, 1], [20, 80]);
  trRate.target = em;
  const trOpacity = new NumberKeyframeTrack('Chispa.opacity', [0, 1], [1, 0.25]);
  trOpacity.target = em;
  const trColor = new ColorKeyframeTrack('Chispa.color', [0, 1], [1, 0, 0, 0, 0, 1]);
  trColor.target = em;
  const clip = new AnimationClip('AnimPart', 2, [trEnabled, trRate, trOpacity, trColor]);

  const mixer = new AnimationMixer(em);
  mixer.clipAction(clip, 'once').play();
  mixer.update(1.0);

  assert.equal(em.enabled, false);
  assert.ok(Math.abs(em.rate - 80) < 1e-4);
  assert.ok(Math.abs(em.opacity - 0.25) < 1e-4);
  assert.ok(Math.abs(em.material.opacity - 0.25) < 1e-4);
  assert.ok(em.material.color.b > 0.9);

  em.dispose();
});

test('Scene serializer roundtrips ParticleEmitter with default and NodeShader materials', async () => {
  sceneStore.shaders = [];
  sceneStore.shaderCounter = 0;
  sceneStore.userObjects = [];
  sceneStore.spinObjects = new Set();
  sceneStore.particleCounter = 2;

  const scene = new Scene();
  const emDefault = new ParticleEmitter({
    preset: 'rain',
    name: 'LluviaEscena',
    rate: 88,
    prewarm: false,
  });
  emDefault.position.set(1, 3, -2);
  markUserNode(emDefault);

  const emCustom = new ParticleEmitter({
    preset: 'sparks',
    name: 'ChispasShader',
    shape: 'box',
    prewarm: false,
  });
  markUserNode(emCustom);

  scene.add(emDefault);
  scene.add(emCustom);
  sceneStore.userObjects = [emDefault, emCustom];

  const shaderAsset = createShaderAsset({ name: 'LavaPart', templateId: 'principled' });
  assignShaderToObject(emCustom, shaderAsset.id);

  const data = serializeStudioScene({
    viewport: { scene, camera: new PerspectiveCamera(), perspCam: new PerspectiveCamera() },
    sceneStore,
    lighting: {},
    cameraView: {},
    timeline: null,
    getCameraMeta: () => ({}),
  });

  assert.equal(data.counters.particleCounter, 2);
  assert.equal(data.nodes.length, 2);
  assert.equal(data.nodes[0].kind, 'particleEmitter');
  assert.equal(data.nodes[0].usesDefaultMaterial, true);
  assert.equal(data.nodes[1].kind, 'particleEmitter');
  assert.equal(data.nodes[1].usesDefaultMaterial, false);

  const restoredScene = new Scene();
  const restoredStore = {
    userObjects: [],
    spinObjects: new Set(),
    objectCounter: 0,
    folderCounter: 0,
    cameraCounter: 0,
    lightCounter: 0,
    particleCounter: 0,
    shaders: [],
    shaderCounter: 0,
  };
  await restoreProjectSceneData(data, {
    viewport: { scene: restoredScene, camera: new PerspectiveCamera(), perspCam: new PerspectiveCamera() },
    sceneStore: restoredStore,
    lighting: {},
    cameraView: {},
    markUserNode: (n) => {
      n.userData = n.userData || {};
      n.userData.isUserObject = true;
    },
    clearUserObjects: () => {
      restoredStore.userObjects = [];
    },
  });

  // Note: restoreProjectSceneData restores shaders into singleton sceneStore.shaders, and nodes into restoredStore.userObjects
  assert.equal(restoredStore.userObjects.length, 2);
  assert.equal(restoredStore.particleCounter, 2);

  const r0 = restoredStore.userObjects[0];
  const r1 = restoredStore.userObjects[1];
  assert.equal(r0.isParticleEmitter, true);
  assert.equal(r0.preset, 'rain');
  assert.equal(r0.rate, 88);
  assert.equal(r0.material?.userData?.isParticleDefaultMaterial, true);
  assert.ok(Math.abs(r0.position.x - 1) < 1e-5 && Math.abs(r0.position.y - 3) < 1e-5);

  assert.equal(r1.isParticleEmitter, true);
  assert.equal(r1.shape, 'box');
  assert.equal(r1.material?.isNodeShaderMaterial, true);
  assert.equal(r1.material?.shaderId, shaderAsset.id);

  emDefault.dispose();
  emCustom.dispose();
  r0.dispose();
  r1.dispose();
  sceneStore.userObjects = [];
  sceneStore.shaders = [];
});
