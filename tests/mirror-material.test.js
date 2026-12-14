import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  Scene,
  Mesh,
  PlaneGeometry,
  SphereGeometry,
  BoxGeometry,
  PerspectiveCamera,
  StandardMaterial,
  Mat4,
} from '../made3d.module.js';
import {
  MirrorMaterial,
  convertMaterial,
  applyMaterialType,
} from '../src/modules/stylized.js';
import { Renderer } from '../src/render/Renderer.js';
import { RenderTarget } from '../src/render/RenderTarget.js';
import {
  detectMirrorPlane,
  computeWorldMirrorPlane,
  detectWorldMirrorPlane,
  computeMirrorParallaxRadius,
  buildReflectionMatrix,
  applyObliqueNearPlane,
} from '../src/render/rendererHelpers.js';
import { buildSource } from '../src/shaders/GLSL/prelude.js';
import { MIRROR_VERT, MIRROR_FRAG } from '../src/shaders/GLSL/stylized.js';
import { preprocessWgsl, WGSL_PRELUDE } from '../src/shaders/WGSL/prelude.js';
import { MIRROR_WGSL } from '../src/shaders/WGSL/stylized.js';
import { getTexMask } from '../src/render/WebGPU/GPUBackendHelpers.js';
import { writeMaterialUniformSlot } from '../src/render/WebGPU/GPUArenas.js';
import { GLTFExporter } from '../src/exporters/GLTFExporter.js';
import { serializeMaterialPool, deserializeMaterialEntry } from '../editor/project/serializer/materials.js';
import { NUMBER_PROPS } from '../src/animation/KeyframeTracks.js';
import { PROP_LABELS } from '../editor/animation/constants.js';
import { ES_TO_EN } from '../editor/ui/i18nDictionary.js';

function createMockMirrorRenderer() {
  const passes = [];
  const disposedRts = [];
  const r = new Renderer({ _deferBackend: true, canvas: {} });
  r.backend = {
    type: 'webgl2',
    isContextLost: () => false,
    getCapabilities: () => ({
      maxTextureSize: 4096,
      maxRenderbufferSize: 4096,
      maxViewportWidth: 4096,
      maxViewportHeight: 4096,
    }),
    getShadowMapSize: () => 1024,
    prepareRenderTarget: () => {},
    renderShadowMap: () => null,
    beginMainPass: (clearRGB, rt, targetRect) => {
      passes.push({
        rt,
        targetRect: targetRect ? { ...targetRect } : null,
        invertCulling: r._invertFaceCulling,
        renderingReflection: r._renderingReflection,
        drawnMeshes: [],
      });
    },
    drawSky: () => {},
    drawItem: (item) => {
      const cur = passes[passes.length - 1];
      if (cur && item?.mesh) cur.drawnMeshes.push(item.mesh);
    },
    endMainPass: () => {},
    dispose: () => {},
  };
  return { renderer: r, passes, disposedRts };
}

test('MirrorMaterial expone defaults, defines dinámicos, uniformes y clone()', () => {
  const mat = new MirrorMaterial();
  assert.equal(mat.type, 'mirror');
  assert.equal(mat.isMirrorMaterial, true);
  assert.equal(mat.lit, true);
  assert.equal(mat.reflectivity, 0.92);
  assert.equal(mat.roughness, 0.02);
  assert.equal(mat.fresnel, 0.35);
  assert.equal(mat.reflectionMode, 'auto');
  assert.equal(mat.resolution, 512);
  assert.equal(mat.getDefines().USE_REFLECTIONMAP, undefined);

  const rt = new RenderTarget(256, 256, { colorSpace: 'srgb' });
  const prevKey = mat.programKey;
  mat.reflectionMap = rt.texture;
  assert.equal(mat.getDefines().USE_REFLECTIONMAP, 1);
  assert.notEqual(mat.programKey, prevKey);

  mat.reflectivity = 0.78;
  mat.roughness = 0.14;
  mat.fresnel = 0.6;
  mat.distortion = 0.04;
  mat._mirrorModeCode = 1;
  mat.updateUniforms();
  assert.equal(mat.uniforms.uReflectionMap, rt.texture);
  assert.equal(mat.uniforms.uReflectivity, 0.78);
  assert.equal(mat.uniforms.uRoughness, 0.14);
  assert.equal(mat.uniforms.uFresnel, 0.6);
  assert.equal(mat.uniforms.uDistortion, 0.04);
  assert.equal(mat.uniforms.uMirrorMode, 1);

  const copy = mat.clone({ reflectivity: 0.55 });
  assert.equal(copy.isMirrorMaterial, true);
  assert.equal(copy.reflectivity, 0.55);
  assert.equal(copy.roughness, 0.14);
  assert.equal(copy.reflectionMap, null, 'reflectionMap efímero no se comparte al clonar');
  rt.dispose();
});

