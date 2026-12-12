import { dom, setStatus } from '../dom.js';
import {
  describeOutlinerNodeForMyThings,
  describeTextureForMyThings,
  generateNodePreviewDataUrl,
  generateTexturePreviewDataUrl,
  listMyThings,
  renameMyThing,
  deleteMyThing,
  saveOutlinerNodeToMyThings,
  saveTextureToMyThings,
  spawnMyThingIntoScene,
  renderFallbackKindPreviewDataUrl,
  MY_THING_KIND_LABELS,
} from '../scene/myThings.js';
import { hydrateMyThingsFromDeviceFolder } from '../myThingsStorage.js';
import { closeAllPopovers } from './popovers.js';
import { prepareVirtualKeyboardInput } from './virtualKeyboard.js';
import {
  startFloatingDragGhost,
  updateFloatingDragGhost,
  endFloatingDragGhost,
} from './dragVisual.js';
import { renderPaintManagerList } from '../paintController.js';
import { syncSelectedUI } from './objectInspector.js';
import { ensureLazyPanel, registerLazyPanelBinder } from './lazyPanels.js';
import { renderObjectList } from './outliner.js';

let _bound = false;
let _pendingNode = null;
let _pendingPreviewUrl = null;
let _saveBusy = false;
let _editingCardId = null;

export function closeSaveMyThingModal() {
  _pendingNode = null;
  _pendingPreviewUrl = null;
  _saveBusy = false;
  if (dom.btnSaveMyThingConfirm) {
    dom.btnSaveMyThingConfirm.disabled = false;
    dom.btnSaveMyThingConfirm.textContent = 'Guardar en Mis Cosas';
  }
  if (dom.saveMyThingModal) {
    dom.saveMyThingModal.hidden = true;
  }
}

export async function openSaveMyThingModal(node) {
  if (!node) return false;
  if (!dom.saveMyThingModal) {
    await ensureLazyPanel('saveMyThingModal');
  }
  if (!dom.saveMyThingModal) return false;
  const info = describeOutlinerNodeForMyThings(node);
  _pendingNode = node;
  _pendingPreviewUrl = null;
  _saveBusy = false;

  if (dom.saveMyThingKind) {
    dom.saveMyThingKind.textContent = info.kindLabel || 'Objeto';
  }
  if (dom.saveMyThingSummary) {
    dom.saveMyThingSummary.textContent = info.summary || 'Elemento de escena';
  }
  if (dom.saveMyThingNameInput) {
    dom.saveMyThingNameInput.value = info.defaultName || 'Objeto';
  }
  if (dom.saveMyThingPreview) {
    const fallback = renderFallbackKindPreviewDataUrl(node, 160);
    if (fallback) dom.saveMyThingPreview.src = fallback;
  }
  if (dom.btnSaveMyThingConfirm) {
    dom.btnSaveMyThingConfirm.disabled = false;
    dom.btnSaveMyThingConfirm.textContent = 'Guardar en Mis Cosas';
  }

  dom.saveMyThingModal.hidden = false;

  const targetNode = node;
  void generateNodePreviewDataUrl(targetNode).then((previewUrl) => {
    if (_pendingNode !== targetNode || !previewUrl) return;
    _pendingPreviewUrl = previewUrl;
    if (dom.saveMyThingPreview) {
      dom.saveMyThingPreview.src = previewUrl;
    }
  });

  if (dom.saveMyThingNameInput && typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      dom.saveMyThingNameInput?.focus?.();
      dom.saveMyThingNameInput?.select?.();
    });
  }
  return true;
}

async function confirmSaveMyThingModal() {
  if (_saveBusy || !_pendingNode) return;
  _saveBusy = true;
  if (dom.btnSaveMyThingConfirm) {
    dom.btnSaveMyThingConfirm.disabled = true;
    dom.btnSaveMyThingConfirm.textContent = 'Guardando...';
  }
  try {
    const targetNode = _pendingNode;
    const desiredName = dom.saveMyThingNameInput?.value?.trim() || '';
    const saved = await saveOutlinerNodeToMyThings(targetNode, {
      name: desiredName,
      previewDataUrl: _pendingPreviewUrl,
    });
    closeSaveMyThingModal();
    await renderMyThingsList();
    if (saved) {
      setStatus(`"${saved.name}" guardado en Escena › Mis Cosas.`);
    } else {
      setStatus('No se pudo guardar el elemento en Mis Cosas.', true);
    }
  } catch (err) {
    closeSaveMyThingModal();
    setStatus(`Error al guardar en Mis Cosas: ${err?.message || err}`, true);
  }
}

