// The fling overlay: a transparent, click-through window over the island's display. While the island's line (or its
// pill, or Blink's face) is pulled and thrown, this page draws and moves it: it stretches like clay with its far end
// stuck to the edge, pops off into Blink as a black ball, flies with the pointer's speed, bounces or splats on the top
// or bottom of the screen and turns back into the line, which the island then takes over at the same spot.
// The physics is in shared/fling.ts; the drawing below is the prototype's (site/public/line-flick.html).
import { FlingBody, SHAPE, capsule, H_STEP, MAX_STEPS, N, flingSpeed } from '../../../shared/fling';
import type { FlingMessage } from '../../../shared/types';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
const ACCENT = '#ff8fb4';

let W = 0, H = 0, dpr = 1;
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 3);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
}
window.addEventListener('resize', resize);
resize();

let body: FlingBody | null = null;
let running = false;
let landed = false;
let frames = 0;
let last = 0, acc = 0;

// Blink's calm face (Blink.tsx and site/lib/blink.ts), on a 40 x 30 box.
function faceD(cx: number, cy: number, rx: number, top: number, bottom: number) {
  const K = 0.5523, t = cy - top, b = cy + bottom;
  return (
    `M${cx - rx} ${cy}C${cx - rx} ${cy - K * top} ${cx - K * rx} ${t} ${cx} ${t}` +
    `C${cx + K * rx} ${t} ${cx + rx} ${cy - K * top} ${cx + rx} ${cy}` +
    `C${cx + rx} ${cy + K * bottom} ${cx + K * rx} ${b} ${cx} ${b}` +
    `C${cx - K * rx} ${b} ${cx - rx} ${cy + K * bottom} ${cx - rx} ${cy}Z`);
}
const facePath = (cx: number, cy: number, rx: number, top: number, bottom: number) => new Path2D(faceD(cx, cy, rx, top, bottom));
const FACE_CALM = [facePath(14, 12, 3.3, 2.5, 2.5), facePath(26, 12, 3.3, 2.5, 2.5), facePath(20, 19.6, 2.6, -1.5, 1.5)];
const FACE_BLINK = [facePath(14, 12, 3.3, 0.5, 0.5), facePath(26, 12, 3.3, 0.5, 0.5), FACE_CALM[2]];
const blinking = (t: number) => (t % 3.2) < 0.12;

