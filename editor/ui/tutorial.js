import {
  isCssLandscape90,
  getVisibleViewportSize,
  getLogicalViewportSize,
  getLogicalSafeAreaInsets,
} from '../../made3d.module.js';

export const TUTORIAL_STORAGE_KEY = 'made3d_tutorial_state_v1';

export const TUTORIAL_SECTIONS = Object.freeze([
  {
    id: 'studio',
    title: 'Estudio · General',
    subtitle: 'Visor 3D, objetos, gizmo, modos y guardado',
    page: 'studio',
  },
  {
    id: 'modelar',
    title: 'Esculpido',
    subtitle: 'Pinceles 3D, radio, fuerza y simetría',
    page: 'studio',
    mode: 'modelar',
  },
  {
    id: 'edicion',
    title: 'Edición',
    subtitle: 'Caras, aristas, vértices, extruir y fusionar',
    page: 'studio',
    mode: 'edicion',
  },
  {
    id: 'pintar',
    title: 'Pintar',
    subtitle: 'Pinceles, círculo cromático y mapa UV',
    page: 'studio',
    mode: 'pintar',
  },
  {
    id: 'shaders',
    title: 'Shaders (Nodos)',
    subtitle: 'Nodos visuales, plantillas, GLSL y WebGPU',
    page: 'studio',
    mode: 'shaders',
  },
  {
    id: 'esqueleto',
    title: 'Esqueleto',
    subtitle: 'Huesos, fijado automático y pesos / IK',
    page: 'studio',
    mode: 'esqueleto',
  },
  {
    id: 'animacion',
    title: 'Animación',
    subtitle: 'Clips, línea de tiempo y keyframes',
    page: 'studio',
    mode: 'animacion',
  },
  {
    id: 'projects',
    title: 'Gestor de Proyectos',
    subtitle: 'Crear, importar, abrir estudio y ajustes',
    page: 'projects',
  },
]);

const DEFAULT_COMPLETED = Object.freeze({
  studio: false,
  projects: false,
  edicion: false,
  modelar: false,
  pintar: false,
  shaders: false,
  esqueleto: false,
  animacion: false,
});

const TUTORIAL_STEPS_BY_SECTION = Object.freeze({
  studio: [
    {
      id: 'studio-viewport',
      selectors: ['#viewport-wrap'],
      spotlightMode: 'center-ring',
      title: 'Muévete por el visor 3D',
      body: 'Arrastra con un dedo (o clic izquierdo) para rotar la cámara. Usa dos dedos (o rueda/clic derecho) para acercar o moverte, y mantén presionado el visor para opciones rápidas.',
      preferredSide: 'bottom',
    },
    {
      id: 'studio-scene',
      selectors: ['#btn-nav-scene'],
      title: 'Agrega objetos e importa modelos',
      body: 'Toca Escena para añadir cubos, esferas, luces, cámaras, personajes IK o importar archivos .glb, .fbx, .obj y .zip.',
      preferredSide: 'bottom',
    },
    {
      id: 'studio-dock',
      selectors: ['#bottom-dock'],
      title: 'Selecciona, mueve, rota y escala',
      body: 'Usa Cursor para seleccionar y cambia entre Mover, Rotar o Escalar. Haz doble toque en esos botones para escribir valores exactos X, Y y Z.',
      preferredSide: 'top',
    },
    {
      id: 'studio-mode',
      selectors: ['#btn-nav-mode'],
      title: 'Cambia de modo de trabajo',
      body: 'Aquí pasas de General a Esculpido, Edición, Pintar, Esqueleto o Animación. Cada modo tiene su propia mini-guía.',
      preferredSide: 'bottom',
    },
    {
      id: 'studio-save',
      selectors: ['#btn-quick-save-project', '#btn-nav-projects'],
      title: 'Guarda y administra tus proyectos',
      body: 'Toca este botón para guardar la escena y su miniatura. Con Proyectos puedes abrir otros modelos o exportar tu trabajo.',
      preferredSide: 'bottom',
    },
  ],
  projects: [
    {
      id: 'proj-new',
      selectors: ['#btn-new-project', '#btn-empty-new'],
      title: 'Crea tu primer proyecto 3D',
      body: 'Toca Nuevo proyecto para empezar desde un cubo, esfera, plano, arcilla o una escena vacía.',
      preferredSide: 'bottom',
    },
    {
      id: 'proj-import',
      selectors: ['#btn-import-files', '#btn-empty-import'],
      title: 'Importa modelos o respaldos',
      body: 'Carga proyectos .made3d o importa modelos .glb, .gltf, .fbx, .drc, .obj y .zip directo a tu lista.',
      preferredSide: 'bottom',
    },
    {
      id: 'proj-open',
      selectors: ['#projects-grid .project-card', '#project-search'],
      title: 'Abre y organiza tus proyectos',
      body: 'Toca un proyecto de la lista para entrar directo al estudio 3D, o usa los botones de cada tarjeta para renombrar, duplicar, exportar o borrar.',
      preferredSide: 'bottom',
    },
    {
      id: 'proj-settings',
      selectors: ['#btn-hub-settings'],
      title: 'Configura tema, orientación y carpeta',
      body: 'Aquí cambias el tema visual, la vista horizontal en teléfono y la carpeta donde se guardan tus proyectos.',
      preferredSide: 'bottom',
    },
  ],
  modelar: [
    {
      id: 'sculpt-brushes',
      selectors: ['#sculpt-brush-bar'],
      title: 'Elige un pincel de escultura',
      body: 'Toca Dibujar, Arcilla, Agarrar, Suavizar o Inflar y desliza sobre el modelo para darle forma.',
      preferredSide: 'right',
    },
    {
      id: 'sculpt-params',
      selectors: ['#sculpt-params-bar'],
      title: 'Ajusta el radio y la fuerza',
      body: 'Mueve Radio para cambiar el tamaño del pincel y Fuerza para controlar cuánto empuja o hunde.',
      preferredSide: 'left',
    },
    {
      id: 'sculpt-more',
      selectors: ['#btn-sculpt-more'],
      title: 'Simetría, subdivisión y arcilla',
      body: 'Toca los tres puntos para activar simetría espejo, aumentar detalle con Subdividir ×4 o crear otra esfera.',
      preferredSide: 'left',
    },
  ],
  edicion: [
    {
      id: 'edit-sel',
      selectors: ['#edit-sel-bar'],
      title: 'Elige Caras, Aristas o Vértices',
      body: 'Cambia aquí qué elemento quieres seleccionar y luego muévelo, rótalo o escálalo con el gizmo.',
      preferredSide: 'bottom',
    },
    {
      id: 'edit-tools',
      selectors: ['#edit-tool-bar'],
      title: 'Extruir, dividir, alisar y fusionar',
      body: 'Toca Extruir para sacar caras, Dividir para cortar la malla, o Fusionar para unir vértices y piezas.',
      preferredSide: 'right',
    },
    {
      id: 'edit-more',
      selectors: ['#btn-edit-more'],
      title: 'Herramientas extra y densidad',
      body: 'Toca los tres puntos para selección múltiple, recuadro, biselar bordes, rellenar huecos o ajustar densidad.',
      preferredSide: 'right',
    },
  ],
  pintar: [
    {
      id: 'paint-brushes',
      selectors: ['#paint-brush-bar'],
      title: 'Elige herramienta de pintura',
      body: 'Usa Pincel, Spray, Relleno, Borrador o Gotero sobre el modelo. Haz doble toque en Pincel para cambiar su punta.',
      preferredSide: 'right',
    },
    {
      id: 'paint-color',
      selectors: ['#btn-paint-color', '#paint-params-bar'],
      title: 'Cambia el color y brillo',
      body: 'Toca aquí para abrir el círculo cromático, escribir códigos hexadecimales o usar la paleta rápida.',
      preferredSide: 'left',
    },
    {
      id: 'paint-more',
      selectors: ['#btn-paint-more'],
      title: 'Simetría, textura y relleno total',
      body: 'En los tres puntos activas la simetría espejo, cambias la dureza o rellenas toda la malla de un color.',
      preferredSide: 'left',
    },
    {
      id: 'paint-uv',
      selectors: ['#paint-uv-card'],
      title: 'Revisa el mapa UV en vivo',
      body: 'Toca esta tarjeta para abrir la textura en grande, ver las islas UV o descargarla.',
      preferredSide: 'right',
    },
  ],
  shaders: [
    {
      id: 'shader-add',
      selectors: ['#btn-shader-add-node', '#btn-shader-templates'],
      title: 'Agrega nodos o elige una plantilla',
      body: 'Inserta bloques de Ruido, Voronoi, Fresnel, Ondas o Rampa de Color, o carga Agua, Lava, Holograma o Cristal desde Plantillas.',
      preferredSide: 'bottom',
    },
    {
      id: 'shader-stage',
      selectors: ['#shader-node-stage'],
      title: 'Conecta nodos en vivo',
      body: 'Arrastra de una bolita de salida a una de entrada (o toca salida y luego entrada) para ver el shader en tiempo real sobre el visor 3D.',
      preferredSide: 'left',
    },
    {
      id: 'shader-apply',
      selectors: ['#btn-shader-menu', '#btn-shader-code'],
      title: 'Gestiona y aplica shaders',
      body: 'En el menú ☰ puedes crear, renombrar, borrar, ver código o activar/desactivar cada shader en el objeto o toda la escena; con ? ves su nombre, detalles y qué objetos lo usan.',
      preferredSide: 'bottom',
    },
  ],
  esqueleto: [
    {
      id: 'rig-ik-bar',
      selectors: ['#rig-ik-bar'],
      title: 'Coloca los puntos del esqueleto IK',
      body: 'Mueve las bolitas hacia las articulaciones del personaje, usa Espejo para ambos lados y toca Aceptar al terminar.',
      preferredSide: 'right',
      onlyWhenVisible: true,
    },
    {
      id: 'rig-bone',
      selectors: ['#btn-rig-bone', '#rig-tool-bar'],
      title: 'Traza los huesos del modelo',
      body: 'Activa Hueso y arrastra sobre tu modelo para crear huesos conectados. Usa Imán para centrarlos y Espejo para clonar al otro lado.',
      preferredSide: 'right',
    },
    {
      id: 'rig-bind',
      selectors: ['#btn-rig-bind'],
      title: 'Fija el esqueleto a la malla',
      body: 'Cuando termines de colocar los huesos, toca Fijar para vincularlos al modelo con pesos automáticos.',
      preferredSide: 'right',
    },
    {
      id: 'rig-weights',
      selectors: ['#btn-rig-weights', '#rig-weights-bar'],
      title: 'Pinta y suaviza los pesos',
      body: 'Con el esqueleto fijado, toca Pesos para ajustar qué parte de la malla se mueve con cada hueso.',
      preferredSide: 'right',
    },
  ],
  animacion: [
    {
      id: 'anim-menu',
      selectors: ['#btn-anim-menu', '#anim-top-left'],
      title: 'Crea o elige una animación',
      body: 'Toca este menú para crear un clip nuevo o cambiar entre las animaciones del objeto seleccionado.',
      preferredSide: 'right',
    },
    {
      id: 'anim-track',
      selectors: ['#anim-tl-track-wrap', '#anim-timeline'],
      title: 'Muévete en la línea de tiempo',
      body: 'Arrastra sobre la regla de segundos para elegir el momento donde vas a cambiar la posición o pose.',
      preferredSide: 'top',
    },
    {
      id: 'anim-kf',
      selectors: ['#btn-tl-keyframe'],
      title: 'Guarda poses clave (Keyframes)',
      body: 'Mueve, rota o escala el objeto/hueso y toca el rombo para grabar un keyframe en ese segundo.',
      preferredSide: 'top',
    },
    {
      id: 'anim-play',
      selectors: ['#btn-tl-play'],
      title: 'Reproduce y revisa tu animación',
      body: 'Toca Play para previsualizar el movimiento. También puedes suavizar las curvas desde el icono de curva.',
      preferredSide: 'top',
    },
  ],
});

