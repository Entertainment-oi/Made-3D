import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Scene,
  Mesh,
  BoxGeometry,
  SphereGeometry,
  StandardMaterial,
  PointLight,
  PerspectiveCamera,
  HistoryManager,
  OrbitControls,
} from '../made3d.module.js';
import { GPUBackend } from '../src/render/WebGPU/GPUBackend.js';
import { createProceduralEnvironment } from '../src/modules/environment.js';
import {
  serializeStudioScene,
  restoreProjectSceneData,
  ensureJsonSerializableSceneData,
  createBlankProjectSceneData,
} from '../editor/projectSerializer.js';
import {
  serializeEditableMesh,
  deserializeEditableMesh,
} from '../editor/project/serializer/geometry.js';
import { estimateProjectBytes } from '../editor/projectStorage.js';
import {
  EditableMesh,
  MeshEditor,
  ensureEditableBase,
  isUntouchedDefaultSubsurf,
  getMeshDensityInfo,
  syncMeshSubsurf,
  setMeshSubsurf,
} from '../src/modules/modeling.js';
import { dom } from '../editor/dom.js';
import { viewport, sceneStore, lighting } from '../editor/store.js';
import { isLightEnabled, setNeutralLightingMode } from '../editor/sceneActions.js';
import { renderObjectList } from '../editor/ui/outliner.js';

test('GPUBackend diferencia cacheKey de pipeline cuando cambia USE_NEUTRAL', () => {
  const captured = [];
  const makePass = () => ({
    setViewport() {},
    setBindGroup() {},
    setPipeline() {},
    draw() {},
    drawIndexed() {},
    setVertexBuffer() {},
    setIndexBuffer() {},
    end() {},
  });

  const fakeCtx = Object.create(GPUBackend.prototype);
  fakeCtx.renderer = {
    neutralLighting: false,
    _colorSpace: 'srgb',
    _fogOn: false,
    _shadowOn: false,
    _skyOn: false,
    _globals: { uEnvHasMap: 0, uEnvMap: null },
    _clearColor: { r: 0, g: 0, b: 0 },
    _clearAlpha: 1,
    _frame: 1,
    _isGpuSkin: () => false,
    _hasMorph: () => false,
    info: { calls: 0, triangles: 0, lines: 0, points: 0 },
    domElement: { width: 64, height: 64 },
  };
  fakeCtx.device = {
    createCommandEncoder: () => ({
      beginRenderPass: () => makePass(),
      finish: () => ({}),
    }),
    queue: { submit() {} },
  };
  fakeCtx.presentationFormat = 'bgra8unorm';
  fakeCtx.context = {
    getCurrentTexture: () => ({ width: 64, height: 64, createView: () => ({}) }),
  };
  fakeCtx.pipes = {
    getRenderPipeline(opts) {
      captured.push({ cacheKey: opts.cacheKey, useNeutral: Boolean(opts.defines?.USE_NEUTRAL) });
      return { pipeline: {}, slotNames: ['position'] };
    },
  };
  fakeCtx.res = {
    getMainDepthView: () => ({}),
    getGeometry: () => ({
      attrInfo: { hasNormal: true, hasUv: false, colorSize: 0, hasUv1: false },
      index: null,
      count: 3,
      stride: 12,
    }),
    objArena: { alloc: () => ({ slabIdx: 0, buffer: {}, dynamicOffset: 0 }), flush() {} },
    matArena: { alloc: () => ({ dynamicOffset: 0 }), flush() {} },
    beginFrame() {},
    flushArenas() {},
    writeMaterialUniforms() {},
    getGroup1BindGroup: () => ({}),
    getGroup2BindGroup: () => ({}),
  };
  fakeCtx._writeObjectUniforms = () => {};
  fakeCtx._getTexMask = () => 0;
  fakeCtx._uploadGlobals = () => {};
  fakeCtx._createGroup0 = () => ({});
  fakeCtx._resolveWgslTemplate = () => ({ template: '', custom: false });
  fakeCtx._mapTopology = () => 'triangle-list';
  fakeCtx._bindVertexAndDraw = () => {};
  fakeCtx._pendingDraws = [];
  fakeCtx._shadowDraws = [];
  fakeCtx._clearRGB = [0, 0, 0];

  const mat = new StandardMaterial({ color: 0xffffff });
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), mat);

  // Frame 1: neutralLighting = false
  fakeCtx.beginMainPass([0, 0, 0], null);
  fakeCtx.drawItem({ mesh, material: mat });
  fakeCtx.endMainPass();

  // Frame 2: neutralLighting = true
  fakeCtx.renderer.neutralLighting = true;
  fakeCtx.beginMainPass([0, 0, 0], null);
  fakeCtx.drawItem({ mesh, material: mat });
  fakeCtx.endMainPass();

  assert.equal(captured.length, 2);
  assert.equal(captured[0].useNeutral, false);
  assert.equal(captured[1].useNeutral, true);
  assert.notEqual(captured[0].cacheKey, captured[1].cacheKey);
});

