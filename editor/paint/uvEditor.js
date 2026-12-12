import {
  Vec3,
  Mat4,
  clientToLocalPoint,
  isCssLandscape90,
} from '../../made3d.module.js';
import { dom, setStatus } from '../dom.js';
import { viewport, sceneStore, paint, uvEditor } from '../store.js';
import { history } from '../history.js';
import { resizeRenderer, selectObject } from '../viewport.js';
import {
  syncPaintUI,
  renderPaintManagerList,
  updatePaintUvPreview,
  registerUvEditorHooks,
} from '../paintController.js';
import { ensureLazyPanel, registerLazyPanelBinder } from '../ui/lazyPanels.js';
import { getPaintTriData, getMeshPrimaryMaterial } from '../../src/paint/uvAtlas.js';
import { drawTextureToCanvas } from '../../src/paint/uvPreview.js';
import {
  createUvEditSession,
  toggleUvSelection,
  selectAllUvs,
  clearUvSelection,
  invertUvSelection,
  getSelectedUvBounds,
  getSelectedUvTris,
  hitTestUvPoint,
  beginUvTransformSnapshot,
  applyUvTransformFromSnapshot,
  autoRepackUvSession,
  restoreUvSessionBeforeState,
  buildUvEditHistoryCommand,
} from '../../src/paint/uvEditorOps.js';

const _projTmp = new Vec3();
const _worldTmp = new Vec3();
const _matTmp = new Mat4();

let _initialized = false;
let _pendingChoiceMesh = null;
let _view = {
  zoom: 1,
  panX: 0,
  panY: 0,
};
let _3dOverlaySig = '';
let _detach3d = null;
let _2dDrag = null;
let _2dPointers = new Map();
let _2dPinch = null;
let _checkerPatternCanvas = null;
const _checkerPatCache = new WeakMap();
let _uvDrawRaf = 0;
let _transformRaf = 0;
let _pendingTransform = null;
let _resizerRaf = 0;
let _pendingResizeCommit = false;

function scheduleUvCanvasDraw() {
  if (_uvDrawRaf) return;
  if (typeof requestAnimationFrame === 'function') {
    _uvDrawRaf = requestAnimationFrame(() => {
      _uvDrawRaf = 0;
      drawUvEditorCanvas();
    });
  } else {
    drawUvEditorCanvas();
  }
}

function flushOrCancelUvRafs() {
  if (_transformRaf && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(_transformRaf);
  }
  _transformRaf = 0;
  _pendingTransform = null;
  if (_uvDrawRaf && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(_uvDrawRaf);
  }
  _uvDrawRaf = 0;
}

function getWorkspaceEl() {
  return dom.uvEditorPanel?.parentElement || document.querySelector('.workspace');
}

function clampSplitRatio(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0.44;
  return Math.max(0.22, Math.min(0.75, n));
}

function isPortraitSplitLayout() {
  return (
    typeof window !== 'undefined' &&
    window.innerWidth <= 900 &&
    window.innerHeight > window.innerWidth &&
    !isCssLandscape90()
  );
}

function scheduleLayoutRefresh() {
  requestAnimationFrame(() => {
    resizeRenderer();
    drawUvEditorCanvas();
    _3dOverlaySig = '';
  });
}

export function syncUvSplitLayout() {
  const ws = getWorkspaceEl();
  const active = Boolean(uvEditor.active);
  if (uvEditor.previewCollapsed && uvEditor.panelCollapsed) {
    uvEditor.panelCollapsed = false;
  }
  const previewCollapsed = active && Boolean(uvEditor.previewCollapsed);
  const panelCollapsed = active && Boolean(uvEditor.panelCollapsed);
  const swapSides = active && Boolean(uvEditor.swapSides);
  uvEditor.splitRatio = clampSplitRatio(uvEditor.splitRatio);

  if (ws) {
    ws.classList.toggle('is-uv-mode', active);
    ws.classList.toggle('is-uv-swapped', swapSides);
    ws.classList.toggle('is-uv-preview-collapsed', previewCollapsed);
    ws.classList.toggle('is-uv-panel-collapsed', panelCollapsed);
    if (active) {
      ws.style.setProperty('--uv-preview-basis', `${(uvEditor.splitRatio * 100).toFixed(2)}%`);
    } else {
      ws.style.removeProperty('--uv-preview-basis');
    }
  }

  if (dom.viewportWrap) {
    dom.viewportWrap.classList.toggle('is-uv-preview', active);
    dom.viewportWrap.classList.toggle('is-uv-preview-collapsed', previewCollapsed);
  }
  if (dom.uvEditorPanel) {
    dom.uvEditorPanel.hidden = !active;
  }
  if (dom.uvSplitResizer) {
    dom.uvSplitResizer.hidden = !active || previewCollapsed || panelCollapsed;
  }
  if (dom.btnUvRestore3d) {
    dom.btnUvRestore3d.hidden = !previewCollapsed;
  }
  if (dom.btnUvRestorePanel) {
    dom.btnUvRestorePanel.hidden = !panelCollapsed;
  }
  if (dom.btnUvToggle3d) {
    dom.btnUvToggle3d.classList.toggle('is-active', !uvEditor.previewCollapsed);
    dom.btnUvToggle3d.title = uvEditor.previewCollapsed ? 'Volver a mostrar escena 3D' : 'Ocultar escena 3D';
  }
  if (dom.btnUvSwapSides) {
    dom.btnUvSwapSides.classList.toggle('is-active', Boolean(uvEditor.swapSides));
  }
  if (dom.btnUvTogglePanel) {
    dom.btnUvTogglePanel.classList.toggle('is-active', !uvEditor.panelCollapsed);
    dom.btnUvTogglePanel.title = uvEditor.panelCollapsed
      ? 'Volver al editor UV'
      : 'Ocultar editor UV para seleccionar caras en 3D';
  }
}