test('convertMaterial, applyMaterialType, serializador y GLTFExporter soportan MirrorMaterial', async () => {
  const std = new StandardMaterial({ color: 0xe2e8f0, hasPbr: true, roughness: 0.2 });
  const mesh = new Mesh(new PlaneGeometry(2, 2), std);
  applyMaterialType(mesh, 'mirror');
  assert.equal(mesh.material.type, 'mirror');
  assert.equal(mesh.material.isMirrorMaterial, true);
  assert.ok(mesh.material.roughness <= 0.1);

  mesh.material.reflectivity = 0.84;
  mesh.material.roughness = 0.11;
  mesh.material.fresnel = 0.5;
  mesh.material.distortion = 0.03;
  mesh.material.reflectionMode = 'planar';
  mesh.material.resolution = 1024;
  mesh.material.reflectionMap = new RenderTarget(128, 128).texture;

  const matPool = [];
  const matMap = new Map();
  const texPool = [];
  const texMap = new Map();
  const idx = serializeMaterialPool(matPool, matMap, texPool, texMap, mesh.material);
  assert.equal(idx, 0);
  assert.equal(matPool[0].type, 'mirror');
  assert.equal(matPool[0].reflectionMode, 'planar');
  assert.equal(matPool[0].resolution, 1024);

  const restored = deserializeMaterialEntry(matPool[0], []);
  assert.equal(restored.type, 'mirror');
  assert.equal(restored.isMirrorMaterial, true);
  assert.equal(restored.reflectivity, 0.84);
  assert.equal(restored.roughness, 0.11);
  assert.equal(restored.fresnel, 0.5);
  assert.equal(restored.distortion, 0.03);
  assert.equal(restored.reflectionMode, 'planar');
  assert.equal(restored.resolution, 1024);
  assert.equal(restored.reflectionMap, null);

  const backToStd = convertMaterial(restored, 'standard');
  assert.equal(backToStd.type, 'standard');

  const scene = new Scene();
  scene.add(mesh);
  const exporter = new GLTFExporter();
  const gltf = await exporter.parseGLTF(scene);
  const gltfMat = gltf.materials[0];
  assert.ok(gltfMat.pbrMetallicRoughness.metallicFactor >= 0.85);
  assert.ok(gltfMat.pbrMetallicRoughness.roughnessFactor <= 0.45);
});

test('Shaders GLSL y WGSL de espejo preprocesan correctamente con y sin uReflectionMap y empaquetan uniformes GPU', () => {
  const defsWith = { USE_REFLECTIONMAP: 1, USE_SHADOW: 1, USE_FOG: 1, USE_INSTANCING: 1 };
  const vert = buildSource('vertex', MIRROR_VERT, defsWith, false, false, false, false);
  const frag = buildSource('fragment', MIRROR_FRAG, defsWith, false, true, false, true);
  assert.match(vert, /uniform mat4 uMirrorMatrix/);
  assert.match(frag, /uniform sampler2D uReflectionMap/);
  assert.match(frag, /uniform vec4 uMirrorBounds/);
  assert.match(frag, /INPUT_SRGB/);

  const wgsl = preprocessWgsl(WGSL_PRELUDE + '\n' + MIRROR_WGSL, defsWith);
  assert.match(wgsl, /@binding\(17\) var uReflectionMap/);
  assert.match(wgsl, /m3dSampleMirrorAtlas/);
  assert.match(wgsl, /m3dSamplePlanarReflection/);
  assert.match(wgsl, /nodeParams\[4\]/);
  assert.equal(getTexMask(new MirrorMaterial(), { USE_REFLECTIONMAP: 1 }) & 256, 256);

  const wgslNoMap = preprocessWgsl(WGSL_PRELUDE + '\n' + MIRROR_WGSL, { USE_NEUTRAL: 1 });
  assert.doesNotMatch(wgslNoMap, /@binding\(17\)/);

  const mat = new MirrorMaterial({ reflectivity: 0.77, roughness: 0.15, fresnel: 0.42, distortion: 0.05 });
  mat._mirrorModeCode = 0;
  mat._mirrorMatrix[12] = 3.5;
  mat._mirrorBounds.set([1.25, 2.5, -3.75, 4.5]);
  const buf = new Float32Array(256);
  writeMaterialUniformSlot(mat, { slab: { cpu: buf }, floatOffset: 0 });
  assert.ok(Math.abs(buf[20] - 0.77) < 1e-5);
  assert.ok(Math.abs(buf[21] - 0.15) < 1e-5);
  assert.ok(Math.abs(buf[22] - 0.42) < 1e-5);
  assert.equal(buf[23], 0);
  assert.ok(Math.abs(buf[24] - 0.05) < 1e-5);
  assert.ok(Math.abs(buf[124] - 3.5) < 1e-5);
  assert.ok(Math.abs(buf[128] - 1.25) < 1e-5);
  assert.ok(Math.abs(buf[129] - 2.5) < 1e-5);
  assert.ok(Math.abs(buf[130] - -3.75) < 1e-5);
  assert.ok(Math.abs(buf[131] - 4.5) < 1e-5);
});

