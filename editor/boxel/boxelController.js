import {
  Scene,
  PerspectiveCamera,
  Renderer,
  OrbitControls,
  Picker,
  StandardMaterial,
  Texture,
  AmbientLight,
  DirectionalLight,
  Raycaster,
  Vec3,
  Euler,
  Color,
  loadOBJExporter,
} from '../../made3d.module.js';
import { GizmoMade3d } from '../../src/modules/gizmo.js';
import { GridHelper } from '../../src/modules/helpers.js';
import {
  getProject,
  listProjects,
  saveProject,
  createProject,
  getActiveProjectId,
  setActiveProjectId,
} from '../projectStorage.js';
import {
  captureViewportThumbnailAsync,
  exportProjectToGlbBlob,
  exportProjectToGltfBlob,
  renderThumbnailFromSceneData,
} from '../projectSerializer.js';
import { saveOrDownloadBlob } from '../deviceStorage.js';
import { navigateWithPreload } from '../ui/pageTransition.js';
import { markFilePickerOpen, setFileImportBusy } from '../ui/pwa.js';
import { parseVoxBuffer } from './voxParser.js';
import {
  DEFAULT_BOXEL_PALETTE,
  parseColorToInt,
  intToHexColor,
} from './voxelGrid.js';
import {
  BOXEL_UNIT,
  BlockbenchModel,
  snapBlockbenchValue,
  computeBoxFaceUVs,
  packCubeUVOffsets,
  buildCubeGeometry,
  buildBlockbenchSceneRoot,
  createBlockbenchTemplateData,
  buildBlockbenchPreviewSceneData,
  countBlockbenchElements,
} from './blockbenchModel.js';

const FACE_ORDER = ['south', 'north', 'east', 'west', 'up', 'down'];

const TOOL_HINTS = {
  select: 'Seleccionar: toca un cubo o grupo en el 3D o en el Outliner',
  translate: 'Mover: arrastra las flechas del gizmo para posicionar cubos o grupos',
  resize: 'Tamaño: arrastra los ejes del gizmo para redimensionar el cubo',
  rotate: 'Rotar: gira sobre los anillos alrededor del pivote',
  pivot: 'Pivote: ajusta el origen de rotación sin mover el cubo',
  brush: 'Pincel: toca o arrastra sobre cualquier cara para pintar píxeles',
  'paint-eraser': 'Borrador: devuelve píxeles al color base',
  'paint-bucket': 'Cubeta: rellena el área conectada dentro de la cara',
  eyedropper: 'Gotero: toca un píxel 3D o 2D para copiar su color',
  orbit: 'Cámara: arrastra para girar · dos dedos o botón derecho para desplazar',
};

function sanitizeFileBase(name, fallback = 'modelo-boxel') {
  const clean = String(name || fallback)
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_');
  return clean || fallback;
}

function roundNum(val, decimals = 3) {
  const factor = Math.pow(10, decimals);
  return Math.round((Number(val) || 0) * factor) / factor;
}

function radToDeg(rad) {
  return roundNum(((Number(rad) || 0) * 180) / Math.PI, 2);
}

function degToRad(deg) {
  return ((Number(deg) || 0) * Math.PI) / 180;
}

