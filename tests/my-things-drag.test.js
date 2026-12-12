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
import { Bone, Skeleton, SkinnedMesh } from '../src/modules/rigging.js';
import { GizmoRenderer2D } from '../src/modules/gizmo.js';
import { AnimationClip, VectorKeyframeTrack } from '../src/modules/animation.js';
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
  isPointOutsideElementBounds,
  createDragEdgeAutoScroller,
} from '../editor/ui/dragVisual.js';
import { dom } from '../editor/dom.js';
import { viewport, sceneStore, timeline, lighting, cameraView, getCameraMeta, setCameraMeta, markUserNode } from '../editor/store.js';
import { history } from '../editor/history.js';
import {
  reparentObject,
  createFolder,
  clearUserObjects,
  deleteSelected,
  duplicateSelected,
  applyEnvironmentPreset,
  setNeutralLightingMode,
} from '../editor/sceneActions.js';
import { syncSelectedUI } from '../editor/ui/objectInspector.js';
import { getRigContext } from '../editor/rigController.js';
import { selectObject } from '../editor/viewport.js';
import { syncParentSelectorUI } from '../editor/ui/inspector/parentSelector.js';
import { serializeStudioScene } from '../editor/projectSerializer.js';
import { restoreProjectSceneData } from '../editor/project/serializer/sceneGraph.js';
import { SkeletonHelper, cloneObject } from '../src/modules/rigging.js';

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

    // 1. Carpeta con malla + luz (preserva posición real y sombras)
    const folder = new Object3D();
    folder.name = 'Farol';
    folder.isFolder = true;
    folder.position.set(8, 2, -4);
    folder.rotation.order = 'YXZ';
    folder.userData = { tagProp: 'farol_custom' };
    const bodyMesh = new Mesh(new BoxGeometry(1, 2, 1), new StandardMaterial({ color: 0x3366ff }));
    bodyMesh.name = 'Poste';
    const bulbLight = new PointLight(0xffeeaa, 10, 14, 2);
    bulbLight.name = 'Foco';
    bulbLight.position.set(0, 1.5, 0);
    bulbLight.shadow.mapSize = 2048;
    bulbLight.shadow.bias = 0.004;
    bulbLight.shadow.radius = 2.5;
    bulbLight.shadow.autoQuality = false;
    folder.add(bodyMesh, bulbLight);

    const savedFolder = await saveOutlinerNodeToMyThings(folder, { name: 'Farol Urbano' });
    assert.ok(savedFolder?.id);
    assert.equal(savedFolder.kind, 'folder');

    const spawnedFolderRes = await spawnMyThingIntoScene(savedFolder, { recordHistory: false, autoSelect: false });
    assert.ok(spawnedFolderRes?.obj);
    assert.equal(spawnedFolderRes.obj.isFolder, true);
    assert.equal(spawnedFolderRes.obj.position.x, 8);
    assert.equal(spawnedFolderRes.obj.position.y, 2);
    assert.equal(spawnedFolderRes.obj.position.z, -4);
    assert.equal(spawnedFolderRes.obj.rotation.order, 'YXZ');
    assert.equal(spawnedFolderRes.obj.userData?.tagProp, 'farol_custom');
    assert.equal(spawnedFolderRes.obj.children.length, 2);
    assert.equal(spawnedFolderRes.obj.children[0].isMesh, true);
    assert.equal(spawnedFolderRes.obj.children[1].isPointLight, true);
    assert.equal(spawnedFolderRes.obj.children[1].shadow.mapSize, 2048);
    assert.equal(spawnedFolderRes.obj.children[1].shadow.radius, 2.5);
    assert.equal(spawnedFolderRes.obj.children[1].shadow.autoQuality, false);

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

  const saveModalTpl = readRoot('editor/ui/templates/saveMyThingModalTemplate.js');
  assert.match(saveModalTpl, /id="save-my-thing-modal"/);

  // Confirmar que save-my-thing-modal se monta fuera de .app-shell junto a los demás .studio-modal (en document.body antes de #drop-overlay)
  const lazyPanelsSrc = readRoot('editor/ui/lazyPanels.js');
  assert.match(
    lazyPanelsSrc,
    /function getModalMountTarget\(\)[\s\S]*?getElementById\('drop-overlay'\)[\s\S]*?parent:\s*document\.body,\s*before/
  );
  assert.match(
    lazyPanelsSrc,
    /saveMyThingModal:\s*\{[\s\S]*?const modals = getModalMountTarget\(\);[\s\S]*?mod\.SAVE_MY_THING_MODAL_HTML/
  );
  assert.ok(studioHtml.indexOf('id="drop-overlay"') > studioHtml.indexOf('</div>\n\n          <!-- Pantalla de aviso'));

  const outlinerSrc = readRoot('editor/ui/outliner.js');
  assert.equal(outlinerSrc.includes('if (obj.isBone) return;'), false);
  assert.match(outlinerSrc, /openSaveMyThingModal\(moving\)/);
  assert.match(outlinerSrc, /isPointOverSceneSaveDrop/);
  assert.match(outlinerSrc, /outliner-folder-group/);
  assert.match(outlinerSrc, /isPointOutsideElementBounds/);
  assert.match(outlinerSrc, /createDragEdgeAutoScroller/);

  const paintSrc = readRoot('editor/paintController.js');
  assert.match(paintSrc, /saveTextureDirectlyToMyThings\(movingTex\)/);
  assert.match(paintSrc, /isPointOutsideElementBounds/);
  assert.match(paintSrc, /createDragEdgeAutoScroller/);
  assert.equal(
    /item\.addEventListener\('dragstart',[\s\S]*?clearTimeout\(holdTimer\)/.test(paintSrc),
    false
  );

  const dockCss = readRoot('styles/dock-and-popovers.css');
  assert.match(dockCss, /\.outliner-folder-group\s*\{[\s\S]*rgba\(255,\s*255,\s*255/);
  assert.match(dockCss, /\.outliner-folder-group\.is-selected\s*\{[\s\S]*var\(--accent-border\)[\s\S]*var\(--accent\)/);
  assert.match(dockCss, /\.object-item\.is-folder\.is-selected\s*\{[\s\S]*var\(--accent-soft\)/);
  assert.equal(/\.object-item\.is-folder\s*\{[^}]*var\(--accent-soft\)/.test(dockCss), false);

  const toolsCss = readRoot('styles/tools-bars.css');
  assert.match(toolsCss, /\.paint-tex-folder\s*\{[\s\S]*var\(--accent-border\)[\s\S]*var\(--accent\)/);

  const swSrc = readRoot('sw.js');
  assert.match(swSrc, /\.\/editor\/myThingsStorage\.js/);
  assert.match(swSrc, /\.\/editor\/scene\/myThings\.js/);
  assert.match(swSrc, /\.\/editor\/ui\/dragVisual\.js/);
  assert.match(swSrc, /\.\/editor\/ui\/myThingsUI\.js/);
});

test('guardar en Mis Cosas preserva meta de cámaras, animaciones del subárbol y texturas vinculadas', async () => {
  const restoreLs = installLocalStorage();
  const prevScene = viewport.scene;
  const prevUserObjects = sceneStore.userObjects;
  const prevAnimations = sceneStore.animations;
  const prevPaintTextures = sceneStore.paintTextures;
  const prevTextureSpaces = sceneStore.textureSpaces;

  try {
    const scene = new Scene();
    viewport.scene = scene;
    sceneStore.userObjects = [];
    sceneStore.animations = [];
    sceneStore.paintTextures = [];
    sceneStore.textureSpaces = {
      sp_cam: { folderCounter: 1, folders: [{ id: 'f1', name: 'Variantes', collapsed: false }] },
    };
    timeline.clearAllClips();

    const rigGroup = new Object3D();
    rigGroup.name = 'Cámara Animada';
    rigGroup.position.set(3, 1.5, -2);
    rigGroup.userData = { paintSpaceId: 'sp_cam' };

    const cam = new PerspectiveCamera(35, 16 / 9, 0.2, 500);
    cam.name = 'CamDetalle';
    setCameraMeta(cam, { showThirds: false, includeGrid: true });
    rigGroup.add(cam);
    scene.add(rigGroup);
    sceneStore.userObjects.push(rigGroup);

    const unusedSpaceTex = Texture.createPreset('checker', { size: 32 });
    unusedSpaceTex.userData = {
      ...(unusedSpaceTex.userData || {}),
      customName: 'Variante',
      paintSpaceId: 'sp_cam',
      paintFolderId: 'f1',
    };
    sceneStore.paintTextures.push(unusedSpaceTex);

    const clip = new AnimationClip('Paneo', 2.0);
    const track = new VectorKeyframeTrack('pos', [0, 2], [3, 1.5, -2, 6, 1.5, -2]);
    track.property = 'position';
    track.target = rigGroup;
    clip.addTrack(track);
    timeline.registerImportedClips(rigGroup, [clip]);
    sceneStore.animations = timeline.getAllClips();

    const saved = await saveOutlinerNodeToMyThings(rigGroup, { name: 'Cámara Completa' });
    assert.equal(saved.payload.clips.length, 1);
    assert.equal(saved.payload.clips[0].name, 'Paneo');
    assert.equal(saved.payload.paintTextureEntries.length, 1);

    // Restaurar sobre timeline limpio y verificar cámara + clip + textura vinculada
    timeline.clearAllClips();
    sceneStore.animations = [];
    sceneStore.paintTextures = [];
    sceneStore.textureSpaces = {};

    const spawned = await spawnMyThingIntoScene(saved, { recordHistory: false, autoSelect: false });
    assert.ok(spawned?.obj);
    assert.equal(spawned.obj.position.x, 3);
    const spawnedCam = spawned.obj.children.find((c) => c.isCamera);
    assert.ok(spawnedCam);
    assert.equal(getCameraMeta(spawnedCam).showThirds, false);
    assert.equal(getCameraMeta(spawnedCam).includeGrid, true);
    assert.equal(sceneStore.paintTextures.length, 1);
    assert.equal(sceneStore.textureSpaces.sp_cam?.folders?.[0]?.name, 'Variantes');
    const restoredClips = timeline.getObjectClips(spawned.obj);
    assert.equal(restoredClips.length, 1);
    assert.equal(restoredClips[0].name, 'Paneo');
  } finally {
    timeline.clearAllClips();
    viewport.scene = prevScene;
    sceneStore.userObjects = prevUserObjects;
    sceneStore.animations = prevAnimations;
    sceneStore.paintTextures = prevPaintTextures;
    sceneStore.textureSpaces = prevTextureSpaces;
    restoreLs();
  }
});

test('isPointOutsideElementBounds y createDragEdgeAutoScroller funcionan en límites y scroll vertical', () => {
  const folderEl = {
    getBoundingClientRect: () => ({ left: 40, top: 100, right: 260, bottom: 240, width: 220, height: 140 }),
  };
  assert.equal(isPointOutsideElementBounds(folderEl, { clientX: 120, clientY: 160 }, 2), false);
  assert.equal(isPointOutsideElementBounds(folderEl, { clientX: 20, clientY: 160 }, 2), true);
  assert.equal(isPointOutsideElementBounds(folderEl, { clientX: 120, clientY: 250 }, 2), true);

  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  let queuedStep = null;
  globalThis.requestAnimationFrame = (fn) => {
    queuedStep = fn;
    return 1;
  };
  globalThis.cancelAnimationFrame = () => {
    queuedStep = null;
  };
  globalThis.document = {
    documentElement: { classList: { contains: () => false } },
  };
  globalThis.window = { innerWidth: 400, innerHeight: 800 };

  try {
    const listEl = {
      clientWidth: 260,
      clientHeight: 200,
      scrollHeight: 600,
      scrollTop: 50,
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 260, bottom: 200, width: 260, height: 200 }),
    };
    let scrollCallbacks = 0;
    const scroller = createDragEdgeAutoScroller(listEl, {
      edgePx: 44,
      maxSpeedPx: 12,
      onScroll: () => {
        scrollCallbacks++;
      },
    });
    // Cerca del borde inferior -> baja scrollTop
    scroller.update({ clientX: 100, clientY: 192, pointerId: 1 });
    assert.ok(queuedStep);
    queuedStep();
    assert.ok(listEl.scrollTop > 50);
    assert.equal(scrollCallbacks, 1);

    // Cerca del borde superior -> sube scrollTop
    const afterDown = listEl.scrollTop;
    scroller.update({ clientX: 100, clientY: 6, pointerId: 1 });
    queuedStep();
    assert.ok(listEl.scrollTop < afterDown);
    scroller.stop();
  } finally {
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test('carpetas en Outliner son neutras sin selección, huesos pueden sacarse con undo/redo y ser padres de otros objetos', async () => {
  const prevScene = viewport.scene;
  const prevUserObjects = sceneStore.userObjects;
  const prevSelected = sceneStore.selected;
  const prevSelectedList = sceneStore.selectedList;
  const prevObjCounter = sceneStore.objectCounter;
  const prevFolderCounter = sceneStore.folderCounter;
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevObjParentRow = dom.objParentRow;
  const prevObjParentSelect = dom.objParentSelect;
  const prevBtnObjUnparent = dom.btnObjUnparent;

  history.clear();
  globalThis.requestAnimationFrame = () => 1;

  try {
    const scene = new Scene();
    viewport.scene = scene;
    sceneStore.userObjects = [];
    sceneStore.selected = null;
    sceneStore.selectedList = [];

    // 1. Verificar que parentSelector permite huesos y muestra [Hueso] como candidato padre
    const makeMockEl = (tag) => {
      const el = {
        tagName: tag.toUpperCase(),
        children: [],
        hidden: false,
        disabled: false,
        value: '',
        textContent: '',
        _innerHTML: '',
        appendChild(ch) {
          this.children.push(ch);
          return ch;
        },
        set innerHTML(v) {
          this._innerHTML = String(v);
          if (!v) this.children = [];
        },
        get innerHTML() {
          return this._innerHTML;
        },
      };
      return el;
    };
    globalThis.document = {
      activeElement: null,
      createElement: (tag) => makeMockEl(tag),
      querySelectorAll: () => [],
      querySelector: () => null,
      getElementById: () => null,
    };
    dom.objParentRow = makeMockEl('div');
    dom.objParentSelect = makeMockEl('select');
    dom.btnObjUnparent = makeMockEl('button');

    // 2. Sacar hueso de una malla normal (Mesh) hacia raíz de escena con keepWorld y undo/redo
    const hostCube = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    hostCube.name = 'CuboHost';
    hostCube.position.set(4, 0, 0);
    scene.add(hostCube);
    sceneStore.userObjects.push(hostCube);
    markUserNode(hostCube);

    const looseBone = new Bone();
    looseBone.name = 'HuesoSuelto';
    looseBone.length = 1.2;
    looseBone.position.set(1, 2, 0);
    hostCube.add(looseBone);
    scene.updateMatrixWorld(true, true);

    syncParentSelectorUI(looseBone);
    assert.equal(dom.objParentRow.hidden, false);
    assert.equal(dom.btnObjUnparent.disabled, false);

    const movedOut = reparentObject(looseBone, scene, { keepWorld: true, recordHistory: true });
    assert.equal(movedOut, true);
    assert.equal(looseBone.parent, scene);
    assert.equal(sceneStore.userObjects.includes(looseBone), true);
    assert.ok(Math.abs(looseBone.position.x - 5) < 1e-4);
    assert.ok(Math.abs(looseBone.position.y - 2) < 1e-4);

    // 3. Emparentar otro objeto dentro del hueso y comprobar herencia de transform + selector
    const childSphere = new Mesh(new BoxGeometry(0.5, 0.5, 0.5), new StandardMaterial());
    childSphere.name = 'EsferaHija';
    childSphere.position.set(5, 4, 0);
    scene.add(childSphere);
    sceneStore.userObjects.push(childSphere);
    markUserNode(childSphere);

    syncParentSelectorUI(childSphere);
    const hasBoneOption = dom.objParentSelect.children.some((opt) =>
      String(opt.textContent).includes('[Hueso] HuesoSuelto')
    );
    assert.equal(hasBoneOption, true);

    const parentedToBone = reparentObject(childSphere, looseBone, { keepWorld: true, recordHistory: true });
    assert.equal(parentedToBone, true);
    assert.equal(childSphere.parent, looseBone);
    assert.equal(sceneStore.userObjects.includes(childSphere), false);
    assert.ok(Math.abs(childSphere.position.x - 0) < 1e-4);
    assert.ok(Math.abs(childSphere.position.y - 2) < 1e-4);

    // Al mover el hueso padre, su hijo se mueve en mundo
    looseBone.position.x += 3;
    scene.updateMatrixWorld(true, true);
    assert.ok(Math.abs(childSphere.matrixWorld.elements[12] - 8) < 1e-4);

    // GizmoRenderer2D detecta huesos sueltos en escena aunque no estén dentro de una malla
    const r2d = new GizmoRenderer2D();
    const standalone = r2d._collectStandaloneSceneBones(scene);
    assert.equal(standalone.includes(looseBone), true);

    // Agrupar un hueso en carpeta también funciona
    const boneFolder = createFolder({ children: [looseBone], recordHistory: true, select: false });
    assert.ok(boneFolder?.isFolder);
    assert.equal(looseBone.parent, boneFolder);

    // 4. Sacar un hueso de un SkinnedMesh desvincula el esqueleto y conserva Undo/Redo
    const skGeo = new BoxGeometry(1, 1, 1);
    const vCount = skGeo.attributes.position.count;
    const si = new Float32Array(vCount * 4);
    const sw = new Float32Array(vCount * 4);
    for (let i = 0; i < vCount; i++) {
      sw[i * 4] = 1;
    }
    skGeo.setAttribute('skinIndex', si, 4);
    skGeo.setAttribute('skinWeight', sw, 4);
    const skinned = new SkinnedMesh(skGeo, new StandardMaterial());
    skinned.name = 'MallaRig';
    skinned.position.set(-3, 0, 0);
    const skBone = new Bone();
    skBone.name = 'HuesoRig';
    skinned.add(skBone);
    scene.add(skinned);
    sceneStore.userObjects.push(skinned);
    scene.updateMatrixWorld(true, true);
    skinned.bind(new Skeleton([skBone]));
    assert.equal(skinned.skeleton.bones.length, 1);

    const detached = reparentObject(skBone, scene, { keepWorld: true, recordHistory: true });
    assert.equal(detached, true);
    assert.equal(skBone.parent, scene);
    assert.equal(skinned.skeleton.bones.length, 0);
    assert.equal(skinned.updateSkinnedVertices(), false);

    history.undo();
    assert.equal(skBone.parent, skinned);
    assert.equal(skinned.skeleton.bones.length, 1);

    history.redo();
    assert.equal(skBone.parent, scene);
    assert.equal(skinned.skeleton.bones.length, 0);

    // 5. Serialización / restauración preserva hueso raíz y objeto hijo emparentado a ese hueso
    const savedScene = serializeStudioScene({
      viewport,
      sceneStore,
      lighting,
      cameraView,
      timeline,
      getCameraMeta,
    });
    clearUserObjects({ dispose: false });
    await restoreProjectSceneData(savedScene, {
      viewport,
      sceneStore,
      lighting,
      cameraView,
      timeline,
      dom,
      clearUserObjects,
      setCameraMeta,
      markUserNode,
      applyEnvironmentPreset,
      setNeutralLightingMode,
      history,
    });
    let restoredBone = null;
    let restoredChild = null;
    scene.traverse((n) => {
      if (n.isBone && n.name === 'HuesoSuelto') restoredBone = n;
      if (n.name === 'EsferaHija') restoredChild = n;
    });
    assert.ok(restoredBone);
    assert.ok(restoredChild);
    assert.equal(restoredChild.parent, restoredBone);

    // 6. Eliminar hueso en Outliner no está bloqueado cuando cuelga de Mesh normal
    const outlinerSrc = readRoot('editor/ui/outliner.js');
    assert.equal(outlinerSrc.includes('!obj.isBone || obj.parent?.isBone'), false);
    assert.equal(outlinerSrc.includes('dragNode.isBone && !targetParent.isBone'), false);
    deleteSelected(restoredBone);
    assert.equal(restoredBone.parent, null);
  } finally {
    history.clear();
    viewport.scene = prevScene;
    sceneStore.userObjects = prevUserObjects;
    sceneStore.selected = prevSelected;
    sceneStore.selectedList = prevSelectedList;
    sceneStore.objectCounter = prevObjCounter;
    sceneStore.folderCounter = prevFolderCounter;
    dom.objParentRow = prevObjParentRow;
    dom.objParentSelect = prevObjParentSelect;
    dom.btnObjUnparent = prevBtnObjUnparent;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prevRaf;
  }
});

test('duplicar hueso padre con hijos (objetos, luces, cámaras, sub-huesos) y conectar huesos al emparentar', () => {
  const prevScene = viewport.scene;
  const prevUserObjects = sceneStore.userObjects;
  const prevSelected = sceneStore.selected;
  const prevSelectedList = sceneStore.selectedList;
  const prevCameraCounter = sceneStore.cameraCounter;
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevBtnDockDup = dom.btnDockDuplicate;
  const prevBtnDupObj = dom.btnDuplicateObj;
  const prevBtnDelObj = dom.btnDeleteObj;
  const prevBtnToolbarDel = dom.btnToolbarDelete;
  const prevBtnFocusObj = dom.btnFocusObj;
  const prevObjEmpty = dom.objectEmpty;
  const prevObjEditor = dom.objectEditor;
  const prevSelectHook = history._hooks.selectObject;

  history.clear();
  history.setHooks({ selectObject });
  globalThis.requestAnimationFrame = () => 1;

  try {
    const makeEl = (tag) => ({
      tagName: tag.toUpperCase(),
      children: [],
      hidden: false,
      disabled: false,
      value: '',
      textContent: '',
      classList: { add() {}, remove() {}, toggle() {} },
      setAttribute() {},
      removeAttribute() {},
    });
    globalThis.document = {
      activeElement: null,
      createElement: (tag) => makeEl(tag),
      querySelectorAll: () => [],
      querySelector: () => null,
      getElementById: () => null,
    };

    dom.btnDockDuplicate = makeEl('button');
    dom.btnDuplicateObj = makeEl('button');
    dom.btnDeleteObj = makeEl('button');
    dom.btnToolbarDelete = makeEl('button');
    dom.btnFocusObj = makeEl('button');
    dom.objectEmpty = makeEl('div');
    dom.objectEditor = makeEl('div');

    const scene = new Scene();
    viewport.scene = scene;
    sceneStore.userObjects = [];
    sceneStore.selected = null;
    sceneStore.selectedList = [];

    // 1. Hueso padre de 2 objetos (+ luz, cámara e hijo hueso)
    const parentBone = new Bone();
    parentBone.name = 'HuesoBrazo';
    parentBone.length = 1.4;
    parentBone.position.set(1, 2, 0);
    parentBone.userData = {
      rigType: 'ik',
      ikRole: 'upper',
      ikChainId: 'arm_L',
      ikColor: 'orange',
    };

    const obj1 = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial({ color: 0xff4444 }));
    obj1.name = 'MallaUno';
    obj1.position.set(0.5, 0, 0);

    const obj2 = new Mesh(new BoxGeometry(0.6, 0.6, 0.6), new StandardMaterial({ color: 0x44ff44 }));
    obj2.name = 'MallaDos';
    obj2.position.set(-0.5, 0.5, 0);

    const childBone = new Bone();
    childBone.name = 'HuesoAntebrazo';
    childBone.length = 1.0;
    childBone.position.set(0, 1.4, 0);

    const childLight = new PointLight(0xffffff, 1.5, 8);
    childLight.name = 'LuzHija';
    childLight.position.set(0, 0.3, 1);

    const childCam = new PerspectiveCamera(50, 1, 0.1, 100);
    childCam.name = 'CamHija';
    childCam.position.set(0, 0, 2);

    parentBone.add(obj1, obj2, childBone, childLight, childCam);
    scene.add(parentBone);
    sceneStore.userObjects.push(parentBone);
    markUserNode(parentBone);
    scene.updateMatrixWorld(true, true);

    sceneStore.selected = parentBone;
    sceneStore.selectedList = [parentBone];
    syncSelectedUI();
    assert.equal(dom.btnDockDuplicate.disabled, false, 'dock duplicate debe habilitarse para Bone');
    assert.equal(dom.btnDuplicateObj.disabled, false, 'inspector duplicate debe habilitarse para Bone');

    const rigCtx = getRigContext();
    assert.equal(rigCtx.root, parentBone, 'getRigContext debe resolver hueso raíz con mallas hijas');
    assert.equal(rigCtx.meshes.length, 2, 'getRigContext debe detectar los 2 objetos hijos del hueso');

    const camCountBefore = sceneStore.cameraCounter;
    duplicateSelected();

    const copyBone = sceneStore.selected;
    assert.ok(copyBone && copyBone !== parentBone, 'debe seleccionar la copia del hueso');
    assert.equal(copyBone.isBone, true);
    assert.equal(copyBone.length, 1.4);
    assert.equal(copyBone.parent, scene);
    assert.equal(copyBone.userData.rigType, undefined, 'metadatos IK huérfanos deben limpiarse al duplicar');
    assert.equal(sceneStore.cameraCounter, camCountBefore + 1);

    const clonedMeshes = copyBone.children.filter((c) => c.isMesh);
    assert.equal(clonedMeshes.length, 2, 'la copia del hueso debe incluir los 2 objetos hijos');
    assert.notEqual(clonedMeshes[0], obj1);
    assert.notEqual(clonedMeshes[1], obj2);
    assert.notEqual(clonedMeshes[0].material, obj1.material, 'materiales deben clonarse');
    assert.equal(clonedMeshes[0].name, 'MallaUno');
    assert.equal(clonedMeshes[1].name, 'MallaDos');
    assert.ok(copyBone.children.some((c) => c.isBone && c !== childBone && c.name === 'HuesoAntebrazo'));
    assert.ok(copyBone.children.some((c) => c.isPointLight && c !== childLight));
    assert.ok(copyBone.children.some((c) => c.isCamera && c !== childCam));

    // Undo / Redo de duplicado de hueso
    history.undo();
    assert.equal(copyBone.parent, null);
    assert.equal(sceneStore.selected, parentBone);
    history.redo();
    assert.equal(copyBone.parent, scene);
    assert.equal(sceneStore.selected, copyBone);

    // cloneObject con hueso ligado a SkinnedMesh externo conserva sub-huesos e hijos
    const extGeo = new BoxGeometry(1, 1, 1);
    const vCount = extGeo.attributes.position.count;
    extGeo.setAttribute('skinIndex', new Float32Array(vCount * 4), 4);
    const sw = new Float32Array(vCount * 4);
    for (let i = 0; i < vCount; i++) sw[i * 4] = 1;
    extGeo.setAttribute('skinWeight', sw, 4);
    const extSkinned = new SkinnedMesh(extGeo, new StandardMaterial());
    scene.add(extSkinned);
    extSkinned.bind(new Skeleton([parentBone]));
    const boundBoneClone = cloneObject(parentBone, { cloneMaterial: true, scene });
    assert.equal(boundBoneClone.isBone, true);
    assert.equal(boundBoneClone.children.filter((c) => c.isMesh).length, 2);
    assert.equal(boundBoneClone.children.filter((c) => c.isBone).length, 1);

    // 2. Emparentar hueso B dentro de hueso A conecta ambos huesos en SkeletonHelper (3D y 2D)
    const boneA = new Bone();
    boneA.name = 'HuesoPadre';
    boneA.length = 1.0;
    boneA.position.set(0, 0, 0);

    const boneB = new Bone();
    boneB.name = 'HuesoHijo';
    boneB.length = 1.0;
    boneB.position.set(2, 1.5, 0);

    const containerMesh = new Mesh(new BoxGeometry(1, 1, 1), new StandardMaterial());
    containerMesh.add(boneA, boneB);
    scene.add(containerMesh);
    sceneStore.userObjects.push(containerMesh);
    scene.updateMatrixWorld(true, true);

    const r2d = new GizmoRenderer2D();
    const collectedInMesh = r2d._collectStandaloneSceneBones(scene);
    assert.equal(collectedInMesh.includes(boneA), true, 'huesos dentro de Mesh regular deben recogerse');
    assert.equal(collectedInMesh.includes(boneB), true);

    const cam = new PerspectiveCamera(50, 1, 0.1, 100);
    cam.position.set(0, 1, 8);
    cam.lookAt(0, 1, 0);
    cam.updateMatrixWorld();
    cam.updateViewMatrix();
    cam.updateProjection();

    const noop = () => {};
    const fakeCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      save: noop,
      restore: noop,
      beginPath: noop,
      moveTo: noop,
      lineTo: noop,
      closePath: noop,
      fill: noop,
      stroke: noop,
      arc: noop,
      setLineDash: noop,
    };

    const helper = new SkeletonHelper([boneA, boneB]);
    helper.draw2D(fakeCtx, cam, 400, 400, { sceneRoot: scene });
    assert.equal(
      helper._rigScreens.segs.some((s) => s.bone === boneA && s.child === boneB),
      false,
      'antes de emparentar no debe haber segmento entre boneA y boneB'
    );

    const reparentOk = reparentObject(boneB, boneA, { keepWorld: true, recordHistory: true });
    assert.equal(reparentOk, true);
    assert.equal(boneB.parent, boneA);
    scene.updateMatrixWorld(true, true);

    const tailWorld = boneA.getWorldTail();
    assert.ok(Math.hypot(tailWorld.x - 2, tailWorld.y - 1.5, tailWorld.z) < 1e-4, 'getWorldTail apunta al hueso hijo');

    // Sin invalidateRig manual, draw2D detecta cambio de jerarquía y conecta boneA -> boneB
    helper.draw2D(fakeCtx, cam, 400, 400, { sceneRoot: scene });
    assert.equal(
      helper._rigScreens.segs.some((s) => s.bone === boneA && s.child === boneB),
      true,
      'al volver boneB hijo de boneA deben conectarse visualmente'
    );
    assert.equal(
      helper._rigScreens.segs.some((s) => s.bone === boneA && s.child === null),
      false,
      'boneA no debe dibujar cola suelta tras conectar con boneB'
    );

    // También cuando solo se apuntaba al padre [boneA] y se agrega/emparenta directamente boneB
    const parentOnlyHelper = new SkeletonHelper(boneA);
    history.undo();
    assert.equal(boneB.parent, containerMesh);
    parentOnlyHelper.draw2D(fakeCtx, cam, 400, 400, { sceneRoot: scene });
    assert.equal(parentOnlyHelper.bones.includes(boneB), false);

    boneB.reparent(boneA, { keepWorld: true });
    scene.updateMatrixWorld(true, true);
    parentOnlyHelper.draw2D(fakeCtx, cam, 400, 400, { sceneRoot: scene });
    assert.equal(parentOnlyHelper.bones.includes(boneB), true, 'auto-invalida al usar reparent() directo');
    assert.equal(
      parentOnlyHelper._rigScreens.segs.some((s) => s.bone === boneA && s.child === boneB),
      true
    );
  } finally {
    history.clear();
    viewport.scene = prevScene;
    sceneStore.userObjects = prevUserObjects;
    sceneStore.selected = prevSelected;
    sceneStore.selectedList = prevSelectedList;
    sceneStore.cameraCounter = prevCameraCounter;
    dom.btnDockDuplicate = prevBtnDockDup;
    dom.btnDuplicateObj = prevBtnDupObj;
    dom.btnDeleteObj = prevBtnDelObj;
    dom.btnToolbarDelete = prevBtnToolbarDel;
    dom.btnFocusObj = prevBtnFocusObj;
    dom.objectEmpty = prevObjEmpty;
    dom.objectEditor = prevObjEditor;
    history.setHooks({ selectObject: prevSelectHook });
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prevRaf;
  }
});

