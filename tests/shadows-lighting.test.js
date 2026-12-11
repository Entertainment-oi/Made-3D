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

test('Desactivar HDRI con applyEnvironmentPreset("none") vuelve al modo neutro inicial si no hay luces activas', async () => {
  const { viewport, lighting, sceneStore } = await import('../editor/store.js');
  const {
    applyEnvironmentPreset,
    setNeutralLightingMode,
    setLightVisibility,
    hasAnyActiveSceneLight,
  } = await import('../editor/sceneActions.js');

  const prevScene = viewport.scene;
  const prevRenderer = viewport.renderer;
  const prevDir = lighting.dirLight;
  const prevPt = lighting.pointLight;
  const prevAmb = lighting.ambientLight;
  const prevNeutral = lighting.neutralMode;
  const prevLastEnv = lighting.lastEnvPreset;
  const prevUserObjects = sceneStore.userObjects.slice();

  try {
    const scene = new Scene();
    const renderer = createHeadlessRenderer();
    const dir = new DirectionalLight(0xfff3df, 0);
    setLightVisibility(dir, false);
    const pt = new PointLight(0xffffff, 0, 12, 2);
    setLightVisibility(pt, false);
    const amb = new AmbientLight(0xffffff, 0);
    scene.add(amb, dir, pt);

    viewport.scene = scene;
    viewport.renderer = renderer;
    lighting.ambientLight = amb;
    lighting.dirLight = dir;
    lighting.pointLight = pt;
    sceneStore.userObjects = [];

    // 1) Modo noche manual (sin HDRI activo): applyEnvironmentPreset('none') mantiene oscuridad
    setNeutralLightingMode(false, { silent: true });
    applyEnvironmentPreset('none');
    assert.equal(hasAnyActiveSceneLight(), false);
    assert.equal(lighting.neutralMode, false);
    assert.equal(renderer.neutralLighting, false);

    // 2) Flujo normal: inicia en modo neutro -> activa HDRI -> desactiva HDRI -> vuelve a modo neutro inicial
    setNeutralLightingMode(true, { silent: true });
    applyEnvironmentPreset('studio');
    assert.ok(scene.environment, 'HDRI activado');
    assert.equal(lighting.neutralMode, false);
    assert.equal(renderer.neutralLighting, false);

    applyEnvironmentPreset('none');
    assert.equal(scene.environment, null);
    assert.equal(scene.environmentPreset, 'none');
    assert.equal(lighting.neutralMode, true, 'Desactivar HDRI sin luces debe volver al modo neutro inicial');
    assert.equal(renderer.neutralLighting, true, 'El renderer debe volver a neutralLighting=true');

    // 3) Si el usuario activó luces reales, desactivar HDRI mantiene neutralMode=false para usar sus luces
    applyEnvironmentPreset('studio');
    dir.intensity = 1.2;
    setLightVisibility(dir, true);
    assert.equal(hasAnyActiveSceneLight(), true);
    applyEnvironmentPreset('none');
    assert.equal(lighting.neutralMode, false, 'Con luces activas no debe activar modo neutro');
    assert.equal(renderer.neutralLighting, false);
  } finally {
    viewport.scene = prevScene;
    viewport.renderer = prevRenderer;
    lighting.ambientLight = prevAmb;
    lighting.dirLight = prevDir;
    lighting.pointLight = prevPt;
    lighting.neutralMode = prevNeutral;
    lighting.lastEnvPreset = prevLastEnv;
    sceneStore.userObjects = prevUserObjects;
  }
});

