import { EventEmitter } from '../core/EventEmitter.js';
import { Vec3 } from '../math/Vec3.js';
import { clamp } from '../math/utils.js';
import { clientToViewportPoint } from '../core/viewportCoords.js';
import { computeBounds } from '../core/autoScale.js';

const _v = new Vec3();
const _r = new Vec3();
const _u = new Vec3();

// Órbita alrededor de `target`. Táctil: 1 dedo gira, 2 dedos zoom + desplazar.
// Ratón: izquierdo gira, derecho (o Shift) desplaza, rueda = zoom.
export class OrbitControls extends EventEmitter {
  constructor(camera, dom) {
    super();
    this.camera = camera; this.dom = dom;
    this.enabled = true;
    this.enableRotate = true; this.enablePan = true; this.enableZoom = true;
    this.target = new Vec3();
    this.minDistance = 0.1; this.maxDistance = Infinity;
    this.rotateSpeed = 1; this.zoomSpeed = 1; this.panSpeed = 1;
    this.enableDamping = true; this.dampingFactor = 0.12;
    this._ptrs = new Map();
    this._pinch = 0; this._mid = [0, 0];
    this._dTheta = 0; this._dPhi = 0;
    this._lastState = null;
    this._didInteract = false;
    this._hasSession = false;
    this.syncFromCamera();

    dom.style.touchAction = 'none';
    this._lastMoveEv = null;
    this._lastUpEv = null;
    this._down = (e) => this._onDown(e);
    this._move = (e) => {
      if (e && e === this._lastMoveEv) return;
      this._lastMoveEv = e;
      this._onMove(e);
    };
    this._up = (e) => {
      if (e && e === this._lastUpEv) return;
      this._lastUpEv = e;
      this._onUp(e);
    };
    this._wheel = (e) => this._onWheel(e);
    this._ctx = (e) => e.preventDefault();
    this._blur = () => {
      for (const id of this._ptrs.keys()) {
        try {
          if (this.dom.hasPointerCapture && this.dom.hasPointerCapture(id)) {
            this.dom.releasePointerCapture(id);
          }
        } catch (_) {}
      }
      this._ptrs.clear();
      this._pinch = 0;
      this._didInteract = false;
      this._hasSession = false;
    };
    this._onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) this._blur();
    };
    this._hostWin = null;
    try {
      if (typeof window !== 'undefined' && window.parent && window.parent !== window && window.parent.__MADE3D_SHELL_HOST__) {
        this._hostWin = window.parent;
      }
    } catch (_) {}
    dom.addEventListener('pointerdown', this._down);
    dom.addEventListener('pointermove', this._move);
    dom.addEventListener('pointerup', this._up);
    dom.addEventListener('pointercancel', this._up);
    dom.addEventListener('lostpointercapture', this._up);
    dom.addEventListener('wheel', this._wheel, { passive: false });
    dom.addEventListener('contextmenu', this._ctx);
    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', this._move);
      window.addEventListener('pointerup', this._up, { capture: true });
      window.addEventListener('pointercancel', this._up, { capture: true });
      window.addEventListener('blur', this._blur);
    }
    if (this._hostWin) {
      try { this._hostWin.addEventListener('blur', this._blur); } catch (_) {}
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }
  }

  // Llamar si moviste la cámara a mano (resincronización pública).
  syncFromCamera({ preservePose = false } = {}) {
    _v.copy(this.camera.position).sub(this.target);
    this.radius = _v.length() || 1e-6;
    this.theta = Math.atan2(_v.x, _v.z);
    this.phi = Math.acos(clamp(_v.y / this.radius, -1, 1));
    if (preservePose) {
      this._dTheta = 0;
      this._dPhi = 0;
      this._lastState = [this.theta, this.phi, this.radius, this.target.x, this.target.y, this.target.z];
    } else {
      this._lastState = null;
    }
    return this;
  }

  syncTargetFromCamera(distance = null, { preservePose = false } = {}) {
    if (!this.camera) return this;
    const dist = Math.max(0.05, distance !== null && distance !== undefined ? distance : (this.radius || 6));
    _v.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    this.target.copy(this.camera.position).addScaledVector(_v, dist);
    return this.syncFromCamera({ preservePose });
  }

  recalculateDistanceToCenter({ preservePose = true } = {}) {
    if (!this.camera) return this;
    this.camera.updateMatrixWorld?.();
    _v.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    const p = this.camera.position;
    const posLen = p.length();
    const proj = -(p.x * _v.x + p.y * _v.y + p.z * _v.z);
    const minD = Math.max(0.05, this.minDistance || 0.05);
    const rawDist = proj > minD ? proj : (posLen > minD ? posLen : minD);
    const dist = clamp(rawDist, minD, this.maxDistance);
    this.target.copy(p).addScaledVector(_v, dist);
    return this.syncFromCamera({ preservePose });
  }

  focusOnObject(obj, { fallbackRadius = 1.4, minRadius = 0.8, distanceFactor = 2.8 } = {}) {
    if (!obj || !this.camera) return this;
    obj.updateWorldMatrix(true, true);
    const bounds = obj.isCamera || obj.isLight ? null : computeBounds(obj);
    const center = bounds && !bounds.empty ? bounds.center : obj.getWorldPosition(_r);
    const radius = bounds && !bounds.empty ? Math.max(minRadius, bounds.radius) : fallbackRadius;
    this.target.copy(center);
    _v.copy(this.camera.position).sub(center);
    if (_v.lengthSq() < 1e-4) _v.set(1, 0.7, 1);
    _v.normalize().multiplyScalar(radius * distanceFactor);
    this.camera.position.copy(center).add(_v);
    return this.syncFromCamera();
  }

  copySettingsFrom(other) {
    if (!other) return this;
    this.target.copy(other.target);
    this.minDistance = other.minDistance;
    this.maxDistance = other.maxDistance;
    this.rotateSpeed = other.rotateSpeed;
    this.zoomSpeed = other.zoomSpeed;
    this.panSpeed = other.panSpeed;
    this.enableDamping = other.enableDamping;
    this.dampingFactor = other.dampingFactor;
    this.enabled = other.enabled;
    this.enableRotate = other.enableRotate !== false;
    this.enablePan = other.enablePan !== false;
    this.enableZoom = other.enableZoom !== false;
    return this.syncFromCamera();
  }

  update(force = false) {
    if (this.enableDamping) {
      this.theta += this._dTheta; this.phi += this._dPhi;
      const k = 1 - this.dampingFactor;
      this._dTheta *= k; this._dPhi *= k;
      if (Math.abs(this._dTheta) < 1e-5) this._dTheta = 0;
      if (Math.abs(this._dPhi) < 1e-5) this._dPhi = 0;
    }
    this.phi = clamp(this.phi, 0.01, Math.PI - 0.01);
    this.radius = clamp(this.radius, this.minDistance, this.maxDistance);
    const t = this.target;
    const ls = this._lastState;
    const changed = !ls || Math.abs(ls[0] - this.theta) > 1e-6 || Math.abs(ls[1] - this.phi) > 1e-6 ||
        Math.abs(ls[2] - this.radius) > 1e-6 || Math.abs(ls[3] - t.x) > 1e-6 ||
        Math.abs(ls[4] - t.y) > 1e-6 || Math.abs(ls[5] - t.z) > 1e-6;
    if (!force && !changed) return false;

    const sp = Math.sin(this.phi) * this.radius;
    this.camera.position.set(t.x + sp * Math.sin(this.theta), t.y + this.radius * Math.cos(this.phi), t.z + sp * Math.cos(this.theta));
    if (this.camera.parent && !this.camera.parent.isScene) {
      this.camera.parent.updateWorldMatrix?.(true, false);
      _r.copy(t).applyMatrix4(this.camera.parent.matrixWorld);
      this.camera.lookAt(_r);
    } else {
      this.camera.lookAt(t);
    }

    if (!ls) this._lastState = [this.theta, this.phi, this.radius, t.x, t.y, t.z];
    else { ls[0] = this.theta; ls[1] = this.phi; ls[2] = this.radius; ls[3] = t.x; ls[4] = t.y; ls[5] = t.z; }
    this.emit('change');
    return true;
  }

  _beginInteraction() {
    if (!this._hasSession) {
      this._hasSession = true;
      this.emit('start');
    }
  }

  _rotate(dx, dy) {
    const h = this.dom.clientHeight || 1, f = (2 * Math.PI * this.rotateSpeed) / h;
    if (this.enableDamping) { this._dTheta -= dx * f * this.dampingFactor; this._dPhi -= dy * f * this.dampingFactor; }
    else { this.theta -= dx * f; this.phi -= dy * f; }
  }
  _pan(dx, dy) {
    const cam = this.camera, h = this.dom.clientHeight || 1;
    const k = cam.fov ? (2 * this.radius * Math.tan((cam.fov * Math.PI) / 360)) / h : (cam.top - cam.bottom) / h;
    _r.set(1, 0, 0).applyQuaternion(cam.quaternion); _u.set(0, 1, 0).applyQuaternion(cam.quaternion);
    this.target.addScaledVector(_r, -dx * k * this.panSpeed).addScaledVector(_u, dy * k * this.panSpeed);
  }
  _zoom(factor) {
    const cam = this.camera;
    if (cam && cam.fov === undefined && cam.left !== undefined) {
      const cx = (cam.left + cam.right) * 0.5;
      const cy = (cam.top + cam.bottom) * 0.5;
      const hw = Math.max(0.05, Math.min(500, ((cam.right - cam.left) * 0.5) * factor));
      const hh = Math.max(0.05, Math.min(500, ((cam.top - cam.bottom) * 0.5) * factor));
      cam.left = cx - hw; cam.right = cx + hw;
      cam.bottom = cy - hh; cam.top = cy + hh;
      if (cam.updateProjection) cam.updateProjection();
      return;
    }
    this.radius = clamp(this.radius * factor, this.minDistance, this.maxDistance);
  }

  _onDown(e) {
    if (!this.enabled) return;
    if (e.pointerType === 'mouse' && (e.buttons === undefined || (e.buttons & ~1) === 0)) {
      for (const [id, info] of this._ptrs) {
        if (info.type === 'mouse' && id !== e.pointerId) this._ptrs.delete(id);
      }
    } else if (e.pointerType === 'touch' && e.isPrimary === true) {
      for (const [id, info] of this._ptrs) {
        if (info.type === 'touch' && id !== e.pointerId) this._ptrs.delete(id);
      }
    }
    try { this.dom.setPointerCapture(e.pointerId); } catch (_) { /* sin captura */ }
    const pt = clientToViewportPoint(e);
    this._ptrs.set(e.pointerId, { x: pt.x, y: pt.y, button: e.button, type: e.pointerType || 'mouse' });
    if (this._ptrs.size === 2) { const [a, b] = [...this._ptrs.values()]; this._pinch = Math.hypot(a.x - b.x, a.y - b.y); this._mid = [(a.x + b.x) / 2, (a.y + b.y) / 2]; }
  }
  _onMove(e) {
    const p = this._ptrs.get(e.pointerId);
    if (!p || !this.enabled) return;
    const pt = clientToViewportPoint(e);
    const dx = pt.x - p.x, dy = pt.y - p.y;
    if (this._ptrs.size === 1) {
      if (Math.abs(dx) > 0 || Math.abs(dy) > 0) {
        this._didInteract = true;
        this._beginInteraction();
      }
      if (p.button === 2 || e.shiftKey || !this.enableRotate) {
        if (this.enablePan) this._pan(dx, dy);
      } else if (this.enableRotate) {
        this._rotate(dx, dy);
      }
    }
    p.x = pt.x; p.y = pt.y;
    if (this._ptrs.size === 2) {
      const [a, b] = [...this._ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (Math.abs(mx - this._mid[0]) > 0 || Math.abs(my - this._mid[1]) > 0 || (this._pinch > 0 && d > 0 && Math.abs(d - this._pinch) > 0)) {
        this._didInteract = true;
        this._beginInteraction();
      }
      if (this.enableZoom && this._pinch > 0 && d > 0) this._zoom(Math.pow(this._pinch / d, this.zoomSpeed));
      if (this.enablePan) this._pan(mx - this._mid[0], my - this._mid[1]);
      this._pinch = d; this._mid = [mx, my];
    }
  }
  _onUp(e) {
    const hadPtr = this._ptrs.delete(e.pointerId);
    if (this.dom.hasPointerCapture && this.dom.hasPointerCapture(e.pointerId)) this.dom.releasePointerCapture(e.pointerId);
    if (this._ptrs.size === 1) this._pinch = 0;
    if (this._ptrs.size === 0) {
      if (hadPtr && this._didInteract) {
        this._didInteract = false;
        this._hasSession = false;
        this.emit('end');
      } else {
        this._hasSession = false;
      }
    }
  }
  cancelPointer(pointerId) {
    this._ptrs.delete(pointerId);
    try {
      if (this.dom.hasPointerCapture && this.dom.hasPointerCapture(pointerId)) {
        this.dom.releasePointerCapture(pointerId);
      }
    } catch (_) {}
    if (this._ptrs.size <= 1) this._pinch = 0;
    if (this._ptrs.size === 0) {
      this._didInteract = false;
      this._hasSession = false;
    }
  }
  _onWheel(e) {
    if (!this.enabled || !this.enableZoom) return;
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 120 : e.deltaY;
    if (Math.abs(dy) > 0) this._beginInteraction();
    this._zoom(Math.pow(1.0018, dy * this.zoomSpeed));
    if (Math.abs(dy) > 0) {
      this._hasSession = false;
      this.emit('end');
    }
  }
  dispose() {
    const d = this.dom;
    d.removeEventListener('pointerdown', this._down); d.removeEventListener('pointermove', this._move);
    d.removeEventListener('pointerup', this._up); d.removeEventListener('pointercancel', this._up);
    d.removeEventListener('lostpointercapture', this._up);
    d.removeEventListener('wheel', this._wheel); d.removeEventListener('contextmenu', this._ctx);
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', this._move);
      window.removeEventListener('pointerup', this._up, { capture: true });
      window.removeEventListener('pointercancel', this._up, { capture: true });
      window.removeEventListener('blur', this._blur);
    }
    if (this._hostWin) {
      try { this._hostWin.removeEventListener('blur', this._blur); } catch (_) {}
      this._hostWin = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
  }
}
