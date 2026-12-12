import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Scene,
  Mesh,
  BoxGeometry,
  SphereGeometry,
  StandardMaterial,
  PointLight,
  DirectionalLight,
  PerspectiveCamera,
  HistoryManager,
  OrbitControls,
  Renderer,
  RenderTarget,
  Texture,
} from '../made3d.module.js';
import { GL2Backend } from '../src/render/WebGL2/GL2Backend.js';
import { GL2Outline } from '../src/render/WebGL2/GL2Outline.js';
import { GPUBackend } from '../src/render/WebGPU/GPUBackend.js';
import { GPUResources } from '../src/render/WebGPU/GPUResources.js';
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
import fs from 'node:fs';
import path from 'node:path';
import { dom } from '../editor/dom.js';
import { viewport, sceneStore, lighting } from '../editor/store.js';
import { isLightEnabled, setNeutralLightingMode } from '../editor/sceneActions.js';
import { APP_MODE_LABELS } from '../editor/ui/popovers.js';
import { getSculptTargets } from '../editor/sculptController.js';
import { getPaintTargets } from '../editor/paintController.js';
import { getEditableTargets } from '../editor/edit/mergeTargets.js';
import { Object3D } from '../made3d.module.js';
import { renderObjectList, renderObjectListIfDirty } from '../editor/ui/outliner.js';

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