test('renderToCanvas con neutralLighting=false y captureSceneLightingOverrides evalúa iluminación real sin alterar el visor', async () => {
  const { viewport, lighting } = await import('../editor/store.js');
  const {
    setNeutralLightingMode,
    setLightVisibility,
    captureSceneLightingOverrides,
  } = await import('../editor/sceneActions.js');

  const prevScene = viewport.scene;
  const prevRenderer = viewport.renderer;
  const prevDir = lighting.dirLight;
  const prevPt = lighting.pointLight;
  const prevAmb = lighting.ambientLight;
  const prevNeutral = lighting.neutralMode;

  try {
    const passes = [];
    const r = new Renderer({ _deferBackend: true, canvas: { width: 640, height: 360 } });
    r.neutralLighting = true;
    r.backend = {
      type: 'headless',
      isContextLost: () => false,
      getCapabilities: () => ({ maxTextureSize: 4096, maxRenderbufferSize: 4096, maxViewportWidth: 4096, maxViewportHeight: 4096 }),
      getShadowMapSize: () => 1024,
      beginMainPass: () => {
        passes.push({
          neutralLighting: r.neutralLighting,
          ambient: Array.from(r._globals.uAmbient),
          dirCount: r._globals.uDirCount,
          pointCount: r._globals.uPointCount,
          spotCount: r._globals.uSpotCount,
          envHasMap: r._globals.uEnvHasMap,
        });
      },
      drawItem: () => {},
      endMainPass: () => {},
      copyCanvasTo2D: () => {},
    };

    const scene = new Scene();
    const amb = new AmbientLight(0xffffff, 0);
    const spot = new SpotLight(0x66aaff, 14, 18, Math.PI / 6, 0.3, 2);
    spot.userData.enabled = true;
    spot.visible = true;
    scene.add(amb, spot);

    viewport.scene = scene;
    viewport.renderer = r;
    lighting.ambientLight = amb;
    lighting.dirLight = null;
    lighting.pointLight = null;

    // El visor tiene modo neutro activo (oculta las luces de escena para vista previa)
    setNeutralLightingMode(true, { silent: true });
    assert.equal(r.neutralLighting, true);
    assert.equal(spot.visible, false);

    const renderCam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const vpCam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);

    // 1. Con una luz habilitada en la escena, la captura de cámara sí la incluye y el visor sigue en neutro
    const outCanvas = {};
    r.renderToCanvas(scene, renderCam, 320, 180, {
      targetCanvas: outCanvas,
      neutralLighting: false,
      onBeforeCapture: captureSceneLightingOverrides,
      viewportCamera: vpCam,
    });

    assert.equal(passes.length, 2);
    assert.equal(passes[0].neutralLighting, false);
    assert.equal(passes[0].spotCount, 1, 'La captura de cámara debe ver la luz habilitada aunque el visor esté en modo neutro');
    assert.deepEqual(passes[0].ambient, [0, 0, 0]);
    assert.equal(passes[1].neutralLighting, true, 'El visor debe mantener modo neutro tras la captura');
    assert.equal(passes[1].spotCount, 0);
    assert.equal(spot.visible, false, 'La visibilidad de luces en el visor neutro debe quedar restaurada');
    assert.equal(r.neutralLighting, true);

    // 2. Sin luces habilitadas y sin HDRI, la captura de cámara produce oscuridad total (ambient=0, 0 luces, sin env)
    setLightVisibility(spot, false);
    passes.length = 0;
    r.renderToCanvas(scene, renderCam, 320, 180, {
      targetCanvas: outCanvas,
      neutralLighting: false,
      onBeforeCapture: captureSceneLightingOverrides,
      viewportCamera: vpCam,
    });

    assert.equal(passes[0].neutralLighting, false);
    assert.deepEqual(passes[0].ambient, [0, 0, 0]);
    assert.equal(passes[0].dirCount, 0);
    assert.equal(passes[0].pointCount, 0);
    assert.equal(passes[0].spotCount, 0);
    assert.equal(passes[0].envHasMap, 0);
    assert.equal(passes[1].neutralLighting, true);
  } finally {
    viewport.scene = prevScene;
    viewport.renderer = prevRenderer;
    lighting.ambientLight = prevAmb;
    lighting.dirLight = prevDir;
    lighting.pointLight = prevPt;
    lighting.neutralMode = prevNeutral;
  }
});

test('Proyectos nuevos y migración de fondo/niebla #121110 usan negro puro #000000 en lugar de marrón', async () => {
  const { createBlankProjectSceneData } = await import('../editor/projectSerializer.js');
  const blank = createBlankProjectSceneData('empty');
  assert.equal(blank.stage.bgColor, '#000000');

  const scene = new Scene();
  const persp = new PerspectiveCamera(50, 16 / 9, 0.05, 800);
  const fakeLighting = {
    fogColorHex: '#121110',
    fogEnabled: true,
    fogFar: 38,
    neutralMode: false,
    orbitLight: false,
    ambientLight: new AmbientLight(0xffffff, 0),
    dirLight: new DirectionalLight(0xfff3df, 0),
    pointLight: new PointLight(0xffffff, 0, 12, 2),
  };
  scene.add(fakeLighting.ambientLight, fakeLighting.dirLight, fakeLighting.pointLight);

  const legacyData = {
    ...blank,
    stage: {
      ...blank.stage,
      bgColor: '#121110',
      fogEnabled: true,
      fogFar: 38,
      neutralMode: false,
    },
  };

  await restoreProjectSceneData(legacyData, {
    viewport: {
      scene,
      perspCam: persp,
      orthoCam: null,
      camera: persp,
      controls: { camera: persp, target: { set() {} }, syncFromCamera() {} },
    },
    sceneStore: {
      userObjects: [],
      spinObjects: new Set(),
      objectCounter: 0,
      folderCounter: 0,
      cameraCounter: 0,
      lightCounter: 0,
      grid: { visible: true },
      floor: { visible: true },
      animations: [],
    },
    lighting: fakeLighting,
    cameraView: {},
    timeline: null,
  });

  assert.equal(fakeLighting.fogColorHex, '#000000');
  assert.equal(scene.background.getHexString(), '000000');
  assert.equal(scene.fog.color.getHexString(), '000000');
  assert.equal(scene.backgroundMode, 'sky');
});

