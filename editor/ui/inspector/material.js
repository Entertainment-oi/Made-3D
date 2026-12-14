import { Texture, loadKTX2Loader } from '../../../made3d.module.js';
import { applyMaterialType } from '../../../src/modules/stylized.js';
import { dom, setStatus } from '../../dom.js';
import { viewport, sceneStore } from '../../store.js';
import { getTexturePreset } from '../../sceneActions.js';
import { recordAutoKeyframeIfNeeded, bindAutoKeyframeControl } from '../../animationController.js';
import { syncRangeVisual } from '../rangeControls.js';
import { openMediaEditorForNode } from '../../ioActions.js';
import { markFilePickerOpen, setFileImportBusy } from '../pwa.js';
import { closeAllPopovers } from '../popovers.js';
import {
  listShaders,
  findShaderById,
  assignShaderToObject,
  removeShaderFromObject,
  assignShaderToScene,
  convertObjectToNodeShader,
  getObjectShaderId,
  getSceneMeshCount,
  isShaderAppliedToWholeScene,
} from '../../shader/shaderLibrary.js';
import { openShaderEditorForObject, syncShaderUI } from '../../shaderController.js';

export const PRESET_TEX_NAMES = {
  checker: 'Tablero',
  grid: 'Cuadrícula',
  stripes: 'Rayas',
  brick: 'Ladrillo',
  wood: 'Madera',
  noise: 'Piedra / Ruido',
  uv: 'Guía UV',
};

const forEachMat = (fn) => sceneStore.selected?.collectMaterials?.().forEach(fn);

function getMaterialAlphaMode(mat) {
  if (!mat) return 'opaque';
  if (mat.softCutout) return 'soft-cutout';
  if (mat.transparent) return 'blend';
  if ((mat.alphaTest ?? 0) > 0) return 'mask';
  return 'opaque';
}

function syncAlphaSurfaceControls(mat, { respectFocus = false } = {}) {
  const mode = getMaterialAlphaMode(mat);
  const cutoff = Number.isFinite(+mat?.alphaTest) ? +mat.alphaTest : 0;
  const hasCutoff = cutoff > 0 || mode === 'mask' || mode === 'soft-cutout';
  if (dom.rowMatAlphaMode) dom.rowMatAlphaMode.hidden = false;
  if (dom.matAlphaMode && (!respectFocus || document.activeElement !== dom.matAlphaMode)) {
    dom.matAlphaMode.value = mode;
  }
  if (dom.rowMatAlphaTest) dom.rowMatAlphaTest.hidden = !hasCutoff;
  const displayCutoff = Math.max(0.01, Math.min(0.99, cutoff > 0 ? cutoff : 0.5));
  if (dom.matAlphaTest && (!respectFocus || document.activeElement !== dom.matAlphaTest)) {
    dom.matAlphaTest.value = String(displayCutoff);
    syncRangeVisual(dom.matAlphaTest);
  }
  if (dom.matAlphaTestVal) dom.matAlphaTestVal.textContent = displayCutoff.toFixed(2);
  const sideVal = mat?.side === 'back' || mat?.side === 'double' ? mat.side : 'front';
  if (dom.matSide && (!respectFocus || document.activeElement !== dom.matSide)) {
    dom.matSide.value = sideVal;
  }
}

export function syncMaterialTextureUI(mat) {
  const tex = mat?.map || null;
  const presetId = tex?.userData?.presetId;
  const isKnownPreset = Boolean(presetId && presetId in PRESET_TEX_NAMES);
  const value = !tex ? 'none' : isKnownPreset ? presetId : 'custom';

  if (dom.matTexturePreset && document.activeElement !== dom.matTexturePreset) {
    dom.matTexturePreset.value = value;
  }
  if (dom.matTextureState) {
    if (!tex) {
      dom.matTextureState.textContent = 'Sin textura';
    } else if (isKnownPreset) {
      dom.matTextureState.textContent = PRESET_TEX_NAMES[presetId];
    } else {
      dom.matTextureState.textContent = tex.userData?.customName || tex.name || 'Imagen cargada';
    }
  }
  if (dom.btnMatTextureClear) {
    dom.btnMatTextureClear.hidden = !tex;
  }
  if (dom.btnMatEditMedia) {
    const sel = sceneStore.selected;
    dom.btnMatEditMedia.hidden = !Boolean(sel?.userData?.imageMedia || sel?.userData?.videoMedia);
  }
}

export function syncMaterialPbrMapsUI(mat) {
  if (!mat || mat.type !== 'standard') return;
  const slots = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'];
  for (const slot of slots) {
    const chip = document.querySelector(`[data-mat-map="${slot}"]`);
    const stateEl = document.querySelector(`[data-map-state="${slot}"]`);
    const clearBtn = document.querySelector(`[data-mat-map-clear="${slot}"]`);
    const directTex = mat[slot];
    const packedOrm = !directTex && (slot === 'roughnessMap' || slot === 'metalnessMap') ? mat.metallicRoughnessMap : null;
    const active = Boolean(directTex || packedOrm);
    if (chip) chip.classList.toggle('has-map', active);
    if (stateEl) stateEl.textContent = directTex ? 'OK' : packedOrm ? 'ORM' : '—';
    if (clearBtn) clearBtn.hidden = !directTex;
  }
}

