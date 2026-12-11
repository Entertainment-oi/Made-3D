import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  Mesh,
  Geometry,
  BufferAttribute,
  StandardMaterial,
  Texture,
} from '../made3d.module.js';
import {
  ALLOWED_ZOOM_SELECTOR,
  isAllowedZoomTarget,
  isBrowserZoomShortcut,
  initZoomGuard,
} from '../editor/ui/zoomGuard.js';
import {
  createUvEditSession,
  beginUvTransformSnapshot,
  applyUvTransformFromSnapshot,
} from '../src/paint/uvEditorOps.js';

function createMockEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn, opts) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push({ fn, opts });
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      listeners.set(type, list.filter((entry) => entry.fn !== fn));
    },
    dispatch(type, eventObj) {
      let prevented = false;
      const ev = {
        type,
        defaultPrevented: false,
        preventDefault() {
          prevented = true;
          this.defaultPrevented = true;
        },
        ...eventObj,
      };
      for (const entry of listeners.get(type) || []) {
        entry.fn(ev);
      }
      return prevented || ev.defaultPrevented;
    },
  };
}

function makeMockElement({ id = '', allowedMatch = false } = {}) {
  return {
    nodeType: 1,
    id,
    closest(selector) {
      assert.equal(selector, ALLOWED_ZOOM_SELECTOR);
      return allowedMatch ? this : null;
    },
  };
}

test('zoomGuard: blocks browser zoom outside allowed stages and allows inside 3D/UV/Shader stages', () => {
  const win = createMockEventTarget();
  const doc = createMockEventTarget();
  const cleanup = initZoomGuard(doc, win);

  const toolbarBtn = makeMockElement({ id: 'bottom-dock-btn', allowedMatch: false });
  const viewportCanvas = makeMockElement({ id: 'viewport', allowedMatch: true });
  const uvStageChild = makeMockElement({ id: 'uv-canvas', allowedMatch: true });
  const shaderNodeChild = makeMockElement({ id: 'sn-node-1', allowedMatch: true });

  assert.equal(isAllowedZoomTarget(toolbarBtn), false);
  assert.equal(isAllowedZoomTarget(viewportCanvas), true);
  assert.equal(isAllowedZoomTarget(uvStageChild), true);
  assert.equal(isAllowedZoomTarget(shaderNodeChild), true);

  // Trackpad/Ctrl+wheel blocked on toolbar/UI, allowed on 3D/UV/Shader editors
  assert.equal(win.dispatch('wheel', { ctrlKey: true, deltaY: -100, target: toolbarBtn }), true);
  assert.equal(win.dispatch('wheel', { metaKey: true, deltaY: 100, target: toolbarBtn }), true);
  assert.equal(win.dispatch('wheel', { ctrlKey: false, deltaY: -100, target: toolbarBtn }), false);
  assert.equal(win.dispatch('wheel', { ctrlKey: true, deltaY: -100, target: viewportCanvas }), false);
  assert.equal(win.dispatch('wheel', { ctrlKey: true, deltaY: -100, target: uvStageChild }), false);
  assert.equal(win.dispatch('wheel', { ctrlKey: true, deltaY: -100, target: shaderNodeChild }), false);

  // Two-finger pinch touch blocked outside editors (including mixed-target pinch), allowed inside editors
  assert.equal(
    doc.dispatch('touchstart', {
      target: toolbarBtn,
      touches: [{ target: toolbarBtn }, { target: toolbarBtn }],
    }),
    true
  );
  assert.equal(
    doc.dispatch('touchmove', {
      target: shaderNodeChild,
      touches: [{ target: shaderNodeChild }, { target: toolbarBtn }],
    }),
    true
  );
  assert.equal(
    doc.dispatch('touchmove', {
      target: uvStageChild,
      touches: [{ target: uvStageChild }, { target: uvStageChild }],
    }),
    false
  );

  // Safari gesture* blocked globally
  assert.equal(doc.dispatch('gesturestart', { target: toolbarBtn }), true);
  assert.equal(doc.dispatch('gesturechange', { target: viewportCanvas }), true);

  // Keyboard browser zoom shortcuts blocked
  assert.equal(isBrowserZoomShortcut({ ctrlKey: true, key: '+' }), true);
  assert.equal(isBrowserZoomShortcut({ metaKey: true, key: '-' }), true);
  assert.equal(isBrowserZoomShortcut({ ctrlKey: true, key: '0' }), true);
  assert.equal(isBrowserZoomShortcut({ ctrlKey: true, key: 's' }), false);
  assert.equal(win.dispatch('keydown', { ctrlKey: true, key: '=' }), true);
  assert.equal(win.dispatch('keydown', { ctrlKey: true, key: 'z' }), false);

  cleanup();
});

