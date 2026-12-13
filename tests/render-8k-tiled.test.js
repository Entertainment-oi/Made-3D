import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Renderer } from '../src/render/Renderer.js';
import { Scene } from '../src/core/Scene.js';
import { PerspectiveCamera } from '../src/cameras/Camera.js';
import { DirectionalLight } from '../src/lights/Lights.js';
import { Object3D } from '../src/core/Object3D.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function createMockBackend(r, capSize = 4096, tracker = {}) {
  tracker.offCalls = [];
  tracker.ssaaCalls = [];
  tracker.mainPassProjections = [];
  tracker.endOffCount = 0;

  return {
    type: 'webgpu',
    supportsNativeSsaa: true,
    supportsOffscreenCapture: true,
    isContextLost: () => false,
    getCapabilities: () => ({
      maxTextureSize: capSize,
      maxRenderbufferSize: capSize,
      maxViewportWidth: capSize,
      maxViewportHeight: capSize,
    }),
    getShadowMapSize: (l) => (l?.shadow?.mapSize || 1024) * (r.shadowScale || 1),
    beginOffscreenCapture(w, h, opts) {
      tracker.offCalls.push({ w, h, opts });
      return true;
    },
    beginSsaaPass(idx, count) {
      tracker.ssaaCalls.push([idx, count]);
    },
    endOffscreenCapture() {
      tracker.endOffCount++;
    },
    renderShadowMap: () => ({ texture: {}, matrix: r._globals.uShadowMatrix, size: 2048 }),
    reuseShadowMap: () => ({ texture: {}, matrix: r._globals.uShadowMatrix, size: 2048 }),
    beginMainPass() {
      tracker.mainPassProjections.push(new Float32Array(r._globals.uProjection));
    },
    drawItem() {},
    endMainPass() {},
    copyCanvasTo2D() {},
  };
}

function projectNdc(projMat, vx, vy, vz) {
  const x = projMat[0] * vx + projMat[4] * vy + projMat[8] * vz + projMat[12];
  const y = projMat[1] * vx + projMat[5] * vy + projMat[9] * vz + projMat[13];
  const w = projMat[3] * vx + projMat[7] * vy + projMat[11] * vz + projMat[15];
  return [x / w, y / w];
}

test('PerspectiveCamera.getSafeRenderSize conserva 8K (7680x4320) por defecto y recorta cuando allowTiled=false', () => {
  const cam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
  cam.renderWidth = 7680;
  cam.renderHeight = 4320;

  const r = new Renderer({
    _deferBackend: true,
    canvas: { width: 640, height: 360, clientWidth: 640, clientHeight: 360, style: {} },
  });
  r.isMobile = true;
  r.backend = createMockBackend(r, 4096);

  const photoSize = cam.getSafeRenderSize(r);
  assert.equal(photoSize.width, 7680);
  assert.equal(photoSize.height, 4320);
  assert.equal(photoSize.clamped, false);

  const videoSize = cam.getSafeRenderSize(r, { allowTiled: false });
  assert.ok(videoSize.width <= 4096);
  assert.ok(videoSize.height <= 4096);
  assert.equal(videoSize.clamped, true);
});

