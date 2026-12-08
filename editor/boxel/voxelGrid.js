import {
  Geometry,
  Mesh,
  Scene,
  StandardMaterial,
} from '../../made3d.module.js';
import { PROJECT_FORMAT_VERSION } from '../project/serializer/buffers.js';
import { serializeStudioScene } from '../project/serializer/sceneGraph.js';

export const DEFAULT_BOXEL_PALETTE = Object.freeze([
  '#f59e0b',
  '#ef4444',
  '#38bdf8',
  '#22c55e',
  '#a855f7',
  '#ec4899',
  '#f97316',
  '#eab308',
  '#14b8a6',
  '#3b82f6',
  '#f8fafc',
  '#cbd5e1',
  '#64748b',
  '#334155',
  '#1e293b',
  '#78350f',
]);

export function parseColorToInt(raw, fallback = 0xf59e0b) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return (Math.floor(raw) >>> 0) & 0xffffff;
  }
  const s = String(raw || '').trim();
  if (!s) return fallback;
  const clean = s.startsWith('#') ? s.slice(1) : s;
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    return parseInt(clean, 16) & 0xffffff;
  }
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    const r = clean[0] + clean[0];
    const g = clean[1] + clean[1];
    const b = clean[2] + clean[2];
    return parseInt(r + g + b, 16) & 0xffffff;
  }
  return fallback;
}

export function intToHexColor(rgbInt) {
  return `#${((rgbInt >>> 0) & 0xffffff).toString(16).padStart(6, '0')}`;
}

export function clampGridDim(val, fallback = 24) {
  const n = Math.round(Number(val) || fallback);
  return Math.max(8, Math.min(128, n));
}

export function packVoxelKey(x, y, z) {
  return ((y & 0xff) << 16) | ((z & 0xff) << 8) | (x & 0xff);
}

export function unpackVoxelKey(key) {
  return [key & 0xff, (key >> 16) & 0xff, (key >> 8) & 0xff];
}

export class VoxelGrid {
  constructor({ sizeX = 24, sizeY = 24, sizeZ = 24, palette = null } = {}) {
    this.sizeX = clampGridDim(sizeX, 24);
    this.sizeY = clampGridDim(sizeY, 24);
    this.sizeZ = clampGridDim(sizeZ, 24);
    this.cells = new Map();
    this.palette = Array.isArray(palette) && palette.length ? [...palette] : [...DEFAULT_BOXEL_PALETTE];
  }

  get offsetX() {
    return -this.sizeX * 0.5;
  }

  get offsetZ() {
    return -this.sizeZ * 0.5;
  }

  inBounds(x, y, z) {
    return (
      Number.isInteger(x) &&
      Number.isInteger(y) &&
      Number.isInteger(z) &&
      x >= 0 &&
      x < this.sizeX &&
      y >= 0 &&
      y < this.sizeY &&
      z >= 0 &&
      z < this.sizeZ
    );
  }

  has(x, y, z) {
    if (!this.inBounds(x, y, z)) return false;
    return this.cells.has(packVoxelKey(x, y, z));
  }

  get(x, y, z) {
    if (!this.inBounds(x, y, z)) return null;
    const key = packVoxelKey(x, y, z);
    return this.cells.has(key) ? this.cells.get(key) : null;
  }

  set(x, y, z, color) {
    if (!this.inBounds(x, y, z)) return false;
    const key = packVoxelKey(x, y, z);
    if (color == null) {
      return this.cells.delete(key);
    }
    const colInt = parseColorToInt(color);
    const prev = this.cells.has(key) ? this.cells.get(key) : null;
    if (prev === colInt) return false;
    this.cells.set(key, colInt);
    return true;
  }

  delete(x, y, z) {
    if (!this.inBounds(x, y, z)) return false;
    return this.cells.delete(packVoxelKey(x, y, z));
  }

  clear() {
    this.cells.clear();
  }

