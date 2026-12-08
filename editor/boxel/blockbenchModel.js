import {
  Color,
  Geometry,
  Mesh,
  Object3D,
  Scene,
  StandardMaterial,
  Texture,
} from '../../made3d.module.js';
import { PROJECT_FORMAT_VERSION } from '../project/serializer/buffers.js';
import { serializeStudioScene } from '../project/serializer/sceneGraph.js';
import { DEFAULT_BOXEL_PALETTE, parseColorToInt, intToHexColor } from './voxelGrid.js';

export const BOXEL_UNIT = 1 / 16; // 16 píxeles de Blockbench = 1 bloque / 1 metro en Made3D
export const DEFAULT_TEX_SIZE = 64;

export function snapBlockbenchValue(val, step = 1) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  const s = Number(step);
  if (!Number.isFinite(s) || s <= 0) return Number(n.toFixed(4));
  const snapped = Math.round(n / s) * s;
  return Number(snapped.toFixed(4));
}

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function cloneVec3Tuple(arr, fallback = [0, 0, 0]) {
  return [
    Number.isFinite(Number(arr?.[0])) ? Number(arr[0]) : fallback[0],
    Number.isFinite(Number(arr?.[1])) ? Number(arr[1]) : fallback[1],
    Number.isFinite(Number(arr?.[2])) ? Number(arr[2]) : fallback[2],
  ];
}

export function normalizeCube(raw = {}, index = 0) {
  const f = cloneVec3Tuple(raw.from, [-4, 0, -4]);
  const t = cloneVec3Tuple(raw.to, [4, 8, 4]);
  const from = [Math.min(f[0], t[0]), Math.min(f[1], t[1]), Math.min(f[2], t[2])];
  const to = [Math.max(f[0], t[0]), Math.max(f[1], t[1]), Math.max(f[2], t[2])];
  const center = [
    (from[0] + to[0]) * 0.5,
    (from[1] + to[1]) * 0.5,
    (from[2] + to[2]) * 0.5,
  ];
  const pivot = raw.pivot
    ? cloneVec3Tuple(raw.pivot, center)
    : raw.origin
      ? cloneVec3Tuple(raw.origin, center)
      : center;
  const rotation = cloneVec3Tuple(raw.rotation, [0, 0, 0]);
  const uvOffset = [
    Math.max(0, Math.round(Number(raw.uvOffset?.[0] ?? raw.uv_offset?.[0] ?? 0) || 0)),
    Math.max(0, Math.round(Number(raw.uvOffset?.[1] ?? raw.uv_offset?.[1] ?? 0) || 0)),
  ];
  return {
    id: String(raw.id || raw.uuid || uid('cube')),
    name: String(raw.name || `cubo_${index + 1}`).trim() || `cubo_${index + 1}`,
    groupId: raw.groupId ? String(raw.groupId) : null,
    from,
    to,
    pivot,
    rotation,
    inflate: Number.isFinite(Number(raw.inflate)) ? Number(raw.inflate) : 0,
    uvOffset,
    mirrorUV: Boolean(raw.mirrorUV ?? raw.mirror_uv),
    color: intToHexColor(parseColorToInt(raw.color, 0xcbd5e1)),
    faces: raw.faces && typeof raw.faces === 'object' ? JSON.parse(JSON.stringify(raw.faces)) : null,
    visible: raw.visible !== false,
  };
}

export function normalizeGroup(raw = {}, index = 0) {
  return {
    id: String(raw.id || raw.uuid || uid('grp')),
    name: String(raw.name || `grupo_${index + 1}`).trim() || `grupo_${index + 1}`,
    parentId: raw.parentId ? String(raw.parentId) : null,
    pivot: cloneVec3Tuple(raw.pivot ?? raw.origin, [0, 0, 0]),
    rotation: cloneVec3Tuple(raw.rotation, [0, 0, 0]),
    visible: raw.visible !== false,
    collapsed: Boolean(raw.collapsed),
  };
}

// Calcula las UVs estilo Blockbench Box-UV en píxeles de textura [u1, v1, u2, v2]
export function computeBoxFaceUVs(cube, texW = DEFAULT_TEX_SIZE, texH = DEFAULT_TEX_SIZE) {
  const dx = Math.max(1, Math.round(Math.abs(cube.to[0] - cube.from[0])));
  const dy = Math.max(1, Math.round(Math.abs(cube.to[1] - cube.from[1])));
  const dz = Math.max(1, Math.round(Math.abs(cube.to[2] - cube.from[2])));
  const u = Math.max(0, Math.round(cube.uvOffset?.[0] || 0));
  const v = Math.max(0, Math.round(cube.uvOffset?.[1] || 0));

  const clampRect = ([u1, v1, u2, v2]) => [
    Math.max(0, Math.min(texW, u1)),
    Math.max(0, Math.min(texH, v1)),
    Math.max(0, Math.min(texW, u2)),
    Math.max(0, Math.min(texH, v2)),
  ];

  // Convención estándar Blockbench / Minecraft Bedrock Box UV:
  // arriba (+Y), abajo (-Y), derecha (+X east), frente (+Z south), izquierda (-X west), atrás (-Z north)
  let up = [u + dz, v, u + dz + dx, v + dz];
  let down = [u + dz + dx, v + dz, u + dz + dx + dx, v]; // invertido V como en MC/Blockbench
  let east = [u, v + dz, u + dz, v + dz + dy];
  let south = [u + dz, v + dz, u + dz + dx, v + dz + dy];
  let west = [u + dz + dx, v + dz, u + dz + dx + dz, v + dz + dy];
  let north = [u + dz + dx + dz, v + dz, u + dz + dx + dz + dx, v + dz + dy];

  if (cube.mirrorUV) {
    const flip = ([a, b, c, d]) => [c, b, a, d];
    up = flip(up);
    down = flip(down);
    const oldEast = east;
    east = flip(west);
    west = flip(oldEast);
    south = flip(south);
    north = flip(north);
  }

  // Si existen caras personalizadas explícitas válidas (ej. de un .bbmodel per-face UV), respetarlas
  const pick = (name, defRect) => {
    const custom = cube.faces?.[name]?.uv;
    if (Array.isArray(custom) && custom.length === 4 && custom.every((n) => Number.isFinite(Number(n)))) {
      return clampRect([Number(custom[0]), Number(custom[1]), Number(custom[2]), Number(custom[3])]);
    }
    return clampRect(defRect);
  };

  return {
    up: pick('up', up),
    down: pick('down', down),
    east: pick('east', east),
    west: pick('west', west),
    south: pick('south', south),
    north: pick('north', north),
  };
}

