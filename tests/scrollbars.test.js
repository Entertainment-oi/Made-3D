import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeScrollbarMetrics,
  computeScrollOffsetFromPointer,
  computePanScrollOffset,
} from '../editor/ui/scrollbars.js';

test('computeScrollbarMetrics hides rail when content does not overflow', () => {
  const res = computeScrollbarMetrics({
    scrollOffset: 0,
    clientSize: 400,
    scrollSize: 400,
    trackSize: 394,
  });
  assert.equal(res.visible, false);
  assert.equal(res.thumbSize, 0);
});

test('computeScrollbarMetrics computes proportional thumb size and offset', () => {
  const res = computeScrollbarMetrics({
    scrollOffset: 300,
    clientSize: 300,
    scrollSize: 900,
    trackSize: 300,
    minThumbSize: 28,
  });
  assert.equal(res.visible, true);
  assert.equal(res.thumbSize, 100);
  assert.equal(res.maxScroll, 600);
  assert.equal(res.maxThumbOffset, 200);
  assert.equal(res.thumbOffset, 100);
});

test('computeScrollbarMetrics clamps thumb minimum size on very long content', () => {
  const res = computeScrollbarMetrics({
    scrollOffset: 0,
    clientSize: 200,
    scrollSize: 10000,
    trackSize: 200,
    minThumbSize: 28,
  });
  assert.equal(res.visible, true);
  assert.equal(res.thumbSize, 28);
});

test('computeScrollOffsetFromPointer translates track drag and track click accurately', () => {
  const dragged = computeScrollOffsetFromPointer({
    pointerLocal: 150,
    dragStartOffset: 50,
    trackSize: 300,
    thumbSize: 100,
    maxScroll: 600,
  });
  assert.equal(dragged, 300);

  const clickedEnd = computeScrollOffsetFromPointer({
    pointerLocal: 295,
    dragStartOffset: null,
    trackSize: 300,
    thumbSize: 100,
    maxScroll: 600,
  });
  assert.equal(clickedEnd, 600);
});

test('computePanScrollOffset scrolls down when dragging finger up and clamps to bounds', () => {
  // Dragging finger upward decreases logical Y (negative delta) => scrollTop increases
  assert.equal(
    computePanScrollOffset({ startScrollOffset: 100, deltaPointerCoord: -120, maxScroll: 500 }),
    220
  );
  // Dragging finger downward increases logical Y (positive delta) => scrollTop decreases, clamped at 0
  assert.equal(
    computePanScrollOffset({ startScrollOffset: 50, deltaPointerCoord: 120, maxScroll: 500 }),
    0
  );
  // Clamped at maxScroll
  assert.equal(
    computePanScrollOffset({ startScrollOffset: 420, deltaPointerCoord: -200, maxScroll: 500 }),
    500
  );
});

test('bindScrollbar with showRail: false and touchPanAlways: true omits rail and pans via touch drag in 0-deg mode', async () => {
  const { bindScrollbar } = await import('../editor/ui/scrollbars.js');
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;

  const makeEl = () => {
    const listeners = new Map();
    const classes = new Set();
    return {
      style: {},
      children: [],
      isConnected: true,
      clientWidth: 46,
      clientHeight: 160,
      scrollWidth: 46,
      scrollHeight: 360,
      scrollTop: 0,
      scrollLeft: 0,
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        contains: (n) => classes.has(n),
      },
      addEventListener: (t, fn) => {
        if (!listeners.has(t)) listeners.set(t, new Set());
        listeners.get(t).add(fn);
      },
      removeEventListener: (t, fn) => listeners.get(t)?.delete(fn),
      setPointerCapture: () => {},
      releasePointerCapture: () => {},
      hasPointerCapture: () => false,
      dispatch: (t, ev) => {
        for (const fn of listeners.get(t) || []) fn(ev);
      },
    };
  };

  const appended = [];
  const host = makeEl();
  host.appendChild = (el) => appended.push(el);
  const container = makeEl();
  container.parentElement = host;

  globalThis.document = {
    documentElement: {
      classList: { contains: () => false },
    },
    createElement: () => makeEl(),
  };
  globalThis.window = {
    innerWidth: 390,
    innerHeight: 844,
    getComputedStyle: () => ({ position: 'relative' }),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};

  try {
    const handle = bindScrollbar(container, {
      axis: 'y',
      showRail: false,
      touchPanAlways: true,
    });
    assert.equal(appended.length, 0, 'showRail: false no debe crear ni insertar barra visual');
    assert.equal(container.classList.contains('m3d-no-scrollbar-rail'), true);
    assert.equal(container.classList.contains('m3d-touch-pan'), true);

    container.dispatch('pointerdown', {
      pointerId: 1,
      pointerType: 'touch',
      clientX: 20,
      clientY: 120,
      target: container,
    });
    container.dispatch('pointermove', {
      pointerId: 1,
      pointerType: 'touch',
      clientX: 20,
      clientY: 40,
      preventDefault: () => {},
      stopPropagation: () => {},
    });
    container.dispatch('pointerup', {
      type: 'pointerup',
      pointerId: 1,
      pointerType: 'touch',
      clientX: 20,
      clientY: 40,
    });

    assert.equal(container.scrollTop, 80, 'arrastrar con el dedo hacia arriba debe desplazar scrollTop');
    handle.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
  }
});

