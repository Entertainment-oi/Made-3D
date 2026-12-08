import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  ACTIVE_EDITOR_MODE_KEY,
  EDITOR_MODES,
  normalizeActiveEditorMode,
  readActiveEditorMode,
  writeActiveEditorMode,
  getEditorModeMeta,
  buildEditorProjectUrl,
} from '../editor/ui/editorModePreferences.js';

import {
  VoxelGrid,
  packVoxelKey,
  unpackVoxelKey,
  countBoxelVoxels,
  compileGreedyVoxelMesh,
  raycastVoxelGrid,
  createBoxelTemplateData,
  buildBoxelPreviewSceneData,
} from '../editor/boxel/voxelGrid.js';

import { parseVoxBuffer } from '../editor/boxel/voxParser.js';
import {
  BOXEL_UNIT,
  BlockbenchModel,
  PixelTextureBuffer,
  computeBoxFaceUVs,
  buildCubeGeometry,
  buildBlockbenchSceneRoot,
  createBlockbenchTemplateData,
  buildBlockbenchPreviewSceneData,
  countBlockbenchElements,
} from '../editor/boxel/blockbenchModel.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

function createMockIndexedDB() {
  const stores = new Map();
  const getStoreData = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  };

  const makeReq = (executor) => {
    const req = {
      result: null,
      error: null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
    };
    queueMicrotask(() => {
      try {
        executor(req);
        if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
      } catch (err) {
        req.error = err;
        if (typeof req.onerror === 'function') req.onerror({ target: req });
      }
    });
    return req;
  };

  return {
    open() {
      const db = {
        objectStoreNames: {
          contains: (name) => stores.has(name),
        },
        createObjectStore: (name) => {
          getStoreData(name);
          return { createIndex: () => {} };
        },
        transaction: (name) => ({
          objectStore: () => {
            const data = getStoreData(name);
            return {
              getAll: () => makeReq((r) => { r.result = Array.from(data.values()); }),
              get: (id) => makeReq((r) => { r.result = data.get(id) ?? undefined; }),
              put: (val) => makeReq((r) => { data.set(val.id, val); r.result = val.id; }),
              delete: (id) => makeReq((r) => { data.delete(id); r.result = undefined; }),
            };
          },
        }),
      };
      const req = {
        result: db,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      };
      queueMicrotask(() => {
        if (!stores.has('projects') && typeof req.onupgradeneeded === 'function') {
          req.onupgradeneeded({ target: req });
        }
        if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
      });
      return req;
    },
  };
}

function buildSyntheticVox({
  sizeX = 4,
  sizeY = 4,
  sizeZ = 4,
  voxels = [],
  paletteOverrides = null,
} = {}) {
  const chunks = [];

  const makeChunk = (tag, contentBytes, childrenBytes = new Uint8Array(0)) => {
    const out = new Uint8Array(12 + contentBytes.byteLength + childrenBytes.byteLength);
    for (let i = 0; i < 4; i++) out[i] = tag.charCodeAt(i);
    const dv = new DataView(out.buffer);
    dv.setInt32(4, contentBytes.byteLength, true);
    dv.setInt32(8, childrenBytes.byteLength, true);
    out.set(contentBytes, 12);
    out.set(childrenBytes, 12 + contentBytes.byteLength);
    return out;
  };

  const sizeContent = new Uint8Array(12);
  const sizeDv = new DataView(sizeContent.buffer);
  sizeDv.setInt32(0, sizeX, true);
  sizeDv.setInt32(4, sizeY, true);
  sizeDv.setInt32(8, sizeZ, true);
  chunks.push(makeChunk('SIZE', sizeContent));

  const xyziContent = new Uint8Array(4 + voxels.length * 4);
  const xyziDv = new DataView(xyziContent.buffer);
  xyziDv.setInt32(0, voxels.length, true);
  voxels.forEach(([x, y, z, ci], idx) => {
    const base = 4 + idx * 4;
    xyziContent[base] = x & 0xff;
    xyziContent[base + 1] = y & 0xff;
    xyziContent[base + 2] = z & 0xff;
    xyziContent[base + 3] = ci & 0xff;
  });
  chunks.push(makeChunk('XYZI', xyziContent));

  if (paletteOverrides) {
    const rgbaContent = new Uint8Array(1024);
    for (const [index1Based, [r, g, b, a = 255]] of Object.entries(paletteOverrides)) {
      const idx = (Number(index1Based) - 1) & 255;
      rgbaContent[idx * 4] = r & 0xff;
      rgbaContent[idx * 4 + 1] = g & 0xff;
      rgbaContent[idx * 4 + 2] = b & 0xff;
      rgbaContent[idx * 4 + 3] = a & 0xff;
    }
    chunks.push(makeChunk('RGBA', rgbaContent));
  }

  let totalChildLen = 0;
  for (const c of chunks) totalChildLen += c.byteLength;
  const children = new Uint8Array(totalChildLen);
  let cursor = 0;
  for (const c of chunks) {
    children.set(c, cursor);
    cursor += c.byteLength;
  }

  const mainChunk = makeChunk('MAIN', new Uint8Array(0), children);
  const full = new Uint8Array(8 + mainChunk.byteLength);
  full[0] = 'V'.charCodeAt(0);
  full[1] = 'O'.charCodeAt(0);
  full[2] = 'X'.charCodeAt(0);
  full[3] = ' '.charCodeAt(0);
  new DataView(full.buffer).setInt32(4, 150, true);
  full.set(mainChunk, 8);
  return full.buffer;
}

