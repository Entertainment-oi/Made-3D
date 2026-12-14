import { bindRangeControls } from '../editor/ui/rangeControls.js';
import { bindWebControls } from '../editor/ui/webControls.js';
import { bindVirtualKeyboard } from '../editor/ui/virtualKeyboard.js';
import { bindScrollbars } from '../editor/ui/scrollbars.js';
import {
  isPreloadMode,
  notifyPreloadReady,
  finishPageBoot,
  navigateWithPreload,
  verifyOrientationBeforeSwitch,
  settleFullscreenBeforeBoot,
} from '../editor/ui/pageTransition.js';
import {
  bindSafeAreaSync,
  SAFE_AREA_STORAGE_KEY,
  SCREEN_CORNERS_STORAGE_KEY,
  ensureScreenCornersPrompt,
} from '../editor/ui/safeArea.js';
import { applyThemeToDocument } from '../editor/ui/themePreferences.js';
import { LANGUAGE_STORAGE_KEY } from '../editor/ui/languagePreferences.js';
import { initPWA, DISPLAY_MODE_STORAGE_KEY } from '../editor/ui/pwa.js';
import { initZoomGuard } from '../editor/ui/zoomGuard.js';
import {
  showToast,
  settingsRuntime,
  createSettingsNavigation,
  createSettingsAccordions,
} from '../editor/settings/state.js';
import {
  initOrientationSection,
  initDisplayModeSection,
  initScreenCornersSection,
  initStorageSection,
  initLanguageSection,
  initKeyboardDictionarySection,
} from '../editor/settings/preferences.js';
import {
  VK_LEARNED_WORDS_KEY,
  VK_BLOCKED_WORDS_KEY,
} from '../editor/ui/virtualKeyboardDictionary.js';
import { initThemeSection } from '../editor/settings/theme.js';
import { initEditorSection } from '../editor/settings/editorControls.js';
import { initEditorResetSection } from '../editor/settings/resetEditor.js';
import { initInfoSection } from '../editor/settings/info.js';

const { setActiveSection, setActivePrefTab } = createSettingsNavigation();
createSettingsAccordions();
const displayModeCtrl = initDisplayModeSection();
const mobileOrientCtrl = initOrientationSection();
const screenCornersCtrl = initScreenCornersSection();
initLanguageSection();
initKeyboardDictionarySection();

document.getElementById('btn-settings-projects')?.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const href = e.currentTarget.getAttribute('href') || './index.html';
  void navigateWithPreload(href, {
    targetKind: 'projects',
    message: 'Volviendo a proyectos...',
    preloadMessage: 'Verificando orientación y cargando proyectos...',
    nextBootMessage: 'Abriendo gestor de proyectos...',
  });
});

document.getElementById('btn-settings-studio')?.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const href = e.currentTarget.getAttribute('href') || './studio.html';
  void navigateWithPreload(href, {
    targetKind: 'studio',
    message: 'Abriendo estudio 3D...',
    preloadMessage: 'Verificando orientación y cargando escena...',
    nextBootMessage: 'Abriendo estudio 3D...',
  });
});

window.addEventListener('resize', () => {
  if (settingsRuntime.activeSection === 'tema') settingsRuntime.renderThemeWheel();
});

const _preload = isPreloadMode();
verifyOrientationBeforeSwitch();
if (!_preload) {
  initZoomGuard();
  initPWA({
    onInstalled: () => showToast('Made3D Studio Beta instalada correctamente.'),
  });
}
initStorageSection();
initThemeSection();
initEditorSection();
initEditorResetSection({
  onAfterReset: (res) => {
    if (res?.resetCategories?.includes('displayStorage')) {
      verifyOrientationBeforeSwitch();
      displayModeCtrl.syncUI();
      mobileOrientCtrl.syncFromStorage?.();
      screenCornersCtrl.syncUI();
    }
  },
});
initInfoSection();
bindRangeControls();
bindWebControls();
bindVirtualKeyboard();

