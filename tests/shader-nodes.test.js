import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  Mesh,
  BoxGeometry,
  StandardMaterial,
  Object3D,
} from '../made3d.module.js';
import {
  SHADER_NODE_DEFS,
  SHADER_TEMPLATES,
  NodeShaderMaterial,
  compileShaderGraph,
  packGraphUniformParams,
  createDefaultShaderGraph,
  createShaderNodeInstance,
  areSocketsCompatible,
  convertMaterial,
  applyMaterialType,
} from '../src/modules/stylized.js';
import {
  serializeMaterialPool,
  deserializeMaterialEntry,
} from '../editor/project/serializer/materials.js';
import { sceneStore, shaderEditor } from '../editor/store.js';
import {
  listShaders,
  createShaderAsset,
  renameShaderAsset,
  duplicateShaderAsset,
  deleteShaderAsset,
  assignShaderToObject,
  removeShaderFromObject,
  assignShaderToScene,
  removeShaderFromScene,
  ensureActiveShader,
  getObjectShaderId,
  getShaderAssignedObjects,
  isShaderAppliedToWholeScene,
  exportShaderLibraryData,
  restoreShaderLibraryData,
} from '../editor/shader/shaderLibrary.js';
import { ShaderGraphHistory } from '../editor/shader/shaderHistory.js';
import { computePinchTransform, ShaderNodeCanvas } from '../editor/shader/nodeCanvas.js';
import { MATERIAL_UNIFORM_BYTES } from '../src/render/WebGPU/GPUDevice.js';
import { buildWgslSource, WGSL_PRELUDE } from '../src/shaders/WGSL/prelude.js';
import { parseActiveUniformName, sliceUniformArray } from '../src/render/WebGL2/GL2Program.js';
import { dom } from '../editor/dom.js';
import {
  formatSelectedShaderSummary,
  renderShaderManagerList,
  setShaderModeLayout,
} from '../editor/shaderController.js';

test('WebGPU uniform layout reserves space for 16 vec4 nodeParams', () => {
  assert.ok(MATERIAL_UNIFORM_BYTES >= 704);
  assert.match(WGSL_PRELUDE, /nodeParams\s*:\s*array<vec4<f32>,\s*16>/);
});

test('all shader templates compile cleanly to GLSL ES 3.00 and WGSL', () => {
  assert.equal(SHADER_TEMPLATES.length, 6);
  for (const tpl of SHADER_TEMPLATES) {
    const graph = createDefaultShaderGraph(tpl.id);
    const res = compileShaderGraph(graph);
    if (res.hasDisplacement) {
      assert.ok(res.vertexShader.includes('uNodeParams[16]'), `${tpl.id} GLSL VS missing uNodeParams`);
    }
    assert.ok(res.fragmentShader.includes('uNodeParams[16]'), `${tpl.id} GLSL FS missing uNodeParams`);
    assert.ok(res.fragmentShader.includes('void main()'), `${tpl.id} GLSL FS missing main`);
    assert.ok(res.wgslShader.includes('fn vs_main'), `${tpl.id} WGSL missing vs_main`);
    assert.ok(res.wgslShader.includes('fn fs_main'), `${tpl.id} WGSL missing fs_main`);
    assert.ok(res.wgslShader.includes('uMat.nodeParams['), `${tpl.id} WGSL missing uMat.nodeParams`);
    assert.equal(res.hasCycle, false, `${tpl.id} unexpected cycle`);
  }
  const waterGraph = createDefaultShaderGraph('water');
  const waterRes = compileShaderGraph(waterGraph);
  assert.equal(waterRes.warnings.length, 0, `water template warnings: ${waterRes.warnings.join('; ')}`);
  assert.ok(waterRes.paramSlotCount <= 64, `water template exceeded 64 uniform slots (${waterRes.paramSlotCount})`);
  assert.equal(waterRes.hasDisplacement, true);
  assert.equal(waterRes.usesLighting, true);
  assert.equal(waterRes.usesAlpha, true);
  assert.ok(waterGraph.nodes.some((n) => n.type === 'fresnel') && waterGraph.nodes.some((n) => n.type === 'noise'));
});

test('shader Principled and Toon compute neutral studio lighting and lit-only reflection fallback', () => {
  const pbrRes = compileShaderGraph(createDefaultShaderGraph('principled'));
  assert.ok(pbrRes.fragmentShader.includes('studioLight'), 'GLSL USE_NEUTRAL should include studio lighting');
  assert.ok(pbrRes.fragmentShader.includes('uDirCount + uPointCount + uSpotCount > 0'), 'GLSL lit Principled should guard fallback IBL behind active light check');
  assert.ok(pbrRes.wgslShader.includes('studioLight'), 'WGSL neutral Principled should include studio lighting');
  assert.ok(pbrRes.wgslShader.includes('dirCount + pointCount + spotCount > 0'), 'WGSL lit Principled should guard fallback IBL behind active light check');

  const toonRes = compileShaderGraph(createDefaultShaderGraph('toon'));
  assert.ok(toonRes.fragmentShader.includes('m3dEvalToon') && toonRes.fragmentShader.includes('mix(shadowCol * baseCol, baseCol, q)'), 'GLSL USE_NEUTRAL Toon should include studio cel shading');
  assert.ok(toonRes.wgslShader.includes('fn m3dEvalToon') && toonRes.wgslShader.includes('mix(shadowCol * baseCol, baseCol, q)'), 'WGSL neutral Toon should include studio cel shading');
});

test('every registered node type compiles without throwing when wired into Principled', () => {
  for (const def of Object.values(SHADER_NODE_DEFS)) {
    if (def.type === 'material_output') continue;
    const out = createShaderNodeInstance('material_output', { id: 'out_1', x: 0, y: 0 });
    const pbr = createShaderNodeInstance('principled', { id: 'pbr_1', x: -240, y: 0 });
    const nodes = [out, pbr];
    const links = [
      { id: 'l_out', fromNode: 'pbr_1', fromSocket: 'shader', toNode: 'out_1', toSocket: 'surface' },
    ];
    if (def.type !== 'principled') {
      const n = createShaderNodeInstance(def.type, { id: 'test_node', x: -520, y: 0 });
      nodes.push(n);
      const firstOut = def.outputs[0];
      if (firstOut) {
        let toSocket = 'baseColor';
        if (firstOut.type === 'shader') {
          links[0].fromNode = 'test_node';
          links[0].fromSocket = firstOut.id;
        } else {
          if (firstOut.type === 'vector') toSocket = def.type === 'bump' ? 'normal' : 'baseColor';
          else if (firstOut.type === 'float') toSocket = 'roughness';
          links.push({ id: 'l_test', fromNode: 'test_node', fromSocket: firstOut.id, toNode: 'pbr_1', toSocket });
        }
      }
    }
    const res = compileShaderGraph({ nodes, links });
    assert.ok(res.fragmentShader.length > 100, `node ${def.type} GLSL empty`);
    assert.ok(res.wgslShader.length > 100, `node ${def.type} WGSL empty`);
  }
});

