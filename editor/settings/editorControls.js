import { isMobilePhoneDevice } from '../../made3d.module.js';
import { navigateWithPreload } from '../ui/pageTransition.js';
import {
  readEditorLayoutMode,
  writeEditorLayoutMode,
} from '../ui/themePreferences.js';
import {
  LAYOUT_DOCK_POSITION_LABELS,
  ALL_LAYOUT_ITEM_IDS,
  readLayoutProfiles,
  setActiveLayoutProfile,
  createLayoutProfile,
  renameLayoutProfile,
  deleteLayoutProfile,
  resetAllLayoutProfiles,
  importLayoutProfileJson,
  serializeLayoutProfileJson,
  countLayoutCustomizations,
} from '../ui/layoutConfig.js';
import {
  readActiveEditorMode,
  writeActiveEditorMode,
  syncActiveEditorModeAcrossTabs,
  getEditorModeMeta,
} from '../ui/editorModePreferences.js';
import { saveOrDownloadBlob } from '../deviceStorage.js';
import { showToast, settingsRuntime } from './state.js';
import { markFilePickerOpen, setFileImportBusy } from '../ui/pwa.js';

export function initEditorSection() {
  const btnEnvStudio = document.getElementById('btn-editor-env-studio');
  const btnEnvBoxel = document.getElementById('btn-editor-env-boxel');
  const envStateLabel = document.getElementById('editor-env-state');
  const envHintEl = document.getElementById('editor-env-hint');
  const studioLayoutCard = document.getElementById('editor-studio-layout-card');
  const studioProfilesCard = document.getElementById('editor-studio-profiles-card');
  const boxelInfoCard = document.getElementById('editor-boxel-info-card');
  const btnBoxelOpen = document.getElementById('btn-editor-boxel-open');
  const btnBoxelProjects = document.getElementById('btn-editor-boxel-projects');
  const headerStudioBtn = document.getElementById('btn-settings-studio');

  const btnVertical = document.getElementById('btn-editor-layout-vertical');
  const btnHorizontal = document.getElementById('btn-editor-layout-horizontal');
  const stateLabel = document.getElementById('editor-layout-state');
  const hintEl = document.getElementById('editor-layout-hint');

  const profilesTitleEl = document.getElementById('editor-profiles-title');
  const profilesSubtitleEl = document.getElementById('editor-profiles-subtitle');
  const profilesGrid = document.getElementById('editor-profiles-grid');
  const btnNewProfile = document.getElementById('btn-editor-new-profile');
  const btnImportProfile = document.getElementById('btn-editor-import-profile');
  const btnResetAll = document.getElementById('btn-editor-reset-all');

  const nameModal = document.getElementById('editor-name-modal');
  const nameTitleEl = document.getElementById('editor-name-title');
  const nameDescEl = document.getElementById('editor-name-desc');
  const nameInputEl = document.getElementById('editor-name-input');
  const btnNameCancel = document.getElementById('btn-editor-name-cancel');
  const btnNameSave = document.getElementById('btn-editor-name-save');
  const btnNameSaveOpen = document.getElementById('btn-editor-name-save-open');

  const exportModal = document.getElementById('editor-export-modal');
  const exportTitleEl = document.getElementById('editor-export-title');
  const exportJsonEl = document.getElementById('editor-export-json');
  const btnExportClose = document.getElementById('btn-editor-export-close');
  const btnExportCopy = document.getElementById('btn-editor-export-copy');
  const btnExportDownload = document.getElementById('btn-editor-export-download');

  const importModal = document.getElementById('editor-import-modal');
  const importFileEl = document.getElementById('editor-import-file');
  const btnImportPick = document.getElementById('btn-editor-import-pick');
  const importFileNameEl = document.getElementById('editor-import-file-name');
  const importNameEl = document.getElementById('editor-import-name');
  const importJsonEl = document.getElementById('editor-import-json');
  const importErrorEl = document.getElementById('editor-import-error');
  const btnImportCancel = document.getElementById('btn-editor-import-cancel');
  const btnImportConfirm = document.getElementById('btn-editor-import-confirm');

  const confirmModal = document.getElementById('editor-confirm-modal');
  const confirmTitleEl = document.getElementById('editor-confirm-title');
  const confirmMsgEl = document.getElementById('editor-confirm-msg');
  const btnConfirmCancel = document.getElementById('btn-editor-confirm-cancel');
  const btnConfirmOk = document.getElementById('btn-editor-confirm-ok');

  let activeMode = (() => {
    const isPhone = isMobilePhoneDevice();
    try {
      const urlMode = new URLSearchParams(window.location.search).get('editorMode');
      if (urlMode === 'vertical' && isPhone) {
        writeEditorLayoutMode('vertical', true);
        return 'vertical';
      }
      if (urlMode === 'horizontal') {
        writeEditorLayoutMode('horizontal', isPhone);
        return 'horizontal';
      }
    } catch (_) {}
    return readEditorLayoutMode(isPhone);
  })();

  let activeEditorEnv = (() => {
    try {
      const urlEnv = new URLSearchParams(window.location.search).get('editor');
      if (urlEnv === 'boxel' || urlEnv === 'studio') {
        return writeActiveEditorMode(urlEnv);
      }
    } catch (_) {}
    return readActiveEditorMode();
  })();

  let _nameAction = null;
  let _exportProfile = null;
  let _confirmAction = null;

  const syncEditorEnvironmentUI = () => {
    activeEditorEnv = readActiveEditorMode();
    const isBoxel = activeEditorEnv === 'boxel';
    const meta = getEditorModeMeta(activeEditorEnv);

    if (btnEnvStudio) {
      btnEnvStudio.classList.toggle('is-active', !isBoxel);
      btnEnvStudio.setAttribute('aria-pressed', !isBoxel ? 'true' : 'false');
    }
    if (btnEnvBoxel) {
      btnEnvBoxel.classList.toggle('is-active', isBoxel);
      btnEnvBoxel.setAttribute('aria-pressed', isBoxel ? 'true' : 'false');
    }
    if (envStateLabel) {
      envStateLabel.textContent = meta.label;
    }
    if (envHintEl) {
      envHintEl.textContent = isBoxel
        ? 'Modo Boxel activo: Gestión mostrará tus modelos de vóxeles por separado y la carpeta del dispositivo usará boxel/ (.madeboxel).'
        : 'Made3D Studio activo: puedes personalizar controles horizontales/verticales y abrir escenas 3D estándar desde Gestión.';
    }
    if (studioLayoutCard) studioLayoutCard.hidden = isBoxel;
    if (studioProfilesCard) studioProfilesCard.hidden = isBoxel;
    if (boxelInfoCard) boxelInfoCard.hidden = !isBoxel;

    if (headerStudioBtn) {
      headerStudioBtn.setAttribute('href', meta.entryUrl);
      const labelSpan = headerStudioBtn.querySelector('span');
      if (labelSpan) labelSpan.textContent = meta.ctaLabel;
    }

    requestAnimationFrame(() => settingsRuntime.syncScrollbars());
  };

  function selectEditorEnvironment(nextEnv) {
    const resolved = writeActiveEditorMode(nextEnv);
    activeEditorEnv = resolved;
    syncEditorEnvironmentUI();
    showToast(
      resolved === 'boxel'
        ? 'Editor cambiado a Made Boxel (proyectos y carpeta boxel/ separados).'
        : 'Editor cambiado a Made3D Studio.'
    );
  }

  function openLayoutEditorForProfile(mode, profileId) {
    const isPhone = isMobilePhoneDevice();
    const targetMode = mode === 'vertical' && isPhone ? 'vertical' : 'horizontal';
    setActiveLayoutProfile(targetMode, profileId);
    writeEditorLayoutMode(targetMode, isPhone);

    const url = `./studio.html?layoutEditor=${targetMode}&profileId=${encodeURIComponent(profileId)}`;
    void navigateWithPreload(url, {
      targetKind: 'studio',
      message: `Abriendo editor (${targetMode === 'vertical' ? 'Vertical' : 'Horizontal'})...`,
      preloadMessage: 'Verificando orientación y preparando vista previa del estudio...',
      nextBootMessage: 'Abriendo editor de controles...',
    });
  }

  function closeAllEditorModals() {
    if (nameModal) nameModal.hidden = true;
    if (exportModal) exportModal.hidden = true;
    if (importModal) importModal.hidden = true;
    if (confirmModal) confirmModal.hidden = true;
    _nameAction = null;
    _exportProfile = null;
    _confirmAction = null;
  }

  function openNameModal({ mode, title, desc, initialValue, showSaveOpen, onSave }) {
    if (!nameModal) return;
    closeAllEditorModals();
    _nameAction = onSave;
    if (nameTitleEl) nameTitleEl.textContent = title;
    if (nameDescEl) nameDescEl.textContent = desc;
    if (btnNameSaveOpen) btnNameSaveOpen.hidden = !showSaveOpen;
    if (btnNameSave) {
      btnNameSave.classList.toggle('is-primary', !showSaveOpen);
      btnNameSave.textContent = mode === 'rename' ? 'Renombrar' : 'Solo guardar';
    }
    if (nameInputEl) {
      nameInputEl.value = initialValue || '';
    }
    nameModal.hidden = false;
    requestAnimationFrame(() => nameInputEl?.focus());
  }

  function openExportModal(profile) {
    if (!exportModal || !profile) return;
    closeAllEditorModals();
    _exportProfile = profile;
    if (exportTitleEl) exportTitleEl.textContent = `Exportar "${profile.name}"`;
    if (exportJsonEl) {
      exportJsonEl.value = serializeLayoutProfileJson({ ...profile, mode: activeMode });
    }
    exportModal.hidden = false;
  }

  function openImportModal() {
    if (!importModal) return;
    closeAllEditorModals();
    if (importFileEl) importFileEl.value = '';
    if (importFileNameEl) importFileNameEl.textContent = 'Ningún archivo elegido';
    if (importNameEl) importNameEl.value = '';
    if (importJsonEl) importJsonEl.value = '';
    if (importErrorEl) {
      importErrorEl.hidden = true;
      importErrorEl.textContent = '';
    }
    importModal.hidden = false;
  }

  function openConfirmModal({ title, message, confirmLabel = 'Confirmar', onConfirm }) {
    if (!confirmModal) return;
    closeAllEditorModals();
    _confirmAction = onConfirm;
    if (confirmTitleEl) confirmTitleEl.textContent = title;
    if (confirmMsgEl) confirmMsgEl.textContent = message;
    if (btnConfirmOk) btnConfirmOk.textContent = confirmLabel;
    confirmModal.hidden = false;
  }

  function buildChipElements(itemIds, config, { isDock = false } = {}) {
    const frag = document.createDocumentFragment();
    for (const id of itemIds) {
      const style = config.items?.[id];
      if (style?.hidden) continue;
      const chip = document.createElement('span');
      chip.className = 'ep-prev-chip';
      if (isDock) chip.classList.add('is-dock-item');
      if (
        id === 'btn-quick-save-project' ||
        id === 'dock-mode-translate' ||
        id === 'btn-nav-object'
      ) {
        chip.classList.add('is-accent');
      }
      if (style && style.scale !== 1) {
        const s = Math.max(0.75, Math.min(1.25, style.scale));
        chip.style.transform = `scale(${s.toFixed(2)})`;
      }
      if (style && style.opacity < 1) {
        chip.style.opacity = String(Math.max(0.35, style.opacity));
      }
      frag.appendChild(chip);
    }
    return frag;
  }

  function buildProfilePreviewNode(profile, mode) {
    const cfg = profile.config;
    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'ep-preview-btn';
    previewBtn.title = `Abrir editor visual para "${profile.name}"`;
    previewBtn.setAttribute('aria-label', `Editar "${profile.name}"`);

    const stage = document.createElement('div');
    stage.className = `ep-preview${mode === 'vertical' ? ' is-vertical' : ''}`;

    const grid = document.createElement('div');
    grid.className = 'ep-prev-grid';

    const cube = document.createElement('div');
    cube.className = 'ep-prev-cube';

    const topbar = document.createElement('div');
    topbar.className = 'ep-prev-topbar';

    const leftBar = document.createElement('div');
    leftBar.className = 'ep-prev-bar-left';
    const leftChips = buildChipElements(cfg.containers['topbar-left'] || [], cfg);
    leftBar.appendChild(leftChips);
    if (!leftBar.childElementCount) leftBar.classList.add('is-empty');

    const rightBar = document.createElement('div');
    rightBar.className = 'ep-prev-bar-right';
    const rightChips = buildChipElements(cfg.containers['topbar-right'] || [], cfg);
    rightBar.appendChild(rightChips);
    if (!rightBar.childElementCount) rightBar.classList.add('is-empty');

    topbar.append(leftBar, rightBar);

    const dock = document.createElement('div');
    dock.className = 'ep-prev-dock';
    dock.dataset.dockPos = cfg.gizmoDockPosition || 'bottom-center';
    const dockChips = buildChipElements(cfg.containers['bottom-dock'] || [], cfg, { isDock: true });
    dock.appendChild(dockChips);

    const undoBar = document.createElement('div');
    undoBar.className = 'ep-prev-undo';
    const undoChips = buildChipElements(cfg.containers['undo-redo-bar'] || [], cfg, {
      isDock: mode === 'horizontal',
    });
    undoBar.appendChild(undoChips);

    const modeBadge = document.createElement('span');
    modeBadge.className = 'ep-preview-badge';
    modeBadge.textContent = mode === 'vertical' ? '9:16' : '16:9';

    if (mode === 'horizontal' && undoBar.childElementCount > 0) {
      if (dock.childElementCount > 0) {
        const sep = document.createElement('span');
        sep.className = 'ep-prev-sep';
        dock.appendChild(sep);
      }
      while (undoBar.firstChild) {
        dock.appendChild(undoBar.firstChild);
      }
    }

    stage.append(grid, cube, topbar, dock);
    if (undoBar.childElementCount > 0) {
      stage.appendChild(undoBar);
    }
    stage.appendChild(modeBadge);

    previewBtn.appendChild(stage);
    previewBtn.addEventListener('click', () => openLayoutEditorForProfile(mode, profile.id));
    return previewBtn;
  }

  function formatProfileSummary(config) {
    const dockLabel = LAYOUT_DOCK_POSITION_LABELS[config.gizmoDockPosition] || 'Abajo · Centro';
    const hiddenCount = ALL_LAYOUT_ITEM_IDS.filter((id) => config.items?.[id]?.hidden).length;
    const customCount = countLayoutCustomizations(config);
    const parts = [`Gizmo: ${dockLabel}`];
    if (hiddenCount > 0) parts.push(`${hiddenCount} oculto${hiddenCount === 1 ? '' : 's'}`);
    if (customCount === 0) parts.push('Sin cambios');
    else parts.push(`${customCount} ajuste${customCount === 1 ? '' : 's'}`);
    return parts.join(' · ');
  }

  function renderProfilesGrid() {
    if (!profilesGrid) return;
    const store = readLayoutProfiles(activeMode);
    profilesGrid.innerHTML = '';

    for (const profile of store.profiles) {
      const isActive = profile.id === store.activeProfileId;
      const card = document.createElement('article');
      card.className = `editor-profile-card${isActive ? ' is-active' : ''}`;
      card.setAttribute('role', 'listitem');

      const preview = buildProfilePreviewNode(profile, activeMode);

      const head = document.createElement('div');
      head.className = 'ep-card-head';

      const titles = document.createElement('div');
      titles.className = 'ep-card-titles';
      const titleEl = document.createElement('h3');
      titleEl.className = 'ep-card-name';
      titleEl.textContent = profile.name;
      const metaEl = document.createElement('span');
      metaEl.className = 'ep-card-meta';
      metaEl.textContent = formatProfileSummary(profile.config);
      titles.append(titleEl, metaEl);
      head.appendChild(titles);

      if (isActive) {
        const badge = document.createElement('span');
        badge.className = 'ep-card-badge';
        badge.textContent = 'Activo';
        head.appendChild(badge);
      } else {
        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.className = 'hub-btn is-sm';
        useBtn.textContent = 'Usar';
        useBtn.addEventListener('click', () => {
          setActiveLayoutProfile(activeMode, profile.id);
          renderProfilesGrid();
          showToast(`Control activo: ${profile.name}`);
        });
        head.appendChild(useBtn);
      }

      const actions = document.createElement('div');
      actions.className = 'ep-card-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'hub-btn is-sm is-primary';
      editBtn.textContent = 'Editar';
      editBtn.addEventListener('click', () => openLayoutEditorForProfile(activeMode, profile.id));

      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'hub-btn is-sm';
      renameBtn.textContent = 'Renombrar';
      renameBtn.addEventListener('click', () => {
        openNameModal({
          mode: 'rename',
          title: 'Renombrar control',
          desc: `Escribe el nuevo nombre para "${profile.name}".`,
          initialValue: profile.name,
          showSaveOpen: false,
          onSave: (newName) => {
            renameLayoutProfile(activeMode, profile.id, newName);
            renderProfilesGrid();
            showToast(`Renombrado a "${newName}".`);
          },
        });
      });

      const exportBtn = document.createElement('button');
      exportBtn.type = 'button';
      exportBtn.className = 'hub-btn is-sm';
      exportBtn.textContent = 'Exportar';
      exportBtn.addEventListener('click', () => openExportModal(profile));

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'hub-btn is-sm is-danger';
      deleteBtn.textContent = store.profiles.length <= 1 ? 'Restablecer' : 'Borrar';
      deleteBtn.addEventListener('click', () => {
        const isLast = store.profiles.length <= 1;
        openConfirmModal({
          title: isLast ? 'Restablecer control único' : 'Borrar control personalizado',
          message: isLast
            ? `¿Restablecer "${profile.name}" a los valores de fábrica?`
            : `¿Seguro que quieres borrar "${profile.name}"? Esta acción no se puede deshacer.`,
          confirmLabel: isLast ? 'Restablecer' : 'Borrar',
          onConfirm: () => {
            deleteLayoutProfile(activeMode, profile.id);
            renderProfilesGrid();
            showToast(isLast ? 'Control restablecido.' : `Control "${profile.name}" borrado.`);
          },
        });
      });

      actions.append(editBtn, renameBtn, exportBtn, deleteBtn);
      card.append(preview, head, actions);
      profilesGrid.appendChild(card);
    }

    requestAnimationFrame(() => settingsRuntime.syncScrollbars());
  }

  const syncEditorLayoutUI = () => {
    const isPhone = isMobilePhoneDevice();
    if (!isPhone) {
      activeMode = 'horizontal';
    }

    if (btnHorizontal) {
      btnHorizontal.disabled = false;
      const active = !isPhone || activeMode === 'horizontal';
      btnHorizontal.classList.toggle('is-active', active);
      btnHorizontal.setAttribute('aria-pressed', active ? 'true' : 'false');
      btnHorizontal.title = 'Ver y editar controles personalizados del modo horizontal';
    }

    if (btnVertical) {
      btnVertical.disabled = !isPhone;
      const active = isPhone && activeMode === 'vertical';
      btnVertical.classList.toggle('is-active', active);
      btnVertical.setAttribute('aria-pressed', active ? 'true' : 'false');
      btnVertical.title = isPhone
        ? 'Ver y editar controles personalizados del modo vertical'
        : 'Solo disponible en teléfonos móviles';
    }

    if (stateLabel) {
      stateLabel.textContent = !isPhone
        ? 'Horizontal (Laptop)'
        : activeMode === 'vertical'
          ? 'Vertical (Móvil)'
          : 'Horizontal (Móvil)';
    }

    if (hintEl) {
      hintEl.textContent = isPhone
        ? 'Teléfono detectado: Horizontal y Vertical tienen sus propios controles guardados. Selecciona un modo para ver sus tarjetas o toca Editar en cualquiera.'
        : 'Tu laptop usa pantalla apaisada, así que toma la configuración Horizontal (el modo vertical es exclusivo para teléfonos). Administra tus diseños de controles abajo o crea uno nuevo.';
    }

    if (profilesTitleEl) {
      profilesTitleEl.textContent =
        activeMode === 'vertical'
          ? 'Controles personalizados · Modo vertical'
          : 'Controles personalizados · Modo horizontal';
    }
    if (profilesSubtitleEl) {
      profilesSubtitleEl.textContent =
        activeMode === 'vertical'
          ? 'Diseños guardados para pantallas verticales de teléfono.'
          : 'Diseños guardados para laptop y móvil en horizontal.';
    }

    renderProfilesGrid();
  };

  function selectEditorMode(nextMode) {
    const isPhone = isMobilePhoneDevice();
    const resolved = nextMode === 'vertical' && isPhone ? 'vertical' : 'horizontal';
    activeMode = resolved;
    writeEditorLayoutMode(resolved, isPhone);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('editorMode', resolved);
      window.history.replaceState({}, '', url.toString());
    } catch (_) {}
    syncEditorLayoutUI();
  }

  btnEnvStudio?.addEventListener('click', () => selectEditorEnvironment('studio'));
  btnEnvBoxel?.addEventListener('click', () => selectEditorEnvironment('boxel'));
  btnBoxelOpen?.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    writeActiveEditorMode('boxel');
    void navigateWithPreload('./boxel.html', {
      targetKind: 'boxel',
      message: 'Abriendo Made Boxel...',
      preloadMessage: 'Verificando orientación y cargando editor Boxel...',
      nextBootMessage: 'Abriendo Made Boxel...',
    });
  });
  btnBoxelProjects?.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    writeActiveEditorMode('boxel');
    void navigateWithPreload('./index.html', {
      targetKind: 'projects',
      message: 'Abriendo proyectos Boxel...',
      preloadMessage: 'Verificando orientación y cargando proyectos...',
      nextBootMessage: 'Abriendo gestor de proyectos...',
    });
  });

  btnVertical?.addEventListener('click', () => {
    if (!isMobilePhoneDevice()) {
      syncEditorLayoutUI();
      return;
    }
    selectEditorMode('vertical');
  });

  btnHorizontal?.addEventListener('click', () => {
    selectEditorMode('horizontal');
  });

  btnNewProfile?.addEventListener('click', () => {
    const store = readLayoutProfiles(activeMode);
    const defaultName = `Mi diseño ${store.profiles.length + 1}`;
    openNameModal({
      mode: 'create',
      title: `Nuevo control (${activeMode === 'vertical' ? 'Vertical' : 'Horizontal'})`,
      desc: 'Se creará a partir de la distribución base para que puedas mover, escalar u ocultar cada botón.',
      initialValue: defaultName,
      showSaveOpen: true,
      onSave: (name, openAfter) => {
        const res = createLayoutProfile(activeMode, { name, activate: true });
        renderProfilesGrid();
        if (openAfter && res.profile) {
          openLayoutEditorForProfile(activeMode, res.profile.id);
        } else {
          showToast(`Control "${res.profile?.name || name}" creado.`);
        }
      },
    });
  });

  btnImportProfile?.addEventListener('click', openImportModal);

  btnResetAll?.addEventListener('click', () => {
    const modeLabel = activeMode === 'vertical' ? 'Modo vertical' : 'Modo horizontal';
    openConfirmModal({
      title: `Restablecer todo (${modeLabel})`,
      message: `¿Seguro que quieres borrar todos los controles personalizados de ${modeLabel} y volver al diseño "Predeterminado"?`,
      confirmLabel: 'Restablecer todo',
      onConfirm: () => {
        resetAllLayoutProfiles(activeMode);
        renderProfilesGrid();
        showToast(`Controles de ${modeLabel} restablecidos.`);
      },
    });
  });

  btnNameCancel?.addEventListener('click', closeAllEditorModals);
  btnNameSave?.addEventListener('click', () => {
    const val = String(nameInputEl?.value || '').trim();
    if (!val) {
      showToast('Escribe un nombre para continuar.', true);
      return;
    }
    const cb = _nameAction;
    closeAllEditorModals();
    cb?.(val, false);
  });
  btnNameSaveOpen?.addEventListener('click', () => {
    const val = String(nameInputEl?.value || '').trim();
    if (!val) {
      showToast('Escribe un nombre para continuar.', true);
      return;
    }
    const cb = _nameAction;
    closeAllEditorModals();
    cb?.(val, true);
  });

  btnExportClose?.addEventListener('click', closeAllEditorModals);
  btnExportCopy?.addEventListener('click', async () => {
    const text = exportJsonEl?.value || '';
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        showToast('JSON copiado al portapapeles.');
        return;
      }
    } catch (_) {}
    try {
      exportJsonEl.select();
      document.execCommand('copy');
      showToast('JSON copiado.');
    } catch (_) {
      showToast('Selecciona el texto y cópialo manualmente.', true);
    }
  });
  btnExportDownload?.addEventListener('click', () => {
    if (!_exportProfile || !exportJsonEl?.value) return;
    const slug =
      String(_exportProfile.name || 'controles')
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'controles';
    const blob = new Blob([exportJsonEl.value], { type: 'application/json' });
    const filename = `made3d-${activeMode}-${slug}.json`;
    void saveOrDownloadBlob(blob, filename, {
      subfolder: 'controles',
      requestPermission: true,
      onSavedToFolder: (res) => {
        showToast(`Guardado en carpeta (${res.path}).`);
      },
      onFallbackDownload: () => {
        showToast('Archivo .json descargado.');
      },
    });
  });

  btnImportCancel?.addEventListener('click', closeAllEditorModals);
  btnImportPick?.addEventListener('click', () => {
    markFilePickerOpen();
    importFileEl?.click();
  });
  importFileEl?.addEventListener('change', async () => {
    const file = importFileEl.files?.[0];
    if (!file) return;
    setFileImportBusy(true);
    if (importFileNameEl) importFileNameEl.textContent = file.name;
    try {
      const text = await file.text();
      if (importJsonEl) importJsonEl.value = text;
      if (importErrorEl) importErrorEl.hidden = true;
    } catch (_) {
      if (importErrorEl) {
        importErrorEl.textContent = 'No se pudo leer el archivo seleccionado.';
        importErrorEl.hidden = false;
      }
    } finally {
      setFileImportBusy(false);
      importFileEl.value = '';
    }
  });
  btnImportConfirm?.addEventListener('click', () => {
    const jsonText = importJsonEl?.value || '';
    const customName = importNameEl?.value || '';
    const res = importLayoutProfileJson(activeMode, jsonText, { name: customName, activate: true });
    if (!res.ok) {
      if (importErrorEl) {
        importErrorEl.textContent = res.error || 'JSON inválido.';
        importErrorEl.hidden = false;
      }
      return;
    }
    closeAllEditorModals();
    renderProfilesGrid();
    showToast(`Control "${res.profile.name}" importado.`);
  });

  btnConfirmCancel?.addEventListener('click', closeAllEditorModals);
  btnConfirmOk?.addEventListener('click', () => {
    const cb = _confirmAction;
    closeAllEditorModals();
    cb?.();
  });

  [nameModal, exportModal, importModal, confirmModal].forEach((modalEl) => {
    modalEl?.addEventListener('click', (e) => {
      if (e.target === modalEl) closeAllEditorModals();
    });
  });

  window.addEventListener('resize', syncEditorLayoutUI);
  window.addEventListener('orientationchange', syncEditorLayoutUI);
  if (typeof window.matchMedia === 'function') {
    window.matchMedia('(pointer: coarse)').addEventListener?.('change', syncEditorLayoutUI);
  }

  syncActiveEditorModeAcrossTabs(() => {
    syncEditorEnvironmentUI();
  });

  settingsRuntime.syncEditorLayout = () => {
    syncEditorEnvironmentUI();
    syncEditorLayoutUI();
  };
  settingsRuntime.syncActiveEditorEnv = syncEditorEnvironmentUI;
  syncEditorEnvironmentUI();
  syncEditorLayoutUI();
}
