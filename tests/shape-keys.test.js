import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BoxGeometry, StandardMaterial, Mesh } from '../made3d.module.js';
import {
  createShapeKey,
  getShapeKeysList,
  renameShapeKey,
  duplicateShapeKey,
  mirrorShapeKeyX,
  resetShapeKey,
  deleteShapeKey,
  startShapeKeyEdit,
  saveShapeKeyEdit,
  cancelShapeKeyEdit,
  setShapeKeyWeight,
  isModeAllowedDuringShapeEdit,
} from '../editor/ui/inspector/shapeKeys.js';

test('Shape Keys: crear, renombrar, editar, guardar delta, cancelar, duplicar, espejar X, resetear y eliminar', () => {
  const geo = new BoxGeometry(2, 2, 2);
  const mesh = new Mesh(geo, new StandardMaterial({ color: 0xffffff }));
  const origPos = geo.attributes.position.array.slice();

  // Crear y renombrar (con protección contra duplicados)
  const k1 = createShapeKey(mesh, 'Sonrisa');
  assert.equal(k1.index, 0);
  assert.equal(k1.name, 'Sonrisa');
  const k2 = createShapeKey(mesh, 'Sonrisa');
  assert.equal(k2.index, 1);
  assert.equal(k2.name, 'Sonrisa 2');

  const renamed = renameShapeKey(mesh, 1, 'Parpadeo');
  assert.equal(renamed, 'Parpadeo');
  assert.deepEqual(
    getShapeKeysList(mesh).map((x) => x.name),
    ['Sonrisa', 'Parpadeo']
  );

  // Editar forma, desplazar vértice con x > 0, guardar delta y verificar que Base queda intacta
  assert.equal(startShapeKeyEdit(mesh, 0), true);
  const posArr = geo.attributes.position.array;
  let movedIdx = -1;
  for (let i = 0; i < geo.attributes.position.count; i++) {
    if (posArr[i * 3] > 0.5) {
      movedIdx = i;
      break;
    }
  }
  assert.ok(movedIdx >= 0);
  posArr[movedIdx * 3] += 0.25;
  posArr[movedIdx * 3 + 1] += 0.4;
  assert.equal(saveShapeKeyEdit(), true);

  // Base restaurada y forma guardada previsualizada en 1.0
  assert.ok(Math.abs(geo.attributes.position.array[movedIdx * 3] - origPos[movedIdx * 3]) < 1e-6);
  assert.equal(mesh.morphTargetInfluences[0], 1);
  const delta0 = geo.morphAttributes.position[0].array;
  assert.ok(Math.abs(delta0[movedIdx * 3] - 0.25) < 1e-5);
  assert.ok(Math.abs(delta0[movedIdx * 3 + 1] - 0.4) < 1e-5);

  // Cancelar descarta cambios sin pisar el delta guardado
  assert.equal(startShapeKeyEdit(mesh, 0), true);
  geo.attributes.position.array[movedIdx * 3] += 10;
  assert.equal(cancelShapeKeyEdit({ silent: true }), true);
  assert.ok(Math.abs(geo.morphAttributes.position[0].array[movedIdx * 3] - 0.25) < 1e-5);
  assert.ok(Math.abs(geo.attributes.position.array[movedIdx * 3] - origPos[movedIdx * 3]) < 1e-6);

  // Duplicar y Espejo X
  const dup = duplicateShapeKey(mesh, 0);
  assert.equal(dup.index, 2);
  assert.equal(mirrorShapeKeyX(mesh, dup.index).ok, true);
  const mirrored = geo.morphAttributes.position[dup.index].array;
  let foundMirroredNegX = false;
  for (let i = 0; i < geo.attributes.position.count; i++) {
    if (origPos[i * 3] < -0.5 && Math.abs(mirrored[i * 3] + 0.25) < 1e-4 && Math.abs(mirrored[i * 3 + 1] - 0.4) < 1e-4) {
      foundMirroredNegX = true;
      break;
    }
  }
  assert.equal(foundMirroredNegX, true, 'Espejo X debe transferir el delta al vértice opuesto e invertir ΔX');

  // Intensidad 0–1 acotada
  setShapeKeyWeight(mesh, 0, 1.8, { recordAnim: false });
  assert.equal(mesh.morphTargetInfluences[0], 1);
  setShapeKeyWeight(mesh, 0, -0.5, { recordAnim: false });
  assert.equal(mesh.morphTargetInfluences[0], 0);
  setShapeKeyWeight(mesh, 0, 0.45, { recordAnim: false });
  assert.ok(Math.abs(mesh.morphTargetInfluences[0] - 0.45) < 1e-6);

  // Reset y Eliminar (reindexando morphTargetDictionary)
  assert.equal(resetShapeKey(mesh, 0), true);
  assert.equal(getShapeKeysList(mesh)[0].hasDelta, false);
  assert.equal(deleteShapeKey(mesh, 0), true);
  const afterDel = getShapeKeysList(mesh);
  assert.deepEqual(afterDel.map((x) => x.name), ['Parpadeo', 'Sonrisa copia']);
  assert.equal(mesh.morphTargetDictionary['Parpadeo'], 0);
  assert.equal(mesh.morphTargetDictionary['Sonrisa copia'], 1);
});

