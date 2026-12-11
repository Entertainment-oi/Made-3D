import test from 'node:test';
import assert from 'node:assert/strict';
import * as MadeCore from '../made3d.module.js';
import {
  BoxGeometry,
  SphereGeometry,
  CylinderGeometry,
  PyramidGeometry,
  StandardMaterial,
  Texture,
  Object3D,
  Mesh,
  PerspectiveCamera,
  Scene,
  HistoryManager,
} from '../made3d.module.js';
import { EditableMesh, setMeshSubsurf } from '../src/modules/modeling.js';
import {
  SkinnedMesh,
  Bone,
  Skeleton,
} from '../src/modules/rigging.js';
import {
  Painter,
  PAINT_TOOLS,
  PAINT_BRUSH_PRESETS,
  PAINT_SYMMETRIES,
  PAINT_MODES,
  PAINT_RESOLUTIONS,
  hasOverlappingOrMissingUVs,
  unwrapBoxAtlas,
  unwrapSmartAtlas,
  packSharedFolderUvAtlas,
  syncNewMeshesIntoSharedAtlas,
  rgbToHex,
  rgbToHsv,
  hsvToRgb,
  hexToHsv,
  hsvToHex,
} from '../src/modules/paint.js';
import { getPaintTriData } from '../src/paint/uvAtlas.js';

function createFrontCamera() {
  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(0, 0, 4);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return cam;
}

function readTexelAtUV(tex, uv) {
  const mip = tex.mipmaps[0];
  const u = ((uv.x % 1) + 1) % 1;
  const v = ((uv.y % 1) + 1) % 1;
  const x = Math.max(0, Math.min(mip.width - 1, Math.floor(u * mip.width)));
  const y = Math.max(0, Math.min(mip.height - 1, Math.floor(v * mip.height)));
  const o = (y * mip.width + x) * 4;
  return [mip.data[o], mip.data[o + 1], mip.data[o + 2], mip.data[o + 3]];
}

test('Painter queda fuera del bundle core y se carga de forma perezosa mediante loadPaint()', async () => {
  assert.equal('Painter' in MadeCore, false);
  assert.equal(MadeCore.AVAILABLE_MODULES.includes('paint'), true);
  const mod = await MadeCore.loadPaint();
  assert.equal(mod.Painter, Painter);
  assert.ok(PAINT_TOOLS.includes('brush'));
  assert.ok(PAINT_TOOLS.includes('picker'));
  assert.ok(PAINT_SYMMETRIES.includes('x'));
  assert.ok(PAINT_MODES.includes('texture'));
  assert.ok(PAINT_MODES.includes('vertex'));
  assert.ok(PAINT_RESOLUTIONS.includes(512));
});

test('hasOverlappingOrMissingUVs y unwrapBoxAtlas corrigen BoxGeometry/CylinderGeometry sin alterar SphereGeometry', () => {
  const boxGeo = new BoxGeometry(2, 2, 2);
  assert.equal(hasOverlappingOrMissingUVs(boxGeo), true);
  unwrapBoxAtlas(boxGeo);
  assert.equal(hasOverlappingOrMissingUVs(boxGeo), false);

  const cylGeo = new CylinderGeometry(1, 1, 2, 16);
  assert.equal(hasOverlappingOrMissingUVs(cylGeo), true);
  unwrapBoxAtlas(cylGeo);
  assert.equal(hasOverlappingOrMissingUVs(cylGeo), false);

  const sphereGeo = new SphereGeometry(1, 16, 12);
  assert.equal(hasOverlappingOrMissingUVs(sphereGeo), false);
});

test('Trazo de pincel en modo textura hornea el color base del material y pinta texels exactamente en el punto de impacto', () => {
  const scene = new Scene();
  const cam = createFrontCamera();
  const mat = new StandardMaterial({ color: 0x3b82f6 });
  const mesh = new Mesh(new BoxGeometry(1.6, 1.6, 1.6), mat);
  scene.add(mesh);
  mesh.updateMatrixWorld(true);

  const painter = new Painter({
    tool: 'brush',
    color: '#ef4444',
    radius: 0.35,
    strength: 1.0,
    hardness: 0.9,
    resolution: 512,
  });

  const hit = painter.pickSurface(cam, 0, 0, [mesh]);
  assert.ok(hit && hit.uv);

  const started = painter.beginStroke(mesh, hit, cam, { scene });
  assert.equal(started, true);
  const res = painter.commitStroke();
  assert.ok(res && res.diff);
  assert.equal(res.diff.mode, 'texture');
  assert.ok(res.diff.indices.length > 10);

  // Material base baked into texture & color reset to white to avoid dark tint multiplication
  assert.equal(mesh.material.color.getHex(), 0xffffff);
  assert.ok(mesh.material.map?.userData?.isPaintTexture);
  assert.equal(mesh.material.map.flipY, false);

  const afterHit = painter.pickSurface(cam, 0, 0, [mesh]);
  assert.ok(afterHit && afterHit.uv);
  const painted = readTexelAtUV(mesh.material.map, afterHit.uv);
  assert.ok(painted[0] > 210 && painted[1] < 95 && painted[2] < 95, `Se esperaba rojo, obtenido ${painted}`);

  // Un píxel en una cara lateral fuera del radio mantiene el azul base horneado (#3b82f6 = 59, 130, 246)
  const sideHit = painter.pickSurface(cam, 0.35, 0.35, [mesh]);
  assert.ok(sideHit);
  const untouched = readTexelAtUV(mesh.material.map, sideHit.uv);
  assert.ok(untouched[2] > 200 && untouched[0] < 90, `Se esperaba azul base, obtenido ${untouched}`);
});

