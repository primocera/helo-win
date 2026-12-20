// The winter overlay: a transparent, click-through window over the island's display. Snow falls and
// settles on the taskbar's top edge, on the top edge of the window in front and on the island; Blink's
// bulldozer pushes it off, snowmen get built, a yeti smashes one, ice creeps in while the PC is left
// alone and Blink's sleigh flies past. The drawing and physics are ported from the approved prototype,
// site/public/festive-test.html; changes from it are noted where they are made.
import type { FestiveMessage } from '../../../shared/types';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const ACCENT = '#ff8fb4';
const LINE = 'rgba(255, 255, 255, 0.42)'; // the outline that makes a black thing show on a dark desktop
const DETAIL = 'rgba(255, 255, 255, 0.22)';
const SNOW_TOP = '#ffffff';
const SNOW_LOW = '#d6deee';
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

// ---- sizes -------------------------------------------------------------------------------------
const COL = 3; // snow piles are columns this wide
/** On a desktop the prototype's phone scale is not needed: things are drawn at their own size. */
const S = 1;
/** The settled layer stays thin, like the reference. */
const MAX_GROUND = 12;
const MAX_LEDGE = 9;
let W = 0, H = 0, dpr = 1, groundY = 0;
let gh = new Float32Array(0); // snow on the taskbar's top edge, per column

/** The island's pill (null while hidden). Snow lies on it only when there is room above it. */
let isl: { x0: number; x1: number; y: number; h: number } | null = null;
let cap = new Float32Array(0);
/** The top edge of the window in front, and the snow on it. */
let ledge: { x0: number; x1: number; y: number } | null = null;
let lh = new Float32Array(0);

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 3);
  const changed = W !== window.innerWidth || H !== window.innerHeight;
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  if (!groundY) groundY = H;
  const n = Math.ceil(W / COL) + 1;
  if (n !== gh.length) {
    const old = gh; gh = new Float32Array(n);
    for (let i = 0; i < n; i++) gh[i] = old.length ? old[Math.min(old.length - 1, Math.floor(i * old.length / n))] : 0;
  }
  makeIcicles();
  if (changed) makeFrost();
  dirty = true;
}

const hAt = (x: number) => gh[clamp(Math.floor(x / COL), 0, gh.length - 1)] || 0;
const surf = (x: number) => groundY - hAt(x) * 0.6; // where things standing in the snow rest
function addGround(x: number, amt: number) {
  const i = Math.floor(x / COL), wts = [0.1, 0.2, 0.4, 0.2, 0.1];
  for (let j = -2; j <= 2; j++) { const k = i + j; if (k >= 0 && k < gh.length) gh[k] = Math.min(MAX_GROUND * S, gh[k] + amt * wts[j + 2]); }
}

// The island: a flat top while it sits at the screen's edge, rounded ends while it floats.
const capRoom = () => Boolean(isl && isl.y > 10 && isl.x1 - isl.x0 > 20);
function islandTop(x: number) {
  const b = isl!;
  const r = Math.min(b.h / 2, 14), u = x - b.x0, w = b.x1 - b.x0;
  if (u < r) return b.y + r - Math.sqrt(Math.max(0, r * r - (r - u) * (r - u)));
  if (u > w - r) { const v = w - u; return b.y + r - Math.sqrt(Math.max(0, r * r - (r - v) * (r - v))); }
  return b.y;
}
const capTaper = (i: number) => Math.min(1, (i + 0.5) / 4, (cap.length - i - 0.5) / 4);
const capAt = (x: number) => { const i = clamp(Math.floor((x - isl!.x0) / COL), 0, cap.length - 1); return cap[i] * capTaper(i); };
function addCap(x: number, amt: number) {
  const i = Math.floor((x - isl!.x0) / COL);
  for (let j = -1; j <= 1; j++) { const k = i + j; if (k >= 0 && k < cap.length) cap[k] = Math.min(7, cap[k] + amt * (j ? 0.25 : 0.5)); }
}
function addLedge(x: number, amt: number) {
  const i = Math.floor((x - ledge!.x0) / COL), wts = [0.15, 0.2, 0.3, 0.2, 0.15];
  for (let j = -2; j <= 2; j++) { const k = i + j; if (k >= 0 && k < lh.length) lh[k] = Math.min(MAX_LEDGE, lh[k] + amt * wts[j + 2]); }
}
const ledgeAt = (x: number) => lh[clamp(Math.floor((x - ledge!.x0) / COL), 0, lh.length - 1)] || 0;
function relax(a: Float32Array, slope: number, rate: number) {
  for (let i = 0; i < a.length - 1; i++) {
    const d = a[i] - a[i + 1];
    if (Math.abs(d) > slope) { const m = (Math.abs(d) - slope) * rate * Math.sign(d); a[i] -= m; a[i + 1] += m; }
  }
}

/** Snow that was lying on something that moved or went away falls off as loose bits. */
function spill(heights: Float32Array, x0: number, topAt: (x: number) => number, spread: number) {
  for (let i = 0; i < heights.length; i++) {
    const amt = heights[i];
    if (amt < 0.4) continue;
    const x = x0 + (i + 0.5) * COL;
    for (let k = 0; k < Math.min(3, Math.round(amt / 2.5) + (Math.random() < 0.5 ? 1 : 0)); k++) {
      if (bits.length > 900) break;
      bits.push({ x: x + rand(-1, 1), y: topAt(x) - rand(0, amt), vx: rand(-spread, spread), vy: -rand(0, 90), r: rand(1, 2.2) });
    }
  }
  heights.fill(0);
}

// ---- things in the scene -----------------------------------------------------------------------
interface Flake { x: number; y: number; r: number; vy: number; vx: number; ph: number; fr: number; sw: number }
interface Bit { x: number; y: number; vx: number; vy: number; r: number }
interface Ball { x: number; y: number; r: number; vx: number; vy: number; rot: number }
interface Debris { kind: 'carrot' | 'stick' | 'coal'; x: number; y: number; vx: number; vy: number; rot: number; vr: number }
interface Puff { x: number; y: number; vx: number; age: number; r: number }
interface Spark { x: number; y: number; vx: number; vy: number; age: number; life: number; c: string; r: number; star: boolean }
interface Drip { x: number; y: number; vy: number }
interface Snowman { x: number; t: number; face: number }
interface Plow { dir: number; x: number; carry: number; mh: number; mw: number; t: number; dist: number; shook: boolean }
interface Yeti { x: number; dir: number; state: 'wait' | 'in' | 'raise' | 'slam' | 'cheer' | 'out'; t: number; target: Snowman; walk: number; arms: number; hop: number }
interface Sleigh { t: number; dur: number }

const flakes: Flake[] = [], bits: Bit[] = [], balls: Ball[] = [], debris: Debris[] = [], puffs: Puff[] = [], sparks: Spark[] = [], drips: Drip[] = [], snowmen: Snowman[] = [];
let snowing = true, plow: Plow | null = null, plowDir = 1, yeti: Yeti | null = null, sleigh: Sleigh | null = null, shakeT = 0;
let T = 0;
/** Fewer flakes than the prototype per pixel: a desktop is big, and each one costs a little. */
const flakeTarget = () => Math.round(Math.min(220, Math.max(80, W * H / 9000)));
function newFlake(f: Flake | null, anywhere = false): Flake {
  const o = f ?? ({} as Flake);
  o.r = 0.6 + Math.random() ** 3 * 1.9; // small, crisp dots
  o.x = rand(0, W); o.y = anywhere ? rand(-20, groundY) : rand(-24, -4);
  o.vy = (85 + o.r * 40) * S; o.vx = 0; // falls briskly, bigger ones faster
  o.ph = rand(0, 6.3); o.fr = rand(0.8, 2); o.sw = rand(3, 10);
  return o;
}

