// A pile of snow as a heightfield: one height per column, in pixels. Pure (no DOM), so the rules can be
// tested: flakes add to it, it slides off slopes steeper than the angle of repose (and off open ends),
// and the bulldozer and the snowmen take real snow out of it. Amounts of snow are areas in square
// pixels (height times column width), so whatever is taken out can be put back somewhere else.

/** The snow that tumbles down for a snowman when there is no pile: clumps of `each` (an area), up to `spread` px off. */
export const SHOWER = { clumps: 44, each: 40, spread: 26 };

export interface RelaxResult {
  /** How much height moved in this pass (0 when the pile is at rest). */
  moved: number;
  /** Snow that slid off the left and right ends (only where an end is open), as areas. */
  offL: number;
  offR: number;
}

/** Smooth noise in [-1, 1] along x (in pixels): a few long and short waves, mounds and lumps. */
export function moundNoise(x: number, ph: readonly number[]): number {
  return 0.5 * Math.sin(x / 173 + ph[0]) + 0.3 * Math.sin(x / 61 + ph[1]) + 0.2 * Math.sin(x / 27 + ph[2]);
}

/**
 * How much of each landing flake stays at each column: uneven mounds, and a drift that thickens toward
 * the leeward end (`lee` 1 = the right end, -1 = the left). `endBias` is how much thicker that end gets;
 * `base` and `swing` set the spread of the mounds.
 */
export function driftProfile(n: number, col: number, lee: number, ph: readonly number[], endBias: number, base = 0.62, swing = 0.38): Float32Array {
  const p = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const u = n > 1 ? i / (n - 1) : 0.5;
    const toward = lee > 0 ? u : 1 - u; // 0 at the windward end, 1 at the leeward end
    const ramp = Math.max(0, (toward - 0.55) / 0.45);
    p[i] = Math.max(0.12, base + swing * moundNoise(i * col, ph) + endBias * ramp * ramp);
  }
  return p;
}

export class SnowField {
  h: Float32Array;
  /** Per column: how much of a landing flake stays there (see driftProfile). */
  profile: Float32Array;
  /** Per column: share of `cap` that column fills up to, so a full pile keeps its mounds. */
  capScale: Float32Array;
  /** Set where the bulldozer scraped; the pile draws tread marks there until new snow covers them. */
  scraped: Uint8Array;
  /** The changed column range since the pile was last drawn (lo > hi: nothing changed). */
  dirtyLo = Infinity;
  dirtyHi = -Infinity;

  constructor(n: number, readonly col: number, public cap: number, profile?: Float32Array) {
    this.h = new Float32Array(n);
    this.scraped = new Uint8Array(n);
    this.profile = profile && profile.length === n ? profile : new Float32Array(n).fill(1);
    this.capScale = new Float32Array(n);
    this.setProfile(this.profile);
  }

  get n() { return this.h.length; }
  /** No column ever holds more than this, whatever is pushed or dropped on it. */
  get hard() { return this.cap * 1.3; }

  setProfile(p: Float32Array) {
    this.profile = p;
    let max = 0;
    for (let i = 0; i < p.length; i++) max = Math.max(max, p[i]);
    for (let i = 0; i < p.length; i++) this.capScale[i] = max > 0 ? 0.45 + 0.55 * (p[i] / max) : 1;
    this.markAll();
  }

  mark(lo: number, hi: number) {
    if (lo < this.dirtyLo) this.dirtyLo = Math.max(0, lo);
    if (hi > this.dirtyHi) this.dirtyHi = Math.min(this.n - 1, hi);
  }
  markAll() { this.mark(0, this.n - 1); }
  clearDirty() { this.dirtyLo = Infinity; this.dirtyHi = -Infinity; }
  get dirty() { return this.dirtyLo <= this.dirtyHi; }

  /** All the snow in the pile, as an area. */
  total(): number {
    let s = 0;
    for (let i = 0; i < this.h.length; i++) s += this.h[i];
    return s * this.col;
  }

