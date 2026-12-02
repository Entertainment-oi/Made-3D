import {
  Painter,
  PAINT_BRUSH_PRESETS,
  PAINT_SYMMETRIES,
  PAINT_MODES,
  PAINT_RESOLUTIONS,
} from '../src/modules/paint.js';
import { isCssLandscape90 } from '../made3d.module.js';
import { rectToLogicalRect } from './ui/webControls.js';
import { dom, setStatus, syncMeshTargetSelect } from './dom.js';
import {
  viewport,
  sceneStore,
  cameraView,
  sculpt,
  edit,
  rig,
  paint,
  isMeshVisibleInHierarchy,
} from './store.js';
import { history } from './history.js';
import { selectObject } from './viewport.js';
import { exitCameraView } from './cameraView.js';
import { setSculptMode } from './sculptController.js';
import { setEditMode } from './editController.js';
import { syncSelectedUI, syncAppModeUI, syncGizmoXyzPanel, renderObjectList } from './inspectorUI.js';
import { syncRangeVisual, syncAllRanges } from './ui/rangeControls.js';
import {
  renderColorWheel,
  updateColorControls,
  bindPaintColorControls,
} from './paint/colorWheel.js';
import {
  clearPendingUvPreviewTimers,
  clearPendingUvTimerOnly,
  updatePaintUvPreview,
  scheduleUvPreviewUpdate,
  closePaintUvModal,
  bindPaintUvControls,
} from './paint/uvPreview.js';

let _bound = false;

const SYMMETRY_LABELS = { none: 'Ninguna', x: 'Eje X', y: 'Eje Y', z: 'Eje Z' };
const MODE_LABELS = { texture: 'Textura (UV)', vertex: 'Vértices' };
const PRESET_LABELS = {
  round: 'Redondo',
  hard: 'Duro',
  soft: 'Suave',
  chisel: 'Biselado',
  stipple: 'Tiza',
  splatter: 'Salpicar',
  pixel: 'Píxel',
  rake: 'Cerdas',
};

export function getPaintTargets() {
  const seen = new Set();
  const out = [];
  const pushVisible = (source) => {
    const parts = Painter.collectTargets(source);
    for (const m of parts) {
      if (!m || seen.has(m)) continue;
      if (!isMeshVisibleInHierarchy(m)) continue;
      seen.add(m);
      out.push(m);
    }
  };
  if (sceneStore.selected) pushVisible(sceneStore.selected);
  pushVisible(sceneStore.userObjects);
  return out;
}

export function getPaintPrimaryMesh() {
  if (Painter.isPaintable(sceneStore.selected)) return sceneStore.selected;
  if (sceneStore.selected) {
    const parts = Painter.collectTargets(sceneStore.selected);
    const visible = parts.find(isMeshVisibleInHierarchy);
    if (visible) return visible;
    if (parts.length) return parts[0];
  }
  const all = getPaintTargets();
  if (all.length) return all[0];
  const any = Painter.collectTargets(sceneStore.userObjects);
  return any.length ? any[0] : null;
}

export function closePaintFlyouts(exceptId = null) {
  const flyouts = [dom.popPaintBrushes, dom.popPaintColor, dom.popPaintMore];
  for (const f of flyouts) {
    if (f && f.id !== exceptId) f.hidden = true;
  }
  const colorOpen = Boolean(dom.popPaintColor && !dom.popPaintColor.hidden);
  const moreOpen = Boolean(dom.popPaintMore && !dom.popPaintMore.hidden);
  dom.btnPaintColor?.classList.toggle('is-active', colorOpen);
  dom.btnPaintColor?.setAttribute('aria-expanded', colorOpen ? 'true' : 'false');
  dom.btnPaintMore?.classList.toggle('is-active', moreOpen);
}

function positionPaintBrushFlyout() {
  const flyout = dom.popPaintBrushes;
  const wrap = dom.viewportWrap;
  const btn = dom.btnPaintBrush || dom.paintBrushBar;
  if (!flyout || !wrap || !btn) return;
  const isRot90 = isCssLandscape90();
  const wrapRect = rectToLogicalRect(wrap.getBoundingClientRect(), {
    isRot90,
    innerWidth: window.innerWidth,
  });
  const btnRect = rectToLogicalRect(btn.getBoundingClientRect(), {
    isRot90,
    innerWidth: window.innerWidth,
  });
  if (!wrapRect.width || !wrapRect.height || !btnRect.height) return;
  const centerY = btnRect.top + btnRect.height * 0.5 - wrapRect.top;
  const estH = flyout.offsetHeight || 240;
  const minCenter = estH * 0.5 + 10;
  const maxCenter = Math.max(minCenter, wrapRect.height - estH * 0.5 - 66);
  const clamped = Math.max(minCenter, Math.min(maxCenter, centerY));
  flyout.style.top = `${Math.round(clamped)}px`;
  flyout.style.transform = 'translateY(-50%)';
}