test('Herramientas airbrush, eraser, smudge, blur, fill y picker funcionan en modo textura', () => {
  const scene = new Scene();
  const cam = createFrontCamera();
  const mesh = new Mesh(new SphereGeometry(1, 24, 18), new StandardMaterial({ color: 0xe2e8f0 }));
  scene.add(mesh);
  mesh.updateMatrixWorld(true);

  const painter = new Painter({
    tool: 'brush',
    color: '#22c55e',
    radius: 0.4,
    strength: 1.0,
    hardness: 0.9,
    resolution: 512,
  });

  const hitCenter = painter.pickSurface(cam, 0, 0, [mesh]);
  assert.ok(hitCenter);
  painter.beginStroke(mesh, hitCenter, cam, { scene });
  painter.commitStroke();

  // Gotero lee el verde pintado
  painter.tool = 'picker';
  let pickedHex = null;
  painter.beginStroke(mesh, hitCenter, cam, {
    scene,
    onColorPick: (hex) => { pickedHex = hex; },
  });
  assert.ok(pickedHex);
  assert.equal(pickedHex, painter.color);
  const greenVal = parseInt(pickedHex.slice(3, 5), 16);
  const redVal = parseInt(pickedHex.slice(1, 3), 16);
  assert.ok(greenVal > 180 && redVal < 60, `Gotero leyó ${pickedHex}`);

  // Borrador restaura hacia el color base
  painter.tool = 'eraser';
  painter.beginStroke(mesh, hitCenter, cam, { scene });
  const eraseRes = painter.commitStroke();
  assert.ok(eraseRes && eraseRes.diff.indices.length > 0);
  const afterErase = readTexelAtUV(mesh.material.map, hitCenter.uv);
  assert.ok(afterErase[0] > 200 && afterErase[1] > 200 && afterErase[2] > 200, `Después de borrar: ${afterErase}`);

  // Spray, Mezclar y Difuminar modifican píxeles sin error
  for (const tool of ['airbrush', 'smudge', 'blur']) {
    painter.tool = tool;
    painter.setColor('#a855f7');
    assert.equal(painter.beginStroke(mesh, hitCenter, cam, { scene }), true);
    painter.stepStroke(cam, 0.08, 0.05);
    painter.commitStroke();
  }

  // Relleno de cubeta acotado
  painter.tool = 'fill';
  painter.setColor('#f59e0b');
  painter.beginStroke(mesh, hitCenter, cam, { scene });
  const fillRes = painter.commitStroke();
  assert.ok(fillRes && fillRes.diff.indices.length > 100);
});

test('Simetría en eje X pinta simultáneamente ambos lados de la esfera', () => {
  const scene = new Scene();
  const cam = createFrontCamera();
  const mesh = new Mesh(new SphereGeometry(1, 24, 18), new StandardMaterial({ color: 0xffffff }));
  scene.add(mesh);
  mesh.updateMatrixWorld(true);

  const painter = new Painter({
    tool: 'brush',
    color: '#ef4444',
    radius: 0.35,
    strength: 1.0,
    hardness: 0.9,
    symmetry: 'x',
    resolution: 512,
  });

  const rightHit = painter.pickSurface(cam, 0.25, 0, [mesh]);
  const leftHit = painter.pickSurface(cam, -0.25, 0, [mesh]);
  assert.ok(rightHit && leftHit);

  painter.beginStroke(mesh, rightHit, cam, { scene });
  painter.commitStroke();

  const rightPx = readTexelAtUV(mesh.material.map, rightHit.uv);
  const leftPx = readTexelAtUV(mesh.material.map, leftHit.uv);
  assert.ok(rightPx[0] > 200 && rightPx[1] < 90, `Lado derecho esperado rojo, obtenido ${rightPx}`);
  assert.ok(leftPx[0] > 200 && leftPx[1] < 90, `Lado simétrico izquierdo esperado rojo, obtenido ${leftPx}`);
});

test('Modo Vértices, fillAll, clearPaint, SkinnedMesh y HistoryManager undo/redo', () => {
  const scene = new Scene();
  const cam = createFrontCamera();
  const geo = new SphereGeometry(1, 20, 16);
  const root = new Bone('Root');
  const skel = new Skeleton([root]);
  const skinned = new SkinnedMesh(geo, new StandardMaterial({ color: 0x94a3b8 }));
  skinned.add(root);
  skinned.bind(skel);
  scene.add(skinned);
  skinned.updateMatrixWorld(true);

  const history = new HistoryManager();
  history.registerHandlers({ Painter });

  // 1) Pintura por vértices + Undo/Redo
  const painter = new Painter({
    paintMode: 'vertex',
    tool: 'brush',
    color: '#3b82f6',
    radius: 0.6,
    strength: 1.0,
    hardness: 0.9,
  });

  const hit = painter.pickSurface(cam, 0, 0, [skinned]);
  assert.ok(hit);
  painter.beginStroke(skinned, hit, cam, { scene });
  const vRes = painter.commitStroke();
  assert.ok(vRes && vRes.diff.mode === 'vertex');
  assert.ok(skinned.geometry.attributes.color);

  const colArr = skinned.geometry.attributes.color.array;
  const idx = vRes.diff.indices[0];
  const paintedHex = rgbToHex(colArr[idx * 4] * 255, colArr[idx * 4 + 1] * 255, colArr[idx * 4 + 2] * 255);
  assert.notEqual(paintedHex, '#94a3b8');

  history.push({
    type: 'paint',
    label: 'Pintar vértices',
    mesh: vRes.mesh,
    geometry: vRes.geometry,
    diff: vRes.diff,
  });

  assert.ok(history.undo());
  const undoneHex = rgbToHex(colArr[idx * 4] * 255, colArr[idx * 4 + 1] * 255, colArr[idx * 4 + 2] * 255);
  assert.equal(undoneHex, '#94a3b8');

  assert.ok(history.redo());
  const redoneHex = rgbToHex(colArr[idx * 4] * 255, colArr[idx * 4 + 1] * 255, colArr[idx * 4 + 2] * 255);
  assert.equal(redoneHex, paintedHex);

  // 2) Modo textura fillAll, resizePaintTexture y clearPaint en SkinnedMesh con color base del material
  const skelTexGeo = new SphereGeometry(1, 20, 16);
  const skinnedTex = new SkinnedMesh(skelTexGeo, new StandardMaterial({ color: 0x94a3b8 }));
  const rootTex = new Bone('RootTex');
  const skelTex = new Skeleton([rootTex]);
  skinnedTex.add(rootTex);
  skinnedTex.bind(skelTex);
  scene.add(skinnedTex);
  skinnedTex.updateMatrixWorld(true);

  painter.paintMode = 'texture';
  painter.resolution = 512;
  const fillRes = painter.fillAll(skinnedTex, '#22c55e', scene);
  assert.ok(fillRes && fillRes.diff.mode === 'texture');
  assert.equal(fillRes.texture.mipmaps[0].data[1], 197);

  history.push({
    type: 'paint',
    label: 'Relleno total',
    mesh: fillRes.mesh,
    geometry: fillRes.geometry,
    texture: fillRes.texture,
    diff: fillRes.diff,
  });

  const clearRes = painter.clearPaint(skinnedTex, scene);
  assert.ok(clearRes);
  assert.equal(clearRes.texture.mipmaps[0].data[0], 148); // #94a3b8 -> R=148

  const resized = Painter.resizePaintTexture(skinnedTex, 1024, scene);
  assert.ok(resized && resized.mipmaps[0].width === 1024 && resized.mipmaps[0].height === 1024);
});

