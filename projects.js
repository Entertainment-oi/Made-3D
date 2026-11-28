import {
  listProjects,
  getProject,
  saveProject,
  createProject,
  renameProject,
  duplicateProject,
  deleteProject,
  getActiveProjectId,
  setActiveProjectId,
  generateProjectId,
  formatBytes,
  formatRelativeTime,
} from './editor/projectStorage.js';
import {
  createBlankProjectSceneData,
  renderThumbnailFromSceneData,
  buildProjectFromModelFiles,
  exportProjectToGlbBlob,
  exportProjectToGltfBlob,
  ensureJsonSerializableSceneData,
} from './editor/projectSerializer.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const ui = {
  grid: document.getElementById('projects-grid'),
  empty: document.getElementById('hub-empty'),
  emptyTitle: document.getElementById('hub-empty-title'),
  emptyDesc: document.getElementById('hub-empty-desc'),
  stats: document.getElementById('hub-stats'),
  search: document.getElementById('project-search'),
  sort: document.getElementById('project-sort'),
  btnNew: document.getElementById('btn-new-project'),
  btnImport: document.getElementById('btn-import-files'),
  btnEmptyNew: document.getElementById('btn-empty-new'),
  btnEmptyImport: document.getElementById('btn-empty-import'),
  btnBackStudio: document.getElementById('btn-back-studio'),
  importInput: document.getElementById('project-import-input'),
  dropOverlay: document.getElementById('drop-overlay'),
  toast: document.getElementById('hub-toast'),

  modalNew: document.getElementById('modal-new-project'),
  formNew: document.getElementById('form-new-project'),
  newName: document.getElementById('new-project-name'),
  templateGrid: document.getElementById('template-grid'),
  newOpenNow: document.getElementById('new-project-open-now'),

  modalRename: document.getElementById('modal-rename-project'),
  formRename: document.getElementById('form-rename-project'),
  renameInput: document.getElementById('rename-project-input'),

  modalExport: document.getElementById('modal-export-project'),
  exportSubtitle: document.getElementById('export-project-subtitle'),
  btnExportMade3d: document.getElementById('btn-export-made3d'),
  btnExportGlb: document.getElementById('btn-export-glb'),
  btnExportGltf: document.getElementById('btn-export-gltf'),

  modalDelete: document.getElementById('modal-delete-project'),
  deleteThumb: document.getElementById('delete-preview-thumb'),
  deleteName: document.getElementById('delete-preview-name'),
  deleteMeta: document.getElementById('delete-preview-meta'),
  btnConfirmDelete: document.getElementById('btn-confirm-delete'),
};

const state = {
  projects: [],
  activeId: getActiveProjectId(),
  searchQuery: '',
  sortBy: 'recent',
  selectedTemplate: 'cube',
  targetProjectId: null,
  toastTimer: 0,
  busy: false,
};

function createSvgIcon(paths, viewBox = '0 0 24 24') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const def of paths) {
    const el = document.createElementNS(SVG_NS, def.tag);
    for (const [k, v] of Object.entries(def.attrs)) {
      el.setAttribute(k, v);
    }
    svg.appendChild(el);
  }
  return svg;
}

function showToast(message, isError = false, duration = 3200) {
  if (!ui.toast) return;
  if (state.toastTimer) clearTimeout(state.toastTimer);
  ui.toast.textContent = message;
  ui.toast.classList.toggle('is-error', Boolean(isError));
  ui.toast.hidden = false;
  if (duration > 0) {
    state.toastTimer = setTimeout(() => {
      ui.toast.hidden = true;
      state.toastTimer = 0;
    }, duration);
  }
}

function openModal(modalEl) {
  if (!modalEl) return;
  modalEl.hidden = false;
}

function closeModal(modalEl) {
  if (!modalEl) return;
  modalEl.hidden = true;
}

function closeAllModals() {
  closeModal(ui.modalNew);
  closeModal(ui.modalRename);
  closeModal(ui.modalExport);
  closeModal(ui.modalDelete);
  state.targetProjectId = null;
}

function openProjectInStudio(id) {
  if (!id) return;
  setActiveProjectId(id);
  window.location.href = `./index.html?project=${encodeURIComponent(id)}`;
}

