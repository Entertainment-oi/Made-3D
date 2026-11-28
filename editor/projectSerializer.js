import {
  Scene,
  Fog,
  Color,
  Mat4,
  PerspectiveCamera,
  OrthographicCamera,
  Renderer,
  Object3D,
  Mesh,
  Geometry,
  BufferAttribute,
  StandardMaterial,
  BasicMaterial,
  Texture,
  DirectionalLight,
  PointLight,
  SpotLight,
  AmbientLight,
  BoxGeometry,
  SphereGeometry,
  autoScaleObject,
  loadGLTFLoader,
  loadOBJLoader,
  loadZipLoader,
  loadGLTFExporter,
  loadTextGeometry,
} from '../made3d.module.js';
import {
  ToonMaterial,
  HologramMaterial,
  MatcapMaterial,
  FresnelMaterial,
  DissolveMaterial,
} from '../src/modules/stylized.js';
import {
  Bone,
  Skeleton,
  SkinnedMesh,
  SkeletonHelper,
  Rigger,
} from '../src/modules/rigging.js';
import { EditableMesh, syncMeshSubsurf } from '../src/modules/modeling.js';
import { CameraHelper } from '../src/modules/helpers.js';
import {
  AnimationClip,
  VectorKeyframeTrack,
  QuaternionKeyframeTrack,
  NumberArrayKeyframeTrack,
  NumberKeyframeTrack,
  ColorKeyframeTrack,
  BooleanKeyframeTrack,
  ObjectKeyframeTrack,
} from '../src/modules/animation.js';
import {
  createProceduralEnvironment,
  createEnvironmentFromImage,
  createEnvironmentFromLinearImage,
} from '../src/modules/environment.js';
import { syncAllRanges } from './ui/rangeControls.js';

const PROJECT_FORMAT_VERSION = 1;

function isInternalHelperNode(node) {
  if (!node) return true;
  if (typeof node.isHelper === 'function' && node.isHelper()) return true;
  return Boolean(
    node.isGizmo ||
      node.isTransformGizmo ||
      node.isSelectionOutline ||
      node.isSkeletonHelper ||
      node.isCameraHelper ||
      node.isLightOverlay ||
      node.isCameraOverlay ||
      node.isGridHelper ||
      node.isFloor
  );
}