  get count() {
    return this.cells.size;
  }

  computeMirrorTargets(x, y, z, { mirrorX = false, mirrorZ = false } = {}) {
    const out = [];
    const seen = new Set();
    const xs = mirrorX ? [x, this.sizeX - 1 - x] : [x];
    const zs = mirrorZ ? [z, this.sizeZ - 1 - z] : [z];
    for (const tx of xs) {
      for (const tz of zs) {
        if (!this.inBounds(tx, y, tz)) continue;
        const k = packVoxelKey(tx, y, tz);
        if (seen.has(k)) continue;
        seen.add(k);
        out.push([tx, y, tz]);
      }
    }
    return out;
  }

  setWithUndo(x, y, z, nextColor, mirrorOpts = {}) {
    const targets = this.computeMirrorTargets(x, y, z, mirrorOpts);
    const resolvedColor = nextColor == null ? null : parseColorToInt(nextColor);
    const changes = [];
    for (const [tx, ty, tz] of targets) {
      const prevColor = this.get(tx, ty, tz);
      if (prevColor === resolvedColor) continue;
      this.set(tx, ty, tz, resolvedColor);
      changes.push({ x: tx, y: ty, z: tz, prevColor, nextColor: resolvedColor });
    }
    return changes;
  }

  fillBoxWithUndo(ax, ay, az, bx, by, bz, nextColor, mirrorOpts = {}) {
    const minX = Math.max(0, Math.min(ax, bx));
    const maxX = Math.min(this.sizeX - 1, Math.max(ax, bx));
    const minY = Math.max(0, Math.min(ay, by));
    const maxY = Math.min(this.sizeY - 1, Math.max(ay, by));
    const minZ = Math.max(0, Math.min(az, bz));
    const maxZ = Math.min(this.sizeZ - 1, Math.max(az, bz));

    const resolvedColor = nextColor == null ? null : parseColorToInt(nextColor);
    const seen = new Set();
    const changes = [];

    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          const targets = this.computeMirrorTargets(x, y, z, mirrorOpts);
          for (const [tx, ty, tz] of targets) {
            const k = packVoxelKey(tx, ty, tz);
            if (seen.has(k)) continue;
            seen.add(k);
            const prevColor = this.get(tx, ty, tz);
            if (prevColor === resolvedColor) continue;
            this.set(tx, ty, tz, resolvedColor);
            changes.push({ x: tx, y: ty, z: tz, prevColor, nextColor: resolvedColor });
          }
        }
      }
    }
    return changes;
  }

  floodPaintWithUndo(startX, startY, startZ, nextColor, { mirrorX = false, mirrorZ = false, maxCount = 8192 } = {}) {
    if (!this.inBounds(startX, startY, startZ)) return [];
    const sourceColor = this.get(startX, startY, startZ);
    if (sourceColor == null) return [];
    const targetColor = parseColorToInt(nextColor);
    if (sourceColor === targetColor) return [];

    const visited = new Set([packVoxelKey(startX, startY, startZ)]);
    const queue = [[startX, startY, startZ]];
    const changes = [];
    const changedKeys = new Set();
    const dirs = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ];

    let head = 0;
    while (head < queue.length && visited.size <= maxCount) {
      const [cx, cy, cz] = queue[head++];
      const targets = this.computeMirrorTargets(cx, cy, cz, { mirrorX, mirrorZ });
      for (const [tx, ty, tz] of targets) {
        const tk = packVoxelKey(tx, ty, tz);
        if (changedKeys.has(tk)) continue;
        const cur = this.get(tx, ty, tz);
        if (cur == null || cur === targetColor) continue;
        if (tx === cx && ty === cy && tz === cz ? true : cur === sourceColor) {
          this.set(tx, ty, tz, targetColor);
          changedKeys.add(tk);
          changes.push({ x: tx, y: ty, z: tz, prevColor: cur, nextColor: targetColor });
        }
      }

      for (const [dx, dy, dz] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        const nz = cz + dz;
        if (!this.inBounds(nx, ny, nz)) continue;
        const nk = packVoxelKey(nx, ny, nz);
        if (visited.has(nk)) continue;
        if (this.get(nx, ny, nz) === sourceColor) {
          visited.add(nk);
          queue.push([nx, ny, nz]);
        }
      }
    }

    return changes;
  }

  applyUndoChanges(changes, direction = 'redo') {
    if (!Array.isArray(changes) || !changes.length) return;
    for (const ch of changes) {
      const c = direction === 'undo' ? ch.prevColor : ch.nextColor;
      this.set(ch.x, ch.y, ch.z, c);
    }
  }

  resize(nextX, nextY, nextZ) {
    const sx = clampGridDim(nextX, this.sizeX);
    const sy = clampGridDim(nextY, this.sizeY);
    const sz = clampGridDim(nextZ, this.sizeZ);
    const dx = Math.floor((sx - this.sizeX) / 2);
    const dz = Math.floor((sz - this.sizeZ) / 2);
    const nextCells = new Map();
    for (const [key, col] of this.cells.entries()) {
      const [x, y, z] = unpackVoxelKey(key);
      const nx = x + dx;
      const ny = y;
      const nz = z + dz;
      if (nx >= 0 && nx < sx && ny >= 0 && ny < sy && nz >= 0 && nz < sz) {
        nextCells.set(packVoxelKey(nx, ny, nz), col);
      }
    }
    this.sizeX = sx;
    this.sizeY = sy;
    this.sizeZ = sz;
    this.cells = nextCells;
  }

  toData() {
    const voxels = [];
    for (const [key, col] of this.cells.entries()) {
      const [x, y, z] = unpackVoxelKey(key);
      voxels.push([x, y, z, col]);
    }
    return {
      format: 'made3d-boxel-data',
      version: 1,
      sizeX: this.sizeX,
      sizeY: this.sizeY,
      sizeZ: this.sizeZ,
      palette: [...this.palette],
      voxels,
    };
  }

  static fromData(raw) {
    if (!raw || typeof raw !== 'object') {
      return new VoxelGrid();
    }
    const grid = new VoxelGrid({
      sizeX: raw.sizeX ?? raw.size ?? 24,
      sizeY: raw.sizeY ?? raw.height ?? raw.size ?? 24,
      sizeZ: raw.sizeZ ?? raw.size ?? 24,
      palette: raw.palette,
    });
    if (Array.isArray(raw.voxels)) {
      for (const entry of raw.voxels) {
        if (!Array.isArray(entry) || entry.length < 4) continue;
        grid.set(entry[0] | 0, entry[1] | 0, entry[2] | 0, entry[3]);
      }
    } else if (raw.voxels && typeof raw.voxels === 'object') {
      for (const [k, col] of Object.entries(raw.voxels)) {
        const parts = String(k).split(',');
        if (parts.length !== 3) continue;
        grid.set(parts[0] | 0, parts[1] | 0, parts[2] | 0, col);
      }
    }
    return grid;
  }
}

