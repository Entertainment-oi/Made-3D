import { clientToLocalPoint } from '../../made3d.module.js';
import {
  SHADER_NODE_DEFS,
  SOCKET_TYPES,
  areSocketsCompatible,
  createShaderNodeInstance,
  cloneShaderGraph,
} from '../../src/modules/stylized.js';

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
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
  const prevDist = Math.hypot(p2Prev.x - p1Prev.x, p2Prev.y - p1Prev.y);
  const currDist = Math.hypot(p2Curr.x - p1Curr.x, p2Curr.y - p1Curr.y);
  const midPrevX = (p1Prev.x + p2Prev.x) * 0.5;
  const midPrevY = (p1Prev.y + p2Prev.y) * 0.5;
  const midCurrX = (p1Curr.x + p2Curr.x) * 0.5;
  const midCurrY = (p1Curr.y + p2Curr.y) * 0.5;

  if (prevDist > 4 && currDist > 4) {
    const nextZoom = clamp(zoom * (currDist / prevDist), minZoom, maxZoom);
    const wx = (midPrevX - panX) / zoom;
    const wy = (midPrevY - panY) / zoom;
    return {
      zoom: nextZoom,
      panX: midCurrX - wx * nextZoom,
      panY: midCurrY - wy * nextZoom,
    };
  }
  return {
    zoom,
    panX: panX + (midCurrX - midPrevX),
    panY: panY + (midCurrY - midPrevY),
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
    this._pinchState = null;
    this._nodeEls = new Map();
    this._socketEls = new Map(); // key `${nodeId}:${dir}:${socketId}` -> HTMLElement
    this._wireHitPaths = new Map();

    this._buildDOM();
    this._bindStageEvents();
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

  _stagePoint(e) {
    return clientToLocalPoint(
      this.stageEl,
      e,
      this.stageEl.clientWidth || 1,
      this.stageEl.clientHeight || 1
    );
  }

  _stageToWorld(pt) {
    return {
      x: (pt.x - this.panX) / this.zoom,
      y: (pt.y - this.panY) / this.zoom,
    };
  }

  _applyTransform() {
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
      requestAnimationFrame(() => this.fitView());
    }
    this._notifySelection();
  }

  getGraph() {
    return this.graph;
  }

  zoomBy(factor, pivotPt = null) {
    const prevZoom = this.zoom;
    const nextZoom = clamp(prevZoom * factor, 0.25, 2.2);
    if (Math.abs(nextZoom - prevZoom) < 1e-4) return;
    const cx = pivotPt ? pivotPt.x : (this.stageEl.clientWidth || 400) * 0.5;
    const cy = pivotPt ? pivotPt.y : (this.stageEl.clientHeight || 300) * 0.5;
    const wx = (cx - this.panX) / prevZoom;
    const wy = (cy - this.panY) / prevZoom;
    this.zoom = nextZoom;
    this.panX = cx - wx * nextZoom;
    this.panY = cy - wy * nextZoom;
    this._applyTransform();
  }

  fitView() {
    const nodes = this.graph?.nodes || [];
    const w = this.stageEl.clientWidth || 500;
    const h = this.stageEl.clientHeight || 360;
    if (!nodes.length) {
      this.panX = 32;
      this.panY = 48;
      this.zoom = 0.9;
      this._applyTransform();
      return;
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of nodes) {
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
    this._nodeEls.clear();
    this._socketEls.clear();
    this.nodesLayerEl.innerHTML = '';

    const incomingSet = new Set(
      (this.graph.links || []).map((l) => `${l.toNode}:${l.toSocket}`)
    );

    for (const node of this.graph.nodes) {
      const def = SHADER_NODE_DEFS[node.type];
      if (!def) continue;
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
      onInput(v);
    });
    num.addEventListener('input', () => {
      const v = Number(num.value);
      if (!Number.isFinite(v)) return;
      hist.capture();
      rng.value = String(clamp(v, min, max));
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
        posRng.addEventListener('pointerdown', histPos.capture);
        posRng.addEventListener('focus', histPos.capture);
        posRng.addEventListener('input', () => {
          histPos.capture();
          cur.pos = Number(posRng.value);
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
      origX: node.x,
      origY: node.y,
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
    // Multi-touch pinch-to-zoom + two-finger pan in capture phase so it works even over node cards
    this.stageEl.addEventListener('pointerdown', (e) => {
      this._pointers.set(e.pointerId, this._stagePoint(e));
      if (this._pointers.size === 2) {
        this._cancelSingleDragForPinch();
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

    this.stageEl.addEventListener('pointermove', (e) => {
      if (this._pointers.has(e.pointerId)) {
        this._pointers.set(e.pointerId, this._stagePoint(e));
      }
      if (!this._pinchState) return;
      const p1Curr = this._pointers.get(this._pinchState.id1);
      const p2Curr = this._pointers.get(this._pinchState.id2);
      if (!p1Curr || !p2Curr) return;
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
        minZoom: 0.25,
        maxZoom: 2.2,
      });
      this.zoom = next.zoom;
      this.panX = next.panX;
      this.panY = next.panY;
      this._pinchState.prev1 = { ...p1Curr };
      this._pinchState.prev2 = { ...p2Curr };
      this._applyTransform();
    }, { capture: true });

    const endPinchPointer = (e) => {
      this._pointers.delete(e.pointerId);
      if (this._pinchState && (
        e.pointerId === this._pinchState.id1 ||
        e.pointerId === this._pinchState.id2 ||
        this._pointers.size < 2
      )) {
        this._pinchState = null;
        this._dragState = null;
      }
    };
    this.stageEl.addEventListener('pointerup', endPinchPointer, { capture: true });
    this.stageEl.addEventListener('pointercancel', endPinchPointer, { capture: true });

    this.stageEl.addEventListener('pointerdown', (e) => {
      if (e.button && e.button !== 0) return;
      if (this._pinchState || this._pointers.size >= 2) return;
      if (e.target !== this.stageEl && e.target !== this.worldEl && e.target !== this.svgEl && e.target !== this.nodesLayerEl) {
        return;
      }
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
        origPanX: this.panX,
        origPanY: this.panY,
      };
      try { this.stageEl.setPointerCapture(e.pointerId); } catch (_) {}
    });

    this.stageEl.addEventListener('pointermove', (e) => {
      if (this._pinchState) return;
      const st = this._dragState;
      if (!st || st.pointerId !== e.pointerId) return;
      const pt = this._stagePoint(e);
      if (st.kind === 'pan') {
        this.panX = st.origPanX + (pt.x - st.startX);
        this.panY = st.origPanY + (pt.y - st.startY);
        this._applyTransform();
      } else if (st.kind === 'node') {
        const dx = (pt.x - st.startX) / this.zoom;
        const dy = (pt.y - st.startY) / this.zoom;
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

    this.stageEl.addEventListener('wheel', (e) => {
      e.preventDefault();
      const pt = this._stagePoint(e);
      const factor = e.deltaY < 0 ? 1.1 : 0.91;
      this.zoomBy(factor, pt);
    }, { passive: false });
  }
}
