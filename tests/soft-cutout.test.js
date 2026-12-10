import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Scene,
  Mesh,
  BoxGeometry,
  PerspectiveCamera,
  BasicMaterial,
  StandardMaterial,
  Object3D,
} from '../made3d.module.js';
import { Material } from '../src/materials/Material.js';
import {
  ToonMaterial,
  HologramMaterial,
  MatcapMaterial,
  FresnelMaterial,
  DissolveMaterial,
} from '../src/materials/StylizedMaterials.js';
import { NodeShaderMaterial } from '../src/materials/NodeShaderMaterial.js';
import { convertMaterial } from '../src/materials/convertMaterial.js';
import { Renderer } from '../src/render/Renderer.js';
import { GL2Backend } from '../src/render/WebGL2/GL2Backend.js';
import { GPUBackend } from '../src/render/WebGPU/GPUBackend.js';
import { writeMaterialUniformSlot } from '../src/render/WebGPU/GPUArenas.js';
import { buildSource } from '../src/shaders/GLSL/prelude.js';
import { BASIC_FRAG, STANDARD_FRAG, SHADOW_FRAG } from '../src/shaders/GLSL/builtin.js';
import {
  TOON_FRAG,
  HOLOGRAM_FRAG,
  MATCAP_FRAG,
  FRESNEL_FRAG,
  DISSOLVE_FRAG,
} from '../src/shaders/GLSL/stylized.js';
import { preprocessWgsl } from '../src/shaders/WGSL/prelude.js';
import { BASIC_WGSL, STANDARD_WGSL, SHADOW_WGSL } from '../src/shaders/WGSL/builtin.js';
import {
  TOON_WGSL,
  HOLOGRAM_WGSL,
  MATCAP_WGSL,
  FRESNEL_WGSL,
  DISSOLVE_WGSL,
} from '../src/shaders/WGSL/stylized.js';
import { GLTFExporter } from '../src/modules/exporters.js';
import { GLTFLoader } from '../src/loaders/GLTFLoader.js';
import { serializeMaterialPool, deserializeMaterialEntry } from '../editor/project/serializer/materials.js';

function createHeadlessRenderer() {
  const r = new Renderer({ _deferBackend: true, canvas: {} });
  const drawn = [];
  const shadowCasters = [];
  r.backend = {
    type: 'headless',
    isContextLost: () => false,
    getCapabilities: () => ({ maxTextureSize: 4096, maxRenderbufferSize: 4096, maxViewportWidth: 4096, maxViewportHeight: 4096 }),
    getShadowMapSize: (light) => light?.shadow?.mapSize || 1024,
    beginMainPass: () => {},
    drawItem: (item) => {
      drawn.push({
        mesh: item.mesh,
        material: item.material,
        alphaPass: item.alphaPass,
        depth: item.depth,
      });
    },
    endMainPass: () => {},
    renderShadowMap: (_light, casters) => {
      shadowCasters.push(...casters);
      return null;
    },
  };
  return { renderer: r, drawn, shadowCasters };
}

test('Material y variantes mantienen softCutout mutuamente exclusivo con transparent y preservan estado en setOpacity/clone/convertMaterial', () => {
  const std = new StandardMaterial({ color: 0xffffff, softCutout: true });
  assert.equal(std.softCutout, true);
  assert.equal(std.transparent, false);
  assert.equal(std.depthWrite, true);
  assert.equal(std.alphaTest, 0.5);
  assert.equal(std.getDefines().USE_ALPHATEST, 1);
  assert.ok(std.programKey.includes(':at'));

  std.updateUniforms();
  assert.equal(std.uniforms.uAlphaCutoff, 0.5);

  std.setOpacity(0.65);
  assert.equal(std.opacity, 0.65);
  assert.equal(std.transparent, false);
  assert.equal(std.softCutout, true);

  const cloned = std.clone();
  assert.equal(cloned.softCutout, true);
  assert.equal(cloned.transparent, false);
  assert.equal(cloned.alphaTest, 0.5);
  assert.equal(cloned.opacity, 0.65);

  const toon = convertMaterial(std, 'toon');
  assert.equal(toon.softCutout, true);
  assert.equal(toon.transparent, false);
  assert.equal(toon.alphaTest, 0.5);

  const holo = convertMaterial(std, 'hologram');
  assert.equal(holo.softCutout, false);
  assert.equal(holo.transparent, true);

  std.transparent = true;
  assert.equal(std.softCutout, false);
  assert.equal(std.transparent, true);

  const base = new Material({ softCutout: true, transparent: true, opacity: 0.4 });
  assert.equal(base.softCutout, true);
  assert.equal(base.transparent, false);

  const nodeMat = new NodeShaderMaterial({ softCutout: true });
  nodeMat.setGraph({
    ...nodeMat.graph,
    nodes: nodeMat.graph.nodes.map((n) => (
      n.type === 'principled'
        ? { ...n, inputValues: { ...n.inputValues, alpha: 0.5 } }
        : n
    )),
  });
  assert.equal(nodeMat.softCutout, true);
  assert.equal(nodeMat.transparent, false);
  nodeMat.softCutout = false;
  assert.equal(nodeMat.transparent, true);
});