test('socket compatibility allows scalar <-> color/vector coercion and blocks shader <-> value', () => {
  assert.equal(areSocketsCompatible('float', 'color'), true);
  assert.equal(areSocketsCompatible('color', 'vector'), true);
  assert.equal(areSocketsCompatible('vector', 'float'), true);
  assert.equal(areSocketsCompatible('shader', 'shader'), true);
  assert.equal(areSocketsCompatible('shader', 'color'), false);
  assert.equal(areSocketsCompatible('float', 'shader'), false);
});

test('NodeShaderMaterial updates uniforms at 60fps without bumping revision, and bumps on structural edit', () => {
  const mat = new NodeShaderMaterial({ templateId: 'principled' });
  const rev0 = mat._shaderRevision;
  const pbr = mat.graph.nodes.find((n) => n.type === 'principled');
  assert.ok(pbr);

  const edited = structuredClone(mat.graph);
  const editedPbr = edited.nodes.find((n) => n.id === pbr.id);
  editedPbr.inputValues.roughness = 0.91;
  editedPbr.inputValues.baseColor = '#ff0000';
  editedPbr.inputValues.alpha = 0.5;
  mat.setGraph(edited, { structural: false });

  assert.equal(mat._shaderRevision, rev0);
  assert.equal(mat.roughness, 0.91);
  assert.equal(mat.transparent, true);
  const packed = packGraphUniformParams(edited, mat._paramBindings);
  assert.deepEqual(Array.from(mat.nodeParams), Array.from(packed));

  // Structural change (wire displacement) bumps revision and disables frustumCulled
  const water = createDefaultShaderGraph('water');
  mat.setGraph(water, { structural: true });
  assert.equal(mat._shaderRevision, rev0 + 1);
  assert.equal(mat.frustumCulled, false);
});

test('cycle detection safely terminates without infinite recursion', () => {
  const graph = {
    nodes: [
      createShaderNodeInstance('material_output', { id: 'out', x: 0, y: 0 }),
      createShaderNodeInstance('principled', { id: 'pbr', x: -200, y: 0 }),
      createShaderNodeInstance('math', { id: 'm1', x: -420, y: 0 }),
      createShaderNodeInstance('math', { id: 'm2', x: -640, y: 0 }),
    ],
    links: [
      { id: 'l1', fromNode: 'pbr', fromSocket: 'shader', toNode: 'out', toSocket: 'surface' },
      { id: 'l2', fromNode: 'm1', fromSocket: 'value', toNode: 'pbr', toSocket: 'roughness' },
      { id: 'l3', fromNode: 'm2', fromSocket: 'value', toNode: 'm1', toSocket: 'a' },
      { id: 'l4', fromNode: 'm1', fromSocket: 'value', toNode: 'm2', toSocket: 'a' },
    ],
  };
  const res = compileShaderGraph(graph);
  assert.equal(res.hasCycle, true);
  assert.ok(res.warnings.length >= 1);
});

test('convertMaterial and material serializer roundtrip NodeShaderMaterial', () => {
  const std = new StandardMaterial({ color: 0x34d399, roughness: 0.3, metalness: 0.8 });
  const nodeMat = convertMaterial(std, 'node_shader');
  assert.equal(nodeMat.type, 'node_shader');
  assert.equal(nodeMat.isNodeShaderMaterial, true);
  nodeMat.shaderId = 'shader_42';
  nodeMat.shaderName = 'Esmeralda';

  const cloned = nodeMat.clone();
  assert.equal(cloned.shaderId, 'shader_42');
  assert.notEqual(cloned.graph, nodeMat.graph);

  const root = new Object3D();
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), std);
  root.add(mesh);
  applyMaterialType(root, 'node_shader');
  assert.equal(mesh.material.isNodeShaderMaterial, true);

  const texPool = [];
  const texMap = new WeakMap();
  const matPool = [];
  const matMap = new WeakMap();
  const idx = serializeMaterialPool(matPool, matMap, texPool, texMap, nodeMat);
  assert.equal(idx, 0);
  assert.equal(matPool[0].type, 'node_shader');
  assert.equal(matPool[0].shaderId, 'shader_42');

  const restored = deserializeMaterialEntry(matPool[0], []);
  assert.equal(restored.isNodeShaderMaterial, true);
  assert.equal(restored.shaderId, 'shader_42');
  assert.equal(restored.shaderName, 'Esmeralda');
});

test('shader library CRUD, object/scene assignment, and export/restore roundtrip', () => {
  const prevObjects = sceneStore.userObjects;
  const prevShaders = sceneStore.shaders;
  const prevCounter = sceneStore.shaderCounter;
  const prevActive = shaderEditor.activeShaderId;

  try {
    sceneStore.userObjects = [];
    sceneStore.shaders = [];
    sceneStore.shaderCounter = 0;
    shaderEditor.activeShaderId = null;

    const m1 = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    const m2 = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    sceneStore.userObjects.push(m1, m2);

    const a1 = createShaderAsset({ name: 'Agua Viva', templateId: 'water' });
    const a2 = duplicateShaderAsset(a1.id);
    assert.equal(listShaders().length, 2);
    renameShaderAsset(a2.id, 'Lava');
    assert.equal(a2.name, 'Lava');

    assert.equal(assignShaderToObject(m1, a1.id), 1);
    assert.equal(m1.material.shaderId, a1.id);

    assert.equal(assignShaderToScene(a2.id), 2);
    assert.equal(m1.material.shaderId, a2.id);
    assert.equal(m2.material.shaderId, a2.id);

    const saved = exportShaderLibraryData();
    restoreShaderLibraryData(null);
    assert.equal(listShaders().length, 0);
    restoreShaderLibraryData(saved);
    assert.equal(listShaders().length, 2);

    assert.equal(deleteShaderAsset(a2.id), true);
    assert.equal(m1.material.type, 'standard');
  } finally {
    sceneStore.userObjects = prevObjects;
    sceneStore.shaders = prevShaders;
    sceneStore.shaderCounter = prevCounter;
    shaderEditor.activeShaderId = prevActive;
  }
});