export function createBoxelEditorController() {
  const canvas = document.getElementById('boxel-canvas');
  const viewportWrap = document.getElementById('boxel-viewport-wrap');
  const nameInput = document.getElementById('boxel-project-name');
  const saveStatusEl = document.getElementById('boxel-save-status');
  const toastEl = document.getElementById('boxel-toast');
  const hintEl = document.getElementById('boxel-viewport-hint');

  const btnProjects = document.getElementById('btn-boxel-projects');
  const btnSettings = document.getElementById('btn-boxel-settings');
  const btnSave = document.getElementById('btn-boxel-save');
  const btnUndo = document.getElementById('btn-boxel-undo');
  const btnRedo = document.getElementById('btn-boxel-redo');
  const btnSpace = document.getElementById('btn-boxel-space');
  const btnGrid = document.getElementById('btn-boxel-grid');
  const btnWireframe = document.getElementById('btn-boxel-wireframe');
  const btnShadows = document.getElementById('btn-boxel-shadows');
  const btnFocus = document.getElementById('btn-boxel-focus');
  const btnExport = document.getElementById('btn-boxel-export');

  const btnToggleInspector = document.getElementById('btn-boxel-toggle-inspector');
  const btnCloseInspector = document.getElementById('btn-boxel-close-inspector');
  const inspectorEl = document.getElementById('boxel-inspector');

  const btnQuickCube = document.getElementById('btn-boxel-quick-cube');
  const btnQuickGroup = document.getElementById('btn-boxel-quick-group');
  const btnAddCube = document.getElementById('btn-bx-add-cube');
  const btnAddGroup = document.getElementById('btn-bx-add-group');
  const btnDup = document.getElementById('btn-bx-dup');
  const btnMirror = document.getElementById('btn-bx-mirror');
  const btnDel = document.getElementById('btn-bx-del');
  const outlinerTreeEl = document.getElementById('boxel-outliner-tree');
  const outlinerCountEl = document.getElementById('boxel-outliner-count');

  const elementSectionEl = document.getElementById('bx-element-section');
  const propEmptyEl = document.getElementById('bx-prop-empty');
  const propFormEl = document.getElementById('bx-prop-form');
  const snapSelect = document.getElementById('boxel-snap-select');
  const elNameInput = document.getElementById('bx-el-name');
  const elParentSelect = document.getElementById('bx-el-parent');
  const posXInput = document.getElementById('bx-pos-x');
  const posYInput = document.getElementById('bx-pos-y');
  const posZInput = document.getElementById('bx-pos-z');
  const sizeWrapEl = document.getElementById('bx-size-wrap');
  const sizeXInput = document.getElementById('bx-size-x');
  const sizeYInput = document.getElementById('bx-size-y');
  const sizeZInput = document.getElementById('bx-size-z');
  const pivXInput = document.getElementById('bx-piv-x');
  const pivYInput = document.getElementById('bx-piv-y');
  const pivZInput = document.getElementById('bx-piv-z');
  const btnCenterPivot = document.getElementById('btn-bx-center-pivot');
  const rotXInput = document.getElementById('bx-rot-x');
  const rotYInput = document.getElementById('bx-rot-y');
  const rotZInput = document.getElementById('bx-rot-z');
  const cubeExtraRow = document.getElementById('bx-cube-extra-row');
  const inflateInput = document.getElementById('bx-inflate');
  const mirrorUvCheckbox = document.getElementById('bx-mirror-uv');

  const paintSectionEl = document.getElementById('bx-paint-section');
  const texSizeSelect = document.getElementById('boxel-tex-size');
  const colorPickerEl = document.getElementById('boxel-color-picker');
  const colorHexInput = document.getElementById('boxel-color-hex');
  const btnAddPalette = document.getElementById('btn-boxel-add-palette');
  const paletteGridEl = document.getElementById('boxel-palette-grid');
  const btnFillCube = document.getElementById('btn-bx-fill-cube');
  const btnPackUv = document.getElementById('btn-bx-pack-uv');
  const texCanvasPreview = document.getElementById('boxel-tex-canvas');

  const statsCubesEl = document.getElementById('boxel-stats-cubes');
  const statsGroupsEl = document.getElementById('boxel-stats-groups');
  const statsTexEl = document.getElementById('boxel-stats-tex');

  const btnImport = document.getElementById('btn-boxel-import');
  const importInput = document.getElementById('boxel-import-input');
  const btnSendStudio = document.getElementById('btn-boxel-send-studio');
  const btnClear = document.getElementById('btn-boxel-clear');

  const exportModal = document.getElementById('boxel-export-modal');
  const btnExportBbmodel = document.getElementById('btn-boxel-exp-bbmodel');
  const btnExportMadeboxel = document.getElementById('btn-boxel-exp-madeboxel');
  const btnExportGlb = document.getElementById('btn-boxel-exp-glb');
  const btnExportGltf = document.getElementById('btn-boxel-exp-gltf');
  const btnExportObj = document.getElementById('btn-boxel-exp-obj');
  const btnExportPng = document.getElementById('btn-boxel-exp-png');

  const clearModal = document.getElementById('boxel-clear-modal');
  const btnConfirmClear = document.getElementById('btn-boxel-confirm-clear');

  const state = {
    project: null,
    model: new BlockbenchModel(),
    mode: 'model', // 'model' | 'paint'
    modelTool: 'translate', // 'select' | 'translate' | 'resize' | 'rotate' | 'pivot'
    paintTool: 'brush', // 'brush' | 'paint-eraser' | 'paint-bucket' | 'eyedropper' | 'orbit'
    selectedKind: null, // 'cube' | 'group' | null
    selectedId: null,
    snapStep: 1,
    gizmoSpace: 'local',
    colorHex: DEFAULT_BOXEL_PALETTE[0],
    brushSize: 1,
    showGrid: true,
    wireframe: false,
    shadows: true,
    dirty: false,
    saving: false,
    autosaveTimer: 0,
    toastTimer: 0,
    undoStack: [],
    redoStack: [],
    dragBeforeSnapshot: null,
    paintStroke: null,
    texPaintStroke: null,
    disposed: false,
    rafId: 0,
  };

  let renderer = null;
  let scene = null;
  let camera = null;
  let controls = null;
  let picker = null;
  let gizmo = null;
  let dirLight = null;
  let gridHelper = null;
  let modelRoot = null;
  let groupNodeMap = new Map();
  let cubeMeshMap = new Map();

  let offscreenTexCanvas = null;
  let sharedTexture = null;
  let sharedMaterial = null;
  const raycaster = new Raycaster();

  function showToast(msg, isError = false, duration = 2600) {
    if (!toastEl) return;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    toastEl.textContent = msg;
    toastEl.classList.toggle('is-error', Boolean(isError));
    toastEl.hidden = false;
    if (duration > 0) {
      state.toastTimer = setTimeout(() => {
        toastEl.hidden = true;
        state.toastTimer = 0;
      }, duration);
    }
  }

  function updateSaveStatus(text) {
    if (saveStatusEl) saveStatusEl.textContent = text;
  }

  function currentToolName() {
    return state.mode === 'paint' ? state.paintTool : state.modelTool;
  }

  function updateHint() {
    if (!hintEl) return;
    const t = currentToolName();
    hintEl.textContent = TOOL_HINTS[t] || '';
  }

  function resizeViewport() {
    if (!renderer || !viewportWrap || !camera) return;
    const w = Math.max(1, Math.floor(viewportWrap.clientWidth || window.innerWidth || 300));
    const h = Math.max(1, Math.floor(viewportWrap.clientHeight || window.innerHeight || 200));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjection();
    if (gizmo && typeof gizmo._layout === 'function') {
      gizmo._rect = null;
      gizmo._layout();
    }
  }

  function getPointerNdc(canvasEl, e) {
    const rect = canvasEl.getBoundingClientRect();
    const isRotated = document.documentElement.classList.contains('is-mobile-landscape-90');
    let lx;
    let ly;
    let lw;
    let lh;
    if (isRotated) {
      lw = Math.max(1, rect.height);
      lh = Math.max(1, rect.width);
      lx = ((e.clientY - rect.top) / (rect.height || 1)) * lw;
      ly = ((rect.right - e.clientX) / (rect.width || 1)) * lh;
    } else {
      lw = Math.max(1, rect.width);
      lh = Math.max(1, rect.height);
      lx = e.clientX - rect.left;
      ly = e.clientY - rect.top;
    }
    return {
      x: (lx / lw) * 2 - 1,
      y: -(ly / lh) * 2 + 1,
      lx,
      ly,
      lw,
      lh,
    };
  }

  function syncTextureCanvases() {
    if (!offscreenTexCanvas && typeof document !== 'undefined') {
      offscreenTexCanvas = document.createElement('canvas');
    }
    if (offscreenTexCanvas) {
      state.model.pixelBuffer.toCanvas(offscreenTexCanvas);
      if (sharedTexture) {
        sharedTexture.image = offscreenTexCanvas;
        sharedTexture.width = state.model.textureWidth;
        sharedTexture.height = state.model.textureHeight;
        sharedTexture.needsUpdate = true;
      }
    }
    if (texCanvasPreview) {
      if (texCanvasPreview.width !== state.model.textureWidth) {
        texCanvasPreview.width = state.model.textureWidth;
      }
      if (texCanvasPreview.height !== state.model.textureHeight) {
        texCanvasPreview.height = state.model.textureHeight;
      }
      const pctx = texCanvasPreview.getContext('2d');
      if (pctx && offscreenTexCanvas) {
        pctx.imageSmoothingEnabled = false;
        pctx.clearRect(0, 0, texCanvasPreview.width, texCanvasPreview.height);
        pctx.drawImage(offscreenTexCanvas, 0, 0);
      }
    }
  }

  function disposeModelSceneGraph() {
    for (const mesh of cubeMeshMap.values()) {
      mesh.geometry?.dispose?.();
    }
    if (modelRoot && scene) {
      scene.remove(modelRoot);
    }
    modelRoot = null;
    groupNodeMap = new Map();
    cubeMeshMap = new Map();
  }

  function rebuildSceneGraph() {
    if (!scene || !sharedMaterial) return;
    disposeModelSceneGraph();

    const built = buildBlockbenchSceneRoot(state.model, sharedMaterial);
    modelRoot = built.root;
    groupNodeMap = built.groupNodeMap;
    cubeMeshMap = built.cubeMeshMap;

    for (const mesh of cubeMeshMap.values()) {
      mesh.castShadow = state.shadows;
      mesh.receiveShadow = state.shadows;
    }
    scene.add(modelRoot);
    if (gizmo) {
      gizmo.selectionRoot = modelRoot;
    }
    syncGizmoAttachment();
    updateStatsUI();
  }

  function syncNodePositionsAndRotations() {
    for (const grp of state.model.groups) {
      const entry = groupNodeMap.get(grp.id);
      if (!entry) continue;
      const parentGrp = grp.parentId ? state.model.getGroup(grp.parentId) : null;
      const parentPivot = parentGrp ? parentGrp.pivot : [0, 0, 0];
      entry.obj.position.set(
        (grp.pivot[0] - parentPivot[0]) * BOXEL_UNIT,
        (grp.pivot[1] - parentPivot[1]) * BOXEL_UNIT,
        (grp.pivot[2] - parentPivot[2]) * BOXEL_UNIT
      );
      entry.obj.rotation.set(
        degToRad(grp.rotation[0]),
        degToRad(grp.rotation[1]),
        degToRad(grp.rotation[2])
      );
      entry.obj.visible = grp.visible !== false;
    }

    for (const cube of state.model.cubes) {
      const mesh = cubeMeshMap.get(cube.id);
      if (!mesh) continue;
      const parentGrp = cube.groupId ? state.model.getGroup(cube.groupId) : null;
      const parentPivot = parentGrp ? parentGrp.pivot : [0, 0, 0];
      mesh.position.set(
        (cube.pivot[0] - parentPivot[0]) * BOXEL_UNIT,
        (cube.pivot[1] - parentPivot[1]) * BOXEL_UNIT,
        (cube.pivot[2] - parentPivot[2]) * BOXEL_UNIT
      );
      mesh.rotation.set(
        degToRad(cube.rotation[0]),
        degToRad(cube.rotation[1]),
        degToRad(cube.rotation[2])
      );
      mesh.scale.set(1, 1, 1);
      mesh.pivot.set(0, 0, 0);
      mesh.visible = cube.visible !== false;
    }
  }

  function getSelectedSceneObject() {
    if (!state.selectedId) return null;
    if (state.selectedKind === 'cube') {
      return cubeMeshMap.get(state.selectedId) || null;
    }
    if (state.selectedKind === 'group') {
      return groupNodeMap.get(state.selectedId)?.obj || null;
    }
    return null;
  }

  function syncGizmoAttachment() {
    if (!gizmo) return;
    if (state.mode !== 'model') {
      gizmo.enabled = false;
      gizmo.visible = false;
      return;
    }

    gizmo.enabled = true;
    gizmo.visible = true;
    const obj = getSelectedSceneObject();
    if (obj) {
      if (gizmo.objects[0] !== obj) gizmo.attach(obj);
    } else if (gizmo.objects.length) {
      gizmo.detach();
    }

    const tool = state.modelTool;
    if (tool === 'pivot') {
      gizmo.setMode('translate');
      gizmo.setEditPivot(true);
    } else if (tool === 'resize') {
      gizmo.setEditPivot(false);
      gizmo.setMode('scale');
    } else if (tool === 'rotate') {
      gizmo.setEditPivot(false);
      gizmo.setMode('rotate');
    } else if (tool === 'translate') {
      gizmo.setEditPivot(false);
      gizmo.setMode('translate');
    } else {
      gizmo.setEditPivot(false);
      gizmo.setMode('select');
    }

    gizmo.setSpace(state.gizmoSpace);
    gizmo.translationSnap = state.snapStep * BOXEL_UNIT;
    gizmo.rotationSnap = (5 * Math.PI) / 180;
    gizmo.scaleSnap = null;
  }

  function rebuildGridHelper() {
    if (!scene) return;
    if (gridHelper) {
      scene.remove(gridHelper);
      gridHelper.geometry?.dispose?.();
      gridHelper.material?.dispose?.();
      gridHelper = null;
    }
    // Rejilla estilo Blockbench: 4x4 bloques = 64 px (1 bloque = 16 px = 1 metro)
    gridHelper = new GridHelper(4, 16, 0x64748b, 0x262d3d, { opacity: 0.78 });
    gridHelper.position.set(0, -0.002, 0);
    gridHelper.visible = state.showGrid;
    scene.add(gridHelper);
  }

  function updateStatsUI() {
    if (statsCubesEl) statsCubesEl.textContent = String(state.model.cubes.length);
    if (statsGroupsEl) statsGroupsEl.textContent = String(state.model.groups.length);
    if (statsTexEl) statsTexEl.textContent = `${state.model.textureWidth}×${state.model.textureHeight}`;
    if (outlinerCountEl) {
      outlinerCountEl.textContent = String(state.model.cubes.length + state.model.groups.length);
    }
    if (texSizeSelect) {
      texSizeSelect.value = String(state.model.textureWidth);
    }
  }

  function syncUndoRedoButtons() {
    if (btnUndo) btnUndo.disabled = state.undoStack.length === 0;
    if (btnRedo) btnRedo.disabled = state.redoStack.length === 0;
  }

  function pushSnapshotUndo(before, after = null) {
    const nextAfter = after || state.model.toData();
    state.undoStack.push({ before, after: nextAfter });
    if (state.undoStack.length > 60) state.undoStack.shift();
    state.redoStack.length = 0;
    syncUndoRedoButtons();
    markDirty();
  }

  async function applyModelSnapshot(snapshotData) {
    state.model = BlockbenchModel.fromData(snapshotData);
    await state.model.loadTextureIntoBuffer();
    if (
      state.selectedId &&
      ((state.selectedKind === 'cube' && !state.model.getCube(state.selectedId)) ||
        (state.selectedKind === 'group' && !state.model.getGroup(state.selectedId)))
    ) {
      state.selectedKind = null;
      state.selectedId = null;
    }
    syncTextureCanvases();
    rebuildSceneGraph();
    renderOutliner();
    syncPropertiesForm();
    renderPalette();
    markDirty();
  }

  async function undo() {
    if (!state.undoStack.length) return;
    const entry = state.undoStack.pop();
    state.redoStack.push(entry);
    syncUndoRedoButtons();
    await applyModelSnapshot(entry.before);
  }

  async function redo() {
    if (!state.redoStack.length) return;
    const entry = state.redoStack.pop();
    state.undoStack.push(entry);
    syncUndoRedoButtons();
    await applyModelSnapshot(entry.after);
  }

  function setActiveColor(hex) {
    const normalized = intToHexColor(parseColorToInt(hex, 0xf59e0b)).toLowerCase();
    state.colorHex = normalized;
    if (colorPickerEl && colorPickerEl.value.toLowerCase() !== normalized) {
      colorPickerEl.value = normalized;
    }
    if (colorHexInput) {
      colorHexInput.value = normalized.toUpperCase();
    }
    if (paletteGridEl) {
      for (const sw of paletteGridEl.querySelectorAll('.boxel-swatch')) {
        sw.classList.toggle('is-active', sw.dataset.color === normalized);
      }
    }
  }

  function renderPalette() {
    if (!paletteGridEl) return;
    paletteGridEl.innerHTML = '';
    const colors = Array.isArray(state.model.palette) && state.model.palette.length
      ? state.model.palette
      : DEFAULT_BOXEL_PALETTE;
    for (const rawHex of colors) {
      const hex = intToHexColor(parseColorToInt(rawHex)).toLowerCase();
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'boxel-swatch';
      sw.dataset.color = hex;
      sw.style.backgroundColor = hex;
      sw.title = hex.toUpperCase();
      sw.setAttribute('aria-label', `Color ${hex.toUpperCase()}`);
      sw.classList.toggle('is-active', hex === state.colorHex);
      sw.addEventListener('click', () => setActiveColor(hex));
      paletteGridEl.appendChild(sw);
    }
  }

  function addCurrentColorToPalette() {
    const hex = state.colorHex.toLowerCase();
    if (!state.model.palette.some((c) => c.toLowerCase() === hex)) {
      state.model.palette.unshift(hex);
      if (state.model.palette.length > 32) state.model.palette.pop();
      renderPalette();
      markDirty();
      showToast(`Color ${hex.toUpperCase()} añadido`);
    }
  }

  function selectElement(kind, id) {
    state.selectedKind = id ? kind : null;
    state.selectedId = id || null;
    syncGizmoAttachment();
    renderOutliner();
    syncPropertiesForm();
  }

  function renderOutliner() {
    if (!outlinerTreeEl) return;
    outlinerTreeEl.innerHTML = '';

    const hasItems = state.model.groups.length > 0 || state.model.cubes.length > 0;
    if (!hasItems) {
      const empty = document.createElement('div');
      empty.className = 'bx-outliner-empty';
      empty.textContent = 'Sin cubos ni grupos. Pulsa "+ Cubo" para empezar.';
      outlinerTreeEl.appendChild(empty);
      return;
    }

    const createRow = (kind, item, depth) => {
      const row = document.createElement('div');
      row.className = 'bx-tree-row';
      row.style.paddingLeft = `${6 + depth * 14}px`;
      const isSelected = state.selectedKind === kind && state.selectedId === item.id;
      row.classList.toggle('is-selected', isSelected);

      if (kind === 'group') {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'bx-tree-toggle';
        toggle.textContent = item.collapsed ? '▸' : '▾';
        toggle.title = item.collapsed ? 'Expandir grupo' : 'Colapsar grupo';
        toggle.addEventListener('click', (e) => {
          e.stopPropagation();
          item.collapsed = !item.collapsed;
          renderOutliner();
        });
        row.appendChild(toggle);

        const icon = document.createElement('span');
        icon.className = 'bx-tree-kind';
        icon.innerHTML =
          '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
        row.appendChild(icon);
      } else {
        const spacer = document.createElement('span');
        spacer.className = 'bx-tree-toggle';
        row.appendChild(spacer);

        const sw = document.createElement('span');
        sw.className = 'bx-tree-swatch';
        sw.style.backgroundColor = item.color || '#cbd5e1';
        row.appendChild(sw);
      }

      const label = document.createElement('span');
      label.className = 'bx-tree-label';
      label.textContent = item.name || (kind === 'group' ? 'Grupo' : 'Cubo');
      row.appendChild(label);

      const visBtn = document.createElement('button');
      visBtn.type = 'button';
      visBtn.className = `bx-tree-vis${item.visible === false ? ' is-hidden' : ''}`;
      visBtn.title = item.visible === false ? 'Mostrar' : 'Ocultar';
      visBtn.textContent = item.visible === false ? '○' : '●';
      visBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const before = state.model.toData();
        item.visible = item.visible === false;
        syncNodePositionsAndRotations();
        renderOutliner();
        pushSnapshotUndo(before);
      });
      row.appendChild(visBtn);

      row.addEventListener('click', () => selectElement(kind, item.id));
      return row;
    };

    const appendBranch = (parentId, depth) => {
      const childGroups = state.model.groups.filter((g) => (g.parentId || null) === parentId);
      for (const g of childGroups) {
        outlinerTreeEl.appendChild(createRow('group', g, depth));
        if (!g.collapsed) {
          appendBranch(g.id, depth + 1);
        }
      }
      const childCubes = state.model.cubes.filter((c) => (c.groupId || null) === parentId);
      for (const c of childCubes) {
        outlinerTreeEl.appendChild(createRow('cube', c, depth));
      }
    };

    appendBranch(null, 0);
  }

  function syncParentSelectorOptions(excludeGroupId = null) {
    if (!elParentSelect) return;
    elParentSelect.innerHTML = '';
    const rootOpt = document.createElement('option');
    rootOpt.value = '';
    rootOpt.textContent = 'Raíz';
    elParentSelect.appendChild(rootOpt);

    const isDescendant = (candidateId, ancestorId) => {
      let cur = state.model.getGroup(candidateId);
      while (cur) {
        if (cur.id === ancestorId) return true;
        cur = cur.parentId ? state.model.getGroup(cur.parentId) : null;
      }
      return false;
    };

    for (const g of state.model.groups) {
      if (excludeGroupId && (g.id === excludeGroupId || isDescendant(g.id, excludeGroupId))) {
        continue;
      }
      const opt = document.createElement('option');
      opt.value = g.id;
      opt.textContent = g.name;
      elParentSelect.appendChild(opt);
    }
  }

  function syncPropertiesForm() {
    if (!propFormEl || !propEmptyEl) return;
    const item =
      state.selectedKind === 'cube'
        ? state.model.getCube(state.selectedId)
        : state.selectedKind === 'group'
          ? state.model.getGroup(state.selectedId)
          : null;

    if (!item) {
      propEmptyEl.hidden = false;
      propFormEl.hidden = true;
      return;
    }
    propEmptyEl.hidden = true;
    propFormEl.hidden = false;

    const isCube = state.selectedKind === 'cube';
    if (sizeWrapEl) sizeWrapEl.hidden = !isCube;
    if (cubeExtraRow) cubeExtraRow.hidden = !isCube;
    if (btnCenterPivot) btnCenterPivot.hidden = !isCube;

    syncParentSelectorOptions(isCube ? null : item.id);
    if (elNameInput) elNameInput.value = item.name || '';
    if (elParentSelect) elParentSelect.value = (isCube ? item.groupId : item.parentId) || '';

    if (isCube) {
      const cx = (item.from[0] + item.to[0]) * 0.5;
      const cy = (item.from[1] + item.to[1]) * 0.5;
      const cz = (item.from[2] + item.to[2]) * 0.5;
      if (posXInput) posXInput.value = roundNum(cx, 2);
      if (posYInput) posYInput.value = roundNum(cy, 2);
      if (posZInput) posZInput.value = roundNum(cz, 2);

      if (sizeXInput) sizeXInput.value = roundNum(item.to[0] - item.from[0], 2);
      if (sizeYInput) sizeYInput.value = roundNum(item.to[1] - item.from[1], 2);
      if (sizeZInput) sizeZInput.value = roundNum(item.to[2] - item.from[2], 2);

      if (inflateInput) inflateInput.value = roundNum(item.inflate || 0, 2);
      if (mirrorUvCheckbox) mirrorUvCheckbox.checked = Boolean(item.mirrorUV);
    } else {
      if (posXInput) posXInput.value = roundNum(item.pivot[0], 2);
      if (posYInput) posYInput.value = roundNum(item.pivot[1], 2);
      if (posZInput) posZInput.value = roundNum(item.pivot[2], 2);
    }

    if (pivXInput) pivXInput.value = roundNum(item.pivot[0], 2);
    if (pivYInput) pivYInput.value = roundNum(item.pivot[1], 2);
    if (pivZInput) pivZInput.value = roundNum(item.pivot[2], 2);

    if (rotXInput) rotXInput.value = roundNum(item.rotation[0], 2);
    if (rotYInput) rotYInput.value = roundNum(item.rotation[1], 2);
    if (rotZInput) rotZInput.value = roundNum(item.rotation[2], 2);
  }

  function shiftGroupSubtree(groupId, dx, dy, dz) {
    const grp = state.model.getGroup(groupId);
    if (!grp) return;
    grp.pivot = [
      roundNum(grp.pivot[0] + dx, 4),
      roundNum(grp.pivot[1] + dy, 4),
      roundNum(grp.pivot[2] + dz, 4),
    ];
    for (const childGrp of state.model.groups) {
      if (childGrp.parentId === groupId) {
        shiftGroupSubtree(childGrp.id, dx, dy, dz);
      }
    }
    for (const c of state.model.cubes) {
      if (c.groupId === groupId) {
        c.from = [roundNum(c.from[0] + dx, 4), roundNum(c.from[1] + dy, 4), roundNum(c.from[2] + dz, 4)];
        c.to = [roundNum(c.to[0] + dx, 4), roundNum(c.to[1] + dy, 4), roundNum(c.to[2] + dz, 4)];
        c.pivot = [roundNum(c.pivot[0] + dx, 4), roundNum(c.pivot[1] + dy, 4), roundNum(c.pivot[2] + dz, 4)];
      }
    }
  }

  function rebuildSingleCubeGeometry(cube) {
    const mesh = cubeMeshMap.get(cube.id);
    if (!mesh) return;
    const oldGeo = mesh.geometry;
    mesh.geometry = buildCubeGeometry(cube, state.model.textureWidth, state.model.textureHeight);
    if (oldGeo && oldGeo !== mesh.geometry) oldGeo.dispose?.();
  }

  function commitNumericInputs() {
    if (!state.selectedId) return;
    const before = state.model.toData();
    if (state.selectedKind === 'cube') {
      const cube = state.model.getCube(state.selectedId);
      if (!cube) return;

      const curCx = (cube.from[0] + cube.to[0]) * 0.5;
      const curCy = (cube.from[1] + cube.to[1]) * 0.5;
      const curCz = (cube.from[2] + cube.to[2]) * 0.5;
      const nx = Number.isFinite(Number(posXInput?.value)) ? Number(posXInput.value) : curCx;
      const ny = Number.isFinite(Number(posYInput?.value)) ? Number(posYInput.value) : curCy;
      const nz = Number.isFinite(Number(posZInput?.value)) ? Number(posZInput.value) : curCz;

      const minSz = 0.25;
      const sx = Math.max(minSz, Number(sizeXInput?.value) || Math.abs(cube.to[0] - cube.from[0]));
      const sy = Math.max(minSz, Number(sizeYInput?.value) || Math.abs(cube.to[1] - cube.from[1]));
      const sz = Math.max(minSz, Number(sizeZInput?.value) || Math.abs(cube.to[2] - cube.from[2]));

      const dpx = nx - curCx;
      const dpy = ny - curCy;
      const dpz = nz - curCz;

      cube.from = [roundNum(nx - sx * 0.5, 4), roundNum(ny - sy * 0.5, 4), roundNum(nz - sz * 0.5, 4)];
      cube.to = [roundNum(nx + sx * 0.5, 4), roundNum(ny + sy * 0.5, 4), roundNum(nz + sz * 0.5, 4)];

      const rawPx = Number(pivXInput?.value);
      const rawPy = Number(pivYInput?.value);
      const rawPz = Number(pivZInput?.value);
      // Si se movió Posición pero pivote no se editó directo, trasladar pivote junto con el cubo
      if (Math.abs(dpx) > 1e-4 || Math.abs(dpy) > 1e-4 || Math.abs(dpz) > 1e-4) {
        cube.pivot = [
          roundNum(cube.pivot[0] + dpx, 4),
          roundNum(cube.pivot[1] + dpy, 4),
          roundNum(cube.pivot[2] + dpz, 4),
        ];
      } else {
        cube.pivot = [
          Number.isFinite(rawPx) ? roundNum(rawPx, 4) : cube.pivot[0],
          Number.isFinite(rawPy) ? roundNum(rawPy, 4) : cube.pivot[1],
          Number.isFinite(rawPz) ? roundNum(rawPz, 4) : cube.pivot[2],
        ];
      }

      cube.rotation = [
        Number.isFinite(Number(rotXInput?.value)) ? roundNum(Number(rotXInput.value), 2) : cube.rotation[0],
        Number.isFinite(Number(rotYInput?.value)) ? roundNum(Number(rotYInput.value), 2) : cube.rotation[1],
        Number.isFinite(Number(rotZInput?.value)) ? roundNum(Number(rotZInput.value), 2) : cube.rotation[2],
      ];
      cube.inflate = Number.isFinite(Number(inflateInput?.value)) ? roundNum(Number(inflateInput.value), 3) : 0;
      cube.mirrorUV = Boolean(mirrorUvCheckbox?.checked);

      rebuildSingleCubeGeometry(cube);
      syncNodePositionsAndRotations();
      syncPropertiesForm();
      pushSnapshotUndo(before);
    } else if (state.selectedKind === 'group') {
      const grp = state.model.getGroup(state.selectedId);
      if (!grp) return;

      const nx = Number.isFinite(Number(posXInput?.value)) ? Number(posXInput.value) : grp.pivot[0];
      const ny = Number.isFinite(Number(posYInput?.value)) ? Number(posYInput.value) : grp.pivot[1];
      const nz = Number.isFinite(Number(posZInput?.value)) ? Number(posZInput.value) : grp.pivot[2];
      const dpx = nx - grp.pivot[0];
      const dpy = ny - grp.pivot[1];
      const dpz = nz - grp.pivot[2];

      if (Math.abs(dpx) > 1e-4 || Math.abs(dpy) > 1e-4 || Math.abs(dpz) > 1e-4) {
        shiftGroupSubtree(grp.id, dpx, dpy, dpz);
      } else {
        grp.pivot = [
          Number.isFinite(Number(pivXInput?.value)) ? roundNum(Number(pivXInput.value), 4) : grp.pivot[0],
          Number.isFinite(Number(pivYInput?.value)) ? roundNum(Number(pivYInput.value), 4) : grp.pivot[1],
          Number.isFinite(Number(pivZInput?.value)) ? roundNum(Number(pivZInput.value), 4) : grp.pivot[2],
        ];
      }

      grp.rotation = [
        Number.isFinite(Number(rotXInput?.value)) ? roundNum(Number(rotXInput.value), 2) : grp.rotation[0],
        Number.isFinite(Number(rotYInput?.value)) ? roundNum(Number(rotYInput.value), 2) : grp.rotation[1],
        Number.isFinite(Number(rotZInput?.value)) ? roundNum(Number(rotZInput.value), 2) : grp.rotation[2],
      ];

      syncNodePositionsAndRotations();
      syncPropertiesForm();
      pushSnapshotUndo(before);
    }
  }

  function setMode(nextMode) {
    state.mode = nextMode === 'paint' ? 'paint' : 'model';
    for (const tab of document.querySelectorAll('[data-boxel-mode]')) {
      const active = tab.dataset.boxelMode === state.mode;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    for (const el of document.querySelectorAll('.is-model-tool')) {
      el.hidden = state.mode !== 'model';
    }
    for (const el of document.querySelectorAll('.is-paint-tool')) {
      el.hidden = state.mode !== 'paint';
    }
    if (elementSectionEl) elementSectionEl.hidden = state.mode !== 'model';
    setActiveTool(currentToolName());
    syncGizmoAttachment();
    updateHint();
  }

  function setActiveTool(tool) {
    if (!tool) return;
    if (state.mode === 'paint') {
      state.paintTool = tool;
    } else {
      state.modelTool = tool;
    }
    for (const btn of document.querySelectorAll('[data-boxel-tool]')) {
      const active = btn.dataset.boxelTool === currentToolName();
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    syncGizmoAttachment();
    updateHint();
  }

  function handleAddCube() {
    const before = state.model.toData();
    const targetGroupId =
      state.selectedKind === 'group'
        ? state.selectedId
        : state.selectedKind === 'cube'
          ? state.model.getCube(state.selectedId)?.groupId || null
          : null;
    const count = state.model.cubes.length;
    const shiftX = (count % 3) * 2 - 2;
    const cube = state.model.addCube({
      name: `cubo_${count + 1}`,
      groupId: targetGroupId,
      from: [-4 + shiftX, 0, -4],
      to: [4 + shiftX, 8, 4],
      pivot: [shiftX, 4, 0],
      color: state.colorHex,
      paintTexture: true,
    });
    syncTextureCanvases();
    state.selectedKind = 'cube';
    state.selectedId = cube.id;
    rebuildSceneGraph();
    renderOutliner();
    syncPropertiesForm();
    pushSnapshotUndo(before);
    showToast(`Cubo "${cube.name}" añadido`);
  }

  function handleAddGroup() {
    const before = state.model.toData();
    const parentId = state.selectedKind === 'group' ? state.selectedId : null;
    const grp = state.model.addGroup({
      name: `grupo_${state.model.groups.length + 1}`,
      parentId,
      pivot: [0, 8, 0],
    });
    state.selectedKind = 'group';
    state.selectedId = grp.id;
    rebuildSceneGraph();
    renderOutliner();
    syncPropertiesForm();
    pushSnapshotUndo(before);
    showToast(`Grupo "${grp.name}" creado`);
  }

  function handleDuplicateSelection(mirrorX = false) {
    if (!state.selectedId || state.selectedKind !== 'cube') {
      showToast('Selecciona un cubo para duplicarlo.', true);
      return;
    }
    const before = state.model.toData();
    const copy = state.model.duplicateCube(state.selectedId, { mirrorX });
    if (!copy) return;
    syncTextureCanvases();
    state.selectedKind = 'cube';
    state.selectedId = copy.id;
    rebuildSceneGraph();
    renderOutliner();
    syncPropertiesForm();
    pushSnapshotUndo(before);
    showToast(mirrorX ? `Espejado "${copy.name}"` : `Duplicado "${copy.name}"`);
  }

  function handleDeleteSelection() {
    if (!state.selectedId) return;
    const before = state.model.toData();
    let removed = false;
    if (state.selectedKind === 'cube') {
      removed = state.model.deleteCube(state.selectedId);
    } else if (state.selectedKind === 'group') {
      removed = state.model.deleteGroup(state.selectedId);
    }
    if (!removed) return;
    state.selectedKind = null;
    state.selectedId = null;
    gizmo?.detach();
    rebuildSceneGraph();
    renderOutliner();
    syncPropertiesForm();
    pushSnapshotUndo(before);
    showToast('Elemento eliminado');
  }

  function handleGizmoDragEnd(event) {
    const obj = gizmo?.objects?.[0];
    if (!obj || !state.dragBeforeSnapshot) return;
    const before = state.dragBeforeSnapshot;
    state.dragBeforeSnapshot = null;

    const kind = obj.userData?.boxelKind;
    const id = obj.userData?.boxelId;
    const dragMode = event?.mode || (gizmo.editPivot ? 'pivot' : gizmo.mode);

    if (kind === 'cube') {
      const cube = state.model.getCube(id);
      if (!cube) return;
      const parentGrp = cube.groupId ? state.model.getGroup(cube.groupId) : null;
      const parentPivot = parentGrp ? parentGrp.pivot : [0, 0, 0];

      if (dragMode === 'translate') {
        const rawPiv = [
          obj.position.x / BOXEL_UNIT + parentPivot[0],
          obj.position.y / BOXEL_UNIT + parentPivot[1],
          obj.position.z / BOXEL_UNIT + parentPivot[2],
        ];
        const dx = snapBlockbenchValue(rawPiv[0] - cube.pivot[0], state.snapStep);
        const dy = snapBlockbenchValue(rawPiv[1] - cube.pivot[1], state.snapStep);
        const dz = snapBlockbenchValue(rawPiv[2] - cube.pivot[2], state.snapStep);
        cube.from = [roundNum(cube.from[0] + dx, 4), roundNum(cube.from[1] + dy, 4), roundNum(cube.from[2] + dz, 4)];
        cube.to = [roundNum(cube.to[0] + dx, 4), roundNum(cube.to[1] + dy, 4), roundNum(cube.to[2] + dz, 4)];
        cube.pivot = [roundNum(cube.pivot[0] + dx, 4), roundNum(cube.pivot[1] + dy, 4), roundNum(cube.pivot[2] + dz, 4)];
        syncNodePositionsAndRotations();
      } else if (dragMode === 'rotate') {
        const eul = new Euler().setFromQuaternion(obj.quaternion, 'XYZ');
        cube.rotation = [radToDeg(eul.x), radToDeg(eul.y), radToDeg(eul.z)];
        syncNodePositionsAndRotations();
      } else if (dragMode === 'scale') {
        const minSize = Math.min(0.25, state.snapStep);
        const piv = cube.pivot;
        const sc = [obj.scale.x, obj.scale.y, obj.scale.z];
        for (let i = 0; i < 3; i++) {
          let nf = snapBlockbenchValue(piv[i] + (cube.from[i] - piv[i]) * sc[i], state.snapStep);
          let nt = snapBlockbenchValue(piv[i] + (cube.to[i] - piv[i]) * sc[i], state.snapStep);
          if (nt - nf < minSize) {
            const mid = (nf + nt) * 0.5;
            nf = roundNum(mid - minSize * 0.5, 4);
            nt = roundNum(mid + minSize * 0.5, 4);
          }
          cube.from[i] = Math.min(nf, nt);
          cube.to[i] = Math.max(nf, nt);
        }
        obj.scale.set(1, 1, 1);
        rebuildSingleCubeGeometry(cube);
        syncNodePositionsAndRotations();
      } else if (dragMode === 'pivot') {
        const localDeltaPx = [
          obj.pivot.x / BOXEL_UNIT,
          obj.pivot.y / BOXEL_UNIT,
          obj.pivot.z / BOXEL_UNIT,
        ];
        const parentVec = new Vec3(obj.pivot.x, obj.pivot.y, obj.pivot.z).applyQuaternion(obj.quaternion);
        const parentDeltaPx = [
          snapBlockbenchValue(parentVec.x / BOXEL_UNIT, state.snapStep),
          snapBlockbenchValue(parentVec.y / BOXEL_UNIT, state.snapStep),
          snapBlockbenchValue(parentVec.z / BOXEL_UNIT, state.snapStep),
        ];
        cube.pivot = [
          roundNum(cube.pivot[0] + parentDeltaPx[0], 4),
          roundNum(cube.pivot[1] + parentDeltaPx[1], 4),
          roundNum(cube.pivot[2] + parentDeltaPx[2], 4),
        ];
        // Compensar si el cubo estaba rotado para que no salte visualmente
        if (
          Math.abs(cube.rotation[0]) > 1e-3 ||
          Math.abs(cube.rotation[1]) > 1e-3 ||
          Math.abs(cube.rotation[2]) > 1e-3
        ) {
          const sx = parentDeltaPx[0] - localDeltaPx[0];
          const sy = parentDeltaPx[1] - localDeltaPx[1];
          const sz = parentDeltaPx[2] - localDeltaPx[2];
          cube.from = [roundNum(cube.from[0] + sx, 4), roundNum(cube.from[1] + sy, 4), roundNum(cube.from[2] + sz, 4)];
          cube.to = [roundNum(cube.to[0] + sx, 4), roundNum(cube.to[1] + sy, 4), roundNum(cube.to[2] + sz, 4)];
        }
        rebuildSingleCubeGeometry(cube);
        syncNodePositionsAndRotations();
      }
      syncPropertiesForm();
      pushSnapshotUndo(before);
    } else if (kind === 'group') {
      const grp = state.model.getGroup(id);
      if (!grp) return;
      const parentGrp = grp.parentId ? state.model.getGroup(grp.parentId) : null;
      const parentPivot = parentGrp ? parentGrp.pivot : [0, 0, 0];

      if (dragMode === 'translate') {
        const rawPiv = [
          obj.position.x / BOXEL_UNIT + parentPivot[0],
          obj.position.y / BOXEL_UNIT + parentPivot[1],
          obj.position.z / BOXEL_UNIT + parentPivot[2],
        ];
        const dx = snapBlockbenchValue(rawPiv[0] - grp.pivot[0], state.snapStep);
        const dy = snapBlockbenchValue(rawPiv[1] - grp.pivot[1], state.snapStep);
        const dz = snapBlockbenchValue(rawPiv[2] - grp.pivot[2], state.snapStep);
        shiftGroupSubtree(grp.id, dx, dy, dz);
        syncNodePositionsAndRotations();
      } else if (dragMode === 'rotate') {
        const eul = new Euler().setFromQuaternion(obj.quaternion, 'XYZ');
        grp.rotation = [radToDeg(eul.x), radToDeg(eul.y), radToDeg(eul.z)];
        syncNodePositionsAndRotations();
      } else if (dragMode === 'pivot') {
        const parentVec = new Vec3(obj.pivot.x, obj.pivot.y, obj.pivot.z).applyQuaternion(obj.quaternion);
        grp.pivot = [
          roundNum(grp.pivot[0] + snapBlockbenchValue(parentVec.x / BOXEL_UNIT, state.snapStep), 4),
          roundNum(grp.pivot[1] + snapBlockbenchValue(parentVec.y / BOXEL_UNIT, state.snapStep), 4),
          roundNum(grp.pivot[2] + snapBlockbenchValue(parentVec.z / BOXEL_UNIT, state.snapStep), 4),
        ];
        syncNodePositionsAndRotations();
      }
      syncPropertiesForm();
      pushSnapshotUndo(before);
    }
  }

  function raycastModelForPaint(e) {
    if (!camera || !canvas) return null;
    const meshes = Array.from(cubeMeshMap.values()).filter((m) => m.visible !== false);
    if (!meshes.length) return null;
    const ndc = getPointerNdc(canvas, e);
    raycaster.setFromCamera({ x: ndc.x, y: ndc.y }, camera);
    const hits = raycaster.intersectObjects(meshes, false);
    if (!hits.length) return null;
    const hit = hits[0];
    const cubeId = hit.object?.userData?.boxelId;
    const cube = cubeId ? state.model.getCube(cubeId) : null;
    if (!cube || !hit.uv) return null;

    const texW = state.model.textureWidth;
    const texH = state.model.textureHeight;
    const faceIndex = Math.max(0, Math.min(5, Math.floor((hit.faceIndex || 0) / 2)));
    const faceName = FACE_ORDER[faceIndex];
    const faceRect = computeBoxFaceUVs(cube, texW, texH)[faceName];

    let px = Math.floor(hit.uv.x * texW);
    let py = Math.floor((1 - hit.uv.y) * texH);

    if (faceRect) {
      const minU = Math.max(0, Math.min(faceRect[0], faceRect[2]));
      const maxU = Math.max(minU, Math.min(texW - 1, Math.max(faceRect[0], faceRect[2]) - 1));
      const minV = Math.max(0, Math.min(faceRect[1], faceRect[3]));
      const maxV = Math.max(minV, Math.min(texH - 1, Math.max(faceRect[1], faceRect[3]) - 1));
      px = Math.max(minU, Math.min(maxU, px));
      py = Math.max(minV, Math.min(maxV, py));
    }

    return { cube, faceName, faceRect, px, py };
  }

  function applyPixelPaintAt(px, py, boundsRect = null) {
    const tool = state.paintTool;
    const tex = state.model.pixelBuffer;
    let changed = false;

    if (tool === 'eyedropper') {
      const picked = tex.getPixelHex(px, py);
      setActiveColor(picked);
      setActiveTool('brush');
      showToast(`Color ${picked.toUpperCase()} copiado`);
      return false;
    }

    if (tool === 'paint-bucket') {
      changed = tex.floodFill(px, py, state.colorHex, boundsRect);
    } else {
      const targetColor = tool === 'paint-eraser' ? '#e2e8f0' : state.colorHex;
      const r = Math.max(1, Math.min(3, Number(state.brushSize) || 1));
      const half = Math.floor((r - 1) / 2);
      const minU = boundsRect ? Math.max(0, Math.min(boundsRect[0], boundsRect[2])) : 0;
      const maxU = boundsRect ? Math.min(tex.width - 1, Math.max(boundsRect[0], boundsRect[2]) - 1) : tex.width - 1;
      const minV = boundsRect ? Math.max(0, Math.min(boundsRect[1], boundsRect[3])) : 0;
      const maxV = boundsRect ? Math.min(tex.height - 1, Math.max(boundsRect[1], boundsRect[3]) - 1) : tex.height - 1;
      for (let dy = -half; dy < r - half; dy++) {
        for (let dx = -half; dx < r - half; dx++) {
          const tx = px + dx;
          const ty = py + dy;
          if (tx < minU || tx > maxU || ty < minV || ty > maxV) continue;
          if (tex.setPixel(tx, ty, targetColor, 255)) changed = true;
        }
      }
    }

    if (changed) {
      syncTextureCanvases();
      if (state.paintStroke) state.paintStroke.changed = true;
      if (state.texPaintStroke) state.texPaintStroke.changed = true;
    }
    return changed;
  }

  function focusCameraOnModel() {
    if (!camera || !controls) return;
    if (state.model.cubes.length === 0) {
      controls.target.set(0, 0.5, 0);
      camera.position.set(2.2, 1.8, 2.5);
      controls.syncFromCamera();
      return;
    }
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const c of state.model.cubes) {
      minX = Math.min(minX, c.from[0] * BOXEL_UNIT);
      minY = Math.min(minY, c.from[1] * BOXEL_UNIT);
      minZ = Math.min(minZ, c.from[2] * BOXEL_UNIT);
      maxX = Math.max(maxX, c.to[0] * BOXEL_UNIT);
      maxY = Math.max(maxY, c.to[1] * BOXEL_UNIT);
      maxZ = Math.max(maxZ, c.to[2] * BOXEL_UNIT);
    }
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const span = Math.max(1.2, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ));
    controls.target.set(cx, cy, cz);
    camera.position.set(cx + span * 1.15, cy + span * 0.68, cz + span * 1.3);
    controls.syncFromCamera();
  }

  function markDirty() {
    state.dirty = true;
    updateSaveStatus('Cambios sin guardar');
    if (state.autosaveTimer) clearTimeout(state.autosaveTimer);
    state.autosaveTimer = setTimeout(() => {
      state.autosaveTimer = 0;
      void saveCurrentProject({ silent: true });
    }, 900);
  }

  async function saveCurrentProject({ silent = false } = {}) {
    if (!state.project || state.saving) return state.project;
    if (state.autosaveTimer) {
      clearTimeout(state.autosaveTimer);
      state.autosaveTimer = 0;
    }
    state.saving = true;
    updateSaveStatus('Guardando...');
    try {
      const name = String(nameInput?.value || state.project.name || 'Modelo Boxel').trim() || 'Modelo Boxel';
      const boxelData = state.model.toData();
      const sceneData = buildBlockbenchPreviewSceneData(boxelData, name);

      let thumbnail = state.project.thumbnail || null;
      if (renderer && scene && camera) {
        const prevGizmoVis = gizmo ? gizmo._vis : false;
        if (gizmo) gizmo.visible = false;
        try {
          const captured = await captureViewportThumbnailAsync(
            { renderer, scene, camera, perspCam: camera },
            null,
            null,
            { width: 360, height: 202 }
          );
          if (captured) thumbnail = captured;
        } catch (_) {
          /* fallback a thumbnail sin captura directa */
        } finally {
          if (gizmo) gizmo.visible = prevGizmoVis;
        }
      }
      if (!thumbnail) {
        thumbnail = await renderThumbnailFromSceneData(sceneData).catch(() => null);
      }

      const saved = await saveProject({
        ...state.project,
        editorType: 'boxel',
        name,
        updatedAt: Date.now(),
        thumbnail,
        boxelData,
        sceneData,
        objectCount: countBlockbenchElements(boxelData),
        clipCount: 0,
      });

      state.project = saved;
      state.dirty = false;
      setActiveProjectId(saved.id, 'boxel');
      updateSaveStatus('Guardado');
      if (!silent) {
        showToast(`Guardado "${saved.name}"`);
      }
      return saved;
    } catch (err) {
      updateSaveStatus('Error al guardar');
      if (!silent) {
        showToast(`Error al guardar: ${err?.message || err}`, true);
      }
      return null;
    } finally {
      state.saving = false;
    }
  }

  async function loadInitialProject() {
    let targetId = '';
    try {
      targetId = new URLSearchParams(window.location.search).get('project') || '';
    } catch (_) {}

    let record = null;
    if (targetId) {
      record = await getProject(targetId);
    }
    if (!record || record.editorType !== 'boxel') {
      const activeBoxelId = getActiveProjectId('boxel');
      if (activeBoxelId) {
        const activeRec = await getProject(activeBoxelId);
        if (activeRec && activeRec.editorType === 'boxel') record = activeRec;
      }
    }
    if (!record) {
      const allBoxel = await listProjects({ editorType: 'boxel' });
      record = allBoxel[0] || null;
    }
    if (!record) {
      const boxelData = createBlockbenchTemplateData('voxel-pedestal');
      const sceneData = buildBlockbenchPreviewSceneData(boxelData, 'Personaje Boxel');
      record = await createProject({
        name: 'Personaje Boxel',
        editorType: 'boxel',
        template: 'voxel-pedestal',
        boxelData,
        sceneData,
        objectCount: countBlockbenchElements(boxelData),
        clipCount: 0,
      });
    }

    state.project = record;
    setActiveProjectId(record.id, 'boxel');
    state.model = BlockbenchModel.fromData(record.boxelData);
    await state.model.loadTextureIntoBuffer();
    state.colorHex = intToHexColor(
      parseColorToInt(state.model.palette?.[0] || DEFAULT_BOXEL_PALETTE[0])
    ).toLowerCase();

    if (nameInput) nameInput.value = record.name || 'Modelo Boxel';
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('project', record.id);
      window.history.replaceState({}, '', url.toString());
    } catch (_) {}

    syncTextureCanvases();
    rebuildGridHelper();
    rebuildSceneGraph();
    renderOutliner();
    if (state.model.cubes.length) {
      selectElement('cube', state.model.cubes[0].id);
    } else {
      syncPropertiesForm();
    }
    renderPalette();
    setActiveColor(state.colorHex);
    focusCameraOnModel();
    updateSaveStatus('Guardado');
  }

  async function handleBoxelImportFiles(files) {
    const list = Array.from(files || []);
    if (!list.length) return;
    setFileImportBusy(true);
    try {
      const file = list[0];
      const before = state.model.toData();
      let nextModel = null;
      let nextName = '';

      if (/\.vox$/i.test(file.name)) {
        const buf = await file.arrayBuffer();
        const parsed = parseVoxBuffer(buf);
        nextModel = BlockbenchModel.fromLegacyVoxels(parsed);
        nextName = file.name.replace(/\.vox$/i, '');
      } else {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const p = parsed?.project || parsed;
        if (Array.isArray(parsed?.elements)) {
          nextModel = BlockbenchModel.fromBbmodelPayload(parsed);
          await nextModel.loadTextureIntoBuffer();
          nextName = String(parsed.name || file.name.replace(/\.bbmodel$/i, ''));
        } else {
          const rawBoxel = p?.boxelData || (parsed?.cubes || parsed?.voxels ? parsed : null);
          if (!rawBoxel) {
            throw new Error(`"${file.name}" no contiene un modelo compatible.`);
          }
          nextModel = BlockbenchModel.fromData(rawBoxel);
          await nextModel.loadTextureIntoBuffer();
          nextName = String(p?.name || file.name.replace(/\.(madeboxel|made3d|json)$/i, ''));
        }
      }

      state.model = nextModel;
      state.selectedKind = state.model.cubes[0] ? 'cube' : null;
      state.selectedId = state.model.cubes[0]?.id || null;
      if (nextName && nameInput) nameInput.value = nextName;
      syncTextureCanvases();
      rebuildSceneGraph();
      renderOutliner();
      syncPropertiesForm();
      renderPalette();
      focusCameraOnModel();
      pushSnapshotUndo(before, state.model.toData());
      showToast(`Importado "${nextName}" (${state.model.cubes.length} cubos)`);
    } catch (err) {
      showToast(`Error al importar: ${err?.message || err}`, true);
    } finally {
      setFileImportBusy(false);
      if (importInput) importInput.value = '';
    }
  }

  async function exportAs(kind) {
    await saveCurrentProject({ silent: true });
    const record = state.project;
    if (!record) return;
    const base = sanitizeFileBase(record.name);

    try {
      if (kind === 'bbmodel') {
        const bbPayload = state.model.toBbmodelPayload(record.name);
        const blob = new Blob([JSON.stringify(bbPayload, null, 2)], { type: 'application/json' });
        await saveOrDownloadBlob(blob, `${base}.bbmodel`, {
          subfolder: 'exportaciones',
          requestPermission: true,
        });
        showToast(`Exportado ${base}.bbmodel`);
      } else if (kind === 'madeboxel') {
        const boxelData = state.model.toData();
        const payload = {
          format: 'made3d-boxel-project',
          version: 2,
          exportedAt: Date.now(),
          project: {
            name: record.name,
            editorType: 'boxel',
            createdAt: record.createdAt,
            updatedAt: record.updatedAt,
            thumbnail: record.thumbnail || null,
            objectCount: state.model.cubes.length,
            clipCount: 0,
            template: record.template || null,
            boxelData,
            sceneData: record.sceneData,
          },
        };
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
        await saveOrDownloadBlob(blob, `${base}.madeboxel`, {
          subfolder: 'exportaciones',
          requestPermission: true,
        });
        showToast(`Exportado ${base}.madeboxel`);
      } else if (kind === 'glb') {
        showToast('Generando .glb...', false, 0);
        const blob = await exportProjectToGlbBlob(record);
        await saveOrDownloadBlob(blob, `${base}.glb`, {
          subfolder: 'exportaciones',
          requestPermission: true,
        });
        showToast(`Exportado ${base}.glb`);
      } else if (kind === 'gltf') {
        showToast('Generando .gltf...', false, 0);
        const blob = await exportProjectToGltfBlob(record);
        await saveOrDownloadBlob(blob, `${base}.gltf`, {
          subfolder: 'exportaciones',
          requestPermission: true,
        });
        showToast(`Exportado ${base}.gltf`);
      } else if (kind === 'obj') {
        const { OBJExporter } = await loadOBJExporter();
        const exporter = new OBJExporter();
        const objText = exporter.parse(modelRoot || scene);
        const blob = new Blob([objText], { type: 'text/plain' });
        await saveOrDownloadBlob(blob, `${base}.obj`, {
          subfolder: 'exportaciones',
          requestPermission: true,
        });
        showToast(`Exportado ${base}.obj`);
      } else if (kind === 'png') {
        const blob = await renderer.captureBlob(scene, camera, 1920, 1080, {
          hideHelpers: true,
          includeGrid: state.showGrid,
          opaque: true,
          onBeforeCapture: () => {
            const prevGizmoVis = gizmo ? gizmo._vis : false;
            if (gizmo) gizmo.visible = false;
            return () => {
              if (gizmo) gizmo.visible = prevGizmoVis;
            };
          },
        });
        if (!blob) throw new Error('No se pudo capturar la imagen.');
        await saveOrDownloadBlob(blob, `${base}.png`, {
          subfolder: 'exportaciones',
          requestPermission: true,
        });
        showToast(`Captura ${base}.png guardada`);
      }
      if (exportModal) exportModal.hidden = true;
    } catch (err) {
      showToast(`Error al exportar: ${err?.message || err}`, true);
    }
  }

  async function sendCopyToStudio3D() {
    await saveCurrentProject({ silent: true });
    if (!state.project) return;
    try {
      const boxelData = state.model.toData();
      const baseName = String(nameInput?.value || state.project.name || 'Modelo Boxel').trim();
      const studioName = `${baseName} (Studio 3D)`;
      const sceneData = buildBlockbenchPreviewSceneData(boxelData, baseName);
      const thumbnail =
        state.project.thumbnail || (await renderThumbnailFromSceneData(sceneData));
      const created = await createProject({
        name: studioName,
        editorType: 'studio',
        template: 'boxel-copy',
        thumbnail,
        sceneData,
        objectCount: Math.max(1, state.model.cubes.length),
        clipCount: 0,
      });
      showToast(`Copia "${created.name}" guardada en Made3D Studio.`);
    } catch (err) {
      showToast(`No se pudo copiar al Estudio 3D: ${err?.message || err}`, true);
    }
  }

  function bindEvents() {
    btnProjects?.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      void navigateWithPreload('./index.html', {
        targetKind: 'projects',
        message: 'Guardando y volviendo a proyectos...',
        preloadMessage: 'Verificando orientación y cargando proyectos...',
        nextBootMessage: 'Abriendo gestor de proyectos...',
        beforePreload: () => saveCurrentProject({ silent: true }),
      });
    });

    btnSettings?.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      void navigateWithPreload('./settings.html?section=editor', {
        targetKind: 'settings',
        message: 'Guardando y abriendo configuración...',
        preloadMessage: 'Verificando orientación y cargando configuración...',
        nextBootMessage: 'Abriendo configuración...',
        beforePreload: () => saveCurrentProject({ silent: true }),
      });
    });

    btnSave?.addEventListener('click', () => void saveCurrentProject({ silent: false }));
    nameInput?.addEventListener('input', () => markDirty());
    nameInput?.addEventListener('change', () => void saveCurrentProject({ silent: true }));

    btnUndo?.addEventListener('click', () => void undo());
    btnRedo?.addEventListener('click', () => void redo());

    for (const tab of document.querySelectorAll('[data-boxel-mode]')) {
      tab.addEventListener('click', () => setMode(tab.dataset.boxelMode));
    }

    for (const btn of document.querySelectorAll('[data-boxel-tool]')) {
      btn.addEventListener('click', () => setActiveTool(btn.dataset.boxelTool));
    }

    btnQuickCube?.addEventListener('click', handleAddCube);
    btnAddCube?.addEventListener('click', handleAddCube);
    btnQuickGroup?.addEventListener('click', handleAddGroup);
    btnAddGroup?.addEventListener('click', handleAddGroup);
    btnDup?.addEventListener('click', () => handleDuplicateSelection(false));
    btnMirror?.addEventListener('click', () => handleDuplicateSelection(true));
    btnDel?.addEventListener('click', handleDeleteSelection);

    btnSpace?.addEventListener('click', () => {
      state.gizmoSpace = state.gizmoSpace === 'local' ? 'world' : 'local';
      btnSpace.textContent = state.gizmoSpace === 'local' ? 'Local' : 'Mundo';
      btnSpace.classList.toggle('is-active', state.gizmoSpace === 'local');
      syncGizmoAttachment();
    });

    btnGrid?.addEventListener('click', () => {
      state.showGrid = !state.showGrid;
      if (gridHelper) gridHelper.visible = state.showGrid;
      btnGrid.classList.toggle('is-active', state.showGrid);
      btnGrid.setAttribute('aria-pressed', state.showGrid ? 'true' : 'false');
    });

    btnWireframe?.addEventListener('click', () => {
      state.wireframe = !state.wireframe;
      if (sharedMaterial) sharedMaterial.wireframe = state.wireframe;
      btnWireframe.classList.toggle('is-active', state.wireframe);
      btnWireframe.setAttribute('aria-pressed', state.wireframe ? 'true' : 'false');
    });

    btnShadows?.addEventListener('click', () => {
      state.shadows = !state.shadows;
      if (dirLight) dirLight.castShadow = state.shadows;
      for (const mesh of cubeMeshMap.values()) {
        mesh.castShadow = state.shadows;
        mesh.receiveShadow = state.shadows;
      }
      btnShadows.classList.toggle('is-active', state.shadows);
      btnShadows.setAttribute('aria-pressed', state.shadows ? 'true' : 'false');
    });

    btnFocus?.addEventListener('click', focusCameraOnModel);

    btnToggleInspector?.addEventListener('click', () => {
      inspectorEl?.classList.toggle('is-open');
    });
    btnCloseInspector?.addEventListener('click', () => {
      inspectorEl?.classList.remove('is-open');
    });

    snapSelect?.addEventListener('change', () => {
      state.snapStep = Math.max(0.05, Number(snapSelect.value) || 1);
      syncGizmoAttachment();
    });

    elNameInput?.addEventListener('change', () => {
      if (!state.selectedId) return;
      const before = state.model.toData();
      const next = elNameInput.value.trim();
      if (!next) return;
      if (state.selectedKind === 'cube') {
        const c = state.model.getCube(state.selectedId);
        if (c) c.name = next;
      } else {
        const g = state.model.getGroup(state.selectedId);
        if (g) g.name = next;
      }
      renderOutliner();
      pushSnapshotUndo(before);
    });

    elParentSelect?.addEventListener('change', () => {
      if (!state.selectedId) return;
      const before = state.model.toData();
      const nextParent = elParentSelect.value || null;
      if (state.selectedKind === 'cube') {
        const c = state.model.getCube(state.selectedId);
        if (c) c.groupId = nextParent;
      } else {
        const g = state.model.getGroup(state.selectedId);
        if (g) g.parentId = nextParent;
      }
      rebuildSceneGraph();
      renderOutliner();
      pushSnapshotUndo(before);
    });

    for (const numInput of [
      posXInput,
      posYInput,
      posZInput,
      sizeXInput,
      sizeYInput,
      sizeZInput,
      pivXInput,
      pivYInput,
      pivZInput,
      rotXInput,
      rotYInput,
      rotZInput,
      inflateInput,
    ]) {
      numInput?.addEventListener('change', commitNumericInputs);
    }
    mirrorUvCheckbox?.addEventListener('change', commitNumericInputs);

    btnCenterPivot?.addEventListener('click', () => {
      if (state.selectedKind !== 'cube' || !state.selectedId) return;
      const cube = state.model.getCube(state.selectedId);
      if (!cube) return;
      const before = state.model.toData();
      cube.pivot = [
        roundNum((cube.from[0] + cube.to[0]) * 0.5, 4),
        roundNum((cube.from[1] + cube.to[1]) * 0.5, 4),
        roundNum((cube.from[2] + cube.to[2]) * 0.5, 4),
      ];
      rebuildSingleCubeGeometry(cube);
      syncNodePositionsAndRotations();
      syncPropertiesForm();
      pushSnapshotUndo(before);
    });

    colorPickerEl?.addEventListener('input', () => setActiveColor(colorPickerEl.value));
    colorHexInput?.addEventListener('change', () => setActiveColor(colorHexInput.value));
    btnAddPalette?.addEventListener('click', addCurrentColorToPalette);

    for (const bBtn of document.querySelectorAll('[data-brush-size]')) {
      bBtn.addEventListener('click', () => {
        state.brushSize = Math.max(1, Math.min(3, Number(bBtn.dataset.brushSize) || 1));
        for (const other of document.querySelectorAll('[data-brush-size]')) {
          other.classList.toggle('is-active', other === bBtn);
        }
      });
    }

    btnFillCube?.addEventListener('click', () => {
      const targetCubes =
        state.selectedKind === 'cube' && state.model.getCube(state.selectedId)
          ? [state.model.getCube(state.selectedId)]
          : state.model.cubes;
      if (!targetCubes.length) return;
      const before = state.model.toData();
      for (const c of targetCubes) {
        c.color = state.colorHex;
        state.model.pixelBuffer.fillCubeFaces(c, state.colorHex, true);
      }
      syncTextureCanvases();
      renderOutliner();
      pushSnapshotUndo(before);
      showToast(targetCubes.length === 1 ? 'Cubo pintado' : 'Modelo pintado');
    });

    btnPackUv?.addEventListener('click', () => {
      if (!state.model.cubes.length) return;
      const before = state.model.toData();
      packCubeUVOffsets(state.model.cubes, state.model.textureWidth, state.model.textureHeight);
      state.model.repaintAllCubesBase(true);
      syncTextureCanvases();
      rebuildSceneGraph();
      pushSnapshotUndo(before);
      showToast('Box-UV reordenado sin superposición');
    });

    texSizeSelect?.addEventListener('change', () => {
      const next = Math.max(32, Math.min(128, Number(texSizeSelect.value) || 64));
      if (next === state.model.textureWidth) return;
      const before = state.model.toData();
      state.model.textureWidth = next;
      state.model.textureHeight = next;
      state.model.pixelBuffer.resize(next, next);
      syncTextureCanvases();
      rebuildSceneGraph();
      pushSnapshotUndo(before);
      showToast(`Textura ajustada a ${next}×${next}`);
    });

    // Pintura directa sobre el canvas 3D en modo Pintar
    canvas?.addEventListener('pointerdown', (e) => {
      if (state.mode !== 'paint' || state.paintTool === 'orbit') return;
      if (e.button === 2 || e.button === 1 || !e.isPrimary) return;
      const hit = raycastModelForPaint(e);
      if (!hit) return; // En vacío permitimos OrbitControls normalmente

      if (controls) controls.enabled = false;
      state.paintStroke = {
        id: e.pointerId,
        before: state.model.toData(),
        changed: false,
      };
      applyPixelPaintAt(hit.px, hit.py, hit.faceRect);
    });

    canvas?.addEventListener('pointermove', (e) => {
      const ps = state.paintStroke;
      if (!ps || ps.id !== e.pointerId) return;
      if (state.paintTool === 'paint-bucket' || state.paintTool === 'eyedropper') return;
      const hit = raycastModelForPaint(e);
      if (hit) applyPixelPaintAt(hit.px, hit.py, hit.faceRect);
    });

    const end3dPaintStroke = (e) => {
      const ps = state.paintStroke;
      if (!ps || (e && ps.id !== e.pointerId)) return;
      state.paintStroke = null;
      if (controls) controls.enabled = true;
      if (ps.changed) {
        pushSnapshotUndo(ps.before, state.model.toData());
      }
    };
    window.addEventListener('pointerup', end3dPaintStroke);
    window.addEventListener('pointercancel', end3dPaintStroke);

    // Pintura directa sobre el lienzo de textura 2D
    const handleTex2dAt = (e) => {
      if (!texCanvasPreview) return;
      const coords = getPointerNdc(texCanvasPreview, e);
      const px = Math.max(0, Math.min(state.model.textureWidth - 1, Math.floor((coords.lx / coords.lw) * state.model.textureWidth)));
      const py = Math.max(0, Math.min(state.model.textureHeight - 1, Math.floor((coords.ly / coords.lh) * state.model.textureHeight)));
      applyPixelPaintAt(px, py, null);
    };

    texCanvasPreview?.addEventListener('pointerdown', (e) => {
      if (e.button === 2 || !e.isPrimary) return;
      e.preventDefault();
      state.texPaintStroke = {
        id: e.pointerId,
        before: state.model.toData(),
        changed: false,
      };
      try { texCanvasPreview.setPointerCapture(e.pointerId); } catch (_) {}
      handleTex2dAt(e);
    });

    texCanvasPreview?.addEventListener('pointermove', (e) => {
      const ps = state.texPaintStroke;
      if (!ps || ps.id !== e.pointerId) return;
      if (state.paintTool === 'paint-bucket' || state.paintTool === 'eyedropper') return;
      handleTex2dAt(e);
    });

    const end2dPaintStroke = (e) => {
      const ps = state.texPaintStroke;
      if (!ps || (e && ps.id !== e.pointerId)) return;
      state.texPaintStroke = null;
      if (ps.changed) {
        pushSnapshotUndo(ps.before, state.model.toData());
      }
    };
    texCanvasPreview?.addEventListener('pointerup', end2dPaintStroke);
    texCanvasPreview?.addEventListener('pointercancel', end2dPaintStroke);

    btnImport?.addEventListener('click', () => {
      markFilePickerOpen();
      importInput?.click();
    });
    importInput?.addEventListener('change', (e) => {
      const files = e.target?.files;
      if (files?.length) void handleBoxelImportFiles(files);
    });

    btnSendStudio?.addEventListener('click', () => void sendCopyToStudio3D());

    btnClear?.addEventListener('click', () => {
      if (clearModal) clearModal.hidden = false;
    });
    btnConfirmClear?.addEventListener('click', () => {
      if (clearModal) clearModal.hidden = true;
      if (!state.model.cubes.length && !state.model.groups.length) return;
      const before = state.model.toData();
      state.model = new BlockbenchModel({
        textureWidth: state.model.textureWidth,
        textureHeight: state.model.textureHeight,
        palette: state.model.palette,
      });
      state.selectedKind = null;
      state.selectedId = null;
      gizmo?.detach();
      syncTextureCanvases();
      rebuildSceneGraph();
      renderOutliner();
      syncPropertiesForm();
      pushSnapshotUndo(before);
      showToast('Proyecto limpiado');
    });

    btnExport?.addEventListener('click', () => {
      if (exportModal) exportModal.hidden = false;
    });
    btnExportBbmodel?.addEventListener('click', () => void exportAs('bbmodel'));
    btnExportMadeboxel?.addEventListener('click', () => void exportAs('madeboxel'));
    btnExportGlb?.addEventListener('click', () => void exportAs('glb'));
    btnExportGltf?.addEventListener('click', () => void exportAs('gltf'));
    btnExportObj?.addEventListener('click', () => void exportAs('obj'));
    btnExportPng?.addEventListener('click', () => void exportAs('png'));

    for (const btn of document.querySelectorAll('[data-close-boxel-modal]')) {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-close-boxel-modal');
        const el = document.getElementById(id);
        if (el) el.hidden = true;
      });
    }
    for (const modalEl of [exportModal, clearModal]) {
      modalEl?.addEventListener('click', (e) => {
        if (e.target === modalEl) modalEl.hidden = true;
      });
    }

    window.addEventListener('keydown', (e) => {
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/i.test(e.target.tagName)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) void redo();
        else void undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        void redo();
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveCurrentProject({ silent: false });
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (state.mode === 'model' && state.selectedId) {
          e.preventDefault();
          handleDeleteSelection();
        }
      } else if (!mod) {
        const k = e.key.toLowerCase();
        if (state.mode === 'model') {
          const map = { '1': 'select', '2': 'translate', '3': 'resize', '4': 'rotate', '5': 'pivot' };
          if (map[k]) setActiveTool(map[k]);
        } else {
          const map = { b: 'brush', e: 'paint-eraser', g: 'paint-bucket', i: 'eyedropper', v: 'orbit' };
          if (map[k]) setActiveTool(map[k]);
        }
        if (k === 'f') focusCameraOnModel();
      }
    });

    window.addEventListener('pagehide', () => {
      if (state.dirty) void saveCurrentProject({ silent: true });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && state.dirty) {
        void saveCurrentProject({ silent: true });
      }
    });
  }

  async function init() {
    if (!canvas) return;
    renderer = await Renderer.create({
      canvas,
      antialias: true,
      colorSpace: 'srgb',
    });
    const clearBg = new Color(0x0b0e14);
    renderer.clearColor = [clearBg.r, clearBg.g, clearBg.b];

    scene = new Scene();
    scene.background = clearBg;
    scene.backgroundMode = 'solid';
    camera = new PerspectiveCamera(46, 1.6, 0.05, 200);
    camera.position.set(2.2, 1.8, 2.5);

    controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.14;
    controls.minDistance = 0.4;
    controls.maxDistance = 40;
    controls.target.set(0, 0.7, 0);
    controls.syncFromCamera();

    const ambient = new AmbientLight(0xffffff, 0.56);
    scene.add(ambient);

    dirLight = new DirectionalLight(0xfff5e4, 1.85);
    dirLight.position.set(5, 8, 5);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize = 1024;
    dirLight.shadow.radius = 1.25;
    scene.add(dirLight);

    const fillLight = new DirectionalLight(0xbcd6ff, 0.45);
    fillLight.position.set(-4, 4, -4);
    fillLight.castShadow = false;
    scene.add(fillLight);

    offscreenTexCanvas = document.createElement('canvas');
    sharedTexture = new Texture(offscreenTexCanvas, {
      magFilter: 'nearest',
      minFilter: 'nearest',
      wrapS: 'clamp',
      wrapT: 'clamp',
      flipY: true,
      colorSpace: 'srgb',
    });
    sharedMaterial = new StandardMaterial({
      name: 'Material Boxel',
      color: 0xffffff,
      map: sharedTexture,
      roughness: 0.78,
      metalness: 0.02,
      side: 'front',
    });

    picker = new Picker();
    gizmo = new GizmoMade3d(camera, canvas, {
      controls,
      picker,
      selectionRoot: scene,
      mode: 'translate',
      space: state.gizmoSpace,
      trackHistory: false,
      deselectOnDoubleTap: false,
      outlinerMode: typeof renderer?.renderOutline === 'function' ? 'gpu' : 'canvas',
    });
    scene.add(gizmo);

    gizmo.addEventListener('select', (e) => {
      const obj = e?.object || null;
      const kind = obj?.userData?.boxelKind || null;
      const id = obj?.userData?.boxelId || null;
      if (state.selectedKind !== kind || state.selectedId !== id) {
        state.selectedKind = kind;
        state.selectedId = id;
        renderOutliner();
        syncPropertiesForm();
      }
    });

    gizmo.addEventListener('dragstart', () => {
      state.dragBeforeSnapshot = state.model.toData();
    });

    gizmo.addEventListener('dragend', (ev) => {
      handleGizmoDragEnd(ev);
    });

    bindEvents();
    resizeViewport();
    await loadInitialProject();
    setMode('model');
    setActiveTool('translate');
    syncUndoRedoButtons();

    const tick = () => {
      if (state.disposed) return;
      controls?.update();
      renderer?.render(scene, camera);
      state.rafId = requestAnimationFrame(tick);
    };
    state.rafId = requestAnimationFrame(tick);
  }

  function dispose() {
    state.disposed = true;
    if (state.rafId) cancelAnimationFrame(state.rafId);
    gizmo?.dispose?.();
    disposeModelSceneGraph();
    controls?.dispose?.();
    renderer?.dispose?.();
  }

  return {
    init,
    dispose,
    resize: resizeViewport,
    saveNow: () => saveCurrentProject({ silent: false }),
    undo,
    redo,
  };
}