test('Scene.backgroundMode = "sky" dibuja el cielo, sincroniza niebla al horizonte sin mutar fog.color y respeta modo neutro', async () => {
  const { Fog } = await import('../src/core/Fog.js');
  const { Color } = await import('../src/math/Color.js');
  const { createProceduralEnvironment } = await import('../src/modules/environment.js');

  const r = createHeadlessRenderer();
  r.neutralLighting = true;
  r.shadowsEnabled = false;

  let skyCalls = 0;
  let lastSkyPreset = null;
  let lastSkyEnv = null;
  r.backend = {
    ...r.backend,
    beginMainPass: () => {},
    drawSky: () => {
      skyCalls++;
      lastSkyPreset = r._skyPreset;
      lastSkyEnv = r._skyEnv;
    },
    drawItem: () => {},
    endMainPass: () => {},
  };

  const scene = new Scene();
  assert.equal(scene.backgroundMode, 'solid');
  scene.background = new Color('#000000');
  scene.fog = new Fog('#000000', 8, 38);
  const cam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);

  // 1. En solid no dibuja cielo y conserva fogColor = 0
  r.render(scene, cam, { skipAdapt: true });
  assert.equal(skyCalls, 0);
  assert.deepEqual(Array.from(r._globals.uFogColor), [0, 0, 0]);

  // 2. En sky sin HDRI dibuja cielo diurno, ajusta uFogColor al horizonte sin mutar scene.fog.color
  scene.backgroundMode = 'sky';
  r.render(scene, cam, { skipAdapt: true });
  assert.equal(skyCalls, 1);
  assert.equal(lastSkyEnv, null);
  assert.ok(r._globals.uFogColor[2] > r._globals.uFogColor[0], 'La niebla del cielo diurno debe ser azulada hacia el horizonte');
  assert.equal(scene.fog.color.getHexString(), '000000');

  // 3. Con HDRI noche y neutralLighting=true: pasa skyEnv al cielo pero mantiene uEnvHasMap=0 para las mallas
  const nightEnv = createProceduralEnvironment('night', 64, 32);
  scene.environment = nightEnv;
  scene.environmentPreset = 'night';
  r.render(scene, cam, { skipAdapt: true });
  assert.equal(skyCalls, 2);
  assert.equal(lastSkyEnv, nightEnv);
  assert.equal(lastSkyPreset, 'night');
  assert.equal(r._globals.uEnvHasMap, 0);
  assert.ok(r._globals.uFogColor[0] < 0.2 && r._globals.uFogColor[2] < 0.35, 'El horizonte nocturno debe permanecer oscuro');
});

test('restoreProjectSceneData respeta stage.bgMode = "solid" cuando el usuario elige color sólido', async () => {
  const { createBlankProjectSceneData } = await import('../editor/projectSerializer.js');
  const blank = createBlankProjectSceneData('empty');
  const solidData = {
    ...blank,
    stage: {
      ...blank.stage,
      bgMode: 'solid',
      bgColor: '#000000',
    },
  };

  const scene = new Scene();
  const persp = new PerspectiveCamera(50, 16 / 9, 0.05, 800);
  const fakeLighting = {
    fogColorHex: '#000000',
    bgMode: 'sky',
    fogEnabled: true,
    fogFar: 38,
    neutralMode: true,
    orbitLight: false,
    ambientLight: new AmbientLight(0xffffff, 0),
    dirLight: new DirectionalLight(0xfff3df, 0),
    pointLight: new PointLight(0xffffff, 0, 12, 2),
  };
  scene.add(fakeLighting.ambientLight, fakeLighting.dirLight, fakeLighting.pointLight);

  await restoreProjectSceneData(solidData, {
    viewport: {
      scene,
      perspCam: persp,
      orthoCam: null,
      camera: persp,
      controls: { camera: persp, target: { set() {} }, syncFromCamera() {} },
    },
    sceneStore: {
      userObjects: [],
      spinObjects: new Set(),
      objectCounter: 0,
      folderCounter: 0,
      cameraCounter: 0,
      lightCounter: 0,
      grid: { visible: true },
      floor: { visible: true },
      animations: [],
    },
    lighting: fakeLighting,
    cameraView: {},
    timeline: null,
  });

  assert.equal(fakeLighting.bgMode, 'solid');
  assert.equal(scene.backgroundMode, 'solid');
});

