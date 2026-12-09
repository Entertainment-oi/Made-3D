import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import {
  BoxGeometry,
  Geometry,
  Mesh,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  StandardMaterial,
  Vec3,
  Frustum,
  Mat4,
  AmbientLight,
  DirectionalLight,
  PointLight,
  SpotLight,
} from '../made3d.module.js';
import { loadFBXLoader } from '../made3d.module.js';
import { Bone, Skeleton, SkinnedMesh } from '../src/modules/rigging.js';
import { ChunkedInstances } from '../src/modules/helpers.js';
import {
  GLTFLoader,
  OBJLoader,
  FBXLoader,
  KTX2Loader,
  DRACOLoader,
  PrismaLoader,
  ZipLoader,
  encodeDraco,
  optimizeGeometry,
  getMadeOptimizeCapabilities,
  createSceneBvh,
  simplifyMesh,
  simplifyGeometry,
  buildMeshlets,
  MADE_TEXTURE_TARGET_FORMAT,
  hasMadeTextureBinary,
  getMadeTextureCapabilities,
} from '../src/modules/loaders.js';
import { buildProjectFromModelFiles } from '../editor/project/serializer/templates.js';
import { chooseTargetFromCaps } from '../src/libs/made-texture/made_texture.js';
import { GLTFExporter, OBJExporter } from '../src/modules/exporters.js';

test('GLTFExporter y GLTFLoader realizan ida y vuelta GLB binaria preservando geometría y PBR', async () => {
  const scene = new Scene();
  const mat = new StandardMaterial({
    color: 0xff8800,
    hasPbr: true,
    roughness: 0.25,
    metalness: 0.85,
    envMapIntensity: 1.4,
    emissive: 0x112233,
  });
  const mesh = new Mesh(new BoxGeometry(1, 2, 3), mat);
  mesh.name = 'CajaPBR';
  mesh.position.set(1.5, 2.5, -0.5);
  scene.add(mesh);

  const exporter = new GLTFExporter();
  const glb = await exporter.parse(scene, { binary: true });
  assert.ok(glb instanceof ArrayBuffer);
  assert.ok(glb.byteLength > 100);

  // Verificar cabecera mágica glTF ("glTF" = 0x46546c67)
  const magic = new DataView(glb).getUint32(0, true);
  assert.equal(magic, 0x46546c67);

  const loader = new GLTFLoader();
  const imported = await loader.parse(glb);
  const meshes = [];
  imported.scene.traverse((n) => {
    if (n && n.isMesh) meshes.push(n);
  });

  assert.equal(meshes.length, 1);
  const outMesh = meshes[0];
  assert.equal(outMesh.geometry.attributes.position.count, 24);
  assert.ok(outMesh.material.hasPbr);
  assert.ok(Math.abs(outMesh.material.roughness - 0.25) < 1e-3);
  assert.ok(Math.abs(outMesh.material.metalness - 0.85) < 1e-3);
});

test('OBJExporter y OBJLoader realizan ida y vuelta de geometría y materiales MTL', () => {
  const mat = new StandardMaterial({ color: 0x33aa55, shininess: 64 });
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), mat);
  mesh.name = 'CuboOBJ';

  const exporter = new OBJExporter();
  const { obj, mtl } = exporter.parseWithMaterials(mesh, { mtlFilename: 'test.mtl' });
  assert.ok(obj.includes('mtllib test.mtl'));
  assert.ok(obj.includes('v '));
  assert.ok(obj.includes('f '));
  assert.ok(mtl.includes('newmtl '));
  assert.ok(mtl.includes('Kd '));

  const loader = new OBJLoader();
  const parsed = loader.parse(obj, { mtl });
  const meshes = [];
  parsed.traverse((n) => {
    if (n && n.isMesh) meshes.push(n);
  });

  assert.equal(meshes.length, 1);
  assert.equal(meshes[0].geometry.attributes.position.count, 24);
  assert.equal(meshes[0].geometry.index.count, 36);
  assert.ok(meshes[0].material.color.g > 0.5);
});

test('GLTFExporter omite JOINTS_0/WEIGHTS_0 si algún hueso es invisible y GLTFLoader aísla vertexColors', async () => {
  const geo = new Geometry();
  geo.setAttribute('position', new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3);
  geo.setAttribute('normal', new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3);
  geo.setAttribute('skinIndex', new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 4);
  geo.setAttribute('skinWeight', new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4);

  const b0 = new Bone();
  b0.visible = false; // hueso oculto -> no se exporta el skin
  const sk = new Skeleton([b0]);
  const skinned = new SkinnedMesh(geo, new StandardMaterial({ color: 0xffffff }));
  skinned.add(b0);
  skinned.bind(sk);

  const scene = new Scene();
  scene.add(skinned);
  const gltf = await new GLTFExporter().parse(scene, { binary: false, onlyVisible: true });
  const primAttrs = gltf.meshes[0].primitives[0].attributes;
  assert.equal('JOINTS_0' in primAttrs, false);
  assert.equal('WEIGHTS_0' in primAttrs, false);
  assert.equal(Boolean(gltf.skins && gltf.skins.length), false);

  // Material compartido en GLTFLoader: una primitiva sin COLOR_0 y otra con COLOR_0 no deben mutarse
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const col = new Float32Array([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]);
  const bin = new Uint8Array(pos.byteLength + col.byteLength);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(col.buffer), pos.byteLength);
  const dataUri = 'data:application/octet-stream;base64,' + Buffer.from(bin).toString('base64');
  const gltfJson = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    materials: [{ name: 'SharedMat' }],
    buffers: [{ uri: dataUri, byteLength: bin.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: col.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC4' },
    ],
    meshes: [{
      primitives: [
        { attributes: { POSITION: 0 }, material: 0 },
        { attributes: { POSITION: 0, COLOR_0: 1 }, material: 0 },
      ],
    }],
  };
  const loaded = await new GLTFLoader().parse(gltfJson);
  const outMeshes = [];
  loaded.scene.traverse((n) => { if (n.isMesh) outMeshes.push(n); });
  assert.equal(outMeshes.length, 2);
  assert.equal(outMeshes[0].material.vertexColors, false);
  assert.equal(outMeshes[1].material.vertexColors, true);
  assert.notEqual(outMeshes[0].material, outMeshes[1].material);
});

test('OBJLoader conserva vn parciales, OBJExporter conserva normales con skinning y KTX2Loader.dispose rechaza pendientes', async () => {
  const objSrc = [
    'v 0 0 0',
    'v 1 0 0',
    'v 0 1 0',
    'v 1 1 0',
    'vn 0 0 -1',
    'f 1//1 2//1 3',
    'f 2 4 3',
  ].join('\n');
  const loadedObj = new OBJLoader().parse(objSrc);
  const parsedMesh = loadedObj.children[0];
  const nArr = parsedMesh.geometry.attributes.normal.array;
  // Primeros dos vértices deben conservar exactamente la normal explícita (0, 0, -1)
  assert.ok(Math.abs(nArr[2] - (-1)) < 1e-5);
  assert.ok(Math.abs(nArr[5] - (-1)) < 1e-5);

  // OBJExporter con SkinnedMesh rotado 90 grados en Z: una normal explícita +X debe exportarse rotada hacia +Y
  const skGeo = new Geometry();
  skGeo.setAttribute('position', new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3);
  skGeo.setAttribute('normal', new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0]), 3);
  skGeo.setAttribute('skinIndex', new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 4);
  skGeo.setAttribute('skinWeight', new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4);
  const bone = new Bone();
  const sk = new Skeleton([bone]);
  const skMesh = new SkinnedMesh(skGeo, new StandardMaterial({ color: 0xffffff }));
  skMesh.add(bone);
  skMesh.bind(sk);
  bone.quaternion.setFromAxisAngle(new Vec3(0, 0, 1), Math.PI * 0.5);
  skMesh.updateWorldMatrix(true, true);
  sk.update();
  const exportedObj = new OBJExporter().parse(skMesh);
  assert.ok(exportedObj.includes('vn 0.000000 1.000000 0.000000'));

  // KTX2Loader.dispose debe rechazar promesas en cola
  const ktx2 = new KTX2Loader({ useWorker: true });
  const pendingPromise = new Promise((resolve, reject) => {
    ktx2._queue.push({ bytes: new Uint8Array(4), caps: {}, colorSpace: 'srgb', forceRgba: false, resolve, reject });
  });
  ktx2.dispose();
  await assert.rejects(pendingPromise, /liberado/i);
});

test('MadeOptimize: GLTFExporter (draco: true) y GLTFLoader/DRACOLoader realizan ida y vuelta con KHR_draco_mesh_compression', async () => {
  const scene = new Scene();
  const box = new BoxGeometry(2, 2, 2);
  const mesh = new Mesh(box, new StandardMaterial({ color: 0x4499ff, roughness: 0.4, metalness: 0.2 }));
  mesh.name = 'CajaDraco';
  scene.add(mesh);

  const exporter = new GLTFExporter();
  const gltfJson = await exporter.parse(scene, { binary: false, draco: true });
  assert.ok(gltfJson.extensionsUsed.includes('KHR_draco_mesh_compression'));
  assert.ok(gltfJson.extensionsRequired.includes('KHR_draco_mesh_compression'));
  const prim = gltfJson.meshes[0].primitives[0];
  assert.ok(prim.extensions?.KHR_draco_mesh_compression);
  assert.equal(gltfJson.accessors[prim.attributes.POSITION].bufferView, undefined);
  assert.ok(Array.isArray(gltfJson.accessors[prim.attributes.POSITION].min));
  assert.ok(Array.isArray(gltfJson.accessors[prim.attributes.POSITION].max));

  const glb = await exporter.parse(scene, { binary: true, draco: true });
  const loader = new GLTFLoader();
  const imported = await loader.parse(glb);
  const meshes = [];
  imported.scene.traverse((n) => {
    if (n && n.isMesh) meshes.push(n);
  });

  assert.equal(meshes.length, 1);
  const outGeo = meshes[0].geometry;
  assert.equal(outGeo.attributes.position.count, 24);
  assert.equal(outGeo.attributes.normal.count, 24);
  assert.equal(outGeo.attributes.uv.count, 24);
  assert.equal(outGeo.index.count, 36);

  // Verificar precisión dentro de la tolerancia de cuantización de 14 bits
  const srcPos = box.attributes.position.array;
  const dstPos = outGeo.attributes.position.array;
  for (let i = 0; i < srcPos.length; i++) {
    assert.ok(Math.abs(srcPos[i] - dstPos[i]) < 1e-3);
  }
});