test('editorModePreferences switches cleanly between studio and boxel and builds URLs', () => {
  assert.deepEqual(EDITOR_MODES, ['studio', 'boxel']);
  assert.equal(normalizeActiveEditorMode('boxel'), 'boxel');
  assert.equal(normalizeActiveEditorMode('BOXEL'), 'boxel');
  assert.equal(normalizeActiveEditorMode('unknown'), 'studio');

  const mem = createMemoryStorage();
  assert.equal(readActiveEditorMode(mem), 'studio');

  writeActiveEditorMode('boxel', mem);
  assert.equal(mem.getItem(ACTIVE_EDITOR_MODE_KEY), 'boxel');
  assert.equal(readActiveEditorMode(mem), 'boxel');

  const boxelMeta = getEditorModeMeta('boxel');
  assert.equal(boxelMeta.entryUrl, './boxel.html');
  assert.equal(boxelMeta.ctaLabel, 'Ir a Boxel');
  assert.equal(buildEditorProjectUrl('boxel', 'boxel_99'), './boxel.html?project=boxel_99');
  assert.equal(buildEditorProjectUrl('studio', 'proj_1'), './studio.html?project=proj_1');
});

test('projectStorage isolates studio and boxel projects, active IDs, duplication, and storage summaries', async () => {
  const prevStorage = globalThis.localStorage;
  const prevIndexedDB = globalThis.indexedDB;
  globalThis.localStorage = createMemoryStorage();
  globalThis.indexedDB = createMockIndexedDB();

  try {
    const projectStorage = await import(`../editor/projectStorage.js?boxelTest=${Date.now()}`);

    const studioProj = await projectStorage.createProject({
      editorType: 'studio',
      name: 'Escena Studio',
      sceneData: { nodes: [] },
      objectCount: 4,
    });
    const boxelProj = await projectStorage.createProject({
      editorType: 'boxel',
      name: 'Modelo Voxel',
      boxelData: createBoxelTemplateData('voxel-pedestal'),
      objectCount: 12,
    });

    assert.equal(studioProj.editorType, 'studio');
    assert.equal(boxelProj.editorType, 'boxel');

    projectStorage.setActiveProjectId(studioProj.id, 'studio');
    projectStorage.setActiveProjectId(boxelProj.id, 'boxel');
    assert.equal(projectStorage.getActiveProjectId('studio'), studioProj.id);
    assert.equal(projectStorage.getActiveProjectId('boxel'), boxelProj.id);

    const studioList = await projectStorage.listProjects({ editorType: 'studio' });
    const boxelList = await projectStorage.listProjects({ editorType: 'boxel' });
    assert.deepEqual(studioList.map((p) => p.id), [studioProj.id]);
    assert.deepEqual(boxelList.map((p) => p.id), [boxelProj.id]);

    const duplicatedBoxel = await projectStorage.duplicateProject(boxelProj.id);
    assert.equal(duplicatedBoxel.editorType, 'boxel');
    assert.notEqual(duplicatedBoxel.id, boxelProj.id);
    assert.equal(countBoxelVoxels(duplicatedBoxel.boxelData), countBoxelVoxels(boxelProj.boxelData));

    const studioSummary = await projectStorage.getStorageSummary({ editorType: 'studio' });
    const boxelSummary = await projectStorage.getStorageSummary({ editorType: 'boxel' });
    assert.equal(studioSummary.count, 1);
    assert.equal(boxelSummary.count, 2);

    await projectStorage.deleteProject(boxelProj.id);
    assert.equal(projectStorage.getActiveProjectId('boxel'), '');
    assert.equal(projectStorage.getActiveProjectId('studio'), studioProj.id);
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.indexedDB = prevIndexedDB;
  }
});

