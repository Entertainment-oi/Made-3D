import { Texture } from '../../made3d.module.js';
import {
  createProceduralEnvironment,
  loadEnvironmentFromFile,
} from '../../src/modules/environment.js';
import { dom, setStatus } from '../dom.js';
import { viewport, lighting } from '../store.js';
import { syncRangeVisual } from '../ui/rangeControls.js';
import { setNeutralLightingMode, hasAnyActiveSceneLight } from './lighting.js';

const _texturePresetCache = new Map();

export const TEXTURE_PRESET_IDS = ['checker', 'grid', 'stripes', 'brick', 'wood', 'noise', 'uv'];

export function getTexturePreset(presetId = 'checker') {
  const id = TEXTURE_PRESET_IDS.includes(presetId) ? presetId : 'checker';
  let tex = _texturePresetCache.get(id);
  if (!tex) {
    tex = Texture.createPreset(id);
    _texturePresetCache.set(id, tex);
  }
  return tex;
}

export const proceduralTexture = getTexturePreset('checker');

export function applyEnvironmentPreset(preset = 'none', opts = {}) {
  const scene = viewport.scene;
  if (!scene) return null;
  const prev = scene.environment;
  const prevPreset = scene.environmentPreset || 'none';
  const hadEnv = Boolean(prev) || prevPreset !== 'none';
  if (preset === 'none' || !preset) {
    scene.environment = null;
    scene.environmentPreset = 'none';
    if (opts.intensity !== undefined) scene.environmentIntensity = opts.intensity;
    if (!opts.preserveNeutral && hadEnv && !lighting.neutralMode && !hasAnyActiveSceneLight()) {
      setNeutralLightingMode(true, { silent: true });
    }
  } else {
    lighting.lastEnvPreset = preset;
    const tex = createProceduralEnvironment(preset, 512, 256);
    scene.environment = tex;
    scene.environmentPreset = preset;
    scene.environmentIntensity =
      opts.intensity ?? (scene.environmentIntensity > 0 ? scene.environmentIntensity : 0.65);
    if (!opts.preserveNeutral && lighting.neutralMode) {
      setNeutralLightingMode(false, { silent: true });
    }
  }
  if (prev && prev !== scene.environment && typeof prev.dispose === 'function') {
    prev.dispose();
  }
  if (dom.envPreset) {
    const customOpt = dom.envPreset.querySelector('option[value="custom"]');
    if (customOpt) customOpt.hidden = scene.environmentPreset !== 'custom';
    dom.envPreset.value = scene.environmentPreset || 'none';
  }
  if (dom.envIntensity) {
    dom.envIntensity.value = String(scene.environmentIntensity ?? 0.65);
    syncRangeVisual(dom.envIntensity);
  }
  if (dom.envIntensityVal) dom.envIntensityVal.textContent = (scene.environmentIntensity ?? 0.65).toFixed(2);
  return scene.environment;
}

export async function loadEnvironmentFile(file) {
  if (!file || !viewport.scene) return null;
  setStatus(`Cargando mapa de entorno ${file.name}...`);
  const tex = await loadEnvironmentFromFile(file);
  const prev = viewport.scene.environment;
  viewport.scene.environment = tex;
  viewport.scene.environmentPreset = 'custom';
  if (!(viewport.scene.environmentIntensity > 0)) {
    viewport.scene.environmentIntensity = 1.0;
  }
  if (lighting.neutralMode) {
    setNeutralLightingMode(false, { silent: true });
  }
  if (prev && prev !== tex && typeof prev.dispose === 'function') {
    prev.dispose();
  }
  if (dom.envPreset) {
    const customOpt = dom.envPreset.querySelector('option[value="custom"]');
    if (customOpt) {
      customOpt.hidden = false;
      customOpt.textContent = `Archivo: ${file.name.slice(0, 22)}`;
    }
    dom.envPreset.value = 'custom';
  }
  if (dom.envIntensity) {
    dom.envIntensity.value = String(viewport.scene.environmentIntensity);
    syncRangeVisual(dom.envIntensity);
  }
  if (dom.envIntensityVal) dom.envIntensityVal.textContent = viewport.scene.environmentIntensity.toFixed(2);
  setStatus(`Entorno HDRI/IBL cargado: ${file.name}`);
  return tex;
}