test('MadeOptimize: optimizeGeometry deduplica vértices en sopa de triángulos y conserva costuras de BoxGeometry', async () => {
  const quad = new Geometry();
  quad.setAttribute(
    'position',
    new Float32Array([
      0, 0, 0, 1, 0, 0, 1, 1, 0,
      0, 0, 0, 1, 1, 0, 0, 1, 0,
    ]),
    3
  );
  quad.setAttribute(
    'normal',
    new Float32Array([
      0, 0, 1, 0, 0, 1, 0, 0, 1,
      0, 0, 1, 0, 0, 1, 0, 0, 1,
    ]),
    3
  );

  const optimized = await optimizeGeometry(quad, { inPlace: false });
  assert.equal(optimized.attributes.position.count, 4);
  assert.equal(optimized.attributes.normal.count, 4);
  assert.equal(optimized.index.count, 6);

  // BoxGeometry tiene 24 vértices con normales distintas en cada esquina: optimize: true no debe colapsarlos a 8
  const scene = new Scene();
  scene.add(new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff })));
  const glbOpt = await new GLTFExporter().parse(scene, { binary: true, optimize: true });
  const reloaded = await new GLTFLoader().parse(glbOpt);
  let outBox = null;
  reloaded.scene.traverse((n) => {
    if (n && n.isMesh) outBox = n;
  });
  assert.equal(outBox.geometry.attributes.position.count, 24);

  // DRACOLoader sin attributeMap (modo .drc) y manejo de errores sin fallback clásico
  const drcBytes = await encodeDraco({
    numPoints: 4,
    indices: [0, 1, 2, 0, 2, 3],
    attributes: [
      {
        attributeType: 0,
        numComponents: 3,
        uniqueId: 0,
        quantizationBits: 14,
        values: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
      },
    ],
  });
  const dracoLoader = new DRACOLoader({ useLegacyFallback: false });
  const decodedGeo = await dracoLoader.decodeGeometry(drcBytes);
  assert.equal(decodedGeo.attributes.position.count, 4);
  assert.equal(decodedGeo.index.count, 6);
  await assert.rejects(dracoLoader.decodeGeometry(new Uint8Array([1, 2, 3, 4])), /MadeOptimize/);
});

test('MadeOptimize: SceneBvh, simplifyGeometry, buildMeshlets y ChunkedInstances con culling BVH', async () => {
  // 1. SceneBvh: frustum culling + LOD + refit
  const spheres = new Float32Array([
    0, 0, -10, 1,     // visible LOD 0
    0, 0, -60, 1,     // visible LOD 1
    0, 0, -130, 1,    // visible LOD 2
    100, 0, -10, 1,   // fuera del frustum
    0, 100, -10, 1,   // fuera del frustum
    0, 0, 20, 1,      // detrás de la cámara
  ]);
  const bvh = await createSceneBvh(spheres);
  assert.equal(bvh.backend, 'wasm');
  assert.deepEqual(getMadeOptimizeCapabilities(), {
    loaded: true,
    bvh: true,
    lod: true,
    meshlets: true,
    optimizeAttrs: true,
  });

  const cam = new PerspectiveCamera(60, 1, 1, 200);
  cam.position.set(0, 0, 0);
  cam.updateMatrixWorld();
  cam.updateViewMatrix();
  const vp = new Mat4().multiplyMatrices(cam.projectionMatrix, cam.viewMatrix);
  const frustum = new Frustum().setFromMatrix(vp);
  const planes = Float32Array.from(frustum.p);

  const q1 = bvh.queryFrustum(planes, [0, 0, 0], [0, 40, 100]);
  assert.equal(q1.backend, 'wasm');
  assert.equal(q1.count, 3);
  const visPairs = Array.from({ length: q1.count }, (_, i) => [q1.indices[i], q1.lods[i]]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(visPairs, [[0, 0], [1, 1], [2, 2]]);

  // Mover el ítem 3 al frente y refit
  assert.equal(bvh.updateItem(3, 0, 0, -15, 1), true);
  bvh.refit();
  const q2 = bvh.queryFrustum(planes, [0, 0, 0], [0, 40, 100]);
  assert.equal(q2.count, 4);
  bvh.dispose();

  // 2. simplifyMesh, simplifyGeometry y buildMeshlets sobre SphereGeometry en ruta nativa WASM
  const sphere = new SphereGeometry(1, 24, 16);
  const origTris = sphere.index.count / 3;
  const lodRaw = await simplifyMesh(sphere.attributes.position.array, sphere.index.array, { ratio: 0.35 });
  assert.equal(lodRaw.backend, 'wasm');
  assert.ok(lodRaw.indices.length / 3 < origTris);
  const lod = await simplifyGeometry(sphere, { ratio: 0.35 });
  assert.ok(lod.index.count / 3 < origTris);
  assert.ok(lod.attributes.normal.count === lod.attributes.position.count);

  const meshlets = await buildMeshlets(sphere, { maxVertices: 64, maxTriangles: 64 });
  assert.equal(meshlets.backend, 'wasm');
  assert.ok(meshlets.count >= 4);
  assert.equal(meshlets.indices.length, sphere.index.count);
  assert.equal(meshlets.bounds.length, meshlets.count * 4);
  assert.equal(meshlets.cones.length, meshlets.count * 4);
  assert.equal(meshlets.ranges.length, meshlets.count * 4);

  // 3. ChunkedInstances con BVH activado (>= 8 chunks)
  const mat = new StandardMaterial({ color: 0xffffff });
  const world = new ChunkedInstances(new BoxGeometry(1, 1, 1), mat, {
    chunkSize: 10,
    lod: [{ distance: 50, geometry: lod }],
  });
  for (let i = 0; i < 12; i++) {
    world.addInstance(new Vec3((i - 6) * 15, 0, -15));
  }
  world.build();
  assert.ok(world.chunkCount >= 8);
  world.updateMatrixWorld();
  world.onBeforeRender({ _viewProj: vp, _frustum: frustum }, cam);
  const visibleMeshes = world.children.filter((m) => m.visible);
  assert.ok(visibleMeshes.length > 0 && visibleMeshes.length < world.chunkCount);
  world.dispose();
});

test('GLTFLoader decodifica EXT_meshopt_compression usando MadeOptimize sin meshopt_decoder.module.js', async () => {
  // Buffer de posiciones sin comprimir + índices comprimidos con EXT_meshopt_compression (INDICES: [0, 1, 2])
  const posF32 = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const posBytes = new Uint8Array(posF32.buffer);
  const idxCompressed = new Uint8Array([0xd0, 0x00, 0x02, 0x02]); // 0 -> 0, +1 -> 1, +1 -> 2
  const binLen = Math.ceil((posBytes.byteLength + idxCompressed.byteLength) / 4) * 4;
  const bin = new Uint8Array(binLen);
  bin.set(posBytes, 0);
  bin.set(idxCompressed, posBytes.byteLength);

  const gltfJson = {
    asset: { version: '2.0' },
    extensionsUsed: ['EXT_meshopt_compression'],
    extensionsRequired: ['EXT_meshopt_compression'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: binLen }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
      {
        buffer: 0,
        byteOffset: posBytes.byteLength,
        byteLength: idxCompressed.byteLength,
        extensions: {
          EXT_meshopt_compression: {
            buffer: 0,
            byteOffset: posBytes.byteLength,
            byteLength: idxCompressed.byteLength,
            byteStride: 2,
            count: 3,
            mode: 'INDICES',
            filter: 'NONE',
          },
        },
      },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltfJson));
  const jsonPad = Math.ceil(jsonBytes.length / 4) * 4;
  const totalLen = 12 + 8 + jsonPad + 8 + binLen;
  const glb = new ArrayBuffer(totalLen);
  const dv = new DataView(glb);
  const u8 = new Uint8Array(glb);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);
  dv.setUint32(12, jsonPad, true);
  dv.setUint32(16, 0x4e4f534a, true);
  u8.set(jsonBytes, 20);
  for (let i = jsonBytes.length; i < jsonPad; i++) u8[20 + i] = 0x20;
  const binChunkOff = 20 + jsonPad;
  dv.setUint32(binChunkOff, binLen, true);
  dv.setUint32(binChunkOff + 4, 0x004e4942, true);
  u8.set(bin, binChunkOff + 8);

  const loaded = await new GLTFLoader().parse(glb);
  let loadedMesh = null;
  loaded.scene.traverse((n) => { if (n && n.isMesh) loadedMesh = n; });
  assert.ok(loadedMesh);
  assert.deepEqual(Array.from(loadedMesh.geometry.index.array), [0, 1, 2]);
});