// ---- ice: icicles along the top and under the island, frost creeping in from the edges ----------
interface Icicle { x: number; by: number; max: number; w: number; d: number; j: number }
let icicles: Icicle[] = [], iceLevel = 0, iceTarget = 0, iceRate = 1 / 30, frostUsed = false;
function makeIcicles() {
  icicles = [];
  for (let x = rand(2, 8); x < W; x += rand(7, 17)) {
    icicles.push({ x, by: 0, max: (6 + Math.random() ** 2 * 32) * S, w: rand(3, 6.5), d: Math.random() * 0.5, j: rand(-1.5, 1.5) });
  }
  if (isl && isl.y + isl.h < H - 40) {
    const r = Math.min(isl.h / 2, 14);
    for (let x = isl.x0 + r; x < isl.x1 - r; x += rand(6, 10)) {
      icicles.push({ x, by: isl.y + isl.h - 1, max: rand(4, 15) * S, w: rand(2.5, 4.5), d: Math.random() * 0.5, j: rand(-1, 1) });
    }
  }
}
const icicleLen = (c: Icicle) => c.max * ease((iceLevel - c.d) / (1 - c.d));

const frost = document.createElement('canvas');
const fctx = frost.getContext('2d')!;
function makeFrost() {
  // Drawn at one pixel per point at most: frost is soft, and a 4K buffer would cost a lot of memory.
  const fs = Math.min(dpr, 1);
  frost.width = Math.max(1, Math.round(W * fs)); frost.height = Math.max(1, Math.round(H * fs));
  fctx.setTransform(fs, 0, 0, fs, 0, 0);
  fctx.clearRect(0, 0, W, H);
  // A glaze along every edge, thicker in the corners.
  const edge = (x0: number, y0: number, x1: number, y1: number) => {
    const g = fctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, 'rgba(210, 228, 255, 0.12)'); g.addColorStop(1, 'rgba(210, 228, 255, 0)');
    fctx.fillStyle = g; fctx.fillRect(0, 0, W, H);
  };
  edge(0, 0, 0, 80); edge(0, H, 0, H - 80); edge(0, 0, 70, 0); edge(W, 0, W - 70, 0);
  for (const [cx, cy] of [[0, 0], [W, 0], [0, H], [W, H]]) {
    const g = fctx.createRadialGradient(cx, cy, 0, cx, cy, 160);
    g.addColorStop(0, 'rgba(215, 232, 255, 0.2)'); g.addColorStop(1, 'rgba(215, 232, 255, 0)');
    fctx.fillStyle = g; fctx.fillRect(0, 0, W, H);
  }
  // Ice ferns growing inward.
  fctx.strokeStyle = 'rgba(232, 242, 255, 0.3)'; fctx.lineWidth = 0.8; fctx.lineCap = 'round';
  const fern = (x: number, y: number, a: number, len: number, depth: number) => {
    fctx.beginPath(); fctx.moveTo(x, y);
    const steps = Math.max(2, Math.round(len / 4));
    const kids: number[][] = [];
    for (let s = 0; s < steps; s++) {
      a += (Math.random() - 0.5) * 0.32;
      x += Math.cos(a) * 4; y += Math.sin(a) * 4;
      fctx.lineTo(x, y);
      if (depth < 2 && s % 3 === 2) {
        const l = len * (1 - s / steps) * 0.42;
        kids.push([x, y, a + 0.95, l], [x, y, a - 0.95, l]);
      }
    }
    fctx.stroke();
    for (const k of kids) fern(k[0], k[1], k[2], k[3], depth + 1);
  };
  const bias = (t: number) => (t < 0.5 ? 0.5 * Math.pow(2 * t, 1.8) : 1 - 0.5 * Math.pow(2 * (1 - t), 1.8));
  const seeds = Math.round((W + H) / 12);
  for (let k = 0; k < seeds; k++) {
    const side = Math.floor(Math.random() * 4), t = bias(Math.random());
    let x: number, y: number, a: number;
    if (side === 0) { x = t * W; y = 0; a = Math.PI / 2; }
    else if (side === 1) { x = t * W; y = H; a = -Math.PI / 2; }
    else if (side === 2) { x = 0; y = t * H; a = 0; }
    else { x = W; y = t * H; a = Math.PI; }
    const corner = Math.min(t, 1 - t) < 0.15 ? 1.7 : 1;
    fern(x, y, a + rand(-0.7, 0.7), (18 + Math.random() ** 2 * 80) * corner, 0);
  }
  // Sparkly specks.
  fctx.fillStyle = 'rgba(240, 246, 255, 0.5)';
  for (let k = 0; k < 900; k++) {
    const d = -Math.log(1 - Math.random() * 0.999) * 34, side = Math.floor(Math.random() * 4), t = Math.random();
    const x = side === 2 ? d : side === 3 ? W - d : t * W, y = side === 0 ? d : side === 1 ? H - d : t * H;
    fctx.fillRect(x, y, rand(0.6, 1.4), rand(0.6, 1.4));
  }
  frostUsed = false;
}
function wipeFrost(x0: number, y0: number, x1: number, y1: number) {
  fctx.save();
  fctx.globalCompositeOperation = 'destination-out';
  fctx.strokeStyle = '#000'; fctx.lineWidth = 60; fctx.lineCap = 'round'; fctx.lineJoin = 'round';
  fctx.beginPath(); fctx.moveTo(x0, y0); fctx.lineTo(x1, y1); fctx.stroke();
  fctx.restore();
  frostUsed = true;
}

// ---- snowmen -------------------------------------------------------------------------------------
function buildSnowman(xIn: number, instant = false): Snowman | null {
  const x = clamp(xIn, 34, W - 34);
  if (snowmen.length >= 6 || snowmen.some((m) => Math.abs(m.x - x) < 34 * S)) return null;
  const m = { x, t: instant ? 1.6 : 0, face: Math.random() < 0.5 ? -1 : 1 };
  snowmen.push(m);
  // The snow it is rolled from comes off the ground around it.
  for (let i = Math.floor((x - 32) / COL); i <= Math.floor((x + 32) / COL); i++) if (i >= 0 && i < gh.length) gh[i] = Math.max(1, gh[i] * 0.55);
  return m;
}
function burst(m: Snowman, dir: number, power: number) {
  const i = snowmen.indexOf(m);
  if (i < 0) return;
  snowmen.splice(i, 1);
  const gy = surf(m.x);
  for (const [y, r] of [[-15, 13], [-38, 10], [-54, 7.5]]) {
    balls.push({ x: m.x + rand(-3, 3), y: gy + y * S, r: r * S, vx: dir * power * rand(0.35, 1) + rand(-40, 40), vy: -rand(0.3, 1) * power * 0.9, rot: 0 });
  }
  debris.push({ kind: 'carrot', x: m.x, y: gy - 53 * S, vx: dir * power * rand(0.6, 1.3), vy: -power * rand(0.8, 1.4), rot: 0, vr: rand(-14, 14) });
  for (let k = 0; k < 2; k++) {
    debris.push({ kind: 'stick', x: m.x + (k ? 12 : -12), y: gy - 42 * S, vx: dir * power * rand(0.2, 0.9) + rand(-60, 60), vy: -power * rand(0.5, 1.1), rot: rand(0, 3), vr: rand(-10, 10) });
    debris.push({ kind: 'coal', x: m.x + (k ? 3 : -3), y: gy - 56 * S, vx: rand(-90, 90), vy: -power * rand(0.4, 1), rot: 0, vr: 0 });
  }
  for (let k = 0; k < 22; k++) bits.push({ x: m.x + rand(-12, 12), y: gy - rand(5, 55) * S, vx: dir * rand(20, 180) + rand(-80, 80), vy: -rand(60, 320), r: rand(1, 2.6) });
}

