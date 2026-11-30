import {
  getActiveProjectId,
  setActiveProjectId,
  formatBytes,
  formatRelativeTime,
} from '../projectStorage.js';
import { navigateWithPreload } from '../ui/pageTransition.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const ui = {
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

  btnHubSettings: document.getElementById('btn-hub-settings'),
  hubSettingsPopover: document.getElementById('hub-settings-popover'),
  hubPopoverBackdrop: document.getElementById('hub-popover-backdrop'),
  btnHubSettingsClose: document.getElementById('btn-hub-settings-close'),
  btnOrientVertical: document.getElementById('btn-hub-orient-vertical'),
  btnOrientHorizontal: document.getElementById('btn-hub-orient-horizontal'),
  hubOrientState: document.getElementById('hub-orient-state'),
  hubOrientHint: document.getElementById('hub-orient-hint'),
  mobileRotateModal: document.getElementById('mobile-rotate-modal'),
  mobileRotateCountdown: document.getElementById('mobile-rotate-countdown'),
  btnMobileRotateNow: document.getElementById('btn-mobile-rotate-now'),
  btnMobileRotateCancel: document.getElementById('btn-mobile-rotate-cancel'),
};

export const state = {
  projects: [],
  activeId: getActiveProjectId(),
  searchQuery: '',
  sortBy: 'recent',
  selectedTemplate: 'cube',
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

export function openProjectInStudio(id) {
  if (!id) return;
  setActiveProjectId(id);
  const url = `./studio.html?project=${encodeURIComponent(id)}`;
  void navigateWithPreload(url, {
    targetKind: 'studio',
    message: 'Abriendo estudio 3D...',
    preloadMessage: 'Verificando orientación y cargando escena...',
    nextBootMessage: 'Abriendo estudio 3D...',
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
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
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
