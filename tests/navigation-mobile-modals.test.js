import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readRoot(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function createEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      const ev = { type, ...event };
      for (const fn of [...(listeners.get(type) || [])]) {
        fn(ev);
      }
      return ev;
    },
    listenerCount(type) {
      return listeners.get(type)?.size || 0;
    },
  };
}

function createMockClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...names) => names.forEach((n) => set.add(n)),
    remove: (...names) => names.forEach((n) => set.delete(n)),
    toggle: (name, force) => {
      if (force === undefined) {
        if (set.has(name)) {
          set.delete(name);
          return false;
        }
        set.add(name);
        return true;
      }
      if (force) set.add(name);
      else set.delete(name);
      return Boolean(force);
    },
    contains: (name) => set.has(name),
  };
}

function installBrowserEnv({
  userAgent = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
  innerWidth = 390,
  innerHeight = 844,
  coarse = true,
  maxTouchPoints = 5,
  initialStorage = {},
} = {}) {
  const store = new Map(Object.entries(initialStorage));
  const winTarget = createEventTarget();
  const docTarget = createEventTarget();

  const htmlEl = {
    classList: createMockClassList(['is-booting']),
    style: {},
    parentElement: null,
  };

  const loaderText = { textContent: '' };
  const loaderEl = {
    hidden: false,
    classList: createMockClassList(),
  };

  const createdIframes = [];
  const bodyChildren = [];
  const bodyEl = {
    appendChild(node) {
      bodyChildren.push(node);
      if (node.tagName === 'IFRAME') {
        createdIframes.push(node);
      }
      return node;
    },
  };

  let currentHref = 'https://made3d.local/index.html';

  const windowObj = {
    location: {
      origin: 'https://made3d.local',
      search: '',
      get href() {
        return currentHref;
      },
      set href(v) {
        currentHref = new URL(v, currentHref).toString();
      },
    },
    screen: { width: innerWidth, height: innerHeight },
    innerWidth,
    innerHeight,
    matchMedia: (q) => ({
      matches: q.includes('pointer: coarse') ? coarse : false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
    addEventListener: winTarget.addEventListener,
    removeEventListener: winTarget.removeEventListener,
    dispatchEvent: (ev) => winTarget.dispatch(ev.type, ev),
    dispatch: winTarget.dispatch,
    Event: class MockEvent {
      constructor(type) {
        this.type = type;
      }
    },
    getComputedStyle: () => ({ position: 'relative', display: 'block', visibility: 'visible', transform: 'none' }),
  };

  const documentObj = {
    visibilityState: 'visible',
    documentElement: htmlEl,
    body: bodyEl,
    addEventListener: docTarget.addEventListener,
    removeEventListener: docTarget.removeEventListener,
    dispatch: docTarget.dispatch,
    getElementById(id) {
      if (id === 'app-boot-loader') return loaderEl;
      if (id === 'app-boot-loader-text') return loaderText;
      return null;
    },
    createElement(tag) {
      const upper = String(tag).toUpperCase();
      const cls = createMockClassList();
      const listeners = new Map();
      return {
        tagName: upper,
        className: '',
        hidden: false,
        style: {},
        children: [],
        contentWindow: { id: createdIframes.length + 1 },
        classList: cls,
        setAttribute() {},
        appendChild(ch) {
          this.children.push(ch);
          ch.parentElement = this;
          return ch;
        },
        remove() {},
        addEventListener: (t, fn) => {
          if (!listeners.has(t)) listeners.set(t, new Set());
          listeners.get(t).add(fn);
        },
        removeEventListener: (t, fn) => listeners.get(t)?.delete(fn),
      };
    },
  };

  const localStorageObj = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(String(k), String(v)),
    removeItem: (k) => store.delete(k),
  };

  const sessionStorageObj = {
    _m: new Map(),
    getItem(k) {
      return this._m.has(k) ? this._m.get(k) : null;
    },
    setItem(k, v) {
      this._m.set(String(k), String(v));
    },
    removeItem(k) {
      this._m.delete(k);
    },
  };

  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: globalThis.navigator,
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };

  globalThis.window = windowObj;
  globalThis.document = documentObj;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { userAgent, maxTouchPoints },
  });
  globalThis.localStorage = localStorageObj;
  globalThis.sessionStorage = sessionStorageObj;
  globalThis.requestAnimationFrame = (fn) => {
    fn(16);
    return 1;
  };
  globalThis.cancelAnimationFrame = () => {};

  return {
    windowObj,
    documentObj,
    htmlEl,
    loaderEl,
    loaderText,
    createdIframes,
    localStorageObj,
    restore() {
      globalThis.window = prev.window;
      globalThis.document = prev.document;
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: prev.navigator,
      });
      globalThis.localStorage = prev.localStorage;
      globalThis.sessionStorage = prev.sessionStorage;
      globalThis.requestAnimationFrame = prev.requestAnimationFrame;
      globalThis.cancelAnimationFrame = prev.cancelAnimationFrame;
    },
  };
}

test('pageTransition unlocks navigation on pageshow (bfcache), hides boot loader immediately, and avoids CSS 90° rotation', async () => {
  const env = installBrowserEnv({
    initialStorage: {},
  });

  try {
    const mod = await import(`../editor/ui/pageTransition.js?t=${Date.now()}`);

    // Native landscape: never applies is-mobile-landscape-90 or shouldRotate
    const initOrient = mod.verifyOrientationBeforeSwitch();
    assert.equal(initOrient.isPhone, true);
    assert.equal(initOrient.shouldRotate, false);
    assert.equal(initOrient.isPortrait, true);
    assert.equal(env.htmlEl.classList.contains('is-mobile-landscape-90'), false);

    // Desktop check remains unrotated
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', maxTouchPoints: 0 },
    });
    env.windowObj.innerWidth = 1280;
    env.windowObj.innerHeight = 800;
    env.windowObj.screen = { width: 1280, height: 800 };
    const desktopOrient = mod.verifyOrientationBeforeSwitch();
    assert.equal(desktopOrient.isPhone, false);
    assert.equal(desktopOrient.shouldRotate, false);

    // Restore phone profile for navigation round-trip tests
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
        maxTouchPoints: 5,
      },
    });
    env.windowObj.innerWidth = 390;
    env.windowObj.innerHeight = 844;
    env.windowObj.screen = { width: 390, height: 844 };

    // Trip 1: navigateWithPreload -> preload ready message -> redirects
    const nav1 = mod.navigateWithPreload('./studio.html', { targetKind: 'studio', timeoutMs: 200 });
    await Promise.resolve();
    await Promise.resolve();
    const iframe1 = env.createdIframes[env.createdIframes.length - 1];
    assert.ok(iframe1);
    env.windowObj.dispatch('message', {
      source: iframe1.contentWindow,
      data: { type: 'made3d:preload-ready', target: 'studio' },
    });
    await nav1;
    assert.match(env.windowObj.location.href, /\/studio\.html$/);
    assert.equal(env.loaderEl.hidden, false);
    assert.equal(env.htmlEl.classList.contains('is-booting'), true);

    // Return via bfcache (pageshow persisted: true) -> unlocks nav, hides loader, stays unrotated
    env.windowObj.dispatch('pageshow', { persisted: true });
    assert.equal(env.loaderEl.hidden, true);
    assert.equal(env.htmlEl.classList.contains('is-booting'), false);
    assert.equal(env.htmlEl.classList.contains('is-mobile-landscape-90'), false);

    // Trip 2: clicking another nav button MUST work again (not permanently locked)
    const nav2 = mod.navigateWithPreload('./settings.html', { targetKind: 'settings', timeoutMs: 200 });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(env.createdIframes.length, 2);
    const iframe2 = env.createdIframes[env.createdIframes.length - 1];
    env.windowObj.dispatch('message', {
      source: iframe2.contentWindow,
      data: { type: 'made3d:preload-ready', target: 'settings' },
    });
    await nav2;
    assert.match(env.windowObj.location.href, /\/settings\.html$/);
    env.windowObj.dispatch('pagehide');
  } finally {
    env.restore();
  }
});

test('createMobileLandscapeController uses native Android orientation lock when enabled and iOS-only rotate overlay', async () => {
  const androidEnv = installBrowserEnv({
    initialStorage: {},
  });

  try {
    const lockCalls = [];
    let unlockCalls = 0;
    androidEnv.windowObj.screen.orientation = {
      lock: async (mode) => {
        lockCalls.push(mode);
      },
      unlock: () => {
        unlockCalls += 1;
      },
    };

    const { createMobileLandscapeController } = await import(
      `../editor/ui/mobileLandscape.js?t=${Date.now()}`
    );
    const { tryLockNativeLandscape } = await import(
      `../editor/ui/pwa.js?t=${Date.now()}`
    );

    const ctrl = createMobileLandscapeController();

    // Default is vertical: no CSS 90°, no annoying rotate overlay, and no forced orientation lock
    assert.equal(ctrl.isEnabled(), false);
    assert.equal(androidEnv.htmlEl.classList.contains('is-mobile-landscape-90'), false);
    assert.equal(androidEnv.htmlEl.classList.contains('needs-native-rotate'), false);
    assert.equal(ctrl.getDeviceState().isCssRotated, false);
    assert.equal(ctrl.getDeviceState().preferenceEnabled, false);
    assert.equal(await tryLockNativeLandscape(), false);
    assert.deepEqual(lockCalls, []);

    // Enabling horizontal mode on Android locks native landscape without showing the iOS rotate overlay
    await ctrl.enable();
    assert.ok(lockCalls.length >= 1);
    assert.ok(lockCalls.every((m) => m === 'landscape'));
    assert.equal(ctrl.getDeviceState().preferenceEnabled, true);
    assert.equal(androidEnv.htmlEl.classList.contains('needs-native-rotate'), false);

    // Disabling returns to portrait and unlocks native orientation
    ctrl.disable();
    assert.equal(ctrl.getDeviceState().preferenceEnabled, false);
    assert.ok(unlockCalls >= 1);

    // Switching to native landscape viewport updates isEnabled()
    androidEnv.windowObj.innerWidth = 844;
    androidEnv.windowObj.innerHeight = 390;
    androidEnv.windowObj.screen.width = 844;
    androidEnv.windowObj.screen.height = 390;
    androidEnv.windowObj.dispatch('resize');
    assert.equal(ctrl.isEnabled(), true);
    assert.equal(androidEnv.htmlEl.classList.contains('needs-native-rotate'), false);
    assert.equal(androidEnv.htmlEl.classList.contains('is-mobile-landscape-90'), false);
  } finally {
    androidEnv.restore();
  }

  // On iPhone/iOS, the rotate prompt only appears when Horizontal mode is enabled in portrait
  const iosEnv = installBrowserEnv({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
    initialStorage: {},
  });
  try {
    const { createMobileLandscapeController } = await import(
      `../editor/ui/mobileLandscape.js?t=${Date.now()}_ios`
    );
    const iosCtrl = createMobileLandscapeController();
    assert.equal(iosEnv.htmlEl.classList.contains('needs-native-rotate'), false);

    await iosCtrl.enable();
    assert.equal(iosEnv.htmlEl.classList.contains('needs-native-rotate'), true);

    iosEnv.windowObj.innerWidth = 844;
    iosEnv.windowObj.innerHeight = 390;
    iosEnv.windowObj.screen = { width: 844, height: 390 };
    iosEnv.windowObj.dispatch('resize');
    assert.equal(iosEnv.htmlEl.classList.contains('needs-native-rotate'), false);

    iosEnv.windowObj.innerWidth = 390;
    iosEnv.windowObj.innerHeight = 844;
    iosEnv.windowObj.screen = { width: 390, height: 844 };
    iosCtrl.disable();
    assert.equal(iosEnv.htmlEl.classList.contains('needs-native-rotate'), false);
  } finally {
    iosEnv.restore();
  }
});

test('bindScrollbar resyncs rail visibility on pageshow, orientationchange, and ancestor reveal', async () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevMutObs = globalThis.MutationObserver;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;

  const winTarget = createEventTarget();
  const observed = [];

  globalThis.MutationObserver = class MockMutationObserver {
    constructor(cb) {
      this._cb = cb;
      observed.push(this);
    }
    observe(target, opts) {
      this.targets = this.targets || [];
      this.targets.push({ target, opts });
    }
    trigger() {
      this._cb([]);
    }
    disconnect() {}
  };

  const makeNode = (extras = {}) => ({
    style: {},
    children: [],
    isConnected: true,
    hidden: false,
    offsetLeft: 0,
    offsetTop: 0,
    clientWidth: 300,
    clientHeight: 200,
    scrollWidth: 300,
    scrollHeight: 600,
    scrollTop: 0,
    scrollLeft: 0,
    classList: createMockClassList(),
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    appendChild(ch) {
      this.children.push(ch);
      ch.isConnected = true;
      ch.parentElement = this;
      return ch;
    },
    remove() {
      this.isConnected = false;
    },
    ...extras,
  });

  const docRoot = makeNode({ clientWidth: 0, clientHeight: 0 });
  const modalBackdrop = makeNode({ hidden: true, parentElement: docRoot });
  const container = makeNode({ parentElement: modalBackdrop, offsetParent: modalBackdrop });
  // While modal is hidden, container reports 0x0 clientHeight
  container.clientHeight = 0;

  globalThis.window = {
    addEventListener: winTarget.addEventListener,
    removeEventListener: winTarget.removeEventListener,
    getComputedStyle: (el) => ({
      position: 'relative',
      display: el.hidden ? 'none' : 'flex',
      visibility: 'visible',
      transform: 'none',
    }),
  };
  globalThis.document = {
    documentElement: docRoot,
    body: docRoot,
    createElement: () => makeNode(),
  };
  globalThis.requestAnimationFrame = (fn) => {
    fn(16);
    return 1;
  };
  globalThis.cancelAnimationFrame = () => {};

  try {
    const { bindScrollbar } = await import(`../editor/ui/scrollbars.js?t=${Date.now()}`);
    const handle = bindScrollbar(container, { axis: 'y' });
    const rail = modalBackdrop.children.find((ch) => String(ch.className).includes('m3d-scrollbar-rail'));
    assert.ok(rail);
    assert.equal(rail.hidden, true);

    // Reveal modal ancestor and trigger MutationObserver + pageshow
    modalBackdrop.hidden = false;
    container.clientHeight = 240;
    assert.ok(observed[0].targets.some((entry) => entry.target === modalBackdrop));
    assert.ok(observed[0].targets.some((entry) => entry.target === docRoot));
    observed[0].trigger();
    assert.equal(rail.hidden, false);

    // Collapse then restore on pageshow & orientationchange
    container.clientHeight = 0;
    handle.sync();
    assert.equal(rail.hidden, true);
    container.clientHeight = 240;
    winTarget.dispatch('pageshow', { persisted: true });
    assert.equal(rail.hidden, false);

    container.clientHeight = 0;
    handle.sync();
    container.clientHeight = 240;
    winTarget.dispatch('orientationchange');
    assert.equal(rail.hidden, false);

    handle.destroy();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.MutationObserver = prevMutObs;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
  }
});

