import { sceneStore, cameraView, timeline } from '../store.js';

export const MIN_PX_PER_SEC = 4;
export const MAX_PX_PER_SEC = 1600;
export const LONG_PRESS_MS = 460;
export const LONG_PRESS_MOVE_PX = 6;
export const RULER_H = 24;
export const VIDEO_ROW_H = 44;
export const AUDIO_ROW_H = 38;

export const UNIFIED_TRANSFORM_PROPS = ['position', 'quaternion', 'scale'];

export const INTERP_LABELS = {
  linear: 'Normal',
  smooth: 'Suave',
  easeIn: 'Entrada suave',
  easeOut: 'Salida suave',
  step: 'Escalón',
};

export const PROP_LABELS = {
  position: 'Posición',
  quaternion: 'Rotación',
  scale: 'Escala',
  parent: 'Padre (Emparentado)',
  visible: 'Visibilidad',
  castShadow: 'Sombras',
  receiveShadow: 'Recibir sombra',
  fov: 'Campo de visión',
  intensity: 'Intensidad de luz',
  color: 'Color de luz',
  distance: 'Alcance de luz',
  decay: 'Atenuación',
  angle: 'Ángulo de luz',
  penumbra: 'Penumbra',
  'shadow.radius': 'Suavidad de sombra',
  'material.color': 'Color de material',
  'material.opacity': 'Opacidad',
  'material.alphaTest': 'Recorte alfa',
  'material.map': 'Textura',
  'material.normalMap': 'Mapa normal',
  'material.roughnessMap': 'Mapa rugosidad',
  'material.metalnessMap': 'Mapa metal',
  'material.aoMap': 'Mapa AO',
  'material.emissiveMap': 'Mapa emisivo',
  'material.shininess': 'Brillo',
  'material.specular': 'Reflejo especular',
  'material.roughness': 'Rugosidad',
  'material.metalness': 'Metalicidad',
  'material.normalScale': 'Intensidad normal',
  'material.aoMapIntensity': 'Oclusión AO',
  'material.envMapIntensity': 'Intensidad IBL',
  'material.wireframe': 'Alambre',
  'material.steps': 'Bandas Toon',
  'material.inkWidth': 'Contorno tinta',
  'material.rimStrength': 'Luz de borde',
  'material.shadowColor': 'Color sombra',
  'material.scanlineDensity': 'Líneas scan',
  'material.glitchStrength': 'Glitch',
  'material.glossiness': 'Brillo MatCap',
  'material.fresnelIntensity': 'Intensidad Fresnel',
  'material.iridescence': 'Iridiscencia',
  'material.rimColor': 'Color borde',
  'material.autoAnimate': 'Animación automática',
  'material.progress': 'Progreso Dissolve',
  'material.edgeColor': 'Color brasa',
  'material.reflectivity': 'Reflectividad',
  'material.fresnel': 'Efecto Fresnel',
  'material.distortion': 'Distorsión espejo',
  'audio.volume': 'Volumen de audio',
  enabled: 'Emisión activa',
  rate: 'Partículas/seg',
  speed: 'Velocidad partículas',
  gravity: 'Gravedad partículas',
  size: 'Tamaño partículas',
  turbulence: 'Turbulencia partículas',
  emitterRadius: 'Radio del emisor',
  opacity: 'Opacidad partículas',
  morphTargetInfluences: 'Formas (Shape Keys)',
};

export const PENCIL_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
export const TRASH_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>`;

export const _animHooks = {
  syncTransformInputs: null,
  updateViewfinderOverlay: null,
  syncCameraHelperSelection: null,
  syncAnimatedUI: null,
  flushCameraControlSession: null,
};

export const _uiHooks = {
  syncAnimationUI: null,
  syncAnimationHeader: null,
  drawTimelineCanvas: null,
  flushAutoKeyframeSessions: null,
};

export const animUiState = {
  lastSyncedSelection: undefined,
  activePropertySessions: new Set(),
};

export function setAnimationHooks(hooks = {}) {
  Object.assign(_animHooks, hooks);
}

export function getEffectiveClipContext() {
  const target = sceneStore.selected || cameraView.activeSceneCam;
  if (target) {
    const resolved = timeline.resolveClipContext(target);
    if (resolved.clip === timeline.currentClip) return resolved;
  }
  return {
    clip: timeline.currentClip,
    owner: timeline.getClipOwner(timeline.currentClip),
    filterTarget: null,
  };
}

export function getTimelineRows(canvasHeight) {
  const bodyH = Math.max(30, canvasHeight - RULER_H);
  const rows = [{ label: 'Keyframes', filter: null }];
  return { rows, rowH: bodyH };
}

export function formatTickNumber(val) {
  const rounded = Math.round(val * 100) / 100;
  if (Object.is(rounded, -0) || rounded === 0) return '0';
  return String(rounded);
}

export function formatDurationNumber(dur) {
  const rounded = Math.round((Number(dur) || 0) * 100) / 100;
  const oneDec = Math.round(rounded * 10) / 10;
  if (Math.abs(rounded - oneDec) < 0.005) return oneDec.toFixed(1);
  return rounded.toFixed(2);
}

export function getTimelineGridSteps(pxPerSec) {
  const candidates = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  let step = 600;
  for (const c of candidates) {
    if (c * pxPerSec >= 46) {
      step = c;
      break;
    }
  }
  let subStep;
  if (step === 0.05) subStep = 0.01;
  else if (step === 0.1) subStep = 0.02;
  else if (step === 0.2) subStep = 0.05;
  else if (step === 0.5) subStep = 0.1;
  else if (step === 1) subStep = 0.2;
  else if (step === 2) subStep = 0.5;
  else if (step === 5) subStep = 1;
  else if (step === 10) subStep = 2;
  else if (step === 15) subStep = 5;
  else if (step === 30) subStep = 5;
  else if (step === 60) subStep = 15;
  else if (step === 120) subStep = 30;
  else if (step === 300) subStep = 60;
  else subStep = 120;
  return { step, subStep };
}
