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
