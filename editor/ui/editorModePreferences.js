export const ACTIVE_EDITOR_MODE_KEY = 'made3d_active_editor_v1';

export const EDITOR_MODES = Object.freeze(['studio', 'boxel']);

export function normalizeActiveEditorMode(raw) {
  return String(raw || '').trim().toLowerCase() === 'boxel' ? 'boxel' : 'studio';
}

export function readActiveEditorMode(
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  if (!storage || typeof storage.getItem !== 'function') return 'studio';
  try {
    return normalizeActiveEditorMode(storage.getItem(ACTIVE_EDITOR_MODE_KEY));
  } catch (_) {
    return 'studio';
  }
}

export function writeActiveEditorMode(
  mode,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const next = normalizeActiveEditorMode(mode);
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(ACTIVE_EDITOR_MODE_KEY, next);
    } catch (_) {
      /* ignore storage errors */
    }
  }
  return next;
}

export function syncActiveEditorModeAcrossTabs(onChange) {
  if (typeof window === 'undefined' || typeof onChange !== 'function') {
    return () => {};
  }
  const handler = (e) => {
    if (!e || !e.key || e.key === ACTIVE_EDITOR_MODE_KEY) {
      onChange(readActiveEditorMode());
    }
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}

export function getEditorModeMeta(mode = 'studio') {
  const normalized = normalizeActiveEditorMode(mode);
  if (normalized === 'boxel') {
    return {
      mode: 'boxel',
      label: 'Made Boxel',
      shortLabel: 'Boxel',
      hubSubtitle: 'Gestor de proyectos · Boxel',
      entryUrl: './boxel.html',
      targetKind: 'boxel',
      ctaLabel: 'Ir a Boxel',
      bootMessage: 'Abriendo editor Boxel...',
      preloadMessage: 'Verificando orientación y cargando Boxel...',
    };
  }
  return {
    mode: 'studio',
    label: 'Made3D Studio',
    shortLabel: 'Estudio 3D',
    hubSubtitle: 'Gestor de proyectos',
    entryUrl: './studio.html',
    targetKind: 'studio',
    ctaLabel: 'Ir al estudio',
    bootMessage: 'Abriendo estudio 3D...',
    preloadMessage: 'Verificando orientación y cargando escena...',
  };
}

export function buildEditorProjectUrl(mode = 'studio', projectId = '') {
  const meta = getEditorModeMeta(mode);
  if (!projectId) return meta.entryUrl;
  return `${meta.entryUrl}?project=${encodeURIComponent(String(projectId))}`;
}