test('HTML pages hoist all modals/overlays out of rotated shells and do not delete mobile orientation key', () => {
  for (const page of ['index.html', 'settings.html', 'studio.html']) {
    const html = readRoot(page);
    assert.equal(
      html.includes("localStorage.removeItem('made3d_mobile_landscape_90')"),
      false,
      `${page} must not delete made3d_mobile_landscape_90 on transient !isPhone checks`
    );
  }

  const indexHtml = readRoot('index.html');
  const indexHubEnd = indexHtml.indexOf('<!-- Overlay arrastrar y soltar -->');
  assert.ok(indexHubEnd > 0);
  // Expect closing </div> for .hub-scroll and </div> for .hub-shell right before drop-overlay
  assert.match(indexHtml.slice(0, indexHubEnd), /<\/main>\s*<\/div>\s*<\/div>\s*$/);
  for (const id of [
    'id="drop-overlay"',
    'id="modal-new-project"',
    'id="modal-rename-project"',
    'id="modal-export-project"',
    'id="modal-delete-project"',
  ]) {
    assert.ok(indexHtml.indexOf(id) > indexHubEnd, `index.html ${id} must be outside .hub-shell`);
  }

  const settingsHtml = readRoot('settings.html');
  const settingsShellEnd = settingsHtml.indexOf('<!-- Modal: Nuevo / Renombrar control personalizado -->');
  assert.ok(settingsShellEnd > 0);
  assert.match(settingsHtml.slice(0, settingsShellEnd), /<\/main>\s*<\/div>\s*<\/div>\s*$/);
  assert.equal(settingsHtml.includes('id="mobile-rotate-modal"'), false);
  for (const id of [
    'id="editor-name-modal"',
    'id="editor-export-modal"',
    'id="editor-import-modal"',
    'id="editor-confirm-modal"',
  ]) {
    assert.ok(settingsHtml.indexOf(id) > settingsShellEnd, `settings.html ${id} must be outside .settings-shell`);
  }

  const studioHtml = readRoot('studio.html');
  const studioShellEnd = studioHtml.indexOf('<div id="drop-overlay"');
  assert.ok(studioShellEnd > 0);
  assert.match(studioHtml.slice(0, studioShellEnd), /<\/section>\s*<\/main>\s*<\/div>\s*$/);
  assert.equal(studioHtml.includes('id="mobile-rotate-modal"'), false);
  for (const id of [
    'id="drop-overlay"',
    'id="webgl-fallback"',
  ]) {
    assert.ok(studioHtml.indexOf(id) >= studioShellEnd, `studio.html ${id} must be outside .app-shell`);
  }

  const lazyPanelsSrc = readRoot('editor/ui/lazyPanels.js');
  assert.match(
    lazyPanelsSrc,
    /function getModalMountTarget\(\)[\s\S]*?parent:\s*document\.body,\s*before/
  );
  for (const [panelKey, tplPath, modalId] of [
    ['renderPreviewModal', 'editor/ui/templates/renderPreviewModalTemplate.js', 'id="render-preview-modal"'],
    ['paint', 'editor/ui/templates/paintModeTemplate.js', 'id="paint-uv-modal"'],
    ['exportModal', 'editor/ui/templates/exportModalTemplate.js', 'id="export-options-modal"'],
  ]) {
    assert.match(
      lazyPanelsSrc,
      new RegExp(`${panelKey}:\\s*\\{[\\s\\S]*?getModalMountTarget\\(\\)`),
      `${panelKey} must mount modals outside .app-shell via getModalMountTarget()`
    );
    assert.ok(readRoot(tplPath).includes(modalId), `${tplPath} must define ${modalId}`);
  }
});

test('CSS omits rotate(90deg) rules and keeps topbar flex layout clean', () => {
  for (const cssPath of [
    'pages/projects.css',
    'pages/settings.css',
    'styles/base.css',
    'styles/mobile-landscape.css',
    'styles/web-controls.css',
  ]) {
    const css = readRoot(cssPath);
    assert.equal(css.includes('rotate(90deg)'), false, `${cssPath} must not contain rotate(90deg)`);
  }

  const layoutEditorCss = readRoot('styles/layout-editor.css');
  assert.equal(layoutEditorCss.includes('max-width: 56%'), false);
  assert.match(layoutEditorCss, /#topbar-left,\s*#topbar-right\s*\{[^}]*flex:\s*0 1 auto;/s);
});

test('safeArea persists live env() insets across navigation, fullscreen exit, preload iframes, and pageshow', async () => {
  const env = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 844,
    initialStorage: { made3d_display_mode_v1: 'fullscreen' },
  });

  const styleMap = new Map();
  env.htmlEl.style = {
    setProperty: (k, v) => styleMap.set(k, v),
    getPropertyValue: (k) => styleMap.get(k) || '',
    removeProperty: (k) => styleMap.delete(k),
  };

  let liveInsets = { top: 34, right: 0, bottom: 28, left: 0 };
  env.windowObj.getComputedStyle = () => ({
    paddingTop: `${liveInsets.top}px`,
    paddingRight: `${liveInsets.right}px`,
    paddingBottom: `${liveInsets.bottom}px`,
    paddingLeft: `${liveInsets.left}px`,
  });

  try {
    const safeMod = await import(`../editor/ui/safeArea.js?t=${Date.now()}`);
    const cleanup = safeMod.bindSafeAreaSync();

    // Step 1: Initial load / fullscreen captures non-zero rounded-corner insets
    assert.equal(env.htmlEl.classList.contains('is-mobile-phone'), true);
    assert.equal(styleMap.get('--safe-env-top'), 'max(env(safe-area-inset-top, 0px), 34px)');
    assert.equal(styleMap.get('--safe-env-bottom'), 'max(env(safe-area-inset-bottom, 0px), 28px)');
    const stored1 = safeMod.readSavedSafeAreaInsets();
    assert.deepEqual(stored1.portrait, { top: 34, right: 0, bottom: 28, left: 0 });

    // Step 2: Navigating to studio / back causes Chrome to drop env() to 0px and preload iframe opens
    liveInsets = { top: 0, right: 0, bottom: 0, left: 0 };
    env.windowObj.location.search = '?made3d_preload=1';
    const preloadRes = safeMod.syncSafeAreaInsets();
    assert.equal(preloadRes.insets.top, 34);
    assert.equal(preloadRes.insets.bottom, 28);

    // Step 3: Main page navigation / pageshow bfcache restore with env() still 0px MUST keep 34px / 28px
    env.windowObj.location.search = '';
    env.windowObj.dispatch('pageshow', { persisted: true });
    assert.equal(styleMap.get('--safe-env-top'), 'max(env(safe-area-inset-top, 0px), 34px)');
    assert.equal(styleMap.get('--safe-env-bottom'), 'max(env(safe-area-inset-bottom, 0px), 28px)');

    // Step 4: Fullscreen exit fires fullscreenchange -> still retains peak insets
    env.documentObj.dispatch('fullscreenchange');
    assert.equal(styleMap.get('--safe-env-top'), 'max(env(safe-area-inset-top, 0px), 34px)');

    // Step 5: Transient non-phone check clears inline overrides WITHOUT deleting stored phone insets
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', maxTouchPoints: 0 },
    });
    env.windowObj.innerWidth = 1280;
    env.windowObj.innerHeight = 800;
    env.windowObj.screen = { width: 1280, height: 800 };
    env.windowObj.dispatch('resize');
    assert.equal(env.htmlEl.classList.contains('is-mobile-phone'), false);
    assert.equal(styleMap.has('--safe-env-top'), false);
    assert.equal(safeMod.readSavedSafeAreaInsets().portrait.top, 34);

    // Step 6: Restoring phone profile on pageshow restores persisted insets immediately
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
        maxTouchPoints: 5,
      },
    });
    env.windowObj.innerWidth = 390;
    env.windowObj.innerHeight = 844;
    env.windowObj.screen = { width: 390, height: 844 };
    env.windowObj.dispatch('pageshow', { persisted: true });
    assert.equal(env.htmlEl.classList.contains('is-mobile-phone'), true);
    assert.equal(styleMap.get('--safe-env-top'), 'max(env(safe-area-inset-top, 0px), 34px)');

    cleanup();
  } finally {
    env.restore();
  }
});

test('inline <head> boot scripts restore rounded-corner safe-area vars on phone across index, studio, and settings', () => {
  const pages = ['index.html', 'studio.html', 'settings.html'];
  const savedInsets = JSON.stringify({
    portrait: { top: 32, right: 12, bottom: 26, left: 12 },
    landscape: { top: 0, right: 36, bottom: 22, left: 36 },
  });

  for (const page of pages) {
    const html = readRoot(page);
    const match = html.match(/<head>[\s\S]*?<script>([\s\S]*?)<\/script>/);
    assert.ok(match, `Missing <head> boot script in ${page}`);
    const scriptCode = match[1];

    const props = {};
    const classes = new Set();
    const storageMap = new Map([
      ['made3d_mobile_landscape_90', '1'],
      ['made3d_safe_area_insets_v1', savedInsets],
    ]);

    vm.runInNewContext(scriptCode, {
      document: {
        documentElement: {
          dataset: {},
          classList: {
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c),
            contains: (c) => classes.has(c),
          },
          style: {
            setProperty: (k, v) => {
              props[k] = v;
            },
          },
        },
      },
      navigator: {
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
        maxTouchPoints: 5,
      },
      window: {
        innerWidth: 390,
        innerHeight: 844,
        screen: { width: 390, height: 844 },
        location: { search: '' },
        matchMedia: () => ({ matches: true }),
      },
      localStorage: {
        getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: (k) => storageMap.delete(k),
      },
    });

    assert.equal(classes.has('is-mobile-phone'), true, `${page} must add is-mobile-phone`);
    assert.equal(classes.has('is-mobile-landscape-90'), false, `${page} must not add is-mobile-landscape-90`);
    assert.equal(props['--safe-env-top'], 'max(env(safe-area-inset-top, 0px), 32px)');
    assert.equal(props['--safe-env-right'], 'max(env(safe-area-inset-right, 0px), 12px)');
    assert.equal(props['--safe-env-bottom'], 'max(env(safe-area-inset-bottom, 0px), 26px)');
    assert.equal(props['--safe-env-left'], 'max(env(safe-area-inset-left, 0px), 12px)');
  }
});

test('CSS safe-area rounded-corner minimums protect corner buttons on all pages', () => {
  for (const cssPath of ['pages/projects.css', 'pages/settings.css', 'styles/base.css']) {
    const css = readRoot(cssPath);
    assert.match(css, /html\.is-mobile-phone\s*\{[\s\S]*--safe-bar-top:\s*max\(var\(--safe-env-top\),\s*12px\);/);
    assert.match(css, /html\.is-mobile-phone\.is-rounded-corners\s*\{[\s\S]*--safe-top:\s*max\(var\(--safe-env-top\),\s*24px\);/);
    assert.match(css, /html\.is-mobile-phone\.is-square-corners\s*\{[\s\S]*--safe-top:\s*var\(--safe-env-top(?:,\s*0px)?\);/);
  }
});

test('inline <head> boot scripts apply is-rounded-corners and is-square-corners on phone', () => {
  const pages = ['index.html', 'studio.html', 'settings.html'];

  for (const page of pages) {
    const html = readRoot(page);
    const match = html.match(/<head>[\s\S]*?<script>([\s\S]*?)<\/script>/);
    assert.ok(match, `Missing <head> boot script in ${page}`);
    const scriptCode = match[1];

    for (const [pref, expectedClass, unexpectedClass] of [
      ['rounded', 'is-rounded-corners', 'is-square-corners'],
      ['square', 'is-square-corners', 'is-rounded-corners'],
    ]) {
      const classes = new Set();
      const storageMap = new Map([['made3d_screen_corners_v1', pref]]);
      vm.runInNewContext(scriptCode, {
        document: {
          documentElement: {
            dataset: {},
            classList: {
              add: (c) => classes.add(c),
              remove: (c) => classes.delete(c),
              contains: (c) => classes.has(c),
            },
            style: { setProperty: () => {} },
          },
        },
        navigator: {
          userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
          maxTouchPoints: 5,
        },
        window: {
          innerWidth: 390,
          innerHeight: 844,
          screen: { width: 390, height: 844 },
          location: { search: '' },
          matchMedia: () => ({ matches: true }),
        },
        localStorage: {
          getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
          setItem: (k, v) => storageMap.set(k, String(v)),
          removeItem: (k) => storageMap.delete(k),
        },
      });
      assert.equal(classes.has(expectedClass), true, `${page} (${pref}) must add ${expectedClass}`);
      assert.equal(classes.has(unexpectedClass), false, `${page} (${pref}) must not add ${unexpectedClass}`);
    }
  }
});

test('safeArea syncs screen corners classes, preserves preference across non-phone checks, and prompts only once on phones', async () => {
  const env = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 844,
  });

  const makeMockEl = (tagName = 'div') => {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: tagName.toUpperCase(),
      id: '',
      className: '',
      hidden: false,
      style: {},
      children: [],
      dataset: {},
      ownerDocument: env.documentObj,
      isConnected: true,
      _innerHTML: '',
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      appendChild: (child) => {
        el.children.push(child);
        return child;
      },
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      dispatch: (type) => {
        for (const fn of listeners.get(type) || []) fn({ type, target: el });
      },
      querySelectorAll: () => [],
      set innerHTML(val) {
        el._innerHTML = String(val);
        if (el.id === 'm3d-screen-corners-modal') {
          const btnRounded = makeMockEl('button');
          btnRounded.dataset.cornersChoice = 'rounded';
          const btnSquare = makeMockEl('button');
          btnSquare.dataset.cornersChoice = 'square';
          el._choiceButtons = [btnRounded, btnSquare];
          el.querySelectorAll = (sel) => (sel === '[data-corners-choice]' ? el._choiceButtons : []);
        }
      },
      get innerHTML() {
        return el._innerHTML;
      },
    };
    return el;
  };

  env.documentObj.head = makeMockEl('head');
  env.documentObj.body = makeMockEl('body');
  env.documentObj.createElement = (tag) => makeMockEl(tag);
  env.documentObj.getElementById = (id) =>
    env.documentObj.body.children.find((c) => c.id === id) ||
    env.documentObj.head.children.find((c) => c.id === id) ||
    null;

  try {
    const safeMod = await import(`../editor/ui/safeArea.js?t=${Date.now()}`);

    // Preload iframe must NEVER show the prompt
    env.windowObj.location.search = '?made3d_preload=1';
    assert.equal(safeMod.ensureScreenCornersPrompt(), null);
    env.windowObj.location.search = '';

    // Desktop / non-phone must NEVER show the prompt
    assert.equal(safeMod.ensureScreenCornersPrompt({ isPhoneOverride: false }), null);

    // Phone with no saved preference shows the prompt
    let selectedChoice = null;
    const modal = safeMod.ensureScreenCornersPrompt({
      isPhoneOverride: true,
      onSelect: (choice) => {
        selectedChoice = choice;
      },
    });
    assert.ok(modal, 'Phone without screen corners preference should display prompt');
    assert.equal(modal.hidden, false);

    // Clicking rounded persists preference, adds is-rounded-corners, and hides modal
    modal._choiceButtons[0].dispatch('click');
    assert.equal(selectedChoice, 'rounded');
    assert.equal(safeMod.readScreenCornersPreference(), 'rounded');
    assert.equal(env.htmlEl.classList.contains('is-rounded-corners'), true);
    assert.equal(env.htmlEl.classList.contains('is-square-corners'), false);
    assert.equal(modal.hidden, true);

    // Calling ensureScreenCornersPrompt again does not reopen modal once saved
    assert.equal(safeMod.ensureScreenCornersPrompt({ isPhoneOverride: true }), null);

    // Transient non-phone check removes classes WITHOUT deleting localStorage preference
    safeMod.syncSafeAreaInsets({ isPhoneOverride: false });
    assert.equal(env.htmlEl.classList.contains('is-rounded-corners'), false);
    assert.equal(safeMod.readScreenCornersPreference(), 'rounded');

    // Switching to square on phone updates class cleanly
    safeMod.writeScreenCornersPreference('square');
    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(env.htmlEl.classList.contains('is-square-corners'), true);
    assert.equal(env.htmlEl.classList.contains('is-rounded-corners'), false);
  } finally {
    env.restore();
  }
});