test('VoxelGrid handles packing, mirror X/Z, undo/redo, box fill, flood paint, resize, and serialization', () => {
  const key = packVoxelKey(19, 7, 13);
  assert.deepEqual(unpackVoxelKey(key), [19, 7, 13]);

  const grid = new VoxelGrid({ sizeX: 16, sizeY: 16, sizeZ: 16 });
  assert.equal(grid.offsetX, -8);
  assert.equal(grid.offsetZ, -8);

  // Mirror X & Z places 4 symmetric voxels
  const changes1 = grid.setWithUndo(2, 0, 3, '#ef4444', { mirrorX: true, mirrorZ: true });
  assert.equal(changes1.length, 4);
  assert.equal(grid.count, 4);
  assert.equal(grid.get(2, 0, 3), 0xef4444);
  assert.equal(grid.get(13, 0, 3), 0xef4444);
  assert.equal(grid.get(2, 0, 12), 0xef4444);
  assert.equal(grid.get(13, 0, 12), 0xef4444);

  grid.applyUndoChanges(changes1, 'undo');
  assert.equal(grid.count, 0);
  grid.applyUndoChanges(changes1, 'redo');
  assert.equal(grid.count, 4);

  // Box fill & flood paint
  grid.clear();
  const boxChanges = grid.fillBoxWithUndo(4, 0, 4, 6, 1, 6, '#38bdf8');
  assert.equal(boxChanges.length, 18);
  assert.equal(grid.count, 18);

  const paintChanges = grid.floodPaintWithUndo(4, 0, 4, '#22c55e');
  assert.equal(paintChanges.length, 18);
  assert.equal(grid.get(6, 1, 6), 0x22c55e);

  // Resize centers X and Z
  grid.resize(24, 24, 24);
  assert.equal(grid.sizeX, 24);
  assert.equal(grid.get(8, 0, 8), 0x22c55e);

  // Serialization roundtrip + legacy object voxel map support
  const data = grid.toData();
  assert.equal(data.format, 'made3d-boxel-data');
  assert.equal(countBoxelVoxels(data), 18);
  const restored = VoxelGrid.fromData(data);
  assert.equal(restored.count, 18);
  assert.equal(restored.get(8, 0, 8), 0x22c55e);

  const legacyData = {
    sizeX: 16,
    sizeY: 16,
    sizeZ: 16,
    voxels: { '1,2,3': '#f59e0b', '4,5,6': 0x3b82f6 },
  };
  assert.equal(countBoxelVoxels(legacyData), 2);
  const fromLegacy = VoxelGrid.fromData(legacyData);
  assert.equal(fromLegacy.get(1, 2, 3), 0xf59e0b);
  assert.equal(fromLegacy.get(4, 5, 6), 0x3b82f6);
});

test('compileGreedyVoxelMesh merges adjacent coplanar same-color faces and preserves different colors', () => {
  const solid = new VoxelGrid({ sizeX: 8, sizeY: 8, sizeZ: 8 });
  solid.fillBoxWithUndo(2, 0, 2, 3, 1, 3, '#f59e0b');
  const compiledSolid = compileGreedyVoxelMesh(solid);
  // 2x2x2 cube of same color => 6 merged quads => 24 vertices, 12 triangles
  assert.equal(compiledSolid.voxelCount, 8);
  assert.equal(compiledSolid.vertexCount, 24);
  assert.equal(compiledSolid.triangleCount, 12);

  // Add an adjacent voxel of a different color => splits that side
  solid.set(4, 0, 2, '#38bdf8');
  const compiledMixed = compileGreedyVoxelMesh(solid);
  assert.equal(compiledMixed.voxelCount, 9);
  assert.ok(compiledMixed.triangleCount > 12);
});

