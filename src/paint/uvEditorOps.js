import { HistoryManager } from '../core/HistoryManager.js';
import { Texture } from '../textures/Texture.js';
import { parseHexColor, rgbToHex, wrapUnit } from './colorUtils.js';
import {
  GUTTER_RADIUS,
  _triCache,
  getMeshPrimaryMaterial,
  hasOverlappingOrMissingUVs,
  buildWeldedTopology,
  tryDualHemisphereSmoothAtlas,
  buildChartedAtlas,
  commitUnwrappedUVs,
  unwrapSmartAtlas,
  getPaintTriData,
  readTextureRgbaBytes,
  packDisjointMeshRects,
  sampleRgbaBilinear,
} from './uvAtlas.js';
import { Painter } from './Painter.js';

function getBackgroundRgba(tex, mat) {
  const mode = tex?.userData?.backgroundMode || 'solid';
  if (mode === 'transparent') {
    return [0, 0, 0, 0];
  }
  const hex = tex?.userData?.baseColorHex;
  if (hex) {
    const [r, g, b] = parseHexColor(hex);
    return [r, g, b, 255];
  }
  if (mat?.color) {
    return [
      Math.max(0, Math.min(255, Math.round(mat.color.r * 255))),
      Math.max(0, Math.min(255, Math.round(mat.color.g * 255))),
      Math.max(0, Math.min(255, Math.round(mat.color.b * 255))),
      255,
    ];
  }
  return [255, 255, 255, 255];
}

function dilateGutterFull(data, baseData, owner, gutter, W, H, minX = 0, minY = 0, maxX = W - 1, maxY = H - 1) {
  if (!owner || !gutter) return;
  const x0 = Math.max(0, minX);
  const y0 = Math.max(0, minY);
  const x1 = Math.min(W - 1, maxX);
  const y1 = Math.min(H - 1, maxY);
  for (let py = y0; py <= y1; py++) {
    const row = py * W;
    for (let px = x0; px <= x1; px++) {
      const pIdx = row + px;
      if (owner[pIdx] !== -1) continue;
      const srcIdx = gutter[pIdx];
      if (srcIdx < 0) continue;
      const po = pIdx * 4;
      const so = srcIdx * 4;
      data[po] = data[so];
      data[po + 1] = data[so + 1];
      data[po + 2] = data[so + 2];
      data[po + 3] = data[so + 3];
      if (baseData) {
        baseData[po] = baseData[so];
        baseData[po + 1] = baseData[so + 1];
        baseData[po + 2] = baseData[so + 2];
        baseData[po + 3] = baseData[so + 3];
      }
    }
  }
}

/**
 * Agrupa los triángulos de una geometría en islas conectadas en el espacio UV.
 * - Un cubo desplegado devuelve 6 islas (una por cara).
 * - Una esfera bi-hemisférica devuelve 2 islas (2 círculos).
 */
export function buildUvIslands(geo) {
  const posAttr = geo?.attributes?.position;
  const uvAttr = geo?.attributes?.uv;
  if (!posAttr || !uvAttr || !uvAttr.array) {
    return { triCount: 0, triIsland: new Int32Array(0), islandTris: [] };
  }
  const idx = geo.index ? geo.index.array : null;
  const tris = idx ? (idx.length / 3) | 0 : (posAttr.count / 3) | 0;
  if (!tris) {
    return { triCount: 0, triIsland: new Int32Array(0), islandTris: [] };
  }

  const uv = uvAttr.array;
  const vertToTris = new Map();
  const uvKeyToTris = new Map();

  for (let t = 0; t < tris; t++) {
    const t3 = t * 3;
    for (let k = 0; k < 3; k++) {
      const vi = idx ? idx[t3 + k] : t3 + k;
      let listV = vertToTris.get(vi);
      if (!listV) {
        listV = [];
        vertToTris.set(vi, listV);
      }
      listV.push(t);

      const u = uv[vi * 2];
      const v = uv[vi * 2 + 1];
      const uk = `${Math.round(u * 10000)},${Math.round(v * 10000)}`;
      let listUv = uvKeyToTris.get(uk);
      if (!listUv) {
        listUv = [];
        uvKeyToTris.set(uk, listUv);
      }
      listUv.push(t);
    }
  }

  const triIsland = new Int32Array(tris).fill(-1);
  const islandTris = [];
  const queue = [];

  for (let start = 0; start < tris; start++) {
    if (triIsland[start] !== -1) continue;
    const cid = islandTris.length;
    const group = [];
    triIsland[start] = cid;
    queue.length = 0;
    queue.push(start);
    let qHead = 0;

    while (qHead < queue.length) {
      const cur = queue[qHead++];
      group.push(cur);
      const t3 = cur * 3;
      for (let k = 0; k < 3; k++) {
        const vi = idx ? idx[t3 + k] : t3 + k;
        const nbs = vertToTris.get(vi);
        if (nbs) {
          for (let i = 0; i < nbs.length; i++) {
            const nt = nbs[i];
            if (triIsland[nt] === -1) {
              triIsland[nt] = cid;
              queue.push(nt);
            }
          }
        }
        const u = uv[vi * 2];
        const v = uv[vi * 2 + 1];
        const uk = `${Math.round(u * 10000)},${Math.round(v * 10000)}`;
        const uNbs = uvKeyToTris.get(uk);
        if (uNbs && uNbs.length > 1) {
          // Conectar si comparten dos esquinas UV (misma arista cosida)
          const viNext = idx ? idx[t3 + ((k + 1) % 3)] : t3 + ((k + 1) % 3);
          const uNext = uv[viNext * 2];
          const vNext = uv[viNext * 2 + 1];
          for (let i = 0; i < uNbs.length; i++) {
            const nt = uNbs[i];
            if (triIsland[nt] !== -1) continue;
            const nt3 = nt * 3;
            let matchesOther = false;
            for (let m = 0; m < 3; m++) {
              const nv = idx ? idx[nt3 + m] : nt3 + m;
              if (
                Math.abs(uv[nv * 2] - uNext) < 2e-4 &&
                Math.abs(uv[nv * 2 + 1] - vNext) < 2e-4
              ) {
                matchesOther = true;
                break;
              }
            }
            if (matchesOther) {
              triIsland[nt] = cid;
              queue.push(nt);
            }
          }
        }
      }
    }
    islandTris.push(group);
  }

  return { triCount: tris, triIsland, islandTris };
}