test('renderObjectList difiere reconstrucción DOM si menuOutliner está oculto y renderObjectListIfDirty la ejecuta al abrir', () => {
  const prevDoc = globalThis.document;
  const prevScene = viewport.scene;
  const prevUserObjects = sceneStore.userObjects;
  const prevSelected = sceneStore.selected;
  const prevObjectList = dom.objectList;
  const prevMenuOutliner = dom.menuOutliner;

  const makeEl = (tag) => ({
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    style: { setProperty() {} },
    children: [],
    hidden: false,
    set innerHTML(v) { if (v === '') this.children = []; },
    appendChild(c) { this.children.push(c); },
    append(...cs) { this.children.push(...cs); },
    addEventListener() {},
  });
  globalThis.document = { createElement: makeEl };

  const scene = new Scene();
  const obj = new Object3D();
  obj.name = 'Proto';
  scene.add(obj);

  viewport.scene = scene;
  sceneStore.userObjects = [obj];
  sceneStore.selected = obj;
  dom.objectList = makeEl('ul');
  dom.menuOutliner = { hidden: true };

  try {
    renderObjectList();
    assert.equal(dom.objectList.children.length, 0, 'No debe reconstruir DOM mientras menuOutliner está oculto');

    dom.menuOutliner.hidden = false;
    renderObjectListIfDirty();
    assert.equal(dom.objectList.children.length, 1, 'Debe reconstruir DOM al abrir menuOutliner');
  } finally {
    viewport.scene = prevScene;
    sceneStore.userObjects = prevUserObjects;
    sceneStore.selected = prevSelected;
    dom.objectList = prevObjectList;
    dom.menuOutliner = prevMenuOutliner;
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

test('GPUResources ignora decodificaciones asíncronas si la textura o el backend fueron desechados', async () => {
  const prevCreateImageBitmap = globalThis.createImageBitmap;
  const prevGPUTextureUsage = globalThis.GPUTextureUsage;
  globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, COPY_DST: 2, RENDER_ATTACHMENT: 4 };

  const res = Object.create(GPUResources.prototype);
  res.b = {
    _lost: false,
    renderer: { _colorSpace: 'srgb', info: { memory: { textures: 0 } } },
    _group0Cache: new Map(),
  };
  let createTextureCalls = 0;
  res.device = {
    features: new Set(),
    createTexture() {
      createTextureCalls++;
      return { createView: () => ({}), destroy() {} };
    },
    queue: { copyExternalImageToTexture() {}, writeTexture() {} },
  };
  res._tex = new WeakMap();
  res._group2Cache = new Map([['keep', {}]]);
  res._resolveKtx2Format = () => null;
  res.getSampler = () => ({});
  res.getWhiteTexture = () => ({ view: { white: true }, sampler: {} });

  // 1) _decodeRgbaLevel0 resuelve después de tex.dispose()
  let resolveMip0;
  const ktxTex = new Texture(null, {
    mipmaps: [{ data: new Uint8Array(16), width: 2, height: 2 }],
    width: 2,
    height: 2,
  });
  ktxTex.compressed = true;
  ktxTex.formatId = 'etc1s';
  ktxTex._decodeRgbaLevel0 = () => new Promise((r) => { resolveMip0 = r; });

  res.getTextureResource(ktxTex);
  ktxTex.dispose();
  res._group2Cache.set('afterDispose', {});
  resolveMip0({ data: new Uint8Array(16), width: 2, height: 2 });
  await Promise.resolve();
  assert.equal(createTextureCalls, 0);
  assert.equal(res._group2Cache.has('afterDispose'), true);

  // 2) createImageBitmap resuelve después de dispose y debe cerrar el ImageBitmap
  let resolveBmp;
  let closed = false;
  globalThis.createImageBitmap = () => new Promise((r) => { resolveBmp = r; });
  const imgTex = new Texture({ width: 16, height: 16, complete: true });
  res.getTextureResource(imgTex);
  res.b._lost = true;
  resolveBmp({ close() { closed = true; } });
  await Promise.resolve();
  assert.equal(closed, true);
  assert.equal(createTextureCalls, 0);

  // 3) createImageBitmap falla después de tex.dispose()
  res.b._lost = false;
  let rejectBmp;
  globalThis.createImageBitmap = () => new Promise((_r, rej) => { rejectBmp = rej; });
  const failTex = new Texture({ width: 8, height: 8, complete: true });
  res.getTextureResource(failTex);
  failTex.dispose();
  rejectBmp(new Error('decode failed'));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(createTextureCalls, 0);

  if (prevCreateImageBitmap === undefined) delete globalThis.createImageBitmap;
  else globalThis.createImageBitmap = prevCreateImageBitmap;
  if (prevGPUTextureUsage === undefined) delete globalThis.GPUTextureUsage;
  else globalThis.GPUTextureUsage = prevGPUTextureUsage;
});

test('GL2Backend usa dimensiones recortadas de RenderTarget en beginMainPass y limpia GL2Outline en dispose', () => {
  const viewportCalls = [];
  const deleted = { fbo: 0, tex: 0, vao: 0, prog: 0 };
  const backend = Object.create(GL2Backend.prototype);
  backend.renderer = { _colorSpace: 'srgb', domElement: { width: 800, height: 600 }, _epoch: 1 };
  backend.gl = {
    FRAMEBUFFER: 0x8d40,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x0100,
    clearColor() {},
    bindFramebuffer() {},
    viewport(x, y, w, h) { viewportCalls.push([x, y, w, h]); },
    depthMask() {},
    clear() {},
    deleteProgram() { deleted.prog++; },
    deleteVertexArray() { deleted.vao++; },
    deleteFramebuffer() { deleted.fbo++; },
    deleteTexture() { deleted.tex++; },
    getExtension() { return null; },
  };
  backend._st = { depthWrite: true };
  backend._programs = new Map();
  backend._shadowProgs = new Map();
  backend._skyProgs = new Map();
  backend._skyVao = null;
  backend.res = {
    getTarget: () => ({ fbo: { id: 1 }, w: 1024, h: 512 }),
    disposeAll() {},
  };

  const rt = new RenderTarget(4096, 2048);
  backend.beginMainPass([0, 0, 0], rt);
  assert.deepEqual(viewportCalls, [[0, 0, 1024, 512]]);

  const outline = new GL2Outline();
  let disposeCalled = 0;
  outline.dispose = () => { disposeCalled++; };
  backend.outline = outline;
  backend.dispose();
  assert.equal(disposeCalled, 1);
});

test('GPUBackend no contamina currentSwapView durante captura offscreen ni RenderTarget', () => {
  const makePass = () => ({
    setViewport() {},
    setBindGroup() {},
    setPipeline() {},
    draw() {},
    end() {},
  });
  const mainView = { tag: 'mainSwapView' };
  const recView = { tag: 'recSwapView' };
  const rtView = { tag: 'rtView' };

  const backend = Object.create(GPUBackend.prototype);
  backend.renderer = {
    _colorSpace: 'srgb',
    _fogOn: false,
    _shadowOn: false,
    _skyOn: false,
    _globals: { uEnvHasMap: 0, uEnvMap: null },
    _frame: 1,
    info: { calls: 0, triangles: 0, lines: 0, points: 0 },
    domElement: { width: 128, height: 128 },
  };
  backend.device = {
    createCommandEncoder: () => ({
      beginRenderPass: () => makePass(),
      finish: () => ({}),
    }),
    queue: { submit() {} },
  };
  backend.presentationFormat = 'bgra8unorm';
  backend.context = { getCurrentTexture: () => ({ width: 128, height: 128, createView: () => mainView }) };
  backend._recContext = { getCurrentTexture: () => ({ width: 256, height: 256, createView: () => recView }) };
  backend.res = {
    getMainDepthView: () => ({}),
    getRecDepthView: () => ({}),
    getTarget: () => ({ view: rtView, depthView: {}, format: 'rgba8unorm', w: 64, h: 64 }),
    beginFrame() {},
    flushArenas() {},
  };
  backend._uploadGlobals = () => {};
  backend._createGroup0 = () => ({});
  backend._pendingDraws = [];
  backend._shadowDraws = [];
  backend._clearRGB = [0, 0, 0];

  // Normal viewport pass sets currentSwapView to mainView
  backend.beginMainPass([0, 0, 0], null);
  backend.endMainPass();
  assert.equal(backend.currentSwapView, mainView);

  // Offscreen canvas capture must not overwrite currentSwapView with recView
  backend._offscreenCapture = { w: 256, h: 256, pixelReadback: false };
  backend.beginMainPass([0, 0, 0], null);
  backend.endMainPass();
  assert.equal(backend.currentSwapView, null);
  backend.endOffscreenCapture();

  // RenderTarget pass must keep currentSwapView cleared
  backend.currentSwapView = mainView;
  backend.beginMainPass([0, 0, 0], new RenderTarget(64, 64));
  backend.endMainPass();
  assert.equal(backend.currentSwapView, null);
});

test('Renderer.renderToCanvas conserva visibilidad si no hay canvas, invalida reuseShadowMap si cambia el tamaño y limpia dispose()', () => {
  const prevDoc = globalThis.document;
  delete globalThis.document;

  let backendDisposed = 0;
  let shadowRenders = 0;
  let shadowReuses = 0;
  let mapSize = 1024;

  const renderer = new Renderer({
    _deferBackend: true,
    canvas: { width: 320, height: 240, clientWidth: 320, clientHeight: 240, style: {} },
  });
  renderer.backend = {
    type: 'webgl2',
    isContextLost: () => false,
    getCapabilities: () => ({ maxTextureSize: 4096, maxRenderbufferSize: 4096, maxRenderWidth: 4096, maxRenderHeight: 4096 }),
    getShadowMapSize: () => mapSize,
    renderShadowMap: () => { shadowRenders++; return { texture: {}, matrix: renderer._globals.uShadowMatrix, size: mapSize }; },
    reuseShadowMap: () => { shadowReuses++; return { texture: {}, matrix: renderer._globals.uShadowMatrix, size: mapSize }; },
    beginMainPass() {},
    drawItem() {},
    endMainPass() {},
    dispose() { backendDisposed++; },
  };

  try {
    const scene = new Scene();
    const cam = new PerspectiveCamera(50, 1, 0.1, 100);
    const helper = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    helper.isCameraHelper = true;
    helper.visible = true;
    scene.add(helper);

    // Sin document ni targetCanvas: retorna null sin dejar helpers ocultos
    const res = renderer.renderToCanvas(scene, cam, 320, 240);
    assert.equal(res, null);
    assert.equal(helper.visible, true);

    // reuseShadowMap invalida si cambia el tamaño del shadow map entre frames
    const dir = new DirectionalLight(0xffffff, 1);
    dir.castShadow = true;
    scene.add(dir);

    renderer.render(scene, cam, { skipAdapt: true });
    assert.equal(shadowRenders, 1);
    assert.equal(shadowReuses, 0);

    renderer.render(scene, cam, { skipAdapt: true, reuseShadowMap: true });
    assert.equal(shadowRenders, 1);
    assert.equal(shadowReuses, 1);

    mapSize = 2048;
    renderer.render(scene, cam, { skipAdapt: true, reuseShadowMap: true });
    assert.equal(shadowRenders, 2);
    assert.equal(shadowReuses, 1);

    // dispose limpia referencias internas y dummy texture
    renderer.dispose();
    assert.equal(backendDisposed, 1);
    assert.equal(renderer.backend, null);
    assert.equal(renderer._lastShadowInfo, null);
    assert.equal(renderer._shadowLight, null);
    assert.equal(renderer._dummyBlackTex, null);
    assert.equal(renderer._globals.uEnvMap, null);
  } finally {
    if (prevDoc !== undefined) globalThis.document = prevDoc;
  }
});

test('Modos Pose/Modelar renombrados a General/Esculpido en etiquetas y studio.html con selectores multimalla', () => {
  assert.equal(APP_MODE_LABELS.pose, 'General');
  assert.equal(APP_MODE_LABELS.modelar, 'Esculpido');
  assert.equal(APP_MODE_LABELS.edicion, 'Edición');
  assert.equal(APP_MODE_LABELS.pintar, 'Pintar');
  assert.equal(APP_MODE_LABELS.esqueleto, 'Esqueleto');
  assert.equal(APP_MODE_LABELS.animacion, 'Animación');

  const html = [
    'studio.html',
    'editor/ui/templates/sculptModeTemplate.js',
    'editor/ui/templates/editModeTemplate.js',
    'editor/ui/templates/paintModeTemplate.js',
  ]
    .map((p) => fs.readFileSync(path.resolve(process.cwd(), p), 'utf8'))
    .join('\n');
  assert.match(html, /id="mode-btn-label">General</);
  assert.match(html, /data-app-mode="pose">\s*<span>General<\/span>/);
  assert.match(html, /data-app-mode="modelar">\s*<span>Esculpido<\/span>/);
  assert.match(html, /id="sculpt-target-mesh"/);
  assert.match(html, /id="edit-target-mesh"/);
  assert.match(html, /id="paint-target-mesh"/);
  assert.match(html, /id="paint-tex-setup-modal"/);
  assert.match(html, /id="paint-tex-setup-width"/);
  assert.match(html, /id="paint-tex-setup-height"/);
  assert.match(html, /id="paint-tex-bg-uv"/);
  assert.match(html, /id="paint-tex-bg-solid"/);
  assert.match(html, /id="btn-paint-create-tex"/);
});

test('Multimalla: getSculptTargets, getPaintTargets y getEditableTargets incluyen todas las mallas visibles y omiten ocultas', () => {
  const prevUserObjects = sceneStore.userObjects;
  const prevSelected = sceneStore.selected;
  const prevSelectedList = sceneStore.selectedList;

  try {
    const mA = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    mA.name = 'Malla A';
    const mB = new Mesh(new SphereGeometry(0.6, 12, 8), new StandardMaterial());
    mB.name = 'Malla B';
    const hiddenMesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    hiddenMesh.visible = false;
    const hiddenFolder = new Object3D();
    hiddenFolder.visible = false;
    const childInsideHiddenFolder = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    hiddenFolder.add(childInsideHiddenFolder);

    sceneStore.userObjects = [mA, mB, hiddenMesh, hiddenFolder];
    sceneStore.selected = mA;
    sceneStore.selectedList = [mA];

    const sculptTargets = getSculptTargets();
    assert.deepEqual(sculptTargets, [mA, mB]);

    const paintTargets = getPaintTargets();
    assert.deepEqual(paintTargets, [mA, mB]);

    const editableTargets = getEditableTargets();
    assert.deepEqual(editableTargets, [mA, mB]);
  } finally {
    sceneStore.userObjects = prevUserObjects;
    sceneStore.selected = prevSelected;
    sceneStore.selectedList = prevSelectedList;
  }
});

test('MeshEditor._pickSwitchTarget y tap en viewport cambian de malla editable en modo Edición', () => {
  const mA = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
  mA.name = 'Cubo A';
  mA.position.set(-4, 0, 0);
  mA.updateMatrixWorld();

  const mB = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
  mB.name = 'Cubo B';
  mB.position.set(0, 0, 0);
  mB.updateMatrixWorld();

  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(0, 0, 6);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  cam.updateProjection();

  const listeners = new Map();
  const prevWin = globalThis.window;
  const winListeners = new Map();
  globalThis.window = {
    addEventListener(type, fn) { winListeners.set(type, fn); },
    removeEventListener(type) { winListeners.delete(type); },
  };

  const fakeEl = {
    clientWidth: 400,
    clientHeight: 400,
    style: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture: () => false,
  };

  const switched = [];
  const editor = new MeshEditor({ enabled: true });
  editor.setMesh(mA);
  editor._W = 400;
  editor._H = 400;

  try {
    editor.attach({
      domElement: fakeEl,
      getCamera: () => cam,
      getSwitchTargets: () => [mA, mB],
      onSwitchMesh: (mesh) => {
        switched.push(mesh);
        editor.setMesh(mesh);
      },
    });

    // Click en el centro del canvas (200, 200) apunta a mB en (0,0,0), fuera de mA (-4,0,0)
    const pd = listeners.get('pointerdown');
    const pu = winListeners.get('pointerup');
    assert.ok(pd && pu);

    pd({
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      clientX: 200,
      clientY: 200,
      shiftKey: false,
      target: fakeEl,
      stopImmediatePropagation() {},
      preventDefault() {},
    });
    pu({
      type: 'pointerup',
      pointerId: 1,
      pointerType: 'mouse',
      clientX: 200,
      clientY: 200,
      shiftKey: false,
    });

    assert.equal(switched.length, 1);
    assert.equal(switched[0], mB);
    assert.equal(editor.mesh, mB);
  } finally {
    editor.detach();
    if (prevWin !== undefined) globalThis.window = prevWin;
    else delete globalThis.window;
  }
});

test('Regresiones corregidas: poleLocal undo/redo/cancel, OBJExporter MTL sin texturas, ramp_stop_pos, GPUResources, escapeHtml y sw.js', async () => {
  const { escapeHtml } = await import('../editor/dom.js');
  const { OBJExporter } = await import('../src/modules/exporters.js');
  const { packGraphUniformParams } = await import('../src/shaders/ShaderNodeCompiler.js');
  const { beginDrag } = await import('../src/gizmo/GizmoTransform.js');
  const { GizmoBase } = await import('../src/gizmo/GizmoBase.js');
  const { Rigger } = await import('../src/modules/rigging.js');
  const { Bone } = await import('../src/objects/Bone.js');
  const { Skeleton } = await import('../src/objects/Skeleton.js');

  // 1) escapeHtml neutraliza etiquetas HTML maliciosas
  assert.equal(escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');

  // 2) OBJExporter.parseWithMaterials con includeTextures:false sigue generando MTL
  const box = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xff3366, shininess: 30 }));
  box.name = 'CuboMat';
  const objOut = new OBJExporter().parseWithMaterials(box, {
    mtlFilename: 'custom.mtl',
    includeTextures: false,
  });
  assert.match(objOut.obj, /^mtllib custom\.mtl/m);
  assert.match(objOut.mtl, /^newmtl /m);
  assert.doesNotMatch(objOut.obj, /^vt /m);

  // 3) ShaderNodeCompiler packGraphUniformParams soporta ramp_stop_pos
  const fakeGraph = {
    nodes: [
      {
        id: 'ramp1',
        type: 'color_ramp',
        params: {
          stops: [
            { pos: 0.25, color: '#ffffff' },
            { pos: 0.85, color: '#000000' },
          ],
        },
      },
    ],
    links: [],
  };
  const packed = packGraphUniformParams(fakeGraph, [
    { nodeId: 'ramp1', kind: 'ramp_stop_pos', stopIndex: 1, startSlot: 62, length: 1 },
  ]);
  assert.ok(Math.abs(packed[62] - 0.85) < 1e-6);

  // 4) GPUResources.getBoneBuffer / getMorphData no incrementan info.memory.textures
  const prevGpuBufUsage = globalThis.GPUBufferUsage;
  globalThis.GPUBufferUsage = { STORAGE: 0x80, COPY_DST: 0x08 };
  try {
    const res = Object.create(GPUResources.prototype);
    res.b = { renderer: { info: { memory: { textures: 0 } } } };
    res.device = {
      createBuffer: () => ({ destroy() {} }),
      queue: { writeBuffer() {} },
    };
    res._boneBufs = new WeakMap();
    res._morphBufs = new WeakMap();
    res._group1Cache = new Map();

    const sk = new Skeleton([new Bone('Root')]);
    res.getBoneBuffer(sk);
    assert.equal(res.b.renderer.info.memory.textures, 0);

    const g = new BoxGeometry(1, 1, 1);
    g.morphAttributes.position = [{ array: new Float32Array(g.vertexCount * 3), version: 1 }];
    res.getMorphData(g);
    assert.equal(res.b.renderer.info.memory.textures, 0);
  } finally {
    if (prevGpuBufUsage === undefined) delete globalThis.GPUBufferUsage;
    else globalThis.GPUBufferUsage = prevGpuBufUsage;
  }

  // 5) HistoryManager undo/redo y GizmoBase.cancel restauran chain.poleLocal
  assert.equal(typeof beginDrag, 'function');
  const rigRoot = Rigger.createSampleIkModel();
  const chain = rigRoot.userData.ikRig.chains[0];
  const origPole = { ...chain.poleLocal };
  const movedPole = { x: 0.1, y: 0.2, z: -0.9 };
  const hm = new HistoryManager();
  chain.poleLocal = { ...movedPole };
  hm.push({
    type: 'transform',
    os: [chain.upper, chain.mid, chain.end],
    before: [chain.upper, chain.mid, chain.end].map((b) => HistoryManager.snapshotTransform(b)),
    after: [chain.upper, chain.mid, chain.end].map((b) => HistoryManager.snapshotTransform(b)),
    ikPolePatch: { chain, before: origPole, after: movedPole },
  });
  hm.undo();
  assert.deepEqual(chain.poleLocal, origPole);
  hm.redo();
  assert.deepEqual(chain.poleLocal, movedPole);

  const fakeGizmo = Object.create(GizmoBase.prototype);
  fakeGizmo.drag = {
    st: [{ o: chain.upper }, { o: chain.mid }, { o: chain.end }],
    before: [chain.upper, chain.mid, chain.end].map((b) => GizmoBase.prototype._local(b)),
    ikMatch: { chain, role: 'pole' },
    ikPoleBefore: { ...origPole },
    ctrl: true,
    id: 1,
  };
  fakeGizmo.domElement = { hasPointerCapture: () => false };
  fakeGizmo._fire = () => {};
  chain.poleLocal = { x: 0.5, y: 0.5, z: 0.5 };
  fakeGizmo.cancel();
  assert.deepEqual(chain.poleLocal, origPole);

  // 6) sw.js precachea módulos de shaders por nodos y partículas
  const swText = fs.readFileSync(path.resolve(process.cwd(), 'sw.js'), 'utf8');
  for (const modPath of [
    './styles/shader-editor.css',
    './editor/shaderController.js',
    './src/materials/NodeShaderMaterial.js',
    './src/objects/ParticleEmitter.js',
    './src/shaders/ShaderNodeCompiler.js',
    './src/shaders/ShaderNodeRegistry.js',
  ]) {
    assert.ok(swText.includes(`'${modPath}'`), `sw.js debe precachear ${modPath}`);
  }
});

