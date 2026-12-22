import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { FlingBody, H_STEP, SHAPE, capsule, flingSpeed, LINE_H, type FlingBounds } from '../src/shared/fling';

// A 1920 x 1080 display with a 40 px taskbar; the line can lie anywhere along an edge.
const B: FlingBounds = { W: 1920, H: 1080, minX: 0, maxX: 1920, minY: 0, maxY: 1040, alongMin: 48, alongMax: 1872 };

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

/**
 * The approved prototype's own physics, cut out of site/public/line-flick.html and run as it is (as ?embed), with only
 * its sizes set to the app's line. The app must do exactly what it does.
 */
function prototype(clock: { t: number }) {
  const html = fs.readFileSync(path.join(__dirname, '../../site/public/line-flick.html'), 'utf8').replace(/\r\n/g, '\n');
  const from = html.indexOf('  const N = 40;'), to = html.indexOf('  // ---- drawing');
  let src = html.slice(from, to);
  const swap = (a: string, b: string) => { expect(src.split(a).length).toBe(2); src = src.replace(a, b); };
  swap('LINE_W = 96, LINE_H = 8', 'LINE_W = 76, LINE_H = 5');
  swap('EDGE_GAP = 3', 'EDGE_GAP = 0');
  swap('let W = 0, H = 0', 'let W = 1920, H = 1040');
  const on: Record<string, (e: object) => void> = {};
  const canvas = { addEventListener: (n: string, f: (e: object) => void) => { on[n] = f; }, setPointerCapture() {} };
  const p = new Function('canvas', 'performance', 'EMBED', 'window', 'document', 'navigator',
    src + '; return { body, step, stepDrops, placeDocked, drops };')(canvas, { now: () => clock.t }, true, {}, {}, {});
  return { ...p, on };
}
function seeded() {
  let s = 7;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}

describe('the same as the approved prototype, step for step', () => {
  // Where the finger goes from the line at the top, how long the pull takes and how long it is then held still.
  const cases: [string, number, number, number, number][] = [
    ['a short pull that snaps back', 970, 45, 300, 200],
    ['a hard throw down', 1060, 260, 120, 0],
    ['a quick flick that never tore off', 960, 55, 40, 0],
    ['a sideways throw against the side', 1700, 300, 200, 0],
    ['a gentle throw that bounces', 990, 150, 700, 0],
    ['torn off and let go still', 1200, 300, 500, 300],
  ];
  it.each(cases)('%s', (_name, x1, y1, ms, hold) => {
    const clock = { t: 1000 };
    const p = prototype(clock);
    const b = new FlingBody({ ...B, H: 1040 });
    p.placeDocked('top');
    p.body.ink = 0; p.body.dockT = 1;
    b.placeDocked('top', 960, SHAPE.line, 0);
    const tick = () => {
      for (const f of [() => { p.step(H_STEP); p.stepDrops(H_STEP); }, () => { b.step(H_STEP); b.stepDrops(H_STEP); }]) {
        const random = vi.spyOn(Math, 'random').mockImplementation(seeded());
        f();
        random.mockRestore();
      }
      clock.t += H_STEP * 1000;
    };
    const ev = (x: number, y: number) => ({ pointerId: 1, clientX: x, clientY: y });
    const trail = [{ x: 960, y: 2, t: clock.t }];
    p.on.pointerdown(ev(960, 2));
    b.press(960, 2);
    const steps = Math.round(ms / 1000 / H_STEP);
    for (let i = 1; i <= steps; i++) {
      tick();
      const x = 960 + (x1 - 960) * i / steps, y = 2 + (y1 - 2) * i / steps;
      p.on.pointermove(ev(x, y));
      b.move(x, y);
      trail.push({ x, y, t: clock.t });
      while (trail.length > 2 && clock.t - trail[0].t > 90) trail.shift();
    }
    for (let i = 0; i < hold / 1000 / H_STEP; i++) tick();
    p.on.pointerup(ev(x1, y1));
    const v = flingSpeed(trail, clock.t);
    b.release(v.vx, v.vy);
    let off = 0;
    for (let i = 0; i < 6 / H_STEP; i++) {
      tick();
      if (b.mode !== p.body.mode || b.dock.edge !== p.body.dock.edge || b.drops.length !== p.drops.length) off = Infinity;
      for (let k = 0; k < b.px.length; k++) off = Math.max(off, Math.abs(b.px[k] - p.body.px[k]), Math.abs(b.py[k] - p.body.py[k]));
      off = Math.max(off, Math.abs(b.ink - p.body.ink));
    }
    expect(off).toBeLessThan(0.01);
    // And it never blows up.
    expect(Math.max(...b.px) - Math.min(...b.px)).toBeLessThan(200);
  });
});

it('thrown at the top near a side, it becomes the line right there', () => {
  const b = new FlingBody(B);
  b.placeDocked('bottom', 960, SHAPE.line, 0);
  b.press(960, 1038);
  pull(b, 960, 1038, 300, 500, 200);
  b.release(-100, -2500);
  expect(runUntilSettled(b)).toBeLessThan(8);
  expect(b.dock.edge).toBe('top');
  expect(b.dock.pos).toBeLessThan(330);
});

it('it can be caught again in flight, and thrown again', () => {
  const b = new FlingBody(B);
  b.placeDocked('top', 960, SHAPE.line, 0);
  b.press(960, 2);
  pull(b, 960, 2, 960, 300, 200);
  b.release(0, 600);
  for (let i = 0; i < 40; i++) b.step(H_STEP);
  const c = b.centroid();
  expect(b.hit(c.cx + 40, c.cy)).toBe(true);
  expect(b.hit(c.cx + 200, c.cy)).toBe(false);
  b.press(c.cx, c.cy);
  expect(b.anchored).toBe(false);
  b.release(0, -2000);
  expect(runUntilSettled(b)).toBeLessThan(8);
  expect(b.dock.edge).toBe('top');
});
