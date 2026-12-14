import { translateEsToEn } from './i18nDictionary.js';

export const LANGUAGE_STORAGE_KEY = 'made3d_language_v1';
export const DEFAULT_LANGUAGE = 'es';
export const SUPPORTED_LANGUAGES = Object.freeze(['es', 'en']);

export const LANGUAGE_OPTIONS = Object.freeze([
  Object.freeze({
    code: 'es',
    label: 'Español',
    nativeLabel: 'Español',
    shortLabel: 'ES',
    description: {
      es: 'Idioma original de Made3D Studio Beta',
      en: 'Original language of Made3D Studio Beta',
    },
  }),
  Object.freeze({
    code: 'en',
    label: 'Inglés',
    nativeLabel: 'English',
    shortLabel: 'EN',
    description: {
      es: 'Interfaz de configuración en inglés',
      en: 'Settings interface in English',
    },
  }),
]);

const SETTINGS_TEXT = Object.freeze({
  es: {
    'page.title': 'Made3D Studio Beta — Configuración',
    'header.subtitle': 'Configuración',
    'header.install': 'Instalar app',
    'header.projects': 'Proyectos',
    'header.studio': 'Ir al estudio',
    'sidebar.label': 'Secciones',
    'nav.preferencias': 'Preferencias',
    'nav.tema': 'Tema',
    'nav.editor': 'Editor',
    'nav.informacion': 'Información',

    'pref.title': 'Preferencias',
    'pref.desc': 'Ajustes generales de pantalla, orientación, almacenamiento e idioma de Made3D.',
    'pref.tab.orientacion': 'Pantalla y orientación',
    'pref.tab.almacenamiento': 'Almacenamiento',
    'pref.tab.idioma': 'Idioma',
    'pref.tab.teclado': 'Teclado',

    'pref.display.title': 'Modo de pantalla',
    'pref.display.sub': 'Elige entre vista normal del navegador o pantalla completa inmersiva.',
    'pref.display.normal.title': 'Normal',
    'pref.display.normal.desc': 'Vista estándar sin el aviso de Google Chrome',
    'pref.display.full.title': 'Pantalla completa',
    'pref.display.full.desc': 'Oculta la barra del navegador y ocupa toda la pantalla',
    'pref.display.hint':
      'En modo normal no aparece el aviso de pantalla completa de Google Chrome. Si prefieres ocultar la barra del navegador, activa Pantalla completa.',

    'pref.orient.title': 'Orientación de la aplicación',
    'pref.orient.sub': 'Cambia entre vista vertical u horizontal (90°) en teléfonos móviles.',
    'pref.orient.vertical.title': 'Vertical',
    'pref.orient.vertical.desc': 'Vista estándar de arriba hacia abajo',
    'pref.orient.horizontal.title': 'Horizontal (90°)',
    'pref.orient.horizontal.desc': 'Gira la interfaz 90 grados en móvil',
    'pref.orient.hint':
      'En laptops y escritorio la vista permanece siempre en vertical. El cambio entre horizontal y vertical solo se habilita en teléfonos móviles.',

    'pref.corners.title': 'Esquinas de la pantalla',
    'pref.corners.sub':
      'Activa márgenes de seguridad en los bordes si tu teléfono tiene esquinas redondeadas.',
    'pref.corners.rounded.title': 'Redondeadas',
    'pref.corners.rounded.desc': 'Margen extra para alcanzar botones en esquinas',
    'pref.corners.square.title': 'Cuadradas',
    'pref.corners.square.desc': 'Sin margen extra en las esquinas',
    'pref.corners.hint':
      'Esta opción se recuerda automáticamente en el Gestor, el Estudio y Configuración.',

    'pref.storage.title': 'Ubicación de almacenamiento',
    'pref.storage.sub': 'Elige dónde guardar proyectos, controles, exportaciones y Mis cosas.',
    'pref.storage.browser.title': 'En el navegador',
    'pref.storage.browser.desc':
      'Guarda proyectos, controles, Mis cosas y exportaciones dentro del navegador',
    'pref.storage.folder.title': 'Carpeta del dispositivo (Recomendado)',
    'pref.storage.folder.desc': 'Organiza todo en carpetas reales elegidas por ti',
    'pref.storage.hint':
      'Se recomienda elegir una carpeta del dispositivo para crear las subcarpetas proyectos/, controles/, exportaciones/ y Mis cosas/, aunque también puedes guardar todo en el navegador.',
    'pref.storage.folderCard.sub':
      'Selecciona una carpeta donde crear y organizar los archivos de Made3D.',
    'pref.storage.openStandalone': 'Abrir en pestaña nueva',
    'pref.storage.copyUrl': 'Copiar enlace',
    'pref.storage.reauth': 'Autorizar acceso',
    'pref.storage.sync': 'Verificar carpetas y sincronizar',

    'pref.lang.title': 'Idioma de la interfaz',
    'pref.lang.sub': 'Elige el idioma en el que quieres usar Made3D Studio Beta.',
    'pref.lang.badge': 'Español',
    'pref.lang.es.title': 'Español',
    'pref.lang.es.desc': 'Idioma original de Made3D Studio Beta',
    'pref.lang.en.title': 'Inglés',
    'pref.lang.en.desc': 'Interfaz en inglés (English)',
    'pref.lang.hint':
      'El idioma seleccionado se guarda automáticamente en este dispositivo. Por ahora están disponibles Español e Inglés.',

    'pref.vk.title': 'Diccionario del teclado',
    'pref.vk.sub':
      'Palabras aprendidas al escribir con el teclado virtual para sugerírtelas más rápido.',
    'pref.vk.addBtn': 'Agregar',
    'pref.vk.empty':
      'Aún no hay palabras guardadas. Escribe con el teclado virtual o agrega una arriba para que aparezca en las sugerencias.',
    'pref.vk.clearBtn': 'Borrar aprendidas',
    'pref.vk.hint':
      'Tip: mientras escribes en el teclado virtual, mantén presionada una sugerencia y arrástrala al botón de basura que aparece arriba para olvidarla.',

    'theme.title': 'Tema',
    'theme.desc':
      'Elige una paleta predefinida para el editor o crea tu propio color con el círculo cromático.',
    'theme.reset': 'Restablecer',
    'theme.presets.title': 'Temas para el editor',
    'theme.presets.sub': 'Se aplican al instante en el gestor, estudio y configuración.',
    'theme.preview.title': 'Vista previa rápida',
    'theme.preview.btn': 'Botón activo',
    'theme.preview.tag': 'Selección 3D',
    'theme.custom.title': 'Color personalizado',
    'theme.custom.sub': 'Círculo cromático HSV de Made3D.',
    'theme.custom.brightness': 'Brillo',
    'theme.icon.title': 'Icono de la app',
    'theme.icon.sub': 'Cambia según el tema o elige uno de los colores de Made3D.',
    'theme.icon.auto': 'Según el tema',
    'theme.icon.autoDesc': 'Usa el color activo del editor',
    'theme.icon.previewTitle': 'Icono activo de la aplicación',

    'editor.title': 'Editor',
    'editor.desc': 'Administra el modo de distribución y los perfiles de controles del estudio.',
    'editor.mode.title': 'Modo del editor',
    'editor.mode.sub': 'Elige la distribución del estudio que quieres abrir y personalizar.',
    'editor.mode.h.title': 'Modo horizontal',
    'editor.mode.h.desc': 'Ver controles de laptop y móvil horizontal',
    'editor.mode.v.title': 'Modo vertical',
    'editor.mode.v.desc': 'Ver controles exclusivos de teléfonos',
    'editor.profiles.title': 'Controles personalizados · Modo horizontal',
    'editor.profiles.sub':
      'Crea, renombra, exporta o edita visualmente los controles de este modo.',
    'editor.profiles.new': '+ Nuevo',
    'editor.profiles.import': 'Importar',
    'editor.profiles.resetAll': 'Restablecer todo',
    'editor.reset.title': 'Restablecer editor',
    'editor.reset.sub':
      'Elige qué datos reiniciar a valores de fábrica: preferencias del estudio, controles personalizados, tema, tutoriales, pantalla o borrar proyectos guardados.',
    'editor.reset.btn': 'Restablecer editor...',

    'info.title': 'Información',
    'info.desc': 'Créditos, autoría y detalles técnicos de Made3D Studio Beta.',
    'info.hero.title': 'Acerca de Made3D Studio',
    'info.hero.sub': 'Autoría, versión actual y repositorio oficial.',
    'info.creator.label': 'Creador',
    'info.creator.repo': 'Repositorio: Entertainment-oi/Made-3D',
    'info.copyCreator': 'Copiar usuario',
    'info.details.title': 'Detalles del proyecto',
    'info.details.sub': 'Resumen de arquitectura y capacidades integradas en la aplicación.',
    'info.meta.createdBy': 'Creado por',
    'info.meta.repo': 'Repositorio origen',
    'info.meta.version': 'Versión',
    'info.meta.engine': 'Motor gráfico',
    'info.meta.tools': 'Herramientas',
    'info.meta.toolsVal': 'Modelado, Esculpido, Pintura UV, Rigging y Animación',
    'info.meta.platform': 'Plataforma',
    'info.hint':
      'Made3D Studio Beta ha sido creado por Entertainment-oi para diseñar, editar, texturizar y animar escenas 3D directamente desde escritorio o teléfono móvil.',

    'modal.rotate.title': 'La web girará 90 grados',
    'modal.rotate.desc':
      'La interfaz pasará a modo horizontal para que puedas navegar cómodamente desde tu teléfono.',
    'modal.rotate.cancel': 'Cancelar',
    'modal.rotate.now': 'Girar ahora',
    'modal.reset.title': 'Restablecer editor',
    'modal.reset.desc': 'Selecciona exactamente qué elementos quieres reiniciar o eliminar.',
    'modal.reset.all': 'Todo',
    'modal.reset.none': 'Ninguno',
    'modal.reset.cancel': 'Cancelar',
    'modal.reset.confirm': 'Restablecer selección',
    'toast.langChanged': 'Idioma cambiado a Español.',
  },
  en: {
    'page.title': 'Made3D Studio Beta — Settings',
    'header.subtitle': 'Settings',
    'header.install': 'Install app',
    'header.projects': 'Projects',
    'header.studio': 'Open Studio',
    'sidebar.label': 'Sections',
    'nav.preferencias': 'Preferences',
    'nav.tema': 'Theme',
    'nav.editor': 'Editor',
    'nav.informacion': 'Information',

    'pref.title': 'Preferences',
    'pref.desc': 'General display, orientation, storage, and language settings for Made3D.',
    'pref.tab.orientacion': 'Display & orientation',
    'pref.tab.almacenamiento': 'Storage',
    'pref.tab.idioma': 'Language',
    'pref.tab.teclado': 'Keyboard',

    'pref.display.title': 'Display mode',
    'pref.display.sub': 'Choose between standard browser view or immersive fullscreen.',
    'pref.display.normal.title': 'Normal',
    'pref.display.normal.desc': 'Standard view without Google Chrome fullscreen prompt',
    'pref.display.full.title': 'Fullscreen',
    'pref.display.full.desc': 'Hides the browser bar and fills the entire screen',
    'pref.display.hint':
      'In normal mode Google Chrome will not show the fullscreen prompt. Enable Fullscreen if you prefer hiding the browser bar.',

    'pref.orient.title': 'App orientation',
    'pref.orient.sub': 'Switch between portrait or landscape (90°) view on mobile phones.',
    'pref.orient.vertical.title': 'Portrait',
    'pref.orient.vertical.desc': 'Standard top-to-bottom view',
    'pref.orient.horizontal.title': 'Landscape (90°)',
    'pref.orient.horizontal.desc': 'Rotates the interface 90 degrees on mobile',
    'pref.orient.hint':
      'On laptops and desktops the view always stays upright. Switching between landscape and portrait is only available on mobile phones.',

    'pref.corners.title': 'Screen corners',
    'pref.corners.sub':
      'Enable extra edge safe margins if your phone has rounded screen corners.',
    'pref.corners.rounded.title': 'Rounded',
    'pref.corners.rounded.desc': 'Extra margin to reach corner buttons',
    'pref.corners.square.title': 'Square',
    'pref.corners.square.desc': 'No extra corner margin',
    'pref.corners.hint':
      'This preference is remembered automatically across Projects, Studio, and Settings.',

    'pref.storage.title': 'Storage location',
    'pref.storage.sub': 'Choose where to save projects, controls, exports, and My Things.',
    'pref.storage.browser.title': 'In browser',
    'pref.storage.browser.desc':
      'Saves projects, controls, My Things, and exports inside the browser',
    'pref.storage.folder.title': 'Device folder (Recommended)',
    'pref.storage.folder.desc': 'Organizes everything in real folders chosen by you',
    'pref.storage.hint':
      'Choosing a device folder is recommended to create proyectos/, controles/, exportaciones/, and Mis cosas/, though you can also keep everything in the browser.',
    'pref.storage.folderCard.sub':
      'Select a folder where Made3D files will be created and organized.',
    'pref.storage.openStandalone': 'Open in new tab',
    'pref.storage.copyUrl': 'Copy link',
    'pref.storage.reauth': 'Authorize access',
    'pref.storage.sync': 'Verify folders & sync',

    'pref.lang.title': 'Interface language',
    'pref.lang.sub': 'Choose the language you want to use in Made3D Studio Beta.',
    'pref.lang.badge': 'English',
    'pref.lang.es.title': 'Spanish',
    'pref.lang.es.desc': 'Original language of Made3D Studio Beta (Español)',
    'pref.lang.en.title': 'English',
    'pref.lang.en.desc': 'Interface in English (Inglés)',
    'pref.lang.hint':
      'Your selected language is saved automatically on this device. Spanish and English are currently available.',

    'pref.vk.title': 'Keyboard dictionary',
    'pref.vk.sub':
      'Words learned as you type with the virtual keyboard so they appear faster in suggestions.',
    'pref.vk.addBtn': 'Add',
    'pref.vk.empty':
      'No saved words yet. Type with the virtual keyboard or add one above so it shows up in suggestions.',
    'pref.vk.clearBtn': 'Clear learned words',
    'pref.vk.hint':
      'Tip: while typing on the virtual keyboard, press and hold a suggestion and drag it onto the trash button above to forget it.',

    'theme.title': 'Theme',
    'theme.desc':
      'Pick a preset palette for the editor or create your own accent color with the color wheel.',
    'theme.reset': 'Reset',
    'theme.presets.title': 'Editor themes',
    'theme.presets.sub': 'Applied instantly across Projects, Studio, and Settings.',
    'theme.preview.title': 'Quick preview',
    'theme.preview.btn': 'Active button',
    'theme.preview.tag': '3D selection',
    'theme.custom.title': 'Custom color',
    'theme.custom.sub': 'Made3D HSV color wheel.',
    'theme.custom.brightness': 'Brightness',
    'theme.icon.title': 'App icon',
    'theme.icon.sub': 'Follows the active theme or picks one of Made3D’s preset colors.',
    'theme.icon.auto': 'Match theme',
    'theme.icon.autoDesc': 'Uses the active editor color',
    'theme.icon.previewTitle': 'Active app icon',

    'editor.title': 'Editor',
    'editor.desc': 'Manage the studio layout mode and custom control profiles.',
    'editor.mode.title': 'Editor mode',
    'editor.mode.sub': 'Choose which studio layout you want to open and customize.',
    'editor.mode.h.title': 'Landscape mode',
    'editor.mode.h.desc': 'View laptop and landscape mobile controls',
    'editor.mode.v.title': 'Portrait mode',
    'editor.mode.v.desc': 'View phone-only portrait controls',
    'editor.profiles.title': 'Custom controls · Landscape mode',
    'editor.profiles.sub':
      'Create, rename, export, or visually edit the controls for this mode.',
    'editor.profiles.new': '+ New',
    'editor.profiles.import': 'Import',
    'editor.profiles.resetAll': 'Reset all',
    'editor.reset.title': 'Reset editor',
    'editor.reset.sub':
      'Choose which data to restore to factory defaults: studio preferences, custom controls, theme, tutorials, display, or delete saved projects.',
    'editor.reset.btn': 'Reset editor...',

    'info.title': 'Information',
    'info.desc': 'Credits, authorship, and technical details for Made3D Studio Beta.',
    'info.hero.title': 'About Made3D Studio',
    'info.hero.sub': 'Authorship, current version, and official repository.',
    'info.creator.label': 'Creator',
    'info.creator.repo': 'Repository: Entertainment-oi/Made-3D',
    'info.copyCreator': 'Copy username',
    'info.details.title': 'Project details',
    'info.details.sub': 'Summary of architecture and built-in capabilities.',
    'info.meta.createdBy': 'Created by',
    'info.meta.repo': 'Source repository',
    'info.meta.version': 'Version',
    'info.meta.engine': 'Graphics engine',
    'info.meta.tools': 'Tools',
    'info.meta.toolsVal': 'Modeling, Sculpting, UV Painting, Rigging & Animation',
    'info.meta.platform': 'Platform',
    'info.hint':
      'Made3D Studio Beta was created by Entertainment-oi to design, edit, texture, and animate 3D scenes directly on desktop or mobile.',

    'modal.rotate.title': 'The page will rotate 90 degrees',
    'modal.rotate.desc':
      'The interface will switch to landscape mode so you can browse comfortably on your phone.',
    'modal.rotate.cancel': 'Cancel',
    'modal.rotate.now': 'Rotate now',
    'modal.reset.title': 'Reset editor',
    'modal.reset.desc': 'Select exactly which items you want to reset or remove.',
    'modal.reset.all': 'All',
    'modal.reset.none': 'None',
    'modal.reset.cancel': 'Cancel',
    'modal.reset.confirm': 'Reset selection',
    'toast.langChanged': 'Language changed to English.',
  },
});

function getDefaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch (_) {
    return null;
  }
}

export function normalizeLanguage(raw) {
  const value = String(raw || '')
    .trim()
    .toLowerCase();
  if (value === 'en' || value.startsWith('en-') || value === 'english' || value === 'inglés' || value === 'ingles') {
    return 'en';
  }
  return DEFAULT_LANGUAGE;
}

export function readLanguagePreference(storage = getDefaultStorage()) {
  if (!storage || typeof storage.getItem !== 'function') {
    return DEFAULT_LANGUAGE;
  }
  try {
    return normalizeLanguage(storage.getItem(LANGUAGE_STORAGE_KEY));
  } catch (_) {
    return DEFAULT_LANGUAGE;
  }
}

export function writeLanguagePreference(lang, storage = getDefaultStorage()) {
  const normalized = normalizeLanguage(lang);
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(LANGUAGE_STORAGE_KEY, normalized);
    } catch (_) {
      /* ignore storage errors */
    }
  }
  return normalized;
}

export function getLanguageLabel(lang = readLanguagePreference()) {
  return normalizeLanguage(lang) === 'en' ? 'English' : 'Español';
}

export function tSettings(key, lang = readLanguagePreference()) {
  const code = normalizeLanguage(lang);
  return SETTINGS_TEXT[code]?.[key] ?? SETTINGS_TEXT.es[key] ?? key;
}

