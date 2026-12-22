// Types shared by the main process, the preload script and the renderer.
// Everything that crosses IPC is plain JSON data described here.

import type { Anchor } from './place';
import type { WorkMapState } from './workmap';
import type { DocFormat } from './convert';

/** 'always' = allow and add the rule Claude Code suggested (Claude Code only). */
export type Behavior = 'allow' | 'deny' | 'always';
export type AgentName = 'claude' | 'codex' | 'gemini' | 'cursor';
/** Every agent Helo can connect to, in the order Settings lists them. */
export const AGENT_NAMES: readonly AgentName[] = ['claude', 'codex', 'gemini', 'cursor'];
/** Where a tracked session comes from: a coding agent, or a chat in the browser (via the extension). */
export type SessionSource = AgentName | 'claude-web' | 'chatgpt-web';

export interface DiffLine {
  kind: 'add' | 'del' | 'same';
  text: string;
}

/** The changed lines of a file edit, for the red/green card. */
export interface DiffView {
  file: string;
  added: number;
  removed: number;
  lines: DiffLine[];
  /** Changed lines that did not fit in `lines`. */
  more: number;
}

export interface QuestionView {
  question: string;
  header: string;
  multi: boolean;
  options: { label: string; description: string }[];
}

export interface PermissionView {
  id: string;
  /** tool: Allow/Deny. question: pick answers. plan: approve or reject a plan. */
  kind: 'tool' | 'question' | 'plan';
  diff?: DiffView;
  questions?: QuestionView[];
  plan?: string;
  agent: AgentName;
  tool: string;
  /** The whole command, path or address being approved, line breaks kept. */
  summary: string;
  /** The summary was too long to send in full; the rest has to be read in the terminal. */
  summaryCut?: boolean;
  project: string;
  /** Rule text for the "Always allow" button, e.g. "Bash(npm test)", or null when not offered. */
  always: string | null;
  receivedAt: number;
}

export type BannerKind = 'done' | 'input' | 'info' | 'warn' | 'timer' | 'battery' | 'calendar' | 'privacy' | 'download' | 'steam' | 'app' | 'notify' | 'festive';

export interface Banner {
  kind: BannerKind;
  title: string;
  text: string;
  at?: number;
  /** Clicking the banner does something (reveal a download, open Steam). */
  clickable?: boolean;
  /** Clicking goes to the window of the session it is about. */
  jump?: boolean;
  /** A finished agent's answer, when it is too long for one line: the line grows into a window that shows it. */
  answer?: string;
}

export type LicenseStatus =
  | { state: 'licensed' }
  | { state: 'trial'; daysLeft: number }
  | { state: 'expired' };

export type Mood = 'idle' | 'working' | 'waiting' | 'done';

/** What the mascot face (Blink) shows. Agent moods plus UI-driven ones. */
export type Face = 'calm' | 'happy' | 'listening' | 'thinking' | 'needsYou' | 'done' | 'napping' | 'broken';

export interface UsageWindow {
  usedPercent: number;
  /** Epoch milliseconds. */
  resetsAt: number;
}

export interface Usage {
  fiveHour: UsageWindow | null;
  sevenDay: UsageWindow | null;
  updatedAt: number;
}

export interface AgentSession {
  key: string;
  agent: SessionSource;
  project: string;
  mood: Mood;
  since: number;
  /** Lines added and removed since the session's last prompt (Claude Code, with the work map on). */
  added?: number;
  removed?: number;
  /** The name of the file the session is editing right now (Claude Code). */
  file?: string;
  /** The session's window is known, so the island can bring it forward. */
  jump?: boolean;
}

export interface AgentsState {
  sessions: AgentSession[];
  mood: Mood;
  usage: Usage | null;
  /** Codex's limits, read from its own session files. Null when Codex has not been used lately. */
  codexUsage: Usage | null;
  /** The model the latest Claude Code session is on (e.g. "Opus 5.5"), from its status line. */
  model: string | null;
  claude: ConnectionState;
  codex: ConnectionState;
  gemini: ConnectionState;
  cursor: ConnectionState;
}

