import {
  Mesh,
  PlaneGeometry,
  BasicMaterial,
  Texture,
} from '../../made3d.module.js';
import {
  normalizeChromaConfig,
  clamp01,
  renderSourceToChromaCanvas,
} from './chromaKey.js';
import {
  createInitialVideoSegments,
  normalizeVideoSegments,
  evaluateVideoSegmentAt,
} from './videoSegments.js';

const _runtimeMap = typeof WeakMap === 'function' ? new WeakMap() : null;

export function getMediaRuntime(node) {
  return (node && _runtimeMap?.get(node)) || null;
}

export function buildMediaPlaneGeometry(width = 1, height = 1, targetHeight = 2.2) {
  const w = Math.max(1, Number(width) || 1);
  const h = Math.max(1, Number(height) || 1);
  const aspect = Math.max(0.1, Math.min(10, w / h));
  const planeH = targetHeight;
  const planeW = Math.max(0.25, Math.min(8, planeH * aspect));
  return {
    geometry: new PlaneGeometry(planeW, planeH),
    planeWidth: planeW,
    planeHeight: planeH,
  };
}

export function createImageMediaPlane({
  image,
  name = 'Imagen',
  dataUrl = null,
  chroma = {},
  opacity = 1,
} = {}) {
  const normChroma = normalizeChromaConfig(chroma);
  const alpha = clamp01(opacity);
  const w = image?.naturalWidth || image?.width || 512;
  const h = image?.naturalHeight || image?.height || 512;
  const { geometry, planeHeight } = buildMediaPlaneGeometry(w, h, 2.2);

  const canvas = document.createElement('canvas');
  renderSourceToChromaCanvas(image, canvas, { ...normChroma, opacity: 1, maxDim: 2048 });

  const tex = new Texture(canvas, {
    width: canvas.width || w,
    height: canvas.height || h,
    colorSpace: 'srgb',
    wrapS: 'clamp',
    wrapT: 'clamp',
    minFilter: 'linear',
    magFilter: 'linear',
    name,
    userData: { customName: name, isChromaMediaTexture: true },
  });
  tex.needsUpdate = true;

  const mat = new BasicMaterial({
    color: 0xffffff,
    map: tex,
    transparent: true,
    opacity: alpha,
    side: 'double',
  });

  const mesh = new Mesh(geometry, mat);
  mesh.name = name.replace(/\.[^.]+$/, '') || 'Imagen';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.position.set(0, planeHeight * 0.5, 0);
  mesh.userData = {
    ...(mesh.userData || {}),
    imageMedia: {
      kind: 'image',
      name,
      dataUrl: dataUrl || (typeof image?.src === 'string' && image.src.startsWith('data:') ? image.src : null),
      width: w,
      height: h,
      chroma: normChroma,
      opacity: alpha,
    },
  };

  _runtimeMap?.set(mesh, { kind: 'image', sourceImage: image, canvas, tex });
  return mesh;
}

export function updateImageMediaPlane(mesh, patch = {}) {
  if (!mesh?.userData?.imageMedia) return false;
  const meta = mesh.userData.imageMedia;
  if (patch.chroma) meta.chroma = normalizeChromaConfig({ ...meta.chroma, ...patch.chroma });
  if (patch.opacity !== undefined) meta.opacity = clamp01(patch.opacity);

  const mat = mesh.material;
  if (mat && !Array.isArray(mat)) {
    if (typeof mat.setOpacity === 'function') mat.setOpacity(meta.opacity);
    else mat.opacity = meta.opacity;
    mat.transparent = true;
  }

  let rt = getMediaRuntime(mesh);
  if (rt?.sourceImage && rt?.canvas && rt?.tex) {
    renderSourceToChromaCanvas(rt.sourceImage, rt.canvas, { ...meta.chroma, opacity: 1, maxDim: 2048 });
    rt.tex.width = rt.canvas.width;
    rt.tex.height = rt.canvas.height;
    rt.tex.needsUpdate = true;
    return true;
  }
  return false;
}

