import {
  getProject,
  createProject,
  renameProject,
  duplicateProject,
  deleteProject,
} from '../projectStorage.js';
let _serializerPromise = null;
function loadProjectSerializer() {
  if (!_serializerPromise) {
    _serializerPromise = import('../projectSerializer.js').catch((err) => {
      _serializerPromise = null;
      throw err;
    });
  }
  return _serializerPromise;
}
import {
  ui,
  state,
  hubActions,
  showToast,
  openModal,
  closeAllModals,
  openProjectInStudio,
  sanitizeFileName,
  downloadBlob,
  buildCardMetaText,
} from './state.js';
import { refreshProjects } from './cards.js';

export function openNewProjectModal() {
  if (ui.newName) {
    ui.newName.value = '';
    ui.newName.placeholder = 'Ej. Personaje sci-fi';
  }
  if (ui.modalNewTitle) {
    ui.modalNewTitle.textContent = 'Nuevo proyecto';
  }
  if (ui.newOpenNowLabel) {
    ui.newOpenNowLabel.textContent = 'Abrir en el estudio al crear';
  }
  state.selectedTemplate = 'cube';

  if (ui.templateGrid) {
    ui.templateGrid.hidden = false;
    for (const btn of ui.templateGrid.querySelectorAll('.template-option')) {
      btn.classList.toggle('is-active', btn.dataset.template === 'cube');
    }
  }
  openModal(ui.modalNew);
  setTimeout(() => ui.newName?.focus(), 30);
}

export async function handleCreateNewProject(e) {
  e.preventDefault();
  if (state.busy) return;
  state.busy = true;
  try {
    const customName = ui.newName?.value.trim() || '';
    const openNow = ui.newOpenNow ? ui.newOpenNow.checked : true;
    const template = state.selectedTemplate || 'cube';
    const {
      createBlankProjectSceneData,
      renderThumbnailFromSceneData,
    } = await loadProjectSerializer();
    const sceneData = createBlankProjectSceneData(template);
    const objectCount = (sceneData.nodes || []).length;
    const clipCount = (sceneData.clips || []).length;
    const thumbnail = await renderThumbnailFromSceneData(sceneData);
    const created = await createProject({
      name: customName,
      template,
      thumbnail,
      sceneData,
      objectCount,
      clipCount,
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

export function openRenameModal(project) {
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

export async function handleRenameSubmit(e) {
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

export async function handleDuplicateProject(id) {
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

export function openExportModal(project) {
  state.targetProjectId = project.id;
  if (ui.exportSubtitle) {
    ui.exportSubtitle.textContent = `Proyecto: ${project.name}`;
  }
  if (ui.exportMade3dTitle) {
    ui.exportMade3dTitle.textContent = 'Proyecto completo de Made3D';
  }
  if (ui.exportMade3dDesc) {
    ui.exportMade3dDesc.textContent =
      'Conserva materiales, luces, subdivisión, rig, cámaras y vista previa';
  }
  if (ui.exportMade3dExt) {
    ui.exportMade3dExt.textContent = '.made3d';
  }
  openModal(ui.modalExport);
}

export async function handleExportMade3d() {
  if (!state.targetProjectId) return;
  try {
    const record = await getProject(state.targetProjectId);
    if (!record) throw new Error('Proyecto no encontrado.');
    const { ensureJsonSerializableSceneData } = await loadProjectSerializer();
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
    showToast(`Error al exportar proyecto: ${err?.message || err}`, true);
  }
}

export async function handleExportGlb() {
  if (!state.targetProjectId || state.busy) return;
  state.busy = true;
  try {
    const record = await getProject(state.targetProjectId);
    if (!record) throw new Error('Proyecto no encontrado.');
    showToast('Generando archivo .glb...', false, 0);
    const { exportProjectToGlbBlob } = await loadProjectSerializer();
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

export async function handleExportGltf() {
  if (!state.targetProjectId || state.busy) return;
  state.busy = true;
  try {
    const record = await getProject(state.targetProjectId);
    if (!record) throw new Error('Proyecto no encontrado.');
    showToast('Generando archivo .gltf...', false, 0);
    const { exportProjectToGltfBlob } = await loadProjectSerializer();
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

export function openDeleteModal(project) {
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

export async function handleConfirmDelete() {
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

hubActions.openRenameModal = openRenameModal;
hubActions.openExportModal = openExportModal;
hubActions.openDeleteModal = openDeleteModal;
hubActions.duplicateProject = handleDuplicateProject;
