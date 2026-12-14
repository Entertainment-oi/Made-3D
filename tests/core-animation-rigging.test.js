import test from 'node:test';
import assert from 'node:assert/strict';
import * as MadeCore from '../made3d.module.js';
import {
  Object3D,
  Scene,
  PerspectiveCamera,
  OrthographicCamera,
  BoxGeometry,
  Geometry,
  StandardMaterial,
  Mesh,
  Raycaster,
  Picker,
  OrbitControls,
  HistoryManager,
  SpotLight,
  DirectionalLight,
  Texture,
  Vec3,
  Quat,
  AVAILABLE_MODULES,
  getLoadedModules,
  loadModule,
  loadModules,
  loadGLTFLoader,
  loadGLTFExporter,
  loadModeling,
  loadAnimation,
  loadRigging,
} from '../made3d.module.js';
import { InstancedMesh } from '../src/objects/InstancedMesh.js';
import { ChunkedInstances } from '../src/objects/ChunkedInstances.js';
import { cloneSkinned } from '../src/modules/rigging.js';
import { ensureEditableBase, canIncrementSubsurf } from '../src/modules/modeling.js';
import { MeshEditor } from '../src/modeling/MeshEditor.js';
import { CameraHelper, drawCamerasOverlay } from '../src/modules/helpers.js';
import { GizmoBase, GizmoMade3d, GizmoClassic } from '../src/modules/gizmo.js';
import { beginDrag, updateDrag } from '../src/gizmo/GizmoTransform.js';
import { GizmoRenderer2D } from '../src/gizmo/GizmoRenderer2D.js';
import {
  isCssLandscape90,
  getLogicalViewportSize,
  clientToViewportPoint,
  clientToLocalPointFromRect,
  isMobilePhoneDevice,
} from '../src/core/viewportCoords.js';
import { VideoRecorder, pickWebCodecsConfig } from '../src/render/VideoRecorder.js';
import { MP4Muxer, WebMMuxer } from '../src/render/VideoMuxer.js';

test('made3d.module.js mantiene núcleo ligero y carga submódulos pesados bajo demanda con import()', async () => {
  // 1. El punto de entrada principal no debe re-exportar clases pesadas síncronamente
  assert.equal('GLTFLoader' in MadeCore, false);
  assert.equal('GLTFExporter' in MadeCore, false);
  assert.equal('EditableMesh' in MadeCore, false);
  assert.equal('Sculptor' in MadeCore, false);
  assert.equal('VideoRecorder' in MadeCore, false);
  assert.equal('AnimationMixer' in MadeCore, false);
  assert.equal('TextGeometry' in MadeCore, false);
  assert.equal('createProceduralEnvironment' in MadeCore, false);

  // 2. El núcleo sí está presente y sin módulos pesados cacheados aún
  assert.equal(typeof Scene, 'function');
  assert.equal(typeof PerspectiveCamera, 'function');
  assert.equal(typeof Mesh, 'function');
  assert.deepEqual(getLoadedModules(), []);
  assert.ok(AVAILABLE_MODULES.includes('gltfLoader'));
  assert.ok(AVAILABLE_MODULES.includes('modeling'));
  assert.ok(AVAILABLE_MODULES.includes('animation'));

  assert.throws(() => loadModule('noExisteModulo'), /submódulo desconocido/i);

  // 3. Carga perezosa bajo demanda con caché de promesas
  const p1 = loadGLTFLoader();
  const p2 = loadGLTFLoader();
  assert.equal(p1, p2);

  const [{ GLTFLoader }, { GLTFExporter }, bundled] = await Promise.all([
    p1,
    loadGLTFExporter(),
    loadModules(['modeling', 'animation']),
  ]);

  assert.equal(typeof GLTFLoader, 'function');
  assert.equal(typeof GLTFExporter, 'function');
  assert.equal(typeof bundled.EditableMesh, 'function');
  assert.equal(typeof bundled.AnimationMixer, 'function');

  const loaded = getLoadedModules();
  assert.ok(loaded.includes('gltfLoader'));
  assert.ok(loaded.includes('gltfExporter'));
  assert.ok(loaded.includes('modeling'));
  assert.ok(loaded.includes('animation'));
  assert.equal(loaded.includes('video'), false);
  assert.equal(loaded.includes('sculpt'), false);
});

test('AnimationClip y AnimationMixer interpolan posición, rotación, pesos morph y modo once/repeat', async () => {
  const {
    AnimationClip,
    AnimationMixer,
    VectorKeyframeTrack,
    QuaternionKeyframeTrack,
    NumberArrayKeyframeTrack,
  } = await loadAnimation();

  const scene = new Scene();
  const node = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff }));
  node.name = 'Actor';
  node.morphTargetInfluences = [0, 0];
  scene.add(node);

  const qStart = new Quat();
  const qEnd = new Quat().setFromAxisAngle(new Vec3(0, 1, 0), Math.PI * 0.5);

  const clip = new AnimationClip('Mover');
  clip.addTrack(new VectorKeyframeTrack('Actor.position', [0, 1], [0, 0, 0, 10, 0, 0]));
  clip.addTrack(
    new QuaternionKeyframeTrack(
      'Actor.quaternion',
      [0, 1],
      [qStart.x, qStart.y, qStart.z, qStart.w, qEnd.x, qEnd.y, qEnd.z, qEnd.w]
    )
  );
  clip.addTrack(new NumberArrayKeyframeTrack('Actor.weights', [0, 1], [0, 1, 1, 0], 2));

  const mixer = new AnimationMixer(scene);
  const action = mixer.clipAction(clip, 'once');
  action.play();

  mixer.update(0.5);
  assert.ok(Math.abs(node.position.x - 5) < 1e-4);
  assert.ok(Math.abs(node.morphTargetInfluences[0] - 0.5) < 1e-4);
  assert.ok(Math.abs(node.morphTargetInfluences[1] - 0.5) < 1e-4);

  const eulerHalf = new Quat().setFromAxisAngle(new Vec3(0, 1, 0), Math.PI * 0.25);
  assert.ok(Math.abs(Math.abs(node.quaternion.dot(eulerHalf)) - 1) < 1e-4);

  // Modo 'once': al superar la duración se detiene en t = duration
  mixer.update(1.0);
  assert.equal(action.playing, false);
  assert.ok(Math.abs(node.position.x - 10) < 1e-4);
  assert.ok(Math.abs(node.morphTargetInfluences[0] - 1) < 1e-4);
  assert.equal(mixer.findTracks(node).length, 3);
});

test('Raycaster y Picker ordenan impactos por distancia y enlazan pistas de animación', async () => {
  const { AnimationClip, AnimationMixer, VectorKeyframeTrack } = await loadAnimation();

  const scene = new Scene();
  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(0, 0, 10);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  cam.updateProjection();

  const nearBox = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0x4f86f7 }));
  nearBox.name = 'Cerca';
  nearBox.position.set(0, 0, 4);

  const farBox = new Mesh(new BoxGeometry(2, 2, 2), new StandardMaterial({ color: 0xf59e0b }));
  farBox.name = 'Lejos';
  farBox.position.set(0, 0, -2);

  scene.add(farBox, nearBox);

  const ray = new Raycaster().setFromCamera({ x: 0, y: 0 }, cam);
  const hits = ray.intersectObject(scene, true);
  assert.ok(hits.length >= 2);
  assert.ok(hits[0].object === nearBox);
  assert.ok(hits[hits.length - 1].object === farBox);
  for (let i = 1; i < hits.length; i++) {
    assert.ok(hits[i - 1].distance <= hits[i].distance);
  }
  assert.ok(hits[0].distance < hits[hits.length - 1].distance);
  assert.ok(Math.abs(hits[0].point.z - 4.5) < 1e-3);

  const missHits = new Raycaster().setFromCamera({ x: 0.9, y: 0.9 }, cam).intersectObject(scene, true);
  assert.equal(missHits.length, 0);

  const clip = new AnimationClip('Slide');
  clip.addTrack(new VectorKeyframeTrack('Cerca.position', [0, 1], [0, 0, 4, 0, 1, 4]));
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(clip).play();
  mixer.update(0.25);

  const picker = new Picker(null);
  picker.setSize(800, 600);
  picker.setMixer(mixer);
  const picked = picker.pickNdc(0, 0, cam, scene);
  assert.ok(picked);
  assert.equal(picked.type, 'mesh');
  assert.ok(picked.object === nearBox);
  assert.ok(picked.animation);
  assert.equal(picked.animation.clip.name, 'Slide');
});

test('Skeleton + SkinnedMesh deforman vértices y realizan ida y vuelta GLB con skins y animaciones', async () => {
  const [{ Bone, Skeleton, SkinnedMesh }, { AnimationClip, QuaternionKeyframeTrack }, { GLTFExporter }, { GLTFLoader }] =
    await Promise.all([loadRigging(), loadAnimation(), loadGLTFExporter(), loadGLTFLoader()]);

  const geo = new Geometry();
  geo.setAttribute('position', new Float32Array([
    0, 0, 0,
    0, 2, 0,
    1, 2, 0,
  ]), 3);
  geo.setAttribute('normal', new Float32Array([
    0, 0, 1,
    0, 0, 1,
    0, 0, 1,
  ]), 3);
  geo.setAttribute('skinIndex', new Float32Array([
    0, 0, 0, 0,
    1, 0, 0, 0,
    1, 0, 0, 0,
  ]), 4);
  geo.setAttribute('skinWeight', new Float32Array([
    1, 0, 0, 0,
    1, 0, 0, 0,
    1, 0, 0, 0,
  ]), 4);
  geo.setIndex([0, 1, 2]);

  const rootBone = new Bone();
  rootBone.name = 'RootBone';
  const tipBone = new Bone();
  tipBone.name = 'TipBone';
  tipBone.position.set(0, 1, 0);
  rootBone.add(tipBone);

  const mesh = new SkinnedMesh(geo, new StandardMaterial({ color: 0x38bdf8 }));
  mesh.name = 'RigMesh';
  mesh.add(rootBone);

  const skeleton = new Skeleton([rootBone, tipBone]);
  mesh.bind(skeleton);

  // Rotar TipBone 90° alrededor de +Z mueve el vértice (0, 2, 0) respecto a pivote (0, 1, 0) hacia (-1, 1, 0)
  tipBone.quaternion.setFromAxisAngle(new Vec3(0, 0, 1), Math.PI * 0.5);
  mesh.updateWorldMatrix(true, true);
  skeleton.update();

  const deformed = new Float32Array(9);
  mesh.computeSkinnedWorld(deformed, 3);
  assert.ok(Math.abs(deformed[3] - (-1)) < 1e-4);
  assert.ok(Math.abs(deformed[4] - 1) < 1e-4);

  // Restablecer pose neutra antes de exportar a GLB con animación
  tipBone.quaternion.set(0, 0, 0, 1);
  mesh.updateWorldMatrix(true, true);
  skeleton.update();

  const q0 = new Quat();
  const q1 = new Quat().setFromAxisAngle(new Vec3(0, 0, 1), Math.PI * 0.5);
  const clip = new AnimationClip('Bend');
  clip.addTrack(
    new QuaternionKeyframeTrack('TipBone.quaternion', [0, 1], [q0.x, q0.y, q0.z, q0.w, q1.x, q1.y, q1.z, q1.w])
  );

  const scene = new Scene();
  scene.add(mesh);

  const glb = await new GLTFExporter().parse(scene, { binary: true, animations: [clip] });
  const loaded = await new GLTFLoader().parse(glb);

  let importedSkinned = null;
  loaded.scene.traverse((n) => {
    if (n && n.isSkinnedMesh) importedSkinned = n;
  });

  assert.ok(importedSkinned, 'GLTFLoader debe reconstruir el SkinnedMesh');
  assert.ok(importedSkinned.skeleton && importedSkinned.skeleton.bones.length === 2);
  assert.equal(loaded.animations.length, 1);
  assert.equal(loaded.animations[0].name, 'Bend');
});

test('SubdivisionSurface protege la UI y evita reconstruir quads en mallas densas esculpidas', async () => {
  const { EditableMesh } = await loadModeling();

  // Crear geometría densa (> 27,000 triángulos simulando esfera esculpida; 28000*3 > MAX_SUBSURF_FACES)
  const triCount = 28000;
  const vertCount = triCount * 3;
  const pos = new Float32Array(vertCount * 3);
  const idx = new Uint32Array(vertCount);
  for (let t = 0; t < triCount; t++) {
    const b = t * 9;
    pos[b + 0] = t; pos[b + 1] = 0; pos[b + 2] = 0;
    pos[b + 3] = t + 0.5; pos[b + 4] = 0; pos[b + 5] = 0;
    pos[b + 6] = t; pos[b + 7] = 0.5; pos[b + 8] = 0;
    idx[t * 3 + 0] = t * 3 + 0;
    idx[t * 3 + 1] = t * 3 + 1;
    idx[t * 3 + 2] = t * 3 + 2;
  }
  const denseGeo = new Geometry();
  denseGeo.setAttribute('position', pos, 3);
  denseGeo.setIndex(idx);
  denseGeo._modifiedBySculpt = true;

  const mesh = new Mesh(denseGeo, new StandardMaterial({ color: 0xffffff }));
  // 28000*3 = 84000 > MAX_SUBSURF_FACES: canIncrementSubsurf debe rechazar al instante sin construir EditableMesh
  assert.equal(canIncrementSubsurf(mesh), false);
  assert.equal(mesh._subsurf, undefined);

  // ensureEditableBase en malla densa esculpida usa modo rápido (reconstructQuads: false -> conserva triángulos)
  const mod = ensureEditableBase(mesh);
  assert.ok(mod && mod.baseMesh instanceof EditableMesh);
  assert.equal(mod.baseMesh.faces.length, triCount);
  assert.equal(mod.baseMesh.faces[0].length, 3);
});

test('cloneSkinned conserva InstancedMesh y SkinnedMesh.raycast invalida caché con cambios de geometría/bindMatrix', async () => {
  const { Bone, Skeleton, SkinnedMesh } = await loadRigging();

  // 1. cloneSkinned con InstancedMesh hijo
  const root = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff }));
  const inst = new InstancedMesh(new BoxGeometry(0.5, 0.5, 0.5), new StandardMaterial({ color: 0xff0000 }), 4);
  inst.count = 2;
  inst.setTransformAt(0, new Vec3(2, 0, 0), new Quat(), new Vec3(1, 1, 1));
  inst.setTransformAt(1, new Vec3(-2, 0, 0), new Quat(), new Vec3(1, 1, 1));
  inst.commit();
  root.add(inst);

  const clonedRoot = cloneSkinned(root);
  const clonedInst = clonedRoot.children[0];
  assert.equal(clonedInst.isInstancedMesh, true);
  assert.equal(clonedInst.count, 2);
  assert.equal(clonedInst.instanceMatrix.array[12], 2);
  assert.equal(clonedInst.instanceMatrix.array[28], -2);

  // 2. SkinnedMesh.raycast actualiza cache tras cambiar bindMatrix o versión de posición
  const tri = new Geometry();
  tri.setAttribute('position', new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]), 3);
  tri.setAttribute('normal', new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3);
  tri.setAttribute('skinIndex', new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 4);
  tri.setAttribute('skinWeight', new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4);
  const b = new Bone();
  const sk = new Skeleton([b]);
  const sm = new SkinnedMesh(tri, new StandardMaterial({ color: 0xffffff }));
  sm.add(b);
  sm.bind(sk);
  sm.updateWorldMatrix(true, true);
  sk.update();

  const rc = new Raycaster();
  rc.ray.origin.set(0, 0, 5);
  rc.ray.direction.set(0, 0, -1);
  const hits1 = [];
  sm.raycast(rc, hits1);
  assert.equal(hits1.length, 1);

  // Desplazar bindMatrix lejos sin tocar sk.version -> raycast debe recalcular y fallar el impacto en (0,0)
  sm.bindMatrix.compose(new Vec3(10, 0, 0), new Quat(), new Vec3(1, 1, 1));
  const hits2 = [];
  sm.raycast(rc, hits2);
  assert.equal(hits2.length, 0);

  // computeSkinnedWorldNormals
  sm.bindMatrix.identity();
  b.quaternion.setFromAxisAngle(new Vec3(0, 1, 0), Math.PI * 0.5);
  sm.updateWorldMatrix(true, true);
  sk.update();
  const wn = new Float32Array(9);
  sm.computeSkinnedWorldNormals(wn, 3);
  assert.ok(Math.abs(wn[0] - 1) < 1e-4 && Math.abs(wn[2]) < 1e-4);
});

test('VectorKeyframeTrack soporta easeIn, easeOut, smooth y step', async () => {
  const { VectorKeyframeTrack } = await loadAnimation();

  const easeIn = new VectorKeyframeTrack('Box.position', [0, 1], [0, 0, 0, 10, 0, 0], 'easeIn');
  const easeOut = new VectorKeyframeTrack('Box.position', [0, 1], [0, 0, 0, 10, 0, 0], 'easeOut');
  const smooth = new VectorKeyframeTrack('Box.position', [0, 1], [0, 0, 0, 10, 0, 0], 'smooth');
  const step = new VectorKeyframeTrack('Box.position', [0, 1], [0, 0, 0, 10, 0, 0], 'step');

  const outIn = easeIn.evaluate(0.5, new Vec3());
  const outOut = easeOut.evaluate(0.5, new Vec3());
  const outSmooth = smooth.evaluate(0.5, new Vec3());
  const outStep = step.evaluate(0.5, new Vec3());

  assert.ok(outIn.x < 3 && outIn.x > 0, `easeIn(0.5) debe ser menor a 3, fue ${outIn.x}`);
  assert.ok(outOut.x > 7 && outOut.x < 10, `easeOut(0.5) debe ser mayor a 7, fue ${outOut.x}`);
  assert.ok(Math.abs(outSmooth.x - 5) < 1e-5);
  assert.equal(outStep.x, 0);
});

test('CameraHelper solo dibuja líneas wireframe y Picker selecciona cámaras en escena', () => {
  const scene = new Scene();
  const viewCam = new PerspectiveCamera(50, 1, 0.1, 100);
  viewCam.position.set(0, 0, 8);
  viewCam.lookAt(0, 0, 0);
  viewCam.updateMatrixWorld();
  viewCam.updateProjection();

  const sceneCam = new PerspectiveCamera(45, 16 / 9, 0.2, 50);
  sceneCam.name = 'Cámara Principal';
  sceneCam.position.set(0, 0, 0);
  const helper = new CameraHelper(sceneCam);
  sceneCam.add(helper);
  scene.add(viewCam, sceneCam);
  scene.updateMatrixWorld(true);

  assert.ok(helper.linesMesh, 'CameraHelper debe tener linesMesh');
  assert.equal(helper.bodyMesh, undefined, 'CameraHelper no debe tener cuerpo 3D sólido');
  assert.equal(helper.children.length, 1);

  const picker = new Picker(null);
  picker.setSize(800, 600);
  const hit = picker.pickNdc(0, 0, viewCam, scene);
  assert.ok(hit, 'Picker debe detectar la cámara en el centro');
  assert.equal(hit.type, 'camera');
  assert.ok(hit.object === sceneCam);

  // drawCamerasOverlay debe dibujar un punto azul seleccionable en sceneCam (y omitir viewCam)
  const fills = [];
  const arcs = [];
  const mockCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    save() {},
    restore() {},
    beginPath() {},
    arc(x, y, r) { arcs.push({ x, y, r }); },
    fill() { fills.push(this.fillStyle); },
    stroke() {},
  };
  drawCamerasOverlay(mockCtx, viewCam, scene, 800, 600, { selected: null });
  assert.equal(fills.length, 1, 'Solo debe dibujar un punto azul para la cámara externa');
  assert.equal(fills[0], '#3b82f6', 'El punto de la cámara debe ser azul');
  assert.ok(Math.abs(arcs[0].x - 400) < 1 && Math.abs(arcs[0].y - 300) < 1);
});

test('AnimationClip inserta keyframes por herramienta, mueve sin comer otros, fusiona, copia/pega y evalúa', async () => {
  const { AnimationClip } = await loadAnimation();
  const obj = new Object3D();
  obj.name = 'CuboAnim';
  const clip = new AnimationClip('ClipPrueba', 3.0);

  // 1. Solo posición en t=0 y t=1 (no debe crear rotación ni escala)
  obj.position.set(0, 0, 0);
  clip.setObjectKeyframe(obj, 0, ['position']);
  obj.position.set(4, 0, 0);
  clip.setObjectKeyframe(obj, 1.0, ['position']);
  obj.position.set(8, 0, 0);
  clip.setObjectKeyframe(obj, 2.0, ['position']);

  assert.equal(clip.tracks.length, 1);
  assert.equal(clip.tracks[0].property, 'position');
  assert.equal(clip.hasKeyframeAt(1.0, { properties: ['position'] }), true);
  assert.equal(clip.hasKeyframeAt(1.0, { properties: ['quaternion'] }), false);

  // Rotación separada en t=0.5 y resumen unificado
  obj.rotation.set(0, Math.PI * 0.5, 0);
  clip.setObjectKeyframe(obj, 0.5, ['quaternion']);
  assert.equal(clip.tracks.length, 2);
  assert.deepEqual(Array.from(clip.getKeyframeTimes('quaternion')), [0.5]);
  assert.deepEqual(
    Array.from(clip.getKeyframeTimes()),
    [0, 0.5, 1, 2]
  );

  // 2. Arrastrar keyframe de position en 0.0 -> 1.0 (cruzando) -> 1.5 NO debe comerse el de 1.0
  const beforeDrag = clip.captureSnapshot();
  clip.previewMoveKeyframe(beforeDrag, 0, 1.0, { properties: ['position'] });
  clip.previewMoveKeyframe(beforeDrag, 0, 1.5, { properties: ['position'] });
  clip.commitMoveKeyframe(beforeDrag, 0, 1.5, { properties: ['position'] });
  assert.deepEqual(Array.from(clip.getKeyframeTimes('position')), [1, 1.5, 2]);

  // 3. Soltar intencionalmente en la misma posición (1.0 -> 2.0) los fusiona limpiamente
  const beforeMerge = clip.captureSnapshot();
  clip.commitMoveKeyframe(beforeMerge, 1.0, 2.0, { properties: ['position'], mergeEps: 0.025 });
  assert.deepEqual(Array.from(clip.getKeyframeTimes('position')), [1.5, 2]);

  // 4. Copiar keyframe en 1.5 y pegar en 2.5
  const copied = clip.extractKeyframeData(1.5, { properties: ['position'] });
  assert.ok(copied && copied.properties.position);
  assert.deepEqual(copied.properties.position.values, [0, 0, 0]);

  const pasted = clip.applyKeyframeData(obj, copied, 2.5);
  assert.deepEqual(pasted, ['position']);
  assert.deepEqual(Array.from(clip.getKeyframeTimes('position')), [1.5, 2, 2.5]);

  // 5. Evaluar el clip mueve el objeto correctamente
  clip.evaluateAt(2.0, obj);
  assert.ok(Math.abs(obj.position.x - 4) < 1e-4);
  clip.evaluateAt(2.5, obj);
  assert.ok(Math.abs(obj.position.x - 0) < 1e-4);

  // 6. Detección de objeto exportable y cambio parcial
  assert.equal(clip.targetsObject(obj, obj), true);
  const changed = AnimationClip.detectChangedProperties(
    { p: new Vec3(0, 0, 0), q: new Quat(), s: new Vec3(1, 1, 1) },
    { p: new Vec3(2, 0, 0), q: new Quat(), s: new Vec3(1, 1, 1) }
  );
  assert.deepEqual(changed, ['position']);
});

test('HistoryManager nativo de la librería deshace y rehace transform + auto-keyframe, escena, esculpido y modelado sin depender del editor', async () => {
  const { HistoryManager, loadSculpt } = MadeCore;
  const { AnimationClip } = await loadAnimation();
  await loadSculpt();
  const { ensureEditableBase: ensureBase, snapshotMeshModelingState } = await loadModeling();

  const scene = new Scene();
  const obj = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff }));
  obj.name = 'CuboUnPaso';
  obj.position.set(0, 0, 0);
  scene.add(obj);

  const clip = new AnimationClip('Movimiento', 3.0);
  let activeClipRef = null;
  const events = [];

  const hm = new HistoryManager({ scene });
  hm.on('change', (e) => events.push(e.action));
  hm.setHooks({
    restoreAnimState: (snap) => {
      activeClipRef = snap.hasClip ? clip : null;
    },
  });

  // 1. runGrouped agrupa transform + animState + animClip (usando restoreSnapshot nativo del clip)
  const beforeLocal = HistoryManager.snapshotTransform(obj);
  obj.position.set(6, 0, 0);
  const afterLocal = HistoryManager.snapshotTransform(obj);

  hm.runGrouped('Transformar', () => {
    hm.push({ type: 'transform', os: [obj], before: [beforeLocal], after: [afterLocal] });
    const beforeState = { hasClip: Boolean(activeClipRef) };
    activeClipRef = clip;
    const beforeClip = clip.captureSnapshot();
    clip.setObjectKeyframe(obj, 1.0, ['position']);
    const afterClip = clip.captureSnapshot();
    hm.push({ type: 'animState', before: beforeState, after: { hasClip: true } });
    hm.push({ type: 'animClip', clip, owner: obj, before: beforeClip, after: afterClip });
  });

  assert.equal(hm.undoLength, 1, 'Transformar + auto-keyframe debe ocupar 1 sola entrada en el historial');
  assert.equal(clip.hasKeyframeAt(1.0), true);
  assert.equal(activeClipRef, clip);
  assert.equal(obj.position.x, 6);

  hm.undo();
  assert.equal(hm.undoLength, 0);
  assert.equal(hm.redoLength, 1);
  assert.equal(clip.hasKeyframeAt(1.0), false);
  assert.equal(activeClipRef, null);
  assert.equal(obj.position.x, 0);

  hm.redo();
  assert.equal(hm.undoLength, 1);
  assert.equal(hm.redoLength, 0);
  assert.equal(clip.hasKeyframeAt(1.0), true);
  assert.equal(activeClipRef, clip);
  assert.equal(obj.position.x, 6);

  // 2. Comando de eliminación nativo (delete)
  const rec = hm.buildRemovalRecord(obj);
  hm.applyRemoval(rec);
  hm.push({ type: 'delete', removals: [rec] });
  assert.equal(scene.children.includes(obj), false);
  hm.undo();
  assert.equal(scene.children.includes(obj), true);
  hm.redo();
  assert.equal(scene.children.includes(obj), false);
  hm.undo();
  assert.equal(scene.children.includes(obj), true);

  // 3. Trazo de esculpido nativo auto-registrado por src/modules/sculpt.js
  const posArr = obj.geometry.attributes.position.array;
  const beforeY = posArr[1];
  const afterY = beforeY + 2.5;
  posArr[1] = afterY;
  hm.push({
    type: 'sculpt',
    mesh: obj,
    geo: obj.geometry,
    diff: {
      indices: new Uint32Array([1]),
      before: new Float32Array([beforeY]),
      after: new Float32Array([afterY]),
    },
  });
  assert.ok(Math.abs(obj.geometry.attributes.position.array[1] - afterY) < 1e-5);
  hm.undo();
  assert.ok(Math.abs(obj.geometry.attributes.position.array[1] - beforeY) < 1e-5);
  hm.redo();
  assert.ok(Math.abs(obj.geometry.attributes.position.array[1] - afterY) < 1e-5);

  // 4. Edición poligonal nativa auto-registrada por src/modules/modeling.js
  ensureBase(obj);
  const beforeModelState = snapshotMeshModelingState(obj);
  obj.geometry.attributes.position.array[0] += 1.25;
  const afterModelState = snapshotMeshModelingState(obj);
  hm.push({ type: 'meshEdit', mesh: obj, beforeState: beforeModelState, afterState: afterModelState, label: 'Mover vértice' });
  hm.undo();
  assert.equal(hm.canUndo, true);
  hm.redo();

  // 5. Comando custom nativo { undo, redo } + eventos emitidos
  let customFlag = 0;
  hm.push({
    label: 'Custom',
    undo: () => { customFlag = 0; },
    redo: () => { customFlag = 42; },
  });
  customFlag = 42;
  hm.undo();
  assert.equal(customFlag, 0);
  hm.redo();
  assert.equal(customFlag, 42);
  assert.ok(events.includes('push') && events.includes('undo') && events.includes('redo'));
});

