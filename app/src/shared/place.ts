// Where the island sits along its edge. The line can lie anywhere (it stays where it was thrown), but the panel is wide:
// near a side of the screen the island's window is laid against that side, and the page puts its content inside it.
// Measuring from that side means nothing jumps when the window grows for the panel or shrinks again.

/** The island window's widths: grown for the panel, and closed. */
export const FULL_WIDTH = 940;
export const COMPACT_WIDTH = 600;
/** The line's middle stays this far from the sides (as the throw does: half the line and 10 px). */
export const SIDE_GAP = 48;

/** `side`: what the island window is laid against. `offset`: the line's middle from there (from the window's middle for `center`). */
export interface Anchor { side: 'left' | 'center' | 'right'; offset: number }

/** The line's middle, kept on a display `W` wide. */
export function clampAlongEdge(x: number, W: number): number {
  return W <= FULL_WIDTH ? W / 2 : Math.min(W - SIDE_GAP, Math.max(SIDE_GAP, x));
}

export function anchorAt(x: number, W: number): Anchor {
  if (W <= FULL_WIDTH) return { side: 'center', offset: 0 };
  if (x < FULL_WIDTH / 2) return { side: 'left', offset: x };
  if (x > W - FULL_WIDTH / 2) return { side: 'right', offset: x - W };
  return { side: 'center', offset: 0 };
}

/** The left edge of the island's window, `width` wide, on its display. */
export function windowLeft(x: number, W: number, width: number): number {
  const { side } = anchorAt(x, W);
  return side === 'left' ? 0 : side === 'right' ? W - width : (W <= FULL_WIDTH ? W / 2 : x) - width / 2;
}

/**
 * The middle of content `width` wide inside a window `win` wide, from the anchor's side: at the line's own place, or as
 * near to it as fits with `left` and `right` px free beside it.
 */
export function contentOffset(a: Anchor, win: number, width: number, left: number, right: number): number {
  const base = a.side === 'left' ? 0 : a.side === 'right' ? win : win / 2;
  const lo = left + width / 2, hi = win - right - width / 2;
  if (lo > hi) return a.side === 'center' ? 0 : win / 2 - base;
  return Math.min(hi, Math.max(lo, base + a.offset)) - base;
}