function draw() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const b = body;
  if (!b) return;

  for (const r of b.ripples) {
    const t = r.t / 0.55, len = (30 + 150 * r.size) * (0.3 + t), a = (1 - t) * 0.8;
    ctx.strokeStyle = ACCENT; ctx.globalAlpha = a; ctx.lineWidth = 2.5 * (1 - t) + 0.5; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(r.x - r.tx * len, r.y - r.ty * len); ctx.lineTo(r.x - r.tx * len * 0.35, r.y - r.ty * len * 0.35);
    ctx.moveTo(r.x + r.tx * len * 0.35, r.y + r.ty * len * 0.35); ctx.lineTo(r.x + r.tx * len, r.y + r.ty * len);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  ctx.fillStyle = ACCENT;
  for (const p of b.drops) {
    const sp = Math.hypot(p.vx, p.vy), s = Math.min(2.2, 1 + sp / 900);
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(p.vy, p.vx));
    ctx.beginPath(); ctx.ellipse(0, 0, p.r * s, p.r / Math.sqrt(s), 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  // The clay: a smooth outline through the points, lit from the top left.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, cx = 0, cy = 0;
  for (let i = 0; i < N; i++) {
    cx += b.px[i]; cy += b.py[i];
    x0 = Math.min(x0, b.px[i]); x1 = Math.max(x1, b.px[i]);
    y0 = Math.min(y0, b.py[i]); y1 = Math.max(y1, b.py[i]);
  }
  cx /= N; cy /= N;
  const rad = Math.max(6, Math.max(x1 - x0, y1 - y0) / 2);
  const minor = Math.max(3, Math.min(x1 - x0, y1 - y0) / 2);
  const g = ctx.createRadialGradient(cx - minor * 0.35, cy - minor * 0.45, 0, cx, cy, rad * 1.15);
  g.addColorStop(0, '#ffd3e1'); g.addColorStop(0.35, ACCENT); g.addColorStop(1, '#d95d8a');
  ctx.fillStyle = g;
  ctx.shadowColor = 'rgba(255, 143, 180, 0.35)'; ctx.shadowBlur = 16;
  ctx.beginPath();
  const mid = (i: number): [number, number] => { const j = (i + 1) % N; return [(b.px[i] + b.px[j]) / 2, (b.py[i] + b.py[j]) / 2]; };
  let [mx, my] = mid(N - 1);
  ctx.moveTo(mx, my);
  for (let i = 0; i < N; i++) { [mx, my] = mid(i); ctx.quadraticCurveTo(b.px[i], b.py[i], mx, my); }
  ctx.closePath();
  // Picked up by the pill (black, no glow) it has no pink under it until it is torn off.
  if (b.dockShape === SHAPE.line) ctx.fill();
  ctx.shadowBlur = 0;

  // Blink's look: black like the mascot with a faint rim, so it shows on a dark desktop. It turns pink half a second
  // after it is back on an edge (ink). The face shows only while it is a ball.
  if (b.ink > 0.01) {
    ctx.globalAlpha = b.ink;
    ctx.fillStyle = '#000'; ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.globalAlpha = 1;
  }
  const round = b.roundness();
  if (round > 0.02) {
    const s = (Math.min(x1 - x0, y1 - y0) / 46) * 1.05;
    ctx.save();
    ctx.globalAlpha = round * round;
    ctx.translate(cx, cy); ctx.scale(s, s); ctx.translate(-20, -15.5);
    ctx.fillStyle = '#fff';
    for (const p of blinking(performance.now() / 1000) ? FACE_BLINK : FACE_CALM) ctx.fill(p);
    ctx.restore();
  }
}

function frame(now: number) {
  if (!running || !body) return;
  const dt = Math.min(1 / 30, (now - last) / 1000);
  last = now;
  acc += dt;
  let n = 0;
  while (acc >= H_STEP && n < MAX_STEPS) { body.step(H_STEP); body.stepDrops(H_STEP); acc -= H_STEP; n++; }
  if (n === MAX_STEPS) acc = 0;
  draw();
  // The first frame is on the screen by the second: the island can hide its own line now.
  if (++frames === 2) window.helo.flingReport({ type: 'shown' });
  checkOver();
  if (!landed && frames > 2 && body.settled() && (body.dock.edge === 'top' || body.dock.edge === 'bottom')) {
    landed = true;
    over = false; // main takes the pointer away from this window as the island comes back
    window.helo.flingReport({ type: 'landed', edge: body.dock.edge, x: body.dock.pos, line: body.dockShape === SHAPE.line });
  }
  requestAnimationFrame(frame);
}

/** The island page's (0, 0) on this overlay: its moves and its release come in its own pixels. */
let origin = { x: 0, y: 0 };
let released = false;
/**
 * The moves and the release come straight from the island page, the start through main: the first moves (or even the
 * release, for a very quick flick) can arrive before the start. They wait here a moment.
 */
let early: { move: { x: number; y: number } | null; up: { x: number; y: number; vx: number; vy: number } | null; at: number } = { move: null, up: null, at: 0 };

function start(msg: Extract<FlingMessage, { type: 'start' }>) {
  if (window.innerWidth !== W || window.innerHeight !== H) resize();
  const b = new FlingBody(msg.bounds);
  const { rect } = msg;
  const shape = msg.line ? SHAPE.line : capsule(Math.max(rect.width, rect.height), rect.height);
  const along = rect.x + rect.width / 2;
  if (msg.edge) b.placeDocked(msg.edge, along, shape, msg.line ? 0 : 1);
  else b.placeLoose(along, rect.y + rect.height / 2, shape, 1);
  b.press(msg.down.x, msg.down.y);
  b.move(msg.x, msg.y);
  origin = msg.origin;
  body = b;
  landed = false;
  frames = 0;
  over = false;
  held = null;
  pointer = null;
  released = false;
  acc = 0;
  last = performance.now();
  if (performance.now() - early.at < 500) {
    if (early.move) b.move(early.move.x + origin.x, early.move.y + origin.y);
    if (early.up) up(early.up);
  }
  early = { move: null, up: null, at: 0 };
  if (!running) {
    running = true;
    requestAnimationFrame(frame);
  }
}

function up(m: { x: number; y: number; vx: number; vy: number }) {
  if (!body || released) return;
  released = true;
  body.move(m.x + origin.x, m.y + origin.y);
  body.release(m.vx, m.vy);
  pointer = { x: m.x + origin.x, y: m.y + origin.y };
}

// Catching it: as in the prototype it can be taken hold of again at any time, in flight or just landed. Once let go,
// this window sees the pointer pass (forwarded, without taking it); main lets it take the pointer while it is on the ball.
let pointer: { x: number; y: number } | null = null;
let over = false;
let held: { id: number; trail: { x: number; y: number; t: number }[] } | null = null;

function checkOver() {
  if (!body || !released || landed || held) return;
  const now = pointer !== null && body.hit(pointer.x, pointer.y);
  if (now === over) return;
  over = now;
  window.helo.flingReport({ type: 'over', over });
}
canvas.addEventListener('pointerdown', (e) => {
  if (!body || !released || landed || held || e.button !== 0 || !body.hit(e.clientX, e.clientY)) return;
  held = { id: e.pointerId, trail: [{ x: e.clientX, y: e.clientY, t: e.timeStamp }] };
  try { canvas.setPointerCapture(e.pointerId); } catch { /* fine without */ }
  body.press(e.clientX, e.clientY);
  window.helo.flingReport({ type: 'caught' });
});
canvas.addEventListener('pointermove', (e) => {
  pointer = { x: e.clientX, y: e.clientY };
  if (!held || e.pointerId !== held.id) return;
  held.trail.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
  while (held.trail.length > 2 && e.timeStamp - held.trail[0].t > 90) held.trail.shift();
  body?.move(e.clientX, e.clientY);
});
function letGo(e: PointerEvent) {
  if (!held || e.pointerId !== held.id) return;
  const v = flingSpeed(held.trail, e.timeStamp);
  held = null;
  body?.release(v.vx, v.vy);
  window.helo.flingReport({ type: 'thrown' });
}
canvas.addEventListener('pointerup', letGo);
canvas.addEventListener('pointercancel', letGo);
canvas.addEventListener('lostpointercapture', letGo);

window.helo.onFling((msg) => {
  if (msg.type === 'start') start(msg);
  else if (msg.type === 'move') {
    if (body && !released) body.move(msg.x + origin.x, msg.y + origin.y);
    else early = { ...early, move: { x: msg.x, y: msg.y }, at: performance.now() };
  } else if (msg.type === 'up') {
    // Still showing the last throw: this one's start is on its way.
    if (body && !released) up(msg);
    else early = { ...early, up: msg, at: performance.now() };
  } else if (msg.type === 'clear') {
    // The island shows the line again: clear the canvas, so the hidden window has nothing left on it next time.
    running = false;
    body = null;
    draw();
  }
});

window.helo.flingReport({ type: 'ready' });