test('getSsaaJitterSamples genera muestras centradas (RGSS 4x y Halton 8x)', async () => {
  const { getSsaaJitterSamples } = await import('../src/render/Renderer.js');

  assert.deepEqual(getSsaaJitterSamples(1), [[0, 0]]);

  const s4 = getSsaaJitterSamples(4);
  assert.equal(s4.length, 4);
  let mx4 = 0, my4 = 0;
  for (const [x, y] of s4) {
    assert.ok(x > -0.5 && x < 0.5);
    assert.ok(y > -0.5 && y < 0.5);
    mx4 += x;
    my4 += y;
  }
  assert.ok(Math.abs(mx4 / 4) < 1e-6);
  assert.ok(Math.abs(my4 / 4) < 1e-6);

  const s8 = getSsaaJitterSamples(8);
  assert.equal(s8.length, 8);
  let mx8 = 0, my8 = 0;
  const seen = new Set();
  for (const [x, y] of s8) {
    mx8 += x;
    my8 += y;
    seen.add(`${x.toFixed(6)},${y.toFixed(6)}`);
  }
  assert.equal(seen.size, 8);
  assert.ok(Math.abs(mx8 / 8) < 1e-6);
  assert.ok(Math.abs(my8 / 8) < 1e-6);
});

test('Renderer.captureBlob activa detailMaps, 8x SSAA, shadowScale >= 2 en 4K, reutiliza shadowMap y restaura el visor', async () => {
  const r = new Renderer({
    _deferBackend: true,
    canvas: { width: 640, height: 360, clientWidth: 640, clientHeight: 360, style: {} },
  });
  r.detailMapsEnabled = false;
  r.shadowScale = 1;

  const offCalls = [];
  const ssaaCalls = [];
  const times = [];
  const proj8Values = [];
  let endOffCount = 0;
  let shadowRenders = 0;
  let shadowReuses = 0;

  r.backend = {
    type: 'webgpu',
    supportsNativeSsaa: true,
    supportsOffscreenCapture: true,
    isContextLost: () => false,
    getCapabilities: () => ({ maxTextureSize: 8192, maxRenderbufferSize: 8192, maxViewportWidth: 8192, maxViewportHeight: 8192 }),
    getShadowMapSize: (l) => (l?.shadow?.mapSize || 1024) * (r.shadowScale || 1),
    beginOffscreenCapture(w, h, opts) { offCalls.push({ w, h, opts }); return true; },
    beginSsaaPass(idx, count) { ssaaCalls.push([idx, count]); },
    endOffscreenCapture() { endOffCount++; },
    renderShadowMap: () => { shadowRenders++; return { texture: {}, matrix: r._globals.uShadowMatrix, size: 2048 }; },
    reuseShadowMap: () => { shadowReuses++; return { texture: {}, matrix: r._globals.uShadowMatrix, size: 2048 }; },
    beginMainPass() {
      times.push(r._globals.uTime);
      proj8Values.push(r._globals.uProjection[8]);
    },
    drawItem() {},
    endMainPass() {},
    copyCanvasTo2D() {},
  };

  const scene = new Scene();
  const sun = new DirectionalLight(0xffffff, 1.5);
  sun.castShadow = true;
  scene.add(sun);

  const cam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
  cam.updateProjection();
  const origProj8 = cam.projectionMatrix.elements[8];
  const vpCam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
  const outCanvas = {
    width: 0,
    height: 0,
    toBlob(cb) { cb({ size: 123, type: 'image/png' }); },
  };

  const blob = await r.captureBlob(scene, cam, 3840, 2160, {
    targetCanvas: outCanvas,
    viewportCamera: vpCam,
  });

  assert.equal(blob.size, 123);
  assert.equal(offCalls.length, 1);
  assert.equal(offCalls[0].w, 3840);
  assert.equal(offCalls[0].h, 2160);
  assert.equal(offCalls[0].opts.supersample, 8);
  assert.equal(offCalls[0].opts.offscreenMsaa, true);
  assert.equal(ssaaCalls.length, 8);
  assert.deepEqual(ssaaCalls[0], [0, 8]);
  assert.deepEqual(ssaaCalls[7], [7, 8]);

  // 8 passes de captura + 1 re-render del viewportCamera
  assert.equal(times.length, 9);
  for (let i = 1; i < 8; i++) {
    assert.equal(times[i], times[0], 'SSAA debe congelar uTime entre sub-muestras');
  }
  assert.equal(new Set(proj8Values.slice(0, 8)).size, 8, 'Cada sub-muestra SSAA debe usar un jitter único');
  assert.equal(shadowRenders, 1, 'Shadow map se renderiza solo en la primera sub-muestra');
  assert.equal(shadowReuses, 7, 'Las 7 sub-muestras restantes deben reutilizar el shadow map');
  assert.equal(endOffCount, 1);

  // Estado del visor restaurado por completo
  assert.equal(r.detailMapsEnabled, false);
  assert.equal(r.shadowScale, 1);
  assert.equal(cam.projectionMatrix.elements[8], origProj8);
});

