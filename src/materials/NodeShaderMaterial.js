import { SurfaceMaterial } from './BuiltinMaterials.js';
import { Color } from '../math/Color.js';
import { createDefaultShaderGraph, cloneShaderGraph } from '../shaders/ShaderNodeRegistry.js';
import { compileShaderGraph, packGraphUniformParams } from '../shaders/ShaderNodeCompiler.js';

function hashShaderCode(vs = '', fs = '', wgsl = '') {
  let h1 = 2166136261 >>> 0;
  let h2 = 33554467 >>> 0;
  const parts = [vs, fs, wgsl];
  for (let p = 0; p < parts.length; p++) {
    const str = String(parts[p] || '');
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 16777619) >>> 0;
      h2 = (Math.imul(h2, 31) ^ (c + p)) >>> 0;
    }
    h1 ^= 0xff;
    h1 = Math.imul(h1, 16777619) >>> 0;
  }
  return `${h1.toString(36)}_${h2.toString(36)}`;
}

export class NodeShaderMaterial extends SurfaceMaterial {
  constructor(o = {}) {
    super(o);
    this.type = 'node_shader';
    this.isNodeShaderMaterial = true;
    this.shaderId = o.shaderId || null;
    this.shaderName = o.shaderName || o.name || 'Shader Personalizado';
    this.emissive = new Color(o.emissive !== undefined ? o.emissive : 0x000000);
    this.hasPbr = true;
    this.roughness = o.roughness ?? 0.45;
    this.metalness = o.metalness ?? 0;

    this.nodeParams = new Float32Array(64);
    this.uniforms.uNodeParams = this.nodeParams;

    this._shaderRevision = 0;
    this._shaderCodeHash = '0';
    this._paramBindings = [];
    this._lastCompileResult = null;
    this._autoAlpha = false;
    this._explicitTransparent = o.transparent !== undefined ? Boolean(o.transparent) : null;

    this._graph = cloneShaderGraph(
      o.graph || createDefaultShaderGraph(o.templateId || 'principled', {
        color: this.color ? `#${this.color.getHexString()}` : '#60a5fa',
        metallic: this.metalness,
        roughness: this.roughness,
      })
    );
    this.compileGraph();
  }

  get graph() {
    return this._graph;
  }

  set graph(nextGraph) {
    this.setGraph(nextGraph);
  }

  setGraph(nextGraph, { structural = true } = {}) {
    this._graph = cloneShaderGraph(nextGraph);
    if (structural) {
      return this.compileGraph();
    }
    this.syncParamsFromGraph();
    return this._lastCompileResult;
  }

  compileGraph() {
    const compiled = compileShaderGraph(this._graph);
    this._lastCompileResult = compiled;
    this._paramBindings = compiled.paramBindings;
    this.nodeParams.set(compiled.paramValues);
    this.vertexShader = compiled.vertexShader;
    this.fragmentShader = compiled.fragmentShader;
    this.wgslShader = compiled.wgslShader;
    this.lit = compiled.usesLighting;
    this.frustumCulled = !compiled.hasDisplacement;
    this._autoAlpha = compiled.usesAlpha;
    this._applyRepresentative(compiled.representative);
    this._syncTransparentState();
    this._shaderRevision++;
    this._shaderCodeHash = hashShaderCode(this.vertexShader, this.fragmentShader, this.wgslShader);
    this.invalidate();
    return compiled;
  }

