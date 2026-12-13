import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BoxGeometry,
  Mesh,
  OrthographicCamera,
  Picker,
  Scene,
  StandardMaterial,
  Vec3,
} from '../made3d.module.js';
import { EditableMesh, MeshEditor } from '../src/modules/modeling.js';
import { GizmoBase } from '../src/modules/gizmo.js';
import { SKY_FRAG } from '../src/shaders/GLSL/builtin.js';
import { SKY_WGSL } from '../src/shaders/WGSL/builtin.js';
import { SSAA_RESOLVE_WGSL } from '../src/shaders/WGSL/compute.js';
import {
  markBrowserDownloadActive,
  isBrowserDownloadActive,
  recoverFullscreenAfterDownload,
  DISPLAY_MODE_STORAGE_KEY,
} from '../editor/ui/pwa.js';
import { triggerBrowserDownload } from '../editor/deviceStorage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function createMockDomElement(width = 800, height = 600) {
  const listeners = new Map();
  return {
    clientWidth: width,
    clientHeight: height,
    offsetLeft: 0,
    offsetTop: 0,
    style: {},
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture() { return false; },
    getBoundingClientRect() {
      return { left: 0, top: 0, width, height, right: width, bottom: height };
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatch(type, ev = {}) {
      const event = {
        type,
        pointerId: 1,
        pointerType: 'touch',
        button: 0,
        buttons: 1,
        clientX: 0,
        clientY: 0,
        shiftKey: false,
        target: this,
        stopImmediatePropagation() {},
        preventDefault() {},
        ...ev,
      };
      const arr = (listeners.get(type) || []).slice();
      for (const fn of arr) fn(event);
    },
  };
}

function makeOrthoCam() {
  const cam = new OrthographicCamera(-5, 5, 3, -3, 0.1, 100);
  cam.position.set(0, 0, 10);
  cam.lookAt(0, 0, 0);
  cam.updateWorldMatrix(true, false);
  cam.updateViewMatrix();
  return cam;
}

function parseZIndex(css, selectorPattern) {
  const re = new RegExp(`${selectorPattern}[\\s\\S]*?z-index:\\s*(\\d+)`, 'm');
  const m = css.match(re);
  return m ? Number(m[1]) : -1;
}

test('Capas verticales: todos los paneles y flyouts quedan por encima de la barra inferior del Gizmo', () => {
  const dockCss = fs.readFileSync(path.join(rootDir, 'styles/dock-and-popovers.css'), 'utf8');
  const toolsCss = fs.readFileSync(path.join(rootDir, 'styles/tools-bars.css'), 'utf8');
  const animCss = fs.readFileSync(path.join(rootDir, 'styles/animation-and-modals.css'), 'utf8');

  const bottomDockZ = parseZIndex(dockCss, '\\.bottom-dock\\s*\\{');
  const undoRedoZ = parseZIndex(dockCss, '\\.undo-redo-bar\\s*\\{');
  const gizmoXyzZ = parseZIndex(dockCss, '\\.gizmo-xyz-panel\\s*\\{');
  const maxBottomBarZ = Math.max(bottomDockZ, undoRedoZ, gizmoXyzZ);
  assert.ok(maxBottomBarZ > 0, 'Deben existir z-index en barra inferior y Gizmo');

  const floatBarZ = parseZIndex(toolsCss, '\\.float-bar\\s*\\{');
  const openFlyoutZ = parseZIndex(toolsCss, '\\.float-bar\\.has-open-flyout');
  const paintTopZ = parseZIndex(toolsCss, '\\.paint-top-left\\.has-open-flyout');
  const animTopZ = parseZIndex(animCss, '\\.anim-top-left\\.has-open-flyout');
  const animTlZ = parseZIndex(animCss, '\\.anim-timeline\\.has-open-flyout');
  const topPopoverZ = parseZIndex(dockCss, '\\.top-popover\\s*\\{');
  const outlinerZ = parseZIndex(dockCss, '\\.outliner-drawer\\s*\\{');

  assert.ok(floatBarZ > maxBottomBarZ, `.float-bar (${floatBarZ}) > barra gizmo (${maxBottomBarZ})`);
  assert.ok(openFlyoutZ > maxBottomBarZ, `.float-bar.has-open-flyout (${openFlyoutZ}) > barra gizmo (${maxBottomBarZ})`);
  assert.ok(paintTopZ > maxBottomBarZ, `.paint-top-left.has-open-flyout (${paintTopZ}) > barra gizmo (${maxBottomBarZ})`);
  assert.ok(animTopZ > maxBottomBarZ, `.anim-top-left.has-open-flyout (${animTopZ}) > barra gizmo (${maxBottomBarZ})`);
  assert.ok(animTlZ > maxBottomBarZ, `.anim-timeline.has-open-flyout (${animTlZ}) > barra gizmo (${maxBottomBarZ})`);
  assert.ok(topPopoverZ > maxBottomBarZ, `.top-popover (${topPopoverZ}) > barra gizmo (${maxBottomBarZ})`);
  assert.ok(outlinerZ > maxBottomBarZ, `.outliner-drawer (${outlinerZ}) > barra gizmo (${maxBottomBarZ})`);

  // Verificar toggles JS de has-open-flyout en los controladores
  for (const rel of [
    'editor/editController.js',
    'editor/sculptController.js',
    'editor/paintController.js',
    'editor/animation/timelineCanvas.js',
    'editor/ui/shortcuts.js',
  ]) {
    const src = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    assert.ok(src.includes('has-open-flyout'), `${rel} debe actualizar la clase has-open-flyout`);
  }
});

