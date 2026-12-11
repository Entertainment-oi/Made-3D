import { Texture } from '../../../made3d.module.js';
import { isInternalHelperNode } from './buffers.js';

const _texDataUrlCache = new WeakMap();

export function canvasToDataUrlAsync(cv, mime = 'image/png', quality) {
  return new Promise((resolve) => {
    if (!cv) {
      resolve(null);
      return;
    }
    if (typeof cv.toBlob === 'function' && typeof FileReader !== 'undefined') {
      try {
        cv.toBlob((blob) => {
          if (!blob) {
            try { resolve(cv.toDataURL(mime, quality)); } catch (_) { resolve(null); }
            return;
          }
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(blob);
        }, mime, quality);
        return;
      } catch (_) {
        /* fallback sync */
      }
    }
    try {
      resolve(cv.toDataURL(mime, quality));
    } catch (_) {
      resolve(null);
    }
  });
}

export function textureToCanvas(tex) {
  if (!tex || typeof document === 'undefined') return null;
  try {
    if (tex.image) {
      const img = tex.image;
      const w = img.naturalWidth || img.videoWidth || img.width || tex.width || 0;
      const h = img.naturalHeight || img.videoHeight || img.height || tex.height || 0;
      if (w > 0 && h > 0) {
        if (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement) {
          return img;
        }
        const cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        const ctx = cv.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          return cv;
        }
      }
    }
    const mip = tex.mipmaps?.[0];
    if (!tex.compressed && mip && mip.data && mip.width > 0 && mip.height > 0 && mip.data.length >= mip.width * mip.height * 4) {
      const cv = document.createElement('canvas');
      cv.width = mip.width;
      cv.height = mip.height;
      const ctx = cv.getContext('2d');
      if (ctx) {
        const clamped = new Uint8ClampedArray(mip.width * mip.height * 4);
        clamped.set(mip.data.subarray(0, mip.width * mip.height * 4));
        ctx.putImageData(new ImageData(clamped, mip.width, mip.height), 0, 0);
        return cv;
      }
    }
  } catch (_) {
    return null;
  }
  return null;
}

export function mip0ToCanvas(mip0, flipY = false) {
  if (!mip0 || !mip0.data || !(mip0.width > 0) || !(mip0.height > 0) || typeof document === 'undefined') {
    return null;
  }
  const w = mip0.width | 0;
  const h = mip0.height | 0;
  const src = mip0.data;
  if (src.length < w * h * 4) return null;
  try {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d');
    if (!ctx) return null;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const rowBytes = w * 4;
    if (flipY) {
      for (let y = 0; y < h; y++) {
        const srcOff = (h - 1 - y) * rowBytes;
        rgba.set(src.subarray(srcOff, srcOff + rowBytes), y * rowBytes);
      }
    } else {
      rgba.set(src.subarray(0, w * h * 4));
    }
    ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
    return cv;
  } catch (_) {
    return null;
  }
}

export function getDirectImageDataUrl(tex) {
  const img = tex?.image;
  if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement && typeof img.src === 'string' && img.src.startsWith('data:')) {
    return img.src;
  }
  return null;
}

export function textureImageToDataUrl(tex) {
  if (!tex || typeof document === 'undefined') return null;
  const cached = _texDataUrlCache.get(tex);
  if (cached && cached.version === tex.version) return cached.dataUrl;

  const direct = getDirectImageDataUrl(tex);
  if (direct) {
    _texDataUrlCache.set(tex, { version: tex.version, dataUrl: direct });
    return direct;
  }

  const cv = textureToCanvas(tex);
  if (!cv) return null;
  try {
    const dataUrl = cv.toDataURL('image/png');
    _texDataUrlCache.set(tex, { version: tex.version, dataUrl });
    return dataUrl;
  } catch (_) {
    return null;
  }
}