export function packCubeUVOffsets(cubes = [], texW = DEFAULT_TEX_SIZE, texH = DEFAULT_TEX_SIZE) {
  let cursorX = 0;
  let cursorY = 0;
  let shelfH = 0;
  for (const cube of cubes) {
    const dx = Math.max(1, Math.round(Math.abs(cube.to[0] - cube.from[0])));
    const dy = Math.max(1, Math.round(Math.abs(cube.to[1] - cube.from[1])));
    const dz = Math.max(1, Math.round(Math.abs(cube.to[2] - cube.from[2])));
    const boxW = Math.max(2, 2 * dz + 2 * dx);
    const boxH = Math.max(2, dz + dy);

    if (cursorX > 0 && cursorX + boxW > texW) {
      cursorX = 0;
      cursorY += shelfH + 1;
      shelfH = 0;
    }
    if (cursorY + boxH > texH) {
      cursorY = Math.max(0, texH - boxH);
    }
    cube.uvOffset = [Math.min(Math.max(0, texW - 2), cursorX), Math.min(Math.max(0, texH - 2), cursorY)];
    cube.faces = null;
    cursorX += boxW + 1;
    shelfH = Math.max(shelfH, boxH);
  }
}

export function findFreeUvSlot(cubes = [], dx = 4, dy = 4, dz = 4, texW = DEFAULT_TEX_SIZE, texH = DEFAULT_TEX_SIZE) {
  const boxW = Math.max(2, 2 * Math.max(1, Math.round(dz)) + 2 * Math.max(1, Math.round(dx)));
  const boxH = Math.max(2, Math.max(1, Math.round(dz)) + Math.max(1, Math.round(dy)));
  const rects = cubes.map((c) => {
    const cdx = Math.max(1, Math.round(Math.abs(c.to[0] - c.from[0])));
    const cdy = Math.max(1, Math.round(Math.abs(c.to[1] - c.from[1])));
    const cdz = Math.max(1, Math.round(Math.abs(c.to[2] - c.from[2])));
    const u = Math.max(0, Math.round(c.uvOffset?.[0] || 0));
    const v = Math.max(0, Math.round(c.uvOffset?.[1] || 0));
    return [u, v, u + 2 * cdz + 2 * cdx, v + cdz + cdy];
  });

  for (let y = 0; y <= Math.max(0, texH - boxH); y += 2) {
    for (let x = 0; x <= Math.max(0, texW - boxW); x += 2) {
      const rx2 = x + boxW;
      const ry2 = y + boxH;
      const overlaps = rects.some(
        ([ax1, ay1, ax2, ay2]) => x < ax2 && rx2 > ax1 && y < ay2 && ry2 > ay1
      );
      if (!overlaps) return [x, y];
    }
  }
  return [0, 0];
}

