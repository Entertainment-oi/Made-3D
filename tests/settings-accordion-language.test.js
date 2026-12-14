import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  LANGUAGE_STORAGE_KEY,
  DEFAULT_LANGUAGE,
  normalizeLanguage,
  readLanguagePreference,
  writeLanguagePreference,
  getLanguageLabel,
  tSettings,
  applyLanguageToDocument,
  translateSubtree,
} from '../editor/ui/languagePreferences.js';
import { translateEsToEn } from '../editor/ui/i18nDictionary.js';
import { createSettingsAccordions } from '../editor/settings/state.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function createFakeAccordionItem(group, itemName) {
  const classes = new Set();
  const listeners = new Map();
  const attrs = new Map([['aria-expanded', 'false']]);
  const trigger = {
    setAttribute: (k, v) => attrs.set(k, v),
    getAttribute: (k) => attrs.get(k),
    addEventListener: (ev, fn) => {
      const list = listeners.get(ev) || [];
      list.push(fn);
      listeners.set(ev, list);
    },
    click: () => {
      for (const fn of listeners.get('click') || []) fn();
    },
  };
  const body = { hidden: true };
  const item = {
    dataset: { accordionGroup: group, accordionItem: itemName },
    classList: {
      toggle: (name, force) => {
        const next = force === undefined ? !classes.has(name) : Boolean(force);
        if (next) classes.add(name);
        else classes.delete(name);
      },
      contains: (name) => classes.has(name),
    },
    querySelector: (sel) => {
      if (sel === '.settings-accordion-trigger') return trigger;
      if (sel === '.settings-accordion-body') return body;
      return null;
    },
  };
  return { item, trigger, body };
}

test('settings.html wraps cards in exclusive closed accordions and adds Idioma (Español/Inglés) under Preferencias', () => {
  const html = fs.readFileSync(path.resolve('settings.html'), 'utf8');

  for (const [group, items] of [
    ['pref-orientacion', ['display', 'orient', 'corners']],
    ['pref-almacenamiento', ['location', 'folder']],
    ['tema', ['presets', 'custom', 'icon']],
    ['editor', ['layout', 'profiles', 'reset']],
    ['informacion', ['about', 'details']],
  ]) {
    for (const item of items) {
      assert.match(
        html,
        new RegExp(`data-accordion-group="${group}"\\s+data-accordion-item="${item}"`),
        `Expected accordion item ${group}/${item}`
      );
    }
  }

  assert.equal((html.match(/class="settings-accordion-body" hidden/g) || []).length, 13);
  assert.equal((html.match(/aria-expanded="false"/g) || []).length, 13);

  // Idioma placed inside Preferencias with Español and Inglés options
  const prefStart = html.indexOf('id="section-preferencias"');
  const temaStart = html.indexOf('id="section-tema"');
  const langTabPos = html.indexOf('id="btn-pref-sub-idioma"');
  const langPanePos = html.indexOf('id="pref-pane-idioma"');
  assert.ok(langTabPos > prefStart && langTabPos < temaStart);
  assert.ok(langPanePos > prefStart && langPanePos < temaStart);
  assert.ok(html.includes('id="btn-pref-lang-es"'));
  assert.ok(html.includes('id="btn-pref-lang-en"'));
  assert.ok(html.includes('data-i18n="pref.lang.es.title">Español<'));
  assert.ok(html.includes('data-i18n="pref.lang.en.title">Inglés<'));
  assert.ok(html.includes('id="pref-lang-state"'));
});