/**
 * Aísla cada triángulo de la geometría para que sus vértices UV sean independientes
 * y cada triángulo pueda moverse/escalarse/rotarse individualmente.
 */
export function splitGeometryTrianglesIsolated(geo) {
  const posAttr = geo?.attributes?.position;
  if (!posAttr || !posAttr.array) {
    return { triCount: 0, triIsland: new Int32Array(0), islandTris: [] };
  }
  const idx = geo.index ? geo.index.array : null;
  const tris = idx ? (idx.length / 3) | 0 : (posAttr.count / 3) | 0;
  const newVCount = tris * 3;

  const isAlreadyIsolated =
    idx &&
    posAttr.count === newVCount &&
    idx.length === newVCount &&
    idx[0] === 0 &&
    idx[newVCount - 1] === newVCount - 1;

  if (!isAlreadyIsolated) {
    const copyAttr = (attr, fallbackSize) => {
      if (!attr || !attr.array) return null;
      const s = attr.itemSize || fallbackSize;
      const src = attr.array;
      const dst = new Float32Array(newVCount * s);
      for (let t = 0; t < tris; t++) {
        const t3 = t * 3;
        for (let k = 0; k < 3; k++) {
          const si = (idx ? idx[t3 + k] : t3 + k) * s;
          const di = (t3 + k) * s;
          for (let j = 0; j < s; j++) dst[di + j] = src[si + j];
        }
      }
      return dst;
    };

    const posNew = copyAttr(geo.attributes.position, 3);
    const norNew = copyAttr(geo.attributes.normal, 3);
    const uvNew = copyAttr(geo.attributes.uv, 2);
    const uv1New = copyAttr(geo.attributes.uv1, 2);
    const colNew = copyAttr(geo.attributes.color, geo.attributes.color?.itemSize || 3);
    const skinIdxNew = copyAttr(geo.attributes.skinIndex, 4);
    const skinWtNew = copyAttr(geo.attributes.skinWeight, 4);

    if (posNew) geo.setAttribute('position', posNew, 3);
    if (norNew) geo.setAttribute('normal', norNew, 3);
    if (uvNew) geo.setAttribute('uv', uvNew, 2);
    if (uv1New) geo.setAttribute('uv1', uv1New, 2);
    if (colNew) geo.setAttribute('color', colNew, geo.attributes.color.itemSize || 3);
    if (skinIdxNew) geo.setAttribute('skinIndex', skinIdxNew, 4);
    if (skinWtNew) geo.setAttribute('skinWeight', skinWtNew, 4);

    const newIndices = newVCount <= 65535 ? new Uint16Array(newVCount) : new Uint32Array(newVCount);
    for (let i = 0; i < newVCount; i++) newIndices[i] = i;
    geo.setIndex(newIndices);
    geo.boundingBox = null;
    geo.boundingSphere = null;
  }

  geo._customUnwrappedUvs = true;
  geo._dualHemiUvAtlas = false;
  _triCache.delete(geo);

  const triIsland = new Int32Array(tris);
  const islandTris = new Array(tris);
  for (let t = 0; t < tris; t++) {
    triIsland[t] = t;
    islandTris[t] = [t];
  }
  return { triCount: tris, triIsland, islandTris };
}

function bakeOldTextureOntoCurrentUvs(oldUvArr, oldIdxArr, oldRgba, oldW, oldH, mesh, dstData, dstBaseData, W, H, bgRgba) {
  const totalPx = W * H;
  for (let i = 0; i < totalPx; i++) {
    const o = i * 4;
    dstData[o] = bgRgba[0];
    dstData[o + 1] = bgRgba[1];
    dstData[o + 2] = bgRgba[2];
    dstData[o + 3] = bgRgba[3];
    if (dstBaseData) {
      dstBaseData[o] = bgRgba[0];
      dstBaseData[o + 1] = bgRgba[1];
      dstBaseData[o + 2] = bgRgba[2];
      dstBaseData[o + 3] = bgRgba[3];
    }
  }

  if (!oldRgba || !oldUvArr) return;
  const td = getPaintTriData(mesh, W, H, true);
  if (!td || !td.pixelTriOwner) return;
  const owner = td.pixelTriOwner;
  const gutter = td.gutterSource;
  const triData = td.triUvData;

  for (let py = 0; py < H; py++) {
    const pv = (py + 0.5) / H;
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const pIdx = row + px;
      const t = owner[pIdx];
      if (t < 0) continue;
      const t3 = t * 3;
      const ia = oldIdxArr ? oldIdxArr[t3] : t3;
      const ib = oldIdxArr ? oldIdxArr[t3 + 1] : t3 + 1;
      const ic = oldIdxArr ? oldIdxArr[t3 + 2] : t3 + 2;

      let uOld;
      let vOld;
      if (triData && td.triUvValid?.[t]) {
        const uo = t * 11;
        const pu = (px + 0.5) / W;
        const du = pu - triData[uo];
        const dv = pv - triData[uo + 1];
        const w1 = Math.max(0, Math.min(1, (du * triData[uo + 5] - triData[uo + 4] * dv) * triData[uo + 6]));
        const w2 = Math.max(0, Math.min(1, (triData[uo + 2] * dv - du * triData[uo + 3]) * triData[uo + 6]));
        const w0 = Math.max(0, 1 - w1 - w2);
        const ws = w0 + w1 + w2 || 1;
        const bw0 = w0 / ws;
        const bw1 = w1 / ws;
        const bw2 = w2 / ws;
        uOld = oldUvArr[ia * 2] * bw0 + oldUvArr[ib * 2] * bw1 + oldUvArr[ic * 2] * bw2;
        vOld = oldUvArr[ia * 2 + 1] * bw0 + oldUvArr[ib * 2 + 1] * bw1 + oldUvArr[ic * 2 + 1] * bw2;
      } else {
        uOld = oldUvArr[ia * 2];
        vOld = oldUvArr[ia * 2 + 1];
      }

      const rgba = sampleRgbaBilinear(oldRgba, oldW, oldH, uOld, vOld, 'clamp', 'clamp');
      const po = pIdx * 4;
      dstData[po] = rgba[0];
      dstData[po + 1] = rgba[1];
      dstData[po + 2] = rgba[2];
      dstData[po + 3] = rgba[3];
      if (dstBaseData) {
        dstBaseData[po] = rgba[0];
        dstBaseData[po + 1] = rgba[1];
        dstBaseData[po + 2] = rgba[2];
        dstBaseData[po + 3] = rgba[3];
      }
    }
  }

  dilateGutterFull(dstData, dstBaseData, owner, gutter, W, H);
}

