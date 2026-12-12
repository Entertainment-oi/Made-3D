import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Mesh,
  Scene,
  SphereGeometry,
  StandardMaterial,
  Texture,
  HistoryManager,
  estimateCommandBytes,
} from '../made3d.module.js';
import { encodeDraco, simplifyGeometry, GLTFLoader } from '../src/modules/loaders.js';
import {
  mip0ToCanvas,
  prewarmSceneTextureCache,
  textureImageToDataUrl,
  textureToCanvas,
} from '../editor/project/serializer/textures.js';
import {
  buildProjectFromModelFiles,
  exportProjectToGlbBlob,
  exportProjectToGltfBlob,
  createBlankProjectSceneData,
} from '../editor/project/serializer/templates.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readRoot(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

test('serializer builds a Made3D project from a standalone .drc file via MadeOptimize DRACOLoader', async () => {
  const drcBytes = await encodeDraco({
    numPoints: 4,
    indices: [0, 1, 2, 0, 2, 3],
    attributes: [
      {
        attributeType: 0, // POSITION without normals -> serializer computes normals automatically
        numComponents: 3,
        uniqueId: 0,
        quantizationBits: 14,
        values: [0, 0, 0, 2, 0, 0, 2, 2, 0, 0, 2, 0],
      },
    ],
  });

  const drcFile = {
    name: 'mi_malla_draco.drc',
    size: drcBytes.byteLength,
    async arrayBuffer() {
      return drcBytes.buffer.slice(drcBytes.byteOffset, drcBytes.byteOffset + drcBytes.byteLength);
    },
  };

  const built = await buildProjectFromModelFiles([drcFile]);
  assert.equal(built.name, 'mi_malla_draco');
  assert.equal(built.objectCount, 1);
  assert.equal(built.clipCount, 0);
  assert.ok(built.sceneData);
  assert.ok(Array.isArray(built.sceneData.nodes) && built.sceneData.nodes.length >= 1);

  const meshNode = built.sceneData.nodes.find((n) => n.kind === 'mesh');
  assert.ok(meshNode, 'Expected serialized mesh node from .drc file');
  const geo = meshNode.geometry;
  assert.ok(geo.attributes.position, 'Expected position attribute');
  assert.ok(geo.attributes.normal, 'Expected auto-computed normal attribute');
  assert.ok(geo.index, 'Expected index buffer');
});

test('exportProjectToGlbBlob y exportProjectToGltfBlob soportan optimize y draco con MadeOptimize', async () => {
  const sceneData = createBlankProjectSceneData('cube');
  const projectRecord = { id: 'p-draco-test', name: 'Cubo Draco', sceneData };

  const gltfBlob = await exportProjectToGltfBlob(projectRecord, { optimize: true, draco: true });
  const gltfJson = JSON.parse(await gltfBlob.text());
  assert.ok(gltfJson.extensionsUsed?.includes('KHR_draco_mesh_compression'));
  assert.ok(gltfJson.extensionsRequired?.includes('KHR_draco_mesh_compression'));

  const glbBlob = await exportProjectToGlbBlob(projectRecord, { optimize: true, draco: true });
  const glbBuf = await glbBlob.arrayBuffer();
  const imported = await new GLTFLoader().parse(glbBuf);
  let outMesh = null;
  imported.scene.traverse((n) => {
    if (n?.isMesh) outMesh = n;
  });
  assert.ok(outMesh);
  assert.equal(outMesh.geometry.attributes.position.count, 24);
});