let _styleInjected = false;
let _activeTour = null;
let _welcomeModalEl = null;
let _menuModalEl = null;

function isPreloadSearch(win = typeof window !== 'undefined' ? window : null) {
  try {
    return new URLSearchParams(win?.location?.search || '').get('made3d_preload') === '1';
  } catch (_) {
    return false;
  }
}

function getSectionMeta(sectionId) {
  return TUTORIAL_SECTIONS.find((s) => s.id === sectionId) || null;
}

export function getTutorialSteps(sectionId) {
  return (TUTORIAL_STEPS_BY_SECTION[sectionId] || []).map((s) => ({ ...s }));
}

export function readTutorialState(
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const base = {
    welcomeAsked: false,
    autoSectionHints: true,
    completed: { ...DEFAULT_COMPLETED },
  };
  if (!storage || typeof storage.getItem !== 'function') return base;
  try {
    const raw = storage.getItem(TUTORIAL_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return base;
    const completed = { ...DEFAULT_COMPLETED };
    if (parsed.completed && typeof parsed.completed === 'object') {
      for (const key of Object.keys(DEFAULT_COMPLETED)) {
        completed[key] = Boolean(parsed.completed[key]);
      }
    }
    return {
      welcomeAsked: Boolean(parsed.welcomeAsked),
      autoSectionHints:
        parsed.autoSectionHints === undefined ? true : Boolean(parsed.autoSectionHints),
      completed,
    };
  } catch (_) {
    return base;
  }
}

export function writeTutorialState(
  patch,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const current = readTutorialState(storage);
  const next = {
    welcomeAsked:
      patch && typeof patch.welcomeAsked === 'boolean'
        ? patch.welcomeAsked
        : current.welcomeAsked,
    autoSectionHints:
      patch && typeof patch.autoSectionHints === 'boolean'
        ? patch.autoSectionHints
        : current.autoSectionHints,
    completed: {
      ...current.completed,
      ...(patch?.completed && typeof patch.completed === 'object' ? patch.completed : {}),
    },
  };
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(TUTORIAL_STORAGE_KEY, JSON.stringify(next));
    } catch (_) {
      /* ignore quota / privacy errors */
    }
  }
  return next;
}