test('GPUPipelineCache y GPUBackend configuran MSAA 4x, lo desactivan en móvil 4K+SSAA y liberan extras al finalizar', async () => {
  const { GPUPipelineCache } = await import('../src/render/WebGPU/GPUDevice.js');

  const prevShaderStage = globalThis.GPUShaderStage;
  globalThis.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
  try {
    const createdPipes = [];
    const recordedPasses = [];
    const fakeDevice = {
      createBindGroupLayout: () => ({}),
      createPipelineLayout: () => ({}),
      createShaderModule: ({ code }) => ({ code }),
      createRenderPipeline: (desc) => { createdPipes.push(desc); return { getBindGroupLayout: () => ({}) }; },
      createCommandEncoder: () => ({
        beginRenderPass: (desc) => {
          recordedPasses.push(desc);
          return { setViewport() {}, setBindGroup() {}, setPipeline() {}, draw() {}, end() {} };
        },
        finish: () => ({}),
      }),
      queue: { submit() {}, writeBuffer() {} },
    };

    const pipes = new GPUPipelineCache(fakeDevice, 'bgra8unorm');
    pipes.getRenderPipeline({
      cacheKey: 'std|ms4',
      wgslTemplate: '@vertex fn vs_main(@location(0) p: vec3<f32>) -> @builtin(position) vec4<f32> { return vec4<f32>(p, 1.0); }\n@fragment fn fs_main() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }',
      defines: {},
      instanced: false,
      srgb: true,
      custom: true,
      texMask: 0,
      attrInfo: { hasNormal: false, hasUv: false, colorSize: 0, hasUv1: false },
      topology: 'triangle-list',
      cullMode: 'back',
      blendMode: 'none',
      depthTest: true,
      depthWrite: true,
      colorFormat: 'bgra8unorm',
      depthFormat: 'depth24plus',
      sampleCount: 4,
    });
    pipes.getSkyPipeline({
      wgslTemplate: '@vertex fn vs_main() -> @builtin(position) vec4<f32> { return vec4<f32>(0.0); }\n@fragment fn fs_main() -> @location(0) vec4<f32> { return vec4<f32>(0.0); }',
      srgb: true,
      colorFormat: 'bgra8unorm',
      depthFormat: 'depth24plus',
      sampleCount: 4,
    });

    assert.equal(createdPipes.length, 2);
    assert.deepEqual(createdPipes[0].multisample, { count: 4 });
    assert.deepEqual(createdPipes[1].multisample, { count: 4 });

    // GPUBackend endMainPass MSAA + mobile 4K SSAA skip + disposeRecCaptureExtras
    const msaaView = { tag: 'msaaColor' };
    const swapView = { tag: 'swap' };
    let msaaQueries = 0;
    let extrasDisposed = 0;
    const backend = Object.create(GPUBackend.prototype);
    backend.renderer = {
      isMobile: false,
      _quality: 'high',
      _colorSpace: 'srgb',
      _fogOn: false,
      _shadowOn: false,
      _skyOn: false,
      _globals: { uEnvHasMap: 0, uEnvMap: null },
      _frame: 1,
      info: { calls: 0, triangles: 0, lines: 0, points: 0 },
      domElement: { width: 1920, height: 1080 },
    };
    backend.device = fakeDevice;
    backend.pipes = pipes;
    backend.presentationFormat = 'bgra8unorm';
    backend._antialias = true;
    backend.context = { getCurrentTexture: () => ({ width: 1920, height: 1080, createView: () => swapView }) };
    backend.res = {
      getMainDepthView: () => ({ tag: 'mainDepth' }),
      getRecDepthView: () => ({ tag: 'recDepth' }),
      getMsaaViews: () => { msaaQueries++; return { colorView: msaaView, depthView: { tag: 'msaaDepth' }, samples: 4 }; },
      disposeRecCaptureExtras: () => { extrasDisposed++; },
      beginFrame() {},
      flushArenas() {},
    };
    backend._uploadGlobals = () => {};
    backend._createGroup0 = () => ({});
    backend._pendingDraws = [];
    backend._shadowDraws = [];
    backend._clearRGB = [0, 0, 0];

    backend.beginMainPass([0, 0, 0], null);
    backend.endMainPass();
    assert.equal(msaaQueries, 1);
    assert.equal(recordedPasses[0].colorAttachments[0].view, msaaView);
    assert.equal(recordedPasses[0].colorAttachments[0].resolveTarget, swapView);
    assert.equal(recordedPasses[0].colorAttachments[0].storeOp, 'discard');

    // Móvil en 4K con SSAA 8x evita MSAA 4x adicional para no agotar VRAM
    recordedPasses.length = 0;
    msaaQueries = 0;
    backend.renderer.isMobile = true;
    backend._offscreenCapture = { w: 3840, h: 2160, pixelReadback: false, ssaaCount: 8, passIdx: 0 };
    backend.res.getSsaaTargets = () => ({ sampleView: { tag: 'ssaaSample' }, accumView: { tag: 'ssaaAccum' } });
    backend._encodeSsaaPasses = () => {};
    backend.beginMainPass([0, 0, 0], null);
    backend.endMainPass();
    assert.equal(msaaQueries, 0);
    assert.equal(recordedPasses[0].colorAttachments[0].resolveTarget, undefined);

    backend.endOffscreenCapture();
    assert.equal(extrasDisposed, 1);
  } finally {
    if (prevShaderStage === undefined) delete globalThis.GPUShaderStage;
    else globalThis.GPUShaderStage = prevShaderStage;
  }
});