test('raycastVoxelGrid detects voxel hits, adjacent placement coordinates, and floor hits', () => {
  const grid = new VoxelGrid({ sizeX: 16, sizeY: 16, sizeZ: 16 });
  grid.set(8, 0, 8, '#f59e0b'); // world center X: [0, 1], Y: [0, 1], Z: [0, 1]

  // Ray pointing straight down onto (8, 0, 8)
  const voxelHit = raycastVoxelGrid(
    grid,
    { x: 0.5, y: 10, z: 0.5 },
    { x: 0, y: -1, z: 0 },
    { floorY: 0, includeFloor: true }
  );
  assert.ok(voxelHit);
  assert.equal(voxelHit.type, 'voxel');
  assert.equal(voxelHit.x, 8);
  assert.equal(voxelHit.y, 0);
  assert.equal(voxelHit.z, 8);
  assert.equal(voxelHit.placeX, 8);
  assert.equal(voxelHit.placeY, 1);
  assert.equal(voxelHit.placeZ, 8);
  assert.equal(voxelHit.canPlace, true);

  // Ray pointing down onto empty floor cell at custom floorY=2
  const floorHit = raycastVoxelGrid(
    grid,
    { x: -1.5, y: 10, z: -1.5 },
    { x: 0, y: -1, z: 0 },
    { floorY: 2, includeFloor: true }
  );
  assert.ok(floorHit);
  assert.equal(floorHit.type, 'floor');
  assert.equal(floorHit.placeX, 6);
  assert.equal(floorHit.placeY, 2);
  assert.equal(floorHit.placeZ, 6);
  assert.equal(floorHit.canPlace, true);
});

test('parseVoxBuffer decodes binary .vox dimensions, Z-up to Y-up transform, and RGBA palette', () => {
  const buf = buildSyntheticVox({
    sizeX: 10,
    sizeY: 12,
    sizeZ: 14,
    voxels: [
      [1, 2, 3, 5],
      [4, 0, 7, 10],
    ],
    paletteOverrides: {
      5: [255, 128, 0, 255],
      10: [16, 185, 129, 255],
    },
  });

  const parsed = parseVoxBuffer(buf);
  assert.equal(parsed.sizeX, 10);
  assert.equal(parsed.sizeY, 14); // Z becomes Y
  assert.equal(parsed.sizeZ, 12); // Y becomes Z
  assert.equal(parsed.voxels.length, 2);
  // [x=1, y=2, z=3] -> [1, 3, 12 - 1 - 2 = 9]
  assert.deepEqual(parsed.voxels[0], [1, 3, 9, 0xff8000]);
  // [x=4, y=0, z=7] -> [4, 7, 12 - 1 - 0 = 11]
  assert.deepEqual(parsed.voxels[1], [4, 7, 11, 0x10b981]);

  assert.throws(() => parseVoxBuffer(new Uint8Array([1, 2, 3, 4]).buffer));
});

test('Boxel templates and buildBoxelPreviewSceneData produce valid scenes', () => {
  const empty = createBoxelTemplateData('voxel-empty');
  assert.equal(countBoxelVoxels(empty), 0);

  const pedestal = createBoxelTemplateData('voxel-pedestal');
  assert.equal(countBoxelVoxels(pedestal), 28);

  const compact = createBoxelTemplateData('voxel-compact');
  assert.equal(compact.sizeX, 16);
  assert.equal(countBoxelVoxels(compact), 8);

  const large = createBoxelTemplateData('voxel-large');
  assert.equal(large.sizeX, 32);
  assert.equal(countBoxelVoxels(large), 24);

  const sceneData = buildBoxelPreviewSceneData(pedestal, 'Totem Test');
  assert.equal(sceneData.stage.floorVisible, false);
  assert.equal(sceneData.stage.gridVisible, true);
  assert.ok(Array.isArray(sceneData.nodes) && sceneData.nodes.length >= 1);
});