export function markSectionCompleted(
  sectionId,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  if (!sectionId || !(sectionId in DEFAULT_COMPLETED)) return readTutorialState(storage);
  return writeTutorialState(
    {
      welcomeAsked: true,
      completed: { [sectionId]: true },
    },
    storage
  );
}

export function resetTutorialState(
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) {
  const reset = {
    welcomeAsked: true,
    autoSectionHints: true,
    completed: { ...DEFAULT_COMPLETED },
  };
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(TUTORIAL_STORAGE_KEY, JSON.stringify(reset));
    } catch (_) {}
  }
  return reset;
}

export function rectToLogicalTutorialRect(
  rect,
  {
    win = typeof window !== 'undefined' ? window : null,
    doc = typeof document !== 'undefined' ? document : null,
    forceRotated = null,
  } = {}
) {
  if (!rect) return null;
  const left = Number(rect.left ?? 0);
  const top = Number(rect.top ?? 0);
  const right = Number(rect.right ?? left + Number(rect.width ?? 0));
  const bottom = Number(rect.bottom ?? top + Number(rect.height ?? 0));
  const width = Number(rect.width ?? right - left);
  const height = Number(rect.height ?? bottom - top);

  const rotated =
    typeof forceRotated === 'boolean' ? forceRotated : isCssLandscape90(doc);
  if (rotated) {
    const phys = getVisibleViewportSize(win, doc);
    const physW = Number(phys?.width || win?.innerWidth || 0);
    return {
      left: top,
      top: physW - right,
      right: bottom,
      bottom: physW - left,
      width: height,
      height: width,
    };
  }
  return { left, top, right, bottom, width, height };
}

function clamp(val, min, max) {
  if (max < min) return min;
  return Math.min(Math.max(val, min), max);
}

export function computeTutorialCalloutLayout({
  targetRect,
  viewportWidth,
  viewportHeight,
  safeInsets = { top: 0, right: 0, bottom: 0, left: 0 },
  cardWidth = 310,
  cardHeight = 192,
  preferredSide = 'auto',
  spotlightMode = 'element',
  gap = 46,
} = {}) {
  const vw = Math.max(240, Number(viewportWidth) || 360);
  const vh = Math.max(220, Number(viewportHeight) || 640);
  const safeLeft = Math.max(0, Number(safeInsets?.left || 0));
  const safeRight = Math.max(0, Number(safeInsets?.right || 0));
  const safeTop = Math.max(0, Number(safeInsets?.top || 0));
  const safeBottom = Math.max(0, Number(safeInsets?.bottom || 0));

  const margin = 12;
  const minX = safeLeft + margin;
  const maxX = Math.max(minX, vw - safeRight - margin - cardWidth);
  const minY = safeTop + margin;
  const maxY = Math.max(minY, vh - safeBottom - margin - cardHeight);

  const clampedCardWidth = Math.min(cardWidth, Math.max(200, vw - safeLeft - safeRight - margin * 2));
  const effectiveMaxX = Math.max(minX, vw - safeRight - margin - clampedCardWidth);

  const coversViewport =
    Boolean(targetRect) &&
    targetRect.width > vw * 0.72 &&
    targetRect.height > vh * 0.72;

  if (!targetRect || spotlightMode === 'center-ring' || coversViewport) {
    const centerX = targetRect
      ? targetRect.left + targetRect.width * 0.5
      : vw * 0.5;
    const centerY = targetRect
      ? clamp(targetRect.top + targetRect.height * 0.42, minY + 56, vh - safeBottom - cardHeight - 72)
      : vh * 0.36;
    const ringSize = Math.min(116, Math.round(Math.min(vw, vh) * 0.26));
    const spotlight = {
      left: Math.round(centerX - ringSize * 0.5),
      top: Math.round(centerY - ringSize * 0.5),
      width: ringSize,
      height: ringSize,
      isCircle: true,
    };

    const spaceBelow = vh - safeBottom - margin - (spotlight.top + spotlight.height);
    const placeBelow = spaceBelow >= cardHeight + 34 || spotlight.top < minY + cardHeight + 34;
    const cardLeft = Math.round(clamp(centerX - clampedCardWidth * 0.5, minX, effectiveMaxX));
    const cardTop = Math.round(
      clamp(
        placeBelow
          ? spotlight.top + spotlight.height + 40
          : spotlight.top - cardHeight - 40,
        minY,
        maxY
      )
    );
    const fromX = Math.round(clamp(centerX, cardLeft + 24, cardLeft + clampedCardWidth - 24));
    const fromY = placeBelow ? cardTop : cardTop + cardHeight;
    const toX = Math.round(centerX);
    const toY = placeBelow
      ? spotlight.top + spotlight.height + 6
      : spotlight.top - 6;

    return {
      side: placeBelow ? 'bottom' : 'top',
      spotlight,
      card: {
        left: cardLeft,
        top: cardTop,
        width: clampedCardWidth,
      },
      arrow: {
        fromX,
        fromY,
        toX,
        toY,
      },
    };
  }

  const pad = 6;
  const spotLeft = Math.round(Math.max(4, targetRect.left - pad));
  const spotTop = Math.round(Math.max(4, targetRect.top - pad));
  const spotRight = Math.round(Math.min(vw - 4, targetRect.right + pad));
  const spotBottom = Math.round(Math.min(vh - 4, targetRect.bottom + pad));
  const spotlight = {
    left: spotLeft,
    top: spotTop,
    width: Math.max(24, spotRight - spotLeft),
    height: Math.max(24, spotBottom - spotTop),
    isCircle: false,
  };

  const targetCx = spotlight.left + spotlight.width * 0.5;
  const targetCy = spotlight.top + spotlight.height * 0.5;

  const avail = {
    bottom: vh - safeBottom - margin - (spotlight.top + spotlight.height),
    top: spotlight.top - (safeTop + margin),
    right: vw - safeRight - margin - (spotlight.left + spotlight.width),
    left: spotlight.left - (safeLeft + margin),
  };
  const fits = {
    bottom: avail.bottom >= cardHeight + gap,
    top: avail.top >= cardHeight + gap,
    right: avail.right >= clampedCardWidth + gap,
    left: avail.left >= clampedCardWidth + gap,
  };

  let side = 'bottom';
  if (preferredSide !== 'auto' && fits[preferredSide]) {
    side = preferredSide;
  } else {
    const scores = {
      bottom: avail.bottom - (cardHeight + gap),
      top: avail.top - (cardHeight + gap),
      right: avail.right - (clampedCardWidth + gap),
      left: avail.left - (clampedCardWidth + gap),
    };
    const order = preferredSide !== 'auto'
      ? [preferredSide, 'bottom', 'top', 'right', 'left']
      : ['bottom', 'top', 'right', 'left'];
    let bestSide = order[0];
    let bestScore = -Infinity;
    for (const s of order) {
      const bonus = s === preferredSide ? 18 : 0;
      if (scores[s] + bonus > bestScore) {
        bestScore = scores[s] + bonus;
        bestSide = s;
      }
    }
    side = bestSide;
  }

  let cardLeft = minX;
  let cardTop = minY;
  let fromX = targetCx;
  let fromY = targetCy;
  let toX = targetCx;
  let toY = targetCy;

  if (side === 'bottom') {
    cardLeft = clamp(targetCx - clampedCardWidth * 0.5, minX, effectiveMaxX);
    cardTop = clamp(spotlight.top + spotlight.height + gap, minY, maxY);
    fromX = clamp(targetCx, cardLeft + 26, cardLeft + clampedCardWidth - 26);
    fromY = cardTop;
    toX = clamp(targetCx, spotlight.left + 8, spotlight.left + spotlight.width - 8);
    toY = spotlight.top + spotlight.height + 5;
  } else if (side === 'top') {
    cardLeft = clamp(targetCx - clampedCardWidth * 0.5, minX, effectiveMaxX);
    cardTop = clamp(spotlight.top - gap - cardHeight, minY, maxY);
    fromX = clamp(targetCx, cardLeft + 26, cardLeft + clampedCardWidth - 26);
    fromY = cardTop + cardHeight;
    toX = clamp(targetCx, spotlight.left + 8, spotlight.left + spotlight.width - 8);
    toY = spotlight.top - 5;
  } else if (side === 'right') {
    cardLeft = clamp(spotlight.left + spotlight.width + gap, minX, effectiveMaxX);
    cardTop = clamp(targetCy - cardHeight * 0.5, minY, maxY);
    fromX = cardLeft;
    fromY = clamp(targetCy, cardTop + 26, cardTop + cardHeight - 26);
    toX = spotlight.left + spotlight.width + 5;
    toY = clamp(targetCy, spotlight.top + 8, spotlight.top + spotlight.height - 8);
  } else {
    cardLeft = clamp(spotlight.left - gap - clampedCardWidth, minX, effectiveMaxX);
    cardTop = clamp(targetCy - cardHeight * 0.5, minY, maxY);
    fromX = cardLeft + clampedCardWidth;
    fromY = clamp(targetCy, cardTop + 26, cardTop + cardHeight - 26);
    toX = spotlight.left - 5;
    toY = clamp(targetCy, spotlight.top + 8, spotlight.top + spotlight.height - 8);
  }

  return {
    side,
    spotlight,
    card: {
      left: Math.round(cardLeft),
      top: Math.round(cardTop),
      width: Math.round(clampedCardWidth),
    },
    arrow: {
      fromX: Math.round(fromX),
      fromY: Math.round(fromY),
      toX: Math.round(toX),
      toY: Math.round(toY),
    },
  };
}