export function attachRuntimeToVideoElement(videoEl) {
  if (!videoEl) return;
  videoEl.muted = true;
  videoEl.playsInline = true;
  videoEl.preload = 'auto';
  videoEl.crossOrigin = 'anonymous';
}

export function createVideoMediaPlane({
  videoEl,
  name = 'Video',
  dataUrl = null,
  chroma = {},
  opacity = 1,
  duration = 3.0,
  width = 0,
  height = 0,
  segments = null,
} = {}) {
  const normChroma = normalizeChromaConfig(chroma);
  const alpha = clamp01(opacity);
  const vw = width || videoEl?.videoWidth || 1280;
  const vh = height || videoEl?.videoHeight || 720;
  const dur = Math.max(0.2, Number(duration || videoEl?.duration) || 3.0);
  const { geometry, planeHeight } = buildMediaPlaneGeometry(vw, vh, 2.2);

  const canvas = document.createElement('canvas');
  canvas.width = Math.min(1280, Math.max(64, vw));
  canvas.height = Math.min(1280, Math.max(64, vh));
  if (videoEl && videoEl.readyState >= 2) {
    renderSourceToChromaCanvas(videoEl, canvas, { ...normChroma, opacity: 1, maxDim: 1280 });
  }

  const tex = new Texture(canvas, {
    width: canvas.width,
    height: canvas.height,
    colorSpace: 'srgb',
    wrapS: 'clamp',
    wrapT: 'clamp',
    minFilter: 'linear',
    magFilter: 'linear',
    name,
    userData: { customName: name, isChromaMediaTexture: true, isVideoMediaTexture: true },
  });
  tex.needsUpdate = true;

  const mat = new BasicMaterial({
    color: 0xffffff,
    map: tex,
    transparent: true,
    opacity: alpha,
    side: 'double',
  });

  const mesh = new Mesh(geometry, mat);
  mesh.name = name.replace(/\.[^.]+$/, '') || 'Video';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.position.set(0, planeHeight * 0.5, 0);

  const segList = Array.isArray(segments) && segments.length
    ? normalizeVideoSegments(segments, dur)
    : createInitialVideoSegments(dur);

  mesh.userData = {
    ...(mesh.userData || {}),
    videoMedia: {
      kind: 'video',
      name,
      dataUrl: dataUrl || null,
      width: vw,
      height: vh,
      duration: dur,
      chroma: normChroma,
      opacity: alpha,
      selectedSegmentId: segList[0]?.id || null,
      segments: segList,
    },
  };

  _runtimeMap?.set(mesh, {
    kind: 'video',
    videoEl,
    canvas,
    tex,
    lastRenderedSrcTime: -1,
    lastChromaKey: '',
    lastEmptyGap: false,
    seeking: false,
    pendingTime: null,
    thumbnails: new Map(),
    thumbQueue: [],
    thumbBusy: false,
  });

  return mesh;
}

export function updateVideoMediaPlane(mesh, patch = {}) {
  const vm = mesh?.userData?.videoMedia;
  if (!vm) return false;
  if (patch.chroma) vm.chroma = normalizeChromaConfig({ ...vm.chroma, ...patch.chroma });
  if (patch.opacity !== undefined) vm.opacity = clamp01(patch.opacity);

  const mat = mesh.material;
  if (mat && !Array.isArray(mat)) {
    if (typeof mat.setOpacity === 'function') mat.setOpacity(vm.opacity);
    else mat.opacity = vm.opacity;
    mat.transparent = true;
  }

  const rt = getMediaRuntime(mesh);
  if (rt) {
    rt.lastChromaKey = '';
    if (rt.videoEl && rt.videoEl.readyState >= 2 && !rt.lastEmptyGap) {
      renderSourceToChromaCanvas(rt.videoEl, rt.canvas, { ...vm.chroma, opacity: 1, maxDim: 1280 });
      rt.tex.width = rt.canvas.width;
      rt.tex.height = rt.canvas.height;
      rt.tex.needsUpdate = true;
    }
  }
  return true;
}