export async function prewarmSceneTextureCache({ sceneStore, timeline, viewport } = {}) {
  const pending = [];
  const seen = new Set();

  const queueTex = (tex) => {
    if (!tex || !tex.isTexture || seen.has(tex)) return;
    seen.add(tex);
    if (tex.userData?.presetId) return;
    const cached = _texDataUrlCache.get(tex);
    if (cached && cached.version === tex.version) return;
    const direct = getDirectImageDataUrl(tex);
    if (direct) {
      _texDataUrlCache.set(tex, { version: tex.version, dataUrl: direct });
      return;
    }
    const cv = textureToCanvas(tex);
    const ver = tex.version;
    if (cv) {
      pending.push(
        canvasToDataUrlAsync(cv, 'image/png').then((dataUrl) => {
          if (dataUrl) _texDataUrlCache.set(tex, { version: ver, dataUrl });
        })
      );
      return;
    }
    if (typeof tex._decodeRgbaLevel0 === 'function') {
      pending.push(
        Promise.resolve()
          .then(() => tex._decodeRgbaLevel0())
          .then((mip0) => mip0ToCanvas(mip0, tex.flipY === true))
          .then((decodedCv) => (decodedCv ? canvasToDataUrlAsync(decodedCv, 'image/png') : null))
          .then((dataUrl) => {
            if (dataUrl) _texDataUrlCache.set(tex, { version: ver, dataUrl });
          })
          .catch(() => null)
      );
    }
  };

  for (const root of sceneStore?.userObjects || []) {
    if (!root || isInternalHelperNode(root)) continue;
    root.traverse?.((node) => {
      if (isInternalHelperNode(node)) return;
      const mats = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
      for (const m of mats) {
        if (!m) continue;
        queueTex(m.map);
        queueTex(m.normalMap);
        queueTex(m.roughnessMap);
        queueTex(m.metalnessMap);
        queueTex(m.metallicRoughnessMap);
        queueTex(m.aoMap);
        queueTex(m.emissiveMap);
        queueTex(m.matcap);
      }
    });
  }

  const allClips = timeline ? timeline.getAllClips(sceneStore?.animations) : (sceneStore?.animations || []);
  for (const clip of allClips) {
    for (const tr of clip?.tracks || []) {
      if (tr?.isObjectTrack && Array.isArray(tr.values)) {
        for (const v of tr.values) {
          if (v?.isTexture) queueTex(v);
        }
      }
    }
  }

  if (viewport?.scene?.environmentPreset === 'custom' && viewport.scene.environment) {
    queueTex(viewport.scene.environment);
  }

  if (pending.length) {
    await Promise.all(pending);
  }
}

export function loadImageAsync(dataUrl) {
  return new Promise((resolve) => {
    if (!dataUrl || typeof Image === 'undefined') {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

export function serializeTexturePool(pool, texMap, tex) {
  if (!tex || !tex.isTexture) return null;
  if (texMap.has(tex)) return texMap.get(tex);
  const idx = pool.length;
  texMap.set(tex, idx);

  const presetId = tex.userData?.presetId || null;
  const dataUrl = presetId ? null : textureImageToDataUrl(tex);
  let cleanUserData = {};
  if (tex.userData) {
    cleanUserData = { ...tex.userData };
    delete cleanUserData.basePixels;
  }
  pool.push({
    name: tex.name || '',
    presetId,
    dataUrl,
    width: tex.width || 0,
    height: tex.height || 0,
    colorSpace: tex.colorSpace || 'srgb',
    wrapS: tex.wrapS || 'repeat',
    wrapT: tex.wrapT || 'repeat',
    minFilter: tex.minFilter || 'linear-mipmap',
    magFilter: tex.magFilter || 'linear',
    flipY: tex.flipY !== false,
    texCoord: tex.texCoord || 0,
    rotation: tex.rotation || 0,
    repeat: [tex.repeat?.x ?? 1, tex.repeat?.y ?? 1],
    offset: [tex.offset?.x ?? 0, tex.offset?.y ?? 0],
    center: [tex.center?.x ?? 0, tex.center?.y ?? 0],
    userData: cleanUserData,
  });
  return idx;
}

export async function deserializeTextureEntry(entry) {
  if (!entry) return null;
  const opts = {
    name: entry.name || '',
    colorSpace: entry.colorSpace || 'srgb',
    wrapS: entry.wrapS || 'repeat',
    wrapT: entry.wrapT || 'repeat',
    minFilter: entry.minFilter || 'linear-mipmap',
    magFilter: entry.magFilter || 'linear',
    flipY: entry.flipY !== false,
    texCoord: entry.texCoord || 0,
    rotation: entry.rotation || 0,
    repeat: { x: entry.repeat?.[0] ?? 1, y: entry.repeat?.[1] ?? 1 },
    offset: { x: entry.offset?.[0] ?? 0, y: entry.offset?.[1] ?? 0 },
    center: { x: entry.center?.[0] ?? 0, y: entry.center?.[1] ?? 0 },
    userData: entry.userData ? { ...entry.userData } : {},
  };

  let tex = null;
  if (entry.presetId && typeof Texture.createPreset === 'function') {
    tex = Texture.createPreset(entry.presetId, opts);
  } else if (entry.dataUrl) {
    const img = await loadImageAsync(entry.dataUrl);
    if (img) {
      tex = new Texture(img, {
        ...opts,
        width: img.naturalWidth || img.width || entry.width || 0,
        height: img.naturalHeight || img.height || entry.height || 0,
      });
    }
  }
  if (tex) {
    if (entry.userData && typeof entry.userData === 'object') {
      tex.userData = { ...(tex.userData || {}), ...entry.userData };
    }
    tex.name = entry.name || tex.name || '';
    tex.needsUpdate = true;
  }
  return tex;
}
