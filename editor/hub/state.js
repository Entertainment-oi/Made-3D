import {
  getActiveProjectId,
  setActiveProjectId,
  normalizeProjectEditorType,
  formatBytes,
  formatRelativeTime,
} from '../projectStorage.js';
import {
  readActiveEditorMode,
  getEditorModeMeta,
  buildEditorProjectUrl,
} from '../ui/editorModePreferences.js';
import { navigateWithPreload } from '../ui/pageTransition.js';
import { saveOrDownloadBlob } from '../deviceStorage.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const ui = {
  subtitle: document.getElementById('hub-subtitle'),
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
  importInput: document.getElementById('project-import-input'),
  dropOverlay: document.getElementById('drop-overlay'),
  dropTitle: document.getElementById('drop-card-title'),
  dropDesc: document.getElementById('drop-card-desc'),
  toast: document.getElementById('hub-toast'),

  modalNew: document.getElementById('modal-new-project'),
  modalNewTitle: document.getElementById('modal-new-title'),
  formNew: document.getElementById('form-new-project'),
  newName: document.getElementById('new-project-name'),
  templateGrid: document.getElementById('template-grid'),
  templateGridBoxel: document.getElementById('template-grid-boxel'),
  newOpenNow: document.getElementById('new-project-open-now'),
  newOpenNowLabel: document.getElementById('new-open-now-label'),

  modalRename: document.getElementById('modal-rename-project'),
  formRename: document.getElementById('form-rename-project'),
  renameInput: document.getElementById('rename-project-input'),

  modalExport: document.getElementById('modal-export-project'),
  exportSubtitle: document.getElementById('export-project-subtitle'),
  btnExportMade3d: document.getElementById('btn-export-made3d'),
  exportMade3dTitle: document.getElementById('export-made3d-title'),
  exportMade3dDesc: document.getElementById('export-made3d-desc'),
  exportMade3dExt: document.getElementById('export-made3d-ext'),
  btnExportGlb: document.getElementById('btn-export-glb'),
  btnExportGltf: document.getElementById('btn-export-gltf'),

  modalDelete: document.getElementById('modal-delete-project'),
  deleteThumb: document.getElementById('delete-preview-thumb'),
  deleteName: document.getElementById('delete-preview-name'),
  deleteMeta: document.getElementById('delete-preview-meta'),
  btnConfirmDelete: document.getElementById('btn-confirm-delete'),

  btnHubSettings: document.getElementById('btn-hub-settings'),
};

const initialEditorMode = readActiveEditorMode();

export const state = {
  editorMode: initialEditorMode,
  projects: [],
  activeId: getActiveProjectId(initialEditorMode),
  searchQuery: '',
  sortBy: 'recent',
  selectedTemplate: initialEditorMode === 'boxel' ? 'voxel-pedestal' : 'cube',
  targetProjectId: null,
  toastTimer: 0,
  busy: false,
};

export const hubActions = {
  openRenameModal: null,
  openExportModal: null,
  openDeleteModal: null,
  duplicateProject: null,
};

export function createSvgIcon(paths, viewBox = '0 0 24 24') {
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

export function showToast(message, isError = false, duration = 3200) {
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

export function openModal(modalEl) {
  if (!modalEl) return;
  modalEl.hidden = false;
}

export function closeModal(modalEl) {
  if (!modalEl) return;
  modalEl.hidden = true;
}

export function closeAllModals() {
  closeModal(ui.modalNew);
  closeModal(ui.modalRename);
  closeModal(ui.modalExport);
  closeModal(ui.modalDelete);
  state.targetProjectId = null;
}

export function syncHubEditorModeUI() {
  state.editorMode = readActiveEditorMode();
  const isBoxel = state.editorMode === 'boxel';
  const meta = getEditorModeMeta(state.editorMode);
  if (ui.subtitle) {
    ui.subtitle.textContent = meta.hubSubtitle;
  }
  if (ui.btnNew) {
    const labelSpan = ui.btnNew.querySelector('span');
    if (labelSpan) labelSpan.textContent = isBoxel ? 'Nuevo Boxel' : 'Nuevo proyecto';
  }
  if (ui.btnEmptyNew) {
    ui.btnEmptyNew.textContent = isBoxel ? 'Nuevo Boxel' : 'Nuevo proyecto';
  }
  if (ui.btnImport) {
    ui.btnImport.title = isBoxel
      ? 'Importar modelo Boxel (.bbmodel, .madeboxel, .vox)'
      : 'Importar modelo 3D o archivo .made3d';
  }
  if (ui.search) {
    ui.search.placeholder = isBoxel ? 'Buscar modelos Boxel...' : 'Buscar proyectos...';
  }
  if (ui.dropTitle) {
    ui.dropTitle.textContent = isBoxel
      ? 'Suelta para importar en Made Boxel'
      : 'Suelta para importar en proyectos';
  }
  if (ui.dropDesc) {
    ui.dropDesc.textContent = isBoxel
      ? 'Acepta archivos .bbmodel (Blockbench), .madeboxel y modelos .vox.'
      : 'Acepta modelos 3D (.glb, .gltf, .prisma, .drc, .obj, .zip), Blockbench (.bbmodel, .vox, .madeboxel) y proyectos (.made3d, .json).';
  }
  return meta;
}

export function openProjectInStudio(id, projectEditorType = null) {
  if (!id) return;
  const resolvedMode = projectEditorType
    ? normalizeProjectEditorType(projectEditorType)
    : readActiveEditorMode();
  const meta = getEditorModeMeta(resolvedMode);
  setActiveProjectId(id, resolvedMode);
  const url = buildEditorProjectUrl(resolvedMode, id);
  void navigateWithPreload(url, {
    targetKind: meta.targetKind,
    message: meta.bootMessage,
    preloadMessage: meta.preloadMessage,
    nextBootMessage: meta.bootMessage,
  });
}

export function sanitizeFileName(name, fallback = 'proyecto') {
  const cleaned = String(name || fallback)
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_');
  return cleaned || fallback;
}

export function downloadBlob(blob, filename) {
  void saveOrDownloadBlob(blob, filename, {
    subfolder: 'exportaciones',
    requestPermission: true,
    onSavedToFolder: (res) => {
      showToast(`Guardado en carpeta (${res.path})`);
    },
  });
}

export function getFilteredAndSortedProjects() {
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

export function buildCardMetaText(p) {
  const isBoxel = normalizeProjectEditorType(p?.editorType) === 'boxel';
  const objCount = Math.max(0, Number(p.objectCount) || 0);
  const clipCount = Math.max(0, Number(p.clipCount) || 0);
  const countUnit = isBoxel
    ? objCount === 1
      ? 'cubo'
      : 'cubos'
    : objCount === 1
      ? 'obj'
      : 'objs';
  const parts = [`${objCount} ${countUnit}`];
  if (!isBoxel && clipCount > 0) {
    parts.push(`${clipCount} ${clipCount === 1 ? 'anim' : 'anims'}`);
  }
  parts.push(formatRelativeTime(p.updatedAt));
  parts.push(formatBytes(p.sizeBytes || 0));
  return parts.join(' · ');
}