export function countBoxelVoxels(boxelData) {
  if (!boxelData || typeof boxelData !== 'object') return 0;
  if (Array.isArray(boxelData.voxels)) return boxelData.voxels.length;
  if (boxelData.voxels && typeof boxelData.voxels === 'object') {
    return Object.keys(boxelData.voxels).length;
  }
  return 0;
}

export function compileGreedyVoxelMesh(grid) {
  const dims = [grid.sizeX, grid.sizeY, grid.sizeZ];
  const offX = grid.offsetX;
  const offZ = grid.offsetZ;
  const positions = [];
  const normals = [];
  const colors = [];
  const uvs = [];
  const indices = [];

  const getCell = (x, y, z) => {
    if (x < 0 || x >= dims[0] || y < 0 || y >= dims[1] || z < 0 || z >= dims[2]) {
      return -1;
    }
    const key = packVoxelKey(x, y, z);
    return grid.cells.has(key) ? grid.cells.get(key) : -1;
  };

  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3;
    const v = (d + 2) % 3;
    const x = [0, 0, 0];
    const q = [0, 0, 0];
    q[d] = 1;

    const mask = new Int32Array(dims[u] * dims[v]);

    for (x[d] = -1; x[d] < dims[d]; ) {
      // Construir máscara 2D para esta rebanada (positivo si a!=empty y b==empty, negativo codificado con bit signo si b!=empty y a==empty)
      let n = 0;
      let anyVisible = false;
      for (x[v] = 0; x[v] < dims[v]; x[v]++) {
        for (x[u] = 0; x[u] < dims[u]; x[u]++) {
          const a = x[d] >= 0 ? getCell(x[0], x[1], x[2]) : -1;
          const b = x[d] < dims[d] - 1 ? getCell(x[0] + q[0], x[1] + q[1], x[2] + q[2]) : -1;
          if ((a >= 0) === (b >= 0)) {
            mask[n++] = 0;
          } else if (a >= 0) {
            // Cara positiva (+d) con color a
            mask[n++] = (a & 0xffffff) + 1;
            anyVisible = true;
          } else {
            // Cara negativa (-d) con color b
            mask[n++] = -((b & 0xffffff) + 1);
            anyVisible = true;
          }
        }
      }

      x[d]++;
      if (!anyVisible) continue;

      n = 0;
      for (let j = 0; j < dims[v]; j++) {
        for (let i = 0; i < dims[u]; ) {
          const c = mask[n];
          if (c !== 0) {
            let w = 1;
            while (i + w < dims[u] && mask[n + w] === c) {
              w++;
            }

            let h = 1;
            let done = false;
            while (j + h < dims[v]) {
              for (let k = 0; k < w; k++) {
                if (mask[n + k + h * dims[u]] !== c) {
                  done = true;
                  break;
                }
              }
              if (done) break;
              h++;
            }

            x[u] = i;
            x[v] = j;

            const du = [0, 0, 0];
            const dv = [0, 0, 0];
            du[u] = w;
            dv[v] = h;

            const p0x = x[0] + offX;
            const p0y = x[1];
            const p0z = x[2] + offZ;

            const isPositive = c > 0;
            const rgb = (isPositive ? c - 1 : -c - 1) & 0xffffff;
            const cr = ((rgb >> 16) & 0xff) / 255;
            const cg = ((rgb >> 8) & 0xff) / 255;
            const cb = (rgb & 0xff) / 255;

            const nx = d === 0 ? (isPositive ? 1 : -1) : 0;
            const ny = d === 1 ? (isPositive ? 1 : -1) : 0;
            const nz = d === 2 ? (isPositive ? 1 : -1) : 0;

            const base = positions.length / 3;
            positions.push(
              p0x, p0y, p0z,
              p0x + du[0], p0y + du[1], p0z + du[2],
              p0x + du[0] + dv[0], p0y + du[1] + dv[1], p0z + du[2] + dv[2],
              p0x + dv[0], p0y + dv[1], p0z + dv[2]
            );
            for (let vi = 0; vi < 4; vi++) {
              normals.push(nx, ny, nz);
              colors.push(cr, cg, cb);
            }
            uvs.push(0, 0, w, 0, w, h, 0, h);

            if (isPositive) {
              indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
            } else {
              indices.push(base, base + 3, base + 2, base, base + 2, base + 1);
            }

            for (let l = 0; l < h; l++) {
              for (let k = 0; k < w; k++) {
                mask[n + k + l * dims[u]] = 0;
              }
            }

            i += w;
            n += w;
          } else {
            i++;
            n++;
          }
        }
      }
    }
  }

  const geometry = new Geometry();
  geometry.setAttribute('position', new Float32Array(positions), 3);
  geometry.setAttribute('normal', new Float32Array(normals), 3);
  geometry.setAttribute('color', new Float32Array(colors), 3);
  geometry.setAttribute('uv', new Float32Array(uvs), 2);
  geometry.setIndex(indices);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return {
    geometry,
    vertexCount: geometry.vertexCount,
    triangleCount: geometry.triangleCount,
    voxelCount: grid.count,
  };
}