export function syncNodeShaderStatusUI(mat) {
  const isNode = Boolean(mat?.isNodeShaderMaterial);
  const sid = isNode ? (mat.shaderId || getObjectShaderId(sceneStore.selected) || '') : '';
  const asset = sid ? findShaderById(sid) : null;
  const shaderName = asset?.name || mat?.shaderName || mat?.name || 'Personalizado';

  if (dom.matNodeStatusBar) {
    dom.matNodeStatusBar.classList.toggle('is-assigned', isNode);
  }
  if (dom.matNodeStatusText) {
    dom.matNodeStatusText.textContent = isNode ? `Shader: ${shaderName}` : 'Sin shader';
  }
  if (dom.btnMatRemoveShader) {
    dom.btnMatRemoveShader.disabled = !isNode;
  }
  if (dom.btnMatApplyShaderScene) {
    const activeSid = sid || dom.matNodeShaderSelect?.value || '';
    dom.btnMatApplyShaderScene.disabled =
      !activeSid || isShaderAppliedToWholeScene(activeSid) || getSceneMeshCount() === 0;
  }
}

export function syncAnimatedMaterialControls(mat) {
  const shaderType = mat.type || 'standard';
  if (mat.color && dom.matColor && document.activeElement !== dom.matColor) {
    dom.matColor.value = mat.color.getStyle();
  }
  syncMaterialTextureUI(mat);

  const displayShininess = typeof mat.getShininess === 'function' ? mat.getShininess() : (mat.shininess ?? 0);
  if (dom.matShininess && document.activeElement !== dom.matShininess) {
    dom.matShininess.value = String(displayShininess);
    syncRangeVisual(dom.matShininess);
  }
  if (dom.matShininessVal) dom.matShininessVal.textContent = String(Math.round(displayShininess));

  const specVal = Number.isFinite(+mat.specular) ? +mat.specular : 1;
  if (dom.matSpecular && document.activeElement !== dom.matSpecular) {
    dom.matSpecular.value = String(specVal);
    syncRangeVisual(dom.matSpecular);
  }
  if (dom.matSpecularVal) dom.matSpecularVal.textContent = specVal.toFixed(2);

  if (shaderType === 'standard') {
    const rVal = mat.roughness ?? 1;
    const mVal = mat.metalness ?? 0;
    const nVal = mat.normalScale?.x ?? 1;
    const aoVal = mat.aoMapIntensity ?? 1;
    const envVal = mat.envMapIntensity ?? 1;
    if (dom.matRoughness && document.activeElement !== dom.matRoughness) {
      dom.matRoughness.value = String(rVal);
      syncRangeVisual(dom.matRoughness);
    }
    if (dom.matRoughnessVal) dom.matRoughnessVal.textContent = rVal.toFixed(2);
    if (dom.matMetalness && document.activeElement !== dom.matMetalness) {
      dom.matMetalness.value = String(mVal);
      syncRangeVisual(dom.matMetalness);
    }
    if (dom.matMetalnessVal) dom.matMetalnessVal.textContent = mVal.toFixed(2);
    if (dom.matNormalScale && document.activeElement !== dom.matNormalScale) {
      dom.matNormalScale.value = String(nVal);
      syncRangeVisual(dom.matNormalScale);
    }
    if (dom.matNormalScaleVal) dom.matNormalScaleVal.textContent = nVal.toFixed(2);
    if (dom.matAoIntensity && document.activeElement !== dom.matAoIntensity) {
      dom.matAoIntensity.value = String(aoVal);
      syncRangeVisual(dom.matAoIntensity);
    }
    if (dom.matAoIntensityVal) dom.matAoIntensityVal.textContent = aoVal.toFixed(2);
    if (dom.matEnvIntensity && document.activeElement !== dom.matEnvIntensity) {
      dom.matEnvIntensity.value = String(envVal);
      syncRangeVisual(dom.matEnvIntensity);
    }
    if (dom.matEnvIntensityVal) dom.matEnvIntensityVal.textContent = envVal.toFixed(2);
    syncMaterialPbrMapsUI(mat);
  }

  syncAlphaSurfaceControls(mat, { respectFocus: true });
  const op = mat.opacity ?? 1;
  if (dom.matOpacity && document.activeElement !== dom.matOpacity) {
    dom.matOpacity.value = String(op);
    syncRangeVisual(dom.matOpacity);
  }
  if (dom.matOpacityVal) dom.matOpacityVal.textContent = op.toFixed(2);
  if (dom.matWireframe && document.activeElement !== dom.matWireframe) {
    dom.matWireframe.checked = Boolean(mat.wireframe);
  }

  if (shaderType === 'toon') {
    const st = mat.steps ?? 3;
    const ink = mat.inkWidth ?? 0.22;
    const rim = mat.rimStrength ?? 0.7;
    if (dom.matToonSteps && document.activeElement !== dom.matToonSteps) {
      dom.matToonSteps.value = String(st);
      syncRangeVisual(dom.matToonSteps);
    }
    if (dom.matToonStepsVal) dom.matToonStepsVal.textContent = String(Math.round(st));
    if (dom.matToonInk && document.activeElement !== dom.matToonInk) {
      dom.matToonInk.value = String(ink);
      syncRangeVisual(dom.matToonInk);
    }
    if (dom.matToonInkVal) dom.matToonInkVal.textContent = ink.toFixed(2);
    if (dom.matToonRim && document.activeElement !== dom.matToonRim) {
      dom.matToonRim.value = String(rim);
      syncRangeVisual(dom.matToonRim);
    }
    if (dom.matToonRimVal) dom.matToonRimVal.textContent = rim.toFixed(2);
    if (mat.shadowColor && dom.matToonShadow && document.activeElement !== dom.matToonShadow) {
      dom.matToonShadow.value = mat.shadowColor.getStyle();
    }
  } else if (shaderType === 'hologram') {
    const den = mat.scanlineDensity ?? 18;
    const gl = mat.glitchStrength ?? 0.35;
    if (dom.matHoloDensity && document.activeElement !== dom.matHoloDensity) {
      dom.matHoloDensity.value = String(den);
      syncRangeVisual(dom.matHoloDensity);
    }
    if (dom.matHoloDensityVal) dom.matHoloDensityVal.textContent = String(Math.round(den));
    if (dom.matHoloGlitch && document.activeElement !== dom.matHoloGlitch) {
      dom.matHoloGlitch.value = String(gl);
      syncRangeVisual(dom.matHoloGlitch);
    }
    if (dom.matHoloGlitchVal) dom.matHoloGlitchVal.textContent = gl.toFixed(2);
  } else if (shaderType === 'matcap') {
    const gloss = mat.glossiness ?? 0.55;
    const metal = mat.metalness ?? 0.25;
    if (dom.matMatcapGloss && document.activeElement !== dom.matMatcapGloss) {
      dom.matMatcapGloss.value = String(gloss);
      syncRangeVisual(dom.matMatcapGloss);
    }
    if (dom.matMatcapGlossVal) dom.matMatcapGlossVal.textContent = gloss.toFixed(2);
    if (dom.matMatcapMetal && document.activeElement !== dom.matMatcapMetal) {
      dom.matMatcapMetal.value = String(metal);
      syncRangeVisual(dom.matMatcapMetal);
    }
    if (dom.matMatcapMetalVal) dom.matMatcapMetalVal.textContent = metal.toFixed(2);
  } else if (shaderType === 'fresnel') {
    const fi = mat.fresnelIntensity ?? 1.6;
    const ir = mat.iridescence ?? 0.55;
    if (dom.matFresnelIntensity && document.activeElement !== dom.matFresnelIntensity) {
      dom.matFresnelIntensity.value = String(fi);
      syncRangeVisual(dom.matFresnelIntensity);
    }
    if (dom.matFresnelIntensityVal) dom.matFresnelIntensityVal.textContent = fi.toFixed(2);
    if (dom.matFresnelIrid && document.activeElement !== dom.matFresnelIrid) {
      dom.matFresnelIrid.value = String(ir);
      syncRangeVisual(dom.matFresnelIrid);
    }
    if (dom.matFresnelIridVal) dom.matFresnelIridVal.textContent = ir.toFixed(2);
    if (mat.rimColor && dom.matFresnelRim && document.activeElement !== dom.matFresnelRim) {
      dom.matFresnelRim.value = mat.rimColor.getStyle();
    }
  } else if (shaderType === 'dissolve') {
    const autoAnim = mat.autoAnimate !== false;
    if (dom.matDissolveAuto && document.activeElement !== dom.matDissolveAuto) {
      dom.matDissolveAuto.checked = autoAnim;
    }
    if (dom.rowDissolveProgress) dom.rowDissolveProgress.hidden = autoAnim;
    const prog = mat.progress ?? 0.35;
    if (dom.matDissolveProgress && document.activeElement !== dom.matDissolveProgress) {
      dom.matDissolveProgress.value = String(prog);
      syncRangeVisual(dom.matDissolveProgress);
    }
    if (dom.matDissolveProgressVal) dom.matDissolveProgressVal.textContent = prog.toFixed(2);
    if (mat.edgeColor && dom.matDissolveEdge && document.activeElement !== dom.matDissolveEdge) {
      dom.matDissolveEdge.value = mat.edgeColor.getStyle();
    }
  } else if (shaderType === 'mirror') {
    const refl = mat.reflectivity ?? 0.92;
    const rough = mat.roughness ?? 0.02;
    const fres = mat.fresnel ?? 0.35;
    const dist = mat.distortion ?? 0.0;
    if (dom.matMirrorReflectivity && document.activeElement !== dom.matMirrorReflectivity) {
      dom.matMirrorReflectivity.value = String(refl);
      syncRangeVisual(dom.matMirrorReflectivity);
    }
    if (dom.matMirrorReflectivityVal) dom.matMirrorReflectivityVal.textContent = refl.toFixed(2);
    if (dom.matMirrorRoughness && document.activeElement !== dom.matMirrorRoughness) {
      dom.matMirrorRoughness.value = String(rough);
      syncRangeVisual(dom.matMirrorRoughness);
    }
    if (dom.matMirrorRoughnessVal) dom.matMirrorRoughnessVal.textContent = rough.toFixed(2);
    if (dom.matMirrorFresnel && document.activeElement !== dom.matMirrorFresnel) {
      dom.matMirrorFresnel.value = String(fres);
      syncRangeVisual(dom.matMirrorFresnel);
    }
    if (dom.matMirrorFresnelVal) dom.matMirrorFresnelVal.textContent = fres.toFixed(2);
    if (dom.matMirrorDistortion && document.activeElement !== dom.matMirrorDistortion) {
      dom.matMirrorDistortion.value = String(dist);
      syncRangeVisual(dom.matMirrorDistortion);
    }
    if (dom.matMirrorDistortionVal) dom.matMirrorDistortionVal.textContent = dist.toFixed(2);
    if (dom.matMirrorMode && document.activeElement !== dom.matMirrorMode) {
      dom.matMirrorMode.value = mat.reflectionMode || 'auto';
    }
    if (dom.matMirrorResolution && document.activeElement !== dom.matMirrorResolution) {
      dom.matMirrorResolution.value = String(mat.resolution ?? 512);
    }
  } else if (shaderType === 'node_shader') {
    const sid = mat.shaderId || getObjectShaderId(sceneStore.selected) || '';
    if (dom.matNodeShaderSelect && document.activeElement !== dom.matNodeShaderSelect && sid) {
      dom.matNodeShaderSelect.value = sid;
    }
  }
  syncNodeShaderStatusUI(mat);
}

