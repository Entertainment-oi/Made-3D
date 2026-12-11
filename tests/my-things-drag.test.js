import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Scene,
  Object3D,
  Mesh,
  BoxGeometry,
  StandardMaterial,
  PointLight,
  PerspectiveCamera,
  Texture,
} from '../made3d.module.js';
import { Bone } from '../src/modules/rigging.js';
import { saveMyThing, listMyThings, getMyThing, renameMyThing, deleteMyThing } from '../editor/myThingsStorage.js';
import {
  describeOutlinerNodeForMyThings,
  describeTextureForMyThings,
  serializeNodeSubtreePayload,
  saveOutlinerNodeToMyThings,
  saveTextureToMyThings,
  spawnMyThingIntoScene,
  renderBoneChainPreviewDataUrl,
  generateNodePreviewDataUrl,
} from '../editor/scene/myThings.js';
import {
  startFloatingDragGhost,
  updateFloatingDragGhost,
  updateSceneSaveDropHover,
  isPointOverSceneSaveDrop,
  endFloatingDragGhost,
} from '../editor/ui/dragVisual.js';
import { dom } from '../editor/dom.js';
import { viewport, sceneStore } from '../editor/store.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readRoot(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

function makeMockClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...names) => names.forEach((n) => set.add(n)),
    remove: (...names) => names.forEach((n) => set.delete(n)),
    toggle: (name, force) => {
      if (force === undefined) {
        if (set.has(name)) {
          set.delete(name);
          return false;
        }
        set.add(name);
        return true;
      }
      if (force) set.add(name);
      else set.delete(name);
      return Boolean(force);
    },
    contains: (name) => set.has(name),
  };
}

function makeMockEl(tagName = 'div', id = '') {
  const children = [];
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    className: '',
    classList: makeMockClassList(),
    style: {},
    dataset: {},
    hidden: false,
    textContent: '',
    children,
    parentNode: null,
    appendChild(child) {
      children.push(child);
      child.parentNode = this;
      return child;
    },
    append(...nodes) {
      for (const n of nodes) this.appendChild(n);
    },
    remove() {
      if (this.parentNode && Array.isArray(this.parentNode.children)) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
      }
      this.parentNode = null;
    },
    getBoundingClientRect() {
      return { left: 20, top: 30, right: 240, bottom: 72, width: 220, height: 42 };
    },
    closest(selector) {
      if (!selector) return null;
      if (selector.startsWith('#') && `#${this.id}` === selector) return this;
      if (selector.startsWith('.') && this.classList.contains(selector.slice(1))) return this;
      return null;
    },
  };
  return el;
}

function installLocalStorage() {
  const prev = globalThis.localStorage;
  globalThis.localStorage = createMemoryStorage();
  return () => {
    if (prev === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prev;
  };
}

test('myThingsStorage guarda, lista, renombra y elimina elementos con respaldo local', async () => {
  const restoreLs = installLocalStorage();
  try {
    const savedA = await saveMyThing({
      name: 'Cofre',
      kind: 'folder',
      summary: 'Carpeta · 2 elementos',
      payload: { type: 'sceneNodes', version: 1, nodes: [] },
    });
    assert.ok(savedA.id);
    assert.equal(savedA.name, 'Cofre');

    const savedB = await saveMyThing({
      name: 'Madera',
      kind: 'texture',
      summary: 'Textura · 64×64',
      payload: { type: 'texture', version: 1 },
    });

    const list = await listMyThings();
    assert.equal(list.length, 2);
    assert.equal(list[0].id, savedB.id);

    const renamed = await renameMyThing(savedA.id, 'Cofre Antiguo');
    assert.equal(renamed.name, 'Cofre Antiguo');
    const fetched = await getMyThing(savedA.id);
    assert.equal(fetched.name, 'Cofre Antiguo');

    const removed = await deleteMyThing(savedB.id);
    assert.equal(removed, true);
    const afterDelete = await listMyThings();
    assert.equal(afterDelete.length, 1);
    assert.equal(afterDelete[0].id, savedA.id);
  } finally {
    restoreLs();
  }
});

test('describeOutlinerNodeForMyThings distingue huesos sin malla vs carpetas con geometría', async () => {
  const rootBone = new Bone('Cadera');
  rootBone.length = 1.2;
  const childBone = new Bone('Columna');
  childBone.length = 0.9;
  rootBone.add(childBone);

  const boneMeta = describeOutlinerNodeForMyThings(rootBone);
  assert.equal(boneMeta.kind, 'bone');
  assert.equal(boneMeta.kindLabel, 'Hueso');
  assert.equal(boneMeta.stats.hasRenderableGeometry, false);
  assert.equal(boneMeta.stats.boneCount, 2);

  // Carpeta con solo huesos: sigue sin tener geometría visible -> mostrará preview de hueso
  const boneFolder = new Object3D();
  boneFolder.name = 'Esqueleto Base';
  boneFolder.isFolder = true;
  boneFolder.add(rootBone);
  const boneFolderMeta = describeOutlinerNodeForMyThings(boneFolder);
  assert.equal(boneFolderMeta.kind, 'folder');
  assert.equal(boneFolderMeta.stats.hasRenderableGeometry, false);
  assert.equal(boneFolderMeta.stats.boneCount, 2);

  // Carpeta con malla y hueso sí tiene geometría renderizable -> no se sustituye por hueso solo
  const meshFolder = new Object3D();
  meshFolder.name = 'Personaje';
  meshFolder.isFolder = true;
  const cube = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xff8844 }));
  const extraBone = new Bone('Brazo');
  meshFolder.add(cube, extraBone);
  const meshFolderMeta = describeOutlinerNodeForMyThings(meshFolder);
  assert.equal(meshFolderMeta.kind, 'folder');
  assert.equal(meshFolderMeta.stats.hasRenderableGeometry, true);
  assert.equal(meshFolderMeta.stats.meshCount, 1);
  assert.equal(meshFolderMeta.stats.boneCount, 1);

  const light = new PointLight(0xffcc88, 6, 12, 2);
  light.name = 'Antorcha';
  assert.equal(describeOutlinerNodeForMyThings(light).kind, 'light');

  const cam = new PerspectiveCamera(45, 16 / 9, 0.1, 200);
  cam.name = 'Cámara Principal';
  assert.equal(describeOutlinerNodeForMyThings(cam).kind, 'camera');

  const tex = new Texture({
    width: 4,
    height: 4,
    mipmaps: [{ width: 4, height: 4, data: new Uint8Array(4 * 4 * 4).fill(200) }],
  });
  tex.userData = { customName: 'Pared Piedra' };
  const texMeta = describeTextureForMyThings(tex);
  assert.equal(texMeta.kind, 'texture');
  assert.equal(texMeta.defaultName, 'Pared Piedra');
  assert.equal(texMeta.summary, 'Textura · 4×4');
});

