import { isCssLandscape90, getLogicalViewportSize } from '../../made3d.module.js';
import { dom, setStatus } from '../dom.js';
import { viewport, sceneStore, cameraView, timeline, animState } from '../store.js';
import { syncRangeVisual } from '../ui/rangeControls.js';
import { prepareVirtualKeyboardInput } from '../ui/virtualKeyboard.js';
import {
  RULER_H,
  PENCIL_SVG,
  TRASH_SVG,
  _uiHooks,
  animUiState,
  getEffectiveClipContext,
  getTimelineRows,
  formatTickNumber,
  formatDurationNumber,
  getTimelineGridSteps,
} from './constants.js';
import {
  snapTimelineTime,
  getObjectClips,
  getClipOwner,
  getAllSceneClips,
  selectClip,
  renameClip,
  deleteClip,
  getActiveClipDuration,
} from './playback.js';
import {
  getClipKeyframeTimes,
  isPlayheadOnKeyframe,
  getClipInterpolation,
  removeKeyframeAt,
  copyKeyframeFromTimeline,
  pasteKeyframeAtCurrentTime,
} from './keyframes.js';

let _tlCtx = null;
let _tlWidth = 0;
let _tlHeight = 0;
let _tlDpr = 1;
let _tlHoverZone = null; // 'duration' | 'keyframe' | null

export function getTimelineCanvasMetrics() {
  return {
    width: _tlWidth,
    height: _tlHeight,
    hoverZone: _tlHoverZone,
  };
}

export function setTimelineHoverZone(zone) {
  _tlHoverZone = zone;
}

export function timeToX(t) {
  return _tlWidth * 0.5 + (t - timeline.currentTime) * animState.pxPerSec;
}

export function xToTime(x) {
  return timeline.currentTime + (x - _tlWidth * 0.5) / animState.pxPerSec;
}

export function hitTestTimelineKeyframe(clip, x, y, hitTol = 13) {
  if (!clip || y <= RULER_H) return null;
  const ctx = getEffectiveClipContext();
  const target = clip === ctx.clip ? ctx.filterTarget : null;
  const owner = clip === ctx.clip ? ctx.owner : getClipOwner(clip);
  const { rows, rowH } = getTimelineRows(_tlHeight);
  const rowIndex = Math.max(0, Math.min(rows.length - 1, Math.floor((y - RULER_H) / rowH)));
  const row = rows[rowIndex];
  const times = clip.getKeyframeTimes({ property: row.filter, target, owner });
  let bestT = null;
  let bestDist = hitTol;
  for (const kt of times) {
    const d = Math.abs(timeToX(kt) - x);
    if (d < bestDist) {
      bestDist = d;
      bestT = kt;
    }
  }
  if (bestT === null) return null;
  return { time: bestT, filter: row.filter, label: row.label, rowIndex };
}