test('ShaderGraphHistory tracks per-shader undo/redo, deduplicates snapshots, and clears future on edit', () => {
  const history = new ShaderGraphHistory({ maxDepth: 10 });
  const getPbr = (g) => g.nodes.find((n) => n.type === 'principled');
  const g0 = createDefaultShaderGraph('principled');
  const g1 = structuredClone(g0);
  getPbr(g1).inputValues.roughness = 0.77;
  const g2 = structuredClone(g1);
  getPbr(g2).inputValues.metallic = 0.9;

  assert.equal(history.canUndo('s1'), false);
  assert.equal(history.push('s1', g0, 'Cambiar rugosidad'), true);
  assert.equal(history.push('s1', g0, 'Duplicado'), false);
  assert.equal(history.canUndo('s1'), true);
  assert.equal(history.canUndo('s2'), false);

  assert.equal(history.push('s1', g1, 'Cambiar metálico'), true);
  const u1 = history.undo('s1', g2);
  assert.equal(getPbr(u1.graph).inputValues.roughness, 0.77);
  assert.equal(getPbr(u1.graph).inputValues.metallic, 0);
  assert.equal(history.canRedo('s1'), true);

  const r1 = history.redo('s1', u1.graph);
  assert.equal(getPbr(r1.graph).inputValues.metallic, 0.9);
  assert.equal(history.canRedo('s1'), false);

  const u2 = history.undo('s1', r1.graph);
  history.push('s1', u2.graph, 'Nueva rama');
  assert.equal(history.canRedo('s1'), false);

  history.clearShader('s1');
  assert.equal(history.canUndo('s1'), false);
});

test('computePinchTransform scales around pinch midpoint, translates with fingers, and clamps zoom', () => {
  const out = computePinchTransform({
    panX: 20,
    panY: 40,
    zoom: 1.0,
    p1Prev: { x: 100, y: 100 },
    p2Prev: { x: 200, y: 100 },
    p1Curr: { x: 50, y: 120 },
    p2Curr: { x: 250, y: 120 },
  });
  assert.equal(out.zoom, 2.0);
  // Midpoint moved from (150,100) to (150,120). World point under prev midpoint was ((150-20)/1, (100-40)/1) = (130,60).
  // At zoom 2.0, panX = 150 - 130*2 = -110, panY = 120 - 60*2 = 0.
  assert.equal(out.panX, -110);
  assert.equal(out.panY, 0);

  const clampedMax = computePinchTransform({
    panX: 0,
    panY: 0,
    zoom: 2.0,
    p1Prev: { x: 100, y: 100 },
    p2Prev: { x: 120, y: 100 },
    p1Curr: { x: 0, y: 100 },
    p2Curr: { x: 300, y: 100 },
  });
  assert.equal(clampedMax.zoom, 2.2);

  const clampedMin = computePinchTransform({
    panX: 0,
    panY: 0,
    zoom: 0.4,
    p1Prev: { x: 0, y: 100 },
    p2Prev: { x: 200, y: 100 },
    p1Curr: { x: 95, y: 100 },
    p2Curr: { x: 105, y: 100 },
  });
  assert.equal(clampedMin.zoom, 0.25);
});

test('styles/shader-editor.css uses theme tokens instead of hardcoded amber literals', () => {
  const css = fs.readFileSync(path.resolve('styles/shader-editor.css'), 'utf8');
  assert.ok(!css.includes('#fde68a'), 'shader-editor.css must use var(--accent-ink) instead of #fde68a');
  assert.ok(!/rgba\(\s*245\s*,\s*158\s*,\s*11\s*,/.test(css), 'shader-editor.css must use var(--accent-soft) instead of hardcoded amber rgba');
});

function createMockElement(tag = 'div', stageRect = { left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400 }) {
  const listeners = new Map();
  const children = [];
  const classSet = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    children,
    style: {
      _vars: {},
      setProperty(k, v) {
        this._vars[k] = v;
      },
      removeProperty(k) {
        delete this._vars[k];
      },
    },
    dataset: {},
    hidden: false,
    offsetWidth: 210,
    offsetHeight: 160,
    offsetLeft: 0,
    offsetTop: 0,
    offsetParent: null,
    clientWidth: stageRect.width,
    clientHeight: stageRect.height,
    _innerHTML: '',
    get innerHTML() {
      return this._innerHTML;
    },
    set innerHTML(val) {
      this._innerHTML = String(val || '');
      if (!val) children.length = 0;
    },
    classList: {
      add: (...cls) => cls.forEach((c) => classSet.add(c)),
      remove: (...cls) => cls.forEach((c) => classSet.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classSet.has(c)) classSet.delete(c);
          else classSet.add(c);
        } else if (force) classSet.add(c);
        else classSet.delete(c);
      },
      contains: (c) => classSet.has(c),
    },
    get className() {
      return Array.from(classSet).join(' ');
    },
    set className(val) {
      classSet.clear();
      String(val || '').split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
    },
    setAttribute(k, v) {
      if (k === 'class') {
        el.className = v;
      }
    },
    appendChild(child) {
      child.parentElement = el;
      children.push(child);
      return child;
    },
    append(...nodes) {
      for (const node of nodes) {
        if (node && typeof node === 'object') el.appendChild(node);
      }
    },
    contains(target) {
      return target === el || children.some((c) => c.contains?.(target));
    },
    getBoundingClientRect: () => ({ ...stageRect }),
    setPointerCapture() {},
    releasePointerCapture() {},
    addEventListener(type, fn, opts) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push({ fn, capture });
    },
    removeEventListener(type, fn, opts) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      const list = listeners.get(type);
      if (!list) return;
      listeners.set(type, list.filter((h) => h.fn !== fn || h.capture !== capture));
    },
    dispatchMock(type, eventObj, { captureOnly = false } = {}) {
      const list = listeners.get(type) || [];
      for (const h of list) {
        if (captureOnly && !h.capture) continue;
        h.fn(eventObj);
      }
    },
  };
  return el;
}