function injectTutorialStyles(doc = document) {
  if (_styleInjected || !doc?.head || typeof doc.createElement !== 'function') return;
  if (doc.getElementById?.('made3d-tutorial-styles')) {
    _styleInjected = true;
    return;
  }
  _styleInjected = true;
  const style = doc.createElement('style');
  style.id = 'made3d-tutorial-styles';
  style.textContent = `
    @keyframes m3dTutPulse {
      0%, 100% {
        box-shadow: 0 0 0 9999px rgba(7, 9, 13, 0.72), 0 0 0 3px var(--accent-soft, rgba(245, 158, 11, 0.25)), 0 0 18px var(--accent-soft, rgba(245, 158, 11, 0.32));
      }
      50% {
        box-shadow: 0 0 0 9999px rgba(7, 9, 13, 0.72), 0 0 0 7px var(--accent-soft, rgba(245, 158, 11, 0.36)), 0 0 28px var(--accent-border, rgba(245, 158, 11, 0.55));
      }
    }
    @keyframes m3dTutDotPulse {
      0%, 100% {
        transform: scale(1);
        opacity: 0.95;
      }
      50% {
        transform: scale(1.45);
        opacity: 0.45;
      }
    }
    @keyframes m3dTutArrowNudge {
      0%, 100% {
        opacity: 0.92;
      }
      50% {
        opacity: 1;
      }
    }
    .m3d-tut-modal,
    .m3d-tut-overlay {
      position: fixed;
      inset: 0;
      z-index: 212;
      font-family: var(--font, -apple-system, BlinkMacSystemFont, sans-serif);
      color: var(--text, #eef0f4);
    }
    .m3d-tut-modal {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: calc(14px + var(--safe-top, 0px)) calc(14px + var(--safe-right, 0px)) calc(14px + var(--safe-bottom, 0px)) calc(14px + var(--safe-left, 0px));
      background: rgba(8, 10, 14, 0.74);
      backdrop-filter: blur(8px);
    }
    .m3d-tut-modal[hidden],
    .m3d-tut-overlay[hidden] {
      display: none !important;
    }
    html.is-mobile-landscape-90 .m3d-tut-modal,
    html.is-mobile-landscape-90 .m3d-tut-overlay {
      top: 0;
      left: 0;
      right: auto;
      bottom: auto;
      width: var(--app-vw, 100vh);
      height: var(--app-vh, 100vw);
      transform-origin: top left;
      transform: translate3d(100vw, 0, 0) rotate(90deg);
      overflow: hidden;
    }
    html.is-mobile-landscape-90 .m3d-tut-modal {
      backdrop-filter: none;
      background: rgba(8, 10, 14, 0.86);
    }
    .m3d-tut-modal-card {
      width: 100%;
      max-width: min(440px, calc(var(--app-vw, 100vw) - 24px - var(--safe-left, 0px) - var(--safe-right, 0px)));
      max-height: calc(var(--app-vh, 100vh) - 22px - var(--safe-top, 0px) - var(--safe-bottom, 0px));
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 18px;
      border-radius: var(--radius-lg, 15px);
      background: var(--panel-solid, #16181f);
      border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.17));
      box-shadow: var(--shadow, 0 18px 44px rgba(0, 0, 0, 0.62));
    }
    .m3d-tut-welcome-head {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .m3d-tut-welcome-icon {
      width: 44px;
      height: 44px;
      border-radius: 12px;
      background: var(--accent-soft, rgba(245, 158, 11, 0.16));
      border: 1px solid var(--accent-border, rgba(245, 158, 11, 0.45));
      color: var(--accent-ink, #fde68a);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .m3d-tut-welcome-icon svg {
      width: 22px;
      height: 22px;
    }
    .m3d-tut-title {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
      line-height: 1.25;
      color: var(--text, #eef0f4);
    }
    .m3d-tut-desc {
      margin: 0;
      font-size: 12.5px;
      line-height: 1.48;
      color: var(--text-dim, #a0a7b5);
    }
    .m3d-tut-welcome-actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 2px;
    }
    .m3d-tut-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 34px;
      padding: 0 13px;
      border-radius: 9px;
      border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.17));
      background: var(--panel-hover, #1c1f29);
      color: var(--text, #eef0f4);
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      transition: background 130ms ease, border-color 130ms ease, transform 110ms ease;
    }
    .m3d-tut-btn:hover {
      border-color: var(--accent-border, rgba(245, 158, 11, 0.48));
      background: rgba(255, 255, 255, 0.08);
    }
    .m3d-tut-btn:active {
      transform: scale(0.98);
    }
    .m3d-tut-btn.is-primary {
      background: var(--accent, #f59e0b);
      border-color: var(--accent, #f59e0b);
      color: var(--accent-contrast, #111215);
    }
    .m3d-tut-btn.is-primary:hover {
      background: var(--accent-strong, #d97706);
      border-color: var(--accent-strong, #d97706);
    }
    .m3d-tut-btn.is-sm {
      height: 29px;
      padding: 0 10px;
      font-size: 11.5px;
      border-radius: 8px;
    }
    .m3d-tut-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .m3d-tut-menu-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
    }
    .m3d-tut-close-x {
      width: 30px;
      height: 30px;
      border-radius: 8px;
      border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.16));
      background: var(--panel-hover, #1c1f29);
      color: var(--text, #eef0f4);
      font-size: 18px;
      line-height: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
    }
    .m3d-tut-list {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    .m3d-tut-sec-item {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 4px;
      padding: 10px 11px;
      border-radius: 11px;
      border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.16));
      background: var(--panel-hover, #1c1f29);
      color: var(--text, #eef0f4);
      text-align: left;
      cursor: pointer;
      transition: border-color 130ms ease, background 130ms ease;
    }
    .m3d-tut-sec-item:hover {
      border-color: var(--accent-border, rgba(245, 158, 11, 0.48));
      background: var(--accent-soft, rgba(245, 158, 11, 0.14));
    }
    .m3d-tut-sec-top {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .m3d-tut-sec-top strong {
      font-size: 12.5px;
      font-weight: 700;
      line-height: 1.2;
    }
    .m3d-tut-sec-item small {
      font-size: 11px;
      line-height: 1.35;
      color: var(--text-dim, #a0a7b5);
    }
    .m3d-tut-sec-badge {
      padding: 2px 6px;
      border-radius: 5px;
      font-family: var(--mono, monospace);
      font-size: 9.5px;
      font-weight: 700;
      border: 1px solid var(--border-strong, rgba(255, 255, 255, 0.16));
      color: var(--text-dim, #a0a7b5);
      background: rgba(255, 255, 255, 0.04);
      flex-shrink: 0;
    }
    .m3d-tut-sec-badge.is-done {
      border-color: rgba(52, 211, 153, 0.48);
      background: rgba(52, 211, 153, 0.14);
      color: #a7f3d0;
    }
    .m3d-tut-menu-foot {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-top: 6px;
      border-top: 1px solid var(--border, rgba(255, 255, 255, 0.1));
    }
    .m3d-tut-check {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-size: 11.5px;
      color: var(--text-dim, #a0a7b5);
      cursor: pointer;
    }
    .m3d-tut-check input {
      accent-color: var(--accent, #f59e0b);
    }

    /* Overlay interactivo de flechas y foco */
    .m3d-tut-overlay {
      overflow: hidden;
      pointer-events: auto;
    }
    .m3d-tut-spotlight {
      position: absolute;
      border-radius: 12px;
      border: 2px solid var(--accent, #f59e0b);
      box-shadow: 0 0 0 9999px rgba(7, 9, 13, 0.72);
      pointer-events: none;
      animation: m3dTutPulse 1.8s ease-in-out infinite;
      transition: left 200ms ease, top 200ms ease, width 200ms ease, height 200ms ease, border-radius 200ms ease;
    }
    .m3d-tut-spotlight.is-circle {
      border-radius: 999px;
      border-style: dashed;
    }
    .m3d-tut-svg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      z-index: 2;
      animation: m3dTutArrowNudge 1.5s ease-in-out infinite;
    }
    .m3d-tut-pulse-ring {
      transform-box: fill-box;
      transform-origin: center;
      animation: m3dTutDotPulse 1.4s ease-in-out infinite;
    }
    .m3d-tut-card {
      position: absolute;
      z-index: 3;
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 13px 14px 12px;
      border-radius: var(--radius-md, 13px);
      background: var(--panel-solid, #16181f);
      border: 1.5px solid var(--accent-border, rgba(245, 158, 11, 0.55));
      box-shadow: 0 18px 42px rgba(0, 0, 0, 0.68);
      transition: left 200ms ease, top 200ms ease;
    }
    .m3d-tut-card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .m3d-tut-step-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--accent-soft, rgba(245, 158, 11, 0.16));
      border: 1px solid var(--accent-border, rgba(245, 158, 11, 0.45));
      color: var(--accent-ink, #fde68a);
      font-family: var(--mono, monospace);
      font-size: 10.5px;
      font-weight: 700;
    }
    .m3d-tut-card-title {
      margin: 0;
      font-size: 14.5px;
      font-weight: 700;
      line-height: 1.25;
      color: var(--text, #eef0f4);
    }
    .m3d-tut-card-body {
      margin: 0;
      font-size: 12px;
      line-height: 1.45;
      color: var(--text-dim, #a0a7b5);
    }
    .m3d-tut-dots {
      display: flex;
      align-items: center;
      gap: 5px;
    }
    .m3d-tut-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.22);
      transition: width 160ms ease, background 160ms ease;
    }
    .m3d-tut-dot.is-active {
      width: 16px;
      background: var(--accent, #f59e0b);
    }
    .m3d-tut-card-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-top: 2px;
    }
    .m3d-tut-card-nav {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    @media (max-width: 480px) {
      .m3d-tut-list {
        grid-template-columns: 1fr;
      }
    }
  `;
  doc.head.appendChild(style);
}