test('serializeStudioScene conserva metadatos IBL (iblGain, isLinear, customName) para HDRI personalizado', () => {
  const prevScene = viewport.scene;
  const prevUserObjects = sceneStore.userObjects;
  const prevCam = viewport.camera;
  const prevPersp = viewport.perspCam;

  const scene = new Scene();
  const customEnv = createProceduralEnvironment('sunset', 32, 16);
  customEnv.name = 'mi_cielo.hdr';
  customEnv.userData.customName = 'mi_cielo.hdr';
  scene.environment = customEnv;
  scene.environmentPreset = 'custom';
  scene.environmentIntensity = 0.85;

  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  viewport.scene = scene;
  viewport.camera = cam;
  viewport.perspCam = cam;
  sceneStore.userObjects = [];

  try {
    const serialized = serializeStudioScene({ viewport, sceneStore, lighting });
    assert.equal(serialized.environment.preset, 'custom');
    assert.equal(serialized.environment.intensity, 0.85);
    assert.equal(serialized.environment.iblGain, customEnv.userData.ibl.gain);
    assert.equal(serialized.environment.isLinear, true);
    assert.equal(serialized.environment.customName, 'mi_cielo.hdr');
  } finally {
    viewport.scene = prevScene;
    sceneStore.userObjects = prevUserObjects;
    viewport.camera = prevCam;
    viewport.perspCam = prevPersp;
  }
});