const TRANSLATABLE_ATTRS = ['title', 'placeholder', 'aria-label'];
const SKIP_TEXT_TAGS = new Set(['SCRIPT', 'STYLE', 'CODE', 'TEXTAREA', 'PRE', 'NOSCRIPT']);

const _origText = new WeakMap();
const _lastWrittenText = new WeakMap();
const _origAttrs = new WeakMap();
const _lastWrittenAttrs = new WeakMap();
const _origTitle = new WeakMap();
const _docLang = new WeakMap();
const _observers = new WeakMap();
let _isTranslating = false;

function hasDataI18nAttr(node) {
  if (!node) return false;
  if (node.dataset && typeof node.dataset.i18n === 'string' && node.dataset.i18n.length > 0) {
    return true;
  }
  if (typeof node.hasAttribute === 'function') {
    return node.hasAttribute('data-i18n');
  }
  if (typeof node.getAttribute === 'function') {
    return node.getAttribute('data-i18n') !== null;
  }
  return false;
}

function isSkipTextElement(el) {
  if (!el) return false;
  const tag = String(el.tagName || el.nodeName || '').toUpperCase();
  if (SKIP_TEXT_TAGS.has(tag)) return true;
  return hasDataI18nAttr(el);
}

function hasSkipTextAncestor(node) {
  let curr = node?.parentNode || node?.parentElement || null;
  let guard = 0;
  while (curr && guard < 32) {
    if (curr.nodeType === 1 && isSkipTextElement(curr)) return true;
    curr = curr.parentNode || curr.parentElement || null;
    guard += 1;
  }
  return false;
}

