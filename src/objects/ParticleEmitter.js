import { Object3D } from '../core/Object3D.js';
import { InstancedMesh } from './InstancedMesh.js';
import {
  PlaneGeometry,
  BoxGeometry,
  ConeGeometry,
  IcosahedronGeometry,
} from '../geometry/primitives.js';
import { BasicMaterial } from '../materials/BuiltinMaterials.js';
import { Texture } from '../textures/Texture.js';
import { Color } from '../math/Color.js';
import { Vec3 } from '../math/Vec3.js';
import { Quat } from '../math/Quat.js';
import { Mat4 } from '../math/Mat4.js';

export const MAX_PARTICLE_CAPACITY = 600;

export const PARTICLE_PRESETS = {
  sparks: {
    label: 'Chispas',
    sprite: 'spark',
    shape: 'quad',
    emitterShape: 'point',
    emitterRadius: 0.25,
    maxParticles: 240,
    rate: 44,
    lifetime: 1.35,
    speed: 3.4,
    spread: 0.72,
    gravity: -4.4,
    drag: 0.45,
    turbulence: 0.65,
    size: 0.16,
    sizeEndScale: 0.08,
    spinSpeed: 2.4,
    color: '#ff9b2f',
    opacity: 0.96,
    blending: 'additive',
    worldSpace: true,
  },
  fire: {
    label: 'Fuego',
    sprite: 'flame',
    shape: 'quad',
    emitterShape: 'sphere',
    emitterRadius: 0.35,
    maxParticles: 220,
    rate: 50,
    lifetime: 1.05,
    speed: 1.75,
    spread: 0.26,
    gravity: 2.1,
    drag: 0.6,
    turbulence: 0.85,
    size: 0.42,
    sizeEndScale: 0.16,
    spinSpeed: 1.4,
    color: '#ff5d1a',
    opacity: 0.88,
    blending: 'additive',
    worldSpace: true,
  },
  smoke: {
    label: 'Humo',
    sprite: 'smoke',
    shape: 'quad',
    emitterShape: 'sphere',
    emitterRadius: 0.32,
    maxParticles: 180,
    rate: 22,
    lifetime: 2.8,
    speed: 1.05,
    spread: 0.32,
    gravity: 0.85,
    drag: 0.55,
    turbulence: 0.55,
    size: 0.34,
    sizeEndScale: 2.5,
    spinSpeed: 0.7,
    color: '#9ca3af',
    opacity: 0.46,
    blending: 'normal',
    worldSpace: true,
  },
  rain: {
    label: 'Lluvia',
    sprite: 'drop',
    shape: 'quad',
    emitterShape: 'box',
    emitterRadius: 3.2,
    maxParticles: 420,
    rate: 120,
    lifetime: 1.35,
    speed: 6.5,
    spread: 0.05,
    gravity: -9.5,
    drag: 0.05,
    turbulence: 0.1,
    size: 0.18,
    sizeEndScale: 1.0,
    spinSpeed: 0.0,
    color: '#7dd3fc',
    opacity: 0.72,
    blending: 'normal',
    worldSpace: true,
    directionSign: -1,
  },
  snow: {
    label: 'Nieve',
    sprite: 'soft',
    shape: 'quad',
    emitterShape: 'box',
    emitterRadius: 3.0,
    maxParticles: 320,
    rate: 45,
    lifetime: 3.8,
    speed: 0.4,
    spread: 0.35,
    gravity: -0.75,
    drag: 0.9,
    turbulence: 0.95,
    size: 0.12,
    sizeEndScale: 0.75,
    spinSpeed: 0.8,
    color: '#f8fafc',
    opacity: 0.86,
    blending: 'normal',
    worldSpace: true,
    directionSign: -1,
  },
  bubbles: {
    label: 'Burbujas',
    sprite: 'ring',
    shape: 'quad',
    emitterShape: 'sphere',
    emitterRadius: 0.55,
    maxParticles: 180,
    rate: 22,
    lifetime: 2.4,
    speed: 1.15,
    spread: 0.38,
    gravity: 1.1,
    drag: 0.7,
    turbulence: 0.75,
    size: 0.18,
    sizeEndScale: 1.35,
    spinSpeed: 0.4,
    color: '#67e8f9',
    opacity: 0.82,
    blending: 'additive',
    worldSpace: true,
  },
};

