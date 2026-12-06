import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  TUTORIAL_STORAGE_KEY,
  TUTORIAL_SECTIONS,
  getTutorialSteps,
  readTutorialState,
  writeTutorialState,
  markSectionCompleted,
  resetTutorialState,
  rectToLogicalTutorialRect,
  computeTutorialCalloutLayout,
  ensureTutorialWelcomePrompt,
  startTutorialSection,
  closeActiveTutorial,
  openTutorialMenu,
  initStudioTutorials,
} from '../editor/ui/tutorial.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function createFakeDomEnv({
  width = 1280,
  height = 800,
  rotated90 = false,
  search = '',
} = {}) {
  const doc = {
    documentElement: {
      classList: {
        _set: new Set(rotated90 ? ['is-mobile-landscape-90'] : []),
        contains(c) {
          return this._set.has(c);
        },
        add(c) {
          this._set.add(c);
        },
        remove(c) {
          this._set.delete(c);
        },
      },
    },
    head: null,
    body: null,
    _byId: new Map(),
    _bySelector: new Map(),
    createElement(tag) {
      return createFakeEl(tag, doc);
    },
    getElementById(id) {
      return doc._byId.get(id) || null;
    },
    querySelector(sel) {
      if (sel.startsWith('#')) {
        return doc.getElementById(sel.slice(1));
      }
      return doc._bySelector.get(sel) || null;
    },
  };

  function createFakeEl(tag, ownerDoc) {
    const attrs = new Map();
    const listeners = new Map();
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      ownerDocument: ownerDoc,
      id: '',
      className: '',
      hidden: false,
      disabled: false,
      checked: false,
      textContent: '',
      children: [],
      dataset: {},
      style: {},
      offsetHeight: 184,
      rect: { left: 100, top: 10, right: 180, bottom: 38, width: 80, height: 28 },
      _innerHTML: '',
      _nodesById: new Map(),
      _nodesBySel: new Map(),
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        toggle: (c, force) => {
          const next = force === undefined ? !classes.has(c) : Boolean(force);
          if (next) classes.add(c);
          else classes.delete(c);
          return next;
        },
        contains: (c) => classes.has(c),
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      closest() {
        return null;
      },
      getBoundingClientRect() {
        return { ...el.rect };
      },
      appendChild(child) {
        el.children.push(child);
        if (child.id) ownerDoc._byId.set(child.id, child);
        for (const [k, v] of child._nodesById || []) {
          ownerDoc._byId.set(k, v);
        }
        return child;
      },
      remove() {
        if (el.id) ownerDoc._byId.delete(el.id);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatch(type, ev = {}) {
        const event = { type, target: el, ...ev };
        for (const fn of listeners.get(type) || []) fn(event);
        if (type === 'click' && typeof el.onclick === 'function') el.onclick(event);
        if (type === 'change' && typeof el.onchange === 'function') el.onchange(event);
      },
      querySelector(sel) {
        if (sel.startsWith('#')) {
          return el._nodesById.get(sel.slice(1)) || ownerDoc._byId.get(sel.slice(1)) || null;
        }
        return el._nodesBySel.get(sel) || null;
      },
      querySelectorAll(sel) {
        if (sel === '[data-tut-section]') return el._sectionBtns || [];
        return [];
      },
      set innerHTML(val) {
        el._innerHTML = String(val);
        if (el.id === 'm3d-tutorial-overlay') {
          const ids = [
            'm3d-tut-spotlight',
            'm3d-tut-svg',
            'm3d-tut-arrow-shaft',
            'm3d-tut-arrow-head',
            'm3d-tut-arrow-pulse',
            'm3d-tut-card',
            'm3d-tut-step-pill',
            'm3d-tut-dots',
            'm3d-tut-card-title',
            'm3d-tut-card-body',
            'btn-tut-skip',
            'btn-tut-prev',
            'btn-tut-next',
          ];
          for (const id of ids) {
            const child = createFakeEl('div', ownerDoc);
            child.id = id;
            el._nodesById.set(id, child);
          }
        } else if (el.id === 'm3d-tutorial-welcome-modal') {
          for (const id of ['btn-tut-welcome-skip', 'btn-tut-welcome-start']) {
            const btn = createFakeEl('button', ownerDoc);
            btn.id = id;
            el._nodesById.set(id, btn);
          }
        } else if (el.id === 'm3d-tutorial-menu-modal') {
          for (const id of [
            'btn-tut-menu-close',
            'm3d-tut-section-list',
            'chk-tut-auto-hints',
            'btn-tut-reset-all',
          ]) {
            const node = createFakeEl(id.startsWith('chk') ? 'input' : 'div', ownerDoc);
            node.id = id;
            el._nodesById.set(id, node);
          }
        } else if (el.id === 'm3d-tut-section-list') {
          const matches = Array.from(el._innerHTML.matchAll(/data-tut-section="([^"]+)"/g));
          el._sectionBtns = matches.map((m) => {
            const btn = createFakeEl('button', ownerDoc);
            btn.dataset.tutSection = m[1];
            return btn;
          });
        }
      },
      get innerHTML() {
        return el._innerHTML;
      },
    };
    return el;
  }

  doc.head = createFakeEl('head', doc);
  doc.body = createFakeEl('body', doc);

  const winListeners = new Map();
  const win = {
    innerWidth: width,
    innerHeight: height,
    screen: { width, height, availWidth: width, availHeight: height },
    location: { search },
    getComputedStyle: () => ({
      display: 'block',
      visibility: 'visible',
      opacity: '1',
      paddingTop: '0px',
      paddingRight: '0px',
      paddingBottom: '0px',
      paddingLeft: '0px',
      top: '0px',
      height: '42px',
    }),
    requestAnimationFrame: (fn) => {
      fn();
      return 1;
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatch(type, detailOrEv = {}) {
      for (const fn of winListeners.get(type) || []) fn(detailOrEv);
    },
  };

  function registerTarget(id, rect, { hidden = false } = {}) {
    const el = createFakeEl('button', doc);
    el.id = id;
    el.hidden = hidden;
    el.rect = rect;
    doc._byId.set(id, el);
    return el;
  }

  return { doc, win, registerTarget };
}

test('tutorial state reads defaults, persists section completions, and resets cleanly', () => {
  const storage = createMemoryStorage();
  const initial = readTutorialState(storage);
  assert.equal(initial.welcomeAsked, false);
  assert.equal(initial.autoSectionHints, true);
  assert.equal(initial.completed.studio, false);
  assert.equal(initial.completed.modelar, false);

  writeTutorialState({ welcomeAsked: true, autoSectionHints: false }, storage);
  assert.equal(readTutorialState(storage).welcomeAsked, true);
  assert.equal(readTutorialState(storage).autoSectionHints, false);

  markSectionCompleted('edicion', storage);
  const afterComplete = readTutorialState(storage);
  assert.equal(afterComplete.completed.edicion, true);
  assert.equal(afterComplete.completed.pintar, false);

  const reset = resetTutorialState(storage);
  assert.equal(reset.autoSectionHints, true);
  assert.equal(reset.completed.edicion, false);
  assert.ok(storage.getItem(TUTORIAL_STORAGE_KEY));
});

test('rectToLogicalTutorialRect converts physical bounding rects accurately in 0° and 90° CSS landscape', () => {
  const env0 = createFakeDomEnv({ width: 1000, height: 700, rotated90: false });
  const r0 = rectToLogicalTutorialRect(
    { left: 40, top: 12, right: 120, bottom: 44, width: 80, height: 32 },
    { win: env0.win, doc: env0.doc }
  );
  assert.deepEqual(r0, { left: 40, top: 12, right: 120, bottom: 44, width: 80, height: 32 });

  const env90 = createFakeDomEnv({ width: 390, height: 844, rotated90: true });
  const r90 = rectToLogicalTutorialRect(
    { left: 342, top: 10, right: 382, bottom: 60, width: 40, height: 50 },
    { win: env90.win, doc: env90.doc }
  );
  assert.deepEqual(r90, { left: 10, top: 8, right: 60, bottom: 48, width: 50, height: 40 });
});

test('computeTutorialCalloutLayout aims arrows directly at topbar, dock, sidebars, and viewport center', () => {
  // Topbar button -> card below, arrow pointing UP to button bottom edge
  const topLayout = computeTutorialCalloutLayout({
    targetRect: { left: 120, top: 8, right: 200, bottom: 38, width: 80, height: 30 },
    viewportWidth: 800,
    viewportHeight: 500,
    preferredSide: 'bottom',
  });
  assert.equal(topLayout.side, 'bottom');
  assert.ok(topLayout.card.top > topLayout.spotlight.top + topLayout.spotlight.height);
  assert.ok(topLayout.arrow.toY < topLayout.arrow.fromY, 'arrow must point upward to topbar target');

  // Bottom dock -> card above, arrow pointing DOWN to dock top edge
  const dockLayout = computeTutorialCalloutLayout({
    targetRect: { left: 220, top: 430, right: 580, bottom: 485, width: 360, height: 55 },
    viewportWidth: 800,
    viewportHeight: 500,
    preferredSide: 'top',
  });
  assert.equal(dockLayout.side, 'top');
  assert.ok(dockLayout.card.top < dockLayout.spotlight.top);
  assert.ok(dockLayout.arrow.toY > dockLayout.arrow.fromY, 'arrow must point downward to bottom dock');

  // Full viewport -> center ring spotlight + arrow pointing into center
  const vpLayout = computeTutorialCalloutLayout({
    targetRect: { left: 0, top: 42, right: 800, bottom: 500, width: 800, height: 458 },
    viewportWidth: 800,
    viewportHeight: 500,
    spotlightMode: 'center-ring',
  });
  assert.equal(vpLayout.spotlight.isCircle, true);
});

test('welcome prompt asks new user once, launches arrow tour on accept, and supports Prev/Next completion', () => {
  const storage = createMemoryStorage();
  const env = createFakeDomEnv({ width: 1200, height: 760 });
  env.registerTarget('viewport-wrap', { left: 0, top: 42, right: 1200, bottom: 760, width: 1200, height: 718 });
  env.registerTarget('btn-nav-scene', { left: 96, top: 8, right: 168, bottom: 36, width: 72, height: 28 });
  env.registerTarget('bottom-dock', { left: 400, top: 690, right: 800, bottom: 745, width: 400, height: 55 });
  env.registerTarget('btn-nav-mode', { left: 240, top: 8, right: 320, bottom: 36, width: 80, height: 28 });
  env.registerTarget('btn-quick-save-project', { left: 1020, top: 8, right: 1052, bottom: 36, width: 32, height: 28 });

  // Preload mode never opens prompt
  const envPreload = createFakeDomEnv({ search: '?made3d_preload=1' });
  assert.equal(ensureTutorialWelcomePrompt({ doc: envPreload.doc, win: envPreload.win, storage }), null);

  let startedSection = null;
  const welcome = ensureTutorialWelcomePrompt({
    sectionId: 'studio',
    doc: env.doc,
    win: env.win,
    storage,
    onStart: (sec) => {
      startedSection = sec;
      startTutorialSection(sec, { doc: env.doc, win: env.win, storage });
    },
  });
  assert.ok(welcome);
  assert.equal(welcome.hidden, false);

  welcome.querySelector('#btn-tut-welcome-start').dispatch('click');
  assert.equal(startedSection, 'studio');
  assert.equal(welcome.hidden, true);
  assert.equal(readTutorialState(storage).welcomeAsked, true);
  assert.equal(readTutorialState(storage).autoSectionHints, true);

  const overlay = env.doc.getElementById('m3d-tutorial-overlay');
  assert.ok(overlay);
  const pill = overlay.querySelector('#m3d-tut-step-pill');
  const btnPrev = overlay.querySelector('#btn-tut-prev');
  const btnNext = overlay.querySelector('#btn-tut-next');
  const shaft = overlay.querySelector('#m3d-tut-arrow-shaft');
  const head = overlay.querySelector('#m3d-tut-arrow-head');

  assert.equal(pill.textContent, 'Estudio · General · 1/5');
  assert.equal(btnPrev.disabled, true);
  assert.match(shaft.getAttribute('d') || '', /^M \d+/);
  assert.ok((head.getAttribute('points') || '').includes(','));

  btnNext.dispatch('click');
  assert.equal(pill.textContent, 'Estudio · General · 2/5');
  assert.equal(btnPrev.disabled, false);

  btnPrev.dispatch('click');
  assert.equal(pill.textContent, 'Estudio · General · 1/5');

  // Advance to final step and complete
  btnNext.dispatch('click');
  btnNext.dispatch('click');
  btnNext.dispatch('click');
  btnNext.dispatch('click');
  assert.equal(pill.textContent, 'Estudio · General · 5/5');
  assert.equal(btnNext.textContent, '¡Entendido!');

  btnNext.dispatch('click');
  assert.equal(readTutorialState(storage).completed.studio, true);
  assert.equal(env.doc.getElementById('m3d-tutorial-overlay'), null);

  // Welcome prompt does not reappear once accepted/completed
  assert.equal(
    ensureTutorialWelcomePrompt({ sectionId: 'studio', doc: env.doc, win: env.win, storage }),
    null
  );
  closeActiveTutorial();
});

test('initStudioTutorials triggers per-section mini-guides once on first mode switch and launcher lets user replay any section', async () => {
  const storage = createMemoryStorage();
  writeTutorialState({ welcomeAsked: true, autoSectionHints: true }, storage);

  const env = createFakeDomEnv({ width: 1024, height: 700 });
  env.registerTarget('sculpt-brush-bar', { left: 12, top: 140, right: 74, bottom: 560, width: 62, height: 420 });
  env.registerTarget('sculpt-params-bar', { left: 950, top: 180, right: 1012, bottom: 500, width: 62, height: 320 });
  env.registerTarget('btn-sculpt-more', { left: 960, top: 460, right: 1002, bottom: 494, width: 42, height: 34 });
  const triggerBtn = env.registerTarget('btn-nav-tutorial', { left: 860, top: 8, right: 890, bottom: 36, width: 30, height: 28 });

  let currentMode = 'modelar';
  const ctrl = initStudioTutorials({
    triggerBtn,
    doc: env.doc,
    win: env.win,
    storage,
    getActiveMode: () => currentMode,
    activateSection: (secId) => {
      currentMode = secId === 'studio' ? 'pose' : secId;
      return true;
    },
  });

  // Auto-launches Esculpido guide on first mode change
  env.win.dispatch('made3d:app-mode-change', { detail: { mode: 'modelar' } });
  const overlay1 = env.doc.getElementById('m3d-tutorial-overlay');
  assert.ok(overlay1);
  assert.equal(overlay1.querySelector('#m3d-tut-step-pill').textContent, 'Esculpido · 1/3');

  overlay1.querySelector('#btn-tut-skip').dispatch('click');
  assert.equal(readTutorialState(storage).completed.modelar, true);

  // Switching to modelar a second time must NOT auto-open again
  env.win.dispatch('made3d:app-mode-change', { detail: { mode: 'modelar' } });
  assert.equal(env.doc.getElementById('m3d-tutorial-overlay'), null);

  // Opening menu via ? button lets user replay Esculpido anytime
  const menu = ctrl.openMenu();
  assert.ok(menu);
  assert.equal(menu.hidden, false);
  const items = menu.querySelector('#m3d-tut-section-list').querySelectorAll('[data-tut-section]');
  assert.equal(items.length, TUTORIAL_SECTIONS.filter((s) => s.page === 'studio').length);

  items.find((b) => b.dataset.tutSection === 'modelar').dispatch('click');
  await Promise.resolve();
  const replayed = env.doc.getElementById('m3d-tutorial-overlay');
  assert.ok(replayed, 'Replaying a section from ? menu should open its arrow tutorial');
  assert.equal(replayed.querySelector('#m3d-tut-step-pill').textContent, 'Esculpido · 1/3');
  closeActiveTutorial();
});

test('tutorial triggers, per-section definitions, and precache wiring exist across HTML, pages, and sw.js', () => {
  const rootDir = path.resolve('.');
  const studioHtml = fs.readFileSync(path.join(rootDir, 'studio.html'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(rootDir, 'pages/app.js'), 'utf8');
  const projectsJs = fs.readFileSync(path.join(rootDir, 'pages/projects.js'), 'utf8');
  const swJs = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');

  assert.match(studioHtml, /id="btn-nav-tutorial"/);
  assert.match(indexHtml, /id="btn-hub-tutorial"/);
  assert.match(appJs, /initStudioTutorials/);
  assert.match(projectsJs, /initProjectsTutorials/);
  assert.match(swJs, /'\.\/editor\/ui\/tutorial\.js'/);

  for (const sec of ['studio', 'projects', 'modelar', 'edicion', 'pintar', 'esqueleto', 'animacion']) {
    assert.ok(getTutorialSteps(sec).length >= 3, `Section ${sec} must define at least 3 steps`);
  }
});