function syncUvToolbarUI() {
  const session = uvEditor.session;
  if (dom.uvModeBadge && session) {
    dom.uvModeBadge.textContent = session.mode === 'triangle'
      ? 'Por triángulos'
      : 'Por islas / caras';
  }
  document.querySelectorAll('[data-uv-tool]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.uvTool === uvEditor.tool);
  });
  if (dom.btnUvCarryPaint) {
    const on = Boolean(uvEditor.carryPaint);
    dom.btnUvCarryPaint.classList.toggle('is-active', on);
    dom.btnUvCarryPaint.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  if (dom.btnUvFit) {
    dom.btnUvFit.textContent = `${Math.round(_view.zoom * 100)}%`;
  }
  if (dom.uvStatusBar && session) {
    const selList = getSelectedUvTris(session);
    const unitLabel = session.mode === 'triangle' ? 'triángulo(s)' : 'cara(s)/isla(s)';
    if (selList.length > 0) {
      const selUnits = new Set();
      for (const t of selList) selUnits.add(session.triIsland[t]);
      dom.uvStatusBar.textContent = `${selUnits.size} ${unitLabel} (${selList.length} tri.) seleccionados · Arrastra para mover, esquina para escalar o manija superior para rotar`;
    } else {
      dom.uvStatusBar.textContent =
        'Toca una cara en 3D o UV para seleccionar/deseleccionar · Mantén presionado en 3D y arrastra para selección múltiple';
    }
  }
}

function resetUvView() {
  _view.zoom = 1;
  _view.panX = 0;
  _view.panY = 0;
  syncUvToolbarUI();
  drawUvEditorCanvas();
}

function getUvViewportMetrics(cssW, cssH) {
  const padSize = Math.max(40, Math.min(cssW, cssH) * 0.78);
  const sq = padSize * _view.zoom;
  const cx = cssW * 0.5 + _view.panX;
  const cy = cssH * 0.5 + _view.panY;
  return {
    sq,
    cx,
    cy,
    x0: cx - sq * 0.5,
    y0: cy - sq * 0.5,
    uvToCanvas: (u, v) => [cx + (u - 0.5) * sq, cy + (0.5 - v) * sq],
    canvasToUv: (x, y) => [0.5 + (x - cx) / sq, 0.5 - (y - cy) / sq],
  };
}

function getSelectionHandles(bounds, metrics) {
  if (!bounds) return null;
  const [x0, y1] = metrics.uvToCanvas(bounds.minU, bounds.minV);
  const [x1, y0] = metrics.uvToCanvas(bounds.maxU, bounds.maxV);
  const left = Math.min(x0, x1);
  const right = Math.max(x0, x1);
  const top = Math.min(y0, y1);
  const bottom = Math.max(y0, y1);
  const cx = (left + right) * 0.5;
  const cy = (top + bottom) * 0.5;
  return {
    left,
    right,
    top,
    bottom,
    cx,
    cy,
    corners: [
      { id: 'nw', x: left, y: top },
      { id: 'ne', x: right, y: top },
      { id: 'se', x: right, y: bottom },
      { id: 'sw', x: left, y: bottom },
    ],
    rotate: { id: 'rot', x: cx, y: top - 24 },
  };
}

function getCheckerCanvas() {
  if (_checkerPatternCanvas || typeof document === 'undefined') return _checkerPatternCanvas;
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#181b24';
    ctx.fillRect(0, 0, 32, 32);
    ctx.fillStyle = '#202430';
    ctx.fillRect(0, 0, 16, 16);
    ctx.fillRect(16, 16, 16, 16);
  }
  _checkerPatternCanvas = c;
  return c;
}

export function drawUvEditorCanvas() {
  const canvas = dom.uvEditorCanvas;
  const wrap = dom.uvStageWrap;
  const session = uvEditor.session;
  if (!canvas || !wrap || !session || !uvEditor.active) return;

  const cssW = Math.max(1, wrap.clientWidth || canvas.clientWidth || 320);
  const cssH = Math.max(1, wrap.clientHeight || canvas.clientHeight || 320);
  const dpr = Math.min((typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1, 2);
  const bw = Math.round(cssW * dpr);
  const bh = Math.round(cssH * dpr);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const metrics = getUvViewportMetrics(cssW, cssH);
  const { sq, cx, cy, x0, y0 } = metrics;

  // Fondo sutil exterior
  ctx.fillStyle = '#0e1017';
  ctx.fillRect(0, 0, cssW, cssH);

  // Tablero UV [0..1]
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0, sq, sq);
  ctx.clip();
  const checker = getCheckerCanvas();
  if (checker) {
    let pat = _checkerPatCache.get(ctx);
    if (!pat) {
      pat = ctx.createPattern(checker, 'repeat');
      if (pat) _checkerPatCache.set(ctx, pat);
    }
    if (pat) {
      ctx.fillStyle = pat;
      ctx.fillRect(x0, y0, sq, sq);
    }
  }
  if (session.tex) {
    ctx.save();
    ctx.translate(x0, y0);
    drawTextureToCanvas(ctx, session.tex, sq, sq, true);
    ctx.restore();
  }
  ctx.restore();

  // Marco [0..1] y rejilla 4x4
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < 4; i++) {
    const gx = x0 + (sq * i) / 4;
    const gy = y0 + (sq * i) / 4;
    ctx.moveTo(gx, y0);
    ctx.lineTo(gx, y0 + sq);
    ctx.moveTo(x0, gy);
    ctx.lineTo(x0 + sq, gy);
  }
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.lineWidth = 1.25;
  ctx.strokeRect(x0, y0, sq, sq);
  ctx.restore();

  // Malla UV: triángulos no seleccionados vs seleccionados
  const geo = session.mesh?.geometry;
  const uvArr = geo?.attributes?.uv?.array;
  const idx = geo?.index ? geo.index.array : null;
  if (uvArr) {
    const tris = session.triCount;
    // Relleno suave para seleccionados
    ctx.save();
    ctx.fillStyle = 'rgba(59, 130, 246, 0.28)';
    ctx.beginPath();
    for (let t = 0; t < tris; t++) {
      if (!session.selectedTris[t]) continue;
      const t3 = t * 3;
      const ia = (idx ? idx[t3] : t3) * 2;
      const ib = (idx ? idx[t3 + 1] : t3 + 1) * 2;
      const ic = (idx ? idx[t3 + 2] : t3 + 2) * 2;
      ctx.moveTo(cx + (uvArr[ia] - 0.5) * sq, cy + (0.5 - uvArr[ia + 1]) * sq);
      ctx.lineTo(cx + (uvArr[ib] - 0.5) * sq, cy + (0.5 - uvArr[ib + 1]) * sq);
      ctx.lineTo(cx + (uvArr[ic] - 0.5) * sq, cy + (0.5 - uvArr[ic + 1]) * sq);
      ctx.closePath();
    }
    ctx.fill();

    // Contorno base (no seleccionados)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let t = 0; t < tris; t++) {
      if (session.selectedTris[t]) continue;
      const t3 = t * 3;
      const ia = (idx ? idx[t3] : t3) * 2;
      const ib = (idx ? idx[t3 + 1] : t3 + 1) * 2;
      const ic = (idx ? idx[t3 + 2] : t3 + 2) * 2;
      ctx.moveTo(cx + (uvArr[ia] - 0.5) * sq, cy + (0.5 - uvArr[ia + 1]) * sq);
      ctx.lineTo(cx + (uvArr[ib] - 0.5) * sq, cy + (0.5 - uvArr[ib + 1]) * sq);
      ctx.lineTo(cx + (uvArr[ic] - 0.5) * sq, cy + (0.5 - uvArr[ic + 1]) * sq);
      ctx.closePath();
    }
    ctx.stroke();

    // Contorno resaltado (seleccionados)
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 1.65;
    ctx.beginPath();
    for (let t = 0; t < tris; t++) {
      if (!session.selectedTris[t]) continue;
      const t3 = t * 3;
      const ia = (idx ? idx[t3] : t3) * 2;
      const ib = (idx ? idx[t3 + 1] : t3 + 1) * 2;
      const ic = (idx ? idx[t3 + 2] : t3 + 2) * 2;
      ctx.moveTo(cx + (uvArr[ia] - 0.5) * sq, cy + (0.5 - uvArr[ia + 1]) * sq);
      ctx.lineTo(cx + (uvArr[ib] - 0.5) * sq, cy + (0.5 - uvArr[ib + 1]) * sq);
      ctx.lineTo(cx + (uvArr[ic] - 0.5) * sq, cy + (0.5 - uvArr[ic + 1]) * sq);
      ctx.closePath();
    }
    ctx.stroke();
    ctx.restore();
  }

  // Caja delimitadora y manijas de escala/rotación
  const bounds = getSelectedUvBounds(session);
  if (bounds) {
    const h = getSelectionHandles(bounds, metrics);
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.9)';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(h.left, h.top, Math.max(1, h.right - h.left), Math.max(1, h.bottom - h.top));
    ctx.setLineDash([]);

    // Tallo hacia manija de rotación
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(h.cx, h.top);
    ctx.lineTo(h.rotate.x, h.rotate.y);
    ctx.stroke();

    // Manija rotar
    ctx.fillStyle = '#38bdf8';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(h.rotate.x, h.rotate.y, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Centro pivote
    ctx.fillStyle = 'rgba(253, 224, 71, 0.95)';
    ctx.beginPath();
    ctx.arc(h.cx, h.cy, 3.2, 0, Math.PI * 2);
    ctx.fill();

    // Esquinas de escala
    ctx.fillStyle = '#fde047';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.5;
    for (const c of h.corners) {
      ctx.beginPath();
      ctx.rect(c.x - 5, c.y - 5, 10, 10);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }
}