test('Menú de 3 puntos incluye Corte libre (Línea) y Corte libre (sin topología) y omite guía por quads', () => {
  const tplSrc = fs.readFileSync(path.join(rootDir, 'editor/ui/templates/editModeTemplate.js'), 'utf8');
  const domSrc = fs.readFileSync(path.join(rootDir, 'editor/dom.js'), 'utf8');
  const dictSrc = fs.readFileSync(path.join(rootDir, 'editor/ui/i18nDictionary.js'), 'utf8');
  const shortcutsSrc = fs.readFileSync(path.join(rootDir, 'editor/ui/shortcuts.js'), 'utf8');
  const editCtrlSrc = fs.readFileSync(path.join(rootDir, 'editor/editController.js'), 'utf8');

  assert.match(tplSrc, /id="pop-edit-more"[\s\S]*id="edit-free-topology-cut"/);
  assert.match(tplSrc, /id="pop-edit-more"[\s\S]*id="btn-edit-more-free-cut"/);
  assert.ok(domSrc.includes("editFreeTopologyCut: 'edit-free-topology-cut'"));
  assert.ok(domSrc.includes("btnEditMoreFreeCut: 'btn-edit-more-free-cut'"));
  assert.ok(dictSrc.includes("'Corte libre (sin topología)'"));
  assert.ok(dictSrc.includes("'Corte libre (Línea)'"));
  assert.ok(shortcutsSrc.includes('setFreeTopologyCut') && shortcutsSrc.includes("setEditCutMode('knife')"));
  assert.ok(editCtrlSrc.includes('freeTopologyCut'));

  const em = EditableMesh.fromGeometry(new BoxGeometry(2, 2, 2));
  const cam = makeOrthoCam();
  const projVerts = em.verts.map((v) => {
    const p = new Vec3(v.x, v.y, v.z).project(cam);
    return { x: (p.x * 0.5 + 0.5) * 800, y: (-p.y * 0.5 + 0.5) * 600, w: 1 };
  });
  const faceFrontMask = new Uint8Array(em.faces.length).fill(1);
  let frontFace = -1;
  for (let fi = 0; fi < em.faces.length; fi++) {
    if (em.computeFaceCenter(fi, new Vec3()).z > 0.5) { frontFace = fi; break; }
  }
  assert.ok(frontFace >= 0);

  // Con freeTopologyCut = false usa anillo por topología (kind: 'ring')
  const ringPlan = em.computeLoopCutPlan({
    projVerts,
    faceFrontMask,
    anchorFace: frontFace,
    anchorLocal: new Vec3(-0.35, 0, 1),
    isVerticalCut: true,
    snapDivision: false,
    freeTopologyCut: false,
    planeNormalLocal: new Vec3(1, 0, 0),
    planePointLocal: new Vec3(-0.35, 0, 1),
  });
  assert.equal(ringPlan?.kind, 'ring');

  // Con freeTopologyCut = true omite la topología de quads y usa plano libre diagonal
  const diagonalNormal = new Vec3(1, 1, 0).normalize();
  const freePlan = em.computeLoopCutPlan({
    projVerts,
    faceFrontMask,
    anchorFace: frontFace,
    anchorLocal: new Vec3(-0.2, 0.1, 1),
    isVerticalCut: true,
    snapDivision: false,
    freeTopologyCut: true,
    planeNormalLocal: diagonalNormal,
    planePointLocal: new Vec3(-0.2, 0.1, 1),
  });
  assert.equal(freePlan?.kind, 'plane');
  assert.ok(freePlan.previewSegments.length >= 2);
});

