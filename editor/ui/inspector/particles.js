import { PARTICLE_PRESETS } from '../../../made3d.module.js';
import { dom, setStatus } from '../../dom.js';
import { sceneStore } from '../../store.js';
import { recordAutoKeyframeIfNeeded, bindAutoKeyframeControl } from '../../animationController.js';
import { syncRangeVisual } from '../rangeControls.js';
import { closeAllPopovers } from '../popovers.js';
import { openShaderEditorForObject } from '../../shaderController.js';

function setRange(el, valEl, value, fmt, respectFocus) {
  if (!el) return;
  if (!respectFocus || document.activeElement !== el) {
    el.value = String(value);
    syncRangeVisual(el);
  }
  if (valEl) valEl.textContent = fmt(value);
}

export function syncParticleInspectorControls(emitter, { respectFocus = false } = {}) {
  if (!emitter || !emitter.isParticleEmitter || !dom.particlesGroup) return;

  if (dom.selParticlesEnabled && (!respectFocus || document.activeElement !== dom.selParticlesEnabled)) {
    dom.selParticlesEnabled.checked = Boolean(emitter.enabled);
  }
  if (dom.selParticlesPreset && (!respectFocus || document.activeElement !== dom.selParticlesPreset)) {
    dom.selParticlesPreset.value = PARTICLE_PRESETS[emitter.preset] ? emitter.preset : 'custom';
  }
  if (dom.selParticlesShape && (!respectFocus || document.activeElement !== dom.selParticlesShape)) {
    dom.selParticlesShape.value = emitter.shape || 'quad';
  }
  if (dom.selParticlesEmitterShape && (!respectFocus || document.activeElement !== dom.selParticlesEmitterShape)) {
    dom.selParticlesEmitterShape.value = emitter.emitterShape || 'point';
  }
  if (dom.selParticlesColor && emitter.color && (!respectFocus || document.activeElement !== dom.selParticlesColor)) {
    dom.selParticlesColor.value = emitter.color.getStyle();
  }
  if (dom.selParticlesBlending && (!respectFocus || document.activeElement !== dom.selParticlesBlending)) {
    dom.selParticlesBlending.value = emitter.blending === 'additive' ? 'additive' : 'normal';
  }
  if (dom.selParticlesWorldSpace && (!respectFocus || document.activeElement !== dom.selParticlesWorldSpace)) {
    dom.selParticlesWorldSpace.checked = emitter.worldSpace !== false;
  }

  setRange(dom.selParticlesRadius, dom.selParticlesRadiusVal, emitter.emitterRadius ?? 0.25, (v) => Number(v).toFixed(2), respectFocus);
  setRange(dom.selParticlesOpacity, dom.selParticlesOpacityVal, emitter.opacity ?? 0.9, (v) => Number(v).toFixed(2), respectFocus);
  setRange(dom.selParticlesRate, dom.selParticlesRateVal, emitter.rate ?? 36, (v) => String(Math.round(v)), respectFocus);
  setRange(dom.selParticlesMax, dom.selParticlesMaxVal, emitter.maxParticles ?? 240, (v) => String(Math.round(v)), respectFocus);
  setRange(dom.selParticlesLifetime, dom.selParticlesLifetimeVal, emitter.lifetime ?? 1.5, (v) => Number(v).toFixed(2), respectFocus);
  setRange(dom.selParticlesSize, dom.selParticlesSizeVal, emitter.size ?? 0.18, (v) => Number(v).toFixed(2), respectFocus);
  setRange(dom.selParticlesSizeEnd, dom.selParticlesSizeEndVal, emitter.sizeEndScale ?? 0.15, (v) => Number(v).toFixed(2), respectFocus);
  setRange(dom.selParticlesSpeed, dom.selParticlesSpeedVal, emitter.speed ?? 2.4, (v) => Number(v).toFixed(1), respectFocus);
  setRange(dom.selParticlesSpread, dom.selParticlesSpreadVal, emitter.spread ?? 0.5, (v) => Number(v).toFixed(2), respectFocus);
  setRange(dom.selParticlesGravity, dom.selParticlesGravityVal, emitter.gravity ?? -2.0, (v) => Number(v).toFixed(1), respectFocus);
  setRange(dom.selParticlesTurbulence, dom.selParticlesTurbulenceVal, emitter.turbulence ?? 0.4, (v) => Number(v).toFixed(2), respectFocus);
}

