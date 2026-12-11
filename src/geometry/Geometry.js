import { EventEmitter } from '../core/EventEmitter.js';
import { BufferAttribute } from './BufferAttribute.js';
import { Vec3 } from '../math/Vec3.js';

let _id = 0;

// Atributos reconocidos: position(3), normal(3), uv(2), color(3|4)
export class Geometry extends EventEmitter {
  constructor() {
    super();
    this.isGeometry = true;
    this.isBufferGeometry = true;
    this.id = ++_id;
    this.attributes = {};
    this.morphAttributes = { position: [], normal: [] };
    this.morphTargetsRelative = true;
    this.index = null;
    this.boundingSphere = null;
    this.boundingBox = null;
    this._bsVersion = -1;
    this._bbVersion = -1;
  }
  setAttribute(name, array, itemSize) {
    if (array instanceof BufferAttribute) this.attributes[name] = array;
    else {
      if (!(array instanceof Float32Array)) array = new Float32Array(array);
      this.attributes[name] = new BufferAttribute(array, itemSize);
    }
    return this;
  }
  setIndex(array) {
    if (!array) {
      this.index = null;
      return this;
    }
    if (array instanceof BufferAttribute) this.index = array;
    else {
      if (!(array instanceof Uint16Array || array instanceof Uint32Array)) {
        let max = 0;
        for (let i = 0; i < array.length; i++) if (array[i] > max) max = array[i];
        array = max > 65535 ? new Uint32Array(array) : new Uint16Array(array);
      }
      this.index = new BufferAttribute(array, 1);
    }
    return this;
  }
  // Cambia cuando se modifican posiciones o índices (para cachés).
  get version() { return (this.attributes.position ? this.attributes.position.version : 0) + (this.index ? this.index.version * 1009 : 0); }
  get vertexCount() { return this.attributes.position ? this.attributes.position.count : 0; }
  get triangleCount() { return this.index ? (this.index.count / 3) | 0 : (this.vertexCount / 3) | 0; }
  getStats() {
    return {
      vertices: this.vertexCount,
      triangles: this.triangleCount,
      indexed: Boolean(this.index),
    };
  }