function isElementVisibleForTour(el, win = window) {
  if (!el || el.hidden) return false;
  if (el.closest?.('[hidden]')) return false;
  if (typeof el.getBoundingClientRect !== 'function') return false;
  const rect = el.getBoundingClientRect();
  if (!rect || rect.width < 4 || rect.height < 4) return false;
  if (typeof win?.getComputedStyle === 'function') {
    const cs = win.getComputedStyle(el);
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0)) {
      return false;
    }
  }
  return true;
}

function resolveStepTarget(step, doc, win) {
  const selectors = Array.isArray(step?.selectors) ? step.selectors : [];
  for (const sel of selectors) {
    const el = doc?.querySelector?.(sel);
    if (el && isElementVisibleForTour(el, win)) {
      return el;
    }
  }
  return null;
}

function buildSectionPlayableSteps(sectionId, doc, win) {
  const rawSteps = getTutorialSteps(sectionId);
  const resolved = [];
  for (const step of rawSteps) {
    const target = resolveStepTarget(step, doc, win);
    if (!target) {
      if (step.onlyWhenVisible || (Array.isArray(step.selectors) && step.selectors.length > 0)) {
        continue;
      }
    }
    resolved.push({ ...step, target });
  }
  if (!resolved.length && rawSteps.length) {
    return rawSteps.map((step) => ({ ...step, target: null }));
  }
  return resolved;
}

