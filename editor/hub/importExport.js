import {
  saveProject,
  createProject,
  generateProjectId,
} from '../projectStorage.js';
let _serializerPromise = null;
function loadProjectSerializer() {
  if (!_serializerPromise) {
    _serializerPromise = import('../projectSerializer.js').catch((err) => {
      _serializerPromise = null;
      throw err;
    });
  }
  return _serializerPromise;
}
import { ui, state, showToast } from './state.js';
import { refreshProjects } from './cards.js';
import { setFileImportBusy } from '../ui/pwa.js';

export async function importMade3dFile(file) {
  const text = await file.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (_) {
    throw new Error(`El archivo "${file.name}" no es un JSON válido.`);
  }

  const p = parsed?.project || parsed;
  const sceneData = p?.sceneData || (parsed?.nodes ? parsed : null);
  if (!sceneData || typeof sceneData !== 'object') {
    throw new Error(`"${file.name}" no contiene datos válidos de un proyecto Made3D.`);
  }

  const fallbackName = file.name.replace(/\.(made3d|json)$/i, '') || 'Proyecto importado';
  const name = String(p?.name || fallbackName).trim() || fallbackName;
  const objectCount = Math.max(0, Number(p?.objectCount) || (sceneData.nodes || []).length);
  const clipCount = Math.max(0, Number(p?.clipCount) || (sceneData.clips || []).length);
  let thumbnail = p?.thumbnail || null;
  if (!thumbnail) {
    const { renderThumbnailFromSceneData } = await loadProjectSerializer();
    thumbnail = await renderThumbnailFromSceneData(sceneData);
  }

  return saveProject({
    id: generateProjectId(),
    name,
    createdAt: Number(p?.createdAt) || Date.now(),
    updatedAt: Date.now(),
    thumbnail,
    objectCount,
    clipCount,
    template: p?.template || null,
    sceneData,
  });
}

export async function handleImportFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length || state.busy) return;

  state.busy = true;
  setFileImportBusy(true);
  showToast('Importando archivos...', false, 0);

  try {
    const projectFiles = files.filter((f) => /\.(made3d|json)$/i.test(f.name));
    const assetFiles = files.filter((f) => !/\.(made3d|json)$/i.test(f.name));

    let importedCount = 0;
    let lastImported = null;

    for (const pf of projectFiles) {
      lastImported = await importMade3dFile(pf);
      importedCount++;
    }

    if (assetFiles.length > 0) {
      const { buildProjectFromModelFiles } = await loadProjectSerializer();
      const hasSplitScene = assetFiles.some((f) => /\.(gltf|obj|proj)$/i.test(f.name));
      const standaloneModels = assetFiles.filter((f) => /\.(glb|fbx|zip|drc|prisma|prisma3d)$/i.test(f.name));

      if (!hasSplitScene && standaloneModels.length > 1) {
        for (const modelFile of standaloneModels) {
          const built = await buildProjectFromModelFiles([modelFile]);
          lastImported = await createProject(built);
          importedCount++;
        }
      } else {
        const built = await buildProjectFromModelFiles(assetFiles);
        lastImported = await createProject(built);
        importedCount++;
      }
    }

    await refreshProjects();
    if (importedCount === 1 && lastImported) {
      showToast(`Proyecto importado: "${lastImported.name}"`);
    } else if (importedCount > 1) {
      showToast(`${importedCount} proyectos importados correctamente`);
    } else {
      showToast('No se encontraron modelos o proyectos compatibles.', true);
    }
  } catch (err) {
    showToast(`Error al importar: ${err?.message || err}`, true);
  } finally {
    state.busy = false;
    setFileImportBusy(false);
    if (ui.importInput) ui.importInput.value = '';
  }
}