test('Renderer._computeTiledCapturePlan divide 8K en mosaicos seguros para escritorio y móvil', () => {
  const r = new Renderer({
    _deferBackend: true,
    canvas: { width: 640, height: 360, clientWidth: 640, clientHeight: 360, style: {} },
  });

  // Desktop 8K with 8192 cap -> 2x2 tiles (3840x2160)
  r.isMobile = false;
  r.backend = createMockBackend(r, 8192);
  const desktopPlan = r._computeTiledCapturePlan(7680, 4320);
  assert.ok(desktopPlan);
  assert.equal(desktopPlan.cols, 2);
  assert.equal(desktopPlan.rows, 2);
  assert.equal(desktopPlan.tiles.length, 4);
  for (const t of desktopPlan.tiles) {
    assert.equal(t.w, 3840);
    assert.equal(t.h, 2160);
  }

  // 4K on 4096 GPU stays single-pass
  r.backend = createMockBackend(r, 4096);
  assert.equal(r._computeTiledCapturePlan(3840, 2160), null);

  // Mobile 8K with 4096 cap -> 4x3 tiles (1920x1440 <= 2048)
  r.isMobile = true;
  const mobilePlan = r._computeTiledCapturePlan(7680, 4320);
  assert.ok(mobilePlan);
  assert.equal(mobilePlan.cols, 4);
  assert.equal(mobilePlan.rows, 3);
  assert.equal(mobilePlan.tiles.length, 12);
  for (const t of mobilePlan.tiles) {
    assert.ok(t.w <= 2048);
    assert.ok(t.h <= 2048);
  }
});

test('Renderer.captureBlob renderiza 8K por mosaicos con sub-frustum exacto, progreso y restauración limpia', async () => {
  const r = new Renderer({
    _deferBackend: true,
    canvas: { width: 640, height: 360, clientWidth: 640, clientHeight: 360, style: {} },
  });
  r.isMobile = false;
  r.detailMapsEnabled = false;
  r.shadowScale = 1;

  const tracker = {};
  r.backend = createMockBackend(r, 4096, tracker);

  const scene = new Scene();
  const sun = new DirectionalLight(0xffffff, 1.5);
  sun.castShadow = true;
  scene.add(sun);

  const helper = new Object3D();
  helper.isCameraHelper = true;
  helper.visible = true;
  scene.add(helper);

  const cam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
  cam.updateProjection();
  const origProj = new Float32Array(cam.projectionMatrix.elements);

  const drawCalls = [];
  const outCanvas = {
    width: 0,
    height: 0,
    getContext() {
      return {
        drawImage(cv, sx, sy, sw, sh, dx, dy, dw, dh) {
          drawCalls.push({ sx, sy, sw, sh, dx, dy, dw, dh });
        },
        clearRect() {},
      };
    },
    toBlob(cb) {
      cb({ size: 8000, type: 'image/png' });
    },
  };

  let beforeCalls = 0;
  let afterCalls = 0;
  const progress = [];

  const blob = await r.captureBlob(scene, cam, 7680, 4320, {
    targetCanvas: outCanvas,
    supersample: 1, // keep projection matrices clean without jitter for exact frustum check
    onBeforeCapture() {
      beforeCalls++;
    },
    onAfterCapture() {
      afterCalls++;
    },
    onProgress(done, total) {
      progress.push([done, total]);
    },
  });

  assert.equal(blob.size, 8000);
  assert.equal(outCanvas.width, 7680);
  assert.equal(outCanvas.height, 4320);
  assert.equal(beforeCalls, 1, 'onBeforeCapture solo debe ejecutarse una vez por captura');
  assert.equal(afterCalls, 1, 'onAfterCapture solo debe ejecutarse una vez por captura');
  assert.equal(tracker.offCalls.length, 4);
  for (const call of tracker.offCalls) {
    assert.equal(call.w, 3840);
    assert.equal(call.h, 2160);
  }
  assert.deepEqual(progress, [
    [1, 4],
    [2, 4],
    [3, 4],
    [4, 4],
  ]);
  assert.deepEqual(drawCalls, [
    { sx: 0, sy: 0, sw: 3840, sh: 2160, dx: 0, dy: 0, dw: 3840, dh: 2160 },
    { sx: 0, sy: 0, sw: 3840, sh: 2160, dx: 3840, dy: 0, dw: 3840, dh: 2160 },
    { sx: 0, sy: 0, sw: 3840, sh: 2160, dx: 0, dy: 2160, dw: 3840, dh: 2160 },
    { sx: 0, sy: 0, sw: 3840, sh: 2160, dx: 3840, dy: 2160, dw: 3840, dh: 2160 },
  ]);

  // Verify sub-frustum crop maps full-camera quadrant centers to tile centers (0, 0) NDC
  // Point at z = -10 whose full-NDC is (-0.5, +0.5) = center of top-left tile (tile 0)
  const p0 = [
    (-0.5 * 10) / origProj[0],
    (0.5 * 10) / origProj[5],
    -10,
  ];
  const [ndc0x, ndc0y] = projectNdc(tracker.mainPassProjections[0], p0[0], p0[1], p0[2]);
  assert.ok(Math.abs(ndc0x) < 1e-4, `top-left quadrant center x=${ndc0x}`);
  assert.ok(Math.abs(ndc0y) < 1e-4, `top-left quadrant center y=${ndc0y}`);

  // Point at full-NDC (+0.5, -0.5) = center of bottom-right tile (tile 3)
  const p3 = [
    (0.5 * 10) / origProj[0],
    (-0.5 * 10) / origProj[5],
    -10,
  ];
  const [ndc3x, ndc3y] = projectNdc(tracker.mainPassProjections[3], p3[0], p3[1], p3[2]);
  assert.ok(Math.abs(ndc3x) < 1e-4, `bottom-right quadrant center x=${ndc3x}`);
  assert.ok(Math.abs(ndc3y) < 1e-4, `bottom-right quadrant center y=${ndc3y}`);

  // Default 8K SSAA uses 8x when supersample isn't overridden
  const trackerSsaa = {};
  r.isMobile = true;
  r.backend = createMockBackend(r, 4096, trackerSsaa);
  const mobileProgress = [];
  await r.captureBlob(scene, cam, 7680, 4320, {
    targetCanvas: outCanvas,
    onProgress(done, total) {
      mobileProgress.push([done, total]);
    },
  });
  assert.equal(trackerSsaa.offCalls.length, 12);
  assert.equal(trackerSsaa.offCalls[0].opts.supersample, 8);
  assert.equal(mobileProgress.length, 12);
  assert.deepEqual(mobileProgress[11], [12, 12]);

  // Verify full state restoration
  assert.equal(helper.visible, true);
  assert.equal(r.detailMapsEnabled, false);
  assert.equal(r.shadowScale, 1);
  for (let i = 0; i < 16; i++) {
    assert.ok(Math.abs(cam.projectionMatrix.elements[i] - origProj[i]) < 1e-6);
  }
});