test('GL2Backend captura offscreen con SSAA lineal CPU LUT, lee resolveFbo con flip-Y y libera buffers', () => {
  const blits = [];
  const viewports = [];
  let disposedCaps = 0;
  const backend = Object.create(GL2Backend.prototype);
  backend.renderer = { _colorSpace: 'srgb', isMobile: false, domElement: { width: 2, height: 2 } };
  backend._antialias = true;
  backend._st = { depthWrite: true };

  // Textura 2x2: pixel bottom-left (GL y=0,x=0) alterna rojo=255 y rojo=0 en 2 pasadas
  let passRead = 0;
  const gl = {
    FRAMEBUFFER: 0x8d40,
    READ_FRAMEBUFFER: 0x8ca8,
    DRAW_FRAMEBUFFER: 0x8ca9,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x0100,
    NEAREST: 0x2600,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    drawingBufferWidth: 1,
    drawingBufferHeight: 1,
    isContextLost: () => false,
    clearColor() {},
    bindFramebuffer() {},
    viewport(x, y, w, h) { viewports.push([x, y, w, h]); },
    depthMask() {},
    clear() {},
    blitFramebuffer(...args) { blits.push(args); },
    readPixels(x, y, w, h, fmt, type, out) {
      out.fill(0);
      // En GL (y=0 es fila inferior), ponemos rojo=255 en pasa 0, rojo=0 en pasa 1
      out[0] = passRead === 0 ? 255 : 0;
      out[3] = 255;
      passRead++;
    },
  };
  backend.gl = gl;
  backend.res = {
    getCaptureBuffers: (w, h) => ({
      w,
      h,
      samples: 4,
      msaaFbo: { id: 'msaa' },
      resolveFbo: { id: 'resolve' },
      renderFbo: { id: 'msaa' },
      accumFbo: null,
    }),
    disposeCaptureBuffers: () => { disposedCaps++; },
  };

  assert.equal(backend.beginOffscreenCapture(2, 2, { supersample: 2, offscreenMsaa: true }), true);

  backend.beginSsaaPass(0, 2);
  backend.beginMainPass([0, 0, 0], null);
  backend.endMainPass();

  backend.beginSsaaPass(1, 2);
  backend.beginMainPass([0, 0, 0], null);
  backend.endMainPass();

  assert.equal(blits.length, 2, 'Cada pasada debe resolver MSAA -> resolveFbo');
  assert.deepEqual(viewports, [[0, 0, 2, 2], [0, 0, 2, 2]]);

  let putData = null;
  const outCanvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img) => { putData = img.data; },
    }),
  };
  backend.copyCanvasTo2D(outCanvas, 2, 2, { opaque: true });
  assert.ok(putData);
  // GL row 0 debe terminar en la fila inferior de Canvas 2D (y=1 -> índice 2*4 = 8)
  assert.equal(putData[0], 0);
  // Promedio lineal de sRGB 1.0 y 0.0 -> 0.5 lineal -> ~188 sRGB (no ~128 en gamma)
  assert.ok(putData[8] >= 184 && putData[8] <= 191, `Esperado promedio lineal ~188 sRGB, recibido ${putData[8]}`);
  assert.equal(putData[11], 255);

  backend.endOffscreenCapture();
  assert.equal(disposedCaps, 1);
});

