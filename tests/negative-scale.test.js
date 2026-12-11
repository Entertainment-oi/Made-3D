import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Scene,
  Mesh,
  BoxGeometry,
  Geometry,
  StandardMaterial,
  Vec3,
  Mat4,
  Raycaster,
  Object3D,
} from '../made3d.module.js';
import { InstancedMesh } from '../src/objects/InstancedMesh.js';
import { Bone, Skeleton, SkinnedMesh } from '../src/modules/rigging.js';
import { GLTFLoader, OBJLoader, FBXLoader } from '../src/modules/loaders.js';
import { GLTFExporter, OBJExporter } from '../src/modules/exporters.js';
import { resolveEffectiveSide } from '../src/render/rendererHelpers.js';
import { updateDrag } from '../src/gizmo/GizmoTransform.js';

function makeShiftedBoxData(cx, cy, cz, sx = 1, sy = 1, sz = 1, flipWinding = false, flipNormals = false) {
  const b = new BoxGeometry(sx, sy, sz);
  const pos = Float32Array.from(b.attributes.position.array);
  const nor = Float32Array.from(b.attributes.normal.array);
  const idx = Array.from(b.index.array);
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] += cx;
    pos[i + 1] += cy;
    pos[i + 2] += cz;
  }
  if (flipNormals) {
    for (let i = 0; i < nor.length; i++) nor[i] = -nor[i];
  }
  if (flipWinding) {
    for (let i = 0; i < idx.length; i += 3) {
      const tmp = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = tmp;
    }
  }
  return { pos, nor, idx };
}

function shellSignedVolume(geo, startTri, triCount) {
  const pos = geo.attributes.position.array;
  const idx = geo.index.array;
  let vol6 = 0;
  for (let t = startTri; t < startTri + triCount; t++) {
    const ia = idx[t * 3] * 3;
    const ib = idx[t * 3 + 1] * 3;
    const ic = idx[t * 3 + 2] * 3;
    const ax = pos[ia], ay = pos[ia + 1], az = pos[ia + 2];
    const bx = pos[ib], by = pos[ib + 1], bz = pos[ib + 2];
    const cx = pos[ic], cy = pos[ic + 1], cz = pos[ic + 2];
    vol6 += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return vol6 / 6;
}

test('Geometry.ensureOutwardWinding repara solo los shells invertidos en mallas combinadas (-1 + +1)', () => {
  const body = makeShiftedBoxData(-3, 0, 0, 2, 2, 2, false, false);
  const bow = makeShiftedBoxData(3, 0, 0, 1, 1, 1, true, false); // bow invertido como al aplicar escala -1

  const vBody = body.pos.length / 3;
  const vBow = bow.pos.length / 3;
  const pos = new Float32Array((vBody + vBow) * 3);
  pos.set(body.pos, 0);
  pos.set(bow.pos, body.pos.length);

  const nor = new Float32Array((vBody + vBow) * 3);
  nor.set(body.nor, 0);
  nor.set(bow.nor, body.nor.length);

  const idx = new Uint16Array(body.idx.length + bow.idx.length);
  idx.set(body.idx, 0);
  for (let i = 0; i < bow.idx.length; i++) idx[body.idx.length + i] = bow.idx[i] + vBody;

  const geo = new Geometry();
  geo.setAttribute('position', pos, 3);
  geo.setAttribute('normal', nor, 3);
  geo.setIndex(idx);

  const bodyTris = body.idx.length / 3;
  const bowTris = bow.idx.length / 3;
  assert.ok(shellSignedVolume(geo, 0, bodyTris) > 0);
  assert.ok(shellSignedVolume(geo, bodyTris, bowTris) < 0);

  const flipped = geo.ensureOutwardWinding({ hadExplicitNormals: true });
  assert.equal(flipped, true);
  assert.ok(shellSignedVolume(geo, 0, bodyTris) > 0, 'el shell positivo debe seguir hacia afuera');
  assert.ok(shellSignedVolume(geo, bodyTris, bowTris) > 0, 'el shell invertido debe quedar hacia afuera');
});

test('Geometry.ensureOutwardWinding corrige normales explícitas invertidas aunque el winding ya sea positivo', () => {
  const box = makeShiftedBoxData(0, 0, 0, 1, 1, 1, false, true);
  const geo = new Geometry();
  geo.setAttribute('position', box.pos, 3);
  geo.setAttribute('normal', box.nor, 3);
  geo.setIndex(new Uint16Array(box.idx));

  geo.ensureOutwardWinding({ hadExplicitNormals: true });
  // Verificar que los triángulos siguen con volumen positivo y normales alineadas con su dirección geométrica
  assert.ok(shellSignedVolume(geo, 0, box.idx.length / 3) > 0);
  const p = geo.attributes.position.array;
  const n = geo.attributes.normal.array;
  const idx = geo.index.array;
  let dotSum = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const ia = idx[t] * 3, ib = idx[t + 1] * 3, ic = idx[t + 2] * 3;
    const gx = (p[ib + 1] - p[ia + 1]) * (p[ic + 2] - p[ia + 2]) - (p[ib + 2] - p[ia + 2]) * (p[ic + 1] - p[ia + 1]);
    const gy = (p[ib + 2] - p[ia + 2]) * (p[ic] - p[ia]) - (p[ib] - p[ia]) * (p[ic + 2] - p[ia + 2]);
    const gz = (p[ib] - p[ia]) * (p[ic + 1] - p[ia + 1]) - (p[ib + 1] - p[ia + 1]) * (p[ic] - p[ia]);
    dotSum += gx * n[ia] + gy * n[ia + 1] + gz * n[ia + 2];
  }
  assert.ok(dotSum > 0);
});