export interface ConnectionState {
  connected: boolean;
  /** Short explanation shown in settings, e.g. why the status line was not added. */
  note: string;
}

/** Repeat nothing, the whole list, or the one track. The names are Windows' own. */
export type RepeatMode = 'None' | 'List' | 'Track';

export interface MediaState {
  app: string;
  title: string;
  artist: string;
  album: string;
  status: 'Playing' | 'Paused' | 'Stopped' | 'Changing' | 'Opened' | 'Closed' | string;
  canPlay: boolean;
  canPause: boolean;
  canNext: boolean;
  canPrevious: boolean;
  canSeek: boolean;
  /** The app lets shuffle and repeat be changed from outside (Spotify does; most browsers do not). */
  canShuffle: boolean;
  canRepeat: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  positionMs: number;
  startMs: number;
  endMs: number;
  /** Epoch ms at which positionMs was measured by the source app. */
  updatedAt: number;
  art: string | null;
}

export interface LyricLine {
  timeMs: number;
  text: string;
}

export interface LyricsState {
  trackKey: string;
  status: 'loading' | 'synced' | 'plain' | 'none' | 'error';
  lines: LyricLine[];
  plain: string;
}

export type TimerPhase = 'focus' | 'break';

export interface TimerState {
  phase: TimerPhase;
  running: boolean;
  /** Epoch ms when the running phase ends; null when paused or reset. */
  endsAt: number | null;
  /** Remaining ms while paused (or the full length after a reset). */
  remainingMs: number;
  focusMin: number;
  breakMin: number;
  /** Length of the long break, and after how many focus sessions it comes (0 = never). */
  longBreakMin: number;
  longEvery: number;
  /** The break that is running or up next is the long one. */
  longBreak: boolean;
  completedFocus: number;
}

export interface ClipItem {
  id: string;
  kind: 'text' | 'image';
  /** Finer kind for the filter chips. */
  type: 'text' | 'link' | 'color' | 'image';
  pinned: boolean;
  /** Text content, or a short description for images. */
  text: string;
  /** Small data: URL preview for images. */
  thumb?: string;
  at: number;
}

export interface ShelfItem {
  id: string;
  name: string;
  path: string;
  size: number;
  isDirectory: boolean;
  icon: string | null;
  missing: boolean;
}

export interface PrivacyState {
  microphone: string[];
  camera: string[];
  /** When each app listed above started using the microphone or camera (app name -> epoch ms), as Windows recorded it. */
  since: Record<string, number>;
  /** The microphone is muted for every app. Null: no microphone, or not known. */
  micMuted: boolean | null;
}

export interface PowerState {
  hasBattery: boolean;
  percent: number | null;
  pluggedIn: boolean;
  charging: boolean;
}

export interface Hud {
  kind: 'volume' | 'brightness';
  level: number;
  muted: boolean;
  at: number;
}

export interface DisplayControl {
  index: number;
  name: string;
  brightness: number | null;
  max: number | null;
  /** 0-100, or null when the monitor does not report contrast. */
  contrast: number | null;
  contrastMax: number | null;
  /** The VCP 0x60 value of the input in use, or null when the monitor does not report it. */
  input: number | null;
}

/** A Bluetooth device that reports its battery level to Windows. */
export interface BluetoothBattery {
  name: string;
  percent: number;
}

export interface CalendarEvent {
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  location: string;
  /** The event's Zoom, Meet, Teams or Webex link, when it has one. Always https and one of those services. */
  join?: string;
}

export interface CalendarState {
  events: CalendarEvent[];
  error: string;
  fetchedAt: number;
}

export interface FeatureFlags {
  agents: boolean;
  /** The work map: a live picture of what Claude Code is using (files, shell, network, subagents). */
  map: boolean;
  usage: boolean;
  mascot: boolean;
  media: boolean;
  lyrics: boolean;
  timer: boolean;
  clipboard: boolean;
  notes: boolean;
  shelf: boolean;
  keepAwake: boolean;
  battery: boolean;
  privacy: boolean;
  hud: boolean;
  displays: boolean;
  calendar: boolean;
  converter: boolean;
  downloads: boolean;
  steam: boolean;
  watchApp: boolean;
  /** Banners for other apps' Windows notifications. */
  notifications: boolean;
  /** A warning when the Windows drive is nearly full. */
  disk: boolean;
  /** Hold a key and talk: the words are typed where the cursor is (Windows' own speech recognition, on this PC). */
  dictation: boolean;
  /** Winter on the desktop in the festive season (1 December to 6 January only; see main/festive.ts). */
  winter: boolean;
}