function openPaintBrushFlyout() {
  if (!dom.popPaintBrushes) return;
  closePaintFlyouts(dom.popPaintBrushes.id);
  dom.popPaintBrushes.hidden = false;
  syncPaintUI();
  requestAnimationFrame(() => positionPaintBrushFlyout());
}

export function syncPaintUI() {
  const active = Boolean(paint.active);
  const painter = paint.painter;

  if (dom.paintBrushBar) dom.paintBrushBar.hidden = !active;
  if (dom.paintParamsBar) dom.paintParamsBar.hidden = !active;
  if (dom.paintUvCard) dom.paintUvCard.hidden = !active;
  if (!active) {
    closePaintFlyouts();
    closePaintUvModal();
  }

  document.querySelectorAll('[data-paint-tool]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.paintTool === painter.tool);
  });

  const activePreset = PAINT_BRUSH_PRESETS.includes(painter.brushPreset) ? painter.brushPreset : 'round';
  const presetLabel = PRESET_LABELS[activePreset] || 'Redondo';
  document.querySelectorAll('[data-paint-brush-preset]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.paintBrushPreset === activePreset);
  });
  if (dom.paintBrushPresetBadge) dom.paintBrushPresetBadge.textContent = presetLabel;
  if (dom.btnPaintBrush) {
    dom.btnPaintBrush.title = `Pincel · ${presetLabel} (2× clic para cambiar tipo)`;
  }

  updateColorControls(painter.color);

  if (dom.paintRadius) {
    dom.paintRadius.value = String(painter.radius);
    syncRangeVisual(dom.paintRadius);
    if (dom.paintRadiusVal) dom.paintRadiusVal.textContent = painter.radius.toFixed(2);
  }
  if (dom.paintStrength) {
    dom.paintStrength.value = String(painter.strength);
    syncRangeVisual(dom.paintStrength);
    if (dom.paintStrengthVal) dom.paintStrengthVal.textContent = painter.strength.toFixed(2);
  }
  if (dom.paintHardness) {
    dom.paintHardness.value = String(painter.hardness);
    syncRangeVisual(dom.paintHardness);
    if (dom.paintHardnessVal) dom.paintHardnessVal.textContent = painter.hardness.toFixed(2);
  }
  if (dom.paintSymmetry) dom.paintSymmetry.value = painter.symmetry;
  if (dom.paintMode) dom.paintMode.value = painter.paintMode;
  if (dom.paintResolution) {
    dom.paintResolution.value = String(painter.resolution);
    dom.paintResolution.disabled = painter.paintMode === 'vertex';
  }
  if (dom.paintFrontOnly) dom.paintFrontOnly.checked = Boolean(painter.frontFacesOnly);

  const paintTargets = getPaintTargets();
  const targetMesh = getPaintPrimaryMesh();
  syncMeshTargetSelect(dom.paintTargetMesh, paintTargets, targetMesh, 'Sin mallas');
  if (dom.btnPaintFillAll) dom.btnPaintFillAll.disabled = !targetMesh;
  if (dom.btnPaintClear) dom.btnPaintClear.disabled = !targetMesh;

  if (dom.paintMeshInfo) {
    if (targetMesh) {
      const tex = targetMesh.material?.map;
      const isPaintTex = Boolean(tex?.userData?.isPaintTexture && tex?.mipmaps?.[0]);
      const detail =
        painter.paintMode === 'vertex'
          ? `${(targetMesh.geometry?.attributes?.position?.count || 0).toLocaleString('es-ES')} vértices`
          : isPaintTex
          ? `Textura ${tex.mipmaps[0].width}×${tex.mipmaps[0].height} px`
          : `Textura lista (${painter.resolution} px)`;
      const multiSuffix = paintTargets.length > 1 ? `<br>${paintTargets.length} mallas pintables` : '';
      dom.paintMeshInfo.innerHTML =
        `<strong>${targetMesh.name || `Malla #${targetMesh.id}`}</strong><br>${detail}${multiSuffix}`;
    } else {
      dom.paintMeshInfo.textContent = 'Selecciona o crea una malla para pintar.';
    }
  }

  if (active) {
    updatePaintUvPreview(targetMesh);
  }
}

