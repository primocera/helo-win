// Draws a pile of snow (a SnowField) with some volume: a soft shadow under it, a body shaded blue-grey
// toward its foot and on the faces turned from the light (which comes from the upper left), a lit top
// surface with a bright rim, sparkle glints, tread marks where the bulldozer scraped, and on a window
// ledge rounded ends with a cornice hanging over the leeward one. The pile is drawn into its own canvas
// and only redrawn where it changed, so a frame costs one drawImage for it.
import type { SnowField } from './snowfield';

const hash = (i: number, s: number) => { const v = Math.sin(i * 12.9898 + s * 78.233) * 43758.5453; return v - Math.floor(v); };

export class SnowLayer {
  readonly cv = document.createElement('canvas');
  private readonly c = this.cv.getContext('2d')!;
  /** The canvas's top-left corner and size, in the overlay's pixels. */
  ox = 0; oy = 0; cw = 0; ch = 0;
  private scale = 1;
  private lastRender = -1;
  private empty = true;
  readonly pad: number;

  constructor(readonly field: SnowField, readonly x0: number, readonly baseY: number, readonly x1: number,
    readonly kind: 'ground' | 'ledge', readonly lee: number, dpr: number) {
    this.pad = kind === 'ledge' ? 34 : 0;
    this.scale = Math.min(2, Math.max(1, dpr));
    const top = field.hard + 14, bottom = kind === 'ledge' ? 22 : 16;
    this.ox = x0 - this.pad; this.oy = baseY - top;
    this.cw = (x1 - x0) + this.pad * 2; this.ch = top + bottom;
    this.cv.width = Math.max(1, Math.ceil(this.cw * this.scale));
    this.cv.height = Math.max(1, Math.ceil(this.ch * this.scale));
    field.markAll();
  }

  /**
   * Redraws the changed part of the pile: at once when `urgent` (something is digging or pushing),
   * otherwise at most eight times a second, which is plenty for snow settling flake by flake.
   */
  flush(now: number, urgent: boolean) {
    const f = this.field;
    if (!f.dirty) return;
    if (!urgent && now - this.lastRender < 125) return;
    this.lastRender = now;
    let lo = f.dirtyLo, hi = f.dirtyHi;
    f.clearDirty();
    // Shading looks at neighbours, and the ends of a ledge draw past the last column.
    lo -= 5; hi += 5;
    const full = this.kind === 'ledge' && (lo <= 6 || hi >= f.n - 7);
    const col = f.col, s = this.scale;
    // Whole device pixels, so redrawn stretches meet without a seam.
    const xa = full ? this.ox : Math.floor((this.x0 + Math.max(0, lo) * col - this.ox) * s) / s + this.ox;
    const xb = full ? this.ox + this.cw : Math.ceil((Math.min(this.cw, this.x0 + (Math.min(f.n - 1, hi) + 1) * col - this.ox)) * s) / s + this.ox;
    this.render(xa, xb);
  }

  draw(ctx: CanvasRenderingContext2D) {
    if (this.empty) return;
    ctx.drawImage(this.cv, this.ox, this.oy, this.cw, this.ch);
  }

  /** The end of the ledge where the cornice hangs (1 right, -1 left). */
  private endShape(side: number, he: number) {
    const lee = side === this.lee;
    return { o: lee ? Math.min(he * 0.55, 24) : Math.min(he * 0.22, 5), droop: lee ? Math.min(he * 0.32, 13) : 0 };
  }

  /** The outline of the pile's top, from its left end to its right (smooth curves through the columns). */
  private topPath(p: Path2D, h: Float32Array) {
    const col = this.field.col, n = h.length, by = this.baseY, x0 = this.x0;
    let px = x0, py = by - h[0];
    p.lineTo(px, py);
    for (let i = 0; i < n; i++) {
      const x = Math.min(this.x1, x0 + (i + 0.5) * col), y = by - h[i];
      p.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
      px = x; py = y;
    }
    p.lineTo(this.x1, by - h[n - 1]);
  }