/**
 * Prepara una sesión interactiva de edición de UV para una malla en modo `'island'` (por caras/islas)
 * o `'triangle'` (cada triángulo independiente).
 */
export function createUvEditSession(mesh, mode = 'island', opts = {}) {
  if (!mesh || !mesh.geometry?.attributes?.position) return null;
  Painter.ensureUniqueResources(mesh, opts.scene || null);

  const normalizedMode = mode === 'triangle' ? 'triangle' : 'island';
  const mat = getMeshPrimaryMaterial(mesh);
  if (!mat) return null;

  const beforeGeo = mesh.geometry.clone();
  const beforeSubsurf = HistoryManager.captureSubsurfSnapshot(mesh);
  const beforeMatColorHex = mat.color?.getHex ? mat.color.getHex() : 0xffffff;
  const beforeMatTransparent = Boolean(mat.transparent);
  const hadMap = Boolean(mat.map);
  const oldMap = mat.map || null;
  const oldBytes = oldMap ? readTextureRgbaBytes(oldMap) : null;
  const oldTexData = oldBytes?.data ? new Uint8Array(oldBytes.data) : null;
  const oldW = oldBytes?.width || Math.max(64, Math.min(2048, Number(opts.defaultRes) || 512));
  const oldH = oldBytes?.height || oldW;
  const beforeBasePixels = oldMap?.userData?.basePixels ? new Uint8Array(oldMap.userData.basePixels) : null;

  const geo = mesh.geometry;
  const posAttr = geo.attributes.position;
  const idxAttr = geo.index || null;
  const idx = idxAttr ? idxAttr.array : null;
  const tris = idx ? (idx.length / 3) | 0 : (posAttr.count / 3) | 0;
  if (!tris) return null;

  const oldUvCopy = geo.attributes.uv?.array ? new Float32Array(geo.attributes.uv.array) : null;
  const oldIdxCopy = idx ? new Uint32Array(idx) : null;
  const oldVertCount = posAttr.count;
  const bgRgba = getBackgroundRgba(oldMap, mat);

  let shouldRebake = false;

  if (normalizedMode === 'island') {
    const topo = buildWeldedTopology(geo, posAttr.array, oldVertCount, idx, tris);
    const existingIslands = buildUvIslands(geo);
    const dual = tryDualHemisphereSmoothAtlas(topo, tris);

    if (
      dual &&
      ((!geo._dualHemiUvAtlas && existingIslands.islandTris.length < 2) || hasOverlappingOrMissingUVs(geo))
    ) {
      commitUnwrappedUVs(geo, posAttr, idx, tris, dual.triChart, dual.triVertexUv);
      geo._dualHemiUvAtlas = true;
      shouldRebake = Boolean(hadMap && oldTexData && oldUvCopy);
    } else if (hasOverlappingOrMissingUVs(geo)) {
      const charted = buildChartedAtlas(topo, tris);
      if (charted) {
        commitUnwrappedUVs(geo, posAttr, idx, tris, charted.triChart, charted.triVertexUv);
        geo._dualHemiUvAtlas = false;
        shouldRebake = Boolean(hadMap && oldTexData && oldUvCopy);
      }
    }
  } else {
    if (hasOverlappingOrMissingUVs(geo)) {
      const unwrapped = unwrapSmartAtlas(geo);
      if (unwrapped) {
        shouldRebake = Boolean(hadMap && oldTexData && oldUvCopy);
      }
    }
  }

  // Para hornear píxeles de oldUvCopy -> nuevo geo, necesitamos correspondencia de índice por triángulo ANTES de aislar en modo triangle
  let bakeSourceUv = oldUvCopy;
  let bakeSourceIdx = oldIdxCopy;
  if (normalizedMode === 'island' && shouldRebake && geo.index?.array?.length === tris * 3) {
    // En commitUnwrappedUVs, las esquinas de cada triángulo `t` se pueden remapear comparando posición o guardando por esquina.
    // Guardamos por esquina (t * 3 + k) desde beforeGeo para muestreo exacto independiente de la división de vértices!
    const perCornerUv = new Float32Array(tris * 6);
    if (oldUvCopy) {
      for (let t = 0; t < tris; t++) {
        const t3 = t * 3;
        for (let k = 0; k < 3; k++) {
          const vi = oldIdxCopy ? oldIdxCopy[t3 + k] : t3 + k;
          perCornerUv[(t3 + k) * 2] = oldUvCopy[vi * 2];
          perCornerUv[(t3 + k) * 2 + 1] = oldUvCopy[vi * 2 + 1];
        }
      }
      bakeSourceUv = perCornerUv;
      bakeSourceIdx = null;
    }
  }

  if (normalizedMode === 'triangle') {
    const preSplitUv = geo.attributes.uv?.array ? new Float32Array(geo.attributes.uv.array) : null;
    const preSplitIdx = geo.index?.array ? new Uint32Array(geo.index.array) : null;
    splitGeometryTrianglesIsolated(geo);
    if (shouldRebake && oldUvCopy) {
      const perCornerUv = new Float32Array(tris * 6);
      for (let t = 0; t < tris; t++) {
        const t3 = t * 3;
        for (let k = 0; k < 3; k++) {
          const vi = oldIdxCopy ? oldIdxCopy[t3 + k] : t3 + k;
          perCornerUv[(t3 + k) * 2] = oldUvCopy[vi * 2];
          perCornerUv[(t3 + k) * 2 + 1] = oldUvCopy[vi * 2 + 1];
        }
      }
      bakeSourceUv = perCornerUv;
      bakeSourceIdx = null;
    } else if (preSplitUv && hadMap && !shouldRebake) {
      // Ya no necesita rebake porque preservó UVs por vértice idénticas
      bakeSourceUv = null;
    } else if (!preSplitUv) {
      bakeSourceUv = null;
    }
    void preSplitIdx;
  }

  let tex = oldMap;
  const W = oldW;
  const H = oldH;
  let workingData;
  let workingBase;

  if (!tex || !tex.mipmaps?.[0]?.data || !(tex.mipmaps[0].data instanceof Uint8Array || tex.mipmaps[0].data instanceof Uint8ClampedArray)) {
    workingData = new Uint8Array(W * H * 4);
    workingBase = new Uint8Array(W * H * 4);
    if (oldTexData) {
      workingData.set(oldTexData);
      workingBase.set(oldTexData);
    } else {
      for (let i = 0; i < W * H; i++) {
        const o = i * 4;
        workingData[o] = bgRgba[0];
        workingData[o + 1] = bgRgba[1];
        workingData[o + 2] = bgRgba[2];
        workingData[o + 3] = bgRgba[3];
        workingBase[o] = bgRgba[0];
        workingBase[o + 1] = bgRgba[1];
        workingBase[o + 2] = bgRgba[2];
        workingBase[o + 3] = bgRgba[3];
      }
    }
    tex = new Texture(null, {
      mipmaps: [{ data: workingData, width: W, height: H }],
      width: W,
      height: H,
      wrapS: 'clamp',
      wrapT: 'clamp',
      minFilter: 'linear-mipmap',
      magFilter: 'linear',
      flipY: false,
      colorSpace: 'srgb',
      userData: {
        isPaintTexture: true,
        customName: oldMap?.userData?.customName || `UV · ${mesh.name || 'Malla'}`,
        backgroundMode: oldMap?.userData?.backgroundMode || 'solid',
        baseColorHex: rgbToHex(bgRgba[0], bgRgba[1], bgRgba[2]),
        basePixels: workingBase,
      },
    });
    mat.map = tex;
    if (!hadMap && mat.color?.setHex && tex.userData?.backgroundMode !== 'transparent') {
      mat.color.setHex(0xffffff);
    }
    mat.needsUpdate = true;
    mat.invalidate?.();
  } else {
    workingData = new Uint8Array(oldTexData || tex.mipmaps[0].data);
    workingBase = beforeBasePixels ? new Uint8Array(beforeBasePixels) : new Uint8Array(workingData);
    tex.mipmaps = [{ data: workingData, width: W, height: H }];
    tex.width = W;
    tex.height = H;
    tex.userData = {
      ...(tex.userData || {}),
      isPaintTexture: true,
      baseColorHex: tex.userData?.baseColorHex || rgbToHex(bgRgba[0], bgRgba[1], bgRgba[2]),
      basePixels: workingBase,
    };
  }

  if (shouldRebake && oldTexData && bakeSourceUv) {
    bakeOldTextureOntoCurrentUvs(
      bakeSourceUv,
      bakeSourceIdx,
      oldTexData,
      oldW,
      oldH,
      mesh,
      workingData,
      workingBase,
      W,
      H,
      bgRgba
    );
  }
  tex.needsUpdate = true;

  const islands = normalizedMode === 'triangle'
    ? (() => {
        const triIsland = new Int32Array(tris);
        const islandTris = new Array(tris);
        for (let t = 0; t < tris; t++) {
          triIsland[t] = t;
          islandTris[t] = [t];
        }
        return { triCount: tris, triIsland, islandTris };
      })()
    : buildUvIslands(geo);

  return {
    mesh,
    mode: normalizedMode,
    tex,
    width: W,
    height: H,
    bgRgba,
    hadMap,
    beforeGeo,
    beforeSubsurf,
    beforeMatColorHex,
    beforeMatTransparent,
    beforeTexData: oldTexData,
    beforeTexW: oldW,
    beforeTexH: oldH,
    beforeBasePixels,
    triCount: islands.triCount,
    triIsland: islands.triIsland,
    islandTris: islands.islandTris,
    selectedTris: new Uint8Array(islands.triCount),
  };
}

