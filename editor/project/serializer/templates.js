import {
  Scene,
  Fog,
  Color,
  PerspectiveCamera,
  OrthographicCamera,
  Renderer,
  Mesh,
  StandardMaterial,
  AmbientLight,
  DirectionalLight,
  PointLight,
  BoxGeometry,
  PlaneGeometry,
  SphereGeometry,
  autoScaleObject,
  loadGLTFLoader,
  loadOBJLoader,
  loadFBXLoader,
  loadDRACOLoader,
  loadPrismaLoader,
  loadZipLoader,
  loadGLTFExporter,
} from '../../../made3d.module.js';
import { MatcapMaterial } from '../../../src/modules/stylized.js';
import { Rigger } from '../../../src/modules/rigging.js';
import { createProceduralEnvironment } from '../../../src/modules/environment.js';
import { PROJECT_FORMAT_VERSION } from './buffers.js';
import { canvasToDataUrlAsync, prewarmSceneTextureCache } from './textures.js';
import { serializeStudioScene, restoreProjectSceneData } from './sceneGraph.js';

export function captureViewportThumbnail(viewport, sceneStore, cameraView, { width = 360, height = 202 } = {}) {
  if (!viewport?.renderer || !viewport?.scene) return null;
  const activeCam = cameraView?.activeSceneCam || viewport.camera || viewport.perspCam;
  if (!activeCam) return null;
  try {
    const cv = viewport.renderer.renderToCanvas(viewport.scene, activeCam, width, height, {
      hideHelpers: true,
      includeGrid: false,
      opaque: true,
      viewportCamera: activeCam,
    });
    if (!cv) return null;
    const webp = cv.toDataURL('image/webp', 0.72);
    if (webp && webp.startsWith('data:image/webp')) return webp;
    return cv.toDataURL('image/jpeg', 0.76);
  } catch (_) {
    try {
      const domCv = viewport.renderer.domElement;
      if (domCv && domCv.width > 0 && domCv.height > 0) {
        const thumb = document.createElement('canvas');
        thumb.width = width;
        thumb.height = height;
        const ctx = thumb.getContext('2d');
        if (ctx) {
          ctx.drawImage(domCv, 0, 0, width, height);
          return thumb.toDataURL('image/jpeg', 0.76);
        }
      }
    } catch (_) {
      /* ignore */
    }
    return null;
  }
}

export async function captureViewportThumbnailAsync(viewport, sceneStore, cameraView, { width = 360, height = 202 } = {}) {
  if (!viewport?.renderer || !viewport?.scene) return null;
  const activeCam = cameraView?.activeSceneCam || viewport.camera || viewport.perspCam;
  if (!activeCam) return null;
  try {
    const cv = viewport.renderer.renderToCanvas(viewport.scene, activeCam, width, height, {
      hideHelpers: true,
      includeGrid: false,
      opaque: true,
      viewportCamera: activeCam,
    });
    if (!cv) return null;
    const webp = await canvasToDataUrlAsync(cv, 'image/webp', 0.72);
    if (webp && webp.startsWith('data:image/webp')) return webp;
    return await canvasToDataUrlAsync(cv, 'image/jpeg', 0.76);
  } catch (_) {
    return captureViewportThumbnail(viewport, sceneStore, cameraView, { width, height });
  }
}

