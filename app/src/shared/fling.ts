// Throwing the line: a soft body (a 40-point clay outline, held in shape by shape matching), ported from the
// approved prototype site/public/line-flick.html. It is the prototype's `?embed` behaviour, as in the app: it sticks
// only to the top or the bottom of the screen, and the sides only bounce it. Differences from the prototype are noted
// where they are made. Pure maths (no DOM), so the fling overlay draws it and the tests can run it.

export const N = 40; // points around the outline
/** The tucked line, as the island draws it (the prototype's is 96 x 8 on a phone). */
export const LINE_W = 76;
export const LINE_H = 5;
/** The size it puffs up to once it is torn off the edge (and Blink's face shows). */
export const BALL_R = 23;
/** The island's line touches the screen edge (the prototype's sits 3 px from it). */
export const EDGE_GAP = 0;
/** Pull this far from the edge and it pops off. */
export const TEAR = 64;
/** px/s into a wall: slower bounces, faster splats. */
export const SPLAT_SPEED = 320;

export type FlingEdge = 'top' | 'bottom' | 'left' | 'right';
export type FlingMode = 'dock' | 'drag' | 'fly' | 'splat';

export interface Shape { xs: Float32Array; ys: Float32Array; w: number; h: number }

/** A capsule sampled at equal steps along its outline (a circle is a capsule with w = h). */
export function capsule(w: number, h: number): Shape {
  const r = h / 2, L = Math.max(0, w - h), P = 2 * L + 2 * Math.PI * r;
  const xs = new Float32Array(N), ys = new Float32Array(N);
  const a1 = Math.PI * r / 2;
  for (let i = 0; i < N; i++) {
    const s = P * i / N;
    let x: number, y: number, ang: number;
    if (s < a1) { ang = s / r; x = L / 2 + r * Math.cos(ang); y = r * Math.sin(ang); }
    else if (s < a1 + L) { x = L / 2 - (s - a1); y = r; }
    else if (s < a1 + L + Math.PI * r) { ang = Math.PI / 2 + (s - a1 - L) / r; x = -L / 2 + r * Math.cos(ang); y = r * Math.sin(ang); }
    else if (s < a1 + 2 * L + Math.PI * r) { x = -L / 2 + (s - (a1 + L + Math.PI * r)); y = -r; }
    else { ang = 1.5 * Math.PI + (s - (a1 + 2 * L + Math.PI * r)) / r; x = L / 2 + r * Math.cos(ang); y = r * Math.sin(ang); }
    xs[i] = x; ys[i] = y;
  }
  return { xs, ys, w, h };
}

export const SHAPE = {
  line: capsule(LINE_W, LINE_H),
  ball: capsule(BALL_R * 2, BALL_R * 2),
  puddle: capsule(LINE_W * 1.75, LINE_H * 2.3),
};

/** The overlay's room, in its own pixels. `alongMin`/`alongMax`: where along the top or bottom the island can sit. */
export interface FlingBounds { W: number; H: number; minX: number; maxX: number; minY: number; maxY: number; alongMin: number; alongMax: number }

export interface Drop { x: number; y: number; vx: number; vy: number; r: number; age: number }
export interface Ripple { x: number; y: number; tx: number; ty: number; t: number; size: number }