test('service worker bumps cache version past v6, purges stale workbox caches, bypasses auth redirects cleanly, and disables dev-sw conflict', () => {
  const swCode = readRoot('sw.js');
  const cacheMatch = swCode.match(/const CACHE_NAME = 'made3d-studio-static-v(\d+)';/);
  assert.ok(cacheMatch, 'Missing static cache version in sw.js');
  assert.ok(Number(cacheMatch[1]) >= 7, `Expected CACHE_NAME >= v7, got v${cacheMatch[1]}`);
  assert.match(swCode, /'\.\/editor\/ui\/safeArea\.js'/);
  assert.match(swCode, /'\.\/editor\/ui\/pageTransition\.js'/);
  assert.match(swCode, /'\.\/styles\/base\.css'/);
  assert.match(swCode, /cache:\s*'no-store'/);
  assert.match(swCode, /caches\.delete\(key\)/);
  assert.match(swCode, /key\.startsWith\('workbox-'\)/);
  assert.match(swCode, /key\.startsWith\('vite-pwa-'\)/);
  assert.match(swCode, /SKIP_WAITING/);
  assert.match(swCode, /__aistudio_auth_token/);
  assert.match(swCode, /__session_index/);
  assert.match(swCode, /response\.redirected/);
  assert.match(swCode, /url\.origin \+ url\.pathname/);

  const pwaCode = readRoot('editor/ui/pwa.js');
  assert.match(pwaCode, /getRegistrations/);
  assert.match(pwaCode, /SKIP_WAITING/);
  assert.match(pwaCode, /__aistudio_auth_token/);
  assert.match(pwaCode, /made3d_sw_reload_ts/);
  assert.match(pwaCode, /controllerchange/);
  assert.match(pwaCode, /window\.location\.reload\(\)/);

  const viteCode = readRoot('vite.config.js');
  assert.match(viteCode, /devOptions:\s*\{[\s\S]*enabled:\s*false/);
  assert.match(viteCode, /skipWaiting:\s*true/);
  assert.match(viteCode, /clientsClaim:\s*true/);
  assert.match(viteCode, /ignoreURLParametersMatching:[\s\S]*made3d_preload/);
  assert.match(viteCode, /ignoreURLParametersMatching:[\s\S]*\/\^new\$\//);
});

test('pages/app.js and pages/settings.js initialize orientation and safe-area sync before async init or early events', () => {
  const appCode = readRoot('pages/app.js');
  const verifyIdx = appCode.indexOf('verifyOrientationBeforeSwitch();');
  const initEngineIdx = appCode.indexOf('await initEngine()');
  assert.ok(verifyIdx !== -1 && initEngineIdx !== -1 && verifyIdx < initEngineIdx);
  assert.ok(appCode.indexOf('bindSafeAreaSync(') < initEngineIdx);

  const settingsCode = readRoot('pages/settings.js');
  const preloadDeclIdx = settingsCode.indexOf('const _preload = isPreloadMode();');
  const resyncUseIdx = settingsCode.indexOf('const resyncSettingsOnReturn');
  assert.ok(preloadDeclIdx !== -1 && resyncUseIdx !== -1 && preloadDeclIdx < resyncUseIdx);
});

test('safeArea persists rounded corners and live insets across index -> studio -> settings -> index transitions even when env drops to 0px', async () => {
  const sharedStorage = new Map([['made3d_display_mode_v1', 'fullscreen']]);
  let liveInsets = { top: 28, right: 0, bottom: 20, left: 0 };

  for (const [step, pageUrl, envZero] of [
    ['initial index.html', 'https://made3d.local/index.html', false],
    ['navigate studio.html', 'https://made3d.local/studio.html', true],
    ['navigate settings.html', 'https://made3d.local/settings.html', true],
    ['return index.html (bfcache)', 'https://made3d.local/index.html', true],
  ]) {
    if (envZero) {
      liveInsets = { top: 0, right: 0, bottom: 0, left: 0 };
    }

    const env = installBrowserEnv({
      innerWidth: 390,
      innerHeight: 844,
      initialStorage: Object.fromEntries(sharedStorage),
    });

    // Replace installBrowserEnv's storage with sharedStorage-backed object
    env.windowObj.location.href = pageUrl;
    const styleProps = new Map();
    env.htmlEl.style = {
      setProperty: (k, v) => styleProps.set(k, v),
      getPropertyValue: (k) => styleProps.get(k) || '',
      removeProperty: (k) => styleProps.delete(k),
    };
    env.documentObj.body = {
      children: [],
      appendChild(node) {
        this.children.push(node);
        node.isConnected = true;
        return node;
      },
    };
    env.documentObj.createElement = () => ({
      style: {},
      setAttribute() {},
      ownerDocument: env.documentObj,
      isConnected: false,
    });
    env.windowObj.getComputedStyle = () => ({
      paddingTop: `${liveInsets.top}px`,
      paddingRight: `${liveInsets.right}px`,
      paddingBottom: `${liveInsets.bottom}px`,
      paddingLeft: `${liveInsets.left}px`,
    });

    const storageProxy = {
      getItem: (k) => (sharedStorage.has(k) ? sharedStorage.get(k) : null),
      setItem: (k, v) => sharedStorage.set(k, String(v)),
      removeItem: (k) => sharedStorage.delete(k),
    };
    globalThis.localStorage = storageProxy;

    try {
      const pageMod = await import(`../editor/ui/pageTransition.js?step=${encodeURIComponent(step)}&t=${Date.now()}`);
      const safeMod = await import(`../editor/ui/safeArea.js?step=${encodeURIComponent(step)}&t=${Date.now()}`);

      if (step === 'initial index.html') {
        safeMod.writeScreenCornersPreference('rounded', storageProxy);
      }

      const cleanup = safeMod.bindSafeAreaSync();
      pageMod.verifyOrientationBeforeSwitch();

      if (step.includes('bfcache')) {
        env.windowObj.dispatch('pageshow', { persisted: true });
      }

      assert.equal(env.htmlEl.classList.contains('is-mobile-phone'), true, `${step}: is-mobile-phone`);
      assert.equal(env.htmlEl.classList.contains('is-rounded-corners'), true, `${step}: is-rounded-corners`);
      assert.equal(
        styleProps.get('--safe-env-top'),
        'max(env(safe-area-inset-top, 0px), 28px)',
        `${step}: --safe-env-top retained`
      );
      assert.equal(
        styleProps.get('--safe-env-bottom'),
        'max(env(safe-area-inset-bottom, 0px), 20px)',
        `${step}: --safe-env-bottom retained`
      );
      cleanup();
    } finally {
      env.restore();
    }
  }
});

test('getVisibleViewportSize and syncSafeAreaInsets clamp WebAPK +56dp height inflation across navigation and visualViewport resize', async () => {
  const { getVisibleViewportSize, getLogicalViewportSize } = await import(`../made3d.module.js?t=${Date.now()}`);

  const vvTarget = createEventTarget();
  const env = installBrowserEnv({
    innerWidth: 360,
    innerHeight: 823,
    initialStorage: { made3d_mobile_landscape_90: '1' },
  });

  const styleMap = new Map();
  env.htmlEl.style = {
    setProperty: (k, v) => styleMap.set(k, v),
    getPropertyValue: (k) => styleMap.get(k) || '',
    removeProperty: (k) => styleMap.delete(k),
  };
  env.windowObj.devicePixelRatio = 3;
  env.windowObj.screen = { width: 1080, height: 2412, availWidth: 1080, availHeight: 2301 };
  env.windowObj.visualViewport = {
    width: 360,
    height: 767,
    scale: 1,
    addEventListener: vvTarget.addEventListener,
    removeEventListener: vvTarget.removeEventListener,
  };

  try {
    // Clamps inflated innerHeight (823) down to visible visualViewport (767)
    const vis = getVisibleViewportSize(env.windowObj, env.documentObj);
    assert.deepEqual(vis, { width: 360, height: 767, isPortrait: true });

    // Clamps even if visualViewport itself reports > physical screen height
    env.windowObj.visualViewport.height = 823;
    const clampedByScreen = getVisibleViewportSize(env.windowObj, env.documentObj);
    assert.deepEqual(clampedByScreen, { width: 360, height: 767, isPortrait: true });

    // Restore visualViewport = 767 and check typing guard skips keyboard shrinkage
    env.windowObj.visualViewport.height = 420;
    env.documentObj.activeElement = { tagName: 'INPUT', readOnly: false };
    const whileTyping = getVisibleViewportSize(env.windowObj, env.documentObj);
    assert.equal(whileTyping.height, 767);
    env.documentObj.activeElement = null;
    env.windowObj.visualViewport.height = 767;

    const pageMod = await import(`../editor/ui/pageTransition.js?vp=${Date.now()}`);
    const safeMod = await import(`../editor/ui/safeArea.js?vp=${Date.now()}`);
    const cleanup = safeMod.bindSafeAreaSync();

    pageMod.verifyOrientationBeforeSwitch();
    assert.equal(env.htmlEl.classList.contains('is-mobile-landscape-90'), false);
    assert.equal(styleMap.get('--app-vw'), '360px');
    assert.equal(styleMap.get('--app-vh'), '767px');
    assert.deepEqual(getLogicalViewportSize(env.windowObj, env.documentObj), { width: 360, height: 767 });

    // Simulated WebAPK visualViewport resize update (e.g. 748px)
    env.windowObj.visualViewport.height = 748;
    vvTarget.dispatch('resize', { target: env.windowObj.visualViewport });
    assert.equal(styleMap.get('--app-vw'), '360px');
    assert.equal(styleMap.get('--app-vh'), '748px');

    // Simulated return via pageshow with inflated innerHeight keeps clamped --app-vh
    env.windowObj.visualViewport.height = 767;
    env.windowObj.innerHeight = 823;
    env.windowObj.dispatch('pageshow', { persisted: true });
    assert.equal(styleMap.get('--app-vw'), '360px');
    assert.equal(styleMap.get('--app-vh'), '767px');

    // Non-phone clears --app-vw / --app-vh inline overrides
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', maxTouchPoints: 0 },
    });
    env.windowObj.innerWidth = 1280;
    env.windowObj.innerHeight = 800;
    env.windowObj.screen = { width: 1280, height: 800, availWidth: 1280, availHeight: 800 };
    env.windowObj.visualViewport.width = 1280;
    env.windowObj.visualViewport.height = 800;
    env.windowObj.dispatch('resize');
    assert.equal(styleMap.has('--app-vw'), false);
    assert.equal(styleMap.has('--app-vh'), false);

    cleanup();
  } finally {
    env.restore();
  }
});

test('inline <head> boot scripts pre-clamp --app-vw and --app-vh when innerHeight inflates past visualViewport', () => {
  for (const page of ['index.html', 'studio.html', 'settings.html']) {
    const html = readRoot(page);
    const match = html.match(/<head>[\s\S]*?<script>([\s\S]*?)<\/script>/);
    assert.ok(match, `Missing <head> boot script in ${page}`);
    const scriptCode = match[1];

    const props = {};
    const classes = new Set();
    const storageMap = new Map([['made3d_mobile_landscape_90', '1']]);

    vm.runInNewContext(scriptCode, {
      document: {
        documentElement: {
          dataset: {},
          classList: {
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c),
            contains: (c) => classes.has(c),
          },
          style: {
            setProperty: (k, v) => {
              props[k] = v;
            },
          },
        },
      },
      navigator: {
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
        maxTouchPoints: 5,
      },
      window: {
        devicePixelRatio: 3,
        innerWidth: 360,
        innerHeight: 823,
        visualViewport: { width: 360, height: 767, scale: 1 },
        screen: { width: 1080, height: 2412, availWidth: 1080, availHeight: 2301 },
        location: { search: '' },
        matchMedia: () => ({ matches: true }),
      },
      localStorage: {
        getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: (k) => storageMap.delete(k),
      },
    });

    assert.equal(classes.has('is-mobile-landscape-90'), false, `${page} must not add is-mobile-landscape-90`);
    assert.equal(props['--app-vw'], '360px', `${page} must keep --app-vw matched to visible width 360px`);
    assert.equal(props['--app-vh'], '767px', `${page} must clamp --app-vh to visible height 767px`);
  }
});

test('sw.js preserves CSS Accept headers, rejects non-CSS MIME in cache, and vite.config.js guards dev CSS serving', async () => {
  const swCode = readRoot('sw.js');
  const cacheMatch = swCode.match(/const CACHE_NAME = 'made3d-studio-static-v(\d+)';/);
  assert.ok(cacheMatch && Number(cacheMatch[1]) >= 10, 'Expected CACHE_NAME >= v10');

  const viteCode = readRoot('vite.config.js');
  assert.match(viteCode, /made3d-dev-css-mime-guard/);
  assert.match(viteCode, /apply:\s*'serve'/);

  const listeners = new Map();
  const cachedEntries = new Map();
  const fetchCalls = [];

  class MockHeaders {
    constructor(init) {
      this._map = new Map();
      if (init && typeof init === 'object') {
        if (typeof init.forEach === 'function') {
          init.forEach((v, k) => this.set(k, v));
        } else {
          for (const [k, v] of Object.entries(init)) this.set(k, v);
        }
      }
    }
    set(k, v) {
      this._map.set(String(k).toLowerCase(), String(v));
    }
    get(k) {
      return this._map.get(String(k).toLowerCase()) ?? null;
    }
    has(k) {
      return this._map.has(String(k).toLowerCase());
    }
  }

  class MockRequest {
    constructor(input, init = {}) {
      const base = typeof input === 'string' ? { url: input } : input;
      this.url = base.url;
      this.method = init.method || base.method || 'GET';
      this.cache = init.cache || base.cache || 'default';
      this.destination = init.destination || base.destination || '';
      this.mode = init.mode || base.mode || 'cors';
      this.headers = init.headers instanceof MockHeaders ? init.headers : new MockHeaders(init.headers || {});
    }
  }

  class MockResponse {
    constructor(body, init = {}) {
      this.body = body;
      this.status = init.status ?? 200;
      this.ok = this.status >= 200 && this.status < 300;
      this.type = init.type || 'basic';
      this.redirected = Boolean(init.redirected);
      this.headers = init.headers instanceof MockHeaders ? init.headers : new MockHeaders(init.headers || {});
    }
    clone() {
      return new MockResponse(this.body, {
        status: this.status,
        type: this.type,
        redirected: this.redirected,
        headers: this.headers,
      });
    }
    static error() {
      return new MockResponse('', { status: 500 });
    }
  }

  const mockCache = {
    put: async (req, res) => {
      const key = typeof req === 'string' ? req : req.url;
      cachedEntries.set(key, res);
    },
    match: async (req) => {
      const key = typeof req === 'string' ? req : req.url;
      return cachedEntries.get(key) || null;
    },
  };

  let forceJsForNonDirectCss = false;

  const selfObj = {
    location: { origin: 'https://aistudio.local', href: 'https://aistudio.local/sw.js' },
    addEventListener: (type, fn) => {
      listeners.set(type, fn);
    },
    skipWaiting: () => Promise.resolve(),
    clients: { claim: () => Promise.resolve() },
  };

  vm.runInNewContext(swCode, {
    self: selfObj,
    URL,
    Headers: MockHeaders,
    Request: MockRequest,
    Response: MockResponse,
    caches: {
      open: async () => mockCache,
      keys: async () => ['made3d-studio-static-v9'],
      delete: async () => true,
    },
    fetch: async (req) => {
      fetchCalls.push({ url: req.url, accept: req.headers.get('accept') || '' });
      const parsed = new URL(req.url);
      if (parsed.pathname.endsWith('.css')) {
        if (forceJsForNonDirectCss && !parsed.searchParams.has('direct')) {
          return new MockResponse('__vite__updateStyle()', {
            status: 200,
            headers: { 'content-type': 'text/javascript' },
          });
        }
        return new MockResponse('body{color:#fff}', {
          status: 200,
          headers: { 'content-type': 'text/css' },
        });
      }
      if (parsed.pathname === '/' || parsed.pathname.endsWith('.html')) {
        return new MockResponse('<!doctype html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      return new MockResponse('export {};', {
        status: 200,
        headers: { 'content-type': 'text/javascript' },
      });
    },
  });

  // 1) install must request CSS with Accept: text/css and reject any poisoned text/javascript CSS response
  forceJsForNonDirectCss = true;
  let installPromise = Promise.resolve();
  listeners.get('install')({ waitUntil: (p) => { installPromise = p; } });
  await installPromise;
  const cssInstallCall = fetchCalls.find((c) => c.url.endsWith('/pages/projects.css'));
  assert.ok(cssInstallCall && cssInstallCall.accept.includes('text/css'), 'install must send Accept: text/css for CSS');
  assert.equal(cachedEntries.has('https://aistudio.local/pages/projects.css'), false, 'install must NOT cache text/javascript for .css');

  // 2) fetch must preserve Accept: text/css and recover via ?direct if a proxy/dev response returned text/javascript
  let respondPromise = null;
  listeners.get('fetch')({
    request: new MockRequest('https://aistudio.local/pages/projects.css', {
      destination: 'style',
      headers: { accept: 'text/css,*/*;q=0.1' },
    }),
    respondWith: (p) => { respondPromise = p; },
  });
  const finalCssRes = await respondPromise;
  assert.equal(finalCssRes.headers.get('content-type'), 'text/css');
  assert.equal(finalCssRes.body, 'body{color:#fff}');
});

