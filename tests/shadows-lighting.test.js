import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Scene,
  AmbientLight,
  DirectionalLight,
  PointLight,
  SpotLight,
  PerspectiveCamera,
} from '../made3d.module.js';
import { Renderer } from '../src/render/Renderer.js';
import { preprocessWgsl, WGSL_PRELUDE } from '../src/shaders/WGSL/prelude.js';
import { STANDARD_WGSL } from '../src/shaders/WGSL/builtin.js';
import { TOON_WGSL, DISSOLVE_WGSL } from '../src/shaders/WGSL/stylized.js';
import { STANDARD_FRAG } from '../src/shaders/GLSL/builtin.js';
import { TOON_FRAG, DISSOLVE_FRAG } from '../src/shaders/GLSL/stylized.js';
import { serializeStudioScene, restoreProjectSceneData } from '../editor/projectSerializer.js';

function createHeadlessRenderer() {
  const r = new Renderer({ _deferBackend: true, canvas: {} });
  r.backend = {
    type: 'headless',
    isContextLost: () => false,
    getCapabilities: () => ({ maxTextureSize: 4096, maxRenderbufferSize: 4096, maxViewportWidth: 4096, maxViewportHeight: 4096 }),
    getShadowMapSize: (light) => light?.shadow?.mapSize || 1024,
  };
  return r;
}

test('PointLight y SpotLight tienen configuración de sombras por defecto y Light.copy() la clona sin compartir referencia', () => {
  const pt = new PointLight(0xffe4b5, 8, 12, 2);
  assert.equal(pt.castShadow, false);
  assert.equal(pt.shadow.mapSize, 1024);
  assert.equal(pt.shadow.autoQuality, true);
  assert.equal(pt.shadow.radius, 1.25);

  const sp = new SpotLight(0xfff1d6, 14, 18, Math.PI / 6, 0.3, 2);
  assert.equal(sp.castShadow, false);
  assert.equal(sp.shadow.mapSize, 1024);
  assert.equal(sp.shadow.bias, 0.002);

  sp.castShadow = true;
  sp.shadow.mapSize = 2048;
  sp.shadow.radius = 2.5;
  sp.shadow.autoQuality = false;

  const spCopy = sp.clone();
  assert.equal(spCopy.castShadow, true);
  assert.equal(spCopy.shadow.mapSize, 2048);
  assert.equal(spCopy.shadow.radius, 2.5);
  assert.equal(spCopy.shadow.autoQuality, false);
  spCopy.shadow.radius = 0.5;
  assert.equal(sp.shadow.radius, 2.5);
});

test('Renderer selecciona SpotLight o PointLight para proyectar sombras cuando el Sol está desactivado', () => {
  const r = createHeadlessRenderer();
  const scene = new Scene();

  const sun = new DirectionalLight(0xfff3df, 1.2);
  sun.visible = false;
  sun.castShadow = true;
  scene.add(sun);

  const spot = new SpotLight(0xffffff, 12, 22, Math.PI / 5, 0.25, 2);
  spot.position.set(2, 6, 3);
  spot.castShadow = true;
  spot.shadow.bias = 0.002;
  spot.shadow.radius = 1.75;
  scene.add(spot);

  scene.updateMatrixWorld(true);
  r._nDir = 0;
  r._nPoint = 0;
  r._nSpot = 0;
  r._shadowLightIndex = -1;
  r._shadowLight = null;
  r._collect(scene);

  assert.equal(r._nDir, 0, 'Sol con visible=false no se colecta');
  assert.equal(r._nSpot, 1);
  assert.equal(r._shadowLightIndex, 4, 'SpotLight 0 debe usar índice de sombra 4');
  assert.equal(r._shadowLight, spot);

  r._lightMatrix(spot);
  assert.equal(r._shadowRange.far, 22);
  assert.ok(r._shadowRange.near >= 0.15 && r._shadowRange.near <= 0.35);

  // Ahora probamos PointLight con Sol intensity=0
  sun.visible = true;
  sun.intensity = 0;
  spot.castShadow = false;

  const pt = new PointLight(0xffaa66, 10, 16, 2);
  pt.position.set(-1, 4, 2);
  pt.castShadow = true;
  scene.add(pt);
  scene.updateMatrixWorld(true);

  r._nDir = 0;
  r._nPoint = 0;
  r._nSpot = 0;
  r._shadowLightIndex = -1;
  r._shadowLight = null;
  r._collect(scene);

  assert.equal(r._nDir, 1);
  assert.equal(r._nPoint, 1);
  assert.equal(r._shadowLightIndex, 8, 'PointLight 0 debe usar índice de sombra 8');
  assert.equal(r._shadowLight, pt);
});

