import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  Scene,
  Object3D,
  Mesh,
  BoxGeometry,
  SphereGeometry,
  StandardMaterial,
  Texture,
  HistoryManager,
} from '../made3d.module.js';
import {
  resolveTextureSpaceOwner,
  getOrCreatePaintSpaceId,
  createTextureFolder,
  renameTextureFolder,
  toggleTextureFolderCollapsed,
  moveTextureToFolder,
  deleteTextureFolder,
  collectSpaceTextures,
} from '../editor/paint/textureSpaces.js';
import {
  inspectExportTextureStats,
  createMergedTexturesExportTarget,
} from '../editor/paint/exportMerge.js';
import {
  createUvEditSession,
  toggleUvSelection,
  selectAllUvs,
  clearUvSelection,
  invertUvSelection,
  getSelectedUvBounds,
  getSelectedUvTris,
  hitTestUvPoint,
  beginUvTransformSnapshot,
  applyUvTransformFromSnapshot,
  autoRepackUvSession,
  restoreUvSessionBeforeState,
  buildUvEditHistoryCommand,
} from '../src/paint/uvEditorOps.js';
import { hasOverlappingOrMissingUVs, getPaintTriData } from '../src/paint/uvAtlas.js';

function makeSolidTexture(width, height, rgba, name = 'tex') {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    data[o] = rgba[0];
    data[o + 1] = rgba[1];
    data[o + 2] = rgba[2];
    data[o + 3] = rgba[3];
  }
  const tex = new Texture(null, {
    mipmaps: [{ data, width, height }],
    width,
    height,
    wrapS: 'clamp',
    wrapT: 'clamp',
    flipY: false,
    colorSpace: 'srgb',
    userData: {
      isPaintTexture: true,
      customName: name,
      backgroundMode: 'solid',
      baseColorHex: '#ffffff',
      basePixels: new Uint8Array(data),
    },
  });
  tex.needsUpdate = true;
  return tex;
}

function paintTriangleCenter(mesh, tex, triIndex, rgba) {
  const geo = mesh.geometry;
  const uvArr = geo.attributes.uv.array;
  const idx = geo.index ? geo.index.array : null;
  const t3 = triIndex * 3;
  const ia = idx ? idx[t3] : t3;
  const ib = idx ? idx[t3 + 1] : t3 + 1;
  const ic = idx ? idx[t3 + 2] : t3 + 2;
  const u = (uvArr[ia * 2] + uvArr[ib * 2] + uvArr[ic * 2]) / 3;
  const v = (uvArr[ia * 2 + 1] + uvArr[ib * 2 + 1] + uvArr[ic * 2 + 1]) / 3;
  const mip = tex.mipmaps[0];
  const cx = Math.max(2, Math.min(mip.width - 3, Math.floor(u * mip.width)));
  const cy = Math.max(2, Math.min(mip.height - 3, Math.floor(v * mip.height)));
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const o = ((cy + dy) * mip.width + (cx + dx)) * 4;
      mip.data[o] = rgba[0];
      mip.data[o + 1] = rgba[1];
      mip.data[o + 2] = rgba[2];
      mip.data[o + 3] = rgba[3];
    }
  }
  tex.needsUpdate = true;
  return { u, v, cx, cy };
}

function samplePixelAtUV(tex, u, v) {
  const mip = tex.mipmaps[0];
  const x = Math.max(0, Math.min(mip.width - 1, Math.floor(u * mip.width)));
  const y = Math.max(0, Math.min(mip.height - 1, Math.floor(v * mip.height)));
  const o = (y * mip.width + x) * 4;
  return [mip.data[o], mip.data[o + 1], mip.data[o + 2], mip.data[o + 3]];
}

