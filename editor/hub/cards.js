import {
  listProjects,
  saveProject,
  getActiveProjectId,
  normalizeProjectEditorType,
  formatBytes,
} from '../projectStorage.js';
import {
  readStoragePreferences,
  getDeviceStorageStatus,
  readProjectsFromDeviceFolder,
} from '../deviceStorage.js';
import { readActiveEditorMode } from '../ui/editorModePreferences.js';
import {
  ui,
  state,
  hubActions,
  createSvgIcon,
  showToast,
  syncHubEditorModeUI,
  openProjectInStudio,
  getFilteredAndSortedProjects,
  buildCardMetaText,
} from './state.js';

export function renderStats() {
  if (!ui.stats) return;
  const total = state.projects.length;
  let totalBytes = 0;
  for (const p of state.projects) totalBytes += Number(p.sizeBytes) || 0;
  const isBoxel = state.editorMode === 'boxel';
  const label = isBoxel
    ? total === 1
      ? '1 proyecto Boxel'
      : `${total} proyectos Boxel`
    : total === 1
      ? '1 proyecto'
      : `${total} proyectos`;
  ui.stats.textContent = `${label} · ${formatBytes(totalBytes)}`;
}

export function createProjectCard(project) {
  const isActive = project.id === state.activeId;
  const projectType = normalizeProjectEditorType(project.editorType);
  const isBoxel = projectType === 'boxel';

  const card = document.createElement('article');
  card.className = `project-card${isActive ? ' is-active-project' : ''}`;
  card.dataset.projectId = project.id;

  // Miniatura ("lo último que viste")
  const thumbBtn = document.createElement('button');
  thumbBtn.type = 'button';
  thumbBtn.className = 'project-thumb-btn';
  thumbBtn.title = isBoxel
    ? `Abrir "${project.name}" en Made Boxel`
    : `Abrir "${project.name}" en el estudio`;
  thumbBtn.addEventListener('click', () => openProjectInStudio(project.id, projectType));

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
  openTag.textContent = isBoxel ? 'Abrir en Boxel' : 'Abrir en estudio';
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
  btnOpen.addEventListener('click', () => openProjectInStudio(project.id, projectType));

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
  btnRename.addEventListener('click', () => hubActions.openRenameModal?.(project));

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
  btnDuplicate.addEventListener('click', () => void hubActions.duplicateProject?.(project.id));

  const btnExport = document.createElement('button');
  btnExport.type = 'button';
  btnExport.className = 'card-icon-btn';
  btnExport.title = isBoxel
    ? 'Exportar modelo (.madeboxel / .glb / .gltf)'
    : 'Exportar proyecto (.made3d / .glb / .gltf)';
  btnExport.setAttribute('aria-label', `Exportar ${project.name}`);
  btnExport.appendChild(
    createSvgIcon([
      { tag: 'path', attrs: { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' } },
      { tag: 'polyline', attrs: { points: '7 10 12 15 17 10' } },
      { tag: 'line', attrs: { x1: '12', y1: '15', x2: '12', y2: '3' } },
    ])
  );
  btnExport.addEventListener('click', () => hubActions.openExportModal?.(project));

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
  btnDelete.addEventListener('click', () => hubActions.openDeleteModal?.(project));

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

export function renderProjects() {
  state.editorMode = readActiveEditorMode();
  state.activeId = getActiveProjectId(state.editorMode);
  syncHubEditorModeUI();
  renderStats();

  const items = getFilteredAndSortedProjects();
  ui.grid.innerHTML = '';

  if (items.length === 0) {
    ui.empty.hidden = false;
    const isFiltering = state.searchQuery.trim().length > 0 && state.projects.length > 0;
    const isBoxel = state.editorMode === 'boxel';
    ui.emptyTitle.textContent = isFiltering
      ? 'Sin coincidencias'
      : isBoxel
        ? 'No hay proyectos Boxel guardados'
        : 'No hay proyectos guardados';
    ui.emptyDesc.textContent = isFiltering
      ? `No se encontró ningún proyecto con "${state.searchQuery.trim()}".`
      : isBoxel
        ? 'Crea un modelo Boxel nuevo o importa un archivo (.madeboxel, .vox) para empezar. Tus proyectos de Studio siguen separados.'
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

export async function refreshProjects() {
  try {
    state.editorMode = readActiveEditorMode();
    syncHubEditorModeUI();
    state.projects = await listProjects({ editorType: state.editorMode });
    if (readStoragePreferences().mode === 'folder') {
      const status = await getDeviceStorageStatus({ requestPermission: false }).catch(() => null);
      if (status?.permission === 'granted' && status?.handle) {
        const folderProjects = await readProjectsFromDeviceFolder(status.handle, {
          editorType: state.editorMode,
        });
        const knownIds = new Set(state.projects.map((p) => p.id));
        let importedAny = false;
        for (const fp of folderProjects) {
          if (fp?.id && !knownIds.has(fp.id)) {
            await saveProject(fp, { skipDeviceSync: true });
            knownIds.add(fp.id);
            importedAny = true;
          }
        }
        if (importedAny) {
          state.projects = await listProjects({ editorType: state.editorMode });
        }
      }
    }
    renderProjects();
  } catch (err) {
    showToast(`Error al cargar proyectos: ${err?.message || err}`, true);
  }
}