function translateTextNode(node, lang) {
  if (!node || node.nodeType !== 3) return;
  const current = node.nodeValue;
  if (typeof current !== 'string') return;
  if (!_origText.has(node)) {
    if (!current.trim()) return;
    if (hasSkipTextAncestor(node)) return;
    _origText.set(node, current);
  } else {
    if (hasSkipTextAncestor(node)) return;
    const lastWritten = _lastWrittenText.get(node);
    if (lastWritten !== undefined && current !== lastWritten) {
      if (!current.trim()) {
        _origText.set(node, current);
        _lastWrittenText.set(node, current);
        return;
      }
      _origText.set(node, current);
    }
  }

  const orig = _origText.get(node);
  const next = lang === 'en' ? translateEsToEn(orig) : orig;
  if (next !== current) {
    node.nodeValue = next;
  }
  _lastWrittenText.set(node, next);
}

function translateElementAttr(el, attr, lang) {
  if (!el || el.nodeType !== 1) return;
  if (typeof el.getAttribute !== 'function' || typeof el.setAttribute !== 'function') return;
  const current = el.getAttribute(attr);
  if (typeof current !== 'string' || !current.trim()) return;

  let origMap = _origAttrs.get(el);
  if (!origMap) {
    origMap = new Map();
    _origAttrs.set(el, origMap);
  }
  let lastMap = _lastWrittenAttrs.get(el);
  if (!lastMap) {
    lastMap = new Map();
    _lastWrittenAttrs.set(el, lastMap);
  }

  if (!origMap.has(attr)) {
    origMap.set(attr, current);
  } else if (lastMap.has(attr) && current !== lastMap.get(attr)) {
    origMap.set(attr, current);
  }

  const orig = origMap.get(attr);
  const next = lang === 'en' ? translateEsToEn(orig) : orig;
  if (next !== current) {
    el.setAttribute(attr, next);
  }
  lastMap.set(attr, next);
}