// Raycasting DDA 3D exacto (Amanatides & Woo) sobre la cuadrícula Boxel + plano de suelo Y=floorY
export function raycastVoxelGrid(
  grid,
  rayOrigin,
  rayDir,
  { floorY = 0, includeFloor = true } = {}
) {
  const ox = rayOrigin.x - grid.offsetX;
  const oy = rayOrigin.y;
  const oz = rayOrigin.z - grid.offsetZ;

  const dx = rayDir.x;
  const dy = rayDir.y;
  const dz = rayDir.z;

  const minX = 0;
  const minY = 0;
  const minZ = 0;
  const maxX = grid.sizeX;
  const maxY = grid.sizeY;
  const maxZ = grid.sizeZ;

  const invX = Math.abs(dx) > 1e-8 ? 1 / dx : Infinity;
  const invY = Math.abs(dy) > 1e-8 ? 1 / dy : Infinity;
  const invZ = Math.abs(dz) > 1e-8 ? 1 / dz : Infinity;

  let tMin = 0;
  let tMax = Infinity;
  let entryNormal = [0, 1, 0];

  const slab = (o, inv, lo, hi, axis) => {
    if (!Number.isFinite(inv)) {
      return o >= lo && o <= hi;
    }
    let t1 = (lo - o) * inv;
    let t2 = (hi - o) * inv;
    let nSign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      nSign = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      entryNormal = [0, 0, 0];
      entryNormal[axis] = nSign;
    }
    if (t2 < tMax) {
      tMax = t2;
    }
    return tMin <= tMax;
  };

  const hitsBox =
    slab(ox, invX, minX, maxX, 0) &&
    slab(oy, invY, minY, maxY, 1) &&
    slab(oz, invZ, minZ, maxZ, 2) &&
    tMax >= 0;

  if (hitsBox && grid.count > 0) {
    const startT = Math.max(0, tMin) + 1e-4;
    let ix = Math.floor(ox + dx * startT);
    let iy = Math.floor(oy + dy * startT);
    let iz = Math.floor(oz + dz * startT);

    const stepX = dx >= 0 ? 1 : -1;
    const stepY = dy >= 0 ? 1 : -1;
    const stepZ = dz >= 0 ? 1 : -1;

    const tDeltaX = Number.isFinite(invX) ? Math.abs(invX) : Infinity;
    const tDeltaY = Number.isFinite(invY) ? Math.abs(invY) : Infinity;
    const tDeltaZ = Number.isFinite(invZ) ? Math.abs(invZ) : Infinity;

    let tMaxX = Number.isFinite(invX)
      ? ((ix + (stepX > 0 ? 1 : 0) - ox) * invX)
      : Infinity;
    let tMaxY = Number.isFinite(invY)
      ? ((iy + (stepY > 0 ? 1 : 0) - oy) * invY)
      : Infinity;
    let tMaxZ = Number.isFinite(invZ)
      ? ((iz + (stepZ > 0 ? 1 : 0) - oz) * invZ)
      : Infinity;

    let nx = entryNormal[0];
    let ny = entryNormal[1];
    let nz = entryNormal[2];
    const maxSteps = grid.sizeX + grid.sizeY + grid.sizeZ + 8;

    for (let s = 0; s < maxSteps; s++) {
      if (ix >= 0 && ix < maxX && iy >= 0 && iy < maxY && iz >= 0 && iz < maxZ) {
        const hitColor = grid.get(ix, iy, iz);
        if (hitColor != null) {
          const placeX = ix + nx;
          const placeY = iy + ny;
          const placeZ = iz + nz;
          return {
            hit: true,
            type: 'voxel',
            x: ix,
            y: iy,
            z: iz,
            nx,
            ny,
            nz,
            placeX: grid.inBounds(placeX, placeY, placeZ) ? placeX : ix,
            placeY: grid.inBounds(placeX, placeY, placeZ) ? placeY : iy,
            placeZ: grid.inBounds(placeX, placeY, placeZ) ? placeZ : iz,
            canPlace: grid.inBounds(placeX, placeY, placeZ),
            color: hitColor,
          };
        }
      } else if (
        (stepX > 0 && ix >= maxX) ||
        (stepX < 0 && ix < 0) ||
        (stepY > 0 && iy >= maxY) ||
        (stepY < 0 && iy < 0) ||
        (stepZ > 0 && iz >= maxZ) ||
        (stepZ < 0 && iz < 0)
      ) {
        break;
      }

      if (tMaxX < tMaxY) {
        if (tMaxX < tMaxZ) {
          ix += stepX;
          tMaxX += tDeltaX;
          nx = -stepX;
          ny = 0;
          nz = 0;
        } else {
          iz += stepZ;
          tMaxZ += tDeltaZ;
          nx = 0;
          ny = 0;
          nz = -stepZ;
        }
      } else if (tMaxY < tMaxZ) {
        iy += stepY;
        tMaxY += tDeltaY;
        nx = 0;
        ny = -stepY;
        nz = 0;
      } else {
        iz += stepZ;
        tMaxZ += tDeltaZ;
        nx = 0;
        ny = 0;
        nz = -stepZ;
      }
    }
  }

  if (includeFloor && Math.abs(dy) > 1e-6) {
    const tPlane = (floorY - oy) / dy;
    if (tPlane > 0) {
      const fx = Math.floor(ox + dx * tPlane);
      const fz = Math.floor(oz + dz * tPlane);
      const fy = Math.max(0, Math.min(grid.sizeY - 1, Math.round(floorY)));
      if (fx >= 0 && fx < grid.sizeX && fz >= 0 && fz < grid.sizeZ) {
        return {
          hit: true,
          type: 'floor',
          x: fx,
          y: fy,
          z: fz,
          nx: 0,
          ny: 1,
          nz: 0,
          placeX: fx,
          placeY: fy,
          placeZ: fz,
          canPlace: true,
          color: null,
        };
      }
    }
  }

  return null;
}