test('Renderer encola mallas softCutout en dos pases (core en opacos y fringe en transparentes) sin romper wireframe ni sombras', () => {
  const { renderer, drawn } = createHeadlessRenderer();
  const scene = new Scene();
  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(0, 0, 10);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();

  const furMat = new StandardMaterial({ color: 0xd97706, softCutout: true, alphaTest: 0.45 });
  const furMesh = new Mesh(new BoxGeometry(1, 1, 1), furMat);
  furMesh.position.set(0, 0, 2);
  scene.add(furMesh);

  const backSolid = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0x3b82f6 }));
  backSolid.position.set(0, 0, -2);
  scene.add(backSolid);

  const blendMat = new StandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 });
  const blendMesh = new Mesh(new BoxGeometry(1, 1, 1), blendMat);
  blendMesh.position.set(0, 0, 0);
  scene.add(blendMesh);

  const wireMat = new StandardMaterial({ color: 0x22c55e, softCutout: true, wireframe: true });
  const wireMesh = new Mesh(new BoxGeometry(1, 1, 1), wireMat);
  wireMesh.position.set(2, 0, 0);
  scene.add(wireMesh);

  renderer.render(scene, cam);

  const furDraws = drawn.filter((d) => d.mesh === furMesh);
  assert.equal(furDraws.length, 2);
  assert.equal(furDraws[0].alphaPass, 'core');
  assert.equal(furDraws[1].alphaPass, 'fringe');

  // Core debe dibujarse en la fase opaca (antes que cualquier blend), y fringe en la fase transparente
  const blendIdx = drawn.findIndex((d) => d.mesh === blendMesh);
  const coreIdx = drawn.findIndex((d) => d.mesh === furMesh && d.alphaPass === 'core');
  const fringeIdx = drawn.findIndex((d) => d.mesh === furMesh && d.alphaPass === 'fringe');
  assert.ok(coreIdx >= 0 && coreIdx < blendIdx);
  assert.ok(fringeIdx > coreIdx);

  // Wireframe no usa doble pase
  const wireDraws = drawn.filter((d) => d.mesh === wireMesh);
  assert.equal(wireDraws.length, 1);
  assert.equal(wireDraws[0].alphaPass, 'all');
});

