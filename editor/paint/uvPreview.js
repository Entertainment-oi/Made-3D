import { Painter } from '../../src/modules/paint.js';
import { dom, setStatus, downloadBlob } from '../dom.js';
import { paint } from '../store.js';

let _uvRaf = 0;
let _uvTimer = 0;
let _lastUvDrawMs = 0;
const UV_STROKE_MIN_INTERVAL_MS = 260;

export function clearPendingUvPreviewTimers() {
  if (_uvTimer) { clearTimeout(_uvTimer); _uvTimer = 0; }
  if (_uvRaf) { cancelAnimationFrame(_uvRaf); _uvRaf = 0; }
}

export function clearPendingUvTimerOnly() {
  if (_uvTimer) { clearTimeout(_uvTimer); _uvTimer = 0; }
}

export function getMeshBaseUvSize(mesh) {
  const tex = mesh?.material?.map;
  const fallback = Number(paint.painter.resolution) || 1024;
  const w = tex?.mipmaps?.[0]?.width || tex?.image?.width || fallback;
  const h = tex?.mipmaps?.[0]?.height || tex?.image?.height || fallback;
  return {
    width: Math.max(64, Math.min(8192, Math.round(w))),
    height: Math.max(64, Math.min(8192, Math.round(h))),
  };
}

export function syncPaintUvExportSizeInputs(mesh) {
  const preset = dom.paintUvSizePreset ? dom.paintUvSizePreset.value : 'auto';
  if (preset === 'custom') return;
  if (preset === 'auto') {
    const base = getMeshBaseUvSize(mesh);
    if (dom.paintUvWidth) dom.paintUvWidth.value = String(base.width);
    if (dom.paintUvHeight) dom.paintUvHeight.value = String(base.height);
  } else {
    const [pw, ph] = preset.split('x').map(Number);
    if (pw > 0 && ph > 0) {
      if (dom.paintUvWidth) dom.paintUvWidth.value = String(pw);
      if (dom.paintUvHeight) dom.paintUvHeight.value = String(ph);
    }
  }
}