test('ShaderNodeCanvas converts clientToLocalPoint to finite {x,y}, zooms via wheel & pinch up to 3.5x without NaN', () => {
  const prevDoc = globalThis.document;
  const stageRect = { left: 100, top: 50, width: 600, height: 400, right: 700, bottom: 450 };
  globalThis.document = {
    createElement: (tag) => createMockElement(tag, stageRect),
    createElementNS: (_ns, tag) => createMockElement(tag, stageRect),
  };

  try {
    const stageEl = createMockElement('div', stageRect);
    const canvas = new ShaderNodeCanvas(stageEl);

    // 1. _stagePoint must return {x, y}, never raw [x, y]
    const pt = canvas._stagePoint({ clientX: 400, clientY: 250 });
    assert.equal(pt.x, 300);
    assert.equal(pt.y, 200);

    // 2. Wheel zoom toward cursor must remain finite and reach > 2.2 up to 3.5
    canvas.zoom = 1.0;
    canvas.panX = 0;
    canvas.panY = 0;
    for (let i = 0; i < 15; i++) {
      stageEl.dispatchMock('wheel', {
        clientX: 400,
        clientY: 250,
        deltaY: -120,
        deltaMode: 0,
        ctrlKey: false,
        preventDefault() {},
        stopPropagation() {},
      });
    }
    assert.ok(Number.isFinite(canvas.zoom) && canvas.zoom > 2.2 && canvas.zoom <= 3.5);
    assert.ok(Number.isFinite(canvas.panX) && Number.isFinite(canvas.panY));
    assert.ok(!canvas.worldEl.style.transform.includes('NaN'));

    // 3. 2-finger pinch zoom anchored at midpoint must keep finite coords and allow zooming up to 3.5x
    canvas.zoom = 1.0;
    canvas.panX = 10;
    canvas.panY = 20;
    const baseEv = { preventDefault() {}, stopPropagation() {} };
    stageEl.dispatchMock('pointerdown', { ...baseEv, pointerId: 1, clientX: 300, clientY: 250 }, { captureOnly: true });
    stageEl.dispatchMock('pointerdown', { ...baseEv, pointerId: 2, clientX: 400, clientY: 250 }, { captureOnly: true });
    stageEl.dispatchMock('pointermove', { ...baseEv, pointerId: 1, clientX: 200, clientY: 250 }, { captureOnly: true });
    stageEl.dispatchMock('pointermove', { ...baseEv, pointerId: 2, clientX: 500, clientY: 250 }, { captureOnly: true });
    assert.ok(Math.abs(canvas.zoom - 3.0) < 1e-6);
    assert.ok(Number.isFinite(canvas.panX) && Number.isFinite(canvas.panY));

    // 4. Tiny/collapsed container (< 20px) defers fitView without producing NaN
    stageEl.clientWidth = 0;
    stageEl.clientHeight = 0;
    canvas.fitView();
    assert.equal(canvas._autoFitPending, true);
    assert.ok(Number.isFinite(canvas.zoom) && Number.isFinite(canvas.panX) && Number.isFinite(canvas.panY));

    canvas.destroy();
  } finally {
    globalThis.document = prevDoc;
  }
});

test('shader editor markup and CSS prevent mobile landscape button overflow and support moving/restoring panels', () => {
  const html =
    fs.readFileSync(path.resolve('studio.html'), 'utf8') +
    '\n' +
    fs.readFileSync(path.resolve('editor/ui/templates/shaderEditorTemplate.js'), 'utf8');
  const css = fs.readFileSync(path.resolve('styles/shader-editor.css'), 'utf8');

  assert.ok(html.includes('id="btn-shader-menu"'));
  assert.ok(html.includes('id="shader-manager-popover"'));
  assert.ok(html.includes('id="shader-manager-list"'));
  assert.ok(html.includes('id="btn-shader-swap-sides"'));
  assert.ok(html.includes('id="btn-shader-toggle-panel"'));
  assert.ok(html.includes('id="btn-shader-restore-preview"'));
  assert.ok(html.includes('id="btn-shader-restore-panel"'));
  assert.ok(html.includes('id="shader-split-resizer"'));
  assert.ok(html.includes('class="sn-popover-head"'));
  assert.ok(!html.includes('id="btn-shader-exit"'), 'Salir button must be removed from shader editor');

  const idxMenu = html.indexOf('id="btn-shader-menu"');
  const idx3d = html.indexOf('id="btn-shader-toggle-preview"');
  const idxSwap = html.indexOf('id="btn-shader-swap-sides"');
  const idxNodos = html.indexOf('id="btn-shader-toggle-panel"');
  assert.ok(idxMenu > 0 && idxMenu < idx3d && idx3d < idxSwap && idxSwap < idxNodos, 'Topbar right actions must follow order: hamburger -> 3D -> swap sides -> Nodos');

  assert.ok(!/overflow-x:\s*auto/.test(css), 'shader toolbars must wrap instead of clipping horizontally off-screen');
  assert.ok(/\.sn-node\s*\*[\s\S]*touch-action:\s*none/.test(css), '.sn-node children must allow 2-finger pinch via touch-action: none');
  assert.ok(css.includes('.is-shader-swapped'));
  assert.ok(css.includes('.is-shader-panel-collapsed'));
  assert.ok(css.includes('.shader-restore-pill'));
  assert.ok(css.includes('.shader-manager-popover'));
  assert.ok(css.includes('.shader-scene-dot'));
});