test('bindScrollbar supports independent x and y axes on the same container and settings portrait sidebar binds x-axis rail', async () => {
  const fs = await import('node:fs');
  const { bindScrollbar } = await import('../editor/ui/scrollbars.js');
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;

  const makeEl = () => {
    const listeners = new Map();
    const classes = new Set();
    return {
      style: {},
      children: [],
      isConnected: true,
      offsetLeft: 0,
      offsetTop: 0,
      clientWidth: 360,
      clientHeight: 56,
      scrollWidth: 460,
      scrollHeight: 56,
      scrollTop: 0,
      scrollLeft: 0,
      hidden: false,
      className: '',
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        toggle: (n, force) => {
          const on = force === undefined ? !classes.has(n) : Boolean(force);
          if (on) classes.add(n);
          else classes.delete(n);
          return on;
        },
        contains: (n) => classes.has(n),
      },
      setAttribute: () => {},
      appendChild: function (ch) {
        this.children.push(ch);
        ch.parentElement = this;
        return ch;
      },
      remove: function () {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
        }
      },
      addEventListener: (t, fn) => {
        if (!listeners.has(t)) listeners.set(t, new Set());
        listeners.get(t).add(fn);
      },
      removeEventListener: (t, fn) => listeners.get(t)?.delete(fn),
    };
  };

  const host = makeEl();
  const sidebar = makeEl();
  host.appendChild(sidebar);

  globalThis.document = {
    documentElement: { classList: { contains: () => false } },
    body: makeEl(),
    createElement: () => makeEl(),
  };
  globalThis.window = {
    getComputedStyle: () => ({ position: 'relative', display: 'flex', visibility: 'visible', transform: 'none' }),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  globalThis.requestAnimationFrame = (fn) => {
    fn();
    return 1;
  };
  globalThis.cancelAnimationFrame = () => {};

  try {
    const hx = bindScrollbar(sidebar, { axis: 'x', edgeOffset: 2 });
    const hy = bindScrollbar(sidebar, { axis: 'y' });
    hx.sync();
    hy.sync();

    const xRail = host.children.find((ch) => String(ch.className).includes('is-x'));
    const yRail = host.children.find((ch) => String(ch.className).includes('is-y'));
    assert.ok(xRail, 'Debe crear el rail horizontal is-x');
    assert.ok(yRail, 'Debe crear el rail vertical is-y');
    assert.equal(xRail.hidden, false, 'En modo vertical estrecho debe mostrarse la barra horizontal');
    assert.equal(yRail.hidden, true, 'Sin desbordamiento vertical no debe mostrarse la barra vertical');
    assert.equal(sidebar.classList.contains('m3d-has-scrollbar-x'), true);

    // Switch to vertical sidebar (e.g. desktop / landscape)
    sidebar.clientWidth = 224;
    sidebar.scrollWidth = 224;
    sidebar.clientHeight = 200;
    sidebar.scrollHeight = 420;
    hx.sync();
    hy.sync();
    assert.equal(xRail.hidden, true);
    assert.equal(yRail.hidden, false);
    assert.equal(sidebar.classList.contains('m3d-has-scrollbar-x'), false);

    hx.destroy();
    hy.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
  }

  const settingsJs = fs.readFileSync('pages/settings.js', 'utf8');
  assert.match(settingsJs, /bindScrollbars\(\['\.settings-sidebar'\],\s*\{\s*axis:\s*'x'/);
  const settingsCss = fs.readFileSync('pages/settings.css', 'utf8');
  assert.match(settingsCss, /settings-sidebar\.m3d-has-scrollbar\s*\{\s*touch-action:\s*pan-x;/);
  assert.match(settingsCss, /settings-nav\s*\{[\s\S]*?width:\s*max-content;/);
});