// Construye la geometría de un cubo Blockbench relativa a su pivote (en metros Made3D = px / 16)
export function buildCubeGeometry(cube, texW = DEFAULT_TEX_SIZE, texH = DEFAULT_TEX_SIZE) {
  const inf = Number(cube.inflate) || 0;
  const piv = cube.pivot || [0, 0, 0];
  const minX = (cube.from[0] - inf - piv[0]) * BOXEL_UNIT;
  const minY = (cube.from[1] - inf - piv[1]) * BOXEL_UNIT;
  const minZ = (cube.from[2] - inf - piv[2]) * BOXEL_UNIT;
  const maxX = (cube.to[0] + inf - piv[0]) * BOXEL_UNIT;
  const maxY = (cube.to[1] + inf - piv[1]) * BOXEL_UNIT;
  const maxZ = (cube.to[2] + inf - piv[2]) * BOXEL_UNIT;

  const faceUVs = computeBoxFaceUVs(cube, texW, texH);
  const toUv = (uPx, vPx) => [uPx / texW, 1 - vPx / texH];

  // Caras CCW vistas desde afuera: [tl, bl, br, tr] + normal + rect UV [u1, v1, u2, v2]
  const defs = [
    {
      name: 'south', // +Z (frente)
      n: [0, 0, 1],
      corners: [
        [minX, maxY, maxZ],
        [minX, minY, maxZ],
        [maxX, minY, maxZ],
        [maxX, maxY, maxZ],
      ],
      uv: faceUVs.south,
    },
    {
      name: 'north', // -Z (atrás)
      n: [0, 0, -1],
      corners: [
        [maxX, maxY, minZ],
        [maxX, minY, minZ],
        [minX, minY, minZ],
        [minX, maxY, minZ],
      ],
      uv: faceUVs.north,
    },
    {
      name: 'east', // +X (derecha)
      n: [1, 0, 0],
      corners: [
        [maxX, maxY, maxZ],
        [maxX, minY, maxZ],
        [maxX, minY, minZ],
        [maxX, maxY, minZ],
      ],
      uv: faceUVs.east,
    },
    {
      name: 'west', // -X (izquierda)
      n: [-1, 0, 0],
      corners: [
        [minX, maxY, minZ],
        [minX, minY, minZ],
        [minX, minY, maxZ],
        [minX, maxY, maxZ],
      ],
      uv: faceUVs.west,
    },
    {
      name: 'up', // +Y (arriba)
      n: [0, 1, 0],
      corners: [
        [minX, maxY, minZ],
        [minX, maxY, maxZ],
        [maxX, maxY, maxZ],
        [maxX, maxY, minZ],
      ],
      uv: faceUVs.up,
    },
    {
      name: 'down', // -Y (abajo)
      n: [0, -1, 0],
      corners: [
        [minX, minY, maxZ],
        [minX, minY, minZ],
        [maxX, minY, minZ],
        [maxX, minY, maxZ],
      ],
      uv: faceUVs.down,
    },
  ];

  const pos = [];
  const nor = [];
  const uvs = [];
  const idx = [];

  for (let fi = 0; fi < defs.length; fi++) {
    const f = defs[fi];
    const base = fi * 4;
    const [u1, v1, u2, v2] = f.uv;
    // 0: top-left, 1: bottom-left, 2: bottom-right, 3: top-right
    const faceCoords = [
      toUv(u1, v1),
      toUv(u1, v2),
      toUv(u2, v2),
      toUv(u2, v1),
    ];
    for (let ci = 0; ci < 4; ci++) {
      pos.push(f.corners[ci][0], f.corners[ci][1], f.corners[ci][2]);
      nor.push(f.n[0], f.n[1], f.n[2]);
      uvs.push(faceCoords[ci][0], faceCoords[ci][1]);
    }
    // CCW: (0, 1, 2) y (0, 2, 3)
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const geo = new Geometry();
  geo.setAttribute('position', new Float32Array(pos), 3);
  geo.setAttribute('normal', new Float32Array(nor), 3);
  geo.setAttribute('uv', new Float32Array(uvs), 2);
  geo.setIndex(idx);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export class PixelTextureBuffer {
  constructor(width = DEFAULT_TEX_SIZE, height = DEFAULT_TEX_SIZE, pixels = null) {
    this.width = Math.max(8, Math.min(256, Math.round(Number(width) || DEFAULT_TEX_SIZE)));
    this.height = Math.max(8, Math.min(256, Math.round(Number(height) || DEFAULT_TEX_SIZE)));
    const expected = this.width * this.height * 4;
    if (pixels instanceof Uint8ClampedArray && pixels.length === expected) {
      this.pixels = new Uint8ClampedArray(pixels);
    } else {
      this.pixels = new Uint8ClampedArray(expected);
      this.fillBase(0xcbd5e1, 255);
    }
  }

  fillBase(color = 0xcbd5e1, alpha = 255) {
    const c = parseColorToInt(color, 0xcbd5e1);
    const r = (c >> 16) & 0xff;
    const g = (c >> 8) & 0xff;
    const b = c & 0xff;
    for (let i = 0; i < this.pixels.length; i += 4) {
      this.pixels[i] = r;
      this.pixels[i + 1] = g;
      this.pixels[i + 2] = b;
      this.pixels[i + 3] = alpha;
    }
  }

  inBounds(x, y) {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  getPixel(x, y) {
    const px = x | 0;
    const py = y | 0;
    if (!this.inBounds(px, py)) return null;
    const i = (py * this.width + px) * 4;
    return [this.pixels[i], this.pixels[i + 1], this.pixels[i + 2], this.pixels[i + 3]];
  }

  getPixelHex(x, y) {
    const rgba = this.getPixel(x, y);
    if (!rgba) return '#cbd5e1';
    return intToHexColor((rgba[0] << 16) | (rgba[1] << 8) | rgba[2]);
  }

  setPixel(x, y, color, alpha = 255) {
    const px = x | 0;
    const py = y | 0;
    if (!this.inBounds(px, py)) return false;
    const c = parseColorToInt(color, 0xf59e0b);
    const r = (c >> 16) & 0xff;
    const g = (c >> 8) & 0xff;
    const b = c & 0xff;
    const i = (py * this.width + px) * 4;
    if (
      this.pixels[i] === r &&
      this.pixels[i + 1] === g &&
      this.pixels[i + 2] === b &&
      this.pixels[i + 3] === alpha
    ) {
      return false;
    }
    this.pixels[i] = r;
    this.pixels[i + 1] = g;
    this.pixels[i + 2] = b;
    this.pixels[i + 3] = alpha;
    return true;
  }

  paintBrush(x, y, color, radius = 1, alpha = 255) {
    const r = Math.max(1, Math.min(4, Math.round(Number(radius) || 1)));
    const half = Math.floor((r - 1) / 2);
    let changed = false;
    for (let dy = -half; dy < r - half; dy++) {
      for (let dx = -half; dx < r - half; dx++) {
        if (this.setPixel((x | 0) + dx, (y | 0) + dy, color, alpha)) {
          changed = true;
        }
      }
    }
    return changed;
  }

  fillRect(u1, v1, u2, v2, color, shadeEdge = false) {
    const x0 = Math.max(0, Math.min(Math.round(u1), Math.round(u2)));
    const x1 = Math.min(this.width, Math.max(Math.round(u1), Math.round(u2)));
    const y0 = Math.max(0, Math.min(Math.round(v1), Math.round(v2)));
    const y1 = Math.min(this.height, Math.max(Math.round(v1), Math.round(v2)));
    const baseInt = parseColorToInt(color, 0xcbd5e1);
    const br = (baseInt >> 16) & 0xff;
    const bg = (baseInt >> 8) & 0xff;
    const bb = baseInt & 0xff;
    let changed = false;
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        let rgb = baseInt;
        if (shadeEdge && (px === x0 || py === y0)) {
          const factor = 1.08;
          rgb =
            (Math.min(255, Math.round(br * factor)) << 16) |
            (Math.min(255, Math.round(bg * factor)) << 8) |
            Math.min(255, Math.round(bb * factor));
        } else if (shadeEdge && (px === x1 - 1 || py === y1 - 1)) {
          const factor = 0.88;
          rgb =
            (Math.round(br * factor) << 16) |
            (Math.round(bg * factor) << 8) |
            Math.round(bb * factor);
        }
        if (this.setPixel(px, py, rgb, 255)) changed = true;
      }
    }
    return changed;
  }

  fillCubeFaces(cube, color = null, shadeEdge = true) {
    const faceUVs = computeBoxFaceUVs(cube, this.width, this.height);
    const targetColor = color || cube.color || '#cbd5e1';
    let changed = false;
    for (const key of ['up', 'down', 'north', 'south', 'east', 'west']) {
      const [u1, v1, u2, v2] = faceUVs[key];
      const baseInt = parseColorToInt(targetColor, 0xcbd5e1);
      // Leve sombreado Blockbench por dirección de cara (arriba más claro, abajo más oscuro)
      const factor = key === 'up' ? 1.07 : key === 'down' ? 0.78 : key === 'east' || key === 'west' ? 0.93 : 1.0;
      const r = Math.min(255, Math.round(((baseInt >> 16) & 0xff) * factor));
      const g = Math.min(255, Math.round(((baseInt >> 8) & 0xff) * factor));
      const b = Math.min(255, Math.round((baseInt & 0xff) * factor));
      const faceHex = (r << 16) | (g << 8) | b;
      if (this.fillRect(u1, v1, u2, v2, faceHex, shadeEdge)) {
        changed = true;
      }
    }
    return changed;
  }

  floodFill(startX, startY, nextColor, boundsRect = null) {
    const sx = startX | 0;
    const sy = startY | 0;
    if (!this.inBounds(sx, sy)) return false;
    const minX = boundsRect ? Math.max(0, Math.min(Math.round(boundsRect[0]), Math.round(boundsRect[2]))) : 0;
    const maxX = boundsRect ? Math.min(this.width - 1, Math.max(Math.round(boundsRect[0]), Math.round(boundsRect[2])) - 1) : this.width - 1;
    const minY = boundsRect ? Math.max(0, Math.min(Math.round(boundsRect[1]), Math.round(boundsRect[3]))) : 0;
    const maxY = boundsRect ? Math.min(this.height - 1, Math.max(Math.round(boundsRect[1]), Math.round(boundsRect[3])) - 1) : this.height - 1;
    if (sx < minX || sx > maxX || sy < minY || sy > maxY) return false;

    const src = this.getPixel(sx, sy);
    const dstInt = parseColorToInt(nextColor, 0xf59e0b);
    const dr = (dstInt >> 16) & 0xff;
    const dg = (dstInt >> 8) & 0xff;
    const db = dstInt & 0xff;
    if (src[0] === dr && src[1] === dg && src[2] === db && src[3] === 255) return false;

    const matchSrc = (rgba) =>
      Math.abs(rgba[0] - src[0]) <= 3 &&
      Math.abs(rgba[1] - src[1]) <= 3 &&
      Math.abs(rgba[2] - src[2]) <= 3 &&
      Math.abs(rgba[3] - src[3]) <= 4;

    const visited = new Uint8Array(this.width * this.height);
    const stack = [[sx, sy]];
    let changed = false;
    while (stack.length > 0) {
      const [cx, cy] = stack.pop();
      const idx = cy * this.width + cx;
      if (visited[idx]) continue;
      visited[idx] = 1;
      const cur = this.getPixel(cx, cy);
      if (!cur || !matchSrc(cur)) continue;
      this.setPixel(cx, cy, dstInt, 255);
      changed = true;
      if (cx > minX) stack.push([cx - 1, cy]);
      if (cx < maxX) stack.push([cx + 1, cy]);
      if (cy > minY) stack.push([cx, cy - 1]);
      if (cy < maxY) stack.push([cx, cy + 1]);
    }
    return changed;
  }

  resize(nextW, nextH) {
    const nw = Math.max(8, Math.min(256, Math.round(Number(nextW) || DEFAULT_TEX_SIZE)));
    const nh = Math.max(8, Math.min(256, Math.round(Number(nextH) || DEFAULT_TEX_SIZE)));
    if (nw === this.width && nh === this.height) return;
    const next = new PixelTextureBuffer(nw, nh);
    const copyW = Math.min(this.width, nw);
    const copyH = Math.min(this.height, nh);
    for (let y = 0; y < copyH; y++) {
      for (let x = 0; x < copyW; x++) {
        const si = (y * this.width + x) * 4;
        const di = (y * nw + x) * 4;
        next.pixels[di] = this.pixels[si];
        next.pixels[di + 1] = this.pixels[si + 1];
        next.pixels[di + 2] = this.pixels[si + 2];
        next.pixels[di + 3] = this.pixels[si + 3];
      }
    }
    this.width = nw;
    this.height = nh;
    this.pixels = next.pixels;
  }

  toCanvas(existingCanvas = null) {
    if (typeof document === 'undefined') return null;
    const canvas = existingCanvas || document.createElement('canvas');
    if (canvas.width !== this.width) canvas.width = this.width;
    if (canvas.height !== this.height) canvas.height = this.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const img = new ImageData(new Uint8ClampedArray(this.pixels), this.width, this.height);
      ctx.putImageData(img, 0, 0);
    }
    return canvas;
  }

  toDataUrl(existingCanvas = null) {
    const cv = this.toCanvas(existingCanvas);
    if (!cv || typeof cv.toDataURL !== 'function') return null;
    return cv.toDataURL('image/png');
  }

  static async fromDataUrl(dataUrl, width = DEFAULT_TEX_SIZE, height = DEFAULT_TEX_SIZE) {
    const buf = new PixelTextureBuffer(width, height);
    if (!dataUrl || typeof Image === 'undefined' || typeof document === 'undefined') {
      return buf;
    }
    try {
      const img = await new Promise((resolve, reject) => {
        const image = new Image();
        image.crossOrigin = 'anonymous';
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = dataUrl;
      });
      const cv = document.createElement('canvas');
      cv.width = buf.width;
      cv.height = buf.height;
      const ctx = cv.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = false;
        ctx.clearRect(0, 0, buf.width, buf.height);
        ctx.drawImage(img, 0, 0, buf.width, buf.height);
        const data = ctx.getImageData(0, 0, buf.width, buf.height).data;
        buf.pixels.set(data);
      }
    } catch (_) {
      /* fallback a color base si la imagen falla */
    }
    return buf;
  }
}

