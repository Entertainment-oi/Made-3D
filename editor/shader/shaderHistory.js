import { cloneShaderGraph } from '../../src/modules/stylized.js';

export class ShaderGraphHistory {
  constructor({ maxDepth = 60 } = {}) {
    this.maxDepth = Math.max(5, Number(maxDepth) || 60);
    this._stacks = new Map();
  }

  _ensure(shaderId) {
    let st = this._stacks.get(shaderId);
    if (!st) {
      st = { past: [], future: [] };
      this._stacks.set(shaderId, st);
    }
    return st;
  }

  push(shaderId, beforeGraph, label = '') {
    if (!shaderId || !beforeGraph) return false;
    const st = this._ensure(shaderId);
    const snapGraph = cloneShaderGraph(beforeGraph);
    const sig = JSON.stringify(snapGraph);
    const prevTop = st.past[st.past.length - 1];
    if (prevTop && prevTop.sig === sig) {
      return false;
    }
    st.past.push({ graph: snapGraph, label: String(label || ''), sig });
    if (st.past.length > this.maxDepth) {
      st.past.shift();
    }
    st.future.length = 0;
    return true;
  }

  canUndo(shaderId) {
    if (!shaderId) return false;
    return (this._stacks.get(shaderId)?.past.length || 0) > 0;
  }

  canRedo(shaderId) {
    if (!shaderId) return false;
    return (this._stacks.get(shaderId)?.future.length || 0) > 0;
  }

  undo(shaderId, currentGraph) {
    if (!shaderId || !currentGraph) return null;
    const st = this._stacks.get(shaderId);
    if (!st || !st.past.length) return null;
    const entry = st.past.pop();
    const currSnap = cloneShaderGraph(currentGraph);
    st.future.push({
      graph: currSnap,
      label: entry.label,
      sig: JSON.stringify(currSnap),
    });
    if (st.future.length > this.maxDepth) {
      st.future.shift();
    }
    return { graph: cloneShaderGraph(entry.graph), label: entry.label };
  }

  redo(shaderId, currentGraph) {
    if (!shaderId || !currentGraph) return null;
    const st = this._stacks.get(shaderId);
    if (!st || !st.future.length) return null;
    const entry = st.future.pop();
    const currSnap = cloneShaderGraph(currentGraph);
    st.past.push({
      graph: currSnap,
      label: entry.label,
      sig: JSON.stringify(currSnap),
    });
    if (st.past.length > this.maxDepth) {
      st.past.shift();
    }
    return { graph: cloneShaderGraph(entry.graph), label: entry.label };
  }

  clearShader(shaderId) {
    if (shaderId) this._stacks.delete(shaderId);
  }

  clearAll() {
    this._stacks.clear();
  }
}