test('Regresión: Geometry.setIndex(null), HistoryManager vacío, ChunkedInstances BVH/fallback, SkinnedMesh CPU/unbound, Skeleton, morph tracks y GizmoBase cleanup', async () => {
  const { Bone, Skeleton, SkinnedMesh } = await loadRigging();
  const { AnimationClip, NumberArrayKeyframeTrack } = await loadAnimation();
  const { HistoryManager } = MadeCore;

  // 1. Geometry.setIndex(null) limpia índice sin lanzar excepción
  const boxGeo = new BoxGeometry(1, 1, 1);
  assert.ok(boxGeo.index);
  assert.equal(boxGeo.setIndex(null), boxGeo);
  assert.equal(boxGeo.index, null);

  // 2. HistoryManager no dispara onBeforeUndo/onBeforeRedo cuando la pila está vacía
  let beforeUndoCalls = 0;
  let beforeRedoCalls = 0;
  const hm = new HistoryManager();
  hm.setHooks({
    onBeforeUndo: () => { beforeUndoCalls++; },
    onBeforeRedo: () => { beforeRedoCalls++; },
  });
  assert.equal(hm.undo(), null);
  assert.equal(hm.redo(), null);
  assert.equal(beforeUndoCalls, 0);
  assert.equal(beforeRedoCalls, 0);

  // 3. ChunkedInstances sincroniza _visibleChunks al alternar entre ruta fallback y ruta BVH
  await MadeCore.loadMadeOptimizeModule();
  const chunked = new ChunkedInstances(new BoxGeometry(1, 1, 1), new StandardMaterial(), { chunkSize: 10 });
  for (let i = 0; i < 8; i++) {
    chunked.addInstance(new Vec3(i * 20, 0, 0), new Quat(), new Vec3(1, 1, 1));
  }
  chunked.build();
  chunked.updateMatrixWorld();

  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(0, 0, 10);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  cam.updateProjection();

  const farChunk = chunked.chunks.get(chunked._key(14, 0, 0));
  assert.ok(farChunk);

  // Ruta fallback (sin _viewProj): marca visibles todos los chunks y debe registrarlos en _visibleChunks
  chunked.onBeforeRender({}, cam);
  assert.equal(chunked._visibleChunks.length, 8);
  assert.equal(farChunk.meshes[0].visible, true);

  // Ruta BVH (con _viewProj): los chunks fuera del frustum deben ocultarse
  const viewProj = cam.projectionMatrix.clone().multiply(cam.matrixWorldInverse);
  chunked.onBeforeRender({ _viewProj: viewProj }, cam);
  assert.equal(farChunk.meshes[0].visible, false);

  // 4. SkinnedMesh sin esqueleto hace fallback a super.raycast y copy/cloneSkinned preservan _bind en CPU skinning
  const unboundGeo = new BoxGeometry(1, 1, 1);
  const unboundSkinned = new SkinnedMesh(unboundGeo, new StandardMaterial());
  unboundSkinned.updateMatrixWorld();
  const rc = new Raycaster().set(new Vec3(0, 0, 5), new Vec3(0, 0, -1));
  const unboundHits = [];
  unboundSkinned.raycast(rc, unboundHits);
  assert.ok(unboundHits.length > 0);

  const skinGeo = new Geometry();
  skinGeo.setAttribute('position', new Float32Array([0, 0, 0, 0, 2, 0, 1, 2, 0]), 3);
  skinGeo.setAttribute('normal', new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3);
  skinGeo.setAttribute('skinIndex', new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 4);
  skinGeo.setAttribute('skinWeight', new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4);
  const bone = new Bone();
  const skel = new Skeleton([bone]);
  const cpuSkinned = new SkinnedMesh(skinGeo, new StandardMaterial());
  cpuSkinned.gpuSkinning = false;
  cpuSkinned.add(bone);
  cpuSkinned.bind(skel);
  bone.position.set(5, 0, 0);
  cpuSkinned.updateWorldMatrix(true, true);
  skel.update();
  cpuSkinned.updateSkinnedVertices();
  assert.equal(cpuSkinned.geometry.attributes.position.array[0], 5);

  const copiedCpu = new SkinnedMesh(cpuSkinned.geometry.clone(), cpuSkinned.material).copy(cpuSkinned, false);
  assert.equal(copiedCpu._bind[0], 0);
  const clonedRoot = cloneSkinned(cpuSkinned, { copyGeometry: true });
  assert.equal(clonedRoot._bind[0], 0);

  // 5. Skeleton.update tolera huecos en bones / boneInverses
  const sparseSkel = new Skeleton([bone, null], [skel.boneInverses[0].clone()]);
  sparseSkel.update();
  assert.equal(sparseSkel.boneMatrices[16], 1);

  // 6. AnimationClip.getOrCreateTrack/setObjectKeyframe crea NumberArrayKeyframeTrack para morphTargetInfluences/weights
  const morphMesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
  morphMesh.name = 'CaraMorph';
  morphMesh.morphTargetInfluences = [0.25, 0.75];
  const morphClip = new AnimationClip('Morphs', 2.0);
  morphClip.setObjectKeyframe(morphMesh, 0, ['morphTargetInfluences']);
  const morphTrack = morphClip.getTrackByTarget(morphMesh, 'morphTargetInfluences');
  assert.ok(morphTrack instanceof NumberArrayKeyframeTrack);
  assert.equal(morphTrack.valueSize, 2);
  const morphSnap = morphTrack.captureSnapshot();
  morphTrack.valueSize = 99;
  morphTrack.restoreSnapshot(morphSnap);
  assert.equal(morphTrack.valueSize, 2);

  // 7. GizmoBase.dispose limpia temporizador de long-press pendiente
  const noop = () => {};
  const mockDom = { addEventListener: noop, removeEventListener: noop, getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) };
  const mockOverlay = { width: 100, height: 100, style: {}, getContext: () => ({}) };
  const gizmo = new GizmoBase(cam, mockDom, { overlay: mockOverlay });
  let timerFired = false;
  gizmo._longPressTimer = setTimeout(() => { timerFired = true; }, 10);
  gizmo.dispose();
  assert.equal(gizmo._longPressTimer, 0);
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(timerFired, false);
});

test('viewportCoords detecta teléfonos móviles y transforma punteros en modo horizontal 90°', () => {
  // 1. Detección de teléfono vs escritorio/tablet
  assert.equal(
    isMobilePhoneDevice({
      navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' },
      window: { innerWidth: 390, innerHeight: 844, screen: { width: 390, height: 844 } },
    }),
    true
  );
  assert.equal(
    isMobilePhoneDevice({
      navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36' },
      window: { innerWidth: 412, innerHeight: 915, screen: { width: 412, height: 915 } },
    }),
    true
  );
  assert.equal(
    isMobilePhoneDevice({
      navigator: {
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
        userAgentData: { mobile: false },
        maxTouchPoints: 0,
      },
      window: {
        innerWidth: 380,
        innerHeight: 700,
        screen: { width: 1920, height: 1080 },
        matchMedia: () => ({ matches: false }),
      },
    }),
    false
  );
  assert.equal(
    isMobilePhoneDevice({
      navigator: {
        userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
        maxTouchPoints: 5,
      },
      window: {
        innerWidth: 820,
        innerHeight: 1180,
        screen: { width: 820, height: 1180 },
        matchMedia: () => ({ matches: true }),
      },
    }),
    false
  );
  assert.equal(
    isMobilePhoneDevice({
      navigator: {
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
        userAgentData: { mobile: false },
        maxTouchPoints: 10,
      },
      window: {
        innerWidth: 500,
        innerHeight: 700,
        screen: { width: 1366, height: 768 },
        matchMedia: () => ({ matches: true }),
      },
    }),
    false
  );

  // 2. Transformación de coordenadas y tamaño lógico en rotación CSS de 90°
  const fakeWin = { innerWidth: 400, innerHeight: 800 };
  const fakeDocOff = { documentElement: { classList: { contains: () => false } } };
  const fakeDocOn = { documentElement: { classList: { contains: (c) => c === 'is-mobile-landscape-90' } } };

  assert.equal(isCssLandscape90(fakeDocOff), false);
  assert.equal(isCssLandscape90(fakeDocOn), true);
  assert.deepEqual(getLogicalViewportSize(fakeWin, fakeDocOff), { width: 400, height: 800 });
  assert.deepEqual(getLogicalViewportSize(fakeWin, fakeDocOn), { width: 800, height: 400 });

  // Con rotate(90deg) + translateX(100vw):
  // Esquina superior derecha de pantalla (clientX=400, clientY=0) -> origen local (0, 0)
  assert.deepEqual(clientToViewportPoint({ clientX: 400, clientY: 0 }, fakeWin, fakeDocOn), { x: 0, y: 0 });
  // Esquina inferior izquierda de pantalla (clientX=0, clientY=800) -> esquina opuesta local (800, 400)
  assert.deepEqual(clientToViewportPoint({ clientX: 0, clientY: 800 }, fakeWin, fakeDocOn), { x: 800, y: 400 });

  // Rectángulo del visor en pantalla vertical (42px de barra superior en lado derecho de pantalla):
  // En local sin rotar: topbar = 42px -> viewport tiene x0=42..800 (W=758), y0=0..400 (H=400).
  // En pantalla rotada: left=0, right=400 (width=400), top=42, bottom=800 (height=758).
  const rotRect = { left: 0, right: 400, top: 42, bottom: 800, width: 400, height: 758 };
  assert.deepEqual(clientToLocalPointFromRect(rotRect, { clientX: 400, clientY: 42 }, 758, 400, fakeDocOn), [0, 0]);
  assert.deepEqual(clientToLocalPointFromRect(rotRect, { clientX: 0, clientY: 800 }, 758, 400, fakeDocOn), [758, 400]);
  assert.deepEqual(clientToLocalPointFromRect(rotRect, { clientX: 200, clientY: 421 }, 758, 400, fakeDocOn), [379, 200]);
});

test('Librería rigging: Rigger, pesos automáticos, pincel/borrador, espejo, imán y fijado con undo/redo', async () => {
  const {
    Bone,
    Skeleton,
    SkeletonHelper,
    SkinnedMesh,
    Rigger,
    computeAutoSkinWeights,
    applyWeightBrushAt,
    bindMeshesToSkeleton,
  } = await loadRigging();

  const geo = new Geometry();
  // Dos triángulos simples en Y=0 y Y=2
  geo.setAttribute('position', new Float32Array([
    -0.2, 0, 0,
     0.2, 0, 0,
     0.0, 1, 0,
    -0.2, 2, 0,
     0.2, 2, 0,
  ]), 3);
  geo.setAttribute('normal', new Float32Array([
    0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
  ]), 3);
  geo.setIndex([0, 1, 2, 2, 3, 4]);

  const bRoot = new Bone();
  bRoot.name = 'Base';
  bRoot.length = 1.0;

  const bTop = new Bone();
  bTop.name = 'Punta';
  bTop.position.set(0, 1, 0);
  bTop.length = 1.0;
  bRoot.add(bTop);

  const skinned = new SkinnedMesh(geo, new StandardMaterial({ color: 0xffffff, vertexColors: true }));
  skinned.position.set(2, 0, 0);
  skinned.add(bRoot);
  skinned.updateWorldMatrix(true, true);

  const bones = [bRoot, bTop];
  const { skinIndex, skinWeight } = computeAutoSkinWeights(geo, skinned.matrixWorld, bones);
  geo.setAttribute('skinIndex', skinIndex, 4);
  geo.setAttribute('skinWeight', skinWeight, 4);
  skinned.bind(new Skeleton(bones), skinned.matrixWorld.clone());

  // Cada vértice debe sumar ~1.0 en sus pesos
  for (let v = 0; v < 5; v++) {
    const sum = skinWeight[v * 4] + skinWeight[v * 4 + 1] + skinWeight[v * 4 + 2] + skinWeight[v * 4 + 3];
    assert.ok(Math.abs(sum - 1) < 1e-4, `peso vértice ${v} = ${sum}`);
  }
  // Vértice inferior (y=0) debe estar dominado por bRoot (índice 0); vértice superior (y=2) por bTop (índice 1)
  assert.equal(Math.round(skinIndex[0]), 0);
  assert.equal(Math.round(skinIndex[3 * 4]), 1);

  // Pintar influencia de bTop cerca del vértice inferior (2, 0, 0)
  const changedPaint = applyWeightBrushAt(skinned, new Vec3(2, 0, 0), bTop, 0.6, 0.85, false);
  assert.equal(changedPaint, true);
  assert.ok(geo.attributes.color, 'heatmap color attribute creado');

  // Borrar pesos de bTop cerca de (2, 2, 0)
  const changedErase = applyWeightBrushAt(skinned, new Vec3(2, 2, 0), bTop, 0.6, 0.9, true);
  assert.equal(changedErase, true);

  // Verificar deformación tras rotar bTop 90°
  bTop.quaternion.setFromAxisAngle(new Vec3(0, 0, 1), Math.PI * 0.5);
  skinned.updateWorldMatrix(true, true);
  skinned.skeleton.update();
  const out = new Float32Array(15);
  skinned.computeSkinnedWorld(out, 5);
  assert.ok(Number.isFinite(out[9]) && Number.isFinite(out[10]));

  // En un cubo ancho (1.3x1.3x1.3) con 2 huesos, la parte inferior (y=-0.5) y las esquinas de la punta (y=+0.65)
  // deben quedar aisladas al 100% en su hueso respectivo sin fugas ni pellizcos en la punta
  const cubeGeo = new BoxGeometry(1.3, 1.3, 1.3, 8, 8, 8);
  const cRoot = new Bone();
  cRoot.position.set(0, -0.5, 0);
  cRoot.length = 0.5;
  const cTop = new Bone();
  cTop.position.set(0, 0.5, 0);
  cTop.length = 0.5;
  cRoot.add(cTop);
  const cubeMesh = new SkinnedMesh(cubeGeo, new StandardMaterial());
  cubeMesh.add(cRoot);
  cubeMesh.updateWorldMatrix(true, true);

  const { skinIndex: cIdx, skinWeight: cWt } = computeAutoSkinWeights(cubeGeo, cubeMesh.matrixWorld, [cRoot, cTop]);
  const cPos = cubeGeo.attributes.position.array;
  const weightOf = (vi, boneIdx) => {
    let w = 0;
    for (let j = 0; j < 4; j++) {
      if (cWt[vi * 4 + j] > 0 && Math.round(cIdx[vi * 4 + j]) === boneIdx) w += cWt[vi * 4 + j];
    }
    return w;
  };
  let checkedBottom = 0, checkedTopCorner = 0, checkedJoint = 0;
  for (let vi = 0; vi < cubeGeo.attributes.position.count; vi++) {
    const x = cPos[vi * 3], y = cPos[vi * 3 + 1], z = cPos[vi * 3 + 2];
    if (y <= -0.35) {
      assert.ok(weightOf(vi, 1) < 0.01, `parte inferior y=${y} no debe deformarse con hueso superior`);
      checkedBottom++;
    } else if (y >= 0.45 && Math.abs(x) > 0.5 && Math.abs(z) > 0.5) {
      assert.ok(weightOf(vi, 1) > 0.99, `esquina superior y=${y} debe moverse 100% con la punta`);
      checkedTopCorner++;
    } else if (Math.abs(y) < 0.01) {
      const w0 = weightOf(vi, 0);
      const w1 = weightOf(vi, 1);
      assert.ok(Math.abs(w0 - 0.5) < 0.05 && Math.abs(w1 - 0.5) < 0.05);
      checkedJoint++;
    }
  }
  assert.ok(checkedBottom > 0 && checkedTopCorner > 0 && checkedJoint > 0);

  // Point-bones (length = 0): los vértices de la punta deben quedar asignados al hueso hoja sin empate 50/50 con el padre
  const pRoot = new Bone();
  pRoot.position.set(0, -0.5, 0);
  const pTop = new Bone();
  pTop.position.set(0, 1.0, 0);
  pRoot.add(pTop);
  const ptCubeMesh = new SkinnedMesh(cubeGeo, new StandardMaterial());
  ptCubeMesh.add(pRoot);
  ptCubeMesh.updateWorldMatrix(true, true);

  const { skinIndex: pIdx, skinWeight: pWt } = computeAutoSkinWeights(cubeGeo, ptCubeMesh.matrixWorld, [pRoot, pTop]);
  const weightPointOf = (vi, boneIdx) => {
    let w = 0;
    for (let j = 0; j < 4; j++) {
      if (pWt[vi * 4 + j] > 0 && Math.round(pIdx[vi * 4 + j]) === boneIdx) w += pWt[vi * 4 + j];
    }
    return w;
  };
  let checkedPtBottom = 0, checkedPtTip = 0;
  for (let vi = 0; vi < cubeGeo.attributes.position.count; vi++) {
    const y = cPos[vi * 3 + 1];
    if (y <= -0.35) {
      assert.ok(weightPointOf(vi, 0) > 0.99, `base y=${y} debe pertenecer al hueso raíz punto`);
      checkedPtBottom++;
    } else if (y >= 0.55) {
      assert.ok(weightPointOf(vi, 1) > 0.99, `punta y=${y} debe pertenecer al hueso hoja punto sin empate con padre`);
      checkedPtTip++;
    }
  }
  assert.ok(checkedPtBottom > 0 && checkedPtTip > 0);

  // SkeletonHelper.pickScreen permite tocar la punta (tail) del último hueso cuando tiene longitud explícita
  const helper = new SkeletonHelper(cubeMesh);
  const testCam = new PerspectiveCamera(50, 1, 0.1, 100);
  testCam.position.set(0, 0, 5);
  testCam.lookAt(0, 0, 0);
  testCam.updateMatrixWorld();
  testCam.updateProjection();

  const noop = () => {};
  const fakeCtx = {
    save: noop, restore: noop, beginPath: noop, moveTo: noop, lineTo: noop,
    closePath: noop, fill: noop, stroke: noop, arc: noop, setLineDash: noop,
  };
  helper.draw2D(fakeCtx, testCam, 400, 400, { sceneRoot: cubeMesh });
  const tailScreen = helper._rigScreens?.tails?.[0];
  assert.ok(tailScreen && tailScreen.bone === cTop);
  const pickedTip = helper.pickScreen(tailScreen.x + 8, tailScreen.y, true);
  assert.ok(pickedTip && pickedTip.bone === cTop, 'tocar la punta del último hueso debe seleccionarlo');
  assert.equal(pickedTip.hitKind, 'tail');

  // Con huesos-punto (length = 0): solo puntos cuando están sueltos, y líneas únicamente al conectar 2 huesos
  const pointHelper = new SkeletonHelper(ptCubeMesh);
  pointHelper.draw2D(fakeCtx, testCam, 400, 400, { sceneRoot: ptCubeMesh });
  assert.equal(pointHelper._rigScreens?.joints?.length, 2, 'cada hueso debe proyectar exactamente un punto');
  assert.equal(pointHelper._rigScreens?.segs?.length, 1, 'debe dibujarse una sola conexión entre ambos huesos');
  assert.equal(pointHelper._rigScreens?.tails?.length, 0, 'no debe haber colas fantasma sin hueso');

  // Flujo completo de Rigger desde la librería (huesos como puntos + imán + espejo + cadena + conexión + fijado + undo/redo)
  const scene = new Scene();
  const rawMesh = new Mesh(new BoxGeometry(1.4, 2.0, 1.0, 2, 4, 2), new StandardMaterial());
  scene.add(rawMesh);
  scene.updateMatrixWorld(true, true);

  const rigEditor = new Rigger({ boneTool: true, mirror: true, magnet: true });
  rigEditor.setEnabled(true);

  const r1 = rigEditor.tapBoneTool(165, 260, 400, 400, testCam, Rigger.collectContext(rawMesh), { scene });
  assert.equal(r1.action, 'startRoot');
  assert.ok(r1.bone && r1.mirrorBone, 'espejo debe crear hueso izquierdo y derecho');
  assert.equal(r1.bone.length, 0, 'el hueso raíz debe ser solo un punto (length = 0)');
  assert.equal(r1.mirrorBone.length, 0);
  assert.ok(Math.abs(r1.bone.position.z) < 1e-3, 'imán debe centrar el hueso en Z=0');

  const r1Helper = new SkeletonHelper(rawMesh);
  r1Helper.draw2D(fakeCtx, testCam, 400, 400, { sceneRoot: rawMesh });
  assert.equal(r1Helper._rigScreens?.joints?.length, 2);
  assert.equal(r1Helper._rigScreens?.segs?.length, 0, 'un hueso independiente no debe dibujar línea alguna');

  const r2 = rigEditor.tapBoneTool(165, 200, 400, 400, testCam, Rigger.collectContext(rawMesh), { scene });
  assert.equal(r2.action, 'chainChild');
  assert.equal(r2.bone.length, 0, 'el segundo toque debe crear un segundo hueso punto');
  assert.ok(r2.bone.parent === r1.bone && r2.mirrorBone.parent === r1.mirrorBone, 'el segundo hueso se conecta al primero');

  r1Helper.invalidateRig();
  r1Helper.draw2D(fakeCtx, testCam, 400, 400, { sceneRoot: rawMesh });
  assert.equal(r1Helper._rigScreens?.joints?.length, 4);
  assert.equal(r1Helper._rigScreens?.segs?.length, 2, 'al conectar 2 huesos (L y R) aparecen sus 2 líneas de conexión');

  const r3 = rigEditor.tapBoneTool(165, 140, 400, 400, testCam, Rigger.collectContext(rawMesh), { scene });
  assert.equal(r3.action, 'chainChild');
  assert.equal(r3.bone.length, 0);
  assert.ok(r3.bone.parent === r2.bone && r3.mirrorBone.parent === r2.mirrorBone);

  // Tocar en vacío deselecciona el hueso activo; crear un hueso independiente y conectarlo tocando otro hueso raíz
  const deselectRes = rigEditor.tapBoneTool(10, 10, 400, 400, testCam, Rigger.collectContext(rawMesh), { scene });
  assert.equal(deselectRes.action, 'deselectTip');
  const soloEditor = new Rigger({ boneTool: true, mirror: false, magnet: true });
  soloEditor.setEnabled(true);
  const soloMesh = new Mesh(new BoxGeometry(1.4, 2.0, 1.0, 2, 4, 2), new StandardMaterial());
  scene.add(soloMesh);
  scene.updateMatrixWorld(true, true);

  const sA = soloEditor.tapBoneTool(200, 250, 400, 400, testCam, Rigger.collectContext(soloMesh), { scene });
  assert.equal(sA.action, 'startRoot');
  assert.equal(sA.bone.length, 0);
  // Tocar de nuevo el mismo hueso activo lo deselecciona
  const sAEp = Rigger.getScreenEndpoints([sA.bone], testCam, 400, 400)[0];
  const toggleOff = soloEditor.tapBoneTool(sAEp.x, sAEp.y, 400, 400, testCam, Rigger.collectContext(soloMesh), { scene });
  assert.equal(toggleOff.action, 'deselectTip');

  const sB = soloEditor.tapBoneTool(200, 160, 400, 400, testCam, Rigger.collectContext(soloMesh), { scene });
  assert.equal(sB.action, 'startRoot');
  assert.ok(sB.bone.parent === soloMesh);
  sA.bone.updateWorldMatrix(true, false);
  const sAWorldBefore = sA.bone.getWorldPosition(new Vec3()).clone();
  sB.bone.updateWorldMatrix(true, false);
  const sBWorldBefore = sB.bone.getWorldPosition(new Vec3()).clone();
  const sAEp2 = Rigger.getScreenEndpoints([sA.bone], testCam, 400, 400)[0];
  const sBEp = Rigger.getScreenEndpoints([sB.bone], testCam, 400, 400)[0];

  // Deseleccionar sB tocándolo de nuevo, seleccionar sA y luego tocar sB para conectar sA -> sB
  const deselB = soloEditor.tapBoneTool(sBEp.x, sBEp.y, 400, 400, testCam, Rigger.collectContext(soloMesh), { scene });
  assert.equal(deselB.action, 'deselectTip');
  const selA = soloEditor.tapBoneTool(sAEp2.x, sAEp2.y, 400, 400, testCam, Rigger.collectContext(soloMesh), { scene });
  assert.equal(selA.action, 'selectTip');
  const conn = soloEditor.tapBoneTool(sBEp.x, sBEp.y, 400, 400, testCam, Rigger.collectContext(soloMesh), { scene });
  assert.equal(conn.action, 'connectBones');
  assert.equal(sB.bone.parent, sA.bone, 'tocar un hueso libre con otro activo debe conectarlos');
  sB.bone.updateWorldMatrix(true, false);
  assert.ok(sB.bone.getWorldPosition(new Vec3()).distanceTo(sBWorldBefore) < 1e-4, 'conectar huesos debe preservar la posición mundial');
  assert.ok(sA.bone.getWorldPosition(new Vec3()).distanceTo(sAWorldBefore) < 1e-4);

  conn.command.undo();
  assert.equal(sB.bone.parent, soloMesh, 'undo debe desconectar los huesos');
  conn.command.redo();
  assert.equal(sB.bone.parent, sA.bone, 'redo debe reconectar los huesos');
  scene.remove(soloMesh);

  const bindRes = rigEditor.bindRig(Rigger.collectContext(rawMesh), { scene });
  assert.equal(bindRes.ok, true);
  assert.ok(bindRes.primarySkinned.isSkinnedMesh);
  assert.equal(scene.children.includes(bindRes.primarySkinned), true);
  assert.equal(scene.children.includes(rawMesh), false);

  bindRes.undo();
  assert.equal(scene.children.includes(rawMesh), true);
  bindRes.redo();
  assert.equal(scene.children.includes(bindRes.primarySkinned), true);

  // bindMeshesToSkeleton standalone (con longitud explícita para probar boneTail en GizmoBase)
  const plain = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
  const soloBone = new Bone();
  soloBone.length = 0.8;
  plain.add(soloBone);
  const directBind = bindMeshesToSkeleton([plain], [soloBone]);
  assert.equal(directBind.ok, true);
  assert.equal(directBind.primarySkinned.isSkinnedMesh, true);

  // GizmoBase: seleccionar y arrastrar directamente la cabecita/punta del último hueso
  const gizmoCtx = {
    setTransform: noop, clearRect: noop, save: noop, restore: noop,
    beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop,
    fill: noop, stroke: noop, arc: noop, setLineDash: noop,
    fillRect: noop, measureText: () => ({ width: 20 }), fillText: noop, roundRect: noop,
  };
  const gizmoDom = {
    clientWidth: 400,
    clientHeight: 400,
    style: {},
    addEventListener: noop,
    removeEventListener: noop,
    setPointerCapture: noop,
    releasePointerCapture: noop,
    hasPointerCapture: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
  };
  const gizmoOverlay = { width: 400, height: 400, style: {}, getContext: () => gizmoCtx };
  const rigGizmo = new GizmoBase(testCam, gizmoDom, { overlay: gizmoOverlay, mode: 'rotate' });
  rigGizmo.attach(directBind.primarySkinned);
  rigGizmo._draw2D(true);
  const rigHelper = rigGizmo._getRigHelper();
  const lastTipScreen = rigHelper._rigScreens?.tails?.[0];
  assert.ok(lastTipScreen, 'un hueso con longitud explícita debe proyectar su punta en GizmoBase');
  const tipBone = lastTipScreen.bone;
  const beforeTailWorld = tipBone.getWorldTail().clone();

  rigGizmo._down({
    pointerId: 7,
    pointerType: 'mouse',
    button: 0,
    clientX: lastTipScreen.x,
    clientY: lastTipScreen.y,
    shiftKey: false,
    stopImmediatePropagation: noop,
    preventDefault: noop,
  });
  assert.ok(rigGizmo.object === tipBone, 'tocar la punta debe seleccionar el último hueso');
  assert.equal(rigGizmo.drag?.key, 'boneTail', 'arrastrar la punta debe iniciar modo boneTail');

  rigGizmo._move({
    pointerId: 7,
    pointerType: 'mouse',
    clientX: lastTipScreen.x + 48,
    clientY: lastTipScreen.y + 12,
  });
  assert.equal(rigGizmo.drag?.moved, true);
  rigGizmo._up({
    pointerId: 7,
    pointerType: 'mouse',
    clientX: lastTipScreen.x + 48,
    clientY: lastTipScreen.y + 12,
  });
  const afterTailWorld = tipBone.getWorldTail();
  assert.ok(afterTailWorld.distanceTo(beforeTailWorld) > 0.1, 'arrastrar la punta debe rotar/mover el último hueso');

  // GizmoBase en esqueleto de huesos-punto (bindRes.primarySkinned): cada punto corresponde a un hueso seleccionable
  rigGizmo.attach(bindRes.primarySkinned);
  rigGizmo._draw2D(true);
  const ptRigScreens = rigGizmo._getRigHelper()._rigScreens;
  assert.equal(ptRigScreens?.tails?.length, 0, 'el esqueleto de huesos-punto no debe dibujar puntas extra');
  assert.equal(ptRigScreens?.joints?.length, 6, 'debe haber 6 puntos para 6 huesos (3 L + 3 R)');
  assert.equal(ptRigScreens?.segs?.length, 4, 'debe haber 4 líneas de conexión (2 L + 2 R)');
  rigGizmo.dispose();
});