export function updatePaintUvPreview(mesh, { includeLarge = false } = {}) {
  if (dom.paintUvMiniCanvas) {
    Painter.renderUvPreview(dom.paintUvMiniCanvas, mesh, {
      width: 128,
      height: 128,
      showWireframe: true,
      lineWidth: 0.75,
    });
  }
  const modalOpen = Boolean(dom.paintUvModal && !dom.paintUvModal.hidden);
  if ((includeLarge || modalOpen) && dom.paintUvLargeCanvas) {
    const showWire = dom.paintUvWireframe ? Boolean(dom.paintUvWireframe.checked) : true;
    const tex = mesh?.material?.map;
    const tw = tex?.mipmaps?.[0]?.width || tex?.image?.width || 512;
    const th = tex?.mipmaps?.[0]?.height || tex?.image?.height || 512;
    const maxDim = 512;
    const largeW = tw >= th ? maxDim : Math.max(128, Math.round((tw / th) * maxDim));
    const largeH = th >= tw ? maxDim : Math.max(128, Math.round((th / tw) * maxDim));
    Painter.renderUvPreview(dom.paintUvLargeCanvas, mesh, {
      width: largeW,
      height: largeH,
      showWireframe: showWire,
      lineWidth: 1.15,
    });
    if (dom.paintUvMeta) {
      if (mesh) {
        const isPaintTex = Boolean(tex?.userData?.isPaintTexture && tex?.mipmaps?.[0]);
        const bgTag = tex?.userData?.backgroundMode === 'uv-only' ? ' · Solo UVs' : '';
        const resLabel = isPaintTex
          ? `${tex.mipmaps[0].width}×${tex.mipmaps[0].height} px${bgTag}`
          : tex?.image?.width
          ? `${tex.image.width}×${tex.image.height} px${bgTag}`
          : 'Sin textura aún';
        const geo = mesh.geometry;
        const triCount = geo?.index
          ? (geo.index.count / 3) | 0
          : ((geo?.attributes?.position?.count || 0) / 3) | 0;
        dom.paintUvMeta.textContent = `${mesh.name || `Malla #${mesh.id}`} · ${resLabel} · ${triCount} tris`;
      } else {
        dom.paintUvMeta.textContent = 'Sin modelo seleccionado';
      }
    }
    if (dom.btnPaintUvDownload) dom.btnPaintUvDownload.disabled = !mesh;
  }
  _lastUvDrawMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function scheduleUvPreviewUpdate(getPrimaryMesh) {
  if (paint.painter.isStroking && paint.painter._isMobile) {
    return;
  }
  if (_uvRaf || _uvTimer) return;
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const elapsed = now - _lastUvDrawMs;
  if (elapsed >= UV_STROKE_MIN_INTERVAL_MS) {
    _uvRaf = requestAnimationFrame(() => {
      _uvRaf = 0;
      if (paint.active) updatePaintUvPreview(getPrimaryMesh());
    });
  } else {
    _uvTimer = setTimeout(() => {
      _uvTimer = 0;
      if (_uvRaf) return;
      _uvRaf = requestAnimationFrame(() => {
        _uvRaf = 0;
        if (paint.active) updatePaintUvPreview(getPrimaryMesh());
      });
    }, Math.max(16, UV_STROKE_MIN_INTERVAL_MS - elapsed));
  }
}

export function openPaintUvModal(mesh) {
  if (!dom.paintUvModal) return;
  dom.paintUvModal.hidden = false;
  syncPaintUvExportSizeInputs(mesh);
  updatePaintUvPreview(mesh, { includeLarge: true });
}

export function closePaintUvModal() {
  if (!dom.paintUvModal) return;
  dom.paintUvModal.hidden = true;
}

export function bindPaintUvControls(getPrimaryMesh) {
  dom.paintUvCard?.addEventListener('click', () => {
    if (paint.active) openPaintUvModal(getPrimaryMesh());
  });
  dom.btnPaintUvX?.addEventListener('click', closePaintUvModal);
  dom.btnPaintUvClose?.addEventListener('click', closePaintUvModal);
  dom.paintUvModal?.addEventListener('click', (e) => {
    if (e.target === dom.paintUvModal) closePaintUvModal();
  });
  dom.paintUvWireframe?.addEventListener('change', () => {
    updatePaintUvPreview(getPrimaryMesh(), { includeLarge: true });
  });
  dom.paintUvSizePreset?.addEventListener('change', () => {
    if (dom.paintUvSizePreset.value === 'custom') {
      dom.paintUvWidth?.focus();
    } else {
      syncPaintUvExportSizeInputs(getPrimaryMesh());
    }
  });
  const onUvDimInput = () => {
    if (dom.paintUvSizePreset) dom.paintUvSizePreset.value = 'custom';
  };
  dom.paintUvWidth?.addEventListener('input', onUvDimInput);
  dom.paintUvHeight?.addEventListener('input', onUvDimInput);
  dom.btnPaintUvDownload?.addEventListener('click', async () => {
    const mesh = getPrimaryMesh();
    if (!mesh) return;
    const base = getMeshBaseUvSize(mesh);
    const width = Math.max(64, Math.min(8192, Math.round(Number(dom.paintUvWidth?.value) || base.width)));
    const height = Math.max(64, Math.min(8192, Math.round(Number(dom.paintUvHeight?.value) || base.height)));
    if (dom.paintUvWidth) dom.paintUvWidth.value = String(width);
    if (dom.paintUvHeight) dom.paintUvHeight.value = String(height);
    const blob = await Painter.exportUvTextureBlob(mesh, {
      width,
      height,
      includeWireframe: Boolean(dom.paintUvWireframe?.checked),
    });
    if (!blob) {
      setStatus('No se pudo exportar la imagen de textura UV.', true);
      return;
    }
    const safeName = (mesh.name || 'textura_uv').replace(/\s+/g, '_');
    const filename = `${safeName}_uv_${width}x${height}.png`;
    downloadBlob(blob, filename);
    setStatus(`Textura UV descargada: ${filename} (${width}×${height} px)`);
  });
}