export function getChromaSignature(chroma) {
  const c = normalizeChromaConfig(chroma);
  return `${c.preset}:${c.color}:${c.tolerance.toFixed(3)}:${c.softness.toFixed(3)}`;
}

export function drawVideoFrameToPlane(mesh, sourceTime, visible, force = false) {
  const vm = mesh?.userData?.videoMedia;
  const rt = getMediaRuntime(mesh);
  if (!vm || !rt || !rt.canvas || !rt.tex) return;

  if (!visible) {
    if (!rt.lastEmptyGap || force) {
      const ctx = rt.canvas.getContext('2d');
      ctx?.clearRect(0, 0, rt.canvas.width, rt.canvas.height);
      rt.tex.needsUpdate = true;
      rt.lastEmptyGap = true;
    }
    return;
  }

  const video = rt.videoEl;
  if (!video || video.readyState < 2) return;

  const sig = getChromaSignature(vm.chroma);
  const needsDraw =
    force ||
    rt.lastEmptyGap ||
    rt.lastChromaKey !== sig ||
    Math.abs((video.currentTime || 0) - rt.lastRenderedSrcTime) > 0.008;

  if (!needsDraw) return;

  renderSourceToChromaCanvas(video, rt.canvas, { ...vm.chroma, opacity: 1, maxDim: 1280 });
  if (rt.tex.width !== rt.canvas.width) rt.tex.width = rt.canvas.width;
  if (rt.tex.height !== rt.canvas.height) rt.tex.height = rt.canvas.height;
  rt.tex.needsUpdate = true;
  rt.lastRenderedSrcTime = video.currentTime || sourceTime || 0;
  rt.lastChromaKey = sig;
  rt.lastEmptyGap = false;
}