export class BlockbenchModel {
  constructor({
    textureWidth = DEFAULT_TEX_SIZE,
    textureHeight = DEFAULT_TEX_SIZE,
    textureDataUrl = null,
    palette = null,
    groups = [],
    cubes = [],
    pixelBuffer = null,
  } = {}) {
    this.textureWidth = Math.max(8, Math.min(256, Math.round(Number(textureWidth) || DEFAULT_TEX_SIZE)));
    this.textureHeight = Math.max(8, Math.min(256, Math.round(Number(textureHeight) || DEFAULT_TEX_SIZE)));
    this.textureDataUrl = typeof textureDataUrl === 'string' && textureDataUrl.startsWith('data:') ? textureDataUrl : null;
    this.palette = Array.isArray(palette) && palette.length ? [...palette] : [...DEFAULT_BOXEL_PALETTE];
    this.groups = (Array.isArray(groups) ? groups : []).map((g, idx) => normalizeGroup(g, idx));
    this.cubes = (Array.isArray(cubes) ? cubes : []).map((c, idx) => normalizeCube(c, idx));
    this.pixelBuffer = pixelBuffer instanceof PixelTextureBuffer
      ? pixelBuffer
      : new PixelTextureBuffer(this.textureWidth, this.textureHeight);
    if (!this.textureDataUrl && !pixelBuffer && this.cubes.length) {
      this.repaintAllCubesBase(true);
    }
  }

  repaintAllCubesBase(shadeEdge = true) {
    this.pixelBuffer.fillBase(0xe2e8f0, 255);
    for (const c of this.cubes) {
      this.pixelBuffer.fillCubeFaces(c, c.color, shadeEdge);
    }
    this.syncTextureDataUrl();
  }

  syncTextureDataUrl() {
    const url = this.pixelBuffer.toDataUrl();
    if (url) this.textureDataUrl = url;
    return this.textureDataUrl;
  }