export function createBlankProjectSceneData(template = 'empty') {
  const base = {
    version: PROJECT_FORMAT_VERSION,
    savedAt: Date.now(),
    counters: { objectCounter: 0, folderCounter: 0, cameraCounter: 0, lightCounter: 0 },
    viewportCamera: {
      type: 'perspective',
      fov: 50,
      orthoHalfH: 5.5,
      position: [6.5, 4.8, 8.2],
      target: [0, 0, 0],
      activeSceneCameraUid: null,
    },
    environment: { preset: 'none', intensity: 0.65, customDataUrl: null },
    stage: {
      bgMode: 'sky',
      bgColor: '#000000',
      fogEnabled: true,
      fogFar: 38,
      gridVisible: true,
      floorVisible: true,
      neutralMode: true,
      shadowsEnabled: false,
      orbitLight: false,
      ambientIntensity: 0,
      dirLight: {
        visible: false,
        intensity: 0,
        color: 0xfff3df,
        castShadow: false,
        mapSize: 1024,
        autoQuality: true,
        radius: 1.25,
        position: [7, 10, 6],
      },
      pointLight: {
        visible: false,
        intensity: 0,
        color: 0xffffff,
        castShadow: false,
        mapSize: 1024,
        autoQuality: true,
        radius: 1.25,
        position: [-4.5, 3.2, -3.5],
      },
    },
    textures: [],
    materials: [],
    nodes: [],
    timeline: null,
    clips: [],
  };

  if (template === 'empty') return base;

  const scene = new Scene();
  const userObjects = [];
  const spinObjects = new Set();

  if (template === 'cube') {
    const mesh = new Mesh(
      new BoxGeometry(1.4, 1.4, 1.4),
      new StandardMaterial({ color: 0xf59e0b, shininess: 40 })
    );
    mesh.name = 'Cubo 1';
    mesh.position.set(0, 0.7, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    userObjects.push(mesh);
    base.viewportCamera.position = [4.2, 3.1, 5.2];
    base.viewportCamera.target = [0, 0.7, 0];
  } else if (template === 'sculpt') {
    const mesh = new Mesh(
      new SphereGeometry(1.1, 40, 28),
      new MatcapMaterial({ color: 0xd99b78, glossiness: 0.55, metalness: 0.1 })
    );
    mesh.name = 'Arcilla 1';
    mesh.position.set(0, 1.1, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    userObjects.push(mesh);
    base.viewportCamera.position = [3.8, 2.5, 4.6];
    base.viewportCamera.target = [0, 1.1, 0];
  } else if (template === 'rig') {
    const rig = Rigger.createSampleIkModel({ color: 0x38bdf8, shininess: 42 });
    rig.name = 'Personaje IK';
    scene.add(rig);
    userObjects.push(rig);
    base.viewportCamera.position = [3.6, 1.9, 4.4];
    base.viewportCamera.target = [0, 0.98, 0];
  }

  const serialized = serializeStudioScene({
    viewport: {
      scene,
      camera: null,
      perspCam: { fov: base.viewportCamera.fov, position: { x: base.viewportCamera.position[0], y: base.viewportCamera.position[1], z: base.viewportCamera.position[2] } },
      controls: { target: { x: base.viewportCamera.target[0], y: base.viewportCamera.target[1], z: base.viewportCamera.target[2] } },
      orthoHalfH: 5.5,
    },
    sceneStore: { userObjects, spinObjects, objectCounter: userObjects.length, folderCounter: 0, cameraCounter: 0, lightCounter: 0, grid: { visible: true }, floor: { visible: true }, animations: [] },
    lighting: { fogColorHex: '#000000', fogEnabled: true, fogFar: 38, neutralMode: false, orbitLight: false, ambientLight: { intensity: 0.35 }, dirLight: null, pointLight: null },
    cameraView: null,
    timeline: null,
    getCameraMeta: null,
    binaryTypedArrays: true,
  });
  serialized.stage = base.stage;
  serialized.environment = base.environment;
  serialized.viewportCamera = base.viewportCamera;
  return serialized;
}

export async function renderThumbnailFromSceneData(sceneData, { width = 360, height = 202 } = {}) {
  if (!sceneData || typeof document === 'undefined') return null;
  let renderer = null;
  try {
    const cv = document.createElement('canvas');
    cv.width = width;
    cv.height = height;
    renderer = await Renderer.create({ canvas: cv, backend: 'webgl2', quality: 'medium', antialias: true });

    const scene = new Scene();
    const rawBg = sceneData.stage?.bgColor || '#000000';
    const bg = rawBg.toLowerCase() === '#121110' ? '#000000' : rawBg;
    scene.background = new Color(bg);
    scene.backgroundMode = sceneData.stage?.bgMode === 'solid' ? 'solid' : 'sky';
    if (sceneData.stage?.fogEnabled !== false) {
      scene.fog = new Fog(bg, 8, sceneData.stage?.fogFar ?? 38);
    }

    const envPreset = sceneData.environment?.preset || 'none';
    if (envPreset !== 'none' && envPreset !== 'custom') {
      scene.environment = createProceduralEnvironment(envPreset, 64, 32);
      scene.environmentIntensity = sceneData.environment?.intensity ?? 0.65;
    }

    const ambient = new AmbientLight(0xffffff, sceneData.stage?.ambientIntensity ?? 0);
    scene.add(ambient);

    const dirCfg = sceneData.stage?.dirLight || {};
    const dir = new DirectionalLight(dirCfg.color ?? 0xfff3df, dirCfg.intensity ?? 0);
    const dp = dirCfg.position || [7, 10, 6];
    dir.position.set(dp[0], dp[1], dp[2]);
    dir.target.set(0, 0, 0);
    dir.castShadow = Boolean(dirCfg.castShadow);
    dir.shadow.mapSize = 512;
    scene.add(dir);

    const ptCfg = sceneData.stage?.pointLight || {};
    const pt = new PointLight(ptCfg.color ?? 0xffffff, ptCfg.intensity ?? 0, 12, 2);
    const pp = ptCfg.position || [-4.5, 3.2, -3.5];
    pt.position.set(pp[0], pp[1], pp[2]);
    scene.add(pt);

    const fakeViewport = {
      scene,
      renderer,
      perspCam: new PerspectiveCamera(sceneData.viewportCamera?.fov ?? 50, width / height, 0.05, 800),
      orthoCam: new OrthographicCamera(-5.5 * (width / height), 5.5 * (width / height), 5.5, -5.5, 0.05, 800),
      camera: null,
      controls: null,
      gizmo: null,
      picker: null,
      orthoHalfH: 5.5,
    };
    fakeViewport.camera = fakeViewport.perspCam;

    const floor = new Mesh(
      new PlaneGeometry(40, 40),
      new StandardMaterial({ color: 0x16181d, shininess: 8 })
    );
    floor.name = 'Piso';
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    floor.castShadow = false;
    floor.pickable = false;
    floor.exportable = false;
    floor.isFloor = true;
    floor.visible = sceneData.stage?.floorVisible !== false;
    scene.add(floor);

    const fakeStore = {
      grid: null,
      floor,
      userObjects: [],
      spinObjects: new Set(),
      selected: null,
      selectedList: [],
      animations: [],
      objectCounter: 0,
      folderCounter: 0,
      cameraCounter: 0,
      lightCounter: 0,
    };
    const fakeLighting = {
      ambientLight: ambient,
      dirLight: dir,
      pointLight: pt,
      fogColorHex: bg,
      bgMode: sceneData.stage?.bgMode === 'solid' ? 'solid' : 'sky',
      fogEnabled: sceneData.stage?.fogEnabled !== false,
      fogFar: sceneData.stage?.fogFar ?? 38,
      neutralMode: sceneData.stage?.neutralMode !== undefined ? Boolean(sceneData.stage.neutralMode) : true,
      orbitLight: false,
    };

    await restoreProjectSceneData(sceneData, {
      viewport: fakeViewport,
      sceneStore: fakeStore,
      lighting: fakeLighting,
      cameraView: {},
      timeline: null,
      applyEnvironmentPreset: (p, opts) => {
        if (p && p !== 'none') {
          scene.environment = createProceduralEnvironment(p, 64, 32);
          scene.environmentIntensity = opts?.intensity ?? 0.65;
        } else {
          scene.environment = null;
        }
      },
      setNeutralLightingMode: (on) => { renderer.neutralLighting = Boolean(on); },
    });

    const cam = fakeViewport.camera || fakeViewport.perspCam;
    const vc = sceneData.viewportCamera || {};
    if (vc.position) cam.position.set(vc.position[0], vc.position[1], vc.position[2]);
    const tgt = vc.target || [0, 0, 0];
    cam.lookAt(tgt[0], tgt[1], tgt[2]);
    cam.updateMatrixWorld(true);

    const outCv = renderer.renderToCanvas(scene, cam, width, height, {
      hideHelpers: true,
      includeGrid: false,
      opaque: true,
    });
    if (!outCv) return null;
    const webp = await canvasToDataUrlAsync(outCv, 'image/webp', 0.72);
    return webp && webp.startsWith('data:image/webp') ? webp : await canvasToDataUrlAsync(outCv, 'image/jpeg', 0.76);
  } catch (_) {
    return null;
  } finally {
    try {
      renderer?.backend?.gl?.getExtension?.('WEBGL_lose_context')?.loseContext?.();
    } catch (_) { /* ignore */ }
    try { renderer?.dispose(); } catch (_) { /* ignore */ }
  }
}

export async function buildProjectFromModelFiles(fileList) {
  let files = Array.from(fileList || []);
  if (!files.length) throw new Error('No se seleccionó ningún archivo.');

  const zipFiles = files.filter((f) => /\.zip$/i.test(f.name));
  if (zipFiles.length) {
    const { ZipLoader } = await loadZipLoader();
    const zipLoader = new ZipLoader();
    const nonZip = files.filter((f) => !/\.zip$/i.test(f.name));
    for (const zf of zipFiles) {
      const extracted = await zipLoader.loadFile(zf);
      nonZip.push(...extracted);
    }
    files = nonZip;
  }

  const mainModel =
    files.find((f) => /\.(glb|gltf)$/i.test(f.name)) ||
    files.find((f) => /\.fbx$/i.test(f.name)) ||
    files.find((f) => /\.(prisma|prisma3d)$/i.test(f.name)) ||
    files.find((f) => /(^|\/)project\.proj$/i.test(f.relativePath || f.name)) ||
    files.find((f) => /\.proj$/i.test(f.name)) ||
    files.find((f) => /\.drc$/i.test(f.name)) ||
    files.find((f) => /\.obj$/i.test(f.name)) ||
    null;
  if (!mainModel) {
    throw new Error('Selecciona un archivo .glb, .gltf, .fbx, .prisma, .drc, .obj o .zip con un modelo 3D.');
  }

  const extras = files.filter((f) => f !== mainModel);
  let root = null;
  let clips = [];
  let explicitProjectName = null;

  if (/\.(prisma|prisma3d|proj)$/i.test(mainModel.name)) {
    const { PrismaLoader } = await loadPrismaLoader();
    const loader = new PrismaLoader();
    const prisma = await loader.loadFile(mainModel, extras);
    root = prisma.scene;
    clips = prisma.animations || [];
    if (prisma.meta?.projectName) {
      explicitProjectName = String(prisma.meta.projectName).trim();
    }
  } else if (/\.drc$/i.test(mainModel.name)) {
    const { DRACOLoader } = await loadDRACOLoader();
    const loader = new DRACOLoader();
    const geo = await loader.decodeGeometry(await mainModel.arrayBuffer());
    if (!geo?.attributes?.position || geo.attributes.position.count === 0) {
      throw new Error('El archivo .drc no contiene geometría válida.');
    }
    if (!geo.attributes.normal) {
      geo.computeNormals();
    }
    root = new Mesh(geo, new StandardMaterial({ color: 0xcbd5e1, roughness: 0.55 }));
  } else if (/\.fbx$/i.test(mainModel.name)) {
    const { FBXLoader } = await loadFBXLoader();
    const loader = new FBXLoader();
    const fbx = await loader.loadFile(mainModel, extras);
    root = fbx.scene;
    clips = fbx.animations || [];
  } else if (/\.obj$/i.test(mainModel.name)) {
    const { OBJLoader } = await loadOBJLoader();
    const loader = new OBJLoader();
    root = await loader.loadFile(mainModel, extras);
  } else {
    const { GLTFLoader } = await loadGLTFLoader();
    const loader = new GLTFLoader();
    const gltf = await loader.loadFile(mainModel, extras);
    root = gltf.scene;
    clips = gltf.animations || [];
  }

  if (!root) throw new Error('El archivo no contiene geometría válida.');

  autoScaleObject(root, { targetSize: 2.8, centerXZ: true, alignBottom: true });
  root.traverse((node) => {
    if (node.isMesh) {
      node.castShadow = true;
      node.receiveShadow = true;
    }
  });
  root.name = explicitProjectName || mainModel.name.replace(/\.[^.]+$/, '') || 'Modelo importado';

  const scene = new Scene();
  scene.add(root);

  const timelineProxy = {
    defaultDuration: 3.0,
    loopMode: 'repeat',
    speed: 1,
    autoKeyframe: true,
    snap: true,
    currentTime: 0,
    currentClip: clips[0] || null,
    getAllClips: () => clips,
    getClipOwner: () => root,
  };

  const tempStore = {
    userObjects: [root],
    spinObjects: new Set(),
    objectCounter: 1,
    folderCounter: 0,
    cameraCounter: 0,
    lightCounter: 0,
    grid: { visible: true },
    floor: { visible: true },
    animations: clips,
  };

  await prewarmSceneTextureCache({ sceneStore: tempStore, timeline: timelineProxy });

  const sceneData = serializeStudioScene({
    viewport: {
      scene,
      camera: null,
      perspCam: { fov: 50, position: { x: 4.5, y: 3.1, z: 5.5 } },
      controls: { target: { x: 0, y: 1.1, z: 0 } },
      orthoHalfH: 5.5,
    },
    sceneStore: tempStore,
    lighting: {
      fogColorHex: '#000000',
      fogEnabled: true,
      fogFar: 38,
      neutralMode: true,
      orbitLight: false,
      ambientLight: { intensity: 0 },
      dirLight: null,
      pointLight: null,
    },
    cameraView: null,
    timeline: timelineProxy,
    getCameraMeta: null,
    binaryTypedArrays: true,
  });

  sceneData.viewportCamera = {
    type: 'perspective',
    fov: 50,
    orthoHalfH: 5.5,
    position: [4.5, 3.1, 5.5],
    target: [0, 1.1, 0],
    activeSceneCameraUid: null,
  };
  sceneData.environment = { preset: 'none', intensity: 0.65, customDataUrl: null };
  sceneData.stage = {
    bgMode: 'sky',
    bgColor: '#000000',
    fogEnabled: true,
    fogFar: 38,
    gridVisible: true,
    floorVisible: true,
    neutralMode: true,
    orbitLight: false,
    ambientIntensity: 0,
    dirLight: {
      visible: false,
      intensity: 0,
      color: 0xfff3df,
      castShadow: false,
      mapSize: 1024,
      autoQuality: true,
      radius: 1.25,
      position: [7, 10, 6],
    },
    pointLight: {
      visible: false,
      intensity: 0,
      color: 0xffffff,
      castShadow: false,
      mapSize: 1024,
      autoQuality: true,
      radius: 1.25,
      position: [-4.5, 3.2, -3.5],
    },
  };

  const thumbnail = await renderThumbnailFromSceneData(sceneData);
  return {
    name: root.name,
    sceneData,
    thumbnail,
    objectCount: 1,
    clipCount: clips.length,
  };
}

async function exportProjectWithGLTFExporter(projectRecord, { binary = true, optimize = true, draco = false } = {}) {
  const sceneData = projectRecord?.sceneData;
  if (!sceneData) throw new Error('Este proyecto está vacío.');

  const scene = new Scene();
  const fakeStore = {
    grid: null,
    floor: null,
    userObjects: [],
    spinObjects: new Set(),
    animations: [],
    objectCounter: 0,
    folderCounter: 0,
    cameraCounter: 0,
    lightCounter: 0,
  };
  const clips = [];
  const timelineProxy = {
    clearAllClips() {},
    registerImportedClips(_owner, list) { clips.push(...list); },
    allClips: clips,
    getAllClips: () => clips,
    evaluateAt() {},
  };

  await restoreProjectSceneData(sceneData, {
    viewport: { scene, perspCam: new PerspectiveCamera(50, 16 / 9, 0.05, 800), orthoCam: null, camera: null },
    sceneStore: fakeStore,
    lighting: { fogColorHex: '#000000' },
    cameraView: {},
    timeline: timelineProxy,
  });

  if (!fakeStore.userObjects.length) {
    throw new Error('El proyecto no contiene objetos 3D para exportar.');
  }

  const { GLTFExporter } = await loadGLTFExporter();
  const exporter = new GLTFExporter();
  const exportClips = clips.filter((c) => c && c.getKeyframeTimes().length > 0);
  const result = await exporter.parse(scene, {
    binary,
    animations: exportClips,
    includeRigging: true,
    includeTextures: true,
    optimize: Boolean(optimize),
    draco: Boolean(draco),
  });

  if (binary) {
    return new Blob([result], { type: 'model/gltf-binary' });
  }
  const text = JSON.stringify(result, null, 2);
  return new Blob([text], { type: 'model/gltf+json' });
}

export async function exportProjectToGlbBlob(projectRecord, opts = {}) {
  return exportProjectWithGLTFExporter(projectRecord, { ...opts, binary: true });
}

export async function exportProjectToGltfBlob(projectRecord, opts = {}) {
  return exportProjectWithGLTFExporter(projectRecord, { ...opts, binary: false });
}