// ───────── Base64 <-> TypedArray ─────────
function uint8ToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToUint8(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const _texDataUrlCache = new WeakMap();

function encodeTypedArray(arr, { binary = false } = {}) {
  if (!arr) return null;
  let typed = arr;
  if (Array.isArray(arr)) typed = new Float32Array(arr);
  const typeName = typed.constructor?.name || 'Float32Array';
  if (binary) {
    return { __m3dTyped: typeName, data: typed };
  }
  const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
  return { __m3dTyped: typeName, b64: uint8ToBase64(bytes) };
}

function decodeTypedArray(enc) {
  if (!enc) return null;
  if (ArrayBuffer.isView(enc)) return enc;
  if (Array.isArray(enc)) return new Float32Array(enc);
  if (enc.__m3dTyped && ArrayBuffer.isView(enc.data)) return enc.data;
  if (enc.__m3dTyped && typeof enc.b64 === 'string') {
    const bytes = base64ToUint8(enc.b64);
    const buf = bytes.buffer;
    switch (enc.__m3dTyped) {
      case 'Uint32Array':
        return new Uint32Array(buf);
      case 'Uint16Array':
        return new Uint16Array(buf);
      case 'Int32Array':
        return new Int32Array(buf);
      case 'Uint8Array':
        return bytes;
      case 'Float32Array':
      default:
        return new Float32Array(buf);
    }
  }
  return null;
}

// ───────── Texturas ─────────
function canvasToDataUrlAsync(cv, mime = 'image/png', quality) {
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

function textureToCanvas(tex) {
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
    if (mip && mip.data && mip.width > 0 && mip.height > 0 && mip.data.length >= mip.width * mip.height * 4) {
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

function getDirectImageDataUrl(tex) {
  const img = tex?.image;
  if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement && typeof img.src === 'string' && img.src.startsWith('data:')) {
    return img.src;
  }
  return null;
}

function textureImageToDataUrl(tex) {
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
    if (!cv) return;
    const ver = tex.version;
    pending.push(
      canvasToDataUrlAsync(cv, 'image/png').then((dataUrl) => {
        if (dataUrl) _texDataUrlCache.set(tex, { version: ver, dataUrl });
      })
    );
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

function loadImageAsync(dataUrl) {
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

function serializeTexturePool(pool, texMap, tex) {
  if (!tex || !tex.isTexture) return null;
  if (texMap.has(tex)) return texMap.get(tex);
  const idx = pool.length;
  texMap.set(tex, idx);

  const presetId = tex.userData?.presetId || null;
  const dataUrl = presetId ? null : textureImageToDataUrl(tex);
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
    userData: tex.userData ? { ...tex.userData } : {},
  });
  return idx;
}

async function deserializeTextureEntry(entry) {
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
    tex.name = entry.name || tex.name || '';
    tex.needsUpdate = true;
  }
  return tex;
}

// ───────── Materiales ─────────
function serializeMaterialPool(matPool, matMap, texPool, texMap, mat) {
  if (!mat) return null;
  if (Array.isArray(mat)) {
    return { isArray: true, items: mat.map((m) => serializeMaterialPool(matPool, matMap, texPool, texMap, m)) };
  }
  if (matMap.has(mat)) return matMap.get(mat);
  const idx = matPool.length;
  matMap.set(mat, idx);

  const data = {
    type: mat.type || 'standard',
    name: mat.name || '',
    visible: mat.visible !== false,
    color: mat.color ? mat.color.getHex() : 0xffffff,
    opacity: mat.opacity ?? 1,
    transparent: Boolean(mat.transparent),
    depthWrite: mat._depthWrite,
    side: mat.side || 'front',
    blending: mat.blending || 'normal',
    twoPass: mat.twoPass !== false,
    frustumCulled: mat.frustumCulled !== false,
    wireframe: Boolean(mat.wireframe),
    fog: mat.fog !== false,
    receiveShadow: mat.receiveShadow !== false,
    vertexColors: Boolean(mat.vertexColors),
    alphaTest: mat.alphaTest || 0,
    shininess: typeof mat.getShininess === 'function' ? mat.getShininess() : (mat.shininess ?? 36),
    specular: mat.specular ?? 1,
    map: serializeTexturePool(texPool, texMap, mat.map),
  };

  if (mat.type === 'standard') {
    data.hasPbr = Boolean(mat.hasPbr);
    data.roughness = mat.roughness ?? 1;
    data.metalness = mat.metalness ?? 0;
    data.emissive = mat.emissive ? mat.emissive.getHex() : 0x000000;
    data.normalScale = [mat.normalScale?.x ?? 1, mat.normalScale?.y ?? 1];
    data.aoMapIntensity = mat.aoMapIntensity ?? 1;
    data.envMapIntensity = mat.envMapIntensity ?? 1;
    data.normalMap = serializeTexturePool(texPool, texMap, mat.normalMap);
    data.roughnessMap = serializeTexturePool(texPool, texMap, mat.roughnessMap);
    data.metalnessMap = serializeTexturePool(texPool, texMap, mat.metalnessMap);
    data.metallicRoughnessMap = serializeTexturePool(texPool, texMap, mat.metallicRoughnessMap);
    data.aoMap = serializeTexturePool(texPool, texMap, mat.aoMap);
    data.emissiveMap = serializeTexturePool(texPool, texMap, mat.emissiveMap);
  } else if (mat.type === 'toon') {
    data.steps = mat.steps ?? 3;
    data.smoothness = mat.smoothness ?? 0.06;
    data.shadowColor = mat.shadowColor ? mat.shadowColor.getHex() : 0x4b4a7a;
    data.shadowTint = mat.shadowTint ?? 0.45;
    data.rimColor = mat.rimColor ? mat.rimColor.getHex() : 0xffffff;
    data.rimPower = mat.rimPower ?? 3.5;
    data.rimStrength = mat.rimStrength ?? 0.7;
    data.inkColor = mat.inkColor ? mat.inkColor.getHex() : 0x111522;
    data.inkWidth = mat.inkWidth ?? 0.22;
  } else if (mat.type === 'hologram') {
    data.stripeColor = mat.stripeColor ? mat.stripeColor.getHex() : 0x7dd3fc;
    data.fresnelPower = mat.fresnelPower ?? 2.2;
    data.scanlineDensity = mat.scanlineDensity ?? 18;
    data.scanlineSpeed = mat.scanlineSpeed ?? 2.4;
    data.glitchStrength = mat.glitchStrength ?? 0.35;
  } else if (mat.type === 'matcap') {
    data.matcap = serializeTexturePool(texPool, texMap, mat.matcap);
    data.rimColor = mat.rimColor ? mat.rimColor.getHex() : 0xdbeafe;
    data.glossiness = mat.glossiness ?? 0.55;
    data.metalness = mat.metalness ?? 0.25;
  } else if (mat.type === 'fresnel') {
    data.rimColor = mat.rimColor ? mat.rimColor.getHex() : 0x38bdf8;
    data.fresnelPower = mat.fresnelPower ?? 2.6;
    data.fresnelIntensity = mat.fresnelIntensity ?? 1.6;
    data.iridescence = mat.iridescence ?? 0.55;
    data.pulseSpeed = mat.pulseSpeed ?? 1.8;
  } else if (mat.type === 'dissolve') {
    data.progress = mat.progress ?? 0.35;
    data.autoAnimate = mat.autoAnimate !== false;
    data.speed = mat.speed ?? 0.45;
    data.edgeColor = mat.edgeColor ? mat.edgeColor.getHex() : 0xff5a1f;
    data.edgeWidth = mat.edgeWidth ?? 0.09;
    data.noiseScale = mat.noiseScale ?? 3.8;
  }

  matPool.push(data);
  return idx;
}

function deserializeMaterialEntry(d, textures) {
  if (!d) return new StandardMaterial({ color: 0x4f86f7 });
  const getTex = (idx) => (idx != null && textures[idx] ? textures[idx] : null);
  const base = {
    name: d.name || '',
    visible: d.visible !== false,
    color: d.color ?? 0xffffff,
    opacity: d.opacity ?? 1,
    transparent: Boolean(d.transparent),
    depthWrite: d.depthWrite,
    side: d.side || 'front',
    blending: d.blending || 'normal',
    twoPass: d.twoPass !== false,
    frustumCulled: d.frustumCulled !== false,
    wireframe: Boolean(d.wireframe),
    fog: d.fog !== false,
    receiveShadow: d.receiveShadow !== false,
    vertexColors: Boolean(d.vertexColors),
    alphaTest: d.alphaTest || 0,
    shininess: d.shininess ?? 36,
    specular: d.specular ?? 1,
    map: getTex(d.map),
  };

  let mat;
  if (d.type === 'basic') {
    mat = new BasicMaterial(base);
  } else if (d.type === 'toon') {
    mat = new ToonMaterial({
      ...base,
      steps: d.steps ?? 3,
      smoothness: d.smoothness ?? 0.06,
      shadowColor: d.shadowColor ?? 0x4b4a7a,
      shadowTint: d.shadowTint ?? 0.45,
      rimColor: d.rimColor ?? 0xffffff,
      rimPower: d.rimPower ?? 3.5,
      rimStrength: d.rimStrength ?? 0.7,
      inkColor: d.inkColor ?? 0x111522,
      inkWidth: d.inkWidth ?? 0.22,
    });
  } else if (d.type === 'hologram') {
    mat = new HologramMaterial({
      ...base,
      stripeColor: d.stripeColor ?? 0x7dd3fc,
      fresnelPower: d.fresnelPower ?? 2.2,
      scanlineDensity: d.scanlineDensity ?? 18,
      scanlineSpeed: d.scanlineSpeed ?? 2.4,
      glitchStrength: d.glitchStrength ?? 0.35,
    });
  } else if (d.type === 'matcap') {
    mat = new MatcapMaterial({
      ...base,
      matcap: getTex(d.matcap),
      rimColor: d.rimColor ?? 0xdbeafe,
      glossiness: d.glossiness ?? 0.55,
      metalness: d.metalness ?? 0.25,
    });
  } else if (d.type === 'fresnel') {
    mat = new FresnelMaterial({
      ...base,
      rimColor: d.rimColor ?? 0x38bdf8,
      fresnelPower: d.fresnelPower ?? 2.6,
      fresnelIntensity: d.fresnelIntensity ?? 1.6,
      iridescence: d.iridescence ?? 0.55,
      pulseSpeed: d.pulseSpeed ?? 1.8,
    });
  } else if (d.type === 'dissolve') {
    mat = new DissolveMaterial({
      ...base,
      progress: d.progress ?? 0.35,
      autoAnimate: d.autoAnimate !== false,
      speed: d.speed ?? 0.45,
      edgeColor: d.edgeColor ?? 0xff5a1f,
      edgeWidth: d.edgeWidth ?? 0.09,
      noiseScale: d.noiseScale ?? 3.8,
    });
  } else {
    const stdOpts = {
      ...base,
      emissive: d.emissive ?? 0x000000,
      normalScale: d.normalScale ? { x: d.normalScale[0], y: d.normalScale[1] } : 1,
      aoMapIntensity: d.aoMapIntensity ?? 1,
      envMapIntensity: d.envMapIntensity ?? 1,
      normalMap: getTex(d.normalMap),
      roughnessMap: getTex(d.roughnessMap),
      metalnessMap: getTex(d.metalnessMap),
      metallicRoughnessMap: getTex(d.metallicRoughnessMap),
      aoMap: getTex(d.aoMap),
      emissiveMap: getTex(d.emissiveMap),
    };
    if (d.hasPbr) {
      stdOpts.hasPbr = true;
      stdOpts.roughness = d.roughness ?? 1;
      stdOpts.metalness = d.metalness ?? 0;
    }
    mat = new StandardMaterial(stdOpts);
  }
  if (d.opacity !== undefined && d.opacity < 0.999) {
    mat.setOpacity(d.opacity);
  }
  return mat;
}

// ───────── Geometría & EditableMesh ─────────
function serializeEditableMesh(em) {
  if (!em) return null;
  return {
    verts: em.verts.map((v) => [v.x, v.y, v.z]),
    faces: em.faces.map((f) => f.slice()),
    faceUvs: em.faceUvs ? em.faceUvs.map((uvs) => uvs.map((uv) => [uv[0], uv[1]])) : null,
    looseEdges: em.looseEdges ? em.looseEdges.map((e) => [e[0], e[1]]) : [],
    creases: em.creases && em.creases.size ? Array.from(em.creases.entries()) : [],
    autoSmoothCos: em.autoSmoothCos ?? null,
  };
}

function deserializeEditableMesh(data) {
  if (!data) return null;
  const verts = (data.verts || []).map((v) => ({ x: v[0], y: v[1], z: v[2] }));
  const faces = (data.faces || []).map((f) => f.slice());
  const faceUvs = data.faceUvs ? data.faceUvs.map((uvs) => uvs.map((uv) => [uv[0], uv[1]])) : null;
  const looseEdges = (data.looseEdges || []).map((e) => [e[0], e[1]]);
  const creases = new Map(data.creases || []);
  const em = new EditableMesh(verts, faces, faceUvs, looseEdges, creases);
  if (data.autoSmoothCos !== undefined && data.autoSmoothCos !== null) {
    em.autoSmoothCos = data.autoSmoothCos;
  }
  return em;
}

function serializeGeometry(geo, { binaryTypedArrays = false } = {}) {
  if (!geo) return null;
  if (geo.isTextGeometry && geo.textOptions) {
    return {
      kind: 'text',
      textOptions: { ...geo.textOptions },
    };
  }

  const attributes = {};
  for (const [name, attr] of Object.entries(geo.attributes || {})) {
    if (!attr || !attr.array) continue;
    attributes[name] = {
      itemSize: attr.itemSize,
      normalized: Boolean(attr.normalized),
      data: encodeTypedArray(attr.array, { binary: binaryTypedArrays }),
    };
  }

  const morphAttributes = {};
  if (geo.morphAttributes) {
    for (const [key, list] of Object.entries(geo.morphAttributes)) {
      if (!Array.isArray(list) || !list.length) continue;
      morphAttributes[key] = list.map((attr) => ({
        itemSize: attr.itemSize,
        normalized: Boolean(attr.normalized),
        data: encodeTypedArray(attr.array, { binary: binaryTypedArrays }),
      }));
    }
  }

  return {
    kind: 'buffer',
    attributes,
    index: geo.index && geo.index.array ? encodeTypedArray(geo.index.array, { binary: binaryTypedArrays }) : null,
    morphAttributes,
    morphTargetsRelative: geo.morphTargetsRelative !== false,
    modifiedBySculpt: Boolean(geo._modifiedBySculpt),
  };
}

async function deserializeGeometry(data) {
  if (!data) return null;
  if (data.kind === 'text' && data.textOptions) {
    const { TextGeometry } = await loadTextGeometry();
    return new TextGeometry({ ...data.textOptions });
  }
  const geo = new Geometry();
  geo.morphTargetsRelative = data.morphTargetsRelative !== false;
  if (data.modifiedBySculpt) geo._modifiedBySculpt = true;

  for (const [name, attr] of Object.entries(data.attributes || {})) {
    const arr = decodeTypedArray(attr.data);
    if (arr) {
      const ba = new BufferAttribute(arr, attr.itemSize || 3, Boolean(attr.normalized));
      geo.attributes[name] = ba;
    }
  }
  if (data.index) {
    const idxArr = decodeTypedArray(data.index);
    if (idxArr) geo.setIndex(idxArr);
  }
  if (data.morphAttributes) {
    for (const [key, list] of Object.entries(data.morphAttributes)) {
      geo.morphAttributes[key] = (list || []).map((attr) => {
        const arr = decodeTypedArray(attr.data);
        return new BufferAttribute(arr, attr.itemSize || 3, Boolean(attr.normalized));
      });
    }
  }
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

// ───────── Captura de Icono ("lo último que viste") ─────────
export function captureViewportThumbnail(viewport, sceneStore, cameraView, { width = 480, height = 270 } = {}) {
  if (!viewport?.renderer || !viewport?.scene) return null;
  const activeCam = cameraView?.activeSceneCam || viewport.camera || viewport.perspCam;
  if (!activeCam) return null;
  try {
    const cv = viewport.renderer.renderToCanvas(viewport.scene, activeCam, width, height, {
      hideHelpers: true,
      includeGrid: Boolean(sceneStore?.grid?.visible),
      opaque: true,
      viewportCamera: activeCam,
    });
    if (!cv) return null;
    const webp = cv.toDataURL('image/webp', 0.8);
    if (webp && webp.startsWith('data:image/webp')) return webp;
    return cv.toDataURL('image/jpeg', 0.82);
  } catch (_) {
    try {
      const domCv = viewport.renderer.domElement;
      if (domCv && domCv.width > 0 && domCv.height > 0) {
        const thumb = document.createElement('canvas');
        thumb.width = width;
        thumb.height = height;
        const ctx = thumb.getContext('2d');
        if (ctx) {
          ctx.drawImage(domCv, 0, 0, width, height);
          return thumb.toDataURL('image/jpeg', 0.82);
        }
      }
    } catch (_) {
      /* ignore */
    }
    return null;
  }
}

export async function captureViewportThumbnailAsync(viewport, sceneStore, cameraView, { width = 480, height = 270 } = {}) {
  if (!viewport?.renderer || !viewport?.scene) return null;
  const activeCam = cameraView?.activeSceneCam || viewport.camera || viewport.perspCam;
  if (!activeCam) return null;
  try {
    const cv = viewport.renderer.renderToCanvas(viewport.scene, activeCam, width, height, {
      hideHelpers: true,
      includeGrid: Boolean(sceneStore?.grid?.visible),
      opaque: true,
      viewportCamera: activeCam,
    });
    if (!cv) return null;
    const webp = await canvasToDataUrlAsync(cv, 'image/webp', 0.8);
    if (webp && webp.startsWith('data:image/webp')) return webp;
    return await canvasToDataUrlAsync(cv, 'image/jpeg', 0.82);
  } catch (_) {
    return captureViewportThumbnail(viewport, sceneStore, cameraView, { width, height });
  }
}

// ───────── Serialización completa de escena del Estudio ─────────
export function serializeStudioScene({
  viewport,
  sceneStore,
  lighting,
  cameraView,
  timeline,
  getCameraMeta,
  binaryTypedArrays = false,
}) {
  const uidMap = new WeakMap();
  let nextUid = 1;
  const getUid = (node) => {
    if (!node) return null;
    if (node === viewport.scene) return '__SCENE__';
    let uid = uidMap.get(node);
    if (!uid) {
      uid = `n${nextUid++}`;
      uidMap.set(node, uid);
    }
    return uid;
  };

  // Pre-asignar UIDs para referencias cruzadas (huesos, animaciones, parent tracks)
  const assignRecursive = (node) => {
    if (!node || isInternalHelperNode(node)) return;
    getUid(node);
    if (Array.isArray(node.children)) {
      for (const ch of node.children) assignRecursive(ch);
    }
  };
  for (const root of sceneStore.userObjects || []) assignRecursive(root);

  const textures = [];
  const texMap = new WeakMap();
  const materials = [];
  const matMap = new WeakMap();

  const serializeNode = (node) => {
    if (!node || isInternalHelperNode(node)) return null;
    const uid = getUid(node);
    const out = {
      uid,
      kind: node.isSkinnedMesh
        ? 'skinnedMesh'
        : node.isMesh
        ? 'mesh'
        : node.isBone
        ? 'bone'
        : node.isCamera
        ? 'camera'
        : node.isDirectionalLight
        ? 'dirLight'
        : node.isSpotLight
        ? 'spotLight'
        : node.isPointLight
        ? 'pointLight'
        : 'group',
      name: node.name || '',
      visible: node.isLight && node.userData?.enabled !== undefined
        ? Boolean(node.userData.enabled)
        : node.visible !== false,
      castShadow: Boolean(node.castShadow),
      receiveShadow: node.receiveShadow !== false,
      pickable: node.pickable !== false,
      exportable: node.exportable !== false,
      outline: node.outline !== false,
      isFolder: Boolean(node.isFolder),
      isGroup: Boolean(node.isGroup),
      selectChildrenAsGroup: node.selectChildrenAsGroup !== false,
      isSpinning: Boolean(sceneStore.spinObjects?.has(node)),
      position: [node.position.x, node.position.y, node.position.z],
      pivot: node.pivot ? [node.pivot.x, node.pivot.y, node.pivot.z] : [0, 0, 0],
      quaternion: [node.quaternion.x, node.quaternion.y, node.quaternion.z, node.quaternion.w],
      scale: [node.scale.x, node.scale.y, node.scale.z],
      children: [],
    };

    if (out.kind === 'bone') {
      out.length = node.length || 0;
    } else if (out.kind === 'camera') {
      const meta = typeof getCameraMeta === 'function' ? getCameraMeta(node) : {};
      out.fov = node.fov ?? 50;
      out.near = node.near ?? 0.1;
      out.far = node.far ?? 400;
      out.renderWidth = node.renderWidth || 1920;
      out.renderHeight = node.renderHeight || 1080;
      out.showThirds = meta?.showThirds !== false;
      out.includeGrid = Boolean(meta?.includeGrid);
    } else if (out.kind === 'dirLight') {
      out.color = node.color ? node.color.getHex() : 0xfff5e4;
      out.intensity = node.intensity ?? 1.1;
      out.target = node.target ? [node.target.x, node.target.y, node.target.z] : [0, -1, 0];
      out.shadow = {
        mapSize: node.shadow?.mapSize ?? 1024,
        bias: node.shadow?.bias ?? 0.002,
        radius: node.shadow?.radius ?? 1.25,
        autoQuality: Boolean(node.shadow?.autoQuality),
      };
    } else if (out.kind === 'pointLight') {
      out.color = node.color ? node.color.getHex() : 0xffe4b5;
      out.intensity = node.intensity ?? 8;
      out.distance = node.distance ?? 10;
      out.decay = node.decay ?? 2;
      out.shadow = {
        mapSize: node.shadow?.mapSize ?? 1024,
        bias: node.shadow?.bias ?? 0.002,
        radius: node.shadow?.radius ?? 1.25,
        autoQuality: node.shadow?.autoQuality !== false,
      };
    } else if (out.kind === 'spotLight') {
      out.color = node.color ? node.color.getHex() : 0xfff1d6;
      out.intensity = node.intensity ?? 14;
      out.distance = node.distance ?? 18;
      out.angle = node.angle ?? Math.PI / 6;
      out.penumbra = node.penumbra ?? 0.3;
      out.decay = node.decay ?? 2;
      out.shadow = {
        mapSize: node.shadow?.mapSize ?? 1024,
        bias: node.shadow?.bias ?? 0.002,
        radius: node.shadow?.radius ?? 1.25,
        autoQuality: node.shadow?.autoQuality !== false,
      };
    } else if (out.kind === 'mesh' || out.kind === 'skinnedMesh') {
      out.geometry = serializeGeometry(node.geometry, { binaryTypedArrays });
      out.material = serializeMaterialPool(materials, matMap, textures, texMap, node.material);
      if (node._subsurf) {
        out.subsurf = {
          level: node._subsurf.level | 0,
          smoothness: node._subsurf.smoothness ?? 1,
          smoothShading: node._subsurf.smoothShading !== false,
          showCage: node._subsurf.showCage !== false,
          alwaysShowCage: Boolean(node._subsurf.alwaysShowCage),
          baseMesh: node._subsurf.baseMesh ? serializeEditableMesh(node._subsurf.baseMesh) : null,
        };
      }
      if (out.kind === 'skinnedMesh' && node.skeleton) {
        out.gpuSkinning = node.gpuSkinning !== false;
        out.skeleton = {
          boneUids: node.skeleton.bones.map((b) => getUid(b)),
          boneInverses: node.skeleton.boneInverses.map((m) => Array.from(m.elements)),
          autoInverses: Boolean(node.skeleton.autoInverses),
        };
      }
    }

    if (Array.isArray(node.children)) {
      for (const ch of node.children) {
        const ser = serializeNode(ch);
        if (ser) out.children.push(ser);
      }
    }
    return out;
  };

  const nodes = [];
  for (const root of sceneStore.userObjects || []) {
    const ser = serializeNode(root);
    if (ser) nodes.push(ser);
  }

  // Serializar animaciones del timeline
  const allClips = timeline ? timeline.getAllClips(sceneStore.animations) : (sceneStore.animations || []);
  const clips = allClips.map((clip) => {
    const owner = timeline?.getClipOwner(clip) || null;
    return {
      name: clip.name || 'Animación',
      duration: clip.duration ?? 3.0,
      ownerUid: owner ? getUid(owner) : null,
      tracks: (clip.tracks || []).map((tr) => {
        let trackType = 'vector';
        if (tr.isQuaternionTrack || tr.property === 'quaternion') trackType = 'quaternion';
        else if (tr.isColorTrack) trackType = 'color';
        else if (tr.isBooleanTrack) trackType = 'boolean';
        else if (tr.isObjectTrack) trackType = 'object';
        else if (tr.valueSize === 1) trackType = 'number';
        else if (tr.valueSize && tr.valueSize !== 3) trackType = 'numberArray';

        let valuesOut = null;
        if (trackType === 'object') {
          valuesOut = (tr.values || []).map((v) => {
            if (!v) return null;
            if (v.isObject3D) return { ref: 'node', uid: getUid(v) };
            if (v.isTexture) return { ref: 'texture', idx: serializeTexturePool(textures, texMap, v) };
            return null;
          });
        } else {
          valuesOut = Array.from(tr.values || []);
        }

        return {
          trackType,
          name: tr.name || '',
          property: tr.property || null,
          targetUid: tr.target ? getUid(tr.target) : null,
          interpolation: tr.interpolation || 'linear',
          valueSize: tr.valueSize || 3,
          times: Array.from(tr.times || []),
          values: valuesOut,
        };
      }),
    };
  });

  const activeClipIdx = timeline?.currentClip ? allClips.indexOf(timeline.currentClip) : -1;

  // Cámara del visor ("lo último que viste")
  const activeCam = viewport.camera || viewport.perspCam;
  const isOrtho = Boolean(activeCam && viewport.orthoCam && activeCam === viewport.orthoCam);
  const envTex = viewport.scene?.environment;
  const envPreset = viewport.scene?.environmentPreset || 'none';
  const envCustomDataUrl =
    envPreset === 'custom' && envTex ? textureImageToDataUrl(envTex) : null;
  const envCustomName =
    envPreset === 'custom' && envTex ? (envTex.userData?.customName || envTex.name || '') : '';

  return {
    version: PROJECT_FORMAT_VERSION,
    savedAt: Date.now(),
    counters: {
      objectCounter: sceneStore.objectCounter || 0,
      folderCounter: sceneStore.folderCounter || 0,
      cameraCounter: sceneStore.cameraCounter || 0,
      lightCounter: sceneStore.lightCounter || 0,
    },
    viewportCamera: {
      type: isOrtho ? 'orthographic' : 'perspective',
      fov: viewport.perspCam?.fov ?? 50,
      orthoHalfH: viewport.orthoHalfH ?? 5.5,
      position: activeCam ? [activeCam.position.x, activeCam.position.y, activeCam.position.z] : [6.5, 4.8, 8.2],
      target: viewport.controls?.target
        ? [viewport.controls.target.x, viewport.controls.target.y, viewport.controls.target.z]
        : [0, 0, 0],
      activeSceneCameraUid: cameraView?.activeSceneCam ? getUid(cameraView.activeSceneCam) : null,
    },
    environment: {
      preset: envPreset,
      intensity: viewport.scene?.environmentIntensity ?? 0.65,
      customDataUrl: envCustomDataUrl,
      iblGain: envPreset === 'custom' ? (envTex?.userData?.ibl?.gain ?? null) : null,
      isLinear: envPreset === 'custom' ? envTex?.colorSpace === 'linear' : null,
      customName: envCustomName,
    },
    stage: {
      bgMode: viewport.scene?.backgroundMode === 'solid' ? 'solid' : (lighting.bgMode === 'solid' ? 'solid' : 'sky'),
      bgColor: lighting.fogColorHex || '#000000',
      fogEnabled: Boolean(lighting.fogEnabled),
      fogFar: lighting.fogFar ?? 38,
      gridVisible: sceneStore.grid ? sceneStore.grid.visible !== false : true,
      floorVisible: sceneStore.floor ? sceneStore.floor.visible !== false : true,
      neutralMode: Boolean(lighting.neutralMode),
      shadowsEnabled: Boolean(lighting.shadowsEnabled),
      orbitLight: Boolean(lighting.orbitLight),
      ambientIntensity: lighting.ambientLight?.intensity ?? 0,
      dirLight: lighting.dirLight
        ? {
            visible: lighting.dirLight.userData?.enabled !== undefined
              ? Boolean(lighting.dirLight.userData.enabled)
              : lighting.dirLight.visible !== false,
            intensity: lighting.dirLight.intensity ?? 0,
            color: lighting.dirLight.color ? lighting.dirLight.color.getHex() : 0xfff3df,
            castShadow: Boolean(lighting.dirLight.castShadow),
            mapSize: lighting.dirLight.shadow?.mapSize ?? 1024,
            autoQuality: lighting.dirLight.shadow?.autoQuality !== false,
            radius: lighting.dirLight.shadow?.radius ?? 1.25,
            position: [
              lighting.dirLight.position.x,
              lighting.dirLight.position.y,
              lighting.dirLight.position.z,
            ],
          }
        : null,
      pointLight: lighting.pointLight
        ? {
            visible: lighting.pointLight.userData?.enabled !== undefined
              ? Boolean(lighting.pointLight.userData.enabled)
              : lighting.pointLight.visible !== false,
            intensity: lighting.pointLight.intensity ?? 0,
            color: lighting.pointLight.color ? lighting.pointLight.color.getHex() : 0xffffff,
            castShadow: Boolean(lighting.pointLight.castShadow),
            mapSize: lighting.pointLight.shadow?.mapSize ?? 1024,
            autoQuality: lighting.pointLight.shadow?.autoQuality !== false,
            radius: lighting.pointLight.shadow?.radius ?? 1.25,
            position: [
              lighting.pointLight.position.x,
              lighting.pointLight.position.y,
              lighting.pointLight.position.z,
            ],
          }
        : null,
    },
    textures,
    materials,
    nodes,
    timeline: timeline
      ? {
          currentTime: timeline.currentTime || 0,
          defaultDuration: timeline.defaultDuration || 3.0,
          loopMode: timeline.loopMode || 'repeat',
          speed: timeline.speed ?? 1,
          autoKeyframe: timeline.autoKeyframe !== false,
          snap: timeline.snap !== false,
          activeClipIndex: activeClipIdx,
        }
      : null,
    clips,
  };
}

// ───────── Restauración de escena del Estudio ─────────
export async function restoreProjectSceneData(sceneData, {
  viewport,
  sceneStore,
  lighting,
  cameraView,
  timeline,
  dom,
  clearUserObjects,
  setCameraMeta,
  markUserNode,
  applyEnvironmentPreset,
  setNeutralLightingMode,
  syncSelectedUI,
  syncShadowResolutionUI,
  syncAnimationUI,
  renderObjectList,
  selectObject,
  enterCameraView,
  history,
} = {}) {
  if (!sceneData || !viewport?.scene) return false;

  clearUserObjects?.({ dispose: true });
  history?.clear?.();

  const textures = [];
  for (const tEntry of sceneData.textures || []) {
    textures.push(await deserializeTextureEntry(tEntry));
  }
  const materials = (sceneData.materials || []).map((mEntry) => deserializeMaterialEntry(mEntry, textures));

  const resolveMaterial = (matRef) => {
    if (matRef == null) return new StandardMaterial({ color: 0x4f86f7 });
    if (typeof matRef === 'object' && matRef.isArray) {
      return matRef.items.map((idx) => materials[idx] || new StandardMaterial({ color: 0x4f86f7 }));
    }
    return materials[matRef] || new StandardMaterial({ color: 0x4f86f7 });
  };

  const uidToNode = new Map();
  uidToNode.set('__SCENE__', viewport.scene);
  const skinnedBindings = [];

  const buildNode = async (nd) => {
    if (!nd) return null;
    let obj;
    if (nd.kind === 'mesh' || nd.kind === 'skinnedMesh') {
      const geo = await deserializeGeometry(nd.geometry);
      const mat = resolveMaterial(nd.material);
      obj = nd.kind === 'skinnedMesh' ? new SkinnedMesh(geo, mat) : new Mesh(geo, mat);
      if (nd.subsurf) {
        const baseMesh = nd.subsurf.baseMesh ? deserializeEditableMesh(nd.subsurf.baseMesh) : null;
        obj._subsurf = {
          level: nd.subsurf.level | 0,
          smoothness: nd.subsurf.smoothness ?? 1,
          smoothShading: nd.subsurf.smoothShading !== false,
          showCage: nd.subsurf.showCage !== false,
          alwaysShowCage: Boolean(nd.subsurf.alwaysShowCage),
          baseMesh,
        };
        obj._subsurfDirtyFromGeometry = false;
        if (baseMesh && obj._subsurf.level > 0) {
          syncMeshSubsurf(obj);
        }
      }
      if (nd.kind === 'skinnedMesh' && nd.skeleton) {
        obj.gpuSkinning = nd.gpuSkinning !== false;
        skinnedBindings.push({ mesh: obj, skeletonData: nd.skeleton });
      }
    } else if (nd.kind === 'bone') {
      obj = new Bone();
      obj.length = nd.length || 0;
    } else if (nd.kind === 'camera') {
      obj = new PerspectiveCamera(nd.fov ?? 50, (nd.renderWidth || 1920) / (nd.renderHeight || 1080), nd.near ?? 0.1, nd.far ?? 400);
      obj.renderWidth = nd.renderWidth || 1920;
      obj.renderHeight = nd.renderHeight || 1080;
      obj.updateProjection();
      const helper = new CameraHelper(obj);
      obj.add(helper);
      setCameraMeta?.(obj, {
        showThirds: nd.showThirds !== false,
        includeGrid: Boolean(nd.includeGrid),
        helper,
      });
    } else if (nd.kind === 'dirLight') {
      obj = new DirectionalLight(nd.color ?? 0xfff5e4, nd.intensity ?? 1.1);
      if (nd.target) obj.target.set(nd.target[0], nd.target[1], nd.target[2]);
      if (nd.shadow) {
        obj.shadow.mapSize = nd.shadow.mapSize ?? 1024;
        obj.shadow.bias = nd.shadow.bias ?? 0.002;
        obj.shadow.radius = nd.shadow.radius ?? 1.25;
        obj.shadow.autoQuality = Boolean(nd.shadow.autoQuality);
      }
    } else if (nd.kind === 'pointLight') {
      obj = new PointLight(nd.color ?? 0xffe4b5, nd.intensity ?? 8, nd.distance ?? 10, nd.decay ?? 2);
      if (nd.shadow && obj.shadow) {
        obj.shadow.mapSize = nd.shadow.mapSize ?? 1024;
        obj.shadow.bias = nd.shadow.bias ?? 0.002;
        obj.shadow.radius = nd.shadow.radius ?? 1.25;
        obj.shadow.autoQuality = nd.shadow.autoQuality !== false;
      }
    } else if (nd.kind === 'spotLight') {
      obj = new SpotLight(
        nd.color ?? 0xfff1d6,
        nd.intensity ?? 14,
        nd.distance ?? 18,
        nd.angle ?? Math.PI / 6,
        nd.penumbra ?? 0.3,
        nd.decay ?? 2
      );
      if (nd.shadow && obj.shadow) {
        obj.shadow.mapSize = nd.shadow.mapSize ?? 1024;
        obj.shadow.bias = nd.shadow.bias ?? 0.002;
        obj.shadow.radius = nd.shadow.radius ?? 1.25;
        obj.shadow.autoQuality = nd.shadow.autoQuality !== false;
      }
    } else {
      obj = new Object3D();
    }

    obj.name = nd.name || '';
    obj.visible = nd.visible !== false;
    if (obj.isLight) {
      if (!obj.userData) obj.userData = {};
      obj.userData.enabled = obj.visible;
    }
    obj.castShadow = Boolean(nd.castShadow);
    obj.receiveShadow = nd.receiveShadow !== false;
    obj.pickable = nd.pickable !== false;
    obj.exportable = obj.isLight && !obj.isAmbientLight ? true : nd.exportable !== false;
    obj.outline = nd.outline !== false;
    obj.isFolder = Boolean(nd.isFolder);
    obj.isGroup = Boolean(nd.isGroup);
    obj.selectChildrenAsGroup = nd.selectChildrenAsGroup !== false;
    if (nd.position) obj.position.set(nd.position[0], nd.position[1], nd.position[2]);
    if (nd.pivot && obj.pivot) obj.pivot.set(nd.pivot[0], nd.pivot[1], nd.pivot[2]);
    if (nd.quaternion) obj.quaternion.set(nd.quaternion[0], nd.quaternion[1], nd.quaternion[2], nd.quaternion[3]);
    if (nd.scale) obj.scale.set(nd.scale[0], nd.scale[1], nd.scale[2]);
    markUserNode?.(obj);
    if (nd.isSpinning) sceneStore.spinObjects.add(obj);
    if (nd.uid) uidToNode.set(nd.uid, obj);

    for (const ch of nd.children || []) {
      const childObj = await buildNode(ch);
      if (childObj) obj.add(childObj);
    }
    return obj;
  };

  for (const rootData of sceneData.nodes || []) {
    const rootObj = await buildNode(rootData);
    if (rootObj) {
      viewport.scene.add(rootObj);
      sceneStore.userObjects.push(rootObj);
    }
  }

  // Vincular Skeletons tras construir todo el árbol
  viewport.scene.updateMatrixWorld(true);
  for (const { mesh, skeletonData } of skinnedBindings) {
    const bones = (skeletonData.boneUids || []).map((uid) => uidToNode.get(uid) || null);
    const inverses = (skeletonData.boneInverses || []).map((arr) => {
      const m = new Mat4();
      if (Array.isArray(arr) && arr.length === 16) m.elements.set(arr);
      return m;
    });
    const sk = new Skeleton(bones, inverses);
    sk.autoInverses = Boolean(skeletonData.autoInverses);
    mesh.bind(sk);
  }
  SkeletonHelper.invalidateScene(viewport.scene, {
    gizmo: viewport.gizmo,
    picker: viewport.picker,
    mixer: sceneStore.mixer,
  });

  // Contadores
  if (sceneData.counters) {
    sceneStore.objectCounter = sceneData.counters.objectCounter || sceneStore.userObjects.length;
    sceneStore.folderCounter = sceneData.counters.folderCounter || 0;
    sceneStore.cameraCounter = sceneData.counters.cameraCounter || 0;
    sceneStore.lightCounter = sceneData.counters.lightCounter || 0;
  }

  // Entorno
  const env = sceneData.environment || {};
  if (env.preset === 'custom' && env.customDataUrl) {
    const img = await loadImageAsync(env.customDataUrl);
    if (img) {
      const prevEnv = viewport.scene.environment;
      const gain = Number(env.iblGain);
      const tex =
        Number.isFinite(gain) && gain > 0 && env.isLinear !== false
          ? createEnvironmentFromLinearImage(img, gain, 'custom')
          : createEnvironmentFromImage(img, 'custom');
      if (env.customName) {
        tex.name = env.customName;
        tex.userData.customName = env.customName;
      }
      viewport.scene.environment = tex;
      viewport.scene.environmentPreset = 'custom';
      viewport.scene.environmentIntensity = env.intensity ?? 1.0;
      if (prevEnv && prevEnv !== tex && typeof prevEnv.dispose === 'function') {
        prevEnv.dispose();
      }
      if (dom?.envPreset) {
        const customOpt = dom.envPreset.querySelector('option[value="custom"]');
        if (customOpt) {
          customOpt.hidden = false;
          customOpt.textContent = env.customName
            ? `Archivo: ${env.customName.slice(0, 22)}`
            : 'Archivo personalizado';
        }
        dom.envPreset.value = 'custom';
      }
      if (dom?.envIntensity) dom.envIntensity.value = String(viewport.scene.environmentIntensity);
      if (dom?.envIntensityVal) dom.envIntensityVal.textContent = viewport.scene.environmentIntensity.toFixed(2);
    } else {
      applyEnvironmentPreset?.('none', { intensity: env.intensity ?? 0.65, preserveNeutral: true });
    }
  } else {
    applyEnvironmentPreset?.(env.preset || 'none', { intensity: env.intensity ?? 0.65, preserveNeutral: true });
  }

  // Escenario y Luces
  const st = sceneData.stage || {};
  const nextBgMode = st.bgMode === 'solid' ? 'solid' : 'sky';
  lighting.bgMode = nextBgMode;
  viewport.scene.backgroundMode = nextBgMode;
  if (dom?.bgMode) dom.bgMode.value = nextBgMode;
  if (dom?.bgColorRow) dom.bgColorRow.hidden = nextBgMode === 'sky';
  if (st.bgColor) {
    const normalizedBg = st.bgColor.toLowerCase() === '#121110' ? '#000000' : st.bgColor;
    lighting.fogColorHex = normalizedBg;
    viewport.scene.background = new Color(normalizedBg);
    if (dom?.bgColor) dom.bgColor.value = normalizedBg;
  }
  lighting.fogEnabled = st.fogEnabled !== undefined ? Boolean(st.fogEnabled) : true;
  lighting.fogFar = st.fogFar ?? 38;
  viewport.scene.fog = lighting.fogEnabled ? new Fog(lighting.fogColorHex, 8, lighting.fogFar) : null;
  if (dom?.fogEnabled) dom.fogEnabled.checked = lighting.fogEnabled;
  if (dom?.fogFar) dom.fogFar.value = String(lighting.fogFar);
  if (dom?.fogFarVal) dom.fogFarVal.textContent = String(lighting.fogFar);

  if (sceneStore.grid) {
    sceneStore.grid.visible = st.gridVisible !== false;
    if (dom?.gridVisible) dom.gridVisible.checked = sceneStore.grid.visible;
  }
  if (sceneStore.floor) {
    sceneStore.floor.visible = st.floorVisible !== false;
    if (dom?.floorVisible) dom.floorVisible.checked = sceneStore.floor.visible;
  }
  if (lighting.ambientLight) {
    const ambInt = st.ambientIntensity !== undefined ? st.ambientIntensity : 0;
    lighting.ambientLight.intensity = ambInt;
    if (!lighting.ambientLight.userData) lighting.ambientLight.userData = {};
    lighting.ambientLight.userData.enabled = true;
    lighting.ambientLight.visible = true;
    if (dom?.ambIntensity) dom.ambIntensity.value = String(ambInt);
    if (dom?.ambIntensityVal) dom.ambIntensityVal.textContent = Number(ambInt).toFixed(2);
  }
  const nextNeutral = st.neutralMode !== undefined ? Boolean(st.neutralMode) : true;
  if (lighting.dirLight) {
    const dCfg = st.dirLight || {};
    lighting.dirLight.intensity = dCfg.intensity ?? 0;
    const dirVis = dCfg.visible !== undefined ? Boolean(dCfg.visible) : Number(lighting.dirLight.intensity || 0) > 0;
    if (!lighting.dirLight.userData) lighting.dirLight.userData = {};
    lighting.dirLight.userData.enabled = dirVis;
    lighting.dirLight.visible = dirVis;
    lighting.dirLight.color.set(dCfg.color ?? 0xfff3df);
    lighting.dirLight.castShadow = Boolean(dCfg.castShadow);
    lighting.dirLight.shadow.mapSize = dCfg.mapSize ?? 1024;
    lighting.dirLight.shadow.autoQuality = dCfg.autoQuality !== false;
    lighting.dirLight.shadow.radius = dCfg.radius ?? 1.25;
    if (dCfg.position) {
      lighting.dirLight.position.set(dCfg.position[0], dCfg.position[1], dCfg.position[2]);
    }
    if (dom?.dirEnabled) {
      dom.dirEnabled.checked = Boolean(!nextNeutral && dirVis && Number(lighting.dirLight.intensity || 0) > 0);
    }
    if (dom?.dirIntensity) dom.dirIntensity.value = String(lighting.dirLight.intensity);
    if (dom?.dirIntensityVal) dom.dirIntensityVal.textContent = Number(lighting.dirLight.intensity).toFixed(1);
    if (dom?.dirColor) dom.dirColor.value = lighting.dirLight.color.getStyle();
    if (dom?.dirShadows) dom.dirShadows.checked = lighting.dirLight.castShadow;
    if (dom?.dirShadowSoft) dom.dirShadowSoft.value = String(lighting.dirLight.shadow.radius);
    if (dom?.dirShadowSoftVal) dom.dirShadowSoftVal.textContent = Number(lighting.dirLight.shadow.radius).toFixed(2);
    syncShadowResolutionUI?.();
  }
  if (lighting.pointLight) {
    const pCfg = st.pointLight || {};
    lighting.pointLight.intensity = pCfg.intensity ?? 0;
    const ptVis = pCfg.visible !== undefined ? Boolean(pCfg.visible) : Number(lighting.pointLight.intensity || 0) > 0;
    if (!lighting.pointLight.userData) lighting.pointLight.userData = {};
    lighting.pointLight.userData.enabled = ptVis;
    lighting.pointLight.visible = ptVis;
    lighting.pointLight.color.set(pCfg.color ?? 0xffffff);
    lighting.pointLight.castShadow = Boolean(pCfg.castShadow);
    if (lighting.pointLight.shadow) {
      lighting.pointLight.shadow.mapSize = pCfg.mapSize ?? 1024;
      lighting.pointLight.shadow.autoQuality = pCfg.autoQuality !== false;
      lighting.pointLight.shadow.radius = pCfg.radius ?? 1.25;
    }
    if (pCfg.position) {
      lighting.pointLight.position.set(pCfg.position[0], pCfg.position[1], pCfg.position[2]);
    }
    if (dom?.pointIntensity) dom.pointIntensity.value = String(lighting.pointLight.intensity);
    if (dom?.pointIntensityVal) dom.pointIntensityVal.textContent = Number(lighting.pointLight.intensity).toFixed(1);
    if (dom?.pointColor) dom.pointColor.value = lighting.pointLight.color.getStyle();
    if (dom?.pointShadows) dom.pointShadows.checked = lighting.pointLight.castShadow;
  }
  lighting.orbitLight = Boolean(st.orbitLight);
  if (dom?.dirOrbit) dom.dirOrbit.checked = lighting.orbitLight;
  let hasRestoredShadowCaster = Boolean(
    lighting.dirLight?.castShadow || lighting.pointLight?.castShadow
  );
  if (!hasRestoredShadowCaster && Array.isArray(sceneStore.userObjects)) {
    for (const uo of sceneStore.userObjects) {
      uo?.traverse?.((n) => {
        if (n?.isLight && n.castShadow) hasRestoredShadowCaster = true;
      });
      if (hasRestoredShadowCaster) break;
    }
  }
  const nextShadows = st.shadowsEnabled !== undefined
    ? Boolean(st.shadowsEnabled)
    : hasRestoredShadowCaster;
  lighting.shadowsEnabled = nextShadows;
  if (viewport.renderer) {
    viewport.renderer.shadowsEnabled = nextShadows;
  }
  if (dom?.dirShadows && lighting.dirLight) {
    dom.dirShadows.checked = Boolean(nextShadows && lighting.dirLight.castShadow);
    syncShadowResolutionUI?.();
  }
  if (dom?.pointShadows && lighting.pointLight) {
    dom.pointShadows.checked = Boolean(nextShadows && lighting.pointLight.castShadow);
  }
  setNeutralLightingMode?.(nextNeutral, { silent: true });

  // Restaurar animaciones
  if (timeline) {
    timeline.clearAllClips();
    const tlState = sceneData.timeline || {};
    timeline.defaultDuration = tlState.defaultDuration || 3.0;
    timeline.loopMode = tlState.loopMode || 'repeat';
    timeline.speed = tlState.speed ?? 1;
    timeline.autoKeyframe = tlState.autoKeyframe !== false;
    timeline.snap = tlState.snap !== false;

    const restoredClips = [];
    for (const cData of sceneData.clips || []) {
      const clip = new AnimationClip(cData.name || 'Animación', cData.duration ?? 3.0);
      for (const tData of cData.tracks || []) {
        let track = null;
        if (tData.trackType === 'quaternion') {
          track = new QuaternionKeyframeTrack(tData.name, tData.times, tData.values, tData.interpolation);
        } else if (tData.trackType === 'color') {
          track = new ColorKeyframeTrack(tData.name, tData.times, tData.values, tData.interpolation);
        } else if (tData.trackType === 'boolean') {
          track = new BooleanKeyframeTrack(tData.name, tData.times, tData.values, 'step');
        } else if (tData.trackType === 'object') {
          const vals = (tData.values || []).map((ref) => {
            if (!ref) return null;
            if (ref.ref === 'node') return uidToNode.get(ref.uid) || null;
            if (ref.ref === 'texture') return textures[ref.idx] || null;
            return null;
          });
          track = new ObjectKeyframeTrack(tData.name, tData.times, vals, 'step');
        } else if (tData.trackType === 'number') {
          track = new NumberKeyframeTrack(tData.name, tData.times, tData.values, tData.interpolation);
        } else if (tData.trackType === 'numberArray') {
          track = new NumberArrayKeyframeTrack(tData.name, tData.times, tData.values, tData.valueSize || 1, tData.interpolation);
        } else {
          track = new VectorKeyframeTrack(tData.name, tData.times, tData.values, tData.interpolation);
        }
        if (tData.property) track.property = tData.property;
        if (tData.targetUid && uidToNode.has(tData.targetUid)) {
          track.target = uidToNode.get(tData.targetUid);
        }
        clip.addTrack(track);
      }
      const owner = cData.ownerUid ? uidToNode.get(cData.ownerUid) || null : null;
      if (owner) {
        timeline.registerImportedClips(owner, [clip]);
      } else {
        timeline.allClips.push(clip);
      }
      restoredClips.push(clip);
    }

    const activeIdx = tlState.activeClipIndex ?? -1;
    if (activeIdx >= 0 && restoredClips[activeIdx]) {
      timeline.currentClip = restoredClips[activeIdx];
    } else {
      timeline.currentClip = restoredClips[0] || null;
    }
    timeline.currentTime = tlState.currentTime || 0;
    sceneStore.animations = timeline.getAllClips();
    if (timeline.currentTime > 0 && restoredClips.length) {
      timeline.evaluateAt(timeline.currentTime, sceneStore.userObjects, viewport.scene);
    }
  }

  // Restaurar cámara del visor
  const vc = sceneData.viewportCamera;
  if (vc) {
    const useOrtho = vc.type === 'orthographic';
    if (vc.fov && viewport.perspCam) {
      viewport.perspCam.fov = vc.fov;
      viewport.perspCam.updateProjection();
      if (dom?.cameraFov) dom.cameraFov.value = String(vc.fov);
      if (dom?.cameraFovVal) dom.cameraFovVal.textContent = `${vc.fov}°`;
    }
    if (vc.orthoHalfH) viewport.orthoHalfH = vc.orthoHalfH;
    const cam = useOrtho ? viewport.orthoCam : viewport.perspCam;
    if (cam) {
      viewport.camera = cam;
      if (vc.position) cam.position.set(vc.position[0], vc.position[1], vc.position[2]);
      if (viewport.controls) {
        viewport.controls.camera = cam;
        if (vc.target) viewport.controls.target.set(vc.target[0], vc.target[1], vc.target[2]);
        viewport.controls.syncFromCamera();
      }
      if (viewport.gizmo) viewport.gizmo.camera = cam;
      if (dom?.cameraType) dom.cameraType.value = useOrtho ? 'orthographic' : 'perspective';
      if (dom?.fovRow) dom.fovRow.hidden = useOrtho;
    }
    if (vc.activeSceneCameraUid && uidToNode.has(vc.activeSceneCameraUid)) {
      const sceneCam = uidToNode.get(vc.activeSceneCameraUid);
      if (sceneCam?.isCamera) enterCameraView?.(sceneCam);
    }
  }

  selectObject?.(null);
  syncSelectedUI?.();
  syncAnimationUI?.();
  renderObjectList?.();
  syncAllRanges();
  return true;
}

// ───────── Plantillas iniciales (para projects.html) ─────────
export function createBlankProjectSceneData(template = 'empty') {
  const base = {
    version: PROJECT_FORMAT_VERSION,
    savedAt: Date.now(),
    counters: { objectCounter: 0, folderCounter: 0, cameraCounter: 0, lightCounter: 0 },
    viewportCamera: {
      type: 'perspective',
      fov: 50,
      orthoHalfH: 5.5,
      position: [6.5, 4.8, 8.2],
      target: [0, 0, 0],
      activeSceneCameraUid: null,
    },
    environment: { preset: 'none', intensity: 0.65, customDataUrl: null },
    stage: {
      bgMode: 'sky',
      bgColor: '#000000',
      fogEnabled: true,
      fogFar: 38,
      gridVisible: true,
      floorVisible: true,
      neutralMode: true,
      shadowsEnabled: false,
      orbitLight: false,
      ambientIntensity: 0,
      dirLight: {
        visible: false,
        intensity: 0,
        color: 0xfff3df,
        castShadow: false,
        mapSize: 1024,
        autoQuality: true,
        radius: 1.25,
        position: [7, 10, 6],
      },
      pointLight: {
        visible: false,
        intensity: 0,
        color: 0xffffff,
        castShadow: false,
        mapSize: 1024,
        autoQuality: true,
        radius: 1.25,
        position: [-4.5, 3.2, -3.5],
      },
    },
    textures: [],
    materials: [],
    nodes: [],
    timeline: null,
    clips: [],
  };

  if (template === 'empty') return base;

  const scene = new Scene();
  const userObjects = [];
  const spinObjects = new Set();

  if (template === 'cube') {
    const mesh = new Mesh(
      new BoxGeometry(1.4, 1.4, 1.4),
      new StandardMaterial({ color: 0xf59e0b, shininess: 40 })
    );
    mesh.name = 'Cubo 1';
    mesh.position.set(0, 0.7, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    userObjects.push(mesh);
    base.viewportCamera.position = [4.2, 3.1, 5.2];
    base.viewportCamera.target = [0, 0.7, 0];
  } else if (template === 'sculpt') {
    const mesh = new Mesh(
      new SphereGeometry(1.1, 40, 28),
      new MatcapMaterial({ color: 0xd99b78, glossiness: 0.55, metalness: 0.1 })
    );
    mesh.name = 'Arcilla 1';
    mesh.position.set(0, 1.1, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    userObjects.push(mesh);
    base.viewportCamera.position = [3.8, 2.5, 4.6];
    base.viewportCamera.target = [0, 1.1, 0];
  } else if (template === 'rig') {
    const rig = Rigger.createSampleRig({ color: 0x38bdf8, shininess: 42 });
    rig.name = 'Rig prueba';
    scene.add(rig);
    userObjects.push(rig);
    base.viewportCamera.position = [4.4, 2.6, 5.4];
    base.viewportCamera.target = [0, 1.1, 0];
  }

  const serialized = serializeStudioScene({
    viewport: {
      scene,
      camera: null,
      perspCam: { fov: base.viewportCamera.fov, position: { x: base.viewportCamera.position[0], y: base.viewportCamera.position[1], z: base.viewportCamera.position[2] } },
      controls: { target: { x: base.viewportCamera.target[0], y: base.viewportCamera.target[1], z: base.viewportCamera.target[2] } },
      orthoHalfH: 5.5,
    },
    sceneStore: { userObjects, spinObjects, objectCounter: userObjects.length, folderCounter: 0, cameraCounter: 0, lightCounter: 0, grid: { visible: true }, floor: { visible: true }, animations: [] },
    lighting: { fogColorHex: '#000000', fogEnabled: true, fogFar: 38, neutralMode: false, orbitLight: false, ambientLight: { intensity: 0.35 }, dirLight: null, pointLight: null },
    cameraView: null,
    timeline: null,
    getCameraMeta: null,
  });
  serialized.stage = base.stage;
  serialized.environment = base.environment;
  serialized.viewportCamera = base.viewportCamera;
  return serialized;
}

// ───────── Renderizado offscreen de icono desde sceneData (para projects.html) ─────────
export async function renderThumbnailFromSceneData(sceneData, { width = 640, height = 360 } = {}) {
  if (!sceneData || typeof document === 'undefined') return null;
  let renderer = null;
  try {
    const cv = document.createElement('canvas');
    cv.width = width;
    cv.height = height;
    renderer = await Renderer.create({ canvas: cv, backend: 'webgl2', quality: 'medium', antialias: true });

    const scene = new Scene();
    const rawBg = sceneData.stage?.bgColor || '#000000';
    const bg = rawBg.toLowerCase() === '#121110' ? '#000000' : rawBg;
    scene.background = new Color(bg);
    scene.backgroundMode = sceneData.stage?.bgMode === 'solid' ? 'solid' : 'sky';
    if (sceneData.stage?.fogEnabled !== false) {
      scene.fog = new Fog(bg, 8, sceneData.stage?.fogFar ?? 38);
    }

    const envPreset = sceneData.environment?.preset || 'none';
    if (envPreset !== 'none' && envPreset !== 'custom') {
      scene.environment = createProceduralEnvironment(envPreset, 64, 32);
      scene.environmentIntensity = sceneData.environment?.intensity ?? 0.65;
    }

    const ambient = new AmbientLight(0xffffff, sceneData.stage?.ambientIntensity ?? 0);
    scene.add(ambient);

    const dirCfg = sceneData.stage?.dirLight || {};
    const dir = new DirectionalLight(dirCfg.color ?? 0xfff3df, dirCfg.intensity ?? 0);
    const dp = dirCfg.position || [7, 10, 6];
    dir.position.set(dp[0], dp[1], dp[2]);
    dir.target.set(0, 0, 0);
    dir.castShadow = Boolean(dirCfg.castShadow);
    dir.shadow.mapSize = 512;
    scene.add(dir);

    const ptCfg = sceneData.stage?.pointLight || {};
    const pt = new PointLight(ptCfg.color ?? 0xffffff, ptCfg.intensity ?? 0, 12, 2);
    const pp = ptCfg.position || [-4.5, 3.2, -3.5];
    pt.position.set(pp[0], pp[1], pp[2]);
    scene.add(pt);

    const fakeViewport = {
      scene,
      renderer,
      perspCam: new PerspectiveCamera(sceneData.viewportCamera?.fov ?? 50, width / height, 0.05, 800),
      orthoCam: new OrthographicCamera(-5.5 * (width / height), 5.5 * (width / height), 5.5, -5.5, 0.05, 800),
      camera: null,
      controls: null,
      gizmo: null,
      picker: null,
      orthoHalfH: 5.5,
    };
    fakeViewport.camera = fakeViewport.perspCam;

    const fakeStore = {
      grid: null,
      floor: null,
      userObjects: [],
      spinObjects: new Set(),
      selected: null,
      selectedList: [],
      animations: [],
      objectCounter: 0,
      folderCounter: 0,
      cameraCounter: 0,
      lightCounter: 0,
    };
    const fakeLighting = {
      ambientLight: ambient,
      dirLight: dir,
      pointLight: pt,
      fogColorHex: bg,
      bgMode: sceneData.stage?.bgMode === 'solid' ? 'solid' : 'sky',
      fogEnabled: sceneData.stage?.fogEnabled !== false,
      fogFar: sceneData.stage?.fogFar ?? 38,
      neutralMode: sceneData.stage?.neutralMode !== undefined ? Boolean(sceneData.stage.neutralMode) : true,
      orbitLight: false,
    };

    await restoreProjectSceneData(sceneData, {
      viewport: fakeViewport,
      sceneStore: fakeStore,
      lighting: fakeLighting,
      cameraView: {},
      timeline: null,
      applyEnvironmentPreset: (p, opts) => {
        if (p && p !== 'none') {
          scene.environment = createProceduralEnvironment(p, 64, 32);
          scene.environmentIntensity = opts?.intensity ?? 0.65;
        } else {
          scene.environment = null;
        }
      },
      setNeutralLightingMode: (on) => { renderer.neutralLighting = Boolean(on); },
    });

    const cam = fakeViewport.camera || fakeViewport.perspCam;
    const vc = sceneData.viewportCamera || {};
    if (vc.position) cam.position.set(vc.position[0], vc.position[1], vc.position[2]);
    const tgt = vc.target || [0, 0, 0];
    cam.lookAt(tgt[0], tgt[1], tgt[2]);
    cam.updateMatrixWorld(true);

    const outCv = renderer.renderToCanvas(scene, cam, width, height, {
      hideHelpers: true,
      includeGrid: false,
      opaque: true,
    });
    if (!outCv) return null;
    const webp = await canvasToDataUrlAsync(outCv, 'image/webp', 0.8);
    return webp && webp.startsWith('data:image/webp') ? webp : await canvasToDataUrlAsync(outCv, 'image/jpeg', 0.82);
  } catch (_) {
    return null;
  } finally {
    try { renderer?.dispose(); } catch (_) { /* ignore */ }
  }
}

// ───────── Importar modelo (.glb/.gltf/.obj/.zip) como proyecto desde projects.html ─────────
export async function buildProjectFromModelFiles(fileList) {
  let files = Array.from(fileList || []);
  if (!files.length) throw new Error('No se seleccionó ningún archivo.');

  const zipFiles = files.filter((f) => /\.zip$/i.test(f.name));
  if (zipFiles.length) {
    const { ZipLoader } = await loadZipLoader();
    const zipLoader = new ZipLoader();
    const nonZip = files.filter((f) => !/\.zip$/i.test(f.name));
    for (const zf of zipFiles) {
      const extracted = await zipLoader.loadFile(zf);
      nonZip.push(...extracted);
    }
    files = nonZip;
  }

  const mainModel =
    files.find((f) => /\.(glb|gltf)$/i.test(f.name)) ||
    files.find((f) => /\.obj$/i.test(f.name)) ||
    null;
  if (!mainModel) {
    throw new Error('Selecciona un archivo .glb, .gltf, .obj o .zip con un modelo 3D.');
  }

  const extras = files.filter((f) => f !== mainModel);
  let root = null;
  let clips = [];

  if (/\.obj$/i.test(mainModel.name)) {
    const { OBJLoader } = await loadOBJLoader();
    const loader = new OBJLoader();
    root = await loader.loadFile(mainModel, extras);
  } else {
    const { GLTFLoader } = await loadGLTFLoader();
    const loader = new GLTFLoader();
    const gltf = await loader.loadFile(mainModel, extras);
    root = gltf.scene;
    clips = gltf.animations || [];
  }

  if (!root) throw new Error('El archivo no contiene geometría válida.');

  autoScaleObject(root, { targetSize: 2.8, centerXZ: true, alignBottom: true });
  root.traverse((node) => {
    if (node.isMesh) {
      node.castShadow = true;
      node.receiveShadow = true;
    }
  });
  root.name = mainModel.name.replace(/\.[^.]+$/, '') || 'Modelo importado';

  const scene = new Scene();
  scene.add(root);

  const timelineProxy = {
    defaultDuration: 3.0,
    loopMode: 'repeat',
    speed: 1,
    autoKeyframe: true,
    snap: true,
    currentTime: 0,
    currentClip: clips[0] || null,
    getAllClips: () => clips,
    getClipOwner: () => root,
  };

  const tempStore = {
    userObjects: [root],
    spinObjects: new Set(),
    objectCounter: 1,
    folderCounter: 0,
    cameraCounter: 0,
    lightCounter: 0,
    grid: { visible: true },
    floor: { visible: true },
    animations: clips,
  };

  await prewarmSceneTextureCache({ sceneStore: tempStore, timeline: timelineProxy });

  const sceneData = serializeStudioScene({
    viewport: {
      scene,
      camera: null,
      perspCam: { fov: 50, position: { x: 4.5, y: 3.1, z: 5.5 } },
      controls: { target: { x: 0, y: 1.1, z: 0 } },
      orthoHalfH: 5.5,
    },
    sceneStore: tempStore,
    lighting: {
      fogColorHex: '#000000',
      fogEnabled: true,
      fogFar: 38,
      neutralMode: true,
      orbitLight: false,
      ambientLight: { intensity: 0 },
      dirLight: null,
      pointLight: null,
    },
    cameraView: null,
    timeline: timelineProxy,
    getCameraMeta: null,
    binaryTypedArrays: true,
  });

  sceneData.viewportCamera = {
    type: 'perspective',
    fov: 50,
    orthoHalfH: 5.5,
    position: [4.5, 3.1, 5.5],
    target: [0, 1.1, 0],
    activeSceneCameraUid: null,
  };
  sceneData.environment = { preset: 'none', intensity: 0.65, customDataUrl: null };
  sceneData.stage = {
    bgMode: 'sky',
    bgColor: '#000000',
    fogEnabled: true,
    fogFar: 38,
    gridVisible: true,
    floorVisible: true,
    neutralMode: true,
    orbitLight: false,
    ambientIntensity: 0,
    dirLight: {
      visible: false,
      intensity: 0,
      color: 0xfff3df,
      castShadow: false,
      mapSize: 1024,
      autoQuality: true,
      radius: 1.25,
      position: [7, 10, 6],
    },
    pointLight: {
      visible: false,
      intensity: 0,
      color: 0xffffff,
      castShadow: false,
      mapSize: 1024,
      autoQuality: true,
      radius: 1.25,
      position: [-4.5, 3.2, -3.5],
    },
  };

  const thumbnail = await renderThumbnailFromSceneData(sceneData);
  return {
    name: root.name,
    sceneData,
    thumbnail,
    objectCount: 1,
    clipCount: clips.length,
  };
}

// ───────── Exportar proyecto a .glb / .gltf desde projects.html ─────────
async function exportProjectWithGLTFExporter(projectRecord, { binary = true } = {}) {
  const sceneData = projectRecord?.sceneData;
  if (!sceneData) throw new Error('Este proyecto está vacío.');

  const scene = new Scene();
  const fakeStore = {
    grid: null,
    floor: null,
    userObjects: [],
    spinObjects: new Set(),
    animations: [],
    objectCounter: 0,
    folderCounter: 0,
    cameraCounter: 0,
    lightCounter: 0,
  };
  const clips = [];
  const timelineProxy = {
    clearAllClips() {},
    registerImportedClips(_owner, list) { clips.push(...list); },
    allClips: clips,
    getAllClips: () => clips,
    evaluateAt() {},
  };

  await restoreProjectSceneData(sceneData, {
    viewport: { scene, perspCam: new PerspectiveCamera(50, 16 / 9, 0.05, 800), orthoCam: null, camera: null },
    sceneStore: fakeStore,
    lighting: { fogColorHex: '#000000' },
    cameraView: {},
    timeline: timelineProxy,
  });

  if (!fakeStore.userObjects.length) {
    throw new Error('El proyecto no contiene objetos 3D para exportar.');
  }

  const { GLTFExporter } = await loadGLTFExporter();
  const exporter = new GLTFExporter();
  const exportClips = clips.filter((c) => c && c.getKeyframeTimes().length > 0);
  const result = await exporter.parse(scene, {
    binary,
    animations: exportClips,
    includeRigging: true,
    includeTextures: true,
  });

  if (binary) {
    return new Blob([result], { type: 'model/gltf-binary' });
  }
  const text = JSON.stringify(result, null, 2);
  return new Blob([text], { type: 'model/gltf+json' });
}

export async function exportProjectToGlbBlob(projectRecord) {
  return exportProjectWithGLTFExporter(projectRecord, { binary: true });
}

export async function exportProjectToGltfBlob(projectRecord) {
  return exportProjectWithGLTFExporter(projectRecord, { binary: false });
}

function convertTypedEncodingsToJson(val) {
  if (!val || typeof val !== 'object') return val;
  if (val.__m3dTyped && ArrayBuffer.isView(val.data)) {
    return encodeTypedArray(val.data, { binary: false });
  }
  if (Array.isArray(val)) {
    return val.map(convertTypedEncodingsToJson);
  }
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    out[k] = convertTypedEncodingsToJson(v);
  }
  return out;
}

export function ensureJsonSerializableSceneData(sceneData) {
  if (!sceneData || typeof sceneData !== 'object') return sceneData;
  return convertTypedEncodingsToJson(sceneData);
}