export function drawTimelineCanvas() {
  const canvas = dom.animTlCanvas;
  const wrap = dom.animTlTrackWrap;
  if (!canvas || !wrap || viewport.appMode !== 'animacion') return;

  const cw = wrap.clientWidth || 0;
  const ch = wrap.clientHeight || 0;
  const rect = cw > 0 && ch > 0 ? null : wrap.getBoundingClientRect();
  const w = Math.max(100, Math.floor(cw > 0 ? cw : rect.width));
  const h = Math.max(36, Math.floor(ch > 0 ? ch : rect.height));
  const dpr = Math.min(2, window.devicePixelRatio || 1);

  if (w !== _tlWidth || h !== _tlHeight || dpr !== _tlDpr) {
    _tlWidth = w;
    _tlHeight = h;
    _tlDpr = dpr;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
  }

  const ctx = _tlCtx || canvas.getContext('2d');
  if (!ctx) return;
  _tlCtx = ctx;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const dur = getActiveClipDuration();
  const pxPerSec = animState.pxPerSec;
  const centerX = w * 0.5;

  // Fondo regla y zonas fuera de rango [0, dur]
  const xZero = timeToX(0);
  const xDur = timeToX(dur);

  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  if (xZero > 0) ctx.fillRect(0, RULER_H, Math.min(w, xZero), h - RULER_H);
  if (xDur < w) ctx.fillRect(Math.max(0, xDur), RULER_H, w - Math.max(0, xDur), h - RULER_H);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.fillRect(0, 0, w, RULER_H);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, RULER_H);
  ctx.lineTo(w, RULER_H);
  ctx.stroke();

  // Ticks y números de tiempo adaptativos
  const { step, subStep } = getTimelineGridSteps(pxPerSec);
  const subRatio = Math.max(1, Math.round(step / subStep));
  const tMin = Math.max(0, xToTime(0) - step);
  const tMax = Math.max(dur + step, xToTime(w) + step);

  ctx.font = '500 10.5px "JetBrains Mono", monospace';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  const startIdx = Math.max(0, Math.floor(tMin / subStep));
  for (let idx = startIdx; ; idx++) {
    const t = Math.round(idx * subStep * 10000) / 10000;
    if (t > tMax) break;
    const x = timeToX(t);
    if (x < -30 || x > w + 30) continue;
    const isMajor = idx % subRatio === 0;
    if (isMajor) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
      ctx.beginPath();
      ctx.moveTo(x, RULER_H);
      ctx.lineTo(x, h);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.beginPath();
      ctx.moveTo(x, RULER_H - 6);
      ctx.lineTo(x, RULER_H);
      ctx.stroke();

      ctx.fillStyle = '#9ca3af';
      ctx.fillText(formatTickNumber(t), x, 10);
    } else {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.beginPath();
      ctx.moveTo(x, RULER_H - 3.5);
      ctx.lineTo(x, RULER_H);
      ctx.stroke();
    }
  }

  // Filas de pistas aisladas al objeto/hueso seleccionado
  const { rows, rowH } = getTimelineRows(h);
  const clipCtx = getEffectiveClipContext();
  const clip = clipCtx.clip;

  rows.forEach((row, rIdx) => {
    const yTop = RULER_H + rIdx * rowH;
    const yMid = yTop + rowH * 0.5;

    if (rIdx > 0) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.beginPath();
      ctx.moveTo(0, yTop);
      ctx.lineTo(w, yTop);
      ctx.stroke();
    }

    ctx.font = '600 10px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = rIdx === 0 ? '#d4d4d8' : '#71717a';
    ctx.fillText(row.label, 8, yMid);

    if (!clip) return;
    const times = clip.getKeyframeTimes({
      property: row.filter,
      target: clipCtx.filterTarget,
      owner: clipCtx.owner,
    });

    const rootStyle =
      typeof document !== 'undefined' && typeof getComputedStyle === 'function'
        ? getComputedStyle(document.documentElement)
        : null;
    const themeAccent = rootStyle?.getPropertyValue('--accent')?.trim() || '#f59e0b';
    const themeAccentInk = rootStyle?.getPropertyValue('--accent-ink')?.trim() || '#fde68a';

    for (const kt of times) {
      const kx = timeToX(kt);
      if (kx < -14 || kx > w + 14) continue;
      const isAtHead = Math.abs(kt - timeline.currentTime) <= timeline.keyframeHitEps;
      const r = 6;

      ctx.save();
      ctx.translate(kx, yMid);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = isAtHead ? '#60a5fa' : themeAccent;
      ctx.strokeStyle = isAtHead ? '#eff6ff' : themeAccentInk;
      ctx.lineWidth = isAtHead ? 1.6 : 1.1;
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.strokeRect(-r, -r, r * 2, r * 2);
      ctx.restore();
    }
  });

  // Línea amarilla de duración
  if (xDur >= -24 && xDur <= w + 24) {
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = _tlHoverZone === 'duration' ? 2.5 : 2;
    ctx.beginPath();
    ctx.moveTo(xDur, 0);
    ctx.lineTo(xDur, h);
    ctx.stroke();

    const tagText = `${formatDurationNumber(dur)}s`;
    ctx.font = '700 10px "JetBrains Mono", monospace';
    const tagW = Math.max(36, ctx.measureText(tagText).width + 12);
    const pillX = Math.max(2, Math.min(w - tagW - 2, xDur - tagW * 0.5));
    ctx.fillStyle = _tlHoverZone === 'duration' ? '#fef08a' : '#facc15';
    ctx.beginPath();
    ctx.roundRect(pillX, 2, tagW, 19, 4);
    ctx.fill();
    ctx.fillStyle = '#111215';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tagText, pillX + tagW * 0.5, 11.5);
  } else if (xDur > w + 24) {
    const cueText = `→ ${formatDurationNumber(dur)}s`;
    ctx.font = '700 10px "JetBrains Mono", monospace';
    const cueW = Math.max(46, ctx.measureText(cueText).width + 10);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.9)';
    ctx.beginPath();
    ctx.roundRect(w - cueW - 4, 2, cueW, 19, 4);
    ctx.fill();
    ctx.fillStyle = '#111215';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cueText, w - cueW * 0.5 - 4, 11.5);
  }

  // Línea azul centrada del tiempo actual
  ctx.strokeStyle = '#3b82f6';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(centerX, 0);
  ctx.lineTo(centerX, h);
  ctx.stroke();

  ctx.fillStyle = '#3b82f6';
  ctx.beginPath();
  ctx.moveTo(centerX - 6, 0);
  ctx.lineTo(centerX + 6, 0);
  ctx.lineTo(centerX + 6, 7);
  ctx.lineTo(centerX, 13);
  ctx.lineTo(centerX - 6, 7);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

