import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  Scene,
  Mesh,
  BoxGeometry,
  StandardMaterial,
  PerspectiveCamera,
} from '../made3d.module.js';
import { Bone, Skeleton, SkeletonHelper, collectRigFromTarget } from '../src/modules/rigging.js';
import { getScreenEndpoints, pickBoneSegment2D } from '../src/objects/rigging/rigOverlay.js';
import { dom } from '../editor/dom.js';
import { viewport, sceneStore } from '../editor/store.js';
import { renderObjectList } from '../editor/ui/outliner.js';
import { computeColorPanelLayout } from '../editor/ui/webControls.js';
import { computePaintColorFlyoutLayout } from '../editor/paint/colorWheel.js';

function createMockElement(tag) {
  const el = {
    tagName: String(tag).toUpperCase(),
    className: '',
    children: [],
    style: { setProperty() {} },
    listeners: new Map(),
    _innerHTML: '',
    _textContent: '',
    draggable: false,
    type: '',
    title: '',
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() { return false; },
    },
    append(...nodes) {
      for (const n of nodes) el.children.push(n);
    },
    appendChild(n) {
      el.children.push(n);
      return n;
    },
    addEventListener(type, fn) {
      const list = el.listeners.get(type) || [];
      list.push(fn);
      el.listeners.set(type, list);
    },
    set innerHTML(v) {
      el._innerHTML = String(v);
      if (v === '') el.children.length = 0;
    },
    get innerHTML() {
      return el._innerHTML;
    },
    set textContent(v) {
      el._textContent = String(v);
    },
    get textContent() {
      return el._textContent;
    },
  };
  return el;
}