export function renderUvEditor3dOverlay(camera) {
  const session = uvEditor.session;
  const overlay = dom.paintOverlay;
  if (!uvEditor.active || !session?.mesh || !overlay || overlay.hidden || !camera) return;

  const refEl = dom.viewportWrap || overlay;
  const cssW = Math.max(1, refEl.clientWidth || overlay.clientWidth || overlay.width || 1);
  const cssH = Math.max(1, refEl.clientHeight || overlay.clientHeight || overlay.height || 1);
  const dpr = Math.min((typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1, 2);
  const bw = Math.round(cssW * dpr);
  const bh = Math.round(cssH * dpr);

  const mesh = session.mesh;
  mesh.updateWorldMatrix?.(true, false);
  const cm = camera.matrixWorld?.elements;
  const mm = mesh.matrixWorld?.elements;
  const geo = mesh.geometry;
  const uvVer = geo?.attributes?.uv?.version ?? 0;
  let selHash = 0;
  let selCount = 0;
  for (let t = 0; t < session.triCount; t++) {
    if (session.selectedTris[t]) {
      selCount++;
      selHash = (selHash * 31 + t + 1) | 0;
    }
  }

  const camSig = cm ? `${cm[0].toFixed(3)},${cm[5].toFixed(3)},${cm[10].toFixed(3)},${cm[12].toFixed(3)},${cm[13].toFixed(3)},${cm[14].toFixed(3)}` : '';
  const meshSig = mm ? `${mm[0].toFixed(3)},${mm[12].toFixed(3)},${mm[13].toFixed(3)},${mm[14].toFixed(3)}` : '';
  const sig = `${bw}x${bh}|${camSig}|${meshSig}|${uvVer}|${selCount}|${selHash}`;
  if (sig === _3dOverlaySig && overlay.width === bw && overlay.height === bh) {
    return;
  }
  _3dOverlaySig = sig;

  if (overlay.width !== bw || overlay.height !== bh) {
    overlay.width = bw;
    overlay.height = bh;
  }
  const ctx = overlay.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  if (!selCount) return;

  const td = getPaintTriData(mesh, 0, 0, false);
  const posArr = td?.posArr || geo?.attributes?.position?.array;
  const idx = td?.idx || (geo?.index ? geo.index.array : null);
  if (!posArr) return;

  _matTmp.copy(mesh.matrixWorld);
  ctx.save();
  ctx.fillStyle = 'rgba(59, 130, 246, 0.36)';
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.88)';
  ctx.lineWidth = 1.25;
  ctx.beginPath();

  const halfW = cssW * 0.5;
  const halfH = cssH * 0.5;

  for (let t = 0; t < session.triCount; t++) {
    if (!session.selectedTris[t]) continue;
    const t3 = t * 3;
    const ia = (idx ? idx[t3] : t3) * 3;
    const ib = (idx ? idx[t3 + 1] : t3 + 1) * 3;
    const ic = (idx ? idx[t3 + 2] : t3 + 2) * 3;

    _worldTmp.set(posArr[ia], posArr[ia + 1], posArr[ia + 2]).applyMatrix4(_matTmp);
    _projTmp.copy(_worldTmp).project(camera);
    if (!Number.isFinite(_projTmp.x) || !Number.isFinite(_projTmp.y) || _projTmp.z < -1.05 || _projTmp.z > 1.05) continue;
    const ax = (_projTmp.x + 1) * halfW;
    const ay = (1 - _projTmp.y) * halfH;

    _worldTmp.set(posArr[ib], posArr[ib + 1], posArr[ib + 2]).applyMatrix4(_matTmp);
    _projTmp.copy(_worldTmp).project(camera);
    if (!Number.isFinite(_projTmp.x) || !Number.isFinite(_projTmp.y) || _projTmp.z < -1.05 || _projTmp.z > 1.05) continue;
    const bx = (_projTmp.x + 1) * halfW;
    const by = (1 - _projTmp.y) * halfH;

    _worldTmp.set(posArr[ic], posArr[ic + 1], posArr[ic + 2]).applyMatrix4(_matTmp);
    _projTmp.copy(_worldTmp).project(camera);
    if (!Number.isFinite(_projTmp.x) || !Number.isFinite(_projTmp.y) || _projTmp.z < -1.05 || _projTmp.z > 1.05) continue;
    const cx2 = (_projTmp.x + 1) * halfW;
    const cy2 = (1 - _projTmp.y) * halfH;

    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.lineTo(cx2, cy2);
    ctx.closePath();
  }

  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function attach3dUvPicker() {
  _detach3d?.();
  const targetEl = dom.canvas || dom.glCanvas;
  if (!targetEl) return;

  const activePointers = new Set();
  let downHitTri = -1;
  let downPos = null;
  let movedBeyondTap = false;
  let brushSelecting = false;
  let longPressTimer = 0;
  let activePointerId = null;

  const clearTimer = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      longPressTimer = 0;
    }
  };

  const toNdc = (e) => {
    const [nx, ny] = clientToLocalPoint(targetEl, e, 1, 1);
    return { x: nx * 2 - 1, y: -ny * 2 + 1 };
  };

  const pickTriAtEvent = (e) => {
    const session = uvEditor.session;
    const cam = viewport.camera;
    if (!uvEditor.active || !session?.mesh || !cam) return -1;
    const { x, y } = toNdc(e);
    const hit = paint.painter.pickSurface(cam, x, y, [session.mesh]);
    return hit && hit.faceIndex >= 0 ? hit.faceIndex : -1;
  };

  const refreshSelectionViews = () => {
    _3dOverlaySig = '';
    syncUvToolbarUI();
    drawUvEditorCanvas();
  };

  const onPointerDown = (e) => {
    if (!uvEditor.active) return;
    if (e.target !== targetEl) return;
    activePointers.add(e.pointerId);

    if (activePointers.size > 1) {
      clearTimer();
      brushSelecting = false;
      downHitTri = -1;
      activePointerId = null;
      if (viewport.controls) viewport.controls.enabled = true;
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const tri = pickTriAtEvent(e);
    if (tri < 0) return;

    activePointerId = e.pointerId;
    downHitTri = tri;
    downPos = { x: e.clientX, y: e.clientY };
    movedBeyondTap = false;
    brushSelecting = false;

    clearTimer();
    longPressTimer = setTimeout(() => {
      longPressTimer = 0;
      if (!uvEditor.active || downHitTri < 0 || movedBeyondTap || activePointers.size > 1) return;
      brushSelecting = true;
      if (viewport.controls) viewport.controls.enabled = false;
      try {
        targetEl.setPointerCapture(e.pointerId);
      } catch (_) {}
      if (toggleUvSelection(uvEditor.session, downHitTri, { forceSelect: 1 })) {
        refreshSelectionViews();
      }
      setStatus('Selección múltiple UV activa: arrastra sobre las caras del modelo.');
    }, 220);
  };

  const onPointerMove = (e) => {
    if (!uvEditor.active || e.pointerId !== activePointerId || downHitTri < 0) return;
    if (!brushSelecting && !movedBeyondTap && downPos) {
      const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      if (dist > 8) {
        movedBeyondTap = true;
        clearTimer();
      }
      return;
    }
    if (brushSelecting) {
      e.preventDefault();
      const tri = pickTriAtEvent(e);
      if (tri >= 0 && toggleUvSelection(uvEditor.session, tri, { forceSelect: 1 })) {
        refreshSelectionViews();
      }
    }
  };

  const onPointerEnd = (e) => {
    activePointers.delete(e.pointerId);
    if (e.pointerId !== activePointerId) {
      if (activePointers.size === 0 && viewport.controls) viewport.controls.enabled = true;
      return;
    }
    clearTimer();
    const wasTap = !brushSelecting && !movedBeyondTap && downHitTri >= 0;
    const tri = downHitTri;
    const wasBrush = brushSelecting;

    downHitTri = -1;
    downPos = null;
    movedBeyondTap = false;
    brushSelecting = false;
    activePointerId = null;

    if (viewport.controls) viewport.controls.enabled = true;
    try {
      if (targetEl.hasPointerCapture?.(e.pointerId)) targetEl.releasePointerCapture(e.pointerId);
    } catch (_) {}

    if (wasTap && e.type === 'pointerup' && uvEditor.session) {
      if (toggleUvSelection(uvEditor.session, tri)) {
        refreshSelectionViews();
      }
    } else if (wasBrush) {
      refreshSelectionViews();
    }
  };

  targetEl.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('pointermove', onPointerMove, true);
  window.addEventListener('pointerup', onPointerEnd, true);
  window.addEventListener('pointercancel', onPointerEnd, true);

  _detach3d = () => {
    clearTimer();
    targetEl.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('pointermove', onPointerMove, true);
    window.removeEventListener('pointerup', onPointerEnd, true);
    window.removeEventListener('pointercancel', onPointerEnd, true);
    if (viewport.controls) viewport.controls.enabled = true;
    _detach3d = null;
  };
}