export function getUvUnitTris(session, triIndex) {
  if (!session || triIndex < 0 || triIndex >= session.triCount) return [];
  const cid = session.triIsland[triIndex];
  return session.islandTris[cid] || [triIndex];
}

export function toggleUvSelection(session, triIndex, { forceSelect = null } = {}) {
  if (!session || triIndex < 0 || triIndex >= session.triCount) return false;
  const tris = getUvUnitTris(session, triIndex);
  if (!tris.length) return false;
  const nextVal = forceSelect === null ? (session.selectedTris[triIndex] ? 0 : 1) : (forceSelect ? 1 : 0);
  let changed = false;
  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    if (session.selectedTris[t] !== nextVal) {
      session.selectedTris[t] = nextVal;
      changed = true;
    }
  }
  return changed;
}

export function selectAllUvs(session) {
  if (!session) return;
  session.selectedTris.fill(1);
}

export function clearUvSelection(session) {
  if (!session) return;
  session.selectedTris.fill(0);
}

export function invertUvSelection(session) {
  if (!session) return;
  for (let t = 0; t < session.triCount; t++) {
    session.selectedTris[t] = session.selectedTris[t] ? 0 : 1;
  }
}

export function getSelectedUvTris(session) {
  if (!session) return [];
  const list = [];
  for (let t = 0; t < session.triCount; t++) {
    if (session.selectedTris[t]) list.push(t);
  }
  return list;
}