export function createBoxelTemplateData(template = 'voxel-pedestal') {
  if (template === 'voxel-empty') {
    return new VoxelGrid({ sizeX: 24, sizeY: 24, sizeZ: 24 }).toData();
  }
  if (template === 'voxel-compact') {
    const grid = new VoxelGrid({ sizeX: 16, sizeY: 16, sizeZ: 16 });
    const cx = 7;
    const cz = 7;
    for (let x = cx; x <= cx + 1; x++) {
      for (let z = cz; z <= cz + 1; z++) {
        for (let y = 0; y <= 1; y++) {
          grid.set(x, y, z, '#f59e0b');
        }
      }
    }
    return grid.toData();
  }
  if (template === 'voxel-large') {
    const grid = new VoxelGrid({ sizeX: 32, sizeY: 32, sizeZ: 32 });
    const cx = 15;
    const cz = 15;
    for (let x = cx - 1; x <= cx + 2; x++) {
      for (let z = cz - 1; z <= cz + 2; z++) {
        grid.set(x, 0, z, '#334155');
      }
    }
    for (let x = cx; x <= cx + 1; x++) {
      for (let z = cz; z <= cz + 1; z++) {
        grid.set(x, 1, z, '#38bdf8');
        grid.set(x, 2, z, '#f59e0b');
      }
    }
    return grid.toData();
  }

  // Default: 'voxel-pedestal' (24x24x24) con mini totem/bloque inicial colorido
  const grid = new VoxelGrid({ sizeX: 24, sizeY: 24, sizeZ: 24 });
  for (let x = 10; x <= 13; x++) {
    for (let z = 10; z <= 13; z++) {
      grid.set(x, 0, z, '#334155');
    }
  }
  for (let x = 11; x <= 12; x++) {
    for (let z = 11; z <= 12; z++) {
      grid.set(x, 1, z, '#f59e0b');
      grid.set(x, 2, z, '#f59e0b');
      grid.set(x, 3, z, '#fbbf24');
    }
  }
  return grid.toData();
}