test('previewHoverAtCenter muestra el pincel al instante y resizePaintTexture interpola suavemente', () => {
  const scene = new Scene();
  const cam = createFrontCamera();
  const mesh = new Mesh(new BoxGeometry(1.6, 1.6, 1.6), new StandardMaterial({ color: 0xe2e8f0 }));
  scene.add(mesh);
  mesh.updateMatrixWorld(true);

  const painter = new Painter({
    tool: 'brush',
    color: '#2563eb',
    radius: 0.3,
    strength: 1.0,
    hardness: 0.6,
    resolution: 512,
  });

  // 1) Vista previa inmediata del pincel en el centro del modelo
  const initialHover = painter.previewHoverAtCenter(cam, [mesh]);
  assert.ok(initialHover && initialHover.mesh === mesh && painter.hover === initialHover);

  // 2) Trazo largo interpolado suavemente sin huecos entre puntos separados
  painter.beginStroke(mesh, initialHover, cam, { scene });
  const endHit = painter.stepStroke(cam, 0.22, 0.08);
  assert.ok(endHit);
  const res = painter.commitStroke();
  assert.ok(res && res.diff && res.diff.indices.length > 50);

  const midHit = painter.pickSurface(cam, 0.11, 0.04, [mesh]);
  assert.ok(midHit && midHit.uv);
  const midPx = readTexelAtUV(mesh.material.map, midHit.uv);
  assert.ok(midPx[2] > 180 && midPx[0] < 120, `Se esperaba azul continuo a mitad del trazo, obtenido ${midPx}`);

  // 3) Reescalado bilineal mantiene dimensiones y rango cromático válido
  const upscaled = Painter.resizePaintTexture(mesh, 1024, scene);
  assert.ok(upscaled && upscaled.mipmaps[0].width === 1024 && upscaled.mipmaps[0].height === 1024);
  const upPx = readTexelAtUV(upscaled, midHit.uv);
  assert.ok(upPx[2] > 170, `Textura reescalada conserva el color pintado, obtenido ${upPx}`);
});

test('Región sucia parcial (_dirtyRect), mipmaps diferidos y aceleración espacial 3D en malla densa', () => {
  const scene = new Scene();
  const cam = createFrontCamera();
  // Esfera densa (32x24 -> >1400 triángulos) para activar la cuadrícula espacial 3D
  const mesh = new Mesh(new SphereGeometry(1, 32, 24), new StandardMaterial({ color: 0xf1f5f9 }));
  scene.add(mesh);
  mesh.updateMatrixWorld(true);

  const painter = new Painter({
    tool: 'brush',
    color: '#ec4899',
    radius: 0.25,
    strength: 1.0,
    hardness: 0.8,
    isMobile: true,
  });
  assert.equal(painter.resolution, 512);

  const hit = painter.pickSurface(cam, 0, 0, [mesh]);
  assert.ok(hit && hit.uv && hit.faceIndex >= 0);

  const started = painter.beginStroke(mesh, hit, cam, { scene });
  assert.equal(started, true);

  const tex = mesh.material.map;
  assert.ok(tex._dirtyRect, 'Debe registrar un rectángulo sucio parcial tras el primer dab');
  assert.equal(tex._deferMipmaps, true, 'Debe diferir mipmaps durante el trazo activo');
  assert.ok(
    tex._dirtyRect.maxX - tex._dirtyRect.minX < 256,
    'El área sucia debe estar acotada alrededor del pincel y no cubrir toda la textura'
  );

  const prevRect = { ...tex._dirtyRect };
  const stepHit = painter.stepStroke(cam, 0.15, 0.08);
  assert.ok(stepHit && stepHit.uv);
  assert.ok(
    tex._dirtyRect.minX <= prevRect.minX && tex._dirtyRect.maxX >= prevRect.maxX,
    'Los dabs consecutivos amplían el rectángulo sucio acumulado'
  );

  const res = painter.commitStroke();
  assert.ok(res && res.diff && res.diff.indices.length > 20);
  assert.equal(tex._deferMipmaps, false, 'commitStroke debe restaurar la generación normal de mipmaps');
  assert.equal(tex._dirtyRect, null, 'commitStroke debe limpiar _dirtyRect tras disparar actualización completa');

  const endPx = readTexelAtUV(tex, stepHit.uv);
  assert.ok(endPx[0] > 200 && endPx[2] > 120, `Se esperaba rosa en el punto final, obtenido ${endPx}`);
});

test('Todos los tipos de pincel (PAINT_BRUSH_PRESETS) pintan con geometrías distintas y conversiones HSV precisas', () => {
  assert.ok(PAINT_BRUSH_PRESETS.includes('round'));
  assert.ok(PAINT_BRUSH_PRESETS.includes('hard'));
  assert.ok(PAINT_BRUSH_PRESETS.includes('soft'));
  assert.ok(PAINT_BRUSH_PRESETS.includes('chisel'));
  assert.ok(PAINT_BRUSH_PRESETS.includes('stipple'));
  assert.ok(PAINT_BRUSH_PRESETS.includes('splatter'));
  assert.ok(PAINT_BRUSH_PRESETS.includes('pixel'));
  assert.ok(PAINT_BRUSH_PRESETS.includes('rake'));

  // HSV round-trip
  for (const hex of ['#ef4444', '#22c55e', '#3b82f6', '#f59e0b', '#ffffff', '#000000', '#7c3aed']) {
    const hsv = hexToHsv(hex);
    const out = hsvToHex(hsv.h, hsv.s, hsv.v);
    assert.equal(out, hex, `HSV round-trip falló para ${hex}: ${out}`);
  }
  const [r, g, b] = hsvToRgb(240, 1, 1);
  assert.deepEqual([r, g, b], [0, 0, 255]);
  assert.equal(Math.round(rgbToHsv(0, 0, 255).h), 240);

  const scene = new Scene();
  const cam = createFrontCamera();
  const counts = {};

  for (const preset of PAINT_BRUSH_PRESETS) {
    const mesh = new Mesh(new BoxGeometry(1.6, 1.6, 1.6), new StandardMaterial({ color: 0xffffff }));
    scene.add(mesh);
    mesh.updateMatrixWorld(true);

    const painter = new Painter({
      tool: 'brush',
      brushPreset: preset,
      color: '#ef4444',
      radius: 0.35,
      strength: 1.0,
      hardness: 0.5,
      resolution: 512,
    });
    assert.equal(painter.brushPreset, preset);
    const hit = painter.pickSurface(cam, 0, 0, [mesh]);
    assert.ok(hit);
    assert.equal(painter.beginStroke(mesh, hit, cam, { scene }), true);
    painter.stepStroke(cam, 0.12, 0.05);
    const res = painter.commitStroke();
    assert.ok(res && res.diff && res.diff.indices.length > 10, `Preset ${preset} debe modificar texels`);
    counts[preset] = res.diff.indices.length;
  }

  // El pincel biselado / salpicadura / cerdas cubren menos área llena que el cuadrado píxel
  assert.ok(counts.pixel > counts.chisel, `pixel (${counts.pixel}) debe cubrir más que chisel (${counts.chisel})`);
  assert.ok(counts.hard > counts.splatter, `hard (${counts.hard}) debe cubrir más que splatter (${counts.splatter})`);

  // También funciona en modo vértices
  const vMesh = new Mesh(new SphereGeometry(1, 20, 16), new StandardMaterial({ color: 0xffffff }));
  scene.add(vMesh);
  vMesh.updateMatrixWorld(true);
  const vPainter = new Painter({ paintMode: 'vertex', tool: 'brush', brushPreset: 'rake', radius: 0.6, strength: 1 });
  const vHit = vPainter.pickSurface(cam, 0, 0, [vMesh]);
  assert.ok(vHit);
  vPainter.beginStroke(vMesh, vHit, cam, { scene });
  vPainter.stepStroke(cam, 0.15, 0.0);
  const vRes = vPainter.commitStroke();
  assert.ok(vRes && vRes.diff.indices.length > 0);
});

