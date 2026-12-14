import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BoxGeometry,
  StandardMaterial,
  Mesh,
  Scene,
  Vec3,
  RAD2DEG,
} from '../made3d.module.js';
import { MeshEditor, restoreMeshModelingState } from '../src/modules/modeling.js';
import {
  Bone,
  Skeleton,
  SkinnedMesh,
  createTwoBoneChainData,
} from '../src/modules/rigging.js';
import { dom } from '../editor/dom.js';
import { viewport, sceneStore, edit, rig, sculpt, paint, shaderEditor } from '../editor/store.js';
import { history } from '../editor/history.js';
import { setGizmoMode } from '../editor/viewport.js';
import { syncGizmoXyzPanel, bindGizmoControls } from '../editor/ui/gizmoPanel.js';

function createMockInput(extra = {}) {
  const listeners = new Map();
  const el = {
    value: '',
    step: '0.1',
    disabled: false,
    hidden: false,
    textContent: '',
    dataset: {},
    classList: {
      toggle() {},
      add() {},
      remove() {},
      contains() { return false; },
    },
    closest() { return null; },
    addEventListener(type, fn) {
      const arr = listeners.get(type) || [];
      arr.push(fn);
      listeners.set(type, arr);
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) || []) fn(event);
    },
    ...extra,
  };
  return el;
}

test('MeshEditor numeric rotate y scale funcionan sobre caras, aristas y vértices y reinician sesión al cambiar selección', () => {
  const mesh = new Mesh(new BoxGeometry(2, 2, 2), new StandardMaterial());
  mesh.position.set(3, 1, -2);
  mesh.updateWorldMatrix(true, true);

  const editor = new MeshEditor({ enabled: true, selectionMode: 'face', transformMode: 'rotate' });
  editor.setMesh(mesh);
  editor.selectedFaces.add(0);

  const base = editor.baseMesh;
  const selVerts = Array.from(base.getSelectedVertexIndices('face', editor.selectedFaces));
  assert.equal(selVerts.length, 4);

  const cBefore = editor.getSelectionCentroidLocal(new Vec3()).clone();
  assert.equal(editor.setSelectionNumericRotateAxis('y', 90), true);
  assert.deepEqual(editor.getSelectionNumericRotateDeg(), { x: 0, y: 90, z: 0 });

  // El centroide de la cara rotada alrededor de su centro permanece estable
  const cAfterRot = editor.getSelectionCentroidLocal(new Vec3());
  assert.ok(cAfterRot.distanceTo(cBefore) < 1e-5);

  // Encadenar eje X sobre la misma sesión no acumula deriva
  assert.equal(editor.setSelectionNumericRotateAxis('x', 45), true);
  assert.deepEqual(editor.getSelectionNumericRotateDeg(), { x: 45, y: 90, z: 0 });

  // Cambiar de modo a Escalar reinicia la sesión anterior y escala sin colapsar en 0
  editor.setTransformMode('scale');
  assert.deepEqual(editor.getSelectionNumericScale(), { x: 1, y: 1, z: 1 });
  assert.equal(editor.setSelectionNumericScaleAxis('x', 2), true);
  assert.equal(editor.setSelectionNumericScaleAxis('y', 0), true);
  const sc = editor.getSelectionNumericScale();
  assert.equal(sc.x, 2);
  assert.ok(sc.y > 0 && sc.y <= 1e-4);

  // Al volver a un factor válido después de 0, los vértices recuperan extensión no colapsada
  assert.equal(editor.setSelectionNumericScaleAxis('y', 1.5), true);
  const ys = selVerts.map((vi) => base.verts[vi].y);
  assert.ok(Math.max(...ys) - Math.min(...ys) > 1.0);

  // Probar aristas y vértices
  editor.setSelectionMode('edge');
  editor.selectedEdges = new Set([0]);
  assert.equal(editor.setSelectionNumericScaleAxis('z', 2), true);
  editor.setSelectionMode('vertex');
  editor.selectedVertices = new Set([0, 1]);
  assert.equal(editor.setSelectionNumericRotateAxis('z', 30), true);
});