export function buildBoxelPreviewSceneData(boxelData, projectName = 'Modelo Boxel') {
  const grid = VoxelGrid.fromData(boxelData);
  const compiled = compileGreedyVoxelMesh(grid);
  const bb = compiled.geometry.getBoundingBox();

  let camPos = [12, 10, 14];
  let camTarget = [0, 1.5, 0];
  if (grid.count > 0 && bb) {
    const cx = (bb.min.x + bb.max.x) * 0.5;
    const cy = (bb.min.y + bb.max.y) * 0.5;
    const cz = (bb.min.z + bb.max.z) * 0.5;
    const sx = bb.max.x - bb.min.x;
    const sy = bb.max.y - bb.min.y;
    const sz = bb.max.z - bb.min.z;
    const span = Math.max(4, Math.hypot(sx, sy, sz));
    camTarget = [cx, cy, cz];
    camPos = [cx + span * 1.15, cy + span * 0.82, cz + span * 1.25];
  }

  const scene = new Scene();
  const userObjects = [];
  if (compiled.vertexCount > 0) {
    const mat = new StandardMaterial({
      name: 'Material Boxel',
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.04,
      side: 'front',
    });
    const mesh = new Mesh(compiled.geometry, mat);
    mesh.name = String(projectName || 'Modelo Boxel').trim() || 'Modelo Boxel';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    userObjects.push(mesh);
  }

  const fakeStore = {
    grid: null,
    floor: null,
    userObjects,
    spinObjects: new Set(),
    selected: null,
    selectedList: [],
    animations: [],
    objectCounter: userObjects.length,
    folderCounter: 0,
    cameraCounter: 0,
    lightCounter: 0,
  };
  const fakeViewport = {
    scene,
    renderer: null,
    perspCam: { fov: 46, position: { toArray: () => camPos } },
    orthoCam: null,
    camera: { isPerspectiveCamera: true, fov: 46, position: { toArray: () => camPos } },
    controls: { target: { toArray: () => camTarget } },
    orthoHalfH: 8,
  };
  const fakeLighting = {
    ambientLight: { intensity: 0.48 },
    dirLight: {
      visible: true,
      intensity: 1.85,
      color: { getHex: () => 0xfff5e4 },
      castShadow: true,
      shadow: { mapSize: 1024, autoQuality: true, radius: 1.25 },
      position: { toArray: () => [18, 28, 16] },
    },
    pointLight: {
      visible: false,
      intensity: 0,
      color: { getHex: () => 0xffffff },
      castShadow: false,
      shadow: { mapSize: 1024, autoQuality: true, radius: 1.25 },
      position: { toArray: () => [-12, 12, -12] },
    },
    bgMode: 'solid',
    fogColorHex: '#0b0d12',
    fogEnabled: false,
    fogFar: 90,
    neutralMode: false,
    orbitLight: false,
  };

  const sceneData = serializeStudioScene({
    viewport: fakeViewport,
    sceneStore: fakeStore,
    lighting: fakeLighting,
    cameraView: {},
    timeline: null,
    environment: { preset: 'none', intensity: 0.5 },
  });
  sceneData.version = PROJECT_FORMAT_VERSION;
  sceneData.stage.floorVisible = false;
  sceneData.stage.gridVisible = true;
  return sceneData;
}