test('ensureActiveShader creates individual per-object shaders and tracks object/scene ownership', () => {
  const prevObjects = sceneStore.userObjects;
  const prevShaders = sceneStore.shaders;
  const prevCounter = sceneStore.shaderCounter;
  const prevSceneShaderId = sceneStore.sceneShaderId;
  const prevActive = shaderEditor.activeShaderId;

  try {
    sceneStore.userObjects = [];
    sceneStore.shaders = [];
    sceneStore.shaderCounter = 0;
    sceneStore.sceneShaderId = null;
    shaderEditor.activeShaderId = null;

    const cube = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    cube.name = 'Cubo';
    const sphere = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    sphere.name = 'Esfera';
    sceneStore.userObjects.push(cube, sphere);

    // Entering shader mode for Cubo creates Cubo's individual shader
    const sCube = ensureActiveShader({ forObject: cube });
    assert.equal(sCube.name, 'Shader Cubo');
    assert.equal(getObjectShaderId(cube), sCube.id);
    assert.equal(getObjectShaderId(sphere), null);
    assert.equal(isShaderAppliedToWholeScene(sCube.id), false);
    assert.deepEqual(getShaderAssignedObjects(sCube.id), [cube]);

    // Selecting Esfera and calling ensureActiveShader creates Esfera's own shader instead of reusing Cubo's
    const sSphere = ensureActiveShader({ forObject: sphere });
    assert.notEqual(sSphere.id, sCube.id);
    assert.equal(sSphere.name, 'Shader Esfera');
    assert.equal(getObjectShaderId(sphere), sSphere.id);
    assert.deepEqual(getShaderAssignedObjects(sSphere.id), [sphere]);

    // Creating extra shaders for Cubo generates unique names
    const sCube2 = createShaderAsset({ templateId: 'principled', forObject: cube });
    assert.equal(sCube2.name, 'Shader Cubo 2');
    assignShaderToObject(cube, sCube2.id);
    assert.deepEqual(getShaderAssignedObjects(sCube.id), []);
    assert.deepEqual(getShaderAssignedObjects(sCube2.id), [cube]);

    // Applying a shader to the whole scene sets scene-wide status
    assert.equal(assignShaderToScene(sCube2.id), 2);
    assert.equal(isShaderAppliedToWholeScene(sCube2.id), true);
    assert.equal(isShaderAppliedToWholeScene(sCube.id), false);
    assert.deepEqual(getShaderAssignedObjects(sCube2.id), [cube, sphere]);

    // Reassigning a single object clears whole-scene state
    assignShaderToObject(sphere, sSphere.id);
    assert.equal(isShaderAppliedToWholeScene(sCube2.id), false);

    // Toggling off an object shader reverts it back to StandardMaterial while keeping properties
    assert.equal(removeShaderFromObject(sphere, sSphere.id), 1);
    assert.equal(sphere.material.type, 'standard');
    assert.equal(getObjectShaderId(sphere), null);
    assert.deepEqual(getShaderAssignedObjects(sSphere.id), []);

    // Applying to scene and then deactivating from scene reverts all objects and clears sceneShaderId
    assert.equal(assignShaderToScene(sCube2.id), 2);
    assert.equal(isShaderAppliedToWholeScene(sCube2.id), true);
    assert.equal(removeShaderFromScene(sCube2.id), 2);
    assert.equal(isShaderAppliedToWholeScene(sCube2.id), false);
    assert.equal(sceneStore.sceneShaderId, null);
    assert.equal(cube.material.type, 'standard');
    assert.equal(sphere.material.type, 'standard');
  } finally {
    sceneStore.userObjects = prevObjects;
    sceneStore.shaders = prevShaders;
    sceneStore.shaderCounter = prevCounter;
    sceneStore.sceneShaderId = prevSceneShaderId;
    shaderEditor.activeShaderId = prevActive;
  }
});

test('ShaderNodeCanvas initializes --range-pct and --range-fill on sliders and aligns range controls', () => {
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const stageRect = { left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400 };
  globalThis.requestAnimationFrame = (fn) => {
    fn();
    return 1;
  };
  globalThis.document = {
    createElement: (tag) => createMockElement(tag, stageRect),
    createElementNS: (_ns, tag) => createMockElement(tag, stageRect),
  };

  try {
    const stageEl = createMockElement('div', stageRect);
    const canvas = new ShaderNodeCanvas(stageEl);
    const graph = createDefaultShaderGraph('principled', { roughness: 0.42, metallic: 0 });
    canvas.setGraph(graph, { fit: false });

    const ranges = [];
    const collect = (node) => {
      if (node.tagName === 'INPUT' && node.type === 'range') ranges.push(node);
      for (const ch of node.children || []) collect(ch);
    };
    collect(canvas.nodesLayerEl);

    assert.ok(ranges.length >= 4, 'principled node should render multiple range sliders');
    for (const r of ranges) {
      assert.ok(r.style._vars['--range-pct'], 'range slider must initialize --range-pct immediately');
      assert.ok(r.style._vars['--range-fill'], 'range slider must initialize --range-fill immediately');
    }
    const zeroSlider = ranges.find((r) => Number(r.value) === 0);
    const fullSlider = ranges.find((r) => Number(r.value) === 1 && Number(r.max) === 1);
    assert.equal(zeroSlider?.style._vars['--range-pct'], '0.00%');
    assert.equal(fullSlider?.style._vars['--range-pct'], '100.00%');

    canvas.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
  }

  const css = fs.readFileSync(path.resolve('styles/shader-editor.css'), 'utf8');
  const controller = fs.readFileSync(path.resolve('editor/shaderController.js'), 'utf8');
  assert.ok(/\.sn-range-input\s*\{[^}]*height:\s*22px/.test(css));
  assert.ok(/\.sn-range-input\s*\{[^}]*min-width:\s*0/.test(css));
  assert.ok(css.includes('.shader-mgr-info-btn'));
  assert.ok(css.includes('.shader-mgr-info-box'));
  assert.ok(!controller.includes('bindDoubleTap'), 'Al objeto must no longer use double-tap inspection');
  assert.ok(controller.includes('removeShaderFromObject') && controller.includes('removeShaderFromScene'));
});

