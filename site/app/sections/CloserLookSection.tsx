"use client";

// "Take a closer look": one desktop with the island at its top, and a list of features beside it (below it on a
// phone). Opening a feature shows it on the island; one is open at a time, and closing it leaves the island at rest.
//
// Every sentence is something the app does today. Where it is proven:
// - Music: NowPlaying in app/src/renderer/src/island/Panel.tsx (artwork, title, controls; shuffle and repeat only
//   when m.canShuffle / m.canRepeat); the media sessions in app/resources/winhelper.ps1.
// - Your day: upcomingEvents in app/src/main/calendar.ts (7 days ahead); refreshCalendar every 900 ticks and
//   calendarReminders (5 minutes before, timed events only) in app/src/main/index.ts; MEETING_HOSTS in calendar.ts;
//   the Join button in EventRow (Panel.tsx).
// - Lyrics: fetchLyrics in app/src/main/lyrics.ts; lyrics: false in DEFAULT_FEATURES (app/src/main/settings.ts);
//   idleSong in app/src/shared/playback.ts; the lyric line in NowPlaying (Panel.tsx).
// - At a glance: IdleView in app/src/renderer/src/island/Views.tsx (song, timer chip, mic dot, keep-awake cup).
// - Volume and brightness: showHud (1.6 s) in app/src/main/index.ts; HudView in Views.tsx; Get-Brightness reads the
//   built-in panel through WmiMonitorBrightness in app/resources/winhelper.ps1.
// - Coding agents: Agents in Panel.tsx (sessions, moods, rings, the Claude/Codex pick); parseUsage in
//   app/src/main/agents.ts; app/src/main/codex-usage.ts.
// - Work map: the Map tab (WorkMap.tsx in the app), drawn by the same code as the work map section (lib/map).
// - Throw the line: flyIsland in app/src/main/index.ts (top or bottom only); state.flying shows Blink alone (App.tsx);
//   the line turns pink half a second after it settles (@keyframes line-pink in island.css).
// - Answers from the line: eventBanner (answer, over 120 characters) in app/src/main/format.ts; AnswerView in Views.tsx.
// - Festive update: isFestiveSeason (1 December to 6 January) and windowLedge in app/src/main/festive.ts; the overlay in
//   app/src/renderer/src/festive/main.ts (snow on the taskbar, the window in front and the island, snowmen, the yeti,
//   the bulldozer shaking the snow off, frost wiped by the pointer, the sleigh); the Winter tab in Panel.tsx. The video
//   is recorded from public/festive-test.html?film, the prototype the overlay is ported from.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Desktop } from "./IslandMocks";
import { MockAgents, MockAnswer, MockCalendar, MockFestive, MockGlance, MockHud, MockLyricLine, MockMap, MockMusic, MockResting, MockThrow } from "./CloserLookMocks";
import shared from "./shared.module.css";
import styles from "./CloserLookSection.module.css";

type Item = {
  id: string;
  title: string;
  /** What the picture shows while this item is open, for screen readers. */
  picture: string;
  mock: ReactNode;
};

const ITEMS: Item[] = [
  {
    id: "music",
    title: "Music from any app",
    picture: "The island open on Now Playing: Harbour Lights by The Quiet Rooms, 1:48 in, with shuffle, previous, pause, next and repeat.",
    mock: <MockMusic />,
  },
  {
    id: "day",
    title: "Your day",
    picture: "The island open on the calendar: a design review in 12 minutes with a Join button, a 1:1 at 4:30 PM, and two events on Wednesday.",
    mock: <MockCalendar />,
  },
  {
    id: "lyrics",
    title: "Lyrics",
    picture: "The closed island showing the line being sung, beside the playing bars.",
    mock: <MockLyricLine />,
  },
  {
    id: "glance",
    title: "At a glance",
    picture: "The closed island with the focus timer at 18:42, an amber microphone dot, a cup for keep awake, and the playing bars.",
    mock: <MockGlance />,
  },
  {
    id: "volume",
    title: "Volume and brightness",
    picture: "The island showing the volume at 64.",
    mock: <MockHud />,
  },
  {
    id: "agents",
    title: "Coding agents",
    picture: "The island open on Agents: Claude usage at 27% of 5 hours and 54% of the week, and four sessions, one working, one waiting for you and two done.",
    mock: <MockAgents />,
  },
  {
    id: "map",
    title: "Work map",
    picture: "The island open on the work map: Claude in the centre, joined to the stations it is using, which light up as it works.",
    mock: <MockMap />,
  },
  {
    id: "throw",
    title: "Throw the line",
    picture: "The line comes off the top of the screen, flies down as Blink and sticks to the bottom, black at first, then pink.",
    mock: <MockThrow />,
  },
  {
    id: "answer",
    title: "Answers from the line",
    picture: "The line grown into a small window: Finished in helo-win, 2 minutes 14 seconds, and the agent's answer below it.",
    mock: <MockAnswer />,
  },
  {
    id: "festive",
    title: "Festive update",
    picture: "Winter on a desktop: snow settles on a window and the taskbar, a yeti smashes a snowman, Blink's bulldozer clears the snow, Blink's sleigh flies past, and the mouse wipes the frost away.",
    mock: <MockFestive />,
  },
];

const RESTING = {
  id: "resting",
  picture: "The island at rest at the top of the screen, showing the song that is playing.",
  mock: <MockResting />,
};

const LAYERS = [RESTING, ...ITEMS];

/** What the picture shows in turn while nothing is pressed: the closed island's own looks. */
const IDLE_CYCLE = ["resting", "glance", "volume", "lyrics"];


export default function CloserLookSection() {
  const [open, setOpen] = useState<string | null>(null);
  // Nothing pressed: the picture steps through the closed island's looks by itself.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (open || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => setTick((n) => n + 1), 2600);
    return () => window.clearInterval(id);
  }, [open]);
  const idle = IDLE_CYCLE[tick % IDLE_CYCLE.length];
  const shown = ITEMS.find((item) => item.id === open) ?? LAYERS.find((layer) => layer.id === idle) ?? RESTING;

  // The festive video plays from the start while its layer is shown, and rests otherwise (on the poster with reduced motion).
  const sceneRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const video = sceneRef.current?.querySelector("video");
    if (!video) return;
    if (shown.id === "festive" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      video.currentTime = 0;
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  }, [shown.id]);

  return (
    <section className={styles.section} aria-labelledby="closer-title">
      <div className={styles.wrap}>
        <h2 id="closer-title" className={styles.title}>
          Take a <span className={shared.gradientDark}>closer look.</span>
        </h2>
      </div>
      <div className={`${styles.wrap} ${styles.layout}`}>
        <ul className={styles.pills}>
          {ITEMS.map((item) => {
            const isOpen = item.id === open;
            return (
              <li key={item.id}>
                <button type="button" aria-pressed={isOpen} onClick={() => setOpen(isOpen ? null : item.id)}>
                  <i aria-hidden="true" />
                  <span>{item.title}</span>
                </button>
              </li>
            );
          })}
        </ul>

        <Desktop className={styles.picture}>
          <div ref={sceneRef} className={styles.scene} role="img" aria-label={shown.picture}>
            {LAYERS.map((layer) => (
              <div key={layer.id} className={`${styles.layer} ${layer.id === shown.id ? styles.shown : ""}`}>
                {layer.mock}
              </div>
            ))}
          </div>
        </Desktop>
      </div>
    </section>
  );
}