test('settings includes Información section with Entertainment-oi creator attribution', () => {
  const settingsHtml = readRoot('settings.html');
  assert.match(settingsHtml, /id="tab-informacion"[^>]*data-settings-section="informacion"/);
  assert.match(settingsHtml, /id="section-informacion"[^>]*data-settings-panel="informacion"/);
  assert.match(settingsHtml, /Creado por[\s\S]*Entertainment-oi/);
  assert.match(settingsHtml, /Entertainment-oi\/Made-3D/);

  const settingsJs = readRoot('pages/settings.js');
  const infoJs = readRoot('editor/settings/info.js');
  assert.match(infoJs, /export function initInfoSection\(\)/);
  assert.match(settingsJs, /initInfoSection\(\);/);
  assert.match(infoJs, /btn-info-copy-creator/);
});

test('Beta branding appears across titles, headers, boot loaders, PWA manifest, and settings', () => {
  const indexHtml = readRoot('index.html');
  const studioHtml = readRoot('studio.html');
  const settingsHtml = readRoot('settings.html');
  const manifestJson = JSON.parse(readRoot('manifest.json'));
  const viteConfig = readRoot('vite.config.js');
  const settingsJs = readRoot('pages/settings.js');
  const infoJs = readRoot('editor/settings/info.js');

  assert.match(indexHtml, /<title>Made3D Studio Beta — Proyectos<\/title>/);
  assert.match(indexHtml, /class="brand-beta-badge">Beta<\/span>/);
  assert.match(studioHtml, /<title>Made3D Studio Beta<\/title>/);
  assert.match(studioHtml, /class="brand-beta-badge">Beta<\/span>/);
  assert.match(settingsHtml, /<title>Made3D Studio Beta — Configuración<\/title>/);
  assert.match(settingsHtml, /class="brand-beta-badge">Beta<\/span>/);
  assert.match(settingsHtml, /id="info-app-version"[^>]*>v0\.1\.0 Beta</);

  assert.equal(manifestJson.name, 'Made3D Studio Beta');
  assert.equal(manifestJson.short_name, 'Made3D Beta');
  assert.ok(manifestJson.short_name.length <= 12);
  assert.match(viteConfig, /name:\s*'Made3D Studio Beta'/);
  assert.match(viteConfig, /short_name:\s*'Made3D Beta'/);
  assert.match(settingsJs, /Beta/);
  assert.match(infoJs, /Beta/);
});

test('all SVG and PWA icon references resolve directly to existing files in public/ for GitHub Pages and Vite', () => {
  for (const page of ['index.html', 'studio.html', 'settings.html']) {
    const html = readRoot(page);
    assert.match(html, /href="\.\/public\/icon\.svg"/, `${page} favicon must point to ./public/icon.svg`);
    assert.match(html, /href="\.\/public\/apple-touch-icon\.png"/, `${page} apple-touch-icon must point to ./public/apple-touch-icon.png`);
    assert.match(html, /src="\.\/public\/icon\.svg"/, `${page} logo img must point to ./public/icon.svg`);
    assert.doesNotMatch(html, /(href|src)="\.\/(icon\.svg|apple-touch-icon\.png)"/, `${page} must not use missing root icon paths`);
  }

  const manifestJson = JSON.parse(readRoot('manifest.json'));
  for (const icon of manifestJson.icons || []) {
    assert.ok(icon.src.startsWith('public/'), `manifest icon ${icon.src} must point to public/`);
    assert.equal(fs.existsSync(path.join(ROOT_DIR, icon.src)), true, `Missing manifest icon file ${icon.src}`);
  }

  const swCode = readRoot('sw.js');
  for (const asset of [
    './public/icon.svg',
    './public/apple-touch-icon.png',
    './public/pwa-192x192.png',
    './public/pwa-512x512.png',
    './public/pwa-maskable-512x512.png',
  ]) {
    assert.ok(swCode.includes(`'${asset}'`), `sw.js must precache ${asset}`);
    assert.equal(fs.existsSync(path.join(ROOT_DIR, asset.slice(2))), true, `Missing precached file ${asset}`);
  }

  const viteCode = readRoot('vite.config.js');
  assert.match(viteCode, /made3d-public-icons/);
  assert.match(viteCode, /src:\s*'public\/pwa-192x192\.png'/);
});