// ---- the pointer: it wipes the frost and stirs the snow it passes (the window itself takes no clicks) --
const pointer = { x: -1, y: -1, has: false };
function onCursor(x: number, y: number) {
  if (pointer.has) {
    if (iceLevel > 0.05) wipeFrost(pointer.x, pointer.y, x, y);
    const vx = clamp((x - pointer.x) * 15, -400, 400);
    if (Math.abs(vx) > 20) for (const f of flakes) if (Math.abs(f.x - x) < 46 && Math.abs(f.y - y) < 46) f.vx += vx * 0.25;
  }
  pointer.x = x; pointer.y = y; pointer.has = true;
  if (iceLevel > 0.05) dirty = true;
}

// ---- update ---------------------------------------------------------------------------------------
function update(h: number) {
  T += h;
  // Falling snow.
  const want = snowing ? flakeTarget() : 0;
  if (flakes.length < want) for (let k = 0; k < 3 && flakes.length < want; k++) flakes.push(newFlake(null));
  const wind = Math.sin(T * 0.21) * 8;
  const capOn = capRoom();
  for (let k = flakes.length - 1; k >= 0; k--) {
    const f = flakes[k], py = f.y;
    f.y += f.vy * h;
    f.vx *= Math.exp(-2.5 * h);
    f.x += (Math.sin(T * f.fr + f.ph) * f.sw + f.vx + wind) * h;
    if (f.x < -10) f.x += W + 20; else if (f.x > W + 10) f.x -= W + 20;
    let landed = false;
    if (capOn && isl && f.x > isl.x0 + 3 && f.x < isl.x1 - 3 && f.y < isl.y + isl.h) {
      const s = islandTop(f.x) - capAt(f.x);
      if (f.y >= s && py < s + 8) { addCap(f.x, f.r * 0.9); landed = true; }
    }
    if (!landed && ledge && f.x > ledge.x0 && f.x < ledge.x1) {
      const s = ledge.y - ledgeAt(f.x);
      if (f.y >= s && py < s + 8) { addLedge(f.x, f.r * 1.2); landed = true; }
    }
    if (!landed && f.y >= groundY - hAt(f.x)) { addGround(f.x, f.r * 1.2); landed = true; }
    if (landed || f.y > H + 10) { if (snowing && flakes.length <= want) newFlake(f); else flakes.splice(k, 1); }
  }
  for (let p = 0; p < 4; p++) relax(gh, 0.45, 0.35); // settles flat
  if (lh.length) { relax(lh, 0.45, 0.35); relax(lh, 0.45, 0.35); }
  if (cap.length) { relax(cap, 0.5, 0.3); relax(cap, 0.5, 0.3); }

  // Loose snow, snowballs and the bits of snowmen.
  for (let k = bits.length - 1; k >= 0; k--) {
    const b = bits[k];
    b.vy += 800 * h; b.x += b.vx * h; b.y += b.vy * h;
    if (b.vy > 0 && b.y >= groundY - hAt(b.x)) { if (b.x > 0 && b.x < W) addGround(b.x, b.r * 2); bits.splice(k, 1); }
    else if (b.y > H || b.x < -20 || b.x > W + 20) bits.splice(k, 1);
  }
  const fall = (o: { x: number; y: number; vx: number; vy: number }, r: number, bounce: number) => {
    o.vy += 1100 * h; o.x += o.vx * h; o.y += o.vy * h;
    const gy = surf(o.x) - r;
    if (o.y > gy) {
      o.y = gy;
      if (o.vy > 140) o.vy *= -bounce; else o.vy = 0;
      o.vx *= Math.exp(-3 * h);
      return true;
    }
    return false;
  };
  for (let k = balls.length - 1; k >= 0; k--) {
    const b = balls[k];
    fall(b, b.r * 0.9, 0.3);
    b.rot += b.vx * h / b.r;
    // Unlike the prototype, snowballs that come to rest melt away after a while, so nothing piles up for good.
    if (b.x < -60 || b.x > W + 60 || (b.vy === 0 && Math.abs(b.vx) < 2 && (b.r -= h * 0.4) < 2)) balls.splice(k, 1);
  }
  for (let k = debris.length - 1; k >= 0; k--) {
    const d = debris[k];
    if (fall(d, 2, 0.35)) { d.vr *= Math.exp(-6 * h); }
    d.rot += d.vr * h;
    if (d.x < -60 || d.x > W + 60) debris.splice(k, 1);
  }
  for (const m of snowmen) m.t += h;
  for (let k = puffs.length - 1; k >= 0; k--) { const p = puffs[k]; p.age += h; p.x += p.vx * h; p.y -= (22 + p.age * 8) * h; if (p.age > 1.4) puffs.splice(k, 1); }
  for (let k = sparks.length - 1; k >= 0; k--) { const p = sparks[k]; p.age += h; p.x += p.vx * h; p.y += p.vy * h; p.vy += 12 * h; if (p.age > p.life) sparks.splice(k, 1); }
  for (let k = drips.length - 1; k >= 0; k--) { const p = drips[k]; p.vy += 900 * h; p.y += p.vy * h; if (p.y > groundY - hAt(p.x)) drips.splice(k, 1); }
  shakeT = Math.max(0, shakeT - h);

  updatePlow(h);
  updateYeti(h);
  updateSleigh(h);

  // Ice grows while the PC is left alone (main says when) and melts slowly once it is used again;
  // the pointer wipes the frost where it goes.
  iceLevel += clamp(iceTarget - iceLevel, -iceRate * h, iceRate * h);
  if (iceTarget === 0 && iceLevel > 0.03) {
    for (let k = 0; k < 2; k++) {
      const c = icicles[Math.floor(Math.random() * icicles.length)];
      if (c && Math.random() < h * 6) drips.push({ x: c.x + c.j, y: c.by + icicleLen(c), vy: 40 });
    }
  }
  if (iceLevel === 0 && frostUsed) makeFrost();
  if (iceLevel > 0.3 && Math.random() < h * 3) {
    const c = icicles[Math.floor(Math.random() * icicles.length)];
    if (c) sparks.push({ x: c.x + c.j, y: c.by + icicleLen(c), vx: 0, vy: 0, age: 0, life: 0.6, c: '#ffffff', r: 2.2, star: true });
  }
}

/** Anything moving right now. When nothing is, the window stops drawing until something changes. */
function busy() {
  return flakes.length > 0 || bits.length > 0 || balls.some((b) => b.vy !== 0 || Math.abs(b.vx) > 0.5) || debris.some((d) => d.vy !== 0)
    || puffs.length > 0 || sparks.length > 0 || drips.length > 0 || Boolean(plow || yeti || sleigh) || snowmen.some((m) => m.t < 1.7)
    || iceLevel !== iceTarget || shakeT > 0;
}