export function syncAnimationHeader() {
  const ctx = getEffectiveClipContext();
  const clip = ctx.clip;
  const dur = getActiveClipDuration();
  const activeTarget = sceneStore.selected || cameraView.activeSceneCam;

  if (dom.animTlClipLabel) {
    if (clip) {
      const displayNode = ctx.filterTarget || ctx.owner;
      const ownerPrefix = displayNode?.name ? `${displayNode.name} · ` : '';
      dom.animTlClipLabel.textContent = `${ownerPrefix}${clip.name || 'Animación'}`;
    } else if (activeTarget) {
      dom.animTlClipLabel.textContent = `${activeTarget.name || 'Objeto'} · Sin clip`;
    } else {
      dom.animTlClipLabel.textContent = 'Sin animación';
    }
  }

  const onKf = isPlayheadOnKeyframe(clip, timeline.currentTime, null);
  if (dom.btnTlKeyframe) {
    dom.btnTlKeyframe.classList.toggle('has-keyframe', onKf);
    const kfDesc = activeTarget?.isCamera ? 'posición, rotación y FOV' : 'posición, rotación y escala';
    dom.btnTlKeyframe.title = onKf
      ? 'Quitar keyframe en el tiempo actual'
      : `Insertar keyframe (${kfDesc}) en el tiempo actual`;
  }

  if (dom.btnTlPlay) {
    dom.btnTlPlay.classList.toggle('is-playing', timeline.playing);
    dom.btnTlPlay.setAttribute('aria-pressed', String(timeline.playing));
    dom.btnTlPlay.title = timeline.playing ? 'Pausar animación (Espacio)' : 'Reproducir animación (Espacio)';
    const playIcon = dom.btnTlPlay.querySelector('.icon-play');
    const pauseIcon = dom.btnTlPlay.querySelector('.icon-pause') || dom.btnTlPlay.querySelector('.icon-stop');
    if (playIcon) {
      playIcon.removeAttribute('hidden');
      playIcon.style.display = timeline.playing ? 'none' : 'block';
    }
    if (pauseIcon) {
      pauseIcon.removeAttribute('hidden');
      pauseIcon.style.display = timeline.playing ? 'block' : 'none';
    }
  }

  const activeInterp = getClipInterpolation(clip);
  if (typeof document !== 'undefined') {
    document.querySelectorAll('#anim-curve-popover [data-anim-interp]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.animInterp === activeInterp);
    });
  }

  if (dom.animSetSpeed) {
    if (typeof document === 'undefined' || document.activeElement !== dom.animSetSpeed) {
      dom.animSetSpeed.value = String(timeline.speed);
    }
    syncRangeVisual(dom.animSetSpeed);
  }
  if (dom.animSetSpeedVal) {
    dom.animSetSpeedVal.textContent = `${timeline.speed.toFixed(2)}×`;
  }
  if (dom.animSetDuration && (typeof document === 'undefined' || document.activeElement !== dom.animSetDuration)) {
    dom.animSetDuration.value = formatDurationNumber(dur);
  }
  if (dom.animSetLoop) dom.animSetLoop.value = timeline.loopMode;
  if (dom.animSetAutokey) dom.animSetAutokey.checked = timeline.autoKeyframe;
  if (dom.animSetSnap) dom.animSetSnap.checked = timeline.snap;
}

function startInlineClipRename(clip, nameSpan) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'object-rename-input';
  input.value = clip.name || 'Animación';
  prepareVirtualKeyboardInput(input);
  nameSpan.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  const commit = (save) => {
    if (done) return;
    done = true;
    if (save) renameClip(clip, input.value);
    else renderAnimationManagerList();
  };
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(true); }
    else if (e.key === 'Escape') { e.preventDefault(); commit(false); }
  });
  input.addEventListener('blur', () => commit(true));
}