test('PWA & HTML zoom configuration: fullscreen display mode and zoom lock across pages', () => {
  const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
  assert.equal(manifest.display, 'fullscreen');
  assert.ok(Array.isArray(manifest.display_override) && manifest.display_override[0] === 'fullscreen');

  const viteCfg = fs.readFileSync('vite.config.js', 'utf8');
  assert.match(viteCfg, /display:\s*['"]fullscreen['"]/);

  const swSrc = fs.readFileSync('sw.js', 'utf8');
  assert.match(swSrc, /zoomGuard\.js/);

  for (const htmlFile of ['index.html', 'studio.html', 'settings.html']) {
    const html = fs.readFileSync(htmlFile, 'utf8');
    assert.match(html, /maximum-scale=1\.0,\s*user-scalable=no/);
  }
});

test('UV incremental preview transform restores without ghosting and commits clean mipmaps', () => {
  const geo = new Geometry();
  geo.setAttribute(
    'position',
    new BufferAttribute(
      new Float32Array([
        0, 0, 0,
        1, 0, 0,
        0, 1, 0,
        2, 0, 0,
        3, 0, 0,
        2, 1, 0,
      ]),
      3
    )
  );
  geo.setAttribute(
    'uv',
    new BufferAttribute(
      new Float32Array([
        0.1, 0.1,
        0.3, 0.1,
        0.1, 0.3,
        0.6, 0.6,
        0.8, 0.6,
        0.6, 0.8,
      ]),
      2
    )
  );
  geo.setIndex([0, 1, 2, 3, 4, 5]);

  const w = 32;
  const h = 32;
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 20;
    data[i + 1] = 30;
    data[i + 2] = 40;
    data[i + 3] = 255;
  }
  const tex = new Texture(null, {
    mipmaps: [{ data, width: w, height: h }],
    width: w,
    height: h,
    wrapS: 'clamp',
    wrapT: 'clamp',
    flipY: false,
    generateMipmaps: true,
    userData: {
      isPaintTexture: true,
      backgroundMode: 'solid',
      baseColorHex: '#141e28',
      basePixels: new Uint8Array(data),
    },
  });

  // Paint triangle 0 bright red (py = v * H since flipY: false)
  for (let py = 0; py < h; py++) {
    const v = (py + 0.5) / h;
    for (let px = 0; px < w; px++) {
      const u = (px + 0.5) / w;
      if (u >= 0.08 && v >= 0.08 && u + v <= 0.42) {
        const idx = (py * w + px) * 4;
        data[idx] = 240;
        data[idx + 1] = 20;
        data[idx + 2] = 20;
      }
    }
  }
  tex.userData.basePixels = new Uint8Array(data);

  const mesh = new Mesh(geo, new StandardMaterial({ map: tex }));
  const session = createUvEditSession(mesh, 'triangle');
  session.selectedTris.fill(0);
  session.selectedTris[0] = 1;
  const snap = beginUvTransformSnapshot(session);

  // Frame 1 preview: move triangle +0.25 U
  applyUvTransformFromSnapshot(session, snap, { du: 0.25, previewOnly: true });
  assert.equal(tex._deferMipmaps, true);
  assert.ok(tex._dirtyRect);

  // Frame 2 preview: move triangle further to +0.50 U (old position +0.25 must not ghost!)
  applyUvTransformFromSnapshot(session, snap, { du: 0.5, previewOnly: true });
  const liveData = session.tex.mipmaps[0].data;
  const midX = Math.floor(0.41 * w); // triangle 0 centroid at +0.25 intermediate position (0.166 + 0.25)
  const midY = Math.floor(0.166 * h);
  const midIdx = (midY * w + midX) * 4;
  assert.equal(liveData[midIdx], 20, 'intermediate preview frame should leave no red ghosting');

  // Final commit: restore full mipmaps and update basePixels
  applyUvTransformFromSnapshot(session, snap, { du: 0.5, previewOnly: false });
  assert.equal(tex._deferMipmaps, false);

  const dstX = Math.floor(0.666 * w); // moved triangle 0 centroid (0.166 + 0.5)
  const dstY = Math.floor(0.166 * h);
  const dstIdx = (dstY * w + dstX) * 4;
  assert.ok(liveData[dstIdx] > 200, 'committed moved triangle should contain carried red paint');
  assert.ok(session.tex.userData.basePixels[dstIdx] > 200, 'basePixels should stay synced on commit');
});

test('UV and Shader split resizers compute exact pointer fractions and clean window listeners', async () => {
  const uvEditorSrc = fs.readFileSync('editor/paint/uvEditor.js', 'utf8');
  const shaderCtrlSrc = fs.readFileSync('editor/shaderController.js', 'utf8');
  const uvCss = fs.readFileSync('styles/uv-editor.css', 'utf8');
  const shaderCss = fs.readFileSync('styles/shader-editor.css', 'utf8');

  // Must pass event object `e` (not numeric clientX/clientY) to clientToLocalPoint(ws, e, w, h)
  assert.match(uvEditorSrc, /clientToLocalPoint\(ws,\s*e,\s*w,\s*h\)/);
  assert.match(shaderCtrlSrc, /clientToLocalPoint\(ws,\s*e,\s*w,\s*h\)/);

  // Must support window-level fallback listeners so dragging off the bar or canvas never gets stuck
  assert.match(uvEditorSrc, /window\.addEventListener\('pointermove',\s*onMove/);
  assert.match(uvEditorSrc, /window\.addEventListener\('pointerup',\s*endResize/);
  assert.match(uvEditorSrc, /window\.addEventListener\('pointerup',\s*onUpOrCancel/);

  // Must expose reliable z-index & expanded ::before hit apron in CSS
  assert.match(uvCss, /\.uv-split-resizer::before\s*\{[\s\S]*inset:\s*-6px/);
  assert.match(shaderCss, /\.shader-split-resizer::before\s*\{[\s\S]*inset:\s*-6px/);

  // Direct math check with clientToLocalPoint for normal and CSS-rotated 90deg landscape workspaces
  const { clientToLocalPoint } = await import('../src/core/viewportCoords.js');
  const fakeWs = {
    clientWidth: 1000,
    clientHeight: 600,
    getBoundingClientRect: () => ({ left: 0, top: 40, right: 1000, bottom: 640, width: 1000, height: 600 }),
  };
  const [lx, ly] = clientToLocalPoint(fakeWs, { clientX: 620, clientY: 340 }, 1000, 600, null);
  assert.equal(Math.round(lx), 620);
  assert.equal(Math.round(ly), 300);
});

test('zoomGuard and stylesheets prevent browser image callout menu and native drag on icons/thumbnails', () => {
  const win = createMockEventTarget();
  const doc = createMockEventTarget();
  const cleanup = initZoomGuard(doc, win);

  const imgEl = {
    nodeType: 1,
    tagName: 'IMG',
    closest: () => null,
  };
  const thumbWrapEl = {
    nodeType: 1,
    tagName: 'DIV',
    closest: (selector) => (selector.includes('.mything-thumb-wrap') ? thumbWrapEl : null),
  };
  const projectThumbBtn = {
    nodeType: 1,
    tagName: 'BUTTON',
    closest: (selector) => (selector.includes('.project-thumb-btn') ? projectThumbBtn : null),
  };
  const normalDiv = {
    nodeType: 1,
    tagName: 'DIV',
    closest: () => null,
  };

  assert.equal(doc.dispatch('contextmenu', { target: imgEl }), true);
  assert.equal(doc.dispatch('contextmenu', { target: thumbWrapEl }), true);
  assert.equal(doc.dispatch('contextmenu', { target: projectThumbBtn }), true);
  assert.equal(doc.dispatch('contextmenu', { target: normalDiv }), false);

  assert.equal(doc.dispatch('dragstart', { target: imgEl }), true);
  assert.equal(doc.dispatch('dragstart', { target: normalDiv }), false);

  cleanup();
  assert.equal(doc.dispatch('contextmenu', { target: imgEl }), false);
  assert.equal(doc.dispatch('dragstart', { target: imgEl }), false);

  for (const cssPath of [
    'styles/base.css',
    'styles/dock-and-popovers.css',
    'pages/projects.css',
    'pages/settings.css',
  ]) {
    const css = fs.readFileSync(cssPath, 'utf8');
    assert.match(css, /pointer-events:\s*none/);
    assert.match(css, /-webkit-touch-callout:\s*none/);
    assert.match(css, /-webkit-user-drag:\s*none/);
  }

  const myThingsUiSrc = fs.readFileSync('editor/ui/myThingsUI.js', 'utf8');
  assert.match(myThingsUiSrc, /thumb\.draggable\s*=\s*false/);
  assert.match(myThingsUiSrc, /thumb\.addEventListener\('contextmenu'/);
  assert.match(myThingsUiSrc, /thumbWrap\.addEventListener\('contextmenu'/);
});

