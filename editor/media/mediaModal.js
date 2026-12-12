import { clientToLocalPoint } from '../../made3d.module.js';
import { dom } from '../dom.js';
import { syncRangeVisual } from '../ui/rangeControls.js';
import { ensureLazyPanel } from '../ui/lazyPanels.js';
import {
  CHROMA_PRESETS,
  normalizeChromaConfig,
  clamp01,
  renderSourceToChromaCanvas,
  sampleSourceColorAtNormalizedPoint,
} from './chromaKey.js';

function formatClock(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const r = (s % 60).toFixed(1).padStart(4, '0');
  return m > 0 ? `${m}:${r}` : `${s.toFixed(1)}s`;
}

export async function openMediaEditorModal({
  kind = 'image',
  source,
  fileName = 'archivo',
  initialChroma = null,
  initialOpacity = 1,
  hasSelectedMesh = false,
  editExisting = false,
  hasAudioTrack = false,
  initialExtractAudio = true,
  onLiveUpdate = null,
} = {}) {
  if (!dom.mediaEditorModal && source) {
    await ensureLazyPanel('mediaModal');
  }
  const modal = dom.mediaEditorModal;
  if (!modal || !source) {
    return Promise.resolve({
      confirmed: true,
      targetMode: 'plane',
      chroma: normalizeChromaConfig(initialChroma || {}),
      opacity: clamp01(initialOpacity),
      openAnimation: kind === 'video',
      extractAudio: Boolean(hasAudioTrack && initialExtractAudio),
    });
  }

  const isVideo = kind === 'video';
  let state = {
    targetMode: 'plane',
    chroma: normalizeChromaConfig(initialChroma || {}),
    opacity: clamp01(initialOpacity),
    openAnimation: isVideo && !editExisting,
    extractAudio: Boolean(isVideo && !editExisting && hasAudioTrack && initialExtractAudio),
  };

  if (dom.mediaEditorTitle) {
    dom.mediaEditorTitle.textContent = editExisting
      ? `Editar fondo / opacidad: ${fileName}`
      : isVideo
      ? `Importar video: ${fileName}`
      : `Importar imagen: ${fileName}`;
  }

  if (dom.mediaTargetSection) {
    dom.mediaTargetSection.hidden = isVideo || editExisting || !hasSelectedMesh;
  }
  if (dom.mediaTargetPlane) dom.mediaTargetPlane.checked = true;
  if (dom.mediaTargetTexture) dom.mediaTargetTexture.checked = false;

  if (dom.mediaVideoControls) {
    dom.mediaVideoControls.hidden = !isVideo;
  }
  if (dom.mediaExtractAudioRow) {
    dom.mediaExtractAudioRow.hidden = !isVideo || editExisting || !hasAudioTrack;
  }
  if (dom.mediaExtractAudioCheck) {
    dom.mediaExtractAudioCheck.checked = state.extractAudio;
  }
  if (dom.mediaOpenAnimRow) {
    dom.mediaOpenAnimRow.hidden = !isVideo || editExisting;
  }
  if (dom.mediaOpenAnimCheck) {
    dom.mediaOpenAnimCheck.checked = state.openAnimation;
  }
  if (dom.btnMediaConfirm) {
    dom.btnMediaConfirm.textContent = editExisting
      ? 'Guardar cambios'
      : isVideo
      ? 'Importar video'
      : 'Importar imagen';
  }

  const renderPreview = () => {
    const cv = dom.mediaPreviewCanvas;
    if (!cv) return;
    renderSourceToChromaCanvas(source, cv, {
      ...state.chroma,
      opacity: state.opacity,
      maxDim: 720,
    });
    onLiveUpdate?.({
      chroma: { ...state.chroma },
      opacity: state.opacity,
    });
  };

  const syncUi = () => {
    document.querySelectorAll('[data-media-preset]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.mediaPreset === state.chroma.preset);
    });
    if (dom.mediaCustomColorRow) {
      dom.mediaCustomColorRow.hidden = state.chroma.preset !== 'custom';
    }
    if (dom.mediaCustomColor) {
      dom.mediaCustomColor.value = state.chroma.color;
    }
    const isOriginal = state.chroma.preset === 'none';
    if (dom.mediaChromaSliders) {
      dom.mediaChromaSliders.hidden = isOriginal;
    }
    if (dom.mediaTolerance) {
      dom.mediaTolerance.value = String(Math.round(state.chroma.tolerance * 100));
      syncRangeVisual(dom.mediaTolerance);
    }
    if (dom.mediaToleranceVal) {
      dom.mediaToleranceVal.textContent = `${Math.round(state.chroma.tolerance * 100)}%`;
    }
    if (dom.mediaSoftness) {
      dom.mediaSoftness.value = String(Math.round(state.chroma.softness * 100));
      syncRangeVisual(dom.mediaSoftness);
    }
    if (dom.mediaSoftnessVal) {
      dom.mediaSoftnessVal.textContent = `${Math.round(state.chroma.softness * 100)}%`;
    }
    if (dom.mediaOpacity) {
      dom.mediaOpacity.value = String(Math.round(state.opacity * 100));
      syncRangeVisual(dom.mediaOpacity);
    }
    if (dom.mediaOpacityVal) {
      dom.mediaOpacityVal.textContent = `${Math.round(state.opacity * 100)}%`;
    }
  };

  let rafId = 0;
  let playingPreview = false;

  const syncVideoScrubUi = () => {
    if (!isVideo) return;
    const dur = Math.max(0.1, Number(source.duration) || 1);
    const cur = Math.max(0, Math.min(dur, Number(source.currentTime) || 0));
    if (dom.mediaVideoScrub && document.activeElement !== dom.mediaVideoScrub) {
      dom.mediaVideoScrub.max = String(dur);
      dom.mediaVideoScrub.value = String(cur);
      syncRangeVisual(dom.mediaVideoScrub);
    }
    if (dom.mediaVideoTime) {
      dom.mediaVideoTime.textContent = `${formatClock(cur)} / ${formatClock(dur)}`;
    }
    if (dom.btnMediaVideoPlay) {
      dom.btnMediaVideoPlay.textContent = playingPreview ? 'Pausar' : 'Reproducir';
    }
  };

  const tickVideo = () => {
    if (!playingPreview) return;
    renderPreview();
    syncVideoScrubUi();
    if (source.ended || source.paused) {
      playingPreview = false;
      syncVideoScrubUi();
      return;
    }
    rafId = requestAnimationFrame(tickVideo);
  };

  const stopVideoPreview = () => {
    playingPreview = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (isVideo && typeof source.pause === 'function') {
      try { source.pause(); } catch {}
    }
    syncVideoScrubUi();
  };

  syncUi();
  renderPreview();
  syncVideoScrubUi();
  modal.hidden = false;

  return new Promise((resolve) => {
    const onPresetClick = (e) => {
      const btn = e.currentTarget;
      const presetId = btn.dataset.mediaPreset;
      if (!presetId || !(presetId in CHROMA_PRESETS)) return;
      state.chroma.preset = presetId;
      if (presetId !== 'custom' && presetId !== 'none') {
        state.chroma.color = CHROMA_PRESETS[presetId].color;
      }
      syncUi();
      renderPreview();
    };

    const onCustomColor = (e) => {
      state.chroma.preset = 'custom';
      state.chroma.color = e.target.value;
      syncUi();
      renderPreview();
    };

    const onCanvasPick = (e) => {
      const cv = dom.mediaPreviewCanvas;
      if (!cv) return;
      const rect = cv.getBoundingClientRect();
      if (!(rect.width > 0) || !(rect.height > 0)) return;
      const [lx, ly] = clientToLocalPoint(cv, e);
      const u = Math.max(0, Math.min(1, lx / rect.width));
      const v = Math.max(0, Math.min(1, ly / rect.height));
      const picked = sampleSourceColorAtNormalizedPoint(source, u, v);
      if (picked) {
        state.chroma.preset = 'custom';
        state.chroma.color = picked;
        syncUi();
        renderPreview();
      }
    };

    const onTolInput = (e) => {
      state.chroma.tolerance = Math.max(0, Math.min(0.95, Number(e.target.value) / 100));
      syncUi();
      renderPreview();
    };

    const onSoftInput = (e) => {
      state.chroma.softness = Math.max(0, Math.min(0.6, Number(e.target.value) / 100));
      syncUi();
      renderPreview();
    };

    const onOpacityInput = (e) => {
      state.opacity = Math.max(0, Math.min(1, Number(e.target.value) / 100));
      syncUi();
      renderPreview();
    };

    const onTargetChange = () => {
      state.targetMode = dom.mediaTargetTexture?.checked ? 'texture' : 'plane';
    };

    const onVideoPlayToggle = () => {
      if (!isVideo) return;
      if (playingPreview) {
        stopVideoPreview();
      } else {
        if (source.currentTime >= (source.duration || 0) - 0.05) {
          source.currentTime = 0;
        }
        playingPreview = true;
        try {
          const p = source.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {}
        syncVideoScrubUi();
        rafId = requestAnimationFrame(tickVideo);
      }
    };

    const onVideoScrub = (e) => {
      if (!isVideo) return;
      stopVideoPreview();
      const targetT = Math.max(0, Math.min(source.duration || 1, Number(e.target.value) || 0));
      source.addEventListener('seeked', () => {
        renderPreview();
        syncVideoScrubUi();
      }, { once: true });
      try { source.currentTime = targetT; } catch {}
    };

    const presetBtns = Array.from(document.querySelectorAll('[data-media-preset]'));

    const cleanup = () => {
      stopVideoPreview();
      modal.hidden = true;
      presetBtns.forEach((b) => b.removeEventListener('click', onPresetClick));
      dom.mediaCustomColor?.removeEventListener('input', onCustomColor);
      dom.mediaPreviewCanvas?.removeEventListener('click', onCanvasPick);
      dom.mediaTolerance?.removeEventListener('input', onTolInput);
      dom.mediaSoftness?.removeEventListener('input', onSoftInput);
      dom.mediaOpacity?.removeEventListener('input', onOpacityInput);
      dom.mediaTargetPlane?.removeEventListener('change', onTargetChange);
      dom.mediaTargetTexture?.removeEventListener('change', onTargetChange);
      dom.btnMediaVideoPlay?.removeEventListener('click', onVideoPlayToggle);
      dom.mediaVideoScrub?.removeEventListener('input', onVideoScrub);
      dom.btnMediaConfirm?.removeEventListener('click', onConfirm);
      dom.btnMediaCancel?.removeEventListener('click', onCancel);
      dom.btnMediaX?.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
    };

    const onConfirm = () => {
      state.openAnimation = Boolean(dom.mediaOpenAnimCheck?.checked);
      state.extractAudio = Boolean(hasAudioTrack && dom.mediaExtractAudioCheck?.checked);
      cleanup();
      resolve({
        confirmed: true,
        targetMode: state.targetMode,
        chroma: { ...state.chroma },
        opacity: state.opacity,
        openAnimation: state.openAnimation,
        extractAudio: state.extractAudio,
      });
    };

    const onCancel = () => {
      cleanup();
      resolve({ confirmed: false });
    };

    const onBackdrop = (e) => {
      if (e.target === modal) onCancel();
    };

    presetBtns.forEach((b) => b.addEventListener('click', onPresetClick));
    dom.mediaCustomColor?.addEventListener('input', onCustomColor);
    dom.mediaPreviewCanvas?.addEventListener('click', onCanvasPick);
    dom.mediaTolerance?.addEventListener('input', onTolInput);
    dom.mediaSoftness?.addEventListener('input', onSoftInput);
    dom.mediaOpacity?.addEventListener('input', onOpacityInput);
    dom.mediaTargetPlane?.addEventListener('change', onTargetChange);
    dom.mediaTargetTexture?.addEventListener('change', onTargetChange);
    dom.btnMediaVideoPlay?.addEventListener('click', onVideoPlayToggle);
    dom.mediaVideoScrub?.addEventListener('input', onVideoScrub);
    dom.btnMediaConfirm?.addEventListener('click', onConfirm);
    dom.btnMediaCancel?.addEventListener('click', onCancel);
    dom.btnMediaX?.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);
  });
}
