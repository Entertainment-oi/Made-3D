import { DirectionalLight, PointLight, SpotLight } from '../../made3d.module.js';
import { dom, setStatus } from '../dom.js';
import { viewport, sceneStore, lighting } from '../store.js';
import { selectObject, syncShadowResolutionUI } from '../viewport.js';
import { syncRangeVisual } from '../ui/rangeControls.js';
import { syncSelectedUI } from '../inspectorUI.js';
import { registerUserObject } from './objects.js';

const _savedLightVisibility = new WeakMap();

export function clearNodeLightVisibilityState(node) {
  if (!node) return;
  _savedLightVisibility.delete(node);
}

export function clearDefaultLightVisibilityStates() {
  if (lighting.dirLight) _savedLightVisibility.delete(lighting.dirLight);
  if (lighting.pointLight) _savedLightVisibility.delete(lighting.pointLight);
  if (lighting.ambientLight) _savedLightVisibility.delete(lighting.ambientLight);
}

export function isLightEnabled(light) {
  if (!light) return false;
  if (lighting.neutralMode) {
    if (_savedLightVisibility.has(light)) return Boolean(_savedLightVisibility.get(light));
    if (light.userData?.enabled !== undefined) return Boolean(light.userData.enabled);
    return light.visible !== false;
  }
  if (light.userData?.enabled === false) return false;
  return light.visible !== false;
}

export function setLightVisibility(light, visible) {
  if (!light) return;
  const next = Boolean(visible);
  if (!light.userData) light.userData = {};
  light.userData.enabled = next;
  if (lighting.neutralMode) {
    _savedLightVisibility.set(light, next);
    light.visible = false;
  } else {
    _savedLightVisibility.delete(light);
    light.visible = next;
  }
}

export function captureSceneLightingOverrides() {
  if (!viewport.scene) return null;
  const prevVis = [];
  viewport.scene.traverse((node) => {
    if (!node || !node.isLight) return;
    prevVis.push([node, node.visible]);
    node.visible = isLightEnabled(node);
  });
  return () => {
    for (let i = 0; i < prevVis.length; i++) {
      prevVis[i][0].visible = prevVis[i][1];
    }
  };
}

export function isStageSunActive() {
  const dir = lighting.dirLight;
  return Boolean(dir && isLightEnabled(dir) && Number(dir.intensity || 0) > 0);
}

export function setStageSunEnabled(enabled, { defaultIntensity = 1.2 } = {}) {
  const dir = lighting.dirLight;
  if (!dir) return false;
  const next = Boolean(enabled);
  const wasActive = !lighting.neutralMode && isStageSunActive();
  if (next) {
    if (lighting.neutralMode) {
      setNeutralLightingMode(false, { silent: true });
    }
    setLightVisibility(dir, true);
    if (!(dir.intensity > 0)) {
      dir.intensity = defaultIntensity;
      if (dom.dirIntensity) {
        dom.dirIntensity.value = String(defaultIntensity);
        syncRangeVisual(dom.dirIntensity);
      }
      if (dom.dirIntensityVal) dom.dirIntensityVal.textContent = defaultIntensity.toFixed(1);
    }
    if (!wasActive) {
      if (lighting.shadowsEnabled && !hasAnyActiveShadowCaster()) {
        assignExclusiveShadowCaster(dir);
      } else if (!lighting.shadowsEnabled) {
        dir.castShadow = false;
      }
    }
  } else {
    setLightVisibility(dir, false);
  }
  if (dom.dirEnabled) dom.dirEnabled.checked = !lighting.neutralMode && isStageSunActive();
  if (dom.dirShadows) dom.dirShadows.checked = Boolean(lighting.shadowsEnabled && dir.castShadow);
  syncShadowResolutionUI();
  if (sceneStore.selected === dir) syncSelectedUI();
  return isStageSunActive();
}

export function setGlobalShadowsEnabled(enabled) {
  const next = Boolean(enabled);
  lighting.shadowsEnabled = next;
  if (viewport.renderer) {
    viewport.renderer.shadowsEnabled = next;
  }
  if (next && !hasAnyActiveShadowCaster()) {
    const target = pickShadowFallbackLight();
    if (target) {
      assignExclusiveShadowCaster(target);
    }
  }
  return Boolean(lighting.shadowsEnabled);
}

export function hasAnyActiveShadowCaster() {
  if (!viewport.scene || lighting.neutralMode || !lighting.shadowsEnabled) return false;
  let found = false;
  viewport.scene.traverse((node) => {
    if (found || !node || !node.isLight || node.isAmbientLight) return;
    if (isLightEnabled(node) && Number(node.intensity || 0) > 0 && node.castShadow) {
      found = true;
    }
  });
  return found;
}

export function clearAllSceneShadows() {
  if (!viewport.scene) return;
  viewport.scene.traverse((node) => {
    if (node && node.isLight && !node.isAmbientLight) {
      node.castShadow = false;
    }
  });
}

export function assignExclusiveShadowCaster(targetLight) {
  if (!targetLight || !targetLight.isLight || targetLight.isAmbientLight) return false;
  clearAllSceneShadows();
  targetLight.castShadow = true;
  return true;
}