test('GL2Backend diferencia programas y estado de blend/depthWrite entre core y fringe', () => {
  const glCalls = [];
  const glStub = {
    BLEND: 0x0BE2,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    DEPTH_TEST: 0x0B71,
    CULL_FACE: 0x0B44,
    FRONT: 0x0404,
    BACK: 0x0405,
    enable: (cap) => glCalls.push(['enable', cap]),
    disable: (cap) => glCalls.push(['disable', cap]),
    blendFunc: (s, d) => glCalls.push(['blendFunc', s, d]),
    blendFuncSeparate: (a, b, c, d) => glCalls.push(['blendFuncSeparate', a, b, c, d]),
    depthMask: (flag) => glCalls.push(['depthMask', flag]),
    cullFace: (mode) => glCalls.push(['cullFace', mode]),
  };

  const backend = Object.create(GL2Backend.prototype);
  backend.gl = glStub;
  backend.renderer = {
    _colorSpace: 'srgb',
    _rt: null,
    _fogOn: false,
    _shadowOn: false,
    _detailMapsOn: true,
    neutralLighting: false,
    _epoch: 1,
    info: { memory: { programs: 0 } },
  };
  backend._st = { blend: 'invalid', depthTest: null, depthWrite: null, side: null };

  const mat = new StandardMaterial({ softCutout: true, side: 'double' });
  backend._setState(mat, 'double', 'core');
  assert.equal(backend._st.blend, 'none');
  assert.equal(backend._st.depthWrite, true);

  backend._setState(mat, 'back', 'fringe');
  assert.equal(backend._st.blend, 'normal');
  assert.equal(backend._st.depthWrite, false);

  // Verificar que los shaders compilados por _getProgram key/defines se separan por pase
  const coreProg = { tag: 'core' };
  const fringeProg = { tag: 'fringe' };
  const builtDefs = [];
  backend._programs = new Map();
  // Simular compilación interceptando Program via cache
  backend._programs.set(`${mat.programKey}|N|S|f|k|AC`, coreProg);
  backend._programs.set(`${mat.programKey}|N|S|f|k|AF`, fringeProg);
  assert.equal(backend._getProgram(mat, false, false, false, false, 'core'), coreProg);
  assert.equal(backend._getProgram(mat, false, false, false, false, 'fringe'), fringeProg);
  assert.equal(builtDefs.length, 0);
});

test('GPUBackend y GPUArenas configuran pipelines, depthWrite y blendMode distintos para core vs fringe', () => {
  const mat = new StandardMaterial({ softCutout: true, side: 'double', alphaTest: 0 });
  const slot = { slab: { cpu: new Float32Array(32) }, floatOffset: 0 };
  writeMaterialUniformSlot(mat, slot);
  assert.equal(slot.slab.cpu[7], 0.5);

  const recordedPipes = [];
  const backend = Object.create(GPUBackend.prototype);
  backend.renderer = {
    _colorSpace: 'srgb',
    _fogOn: false,
    _shadowOn: false,
    _detailMapsOn: true,
    neutralLighting: false,
    _quality: 'high',
    isMobile: false,
    _frame: 1,
    _skyOn: false,
    _globals: { uEnvHasMap: 0, uEnvMap: null },
    domElement: { width: 64, height: 64 },
    info: { calls: 0, drawn: 0, triangles: 0, lines: 0, instances: 0 },
    _isGpuSkin: () => false,
    _hasMorph: () => false,
  };
  backend.presentationFormat = 'bgra8unorm';
  backend.res = {
    beginFrame: () => {},
    flushArenas: () => {},
    getGeometry: () => ({
      attrInfo: { hasNormal: true, hasUv: true, colorSize: 0, hasUv1: false },
      count: 3,
      indexed: false,
    }),
    objArena: { alloc: () => ({ slabIdx: 0, buffer: {}, dynamicOffset: 0 }) },
    matArena: { alloc: () => ({ slabIdx: 0, buffer: {}, dynamicOffset: 0 }) },
    getGroup1BindGroup: () => ({}),
    getGroup2BindGroup: () => ({}),
    writeMaterialUniforms: () => {},
    dummyBoneBuf: {},
    dummyMorphBuf: {},
    getMainDepthView: () => ({}),
    getMsaaViews: () => null,
  };
  backend.context = {
    getCurrentTexture: () => ({ width: 64, height: 64, createView: () => ({}) }),
  };
  backend.device = {
    createCommandEncoder: () => ({
      beginRenderPass: () => ({
        setViewport: () => {},
        setBindGroup: () => {},
        setPipeline: () => {},
        end: () => {},
      }),
      finish: () => ({}),
    }),
    queue: { submit: () => {} },
  };
  backend.pipes = {
    getRenderPipeline: (opts) => {
      recordedPipes.push(opts);
      return { pipeline: opts, slotNames: [] };
    },
  };
  backend._createGroup0 = () => ({});
  backend._writeObjectUniforms = () => {};
  backend._uploadGlobals = () => {};
  backend._bindVertexAndDraw = () => {};
  backend._resolveWgslTemplate = (m) => ({ template: m.wgslShader, custom: false });
  backend._getTexMask = () => 0;
  backend._mapTopology = () => 'triangle-list';
  backend._pendingDraws = [];
  backend._shadowDraws = [];
  backend._activeShadow = null;
  backend._clearRGB = [0, 0, 0];
  backend._dummyShadowView = {};
  backend._dummyShadowSamp = {};
  backend._dummyEnvView = {};
  backend._dummyEnvSamp = {};

  const mesh = new Mesh(new BoxGeometry(1, 1, 1), mat);
  backend.beginMainPass([0, 0, 0], null);
  backend.drawItem({ mesh, material: mat, alphaPass: 'core' });
  backend.drawItem({ mesh, material: mat, alphaPass: 'fringe' });
  backend.endMainPass();

  // Core usa 1 draw (cullMode none para double), fringe usa 2 draws (twoPass: back luego front)
  assert.equal(recordedPipes.length, 3);
  const [corePipe, fringeBack, fringeFront] = recordedPipes;
  assert.equal(corePipe.blendMode, 'none');
  assert.equal(corePipe.depthWrite, true);
  assert.equal(corePipe.defines.USE_ALPHA_CORE, 1);
  assert.equal(corePipe.defines.USE_ALPHATEST, 1);
  assert.equal(corePipe.cullMode, 'none');

  assert.equal(fringeBack.blendMode, 'normal');
  assert.equal(fringeBack.depthWrite, false);
  assert.equal(fringeBack.defines.USE_ALPHA_FRINGE, 1);
  assert.equal(fringeBack.cullMode, 'front');

  assert.equal(fringeFront.blendMode, 'normal');
  assert.equal(fringeFront.depthWrite, false);
  assert.equal(fringeFront.defines.USE_ALPHA_FRINGE, 1);
  assert.equal(fringeFront.cullMode, 'back');
  assert.notEqual(corePipe.cacheKey, fringeFront.cacheKey);
});