/** The key held down to dictate. Right Alt is AltGr on many keyboards, so it is not the default. */
export type DictationKey = 'rctrl' | 'rshift' | 'ralt';

/** Who writes the words out: Windows' own speech recognition on the PC, or Whisper on Groq with the user's key. */
export type DictationEngine = 'windows' | 'whisper';

/** Dictation on the island: listening (with the words so far), or a problem to show. */
export interface DictationState {
  phase: 'listening' | 'writing' | 'error';
  text: string;
}

export type Edge = 'top' | 'bottom';

export interface Settings {
  features: FeatureFlags;
  /** Apps whose notifications have been seen, and whether each is shown (app name -> on). */
  notifications: { apps: Record<string, boolean> };
  /** compact: when the idle island shrinks to just the face. */
  display: {
    monitor: 'primary' | number;
    edge: Edge;
    compact: 'never' | 'browsers' | 'always';
    hideInFullscreen: boolean;
    open: 'hover' | 'click';
    /** Where the user dragged the island: the pill's middle (x) and its top (y), in pixels from the display's top-left corner. Null: centred on `edge`. */
    position: { x: number; y: number } | null;
    /** Locked, the island cannot be dragged. */
    locked: boolean;
    /** The colour of the bars, the timer, Blink's blush and other highlights. */
    accent: 'mint' | 'rose';
    /** The song's title (or the lyric line being sung) shows in the closed island while music plays. */
    title: boolean;
    /** The face is the left end of the island, one shape, instead of sitting beside it with a gap. */
    joined: boolean;
    /** The idle island shrinks to a thin line while the window in front lies under it. */
    tuck: boolean;
  };
  /** `expireHours`: unpinned copies are forgotten after this long (0 = never). `paused`: nothing new is saved. */
  clipboard: { maxItems: number; images: boolean; expireHours: number; paused: boolean };
  /** `longEvery`: a long break after this many focus sessions (0 = never). */
  timer: { focusMin: number; breakMin: number; longBreakMin: number; longEvery: number };
  battery: { lowPercent: number };
  /** Warn when the Windows drive has less than this many GB free. */
  disk: { lowGb: number };
  calendar: { icsUrl: string };
  dictation: { key: DictationKey; engine: DictationEngine };
  finished: { addToShelf: boolean };
  shelf: { screenshots: boolean };
  /** The sound when an agent needs the user. `volume`: 0-100. `fullscreen`: also over a game or a fullscreen video. */
  sound: { on: boolean; volume: number; fullscreen: boolean };
  /** helo:// links from scripts and shortcuts. */
  links: { on: boolean };
  /** `seenYear`: the season whose "Festive update" banner was shown. `snow`: snow is falling. */
  festive: { seenYear: number; snow: boolean };
}

export interface WatchTarget {
  pid: number;
  name: string;
  title: string;
}

export type WatchCondition = 'exit' | 'idle';

export interface WatchState extends WatchTarget {
  condition: WatchCondition;
  /** waiting: not busy yet; busy: working; settling: quiet, counting down. */
  phase: 'waiting' | 'busy' | 'settling';
  quietMs: number;
  since: number;
}

export interface FinishedItem {
  id: string;
  kind: 'download' | 'steam' | 'app';
  title: string;
  text: string;
  at: number;
  actionable: boolean;
}

export interface FinishedState {
  watch: WatchState | null;
  recent: FinishedItem[];
  /** When the last watch fired (for the mascot's "done" face). */
  doneAt: number;
  steamFound: boolean;
}