// ---- Blink's bulldozer ------------------------------------------------------------------------------
function startPlow() {
  if (plow) return;
  const dir = plowDir; plowDir = -plowDir;
  plow = { dir, x: dir > 0 ? -70 * S : W + 70 * S, carry: 0, mh: 0, mw: 0, t: 0, dist: 0, shook: false };
}
function updatePlow(h: number) {
  const p = plow;
  if (!p) return;
  p.t += h;
  const sp = 86 * S, dir = p.dir;
  const oldF = p.x + dir * 47 * S;
  p.x += dir * sp * h; p.dist += sp * h;
  const nf = p.x + dir * 47 * S;
  const i0 = Math.floor(Math.min(oldF, nf) / COL), i1 = Math.floor(Math.max(oldF, nf) / COL);
  for (let i = i0; i <= i1; i++) if (i >= 0 && i < gh.length && gh[i] > 0.6) { p.carry += gh[i] - 0.6; gh[i] = 0.6; }
  p.mh = Math.min(30 * S, p.carry > 0 ? 3 + Math.sqrt(p.carry * COL) * 0.55 : 0);
  const mw = 10 + p.mh * 1.7;
  p.mw = mw;
  const gy = groundY - 1;
  if (p.carry > 40 && Math.random() < h * 14) {
    bits.push({ x: nf + dir * mw * rand(0.2, 0.6), y: gy - p.mh * rand(0.7, 1), vx: dir * rand(50, 170), vy: -rand(90, 230), r: rand(1, 2.4) });
  }
  // Halfway across, its rumble shakes the snow off the island and the window in front (desktop only).
  if (!p.shook && (dir > 0 ? p.x > W / 2 : p.x < W / 2)) {
    p.shook = true;
    if (isl && cap.length) spill(cap, isl.x0, (x) => islandTop(x), 160);
    if (ledge && lh.length) spill(lh, ledge.x0, () => ledge!.y, 120);
  }
  // It pushes everything in front of the blade: snowballs, the carrot, and any snowman in the way.
  const pushX = nf + dir * mw * 0.62;
  const push = (o: { x: number; vx: number; rot: number }, r: number) => {
    if ((o.x - p.x) * dir > 0 && (o.x - pushX) * dir < r) {
      const nx = pushX + dir * r;
      o.rot += (nx - o.x) / Math.max(2, r); o.x = nx; o.vx = dir * sp;
    }
  };
  for (const b of balls) push(b, b.r);
  for (const d of debris) push(d, 3);
  for (const m of snowmen.slice()) if ((m.x - p.x) * dir > 0 && (m.x - nf) * dir < 16 * S) burst(m, dir, 220);
  if (Math.random() < h * 7) puffs.push({ x: p.x + dir * 14 * S, y: gy - 44 * S, vx: -dir * 10, age: 0, r: rand(2, 3.5) });
  if ((dir > 0 && p.x > W + 160 * S + mw) || (dir < 0 && p.x < -160 * S - mw)) plow = null;
}
function rrect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
function drawPlow(p: Plow) {
  const gy = groundY - 1, dir = p.dir, nf = p.x + dir * 47 * S;
  // The snow it is pushing.
  if (p.mh > 0.5) {
    const mh = p.mh, mw = p.mw;
    const g = ctx.createLinearGradient(0, gy - mh, 0, gy);
    g.addColorStop(0, SNOW_TOP); g.addColorStop(1, SNOW_LOW);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(nf - dir * 3, gy); ctx.lineTo(nf - dir * 2, gy - mh * 0.9);
    ctx.bezierCurveTo(nf + dir * mw * 0.35, gy - mh * 1.12, nf + dir * mw * 0.8, gy - mh * 0.5, nf + dir * mw, gy);
    ctx.closePath(); ctx.fill();
    for (let k = 0; k < 4; k++) {
      const u = 0.15 + k * 0.2, wob = Math.sin(p.dist * 0.08 + k * 2) * 1.2;
      ctx.beginPath(); ctx.arc(nf + dir * mw * u, gy - mh * (0.95 - u * 0.6) + wob, 2 + mh * 0.09, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.save();
  ctx.translate(p.x, gy); ctx.scale(dir * S, S);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  // Tracks.
  rrect(ctx, -38, -16, 64, 16, 8); ctx.fillStyle = '#000'; ctx.fill(); ctx.strokeStyle = LINE; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.save(); rrect(ctx, -35, -13, 58, 10, 5); ctx.setLineDash([2.5, 3.5]); ctx.lineDashOffset = -p.dist / S; ctx.strokeStyle = DETAIL; ctx.lineWidth = 1; ctx.stroke(); ctx.restore();
  ctx.strokeStyle = DETAIL; ctx.lineWidth = 1;
  for (const wx of [-29, -17, -5, 7, 18]) {
    const a = p.dist / S / 5;
    ctx.beginPath(); ctx.arc(wx, -8, 3.6, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(wx + Math.cos(a) * 3.6, -8 + Math.sin(a) * 3.6); ctx.lineTo(wx - Math.cos(a) * 3.6, -8 - Math.sin(a) * 3.6); ctx.stroke();
  }
  // The body rumbles a little.
  ctx.translate(0, Math.sin(p.t * 22) * 0.6);
  // Arm and blade.
  ctx.strokeStyle = LINE; ctx.lineWidth = 4.4; ctx.beginPath(); ctx.moveTo(14, -24); ctx.lineTo(36, -15); ctx.stroke();
  ctx.strokeStyle = '#000'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(14, -24); ctx.lineTo(36, -15); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(33, -37); ctx.lineTo(39.5, -38); ctx.quadraticCurveTo(41, -16, 47, 0); ctx.lineTo(37.5, 0); ctx.quadraticCurveTo(32, -17, 33, -37); ctx.closePath();
  ctx.fillStyle = '#000'; ctx.fill(); ctx.strokeStyle = LINE; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.strokeStyle = DETAIL; ctx.beginPath(); ctx.moveTo(35.5, -30); ctx.quadraticCurveTo(37, -14, 41, -3); ctx.stroke();
  // Exhaust.
  rrect(ctx, 11, -43, 4.5, 12, 1.5); ctx.fillStyle = '#000'; ctx.fill(); ctx.strokeStyle = LINE; ctx.stroke();
  // Hood and cab floor.
  ctx.beginPath(); ctx.moveTo(-34, -16); ctx.lineTo(-34, -37); ctx.lineTo(-5, -37); ctx.lineTo(-1, -31); ctx.lineTo(21, -31); ctx.lineTo(24, -16); ctx.closePath();
  ctx.fillStyle = '#000'; ctx.fill(); ctx.strokeStyle = LINE; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.strokeStyle = DETAIL; ctx.lineWidth = 1;
  for (const gx of [6, 11, 16]) { ctx.beginPath(); ctx.moveTo(gx, -27); ctx.lineTo(gx, -20); ctx.stroke(); }
  // Roll cage.
  ctx.strokeStyle = LINE; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-32, -37); ctx.lineTo(-32, -67); ctx.moveTo(-7, -37); ctx.lineTo(-6, -67); ctx.stroke();
  rrect(ctx, -36, -71, 33, 5, 2.5); ctx.fillStyle = '#000'; ctx.fill(); ctx.lineWidth = 1.2; ctx.stroke();
  // The beacon on the roof, blinking pink.
  const on = (p.t % 0.8) < 0.4;
  ctx.save(); ctx.beginPath(); ctx.arc(-19.5, -71, 3.2, Math.PI, 0); ctx.closePath();
  ctx.fillStyle = on ? ACCENT : '#3a2a31'; if (on) { ctx.shadowColor = ACCENT; ctx.shadowBlur = 14; } ctx.fill(); ctx.restore();
  // Blink drives it, bobbing along and looking where it is going.
  drawBlink(-19.5, -50 + Math.sin(p.t * 9) * 1.1, 12.5, 0.6);
  ctx.restore();
}

// ---- Blink: black ball, faint rim, pink glow, white face -----------------------------------------------
function facePath(cx: number, cy: number, rx: number, top: number, bottom: number) {
  const K = 0.5523, t = cy - top, b = cy + bottom;
  return new Path2D(
    `M${cx - rx} ${cy}C${cx - rx} ${cy - K * top} ${cx - K * rx} ${t} ${cx} ${t}`
    + `C${cx + K * rx} ${t} ${cx + rx} ${cy - K * top} ${cx + rx} ${cy}`
    + `C${cx + rx} ${cy + K * bottom} ${cx + K * rx} ${b} ${cx} ${b}`
    + `C${cx - K * rx} ${b} ${cx - rx} ${cy + K * bottom} ${cx - rx} ${cy}Z`);
}
const FACE_CALM = [facePath(14, 12, 3.3, 2.5, 2.5), facePath(26, 12, 3.3, 2.5, 2.5), facePath(20, 19.6, 2.6, -1.5, 1.5)];
const FACE_BLINK = [facePath(14, 12, 3.3, 0.5, 0.5), facePath(26, 12, 3.3, 0.5, 0.5), FACE_CALM[2]];
const blinking = (t: number) => (t % 3.2) < 0.12;
function drawFace(x: number, y: number, size: number) {
  const s = size / 46 * 1.05;
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.translate(-20, -15.5);
  ctx.fillStyle = '#fff';
  for (const p of blinking(T) ? FACE_BLINK : FACE_CALM) ctx.fill(p);
  ctx.restore();
}
function drawBlink(x: number, y: number, r: number, look: number) {
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = ACCENT; ctx.shadowColor = 'rgba(255, 143, 180, 0.35)'; ctx.shadowBlur = 16; ctx.fill();
  ctx.shadowBlur = 0; ctx.fillStyle = '#000'; ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.restore();
  drawFace(x + look * r * 0.22, y, r * 2);
}
function santaHat(x: number, y: number, r: number, tilt: number) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(tilt);
  ctx.beginPath(); ctx.moveTo(-r * 0.85, 0); ctx.quadraticCurveTo(-r * 0.3, -r * 1.5, -r * 1.25, -r * 1.25); ctx.quadraticCurveTo(r * 0.4, -r * 1.7, r * 0.85, 0); ctx.closePath();
  ctx.fillStyle = '#e8384f'; ctx.fill();
  rrect(ctx, -r * 0.95, -r * 0.18, r * 1.9, r * 0.42, r * 0.2); ctx.fillStyle = '#fff'; ctx.fill();
  ctx.beginPath(); ctx.arc(-r * 1.25, -r * 1.25, r * 0.28, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

// ---- the yeti that comes for your snowman -------------------------------------------------------------
function startYeti() {
  if (yeti) return;
  let target: Snowman | null = null;
  if (snowmen.length) target = snowmen[Math.floor(Math.random() * snowmen.length)];
  else target = buildSnowman(rand(W * 0.3, W * 0.7)) || buildSnowman(W / 2, true);
  if (!target) return;
  const dir = target.x < W / 2 ? 1 : -1;
  yeti = { x: dir > 0 ? -50 * S : W + 50 * S, dir, state: 'wait', t: 0, target, walk: 0, arms: 0, hop: 0 };
}
function updateYeti(h: number) {
  const y = yeti;
  if (!y) return;
  y.t += h;
  const sp = 78 * S;
  if (y.state === 'wait') { if (y.target.t > 1.6 || y.t > 1.4) { y.state = 'in'; y.t = 0; } return; }
  if (y.state === 'in') {
    if (!snowmen.includes(y.target)) {
      const next = snowmen.find((m) => (m.x - y.x) * y.dir > 0);
      if (next) y.target = next; else { y.state = 'out'; y.dir = -y.dir; return; }
    }
    y.x += y.dir * sp * h; y.walk += h * 9; y.arms = 0;
    if (Math.abs(y.x - y.target.x) < 30 * S) { y.state = 'raise'; y.t = 0; }
  } else if (y.state === 'raise') {
    y.arms = ease(y.t / 0.5);
    if (y.t > 0.6) { y.state = 'slam'; y.t = 0; }
  } else if (y.state === 'slam') {
    y.arms = 1 - ease(y.t / 0.1) * 1.3;
    if (y.t > 0.1) {
      // Unlike the prototype the whole screen does not shake: on a desktop that would be too much.
      burst(y.target, y.dir, 230);
      y.state = 'cheer'; y.t = 0;
    }
  } else if (y.state === 'cheer') {
    y.arms = 0.75 + Math.sin(y.t * 18) * 0.25; y.hop = Math.abs(Math.sin(y.t * 9)) * 9 * S;
    if (y.t > 1) { y.state = 'out'; y.t = 0; y.dir = -y.dir; y.hop = 0; }
  } else if (y.state === 'out') {
    y.x += y.dir * sp * 1.25 * h; y.walk += h * 11; y.arms = 0;
    if (y.x < -80 * S || y.x > W + 80 * S) yeti = null;
  }
}
const FUR = Array.from({ length: 30 }, (_, k) => (k % 2 ? 1.08 : 0.94) + Math.random() * 0.05);
function furBlob(cx: number, cy: number, rx: number, ry: number, rot: number) {
  ctx.beginPath();
  for (let k = 0; k <= 30; k++) {
    const a = k / 30 * Math.PI * 2, f = FUR[k % 30];
    const x = Math.cos(a) * rx * f, y = Math.sin(a) * ry * f;
    const px = cx + x * Math.cos(rot) - y * Math.sin(rot), py = cy + x * Math.sin(rot) + y * Math.cos(rot);
    if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
  }
  ctx.closePath();
}
function drawYeti(y: Yeti) {
  if (y.state === 'wait') return;
  const gy = groundY - Math.min(hAt(y.x), 14) * 0.5 - y.hop;
  ctx.save(); ctx.translate(y.x, gy); ctx.scale(y.dir * S, S);
  ctx.lineJoin = 'round';
  const fur = ctx.createLinearGradient(0, -80, 0, 0);
  fur.addColorStop(0, '#ffffff'); fur.addColorStop(1, '#c9d3e6');
  const walking = y.state === 'in' || y.state === 'out';
  const step = walking ? Math.sin(y.walk) : 0;
  ctx.strokeStyle = 'rgba(160, 176, 210, 0.7)'; ctx.lineWidth = 1;
  // Legs.
  for (const [lx, s] of [[-9, 1], [9, -1]]) { furBlob(lx + step * 3 * s, -8 - Math.max(0, step * s) * 4, 7, 9, 0); ctx.fillStyle = fur; ctx.fill(); ctx.stroke(); }
  // Back arm.
  const armA = (base: number) => Math.PI / 2 - 0.25 + (-Math.PI - 0.1) * y.arms + base;
  const arm = (sx: number, sy: number, a: number) => { furBlob(sx + Math.cos(a) * 11, sy + Math.sin(a) * 11, 13, 6, a); ctx.fillStyle = fur; ctx.fill(); ctx.stroke(); };
  arm(-14, -48, armA(walking ? -step * 0.35 : 0.15));
  // Body.
  furBlob(0, -38, 22, 28, 0); ctx.fillStyle = fur; ctx.fill(); ctx.stroke();
  // Face.
  ctx.beginPath(); ctx.ellipse(5, -46, 12, 10, 0, 0, Math.PI * 2); ctx.fillStyle = '#2b3140'; ctx.fill();
  const angry = y.state === 'raise' || y.state === 'slam';
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(0, -49, 3, 0, Math.PI * 2); ctx.arc(10, -49, 3, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(1.2, -48.6, 1.5, 0, Math.PI * 2); ctx.arc(11.2, -48.6, 1.5, 0, Math.PI * 2); ctx.fill();
  if (angry) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(-3, -54.5); ctx.lineTo(3, -52.5); ctx.moveTo(13, -54.5); ctx.lineTo(7, -52.5); ctx.stroke(); }
  const open = y.state === 'in' || y.state === 'out' ? 0.25 : 1;
  ctx.beginPath(); ctx.ellipse(5.5, -40, 5, 2 + open * 2.2, 0, 0, Math.PI * 2); ctx.fillStyle = '#5a1f2a'; ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.moveTo(2, -41.5 - open * 1.4); ctx.lineTo(3.6, -38.2); ctx.lineTo(5, -41.5 - open * 1.4); ctx.fill();
  ctx.beginPath(); ctx.moveTo(6.5, -41.5 - open * 1.4); ctx.lineTo(8, -38.2); ctx.lineTo(9.4, -41.5 - open * 1.4); ctx.fill();
  // Front arm.
  ctx.strokeStyle = 'rgba(160, 176, 210, 0.7)'; ctx.lineWidth = 1;
  arm(14, -46, armA(walking ? step * 0.35 : -0.1));
  // Santa hat, flopping as it walks.
  santaHat(0, -63, 15, -0.15 + step * 0.06);
  ctx.restore();
}

// ---- Blink's sleigh -------------------------------------------------------------------------------------
function startSleigh() {
  if (sleigh) return;
  // A desktop is wider than a phone: the flight takes longer so it crosses at about the same speed.
  sleigh = { t: 0, dur: clamp(W / 120, 7.5, 22) };
}
const sleighX = (s: Sleigh) => -300 * S + (s.t / s.dur) * (W + 600 * S);
const skyY = (x: number) => Math.min(H * 0.2, 170) + 20 + Math.sin(x / Math.max(W, 300) * Math.PI * 2.4) * 16 - (x / Math.max(W, 1)) * 18;
function updateSleigh(h: number) {
  const s = sleigh;
  if (!s) return;
  s.t += h;
  const x = sleighX(s);
  if (x > -40 && x < W + 40) {
    for (let k = 0; k < 2; k++) {
      const c = ['#f4dcae', ACCENT, '#ffffff'][Math.floor(Math.random() * 3)];
      sparks.push({ x: x - 30 * S + rand(-4, 4), y: skyY(x) + 6 * S + rand(-3, 3), vx: rand(-30, 0), vy: rand(6, 26), age: 0, life: rand(0.9, 1.6), c, r: rand(1, 2.4), star: Math.random() < 0.35 });
    }
  }
  if (s.t > s.dur) sleigh = null;
}
function drawReindeer(x: number, y: number, phase: number, red: boolean) {
  ctx.save(); ctx.translate(x, y); ctx.scale(S, S);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // Legs, galloping.
  ctx.strokeStyle = LINE; ctx.lineWidth = 1.6;
  const fa = Math.sin(phase) * 0.75 + 0.35, ba = Math.sin(phase + Math.PI) * 0.75 - 0.35;
  for (const [lx, a] of [[8, fa], [5, fa + 0.4], [-8, ba], [-11, ba - 0.4]]) {
    ctx.beginPath(); ctx.moveTo(lx, 3); ctx.lineTo(lx + Math.sin(a) * 11, 3 + Math.cos(a) * 11); ctx.stroke();
  }
  // Antlers.
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)'; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(16, -16); ctx.lineTo(13, -26); ctx.moveTo(14.2, -22); ctx.lineTo(9.5, -24); ctx.moveTo(13.6, -24.5); ctx.lineTo(16, -29);
  ctx.moveTo(18, -16); ctx.lineTo(19, -25); ctx.moveTo(18.6, -21.5); ctx.lineTo(23, -24); ctx.stroke();
  // Neck, body, head.
  ctx.fillStyle = '#000'; ctx.strokeStyle = LINE; ctx.lineWidth = 1.1;
  ctx.beginPath(); ctx.moveTo(6, -4); ctx.lineTo(13, -15); ctx.lineTo(18, -13); ctx.lineTo(13, -1); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(0, 0, 13, 6.5, -0.05, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(19, -14, 6.5, 4, 0.3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-12, -3); ctx.lineTo(-17, -7); ctx.lineTo(-13, -1); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(19.5, -15.2, 0.9, 0, Math.PI * 2); ctx.fill();
  // Collar with a little gold bell.
  ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(8, -6); ctx.lineTo(12, -3); ctx.stroke();
  ctx.fillStyle = '#f4dcae'; ctx.beginPath(); ctx.arc(11, -1.5, 1.6, 0, Math.PI * 2); ctx.fill();
  if (red) { ctx.save(); ctx.fillStyle = '#ff4d5e'; ctx.shadowColor = '#ff4d5e'; ctx.shadowBlur = 10; ctx.beginPath(); ctx.arc(25.2, -12.6, 2.4, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
  ctx.restore();
}
function drawSleigh(s: Sleigh) {
  const x = sleighX(s), y = skyY(x), ph = T * 13;
  const deer = [0, 1, 2].map((k) => { const dx = x + (62 + k * 44) * S; return [dx, skyY(dx) - 6 * S]; });
  // Reins.
  ctx.strokeStyle = 'rgba(244, 220, 174, 0.55)'; ctx.lineWidth = 1;
  for (const [dx, dy] of deer) { ctx.beginPath(); ctx.moveTo(x + 26 * S, y - 10 * S); ctx.quadraticCurveTo((x + dx) / 2, y + 4 * S, dx + 9 * S, dy - 4 * S); ctx.stroke(); }
  deer.forEach(([dx, dy], k) => drawReindeer(dx, dy, ph + k * 0.9, k === 2));
  ctx.save(); ctx.translate(x, y); ctx.scale(S, S);
  // A present in the back.
  rrect(ctx, -27, -22, 12, 12, 1.5); ctx.fillStyle = '#000'; ctx.fill(); ctx.strokeStyle = LINE; ctx.lineWidth = 1; ctx.stroke();
  ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(-21, -22); ctx.lineTo(-21, -10); ctx.moveTo(-27, -16); ctx.lineTo(-15, -16); ctx.stroke();
  ctx.restore();
  // Blink rides it, in a Santa hat.
  const by = y - 21 * S + Math.sin(T * 7) * 1.2;
  drawBlink(x - 4 * S, by, 11 * S, 0.5);
  santaHat(x - 4 * S, by - 8.5 * S, 9 * S, -0.3);
  ctx.save(); ctx.translate(x, y); ctx.scale(S, S); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-28, 0); ctx.lineTo(22, 0); ctx.quadraticCurveTo(32, 0, 32, -10); ctx.quadraticCurveTo(32, -17, 25, -14.5);
  ctx.lineTo(16, -10); ctx.lineTo(-22, -10); ctx.lineTo(-27, -27); ctx.quadraticCurveTo(-35, -30, -35, -22); ctx.closePath();
  ctx.fillStyle = '#000'; ctx.fill(); ctx.strokeStyle = LINE; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.strokeStyle = 'rgba(244, 220, 174, 0.7)'; ctx.beginPath(); ctx.moveTo(-21, -7); ctx.lineTo(17, -7); ctx.stroke();
  ctx.strokeStyle = LINE; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(-31, 7); ctx.lineTo(27, 7); ctx.quadraticCurveTo(38, 7, 36, -2); ctx.moveTo(-18, 0); ctx.lineTo(-18, 7); ctx.moveTo(12, 0); ctx.lineTo(12, 7); ctx.stroke();
  ctx.restore();
}

// ---- drawing --------------------------------------------------------------------------------------------
function ball(x: number, y: number, r: number) {
  const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, 0, x, y, r * 1.1);
  g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#c8d2e6');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
}
function drawSnowman(x: number, gy: number, sc: number, p: number, fd: number) {
  ctx.save(); ctx.translate(x, gy); ctx.scale(sc, sc);
  const pb = ease(p / 0.4), pm = ease((p - 0.4) / 0.25), ph = ease((p - 0.65) / 0.2), pf = ease((p - 0.85) / 0.15);
  if (pb > 0) ball(0, -15 * pb, 15 * pb);
  if (pm > 0) ball(0, -38 - (1 - pm) * 70, 11);
  if (ph > 0) ball(0, -54 - (1 - ph) * 70, 8);
  if (pf > 0) {
    ctx.save(); ctx.translate(0, -45); ctx.scale(pf, pf); ctx.translate(0, 45);
    ctx.strokeStyle = '#8a6a4e'; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-9, -40); ctx.lineTo(-24, -50); ctx.moveTo(-20, -47.5); ctx.lineTo(-22, -55);
    ctx.moveTo(9, -40); ctx.lineTo(24, -49); ctx.moveTo(20, -46.6); ctx.lineTo(25, -44); ctx.stroke();
    rrect(ctx, -9, -48.5, 18, 4.2, 2); ctx.fillStyle = ACCENT; ctx.fill();
    ctx.save(); ctx.translate(-fd * 4, -46); ctx.rotate(fd * 0.15); rrect(ctx, -2, 0, 4.4, 10, 1.5); ctx.fill(); ctx.restore();
    ctx.fillStyle = '#16151a';
    for (const [cx, cy, r] of [[-3, -57, 1.4], [3, -57, 1.4], [0, -36, 1.3], [0, -31, 1.3], [-3.2, -51.6, 0.7], [-1.1, -50.9, 0.7], [1.1, -50.9, 0.7], [3.2, -51.6, 0.7]]) { ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = '#ff9a3d'; ctx.beginPath(); ctx.moveTo(0, -55.6); ctx.lineTo(fd * 10, -54); ctx.lineTo(0, -52.8); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}
function drawDebris(d: Debris) {
  ctx.save(); ctx.translate(d.x, d.y); ctx.rotate(d.rot);
  if (d.kind === 'carrot') { ctx.fillStyle = '#ff9a3d'; ctx.beginPath(); ctx.moveTo(-3 * S, -1.6 * S); ctx.lineTo(7 * S, 0); ctx.lineTo(-3 * S, 1.6 * S); ctx.closePath(); ctx.fill(); }
  else if (d.kind === 'stick') { ctx.strokeStyle = '#8a6a4e'; ctx.lineWidth = 1.8; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-8 * S, 0); ctx.lineTo(8 * S, 0); ctx.moveTo(3 * S, 0); ctx.lineTo(6 * S, -4 * S); ctx.stroke(); }
  else { ctx.fillStyle = '#16151a'; ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.arc(0, 0, 1.8 * S, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  ctx.restore();
}
function drawFlakes(small: boolean) {
  ctx.fillStyle = small ? 'rgba(255, 255, 255, 0.72)' : '#fff';
  ctx.beginPath();
  for (const f of flakes) { if ((f.r < 1.5) !== small) continue; ctx.moveTo(f.x + f.r, f.y); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); }
  ctx.fill();
}
function drawCap() {
  if (!isl || !capRoom() || !cap.length) return;
  let any = false;
  for (let i = 0; i < cap.length; i++) if (cap[i] > 0.3) { any = true; break; }
  if (!any) return;
  const g = ctx.createLinearGradient(0, isl.y - 12, 0, isl.y + 4);
  g.addColorStop(0, SNOW_TOP); g.addColorStop(1, SNOW_LOW);
  ctx.fillStyle = g;
  ctx.beginPath();
  const x0 = isl.x0 + 1.5, x1 = isl.x1 - 1.5;
  ctx.moveTo(x0, islandTop(x0));
  for (let i = 0; i < cap.length; i++) { const x = isl.x0 + (i + 0.5) * COL; ctx.lineTo(x, islandTop(x) - cap[i] * capTaper(i)); }
  ctx.lineTo(x1, islandTop(x1));
  for (let x = x1; x >= x0; x -= 3) ctx.lineTo(x, islandTop(x) + 0.5);
  ctx.closePath(); ctx.fill();
}
/** A settled layer: a soft blue shadow under its edge, then the snow, bright white on top, a touch of blue at its foot. */
function drawLayer(heights: Float32Array, x0: number, baseY: number, x1: number) {
  const n = heights.length;
  let max = 0;
  for (let i = 0; i < n; i++) if (heights[i] > max) max = heights[i];
  if (max < 0.3) return;
  const sh = ctx.createLinearGradient(0, baseY, 0, baseY + 10 * S);
  sh.addColorStop(0, 'rgba(170, 195, 240, 0.22)'); sh.addColorStop(1, 'rgba(170, 195, 240, 0)');
  ctx.fillStyle = sh; ctx.fillRect(x0, baseY, x1 - x0, 10 * S);
  const g = ctx.createLinearGradient(0, baseY - 16 * S, 0, baseY);
  g.addColorStop(0, SNOW_TOP); g.addColorStop(0.55, '#f3f6fc'); g.addColorStop(1, '#cdd7ea');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(x0, baseY);
  let px = x0, py = baseY - heights[0];
  ctx.lineTo(px, py);
  for (let i = 1; i < n; i++) {
    const x = Math.min(x1, x0 + i * COL), y = baseY - heights[i];
    ctx.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
    px = x; py = y;
  }
  ctx.lineTo(x1, py); ctx.lineTo(x1, baseY); ctx.closePath(); ctx.fill();
}
function drawIce() {
  if (iceLevel <= 0.001) return;
  // A thin glaze along the top edge.
  ctx.fillStyle = `rgba(225, 238, 255, ${0.5 * ease(iceLevel)})`;
  ctx.fillRect(0, 0, W, 2.5 * ease(iceLevel * 2));
  for (const c of icicles) {
    const len = icicleLen(c);
    if (len < 0.5) continue;
    const g = ctx.createLinearGradient(0, c.by, 0, c.by + len);
    g.addColorStop(0, 'rgba(240, 248, 255, 0.95)'); g.addColorStop(0.6, 'rgba(200, 225, 255, 0.55)'); g.addColorStop(1, 'rgba(190, 220, 255, 0.12)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(c.x - c.w / 2, c.by); ctx.lineTo(c.x + c.w / 2, c.by);
    ctx.quadraticCurveTo(c.x + c.w * 0.25, c.by + len * 0.6, c.x + c.j, c.by + len);
    ctx.quadraticCurveTo(c.x - c.w * 0.25, c.by + len * 0.6, c.x - c.w / 2, c.by);
    ctx.fill();
  }
}
function draw() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  drawFlakes(true);
  drawIce();
  drawCap();
  if (ledge) drawLayer(lh, ledge.x0, ledge.y, ledge.x1);
  if (sleigh) drawSleigh(sleigh);
  for (const p of sparks) {
    const a = Math.max(0, 1 - p.age / p.life);
    ctx.globalAlpha = a; ctx.fillStyle = p.c;
    if (p.star) {
      const r = p.r * (0.6 + a);
      ctx.beginPath(); ctx.moveTo(p.x, p.y - r * 1.6); ctx.lineTo(p.x + r * 0.35, p.y - r * 0.35); ctx.lineTo(p.x + r * 1.6, p.y);
      ctx.lineTo(p.x + r * 0.35, p.y + r * 0.35); ctx.lineTo(p.x, p.y + r * 1.6); ctx.lineTo(p.x - r * 0.35, p.y + r * 0.35);
      ctx.lineTo(p.x - r * 1.6, p.y); ctx.lineTo(p.x - r * 0.35, p.y - r * 0.35); ctx.closePath(); ctx.fill();
    } else { ctx.beginPath(); ctx.arc(p.x, p.y, p.r * a, 0, Math.PI * 2); ctx.fill(); }
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(200, 228, 255, 0.85)';
  for (const p of drips) { ctx.beginPath(); ctx.ellipse(p.x, p.y, 1.1, 2.2, 0, 0, Math.PI * 2); ctx.fill(); }

  drawLayer(gh, 0, groundY, W);
  for (const m of snowmen) drawSnowman(m.x, surf(m.x), S, m.t / 1.6, m.face);
  for (const b of balls) {
    ball(b.x, b.y, b.r);
    ctx.strokeStyle = 'rgba(150, 165, 200, 0.5)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(b.x, b.y, b.r * 0.55, b.rot, b.rot + 1.2); ctx.stroke();
  }
  for (const d of debris) drawDebris(d);
  if (yeti) drawYeti(yeti);
  for (const p of puffs) {
    ctx.fillStyle = `rgba(255, 255, 255, ${0.16 * (1 - p.age / 1.4)})`;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r + p.age * 6, 0, Math.PI * 2); ctx.fill();
  }
  if (plow) drawPlow(plow);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.beginPath();
  for (const b of bits) { ctx.moveTo(b.x + b.r, b.y); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); }
  ctx.fill();
  drawFlakes(false);

  // Frost over everything, wiped away where the pointer goes.
  const fa = ease((iceLevel - 0.1) / 0.9);
  if (fa > 0.01) { ctx.globalAlpha = fa; ctx.drawImage(frost, 0, 0, W, H); ctx.globalAlpha = 1; }
}

// ---- loop: capped, and stopped when nothing moves or main says to pause ----------------------------------
/** 30 frames a second while things move; 20 while the PC is left alone (only snow and frost to see). */
let idle = false;
let running = true;
let dirty = true;
let timer: number | null = null;
let last = performance.now();
function schedule() {
  if (timer !== null || !running) return;
  const moving = busy();
  if (!moving && !dirty) return; // asleep until a message wakes it
  timer = window.setTimeout(() => {
    timer = null;
    requestAnimationFrame(frame);
  }, moving ? 1000 / (idle && !plow && !yeti && !sleigh ? 20 : 30) : 0);
}
function frame(now: number) {
  const dt = Math.min(1 / 15, Math.max(0, (now - last) / 1000));
  last = now;
  if (!running) return;
  update(dt);
  draw();
  dirty = false;
  schedule();
}
function wake() {
  dirty = true;
  if (timer === null) last = performance.now();
  schedule();
}

// ---- messages from the main process -----------------------------------------------------------------------
function setIsland(next: typeof isl) {
  const moved = !next || !isl || Math.abs(next.y - isl.y) > 2 || Math.abs((next.x0 + next.x1) / 2 - (isl.x0 + isl.x1) / 2) > 4;
  if (moved && isl && cap.length) spill(cap, isl.x0, (x) => islandTop(x), 60);
  const prev = isl;
  isl = next;
  if (!next) { cap = new Float32Array(0); return; }
  const n = Math.max(1, Math.round((next.x1 - next.x0) / COL));
  if (n !== cap.length) {
    // Same place, new width (the island grew or shrank): the snow on it is stretched to fit.
    const old = cap; cap = new Float32Array(n);
    if (!moved) for (let i = 0; i < n; i++) cap[i] = old.length ? old[Math.min(old.length - 1, Math.floor(i * old.length / n))] : 0;
  }
  if (!prev || moved) makeIcicles();
}
function setLedge(next: typeof ledge) {
  if (ledge && next && Math.abs(ledge.x0 - next.x0) <= 2 && Math.abs(ledge.x1 - next.x1) <= 2 && Math.abs(ledge.y - next.y) <= 2) return;
  // The window moved, changed size or another one came to the front: its snow falls off, and builds up again on the new one.
  if (ledge && lh.length) spill(lh, ledge.x0, () => ledge!.y, 40);
  ledge = next;
  lh = new Float32Array(next ? Math.max(1, Math.ceil((next.x1 - next.x0) / COL) + 1) : 0);
}

window.helo.onFestive((msg: FestiveMessage) => {
  switch (msg.type) {
    case 'scene':
      groundY = clamp(msg.ground, 40, H || msg.ground);
      setIsland(msg.island);
      setLedge(msg.ledge);
      break;
    case 'cursor':
      onCursor(msg.x, msg.y);
      if (iceLevel <= 0.05) return; // nothing to wipe: no need to wake up for it
      break;
    case 'idle':
      idle = msg.idle;
      if (idle) { iceTarget = 1; iceRate = 1 / 30; }
      else { iceTarget = 0; iceRate = 1 / 45; }
      break;
    case 'run':
      running = msg.on;
      if (!running && timer !== null) { clearTimeout(timer); timer = null; }
      break;
    case 'snow':
      snowing = msg.on;
      break;
    case 'act':
      if (msg.what === 'plow') startPlow();
      else if (msg.what === 'yeti') startYeti();
      else if (msg.what === 'sleigh') startSleigh();
      else for (let k = 0; k < 12; k++) if (buildSnowman(rand(60, W - 60))) break;
      break;
  }
  wake();
});

window.addEventListener('resize', () => { resize(); wake(); });
resize();
for (let k = 0; k < flakeTarget(); k++) flakes.push(newFlake(null, true));
window.helo.festiveReady();
wake();