test('offline PWA configuration caches full runtime assets, handles subpath fallbacks, and guards offline reloads', async () => {
  const viteCode = readRoot('vite.config.js');
  assert.match(viteCode, /made3d-vite-manifest-dedupe[\s\S]*?apply:\s*'build'/);
  assert.match(viteCode, /navigateFallback:\s*'index\.html'/);
  assert.match(viteCode, /navigateFallbackDenylist:/);
  assert.match(viteCode, /cacheName:\s*'made3d-pages-cache'/);
  assert.match(viteCode, /cacheName:\s*'made3d-assets-cache'/);
  assert.match(viteCode, /globIgnores:\s*\[[^\]]*'public\/pwa-\*\.png'/);

  const pwaCode = readRoot('editor/ui/pwa.js');
  assert.match(pwaCode, /resolveServiceWorkerTarget/);
  assert.match(pwaCode, /navigator\.onLine\s*===\s*false/);
  assert.match(pwaCode, /window\.addEventListener\('online',\s*\(\)\s*=>\s*\{[\s\S]*?safeUpdate/);

  const swCode = readRoot('sw.js');
  const assetsMatch = swCode.match(/const CORE_PRECACHE_ASSETS = (\[[\s\S]*?\]);/);
  assert.ok(assetsMatch, 'Missing CORE_PRECACHE_ASSETS array in sw.js');
  const coreAssets = vm.runInNewContext(assetsMatch[1]);
  assert.ok(coreAssets.includes('./made3d.full.js'));
  assert.ok(coreAssets.includes('./editor/viewport.js'));
  assert.ok(coreAssets.includes('./src/libs/made-optimize/made_optimize.wasm'));
  assert.ok(coreAssets.includes('./src/libs/made-texture/made_texture.wasm'));
  for (const entry of coreAssets) {
    if (entry === './') continue;
    assert.equal(fs.existsSync(path.join(ROOT_DIR, entry.slice(2))), true, `Missing precached file ${entry}`);
  }

  for (const page of ['index.html', 'studio.html', 'settings.html']) {
    const htmlWithoutNoscript = readRoot(page).replace(/<noscript>[\s\S]*?<\/noscript>/gi, '');
    const fontSheetLinks = htmlWithoutNoscript.match(/<link[^>]+fonts\.googleapis\.com\/css2[^>]*>/gi) || [];
    assert.ok(fontSheetLinks.length > 0, `${page} should link Google Fonts stylesheet`);
    for (const tag of fontSheetLinks) {
      assert.match(tag, /media="print"/, `${page} Google Fonts link must be non-blocking (media="print")`);
    }
  }

  // Simulate subpath installation (/Made-3D/sw.js) and offline behavior
  const listeners = new Map();
  const cacheStores = new Map();
  const deletedCaches = [];
  let skipWaitingCalled = false;
  let online = true;

  const getStore = (name) => {
    if (!cacheStores.has(name)) cacheStores.set(name, new Map());
    return cacheStores.get(name);
  };

  class MockHeaders {
    constructor(init) {
      this._map = new Map();
      if (init && typeof init === 'object') {
        if (typeof init.forEach === 'function') init.forEach((v, k) => this.set(k, v));
        else for (const [k, v] of Object.entries(init)) this.set(k, v);
      }
    }
    set(k, v) { this._map.set(String(k).toLowerCase(), String(v)); }
    get(k) { return this._map.get(String(k).toLowerCase()) ?? null; }
    has(k) { return this._map.has(String(k).toLowerCase()); }
  }

  class MockRequest {
    constructor(input, init = {}) {
      const base = typeof input === 'string' ? { url: input } : input;
      this.url = base.url;
      this.method = init.method || base.method || 'GET';
      this.cache = init.cache || base.cache || 'default';
      this.destination = init.destination || base.destination || '';
      this.mode = init.mode || base.mode || 'cors';
      this.headers = init.headers instanceof MockHeaders ? init.headers : new MockHeaders(init.headers || {});
    }
  }

  class MockResponse {
    constructor(body, init = {}) {
      this.body = body;
      this.status = init.status ?? 200;
      this.ok = this.status >= 200 && this.status < 300;
      this.type = init.type || 'basic';
      this.redirected = Boolean(init.redirected);
      this.headers = init.headers instanceof MockHeaders ? init.headers : new MockHeaders(init.headers || {});
    }
    clone() {
      return new MockResponse(this.body, {
        status: this.status,
        type: this.type,
        redirected: this.redirected,
        headers: this.headers,
      });
    }
    static error() { return new MockResponse('', { status: 500 }); }
  }

  vm.runInNewContext(swCode, {
    self: {
      location: { origin: 'https://entertainment-oi.github.io', href: 'https://entertainment-oi.github.io/Made-3D/sw.js' },
      addEventListener: (type, fn) => listeners.set(type, fn),
      skipWaiting: () => { skipWaitingCalled = true; return Promise.resolve(); },
      clients: { claim: () => Promise.resolve() },
    },
    URL,
    Headers: MockHeaders,
    Request: MockRequest,
    Response: MockResponse,
    caches: {
      open: async (name) => {
        const store = getStore(name);
        return {
          put: async (req, res) => { store.set(typeof req === 'string' ? req : req.url, res); },
          match: async (req, opts = {}) => {
            const raw = typeof req === 'string' ? req : req.url;
            if (store.has(raw)) return store.get(raw);
            if (opts.ignoreSearch) {
              const noQuery = raw.split('?')[0];
              if (store.has(noQuery)) return store.get(noQuery);
            }
            return null;
          },
          keys: async () => Array.from(store.keys()).map((url) => ({ url })),
        };
      },
      keys: async () => Array.from(cacheStores.keys()),
      delete: async (name) => { deletedCaches.push(name); cacheStores.delete(name); return true; },
    },
    fetch: async (req) => {
      if (!online) throw new TypeError('Failed to fetch');
      const parsed = new URL(req.url);
      if (parsed.pathname.endsWith('.css')) {
        return new MockResponse('body{}', { status: 200, headers: { 'content-type': 'text/css' } });
      }
      if (parsed.pathname.endsWith('.wasm')) {
        return new MockResponse('wasm', { status: 200, headers: { 'content-type': 'application/wasm' } });
      }
      if (parsed.pathname.endsWith('/') || parsed.pathname.endsWith('.html')) {
        return new MockResponse(`html:${parsed.pathname}`, { status: 200, headers: { 'content-type': 'text/html' } });
      }
      return new MockResponse('js', { status: 200, headers: { 'content-type': 'text/javascript' } });
    },
  });

  // Offline install must not call skipWaiting() and activate must keep previous cache when new cache is empty
  getStore('made3d-studio-static-v18').set('https://entertainment-oi.github.io/Made-3D/index.html', new MockResponse('old', { status: 200, headers: { 'content-type': 'text/html' } }));
  online = false;
  let offlineInstall = Promise.resolve();
  listeners.get('install')({ waitUntil: (p) => { offlineInstall = p; } });
  await offlineInstall;
  assert.equal(skipWaitingCalled, false, 'Offline install must not activate an empty SW');

  let offlineActivate = Promise.resolve();
  listeners.get('activate')({ waitUntil: (p) => { offlineActivate = p; } });
  await offlineActivate;
  assert.equal(deletedCaches.includes('made3d-studio-static-v18'), false, 'Activate must keep previous offline cache if new cache is empty');

  // Online install populates cache and offline subpath navigation falls back to index.html / studio.html
  online = true;
  let onlineInstall = Promise.resolve();
  listeners.get('install')({ waitUntil: (p) => { onlineInstall = p; } });
  await onlineInstall;
  assert.equal(skipWaitingCalled, true, 'Online install should call skipWaiting once assets are cached');

  online = false;
  let rootNoSlashPromise = null;
  listeners.get('fetch')({
    request: new MockRequest('https://entertainment-oi.github.io/Made-3D', { mode: 'navigate' }),
    respondWith: (p) => { rootNoSlashPromise = p; },
  });
  const rootNoSlashRes = await rootNoSlashPromise;
  assert.equal(rootNoSlashRes.body, 'html:/Made-3D/index.html');

  let studioQueryPromise = null;
  listeners.get('fetch')({
    request: new MockRequest('https://entertainment-oi.github.io/Made-3D/studio.html?project=offline-1&utm_source=test', { mode: 'navigate' }),
    respondWith: (p) => { studioQueryPromise = p; },
  });
  const studioQueryRes = await studioQueryPromise;
  assert.equal(studioQueryRes.body, 'html:/Made-3D/studio.html');
});

test('file picker & import guard prevents SW controllerchange reloads and premature input clears across pages', async () => {
  const setupPwaHarness = async ({ pathname = '/Made-3D/index.html', label = 'hub' } = {}) => {
    const swTarget = createEventTarget();
    let reloadCount = 0;
    const env = installBrowserEnv({
      innerWidth: 390,
      innerHeight: 844,
    });
    env.windowObj.location = {
      origin: 'https://entertainment-oi.github.io',
      pathname,
      search: '',
      href: `https://entertainment-oi.github.io${pathname}`,
      reload: () => { reloadCount += 1; },
    };
    const sess = new Map();
    env.windowObj.sessionStorage = {
      getItem: (k) => (sess.has(k) ? sess.get(k) : null),
      setItem: (k, v) => sess.set(k, String(v)),
      removeItem: (k) => sess.delete(k),
    };
    env.documentObj.querySelectorAll = () => [];
    env.documentObj.head = { appendChild: () => {} };
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
        maxTouchPoints: 5,
        onLine: true,
        serviceWorker: {
          controller: { scriptURL: 'https://entertainment-oi.github.io/Made-3D/sw.js' },
          addEventListener: swTarget.addEventListener,
          removeEventListener: swTarget.removeEventListener,
          getRegistrations: async () => [],
          register: async () => ({
            waiting: null,
            installing: null,
            addEventListener: () => {},
            update: async () => {},
          }),
        },
      },
    });

    const pwaMod = await import(`../editor/ui/pwa.js?guard=${label}&t=${Date.now()}`);
    pwaMod.initPWA();
    return { env, swTarget, pwaMod, getReloadCount: () => reloadCount };
  };

  // 1) Hub page: controllerchange must NOT reload while picker or import is active or in grace window
  const hub = await setupPwaHarness({ pathname: '/Made-3D/index.html', label: 'hub' });
  try {
    hub.pwaMod.markFilePickerOpen(60000);
    assert.equal(hub.pwaMod.isFileImportOrPickerActive(), true);
    hub.swTarget.dispatch('controllerchange');
    assert.equal(hub.getReloadCount(), 0, 'Must not reload while OS file picker is open');

    // Focus return converts open picker into return-grace window
    hub.env.windowObj.dispatch('focus');
    assert.equal(hub.pwaMod.isFileImportOrPickerActive(), true);
    hub.swTarget.dispatch('controllerchange');
    assert.equal(hub.getReloadCount(), 0, 'Must not reload during return-grace window before change fires');

    // Active file import stays protected even after grace would start
    hub.pwaMod.setFileImportBusy(true);
    assert.equal(hub.pwaMod.isFileImportOrPickerActive(), true);
    hub.swTarget.dispatch('controllerchange');
    assert.equal(hub.getReloadCount(), 0, 'Must not reload while file import is running');

    // Post-import grace window also suppresses reload; once cleared and online/visible, reload works
    hub.pwaMod.setFileImportBusy(false);
    assert.equal(hub.pwaMod.isFileImportOrPickerActive(), true);
    hub.swTarget.dispatch('controllerchange');
    assert.equal(hub.getReloadCount(), 0, 'Must not reload during post-import grace window');

    hub.env.windowObj.__made3dFileImportGuard.graceUntil = 0;
    assert.equal(hub.pwaMod.isFileImportOrPickerActive(), false);
    hub.swTarget.dispatch('controllerchange');
    assert.equal(hub.getReloadCount(), 1, 'Idle hub page should reload cleanly once picker/import guard expires');
    await new Promise((resolve) => setTimeout(resolve, 10));
  } finally {
    hub.env.restore();
  }

  // 2) Studio page: controllerchange must NEVER reload active 3D editing session
  const studio = await setupPwaHarness({ pathname: '/Made-3D/studio.html', label: 'studio' });
  try {
    studio.swTarget.dispatch('controllerchange');
    assert.equal(studio.getReloadCount(), 0, 'Studio runtime must never auto-reload on controllerchange');
    await new Promise((resolve) => setTimeout(resolve, 10));
  } finally {
    studio.env.restore();
  }

  // 3) Verify source wiring across Hub, Studio, Material, Environment, Settings, and Templates
  const pwaCode = readRoot('editor/ui/pwa.js');
  assert.doesNotMatch(pwaCode, /window\.addEventListener\('pageshow',\s*\(\)\s*=>\s*\{\s*safeUpdate/);

  const projectsCode = readRoot('pages/projects.js');
  assert.match(projectsCode, /markFilePickerOpen\(\);\s*\n\s*ui\.importInput\?\.click\(\)/);
  assert.match(projectsCode, /resyncOnReturn[\s\S]*?isFileImportOrPickerActive\(\)/);
  assert.match(projectsCode, /try\s*\{\s*\n\s*await handleImportFiles\(files\);\s*\n\s*\}\s*finally\s*\{\s*\n\s*if\s*\(input\)\s*input\.value\s*=\s*'';/);

  const popoversCode = readRoot('editor/ui/popovers.js');
  assert.match(popoversCode, /markFilePickerOpen\(\);\s*\n\s*dom\.fileInput\?\.click\(\)/);
  assert.match(popoversCode, /try\s*\{\s*\n\s*await handleModelFiles\(files\);\s*\n\s*\}\s*finally\s*\{\s*\n\s*setFileImportBusy\(false\);\s*\n\s*if\s*\(input\)\s*input\.value\s*=\s*'';/);

  const projectCtrlCode = readRoot('editor/projectController.js');
  assert.match(projectCtrlCode, /document\.visibilityState\s*===\s*'hidden'[\s\S]*?!isFileImportOrPickerActive\(\)/);

  const ioActionsCode = readRoot('editor/ioActions.js');
  assert.match(ioActionsCode, /export async function handleModelFiles[\s\S]*?setFileImportBusy\(true\)[\s\S]*?finally\s*\{\s*\n\s*setFileImportBusy\(false\);/);

  const hubImportCode = readRoot('editor/hub/importExport.js');
  assert.match(hubImportCode, /export async function handleImportFiles[\s\S]*?setFileImportBusy\(true\)[\s\S]*?finally\s*\{[\s\S]*?setFileImportBusy\(false\);/);

  const templatesCode = readRoot('editor/project/serializer/templates.js');
  assert.match(templatesCode, /WEBGL_lose_context/);
});

test('menús horizontales móviles compactos y creación interactiva de textura al pintar', () => {
  const mobileCss = readRoot('styles/mobile-landscape.css');
  assert.match(mobileCss, /html\.is-mobile-landscape-90 #object-editor:not\(\[hidden\]\)\s*\{[\s\S]*?display:\s*grid;[\s\S]*?grid-template-columns:/);
  assert.match(mobileCss, /html\.is-mobile-landscape-90 #obj-parent-row:not\(\[hidden\]\)/);
  assert.match(mobileCss, /@media \(max-height: 540px\) and \(pointer: coarse\) and \(orientation: landscape\)/);
  assert.match(mobileCss, /html\.is-mobile-landscape-90 \.top-popover\.popover-wide\s*\{[\s\S]*?width:\s*min\(440px/);

  const paintCtrl = readRoot('editor/paintController.js');
  assert.doesNotMatch(paintCtrl, /function ensureTargetPaintTexture/);
  assert.match(paintCtrl, /export function openPaintTextureSetupModal/);
  assert.match(paintCtrl, /beforeBeginStroke:\s*\(mesh\)\s*=>\s*\{[\s\S]{0,400}?openPaintTextureSetupModal\(/);
  assert.match(paintCtrl, /packSharedFolderUvAtlas/);

  const dockCss = readRoot('styles/dock-and-popovers.css');
  assert.match(dockCss, /\.top-popover\s*\{[\s\S]*?overflow:\s*clip;/);
  assert.match(dockCss, /#object-editor\s*\{[\s\S]*?overflow:\s*clip;/);

  const objInspJs = readRoot('editor/ui/objectInspector.js');
  assert.match(objInspJs, /export function resetObjectInspectorShellScroll/);
});

test('inline <head> boot scripts never request DOM fullscreen (avoiding Android swipe prompt), clear stale flags, and keep viewport sizing accurate', async () => {
  const pages = ['index.html', 'studio.html', 'settings.html'];

  for (const page of pages) {
    const html = readRoot(page);
    const match = html.match(/<head>[\s\S]*?<script>([\s\S]*?)<\/script>/);
    assert.ok(match, `Missing <head> boot script in ${page}`);
    const scriptCode = match[1];
    assert.equal(scriptCode.includes('requestFullscreen'), false, `${page} <head> must not call requestFullscreen`);

    for (const scenario of ['standalone', 'session', 'preload']) {
      const props = {};
      const classes = new Set();
      const fsCalls = [];
      const sess = new Map(scenario === 'session' ? [['made3d_was_fullscreen', '1']] : []);
      const ls = new Map();
      const listeners = [];
      const winCtx = {
        innerWidth: 390,
        innerHeight: 844,
        screen: { width: 390, height: 844 },
        location: { search: scenario === 'preload' ? '?made3d_preload=1' : '' },
        matchMedia: (q) => ({
          matches:
            q.includes('display-mode: standalone')
              ? scenario === 'standalone'
              : q.includes('pointer: coarse'),
        }),
      };
      const docEl = {
        dataset: {},
        classList: {
          add: (c) => classes.add(c),
          remove: (c) => classes.delete(c),
          contains: (c) => classes.has(c),
        },
        style: {
          setProperty: (k, v) => {
            props[k] = v;
          },
        },
        requestFullscreen: async (opts) => {
          fsCalls.push(opts);
        },
      };
      const docCtx = {
        documentElement: docEl,
        visibilityState: 'visible',
        fullscreenElement: null,
        addEventListener: (type) => listeners.push(type),
      };

      vm.runInNewContext(scriptCode, {
        document: docCtx,
        navigator: {
          userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
          maxTouchPoints: 5,
        },
        window: winCtx,
        localStorage: {
          getItem: (k) => (ls.has(k) ? ls.get(k) : null),
          setItem: (k, v) => ls.set(k, String(v)),
          removeItem: (k) => ls.delete(k),
        },
        sessionStorage: {
          getItem: (k) => (sess.has(k) ? sess.get(k) : null),
          setItem: (k, v) => sess.set(k, String(v)),
          removeItem: (k) => sess.delete(k),
        },
      });

      assert.equal(fsCalls.length, 0, `${page} (${scenario}) must never call requestFullscreen`);
      assert.equal(winCtx.__made3dEarlyFsPromise, undefined);
      assert.equal(sess.has('made3d_was_fullscreen'), false, `${page} (${scenario}) clears stale made3d_was_fullscreen flag`);
      assert.equal(listeners.includes('touchend'), false, `${page} must not hijack touchend for fullscreen`);
      assert.equal(listeners.includes('pointerup'), false, `${page} must not hijack pointerup for fullscreen`);
      assert.equal(props['--app-vh'], '844px');
    }
  }
});

test('settleFullscreenBeforeBoot verifies orientation without forcing fullscreen, and navigateWithPreload keeps session free of fullscreen flags', async () => {
  const env = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 844,
  });
  const styleProps = new Map();
  env.htmlEl.style.setProperty = (k, v) => styleProps.set(k, v);
  env.windowObj.screen = { width: 390, height: 915 };
  let fsRequested = 0;
  env.documentObj.documentElement.requestFullscreen = async () => {
    fsRequested += 1;
  };

  let pageTransitionMod = null;
  try {
    globalThis.sessionStorage.setItem('made3d_was_fullscreen', '1');
    pageTransitionMod = await import(`../editor/ui/pageTransition.js?fs=${Date.now()}`);
    const entered = await pageTransitionMod.settleFullscreenBeforeBoot({ maxWaitMs: 300 });
    assert.equal(entered, false);
    assert.equal(fsRequested, 0, 'settleFullscreenBeforeBoot must not request DOM fullscreen');
    assert.equal(styleProps.get('--app-vh'), '844px', 'Viewport height var reflects actual non-fullscreen viewport cleanly');

    const navPromise = pageTransitionMod.navigateWithPreload('./settings.html', {
      targetKind: 'settings',
      timeoutMs: 200,
    });
    await new Promise((r) => setTimeout(r, 15));
    env.windowObj.dispatch('message', {
      source: env.createdIframes[0].contentWindow,
      data: { type: 'made3d:preload-ready', target: 'settings' },
    });
    await navPromise;
    assert.equal(fsRequested, 0, 'navigateWithPreload must not request DOM fullscreen');
    assert.equal(globalThis.sessionStorage.getItem('made3d_was_fullscreen'), null);
    assert.match(env.windowObj.location.href, /\/settings\.html$/);
  } finally {
    pageTransitionMod?.resetNavigationState?.();
    env.restore();
  }

  for (const pageScript of ['pages/projects.js', 'pages/settings.js', 'pages/app.js']) {
    const code = readRoot(pageScript);
    assert.match(code, /await settleFullscreenBeforeBoot\(\)[\s\S]*finishPageBoot\(/, `${pageScript} must settle orientation before revealing page`);
  }
});

test('CSS and safeArea keep viewport stable during Android bar peeks and pwa.js never binds fullscreen gesture re-entry', async () => {
  for (const cssFile of ['styles/base.css', 'pages/projects.css', 'pages/settings.css']) {
    const css = readRoot(cssFile);
    assert.equal(css.includes('100dvh'), false, `${cssFile} must not use 100dvh to avoid jump on bar peek`);
    assert.match(css, /is-viewport-settling/);
  }

  const pwaCode = readRoot('editor/ui/pwa.js');
  assert.equal(pwaCode.includes('touchend'), false, 'pwa.js must not bind touchend to force fullscreen');
  assert.match(pwaCode, /DISPLAY_MODE_STORAGE_KEY\s*=\s*'made3d_display_mode_v1'/);
  assert.match(pwaCode, /if\s*\(!force\s*&&\s*pref\s*!==\s*'fullscreen'\)/, 'pwa.js must not call requestFullscreen in default normal mode');

  // Simulate viewport peek when fullscreen is externally active: 390x915 -> peek shrinks height to 860 -> keeps locked 915px
  const env = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 915,
  });
  const styleProps = new Map();
  env.htmlEl.style = {
    setProperty: (k, v) => styleProps.set(k, v),
    getPropertyValue: (k) => styleProps.get(k) || '',
    removeProperty: (k) => styleProps.delete(k),
  };
  env.windowObj.screen = { width: 390, height: 915, availWidth: 390, availHeight: 915 };
  env.documentObj.fullscreenElement = env.htmlEl;

  try {
    const safeMod = await import(`../editor/ui/safeArea.js?peek=${Date.now()}`);
    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(styleProps.get('--app-vh'), '915px');
    assert.equal(styleProps.get('--app-vw'), '390px');
    assert.ok(globalThis.sessionStorage.getItem('made3d_fs_vp_v1'));

    env.documentObj.fullscreenElement = null;
    env.windowObj.innerHeight = 860;
    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(styleProps.get('--app-vh'), '915px', 'Transient peek dip keeps locked height when session already saw fullscreen');
    assert.equal(styleProps.get('--app-vw'), '390px');
  } finally {
    env.restore();
  }
});

test('persistent shell keeps top-level host alive across sub-HTML navigation, popstate, and URL sync without triggering fullscreen', async () => {
  const env = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 844,
  });

  const historyCalls = [];
  let historyState = null;
  env.windowObj.history = {
    get state() {
      return historyState;
    },
    pushState(state, _title, url) {
      historyState = state;
      historyCalls.push({ kind: 'push', url: String(url), state });
    },
    replaceState(state, _title, url) {
      historyState = state;
      historyCalls.push({ kind: 'replace', url: String(url), state });
    },
  };

  let fsRequestCount = 0;
  env.documentObj.documentElement.requestFullscreen = async () => {
    fsRequestCount += 1;
  };
  env.documentObj.title = 'Made3D Studio Beta — Proyectos';
  env.documentObj.querySelector = () => null;
  env.documentObj.querySelectorAll = () => [];

  let pageTransitionMod = null;
  try {
    pageTransitionMod = await import(`../editor/ui/pageTransition.js?shellhost=${Date.now()}`);

    let deactivated = 0;
    pageTransitionMod.registerShellDeactivateHandler(() => {
      deactivated += 1;
    });

    const navPromise = pageTransitionMod.navigateWithPreload('./studio.html?project=p1', {
      targetKind: 'studio',
      timeoutMs: 250,
    });
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(env.windowObj.__MADE3D_SHELL_HOST__, true);
    assert.equal(env.htmlEl.classList.contains('is-shell-host'), true);
    assert.equal(deactivated, 1);
    assert.equal(fsRequestCount, 0, 'Shell host navigation must never call requestFullscreen');

    const frame1 = env.createdIframes[env.createdIframes.length - 1];
    assert.ok(frame1 && frame1.id === 'm3d-shell-frame');
    assert.match(frame1.src, /\/studio\.html\?project=p1$/);

    env.windowObj.dispatch('message', {
      origin: 'https://made3d.local',
      source: frame1.contentWindow,
      data: {
        type: 'made3d:shell-ready',
        title: 'Made3D Studio Beta',
        url: frame1.src,
      },
    });
    await navPromise;

    assert.equal(env.windowObj.location.href, 'https://made3d.local/index.html');
    assert.equal(env.documentObj.title, 'Made3D Studio Beta');
    assert.ok(historyCalls.some((c) => c.kind === 'push' && c.url.endsWith('/studio.html?project=p1')));
    assert.equal(env.loaderEl.classList.contains('is-leaving'), true);
    await new Promise((r) => setTimeout(r, 210));
    assert.equal(env.loaderEl.hidden, true);

    env.windowObj.dispatch('message', {
      origin: 'https://made3d.local',
      source: frame1.contentWindow,
      data: {
        type: 'made3d:shell-url-sync',
        url: 'https://made3d.local/studio.html?project=p1-saved',
      },
    });
    assert.ok(historyCalls.some((c) => c.kind === 'replace' && c.url.endsWith('/studio.html?project=p1-saved')));

    env.windowObj.dispatch('message', {
      origin: 'https://made3d.local',
      source: frame1.contentWindow,
      data: {
        type: 'made3d:shell-navigate',
        url: 'https://made3d.local/settings.html',
        targetKind: 'settings',
        timeoutMs: 250,
      },
    });
    await Promise.resolve();
    await Promise.resolve();

    const frame2 = env.createdIframes[env.createdIframes.length - 1];
    assert.ok(frame2 && frame2 !== frame1);
    assert.match(frame2.src, /\/settings\.html$/);
    env.windowObj.dispatch('message', {
      origin: 'https://made3d.local',
      source: frame2.contentWindow,
      data: { type: 'made3d:shell-ready', title: 'Made3D Studio Beta — Configuración' },
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(env.documentObj.title, 'Made3D Studio Beta — Configuración');

    env.windowObj.dispatch('popstate', {
      state: { made3dShellUrl: 'https://made3d.local/index.html' },
    });
    await Promise.resolve();
    await Promise.resolve();
    const frame3 = env.createdIframes[env.createdIframes.length - 1];
    assert.ok(frame3 && frame3 !== frame2);
    assert.match(frame3.src, /\/index\.html$/);
    env.windowObj.dispatch('message', {
      origin: 'https://made3d.local',
      source: frame3.contentWindow,
      data: { type: 'made3d:shell-ready', title: 'Made3D Studio Beta — Proyectos' },
    });
    await new Promise((r) => setTimeout(r, 15));
  } finally {
    pageTransitionMod?.resetNavigationState?.();
    env.restore();
  }
});

test('shell child safeArea, landscape disable(), and fresh pages avoid fullscreen calls and false-stretch', async () => {
  const env = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 844,
    initialStorage: { made3d_mobile_landscape_90: '1' },
  });
  const styleMap = new Map();
  env.htmlEl.style = {
    setProperty: (k, v) => styleMap.set(k, v),
    getPropertyValue: (k) => styleMap.get(k) || '',
    removeProperty: (k) => styleMap.delete(k),
  };

  globalThis.sessionStorage.setItem(
    'made3d_fs_vp_v1',
    JSON.stringify({ portrait: { width: 390, height: 915 } })
  );

  let hostFsCalls = 0;
  let exitFsCalls = 0;
  const hostDoc = {
    fullscreenElement: null,
    fullscreenEnabled: true,
    documentElement: {
      requestFullscreen: async () => {
        hostFsCalls += 1;
        hostDoc.fullscreenElement = hostDoc.documentElement;
      },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  env.documentObj.exitFullscreen = async () => {
    exitFsCalls += 1;
  };
  env.windowObj.parent = {
    __MADE3D_SHELL_HOST__: true,
    document: hostDoc,
  };

  try {
    const safeMod = await import(`../editor/ui/safeArea.js?child=${Date.now()}`);
    const pwaMod = await import(`../editor/ui/pwa.js?child=${Date.now()}`);
    const landscapeMod = await import(`../editor/ui/mobileLandscape.js?child=${Date.now()}`);

    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(styleMap.get('--app-vw'), '390px');
    assert.equal(styleMap.get('--app-vh'), '844px');

    const entered = await pwaMod.requestImmersiveFullscreen();
    assert.equal(entered, true);
    assert.equal(hostFsCalls, 1, 'requestImmersiveFullscreen enters host fullscreen by default when preference is fullscreen');

    const ctrl = landscapeMod.createMobileLandscapeController();
    assert.equal(ctrl.isEnabled(), false);
    assert.equal(ctrl.getDeviceState().isCssRotated, false);
    assert.equal(styleMap.get('--app-vw'), '390px');
    assert.equal(styleMap.get('--app-vh'), '844px');
    assert.equal(exitFsCalls, 0);

    for (const cssFile of ['styles/base.css', 'pages/projects.css', 'pages/settings.css']) {
      const css = readRoot(cssFile);
      assert.match(css, /html\.is-shell-host/);
      assert.match(css, /#m3d-shell-frame/);
    }
  } finally {
    env.restore();
  }
});

test('installed PWA display-mode detection, cutouts, and safeArea snapping work without calling DOM requestFullscreen', async () => {
  const { getVisibleViewportSize } = await import(`../made3d.module.js?pwafs=${Date.now()}`);

  const env = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 915,
  });
  env.windowObj.screen = { width: 390, height: 915, availWidth: 390, availHeight: 840 };
  env.windowObj.visualViewport = { width: 390, height: 920, scale: 1 };
  env.windowObj.matchMedia = (q) => ({
    matches: q.includes('display-mode: fullscreen') || q.includes('pointer: coarse'),
    addEventListener: () => {},
    removeEventListener: () => {},
  });

  try {
    env.windowObj.innerHeight = 920;
    const fsVis = getVisibleViewportSize(env.windowObj, env.documentObj);
    assert.equal(fsVis.height, 915);

    env.windowObj.matchMedia = (q) => ({ matches: q.includes('pointer: coarse') });
    env.windowObj.parent = {
      __MADE3D_SHELL_HOST__: true,
      document: { fullscreenElement: {} },
    };
    const childVis = getVisibleViewportSize(env.windowObj, env.documentObj);
    assert.equal(childVis.height, 915);
  } finally {
    env.restore();
  }

  const fsEnv = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 875,
  });
  fsEnv.windowObj.screen = { width: 390, height: 915, availWidth: 390, availHeight: 840 };
  let domFsCalls = 0;
  fsEnv.documentObj.documentElement.requestFullscreen = async () => {
    domFsCalls += 1;
  };
  fsEnv.windowObj.matchMedia = (q) => ({
    matches: q.includes('display-mode: fullscreen') || q.includes('pointer: coarse'),
    addEventListener: () => {},
    removeEventListener: () => {},
  });

  try {
    const pwaMod = await import(`../editor/ui/pwa.js?nativefs=${Date.now()}`);
    assert.equal(pwaMod.readDisplayModePreference(), 'fullscreen');
    assert.equal(pwaMod.isNativeDisplayFullscreen(fsEnv.windowObj), true);
    const ok = await pwaMod.requestImmersiveFullscreen();
    assert.equal(ok, true);
    assert.equal(domFsCalls, 0);

    // Explicit normal preference must never call DOM requestFullscreen
    await pwaMod.applyDisplayModePreference('normal', { fromUserClick: false });
    assert.equal(pwaMod.readDisplayModePreference(), 'normal');
    fsEnv.windowObj.innerHeight = 810;
    fsEnv.windowObj.screen = { width: 390, height: 915, availWidth: 390, availHeight: 840 };
    assert.equal(pwaMod.isNativeDisplayFullscreen(fsEnv.windowObj), false);
    const notFs = await pwaMod.requestImmersiveFullscreen();
    assert.equal(notFs, false);
    assert.equal(domFsCalls, 0, 'Must never call DOM requestFullscreen when preference is normal');

    // User explicitly opts into Pantalla completa via Preferences
    let exitFsCalls = 0;
    fsEnv.documentObj.documentElement.requestFullscreen = async () => {
      domFsCalls += 1;
      fsEnv.documentObj.fullscreenElement = fsEnv.htmlEl;
    };
    fsEnv.documentObj.exitFullscreen = async () => {
      exitFsCalls += 1;
      fsEnv.documentObj.fullscreenElement = null;
    };
    const fsRes = await pwaMod.applyDisplayModePreference('fullscreen', { fromUserClick: true });
    assert.equal(fsRes.mode, 'fullscreen');
    assert.equal(fsRes.active, true);
    assert.equal(domFsCalls, 1);
    assert.equal(pwaMod.readDisplayModePreference(), 'fullscreen');

    // Switching back to Normal exits fullscreen and persists 'normal'
    const normRes = await pwaMod.applyDisplayModePreference('normal', { fromUserClick: true });
    assert.equal(normRes.mode, 'normal');
    assert.equal(normRes.active, false);
    assert.equal(exitFsCalls, 1);
    assert.equal(pwaMod.readDisplayModePreference(), 'normal');
  } finally {
    fsEnv.restore();
  }

  for (const page of ['index.html', 'studio.html', 'settings.html']) {
    const html = readRoot(page);
    const match = html.match(/<head>[\s\S]*?<script>([\s\S]*?)<\/script>/);
    assert.ok(match, `Missing <head> boot script in ${page}`);
    const scriptCode = match[1];

    const props = {};
    const fsCalls = [];
    const ls = new Map([
      ['made3d_pwa_fs_vp_v1', JSON.stringify({ portrait: { width: 390, height: 915 } })],
    ]);
    vm.runInNewContext(scriptCode, {
      document: {
        documentElement: {
          dataset: {},
          classList: createMockClassList(),
          style: { setProperty: (k, v) => { props[k] = v; } },
          requestFullscreen: async () => { fsCalls.push(true); },
        },
        addEventListener: () => {},
      },
      navigator: {
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
        maxTouchPoints: 5,
      },
      window: {
        innerWidth: 390,
        innerHeight: 860,
        screen: { width: 390, height: 915, availWidth: 390, availHeight: 840 },
        location: { search: '' },
        matchMedia: (q) => ({ matches: q.includes('display-mode: fullscreen') || q.includes('pointer: coarse') }),
      },
      localStorage: {
        getItem: (k) => (ls.has(k) ? ls.get(k) : null),
        setItem: (k, v) => ls.set(k, String(v)),
        removeItem: (k) => ls.delete(k),
      },
      sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    });

    assert.equal(fsCalls.length, 0);
    assert.equal(props['--app-vh'], '915px');
  }

  const saEnv = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 844,
  });
  const saProps = new Map();
  saEnv.htmlEl.style = {
    setProperty: (k, v) => saProps.set(k, v),
    getPropertyValue: (k) => saProps.get(k) || '',
    removeProperty: (k) => saProps.delete(k),
  };
  saEnv.windowObj.screen = { width: 390, height: 915, availWidth: 390, availHeight: 844 };
  saEnv.windowObj.matchMedia = (q) => ({
    matches: q.includes('display-mode: standalone') || q.includes('pointer: coarse'),
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  globalThis.localStorage.setItem(
    'made3d_pwa_fs_vp_v1',
    JSON.stringify({ portrait: { width: 390, height: 915 } })
  );

  try {
    const safeMod = await import(`../editor/ui/safeArea.js?pwasnap=${Date.now()}`);
    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(saProps.get('--app-vh'), '844px');

    saEnv.documentObj.fullscreenElement = saEnv.htmlEl;
    saEnv.windowObj.innerHeight = 860;
    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(saProps.get('--app-vh'), '915px');
    const savedLocal = JSON.parse(globalThis.localStorage.getItem('made3d_pwa_fs_vp_v1') || '{}');
    assert.equal(savedLocal.portrait?.height, 915);
  } finally {
    saEnv.restore();
  }
});

test('modo horizontal 90° en pantalla completa no infla --app-vw con caché bloqueada ni excede el viewport fixed real', async () => {
  for (const page of ['index.html', 'studio.html', 'settings.html']) {
    const html = readRoot(page);
    const match = html.match(/<head>[\s\S]*?<script>([\s\S]*?)<\/script>/);
    assert.ok(match, `Missing <head> boot script in ${page}`);
    const scriptCode = match[1];

    const props = {};
    const classList = createMockClassList();
    const ls = new Map([
      ['made3d_mobile_landscape_90', '1'],
      ['made3d_pwa_fs_vp_v1', JSON.stringify({ portrait: { width: 390, height: 915 } })],
    ]);
    vm.runInNewContext(scriptCode, {
      document: {
        documentElement: {
          dataset: {},
          classList,
          style: { setProperty: (k, v) => { props[k] = v; } },
        },
        addEventListener: () => {},
      },
      navigator: {
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
        maxTouchPoints: 5,
      },
      window: {
        innerWidth: 390,
        innerHeight: 860,
        screen: { width: 390, height: 915, availWidth: 390, availHeight: 840 },
        location: { search: '' },
        matchMedia: (q) => ({ matches: q.includes('display-mode: fullscreen') || q.includes('pointer: coarse') }),
      },
      localStorage: {
        getItem: (k) => (ls.has(k) ? ls.get(k) : null),
        setItem: (k, v) => ls.set(k, String(v)),
        removeItem: (k) => ls.delete(k),
      },
      sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    });

    assert.equal(classList.contains('is-mobile-landscape-90'), false, `${page} must not activate CSS 90° rotation`);
    assert.equal(props['--app-vw'], '390px', `${page} must keep --app-vw matched to visible width`);
    assert.equal(props['--app-vh'], '915px', `${page} preserves locked fullscreen portrait height in native mode`);
  }

  const env = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 860,
  });
  const props = new Map();
  env.htmlEl.style = {
    setProperty: (k, v) => props.set(k, v),
    getPropertyValue: (k) => props.get(k) || '',
    removeProperty: (k) => props.delete(k),
  };
  env.windowObj.screen = { width: 390, height: 915, availWidth: 390, availHeight: 844 };
  env.windowObj.matchMedia = (q) => ({
    matches: q.includes('display-mode: fullscreen') || q.includes('pointer: coarse'),
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  env.documentObj.fullscreenElement = env.htmlEl;
  globalThis.localStorage.setItem(
    'made3d_pwa_fs_vp_v1',
    JSON.stringify({ portrait: { width: 390, height: 915 } })
  );

  let fixedRect = { width: 390, height: 842 };
  env.documentObj.body = {
    appendChild: (node) => {
      node.ownerDocument = env.documentObj;
      node.isConnected = true;
      node.getBoundingClientRect = () => fixedRect;
      return node;
    },
  };
  const prevCreateEl = env.documentObj.createElement;
  env.documentObj.createElement = (tag) => {
    const el = prevCreateEl ? prevCreateEl(tag) : { tagName: String(tag).toUpperCase(), style: {} };
    if (!el.style) el.style = {};
    el.setAttribute = () => {};
    el.getBoundingClientRect = () => fixedRect;
    return el;
  };

  try {
    const safeMod = await import(`../editor/ui/safeArea.js?horizclamp=${Date.now()}`);
    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(props.get('--app-vw'), '390px');
    assert.equal(props.get('--app-vh'), '915px');

    // Stale innerHeight changes do not break native fullscreen sizing
    env.windowObj.innerHeight = 915;
    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(props.get('--app-vh'), '915px');

    // In-memory fullscreen viewport lock keeps height stable during transient bar peeks
    fixedRect = { width: 390, height: 860 };
    env.windowObj.innerHeight = 860;
    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(props.get('--app-vh'), '915px');
  } finally {
    env.restore();
  }
});

test('initPWA no muestra indicador de modo sin conexión al iniciar o pasar a offline', async () => {
  const env = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 844,
  });
  const appended = [];
  env.documentObj.body = {
    appendChild: (node) => {
      appended.push(node);
      return node;
    },
  };
  env.documentObj.head = { appendChild: () => {} };
  env.documentObj.querySelectorAll = () => [];
  env.windowObj.location = {
    origin: 'https://entertainment-oi.github.io',
    pathname: '/Made-3D/studio.html',
    search: '',
    href: 'https://entertainment-oi.github.io/Made-3D/studio.html',
  };
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
      maxTouchPoints: 5,
      onLine: false,
    },
  });

  try {
    const pwaMod = await import(`../editor/ui/pwa.js?no-offline-pill=${Date.now()}`);
    pwaMod.initPWA();
    env.windowObj.dispatch('offline');
    pwaMod.initPWA();

    const hasOfflineBanner = appended.some(
      (n) =>
        n?.id === 'pwa-offline-indicator' ||
        String(n?.className || '').includes('pwa-offline-pill') ||
        String(n?.innerHTML || '').includes('Modo sin conexión')
    );
    assert.equal(hasOfflineBanner, false, 'No debe mostrarse ningún aviso persistente de modo sin conexión');
  } finally {
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
    else delete globalThis.navigator;
    env.restore();
  }
});

test('normal portrait browser mode clears stale cached fullscreen top safe-area insets in boot scripts and safeArea.js', async () => {
  const savedInsets = JSON.stringify({
    portrait: { top: 44, right: 0, bottom: 24, left: 0 },
    landscape: { top: 0, right: 36, bottom: 22, left: 36 },
  });

  for (const page of ['index.html', 'studio.html', 'settings.html']) {
    const html = readRoot(page);
    const match = html.match(/<head>[\s\S]*?<script>([\s\S]*?)<\/script>/);
    assert.ok(match, `Missing <head> boot script in ${page}`);
    const props = {};
    const classes = new Set();
    const storageMap = new Map([
      ['made3d_display_mode_v1', 'normal'],
      ['made3d_safe_area_insets_v1', savedInsets],
      ['made3d_screen_corners_v1', 'rounded'],
    ]);
    vm.runInNewContext(match[1], {
      document: {
        documentElement: {
          dataset: {},
          classList: {
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c),
            contains: (c) => classes.has(c),
          },
          style: {
            setProperty: (k, v) => {
              props[k] = v;
            },
          },
        },
      },
      navigator: {
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
        maxTouchPoints: 5,
      },
      window: {
        innerWidth: 390,
        innerHeight: 844,
        screen: { width: 390, height: 844 },
        location: { search: '' },
        matchMedia: (q) => ({ matches: q.includes('pointer: coarse') }),
      },
      localStorage: {
        getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: (k) => storageMap.delete(k),
      },
    });

    assert.equal(classes.has('is-display-fullscreen'), false, `${page} normal mode should not set is-display-fullscreen`);
    assert.equal(props['--safe-env-top'], undefined, `${page} normal mode must not inject stale cached top inset`);
  }

  const env = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 844,
    initialStorage: {
      made3d_display_mode_v1: 'normal',
      made3d_safe_area_insets_v1: savedInsets,
    },
  });
  const styleMap = new Map([['--safe-env-top', 'max(env(safe-area-inset-top, 0px), 44px)']]);
  env.htmlEl.style = {
    setProperty: (k, v) => styleMap.set(k, v),
    getPropertyValue: (k) => styleMap.get(k) || '',
    removeProperty: (k) => styleMap.delete(k),
  };
  env.windowObj.getComputedStyle = () => ({
    paddingTop: '0px',
    paddingRight: '0px',
    paddingBottom: '0px',
    paddingLeft: '0px',
  });

  try {
    const safeMod = await import(`../editor/ui/safeArea.js?normalmode=${Date.now()}`);
    const res = safeMod.syncSafeAreaInsets();
    assert.equal(res.insets.top, 0);
    assert.equal(styleMap.has('--safe-env-top'), false);
    assert.equal(env.htmlEl.classList.contains('is-display-fullscreen'), false);
  } finally {
    env.restore();
  }
});