test('AnimationTimeline y AnimationClip aíslan keyframes por hueso y por objeto sin contaminar otros nodos', async () => {
  const { AnimationClip, AnimationTimeline, VectorKeyframeTrack, QuaternionKeyframeTrack } = await loadAnimation();
  const { Rigger } = await loadRigging();

  // 1. Sample rig de Rigger: keyframear Torso no debe crear ni mostrar keyframes en Cabeza, Cadera u otro objeto
  const rig = Rigger.createSampleRig();
  const box = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
  const scene = new Scene();
  scene.add(rig);
  scene.add(box);
  scene.updateMatrixWorld(true, true);

  const torso = rig.getObjectByName('Torso');
  const cabeza = rig.getObjectByName('Cabeza');
  const cadera = rig.getObjectByName('Cadera');
  assert.ok(torso && cabeza && cadera);

  const tl = new AnimationTimeline();
  tl.syncForSelection(torso);
  assert.equal(tl.currentClip, null);
  assert.deepEqual(tl.getKeyframeTimesForSelection(torso), []);

  // Simular rotación solo de Torso en t = 1.0s
  const beforeTorso = HistoryManager.snapshotTransform(torso);
  const beforeCabeza = HistoryManager.snapshotTransform(cabeza);
  const beforeBox = HistoryManager.snapshotTransform(box);
  torso.rotation.z = 0.6;
  torso.updateMatrixWorld();
  const afterTorso = HistoryManager.snapshotTransform(torso);

  // Pasar también otros nodos sin cambios en recordAutoKeyframe no debe crear keyframes fantasma en ellos
  const rec = tl.recordAutoKeyframe([torso, cabeza, box], {
    beforeList: [beforeTorso, beforeCabeza, beforeBox],
    afterList: [afterTorso, HistoryManager.snapshotTransform(cabeza), HistoryManager.snapshotTransform(box)],
    toolProperties: ['quaternion'],
    time: 1.0,
  });
  assert.equal(rec.length, 1);
  assert.equal(rec[0].target, torso);
  assert.equal(rec[0].owner, rig, 'El clip automático del hueso debe quedar en la raíz del rig');
  assert.equal(tl.allClips.length, 1);
  assert.equal(tl.getObjectClips(rig).length, 1);
  assert.equal(tl.getObjectClips(torso).length, 0);
  assert.deepEqual(tl.getKeyframeTimesForSelection(torso), [1.0]);
  assert.equal(tl.hasKeyframeAtSelection(torso, 1.0, ['quaternion']), true);

  // Seleccionar otro hueso del mismo rig comparte el clip del rig, pero sus keyframes siguen aislados (vacíos si no tiene pistas propias)
  tl.syncForSelection(cabeza);
  const rigClip = tl.getActiveClipForObject(rig);
  assert.equal(tl.currentClip, rigClip, 'Hueso del mismo rig comparte la animación del rig');
  assert.deepEqual(tl.getKeyframeTimesForSelection(cabeza), []);
  assert.equal(tl.hasKeyframeAtSelection(cabeza, 1.0), false);

  tl.syncForSelection(cadera);
  assert.equal(tl.currentClip, rigClip);
  assert.deepEqual(tl.getKeyframeTimesForSelection(cadera), []);

  // Objeto externo (box) sigue completamente aislado sin heredar la animación del rig
  tl.syncForSelection(box);
  assert.equal(tl.currentClip, null);
  assert.deepEqual(tl.getKeyframeTimesForSelection(box), []);

  // Keyframe en Cabeza a t = 0.5s debe reutilizar el MISMO clip del rig sin crear un clip independiente por hueso
  const cabezaRes = tl.insertKeyframe(cabeza, 0.5, { properties: ['quaternion'] });
  assert.equal(cabezaRes.ok, true);
  assert.equal(cabezaRes.createdNewClip, false);
  assert.equal(cabezaRes.clip, rigClip);
  assert.equal(tl.allClips.length, 1, 'Editar otro hueso no debe crear otra animación independiente');
  assert.equal(tl.getObjectClips(cabeza).length, 0);
  assert.deepEqual(tl.getKeyframeTimesForSelection(cabeza), [0.5]);
  assert.deepEqual(tl.getKeyframeTimesForSelection(torso), [1.0], 'Agregar keyframe en Cabeza no altera los de Torso');

  // Reproducción simultánea de ambos huesos
  tl.insertKeyframe(torso, 0.0, { properties: ['quaternion'] });
  torso.rotation.z = 0;
  torso.updateMatrixWorld();
  tl.setCurrentTime(1.0, [rig, box], scene);
  assert.ok(Math.abs(torso.rotation.z - 0.6) < 0.05);

  // Crear manualmente una segunda animación desde un hueso la registra en la raíz del rig y la usan todos los huesos
  const manualSecond = tl.createClip(cabeza, 'Caminar', { duration: 2.0, select: true });
  assert.equal(tl.getClipOwner(manualSecond), rig);
  assert.equal(tl.getObjectClips(rig).length, 2);
  tl.syncForSelection(torso);
  assert.equal(tl.currentClip, manualSecond);
  const torsoSecondRes = tl.insertKeyframe(torso, 0.25, { properties: ['quaternion'] });
  assert.equal(torsoSecondRes.clip, manualSecond);
  assert.deepEqual(tl.getKeyframeTimesForSelection(torso), [0.25]);
  assert.deepEqual(tl.getKeyframeTimesForSelection(cabeza), []);

  // Volver manualmente a la primera animación recupera las pistas de ambos huesos en ese clip
  tl.selectClip(rigClip, { roots: [rig, box], fallbackRoot: scene });
  tl.syncForSelection(torso);
  assert.equal(tl.currentClip, rigClip);
  assert.deepEqual(tl.getKeyframeTimesForSelection(torso), [0, 1.0]);
  assert.deepEqual(tl.getKeyframeTimesForSelection(cabeza), [0.5]);

  // 2. Clip multi-pista compartido (estilo GLB importado en raíz): cada hueso ve/edita únicamente sus propias pistas
  const glbClip = new AnimationClip('Walk', 2.0);
  glbClip.addTrack(new QuaternionKeyframeTrack('Torso.quaternion', [0, 1.0], [0, 0, 0, 1, 0, 0, 0.5, 0.8660254]));
  glbClip.addTrack(new VectorKeyframeTrack('Cabeza.position', [0, 1.5], [0, 0.8, 0, 0, 1.1, 0]));
  const glbTl = new AnimationTimeline();
  glbTl.registerImportedClips(rig, [glbClip]);

  glbTl.syncForSelection(torso);
  assert.equal(glbTl.currentClip, glbClip);
  assert.deepEqual(glbTl.getKeyframeTimesForSelection(torso), [0, 1.0]);
  assert.equal(glbTl.hasKeyframeAtSelection(torso, 1.5), false);

  glbTl.syncForSelection(cabeza);
  assert.equal(glbTl.currentClip, glbClip);
  assert.deepEqual(glbTl.getKeyframeTimesForSelection(cabeza), [0, 1.5]);
  assert.equal(glbTl.hasKeyframeAtSelection(cabeza, 1.0), false);

  // Hueso sin pistas aún comparte el clip del rig pero sin mostrar keyframes ajenos, y al editarlo usa el mismo clip
  glbTl.syncForSelection(cadera);
  assert.equal(glbTl.currentClip, glbClip);
  assert.deepEqual(glbTl.getKeyframeTimesForSelection(cadera), []);
  const caderaRes = glbTl.insertKeyframe(cadera, 0.25, { properties: ['quaternion'] });
  assert.equal(caderaRes.clip, glbClip);
  assert.equal(glbTl.allClips.length, 1);
  assert.deepEqual(glbTl.getKeyframeTimesForSelection(cadera), [0.25]);

  // Borrar keyframe de Cabeza en t=1.5s dentro del clip compartido no toca Torso en t=1.0s ni t=0s
  const rmRes = glbTl.removeKeyframe(cabeza, 1.5, { roots: [rig], fallbackRoot: scene });
  assert.equal(rmRes.ok, true);
  assert.deepEqual(glbTl.getKeyframeTimesForSelection(cabeza), [0]);
  assert.deepEqual(glbTl.getKeyframeTimesForSelection(torso), [0, 1.0]);

  // Mover keyframe de Torso en clip compartido respeta los de Cabeza
  const snapBeforeMove = glbClip.captureSnapshot();
  glbClip.commitMoveKeyframe(snapBeforeMove, 1.0, 0.75, { target: torso, owner: rig });
  assert.deepEqual(glbTl.getKeyframeTimesForSelection(torso), [0, 0.75]);
  assert.deepEqual(glbTl.getKeyframeTimesForSelection(cabeza), [0]);

  // 3. Jerarquía multi-parte estilo GLB (Grupo -> Armature -> Huesos + SkinnedMesh hermano): todos resuelven al Grupo raíz
  const { Bone, Skeleton, SkinnedMesh } = await loadRigging();
  const charGroup = new Object3D();
  charGroup.name = 'PersonajeGLB';
  const armature = new Object3D();
  armature.name = 'Armature';
  const hips = new Bone();
  hips.name = 'Hips';
  const armL = new Bone();
  armL.name = 'Arm';
  const armR = new Bone();
  armR.name = 'Arm'; // Mismo nombre para comprobar que no colisionan en el mismo clip
  hips.add(armL, armR);
  armature.add(hips);
  const bodySkinned = new SkinnedMesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
  bodySkinned.name = 'BodyMesh';
  bodySkinned.bind(new Skeleton([hips, armL, armR]));
  charGroup.add(armature, bodySkinned);
  scene.add(charGroup);

  const grpTl = new AnimationTimeline();
  const armLRes = grpTl.insertKeyframe(armL, 0.5, { properties: ['quaternion'] });
  const armRRes = grpTl.insertKeyframe(armR, 1.0, { properties: ['quaternion'] });
  assert.equal(armLRes.owner, charGroup);
  assert.equal(armRRes.owner, charGroup);
  assert.equal(armRRes.clip, armLRes.clip);
  assert.equal(grpTl.allClips.length, 1);
  assert.deepEqual(grpTl.getKeyframeTimesForSelection(armL), [0.5]);
  assert.deepEqual(grpTl.getKeyframeTimesForSelection(armR), [1.0]);
});

test('Helpers de Object3D, HistoryManager y OrbitControls encapsulan matemáticas de escena fuera de la capa web', () => {
  const parent = new Object3D();
  parent.position.set(2, 0, -1);
  parent.rotation.y = Math.PI / 2;
  parent.updateMatrixWorld(true, true);

  const src = new Object3D();
  src.position.set(1, 3, 2);
  src.rotation.x = 0.4;
  src.updateMatrixWorld(true, true);

  const childCam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
  parent.add(childCam);
  const before = HistoryManager.snapshotTransform(childCam);
  childCam.copyWorldTransformFrom(src);
  const after = HistoryManager.snapshotTransform(childCam);

  assert.equal(HistoryManager.hasTransformChanged(before, after, { includePivot: false }), true);
  assert.equal(HistoryManager.hasTransformChanged(after, HistoryManager.cloneTransform(after)), false);
  const camWorld = childCam.getWorldPosition(new Vec3());
  assert.ok(camWorld.distanceTo(src.getWorldPosition(new Vec3())) < 1e-4);
  const camQuat = childCam.getWorldQuaternion(new Quat());
  assert.ok(Math.abs(camQuat.dot(src.getWorldQuaternion(new Quat()))) > 0.9999);

  // Shadows recursivos
  const group = new Object3D();
  const childMesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
  childMesh.castShadow = false;
  group.castShadow = false;
  group.add(childMesh);
  assert.equal(group.hasShadowCaster(), false);
  group.setCastShadowRecursive(true);
  assert.equal(group.hasShadowCaster(), true);
  assert.equal(childMesh.castShadow, true);

  // OrbitControls.focusOnObject
  const fakeDom = { style: {}, addEventListener: () => {}, removeEventListener: () => {} };
  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(0, 0, 5);
  const controls = new OrbitControls(cam, fakeDom);
  const targetBox = new Mesh(new BoxGeometry(2, 2, 2), new StandardMaterial());
  targetBox.position.set(4, 2, -3);
  controls.focusOnObject(targetBox);
  assert.ok(controls.target.distanceTo(new Vec3(4, 2, -3)) < 1e-4);
  assert.ok(controls.radius >= 0.8 * 2.8 - 1e-3);
});

test('Weight Paint preserva colores RGB, suaviza, refleja en espejo, transfiere al padre al borrar y evita conflicto con OrbitControls', async () => {
  const { Bone, Skeleton, SkinnedMesh, Rigger, applyWeightBrushAt } = await loadRigging();

  // 1. Preservar atributo color RGB original al entrar/pintar/salir de Weight Paint
  const geo = new BoxGeometry(1.6, 0.8, 0.8, 4, 2, 2);
  const vCount = geo.attributes.position.count;
  const origColors = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    origColors[i * 3] = 0.85;
    origColors[i * 3 + 1] = 0.25;
    origColors[i * 3 + 2] = 0.65;
  }
  geo.setAttribute('color', origColors, 3);
  const origColorAttr = geo.attributes.color;

  const bSpine = new Bone();
  bSpine.name = 'Spine';
  const bArmL = new Bone();
  bArmL.name = 'Arm_L';
  bArmL.position.set(-0.6, 0, 0);
  const bArmR = new Bone();
  bArmR.name = 'Arm_R';
  bArmR.position.set(0.6, 0, 0);
  bSpine.add(bArmL);
  bSpine.add(bArmR);

  const posArr = geo.attributes.position.array;
  const si = new Float32Array(vCount * 4);
  const sw = new Float32Array(vCount * 4);
  for (let v = 0; v < vCount; v++) {
    const x = posArr[v * 3];
    // Extremos en Arm_L (1) / Arm_R (2), zona media en Spine (0)
    si[v * 4] = x < -0.55 ? 1 : x > 0.55 ? 2 : 0;
    sw[v * 4] = 1.0;
  }
  geo.setAttribute('skinIndex', si, 4);
  geo.setAttribute('skinWeight', sw, 4);

  const origMat = new StandardMaterial({ color: 0xffffff, vertexColors: true });
  const skinned = new SkinnedMesh(geo, origMat);
  skinned.add(bSpine);
  const scene = new Scene();
  scene.add(skinned);
  scene.updateMatrixWorld(true, true);
  skinned.bind(new Skeleton([bSpine, bArmL, bArmR]), skinned.matrixWorld.clone());

  const rigger = new Rigger({ enabled: true });
  const ctx = Rigger.collectContext(skinned);
  const wpRes = rigger.setWeightPaint(true, ctx, scene);
  assert.equal(wpRes.ok, true);
  assert.notEqual(geo.attributes.color, origColorAttr, 'heatmap debe usar su propio BufferAttribute temporal');

  // 2. Borrador cuando el vértice solo pertenece al hueso seleccionado (sumOther == 0):
  // debe transferir gradualmente el peso al hueso padre (Spine, índice 0) manteniendo suma = 1.0
  rigger.selectWeightBone(bArmL, ctx);
  rigger.setEraser(true);
  rigger.setBrushSize(0.45);
  rigger.setBrushStrength(0.4);
  const erasedSingle = rigger.applyWeightBrushStrokeAt(skinned, new Vec3(-0.8, 0, 0), bArmL, skinned);
  assert.equal(erasedSingle, true);

  let sampleLeft = -1;
  for (let v = 0; v < vCount; v++) {
    if (posArr[v * 3] <= -0.75 && Math.abs(posArr[v * 3 + 1]) < 0.05 && Math.abs(posArr[v * 3 + 2]) < 0.05) {
      sampleLeft = v;
      break;
    }
  }
  assert.ok(sampleLeft >= 0);
  const weightFor = (v, bi) => {
    let total = 0;
    for (let j = 0; j < 4; j++) {
      if (sw[v * 4 + j] > 0 && Math.round(si[v * 4 + j]) === bi) total += sw[v * 4 + j];
    }
    return total;
  };
  const leftArmW = weightFor(sampleLeft, 1);
  const leftSpineW = weightFor(sampleLeft, 0);
  assert.ok(leftArmW > 0.2 && leftArmW < 0.95, `peso borrado debe bajar suavemente (${leftArmW})`);
  assert.ok(leftSpineW > 0.05 && Math.abs(leftArmW + leftSpineW - 1.0) < 1e-4, 'peso borrado debe transferirse al hueso padre sumando 1.0');

  // 3. Pintado en espejo (mirror = true): pintar Arm_L en (-0.4, 0, 0.4) debe reflejar en Arm_R en (+0.4, 0, 0.4)
  rigger.setWeightBrushMode('paint');
  rigger.setMirror(true);
  rigger.setBrushSize(0.3);
  rigger.setBrushStrength(0.8);
  assert.ok(rigger.resolveMirrorBone(bArmL, ctx.skinnedMeshes[0].skeleton.bones, skinned, skinned) === bArmR);

  const mirroredPaint = rigger.applyWeightBrushStrokeAt(skinned, new Vec3(-0.4, 0, 0.4), bArmL, skinned);
  assert.equal(mirroredPaint, true);
  let checkedMirrorRight = false;
  for (let v = 0; v < vCount; v++) {
    if (Math.abs(posArr[v * 3] - 0.4) < 0.05 && Math.abs(posArr[v * 3 + 1]) < 0.05 && Math.abs(posArr[v * 3 + 2] - 0.4) < 0.05) {
      if (weightFor(v, 2) > 0.5) checkedMirrorRight = true;
    }
  }
  assert.equal(checkedMirrorRight, true, 'modo espejo debe pintar el hueso simétrico Arm_R en +X');

  // 4. Modo Suavizar ('smooth'): promedia transición de pesos manteniendo normalización a 1.0
  rigger.setMirror(false);
  rigger.setWeightBrushMode('smooth');
  rigger.setBrushSize(0.9);
  rigger.setBrushStrength(0.75);
  const smoothed = applyWeightBrushAt(skinned, new Vec3(0, 0, 0), bArmL, 0.9, 0.75, 'smooth');
  assert.equal(smoothed, true);
  for (let v = 0; v < vCount; v++) {
    const sum = sw[v * 4] + sw[v * 4 + 1] + sw[v * 4 + 2] + sw[v * 4 + 3];
    assert.ok(Math.abs(sum - 1.0) < 1e-4, `todos los vértices tras suavizar deben sumar 1.0 (got ${sum})`);
  }

  // Salir de Weight Paint restaura el material y los colores RGB originales intactos
  rigger.setWeightPaint(false, ctx, scene);
  assert.equal(skinned.material, origMat);
  assert.equal(geo.attributes.color, origColorAttr, 'debe restaurarse la referencia exacta del BufferAttribute original');
  assert.ok(Math.abs(origColorAttr.array[0] - 0.85) < 1e-6 && Math.abs(origColorAttr.array[1] - 0.25) < 1e-6);

  // 5. Conflicto de puntero con OrbitControls: iniciar arrastre sobre un hueso fuera de la malla cancela OrbitControls
  const winListeners = new Map();
  const prevWindow = globalThis.window;
  globalThis.window = {
    devicePixelRatio: 1,
    addEventListener: (t, fn) => {
      if (!winListeners.has(t)) winListeners.set(t, new Set());
      winListeners.get(t).add(fn);
    },
    removeEventListener: (t, fn) => winListeners.get(t)?.delete(fn),
    dispatch: (t, ev) => { for (const fn of winListeners.get(t) || []) fn(ev); },
  };
  try {
    const domListeners = new Map();
    const fakeDom = {
      clientWidth: 400,
      clientHeight: 400,
      style: {},
      addEventListener: (t, fn) => {
        if (!domListeners.has(t)) domListeners.set(t, new Set());
        domListeners.get(t).add(fn);
      },
      removeEventListener: (t, fn) => domListeners.get(t)?.delete(fn),
      setPointerCapture: () => {},
      releasePointerCapture: () => {},
      hasPointerCapture: () => false,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
      dispatch: (t, ev) => { for (const fn of domListeners.get(t) || []) fn(ev); },
    };

    const cam = new PerspectiveCamera(50, 1, 0.1, 100);
    cam.position.set(0, 0, 5);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    cam.updateProjection();

    const controls = new OrbitControls(cam, fakeDom);
    // Hueso fuera de la malla en (-1.5, 0, 0) conectado a bSpine
    const bOut = new Bone();
    bOut.name = 'HuesoExterno';
    bOut.position.set(-1.5, 0, 0);
    bSpine.add(bOut);
    skinned.updateMatrixWorld(true, true);
    const extSkeleton = new Skeleton([bSpine, bArmL, bArmR, bOut]);
    skinned.bind(extSkeleton, skinned.matrixWorld.clone());

    const eps = Rigger.getScreenEndpoints([bOut], cam, 400, 400);
    assert.ok(eps.length > 0);
    const outEp = eps[0];

    const rigPtr = new Rigger({ enabled: true });
    rigPtr.setWeightPaint(true, Rigger.collectContext(skinned), scene);
    rigPtr.attach({
      domElement: fakeDom,
      pointerDownTarget: fakeDom,
      camera: cam,
      controls,
      getControlsEnabled: () => true,
      getContext: () => Rigger.collectContext(skinned),
      getScene: () => scene,
    });

    const downEv = {
      pointerId: 11,
      pointerType: 'mouse',
      button: 0,
      clientX: outEp.x,
      clientY: outEp.y,
      target: fakeDom,
    };
    fakeDom.dispatch('pointerdown', downEv);
    assert.equal(controls.enabled, false, 'tocar un hueso fuera de la malla debe pausar OrbitControls');
    assert.equal(controls._ptrs.has(11), false, 'OrbitControls no debe conservar el puntero activo');

    globalThis.window.dispatch('pointerup', { pointerId: 11, pointerType: 'mouse', clientX: outEp.x, clientY: outEp.y });
    assert.equal(controls.enabled, true, 'soltar el puntero debe reactivar OrbitControls');
    rigPtr.detach();
  } finally {
    globalThis.window = prevWindow;
  }
});

test('SpotLight (Luz direccional) y protección de escala en Gizmo para cámaras', () => {
  // 1. SpotLight orienta su cono por -Z local y se puede rotar/clonar/pickear
  const spot = new SpotLight('#ffe8c2', 14, 20, Math.PI / 5, 0.4, 2);
  assert.equal(spot.isSpotLight, true);
  assert.equal(spot.type, 'spot');
  assert.deepEqual([spot.position.x, spot.position.y, spot.position.z], [0, 0, 0]);
  spot.updateMatrixWorld(true);
  const e = spot.matrixWorld.elements;
  // Con rotation.x = -PI/2, -Z local apunta hacia (0, -1, 0)
  assert.ok(Math.abs(-e[8]) < 1e-5 && Math.abs(-e[9] + 1) < 1e-5 && Math.abs(-e[10]) < 1e-5);

  const clonedSpot = spot.clone();
  assert.equal(clonedSpot.isSpotLight, true);
  assert.equal(clonedSpot.distance, 20);
  assert.ok(Math.abs(clonedSpot.angle - Math.PI / 5) < 1e-6);
  assert.equal(clonedSpot.penumbra, 0.4);

  const scene = new Scene();
  const viewCam = new PerspectiveCamera(50, 1, 0.1, 100);
  viewCam.position.set(0, 0, 8);
  viewCam.lookAt(0, 0, 0);
  viewCam.updateMatrixWorld(true);
  viewCam.updateProjection();
  scene.add(spot);
  scene.updateMatrixWorld(true);

  const picker = new Picker().setSize(400, 400);
  const picked = picker.pickNdc(0, 0, viewCam, scene);
  assert.ok(picked && picked.object === spot && picked.type === 'light', 'Picker debe poder seleccionar SpotLight');

  // 2. El Gizmo de escala no muestra handles ni escala cámaras (ni siquiera en multiselección)
  const sceneCam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
  scene.add(sceneCam);
  scene.add(mesh);
  scene.updateMatrixWorld(true);

  const r2d = new GizmoRenderer2D();
  const fakeGizmoSingle = {
    objects: [sceneCam],
    camera: viewCam,
    W: 400,
    H: 400,
    size: 0.16,
    _mode: 'scale',
    _space: 'world',
    editPivot: false,
    show: { X: true, Y: true, Z: true },
    look: { arrowA: 0.2, arrowB: 1, scaleB: 0.85, dotT: 7, dotS: 7, quad: [0.2, 0.4], squad: [0.2, 0.4], ringR: 1, viewR: 1.2, viewC: '#fff', viewF: 0.4, bothSides: true },
    _local: (o) => ({ p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }),
    _snap: () => null,
  };
  const F = r2d.computeFrame(fakeGizmoSingle);
  assert.deepEqual(r2d.buildShapes(fakeGizmoSingle, F), [], 'En cámara seleccionada, escala no debe dibujar handles');

  const ray = new Raycaster();
  ray.setFromCamera({ x: 0, y: 0 }, viewCam);
  assert.equal(beginDrag(fakeGizmoSingle, 'uni', F, ray, 200, 200, { clientX: 200, clientY: 200, pointerId: 1 }), null);

  // En multiselección cámara + malla: escala solo la malla, la cámara permanece en (1,1,1)
  const fakeGizmoMulti = { ...fakeGizmoSingle, objects: [sceneCam, mesh] };
  const drag = beginDrag(fakeGizmoMulti, 'uni', F, ray, 200, 200, { clientX: 200, clientY: 200, pointerId: 2 });
  assert.ok(drag);
  updateDrag(fakeGizmoMulti, drag, ray, 260, 140);
  assert.deepEqual([sceneCam.scale.x, sceneCam.scale.y, sceneCam.scale.z], [1, 1, 1], 'Cámara no debe cambiar su escala');
  assert.ok(mesh.scale.x > 1.2, 'La malla en multiselección sí debe escalarse');
});

test('VideoRecorder a 60fps fijos usa latencyMode realtime, contrapresión ondequeue y completa más de 2 segundos sin atascarse', async () => {
  const prevVE = globalThis.VideoEncoder;
  const prevVF = globalThis.VideoFrame;
  try {
    class FakeVideoFrame {
      constructor(src, init) {
        this.src = src;
        this.timestamp = init.timestamp;
        this.closed = false;
      }
      close() { this.closed = true; }
    }
    class FakeVideoEncoder {
      static async isConfigSupported(cfg) {
        return { supported: true, config: cfg };
      }
      constructor({ output, error }) {
        this._output = output;
        this._error = error;
        this.state = 'unconfigured';
        this.encodeQueueSize = 0;
        this.ondequeue = null;
      }
      configure(cfg) {
        this.config = cfg;
        this.state = 'configured';
      }
      encode(vf) {
        this.encodeQueueSize++;
        const ts = vf.timestamp;
        setTimeout(() => {
          if (this.state === 'closed') return;
          this.encodeQueueSize = Math.max(0, this.encodeQueueSize - 1);
          this._output({ byteLength: 4, type: ts === 0 ? 'key' : 'delta', timestamp: ts, copyTo(dst) { dst.fill(1); } }, {});
          if (typeof this.ondequeue === 'function') this.ondequeue();
        }, 1);
      }
      async flush() {
        while (this.encodeQueueSize > 0) {
          await new Promise((r) => setTimeout(r, 2));
        }
      }
      close() { this.state = 'closed'; }
    }
    globalThis.VideoEncoder = FakeVideoEncoder;
    globalThis.VideoFrame = FakeVideoFrame;

    const wc = await pickWebCodecsConfig(1920, 1080, 60, 14_000_000, 'mp4', 'fixed');
    assert.ok(wc);
    assert.equal(wc.config.latencyMode, 'realtime', 'El modo fijo a 60fps no debe habilitar buffering quality que atasca la cola');

    let previewRenders = 0;
    let gpuWaitCalls = 0;
    let maxObservedQueue = 0;
    const origEncode = FakeVideoEncoder.prototype.encode;
    FakeVideoEncoder.prototype.encode = function (vf) {
      origEncode.call(this, vf);
      if (this.encodeQueueSize > maxObservedQueue) maxObservedQueue = this.encodeQueueSize;
    };
    const fakeRenderer = {
      _lastRenderToCanvasRenderedViewport: false,
      isContextLost: () => false,
      clampRenderSize: (w, h) => ({ width: w, height: h }),
      beginRecordingSession() {},
      endRecordingSession() {},
      async waitForGpu() { gpuWaitCalls++; },
      renderToCanvas(_s, _c, _w, _h, opts) {
        if (opts.onFrameReady) opts.onFrameReady({ width: 1920, height: 1080 });
        return { width: 1920, height: 1080 };
      },
      render() { previewRenders++; },
    };

    const scene = new Scene();
    const cam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const vpCam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const rec = new VideoRecorder(fakeRenderer, scene, cam, 1920, 1080, {
      fps: 60,
      mode: 'fixed',
      format: 'mp4',
      targetCanvas: { getContext: () => null },
      viewportCamera: vpCam,
    });
    await rec.prepare();
    rec.start();

    const res = await rec.runFixedLoop({
      duration: 2.5,
      autoStop: true,
      previewIntervalMs: 50,
    });
    assert.equal(res.frames, 150, 'Debe grabar los 150 cuadros completos (2.5s a 60fps)');
    assert.equal(res.encodedFrames, 150);
    assert.ok(previewRenders < 150, 'No debe duplicar el renderizado de vista previa en cada cuadro');
    assert.ok(gpuWaitCalls >= 149, 'Debe sincronizar la cola GPU entre cuadros entre cuadros en modo fijo');
    assert.ok(maxObservedQueue <= 4, `La cola de VideoEncoder no debe saturarse a 60fps (observado=${maxObservedQueue})`);
  } finally {
    globalThis.VideoEncoder = prevVE;
    globalThis.VideoFrame = prevVF;
  }
});