test('NodeShaderMaterial WGSL keeps derivatives in uniform control flow and passes preprocessing', () => {
  const combos = [
    { HAS_NORMAL: 1, HAS_UV: 1, USE_FOG: 1, USE_NEUTRAL: 1 },
    { HAS_NORMAL: 1, HAS_UV: 1, USE_FOG: 1, USE_SHADOW: 1, USE_MAP: 1, USE_ALPHATEST: 1 },
  ];
  for (const tpl of SHADER_TEMPLATES) {
    const res = compileShaderGraph(createDefaultShaderGraph(tpl.id));
    for (const defs of combos) {
      const wgsl = buildWgslSource(res.wgslShader, defs, false, true, false);
      assert.equal(/^\s*#/m.test(wgsl), false, `${tpl.id} WGSL has unexpanded directive`);
      const bumpFn = wgsl.slice(wgsl.indexOf('fn m3dBumpNormal'), wgsl.indexOf('fn m3dEvalPrincipled'));
      assert.ok(bumpFn.includes('dpdx(') && bumpFn.includes('dpdy('), 'm3dBumpNormal should evaluate derivatives');
      assert.equal(/\bif\s*\(/.test(bumpFn), false, 'm3dBumpNormal must avoid non-uniform branches before dpdx/dpdy');
      const fsBody = wgsl.slice(wgsl.indexOf('fn fs_main'));
      assert.equal(/if\s*\(\s*!frontFacing\s*\)/.test(fsBody), false, 'fs_main should use branchless select for frontFacing');
    }
  }
});

test('NodeShaderMaterial programKey is unique across distinct templates and shared for identical graphs', () => {
  const mats = SHADER_TEMPLATES.map((t) => new NodeShaderMaterial({ templateId: t.id }));
  const keys = new Set(mats.map((m) => m.programKey));
  assert.equal(keys.size, SHADER_TEMPLATES.length, 'each template must produce a distinct programKey');

  const lavaA = new NodeShaderMaterial({ templateId: 'lava' });
  const lavaB = new NodeShaderMaterial({ templateId: 'lava' });
  assert.equal(lavaA.programKey, lavaB.programKey, 'identical shader graphs must share the same programKey');
});

test('GL2Program handles non-zero active uniform offsets and connected inputs skip unused slots', () => {
  assert.deepEqual(parseActiveUniformName('uNodeParams[0]'), { name: 'uNodeParams', offset: 0 });
  assert.deepEqual(parseActiveUniformName('uNodeParams[2]'), { name: 'uNodeParams', offset: 2 });
  assert.deepEqual(parseActiveUniformName('uOpacity'), { name: 'uOpacity', offset: 0 });

  const full = new Float32Array(64);
  for (let i = 0; i < 64; i++) full[i] = i;
  const sliced = sliceUniformArray(full, 1, 3, 4);
  assert.equal(sliced.length, 12);
  assert.equal(sliced[0], 4);
  assert.equal(sliced[11], 15);

  const holo = compileShaderGraph(createDefaultShaderGraph('hologram'));
  assert.ok(!holo.fragmentShader.includes('fract(sin(p)'), 'must use trig-free m3dHash33');
  assert.ok(!holo.wgslShader.includes('fract(sin(p)'), 'WGSL must use trig-free m3dHash33');
  const firstBinding = holo.paramBindings.reduce((min, b) => Math.min(min, b.startSlot), Infinity);
  assert.equal(firstBinding, 0, 'first allocated uniform slot should start at 0 with connected inputs skipped');

  const lavaGraph = createDefaultShaderGraph('lava');
  const lavaCompiled = compileShaderGraph(lavaGraph);
  assert.equal(lavaCompiled.warnings.length, 0, `lava template should compile with zero warnings (got: ${lavaCompiled.warnings.join('; ')})`);
  assert.ok(lavaCompiled.paramSlotCount <= 64, `lava template must stay within 64 uniform slots (got ${lavaCompiled.paramSlotCount})`);
  assert.ok(lavaCompiled.fragmentShader.includes('M3dVoronoiOut') && lavaCompiled.fragmentShader.includes('f2 - f1'), 'GLSL voronoi should expose F2-F1 edge');
  assert.ok(lavaCompiled.wgslShader.includes('M3dVoronoiOut') && lavaCompiled.wgslShader.includes('f2 - f1'), 'WGSL voronoi should expose F2-F1 edge');
  const lavaRamp = lavaGraph.nodes.find((n) => n.type === 'color_ramp');
  const darkStop = lavaRamp?.params?.stops?.find((s) => s.color === '#18181b');
  const orangeStops = lavaRamp?.params?.stops?.filter((s) => s.color === '#fb923c' || s.color === '#ea580c') || [];
  assert.ok(orangeStops.length >= 2, 'lava ramp should include multiple bright orange stops');
  assert.ok(darkStop && darkStop.pos >= 0.5 && darkStop.pos <= 0.65, 'lava dark crust stop should leave room for glowing orange magma');
  assert.ok(lavaGraph.nodes.some((n) => n.type === 'noise'), 'lava template should include domain-warping noise');
  assert.ok(lavaGraph.nodes.some((n) => n.type === 'bump'), 'lava template should include bump normal node');
  assert.ok(lavaGraph.links.some((l) => l.fromSocket === 'edge' && l.toSocket === 'fac'), 'lava template should drive color ramp with voronoi edge cracks');
});

test('sharing one shader across multiple objects keeps scene mode false and removes independently', () => {
  const prevObjects = sceneStore.userObjects;
  const prevShaders = sceneStore.shaders;
  const prevCounter = sceneStore.shaderCounter;
  const prevSceneShaderId = sceneStore.sceneShaderId;
  const prevActive = shaderEditor.activeShaderId;

  try {
    sceneStore.userObjects = [];
    sceneStore.shaders = [];
    sceneStore.shaderCounter = 0;
    sceneStore.sceneShaderId = null;
    shaderEditor.activeShaderId = null;

    const cube = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    cube.name = 'Cubo';
    const sphere = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    sphere.name = 'Esfera';
    sceneStore.userObjects.push(cube, sphere);

    const lava = createShaderAsset({ name: 'Lava', templateId: 'lava' });
    assignShaderToObject(cube, lava.id);
    assignShaderToObject(sphere, lava.id);

    assert.equal(getObjectShaderId(cube), lava.id);
    assert.equal(getObjectShaderId(sphere), lava.id);
    assert.deepEqual(getShaderAssignedObjects(lava.id), [cube, sphere]);
    assert.equal(isShaderAppliedToWholeScene(lava.id), false, 'sharing on all objects individually must NOT mark whole scene');

    assert.equal(removeShaderFromObject(cube, lava.id), 1);
    assert.equal(getObjectShaderId(cube), null);
    assert.equal(getObjectShaderId(sphere), lava.id);
  } finally {
    sceneStore.userObjects = prevObjects;
    sceneStore.shaders = prevShaders;
    sceneStore.shaderCounter = prevCounter;
    sceneStore.sceneShaderId = prevSceneShaderId;
    shaderEditor.activeShaderId = prevActive;
  }
});

test('shader manager shows status, highlights assigned shader in green, disables invalid put/remove buttons, and avoids auto-attaching on mode switch', () => {
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevObjects = sceneStore.userObjects;
  const prevSelected = sceneStore.selected;
  const prevShaders = sceneStore.shaders;
  const prevCounter = sceneStore.shaderCounter;
  const prevSceneShaderId = sceneStore.sceneShaderId;
  const prevActiveId = shaderEditor.activeShaderId;
  const prevActiveMode = shaderEditor.active;
  const prevDom = {
    shaderManagerList: dom.shaderManagerList,
    shaderManagerPopover: dom.shaderManagerPopover,
    shaderMgrTarget: dom.shaderMgrTarget,
    shaderObjectStatus: dom.shaderObjectStatus,
    shaderEditorPanel: dom.shaderEditorPanel,
    shaderNodeStage: dom.shaderNodeStage,
  };

  const stageRect = { left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400 };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.document = {
    createElement: (tag) => createMockElement(tag, stageRect),
    createElementNS: (_ns, tag) => createMockElement(tag, stageRect),
    querySelector: () => null,
  };

  try {
    const listEl = createMockElement('div', stageRect);
    const mgrTarget = createMockElement('span', stageRect);
    const objStatus = createMockElement('span', stageRect);
    dom.shaderManagerList = listEl;
    dom.shaderManagerPopover = { hidden: false };
    dom.shaderMgrTarget = mgrTarget;
    dom.shaderObjectStatus = objStatus;
    dom.shaderEditorPanel = null;
    dom.shaderNodeStage = null;

    sceneStore.userObjects = [];
    sceneStore.shaders = [];
    sceneStore.shaderCounter = 0;
    sceneStore.sceneShaderId = null;
    shaderEditor.activeShaderId = null;

    const cube = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    cube.name = 'Cubo';
    const sphere = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    sphere.name = 'Esfera';
    sceneStore.userObjects.push(cube, sphere);
    sceneStore.selected = cube;

    const s1 = createShaderAsset({ name: 'Principled', templateId: 'principled' });
    const s2 = createShaderAsset({ name: 'Lava', templateId: 'lava' });

    // Entering shader mode on unshaded cube must NOT auto-attach any shader
    setShaderModeLayout(true);
    assert.equal(getObjectShaderId(cube), null);
    assert.equal(formatSelectedShaderSummary(cube).text, 'Cubo · Sin shader');

    // Put s1 on Cubo -> Cubo shows s1, row for s1 is green (.is-assigned)
    assignShaderToObject(cube, s1.id);
    shaderEditor.activeShaderId = s2.id;
    renderShaderManagerList();

    assert.equal(mgrTarget.textContent, 'Cubo · Shader: Principled');
    assert.equal(objStatus.textContent, 'Cubo · Shader: Principled');
    assert.equal(mgrTarget.classList.contains('is-assigned'), true);
    assert.equal(listEl.children.length, 2);
    assert.equal(listEl.children[0].classList.contains('is-assigned'), true);
    assert.equal(listEl.children[1].classList.contains('is-assigned'), false);
    assert.equal(listEl.children[1].classList.contains('is-active'), true);

    // Open 3-dots on s1 (already on Cubo) -> Al objeto disabled, Quitar objeto enabled
    const s1DotsBtn = listEl.children[0].children[0].children[1].children[3];
    s1DotsBtn.dispatchMock('click', { stopPropagation() {} });
    const findButtons = (node, out = []) => {
      if (node.tagName === 'BUTTON') out.push(node);
      for (const c of node.children || []) findButtons(c, out);
      return out;
    };
    const s1Buttons = findButtons(listEl.children[0]);
    const putObj1 = s1Buttons.find((b) => b.dataset?.shaderOpt === 'put-object');
    const remObj1 = s1Buttons.find((b) => b.dataset?.shaderOpt === 'remove-object');
    assert.equal(putObj1.disabled, true);
    assert.equal(remObj1.disabled, false);

    // Open 3-dots on s2 (NOT on Cubo) -> Al objeto enabled, Quitar objeto disabled; click Al objeto -> puts s2 on Cubo only
    const s2DotsBtn = listEl.children[1].children[0].children[1].children[3];
    s2DotsBtn.dispatchMock('click', { stopPropagation() {} });
    const s2Buttons = findButtons(listEl.children[1]);
    const putObj2 = s2Buttons.find((b) => b.dataset?.shaderOpt === 'put-object');
    const remObj2 = s2Buttons.find((b) => b.dataset?.shaderOpt === 'remove-object');
    assert.equal(putObj2.disabled, false);
    assert.equal(remObj2.disabled, true);

    putObj2.dispatchMock('click', { stopPropagation() {} });
    assert.equal(getObjectShaderId(cube), s2.id);
    assert.equal(getObjectShaderId(sphere), null);
    assert.equal(isShaderAppliedToWholeScene(s2.id), false);
    assert.equal(listEl.children[1].classList.contains('is-assigned'), true);

    // Remove s2 from Cubo via Quitar objeto button -> Cubo reverts to Sin shader
    const s2ButtonsAfter = findButtons(listEl.children[1]);
    const remObj2After = s2ButtonsAfter.find((b) => b.dataset?.shaderOpt === 'remove-object');
    assert.equal(remObj2After.disabled, false);
    remObj2After.dispatchMock('click', { stopPropagation() {} });
    assert.equal(getObjectShaderId(cube), null);
    assert.equal(mgrTarget.textContent, 'Cubo · Sin shader');
  } finally {
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    dom.shaderManagerList = prevDom.shaderManagerList;
    dom.shaderManagerPopover = prevDom.shaderManagerPopover;
    dom.shaderMgrTarget = prevDom.shaderMgrTarget;
    dom.shaderObjectStatus = prevDom.shaderObjectStatus;
    dom.shaderEditorPanel = prevDom.shaderEditorPanel;
    dom.shaderNodeStage = prevDom.shaderNodeStage;
    sceneStore.userObjects = prevObjects;
    sceneStore.selected = prevSelected;
    sceneStore.shaders = prevShaders;
    sceneStore.shaderCounter = prevCounter;
    sceneStore.sceneShaderId = prevSceneShaderId;
    shaderEditor.activeShaderId = prevActiveId;
    shaderEditor.active = prevActiveMode;
  }
});

test('ShaderNodeCanvas purges stale pointers across controls, setGraph switches, and outside releases so single-finger drag never zooms', () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevRaf = globalThis.requestAnimationFrame;
  const stageRect = { left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400 };
  const winListeners = new Map();
  const docListeners = new Map();

  globalThis.requestAnimationFrame = (fn) => {
    fn();
    return 1;
  };
  globalThis.window = {
    addEventListener(type, fn, opts) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push({ fn, capture });
    },
    removeEventListener(type, fn, opts) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      const list = winListeners.get(type);
      if (!list) return;
      winListeners.set(type, list.filter((h) => h.fn !== fn || h.capture !== capture));
    },
    dispatchMock(type, eventObj) {
      for (const h of winListeners.get(type) || []) {
        h.fn(eventObj);
      }
    },
  };
  globalThis.document = {
    hidden: false,
    createElement: (tag) => createMockElement(tag, stageRect),
    createElementNS: (_ns, tag) => createMockElement(tag, stageRect),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      docListeners.set(type, list.filter((f) => f !== fn));
    },
  };

  try {
    const stageEl = createMockElement('div', stageRect);
    const canvas = new ShaderNodeCanvas(stageEl);
    canvas.zoom = 1.0;
    canvas.panX = 0;
    canvas.panY = 0;

    const baseEv = { preventDefault() {}, stopPropagation() {} };

    // 1. Tapping native form controls (<select>, <input type="color">, <input type="number">) must NOT track pinch pointers
    const selectTarget = createMockElement('select', stageRect);
    const colorTarget = createMockElement('input', stageRect);
    colorTarget.type = 'color';
    stageEl.dispatchMock('pointerdown', {
      ...baseEv,
      pointerId: 50,
      pointerType: 'touch',
      isPrimary: true,
      target: selectTarget,
      clientX: 120,
      clientY: 120,
    }, { captureOnly: true });
    stageEl.dispatchMock('pointerdown', {
      ...baseEv,
      pointerId: 51,
      pointerType: 'touch',
      isPrimary: true,
      target: colorTarget,
      clientX: 160,
      clientY: 160,
    }, { captureOnly: true });
    assert.equal(canvas._pointers.size, 0);

    // 2. Simulate a leaked touch pointer (no pointerup fired on stageEl), then a new single-finger primary touch
    stageEl.dispatchMock('pointerdown', {
      ...baseEv,
      pointerId: 101,
      pointerType: 'touch',
      isPrimary: true,
      target: stageEl,
      clientX: 50,
      clientY: 50,
    }, { captureOnly: true });
    assert.equal(canvas._pointers.size, 1);

    // New single finger starts with a fresh pointerId -> stale pointer 101 MUST be purged so pan works and zoom stays 1.0
    stageEl.dispatchMock('pointerdown', {
      ...baseEv,
      pointerId: 102,
      pointerType: 'touch',
      isPrimary: true,
      target: stageEl,
      clientX: 200,
      clientY: 200,
    });
    assert.equal(canvas._pointers.size, 1);
    assert.equal(canvas._pinchState, null);

    stageEl.dispatchMock('pointermove', {
      ...baseEv,
      pointerId: 102,
      pointerType: 'touch',
      isPrimary: true,
      target: stageEl,
      clientX: 280,
      clientY: 240,
    });
    assert.equal(canvas.zoom, 1.0, 'Single-finger drag must NOT trigger pinch zoom');
    assert.equal(canvas.panX, 80);
    assert.equal(canvas.panY, 40);

    // 3. Releasing pointer outside stageEl cleans up via window pointerup
    const outsideTarget = createMockElement('div', stageRect);
    globalThis.window.dispatchMock('pointerup', {
      ...baseEv,
      pointerId: 102,
      pointerType: 'touch',
      target: outsideTarget,
    });
    assert.equal(canvas._pointers.size, 0);
    assert.equal(canvas._dragState, null);

    // 4. Switching graph via setGraph clears any active pinch/pointer state (e.g., selecting new object)
    stageEl.dispatchMock('pointerdown', {
      ...baseEv,
      pointerId: 201,
      pointerType: 'touch',
      isPrimary: true,
      target: stageEl,
      clientX: 100,
      clientY: 100,
    });
    canvas.setGraph(createDefaultShaderGraph('principled'), { fit: false });
    assert.equal(canvas._pointers.size, 0);
    assert.equal(canvas._pinchState, null);
    assert.equal(canvas._dragState, null);

    // 5. Genuine 2-finger pinch (isPrimary true + isPrimary false) still zooms accurately
    canvas.zoom = 1.0;
    canvas.panX = 0;
    canvas.panY = 0;
    stageEl.dispatchMock('pointerdown', {
      ...baseEv,
      pointerId: 301,
      pointerType: 'touch',
      isPrimary: true,
      target: stageEl,
      clientX: 200,
      clientY: 200,
    }, { captureOnly: true });
    stageEl.dispatchMock('pointerdown', {
      ...baseEv,
      pointerId: 302,
      pointerType: 'touch',
      isPrimary: false,
      target: stageEl,
      clientX: 300,
      clientY: 200,
    }, { captureOnly: true });
    assert.equal(canvas._pointers.size, 2);
    assert.ok(canvas._pinchState);

    stageEl.dispatchMock('pointermove', {
      ...baseEv,
      pointerId: 301,
      pointerType: 'touch',
      isPrimary: true,
      target: stageEl,
      clientX: 150,
      clientY: 200,
    }, { captureOnly: true });
    stageEl.dispatchMock('pointermove', {
      ...baseEv,
      pointerId: 302,
      pointerType: 'touch',
      isPrimary: false,
      target: stageEl,
      clientX: 350,
      clientY: 200,
    }, { captureOnly: true });
    assert.ok(Math.abs(canvas.zoom - 2.0) < 1e-6);

    canvas.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.requestAnimationFrame = prevRaf;
  }
});