export function syncMaterialInspectorControls(mat) {
  if (!dom.matShaderType) return;
  const shaderType = mat.type || 'standard';
  dom.matShaderType.value = [...dom.matShaderType.options].some((opt) => opt.value === shaderType)
    ? shaderType
    : 'standard';
  if (mat.color) dom.matColor.value = mat.color.getStyle();

  const isStandard = shaderType === 'standard';
  const hasPbr = isStandard && Boolean(mat.hasPbr);
  const showShininess = (isStandard && !hasPbr) || shaderType === 'toon' || shaderType === 'dissolve' || shaderType === 'mirror';
  const showSpecular = isStandard || shaderType === 'toon' || shaderType === 'dissolve' || shaderType === 'mirror';
  dom.rowMatShininess.hidden = !showShininess;
  const displayShininess = typeof mat.getShininess === 'function' ? mat.getShininess() : (mat.shininess ?? 0);
  dom.matShininess.value = displayShininess;
  dom.matShininessVal.textContent = String(Math.round(displayShininess));

  if (dom.rowMatSpecular) dom.rowMatSpecular.hidden = !showSpecular;
  const specVal = Number.isFinite(+mat.specular) ? +mat.specular : 1;
  if (dom.matSpecular) dom.matSpecular.value = String(specVal);
  if (dom.matSpecularVal) dom.matSpecularVal.textContent = specVal.toFixed(2);

  if (dom.matPbrBlock) dom.matPbrBlock.hidden = !isStandard;
  if (isStandard) {
    if (dom.matPbr) dom.matPbr.checked = hasPbr;
    if (dom.matPbrControls) dom.matPbrControls.hidden = !hasPbr;
    const rVal = mat.roughness ?? 1;
    const mVal = mat.metalness ?? 0;
    const nVal = mat.normalScale?.x ?? 1;
    const aoVal = mat.aoMapIntensity ?? 1;
    const envVal = mat.envMapIntensity ?? 1;
    if (dom.matRoughness) dom.matRoughness.value = rVal;
    if (dom.matRoughnessVal) dom.matRoughnessVal.textContent = rVal.toFixed(2);
    if (dom.matMetalness) dom.matMetalness.value = mVal;
    if (dom.matMetalnessVal) dom.matMetalnessVal.textContent = mVal.toFixed(2);
    if (dom.matNormalScale) dom.matNormalScale.value = nVal;
    if (dom.matNormalScaleVal) dom.matNormalScaleVal.textContent = nVal.toFixed(2);
    if (dom.matAoIntensity) dom.matAoIntensity.value = aoVal;
    if (dom.matAoIntensityVal) dom.matAoIntensityVal.textContent = aoVal.toFixed(2);
    if (dom.matEnvIntensity) dom.matEnvIntensity.value = envVal;
    if (dom.matEnvIntensityVal) dom.matEnvIntensityVal.textContent = envVal.toFixed(2);

    syncMaterialPbrMapsUI(mat);
  }

  syncAlphaSurfaceControls(mat);
  dom.matOpacity.value = mat.opacity ?? 1;
  dom.matOpacityVal.textContent = (mat.opacity ?? 1).toFixed(2);
  syncMaterialTextureUI(mat);
  dom.matWireframe.checked = Boolean(mat.wireframe);

  const groups = dom.shaderParams.querySelectorAll('.shader-param-group');
  let hasGroup = false;
  groups.forEach((g) => {
    const active = g.dataset.shaderGroup === shaderType;
    g.hidden = !active;
    if (active) hasGroup = true;
  });
  dom.shaderParams.hidden = !hasGroup;

  if (shaderType === 'toon') {
    dom.matToonSteps.value = mat.steps ?? 3;
    dom.matToonStepsVal.textContent = String(Math.round(mat.steps ?? 3));
    dom.matToonInk.value = mat.inkWidth ?? 0.22;
    dom.matToonInkVal.textContent = (mat.inkWidth ?? 0.22).toFixed(2);
    dom.matToonRim.value = mat.rimStrength ?? 0.7;
    dom.matToonRimVal.textContent = (mat.rimStrength ?? 0.7).toFixed(2);
    if (mat.shadowColor) dom.matToonShadow.value = mat.shadowColor.getStyle();
  } else if (shaderType === 'hologram') {
    dom.matHoloDensity.value = mat.scanlineDensity ?? 18;
    dom.matHoloDensityVal.textContent = String(Math.round(mat.scanlineDensity ?? 18));
    dom.matHoloGlitch.value = mat.glitchStrength ?? 0.35;
    dom.matHoloGlitchVal.textContent = (mat.glitchStrength ?? 0.35).toFixed(2);
  } else if (shaderType === 'matcap') {
    dom.matMatcapGloss.value = mat.glossiness ?? 0.55;
    dom.matMatcapGlossVal.textContent = (mat.glossiness ?? 0.55).toFixed(2);
    dom.matMatcapMetal.value = mat.metalness ?? 0.25;
    dom.matMatcapMetalVal.textContent = (mat.metalness ?? 0.25).toFixed(2);
  } else if (shaderType === 'fresnel') {
    dom.matFresnelIntensity.value = mat.fresnelIntensity ?? 1.6;
    dom.matFresnelIntensityVal.textContent = (mat.fresnelIntensity ?? 1.6).toFixed(2);
    dom.matFresnelIrid.value = mat.iridescence ?? 0.55;
    dom.matFresnelIridVal.textContent = (mat.iridescence ?? 0.55).toFixed(2);
    if (mat.rimColor) dom.matFresnelRim.value = mat.rimColor.getStyle();
  } else if (shaderType === 'dissolve') {
    const autoAnim = mat.autoAnimate !== false;
    dom.matDissolveAuto.checked = autoAnim;
    dom.rowDissolveProgress.hidden = autoAnim;
    dom.matDissolveProgress.value = mat.progress ?? 0.35;
    dom.matDissolveProgressVal.textContent = (mat.progress ?? 0.35).toFixed(2);
    if (mat.edgeColor) dom.matDissolveEdge.value = mat.edgeColor.getStyle();
  } else if (shaderType === 'mirror') {
    const refl = mat.reflectivity ?? 0.92;
    const rough = mat.roughness ?? 0.02;
    const fres = mat.fresnel ?? 0.35;
    const dist = mat.distortion ?? 0.0;
    if (dom.matMirrorReflectivity) dom.matMirrorReflectivity.value = String(refl);
    if (dom.matMirrorReflectivityVal) dom.matMirrorReflectivityVal.textContent = refl.toFixed(2);
    if (dom.matMirrorRoughness) dom.matMirrorRoughness.value = String(rough);
    if (dom.matMirrorRoughnessVal) dom.matMirrorRoughnessVal.textContent = rough.toFixed(2);
    if (dom.matMirrorFresnel) dom.matMirrorFresnel.value = String(fres);
    if (dom.matMirrorFresnelVal) dom.matMirrorFresnelVal.textContent = fres.toFixed(2);
    if (dom.matMirrorDistortion) dom.matMirrorDistortion.value = String(dist);
    if (dom.matMirrorDistortionVal) dom.matMirrorDistortionVal.textContent = dist.toFixed(2);
    if (dom.matMirrorMode) dom.matMirrorMode.value = mat.reflectionMode || 'auto';
    if (dom.matMirrorResolution) dom.matMirrorResolution.value = String(mat.resolution ?? 512);
  } else if (shaderType === 'node_shader' && dom.matNodeShaderSelect) {
    const shaders = listShaders();
    const activeSid = mat.shaderId || getObjectShaderId(sceneStore.selected) || '';
    dom.matNodeShaderSelect.innerHTML = '';
    if (!shaders.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Nuevo shader al abrir editor';
      dom.matNodeShaderSelect.appendChild(opt);
      dom.matNodeShaderSelect.disabled = true;
    } else {
      dom.matNodeShaderSelect.disabled = false;
      for (const s of shaders) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.name;
        opt.selected = s.id === activeSid;
        dom.matNodeShaderSelect.appendChild(opt);
      }
    }
  }
  syncNodeShaderStatusUI(mat);
}