test('Helpers de plano reflejante y recorte oblicuo producen matriz de reflexión válida', () => {
  const planeGeo = new PlaneGeometry(4, 4);
  const sphereGeo = new SphereGeometry(1, 16, 12);
  assert.equal(detectMirrorPlane(planeGeo).planar, true);
  assert.equal(detectMirrorPlane(sphereGeo).planar, false);

  const mirrorMesh = new Mesh(planeGeo, new MirrorMaterial());
  mirrorMesh.rotation.x = -Math.PI / 2; // plano y = 0 apuntando hacia +Y
  mirrorMesh.updateMatrixWorld();

  const plane = computeWorldMirrorPlane(mirrorMesh, mirrorMesh.material, [0, 3, 5], detectMirrorPlane(planeGeo));
  assert.ok(plane);
  assert.ok(Math.abs(plane.ny - 1) < 1e-4);
  assert.ok(plane.facing > 2.5);

  const R = new Mat4();
  buildReflectionMatrix(plane.nx, plane.ny, plane.nz, plane.d, R);
  const re = R.elements;
  // El punto (2, 3, -1) reflejado respecto a y=0 debe ir a (2, -3, -1)
  const rx = re[0] * 2 + re[4] * 3 + re[8] * -1 + re[12];
  const ry = re[1] * 2 + re[5] * 3 + re[9] * -1 + re[13];
  const rz = re[2] * 2 + re[6] * 3 + re[10] * -1 + re[14];
  assert.ok(Math.abs(rx - 2) < 1e-5);
  assert.ok(Math.abs(ry + 3) < 1e-5);
  assert.ok(Math.abs(rz + 1) < 1e-5);

  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(0, 3, 5);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  cam.updateViewMatrix();
  const reflWorld = new Mat4().multiplyMatrices(R, cam.matrixWorld);
  const proj = cam.projectionMatrix.clone();
  const applied = applyObliqueNearPlane(proj, reflWorld, plane.nx, plane.ny, plane.nz, plane.d);
  assert.equal(applied, true);
});