test('Boxel settings separation, Vite entry, and PWA precache wiring stay intact', () => {
  const rootDir = path.resolve('.');
  const settingsHtml = fs.readFileSync(path.join(rootDir, 'settings.html'), 'utf8');
  const editorControlsJs = fs.readFileSync(path.join(rootDir, 'editor/settings/editorControls.js'), 'utf8');
  const viteConfig = fs.readFileSync(path.join(rootDir, 'vite.config.js'), 'utf8');
  const swJs = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');
  const boxelHtml = fs.readFileSync(path.join(rootDir, 'boxel.html'), 'utf8');

  // Settings mode switcher & control-profile hiding for Boxel
  assert.match(settingsHtml, /id="editor-environment-card"/);
  assert.match(settingsHtml, /id="btn-editor-env-studio"/);
  assert.match(settingsHtml, /id="btn-editor-env-boxel"/);
  assert.match(settingsHtml, /id="editor-studio-layout-card"/);
  assert.match(settingsHtml, /id="editor-studio-profiles-card"/);
  assert.match(settingsHtml, /id="editor-boxel-info-card"/);
  assert.match(settingsHtml, /id="pref-sub-status-boxel"/);
  assert.match(editorControlsJs, /const isBoxel = activeEditorEnv === 'boxel'/);
  assert.match(editorControlsJs, /studioLayoutCard\.hidden = isBoxel/);
  assert.match(editorControlsJs, /studioProfilesCard\.hidden = isBoxel/);

  // Vite multi-page build & Boxel HTML
  assert.match(viteConfig, /boxel:\s*path\.resolve\(__dirname,\s*'boxel\.html'\)/);
  assert.match(boxelHtml, /id="boxel-canvas"/);
  assert.match(boxelHtml, /src="\.\/pages\/boxel\.js"/);

  // Service worker precache & offline fallback
  assert.match(swJs, /'\.\/boxel\.html'/);
  assert.match(swJs, /'\.\/pages\/boxel\.css'/);
  assert.match(swJs, /'\.\/pages\/boxel\.js'/);
  assert.match(swJs, /'\.\/editor\/boxel\/blockbenchModel\.js'/);
  assert.match(swJs, /'\.\/editor\/boxel\/boxelController\.js'/);
  assert.match(swJs, /'\.\/editor\/boxel\/voxelGrid\.js'/);
  assert.match(swJs, /'\.\/editor\/boxel\/voxParser\.js'/);
  assert.match(swJs, /'\.\/editor\/ui\/editorModePreferences\.js'/);
  assert.match(swJs, /pathname\.endsWith\('\/boxel\.html'\)\s*\?\s*'\.\/boxel\.html'/);

  // Horizontal orientation anti-flash rules & Gizmo controller checks
  const boxelCss = fs.readFileSync(path.join(rootDir, 'pages/boxel.css'), 'utf8');
  const boxelCtrlJs = fs.readFileSync(path.join(rootDir, 'editor/boxel/boxelController.js'), 'utf8');
  const bbModelJs = fs.readFileSync(path.join(rootDir, 'editor/boxel/blockbenchModel.js'), 'utf8');
  assert.match(boxelCss, /html\.is-mobile-landscape-90\s+\.app-boot-loader/);
  assert.match(boxelCss, /html:not\(\.is-mobile-landscape-90\)\s+\.boxel-workspace/);
  assert.doesNotMatch(boxelCtrlJs, /setClearColor/);
  assert.match(boxelCtrlJs, /renderer\.clearColor\s*=/);
  assert.match(boxelCtrlJs, /scene\.background\s*=\s*clearBg/);
  assert.match(boxelCtrlJs, /GizmoMade3d/);
  assert.match(bbModelJs, /Array\.isArray\(e\)/);
});