function walkAndTranslate(node, lang, skipTextChildren) {
  if (!node) return;
  if (node.nodeType === 3) {
    if (!skipTextChildren) {
      translateTextNode(node, lang);
    }
    return;
  }
  if (node.nodeType !== 1 && node.nodeType !== 11) return;

  let nextSkipText = skipTextChildren;
  if (node.nodeType === 1) {
    for (let i = 0; i < TRANSLATABLE_ATTRS.length; i += 1) {
      translateElementAttr(node, TRANSLATABLE_ATTRS[i], lang);
    }
    if (!nextSkipText && isSkipTextElement(node)) {
      nextSkipText = true;
    }
  }

  if (node.firstChild !== undefined) {
    let child = node.firstChild;
    while (child) {
      walkAndTranslate(child, lang, nextSkipText);
      child = child.nextSibling;
    }
    return;
  }

  if (Array.isArray(node.childNodes)) {
    for (let i = 0; i < node.childNodes.length; i += 1) {
      walkAndTranslate(node.childNodes[i], lang, nextSkipText);
    }
  }
}

export function translateSubtree(root, lang = readLanguagePreference()) {
  if (!root) return;
  const code = normalizeLanguage(lang);
  const prev = _isTranslating;
  _isTranslating = true;
  try {
    const skipText = root.nodeType === 3 ? hasSkipTextAncestor(root) : false;
    walkAndTranslate(root, code, skipText);
  } finally {
    _isTranslating = prev;
  }
}