export function bindMaterialInspectorControls({ onSyncSelectedUI } = {}) {
  const getSelected = () => sceneStore.selected;

  dom.matShaderType?.addEventListener('change', (e) => {
    if (!sceneStore.selected) return;
    if (e.target.value === 'node_shader') {
      const asset = convertObjectToNodeShader(sceneStore.selected, 'principled');
      syncShaderUI?.({ fit: false });
      onSyncSelectedUI?.();
      setStatus(`Material de nodos "${asset?.name || 'Personalizado'}" asignado.`);
      return;
    }
    applyMaterialType(sceneStore.selected, e.target.value);
    syncShaderUI?.({ fit: false });
    onSyncSelectedUI?.();
  });

  dom.matNodeShaderSelect?.addEventListener('change', (e) => {
    const target = sceneStore.selected;
    const shaderId = e.target.value;
    if (!target || !shaderId) return;
    assignShaderToObject(target, shaderId);
    onSyncSelectedUI?.();
    syncShaderUI?.({ fit: false });
    setStatus('Shader de nodos asignado al objeto.');
  });

  dom.btnMatOpenShaderEditor?.addEventListener('click', () => {
    const target = sceneStore.selected;
    if (!target) return;
    closeAllPopovers();
    openShaderEditorForObject(target);
  });

  dom.btnMatRemoveShader?.addEventListener('click', () => {
    const target = sceneStore.selected;
    if (!target) return;
    const sid = getObjectShaderId(target);
    let removed = 0;
    if (sid) {
      removed = removeShaderFromObject(target, sid);
    } else {
      const mat = target.getPrimaryMaterial?.();
      if (mat?.isNodeShaderMaterial) {
        applyMaterialType(target, 'standard');
        removed = 1;
      }
    }
    if (removed > 0) {
      onSyncSelectedUI?.();
      syncShaderUI?.({ fit: false });
      setStatus(`Shader quitado de ${target.name || 'objeto'}.`);
    }
  });

  dom.btnMatApplyShaderScene?.addEventListener('click', () => {
    const target = sceneStore.selected;
    const sid = dom.matNodeShaderSelect?.value || getObjectShaderId(target);
    if (!sid) {
      setStatus('Selecciona o crea primero un shader de nodos.', true);
      return;
    }
    const count = assignShaderToScene(sid);
    onSyncSelectedUI?.();
    syncShaderUI?.({ fit: false });
    setStatus(count > 0 ? `Shader aplicado a ${count} mallas de la escena.` : 'No hay mallas en la escena.', count === 0);
  });
  dom.matColor?.addEventListener('input', (e) => forEachMat((mat) => { if (mat.color) mat.color.set(e.target.value); }));
  bindAutoKeyframeControl(dom.matColor, getSelected, 'material.color');

  dom.matShininess?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    dom.matShininessVal.textContent = String(val);
    forEachMat((mat) => {
      if (typeof mat.setShininess === 'function') mat.setShininess(val);
      else mat.shininess = val;
    });
  });
  bindAutoKeyframeControl(dom.matShininess, getSelected, 'material.shininess');

  dom.matSpecular?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    if (dom.matSpecularVal) dom.matSpecularVal.textContent = val.toFixed(2);
    forEachMat((mat) => { mat.specular = val; });
  });
  bindAutoKeyframeControl(dom.matSpecular, getSelected, 'material.specular');

  dom.matPbr?.addEventListener('change', (e) => {
    const enabled = e.target.checked;
    forEachMat((mat) => { if (typeof mat.setHasPbr === 'function') mat.setHasPbr(enabled); });
    onSyncSelectedUI?.();
  });
  dom.matRoughness?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    if (dom.matRoughnessVal) dom.matRoughnessVal.textContent = val.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'standard') mat.roughness = val; });
  });
  bindAutoKeyframeControl(dom.matRoughness, getSelected, 'material.roughness');

  dom.matMetalness?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    if (dom.matMetalnessVal) dom.matMetalnessVal.textContent = val.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'standard') mat.metalness = val; });
  });
  bindAutoKeyframeControl(dom.matMetalness, getSelected, 'material.metalness');

  dom.matNormalScale?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    if (dom.matNormalScaleVal) dom.matNormalScaleVal.textContent = val.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'standard' && mat.normalScale) mat.normalScale.set(val, val); });
  });
  bindAutoKeyframeControl(dom.matNormalScale, getSelected, 'material.normalScale');

  dom.matAoIntensity?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    if (dom.matAoIntensityVal) dom.matAoIntensityVal.textContent = val.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'standard') mat.aoMapIntensity = val; });
  });
  bindAutoKeyframeControl(dom.matAoIntensity, getSelected, 'material.aoMapIntensity');

  dom.matEnvIntensity?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    if (dom.matEnvIntensityVal) dom.matEnvIntensityVal.textContent = val.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'standard') mat.envMapIntensity = val; });
  });
  bindAutoKeyframeControl(dom.matEnvIntensity, getSelected, 'material.envMapIntensity');

  {
    let pendingMapSlot = 'map';

    dom.matTexturePreset?.addEventListener('change', (e) => {
      const val = e.target.value;
      const target = sceneStore.selected;
      if (!target || val === 'custom') return;
      const tex = val === 'none' ? null : getTexturePreset(val);
      forEachMat((mat) => {
        if ('map' in mat) mat.map = tex;
      });
      onSyncSelectedUI?.();
      recordAutoKeyframeIfNeeded([target], { properties: ['material.map'] });
      setStatus(tex ? `Textura "${PRESET_TEX_NAMES[val] || val}" aplicada.` : 'Textura eliminada.');
    });

    dom.btnMatTextureUpload?.addEventListener('click', () => {
      if (!sceneStore.selected) return;
      pendingMapSlot = 'map';
      markFilePickerOpen();
      dom.matMapFileInput?.click();
    });

    dom.btnMatTextureClear?.addEventListener('click', () => {
      const target = sceneStore.selected;
      if (!target) return;
      forEachMat((mat) => {
        if ('map' in mat) mat.map = null;
      });
      onSyncSelectedUI?.();
      recordAutoKeyframeIfNeeded([target], { properties: ['material.map'] });
      setStatus('Textura eliminada.');
    });

    dom.btnMatEditMedia?.addEventListener('click', () => {
      const target = sceneStore.selected;
      if (!target) return;
      void openMediaEditorForNode(target);
    });

    document.querySelectorAll('[data-mat-map]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!sceneStore.selected) return;
        pendingMapSlot = btn.dataset.matMap;
        markFilePickerOpen();
        dom.matMapFileInput?.click();
      });
    });
    document.querySelectorAll('[data-mat-map-clear]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = sceneStore.selected;
        if (!target) return;
        const slot = btn.dataset.matMapClear;
        forEachMat((mat) => {
          if (slot in mat && (mat.type === 'standard' || slot === 'map')) {
            mat[slot] = null;
          }
        });
        onSyncSelectedUI?.();
        recordAutoKeyframeIfNeeded([target], { properties: [`material.${slot}`] });
        setStatus(`Mapa "${slot}" eliminado.`);
      });
    });
    dom.matMapFileInput?.addEventListener('change', async (e) => {
      const input = e.target;
      const file = input?.files?.[0];
      const target = sceneStore.selected;
      if (!file || !target) {
        if (input) input.value = '';
        return;
      }
      const slot = pendingMapSlot || 'map';
      const colorSpace = slot === 'map' || slot === 'emissiveMap' ? 'srgb' : 'linear';

      const applyLoadedTexture = (tex, extraInfo = '') => {
        target.collectMaterials?.().forEach((mat) => {
          if (slot in mat && (mat.type === 'standard' || slot === 'map')) {
            mat[slot] = tex;
            if (
              mat.type === 'standard' &&
              slot !== 'map' &&
              slot !== 'emissiveMap' &&
              typeof mat.setHasPbr === 'function' &&
              !mat.hasPbr
            ) {
              mat.setHasPbr(true);
            }
            if (
              slot === 'emissiveMap' &&
              mat.emissive &&
              mat.emissive.r === 0 &&
              mat.emissive.g === 0 &&
              mat.emissive.b === 0
            ) {
              mat.emissive.set(0xffffff);
            }
          }
        });
        if (sceneStore.selected === target) onSyncSelectedUI?.();
        recordAutoKeyframeIfNeeded([target], { properties: [`material.${slot}`] });
        setStatus(`Textura "${file.name}" aplicada${slot === 'map' ? '' : ` a ${slot}`}${extraInfo}.`);
      };

      setFileImportBusy(true);
      try {
        if (/\.ktx2$/i.test(file.name)) {
          setStatus(`Transcodificando textura KTX2: ${file.name}...`);
          try {
            if (!viewport.ktx2Loader) {
              const { KTX2Loader } = await loadKTX2Loader();
              viewport.ktx2Loader = new KTX2Loader().detectSupport(viewport.renderer);
            }
            const tex = await viewport.ktx2Loader.loadFile(file, { colorSpace });
            tex.name = file.name;
            tex.userData = { ...(tex.userData || {}), customName: file.name };
            const fmtTag = tex.compressed ? 'comprimida GPU' : 'RGBA32';
            applyLoadedTexture(tex, ` (${tex.width || 0}×${tex.height || 0}, ${fmtTag})`);
          } catch (err) {
            setStatus(`Error al cargar KTX2 "${file.name}": ${err?.message || err}`, true);
          }
          return;
        }

        await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => {
            const img = new Image();
            img.onload = () => {
              const tex = new Texture(img, {
                width: img.naturalWidth || img.width,
                height: img.naturalHeight || img.height,
                colorSpace,
                name: file.name,
                userData: { customName: file.name },
              });
              tex.needsUpdate = true;
              applyLoadedTexture(tex);
              resolve();
            };
            img.onerror = () => {
              setStatus(`No se pudo decodificar la imagen "${file.name}".`, true);
              resolve();
            };
            img.src = reader.result;
          };
          reader.onerror = () => {
            setStatus(`Error leyendo "${file.name}".`, true);
            resolve();
          };
          reader.readAsDataURL(file);
        });
      } finally {
        setFileImportBusy(false);
        if (input) input.value = '';
      }
    });
  }

  dom.matAlphaMode?.addEventListener('change', (e) => {
    const target = sceneStore.selected;
    if (!target) return;
    const mode = e.target.value;
    forEachMat((mat) => {
      if (mode === 'opaque') {
        mat.softCutout = false;
        mat.transparent = false;
        if (mat.depthWrite === false) mat.depthWrite = undefined;
        if ('alphaTest' in mat) mat.alphaTest = 0;
        if ((mat.opacity ?? 1) < 0.999) {
          if (typeof mat.setOpacity === 'function') mat.setOpacity(1);
          else mat.opacity = 1;
        }
      } else if (mode === 'mask') {
        mat.softCutout = false;
        mat.transparent = false;
        if (mat.depthWrite === false) mat.depthWrite = undefined;
        if ('alphaTest' in mat) {
          mat.alphaTest = (mat.alphaTest ?? 0) > 0 ? mat.alphaTest : 0.5;
        }
      } else if (mode === 'soft-cutout') {
        mat.softCutout = true;
        mat.transparent = false;
        if (mat.depthWrite === false) mat.depthWrite = undefined;
        if ('alphaTest' in mat) {
          mat.alphaTest = (mat.alphaTest ?? 0) > 0 ? mat.alphaTest : 0.5;
        }
      } else if (mode === 'blend') {
        mat.softCutout = false;
        mat.transparent = true;
        if ('alphaTest' in mat) mat.alphaTest = 0;
      }
    });
    const primary = target.getPrimaryMaterial?.();
    if (primary) {
      syncAlphaSurfaceControls(primary);
      if (dom.matOpacity) {
        dom.matOpacity.value = String(primary.opacity ?? 1);
        syncRangeVisual(dom.matOpacity);
      }
      if (dom.matOpacityVal) dom.matOpacityVal.textContent = (primary.opacity ?? 1).toFixed(2);
    }
    recordAutoKeyframeIfNeeded([target], { properties: ['material.alphaTest', 'material.opacity'] });
  });

  dom.matAlphaTest?.addEventListener('input', (e) => {
    const val = Math.max(0.01, Math.min(0.99, Number(e.target.value) || 0.5));
    if (dom.matAlphaTestVal) dom.matAlphaTestVal.textContent = val.toFixed(2);
    forEachMat((mat) => {
      if ('alphaTest' in mat) mat.alphaTest = val;
    });
  });
  bindAutoKeyframeControl(dom.matAlphaTest, getSelected, 'material.alphaTest');

  dom.matOpacity?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    dom.matOpacityVal.textContent = val.toFixed(2);
    forEachMat((mat) => {
      if (typeof mat.setOpacity === 'function') mat.setOpacity(val);
      else {
        mat.opacity = val;
        if (!mat.softCutout) mat.transparent = val < 0.999;
      }
    });
    const sel = sceneStore.selected;
    if (sel?.userData?.imageMedia) sel.userData.imageMedia.opacity = val;
    if (sel?.userData?.videoMedia) sel.userData.videoMedia.opacity = val;
    const primary = sel?.getPrimaryMaterial?.();
    if (primary) syncAlphaSurfaceControls(primary, { respectFocus: true });
  });
  bindAutoKeyframeControl(dom.matOpacity, getSelected, 'material.opacity');

  dom.matSide?.addEventListener('change', (e) => {
    const side = e.target.value;
    if (side !== 'front' && side !== 'back' && side !== 'double') return;
    forEachMat((mat) => { mat.side = side; });
  });

  dom.matWireframe?.addEventListener('change', (e) => {
    const target = sceneStore.selected;
    if (!target) return;
    forEachMat((mat) => { mat.wireframe = e.target.checked; });
    recordAutoKeyframeIfNeeded([target], { properties: ['material.wireframe'] });
  });
  dom.objCastShadow?.addEventListener('change', (e) => {
    const target = sceneStore.selected;
    if (!target) return;
    target.setCastShadowRecursive(e.target.checked);
    recordAutoKeyframeIfNeeded([target], { properties: ['castShadow'] });
  });
  dom.objReceiveShadow?.addEventListener('change', (e) => {
    const target = sceneStore.selected;
    if (!target) return;
    const checked = e.target.checked;
    target.setReceiveShadowRecursive?.(checked);
    if (checked) {
      forEachMat((mat) => {
        if (mat.receiveShadow === false) mat.receiveShadow = true;
      });
    }
    recordAutoKeyframeIfNeeded([target], { properties: ['receiveShadow'] });
  });
  dom.objAutoSpin?.addEventListener('change', (e) => {
    if (!sceneStore.selected) return;
    if (e.target.checked) sceneStore.spinObjects.add(sceneStore.selected);
    else sceneStore.spinObjects.delete(sceneStore.selected);
  });

  dom.matToonSteps?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    dom.matToonStepsVal.textContent = String(v);
    forEachMat((mat) => { if (mat.type === 'toon') mat.steps = v; });
  });
  bindAutoKeyframeControl(dom.matToonSteps, getSelected, 'material.steps');

  dom.matToonInk?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    dom.matToonInkVal.textContent = v.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'toon') mat.inkWidth = v; });
  });
  bindAutoKeyframeControl(dom.matToonInk, getSelected, 'material.inkWidth');

  dom.matToonRim?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    dom.matToonRimVal.textContent = v.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'toon') mat.rimStrength = v; });
  });
  bindAutoKeyframeControl(dom.matToonRim, getSelected, 'material.rimStrength');

  dom.matToonShadow?.addEventListener('input', (e) => {
    forEachMat((mat) => { if (mat.type === 'toon' && mat.shadowColor) mat.shadowColor.set(e.target.value); });
  });
  bindAutoKeyframeControl(dom.matToonShadow, getSelected, 'material.shadowColor');

  dom.matHoloDensity?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    dom.matHoloDensityVal.textContent = String(v);
    forEachMat((mat) => { if (mat.type === 'hologram') mat.scanlineDensity = v; });
  });
  bindAutoKeyframeControl(dom.matHoloDensity, getSelected, 'material.scanlineDensity');

  dom.matHoloGlitch?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    dom.matHoloGlitchVal.textContent = v.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'hologram') mat.glitchStrength = v; });
  });
  bindAutoKeyframeControl(dom.matHoloGlitch, getSelected, 'material.glitchStrength');

  dom.matMatcapGloss?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    dom.matMatcapGlossVal.textContent = v.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'matcap') mat.glossiness = v; });
  });
  bindAutoKeyframeControl(dom.matMatcapGloss, getSelected, 'material.glossiness');

  dom.matMatcapMetal?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    dom.matMatcapMetalVal.textContent = v.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'matcap') mat.metalness = v; });
  });
  bindAutoKeyframeControl(dom.matMatcapMetal, getSelected, 'material.metalness');

  dom.matFresnelIntensity?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    dom.matFresnelIntensityVal.textContent = v.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'fresnel') mat.fresnelIntensity = v; });
  });
  bindAutoKeyframeControl(dom.matFresnelIntensity, getSelected, 'material.fresnelIntensity');

  dom.matFresnelIrid?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    dom.matFresnelIridVal.textContent = v.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'fresnel') mat.iridescence = v; });
  });
  bindAutoKeyframeControl(dom.matFresnelIrid, getSelected, 'material.iridescence');

  dom.matFresnelRim?.addEventListener('input', (e) => {
    forEachMat((mat) => { if (mat.type === 'fresnel' && mat.rimColor) mat.rimColor.set(e.target.value); });
  });
  bindAutoKeyframeControl(dom.matFresnelRim, getSelected, 'material.rimColor');

  dom.matDissolveAuto?.addEventListener('change', (e) => {
    const target = sceneStore.selected;
    const checked = e.target.checked;
    dom.rowDissolveProgress.hidden = checked;
    forEachMat((mat) => { if (mat.type === 'dissolve') mat.autoAnimate = checked; });
    if (target) recordAutoKeyframeIfNeeded([target], { properties: ['material.autoAnimate'] });
  });
  dom.matDissolveProgress?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    dom.matDissolveProgressVal.textContent = v.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'dissolve') mat.progress = v; });
  });
  bindAutoKeyframeControl(dom.matDissolveProgress, getSelected, 'material.progress');

  dom.matDissolveEdge?.addEventListener('input', (e) => {
    forEachMat((mat) => { if (mat.type === 'dissolve' && mat.edgeColor) mat.edgeColor.set(e.target.value); });
  });
  bindAutoKeyframeControl(dom.matDissolveEdge, getSelected, 'material.edgeColor');

  dom.matMirrorReflectivity?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    if (dom.matMirrorReflectivityVal) dom.matMirrorReflectivityVal.textContent = v.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'mirror') mat.reflectivity = v; });
  });
  bindAutoKeyframeControl(dom.matMirrorReflectivity, getSelected, 'material.reflectivity');

  dom.matMirrorRoughness?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    if (dom.matMirrorRoughnessVal) dom.matMirrorRoughnessVal.textContent = v.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'mirror') mat.roughness = v; });
  });
  bindAutoKeyframeControl(dom.matMirrorRoughness, getSelected, 'material.roughness');

  dom.matMirrorFresnel?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    if (dom.matMirrorFresnelVal) dom.matMirrorFresnelVal.textContent = v.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'mirror') mat.fresnel = v; });
  });
  bindAutoKeyframeControl(dom.matMirrorFresnel, getSelected, 'material.fresnel');

  dom.matMirrorDistortion?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    if (dom.matMirrorDistortionVal) dom.matMirrorDistortionVal.textContent = v.toFixed(2);
    forEachMat((mat) => { if (mat.type === 'mirror') mat.distortion = v; });
  });
  bindAutoKeyframeControl(dom.matMirrorDistortion, getSelected, 'material.distortion');

  dom.matMirrorMode?.addEventListener('change', (e) => {
    const val = e.target.value;
    if (val !== 'auto' && val !== 'planar' && val !== 'cube') return;
    forEachMat((mat) => { if (mat.type === 'mirror') mat.reflectionMode = val; });
  });

  dom.matMirrorResolution?.addEventListener('change', (e) => {
    const val = Math.max(128, Math.min(2048, Math.round(Number(e.target.value) || 512)));
    forEachMat((mat) => { if (mat.type === 'mirror') mat.resolution = val; });
  });
}