test('Shaders de cielo nocturno SKY_FRAG y SKY_WGSL usan estrellas circulares centradas dentro de la celda', async () => {
  const { SKY_FRAG } = await import('../src/shaders/GLSL/builtin.js');
  const { SKY_WGSL } = await import('../src/shaders/WGSL/builtin.js');

  for (const src of [SKY_FRAG, SKY_WGSL]) {
    assert.match(src, /center\s*=.*0\.25.*0\.5\s*\*\s*rnd/);
    assert.match(src, /length\s*\(\s*f\s*-\s*center\s*\)/);
    assert.match(src, /smoothstep\s*\(\s*0\.22\s*,\s*0\.02\s*,\s*dist\s*\)/);
  }
});

test('GPUBackend omite MSAA en vivo en móvil con quality="auto" y mantiene MSAA en escritorio o quality="high"', () => {
  const runCase = ({ isMobile, quality }) => {
    let sampleCountCaptured = null;
    let msaaCalls = 0;
    const makePass = () => ({
      setViewport() {},
      setBindGroup() {},
      setPipeline() {},
      draw() {},
      end() {},
    });
    const fakeGpu = Object.create(GPUBackend.prototype);
    fakeGpu.renderer = {
      neutralLighting: false,
      _colorSpace: 'srgb',
      _fogOn: false,
      _shadowOn: false,
      _skyOn: false,
      _quality: quality,
      isMobile,
      _globals: { uEnvHasMap: 0, uEnvMap: null },
      _frame: 1,
      _isGpuSkin: () => false,
      _hasMorph: () => false,
      info: { calls: 0, triangles: 0, lines: 0, points: 0 },
      domElement: { width: 1280, height: 720 },
    };
    fakeGpu.device = {
      createCommandEncoder: () => ({ beginRenderPass: () => makePass(), finish: () => ({}) }),
      queue: { submit() {} },
    };
    fakeGpu.presentationFormat = 'bgra8unorm';
    fakeGpu.context = { getCurrentTexture: () => ({ width: 1280, height: 720, createView: () => ({}) }) };
    fakeGpu._antialias = true;
    fakeGpu.pipes = {
      getRenderPipeline(opts) {
        sampleCountCaptured = opts.sampleCount;
        return { pipeline: {}, slotNames: ['position'] };
      },
    };
    fakeGpu.res = {
      getMainDepthView: () => ({}),
      getMsaaViews: () => {
        msaaCalls++;
        return { colorView: {}, depthView: {} };
      },
      getGeometry: () => ({ attrInfo: { hasNormal: true, hasUv: false, colorSize: 0, hasUv1: false } }),
      objArena: { alloc: () => ({ slabIdx: 0, buffer: {}, dynamicOffset: 0 }) },
      matArena: { alloc: () => ({ dynamicOffset: 0 }) },
      beginFrame() {},
      flushArenas() {},
      writeMaterialUniforms() {},
      getGroup1BindGroup: () => ({}),
      getGroup2BindGroup: () => ({}),
    };
    fakeGpu._writeObjectUniforms = () => {};
    fakeGpu._getTexMask = () => 0;
    fakeGpu._uploadGlobals = () => {};
    fakeGpu._createGroup0 = () => ({});
    fakeGpu._resolveWgslTemplate = () => ({ template: '', custom: false });
    fakeGpu._bindVertexAndDraw = () => {};
    fakeGpu._pendingDraws = [];
    fakeGpu._shadowDraws = [];
    fakeGpu._clearRGB = [0, 0, 0];

    const mat = new StandardMaterial({ color: 0xffffff });
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), mat);
    fakeGpu.beginMainPass([0, 0, 0], null);
    fakeGpu.drawItem({ mesh, material: mat });
    fakeGpu.endMainPass();
    return { sampleCountCaptured, msaaCalls };
  };

  assert.deepEqual(runCase({ isMobile: true, quality: 'auto' }), { sampleCountCaptured: 1, msaaCalls: 0 });
  assert.deepEqual(runCase({ isMobile: false, quality: 'auto' }), { sampleCountCaptured: 4, msaaCalls: 1 });
  assert.deepEqual(runCase({ isMobile: true, quality: 'high' }), { sampleCountCaptured: 4, msaaCalls: 1 });
});