function buildCurvedArrowPath(fromX, fromY, toX, toY) {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const dist = Math.hypot(dx, dy);
  if (dist < 4) {
    return {
      pathD: `M ${fromX} ${fromY} L ${toX} ${toY}`,
      headPoints: `${toX},${toY}`,
    };
  }

  let c1x = fromX + dx * 0.45;
  let c1y = fromY;
  let c2x = toX;
  let c2y = fromY + dy * 0.55;
  if (Math.abs(dy) >= Math.abs(dx)) {
    c1x = fromX;
    c1y = fromY + dy * 0.45;
    c2x = toX;
    c2y = fromY + dy * 0.65;
  }

  const tangentX = toX - c2x;
  const tangentY = toY - c2y;
  const angle = Math.atan2(
    Math.hypot(tangentX, tangentY) > 1 ? tangentY : dy,
    Math.hypot(tangentX, tangentY) > 1 ? tangentX : dx
  );
  const headLen = 11;
  const wing = 0.52;
  const p1x = Math.round((toX - headLen * Math.cos(angle - wing)) * 10) / 10;
  const p1y = Math.round((toY - headLen * Math.sin(angle - wing)) * 10) / 10;
  const p2x = Math.round((toX - headLen * Math.cos(angle + wing)) * 10) / 10;
  const p2y = Math.round((toY - headLen * Math.sin(angle + wing)) * 10) / 10;

  return {
    pathD: `M ${fromX} ${fromY} C ${Math.round(c1x)} ${Math.round(c1y)}, ${Math.round(c2x)} ${Math.round(c2y)}, ${toX} ${toY}`,
    headPoints: `${toX},${toY} ${p1x},${p1y} ${p2x},${p2y}`,
  };
}

export function closeActiveTutorial({ markDone = false, storage = typeof localStorage !== 'undefined' ? localStorage : null } = {}) {
  if (!_activeTour) return;
  const { overlay, cleanup, sectionId } = _activeTour;
  _activeTour = null;
  cleanup?.();
  overlay?.remove?.();
  if (markDone && sectionId) {
    markSectionCompleted(sectionId, storage);
  }
}

export function startTutorialSection(
  sectionId,
  {
    doc = typeof document !== 'undefined' ? document : null,
    win = typeof window !== 'undefined' ? window : null,
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    onComplete = null,
    onStepChange = null,
  } = {}
) {
  if (!doc || !win || !doc.body || isPreloadSearch(win)) return null;
  const meta = getSectionMeta(sectionId);
  if (!meta) return null;

  closeActiveTutorial({ markDone: false, storage });
  if (_welcomeModalEl) _welcomeModalEl.hidden = true;
  if (_menuModalEl) _menuModalEl.hidden = true;

  injectTutorialStyles(doc);
  const steps = buildSectionPlayableSteps(sectionId, doc, win);
  if (!steps.length) return null;

  const overlay = doc.createElement('div');
  overlay.id = 'm3d-tutorial-overlay';
  overlay.className = 'm3d-tut-overlay';
  overlay.setAttribute?.('role', 'dialog');
  overlay.setAttribute?.('aria-modal', 'true');
  overlay.setAttribute?.('aria-label', `Tutorial: ${meta.title}`);

  overlay.innerHTML = `
    <div id="m3d-tut-spotlight" class="m3d-tut-spotlight"></div>
    <svg id="m3d-tut-svg" class="m3d-tut-svg" aria-hidden="true">
      <path id="m3d-tut-arrow-shaft" fill="none" stroke="var(--accent, #f59e0b)" stroke-width="3" stroke-linecap="round" stroke-dasharray="6 5" />
      <polygon id="m3d-tut-arrow-head" fill="var(--accent, #f59e0b)" />
      <circle id="m3d-tut-arrow-pulse" class="m3d-tut-pulse-ring" r="7" fill="none" stroke="var(--accent-ink, #fde68a)" stroke-width="2" />
    </svg>
    <div id="m3d-tut-card" class="m3d-tut-card">
      <div class="m3d-tut-card-head">
        <span id="m3d-tut-step-pill" class="m3d-tut-step-pill"></span>
        <div id="m3d-tut-dots" class="m3d-tut-dots"></div>
      </div>
      <h3 id="m3d-tut-card-title" class="m3d-tut-card-title"></h3>
      <p id="m3d-tut-card-body" class="m3d-tut-card-body"></p>
      <div class="m3d-tut-card-foot">
        <button type="button" id="btn-tut-skip" class="m3d-tut-btn is-sm">Saltar</button>
        <div class="m3d-tut-card-nav">
          <button type="button" id="btn-tut-prev" class="m3d-tut-btn is-sm">Anterior</button>
          <button type="button" id="btn-tut-next" class="m3d-tut-btn is-sm is-primary">Siguiente</button>
        </div>
      </div>
    </div>
  `;

  doc.body.appendChild(overlay);

  const spotlightEl = overlay.querySelector('#m3d-tut-spotlight');
  const svgEl = overlay.querySelector('#m3d-tut-svg');
  const shaftEl = overlay.querySelector('#m3d-tut-arrow-shaft');
  const headEl = overlay.querySelector('#m3d-tut-arrow-head');
  const pulseEl = overlay.querySelector('#m3d-tut-arrow-pulse');
  const cardEl = overlay.querySelector('#m3d-tut-card');
  const pillEl = overlay.querySelector('#m3d-tut-step-pill');
  const dotsEl = overlay.querySelector('#m3d-tut-dots');
  const titleEl = overlay.querySelector('#m3d-tut-card-title');
  const bodyEl = overlay.querySelector('#m3d-tut-card-body');
  const btnSkip = overlay.querySelector('#btn-tut-skip');
  const btnPrev = overlay.querySelector('#btn-tut-prev');
  const btnNext = overlay.querySelector('#btn-tut-next');

  let stepIdx = 0;

  const positionCurrentStep = () => {
    const step = steps[stepIdx];
    if (!step) return;
    const liveTarget = resolveStepTarget(step, doc, win) || step.target;
    const targetRect = liveTarget
      ? rectToLogicalTutorialRect(liveTarget.getBoundingClientRect(), { win, doc })
      : null;

    const logicalVp = getLogicalViewportSize(win, doc);
    const vw = Number(logicalVp?.width || win.innerWidth || 360);
    const vh = Number(logicalVp?.height || win.innerHeight || 640);
    const safe = getLogicalSafeAreaInsets(doc, win);

    const measuredCardW = Math.min(324, Math.max(220, vw - 28));
    const measuredCardH = Math.max(166, Number(cardEl?.offsetHeight || 190));

    const layout = computeTutorialCalloutLayout({
      targetRect,
      viewportWidth: vw,
      viewportHeight: vh,
      safeInsets: safe,
      cardWidth: measuredCardW,
      cardHeight: measuredCardH,
      preferredSide: step.preferredSide || 'auto',
      spotlightMode: step.spotlightMode || 'element',
    });

    if (spotlightEl) {
      spotlightEl.style.left = `${layout.spotlight.left}px`;
      spotlightEl.style.top = `${layout.spotlight.top}px`;
      spotlightEl.style.width = `${layout.spotlight.width}px`;
      spotlightEl.style.height = `${layout.spotlight.height}px`;
      spotlightEl.classList.toggle('is-circle', Boolean(layout.spotlight.isCircle));
    }

    if (cardEl) {
      cardEl.style.left = `${layout.card.left}px`;
      cardEl.style.top = `${layout.card.top}px`;
      cardEl.style.width = `${layout.card.width}px`;
    }

    if (svgEl) {
      svgEl.setAttribute?.('viewBox', `0 0 ${vw} ${vh}`);
    }
    const { fromX, fromY, toX, toY } = layout.arrow;
    const arrowGeom = buildCurvedArrowPath(fromX, fromY, toX, toY);
    shaftEl?.setAttribute?.('d', arrowGeom.pathD);
    headEl?.setAttribute?.('points', arrowGeom.headPoints);
    pulseEl?.setAttribute?.('cx', String(toX));
    pulseEl?.setAttribute?.('cy', String(toY));
  };

  const renderStep = () => {
    const step = steps[stepIdx];
    if (!step) return;
    const total = steps.length;
    if (pillEl) pillEl.textContent = `${meta.title} · ${stepIdx + 1}/${total}`;
    if (titleEl) titleEl.textContent = step.title;
    if (bodyEl) bodyEl.textContent = step.body;

    if (dotsEl) {
      dotsEl.innerHTML = steps
        .map((_, idx) => `<span class="m3d-tut-dot${idx === stepIdx ? ' is-active' : ''}"></span>`)
        .join('');
    }
    if (btnPrev) btnPrev.disabled = stepIdx <= 0;
    if (btnNext) btnNext.textContent = stepIdx >= total - 1 ? '¡Entendido!' : 'Siguiente';

    positionCurrentStep();
    if (typeof win.requestAnimationFrame === 'function') {
      win.requestAnimationFrame(() => positionCurrentStep());
    }
    onStepChange?.({ sectionId, stepIndex: stepIdx, step });
  };

  const handleResize = () => positionCurrentStep();
  const handleKeyDown = (e) => {
    if (!e) return;
    if (e.key === 'Escape') {
      closeActiveTutorial({ markDone: true, storage });
    } else if (e.key === 'ArrowRight') {
      if (stepIdx < steps.length - 1) {
        stepIdx += 1;
        renderStep();
      } else {
        closeActiveTutorial({ markDone: true, storage });
        onComplete?.(sectionId);
      }
    } else if (e.key === 'ArrowLeft' && stepIdx > 0) {
      stepIdx -= 1;
      renderStep();
    }
  };

  win.addEventListener?.('resize', handleResize);
  win.addEventListener?.('orientationchange', handleResize);
  win.addEventListener?.('keydown', handleKeyDown);

  btnSkip?.addEventListener('click', () => {
    closeActiveTutorial({ markDone: true, storage });
  });

  btnPrev?.addEventListener('click', () => {
    if (stepIdx > 0) {
      stepIdx -= 1;
      renderStep();
    }
  });

  btnNext?.addEventListener('click', () => {
    if (stepIdx < steps.length - 1) {
      stepIdx += 1;
      renderStep();
    } else {
      closeActiveTutorial({ markDone: true, storage });
      onComplete?.(sectionId);
    }
  });

  _activeTour = {
    sectionId,
    overlay,
    cleanup: () => {
      win.removeEventListener?.('resize', handleResize);
      win.removeEventListener?.('orientationchange', handleResize);
      win.removeEventListener?.('keydown', handleKeyDown);
    },
  };

  renderStep();
  return overlay;
}