test('MP4Muxer no corrompe muestras AVCC cuya NALU mide entre 256 y 511 bytes (prefijo 00 00 01)', () => {
  const muxer = new MP4Muxer({ width: 1920, height: 1080, fps: 60, avcFormat: 'avc' });
  const avcC = new Uint8Array([1, 0x42, 0x00, 0x2a, 0xff, 0xe1, 0, 4, 0x67, 0x42, 0x00, 0x2a, 1, 2, 0x68, 0xce]);

  // Frame 0: keyframe AVCC de 600 bytes
  const keyNalu = new Uint8Array(600);
  keyNalu[0] = 0x65;
  keyNalu.fill(0xaa, 1);
  const s0 = new Uint8Array(4 + keyNalu.length);
  new DataView(s0.buffer).setUint32(0, keyNalu.length, false);
  s0.set(keyNalu, 4);

  // Frame 1: P-frame AVCC de 300 bytes -> header es [0x00, 0x00, 0x01, 0x2C] (coincide con start-code 00 00 01!)
  // Además incluye bytes [0,0,1] internos en la carga entropía.
  const pNalu = new Uint8Array(300);
  pNalu[0] = 0x41;
  pNalu[1] = 0x9a;
  pNalu[40] = 0x00;
  pNalu[41] = 0x00;
  pNalu[42] = 0x01;
  pNalu[43] = 0x77;
  pNalu.fill(0x55, 44);
  const s1 = new Uint8Array(4 + pNalu.length);
  new DataView(s1.buffer).setUint32(0, pNalu.length, false);
  s1.set(pNalu, 4);

  muxer.addVideoChunk(
    { byteLength: s0.byteLength, timestamp: 0, type: 'key', copyTo: (d) => d.set(s0) },
    { decoderConfig: { description: avcC } }
  );
  muxer.addVideoChunk(
    { byteLength: s1.byteLength, timestamp: 16667, type: 'delta', copyTo: (d) => d.set(s1) },
    {}
  );

  const mp4 = muxer.finalize();
  assert.ok(mp4.byteLength > s0.byteLength + s1.byteLength);
  // Localizar mdat al final del MP4 y verificar que s0 y s1 quedaron bit a bit intactos
  const mdatTag = [0x6d, 0x64, 0x61, 0x74];
  let mdatOffset = -1;
  for (let i = 0; i <= mp4.length - 4; i++) {
    if (mp4[i] === mdatTag[0] && mp4[i + 1] === mdatTag[1] && mp4[i + 2] === mdatTag[2] && mp4[i + 3] === mdatTag[3]) {
      mdatOffset = i + 4;
      break;
    }
  }
  assert.ok(mdatOffset > 0);
  const mdatPayload = mp4.subarray(mdatOffset);
  assert.equal(mdatPayload.length, s0.length + s1.length);
  assert.deepEqual(mdatPayload.subarray(0, s0.length), s0);
  assert.deepEqual(mdatPayload.subarray(s0.length), s1);
});

test('VideoRecorder en WebGPU a 60fps fijos usa pixelReadback RGBA sin canvas swapchain desconectado', async () => {
  const prevVE = globalThis.VideoEncoder;
  const prevVF = globalThis.VideoFrame;
  try {
    const encodedFormats = [];
    class FakeVideoFrame {
      constructor(src, init) {
        this.src = src;
        this.init = init;
        this.timestamp = init.timestamp;
        encodedFormats.push(init.format || 'canvas');
      }
      close() {}
    }
    class FakeVideoEncoder {
      static async isConfigSupported(cfg) { return { supported: true, config: cfg }; }
      constructor({ output }) { this._output = output; this.state = 'unconfigured'; this.encodeQueueSize = 0; }
      configure(cfg) { this.config = cfg; this.state = 'configured'; }
      encode(vf) {
        this.encodeQueueSize++;
        const ts = vf.timestamp;
        setTimeout(() => {
          this.encodeQueueSize = Math.max(0, this.encodeQueueSize - 1);
          const payload = new Uint8Array([0, 0, 1, 0, ...new Array(256).fill(0x2a)]);
          this._output({ byteLength: payload.length, type: ts === 0 ? 'key' : 'delta', timestamp: ts, copyTo: (d) => d.set(payload) }, {});
          if (typeof this.ondequeue === 'function') this.ondequeue();
        }, 0);
      }
      async flush() {
        while (this.encodeQueueSize > 0) await new Promise((r) => setTimeout(r, 1));
      }
      close() { this.state = 'closed'; }
    }
    globalThis.VideoEncoder = FakeVideoEncoder;
    globalThis.VideoFrame = FakeVideoFrame;

    const rgba = new Uint8Array(64 * 64 * 4);
    rgba.fill(255);
    let readbackCalls = 0;
    let sawPixelReadbackFlag = false;
    const fakeWebGPURenderer = {
      isWebGPU: true,
      _lastRenderToCanvasRenderedViewport: false,
      isContextLost: () => false,
      clampRenderSize: (w, h) => ({ width: w, height: h }),
      beginRecordingSession() {},
      endRecordingSession() {},
      async waitForGpu() {},
      async readOffscreenRgba() {
        readbackCalls++;
        return { data: rgba, width: 64, height: 64 };
      },
      renderToCanvas(_s, _c, _w, _h, opts) {
        if (opts.pixelReadback) sawPixelReadbackFlag = true;
        return { width: 64, height: 64 };
      },
      render() {},
    };

    const scene = new Scene();
    const cam = new PerspectiveCamera(50, 1, 0.1, 100);
    const rec = new VideoRecorder(fakeWebGPURenderer, scene, cam, 64, 64, {
      fps: 60,
      mode: 'fixed',
      format: 'mp4',
      targetCanvas: { getContext: () => null },
    });
    await rec.prepare();
    rec.start();
    const res = await rec.runFixedLoop({ duration: 0.5, autoStop: true });
    assert.equal(sawPixelReadbackFlag, true);
    assert.equal(readbackCalls, 30);
    assert.equal(res.frames, 30);
    assert.ok(encodedFormats.every((f) => f === 'RGBA'));
    assert.ok(res.blob.size > 0);
  } finally {
    globalThis.VideoEncoder = prevVE;
    globalThis.VideoFrame = prevVF;
  }
});

test('MP4Muxer convierte Annex-B aunque avcFormat sea avc y emite edts/elst con B-frames', () => {
  const mux = new MP4Muxer({ width: 1920, height: 1080, fps: 60, avcFormat: 'avc' });
  const avcC = new Uint8Array([1, 0x42, 0xe0, 0x2a, 0xff, 0xe1, 0, 4, 0x67, 0x42, 0xe0, 0x2a, 1, 2, 0x68, 0xce]);
  // Chunk 0: Annex-B con SPS+PPS+IDR incluso con avcFormat='avc'
  const annexB = new Uint8Array([
    0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x2a,
    0, 0, 0, 1, 0x68, 0xce,
    0, 0, 0, 1, 0x65, 0x88, 0x84, 0x21,
  ]);
  mux.addVideoChunk(
    { byteLength: annexB.length, timestamp: 0, type: 'key', copyTo: (d) => d.set(annexB) },
    { decoderConfig: { description: avcC } }
  );
  // Chunk 1 & 2 reordenados (B-frames)
  const p = new Uint8Array([0, 0, 0, 4, 0x41, 0x9a, 0x01, 0x02]);
  const b = new Uint8Array([0, 0, 0, 4, 0x01, 0x9a, 0x03, 0x04]);
  mux.addVideoChunk({ byteLength: p.length, timestamp: 33333, type: 'delta', copyTo: (d) => d.set(p) }, {});
  mux.addVideoChunk({ byteLength: b.length, timestamp: 16667, type: 'delta', copyTo: (d) => d.set(b) }, {});
  // Chunk vacío debe ignorarse
  mux.addVideoChunk({ byteLength: 0, timestamp: 50000, type: 'delta', copyTo: () => {} }, {});

  const mp4 = mux.finalize();
  const txt = new TextDecoder('latin1').decode(mp4);
  assert.ok(txt.includes('edts') && txt.includes('elst'), 'Debe incluir edts/elst cuando hay ctts con desplazamiento');
  assert.ok(txt.includes('ctts'));
  assert.equal(mux.samples.length, 3);
  // Verificar que el sample 0 convertido solo conserve el slice IDR (sin Annex-B 00 00 00 01)
  const s0 = mux.samples[0].data;
  assert.equal((s0[0] << 24) | (s0[1] << 16) | (s0[2] << 8) | s0[3], 4);
  assert.equal(s0[4], 0x65);
});

test('pickWebCodecsConfig 60fps prioriza Constrained Baseline H.264 sin-preferencia antes de VP8 y limita cola móvil', async () => {
  const prevVE = globalThis.VideoEncoder;
  const prevVF = globalThis.VideoFrame;
  const prevNav = globalThis.navigator;
  try {
    const tried = [];
    class FakeVideoFrame {
      constructor(src, init) { this.src = src; this.timestamp = init.timestamp; }
      close() {}
    }
    class FakeVideoEncoder {
      static async isConfigSupported(cfg) {
        tried.push(`${cfg.codec}|${cfg.hardwareAcceleration}`);
        // Simular Android donde prefer-hardware rechaza L4.2 pero no-preference H.264 Constrained Baseline sí soporta
        const supported = cfg.hardwareAcceleration === 'no-preference' && cfg.codec === 'avc1.42e02a';
        return { supported, config: cfg };
      }
      constructor({ output }) { this._output = output; this.state = 'unconfigured'; this.encodeQueueSize = 0; }
      configure(cfg) { this.config = cfg; this.state = 'configured'; }
      encode(vf) {
        this.encodeQueueSize++;
        const ts = vf.timestamp;
        setTimeout(() => {
          this.encodeQueueSize = Math.max(0, this.encodeQueueSize - 1);
          this._output({ byteLength: 8, type: ts === 0 ? 'key' : 'delta', timestamp: ts, copyTo: (d) => d.fill(0) }, {});
          if (typeof this.ondequeue === 'function') this.ondequeue();
        }, 0);
      }
      async flush() { while (this.encodeQueueSize > 0) await new Promise((r) => setTimeout(r, 1)); }
      close() { this.state = 'closed'; }
    }
    globalThis.VideoEncoder = FakeVideoEncoder;
    globalThis.VideoFrame = FakeVideoFrame;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/126.0 Mobile Safari/537.36' },
    });

    const wc = await pickWebCodecsConfig(1920, 1080, 60, 10_000_000, 'auto', 'fixed');
    assert.ok(wc);
    assert.equal(wc.config.codec, 'avc1.42e02a');
    assert.equal(wc.mux, 'mp4');
    const vp8Idx = tried.indexOf('vp8|prefer-hardware');
    assert.ok(tried.includes('avc1.42e02a|no-preference'));
    assert.ok(vp8Idx === -1 || tried.indexOf('avc1.42e02a|no-preference') < vp8Idx);

    let maxQueue = 0;
    const origEncode = FakeVideoEncoder.prototype.encode;
    FakeVideoEncoder.prototype.encode = function (vf) {
      origEncode.call(this, vf);
      if (this.encodeQueueSize > maxQueue) maxQueue = this.encodeQueueSize;
    };
    const fakeRenderer = {
      isContextLost: () => false,
      clampRenderSize: (w, h) => ({ width: w, height: h }),
      beginRecordingSession() {},
      endRecordingSession() {},
      async waitForGpu() {},
      renderToCanvas(_s, _c, _w, _h, opts) {
        if (opts.onFrameReady) opts.onFrameReady({ width: 1920, height: 1080 });
        return { width: 1920, height: 1080 };
      },
      render() {},
    };
    const rec = new VideoRecorder(fakeRenderer, new Scene(), new PerspectiveCamera(50, 16 / 9, 0.1, 100), 1920, 1080, {
      fps: 60,
      mode: 'fixed',
      format: 'auto',
      targetCanvas: { getContext: () => null },
    });
    assert.ok(rec.bitrate <= 10_000_000, `Bitrate móvil 60fps acotado (${rec.bitrate})`);
    await rec.prepare();
    rec.start();
    const res = await rec.runFixedLoop({ duration: 0.5, autoStop: true });
    assert.equal(res.frames, 30);
    assert.equal(maxQueue, 1, 'En móvil 60fps fijos debe drenar cada cuadro para no agotar superficies de MediaCodec');
  } finally {
    globalThis.VideoEncoder = prevVE;
    globalThis.VideoFrame = prevVF;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNav });
  }
});

test('WebMMuxer a 60fps conserva duración exacta de 3.0s (no 2.999s) y MP4Muxer limpia SPS/PPS inline en AVCC', () => {
  const wm = new WebMMuxer({ width: 1920, height: 1080, fps: 60, codec: 'V_VP9' });
  for (let i = 0; i < 180; i++) {
    const tsUs = Math.round((i * 1_000_000) / 60);
    const nextUs = Math.round(((i + 1) * 1_000_000) / 60);
    wm.addVideoChunk({
      byteLength: 8,
      timestamp: tsUs,
      duration: nextUs - tsUs,
      type: i % 60 === 0 ? 'key' : 'delta',
      copyTo: (d) => d.fill(0x11),
    });
  }
  const webm = wm.finalize();
  // Buscar elemento Duration (44 89 88 + float64) dentro de Info: debe ser >= 3000.0 ms
  let durMs = 0;
  for (let i = 0; i + 11 <= webm.length; i++) {
    if (webm[i] === 0x44 && webm[i + 1] === 0x89 && webm[i + 2] === 0x88) {
      durMs = new DataView(webm.buffer, webm.byteOffset + i + 3, 8).getFloat64(0, false);
      break;
    }
  }
  assert.ok(durMs >= 3000, `WebMMuxer debe reportar >= 3000ms para 180 cuadros a 60fps (obtuvo ${durMs})`);

  // Verificar DefaultDuration (23 E3 83)
  let hasDefDur = false;
  for (let i = 0; i + 3 <= webm.length; i++) {
    if (webm[i] === 0x23 && webm[i + 1] === 0xe3 && webm[i + 2] === 0x83) {
      hasDefDur = true;
      break;
    }
  }
  assert.ok(hasDefDur, 'WebMMuxer debe incluir DefaultDuration en TrackEntry');

  // MP4Muxer con AVCC que incluye SPS(7)+PPS(8)+IDR(5) inline en keyframe 60
  const mm = new MP4Muxer({ width: 1920, height: 1080, fps: 60, avcFormat: 'avc' });
  const avcC = new Uint8Array([1, 0x42, 0xe0, 0x2a, 0xff, 0xe1, 0, 4, 0x67, 0x42, 0xe0, 0x2a, 1, 2, 0x68, 0xce]);
  const avccWithInlineParams = new Uint8Array([
    0, 0, 0, 4, 0x67, 0x42, 0xe0, 0x2a,
    0, 0, 0, 2, 0x68, 0xce,
    0, 0, 0, 4, 0x65, 0x88, 0x84, 0x21,
  ]);
  mm.addVideoChunk(
    { byteLength: 8, timestamp: 0, type: 'key', copyTo: (d) => d.set([0, 0, 0, 4, 0x65, 1, 2, 3]) },
    { decoderConfig: { description: avcC } }
  );
  mm.addVideoChunk(
    { byteLength: avccWithInlineParams.length, timestamp: 1_000_000, type: 'key', copyTo: (d) => d.set(avccWithInlineParams) },
    {}
  );
  mm.finalize();
  assert.equal(mm.samples[1].data.byteLength, 8, 'Debe eliminar SPS/PPS inline del sample AVCC si ya existe avcC');
  assert.equal(mm.samples[1].data[4], 0x65);
});

test('pickWebCodecsConfig 60fps en móvil usa VP9 nivel 4.1 decodificable por hardware antes de VP8 si H.264 no está disponible', async () => {
  const prevVE = globalThis.VideoEncoder;
  const prevVD = globalThis.VideoDecoder;
  const prevVF = globalThis.VideoFrame;
  const prevNav = globalThis.navigator;
  try {
    globalThis.VideoFrame = class {};
    globalThis.VideoEncoder = class {
      static async isConfigSupported(cfg) {
        if (cfg.codec.startsWith('avc1')) return { supported: false };
        if (cfg.codec === 'vp09.00.41.08' && cfg.hardwareAcceleration === 'no-preference') return { supported: true, config: cfg };
        if (cfg.codec === 'vp8') return { supported: true, config: cfg };
        return { supported: false };
      }
    };
    globalThis.VideoDecoder = class {
      static async isConfigSupported(cfg) {
        // Simular móvil donde VP9 sí tiene decodificador HW 1080p60 y VP8 HW no
        const hwOk = cfg.codec === 'vp09.00.41.08' && cfg.hardwareAcceleration === 'prefer-hardware';
        return { supported: hwOk || cfg.hardwareAcceleration !== 'prefer-hardware' };
      }
    };
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/126.0 Mobile Safari/537.36' },
    });
    const wc = await pickWebCodecsConfig(1920, 1080, 60, 9_000_000, 'auto', 'fixed');
    assert.ok(wc);
    assert.equal(wc.config.codec, 'vp09.00.41.08');
    assert.equal(wc.mux, 'webm');
  } finally {
    globalThis.VideoEncoder = prevVE;
    globalThis.VideoDecoder = prevVD;
    globalThis.VideoFrame = prevVF;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNav });
  }
});

test('AnimationTimeline unifica posición, rotación y escala en un solo keyframe al insertar y auto-keyframear', async () => {
  const { AnimationTimeline } = await loadAnimation();
  const tl = new AnimationTimeline();
  const obj = new Object3D();
  obj.name = 'CuboUnificado';

  const before = HistoryManager.snapshotTransform(obj);
  obj.position.set(2, 1, 0);
  obj.updateMatrixWorld();
  const after = HistoryManager.snapshotTransform(obj);

  const rec = tl.recordAutoKeyframe([obj], {
    beforeList: [before],
    afterList: [after],
    time: 0.5,
  });
  assert.equal(rec.length, 1);
  assert.deepEqual(rec[0].properties, ['position', 'quaternion', 'scale']);
  assert.equal(tl.hasKeyframeAtSelection(obj, 0.5, ['position']), true);
  assert.equal(tl.hasKeyframeAtSelection(obj, 0.5, ['quaternion']), true);
  assert.equal(tl.hasKeyframeAtSelection(obj, 0.5, ['scale']), true);
  assert.deepEqual(tl.getKeyframeTimesForSelection(obj), [0.5]);

  obj.position.set(0, 0, 0);
  obj.rotation.y = Math.PI / 2;
  obj.scale.set(2, 2, 2);
  obj.updateMatrixWorld();
  const ins = tl.insertKeyframe(obj, 1.5);
  assert.equal(ins.ok, true);
  assert.equal(tl.hasKeyframeAtSelection(obj, 1.5, ['position']), true);
  assert.equal(tl.hasKeyframeAtSelection(obj, 1.5, ['quaternion']), true);
  assert.equal(tl.hasKeyframeAtSelection(obj, 1.5, ['scale']), true);
  assert.deepEqual(tl.getKeyframeTimesForSelection(obj), [0.5, 1.5]);

  const rm = tl.removeKeyframe(obj, 0.5);
  assert.equal(rm.ok, true);
  assert.equal(tl.hasKeyframeAtSelection(obj, 0.5), false);
  assert.deepEqual(tl.getKeyframeTimesForSelection(obj), [1.5]);
});

test('Texture.createPreset genera presets válidos en Node y conserva userData al clonar', () => {
  const presets = ['checker', 'grid', 'stripes', 'brick', 'wood', 'noise', 'uv'];
  for (const id of presets) {
    const tex = Texture.createPreset(id, { size: 64 });
    assert.ok(tex instanceof Texture, `Preset ${id} debe devolver instancia Texture`);
    assert.equal(tex.userData?.presetId, id);
    assert.ok(tex.width >= 2 && tex.height >= 2);
    tex.name = `preset-${id}`;
    const cloned = tex.clone();
    assert.equal(cloned.userData?.presetId, id);
    assert.equal(cloned.name, tex.name);
  }
});

test('AnimationClip, AnimationMixer y AnimationTimeline animan color, visibilidad, textura, opacidad, luz y cámara sin romper GLTFExporter', async () => {
  const {
    AnimationClip,
    AnimationMixer,
    AnimationTimeline,
    NumberKeyframeTrack,
    ColorKeyframeTrack,
    BooleanKeyframeTrack,
    ObjectKeyframeTrack,
  } = await loadAnimation();
  const { GLTFExporter } = await loadGLTFExporter();

  const scene = new Scene();
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xff0000, opacity: 1 }));
  mesh.name = 'CuboProps';
  const texA = Texture.createPreset('checker', { size: 32 });
  const texB = Texture.createPreset('brick', { size: 32 });

  const light = new DirectionalLight(0xffffff, 2.0);
  light.name = 'SolPrincipal';

  const cam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
  cam.name = 'CamAnim';

  scene.add(mesh, light, cam);

  // 1. Auto-keyframe + timeline para propiedades no-transform
  const tl = new AnimationTimeline();

  mesh.material.color.setHex(0xff0000);
  mesh.material.opacity = 1.0;
  mesh.material.roughness = 0.2;
  mesh.material.wireframe = false;
  mesh.material.map = null;
  mesh.visible = true;
  tl.recordAutoKeyframe([mesh], {
    properties: ['material.color', 'material.opacity', 'material.roughness', 'material.wireframe', 'material.map', 'visible'],
    time: 0,
  });

  mesh.material.color.setHex(0x0000ff);
  mesh.material.opacity = 0.2;
  mesh.material.roughness = 0.8;
  mesh.material.wireframe = true;
  mesh.material.map = texA;
  mesh.visible = false;
  tl.recordAutoKeyframe([mesh], {
    properties: ['material.color', 'material.opacity', 'material.roughness', 'material.wireframe', 'material.map', 'visible'],
    time: 1.0,
  });

  const clip = tl.getActiveClipForObject(mesh);
  assert.ok(clip, 'Debe crear clip para el objeto al auto-keyframear material/visibilidad');
  assert.ok(clip.getTrackByTarget(mesh, 'material.color') instanceof ColorKeyframeTrack);
  assert.ok(clip.getTrackByTarget(mesh, 'material.opacity') instanceof NumberKeyframeTrack);
  assert.ok(clip.getTrackByTarget(mesh, 'material.roughness') instanceof NumberKeyframeTrack);
  assert.ok(clip.getTrackByTarget(mesh, 'material.wireframe') instanceof BooleanKeyframeTrack);
  assert.ok(clip.getTrackByTarget(mesh, 'material.map') instanceof ObjectKeyframeTrack);
  assert.ok(clip.getTrackByTarget(mesh, 'visible') instanceof BooleanKeyframeTrack);

  // Evaluar a mitad (t = 0.5): color interpolado, opacidad = 0.6, roughness = 0.5, visible = true (step), map = null (step)
  tl.setCurrentTime(0.5, [mesh, light, cam], scene);
  assert.ok(Math.abs(mesh.material.color.r - 0.5) < 1e-3);
  assert.ok(Math.abs(mesh.material.color.b - 0.5) < 1e-3);
  assert.ok(Math.abs(mesh.material.opacity - 0.6) < 1e-3);
  assert.equal(mesh.material.transparent, true);
  assert.ok(Math.abs(mesh.material.roughness - 0.5) < 1e-3);
  assert.equal(mesh.visible, true);
  assert.equal(mesh.material.wireframe, false);
  assert.equal(mesh.material.map, null);

  // Evaluar en t = 1.0: toma textura, wireframe = true y visible = false
  tl.setCurrentTime(1.0, [mesh, light, cam], scene);
  assert.equal(mesh.visible, false);
  assert.equal(mesh.material.wireframe, true);
  assert.equal(mesh.material.map, texA);
  assert.ok(Math.abs(mesh.material.color.b - 1) < 1e-3);

  // Copiar y pegar keyframe de propiedades no-transform en t = 2.0 y comprobar snapshot undo/redo
  const kfData = clip.extractKeyframeData(1.0, { target: mesh, owner: mesh });
  assert.ok(kfData && kfData.properties['material.map'] && kfData.properties['material.color']);
  const beforeSnap = clip.captureSnapshot();
  mesh.material.map = texB;
  tl.recordAutoKeyframe([mesh], { properties: ['material.map'], time: 1.5 });
  assert.equal(clip.hasKeyframeAt(1.5, { properties: ['material.map'] }), true);
  clip.restoreSnapshot(beforeSnap);
  assert.equal(clip.hasKeyframeAt(1.5, { properties: ['material.map'] }), false);
  clip.applyKeyframeData(mesh, kfData, 2.0);
  assert.equal(clip.hasKeyframeAt(2.0, { properties: ['material.map'] }), true);

  // 2. Luz (intensity, color) y Cámara (fov) con AnimationMixer
  const envClip = new AnimationClip('LuzYCamara', 2.0);
  light.intensity = 1.0;
  light.color.setHex(0xff0000);
  envClip.setObjectKeyframe(light, 0, ['intensity', 'color']);
  light.intensity = 5.0;
  light.color.setHex(0x00ff00);
  envClip.setObjectKeyframe(light, 1.0, ['intensity', 'color']);

  cam.fov = 40;
  envClip.setObjectKeyframe(cam, 0, ['fov']);
  cam.fov = 80;
  envClip.setObjectKeyframe(cam, 1.0, ['fov']);

  const mixer = new AnimationMixer(scene);
  const action = mixer.clipAction(envClip, 'once');
  action.play();
  mixer.update(0.5);
  assert.ok(Math.abs(light.intensity - 3.0) < 1e-3);
  assert.ok(Math.abs(light.color.r - 0.5) < 1e-3 && Math.abs(light.color.g - 0.5) < 1e-3);
  assert.ok(Math.abs(cam.fov - 60) < 1e-3);

  // 3. GLTFExporter debe ignorar limpiamente pistas de propiedades no glTF sin lanzar errores
  mesh.visible = true;
  mesh.material.map = null;
  const glb = await new GLTFExporter().parse(scene, { binary: true, animations: [clip, envClip] });
  assert.ok(glb instanceof ArrayBuffer && glb.byteLength > 0);
});