test('Shaders GLSL y WGSL integrados y de nodos emiten código válido para USE_ALPHA_CORE y USE_ALPHA_FRINGE', () => {
  const glslBuiltins = [
    ['BASIC', BASIC_FRAG],
    ['STANDARD', STANDARD_FRAG],
    ['TOON', TOON_FRAG],
    ['HOLOGRAM', HOLOGRAM_FRAG],
    ['MATCAP', MATCAP_FRAG],
    ['FRESNEL', FRESNEL_FRAG],
    ['DISSOLVE', DISSOLVE_FRAG],
  ];
  for (const [name, frag] of glslBuiltins) {
    const core = buildSource('fragment', frag, { USE_ALPHATEST: 1, USE_ALPHA_CORE: 1 }, false, true);
    const fringe = buildSource('fragment', frag, { USE_ALPHATEST: 1, USE_ALPHA_FRINGE: 1 }, false, true);
    assert.ok(core.includes('USE_ALPHA_CORE') && core.includes('float outAlpha = 1.0;'), `${name} GLSL core`);
    assert.ok(fringe.includes('USE_ALPHA_FRINGE') && fringe.includes('<= 0.002'), `${name} GLSL fringe`);
  }

  const wgslBuiltins = [
    ['BASIC', BASIC_WGSL],
    ['STANDARD', STANDARD_WGSL],
    ['TOON', TOON_WGSL],
    ['HOLOGRAM', HOLOGRAM_WGSL],
    ['MATCAP', MATCAP_WGSL],
    ['FRESNEL', FRESNEL_WGSL],
    ['DISSOLVE', DISSOLVE_WGSL],
  ];
  for (const [name, wgsl] of wgslBuiltins) {
    const core = preprocessWgsl(wgsl, { USE_ALPHATEST: 1, USE_ALPHA_CORE: 1 });
    const fringe = preprocessWgsl(wgsl, { USE_ALPHATEST: 1, USE_ALPHA_FRINGE: 1 });
    assert.ok(core.includes('let outAlpha: f32 = 1.0;'), `${name} WGSL core`);
    assert.ok(core.includes('< uMat.emissive.w'), `${name} WGSL core cutoff`);
    assert.ok(fringe.includes('>= uMat.emissive.w ||') && fringe.includes('<= 0.002'), `${name} WGSL fringe discard`);
    assert.ok(fringe.includes('max(uMat.emissive.w, 0.01)'), `${name} WGSL fringe feather`);
  }

  const nodeMat = new NodeShaderMaterial({ softCutout: true });
  const nodeGlslCore = buildSource('fragment', nodeMat.fragmentShader, { USE_ALPHATEST: 1, USE_ALPHA_CORE: 1 }, false, true);
  const nodeGlslFringe = buildSource('fragment', nodeMat.fragmentShader, { USE_ALPHATEST: 1, USE_ALPHA_FRINGE: 1 }, false, true);
  assert.ok(nodeGlslCore.includes('float outAlpha = 1.0;'));
  assert.ok(nodeGlslFringe.includes('finalAlpha >= uAlphaCutoff || finalAlpha <= 0.002'));

  const nodeWgslCore = preprocessWgsl(nodeMat.wgslShader, { USE_ALPHATEST: 1, USE_ALPHA_CORE: 1 });
  const nodeWgslFringe = preprocessWgsl(nodeMat.wgslShader, { USE_ALPHATEST: 1, USE_ALPHA_FRINGE: 1 });
  assert.ok(nodeWgslCore.includes('let outAlpha: f32 = 1.0;'));
  assert.ok(nodeWgslFringe.includes('finalAlpha >= uMat.emissive.w || finalAlpha <= 0.002'));

  // Shadow pass sigue usando recorte simple sin fringe
  const shadowWgsl = preprocessWgsl(SHADOW_WGSL, { USE_ALPHATEST: 1 });
  assert.ok(shadowWgsl.includes('if (a < uMat.emissive.w) { discard; }'));
  assert.ok(!shadowWgsl.includes('0.002'));
  assert.ok(!SHADOW_FRAG.includes('USE_ALPHA_FRINGE'));
});