export class FlingBody {
  px = new Float32Array(N); py = new Float32Array(N); vx = new Float32Array(N); vy = new Float32Array(N);
  /** Rest shape now (it is clay: dents stay a while). */
  rx = new Float32Array(N); ry = new Float32Array(N);
  target: Shape = SHAPE.line;
  restRate = 8;
  /** How far its middle sits from the wall while docked. */
  thick = LINE_H;
  mode: FlingMode = 'dock';
  dock = { edge: 'top' as FlingEdge, pos: 0, slide: 0 };
  /**
   * What it is while docked on its edge before it is torn off: the line, or (picked up by the pill or the face, not
   * in the prototype) that shape. It snaps back into it; once torn off it always comes back as the line.
   */
  dockShape: Shape = SHAPE.line;
  anchored = false; splatT = 0; slowT = 0; homing = false;
  /** 1 = black like Blink; back on an edge it stays black half a second, then turns pink. */
  ink = 1; dockT = 0;
  /** Seconds since it last moved noticeably while docked (for handing back to the island). */
  stillT = 0;
  drops: Drop[] = [];
  ripples: Ripple[] = [];
  finger = { x: 0, y: 0, offx: new Float32Array(N), offy: new Float32Array(N), w: new Float32Array(N) };
  /** A hook for a buzz or a sound when it pops off or splats (none in the app). */
  onSplat: ((speed: number) => void) | null = null;

  constructor(public b: FlingBounds) {}

  minX() { return this.b.minX; } maxX() { return this.b.maxX; } minY() { return this.b.minY; } maxY() { return this.b.maxY; }

  clampAlong(edge: FlingEdge, pos: number): number {
    if (edge === 'top' || edge === 'bottom') {
      // The prototype's limits, and the island's own.
      const lo = Math.max(this.b.alongMin, this.b.minX + LINE_W / 2 + 10), hi = Math.min(this.b.alongMax, this.b.maxX - LINE_W / 2 - 10);
      return lo > hi ? (this.b.minX + this.b.maxX) / 2 : Math.min(hi, Math.max(lo, pos));
    }
    const lo = this.b.minY + LINE_W / 2 + 10, hi = this.b.maxY - LINE_W / 2 - 10;
    return lo > hi ? (this.b.minY + this.b.maxY) / 2 : Math.min(hi, Math.max(lo, pos));
  }

  dockFrame() {
    const d = this.dock, off = EDGE_GAP + this.thick / 2;
    if (d.edge === 'top') return { x: d.pos, y: this.minY() + off, a: 0, nx: 0, ny: 1 };
    if (d.edge === 'bottom') return { x: d.pos, y: this.maxY() - off, a: 0, nx: 0, ny: -1 };
    if (d.edge === 'left') return { x: this.minX() + off, y: d.pos, a: Math.PI / 2, nx: 1, ny: 0 };
    return { x: this.maxX() - off, y: d.pos, a: Math.PI / 2, nx: -1, ny: 0 };
  }

  /**
   * Lays it on an edge as `shape` (the island's line, or its pill), centred at `pos` along the edge. The position is
   * taken as it is (the island is already there), not clamped.
   */
  placeDocked(edge: FlingEdge, pos: number, shape: Shape = SHAPE.line, ink = 0) {
    this.mode = 'dock'; this.dock = { edge, pos, slide: 0 };
    this.dockShape = shape; this.target = shape; this.thick = shape.h; this.homing = false; this.anchored = false;
    this.ink = ink; this.dockT = ink > 0 ? 0 : 1; this.stillT = 0; this.slowT = 0;
    this.rx.set(shape.xs); this.ry.set(shape.ys);
    const f = this.dockFrame(), c = Math.cos(f.a), s = Math.sin(f.a);
    for (let i = 0; i < N; i++) {
      this.px[i] = f.x + c * this.rx[i] - s * this.ry[i];
      this.py[i] = f.y + s * this.rx[i] + c * this.ry[i];
      this.vx[i] = 0; this.vy[i] = 0;
    }
  }

  /** Not on an edge (the island was left in the middle of the screen): loose, as `shape`, centred at (x, y). */
  placeLoose(x: number, y: number, shape: Shape, ink = 1) {
    this.mode = 'fly'; this.dockShape = SHAPE.line; this.target = SHAPE.ball; this.restRate = 12; this.thick = LINE_H;
    this.anchored = false; this.homing = false; this.ink = ink; this.dockT = 0; this.stillT = 0; this.slowT = 0;
    this.rx.set(shape.xs); this.ry.set(shape.ys);
    for (let i = 0; i < N; i++) { this.px[i] = x + this.rx[i]; this.py[i] = y + this.ry[i]; this.vx[i] = 0; this.vy[i] = 0; }
  }