test('mobile landscape rotation locks immediately on first tap and recovers cleanly after screenshot/blur', async () => {
  const appCode = readRoot('pages/app.js');
  assert.match(appCode, /initNativeLandscapeGuard\(\)/, 'pages/app.js must bind initNativeLandscapeGuard');
  assert.match(appCode, /scheduleSettledResize\(\)/, 'pages/app.js must use scheduleSettledResize on return/orientation changes');

  const env = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 844,
    initialStorage: {
      made3d_mobile_landscape_90: '1',
      made3d_display_mode_v1: 'fullscreen',
    },
  });

  const lockCalls = [];
  let fsRequests = 0;
  env.windowObj.screen = {
    width: 390,
    height: 844,
    orientation: {
      type: 'portrait-primary',
      lock: async (mode) => {
        lockCalls.push(mode);
      },
      unlock: () => {},
    },
  };
  env.documentObj.documentElement.requestFullscreen = async () => {
    fsRequests += 1;
    env.documentObj.fullscreenElement = env.documentObj.documentElement;
  };
  env.documentObj.querySelectorAll = () => [];

  try {
    const pwaMod = await import(`../editor/ui/pwa.js?taplock=${Date.now()}`);
    assert.equal(pwaMod && typeof pwaMod.initPWA === 'function', true);
    pwaMod.initPWA();
    const initialLocks = lockCalls.length;

    env.documentObj.fullscreenElement = env.documentObj.documentElement;
    env.documentObj.dispatch('pointerup', { target: env.documentObj.documentElement });
    assert.ok(lockCalls.length > initialLocks, 'First tap (pointerup) while still portrait must call orientation.lock("landscape")');

    const beforeBlurLocks = lockCalls.length;
    const beforeBlurFs = fsRequests;
    env.windowObj.dispatch('blur');
    env.documentObj.fullscreenElement = null;
    env.documentObj.dispatch('fullscreenchange');
    env.windowObj.dispatch('focus');
    assert.ok(lockCalls.length > beforeBlurLocks, 'Window resume after screenshot/blur must re-lock landscape');
    assert.ok(fsRequests > beforeBlurFs, 'Window resume after OS fullscreen drop must request fullscreen back');
  } finally {
    env.restore();
  }
});