test('Proyección de atlas 3x2 de PointLight coincide exactamente con m3dPointShadowAt / pointShadowAt en las 6 caras', () => {
  const r = createHeadlessRenderer();
  const pt = new PointLight(0xffffff, 10, 20, 2);
  pt.position.set(1.5, 2.5, -0.5);
  pt.updateMatrixWorld(true);

  const vps = r._pointShadowMatrices(pt);
  const nearP = r._shadowRange.near;
  const farP = r._shadowRange.far;

  const projectWithMat4 = (mat, wx, wy, wz) => {
    const m = mat.elements;
    const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
    const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
    const cz = m[2] * wx + m[6] * wy + m[10] * wz + m[14];
    const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
    return {
      ndcX: cx / cw,
      ndcY: cy / cw,
      depth: (cz / cw) * 0.5 + 0.5,
    };
  };

  const shaderFormula = (wx, wy, wz) => {
    const vx = wx - pt.position.x;
    const vy = wy - pt.position.y;
    const vz = wz - pt.position.z;
    const ax = Math.abs(vx), ay = Math.abs(vy), az = Math.abs(vz);
    const major = Math.max(ax, ay, az);
    let face = 0, ndcX = 0, ndcY = 0;
    if (ax >= ay && ax >= az) {
      if (vx >= 0) { face = 0; ndcX = vz / major; ndcY = vy / major; }
      else         { face = 1; ndcX = -vz / major; ndcY = vy / major; }
    } else if (ay >= ax && ay >= az) {
      if (vy >= 0) { face = 2; ndcX = vx / major; ndcY = vz / major; }
      else         { face = 3; ndcX = vx / major; ndcY = -vz / major; }
    } else {
      if (vz >= 0) { face = 4; ndcX = -vx / major; ndcY = vy / major; }
      else         { face = 5; ndcX = vx / major; ndcY = vy / major; }
    }
    const depth = farP / (farP - nearP) - (farP * nearP) / ((farP - nearP) * major);
    return { face, ndcX, ndcY, depth };
  };

  // Un punto offset no trivial dentro de cada una de las 6 caras del cubemap
  const samples = [
    [pt.position.x + 5.0, pt.position.y + 1.2, pt.position.z - 2.1], // +X
    [pt.position.x - 4.0, pt.position.y - 0.8, pt.position.z + 1.5], // -X
    [pt.position.x + 1.1, pt.position.y + 6.0, pt.position.z - 1.9], // +Y
    [pt.position.x - 1.3, pt.position.y - 5.5, pt.position.z + 2.2], // -Y
    [pt.position.x + 1.4, pt.position.y - 1.1, pt.position.z + 4.5], // +Z
    [pt.position.x - 1.7, pt.position.y + 0.9, pt.position.z - 7.0], // -Z
  ];

  samples.forEach(([wx, wy, wz], expectedFace) => {
    const sh = shaderFormula(wx, wy, wz);
    assert.equal(sh.face, expectedFace);
    const matProj = projectWithMat4(vps[sh.face], wx, wy, wz);
    assert.ok(Math.abs(sh.ndcX - matProj.ndcX) < 1e-5, `face ${expectedFace} ndcX mismatch`);
    assert.ok(Math.abs(sh.ndcY - matProj.ndcY) < 1e-5, `face ${expectedFace} ndcY mismatch`);
    assert.ok(Math.abs(sh.depth - matProj.depth) < 1e-5, `face ${expectedFace} depth mismatch`);
  });
});

test('Shaders GLSL y WGSL incluyen sombras para SpotLight y PointLight y preprocesan limpiamente', () => {
  for (const frag of [STANDARD_FRAG, TOON_FRAG, DISSOLVE_FRAG]) {
    assert.ok(frag.includes('8 + i') || frag.includes('8+i'), 'GLSL debe contemplar índice PointLight');
    assert.ok(frag.includes('4 + i') || frag.includes('4+i'), 'GLSL debe contemplar índice SpotLight');
  }

  const variants = [
    { name: 'STANDARD_PBR', src: STANDARD_WGSL, defines: { USE_SHADOW: 1, USE_PBR: 1 } },
    { name: 'STANDARD_BLINN', src: STANDARD_WGSL, defines: { USE_SHADOW: 1 } },
    { name: 'TOON', src: TOON_WGSL, defines: { USE_SHADOW: 1 } },
    { name: 'DISSOLVE', src: DISSOLVE_WGSL, defines: { USE_SHADOW: 1 } },
  ];

  for (const v of variants) {
    const compiled = preprocessWgsl(`${WGSL_PRELUDE}\n${v.src}`, v.defines);
    assert.ok(compiled.includes('m3dShadowAt('), `${v.name} debe usar m3dShadowAt`);
    assert.ok(compiled.includes('m3dPointShadowAt('), `${v.name} debe usar m3dPointShadowAt`);
    assert.ok(!compiled.includes('#ifdef') && !compiled.includes('#endif'), `${v.name} sin directivas sin resolver`);
  }
});