test('Vibración táctil del recuadro azul en MeshEditor y GizmoBase (solo táctil, no ratón)', async () => {
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origMatchMedia = globalThis.window?.matchMedia;
  const vibrates = [];
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { vibrate: (ms) => { vibrates.push(ms); return true; } },
  });

  try {
    // 1. MeshEditor: táctil al armar recuadro y al iniciar recuadro en boxSelectMode
    const em = EditableMesh.fromGeometry(new BoxGeometry(2, 2, 2));
    const mesh = new Mesh(em.toGeometry(), new StandardMaterial());
    mesh._subsurf = { baseMesh: em, level: 0 };
    mesh.updateWorldMatrix(true, false);
    const cam = makeOrthoCam();
    const domEl = createMockDomElement(800, 600);
    const controls = { enabled: true, _dTheta: 0, _dPhi: 0, cancelPointer() {} };
    const editor = new MeshEditor({ enabled: true });
    editor._W = 800;
    editor._H = 600;
    editor.setMesh(mesh);
    editor.boxSelectHoldMs = 20;
    editor.longPressMs = 5000;
    editor.attach({
      domElement: domEl,
      pointerDownTarget: domEl,
      getCamera: () => cam,
      getControls: () => controls,
      getControlsEnabled: () => true,
    });

    // Táctil: mantener pulsado arma el recuadro -> vibra 45ms
    domEl.dispatch('pointerdown', { clientX: 120, clientY: 120, pointerId: 1, pointerType: 'touch' });
    await new Promise((r) => setTimeout(r, 35));
    assert.ok(editor.boxDrag?.armed);
    assert.deepEqual(vibrates, [45]);
    domEl.dispatch('pointermove', { clientX: 220, clientY: 220, pointerId: 1, pointerType: 'touch' });
    // No debe vibrar dos veces para el mismo recuadro
    assert.deepEqual(vibrates, [45]);
    domEl.dispatch('pointerup', { clientX: 220, clientY: 220, pointerId: 1, pointerType: 'touch' });

    // En modo recuadro activo, al empezar a arrastrar con dedo también vibra una vez
    vibrates.length = 0;
    editor.boxSelectMode = true;
    domEl.dispatch('pointerdown', { clientX: 100, clientY: 100, pointerId: 2, pointerType: 'touch' });
    domEl.dispatch('pointermove', { clientX: 150, clientY: 150, pointerId: 2, pointerType: 'touch' });
    assert.equal(editor.boxDrag?.started, true);
    assert.deepEqual(vibrates, [45]);
    domEl.dispatch('pointerup', { clientX: 150, clientY: 150, pointerId: 2, pointerType: 'touch' });

    // Con ratón no vibra
    vibrates.length = 0;
    domEl.dispatch('pointerdown', { clientX: 100, clientY: 100, pointerId: 3, pointerType: 'mouse' });
    domEl.dispatch('pointermove', { clientX: 160, clientY: 160, pointerId: 3, pointerType: 'mouse' });
    assert.deepEqual(vibrates, []);
    domEl.dispatch('pointerup', { clientX: 160, clientY: 160, pointerId: 3, pointerType: 'mouse' });

    // 2. GizmoBase: táctil al armar recuadro en modo Objeto
    vibrates.length = 0;
    const scene = new Scene();
    const gizmoDom = createMockDomElement(800, 600);
    const gizmo = new GizmoBase(cam, gizmoDom, {
      overlay: { width: 800, height: 600, style: {}, getContext: () => ({}) },
      controls: { enabled: true, cancelPointer() {} },
      picker: new Picker(),
      selectionRoot: scene,
      mode: 'select',
      boxSelectHoldMs: 20,
      longPressMs: 5000,
    });
    gizmoDom.dispatch('pointerdown', { clientX: 80, clientY: 80, pointerId: 4, pointerType: 'touch' });
    await new Promise((r) => setTimeout(r, 35));
    assert.ok(gizmo.boxDrag?.armed);
    assert.deepEqual(vibrates, [45]);
    gizmoDom.dispatch('pointerup', { clientX: 80, clientY: 80, pointerId: 4, pointerType: 'touch' });
    gizmo.dispose();
  } finally {
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    else delete globalThis.navigator;
    if (origMatchMedia && globalThis.window) globalThis.window.matchMedia = origMatchMedia;
  }
});