test('Espacios de textura separados por objeto y por carpeta de modelo sin mezcla entre sí', () => {
  const scene = new Scene();
  const store = { textureSpaces: {}, paintTextures: [] };

  const cubeA = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff }));
  cubeA.name = 'CuboA';
  cubeA.material.map = makeSolidTexture(16, 16, [255, 0, 0, 255], 'TexCuboA');
  scene.add(cubeA);

  const cubeB = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff }));
  cubeB.name = 'CuboB';
  cubeB.material.map = makeSolidTexture(16, 16, [0, 255, 0, 255], 'TexCuboB');
  scene.add(cubeB);

  const modelFolder = new Object3D();
  modelFolder.isFolder = true;
  modelFolder.name = 'Personaje';
  const part1 = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff }));
  part1.material.map = makeSolidTexture(16, 16, [0, 0, 255, 255], 'Cabeza');
  const part2 = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff }));
  part2.material.map = makeSolidTexture(16, 16, [255, 255, 0, 255], 'Torso');
  modelFolder.add(part1);
  modelFolder.add(part2);
  scene.add(modelFolder);

  const ownerA = resolveTextureSpaceOwner(cubeA, { scene });
  const ownerB = resolveTextureSpaceOwner(cubeB, { scene });
  const ownerP1 = resolveTextureSpaceOwner(part1, { scene });
  const ownerP2 = resolveTextureSpaceOwner(part2, { scene });

  assert.equal(ownerA, cubeA);
  assert.equal(ownerB, cubeB);
  assert.equal(ownerP1, modelFolder);
  assert.equal(ownerP2, modelFolder);

  const spaceA = collectSpaceTextures(ownerA, { sceneStore: store });
  const spaceB = collectSpaceTextures(ownerB, { sceneStore: store });
  const spaceModel = collectSpaceTextures(ownerP1, { sceneStore: store });

  assert.equal(spaceA.textures.length, 1);
  assert.equal(spaceA.textures[0].userData.customName, 'TexCuboA');
  assert.equal(spaceB.textures.length, 1);
  assert.equal(spaceB.textures[0].userData.customName, 'TexCuboB');
  assert.equal(spaceModel.textures.length, 2);

  const spaceIdModel = getOrCreatePaintSpaceId(modelFolder);
  const folder = createTextureFolder(store, spaceIdModel, 'Piel');
  assert.equal(folder.name, 'Piel');
  assert.equal(folder.collapsed, false);

  moveTextureToFolder(part1.material.map, spaceIdModel, folder.id);
  assert.equal(part1.material.map.userData.paintFolderId, folder.id);

  renameTextureFolder(store, spaceIdModel, folder.id, 'Rostro');
  assert.equal(folder.name, 'Rostro');

  toggleTextureFolderCollapsed(store, spaceIdModel, folder.id);
  assert.equal(folder.collapsed, true);

  moveTextureToFolder(part1.material.map, spaceIdModel, null);
  assert.equal(part1.material.map.userData.paintFolderId, null);

  moveTextureToFolder(part1.material.map, spaceIdModel, folder.id);
  deleteTextureFolder(store, spaceIdModel, folder.id, spaceModel.textures);
  assert.equal(part1.material.map.userData.paintFolderId, null);
  assert.equal(spaceModel.space.folders.length, 0);
});