function bind2dUvCanvasInteractions() {
  const canvas = dom.uvEditorCanvas;
  if (!canvas || canvas._uvBound) return;
  canvas._uvBound = true;

  const getLocal = (e) => clientToLocalPoint(canvas, e);

  const commitDragEnd = () => {
    flushOrCancelUvRafs();
    if (!_2dDrag) return;
    if (_2dDrag.type === 'transform' && _2dDrag.didMove && _2dDrag.snapshot) {
      applyUvTransformFromSnapshot(uvEditor.session, _2dDrag.snapshot, {
        ..._2dDrag.lastParams,
        carryPaint: Boolean(uvEditor.carryPaint),
        previewOnly: false,
      });
      _3dOverlaySig = '';
      drawUvEditorCanvas();
      syncUvToolbarUI();
    } else if (_2dDrag.type === 'transform' && !_2dDrag.didMove && _2dDrag.tapTri >= 0) {
      if (toggleUvSelection(uvEditor.session, _2dDrag.tapTri)) {
        _3dOverlaySig = '';
        drawUvEditorCanvas();
        syncUvToolbarUI();
      }
    }
    _2dDrag = null;
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (!uvEditor.active || !uvEditor.session) return;
    const session = uvEditor.session;
    const [sx, sy] = getLocal(e);
    _2dPointers.set(e.pointerId, { x: sx, y: sy, clientX: e.clientX, clientY: e.clientY });
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (_) {}

    // Dos dedos: zoom + pan táctil
    if (_2dPointers.size === 2) {
      commitDragEnd();
      const pts = Array.from(_2dPointers.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      _2dPinch = {
        startDist: dist,
        startZoom: _view.zoom,
        startPanX: _view.panX,
        startPanY: _view.panY,
        midX: (pts[0].x + pts[1].x) * 0.5,
        midY: (pts[0].y + pts[1].y) * 0.5,
      };
      return;
    }

    if (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2)) {
      _2dDrag = { type: 'pan', startX: sx, startY: sy, startPanX: _view.panX, startPanY: _view.panY };
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const cssW = Math.max(1, canvas.clientWidth || dom.uvStageWrap?.clientWidth || 320);
    const cssH = Math.max(1, canvas.clientHeight || dom.uvStageWrap?.clientHeight || 320);
    const metrics = getUvViewportMetrics(cssW, cssH);
    const [u, v] = metrics.canvasToUv(sx, sy);

    if (uvEditor.tool === 'pan') {
      _2dDrag = { type: 'pan', startX: sx, startY: sy, startPanX: _view.panX, startPanY: _view.panY };
      return;
    }

    const bounds = getSelectedUvBounds(session);
    const handles = getSelectionHandles(bounds, metrics);

    if (handles) {
      // Comprobar manija de rotación
      if (Math.hypot(sx - handles.rotate.x, sy - handles.rotate.y) <= 14) {
        const snapshot = beginUvTransformSnapshot(session);
        if (snapshot) {
          _2dDrag = {
            type: 'transform',
            mode: 'rotate',
            startX: sx,
            startY: sy,
            startU: u,
            startV: v,
            startAngle: Math.atan2(v - snapshot.pivotV, u - snapshot.pivotU),
            snapshot,
            tapTri: -1,
            didMove: false,
            lastParams: {},
          };
          return;
        }
      }

      // Comprobar manijas de esquina para escalar
      for (const c of handles.corners) {
        if (Math.hypot(sx - c.x, sy - c.y) <= 14) {
          const snapshot = beginUvTransformSnapshot(session);
          if (snapshot) {
            const dist0 = Math.max(1e-3, Math.hypot(u - snapshot.pivotU, v - snapshot.pivotV));
            _2dDrag = {
              type: 'transform',
              mode: 'scale',
              startX: sx,
              startY: sy,
              startU: u,
              startV: v,
              startDist: dist0,
              snapshot,
              tapTri: -1,
              didMove: false,
              lastParams: {},
            };
            return;
          }
        }
      }
    }

    const hitTri = hitTestUvPoint(session, u, v, 0.018 / Math.max(0.5, _view.zoom));
    const insideBounds = Boolean(
      bounds &&
      u >= bounds.minU - 0.015 &&
      u <= bounds.maxU + 0.015 &&
      v >= bounds.minV - 0.015 &&
      v <= bounds.maxV + 0.015
    );

    if (hitTri >= 0) {
      const wasSelected = Boolean(session.selectedTris[hitTri]);
      if (!wasSelected) {
        // Al pulsar una pieza no seleccionada en 2D, seleccionarla primero para poder arrastrarla de inmediato
        toggleUvSelection(session, hitTri, { forceSelect: 1 });
        _3dOverlaySig = '';
        drawUvEditorCanvas();
        syncUvToolbarUI();
      }
      const snapshot = beginUvTransformSnapshot(session);
      if (snapshot) {
        const activeMode = uvEditor.tool === 'scale' || uvEditor.tool === 'rotate' ? uvEditor.tool : 'move';
        _2dDrag = {
          type: 'transform',
          mode: activeMode,
          startX: sx,
          startY: sy,
          startU: u,
          startV: v,
          startDist: Math.max(1e-3, Math.hypot(u - snapshot.pivotU, v - snapshot.pivotV)),
          startAngle: Math.atan2(v - snapshot.pivotV, u - snapshot.pivotU),
          snapshot,
          tapTri: wasSelected ? hitTri : -1,
          didMove: false,
          lastParams: {},
        };
        return;
      }
    } else if (insideBounds && bounds) {
      const snapshot = beginUvTransformSnapshot(session);
      if (snapshot) {
        const activeMode = uvEditor.tool === 'scale' || uvEditor.tool === 'rotate' ? uvEditor.tool : 'move';
        _2dDrag = {
          type: 'transform',
          mode: activeMode,
          startX: sx,
          startY: sy,
          startU: u,
          startV: v,
          startDist: Math.max(1e-3, Math.hypot(u - snapshot.pivotU, v - snapshot.pivotV)),
          startAngle: Math.atan2(v - snapshot.pivotV, u - snapshot.pivotU),
          snapshot,
          tapTri: -1,
          didMove: false,
          lastParams: {},
        };
        return;
      }
    }

    _2dDrag = { type: 'pan', startX: sx, startY: sy, startPanX: _view.panX, startPanY: _view.panY };
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!uvEditor.active || !uvEditor.session) return;
    const [sx, sy] = getLocal(e);
    if (_2dPointers.has(e.pointerId)) {
      _2dPointers.set(e.pointerId, { x: sx, y: sy, clientX: e.clientX, clientY: e.clientY });
    }

    if (_2dPinch && _2dPointers.size === 2) {
      const pts = Array.from(_2dPointers.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) * 0.5;
      const midY = (pts[0].y + pts[1].y) * 0.5;
      const cssW = Math.max(1, canvas.clientWidth || dom.uvStageWrap?.clientWidth || 320);
      const cssH = Math.max(1, canvas.clientHeight || dom.uvStageWrap?.clientHeight || 320);
      const nextZoom = Math.max(0.45, Math.min(6, _2dPinch.startZoom * (dist / _2dPinch.startDist)));
      const ratio = nextZoom / _2dPinch.startZoom;
      const cxOld = cssW * 0.5 + _2dPinch.startPanX;
      const cyOld = cssH * 0.5 + _2dPinch.startPanY;
      const cxNew = midX - (_2dPinch.midX - cxOld) * ratio;
      const cyNew = midY - (_2dPinch.midY - cyOld) * ratio;
      _view.zoom = nextZoom;
      _view.panX = cxNew - cssW * 0.5;
      _view.panY = cyNew - cssH * 0.5;
      if (dom.btnUvFit) dom.btnUvFit.textContent = `${Math.round(_view.zoom * 100)}%`;
      scheduleUvCanvasDraw();
      return;
    }

    if (!_2dDrag) return;
    if (_2dDrag.type === 'pan') {
      _view.panX = _2dDrag.startPanX + (sx - _2dDrag.startX);
      _view.panY = _2dDrag.startPanY + (sy - _2dDrag.startY);
      scheduleUvCanvasDraw();
      return;
    }

    if (_2dDrag.type === 'transform' && _2dDrag.snapshot) {
      if (!_2dDrag.didMove && Math.hypot(sx - _2dDrag.startX, sy - _2dDrag.startY) < 4) {
        return;
      }
      _2dDrag.didMove = true;
      const cssW = Math.max(1, canvas.clientWidth || dom.uvStageWrap?.clientWidth || 320);
      const cssH = Math.max(1, canvas.clientHeight || dom.uvStageWrap?.clientHeight || 320);
      const metrics = getUvViewportMetrics(cssW, cssH);
      const [u, v] = metrics.canvasToUv(sx, sy);
      const snap = _2dDrag.snapshot;

      let params = {};
      if (_2dDrag.mode === 'move') {
        params = { du: u - _2dDrag.startU, dv: v - _2dDrag.startV };
      } else if (_2dDrag.mode === 'scale') {
        const curDist = Math.max(1e-3, Math.hypot(u - snap.pivotU, v - snap.pivotV));
        const sc = Math.max(0.08, Math.min(8, curDist / _2dDrag.startDist));
        params = { scaleX: sc, scaleY: sc };
      } else if (_2dDrag.mode === 'rotate') {
        const curAng = Math.atan2(v - snap.pivotV, u - snap.pivotU);
        params = { angle: curAng - _2dDrag.startAngle };
      }

      _2dDrag.lastParams = params;
      _pendingTransform = {
        session: uvEditor.session,
        snapshot: snap,
        params,
        carryPaint: Boolean(uvEditor.carryPaint),
      };
      if (!_transformRaf) {
        const flushTransform = () => {
          _transformRaf = 0;
          const job = _pendingTransform;
          _pendingTransform = null;
          if (!job || !uvEditor.active || !job.session) return;
          applyUvTransformFromSnapshot(job.session, job.snapshot, {
            ...job.params,
            carryPaint: job.carryPaint,
            previewOnly: true,
          });
          _3dOverlaySig = '';
          drawUvEditorCanvas();
        };
        if (typeof requestAnimationFrame === 'function') {
          _transformRaf = requestAnimationFrame(flushTransform);
        } else {
          flushTransform();
        }
      }
    }
  });

  const onUpOrCancel = (e) => {
    if (e.pointerId !== undefined && _2dPointers.has(e.pointerId)) {
      _2dPointers.delete(e.pointerId);
    }
    if (_2dPointers.size < 2) _2dPinch = null;
    try {
      if (e.pointerId !== undefined && canvas.hasPointerCapture?.(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
    } catch (_) {}
    if (_2dDrag && (e.type === 'pointerup' || e.type === 'pointercancel')) {
      commitDragEnd();
    }
  };
  canvas.addEventListener('pointerup', onUpOrCancel);
  canvas.addEventListener('pointercancel', onUpOrCancel);
  if (typeof window !== 'undefined') {
    window.addEventListener('pointerup', onUpOrCancel, true);
    window.addEventListener('pointercancel', onUpOrCancel, true);
    window.addEventListener('blur', () => {
      _2dPointers.clear();
      _2dPinch = null;
      if (_2dDrag) commitDragEnd();
    });
  }
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!uvEditor.active) return;
      e.preventDefault();
      const modeScale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 120 : 1;
      const dy = Math.max(-180, Math.min(180, e.deltaY * modeScale));
      if (Math.abs(dy) < 1e-4) return;
      const factor = Math.exp(-dy * 0.0022);
      const nextZoom = Math.max(0.45, Math.min(6, _view.zoom * factor));
      if (Math.abs(nextZoom - _view.zoom) < 1e-5) return;
      const [sx, sy] = getLocal(e);
      const cssW = Math.max(1, canvas.clientWidth || dom.uvStageWrap?.clientWidth || 320);
      const cssH = Math.max(1, canvas.clientHeight || dom.uvStageWrap?.clientHeight || 320);
      const ratio = nextZoom / _view.zoom;
      const cxOld = cssW * 0.5 + _view.panX;
      const cyOld = cssH * 0.5 + _view.panY;
      const cxNew = sx - (sx - cxOld) * ratio;
      const cyNew = sy - (sy - cyOld) * ratio;
      _view.panX = cxNew - cssW * 0.5;
      _view.panY = cyNew - cssH * 0.5;
      _view.zoom = nextZoom;
      if (dom.btnUvFit) dom.btnUvFit.textContent = `${Math.round(_view.zoom * 100)}%`;
      scheduleUvCanvasDraw();
    },
    { passive: false }
  );
}

