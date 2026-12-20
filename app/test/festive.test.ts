// Tests for the festive update's rules: the season lock, the once-a-season banner, the evening
// bulldozer, the sleigh's timing and where snow can settle.
import { test, expect } from 'vitest';
import { isFestiveSeason, seasonYear, shouldAnnounce, eveningPlowDue, nextSleighMs, windowLedge, sameLedge, groundY } from '../src/main/festive';
import { normalizeSettings, updateSettings, DEFAULT_SETTINGS } from '../src/main/settings';

// Local dates (months count from 0).
const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m, d, h, min);

test('festive: the season is 1 December to 6 January, by the local date', () => {
  expect(isFestiveSeason(at(2026, 10, 30, 23, 59))).toBe(false);
  expect(isFestiveSeason(at(2026, 11, 1, 0, 0))).toBe(true);
  expect(isFestiveSeason(at(2026, 11, 20))).toBe(true);
  expect(isFestiveSeason(at(2026, 11, 31, 23, 59))).toBe(true);
  expect(isFestiveSeason(at(2027, 0, 1))).toBe(true);
  expect(isFestiveSeason(at(2027, 0, 6, 23, 59))).toBe(true);
  expect(isFestiveSeason(at(2027, 0, 7, 0, 0))).toBe(false);
  expect(isFestiveSeason(at(2026, 6, 1))).toBe(false);
  expect(isFestiveSeason(at(2026, 1, 6))).toBe(false); // 6 February, not 6 January
});

test('festive: a season is named by the year it starts in', () => {
  expect(seasonYear(at(2026, 11, 20))).toBe(2026);
  expect(seasonYear(at(2027, 0, 3))).toBe(2026);
});

test('festive: the banner shows once per season, and never outside it', () => {
  expect(shouldAnnounce(0, at(2026, 11, 1))).toBe(true);
  expect(shouldAnnounce(2026, at(2026, 11, 20))).toBe(false);
  expect(shouldAnnounce(2026, at(2027, 0, 5))).toBe(false);
  expect(shouldAnnounce(2025, at(2026, 11, 2))).toBe(true);
  expect(shouldAnnounce(0, at(2026, 10, 30))).toBe(false);
  expect(shouldAnnounce(0, at(2027, 0, 7))).toBe(false);
});

test('festive: the bulldozer comes once each evening from 19:30, not on a late start', () => {
  expect(eveningPlowDue(at(2026, 11, 20, 19, 29), '').due).toBe(false);
  const first = eveningPlowDue(at(2026, 11, 20, 19, 30), '');
  expect(first.due).toBe(true);
  expect(eveningPlowDue(at(2026, 11, 20, 19, 45), first.day).due).toBe(false);
  expect(eveningPlowDue(at(2026, 11, 20, 23, 0), '').due).toBe(false);
  expect(eveningPlowDue(at(2026, 11, 21, 19, 31), first.day).due).toBe(true);
});

test('festive: the sleigh comes back after one to two hours', () => {
  expect(nextSleighMs(0)).toBe(60 * 60_000);
  expect(nextSleighMs(0.999)).toBeLessThanOrEqual(120 * 60_000);
  expect(nextSleighMs(5)).toBe(120 * 60_000);
});

test('festive: snow settles on the top edge of the window in front, scaled to the display', () => {
  const monitor = { left: 0, top: 0, right: 2880, bottom: 1620 }; // 150 % scaling: Windows' pixels
  const display = { width: 1920, height: 1080 };
  const ledge = windowLedge({ left: 300, top: 300, right: 1800, bottom: 1200 }, monitor, display);
  expect(ledge).toEqual({ x0: 207, x1: 1193, y: 200 });
  // Maximised (its top is the screen's top) or too close to it: nothing to settle on.
  expect(windowLedge({ left: -11, top: -11, right: 2891, bottom: 1580 }, monitor, display)).toBeNull();
  // Too narrow, or below the bottom.
  expect(windowLedge({ left: 300, top: 300, right: 380, bottom: 400 }, monitor, display)).toBeNull();
  expect(windowLedge({ left: 300, top: 1600, right: 1800, bottom: 1700 }, monitor, display)).toBeNull();
  expect(windowLedge({ left: 0, top: 0, right: 0, bottom: 0 }, { left: 0, top: 0, right: 0, bottom: 0 }, display)).toBeNull();
});

test('festive: a ledge that moved a pixel or two is the same ledge', () => {
  expect(sameLedge({ x0: 10, x1: 500, y: 100 }, { x0: 11, x1: 502, y: 99 })).toBe(true);
  expect(sameLedge({ x0: 10, x1: 500, y: 100 }, { x0: 10, x1: 500, y: 140 })).toBe(false);
  expect(sameLedge(null, null)).toBe(true);
  expect(sameLedge(null, { x0: 0, x1: 100, y: 50 })).toBe(false);
});

test('festive: the ground is the taskbar top edge, or the screen bottom without one there', () => {
  expect(groundY({ y: 0, height: 1080 }, { y: 0, height: 1040 })).toBe(1040);
  expect(groundY({ y: 0, height: 1080 }, { y: 40, height: 1040 })).toBe(1080); // taskbar at the top
  expect(groundY({ y: -1080, height: 1080 }, { y: -1080, height: 1032 })).toBe(1032);
});

test('festive: settings keep the Winter switch and the season seen', () => {
  expect(DEFAULT_SETTINGS.features.winter).toBe(true);
  expect(DEFAULT_SETTINGS.festive).toEqual({ seenYear: 0, snow: true });
  const s = updateSettings(DEFAULT_SETTINGS, { features: { winter: false }, festive: { seenYear: 2026 } });
  expect(s.features.winter).toBe(false);
  expect(s.festive).toEqual({ seenYear: 2026, snow: true });
  expect(normalizeSettings({ festive: { seenYear: 'x', snow: 3 } }).festive).toEqual({ seenYear: 0, snow: true });
});