test('GizmoTransform permite escalar a -1 en eje individual y preserva escala negativa en arrastre uniforme', () => {
  const obj = new Object3D();
  obj.scale.set(1, 1, 1);

  const gizmo = {
    _snap: () => 0,
    info: null,
  };

  // Arrastre por eje X cruzando el origen hasta factor -1 (t = d.t0 - 2*d.L)
  const dAxis = {
    type: 'scale',
    key: 'sx',
    axis: 'x',
    A: new Vec3(1, 0, 0),
    P0: new Vec3(0, 0, 0),
    L: 1,
    t0: 1,
    st: [{ o: obj, l: { s: new Vec3(1, 1, 1) } }],
  };
  const rayNeg = { origin: new Vec3(-1, 0, 5), direction: new Vec3(0, 0, -1) };
  assert.equal(updateDrag(gizmo, dAxis, rayNeg, 0, 0), true);
  assert.ok(Math.abs(obj.scale.x - (-1)) < 1e-6);

  // Arrastre uniforme sobre objeto ya escalado en -1: no debe voltear a positivo
  obj.scale.set(-1, 1, 1);
  const dUni = {
    type: 'scale',
    key: 'free',
    axis: null,
    axes: null,
    x0: 0,
    y0: 0,
    st: [{ o: obj, l: { s: new Vec3(-1, 1, 1) } }],
  };
  assert.equal(updateDrag(gizmo, dUni, rayNeg, 20, 0), true);
  assert.ok(obj.scale.x < -1, `debe mantener signo negativo al escalar uniforme, obtenido ${obj.scale.x}`);
});