function bindUvSplitResizer() {
  const resizer = dom.uvSplitResizer;
  const ws = getWorkspaceEl();
  if (!resizer || !ws || resizer._uvBound) return;
  resizer._uvBound = true;

  let splitDrag = null;

  const flushResizerFrame = () => {
    _resizerRaf = 0;
    if (!uvEditor.active) return;
    resizeRenderer();
    drawUvEditorCanvas();
    if (_pendingResizeCommit) {
      _pendingResizeCommit = false;
      _3dOverlaySig = '';
    }
  };

  const scheduleResizerFrame = (commit = false) => {
    if (commit) _pendingResizeCommit = true;
    if (_resizerRaf) return;
    if (typeof requestAnimationFrame === 'function') {
      _resizerRaf = requestAnimationFrame(flushResizerFrame);
    } else {
      flushResizerFrame();
    }
  };

  const updateRatio = (e) => {
    const w = Math.max(1, ws.clientWidth || 1);
    const h = Math.max(1, ws.clientHeight || 1);
    const [lx, ly] = clientToLocalPoint(ws, e, w, h);
    const isCol = typeof getComputedStyle === 'function'
      ? getComputedStyle(ws).flexDirection.startsWith('column')
      : isPortraitSplitLayout();
    const rawFrac = isCol ? ly / h : lx / w;
    if (!Number.isFinite(rawFrac)) return;
    const raw = uvEditor.swapSides ? 1 - rawFrac : rawFrac;
    uvEditor.splitRatio = clampSplitRatio(raw);
    ws.style.setProperty('--uv-preview-basis', `${(uvEditor.splitRatio * 100).toFixed(2)}%`);
    scheduleResizerFrame(false);
  };

  resizer.addEventListener('pointerdown', (e) => {
    if (!uvEditor.active) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    splitDrag = { pointerId: e.pointerId };
    ws.classList.add('is-resizing');
    try {
      resizer.setPointerCapture?.(e.pointerId);
    } catch (_) {}
    updateRatio(e);
  });

  const onMove = (e) => {
    if (!splitDrag || !uvEditor.active) return;
    if (splitDrag.pointerId !== undefined && e.pointerId !== splitDrag.pointerId) return;
    if (e.cancelable) e.preventDefault();
    updateRatio(e);
  };

  const endResize = (e) => {
    if (!splitDrag) return;
    if (e?.pointerId !== undefined && splitDrag.pointerId !== undefined && e.pointerId !== splitDrag.pointerId) {
      return;
    }
    const pid = splitDrag.pointerId;
    splitDrag = null;
    ws.classList.remove('is-resizing');
    try {
      if (pid !== undefined && resizer.hasPointerCapture?.(pid)) {
        resizer.releasePointerCapture(pid);
      }
    } catch (_) {}
    if (uvEditor.active) {
      scheduleResizerFrame(true);
    }
  };

  resizer.addEventListener('pointermove', onMove);
  resizer.addEventListener('pointerup', endResize);
  resizer.addEventListener('pointercancel', endResize);
  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', onMove, { passive: false, capture: true });
    window.addEventListener('pointerup', endResize, true);
    window.addEventListener('pointercancel', endResize, true);
    window.addEventListener('blur', () => endResize(null));
  }

  dom.viewportWrap?.addEventListener('transitionend', (e) => {
    if (!uvEditor.active || e.target !== dom.viewportWrap) return;
    if (e.propertyName === 'flex-basis' || e.propertyName === 'width' || e.propertyName === 'height') {
      resizeRenderer();
      drawUvEditorCanvas();
      _3dOverlaySig = '';
    }
  });
}

