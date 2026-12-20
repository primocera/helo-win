// The festive update: winter on the desktop (snow, Blink's bulldozer, snowmen, a yeti, ice and
// Blink's sleigh), drawn by a click-through overlay window. This file holds the rules that decide
// when it runs and where snow can lie, as pure functions, so they can be tested without Electron.

/**
 * The season is 1 December to 6 January, by the local date. Outside it the overlay is never made and
 * nothing can turn it on: this is the one place that decides.
 */
export function isFestiveSeason(date: Date): boolean {
  const m = date.getMonth();
  const d = date.getDate();
  return (m === 11 && d >= 1) || (m === 0 && d <= 6);
}

/** Which season a date belongs to, named by the year it starts in (6 January 2027 is the 2026 season). */
export function seasonYear(date: Date): number {
  return date.getMonth() === 0 ? date.getFullYear() - 1 : date.getFullYear();
}

/** The "Festive update" banner shows once per season: when the season starts, or on the first launch in it. */
export function shouldAnnounce(seenYear: number, date: Date): boolean {
  return isFestiveSeason(date) && seenYear !== seasonYear(date);
}

const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;

/**
 * The bulldozer comes by itself once each evening, at 19:30 local time, to clear the snow. Only in the
 * hour after: started at midnight, the app does not send it at once. `lastDay` is the day it last came.
 */
export function eveningPlowDue(date: Date, lastDay: string): { due: boolean; day: string } {
  const day = dayKey(date);
  const min = date.getHours() * 60 + date.getMinutes();
  return { due: day !== lastDay && min >= 19 * 60 + 30 && min < 20 * 60 + 30, day };
}

/** How long until the sleigh flies past again: one to two hours. `r` is a random number in [0, 1). */
export function nextSleighMs(r: number): number {
  return Math.round((60 + Math.min(1, Math.max(0, r)) * 60) * 60_000);
}

/** After the PC has been left alone this long, frost and icicles start to grow. */
export const FROST_IDLE_S = 60;

export interface Rect { left: number; top: number; right: number; bottom: number }

/** A top edge snow can lie on, in the overlay's own pixels (its top-left corner is 0,0). */
export interface Ledge { x0: number; x1: number; y: number }

/**
 * The top edge of the window in front, as a ledge in the overlay. The window and its monitor come from
 * the Windows helper in Windows' units, the display from Electron in its own, so the window is placed
 * as a share of its monitor (as `windowUnder` does). Null when there is nothing to settle on: the
 * window is on another monitor, is maximised or fullscreen (its top is the screen's top, where snow
 * cannot pile up), or is too narrow to bother.
 */
export function windowLedge(win: Rect, monitor: Rect, display: { width: number; height: number }): Ledge | null {
  const mw = monitor.right - monitor.left;
  const mh = monitor.bottom - monitor.top;
  if (!(mw > 0 && mh > 0 && display.width > 0 && display.height > 0)) return null;
  if (![win.left, win.top, win.right, win.bottom].every(Number.isFinite)) return null;
  const sx = display.width / mw;
  const sy = display.height / mh;
  // Windows 10 draws an invisible 7 px resize border left and right of most windows; the top has none.
  const x0 = Math.max(0, (win.left - monitor.left) * sx + 7);
  const x1 = Math.min(display.width, (win.right - monitor.left) * sx - 7);
  const y = (win.top - monitor.top) * sy;
  if (y < 12 || y > display.height - 40 || x1 - x0 < 60) return null;
  return { x0: Math.round(x0), x1: Math.round(x1), y: Math.round(y) };
}

/** Two ledges are the same place when neither edge has moved more than a couple of pixels. */
export function sameLedge(a: Ledge | null, b: Ledge | null): boolean {
  if (!a || !b) return a === b;
  return Math.abs(a.x0 - b.x0) <= 2 && Math.abs(a.x1 - b.x1) <= 2 && Math.abs(a.y - b.y) <= 2;
}

/**
 * Where snow lands at the bottom: the taskbar's top edge when the taskbar is at the bottom, otherwise
 * the bottom of the screen. In the overlay's pixels (bounds and work area from Electron).
 */
export function groundY(bounds: { y: number; height: number }, workArea: { y: number; height: number }): number {
  return Math.round(workArea.y + workArea.height - bounds.y);
}

export type FestiveAction = 'snow' | 'plow' | 'snowman' | 'yeti' | 'sleigh';
export const FESTIVE_ACTIONS: readonly FestiveAction[] = ['snow', 'plow', 'snowman', 'yeti', 'sleigh'];