export function setPaintMode(enabled) {
  const next = Boolean(enabled);
  const wasActive = paint.active;

  if (next && cameraView.activeSceneCam) exitCameraView();
  if (next && edit.active) setEditMode(false);
  if (next && sculpt.active) setSculptMode(false);
  if (next && rig.active) history._hooks.setRigMode?.(false);

  if (viewport.gizmo?.drag) {
    viewport.gizmo.cancel();
    if (dom.gizmoReadout) dom.gizmoReadout.hidden = true;
  }

  if (next && !Painter.isPaintable(sceneStore.selected)) {
    const candidate = getPaintPrimaryMesh();
    if (candidate) {
      sceneStore.selected = candidate;
      sceneStore.selectedList = [candidate];
      if (viewport.gizmo) viewport.gizmo.attach(candidate);
      renderObjectList();
      syncSelectedUI();
    }
  }

  paint.active = next;
  paint.painter.setEnabled(next && !viewport.isLayoutEditor);
  if (next) {
    paint.painter.previewHoverAtCenter?.(viewport.camera, getPaintTargets());
  } else {
    clearPendingUvPreviewTimers();
  }

  if (viewport.controls) {
    viewport.controls.enabled = !(cameraView.activeSceneCam && cameraView.camViewLocked);
  }
  if (viewport.gizmo) {
    const rigHidingGizmo = rig.active && (rig.rigger.boneTool || rig.rigger.weightPaint);
    viewport.gizmo.enabled = !viewport.isLayoutEditor && !next && !sculpt.active && !edit.active && !rigHidingGizmo;
    viewport.gizmo.visible =
      !next &&
      !sculpt.active &&
      !edit.active &&
      !rigHidingGizmo &&
      !(cameraView.activeSceneCam && sceneStore.selected === cameraView.activeSceneCam);
  }

  if (dom.paintOverlay) {
    dom.paintOverlay.hidden = !next;
    if (!next) {
      const ctx = dom.paintOverlay.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, dom.paintOverlay.width, dom.paintOverlay.height);
    }
  }
  dom.viewportWrap?.classList.toggle('is-paint-cursor', next);

  const nextMode = next
    ? 'pintar'
    : sculpt.active
    ? 'modelar'
    : edit.active
    ? 'edicion'
    : rig.active
    ? 'esqueleto'
    : !wasActive && viewport.appMode === 'animacion'
    ? 'animacion'
    : 'pose';

  syncAppModeUI(nextMode);
  syncPaintUI();
  syncGizmoXyzPanel();
}

export function renderPaintOverlay(camera) {
  if (!paint.active || !camera) return;
  paint.painter.drawAttachedOverlay(camera);
}

export function fillPaintTargetAll() {
  const mesh = getPaintPrimaryMesh();
  if (!mesh) {
    setStatus('Selecciona una malla para rellenar.', true);
    return;
  }
  if (paint.painter.isStroking) paint.painter.commitStroke();
  const res = paint.painter.fillAll(mesh, paint.painter.color, viewport.scene);
  if (res && res.diff) {
    history.push({
      type: 'paint',
      label: 'Relleno total',
      mesh: res.mesh,
      geometry: res.geometry,
      texture: res.texture,
      diff: res.diff,
    });
    syncSelectedUI();
    syncPaintUI();
    setStatus(`Color ${paint.painter.color.toUpperCase()} aplicado a "${mesh.name || 'malla'}".`);
  }
}

export function clearPaintTarget() {
  const mesh = getPaintPrimaryMesh();
  if (!mesh) {
    setStatus('Selecciona una malla para limpiar.', true);
    return;
  }
  if (paint.painter.isStroking) paint.painter.commitStroke();
  const res = paint.painter.clearPaint(mesh, viewport.scene);
  if (res && res.diff) {
    history.push({
      type: 'paint',
      label: 'Limpiar pintura',
      mesh: res.mesh,
      geometry: res.geometry,
      texture: res.texture,
      diff: res.diff,
    });
    syncSelectedUI();
    syncPaintUI();
    setStatus(`Pintura limpiada en "${mesh.name || 'malla'}".`);
  } else {
    setStatus('La malla ya se encuentra en su color base.');
  }
}