export function getSelectedUvVerts(session) {
  const geo = session?.mesh?.geometry;
  const uvArr = geo?.attributes?.uv?.array;
  if (!geo || !uvArr) return [];
  const idx = geo.index ? geo.index.array : null;
  const seen = new Set();
  const verts = [];
  for (let t = 0; t < session.triCount; t++) {
    if (!session.selectedTris[t]) continue;
    const t3 = t * 3;
    for (let k = 0; k < 3; k++) {
      const vi = idx ? idx[t3 + k] : t3 + k;
      if (!seen.has(vi)) {
        seen.add(vi);
        verts.push(vi);
      }
    }
  }
  return verts;
}

export function getSelectedUvBounds(session) {
  const geo = session?.mesh?.geometry;
  const uvArr = geo?.attributes?.uv?.array;
  if (!geo || !uvArr) return null;
  const idx = geo.index ? geo.index.array : null;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  let count = 0;

  for (let t = 0; t < session.triCount; t++) {
    if (!session.selectedTris[t]) continue;
    count++;
    const t3 = t * 3;
    for (let k = 0; k < 3; k++) {
      const vi = idx ? idx[t3 + k] : t3 + k;
      const u = uvArr[vi * 2];
      const v = uvArr[vi * 2 + 1];
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  }

  if (!count || !Number.isFinite(minU)) return null;
  return {
    count,
    minU,
    maxU,
    minV,
    maxV,
    spanU: Math.max(1e-4, maxU - minU),
    spanV: Math.max(1e-4, maxV - minV),
    centerU: (minU + maxU) * 0.5,
    centerV: (minV + maxV) * 0.5,
  };
}

function pointTriDistSq(px, py, ax, ay, bx, by, cx, cy) {
  const segDistSq = (x0, y0, x1, y1) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len2 = dx * dx + dy * dy;
    if (len2 <= 1e-12) return (px - x0) * (px - x0) + (py - y0) * (py - y0);
    const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len2));
    const qx = x0 + t * dx;
    const qy = y0 + t * dy;
    return (px - qx) * (px - qx) + (py - qy) * (py - qy);
  };
  return Math.min(segDistSq(ax, ay, bx, by), segDistSq(bx, by, cx, cy), segDistSq(cx, cy, ax, ay));
}

/**
 * Busca qué triángulo UV contiene (u, v) o está dentro de la tolerancia `edgeTol`.
 */
export function hitTestUvPoint(session, u, v, edgeTol = 0.015) {
  const geo = session?.mesh?.geometry;
  const uvArr = geo?.attributes?.uv?.array;
  if (!geo || !uvArr) return -1;
  const idx = geo.index ? geo.index.array : null;

  // Priorizar triángulos ya seleccionados si están justo bajo el cursor
  for (let pass = 0; pass < 2; pass++) {
    const wantSelected = pass === 0 ? 1 : 0;
    for (let t = session.triCount - 1; t >= 0; t--) {
      if ((session.selectedTris[t] ? 1 : 0) !== wantSelected) continue;
      const t3 = t * 3;
      const ia = (idx ? idx[t3] : t3) * 2;
      const ib = (idx ? idx[t3 + 1] : t3 + 1) * 2;
      const ic = (idx ? idx[t3 + 2] : t3 + 2) * 2;
      const ax = uvArr[ia], ay = uvArr[ia + 1];
      const bx = uvArr[ib], by = uvArr[ib + 1];
      const cx = uvArr[ic], cy = uvArr[ic + 1];
      const v0x = cx - ax, v0y = cy - ay;
      const v1x = bx - ax, v1y = by - ay;
      const v2x = u - ax, v2y = v - ay;
      const dot00 = v0x * v0x + v0y * v0y;
      const dot01 = v0x * v1x + v0y * v1y;
      const dot02 = v0x * v2x + v0y * v2y;
      const dot11 = v1x * v1x + v1y * v1y;
      const dot12 = v1x * v2x + v1y * v2y;
      const denom = dot00 * dot11 - dot01 * dot01;
      if (Math.abs(denom) > 1e-12) {
        const inv = 1 / denom;
        const bu = (dot11 * dot02 - dot01 * dot12) * inv;
        const bv = (dot00 * dot12 - dot01 * dot02) * inv;
        if (bu >= -1e-4 && bv >= -1e-4 && bu + bv <= 1 + 1e-4) {
          return t;
        }
      }
    }
  }

  let bestTri = -1;
  let bestD2 = edgeTol * edgeTol;
  for (let t = 0; t < session.triCount; t++) {
    const t3 = t * 3;
    const ia = (idx ? idx[t3] : t3) * 2;
    const ib = (idx ? idx[t3 + 1] : t3 + 1) * 2;
    const ic = (idx ? idx[t3 + 2] : t3 + 2) * 2;
    const d2 = pointTriDistSq(
      u,
      v,
      uvArr[ia], uvArr[ia + 1],
      uvArr[ib], uvArr[ib + 1],
      uvArr[ic], uvArr[ic + 1]
    );
    if (d2 <= bestD2) {
      bestD2 = d2;
      bestTri = t;
    }
  }
  return bestTri;
}