test('Object3D.reparent conserva transform mundial con pivote, rechaza ciclos y soporta Carpetas (isFolder) + exportación GLTF', async () => {
  const { GLTFExporter } = await loadGLTFExporter();
  const { Bone, Skeleton } = await loadRigging();

  const scene = new Scene();
  const parent = new Object3D();
  parent.name = 'PadreRotado';
  parent.position.set(2, -1, 3);
  parent.rotation.set(0.3, 0.7, -0.2);
  parent.scale.set(1.5, 1.5, 1.5);

  const child = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0x44aa88 }));
  child.name = 'HijoConPivote';
  child.pivot.set(0.5, 0, 0);
  child.position.set(-1.5, 2.25, 0.5);
  child.rotation.set(0.25, -0.5, 0.4);
  child.scale.set(1.2, 1.4, 0.9);

  scene.add(parent, child);
  scene.updateMatrixWorld(true);

  const worldPosBefore = child.getWorldPosition(new Vec3());
  const worldQuatBefore = child.getWorldQuaternion(new Quat());
  const worldScaleBefore = child.getWorldScale(new Vec3());

  // Reparent manteniendo transformación mundial
  const ok = child.reparent(parent, { keepWorld: true });
  assert.equal(ok, true);
  assert.ok(child.parent === parent);

  const worldPosAfter = child.getWorldPosition(new Vec3());
  const worldQuatAfter = child.getWorldQuaternion(new Quat());
  const worldScaleAfter = child.getWorldScale(new Vec3());

  assert.ok(worldPosBefore.distanceTo(worldPosAfter) < 1e-4, 'Posición mundial debe mantenerse tras reparent');
  assert.ok(Math.abs(Math.abs(worldQuatBefore.dot(worldQuatAfter)) - 1) < 1e-4, 'Orientación mundial debe mantenerse tras reparent');
  assert.ok(worldScaleBefore.distanceTo(worldScaleAfter) < 1e-4, 'Escala mundial debe mantenerse tras reparent');

  // Rechazo de ciclo (padre dentro de hijo o sobre sí mismo)
  assert.equal(parent.reparent(child), false);
  assert.equal(parent.reparent(parent), false);
  assert.ok(parent.parent === scene);

  // Carpetas: selección agrupada vs individual
  const outerFolder = new Object3D();
  outerFolder.name = 'CarpetaExterna';
  outerFolder.isGroup = true;
  outerFolder.isFolder = true;
  outerFolder.selectChildrenAsGroup = true;

  const innerFolder = new Object3D();
  innerFolder.name = 'SubCarpeta';
  innerFolder.isGroup = true;
  innerFolder.isFolder = true;
  innerFolder.selectChildrenAsGroup = true;

  const leafMesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xff9900 }));
  leafMesh.name = 'Hoja';

  outerFolder.add(innerFolder);
  innerFolder.add(leafMesh);
  scene.add(outerFolder);

  assert.equal(leafMesh.getPickTarget(), outerFolder, 'Clic en hijo debe seleccionar la carpeta raíz agrupada');
  outerFolder.selectChildrenAsGroup = false;
  assert.equal(leafMesh.getPickTarget(), innerFolder, 'Si la carpeta externa desactiva agrupación, resuelve a la subcarpeta activa');
  innerFolder.selectChildrenAsGroup = false;
  assert.equal(leafMesh.getPickTarget(), leafMesh, 'Sin carpetas agrupadas activas, resuelve al propio objeto');

  // Hueso padre de un mesh + Exportación GLTF sin errores
  const rootBone = new Bone('Brazo');
  const palmBone = new Bone('Palma');
  palmBone.position.set(0, 1, 0);
  rootBone.add(palmBone);
  const rigOwner = new Object3D();
  rigOwner.name = 'Rig';
  rigOwner.add(rootBone);
  new Skeleton([rootBone, palmBone]);
  scene.add(rigOwner);

  const propMesh = new Mesh(new BoxGeometry(0.4, 0.4, 0.4), new StandardMaterial({ color: 0x3366ff }));
  propMesh.name = 'Espada';
  propMesh.reparent(palmBone, { keepWorld: true });
  assert.ok(propMesh.parent === palmBone);

  const glb = await new GLTFExporter().parse(scene, { binary: true });
  assert.ok(glb instanceof ArrayBuffer && glb.byteLength > 0);
});

test('Keyframes de emparentado animado (parent) permiten agarrar y soltar objetos sin saltos ni deriva', async () => {
  const { AnimationTimeline, AnimationMixer } = await loadAnimation();
  const { Bone, Skeleton } = await loadRigging();

  const scene = new Scene();
  const armBase = new Bone('Brazo');
  const palmBone = new Bone('Palma');
  palmBone.position.set(0, 1.0, 0);
  armBase.add(palmBone);
  const rigRoot = new Object3D();
  rigRoot.name = 'Personaje';
  rigRoot.add(armBase);
  new Skeleton([armBase, palmBone]);

  const cube = new Mesh(new BoxGeometry(0.5, 0.5, 0.5), new StandardMaterial({ color: 0xff5533 }));
  cube.name = 'CuboMesa';
  cube.position.set(1.0, 0.5, 0.0);

  scene.add(rigRoot, cube);
  scene.updateMatrixWorld(true);

  const tl = new AnimationTimeline();
  const clip = tl.createClip(rigRoot, 'Agarre', { duration: 2.0 });

  // t = 0: cubo en la escena, palma en (0, 1, 0)
  armBase.position.set(0, 0, 0);
  palmBone.position.set(0, 1.0, 0);
  palmBone.rotation.set(0, 0, 0);
  scene.updateMatrixWorld(true);
  clip.setObjectKeyframe(armBase, 0, ['position', 'quaternion', 'scale']);
  clip.setObjectKeyframe(palmBone, 0, ['position', 'quaternion', 'scale']);
  clip.setObjectKeyframe(cube, 0, ['parent', 'position', 'quaternion', 'scale']);

  // t = 1.0: la palma se acerca y rota 90° en Z, y el cubo pasa a ser hijo de la palma conservando su posición mundial (1, 0.5, 0)
  palmBone.position.set(1.0, 1.5, 0.0);
  palmBone.rotation.set(0, 0, Math.PI / 2);
  scene.updateMatrixWorld(true);
  clip.setObjectKeyframe(palmBone, 1.0, ['position', 'quaternion', 'scale']);

  const reparentOk = cube.reparent(palmBone, { keepWorld: true });
  assert.equal(reparentOk, true);
  assert.ok(cube.parent === palmBone);
  clip.setObjectKeyframe(cube, 1.0, ['parent', 'position', 'quaternion', 'scale']);

  // t = 2.0: la palma se desplaza + (3, 1.5, -2) llevando el cubo consigo
  palmBone.position.set(4.0, 3.0, -2.0);
  clip.setObjectKeyframe(palmBone, 2.0, ['position', 'quaternion', 'scale']);

  // Evaluar en t = 0.5: sigue siendo hijo de scene y NO debe derivar hacia el offset local de la palma
  tl.setCurrentTime(0.5, [rigRoot, cube], scene);
  assert.ok(cube.parent === scene, 'En t = 0.5 el cubo sigue en la escena');
  const pos05 = cube.getWorldPosition(new Vec3());
  assert.ok(pos05.distanceTo(new Vec3(1.0, 0.5, 0.0)) < 1e-4, `En t = 0.5 no debe interpolar TRS entre padres distintos (got ${pos05.x}, ${pos05.y}, ${pos05.z})`);

  // Evaluar en t = 1.0: cambia de padre a palmBone exactamente en (1, 0.5, 0) sin salto
  tl.setCurrentTime(1.0, [rigRoot, cube], scene);
  assert.equal(cube.parent, palmBone, 'En t = 1.0 el cubo pasa a ser hijo de palmBone');
  const pos10 = cube.getWorldPosition(new Vec3());
  assert.ok(pos10.distanceTo(new Vec3(1.0, 0.5, 0.0)) < 1e-4, 'En t = 1.0 el cubo conserva su posición mundial exacta al agarrarse');

  // Evaluar en t = 2.0: el cubo se mueve exactamente con la palma
  tl.setCurrentTime(2.0, [rigRoot, cube], scene);
  assert.equal(cube.parent, palmBone);
  const pos20 = cube.getWorldPosition(new Vec3());
  assert.ok(pos20.distanceTo(new Vec3(4.0, 2.0, -2.0)) < 1e-4, `En t = 2.0 el cubo debe seguir a la palma (got ${pos20.x}, ${pos20.y}, ${pos20.z})`);

  // Verificar reproducción equivalente mediante AnimationMixer
  const mixer = new AnimationMixer(scene);
  const action = mixer.clipAction(clip, 'once');
  action.play();

  mixer.update(0.5); // t = 0.5
  assert.equal(cube.parent, scene);
  assert.ok(cube.getWorldPosition(new Vec3()).distanceTo(new Vec3(1.0, 0.5, 0.0)) < 1e-4);

  mixer.update(0.5); // t = 1.0
  assert.equal(cube.parent, palmBone);
  assert.ok(cube.getWorldPosition(new Vec3()).distanceTo(new Vec3(1.0, 0.5, 0.0)) < 1e-4);

  mixer.update(1.0); // t = 2.0
  assert.equal(cube.parent, palmBone);
  assert.ok(cube.getWorldPosition(new Vec3()).distanceTo(new Vec3(4.0, 2.0, -2.0)) < 1e-4);
});

