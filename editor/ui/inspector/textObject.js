import { loadTextGeometry } from '../../../made3d.module.js';
import { dom } from '../../dom.js';
import { sceneStore } from '../../store.js';
import { history } from '../../history.js';
import { syncSculptUI } from '../../sculptController.js';
import { renderObjectList } from '../outliner.js';

let _CachedTextGeometry = null;

async function ensureTextGeometryCtor() {
  if (!_CachedTextGeometry) {
    const mod = await loadTextGeometry();
    _CachedTextGeometry = mod.TextGeometry;
  }
  return _CachedTextGeometry;
}

export function syncTextInspectorControls(o) {
  void ensureTextGeometryCtor();
  const opts = o.geometry.textOptions || {};
  if (dom.textContent && document.activeElement !== dom.textContent) {
    dom.textContent.value = opts.text ?? '';
  }
  if (dom.textFont) {
    const ff = opts.fontFamily || 'Plus Jakarta Sans, system-ui, -apple-system, sans-serif';
    const hasOpt = [...dom.textFont.options].some((opt) => opt.value === ff);
    dom.textFont.value = hasOpt ? ff : dom.textFont.options[0].value;
  }
  if (dom.textBold) {
    dom.textBold.checked = opts.fontWeight === '700' || opts.fontWeight === 'bold' || Number(opts.fontWeight) >= 600;
  }
  if (dom.textItalic) dom.textItalic.checked = opts.fontStyle === 'italic';
  if (dom.textAlign) dom.textAlign.value = opts.align || 'center';
  if (dom.textSize) {
    const sz = Number(opts.size ?? 0.72);
    dom.textSize.value = sz;
    if (dom.textSizeVal) dom.textSizeVal.textContent = sz.toFixed(2);
  }
  if (dom.textDepth) {
    const dp = Number(opts.depth ?? 0.18);
    dom.textDepth.value = dp;
    if (dom.textDepthVal) dom.textDepthVal.textContent = dp.toFixed(2);
  }
  if (dom.textSpacing) {
    const sp = Number(opts.letterSpacing ?? 0);
    dom.textSpacing.value = sp;
    if (dom.textSpacingVal) dom.textSpacingVal.textContent = sp.toFixed(2);
  }
}

export function bindTextInspectorControls() {
  let textSession = null;
  const readTextFormOptions = (baseOpts = {}) => ({
    ...baseOpts,
    text: dom.textContent ? dom.textContent.value : (baseOpts.text ?? 'Made3D'),
    fontFamily: dom.textFont ? dom.textFont.value : baseOpts.fontFamily,
    fontWeight: dom.textBold?.checked ? '700' : '400',
    fontStyle: dom.textItalic?.checked ? 'italic' : 'normal',
    align: dom.textAlign ? dom.textAlign.value : (baseOpts.align ?? 'center'),
    size: dom.textSize ? Number(dom.textSize.value) : (baseOpts.size ?? 0.72),
    depth: dom.textDepth ? Number(dom.textDepth.value) : (baseOpts.depth ?? 0.18),
    letterSpacing: dom.textSpacing ? Number(dom.textSpacing.value) : (baseOpts.letterSpacing ?? 0),
  });

  const beginTextSession = (mesh) => {
    if (!mesh || !mesh.isMesh || !mesh.geometry?.isTextGeometry) return null;
    if (!textSession || textSession.mesh !== mesh) {
      textSession = { mesh, beforeGeo: mesh.geometry, beforeName: mesh.name };
    }
    return textSession;
  };

  const applyTextUpdateSync = (mesh, TextGeoCtor) => {
    if (!mesh || !mesh.isMesh || !mesh.geometry?.isTextGeometry) return;
    const nextOpts = readTextFormOptions(mesh.geometry.textOptions);
    if (dom.textSizeVal) dom.textSizeVal.textContent = nextOpts.size.toFixed(2);
    if (dom.textDepthVal) dom.textDepthVal.textContent = nextOpts.depth.toFixed(2);
    if (dom.textSpacingVal) dom.textSpacingVal.textContent = nextOpts.letterSpacing.toFixed(2);

    const prevGeo = mesh.geometry;
    const nextGeo = new TextGeoCtor(nextOpts);
    if (mesh.setGeometry) mesh.setGeometry(nextGeo);
    else mesh.geometry = nextGeo;
    if (prevGeo && prevGeo !== textSession?.beforeGeo && prevGeo !== nextGeo && typeof prevGeo.dispose === 'function') {
      prevGeo.dispose();
    }
    if (mesh.name && mesh.name.startsWith('Texto:')) {
      const short = String(nextOpts.text).replace(/\s+/g, ' ').trim().slice(0, 16) || 'Vacío';
      mesh.name = `Texto: ${short}`;
      if (dom.selectedName && sceneStore.selected === mesh) dom.selectedName.textContent = mesh.name;
      renderObjectList();
    }
    syncSculptUI();
  };

  const applyTextUpdate = (mesh) => {
    if (_CachedTextGeometry) {
      applyTextUpdateSync(mesh, _CachedTextGeometry);
      return Promise.resolve();
    }
    return ensureTextGeometryCtor().then((TextGeoCtor) => applyTextUpdateSync(mesh, TextGeoCtor));
  };

  const commitTextSession = () => {
    if (!textSession) return;
    const { mesh, beforeGeo, beforeName } = textSession;
    textSession = null;
    if (!mesh || !mesh.geometry || mesh.geometry === beforeGeo) return;
    history.push({
      type: 'geometry',
      mesh,
      beforeGeo,
      afterGeo: mesh.geometry,
      beforeName,
      afterName: mesh.name,
    });
  };

  [dom.textContent, dom.textSize, dom.textDepth, dom.textSpacing].forEach((elInput) => {
    if (!elInput) return;
    elInput.addEventListener('focus', () => beginTextSession(sceneStore.selected));
    elInput.addEventListener('pointerdown', () => beginTextSession(sceneStore.selected));
    elInput.addEventListener('input', () => {
      const o = sceneStore.selected;
      if (beginTextSession(o)) void applyTextUpdate(o);
    });
    elInput.addEventListener('change', commitTextSession);
    elInput.addEventListener('blur', commitTextSession);
  });

  [dom.textFont, dom.textBold, dom.textItalic, dom.textAlign].forEach((elInput) => {
    if (!elInput) return;
    elInput.addEventListener('change', async () => {
      const o = sceneStore.selected;
      if (!beginTextSession(o)) return;
      await applyTextUpdate(o);
      commitTextSession();
    });
  });
}