  private bodyPath(h: Float32Array): Path2D {
    const p = new Path2D(), by = this.baseY, n = h.length;
    if (this.kind === 'ledge') {
      // Left end: from the foot of the end (or the cornice's lip) up to the top.
      const he = h[0], { o, droop } = this.endShape(-1, he);
      p.moveTo(this.x0, by);
      if (he > 0.5) {
        p.quadraticCurveTo(this.x0 - o * 0.2, by + droop * 0.6, this.x0 - o * 0.55, by + droop);
        p.quadraticCurveTo(this.x0 - o * 0.9, by + droop * 0.9, this.x0 - o, by - he * 0.45 + droop * 0.2);
        p.bezierCurveTo(this.x0 - o * 1.05, by - he * 0.75, this.x0 - o * 0.7, by - he, this.x0, by - he);
      }
      this.topPath(p, h);
      const he2 = h[n - 1], e2 = this.endShape(1, he2);
      if (he2 > 0.5) {
        const x1 = this.x1, o2 = e2.o, d2 = e2.droop;
        p.bezierCurveTo(x1 + o2 * 0.7, by - he2, x1 + o2 * 1.05, by - he2 * 0.75, x1 + o2, by - he2 * 0.45 + d2 * 0.2);
        p.quadraticCurveTo(x1 + o2 * 0.9, by + d2 * 0.9, x1 + o2 * 0.55, by + d2);
        p.quadraticCurveTo(x1 + o2 * 0.2, by + d2 * 0.6, x1, by);
      } else p.lineTo(this.x1, by);
    } else {
      p.moveTo(this.x0, by);
      this.topPath(p, h);
      p.lineTo(this.x1, by);
    }
    p.closePath();
    return p;
  }