test('Panel numérico del Gizmo edita topología (Mover/Rotar/Escalar), respeta selección vacía y deshace con History', () => {
  const prevDoc = globalThis.document;
  const prevPanel = dom.gizmoXyzPanel;
  const prevTitle = dom.gizmoXyzTitle;
  const prevX = dom.gizmoValX;
  const prevY = dom.gizmoValY;
  const prevZ = dom.gizmoValZ;
  const prevEditActive = edit.active;
  const prevEditMesh = edit.editor.mesh;
  const prevSelected = sceneStore.selected;
  const prevXyzOpen = viewport.gizmoXyzOpen;
  const prevScene = viewport.scene;

  const panel = createMockInput({ hidden: true });
  const title = createMockInput();
  const inpX = createMockInput();
  const inpY = createMockInput();
  const inpZ = createMockInput();
  inpX.closest = (sel) => (sel === '#gizmo-xyz-panel' ? panel : null);
  inpY.closest = (sel) => (sel === '#gizmo-xyz-panel' ? panel : null);
  inpZ.closest = (sel) => (sel === '#gizmo-xyz-panel' ? panel : null);

  const listenersDoc = new Map();
  globalThis.document = {
    activeElement: null,
    querySelectorAll() { return []; },
    addEventListener(t, fn) { listenersDoc.set(t, fn); },
  };

  dom.gizmoXyzPanel = panel;
  dom.gizmoXyzTitle = title;
  dom.gizmoValX = inpX;
  dom.gizmoValY = inpY;
  dom.gizmoValZ = inpZ;

  const scene = new Scene();
  const mesh = new Mesh(new BoxGeometry(2, 2, 2), new StandardMaterial());
  mesh.position.set(5, 0, 0);
  scene.add(mesh);

  viewport.scene = scene;
  sceneStore.selected = mesh;
  sculpt.active = false;
  paint.active = false;
  shaderEditor.active = false;
  rig.active = false;
  viewport.gizmoXyzOpen = true;
  edit.active = true;
  edit.editor.setEnabled(true);
  edit.editor.setSelectionMode('face');
  edit.editor.setTransformMode('rotate');
  edit.editor.setMesh(mesh);
  history.clear();

  try {
    bindGizmoControls();

    // Sin caras seleccionadas: inputs deshabilitados y nunca toca mesh.position
    edit.editor.clearSelection();
    syncGizmoXyzPanel();
    assert.equal(panel.hidden, false);
    assert.equal(inpX.disabled, true);
    assert.equal(inpY.disabled, true);
    assert.equal(inpZ.disabled, true);

    // Con cara seleccionada en Rotar
    edit.editor.selectedFaces.add(0);
    syncGizmoXyzPanel();
    assert.equal(inpX.disabled, false);
    assert.equal(title.textContent, 'Rotar');
    assert.equal(inpX.value, '0');

    const v0Before = { ...edit.editor.baseMesh.verts[edit.editor.baseMesh.faces[0][0]] };
    inpY.dispatch('focus');
    inpY.value = '90';
    inpY.dispatch('input');
    inpY.dispatch('change');

    const v0AfterRot = { ...edit.editor.baseMesh.verts[edit.editor.baseMesh.faces[0][0]] };
    assert.notDeepEqual(v0AfterRot, v0Before);
    assert.equal(mesh.position.x, 5);
    assert.equal(history.canUndo, true);

    // Con cutTool activo, el panel numérico se oculta
    edit.editor.setCutTool('knife');
    syncGizmoXyzPanel();
    assert.equal(panel.hidden, true);
    edit.editor.setCutTool(null);

    // En Escalar: escala la cara y luego Undo restaura vértices originales
    edit.editor.setTransformMode('scale');
    syncGizmoXyzPanel();
    assert.equal(title.textContent, 'Escalar');
    assert.equal(inpX.value, '1.00');
    inpX.dispatch('focus');
    inpX.value = '2';
    inpX.dispatch('input');
    inpX.dispatch('change');
    assert.equal(history.undoStack.length, 2);

    assert.ok(history.undo()); // deshace Escalar
    assert.ok(history.undo()); // deshace Rotar
    assert.ok(Math.abs(edit.editor.baseMesh.verts[edit.editor.baseMesh.faces[0][0]].x - v0Before.x) < 1e-4);
  } finally {
    globalThis.document = prevDoc;
    dom.gizmoXyzPanel = prevPanel;
    dom.gizmoXyzTitle = prevTitle;
    dom.gizmoValX = prevX;
    dom.gizmoValY = prevY;
    dom.gizmoValZ = prevZ;
    edit.active = prevEditActive;
    edit.editor.setMesh(prevEditMesh);
    sceneStore.selected = prevSelected;
    viewport.gizmoXyzOpen = prevXyzOpen;
    viewport.scene = prevScene;
    history.clear();
  }
});