test('MadeTexture: selección de formatos objetivo y detección segura de backend en KTX2Loader', async () => {
  assert.equal(chooseTargetFromCaps({ astc: true }, 16, 16, true, 'srgb').basisFormat, MADE_TEXTURE_TARGET_FORMAT.ASTC_4x4_RGBA);
  assert.equal(chooseTargetFromCaps({ bptc: true }, 16, 16, true, 'srgb').basisFormat, MADE_TEXTURE_TARGET_FORMAT.BC7_RGBA);
  assert.equal(chooseTargetFromCaps({ etc: true }, 16, 16, true, 'linear').basisFormat, MADE_TEXTURE_TARGET_FORMAT.ETC2_RGBA);
  assert.equal(chooseTargetFromCaps({ etc: true }, 16, 16, false, 'linear').basisFormat, MADE_TEXTURE_TARGET_FORMAT.ETC1_RGB);
  assert.equal(chooseTargetFromCaps({ s3tc: true, s3tcSrgb: true }, 16, 16, true, 'srgb').basisFormat, MADE_TEXTURE_TARGET_FORMAT.BC3_RGBA);
  assert.equal(chooseTargetFromCaps({ s3tc: true }, 16, 16, false, 'linear').basisFormat, MADE_TEXTURE_TARGET_FORMAT.BC1_RGB);
  assert.equal(chooseTargetFromCaps({}, 16, 16, false, 'linear').basisFormat, MADE_TEXTURE_TARGET_FORMAT.RGBA32);

  const hasBin = await hasMadeTextureBinary();
  assert.equal(hasBin, true);

  const ktx2 = new KTX2Loader({ useWorker: false });
  const backend = await ktx2.getActiveBackend();
  assert.equal(backend, 'made-texture');

  // Helper para construir DFD + KTX2 v2 mínimos
  const buildMinimalDfd = (colorModel, transfer, bytesPlane0, withAlphaSample) => {
    const sampleCount = withAlphaSample ? 2 : 1;
    const blockSize = 24 + sampleCount * 16;
    const totalSize = 4 + blockSize;
    const buf = new ArrayBuffer(totalSize);
    const dv = new DataView(buf);
    dv.setUint32(0, totalSize, true);
    dv.setUint16(4, 0, true);
    dv.setUint16(6, 2, true);
    dv.setUint16(8, 2, true);
    dv.setUint16(10, blockSize, true);
    dv.setUint8(12, colorModel);
    dv.setUint8(13, 1); // BT709
    dv.setUint8(14, transfer);
    dv.setUint8(15, 0);
    dv.setUint8(16, 3); // 4x4
    dv.setUint8(17, 3);
    dv.setUint8(18, 0);
    dv.setUint8(19, 0);
    dv.setUint8(20, bytesPlane0);

    const writeSample = (off, bitLen, channelType) => {
      dv.setUint16(off, 0, true);
      dv.setUint8(off + 2, bitLen);
      dv.setUint8(off + 3, channelType);
      dv.setUint32(off + 8, 0, true);
      dv.setUint32(off + 12, 255, true);
    };
    writeSample(28, 63, 0);
    if (withAlphaSample) {
      writeSample(44, 63, 15);
    }
    return new Uint8Array(buf);
  };

  const buildKtx2SingleLevel = (w, h, ss, dfd, sgd, levelData, uncompressedLen) => {
    const magic = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
    const dfdOff = 80 + 24;
    const sgdOff = dfdOff + dfd.length;
    const lvlOff = sgdOff + sgd.length;
    const out = new Uint8Array(lvlOff + levelData.length);
    const dv = new DataView(out.buffer);
    out.set(magic, 0);
    dv.setUint32(12, 0, true); // vkFormat=0
    dv.setUint32(16, 1, true); // typeSize=1
    dv.setUint32(20, w, true);
    dv.setUint32(24, h, true);
    dv.setUint32(36, 1, true); // faces
    dv.setUint32(40, 1, true); // levels
    dv.setUint32(44, ss, true);
    dv.setUint32(48, dfdOff, true);
    dv.setUint32(52, dfd.length, true);
    if (sgd.length > 0) {
      dv.setBigUint64(64, BigInt(sgdOff), true);
      dv.setBigUint64(72, BigInt(sgd.length), true);
    }
    dv.setBigUint64(80, BigInt(lvlOff), true);
    dv.setBigUint64(88, BigInt(levelData.length), true);
    dv.setBigUint64(96, BigInt(uncompressedLen), true);
    out.set(dfd, dfdOff);
    if (sgd.length > 0) out.set(sgd, sgdOff);
    out.set(levelData, lvlOff);
    return out;
  };

  // 1. KTX2 UASTC Mode 8 (sólido R=10, G=200, B=40, A=255) comprimido con Zlib (sRGB)
  let uastcVal = 23n; // UASTC_HUFF_MODES[23] == 8
  uastcVal |= 10n << 5n;
  uastcVal |= 200n << 13n;
  uastcVal |= 40n << 21n;
  uastcVal |= 255n << 29n;
  const uastcBlock = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    uastcBlock[i] = Number((uastcVal >> BigInt(i * 8)) & 0xffn);
  }
  const uastcZlib = new Uint8Array(deflateSync(uastcBlock));
  const uastcDfd = buildMinimalDfd(166 /* UASTC */, 2 /* sRGB */, 16, false);
  const uastcKtx2 = buildKtx2SingleLevel(4, 4, 3 /* Zlib */, uastcDfd, new Uint8Array(0), uastcZlib, 16);

  const uastcRgbaTex = await ktx2.parse(uastcKtx2);
  assert.equal(uastcRgbaTex.width, 4);
  assert.equal(uastcRgbaTex.height, 4);
  assert.equal(uastcRgbaTex.colorSpace, 'srgb');
  assert.equal(uastcRgbaTex.compressed, false);
  assert.equal(uastcRgbaTex.mipmaps.length, 1);
  assert.deepEqual(Array.from(uastcRgbaTex.mipmaps[0].data.slice(0, 4)), [10, 200, 40, 255]);

  // Transcodificación directa a formato GPU comprimido (ASTC 4x4) + fallback RGBA nivel 0
  ktx2._caps = { astc: true, enums: { astcRgba: 0x93b0, astcSrgb: 0x93d0 } };
  const uastcAstcTex = await ktx2.parse(uastcKtx2);
  assert.equal(uastcAstcTex.compressed, true);
  assert.equal(uastcAstcTex.formatId, 'astc-4x4');
  assert.deepEqual(
    Array.from(uastcAstcTex.mipmaps[0].data),
    [0xfc, 0xfd, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 10, 10, 200, 200, 40, 40, 255, 255]
  );
  const decodedLvl0 = await uastcAstcTex._decodeRgbaLevel0();
  assert.deepEqual(Array.from(decodedLvl0.data.slice(0, 4)), [10, 200, 40, 255]);

  // 2. KTX2 BasisLZ / ETC1S con canal Alpha (linear)
  const makeBitWriter = () => {
    const bytes = [];
    let cur = 0;
    let bitPos = 0;
    const writeBits = (val, n) => {
      for (let i = 0; i < n; i++) {
        if ((val >>> i) & 1) cur |= 1 << bitPos;
        bitPos++;
        if (bitPos === 8) {
          bytes.push(cur);
          cur = 0;
          bitPos = 0;
        }
      }
    };
    const writeSingleSymHuffman = (sym) => {
      const total = sym + 1;
      writeBits(total, 14);
      writeBits(19, 5);
      for (let slot = 0; slot < 19; slot++) {
        const cl = slot === 0 || slot === 1 || slot === 4 || slot === 18 ? 2 : 0;
        writeBits(cl, 3);
      }
      let left = sym;
      while (left > 0) {
        if (left >= 11) {
          const run = Math.min(left, 138);
          writeBits(0b11, 2);
          writeBits(run - 11, 7);
          left -= run;
        } else if (left >= 3) {
          const run = Math.min(left, 10);
          writeBits(0b01, 2);
          writeBits(run - 3, 3);
          left -= run;
        } else {
          writeBits(0b00, 2);
          left -= 1;
        }
      }
      writeBits(0b10, 2);
    };
    const finish = () => {
      if (bitPos > 0) bytes.push(cur);
      return new Uint8Array(bytes);
    };
    return { writeBits, writeSingleSymHuffman, finish };
  };

  const epW = makeBitWriter();
  for (let i = 0; i < 4; i++) epW.writeSingleSymHuffman(0);
  epW.writeBits(0, 1);
  epW.writeBits(0, 4);
  const epBytes = epW.finish();

  const selW = makeBitWriter();
  selW.writeBits(0, 1);
  selW.writeBits(0, 1);
  selW.writeBits(1, 1);
  for (let i = 0; i < 4; i++) selW.writeBits(0xaa, 8);
  const selBytes = selW.finish();

  const tblW = makeBitWriter();
  tblW.writeSingleSymHuffman(0xff);
  tblW.writeSingleSymHuffman(0);
  tblW.writeSingleSymHuffman(0);
  tblW.writeSingleSymHuffman(0);
  tblW.writeBits(64, 13);
  const tblBytes = tblW.finish();

  const slice = new Uint8Array([0, 0]);
  const levelBlob = new Uint8Array(4);
  levelBlob.set(slice, 0);
  levelBlob.set(slice, 2);

  const sgd = new Uint8Array(20 + 20 + epBytes.length + selBytes.length + tblBytes.length);
  const sgdDv = new DataView(sgd.buffer);
  sgdDv.setUint16(0, 1, true); // endpointCount
  sgdDv.setUint16(2, 1, true); // selectorCount
  sgdDv.setUint32(4, epBytes.length, true);
  sgdDv.setUint32(8, selBytes.length, true);
  sgdDv.setUint32(12, tblBytes.length, true);
  sgdDv.setUint32(16, 0, true); // extendedByteLength
  sgdDv.setUint32(20, 0, true); // flags
  sgdDv.setUint32(24, 0, true); // rgbSliceByteOffset
  sgdDv.setUint32(28, 2, true); // rgbSliceByteLength
  sgdDv.setUint32(32, 2, true); // alphaSliceByteOffset
  sgdDv.setUint32(36, 2, true); // alphaSliceByteLength
  let sgdCursor = 40;
  sgd.set(epBytes, sgdCursor); sgdCursor += epBytes.length;
  sgd.set(selBytes, sgdCursor); sgdCursor += selBytes.length;
  sgd.set(tblBytes, sgdCursor);

  const etc1sDfd = buildMinimalDfd(163 /* ETC1S */, 1 /* Linear */, 0, true);
  const etc1sKtx2 = buildKtx2SingleLevel(4, 4, 1 /* BasisLZ */, etc1sDfd, sgd, levelBlob, 0);

  ktx2._caps = { enums: {} };
  const etc1sRgbaTex = await ktx2.parse(etc1sKtx2);
  assert.equal(etc1sRgbaTex.colorSpace, 'linear');
  assert.equal(etc1sRgbaTex.compressed, false);
  assert.deepEqual(Array.from(etc1sRgbaTex.mipmaps[0].data.slice(0, 4)), [134, 134, 134, 134]);

  ktx2._caps = { etc: true, enums: { etc2Rgba: 0x9278, etc2SrgbRgba: 0x9279 } };
  const etc1sEtc2Tex = await ktx2.parse(etc1sKtx2);
  assert.equal(etc1sEtc2Tex.compressed, true);
  assert.equal(etc1sEtc2Tex.formatId, 'etc2-rgba');
  assert.equal(etc1sEtc2Tex.mipmaps[0].data[0], 134);
  assert.equal(etc1sEtc2Tex.mipmaps[0].data[8], 16 << 3);

  assert.equal(getMadeTextureCapabilities().loaded, true);
  await assert.rejects(ktx2.parse(new Uint8Array([0xab, 0x4b, 0x54, 0x58])), /KTX2|truncado|inválido|MadeTexture/i);
  ktx2.dispose();
});