  /** The surface height at x (pixels from the pile's left end), between column centres. */
  heightAt(x: number): number {
    const n = this.h.length;
    if (!n) return 0;
    const f = x / this.col - 0.5;
    const i = Math.floor(f);
    if (i < 0) return this.h[0];
    if (i >= n - 1) return this.h[n - 1];
    const t = f - i;
    return this.h[i] * (1 - t) + this.h[i + 1] * t;
  }

  /** The height averaged over x ± r, for things standing in the snow (so they do not jitter on lumps). */
  heightNear(x: number, r: number): number {
    return (this.heightAt(x - r) + this.heightAt(x) * 2 + this.heightAt(x + r)) / 4;
  }

  /**
   * A flake (or several) lands at x: `amt` pixels of height in all, spread over a few columns, more where
   * the drift profile says, and less the closer a column is to full. Returns the area that stayed.
   */
  deposit(x: number, amt: number): number {
    const W = [0.05, 0.1, 0.2, 0.3, 0.2, 0.1, 0.05];
    const c = Math.floor(x / this.col);
    let added = 0;
    for (let j = -3; j <= 3; j++) {
      const k = c + j;
      if (k < 0 || k >= this.h.length) continue;
      const top = this.cap * this.capScale[k];
      const room = 1 - this.h[k] / top;
      if (room <= 0) continue;
      const a = Math.min(top - this.h[k], amt * W[j + 3] * this.profile[k] * Math.min(1, room * 3));
      this.h[k] += a;
      added += a;
    }
    this.mark(c - 4, c + 4);
    return added * this.col;
  }

  /**
   * Puts `area` of snow back around x (a clump landing, the heap ahead of the blade), spread over
   * `spread` columns either side, up to the hard limit (or `limit`, if lower). Returns the area that did not fit.
   */
  add(x: number, area: number, spread = 2, limit = Infinity): number {
    if (area <= 0) return 0;
    const c = Math.floor(x / this.col);
    let wsum = 0;
    for (let j = -spread; j <= spread; j++) { const k = c + j; if (k >= 0 && k < this.h.length) wsum += spread + 1 - Math.abs(j); }
    if (wsum === 0) return area;
    const hard = Math.min(this.hard, limit);
    let left = area / this.col;
    for (let j = -spread; j <= spread; j++) {
      const k = c + j;
      if (k < 0 || k >= this.h.length) continue;
      const want = (area / this.col) * (spread + 1 - Math.abs(j)) / wsum;
      const a = Math.max(0, Math.min(want, hard - this.h[k]));
      this.h[k] += a;
      left -= a;
    }
    this.mark(c - spread - 1, c + spread + 1);
    return Math.max(0, left) * this.col;
  }

  /** Everything above `floor` in columns i0..i1 (inclusive) comes out. Returns the area taken. */
  take(i0: number, i1: number, floor: number): number {
    const a = Math.max(0, Math.min(i0, i1)), b = Math.min(this.h.length - 1, Math.max(i0, i1));
    let s = 0;
    for (let i = a; i <= b; i++) {
      if (this.h[i] > floor) { s += this.h[i] - floor; this.h[i] = floor; }
      this.scraped[i] = 1;
    }
    if (a <= b) this.mark(a - 1, b + 1);
    return s * this.col;
  }

  /** The snow above `floor` within r pixels of x, as an area. */
  available(x: number, r: number, floor: number): number {
    const a = Math.max(0, Math.floor((x - r) / this.col)), b = Math.min(this.h.length - 1, Math.floor((x + r) / this.col));
    let s = 0;
    for (let i = a; i <= b; i++) s += Math.max(0, this.h[i] - floor);
    return s * this.col;
  }

  /**
   * Digs up to `area` of snow from around x, deepest in the middle (a bowl r pixels wide either side),
   * never below `floor`. Returns the area actually dug.
   */
  dig(x: number, r: number, area: number, floor: number): number {
    const a = Math.max(0, Math.floor((x - r) / this.col)), b = Math.min(this.h.length - 1, Math.floor((x + r) / this.col));
    let got = 0;
    for (let pass = 0; pass < 4 && got < area - 1e-6; pass++) {
      let wsum = 0;
      for (let i = a; i <= b; i++) {
        if (this.h[i] <= floor) continue;
        const d = ((i + 0.5) * this.col - x) / r;
        wsum += Math.max(0, 1 - d * d);
      }
      if (wsum <= 0) break;
      const need = (area - got) / this.col;
      for (let i = a; i <= b; i++) {
        if (this.h[i] <= floor) continue;
        const d = ((i + 0.5) * this.col - x) / r;
        const w = Math.max(0, 1 - d * d);
        const t = Math.min(this.h[i] - floor, need * w / wsum);
        this.h[i] -= t;
        got += t * this.col;
      }
    }
    if (a <= b) this.mark(a - 1, b + 1);
    return got;
  }