test('HTML/CSS mantienen menú de texturas libre de barra inferior, modal de creación limpio y controles UV completos', () => {
  const html = [
    'studio.html',
    'editor/ui/templates/paintModeTemplate.js',
    'editor/ui/templates/uvEditorTemplate.js',
    'editor/ui/templates/exportModalTemplate.js',
  ]
    .map((p) => fs.readFileSync(path.resolve(p), 'utf8'))
    .join('\n');
  const barsCss = fs.readFileSync(path.resolve('styles/tools-bars.css'), 'utf8');
  const uvCss = fs.readFileSync(path.resolve('styles/uv-editor.css'), 'utf8');

  assert.equal(html.includes('paint-tex-group'), false);
  assert.equal(html.includes('paint-new-folder-btn'), false);

  assert.ok(html.includes('id="btn-paint-folder-add"'));
  assert.ok(html.includes('id="paint-tex-root-drop"'));
  assert.ok(html.includes('id="btn-paint-edit-uv"'));

  assert.ok(html.includes('id="uv-mode-choice-modal"'));
  assert.ok(html.includes('id="btn-uv-choice-island"'));
  assert.ok(html.includes('id="btn-uv-choice-triangle"'));
  assert.ok(html.includes('id="uv-repack-modal"'));
  assert.ok(html.includes('id="btn-uv-repack-keep"'));
  assert.ok(html.includes('id="btn-uv-repack-fresh"'));
  assert.ok(html.includes('id="uv-editor-panel"'));
  assert.ok(html.includes('id="btn-uv-toggle-3d"'));
  assert.ok(html.includes('id="btn-uv-toggle-panel"'));
  assert.ok(html.includes('id="btn-uv-restore-3d"'));
  assert.ok(html.includes('id="btn-uv-restore-panel"'));
  assert.ok(html.includes('id="btn-uv-carry-paint"'));

  assert.ok(html.includes('id="export-opt-tex-individual"'));
  assert.ok(html.includes('id="export-opt-tex-merge"'));

  assert.match(barsCss, /\.paint-manager-popover\s*\{[^}]*top:\s*calc\(100%\s*\+\s*8px\)/s);
  assert.ok(uvCss.includes('.uv-editor-panel'));
});

test('createMergedTexturesExportTarget detecta múltiples texturas y fusiona en una sola sin dañar las originales', () => {
  const root = new Object3D();
  root.name = 'ModeloMultiTex';

  const m1 = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff }));
  m1.name = 'Parte1';
  const t1 = makeSolidTexture(32, 32, [220, 40, 40, 255], 'Roja');
  m1.material.map = t1;

  const m2 = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff }));
  m2.name = 'Parte2';
  m2.position.set(2, 0, 0);
  const t2 = makeSolidTexture(32, 32, [40, 80, 230, 255], 'Azul');
  m2.material.map = t2;

  root.add(m1);
  root.add(m2);
  root.updateMatrixWorld(true);

  const stats = inspectExportTextureStats(root);
  assert.equal(stats.meshCount, 2);
  assert.equal(stats.distinctTexCount, 2);
  assert.equal(stats.hasMultipleTextures, true);

  const merged = createMergedTexturesExportTarget(root, [], { resolution: 256, baseName: 'ModeloTest' });
  assert.ok(merged.sharedTexture);
  assert.notEqual(merged.target, root);

  const exportedMeshes = [];
  merged.target.traverse((o) => {
    if (o.isMesh) exportedMeshes.push(o);
  });
  assert.equal(exportedMeshes.length, 2);
  assert.equal(exportedMeshes[0].material.map, merged.sharedTexture);
  assert.equal(exportedMeshes[1].material.map, merged.sharedTexture);
  assert.equal(hasOverlappingOrMissingUVs(exportedMeshes[0].geometry), false);
  assert.equal(hasOverlappingOrMissingUVs(exportedMeshes[1].geometry), false);

  assert.equal(m1.material.map, t1);
  assert.equal(m2.material.map, t2);

  merged.dispose();
});

