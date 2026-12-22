// Where the island's window and its content go when the line lies near a side of the screen.
import { test, expect } from 'vitest';
import { COMPACT_WIDTH, FULL_WIDTH, anchorAt, clampAlongEdge, contentOffset, windowLeft } from '../src/shared/place';

const W = 1536; // a 1920 px laptop at 125 %
/** The middle of content `width` wide on the display. */
function middle(x: number, win: number, width: number, left = 10, right = 10) {
  const a = anchorAt(x, W);
  const base = a.side === 'left' ? 0 : a.side === 'right' ? win : win / 2;
  return windowLeft(x, W, win) + base + contentOffset(a, win, width, left, right);
}

test('the line is drawn exactly where it landed, all along the edge', () => {
  for (let x = 48; x <= W - 48; x += 7) {
    expect(middle(x, COMPACT_WIDTH, 76)).toBeCloseTo(x, 6);
    expect(middle(x, FULL_WIDTH, 76)).toBeCloseTo(x, 6); // and does not jump when the window grows
  }
});

test('the window and the panel always fit on the display', () => {
  for (let x = 48; x <= W - 48; x += 7) {
    for (const [win, width] of [[FULL_WIDTH, 820], [FULL_WIDTH, 648], [COMPACT_WIDTH, 440], [COMPACT_WIDTH, 214]]) {
      const l = windowLeft(x, W, win), m = middle(x, win, width, 58);
      expect(l).toBeGreaterThanOrEqual(0);
      expect(l + win).toBeLessThanOrEqual(W);
      expect(m - width / 2 - 58).toBeGreaterThanOrEqual(l - 1e-6);
      expect(m + width / 2 + 10).toBeLessThanOrEqual(l + win + 1e-6);
    }
  }
});

test('kept on the display; in the middle of a narrow one', () => {
  expect(clampAlongEdge(3, W)).toBe(48);
  expect(clampAlongEdge(5000, W)).toBe(W - 48);
  expect(clampAlongEdge(100, 800)).toBe(400);
  expect(windowLeft(100, 800, 600)).toBe(100);
});
