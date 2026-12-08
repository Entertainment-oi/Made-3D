import {
  getProject,
  createProject,
  renameProject,
  duplicateProject,
  deleteProject,
  normalizeProjectEditorType,
} from '../projectStorage.js';
import {
  ensureJsonSerializableSceneData,
  createBlankProjectSceneData,
  renderThumbnailFromSceneData,
  exportProjectToGlbBlob,
  exportProjectToGltfBlob,
} from '../projectSerializer.js';
import {
  createBlockbenchTemplateData,
  buildBlockbenchPreviewSceneData,
  countBlockbenchElements,
} from '../boxel/blockbenchModel.js';
import { readActiveEditorMode } from '../ui/editorModePreferences.js';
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
  state.editorMode = readActiveEditorMode();
  const isBoxel = state.editorMode === 'boxel';
  if (ui.newName) {
    ui.newName.value = '';
    ui.newName.placeholder = isBoxel ? 'Ej. Personaje Blockbench' : 'Ej. Personaje sci-fi';
  }
  if (ui.modalNewTitle) {
    ui.modalNewTitle.textContent = isBoxel ? 'Nuevo modelo Boxel' : 'Nuevo proyecto';
  }
  if (ui.newOpenNowLabel) {
    ui.newOpenNowLabel.textContent = isBoxel
      ? 'Abrir en Boxel al crear'
      : 'Abrir en el estudio al crear';
  }
  const defaultTemplate = isBoxel ? 'voxel-pedestal' : 'cube';
  state.selectedTemplate = defaultTemplate;

  if (ui.templateGrid) {
    ui.templateGrid.hidden = isBoxel;
    for (const btn of ui.templateGrid.querySelectorAll('.template-option')) {
      btn.classList.toggle('is-active', btn.dataset.template === defaultTemplate);
    }
  }
  if (ui.templateGridBoxel) {
    ui.templateGridBoxel.hidden = !isBoxel;
    for (const btn of ui.templateGridBoxel.querySelectorAll('.template-option')) {
      btn.classList.toggle('is-active', btn.dataset.template === defaultTemplate);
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
    const mode = readActiveEditorMode();
    state.editorMode = mode;
    const isBoxel = mode === 'boxel';
    const customName = ui.newName?.value.trim() || '';
    const openNow = ui.newOpenNow ? ui.newOpenNow.checked : true;

    let created;
    if (isBoxel) {
      const template = String(state.selectedTemplate || 'voxel-pedestal').startsWith('voxel-')
        ? state.selectedTemplate
        : 'voxel-pedestal';
      const boxelData = createBlockbenchTemplateData(template);
      const sceneData = buildBlockbenchPreviewSceneData(boxelData, customName || 'Boxel');
      const elementCount = countBlockbenchElements(boxelData);
      const thumbnail = await renderThumbnailFromSceneData(sceneData);
      created = await createProject({
        name: customName,
        editorType: 'boxel',
        template,
        thumbnail,
        boxelData,
        sceneData,
        objectCount: elementCount,
        clipCount: 0,
      });
    } else {
      const template = state.selectedTemplate || 'cube';
      const sceneData = createBlankProjectSceneData(template);
      const objectCount = (sceneData.nodes || []).length;
      const thumbnail = await renderThumbnailFromSceneData(sceneData);
      created = await createProject({
        name: customName,
        editorType: 'studio',
        template,
        thumbnail,
        sceneData,
        objectCount,
        clipCount: 0,
      });
    }

    closeAllModals();
    if (openNow) {
      openProjectInStudio(created.id, mode);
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
  const isBoxel = normalizeProjectEditorType(project?.editorType) === 'boxel';
  if (ui.exportSubtitle) {
    ui.exportSubtitle.textContent = `${isBoxel ? 'Boxel' : 'Proyecto'}: ${project.name}`;
  }
  if (ui.exportMade3dTitle) {
    ui.exportMade3dTitle.textContent = isBoxel
      ? 'Proyecto completo de Made Boxel'
      : 'Proyecto completo de Made3D';
  }
  if (ui.exportMade3dDesc) {
    ui.exportMade3dDesc.textContent = isBoxel
      ? 'Conserva cubos, grupos, pivotes, paleta y textura pixel-art'
      : 'Conserva materiales, luces, subdivisión, rig, cámaras y vista previa';
  }
  if (ui.exportMade3dExt) {
    ui.exportMade3dExt.textContent = isBoxel ? '.madeboxel' : '.made3d';
  }
  openModal(ui.modalExport);
}

function resolveExportRecordForMesh(record) {
  const isBoxel = normalizeProjectEditorType(record?.editorType) === 'boxel';
  if (!isBoxel || !record?.boxelData) return record;
  if (record.sceneData?.nodes?.length) return record;
  return {
    ...record,
    sceneData: buildBlockbenchPreviewSceneData(record.boxelData, record.name),
  };
}

export async function handleExportMade3d() {
  if (!state.targetProjectId) return;
  try {
    const record = await getProject(state.targetProjectId);
    if (!record) throw new Error('Proyecto no encontrado.');
    const isBoxel = normalizeProjectEditorType(record.editorType) === 'boxel';
    const ext = isBoxel ? '.madeboxel' : '.made3d';
    const payload = {
      format: isBoxel ? 'made3d-boxel-project' : 'made3d-project',
      version: 1,
      exportedAt: Date.now(),
      project: {
        name: record.name,
        editorType: isBoxel ? 'boxel' : 'studio',
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        thumbnail: record.thumbnail || null,
        objectCount: record.objectCount || 0,
        clipCount: record.clipCount || 0,
        template: record.template || null,
        boxelData: isBoxel ? record.boxelData || null : null,
        sceneData: ensureJsonSerializableSceneData(record.sceneData) || null,
      },
    };
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    downloadBlob(blob, `${sanitizeFileName(record.name)}${ext}`);
    closeAllModals();
    showToast(`Exportado "${record.name}${ext}"`);
  } catch (err) {
    showToast(`Error al exportar proyecto: ${err?.message || err}`, true);
  }
}

export async function handleExportGlb() {
  if (!state.targetProjectId || state.busy) return;
  state.busy = true;
  try {
    const rawRecord = await getProject(state.targetProjectId);
    if (!rawRecord) throw new Error('Proyecto no encontrado.');
    const record = resolveExportRecordForMesh(rawRecord);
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

export async function handleExportGltf() {
  if (!state.targetProjectId || state.busy) return;
  state.busy = true;
  try {
    const rawRecord = await getProject(state.targetProjectId);
    if (!rawRecord) throw new Error('Proyecto no encontrado.');
    const record = resolveExportRecordForMesh(rawRecord);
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