export async function saveTextureDirectlyToMyThings(tex) {
  if (!tex || !tex.isTexture) return null;
  try {
    const meta = describeTextureForMyThings(tex);
    const previewUrl = await generateTexturePreviewDataUrl(tex);
    const saved = await saveTextureToMyThings(tex, {
      name: meta.defaultName,
      previewDataUrl: previewUrl,
    });
    await renderMyThingsList();
    if (saved) {
      setStatus(`Textura "${saved.name}" guardada en Escena › Mis Cosas.`);
    }
    return saved;
  } catch (err) {
    setStatus(`No se pudo guardar la textura en Escena: ${err?.message || err}`, true);
    return null;
  }
}

function beginDragFromMyThingCard(item, cardEl, pointerId, startX, startY) {
  if (!item || !cardEl) return;
  let dragging = false;
  let moved = false;
  const imgEl = cardEl.querySelector('.mything-thumb');

  const cleanup = () => {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true);
    cardEl.classList.remove('is-dragging');
    endFloatingDragGhost();
  };

  const startLift = (ev) => {
    if (dragging) return;
    dragging = true;
    cardEl.classList.add('is-dragging');
    startFloatingDragGhost({
      sourceEl: cardEl,
      clientX: ev.clientX,
      clientY: ev.clientY,
      label: item.name,
      subtitle: item.summary,
      kind: item.kind,
      previewCanvas: imgEl && imgEl.complete ? imgEl : null,
      allowSceneDrop: false,
      initialHint: 'Suelta en el visor para agregar',
    });
  };

  const onMove = (ev) => {
    if (pointerId != null && ev.pointerId !== pointerId) return;
    const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
    if (!dragging) {
      if (dist < 7) return;
      moved = true;
      startLift(ev);
    }
    if (ev.cancelable) ev.preventDefault();
    const hitEl = typeof document.elementFromPoint === 'function'
      ? document.elementFromPoint(ev.clientX, ev.clientY)
      : null;
    const overSceneMenu = Boolean(hitEl?.closest?.('#menu-scene'));
    updateFloatingDragGhost(ev.clientX, ev.clientY, {
      hintText: overSceneMenu ? 'Arrastra al visor 3D' : 'Suelta para agregar a la escena',
      hintTone: overSceneMenu ? '' : 'scene',
    });
  };

  const onUp = async (ev) => {
    if (pointerId != null && ev.pointerId !== pointerId) return;
    const wasDragging = dragging && moved;
    const hitEl = typeof document.elementFromPoint === 'function'
      ? document.elementFromPoint(ev.clientX, ev.clientY)
      : null;
    const overSceneMenu = Boolean(hitEl?.closest?.('#menu-scene'));
    cleanup();
    if (!wasDragging || overSceneMenu) return;
    closeAllPopovers();
    await spawnMyThingIntoScene(item, { recordHistory: true });
    renderObjectList();
    syncSelectedUI();
    renderPaintManagerList();
  };

  const onCancel = (ev) => {
    if (pointerId != null && ev.pointerId !== pointerId) return;
    cleanup();
  };

  window.addEventListener('pointermove', onMove, { passive: false, capture: true });
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onCancel, true);
}