function sanitizeFileName(name, fallback = 'proyecto') {
  const cleaned = String(name || fallback)
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_');
  return cleaned || fallback;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function getFilteredAndSortedProjects() {
  const q = state.searchQuery.trim().toLowerCase();
  let list = state.projects.slice();
  if (q) {
    list = list.filter((p) => (p.name || '').toLowerCase().includes(q));
  }
  if (state.sortBy === 'name') {
    list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'es', { sensitivity: 'base' }));
  } else if (state.sortBy === 'size') {
    list.sort((a, b) => (b.sizeBytes || 0) - (a.sizeBytes || 0));
  } else {
    list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }
  return list;
}

function syncBackToStudioLink() {
  if (!ui.btnBackStudio) return;
  const activeExists = state.activeId && state.projects.some((p) => p.id === state.activeId);
  if (activeExists) {
    ui.btnBackStudio.href = `./index.html?project=${encodeURIComponent(state.activeId)}`;
  } else if (state.projects.length > 0) {
    ui.btnBackStudio.href = `./index.html?project=${encodeURIComponent(state.projects[0].id)}`;
  } else {
    ui.btnBackStudio.href = './index.html?new=1';
  }
}

function renderStats() {
  if (!ui.stats) return;
  const total = state.projects.length;
  let totalBytes = 0;
  for (const p of state.projects) totalBytes += Number(p.sizeBytes) || 0;
  const label = total === 1 ? '1 proyecto' : `${total} proyectos`;
  ui.stats.textContent = `${label} · ${formatBytes(totalBytes)}`;
}

function buildCardMetaText(p) {
  const objCount = Math.max(0, Number(p.objectCount) || 0);
  const clipCount = Math.max(0, Number(p.clipCount) || 0);
  const parts = [`${objCount} ${objCount === 1 ? 'obj' : 'objs'}`];
  if (clipCount > 0) {
    parts.push(`${clipCount} ${clipCount === 1 ? 'anim' : 'anims'}`);
  }
  parts.push(formatRelativeTime(p.updatedAt));
  parts.push(formatBytes(p.sizeBytes || 0));
  return parts.join(' · ');
}