  getCube(id) {
    return this.cubes.find((c) => c.id === id) || null;
  }

  getGroup(id) {
    return this.groups.find((g) => g.id === id) || null;
  }

  addGroup({ name = '', parentId = null, pivot = [0, 0, 0], rotation = [0, 0, 0] } = {}) {
    const grp = normalizeGroup(
      {
        id: uid('grp'),
        name: name || `grupo_${this.groups.length + 1}`,
        parentId,
        pivot,
        rotation,
      },
      this.groups.length
    );
    this.groups.push(grp);
    return grp;
  }

  addCube({
    name = '',
    groupId = null,
    from = [-4, 0, -4],
    to = [4, 8, 4],
    pivot = null,
    rotation = [0, 0, 0],
    inflate = 0,
    color = '#f59e0b',
    paintTexture = true,
  } = {}) {
    const dx = Math.max(1, Math.round(Math.abs(to[0] - from[0])));
    const dy = Math.max(1, Math.round(Math.abs(to[1] - from[1])));
    const dz = Math.max(1, Math.round(Math.abs(to[2] - from[2])));
    const uvOffset = findFreeUvSlot(this.cubes, dx, dy, dz, this.textureWidth, this.textureHeight);
    const cube = normalizeCube(
      {
        id: uid('cube'),
        name: name || `cubo_${this.cubes.length + 1}`,
        groupId,
        from,
        to,
        pivot,
        rotation,
        inflate,
        uvOffset,
        color,
      },
      this.cubes.length
    );
    this.cubes.push(cube);
    if (paintTexture) {
      this.pixelBuffer.fillCubeFaces(cube, cube.color, true);
      this.syncTextureDataUrl();
    }
    return cube;
  }

  duplicateCube(cubeId, { mirrorX = false } = {}) {
    const src = this.getCube(cubeId);
    if (!src) return null;
    const dx = Math.max(1, Math.round(Math.abs(src.to[0] - src.from[0])));
    const dy = Math.max(1, Math.round(Math.abs(src.to[1] - src.from[1])));
    const dz = Math.max(1, Math.round(Math.abs(src.to[2] - src.from[2])));
    const from = mirrorX ? [-src.to[0], src.from[1], src.from[2]] : [...src.from];
    const to = mirrorX ? [-src.from[0], src.to[1], src.to[2]] : [...src.to];
    const pivot = mirrorX ? [-src.pivot[0], src.pivot[1], src.pivot[2]] : [...src.pivot];
    const rotation = mirrorX ? [src.rotation[0], -src.rotation[1], -src.rotation[2]] : [...src.rotation];
    const uvOffset = mirrorX
      ? [...src.uvOffset]
      : findFreeUvSlot(this.cubes, dx, dy, dz, this.textureWidth, this.textureHeight);
    const copy = normalizeCube({
      ...src,
      id: uid('cube'),
      name: mirrorX ? `${src.name}_espejo` : `${src.name}_copia`,
      from,
      to,
      pivot,
      rotation,
      uvOffset,
      mirrorUV: mirrorX ? !src.mirrorUV : src.mirrorUV,
      faces: null,
    });
    this.cubes.push(copy);
    if (!mirrorX) {
      this.pixelBuffer.fillCubeFaces(copy, copy.color, true);
      this.syncTextureDataUrl();
    }
    return copy;
  }

  deleteCube(cubeId) {
    const idx = this.cubes.findIndex((c) => c.id === cubeId);
    if (idx === -1) return false;
    this.cubes.splice(idx, 1);
    return true;
  }

  deleteGroup(groupId) {
    const idx = this.groups.findIndex((g) => g.id === groupId);
    if (idx === -1) return false;
    const removeIds = new Set([groupId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const g of this.groups) {
        if (g.parentId && removeIds.has(g.parentId) && !removeIds.has(g.id)) {
          removeIds.add(g.id);
          grew = true;
        }
      }
    }
    this.groups = this.groups.filter((g) => !removeIds.has(g.id));
    this.cubes = this.cubes.filter((c) => !c.groupId || !removeIds.has(c.groupId));
    return true;
  }

  toData() {
    this.syncTextureDataUrl();
    return {
      format: 'made3d-boxel-data',
      kind: 'blockbench',
      version: 2,
      textureWidth: this.textureWidth,
      textureHeight: this.textureHeight,
      textureDataUrl: this.textureDataUrl,
      palette: [...this.palette],
      groups: this.groups.map((g) => ({ ...g, pivot: [...g.pivot], rotation: [...g.rotation] })),
      cubes: this.cubes.map((c) => ({
        ...c,
        from: [...c.from],
        to: [...c.to],
        pivot: [...c.pivot],
        rotation: [...c.rotation],
        uvOffset: [...c.uvOffset],
      })),
    };
  }

  // Exporta en formato nativo Blockbench (.bbmodel JSON compatible)
  toBbmodelPayload(name = 'modelo_boxel') {
    const texData = this.syncTextureDataUrl() || '';
    const cubeById = new Map(this.cubes.map((c) => [c.id, c]));
    const elements = this.cubes.map((c) => {
      const fuv = computeBoxFaceUVs(c, this.textureWidth, this.textureHeight);
      const makeFace = (rect) => ({ uv: rect, texture: 0 });
      return {
        name: c.name,
        box_uv: true,
        rescale: false,
        locked: false,
        from: [...c.from],
        to: [...c.to],
        autouv: 0,
        color: 0,
        origin: [...c.pivot],
        rotation: [...c.rotation],
        inflate: c.inflate || 0,
        uv_offset: [...c.uvOffset],
        mirror_uv: Boolean(c.mirrorUV),
        visibility: c.visible !== false,
        faces: {
          north: makeFace(fuv.north),
          east: makeFace(fuv.east),
          south: makeFace(fuv.south),
          west: makeFace(fuv.west),
          up: makeFace(fuv.up),
          down: makeFace(fuv.down),
        },
        type: 'cube',
        uuid: c.id,
      };
    });

    const buildOutlinerChildren = (parentId = null) => {
      const out = [];
      for (const g of this.groups) {
        if ((g.parentId || null) !== parentId) continue;
        out.push({
          name: g.name,
          origin: [...g.pivot],
          rotation: [...g.rotation],
          visibility: g.visible !== false,
          uuid: g.id,
          export: true,
          isOpen: !g.collapsed,
          children: buildOutlinerChildren(g.id),
        });
      }
      for (const c of this.cubes) {
        if ((c.groupId || null) === parentId && cubeById.has(c.id)) {
          out.push(c.id);
        }
      }
      return out;
    };

    return {
      meta: {
        format_version: '4.10',
        model_format: 'free',
        box_uv: true,
      },
      name: String(name || 'modelo_boxel'),
      model_identifier: String(name || 'modelo_boxel').toLowerCase().replace(/\s+/g, '_'),
      visible_box: [1, 1, 0],
      resolution: { width: this.textureWidth, height: this.textureHeight },
      elements,
      outliner: buildOutlinerChildren(null),
      textures: [
        {
          id: '0',
          name: `${String(name || 'textura')}.png`,
          width: this.textureWidth,
          height: this.textureHeight,
          uv_width: this.textureWidth,
          uv_height: this.textureHeight,
          saved: true,
          mode: 'bitmap',
          render_mode: 'default',
          source: texData,
        },
      ],
    };
  }