test('GizmoMade3d/GizmoClassic interceptan flechas, cajas, anillos ortográficos/de canto y no fugan punteros hacia OrbitControls en PC y móvil', () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const winListeners = new Map();
  const docListeners = new Map();
  globalThis.window = {
    devicePixelRatio: 1,
    addEventListener(t, fn) {
      if (!winListeners.has(t)) winListeners.set(t, new Set());
      winListeners.get(t).add(fn);
    },
    removeEventListener(t, fn) { winListeners.get(t)?.delete(fn); },
    dispatch(t, ev) {
      for (const fn of Array.from(winListeners.get(t) || [])) fn(ev);
    },
  };
  globalThis.document = {
    hidden: false,
    addEventListener(t, fn) {
      if (!docListeners.has(t)) docListeners.set(t, new Set());
      docListeners.get(t).add(fn);
    },
    removeEventListener(t, fn) { docListeners.get(t)?.delete(fn); },
    dispatch(t, ev) {
      for (const fn of Array.from(docListeners.get(t) || [])) fn(ev);
    },
  };

  try {
    const noop = () => {};
    const makeDom = () => {
      const capListeners = new Map();
      const bubbleListeners = new Map();
      const captured = new Set();
      return {
        clientWidth: 600,
        clientHeight: 600,
        style: {},
        addEventListener(t, fn, opts) {
          const capture = Boolean(opts && (opts === true || opts.capture));
          const map = capture ? capListeners : bubbleListeners;
          if (!map.has(t)) map.set(t, new Set());
          map.get(t).add(fn);
        },
        removeEventListener(t, fn, opts) {
          const capture = Boolean(opts && (opts === true || opts.capture));
          (capture ? capListeners : bubbleListeners).get(t)?.delete(fn);
        },
        setPointerCapture(id) { captured.add(id); },
        releasePointerCapture(id) { captured.delete(id); },
        hasPointerCapture(id) { return captured.has(id); },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 600 }),
        dispatch(t, ev) {
          let stopped = false;
          const event = {
            target: this,
            type: t,
            shiftKey: false,
            button: 0,
            buttons: 1,
            stopImmediatePropagation() { stopped = true; },
            stopPropagation() {},
            preventDefault() {},
            ...ev,
          };
          for (const fn of Array.from(capListeners.get(t) || [])) {
            if (stopped) break;
            fn(event);
          }
          for (const fn of Array.from(bubbleListeners.get(t) || [])) {
            if (stopped) break;
            fn(event);
          }
          if (ev.target === undefined || ev.target === this) {
            globalThis.window.dispatch(t, event);
          }
          return event;
        },
      };
    };

    const fakeCtx = {
      setTransform: noop, clearRect: noop, save: noop, restore: noop,
      beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop,
      fill: noop, stroke: noop, arc: noop, setLineDash: noop,
      fillRect: noop, measureText: () => ({ width: 20 }), fillText: noop, roundRect: noop,
    };
    const fakeOverlay = { width: 600, height: 600, style: {}, getContext: () => fakeCtx };

    const dom = makeDom();
    const cam = new PerspectiveCamera(50, 1, 0.1, 100);
    cam.position.set(0, 1.5, 7);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);
    cam.updateProjection();

    const controls = new OrbitControls(cam, dom);
    const gizmo = new GizmoMade3d(cam, dom, { controls, overlay: fakeOverlay, mode: 'translate' });
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    mesh.updateMatrixWorld(true);
    gizmo.attach(mesh);

    // 1. Puntero cuando gizmo.enabled === false (p.ej. otro modo) + release fuera del canvas NO debe fugar _pointers
    gizmo.enabled = false;
    dom.dispatch('pointerdown', { pointerId: 10, pointerType: 'touch', clientX: 120, clientY: 120 });
    assert.equal(gizmo._pointers.size, 0, 'Con gizmo deshabilitado no debe acumular punteros');
    globalThis.window.dispatch('pointerup', { pointerId: 10, pointerType: 'touch', target: {}, clientX: 120, clientY: 120 });
    assert.equal(controls._ptrs.size, 0, 'OrbitControls debe limpiar punteros soltados fuera del canvas');

    // 2. Arrastre móvil sobre la punta exacta de la flecha (arrowhead) en X+ con pointerId creciente (11 -> 12)
    gizmo.enabled = true;
    const F1 = gizmo._frame();
    const shapes1 = gizmo._shapes(F1);
    const xArrow = shapes1.find((s) => s.key === 'x+' && s.kind === 'arrow');
    assert.ok(xArrow && xArrow.head > 0);
    const alen = Math.hypot(xArrow.b.x - xArrow.a.x, xArrow.b.y - xArrow.a.y);
    const ux = (xArrow.b.x - xArrow.a.x) / alen;
    const uy = (xArrow.b.y - xArrow.a.y) / alen;
    const tipX = xArrow.b.x + ux * (xArrow.head * 0.75);
    const tipY = xArrow.b.y + uy * (xArrow.head * 0.75);

    const camAz0 = controls.azimuth;
    dom.dispatch('pointerdown', { pointerId: 11, pointerType: 'touch', clientX: tipX, clientY: tipY });
    assert.equal(gizmo.drag?.key, 'x+', 'Tocar la punta de la flecha debe activar eje x+');
    assert.equal(controls.enabled, false, 'OrbitControls debe pausarse mientras se arrastra el gizmo');

    dom.dispatch('pointermove', { pointerId: 11, pointerType: 'touch', clientX: tipX + 45, clientY: tipY });
    assert.ok(mesh.position.x > 0.2, 'Arrastrar la flecha debe mover la malla en X');
    assert.equal(controls.azimuth, camAz0, 'La cámara no debe rotar al arrastrar el gizmo');
    // Simular release fuera del canvas (solo en window)
    globalThis.window.dispatch('pointerup', { pointerId: 11, pointerType: 'touch', target: {}, clientX: tipX + 45, clientY: tipY });
    assert.equal(gizmo.drag, null);
    assert.equal(gizmo._pointers.size, 0);
    assert.equal(controls.enabled, true);

    // 3. Tocar caja de escala (sbox) en modo scale
    gizmo.setMode('scale');
    const FScale = gizmo._frame();
    const scaleBox = gizmo._shapes(FScale).find((s) => s.key === 'y+' && s.kind === 'sbox');
    assert.ok(scaleBox);
    const sy0 = mesh.scale.y;
    dom.dispatch('pointerdown', { pointerId: 12, pointerType: 'touch', clientX: scaleBox.b.x + 3, clientY: scaleBox.b.y - 3 });
    assert.equal(gizmo.drag?.key, 'y+', 'Tocar la caja de escala debe capturar y+');
    dom.dispatch('pointermove', { pointerId: 12, pointerType: 'touch', clientX: scaleBox.b.x, clientY: scaleBox.b.y - 40 });
    assert.ok(mesh.scale.y > sy0 + 0.1, 'Arrastrar la caja de escala debe escalar en Y');
    dom.dispatch('pointerup', { pointerId: 12, pointerType: 'touch', clientX: scaleBox.b.x, clientY: scaleBox.b.y - 40 });

    // 4. Flecha visible con visibilidad baja (0.02 <= f < 0.25) en vista casi frontal sigue siendo clickable
    const closeCam = new PerspectiveCamera(50, 1, 0.1, 100);
    closeCam.position.set(1.0, 1.0, 7);
    closeCam.lookAt(0, 0, 0);
    closeCam.updateMatrixWorld(true);
    closeCam.updateProjection();
    gizmo.camera = closeCam;
    controls.camera = closeCam;
    gizmo.setMode('translate');
    mesh.position.set(0, 0, 0);
    mesh.updateMatrixWorld(true);
    const FAngled = gizmo._frame();
    const zArrowAngled = gizmo._shapes(FAngled).find((s) => s.key === 'z+' && s.kind === 'arrow');
    assert.ok(zArrowAngled && zArrowAngled.f >= 0.02 && zArrowAngled.f < 0.25);
    assert.equal(gizmo._pick(zArrowAngled.b.x, zArrowAngled.b.y, false)?.key, 'z+', 'Eje visible cercano a frontal debe seguir siendo elegible');

    // 5. OrthographicCamera en modo rotate: los anillos proyectados son front y rotan el objeto
    const orthoCam = new OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
    orthoCam.position.set(0, 0, 10);
    orthoCam.lookAt(0, 0, 0);
    orthoCam.updateMatrixWorld(true);
    orthoCam.updateProjection();
    gizmo.camera = orthoCam;
    controls.camera = orthoCam;
    gizmo.setMode('rotate');
    const FOrtho = gizmo._frame();
    const zRingOrtho = gizmo._shapes(FOrtho).find((s) => s.key === 'z' && s.kind === 'ring');
    assert.ok(zRingOrtho && zRingOrtho.pts.some((p) => p.front), 'Anillo en cámara ortográfica debe marcar puntos frontales');
    const ptZ = zRingOrtho.pts[8];
    assert.ok(ptZ && ptZ.front);
    assert.equal(gizmo._pick(ptZ.x, ptZ.y, false)?.key, 'z', 'Anillo Z en cámara ortográfica debe poder seleccionarse');
    dom.dispatch('pointerdown', { pointerId: 13, pointerType: 'mouse', button: 0, clientX: ptZ.x, clientY: ptZ.y });
    assert.equal(gizmo.drag?.key, 'z');
    dom.dispatch('pointermove', { pointerId: 13, pointerType: 'mouse', clientX: ptZ.x - 30, clientY: ptZ.y - 30 });
    assert.ok(Math.abs(mesh.rotation.z) > 0.05, 'Arrastrar anillo en cámara ortográfica debe rotar la malla');
    dom.dispatch('pointerup', { pointerId: 13, pointerType: 'mouse', button: 0, clientX: ptZ.x - 30, clientY: ptZ.y - 30 });

    // 6. Anillo de canto (vista horizonte casi paralela al plano del anillo): rotación por tangente de pantalla
    const horizonCam = new PerspectiveCamera(50, 1, 0.1, 100);
    horizonCam.position.set(0, 0.1, 8);
    horizonCam.lookAt(0, 0, 0);
    horizonCam.updateMatrixWorld(true);
    horizonCam.updateProjection();
    const classic = new GizmoClassic(horizonCam, makeDom(), { overlay: fakeOverlay, mode: 'rotate' });
    classic.attach(mesh);
    const FHoriz = classic._frame();
    const yRing = classic._shapes(FHoriz).find((s) => s.key === 'y' && s.kind === 'ring');
    assert.ok(yRing);
    const ptY = yRing.pts[8];
    assert.ok(ptY && ptY.front);
    assert.equal(classic._pick(ptY.x, ptY.y, false)?.key, 'y', 'Anillo visto casi de canto debe poder seleccionarse');
    const qBeforeY = mesh.quaternion.clone();
    classic._down({
      pointerId: 14,
      pointerType: 'mouse',
      button: 0,
      clientX: ptY.x,
      clientY: ptY.y,
      stopImmediatePropagation: noop,
      preventDefault: noop,
    });
    assert.equal(classic.drag?.key, 'y', 'Debe iniciar arrastre de rotación aunque el anillo esté casi de canto');
    classic._move({ pointerId: 14, pointerType: 'mouse', clientX: ptY.x + 45, clientY: ptY.y });
    assert.ok(Math.abs(mesh.quaternion.dot(qBeforeY)) < 0.999, 'Rotación tangencial debe girar la malla');
    classic._up({ pointerId: 14, pointerType: 'mouse', button: 0, clientX: ptY.x + 45, clientY: ptY.y });
    classic.dispose();

    // 7. MeshEditor comparte la misma precisión de picking en flechas ortográficas/rotación
    const editDom = makeDom();
    const editControls = new OrbitControls(orthoCam, editDom);
    const editMesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    editMesh.updateMatrixWorld(true);
    const editor = new MeshEditor({ enabled: false, transformMode: 'rotate', selectionMode: 'face' });
    editor.setMesh(editMesh);
    editor.getActiveSelectionSet().add(0);
    editor.attach({ domElement: editDom, camera: orthoCam, controls: editControls });
    editor._W = 600;
    editor._H = 600;
    editDom.dispatch('pointerdown', { pointerId: 20, pointerType: 'touch', clientX: ptZ.x, clientY: ptZ.y });
    assert.equal(editor._pointers.size, 0, 'MeshEditor deshabilitado no debe acumular punteros');
    editor.setEnabled(true);
    const editState = editor._buildProxyGizmoState(orthoCam, 600, 600);
    const editZRing = editor._renderer2d.buildShapes(editState.proxy, editState.frame).find((s) => s.key === 'z' && s.kind === 'ring');
    const ptEditZ = editZRing.pts[8];
    const gPick = editor._pickGizmo(orthoCam, ptEditZ.x, ptEditZ.y, false);
    assert.equal(gPick?.shape?.key, 'z', 'MeshEditor debe seleccionar el anillo Z en cámara ortográfica');

    // 8. En perspectiva fuera del centro, la mitad frontal activa usa la vista real al pivote (-F.view), coincide 1:1 con lo dibujado y la parte trasera semi-transparente no se selecciona
    const perspRotCam = new PerspectiveCamera(50, 800 / 600, 0.1, 100);
    perspRotCam.position.set(0, 2, 6);
    perspRotCam.lookAt(0, 0, 0);
    perspRotCam.updateMatrixWorld(true);
    perspRotCam.updateProjection();
    const offDom = makeDom();
    offDom.clientWidth = 800;
    offDom.clientHeight = 600;
    offDom.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 });
    const offControls = new OrbitControls(perspRotCam, offDom);
    const offGizmo = new GizmoMade3d(perspRotCam, offDom, {
      controls: offControls,
      overlay: { width: 800, height: 600, style: {}, getContext: () => fakeCtx },
      mode: 'rotate',
    });
    const offMesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    offMesh.position.set(3.2, 1.8, 0);
    offMesh.updateMatrixWorld(true);
    offGizmo.attach(offMesh);

    const FOff = offGizmo._frame();
    const shapesOff = offGizmo._shapes(FOff);
    const zRingOff = shapesOff.find((s) => s.key === 'z' && s.kind === 'ring');
    assert.ok(zRingOff && Array.isArray(zRingOff.segFront) && zRingOff.segFront.length === 64);
    // El segmento hacia el lado cercano a la cámara (-X desde x=3.2 -> índice 31) debe ser frontal (activo), y el opuesto (índice 63) trasero
    assert.equal(zRingOff.segFront[31], true, 'El lado del anillo Z orientado hacia la cámara debe estar activo');
    assert.equal(zRingOff.segFront[63], false, 'El lado del anillo Z opuesto a la cámara debe quedar semi-transparente');

    // Buscar un punto claramente en la mitad trasera de alguno de los anillos sin otros arcos frontales cerca: NO debe seleccionarse
    let pureBackPt = null;
    for (const ring of shapesOff) {
      if (ring.kind !== 'ring' || ring.key === 'view') continue;
      for (let i = 0; i < 64; i++) {
        if (ring.segFront[i]) continue;
        const mx = (ring.pts[i].x + ring.pts[i + 1].x) * 0.5;
        const my = (ring.pts[i].y + ring.pts[i + 1].y) * 0.5;
        const nearAnyFront = shapesOff.some((other) => {
          if (other.kind !== 'ring') return false;
          for (let j = 0; j < 64; j++) {
            if (!other.segFront[j]) continue;
            const ox = (other.pts[j].x + other.pts[j + 1].x) * 0.5;
            const oy = (other.pts[j].y + other.pts[j + 1].y) * 0.5;
            if (Math.hypot(ox - mx, oy - my) < 16) return true;
          }
          return false;
        });
        if (!nearAnyFront) { pureBackPt = { x: mx, y: my }; break; }
      }
      if (pureBackPt) break;
    }
    assert.ok(pureBackPt, 'Debe existir un segmento trasero aislado en los anillos del gizmo');
    assert.equal(offGizmo._pick(pureBackPt.x, pureBackPt.y, false), null, 'La parte trasera semi-transparente no debe seleccionarse');

    // Todo segmento frontal brillante (y transición segFront) coincide exactamente con distToShape
    for (const key of ['x', 'y', 'z']) {
      const ring = shapesOff.find((s) => s.key === key && s.kind === 'ring');
      for (let i = 0; i < 64; i++) {
        const mx = (ring.pts[i].x + ring.pts[i + 1].x) * 0.5;
        const my = (ring.pts[i].y + ring.pts[i + 1].y) * 0.5;
        const onlySelfDist = offGizmo._renderer2d.distToShape(ring, mx, my);
        if (ring.segFront[i]) {
          assert.ok(onlySelfDist < 1e-3, `Segmento frontal ${key}[${i}] debe ser exactamente seleccionable`);
        }
      }
    }

    // Seleccionar la mitad frontal brillante del anillo Z debe rotar la malla sin mover la cámara
    const zFrontIdx = 31;
    const zFx = (zRingOff.pts[zFrontIdx].x + zRingOff.pts[zFrontIdx + 1].x) * 0.5;
    const zFy = (zRingOff.pts[zFrontIdx].y + zRingOff.pts[zFrontIdx + 1].y) * 0.5;
    const az0 = offControls.azimuth;
    const qOff0 = offMesh.quaternion.clone();
    offDom.dispatch('pointerdown', { pointerId: 15, pointerType: 'mouse', button: 0, clientX: zFx, clientY: zFy });
    assert.equal(offGizmo.drag?.key, 'z', 'Agarrar la parte frontal activa del anillo Z debe iniciar rotación');
    offDom.dispatch('pointermove', { pointerId: 15, pointerType: 'mouse', clientX: zFx + 5, clientY: zFy - 35 });
    assert.ok(Math.abs(offMesh.quaternion.dot(qOff0)) < 0.999, 'Arrastrar la parte frontal activa debe rotar la malla');
    assert.equal(offControls.azimuth, az0, 'La cámara no debe rotar al arrastrar la parte activa');
    offDom.dispatch('pointerup', { pointerId: 15, pointerType: 'mouse', button: 0, clientX: zFx + 5, clientY: zFy - 35 });

    // Confirmar en pickFromShapes que un anillo solo trasero devuelve null
    const backOnlyRing = {
      key: 'z',
      kind: 'ring',
      f: 1,
      pts: [
        { x: 100, y: 96, w: 8, front: false },
        { x: 100, y: 104, w: 8, front: false },
      ],
      segFront: [false],
    };
    assert.equal(offGizmo._renderer2d.pickFromShapes([backOnlyRing], 100, 100, false), null, 'Arco trasero oculto no debe ser seleccionable');

    offGizmo.dispose();
    offControls.dispose();
    editor.detach();
    gizmo.dispose();
    controls.dispose();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test('GizmoMade3d en rigs densos prioriza el anillo de rotación táctil sobre articulaciones/puntas cercanas, limpia punteros fantasma y Picker omite triángulos cuando acierta hueso', async () => {
  const { Bone, Skeleton, SkinnedMesh } = await loadRigging();
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const winListeners = new Map();
  const docListeners = new Map();
  globalThis.window = {
    devicePixelRatio: 1,
    addEventListener(t, fn) {
      if (!winListeners.has(t)) winListeners.set(t, new Set());
      winListeners.get(t).add(fn);
    },
    removeEventListener(t, fn) { winListeners.get(t)?.delete(fn); },
    dispatch(t, ev) {
      for (const fn of Array.from(winListeners.get(t) || [])) fn(ev);
    },
  };
  globalThis.document = {
    hidden: false,
    addEventListener(t, fn) {
      if (!docListeners.has(t)) docListeners.set(t, new Set());
      docListeners.get(t).add(fn);
    },
    removeEventListener(t, fn) { docListeners.get(t)?.delete(fn); },
    dispatch(t, ev) {
      for (const fn of Array.from(docListeners.get(t) || [])) fn(ev);
    },
  };

  try {
    const noop = () => {};
    const capListeners = new Map();
    const bubbleListeners = new Map();
    const dom = {
      clientWidth: 600,
      clientHeight: 600,
      style: {},
      addEventListener(t, fn, opts) {
        const map = (opts && (opts === true || opts.capture)) ? capListeners : bubbleListeners;
        if (!map.has(t)) map.set(t, new Set());
        map.get(t).add(fn);
      },
      removeEventListener(t, fn, opts) {
        const map = (opts && (opts === true || opts.capture)) ? capListeners : bubbleListeners;
        map.get(t)?.delete(fn);
      },
      setPointerCapture: noop,
      releasePointerCapture: noop,
      hasPointerCapture: () => false,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 600 }),
      dispatch(t, ev) {
        let stopped = false;
        const event = {
          target: this,
          type: t,
          shiftKey: false,
          button: 0,
          buttons: 1,
          stopImmediatePropagation() { stopped = true; },
          stopPropagation() {},
          preventDefault() {},
          ...ev,
        };
        for (const fn of Array.from(capListeners.get(t) || [])) {
          if (stopped) break;
          fn(event);
        }
        for (const fn of Array.from(bubbleListeners.get(t) || [])) {
          if (stopped) break;
          fn(event);
        }
        if (ev.target === undefined || ev.target === this) {
          globalThis.window.dispatch(t, event);
        }
        return event;
      },
    };
    const fakeCtx = {
      setTransform: noop, clearRect: noop, save: noop, restore: noop,
      beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop,
      fill: noop, stroke: noop, arc: noop, setLineDash: noop,
      fillRect: noop, measureText: () => ({ width: 20 }), fillText: noop, roundRect: noop,
    };
    const fakeOverlay = { width: 600, height: 600, style: {}, getContext: () => fakeCtx };

    const cam = new PerspectiveCamera(50, 1, 0.1, 100);
    cam.position.set(0, 0, 8);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld(true);
    cam.updateProjection();

    const scene = new Scene();
    const rootBone = new Bone();
    rootBone.name = 'Root';
    const childBone = new Bone();
    childBone.name = 'Arm';
    childBone.position.set(0, 0.4, 0);
    const tailBone = new Bone();
    tailBone.name = 'WireTail';
    tailBone.position.set(-0.9, 0.2, 0);
    tailBone.length = 0.6;
    rootBone.add(childBone, tailBone);

    const meshGeo = new BoxGeometry(0.4, 0.4, 0.4);
    const vCount = meshGeo.attributes.position.count;
    const si = new Float32Array(vCount * 4);
    const sw = new Float32Array(vCount * 4);
    for (let i = 0; i < vCount; i++) sw[i * 4] = 1;
    meshGeo.setAttribute('skinIndex', si, 4);
    meshGeo.setAttribute('skinWeight', sw, 4);
    const skinned = new SkinnedMesh(meshGeo, new StandardMaterial());
    const skel = new Skeleton([rootBone, childBone, tailBone]);
    skinned.bind(skel);
    scene.add(skinned, rootBone);
    scene.updateMatrixWorld(true);

    const controls = new OrbitControls(cam, dom);
    const gizmo = new GizmoMade3d(cam, dom, { controls, overlay: fakeOverlay, mode: 'rotate', selectionRoot: scene });
    gizmo.attach(rootBone);
    gizmo._draw2D(true);

    const F = gizmo._frame();
    const zRing = gizmo._shapes(F).find((s) => s.key === 'z' && s.kind === 'ring');
    assert.ok(zRing);
    // Elegir un punto frontal del anillo Z y colocar ahí la articulación de childBone y una punta a ~12px
    const pt = zRing.pts[4];
    const rigScreens = gizmo._getRigHelper()._rigScreens;
    assert.ok(rigScreens && rigScreens.joints.length >= 2);
    const childJoint = rigScreens.joints.find((j) => j.bone === childBone);
    const tailPt = rigScreens.tails.find((t) => t.bone === tailBone);
    assert.ok(childJoint && tailPt);
    childJoint.x = pt.x + 2;
    childJoint.y = pt.y + 2;
    tailPt.x = pt.x + 12;
    tailPt.y = pt.y;

    const camTheta0 = controls.theta;
    const camPos0 = cam.position.clone();
    const q0 = rootBone.quaternion.clone();
    dom.dispatch('pointerdown', { pointerId: 30, pointerType: 'touch', isPrimary: true, clientX: pt.x, clientY: pt.y });
    assert.equal(gizmo.drag?.key, 'z', 'El anillo de rotación debe ganar frente a articulaciones/puntas cercanas en rig denso');
    assert.equal(controls.enabled, false);
    assert.equal(controls._ptrs.size, 0, 'No debe fugar pointerdown a OrbitControls');

    dom.dispatch('pointermove', { pointerId: 30, pointerType: 'touch', clientX: pt.x - 10, clientY: pt.y - 45 });
    assert.ok(Math.abs(rootBone.quaternion.dot(q0)) < 0.999, 'Arrastrar el anillo debe rotar el hueso');
    assert.equal(controls.theta, camTheta0, 'La cámara no debe rotar');
    assert.ok(cam.position.distanceTo(camPos0) < 1e-6, 'La posición de la cámara no debe moverse');
    dom.dispatch('pointerup', { pointerId: 30, pointerType: 'touch', clientX: pt.x - 10, clientY: pt.y - 45 });

    // Tolerancia táctil ampliada (~24px fuera de la línea fina del anillo sigue capturando en touch)
    const cx = gizmo._proj(F.P).x;
    const cy = gizmo._proj(F.P).y;
    const dx = pt.x - cx;
    const dy = pt.y - cy;
    const rLen = Math.hypot(dx, dy) || 1;
    const nearX = pt.x + (dx / rLen) * 24;
    const nearY = pt.y + (dy / rLen) * 24;
    childJoint.x = -500;
    tailPt.x = -500;
    const pickedNear = gizmo._pick(nearX, nearY, true);
    assert.ok(pickedNear && pickedNear.kind === 'ring', 'El margen táctil debe capturar anillos a ~24px');

    // Un puntero táctil fantasma sin pointerup no bloquea el siguiente gesto isPrimary: true
    gizmo._pointers.add(999);
    gizmo._pointerTypes.set(999, 'touch');
    dom.dispatch('pointerdown', { pointerId: 31, pointerType: 'touch', isPrimary: true, clientX: pt.x, clientY: pt.y });
    assert.equal(gizmo.drag?.key, 'z', 'Un toque primario nuevo debe limpiar punteros táctiles huérfanos y permitir rotar');
    dom.dispatch('pointerup', { pointerId: 31, pointerType: 'touch', clientX: pt.x, clientY: pt.y });

    // Picker con prefer='bone' omite el raycast pesado contra triángulos si ya encontró hueso
    const picker = new Picker(null, { prefer: 'bone' }).setSize(600, 600);
    let intersectCalls = 0;
    const origIntersect = picker.raycaster.intersectObjects.bind(picker.raycaster);
    picker.raycaster.intersectObjects = (...args) => {
      intersectCalls++;
      return origIntersect(...args);
    };
    const rootScreen = gizmo._proj(new Vec3().setFromMatrixPosition(rootBone.matrixWorld));
    const bonePick = picker.pickAt(rootScreen.x, rootScreen.y, cam, scene);
    assert.equal(bonePick?.type, 'bone');
    assert.equal(intersectCalls, 0, 'Con prefer="bone" y acierto de hueso no debe raycastear todas las mallas');

    gizmo.dispose();
    controls.dispose();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test('Weight Paint restablece pose de unión al entrar sin deformar vértices, protege borrado con 1 hueso, sanitiza índices y restaura la pose al salir', async () => {
  const { Bone, Skeleton, SkinnedMesh, Rigger, applyWeightBrushAt } = await loadRigging();

  // 1. Malla con esqueleto posado (incluyendo escala estilo glTF auto-escalado con bindMatrix = I)
  const geo = new BoxGeometry(1, 2, 1, 2, 4, 2);
  const vCount = geo.attributes.position.count;
  const posArr = geo.attributes.position.array;
  const si = new Float32Array(vCount * 4);
  const sw = new Float32Array(vCount * 4);
  for (let v = 0; v < vCount; v++) {
    const y = posArr[v * 3 + 1];
    si[v * 4] = y > 0 ? 1 : 0;
    sw[v * 4] = 1;
  }
  geo.setAttribute('skinIndex', si, 4);
  geo.setAttribute('skinWeight', sw, 4);

  const bBase = new Bone();
  bBase.name = 'Base';
  const bTop = new Bone();
  bTop.name = 'Top';
  bTop.position.set(0, 1, 0);
  bBase.add(bTop);

  const rigRoot = new Object3D();
  rigRoot.name = 'AutoScaledGLTF';
  rigRoot.scale.set(0.5, 0.5, 0.5);
  rigRoot.position.set(1, 0, 0);

  const skinned = new SkinnedMesh(geo, new StandardMaterial({ color: 0xffffff }));
  rigRoot.add(skinned, bBase);
  const scene = new Scene();
  scene.add(rigRoot);
  rigRoot.updateMatrixWorld(true, true);

  // Construir boneInverses antes de posar (simulando bindMatrix = I con inversas de reposo)
  const sk = new Skeleton([bBase, bTop]);
  sk.bones.forEach((b, idx) => {
    sk.boneInverses[idx] = b.matrixWorld.clone().invert();
  });
  skinned.bind(sk);

  // Posar bTop 90° antes de abrir Pesos
  bTop.quaternion.setFromAxisAngle(new Vec3(0, 0, 1), Math.PI / 2);
  rigRoot.updateMatrixWorld(true, true);
  sk.update();
  const posedWorldBefore = new Float32Array(vCount * 3);
  skinned.computeSkinnedWorld(posedWorldBefore, vCount);

  const rigger = new Rigger({ enabled: true });
  const ctx = Rigger.collectContext(rigRoot);
  const wp = rigger.setWeightPaint(true, ctx, scene);
  assert.equal(wp.ok, true);

  // Al entrar a Pesos los huesos deben estar en pose de reposo para que pintar NO deforme el modelo
  assert.ok(Math.abs(bTop.quaternion.z) < 1e-4, 'bTop debe pasar temporalmente a pose de reposo');
  const restWorld = new Float32Array(vCount * 3);
  skinned.computeSkinnedWorld(restWorld, vCount);

  // Pintar pesos sobre un vértice en reposo NO debe desplazar su posición mundial
  rigger.selectWeightBone(bTop, ctx);
  rigger.setWeightBrushMode('paint');
  rigger.setBrushSize(0.6);
  rigger.setBrushStrength(0.8);
  const painted = rigger.applyWeightBrushStrokeAt(skinned, new Vec3(1, -0.5, 0), bTop, rigRoot);
  assert.equal(painted, true);
  const afterPaintWorld = new Float32Array(vCount * 3);
  skinned.computeSkinnedWorld(afterPaintWorld, vCount);
  for (let i = 0; i < restWorld.length; i++) {
    assert.ok(Math.abs(afterPaintWorld[i] - restWorld[i]) < 1e-4, `pintar en reposo no debe deformar vértices (${i})`);
  }

  // Al salir de Pesos se restaura la pose previa del hueso
  rigger.setWeightPaint(false, ctx, scene);
  assert.ok(Math.abs(bTop.quaternion.z - Math.sin(Math.PI / 4)) < 1e-3, 'bTop debe recuperar su rotación posada al salir');

  // 2. Con un solo hueso, borrar pesos nunca debe dejar skinWeight = [0,0,0,0] ni corromper vértices
  const singleGeo = new BoxGeometry(1, 1, 1, 2, 2, 2);
  const svCount = singleGeo.attributes.position.count;
  const sIdx = new Float32Array(svCount * 4);
  const sWt = new Float32Array(svCount * 4);
  for (let v = 0; v < svCount; v++) {
    sIdx[v * 4] = 0;
    sWt[v * 4] = 1;
  }
  singleGeo.setAttribute('skinIndex', sIdx, 4);
  singleGeo.setAttribute('skinWeight', sWt, 4);

  const soleBone = new Bone();
  const singleMesh = new SkinnedMesh(singleGeo, new StandardMaterial());
  singleMesh.add(soleBone);
  singleMesh.updateWorldMatrix(true, true);
  singleMesh.bind(new Skeleton([soleBone]), singleMesh.matrixWorld.clone());

  const erasedSole = applyWeightBrushAt(singleMesh, new Vec3(0, 0, 0), soleBone, 0.8, 0.9, 'erase');
  assert.equal(erasedSole, false, 'con un solo hueso no debe vaciar los pesos a cero');
  for (let v = 0; v < svCount; v++) {
    const sum = sWt[v * 4] + sWt[v * 4 + 1] + sWt[v * 4 + 2] + sWt[v * 4 + 3];
    assert.ok(Math.abs(sum - 1) < 1e-4, 'cada vértice debe seguir sumando 1.0');
  }

  // 3. Sanitización ante índices fuera de rango o NaN durante pintar/suavizar
  sIdx[0] = 99;
  sWt[0] = Number.NaN;
  sIdx[1] = 0;
  sWt[1] = 0.5;
  applyWeightBrushAt(singleMesh, new Vec3(0, 0, 0), soleBone, 2.0, 0.5, 'paint');
  assert.equal(Math.round(sIdx[0]), 0);
  assert.ok(Math.abs(sWt[0] - 1) < 1e-4);

  // 4. Shaders GLSL y WGSL deben acotar los índices de hueso dentro de los límites
  const { readFileSync } = await import('node:fs');
  const glslPrelude = readFileSync(new URL('../src/shaders/GLSL/prelude.js', import.meta.url), 'utf8');
  const wgslPrelude = readFileSync(new URL('../src/shaders/WGSL/prelude.js', import.meta.url), 'utf8');
  assert.ok(glslPrelude.includes('clamp(int(floor(i + 0.5)), 0, maxBone)'), 'GLSL debe acotar m3dBone');
  assert.ok(wgslPrelude.includes('arrayLength(&uBoneMatrices)'), 'WGSL debe acotar uBoneMatrices');

  // 5. Ajuste fino de fuerza de pesos: curva no lineal con alta resolución en valores bajos
  const {
    rigSliderToStrength,
    rigStrengthToSlider,
    formatRigStrength,
  } = await loadRigging();
  assert.equal(rigSliderToStrength(0), 0.005);
  assert.equal(rigSliderToStrength(1), 1.0);
  assert.ok(rigSliderToStrength(0.2) < 0.05, 'el primer 20% del slider debe dedicarse a fuerzas suaves (< 0.05)');
  assert.equal(formatRigStrength(0.005), '0.005');
  assert.equal(formatRigStrength(0.2), '0.20');
  const roundTrip = rigSliderToStrength(rigStrengthToSlider(0.045));
  assert.ok(Math.abs(roundTrip - 0.045) <= 0.001, `ida y vuelta del slider debe conservar precisión (${roundTrip})`);
  assert.equal(rigger.setBrushStrength(0.005), 0.005, 'Rigger.setBrushStrength debe aceptar fuerzas finas hasta 0.005');
});

test('Guardar y recargar escena tras editar pesos mantiene modelo y huesos alineados (sin mandar la malla a 0,0,0)', async () => {
  const { Bone, Rigger, bindMeshesToSkeleton } = await loadRigging();
  const { serializeStudioScene, restoreProjectSceneData } = await import('../editor/projectSerializer.js');

  const scene = new Scene();
  const perspCam = new PerspectiveCamera(50, 16 / 9, 0.05, 800);

  // 1. Crear malla en (0, 0, 0), colocar huesos y fijar el esqueleto
  const baseMesh = new Mesh(new BoxGeometry(1, 2, 1, 2, 4, 2), new StandardMaterial({ color: 0xe63946 }));
  baseMesh.name = 'Personaje';
  const bRoot = new Bone();
  bRoot.name = 'Raiz';
  bRoot.position.set(0, -0.6, 0);
  const bTop = new Bone();
  bTop.name = 'Cabeza';
  bTop.position.set(0, 1.2, 0);
  bRoot.add(bTop);
  baseMesh.add(bRoot);
  scene.add(baseMesh);

  const bound = bindMeshesToSkeleton([baseMesh], [bRoot, bTop], { scene });
  assert.equal(bound.ok, true);
  const skinned = bound.primarySkinned;
  assert.equal(skinned.skeleton.autoInverses, false, 'bind() debe fijar autoInverses en false tras calcular las inversas');

  // 2. Mover la malla lejos del origen y posar un hueso (flujo común antes de editar pesos)
  skinned.position.set(4.5, 1.25, -3.0);
  bTop.quaternion.setFromAxisAngle(new Vec3(0, 0, 1), Math.PI / 3);
  scene.updateMatrixWorld(true, true);
  skinned.skeleton.update();

  // 3. Entrar a Weight Paint y luego restaurar antes de serializar (como al salir/guardar)
  const rigger = new Rigger({ enabled: true });
  const ctx = Rigger.collectContext(skinned);
  assert.equal(rigger.setWeightPaint(true, ctx, scene).ok, true);
  assert.ok(Math.abs(bTop.quaternion.z) < 1e-4, 'Weight Paint debe poner temporalmente el hueso en reposo');

  rigger.setWeightPaint(false, ctx, scene);
  assert.ok(Math.abs(bTop.quaternion.z - Math.sin(Math.PI / 6)) < 1e-3, 'Al salir de Weight Paint se debe restaurar la pose');

  skinned.updateWorldMatrix(true, true);
  skinned.skeleton.update();
  const expectedBonePos = bTop.getWorldPosition(new Vec3());
  const vCount = skinned.geometry.attributes.position.count;
  const expectedWorld = new Float32Array(vCount * 3);
  skinned.computeSkinnedWorld(expectedWorld, vCount);

  const sceneData = serializeStudioScene({
    viewport: {
      scene,
      camera: perspCam,
      perspCam,
      controls: { target: { x: 0, y: 0, z: 0 } },
      orthoHalfH: 5.5,
    },
    sceneStore: {
      userObjects: [skinned],
      spinObjects: new Set(),
      objectCounter: 1,
      folderCounter: 0,
      cameraCounter: 0,
      lightCounter: 0,
      grid: { visible: true },
      floor: { visible: true },
      animations: [],
    },
    lighting: { fogColorHex: '#000000', fogEnabled: false, fogFar: 38, neutralMode: true },
    cameraView: { activeSceneCam: null },
    timeline: null,
    getCameraMeta: null,
  });

  // 4. Restaurar en escena nueva y verificar que el modelo NO vuelva a (0,0,0) y conserve material/colores/pose
  const scene2 = new Scene();
  const perspCam2 = new PerspectiveCamera(50, 16 / 9, 0.05, 800);
  const store2 = {
    userObjects: [],
    spinObjects: new Set(),
    objectCounter: 0,
    folderCounter: 0,
    cameraCounter: 0,
    lightCounter: 0,
    grid: { visible: true },
    floor: { visible: true },
    animations: [],
  };

  await restoreProjectSceneData(sceneData, {
    viewport: {
      scene: scene2,
      perspCam: perspCam2,
      orthoCam: null,
      camera: perspCam2,
      controls: { camera: perspCam2, target: { set() {} }, syncFromCamera() {} },
    },
    sceneStore: store2,
    lighting: { fogColorHex: '#000000', fogEnabled: false, fogFar: 38, neutralMode: true },
    cameraView: {},
    timeline: null,
  });

  const restored = store2.userObjects[0];
  assert.ok(restored && restored.isSkinnedMesh);
  assert.equal(restored.geometry.attributes.color, undefined, 'No debe persistir el atributo temporal de mapa de calor');
  assert.equal(restored.material.color.getHex(), 0xe63946, 'Debe conservar el material original');

  restored.updateWorldMatrix(true, true);
  restored.skeleton.update();
  const restoredBone = restored.skeleton.bones[1];
  const actualBonePos = restoredBone.getWorldPosition(new Vec3());
  assert.ok(actualBonePos.distanceTo(expectedBonePos) < 1e-3, 'Los huesos deben conservar su posición mundial');

  const actualWorld = new Float32Array(vCount * 3);
  restored.computeSkinnedWorld(actualWorld, vCount);
  let maxErr = 0;
  for (let i = 0; i < expectedWorld.length; i++) {
    maxErr = Math.max(maxErr, Math.abs(actualWorld[i] - expectedWorld[i]));
  }
  assert.ok(maxErr < 1e-3, `Los vértices deformados deben permanecer junto a los huesos en lugar de ir a (0,0,0) (error=${maxErr})`);

  // 5. Compatibilidad con proyectos antiguos sin bindMatrix explícito y autoInverses=true
  const legacyMesh = Rigger.createSampleRig({ position: [3.2, 0.5, 2.4] });
  const legacyScene = new Scene();
  legacyScene.add(legacyMesh);
  legacyScene.updateMatrixWorld(true, true);
  legacyMesh.skeleton.update();
  const legCount = legacyMesh.geometry.attributes.position.count;
  const legExpected = new Float32Array(legCount * 3);
  legacyMesh.computeSkinnedWorld(legExpected, legCount);

  const legacyData = serializeStudioScene({
    viewport: {
      scene: legacyScene,
      camera: perspCam,
      perspCam,
      controls: { target: { x: 0, y: 0, z: 0 } },
      orthoHalfH: 5.5,
    },
    sceneStore: {
      userObjects: [legacyMesh],
      spinObjects: new Set(),
      objectCounter: 1,
      folderCounter: 0,
      cameraCounter: 0,
      lightCounter: 0,
      grid: { visible: true },
      floor: { visible: true },
      animations: [],
    },
    lighting: { fogColorHex: '#000000', fogEnabled: false, fogFar: 38, neutralMode: true },
    cameraView: { activeSceneCam: null },
    timeline: null,
    getCameraMeta: null,
  });
  delete legacyData.nodes[0].skeleton.bindMatrix;
  legacyData.nodes[0].skeleton.autoInverses = true;

  const scene3 = new Scene();
  const store3 = {
    userObjects: [],
    spinObjects: new Set(),
    objectCounter: 0,
    folderCounter: 0,
    cameraCounter: 0,
    lightCounter: 0,
    grid: { visible: true },
    floor: { visible: true },
    animations: [],
  };
  await restoreProjectSceneData(legacyData, {
    viewport: {
      scene: scene3,
      perspCam: perspCam2,
      orthoCam: null,
      camera: perspCam2,
      controls: { camera: perspCam2, target: { set() {} }, syncFromCamera() {} },
    },
    sceneStore: store3,
    lighting: { fogColorHex: '#000000', fogEnabled: false, fogFar: 38, neutralMode: true },
    cameraView: {},
    timeline: null,
  });
  const legRestored = store3.userObjects[0];
  legRestored.updateWorldMatrix(true, true);
  legRestored.skeleton.update();
  const legActual = new Float32Array(legCount * 3);
  legRestored.computeSkinnedWorld(legActual, legCount);
  let legErr = 0;
  for (let i = 0; i < legExpected.length; i++) {
    legErr = Math.max(legErr, Math.abs(legActual[i] - legExpected[i]));
  }
  assert.ok(legErr < 1e-3, `Guardado antiguo sin bindMatrix debe restaurar la malla sobre sus huesos (error=${legErr})`);
});

test('IK: solver 2-huesos, polo de codo/rodilla, OrbitControls 2D, SkeletonHelper híbrido IK+FK, Gizmo undo/redo, clonado y serialización', async () => {
  const {
    Bone,
    SkeletonHelper,
    bindMeshesToSkeleton,
    createTwoBoneChainData,
    solveTwoBoneChain,
    updateChainPoleFromMidWorld,
    findIkConfigForBone,
    isIkBone,
    hasAnyIkRig,
  } = await loadRigging();
  const { serializeStudioScene, restoreProjectSceneData } = await import('../editor/projectSerializer.js');

  const scene = new Scene();
  const root = new Mesh(new BoxGeometry(1.4, 2.2, 0.8, 2, 4, 2), new StandardMaterial({ color: 0x38bdf8 }));
  root.name = 'PersonajeIK';

  const makeIkBone = (name, ikId, ikRole, ikColor, ikChainId, pos) => {
    const b = new Bone();
    b.name = name;
    b.length = 0;
    b.position.set(pos[0], pos[1], pos[2]);
    b.userData = {
      rigType: 'ik',
      ikId,
      ikRole,
      ikColor,
      ...(ikChainId ? { ikChainId } : {}),
    };
    return b;
  };

  const pelvis = makeIkBone('Pelvis', 'pelvis', 'spine', 'blue', null, [0, 0, 0]);
  const spine = makeIkBone('Espalda', 'spine', 'spine', 'blue', null, [0, 0.5, 0]);
  const head = makeIkBone('Cabeza', 'head', 'head', 'blue', null, [0, 0.5, 0]);
  const shoulderL = makeIkBone('Hombro_L', 'shoulder_L', 'upper', 'orange', 'arm_L', [-0.4, 0, 0]);
  const elbowL = makeIkBone('Codo_L', 'elbow_L', 'pole', 'red', 'arm_L', [-0.5, -0.45, -0.05]);
  const wristL = makeIkBone('Muñeca_L', 'wrist_L', 'effector', 'orange', 'arm_L', [-0.55, -0.45, 0.05]);

  // Hueso FK hijo acoplado a la muñeca IK (dedo) -> debe dibujarse conectado
  const fingerFK = new Bone();
  fingerFK.name = 'Dedo_L';
  fingerFK.length = 0;
  fingerFK.position.set(-0.18, -0.15, 0);

  root.add(pelvis);
  pelvis.add(spine);
  spine.add(head, shoulderL);
  shoulderL.add(elbowL);
  elbowL.add(wristL);
  wristL.add(fingerFK);
  scene.add(root);

  const bound = bindMeshesToSkeleton([root], [pelvis, spine, head, shoulderL, elbowL, wristL, fingerFK], { scene });
  assert.equal(bound.ok, true);
  const skinned = bound.primarySkinned;

  const chain = createTwoBoneChainData('arm_L', shoulderL, elbowL, wristL, skinned, { defaultPoleZ: -1 });
  skinned.userData.ikRig = {
    version: 1,
    mirror: true,
    chains: [chain],
    markers: [{ id: 'pelvis', localPos: [0, 0, 0] }],
  };
  skinned.updateMatrixWorld(true, true);

  assert.equal(hasAnyIkRig(skinned), true);
  assert.equal(isIkBone(wristL), true);
  assert.equal(isIkBone(fingerFK), false);
  assert.equal(findIkConfigForBone(wristL, scene)?.role, 'effector');
  assert.equal(findIkConfigForBone(elbowL, scene)?.role, 'pole');
  assert.equal(findIkConfigForBone(fingerFK, scene), null);

  // 1. solveTwoBoneChain alcanza destino dentro del alcance y conserva longitudes
  const len1Orig = shoulderL.getWorldPosition(new Vec3()).distanceTo(elbowL.getWorldPosition(new Vec3()));
  const len2Orig = elbowL.getWorldPosition(new Vec3()).distanceTo(wristL.getWorldPosition(new Vec3()));
  const shoulderW = shoulderL.getWorldPosition(new Vec3());
  const targetPos = new Vec3(shoulderW.x - 0.55, shoulderW.y - 0.25, shoulderW.z + 0.35);

  const solved = solveTwoBoneChain(chain, targetPos, skinned, { keepEndWorldRot: true, refreshSkin: true });
  assert.equal(solved, true);
  skinned.updateMatrixWorld(true, true);
  const wristAfter = wristL.getWorldPosition(new Vec3());
  const elbowAfter = elbowL.getWorldPosition(new Vec3());
  assert.ok(wristAfter.distanceTo(targetPos) < 1e-3, `muñeca debe alcanzar el destino (dist=${wristAfter.distanceTo(targetPos)})`);
  assert.ok(Math.abs(shoulderW.distanceTo(elbowAfter) - len1Orig) < 1e-3, 'len1 debe mantenerse invariante');
  assert.ok(Math.abs(elbowAfter.distanceTo(wristAfter) - len2Orig) < 1e-3, 'len2 debe mantenerse invariante');
  assert.ok(Number.isFinite(shoulderL.quaternion.x) && Number.isFinite(elbowL.quaternion.w));

  // 2. updateChainPoleFromMidWorld cambia dirección del codo manteniendo la muñeca fija
  const wristPinnedBefore = wristL.getWorldPosition(new Vec3()).clone();
  const desiredElbowWorld = new Vec3(shoulderW.x - 0.2, shoulderW.y - 0.5, shoulderW.z + 0.7);
  assert.equal(updateChainPoleFromMidWorld(chain, desiredElbowWorld, skinned, { keepEndWorldRot: true, refreshSkin: true }), true);
  skinned.updateMatrixWorld(true, true);
  const wristPinnedAfter = wristL.getWorldPosition(new Vec3());
  assert.ok(wristPinnedAfter.distanceTo(wristPinnedBefore) < 1e-3, 'mover el polo del codo debe mantener fija la muñeca');
  const elbowReposed = elbowL.getWorldPosition(new Vec3());
  assert.ok(elbowReposed.z > elbowAfter.z, 'el codo debe haberse inclinado hacia +Z según el nuevo polo');

  // 3. OrbitControls en modo 2D: enableRotate=false panea con arrastre simple y permite zoom
  const cam2D = new OrthographicCamera(-3, 3, 3, -3, 0.1, 100);
  cam2D.position.set(0, 0, 8);
  cam2D.lookAt(0, 0, 0);
  const listeners = new Map();
  const fakeDom = {
    style: {},
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
    setPointerCapture() {},
    releasePointerCapture() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
  };
  const controls = new OrbitControls(cam2D, fakeDom);
  controls.enableRotate = false;
  controls.enablePan = true;
  controls.enableZoom = true;
  const targetBeforePan = controls.target.clone();
  const thetaBeforePan = controls.theta;
  const phiBeforePan = controls.phi;
  listeners.get('pointerdown')({ pointerId: 1, clientX: 200, clientY: 200, button: 0, ctrlKey: false, shiftKey: false, preventDefault() {} });
  listeners.get('pointermove')({ pointerId: 1, clientX: 260, clientY: 160, buttons: 1, preventDefault() {} });
  listeners.get('pointerup')({ pointerId: 1 });
  assert.equal(controls.theta, thetaBeforePan, 'con enableRotate=false la cámara no debe rotar en theta');
  assert.equal(controls.phi, phiBeforePan, 'con enableRotate=false la cámara no debe rotar en phi');
  assert.ok(controls.target.distanceTo(targetBeforePan) > 0.05, 'arrastre simple debe hacer pan en 2D');
  const topBeforeZoom = cam2D.top;
  listeners.get('wheel')({ deltaY: -120, preventDefault() {} });
  assert.ok(cam2D.top < topBeforeZoom, 'el zoom debe seguir funcionando en modo 2D');
  controls.dispose();

  // 4. SkeletonHelper: huesos IK dibujan solo puntos (sin líneas entre ellos), pero el hijo FK sí dibuja segmento
  const helper = new SkeletonHelper(skinned);
  const noop = () => {};
  const drawnFills = [];
  const fakeCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    save: noop,
    restore: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    closePath: noop,
    fill() { drawnFills.push(this.fillStyle); },
    stroke: noop,
    arc: noop,
    setLineDash: noop,
  };
  const viewCam = new PerspectiveCamera(50, 1, 0.1, 100);
  viewCam.position.set(0, 0, 8);
  viewCam.lookAt(0, 0, 0);
  viewCam.updateMatrixWorld();
  viewCam.updateProjection();

  helper.draw2D(fakeCtx, viewCam, 400, 400, { sceneRoot: skinned });
  assert.equal(helper._rigScreens?.segs?.length, 1, 'solo la conexión wristL -> fingerFK (FK hijo) debe dibujar línea');
  assert.equal(helper._rigScreens.segs[0].bone, wristL);
  assert.equal(helper._rigScreens.segs[0].child, fingerFK);
  assert.equal(helper._rigScreens?.joints?.length, 7, 'todos los puntos IK + FK deben proyectarse');
  assert.ok(drawnFills.includes('#38bdf8') && drawnFills.includes('#f97316') && drawnFills.includes('#ef4444'));

  // 5. GizmoTransform: arrastrar muñeca IK mueve upper+mid+end y registra historia undo/redo multi-hueso
  const gCtx = {
    setTransform: noop, clearRect: noop, save: noop, restore: noop,
    beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop,
    fill: noop, stroke: noop, arc: noop, setLineDash: noop,
    fillRect: noop, measureText: () => ({ width: 20 }), fillText: noop,
  };
  const gizmoOverlay = { width: 400, height: 400, style: {}, getContext: () => gCtx };
  const hm = new HistoryManager({ scene });
  const gizmo = new GizmoBase(viewCam, fakeDom, { overlay: gizmoOverlay, scene, history: hm });
  gizmo.setMode('translate');
  gizmo.attach(wristL);
  const F = gizmo._frame();
  const r0 = gizmo._ray(200, 200);
  const d = beginDrag(gizmo, 'x', F, r0, 200, 200, { pointerId: 1, clientX: 200, clientY: 200, shiftKey: false });
  assert.ok(d);
  assert.equal(d.ikMatch?.role, 'effector');
  assert.equal(d.st.length, 3);
  gizmo.drag = d;
  d.moved = true;

  const wristPreDrag = wristL.getWorldPosition(new Vec3()).clone();
  const shoulderPreQuat = shoulderL.quaternion.clone();
  assert.equal(updateDrag(gizmo, d, gizmo._ray(260, 175), 260, 175), true);
  gizmo._up({ pointerId: 1, clientX: 260, clientY: 175, pointerType: 'mouse' });

  const wristPostDrag = wristL.getWorldPosition(new Vec3()).clone();
  assert.ok(wristPostDrag.distanceTo(wristPreDrag) > 0.05, 'el gizmo IK debe desplazar el efector');
  assert.ok(Math.abs(shoulderL.quaternion.dot(shoulderPreQuat)) < 0.9999, 'el gizmo IK debe rotar el hombro superior');
  assert.equal(hm.undoLength, 1);

  hm.undo();
  skinned.updateMatrixWorld(true, true);
  assert.ok(wristL.getWorldPosition(new Vec3()).distanceTo(wristPreDrag) < 1e-3, 'undo debe restaurar la cadena IK');
  hm.redo();
  skinned.updateMatrixWorld(true, true);
  assert.ok(wristL.getWorldPosition(new Vec3()).distanceTo(wristPostDrag) < 1e-3, 'redo debe reaplicar la pose IK');
  gizmo.dispose();

  // 6. cloneSkinned y serialización de proyecto preservan rig IK e ikMeta
  const cloned = cloneSkinned(skinned);
  assert.equal(hasAnyIkRig(cloned), true);
  assert.equal(cloned.userData.ikRig.chains.length, 1);
  assert.notEqual(cloned.userData.ikRig.chains[0].end, wristL, 'cloneSkinned debe remapear los huesos de la cadena IK');
  assert.equal(cloned.userData.ikRig.chains[0].end.name, 'Muñeca_L');

  const sceneData = serializeStudioScene({
    viewport: {
      scene,
      camera: viewCam,
      perspCam: viewCam,
      controls: { target: { x: 0, y: 0, z: 0 } },
      orthoHalfH: 5.5,
    },
    sceneStore: {
      userObjects: [skinned],
      spinObjects: new Set(),
      objectCounter: 1,
      folderCounter: 0,
      cameraCounter: 0,
      lightCounter: 0,
      grid: { visible: true },
      floor: { visible: true },
      animations: [],
    },
    lighting: { fogColorHex: '#000000', fogEnabled: false, fogFar: 38, neutralMode: true },
    cameraView: { activeSceneCam: null },
    timeline: null,
    getCameraMeta: null,
  });

  const sceneRestored = new Scene();
  const storeRestored = {
    userObjects: [],
    spinObjects: new Set(),
    objectCounter: 0,
    folderCounter: 0,
    cameraCounter: 0,
    lightCounter: 0,
    grid: { visible: true },
    floor: { visible: true },
    animations: [],
  };
  await restoreProjectSceneData(sceneData, {
    viewport: {
      scene: sceneRestored,
      perspCam: viewCam,
      orthoCam: null,
      camera: viewCam,
      controls: { camera: viewCam, target: { set() {} }, syncFromCamera() {} },
    },
    sceneStore: storeRestored,
    lighting: { fogColorHex: '#000000', fogEnabled: false, fogFar: 38, neutralMode: true },
    cameraView: {},
    timeline: null,
  });

  const loadedSkinned = storeRestored.userObjects[0];
  assert.equal(hasAnyIkRig(loadedSkinned), true);
  const loadedWrist = loadedSkinned.skeleton.bones.find((b) => b.name === 'Muñeca_L');
  assert.ok(loadedWrist && isIkBone(loadedWrist));
  const loadedCfg = findIkConfigForBone(loadedWrist, sceneRestored);
  assert.ok(loadedCfg && loadedCfg.role === 'effector');
  assert.equal(
    solveTwoBoneChain(loadedCfg.chain, new Vec3(-0.3, 0.3, 0.2), loadedCfg.root, { keepEndWorldRot: true, refreshSkin: true }),
    true
  );
});