test('outliner muestra el botón del ojo en huesos y oculta/muestra hueso e hijos', () => {
  const prevDoc = globalThis.document;
  const prevScene = viewport.scene;
  const prevUserObjects = sceneStore.userObjects;
  const prevObjectList = dom.objectList;
  const prevSelected = sceneStore.selected;

  globalThis.document = {
    createElement: (tag) => createMockElement(tag),
  };

  const scene = new Scene();
  const rootBone = new Bone('Cadera', 0.8);
  const childBone = new Bone('Espalda', 0.6);
  const propMesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
  propMesh.name = 'Escudo';
  rootBone.add(childBone);
  rootBone.add(propMesh);
  scene.add(rootBone);

  viewport.scene = scene;
  sceneStore.userObjects = [rootBone];
  sceneStore.selected = null;
  dom.objectList = createMockElement('ul');

  try {
    renderObjectList();
    assert.equal(dom.objectList.children.length, 3);

    const boneRow = dom.objectList.children[0];
    assert.equal(boneRow.className.includes('is-hidden-obj'), false);
    const meta = boneRow.children[3];
    const eyeBtn = meta.children[0];
    assert.equal(eyeBtn.title, 'Ocultar');

    for (const fn of eyeBtn.listeners.get('click') || []) {
      fn({ stopPropagation() {} });
    }
    assert.equal(rootBone.visible, false);

    const hiddenBoneRow = dom.objectList.children[0];
    assert.equal(hiddenBoneRow.className.includes('is-hidden-obj'), true);
    const showBtn = hiddenBoneRow.children[3].children[0];
    assert.equal(showBtn.title, 'Mostrar');

    for (const fn of showBtn.listeners.get('click') || []) {
      fn({ stopPropagation() {} });
    }
    assert.equal(rootBone.visible, true);
    assert.equal(dom.objectList.children[0].className.includes('is-hidden-obj'), false);
  } finally {
    viewport.scene = prevScene;
    sceneStore.userObjects = prevUserObjects;
    sceneStore.selected = prevSelected;
    dom.objectList = prevObjectList;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('SkeletonHelper oculta huesos hijos si el hueso padre está oculto y restaura el caché al mostrar el raíz', () => {
  const scene = new Scene();
  const rootBone = new Bone('Raiz', 1);
  const childBone = new Bone('Hijo', 1);
  childBone.position.set(0, 1, 0);
  rootBone.add(childBone);
  scene.add(rootBone);

  const skeleton = new Skeleton([rootBone, childBone]);
  const helper = new SkeletonHelper(skeleton);
  scene.add(helper);

  helper.update(scene);
  assert.equal(helper.bones.length, 2);
  assert.equal(helper.visible, true);

  // Ocultar hueso padre: el hijo tampoco debe recolectarse ni mostrarse
  rootBone.visible = false;
  helper.update(scene);
  assert.equal(helper.bones.length, 0);
  assert.equal(helper.visible, false);

  const rigWhileHidden = collectRigFromTarget(skeleton, scene);
  assert.equal(rigWhileHidden.bones.length, 0);

  // Volver a mostrar hueso raíz: _isRigCacheStale debe detectar el cambio y restaurar ambos huesos
  rootBone.visible = true;
  helper.update(scene);
  assert.equal(helper.bones.length, 2);
  assert.equal(helper.visible, true);

  // Ocultar solo el hijo
  childBone.visible = false;
  helper.update(scene);
  assert.equal(helper.bones.length, 1);
  assert.equal(helper.bones[0], rootBone);
});

test('rigOverlay ignora huesos descendientes cuando un hueso ancestro está oculto', () => {
  const scene = new Scene();
  const rootBone = new Bone('Root', 1);
  const childBone = new Bone('Child', 1);
  childBone.position.set(0, 1, 0);
  rootBone.add(childBone);
  scene.add(rootBone);

  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(0, 1, 5);
  cam.lookAt(0, 1, 0);
  cam.updateMatrixWorld(true, false);
  cam.updateViewMatrix();

  assert.ok(getScreenEndpoints([rootBone, childBone], cam, 400, 400).length > 0);

  rootBone.visible = false;
  assert.equal(getScreenEndpoints([rootBone, childBone], cam, 400, 400).length, 0);
  assert.equal(pickBoneSegment2D(200, 200, 400, 400, cam, [rootBone, childBone]), null);
});

test('computeColorPanelLayout y computePaintColorFlyoutLayout se adaptan a vertical y horizontal sin desbordar', () => {
  // Móvil vertical (portrait)
  const webPortrait = computeColorPanelLayout({ viewportW: 360, viewportH: 640 });
  assert.equal(webPortrait.isHorizontal, false);
  assert.ok(webPortrait.panelW <= 340);
  assert.ok(webPortrait.wheelSize >= 120 && webPortrait.wheelSize <= 168);

  const paintPortrait = computePaintColorFlyoutLayout({
    availW: 280,
    availH: 500,
    isHorizontalViewport: false,
  });
  assert.equal(paintPortrait.isHorizontal, false);
  assert.ok(paintPortrait.flyoutW <= 246);
  assert.ok(paintPortrait.wheelSize >= 120 && paintPortrait.wheelSize <= 176);

  // Horizontal nativo en teléfono (landscape corto)
  const webLandNative = computeColorPanelLayout({ viewportW: 667, viewportH: 375 });
  assert.equal(webLandNative.isHorizontal, true);
  assert.ok(webLandNative.panelW <= webLandNative.availW);
  assert.ok(webLandNative.wheelSize <= webLandNative.availH - 46);

  const paintLandNative = computePaintColorFlyoutLayout({
    availW: 540,
    availH: 250,
    isHorizontalViewport: true,
  });
  assert.equal(paintLandNative.isHorizontal, true);
  assert.ok(paintLandNative.flyoutW <= 540);
  assert.ok(paintLandNative.wheelSize <= 250 - 46);

  // Horizontal rotado 90° muy compacto
  const webRot90 = computeColorPanelLayout({
    viewportW: 640,
    viewportH: 320,
    isRot90: true,
    insets: { top: 6, right: 16, bottom: 10, left: 16 },
  });
  assert.equal(webRot90.isHorizontal, true);
  assert.ok(webRot90.panelW <= webRot90.availW);
  assert.ok(webRot90.wheelSize >= 76 && webRot90.wheelSize <= webRot90.availH - 46);

  const paintRot90 = computePaintColorFlyoutLayout({
    availW: 480,
    availH: 210,
    isHorizontalViewport: true,
    isRot90: true,
  });
  assert.equal(paintRot90.isHorizontal, true);
  assert.equal(paintRot90.isCompact, true);
  assert.ok(paintRot90.wheelSize >= 76 && paintRot90.wheelSize <= 210 - 46);
});

test('CSS de círculos cromáticos evita overflow-y permanente y soporta modo horizontal/vertical', () => {
  const webCss = readFileSync(new URL('../styles/web-controls.css', import.meta.url), 'utf8');
  const toolsCss = readFileSync(new URL('../styles/tools-bars.css', import.meta.url), 'utf8');

  assert.match(webCss, /\.m3d-color-panel\.is-horizontal/);
  assert.match(webCss, /--m3d-wheel-size/);
  assert.match(webCss, /\.m3d-color-panel\s*\{[^}]*overflow:\s*visible;/s);

  assert.match(toolsCss, /\.paint-color-flyout\.is-horizontal\s+\.paint-color-body/);
  assert.match(toolsCss, /--paint-wheel-size/);
  assert.match(toolsCss, /\.paint-color-flyout\s*\{[^}]*overflow:\s*visible;/s);
});
