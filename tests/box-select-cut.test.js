import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BoxGeometry,
  Geometry,
  Mesh,
  PerspectiveCamera,
  OrthographicCamera,
  Picker,
  Scene,
  StandardMaterial,
  Vec3,
} from '../made3d.module.js';
import { EditableMesh, MeshEditor } from '../src/modules/modeling.js';
import fs from 'node:fs';
import { GizmoBase, beginDrag, updateDrag } from '../src/modules/gizmo.js';

function createMockDomElement(width = 800, height = 600) {
  const listeners = new Map();
  return {
    clientWidth: width,
    clientHeight: height,
    offsetLeft: 0,
    offsetTop: 0,
    style: {},
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture() { return false; },
    getBoundingClientRect() {
      return { left: 0, top: 0, width, height, right: width, bottom: height };
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatch(type, ev = {}) {
      const event = {
        type,
        pointerId: 1,
        pointerType: 'touch',
        button: 0,
        buttons: 1,
        clientX: 0,
        clientY: 0,
        shiftKey: false,
        target: this,
        stopImmediatePropagation() {},
        preventDefault() {},
        ...ev,
      };
      const arr = (listeners.get(type) || []).slice();
      for (const fn of arr) fn(event);
    },
  };
}

function makeDividedStripEditableMesh() {
  // Rectángulo de lado a lado (x: -3..+3, y: -1..+1) con 3 divisiones horizontales:
  // Cara 0 (izquierda): x in [-3, -1]
  // Cara 1 (centro):    x in [-1,  1]
  // Cara 2 (derecha):   x in [ 1,  3]
  const em = new EditableMesh();
  em.verts = [
    new Vec3(-3, -1, 0), // 0
    new Vec3(-1, -1, 0), // 1
    new Vec3(1, -1, 0),  // 2
    new Vec3(3, -1, 0),  // 3
    new Vec3(-3, 1, 0),  // 4
    new Vec3(-1, 1, 0),  // 5
    new Vec3(1, 1, 0),   // 6
    new Vec3(3, 1, 0),   // 7
  ];
  em.faces = [
    [0, 1, 5, 4], // cara izquierda (0)
    [1, 2, 6, 5], // cara central (1)
    [2, 3, 7, 6], // cara derecha (2)
  ];
  return em;
}

function makeOrthoCam() {
  const cam = new OrthographicCamera(-5, 5, 3, -3, 0.1, 100);
  cam.position.set(0, 0, 10);
  cam.lookAt(0, 0, 0);
  cam.updateWorldMatrix(true, false);
  cam.updateViewMatrix();
  return cam;
}

function createEditorWithMesh(mesh, cam, domEl, width = 800, height = 600) {
  const controls = {
    enabled: true,
    _dTheta: 0,
    _dPhi: 0,
    cancelPointer() {},
  };
  const editor = new MeshEditor();
  editor._W = width;
  editor._H = height;
  editor.setMesh(mesh);
  editor.setEnabled(true);
  editor.attach({
    domElement: domEl,
    pointerDownTarget: domEl,
    getCamera: () => cam,
    getControls: () => controls,
    getControlsEnabled: () => editor.cutTool !== 'knife',
  });
  return { editor, controls };
}

test('Recuadro topológico: exige >=50% de área en caras y >=50% de longitud en aristas', () => {
  const em = makeDividedStripEditableMesh();
  const geo = em.toGeometry();
  const mesh = new Mesh(geo, new StandardMaterial());
  mesh._subsurf = { baseMesh: em, level: 0 };
  mesh.updateWorldMatrix(true, false);

  const cam = makeOrthoCam();
  const domEl = createMockDomElement(800, 600);
  const { editor } = createEditorWithMesh(mesh, cam, domEl, 800, 600);

  // En pantalla (W=800, ortho [-5, 5] => 80 px por unidad, centro x=400):
  // x=-3 -> 160px, x=-1 -> 320px, x=1 -> 480px, x=3 -> 640px
  // y=1 -> 200px, y=-1 -> 400px

  // 1. Recuadro que cubre la división izquierda (160..320) y apenas toca el 15% de la central (320..344)
  editor.setSelectionMode('face');
  editor._selectElementsInBox(cam, 150, 180, 344, 420, false);
  assert.deepEqual([...editor.selectedFaces], [0], 'Solo debe seleccionar la cara izquierda y no la del medio al rozarla');

  // 2. Recuadro en punta izquierda (cubre ~65% de cara 0, 0% de las demás)
  editor._selectElementsInBox(cam, 140, 180, 265, 420, false);
  assert.deepEqual([...editor.selectedFaces], [0], 'Debe seleccionar la cara de la punta izquierda cuando supera el 50%');

  // 3. Recuadro que sí cubre >= 60% de la cara central (x=-1..+0.25 => 320..420): selecciona cara 0 y cara 1
  editor._selectElementsInBox(cam, 150, 180, 420, 420, false);
  assert.deepEqual([...editor.selectedFaces].sort((a, b) => a - b), [0, 1], 'Debe incluir la cara central cuando cubre >= 50%');

  // 4. Modo aristas: recuadro en izquierda + roce de 15% hacia el medio solo selecciona aristas del tramo izquierdo (>=50% dentro)
  editor.setSelectionMode('edge');
  editor._selectElementsInBox(cam, 150, 180, 344, 420, false);
  const edges = em.getEdges();
  const selEdgePairs = [...editor.selectedEdges].map((ei) => `${edges[ei].a}-${edges[ei].b}`).sort();
  assert.deepEqual(selEdgePairs, ['0-1', '0-4', '1-5', '4-5'], 'Solo deben seleccionarse las aristas cubiertas >= 50%');

  // 5. Modo vértices: solo los vértices dentro del recuadro
  editor.setSelectionMode('vertex');
  editor._selectElementsInBox(cam, 150, 180, 344, 420, false);
  assert.deepEqual([...editor.selectedVertices].sort((a, b) => a - b), [0, 1, 4, 5]);
});

test('Modo Edición: el cursor (select) NO crea recuadro al arrastrar, pero mantener pulsado sí lo activa en cualquier modo', async () => {
  const em = makeDividedStripEditableMesh();
  const mesh = new Mesh(em.toGeometry(), new StandardMaterial());
  mesh._subsurf = { baseMesh: em, level: 0 };
  mesh.updateWorldMatrix(true, false);

  const cam = makeOrthoCam();
  const domEl = createMockDomElement(800, 600);
  const { editor, controls } = createEditorWithMesh(mesh, cam, domEl, 800, 600);
  assert.equal(editor.boxSelectHoldMs, 1500);
  editor.boxSelectHoldMs = 25;
  editor.longPressMs = 5000;

  // 1. En modo Cursor ('select'), un arrastre normal NO debe iniciar boxDrag ni bloquear la cámara
  editor.setTransformMode('select');
  domEl.dispatch('pointerdown', { clientX: 50, clientY: 50, pointerId: 1 });
  assert.equal(editor.boxDrag, null);
  domEl.dispatch('pointermove', { clientX: 250, clientY: 250, pointerId: 1 });
  assert.equal(editor.boxDrag, null);
  assert.equal(controls.enabled, true);
  domEl.dispatch('pointerup', { clientX: 250, clientY: 250, pointerId: 1 });

  // 2. Manteniendo pulsado en modo Cursor ('select') arma el recuadro y selecciona
  domEl.dispatch('pointerdown', { clientX: 150, clientY: 180, pointerId: 2 });
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(editor.boxDrag && editor.boxDrag.armed === true, 'El recuadro debe armarse tras la pulsación sostenida en Cursor');
  assert.equal(controls.enabled, false);
  domEl.dispatch('pointermove', { clientX: 344, clientY: 420, pointerId: 2 });
  assert.equal(editor.boxDrag.started, true);
  domEl.dispatch('pointerup', { clientX: 344, clientY: 420, pointerId: 2 });
  assert.equal(editor.boxDrag, null);
  assert.equal(controls.enabled, true);
  assert.deepEqual([...editor.selectedFaces], [0]);

  // 3. Manteniendo pulsado también funciona en modo Mover ('translate')
  editor.clearSelection();
  editor.setTransformMode('translate');
  domEl.dispatch('pointerdown', { clientX: 490, clientY: 180, pointerId: 3 });
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(editor.boxDrag && editor.boxDrag.armed === true, 'El recuadro también debe armarse en modo Mover');
  domEl.dispatch('pointermove', { clientX: 660, clientY: 420, pointerId: 3 });
  domEl.dispatch('pointerup', { clientX: 660, clientY: 420, pointerId: 3 });
  assert.deepEqual([...editor.selectedFaces], [2]);
});

test('Modo Escena/Objeto: pulsación sostenida selecciona múltiples objetos con recuadro en select y translate para moverlos juntos', async () => {
  const scene = new Scene();
  const cam = makeOrthoCam();
  const mat = new StandardMaterial();

  const meshA = new Mesh(new BoxGeometry(1.2, 1.2, 1.2), mat);
  meshA.name = 'CuboA';
  meshA.position.set(-3, 0, 0);

  const meshB = new Mesh(new BoxGeometry(1.2, 1.2, 1.2), mat);
  meshB.name = 'CuboB';
  meshB.position.set(0, 0, 0);

  const meshC = new Mesh(new BoxGeometry(1.2, 1.2, 1.2), mat);
  meshC.name = 'CuboC';
  meshC.position.set(3.5, 0, 0);

  const floor = new Mesh(new BoxGeometry(20, 0.1, 20), mat);
  floor.isFloor = true;

  scene.add(meshA, meshB, meshC, floor);
  scene.updateMatrixWorld();

  const domEl = createMockDomElement(800, 600);
  const controls = { enabled: true, cancelPointer() {} };
  const picker = new Picker();
  const gizmo = new GizmoBase(cam, domEl, {
    overlay: { width: 800, height: 600, style: {}, getContext: () => ({}) },
    controls,
    picker,
    selectionRoot: scene,
    mode: 'translate',
  });
  assert.equal(gizmo.boxSelectHoldMs, 1500);
  gizmo.boxSelectHoldMs = 25;
  gizmo.longPressMs = 5000;

  // x=-3 -> 160px, x=0 -> 400px, x=3.5 -> 680px
  // Mantener pulsado en modo Mover y arrastrar sobre CuboA y CuboB (sin tocar CuboC)
  domEl.dispatch('pointerdown', { clientX: 80, clientY: 160, pointerId: 10 });
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(gizmo.boxDrag && gizmo.boxDrag.armed === true, 'GizmoBase debe armar boxDrag en modo translate');
  domEl.dispatch('pointermove', { clientX: 470, clientY: 440, pointerId: 10 });
  assert.equal(gizmo.boxDrag.started, true);
  domEl.dispatch('pointerup', { clientX: 470, clientY: 440, pointerId: 10 });

  assert.equal(gizmo.objects.length, 2, 'Solo CuboA y CuboB deben seleccionarse (excluyendo CuboC y el suelo)');
  assert.ok(gizmo.objects.includes(meshA));
  assert.ok(gizmo.objects.includes(meshB));
  assert.ok(!gizmo.objects.includes(meshC));
  assert.ok(!gizmo.objects.includes(floor));

  // Mover los objetos seleccionados juntos mediante el gizmo
  const frame = gizmo._frame();
  const drag = beginDrag(gizmo, 'x', frame, gizmo._ray(280, 300), 280, 300, { pointerId: 12, shiftKey: false });
  assert.ok(drag);
  updateDrag(gizmo, drag, gizmo._ray(360, 300), 360, 300);
  assert.ok(meshA.position.x > -3 + 0.2, 'CuboA debe moverse con el gizmo');
  assert.ok(meshB.position.x > 0 + 0.2, 'CuboB debe moverse al mismo tiempo con el gizmo');
  assert.equal(meshC.position.x, 3.5, 'CuboC no seleccionado debe permanecer quieto');

  // También funciona en modo Cursor ('select') y basta con rozar un objeto para seleccionarlo
  gizmo.setMode('select');
  // CuboC ocupa X=[2.9..4.1] => 632..728px, Y=[-0.6..0.6] => 252..348px.
  // Recuadro que apenas roza el borde izquierdo de CuboC (615..645px, 280..320px) sin tocar la mitad ni sus esquinas:
  domEl.dispatch('pointerdown', { clientX: 615, clientY: 280, pointerId: 11 });
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(gizmo.boxDrag && gizmo.boxDrag.armed === true, 'GizmoBase debe armar boxDrag también en modo Cursor (select)');
  domEl.dispatch('pointermove', { clientX: 645, clientY: 320, pointerId: 11 });
  domEl.dispatch('pointerup', { clientX: 645, clientY: 320, pointerId: 11 });
  assert.deepEqual(gizmo.objects, [meshC], 'En modo Objeto debe bastar con rozar el borde del objeto para seleccionarlo');

  gizmo.dispose();

  const menuSrc = fs.readFileSync(new URL('../editor/ui/viewportMenu.js', import.meta.url), 'utf8');
  assert.match(menuSrc, /LONG_PRESS_MS\s*=\s*2500/, 'El menú de luces/HDRI debe abrirse tras 2.5 segundos');
  const tplSrc = fs.readFileSync(new URL('../editor/ui/templates/editModeTemplate.js', import.meta.url), 'utf8');
  assert.match(tplSrc, /id="edit-snap-division"[^>]*checked/, 'Debe existir Ajustar división activado por defecto en los 3 puntos');
});

test('División 360°: Ajustar división ON reposiciona al arrastrar (sin ¼/½/¾) y OFF corta sin ajustar ni corregir', () => {
  const em = EditableMesh.fromGeometry(new BoxGeometry(2, 2, 2));
  const cam = makeOrthoCam();
  const mesh = new Mesh(em.toGeometry(), new StandardMaterial());
  mesh._subsurf = { baseMesh: em, level: 0 };
  mesh.updateWorldMatrix(true, false);

  const projVerts = em.verts.map((v) => {
    const p = new Vec3(v.x, v.y, v.z).project(cam);
    return { x: (p.x * 0.5 + 0.5) * 800, y: (-p.y * 0.5 + 0.5) * 600, w: 1 };
  });
  const faceFrontMask = new Uint8Array(em.faces.length).fill(1);
  let frontFace = -1;
  for (let fi = 0; fi < em.faces.length; fi++) {
    const c = em.computeFaceCenter(fi, new Vec3());
    if (c.z > 0.5) { frontFace = fi; break; }
  }
  assert.ok(frontFace >= 0);

  // 1. Con snapDivision = true ya NO ajusta a ¼, ½, ¾ (u = 0.31 se mantiene en ~0.31 / ~0.69)
  const planNoQuarterSnap = em.computeLoopCutPlan({
    projVerts,
    faceFrontMask,
    anchorFace: frontFace,
    anchorLocal: new Vec3(-0.38, 0, 1),
    isVerticalCut: true,
    snapDivision: true,
    planeNormalLocal: new Vec3(1, 0, 0),
    planePointLocal: new Vec3(-0.38, 0, 1),
  });
  assert.equal(planNoQuarterSnap.kind, 'ring');
  const tOn = [...planNoQuarterSnap.edgeFractions.values()][0];
  assert.ok(
    Math.abs(tOn - 0.31) < 1e-4 || Math.abs(tOn - 0.69) < 1e-4,
    `Con Ajustar división ON ya no debe forzar ¼/½/¾; esperado ~0.31/0.69, obtenido ${tOn}`
  );

  // 2. Arrastre completo desde x0=352 (u=0.20, x=-0.60) hasta x1=456 (u=0.85, x=+0.70):
  //    - Cubo (-1..1) proyecta en X=[320..480], Y=[220..380] (cam ortho -5..5 -> 80px/u)
  const domEl = createMockDomElement(800, 600);
  const { editor } = createEditorWithMesh(mesh, cam, domEl, 800, 600);
  editor.setCutTool('loop');

  editor.setSnapDivision(true);
  const dragOn = editor._buildLoopPlanFromDrag(cam, 352, 300, 456, 300, true);
  assert.equal(dragOn.kind, 'ring');
  const dragOnX = dragOn.previewSegments[0][0].x;
  assert.ok(Math.abs(dragOnX - 0.70) < 0.05, `Con Ajustar división ON debe reposicionar hacia x1 (+0.70), obtenido x=${dragOnX}`);

  // Si los rayos no impactan directamente (miss) con Ajustar división ON, reposiciona al centro de la cara más cercana
  const dragOnMiss = editor._buildLoopPlanFromDrag(cam, 510, 300, 600, 300, true);
  assert.equal(dragOnMiss.kind, 'ring');
  assert.ok(Math.abs(dragOnMiss.previewSegments[0][0].x - 0) < 1e-4, 'Con Ajustar división ON al no impactar reposiciona al centro');

  // 3. Con Ajustar división OFF: sí se mueve normalmente hacia (x1, y1), pero NO se acomoda al centro ni corrige
  editor.setSnapDivision(false);
  const dragOff = editor._buildLoopPlanFromDrag(cam, 352, 300, 456, 300, true);
  assert.equal(dragOff.kind, 'ring');
  const dragOffX = dragOff.previewSegments[0][0].x;
  assert.ok(Math.abs(dragOffX - 0.70) < 0.05, `Con Ajustar división OFF debe moverse normalmente hacia x1 (+0.70), obtenido x=${dragOffX}`);

  const dragOffMiss = editor._buildLoopPlanFromDrag(cam, 510, 300, 520, 300, true);
  assert.equal(dragOffMiss.kind, 'ring');
  const dragOffMissX = dragOffMiss.previewSegments[0][0].x;
  assert.ok(dragOffMissX > 0.99, `Con Ajustar división OFF al salir por el borde derecho debe quedar pegado al borde (~1.0), sin saltar al centro (x=${dragOffMissX})`);

  // 4. Con snapDivision = false permite cortar cerca del borde (u = 0.015) sin clamp a 0.04
  const nearEdgePlan = em.computeLoopCutPlan({
    projVerts,
    faceFrontMask,
    anchorFace: frontFace,
    anchorLocal: new Vec3(-0.97, 0, 1),
    isVerticalCut: true,
    snapDivision: false,
    planeNormalLocal: new Vec3(1, 0, 0),
    planePointLocal: new Vec3(-0.97, 0, 1),
  });
  const nearEdgeT = [...nearEdgePlan.edgeFractions.values()][0];
  assert.ok(Math.abs(nearEdgeT - 0.015) < 1e-4 || Math.abs(nearEdgeT - 0.985) < 1e-4, `Sin ajustes debe respetar borde u=0.015, obtenido ${nearEdgeT}`);

  // 5. En quad trapezoidal, el corte con snapDivision=false pasa exactamente por anchorLocal (sin desplazar)
  const trap = new EditableMesh(
    [
      new Vec3(-2, -1, 0),
      new Vec3(2, -1, 0),
      new Vec3(0.5, 1, 0),
      new Vec3(-0.5, 1, 0),
    ],
    [[0, 1, 2, 3]],
    [[[0, 0], [1, 0], [1, 1], [0, 1]]]
  );
  const trapProj = trap.verts.map((v) => {
    const p = v.clone().project(cam);
    return { x: (p.x * 0.5 + 0.5) * 800, y: (-p.y * 0.5 + 0.5) * 600, w: 1 };
  });
  const trapAnchor = new Vec3(-1.0, -0.5, 0);
  const trapPlan = trap.computeLoopCutPlan({
    projVerts: trapProj,
    faceFrontMask: new Uint8Array([1]),
    anchorFace: 0,
    anchorLocal: trapAnchor,
    isVerticalCut: true,
    snapDivision: false,
    planeNormalLocal: new Vec3(1, 0, 0),
    planePointLocal: trapAnchor,
  });
  assert.equal(trapPlan.kind, 'ring');
  const [segA, segB] = trapPlan.previewSegments[0];
  const segXAtAnchorY = segA.x + (segB.x - segA.x) * ((trapAnchor.y - segA.y) / (segB.y - segA.y));
  assert.ok(Math.abs(segXAtAnchorY - trapAnchor.x) < 1e-4, `Corte en trapezoide debe pasar por x=${trapAnchor.x}, obtuvo x=${segXAtAnchorY}`);

  // 6. En modo plano, snapVertices=false no pega cortes cercanos al vértice (t=0.01)
  const planeMeshSnap = EditableMesh.fromGeometry(new BoxGeometry(2, 2, 2));
  const resSnap = planeMeshSnap.sliceByPlaneLocal(new Vec3(-0.98, 0, 0), new Vec3(1, 0, 0), { snapVertices: true });
  assert.equal(resSnap.changed, true);
  assert.equal(planeMeshSnap.verts.length, 8, 'Con snapVertices=true t=0.01 se pega al vértice existente');

  const planeMeshFree = EditableMesh.fromGeometry(new BoxGeometry(2, 2, 2));
  const resFree = planeMeshFree.sliceByPlaneLocal(new Vec3(-0.98, 0, 0), new Vec3(1, 0, 0), { snapVertices: false });
  assert.equal(resFree.changed, true);
  assert.ok(planeMeshFree.verts.length > 8, 'Con snapVertices=false t=0.01 corta sin pegarse al vértice');
});

test('Cámara en modos de corte: 360° deja mover cámara si tocas fuera y solo corta al tocar la malla; Línea bloquea cámara', () => {
  const em = EditableMesh.fromGeometry(new BoxGeometry(2, 2, 2));
  const mesh = new Mesh(em.toGeometry(), new StandardMaterial());
  mesh._subsurf = { baseMesh: em, level: 0 };
  mesh.updateWorldMatrix(true, false);

  const cam = makeOrthoCam();
  const domEl = createMockDomElement(800, 600);
  const { editor, controls } = createEditorWithMesh(mesh, cam, domEl, 800, 600);

  // 1. Activar modo 360° (loop): la cámara permanece libre
  editor.setCutTool('loop');
  assert.equal(controls.enabled, true, 'En modo 360° la cámara debe permanecer libre');

  // Pulsar en el vacío (esquina superior izquierda, fuera del cubo 320..480 x 200..400) NO activa cutDrag
  domEl.dispatch('pointerdown', { clientX: 50, clientY: 50, pointerId: 20 });
  assert.equal(editor.cutDrag, null, 'Pulsar en el vacío en modo 360° debe dejar orbitar la cámara');
  assert.equal(controls.enabled, true);
  domEl.dispatch('pointerup', { clientX: 80, clientY: 80, pointerId: 20 });

  // Pulsar sobre el cubo (centro 400, 300) SÍ activa cutDrag y bloquea controles durante ese corte
  domEl.dispatch('pointerdown', { clientX: 400, clientY: 300, pointerId: 21 });
  assert.ok(editor.cutDrag && editor.cutDrag.mode === 'loop', 'Pulsar sobre el cubo en 360° debe iniciar el corte');
  assert.equal(controls.enabled, false, 'Durante el trazo de corte 360° sobre la malla los controles se pausan');
  domEl.dispatch('pointerup', { clientX: 400, clientY: 300, pointerId: 21 });
  assert.equal(controls.enabled, true, 'Al soltar el corte 360° la cámara vuelve a quedar libre');

  // 2. Activar segundo modo de recorte ('knife' / Línea): bloquea la cámara inmediatamente
  controls._dTheta = 0.25;
  controls._dPhi = -0.15;
  editor.setCutTool('knife');
  assert.equal(controls.enabled, false, 'En modo Línea (knife) la cámara debe bloquearse para quedarse quieta');
  assert.equal(controls._dTheta, 0);
  assert.equal(controls._dPhi, 0);

  // Volver a 360° o salir del corte desbloquea la cámara
  editor.setCutTool('loop');
  assert.equal(controls.enabled, true);
  editor.setCutTool('knife');
  assert.equal(controls.enabled, false);
  editor.setCutTool(null);
  assert.equal(controls.enabled, true);
});