test('studio.html incluye pestaña Formas, vista completa con flecha de retorno y banner flotante', () => {
  const html = fs.readFileSync('studio.html', 'utf8');
  assert.ok(html.includes('id="tab-btn-obj-shapes"'));
  assert.ok(html.includes('id="shapes-group"'));
  assert.ok(html.includes('id="btn-shape-add"'));
  assert.ok(html.includes('id="shape-key-detail"'));
  assert.ok(html.includes('id="btn-shape-detail-back"'));
  assert.ok(html.includes('id="btn-shape-detail-mode-sculpt"'));
  assert.ok(html.includes('id="btn-shape-detail-mode-edit"'));
  assert.ok(!html.includes('id="btn-shape-detail-mode-pose"'), 'No debe mostrarse acceso rápido a General en el editor de formas');
  assert.ok(html.includes('id="btn-shape-detail-save"'));
  assert.ok(!html.includes('id="shape-edit-banner"'), 'No debe existir el banner flotante externo de formas');
  assert.ok(html.includes('id="shape-detail-confirm"'));
  assert.ok(html.includes('id="btn-shape-detail-confirm-save"'));
  assert.ok(html.includes('id="btn-shape-detail-confirm-discard"'));
  assert.ok(html.includes('id="btn-shape-detail-confirm-keep"'));

  // Solo Esculpido y Edición permitidos durante la edición de forma
  assert.equal(isModeAllowedDuringShapeEdit('modelar'), true);
  assert.equal(isModeAllowedDuringShapeEdit('edicion'), true);
  assert.equal(isModeAllowedDuringShapeEdit('pose'), false);
  assert.equal(isModeAllowedDuringShapeEdit('pintar'), false);
  assert.equal(isModeAllowedDuringShapeEdit('shaders'), false);
  assert.equal(isModeAllowedDuringShapeEdit('esqueleto'), false);
  assert.equal(isModeAllowedDuringShapeEdit('animacion'), false);

  // Alisar (subsurf) no debe aparecer si otra subpestaña (Formas) está activa
  const subsurfCode = fs.readFileSync('editor/edit/subsurfDensity.js', 'utf8');
  assert.ok(subsurfCode.includes('isSubsurfTabActive'));

  // Barra desplazadora en la vista de edición de formas
  const css = fs.readFileSync('styles/dock-and-popovers.css', 'utf8');
  assert.match(css, /\.shape-detail-body\s*\{[\s\S]*?overflow-y:\s*auto/);
  assert.match(css, /\.shape-detail-body::-webkit-scrollbar-thumb/);
});

test('Shape Keys sobreviven a mover caras en Edición (topología) y a syncMeshSubsurf', async () => {
  const { syncMeshSubsurf, ensureEditableBase, beginDragImpl, updateDragImpl } = await (async () => {
    const sub = await import('../src/modeling/subsurf/subsurfState.js');
    const tr = await import('../src/modeling/meshEditor/transform.js');
    return { ...sub, ...tr };
  })();
  const { Vec3 } = await import('../src/math/Vec3.js');

  const geo = new BoxGeometry(2, 2, 2);
  const mesh = new Mesh(geo, new StandardMaterial({ color: 0xffffff }));
  mesh.updateWorldMatrix(true, false);

  const created = createShapeKey(mesh, 'Parpadeo');
  assert.equal(created.index, 0);

  // Entrar a editar la forma y seleccionar una cara para moverla en Edición
  assert.equal(startShapeKeyEdit(mesh, 0), true);
  const mod = ensureEditableBase(mesh);
  const faceIdx = 0;
  const fakeEditor = {
    mesh,
    baseMesh: mod.baseMesh,
    selectionMode: 'face',
    transformMode: 'translate',
    space: 'world',
    size: 1,
    look: {},
    info: {},
    getActiveSelectionSet: () => new Set([faceIdx]),
    resetNumericSession: () => {},
    _snapVal: () => 0,
    _attached: null,
  };
  const pickRes = {
    shape: { key: 'y' },
    frame: {
      P: new Vec3(0, 0, 0),
      L: 1,
      ax: { x: new Vec3(1, 0, 0), y: new Vec3(0, 1, 0), z: new Vec3(0, 0, 1) },
      back: new Vec3(0, 0, 1),
    },
    ray: { origin: new Vec3(0, 0, 5), direction: new Vec3(0, 0, -1) },
  };
  const d = beginDragImpl(fakeEditor, pickRes, 0, 0, { clientX: 0, clientY: 0, pointerId: 1 });
  assert.ok(d && d.geoVertMap && d.geoVertMap.length > 0, 'Debe mapear vértices in-place para mallas con Shape Keys');
  const rayMoved = { origin: new Vec3(0, 0.5, 5), direction: new Vec3(0, 0, -1) };
  assert.equal(updateDragImpl(fakeEditor, d, rayMoved, 0, 10), true);

  // La misma geometría y la forma siguen existiendo y se guarda con delta real
  assert.ok(mesh.geometry === geo, 'No debe reemplazar mesh.geometry al mover caras con Shape Keys');
  assert.equal(getShapeKeysList(mesh).length, 1);
  assert.equal(saveShapeKeyEdit(), true);
  assert.equal(getShapeKeysList(mesh)[0].name, 'Parpadeo');
  assert.equal(getShapeKeysList(mesh)[0].hasDelta, true);

  // Además, syncMeshSubsurf debe conservar morphAttributes incluso cuando reemplaza la geometría
  syncMeshSubsurf(mesh);
  assert.equal(getShapeKeysList(mesh).length, 1, 'syncMeshSubsurf debe preservar los Shape Keys');
  assert.equal(getShapeKeysList(mesh)[0].hasDelta, true, 'El delta del Shape Key debe preservarse tras syncMeshSubsurf');
});