  private render(xa: number, xb: number) {
    const c = this.c, f = this.field, h = f.h, n = f.n, col = f.col, by = this.baseY, x0 = this.x0;
    c.setTransform(this.scale, 0, 0, this.scale, -this.ox * this.scale, -this.oy * this.scale);
    c.save();
    c.beginPath(); c.rect(xa, this.oy, xb - xa, this.ch); c.clip();
    c.clearRect(xa, this.oy, xb - xa, this.ch);
    let max = 0;
    for (let i = 0; i < n; i++) if (h[i] > max) max = h[i];
    this.empty = max < 0.3;
    if (this.empty) { c.restore(); return; }
    const ia = Math.max(0, Math.floor((xa - x0) / col) - 1), ib = Math.min(n - 1, Math.ceil((xb - x0) / col) + 1);
    const X = (i: number) => x0 + (i + 0.5) * col;
    // Over a few columns, so the shading follows the drifts rather than every flake.
    const slope = (i: number) => (h[Math.min(n - 1, i + 3)] - h[Math.max(0, i - 3)]) / ((Math.min(n - 1, i + 3) - Math.max(0, i - 3)) * col);
    // How deep the lit top face reads: more on flat tops, less on steep sides and thin layers.
    const band = (i: number) => { const s = slope(i); return Math.min(h[i], (3 + Math.min(h[i], 140) * 0.085) / (1 + s * s * 3)); };

    // 1. A soft shadow on the window or taskbar under the pile, deeper under deep snow.
    const sh = c.createLinearGradient(0, by, 0, by + 14);
    sh.addColorStop(0, 'rgba(30, 40, 72, 0.30)'); sh.addColorStop(1, 'rgba(30, 40, 72, 0)');
    c.fillStyle = sh;
    c.beginPath(); c.moveTo(X(ia), by);
    for (let i = ia; i <= ib; i++) c.lineTo(X(i), by + (h[i] > 0.3 ? Math.min(14, 2 + h[i] * 0.07) : 0));
    c.lineTo(X(ib), by); c.closePath(); c.fill();

    const body = this.bodyPath(h);
    // 2. A faint blue edge outside the rim, so the snow still shows in front of a white window.
    c.lineJoin = 'round';
    c.strokeStyle = 'rgba(110, 130, 178, 0.5)'; c.lineWidth = 2.6; c.stroke(body);

    // 3. The body: bright high up, cooler toward its foot.
    const top = by - Math.max(max, 12);
    const g = c.createLinearGradient(0, top, 0, by);
    g.addColorStop(0, '#fbfdff'); g.addColorStop(0.45, '#eef3fa'); g.addColorStop(0.85, '#d2dbeb'); g.addColorStop(1, '#bccadf');
    c.fillStyle = g; c.fill(body);

    c.save();
    c.clip(body);
    // 4. Faces turned from the light go blue-grey, faces turned to it a little brighter.
    for (let i = ia; i <= ib; i++) {
      if (h[i] < 2) continue;
      const s = slope(i), y = by - h[i] + band(i);
      if (s < -0.06) { c.globalAlpha = Math.min(0.34, -s * 0.36); c.fillStyle = '#6474a5'; c.fillRect(x0 + i * col, y, col, by - y); }
      else if (s > 0.06) { c.globalAlpha = Math.min(0.3, s * 0.32); c.fillStyle = '#ffffff'; c.fillRect(x0 + i * col, y, col, by - y); }
    }
    c.globalAlpha = 1;
    // 5. Contact shade at the foot.
    const ao = c.createLinearGradient(0, by - 16, 0, by);
    ao.addColorStop(0, 'rgba(96, 114, 160, 0)'); ao.addColorStop(1, 'rgba(96, 114, 160, 0.38)');
    c.fillStyle = ao; c.fillRect(xa, by - 16, xb - xa, 16 + 30);
    // 6. The lit top face: a white band following the top, with a soft blue crease at its lower edge.
    const face = new Path2D();
    face.moveTo(X(ia), by - h[ia]);
    for (let i = ia; i <= ib; i++) face.lineTo(X(i), by - h[i] - 1);
    for (let i = ib; i >= ia; i--) face.lineTo(X(i), by - h[i] + band(i));
    face.closePath();
    c.fillStyle = 'rgba(255, 255, 255, 0.97)'; c.fill(face);
    c.strokeStyle = 'rgba(150, 168, 210, 0.32)'; c.lineWidth = 1;
    c.beginPath();
    for (let i = ia; i <= ib; i++) { const y = by - h[i] + band(i); if (i === ia) c.moveTo(X(i), y); else c.lineTo(X(i), y); }
    c.stroke();
    // 7. Glints: tiny sparkles in the snow, a few tinted, fixed per column so they do not swim.
    for (let i = ia; i <= ib; i++) {
      const r1 = hash(i, 1);
      if (r1 > 0.11 || h[i] < 4) continue;
      const r2 = hash(i, 2), r3 = hash(i, 3);
      const y = by - h[i] + 1 + r2 * Math.max(2, h[i] - 3) * 0.85;
      c.fillStyle = r3 < 0.2 ? 'rgba(255, 215, 232, 0.95)' : r3 < 0.45 ? 'rgba(205, 236, 255, 0.95)' : 'rgba(255, 255, 255, 1)';
      const s = 0.7 + r3 * 0.9;
      c.fillRect(X(i) + (r2 - 0.5) * col - s / 2, y - s / 2, s, s);
    }
    // 8. Tread marks where the bulldozer scraped and no new snow has covered them yet.
    c.fillStyle = 'rgba(110, 126, 168, 0.55)';
    for (let i = ia; i <= ib; i++) if (f.scraped[i] && i % 3 === 0 && h[i] < 6) c.fillRect(X(i) - 0.8, by - h[i], 1.6, Math.max(1, h[i]));
    c.restore();

    // 9. A crisp bright rim along the top.
    c.beginPath();
    const rim = new Path2D();
    rim.moveTo(x0, by - h[0]);
    this.topPath(rim, h);
    c.strokeStyle = 'rgba(255, 255, 255, 1)'; c.lineWidth = 1.3; c.lineCap = 'round'; c.stroke(rim);
    c.restore();
  }
}