test('BlockbenchModel handles cubes, groups, pivots, Box-UV, geometry, mirror X, and .bbmodel roundtrip', () => {
  const model = new BlockbenchModel({ textureWidth: 64, textureHeight: 64 });
  const torsoGrp = model.addGroup({ name: 'Torso', pivot: [0, 12, 0] });
  const armRight = model.addCube({
    name: 'brazo_der',
    groupId: torsoGrp.id,
    from: [-8, 12, -2],
    to: [-4, 24, 2],
    pivot: [-5, 22, 0],
    color: '#f59e0b',
  });
  assert.equal(model.groups.length, 1);
  assert.equal(model.cubes.length, 1);

  // Box UV computation & mirror X duplication
  const fuv = computeBoxFaceUVs(armRight, 64, 64);
  assert.equal(fuv.south.length, 4);
  assert.equal(fuv.up[2] - fuv.up[0], 4); // dx = 4

  const armLeft = model.duplicateCube(armRight.id, { mirrorX: true });
  assert.ok(armLeft);
  assert.deepEqual(armLeft.from, [4, 12, -2]);
  assert.deepEqual(armLeft.to, [8, 24, 2]);
  assert.deepEqual(armLeft.pivot, [5, 22, 0]);
  assert.equal(armLeft.mirrorUV, !armRight.mirrorUV);

  // Cube geometry positions relative to pivot in 1/16m units
  const geo = buildCubeGeometry(armRight, 64, 64);
  assert.equal(geo.attributes.position.count, 24);
  assert.equal(geo.index.count, 36);
  const posAttr = geo.attributes.position.array;
  // South face top-left corner: minX - pivX = -8 - (-5) = -3 px
  assert.ok(Math.abs(posAttr[0] - -3 * BOXEL_UNIT) < 1e-6);

  // .bbmodel payload roundtrip preserves hierarchy & pivots
  const bb = model.toBbmodelPayload('MiModelo');
  assert.equal(bb.meta.model_format, 'free');
  assert.equal(bb.elements.length, 2);
  assert.equal(bb.outliner.length, 1);
  assert.equal(bb.outliner[0].children.length, 2);

  const restored = BlockbenchModel.fromBbmodelPayload(bb);
  assert.equal(restored.groups.length, 1);
  assert.equal(restored.cubes.length, 2);
  assert.deepEqual(restored.cubes[0].from, armRight.from);
  assert.equal(restored.cubes[0].groupId, restored.groups[0].id);

  // Scene hierarchy check
  const { root, groupNodeMap, cubeMeshMap } = buildBlockbenchSceneRoot(restored, null);
  assert.equal(root.children.length, 1);
  assert.equal(groupNodeMap.size, 1);
  assert.equal(cubeMeshMap.size, 2);

  // Delete group cascades child cubes cleanly
  assert.equal(restored.deleteGroup(restored.groups[0].id), true);
  assert.equal(restored.groups.length, 0);
  assert.equal(restored.cubes.length, 0);
});

test('PixelTextureBuffer supports pixel painting, floodFill, resize, and legacy voxel conversion', () => {
  const tex = new PixelTextureBuffer(32, 32);
  tex.fillRect(0, 0, 10, 10, '#38bdf8', false);
  assert.equal(tex.getPixelHex(2, 2), '#38bdf8');

  const changed = tex.paintBrush(5, 5, '#ef4444', 2);
  assert.equal(changed, true);
  assert.equal(tex.getPixelHex(5, 5), '#ef4444');

  // Flood fill bounded inside [0, 0, 10, 10] does not touch outside pixel (12, 12)
  const filled = tex.floodFill(1, 1, '#22c55e', [0, 0, 10, 10]);
  assert.equal(filled, true);
  assert.equal(tex.getPixelHex(1, 1), '#22c55e');
  assert.notEqual(tex.getPixelHex(12, 12), '#22c55e');

  tex.resize(64, 64);
  assert.equal(tex.width, 64);
  assert.equal(tex.getPixelHex(1, 1), '#22c55e');

  // Legacy voxel runs merge along X cleanly
  const fromVox = BlockbenchModel.fromLegacyVoxels({
    sizeX: 16,
    sizeZ: 16,
    voxels: [
      [8, 0, 8, 0xf59e0b],
      [9, 0, 8, 0xf59e0b],
      [8, 1, 8, 0x38bdf8],
    ],
  });
  assert.equal(fromVox.groups.length, 1);
  assert.equal(fromVox.cubes.length, 2); // 2 merged runs!

  const sampleData = createBlockbenchTemplateData('voxel-pedestal');
  assert.equal(countBlockbenchElements(sampleData), 6);
  const previewScene = buildBlockbenchPreviewSceneData(sampleData, 'Personaje BB');
  assert.ok(Array.isArray(previewScene.nodes) && previewScene.nodes.length >= 1);
});