test('renderBoneChainPreviewDataUrl solo genera vista de hueso en entorno con canvas y no falla sin document', async () => {
  const rootBone = new Bone('Raíz');
  rootBone.length = 1;
  assert.equal(renderBoneChainPreviewDataUrl(rootBone), null);
  assert.equal(await generateNodePreviewDataUrl(rootBone), null);

  let drewBoneStroke = 0;
  const fakeCtx = {
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    fillRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    closePath() {},
    fill() {},
    stroke() { drewBoneStroke++; },
    save() {},
    restore() {},
  };
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext: () => fakeCtx,
        toDataURL: () => 'data:image/png;base64,BONE_PREVIEW',
      };
    },
  };
  try {
    const preview = await generateNodePreviewDataUrl(rootBone);
    assert.equal(preview, 'data:image/png;base64,BONE_PREVIEW');
    assert.ok(drewBoneStroke > 0);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('guardar y restaurar carpetas con objetos, huesos sueltos y texturas en Mis Cosas', async () => {
  const restoreLs = installLocalStorage();
  const prevScene = viewport.scene;
  const prevUserObjects = sceneStore.userObjects;
  const prevSelected = sceneStore.selected;
  const prevSelectedList = sceneStore.selectedList;
  const prevPaintTextures = sceneStore.paintTextures;
  const prevDoc = globalThis.document;
  const prevImg = globalThis.Image;
  const prevImageData = globalThis.ImageData;
  const fakeCtx = {
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    fillRect() {},
    drawImage() {},
    putImageData() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    rect() {},
    closePath() {},
    fill() {},
    stroke() {},
    save() {},
    restore() {},
  };
  globalThis.ImageData = function MockImageData(data, width, height) {
    return { data, width, height };
  };
  globalThis.Image = class MockImage {
    set src(val) {
      this._src = val;
      this.naturalWidth = 2;
      this.naturalHeight = 2;
      this.width = 2;
      this.height = 2;
      if (typeof this.onload === 'function') this.onload();
    }
    get src() {
      return this._src || '';
    }
  };
  globalThis.document = {
    querySelectorAll: () => [],
    querySelector: () => null,
    getElementById: () => null,
    createElement: (tag) => {
      const m = makeMockEl(tag);
      if (tag === 'canvas') {
        m.width = 0;
        m.height = 0;
        m.getContext = () => fakeCtx;
        m.toDataURL = () => 'data:image/png;base64,TESTTEX';
      }
      return m;
    },
  };

  try {
    const scene = new Scene();
    viewport.scene = scene;
    sceneStore.userObjects = [];
    sceneStore.selected = null;
    sceneStore.selectedList = [];
    sceneStore.paintTextures = [];

    // 1. Carpeta con malla + luz
    const folder = new Object3D();
    folder.name = 'Farol';
    folder.isFolder = true;
    folder.position.set(8, 2, -4);
    const bodyMesh = new Mesh(new BoxGeometry(1, 2, 1), new StandardMaterial({ color: 0x3366ff }));
    bodyMesh.name = 'Poste';
    const bulbLight = new PointLight(0xffeeaa, 10, 14, 2);
    bulbLight.name = 'Foco';
    bulbLight.position.set(0, 1.5, 0);
    folder.add(bodyMesh, bulbLight);

    const savedFolder = await saveOutlinerNodeToMyThings(folder, { name: 'Farol Urbano' });
    assert.ok(savedFolder?.id);
    assert.equal(savedFolder.kind, 'folder');

    const spawnedFolderRes = await spawnMyThingIntoScene(savedFolder, { recordHistory: false, autoSelect: false });
    assert.ok(spawnedFolderRes?.obj);
    assert.equal(spawnedFolderRes.obj.isFolder, true);
    assert.equal(spawnedFolderRes.obj.position.x, 0);
    assert.equal(spawnedFolderRes.obj.children.length, 2);
    assert.equal(spawnedFolderRes.obj.children[0].isMesh, true);
    assert.equal(spawnedFolderRes.obj.children[1].isPointLight, true);

    // 2. Cadena de huesos
    const boneA = new Bone('Muslo');
    boneA.length = 1.1;
    const boneB = new Bone('Pierna');
    boneB.length = 1.0;
    boneB.position.set(0, -1.1, 0);
    boneA.add(boneB);

    const payloadBone = await serializeNodeSubtreePayload(boneA);
    assert.equal(payloadBone.nodes[0].kind, 'bone');
    const savedBone = await saveOutlinerNodeToMyThings(boneA, { name: 'Pierna Base' });
    assert.equal(savedBone.kind, 'bone');
    const spawnedBoneRes = await spawnMyThingIntoScene(savedBone, { recordHistory: false, autoSelect: false });
    assert.ok(spawnedBoneRes?.obj?.isBone);
    assert.equal(spawnedBoneRes.obj.children.length, 1);
    assert.equal(spawnedBoneRes.obj.children[0].isBone, true);

    // 3. Textura directa: sin selección crea plano texturizado; con malla seleccionada aplica la textura
    const rgba = new Uint8Array([
      255, 0, 0, 255,
      0, 255, 0, 255,
      0, 0, 255, 255,
      255, 255, 0, 255,
    ]);
    const tex = new Texture({
      width: 2,
      height: 2,
      mipmaps: [{ width: 2, height: 2, data: rgba }],
    });
    tex.userData = { customName: 'Mosaico', paintSpaceId: 'space_old', paintFolderId: 'folder_old' };
    const savedTex = await saveTextureToMyThings(tex, { name: 'Mosaico' });
    assert.ok(savedTex?.id);
    assert.equal(savedTex.kind, 'texture');
    assert.equal(savedTex.payload.textureEntry.userData?.paintSpaceId, undefined);

    // Caso A: sin selección -> crea plano con textura
    sceneStore.selected = null;
    const spawnedPlaneRes = await spawnMyThingIntoScene(savedTex, { recordHistory: false, autoSelect: false });
    assert.ok(spawnedPlaneRes?.obj?.isMesh);
    assert.ok(spawnedPlaneRes?.texture?.isTexture);

    // Caso B: con malla seleccionada -> aplica textura al material
    const targetCube = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xcccccc }));
    scene.add(targetCube);
    sceneStore.selected = targetCube;
    const appliedRes = await spawnMyThingIntoScene(savedTex, { recordHistory: false, autoSelect: false });
    assert.equal(appliedRes.target, targetCube);
    assert.ok(targetCube.material.map?.isTexture);
  } finally {
    viewport.scene = prevScene;
    sceneStore.userObjects = prevUserObjects;
    sceneStore.selected = prevSelected;
    sceneStore.selectedList = prevSelectedList;
    sceneStore.paintTextures = prevPaintTextures;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevImg === undefined) delete globalThis.Image;
    else globalThis.Image = prevImg;
    if (prevImageData === undefined) delete globalThis.ImageData;
    else globalThis.ImageData = prevImageData;
    restoreLs();
  }
});