test('studio.html y diccionario i18n incluyen el preset 8K UHD (7680×4320) y barra de progreso de imagen', () => {
  const studioHtml = fs.readFileSync(path.join(rootDir, 'studio.html'), 'utf8');
  assert.ok(
    studioHtml.includes('<option value="7680x4320">8K UHD (7680×4320)</option>'),
    'studio.html debe incluir la opción 8K UHD (7680×4320)'
  );
  assert.ok(
    studioHtml.includes('id="render-progress"') && studioHtml.includes('id="render-progress-fill"'),
    'studio.html debe incluir la barra de progreso #render-progress'
  );
  const css = fs.readFileSync(path.join(rootDir, 'styles/base.css'), 'utf8');
  assert.ok(css.includes('.render-progress') && css.includes('.render-progress-fill'));
  const domSrc = fs.readFileSync(path.join(rootDir, 'editor/dom.js'), 'utf8');
  assert.ok(domSrc.includes("renderProgress: 'render-progress'"));
  const dictSource = fs.readFileSync(path.join(rootDir, 'editor/ui/i18nDictionary.js'), 'utf8');
  assert.ok(
    dictSource.includes("'8K UHD (7680×4320)'"),
    'i18nDictionary.js debe incluir 8K UHD (7680×4320)'
  );
  assert.ok(dictSource.includes("'Renderizando imagen...'"));
});