test('Inspector de Material, Serializador de Proyecto y glTF preservan el modo soft-cutout (pelaje)', async () => {
  // 1) Serializador de Materiales (StandardMaterial y NodeShaderMaterial)
  const scene = new Scene();
  const furMat = new StandardMaterial({
    name: 'PelajeZorro',
    color: 0xea580c,
    softCutout: true,
    alphaTest: 0.42,
    opacity: 0.9,
    side: 'double',
  });
  const nodeFurMat = new NodeShaderMaterial({
    name: 'PelajeNodos',
    softCutout: true,
    alphaTest: 0.38,
    opacity: 0.85,
  });
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), furMat);
  mesh.name = 'OrejasPelaje';
  scene.add(mesh);

  const matPool = [];
  const matMap = new WeakMap();
  const texPool = [];
  const texMap = new WeakMap();
  const idx0 = serializeMaterialPool(matPool, matMap, texPool, texMap, furMat);
  const idx1 = serializeMaterialPool(matPool, matMap, texPool, texMap, nodeFurMat);
  assert.equal(matPool[idx0].softCutout, true);
  assert.equal(matPool[idx0].transparent, false);

  const restoredMat = deserializeMaterialEntry(matPool[idx0], []);
  assert.equal(restoredMat.softCutout, true);
  assert.equal(restoredMat.transparent, false);
  assert.ok(Math.abs(restoredMat.alphaTest - 0.42) < 1e-6);
  assert.ok(Math.abs(restoredMat.opacity - 0.9) < 1e-6);
  assert.equal(restoredMat.side, 'double');

  const restoredNodeMat = deserializeMaterialEntry(matPool[idx1], []);
  assert.equal(restoredNodeMat.softCutout, true);
  assert.equal(restoredNodeMat.transparent, false);
  assert.ok(Math.abs(restoredNodeMat.alphaTest - 0.38) < 1e-6);
  assert.ok(Math.abs(restoredNodeMat.opacity - 0.85) < 1e-6);

  // 2) Exportación / Importación glTF (GLB)
  const exporter = new GLTFExporter();
  const glb = await exporter.parse(scene, { binary: true });
  const loader = new GLTFLoader();
  const imported = await loader.parse(glb);
  let importedMat = null;
  imported.scene.traverse((n) => {
    if (n?.isMesh && !importedMat) importedMat = n.material;
  });
  assert.ok(importedMat);
  assert.equal(importedMat.softCutout, true);
  assert.equal(importedMat.transparent, false);
  assert.ok(Math.abs(importedMat.alphaTest - 0.42) < 1e-4);
  assert.ok(Math.abs(importedMat.opacity - 0.9) < 1e-4);

  // 3) UI del Inspector (#mat-alpha-mode = 'soft-cutout')
  const makeEl = (id) => {
    const listeners = new Map();
    const elObj = {
      id,
      value: '',
      checked: false,
      disabled: false,
      hidden: false,
      textContent: '',
      dataset: {},
      style: { setProperty: () => {} },
      classList: { toggle: () => {}, add: () => {}, remove: () => {} },
      addEventListener: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      dispatch: (ev) => {
        for (const fn of listeners.get(ev) || []) fn({ target: elObj });
      },
      querySelectorAll: () => [],
      querySelector: () => null,
    };
    if (id === 'mat-shader-type') elObj.options = [{ value: 'standard' }];
    return elObj;
  };
  const { dom } = await import('../editor/dom.js');
  const { sceneStore } = await import('../editor/store.js');
  const { syncMaterialInspectorControls, bindMaterialInspectorControls } = await import('../editor/ui/inspector/material.js');
  const prevDoc = globalThis.document;
  globalThis.document = {
    activeElement: null,
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };

  const domKeys = [
    'matShaderType', 'matColor', 'rowMatShininess', 'matShininess', 'matShininessVal',
    'rowMatSpecular', 'matSpecular', 'matSpecularVal', 'matPbrBlock', 'matPbr', 'matPbrControls',
    'matRoughness', 'matRoughnessVal', 'matMetalness', 'matMetalnessVal', 'matNormalScale', 'matNormalScaleVal',
    'matAoIntensity', 'matAoIntensityVal', 'matEnvIntensity', 'matEnvIntensityVal',
    'rowMatAlphaMode', 'matAlphaMode', 'rowMatAlphaTest', 'matAlphaTest', 'matAlphaTestVal',
    'matOpacity', 'matOpacityVal', 'rowMatSide', 'matSide', 'matWireframe',
    'objCastShadow', 'objReceiveShadow', 'shaderParams',
  ];
  const prevDomValues = new Map();
  for (const k of domKeys) {
    prevDomValues.set(k, dom[k]);
    dom[k] = makeEl(k === 'matShaderType' ? 'mat-shader-type' : k);
  }
  const prevSelected = sceneStore.selected;
  const prevSelectedList = sceneStore.selectedList;
  try {
    const uiMat = new StandardMaterial({ color: 0xffffff, transparent: true });
    const uiMesh = new Mesh(new BoxGeometry(1, 1, 1), uiMat);
    const uiGroup = new Object3D();
    uiGroup.add(uiMesh);
    sceneStore.selected = uiGroup;
    sceneStore.selectedList = [uiGroup];

    bindMaterialInspectorControls({});
    syncMaterialInspectorControls(uiMat);
    assert.equal(dom.matAlphaMode.value, 'blend');

    dom.matAlphaMode.value = 'soft-cutout';
    dom.matAlphaMode.dispatch('change');
    assert.equal(uiMat.softCutout, true);
    assert.equal(uiMat.transparent, false);
    assert.equal(uiMat.alphaTest, 0.5);
    assert.equal(dom.rowMatAlphaTest.hidden, false);

    // Cambiar opacidad en modo soft-cutout no debe convertirlo en blend
    dom.matOpacity.value = '0.7';
    dom.matOpacity.dispatch('input');
    assert.equal(uiMat.softCutout, true);
    assert.equal(uiMat.transparent, false);
    assert.equal(dom.matAlphaMode.value, 'soft-cutout');

    // Cambiar a Opaco desactiva softCutout
    dom.matAlphaMode.value = 'opaque';
    dom.matAlphaMode.dispatch('change');
    assert.equal(uiMat.softCutout, false);
    assert.equal(uiMat.transparent, false);
    assert.equal(uiMat.alphaTest, 0);
  } finally {
    sceneStore.selected = prevSelected;
    sceneStore.selectedList = prevSelectedList;
    for (const [k, v] of prevDomValues) dom[k] = v;
    globalThis.document = prevDoc;
  }
});
