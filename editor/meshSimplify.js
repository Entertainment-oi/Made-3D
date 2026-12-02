import { HistoryManager, loadMadeOptimizeModule } from '../made3d.module.js';
import { Sculptor } from '../src/modules/sculpt.js';
import { setStatus } from './dom.js';
import { viewport, sculpt, edit } from './store.js';
import { history } from './history.js';

let _simplifyBusy = false;

export async function simplifyMeshWithWasm(mesh, ratioPct = 50, { onApplied = null } = {}) {
  if (_simplifyBusy) return null;
  if (!mesh || !mesh.geometry?.attributes?.position) {
    setStatus('Selecciona una malla válida para simplificar.', true);
    return null;
  }

  const beforeTris = mesh.geometry.triangleCount || 0;
  if (beforeTris <= 4) {
    setStatus('La malla tiene muy pocos triángulos para seguir simplificándola.', true);
    return null;
  }

  const clampedPct = Math.max(10, Math.min(90, Math.round(Number(ratioPct) || 50)));
  const ratio = clampedPct / 100;

  if (sculpt.sculptor?.isStroking) {
    sculpt.sculptor.commitStroke();
  }

  _simplifyBusy = true;
  setStatus('Simplificando malla con MadeOptimize (WASM)...');

  try {
    Sculptor.ensureUniqueGeometry(mesh, viewport.scene);
    const beforeGeo = mesh.geometry;
    const beforeSubsurf = HistoryManager.captureSubsurfSnapshot(mesh);
    const { simplifyGeometry } = await loadMadeOptimizeModule();

    const afterGeo = await simplifyGeometry(beforeGeo, {
      ratio,
      preserveBorders: true,
      inPlace: false,
    });

    const afterTris = afterGeo?.triangleCount || 0;
    if (!afterGeo || afterTris <= 0 || afterTris >= beforeTris) {
      setStatus(`No se pudieron reducir más triángulos (${beforeTris.toLocaleString('es-ES')} actuales).`, true);
      return null;
    }

    if (!afterGeo.attributes.normal) {
      afterGeo.computeNormals();
    }
    if (beforeGeo._modifiedBySculpt) {
      afterGeo._modifiedBySculpt = true;
    }
    afterGeo._isGeneratedSubsurf = false;

    if (mesh._subsurf) {
      mesh._subsurf = null;
    }
    mesh._subsurfDirtyFromGeometry = false;

    if (typeof mesh.setGeometry === 'function') mesh.setGeometry(afterGeo);
    else mesh.geometry = afterGeo;

    if (sculpt.sculptor) {
      sculpt.sculptor.hover = null;
    }
    if (edit.active && edit.editor?.mesh === mesh) {
      edit.editor.setMesh(mesh);
    }

    history.push({
      type: 'simplify',
      label: 'Simplificación de malla',
      mesh,
      beforeGeo,
      afterGeo,
      beforeSubsurf,
    });

    onApplied?.(mesh, { beforeTris, afterTris });
    setStatus(
      `Malla simplificada (WASM): ${beforeTris.toLocaleString('es-ES')} → ${afterTris.toLocaleString('es-ES')} triángulos.`
    );
    return { beforeTris, afterTris, geometry: afterGeo };
  } catch (err) {
    setStatus(err?.message ? `Error al simplificar: ${err.message}` : 'No se pudo simplificar la malla.', true);
    return null;
  } finally {
    _simplifyBusy = false;
  }
}