const _spriteCache = new Map();
const _geomCache = new Map();

function getParticleGeometry(shape) {
  const key = shape || 'quad';
  let geo = _geomCache.get(key);
  if (geo) return geo;
  if (key === 'sphere') geo = new IcosahedronGeometry(0.5, 1);
  else if (key === 'box') geo = new BoxGeometry(1, 1, 1);
  else if (key === 'cone') geo = new ConeGeometry(0.48, 1.0, 10, 1);
  else geo = new PlaneGeometry(1, 1);
  _geomCache.set(key, geo);
  return geo;
}

export function getParticleSpriteTexture(kind = 'soft') {
  const key = kind || 'soft';
  if (_spriteCache.has(key)) return _spriteCache.get(key);
  if (typeof document === 'undefined') {
    const data = new Uint8Array([255, 255, 255, 255]);
    const tex = new Texture(data, { width: 1, height: 1, colorSpace: 'srgb' });
    _spriteCache.set(key, tex);
    return tex;
  }

  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size * 0.5;
  const cy = size * 0.5;

  ctx.clearRect(0, 0, size, size);

  if (key === 'spark') {
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, cx);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1)');
    grad.addColorStop(0.22, 'rgba(255, 244, 214, 0.95)');
    grad.addColorStop(0.55, 'rgba(255, 210, 140, 0.35)');
    grad.addColorStop(1.0, 'rgba(255, 200, 120, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  } else if (key === 'flame') {
    const grad = ctx.createRadialGradient(cx, cy * 1.08, 2, cx, cy, cx * 0.92);
    grad.addColorStop(0.0, 'rgba(255, 255, 240, 1)');
    grad.addColorStop(0.32, 'rgba(255, 225, 160, 0.88)');
    grad.addColorStop(0.68, 'rgba(255, 150, 80, 0.32)');
    grad.addColorStop(1.0, 'rgba(255, 100, 40, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  } else if (key === 'smoke') {
    const puffs = [
      [cx, cy, cx * 0.88, 0.45],
      [cx - 7, cy + 4, cx * 0.6, 0.34],
      [cx + 8, cy - 3, cx * 0.58, 0.34],
      [cx - 2, cy - 8, cx * 0.54, 0.3],
    ];
    for (const [px, py, r, a] of puffs) {
      const grad = ctx.createRadialGradient(px, py, 0, px, py, r);
      grad.addColorStop(0.0, `rgba(255,255,255,${a})`);
      grad.addColorStop(0.55, `rgba(255,255,255,${a * 0.42})`);
      grad.addColorStop(1.0, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (key === 'drop') {
    const grad = ctx.createLinearGradient(cx, 4, cx, size - 4);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0)');
    grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.72)');
    grad.addColorStop(0.88, 'rgba(255, 255, 255, 0.96)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 4.2, cx - 5, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (key === 'ring') {
    const grad = ctx.createRadialGradient(cx, cy, cx * 0.42, cx, cy, cx * 0.94);
    grad.addColorStop(0.0, 'rgba(255,255,255,0.08)');
    grad.addColorStop(0.58, 'rgba(255,255,255,0.22)');
    grad.addColorStop(0.76, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.92, 'rgba(255,255,255,0.28)');
    grad.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    // pequeño destello especular de burbuja
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.beginPath();
    ctx.arc(cx - 10, cy - 10, 4.2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, cx * 0.95);
    grad.addColorStop(0.0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.72)');
    grad.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  const tex = new Texture(canvas, { colorSpace: 'srgb', generateMipmaps: true });
  tex.name = `particle_sprite_${key}`;
  _spriteCache.set(key, tex);
  return tex;
}

const _invWorld = new Mat4();
const _instWorld = new Mat4();
const _instLocal = new Mat4();
const _emitterOrigin = new Vec3();
const _emitterDir = new Vec3();
const _axisX = new Vec3();
const _axisZ = new Vec3();
const _camQuat = new Quat();
const _spinQuat = new Quat();
const _finalQuat = new Quat();
const _pPos = new Vec3();
const _pScale = new Vec3();
const _upZ = new Vec3(0, 0, 1);

function buildDefaultParticleMaterial(emitter) {
  const isQuad = emitter.shape === 'quad';
  const mat = new BasicMaterial({
    name: `Material ${emitter.name || 'Partículas'}`,
    color: emitter.color.getHex(),
    opacity: emitter.opacity,
    transparent: isQuad || emitter.opacity < 0.999 || emitter.blending === 'additive',
    blending: emitter.blending === 'additive' ? 'additive' : 'normal',
    depthWrite: !isQuad && emitter.blending !== 'additive' && emitter.opacity >= 0.999,
    side: isQuad ? 'double' : 'front',
    map: isQuad ? getParticleSpriteTexture(emitter.sprite || 'soft') : null,
  });
  mat.userData = { ...(mat.userData || {}), isParticleDefaultMaterial: true };
  return mat;
}

export class ParticleEmitter extends Object3D {
  constructor(opts = {}) {
    super();
    this.isParticleEmitter = true;
    this.type = 'ParticleEmitter';
    this.name = opts.name || 'Partículas';
    this.exportable = false;

    const presetKey = opts.preset && PARTICLE_PRESETS[opts.preset] ? opts.preset : 'sparks';
    const presetCfg = PARTICLE_PRESETS[presetKey];

    this.enabled = opts.enabled !== false;
    this.preset = presetKey;
    this.shape = opts.shape || presetCfg.shape || 'quad';
    this.sprite = opts.sprite || presetCfg.sprite || 'soft';
    this.emitterShape = opts.emitterShape || presetCfg.emitterShape || 'point';
    this.emitterRadius = Math.max(0, Number(opts.emitterRadius ?? presetCfg.emitterRadius ?? 0.3));
    this.maxParticles = Math.max(
      10,
      Math.min(MAX_PARTICLE_CAPACITY, Math.round(opts.maxParticles ?? presetCfg.maxParticles ?? 240))
    );
    this.rate = Math.max(0, Number(opts.rate ?? presetCfg.rate ?? 36));
    this.lifetime = Math.max(0.1, Number(opts.lifetime ?? presetCfg.lifetime ?? 1.5));
    this.speed = Number(opts.speed ?? presetCfg.speed ?? 2.4);
    this.spread = Math.max(0, Math.min(1, Number(opts.spread ?? presetCfg.spread ?? 0.5)));
    this.gravity = Number(opts.gravity ?? presetCfg.gravity ?? -2.0);
    this.drag = Math.max(0, Number(opts.drag ?? presetCfg.drag ?? 0.35));
    this.turbulence = Math.max(0, Number(opts.turbulence ?? presetCfg.turbulence ?? 0.4));
    this.size = Math.max(0.01, Number(opts.size ?? presetCfg.size ?? 0.18));
    this.sizeEndScale = Math.max(0, Number(opts.sizeEndScale ?? presetCfg.sizeEndScale ?? 0.15));
    this.spinSpeed = Number(opts.spinSpeed ?? presetCfg.spinSpeed ?? 1.2);
    this.directionSign = opts.directionSign ?? presetCfg.directionSign ?? 1;
    this.color = new Color(opts.color ?? presetCfg.color ?? '#ff9b2f');
    this.opacity = Math.max(0, Math.min(1, Number(opts.opacity ?? presetCfg.opacity ?? 0.9)));
    this.blending = opts.blending || presetCfg.blending || 'additive';
    this.worldSpace = opts.worldSpace !== undefined ? Boolean(opts.worldSpace) : presetCfg.worldSpace !== false;
    this.prewarm = opts.prewarm !== false;

    this._spawnAcc = 0;
    this._simTime = 0;
    this._particles = [];
    this._lastCamera = null;

    const geo = getParticleGeometry(this.shape);
    const mat = opts.material || buildDefaultParticleMaterial(this);
    this._mesh = new InstancedMesh(geo, mat, MAX_PARTICLE_CAPACITY);
    this._mesh.name = `${this.name}_mesh`;
    this._mesh.isParticleMesh = true;
    this._mesh.castShadow = false;
    this._mesh.receiveShadow = false;
    this._mesh.pickable = true;
    this._mesh.pickTarget = this;
    this._mesh.exportable = false;
    this._mesh.outline = false;
    this._mesh.frustumCulled = false;
    this._mesh.cullInstances = false;
    this._mesh.count = 0;
    this._mesh.userData = { particleEmitter: this };
    this.add(this._mesh);

    if (this.prewarm) {
      this.prewarmSimulation();
    }
  }

  get material() {
    return this._mesh ? this._mesh.material : null;
  }

  set material(mat) {
    if (this._mesh && mat) {
      this._mesh.material = mat;
    }
  }

  getPrimaryMaterial() {
    return this._mesh ? this._mesh.material : null;
  }

  collectMaterials({ deduplicate = true } = {}) {
    const m = this._mesh?.material;
    if (!m) return [];
    if (Array.isArray(m)) return deduplicate ? Array.from(new Set(m.filter(Boolean))) : m.filter(Boolean);
    return [m];
  }

  syncShapeAndMaterial() {
    if (!this._mesh) return;
    const targetGeo = getParticleGeometry(this.shape);
    if (this._mesh.geometry !== targetGeo) {
      this._mesh.geometry = targetGeo;
    }
    const mat = this._mesh.material;
    if (!mat || mat.userData?.isParticleDefaultMaterial) {
      const isQuad = this.shape === 'quad';
      const targetMat = mat || buildDefaultParticleMaterial(this);
      targetMat.color.copy(this.color);
      targetMat.opacity = this.opacity;
      targetMat.blending = this.blending === 'additive' ? 'additive' : 'normal';
      targetMat.transparent = isQuad || this.opacity < 0.999 || targetMat.blending === 'additive';
      targetMat.depthWrite = !isQuad && targetMat.blending !== 'additive' && this.opacity >= 0.999;
      targetMat.side = isQuad ? 'double' : 'front';
      targetMat.map = isQuad ? getParticleSpriteTexture(this.sprite || 'soft') : null;
      this._mesh.material = targetMat;
    } else if (mat.isNodeShaderMaterial && this.shape === 'quad' && mat.side !== 'double') {
      mat.side = 'double';
    }
  }

  restoreDefaultMaterial() {
    if (!this._mesh) return null;
    const mat = buildDefaultParticleMaterial(this);
    this._mesh.material = mat;
    return mat;
  }

  applyPreset(presetId, { reset = true } = {}) {
    const cfg = PARTICLE_PRESETS[presetId];
    if (!cfg) return false;
    this.preset = presetId;
    this.shape = cfg.shape || 'quad';
    this.sprite = cfg.sprite || 'soft';
    this.emitterShape = cfg.emitterShape || 'point';
    this.emitterRadius = cfg.emitterRadius ?? 0.3;
    this.maxParticles = Math.min(MAX_PARTICLE_CAPACITY, cfg.maxParticles ?? 240);
    this.rate = cfg.rate ?? 36;
    this.lifetime = cfg.lifetime ?? 1.5;
    this.speed = cfg.speed ?? 2.4;
    this.spread = cfg.spread ?? 0.5;
    this.gravity = cfg.gravity ?? -2.0;
    this.drag = cfg.drag ?? 0.35;
    this.turbulence = cfg.turbulence ?? 0.4;
    this.size = cfg.size ?? 0.18;
    this.sizeEndScale = cfg.sizeEndScale ?? 0.15;
    this.spinSpeed = cfg.spinSpeed ?? 1.2;
    this.directionSign = cfg.directionSign ?? 1;
    this.color.set(cfg.color ?? '#ff9b2f');
    this.opacity = cfg.opacity ?? 0.9;
    this.blending = cfg.blending || 'normal';
    this.worldSpace = cfg.worldSpace !== false;
    this.syncShapeAndMaterial();
    if (reset) {
      this.resetParticles({ prewarm: this.enabled });
    }
    return true;
  }

  resetParticles({ prewarm = true } = {}) {
    this._particles.length = 0;
    this._spawnAcc = 0;
    if (this._mesh) {
      this._mesh.count = 0;
      this._mesh.commit();
    }
    if (prewarm && this.enabled) {
      this.prewarmSimulation();
    }
  }

  prewarmSimulation() {
    const totalWarm = Math.min(this.lifetime, 1.5);
    const steps = 16;
    const stepDt = totalWarm / steps;
    for (let i = 0; i < steps; i++) {
      this.step(stepDt, this._lastCamera);
    }
  }

  _spawnOne() {
    const cap = Math.min(MAX_PARTICLE_CAPACITY, Math.max(1, Math.round(this.maxParticles)));
    if (this._particles.length >= cap) return;

    this.updateWorldMatrix(true, false);
    const mw = this.matrixWorld.elements;

    // Origen y dirección base (+Y del emisor)
    let px = 0;
    let py = 0;
    let pz = 0;
    const r = Math.max(0, this.emitterRadius);
    if (this.emitterShape === 'sphere' && r > 0) {
      const u = Math.random();
      const v = Math.random();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const rad = r * Math.cbrt(Math.random());
      px = rad * Math.sin(phi) * Math.cos(theta);
      py = rad * Math.cos(phi);
      pz = rad * Math.sin(phi) * Math.sin(theta);
    } else if (this.emitterShape === 'box' && r > 0) {
      px = (Math.random() * 2 - 1) * r;
      py = (Math.random() * 2 - 1) * r * 0.2;
      pz = (Math.random() * 2 - 1) * r;
    } else if (this.emitterShape === 'ring' && r > 0) {
      const ang = Math.random() * Math.PI * 2;
      const rad = r * (0.8 + Math.random() * 0.25);
      px = Math.cos(ang) * rad;
      pz = Math.sin(ang) * rad;
    }

    let vx = 0;
    let vy = 0;
    let vz = 0;
    const s = Math.max(0.001, this.speed * (0.7 + Math.random() * 0.6));
    const sp = this.spread * Math.PI;
    const coneAngle = Math.random() * sp;
    const azimuth = Math.random() * Math.PI * 2;
    const sinA = Math.sin(coneAngle);
    const dirY = Math.cos(coneAngle) * (this.directionSign < 0 ? -1 : 1);
    const lx = sinA * Math.cos(azimuth);
    const ly = dirY;
    const lz = sinA * Math.sin(azimuth);

    if (this.worldSpace) {
      _pPos.set(px, py, pz).applyMatrix4(this.matrixWorld);
      px = _pPos.x;
      py = _pPos.y;
      pz = _pPos.z;

      // Dirección transformada por orientación del emisor
      _emitterDir.set(
        mw[0] * lx + mw[4] * ly + mw[8] * lz,
        mw[1] * lx + mw[5] * ly + mw[9] * lz,
        mw[2] * lx + mw[6] * ly + mw[10] * lz
      );
      if (_emitterDir.lengthSq() > 1e-8) _emitterDir.normalize();
      else _emitterDir.set(0, 1, 0);
      vx = _emitterDir.x * s;
      vy = _emitterDir.y * s;
      vz = _emitterDir.z * s;
    } else {
      vx = lx * s;
      vy = ly * s;
      vz = lz * s;
    }

    const life = this.lifetime * (0.72 + Math.random() * 0.56);
    this._particles.push({
      x: px,
      y: py,
      z: pz,
      vx,
      vy,
      vz,
      age: 0,
      life,
      sizeMul: 0.7 + Math.random() * 0.6,
      rot: Math.random() * Math.PI * 2,
      rotVel: (Math.random() * 2 - 1) * this.spinSpeed,
      seed: Math.random() * 100,
    });
  }

  step(dt, camera = null) {
    if (!this._mesh) return;
    if (camera) this._lastCamera = camera;
    const clampedDt = Math.max(0, Math.min(0.1, Number(dt) || 0));
    this._simTime += clampedDt;

    this.updateWorldMatrix(true, false);

    if (this.visible !== false && this.enabled && this.rate > 0 && clampedDt > 0) {
      this._spawnAcc += this.rate * clampedDt;
      let toSpawn = Math.floor(this._spawnAcc);
      this._spawnAcc -= toSpawn;
      toSpawn = Math.min(toSpawn, 32);
      for (let i = 0; i < toSpawn; i++) {
        this._spawnOne();
      }
    }

    const list = this._particles;
    const dragFactor = Math.max(0, 1 - this.drag * clampedDt);
    const turb = this.turbulence;
    const t = this._simTime;

    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.age += clampedDt;
      if (p.age >= p.life) {
        list[i] = list[list.length - 1];
        list.pop();
        continue;
      }

      if (turb > 0 && clampedDt > 0) {
        const phase = t * 2.4 + p.seed;
        p.vx += Math.sin(phase + p.y * 1.7) * turb * clampedDt * 1.8;
        p.vz += Math.cos(phase * 1.13 + p.x * 1.7) * turb * clampedDt * 1.8;
      }

      p.vy += this.gravity * clampedDt;
      p.vx *= dragFactor;
      p.vy *= dragFactor;
      p.vz *= dragFactor;

      p.x += p.vx * clampedDt;
      p.y += p.vy * clampedDt;
      p.z += p.vz * clampedDt;
      p.rot += p.rotVel * clampedDt;
    }

    const activeCount = Math.min(list.length, MAX_PARTICLE_CAPACITY);
    this._mesh.count = activeCount;
    if (activeCount === 0) {
      this._mesh.commit();
      return;
    }

    const cam = camera || this._lastCamera;
    if (cam) {
      cam.updateWorldMatrix?.(true, false);
      _camQuat.setFromRotationMatrix(cam.matrixWorld);
    } else {
      _camQuat.set(0, 0, 0, 1);
    }

    if (this.worldSpace) {
      _invWorld.copyInverse(this.matrixWorld);
    }

    const isQuad = this.shape === 'quad';
    const isDrop = this.preset === 'rain' && isQuad;

    for (let i = 0; i < activeCount; i++) {
      const p = list[i];
      const u = Math.max(0, Math.min(1, p.age / p.life));
      // Entrada suave y salida progresiva
      const fadeIn = Math.min(1, u / 0.12);
      const fadeOut = u > 0.72 ? Math.max(0, (1 - u) / 0.28) : 1;
      const scaleCurve = (1 + (this.sizeEndScale - 1) * u) * fadeIn * fadeOut;
      const s = Math.max(0.0001, this.size * p.sizeMul * scaleCurve);

      _pPos.set(p.x, p.y, p.z);
      if (isQuad) {
        if (isDrop) {
          _spinQuat.set(0, 0, 0, 1);
          _finalQuat.copy(_camQuat);
          _pScale.set(s * 0.45, s * 2.2, s);
        } else {
          _spinQuat.setFromAxisAngle(_upZ, p.rot);
          _finalQuat.copy(_camQuat).multiply(_spinQuat);
          _pScale.set(s, s, s);
        }
      } else {
        _finalQuat.setFromAxisAngle(_upZ, p.rot);
        _pScale.set(s, s, s);
      }

      if (this.worldSpace) {
        _instWorld.compose(_pPos, _finalQuat, _pScale);
        _instLocal.multiplyMatrices(_invWorld, _instWorld);
        this._mesh.setMatrixAt(i, _instLocal);
      } else {
        this._mesh.setTransformAt(i, _pPos, _finalQuat, _pScale);
      }
    }
    this._mesh.commit();
  }

  toData() {
    return {
      enabled: Boolean(this.enabled),
      preset: this.preset,
      shape: this.shape,
      sprite: this.sprite,
      emitterShape: this.emitterShape,
      emitterRadius: this.emitterRadius,
      maxParticles: this.maxParticles,
      rate: this.rate,
      lifetime: this.lifetime,
      speed: this.speed,
      spread: this.spread,
      gravity: this.gravity,
      drag: this.drag,
      turbulence: this.turbulence,
      size: this.size,
      sizeEndScale: this.sizeEndScale,
      spinSpeed: this.spinSpeed,
      directionSign: this.directionSign,
      color: this.color ? this.color.getHex() : 0xff9b2f,
      opacity: this.opacity,
      blending: this.blending,
      worldSpace: Boolean(this.worldSpace),
      prewarm: Boolean(this.prewarm),
    };
  }

  clone(recursive = true) {
    const data = this.toData();
    const usesDefault = !this._mesh?.material || Boolean(this._mesh.material.userData?.isParticleDefaultMaterial);
    const clonedMat = !usesDefault && this._mesh.material.clone ? this._mesh.material.clone() : null;
    if (clonedMat && this._mesh?.material?.userData) {
      clonedMat.userData = { ...this._mesh.material.userData };
    }
    const copy = new ParticleEmitter({
      ...data,
      name: this.name,
      material: clonedMat,
      prewarm: this.enabled && this.prewarm,
    });
    copy.visible = this.visible;
    copy.position.copy(this.position);
    copy.pivot.copy(this.pivot);
    copy.quaternion.copy(this.quaternion);
    copy.scale.copy(this.scale);
    copy.pickable = this.pickable;
    copy.exportable = false;
    copy.outline = this.outline;
    if (recursive) {
      for (const ch of this.children) {
        if (ch.isParticleMesh) continue;
        copy.add(ch.clone(true));
      }
    }
    return copy;
  }

  dispose() {
    this._particles.length = 0;
    this._mesh?.dispose?.();
  }
}