export function initUvEditorUI() {
  if (_initialized) return;
  _initialized = true;

  registerUvEditorHooks({
    openChoice: openUvModeChoice,
    exitUvEditor,
    renderOverlay: renderUvEditor3dOverlay,
    isUvActive: () => Boolean(uvEditor.active),
  });

  registerLazyPanelBinder('uv', bindUvEditorDom);
  bindUvEditorDom();
}

let _uvDomBound = false;
function bindUvEditorDom() {
  if (_uvDomBound || !dom.uvEditorPanel) return;
  _uvDomBound = true;

  bindUvSplitResizer();
  bind2dUvCanvasInteractions();

  // Modal selector de modo UV
  const closeChoiceModal = () => {
    if (dom.uvModeChoiceModal) dom.uvModeChoiceModal.hidden = true;
    _pendingChoiceMesh = null;
  };
  dom.btnUvChoiceX?.addEventListener('click', closeChoiceModal);
  dom.btnUvChoiceCancel?.addEventListener('click', closeChoiceModal);
  dom.uvModeChoiceModal?.addEventListener('click', (e) => {
    if (e.target === dom.uvModeChoiceModal) closeChoiceModal();
  });
  dom.btnUvChoiceIsland?.addEventListener('click', () => {
    const mesh = _pendingChoiceMesh;
    closeChoiceModal();
    if (mesh) enterUvEditor(mesh, 'island');
  });
  dom.btnUvChoiceTriangle?.addEventListener('click', () => {
    const mesh = _pendingChoiceMesh;
    closeChoiceModal();
    if (mesh) enterUvEditor(mesh, 'triangle');
  });

  // Modal Reubicar auto
  const closeRepackModal = () => {
    if (dom.uvRepackModal) dom.uvRepackModal.hidden = true;
  };
  dom.btnUvRepackX?.addEventListener('click', closeRepackModal);
  dom.btnUvRepackCancel?.addEventListener('click', closeRepackModal);
  dom.uvRepackModal?.addEventListener('click', (e) => {
    if (e.target === dom.uvRepackModal) closeRepackModal();
  });
  dom.btnUvRepackKeep?.addEventListener('click', () => {
    closeRepackModal();
    if (!uvEditor.session) return;
    autoRepackUvSession(uvEditor.session, { preservePaint: true });
    _3dOverlaySig = '';
    syncUvToolbarUI();
    drawUvEditorCanvas();
    updatePaintUvPreview(uvEditor.session.mesh, { force: true });
    setStatus('UVs reubicadas automáticamente conservando la pintura.');
  });
  dom.btnUvRepackFresh?.addEventListener('click', () => {
    closeRepackModal();
    if (!uvEditor.session) return;
    autoRepackUvSession(uvEditor.session, { preservePaint: false });
    _3dOverlaySig = '';
    syncUvToolbarUI();
    drawUvEditorCanvas();
    updatePaintUvPreview(uvEditor.session.mesh, { force: true });
    setStatus('UVs reubicadas automáticamente con textura nueva limpia.');
  });

  // Barra superior del editor UV
  dom.btnUvToggle3d?.addEventListener('click', () => {
    uvEditor.previewCollapsed = !uvEditor.previewCollapsed;
    if (uvEditor.previewCollapsed) uvEditor.panelCollapsed = false;
    syncUvSplitLayout();
    scheduleLayoutRefresh();
  });
  dom.btnUvTogglePanel?.addEventListener('click', () => {
    uvEditor.panelCollapsed = !uvEditor.panelCollapsed;
    if (uvEditor.panelCollapsed) uvEditor.previewCollapsed = false;
    syncUvSplitLayout();
    scheduleLayoutRefresh();
  });
  dom.btnUvRestore3d?.addEventListener('click', () => {
    uvEditor.previewCollapsed = false;
    syncUvSplitLayout();
    scheduleLayoutRefresh();
  });
  dom.btnUvRestorePanel?.addEventListener('click', () => {
    uvEditor.panelCollapsed = false;
    syncUvSplitLayout();
    scheduleLayoutRefresh();
  });
  dom.btnUvSwapSides?.addEventListener('click', () => {
    uvEditor.swapSides = !uvEditor.swapSides;
    syncUvSplitLayout();
    scheduleLayoutRefresh();
  });
  dom.btnUvDone?.addEventListener('click', () => exitUvEditor({ commit: true }));
  dom.btnUvCancel?.addEventListener('click', () => exitUvEditor({ commit: false }));

  // Subbarra herramientas 2D UV
  document.querySelectorAll('[data-uv-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      uvEditor.tool = btn.dataset.uvTool || 'move';
      syncUvToolbarUI();
    });
  });
  dom.btnUvZoomIn?.addEventListener('click', () => {
    _view.zoom = Math.min(6, _view.zoom * 1.25);
    syncUvToolbarUI();
    drawUvEditorCanvas();
  });
  dom.btnUvZoomOut?.addEventListener('click', () => {
    _view.zoom = Math.max(0.45, _view.zoom * 0.8);
    syncUvToolbarUI();
    drawUvEditorCanvas();
  });
  dom.btnUvFit?.addEventListener('click', resetUvView);
  dom.btnUvCarryPaint?.addEventListener('click', () => {
    uvEditor.carryPaint = !uvEditor.carryPaint;
    syncUvToolbarUI();
    setStatus(
      uvEditor.carryPaint
        ? 'Llevar pintura activado: mover UVs también moverá lo pintado.'
        : 'Llevar pintura desactivado: mover UVs solo cambia las coordenadas de textura.'
    );
  });
  dom.btnUvSelAll?.addEventListener('click', () => {
    if (!uvEditor.session) return;
    selectAllUvs(uvEditor.session);
    _3dOverlaySig = '';
    syncUvToolbarUI();
    drawUvEditorCanvas();
  });
  dom.btnUvSelNone?.addEventListener('click', () => {
    if (!uvEditor.session) return;
    clearUvSelection(uvEditor.session);
    _3dOverlaySig = '';
    syncUvToolbarUI();
    drawUvEditorCanvas();
  });
  dom.btnUvSelInv?.addEventListener('click', () => {
    if (!uvEditor.session) return;
    invertUvSelection(uvEditor.session);
    _3dOverlaySig = '';
    syncUvToolbarUI();
    drawUvEditorCanvas();
  });
  dom.btnUvAutoRepack?.addEventListener('click', () => {
    if (!uvEditor.session) return;
    if (dom.uvRepackModal) {
      dom.uvRepackModal.hidden = false;
    } else {
      autoRepackUvSession(uvEditor.session, { preservePaint: true });
      drawUvEditorCanvas();
    }
  });

  window.addEventListener('resize', () => {
    if (uvEditor.active) {
      drawUvEditorCanvas();
      _3dOverlaySig = '';
    }
  });
}