  getBoundingBox() {
    const p = this.attributes.position;
    if (!p) return null;
    if (!this.boundingBox || this._bbVersion !== p.version) this.computeBoundingBox();
    return this.boundingBox;
  }
  computeBoundingBox() {
    const p = this.attributes.position, a = p.array, n = p.count;
    if (!n) {
      this.boundingBox = { min: new Vec3(0, 0, 0), max: new Vec3(0, 0, 0) };
      this._bbVersion = p.version;
      return this.boundingBox;
    }
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const x = a[o], y = a[o + 1], z = a[o + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    if (!this.boundingBox) this.boundingBox = { min: new Vec3(minX, minY, minZ), max: new Vec3(maxX, maxY, maxZ) };
    else { this.boundingBox.min.set(minX, minY, minZ); this.boundingBox.max.set(maxX, maxY, maxZ); }
    this._bbVersion = p.version;
    return this.boundingBox;
  }
  getBoundingSphere() {
    const p = this.attributes.position;
    if (!p) return null;
    if (!this.boundingSphere || this._bsVersion !== p.version) this.computeBoundingSphere();
    return this.boundingSphere;
  }
  computeBoundingSphere() {
    const p = this.attributes.position, a = p.array, n = p.count;
    if (!n) {
      this.boundingSphere = { center: new Vec3(0, 0, 0), radius: 0 };
      this._bsVersion = p.version;
      return this.boundingSphere;
    }
    const bb = this.getBoundingBox();
    const cx = (bb.min.x + bb.max.x) * 0.5, cy = (bb.min.y + bb.max.y) * 0.5, cz = (bb.min.z + bb.max.z) * 0.5;
    let r2 = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const dx = a[o] - cx, dy = a[o + 1] - cy, dz = a[o + 2] - cz;
      const d = dx * dx + dy * dy + dz * dz;
      if (d > r2) r2 = d;
    }
    if (!this.boundingSphere) this.boundingSphere = { center: new Vec3(cx, cy, cz), radius: Math.sqrt(r2) };
    else { this.boundingSphere.center.set(cx, cy, cz); this.boundingSphere.radius = Math.sqrt(r2); }
    this._bsVersion = p.version;
    return this.boundingSphere;
  }
  computeNormals() {
    if (!this.attributes.position) return this;
    const p = this.attributes.position.array, n = new Float32Array(p.length);
    const idx = this.index ? this.index.array : null;
    const tris = idx ? (idx.length / 3) | 0 : (p.length / 9) | 0;
    for (let t = 0; t < tris; t++) {
      const a = idx ? idx[t * 3] : t * 3, b = idx ? idx[t * 3 + 1] : t * 3 + 1, c = idx ? idx[t * 3 + 2] : t * 3 + 2;
      const ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2];
      const e1x = p[b * 3] - ax, e1y = p[b * 3 + 1] - ay, e1z = p[b * 3 + 2] - az;
      const e2x = p[c * 3] - ax, e2y = p[c * 3 + 1] - ay, e2z = p[c * 3 + 2] - az;
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      for (const v of [a, b, c]) { n[v * 3] += nx; n[v * 3 + 1] += ny; n[v * 3 + 2] += nz; }
    }
    for (let i = 0; i < n.length; i += 3) {
      const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
      n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
    }
    return this.setAttribute('normal', n, 3);
  }
  // Repara caras invertidas por componente conectado (por ejemplo, mallas exportadas con una parte a escala -1).
  ensureOutwardWinding({ hadExplicitNormals = false } = {}) {
    const posAttr = this.attributes.position;
    if (!posAttr) return false;
    const p = posAttr.array;
    const idxAttr = this.index;
    const idx = idxAttr ? idxAttr.array : null;
    const tris = idx ? (idx.length / 3) | 0 : (posAttr.count / 3) | 0;
    if (tris < 1) return false;

    const norAttr = this.attributes.normal;
    const nArr = norAttr ? norAttr.array : null;
    const vCount = posAttr.count;

    let triComp;
    let numComps = 1;
    let flipWindingComp;
    let flipNormalsComp;

    if (tris <= 200000) {
      const bb = this.getBoundingBox();
      const cx0 = bb ? (bb.min.x + bb.max.x) * 0.5 : 0;
      const cy0 = bb ? (bb.min.y + bb.max.y) * 0.5 : 0;
      const cz0 = bb ? (bb.min.z + bb.max.z) * 0.5 : 0;
      const dxB = bb ? (bb.max.x - bb.min.x) : 1;
      const dyB = bb ? (bb.max.y - bb.min.y) : 1;
      const dzB = bb ? (bb.max.z - bb.min.z) : 1;
      const diag = Math.hypot(dxB, dyB, dzB) || 1;
      const eps = Math.max(1e-6, diag * 1e-5);
      const invEps = 1 / eps;

      const weldMap = new Map();
      const weldOf = new Int32Array(vCount);
      let nextW = 0;
      for (let i = 0; i < vCount; i++) {
        const o = i * 3;
        const key = `${Math.round((p[o] - cx0) * invEps)},${Math.round((p[o + 1] - cy0) * invEps)},${Math.round((p[o + 2] - cz0) * invEps)}`;
        let w = weldMap.get(key);
        if (w === undefined) {
          w = nextW++;
          weldMap.set(key, w);
        }
        weldOf[i] = w;
      }

      const parent = new Int32Array(nextW);
      for (let i = 0; i < nextW; i++) parent[i] = i;
      const find = (x) => {
        while (parent[x] !== x) {
          parent[x] = parent[parent[x]];
          x = parent[x];
        }
        return x;
      };
      const unite = (a, b) => {
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) {
          if (ra < rb) parent[rb] = ra;
          else parent[ra] = rb;
        }
      };

      for (let t = 0; t < tris; t++) {
        const t3 = t * 3;
        const wa = weldOf[idx ? idx[t3] : t3];
        const wb = weldOf[idx ? idx[t3 + 1] : t3 + 1];
        const wc = weldOf[idx ? idx[t3 + 2] : t3 + 2];
        unite(wa, wb);
        unite(wb, wc);
      }

      const rootToComp = new Map();
      triComp = new Int32Array(tris);
      numComps = 0;
      for (let t = 0; t < tris; t++) {
        const t3 = t * 3;
        const r = find(weldOf[idx ? idx[t3] : t3]);
        let c = rootToComp.get(r);
        if (c === undefined) {
          c = numComps++;
          rootToComp.set(r, c);
        }
        triComp[t] = c;
      }

      const minX = new Float64Array(numComps).fill(Infinity);
      const minY = new Float64Array(numComps).fill(Infinity);
      const minZ = new Float64Array(numComps).fill(Infinity);
      const maxX = new Float64Array(numComps).fill(-Infinity);
      const maxY = new Float64Array(numComps).fill(-Infinity);
      const maxZ = new Float64Array(numComps).fill(-Infinity);
      const dotSum = new Float64Array(numComps);
      const areaSum = new Float64Array(numComps);
      const signedVol6 = new Float64Array(numComps);
      const totalEdges = new Int32Array(numComps);
      const boundaryEdges = new Int32Array(numComps);

      const edgeMap = new Map();
      const edgeComps = [];
      const edgeCountsArr = [];

      for (let t = 0; t < tris; t++) {
        const c = triComp[t];
        const t3 = t * 3;
        const ia = idx ? idx[t3] : t3;
        const ib = idx ? idx[t3 + 1] : t3 + 1;
        const ic = idx ? idx[t3 + 2] : t3 + 2;
        const a3 = ia * 3, b3 = ib * 3, c3 = ic * 3;

        for (const o of [a3, b3, c3]) {
          const vx = p[o], vy = p[o + 1], vz = p[o + 2];
          if (vx < minX[c]) minX[c] = vx;
          if (vx > maxX[c]) maxX[c] = vx;
          if (vy < minY[c]) minY[c] = vy;
          if (vy > maxY[c]) maxY[c] = vy;
          if (vz < minZ[c]) minZ[c] = vz;
          if (vz > maxZ[c]) maxZ[c] = vz;
        }

        if (nArr) {
          const e1x = p[b3] - p[a3], e1y = p[b3 + 1] - p[a3 + 1], e1z = p[b3 + 2] - p[a3 + 2];
          const e2x = p[c3] - p[a3], e2y = p[c3 + 1] - p[a3 + 1], e2z = p[c3 + 2] - p[a3 + 2];
          const cx = e1y * e2z - e1z * e2y;
          const cy = e1z * e2x - e1x * e2z;
          const cz = e1x * e2y - e1y * e2x;
          const area = Math.hypot(cx, cy, cz);
          if (area > 1e-12) {
            const nx = nArr[a3] + nArr[b3] + nArr[c3];
            const ny = nArr[a3 + 1] + nArr[b3 + 1] + nArr[c3 + 1];
            const nz = nArr[a3 + 2] + nArr[b3 + 2] + nArr[c3 + 2];
            const nLen = Math.hypot(nx, ny, nz);
            if (nLen > 1e-12) {
              dotSum[c] += cx * nx + cy * ny + cz * nz;
              areaSum[c] += area * nLen;
            }
          }
        }

        const wa = weldOf[ia], wb = weldOf[ib], wc = weldOf[ic];
        const pairs = [[wa, wb], [wb, wc], [wc, wa]];
        for (let k = 0; k < 3; k++) {
          const u = pairs[k][0], v = pairs[k][1];
          if (u === v) continue;
          const lo = u < v ? u : v;
          const hi = u < v ? v : u;
          const ek = `${lo},${hi}`;
          const eIdx = edgeMap.get(ek);
          if (eIdx === undefined) {
            edgeMap.set(ek, edgeComps.length);
            edgeComps.push(c);
            edgeCountsArr.push(1);
          } else {
            edgeCountsArr[eIdx]++;
          }
        }
      }

      for (let e = 0; e < edgeComps.length; e++) {
        const c = edgeComps[e];
        totalEdges[c]++;
        if (edgeCountsArr[e] === 1) boundaryEdges[c]++;
      }

      const compCx = new Float64Array(numComps);
      const compCy = new Float64Array(numComps);
      const compCz = new Float64Array(numComps);
      for (let c = 0; c < numComps; c++) {
        compCx[c] = Number.isFinite(minX[c]) ? (minX[c] + maxX[c]) * 0.5 : 0;
        compCy[c] = Number.isFinite(minY[c]) ? (minY[c] + maxY[c]) * 0.5 : 0;
        compCz[c] = Number.isFinite(minZ[c]) ? (minZ[c] + maxZ[c]) * 0.5 : 0;
      }

      for (let t = 0; t < tris; t++) {
        const c = triComp[t];
        const t3 = t * 3;
        const a3 = (idx ? idx[t3] : t3) * 3;
        const b3 = (idx ? idx[t3 + 1] : t3 + 1) * 3;
        const c3 = (idx ? idx[t3 + 2] : t3 + 2) * 3;
        const ox = compCx[c], oy = compCy[c], oz = compCz[c];
        const ax = p[a3] - ox, ay = p[a3 + 1] - oy, az = p[a3 + 2] - oz;
        const bx = p[b3] - ox, by = p[b3 + 1] - oy, bz = p[b3 + 2] - oz;
        const cx = p[c3] - ox, cy = p[c3 + 1] - oy, cz = p[c3 + 2] - oz;
        signedVol6[c] += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
      }

      flipWindingComp = new Uint8Array(numComps);
      flipNormalsComp = new Uint8Array(numComps);

      for (let c = 0; c < numComps; c++) {
        const dxC = Number.isFinite(minX[c]) ? (maxX[c] - minX[c]) : 1;
        const dyC = Number.isFinite(minY[c]) ? (maxY[c] - minY[c]) : 1;
        const dzC = Number.isFinite(minZ[c]) ? (maxZ[c] - minZ[c]) : 1;
        const bboxVol = Math.max(1e-12, dxC * dyC * dzC);
        const isClosed = totalEdges[c] > 0 && boundaryEdges[c] <= Math.max(0, Math.floor(totalEdges[c] * 0.02));
        if (isClosed) {
          if (signedVol6[c] < -1e-6 * bboxVol) {
            flipWindingComp[c] = 1;
            if (nArr && areaSum[c] > 1e-10 && dotSum[c] > 0.45 * areaSum[c]) {
              flipNormalsComp[c] = 1;
            }
          } else if (signedVol6[c] > 1e-6 * bboxVol) {
            if (hadExplicitNormals && nArr && areaSum[c] > 1e-10 && dotSum[c] < -0.45 * areaSum[c]) {
              flipNormalsComp[c] = 1;
            }
          } else if (hadExplicitNormals && nArr && areaSum[c] > 1e-10 && dotSum[c] < -0.45 * areaSum[c]) {
            flipWindingComp[c] = 1;
          }
        } else if (hadExplicitNormals && nArr && areaSum[c] > 1e-10 && dotSum[c] < -0.45 * areaSum[c]) {
          flipWindingComp[c] = 1;
        }
      }
    } else {
      triComp = null;
      flipWindingComp = new Uint8Array(1);
      flipNormalsComp = new Uint8Array(1);
      if (hadExplicitNormals && nArr) {
        let dotSum = 0;
        let areaSum = 0;
        for (let t = 0; t < tris; t++) {
          const t3 = t * 3;
          const a = idx ? idx[t3] : t3;
          const b = idx ? idx[t3 + 1] : t3 + 1;
          const c = idx ? idx[t3 + 2] : t3 + 2;
          const a3 = a * 3, b3 = b * 3, c3 = c * 3;
          const e1x = p[b3] - p[a3], e1y = p[b3 + 1] - p[a3 + 1], e1z = p[b3 + 2] - p[a3 + 2];
          const e2x = p[c3] - p[a3], e2y = p[c3 + 1] - p[a3 + 1], e2z = p[c3 + 2] - p[a3 + 2];
          const cx = e1y * e2z - e1z * e2y;
          const cy = e1z * e2x - e1x * e2z;
          const cz = e1x * e2y - e1y * e2x;
          const area = Math.hypot(cx, cy, cz);
          if (area <= 1e-12) continue;
          const nx = nArr[a3] + nArr[b3] + nArr[c3];
          const ny = nArr[a3 + 1] + nArr[b3 + 1] + nArr[c3 + 1];
          const nz = nArr[a3 + 2] + nArr[b3 + 2] + nArr[c3 + 2];
          const nLen = Math.hypot(nx, ny, nz);
          if (nLen <= 1e-12) continue;
          dotSum += cx * nx + cy * ny + cz * nz;
          areaSum += area * nLen;
        }
        if (areaSum > 1e-10 && dotSum < -0.45 * areaSum) {
          flipWindingComp[0] = 1;
        }
      }
    }

    let anyFlipped = false;
    let anyFlipNormals = false;
    for (let c = 0; c < numComps; c++) {
      if (flipWindingComp[c]) anyFlipped = true;
      if (flipNormalsComp[c]) anyFlipNormals = true;
    }
    if (!anyFlipped && !anyFlipNormals) return false;

    if (anyFlipped) {
      if (idx) {
        for (let t = 0; t < tris; t++) {
          const c = triComp ? triComp[t] : 0;
          if (!flipWindingComp[c]) continue;
          const t3 = t * 3;
          const tmp = idx[t3 + 1];
          idx[t3 + 1] = idx[t3 + 2];
          idx[t3 + 2] = tmp;
        }
        idxAttr.needsUpdate = true;
      } else {
        for (const key in this.attributes) {
          const attr = this.attributes[key];
          const arr = attr?.array;
          const size = attr?.itemSize || 0;
          if (!arr || !size) continue;
          for (let t = 0; t < tris; t++) {
            const c = triComp ? triComp[t] : 0;
            if (!flipWindingComp[c]) continue;
            const bOff = (t * 3 + 1) * size;
            const cOff = (t * 3 + 2) * size;
            for (let k = 0; k < size; k++) {
              const tmp = arr[bOff + k];
              arr[bOff + k] = arr[cOff + k];
              arr[cOff + k] = tmp;
            }
          }
          attr.needsUpdate = true;
        }
      }
    }

    if (anyFlipNormals && nArr) {
      const vertFlip = new Uint8Array(vCount);
      for (let t = 0; t < tris; t++) {
        const c = triComp ? triComp[t] : 0;
        if (!flipNormalsComp[c]) continue;
        const t3 = t * 3;
        const ia = idx ? idx[t3] : t3;
        const ib = idx ? idx[t3 + 1] : t3 + 1;
        const ic = idx ? idx[t3 + 2] : t3 + 2;
        vertFlip[ia] = 1;
        vertFlip[ib] = 1;
        vertFlip[ic] = 1;
      }
      for (let v = 0; v < vCount; v++) {
        if (!vertFlip[v]) continue;
        const o = v * 3;
        nArr[o] = -nArr[o];
        nArr[o + 1] = -nArr[o + 1];
        nArr[o + 2] = -nArr[o + 2];
      }
      norAttr.needsUpdate = true;
    } else if (!hadExplicitNormals) {
      this.computeNormals();
    }
    return true;
  }
  // Copia independiente (atributos e índices propios).
  clone() {
    const g = new Geometry();
    for (const k in this.attributes) { const a = this.attributes[k]; g.setAttribute(k, a.array.slice(), a.itemSize); }
    for (const k in this.morphAttributes) {
      g.morphAttributes[k] = (this.morphAttributes[k] || []).map((a) => new BufferAttribute(a.array.slice(), a.itemSize));
    }
    g.morphTargetsRelative = this.morphTargetsRelative;
    if (this.index) g.setIndex(this.index.array.slice());
    return g;
  }
  dispose() { this.emit('dispose'); }
}