test('GPUResources.getGroup2BindGroup cachea materiales texturizados e invalida al cambiar textura o epoch', () => {
  let bgCreated = 0;
  const fakeRes = Object.create(GPUResources.prototype);
  fakeRes._g2Epoch = 1;
  fakeRes._matBg2Fast = new WeakMap();
  fakeRes._group2Cache = new Map();
  fakeRes._tex = new Map();
  fakeRes.b = {
    pipes: {
      getGroup2Layout: () => ({}),
    },
  };
  fakeRes.device = {
    createBindGroup: () => ({ id: ++bgCreated }),
  };

  const viewA = {};
  const viewB = {};
  const samp = {};
  const texA = { id: 'A' };
  const texB = { id: 'B' };
  fakeRes.getTextureResource = (tex) => {
    if (tex === texA) return { view: viewA, sampler: samp };
    return { view: viewB, sampler: samp };
  };

  const mat = new StandardMaterial({ color: 0xffffff });
  mat.map = texA;
  const matSlot = { slabIdx: 0, buffer: {} };

  const bg1 = fakeRes.getGroup2BindGroup(mat, 1, matSlot);
  const bg2 = fakeRes.getGroup2BindGroup(mat, 1, matSlot);
  assert.equal(bg1, bg2);
  assert.equal(bgCreated, 1, 'Segundo frame con misma textura debe reutilizar bindGroup en caché');

  // Al cambiar de textura, debe generar un nuevo bindGroup y volver a cachearlo
  mat.map = texB;
  const bg3 = fakeRes.getGroup2BindGroup(mat, 1, matSlot);
  const bg4 = fakeRes.getGroup2BindGroup(mat, 1, matSlot);
  assert.notEqual(bg3, bg1);
  assert.equal(bg3, bg4);
  assert.equal(bgCreated, 2);

  // _invalidateGroup2Cache fuerza revalidación contra getTextureResource tras recargar vista
  const viewB2 = {};
  fakeRes.getTextureResource = () => ({ view: viewB2, sampler: samp });
  fakeRes._invalidateGroup2Cache();
  const bg5 = fakeRes.getGroup2BindGroup(mat, 1, matSlot);
  assert.notEqual(bg5, bg3);
  assert.equal(bgCreated, 3);
});