function ensureLanguageObserver(doc) {
  if (!doc || !doc.body || typeof MutationObserver !== 'function') return;
  if (typeof doc.body.nodeType !== 'number') return;
  if (_observers.has(doc)) return;

  const observer = new MutationObserver((mutations) => {
    if (_isTranslating) return;
    const activeLang = _docLang.get(doc) || readLanguagePreference();

    if (activeLang !== 'en') {
      for (let i = 0; i < mutations.length; i += 1) {
        const m = mutations[i];
        if (m.type === 'characterData' && m.target && _origText.has(m.target)) {
          const val = m.target.nodeValue;
          if (val !== _lastWrittenText.get(m.target)) {
            _origText.set(m.target, val);
            _lastWrittenText.set(m.target, val);
          }
        } else if (m.type === 'attributes' && m.target && m.attributeName) {
          const origMap = _origAttrs.get(m.target);
          const lastMap = _lastWrittenAttrs.get(m.target);
          if (origMap?.has(m.attributeName)) {
            const val = m.target.getAttribute?.(m.attributeName);
            if (val !== lastMap?.get(m.attributeName)) {
              origMap.set(m.attributeName, val);
              lastMap?.set(m.attributeName, val);
            }
          }
        }
      }
      return;
    }

    _isTranslating = true;
    try {
      for (let i = 0; i < mutations.length; i += 1) {
        const m = mutations[i];
        if (m.type === 'childList') {
          const added = m.addedNodes;
          if (!added) continue;
          for (let j = 0; j < added.length; j += 1) {
            walkAndTranslate(added[j], 'en', added[j]?.nodeType === 3 ? hasSkipTextAncestor(added[j]) : false);
          }
        } else if (m.type === 'characterData') {
          if (m.target && m.target.nodeValue !== _lastWrittenText.get(m.target)) {
            translateTextNode(m.target, 'en');
          }
        } else if (m.type === 'attributes' && m.target && m.attributeName) {
          const lastMap = _lastWrittenAttrs.get(m.target);
          const current = m.target.getAttribute?.(m.attributeName);
          if (!lastMap || current !== lastMap.get(m.attributeName)) {
            translateElementAttr(m.target, m.attributeName, 'en');
          }
        }
      }
    } finally {
      _isTranslating = false;
    }
  });

  observer.observe(doc.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: TRANSLATABLE_ATTRS,
  });
  _observers.set(doc, observer);
}