export interface IslandState {
  ready: boolean;
  settings: Settings;
  license: LicenseStatus;
  requests: PermissionView[];
  banner: Banner | null;
  agents: AgentsState;
  map: WorkMapState | null;
  media: MediaState | null;
  lyrics: LyricsState | null;
  timer: TimerState;
  clipboard: ClipItem[];
  notes: string;
  shelf: ShelfItem[];
  keepAwake: boolean;
  privacy: PrivacyState;
  power: PowerState | null;
  volume: { level: number | null; muted: boolean } | null;
  hud: Hud | null;
  dictation: DictationState | null;
  displays: DisplayControl[];
  bluetooth: BluetoothBattery[];
  calendar: CalendarState;
  finished: FinishedState;
  helper: 'starting' | 'running' | 'failed' | 'off';
  /** The idle island shows only the face right now (e.g. a browser is in front). */
  faceOnly: boolean;
  /** The idle island is a thin line right now, because the window in front lies under it. */
  tucked: boolean;
  /** The island is being pulled or thrown: the fling overlay draws it, and the island's own content is hidden. */
  flying?: boolean;
  /** It came back from a throw as the line (pink): the island shows the line a moment, so the handover is seamless. */
  landedLine?: boolean;
  /** Where the island sits now: which way it opens, and whether it is away from the screen edge. */
  place: { edge: Edge; floating: boolean; /** Where the line is in the island's window (not set: its middle). */ anchor?: Anchor };
  /** `season`: it is the festive season (the Winter tab shows). `on`: winter is on the desktop now. */
  festive: { season: boolean; on: boolean; snow: boolean };
}

export type PanelTab =
  | 'agents'
  | 'map'
  | 'media'
  | 'timer'
  | 'clipboard'
  | 'notes'
  | 'shelf'
  | 'system'
  | 'calendar'
  | 'finished'
  | 'winter';

export interface DisplayInfo {
  id: number;
  label: string;
  primary: boolean;
}

export interface SettingsInfo {
  settings: Settings;
  displays: DisplayInfo[];
  startWithWindows: boolean;
  canStartWithWindows: boolean;
  license: LicenseStatus;
  price: string;
  appName: string;
  version: string;
  agents: Record<AgentName, ConnectionState>;
  /** Pasted into the browser extension so it can reach this app. */
  webPairingCode: string;
  /** Which browsers have a store page to add the extension from (otherwise it is loaded by hand). */
  webStores: { edge: boolean; chrome: boolean };
  /** The extension has paired or sent something since the app started. */
  webConnected: boolean;
  /** The extension may fetch its pairing code right now (a few minutes after "Add to ..." or "Connect"). */
  webPairing: boolean;
  /** Whether a Groq key for Whisper dictation is saved (the key itself never leaves the main process). */
  groqKeySaved: boolean;
  /** It is the festive season, so the Winter switch is offered. */
  festiveSeason: boolean;
}

/** An app that starts when the user signs in to Windows. */
export interface StartupApp {
  id: string;
  name: string;
  /** The command it runs, or where the entry lives. */
  detail: string;
  enabled: boolean;
  /** False for entries that apply to every user of the PC (administrator only). */
  canChange: boolean;
  /** Small icon as a data URL, when Windows has one. */
  icon?: string;
}

/** What the main process tells the winter overlay. Positions are in the overlay's own pixels. */
/** From the island page: a press became a pull (`start`), the pointer moved, or it let go. Island page pixels. */
export type FlingInput =
  | { type: 'start'; rect: { x: number; y: number; width: number; height: number }; line: boolean; down: { x: number; y: number }; x: number; y: number }
  | { type: 'move'; x: number; y: number }
  | { type: 'up'; x: number; y: number; vx: number; vy: number };

/** From main to the fling overlay, in the overlay's own pixels. */
export type FlingMessage =
  | {
    type: 'start';
    bounds: { W: number; H: number; minX: number; maxX: number; minY: number; maxY: number; alongMin: number; alongMax: number };
    /** The edge the island sits on, or null when it was left in the middle of the screen. */
    edge: 'top' | 'bottom' | null;
    rect: { x: number; y: number; width: number; height: number };
    /** It is the line (pink), not the pill or the face (black). */
    line: boolean;
    down: { x: number; y: number };
    x: number;
    y: number;
    /** Where the island page's (0, 0) is on the overlay: the moves and the release come in the island page's pixels. */
    origin: { x: number; y: number };
  }
  /** The pointer, in the island page's pixels (straight from the island page, or forwarded by main). */
  | { type: 'move'; x: number; y: number }
  | { type: 'up'; x: number; y: number; vx: number; vy: number }
  | { type: 'clear' };