test('outliner respeta isLightEnabled/setLightVisibility para luces en modo neutro', () => {
  const prevDoc = globalThis.document;
  const prevScene = viewport.scene;
  const prevUserObjects = sceneStore.userObjects;
  const prevObjectList = dom.objectList;
  const prevNeutral = lighting.neutralMode;
  const prevSelected = sceneStore.selected;

  const makeMockEl = (tag) => {
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      children: [],
      style: { setProperty() {} },
      listeners: new Map(),
      _innerHTML: '',
      _textContent: '',
      draggable: false,
      type: '',
      title: '',
      append(...nodes) {
        for (const n of nodes) el.children.push(n);
      },
      appendChild(n) {
        el.children.push(n);
        return n;
      },
      addEventListener(type, fn) {
        const list = el.listeners.get(type) || [];
        list.push(fn);
        el.listeners.set(type, list);
      },
      set innerHTML(v) {
        el._innerHTML = String(v);
        if (v === '') el.children.length = 0;
      },
      get innerHTML() {
        return el._innerHTML;
      },
      set textContent(v) {
        el._textContent = String(v);
      },
      get textContent() {
        return el._textContent;
      },
    };
    return el;
  };

  globalThis.document = {
    createElement: (tag) => makeMockEl(tag),
  };

  const scene = new Scene();
  const pt = new PointLight(0xffaa55, 8, 12, 2);
  pt.name = 'LuzPrueba';
  pt.userData.enabled = true;
  scene.add(pt);

  viewport.scene = scene;
  sceneStore.userObjects = [pt];
  sceneStore.selected = null;
  dom.objectList = makeMockEl('ul');

  try {
    setNeutralLightingMode(true, { silent: true });
    assert.equal(pt.visible, false, 'En modo neutro light.visible es false');
    assert.equal(isLightEnabled(pt), true, 'isLightEnabled conserva el estado lógico true');

    renderObjectList();
    assert.equal(dom.objectList.children.length, 1);
    const row1 = dom.objectList.children[0];
    assert.equal(row1.className.includes('is-hidden-obj'), false, 'No debe mostrarse oculta si isLightEnabled es true');

    // Buscar el botón de ojo en meta (spacer, dragHandle, mainBtn, meta)
    const meta1 = row1.children[3];
    const eyeBtn1 = meta1.children[0];
    assert.equal(eyeBtn1.title, 'Ocultar');

    // Clic para desactivar la luz incluso en modo neutro
    const clickHandlers1 = eyeBtn1.listeners.get('click') || [];
    for (const fn of clickHandlers1) fn({ stopPropagation() {} });

    assert.equal(isLightEnabled(pt), false);
    assert.equal(pt.userData.enabled, false);
    assert.equal(pt.visible, false);

    const row2 = dom.objectList.children[0];
    assert.equal(row2.className.includes('is-hidden-obj'), true);
    const eyeBtn2 = row2.children[3].children[0];
    assert.equal(eyeBtn2.title, 'Mostrar');

    // Clic de nuevo para reactivar la luz (lógicamente true aunque neutralMode siga activo)
    const clickHandlers2 = eyeBtn2.listeners.get('click') || [];
    for (const fn of clickHandlers2) fn({ stopPropagation() {} });

    assert.equal(isLightEnabled(pt), true);
    assert.equal(pt.userData.enabled, true);
    assert.equal(pt.visible, false);

    // Al salir de modo neutro, la luz debe quedar visible automáticamente
    setNeutralLightingMode(false, { silent: true });
    assert.equal(pt.visible, true);
  } finally {
    setNeutralLightingMode(prevNeutral, { silent: true });
    viewport.scene = prevScene;
    sceneStore.userObjects = prevUserObjects;
    sceneStore.selected = prevSelected;
    dom.objectList = prevObjectList;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('serializeStudioScene y serializeEditableMesh evitan duplicar geometría y reducen el peso al editar aristas', async () => {
  const mesh = new Mesh(new BoxGeometry(1.4, 1.4, 1.4), new StandardMaterial({ color: 0xf59e0b }));
  mesh.name = 'CuboEditado';
  const scene = new Scene();
  scene.add(mesh);

  const baseScene = serializeStudioScene({
    viewport: { scene, perspCam: new PerspectiveCamera(), orthoHalfH: 5.5 },
    sceneStore: { userObjects: [mesh], animations: [] },
    lighting: { fogColorHex: '#000000' },
    binaryTypedArrays: true,
  });
  const uneditedBytes = estimateProjectBytes(baseScene.nodes[0]);

  ensureEditableBase(mesh);
  for (let i = 0; i < 4; i++) mesh._subsurf.baseMesh.verts[i].y += 0.35;
  syncMeshSubsurf(mesh);
  setMeshSubsurf(mesh, { level: 2 });

  const editedScene = serializeStudioScene({
    viewport: { scene, perspCam: new PerspectiveCamera(), orthoHalfH: 5.5 },
    sceneStore: { userObjects: [mesh], animations: [] },
    lighting: { fogColorHex: '#000000' },
    binaryTypedArrays: true,
  });
  assert.equal(editedScene.nodes[0].geometry, null, 'No debe duplicar node.geometry cuando subsurf.baseMesh es autoritativo');
  assert.ok(
    estimateProjectBytes(editedScene.nodes[0]) <= uneditedBytes,
    `El nodo editado (${estimateProjectBytes(editedScene.nodes[0])} B) no debe inflar más que el cubo inicial (${uneditedBytes} B)`
  );

  // Round-trip JSON (.made3d) + restauración completa en escena
  const jsonReady = ensureJsonSerializableSceneData(editedScene);
  const restoredScene = new Scene();
  const restoredStore = {
    userObjects: [],
    spinObjects: new Set(),
    animations: [],
    grid: { visible: true },
    floor: { visible: true },
  };
  await restoreProjectSceneData(JSON.parse(JSON.stringify(jsonReady)), {
    viewport: {
      scene: restoredScene,
      perspCam: new PerspectiveCamera(),
      controls: { target: { set() {} }, syncFromCamera() {} },
    },
    sceneStore: restoredStore,
    lighting: { fogColorHex: '#000000' },
  });
  assert.equal(restoredStore.userObjects.length, 1);
  const rMesh = restoredStore.userObjects[0];
  assert.equal(rMesh._subsurf.level, 2);
  assert.ok(rMesh.geometry?.attributes?.position?.count > 24);
  assert.ok(Math.abs(rMesh._subsurf.baseMesh.verts[0].y - mesh._subsurf.baseMesh.verts[0].y) < 1e-5);

  // Compatibilidad con mallas mixtas (tri + quad), aristas sueltas, creases y formato legado
  const mixed = new EditableMesh(
    [
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
      { x: 1, y: 1, z: 0 },
      { x: 0, y: 1, z: 0 },
      { x: 2, y: 0.5, z: 0 },
    ],
    [
      [0, 1, 2, 3],
      [1, 4, 2],
    ],
    [
      [[0, 0], [1, 0], [1, 1], [0, 1]],
      [[0, 0], [1, 0.5], [0, 1]],
    ],
    [[3, 4]],
    new Map([['1_2', 0.75]])
  );
  mixed.autoSmoothCos = 0.5;
  const packed = serializeEditableMesh(mixed, { binaryTypedArrays: false });
  assert.equal(packed.__m3dMesh, 1);
  const unpacked = deserializeEditableMesh(packed);
  assert.deepEqual(unpacked.faces, mixed.faces);
  assert.deepEqual(unpacked.looseEdges, mixed.looseEdges);
  assert.equal(unpacked.creases.get('1_2'), 0.75);
  assert.equal(unpacked.autoSmoothCos, 0.5);

  const legacyUnpacked = deserializeEditableMesh({
    verts: [[0, 0, 0], [1, 0, 0], [0, 1, 0]],
    faces: [[0, 1, 2]],
    looseEdges: [],
    creases: [['0_1', 0.4]],
  });
  assert.equal(legacyUnpacked.verts.length, 3);
  assert.equal(legacyUnpacked.creases.get('0_1'), 0.4);

  // Si la malla tiene colores por vértice, conserva geometry para no perder vertex paint
  const painted = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff }));
  painted.geometry.setAttribute('color', new Float32Array(painted.geometry.attributes.position.count * 3), 3);
  ensureEditableBase(painted);
  const paintedScene = serializeStudioScene({
    viewport: { scene: new Scene(), perspCam: new PerspectiveCamera(), orthoHalfH: 5.5 },
    sceneStore: { userObjects: [painted], animations: [] },
    lighting: { fogColorHex: '#000000' },
    binaryTypedArrays: true,
  });
  assert.ok(paintedScene.nodes[0].geometry, 'Mallas con atributo color deben conservar geometry');
});