test('resolveEffectiveSide soporta Mesh, SkinnedMesh, InstancedMesh uniforme negativo e InstancedMesh mixto', () => {
  const box = new BoxGeometry(1, 1, 1);
  const mesh = new Mesh(box, new StandardMaterial({ side: 'front' }));
  mesh.scale.set(-1, 1, 1);
  mesh.updateWorldMatrix(true, false);
  assert.equal(resolveEffectiveSide('front', mesh, false, false), 'back');
  assert.equal(resolveEffectiveSide('back', mesh, false, false), 'front');
  assert.equal(resolveEffectiveSide('double', mesh, false, false), 'double');

  // InstancedMesh uniforme negativo -> invierte front/back
  const instNeg = new InstancedMesh(box, new StandardMaterial({ side: 'front' }), 2);
  const m0 = new Mat4().compose(new Vec3(0, 0, 0), { x: 0, y: 0, z: 0, w: 1 }, new Vec3(-1, 1, 1));
  const m1 = new Mat4().compose(new Vec3(2, 0, 0), { x: 0, y: 0, z: 0, w: 1 }, new Vec3(-1, 1, 1));
  instNeg.setMatrixAt(0, m0);
  instNeg.setMatrixAt(1, m1);
  instNeg.updateWorldMatrix(true, false);
  assert.equal(resolveEffectiveSide('front', instNeg, true, false), 'back');

  // Si además el padre tiene escala -1, doble espejo cancela -> front
  instNeg.scale.set(-1, 1, 1);
  instNeg.updateWorldMatrix(true, false);
  assert.equal(resolveEffectiveSide('front', instNeg, true, false), 'front');

  // InstancedMesh mixto (+1 y -1) -> 'double' para no ocultar ninguna instancia
  const instMix = new InstancedMesh(box, new StandardMaterial({ side: 'front' }), 2);
  const mPos = new Mat4().compose(new Vec3(0, 0, 0), { x: 0, y: 0, z: 0, w: 1 }, new Vec3(1, 1, 1));
  instMix.setMatrixAt(0, mPos);
  instMix.setMatrixAt(1, m0);
  instMix.updateWorldMatrix(true, false);
  assert.equal(resolveEffectiveSide('front', instMix, true, false), 'double');
});

test('Raycaster acierta caras frontales y devuelve normal exterior en Mesh y SkinnedMesh con escala -1', () => {
  const mat = new StandardMaterial({ side: 'front' });
  const mesh = new Mesh(new BoxGeometry(2, 2, 2), mat);
  mesh.scale.set(-1, 1, 1);
  mesh.updateWorldMatrix(true, false);

  const rc = new Raycaster();
  rc.set(new Vec3(0, 0, 5), new Vec3(0, 0, -1));
  const hits = rc.intersectObject(mesh, false);
  assert.ok(hits.length > 0, 'debe impactar el cubo con escala -1');
  assert.ok(Math.abs(hits[0].distance - 4) < 1e-4, `debe impactar la cara frontal (distancia 4), obtenido ${hits[0].distance}`);
  assert.ok(hits[0].normal.z > 0.9, `normal debe apuntar hacia la cámara (+Z), obtenido ${hits[0].normal.z}`);

  // SkinnedMesh con hueso escalado en -1 en X
  const geo = new BoxGeometry(2, 2, 2);
  const vCount = geo.attributes.position.count;
  const si = new Float32Array(vCount * 4);
  const sw = new Float32Array(vCount * 4);
  for (let i = 0; i < vCount; i++) sw[i * 4] = 1;
  geo.setAttribute('skinIndex', si, 4);
  geo.setAttribute('skinWeight', sw, 4);

  const rootBone = new Bone();
  rootBone.scale.set(-1, 1, 1);
  rootBone.updateWorldMatrix(true, true);
  const skel = new Skeleton([rootBone], [new Mat4()]);
  const skinned = new SkinnedMesh(geo, mat);
  skinned.add(rootBone);
  skinned.bind(skel, new Mat4());
  skinned.updateWorldMatrix(true, true);

  const skinHits = rc.intersectObject(skinned, false);
  assert.ok(skinHits.length > 0, 'debe impactar SkinnedMesh con escala -1');
  assert.ok(Math.abs(skinHits[0].distance - 4) < 1e-4, `debe impactar la cara frontal skinned (distancia 4), obtenido ${skinHits[0].distance}`);
  assert.ok(skinHits[0].normal.z > 0.9, `normal skinned debe apuntar hacia afuera (+Z), obtenido ${skinHits[0].normal.z}`);
});