export function bindPaintControls() {
  if (_bound) return;
  _bound = true;

  if (dom.paintSymmetry) {
    dom.paintSymmetry.innerHTML = '';
    for (const sym of PAINT_SYMMETRIES) {
      const opt = document.createElement('option');
      opt.value = sym;
      opt.textContent = SYMMETRY_LABELS[sym] || sym;
      opt.selected = sym === paint.painter.symmetry;
      dom.paintSymmetry.appendChild(opt);
    }
  }

  if (dom.paintMode) {
    dom.paintMode.innerHTML = '';
    for (const m of PAINT_MODES) {
      const opt = document.createElement('option');
      opt.value = m;
      opt.textContent = MODE_LABELS[m] || m;
      opt.selected = m === paint.painter.paintMode;
      dom.paintMode.appendChild(opt);
    }
  }

  if (dom.paintResolution) {
    dom.paintResolution.innerHTML = '';
    for (const res of PAINT_RESOLUTIONS) {
      const opt = document.createElement('option');
      opt.value = String(res);
      opt.textContent = `${res} px`;
      opt.selected = res === paint.painter.resolution;
      dom.paintResolution.appendChild(opt);
    }
  }

  bindPaintColorControls(syncPaintUI);

  let lastBrushTapAt = 0;
  let brushSecondTapTimer = 0;
  document.querySelectorAll('[data-paint-tool]').forEach((btn) => {
    const tool = btn.dataset.paintTool;
    if (tool === 'brush') {
      btn.addEventListener('click', () => {
        if (dom.popPaintBrushes && !dom.popPaintBrushes.hidden) {
          clearTimeout(brushSecondTapTimer);
          lastBrushTapAt = 0;
          closePaintFlyouts();
          return;
        }
        const wasAlreadyBrush = paint.active && paint.painter.tool === 'brush';
        if (!wasAlreadyBrush) {
          paint.painter.tool = 'brush';
          lastBrushTapAt = performance.now();
          if (!paint.active) setPaintMode(true);
          else syncPaintUI();
          return;
        }
        const now = performance.now();
        if (now - lastBrushTapAt <= 380) {
          clearTimeout(brushSecondTapTimer);
          lastBrushTapAt = 0;
          openPaintBrushFlyout();
          return;
        }
        lastBrushTapAt = now;
        clearTimeout(brushSecondTapTimer);
        brushSecondTapTimer = setTimeout(() => {
          lastBrushTapAt = 0;
          openPaintBrushFlyout();
        }, 310);
      });
    } else {
      btn.addEventListener('click', () => {
        clearTimeout(brushSecondTapTimer);
        lastBrushTapAt = 0;
        if (dom.popPaintBrushes) dom.popPaintBrushes.hidden = true;
        paint.painter.tool = tool;
        if (!paint.active) setPaintMode(true);
        else syncPaintUI();
      });
    }
  });

  document.querySelectorAll('[data-paint-brush-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.paintBrushPreset;
      paint.painter.setBrushPreset(preset);
      paint.painter.tool = 'brush';
      closePaintFlyouts();
      if (!paint.active) setPaintMode(true);
      else syncPaintUI();
      setStatus(`Pincel: ${PRESET_LABELS[paint.painter.brushPreset] || paint.painter.brushPreset}`);
    });
  });

  dom.btnPaintColor?.addEventListener('click', () => {
    if (!dom.popPaintColor) return;
    const willOpen = dom.popPaintColor.hidden;
    closePaintFlyouts(willOpen ? dom.popPaintColor.id : null);
    dom.popPaintColor.hidden = !willOpen;
    dom.btnPaintColor.classList.toggle('is-active', willOpen);
    dom.btnPaintColor.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    if (willOpen) {
      syncAllRanges(dom.popPaintColor);
      updateColorControls(paint.painter.color);
      requestAnimationFrame(() => renderColorWheel());
    }
  });

  dom.paintRadius?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    paint.painter.radius = v;
    if (dom.paintRadiusVal) dom.paintRadiusVal.textContent = v.toFixed(2);
  });

  dom.paintStrength?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    paint.painter.strength = v;
    if (dom.paintStrengthVal) dom.paintStrengthVal.textContent = v.toFixed(2);
  });

  dom.paintHardness?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    paint.painter.hardness = v;
    if (dom.paintHardnessVal) dom.paintHardnessVal.textContent = v.toFixed(2);
  });

  dom.btnPaintMore?.addEventListener('click', () => {
    if (!dom.popPaintMore) return;
    const willOpen = dom.popPaintMore.hidden;
    closePaintFlyouts(willOpen ? dom.popPaintMore.id : null);
    dom.popPaintMore.hidden = !willOpen;
    dom.btnPaintMore.classList.toggle('is-active', willOpen);
    if (willOpen) syncPaintUI();
  });

  dom.paintSymmetry?.addEventListener('change', (e) => {
    paint.painter.symmetry = e.target.value;
    paint.painter.hover = null;
  });

  dom.paintMode?.addEventListener('change', (e) => {
    paint.painter.paintMode = e.target.value;
    syncPaintUI();
    syncSelectedUI();
  });

  dom.paintResolution?.addEventListener('change', (e) => {
    const nextRes = Number(e.target.value) || 1024;
    paint.painter.resolution = nextRes;
    const mesh = getPaintPrimaryMesh();
    if (mesh && paint.painter.paintMode === 'texture' && mesh.material?.map?.userData?.isPaintTexture) {
      Painter.resizePaintTexture(mesh, nextRes, viewport.scene);
      setStatus(`Resolución de textura ajustada a ${nextRes}×${nextRes} px.`);
    }
    syncPaintUI();
  });

  dom.paintFrontOnly?.addEventListener('change', (e) => {
    paint.painter.frontFacesOnly = e.target.checked;
  });

  dom.paintTargetMesh?.addEventListener('change', (e) => {
    const val = String(e.target.value || '');
    const targets = getPaintTargets();
    const nextMesh = targets.find((m, idx) => String(m.id ?? idx) === val);
    if (!nextMesh) return;
    if (paint.painter.isStroking) paint.painter.commitStroke();
    selectObject(nextMesh);
    paint.painter.previewHoverAtCenter?.(viewport.camera, [nextMesh]);
    setStatus(`Pintando: ${nextMesh.name || `Malla #${nextMesh.id}`}`);
  });

  dom.btnPaintFillAll?.addEventListener('click', fillPaintTargetAll);
  dom.btnPaintClear?.addEventListener('click', clearPaintTarget);

  bindPaintUvControls(getPaintPrimaryMesh);

  paint.painter.attach({
    domElement: dom.viewportWrap,
    pointerDownTarget: () => dom.canvas,
    overlay: dom.paintOverlay,
    getCamera: () => viewport.camera,
    getControls: () => viewport.controls,
    getScene: () => viewport.scene,
    getTargets: getPaintTargets,
    getControlsEnabled: () => !(cameraView.activeSceneCam && cameraView.camViewLocked),
    onSelect: (mesh) => {
      if (mesh !== sceneStore.selected) {
        sceneStore.selected = mesh;
        sceneStore.selectedList = mesh ? [mesh] : [];
        if (viewport.gizmo) viewport.gizmo.attach(mesh);
        syncSelectedUI();
        renderObjectList();
        syncPaintUI();
      }
    },
    onColorPick: (pickedHex) => {
      updateColorControls(pickedHex);
      paint.painter.tool = 'brush';
      syncPaintUI();
      setStatus(`Color capturado: ${pickedHex.toUpperCase()}`);
    },
    onStrokeStep: () => {
      scheduleUvPreviewUpdate(getPaintPrimaryMesh);
    },
    onStrokeEnd: (res) => {
      clearPendingUvTimerOnly();
      if (res && res.diff) {
        history.push({
          type: 'paint',
          label: 'Trazo de pintura',
          mesh: res.mesh,
          geometry: res.geometry,
          texture: res.texture,
          diff: res.diff,
        });
        syncSelectedUI();
        syncPaintUI();
      } else if (paint.active) {
        updatePaintUvPreview(getPaintPrimaryMesh());
      }
    },
    onStrokeCancel: () => {
      clearPendingUvTimerOnly();
      if (paint.active) updatePaintUvPreview(getPaintPrimaryMesh());
      setStatus('Trazo cancelado.');
    },
    onRadiusChange: () => syncPaintUI(),
    onExit: () => setPaintMode(false),
  });
}