test('Editor UV modo islas separa cubo en 6 caras y esfera en 2 círculos bi-hemisféricos conservando pintura', () => {
  const box = new Mesh(new BoxGeometry(2, 2, 2), new StandardMaterial({ color: 0xffffff }));
  const boxSession = createUvEditSession(box, 'island', { defaultRes: 64 });
  assert.ok(boxSession);
  assert.equal(boxSession.islandTris.length, 6);

  const changed = toggleUvSelection(boxSession, 0, { forceSelect: true });
  assert.equal(changed, true);
  assert.equal(getSelectedUvTris(boxSession).length, 2);

  const sphere = new Mesh(new SphereGeometry(1, 16, 12), new StandardMaterial({ color: 0xffffff }));
  const sphereTex = makeSolidTexture(128, 128, [240, 240, 240, 255], 'EsferaBase');
  sphere.material.map = sphereTex;

  paintTriangleCenter(sphere, sphereTex, 12, [230, 25, 25, 255]);

  const sphereSession = createUvEditSession(sphere, 'island', { defaultRes: 128 });
  assert.ok(sphereSession);
  assert.equal(sphere.geometry._dualHemiUvAtlas, true);
  assert.equal(sphereSession.islandTris.length, 2, 'La esfera debe quedar dividida en 2 círculos UV');

  toggleUvSelection(sphereSession, 12, { forceSelect: true });
  const halfCount = getSelectedUvTris(sphereSession).length;
  assert.equal(halfCount, Math.round(sphereSession.triCount / 2));

  const uvArr = sphere.geometry.attributes.uv.array;
  const idx = sphere.geometry.index.array;
  const ia = idx[12 * 3];
  const ib = idx[12 * 3 + 1];
  const ic = idx[12 * 3 + 2];
  const uNew = (uvArr[ia * 2] + uvArr[ib * 2] + uvArr[ic * 2]) / 3;
  const vNew = (uvArr[ia * 2 + 1] + uvArr[ib * 2 + 1] + uvArr[ic * 2 + 1]) / 3;
  const pxAfter = samplePixelAtUV(sphereSession.tex, uNew, vNew);
  assert.ok(pxAfter[0] > 180 && pxAfter[1] < 90, `Se esperaba rojo re-horneado, resultó ${pxAfter}`);
});

test('Editor UV modo triángulos independientes aísla cada pieza, mueve pintura con carryPaint y limpia origen', () => {
  const box = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0x3b82f6 }));
  const session = createUvEditSession(box, 'triangle', { defaultRes: 128 });
  assert.ok(session);
  assert.equal(session.triCount, 12);
  assert.equal(session.islandTris.length, 12);
  assert.equal(box.material.color.getHex(), 0xffffff);

  autoRepackUvSession(session, { preservePaint: false });

  toggleUvSelection(session, 0, { forceSelect: true });
  assert.equal(getSelectedUvTris(session).length, 1);

  const uvArr = box.geometry.attributes.uv.array;
  const tri1BeforeU = uvArr[box.geometry.index.array[3] * 2];
  const beforeBounds = getSelectedUvBounds(session);
  assert.ok(beforeBounds);

  const paintedAt = paintTriangleCenter(box, session.tex, 0, [20, 220, 40, 255]);
  session.tex.userData.basePixels.set(session.tex.mipmaps[0].data);

  const snap = beginUvTransformSnapshot(session);
  assert.ok(snap);
  const deltaU = beforeBounds.centerU < 0.5 ? 0.25 : -0.25;
  applyUvTransformFromSnapshot(session, snap, {
    du: deltaU,
    dv: 0,
    scaleX: 0.9,
    scaleY: 0.9,
    angle: 0,
    carryPaint: true,
    previewOnly: false,
  });

  const tri1AfterU = uvArr[box.geometry.index.array[3] * 2];
  assert.ok(Math.abs(tri1AfterU - tri1BeforeU) < 1e-6);

  const afterBounds = getSelectedUvBounds(session);
  assert.ok(Math.abs(afterBounds.centerU - (beforeBounds.centerU + deltaU)) < 1e-4);
  const idx0a = box.geometry.index.array[0];
  const idx0b = box.geometry.index.array[1];
  const idx0c = box.geometry.index.array[2];
  const movedU = (uvArr[idx0a * 2] + uvArr[idx0b * 2] + uvArr[idx0c * 2]) / 3;
  const movedV = (uvArr[idx0a * 2 + 1] + uvArr[idx0b * 2 + 1] + uvArr[idx0c * 2 + 1]) / 3;
  const movedPx = samplePixelAtUV(session.tex, movedU, movedV);
  assert.ok(movedPx[1] > 160 && movedPx[0] < 100, `Pintura trasladada esperada verde, fue ${movedPx}`);

  const vacatedPx = samplePixelAtUV(session.tex, paintedAt.u, paintedAt.v);
  assert.ok(vacatedPx[2] > 190 && vacatedPx[1] < 180, `Origen vaciado esperado azul fondo, fue ${vacatedPx}`);

  selectAllUvs(session);
  assert.equal(getSelectedUvTris(session).length, 12);
  clearUvSelection(session);
  assert.equal(getSelectedUvTris(session).length, 0);
  toggleUvSelection(session, 2, { forceSelect: true });
  invertUvSelection(session);
  assert.equal(getSelectedUvTris(session).length, 11);
  assert.equal(hitTestUvPoint(session, afterBounds.centerU, afterBounds.centerV) >= 0, true);
});