function markTriangleMask(uvArr, idx, trisList, W, H, outMask, padPx = 0) {
  outMask.fill(0);
  for (let ti = 0; ti < trisList.length; ti++) {
    const t = trisList[ti];
    const t3 = t * 3;
    const ia = (idx ? idx[t3] : t3) * 2;
    const ib = (idx ? idx[t3 + 1] : t3 + 1) * 2;
    const ic = (idx ? idx[t3 + 2] : t3 + 2) * 2;
    const ua = uvArr[ia], va = uvArr[ia + 1];
    const ub = uvArr[ib], vb = uvArr[ib + 1];
    const uc = uvArr[ic], vc = uvArr[ic + 1];
    const u0x = ub - ua, u0y = vb - va;
    const u1x = uc - ua, u1y = vc - va;
    const det = u0x * u1y - u1x * u0y;
    if (Math.abs(det) < 1e-10) continue;
    const invDet = 1 / det;

    const minU = Math.min(ua, ub, uc);
    const maxU = Math.max(ua, ub, uc);
    const minV = Math.min(va, vb, vc);
    const maxV = Math.max(va, vb, vc);

    const x0 = Math.max(0, Math.floor(minU * W) - padPx);
    const x1 = Math.min(W - 1, Math.ceil(maxU * W) + padPx);
    const y0 = Math.max(0, Math.floor(minV * H) - padPx);
    const y1 = Math.min(H - 1, Math.ceil(maxV * H) + padPx);

    const padNorm = padPx > 0 ? -Math.min(0.08, padPx / Math.max(4, Math.max((maxU - minU) * W, (maxV - minV) * H))) : -0.015;
    for (let py = y0; py <= y1; py++) {
      const pv = (py + 0.5) / H;
      const dy = pv - va;
      const row = py * W;
      for (let px = x0; px <= x1; px++) {
        const pu = (px + 0.5) / W;
        const dx = pu - ua;
        const w1 = (dx * u1y - u1x * dy) * invDet;
        const w2 = (u0x * dy - dx * u0y) * invDet;
        const w0 = 1 - w1 - w2;
        if (w0 >= padNorm && w1 >= padNorm && w2 >= padNorm) {
          outMask[row + px] = 1;
        }
      }
    }
  }
}

/**
 * Captura el estado previo a un movimiento/escala/rotación en 2D para transformar suavemente
 * y reubicar la pintura (`carryPaint`) desde las coordenadas originales sin degradación acumulativa.
 */
export function beginUvTransformSnapshot(session) {
  const geo = session?.mesh?.geometry;
  const uvArr = geo?.attributes?.uv?.array;
  const texData = session?.tex?.mipmaps?.[0]?.data;
  if (!geo || !uvArr || !texData) return null;

  const idx = geo.index ? geo.index.array : null;
  const bounds = getSelectedUvBounds(session);
  if (!bounds) return null;

  const selectedTris = getSelectedUvTris(session);
  const selectedVerts = getSelectedUvVerts(session);
  const unselectedTris = [];
  for (let t = 0; t < session.triCount; t++) {
    if (!session.selectedTris[t]) unselectedTris.push(t);
  }

  const W = session.width;
  const H = session.height;
  const selMask = new Uint8Array(W * H);
  const keepMask = new Uint8Array(W * H);
  markTriangleMask(uvArr, idx, selectedTris, W, H, selMask, 3);
  if (unselectedTris.length) {
    markTriangleMask(uvArr, idx, unselectedTris, W, H, keepMask, 1);
  }

  const vacatedMask = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    if (selMask[i] && !keepMask[i]) vacatedMask[i] = 1;
  }

  const beforeUv = new Float32Array(uvArr);
  const beforeRgba = new Uint8Array(texData);
  const beforeBaseRgba = session.tex.userData?.basePixels
    ? new Uint8Array(session.tex.userData.basePixels)
    : new Uint8Array(texData);

  return {
    beforeUv,
    beforeRgba,
    beforeBaseRgba,
    selectedTris,
    selectedVerts,
    vacatedMask,
    pivotU: bounds.centerU,
    pivotV: bounds.centerV,
    bounds,
  };
}

/**
 * Aplica traslación, escala y rotación respecto al snapshot y opcionalmente traslada lo pintado.
 */
