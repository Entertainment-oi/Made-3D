import {
  saveProject,
  createProject,
  generateProjectId,
  normalizeProjectEditorType,
} from '../projectStorage.js';
import {
  renderThumbnailFromSceneData,
  buildProjectFromModelFiles,
} from '../projectSerializer.js';
import { parseVoxBuffer } from '../boxel/voxParser.js';
import {
  BlockbenchModel,
  buildBlockbenchPreviewSceneData,
  countBlockbenchElements,
} from '../boxel/blockbenchModel.js';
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
  const isBbmodel =
    /\.bbmodel$/i.test(file.name) ||
    (Array.isArray(parsed?.elements) && parsed?.meta && typeof parsed.meta === 'object');
  const isBoxelFormat =
    isBbmodel ||
    parsed?.format === 'made3d-boxel-project' ||
    /\.madeboxel$/i.test(file.name) ||
    p?.editorType === 'boxel' ||
    Boolean(p?.boxelData && typeof p.boxelData === 'object');

  if (isBoxelFormat) {
    let boxelData;
    let fallbackName;
    if (isBbmodel) {
      const model = BlockbenchModel.fromBbmodelPayload(parsed);
      await model.loadTextureIntoBuffer();
      boxelData = model.toData();
      fallbackName = String(parsed?.name || file.name.replace(/\.bbmodel$/i, '') || 'Blockbench');
    } else {
      const rawBoxel = p?.boxelData || (parsed?.cubes || parsed?.voxels ? parsed : null);
      if (!rawBoxel || typeof rawBoxel !== 'object') {
        throw new Error(`"${file.name}" no contiene datos válidos de un modelo Boxel.`);
      }
      const model = BlockbenchModel.fromData(rawBoxel);
      await model.loadTextureIntoBuffer();
      boxelData = model.toData();
      fallbackName = file.name.replace(/\.(madeboxel|made3d|json)$/i, '') || 'Boxel importado';
    }
    const name = String(p?.name || fallbackName).trim() || fallbackName;
    const sceneData = p?.sceneData?.nodes?.length
      ? p.sceneData
      : buildBlockbenchPreviewSceneData(boxelData, name);
    const elementCount = countBlockbenchElements(boxelData) || Number(p?.objectCount) || 0;
    const thumbnail = p?.thumbnail || (await renderThumbnailFromSceneData(sceneData));

    return saveProject({
      id: generateProjectId(),
      editorType: 'boxel',
      name,
      createdAt: Number(p?.createdAt) || Date.now(),
      updatedAt: Date.now(),
      thumbnail,
      objectCount: Math.max(0, elementCount),
      clipCount: 0,
      template: p?.template || (isBbmodel ? 'bbmodel-import' : 'voxel-import'),
      boxelData,
      sceneData,
    });
  }

  const sceneData = p?.sceneData || (parsed?.nodes ? parsed : null);
  if (!sceneData || typeof sceneData !== 'object') {
    throw new Error(`"${file.name}" no contiene datos válidos de un proyecto Made3D.`);
  }

  const fallbackName = file.name.replace(/\.(made3d|json)$/i, '') || 'Proyecto importado';
  const name = String(p?.name || fallbackName).trim() || fallbackName;
  const objectCount = Math.max(0, Number(p?.objectCount) || (sceneData.nodes || []).length);
  const clipCount = Math.max(0, Number(p?.clipCount) || (sceneData.clips || []).length);
  const thumbnail = p?.thumbnail || (await renderThumbnailFromSceneData(sceneData));

  return saveProject({
    id: generateProjectId(),
    editorType: 'studio',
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

export async function importVoxFile(file) {
  const buffer = await file.arrayBuffer();
  const parsed = parseVoxBuffer(buffer);
  const model = BlockbenchModel.fromLegacyVoxels(parsed);
  const fallbackName = file.name.replace(/\.vox$/i, '') || 'Modelo VOX';
  const boxelData = model.toData();
  const sceneData = buildBlockbenchPreviewSceneData(boxelData, fallbackName);
  const thumbnail = await renderThumbnailFromSceneData(sceneData);

  return createProject({
    name: fallbackName,
    editorType: 'boxel',
    template: 'vox-import',
    thumbnail,
    boxelData,
    sceneData,
    objectCount: model.cubes.length,
    clipCount: 0,
  });
}

export async function handleImportFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length || state.busy) return;

  state.busy = true;
  setFileImportBusy(true);
  showToast('Importando archivos...', false, 0);

  try {
    const projectFiles = files.filter((f) => /\.(made3d|madeboxel|bbmodel|json)$/i.test(f.name));
    const voxFiles = files.filter((f) => /\.vox$/i.test(f.name));
    const assetFiles = files.filter((f) => !/\.(made3d|madeboxel|bbmodel|vox|json)$/i.test(f.name));

    let importedCount = 0;
    let lastImported = null;

    for (const pf of projectFiles) {
      lastImported = await importMade3dFile(pf);
      importedCount++;
    }

    for (const vf of voxFiles) {
      lastImported = await importVoxFile(vf);
      importedCount++;
    }

    if (assetFiles.length > 0) {
      const hasSplitScene = assetFiles.some((f) => /\.(gltf|obj|proj)$/i.test(f.name));
      const standaloneModels = assetFiles.filter((f) => /\.(glb|zip|drc|prisma|prisma3d)$/i.test(f.name));

      if (!hasSplitScene && standaloneModels.length > 1) {
        for (const modelFile of standaloneModels) {
          const built = await buildProjectFromModelFiles([modelFile]);
          lastImported = await createProject({ ...built, editorType: 'studio' });
          importedCount++;
        }
      } else {
        const built = await buildProjectFromModelFiles(assetFiles);
        lastImported = await createProject({ ...built, editorType: 'studio' });
        importedCount++;
      }
    }

    await refreshProjects();
    if (importedCount === 1 && lastImported) {
      const importedType = normalizeProjectEditorType(lastImported.editorType);
      if (importedType !== state.editorMode) {
        const modeText = importedType === 'boxel' ? 'Made Boxel' : 'Made3D Studio';
        showToast(
          `Importado "${lastImported.name}" en ${modeText}. Cambia el editor en Ajustes → Editor para verlo.`,
          false,
          4400
        );
      } else {
        showToast(`Proyecto importado: "${lastImported.name}"`);
      }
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