test('entrar y salir de modo edición sin editar no altera subsurf ni cambia el peso del proyecto', () => {
  for (const makeGeo of [() => new BoxGeometry(1.4, 1.4, 1.4), () => new SphereGeometry(1.1, 40, 28)]) {
    const mesh = new Mesh(makeGeo(), new StandardMaterial({ color: 0xf59e0b }));
    const scene = new Scene();
    scene.add(mesh);

    const beforeBytes = estimateProjectBytes(
      serializeStudioScene({
        viewport: { scene, perspCam: new PerspectiveCamera(), orthoHalfH: 5.5 },
        sceneStore: { userObjects: [mesh], animations: [] },
        lighting: { fogColorHex: '#000000' },
        binaryTypedArrays: true,
      }).nodes[0]
    );

    // En modo pose, getMeshDensityInfo no debe crear _subsurf
    getMeshDensityInfo(mesh, null, { isEditable: false });
    assert.equal(mesh._subsurf ?? null, null);

    // Entrar a MeshEditor sin editar
    const editor = new MeshEditor();
    editor.setMesh(mesh);
    assert.ok(mesh._subsurf, 'Al entrar en edición se prepara baseMesh');
    assert.equal(isUntouchedDefaultSubsurf(mesh), true);

    // Incluso si se serializa estando dentro de modo edición sin cambios, no debe guardar subsurf ni alterar geometry
    const midEditScene = serializeStudioScene({
      viewport: { scene, perspCam: new PerspectiveCamera(), orthoHalfH: 5.5 },
      sceneStore: { userObjects: [mesh], animations: [] },
      lighting: { fogColorHex: '#000000' },
      binaryTypedArrays: true,
    });
    assert.equal(midEditScene.nodes[0].subsurf, undefined);
    assert.ok(midEditScene.nodes[0].geometry);
    assert.equal(estimateProjectBytes(midEditScene.nodes[0]), beforeBytes);

    // Seleccionar caras/vértices o cambiar modo de selección sin modificar geometría sigue intacto
    editor.selectAll();
    editor.setSelectionMode('vertex');
    assert.equal(isUntouchedDefaultSubsurf(mesh), true);

    // Salir de MeshEditor limpia el _subsurf no modificado
    editor.setMesh(null);
    assert.equal(mesh._subsurf, null);

    // Si sí se realiza una edición real, _subsurf se marca tocado y se conserva al salir
    editor.setMesh(mesh);
    editor.setSelectionMode('face');
    editor.selectedFaces = new Set([0]);
    const ext = editor.extrudeSelection(0.2);
    assert.equal(ext.changed, true);
    assert.equal(isUntouchedDefaultSubsurf(mesh), false);
    editor.setMesh(null);
    assert.ok(mesh._subsurf);
  }
});

