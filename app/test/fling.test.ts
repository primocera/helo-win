import { describe, expect, it } from 'vitest';
import { FlingBody, H_STEP, SHAPE, capsule, LINE_H, type FlingBounds } from '../src/shared/fling';

// A 1920 x 1080 display with a 40 px taskbar; the island stays 470 px from the sides (its panel must fit).
const B: FlingBounds = { W: 1920, H: 1080, minX: 0, maxX: 1920, minY: 0, maxY: 1040, alongMin: 470, alongMax: 1450 };

/** Runs the body until it settles (or gives up after `max` seconds). Returns the seconds it took. */
function runUntilSettled(b: FlingBody, max = 12): number {
  for (let t = 0; t < max; t += H_STEP) {
    b.step(H_STEP);
    b.stepDrops(H_STEP);
    if (b.settled()) return t;
  }
  return Infinity;
}

/** Pulls the finger from (x0, y0) to (x1, y1) over `ms`, stepping the physics as it goes. */
function pull(b: FlingBody, x0: number, y0: number, x1: number, y1: number, ms: number) {
  const steps = Math.round(ms / 1000 / H_STEP);
  for (let i = 1; i <= steps; i++) {
    b.move(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps);
    b.step(H_STEP);
    b.stepDrops(H_STEP);
  }
}

describe('throwing the line', () => {
  it('a short slow pull snaps back onto its edge, pink, where it was', () => {
    const b = new FlingBody(B);
    b.placeDocked('top', 960, SHAPE.line, 0);
    b.press(960, 2);
    pull(b, 960, 2, 970, 40, 300);
    expect(b.anchored).toBe(true);
    // Stretched like clay: the part under the finger follows it, the ends lag behind toward the edge.
    expect(Math.max(...b.py)).toBeGreaterThan(38);
    expect(Math.min(...b.py)).toBeLessThan(36);
    b.release(0, 0);
    expect(runUntilSettled(b)).toBeLessThan(6);
    expect(b.dock.edge).toBe('top');
    expect(b.dock.pos).toBeCloseTo(960, 0);
    expect(b.ink).toBe(0);
    expect(b.roundness()).toBe(0);
  });

  it('pulled past the tear distance it pops off, turns black and puffs into a ball', () => {
    const b = new FlingBody(B);
    b.placeDocked('top', 960, SHAPE.line, 0);
    b.press(960, 2);
    pull(b, 960, 2, 960, 120, 250);
    expect(b.anchored).toBe(false);
    expect(b.ink).toBe(1);
    pull(b, 960, 120, 960, 140, 400);
    expect(b.roundness()).toBeGreaterThan(0.8);
  });

  it('thrown down hard it splats on the bottom edge and becomes the line there', () => {
    const b = new FlingBody(B);
    b.placeDocked('top', 960, SHAPE.line, 0);
    b.press(960, 2);
    pull(b, 960, 2, 1000, 200, 150);
    b.release(300, 2600);
    let splatted = false;
    for (let t = 0; t < 2 && !splatted; t += H_STEP) {
      b.step(H_STEP);
      b.stepDrops(H_STEP);
      if (b.mode === 'splat') splatted = true;
    }
    expect(splatted).toBe(true);
    expect(b.drops.length).toBeGreaterThan(8);
    expect(runUntilSettled(b)).toBeLessThan(8);
    expect(b.dock.edge).toBe('bottom');
    expect(b.dock.pos).toBeGreaterThan(1000);
    expect(b.dock.pos).toBeLessThanOrEqual(1450);
    // The line sits on the island's bottom edge (above the taskbar), as thick as the island's line.
    expect(b.thick).toBeCloseTo(LINE_H, 1);
    expect(Math.max(...b.py)).toBeLessThanOrEqual(1040.5);
    expect(b.ink).toBe(0);
  });

  it('the sides only bounce it: thrown sideways it still ends on the top or the bottom', () => {
    const b = new FlingBody(B);
    b.placeDocked('top', 960, SHAPE.line, 0);
    b.press(960, 2);
    pull(b, 960, 2, 960, 400, 300);
    b.release(3000, 0);
    expect(runUntilSettled(b, 20)).toBeLessThan(20);
    expect(['top', 'bottom']).toContain(b.dock.edge);
  });

  it('torn off and let go slowly in the middle, it creeps to the nearest edge', () => {
    const b = new FlingBody(B);
    b.placeDocked('bottom', 960, SHAPE.line, 0);
    b.press(960, 1038);
    pull(b, 960, 1038, 1200, 700, 1200);
    b.release(0, 0);
    expect(runUntilSettled(b, 20)).toBeLessThan(20);
    expect(b.dock.edge).toBe('bottom');
    expect(b.dock.pos).toBeGreaterThan(1100);
  });

  it('picked up by the pill and put back, it stays the black pill without a face', () => {
    const pill = capsule(214, 34);
    const b = new FlingBody(B);
    b.placeDocked('top', 960, pill, 1);
    b.press(1050, 17); // near the pill's right end: does not tear off at once
    pull(b, 1050, 17, 1055, 50, 200);
    expect(b.anchored).toBe(true);
    b.release(0, 0);
    expect(runUntilSettled(b)).toBeLessThan(6);
    expect(b.dockShape).toBe(pill);
    expect(b.ink).toBe(1);
    expect(b.roundness()).toBe(0);
  });
});