test('initKeyboardSuggestionGuard disables native mobile predictive suggestions on forms, static fields, and dynamic inputs', async () => {
  for (const file of ['index.html', 'studio.html', 'settings.html', 'editor/ui/templates/paintModeTemplate.js', 'editor/ui/templates/shaderEditorTemplate.js', 'editor/ui/templates/saveMyThingModalTemplate.js']) {
    const content = readRoot(file);
    assert.match(content, /writingsuggestions="false"/, `${file} must set writingsuggestions="false" on text inputs`);
    assert.match(content, /autocomplete="off"/, `${file} must set autocomplete="off" on text inputs`);
  }

  const env = installBrowserEnv({ innerWidth: 390, innerHeight: 844 });
  const makeEl = (tagName, type = '') => {
    const attrs = new Map();
    if (type) attrs.set('type', type);
    return {
      nodeType: 1,
      tagName,
      type,
      attrs,
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    };
  };
  const textInput = makeEl('INPUT', 'text');
  const textArea = makeEl('TEXTAREA');
  const rangeInput = makeEl('INPUT', 'range');
  const formEl = makeEl('FORM');
  env.documentObj.querySelectorAll = () => [textInput, textArea, rangeInput, formEl];

  try {
    const zoomMod = await import(`../editor/ui/zoomGuard.js?kbd=${Date.now()}`);
    const cleanup = zoomMod.initKeyboardSuggestionGuard(env.documentObj, env.windowObj);
    for (const el of [textInput, textArea]) {
      assert.equal(el.attrs.get('autocomplete'), 'off');
      assert.equal(el.attrs.get('autocorrect'), 'off');
      assert.equal(el.attrs.get('autocapitalize'), 'off');
      assert.equal(el.attrs.get('spellcheck'), 'false');
      assert.equal(el.attrs.get('writingsuggestions'), 'false');
    }
    assert.equal(rangeInput.attrs.has('autocomplete'), false);
    assert.equal(formEl.attrs.get('autocomplete'), 'off');

    const dynamicSearch = makeEl('INPUT', 'search');
    env.documentObj.dispatch('focusin', { target: dynamicSearch });
    assert.equal(dynamicSearch.attrs.get('writingsuggestions'), 'false');
    assert.equal(dynamicSearch.attrs.get('autocomplete'), 'off');
    cleanup();
  } finally {
    env.restore();
  }
});

test('landscape topbar removes extra top inset spacing and safeArea avoids downward vertical stretch after fullscreen drop', async () => {
  const baseCss = readRoot('styles/base.css');
  const landscapeCss = readRoot('styles/mobile-landscape.css');
  assert.match(
    baseCss,
    /@media\s*\(max-height:\s*540px\)\s*and\s*\(pointer:\s*coarse\)\s*and\s*\(orientation:\s*landscape\)[\s\S]*--safe-bar-top:\s*env\(safe-area-inset-top,\s*0px\)/
  );
  assert.match(
    landscapeCss,
    /@media\s*\(max-height:\s*540px\)\s*and\s*\(pointer:\s*coarse\)\s*and\s*\(orientation:\s*landscape\)[\s\S]*--topbar-h:\s*34px/
  );

  const env = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 915,
    initialStorage: {
      made3d_display_mode_v1: 'fullscreen',
      made3d_safe_area_insets_v1: JSON.stringify({
        portrait: { top: 24, right: 0, bottom: 18, left: 0 },
        landscape: { top: 28, right: 24, bottom: 0, left: 24 },
      }),
    },
  });
  const props = new Map();
  env.htmlEl.style = {
    setProperty: (k, v) => props.set(k, v),
    getPropertyValue: (k) => props.get(k) || '',
    removeProperty: (k) => props.delete(k),
  };
  env.windowObj.screen = { width: 390, height: 915, availWidth: 390, availHeight: 915 };
  env.documentObj.fullscreenElement = env.htmlEl;
  env.windowObj.getComputedStyle = () => ({
    paddingTop: '0px',
    paddingRight: '24px',
    paddingBottom: '0px',
    paddingLeft: '24px',
  });

  try {
    const safeMod = await import(`../editor/ui/safeArea.js?screenshot=${Date.now()}`);
    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(props.get('--app-vh'), '915px');

    env.documentObj.fullscreenElement = null;
    env.windowObj.innerHeight = 780;
    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(props.get('--app-vh'), '780px', 'Large non-fullscreen viewport change (>72px) must use actual height so UI does not stretch off-screen');

    env.windowObj.innerWidth = 844;
    env.windowObj.innerHeight = 390;
    env.windowObj.screen = { width: 844, height: 390 };
    const landscapeRes = safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(landscapeRes.bucket, 'landscape');
    assert.equal(landscapeRes.insets.top, 0);
    assert.equal(landscapeRes.insets.left, 24);
  } finally {
    env.restore();
  }
});

test('first tap and landscape/fullscreen sessions suppress mid-session SW reloads, and portrait uses vertical layout without downward stretch', async () => {
  // 1) Once user taps or locks landscape on hub/settings, waiting/installing SW must NOT skipWaiting or reload mid-session
  const swTarget = createEventTarget();
  let reloadCount = 0;
  let waitingMessages = 0;
  const env = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 844,
    initialStorage: {
      made3d_mobile_landscape_90: '1',
      made3d_display_mode_v1: 'fullscreen',
    },
  });
  env.windowObj.location = {
    origin: 'https://entertainment-oi.github.io',
    pathname: '/Made-3D/index.html',
    search: '',
    href: 'https://entertainment-oi.github.io/Made-3D/index.html',
    reload: () => { reloadCount += 1; },
  };
  env.documentObj.querySelectorAll = () => [];
  env.documentObj.head = { appendChild: () => {} };
  const fakeReg = {
    waiting: { postMessage: () => { waitingMessages += 1; } },
    installing: null,
    addEventListener: () => {},
    update: async () => {},
  };
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36',
      maxTouchPoints: 5,
      onLine: true,
      serviceWorker: {
        controller: { scriptURL: 'https://entertainment-oi.github.io/Made-3D/sw.js' },
        addEventListener: swTarget.addEventListener,
        removeEventListener: swTarget.removeEventListener,
        getRegistrations: async () => [],
        register: async () => fakeReg,
      },
    },
  });

  try {
    const pwaMod = await import(`../editor/ui/pwa.js?tapreload=${Date.now()}`);
    pwaMod.initPWA();
    // Simulate user first tap before background SW finishes registering/skipping waiting
    env.documentObj.dispatch('pointerdown', { target: env.documentObj.documentElement });
    env.documentObj.dispatch('pointerup', { target: env.documentObj.documentElement });
    await new Promise((r) => setTimeout(r, 15));

    swTarget.dispatch('controllerchange');
    assert.equal(waitingMessages, 0, 'Must not send SKIP_WAITING after user already interacted');
    assert.equal(reloadCount, 0, 'Must not trigger window.location.reload() mid-session after user tap');
  } finally {
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
    else delete globalThis.navigator;
    env.restore();
  }

  // 2) While waiting in portrait before tapping (even with landscape pref ON), Studio uses vertical layout and safeArea stays within visible portrait height
  const portEnv = installBrowserEnv({
    innerWidth: 390,
    innerHeight: 840,
    initialStorage: {
      made3d_mobile_landscape_90: '1',
      made3d_display_mode_v1: 'fullscreen',
      made3d_pwa_fs_vp_v1: JSON.stringify({ portrait: { width: 390, height: 915 } }),
    },
  });
  const portProps = new Map();
  portEnv.htmlEl.style = {
    setProperty: (k, v) => portProps.set(k, v),
    getPropertyValue: (k) => portProps.get(k) || '',
    removeProperty: (k) => portProps.delete(k),
  };
  portEnv.windowObj.screen = { width: 390, height: 915, availWidth: 390, availHeight: 840 };
  portEnv.windowObj.matchMedia = (q) => ({
    matches: q.includes('display-mode: fullscreen') || q.includes('pointer: coarse'),
    addEventListener: () => {},
    removeEventListener: () => {},
  });

  try {
    const layoutMod = await import(`../editor/ui/layoutConfig.js?portmode=${Date.now()}`);
    assert.equal(layoutMod.getEffectiveStudioLayoutMode(), 'vertical', 'Portrait phone uses vertical Studio layout even when horizontal pref is stored');

    const safeMod = await import(`../editor/ui/safeArea.js?snapback=${Date.now()}`);
    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(portProps.get('--app-vh'), '840px', 'Non-fullscreen portrait boot with visible system bars must not stretch down to 915px');

    // Enter fullscreen + rotate to landscape -> snap back to non-fullscreen portrait (screenshot/OS drop)
    portEnv.documentObj.fullscreenElement = portEnv.htmlEl;
    portEnv.windowObj.innerWidth = 915;
    portEnv.windowObj.innerHeight = 390;
    portEnv.windowObj.screen = { width: 915, height: 390, availWidth: 915, availHeight: 390 };
    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(layoutMod.getEffectiveStudioLayoutMode(), 'horizontal');

    portEnv.documentObj.fullscreenElement = null;
    portEnv.windowObj.innerWidth = 390;
    portEnv.windowObj.innerHeight = 840;
    portEnv.windowObj.screen = { width: 390, height: 915, availWidth: 390, availHeight: 840 };
    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(portProps.get('--app-vh'), '840px', 'Snap-back from landscape to portrait must use live visible height with zero downward stretch');
    assert.equal(layoutMod.getEffectiveStudioLayoutMode(), 'vertical', 'Snap-back to portrait immediately reverts Studio layout to vertical');
  } finally {
    portEnv.restore();
  }
});