export function pickShadowFallbackLight() {
  if (!viewport.scene || lighting.neutralMode) return null;
  const sel = sceneStore.selected;
  if (
    sel &&
    sel.isLight &&
    !sel.isAmbientLight &&
    isLightEnabled(sel) &&
    Number(sel.intensity || 0) > 0
  ) {
    return sel;
  }
  const activeUserLights = [];
  viewport.scene.traverse((node) => {
    if (!node || !node.isLight || node.isAmbientLight) return;
    if (!isLightEnabled(node) || !(Number(node.intensity || 0) > 0)) return;
    if (node !== lighting.dirLight && node !== lighting.pointLight) {
      activeUserLights.push(node);
    }
  });
  if (activeUserLights.length) {
    return (
      activeUserLights.find((l) => l.isSpotLight || l.isPointLight) ||
      activeUserLights[0]
    );
  }
  if (lighting.pointLight && isLightEnabled(lighting.pointLight) && Number(lighting.pointLight.intensity || 0) > 0) {
    return lighting.pointLight;
  }
  if (lighting.dirLight && isLightEnabled(lighting.dirLight) && Number(lighting.dirLight.intensity || 0) > 0) {
    return lighting.dirLight;
  }
  return null;
}

export function hasAnyActiveSceneLight() {
  if (!viewport.scene) return false;
  let found = false;
  viewport.scene.traverse((node) => {
    if (found || !node || !node.isLight) return;
    if (isLightEnabled(node) && Number(node.intensity || 0) > 0) {
      found = true;
    }
  });
  return found;
}

export function setNeutralLightingMode(enabled, { silent = false } = {}) {
  const next = Boolean(enabled);
  lighting.neutralMode = next;
  if (viewport.renderer) {
    viewport.renderer.neutralLighting = next;
  }

  if (viewport.scene) {
    viewport.scene.traverse((node) => {
      if (!node || !node.isLight) return;
      if (next) {
        if (!_savedLightVisibility.has(node)) {
          const prev = node.userData?.enabled !== undefined
            ? Boolean(node.userData.enabled)
            : node.visible !== false;
          _savedLightVisibility.set(node, prev);
        }
        node.visible = false;
      } else {
        const prevVis = _savedLightVisibility.has(node)
          ? _savedLightVisibility.get(node)
          : (node.userData?.enabled !== undefined ? Boolean(node.userData.enabled) : node.visible !== false);
        _savedLightVisibility.delete(node);
        node.visible = Boolean(prevVis);
        if (!node.userData) node.userData = {};
        node.userData.enabled = node.visible;
      }
    });
  }

  if (dom.neutralLighting) {
    dom.neutralLighting.checked = next;
  }
  if (dom.dirEnabled) {
    dom.dirEnabled.checked = !next && isStageSunActive();
  }
  if (!silent) {
    if (next) {
      setStatus('Luces desactivadas: vista neutra sin reflejos ni sombras.');
    } else if (!hasAnyActiveSceneLight() && !viewport.scene?.environment) {
      setStatus('Modo neutro desactivado. Sube una luz o elige un HDRI para iluminar la escena.');
    } else {
      setStatus('Luces de la escena activadas.');
    }
  }
  return next;
}

export function addSceneLight(kind = 'point', opts = {}) {
  sceneStore.lightCounter++;
  const n = sceneStore.lightCounter;
  let light;
  if (kind === 'directional') {
    let dirCount = 0;
    viewport.scene?.traverse((node) => { if (node.isDirectionalLight) dirCount++; });
    if (dirCount >= 4) {
      setStatus('Aviso: el motor renderiza hasta 4 soles activos simultáneamente.');
    }
    light = new DirectionalLight(opts.color ?? 0xfff5e4, opts.intensity ?? 1.1);
    light.position.set(opts.x ?? 0, opts.y ?? 0, opts.z ?? 0);
    light.target.set(0, -1, 0);
    light.castShadow = false;
    light.name = opts.name || `Sol ${n + 1}`;
    if (!lighting.dirLight) lighting.dirLight = light;
  } else if (kind === 'spot') {
    let spotCount = 0;
    viewport.scene?.traverse((node) => { if (node.isSpotLight) spotCount++; });
    if (spotCount >= 4) {
      setStatus('Aviso: el motor renderiza hasta 4 luces direccionales activas simultáneamente.');
    }
    light = new SpotLight(
      opts.color ?? 0xfff1d6,
      opts.intensity ?? 14,
      opts.distance ?? 18,
      opts.angle ?? Math.PI / 6,
      opts.penumbra ?? 0.3,
      opts.decay ?? 2
    );
    light.position.set(opts.x ?? 0, opts.y ?? 0, opts.z ?? 0);
    if (opts.rotation) {
      light.rotation.set(opts.rotation[0], opts.rotation[1], opts.rotation[2]);
    }
    light.name = opts.name || `Luz direccional ${n + 1}`;
  } else {
    let ptCount = 0;
    viewport.scene?.traverse((node) => { if (node.isPointLight) ptCount++; });
    if (ptCount >= 4) {
      setStatus('Aviso: el motor renderiza hasta 4 luces puntuales activas simultáneamente.');
    }
    light = new PointLight(opts.color ?? 0xffe4b5, opts.intensity ?? 8, opts.distance ?? 10, opts.decay ?? 2);
    light.position.set(opts.x ?? 0, opts.y ?? 0, opts.z ?? 0);
    light.name = opts.name || `Luz puntual ${n + 1}`;
    if (!lighting.pointLight) lighting.pointLight = light;
  }

  if (lighting.neutralMode) {
    setNeutralLightingMode(false, { silent: true });
  }
  if (lighting.shadowsEnabled && !hasAnyActiveShadowCaster()) {
    assignExclusiveShadowCaster(light);
  }
  registerUserObject(light, light.name, opts.recordHistory !== false);
  if (opts.select !== false) selectObject(light);
  setStatus(`${light.name} añadida. Toca "Objeto → Luz" para editar color, alcance e intensidad.`);
  return light;
}