test('Renderer ejecuta pase plano (con inversión de winding y anti-recursión) y pase 360° de 6 caras', () => {
  const { renderer, passes } = createMockMirrorRenderer();
  const scene = new Scene();
  const cam = new PerspectiveCamera(50, 1.5, 0.1, 100);
  cam.position.set(0, 2, 6);
  cam.lookAt(0, 0, 0);

  const mirrorA = new Mesh(new PlaneGeometry(4, 4), new MirrorMaterial({ resolution: 256 }));
  mirrorA.position.set(0, 0, -2);
  const mirrorB = new Mesh(new PlaneGeometry(4, 4), new MirrorMaterial({ resolution: 256, side: 'front' }));
  mirrorB.position.set(0, 0, 2);
  mirrorB.rotation.y = Math.PI; // mirando en -Z, de espaldas a la cámara en z=+6
  const cube = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xff5500 }));
  cube.position.set(0, 0.5, 0);
  scene.add(mirrorA, mirrorB, cube);

  renderer.render(scene, cam);
  // mirrorB está de espaldas con side='front' -> se omite su reflejo: 1 pase de espejo (A) + 1 principal = 2
  assert.equal(passes.length, 2);

  // Con double-sided o mirando hacia la cámara se renderizan ambos espejos sin recursión infinita
  mirrorB.material.side = 'double';
  passes.length = 0;
  renderer.render(scene, cam);
  assert.equal(passes.length, 3);
  assert.equal(passes[0].invertCulling, true);
  assert.equal(passes[0].renderingReflection, true);
  assert.equal(passes[0].drawnMeshes.includes(mirrorA), false, 'el espejo A se excluye de su propio reflejo');
  assert.equal(passes[0].drawnMeshes.includes(cube), true);
  assert.equal(passes[1].drawnMeshes.includes(mirrorB), false, 'el espejo B se excluye de su propio reflejo');
  assert.equal(passes[2].invertCulling, false, 'el pase principal restaura el culling normal');
  assert.equal(passes[2].renderingReflection, false);
  assert.ok(mirrorA.material.reflectionMap?.isRenderTargetTexture);
  assert.equal(mirrorA.material._mirrorModeCode, 0);

  // Ahora probamos un objeto 3D curvo (SphereGeometry -> auto => cube 360°)
  const passesCubeStart = passes.length;
  const sphereScene = new Scene();
  const mirrorSphere = new Mesh(new SphereGeometry(1, 16, 12), new MirrorMaterial({ resolution: 256 }));
  sphereScene.add(mirrorSphere, cube);
  renderer.render(sphereScene, cam);
  const cubePasses = passes.slice(passesCubeStart);
  assert.equal(cubePasses.length, 7, '6 caras del atlas cúbico + 1 pase principal');
  assert.equal(cubePasses[0].targetRect.load, false);
  for (let f = 1; f < 6; f++) {
    assert.equal(cubePasses[f].targetRect.load, true);
    assert.equal(cubePasses[f].invertCulling, false);
  }
  assert.equal(cubePasses[6].targetRect, null);
  assert.equal(mirrorSphere.material._mirrorModeCode, 1);
  assert.ok(mirrorSphere.material.reflectionMap?.isRenderTargetTexture);

  renderer.dispose();
  assert.equal(renderer._mirrorTargets.size, 0);
});

test('Cubos aplanados usan reflexión plana en cara frontal y cubos 3D usan paralaje finito', () => {
  const { renderer, passes } = createMockMirrorRenderer();
  const scene = new Scene();
  const cam = new PerspectiveCamera(50, 1.5, 0.1, 100);
  cam.position.set(0, 2.5, 7);
  cam.lookAt(0, 0, 0);

  const wallMirror = new Mesh(new BoxGeometry(1.3, 1.3, 1.3), new MirrorMaterial({ resolution: 256 }));
  wallMirror.scale.set(4, 3, 0.05);
  wallMirror.position.set(0, 1.5, -2);

  const floorMirror = new Mesh(new BoxGeometry(1.3, 1.3, 1.3), new MirrorMaterial({ resolution: 256 }));
  floorMirror.scale.set(5, 0.05, 5);
  floorMirror.position.set(0, 0, 0);

  const targetObj = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0x38bdf8 }));
  targetObj.position.set(0, 1.2, 2);

  scene.add(wallMirror, floorMirror, targetObj);
  wallMirror.updateMatrixWorld();
  floorMirror.updateMatrixWorld();

  const wallInfo = detectWorldMirrorPlane(wallMirror, wallMirror.material, [0, 2.5, 7], detectMirrorPlane(wallMirror.geometry));
  assert.equal(wallInfo.isPlanar, true);
  assert.equal(wallInfo.isSlab, true);
  assert.ok(Math.abs(wallInfo.plane.nz - 1) < 1e-4);
  assert.ok(wallInfo.plane.pz > -2); // plano colocado en la cara frontal hacia la cámara

  const floorInfo = detectWorldMirrorPlane(floorMirror, floorMirror.material, [0, 2.5, 7], detectMirrorPlane(floorMirror.geometry));
  assert.equal(floorInfo.isPlanar, true);
  assert.equal(floorInfo.isSlab, true);
  assert.ok(Math.abs(floorInfo.plane.ny - 1) < 1e-4);

  renderer.render(scene, cam);
  assert.equal(passes.length, 3, '2 espejos planos aplanados + 1 pase principal');
  assert.equal(wallMirror.material._mirrorModeCode, 0);
  assert.equal(floorMirror.material._mirrorModeCode, 0);
  assert.equal(wallMirror.material._mirrorBounds[3], 0);
  assert.equal(floorMirror.material._mirrorBounds[3], 0);

  // Un cubo 3D sin aplanar permanece en modo 360° pero recibe radio de paralaje finito
  passes.length = 0;
  const cubeScene = new Scene();
  const cubeMirror = new Mesh(new BoxGeometry(1.3, 1.3, 1.3), new MirrorMaterial({ resolution: 256 }));
  cubeScene.add(cubeMirror, targetObj);
  renderer.render(cubeScene, cam);
  assert.equal(passes.length, 7);
  assert.equal(cubeMirror.material._mirrorModeCode, 1);
  assert.ok(cubeMirror.material._mirrorBounds[3] > 0);
  const directRadius = computeMirrorParallaxRadius(cubeScene, cubeMirror, 0, 0, 0, 1.13);
  assert.ok(Math.abs(cubeMirror.material._mirrorBounds[3] - directRadius) < 1e-5);
  renderer.dispose();
});