test('Auto-reubicación conserva pintura o limpia textura nueva y soporta Cancelar + Undo/Redo en HistoryManager', () => {
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xe11d48 }));
  const origGeoPosCount = mesh.geometry.attributes.position.count;

  const canceledSession = createUvEditSession(mesh, 'island', { defaultRes: 64 });
  assert.ok(canceledSession);
  assert.ok(mesh.material.map);
  assert.equal(mesh.material.color.getHex(), 0xffffff);
  restoreUvSessionBeforeState(canceledSession);
  assert.equal(mesh.material.map, null);
  assert.equal(mesh.material.color.getHex(), 0xe11d48);
  assert.equal(mesh.geometry.attributes.position.count, origGeoPosCount);

  const session = createUvEditSession(mesh, 'island', { defaultRes: 64 });
  paintTriangleCenter(mesh, session.tex, 0, [250, 230, 30, 255]);
  autoRepackUvSession(session, { preservePaint: false });

  const td = getPaintTriData(mesh, 64, 64, true);
  assert.ok(td);
  const uvArr = mesh.geometry.attributes.uv.array;
  const idx = mesh.geometry.index.array;
  const u0 = (uvArr[idx[0] * 2] + uvArr[idx[1] * 2] + uvArr[idx[2] * 2]) / 3;
  const v0 = (uvArr[idx[0] * 2 + 1] + uvArr[idx[1] * 2 + 1] + uvArr[idx[2] * 2 + 1]) / 3;
  const cleanPx = samplePixelAtUV(session.tex, u0, v0);
  assert.ok(cleanPx[0] > 180 && cleanPx[1] < 80, `Esperado fondo limpio del material, fue ${cleanPx}`);

  const cmd = buildUvEditHistoryCommand(session);
  assert.equal(cmd.type, 'uvEdit');

  let restoredCalls = 0;
  const hm = new HistoryManager();
  hm.setHooks({
    onUvEditRestored: () => { restoredCalls += 1; },
  });
  hm.push(cmd);

  assert.ok(hm.undo());
  assert.equal(mesh.material.map, null);
  assert.equal(mesh.material.color.getHex(), 0xe11d48);
  assert.equal(restoredCalls, 1);

  assert.ok(hm.redo());
  assert.ok(mesh.material.map);
  assert.equal(mesh.material.color.getHex(), 0xffffff);
  assert.equal(restoredCalls, 2);
});