test('GLTFExporter y GLTFLoader exportan e importan Sol y luces individuales mediante KHR_lights_punctual', async () => {
  const ambient = new AmbientLight(0xffffff, 0.5);
  const sun = new DirectionalLight(0xffe0b2, 1.8);
  sun.name = 'SolPrincipal';
  sun.position.set(4, 8, 6);
  sun.target.set(0, 0, 0);

  const spot = new SpotLight(0x88ccff, 12, 18, Math.PI / 5, 0.4, 2);
  spot.name = 'FocoIndividual';
  spot.position.set(-2, 3, 1);
  spot.quaternion.set(0, 0, 0, 1); // rotación identidad debe preservarse al reimportar

  const point = new PointLight(0xff6644, 9, 14, 2);
  point.name = 'Bombilla';
  point.position.set(1, 2, -3);

  assert.equal(ambient.exportable, false);
  assert.equal(sun.exportable, true);
  assert.equal(spot.exportable, true);
  assert.equal(point.exportable, true);

  const exporter = new GLTFExporter();
  const loader = new GLTFLoader();

  // 1. Exportar el Sol individualmente (GLTF JSON + GLB binario)
  const sunJson = await exporter.parse(sun, { binary: false });
  assert.ok(sunJson.extensionsUsed.includes('KHR_lights_punctual'));
  assert.equal(sunJson.scenes[0].nodes.length, 1);
  assert.equal(sunJson.extensions.KHR_lights_punctual.lights.length, 1);
  assert.equal(sunJson.extensions.KHR_lights_punctual.lights[0].type, 'directional');
  assert.equal(sunJson.extensions.KHR_lights_punctual.lights[0].intensity, 1.8);

  const sunGlb = await exporter.parse(sun, { binary: true });
  assert.ok(sunGlb instanceof ArrayBuffer && sunGlb.byteLength > 80);

  const importedSunRes = await loader.parse(sunGlb);
  const importedLights = [];
  importedSunRes.scene.traverse((n) => {
    if (n && n.isLight) importedLights.push(n);
  });
  assert.equal(importedLights.length, 1);
  const outSun = importedLights[0];
  assert.equal(outSun.isDirectionalLight, true);
  assert.equal(outSun.name, 'SolPrincipal');
  assert.ok(Math.abs(outSun.intensity - 1.8) < 1e-4);
  assert.ok(Math.abs(outSun.position.x - 4) < 1e-4);
  assert.ok(Math.abs(outSun.position.y - 8) < 1e-4);
  assert.ok(Math.abs(outSun.position.z - 6) < 1e-4);
  assert.ok(Math.abs(outSun.target.x) < 1e-3);
  assert.ok(Math.abs(outSun.target.y) < 1e-3);
  assert.ok(Math.abs(outSun.target.z) < 1e-3);

  // 2. Luz de escenario no exportable/oculta solo se exporta con forceExportRoots + onlyVisible: false
  const stageSun = new DirectionalLight(0xfff3df, 1.2);
  stageSun.name = 'SolEscenario';
  stageSun.exportable = false;
  stageSun.visible = false;
  const skipped = await exporter.parse(stageSun, { binary: false });
  assert.equal(skipped.scenes[0].nodes.length, 0);

  const forced = await exporter.parse(stageSun, { binary: false, onlyVisible: false, forceExportRoots: true });
  assert.equal(forced.scenes[0].nodes.length, 1);
  assert.equal(forced.extensions.KHR_lights_punctual.lights[0].type, 'directional');

  // 3. SpotLight (incluyendo rotación identidad) y PointLight en escena conjunta
  const scene = new Scene();
  scene.add(ambient, sun, spot, point);
  const sceneGlb = await exporter.parse(scene, { binary: true });
  const reloaded = await loader.parse(sceneGlb);
  const outLights = [];
  reloaded.scene.traverse((n) => {
    if (n && n.isLight) outLights.push(n);
  });
  assert.equal(outLights.length, 3); // ambient omitida por ser no exportable
  const outSpot = outLights.find((l) => l.isSpotLight);
  const outPoint = outLights.find((l) => l.isPointLight);
  assert.ok(outSpot && outPoint);
  assert.ok(Math.abs(outSpot.distance - 18) < 1e-4);
  assert.ok(Math.abs(outSpot.angle - Math.PI / 5) < 1e-4);
  assert.ok(Math.abs(outSpot.penumbra - 0.4) < 1e-4);
  assert.ok(Math.abs(outSpot.quaternion.x) < 1e-4 && Math.abs(outSpot.quaternion.w - 1) < 1e-4);
  assert.ok(Math.abs(outPoint.distance - 14) < 1e-4);
  assert.ok(Math.abs(outPoint.position.z - (-3)) < 1e-4);
});

test('Object3D.getPrimaryMaterial, GLTFExporter y OBJExporter manejan arreglos de materiales correctamente', async () => {
  const m0 = new StandardMaterial({ name: 'OroArray', color: 0xffcc22, roughness: 0.3, metalness: 0.9 });
  const m1 = new StandardMaterial({ name: 'Secundario', color: 0x2244ff });
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), [m0, m1]);
  mesh.name = 'MallaMultiMat';

  assert.equal(mesh.getPrimaryMaterial(), m0);

  const emptyArrMesh = new Mesh(new BoxGeometry(1, 1, 1), [null, m1]);
  assert.equal(emptyArrMesh.getPrimaryMaterial(), m1);

  const gltf = await new GLTFExporter().parse(mesh, { binary: false });
  assert.equal(gltf.materials.length, 1);
  assert.equal(gltf.materials[0].name, 'OroArray');
  assert.ok(gltf.materials[0].pbrMetallicRoughness.baseColorFactor[0] > 0.9);
  assert.ok(gltf.materials[0].pbrMetallicRoughness.baseColorFactor[2] < 0.1);

  const { obj, mtl } = new OBJExporter().parseWithMaterials(mesh, { mtlFilename: 'arr.mtl' });
  assert.ok(obj.includes('usemtl OroArray'));
  assert.ok(mtl.includes('newmtl OroArray'));
  assert.ok(mtl.includes('Kd 1.0000'));
});

function encodeTestMsgPack(val, chunks = []) {
  if (val === null || val === undefined) {
    chunks.push(Uint8Array.of(0xc0));
    return chunks;
  }
  if (val === false) { chunks.push(Uint8Array.of(0xc2)); return chunks; }
  if (val === true) { chunks.push(Uint8Array.of(0xc3)); return chunks; }
  if (typeof val === 'number') {
    if (Number.isInteger(val) && val >= 0 && val <= 127) {
      chunks.push(Uint8Array.of(val));
    } else {
      const b = new ArrayBuffer(5);
      new DataView(b).setUint8(0, 0xca);
      new DataView(b).setFloat32(1, val, false);
      chunks.push(new Uint8Array(b));
    }
    return chunks;
  }
  if (typeof val === 'string') {
    const strBytes = Buffer.from(val, 'utf8');
    if (strBytes.length <= 31) {
      chunks.push(Uint8Array.of(0xa0 | strBytes.length));
    } else if (strBytes.length <= 255) {
      chunks.push(Uint8Array.of(0xd9, strBytes.length));
    } else {
      const hdr = new ArrayBuffer(3);
      new DataView(hdr).setUint8(0, 0xda);
      new DataView(hdr).setUint16(1, strBytes.length, false);
      chunks.push(new Uint8Array(hdr));
    }
    chunks.push(new Uint8Array(strBytes));
    return chunks;
  }
  if (Array.isArray(val)) {
    if (val.length <= 15) {
      chunks.push(Uint8Array.of(0x90 | val.length));
    } else {
      const hdr = new ArrayBuffer(3);
      new DataView(hdr).setUint8(0, 0xdc);
      new DataView(hdr).setUint16(1, val.length, false);
      chunks.push(new Uint8Array(hdr));
    }
    for (const item of val) encodeTestMsgPack(item, chunks);
    return chunks;
  }
  const keys = Object.keys(val);
  if (keys.length <= 15) {
    chunks.push(Uint8Array.of(0x80 | keys.length));
  } else {
    const hdr = new ArrayBuffer(3);
    new DataView(hdr).setUint8(0, 0xde);
    new DataView(hdr).setUint16(1, keys.length, false);
    chunks.push(new Uint8Array(hdr));
  }
  for (const k of keys) {
    encodeTestMsgPack(k, chunks);
    encodeTestMsgPack(val[k], chunks);
  }
  return chunks;
}

function buildPrismaBinaryPayload(val) {
  const header = Uint8Array.of(0x14, 0xd3, 0x82, 0x1b);
  const parts = [header, ...encodeTestMsgPack(val)];
  return Buffer.concat(parts.map((p) => Buffer.from(p)));
}

function buildTestZip(entries, { prismaMagic = false } = {}) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { path, bytes } of entries) {
    const nameBuf = Buffer.from(path, 'utf8');
    const dataBuf = Buffer.from(bytes);
    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0, 8); // store
    localHdr.writeUInt32LE(dataBuf.length, 18);
    localHdr.writeUInt32LE(dataBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);

    const centralHdr = Buffer.alloc(46);
    centralHdr.writeUInt32LE(0x02014b50, 0);
    centralHdr.writeUInt16LE(20, 4);
    centralHdr.writeUInt16LE(20, 6);
    centralHdr.writeUInt16LE(0, 10);
    centralHdr.writeUInt32LE(dataBuf.length, 20);
    centralHdr.writeUInt32LE(dataBuf.length, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt32LE(offset, 42);

    localParts.push(localHdr, nameBuf, dataBuf);
    centralParts.push(centralHdr, nameBuf);
    offset += 30 + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  const out = Buffer.concat([...localParts, centralBuf, eocd]);
  if (prismaMagic && out.length >= 4) {
    out[0] = 0x60; // Firma característica de .prisma
  }
  return new Uint8Array(out);
}