  syncParamsFromGraph(nextGraph = null) {
    if (nextGraph) {
      this._graph = cloneShaderGraph(nextGraph);
    }
    const packed = packGraphUniformParams(this._graph, this._paramBindings);
    this.nodeParams.set(packed);

    // Recompute alpha hint and representative preview properties without recompiling shaders
    let usesAlpha = false;
    let repColor = null;
    let repMetallic = null;
    let repRoughness = null;
    let repEmissive = null;
    const incomingAlpha = new Set(
      (this._graph.links || []).filter((l) => l.toSocket === 'alpha').map((l) => l.toNode)
    );
    for (const n of this._graph.nodes || []) {
      if (n.type === 'principled') {
        if (incomingAlpha.has(n.id) || Number(n.inputValues?.alpha ?? 1) < 0.999) usesAlpha = true;
        if (!repColor && typeof n.inputValues?.baseColor === 'string') repColor = n.inputValues.baseColor;
        if (repMetallic === null && Number.isFinite(+n.inputValues?.metallic)) repMetallic = +n.inputValues.metallic;
        if (repRoughness === null && Number.isFinite(+n.inputValues?.roughness)) repRoughness = +n.inputValues.roughness;
        if (!repEmissive && typeof n.inputValues?.emission === 'string' && (+n.inputValues?.emissionStrength || 0) > 0) {
          repEmissive = n.inputValues.emission;
        }
      } else if (n.type === 'emission') {
        if (incomingAlpha.has(n.id) || Number(n.inputValues?.alpha ?? 1) < 0.999) usesAlpha = true;
        if (!repColor && typeof n.inputValues?.color === 'string') {
          repColor = n.inputValues.color;
          repEmissive = n.inputValues.color;
        }
      } else if (n.type === 'toon') {
        if (!repColor && typeof n.inputValues?.color === 'string') repColor = n.inputValues.color;
      }
    }
    this._autoAlpha = usesAlpha;
    this._applyRepresentative({
      color: repColor,
      metallic: repMetallic,
      roughness: repRoughness,
      emissive: repEmissive,
    });
    this._syncTransparentState();
  }

  _applyRepresentative(rep = {}) {
    if (rep.color) this.color.set(rep.color);
    if (rep.emissive) this.emissive.set(rep.emissive);
    if (Number.isFinite(rep.metallic)) this.metalness = rep.metallic;
    if (Number.isFinite(rep.roughness)) this.roughness = rep.roughness;
  }

  _syncTransparentState() {
    if (this._softCutout) {
      this._transparent = false;
      return;
    }
    if (this._explicitTransparent !== null) {
      this._transparent = this._explicitTransparent || this.opacity < 0.999;
    } else {
      this._transparent = this._autoAlpha || this._baseTransparent || this.opacity < 0.999;
    }
  }

  get softCutout() {
    return this._softCutout;
  }

  set softCutout(v) {
    const b = Boolean(v);
    if (b !== this._softCutout) {
      this._softCutout = b;
      if (b) {
        this._explicitTransparent = false;
        this._baseTransparent = false;
        this._transparent = false;
      } else {
        this._explicitTransparent = null;
        this._syncTransparentState();
      }
      this.invalidate();
    }
  }

  get transparent() {
    return this._transparent;
  }

  set transparent(v) {
    const b = Boolean(v);
    if (b && this._softCutout) {
      this._softCutout = false;
      this.invalidate();
    }
    this._explicitTransparent = b;
    this._baseTransparent = b;
    this._transparent = b;
  }

  _computeKey() {
    return `${super._computeKey()}:ns${this._shaderRevision}:${this._shaderCodeHash}`;
  }

  updateUniforms() {
    super.updateUniforms();
    this.uniforms.uNodeParams = this.nodeParams;
  }

  clone(overrides = {}) {
    const cloned = new NodeShaderMaterial({
      ...this._cloneSurfaceOptions(),
      shaderId: overrides.shaderId !== undefined ? overrides.shaderId : this.shaderId,
      shaderName: overrides.shaderName !== undefined ? overrides.shaderName : this.shaderName,
      graph: overrides.graph !== undefined ? overrides.graph : this._graph,
      emissive: this.emissive ? this.emissive.getHex() : 0x000000,
      roughness: this.roughness,
      metalness: this.metalness,
      transparent: overrides.transparent !== undefined ? overrides.transparent : (this._explicitTransparent ?? undefined),
      ...overrides,
    });
    return cloned;
  }
}