test('prewarmSceneTextureCache decodifica texturas KTX2 comprimidas GPU mediante _decodeRgbaLevel0', async () => {
  const prevDoc = globalThis.document;
  const mockPixelsWritten = [];

  globalThis.ImageData = globalThis.ImageData || class MockImageData {
    constructor(data, width, height) {
      this.data = data;
      this.width = width;
      this.height = height;
    }
  };

  globalThis.document = {
    createElement(tag) {
      if (tag !== 'canvas') return {};
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            putImageData(imgData) {
              mockPixelsWritten.push(Array.from(imgData.data));
            },
          };
        },
        toDataURL(mime) {
          return `data:${mime};base64,KTX2OK`;
        },
      };
    },
  };

  try {
    // Una textura GPU comprimida NO debe pasar bytes comprimidos directo a ImageData
    const compressedTex = new Texture(null, { width: 2, height: 2, name: 'albedo.ktx2' });
    compressedTex.compressed = true;
    compressedTex.flipY = true;
    compressedTex.mipmaps = [{ width: 2, height: 2, data: new Uint8Array(16).fill(99) }];
    assert.equal(textureToCanvas(compressedTex), null);

    let decodeCalls = 0;
    compressedTex._decodeRgbaLevel0 = async () => {
      decodeCalls++;
      // Fila 0 = rojo, Fila 1 = azul (para comprobar inversión vertical flipY = true)
      return {
        width: 2,
        height: 2,
        data: new Uint8Array([
          255, 0, 0, 255, 255, 0, 0, 255,
          0, 0, 255, 255, 0, 0, 255, 255,
        ]),
      };
    };

    const mesh = new Mesh(new SphereGeometry(1, 8, 6), new StandardMaterial({ map: compressedTex }));
    await prewarmSceneTextureCache({ sceneStore: { userObjects: [mesh], animations: [] } });

    assert.equal(decodeCalls, 1);
    assert.equal(mockPixelsWritten.length, 1);
    // Con flipY=true, la fila azul (antes abajo) queda primero
    assert.deepEqual(mockPixelsWritten[0].slice(0, 4), [0, 0, 255, 255]);
    assert.equal(textureImageToDataUrl(compressedTex), 'data:image/png;base64,KTX2OK');

    // mip0ToCanvas maneja buffers inválidos con seguridad
    assert.equal(mip0ToCanvas({ width: 2, height: 2, data: new Uint8Array(4) }), null);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('HistoryManager soporta comandos "simplify" con undo/redo, estado subsurf y limpieza de memoria', async () => {
  const scene = new Scene();
  const mesh = new Mesh(new SphereGeometry(1, 20, 14), new StandardMaterial({ color: 0xffffff }));
  scene.add(mesh);

  const beforeGeo = mesh.geometry;
  const afterGeo = await simplifyGeometry(beforeGeo, { ratio: 0.4, inPlace: false });
  assert.ok(afterGeo.triangleCount < beforeGeo.triangleCount);

  const statuses = [];
  const hm = new HistoryManager({
    getScene: () => scene,
    hooks: {
      onStatus: (msg) => statuses.push(msg),
    },
  });

  mesh.geometry = afterGeo;
  const cmd = {
    type: 'simplify',
    label: 'Simplificación de malla',
    mesh,
    beforeGeo,
    afterGeo,
    beforeSubsurf: null,
  };
  hm.push(cmd);

  assert.ok(estimateCommandBytes(cmd) > 1024);
  assert.equal(hm._collectReferencedGeometries().has(beforeGeo), true);
  assert.equal(hm._collectReferencedGeometries().has(afterGeo), true);

  hm.undo();
  assert.equal(mesh.geometry, beforeGeo);
  assert.equal(statuses[statuses.length - 1], 'Simplificación de malla deshecha.');

  hm.redo();
  assert.equal(mesh.geometry, afterGeo);
  assert.equal(statuses[statuses.length - 1], 'Simplificación de malla rehecha.');
});

test('HTML, DOM bindings y Service Worker incluyen todas las integraciones esenciales WASM', () => {
  const studioHtml = [
    'studio.html',
    'editor/ui/templates/exportModalTemplate.js',
    'editor/ui/templates/sculptModeTemplate.js',
  ]
    .map((p) => readRoot(p))
    .join('\n');
  assert.match(studioHtml, /id="model-file-input"[^>]*accept="[^"]*\.drc/);
  assert.match(studioHtml, /id="mat-map-file-input"[^>]*accept="[^"]*\.ktx2/);
  assert.match(studioHtml, /id="export-opt-optimize-section"/);
  assert.match(studioHtml, /id="export-opt-optimize"/);
  assert.match(studioHtml, /id="export-opt-draco"/);
  assert.match(studioHtml, /id="sculpt-simplify-ratio"/);
  assert.match(studioHtml, /id="btn-sculpt-simplify"/);
  assert.match(studioHtml, /id="obj-simplify-ratio"/);
  assert.match(studioHtml, /id="btn-obj-simplify"/);

  const indexHtml = readRoot('index.html');
  assert.match(indexHtml, /id="project-import-input"[^>]*accept="[^"]*\.drc/);

  const domJs = readRoot('editor/dom.js');
  for (const key of [
    'sculptSimplifyRatio',
    'sculptSimplifyVal',
    'btnSculptSimplify',
    'objSimplifyBadge',
    'objSimplifyRatio',
    'objSimplifyRatioVal',
    'btnObjSimplify',
    'exportOptOptimizeSection',
    'exportOptOptimize',
    'exportOptDraco',
  ]) {
    assert.ok(domJs.includes(`${key}:`), `editor/dom.js must expose ${key}`);
  }

  const swJs = readRoot('sw.js');
  const match = swJs.match(/const CACHE_NAME = 'made3d-studio-static-v(\d+)';/);
  assert.ok(match && Number(match[1]) >= 9, 'sw.js cache version should be bumped to >= v9');
});