test('dragVisual crea fantasma elevado con insignia dinámica y resalta Escena al pasar encima', () => {
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevBtnNavScene = dom.btnNavScene;
  const prevSaveDropZone = dom.sceneSaveDropZone;
  const prevMyThingsDrop = dom.sceneMyThingsDropzone;

  const appShell = makeMockEl('div', 'app-shell');
  appShell.classList.add('app-shell');
  const body = makeMockEl('body');
  const btnNavScene = makeMockEl('button', 'btn-nav-scene');
  const saveDropZone = makeMockEl('div', 'scene-save-drop-zone');
  saveDropZone.hidden = true;
  const myThingsDrop = makeMockEl('div', 'scene-mythings-dropzone');
  const sourceItem = makeMockEl('li', 'source-item');

  let hoveredElement = null;
  globalThis.document = {
    body,
    querySelector(sel) {
      if (sel === '.app-shell') return appShell;
      return null;
    },
    createElement(tag) {
      return makeMockEl(tag);
    },
    elementFromPoint() {
      return hoveredElement;
    },
  };
  globalThis.requestAnimationFrame = (fn) => {
    fn();
    return 1;
  };
  dom.btnNavScene = btnNavScene;
  dom.sceneSaveDropZone = saveDropZone;
  dom.sceneMyThingsDropzone = myThingsDrop;

  try {
    const ghost = startFloatingDragGhost({
      sourceEl: sourceItem,
      clientX: 120,
      clientY: 60,
      label: 'Espada Épica',
      subtitle: 'Objeto 3D',
      kind: 'object',
      allowSceneDrop: true,
      initialHint: 'Reordenar',
    });

    assert.ok(ghost);
    assert.equal(ghost.classList.contains('is-lifted'), true);
    assert.equal(body.classList.contains('is-m3d-item-dragging'), true);
    assert.equal(btnNavScene.classList.contains('is-scene-drop-ready'), true);
    assert.equal(saveDropZone.hidden, false);

    // Simular paso por encima del botón Escena
    hoveredElement = btnNavScene;
    assert.equal(isPointOverSceneSaveDrop(40, 20), true);
    const overScene = updateSceneSaveDropHover(40, 20);
    assert.equal(overScene, true);
    assert.equal(btnNavScene.classList.contains('is-scene-drop-hover'), true);
    assert.equal(saveDropZone.classList.contains('is-drop-target'), true);

    updateFloatingDragGhost(40, 20, {
      hintText: 'Suelta para guardar en Mis Cosas',
      hintTone: 'scene',
    });
    assert.equal(ghost.classList.contains('is-over-scene'), true);

    endFloatingDragGhost();
    assert.equal(appShell.children.length, 0);
    assert.equal(body.classList.contains('is-m3d-item-dragging'), false);
    assert.equal(btnNavScene.classList.contains('is-scene-drop-ready'), false);
    assert.equal(saveDropZone.hidden, true);
  } finally {
    endFloatingDragGhost();
    dom.btnNavScene = prevBtnNavScene;
    dom.sceneSaveDropZone = prevSaveDropZone;
    dom.sceneMyThingsDropzone = prevMyThingsDrop;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prevRaf;
  }
});

