import { useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import { useIslandState, useNow } from './store';
import { IdleView, BannerView, AnswerView, CardView, HudView, MenuView, DictationView } from './Views';
import { Panel, visibleTabs } from './Panel';
import { BlinkFace, FACE_LABELS } from './Blink';
import { playChime } from './sound';
import { idleSong } from '../../../shared/playback';
import { faceFor, strongestMood, watchMood } from '../../../shared/face';
import { flingSpeed } from '../../../shared/fling';
import { COMPACT_WIDTH, FULL_WIDTH, contentOffset } from '../../../shared/place';
import type { Behavior, ConvertFormat, Face, IslandState, PanelTab, SmokeView } from '../../../shared/types';

type Mode = 'idle' | 'banner' | 'answer' | 'card' | 'hud' | 'panel' | 'menu' | 'dictation';

const WIDTH: Record<Mode, number> = { idle: 214, banner: 440, answer: 460, card: 488, hud: 300, panel: 648, menu: 396, dictation: 440 };
const FIXED_HEIGHT: Partial<Record<Mode, number>> = { idle: 34, banner: 62, hud: 40, menu: 44, dictation: 62 };
/** The closed island with a song title in it. */
const SONG_WIDTH = 320;
/** The island as a thin line, while a window lies under it. */
const TUCKED = { width: 76, height: 5 };
const OPEN_DELAY = 220;
// While idle and locked in place the island lets clicks through to what is under it
// (browser tabs, title bars). Resting the pointer on it this long opens the panel instead.
// Unlocked, it waits as long, so there is time to take hold of it.
const PEEK_DELAY = 500;
/** Resting this long on the line (when it is free to move) lets it be grabbed and thrown. */
const GRAB_DELAY = 100;
/** The line that can be thrown waits longer before the panel opens: time to take hold of it. (A click opens it at once.) */
const LINE_PEEK_DELAY = 900;
/** Back from a throw as the line, it stays the line this long before growing into the pill (when no window is under it). */
const HOLD_LINE_MS = 450;
/** The work map is drawn at its full size, so its panel is wider. */
const MAP_WIDTH = 820;
/** The pointer goes this far with the button down before the pull begins (the fling overlay takes over from there). */
const DRAG_START = 4;
const CLOSE_DELAY = 420;

function useConverter() {
  useEffect(() => window.helo.onConvertJob(async ({ id, bytes, mime, to }) => {
    try {
      const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No canvas.');
      if (to === 'jpeg') {
        // JPEG has no transparency: put transparent pixels on white.
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const blob = await canvas.convertToBlob({ type: `image/${to satisfies ConvertFormat}`, quality: 0.92 });
      if (blob.type !== `image/${to}`) throw new Error(`This system cannot write ${to.toUpperCase()}.`);
      window.helo.convertDone(id, { bytes: new Uint8Array(await blob.arrayBuffer()) });
    } catch (err) {
      window.helo.convertDone(id, { error: err instanceof Error ? err.message : 'Could not read that image.' });
    }
  }), []);
}

export function App() {
  const state = useIslandState();
  const [hovered, setHovered] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  // The right-click menu: Settings, step aside, hide, quit.
  const [menuOpen, setMenuOpen] = useState(false);
  const [tab, setTab] = useState<PanelTab>('media');
  const [smoke, setSmoke] = useState<(SmokeView & { backdrop?: boolean }) | null>(null);
  const grabTimer = useRef<number | null>(null);
  const trail = useRef<{ x: number; y: number; t: number }[]>([]);
  const [look, setLook] = useState({ x: 0, y: 0 });
  const [lastActivity, setLastActivity] = useState(() => Date.now());
  const [fileOver, setFileOver] = useState(false);
  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [contentHeight, setContentHeight] = useState(0);
  // A press that may become a drag, and whether it has.
  const press = useRef<{ x: number; y: number; id: number; dragging: boolean; line: boolean } | null>(null);
  const draggedAt = useRef(0);
  const [dragging, setDragging] = useState(false);
  useConverter();

  // The accent colour the person chose (the stylesheet's own is mint).
  const accent = state?.settings.display.accent;
  useEffect(() => {
    if (accent === 'rose') document.documentElement.style.setProperty('--mint', '#ff8fb4');
    else document.documentElement.style.removeProperty('--mint');
  }, [accent]);

  useEffect(() => window.helo.onSound((v) => playChime(v.volume)), []);
  useEffect(() => window.helo.onSmoke((v) => setSmoke(v as SmokeView & { backdrop?: boolean })), []);
  useEffect(() => window.helo.onCursor((v) => {
    setLook(v);
    setLastActivity(Date.now());
  }), []);

  const clearTimers = () => {
    if (openTimer.current) window.clearTimeout(openTimer.current);
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    openTimer.current = closeTimer.current = null;
  };

  const closePanel = useCallback(() => {
    clearTimers();
    setPanelOpen(false);
    setMenuOpen(false);
    setFileOver(false);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }, []);

  useEffect(() => window.helo.onCollapse(() => {
    closePanel();
    setHovered(false);
    window.helo.hover(false);
  }), [closePanel]);

  // A helo://open link: the panel opens on that tab, as if the pointer had come to it.
  useEffect(() => window.helo.onOpenTab((t) => {
    clearTimers();
    setTab(t);
    setPanelOpen(true);
    window.helo.hover(true);
  }), []);

  // Tell the main process when the panel opens or closes (focusability).
  useEffect(() => {
    window.helo.panel(panelOpen);
  }, [panelOpen]);

  const forcedPanel = smoke?.panel ?? null;
  const showPanel = forcedPanel !== null || panelOpen;
  const activeTab: PanelTab = forcedPanel ?? tab;

  let mode: Mode = 'idle';
  if (state) {
    if (state.requests.length && state.settings.features.agents) mode = 'card';
    else if ((menuOpen || smoke?.menu) && forcedPanel === null) mode = 'menu';
    else if (showPanel) mode = 'panel';
    else if (state.dictation && state.settings.features.dictation) mode = 'dictation';
    else if (state.hud && state.settings.features.hud) mode = 'hud';
    else if (state.banner) mode = state.banner.answer ? 'answer' : 'banner';
  }

  // Pulled or thrown: the fling overlay draws the island, so its own content is hidden (but stays, so the element that
  // holds the pointer keeps getting its moves). Back from a throw, it stays hidden two more frames while it takes the
  // shape it landed as without animating, then shows exactly where the overlay's line is.
  const flying = Boolean(state?.flying);
  const flyingRef = useRef(false);
  flyingRef.current = flying;
  const landedLine = Boolean(state?.landedLine);
  const [thrown, setThrown] = useState(false);
  const [holdLine, setHoldLine] = useState(false);
  useEffect(() => {
    if (flying) {
      setThrown(true);
      return;
    }
    if (!thrown) return;
    setHoldLine(landedLine);
    let r2 = 0;
    const r1 = requestAnimationFrame(() => { r2 = requestAnimationFrame(() => {
      setThrown(false);
      // Snapped back under the pointer: it can be pulled again without leaving it first.
      if (document.querySelector('.island:hover, .blink:hover')) window.helo.hover(true);
    }); });
    return () => { cancelAnimationFrame(r1); cancelAnimationFrame(r2); };
  }, [flying]);
  // The line it landed as stays while a window lies under it; otherwise it grows into the pill after a moment.
  const tuckedNow = Boolean(state?.tucked);
  useEffect(() => {
    if (!holdLine) return;
    if (mode !== 'idle') {
      setHoldLine(false);
      return;
    }
    if (tuckedNow) return;
    const t = window.setTimeout(() => setHoldLine(false), HOLD_LINE_MS);
    return () => window.clearTimeout(t);
  }, [holdLine, mode, tuckedNow]);

  // Ask for a big window only while the panel, the card or the face sheet is shown.
  const needsFull = mode === 'panel' || mode === 'card' || mode === 'answer' || Boolean(smoke?.faces);
  useEffect(() => {
    window.helo.size(needsFull ? 'full' : 'compact');
  }, [needsFull]);

  // When the card takes over, the panel closes.
  useEffect(() => {
    if (mode === 'card' && panelOpen) setPanelOpen(false);
  }, [mode, panelOpen]);

  // Hidden tabs (feature switched off) fall back to Home.
  useEffect(() => {
    if (state && !visibleTabs(state).some((t) => t.id === tab)) setTab('media');
  }, [state, tab]);

  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setContentHeight(Math.ceil(el.scrollHeight)));
    ro.observe(el);
    setContentHeight(Math.ceil(el.scrollHeight));
    return () => ro.disconnect();
  }, [mode]);

  // In the festive season the winter overlay lays snow on the pill: tell main where the pill is in this window
  // (again after the size animation has settled).
  const festiveOn = Boolean(state?.festive?.on);
  const pillEdge = state?.place.edge;
  const anchorKey = JSON.stringify(state?.place.anchor ?? null);
  useEffect(() => {
    if (!festiveOn) return;
    const el = document.querySelector('.island');
    if (!el) return;
    const report = () => {
      const r = el.getBoundingClientRect();
      window.helo.festivePill({ x: r.left, y: r.top, width: r.width, height: r.height });
    };
    const ro = new ResizeObserver(report);
    ro.observe(el);
    // The window grows and shrinks around the pill (compact and full), which moves the pill inside it.
    window.addEventListener('resize', report);
    report();
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', report);
    };
  }, [festiveOn, pillEdge, anchorKey, thrown, Boolean(state)]);

  // Always ticking, slowly: the face needs the time to know when to nap or stop celebrating.
  const now = useNow(Boolean(state), mode === 'panel' ? 250 : 1000);

  if (!state) return null;

  const onEnter = () => {
    setHovered(true);
    setLastActivity(Date.now());
    if (press.current?.dragging || state.flying) return;
    // Idle and locked in place: stay click-through for a moment, so the tab underneath can be clicked.
    // Click-to-open, or free to move: the island catches the pointer at once.
    const clickToOpen = state.settings.display.open === 'click';
    const resting = mode === 'idle' && !panelOpen && !clickToOpen;
    // As a line it is never in the way: clicks go through it, and only resting on it opens the panel.
    const peeking = resting && (state.settings.display.locked || state.tucked);
    if (!peeking) window.helo.hover(true);
    // Free to move and a line: after a short rest the line catches the pointer, so it can be grabbed and thrown
    // (a quick pass over it still lets the click through to the tab below).
    if (peeking && state.tucked && !state.settings.display.locked) {
      if (grabTimer.current) window.clearTimeout(grabTimer.current);
      grabTimer.current = window.setTimeout(() => {
        grabTimer.current = null;
        if (document.querySelector('.island:hover')) window.helo.hover(true);
      }, GRAB_DELAY);
    }
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
    // "Tap to try!": the panel must not open over the banner before it can be tapped.
    if (mode === 'banner' && state.banner?.kind === 'festive') return;
    if (!panelOpen && mode !== 'card' && mode !== 'menu' && !openTimer.current && !clickToOpen) {
      openTimer.current = window.setTimeout(() => {
        openTimer.current = null;
        // Held down on it: it is being picked up, not opened.
        if (press.current || flyingRef.current) return;
        // A missed mouseleave must not open the panel: check the pointer is really still here.
        if (peeking && !document.querySelector('.island:hover, .blink:hover')) {
          setHovered(false);
          return;
        }
        window.helo.hover(true);
        setPanelOpen(true);
      }, resting ? (tucked && !state.settings.display.locked ? LINE_PEEK_DELAY : PEEK_DELAY) : OPEN_DELAY);
    }
  };

  const openOnClick = () => {
    if (Date.now() - draggedAt.current < 300) return; // the click that ends a drag
    if (state.settings.display.open === 'click' && mode === 'idle' && !panelOpen) setPanelOpen(true);
  };

  // Pulling and throwing the island: unlocked, it is held by the line, the pill, the face or the empty part of the
  // panel's top row. The island window stays put and keeps the pointer (captured from the press, so the moves keep
  // coming when the pointer leaves the window); the fling overlay draws the pull and the throw.
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (state.settings.display.locked || e.button !== 0 || smoke || state.flying || press.current) return;
    const at = e.target as HTMLElement;
    const handle = e.currentTarget.classList.contains('blink') || mode === 'idle' || (at.closest('.toolbar') !== null && at.closest('button') === null);
    if (!handle) return;
    press.current = { x: e.clientX, y: e.clientY, id: e.pointerId, dragging: false, line: tucked };
    trail.current = [{ x: e.clientX, y: e.clientY, t: e.timeStamp }];
    // Held from the start: the line is only 5 px tall, and a pull leaves the window at once.
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* fine without */ }
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || e.pointerId !== p.id) return;
    // Where the pointer has been lately, to tell how fast it was going when it lets go.
    const t = e.timeStamp;
    trail.current.push({ x: e.clientX, y: e.clientY, t });
    while (trail.current.length > 2 && t - trail.current[0].t > 90) trail.current.shift();
    if (p.dragging) {
      window.helo.fling({ type: 'move', x: e.clientX, y: e.clientY });
      return;
    }
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_START) return;
    p.dragging = true;
    setDragging(true);
    if (openTimer.current) window.clearTimeout(openTimer.current);
    openTimer.current = null;
    try { e.currentTarget.setPointerCapture(p.id); } catch { /* fine without */ }
    window.helo.hover(true);
    // What the overlay starts from: the line, the pill or the face, where it is drawn now.
    const isl = document.querySelector('.island');
    const face = document.querySelector('.blink');
    let r = (compact && face ? face : isl)?.getBoundingClientRect();
    if (r && mode !== 'idle') {
      // Picked up by the open panel's top row: it closes, and the pill is what is thrown.
      closePanel();
      const w = song ? SONG_WIDTH : WIDTH.idle, h = FIXED_HEIGHT.idle ?? 34;
      r = new DOMRect(r.left + r.width / 2 - w / 2, bottom ? r.bottom - h : r.top, w, h);
    }
    if (!r) return;
    window.helo.fling({
      type: 'start',
      rect: { x: r.left, y: r.top, width: r.width, height: r.height },
      line: tucked,
      down: { x: p.x, y: p.y },
      x: e.clientX,
      y: e.clientY,
    });
  };
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p || e.pointerId !== p.id) return;
    press.current = null;
    const fling = flingSpeed(trail.current, e.timeStamp);
    trail.current = [];
    if (!p.dragging) {
      if (p.line && e.type === 'pointerup' && mode === 'idle') {
        clearTimers();
        setPanelOpen(true);
      }
      return;
    }
    draggedAt.current = Date.now();
    setDragging(false);
    setHovered(false);
    window.helo.fling({ type: 'up', x: e.clientX, y: e.clientY, vx: fling.vx, vy: fling.vy });
  };
  const dragHandlers = { onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd, onLostPointerCapture: onPointerEnd };

  const onLeave = () => {
    if (press.current?.dragging) return;
    if (grabTimer.current) window.clearTimeout(grabTimer.current);
    grabTimer.current = null;
    setHovered(false);
    if (openTimer.current) window.clearTimeout(openTimer.current);
    openTimer.current = null;
    const typing = panelRef.current?.contains(document.activeElement) && (document.activeElement instanceof HTMLTextAreaElement || document.activeElement instanceof HTMLInputElement);
    if (typing) return; // stay open while typing; closes when the window loses focus
    window.helo.hover(false);
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setPanelOpen(false);
      setMenuOpen(false);
      setFileOver(false);
    }, CLOSE_DELAY);
  };

  // Right-click on the island or the face: the menu takes the panel's place.
  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    if (mode === 'card' || smoke) return;
    if (openTimer.current) window.clearTimeout(openTimer.current);
    openTimer.current = null;
    window.helo.hover(true);
    setPanelOpen(false);
    setMenuOpen(true);
  };

  const onDragEnter = (e: DragEvent) => {
    if (!state.settings.features.shelf || !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    clearTimers();
    setTab('shelf');
    setPanelOpen(true);
    setFileOver(true);
  };
  const onDragOver = (e: DragEvent) => {
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setFileOver(false);
    if (state.settings.features.shelf && e.dataTransfer.files.length) window.helo.shelfAdd(Array.from(e.dataTransfer.files));
  };

  const decide = (id: string, b: Behavior) => window.helo.decide(id, b);
  // A thin line while idle, when the window in front lies under the island (or just back from a throw as the line).
  const tucked = (state.tucked || holdLine) && mode === 'idle' && !smoke?.hover;
  // While music plays the closed island is wider, to fit the song's title.
  const song = mode === 'idle' ? idleSong(state, now) : '';
  const width = tucked ? TUCKED.width : mode === 'panel' && activeTab === 'map' ? MAP_WIDTH : song ? SONG_WIDTH : WIDTH[mode];
  const height = tucked ? TUCKED.height : FIXED_HEIGHT[mode] ?? Math.max(60, contentHeight);
  const bottom = state.place.edge === 'bottom';
  const isHover = hovered || Boolean(smoke?.hover);
  // The pointer is close to the face (about 150 px): it looks happy to see you.
  const near = Math.abs(look.x) < 0.38 && Math.abs(look.y) < 0.5;
  // Just the face while idle, when a browser is in front or the user chose it.
  const compact = state.faceOnly && mode === 'idle' && !tucked;
  // Joined, the face is the island's left end. Alone in the middle (face only) there is nothing to join.
  const joined = state.settings.display.joined && state.settings.features.mascot && !compact && !tucked;
  // Where it is in the window: at the line's own place, or as near to it as the pill or the panel fits.
  const anchor = state.place.anchor ?? { side: 'center' as const, offset: 0 };
  const base = anchor.side === 'left' ? 0 : anchor.side === 'right' ? 100 : 50;
  const at = contentOffset(anchor, needsFull ? FULL_WIDTH : COMPACT_WIDTH, compact ? 48 : width, tucked || compact || !state.settings.features.mascot ? 10 : 58, 10);
  const brokenNote = state.agents.claude.note.startsWith('Port ');
  // At the screen's top edge there is no room above the pill for the overlay's snow, so it lies on the pill itself.
  const snowCap = festiveOn && state.festive.snow && !state.place.floating && !bottom && mode === 'idle' && !tucked && !compact;
  const face: Face = faceFor({
    mood: strongestMood(state.agents.mood, watchMood(Boolean(state.finished.watch), state.finished.doneAt, now)),
    hovering: isHover || near,
    listening: false,
    music: state.media?.status === 'Playing',
    focusing: state.timer.running && state.timer.phase === 'focus',
    celebrating: state.banner?.kind === 'done',
    broken: state.helper === 'failed' || brokenNote,
    idleForMs: now - lastActivity,
  });

  return (
    <div className={`stage ${bottom ? 'edge-bottom' : 'edge-top'} ${smoke?.backdrop ? 'backdrop' : ''} ${state.place.floating ? 'floating' : ''} ${dragging ? 'dragging' : ''} ${compact ? 'face-only' : ''} ${tucked ? 'tucked' : ''} ${tucked && state.agents.mood === 'working' ? 'busy' : ''} ${joined ? 'joined' : ''} ${snowCap ? 'snow-cap' : ''} ${thrown ? 'thrown' : ''} ${tucked && holdLine ? 'landed' : ''}`}>
      {smoke?.faces ? <FaceSheet /> : (
        <>
          {state.settings.features.mascot && (
            <div
              className="blink"
              style={{ right: `calc(${100 - base}% + ${(compact ? -24 : width / 2 + (joined ? -1 : 10)) - at}px)` }}
              onMouseEnter={onEnter}
              onMouseLeave={onLeave}
              onClick={openOnClick}
              onContextMenu={onContextMenu}
              {...dragHandlers}
              title={FACE_LABELS[face]}
            >
              <BlinkFace face={face} look={look} />
            </div>
          )}
          <div
            className={`island mode-${mode}`}
            style={{ width, height, left: `calc(${base}% + ${at}px)` }}
            onMouseEnter={onEnter}
            onMouseLeave={onLeave}
            onClick={openOnClick}
            onContextMenu={onContextMenu}
            {...dragHandlers}
            onDragEnter={onDragEnter}
            onDragOver={onDragOver}
            onDragLeave={(e) => { if (e.currentTarget === e.target) setFileOver(false); }}
            onDrop={onDrop}
          >
            {tucked && !state.settings.display.locked && <div className="grab-pad" />}
            <div className="island-content" ref={contentRef} key={mode}>
              {mode === 'idle' && <IdleView state={state} now={now} song={song} />}
              {mode === 'banner' && state.banner && <BannerView banner={state.banner} now={now} />}
              {mode === 'answer' && state.banner && <AnswerView banner={state.banner} now={now} />}
              {mode === 'card' && <CardView request={state.requests[0]} more={state.requests.length - 1} onDecide={decide} />}
              {mode === 'hud' && state.hud && <HudView hud={state.hud} />}
              {mode === 'dictation' && state.dictation && <DictationView dictation={state.dictation} />}
              {mode === 'menu' && <MenuView onDone={() => setMenuOpen(false)} />}
              {mode === 'panel' && (
                <div ref={panelRef}>
                  <Panel state={state} tab={activeTab} setTab={setTab} now={now} fileOver={fileOver} />
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function FaceSheet() {
  const faces = Object.keys(FACE_LABELS) as Face[];
  return (
    <div className="face-sheet">
      {faces.map((f) => (
        <div key={f} className="face-cell">
          <div className="face-big"><BlinkFace face={f} size={44} /></div>
          <div className="face-small"><BlinkFace face={f} size={18} /></div>
          <div className="face-label">{FACE_LABELS[f]}</div>
        </div>
      ))}
    </div>
  );
}

export type { IslandState };