export async function renderMyThingsList() {
  if (!dom.sceneMyThingsList) return;
  const items = await listMyThings();
  dom.sceneMyThingsList.innerHTML = '';

  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'mythings-empty';
    empty.textContent = 'Aún no tienes elementos guardados en Mis Cosas.';
    dom.sceneMyThingsList.appendChild(empty);
    return;
  }

  for (const item of items) {
    const card = document.createElement('div');
    card.className = 'mything-card';
    card.dataset.myThingId = item.id;

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'mything-thumb-wrap';
    thumbWrap.title = 'Toca para agregar a la escena o arrastra al visor';

    const thumb = document.createElement('img');
    thumb.className = 'mything-thumb';
    thumb.alt = item.name || 'Vista previa';
    thumb.src = item.previewDataUrl || renderFallbackKindPreviewDataUrl(item.kind || 'object', 160) || '';
    thumb.draggable = false;
    thumb.setAttribute?.('draggable', 'false');
    thumb.addEventListener('contextmenu', (e) => e.preventDefault());
    thumbWrap.addEventListener('contextmenu', (e) => e.preventDefault());

    const chip = document.createElement('span');
    chip.className = 'mything-kind-chip';
    chip.textContent = MY_THING_KIND_LABELS[item.kind] || 'Objeto';

    thumbWrap.append(thumb, chip);

    let dragStarted = false;
    thumbWrap.addEventListener('pointerdown', (e) => {
      if (e.button && e.button !== 0) return;
      dragStarted = false;
      const sx = e.clientX;
      const sy = e.clientY;
      const markMove = (mv) => {
        if (mv.pointerId === e.pointerId && Math.hypot(mv.clientX - sx, mv.clientY - sy) >= 7) {
          dragStarted = true;
          window.removeEventListener('pointermove', markMove, true);
        }
      };
      const clearWatch = () => {
        window.removeEventListener('pointermove', markMove, true);
        window.removeEventListener('pointerup', clearWatch, true);
      };
      window.addEventListener('pointermove', markMove, true);
      window.addEventListener('pointerup', clearWatch, true);
      beginDragFromMyThingCard(item, card, e.pointerId, sx, sy);
    });

    const addAction = async () => {
      closeAllPopovers();
      await spawnMyThingIntoScene(item, { recordHistory: true });
      renderObjectList();
      syncSelectedUI();
      renderPaintManagerList();
    };

    thumbWrap.addEventListener('click', () => {
      if (dragStarted) {
        dragStarted = false;
        return;
      }
      void addAction();
    });

    let nameEl;
    if (_editingCardId === item.id) {
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'object-rename-input';
      inp.value = item.name || '';
      prepareVirtualKeyboardInput(inp);
      let done = false;
      const commit = async (save) => {
        if (done) return;
        done = true;
        _editingCardId = null;
        if (save && inp.value.trim()) {
          await renameMyThing(item.id, inp.value.trim());
        }
        await renderMyThingsList();
      };
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); void commit(true); }
        else if (e.key === 'Escape') { e.preventDefault(); void commit(false); }
      });
      inp.addEventListener('blur', () => void commit(true));
      nameEl = inp;
      requestAnimationFrame(() => {
        inp.focus();
        inp.select();
      });
    } else {
      nameEl = document.createElement('div');
      nameEl.className = 'mything-name';
      nameEl.textContent = item.name || 'Elemento';
      nameEl.title = item.name || '';
    }

    const summaryEl = document.createElement('div');
    summaryEl.className = 'mything-summary';
    summaryEl.textContent = item.summary || (MY_THING_KIND_LABELS[item.kind] || 'Elemento');

    const actions = document.createElement('div');
    actions.className = 'mything-actions';

    const btnUse = document.createElement('button');
    btnUse.type = 'button';
    btnUse.className = 'action-btn is-accent';
    btnUse.textContent = item.kind === 'texture' ? 'Usar' : 'Agregar';
    btnUse.addEventListener('click', () => void addAction());

    const btnRen = document.createElement('button');
    btnRen.type = 'button';
    btnRen.className = 'mything-icon-btn';
    btnRen.title = 'Renombrar';
    btnRen.textContent = '✎';
    btnRen.addEventListener('click', () => {
      _editingCardId = item.id;
      void renderMyThingsList();
    });

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'mything-icon-btn is-danger';
    btnDel.title = 'Eliminar de Mis Cosas';
    btnDel.textContent = '×';
    btnDel.addEventListener('click', async () => {
      await deleteMyThing(item.id);
      await renderMyThingsList();
      setStatus(`"${item.name}" eliminado de Mis Cosas.`);
    });

    actions.append(btnUse, btnRen, btnDel);
    card.append(thumbWrap, nameEl, summaryEl, actions);
    dom.sceneMyThingsList.appendChild(card);
  }
}

let _saveModalBound = false;
function bindSaveMyThingModalDom() {
  if (_saveModalBound || !dom.saveMyThingModal) return;
  _saveModalBound = true;
  if (dom.saveMyThingNameInput) {
    prepareVirtualKeyboardInput(dom.saveMyThingNameInput);
    dom.saveMyThingNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void confirmSaveMyThingModal();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeSaveMyThingModal();
      }
    });
  }

  dom.saveMyThingPreview?.addEventListener('contextmenu', (e) => e.preventDefault());
  dom.btnSaveMyThingConfirm?.addEventListener('click', () => void confirmSaveMyThingModal());
  dom.btnSaveMyThingCancel?.addEventListener('click', () => closeSaveMyThingModal());
  dom.btnSaveMyThingX?.addEventListener('click', () => closeSaveMyThingModal());
  dom.saveMyThingModal?.addEventListener('click', (e) => {
    if (e.target === dom.saveMyThingModal) {
      closeSaveMyThingModal();
    }
  });
}

export function bindMyThingsUI() {
  if (_bound) return;
  _bound = true;

  registerLazyPanelBinder('saveMyThingModal', bindSaveMyThingModalDom);
  bindSaveMyThingModalDom();

  const refreshFromDeviceFolder = () => {
    void hydrateMyThingsFromDeviceFolder()
      .then((res) => {
        if (res?.imported > 0) return renderMyThingsList();
        return null;
      })
      .catch(() => {});
  };

  dom.btnNavScene?.addEventListener('click', refreshFromDeviceFolder);
  dom.sceneMyThingsTab?.addEventListener('click', refreshFromDeviceFolder);

  void hydrateMyThingsFromDeviceFolder()
    .catch(() => null)
    .finally(() => {
      void renderMyThingsList();
    });
}