test('cableado de studio.html, outliner.js, paintController.js y sw.js para Mis Cosas y arrastre visual', () => {
  const studioHtml = readRoot('studio.html');
  assert.match(studioHtml, /data-scene-sec="mis-cosas"/);
  assert.match(studioHtml, /id="scene-sec-mythings"/);
  assert.match(studioHtml, /id="scene-save-drop-zone"/);
  assert.match(studioHtml, /id="save-my-thing-modal"/);

  // Confirmar que save-my-thing-modal está fuera de .app-shell junto a los demás .studio-modal
  const firstModalIdx = studioHtml.indexOf('id="export-options-modal"');
  const modalIdx = studioHtml.indexOf('id="save-my-thing-modal"');
  const dropOverlayIdx = studioHtml.indexOf('id="drop-overlay"');
  assert.ok(firstModalIdx > 0 && modalIdx > firstModalIdx && modalIdx < dropOverlayIdx);

  const outlinerSrc = readRoot('editor/ui/outliner.js');
  assert.equal(outlinerSrc.includes('if (obj.isBone) return;'), false);
  assert.match(outlinerSrc, /openSaveMyThingModal\(moving\)/);
  assert.match(outlinerSrc, /isPointOverSceneSaveDrop/);

  const paintSrc = readRoot('editor/paintController.js');
  assert.match(paintSrc, /saveTextureDirectlyToMyThings\(movingTex\)/);
  assert.equal(
    /item\.addEventListener\('dragstart',[\s\S]*?clearTimeout\(holdTimer\)/.test(paintSrc),
    false
  );

  const swSrc = readRoot('sw.js');
  assert.match(swSrc, /\.\/editor\/myThingsStorage\.js/);
  assert.match(swSrc, /\.\/editor\/scene\/myThings\.js/);
  assert.match(swSrc, /\.\/editor\/ui\/dragVisual\.js/);
  assert.match(swSrc, /\.\/editor\/ui\/myThingsUI\.js/);
});