export function ensureTutorialWelcomePrompt({
  sectionId = 'studio',
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  force = false,
  onStart = null,
  onSkip = null,
} = {}) {
  if (!doc || !win || !doc.body || isPreloadSearch(win)) return null;
  const state = readTutorialState(storage);
  if (!force && (state.welcomeAsked || state.completed[sectionId])) {
    if (_welcomeModalEl) _welcomeModalEl.hidden = true;
    return null;
  }

  injectTutorialStyles(doc);

  let modal =
    _welcomeModalEl && _welcomeModalEl.ownerDocument === doc
      ? _welcomeModalEl
      : doc.getElementById?.('m3d-tutorial-welcome-modal');

  if (!modal) {
    modal = doc.createElement('div');
    modal.id = 'm3d-tutorial-welcome-modal';
    modal.className = 'm3d-tut-modal';
    modal.setAttribute?.('role', 'dialog');
    modal.setAttribute?.('aria-modal', 'true');
    modal.setAttribute?.('aria-labelledby', 'm3d-tut-welcome-title');

    modal.innerHTML = `
      <div class="m3d-tut-modal-card">
        <div class="m3d-tut-welcome-head">
          <span class="m3d-tut-welcome-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          </span>
          <div>
            <h2 id="m3d-tut-welcome-title" class="m3d-tut-title">¿Quieres ver el tutorial rápido?</h2>
          </div>
        </div>
        <p class="m3d-tut-desc">
          Te mostraremos con mensajes y flechas dónde tocar para mover la cámara, agregar objetos, usar las herramientas y guardar tus escenas. Al entrar a nuevos modos también verás guías cortas.
        </p>
        <div class="m3d-tut-welcome-actions">
          <button type="button" id="btn-tut-welcome-skip" class="m3d-tut-btn">Ahora no</button>
          <button type="button" id="btn-tut-welcome-start" class="m3d-tut-btn is-primary">Sí, mostrar tutorial</button>
        </div>
      </div>
    `;

    doc.body.appendChild(modal);
    _welcomeModalEl = modal;
  }

  const btnStart = modal.querySelector('#btn-tut-welcome-start');
  const btnSkip = modal.querySelector('#btn-tut-welcome-skip');

  btnStart.onclick = () => {
    modal.hidden = true;
    writeTutorialState({ welcomeAsked: true, autoSectionHints: true }, storage);
    if (typeof onStart === 'function') {
      onStart(sectionId);
    } else {
      startTutorialSection(sectionId, { doc, win, storage });
    }
  };

  btnSkip.onclick = () => {
    modal.hidden = true;
    writeTutorialState({ welcomeAsked: true, autoSectionHints: false }, storage);
    onSkip?.(sectionId);
  };

  modal.hidden = false;
  return modal;
}