test('PrismaLoader y ZipLoader importan archivos .prisma (con firma 0x60), materiales, texturas y animaciones', async () => {
  const objId = '0a166150a6ca4ff3a9c7f417551c048b';
  const matId = 'f175707c464c461eab37fd151a26f08b';
  const clipId = '0b0f53cf14fb45daa089d5710b67e5d8';
  const rootFolder = '44e5e3d94d6b4e45a86b8f9ab953aeb3';

  const projPayload = buildPrismaBinaryPayload([
    [1280, 720, 30, -1, -1, -1, [0.7, 0.8, 0.8, 1], [0.6, 0.7, 0.7, 1], 1, 1],
    [
      [
        objId,
        'Cubo',
        [
          [
            'PTransform',
            [
              ['localPosition', '{"x":0.0,"y":0.0,"z":0.0}', 'Vector3'],
              ['localEulerAnglesHint', '{"x":0.0,"y":90.0,"z":0.0}', 'Vector3'],
              ['localScale', '{"x":1.0,"y":1.0,"z":1.0}', 'Vector3'],
            ],
          ],
          [
            'PMeshRenderer',
            [
              ['materials', JSON.stringify({ ids: [matId] }), 'PMaterial[]'],
              ['isSkinned', 'False', 'Boolean'],
            ],
          ],
          [
            'Primitives.PrimitiveBox',
            [['Segments', '{"x":1.0,"y":1.0,"z":1.0}', 'Vector3']],
          ],
        ],
        null,
        true,
        null,
        'preset1',
        null,
        true,
      ],
    ],
    [
      [
        matId,
        'MaterialPrueba',
        [
          ['color', '{"r":1.0,"g":0.5,"b":0.25,"a":1.0}', 'Color'],
          ['texture', './res/tex.jpg', 'Texture2D'],
          ['specular', '0.4', 'Single'],
          ['glossiness', '0.5', 'Single'],
          ['alpha', '1', 'Single'],
          ['pixelBlending', 'False', 'Boolean'],
          ['cullMode', 'Off', 'PCullMode'],
        ],
        'shader1',
        'PShaderLit',
        objId,
      ],
    ],
    [
      [objId, [[clipId, 'Animación', 0, 0, 1.0, 0, [], [0, 0, 0], 0, true, 0, null, [1, 1, 1], 1, 999999]], []],
    ],
    1.5,
  ]);

  const clipPayload = buildPrismaBinaryPayload([
    clipId,
    'Animación',
    {
      [`${objId}/transform.localPosition`]: [
        [
          [[[0, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0]], 8, 8],
          [[[0, 0, 0, 0, 0, 0, 0], [1, 2.5, 0, 0, 0, 0, 0]], 8, 8],
          [[[0, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0]], 8, 8],
        ],
        null,
      ],
    },
    1.0,
  ]);

  const prismaBytes = buildTestZip(
    [
      { path: `${rootFolder}/.meta`, bytes: Buffer.from(JSON.stringify({ projectName: 'Cubo Prisma' })) },
      { path: `${rootFolder}/project.proj`, bytes: projPayload },
      { path: `${rootFolder}/clip/${clipId}.pclip`, bytes: clipPayload },
      { path: `${rootFolder}/res/tex.jpg`, bytes: Uint8Array.of(0xff, 0xd8, 0xff, 0xd9) },
    ],
    { prismaMagic: true }
  );

  // ZipLoader acepta directamente archivos .prisma con firma 0x60
  const unzipped = await new ZipLoader().parse(prismaBytes);
  assert.equal(unzipped.length, 4);

  const loader = new PrismaLoader();
  const res = await loader.parse(prismaBytes);
  assert.equal(res.scene.name, 'Cubo Prisma');
  assert.equal(res.scene.children.length, 1);

  const cubo = res.scene.children[0];
  assert.equal(cubo.name, 'Cubo');
  assert.ok(cubo.isMesh);
  assert.equal(cubo.geometry.attributes.position.count, 24);
  assert.equal(cubo.material.side, 'double');
  assert.ok(cubo.material.color.r > 0.9 && cubo.material.color.g < 0.6);
  assert.ok(cubo.material.map);
  assert.equal(cubo.material.map.magFilter, 'nearest');
  assert.ok(Math.abs(cubo.rotation.y - Math.PI / 2) < 1e-4);

  assert.equal(res.animations.length, 1);
  res.animations[0].evaluateAt(1.0, res.scene);
  assert.ok(Math.abs(cubo.position.y - 2.5) < 1e-4);

  // Flujo completo del gestor de proyectos (incluyendo .zip envolviendo un .prisma)
  const outerZip = buildTestZip([{ path: 'escena.prisma', bytes: prismaBytes }]);
  const outerFiles = await new ZipLoader().parse(outerZip);
  const built = await buildProjectFromModelFiles(outerFiles);
  assert.equal(built.name, 'Cubo Prisma');
  assert.equal(built.clipCount, 1);
  assert.equal(built.sceneData.nodes.length, 1);
});

test('PrismaLoader importa modelos FK e IK desde .pobject con PMesh skinned, PBone, IK.Arm/Spine y pistas de hueso .pclip', async () => {
  const { solveTwoBoneChain, findIkConfigForBone, isIkBone } = await import('../src/objects/rigging/ikSolver.js');
  const { autoScaleObject } = await import('../src/core/autoScale.js');

  const rootObjId = '11111111111111111111111111111111';
  const meshNodeId = '22222222222222222222222222222222';
  const pmeshId = '33333333333333333333333333333333';
  const matId = '44444444444444444444444444444444';
  const spineId = '55555555555555555555555555555555';
  const bUpperId = '66666666666666666666666666666666';
  const bTwistId = '77777777777777777777777777777777';
  const bMidId = '88888888888888888888888888888888';
  const bEndId = '99999999999999999999999999999999';
  const clipId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const rootFolder = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

  // Malla de 2 caras trianguladas compartiendo 4 vértices ligados a [spineId, bUpperId, bMidId, bEndId]
  const idMat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const invAt = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1];
  const pmeshRecord = [
    pmeshId,
    [0, 0], // faceMatIdx
    [3, 3], // faceCornerCounts
    [[0, 0, 1], [0, 0, 1]], // faceNormals
    [0, 1, 2, 0, 2, 3], // cornerVertIdx
    [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]], // cornerUVs
    [],
    [0, 1, 2, 0, 2, 3], // faceTris
    [[0, 0, 0], [0, 1, 0], [0, 2, 0], [0.5, 2, 0]], // rawVerts
    [
      [0, 0, 0, 0, 1, 0, 0, 0],
      [1, 0, 0, 0, 1, 0, 0, 0],
      [2, 0, 0, 0, 1, 0, 0, 0],
      [3, 0, 0, 0, 1, 0, 0, 0],
    ], // boneWeights
    [idMat4, invAt(0, 1, 0), invAt(0, 2, 0), invAt(0.5, 2, 0)], // bindposes
  ];

  const pobjectPayload = buildPrismaBinaryPayload([
    rootObjId,
    [
      [rootObjId, 'HumanoTest', [['PTransform', [['localPosition', '{"x":0,"y":0,"z":0}', 'Vector3']]]], null, true, null, null, null, true],
      [
        meshNodeId,
        'CuerpoMesh',
        [
          ['PTransform', [['localPosition', '{"x":0,"y":0,"z":0}', 'Vector3']]],
          [
            'PMeshRenderer',
            [
              ['materials', JSON.stringify({ ids: [matId] }), 'PMaterial[]'],
              ['pMesh', JSON.stringify({ id: pmeshId }), 'PMesh'],
              ['isSkinned', 'True', 'Boolean'],
              ['skinBones', JSON.stringify({ ids: [spineId, bUpperId, bMidId, bEndId] }), 'PBone[]'],
            ],
          ],
        ],
        rootObjId,
        true,
        rootObjId,
        null,
        null,
        true,
      ],
      [
        spineId,
        'Spine',
        [
          ['PTransform', [['localPosition', '{"x":0,"y":0,"z":0}', 'Vector3']]],
          ['PBone', []],
          ['IK.Spine', [['Target', '{"x":0,"y":0,"z":1}', 'Vector3']]],
        ],
        rootObjId,
        true,
        rootObjId,
        null,
        null,
        true,
      ],
      [
        bUpperId,
        'leftUpperArm',
        [
          ['PTransform', [['localPosition', '{"x":0,"y":1,"z":0}', 'Vector3']]],
          ['PBone', []],
          [
            'IK.Arm',
            [
              ['Bone0', JSON.stringify({ id: bUpperId }), 'PBone'],
              ['Bone1', JSON.stringify({ id: bMidId }), 'PBone'],
              ['Bone2', JSON.stringify({ id: bEndId }), 'PBone'],
              ['Bone0Twist', JSON.stringify({ id: bTwistId }), 'PBone'],
              ['LocalBendNormal', '{"x":0,"y":1,"z":0}', 'Vector3'],
            ],
          ],
        ],
        spineId,
        true,
        spineId,
        null,
        null,
        true,
      ],
      [
        bTwistId,
        'leftUpperArmTwist',
        [
          ['PTransform', [['localPosition', '{"x":0,"y":0,"z":0}', 'Vector3']]],
          ['PBone', []],
        ],
        bUpperId,
        true,
        bUpperId,
        null,
        null,
        true,
      ],
      [
        bMidId,
        'leftForearm',
        [
          ['PTransform', [['localPosition', '{"x":0,"y":1,"z":0}', 'Vector3']]],
          ['PBone', []],
        ],
        bUpperId,
        true,
        bUpperId,
        null,
        null,
        true,
      ],
      [
        bEndId,
        'leftHand',
        [
          ['PTransform', [['localPosition', '{"x":0.5,"y":0,"z":0}', 'Vector3']]],
          ['PBone', []],
        ],
        bMidId,
        true,
        bMidId,
        null,
        null,
        true,
      ],
    ],
    [pmeshRecord],
    [[matId, 'MatSkin', [['color', '{"r":0.8,"g":0.8,"b":0.8,"a":1}', 'Color']], 'shader1', 'PShaderLit', rootObjId]],
  ]);

  const projPayload = buildPrismaBinaryPayload([
    [1280, 720, 30, -1, -1, -1, [0.5, 0.5, 0.5, 1], [0.5, 0.5, 0.5, 1], 1, 1],
    [[rootObjId, 'HumanoTest', [], null, true, null, null, null, true]],
    [],
    [[rootObjId, [[clipId, 'SaludoIK', 0, 0, 1.0, 0, [], [0, 0, 0], 0, true, 0, null, [1, 1, 1], 1, 999999]], []]],
    1.5,
  ]);

  const clipPayload = buildPrismaBinaryPayload([
    clipId,
    'SaludoIK',
    {
      [`${bMidId}/transform.localRotation`]: [
        [
          [[[0, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0]], 8, 8],
          [[[0, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0]], 8, 8],
          [[[0, 0, 0, 0, 0, 0, 0], [1, 0.7071067, 0, 0, 0, 0, 0]], 8, 8],
          [[[0, 0, 0, 0, 0, 0, 0], [1, 0.7071067, 0, 0, 0, 0, 0]], 8, 8],
        ],
        null,
      ],
    },
    1.0,
  ]);

  const prismaBytes = buildTestZip(
    [
      { path: `${rootFolder}/.meta`, bytes: Buffer.from(JSON.stringify({ projectName: 'RigIK' })) },
      { path: `${rootFolder}/project.proj`, bytes: projPayload },
      { path: `${rootFolder}/objects/${rootObjId}.pobject`, bytes: pobjectPayload },
      { path: `${rootFolder}/clip/${clipId}.pclip`, bytes: clipPayload },
    ],
    { prismaMagic: true }
  );

  const res = await new PrismaLoader().parse(prismaBytes);
  let skinned = null;
  let twistBone = null;
  let handBone = null;
  let forearmBone = null;
  let humanGroup = null;
  res.scene.traverse((n) => {
    if (n.isSkinnedMesh) skinned = n;
    if (n.isBone && n.name === 'leftUpperArmTwist') twistBone = n;
    if (n.isBone && n.name === 'leftHand') handBone = n;
    if (n.isBone && n.name === 'leftForearm') forearmBone = n;
    if (n.userData?.ikRig) humanGroup = n;
  });

  assert.ok(skinned && skinned.isSkinnedMesh, 'debe construir SkinnedMesh desde .pobject');
  assert.equal(skinned.skeleton.bones.length, 4);
  assert.ok(twistBone && twistBone.pickable === false, 'twist bone debe marcarse pickable: false');
  assert.ok(handBone && isIkBone(handBone) && handBone.userData.ikRole === 'effector');
  assert.ok(humanGroup && humanGroup.userData.ikRig.chains.length === 1);
  assert.equal(humanGroup.userData.ikRig.chains[0].id, 'arm_L');

  // AutoScale conserva la precisión de solveTwoBoneChain gracias a bindScale
  autoScaleObject(res.scene, { targetSize: 2.8 });
  res.scene.updateMatrixWorld(true, true);
  const cfg = findIkConfigForBone(handBone, res.scene);
  assert.ok(cfg && cfg.chain);
  const target = cfg.chain.upper
    .getWorldPosition(new Vec3())
    .lerp(cfg.chain.end.getWorldPosition(new Vec3()), 0.72)
    .add(new Vec3(0, 0, -0.25));
  assert.equal(solveTwoBoneChain(cfg.chain, target, cfg.root, { keepEndWorldRot: true, refreshSkin: true }), true);
  res.scene.updateMatrixWorld(true, true);
  assert.ok(handBone.getWorldPosition(new Vec3()).distanceTo(target) < 1e-3);

  // Pista .pclip con transform.localRotation anima al hueso en la escena
  assert.equal(res.animations.length, 1);
  res.animations[0].evaluateAt(1.0, res.scene);
  assert.ok(Math.abs(forearmBone.quaternion.z - Math.SQRT1_2) < 1e-3);
});

