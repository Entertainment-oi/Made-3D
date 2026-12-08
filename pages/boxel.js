import { bindRangeControls } from '../editor/ui/rangeControls.js';
import { bindWebControls } from '../editor/ui/webControls.js';
import { bindVirtualKeyboard } from '../editor/ui/virtualKeyboard.js';
import {
  isPreloadMode,
  notifyPreloadReady,
  finishPageBoot,
  verifyOrientationBeforeSwitch,
} from '../editor/ui/pageTransition.js';
import {
  bindSafeAreaSync,
  SAFE_AREA_STORAGE_KEY,
  SCREEN_CORNERS_STORAGE_KEY,
  ensureScreenCornersPrompt,
} from '../editor/ui/safeArea.js';
import {
  applyThemeToDocument,
  syncThemeAcrossTabs,
} from '../editor/ui/themePreferences.js';
import { initPWA } from '../editor/ui/pwa.js';
import { createBoxelEditorController } from '../editor/boxel/boxelController.js';

applyThemeToDocument();
syncThemeAcrossTabs();
verifyOrientationBeforeSwitch();

const boxel = createBoxelEditorController();
const _preload = isPreloadMode();

await boxel.init();

bindRangeControls();
bindWebControls();
bindVirtualKeyboard();
bindSafeAreaSync(() => requestAnimationFrame(() => boxel.resize()));

const syncViewport = () => {
  verifyOrientationBeforeSwitch();
  requestAnimationFrame(() => boxel.resize());
};

window.addEventListener('resize', syncViewport);
window.addEventListener('orientationchange', syncViewport);
window.visualViewport?.addEventListener?.('resize', syncViewport);
window.addEventListener('pageshow', (ev) => {
  syncViewport();
  applyThemeToDocument();
  if (ev && ev.persisted) {
    finishPageBoot({ immediate: true });
  }
});
window.addEventListener('storage', (e) => {
  if (
    !e ||
    !e.key ||
    e.key === 'made3d_mobile_landscape_90' ||
    e.key === SAFE_AREA_STORAGE_KEY ||
    e.key === SCREEN_CORNERS_STORAGE_KEY
  ) {
    syncViewport();
  }
});

if (_preload) {
  notifyPreloadReady('boxel');
} else {
  initPWA();
  ensureScreenCornersPrompt({
    onChange: () => requestAnimationFrame(() => boxel.resize()),
  });
  requestAnimationFrame(() => finishPageBoot());
}