test('Panel numérico del Gizmo transforma huesos FK e IK, refresca SkinnedMesh/SkeletonHelper y deshace ikPolePatch', () => {
  const prevDoc = globalThis.document;
  const prevPanel = dom.gizmoXyzPanel;
  const prevTitle = dom.gizmoXyzTitle;
  const prevX = dom.gizmoValX;
  const prevY = dom.gizmoValY;
  const prevZ = dom.gizmoValZ;
  const prevScene = viewport.scene;
  const prevSelected = sceneStore.selected;
  const prevGizmo = viewport.gizmo;
  const prevXyzOpen = viewport.gizmoXyzOpen;
  const prevEditActive = edit.active;

  const panel = createMockInput({ hidden: true });
  const title = createMockInput();
  const inpX = createMockInput();
  const inpY = createMockInput();
  const inpZ = createMockInput();
  inpX.closest = () => null;
  inpY.closest = () => null;
  inpZ.closest = () => null;

  globalThis.document = {
    activeElement: null,
    querySelectorAll() { return []; },
    getElementById() { return null; },
  };
  dom.gizmoXyzPanel = panel;
  dom.gizmoXyzTitle = title;
  dom.gizmoValX = inpX;
  dom.gizmoValY = inpY;
  dom.gizmoValZ = inpZ;

  const scene = new Scene();
  const root = new Bone('Raiz', 0.1);
  const upper = new Bone('Hombro_L', 1.0);
  upper.position.set(0, 2, 0);
  const mid = new Bone('Codo_L', 1.0);
  mid.position.set(1, 0, 0);
  const end = new Bone('Muneca_L', 0.5);
  end.position.set(1, 0, 0);
  root.add(upper);
  upper.add(mid);
  mid.add(end);
  scene.add(root);

  const skinned = new SkinnedMesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
  const skeleton = new Skeleton([root, upper, mid, end]);
  skinned.bind(skeleton);
  scene.add(skinned);

  let skinRefreshes = 0;
  const origRefresh = skinned.refreshSkinning.bind(skinned);
  skinned.refreshSkinning = () => {
    skinRefreshes++;
    return origRefresh();
  };

  let rigInvalidations = 0;
  const mockGizmo = {
    mode: 'rotate',
    space: 'local',
    objects: [],
    attach() {},
    setMode(m) { this.mode = m; },
    invalidateRig() { rigInvalidations++; },
  };

  // Configurar cadena IK sobre el brazo
  upper.userData = { rigType: 'ik', ikRole: 'upper', ikChainId: 'arm_L' };
  mid.userData = { rigType: 'ik', ikRole: 'pole', ikChainId: 'arm_L' };
  end.userData = { rigType: 'ik', ikRole: 'effector', ikChainId: 'arm_L' };
  const chain = createTwoBoneChainData('arm_L', upper, mid, end, root, { defaultPoleZ: -1 });
  root.userData.ikRig = { version: 1, chains: [chain] };

  viewport.scene = scene;
  viewport.gizmo = mockGizmo;
  edit.active = false;
  sculpt.active = false;
  paint.active = false;
  shaderEditor.active = false;
  rig.active = false;
  viewport.gizmoXyzOpen = true;
  history.clear();

  try {
    bindGizmoControls();

    // 1. Rotar hueso FK / root mediante entrada numérica
    sceneStore.selected = upper;
    mockGizmo.mode = 'rotate';
    syncGizmoXyzPanel();
    assert.equal(panel.hidden, false);
    assert.equal(inpZ.value, '0');

    inpZ.dispatch('focus');
    inpZ.value = '45';
    inpZ.dispatch('input');
    inpZ.dispatch('change');

    assert.ok(Math.abs(upper.rotation.z * RAD2DEG - 45) < 1e-3);
    assert.ok(skinRefreshes > 0);
    assert.ok(rigInvalidations > 0);
    assert.equal(history.undoStack.length, 1);

    // Undo restaura la rotación y refresca SkinnedMesh + gizmo
    const skinBeforeUndo = skinRefreshes;
    assert.ok(history.undo());
    assert.ok(Math.abs(upper.rotation.z) < 1e-4);
    assert.ok(skinRefreshes > skinBeforeUndo);

    // 2. Mover polo IK (codo) y verificar ikPolePatch en Undo/Redo
    sceneStore.selected = mid;
    mockGizmo.mode = 'translate';
    syncGizmoXyzPanel();
    const origPole = { ...chain.poleLocal };
    const startWorldZ = parseFloat(inpZ.value);

    inpZ.dispatch('focus');
    inpZ.value = String(startWorldZ + 0.8);
    inpZ.dispatch('input');
    inpZ.dispatch('change');

    const movedPole = { ...chain.poleLocal };
    assert.ok(Math.hypot(movedPole.x - origPole.x, movedPole.y - origPole.y, movedPole.z - origPole.z) > 1e-3);
    const lastCmd = history.undoStack[history.undoStack.length - 1];
    assert.ok(lastCmd.ikPolePatch);

    assert.ok(history.undo());
    assert.ok(Math.abs(chain.poleLocal.z - origPole.z) < 1e-4);
    assert.ok(history.redo());
    assert.ok(Math.abs(chain.poleLocal.z - movedPole.z) < 1e-4);

    // 3. Salir de boneTool al pulsar modo de gizmo selecciona el hueso activo del Rigger
    rig.active = true;
    rig.rigger.boneTool = true;
    rig.rigger.selectedBone = end;
    sceneStore.selected = skinned;
    setGizmoMode('translate');
    assert.equal(rig.rigger.boneTool, false);
    assert.equal(sceneStore.selected, end);
  } finally {
    globalThis.document = prevDoc;
    dom.gizmoXyzPanel = prevPanel;
    dom.gizmoXyzTitle = prevTitle;
    dom.gizmoValX = prevX;
    dom.gizmoValY = prevY;
    dom.gizmoValZ = prevZ;
    viewport.scene = prevScene;
    sceneStore.selected = prevSelected;
    viewport.gizmo = prevGizmo;
    viewport.gizmoXyzOpen = prevXyzOpen;
    edit.active = prevEditActive;
    rig.active = false;
    rig.rigger.boneTool = false;
    rig.rigger.selectedBone = null;
    history.clear();
  }
});