const _scrollbarHandles = [
  ...bindScrollbars(['.settings-sidebar'], { axis: 'x', edgeOffset: 2 }),
  ...bindScrollbars(['.settings-sidebar', '.settings-content', '.hub-modal-card'], {
    axis: 'y',
  }),
];
settingsRuntime.syncScrollbars = () => {
  for (const h of _scrollbarHandles) h.sync();
};
bindSafeAreaSync(() => requestAnimationFrame(() => settingsRuntime.syncScrollbars()));

const resyncSettingsOnReturn = (ev) => {
  if (typeof window !== 'undefined' && window.__MADE3D_SHELL_HOST__) return;
  verifyOrientationBeforeSwitch();
  displayModeCtrl.syncUI();
  mobileOrientCtrl.syncFromStorage?.();
  screenCornersCtrl.syncUI();
  if (!_preload) {
    ensureScreenCornersPrompt({
      onChange: () => {
        screenCornersCtrl.syncUI();
        requestAnimationFrame(() => settingsRuntime.syncScrollbars());
      },
    });
  }
  applyThemeToDocument();
  if (settingsRuntime.activeSection === 'tema') settingsRuntime.renderThemeWheel();
  settingsRuntime.syncEditorLayout();
  settingsRuntime.syncLanguage?.();
  settingsRuntime.syncKeyboardDictionary?.();
  settingsRuntime.refreshStorageStatus();
  if (ev && ev.persisted) {
    finishPageBoot({ immediate: true });
  }
  requestAnimationFrame(() => settingsRuntime.syncScrollbars());
};

window.addEventListener('pageshow', resyncSettingsOnReturn);
window.addEventListener('focus', resyncSettingsOnReturn);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    resyncSettingsOnReturn();
  }
});
window.addEventListener('orientationchange', resyncSettingsOnReturn);
window.visualViewport?.addEventListener?.('resize', resyncSettingsOnReturn);
window.addEventListener('storage', (e) => {
  if (
    !e ||
    !e.key ||
    e.key === DISPLAY_MODE_STORAGE_KEY ||
    e.key === LANGUAGE_STORAGE_KEY ||
    e.key === VK_LEARNED_WORDS_KEY ||
    e.key === VK_BLOCKED_WORDS_KEY ||
    e.key === 'made3d_mobile_landscape_90' ||
    e.key === SAFE_AREA_STORAGE_KEY ||
    e.key === SCREEN_CORNERS_STORAGE_KEY ||
    e.key.startsWith('made3d_editor_')
  ) {
    resyncSettingsOnReturn(e);
  }
});
if (typeof MutationObserver === 'function' && document.documentElement) {
  const docObs = new MutationObserver(() => {
    if (settingsRuntime.activeSection === 'tema') settingsRuntime.renderThemeWheel();
    requestAnimationFrame(() => settingsRuntime.syncScrollbars());
  });
  docObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
}

try {
  const params = new URLSearchParams(window.location.search);
  const initialSection = params.get('section') || 'preferencias';
  const initialPref = params.get('pref') || 'orientacion';
  setActivePrefTab(initialPref, { updateUrl: false });
  setActiveSection(initialSection, { updateUrl: false });
} catch (_) {
  setActivePrefTab('orientacion', { updateUrl: false });
  setActiveSection('preferencias', { updateUrl: false });
}

if (_preload) {
  notifyPreloadReady('settings', {
    section: settingsRuntime.activeSection,
    orientState: mobileOrientCtrl.getDeviceState(),
  });
} else {
  await settleFullscreenBeforeBoot();
  settingsRuntime.syncScrollbars();
  if (settingsRuntime.activeSection === 'tema') settingsRuntime.renderThemeWheel();
  ensureScreenCornersPrompt({
    onChange: () => {
      screenCornersCtrl.syncUI();
      requestAnimationFrame(() => settingsRuntime.syncScrollbars());
    },
  });
  requestAnimationFrame(() => finishPageBoot());
}