export function applyLanguageToDocument(
  lang = readLanguagePreference(),
  doc = typeof document !== 'undefined' ? document : null
) {
  const code = normalizeLanguage(lang);
  if (!doc) return code;

  _docLang.set(doc, code);

  if (doc.documentElement) {
    doc.documentElement.lang = code;
    if (doc.documentElement.dataset) {
      doc.documentElement.dataset.lang = code;
    }
  }

  if (typeof doc.querySelectorAll === 'function') {
    const nodes = doc.querySelectorAll('[data-i18n]');
    for (const node of nodes) {
      const key = node?.dataset?.i18n || node?.getAttribute?.('data-i18n');
      if (!key) continue;
      const text = SETTINGS_TEXT[code]?.[key];
      if (typeof text === 'string') {
        node.textContent = text;
      }
    }
  }

  if (doc.body?.dataset?.i18nTitle || doc.querySelector?.('[data-i18n="nav.preferencias"]')) {
    const pageTitle = SETTINGS_TEXT[code]?.['page.title'];
    if (pageTitle && typeof doc.title === 'string') {
      doc.title = pageTitle;
    }
  } else if (typeof doc.title === 'string' && doc.title.trim()) {
    if (!_origTitle.has(doc)) {
      _origTitle.set(doc, doc.title);
    }
    const origTitle = _origTitle.get(doc);
    doc.title = code === 'en' ? translateEsToEn(origTitle) : origTitle;
  }

  if (doc.body && (doc.body.nodeType === 1 || Array.isArray(doc.body.childNodes))) {
    translateSubtree(doc.body, code);
  }
  ensureLanguageObserver(doc);

  return code;
}

export function syncLanguageAcrossTabs(onChange) {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const handler = (e) => {
    if (!e || !e.key || e.key === LANGUAGE_STORAGE_KEY) {
      const next = readLanguagePreference();
      applyLanguageToDocument(next);
      onChange?.(next);
    }
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}