test('Plantilla de proyecto nuevo "rig" genera modelo humanoide IK listo para posar y restaurar', async () => {
  const { Rigger, hasAnyIkRig, findIkConfigForBone, solveTwoBoneChain, isIkBone } = await loadRigging();
  const { createBlankProjectSceneData, restoreProjectSceneData } = await import('../editor/projectSerializer.js');

  const directModel = Rigger.createSampleIkModel();
  assert.equal(directModel.isSkinnedMesh, true);
  assert.equal(directModel.skeleton.bones.length, 16);
  assert.equal(hasAnyIkRig(directModel), true);
  assert.equal(directModel.userData.ikRig.chains.length, 4);
  assert.equal(directModel.userData.ikRig.markers.length, 16);

  const sw = directModel.geometry.attributes.skinWeight.array;
  const vCount = directModel.geometry.attributes.position.count;
  assert.ok(vCount > 400, 'el modelo humanoide IK debe tener malla articulada suficiente');
  for (let v = 0; v < vCount; v++) {
    const sum = sw[v * 4] + sw[v * 4 + 1] + sw[v * 4 + 2] + sw[v * 4 + 3];
    assert.ok(Math.abs(sum - 1) < 1e-4, `peso normalizado en vértice ${v} = ${sum}`);
  }

  const tplData = createBlankProjectSceneData('rig');
  const scene = new Scene();
  const cam = new PerspectiveCamera(50, 16 / 9, 0.05, 800);
  const store = {
    userObjects: [],
    spinObjects: new Set(),
    objectCounter: 0,
    folderCounter: 0,
    cameraCounter: 0,
    lightCounter: 0,
    grid: { visible: true },
    floor: { visible: true },
    animations: [],
  };

  await restoreProjectSceneData(tplData, {
    viewport: {
      scene,
      perspCam: cam,
      orthoCam: null,
      camera: cam,
      controls: { camera: cam, target: { set() {} }, syncFromCamera() {} },
    },
    sceneStore: store,
    lighting: { fogColorHex: '#000000', fogEnabled: false, fogFar: 38, neutralMode: true },
    cameraView: {},
    timeline: null,
  });

  const restored = store.userObjects[0];
  assert.ok(restored && restored.isSkinnedMesh);
  assert.equal(restored.name, 'Personaje IK');
  assert.equal(hasAnyIkRig(restored), true);
  assert.equal(restored.userData.ikRig.chains.length, 4);

  const wristR = restored.skeleton.bones.find((b) => b.name === 'Muñeca_R');
  const footL = restored.skeleton.bones.find((b) => b.name === 'Pie_L');
  assert.ok(wristR && isIkBone(wristR));
  assert.ok(footL && isIkBone(footL));

  const wristCfg = findIkConfigForBone(wristR, scene);
  const footCfg = findIkConfigForBone(footL, scene);
  assert.equal(wristCfg?.role, 'effector');
  assert.equal(footCfg?.role, 'effector');

  const handTarget = new Vec3(0.55, 1.35, 0.35);
  assert.equal(solveTwoBoneChain(wristCfg.chain, handTarget, wristCfg.root, { keepEndWorldRot: true, refreshSkin: true }), true);
  restored.updateMatrixWorld(true, true);
  assert.ok(wristR.getWorldPosition(new Vec3()).distanceTo(handTarget) < 1e-2);

  const footTarget = new Vec3(-0.18, 0.42, 0.28);
  assert.equal(solveTwoBoneChain(footCfg.chain, footTarget, footCfg.root, { keepEndWorldRot: true, refreshSkin: true }), true);
  restored.updateMatrixWorld(true, true);
  assert.ok(footL.getWorldPosition(new Vec3()).distanceTo(footTarget) < 1e-2);
});

test('OrbitControls emite start/end en interacción real, preserva roll/pose animada y soporta cámaras con padre', () => {
  const listeners = new Map();
  const fakeDom = {
    style: {},
    clientHeight: 600,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener() {},
  };

  const scene = new Scene();
  const rigRoot = new Object3D();
  rigRoot.name = 'DollyRig';
  rigRoot.position.set(2, 0, 0);
  rigRoot.rotation.y = Math.PI * 0.5;
  scene.add(rigRoot);

  const cam = new PerspectiveCamera(50, 16 / 9, 0.1, 200);
  cam.position.set(0, 1, 5);
  cam.rotation.set(-0.15, 0.25, 0.45); // Incluye roll Z
  rigRoot.add(cam);
  scene.updateMatrixWorld(true);

  const ctrl = new OrbitControls(cam, fakeDom);
  let startCount = 0;
  let endCount = 0;
  ctrl.on('start', () => { startCount += 1; });
  ctrl.on('end', () => { endCount += 1; });

  const qBefore = cam.quaternion.clone();
  const pBefore = cam.position.clone();
  ctrl.syncTargetFromCamera(6, { preservePose: true });
  const changed = ctrl.update();
  assert.equal(changed, false, 'update() sin cambios no debe alterar ni emitir change');
  assert.ok(Math.abs(Math.abs(cam.quaternion.dot(qBefore)) - 1) < 1e-6, 'roll Z y rotación deben mantenerse intactos');
  assert.ok(cam.position.distanceTo(pBefore) < 1e-6);

  // Tap sin movimiento no emite start ni end
  ctrl._onDown({ pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100 });
  ctrl._onUp({ pointerId: 1 });
  assert.equal(startCount, 0);
  assert.equal(endCount, 0);

  // Arrastre real emite start una vez y end al soltar
  ctrl._onDown({ pointerId: 2, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100 });
  ctrl._onMove({ pointerId: 2, pointerType: 'mouse', clientX: 140, clientY: 115, shiftKey: false });
  ctrl._onMove({ pointerId: 2, pointerType: 'mouse', clientX: 170, clientY: 120, shiftKey: false });
  assert.equal(startCount, 1);
  assert.equal(endCount, 0);
  ctrl._onUp({ pointerId: 2 });
  assert.equal(endCount, 1);

  // Rueda emite start y end y actualiza el zoom
  ctrl._onWheel({ deltaY: -120, deltaMode: 0, preventDefault() {} });
  assert.equal(startCount, 2);
  assert.equal(endCount, 2);
});

test('Animación de cámara: auto-keyframe FOV/pose, helper, vista de cámara y guardado en proyecto', async () => {
  const { AnimationTimeline } = await loadAnimation();
  const { serializeStudioScene, restoreProjectSceneData } = await import('../editor/projectSerializer.js');
  const storeMod = await import('../editor/store.js');
  const camViewMod = await import('../editor/cameraView.js');
  const animCtrl = await import('../editor/animationController.js');
  const { history } = await import('../editor/history.js');

  const scene = new Scene();
  const viewCam = new PerspectiveCamera(50, 16 / 9, 0.05, 800);
  const sceneCam = new PerspectiveCamera(45, 16 / 9, 0.1, 300);
  sceneCam.name = 'CamAnimada';
  sceneCam.position.set(0, 2, 8);
  sceneCam.rotation.set(0, 0, 0.2);
  const helper = new CameraHelper(sceneCam);
  sceneCam.add(helper);
  scene.add(sceneCam);

  // 1. AnimationTimeline.recordAutoKeyframe usa position, quaternion y fov para cámaras
  const tl = new AnimationTimeline();
  tl.autoKeyframe = true;
  const beforeSnap = HistoryManager.snapshotTransform(sceneCam);
  sceneCam.position.set(3, 4, 6);
  sceneCam.rotation.set(-0.2, 0.4, 0.5);
  sceneCam.fov = 65;
  const afterSnap = HistoryManager.snapshotTransform(sceneCam);

  const recRes = tl.recordAutoKeyframe([sceneCam], { beforeList: [beforeSnap], afterList: [afterSnap], time: 1.0 });
  assert.equal(recRes.length, 1);
  assert.deepEqual(recRes[0].properties, ['position', 'quaternion', 'fov']);
  assert.equal(recRes[0].clip.tracks.some((tr) => tr.name.endsWith('.scale')), false);

  // Keyframe inicial en 0s con otro FOV y posición
  sceneCam.position.set(0, 2, 8);
  sceneCam.rotation.set(0, 0, 0);
  sceneCam.fov = 35;
  tl.insertKeyframe(sceneCam, 0, { properties: ['position', 'quaternion', 'fov'] });

  // Evaluar en 0.5s debe interpolar posición, rotación y FOV (y actualizar helper)
  const projSpyBefore = helper.linesMesh.geometry.attributes.position.array.slice();
  tl.evaluateAt(0.5, [sceneCam], scene);
  assert.ok(Math.abs(sceneCam.position.x - 1.5) < 1e-4);
  assert.ok(Math.abs(sceneCam.fov - 50) < 1e-3);
  const projSpyAfter = helper.linesMesh.geometry.attributes.position.array;
  const helperUpdated = projSpyBefore.some((v, i) => Math.abs(v - projSpyAfter[i]) > 1e-5);
  assert.equal(helperUpdated, true, 'CameraHelper debe actualizar su frustum al animar fov');

  // 2. Ida y vuelta .made3d preserva cámara y sus pistas animadas (incluyendo fov)
  const serialized = serializeStudioScene({
    viewport: { scene, perspCam: viewCam, orthoHalfH: 5.5 },
    sceneStore: {
      userObjects: [sceneCam],
      spinObjects: new Set(),
      objectCounter: 0,
      folderCounter: 0,
      cameraCounter: 1,
      lightCounter: 0,
      grid: { visible: true },
      floor: { visible: true },
      animations: [recRes[0].clip],
    },
    lighting: { fogColorHex: '#000000', fogEnabled: false, fogFar: 38, neutralMode: true },
    cameraView: { activeSceneCam: null },
    timeline: tl,
    getCameraMeta: () => ({ showThirds: true, includeGrid: false }),
  });

  const restoredScene = new Scene();
  const restoredTl = new AnimationTimeline();
  const restoredStore = {
    userObjects: [],
    spinObjects: new Set(),
    objectCounter: 0,
    folderCounter: 0,
    cameraCounter: 0,
    lightCounter: 0,
    grid: { visible: true },
    floor: { visible: true },
    animations: [],
  };
  await restoreProjectSceneData(serialized, {
    viewport: {
      scene: restoredScene,
      perspCam: viewCam,
      orthoCam: null,
      camera: viewCam,
      controls: { camera: viewCam, target: { set() {} }, syncFromCamera() {} },
    },
    sceneStore: restoredStore,
    lighting: { fogColorHex: '#000000', fogEnabled: false, fogFar: 38, neutralMode: true },
    cameraView: {},
    timeline: restoredTl,
  });

  const restoredCam = restoredStore.userObjects[0];
  assert.ok(restoredCam && restoredCam.isCamera);
  assert.equal(restoredTl.allClips.length, 1);
  restoredTl.evaluateAt(1.0, restoredStore.userObjects, restoredScene);
  assert.ok(Math.abs(restoredCam.position.x - 3) < 1e-3);
  assert.ok(Math.abs(restoredCam.fov - 65) < 1e-2);

  // 3. Integración editor: OrbitControls dentro de vista cámara graba historial + auto-keyframe y keyframe manual funciona sin selección en outliner
  const prevScene = storeMod.viewport.scene;
  const prevCam = storeMod.viewport.camera;
  const prevPersp = storeMod.viewport.perspCam;
  const prevCtrl = storeMod.viewport.controls;
  const prevMode = storeMod.viewport.appMode;
  const prevUserObjs = storeMod.sceneStore.userObjects;
  const prevSelected = storeMod.sceneStore.selected;
  const prevSelectedList = storeMod.sceneStore.selectedList;
  const prevActiveSceneCam = storeMod.cameraView.activeSceneCam;
  const prevLocked = storeMod.cameraView.camViewLocked;
  const prevAutoKf = storeMod.timeline.autoKeyframe;
  const prevTlTime = storeMod.timeline.currentTime;

  const fakeDom = {
    style: {},
    clientHeight: 500,
    addEventListener() {},
    removeEventListener() {},
  };
  const liveCam = new PerspectiveCamera(48, 16 / 9, 0.1, 200);
  liveCam.name = 'CamActiva';
  liveCam.position.set(0, 2, 6);
  liveCam.rotation.set(0, 0, 0.3);
  const liveScene = new Scene();
  liveScene.add(liveCam);
  const liveCtrl = new OrbitControls(liveCam, fakeDom);
  liveCtrl.enableDamping = false;
  liveCtrl.syncTargetFromCamera(6, { preservePose: true });

  try {
    history.clear();
    storeMod.timeline.clearAllClips();
    storeMod.viewport.scene = liveScene;
    storeMod.viewport.camera = viewCam;
    storeMod.viewport.perspCam = viewCam;
    storeMod.viewport.controls = liveCtrl;
    storeMod.viewport.appMode = 'animacion';
    storeMod.sceneStore.userObjects = [liveCam];
    storeMod.sceneStore.selected = null; // Nada seleccionado en outliner, pero estamos dentro de vista cámara
    storeMod.sceneStore.selectedList = [];
    storeMod.cameraView.activeSceneCam = liveCam;
    storeMod.cameraView.camViewLocked = false;
    storeMod.timeline.autoKeyframe = true;
    storeMod.timeline.currentTime = 0;

    camViewMod.bindCameraViewControls(liveCtrl);
    // Keyframe manual en 0s usando fallback a activeSceneCam
    animCtrl.toggleKeyframeAtCurrentTime();
    let clip = animCtrl.getActiveClipForObject(liveCam);
    assert.ok(clip, 'toggleKeyframeAtCurrentTime debe crear clip para activeSceneCam aunque no esté seleccionada');
    assert.ok(clip.tracks.some((tr) => tr.name.endsWith('.fov')), 'keyframe de cámara debe incluir pista fov');

    // Mover timeline a 1.0s y orbitar cámara dentro de Vista Cámara
    animCtrl.setTimelineTime(1.0);
    liveCtrl._onDown({ pointerId: 5, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100 });
    liveCtrl._onMove({ pointerId: 5, pointerType: 'mouse', clientX: 190, clientY: 130, shiftKey: false });
    liveCtrl.update();
    liveCtrl._onUp({ pointerId: 5 });

    assert.ok(history.canUndo, 'arrastrar en Vista Cámara debe registrar historial Undo');
    assert.ok(clip.getKeyframeTimes().some((t) => Math.abs(t - 1.0) < 1e-3), 'arrastrar en Vista Cámara con Auto-KF debe grabar keyframe en 1.0s');

    // Deshacer debe restaurar la pose anterior de la cámara sin perder consistencia de OrbitControls
    const posMoved = liveCam.position.clone();
    history.undo();
    assert.ok(liveCam.position.distanceTo(posMoved) > 1e-3, 'Undo debe revertir movimiento realizado dentro de Vista Cámara');
  } finally {
    history.clear();
    storeMod.timeline.clearAllClips();
    storeMod.viewport.scene = prevScene;
    storeMod.viewport.camera = prevCam;
    storeMod.viewport.perspCam = prevPersp;
    storeMod.viewport.controls = prevCtrl;
    storeMod.viewport.appMode = prevMode;
    storeMod.sceneStore.userObjects = prevUserObjs;
    storeMod.sceneStore.selected = prevSelected;
    storeMod.sceneStore.selectedList = prevSelectedList;
    storeMod.cameraView.activeSceneCam = prevActiveSceneCam;
    storeMod.cameraView.camViewLocked = prevLocked;
    storeMod.timeline.autoKeyframe = prevAutoKf;
    storeMod.timeline.currentTime = prevTlTime;
  }
});

test('Mejoras de rigging: IK invariante a escala + Soft-IK, pesos sin fuga lateral y arrastre directo de articulaciones', async () => {
  const {
    Rigger,
    Bone,
    SkinnedMesh,
    Skeleton,
    computeAutoSkinWeights,
    createTwoBoneChainData,
    solveTwoBoneChain,
  } = await loadRigging();

  // 1) IK invariante a escala del personaje + curva suave Soft-IK en extensión máxima
  const ikRoot = new Object3D();
  const bUp = new Bone();
  bUp.position.set(0, 1, 0);
  const bMid = new Bone();
  bMid.position.set(0, -0.5, 0);
  const bEnd = new Bone();
  bEnd.position.set(0, -0.5, 0);
  ikRoot.add(bUp);
  bUp.add(bMid);
  bMid.add(bEnd);
  ikRoot.updateMatrixWorld(true, true);

  const chain = createTwoBoneChainData('arm_L', bUp, bMid, bEnd, ikRoot, { defaultPoleZ: -1 });
  assert.ok(Math.abs(chain.bindScale - 1) < 1e-6);

  // Escalar el modelo x2.5 después de crear el rig IK
  ikRoot.scale.set(2.5, 2.5, 2.5);
  ikRoot.updateMatrixWorld(true, true);
  const scaledReachTarget = new Vec3(0, 1.0, -1.6); // dentro del alcance escalado (2.5 * 1.0 = 2.5)
  assert.equal(solveTwoBoneChain(chain, scaledReachTarget, ikRoot, { keepEndWorldRot: true, refreshSkin: false }), true);
  ikRoot.updateMatrixWorld(true, true);
  assert.ok(
    bEnd.getWorldPosition(new Vec3()).distanceTo(scaledReachTarget) < 1e-3,
    'solveTwoBoneChain debe mantener exactitud tras escalar el modelo'
  );

  // Soft-IK evita bloqueo recto al estirar más allá del alcance
  const farTarget = new Vec3(0, -4.0, 0);
  solveTwoBoneChain(chain, farTarget, ikRoot, { keepEndWorldRot: true, refreshSkin: false });
  ikRoot.updateMatrixWorld(true, true);
  const softDist = bUp.getWorldPosition(new Vec3()).distanceTo(bEnd.getWorldPosition(new Vec3()));
  assert.ok(softDist < (chain.len1 + chain.len2) * 2.5 * 0.9995 && softDist > (chain.len1 + chain.len2) * 2.5 * 0.975);

  // 2) computeAutoSkinWeights con afinidad jerárquica/lateral evita fugas entre pierna izquierda y derecha
  const geo = new BoxGeometry(0.42, 1.2, 0.2, 4, 8, 2);
  const pelvis = new Bone();
  pelvis.name = 'Pelvis';
  pelvis.position.set(0, 0.5, 0);
  const legL = new Bone();
  legL.name = 'Muslo_L';
  legL.position.set(-0.14, -0.1, 0);
  const footL = new Bone();
  footL.name = 'Pie_L';
  footL.position.set(0, -0.8, 0);
  const legR = new Bone();
  legR.name = 'Muslo_R';
  legR.position.set(0.14, -0.1, 0);
  const footR = new Bone();
  footR.name = 'Pie_R';
  footR.position.set(0, -0.8, 0);
  pelvis.add(legL);
  legL.add(footL);
  pelvis.add(legR);
  legR.add(footR);

  const skMesh = new SkinnedMesh(geo, new StandardMaterial());
  skMesh.add(pelvis);
  skMesh.updateMatrixWorld(true, true);
  const bones = [pelvis, legL, footL, legR, footR];
  const { skinIndex, skinWeight } = computeAutoSkinWeights(geo, skMesh.matrixWorld, bones);

  const pos = geo.attributes.position.array;
  let checkedLeftLeg = 0;
  for (let v = 0; v < geo.attributes.position.count; v++) {
    const x = pos[v * 3];
    const y = pos[v * 3 + 1];
    if (x <= -0.14 && y <= -0.2) {
      let wRight = 0;
      for (let j = 0; j < 4; j++) {
        const bi = Math.round(skinIndex[v * 4 + j]);
        if (bi === 3 || bi === 4) wRight += skinWeight[v * 4 + j];
      }
      assert.ok(wRight < 0.05, `vértice izquierdo (${x.toFixed(2)}, ${y.toFixed(2)}) no debe heredar peso derecho (${wRight})`);
      checkedLeftLeg++;
    }
  }
  assert.ok(checkedLeftLeg > 0);

  // 3) Arrastre directo de articulaciones existentes en modo boneTool (con espejo y Undo/Redo)
  const rigRoot = new Object3D();
  const rootMesh = new Mesh(new BoxGeometry(2, 2, 2), new StandardMaterial());
  rigRoot.add(rootMesh);
  const jL = new Bone();
  jL.name = 'Hombro_L';
  jL.position.set(-0.4, 0.3, 0);
  const jChild = new Bone();
  jChild.name = 'Codo_L';
  jChild.position.set(-0.3, -0.4, 0);
  jL.add(jChild);
  const jR = new Bone();
  jR.name = 'Hombro_R';
  jR.position.set(0.4, 0.3, 0);
  rigRoot.add(jL);
  rigRoot.add(jR);

  const rigScene = new Scene();
  rigScene.add(rigRoot);
  rigScene.updateMatrixWorld(true, true);

  const dragCam = new PerspectiveCamera(50, 1, 0.1, 100);
  dragCam.position.set(0, 0, 5);
  dragCam.lookAt(0, 0, 0);
  dragCam.updateMatrixWorld(true);
  dragCam.updateProjection();

  const jEp = Rigger.getScreenEndpoints([jL, jChild, jR], dragCam, 400, 400).find((e) => e.bone === jL);
  assert.ok(jEp);

  const listeners = new Map();
  const prevWin = globalThis.window;
  const fakeWin = {
    addEventListener(t, fn) {
      if (!listeners.has(t)) listeners.set(t, []);
      listeners.get(t).push(fn);
    },
    removeEventListener(t, fn) {
      const a = listeners.get(t);
      if (a) listeners.set(t, a.filter((x) => x !== fn));
    },
    dispatch(t, ev) {
      for (const fn of listeners.get(t) || []) fn(ev);
    },
  };
  const fakeDom = {
    clientWidth: 400,
    clientHeight: 400,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
    addEventListener(t, fn) { fakeWin.addEventListener(`dom:${t}`, fn); },
    removeEventListener(t, fn) { fakeWin.removeEventListener(`dom:${t}`, fn); },
  };
  const controls = { enabled: true, cancelPointer() {} };
  const cmds = [];
  globalThis.window = fakeWin;
  try {
    const rigger = new Rigger({ enabled: true, boneTool: true, mirror: true, magnet: false });
    rigger.attach({
      domElement: fakeDom,
      pointerDownTarget: fakeDom,
      camera: dragCam,
      controls,
      getControlsEnabled: () => true,
      getContext: () => Rigger.collectContext(rigRoot),
      getScene: () => rigScene,
      onHistoryCommand: (cmd) => cmds.push(cmd),
    });

    const childStart = jChild.getWorldPosition(new Vec3()).clone();
    const startPosL = jL.position.clone();
    const startPosR = jR.position.clone();

    fakeWin.dispatch('dom:pointerdown', {
      pointerId: 3,
      pointerType: 'mouse',
      button: 0,
      clientX: jEp.x,
      clientY: jEp.y,
      target: fakeDom,
    });
    assert.equal(controls.enabled, false);

    fakeWin.dispatch('pointermove', {
      pointerId: 3,
      pointerType: 'mouse',
      clientX: jEp.x - 40,
      clientY: jEp.y - 25,
    });
    fakeWin.dispatch('pointerup', {
      pointerId: 3,
      pointerType: 'mouse',
      clientX: jEp.x - 40,
      clientY: jEp.y - 25,
    });

    assert.equal(controls.enabled, true);
    assert.equal(cmds.length, 1);
    assert.equal(cmds[0].type, 'rigBoneMove');
    assert.ok(jL.position.distanceTo(startPosL) > 0.05, 'articulación debe desplazarse en el viewport');
    assert.ok(jR.position.distanceTo(startPosR) > 0.05, 'espejo derecho debe desplazarse simétricamente');
    assert.ok(
      jChild.getWorldPosition(new Vec3()).distanceTo(childStart) < 1e-3,
      'mover articulación padre no debe arrastrar las articulaciones hijas'
    );

    cmds[0].undo();
    assert.ok(jL.position.distanceTo(startPosL) < 1e-5);
    assert.ok(jR.position.distanceTo(startPosR) < 1e-5);

    cmds[0].redo();
    assert.ok(jL.position.distanceTo(startPosL) > 0.05);
    rigger.detach();
  } finally {
    globalThis.window = prevWin;
  }
});