  static fromBbmodelPayload(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.elements)) {
      throw new Error('Archivo .bbmodel inválido.');
    }
    const texW = Number(raw.resolution?.width || DEFAULT_TEX_SIZE) || DEFAULT_TEX_SIZE;
    const texH = Number(raw.resolution?.height || DEFAULT_TEX_SIZE) || DEFAULT_TEX_SIZE;
    const texDataUrl =
      Array.isArray(raw.textures) && raw.textures[0]?.source
        ? String(raw.textures[0].source)
        : null;

    const groups = [];
    const cubeGroupMap = new Map();
    const walkOutliner = (nodes, parentGroupId = null) => {
      if (!Array.isArray(nodes)) return;
      for (const node of nodes) {
        if (typeof node === 'string') {
          cubeGroupMap.set(node, parentGroupId);
        } else if (node && typeof node === 'object') {
          const gid = String(node.uuid || uid('grp'));
          groups.push(
            normalizeGroup({
              id: gid,
              name: node.name || 'grupo',
              parentId: parentGroupId,
              pivot: node.origin || [0, 0, 0],
              rotation: node.rotation || [0, 0, 0],
              visible: node.visibility !== false,
              collapsed: node.isOpen === false,
            })
          );
          if (Array.isArray(node.children)) {
            walkOutliner(node.children, gid);
          }
        }
      }
    };
    walkOutliner(raw.outliner || [], null);

    const cubes = [];
    for (let i = 0; i < raw.elements.length; i++) {
      const el = raw.elements[i];
      if (!el || (el.type && el.type !== 'cube')) continue;
      const cid = String(el.uuid || uid('cube'));
      cubes.push(
        normalizeCube(
          {
            id: cid,
            name: el.name || `cubo_${i + 1}`,
            groupId: cubeGroupMap.get(cid) || null,
            from: el.from || [-4, 0, -4],
            to: el.to || [4, 8, 4],
            pivot: el.origin || null,
            rotation: el.rotation || [0, 0, 0],
            inflate: el.inflate || 0,
            uvOffset: el.uv_offset || [0, 0],
            mirrorUV: Boolean(el.mirror_uv),
            faces: el.faces || null,
            visible: el.visibility !== false,
          },
          i
        )
      );
    }

    return new BlockbenchModel({
      textureWidth: texW,
      textureHeight: texH,
      textureDataUrl: texDataUrl,
      groups,
      cubes,
    });
  }

  // Convierte vóxeles heredados (v1 o .vox) en cubos Blockbench agrupando corridas contiguas en X
  static fromLegacyVoxels(raw) {
    const entries = [];
    const sizeX = Number(raw?.sizeX || 24);
    const sizeZ = Number(raw?.sizeZ || 24);
    const offX = -Math.floor(sizeX / 2);
    const offZ = -Math.floor(sizeZ / 2);

    if (Array.isArray(raw?.voxels)) {
      for (const e of raw.voxels) {
        if (!Array.isArray(e) || e.length < 4) continue;
        entries.push([e[0] | 0, e[1] | 0, e[2] | 0, parseColorToInt(e[3])]);
      }
    } else if (raw?.voxels && typeof raw.voxels === 'object') {
      for (const [k, c] of Object.entries(raw.voxels)) {
        const parts = String(k).split(',');
        if (parts.length !== 3) continue;
        entries.push([parts[0] | 0, parts[1] | 0, parts[2] | 0, parseColorToInt(c)]);
      }
    }

    // Agrupar vóxeles contiguos a lo largo de X del mismo color para reducir cubos
    entries.sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[0] - b[0]);
    const cubes = [];
    const scale = 2; // 1 vóxel = 2 unidades Blockbench para buen detalle en 64×64
    for (let i = 0; i < entries.length; ) {
      const [x0, y, z, col] = entries[i];
      let xEnd = x0;
      let j = i + 1;
      while (j < entries.length && entries[j][1] === y && entries[j][2] === z && entries[j][0] === xEnd + 1 && entries[j][3] === col) {
        xEnd++;
        j++;
      }
      cubes.push({
        id: uid('cube'),
        name: `bloque_${cubes.length + 1}`,
        groupId: 'grp_vox',
        from: [(x0 + offX) * scale, y * scale, (z + offZ) * scale],
        to: [(xEnd + 1 + offX) * scale, (y + 1) * scale, (z + 1 + offZ) * scale],
        color: intToHexColor(col),
      });
      i = j;
    }

    const normalizedCubes = cubes.slice(0, 260).map((c, idx) => normalizeCube(c, idx));
    const texSize = normalizedCubes.length > 64 ? 128 : 64;
    packCubeUVOffsets(normalizedCubes, texSize, texSize);

    return new BlockbenchModel({
      textureWidth: texSize,
      textureHeight: texSize,
      palette: raw?.palette || DEFAULT_BOXEL_PALETTE,
      groups: normalizedCubes.length
        ? [{ id: 'grp_vox', name: 'Modelo Voxel', parentId: null, pivot: [0, 0, 0], rotation: [0, 0, 0] }]
        : [],
      cubes: normalizedCubes,
    });
  }

  static fromData(raw) {
    if (!raw || typeof raw !== 'object') {
      return BlockbenchModel.fromData(createBlockbenchTemplateData('voxel-pedestal'));
    }
    if (Array.isArray(raw.elements)) {
      return BlockbenchModel.fromBbmodelPayload(raw);
    }
    if (raw.kind === 'blockbench' || Array.isArray(raw.cubes)) {
      return new BlockbenchModel({
        textureWidth: raw.textureWidth || DEFAULT_TEX_SIZE,
        textureHeight: raw.textureHeight || DEFAULT_TEX_SIZE,
        textureDataUrl: raw.textureDataUrl || null,
        palette: raw.palette || DEFAULT_BOXEL_PALETTE,
        groups: raw.groups || [],
        cubes: raw.cubes || [],
      });
    }
    if (raw.voxels) {
      return BlockbenchModel.fromLegacyVoxels(raw);
    }
    return new BlockbenchModel();
  }

  async loadTextureIntoBuffer() {
    if (this.textureDataUrl) {
      this.pixelBuffer = await PixelTextureBuffer.fromDataUrl(
        this.textureDataUrl,
        this.textureWidth,
        this.textureHeight
      );
    } else if (this.cubes.length) {
      this.repaintAllCubesBase(true);
    }
    return this.pixelBuffer;
  }
}