function showUvModeChoiceNow(mesh) {
  _pendingChoiceMesh = mesh;
  if (dom.uvModeChoiceSub) {
    const name = mesh.name || `Malla #${mesh.id ?? ''}`;
    dom.uvModeChoiceSub.textContent = `Objeto: ${name} · Elige cómo organizar y mover los UVs:`;
  }
  if (dom.uvModeChoiceModal) {
    dom.uvModeChoiceModal.hidden = false;
  } else {
    enterUvEditor(mesh, 'island');
  }
}

export function openUvModeChoice(mesh) {
  initUvEditorUI();
  if (!mesh || !mesh.geometry?.attributes?.position) {
    setStatus('Selecciona una malla válida para editar sus UVs.', true);
    return;
  }
  if (dom.uvModeChoiceModal) {
    showUvModeChoiceNow(mesh);
    return;
  }
  if (typeof document !== 'undefined' && document.getElementById('viewport-wrap')) {
    void ensureLazyPanel('uv').then(() => showUvModeChoiceNow(mesh));
    return;
  }
  enterUvEditor(mesh, 'island');
}

export function enterUvEditor(mesh, mode = 'island') {
  initUvEditorUI();
  if (!mesh) return false;
  if (uvEditor.active) {
    exitUvEditor({ commit: false, silent: true });
  }
  if (paint.painter.isStroking) paint.painter.commitStroke();

  const defaultRes = Number(dom.paintResolution?.value) || paint.painter.resolution || 512;
  const session = createUvEditSession(mesh, mode, {
    scene: viewport.scene,
    defaultRes,
  });
  if (!session) {
    setStatus('No se pudo inicializar el editor UV para este objeto.', true);
    return false;
  }

  uvEditor.active = true;
  uvEditor.mode = session.mode;
  uvEditor.mesh = mesh;
  uvEditor.session = session;
  uvEditor.previewCollapsed = false;
  uvEditor.panelCollapsed = false;

  paint.painter.setEnabled(false);
  if (viewport.gizmo) {
    viewport.gizmo.enabled = false;
    viewport.gizmo.visible = false;
  }
  if (dom.paintOverlay) {
    dom.paintOverlay.hidden = false;
  }
  dom.viewportWrap?.classList.remove('is-paint-cursor');

  selectObject(mesh);
  syncUvSplitLayout();
  syncUvToolbarUI();
  resetUvView();
  attach3dUvPicker();
  scheduleLayoutRefresh();

  const countLabel = session.mode === 'triangle'
    ? `${session.triCount} triángulos independientes listos para editar UV.`
    : `${session.islandTris.length} isla(s)/cara(s) listas para editar UV.`;
  setStatus(countLabel);
  return true;
}