test('Serialización y restauración conservan Sol desactivado, iluminación nocturna y sombras de SpotLight/PointLight', async () => {
  const scene = new Scene();
  const ambient = new AmbientLight(0xffffff, 0);
  const dirLight = new DirectionalLight(0xfff3df, 1.2);
  dirLight.visible = false;
  dirLight.userData.enabled = false;
  dirLight.castShadow = false;

  const stagePoint = new PointLight(0xffffff, 0, 12, 2);
  stagePoint.visible = false;
  stagePoint.userData.enabled = false;

  scene.add(ambient, dirLight, stagePoint);

  const userSpot = new SpotLight(0xffddaa, 18, 20, Math.PI / 5, 0.35, 2);
  userSpot.name = 'Linterna';
  userSpot.position.set(1, 5, 2);
  userSpot.castShadow = true;
  userSpot.shadow.mapSize = 2048;
  userSpot.shadow.radius = 2.1;
  userSpot.shadow.autoQuality = false;
  userSpot.userData.enabled = true;
  scene.add(userSpot);

  const userPoint = new PointLight(0x88ccff, 12, 14, 2);
  userPoint.name = 'Farol';
  userPoint.position.set(-2, 3, -1);
  userPoint.castShadow = false;
  userPoint.shadow.mapSize = 512;
  userPoint.shadow.radius = 0.8;
  userPoint.userData.enabled = true;
  scene.add(userPoint);

  const perspCam = new PerspectiveCamera(50, 16 / 9, 0.05, 800);
  const sceneData = serializeStudioScene({
    viewport: {
      scene,
      camera: perspCam,
      perspCam,
      controls: { target: { x: 0, y: 0, z: 0 } },
      orthoHalfH: 5.5,
    },
    sceneStore: {
      userObjects: [userSpot, userPoint],
      spinObjects: new Set(),
      objectCounter: 2,
      folderCounter: 0,
      cameraCounter: 0,
      lightCounter: 2,
      grid: { visible: true },
      floor: { visible: true },
      animations: [],
    },
    lighting: {
      fogColorHex: '#050508',
      fogEnabled: false,
      fogFar: 38,
      neutralMode: false,
      orbitLight: false,
      ambientLight: ambient,
      dirLight,
      pointLight: stagePoint,
    },
    cameraView: { activeSceneCam: null },
    timeline: null,
    getCameraMeta: null,
  });

  assert.equal(sceneData.stage.neutralMode, false);
  assert.equal(sceneData.stage.dirLight.visible, false);
  assert.equal(sceneData.stage.dirLight.intensity, 1.2);

  // Restaurar en una nueva escena donde el Sol estaba inicialmente encendido
  const scene2 = new Scene();
  const ambient2 = new AmbientLight(0xffffff, 0.4);
  const dir2 = new DirectionalLight(0xfff3df, 1.5);
  dir2.visible = true;
  const pt2 = new PointLight(0xffffff, 1.0, 12, 2);
  scene2.add(ambient2, dir2, pt2);

  const store2 = {
    userObjects: [],
    spinObjects: new Set(),
    objectCounter: 0,
    folderCounter: 0,
    cameraCounter: 0,
    lightCounter: 0,
    grid: { visible: true },
    floor: { visible: true },
    animations: [],
  };
  const lighting2 = {
    fogColorHex: '#121110',
    fogEnabled: true,
    fogFar: 38,
    neutralMode: true,
    orbitLight: false,
    ambientLight: ambient2,
    dirLight: dir2,
    pointLight: pt2,
  };
  const perspCam2 = new PerspectiveCamera(50, 16 / 9, 0.05, 800);

  await restoreProjectSceneData(sceneData, {
    viewport: {
      scene: scene2,
      perspCam: perspCam2,
      orthoCam: null,
      camera: perspCam2,
      controls: { camera: perspCam2, target: { set() {} }, syncFromCamera() {} },
    },
    sceneStore: store2,
    lighting: lighting2,
    cameraView: {},
    timeline: null,
    setNeutralLightingMode: (on) => {
      lighting2.neutralMode = Boolean(on);
      if (on) {
        dir2.visible = false;
        pt2.visible = false;
      } else {
        dir2.visible = Boolean(dir2.userData?.enabled);
        pt2.visible = Boolean(pt2.userData?.enabled);
      }
    },
  });

  assert.equal(lighting2.neutralMode, false);
  assert.equal(dir2.visible, false, 'El Sol desactivado debe permanecer apagado tras restaurar');
  assert.equal(dir2.userData.enabled, false);
  assert.equal(pt2.visible, false);

  const restoredSpot = store2.userObjects.find((o) => o.isSpotLight);
  const restoredPt = store2.userObjects.find((o) => o.isPointLight);
  assert.ok(restoredSpot);
  assert.equal(restoredSpot.castShadow, true);
  assert.equal(restoredSpot.visible, true);
  assert.equal(restoredSpot.shadow.mapSize, 2048);
  assert.equal(restoredSpot.shadow.radius, 2.1);
  assert.equal(restoredSpot.shadow.autoQuality, false);

  assert.ok(restoredPt);
  assert.equal(restoredPt.castShadow, false);
  assert.equal(restoredPt.shadow.mapSize, 512);
  assert.equal(restoredPt.shadow.radius, 0.8);
});