export function countBlockbenchElements(boxelData) {
  if (!boxelData || typeof boxelData !== 'object') return 0;
  if (Array.isArray(boxelData.cubes)) return boxelData.cubes.length;
  if (Array.isArray(boxelData.elements)) return boxelData.elements.length;
  if (Array.isArray(boxelData.voxels)) return boxelData.voxels.length;
  if (boxelData.voxels && typeof boxelData.voxels === 'object') {
    return Object.keys(boxelData.voxels).length;
  }
  return 0;
}

// Construye un grafo Object3D real con grupos/pivotes/cubos listo para Gizmos, Exportación o Studio 3D
export function buildBlockbenchSceneRoot(model, material) {
  const root = new Object3D();
  root.name = 'Modelo Boxel';
  const groupNodeMap = new Map();
  const cubeMeshMap = new Map();

  const createGroupNode = (grp) => {
    const obj = new Object3D();
    obj.name = grp.name || 'Grupo';
    obj.visible = grp.visible !== false;
    obj.userData.boxelKind = 'group';
    obj.userData.boxelId = grp.id;
    obj.rotation.set(
      (grp.rotation[0] * Math.PI) / 180,
      (grp.rotation[1] * Math.PI) / 180,
      (grp.rotation[2] * Math.PI) / 180
    );
    groupNodeMap.set(grp.id, { group: grp, obj });
    return obj;
  };

  for (const grp of model.groups) {
    createGroupNode(grp);
  }

  for (const grp of model.groups) {
    const entry = groupNodeMap.get(grp.id);
    const parentEntry = grp.parentId ? groupNodeMap.get(grp.parentId) : null;
    const parentPivot = parentEntry ? parentEntry.group.pivot : [0, 0, 0];
    entry.obj.position.set(
      (grp.pivot[0] - parentPivot[0]) * BOXEL_UNIT,
      (grp.pivot[1] - parentPivot[1]) * BOXEL_UNIT,
      (grp.pivot[2] - parentPivot[2]) * BOXEL_UNIT
    );
    if (parentEntry) {
      parentEntry.obj.add(entry.obj);
    } else {
      root.add(entry.obj);
    }
  }

  for (const cube of model.cubes) {
    const geo = buildCubeGeometry(cube, model.textureWidth, model.textureHeight);
    const mesh = new Mesh(geo, material);
    mesh.name = cube.name || 'Cubo';
    mesh.visible = cube.visible !== false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.boxelKind = 'cube';
    mesh.userData.boxelId = cube.id;

    const parentEntry = cube.groupId ? groupNodeMap.get(cube.groupId) : null;
    const parentPivot = parentEntry ? parentEntry.group.pivot : [0, 0, 0];
    mesh.position.set(
      (cube.pivot[0] - parentPivot[0]) * BOXEL_UNIT,
      (cube.pivot[1] - parentPivot[1]) * BOXEL_UNIT,
      (cube.pivot[2] - parentPivot[2]) * BOXEL_UNIT
    );
    mesh.rotation.set(
      (cube.rotation[0] * Math.PI) / 180,
      (cube.rotation[1] * Math.PI) / 180,
      (cube.rotation[2] * Math.PI) / 180
    );

    if (parentEntry) {
      parentEntry.obj.add(mesh);
    } else {
      root.add(mesh);
    }
    cubeMeshMap.set(cube.id, mesh);
  }

  return { root, groupNodeMap, cubeMeshMap };
}