export function openTutorialMenu({
  page = 'studio',
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  onSelectSection = null,
} = {}) {
  if (!doc || !win || !doc.body || isPreloadSearch(win)) return null;
  injectTutorialStyles(doc);
  closeActiveTutorial({ markDone: false, storage });
  if (_welcomeModalEl) _welcomeModalEl.hidden = true;

  let modal =
    _menuModalEl && _menuModalEl.ownerDocument === doc
      ? _menuModalEl
      : doc.getElementById?.('m3d-tutorial-menu-modal');

  if (!modal) {
    modal = doc.createElement('div');
    modal.id = 'm3d-tutorial-menu-modal';
    modal.className = 'm3d-tut-modal';
    modal.setAttribute?.('role', 'dialog');
    modal.setAttribute?.('aria-modal', 'true');
    modal.setAttribute?.('aria-labelledby', 'm3d-tut-menu-title');

    modal.innerHTML = `
      <div class="m3d-tut-modal-card">
        <div class="m3d-tut-menu-head">
          <div>
            <h2 id="m3d-tut-menu-title" class="m3d-tut-title">Guías y tutoriales</h2>
            <p class="m3d-tut-desc">Elige una sección para ver sus mensajes y flechas paso a paso.</p>
          </div>
          <button type="button" id="btn-tut-menu-close" class="m3d-tut-close-x" aria-label="Cerrar guías">×</button>
        </div>
        <div id="m3d-tut-section-list" class="m3d-tut-list"></div>
        <div class="m3d-tut-menu-foot">
          <label class="m3d-tut-check">
            <input type="checkbox" id="chk-tut-auto-hints" />
            <span>Mostrar mini-guía al entrar a cada modo</span>
          </label>
          <button type="button" id="btn-tut-reset-all" class="m3d-tut-btn is-sm">Reiniciar</button>
        </div>
      </div>
    `;

    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.hidden = true;
    });

    doc.body.appendChild(modal);
    _menuModalEl = modal;
  }

  const listEl = modal.querySelector('#m3d-tut-section-list');
  const chkAuto = modal.querySelector('#chk-tut-auto-hints');
  const btnClose = modal.querySelector('#btn-tut-menu-close');
  const btnReset = modal.querySelector('#btn-tut-reset-all');

  const renderMenuList = () => {
    const state = readTutorialState(storage);
    if (chkAuto) chkAuto.checked = Boolean(state.autoSectionHints);
    const items = TUTORIAL_SECTIONS.filter((s) => s.page === page);
    if (listEl) {
      listEl.innerHTML = items
        .map((sec) => {
          const done = Boolean(state.completed[sec.id]);
          return `
            <button type="button" class="m3d-tut-sec-item" data-tut-section="${sec.id}">
              <span class="m3d-tut-sec-top">
                <strong>${sec.title}</strong>
                <span class="m3d-tut-sec-badge${done ? ' is-done' : ''}">${done ? 'Visto' : 'Guía'}</span>
              </span>
              <small>${sec.subtitle}</small>
            </button>
          `;
        })
        .join('');

      listEl.querySelectorAll('[data-tut-section]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const secId = btn.dataset?.tutSection;
          modal.hidden = true;
          if (typeof onSelectSection === 'function') {
            await onSelectSection(secId);
          } else {
            startTutorialSection(secId, { doc, win, storage });
          }
        });
      });
    }
  };

  if (btnClose) btnClose.onclick = () => { modal.hidden = true; };
  if (chkAuto) {
    chkAuto.onchange = () => {
      writeTutorialState({ autoSectionHints: Boolean(chkAuto.checked), welcomeAsked: true }, storage);
    };
  }
  if (btnReset) {
    btnReset.onclick = () => {
      resetTutorialState(storage);
      renderMenuList();
    };
  }

  renderMenuList();
  modal.hidden = false;
  return modal;
}

function hasBlockingStudioModalOpen(doc) {
  const blockers = [
    'm3d-screen-corners-modal',
    'm3d-storage-setup-modal',
    'paint-tex-setup-modal',
    'rig-mode-choice-modal',
  ];
  return blockers.some((id) => {
    const el = doc?.getElementById?.(id);
    return Boolean(el && !el.hidden);
  });
}

export function initStudioTutorials({
  triggerBtn = null,
  activateSection = null,
  getActiveMode = null,
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
} = {}) {
  if (!doc || !win || isPreloadSearch(win)) {
    return {
      maybeShowWelcome: () => null,
      openMenu: () => null,
      startSection: () => null,
      maybeShowModeHint: () => null,
    };
  }

  let pendingSection = null;

  const startSection = async (sectionId) => {
    pendingSection = null;
    if (typeof activateSection === 'function') {
      const ok = await activateSection(sectionId);
      if (ok === false) return null;
    }
    if (hasBlockingStudioModalOpen(doc)) {
      pendingSection = sectionId;
      return null;
    }
    return startTutorialSection(sectionId, { doc, win, storage });
  };

  const maybeShowWelcome = () => {
    if (hasBlockingStudioModalOpen(doc) || _activeTour) return null;
    const state = readTutorialState(storage);
    if (state.welcomeAsked && state.autoSectionHints && !state.completed.studio) {
      return startSection('studio');
    }
    return ensureTutorialWelcomePrompt({
      sectionId: 'studio',
      doc,
      win,
      storage,
      onStart: (secId) => startSection(secId),
    });
  };

  const maybeShowModeHint = (mode, { fromModalClose = false } = {}) => {
    if (!mode || mode === 'pose') return null;
    if (!TUTORIAL_STEPS_BY_SECTION[mode]) return null;
    if (typeof getActiveMode === 'function' && getActiveMode() !== mode) return null;
    if (hasBlockingStudioModalOpen(doc) || _activeTour) return null;
    if (fromModalClose && pendingSection === mode) {
      pendingSection = null;
      return startTutorialSection(mode, { doc, win, storage });
    }
    const state = readTutorialState(storage);
    if (!state.autoSectionHints || state.completed[mode]) return null;
    return startTutorialSection(mode, { doc, win, storage });
  };

  const openMenu = () =>
    openTutorialMenu({
      page: 'studio',
      doc,
      win,
      storage,
      onSelectSection: (secId) => startSection(secId),
    });

  triggerBtn?.addEventListener('click', openMenu);

  win.addEventListener?.('made3d:app-mode-change', (ev) => {
    const mode = ev?.detail?.mode;
    if (!mode || mode === 'pose') {
      pendingSection = null;
      return;
    }
    if (typeof win.requestAnimationFrame === 'function') {
      win.requestAnimationFrame(() => maybeShowModeHint(mode));
    } else {
      maybeShowModeHint(mode);
    }
  });

  if (typeof MutationObserver === 'function') {
    for (const blockerId of ['paint-tex-setup-modal', 'rig-mode-choice-modal']) {
      const modalEl = doc.getElementById?.(blockerId);
      if (!modalEl) continue;
      const obs = new MutationObserver(() => {
        if (modalEl.hidden) {
          const targetMode = blockerId === 'paint-tex-setup-modal' ? 'pintar' : 'esqueleto';
          if (typeof win.requestAnimationFrame === 'function') {
            win.requestAnimationFrame(() => maybeShowModeHint(targetMode, { fromModalClose: true }));
          } else {
            maybeShowModeHint(targetMode, { fromModalClose: true });
          }
        }
      });
      obs.observe(modalEl, { attributes: true, attributeFilter: ['hidden'] });
    }
  }

  return {
    maybeShowWelcome,
    openMenu,
    startSection,
    maybeShowModeHint,
  };
}

export function initProjectsTutorials({
  triggerBtn = null,
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
} = {}) {
  if (!doc || !win || isPreloadSearch(win)) {
    return {
      maybeShowWelcome: () => null,
      openMenu: () => null,
      startSection: () => null,
    };
  }

  const startSection = (sectionId = 'projects') =>
    startTutorialSection(sectionId, { doc, win, storage });

  const maybeShowWelcome = () => {
    if (hasBlockingStudioModalOpen(doc) || _activeTour) return null;
    return ensureTutorialWelcomePrompt({
      sectionId: 'projects',
      doc,
      win,
      storage,
      onStart: (secId) => startSection(secId),
    });
  };

  const openMenu = () =>
    openTutorialMenu({
      page: 'projects',
      doc,
      win,
      storage,
      onSelectSection: (secId) => startSection(secId),
    });

  triggerBtn?.addEventListener('click', openMenu);

  return {
    maybeShowWelcome,
    openMenu,
    startSection,
  };
}