test('Renderer detailMapsEnabled controla mapas de profundidad/sombras y defines de detalle PBR en backends', async () => {
  const { default: fs } = await import('node:fs');
  const { default: path } = await import('node:path');
  const { Mat4 } = await import('../made3d.module.js');

  const r = createHeadlessRenderer();
  assert.equal(r.detailMapsEnabled, true, 'Renderer standalone mantiene detailMapsEnabled=true por defecto');

  let shadowRenderCalls = 0;
  r.backend.renderShadowMap = (light) => {
    shadowRenderCalls++;
    return { texture: { isShadowTexture: true }, matrix: new Mat4(), size: light?.shadow?.mapSize || 1024 };
  };
  r.backend.beginMainPass = () => {};
  r.backend.drawItem = () => {};
  r.backend.endMainPass = () => {};

  const scene = new Scene();
  const sun = new DirectionalLight(0xffffff, 1.5);
  sun.position.set(5, 8, 5);
  sun.castShadow = true;
  scene.add(sun);

  const cam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
  cam.position.set(0, 2, 6);
  cam.lookAt(0, 0, 0);

  r.detailMapsEnabled = false;
  r.render(scene, cam, { skipAdapt: true });
  assert.equal(shadowRenderCalls, 0);
  assert.equal(r._shadowOn, false);
  assert.equal(r._detailMapsOn, false);

  r.detailMapsEnabled = true;
  r.render(scene, cam, { skipAdapt: true });
  assert.equal(shadowRenderCalls, 1);
  assert.equal(r._shadowOn, true);
  assert.equal(r._detailMapsOn, true);

  const gl2Src = fs.readFileSync(path.resolve('src/render/WebGL2/GL2Backend.js'), 'utf8');
  assert.match(gl2Src, /noDetail\s*=\s*r\._detailMapsOn\s*===\s*false/);
  assert.match(gl2Src, /delete defs\.USE_NORMALMAP[\s\S]*delete defs\.USE_ROUGHNESSMAP/);

  const gpuSrc = fs.readFileSync(path.resolve('src/render/WebGPU/GPUBackend.js'), 'utf8');
  assert.match(gpuSrc, /noDetail\s*=\s*r\._detailMapsOn\s*===\s*false/);
  assert.match(gpuSrc, /delete defs\.USE_NORMALMAP[\s\S]*delete defs\.USE_ROUGHNESSMAP/);
});

test('Renderer._collect excluye mallas transparentes sin alphaTest de _casters y conserva mallas alphaTest', async () => {
  const { Mesh, BoxGeometry, StandardMaterial, Mat4 } = await import('../made3d.module.js');
  const r = createHeadlessRenderer();
  let capturedCasters = [];
  r.backend.renderShadowMap = (light, casters) => {
    capturedCasters = [...casters];
    return { texture: { isShadowTexture: true }, matrix: new Mat4(), size: light?.shadow?.mapSize || 1024 };
  };
  r.backend.beginMainPass = () => {};
  r.backend.drawItem = () => {};
  r.backend.endMainPass = () => {};

  const scene = new Scene();
  const sun = new DirectionalLight(0xffffff, 1.5);
  sun.position.set(4, 8, 4);
  sun.castShadow = true;
  scene.add(sun);

  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(0, 0, 10);
  cam.lookAt(0, 0, 0);

  const opaqueMesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff }));
  opaqueMesh.castShadow = true;

  const cutoutMesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xff66aa, alphaTest: 0.5, transparent: false }));
  cutoutMesh.castShadow = true;

  const blendedCutoutMesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0x66aaff, alphaTest: 0.25, transparent: true }));
  blendedCutoutMesh.castShadow = true;

  const blendedQuadMesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff, transparent: true, alphaTest: 0 }));
  blendedQuadMesh.castShadow = true;

  scene.add(opaqueMesh, cutoutMesh, blendedCutoutMesh, blendedQuadMesh);
  r.render(scene, cam, { skipAdapt: true });

  assert.ok(capturedCasters.includes(opaqueMesh));
  assert.ok(capturedCasters.includes(cutoutMesh));
  assert.ok(capturedCasters.includes(blendedCutoutMesh));
  assert.ok(!capturedCasters.includes(blendedQuadMesh), 'Malla transparent=true con alphaTest=0 no debe proyectar cuadro sólido en shadow map');
});