export function bindParticleInspectorControls() {
  const getSel = () => {
    const o = sceneStore.selected;
    return o && o.isParticleEmitter ? o : null;
  };

  dom.selParticlesEnabled?.addEventListener('change', (e) => {
    const em = getSel();
    if (!em) return;
    em.enabled = Boolean(e.target.checked);
    recordAutoKeyframeIfNeeded([em], { properties: ['enabled'] });
  });

  dom.selParticlesPreset?.addEventListener('change', (e) => {
    const em = getSel();
    if (!em) return;
    const preset = e.target.value;
    if (!PARTICLE_PRESETS[preset]) return;
    em.applyPreset(preset, { reset: true });
    syncParticleInspectorControls(em);
    setStatus(`Preajuste de partículas: ${PARTICLE_PRESETS[preset].label}`);
  });

  dom.selParticlesShape?.addEventListener('change', (e) => {
    const em = getSel();
    if (!em) return;
    em.shape = e.target.value;
    em.preset = 'custom';
    em.syncShapeAndMaterial();
    syncParticleInspectorControls(em);
  });

  dom.selParticlesEmitterShape?.addEventListener('change', (e) => {
    const em = getSel();
    if (!em) return;
    em.emitterShape = e.target.value;
    em.preset = 'custom';
    syncParticleInspectorControls(em);
  });

  dom.selParticlesBlending?.addEventListener('change', (e) => {
    const em = getSel();
    if (!em) return;
    em.blending = e.target.value === 'additive' ? 'additive' : 'normal';
    em.preset = 'custom';
    em.syncShapeAndMaterial();
    syncParticleInspectorControls(em);
  });

  dom.selParticlesWorldSpace?.addEventListener('change', (e) => {
    const em = getSel();
    if (!em) return;
    em.worldSpace = Boolean(e.target.checked);
    em.resetParticles({ prewarm: em.enabled });
  });

  const bindRange = (el, valEl, prop, fmt, { animProp = null, syncMat = false } = {}) => {
    if (!el) return;
    const getList = () => {
      const em = getSel();
      return em ? [em] : [];
    };
    if (animProp) bindAutoKeyframeControl(el, getList, animProp);
    el.addEventListener('input', (e) => {
      const em = getSel();
      if (!em) return;
      const val = Number(e.target.value);
      em[prop] = val;
      if (valEl) valEl.textContent = fmt(val);
      syncRangeVisual(el);
      if (syncMat) em.syncShapeAndMaterial();
      if (animProp) recordAutoKeyframeIfNeeded([em], { properties: [animProp] });
    });
  };

  bindAutoKeyframeControl(dom.selParticlesColor, () => {
    const em = getSel();
    return em ? [em] : [];
  }, 'color');
  dom.selParticlesColor?.addEventListener('input', (e) => {
    const em = getSel();
    if (!em) return;
    em.color.set(e.target.value);
    em.syncShapeAndMaterial();
    recordAutoKeyframeIfNeeded([em], { properties: ['color'] });
  });

  bindRange(dom.selParticlesRadius, dom.selParticlesRadiusVal, 'emitterRadius', (v) => v.toFixed(2), { animProp: 'emitterRadius' });
  bindRange(dom.selParticlesOpacity, dom.selParticlesOpacityVal, 'opacity', (v) => v.toFixed(2), { animProp: 'opacity', syncMat: true });
  bindRange(dom.selParticlesRate, dom.selParticlesRateVal, 'rate', (v) => String(Math.round(v)), { animProp: 'rate' });
  bindRange(dom.selParticlesMax, dom.selParticlesMaxVal, 'maxParticles', (v) => String(Math.round(v)));
  bindRange(dom.selParticlesLifetime, dom.selParticlesLifetimeVal, 'lifetime', (v) => v.toFixed(2));
  bindRange(dom.selParticlesSize, dom.selParticlesSizeVal, 'size', (v) => v.toFixed(2), { animProp: 'size' });
  bindRange(dom.selParticlesSizeEnd, dom.selParticlesSizeEndVal, 'sizeEndScale', (v) => v.toFixed(2));
  bindRange(dom.selParticlesSpeed, dom.selParticlesSpeedVal, 'speed', (v) => v.toFixed(1), { animProp: 'speed' });
  bindRange(dom.selParticlesSpread, dom.selParticlesSpreadVal, 'spread', (v) => v.toFixed(2));
  bindRange(dom.selParticlesGravity, dom.selParticlesGravityVal, 'gravity', (v) => v.toFixed(1), { animProp: 'gravity' });
  bindRange(dom.selParticlesTurbulence, dom.selParticlesTurbulenceVal, 'turbulence', (v) => v.toFixed(2), { animProp: 'turbulence' });

  dom.btnParticlesReset?.addEventListener('click', () => {
    const em = getSel();
    if (!em) return;
    em.resetParticles({ prewarm: em.enabled });
    setStatus('Partículas reiniciadas.');
  });

  dom.btnParticlesOpenShader?.addEventListener('click', () => {
    const em = getSel();
    if (!em) return;
    closeAllPopovers();
    openShaderEditorForObject(em);
  });
}