test('Auto-reubicación UV conserva pintura sin duplicar caras ni deformar proporciones ni romper vértices compartidos', () => {
  // 1. Cubo en modo triángulos: pintar triángulos específicos, reubicar y verificar separación y colores exactos
  const box = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff }));
  box.material.map = makeSolidTexture(256, 256, [245, 245, 245, 255], 'BoxAutoKeep');
  const boxSession = createUvEditSession(box, 'triangle', { defaultRes: 256 });
  assert.ok(boxSession);
  autoRepackUvSession(boxSession, { preservePaint: false });

  paintTriangleCenter(box, boxSession.tex, 0, [240, 20, 20, 255]); // cara 0 roja
  paintTriangleCenter(box, boxSession.tex, 4, [20, 60, 240, 255]); // cara 4 azul

  const okBox = autoRepackUvSession(boxSession, { preservePaint: true });
  assert.equal(okBox, true);
  assert.equal(hasOverlappingOrMissingUVs(box.geometry), false);

  const bUv = box.geometry.attributes.uv.array;
  const bIdx = box.geometry.index ? box.geometry.index.array : null;
  const sampleTri = (t) => {
    const t3 = t * 3;
    const ia = bIdx ? bIdx[t3] : t3;
    const ib = bIdx ? bIdx[t3 + 1] : t3 + 1;
    const ic = bIdx ? bIdx[t3 + 2] : t3 + 2;
    const u = (bUv[ia * 2] + bUv[ib * 2] + bUv[ic * 2]) / 3;
    const v = (bUv[ia * 2 + 1] + bUv[ib * 2 + 1] + bUv[ic * 2 + 1]) / 3;
    return samplePixelAtUV(boxSession.tex, u, v);
  };

  const px0 = sampleTri(0);
  const px1 = sampleTri(1);
  const px4 = sampleTri(4);
  const px8 = sampleTri(8);
  assert.ok(px0[0] > 190 && px0[2] < 80, `Triángulo 0 debe conservar rojo, resultó ${px0}`);
  assert.ok(px4[2] > 190 && px4[0] < 80, `Triángulo 4 debe conservar azul, resultó ${px4}`);
  assert.ok(px1[0] > 210 && px1[1] > 210 && px1[2] > 210, `Triángulo 1 sin pintar no debe duplicar pintura, resultó ${px1}`);
  assert.ok(px8[0] > 210 && px8[1] > 210 && px8[2] > 210, `Triángulo 8 sin pintar no debe duplicar pintura, resultó ${px8}`);

  // 2. Malla con vértices compartidos entre unidades + isla alargada 5:1 + fondo uv-only
  const customGeo = new box.geometry.constructor(1, 1, 1);
  // 2 triángulos que comparten el vértice 2 en el índice pero están en unidades separadas
  customGeo.setAttribute('position', new Float32Array([
    0, 0, 0,
    5, 0, 0,
    5, 1, 0,
    0, 1, 0,
    6, 0, 0,
    7, 0, 0,
    7, 1, 0,
  ]), 3);
  customGeo.setAttribute('normal', new Float32Array(21).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0)), 3);
  // Isla 0: rectángulo ancho 5:1 (u in [0.05..0.55], v in [0.10..0.20]); Isla 1 comparte vértice 2 (o está separada)
  customGeo.setAttribute('uv', new Float32Array([
    0.05, 0.10,
    0.55, 0.10,
    0.55, 0.20,
    0.05, 0.20,
    0.70, 0.60,
    0.85, 0.60,
    0.85, 0.75,
  ]), 2);
  customGeo.setIndex([0, 1, 2, 0, 2, 3, 2, 4, 5, 2, 5, 6]);

  const sharedMesh = new Mesh(customGeo, new StandardMaterial({ color: 0xffffff }));
  const tex2 = makeSolidTexture(256, 256, [30, 220, 60, 255], 'SharedUv');
  tex2.userData.backgroundMode = 'uv-only';
  // Limpiar todo y pintar solo zona isla 0 verde, isla 1 gris oscuro
  const d2 = tex2.mipmaps[0].data;
  for (let py = 0; py < 256; py++) {
    const v = (py + 0.5) / 256;
    for (let px = 0; px < 256; px++) {
      const u = (px + 0.5) / 256;
      const o = (py * 256 + px) * 4;
      if (u >= 0.03 && u <= 0.58 && v >= 0.08 && v <= 0.22) {
        d2[o] = 30; d2[o + 1] = 220; d2[o + 2] = 60; d2[o + 3] = 255;
      } else if (u >= 0.52 && u <= 0.88 && v >= 0.18 && v <= 0.78) {
        d2[o] = 45; d2[o + 1] = 50; d2[o + 2] = 60; d2[o + 3] = 255;
      } else {
        d2[o] = 0; d2[o + 1] = 0; d2[o + 2] = 0; d2[o + 3] = 0;
      }
    }
  }
  tex2.userData.basePixels = new Uint8Array(d2);
  sharedMesh.material.map = tex2;

  const sharedSession = createUvEditSession(sharedMesh, 'island', { defaultRes: 256 });
  assert.ok(sharedSession);
  // Forzar dos unidades que comparten el vértice 2 en islandTris para validar splitSharedVerticesAcrossUnits
  sharedSession.islandTris = [[0, 1], [2, 3]];
  sharedSession.triIsland.set([0, 0, 1, 1]);

  assert.equal(autoRepackUvSession(sharedSession, { preservePaint: true }), true);
  assert.equal(hasOverlappingOrMissingUVs(sharedMesh.geometry), false);

  const uvS = sharedMesh.geometry.attributes.uv.array;
  const idxS = sharedMesh.geometry.index.array;
  const boundsForUnit = (tris) => {
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const t of tris) {
      for (let k = 0; k < 3; k++) {
        const vi = idxS[t * 3 + k];
        const u = uvS[vi * 2], v = uvS[vi * 2 + 1];
        minU = Math.min(minU, u); maxU = Math.max(maxU, u);
        minV = Math.min(minV, v); maxV = Math.max(maxV, v);
      }
    }
    return { minU, maxU, minV, maxV, w: maxU - minU, h: maxV - minV };
  };

  const b0 = boundsForUnit([0, 1]);
  const b1 = boundsForUnit([2, 3]);
  const asp0 = Math.max(b0.w, b0.h) / Math.max(1e-5, Math.min(b0.w, b0.h));
  assert.ok(Math.abs(asp0 - 5.0) < 0.15, `La relación de aspecto 5:1 debe conservarse exacta, resultó ${asp0}`);

  const sepPx = Math.max(b0.minU - b1.maxU, b1.minU - b0.maxU, b0.minV - b1.maxV, b1.minV - b0.maxV) * 256;
  assert.ok(sepPx >= 12, `Separación entre islas debe ser >= 12px para no sangrar, resultó ${sepPx}`);

  // Verificar uv-only: esquina exterior debe mantenerse transparente tras repack limpio
  autoRepackUvSession(sharedSession, { preservePaint: false });
  const cornerAlpha = sharedSession.tex.mipmaps[0].data[3];
  assert.equal(cornerAlpha, 0, 'El borde exterior en modo uv-only debe permanecer transparente tras Auto-UV');
});