test('PrismaLoader soporta PBR completo, Text3D, entorno, curvas Hermite, pistas no-transform y constraints IK Twist/LookAt', async () => {
  const {
    updateSecondaryIkConstraints,
    serializeIkRigData,
    deserializeIkRigData,
  } = await import('../src/objects/rigging/ikSolver.js');
  const { Quat } = await import('../made3d.module.js');

  const rootObjId = 'c1111111111111111111111111111111';
  const textId = 'c2222222222222222222222222222222';
  const camId = 'c3333333333333333333333333333333';
  const lightId = 'c4444444444444444444444444444444';
  const headId = 'c5555555555555555555555555555555';
  const targetId = 'c6666666666666666666666666666666';
  const bUpperId = 'c7777777777777777777777777777777';
  const bTwistId = 'c8888888888888888888888888888888';
  const bMidId = 'c9999999999999999999999999999999';
  const bEndId = 'caaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const matPbrId = 'cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const clipId = 'cccccccccccccccccccccccccccccccc';
  const rootFolder = 'cddddddddddddddddddddddddddddddd';

  const projPayload = buildPrismaBinaryPayload([
    [
      ['backgroundColor', '{"r":0.1,"g":0.2,"b":0.3,"a":1}', 'Color'],
      ['fogEnabled', 'True', 'Boolean'],
      ['fogColor', '{"r":0.4,"g":0.5,"b":0.6,"a":1}', 'Color'],
      ['fogEnd', '45', 'Single'],
    ],
    [
      [
        rootObjId,
        'EscenaAvanzada',
        [['PTransform', [['localPosition', '{"x":0,"y":0,"z":0}', 'Vector3']]]],
        null,
        true,
        null,
        null,
        null,
        true,
      ],
      [
        textId,
        'Titulo3D',
        [
          ['PTransform', [['localPosition', '{"x":0,"y":0,"z":0}', 'Vector3']]],
          ['PMeshRenderer', [['materials', JSON.stringify({ ids: [matPbrId] }), 'PMaterial[]']]],
          ['Text3D', [['Text', 'HOLA', 'String'], ['Size', '0.8', 'Single'], ['Depth', '0.25', 'Single']]],
        ],
        rootObjId,
        true,
        rootObjId,
        null,
        null,
        true,
      ],
      [
        camId,
        'CamPrincipal',
        [
          ['PTransform', [['localPosition', '{"x":0,"y":2,"z":6}', 'Vector3']]],
          ['PCamera', [['fov', '45', 'Single']]],
        ],
        rootObjId,
        true,
        rootObjId,
        null,
        null,
        true,
      ],
      [
        lightId,
        'LuzPrincipal',
        [
          ['PTransform', [['localPosition', '{"x":2,"y":5,"z":2}', 'Vector3']]],
          ['PLight', [['type', 'Point', 'String'], ['intensity', '2.0', 'Single'], ['color', '{"r":1,"g":1,"b":1,"a":1}', 'Color']]],
        ],
        rootObjId,
        true,
        rootObjId,
        null,
        null,
        true,
      ],
      [
        headId,
        'Cabeza',
        [
          ['PTransform', [['localPosition', '{"x":0,"y":2,"z":0}', 'Vector3']]],
          ['PBone', []],
          [
            'IK.LookAt',
            [
              ['BoneHead', JSON.stringify({ id: headId }), 'PBone'],
              ['Target', JSON.stringify({ id: targetId }), 'PBone'],
              ['MaxAngle', '75', 'Single'],
              ['Weight', '1', 'Single'],
            ],
          ],
        ],
        rootObjId,
        true,
        rootObjId,
        null,
        null,
        true,
      ],
      [
        targetId,
        'MiraTarget',
        [
          ['PTransform', [['localPosition', '{"x":2,"y":2,"z":2}', 'Vector3']]],
          ['PBone', []],
        ],
        rootObjId,
        true,
        rootObjId,
        null,
        null,
        true,
      ],
      [
        bUpperId,
        'ArmUpper',
        [
          ['PTransform', [['localPosition', '{"x":0,"y":1,"z":0}', 'Vector3']]],
          ['PBone', []],
          [
            'IK.Arm',
            [
              ['Bone0', JSON.stringify({ id: bUpperId }), 'PBone'],
              ['Bone1', JSON.stringify({ id: bMidId }), 'PBone'],
              ['Bone2', JSON.stringify({ id: bEndId }), 'PBone'],
              ['Bone0Twist', JSON.stringify({ id: bTwistId }), 'PBone'],
              ['TwistFactor0', '0.5', 'Single'],
            ],
          ],
        ],
        rootObjId,
        true,
        rootObjId,
        null,
        null,
        true,
      ],
      [
        bTwistId,
        'ArmTwist',
        [
          ['PTransform', [['localPosition', '{"x":0,"y":0.5,"z":0}', 'Vector3']]],
          ['PBone', []],
        ],
        bUpperId,
        true,
        bUpperId,
        null,
        null,
        true,
      ],
      [
        bMidId,
        'ArmFore',
        [
          ['PTransform', [['localPosition', '{"x":0,"y":1,"z":0}', 'Vector3']]],
          ['PBone', []],
        ],
        bUpperId,
        true,
        bUpperId,
        null,
        null,
        true,
      ],
      [
        bEndId,
        'ArmHand',
        [
          ['PTransform', [['localPosition', '{"x":0,"y":1,"z":0}', 'Vector3']]],
          ['PBone', []],
        ],
        bMidId,
        true,
        bMidId,
        null,
        null,
        true,
      ],
    ],
    [
      [
        matPbrId,
        'PBRMeta',
        [
          ['color', '{"r":1,"g":0.5,"b":0,"a":1}', 'Color'],
          ['metallic', '0.85', 'Single'],
          ['smoothness', '0.7', 'Single'],
          ['emissive', '{"r":0.2,"g":0.4,"b":0.8,"a":1}', 'Color'],
          ['alphaCutoff', '0.35', 'Single'],
          ['normalMap', './res/nrm.png', 'Texture2D'],
          ['aoMap', './res/ao.png', 'Texture2D'],
          ['emissiveMap', './res/em.png', 'Texture2D'],
        ],
        'shader1',
        'PShaderLit',
        rootObjId,
      ],
    ],
    [],
    1.5,
  ]);

  // Curva Hermite en .pclip con tangentes no nulas (outTan=4, inTan=4 produce curva distinta de lineal en t=0.5)
  const clipPayload = buildPrismaBinaryPayload([
    clipId,
    'ClipCompleto',
    {
      [`${textId}/transform.localPosition`]: [
        [
          [[[0, 0, 0, 4, 0, 0, 0], [1, 0, 4, 0, 0, 0, 0]], 8, 8],
          [[[0, 0, 0, 0, 0, 0, 0], [1, 2, 0, 0, 0, 0, 0]], 8, 8],
          [[[0, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0]], 8, 8],
        ],
        null,
      ],
      [`${textId}/visible`]: [[[[[0, 1, 0, 0, 0, 0, 0], [0.5, 0, 0, 0, 0, 0, 0]], 8, 8]], null],
      [`${textId}/material.color.r`]: [[[[[0, 1, 0, 0, 0, 0, 0], [1, 0.2, 0, 0, 0, 0, 0]], 8, 8]], null],
      [`${textId}/material.color.g`]: [[[[[0, 0.5, 0, 0, 0, 0, 0], [1, 0.8, 0, 0, 0, 0, 0]], 8, 8]], null],
      [`${textId}/material.color.b`]: [[[[[0, 0, 0, 0, 0, 0, 0], [1, 1, 0, 0, 0, 0, 0]], 8, 8]], null],
      [`${textId}/material.color.a`]: [[[[[0, 1, 0, 0, 0, 0, 0], [1, 0.4, 0, 0, 0, 0, 0]], 8, 8]], null],
      [`${camId}/camera.fov`]: [[[[[0, 45, 0, 0, 0, 0, 0], [1, 75, 0, 0, 0, 0, 0]], 8, 8]], null],
      [`${lightId}/light.intensity`]: [[[[[0, 2, 0, 0, 0, 0, 0], [1, 6, 0, 0, 0, 0, 0]], 8, 8]], null],
      [`${lightId}/light.color`]: [
        [
          [[[0, 1, 0, 0, 0, 0, 0], [1, 0.25, 0, 0, 0, 0, 0]], 8, 8],
          [[[0, 1, 0, 0, 0, 0, 0], [1, 0.5, 0, 0, 0, 0, 0]], 8, 8],
          [[[0, 1, 0, 0, 0, 0, 0], [1, 1.0, 0, 0, 0, 0, 0]], 8, 8],
        ],
        null,
      ],
    },
    1.0,
  ]);

  const fakePng = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  const prismaBytes = buildTestZip(
    [
      { path: `${rootFolder}/.meta`, bytes: Buffer.from(JSON.stringify({ projectName: 'Avanzado' })) },
      { path: `${rootFolder}/project.proj`, bytes: projPayload },
      { path: `${rootFolder}/clip/${clipId}.pclip`, bytes: clipPayload },
      { path: `${rootFolder}/res/nrm.png`, bytes: fakePng },
      { path: `${rootFolder}/res/ao.png`, bytes: fakePng },
      { path: `${rootFolder}/res/em.png`, bytes: fakePng },
    ],
    { prismaMagic: true }
  );

  const res = await new PrismaLoader().parse(prismaBytes);
  const env = res.scene.userData.prismaProject?.environment;
  assert.ok(env && env.fogEnabled === true);
  assert.equal(env.fogFar, 45);
  assert.ok(env.backgroundColor !== null);

  let textNode = null;
  let camNode = null;
  let lightNode = null;
  let upperBone = null;
  let twistBone = null;
  let headBone = null;
  let rigHolder = null;
  res.scene.traverse((n) => {
    if (n.name === 'Titulo3D') textNode = n;
    if (n.name === 'CamPrincipal') camNode = n;
    if (n.name === 'LuzPrincipal') lightNode = n;
    if (n.name === 'ArmUpper') upperBone = n;
    if (n.name === 'ArmTwist') twistBone = n;
    if (n.name === 'Cabeza') headBone = n;
    if (n.userData?.ikRig) rigHolder = n;
  });

  assert.ok(textNode && textNode.userData?.prismaText?.text === 'HOLA');
  assert.equal(textNode.material.hasPbr, true);
  assert.ok(Math.abs(textNode.material.metalness - 0.85) < 1e-4);
  assert.ok(Math.abs(textNode.material.roughness - 0.3) < 1e-4);
  assert.ok(Math.abs(textNode.material.alphaTest - 0.35) < 1e-4);
  assert.ok(textNode.material.normalMap && textNode.material.aoMap && textNode.material.emissiveMap);

  assert.equal(res.animations.length, 1);
  const clip = res.animations[0];
  // En t=0.25, Hermite outTan=4/inTan=4 genera arco positivo sobre x (sin tangentes sería 0)
  clip.evaluateAt(0.25, res.scene);
  assert.ok(textNode.position.x > 0.15, `Hermite debe generar desplazamiento x > 0.15, obtuvo ${textNode.position.x}`);

  clip.evaluateAt(1.0, res.scene);
  assert.equal(textNode.visible, false);
  assert.ok(Math.abs(textNode.material.color.r - 0.2) < 1e-3);
  assert.ok(Math.abs(textNode.material.color.b - 1.0) < 1e-3);
  assert.ok(Math.abs(textNode.material.opacity - 0.4) < 1e-3);
  assert.ok(Math.abs(camNode.fov - 75) < 1e-3);
  assert.ok(Math.abs(lightNode.intensity - 6) < 1e-3);
  assert.ok(Math.abs(lightNode.color.r - 0.25) < 1e-3);

  // IK Constraints: twistConstraints y lookAtConstraints + serialización ida y vuelta
  assert.ok(rigHolder?.userData?.ikRig?.twistConstraints?.length === 1);
  assert.ok(rigHolder?.userData?.ikRig?.lookAtConstraints?.length === 1);

  upperBone.quaternion.setFromAxisAngle({ x: 0, y: 1, z: 0 }, Math.PI * 0.5);
  upperBone.updateMatrixWorld(true, true);
  updateSecondaryIkConstraints(rigHolder);
  // El hueso twist debe haber acompañado parcialmente el giro longitudinal sobre Y
  const twistQ = new Quat().copy(twistBone.quaternion);
  assert.ok(Math.abs(twistQ.y) > 0.08, 'twistBone debe heredar fracción del giro sobre el eje del hueso');
  // La cabeza LookAt debe haber rotado hacia MiraTarget
  assert.ok(Math.abs(headBone.quaternion.y) > 0.05 || Math.abs(headBone.quaternion.x) > 0.01);

  const uidMap = new Map();
  let uidN = 1;
  const getUid = (n) => {
    if (!uidMap.has(n)) uidMap.set(n, `u${uidN++}`);
    return uidMap.get(n);
  };
  const ser = serializeIkRigData(rigHolder.userData.ikRig, getUid);
  const byUid = new Map(Array.from(uidMap.entries()).map(([n, u]) => [u, n]));
  const deser = deserializeIkRigData(ser, byUid);
  assert.equal(deser.twistConstraints.length, 1);
  assert.equal(deser.lookAtConstraints.length, 1);
});