test('Sol y Sombras son totalmente independientes incluso sin luces o al apagar el Sol', async () => {
  const { viewport, lighting, sceneStore } = await import('../editor/store.js');
  const {
    setStageSunEnabled,
    setGlobalShadowsEnabled,
    addSceneLight,
    assignExclusiveShadowCaster,
    setNeutralLightingMode,
    setLightVisibility,
    hasAnyActiveShadowCaster,
    isStageSunActive,
  } = await import('../editor/sceneActions.js');

  const prevScene = viewport.scene;
  const prevRenderer = viewport.renderer;
  const prevDir = lighting.dirLight;
  const prevPt = lighting.pointLight;
  const prevNeutral = lighting.neutralMode;
  const prevShadows = lighting.shadowsEnabled;
  const prevSelected = sceneStore.selected;
  const prevUserObjects = sceneStore.userObjects.slice();

  try {
    const scene = new Scene();
    const renderer = createHeadlessRenderer();
    renderer.shadowsEnabled = false;
    const dir = new DirectionalLight(0xfff3df, 0);
    dir.castShadow = false;
    setLightVisibility(dir, false);
    const pt = new PointLight(0xffffff, 0, 12, 2);
    pt.castShadow = false;
    setLightVisibility(pt, false);
    scene.add(dir, pt);

    viewport.scene = scene;
    viewport.renderer = renderer;
    lighting.dirLight = dir;
    lighting.pointLight = pt;
    sceneStore.selected = null;
    sceneStore.userObjects = [];
    setNeutralLightingMode(true, { silent: true });
    setGlobalShadowsEnabled(false);

    // 1. Activar Sombras sin luces ni Sol activo: Sombras queda On y Sol sigue Off
    assert.equal(setGlobalShadowsEnabled(true), true);
    assert.equal(lighting.shadowsEnabled, true);
    assert.equal(renderer.shadowsEnabled, true);
    assert.equal(isStageSunActive(), false);
    assert.equal(dir.intensity, 0);

    // 2. Desactivar Sombras y activar el Sol: Sol queda On y Sombras sigue Off
    assert.equal(setGlobalShadowsEnabled(false), false);
    assert.equal(setStageSunEnabled(true), true);
    assert.equal(isStageSunActive(), true);
    assert.equal(lighting.shadowsEnabled, false);
    assert.equal(renderer.shadowsEnabled, false);
    assert.equal(dir.castShadow, false);
    assert.equal(hasAnyActiveShadowCaster(), false);

    // 3. Activar Sombras + Sol y luego apagar el Sol: Sombras NO se desactiva
    assert.equal(setGlobalShadowsEnabled(true), true);
    assert.equal(dir.castShadow, true);
    assert.equal(hasAnyActiveShadowCaster(), true);
    assert.equal(setStageSunEnabled(false), false);
    assert.equal(isStageSunActive(), false);
    assert.equal(lighting.shadowsEnabled, true, 'Sombras debe seguir activo al apagar el Sol');
    assert.equal(renderer.shadowsEnabled, true);

    // 4. Con Sol apagado y Sombras activo, agregar una luz propia proyecta sombras de inmediato sin encender el Sol
    const spot = addSceneLight('spot', { recordHistory: false, select: false });
    assert.equal(spot.castShadow, true);
    assert.equal(isStageSunActive(), false);
    assert.equal(lighting.shadowsEnabled, true);

    // 5. Apagar Sombras no apaga la luz del usuario ni el Sol si estuviera encendido
    assert.equal(assignExclusiveShadowCaster(dir), true);
    setStageSunEnabled(true);
    assert.equal(setGlobalShadowsEnabled(false), false);
    assert.equal(isStageSunActive(), true);
    assert.equal(spot.visible, true);
    assert.equal(renderer.shadowsEnabled, false);
  } finally {
    viewport.scene = prevScene;
    viewport.renderer = prevRenderer;
    lighting.dirLight = prevDir;
    lighting.pointLight = prevPt;
    lighting.neutralMode = prevNeutral;
    lighting.shadowsEnabled = prevShadows;
    sceneStore.selected = prevSelected;
    sceneStore.userObjects = prevUserObjects;
  }
});