test('createUvEditSession normaliza texturas con flipY=true sin invertir verticalmente', () => {
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff }));
  const W = 64, H = 64;
  const raw = new Uint8Array(W * H * 4);
  // Con flipY=true en Texture, fila y=0 de mipmaps está arriba (corresponde a v alta tras readTextureRgbaBytes)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      if (y < H / 2) {
        raw[o] = 240; raw[o + 1] = 20; raw[o + 2] = 20; raw[o + 3] = 255; // mitad superior roja
      } else {
        raw[o] = 20; raw[o + 1] = 40; raw[o + 2] = 240; raw[o + 3] = 255; // mitad inferior azul
      }
    }
  }
  const tex = new Texture(null, {
    mipmaps: [{ data: raw, width: W, height: H }],
    width: W,
    height: H,
    flipY: true,
    wrapS: 'repeat',
    wrapT: 'repeat',
  });
  mesh.material.map = tex;

  const session = createUvEditSession(mesh, 'island', { defaultRes: 64 });
  assert.ok(session);
  assert.equal(session.tex.flipY, false);
  // v = 0.85 (cerca de arriba en espacio UV bottom-up) debe ser rojo
  const topPx = samplePixelAtUV(session.tex, 0.5, 0.85);
  const botPx = samplePixelAtUV(session.tex, 0.5, 0.15);
  assert.ok(topPx[0] > 180 && topPx[2] < 80, `Parte superior UV debe ser roja, resultó ${topPx}`);
  assert.ok(botPx[2] > 180 && botPx[0] < 80, `Parte inferior UV debe ser azul, resultó ${botPx}`);
});