  centroid() {
    let cx = 0, cy = 0, vx = 0, vy = 0;
    for (let i = 0; i < N; i++) { cx += this.px[i]; cy += this.py[i]; vx += this.vx[i]; vy += this.vy[i]; }
    return { cx: cx / N, cy: cy / N, vx: vx / N, vy: vy / N };
  }
  restMean() {
    let mx = 0, my = 0;
    for (let i = 0; i < N; i++) { mx += this.rx[i]; my += this.ry[i]; }
    return { mx: mx / N, my: my / N };
  }
  /** The rotation that best lays the rest shape over the points (2D shape matching). */
  fitAngle(c: { cx: number; cy: number }, m: { mx: number; my: number }) {
    let dot = 0, cross = 0;
    for (let i = 0; i < N; i++) {
      const qx = this.rx[i] - m.mx, qy = this.ry[i] - m.my;
      const rx = this.px[i] - c.cx, ry = this.py[i] - c.cy;
      dot += qx * rx + qy * ry; cross += qx * ry - qy * rx;
    }
    return Math.atan2(cross, dot);
  }
  /** Clay: the dent it just got becomes part of its shape, and fades back out slowly. */
  keepDent(amount: number) {
    const c = this.centroid(), m = this.restMean(), a = this.fitAngle(c, m), co = Math.cos(-a), si = Math.sin(-a);
    for (let i = 0; i < N; i++) {
      const dx = this.px[i] - c.cx, dy = this.py[i] - c.cy;
      const lx = co * dx - si * dy + m.mx, ly = si * dx + co * dy + m.my;
      this.rx[i] += (lx - this.rx[i]) * amount; this.ry[i] += (ly - this.ry[i]) * amount;
    }
  }

  // ---- drops and ripples ----------------------------------------------------------------------
  splash(x: number, y: number, speed: number, tx: number, ty: number, nx: number, ny: number) {
    const count = Math.round(9 + Math.min(18, speed / 90));
    for (let k = 0; k < count; k++) {
      const spread = (Math.random() * 2 - 1);
      const sp = speed * (0.35 + Math.random() * 0.75);
      this.drops.push({
        x: x + nx * 2, y: y + ny * 2,
        vx: tx * spread * sp + nx * sp * (0.15 + Math.random() * 0.55),
        vy: ty * spread * sp + ny * sp * (0.15 + Math.random() * 0.55),
        r: 1.6 + Math.random() * (speed > 900 ? 3.2 : 4.2), age: 0,
      });
    }
    this.ripples.push({ x, y, tx, ty, t: 0, size: Math.min(1, speed / 1400) });
    this.onSplat?.(speed);
  }

  splat(edge: FlingEdge, c: { cx: number; cy: number; vx: number; vy: number }, vn: number) {
    this.mode = 'splat'; this.splatT = 0; this.homing = false; this.slowT = 0;
    const along = edge === 'top' || edge === 'bottom' ? c.cx : c.cy;
    const tang = edge === 'top' || edge === 'bottom' ? c.vx : c.vy;
    this.dock = { edge, pos: this.clampAlong(edge, along), slide: tang * 0.28 };
    this.dockShape = SHAPE.line;
    this.target = SHAPE.puddle; this.restRate = 26; this.thick = SHAPE.puddle.h;
    const f = this.dockFrame();
    const wx = f.x - f.nx * (EDGE_GAP + this.thick / 2), wy = f.y - f.ny * (EDGE_GAP + this.thick / 2);
    const tx = Math.abs(f.ny), ty = Math.abs(f.nx);
    this.splash(edge === 'top' || edge === 'bottom' ? c.cx : wx, edge === 'top' || edge === 'bottom' ? wy : c.cy, vn, tx, ty, f.nx, f.ny);
  }