function createProjectCard(project) {
  const isActive = project.id === state.activeId;

  const card = document.createElement('article');
  card.className = `project-card${isActive ? ' is-active-project' : ''}`;
  card.dataset.projectId = project.id;

  // Miniatura ("lo último que viste")
  const thumbBtn = document.createElement('button');
  thumbBtn.type = 'button';
  thumbBtn.className = 'project-thumb-btn';
  thumbBtn.title = `Abrir "${project.name}" en el estudio`;
  thumbBtn.addEventListener('click', () => openProjectInStudio(project.id));

  if (project.thumbnail) {
    const img = document.createElement('img');
    img.className = 'project-thumb-img';
    img.src = project.thumbnail;
    img.alt = project.name || 'Vista previa del proyecto';
    img.loading = 'lazy';
    thumbBtn.appendChild(img);
  } else {
    const ph = document.createElement('div');
    ph.className = 'project-thumb-placeholder';
    ph.appendChild(
      createSvgIcon([
        { tag: 'path', attrs: { d: 'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z' } },
        { tag: 'polyline', attrs: { points: '3.27 6.96 12 12.01 20.73 6.96' } },
        { tag: 'line', attrs: { x1: '12', y1: '22.08', x2: '12', y2: '12' } },
      ])
    );
    const span = document.createElement('span');
    span.textContent = 'Sin vista previa';
    ph.appendChild(span);
    thumbBtn.appendChild(ph);
  }

  if (isActive) {
    const tag = document.createElement('span');
    tag.className = 'project-active-tag';
    tag.textContent = 'Último abierto';
    thumbBtn.appendChild(tag);
  }

  const hover = document.createElement('div');
  hover.className = 'project-thumb-hover';
  const openTag = document.createElement('span');
  openTag.className = 'project-thumb-open-tag';
  openTag.textContent = 'Abrir en estudio';
  hover.appendChild(openTag);
  thumbBtn.appendChild(hover);

  // Cuerpo
  const body = document.createElement('div');
  body.className = 'project-body';

  const titleRow = document.createElement('div');
  titleRow.className = 'project-title-row';

  const nameEl = document.createElement('h3');
  nameEl.className = 'project-name';
  nameEl.textContent = project.name || 'Proyecto sin título';
  nameEl.title = project.name || 'Proyecto sin título';
  titleRow.appendChild(nameEl);

  const metaEl = document.createElement('div');
  metaEl.className = 'project-meta';
  metaEl.textContent = buildCardMetaText(project);

  body.appendChild(titleRow);
  body.appendChild(metaEl);

  // Acciones
  const actions = document.createElement('div');
  actions.className = 'project-actions';

  const btnOpen = document.createElement('button');
  btnOpen.type = 'button';
  btnOpen.className = 'card-open-btn';
  btnOpen.textContent = 'Abrir';
  btnOpen.addEventListener('click', () => openProjectInStudio(project.id));

  const btnRename = document.createElement('button');
  btnRename.type = 'button';
  btnRename.className = 'card-icon-btn';
  btnRename.title = 'Renombrar proyecto';
  btnRename.setAttribute('aria-label', `Renombrar ${project.name}`);
  btnRename.appendChild(
    createSvgIcon([
      { tag: 'path', attrs: { d: 'M12 20h9' } },
      { tag: 'path', attrs: { d: 'M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z' } },
    ])
  );
  btnRename.addEventListener('click', () => openRenameModal(project));

  const btnDuplicate = document.createElement('button');
  btnDuplicate.type = 'button';
  btnDuplicate.className = 'card-icon-btn';
  btnDuplicate.title = 'Duplicar proyecto';
  btnDuplicate.setAttribute('aria-label', `Duplicar ${project.name}`);
  btnDuplicate.appendChild(
    createSvgIcon([
      { tag: 'rect', attrs: { x: '9', y: '9', width: '13', height: '13', rx: '2', ry: '2' } },
      { tag: 'path', attrs: { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' } },
    ])
  );
  btnDuplicate.addEventListener('click', () => void handleDuplicateProject(project.id));

  const btnExport = document.createElement('button');
  btnExport.type = 'button';
  btnExport.className = 'card-icon-btn';
  btnExport.title = 'Exportar proyecto (.made3d / .glb / .gltf)';
  btnExport.setAttribute('aria-label', `Exportar ${project.name}`);
  btnExport.appendChild(
    createSvgIcon([
      { tag: 'path', attrs: { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' } },
      { tag: 'polyline', attrs: { points: '7 10 12 15 17 10' } },
      { tag: 'line', attrs: { x1: '12', y1: '15', x2: '12', y2: '3' } },
    ])
  );
  btnExport.addEventListener('click', () => openExportModal(project));

  const btnDelete = document.createElement('button');
  btnDelete.type = 'button';
  btnDelete.className = 'card-icon-btn is-danger';
  btnDelete.title = 'Eliminar proyecto';
  btnDelete.setAttribute('aria-label', `Eliminar ${project.name}`);
  btnDelete.appendChild(
    createSvgIcon([
      { tag: 'polyline', attrs: { points: '3 6 5 6 21 6' } },
      { tag: 'path', attrs: { d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' } },
      { tag: 'line', attrs: { x1: '10', y1: '11', x2: '10', y2: '17' } },
      { tag: 'line', attrs: { x1: '14', y1: '11', x2: '14', y2: '17' } },
    ])
  );
  btnDelete.addEventListener('click', () => openDeleteModal(project));

  actions.appendChild(btnOpen);
  actions.appendChild(btnRename);
  actions.appendChild(btnDuplicate);
  actions.appendChild(btnExport);
  actions.appendChild(btnDelete);

  card.appendChild(thumbBtn);
  card.appendChild(body);
  card.appendChild(actions);
  return card;
}

function renderProjects() {
  state.activeId = getActiveProjectId();
  renderStats();
  syncBackToStudioLink();

  const items = getFilteredAndSortedProjects();
  ui.grid.innerHTML = '';

  if (items.length === 0) {
    ui.empty.hidden = false;
    const isFiltering = state.searchQuery.trim().length > 0 && state.projects.length > 0;
    ui.emptyTitle.textContent = isFiltering ? 'Sin coincidencias' : 'No hay proyectos guardados';
    ui.emptyDesc.textContent = isFiltering
      ? `No se encontró ningún proyecto con "${state.searchQuery.trim()}".`
      : 'Crea un proyecto nuevo o importa un modelo (.glb, .gltf, .obj, .zip) o proyecto (.made3d) para empezar.';
    return;
  }

  ui.empty.hidden = true;
  const frag = document.createDocumentFragment();
  for (const p of items) {
    frag.appendChild(createProjectCard(p));
  }
  ui.grid.appendChild(frag);
}

async function refreshProjects() {
  try {
    state.projects = await listProjects();
    renderProjects();
  } catch (err) {
    showToast(`Error al cargar proyectos: ${err?.message || err}`, true);
  }
}

// ───────── Nuevo proyecto ─────────
function openNewProjectModal() {
  if (ui.newName) ui.newName.value = '';
  state.selectedTemplate = 'cube';
  if (ui.templateGrid) {
    for (const btn of ui.templateGrid.querySelectorAll('.template-option')) {
      btn.classList.toggle('is-active', btn.dataset.template === 'cube');
    }
  }
  openModal(ui.modalNew);
  setTimeout(() => ui.newName?.focus(), 30);
}

async function handleCreateNewProject(e) {
  e.preventDefault();
  if (state.busy) return;
  state.busy = true;
  try {
    const customName = ui.newName?.value.trim() || '';
    const template = state.selectedTemplate || 'cube';
    const openNow = ui.newOpenNow ? ui.newOpenNow.checked : true;

    const sceneData = createBlankProjectSceneData(template);
    const objectCount = (sceneData.nodes || []).length;
    const thumbnail = await renderThumbnailFromSceneData(sceneData);

    const created = await createProject({
      name: customName,
      template,
      thumbnail,
      sceneData,
      objectCount,
      clipCount: 0,
    });

    closeAllModals();
    if (openNow) {
      openProjectInStudio(created.id);
      return;
    }

    await refreshProjects();
    showToast(`Proyecto "${created.name}" creado`);
  } catch (err) {
    showToast(`No se pudo crear el proyecto: ${err?.message || err}`, true);
  } finally {
    state.busy = false;
  }
}

// ───────── Renombrar ─────────
function openRenameModal(project) {
  state.targetProjectId = project.id;
  if (ui.renameInput) {
    ui.renameInput.value = project.name || '';
  }
  openModal(ui.modalRename);
  setTimeout(() => {
    ui.renameInput?.focus();
    ui.renameInput?.select();
  }, 30);
}

async function handleRenameSubmit(e) {
  e.preventDefault();
  if (!state.targetProjectId || state.busy) return;
  const nextName = ui.renameInput?.value.trim() || '';
  if (!nextName) return;

  state.busy = true;
  try {
    const updated = await renameProject(state.targetProjectId, nextName);
    closeAllModals();
    await refreshProjects();
    showToast(`Renombrado a "${updated.name}"`);
  } catch (err) {
    showToast(`No se pudo renombrar: ${err?.message || err}`, true);
  } finally {
    state.busy = false;
  }
}

// ───────── Duplicar ─────────
async function handleDuplicateProject(id) {
  if (state.busy) return;
  state.busy = true;
  try {
    const copy = await duplicateProject(id);
    await refreshProjects();
    showToast(`Proyecto duplicado: "${copy.name}"`);
  } catch (err) {
    showToast(`No se pudo duplicar: ${err?.message || err}`, true);
  } finally {
    state.busy = false;
  }
}

// ───────── Exportar ─────────
function openExportModal(project) {
  state.targetProjectId = project.id;
  if (ui.exportSubtitle) {
    ui.exportSubtitle.textContent = `Proyecto: ${project.name}`;
  }
  openModal(ui.modalExport);
}

async function handleExportMade3d() {
  if (!state.targetProjectId) return;
  try {
    const record = await getProject(state.targetProjectId);
    if (!record) throw new Error('Proyecto no encontrado.');
    const payload = {
      format: 'made3d-project',
      version: 1,
      exportedAt: Date.now(),
      project: {
        name: record.name,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        thumbnail: record.thumbnail || null,
        objectCount: record.objectCount || 0,
        clipCount: record.clipCount || 0,
        template: record.template || null,
        sceneData: ensureJsonSerializableSceneData(record.sceneData) || null,
      },
    };
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    downloadBlob(blob, `${sanitizeFileName(record.name)}.made3d`);
    closeAllModals();
    showToast(`Exportado "${record.name}.made3d"`);
  } catch (err) {
    showToast(`Error al exportar .made3d: ${err?.message || err}`, true);
  }
}

async function handleExportGlb() {
  if (!state.targetProjectId || state.busy) return;
  state.busy = true;
  try {
    const record = await getProject(state.targetProjectId);
    if (!record) throw new Error('Proyecto no encontrado.');
    showToast('Generando archivo .glb...', false, 0);
    const blob = await exportProjectToGlbBlob(record);
    downloadBlob(blob, `${sanitizeFileName(record.name)}.glb`);
    closeAllModals();
    showToast(`Exportado "${record.name}.glb"`);
  } catch (err) {
    showToast(`No se pudo exportar a .glb: ${err?.message || err}`, true);
  } finally {
    state.busy = false;
  }
}

async function handleExportGltf() {
  if (!state.targetProjectId || state.busy) return;
  state.busy = true;
  try {
    const record = await getProject(state.targetProjectId);
    if (!record) throw new Error('Proyecto no encontrado.');
    showToast('Generando archivo .gltf...', false, 0);
    const blob = await exportProjectToGltfBlob(record);
    downloadBlob(blob, `${sanitizeFileName(record.name)}.gltf`);
    closeAllModals();
    showToast(`Exportado "${record.name}.gltf"`);
  } catch (err) {
    showToast(`No se pudo exportar a .gltf: ${err?.message || err}`, true);
  } finally {
    state.busy = false;
  }
}

// ───────── Eliminar ─────────
function openDeleteModal(project) {
  state.targetProjectId = project.id;
  if (ui.deleteName) ui.deleteName.textContent = project.name || 'Proyecto sin título';
  if (ui.deleteMeta) ui.deleteMeta.textContent = buildCardMetaText(project);
  if (ui.deleteThumb) {
    if (project.thumbnail) {
      ui.deleteThumb.src = project.thumbnail;
      ui.deleteThumb.hidden = false;
    } else {
      ui.deleteThumb.removeAttribute('src');
      ui.deleteThumb.hidden = true;
    }
  }
  openModal(ui.modalDelete);
}

async function handleConfirmDelete() {
  if (!state.targetProjectId || state.busy) return;
  state.busy = true;
  try {
    const target = state.projects.find((p) => p.id === state.targetProjectId);
    await deleteProject(state.targetProjectId);
    closeAllModals();
    await refreshProjects();
    showToast(target ? `Eliminado "${target.name}"` : 'Proyecto eliminado');
  } catch (err) {
    showToast(`No se pudo eliminar: ${err?.message || err}`, true);
  } finally {
    state.busy = false;
  }
}

// ───────── Importar archivos (.made3d / .json / modelos 3D) ─────────
async function importMade3dFile(file) {
  const text = await file.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (_) {
    throw new Error(`El archivo "${file.name}" no es un JSON válido.`);
  }

  const p = parsed?.project || parsed;
  const sceneData = p?.sceneData || (parsed?.nodes ? parsed : null);
  if (!sceneData || typeof sceneData !== 'object') {
    throw new Error(`"${file.name}" no contiene datos válidos de un proyecto Made3D.`);
  }

  const fallbackName = file.name.replace(/\.(made3d|json)$/i, '') || 'Proyecto importado';
  const name = String(p?.name || fallbackName).trim() || fallbackName;
  const objectCount = Math.max(0, Number(p?.objectCount) || (sceneData.nodes || []).length);
  const clipCount = Math.max(0, Number(p?.clipCount) || (sceneData.clips || []).length);
  const thumbnail = p?.thumbnail || (await renderThumbnailFromSceneData(sceneData));

  return saveProject({
    id: generateProjectId(),
    name,
    createdAt: Number(p?.createdAt) || Date.now(),
    updatedAt: Date.now(),
    thumbnail,
    objectCount,
    clipCount,
    template: p?.template || null,
    sceneData,
  });
}

async function handleImportFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length || state.busy) return;

  state.busy = true;
  showToast('Importando archivos...', false, 0);

  try {
    const projectFiles = files.filter((f) => /\.(made3d|json)$/i.test(f.name));
    const assetFiles = files.filter((f) => !/\.(made3d|json)$/i.test(f.name));

    let importedCount = 0;
    let lastImported = null;

    for (const pf of projectFiles) {
      lastImported = await importMade3dFile(pf);
      importedCount++;
    }

    if (assetFiles.length > 0) {
      const hasSplitScene = assetFiles.some((f) => /\.(gltf|obj)$/i.test(f.name));
      const standaloneModels = assetFiles.filter((f) => /\.(glb|zip)$/i.test(f.name));

      if (!hasSplitScene && standaloneModels.length > 1) {
        for (const modelFile of standaloneModels) {
          const built = await buildProjectFromModelFiles([modelFile]);
          lastImported = await createProject(built);
          importedCount++;
        }
      } else {
        const built = await buildProjectFromModelFiles(assetFiles);
        lastImported = await createProject(built);
        importedCount++;
      }
    }

    await refreshProjects();
    if (importedCount === 1 && lastImported) {
      showToast(`Proyecto importado: "${lastImported.name}"`);
    } else if (importedCount > 1) {
      showToast(`${importedCount} proyectos importados correctamente`);
    } else {
      showToast('No se encontraron modelos o proyectos compatibles.', true);
    }
  } catch (err) {
    showToast(`Error al importar: ${err?.message || err}`, true);
  } finally {
    state.busy = false;
    if (ui.importInput) ui.importInput.value = '';
  }
}

// ───────── Eventos ─────────
function bindEvents() {
  ui.search?.addEventListener('input', () => {
    state.searchQuery = ui.search.value || '';
    renderProjects();
  });

  ui.sort?.addEventListener('change', () => {
    state.sortBy = ui.sort.value || 'recent';
    renderProjects();
  });

  ui.btnNew?.addEventListener('click', openNewProjectModal);
  ui.btnEmptyNew?.addEventListener('click', openNewProjectModal);

  const triggerImport = () => ui.importInput?.click();
  ui.btnImport?.addEventListener('click', triggerImport);
  ui.btnEmptyImport?.addEventListener('click', triggerImport);

  ui.importInput?.addEventListener('change', (e) => {
    const files = e.target?.files;
    if (files && files.length) void handleImportFiles(files);
  });

  ui.templateGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('.template-option');
    if (!btn) return;
    state.selectedTemplate = btn.dataset.template || 'cube';
    for (const item of ui.templateGrid.querySelectorAll('.template-option')) {
      item.classList.toggle('is-active', item === btn);
    }
  });

  ui.formNew?.addEventListener('submit', (e) => void handleCreateNewProject(e));
  ui.formRename?.addEventListener('submit', (e) => void handleRenameSubmit(e));
  ui.btnExportMade3d?.addEventListener('click', () => void handleExportMade3d());
  ui.btnExportGlb?.addEventListener('click', () => void handleExportGlb());
  ui.btnExportGltf?.addEventListener('click', () => void handleExportGltf());
  ui.btnConfirmDelete?.addEventListener('click', () => void handleConfirmDelete());

  // Cerrar modales con botón, clic fuera o Escape
  for (const closeBtn of document.querySelectorAll('[data-close-modal]')) {
    closeBtn.addEventListener('click', () => {
      const id = closeBtn.getAttribute('data-close-modal');
      closeModal(document.getElementById(id));
      state.targetProjectId = null;
    });
  }

  for (const modalEl of [ui.modalNew, ui.modalRename, ui.modalExport, ui.modalDelete]) {
    modalEl?.addEventListener('click', (e) => {
      if (e.target === modalEl) closeAllModals();
    });
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllModals();
  });

  // Arrastrar y soltar en toda la página
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth++;
    if (ui.dropOverlay) ui.dropOverlay.hidden = false;
  });

  window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });

  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0 && ui.dropOverlay) ui.dropOverlay.hidden = true;
  });

  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    if (ui.dropOverlay) ui.dropOverlay.hidden = true;
    const files = e.dataTransfer?.files;
    if (files && files.length) void handleImportFiles(files);
  });

  window.addEventListener('focus', () => void refreshProjects());
  window.addEventListener('pageshow', () => void refreshProjects());
}

bindEvents();
void refreshProjects();
