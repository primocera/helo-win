// Tests for the winter overlay's snow piles: flakes add to them up to a cap, they slide off slopes
// steeper than the angle of repose without losing snow, and the bulldozer and the snowmen take real
// snow out of them (and nothing is made up or lost on the way).
import { test, expect } from 'vitest';
import { SnowField, driftProfile, SHOWER } from '../src/renderer/src/festive/snowfield';

const COL = 3;
const close = (a: number, b: number, eps = 1e-3) => expect(Math.abs(a - b)).toBeLessThan(eps * Math.max(1, Math.abs(b)));

test('snowfield: landing flakes build up, report what stayed, and stop at the cap', () => {
  const f = new SnowField(100, COL, 50);
  let added = 0;
  for (let k = 0; k < 200; k++) added += f.deposit(150, 4);
  close(f.total(), added);
  expect(f.h[50]).toBeGreaterThan(20);
  // Keep piling: no column ever goes over the cap.
  for (let k = 0; k < 5000; k++) f.deposit(30 + (k % 240), 6);
  for (let i = 0; i < f.n; i++) expect(f.h[i]).toBeLessThanOrEqual(50 + 1e-4);
  expect(f.dirty).toBe(true);
});

test('snowfield: a drift profile thickens the leeward end and keeps mounds when full', () => {
  const ph = [0.3, 1.2, 2.5];
  const right = driftProfile(400, COL, 1, ph, 0.6);
  const left = driftProfile(400, COL, -1, ph, 0.6);
  expect(right[399]).toBeGreaterThan(right[0]);
  expect(left[0]).toBeGreaterThan(left[399]);
  const f = new SnowField(400, COL, 100, right);
  for (let k = 0; k < 40000; k++) f.deposit((k * 7.3) % 1200, 5);
  let lo = Infinity, hi = 0;
  for (let i = 0; i < f.n; i++) { lo = Math.min(lo, f.h[i]); hi = Math.max(hi, f.h[i]); }
  expect(hi - lo).toBeGreaterThan(20); // not a flat strip
});

test('snowfield: avalanches keep slopes at the angle of repose and conserve snow', () => {
  const f = new SnowField(200, COL, 300);
  f.add(300, 6000, 1); // a tall spike in the middle
  const before = f.total();
  for (let k = 0; k < 2000; k++) f.relax(2.2, 0.5, k % 2 === 1);
  close(f.total(), before);
  for (let i = 0; i < f.n - 1; i++) expect(Math.abs(f.h[i] - f.h[i + 1])).toBeLessThan(2.2 + 0.1);
  expect(f.relax(2.2, 0.5).moved).toBeLessThan(0.05);
});

test('snowfield: snow slides off an open end, and every bit of it is reported', () => {
  const f = new SnowField(60, COL, 60);
  for (let i = 0; i < f.n; i++) f.h[i] = 40;
  const before = f.total();
  let off = 0;
  for (let k = 0; k < 400; k++) { const r = f.relax(2, 0.5, k % 2 === 1, -1, 30, 5); off += r.offL + r.offR; }
  close(f.total() + off, before);
  expect(off).toBeGreaterThan(0);
  expect(f.h[0]).toBeLessThanOrEqual(30 + 0.5); // the cornice end holds more
  expect(f.h[f.n - 1]).toBeLessThanOrEqual(5 + 0.5);
});

test('snowfield: nothing slides through a barrier (the bulldozer blade)', () => {
  const f = new SnowField(100, COL, 200);
  for (let i = 51; i < 100; i++) f.h[i] = 100;
  for (let k = 0; k < 100; k++) f.relax(2.2, 0.5, k % 2 === 1, 50);
  for (let i = 0; i <= 50; i++) expect(f.h[i]).toBe(0);
});