export function renderAnimationManagerList() {
  const listEl = dom.animManagerList;
  if (!listEl) return;
  const selected = sceneStore.selected || cameraView.activeSceneCam;
  const effectiveOwner = selected ? timeline.resolveClipOwner(selected) : null;

  if (dom.animMgrOwner) {
    if (selected && effectiveOwner && effectiveOwner !== selected) {
      dom.animMgrOwner.textContent = `Rig: ${effectiveOwner.name || `#${effectiveOwner.id}`} (${selected.name || 'Hueso'})`;
    } else {
      dom.animMgrOwner.textContent = selected ? `Objeto: ${selected.name || `#${selected.id}`}` : 'Sin objeto seleccionado';
    }
  }
  if (dom.btnAnimCreate) {
    dom.btnAnimCreate.disabled = !selected && !sceneStore.userObjects.length;
  }

  listEl.innerHTML = '';
  const selectedClips = effectiveOwner ? getObjectClips(effectiveOwner) : [];
  const otherClips = getAllSceneClips().filter((c) => !selectedClips.includes(c));

  if (!selectedClips.length && !otherClips.length) {
    const empty = document.createElement('div');
    empty.className = 'helper-text';
    empty.textContent = selected
      ? 'Este objeto aún no tiene animaciones. Pulsa "+ Nueva" o mueve el objeto.'
      : 'Selecciona un objeto y pulsa "+ Nueva" para crear su animación.';
    listEl.appendChild(empty);
    return;
  }

  const appendSection = (title, clips) => {
    if (!clips.length) return;
    const lbl = document.createElement('div');
    lbl.className = 'anim-mgr-section-label';
    lbl.textContent = title;
    listEl.appendChild(lbl);

    for (const clip of clips) {
      const owner = getClipOwner(clip);
      const isActive = timeline.currentClip === clip;
      const item = document.createElement('div');
      item.className = 'anim-mgr-item' + (isActive ? ' is-active' : '');

      const main = document.createElement('div');
      main.className = 'anim-mgr-item-main';
      const nameSpan = document.createElement('span');
      nameSpan.className = 'anim-mgr-item-name';
      nameSpan.textContent = clip.name || 'Animación';

      const kfCount = getClipKeyframeTimes(clip).length;
      const dur = clip.duration > 0 ? formatDurationNumber(clip.duration) : '3.0';
      const metaSpan = document.createElement('span');
      metaSpan.className = 'anim-mgr-item-meta';
      metaSpan.textContent = `${owner?.name || 'Escena'} · ${dur}s · ${kfCount} kf`;

      main.append(nameSpan, metaSpan);
      main.addEventListener('click', () => {
        if (owner) {
          timeline.activeClipByObject.set(owner, clip);
        }
        selectClip(clip);
      });

      const actions = document.createElement('div');
      actions.className = 'anim-mgr-item-actions';

      const renBtn = document.createElement('button');
      renBtn.type = 'button';
      renBtn.className = 'outliner-icon-btn';
      renBtn.title = 'Renombrar animación';
      renBtn.innerHTML = PENCIL_SVG;
      renBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        startInlineClipRename(clip, nameSpan);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'outliner-icon-btn is-danger';
      delBtn.title = 'Borrar animación';
      delBtn.innerHTML = TRASH_SVG;
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteClip(clip);
      });

      actions.append(renBtn, delBtn);
      item.append(main, actions);
      listEl.appendChild(item);
    }
  };

  if (effectiveOwner && selectedClips.length) {
    appendSection(`Animaciones de ${effectiveOwner.name || 'selección'}`, selectedClips);
  }
  if (otherClips.length) {
    appendSection(selected ? 'Otras animaciones en escena' : 'Animaciones en escena', otherClips);
  }
}

export function syncAnimationUI() {
  const targetSel = sceneStore.selected || cameraView.activeSceneCam || null;
  if (targetSel !== animUiState.lastSyncedSelection) {
    animUiState.lastSyncedSelection = targetSel;
    timeline.syncForSelection(targetSel);
  } else if (viewport.appMode === 'animacion' && targetSel) {
    const resolved = timeline.resolveClipContext(targetSel);
    const curOwner = getClipOwner(timeline.currentClip);
    if (resolved.clip && curOwner !== targetSel && resolved.owner !== curOwner) {
      timeline.currentClip = resolved.clip;
    } else if (!resolved.clip && timeline.currentClip && curOwner !== targetSel) {
      timeline.currentClip = null;
    }
  }

  if (dom.animTimeline) {
    const isMob90 = isCssLandscape90();
    const { height: vpH } = getLogicalViewportSize();
    const h = isMob90
      ? Math.max(74, Math.min(Math.max(96, vpH - 150), animState.mobileTimelineHeight ?? 90))
      : animState.timelineHeight;
    dom.animTimeline.style.setProperty('--anim-tl-height', `${h}px`);
  }
  syncAnimationHeader();
  renderAnimationManagerList();
  if (viewport.appMode === 'animacion' && typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(drawTimelineCanvas);
  }
}