test('renderToCanvas con onFrameReady sigue copiando el framebuffer salvo skipTargetCopy explícito', () => {
  const { renderer } = createMockMirrorRenderer();
  renderer.domElement = { width: 320, height: 180, style: {} };
  let copyCalls = 0;
  let copiedOut = null;
  const captureCanvas = { width: 320, height: 180 };
  renderer.backend.supportsOffscreenCapture = false;
  renderer.backend.copyCanvasTo2D = (target, w, h) => {
    copyCalls += 1;
    copiedOut = target;
    target.width = w;
    target.height = h;
    target._hasPixels = true;
  };
  renderer.backend.getCaptureCanvas = () => captureCanvas;
  renderer.resize = () => {};
  renderer._resize = () => {};

  const scene = new Scene();
  const cam = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
  cam.position.set(0, 1, 5);
  cam.lookAt(0, 0, 0);

  // Caso 1: onFrameReady como en cameraView.js (sin skipTargetCopy) -> DEBE copiar a out
  const out1 = { width: 0, height: 0 };
  let readySrc1 = null;
  const res1 = renderer.renderToCanvas(scene, cam, 320, 180, {
    targetCanvas: out1,
    onFrameReady: (src, w, h) => {
      readySrc1 = { src, w, h };
    },
  });
  assert.equal(res1, out1);
  assert.equal(copyCalls, 1);
  assert.equal(copiedOut, out1);
  assert.equal(out1._hasPixels, true);
  assert.equal(readySrc1.src, out1);
  assert.equal(readySrc1.w, 320);
  assert.equal(readySrc1.h, 180);

  // Caso 2: skipTargetCopy=true (ruta VideoRecorder) sin _glCapture pendiente -> omite copyCanvasTo2D
  copyCalls = 0;
  const out2 = { width: 0, height: 0 };
  let readySrc2 = null;
  renderer.renderToCanvas(scene, cam, 320, 180, {
    targetCanvas: out2,
    skipTargetCopy: true,
    onFrameReady: (src) => { readySrc2 = src; },
  });
  assert.equal(copyCalls, 0);
  assert.equal(readySrc2, renderer.domElement);

  // Caso 3: skipTargetCopy=true pero WebGL2 dejó _glCapture sin blit -> fuerza fallback copyCanvasTo2D
  renderer.backend._glCapture = { blittedToDefault: false };
  const out3 = { width: 0, height: 0 };
  let readySrc3 = null;
  renderer.renderToCanvas(scene, cam, 320, 180, {
    targetCanvas: out3,
    skipTargetCopy: true,
    onFrameReady: (src) => { readySrc3 = src; },
  });
  assert.equal(copyCalls, 1);
  assert.equal(readySrc3, out3);
  assert.equal(out3._hasPixels, true);
  renderer.dispose();
});

test('UI del Estudio, keyframe tracks e i18n incluyen el material Espejo', () => {
  const html = fs.readFileSync(new URL('../studio.html', import.meta.url), 'utf8');
  assert.match(html, /<option value="mirror">Espejo \(Tiempo Real\)<\/option>/);
  assert.match(html, /data-shader-group="mirror"/);
  assert.match(html, /id="mat-mirror-reflectivity"/);
  assert.match(html, /id="mat-mirror-mode"/);
  assert.match(html, /id="mat-mirror-resolution"/);

  const domJs = fs.readFileSync(new URL('../editor/dom.js', import.meta.url), 'utf8');
  assert.match(domJs, /matMirrorReflectivity:\s*'mat-mirror-reflectivity'/);
  assert.match(domJs, /matMirrorMode:\s*'mat-mirror-mode'/);
  assert.ok(NUMBER_PROPS.has('material.reflectivity'));
  assert.ok(NUMBER_PROPS.has('material.fresnel'));
  assert.ok(NUMBER_PROPS.has('material.distortion'));
  assert.ok(PROP_LABELS['material.reflectivity']);
  assert.equal(ES_TO_EN['Espejo (Tiempo Real)'], 'Mirror (Real-Time)');
});