function buildBinaryFbxTestBuffer(nodes) {
  const parts = [];
  let cursor = 0;
  const pushBytes = (u8) => {
    parts.push(u8);
    cursor += u8.byteLength;
  };

  // 27-byte header: "Kaydara FBX Binary  \x00" (21) + 0x1a 0x00 (2) + uint32 version 7400 (4)
  const magic = Buffer.from('Kaydara FBX Binary  \x00\x1a\x00', 'latin1');
  const ver = Buffer.alloc(4);
  ver.writeUInt32LE(7400, 0);
  pushBytes(magic);
  pushBytes(ver);

  const encodeProp = (p) => {
    const type = p.type;
    if (type === 'S') {
      const sb = Buffer.from(p.value, 'utf8');
      const out = Buffer.alloc(5 + sb.length);
      out[0] = 'S'.charCodeAt(0);
      out.writeUInt32LE(sb.length, 1);
      sb.copy(out, 5);
      return out;
    }
    if (type === 'L') {
      const out = Buffer.alloc(9);
      out[0] = 'L'.charCodeAt(0);
      out.writeBigInt64LE(BigInt(p.value), 1);
      return out;
    }
    if (type === 'I') {
      const out = Buffer.alloc(5);
      out[0] = 'I'.charCodeAt(0);
      out.writeInt32LE(p.value | 0, 1);
      return out;
    }
    if (type === 'D') {
      const out = Buffer.alloc(9);
      out[0] = 'D'.charCodeAt(0);
      out.writeDoubleLE(Number(p.value), 1);
      return out;
    }
    if (type === 'd' || type === 'i' || type === 'l') {
      const arr = p.value;
      const elemSize = type === 'i' ? 4 : 8;
      const raw = Buffer.alloc(arr.length * elemSize);
      for (let k = 0; k < arr.length; k++) {
        if (type === 'd') raw.writeDoubleLE(arr[k], k * 8);
        else if (type === 'i') raw.writeInt32LE(arr[k] | 0, k * 4);
        else raw.writeBigInt64LE(BigInt(arr[k]), k * 8);
      }
      const compressed = p.compress !== false;
      const payload = compressed ? deflateSync(raw) : raw;
      const out = Buffer.alloc(13 + payload.length);
      out[0] = type.charCodeAt(0);
      out.writeUInt32LE(arr.length, 1);
      out.writeUInt32LE(compressed ? 1 : 0, 5);
      out.writeUInt32LE(payload.length, 9);
      payload.copy(out, 13);
      return out;
    }
    throw new Error(`Unsupported test prop type ${type}`);
  };

  const writeNode = (node) => {
    const startOffset = cursor;
    const nameBytes = Buffer.from(node.name, 'utf8');
    const propBufs = (node.props || []).map(encodeProp);
    const propListLen = propBufs.reduce((s, b) => s + b.length, 0);

    const header = Buffer.alloc(13 + nameBytes.length);
    header.writeUInt32LE(0, 0); // patched endOffset
    header.writeUInt32LE(propBufs.length, 4);
    header.writeUInt32LE(propListLen, 8);
    header.writeUInt8(nameBytes.length, 12);
    nameBytes.copy(header, 13);
    pushBytes(header);
    for (const pb of propBufs) pushBytes(pb);

    if (node.children && node.children.length > 0) {
      for (const ch of node.children) writeNode(ch);
      pushBytes(Buffer.alloc(13));
    }

    const endOffset = cursor;
    header.writeUInt32LE(endOffset, 0);
  };

  for (const n of nodes) writeNode(n);
  pushBytes(Buffer.alloc(13));

  const combined = Buffer.concat(parts);
  return combined.buffer.slice(combined.byteOffset, combined.byteOffset + combined.byteLength);
}