test('Segmentos cápsula continuos, buffer pool reutilizable en trazos consecutivos, cancelStroke y filtro suave', () => {
  const scene = new Scene();
  const cam = createFrontCamera();
  const mesh = new Mesh(new SphereGeometry(1, 32, 24), new StandardMaterial({ color: 0xffffff }));
  scene.add(mesh);
  mesh.updateMatrixWorld(true);

  const history = new HistoryManager();
  history.registerHandlers({ Painter });

  const painter = new Painter({
    tool: 'brush',
    brushPreset: 'round',
    color: '#ef4444',
    radius: 0.22,
    strength: 1.0,
    hardness: 0.75,
    isMobile: true,
  });

  // 1) Trazo rápido curvo por segmentos cápsula: todo punto intermedio recibe pigmento continuo sin huecos
  const startHit = painter.pickSurface(cam, -0.25, -0.1, [mesh]);
  assert.ok(startHit);
  assert.equal(painter.beginStroke(mesh, startHit, cam, { scene }), true);
  painter.stepStroke(cam, 0.0, 0.18);
  painter.stepStroke(cam, 0.25, -0.05);
  const res1 = painter.commitStroke();
  assert.ok(res1 && res1.diff && res1.diff.indices.length > 40);
  history.push({ type: 'paint', label: 'Trazo 1', mesh: res1.mesh, geometry: res1.geometry, texture: res1.texture, diff: res1.diff });

  for (const [nx, ny] of [[-0.12, 0.04], [0.0, 0.18], [0.12, 0.06]]) {
    const checkHit = painter.pickSurface(cam, nx, ny, [mesh]);
    assert.ok(checkHit && checkHit.uv);
    const px = readTexelAtUV(mesh.material.map, checkHit.uv);
    assert.ok(px[0] > 210 && px[1] < 100 && px[2] < 100, `Trazo continuo esperado rojo en (${nx},${ny}), obtenido ${px}`);
  }

  // 2) Segundo trazo con otro color reutilizando el pool de buffers + undo/redo exacto
  painter.setColor('#3b82f6');
  const h2 = painter.pickSurface(cam, 0.0, 0.18, [mesh]);
  assert.ok(h2);
  painter.beginStroke(mesh, h2, cam, { scene });
  painter.stepStroke(cam, 0.2, 0.2);
  const res2 = painter.commitStroke();
  assert.ok(res2 && res2.diff);
  history.push({ type: 'paint', label: 'Trazo 2', mesh: res2.mesh, geometry: res2.geometry, texture: res2.texture, diff: res2.diff });

  const bluePx = readTexelAtUV(mesh.material.map, h2.uv);
  assert.ok(bluePx[2] > 200 && bluePx[0] < 90, `Esperado azul antes de undo, obtenido ${bluePx}`);

  assert.ok(history.undo());
  const restoredRed = readTexelAtUV(mesh.material.map, h2.uv);
  assert.ok(restoredRed[0] > 210 && restoredRed[2] < 95, `Undo debe restaurar rojo previo, obtenido ${restoredRed}`);

  assert.ok(history.redo());
  const restoredBlue = readTexelAtUV(mesh.material.map, h2.uv);
  assert.ok(restoredBlue[2] > 200 && restoredBlue[0] < 90, `Redo debe restaurar azul, obtenido ${restoredBlue}`);

  // 3) cancelStroke revierte únicamente los texels modificados manteniendo trazos anteriores intactos
  painter.setColor('#22c55e');
  painter.beginStroke(mesh, h2, cam, { scene });
  painter.stepStroke(cam, -0.1, 0.15);
  assert.equal(painter.cancelStroke(), true);
  const afterCancel = readTexelAtUV(mesh.material.map, h2.uv);
  assert.ok(afterCancel[2] > 200 && afterCancel[0] < 90, `cancelStroke debe devolver el azul previo, obtenido ${afterCancel}`);

  // 4) Filtro adaptativo 1-Euro atenúa jitter a baja velocidad y sigue rápido a alta velocidad
  painter._smoothFilter = { x: 0, y: 0, t: 1000 };
  const slow = painter._filterStrokePoint(0.02, 0.02, 1100);
  assert.ok(slow.x > 0 && slow.x < 0.015, `A baja velocidad debe suavizar jitter: ${slow.x}`);
  painter._smoothFilter = { x: 0, y: 0, t: 1000 };
  const fast = painter._filterStrokePoint(0.5, 0.0, 1016);
  assert.ok(fast.x > 0.4, `A alta velocidad debe responder casi inmediato: ${fast.x}`);
});