export function seekAndRenderVideoPlane(mesh, sourceTime, isPlaying = false) {
  const rt = getMediaRuntime(mesh);
  if (!rt?.videoEl) return;
  const video = rt.videoEl;
  const targetT = Math.max(0, Math.min(Math.max(0, (video.duration || 0) - 0.01), Number(sourceTime) || 0));

  if (isPlaying) {
    if (video.paused) {
      try {
        const p = video.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {}
    }
    if (Math.abs((video.currentTime || 0) - targetT) > 0.22) {
      try { video.currentTime = targetT; } catch {}
    }
    drawVideoFrameToPlane(mesh, targetT, true, true);
    return;
  }

  if (!video.paused) {
    try { video.pause(); } catch {}
  }

  const diff = Math.abs((video.currentTime || 0) - targetT);
  if (diff <= 0.025) {
    drawVideoFrameToPlane(mesh, targetT, true);
    return;
  }

  if (rt.seeking) {
    rt.pendingTime = targetT;
    return;
  }

  rt.seeking = true;
  const onSeeked = () => {
    video.removeEventListener('seeked', onSeeked);
    rt.seeking = false;
    drawVideoFrameToPlane(mesh, targetT, true, true);
    if (rt.pendingTime !== null) {
      const next = rt.pendingTime;
      rt.pendingTime = null;
      seekAndRenderVideoPlane(mesh, next, false);
    }
  };
  video.addEventListener('seeked', onSeeked, { once: true });
  try {
    video.currentTime = targetT;
  } catch {
    video.removeEventListener('seeked', onSeeked);
    rt.seeking = false;
  }
}

export function syncAllVideoMediaFrames(sceneOrRoots, timelineTime = 0, isPlaying = false) {
  if (!sceneOrRoots) return;
  const list = Array.isArray(sceneOrRoots) ? sceneOrRoots : [sceneOrRoots];

  const visit = (node) => {
    if (!node) return;
    if (node.userData?.videoMedia) {
      const vm = node.userData.videoMedia;
      const evalRes = evaluateVideoSegmentAt(vm, timelineTime);
      if (!evalRes.visible) {
        const rt = getMediaRuntime(node);
        if (rt?.videoEl && !rt.videoEl.paused) {
          try { rt.videoEl.pause(); } catch {}
        }
        drawVideoFrameToPlane(node, 0, false);
      } else {
        seekAndRenderVideoPlane(node, evalRes.sourceTime, isPlaying);
      }
    }
    if (Array.isArray(node.children)) {
      for (const ch of node.children) visit(ch);
    }
  };

  for (const r of list) visit(r);
}

export function isVideoMediaNode(node) {
  return Boolean(node?.userData?.videoMedia);
}

export function isMediaPlaneNode(node) {
  return Boolean(node?.userData?.imageMedia || node?.userData?.videoMedia);
}

export function findActiveVideoMediaNode(selected, roots = []) {
  if (selected?.userData?.videoMedia) return selected;
  let cur = selected?.parent;
  while (cur) {
    if (cur.userData?.videoMedia) return cur;
    cur = cur.parent;
  }
  for (const r of roots || []) {
    let found = null;
    r?.traverse?.((n) => {
      if (!found && n?.userData?.videoMedia) found = n;
    });
    if (found) return found;
  }
  return null;
}

export function requestVideoFilmstripThumbnails(node, times = [], onReady = null) {
  const rt = getMediaRuntime(node);
  const vm = node?.userData?.videoMedia;
  if (!rt || !vm || !vm.dataUrl || typeof document === 'undefined') return;

  const missing = [];
  for (const rawT of times) {
    const key = Math.round(rawT * 4) / 4;
    if (!rt.thumbnails.has(key)) missing.push(key);
  }
  if (!missing.length) return;

  for (const k of missing) {
    if (!rt.thumbQueue.includes(k)) rt.thumbQueue.push(k);
  }
  if (rt.thumbBusy) return;
  rt.thumbBusy = true;

  const run = async () => {
    let helperVideo = rt.thumbVideoEl;
    if (!helperVideo) {
      helperVideo = document.createElement('video');
      attachRuntimeToVideoElement(helperVideo);
      helperVideo.src = vm.dataUrl;
      rt.thumbVideoEl = helperVideo;
      await new Promise((res) => {
        if (helperVideo.readyState >= 1) { res(); return; }
        helperVideo.addEventListener('loadeddata', res, { once: true });
        helperVideo.addEventListener('error', res, { once: true });
      });
    }

    while (rt.thumbQueue.length) {
      const t = rt.thumbQueue.shift();
      if (rt.thumbnails.has(t)) continue;
      const clampedT = Math.max(0, Math.min(Math.max(0, (helperVideo.duration || vm.duration || 1) - 0.02), t));
      await new Promise((res) => {
        const done = () => {
          helperVideo.removeEventListener('seeked', done);
          helperVideo.removeEventListener('error', done);
          res();
        };
        helperVideo.addEventListener('seeked', done, { once: true });
        helperVideo.addEventListener('error', done, { once: true });
        try {
          helperVideo.currentTime = clampedT;
        } catch {
          done();
        }
      });
      if (helperVideo.readyState >= 2) {
        const thumbW = 56;
        const aspect = Math.max(0.4, Math.min(2.5, (vm.width || 16) / Math.max(1, vm.height || 9)));
        const thumbH = Math.max(24, Math.round(thumbW / aspect));
        const cv = document.createElement('canvas');
        cv.width = thumbW;
        cv.height = thumbH;
        const ctx = cv.getContext('2d');
        ctx?.drawImage(helperVideo, 0, 0, thumbW, thumbH);
        rt.thumbnails.set(t, cv);
      }
    }
    rt.thumbBusy = false;
    onReady?.();
  };

  void run().catch(() => {
    rt.thumbBusy = false;
  });
}

export function getCachedVideoThumbnail(node, sourceTime) {
  const rt = getMediaRuntime(node);
  if (!rt?.thumbnails?.size) return null;
  const key = Math.round((Number(sourceTime) || 0) * 4) / 4;
  if (rt.thumbnails.has(key)) return rt.thumbnails.get(key);
  let best = null;
  let bestDist = Infinity;
  for (const [k, cv] of rt.thumbnails.entries()) {
    const d = Math.abs(k - (Number(sourceTime) || 0));
    if (d < bestDist) {
      bestDist = d;
      best = cv;
    }
  }
  return best;
}

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Error leyendo "${file?.name || 'archivo'}".`));
    reader.readAsDataURL(file);
  });
}

export function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo decodificar la imagen.'));
    img.src = src;
  });
}

export function loadVideoElement(src) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    attachRuntimeToVideoElement(video);
    const cleanup = () => {
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onErr);
    };
    const onReady = () => {
      cleanup();
      resolve(video);
    };
    const onErr = () => {
      cleanup();
      reject(new Error('No se pudo cargar o decodificar el video.'));
    };
    video.addEventListener('loadeddata', onReady, { once: true });
    video.addEventListener('error', onErr, { once: true });
    video.src = src;
    try { video.load(); } catch {}
  });
}

export async function restoreMediaNodeRuntime(node, currentTime = 0) {
  if (!node?.userData) return false;
  if (node.userData.imageMedia) {
    const im = node.userData.imageMedia;
    if (!im.dataUrl) return false;
    try {
      const img = await loadImageElement(im.dataUrl);
      const canvas = document.createElement('canvas');
      renderSourceToChromaCanvas(img, canvas, { ...normalizeChromaConfig(im.chroma), opacity: 1, maxDim: 2048 });
      const tex = new Texture(canvas, {
        width: canvas.width,
        height: canvas.height,
        colorSpace: 'srgb',
        wrapS: 'clamp',
        wrapT: 'clamp',
        minFilter: 'linear',
        magFilter: 'linear',
        name: im.name || node.name,
        userData: { customName: im.name || node.name, isChromaMediaTexture: true },
      });
      tex.needsUpdate = true;
      if (node.material && !Array.isArray(node.material)) {
        node.material.map = tex;
        if (typeof node.material.setOpacity === 'function') node.material.setOpacity(im.opacity ?? 1);
        node.material.transparent = true;
        node.material.side = 'double';
      }
      _runtimeMap?.set(node, { kind: 'image', sourceImage: img, canvas, tex });
      return true;
    } catch {
      return false;
    }
  }

  if (node.userData.videoMedia) {
    const vm = node.userData.videoMedia;
    if (!vm.dataUrl) return false;
    try {
      const videoEl = await loadVideoElement(vm.dataUrl);
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(1280, Math.max(64, vm.width || videoEl.videoWidth || 640));
      canvas.height = Math.min(1280, Math.max(64, vm.height || videoEl.videoHeight || 360));
      const tex = new Texture(canvas, {
        width: canvas.width,
        height: canvas.height,
        colorSpace: 'srgb',
        wrapS: 'clamp',
        wrapT: 'clamp',
        minFilter: 'linear',
        magFilter: 'linear',
        name: vm.name || node.name,
        userData: { customName: vm.name || node.name, isChromaMediaTexture: true, isVideoMediaTexture: true },
      });
      if (node.material && !Array.isArray(node.material)) {
        node.material.map = tex;
        if (typeof node.material.setOpacity === 'function') node.material.setOpacity(vm.opacity ?? 1);
        node.material.transparent = true;
        node.material.side = 'double';
      }
      _runtimeMap?.set(node, {
        kind: 'video',
        videoEl,
        canvas,
        tex,
        lastRenderedSrcTime: -1,
        lastChromaKey: '',
        lastEmptyGap: false,
        seeking: false,
        pendingTime: null,
        thumbnails: new Map(),
        thumbQueue: [],
        thumbBusy: false,
      });
      syncAllVideoMediaFrames(node, currentTime, false);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}