test('FBXLoader soporta ASCII FBX, Binario FBX 7.4 con compresión zlib, rigging, animación y plantilla de proyecto', async () => {
  const { FBXLoader: LazyFBX } = await loadFBXLoader();
  assert.equal(LazyFBX, FBXLoader);

  // 1) ASCII FBX con malla, normales, UVs y material
  const asciiFbx = `; FBX 7.4.0 project file
FBXHeaderExtension:  {
  FBXHeaderVersion: 1003
  FBXVersion: 7400
}
Objects:  {
  Geometry: 1001, "Geometry::CuadroGeom", "Mesh" {
    Vertices: *12 {
      a: 0,0,0,1,0,0,1,1,0,0,1,0
    }
    PolygonVertexIndex: *4 {
      a: 0,1,2,-4
    }
    LayerElementNormal: 0 {
      MappingInformationType: "ByPolygonVertex"
      ReferenceInformationType: "Direct"
      Normals: *12 {
        a: 0,0,1,0,0,1,0,0,1,0,0,1
      }
    }
    LayerElementUV: 0 {
      MappingInformationType: "ByPolygonVertex"
      ReferenceInformationType: "IndexToDirect"
      UV: *8 {
        a: 0,0,1,0,1,1,0,1
      }
      UVIndex: *4 {
        a: 0,1,2,3
      }
    }
  }
  Model: 2001, "Model::PlanoASCII", "Mesh" {
    Properties70:  {
      P: "Lcl Translation", "Lcl Translation", "", "A",2,3,0
    }
  }
  Material: 3001, "Material::RojoMat", "" {
    Properties70:  {
      P: "DiffuseColor", "Color", "", "A",0.8,0.2,0.1
    }
  }
}
Connections:  {
  C: "OO",1001,2001
  C: "OO",3001,2001
  C: "OO",2001,0
}
`;

  const asciiRes = await new FBXLoader({ autoScale: false }).parse(asciiFbx);
  let asciiMesh = null;
  asciiRes.scene.traverse((o) => {
    if (o.isMesh && o.name === 'PlanoASCII') asciiMesh = o;
  });
  assert.ok(asciiMesh, 'Debe importar la malla ASCII FBX');
  assert.equal(asciiMesh.position.x, 2);
  assert.equal(asciiMesh.position.y, 3);
  assert.equal(asciiMesh.geometry.attributes.position.count, 6);
  assert.ok(asciiMesh.geometry.attributes.uv);
  assert.ok(asciiMesh.material.color.r > 0.7);

  // 2) Binary FBX 7.4 con arrays zlib-comprimidos, Skeleton/Skin/Cluster y AnimationStack
  const FBX_TICK = 46186158000;
  const binBuffer = buildBinaryFbxTestBuffer([
    {
      name: 'Objects',
      children: [
        {
          name: 'Geometry',
          props: [{ type: 'L', value: 10 }, { type: 'S', value: 'MeshGeo\x00\x01Geometry' }, { type: 'S', value: 'Mesh' }],
          children: [
            { name: 'Vertices', props: [{ type: 'd', value: [0, 0, 0, 1, 0, 0, 0, 1, 0], compress: true }] },
            { name: 'PolygonVertexIndex', props: [{ type: 'i', value: [0, 1, -3], compress: true }] },
            {
              name: 'LayerElementUV',
              props: [{ type: 'I', value: 0 }],
              children: [
                { name: 'MappingInformationType', props: [{ type: 'S', value: 'ByPolygonVertex' }] },
                { name: 'ReferenceInformationType', props: [{ type: 'S', value: 'Direct' }] },
                { name: 'UV', props: [{ type: 'd', value: [0, 0, 1, 0, 0, 1], compress: true }] },
              ],
            },
          ],
        },
        {
          name: 'Model',
          props: [{ type: 'L', value: 20 }, { type: 'S', value: 'TriRig\x00\x01Model' }, { type: 'S', value: 'Mesh' }],
        },
        {
          name: 'Model',
          props: [{ type: 'L', value: 30 }, { type: 'S', value: 'HuesoRoot\x00\x01Model' }, { type: 'S', value: 'LimbNode' }],
          children: [
            {
              name: 'Properties70',
              children: [
                { name: 'P', props: [{ type: 'S', value: 'Lcl Translation' }, { type: 'S', value: 'Lcl Translation' }, { type: 'S', value: '' }, { type: 'S', value: 'A' }, { type: 'D', value: 0 }, { type: 'D', value: 0.5 }, { type: 'D', value: 0 }] },
              ],
            },
          ],
        },
        {
          name: 'Deformer',
          props: [{ type: 'L', value: 40 }, { type: 'S', value: 'SkinDeformer\x00\x01Deformer' }, { type: 'S', value: 'Skin' }],
        },
        {
          name: 'Deformer',
          props: [{ type: 'L', value: 41 }, { type: 'S', value: 'Cluster0\x00\x01SubDeformer' }, { type: 'S', value: 'Cluster' }],
          children: [
            { name: 'Indexes', props: [{ type: 'i', value: [0, 1, 2], compress: true }] },
            { name: 'Weights', props: [{ type: 'd', value: [1, 1, 1], compress: true }] },
            { name: 'Transform', props: [{ type: 'd', value: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], compress: true }] },
            { name: 'TransformLink', props: [{ type: 'd', value: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0.5, 0, 1], compress: true }] },
          ],
        },
        {
          name: 'AnimationStack',
          props: [{ type: 'L', value: 50 }, { type: 'S', value: 'Take01\x00\x01AnimStack' }, { type: 'S', value: '' }],
        },
        {
          name: 'AnimationLayer',
          props: [{ type: 'L', value: 51 }, { type: 'S', value: 'BaseLayer\x00\x01AnimLayer' }, { type: 'S', value: '' }],
        },
        {
          name: 'AnimationCurveNode',
          props: [{ type: 'L', value: 52 }, { type: 'S', value: 'T\x00\x01AnimCurveNode' }, { type: 'S', value: '' }],
        },
        {
          name: 'AnimationCurve',
          props: [{ type: 'L', value: 53 }, { type: 'S', value: 'CurveX\x00\x01AnimCurve' }, { type: 'S', value: '' }],
          children: [
            { name: 'KeyTime', props: [{ type: 'l', value: [0, FBX_TICK], compress: false }] },
            { name: 'KeyValueFloat', props: [{ type: 'd', value: [0, 3], compress: false }] },
          ],
        },
      ],
    },
    {
      name: 'Connections',
      children: [
        { name: 'C', props: [{ type: 'S', value: 'OO' }, { type: 'L', value: 10 }, { type: 'L', value: 20 }] },
        { name: 'C', props: [{ type: 'S', value: 'OO' }, { type: 'L', value: 20 }, { type: 'L', value: 0 }] },
        { name: 'C', props: [{ type: 'S', value: 'OO' }, { type: 'L', value: 30 }, { type: 'L', value: 0 }] },
        { name: 'C', props: [{ type: 'S', value: 'OO' }, { type: 'L', value: 40 }, { type: 'L', value: 10 }] },
        { name: 'C', props: [{ type: 'S', value: 'OO' }, { type: 'L', value: 41 }, { type: 'L', value: 40 }] },
        { name: 'C', props: [{ type: 'S', value: 'OO' }, { type: 'L', value: 30 }, { type: 'L', value: 41 }] },
        { name: 'C', props: [{ type: 'S', value: 'OO' }, { type: 'L', value: 51 }, { type: 'L', value: 50 }] },
        { name: 'C', props: [{ type: 'S', value: 'OO' }, { type: 'L', value: 52 }, { type: 'L', value: 51 }] },
        { name: 'C', props: [{ type: 'S', value: 'OP' }, { type: 'L', value: 52 }, { type: 'L', value: 30 }, { type: 'S', value: 'Lcl Translation' }] },
        { name: 'C', props: [{ type: 'S', value: 'OP' }, { type: 'L', value: 53 }, { type: 'L', value: 52 }, { type: 'S', value: 'd|X' }] },
      ],
    },
  ]);

  const binRes = await new FBXLoader({ autoScale: false }).parse(binBuffer);
  let skinned = null;
  let bone = null;
  binRes.scene.traverse((o) => {
    if (o.isSkinnedMesh) skinned = o;
    if (o.isBone && o.name === 'HuesoRoot') bone = o;
  });
  assert.ok(skinned, 'Binary FBX con Skin/Cluster debe construir SkinnedMesh');
  assert.ok(bone, 'Binary FBX LimbNode debe construir Bone');
  assert.ok(skinned.skeleton?.bones?.includes(bone));
  assert.equal(binRes.animations.length, 1);
  assert.equal(binRes.animations[0].name, 'Take01');
  binRes.animations[0].evaluateAt(1.0, binRes.scene);
  assert.ok(Math.abs(bone.position.x - 3) < 1e-4, `Animación FBX debe mover HuesoRoot.x a 3, obtuvo ${bone.position.x}`);

  // 3) Plantilla de proyecto desde archivo .fbx
  const mockFbxFile = {
    name: 'modelo_prueba.fbx',
    size: asciiFbx.length,
    async arrayBuffer() {
      return Buffer.from(asciiFbx, 'utf8').buffer;
    },
  };
  const proj = await buildProjectFromModelFiles([mockFbxFile]);
  assert.equal(proj.name, 'modelo_prueba');
  assert.equal(proj.objectCount, 1);
  assert.ok(Array.isArray(proj.sceneData?.nodes) && proj.sceneData.nodes.length >= 1, 'buildProjectFromModelFiles debe serializar el FBX importado');
});