test('Painter.exportUvTextureBlob respeta ancho y alto personalizados para el PNG', async () => {
  const mat = new StandardMaterial({ color: 0x3b82f6 });
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), mat);
  const createdCanvases = [];
  const noop = () => {};
  const makeFakeCtx = () => ({
    clearRect: noop,
    fillRect: noop,
    drawImage: noop,
    save: noop,
    restore: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    closePath: noop,
    fill: noop,
    stroke: noop,
    translate: noop,
    scale: noop,
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: noop,
  });

  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => {
      assert.equal(tag, 'canvas');
      const cv = {
        width: 0,
        height: 0,
        getContext: () => makeFakeCtx(),
        toBlob: (cb, mime) => cb({ type: mime, width: cv.width, height: cv.height, size: 123 }),
      };
      createdCanvases.push(cv);
      return cv;
    },
  };
  try {
    const blob = await Painter.exportUvTextureBlob(mesh, { width: 1920, height: 1080, includeWireframe: false });
    assert.ok(blob);
    assert.equal(blob.type, 'image/png');
    assert.equal(blob.width, 1920);
    assert.equal(blob.height, 1080);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('Cubo alisado (Catmull-Clark) se desenvuelve sin costuras del cubo original y dilata márgenes UV sin líneas ni cortes al pintar o rellenar', () => {
  const scene = new Scene();
  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(1.8, 1.4, 1.8);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();

  const cube = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xcccccc }));
  scene.add(cube);
  setMeshSubsurf(cube, { level: 2, smoothShading: true });
  cube.updateMatrixWorld(true);

  assert.equal(hasOverlappingOrMissingUVs(cube.geometry), true);

  const painter = new Painter({
    tool: 'brush',
    color: '#ef4444',
    radius: 0.45,
    strength: 1.0,
    hardness: 0.9,
    resolution: 256,
  });

  const cornerHit = painter.pickSurface(cam, 0, 0, [cube]);
  assert.ok(cornerHit);
  assert.equal(painter.beginStroke(cube, cornerHit, cam, { scene }), true);
  painter.commitStroke();

  assert.equal(hasOverlappingOrMissingUVs(cube.geometry), false);
  assert.equal(cube.geometry._customUnwrappedUvs, true);

  // Dilatación de márgenes (gutter): ningún texel dentro de 2px de borde rojo pintado queda en gris base (204,204,204)
  const w = 256;
  const h = 256;
  const data = cube.material.map.mipmaps[0].data;
  const td = getPaintTriData(cube, w, h, true);
  const owner = td.pixelTriOwner;
  let bleedRisk = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (owner[i] !== -1) continue;
      const o = i * 4;
      if (data[o] === 204 && data[o + 1] === 204 && data[o + 2] === 204) {
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const ni = (y + dy) * w + (x + dx);
            if (owner[ni] !== -1 && data[ni * 4] > 220 && data[ni * 4 + 1] < 100) {
              bleedRisk++;
            }
          }
        }
      }
    }
  }
  assert.equal(bleedRisk, 0, 'No deben quedar píxeles base sin dilatar junto al trazo en costuras UV');

  // Bote de pintura cruza la costura ecuatorial hacia ambos hemisferios en cubo alisado
  const cubeFill = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff }));
  scene.add(cubeFill);
  setMeshSubsurf(cubeFill, { level: 2, smoothShading: true });
  cubeFill.updateMatrixWorld(true);

  const fillPainter = new Painter({
    tool: 'fill',
    color: '#3b82f6',
    strength: 1.0,
    hardness: 0.5,
    resolution: 256,
  });
  const topHit = fillPainter.pickSurface(cam, 0, 0.2, [cubeFill]);
  assert.ok(topHit);
  fillPainter.beginStroke(cubeFill, topHit, cam, { scene });
  const fillRes = fillPainter.commitStroke();
  assert.ok(fillRes && fillRes.diff);

  const d2 = cubeFill.material.map.mipmaps[0].data;
  const td2 = getPaintTriData(cubeFill, 256, 256, true);
  let ownedTotal = 0;
  let ownedFilled = 0;
  for (let i = 0; i < 256 * 256; i++) {
    if (td2.pixelTriOwner[i] !== -1) {
      ownedTotal++;
      if (d2[i * 4 + 2] > 200 && d2[i * 4] < 100) ownedFilled++;
    }
  }
  assert.equal(ownedFilled, ownedTotal, 'El relleno debe cruzar la costura ecuatorial y cubrir ambos hemisferios');

  // unwrapSmartAtlas también desenvuelve pirámides y cubos extruidos sin solapamientos
  const pyr = new PyramidGeometry(1.2, 1.2, 1.2);
  assert.equal(hasOverlappingOrMissingUVs(pyr), true);
  assert.equal(unwrapSmartAtlas(pyr), true);
  assert.equal(hasOverlappingOrMissingUVs(pyr), false);

  const emExt = EditableMesh.fromGeometry(new BoxGeometry(1, 1, 1));
  emExt.extrudeSelection('face', new Set([0]), 0.6);
  const extGeo = emExt.toGeometry();
  assert.equal(hasOverlappingOrMissingUVs(extGeo), true);
  assert.equal(unwrapSmartAtlas(extGeo), true);
  assert.equal(hasOverlappingOrMissingUVs(extGeo), false);
});