test('Shaders SHADOW_VERT/FRAG y SHADOW_WGSL soportan USE_ALPHATEST y omiten fragmento cuando es opaco', async () => {
  const { buildSource } = await import('../src/shaders/GLSL/prelude.js');
  const { SHADOW_VERT, SHADOW_FRAG } = await import('../src/shaders/GLSL/builtin.js');
  const { SHADOW_WGSL } = await import('../src/shaders/WGSL/builtin.js');

  const glslOpaque = buildSource('fragment', SHADOW_FRAG, {}, false, false);
  assert.ok(!glslOpaque.includes('#define USE_ALPHATEST'));

  const glslCutoutVert = buildSource('vertex', SHADOW_VERT, { USE_ALPHATEST: 1, USE_MAP: 1 }, false, false);
  const glslCutoutFrag = buildSource('fragment', SHADOW_FRAG, { USE_ALPHATEST: 1, USE_MAP: 1 }, false, false);
  assert.match(glslCutoutVert, /#define USE_ALPHATEST 1/);
  assert.match(glslCutoutVert, /out vec2 vUv/);
  assert.match(glslCutoutFrag, /uAlphaCutoff/);
  assert.match(glslCutoutFrag, /discard/);

  const wgslOpaque = preprocessWgsl(WGSL_PRELUDE + '\n' + SHADOW_WGSL, { HAS_NORMAL: 1 });
  assert.ok(!wgslOpaque.includes('@fragment'));
  assert.ok(!wgslOpaque.includes('discard'));

  const wgslCutout = preprocessWgsl(WGSL_PRELUDE + '\n' + SHADOW_WGSL, { USE_ALPHATEST: 1, USE_MAP: 1, HAS_UV: 1 });
  assert.match(wgslCutout, /@fragment/);
  assert.match(wgslCutout, /fn fs_main/);
  assert.match(wgslCutout, /discard/);
});

test('GPUPipelineCache configura fragment.targets = [] para pipelines depth-only con fragment shader (alphaTest shadow)', async () => {
  const { GPUPipelineCache } = await import('../src/render/WebGPU/GPUDevice.js');
  const { SHADOW_WGSL } = await import('../src/shaders/WGSL/builtin.js');

  let capturedPipeDesc = null;
  const cache = Object.create(GPUPipelineCache.prototype);
  cache.device = {
    createShaderModule: () => ({}),
    createRenderPipeline: (desc) => {
      capturedPipeDesc = desc;
      return {};
    },
  };
  cache._shaderModules = new Map();
  cache._pipelines = new Map();
  cache.getPipelineLayout = () => ({});

  cache.getRenderPipeline({
    cacheKey: 'shadow|alphatest',
    wgslTemplate: SHADOW_WGSL,
    defines: { USE_ALPHATEST: 1, USE_MAP: 1 },
    instanced: false,
    srgb: false,
    custom: false,
    texMask: 1,
    attrInfo: { hasNormal: false, hasUv: true, colorSize: 0, hasUv1: false },
    topology: 'triangle-list',
    cullMode: 'back',
    blendMode: 'none',
    depthTest: true,
    depthWrite: true,
    colorFormat: null,
    depthFormat: 'depth24plus',
    hasFragment: true,
    layoutOverride: null,
  });

  assert.ok(capturedPipeDesc?.fragment, 'Debe incluir etapa fragment cuando hasFragment=true');
  assert.deepEqual(capturedPipeDesc.fragment.targets, [], 'targets debe ser [] cuando colorFormat es null');
  assert.equal(capturedPipeDesc.depthStencil?.format, 'depth24plus');
});

test('Shaders y backends corrigen mallas espejadas (vModelSign + inversión de cullMode)', async () => {
  const { Mesh, BoxGeometry, StandardMaterial } = await import('../made3d.module.js');
  const { HOLOGRAM_FRAG, MATCAP_FRAG, FRESNEL_FRAG } = await import('../src/shaders/GLSL/stylized.js');
  const { HOLOGRAM_WGSL, MATCAP_WGSL, FRESNEL_WGSL } = await import('../src/shaders/WGSL/stylized.js');
  const { compileShaderGraph } = await import('../src/shaders/ShaderNodeCompiler.js');
  const { createDefaultShaderGraph } = await import('../src/shaders/ShaderNodeRegistry.js');
  const { GL2Backend } = await import('../src/render/WebGL2/GL2Backend.js');
  const { GPUBackend } = await import('../src/render/WebGPU/GPUBackend.js');

  for (const src of [STANDARD_FRAG, STANDARD_WGSL, TOON_FRAG, TOON_WGSL, HOLOGRAM_FRAG, HOLOGRAM_WGSL, MATCAP_FRAG, MATCAP_WGSL, FRESNEL_FRAG, FRESNEL_WGSL, DISSOLVE_FRAG, DISSOLVE_WGSL]) {
    assert.match(src, /vModelSign/, 'Shader debe transportar signo del determinante de modelo');
    assert.match(src, /m3dFront/, 'Shader debe compensar front_facing según signo de modelo');
  }

  const compiledNode = compileShaderGraph(createDefaultShaderGraph('principled'));
  assert.match(compiledNode.vertexShader, /m3dModelDetSign/);
  assert.match(compiledNode.fragmentShader, /m3dFront/);
  assert.match(compiledNode.wgslShader, /m3dModelDetSign/);
  assert.match(compiledNode.wgslShader, /m3dFront/);

  // Verificar GL2Backend.drawItem invierte gl.cullFace en malla espejada (scale.x = -1)
  const cullCalls = [];
  const fakeGl2 = Object.create(GL2Backend.prototype);
  fakeGl2.gl = {
    BACK: 1029,
    FRONT: 1028,
    CULL_FACE: 2884,
    DEPTH_TEST: 2929,
    BLEND: 3042,
    FUNC_ADD: 32774,
    SRC_ALPHA: 770,
    ONE_MINUS_SRC_ALPHA: 771,
    ONE: 1,
    enable() {},
    disable() {},
    useProgram() {},
    uniformMatrix4fv() {},
    uniformMatrix3fv() {},
    cullFace(mode) { cullCalls.push(mode); },
    depthMask() {},
    blendEquation() {},
    blendFuncSeparate() {},
  };
  fakeGl2._nm = new Float32Array(9);
  fakeGl2._st = { blend: null, depthTest: null, depthWrite: null, side: null };
  fakeGl2._cur = null;
  fakeGl2._lastMat = null;
  fakeGl2._lastMatProg = null;
  fakeGl2.renderer = {
    _isGpuSkin: () => false,
    _hasMorph: () => false,
    _fogOn: false,
    neutralLighting: false,
    _shadowOn: false,
    _detailMapsOn: true,
    _globals: {},
    _lightU: {},
    _frame: 1,
  };
  fakeGl2.res = {
    getGeometry: () => ({ vao: {}, count: 3 }),
    useProgram() {},
  };
  fakeGl2._getProgram = () => ({ uniforms: [], samplers: [] });
  fakeGl2._upload = () => {};
  fakeGl2._uploadSamplers = () => {};
  fakeGl2._setObjectUniforms = () => {};
  fakeGl2._issue = () => {};

  const mat = new StandardMaterial({ color: 0xffffff, side: 'front' });
  const normalMesh = new Mesh(new BoxGeometry(1, 1, 1), mat);
  normalMesh.updateMatrixWorld();
  const mirroredMesh = new Mesh(new BoxGeometry(1, 1, 1), mat);
  mirroredMesh.scale.set(-1, 1, 1);
  mirroredMesh.updateMatrixWorld();

  fakeGl2.drawItem({ mesh: normalMesh, material: mat });
  fakeGl2.drawItem({ mesh: mirroredMesh, material: mat });
  assert.deepEqual(cullCalls, [1029, 1028], 'GL2Backend debe cambiar gl.BACK a gl.FRONT en escala negativa');

  // Verificar GPUBackend.endMainPass invierte cullMode en malla espejada
  const gpuCullModes = [];
  const fakePass = { setViewport() {}, setBindGroup() {}, setPipeline() {}, end() {} };
  const fakeGpu = Object.create(GPUBackend.prototype);
  fakeGpu.renderer = {
    neutralLighting: false,
    _colorSpace: 'srgb',
    _fogOn: false,
    _shadowOn: false,
    _detailMapsOn: true,
    _skyOn: false,
    _quality: 'low',
    isMobile: true,
    _globals: { uEnvHasMap: 0, uEnvMap: null },
    _frame: 1,
    _isGpuSkin: () => false,
    _hasMorph: () => false,
    info: { calls: 0, triangles: 0, lines: 0, points: 0 },
    domElement: { width: 64, height: 64 },
  };
  fakeGpu.device = {
    createCommandEncoder: () => ({ beginRenderPass: () => fakePass, finish: () => ({}) }),
    queue: { submit() {} },
  };
  fakeGpu.presentationFormat = 'bgra8unorm';
  fakeGpu.context = { getCurrentTexture: () => ({ width: 64, height: 64, createView: () => ({}) }) };
  fakeGpu.pipes = {
    getRenderPipeline(opts) {
      gpuCullModes.push(opts.cullMode);
      return { pipeline: {}, slotNames: ['position'] };
    },
  };
  fakeGpu.res = {
    getMainDepthView: () => ({}),
    getGeometry: () => ({ attrInfo: { hasNormal: true, hasUv: false, colorSize: 0, hasUv1: false } }),
    objArena: { alloc: () => ({ slabIdx: 0, buffer: {}, dynamicOffset: 0 }) },
    matArena: { alloc: () => ({ dynamicOffset: 0 }) },
    beginFrame() {},
    flushArenas() {},
    writeMaterialUniforms() {},
    getGroup1BindGroup: () => ({}),
    getGroup2BindGroup: () => ({}),
  };
  fakeGpu._writeObjectUniforms = () => {};
  fakeGpu._getTexMask = () => 0;
  fakeGpu._uploadGlobals = () => {};
  fakeGpu._createGroup0 = () => ({});
  fakeGpu._resolveWgslTemplate = () => ({ template: '', custom: false });
  fakeGpu._bindVertexAndDraw = () => {};
  fakeGpu._pendingDraws = [];
  fakeGpu._shadowDraws = [];
  fakeGpu._clearRGB = [0, 0, 0];

  fakeGpu.beginMainPass([0, 0, 0], null);
  fakeGpu.drawItem({ mesh: normalMesh, material: mat });
  fakeGpu.drawItem({ mesh: mirroredMesh, material: mat });
  fakeGpu.endMainPass();
  assert.deepEqual(gpuCullModes, ['back', 'front'], 'GPUBackend debe cambiar cullMode de back a front en escala negativa');
});

test('Shaders PBR (GLSL y WGSL) escalan reflejo especular y Fresnel kD con uSpecular / extraColor1.w', async () => {
  const { buildSource } = await import('../src/shaders/GLSL/prelude.js');
  const glslPbr = buildSource('fragment', STANDARD_FRAG, { USE_PBR: 1, USE_SHADOW: 1 }, false, false);
  assert.match(glslPbr, /float specScale = max\(uSpecular, 0\.0\);/);
  assert.match(glslPbr, /vec3 F_eff = min\(F \* specScale, vec3\(1\.0\)\);/);
  assert.match(glslPbr, /vec3 kD = \(vec3\(1\.0\) - F_eff\) \* \(1\.0 - metal\);/);
  assert.match(glslPbr, /vec3 F_ibl_eff = min\(F_ibl \* specScale, vec3\(1\.0\)\);/);
  assert.match(glslPbr, /specOcc \* specScale;/);

  const wgslPbr = preprocessWgsl(`${WGSL_PRELUDE}\n${STANDARD_WGSL}`, { USE_PBR: 1, USE_SHADOW: 1 });
  assert.match(wgslPbr, /let specScale = max\(uMat\.extraColor1\.w, 0\.0\);/);
  assert.match(wgslPbr, /let F_eff = min\(F \* specScale, vec3<f32>\(1\.0\)\);/);
  assert.match(wgslPbr, /let kD = \(vec3<f32>\(1\.0\) - F_eff\) \* \(1\.0 - metal\);/);
  assert.match(wgslPbr, /let F_ibl_eff = min\(F_ibl \* specScale, vec3<f32>\(1\.0\)\);/);
  assert.match(wgslPbr, /specOcc \* specScale;/);
  assert.ok(!wgslPbr.includes('#ifdef') && !wgslPbr.includes('#endif'));
});

test('GLTFLoader mantiene specular=1 en PBR por defecto y Object3D + GL2Backend + KeyframeTracks soportan receiveShadow, specular y alphaTest', async () => {
  const { Object3D, Mesh, BoxGeometry, StandardMaterial } = await import('../made3d.module.js');
  const { GLTFLoader } = await import('../src/loaders/GLTFLoader.js');
  const { GL2Backend } = await import('../src/render/WebGL2/GL2Backend.js');
  const { readObjectPropertyValues, applyAnimatedProperty } = await import('../src/animation/KeyframeTracks.js');

  const posBytes = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
  const uri = `data:application/octet-stream;base64,${Buffer.from(posBytes).toString('base64')}`;
  const gltf = await new GLTFLoader().parse({
    asset: { version: '2.0' },
    buffers: [{ uri, byteLength: posBytes.byteLength }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
    materials: [
      {
        name: 'FurCardPBR',
        pbrMetallicRoughness: { baseColorFactor: [1, 0.5, 0.7, 1], metallicFactor: 0, roughnessFactor: 0.45 },
        alphaMode: 'MASK',
        alphaCutoff: 0.4,
        doubleSided: true,
      },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0,
  });
  let gltfMat = null;
  gltf.scene.traverse((n) => {
    if (n.isMesh && n.material && !gltfMat) gltfMat = n.material;
  });
  assert.ok(gltfMat);
  assert.equal(gltfMat.hasPbr, true);
  assert.equal(gltfMat.specular, 1);
  assert.equal(gltfMat.alphaTest, 0.4);
  assert.equal(gltfMat.side, 'double');

  const group = new Object3D();
  const childA = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff, hasPbr: true }));
  const childB = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xffffff, hasPbr: true }));
  group.add(childA, childB);

  assert.equal(group.hasShadowReceiver(), true);
  group.setReceiveShadowRecursive(false);
  assert.equal(group.receiveShadow, false);
  assert.equal(childA.receiveShadow, false);
  assert.equal(childB.receiveShadow, false);
  assert.equal(group.hasShadowReceiver(), false);

  assert.deepEqual(readObjectPropertyValues(group, 'receiveShadow'), [0]);
  assert.equal(applyAnimatedProperty(group, 'receiveShadow', 1), true);
  assert.equal(group.hasShadowReceiver(), true);

  assert.equal(applyAnimatedProperty(childA, 'material.specular', 0.2), true);
  assert.equal(childA.material.specular, 0.2);
  assert.equal(applyAnimatedProperty(childA, 'material.alphaTest', 0.55), true);
  assert.equal(childA.material.alphaTest, 0.55);

  const shadowFlags = [];
  const fakeGl2 = Object.create(GL2Backend.prototype);
  fakeGl2.gl = { useProgram() {}, uniformMatrix4fv() {}, uniformMatrix3fv() {} };
  fakeGl2._nm = new Float32Array(9);
  fakeGl2._st = {};
  fakeGl2._cur = null;
  fakeGl2._lastMat = null;
  fakeGl2._lastMatProg = null;
  fakeGl2.renderer = { _isGpuSkin: () => false, _hasMorph: () => false, _frame: 1, _globals: {} };
  fakeGl2.res = { getGeometry: () => ({ vao: {}, count: 3 }) };
  fakeGl2._getProgram = (m, inst, noShadow) => {
    shadowFlags.push(Boolean(noShadow));
    return { uniforms: [], samplers: [], program: {}, frame: 1 };
  };
  fakeGl2._upload = () => {};
  fakeGl2._uploadSamplers = () => {};
  fakeGl2._setState = () => {};
  fakeGl2._issue = () => {};

  childA.receiveShadow = false;
  childB.receiveShadow = true;
  fakeGl2.drawItem({ mesh: childA, material: childA.material });
  fakeGl2.drawItem({ mesh: childB, material: childB.material });
  assert.deepEqual(shadowFlags, [true, false]);
});

