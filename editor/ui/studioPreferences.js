export const STUDIO_PREFERENCES_STORAGE_KEY = 'made3d_studio_prefs_v1';

export const VALID_GIZMO_SPACES = ['local', 'world'];
export const VALID_GIZMO_STYLES = ['made3d', 'classic'];
export const VALID_RENDER_QUALITIES = ['auto', 'high', 'medium', 'low'];
export const VALID_RENDER_BACKENDS = ['auto', 'webgpu', 'webgl2'];
export const VALID_CAMERA_TYPES = ['perspective', 'orthographic'];
export const VALID_CAMERA_IMAGE_FORMATS = ['image/png', 'image/jpeg', 'image/webp'];
export const VALID_CAMERA_VIDEO_FORMATS = ['auto', 'mp4', 'webm'];
export const VALID_CAMERA_VIDEO_MODES = ['fixed', 'realtime'];

export const DEFAULT_STUDIO_PREFERENCES = Object.freeze({
  gizmoSpace: 'local',
  gizmoStyle: 'made3d',
  snapOn: false,
  renderQuality: 'auto',
  renderBackend: 'auto',
  viewportCameraType: 'perspective',
  viewportCameraFov: 50,
  cameraWidth: 1920,
  cameraHeight: 1080,
  cameraShowThirds: true,
  cameraIncludeGrid: false,
  cameraImageFormat: 'image/png',
  cameraVideoFps: 30,
  cameraVideoDuration: 0,
  cameraVideoFormat: 'auto',
  cameraVideoMode: 'fixed',
});

function getDefaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch (_) {
    return null;
  }
}

function clampInt(raw, min, max, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function clampPositiveInt(raw, min, max, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function clampDuration(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.min(3600, Math.round(num * 100) / 100);
}

export function normalizeStudioPreferences(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_STUDIO_PREFERENCES };
  }
  return {
    gizmoSpace: raw.gizmoSpace === 'world' ? 'world' : 'local',
    gizmoStyle: VALID_GIZMO_STYLES.includes(raw.gizmoStyle)
      ? raw.gizmoStyle
      : DEFAULT_STUDIO_PREFERENCES.gizmoStyle,
    snapOn: Boolean(raw.snapOn),
    renderQuality: VALID_RENDER_QUALITIES.includes(raw.renderQuality)
      ? raw.renderQuality
      : DEFAULT_STUDIO_PREFERENCES.renderQuality,
    renderBackend: VALID_RENDER_BACKENDS.includes(raw.renderBackend)
      ? raw.renderBackend
      : DEFAULT_STUDIO_PREFERENCES.renderBackend,
    viewportCameraType: VALID_CAMERA_TYPES.includes(raw.viewportCameraType)
      ? raw.viewportCameraType
      : DEFAULT_STUDIO_PREFERENCES.viewportCameraType,
    viewportCameraFov: clampInt(
      raw.viewportCameraFov,
      25,
      90,
      DEFAULT_STUDIO_PREFERENCES.viewportCameraFov
    ),
    cameraWidth: clampPositiveInt(
      raw.cameraWidth,
      64,
      7680,
      DEFAULT_STUDIO_PREFERENCES.cameraWidth
    ),
    cameraHeight: clampPositiveInt(
      raw.cameraHeight,
      64,
      7680,
      DEFAULT_STUDIO_PREFERENCES.cameraHeight
    ),
    cameraShowThirds:
      raw.cameraShowThirds === undefined
        ? DEFAULT_STUDIO_PREFERENCES.cameraShowThirds
        : Boolean(raw.cameraShowThirds),
    cameraIncludeGrid: Boolean(raw.cameraIncludeGrid),
    cameraImageFormat: VALID_CAMERA_IMAGE_FORMATS.includes(raw.cameraImageFormat)
      ? raw.cameraImageFormat
      : DEFAULT_STUDIO_PREFERENCES.cameraImageFormat,
    cameraVideoFps: clampPositiveInt(
      raw.cameraVideoFps,
      12,
      60,
      DEFAULT_STUDIO_PREFERENCES.cameraVideoFps
    ),
    cameraVideoDuration: clampDuration(
      raw.cameraVideoDuration,
      DEFAULT_STUDIO_PREFERENCES.cameraVideoDuration
    ),
    cameraVideoFormat: VALID_CAMERA_VIDEO_FORMATS.includes(raw.cameraVideoFormat)
      ? raw.cameraVideoFormat
      : DEFAULT_STUDIO_PREFERENCES.cameraVideoFormat,
    cameraVideoMode: VALID_CAMERA_VIDEO_MODES.includes(raw.cameraVideoMode)
      ? raw.cameraVideoMode
      : DEFAULT_STUDIO_PREFERENCES.cameraVideoMode,
  };
}

export function readStudioPreferences(storage = getDefaultStorage()) {
  if (!storage || typeof storage.getItem !== 'function') {
    return { ...DEFAULT_STUDIO_PREFERENCES };
  }
  try {
    const raw = storage.getItem(STUDIO_PREFERENCES_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STUDIO_PREFERENCES };
    return normalizeStudioPreferences(JSON.parse(raw));
  } catch (_) {
    return { ...DEFAULT_STUDIO_PREFERENCES };
  }
}

export function writeStudioPreferences(config, storage = getDefaultStorage()) {
  const normalized = normalizeStudioPreferences(config);
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(STUDIO_PREFERENCES_STORAGE_KEY, JSON.stringify(normalized));
    } catch (_) {
      /* ignore storage errors */
    }
  }
  return normalized;
}

export function updateStudioPreferences(patch = {}, storage = getDefaultStorage()) {
  const current = readStudioPreferences(storage);
  if (!patch || typeof patch !== 'object') return current;
  return writeStudioPreferences({ ...current, ...patch }, storage);
}

export function resetStudioPreferences(storage = getDefaultStorage()) {
  const defaults = { ...DEFAULT_STUDIO_PREFERENCES };
  if (storage && typeof storage.removeItem === 'function') {
    try {
      storage.removeItem(STUDIO_PREFERENCES_STORAGE_KEY);
    } catch (_) {
      /* ignore storage errors */
    }
  }
  return defaults;
}