test('SkeletonHelper preserva _rigCache en setTarget repetido, precalcula niveles y agrupa draw2D en lotes', async () => {
  const { Bone, Skeleton, SkinnedMesh, SkeletonHelper } = await loadRigging();

  const root = new Object3D();
  const rootBone = new Bone();
  rootBone.name = 'Root';
  rootBone.length = 1;
  const childBone = new Bone();
  childBone.name = 'Spine';
  childBone.position.set(0, 1, 0);
  childBone.length = 1;
  const tipBone = new Bone();
  tipBone.name = 'Head';
  tipBone.position.set(0, 1, 0);
  tipBone.length = 0.8;
  rootBone.add(childBone);
  childBone.add(tipBone);
  root.add(rootBone);

  const geo = new Geometry();
  geo.setAttribute('position', new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3);
  geo.setAttribute('skinIndex', new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 4);
  geo.setAttribute('skinWeight', new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4);
  const sk = new Skeleton([rootBone, childBone, tipBone]);
  const mesh = new SkinnedMesh(geo, new StandardMaterial({ color: 0xffffff }));
  mesh.bind(sk);
  root.add(mesh);
  root.updateMatrixWorld(true);

  const helper = new SkeletonHelper(root);
  const initialCache = helper._rigCache;
  assert.ok(initialCache);
  assert.equal(initialCache.bones.length, 3);
  assert.equal(initialCache.levelMap.get(rootBone), 0);
  assert.equal(initialCache.levelMap.get(childBone), 1);
  assert.equal(initialCache.levelMap.get(tipBone), 2);

  // Llamadas repetidas por cuadro desde GizmoRenderer2D.draw2D no deben reconstruir _rigCache
  helper.setTarget(root);
  assert.equal(helper._rigCache, initialCache);
  helper.setTarget([root, mesh]);
  const multiCache = helper._rigCache;
  assert.notEqual(multiCache, initialCache);
  helper.setTarget([root, mesh]);
  assert.equal(helper._rigCache, multiCache, 'Array con mismos elementos debe reutilizar _rigCache');

  // invalidateRig sí debe limpiar la caché
  helper.invalidateRig();
  assert.equal(helper._rigCache, null);

  // draw2D debe agrupar segmentos y articulaciones normales en pocos flush de beginPath
  const cam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
  cam.position.set(0, 1.5, 6);
  cam.lookAt(0, 1, 0);
  cam.updateMatrixWorld();
  cam.updateViewMatrix();

  let beginCount = 0;
  let fillCount = 0;
  let strokeCount = 0;
  const noop = () => {};
  const mockCtx = {
    save: noop,
    restore: noop,
    setLineDash: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    beginPath() { beginCount++; },
    fill() { fillCount++; },
    stroke() { strokeCount++; },
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    shadowBlur: 0,
  };

  assert.equal(helper.draw2D(mockCtx, cam, 800, 450), true);
  assert.ok(beginCount <= 6, `Se esperaba dibujo agrupado en pocos lotes, pero hubo ${beginCount} beginPath`);
  assert.ok(fillCount >= 3 && strokeCount >= 3);
  assert.equal(helper._rigScreens.joints.length, 3);
  assert.equal(helper._rigScreens.segs.length, 3);
  assert.equal(helper._rigScreens.tails.length, 1);

  const jointHit = helper.pickScreen(helper._rigScreens.joints[2].x, helper._rigScreens.joints[2].y, false);
  assert.ok(jointHit && jointHit.bone === tipBone);
  assert.equal(jointHit.level, 2);
});

test('SkinnedMesh.raycast reutiliza vertices deformados cuando las matrices de huesos no cambian y recalcula al mover huesos', async () => {
  const { Bone, Skeleton, SkinnedMesh } = await loadRigging();

  const tri = new Geometry();
  tri.setAttribute('position', new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]), 3);
  tri.setAttribute('normal', new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3);
  tri.setAttribute('skinIndex', new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 4);
  tri.setAttribute('skinWeight', new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4);
  const b = new Bone();
  const sk = new Skeleton([b]);
  const sm = new SkinnedMesh(tri, new StandardMaterial({ color: 0xffffff }));
  sm.add(b);
  sm.bind(sk);
  sm.updateWorldMatrix(true, true);

  let skinCalls = 0;
  const origCompute = sm.computeSkinnedWorld.bind(sm);
  sm.computeSkinnedWorld = (out, count) => {
    skinCalls++;
    return origCompute(out, count);
  };

  const rc = new Raycaster();
  rc.ray.origin.set(0, 0, 5);
  rc.ray.direction.set(0, 0, -1);

  const h1 = [];
  sm.raycast(rc, h1);
  assert.equal(h1.length, 1);
  assert.equal(skinCalls, 1);

  // Segundo tap con la misma pose: sk.update() interno no debe disparar de nuevo computeSkinnedWorld
  const h2 = [];
  sm.raycast(rc, h2);
  assert.equal(h2.length, 1);
  assert.equal(skinCalls, 1);

  // Al mover el hueso sí debe recalcular y detectar el impacto en la nueva posición
  b.position.set(10, 0, 0);
  const h3 = [];
  sm.raycast(rc, h3);
  assert.equal(h3.length, 0);

  rc.ray.origin.set(10, 0, 5);
  const h4 = [];
  sm.raycast(rc, h4);
  assert.equal(h4.length, 1);
  assert.equal(skinCalls, 2);
});

test('GizmoRenderer2D oculta el rigging de modelos no seleccionados y conserva visibles solo los huesos sueltos sin SkinnedMesh', async () => {
  const { Bone, Skeleton, SkinnedMesh } = await loadRigging();

  function makeSkinnedRig(name) {
    const geo = new BoxGeometry(0.5, 0.5, 0.5);
    const vCount = geo.attributes.position.count;
    const si = new Float32Array(vCount * 4);
    const sw = new Float32Array(vCount * 4);
    for (let i = 0; i < vCount; i++) sw[i * 4] = 1;
    geo.setAttribute('skinIndex', si, 4);
    geo.setAttribute('skinWeight', sw, 4);
    const rootBone = new Bone();
    rootBone.name = `${name}_Root`;
    const childBone = new Bone();
    childBone.name = `${name}_Child`;
    childBone.position.set(0, 1, 0);
    rootBone.add(childBone);
    const skinned = new SkinnedMesh(geo, new StandardMaterial({ color: 0xffffff }));
    skinned.name = `${name}_Mesh`;
    skinned.bind(new Skeleton([rootBone, childBone]));
    return { rootBone, childBone, skinned };
  }

  const scene = new Scene();
  const rigA = makeSkinnedRig('A');
  const groupA = new Object3D();
  groupA.name = 'ModelA';
  groupA.add(rigA.skinned, rigA.rootBone);
  scene.add(groupA);

  // Modelo B con huesos como hermanos directos en escena (como al importar/fijar rig)
  const rigB = makeSkinnedRig('B');
  scene.add(rigB.skinned, rigB.rootBone);
  scene.updateMatrixWorld(true, true);

  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(0, 1, 6);
  cam.lookAt(0, 0.5, 0);
  cam.updateMatrixWorld();
  cam.updateViewMatrix();
  cam.updateProjection();

  const noop = () => {};
  let drawnArcs = 0;
  const fakeCtx = {
    setTransform: noop, clearRect: noop, save: noop, restore: noop,
    beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop,
    fill: noop, stroke: noop, arc: () => { drawnArcs++; }, setLineDash: noop,
    fillRect: noop, measureText: () => ({ width: 20 }), fillText: noop, roundRect: noop,
  };
  const fakeDom = {
    clientWidth: 400, clientHeight: 400, style: {},
    addEventListener: noop, removeEventListener: noop,
    setPointerCapture: noop, releasePointerCapture: noop,
    hasPointerCapture: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
  };
  const fakeOverlay = { width: 400, height: 400, style: {}, getContext: () => fakeCtx };
  const gizmo = new GizmoMade3d(cam, fakeDom, { overlay: fakeOverlay, selectionRoot: scene });

  // 1) Sin selección: NO debe dibujarse ni el rigging del grupo A ni el de B
  gizmo.detach();
  drawnArcs = 0;
  gizmo._draw2D(true);
  assert.equal(drawnArcs, 0, 'sin modelo seleccionado no debe dibujarse ningún rigging');
  assert.equal(gizmo._getRigHelper().bones.length, 0);

  // 2) Seleccionando ModelA: SOLO debe dibujarse el rigging de A, no el de B
  gizmo.attach(groupA);
  drawnArcs = 0;
  gizmo._draw2D(true);
  const rigBonesA = gizmo._getRigHelper().bones;
  assert.equal(rigBonesA.includes(rigA.rootBone), true);
  assert.equal(rigBonesA.includes(rigA.childBone), true);
  assert.equal(rigBonesA.includes(rigB.rootBone), false, 'el rig del modelo B no debe aparecer al seleccionar A');
  assert.equal(rigBonesA.includes(rigB.childBone), false);

  // 3) Al deseleccionar ModelA: vuelve a ocultarse por completo
  gizmo.detach();
  drawnArcs = 0;
  gizmo._draw2D(true);
  assert.equal(drawnArcs, 0, 'al deseleccionar debe ocultarse el rigging');
  assert.equal(gizmo._getRigHelper().bones.length, 0);

  // 4) Un hueso suelto real en la raíz sin SkinnedMesh asociado sigue siendo visible
  const looseBone = new Bone();
  looseBone.name = 'LooseBone';
  scene.add(looseBone);
  scene.updateMatrixWorld(true, true);
  drawnArcs = 0;
  gizmo._draw2D(true);
  assert.ok(gizmo._getRigHelper().bones.includes(looseBone), 'hueso suelto real sin malla debe seguir visible');
  assert.equal(gizmo._getRigHelper().bones.includes(rigA.rootBone), false);
  assert.equal(gizmo._getRigHelper().bones.includes(rigB.rootBone), false);
  gizmo.dispose();
});

test('IK profesional: formas estilo Blender, columna sin estiramiento, pelvis con pies anclados, arrastre de hombro y pesos aislados', async () => {
  const {
    Rigger,
    Bone,
    Skeleton,
    SkinnedMesh,
    SkeletonHelper,
    computeAutoSkinWeights,
    solvePelvisMove,
    solveSpineBendTarget,
    findIkBodyControlContext,
    IK_TEMPLATE_JOINTS,
    solveTwoBoneChain,
  } = await loadRigging();

  assert.equal(IK_TEMPLATE_JOINTS.length, 16);
  const model = Rigger.createSampleIkModel();
  const scene = new Scene();
  scene.add(model);
  scene.updateMatrixWorld(true, true);

  const byName = new Map(model.skeleton.bones.map((b) => [b.name, b]));
  const pelvis = byName.get('Pelvis');
  const spine = byName.get('Espalda');
  const chest = byName.get('Pecho');
  const head = byName.get('Cabeza');
  const shoulderL = byName.get('Hombro_L');
  const elbowL = byName.get('Codo_L');
  const wristL = byName.get('Muñeca_L');
  const hipL = byName.get('Cadera_L');
  const kneeL = byName.get('Rodilla_L');
  const footL = byName.get('Pie_L');
  const footR = byName.get('Pie_R');
  assert.ok(pelvis && spine && chest && head && shoulderL && elbowL && wristL && hipL && kneeL && footL && footR);

  // 1. SkeletonHelper: formas de control IK, guías de columna, líneas de relación y pole targets seleccionables
  const helper = new SkeletonHelper(model);
  helper.update(scene);
  assert.ok(helper.linesMesh.geometry.attributes.position.count > 40, 'helper 3D debe emitir formas y líneas de control IK');

  const noop = () => {};
  let dashUsed = false;
  const fakeCtx = {
    setTransform: noop, clearRect: noop, save: noop, restore: noop,
    beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop,
    fill: noop, stroke: noop, arc: noop,
    setLineDash(arr) { if (Array.isArray(arr) && arr.length > 0) dashUsed = true; },
  };
  const viewCam = new PerspectiveCamera(45, 1, 0.1, 100);
  viewCam.position.set(0, 1.0, 5.0);
  viewCam.lookAt(0, 0.9, 0);
  viewCam.updateMatrixWorld();
  viewCam.updateProjection();

  helper.draw2D(fakeCtx, viewCam, 600, 600, { sceneRoot: model });
  assert.equal(dashUsed, true, 'debe dibujar líneas discontinuas de relación IK');
  assert.ok((helper._rigScreens?.ikGuides?.length || 0) >= 10, 'debe generar guías estructurales IK');
  assert.ok((helper._rigScreens?.ikWidgets?.length || 0) >= 10, 'debe generar formas de control Blender-style');
  assert.equal(helper._rigScreens?.ikPoleTargets?.length, 4, 'deben proyectarse los 4 diamantes Pole Target (codos y rodillas)');
  assert.equal(helper._rigScreens?.segs?.length, 0, 'un rig puramente IK no debe mezclar rombos FK sucios');

  // pickScreen debe seleccionar el hueso mid cuando se pulsa su diamante Pole Target
  const elbowPole = helper._rigScreens.ikPoleTargets.find((p) => p.bone === elbowL);
  assert.ok(elbowPole);
  assert.ok(helper.pickScreen(elbowPole.x, elbowPole.y)?.bone === elbowL);

  // 2. Pelvis: bajar Pelvis mantiene los pies Pie_L/Pie_R anclados al suelo y dobla rodillas sin estirar piernas
  const pelvisCtx = findIkBodyControlContext(pelvis, scene);
  assert.equal(pelvisCtx?.type, 'pelvis');
  const footLStart = footL.getWorldPosition(new Vec3()).clone();
  const footRStart = footR.getWorldPosition(new Vec3()).clone();
  const kneeLStart = kneeL.getWorldPosition(new Vec3()).clone();
  const legUpperLen0 = hipL.getWorldPosition(new Vec3()).distanceTo(kneeLStart);
  const legLowerLen0 = kneeLStart.distanceTo(footLStart);

  const fakeDom = {
    clientWidth: 600, clientHeight: 600, style: {},
    addEventListener: noop, removeEventListener: noop,
    setPointerCapture: noop, releasePointerCapture: noop,
    hasPointerCapture: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 600 }),
  };
  const gizmoOverlay = { width: 600, height: 600, style: {}, getContext: () => ({ ...fakeCtx, fillRect: noop, measureText: () => ({ width: 20 }), fillText: noop }) };
  const hm = new HistoryManager({ scene });
  const gizmo = new GizmoBase(viewCam, fakeDom, { overlay: gizmoOverlay, scene, history: hm });

  gizmo.setMode('translate');
  gizmo.attach(pelvis);
  const pelvisStart = pelvis.getWorldPosition(new Vec3()).clone();
  const fPelvis = gizmo._frame();
  const dPelvis = beginDrag(gizmo, 'y', fPelvis, gizmo._ray(300, 300), 300, 300, { pointerId: 1, clientX: 300, clientY: 300, shiftKey: false });
  assert.ok(dPelvis && dPelvis.ikBodyCtx?.type === 'pelvis');
  assert.ok(dPelvis.st.length >= 7, 'arrastrar Pelvis debe guardar Pelvis + ambas piernas en Undo');
  gizmo.drag = dPelvis;
  dPelvis.moved = true;
  assert.equal(updateDrag(gizmo, dPelvis, gizmo._ray(300, 370), 300, 370), true);
  gizmo._up({ pointerId: 1, clientX: 300, clientY: 370, pointerType: 'mouse' });
  model.updateMatrixWorld(true, true);

  const pelvisMoved = pelvis.getWorldPosition(new Vec3());
  assert.ok(pelvisMoved.distanceTo(pelvisStart) > 0.05, 'Pelvis debe haberse desplazado');
  assert.ok(footL.getWorldPosition(new Vec3()).distanceTo(footLStart) < 0.035, 'Pie_L debe mantenerse anclado al bajar Pelvis');
  assert.ok(footR.getWorldPosition(new Vec3()).distanceTo(footRStart) < 0.035, 'Pie_R debe mantenerse anclado al bajar Pelvis');
  const legUpperLen1 = hipL.getWorldPosition(new Vec3()).distanceTo(kneeL.getWorldPosition(new Vec3()));
  const legLowerLen1 = kneeL.getWorldPosition(new Vec3()).distanceTo(footL.getWorldPosition(new Vec3()));
  assert.ok(Math.abs(legUpperLen1 - legUpperLen0) < 1e-3 && Math.abs(legLowerLen1 - legLowerLen0) < 1e-3, 'piernas no deben estirarse al mover Pelvis');

  hm.undo();
  model.updateMatrixWorld(true, true);
  assert.ok(pelvis.getWorldPosition(new Vec3()).distanceTo(pelvisStart) < 1e-3, 'Undo debe restaurar Pelvis y piernas');
  hm.redo();
  hm.undo();
  model.updateMatrixWorld(true, true);

  // 3. Columna natural sin estiramiento: arrastrar Cabeza/Pecho en Mover dobla Pelvis/Espalda/Pecho sin cambiar distancias
  const lenPelvisSpine = pelvis.getWorldPosition(new Vec3()).distanceTo(spine.getWorldPosition(new Vec3()));
  const lenSpineChest = spine.getWorldPosition(new Vec3()).distanceTo(chest.getWorldPosition(new Vec3()));
  const lenChestHead = chest.getWorldPosition(new Vec3()).distanceTo(head.getWorldPosition(new Vec3()));
  const spineQuatBefore = spine.quaternion.clone();
  const chestQuatBefore = chest.quaternion.clone();

  gizmo.attach(head);
  const headStart = head.getWorldPosition(new Vec3()).clone();
  const fHead = gizmo._frame();
  const dHead = beginDrag(gizmo, 'x', fHead, gizmo._ray(300, 140), 300, 140, { pointerId: 2, clientX: 300, clientY: 140, shiftKey: false });
  assert.ok(dHead && dHead.ikBodyCtx?.type === 'spine');
  gizmo.drag = dHead;
  dHead.moved = true;
  assert.equal(updateDrag(gizmo, dHead, gizmo._ray(390, 155), 390, 155), true);
  gizmo._up({ pointerId: 2, clientX: 390, clientY: 155, pointerType: 'mouse' });
  model.updateMatrixWorld(true, true);

  const headMoved = head.getWorldPosition(new Vec3());
  assert.ok(headMoved.distanceTo(headStart) > 0.05, 'Cabeza debe inclinarse al arrastrar');
  assert.ok(Math.abs(spine.quaternion.dot(spineQuatBefore)) < 0.9995, 'Espalda debe acompañar la curvatura');
  assert.ok(Math.abs(chest.quaternion.dot(chestQuatBefore)) < 0.9995, 'Pecho debe acompañar la curvatura');
  assert.ok(Math.abs(pelvis.getWorldPosition(new Vec3()).distanceTo(spine.getWorldPosition(new Vec3())) - lenPelvisSpine) < 1e-4, 'Pelvis->Espalda: 0% estiramiento');
  assert.ok(Math.abs(spine.getWorldPosition(new Vec3()).distanceTo(chest.getWorldPosition(new Vec3())) - lenSpineChest) < 1e-4, 'Espalda->Pecho: 0% estiramiento');
  assert.ok(Math.abs(chest.getWorldPosition(new Vec3()).distanceTo(head.getWorldPosition(new Vec3())) - lenChestHead) < 1e-4, 'Pecho->Cabeza: 0% estiramiento');

  hm.undo();
  model.updateMatrixWorld(true, true);
  assert.ok(head.getWorldPosition(new Vec3()).distanceTo(headStart) < 1e-3, 'Undo debe restaurar toda la columna');

  // 4. Rotar Pecho acopla suavemente a Espalda y Undo lo revierte
  gizmo.setMode('rotate');
  gizmo.attach(chest);
  const fRot = gizmo._frame();
  const dRot = beginDrag(gizmo, 'x', fRot, gizmo._ray(300, 180), 300, 180, { pointerId: 3, clientX: 300, clientY: 180, shiftKey: false });
  assert.ok(dRot && dRot.ikChestCouple);
  gizmo.drag = dRot;
  dRot.moved = true;
  updateDrag(gizmo, dRot, gizmo._ray(340, 220), 340, 220);
  gizmo._up({ pointerId: 3, clientX: 340, clientY: 220, pointerType: 'mouse' });
  assert.ok(Math.abs(spine.quaternion.dot(spineQuatBefore)) < 0.9999, 'rotar Pecho debe transmitir inclinación natural a Espalda');
  hm.undo();
  model.updateMatrixWorld(true, true);
  assert.ok(Math.abs(spine.quaternion.dot(spineQuatBefore)) > 0.9999, 'Undo de rotación acoplada debe restaurar Espalda');

  // 5. Arrastrar Hombro_L en modo Mover inclina el torso sin despegar el hombro de Pecho
  gizmo.setMode('translate');
  gizmo.attach(shoulderL);
  const shoulderLocalLen0 = shoulderL.position.length();
  const fShoulder = gizmo._frame();
  const dShoulder = beginDrag(gizmo, 'y', fShoulder, gizmo._ray(260, 190), 260, 190, { pointerId: 4, clientX: 260, clientY: 190, shiftKey: false });
  assert.ok(dShoulder && dShoulder.ikBodyCtx?.type === 'socket');
  gizmo.drag = dShoulder;
  dShoulder.moved = true;
  updateDrag(gizmo, dShoulder, gizmo._ray(260, 130), 260, 130);
  gizmo._up({ pointerId: 4, clientX: 260, clientY: 130, pointerType: 'mouse' });
  model.updateMatrixWorld(true, true);
  assert.ok(Math.abs(shoulderL.position.length() - shoulderLocalLen0) < 1e-4, 'arrastrar Hombro_L no debe estirar ni despegar el socket del pecho');
  hm.undo();
  gizmo.dispose();

  // 6. computeAutoSkinWeights con huesos de length=0: sin fugas diagonales de Espalda/Pecho a brazos ni entre cadenas de extremidades
  const geo = new BoxGeometry(1.1, 1.4, 0.35, 6, 8, 2);
  const autoSkinned = new SkinnedMesh(geo, new StandardMaterial({ color: 0xffffff }));
  autoSkinned.bind(new Skeleton(model.skeleton.bones));
  autoSkinned.updateWorldMatrix(true, false);
  const { skinIndex, skinWeight } = computeAutoSkinWeights(geo, autoSkinned.matrixWorld, model.skeleton.bones);
  const posAttr = geo.attributes.position;
  const idxWristL = model.skeleton.bones.indexOf(wristL);
  const idxFootR = model.skeleton.bones.indexOf(footR);
  let maxCrossBleed = 0;
  for (let vi = 0; vi < posAttr.count; vi++) {
    const vx = posAttr.array[vi * 3], vy = posAttr.array[vi * 3 + 1];
    if (vx < -0.35 && vy < -0.35) {
      for (let k = 0; k < 4; k++) {
        if (skinIndex[vi * 4 + k] === idxWristL) maxCrossBleed = Math.max(maxCrossBleed, skinWeight[vi * 4 + k]);
      }
    }
    if (vx > 0.35 && vy > 0.35) {
      for (let k = 0; k < 4; k++) {
        if (skinIndex[vi * 4 + k] === idxFootR) maxCrossBleed = Math.max(maxCrossBleed, skinWeight[vi * 4 + k]);
      }
    }
  }
  assert.ok(maxCrossBleed < 0.02, `cadenas IK opuestas no deben fugarse pesos entre sí (max=${maxCrossBleed})`);

  // 7. Compatibilidad hacia atrás: rig IK legado de 15 huesos (sin Pecho) resuelve columna, pelvis y draw2D correctamente
  const legRoot = new Bone(); legRoot.name = 'LegPelvis'; legRoot.userData.rigType = 'ik'; legRoot.userData.ikId = 'pelvis'; legRoot.userData.ikRole = 'spine';
  const legSpine = new Bone(); legSpine.name = 'LegEspalda'; legSpine.position.set(0, 0.4, 0); legSpine.userData.rigType = 'ik'; legSpine.userData.ikId = 'spine'; legSpine.userData.ikRole = 'spine';
  const legHead = new Bone(); legHead.name = 'LegCabeza'; legHead.position.set(0, 0.45, 0); legHead.userData.rigType = 'ik'; legHead.userData.ikId = 'head'; legHead.userData.ikRole = 'head';
  legRoot.add(legSpine); legSpine.add(legHead);
  const legGeo = new BoxGeometry(0.2, 0.2, 0.2);
  const legSkinned = new SkinnedMesh(legGeo, new StandardMaterial({ color: 0xffffff }));
  legSkinned.bind(new Skeleton([legRoot, legSpine, legHead]));
  legSkinned.userData.ikRig = { version: 1, rootBone: legRoot, chains: [], markers: [] };
  const legScene = new Scene();
  legScene.add(legSkinned, legRoot);
  legScene.updateMatrixWorld(true, true);

  const legCtx = findIkBodyControlContext(legHead, legScene);
  assert.equal(legCtx?.type, 'spine');
  const legDist0 = legSpine.getWorldPosition(new Vec3()).distanceTo(legHead.getWorldPosition(new Vec3()));
  assert.equal(solveSpineBendTarget(legCtx, new Vec3(0.25, 0.75, 0.1)), true);
  legScene.updateMatrixWorld(true, true);
  const legDist1 = legSpine.getWorldPosition(new Vec3()).distanceTo(legHead.getWorldPosition(new Vec3()));
  assert.ok(Math.abs(legDist1 - legDist0) < 1e-4, 'rig legado sin Pecho debe doblarse sin estirarse');

  const legPelvisCtx = findIkBodyControlContext(legRoot, legScene);
  assert.equal(solvePelvisMove(legPelvisCtx, new Vec3(0, -0.1, 0), []), true);
  assert.equal(solveTwoBoneChain(model.userData.ikRig.chains[0], wristL.getWorldPosition(new Vec3()), model), true);
});