test('Controles de Material en studio.html y material.js exponen reflejo especular, modo alfa, recorte alfa, caras y recibir sombra', async () => {
  const { default: fs } = await import('node:fs');
  const { default: path } = await import('node:path');
  const { Mesh, BoxGeometry, StandardMaterial, Object3D } = await import('../made3d.module.js');

  const html = fs.readFileSync(path.resolve('studio.html'), 'utf8');
  for (const id of ['mat-specular', 'mat-alpha-mode', 'mat-alpha-test', 'mat-side', 'obj-receive-shadow']) {
    assert.ok(html.includes(`id="${id}"`), `studio.html debe incluir #${id}`);
  }

  const makeEl = (id) => {
    const listeners = new Map();
    const elObj = {
      id,
      value: '',
      textContent: '',
      checked: false,
      hidden: false,
      disabled: false,
      style: { setProperty() {} },
      classList: { toggle() {}, add() {}, remove() {} },
      dataset: {},
      options: [],
      querySelectorAll: () => [],
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type) {
        const evt = { target: elObj };
        for (const fn of listeners.get(type) || []) fn(evt);
      },
    };
    if (id === 'mat-shader-type') {
      elObj.options = [{ value: 'standard' }, { value: 'basic' }, { value: 'toon' }];
    }
    return elObj;
  };

  const prevDoc = globalThis.document;
  globalThis.document = {
    activeElement: null,
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };

  const { dom } = await import('../editor/dom.js');
  const { sceneStore } = await import('../editor/store.js');
  const { syncMaterialInspectorControls, bindMaterialInspectorControls } = await import('../editor/ui/inspector/material.js');
  const { syncSelectedUI } = await import('../editor/ui/objectInspector.js');

  const domKeys = [
    'matShaderType', 'matColor', 'rowMatShininess', 'matShininess', 'matShininessVal',
    'rowMatSpecular', 'matSpecular', 'matSpecularVal', 'matPbrBlock', 'matPbr', 'matPbrControls',
    'matRoughness', 'matRoughnessVal', 'matMetalness', 'matMetalnessVal', 'matNormalScale', 'matNormalScaleVal',
    'matAoIntensity', 'matAoIntensityVal', 'matEnvIntensity', 'matEnvIntensityVal',
    'rowMatAlphaMode', 'matAlphaMode', 'rowMatAlphaTest', 'matAlphaTest', 'matAlphaTestVal',
    'matOpacity', 'matOpacityVal', 'rowMatSide', 'matSide', 'matWireframe',
    'objCastShadow', 'objReceiveShadow', 'shaderParams',
  ];
  const prevDomValues = new Map();
  for (const k of domKeys) {
    prevDomValues.set(k, dom[k]);
    const id = k === 'matShaderType' ? 'mat-shader-type' : k;
    dom[k] = makeEl(id);
  }

  const prevSelected = sceneStore.selected;
  const prevSelectedList = sceneStore.selectedList;
  try {
    const mat = new StandardMaterial({ color: 0xffffff, hasPbr: true, transparent: true, specular: 1 });
    const group = new Object3D();
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), mat);
    group.add(mesh);
    sceneStore.selected = group;
    sceneStore.selectedList = [group];

    bindMaterialInspectorControls({});
    syncMaterialInspectorControls(mat);
    syncSelectedUI();

    assert.equal(dom.matAlphaMode.value, 'blend');
    assert.equal(dom.rowMatAlphaTest.hidden, true);
    assert.equal(dom.matSpecular.value, '1');
    assert.equal(dom.objReceiveShadow.checked, true);

    // Cambiar a Recorte alfa (Cutout) para pelaje
    dom.matAlphaMode.value = 'mask';
    dom.matAlphaMode.dispatch('change');
    assert.equal(mat.transparent, false);
    assert.equal(mat.depthWrite, true);
    assert.equal(mat.alphaTest, 0.5);
    assert.equal(dom.rowMatAlphaTest.hidden, false);

    // Ajustar recorte alfa, reflejo especular, doble cara y desactivar recepción de sombra
    dom.matAlphaTest.value = '0.35';
    dom.matAlphaTest.dispatch('input');
    assert.equal(mat.alphaTest, 0.35);

    dom.matSpecular.value = '0.15';
    dom.matSpecular.dispatch('input');
    assert.ok(Math.abs(mat.specular - 0.15) < 1e-6);

    dom.matSide.value = 'double';
    dom.matSide.dispatch('change');
    assert.equal(mat.side, 'double');

    dom.objReceiveShadow.checked = false;
    dom.objReceiveShadow.dispatch('change');
    assert.equal(mesh.receiveShadow, false);
    assert.equal(group.hasShadowReceiver(), false);
  } finally {
    sceneStore.selected = prevSelected;
    sceneStore.selectedList = prevSelectedList;
    for (const [k, v] of prevDomValues) dom[k] = v;
    globalThis.document = prevDoc;
  }
});