test('snowfield: the bulldozer scoops what is there, leaves a thin layer, and pushing it on conserves snow', () => {
  const f = new SnowField(300, COL, 120, driftProfile(300, COL, 1, [1, 2, 3], 0.5));
  for (let k = 0; k < 20000; k++) f.deposit((k * 13.7) % 900, 4);
  const start = f.total();
  let carry = 0, off = 0;
  const HEAP = 3000;
  for (let x = 0; x < 900 + 60; x += 3) {
    const nf = x;
    const i = Math.floor(nf / COL);
    if (i < f.n) carry += f.take(i, i, 2);
    if (carry > HEAP) {
      const fx = nf + 40;
      if (fx < 900) carry = HEAP + f.add(fx, carry - HEAP, 6);
    }
    for (let p = 0; p < 2; p++) f.relax(2.2, 0.5, p === 1, i);
  }
  off = carry; // pushed off the screen's edge
  close(f.total() + off, start, 1e-3);
  for (let i = 0; i < f.n; i++) expect(f.h[i]).toBeLessThanOrEqual(2 + 1e-4);
  expect(f.scraped[10]).toBe(1);
  expect(off).toBeGreaterThan(start * 0.8);
});

test('snowfield: digging takes snow from a bowl, no deeper than the floor, and only what is there', () => {
  const f = new SnowField(100, COL, 100);
  for (let i = 0; i < f.n; i++) f.h[i] = 30;
  const before = f.total();
  const avail = f.available(150, 40, 2);
  const got = f.dig(150, 40, 1500, 2);
  close(got, 1500);
  close(f.total(), before - got);
  expect(f.h[50]).toBeLessThan(f.h[40]); // deepest in the middle
  expect(f.h[10]).toBe(30); // outside the bowl untouched
  // Asking for more than there is gives what there is.
  const more = f.dig(150, 40, 1e9, 2);
  expect(got + more).toBeLessThanOrEqual(avail + 1e-3);
  expect(got + more).toBeGreaterThan(avail * 0.9);
  for (let i = 0; i < f.n; i++) expect(f.h[i]).toBeGreaterThanOrEqual(2 - 1e-4);
});

test('snowfield: adding snow back spreads it and returns what did not fit', () => {
  const f = new SnowField(20, COL, 10); // hard limit 13 per column
  const left = f.add(30, 10000, 2);
  close(f.total() + left, 10000);
  for (let i = 0; i < f.n; i++) expect(f.h[i]).toBeLessThanOrEqual(13 + 1e-4);
  expect(left).toBeGreaterThan(0);
  expect(f.heightAt(31.5)).toBeGreaterThan(0);
});

test('snowfield: a bow wave is only added up to its limit, and the rest is handed back', () => {
  const f = new SnowField(40, COL, 200);
  const left = f.add(60, 5000, 6, 20);
  for (let i = 0; i < f.n; i++) expect(f.h[i]).toBeLessThanOrEqual(20 + 1e-4);
  close(f.total() + left, 5000);
});

test('snowfield: smoothing rounds off spikes without losing snow, and not across a barrier', () => {
  const f = new SnowField(50, COL, 100);
  f.h[20] = 30; f.h[40] = 30;
  const before = f.total();
  for (let k = 0; k < 50; k++) f.smooth(0.2, 39);
  close(f.total(), before);
  expect(f.h[20]).toBeLessThan(15);
  expect(f.h[19]).toBeGreaterThan(0);
  expect(f.h[39]).toBe(0); // the barrier sits between 39 and 40
});

test('snow: after the bulldozer, the snow that tumbles down is enough for a snowman', () => {
  const f = new SnowField(200, 3, 200);
  f.h.fill(2);
  for (let k = 0; k < SHOWER.clumps; k++) f.add(300 + SHOWER.spread * (2 * k / (SHOWER.clumps - 1) - 1), SHOWER.each, 4);
  for (let k = 0; k < 90; k++) f.relax(2.2, 0.5, k % 2 === 1);
  // The smallest snowman (half size) needs 2 x 250 of snow within its reach (55 px).
  expect(f.available(300, 55, 2)).toBeGreaterThan(800);
});