  /**
   * One avalanche pass: wherever two neighbours differ by more than `repose` pixels, snow slides down
   * (`rate` of the excess). No snow crosses between `barrier` and the next column (the bulldozer's
   * blade). An end with a number for `endL`/`endR` is open: whatever stands higher than that there
   * slides off it, and is reported so it can fall as clumps. Every other bit of snow stays in the pile.
   */
  relax(repose: number, rate: number, reverse = false, barrier = -1, endL: number | null = null, endR: number | null = null): RelaxResult {
    const h = this.h, n = h.length;
    let moved = 0, lo = Infinity, hi = -Infinity, offL = 0, offR = 0;
    for (let s = 0; s < n - 1; s++) {
      const i = reverse ? n - 2 - s : s;
      if (i === barrier) continue;
      const d = h[i] - h[i + 1];
      const ad = Math.abs(d);
      if (ad <= repose + 0.05) continue; // a little slack, so a pile comes to rest instead of creeping for ever
      const m = (ad - repose) * rate * 0.5 * Math.sign(d);
      h[i] -= m; h[i + 1] += m;
      const am = Math.abs(m);
      moved += am;
      if (am > 0.01) { if (i < lo) lo = i; if (i + 1 > hi) hi = i + 1; }
    }
    if (endL !== null && n && h[0] > endL) { const m = (h[0] - endL) * rate; h[0] -= m; offL = m * this.col; moved += m; lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    if (endR !== null && n && h[n - 1] > endR) { const m = (h[n - 1] - endR) * rate; h[n - 1] -= m; offR = m * this.col; moved += m; lo = Math.min(lo, n - 1); hi = n - 1; }
    if (lo <= hi) this.mark(lo - 2, hi + 2);
    return { moved, offL, offR };
  }

  /**
   * Wind and settling round off the small spikes single flakes leave, while the big drifts (which the
   * drift profile keeps building) stay. Conserves snow; nothing crosses `barrier` (as in relax).
   * Returns the largest change, so a settled pile can stop being redrawn.
   */
  smooth(rate: number, barrier = -1): number {
    const h = this.h, n = h.length;
    let prev = h[0], big = 0, lo = Infinity, hi = -Infinity;
    for (let i = 0; i < n - 1; i++) {
      // Flow between i and i+1, from the values before this pass (prev holds the old h[i]).
      const a = prev, b = h[i + 1];
      prev = b;
      if (i === barrier) continue;
      const m = (a - b) * rate * 0.5;
      if (m > -0.002 && m < 0.002) continue;
      h[i] -= m; h[i + 1] += m;
      const am = Math.abs(m);
      if (am > big) big = am;
      if (am > 0.01) { if (i < lo) lo = i; hi = i + 1; }
    }
    if (lo <= hi) this.mark(lo - 1, hi + 1);
    return big;
  }

  /** Clears tread marks once fresh snow has covered them. */
  coverTracks(depth: number) {
    for (let i = 0; i < this.h.length; i++) if (this.scraped[i] && this.h[i] > depth) { this.scraped[i] = 0; this.mark(i, i); }
  }

  /** The pile, stretched or squeezed to a new number of columns (the screen changed size). */
  resample(n: number, profile: Float32Array) {
    const old = this.h;
    this.h = new Float32Array(n);
    for (let i = 0; i < n; i++) this.h[i] = old.length ? old[Math.min(old.length - 1, Math.floor(i * old.length / n))] : 0;
    this.scraped = new Uint8Array(n);
    this.capScale = new Float32Array(n);
    this.setProfile(profile);
  }
}