export function exitUvEditor({ commit = true, silent = false } = {}) {
  if (!uvEditor.active) return false;
  flushOrCancelUvRafs();
  if (_resizerRaf && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(_resizerRaf);
    _resizerRaf = 0;
  }
  _pendingResizeCommit = false;
  getWorkspaceEl()?.classList.remove('is-resizing');
  const session = uvEditor.session;
  const mesh = session?.mesh || uvEditor.mesh;

  _detach3d?.();
  _2dDrag = null;
  _2dPointers.clear();
  _2dPinch = null;
  if (dom.uvRepackModal) dom.uvRepackModal.hidden = true;

  if (commit && session) {
    const cmd = buildUvEditHistoryCommand(session);
    if (cmd) history.push(cmd);
    if (mesh) {
      updatePaintUvPreview(mesh, { force: true });
      renderPaintManagerList();
    }
    if (!silent) {
      setStatus('UVs actualizadas y guardadas.');
    }
  } else if (session) {
    restoreUvSessionBeforeState(session);
    if (mesh) {
      updatePaintUvPreview(mesh, { force: true });
      renderPaintManagerList();
    }
    if (!silent) {
      setStatus('Edición UV cancelada; se restauró el mapa anterior.');
    }
  }

  uvEditor.active = false;
  uvEditor.mesh = null;
  uvEditor.session = null;
  uvEditor.previewCollapsed = false;
  uvEditor.panelCollapsed = false;

  syncUvSplitLayout();

  if (paint.active) {
    paint.painter.setEnabled(!viewport.isLayoutEditor);
    dom.viewportWrap?.classList.toggle('is-paint-cursor', true);
    if (dom.paintOverlay) dom.paintOverlay.hidden = false;
    syncPaintUI();
  } else if (dom.paintOverlay) {
    const ctx = dom.paintOverlay.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, dom.paintOverlay.width, dom.paintOverlay.height);
    dom.paintOverlay.hidden = true;
  }

  scheduleLayoutRefresh();
  return true;
}