test('OBJExporter y OBJLoader preservan orientación exterior cuando el objeto tiene escala -1', () => {
  const scene = new Scene();
  const mesh = new Mesh(new BoxGeometry(2, 2, 2), new StandardMaterial({ side: 'front' }));
  mesh.position.set(3, 0, 0);
  mesh.scale.set(-1, 1, 1);
  scene.add(mesh);
  scene.updateWorldMatrix(true, true);

  const exporter = new OBJExporter();
  const objText = exporter.parse(scene);
  const loaded = new OBJLoader().parse(objText);
  const importedMesh = loaded.children[0];
  assert.ok(importedMesh && importedMesh.geometry);

  const rc = new Raycaster();
  rc.set(new Vec3(3, 0, 5), new Vec3(0, 0, -1));
  const hits = rc.intersectObject(importedMesh, false);
  assert.ok(hits.length > 0, 'el OBJ reimportado debe ser sólido desde afuera');
  assert.ok(Math.abs(hits[0].distance - 4) < 1e-4);
  assert.ok(hits[0].normal.z > 0.9);
});

test('FBXLoader soporta Lcl Scaling negativo y GeometricScaling negativo manteniendo geometría exterior', async () => {
  const fbxAscii = `
; FBX 7.4.0 project file
FBXHeaderExtension:  {
  FBXHeaderVersion: 1003
  FBXVersion: 7400
}
GlobalSettings:  {
  Version: 1000
  Properties70:  {
    P: "UpAxis", "int", "Integer", "",1
    P: "UpAxisSign", "int", "Integer", "",1
  }
}
Objects:  {
  Geometry: 100, "Geometry::BoxGeo", "Mesh" {
    Vertices: *24 {
      a: -1,-1,1, 1,-1,1, 1,1,1, -1,1,1, -1,-1,-1, 1,-1,-1, 1,1,-1, -1,1,-1
    }
    PolygonVertexIndex: *24 {
      a: 0,1,2,-4, 5,4,7,-7, 4,0,3,-8, 1,5,6,-3, 3,2,6,-8, 4,5,1,-1
    }
    GeometryVersion: 124
  }
  Model: 200, "Model::MirroredBow", "Mesh" {
    Version: 232
    Properties70:  {
      P: "Lcl Translation", "Lcl Translation", "", "A",5,0,0
      P: "Lcl Scaling", "Lcl Scaling", "", "A",-1,1,1
      P: "GeometricScaling", "Vector3D", "Vector", "",-1,1,1
    }
  }
}
Connections:  {
  C: "OO",200,0
  C: "OO",100,200
}
`;
  const res = await new FBXLoader().parse(fbxAscii);
  const bow = res.scene;
  assert.equal(bow.name, 'MirroredBow');
  assert.equal(bow.scale.x, -1);
  assert.equal(bow.position.x, 5);
  assert.ok(bow.geometry);
  assert.ok(shellSignedVolume(bow.geometry, 0, bow.geometry.index.count / 3) > 0);
});

test('GLTFExporter y GLTFLoader preservan escala negativa (-1, 1, 1) en GLB binario', async () => {
  const scene = new Scene();
  const bow = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xff2266 }));
  bow.name = 'MonoEspejo';
  bow.position.set(2, 1, 0);
  bow.scale.set(-1, 1, 1);
  scene.add(bow);

  const glb = await new GLTFExporter().parse(scene, { binary: true });
  const imported = await new GLTFLoader().parse(glb);
  imported.scene.updateWorldMatrix(true, true);

  let mirroredNode = null;
  let importedMesh = null;
  imported.scene.traverse((n) => {
    if (n && n.name === 'MonoEspejo' && !n.isMesh) mirroredNode = n;
    if (n && n.isMesh) importedMesh = n;
  });
  assert.ok(mirroredNode, 'debe existir el nodo transformado MonoEspejo');
  assert.ok(Math.abs(mirroredNode.scale.x - (-1)) < 1e-5);
  assert.ok(Math.abs(mirroredNode.scale.y - 1) < 1e-5);
  assert.ok(Math.abs(mirroredNode.scale.z - 1) < 1e-5);
  assert.ok(importedMesh, 'debe existir la malla importada bajo el nodo');

  const rc = new Raycaster();
  rc.set(new Vec3(2, 1, 5), new Vec3(0, 0, -1));
  const hits = rc.intersectObject(importedMesh, false);
  assert.ok(hits.length > 0, 'la malla GLB con nodo a escala -1 debe intersectarse desde afuera');
  assert.ok(hits[0].normal.z > 0.9);
});