/** From the fling overlay to main. */
export type FlingReport =
  | { type: 'ready' }
  | { type: 'shown' }
  /** Let go: whether the pointer is on the ball, so the overlay should take it. */
  | { type: 'over'; over: boolean }
  /** Caught in flight, and let go again. */
  | { type: 'caught' }
  | { type: 'thrown' }
  | { type: 'landed'; edge: 'top' | 'bottom'; x: number; line: boolean };

export type FestiveMessage =
  | {
    type: 'scene';
    /** The taskbar's top edge (or the screen's bottom). */
    ground: number;
    /** The closed island's pill, or null while it is hidden. */
    island: { x0: number; x1: number; y: number; h: number } | null;
    /** The top edge of the window in front, or null. */
    ledge: { x0: number; x1: number; y: number } | null;
  }
  | { type: 'cursor'; x: number; y: number }
  | { type: 'idle'; idle: boolean }
  | { type: 'run'; on: boolean }
  | { type: 'snow'; on: boolean }
  | { type: 'act'; what: 'plow' | 'snowman' | 'yeti' | 'sleigh' };

export interface ActionResult {
  ok: boolean;
  error?: string;
}

export type ConvertFormat = 'png' | 'jpeg' | 'webp';
export type { DocFormat } from './convert';

/** Smoke mode: which view the renderer should show for a screenshot. */
export interface SmokeView {
  panel: PanelTab | null;
  /** Show every mascot face side by side (screenshot only). */
  faces?: boolean;
  hover?: boolean;
  /** Show the right-click menu. */
  menu?: boolean;
}