test('EnvironmentLoader genera halfData float16 sin bandas 8-bit y shaders de cielo aplican crop + dithering', async () => {
  const { createProceduralEnvironment } = await import('../src/modules/environment.js');
  const { SKY_WGSL } = await import('../src/shaders/WGSL/builtin.js');
  const { SKY_FRAG } = await import('../src/shaders/GLSL/builtin.js');
  const { SSAA_RESOLVE_WGSL } = await import('../src/shaders/WGSL/compute.js');

  for (const preset of ['night', 'sunset', 'studio']) {
    const tex = createProceduralEnvironment(preset, 64, 32);
    for (const mip of tex.mipmaps) {
      assert.ok(mip.data instanceof Uint8Array);
      assert.ok(mip.halfData instanceof Uint16Array);
      assert.equal(mip.halfData.length, mip.width * mip.height * 4);
    }
    // Night sky has very low linear values (0.002..0.036); float16 keeps hundreds of unique codes instead of <=10 Uint8 codes
    const nightBlueF16 = new Set();
    const mip0 = tex.mipmaps[0];
    for (let i = 0; i < mip0.width * mip0.height; i++) {
      nightBlueF16.add(mip0.halfData[i * 4 + 2]);
    }
    assert.ok(nightBlueF16.size > 40, `${preset} debe tener gradiente suave float16 (valores únicos=${nightBlueF16.size})`);
  }

  assert.ok(SKY_WGSL.includes('uGlobals.projection[2][0]') && SKY_WGSL.includes('uGlobals.projection[2][1]'));
  assert.ok(SKY_FRAG.includes('uProjection[2][0]') && SKY_FRAG.includes('uProjection[2][1]'));
  assert.ok(SKY_WGSL.includes('0.06711056'), 'SKY_WGSL debe incluir dithering IGN');
  assert.ok(SKY_FRAG.includes('0.06711056'), 'SKY_FRAG debe incluir dithering IGN');
  assert.ok(SSAA_RESOLVE_WGSL.includes('0.06711056'), 'SSAA_RESOLVE_WGSL debe incluir dithering IGN');
});

test('Renderer.captureBlob reporta onStepProgress tanto en capturas de un paso (1080p) como en mosaicos (8K)', async () => {
  const r = new Renderer({
    _deferBackend: true,
    canvas: { width: 640, height: 360, clientWidth: 640, clientHeight: 360, style: {} },
  });
  const tracker = {};
  r.backend = createMockBackend(r, 4096, tracker);

  const scene = new Scene();
  const cam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
  const outCanvas = {
    width: 0,
    height: 0,
    toBlob(cb) { cb({ size: 512, type: 'image/png' }); },
  };

  const singleSteps = [];
  await r.captureBlob(scene, cam, 1920, 1080, {
    targetCanvas: outCanvas,
    onStepProgress(step) {
      singleSteps.push(step);
    },
  });
  // Initial 0 + 4 SSAA passes + 1 encode
  assert.equal(singleSteps[0].mode, 'pass');
  assert.equal(singleSteps[0].fraction, 0);
  assert.deepEqual(
    singleSteps.filter((s) => s.mode === 'pass' && s.pass > 0).map((s) => [s.pass, s.passes]),
    [[1, 4], [2, 4], [3, 4], [4, 4]]
  );
  assert.equal(singleSteps[singleSteps.length - 1].mode, 'encode');
  assert.equal(singleSteps[singleSteps.length - 1].fraction, 1);

  const tiledSteps = [];
  await r.captureBlob(scene, cam, 7680, 4320, {
    targetCanvas: outCanvas,
    onStepProgress(step) {
      tiledSteps.push(step);
    },
  });
  const tileRenderSteps = tiledSteps.filter((s) => s.mode === 'tile' && s.pass > 0);
  assert.equal(tileRenderSteps.length, 32); // 4 tiles x 8 SSAA
  assert.equal(tiledSteps[tiledSteps.length - 1].mode, 'encode');
});