test('createBlankProjectSceneData usa arreglos tipados binarios igual que saveCurrentProject', () => {
  const cubeBlank = createBlankProjectSceneData('cube');
  const posData = cubeBlank.nodes[0].geometry.attributes.position.data;
  assert.ok(posData && ArrayBuffer.isView(posData.data), 'createBlankProjectSceneData debe usar typed arrays binarios');

  const roundTripBytes = estimateProjectBytes(cubeBlank.nodes[0]);
  const mesh = new Mesh(new BoxGeometry(1.4, 1.4, 1.4), new StandardMaterial({ color: 0xf59e0b, shininess: 40 }));
  mesh.name = 'Cubo 1';
  mesh.position.set(0, 0.7, 0);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const scene = new Scene();
  scene.add(mesh);
  const studioSerialized = serializeStudioScene({
    viewport: { scene, perspCam: new PerspectiveCamera(), orthoHalfH: 5.5 },
    sceneStore: { userObjects: [mesh], objectCounter: 1, animations: [] },
    lighting: { fogColorHex: '#000000' },
    binaryTypedArrays: true,
  });
  assert.equal(roundTripBytes, estimateProjectBytes(studioSerialized.nodes[0]));
});

test('HistoryManager.clear emite action clear y OrbitControls solo emite end tras interacción real', () => {
  const hm = new HistoryManager();
  const actions = [];
  hm.on('change', (ev) => actions.push(ev.action));
  hm.clear();
  assert.deepEqual(actions, ['clear']);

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
  const cam = new PerspectiveCamera();
  cam.position.set(4, 3, 5);
  const ctrl = new OrbitControls(cam, fakeDom);
  let endCount = 0;
  ctrl.on('end', () => { endCount += 1; });

  ctrl.syncFromCamera();
  ctrl.update();
  assert.equal(endCount, 0, 'update/syncFromCamera no debe emitir end');

  // Tap sin movimiento no debe emitir end
  ctrl._onDown({ pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100 });
  ctrl._onUp({ pointerId: 1 });
  assert.equal(endCount, 0, 'tap sin arrastre no debe emitir end');

  // Arrastre real sí debe emitir end al soltar
  ctrl._onDown({ pointerId: 2, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100 });
  ctrl._onMove({ pointerId: 2, pointerType: 'mouse', clientX: 130, clientY: 110, shiftKey: false });
  ctrl._onUp({ pointerId: 2 });
  assert.equal(endCount, 1);

  // Rueda del ratón emite end
  ctrl._onWheel({ deltaY: 120, deltaMode: 0, preventDefault() {} });
  assert.equal(endCount, 2);
});