/** The API the preload script exposes as `window.helo`. */
export interface HeloApi {
  onState(fn: (patch: Partial<IslandState>) => void): () => void;
  onSmoke(fn: (view: SmokeView) => void): () => void;
  /** Pointer direction relative to the mascot, each axis -1..1 (for its eyes). */
  onCursor(fn: (v: { x: number; y: number }) => void): () => void;
  /** Main asks the island to close its panel (e.g. the user clicked another app). */
  onCollapse(fn: () => void): () => void;
  /** Main asks the island to play the "an agent needs you" sound at this volume (0-100). */
  onSound(fn: (v: { volume: number }) => void): () => void;
  /** Main asks the island to open its panel on this tab (a helo://open link). */
  onOpenTab(fn: (tab: PanelTab) => void): () => void;
  onConvertJob(fn: (job: { id: string; bytes: Uint8Array; mime: string; to: ConvertFormat }) => void): () => void;
  ready(): void;
  hover(on: boolean): void;
  /**
   * Pulling and throwing the island: the island window stays where it is (it keeps the pointer) and streams the
   * pointer to the fling overlay, which draws and moves it. Positions are in the island page's own pixels.
   */
  fling(msg: FlingInput): void;
  /** Locks or unlocks the island's position. */
  setLocked(on: boolean): void;
  panel(open: boolean): void;
  /** The window size the current view needs. */
  size(size: 'compact' | 'full'): void;
  /** `feedback`: what the user typed when rejecting a plan. */
  decide(id: string, behavior: Behavior, feedback?: string): void;
  /** Answers a question card: for each question (by position), the labels picked and the text typed ('' for none). */
  answer(id: string, picks: string[][], typed?: string[]): void;
  /** A text field on a card is in use: the island takes the keyboard, and gives it back after. */
  typing(on: boolean): void;
  /** Leaves a question or plan for the terminal. */
  skip(id: string): void;
  media(action: 'toggle' | 'next' | 'previous' | 'seek' | 'shuffle' | 'repeat', positionMs?: number): void;
  timer(action: 'start' | 'pause' | 'reset' | 'skip'): void;
  clipCopy(id: string): void;
  clipRemove(id: string): void;
  clipClear(): void;
  clipPin(id: string): void;
  /** Stops or resumes saving new copies. */
  clipPause(on: boolean): void;
  /** Opens the meeting link of a calendar event (`start` and `title` say which). */
  joinEvent(start: number, title: string): void;
  saveNotes(text: string): void;
  shelfAdd(files: File[]): void;
  shelfRemove(id: string): void;
  shelfClear(): void;
  shelfOpen(id: string): void;
  shelfDrag(id: string): void;
  /** Converts an image (PNG, JPG, WebP) or a document (HTML, PDF) on the shelf; the result lands beside it and on the shelf. */
  shelfConvert(id: string, to: ConvertFormat | DocFormat): Promise<ActionResult & { path?: string }>;
  convertDone(id: string, result: { bytes?: Uint8Array; error?: string }): void;
  setKeepAwake(on: boolean): void;
  setVolume(level: number): void;
  setMute(on: boolean): void;
  /** Mutes or unmutes the microphone, for every app. */
  setMicMute(on: boolean): void;
  /** Brings the window of an app that is using the microphone or camera to the front. */
  callReturn(app: string): void;
  setDisplayBrightness(index: number, level: number): void;
  setDisplayContrast(index: number, level: number): void;
  setDisplayInput(index: number, input: number): void;
  refreshDisplays(): void;
  openSettings(section?: string): void;
  bannerClick(): void;
  /** A button in the Winter tab: snow on or off, or send the bulldozer, a snowman, the yeti or the sleigh. */
  festive(action: 'snow' | 'plow' | 'snowman' | 'yeti' | 'sleigh'): void;
  /** The Winter switch (only in season). */
  setWinter(on: boolean): void;
  /** Where the island's pill is in its window, so snow can lie on it. */
  festivePill(rect: { x: number; y: number; width: number; height: number } | null): void;
  // Winter overlay window
  onFestive(fn: (msg: FestiveMessage) => void): () => void;
  festiveReady(): void;
  // Fling overlay window (the line being pulled and thrown)
  onFling(fn: (msg: FlingMessage) => void): () => void;
  /** `shown`: the overlay draws the line now (the island can hide its own). `landed`: it settled on an edge. */
  flingReport(msg: FlingReport): void;
  /** The island leaves the screen: for a minute, or (`forever`) until it is shown again from the tray. */
  stepAside(forever: boolean): void;
  quit(): void;
  /** Brings the window of this session (its `key`) to the front. */
  sessionJump(key: string): void;
  listWindows(): Promise<WatchTarget[]>;
  startWatch(pid: number, condition: WatchCondition): Promise<ActionResult>;
  cancelWatch(): void;
  openFinished(id: string): void;
  // Settings window
  onSettingsSection(fn: (section: string) => void): () => void;
  settingsInfo(): Promise<SettingsInfo>;
  /** Puts versions, states and the end of the log on the clipboard, for a support message. */
  copyDiagnostics(): Promise<ActionResult>;
  openLogFolder(): void;
  /** Plays the "an agent needs you" sound once, at the volume set. */
  testSound(): void;
  updateSettings(patch: unknown): Promise<SettingsInfo>;
  /** Saves (or, with '', removes) the Groq key for Whisper dictation, encrypted on this PC. */
  setGroqKey(key: string): Promise<ActionResult & { info: SettingsInfo }>;
  setStartWithWindows(on: boolean): Promise<SettingsInfo>;
  connectAgent(agent: AgentName, on: boolean): Promise<ActionResult & { info: SettingsInfo }>;
  activateLicense(key: string): Promise<ActionResult & { status: LicenseStatus }>;
  deactivateLicense(): Promise<ActionResult & { status: LicenseStatus }>;
  buy(): void;
  refreshCalendar(): Promise<ActionResult>;
  listStartupApps(): Promise<StartupApp[]>;
  /** Opens the folder that holds the browser extension, for "Load unpacked". */
  openExtensionFolder(): void;
  /** Opens the extension's store page in Edge or Chrome ('connect' only lets it pair), and lets it pair for a few minutes. */
  addExtension(browser: 'edge' | 'chrome' | 'connect'): void;
  setStartupApp(id: string, enabled: boolean): Promise<ActionResult & { apps: StartupApp[] }>;
}