test('createSettingsAccordions opens one item per group, closes previous one, and toggles closed on repeat click', () => {
  const a1 = createFakeAccordionItem('editor', 'layout');
  const a2 = createFakeAccordionItem('editor', 'profiles');
  const b1 = createFakeAccordionItem('tema', 'presets');

  const fakeRoot = {
    querySelectorAll: (sel) => {
      if (sel === '[data-accordion-group][data-accordion-item]') {
        return [a1.item, a2.item, b1.item];
      }
      return [];
    },
  };

  createSettingsAccordions(fakeRoot);

  // All start closed
  assert.equal(a1.body.hidden, true);
  assert.equal(a2.body.hidden, true);
  assert.equal(b1.body.hidden, true);

  // Click first editor item -> opens
  a1.trigger.click();
  assert.equal(a1.body.hidden, false);
  assert.equal(a1.trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(a2.body.hidden, true);

  // Click second editor item -> closes first, opens second
  a2.trigger.click();
  assert.equal(a1.body.hidden, true);
  assert.equal(a1.trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(a2.body.hidden, false);
  assert.equal(a2.trigger.getAttribute('aria-expanded'), 'true');

  // Other group unaffected
  b1.trigger.click();
  assert.equal(b1.body.hidden, false);
  assert.equal(a2.body.hidden, false);

  // Clicking open item again closes it
  a2.trigger.click();
  assert.equal(a2.body.hidden, true);
  assert.equal(a2.trigger.getAttribute('aria-expanded'), 'false');
});

test('languagePreferences persists es/en, updates document lang/title, and translates data-i18n nodes', () => {
  const storage = createMemoryStorage();
  assert.equal(readLanguagePreference(storage), DEFAULT_LANGUAGE);
  assert.equal(normalizeLanguage('Inglés'), 'en');
  assert.equal(normalizeLanguage('en-US'), 'en');
  assert.equal(normalizeLanguage('Español'), 'es');

  writeLanguagePreference('en', storage);
  assert.equal(storage.getItem(LANGUAGE_STORAGE_KEY), 'en');
  assert.equal(readLanguagePreference(storage), 'en');
  assert.equal(getLanguageLabel('en'), 'English');
  assert.equal(tSettings('nav.preferencias', 'en'), 'Preferences');
  assert.equal(tSettings('nav.preferencias', 'es'), 'Preferencias');

  const navNode = { dataset: { i18n: 'nav.preferencias' }, textContent: 'Preferencias' };
  const langNode = { dataset: { i18n: 'pref.tab.idioma' }, textContent: 'Idioma' };
  const fakeDoc = {
    documentElement: { lang: 'es', dataset: {} },
    body: { dataset: {} },
    title: 'Made3D Studio Beta — Configuración',
    querySelectorAll: (sel) => (sel === '[data-i18n]' ? [navNode, langNode] : []),
    querySelector: (sel) => (sel === '[data-i18n="nav.preferencias"]' ? navNode : null),
  };

  applyLanguageToDocument('en', fakeDoc);
  assert.equal(fakeDoc.documentElement.lang, 'en');
  assert.equal(fakeDoc.documentElement.dataset.lang, 'en');
  assert.equal(navNode.textContent, 'Preferences');
  assert.equal(langNode.textContent, 'Language');
  assert.equal(fakeDoc.title, 'Made3D Studio Beta — Settings');

  applyLanguageToDocument('es', fakeDoc);
  assert.equal(fakeDoc.documentElement.lang, 'es');
  assert.equal(navNode.textContent, 'Preferencias');
  assert.equal(langNode.textContent, 'Idioma');
  assert.equal(fakeDoc.title, 'Made3D Studio Beta — Configuración');
});

test('translateEsToEn handles static UI labels, attributes, and dynamic regex rules while preserving whitespace', () => {
  assert.equal(translateEsToEn('  Proyectos  '), '  Projects  ');
  assert.equal(translateEsToEn('Buscar proyectos...'), 'Search projects...');
  assert.equal(translateEsToEn('Controles personalizados · Modo vertical'), 'Custom controls · Portrait mode');
  assert.equal(translateEsToEn('Cámara · 1920×1080'), 'Camera · 1920×1080');
  assert.equal(translateEsToEn('Espacio: Mundo'), 'Space: World');
  assert.equal(translateEsToEn('3 objetos'), '3 objects');
  assert.equal(translateEsToEn('1 objeto'), '1 object');
  assert.equal(translateEsToEn('Hace 5 min'), '5m ago');
  assert.equal(translateEsToEn('Desagrupar carpeta'), 'Ungroup folder');
});

test('translateSubtree reversibly translates text nodes and attributes while skipping code/script/textarea text', () => {
  function makeText(value) {
    return { nodeType: 3, nodeValue: value };
  }
  function makeEl(tag, attrs = {}, children = []) {
    const attrMap = new Map(Object.entries(attrs));
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      childNodes: children,
      getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
      setAttribute: (k, v) => attrMap.set(k, String(v)),
      hasAttribute: (k) => attrMap.has(k),
    };
    for (const c of children) c.parentNode = el;
    return el;
  }

  const labelText = makeText('Escena');
  const scriptText = makeText('Escena');
  const codeText = makeText('Proyectos');
  const inputEl = makeEl('input', { placeholder: 'Buscar proyectos...', title: 'Abrir configuración' });
  const scriptEl = makeEl('script', {}, [scriptText]);
  const codeEl = makeEl('code', {}, [codeText]);
  const spanEl = makeEl('span', { 'aria-label': 'Cerrar panel' }, [labelText]);
  const root = makeEl('div', {}, [spanEl, inputEl, scriptEl, codeEl]);

  translateSubtree(root, 'en');
  assert.equal(labelText.nodeValue, 'Scene');
  assert.equal(spanEl.getAttribute('aria-label'), 'Close panel');
  assert.equal(inputEl.getAttribute('placeholder'), 'Search projects...');
  assert.equal(inputEl.getAttribute('title'), 'Open settings');
  assert.equal(scriptText.nodeValue, 'Escena');
  assert.equal(codeText.nodeValue, 'Proyectos');

  translateSubtree(root, 'es');
  assert.equal(labelText.nodeValue, 'Escena');
  assert.equal(spanEl.getAttribute('aria-label'), 'Cerrar panel');
  assert.equal(inputEl.getAttribute('placeholder'), 'Buscar proyectos...');
  assert.equal(inputEl.getAttribute('title'), 'Abrir configuración');
});