  // ---- the finger ---------------------------------------------------------------------------------
  /** On it, or within 30 px of it. */
  hit(x: number, y: number): boolean {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < N; i++) {
      x0 = Math.min(x0, this.px[i]); x1 = Math.max(x1, this.px[i]);
      y0 = Math.min(y0, this.py[i]); y1 = Math.max(y1, this.py[i]);
    }
    const pad = 30;
    return x > x0 - pad && x < x1 + pad && y > y0 - pad && y < y1 + pad;
  }
  press(x: number, y: number) {
    const f = this.finger;
    f.x = x; f.y = y;
    this.anchored = this.mode === 'dock' || this.mode === 'splat';
    this.mode = 'drag'; this.homing = false; this.slowT = 0;
    const sigma = this.anchored ? 34 : 30;
    for (let i = 0; i < N; i++) {
      const ox = this.px[i] - x, oy = this.py[i] - y;
      f.offx[i] = ox; f.offy[i] = oy;
      f.w[i] = Math.exp(-(ox * ox + oy * oy) / (2 * sigma * sigma));
    }
  }
  move(x: number, y: number) { this.finger.x = x; this.finger.y = y; }
  /** Let go with the finger's velocity (px/s, measured by whoever saw the pointer). */
  release(vx: number, vy: number) {
    const sp = Math.hypot(vx, vy), cap = 4200;
    if (sp > cap) { vx *= cap / sp; vy *= cap / sp; }
    if (this.anchored && sp < 700) {
      // Not pulled off: it snaps back onto its edge.
      this.mode = 'dock'; this.target = this.dockShape; this.restRate = 9; this.dock.slide = 0;
      return;
    }
    this.launch(vx, vy);
  }
  launch(vx: number, vy: number) {
    this.target = SHAPE.ball; this.restRate = 11; this.dockShape = SHAPE.line;
    this.mode = 'fly'; this.anchored = false; this.slowT = 0; this.homing = false; this.thick = LINE_H;
    for (let i = 0; i < N; i++) { this.vx[i] = vx + this.vx[i] * 0.25; this.vy[i] = vy + this.vy[i] * 0.25; }
  }

  // ---- one physics step ------------------------------------------------------------------------------
  step(h: number) {
    // The rest shape drifts toward what it should be: line, ball or puddle.
    const k = 1 - Math.exp(-this.restRate * h);
    for (let i = 0; i < N; i++) {
      this.rx[i] += (this.target.xs[i] - this.rx[i]) * k;
      this.ry[i] += (this.target.ys[i] - this.ry[i]) * k;
    }

    const c = this.centroid();
    const m = this.restMean();

    if (this.mode === 'splat') {
      this.splatT += h;
      if (this.splatT > 0.15) { this.mode = 'dock'; this.target = SHAPE.line; this.restRate = 6.5; }
    }
    // Black like Blink while loose; once it is back on an edge it stays black for half a second, then turns pink.
    // (Picked up by the pill and put back, it stays the black pill.)
    if (this.mode === 'fly' || (this.mode === 'drag' && !this.anchored)) { this.ink = 1; this.dockT = 0; }
    else if (this.mode === 'dock' || this.mode === 'splat') {
      this.dockT += h;
      if (this.dockT > 0.5 && this.dockShape === SHAPE.line) this.ink = Math.max(0, this.ink - h / 0.35);
    }
    if (this.mode === 'dock' || this.mode === 'splat') {
      this.thick += (this.target.h - this.thick) * (1 - Math.exp(-7 * h));
      const d = this.dock;
      d.pos = this.clampAlong(d.edge, d.pos + d.slide * h);
      d.slide *= Math.exp(-5 * h);
    }

    let goalA = 0, gx0 = 0, gy0 = 0, stretch = 0, ux = 0, uy = 0;
    const docked = this.mode === 'dock' || this.mode === 'splat';
    if (docked) {
      const f = this.dockFrame(); gx0 = f.x; gy0 = f.y; goalA = f.a;
    } else {
      gx0 = c.cx; gy0 = c.cy; goalA = this.fitAngle(c, m);
      if (this.mode === 'fly') {
        const sp = Math.hypot(c.vx, c.vy);
        if (sp > 1) { stretch = Math.min(sp / 2600, 0.32); ux = c.vx / sp; uy = c.vy / sp; }
      }
    }
    const co = Math.cos(goalA), si = Math.sin(goalA);

    // Pulling it off its edge: how far the finger is from where the line sits. (For the wider pill: from the nearest
    // point of its middle, so grabbing it by an end does not tear it off at once. For the line this is its middle.)
    const finger = this.finger;
    let anchorPull = 0;
    if (this.mode === 'drag' && this.anchored) {
      const f = this.dockFrame();
      const half = Math.max(0, (this.dockShape.w - LINE_W) / 2);
      const nearX = f.a === 0 ? Math.max(f.x - half, Math.min(f.x + half, finger.x)) : f.x;
      const nearY = f.a === 0 ? f.y : Math.max(f.y - half, Math.min(f.y + half, finger.y));
      const dist = Math.hypot(finger.x - nearX, finger.y - nearY);
      if (dist > TEAR) {
        this.anchored = false; this.target = SHAPE.ball; this.restRate = 12; this.thick = LINE_H; this.dockShape = SHAPE.line;
      } else {
        anchorPull = 1;
      }
    }
    const f0 = anchorPull ? this.dockFrame() : null;
    const fc = f0 ? Math.cos(f0.a) : 1, fs = f0 ? Math.sin(f0.a) : 0;

    const Kshape = docked ? 620 : this.mode === 'drag' ? 420 : 520;
    const Dshape = docked ? 24 : 9;
    const homeAcc = this.homing ? this.nearestWallPush(c) : null;
    const anchorShape = this.dockShape;

    for (let i = 0; i < N; i++) {
      const qx = this.rx[i] - (docked ? 0 : m.mx), qy = this.ry[i] - (docked ? 0 : m.my);
      let ox = co * qx - si * qy, oy = si * qx + co * qy;
      if (stretch) {
        const along = ox * ux + oy * uy;
        const px = ox - along * ux, py = oy - along * uy;
        ox = ux * along * (1 + stretch) + px / (1 + stretch);
        oy = uy * along * (1 + stretch) + py / (1 + stretch);
      }
      const gx = gx0 + ox, gy = gy0 + oy;
      const rvx = docked ? this.vx[i] : this.vx[i] - c.vx, rvy = docked ? this.vy[i] : this.vy[i] - c.vy;
      let ax = (gx - this.px[i]) * Kshape - rvx * Dshape;
      let ay = (gy - this.py[i]) * Kshape - rvy * Dshape;

      if (this.mode === 'drag') {
        const w = finger.w[i];
        const Kf = 2600 * w;
        ax += (finger.x + finger.offx[i] - this.px[i]) * Kf - this.vx[i] * 30 * w;
        ay += (finger.y + finger.offy[i] - this.py[i]) * Kf - this.vy[i] * 30 * w;
        if (f0) {
          // The far end stays stuck to the edge, so the line stretches like pulled clay.
          const lx = anchorShape.xs[i], ly = anchorShape.ys[i];
          const dx = f0.x + fc * lx - fs * ly, dy = f0.y + fs * lx + fc * ly;
          const Ka = 520 * (1 - w);
          ax += (dx - this.px[i]) * Ka - this.vx[i] * 14 * (1 - w);
          ay += (dy - this.py[i]) * Ka - this.vy[i] * 14 * (1 - w);
        }
      }
      if (homeAcc) { ax += homeAcc.x; ay += homeAcc.y; }

      this.vx[i] += ax * h; this.vy[i] += ay * h;
      if (this.mode === 'fly') { const dr = Math.exp(-0.45 * h); this.vx[i] *= dr; this.vy[i] *= dr; }
      this.px[i] += this.vx[i] * h; this.py[i] += this.vy[i] * h;
    }

    // Walls.
    const after = this.centroid();
    if (this.mode === 'fly') {
      let best: { edge: FlingEdge; vn: number } | null = null;
      const test = (edge: FlingEdge, crossed: boolean, vn: number) => { if (crossed && (!best || vn > best.vn)) best = { edge, vn }; };
      let L = false, R = false, T = false, B = false;
      for (let i = 0; i < N; i++) {
        if (this.px[i] < this.minX()) L = true;
        if (this.px[i] > this.maxX()) R = true;
        if (this.py[i] < this.minY()) T = true;
        if (this.py[i] > this.maxY()) B = true;
      }
      test('top', T, -after.vy); test('bottom', B, after.vy);
      const hit = best as { edge: FlingEdge; vn: number } | null;
      if (!hit && (L || R)) { this.clampWalls(0.5); this.keepDent(0.3); } // the sides only bounce it, as in the app
      if (hit && (hit.vn > SPLAT_SPEED || this.homing)) {
        this.clampWalls(0.0);
        this.splat(hit.edge, after, Math.max(hit.vn, 260));
        return;
      }
      if (hit) {
        this.clampWalls(0.3);
        this.keepDent(Math.min(0.6, 0.15 + hit.vn / SPLAT_SPEED * 0.45));
      }
      const sp = Math.hypot(after.vx, after.vy);
      this.slowT = sp < 45 ? this.slowT + h : 0;
      if (this.slowT > 0.9) this.homing = true;
    } else {
      this.clampWalls(0);
    }

    // Still on its edge? (Only for handing it back to the island; not in the prototype.)
    if (this.mode === 'dock') {
      let vmax = 0;
      for (let i = 0; i < N; i++) vmax = Math.max(vmax, Math.abs(this.vx[i]), Math.abs(this.vy[i]));
      this.stillT = vmax < 4 && Math.abs(this.thick - this.target.h) < 0.05 && Math.abs(this.dock.slide) < 1 ? this.stillT + h : 0;
    } else {
      this.stillT = 0;
    }
  }

  clampWalls(bounce: number) {
    for (let i = 0; i < N; i++) {
      if (this.px[i] < this.minX()) { this.px[i] = this.minX(); if (this.vx[i] < 0) this.vx[i] *= -bounce; this.vy[i] *= 0.92; }
      if (this.px[i] > this.maxX()) { this.px[i] = this.maxX(); if (this.vx[i] > 0) this.vx[i] *= -bounce; this.vy[i] *= 0.92; }
      if (this.py[i] < this.minY()) { this.py[i] = this.minY(); if (this.vy[i] < 0) this.vy[i] *= -bounce; this.vx[i] *= 0.92; }
      if (this.py[i] > this.maxY()) { this.py[i] = this.maxY(); if (this.vy[i] > 0) this.vy[i] *= -bounce; this.vx[i] *= 0.92; }
    }
  }

  /** Left lying in the middle, it creeps to the nearest edge (the top or the bottom, as in the app). */
  nearestWallPush(c: { cx: number; cy: number }) {
    const up = c.cy - this.minY(), down = this.maxY() - c.cy;
    return { x: 0, y: (up < down ? -1 : 1) * 1100 };
  }

  stepDrops(h: number) {
    const f = this.dockFrame();
    const tx = Math.cos(f.a), ty = Math.sin(f.a);
    const drops = this.drops;
    for (let k = drops.length - 1; k >= 0; k--) {
      const p = drops[k];
      p.age += h;
      const dr = Math.exp(-3.2 * h);
      p.vx *= dr; p.vy *= dr;
      if (p.age > 0.32 && (this.mode === 'dock' || this.mode === 'splat')) {
        // Drops crawl back into the line.
        let along = (p.x - f.x) * tx + (p.y - f.y) * ty;
        along = Math.max(-LINE_W / 2, Math.min(LINE_W / 2, along));
        const gx = f.x + tx * along, gy = f.y + ty * along;
        const pull = 30 + (p.age - 0.32) * 260;
        p.vx += (gx - p.x) * pull * h - p.vx * 3 * h;
        p.vy += (gy - p.y) * pull * h - p.vy * 3 * h;
        if (Math.hypot(gx - p.x, gy - p.y) < LINE_H / 2 + 1) {
          this.nudge(p.x, p.y, p.r);
          drops.splice(k, 1);
          continue;
        }
      }
      p.x += p.vx * h; p.y += p.vy * h;
      if (p.x < this.minX() + p.r) { p.x = this.minX() + p.r; p.vx = Math.abs(p.vx) * 0.2; }
      if (p.x > this.maxX() - p.r) { p.x = this.maxX() - p.r; p.vx = -Math.abs(p.vx) * 0.2; }
      if (p.y < this.minY() + p.r) { p.y = this.minY() + p.r; p.vy = Math.abs(p.vy) * 0.2; }
      if (p.y > this.maxY() - p.r) { p.y = this.maxY() - p.r; p.vy = -Math.abs(p.vy) * 0.2; }
      if (p.age > 4) drops.splice(k, 1);
    }
    for (let k = this.ripples.length - 1; k >= 0; k--) { this.ripples[k].t += h; if (this.ripples[k].t > 0.55) this.ripples.splice(k, 1); }
  }

  /** A drop landing back in the line makes it wobble a little where it lands. */
  nudge(x: number, y: number, r: number) {
    let best = 0, bd = Infinity;
    for (let i = 0; i < N; i++) { const d = (this.px[i] - x) ** 2 + (this.py[i] - y) ** 2; if (d < bd) { bd = d; best = i; } }
    const f = this.dockFrame();
    for (let j = -2; j <= 2; j++) {
      const i = (best + j + N) % N, s = (3 - Math.abs(j)) * r * 9;
      this.vx[i] += f.nx * s; this.vy[i] += f.ny * s;
    }
  }

  /**
   * Back on its edge and looking exactly like the island's line (or its pill) again: no drops left, done turning
   * pink, and still. The island can take over from here without a visible change.
   */
  settled(): boolean {
    if (this.mode !== 'dock' || this.drops.length || this.ripples.length) return false;
    if (this.dockShape === SHAPE.line && this.ink > 0) return false;
    return this.stillT > 0.12;
  }

  /** 0..1: how round it is now (Blink's face shows on the ball only). */
  roundness(): number {
    if (this.dockShape !== SHAPE.line) return 0; // the pill, still on its edge
    let r0 = Infinity, r1 = -Infinity;
    for (let i = 0; i < N; i++) { r0 = Math.min(r0, this.ry[i]); r1 = Math.max(r1, this.ry[i]); }
    return Math.max(0, Math.min(1, ((r1 - r0) - LINE_H * 1.6) / (BALL_R * 2 - LINE_H * 1.6)));
  }
}

/**
 * How fast the pointer was moving when it let go (px/s), as the prototype measures it: over its moves in the last
 * 110 ms (at least 16 ms apart). Held still before letting go, it is not thrown.
 */
export function flingSpeed(trail: { x: number; y: number; t: number }[], at: number): { vx: number; vy: number } {
  const h = trail.filter((p) => at - p.t < 110);
  if (h.length < 2) return { vx: 0, vy: 0 };
  const a = h[0], b = h[h.length - 1], dt = Math.max(16, b.t - a.t) / 1000;
  return { vx: (b.x - a.x) / dt, vy: (b.y - a.y) / dt };
}

/** The fixed physics step and the frame loop's limits, as in the prototype. */
export const H_STEP = 1 / 240;
export const MAX_STEPS = 16;