export function applyUvTransformFromSnapshot(
  session,
  snapshot,
  {
    du = 0,
    dv = 0,
    scaleX = 1,
    scaleY = 1,
    angle = 0,
    pivotU = snapshot?.pivotU ?? 0.5,
    pivotV = snapshot?.pivotV ?? 0.5,
    carryPaint = true,
    previewOnly = false,
  } = {}
) {
  const geo = session?.mesh?.geometry;
  const uvAttr = geo?.attributes?.uv;
  if (!geo || !uvAttr || !uvAttr.array || !snapshot) return false;

  const uvArr = uvAttr.array;
  const beforeUv = snapshot.beforeUv;
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);

  for (let i = 0; i < snapshot.selectedVerts.length; i++) {
    const vi = snapshot.selectedVerts[i];
    const u0 = beforeUv[vi * 2];
    const v0 = beforeUv[vi * 2 + 1];
    const lx = (u0 - pivotU) * scaleX;
    const ly = (v0 - pivotV) * scaleY;
    const rx = lx * ca - ly * sa;
    const ry = lx * sa + ly * ca;
    uvArr[vi * 2] = Math.max(-0.5, Math.min(1.5, pivotU + rx + du));
    uvArr[vi * 2 + 1] = Math.max(-0.5, Math.min(1.5, pivotV + ry + dv));
  }

  uvAttr.needsUpdate = true;
  if (typeof uvAttr.version === 'number') uvAttr.version++;
  _triCache.delete(geo);

  const mip = session.tex?.mipmaps?.[0];
  if (mip && mip.data) {
    const W = session.width;
    const H = session.height;
    const dst = mip.data;
    const baseDst = session.tex.userData?.basePixels;

    if (!carryPaint) {
      dst.set(snapshot.beforeRgba);
      if (baseDst) baseDst.set(snapshot.beforeBaseRgba);
      session.tex.needsUpdate = true;
      return true;
    }

    dst.set(snapshot.beforeRgba);
    if (baseDst) baseDst.set(snapshot.beforeBaseRgba);

    const bg = session.bgRgba;
    const vac = snapshot.vacatedMask;
    for (let i = 0; i < W * H; i++) {
      if (!vac[i]) continue;
      const o = i * 4;
      dst[o] = bg[0];
      dst[o + 1] = bg[1];
      dst[o + 2] = bg[2];
      dst[o + 3] = bg[3];
      if (baseDst) {
        baseDst[o] = bg[0];
        baseDst[o + 1] = bg[1];
        baseDst[o + 2] = bg[2];
        baseDst[o + 3] = bg[3];
      }
    }

    const idx = geo.index ? geo.index.array : null;
    const srcRgba = snapshot.beforeRgba;
    const srcBase = snapshot.beforeBaseRgba;
    const padPx = previewOnly ? 1 : 2;

    for (let ti = 0; ti < snapshot.selectedTris.length; ti++) {
      const t = snapshot.selectedTris[ti];
      const t3 = t * 3;
      const ia = idx ? idx[t3] : t3;
      const ib = idx ? idx[t3 + 1] : t3 + 1;
      const ic = idx ? idx[t3 + 2] : t3 + 2;

      const ua = uvArr[ia * 2], va = uvArr[ia * 2 + 1];
      const ub = uvArr[ib * 2], vb = uvArr[ib * 2 + 1];
      const uc = uvArr[ic * 2], vc = uvArr[ic * 2 + 1];
      const u0x = ub - ua, u0y = vb - va;
      const u1x = uc - ua, u1y = vc - va;
      const det = u0x * u1y - u1x * u0y;
      if (Math.abs(det) < 1e-10) continue;
      const invDet = 1 / det;

      const oldUa = beforeUv[ia * 2], oldVa = beforeUv[ia * 2 + 1];
      const oldUb = beforeUv[ib * 2], oldVb = beforeUv[ib * 2 + 1];
      const oldUc = beforeUv[ic * 2], oldVc = beforeUv[ic * 2 + 1];

      const minU = Math.min(ua, ub, uc);
      const maxU = Math.max(ua, ub, uc);
      const minV = Math.min(va, vb, vc);
      const maxV = Math.max(va, vb, vc);
      const x0 = Math.max(0, Math.floor(minU * W) - padPx);
      const x1 = Math.min(W - 1, Math.ceil(maxU * W) + padPx);
      const y0 = Math.max(0, Math.floor(minV * H) - padPx);
      const y1 = Math.min(H - 1, Math.ceil(maxV * H) + padPx);
      const edgePad = previewOnly ? -0.025 : -0.04;

      for (let py = y0; py <= y1; py++) {
        const pv = (py + 0.5) / H;
        const dy = pv - va;
        const row = py * W;
        for (let px = x0; px <= x1; px++) {
          const pu = (px + 0.5) / W;
          const dx = pu - ua;
          const w1 = (dx * u1y - u1x * dy) * invDet;
          const w2 = (u0x * dy - dx * u0y) * invDet;
          const w0 = 1 - w1 - w2;
          if (w0 < edgePad || w1 < edgePad || w2 < edgePad) continue;

          const cw1 = Math.max(0, Math.min(1, w1));
          const cw2 = Math.max(0, Math.min(1, w2));
          const cw0 = Math.max(0, 1 - cw1 - cw2);
          const ws = cw0 + cw1 + cw2 || 1;
          const bw0 = cw0 / ws;
          const bw1 = cw1 / ws;
          const bw2 = cw2 / ws;

          const uOld = oldUa * bw0 + oldUb * bw1 + oldUc * bw2;
          const vOld = oldVa * bw0 + oldVb * bw1 + oldVc * bw2;

          const rgba = sampleRgbaBilinear(srcRgba, W, H, uOld, vOld, 'clamp', 'clamp');
          const po = (row + px) * 4;
          dst[po] = rgba[0];
          dst[po + 1] = rgba[1];
          dst[po + 2] = rgba[2];
          dst[po + 3] = rgba[3];
          if (baseDst) {
            const bRgba = sampleRgbaBilinear(srcBase, W, H, uOld, vOld, 'clamp', 'clamp');
            baseDst[po] = bRgba[0];
            baseDst[po + 1] = bRgba[1];
            baseDst[po + 2] = bRgba[2];
            baseDst[po + 3] = bRgba[3];
          }
        }
      }
    }

    if (!previewOnly) {
      const td = getPaintTriData(session.mesh, W, H, true);
      if (td?.pixelTriOwner && td?.gutterSource) {
        dilateGutterFull(dst, baseDst, td.pixelTriOwner, td.gutterSource, W, H);
      }
    }

    session.tex.needsUpdate = true;
  }

  return true;
}

/**
 * Reubica automáticamente todas las islas/triángulos sin solapamientos dentro de [0, 1].
 * - `preservePaint: true`: re-hornea la pintura actual a las nuevas posiciones UV.
 * - `preservePaint: false`: genera un lienzo nuevo limpio con el color base.
 */
