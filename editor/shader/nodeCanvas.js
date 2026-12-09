import { clientToLocalPoint } from '../../made3d.module.js';
import { syncRangeVisual } from '../ui/rangeControls.js';
import {
  SHADER_NODE_DEFS,
  SOCKET_TYPES,
  areSocketsCompatible,
  createShaderNodeInstance,
  cloneShaderGraph,
} from '../../src/modules/stylized.js';

const STAGE_MIN_ZOOM = 0.25;
const STAGE_MAX_ZOOM = 3.5;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function finiteOr(v, fallback) {
  return Number.isFinite(v) ? v : fallback;
}

function normalizeStagePoint(raw, fallbackX = 0, fallbackY = 0) {
  if (Array.isArray(raw)) {
    return {
      x: finiteOr(raw[0], fallbackX),
      y: finiteOr(raw[1], fallbackY),
    };
  }
  return {
    x: finiteOr(raw?.x, fallbackX),
    y: finiteOr(raw?.y, fallbackY),
  };
}

function makeWirePath(x1, y1, x2, y2) {
  const dx = Math.max(46, Math.abs(x2 - x1) * 0.52);
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

export function computePinchTransform({
  panX,
  panY,
  zoom,
  p1Prev,
  p2Prev,
  p1Curr,
  p2Curr,
  minZoom = 0.25,
  maxZoom = 2.2,
}) {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const safePanX = finiteOr(panX, 0);
  const safePanY = finiteOr(panY, 0);
  const aPrev = normalizeStagePoint(p1Prev);
  const bPrev = normalizeStagePoint(p2Prev);
  const aCurr = normalizeStagePoint(p1Curr);
  const bCurr = normalizeStagePoint(p2Curr);

  const prevDist = Math.hypot(bPrev.x - aPrev.x, bPrev.y - aPrev.y);
  const currDist = Math.hypot(bCurr.x - aCurr.x, bCurr.y - aCurr.y);
  const midPrevX = (aPrev.x + bPrev.x) * 0.5;
  const midPrevY = (aPrev.y + bPrev.y) * 0.5;
  const midCurrX = (aCurr.x + bCurr.x) * 0.5;
  const midCurrY = (aCurr.y + bCurr.y) * 0.5;

  if (prevDist > 4 && currDist > 4) {
    const nextZoom = clamp(safeZoom * (currDist / prevDist), minZoom, maxZoom);
    const wx = (midPrevX - safePanX) / safeZoom;
    const wy = (midPrevY - safePanY) / safeZoom;
    return {
      zoom: nextZoom,
      panX: midCurrX - wx * nextZoom,
      panY: midCurrY - wy * nextZoom,
    };
  }
  return {
    zoom: safeZoom,
    panX: safePanX + (midCurrX - midPrevX),
    panY: safePanY + (midCurrY - midPrevY),
  };
}

export class ShaderNodeCanvas {
  constructor(
    stageEl,
    {
      onChange = null,
      onLayoutChange = null,
      onSelectionChange = null,
      onViewChange = null,
      onStatus = null,
    } = {}
  ) {
    this.stageEl = stageEl;
    this.onChange = onChange;
    this.onLayoutChange = onLayoutChange;
    this.onSelectionChange = onSelectionChange;
    this.onViewChange = onViewChange;
    this.onStatus = onStatus;

    this.graph = { version: 1, nodes: [], links: [] };
    this.panX = 32;
    this.panY = 48;
    this.zoom = 0.9;
    this.selectedNodeId = null;
    this.selectedLinkId = null;
    this.pendingSocket = null; // { nodeId, socketId, dir: 'out'|'in', socketType }
    this._dragState = null;
    this._pointers = new Map();
    this._pointerMeta = new Map();
    this._pinchState = null;
    this._autoFitPending = false;
    this._resizeObserver = null;
    this._nodeEls = new Map();
    this._socketEls = new Map(); // key `${nodeId}:${dir}:${socketId}` -> HTMLElement
    this._wireHitPaths = new Map();
    this._onWindowBlur = () => this._resetPointerTracking();
    this._onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this._resetPointerTracking();
      }
    };
    this._onWindowPointerEnd = null;
    this._onWindowPointerEndBubble = null;

    this._buildDOM();
    this._bindStageEvents();
    this._observeStageResize();
  }

  _resetPointerTracking() {
    this._pointers.clear();
    this._pointerMeta.clear();
    this._pinchState = null;
    this._dragState = null;
  }

  _isInteractiveFormControl(target) {
    const tag = String(target?.tagName || '').toUpperCase();
    if (tag === 'SELECT' || tag === 'OPTION' || tag === 'TEXTAREA') return true;
    if (tag === 'INPUT') {
      const inputType = String(target?.type || '').toLowerCase();
      return inputType !== 'range';
    }
    return false;
  }

  _deleteTrackedPointer(pointerId) {
    const had = this._pointers.delete(pointerId);
    this._pointerMeta.delete(pointerId);
    if (this._pinchState && (
      pointerId === this._pinchState.id1 ||
      pointerId === this._pinchState.id2 ||
      !this._pointers.has(this._pinchState.id1) ||
      !this._pointers.has(this._pinchState.id2) ||
      this._pointers.size < 2
    )) {
      this._pinchState = null;
      this._dragState = null;
    }
    return had;
  }

  _buildDOM() {
    this.stageEl.innerHTML = '';
    this.worldEl = document.createElement('div');
    this.worldEl.className = 'sn-world';

    this.svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svgEl.setAttribute('class', 'sn-wires-svg');

    this.nodesLayerEl = document.createElement('div');
    this.nodesLayerEl.className = 'sn-nodes-layer';

    this.hintEl = document.createElement('div');
    this.hintEl.className = 'sn-connect-banner';
    this.hintEl.hidden = true;

    this.worldEl.appendChild(this.svgEl);
    this.worldEl.appendChild(this.nodesLayerEl);
    this.stageEl.appendChild(this.worldEl);
    this.stageEl.appendChild(this.hintEl);
    this._applyTransform();
  }

  _observeStageResize() {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('blur', this._onWindowBlur);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }
    if (typeof ResizeObserver !== 'undefined' && this.stageEl) {
      this._resizeObserver = new ResizeObserver(() => {
        const w = this.stageEl?.clientWidth || 0;
        const h = this.stageEl?.clientHeight || 0;
        if (w < 20 || h < 20) return;
        if (this._autoFitPending) {
          this.fitView({ keepAutoFit: true });
        } else {
          this._renderWires();
        }
      });
      this._resizeObserver.observe(this.stageEl);
    }
  }

  destroy() {
    this._resetPointerTracking();
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('blur', this._onWindowBlur);
      if (this._onWindowPointerEnd) {
        window.removeEventListener('pointerup', this._onWindowPointerEnd, { capture: true });
        window.removeEventListener('pointercancel', this._onWindowPointerEnd, { capture: true });
      }
      if (this._onWindowPointerEndBubble) {
        window.removeEventListener('pointerup', this._onWindowPointerEndBubble);
        window.removeEventListener('pointercancel', this._onWindowPointerEndBubble);
      }
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
  }

  _stagePoint(e) {
    const w = this.stageEl?.clientWidth || 1;
    const h = this.stageEl?.clientHeight || 1;
    const raw = clientToLocalPoint(this.stageEl, e, w, h);
    return normalizeStagePoint(raw, 0, 0);
  }

  _stageToWorld(pt) {
    const p = normalizeStagePoint(pt, 0, 0);
    const z = Number.isFinite(this.zoom) && this.zoom > 0 ? this.zoom : 0.9;
    const px = finiteOr(this.panX, 32);
    const py = finiteOr(this.panY, 48);
    return {
      x: (p.x - px) / z,
      y: (p.y - py) / z,
    };
  }

  _applyTransform() {
    if (!Number.isFinite(this.zoom) || this.zoom <= 0) this.zoom = 0.9;
    if (!Number.isFinite(this.panX)) this.panX = 32;
    if (!Number.isFinite(this.panY)) this.panY = 48;
    this.zoom = clamp(this.zoom, STAGE_MIN_ZOOM, STAGE_MAX_ZOOM);

    if (this.worldEl) {
      this.worldEl.style.transform = `translate(${this.panX.toFixed(1)}px, ${this.panY.toFixed(1)}px) scale(${this.zoom.toFixed(4)})`;
    }
    if (this.stageEl) {
      const bgSize = (24 * this.zoom).toFixed(2);
      this.stageEl.style.backgroundSize = `${bgSize}px ${bgSize}px`;
      this.stageEl.style.backgroundPosition = `${this.panX.toFixed(1)}px ${this.panY.toFixed(1)}px`;
    }
    this.onViewChange?.({ zoom: this.zoom, panX: this.panX, panY: this.panY });
  }

  setGraph(graph, { fit = false, preserveSelection = false } = {}) {
    this._resetPointerTracking();
    this.graph = cloneShaderGraph(graph);
    if (preserveSelection && this.selectedNodeId) {
      const stillExists = this.graph.nodes.some((n) => n.id === this.selectedNodeId);
      if (!stillExists) this.selectedNodeId = null;
    } else {
      this.selectedNodeId = null;
    }
    this.selectedLinkId = null;
    this.clearPendingSocket();
    this.render();
    if (fit) {
      this._autoFitPending = true;
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => this.fitView({ keepAutoFit: true }));
      } else {
        this.fitView({ keepAutoFit: true });
      }
    }
    this._notifySelection();
  }

  getGraph() {
    return this.graph;
  }

  zoomBy(factor, pivotPt = null) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    this._autoFitPending = false;
    const prevZoom = Number.isFinite(this.zoom) && this.zoom > 0 ? this.zoom : 0.9;
    const nextZoom = clamp(prevZoom * factor, STAGE_MIN_ZOOM, STAGE_MAX_ZOOM);
    if (Math.abs(nextZoom - prevZoom) < 1e-4) return;
    const fallbackX = (this.stageEl?.clientWidth || 400) * 0.5;
    const fallbackY = (this.stageEl?.clientHeight || 300) * 0.5;
    const pt = pivotPt ? normalizeStagePoint(pivotPt, fallbackX, fallbackY) : { x: fallbackX, y: fallbackY };
    const prevPanX = finiteOr(this.panX, 32);
    const prevPanY = finiteOr(this.panY, 48);
    const wx = (pt.x - prevPanX) / prevZoom;
    const wy = (pt.y - prevPanY) / prevZoom;
    this.zoom = nextZoom;
    this.panX = pt.x - wx * nextZoom;
    this.panY = pt.y - wy * nextZoom;
    this._applyTransform();
  }

  fitView({ keepAutoFit = false } = {}) {
    const nodes = this.graph?.nodes || [];
    const w = this.stageEl?.clientWidth || 0;
    const h = this.stageEl?.clientHeight || 0;
    if (w < 20 || h < 20) {
      this._autoFitPending = true;
      return;
    }
    if (!nodes.length) {
      this.panX = 32;
      this.panY = 48;
      this.zoom = 0.9;
      this._autoFitPending = Boolean(keepAutoFit);
      this._applyTransform();
      return;
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of nodes) {
      if (!Number.isFinite(n.x)) n.x = 120;
      if (!Number.isFinite(n.y)) n.y = 80;
      const el = this._nodeEls.get(n.id);
      const nw = el?.offsetWidth || 210;
      const nh = el?.offsetHeight || 160;
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + nw);
      maxY = Math.max(maxY, n.y + nh);
    }
    const spanW = Math.max(180, maxX - minX);
    const spanH = Math.max(140, maxY - minY);
    const pad = 42;
    const zx = (w - pad * 2) / spanW;
    const zy = (h - pad * 2) / spanH;
    this.zoom = clamp(Math.min(zx, zy, 1.0), 0.35, 1.15);
    const centerX = (minX + maxX) * 0.5;
    const centerY = (minY + maxY) * 0.5;
    this.panX = w * 0.5 - centerX * this.zoom;
    this.panY = h * 0.5 - centerY * this.zoom;
    this._autoFitPending = Boolean(keepAutoFit);
    this._applyTransform();
    this._renderWires();
  }

  addNode(type) {
    const def = SHADER_NODE_DEFS[type];
    if (!def) return null;
    if (def.singleton && this.graph.nodes.some((n) => n.type === type)) {
      this.onStatus?.(`Solo puede haber un nodo "${def.title}".`);
      return null;
    }
    const beforeGraph = cloneShaderGraph(this.graph);
    const w = this.stageEl.clientWidth || 420;
    const h = this.stageEl.clientHeight || 320;
    const centerWorld = this._stageToWorld({ x: w * 0.5, y: h * 0.45 });
    const jitter = (this.graph.nodes.length % 5) * 22;
    const node = createShaderNodeInstance(type, {
      x: Math.round(centerWorld.x - 105 + jitter),
      y: Math.round(centerWorld.y - 70 + jitter),
    });
    this.graph.nodes.push(node);
    this.selectedNodeId = node.id;
    this.selectedLinkId = null;
    this.render();
    this._notifySelection();
    this._emitChange(true, { commitHistory: true, beforeGraph, label: `Añadir ${def.title}` });
    return node;
  }

  deleteSelected() {
    if (this.selectedLinkId) {
      this.removeLink(this.selectedLinkId);
      return true;
    }
    if (!this.selectedNodeId) return false;
    return this.removeNode(this.selectedNodeId);
  }

  removeNode(nodeId) {
    const node = this.graph.nodes.find((n) => n.id === nodeId);
    if (!node) return false;
    const def = SHADER_NODE_DEFS[node.type];
    if (def?.deletable === false) {
      this.onStatus?.('El nodo Salida de Material no se puede eliminar.');
      return false;
    }
    const beforeGraph = cloneShaderGraph(this.graph);
    this.graph.nodes = this.graph.nodes.filter((n) => n.id !== nodeId);
    this.graph.links = this.graph.links.filter((l) => l.fromNode !== nodeId && l.toNode !== nodeId);
    if (this.selectedNodeId === nodeId) this.selectedNodeId = null;
    if (this.pendingSocket?.nodeId === nodeId) this.clearPendingSocket();
    this.render();
    this._notifySelection();
    this._emitChange(true, { commitHistory: true, beforeGraph, label: `Eliminar ${def?.title || 'nodo'}` });
    return true;
  }

  removeLink(linkId) {
    const before = this.graph.links.length;
    const beforeGraph = cloneShaderGraph(this.graph);
    this.graph.links = this.graph.links.filter((l) => l.id !== linkId);
    if (this.selectedLinkId === linkId) this.selectedLinkId = null;
    if (this.graph.links.length !== before) {
      this.render();
      this._notifySelection();
      this._emitChange(true, { commitHistory: true, beforeGraph, label: 'Quitar cable' });
    }
  }

  connectSockets(fromNodeId, fromSocketId, toNodeId, toSocketId) {
    if (!fromNodeId || !toNodeId || fromNodeId === toNodeId) return false;
    const srcNode = this.graph.nodes.find((n) => n.id === fromNodeId);
    const dstNode = this.graph.nodes.find((n) => n.id === toNodeId);
    const srcDef = srcNode ? SHADER_NODE_DEFS[srcNode.type] : null;
    const dstDef = dstNode ? SHADER_NODE_DEFS[dstNode.type] : null;
    const srcSock = srcDef?.outputs.find((o) => o.id === fromSocketId);
    const dstSock = dstDef?.inputs.find((i) => i.id === toSocketId);
    if (!srcSock || !dstSock) return false;
    if (!areSocketsCompatible(srcSock.type, dstSock.type)) {
      this.onStatus?.(`No se puede conectar "${srcSock.type}" con "${dstSock.type}".`);
      return false;
    }
    const beforeGraph = cloneShaderGraph(this.graph);
    // Single incoming link per input socket (Blender behavior)
    this.graph.links = this.graph.links.filter(
      (l) => !(l.toNode === toNodeId && l.toSocket === toSocketId)
    );
    this.graph.links.push({
      id: `l_${Math.random().toString(36).slice(2, 9)}`,
      fromNode: fromNodeId,
      fromSocket: fromSocketId,
      toNode: toNodeId,
      toSocket: toSocketId,
    });
    this.clearPendingSocket();
    this.render();
    this._emitChange(true, { commitHistory: true, beforeGraph, label: 'Conectar nodos' });
    return true;
  }

  clearPendingSocket() {
    this.pendingSocket = null;
    if (this.hintEl) {
      this.hintEl.hidden = true;
      this.hintEl.textContent = '';
    }
    for (const el of this._socketEls.values()) {
      el.classList.remove('is-pending', 'is-compatible');
    }
  }

  _setPendingSocket(info) {
    this.pendingSocket = info;
    if (!info) {
      this.clearPendingSocket();
      return;
    }
    for (const [key, el] of this._socketEls.entries()) {
      el.classList.remove('is-pending', 'is-compatible');
      const [nId, dir, sId] = key.split(':');
      if (nId === info.nodeId && dir === info.dir && sId === info.socketId) {
        el.classList.add('is-pending');
      } else if (dir !== info.dir && nId !== info.nodeId) {
        const sType = el.dataset.socketType;
        if (areSocketsCompatible(info.socketType, sType)) {
          el.classList.add('is-compatible');
        }
      }
    }
    if (this.hintEl) {
      this.hintEl.hidden = false;
      this.hintEl.textContent = info.dir === 'out'
        ? 'Toca una entrada compatible para conectar (toca el fondo para cancelar)'
        : 'Toca una salida compatible para conectar (toca el fondo para cancelar)';
    }
  }

  _notifySelection() {
    const selNode = this.selectedNodeId
      ? this.graph.nodes.find((n) => n.id === this.selectedNodeId) || null
      : null;
    const def = selNode ? SHADER_NODE_DEFS[selNode.type] : null;
    this.onSelectionChange?.({
      node: selNode,
      deletableNode: Boolean(selNode && def?.deletable !== false),
      linkId: this.selectedLinkId,
    });
  }

  _emitChange(structural = true, { commitHistory = false, beforeGraph = null, label = '' } = {}) {
    this.onChange?.({ graph: this.graph, structural, commitHistory, beforeGraph, label });
  }

  _createGestureRecorder(label = 'Ajustar parámetro') {
    let pendingBefore = null;
    return {
      capture: () => {
        if (!pendingBefore) {
          pendingBefore = cloneShaderGraph(this.graph);
        }
      },
      commit: (structural = false) => {
        if (!pendingBefore) return;
        const snap = pendingBefore;
        pendingBefore = null;
        this._emitChange(structural, { commitHistory: true, beforeGraph: snap, label });
      },
      discard: () => {
        pendingBefore = null;
      },
    };
  }

  render() {
    this._dragState = null;
    this._nodeEls.clear();
    this._socketEls.clear();
    this.nodesLayerEl.innerHTML = '';

    for (const [id, meta] of Array.from(this._pointerMeta.entries())) {
      if (meta?.target && meta.target.isConnected === false) {
        this._deleteTrackedPointer(id);
      }
    }

    const incomingSet = new Set(
      (this.graph.links || []).map((l) => `${l.toNode}:${l.toSocket}`)
    );

    for (const node of this.graph.nodes) {
      const def = SHADER_NODE_DEFS[node.type];
      if (!def) continue;
      if (!Number.isFinite(node.x)) node.x = 120;
      if (!Number.isFinite(node.y)) node.y = 80;
      const card = document.createElement('div');
      card.className = 'sn-node';
      if (this.selectedNodeId === node.id) card.classList.add('is-selected');
      card.dataset.nodeId = node.id;
      card.style.left = `${Math.round(node.x)}px`;
      card.style.top = `${Math.round(node.y)}px`;

      const head = document.createElement('div');
      head.className = 'sn-node-head';
      head.style.setProperty('--sn-head-bg', def.headerColor || '#334155');
      const titleSpan = document.createElement('span');
      titleSpan.className = 'sn-node-title';
      titleSpan.textContent = def.title;
      head.appendChild(titleSpan);

      if (def.deletable !== false) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'sn-node-del';
        delBtn.title = 'Eliminar nodo';
        delBtn.textContent = '×';
        delBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.removeNode(node.id);
        });
        head.appendChild(delBtn);
      }

      head.addEventListener('pointerdown', (e) => this._startNodeDrag(e, node, card));
      card.appendChild(head);

      const body = document.createElement('div');
      body.className = 'sn-node-body';

      // Outputs first (Blender convention)
      for (const outSock of def.outputs || []) {
        const row = document.createElement('div');
        row.className = 'sn-row is-out';
        const lbl = document.createElement('span');
        lbl.className = 'sn-socket-label';
        lbl.textContent = outSock.name;
        const dot = this._createSocketDot(node.id, 'out', outSock);
        row.appendChild(lbl);
        row.appendChild(dot);
        body.appendChild(row);
      }

      // Node params (selects, color_const, value, vector_const, color_ramp)
      for (const p of def.params || []) {
        body.appendChild(this._createParamRow(node, p));
      }

      // Inputs
      for (const inSock of def.inputs || []) {
        const isConnected = incomingSet.has(`${node.id}:${inSock.id}`);
        const row = document.createElement('div');
        row.className = 'sn-row is-in';
        if (isConnected) row.classList.add('is-connected');
        const dot = this._createSocketDot(node.id, 'in', inSock, isConnected);
        row.appendChild(dot);

        const content = document.createElement('div');
        content.className = 'sn-in-content';
        const lblRow = document.createElement('div');
        lblRow.className = 'sn-in-label-row';
        const lbl = document.createElement('span');
        lbl.className = 'sn-socket-label';
        lbl.textContent = inSock.name;
        lblRow.appendChild(lbl);

        if (isConnected) {
          const unlinkBtn = document.createElement('button');
          unlinkBtn.type = 'button';
          unlinkBtn.className = 'sn-unlink-btn';
          unlinkBtn.title = 'Desconectar entrada';
          unlinkBtn.textContent = '✕';
          unlinkBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
          unlinkBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const link = this.graph.links.find((l) => l.toNode === node.id && l.toSocket === inSock.id);
            if (link) this.removeLink(link.id);
          });
          lblRow.appendChild(unlinkBtn);
        }
        content.appendChild(lblRow);

        if (!isConnected && !inSock.hideInline) {
          const ctrl = this._createInputControl(node, inSock);
          if (ctrl) content.appendChild(ctrl);
        }
        row.appendChild(content);
        body.appendChild(row);
      }

      card.appendChild(body);
      card.addEventListener('pointerdown', () => {
        if (this.selectedNodeId !== node.id || this.selectedLinkId) {
          this.selectedNodeId = node.id;
          this.selectedLinkId = null;
          this._syncSelectedStyles();
          this._notifySelection();
        }
      });

      this.nodesLayerEl.appendChild(card);
      this._nodeEls.set(node.id, card);
    }

    if (this.pendingSocket) {
      this._setPendingSocket(this.pendingSocket);
    }

    requestAnimationFrame(() => this._renderWires());
  }

  _syncSelectedStyles() {
    for (const [id, el] of this._nodeEls.entries()) {
      el.classList.toggle('is-selected', id === this.selectedNodeId);
    }
    this._renderWires();
  }

  _createSocketDot(nodeId, dir, sockDef, isConnected = false) {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = `sn-socket is-${dir}`;
    if (isConnected) dot.classList.add('is-connected');
    dot.dataset.nodeId = nodeId;
    dot.dataset.socketDir = dir;
    dot.dataset.socketId = sockDef.id;
    dot.dataset.socketType = sockDef.type;
    dot.title = `${sockDef.name} (${SOCKET_TYPES[sockDef.type]?.label || sockDef.type})`;
    dot.style.setProperty('--sock-col', SOCKET_TYPES[sockDef.type]?.color || '#94a3b8');

    dot.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this._startSocketInteraction(e, nodeId, dir, sockDef);
    });

    this._socketEls.set(`${nodeId}:${dir}:${sockDef.id}`, dot);
    return dot;
  }

  _createParamRow(node, p) {
    const wrap = document.createElement('div');
    wrap.className = 'sn-param-row';
    wrap.addEventListener('pointerdown', (e) => e.stopPropagation());

    if (p.type === 'select') {
      const lbl = document.createElement('span');
      lbl.className = 'sn-param-label';
      lbl.textContent = p.name;
      const sel = document.createElement('select');
      sel.className = 'sn-select';
      const cur = node.params?.[p.id] ?? p.default;
      for (const optDef of p.options || []) {
        const opt = document.createElement('option');
        opt.value = optDef.value;
        opt.textContent = optDef.label;
        opt.selected = optDef.value === cur;
        sel.appendChild(opt);
      }
      sel.addEventListener('change', () => {
        const beforeGraph = cloneShaderGraph(this.graph);
        node.params[p.id] = sel.value;
        this._emitChange(true, { commitHistory: true, beforeGraph, label: `Cambiar ${p.name}` });
      });
      wrap.appendChild(lbl);
      wrap.appendChild(sel);
      return wrap;
    }

    if (p.type === 'color') {
      const lbl = document.createElement('span');
      lbl.className = 'sn-param-label';
      lbl.textContent = p.name;
      const col = document.createElement('input');
      col.type = 'color';
      col.className = 'sn-color-input';
      col.value = node.params?.[p.id] || p.default || '#ffffff';
      const hist = this._createGestureRecorder(`Color ${p.name}`);
      col.addEventListener('pointerdown', hist.capture);
      col.addEventListener('focus', hist.capture);
      col.addEventListener('input', () => {
        hist.capture();
        node.params[p.id] = col.value;
        this._emitChange(false);
      });
      col.addEventListener('change', () => hist.commit(false));
      col.addEventListener('blur', () => hist.commit(false));
      wrap.appendChild(lbl);
      wrap.appendChild(col);
      return wrap;
    }

    if (p.type === 'float') {
      return this._createNumberSlider(
        p.name,
        node.params?.[p.id] ?? p.default ?? 0,
        p.min ?? -20,
        p.max ?? 20,
        p.step ?? 0.05,
        (val) => {
          node.params[p.id] = val;
          this._emitChange(false);
        }
      );
    }

    if (p.type === 'color_ramp') {
      return this._createColorRampWidget(node, p);
    }

    return wrap;
  }

  _createInputControl(node, inSock) {
    const val = node.inputValues?.[inSock.id] ?? inSock.default;
    if (inSock.type === 'color') {
      const row = document.createElement('div');
      row.className = 'sn-inline-color';
      row.addEventListener('pointerdown', (e) => e.stopPropagation());
      const inp = document.createElement('input');
      inp.type = 'color';
      inp.className = 'sn-color-input';
      inp.value = typeof val === 'string' ? val : '#ffffff';
      const hist = this._createGestureRecorder(`Color ${inSock.name}`);
      inp.addEventListener('pointerdown', hist.capture);
      inp.addEventListener('focus', hist.capture);
      inp.addEventListener('input', () => {
        hist.capture();
        node.inputValues[inSock.id] = inp.value;
        this._emitChange(false);
      });
      inp.addEventListener('change', () => hist.commit(false));
      inp.addEventListener('blur', () => hist.commit(false));
      row.appendChild(inp);
      return row;
    }

    if (inSock.type === 'float') {
      return this._createNumberSlider(
        null,
        val ?? 0,
        inSock.min ?? 0,
        inSock.max ?? 1,
        inSock.step ?? 0.01,
        (next) => {
          node.inputValues[inSock.id] = next;
          this._emitChange(false);
        },
        `Ajustar ${inSock.name}`
      );
    }

    if (inSock.type === 'vector') {
      const arr = Array.isArray(val) ? [...val] : [0, 0, 0];
      const grid = document.createElement('div');
      grid.className = 'sn-vec-grid';
      grid.addEventListener('pointerdown', (e) => e.stopPropagation());
      const hist = this._createGestureRecorder(`Vector ${inSock.name}`);
      ['X', 'Y', 'Z'].forEach((axis, idx) => {
        const cell = document.createElement('label');
        cell.className = 'sn-vec-cell';
        const tag = document.createElement('span');
        tag.textContent = axis;
        const num = document.createElement('input');
        num.type = 'number';
        num.step = '0.05';
        num.value = String(Number(arr[idx] ?? 0));
        num.addEventListener('focus', hist.capture);
        num.addEventListener('input', () => {
          const v = Number(num.value);
          if (!Number.isFinite(v)) return;
          hist.capture();
          if (!Array.isArray(node.inputValues[inSock.id])) node.inputValues[inSock.id] = [...arr];
          node.inputValues[inSock.id][idx] = v;
          this._emitChange(false);
        });
        num.addEventListener('change', () => hist.commit(false));
        num.addEventListener('blur', () => hist.commit(false));
        cell.appendChild(tag);
        cell.appendChild(num);
        grid.appendChild(cell);
      });
      return grid;
    }

    return null;
  }

  _createNumberSlider(label, initialVal, min, max, step, onInput, histLabel = null) {
    const wrap = document.createElement('div');
    wrap.className = 'sn-slider-wrap';
    wrap.addEventListener('pointerdown', (e) => e.stopPropagation());

    const top = document.createElement('div');
    top.className = 'sn-slider-top';
    if (label) {
      const lbl = document.createElement('span');
      lbl.className = 'sn-param-label';
      lbl.textContent = label;
      top.appendChild(lbl);
    }
    const num = document.createElement('input');
    num.type = 'number';
    num.className = 'sn-num-input';
    num.step = String(step);
    num.value = String(Number(initialVal ?? 0));

    const rng = document.createElement('input');
    rng.type = 'range';
    rng.className = 'sn-range-input';
    rng.min = String(min);
    rng.max = String(max);
    rng.step = String(step);
    rng.value = String(clamp(Number(initialVal ?? 0), min, max));
    syncRangeVisual(rng);

    const hist = this._createGestureRecorder(histLabel || (label ? `Ajustar ${label}` : 'Ajustar valor'));
    const bindCommit = (el) => {
      el.addEventListener('pointerdown', hist.capture);
      el.addEventListener('focus', hist.capture);
      el.addEventListener('change', () => hist.commit(false));
      el.addEventListener('blur', () => hist.commit(false));
    };
    bindCommit(rng);
    bindCommit(num);

    rng.addEventListener('input', () => {
      hist.capture();
      const v = Number(rng.value);
      num.value = String(v);
      syncRangeVisual(rng);
      onInput(v);
    });
    num.addEventListener('input', () => {
      const v = Number(num.value);
      if (!Number.isFinite(v)) return;
      hist.capture();
      rng.value = String(clamp(v, min, max));
      syncRangeVisual(rng);
      onInput(v);
    });

    if (label) {
      top.appendChild(num);
      wrap.appendChild(top);
      wrap.appendChild(rng);
    } else {
      wrap.classList.add('is-compact');
      wrap.appendChild(rng);
      wrap.appendChild(num);
    }
    return wrap;
  }

  _createColorRampWidget(node, p) {
    const wrap = document.createElement('div');
    wrap.className = 'sn-ramp-wrap';
    wrap.addEventListener('pointerdown', (e) => e.stopPropagation());

    if (!Array.isArray(node.params.stops) || !node.params.stops.length) {
      node.params.stops = p.default.map((s) => ({ pos: s.pos, color: s.color }));
    }
    const stops = node.params.stops;
    let activeIdx = clamp(node._activeStopIdx ?? 0, 0, stops.length - 1);

    const preview = document.createElement('div');
    preview.className = 'sn-ramp-bar';

    const updateGradient = () => {
      const sorted = [...stops].sort((a, b) => a.pos - b.pos);
      if (node.params.interpolation === 'constant') {
        const parts = [];
        for (let i = 0; i < sorted.length; i++) {
          const p0 = (clamp(sorted[i].pos, 0, 1) * 100).toFixed(1);
          const p1 = i + 1 < sorted.length ? (clamp(sorted[i + 1].pos, 0, 1) * 100).toFixed(1) : '100.0';
          parts.push(`${sorted[i].color} ${p0}% ${p1}%`);
        }
        preview.style.background = `linear-gradient(90deg, ${parts.join(', ')})`;
      } else {
        const parts = sorted.map((s) => `${s.color} ${(clamp(s.pos, 0, 1) * 100).toFixed(1)}%`);
        preview.style.background = `linear-gradient(90deg, ${parts.join(', ')})`;
      }
    };
    updateGradient();
    wrap.appendChild(preview);

    const stopsRow = document.createElement('div');
    stopsRow.className = 'sn-ramp-stops';

    const editorRow = document.createElement('div');
    editorRow.className = 'sn-ramp-editor';

    const renderStopsUI = () => {
      stopsRow.innerHTML = '';
      editorRow.innerHTML = '';
      stops.forEach((st, idx) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'sn-ramp-chip';
        if (idx === activeIdx) chip.classList.add('is-active');
        chip.style.background = st.color;
        chip.title = `Parada ${idx + 1}: ${Math.round((st.pos ?? 0) * 100)}%`;
        chip.addEventListener('click', () => {
          activeIdx = idx;
          node._activeStopIdx = idx;
          renderStopsUI();
        });
        stopsRow.appendChild(chip);
      });

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'sn-ramp-mini-btn';
      addBtn.textContent = '+';
      addBtn.title = 'Añadir color';
      addBtn.addEventListener('click', () => {
        if (stops.length >= 6) {
          this.onStatus?.('Máximo 6 colores por Rampa.');
          return;
        }
        const beforeGraph = cloneShaderGraph(this.graph);
        stops.push({ pos: 0.5, color: '#ffffff' });
        activeIdx = stops.length - 1;
        node._activeStopIdx = activeIdx;
        updateGradient();
        renderStopsUI();
        this._emitChange(true, { commitHistory: true, beforeGraph, label: 'Añadir parada Rampa' });
      });
      stopsRow.appendChild(addBtn);

      if (stops.length > 2) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'sn-ramp-mini-btn is-danger';
        delBtn.textContent = '−';
        delBtn.title = 'Quitar color activo';
        delBtn.addEventListener('click', () => {
          const beforeGraph = cloneShaderGraph(this.graph);
          stops.splice(activeIdx, 1);
          activeIdx = clamp(activeIdx, 0, stops.length - 1);
          node._activeStopIdx = activeIdx;
          updateGradient();
          renderStopsUI();
          this._emitChange(true, { commitHistory: true, beforeGraph, label: 'Quitar parada Rampa' });
        });
        stopsRow.appendChild(delBtn);
      }

      const cur = stops[activeIdx];
      if (cur) {
        const histCol = this._createGestureRecorder('Color Rampa');
        const colInp = document.createElement('input');
        colInp.type = 'color';
        colInp.className = 'sn-color-input';
        colInp.value = cur.color || '#ffffff';
        colInp.addEventListener('pointerdown', histCol.capture);
        colInp.addEventListener('focus', histCol.capture);
        colInp.addEventListener('input', () => {
          histCol.capture();
          cur.color = colInp.value;
          updateGradient();
          const chip = stopsRow.children[activeIdx];
          if (chip) chip.style.background = cur.color;
          this._emitChange(false);
        });
        colInp.addEventListener('change', () => histCol.commit(false));
        colInp.addEventListener('blur', () => histCol.commit(false));

        const histPos = this._createGestureRecorder('Posición Rampa');
        const posRng = document.createElement('input');
        posRng.type = 'range';
        posRng.className = 'sn-range-input';
        posRng.min = '0';
        posRng.max = '1';
        posRng.step = '0.01';
        posRng.value = String(clamp(Number(cur.pos ?? 0), 0, 1));
        syncRangeVisual(posRng);
        posRng.addEventListener('pointerdown', histPos.capture);
        posRng.addEventListener('focus', histPos.capture);
        posRng.addEventListener('input', () => {
          histPos.capture();
          cur.pos = Number(posRng.value);
          syncRangeVisual(posRng);
          updateGradient();
          this._emitChange(false);
        });
        posRng.addEventListener('change', () => histPos.commit(false));
        posRng.addEventListener('blur', () => histPos.commit(false));

        editorRow.appendChild(colInp);
        editorRow.appendChild(posRng);
      }
    };

    renderStopsUI();
    wrap.appendChild(stopsRow);
    wrap.appendChild(editorRow);
    return wrap;
  }

  _getSocketWorldCenter(nodeId, dir, socketId) {
    const dot = this._socketEls.get(`${nodeId}:${dir}:${socketId}`);
    const card = this._nodeEls.get(nodeId);
    if (!dot || !card) return null;

    let x = dot.offsetWidth * 0.5;
    let y = dot.offsetHeight * 0.5;
    let cur = dot;
    while (cur && cur !== card) {
      x += cur.offsetLeft;
      y += cur.offsetTop;
      cur = cur.offsetParent;
    }
    const node = this.graph.nodes.find((n) => n.id === nodeId);
    return {
      x: (node ? node.x : card.offsetLeft) + x,
      y: (node ? node.y : card.offsetTop) + y,
    };
  }

  _renderWires(tempWire = null) {
    if (!this.svgEl) return;
    this.svgEl.innerHTML = '';
    this._wireHitPaths.clear();

    for (const link of this.graph.links || []) {
      const p1 = this._getSocketWorldCenter(link.fromNode, 'out', link.fromSocket);
      const p2 = this._getSocketWorldCenter(link.toNode, 'in', link.toSocket);
      if (!p1 || !p2) continue;
      const srcNode = this.graph.nodes.find((n) => n.id === link.fromNode);
      const srcDef = srcNode ? SHADER_NODE_DEFS[srcNode.type] : null;
      const srcSock = srcDef?.outputs.find((o) => o.id === link.fromSocket);
      const stroke = SOCKET_TYPES[srcSock?.type]?.color || '#94a3b8';
      const d = makeWirePath(p1.x, p1.y, p2.x, p2.y);

      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('class', this.selectedLinkId === link.id ? 'sn-wire is-selected' : 'sn-wire');

      const visiblePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      visiblePath.setAttribute('d', d);
      visiblePath.setAttribute('class', 'sn-wire-line');
      visiblePath.setAttribute('stroke', this.selectedLinkId === link.id ? '#ffffff' : stroke);

      const hitPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      hitPath.setAttribute('d', d);
      hitPath.setAttribute('class', 'sn-wire-hit');
      hitPath.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (this.selectedLinkId === link.id) {
          this.removeLink(link.id);
        } else {
          this.selectedLinkId = link.id;
          this.selectedNodeId = null;
          this._syncSelectedStyles();
          this._notifySelection();
        }
      });

      g.appendChild(visiblePath);
      g.appendChild(hitPath);
      this.svgEl.appendChild(g);
      this._wireHitPaths.set(link.id, hitPath);
    }

    if (tempWire) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', makeWirePath(tempWire.x1, tempWire.y1, tempWire.x2, tempWire.y2));
      path.setAttribute('class', 'sn-wire-preview');
      path.setAttribute('stroke', tempWire.color || '#f59e0b');
      this.svgEl.appendChild(path);
    }
  }

  _startNodeDrag(e, node, card) {
    if (e.button && e.button !== 0) return;
    if (this._pinchState || this._pointers.size >= 2) return;
    this._autoFitPending = false;
    e.stopPropagation();
    this.selectedNodeId = node.id;
    this.selectedLinkId = null;
    this._syncSelectedStyles();
    this._notifySelection();

    const startPt = this._stagePoint(e);
    this._dragState = {
      kind: 'node',
      pointerId: e.pointerId,
      node,
      card,
      startX: startPt.x,
      startY: startPt.y,
      origX: finiteOr(node.x, 120),
      origY: finiteOr(node.y, 80),
      beforeGraph: cloneShaderGraph(this.graph),
      moved: false,
    };
    try { this.stageEl.setPointerCapture(e.pointerId); } catch (_) {}
  }

  _startSocketInteraction(e, nodeId, dir, sockDef) {
    if (this._pinchState || this._pointers.size >= 2) return;
    const pt = this._stagePoint(e);
    const wpt = this._stageToWorld(pt);
    const center = this._getSocketWorldCenter(nodeId, dir, sockDef.id) || wpt;

    // If tapping a second socket when pending exists, complete connection immediately!
    if (this.pendingSocket) {
      const p = this.pendingSocket;
      if (p.nodeId === nodeId && p.dir === dir && p.socketId === sockDef.id) {
        this.clearPendingSocket();
        return;
      }
      if (p.dir !== dir) {
        const ok = dir === 'in'
          ? this.connectSockets(p.nodeId, p.socketId, nodeId, sockDef.id)
          : this.connectSockets(nodeId, sockDef.id, p.nodeId, p.socketId);
        if (ok) return;
      }
    }

    this._dragState = {
      kind: 'wire',
      pointerId: e.pointerId,
      nodeId,
      dir,
      socketId: sockDef.id,
      socketType: sockDef.type,
      startPt: pt,
      anchor: center,
      curWorld: wpt,
      dragged: false,
    };
    try { this.stageEl.setPointerCapture(e.pointerId); } catch (_) {}
  }

  _findSocketUnderPointer(e) {
    // Hit-test geometrically in world coordinates using socket centers (reliable even under CSS 90° transform!)
    const pt = this._stagePoint(e);
    const wpt = this._stageToWorld(pt);
    let best = null;
    const baseRadius = e?.pointerType === 'touch' ? 36 : 26;
    let bestDist = baseRadius / Math.max(this.zoom, 0.4);
    for (const [key, dot] of this._socketEls.entries()) {
      const [nodeId, dir, socketId] = key.split(':');
      const c = this._getSocketWorldCenter(nodeId, dir, socketId);
      if (!c) continue;
      const d = Math.hypot(c.x - wpt.x, c.y - wpt.y);
      if (d <= bestDist) {
        bestDist = d;
        best = { nodeId, dir, socketId, socketType: dot.dataset.socketType };
      }
    }
    return best;
  }

  _cancelSingleDragForPinch() {
    const st = this._dragState;
    this._dragState = null;
    if (!st) return;
    try { this.stageEl.releasePointerCapture(st.pointerId); } catch (_) {}
    if (st.kind === 'node') {
      st.node.x = st.origX;
      st.node.y = st.origY;
      if (st.card) {
        st.card.style.left = `${st.origX}px`;
        st.card.style.top = `${st.origY}px`;
      }
      this._renderWires();
    } else if (st.kind === 'wire') {
      this._renderWires();
    }
    this.clearPendingSocket();
  }

  _bindStageEvents() {
    // Multi-touch pinch-to-zoom + two-finger pan in capture phase so it works even over node cards and controls
    this.stageEl.addEventListener('pointerdown', (e) => {
      const pid = e.pointerId;
      const pType = e.pointerType || 'unknown';
      if (pType === 'mouse' && e.button && e.button !== 0) return;
      if (this._isInteractiveFormControl(e.target)) return;

      if (pType === 'mouse' && (e.buttons === undefined || (e.buttons & ~1) === 0)) {
        for (const [id, meta] of this._pointerMeta) {
          if (id !== pid && meta.type === 'mouse') {
            this._pointers.delete(id);
            this._pointerMeta.delete(id);
          }
        }
      } else if (pType === 'touch' && e.isPrimary === true) {
        for (const [id, meta] of this._pointerMeta) {
          if (id !== pid && meta.type === 'touch') {
            this._pointers.delete(id);
            this._pointerMeta.delete(id);
          }
        }
      }

      if (this._pinchState && (
        !this._pointers.has(this._pinchState.id1) ||
        !this._pointers.has(this._pinchState.id2) ||
        this._pointers.size < 2
      )) {
        this._pinchState = null;
      }

      this._pointers.set(pid, this._stagePoint(e));
      this._pointerMeta.set(pid, { type: pType, target: e.target || null });
      if (this._pointers.size >= 2 && !this._pinchState) {
        this._autoFitPending = false;
        this._cancelSingleDragForPinch();
        if (typeof document !== 'undefined' && document.activeElement && this.stageEl.contains(document.activeElement)) {
          document.activeElement.blur?.();
        }
        const entries = Array.from(this._pointers.entries());
        this._pinchState = {
          id1: entries[0][0],
          id2: entries[1][0],
          prev1: { ...entries[0][1] },
          prev2: { ...entries[1][1] },
        };
        e.stopPropagation();
      }
    }, { capture: true });

    const endPinchPointer = (e) => {
      this._deleteTrackedPointer(e.pointerId);
    };

    this.stageEl.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' && e.buttons === 0 && this._pointers.has(e.pointerId)) {
        endPinchPointer(e);
        if (this._dragState?.pointerId === e.pointerId) this._dragState = null;
        return;
      }
      if (this._pointers.has(e.pointerId)) {
        this._pointers.set(e.pointerId, this._stagePoint(e));
      }
      if (!this._pinchState) return;
      const p1Curr = this._pointers.get(this._pinchState.id1);
      const p2Curr = this._pointers.get(this._pinchState.id2);
      if (!p1Curr || !p2Curr || this._pointers.size < 2) {
        this._pinchState = null;
        return;
      }
      this._autoFitPending = false;
      e.preventDefault();
      e.stopPropagation();
      const next = computePinchTransform({
        panX: this.panX,
        panY: this.panY,
        zoom: this.zoom,
        p1Prev: this._pinchState.prev1,
        p2Prev: this._pinchState.prev2,
        p1Curr,
        p2Curr,
        minZoom: STAGE_MIN_ZOOM,
        maxZoom: STAGE_MAX_ZOOM,
      });
      if (Number.isFinite(next.zoom) && Number.isFinite(next.panX) && Number.isFinite(next.panY)) {
        this.zoom = next.zoom;
        this.panX = next.panX;
        this.panY = next.panY;
        this._applyTransform();
      }
      this._pinchState.prev1 = { ...p1Curr };
      this._pinchState.prev2 = { ...p2Curr };
    }, { capture: true });

    this.stageEl.addEventListener('pointerup', endPinchPointer, { capture: true });
    this.stageEl.addEventListener('pointercancel', endPinchPointer, { capture: true });
    this.stageEl.addEventListener('lostpointercapture', endPinchPointer);

    this.stageEl.addEventListener('pointerdown', (e) => {
      if (e.button && e.button !== 0) return;
      if (this._pinchState || this._pointers.size >= 2) return;
      if (e.target !== this.stageEl && e.target !== this.worldEl && e.target !== this.svgEl && e.target !== this.nodesLayerEl) {
        return;
      }
      this._autoFitPending = false;
      this.clearPendingSocket();
      this.selectedNodeId = null;
      this.selectedLinkId = null;
      this._syncSelectedStyles();
      this._notifySelection();

      const pt = this._stagePoint(e);
      this._dragState = {
        kind: 'pan',
        pointerId: e.pointerId,
        startX: pt.x,
        startY: pt.y,
        origPanX: finiteOr(this.panX, 32),
        origPanY: finiteOr(this.panY, 48),
      };
      try { this.stageEl.setPointerCapture(e.pointerId); } catch (_) {}
    });

    this.stageEl.addEventListener('pointermove', (e) => {
      if (this._pinchState || this._pointers.size >= 2) return;
      const st = this._dragState;
      if (!st || st.pointerId !== e.pointerId) return;
      if (e.pointerType === 'mouse' && e.buttons === 0) {
        endDrag(e);
        return;
      }
      const pt = this._stagePoint(e);
      if (st.kind === 'pan') {
        const nextPanX = st.origPanX + (pt.x - st.startX);
        const nextPanY = st.origPanY + (pt.y - st.startY);
        if (Number.isFinite(nextPanX) && Number.isFinite(nextPanY)) {
          this.panX = nextPanX;
          this.panY = nextPanY;
          this._applyTransform();
        }
      } else if (st.kind === 'node') {
        const z = Number.isFinite(this.zoom) && this.zoom > 0 ? this.zoom : 0.9;
        const dx = (pt.x - st.startX) / z;
        const dy = (pt.y - st.startY) / z;
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
        if (Math.hypot(dx, dy) > 2) st.moved = true;
        st.node.x = Math.round(st.origX + dx);
        st.node.y = Math.round(st.origY + dy);
        st.card.style.left = `${st.node.x}px`;
        st.card.style.top = `${st.node.y}px`;
        this._renderWires();
      } else if (st.kind === 'wire') {
        if (Math.hypot(pt.x - st.startPt.x, pt.y - st.startPt.y) > 8) {
          st.dragged = true;
        }
        st.curWorld = this._stageToWorld(pt);
        const color = SOCKET_TYPES[st.socketType]?.color || '#f59e0b';
        this._renderWires(
          st.dir === 'out'
            ? { x1: st.anchor.x, y1: st.anchor.y, x2: st.curWorld.x, y2: st.curWorld.y, color }
            : { x1: st.curWorld.x, y1: st.curWorld.y, x2: st.anchor.x, y2: st.anchor.y, color }
        );
      }
    });

    const endDrag = (e) => {
      const st = this._dragState;
      if (!st || st.pointerId !== e.pointerId) return;
      this._dragState = null;
      try { this.stageEl.releasePointerCapture(e.pointerId); } catch (_) {}

      if (st.kind === 'node' && st.moved) {
        this.onLayoutChange?.(this.graph, {
          commitHistory: true,
          beforeGraph: st.beforeGraph,
          label: 'Mover nodo',
        });
      } else if (st.kind === 'wire') {
        this._renderWires();
        if (st.dragged) {
          const target = this._findSocketUnderPointer(e);
          if (target && target.dir !== st.dir && target.nodeId !== st.nodeId) {
            if (st.dir === 'out') {
              this.connectSockets(st.nodeId, st.socketId, target.nodeId, target.socketId);
            } else {
              this.connectSockets(target.nodeId, target.socketId, st.nodeId, st.socketId);
            }
          }
        } else {
          // Mobile-friendly tap-to-connect fallback!
          this._setPendingSocket({
            nodeId: st.nodeId,
            dir: st.dir,
            socketId: st.socketId,
            socketType: st.socketType,
          });
        }
      }
    };

    this.stageEl.addEventListener('pointerup', endDrag);
    this.stageEl.addEventListener('pointercancel', endDrag);

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      this._onWindowPointerEnd = (e) => {
        const insideStage =
          e.target &&
          typeof this.stageEl?.contains === 'function' &&
          this.stageEl.contains(e.target);
        if (!insideStage) {
          endPinchPointer(e);
          endDrag(e);
        }
      };
      this._onWindowPointerEndBubble = (e) => {
        if (this._pointers.has(e.pointerId)) {
          endPinchPointer(e);
        }
        if (this._dragState?.pointerId === e.pointerId) {
          endDrag(e);
        }
      };
      window.addEventListener('pointerup', this._onWindowPointerEnd, { capture: true });
      window.addEventListener('pointercancel', this._onWindowPointerEnd, { capture: true });
      window.addEventListener('pointerup', this._onWindowPointerEndBubble);
      window.addEventListener('pointercancel', this._onWindowPointerEndBubble);
    }

    this.stageEl.addEventListener('wheel', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pt = this._stagePoint(e);
      const unit = e.deltaMode === 1 ? 28 : (e.deltaMode === 2 ? 240 : 1);
      const rawDy = Number(e.deltaY || 0) * unit;
      const dy = clamp(rawDy, -240, 240);
      if (Math.abs(dy) < 0.01) return;
      const sensitivity = e.ctrlKey ? 0.01 : 0.0022;
      const factor = Math.exp(-dy * sensitivity);
      this.zoomBy(factor, pt);
    }, { passive: false });
  }
}