test('ensurePaintTexture soporta ancho×alto personalizado, modo uv-only transparente vs solid, fillAll y clearPaint', () => {
  const scene = new Scene();
  const cube = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0x3b82f6 }));
  scene.add(cube);
  setMeshSubsurf(cube, { level: 2, smoothShading: true });
  cube.updateMatrixWorld(true);

  // 1) Modo uv-only con dimensiones rectangulares 512×256: desenrolla UVs primero y deja transparente fuera de UVs
  const texUvOnly = Painter.ensurePaintTexture(cube, {
    width: 512,
    height: 256,
    backgroundMode: 'uv-only',
    scene,
  });
  assert.ok(texUvOnly && texUvOnly.mipmaps?.[0]?.data);
  assert.equal(texUvOnly.mipmaps[0].width, 512);
  assert.equal(texUvOnly.mipmaps[0].height, 256);
  assert.equal(texUvOnly.userData.backgroundMode, 'uv-only');
  assert.equal(hasOverlappingOrMissingUVs(cube.geometry), false);

  const td = getPaintTriData(cube, 512, 256, true);
  const data = texUvOnly.mipmaps[0].data;
  let insideOpaque = 0;
  let outsideTransparent = 0;
  let outsideOpaqueLeak = 0;
  for (let i = 0; i < 512 * 256; i++) {
    const o = i * 4;
    const isOwned = td.pixelTriOwner[i] !== -1;
    const isGutter = td.gutterSource && td.gutterSource[i] >= 0;
    if (isOwned) {
      if (data[o] === 59 && data[o + 1] === 130 && data[o + 2] === 246 && data[o + 3] === 255) {
        insideOpaque++;
      }
    } else if (!isGutter) {
      if (data[o + 3] === 0) outsideTransparent++;
      else outsideOpaqueLeak++;
    }
  }
  assert.ok(insideOpaque > 1000, 'Debe pintar el color base dentro de las UVs');
  assert.ok(outsideTransparent > 1000, 'Debe dejar transparente fuera de las UVs');
  assert.equal(outsideOpaqueLeak, 0, 'No debe rellenar píxeles fuera de UVs/gutter en modo uv-only');

  // fillAll en modo uv-only conserva el fondo transparente fuera de UVs
  const painter = new Painter({ color: '#ef4444' });
  const fillRes = painter.fillAll(cube, '#ef4444', scene);
  assert.ok(fillRes && fillRes.diff);
  let fillOutsideLeak = 0;
  for (let i = 0; i < 512 * 256; i++) {
    if (td.pixelTriOwner[i] === -1 && (!td.gutterSource || td.gutterSource[i] < 0)) {
      if (data[i * 4 + 3] !== 0) fillOutsideLeak++;
    }
  }
  assert.equal(fillOutsideLeak, 0, 'fillAll debe respetar la transparencia exterior en uv-only');

  // clearPaint restaura el azul base dentro de UVs y mantiene transparencia exterior
  const clearRes = painter.clearPaint(cube, scene);
  assert.ok(clearRes);
  let firstOwned = -1;
  for (let i = 0; i < 512 * 256; i++) {
    if (td.pixelTriOwner[i] !== -1) { firstOwned = i; break; }
  }
  assert.ok(firstOwned >= 0);
  assert.equal(data[firstOwned * 4], 59);
  assert.equal(data[firstOwned * 4 + 3], 255);

  // resizePaintTexture conserva modo uv-only y dimensiones rectangulares
  const resized = Painter.resizePaintTexture(cube, { width: 256, height: 128 }, scene);
  assert.equal(resized.mipmaps[0].width, 256);
  assert.equal(resized.mipmaps[0].height, 128);
  assert.equal(resized.userData.backgroundMode, 'uv-only');

  // 2) Modo solid rellena todo el lienzo con el color base
  const solidCube = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0x22c55e }));
  scene.add(solidCube);
  const texSolid = Painter.ensurePaintTexture(solidCube, {
    width: 128,
    height: 128,
    backgroundMode: 'solid',
    scene,
  });
  assert.equal(texSolid.userData.backgroundMode, 'solid');
  let transparentCount = 0;
  for (let i = 0; i < 128 * 128; i++) {
    if (texSolid.mipmaps[0].data[i * 4 + 3] !== 255) transparentCount++;
  }
  assert.equal(transparentCount, 0, 'Modo solid debe rellenar el 100% del fondo con alpha=255');
});

test('attachPainterEvents intercepta beforeBeginStroke antes de crear textura o iniciar trazo', () => {
  const scene = new Scene();
  const cam = createFrontCamera();
  const mesh = new Mesh(new BoxGeometry(1.6, 1.6, 1.6), new StandardMaterial({ color: 0xffffff }));
  scene.add(mesh);
  mesh.updateMatrixWorld(true);

  const listeners = new Map();
  const fakeEl = {
    clientWidth: 400,
    clientHeight: 400,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture: () => false,
  };

  const intercepted = [];
  const controls = { enabled: true };
  const painter = new Painter({ enabled: true, tool: 'brush', paintMode: 'texture' });
  painter.attach({
    domElement: fakeEl,
    getCamera: () => cam,
    getControls: () => controls,
    getScene: () => scene,
    getTargets: () => [mesh],
    beforeBeginStroke: (m) => {
      intercepted.push(m);
      return false;
    },
  });

  try {
    const pd = listeners.get('pointerdown');
    assert.ok(pd);
    pd({
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      clientX: 200,
      clientY: 200,
      target: fakeEl,
      preventDefault() {},
    });
    assert.deepEqual(intercepted, [mesh]);
    assert.equal(painter.isStroking, false);
    assert.equal(mesh.material.map, null);
    assert.equal(controls.enabled, true);
  } finally {
    painter.detach();
  }
});

test('pintura en modelo low-poly auto-genera atlas limpio y cubre aristas/costuras sin grietas', () => {
  const scene = new Scene();
  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(1.6, 1.1, 2.2);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();

  // Cubo low-poly (24 vértices, 12 triángulos) sin textura previa
  const mesh = new Mesh(new BoxGeometry(1.4, 1.4, 1.4), new StandardMaterial({ color: 0xe2e8f0 }));
  scene.add(mesh);
  mesh.updateMatrixWorld(true);

  const tex = Painter.ensurePaintTexture(mesh, {
    width: 128,
    height: 128,
    backgroundMode: 'solid',
    scene,
  });
  assert.ok(tex, 'Debe auto-crear textura sólida sin bloquear con modal');
  assert.equal(tex.userData.backgroundMode, 'solid');
  assert.equal(hasOverlappingOrMissingUVs(mesh), false, 'El atlas auto-generado no debe tener UVs superpuestas ni vacías');

  const painter = new Painter({
    enabled: true,
    paintMode: 'texture',
    tool: 'brush',
    color: '#ff2244',
    radius: 0.5,
    strength: 1.0,
    hardness: 0.9,
    opacity: 1,
    frontOnly: true,
  });

  // Pintar cerca de la arista/esquina visible entre caras +Z, +X y +Y
  const hit = painter.pickSurface(cam, 0.0, 0.0, [mesh]);
  assert.ok(hit, 'pickSurface debe impactar el cubo low-poly en la esquina');
  const started = painter.beginStroke(mesh, hit, cam, { scene });
  assert.equal(started, true);
  painter.commitStroke();

  const rgba = tex.mipmaps[0].data;
  const uvArr = mesh.geometry.attributes.uv.array;
  const idxArr = mesh.geometry.index?.array;
  const triCount = idxArr ? (idxArr.length / 3) | 0 : (mesh.geometry.attributes.position.count / 3) | 0;
  let paintedTriangles = 0;
  for (let t = 0; t < triCount; t++) {
    const i0 = idxArr ? idxArr[t * 3] : t * 3;
    const i1 = idxArr ? idxArr[t * 3 + 1] : t * 3 + 1;
    const i2 = idxArr ? idxArr[t * 3 + 2] : t * 3 + 2;
    const u0 = uvArr[i0 * 2], v0 = uvArr[i0 * 2 + 1];
    const u1 = uvArr[i1 * 2], v1 = uvArr[i1 * 2 + 1];
    const u2 = uvArr[i2 * 2], v2 = uvArr[i2 * 2 + 1];
    let triHit = false;
    const uvSamples = [
      [(u0 + u1 + u2) / 3, (v0 + v1 + v2) / 3],
      [u0, v0],
      [u1, v1],
      [u2, v2],
    ];
    for (const [u, v] of uvSamples) {
      const px = Math.min(127, Math.max(0, Math.round(u * 127)));
      const py = Math.min(127, Math.max(0, Math.round(v * 127)));
      const pIdx = (py * 128 + px) * 4;
      if (rgba[pIdx] > 230 && rgba[pIdx + 1] < 80) {
        triHit = true;
        break;
      }
    }
    if (triHit) paintedTriangles++;
  }
  assert.ok(paintedTriangles >= 3, `El trazo sobre la esquina del cubo low-poly debe cubrir al menos 3 triángulos sin cortes en la costura, cubrió ${paintedTriangles}`);
});