test('MIPMAP_BLIT_WGSL usa promedio ponderado por alpha y subidas WebGL2/WebGPU desactivan premultipliedAlpha', async () => {
  const { MIPMAP_BLIT_WGSL } = await import('../src/shaders/WGSL/compute.js');
  assert.ok(!MIPMAP_BLIT_WGSL.includes('uSamp'), 'MIPMAP_BLIT_WGSL no debe depender de sampler bilinear');
  assert.match(MIPMAP_BLIT_WGSL, /textureLoad\s*\(\s*uTex/);
  assert.match(MIPMAP_BLIT_WGSL, /\/\s*aSum/);

  const gl2ResSrc = fs.readFileSync(path.resolve('src/render/WebGL2/GL2Resources.js'), 'utf8');
  const premultFalseMatches = gl2ResSrc.match(/UNPACK_PREMULTIPLY_ALPHA_WEBGL\s*,\s*false/g) || [];
  assert.ok(premultFalseMatches.length >= 3, 'GL2Resources debe desactivar UNPACK_PREMULTIPLY_ALPHA_WEBGL en todas las rutas de subida');

  const gpuResSrc = fs.readFileSync(path.resolve('src/render/WebGPU/GPUResources.js'), 'utf8');
  assert.match(gpuResSrc, /premultipliedAlpha\s*:\s*false/);
  assert.match(gpuResSrc, /premultiplyAlpha\s*:\s*'none'/);
});

test('EditableMesh.raycastFace soporta n-gon (>= 5 vértices) sin ReferenceError de _vD', async () => {
  const { Mat4, Vec3 } = await import('../made3d.module.js');
  const pentagon = new EditableMesh(
    [
      { x: 0, y: 1, z: 0 },
      { x: -0.95, y: 0.31, z: 0 },
      { x: -0.59, y: -0.81, z: 0 },
      { x: 0.59, y: -0.81, z: 0 },
      { x: 0.95, y: 0.31, z: 0 },
    ],
    [[0, 1, 2, 3, 4]]
  );
  const hit = pentagon.raycastFace(
    { origin: new Vec3(0, 0, 3), direction: new Vec3(0, 0, -1) },
    new Mat4()
  );
  assert.ok(hit, 'Debe impactar el pentágono frontal');
  assert.equal(hit.faceIndex, 0);
  assert.ok(Math.abs(hit.t - 3) < 1e-4);
});

test('Correcciones de auditoría: popovers importa setStatus, app.js usa spinObjects.size, BufferAttribute guarda normalized y no hay fullscreen forzado', async () => {
  const { BufferAttribute } = await import('../made3d.module.js');
  const normAttr = new BufferAttribute(new Uint8Array([255, 0, 128]), 3, true);
  assert.equal(normAttr.normalized, true);
  assert.equal(new BufferAttribute(new Float32Array([1, 2, 3]), 3).normalized, false);

  const popoversSrc = fs.readFileSync(path.resolve('editor/ui/popovers.js'), 'utf8');
  assert.match(popoversSrc, /import\s*\{[^}]*\bsetStatus\b[^}]*\}\s*from\s*'\.\.\/dom\.js'/);

  const appSrc = fs.readFileSync(path.resolve('pages/app.js'), 'utf8');
  assert.equal(appSrc.includes('spinObjects.length'), false);
  assert.match(appSrc, /spinObjects\.size\s*===\s*0/);

  const riggerSrc = fs.readFileSync(path.resolve('src/objects/Rigger.js'), 'utf8');
  assert.equal(riggerSrc.includes('obj.updateMatrixWorld(true, true)'), false);

  for (const rel of ['index.html', 'studio.html', 'settings.html', 'editor/ui/pageTransition.js']) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.equal(src.includes('requestFullscreen'), false, `${rel} no debe invocar requestFullscreen`);
  }

  const settingsHtml = fs.readFileSync(path.resolve('settings.html'), 'utf8');
  assert.match(settingsHtml, /id="btn-pref-display-normal"/);
  assert.match(settingsHtml, /id="btn-pref-display-fullscreen"/);

  const studioHtml = fs.readFileSync(path.resolve('studio.html'), 'utf8');
  assert.match(studioHtml, /id="btn-studio-display-mode"/);
});