_uiHooks.syncAnimationUI = syncAnimationUI;
_uiHooks.syncAnimationHeader = syncAnimationHeader;
_uiHooks.drawTimelineCanvas = drawTimelineCanvas;

export function closeKeyframeContextMenu() {
  if (dom.animKfMenu) {
    dom.animKfMenu.hidden = true;
    dom.animKfMenu.innerHTML = '';
  }
}

export function openKeyframeContextMenu({ x, y, hit, clip }) {
  const menu = dom.animKfMenu;
  const wrap = dom.animTlTrackWrap;
  if (!menu || !wrap) return;

  menu.innerHTML = '';

  if (hit && clip) {
    const props = hit.filter ? [hit.filter] : null;
    const title = document.createElement('div');
    title.className = 'anim-kf-menu-title';
    title.textContent = `${hit.filter ? hit.label : 'Keyframe'} · ${hit.time.toFixed(2)}s`;
    menu.appendChild(title);

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'anim-kf-menu-btn';
    copyBtn.textContent = 'Copiar keyframe';
    copyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      copyKeyframeFromTimeline(clip, hit.time, props);
      closeKeyframeContextMenu();
    });
    menu.appendChild(copyBtn);

    if (timeline.copiedKeyframe) {
      const pasteBtn = document.createElement('button');
      pasteBtn.type = 'button';
      pasteBtn.className = 'anim-kf-menu-btn';
      pasteBtn.textContent = `Pegar keyframe en ${hit.time.toFixed(2)}s`;
      pasteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        pasteKeyframeAtCurrentTime(null, hit.time);
        closeKeyframeContextMenu();
      });
      menu.appendChild(pasteBtn);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'anim-kf-menu-btn is-danger';
    delBtn.textContent = 'Eliminar keyframe';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      removeKeyframeAt(clip, hit.time, { properties: props });
      setStatus(`Keyframe eliminado en ${hit.time.toFixed(2)}s.`);
      closeKeyframeContextMenu();
    });
    menu.appendChild(delBtn);
  } else {
    if (!timeline.copiedKeyframe) {
      closeKeyframeContextMenu();
      setStatus('No hay ningún keyframe copiado para pegar. Mantén presionado un keyframe para copiarlo.', true);
      return;
    }
    const targetT = snapTimelineTime(timeline.currentTime);
    const title = document.createElement('div');
    title.className = 'anim-kf-menu-title';
    title.textContent = `Línea azul · ${targetT.toFixed(2)}s`;
    menu.appendChild(title);

    const pasteBtn = document.createElement('button');
    pasteBtn.type = 'button';
    pasteBtn.className = 'anim-kf-menu-btn';
    pasteBtn.textContent = `Pegar keyframe en ${targetT.toFixed(2)}s`;
    pasteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      pasteKeyframeAtCurrentTime(null, targetT);
      closeKeyframeContextMenu();
    });
    menu.appendChild(pasteBtn);
  }

  menu.hidden = false;
  const menuW = menu.offsetWidth || 176;
  const menuH = menu.offsetHeight || 72;
  const maxLeft = Math.max(6, wrap.clientWidth - menuW - 6);
  const left = Math.max(6, Math.min(maxLeft, x - menuW * 0.5));
  const rawTop = y - menuH - 8;
  const minTop = -(wrap.offsetTop + 140);
  const maxTop = Math.max(minTop, wrap.clientHeight - menuH - 4);
  menu.style.left = `${left}px`;
  menu.style.top = `${Math.max(minTop, Math.min(maxTop, rawTop))}px`;
}

export function closeTimelineSubpopovers(exceptId = null) {
  closeKeyframeContextMenu();
  if (dom.animCurvePopover && exceptId !== 'anim-curve-popover') dom.animCurvePopover.hidden = true;
  if (dom.animSettingsPopover && exceptId !== 'anim-settings-popover') dom.animSettingsPopover.hidden = true;
  if (dom.animManagerPopover && exceptId !== 'anim-manager-popover') {
    dom.animManagerPopover.hidden = true;
    dom.btnAnimMenu?.classList.remove('is-active');
    dom.btnAnimMenu?.setAttribute('aria-expanded', 'false');
  }
  dom.btnTlCurve?.classList.toggle('is-active', Boolean(dom.animCurvePopover && !dom.animCurvePopover.hidden));
  dom.btnTlMore?.classList.toggle('is-active', Boolean(dom.animSettingsPopover && !dom.animSettingsPopover.hidden));
}