export function createBlockbenchTemplateData(template = 'voxel-pedestal') {
  if (template === 'voxel-empty') {
    return new BlockbenchModel({ textureWidth: 64, textureHeight: 64 }).toData();
  }

  if (template === 'voxel-compact') {
    // Bloque clásico 16×16×16 (1 bloque estándar centrado en el suelo)
    const model = new BlockbenchModel({
      textureWidth: 64,
      textureHeight: 64,
      groups: [{ id: 'grp_block', name: 'Bloque', parentId: null, pivot: [0, 8, 0], rotation: [0, 0, 0] }],
      cubes: [
        {
          id: 'cube_base',
          name: 'bloque_base',
          groupId: 'grp_block',
          from: [-8, 0, -8],
          to: [8, 16, 8],
          pivot: [0, 8, 0],
          rotation: [0, 0, 0],
          uvOffset: [0, 0],
          color: '#f59e0b',
        },
      ],
    });
    return model.toData();
  }

  if (template === 'voxel-large') {
    // Espada / ítem modular con rotación e inclinación
    const model = new BlockbenchModel({
      textureWidth: 64,
      textureHeight: 64,
      groups: [{ id: 'grp_prop', name: 'Espada', parentId: null, pivot: [0, 12, 0], rotation: [0, 0, 0] }],
      cubes: [
        { id: 'c_pomo', name: 'pomo', groupId: 'grp_prop', from: [-1.5, 0, -1.5], to: [1.5, 3, 1.5], pivot: [0, 1.5, 0], uvOffset: [0, 0], color: '#f59e0b' },
        { id: 'c_mango', name: 'mango', groupId: 'grp_prop', from: [-1, 3, -1], to: [1, 11, 1], pivot: [0, 7, 0], uvOffset: [16, 0], color: '#78350f' },
        { id: 'c_guarda', name: 'guarda', groupId: 'grp_prop', from: [-5, 11, -1.5], to: [5, 13, 1.5], pivot: [0, 12, 0], uvOffset: [0, 14], color: '#f59e0b' },
        { id: 'c_hoja', name: 'hoja', groupId: 'grp_prop', from: [-2, 13, -0.75], to: [2, 29, 0.75], pivot: [0, 13, 0], uvOffset: [28, 0], color: '#38bdf8' },
        { id: 'c_punta', name: 'punta', groupId: 'grp_prop', from: [-1.4, 28, -0.6], to: [1.4, 30.8, 0.6], pivot: [0, 29.4, 0], rotation: [0, 0, 45], uvOffset: [0, 26], color: '#bae6fd' },
      ],
    });
    return model.toData();
  }

  // Default: 'voxel-pedestal' — Personaje articulado estilo Blockbench (cabeza, torso, brazos, piernas con pivotes en articulaciones)
  const model = new BlockbenchModel({
    textureWidth: 64,
    textureHeight: 64,
    groups: [
      { id: 'grp_body', name: 'Cuerpo', parentId: null, pivot: [0, 12, 0], rotation: [0, 0, 0] },
      { id: 'grp_head', name: 'Cabeza', parentId: 'grp_body', pivot: [0, 24, 0], rotation: [0, 0, 0] },
      { id: 'grp_arm_r', name: 'Brazo Der', parentId: 'grp_body', pivot: [-5, 22, 0], rotation: [0, 0, 0] },
      { id: 'grp_arm_l', name: 'Brazo Izq', parentId: 'grp_body', pivot: [5, 22, 0], rotation: [0, 0, 0] },
      { id: 'grp_leg_r', name: 'Pierna Der', parentId: null, pivot: [-2, 12, 0], rotation: [0, 0, 0] },
      { id: 'grp_leg_l', name: 'Pierna Izq', parentId: null, pivot: [2, 12, 0], rotation: [0, 0, 0] },
    ],
    cubes: [
      { id: 'c_head', name: 'cabeza', groupId: 'grp_head', from: [-4, 24, -4], to: [4, 32, 4], pivot: [0, 24, 0], uvOffset: [0, 0], color: '#fbbf24' },
      { id: 'c_torso', name: 'torso', groupId: 'grp_body', from: [-4, 12, -2], to: [4, 24, 2], pivot: [0, 18, 0], uvOffset: [32, 0], color: '#38bdf8' },
      { id: 'c_arm_r', name: 'brazo_der', groupId: 'grp_arm_r', from: [-8, 12, -2], to: [-4, 24, 2], pivot: [-5, 22, 0], uvOffset: [0, 16], color: '#f59e0b' },
      { id: 'c_arm_l', name: 'brazo_izq', groupId: 'grp_arm_l', from: [4, 12, -2], to: [8, 24, 2], pivot: [5, 22, 0], uvOffset: [16, 16], color: '#f59e0b' },
      { id: 'c_leg_r', name: 'pierna_der', groupId: 'grp_leg_r', from: [-4, 0, -2], to: [0, 12, 2], pivot: [-2, 12, 0], uvOffset: [32, 16], color: '#334155' },
      { id: 'c_leg_l', name: 'pierna_izq', groupId: 'grp_leg_l', from: [0, 0, -2], to: [4, 12, 2], pivot: [2, 12, 0], uvOffset: [48, 16], color: '#334155' },
    ],
  });
  return model.toData();
}

export function buildBlockbenchPreviewSceneData(boxelData, projectName = 'Modelo Boxel') {
  const model = BlockbenchModel.fromData(boxelData);
  let tex = null;
  if (typeof document !== 'undefined') {
    const cv = model.pixelBuffer.toCanvas();
    tex = new Texture(cv, {
      magFilter: 'nearest',
      minFilter: 'nearest',
      wrapS: 'clamp',
      wrapT: 'clamp',
      flipY: true,
      colorSpace: 'srgb',
    });
    tex.name = `${projectName || 'Boxel'}_tex`;
  } else if (model.textureDataUrl) {
    tex = new Texture(null, {
      width: model.textureWidth,
      height: model.textureHeight,
      magFilter: 'nearest',
      minFilter: 'nearest',
      wrapS: 'clamp',
      wrapT: 'clamp',
      flipY: true,
      colorSpace: 'srgb',
    });
    tex.name = `${projectName || 'Boxel'}_tex`;
    tex.userData.dataUrl = model.textureDataUrl;
  }

  const mat = new StandardMaterial({
    name: 'Material Boxel',
    color: 0xffffff,
    map: tex,
    roughness: 0.78,
    metalness: 0.02,
    side: 'front',
  });

  const { root } = buildBlockbenchSceneRoot(model, mat);
  root.name = String(projectName || 'Modelo Boxel').trim() || 'Modelo Boxel';

  // Calcular encuadre de cámara según límites del modelo
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const c of model.cubes) {
    minX = Math.min(minX, c.from[0] * BOXEL_UNIT);
    minY = Math.min(minY, c.from[1] * BOXEL_UNIT);
    minZ = Math.min(minZ, c.from[2] * BOXEL_UNIT);
    maxX = Math.max(maxX, c.to[0] * BOXEL_UNIT);
    maxY = Math.max(maxY, c.to[1] * BOXEL_UNIT);
    maxZ = Math.max(maxZ, c.to[2] * BOXEL_UNIT);
  }
  let camPos = [2.4, 1.9, 2.8];
  let camTarget = [0, 0.8, 0];
  if (model.cubes.length > 0 && Number.isFinite(minX)) {
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const span = Math.max(1.2, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ));
    camTarget = [cx, cy, cz];
    camPos = [cx + span * 1.2, cy + span * 0.65, cz + span * 1.35];
  }

  const scene = new Scene();
  const userObjects = model.cubes.length ? [root] : [];
  if (userObjects.length) {
    scene.add(root);
  }

  const fakeStore = {
    grid: null,
    floor: null,
    userObjects,
    spinObjects: new Set(),
    selected: null,
    selectedList: [],
    animations: [],
    objectCounter: model.cubes.length,
    folderCounter: model.groups.length,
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
    orthoHalfH: 3,
  };
  const fakeLighting = {
    ambientLight: { intensity: 0.52 },
    dirLight: {
      visible: true,
      intensity: 1.8,
      color: { getHex: () => 0xfff5e4 },
      castShadow: true,
      shadow: { mapSize: 1024, autoQuality: true, radius: 1.25 },
      position: { toArray: () => [6, 10, 5] },
    },
    pointLight: {
      visible: false,
      intensity: 0,
      color: { getHex: () => 0xffffff },
      castShadow: false,
      shadow: { mapSize: 1024, autoQuality: true, radius: 1.25 },
      position: { toArray: () => [-5, 5, -5] },
    },
    bgMode: 'solid',
    fogColorHex: '#0b0e14',
    fogEnabled: false,
    fogFar: 60,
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