test('Mallas con escala -1 y geometrías invertidas conservan orientación exterior para render y picking', () => {
  const scene = new Scene();
  const cam = createFrontCamera();

  // 1) Malla con scale(-1, 1, 1) como al exportar/importar espejos de Prisma 3D
  const mirroredCube = new Mesh(new BoxGeometry(1.5, 1.5, 1.5), new StandardMaterial({ color: 0xffffff }));
  mirroredCube.scale.set(-1, 1, 1);
  scene.add(mirroredCube);
  mirroredCube.updateMatrixWorld(true);

  const painter = new Painter({ tool: 'brush', color: '#22c55e', radius: 0.4, resolution: 128 });
  const mirrorHit = painter.pickSurface(cam, 0, 0, [mirroredCube]);
  assert.ok(mirrorHit, 'Raycasting y Painter deben impactar caras delanteras aunque scale.x === -1');

  // 2) Geometría con índices invertidos (producto de hornear escala -1) se corrige con ensureOutwardWinding
  const invertedGeo = new BoxGeometry(1, 1, 1);
  const idx = invertedGeo.index.array;
  for (let t = 0; t < idx.length; t += 3) {
    const tmp = idx[t + 1];
    idx[t + 1] = idx[t + 2];
    idx[t + 2] = tmp;
  }
  invertedGeo.computeNormals();
  const normalCube = new Mesh(invertedGeo, new StandardMaterial({ color: 0xffffff }));
  scene.add(normalCube);
  normalCube.updateMatrixWorld(true);

  const beforeHit = painter.pickSurface(cam, 0, 0, [normalCube]);
  assert.ok(beforeHit && beforeHit.point.z < 0, 'Antes de reparar, la cara delantera invertida se descarta y se ve la cara trasera interna');
  const fixed = invertedGeo.ensureOutwardWinding({ hadExplicitNormals: false });
  assert.equal(fixed, true);
  const afterHit = painter.pickSurface(cam, 0, 0, [normalCube]);
  assert.ok(afterHit && afterHit.point.z > 0, 'Tras ensureOutwardWinding, la cara exterior delantera vuelve a apuntar hacia afuera');
});