test('PWA projects hub boot stays decoupled from 3D serializer, denylists query HTML routes, and recovers cleanly from storage/rAF/SW stalls', async () => {
  // 1) vite.config.js navigateFallbackDenylist must exclude studio.html?project=... and settings.html?section=...
  const viteCfg = readRoot('vite.config.js');
  assert.match(viteCfg, /\(\?:studio\|settings\)\\\.html\(\?:\$\|\[\?#\]\)/);
  const queryHtmlDenylist = /(?:^|\/)(?:studio|settings)\.html(?:$|[?#])/i;
  assert.equal(queryHtmlDenylist.test('/Made-3D/studio.html?project=abc'), true);
  assert.equal(queryHtmlDenylist.test('/settings.html?section=tema#top'), true);
  assert.equal(queryHtmlDenylist.test('/Made-3D/index.html'), false);

  // 2) Hub modals & importExport load projectSerializer dynamically instead of pulling heavy WebGL/WebGPU/WASM into initial boot
  for (const hubFile of ['editor/hub/modals.js', 'editor/hub/importExport.js']) {
    const src = readRoot(hubFile);
    assert.equal(/^\s*import\s+[\s\S]*from\s+['"]\.\.\/projectSerializer\.js['"]/m.test(src), false, `${hubFile} must not statically import projectSerializer.js`);
    assert.match(src, /import\(\s*['"]\.\.\/projectSerializer\.js['"]\s*\)/, `${hubFile} should dynamically import projectSerializer.js`);
  }

  // 3) index.html has boot watchdog + recovery actions and pages/projects.js has rAF/setTimeout fallback
  const indexHtml = readRoot('index.html');
  assert.match(indexHtml, /__made3dBootWatchdogTimer/);
  assert.match(indexHtml, /dismissBootLoader/);
  const projectsJs = readRoot('pages/projects.js');
  assert.match(projectsJs, /refreshRace/);
  assert.match(projectsJs, /bootFallbackTimer\s*=\s*setTimeout\(completeBoot,\s*140\)/);

  // 4) projectStorage & deviceStorage include timeout/onblocked guards so hung IDB never freezes "Cargando proyectos..."
  for (const storageFile of ['editor/projectStorage.js', 'editor/deviceStorage.js']) {
    const src = readRoot(storageFile);
    assert.match(src, /req\.onblocked\s*=/, `${storageFile} must guard IndexedDB onblocked`);
    assert.match(src, /onversionchange/, `${storageFile} must handle IndexedDB versionchange`);
    assert.match(src, /setTimeout\(/, `${storageFile} must bound IndexedDB open/tx waits with timeouts`);
  }

  // 5) sw.js falls back to cached response when fetch rejects or upstream returns HTTP 503
  const swCode = readRoot('sw.js');
  const fetchListeners = [];
  const memCache = new Map();
  const fakeCache = {
    async put(req, res) {
      const key = typeof req === 'string' ? req : req.url;
      memCache.set(key, res);
    },
    async match(req, opts) {
      const key = typeof req === 'string' ? req : req.url;
      if (memCache.has(key)) return memCache.get(key);
      if (opts?.ignoreSearch) {
        const clean = key.split('?')[0];
        for (const [k, v] of memCache.entries()) {
          if (k.split('?')[0] === clean) return v;
        }
      }
      return undefined;
    },
    async keys() {
      return [...memCache.keys()];
    },
  };
  await fakeCache.put(
    'https://entertainment-oi.github.io/Made-3D/index.html',
    new Response('<!doctype html><title>Made3D</title>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  );

  let mode = '503';
  const swCtx = {
    self: {
      location: { origin: 'https://entertainment-oi.github.io', href: 'https://entertainment-oi.github.io/Made-3D/sw.js' },
      addEventListener(type, fn) {
        if (type === 'fetch') fetchListeners.push(fn);
      },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
    caches: {
      open: async () => fakeCache,
      keys: async () => [],
      delete: async () => true,
    },
    fetch: async () => {
      if (mode === 'reject') throw new Error('network down');
      return new Response('Service Unavailable', {
        status: 503,
        headers: { 'content-type': 'text/html' },
      });
    },
    URL,
    Headers,
    Request,
    Response,
    AbortController,
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(swCode, swCtx);
  assert.equal(fetchListeners.length, 1);

  const navReq = new Request('https://entertainment-oi.github.io/Made-3D/');
  Object.defineProperty(navReq, 'mode', { value: 'navigate' });

  let responded = null;
  await fetchListeners[0]({
    request: navReq,
    respondWith(p) {
      responded = p;
    },
  });
  const res503Fallback = await responded;
  assert.equal(res503Fallback.status, 200, 'sw.js must serve cached HTML instead of HTTP 503');

  mode = 'reject';
  responded = null;
  await fetchListeners[0]({
    request: navReq,
    respondWith(p) {
      responded = p;
    },
  });
  const resOfflineFallback = await responded;
  assert.equal(resOfflineFallback.status, 200, 'sw.js must serve cached HTML when fetch rejects/aborts');
});

test('Android landscape notification swipe lock: CSS overscroll/touch locks, root scroll clamp, safeArea dip protection, and hung fullscreen recovery', async () => {
  const baseCss = readRoot('styles/base.css');
  const landscapeCss = readRoot('styles/mobile-landscape.css');
  const projectsCss = readRoot('pages/projects.css');
  const settingsCss = readRoot('pages/settings.css');

  for (const [label, css] of [
    ['styles/base.css', baseCss],
    ['pages/projects.css', projectsCss],
    ['pages/settings.css', settingsCss],
  ]) {
    assert.match(css, /html,\s*body[\s\S]*overscroll-behavior:\s*none/, `${label} must lock html, body overscroll`);
    assert.match(css, /html,\s*body[\s\S]*touch-action:\s*none/, `${label} must set html, body touch-action: none`);
    assert.match(css, /#m3d-shell-frame[\s\S]*overscroll-behavior:\s*none/, `${label} must lock shell iframe overscroll`);
  }
  assert.match(baseCss, /--topbar-safe-top:\s*0px/, 'styles/base.css must zero --topbar-safe-top in landscape phone media query');
  assert.match(landscapeCss, /--topbar-safe-top:\s*0px/, 'styles/mobile-landscape.css must zero --topbar-safe-top in landscape phone media query');

  // 1) zoomGuard clamps accidental root scroll shifts while preserving focused editable inputs
  const env = installBrowserEnv({
    innerWidth: 844,
    innerHeight: 390,
    initialStorage: {
      made3d_display_mode_v1: 'fullscreen',
      made3d_pwa_fs_vp_v1: JSON.stringify({ landscape: { width: 844, height: 390 } }),
    },
  });
  let scrollToCalls = 0;
  env.windowObj.scrollY = 42;
  env.windowObj.scrollX = 0;
  env.windowObj.scrollTo = (x, y) => {
    scrollToCalls += 1;
    env.windowObj.scrollX = x;
    env.windowObj.scrollY = y;
  };
  env.htmlEl.scrollTop = 42;
  env.htmlEl.scrollLeft = 0;
  env.documentObj.body.scrollTop = 18;
  env.documentObj.body.scrollLeft = 0;
  const vv = createEventTarget();
  vv.offsetTop = 28;
  vv.offsetLeft = 0;
  env.windowObj.visualViewport = vv;
  const props = new Map();
  env.htmlEl.style = {
    setProperty: (k, v) => props.set(k, v),
    getPropertyValue: (k) => props.get(k) || '',
    removeProperty: (k) => props.delete(k),
  };
  env.windowObj.screen = { width: 844, height: 390, availWidth: 844, availHeight: 390 };

  try {
    const zoomMod = await import(`../editor/ui/zoomGuard.js?clamp=${Date.now()}`);
    const cleanup = zoomMod.initZoomGuard(env.documentObj, env.windowObj);
    env.windowObj.dispatch('scroll');
    assert.equal(env.windowObj.scrollY, 0, 'window scroll must clamp back to 0 when non-editable element is focused');
    assert.equal(env.htmlEl.scrollTop, 0, 'documentElement scrollTop must clamp back to 0');
    assert.equal(env.documentObj.body.scrollTop, 0, 'body scrollTop must clamp back to 0');
    assert.ok(scrollToCalls >= 1);

    env.windowObj.scrollY = 20;
    env.documentObj.activeElement = { tagName: 'INPUT', isContentEditable: false };
    env.windowObj.dispatch('scroll');
    assert.equal(env.windowObj.scrollY, 20, 'Focused text input must still allow browser scroll-into-view');
    env.documentObj.activeElement = null;
    cleanup();

    // 2) safeArea does not overwrite cached fullscreen height with shrunk peek height, and does not stretch non-fullscreen >24px bars in landscape
    const safeMod = await import(`../editor/ui/safeArea.js?notifdip=${Date.now()}`);
    env.documentObj.fullscreenElement = env.htmlEl;
    env.windowObj.innerWidth = 844;
    env.windowObj.innerHeight = 290;
    env.windowObj.screen = { width: 844, height: 390, availWidth: 844, availHeight: 390 };
    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    const cachedAfterDip = JSON.parse(globalThis.localStorage.getItem('made3d_pwa_fs_vp_v1'));
    assert.equal(cachedAfterDip.landscape.height, 390, 'Transient shrunk viewport in fullscreen must NOT overwrite cached 390px height');

    env.documentObj.fullscreenElement = null;
    env.windowObj.innerWidth = 844;
    env.windowObj.innerHeight = 320;
    env.windowObj.screen = { width: 844, height: 390, availWidth: 844, availHeight: 390 };
    safeMod.syncSafeAreaInsets({ isPhoneOverride: true });
    assert.equal(props.get('--app-vh'), '320px', 'Non-fullscreen landscape with >24px OS bars must not stretch down to 390px');
  } finally {
    env.restore();
  }

  // 3) pwa.js bounds hung requestFullscreen() and clears import busy state immediately without 8s lockout
  const pwaEnv = installBrowserEnv({
    innerWidth: 844,
    innerHeight: 390,
    initialStorage: {
      made3d_mobile_landscape_90: '1',
      made3d_display_mode_v1: 'fullscreen',
    },
  });
  let fsCallCount = 0;
  pwaEnv.documentObj.querySelectorAll = () => [];
  pwaEnv.htmlEl.requestFullscreen = () => {
    fsCallCount += 1;
    if (fsCallCount === 1) {
      return new Promise(() => {}); // Simulate hung Android requestFullscreen()
    }
    pwaEnv.documentObj.fullscreenElement = pwaEnv.htmlEl;
    return Promise.resolve();
  };
  let recoverCount = 0;
  pwaEnv.windowObj.addEventListener('made3d:recover-viewport-layout', () => {
    recoverCount += 1;
  });

  try {
    const pwaMod = await import(`../editor/ui/pwa.js?hungfs=${Date.now()}`);
    pwaMod.initPWA();

    pwaMod.setFileImportBusy(true);
    assert.equal(pwaMod.isFilePickerOrImportInProgress(), true);
    pwaMod.setFileImportBusy(false);
    assert.equal(pwaMod.isFilePickerOrImportInProgress(), false, 'Finishing file import must immediately clear import lock');
    assert.ok(recoverCount >= 1, 'Finishing file import must trigger viewport recovery event');

    // Notification shade open (hidden + fullscreen dropped) must NOT spam requestFullscreen while hidden
    pwaEnv.documentObj.visibilityState = 'hidden';
    pwaEnv.documentObj.hasFocus = () => false;
    pwaEnv.documentObj.fullscreenElement = null;
    pwaEnv.documentObj.dispatch('fullscreenchange');
    assert.equal(fsCallCount, 0, 'Must not call requestFullscreen while document is hidden/unfocused');

    // Restore visibility and trigger a hung requestFullscreen; timeout must settle false and unblock future calls
    pwaEnv.documentObj.visibilityState = 'visible';
    pwaEnv.documentObj.hasFocus = () => true;
    const hungResult = await pwaMod.requestImmersiveFullscreen({ force: true, lockOrientation: false });
    assert.equal(fsCallCount, 1);
    assert.equal(hungResult, false, 'Hung requestFullscreen must settle cleanly after timeout rather than deadlocking');
    const retryResult = await pwaMod.requestImmersiveFullscreen({ force: true, lockOrientation: false });
    assert.equal(fsCallCount, 2, 'Subsequent requestFullscreen must run once hung in-flight promise clears');
    assert.equal(retryResult, true);
  } finally {
    pwaEnv.restore();
  }
});

test('OrbitControls, Sculptor, and paintEvents recover cleanly from notification-shade blur/visibilitychange without pointer or camera lockup', async () => {
  const { OrbitControls } = await import('../src/controls/OrbitControls.js');
  const { Sculptor } = await import('../src/sculpt/Sculptor.js');
  const { Painter } = await import('../src/paint/Painter.js');
  const { PerspectiveCamera } = await import('../src/cameras/Camera.js');

  const env = installBrowserEnv({ innerWidth: 844, innerHeight: 390 });
  const dom = createEventTarget();
  dom.style = {};
  dom.clientWidth = 844;
  dom.clientHeight = 390;
  dom.getBoundingClientRect = () => ({ left: 0, top: 0, width: 844, height: 390 });
  const releasedCaptures = [];
  const activeCaptures = new Set();
  dom.setPointerCapture = (id) => activeCaptures.add(id);
  dom.hasPointerCapture = (id) => activeCaptures.has(id);
  dom.releasePointerCapture = (id) => {
    releasedCaptures.push(id);
    activeCaptures.delete(id);
  };

  try {
    const cam = new PerspectiveCamera(45, 844 / 390, 0.1, 100);
    cam.position.set(0, 0, 5);
    const controls = new OrbitControls(cam, dom);

    // Simulate single finger down followed by OS notification shade hiding document without pointerup
    dom.dispatch('pointerdown', { pointerId: 11, pointerType: 'touch', clientX: 200, clientY: 180, buttons: 1 });
    assert.equal(controls._ptrs.size, 1);
    env.documentObj.visibilityState = 'hidden';
    env.documentObj.hidden = true;
    env.documentObj.dispatch('visibilitychange');
    assert.equal(controls._ptrs.size, 0, 'OrbitControls must clear active touch pointers when document becomes hidden');
    assert.deepEqual(releasedCaptures, [11], 'OrbitControls must release pointer capture on hide/blur');
    controls.dispose();

    // Verify Sculptor restores controls.enabled & releases capture on blur/visibilitychange during stroke
    const fakeMesh = { uuid: 'm1', visible: true, geometry: { attributes: {} } };
    const sculptor = new Sculptor();
    sculptor.enabled = true;
    sculptor.pickSurface = () => ({ mesh: fakeMesh, point: { x: 0, y: 0, z: 0 }, faceIndex: 0 });
    Sculptor.ensureUniqueGeometry = () => {};
    sculptor.beginStroke = () => {
      sculptor._stroke = { mesh: fakeMesh };
      return true;
    };
    let sculptCommitted = 0;
    sculptor.commitStroke = () => {
      sculptCommitted += 1;
      sculptor._stroke = null;
      return true;
    };
    const sculptCtrl = { enabled: true };
    sculptor.attach({
      domElement: dom,
      camera: cam,
      controls: sculptCtrl,
      targets: [fakeMesh],
      getControlsEnabled: () => true,
    });
    dom.dispatch('pointerdown', {
      target: dom,
      pointerId: 21,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 300,
      clientY: 200,
      preventDefault: () => {},
    });
    assert.equal(sculptCtrl.enabled, false, 'Sculptor disables OrbitControls during active stroke');
    env.windowObj.dispatch('blur');
    assert.equal(sculptCommitted, 1, 'Sculptor must commit stroke on blur');
    assert.equal(sculptCtrl.enabled, true, 'Sculptor must restore controls.enabled = true on blur');
    assert.equal(sculptor._activePointerId, null);
    sculptor.detach();

    // Verify Painter restores controls.enabled, commits stroke, and emits onStrokeEnd on visibilitychange
    const painter = new Painter();
    painter.enabled = true;
    painter.pickSurface = () => ({ mesh: fakeMesh, point: { x: 0, y: 0, z: 0 }, uv: { x: 0.5, y: 0.5 }, faceIndex: 0 });
    painter.beginStroke = () => {
      painter._stroke = { mesh: fakeMesh };
      return true;
    };
    painter.commitStroke = () => {
      painter._stroke = null;
      return { mesh: fakeMesh, changed: true };
    };
    let strokeEnded = 0;
    const paintCtrl = { enabled: true };
    painter.attach({
      domElement: dom,
      camera: cam,
      controls: paintCtrl,
      targets: [fakeMesh],
      getControlsEnabled: () => true,
      onStrokeEnd: () => { strokeEnded += 1; },
    });
    dom.dispatch('pointerdown', {
      target: dom,
      pointerId: 31,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 320,
      clientY: 210,
      preventDefault: () => {},
    });
    assert.equal(paintCtrl.enabled, false, 'Painter disables OrbitControls during active stroke');
    env.documentObj.hidden = true;
    env.documentObj.dispatch('visibilitychange');
    assert.equal(strokeEnded, 1, 'Painter must commit and notify stroke end on visibilitychange');
    assert.equal(paintCtrl.enabled, true, 'Painter must restore controls.enabled = true on visibilitychange');
    assert.equal(painter._activePointerId, null);
    painter.detach();
  } finally {
    env.restore();
  }
});