test('Post-descarga: protege fullscreen tras descargar imagen y dispara recuperación de viewport', async () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const origStorage = globalThis.localStorage;
  const origURL = globalThis.URL;

  const events = [];
  let reqFsCalls = 0;
  const storageMap = new Map([[DISPLAY_MODE_STORAGE_KEY, 'fullscreen']]);

  globalThis.localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };
  globalThis.window = {
    matchMedia: () => ({ matches: false }),
    dispatchEvent: (ev) => { events.push(ev); return true; },
  };
  globalThis.CustomEvent = class {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  };
  const fakeAnchor = {
    href: '',
    download: '',
    click() {},
    remove() {},
  };
  globalThis.document = {
    fullscreenEnabled: true,
    fullscreenElement: null,
    documentElement: {
      async requestFullscreen() {
        reqFsCalls++;
        globalThis.document.fullscreenElement = globalThis.document.documentElement;
      },
    },
    body: { appendChild() {} },
    createElement: () => fakeAnchor,
  };
  globalThis.URL = {
    createObjectURL: () => 'blob:mock-8k',
    revokeObjectURL() {},
  };

  try {
    markBrowserDownloadActive(3000);
    assert.equal(isBrowserDownloadActive(), true);

    const ok = await recoverFullscreenAfterDownload({ force: true });
    assert.equal(ok, true);
    assert.equal(reqFsCalls, 1);

    globalThis.document.fullscreenElement = null;
    const dispatched = triggerBrowserDownload(new Blob(['ok']), 'render_8k.png');
    assert.equal(dispatched, true);
    assert.equal(fakeAnchor.download, 'render_8k.png');
    assert.equal(isBrowserDownloadActive(), true);

    // Esperar el primer timer de recuperación (220ms)
    await new Promise((r) => setTimeout(r, 260));
    assert.ok(
      events.some((ev) => ev.type === 'made3d:recover-viewport-layout'),
      'triggerBrowserDownload debe emitir made3d:recover-viewport-layout'
    );

    const appSrc = fs.readFileSync(path.join(rootDir, 'pages/app.js'), 'utf8');
    assert.ok(appSrc.includes('made3d:recover-viewport-layout'));
    assert.ok(appSrc.includes('recoverFullscreenAfterDownload'));
    assert.ok(appSrc.includes('updateViewfinderOverlay'));
  } finally {
    globalThis.window = origWindow;
    globalThis.document = origDocument;
    globalThis.localStorage = origStorage;
    globalThis.URL = origURL;
  }
});

test('8K paridad y cielo sin grano: cameraView usa 8x SSAA / shadowScale 4 y shaders rotan IGN por pasada', () => {
  const camViewSrc = fs.readFileSync(path.join(rootDir, 'editor/cameraView.js'), 'utf8');
  assert.match(camViewSrc, /shadowScale:\s*Math\.max\([^,]+,\s*isUltraRes\s*\?\s*4\s*:/);
  assert.match(camViewSrc, /supersample:\s*isHiRes\s*\?\s*8\s*:\s*4/);
  assert.ok(camViewSrc.includes('onFrameReady'), 'cameraView debe usar las dimensiones reales de outCanvas');

  const gl2Src = fs.readFileSync(path.join(rootDir, 'src/render/WebGL2/GL2Backend.js'), 'utf8');
  assert.ok(SKY_FRAG.includes('uSkySsaaPass') && SKY_FRAG.includes('uSkySsaaCount'));
  assert.ok(gl2Src.includes('SSAA_RESOLVE_FRAG') && gl2Src.includes('0.06711056'));
  assert.ok(SKY_WGSL.includes('spotCone[0].y') && SKY_WGSL.includes('spotCone[0].z'));
  assert.ok(SSAA_RESOLVE_WGSL.includes('vec2<f32>(17.0, 31.0)'));
});