test('Modelo importado con 2 texturas (uv1, material array, UVs > 1), fondo transparente y exportTextureBlob', async () => {
  const scene = new Scene();
  const cam = createFrontCamera();

  const makeSolidTex = (r, g, b, texCoord = 0) => {
    const w = 64, h = 64;
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
    }
    return new Texture(null, {
      mipmaps: [{ data, width: w, height: h }],
      width: w,
      height: h,
      texCoord,
      wrapS: 'repeat',
      wrapT: 'repeat',
      flipY: false,
      colorSpace: 'srgb',
    });
  };

  // Parte 1: textura propia 1 con UVs fuera de [0, 1] y repeat
  const tex1 = makeSolidTex(40, 120, 220, 0);
  tex1.repeat.set(2, 2);
  const geo1 = new BoxGeometry(1, 1, 1);
  const uv1Attr = geo1.attributes.uv.array;
  for (let i = 0; i < uv1Attr.length; i++) uv1Attr[i] += 1.25;
  const part1 = new Mesh(geo1, new StandardMaterial({ map: tex1 }));
  part1.position.set(-0.7, 0, 0);

  // Parte 2: material array + segunda textura usando uv1 (texCoord = 1)
  const tex2 = makeSolidTex(230, 180, 40, 1);
  const geo2 = new BoxGeometry(1, 1, 1);
  geo2.setAttribute('uv1', new Float32Array(geo2.attributes.uv.array), 2);
  const part2 = new Mesh(geo2, [new StandardMaterial({ map: tex2 })]);
  part2.position.set(0.7, 0, 0);

  const model = new Object3D();
  model.name = 'ModeloDosTexturas';
  model.add(part1);
  model.add(part2);
  scene.add(model);
  model.updateMatrixWorld(true);

  const painter = new Painter({
    tool: 'brush',
    color: '#ef4444',
    radius: 0.35,
    strength: 1.0,
    hardness: 0.9,
  });

  // Pintar en parte 1 (UV > 1)
  const hit1 = painter.pickSurface(cam, -0.22, 0, [part1, part2]);
  assert.ok(hit1 && hit1.mesh === part1);
  assert.equal(painter.beginStroke(part1, hit1, cam, { scene }), true);
  const res1 = painter.commitStroke();
  assert.ok(res1 && res1.diff && res1.diff.indices.length > 5);
  assert.ok(part1.material.map?.userData?.isPaintTexture && part1.material.map?.userData?.hadExternalMap, 'Debe envolver y preservar la primera textura existente');

  // Pintar en parte 2 (material array + uv1)
  const hit2 = painter.pickSurface(cam, 0.22, 0, [part1, part2]);
  assert.ok(hit2 && hit2.mesh === part2);
  assert.equal(painter.beginStroke(part2, hit2, cam, { scene }), true);
  const res2 = painter.commitStroke();
  assert.ok(res2 && res2.diff && res2.diff.indices.length > 5);
  const activeTex2 = (Array.isArray(part2.material) ? part2.material[0] : part2.material)?.map;
  assert.ok(activeTex2 && activeTex2 !== part1.material.map, 'Debe permitir pintar la segunda textura del modelo por separado sin bloquearse');
  assert.equal(activeTex2.texCoord, 1);

  // Verificar que parte 2 realmente recibió rojo en algún texel
  const d2 = activeTex2.mipmaps[0].data;
  let redCount = 0;
  for (let i = 0; i < d2.length; i += 4) {
    if (d2[i] > 210 && d2[i + 1] < 100 && d2[i + 2] < 100) redCount++;
  }
  assert.ok(redCount > 10, 'La segunda textura del modelo debe acumular píxeles rojos pintados');

  // Modo transparente + borrador conserva alpha 0 fuera y restaura alpha 0 al borrar
  const transCube = new Mesh(new BoxGeometry(1.5, 1.5, 1.5), new StandardMaterial({ color: 0xffffff }));
  scene.add(transCube);
  transCube.updateMatrixWorld(true);
  const transTex = Painter.ensurePaintTexture(transCube, { width: 128, height: 128, backgroundMode: 'transparent', scene });
  assert.equal(transTex.mipmaps[0].data[3], 0);
  const tHit = painter.pickSurface(cam, 0, 0, [transCube]);
  assert.ok(tHit);
  painter.beginStroke(transCube, tHit, cam, { scene });
  painter.commitStroke();
  const paintedPx = readTexelAtUV(transTex, tHit.uv);
  assert.equal(paintedPx[3], 255);
  painter.tool = 'eraser';
  painter.beginStroke(transCube, tHit, cam, { scene });
  painter.commitStroke();
  const erasedPx = readTexelAtUV(transTex, tHit.uv);
  assert.equal(erasedPx[3], 0, 'El borrador sobre fondo transparente debe devolver alpha 0');

  // exportTextureBlob devuelve PNG Blob con dimensiones de la textura
  const prevDoc = globalThis.document;
  const noop = () => {};
  const makeFakeCtx = () => ({
    clearRect: noop,
    fillRect: noop,
    drawImage: noop,
    save: noop,
    restore: noop,
    translate: noop,
    scale: noop,
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: noop,
  });
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => makeFakeCtx(),
      toBlob(cb, mime) { cb({ type: mime, width: this.width, height: this.height }); },
    }),
  };
  try {
    const exported = await Painter.exportTextureBlob(transTex);
    assert.ok(exported && exported.type === 'image/png' && exported.width === 128 && exported.height === 128);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('packSharedFolderUvAtlas unifica toda una carpeta en 1 textura sin solapar UVs y syncNewMeshesIntoSharedAtlas agrega piezas nuevas sin perder trazos', () => {
  const scene = new Scene();
  const cam = createFrontCamera();

  const folder = new Object3D();
  folder.name = 'RobotPrisma';

  const cube1 = new Mesh(new BoxGeometry(1.2, 1.2, 1.2), new StandardMaterial({ color: 0x3b82f6 }));
  cube1.name = 'Cabeza';
  cube1.position.set(-0.8, 0, 0);

  const cube2 = new Mesh(new BoxGeometry(1.2, 1.2, 1.2), new StandardMaterial({ color: 0x22c55e }));
  cube2.name = 'Torso';
  cube2.position.set(0.8, 0, 0);

  folder.add(cube1);
  folder.add(cube2);
  scene.add(folder);
  folder.updateMatrixWorld(true);

  const sharedTex = packSharedFolderUvAtlas([cube1, cube2], {
    width: 256,
    height: 256,
    backgroundMode: 'solid',
    preserveExisting: true,
    folderName: folder.name,
    name: 'Atlas Robot',
    groupId: 'grp_robot',
    scene,
  });

  assert.ok(sharedTex);
  assert.equal(cube1.material.map, sharedTex);
  assert.equal(cube2.material.map, sharedTex);
  assert.equal(sharedTex.userData.customName, 'Atlas Robot');
  assert.equal(sharedTex.userData.paintGroupId, 'grp_robot');
  const rects = sharedTex.userData.sharedFolderAtlas?.rects || [];
  assert.equal(rects.length, 2);

  // Las regiones UV asignadas a cube1 y cube2 no se superponen
  const r1 = rects[0];
  const r2 = rects[1];
  const overlapsX = r1.x0 < r2.x1 && r1.x1 > r2.x0;
  const overlapsY = r1.y0 < r2.y1 && r1.y1 > r2.y0;
  assert.equal(overlapsX && overlapsY, false, 'Las regiones UV de dos piezas no deben superponerse');

  // Colores previos conservados en cada pieza tras empacar
  const hit1 = new Painter().pickSurface(cam, -0.25, 0, [cube1]);
  const hit2 = new Painter().pickSurface(cam, 0.25, 0, [cube2]);
  assert.ok(hit1 && hit2);
  const pxBlue = readTexelAtUV(sharedTex, hit1.uv);
  const pxGreen = readTexelAtUV(sharedTex, hit2.uv);
  assert.ok(pxBlue[2] > 200 && pxBlue[0] < 90, `Pieza 1 debía conservar azul (#3b82f6), obtenido ${pxBlue}`);
  assert.ok(pxGreen[1] > 160 && pxGreen[0] < 90, `Pieza 2 debía conservar verde (#22c55e), obtenido ${pxGreen}`);

  // Pintar rojo encima de cube1
  const painter = new Painter({ tool: 'brush', color: '#ef4444', radius: 0.35, strength: 1.0, hardness: 0.9 });
  painter.beginStroke(cube1, hit1, cam, { scene });
  painter.commitStroke();
  const paintedRed = readTexelAtUV(sharedTex, hit1.uv);
  assert.ok(paintedRed[0] > 200 && paintedRed[2] < 90);

  // Agregar una pieza nueva a la carpeta y sincronizarla incrementalmente
  const cube3 = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xf59e0b }));
  cube3.name = 'BrazoNuevo';
  cube3.position.set(0, 1.3, 0);
  folder.add(cube3);
  folder.updateMatrixWorld(true);

  syncNewMeshesIntoSharedAtlas(sharedTex, [cube1, cube2, cube3], { scene, preserveExisting: true });
  assert.equal(cube3.material.map, sharedTex);
  assert.equal(sharedTex.userData.sharedFolderAtlas.rects.length, 3);

  // Verificar que el trazo rojo en cube1 sobrevivió al reempaque incremental
  const postSyncHit1 = painter.pickSurface(cam, -0.25, 0, [cube1]);
  assert.ok(postSyncHit1);
  const survivedRed = readTexelAtUV(sharedTex, postSyncHit1.uv);
  assert.ok(survivedRed[0] > 200 && survivedRed[2] < 90, `El trazo previo debía sobrevivir tras sincronizar pieza nueva, obtenido ${survivedRed}`);
});