export function autoRepackUvSession(session, { preservePaint = true } = {}) {
  const geo = session?.mesh?.geometry;
  const uvAttr = geo?.attributes?.uv;
  const mip = session?.tex?.mipmaps?.[0];
  if (!geo || !uvAttr || !uvAttr.array || !mip?.data) return false;

  const uvArr = uvAttr.array;
  const idx = geo.index ? geo.index.array : null;
  const W = session.width;
  const H = session.height;
  const units = session.islandTris || [];
  if (!units.length) return false;

  const prevUv = new Float32Array(uvArr);
  const prevRgba = preservePaint ? new Uint8Array(mip.data) : null;

  const unitBounds = new Array(units.length);
  const packItems = new Array(units.length);

  for (let ui = 0; ui < units.length; ui++) {
    const trisList = units[ui];
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    let areaSum = 0;

    for (let ti = 0; ti < trisList.length; ti++) {
      const t = trisList[ti];
      const t3 = t * 3;
      const ia = idx ? idx[t3] : t3;
      const ib = idx ? idx[t3 + 1] : t3 + 1;
      const ic = idx ? idx[t3 + 2] : t3 + 2;
      const ua = prevUv[ia * 2], va = prevUv[ia * 2 + 1];
      const ub = prevUv[ib * 2], vb = prevUv[ib * 2 + 1];
      const uc = prevUv[ic * 2], vc = prevUv[ic * 2 + 1];

      if (ua < minU) minU = ua; if (ua > maxU) maxU = ua;
      if (ub < minU) minU = ub; if (ub > maxU) maxU = ub;
      if (uc < minU) minU = uc; if (uc > maxU) maxU = uc;
      if (va < minV) minV = va; if (va > maxV) maxV = va;
      if (vb < minV) minV = vb; if (vb > maxV) maxV = vb;
      if (vc < minV) minV = vc; if (vc > maxV) maxV = vc;

      areaSum += Math.abs((ub - ua) * (vc - va) - (uc - ua) * (vb - va)) * 0.5;
    }

    const spanU = Math.max(1e-4, maxU - minU);
    const spanV = Math.max(1e-4, maxV - minV);
    unitBounds[ui] = { minU, minV, spanU, spanV };
    packItems[ui] = {
      index: ui,
      weight: Math.sqrt(Math.max(1e-5, areaSum || spanU * spanV)),
      aspect: Math.max(0.15, Math.min(6.5, spanU / spanV)),
    };
  }

  const rects = packDisjointMeshRects(packItems, W, H);
  const visitedVerts = new Set();

  for (let ui = 0; ui < units.length; ui++) {
    const trisList = units[ui];
    const b = unitBounds[ui];
    const r = rects[ui];
    const rW = Math.max(1e-5, r.x1 - r.x0);
    const rH = Math.max(1e-5, r.y1 - r.y0);

    for (let ti = 0; ti < trisList.length; ti++) {
      const t = trisList[ti];
      const t3 = t * 3;
      for (let k = 0; k < 3; k++) {
        const vi = idx ? idx[t3 + k] : t3 + k;
        if (visitedVerts.has(vi)) continue;
        visitedVerts.add(vi);
        const nu = (prevUv[vi * 2] - b.minU) / b.spanU;
        const nv = (prevUv[vi * 2 + 1] - b.minV) / b.spanV;
        uvArr[vi * 2] = r.x0 + nu * rW;
        uvArr[vi * 2 + 1] = r.y0 + nv * rH;
      }
    }
  }

  uvAttr.needsUpdate = true;
  if (typeof uvAttr.version === 'number') uvAttr.version++;
  geo._customUnwrappedUvs = true;
  _triCache.delete(geo);

  const dst = mip.data;
  const baseDst = session.tex.userData?.basePixels;
  const bg = session.bgRgba;

  if (preservePaint && prevRgba) {
    bakeOldTextureOntoCurrentUvs(prevUv, idx, prevRgba, W, H, session.mesh, dst, baseDst, W, H, bg);
  } else {
    const totalPx = W * H;
    for (let i = 0; i < totalPx; i++) {
      const o = i * 4;
      dst[o] = bg[0];
      dst[o + 1] = bg[1];
      dst[o + 2] = bg[2];
      dst[o + 3] = bg[3];
      if (baseDst) {
        baseDst[o] = bg[0];
        baseDst[o + 1] = bg[1];
        baseDst[o + 2] = bg[2];
        baseDst[o + 3] = bg[3];
      }
    }
  }

  session.tex.needsUpdate = true;
  return true;
}

/**
 * Restaura la malla y su textura exactamente al estado anterior a la sesión de edición UV.
 */
export function restoreUvSessionBeforeState(session) {
  if (!session?.mesh) return false;
  const { mesh } = session;
  if (typeof mesh.setGeometry === 'function') mesh.setGeometry(session.beforeGeo);
  else mesh.geometry = session.beforeGeo;
  HistoryManager.restoreSubsurfSnapshot(mesh, session.beforeSubsurf, session.beforeGeo);
  _triCache.delete(session.beforeGeo);

  const mat = getMeshPrimaryMaterial(mesh);
  if (mat) {
    if (!session.hadMap) {
      mat.map = null;
      session.tex?.dispose?.();
    } else if (session.tex && session.beforeTexData) {
      mat.map = session.tex;
      session.tex.mipmaps = [{ data: new Uint8Array(session.beforeTexData), width: session.beforeTexW, height: session.beforeTexH }];
      session.tex.width = session.beforeTexW;
      session.tex.height = session.beforeTexH;
      if (session.tex.userData) {
        if (session.beforeBasePixels) session.tex.userData.basePixels = new Uint8Array(session.beforeBasePixels);
        else delete session.tex.userData.basePixels;
      }
      session.tex.needsUpdate = true;
    }
    if (mat.color?.setHex) mat.color.setHex(session.beforeMatColorHex);
    mat.transparent = session.beforeMatTransparent;
    mat.needsUpdate = true;
    mat.invalidate?.();
  }
  return true;
}

/**
 * Construye el comando de historial único (`type: 'uvEdit'`) al confirmar la sesión.
 */
export function buildUvEditHistoryCommand(session) {
  if (!session?.mesh) return null;
  const mesh = session.mesh;
  const mat = getMeshPrimaryMaterial(mesh);
  const mip = session.tex?.mipmaps?.[0];
  const afterGeo = mesh.geometry.clone();
  const afterSubsurf = HistoryManager.captureSubsurfSnapshot(mesh);
  const afterTexData = mip?.data ? new Uint8Array(mip.data) : null;
  const afterBasePixels = session.tex?.userData?.basePixels ? new Uint8Array(session.tex.userData.basePixels) : null;

  return {
    type: 'uvEdit',
    label: session.mode === 'triangle' ? 'Edición UV por triángulos' : 'Edición UV por islas',
    mesh,
    beforeGeo: session.beforeGeo,
    afterGeo,
    beforeSubsurf: session.beforeSubsurf,
    afterSubsurf,
    tex: session.tex,
    hadMap: session.hadMap,
    beforeTexData: session.beforeTexData,
    afterTexData,
    beforeTexW: session.beforeTexW,
    beforeTexH: session.beforeTexH,
    afterTexW: session.width,
    afterTexH: session.height,
    beforeBasePixels: session.beforeBasePixels,
    afterBasePixels,
    beforeMatColorHex: session.beforeMatColorHex,
    afterMatColorHex: mat?.color?.getHex ? mat.color.getHex() : 0xffffff,
    beforeMatTransparent: session.beforeMatTransparent,
    afterMatTransparent: Boolean(mat?.transparent),
  };
}
