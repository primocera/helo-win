// Main process: owns the island window, the settings window, the tray, the
// local bridge for agent hooks, the Windows helper and all persisted data.
import {
  app, BrowserWindow, MessageChannelMain, Tray, Menu, ipcMain, screen, shell, nativeImage, globalShortcut, clipboard, safeStorage,
  powerSaveBlocker, powerMonitor, ClipboardItem, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents,
} from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { config } from './config';
import * as hooks from './hooks-install';
import { createBridge, type HookInput, type PermissionReply } from './bridge';
import { createLicense, type License } from './license';
import { findUpdate } from './update';
import { permissionView, eventBanner, buildAnswers, planRejection, MAX_TYPED, AGENT_LABEL } from './format';
import { readJson, writeJson, debounced } from './jsonfile';
import { normalizeSettings, updateSettings, DEFAULT_SETTINGS } from './settings';
import { WorkMap, MAP_EVENTS } from './workmap';
import { AgentTracker, parseUsage, parseModel, freshUsage, statusLineText } from './agents';
import * as timerFns from './timer';
import { ClipboardHistory, type ClipCodec } from './clipboard-history';
import { Shelf, convertedName, CONVERTIBLE } from './shelf';
import { powerFromRaw, batteryBanner, privacyFromRaw, privacyBanner, privacyStarted, consentKeys, mediaFromRaw, mediaTrackKey, diskWarning, diskBanner, type DiskWarnState } from './system';
import { isMeetingLink } from './calendar';
import { fetchLyrics } from './lyrics';
import { fetchCalendar } from './calendar';
import { WinHelper, parseDdcList, parseDdcValues, DDC_INPUTS, type HelperMessage } from './winhelper';
import { readBluetoothBatteries } from './bluetooth';
import { drawMark, toBGRA, WHITE } from './icon';
import { runSmoke, runSelfTest } from './smoke';
import { DownloadWatcher, SteamWatcher, ScreenshotWatcher } from './finished-watch';
import { BusyIdleDetector } from './finished';
import { listStartupApps, setStartupApp } from './startup-apps';
import { faceOnly, windowUnder, type Box } from '../shared/face';
import { FULL_WIDTH, COMPACT_WIDTH, anchorAt, clampAlongEdge, windowLeft } from '../shared/place';
import { ChangeTracker, changeText } from './changes';
import { BannerQueue } from './banners';
import { LogFile, diagnosticsText, redact } from './logfile';
import { notificationFromRaw, notificationBanner, rememberApp } from './notifications';
import { SessionWindows, parseForeground } from './windows';
import { shouldChime } from './sound';
import { readCodexUsage } from './codex-usage';
import { documentPage, docTargets } from './documents';
import { parseLink, findLink, shownPath, LinkLimiter, LINK_SCHEME } from './links';
import { formatDuration } from '../shared/time';
import { nextRepeat } from '../shared/playback';
import { DICTATION_VK, nextDictation } from '../shared/dictation';
import { transcribe, cleanGroqKey, GroqError } from './groq';
import { isFestiveSeason, seasonYear, shouldAnnounce, eveningPlowDue, nextSleighMs, windowLedge, groundY, FROST_IDLE_S, FESTIVE_ACTIONS, type FestiveAction, type Ledge } from './festive';
import { parseWebMessage, trackerEvent, webBanner, pairingCode, chromePath, WEB_SOURCE, WEB_SILENCE_MS, PAIR_WINDOW_MS } from './webchat';
import type {
  AgentName, Banner, Behavior, FestiveMessage, FlingInput, FlingMessage, ConnectionState, ConvertFormat, FinishedItem, IslandState, PermissionView, Settings, SettingsInfo,
  StartupApp, WatchCondition, WatchTarget, DocFormat, DictationState,
} from '../shared/types';
import { AGENT_NAMES } from '../shared/types';

// ---------------------------------------------------------------------------
// Modes and paths

const argValue = (name: string) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : null;
};
const smokeDir = argValue('smoke');
const selfTestOut = argValue('selftest');
const testMode = Boolean(smokeDir || selfTestOut);
/** Run by the uninstaller: take the hooks out of the agents' files and quit. No window, no tray. */
const disconnectOnly = process.argv.includes('--disconnect-all');

// The island is a small transparent always-on-top window; Chromium's occlusion
// tracking can wrongly treat it as hidden and stop painting it.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

// Test modes never touch the real user data or the real agent config files.
const testRoot = testMode ? fs.mkdtempSync(path.join(os.tmpdir(), 'helo-test-run-')) : null;
if (testRoot) app.setPath('userData', path.join(testRoot, 'userData'));
// Development aid: run against a separate data folder.
else if (process.env.HELO_USER_DATA && !app.isPackaged) app.setPath('userData', process.env.HELO_USER_DATA);
if (!testMode && !disconnectOnly && !app.requestSingleInstanceLock()) app.quit();

// Development aid: keep the agents' config files somewhere other than the real home folder.
const agentHome = process.env.HELO_AGENT_HOME && !app.isPackaged ? process.env.HELO_AGENT_HOME : os.homedir();
const CLAUDE_SETTINGS = testRoot ? path.join(testRoot, 'claude', 'settings.json') : path.join(agentHome, '.claude', 'settings.json');
const CODEX_DIR = testRoot ? path.join(testRoot, 'codex') : path.join(agentHome, '.codex');
const CODEX_HOOKS = path.join(CODEX_DIR, 'hooks.json');
const GEMINI_DIR = testRoot ? path.join(testRoot, 'gemini') : path.join(agentHome, '.gemini');
const GEMINI_SETTINGS = path.join(GEMINI_DIR, 'settings.json');
const CURSOR_DIR = testRoot ? path.join(testRoot, 'cursor') : path.join(agentHome, '.cursor');
const CURSOR_HOOKS = path.join(CURSOR_DIR, 'hooks.json');

// The window is only as big as it needs to be: transparent windows on Windows
// repaint all of their pixels on every animation frame.
// Full fits the widest panel (the work map, 820) with the face beside it.
const SIZES = { full: { width: FULL_WIDTH, height: 520 }, compact: { width: COMPACT_WIDTH, height: 84 } } as const;
/** Height of the idle island. */
const PILL = 34;
/** Built on Windows first; see ../MAC.md for what a Mac still needs. */
const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
/** Dragged this close to the top or bottom of the screen, the island attaches to it. */
const SNAP = 10;
type IslandSize = keyof typeof SIZES;
let islandSize: IslandSize = 'compact';
let shrinkTimer: NodeJS.Timeout | null = null;

const userFile = (name: string) => path.join(app.getPath('userData'), name);
const helperScript = () => (app.isPackaged
  ? path.join(process.resourcesPath, 'winhelper.ps1')
  : path.join(app.getAppPath(), 'resources', 'winhelper.ps1'));

// The log file (data folder, two files of 200 KB at most). Tokens are hidden by the file itself;
// clipboard text and other apps' notification text are never passed to `log` at all.
const logFile = new LogFile(userFile('helo.log'), {
  home: os.homedir(),
  secrets: () => (bridgeInfo ? [bridgeInfo.token, bridgeInfo.webToken] : []),
});
const log = (msg: string) => {
  if (!app.isPackaged || testMode) console.log(`[helo] ${msg}`);
  logFile.write(msg);
};
process.on('uncaughtException', (err) => log(`uncaught: ${err?.stack || err}`));
process.on('unhandledRejection', (err) => log(`unhandled rejection: ${(err as Error)?.stack || err}`));

// ---------------------------------------------------------------------------
// State

let island: BrowserWindow | null = null;
let islandReady = false;
let settingsWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let license: License;
let settings: Settings = DEFAULT_SETTINGS;
let bridgeInfo: { port: number; token: string; webToken: string };
/** The port the bridge really listens on (differs from the saved one only in test modes). */
let livePort = 0;
let bridgeError: Error | null = null;
let helper: WinHelper | null = null;
let history: ClipboardHistory | null = null;
let shelf: Shelf;
let keepAwakeId: number | null = null;
let hudTimer: NodeJS.Timeout | null = null;
let shortcutsOn = false;
let panelOpen = false;
const tracker = new AgentTracker();
const workMap = new WorkMap();
const pending = new Map<string, { view: PermissionView; resolve: (b: Behavior | PermissionReply | null) => void; sessionId: unknown; toolInput: Record<string, unknown> }>();
const shelfIcons = new Map<string, string | null>();
const artByKey = new Map<string, string | null>();
let lastMediaKey = '';
let lyricsAbort: AbortController | null = null;
const remindedEvents = new Set<string>();

const state: IslandState = {
  ready: false,
  settings: DEFAULT_SETTINGS,
  license: { state: 'trial', daysLeft: config.trialDays },
  requests: [],
  banner: null,
  agents: {
    sessions: [],
    mood: 'idle',
    usage: null,
    codexUsage: null,
    model: null,
    claude: { connected: false, note: '' },
    codex: { connected: false, note: '' },
    gemini: { connected: false, note: '' },
    cursor: { connected: false, note: '' },
  },
  map: null,
  media: null,
  lyrics: null,
  timer: timerFns.initialTimer(),
  clipboard: [],
  notes: '',
  shelf: [],
  keepAwake: false,
  privacy: { microphone: [], camera: [], since: {}, micMuted: null },
  power: null,
  volume: null,
  hud: null,
  dictation: null,
  displays: [],
  bluetooth: [],
  calendar: { events: [], error: '', fetchedAt: 0 },
  finished: { watch: null, recent: [], doneAt: 0, steamFound: false },
  helper: 'off',
  faceOnly: false,
  tucked: false,
  place: { edge: 'top', floating: false },
  festive: { season: false, on: false, snow: true },
};

/** Merges a patch into the state and sends it to the island. */
function push(patch: Partial<IslandState>) {
  Object.assign(state, patch);
  if (island && !island.isDestroyed() && islandReady) island.webContents.send('state', patch);
}

// ---------------------------------------------------------------------------
// Banners and agent requests

// A short banner covers a "needs your answer" banner; the waiting one comes back afterwards.
const banners = new BannerQueue((banner) => push({ banner }));

/**
 * Shows a banner for `ms`. 0 = it waits until it is clicked or answered, and `key` says whose
 * it is (a session id). `action` runs if the user clicks it.
 */
function showBanner(next: Banner | null, ms = 6000, action: (() => void) | null = null, key = '') {
  banners.show(next, { ms, action, key });
}

/** The session id of a hook event, as the key of its waiting banner. */
function waitKey(sessionId: unknown): string {
  return typeof sessionId === 'string' ? sessionId : '';
}

// Which window each session was last typed in, so its banners can bring that window forward.
const sessionWindows = new SessionWindows();
const sessionKey = (agent: string, sessionId: unknown) => `${agent}:${typeof sessionId === 'string' && sessionId ? sessionId : 'default'}`;

/** A prompt was just sent: the window in front is where the session lives. */
function rememberWindow(key: string) {
  if (!helper || helper.status !== 'running') return;
  helper.request<string>('foreground-info', {}, 1500)
    .then((reply) => {
      const win = parseForeground(reply);
      if (win && win.pid !== process.pid && sessionWindows.remember(key, win)) pushAgents();
    })
    .catch(() => {});
}

/** Brings the session's window to the front. */
async function jumpTo(key: string) {
  const win = sessionWindows.get(key);
  if (!win || !helper || helper.status !== 'running') return;
  try {
    const ok = await helper.request<boolean>('activate', { handle: win.handle, pid: win.pid }, 3000);
    if (ok) return;
    // The window was closed.
    sessionWindows.forget(key);
    pushAgents();
  } catch (err) {
    log(`jump to window: ${(err as Error).message}`);
  }
}

/** What a click on a session's banner does: go to its window, when it is known. */
function jumpAction(key: string): (() => void) | null {
  return sessionWindows.get(key) ? () => void jumpTo(key) : null;
}

// The sound when an agent needs the user. The island's page plays it.
let lastChime = 0;
function chime(test = false) {
  const now = Date.now();
  if (!test && !shouldChime({ sound: settings.sound, fullscreen: fullscreenAhead, lastAt: lastChime, now })) return;
  if (testMode || !island || island.isDestroyed() || !islandReady) return;
  lastChime = now;
  island.webContents.send('sound', { volume: settings.sound.volume });
}

function pushRequests() {
  push({ requests: [...pending.values()].map((p) => p.view) });
  // The card that was being typed in is gone: give the keyboard back.
  if (pending.size === 0 && typing) void setTyping(false);
  applyFullscreen();
  syncShortcuts();
}

function pushAgents() {
  push({
    agents: {
      ...state.agents,
      sessions: tracker.list().map((s) => {
        const id = s.agent === 'claude' ? s.key.slice('claude:'.length) : null;
        const c = id ? changes.get(id) : null;
        // The file is only worth showing while the session is at it.
        const file = id && (s.mood === 'working' || s.mood === 'waiting') ? changes.file(id) : '';
        return {
          ...s,
          ...(c ? { added: c.added, removed: c.removed } : null),
          ...(file ? { file } : null),
          ...(sessionWindows.get(s.key) ? { jump: true } : null),
        };
      }),
      mood: tracker.mood(),
      usage: freshUsage(state.agents.usage),
      codexUsage: freshUsage(state.agents.codexUsage),
    },
  });
}

/** Codex's usage limits, from the session files Codex keeps. Read at start, every few minutes, and when a Codex run ends. */
function refreshCodexUsage() {
  const next = settings.features.usage && !testMode ? readCodexUsage(path.join(CODEX_DIR, 'sessions')) : null;
  if (JSON.stringify(next) === JSON.stringify(state.agents.codexUsage)) return;
  state.agents.codexUsage = next;
  pushAgents();
}

/**
 * `picks`: the labels chosen on a question card, one list per question.
 * `typed`: what the user typed on the card. For a question, one text per question (or '');
 * for a rejected plan, the feedback.
 */
function settle(id: string, behavior: Behavior | null, picks?: unknown, typed?: unknown) {
  const entry = pending.get(id);
  if (!entry) return;
  let reply: Behavior | PermissionReply | null = behavior;
  if (entry.view.kind === 'question' && behavior) {
    // A question is answered with picks or typed text, or left for the terminal; it is never just allowed or denied.
    const answers = behavior === 'allow' ? buildAnswers(entry.view.questions ?? [], picks, typed) : null;
    if (!answers) return;
    reply = { behavior: 'allow', updatedInput: { ...entry.toolInput, answers } };
  } else if (entry.view.kind === 'plan' && behavior) {
    reply = behavior === 'deny'
      ? { behavior: 'deny', message: planRejection(config.appName, typed) }
      : { behavior: 'allow', updatedInput: entry.toolInput };
  }
  pending.delete(id);
  entry.resolve(reply);
  if (behavior) tracker.record({ hook_event_name: behavior === 'deny' ? 'Stop' : 'PermissionResolved', session_id: entry.sessionId }, entry.view.agent);
  if (behavior === 'deny' && entry.view.agent === 'claude' && workMap.refuse(entry.sessionId, entry.view.tool)) pushMap();
  pushRequests();
  pushAgents();
}

function pushMap() {
  push({ map: workMap.view() });
}

// Alt+Shift+Y / Alt+Shift+N answer the request on screen. They are only registered while a
// request is waiting. Not Ctrl+Alt: on keyboards with an AltGr key (Slovenian, Croatian, German
// and many more) AltGr is Ctrl+Alt, so typing a bracket would answer the card.
const ALLOW_KEY = 'Alt+Shift+Y';
const DENY_KEY = 'Alt+Shift+N';
function syncShortcuts() {
  const want = pending.size > 0;
  if (want === shortcutsOn) return;
  shortcutsOn = want;
  if (!want) {
    globalShortcut.unregister(ALLOW_KEY);
    globalShortcut.unregister(DENY_KEY);
    return;
  }
  const answer = (behavior: Behavior) => () => {
    const first = pending.keys().next().value;
    if (!first) return;
    // Part of the command is not on the card, so it cannot be allowed without looking: click, or use the terminal.
    if (behavior === 'allow' && pending.get(first)?.view.summaryCut) return;
    settle(first, behavior);
  };
  globalShortcut.register(ALLOW_KEY, answer('allow'));
  globalShortcut.register(DENY_KEY, answer('deny'));
}

const changes = new ChangeTracker((file) => readForDiff(file));

/** The current text of a file an agent wants to overwrite (small text files only), for the diff card. */
function readForDiff(file: string): string | null {
  try {
    if (!path.isAbsolute(file) || fs.statSync(file).size > 300_000) return null;
    const text = fs.readFileSync(file, 'utf8');
    return text.includes('\0') ? null : text;
  } catch {
    return null;
  }
}

function onPermission(input: HookInput, signal: AbortSignal, agent: AgentName): Promise<Behavior | PermissionReply | null> {
  if (!settings.features.agents) return Promise.resolve(null);
  if (license.status().state === 'expired') {
    showBanner({ kind: 'warn', title: `${config.appName} trial ended`, text: 'Enter a license key in Settings.' });
    return Promise.resolve(null);
  }
  if (agent === 'claude') changes.record(input);
  tracker.record(input, agent);
  pushAgents();
  // It is asking for a tool, so it is no longer waiting for an answer in the terminal.
  banners.answered(waitKey(input.session_id));
  return new Promise((resolve) => {
    const id = crypto.randomUUID();
    const toolInput = input.tool_input && typeof input.tool_input === 'object' ? (input.tool_input as Record<string, unknown>) : {};
    pending.set(id, { view: permissionView(id, input, agent, Date.now(), readForDiff), resolve, sessionId: input.session_id, toolInput });
    signal.addEventListener('abort', () => settle(id, null), { once: true });
    pushRequests();
    chime();
  });
}

function onEvent(input: HookInput, agent: AgentName) {
  if (agent === 'claude' && settings.features.map && workMap.record(input)) pushMap();
  if (agent === 'claude' && changes.record(input)) pushAgents();
  // The work map's own events mean nothing to the cards, banners and the face.
  if ((MAP_EVENTS as readonly string[]).includes(String(input.hook_event_name))) return;
  if (!settings.features.agents) return;
  // How long this session had been working, read before the event changes its state.
  const key = sessionKey(agent, input.session_id);
  const before = tracker.list().find((s) => s.key === key);
  if (input.hook_event_name === 'UserPromptSubmit') rememberWindow(key);
  const workedMs = before?.mood === 'working' ? Date.now() - before.since : 0;
  if (tracker.record(input, agent)) pushAgents();
  // Claude Code also sends a notification for each permission prompt; the card already covers it.
  if (input.hook_event_name === 'Notification' && input.notification_type === 'permission_prompt') {
    for (const entry of pending.values()) if (entry.sessionId === input.session_id) return;
  }
  const banner = eventBanner(input, agent);
  // The user answered in the terminal, or the session finished or failed: its "waiting for you"
  // banner has done its job. (A plain notification says nothing about that, so it stays.)
  if (banner?.kind !== 'input' && input.hook_event_name !== 'Notification') banners.answered(waitKey(input.session_id));
  // Codex writes its new limits to its session file as it answers.
  if (agent === 'codex' && input.hook_event_name === 'Stop') setTimeout(refreshCodexUsage, 1500);
  if (banner && input.hook_event_name === 'Stop' && workedMs >= 5000) banner.title += ` · ${formatDuration(workedMs)}`;
  if (banner && input.hook_event_name === 'Stop' && agent === 'claude') {
    const lines = changeText(changes.get(input.session_id));
    if (lines) banner.title += ` · ${lines}`;
  }
  const jump = jumpAction(key);
  if (banner && jump) banner.jump = true;
  if (banner?.kind === 'input') {
    if (jump) banner.text = banner.text.replace(/^Open the terminal/, 'Click to open the terminal');
    // Stays on screen until the user clicks it (or answers in the terminal).
    showBanner(banner, 0, jump ?? (() => {}), waitKey(input.session_id));
    chime();
    return;
  }
  // An answer stays up long enough to read: a little longer for each word.
  showBanner(banner, banner?.answer ? Math.min(14000, 6000 + banner.answer.length * 20) : 6000, jump);
}

// Browser chats (claude.ai, chatgpt.com) reported by the extension.
const webSilence = new Map<string, NodeJS.Timeout>();
/** Until when the extension may fetch its pairing code (set by "Add to Edge / Chrome" and "Connect"). */
let webPairUntil = 0;
let webConnected = false;

function webPairCode(): string | null {
  if (Date.now() > webPairUntil) return null;
  return pairingCode(livePort || bridgeInfo.port, bridgeInfo.webToken);
}

/** Opens the extension's store page in that browser, and lets the extension pair for a few minutes. */
function addExtension(browser: 'edge' | 'chrome' | 'connect') {
  webPairUntil = Date.now() + PAIR_WINDOW_MS;
  if (browser === 'connect') return;
  const url = config.extension[browser];
  if (!url) {
    void shell.openPath(extensionDir);
    return;
  }
  if (browser === 'edge') {
    void shell.openExternal(`microsoft-edge:${url}`);
    return;
  }
  const chrome = chromePath(process.env, (p) => fs.existsSync(p));
  if (chrome) spawn(chrome, [url], { detached: true, stdio: 'ignore' }).unref();
  else void shell.openExternal(url);
}

function onWeb(body: Record<string, unknown>) {
  if (!settings.features.agents) return;
  const msg = parseWebMessage(body);
  if (!msg) return;
  const source = WEB_SOURCE[msg.site];
  const key = `${source}:${msg.id}`;
  const quiet = webSilence.get(key);
  if (quiet) clearTimeout(quiet);
  webSilence.delete(key);
  if (msg.state === 'working') {
    // The page repeats "working" while it lasts. If it goes silent (tab crashed,
    // browser closed), stop showing it as busy.
    webSilence.set(key, setTimeout(() => {
      webSilence.delete(key);
      if (tracker.record(trackerEvent({ ...msg, state: 'gone' }), source)) pushAgents();
    }, WEB_SILENCE_MS));
  }
  if (tracker.record(trackerEvent(msg), source)) pushAgents();
  showBanner(webBanner(msg));
}

function onStatus(input: HookInput): string {
  const usage = parseUsage(input);
  const model = parseModel(input);
  const modelChanged = Boolean(model) && model !== state.agents.model;
  if (modelChanged) state.agents.model = model;
  if (usage && settings.features.usage) state.agents.usage = usage;
  if (modelChanged || (usage && settings.features.usage)) pushAgents();
  if (settings.features.map && workMap.status(input)) pushMap();
  return statusLineText(input, usage);
}

// ---------------------------------------------------------------------------
// Agent connections

function connectionStates(): Record<AgentName, ConnectionState> {
  if (bridgeError) {
    const note = `${config.appName} could not open a local port (${bridgeError.message}). Restart ${config.appName}.`;
    const off = { connected: false, note };
    return { claude: off, codex: off, gemini: off, cursor: off };
  }
  const c = hooks.inspect(CLAUDE_SETTINGS, bridgeInfo);
  let claudeNote = c.error ? `Could not read ~/.claude/settings.json: ${c.error}` : '';
  if (!claudeNote && c.installed && settings.features.usage) {
    if (c.statusLine === 'other') claudeNote = 'Usage rings need the status line, but you already have your own, so it was left alone.';
    else if (c.statusLine === 'none') claudeNote = 'Reconnect to add the status line used by the usage rings.';
  }
  const codexInstalled = hooks.isCodexInstalled(CODEX_HOOKS, bridgeInfo);
  let codexNote = '';
  if (codexInstalled) codexNote = 'In Codex, run /hooks once and trust the Helo hooks, or they will not run.';
  else if (!fs.existsSync(CODEX_DIR)) codexNote = 'Codex CLI does not seem to be installed (no ~/.codex folder).';
  const geminiInstalled = hooks.isGeminiInstalled(GEMINI_SETTINGS, bridgeInfo);
  const geminiNote = !geminiInstalled && !fs.existsSync(GEMINI_DIR) ? 'Gemini CLI does not seem to be installed (no ~/.gemini folder).' : '';
  const cursorInstalled = hooks.isCursorInstalled(CURSOR_HOOKS, bridgeInfo);
  const cursorNote = !cursorInstalled && !fs.existsSync(CURSOR_DIR) ? 'Cursor does not seem to be installed (no ~/.cursor folder).' : '';
  return {
    claude: { connected: c.installed, note: claudeNote },
    codex: { connected: codexInstalled, note: codexNote },
    gemini: { connected: geminiInstalled, note: geminiNote },
    cursor: { connected: cursorInstalled, note: cursorNote },
  };
}

function refreshConnections() {
  const conn = connectionStates();
  Object.assign(state.agents, conn);
  pushAgents();
  refreshTray();
}

function connectAgent(agent: AgentName, on: boolean) {
  if (bridgeError) throw bridgeError;
  if (agent === 'claude') {
    if (on) hooks.install(CLAUDE_SETTINGS, { ...bridgeInfo, statusLine: settings.features.usage, map: settings.features.map });
    else hooks.uninstall(CLAUDE_SETTINGS);
  } else if (agent === 'codex') {
    if (on) hooks.installCodex(CODEX_HOOKS, bridgeInfo);
    else hooks.uninstallCodex(CODEX_HOOKS);
  } else if (agent === 'gemini') {
    if (on) hooks.installGemini(GEMINI_SETTINGS, bridgeInfo);
    else hooks.uninstallGemini(GEMINI_SETTINGS);
  } else if (on) hooks.installCursor(CURSOR_HOOKS, bridgeInfo);
  else hooks.uninstallCursor(CURSOR_HOOKS);
  const connectedText: Record<AgentName, string> = {
    claude: 'New sessions will ask here.',
    codex: 'Run /hooks in Codex to trust the hooks.',
    gemini: 'New sessions will show up here.',
    cursor: 'New chats will show up here.',
  };
  showBanner(on
    ? { kind: 'done', title: `${AGENT_LABEL[agent]} connected`, text: connectedText[agent] }
    : { kind: 'info', title: `${AGENT_LABEL[agent]} disconnected`, text: `${config.appName} hooks were removed.` });
  refreshConnections();
}

// ---------------------------------------------------------------------------
// Settings

function loadSettings() {
  settings = normalizeSettings(readJson<unknown>(userFile('settings.json'), {}));
}

function applySettings(prev: Settings | null) {
  push({ settings });
  applyFaceOnly();
  applyTucked();
  if (!settings.display.hideInFullscreen) fullscreenAhead = false;
  applyFullscreen();
  placeIsland();
  history?.setMax(settings.clipboard.maxItems);
  if (history?.setExpiry(settings.clipboard.expireHours * 3_600_000)) push({ clipboard: history.list() });
  if (!prev || prev.timer.focusMin !== settings.timer.focusMin || prev.timer.breakMin !== settings.timer.breakMin) {
    push({ timer: timerFns.configure(state.timer, settings.timer.focusMin, settings.timer.breakMin, settings.timer.longBreakMin, settings.timer.longEvery) });
  }
  if (!settings.features.keepAwake && keepAwakeId != null) setKeepAwake(false);
  if (!settings.features.lyrics) push({ lyrics: null });
  else if (prev && !prev.features.lyrics) maybeFetchLyrics(true);
  if (!prev || prev.calendar.icsUrl !== settings.calendar.icsUrl || prev.features.calendar !== settings.features.calendar) refreshCalendar().catch(() => {});
  // Turning the usage rings on/off adds/removes the status line if Claude Code is connected.
  // The same for the work map and its tool events. This also runs at startup, so a connection
  // made by an older version gets the map's events without the user connecting again.
  const claude = hooks.inspect(CLAUDE_SETTINGS, bridgeInfo);
  if (claude.installed && ((prev && prev.features.usage !== settings.features.usage) || claude.map !== settings.features.map)) {
    try {
      hooks.install(CLAUDE_SETTINGS, { ...bridgeInfo, statusLine: settings.features.usage, map: settings.features.map });
    } catch (err) {
      log(`hooks update failed: ${(err as Error).message}`);
    }
  }
  if (!settings.features.map && state.map) {
    workMap.clear();
    push({ map: null });
  }
  if (!settings.features.usage) state.agents.usage = null;
  if (!prev || prev.features.usage !== settings.features.usage) refreshCodexUsage();
  syncHelperFeatures();
  syncFinishedWatchers();
  if (!prev || prev.links.on !== settings.links.on) syncLinkHandler();
  refreshConnections();
  if (!prev || prev.features.battery !== settings.features.battery) void refreshBluetooth();
  syncFestive();
}

function syncHelperFeatures() {
  const f = settings.features;
  const wantHelper = f.media || f.hud || f.privacy || f.battery || f.clipboard || f.displays || f.notifications || f.dictation;
  if (!helper) return;
  helper.setFeatures({ media: f.media, volume: f.hud, privacy: f.privacy, power: f.battery, clipboard: f.clipboard, brightness: f.hud, notifications: f.notifications, dictationKey: f.dictation ? DICTATION_VK[settings.dictation.key] : 0, dictationMode: f.dictation && settings.dictation.engine === 'whisper' && groqKey() ? 1 : 0 });
  if (!f.dictation && state.dictation) push({ dictation: null });
  // The helper is a Windows program. On a Mac what it tells (music, volume, the window in front...) is simply missing.
  if (IS_WIN && wantHelper && helper.status === 'off') helper.start();
  if (!wantHelper && helper.status !== 'off') helper.stop();
  if (!f.media) push({ media: null, lyrics: null });
  if (!f.privacy) push({ privacy: { microphone: [], camera: [], since: {}, micMuted: null } });
}

function settingsInfo(): SettingsInfo {
  return {
    settings,
    displays: screen.getAllDisplays().map((d, i) => ({
      id: d.id,
      label: `${d.label || `Display ${i + 1}`} (${d.size.width}×${d.size.height})`,
      primary: d.id === screen.getPrimaryDisplay().id,
    })),
    startWithWindows: app.isPackaged ? app.getLoginItemSettings().openAtLogin : false,
    canStartWithWindows: app.isPackaged,
    license: license.status(),
    price: config.price,
    appName: config.appName,
    version: app.getVersion(),
    agents: connectionStates(),
    webPairingCode: pairingCode(livePort || bridgeInfo.port, bridgeInfo.webToken),
    webStores: { edge: Boolean(config.extension.edge), chrome: Boolean(config.extension.chrome) },
    webConnected,
    webPairing: Date.now() <= webPairUntil,
    groqKeySaved: Boolean(groqKey()),
    festiveSeason: isFestiveSeason(new Date()),
  };
}

/** The text behind "Copy diagnostics": versions, states and the end of the log. No tokens, keys or content. */
function diagnostics(): string {
  const lic = license.status();
  return diagnosticsText({
    appName: config.appName,
    version: app.getVersion(),
    packaged: app.isPackaged,
    electron: process.versions.electron,
    windows: os.release(),
    port: livePort,
    bridgeError: bridgeError ? redact(bridgeError.message, [], os.homedir()) : '',
    helper: helper?.status ?? 'off',
    license: lic.state === 'trial' ? `trial, ${lic.daysLeft} days left` : lic.state,
    displays: screen.getAllDisplays().length,
    features: { ...settings.features },
    agents: Object.fromEntries(Object.entries(connectionStates()).map(([name, c]) => [name, { connected: c.connected, note: redact(c.note, [], os.homedir()) }])),
    notificationApps: Object.keys(settings.notifications.apps).length,
    log: logFile.tail(80),
  });
}

// ---------------------------------------------------------------------------
// Island window

function targetDisplay() {
  const m = settings.display.monitor;
  if (typeof m === 'number') {
    const found = screen.getAllDisplays().find((d) => d.id === m);
    if (found) return found;
  }
  return screen.getPrimaryDisplay();
}

/**
 * Where the pill is on the screen: its middle (x) and its top (y), which way the island opens from there, and
 * whether it is away from the top and bottom of the screen. The line can lie anywhere along an edge; near a side the
 * window is laid against that side, so the whole panel fits (shared/place.ts).
 */
function islandSpot() {
  const d = targetDisplay();
  const lowest = d.workArea.y + d.workArea.height - PILL;
  const pos = settings.display.position;
  if (!pos) {
    const top = settings.display.edge === 'top';
    return { x: d.bounds.x + d.bounds.width / 2, y: top ? d.bounds.y : lowest, top, floating: false };
  }
  const x = d.bounds.x + clampAlongEdge(pos.x, d.bounds.width);
  let y = Math.min(Math.max(d.bounds.y + pos.y, d.bounds.y), lowest);
  if (y - d.bounds.y <= SNAP) y = d.bounds.y;
  else if (lowest - y <= SNAP) y = lowest;
  // In the upper half of the screen the panel opens downwards, in the lower half upwards.
  const top = y + PILL / 2 < d.bounds.y + d.bounds.height / 2;
  return { x, y, top, floating: y !== d.bounds.y && y !== lowest };
}

function placeIsland() {
  // Never during a throw: the page sends the pointer in its own pixels, so moving its window would move the ball.
  // (The end of the throw places it.)
  if (!island || island.isDestroyed() || throwing) return;
  const spot = islandSpot();
  const d = targetDisplay().bounds;
  const { width, height } = SIZES[smokeDir ? 'full' : islandSize];
  island.setBounds({
    x: Math.round(d.x + windowLeft(spot.x - d.x, d.width, width)),
    y: Math.round(spot.top ? spot.y : spot.y + PILL - height),
    width,
    height,
  });
  const edge = spot.top ? 'top' : 'bottom';
  // Screenshots set the place themselves.
  const place = { edge, floating: spot.floating, anchor: anchorAt(spot.x - d.x, d.width) } as const;
  if (!smokeDir && JSON.stringify(state.place) !== JSON.stringify(place)) push({ place });
}

function saveDisplay(patch: Partial<Settings['display']>) {
  settings = updateSettings(settings, { display: patch });
  writeJson(userFile('settings.json'), settings);
  push({ settings });
}

// ---------------------------------------------------------------------------
// Pulling and throwing the island
//
// The island window never moves during a throw (a moving window loses the page's pointer events and is janky).
// It keeps the pointer (captured in the page) and streams it here; a full-screen, transparent, click-through
// overlay on the island's display draws the line and runs the throw (shared/fling.ts, ported from the approved
// prototype site/public/line-flick.html). Once it has settled on the top or bottom edge, the island is put there,
// shows its line again at the same spot, and the overlay is cleared and hidden. A short, slow pull that does not
// tear it off snaps back where it was; torn off and let go slowly, it creeps to the nearest of the two edges, so
// a slow drag still moves it along an edge or from one edge to the other.

let flingWin: BrowserWindow | null = null;
let flingReady = false;
/** A pull or a throw is going on: the overlay draws the island and the island window keeps the pointer. */
let throwing = false;
/** The start of a throw, waiting for the overlay's page to load (only the very first time). */
let flingQueued: FlingMessage | null = null;
/** Where the island window was on the overlay when the throw began (the page's pixels are relative to it). */
let flingOrigin = { x: 0, y: 0 };
/** Counts throws, so a late timer from one throw never acts on the next. */
let flingTurn = 0;
/** The panel closed as the island was picked up by it: the keyboard goes back once the throw is over. */
let focusAfterThrow = false;

function sendFling(msg: FlingMessage) {
  if (flingWin && !flingWin.isDestroyed() && flingReady) flingWin.webContents.send('fling', msg);
}

/** Kept hidden and reused, so a throw shows at once. Like the winter overlay: never focusable, never takes a click. */
function createFling() {
  if (flingWin && !flingWin.isDestroyed()) return flingWin;
  const win = new BrowserWindow({
    ...MAC_OVERLAY,
    ...targetDisplay().bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    thickFrame: false,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  flingWin = win;
  flingReady = false;
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, 'pop-up-menu');
  onAllSpaces(win);
  lockDown(win.webContents);
  pageUrl('fling', win);
  win.on('closed', () => {
    if (flingWin !== win) return;
    flingWin = null;
    flingReady = false;
  });
  win.webContents.on('render-process-gone', () => {
    flingReady = false;
    dropFling();
    if (!win.isDestroyed()) win.webContents.reload();
  });
  return win;
}

/** The overlay's room: the whole display, with the island's bottom edge above the taskbar (as islandSpot puts it). */
function flingBounds(d: Electron.Display) {
  const W = d.bounds.width, H = d.bounds.height;
  return { W, H, minX: 0, maxX: W, minY: 0, maxY: d.workArea.y + d.workArea.height - d.bounds.y, alongMin: clampAlongEdge(0, W), alongMax: clampAlongEdge(W, W) };
}

function startFling(m: Extract<FlingInput, { type: 'start' }>) {
  if (!island || island.isDestroyed() || settings.display.locked || smokeDir || testMode || throwing) return;
  const win = createFling();
  const d = targetDisplay();
  const wb = win.getBounds();
  if (wb.x !== d.bounds.x || wb.y !== d.bounds.y || wb.width !== d.bounds.width || wb.height !== d.bounds.height) win.setBounds(d.bounds);
  const ib = island.getBounds();
  flingOrigin = { x: ib.x - d.bounds.x, y: ib.y - d.bounds.y };
  const o = flingOrigin;
  const msg: FlingMessage = {
    type: 'start',
    bounds: flingBounds(d),
    edge: state.place.floating ? null : state.place.edge,
    rect: { x: m.rect.x + o.x, y: m.rect.y + o.y, width: m.rect.width, height: m.rect.height },
    line: m.line,
    down: { x: m.down.x + o.x, y: m.down.y + o.y },
    x: m.x + o.x,
    y: m.y + o.y,
    origin: o,
  };
  throwing = true;
  flingTurn++;
  if (flingReady) sendFling(msg);
  else flingQueued = msg;
  win.showInactive();
  win.setIgnoreMouseEvents(true);
  raiseIsland();
}

/** All of these are always on top, and the one raised last is above: the winter overlay, then the throw, then the island. */
function raiseIsland() {
  if (throwing && flingWin && !flingWin.isDestroyed()) flingWin.moveTop();
  if (island && !island.isDestroyed() && island.isVisible()) island.moveTop();
}

/** A move that could not go straight from the island page to the overlay (no direct line yet). */
function moveFling(x: number, y: number) {
  if (!throwing) return;
  if (flingQueued?.type === 'start') flingQueued = { ...flingQueued, x: x + flingOrigin.x, y: y + flingOrigin.y };
  else sendFling({ type: 'move', x, y });
}

/** Let go. `direct`: the overlay already has it from the island page; main only keeps watch. */
function releaseFling(x: number, y: number, vx: number, vy: number, direct: boolean) {
  if (!throwing || !island || island.isDestroyed()) return;
  // The hidden island must not take clicks (or open) while the ball flies.
  hoverOn = false;
  island.setIgnoreMouseEvents(true, { forward: true });
  if (!app.isPackaged) log(`throw: ${Math.round(Math.hypot(vx, vy))} px/s`);
  if (flingQueued) {
    // The overlay's page never loaded in time: the island stays where it was.
    flingQueued = null;
    throwing = false;
    placeIsland();
    push({ flying: false, landedLine: false });
    flingWin?.hide();
    giveFocusBack();
    return;
  }
  if (!direct) sendFling({ type: 'up', x, y, vx, vy });
  // Its own moves tell the overlay when the pointer is on the ball, so it can be caught again.
  flingWin?.setIgnoreMouseEvents(true, { forward: true });
  watchThrow();
}

/** One of the two pages died during a throw: end it, so the overlay lets go of the mouse and the island is back where it was. */
function dropFling() {
  if (!throwing) return;
  log('throw: a page was lost, the island goes back');
  flingTurn++;
  flingQueued = null;
  throwing = false;
  if (flingWin && !flingWin.isDestroyed()) {
    flingWin.setIgnoreMouseEvents(true);
    flingWin.hide();
  }
  placeIsland();
  push({ flying: false, landedLine: false });
  giveFocusBack();
}

/** Safety net: should the overlay never report back, the island comes back where it was. */
function watchThrow() {
  const turn = ++flingTurn;
  setTimeout(() => {
    if (turn !== flingTurn || !throwing) return;
    log('throw: the overlay never landed');
    const spot = islandSpot();
    landFling(spot.top ? 'top' : 'bottom', spot.x - targetDisplay().bounds.x, false);
  }, 15_000);
}

/** The panel closed as the throw began; only now can the keyboard go back (changing windows ends the pointer's hold). */
function giveFocusBack() {
  if (!focusAfterThrow) return;
  focusAfterThrow = false;
  if (!panelOpen && !typing) void releaseFocus();
}

/** Hands the island page and the overlay each one end of a direct line, for the moves and the release. */
function connectFling() {
  if (!island || island.isDestroyed() || !islandReady || !flingWin || flingWin.isDestroyed() || !flingReady) return;
  const { port1, port2 } = new MessageChannelMain();
  island.webContents.postMessage('fling:port', null, [port1]);
  flingWin.webContents.postMessage('fling:port', null, [port2]);
}

/** The overlay settled on an edge: the island goes there and takes over, then the overlay is cleared and hidden. */
function landFling(edge: 'top' | 'bottom', x: number, line: boolean) {
  if (!throwing) return;
  throwing = false;
  if (!app.isPackaged) log(`throw landed: ${edge} at ${Math.round(x)}${line ? '' : ' (as the pill)'}`);
  const d = targetDisplay();
  const lowest = d.workArea.y + d.workArea.height - PILL - d.bounds.y;
  saveDisplay({ position: { x: Math.round(x), y: edge === 'top' ? 0 : lowest }, edge });
  flingWin?.setIgnoreMouseEvents(true);
  placeIsland();
  // Whether a window lies under its new place, before it shows: otherwise it would turn into the pill and back.
  updateWindowAhead();
  applyTucked();
  push({ flying: false, landedLine: line });
  raiseIsland();
  applyFullscreen();
  giveFocusBack();
  const turn = flingTurn;
  // The overlay keeps drawing the same line under the island until the island has painted its own.
  setTimeout(() => {
    if (turn !== flingTurn || throwing) return;
    sendFling({ type: 'clear' });
    setTimeout(() => {
      if (turn !== flingTurn || throwing || !flingWin || flingWin.isDestroyed()) return;
      flingWin.hide();
    }, 80);
  }, 120);
}

/** Grows the window at once; shrinks it after the collapse animation has played. */
function setIslandSize(size: IslandSize) {
  if (shrinkTimer) clearTimeout(shrinkTimer);
  shrinkTimer = null;
  if (size === 'full') {
    if (islandSize !== 'full') {
      islandSize = 'full';
      placeIsland();
    }
    return;
  }
  shrinkTimer = setTimeout(() => {
    shrinkTimer = null;
    if (islandSize === 'compact') return;
    islandSize = 'compact';
    placeIsland();
  }, 480);
}

function pageUrl(page: 'island' | 'settings' | 'festive' | 'fling', win: BrowserWindow) {
  const dev = process.env.ELECTRON_RENDERER_URL;
  if (dev && !app.isPackaged) return win.loadURL(`${dev}/${page}.html`);
  return win.loadFile(path.join(__dirname, '../renderer', `${page}.html`));
}

function lockDown(contents: WebContents) {
  // In the installed app only the page's errors are kept, not everything it prints.
  contents.on('console-message', (e) => {
    if (testMode || !app.isPackaged || e.level === 'error') log(`renderer ${e.level}: ${e.message} (${e.sourceId}:${e.lineNumber})`);
  });
  contents.on('did-fail-load', (_e, code, desc, url) => log(`load failed ${code} ${desc} ${url}`));
  contents.on('preload-error', (_e, p, err) => log(`preload error ${p}: ${err.message}`));
  contents.on('render-process-gone', (_e, details) => log(`window process gone: ${details.reason} (${details.exitCode})`));
  contents.on('will-navigate', (e) => e.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.session.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
}

const preloadPath = () => path.join(__dirname, '../preload/index.js');

/** On a Mac: a panel, so it never takes the focus, allowed to lie over the menu bar. Nothing on Windows. */
const MAC_OVERLAY: Electron.BrowserWindowConstructorOptions = IS_MAC ? { type: 'panel', enableLargerThanScreen: true } : {};

/** On a Mac: on every desktop (Space), and over fullscreen apps. */
function onAllSpaces(win: BrowserWindow) {
  if (IS_MAC) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
}

function createIsland() {
  island = new BrowserWindow({
    ...MAC_OVERLAY,
    ...SIZES[smokeDir ? 'full' : 'compact'],
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false, // never steals focus from the terminal; see setPanelOpen
    hasShadow: false,
    thickFrame: false,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      spellcheck: false,
      // The "an agent needs you" sound plays without a click on the island first.
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  island.setAlwaysOnTop(true, 'screen-saver');
  onAllSpaces(island);
  island.setIgnoreMouseEvents(true, { forward: true });
  lockDown(island.webContents);
  placeIsland();
  pageUrl('island', island);
  island.webContents.on('render-process-gone', () => {
    islandReady = false;
    dropFling();
    island?.webContents.reload();
  });
  setInterval(checkPointerLeft, 150);
  island.on('blur', () => {
    // Clicking another app while typing in the panel closes it.
    if (panelOpen && !testMode) island?.webContents.send('island:collapse');
  });
  screen.on('display-metrics-changed', placeIsland);
  screen.on('display-added', placeIsland);
  screen.on('display-removed', placeIsland);
}

/**
 * The island is created non-focusable so cards and banners never take focus
 * from the terminal. While the user has the panel open (they hovered it), it
 * becomes focusable so notes and other inputs can be typed into; when the
 * panel closes it becomes non-focusable again and gives focus back.
 */
let hoverOn = false;
let outsideSince = 0;

/** A link opened the panel while the pointer was elsewhere: it stays open this long for the pointer to arrive. */
let holdOpenUntil = 0;

/**
 * Safety net for fast pointer moves: if the pointer jumps out of the window,
 * the page may never see a mouseleave. While hovered or open (and not being
 * typed in), leaving the window for 300 ms restores click-through and closes
 * the panel.
 */
function checkPointerLeft() {
  if (!island || island.isDestroyed() || smokeDir || throwing || (!hoverOn && !panelOpen) || island.isFocused()) {
    outsideSince = 0;
    return;
  }
  const p = screen.getCursorScreenPoint();
  const b = island.getBounds();
  if (p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height) {
    outsideSince = 0;
    holdOpenUntil = 0;
    return;
  }
  if (Date.now() < holdOpenUntil) return;
  if (!outsideSince) {
    outsideSince = Date.now();
    return;
  }
  if (Date.now() - outsideSince < 300) return;
  outsideSince = 0;
  hoverOn = false;
  island.setIgnoreMouseEvents(true, { forward: true });
  island.webContents.send('island:collapse');
}

let previousForeground = 0;

async function setPanelOpen(open: boolean) {
  if (!island || island.isDestroyed() || open === panelOpen) return;
  panelOpen = open;
  if (open) {
    island.setFocusable(true);
    // Remember where the user was, to give focus back there when the panel closes.
    if (helper?.status === 'running') {
      helper.request<number>('foreground-window').then((h) => { if (!island?.isFocused()) previousForeground = Number(h) || 0; }).catch(() => {});
    }
  } else if (throwing) {
    focusAfterThrow = true;
    return;
  } else if (!typing) {
    await releaseFocus();
  }
  island.setAlwaysOnTop(true, 'screen-saver');
  island.setSkipTaskbar(true);
}

/** Gives the keyboard back to the window the user was in, and makes the island unfocusable again. */
async function releaseFocus() {
  if (!island || island.isDestroyed()) return;
  // Making the island unfocusable sends Windows to the desktop, even when another app had the keyboard. So that comes
  // first, and the app the user was in is put back in front after it.
  const helping = helper?.status === 'running' ? helper : null;
  const back = island.isFocused() ? previousForeground : Number(await helping?.request<number>('foreground-window', {}, 1000).catch(() => 0)) || 0;
  if (island.isDestroyed() || panelOpen || typing) return;
  island.setFocusable(false);
  if (island.isFocused()) island.blur();
  if (back) await helping?.request('activate', { handle: back }, 2000).catch(() => false);
}

/**
 * The user clicked a text field on a card (an answer of their own, or feedback on a plan).
 * Only then does a card take the keyboard; it goes back where it was when they send or cancel.
 */
let typing = false;
async function setTyping(on: boolean) {
  if (!island || island.isDestroyed() || on === typing) return;
  typing = on;
  if (on) {
    if (!panelOpen) {
      // Clicking the unfocusable island did not change the window in front: remember it.
      if (helper?.status === 'running') {
        const h = await helper.request<number>('foreground-window', {}, 1000).catch(() => 0);
        if (!island.isFocused()) previousForeground = Number(h) || 0;
      }
      if (!typing || island.isDestroyed()) return;
      island.setFocusable(true);
    }
    island.focus();
  } else if (!panelOpen) {
    await releaseFocus();
  }
  if (island.isDestroyed()) return;
  island.setAlwaysOnTop(true, 'screen-saver');
  island.setSkipTaskbar(true);
}

// ---------------------------------------------------------------------------
// Settings window and tray

function openSettings(section?: string) {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    if (section) settingsWin.webContents.send('settings:section', section);
    return settingsWin;
  }
  settingsWin = new BrowserWindow({
    width: 760,
    height: 620,
    minWidth: 640,
    minHeight: 480,
    title: `${config.appName} Settings`,
    backgroundColor: '#0b0b0c',
    autoHideMenuBar: true,
    show: !testMode,
    icon: nativeImage.createFromBitmap(toBGRA(drawMark(64, { tile: true, pill: [94, 240, 196, 255] })), { width: 64, height: 64 }),
    webPreferences: { preload: preloadPath(), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  settingsWin.setMenu(null);
  lockDown(settingsWin.webContents);
  pageUrl('settings', settingsWin);
  if (section) settingsWin.webContents.once('did-finish-load', () => settingsWin?.webContents.send('settings:section', section));
  settingsWin.on('closed', () => { settingsWin = null; });
  return settingsWin;
}

function trayIcon() {
  const size = 32;
  return nativeImage.createFromBitmap(toBGRA(drawMark(size, { tile: false, pill: WHITE })), { width: size, height: size });
}

function licenseLabel() {
  const s = license.status();
  if (s.state === 'licensed') return 'Licensed';
  if (s.state === 'trial') return `Trial: ${s.daysLeft} day${s.daysLeft === 1 ? '' : 's'} left`;
  return 'Trial ended';
}

/** A newer version's number once the daily check has found one. */
let newVersion: string | null = null;

/** Installed copies only: a copy run from the code is updated with git. */
async function checkForUpdate() {
  if (!app.isPackaged || testMode) return;
  const found = await findUpdate(config.updates.latestUrl, app.getVersion());
  if (!found || found === newVersion) return;
  newVersion = found;
  refreshTray();
  showBanner({ kind: 'info', title: `${config.appName} ${found} is out`, text: 'Click to see what is new' }, 10_000, () => void shell.openExternal(config.updates.pageUrl));
}

function refreshTray() {
  if (!tray) return;
  const claude = state.agents.claude.connected;
  const items: Electron.MenuItemConstructorOptions[] = [
    { label: `${config.appName} ${app.getVersion()}`, enabled: false },
    { label: licenseLabel(), enabled: false },
    ...(newVersion ? [{ label: `Version ${newVersion} is out…`, click: () => void shell.openExternal(config.updates.pageUrl) }] : []),
    { type: 'separator' },
    { label: 'Settings…', click: () => openSettings() },
    ...(Date.now() < asideUntil
      ? [{ label: 'Show the island', click: () => stepAside(0) }]
      : [
        { label: 'Step aside for a minute', click: () => stepAside(ASIDE_MS) },
        { label: 'Hide the island', click: () => stepAside(Infinity) },
      ]),
    claude
      ? { label: 'Disconnect Claude Code', click: () => safeConnect('claude', false) }
      : { label: 'Connect Claude Code', enabled: !bridgeError, click: () => safeConnect('claude', true) },
    { label: 'Enter license key…', click: () => openSettings('license') },
    { label: `Buy ${config.appName} (${config.price})`, click: () => shell.openExternal(config.store.buyUrl) },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ];
  tray.setToolTip(`${config.appName}: ${claude ? 'connected to Claude Code' : 'not connected'}`);
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

function safeConnect(agent: AgentName, on: boolean) {
  try {
    connectAgent(agent, on);
  } catch (err) {
    showBanner({ kind: 'warn', title: 'Could not change the connection', text: (err as Error).message });
  }
}

// ---------------------------------------------------------------------------
// Windows helper events

/** How long the last track stays visible after playback ends. */
const MEDIA_LINGER_MS = 10 * 60_000;
let mediaGoneTimer: NodeJS.Timeout | null = null;

function onHelperMessage(msg: HelperMessage) {
  switch (msg.type) {
    case 'media': {
      if (!settings.features.media) return;
      const media = mediaFromRaw(msg.session, null);
      const key = media ? `${media.app}|${media.title}|${media.artist}|${media.album}` : '';
      if (mediaGoneTimer) clearTimeout(mediaGoneTimer);
      mediaGoneTimer = null;
      if (!media && state.media?.title) {
        // The song or video ended and its app let go of it. Keep showing what was
        // playing for a while (greyed, no controls) instead of blanking at once.
        push({ media: { ...state.media, status: 'Stopped', canPlay: false, canPause: false, canNext: false, canPrevious: false, canSeek: false, positionMs: state.media.endMs, updatedAt: Date.now() } });
        mediaGoneTimer = setTimeout(() => {
          mediaGoneTimer = null;
          push({ media: null });
        }, MEDIA_LINGER_MS);
        break;
      }
      push({ media: media ? { ...media, art: artByKey.get(key) ?? state.media?.art ?? null } : null });
      maybeFetchLyrics(false);
      break;
    }
    case 'art': {
      const key = typeof msg.key === 'string' ? msg.key : '';
      const art = typeof msg.art === 'string' && /^data:image\/(png|jpeg|jpg|gif|bmp|webp);base64,/.test(msg.art) ? msg.art : null;
      artByKey.clear();
      artByKey.set(key, art);
      if (state.media) push({ media: { ...state.media, art } });
      break;
    }
    case 'volume': {
      const level = typeof msg.level === 'number' ? msg.level : null;
      const muted = msg.muted === true;
      const first = state.volume === null;
      push({ volume: { level, muted } });
      if (!first && level !== null && settings.features.hud) showHud('volume', level, muted);
      break;
    }
    case 'dictation': {
      const kind = typeof msg.kind === 'string' ? msg.kind : '';
      const text = typeof msg.text === 'string' ? msg.text : '';
      if (dictationTimer) clearTimeout(dictationTimer);
      dictationTimer = null;
      if (kind === 'error') log(`dictation: ${text}`);
      if (kind === 'audio') void writeOut(text);
      const next = nextDictation(state.dictation, kind, kind === 'audio' ? '' : text);
      if (next !== state.dictation) push({ dictation: next });
      // A problem stays up for a few seconds.
      if (next?.phase === 'error') dictationTimer = setTimeout(() => push({ dictation: null }), 4000);
      break;
    }
    case 'brightness': {
      if (typeof msg.level === 'number' && settings.features.hud) showHud('brightness', msg.level, false);
      break;
    }
    case 'privacy': {
      const raw = msg as { microphone?: unknown; camera?: unknown };
      const next = privacyFromRaw(raw, ['electron', 'helo'], state.privacy.micMuted);
      callKeys = consentKeys(raw);
      const banner = privacyBanner(state.privacy, next);
      const started = privacyStarted(state.privacy, next)[0];
      push({ privacy: next });
      // Clicking the banner goes to the app that turned the microphone or camera on.
      if (banner && settings.features.privacy) showBanner(banner, 5000, started ? () => returnToCall(started) : null);
      break;
    }
    case 'mic': {
      const micMuted = typeof msg.muted === 'boolean' ? msg.muted : null;
      if (settings.features.privacy && micMuted !== state.privacy.micMuted) push({ privacy: { ...state.privacy, micMuted } });
      break;
    }
    case 'notification': {
      if (!settings.features.notifications || license.status().state === 'expired') break;
      const n = notificationFromRaw(msg);
      if (!n) break;
      const apps = rememberApp(settings.notifications.apps, n.app);
      if (apps !== settings.notifications.apps) {
        settings = updateSettings(settings, { notifications: { apps } });
        writeJson(userFile('settings.json'), settings);
        push({ settings });
      }
      // A card or a "needs your answer" banner is more urgent than another app's message.
      if (pending.size > 0 || banners.hasWaiting()) break;
      // The id Windows gave with the notification. The helper opens it only if Windows lists that app.
      const aumid = typeof msg.aumid === 'string' && msg.aumid.length <= 300 ? msg.aumid : '';
      const open = aumid ? () => { helper?.request('open-app', { aumid }, 10_000).catch((err) => log(`open app: ${(err as Error).message}`)); } : null;
      showBanner(notificationBanner(n, settings.notifications.apps, [config.appName, 'Electron']), 6000, open);
      break;
    }
    case 'notifications-access': {
      if (msg.status === 'Denied' && settings.features.notifications) {
        showBanner({ kind: 'warn', title: 'Notifications are blocked', text: 'Allow them in Windows Settings, Privacy, Notifications.' }, 8000);
      }
      break;
    }
    case 'power': {
      const next = powerFromRaw(msg as { ac?: unknown; flag?: unknown; percent?: unknown });
      const banner = batteryBanner(state.power, next, settings.battery.lowPercent);
      push({ power: next });
      if (banner && settings.features.battery) showBanner(banner, 7000);
      break;
    }
    case 'clipboard':
      if (settings.features.clipboard && msg.excluded !== true) void captureClipboard();
      break;
    default:
      break;
  }
}

// The registry key Windows files each app under, by the name shown. The helper finds the app's window from it.
let callKeys = new Map<string, string>();

/** Brings an app that is using the microphone or camera to the front. Only apps in the current list can be asked for. */
function returnToCall(name: string) {
  const key = callKeys.get(name);
  if (!key || !helper || helper.status !== 'running') return;
  helper.request('activate-app', { key }, 8000).catch((err) => log(`return to call: ${(err as Error).message}`));
}

let dictationTimer: NodeJS.Timeout | null = null;

// ---- Whisper on Groq: the user's own key, encrypted on this PC with safeStorage ----------------------------------

let groqKeyCache: string | null = null;

function groqKey(): string {
  if (groqKeyCache !== null) return groqKeyCache;
  groqKeyCache = '';
  try {
    const file = userFile('groq.key');
    if (fs.existsSync(file) && safeStorage.isEncryptionAvailable()) groqKeyCache = cleanGroqKey(safeStorage.decryptString(fs.readFileSync(file)));
  } catch (err) {
    log(`groq key: ${(err as Error).message}`);
  }
  return groqKeyCache;
}

function saveGroqKey(key: string): string | null {
  const file = userFile('groq.key');
  if (!key) {
    fs.rmSync(file, { force: true });
    groqKeyCache = '';
    return null;
  }
  if (!safeStorage.isEncryptionAvailable()) return 'Windows could not encrypt the key, so it was not saved.';
  fs.writeFileSync(file, safeStorage.encryptString(key));
  groqKeyCache = key;
  return null;
}

/** Whether two paths are one folder: TEMP is often the short form (C:\Users\LONGNA~1\...) while the helper gives the long one. */
function sameFolder(a: string, b: string): boolean {
  try {
    return fs.realpathSync.native(a).toLowerCase() === fs.realpathSync.native(b).toLowerCase();
  } catch {
    return false;
  }
}

/** A recording from the helper: send it to Whisper, type what comes back, and delete the file. */
async function writeOut(file: string) {
  // Only the helper's own files in the temp folder.
  const full = path.resolve(file);
  if (!/^helo-dictation-[0-9a-f]{32}\.wav$/.test(path.basename(full)) || !sameFolder(path.dirname(full), os.tmpdir())) {
    log('dictation (whisper): the recording is not in the temp folder');
    push({ dictation: null });
    return;
  }
  const done = (next: DictationState | null) => {
    push({ dictation: next });
    if (next?.phase === 'error') {
      if (dictationTimer) clearTimeout(dictationTimer);
      dictationTimer = setTimeout(() => push({ dictation: null }), 4000);
    }
  };
  try {
    const text = await transcribe(fs.readFileSync(full), groqKey());
    if (text && helper) await helper.request('dictation-type', { text });
    done(null);
  } catch (err) {
    const message = err instanceof GroqError ? err.message : 'Dictation stopped.';
    log(`dictation (whisper): ${(err as Error).message}`);
    done({ phase: 'error', text: message });
  } finally {
    fs.rmSync(full, { force: true });
  }
}

function showHud(kind: 'volume' | 'brightness', level: number, muted: boolean) {
  if (hudTimer) clearTimeout(hudTimer);
  push({ hud: { kind, level, muted, at: Date.now() } });
  hudTimer = setTimeout(() => push({ hud: null }), 1600);
}

// ---------------------------------------------------------------------------
// Clipboard history

let capturing = false;

async function captureClipboard() {
  if (!history || capturing || settings.clipboard.paused || license.status().state === 'expired') return;
  capturing = true;
  try {
    const text = await clipboard.readText();
    if (text) {
      if (history.addText(text)) push({ clipboard: history.list() });
      return;
    }
    if (!settings.clipboard.images) return;
    const items = await clipboard.read();
    const item = items.find((i) => i.types.includes('image/png'));
    if (!item) return;
    const blob = await item.getType('image/png');
    if (!(blob instanceof Blob) || blob.size > 30 * 1024 * 1024) return;
    const png = Buffer.from(await blob.arrayBuffer());
    const img = nativeImage.createFromBuffer(png);
    if (img.isEmpty()) return;
    const { width, height } = img.getSize();
    const thumb = img.resize(width >= height ? { width: Math.min(width, 160) } : { height: Math.min(height, 120) }).toDataURL();
    if (history.addImage(png, thumb, `Image ${width}×${height}`)) push({ clipboard: history.list() });
  } catch (err) {
    log(`clipboard read failed: ${(err as Error).message}`);
  } finally {
    capturing = false;
  }
}

// There is no polling fallback for when the Windows helper is down: only the helper can tell
// that a password manager marked a copy as private, so without it nothing is captured at all.

/**
 * Encrypts the clipboard history and the license file on disk with Windows' per-user data
 * protection. Null when Windows cannot provide it; both are then stored as before.
 */
function clipCodec(): ClipCodec | null {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
  } catch {
    return null;
  }
  return {
    seal: (data) => safeStorage.encryptString(data.toString('base64')),
    open: (data) => Buffer.from(safeStorage.decryptString(data), 'base64'),
  };
}

// ---------------------------------------------------------------------------
// Lyrics and calendar

function maybeFetchLyrics(force: boolean) {
  const media = state.media;
  if (!settings.features.lyrics || !media) return;
  const key = mediaTrackKey(media);
  if (!force && key === lastMediaKey) return;
  lastMediaKey = key;
  lyricsAbort?.abort();
  if (!media.title) {
    push({ lyrics: null });
    return;
  }
  const ac = new AbortController();
  lyricsAbort = ac;
  push({ lyrics: { trackKey: key, status: 'loading', lines: [], plain: '' } });
  fetchLyrics(
    { title: media.title, artist: media.artist, album: media.album, durationMs: media.endMs - media.startMs },
    key,
    { userAgent: `${config.appName}/${app.getVersion()}`, signal: ac.signal },
  )
    .then((lyrics) => { if (!ac.signal.aborted) push({ lyrics }); })
    .catch(() => { if (!ac.signal.aborted) push({ lyrics: { trackKey: key, status: 'error', lines: [], plain: '' } }); });
}

async function refreshCalendar(): Promise<void> {
  const url = settings.calendar.icsUrl;
  if (!settings.features.calendar || !url) {
    push({ calendar: { events: [], error: '', fetchedAt: 0 } });
    return;
  }
  try {
    const events = await fetchCalendar(url, Date.now());
    push({ calendar: { events, error: '', fetchedAt: Date.now() } });
  } catch (err) {
    const msg = (err as Error).name === 'AbortError' ? 'The calendar server did not answer.' : (err as Error).message;
    push({ calendar: { ...state.calendar, error: msg.slice(0, 200), fetchedAt: Date.now() } });
    throw err;
  }
}

/** Opens an event's meeting link in the browser. Only links that passed the meeting-host check are opened. */
function joinMeeting(link: string | undefined) {
  if (link && isMeetingLink(link)) void shell.openExternal(link);
}

function calendarReminders(now: number) {
  if (!settings.features.calendar) return;
  for (const e of state.calendar.events) {
    if (e.allDay) continue;
    const id = `${e.title}@${e.start}`;
    const join = e.join ? () => joinMeeting(e.join) : null;
    if (e.start - now <= 5 * 60_000 && e.start > now - 60_000 && !remindedEvents.has(id)) {
      remindedEvents.add(id);
      const mins = Math.max(0, Math.round((e.start - now) / 60_000));
      // Close to the start, this banner is also the "join now" one below.
      if (mins <= 1) remindedEvents.add(`join:${id}`);
      const where = join ? ' · Click to join' : e.location ? ` · ${e.location}` : '';
      showBanner({ kind: 'calendar', title: e.title, text: mins ? `Starts in ${mins} min${where}` : `Starting now${join ? ' · Click to join' : ''}` }, 10_000, join);
      continue;
    }
    // A meeting with a link gets a second banner a minute before, to join from.
    if (join && e.start - now <= 60_000 && e.start > now - 60_000 && !remindedEvents.has(`join:${id}`)) {
      remindedEvents.add(`join:${id}`);
      showBanner({ kind: 'calendar', title: e.title, text: 'Starts in a minute · Click to join' }, 20_000, join);
    }
  }
}

// The Windows drive running out of space breaks builds and updates without saying why.
let diskState: DiskWarnState = { warned: false, at: 0 };
async function checkDisk(now: number) {
  if (!settings.features.disk || license.status().state === 'expired') return;
  const drive = (process.env.SystemDrive || 'C:').slice(0, 2);
  try {
    const stats = await fs.promises.statfs(`${drive}\\`);
    const free = stats.bavail * stats.bsize;
    const result = diskWarning(diskState, free, settings.disk.lowGb, now);
    diskState = result.state;
    if (result.warn) showBanner(diskBanner(drive, free), 15_000, () => void shell.openExternal('ms-settings:storagesense'));
  } catch (err) {
    log(`disk check: ${(err as Error).message}`);
  }
}

// ---------------------------------------------------------------------------
// Keep awake, timer, converter

function setKeepAwake(on: boolean) {
  if (on && keepAwakeId == null && settings.features.keepAwake) keepAwakeId = powerSaveBlocker.start('prevent-display-sleep');
  if (!on && keepAwakeId != null) {
    powerSaveBlocker.stop(keepAwakeId);
    keepAwakeId = null;
  }
  push({ keepAwake: keepAwakeId != null && powerSaveBlocker.isStarted(keepAwakeId) });
}

function timerTick(now: number) {
  const { state: next, finished } = timerFns.tick(state.timer, now);
  if (next === state.timer) return;
  push({ timer: next });
  if (finished && settings.features.timer) {
    showBanner(finished === 'focus'
      ? { kind: 'timer', title: 'Focus session done', text: next.longBreak ? `Take a long break: ${next.longBreakMin} minutes.` : `Take a ${next.breakMin} minute break.` }
      : { kind: 'timer', title: 'Break is over', text: `Back to focus for ${next.focusMin} minutes.` }, 10_000);
  }
}

const convertJobs = new Map<string, { resolve: (r: { bytes?: Uint8Array; error?: string }) => void; timer: NodeJS.Timeout }>();
const MAGIC: Record<ConvertFormat, (b: Buffer) => boolean> = {
  png: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  jpeg: (b) => b[0] === 0xff && b[1] === 0xd8,
  webp: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
};
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' };

/** Converts an image with the island renderer's canvas (Chromium decodes and encodes PNG/JPEG/WebP). */
export async function convertImage(source: string, to: ConvertFormat): Promise<string> {
  if (!CONVERTIBLE.test(source)) throw new Error('Only PNG, JPG, WebP, GIF and BMP images can be converted.');
  const st = fs.statSync(source);
  if (st.size > 60 * 1024 * 1024) throw new Error('That image is too large (over 60 MB).');
  if (!island || !islandReady) throw new Error('The island is not ready.');
  const bytes = fs.readFileSync(source);
  const id = crypto.randomUUID();
  const ext = path.extname(source).slice(1).toLowerCase();
  const result = await new Promise<{ bytes?: Uint8Array; error?: string }>((resolve) => {
    const timer = setTimeout(() => {
      convertJobs.delete(id);
      resolve({ error: 'Conversion timed out.' });
    }, 30_000);
    convertJobs.set(id, { resolve, timer });
    island!.webContents.send('convert:job', { id, bytes: new Uint8Array(bytes), mime: MIME[ext] || 'image/png', to });
  });
  if (result.error || !result.bytes) throw new Error(result.error || 'Conversion failed.');
  const out = Buffer.from(result.bytes);
  if (!MAGIC[to](out)) throw new Error('The converted file did not come out right.');
  const target = convertedName(source, to === 'jpeg' ? 'jpg' : to);
  fs.writeFileSync(target, out, { flag: 'wx' });
  return target;
}

/**
 * Prints a page to PDF in a hidden window. The page is a document of the user's, so the window
 * runs no scripts, and its session (kept apart from the app's own, and only in memory) lets
 * through nothing but files from the document's folder and the page itself.
 */
async function printPdf(html: string, baseDir: string): Promise<Buffer> {
  const tmpFile = path.join(app.getPath('temp'), `helo-convert-${crypto.randomUUID()}.html`);
  fs.writeFileSync(tmpFile, html);
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, partition: `convert-${crypto.randomUUID()}` },
  });
  try {
    const ses = win.webContents.session;
    const inside = (file: string, dir: string) => {
      const rel = path.relative(dir, file);
      return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
    };
    ses.webRequest.onBeforeRequest((details, done) => {
      let ok = details.url.startsWith('data:');
      try {
        const u = new URL(details.url);
        if (u.protocol === 'file:' && !u.host) {
          const file = path.normalize(decodeURIComponent(u.pathname).replace(/^\/([A-Za-z]:)/, '$1'));
          ok = file.toLowerCase() === tmpFile.toLowerCase() || inside(file, baseDir);
        }
      } catch { /* not a URL: refused */ }
      done({ cancel: !ok });
    });
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    await Promise.race([
      win.loadFile(tmpFile),
      new Promise<never>((_r, reject) => setTimeout(() => reject(new Error('The document took too long to open.')), 30_000)),
    ]);
    return await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: { top: 0.7, bottom: 0.7, left: 0.75, right: 0.75 } });
  } finally {
    if (!win.isDestroyed()) win.destroy();
    fs.rmSync(tmpFile, { force: true });
  }
}

/** Converts a Markdown, Word, HTML or text file to HTML or PDF, beside the original. Returns the new file. */
export async function convertDocument(source: string, to: DocFormat): Promise<string> {
  if (!docTargets(source).includes(to)) throw new Error(`That file cannot be converted to ${to.toUpperCase()}.`);
  const page = await documentPage(source);
  const out = to === 'pdf' ? await printPdf(page.print, path.dirname(source)) : Buffer.from(page.save ?? '', 'utf8');
  if (to === 'pdf' && out.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('The PDF did not come out right.');
  const target = convertedName(source, to);
  fs.writeFileSync(target, out, { flag: 'wx' });
  return target;
}

// ---------------------------------------------------------------------------
// helo:// links from scripts and shortcuts (links.ts says what a link may ask for)

const linkLimiter = new LinkLimiter();

function runLink(raw: string) {
  if (!settings.links.on || license.status().state === 'expired') return;
  const link = parseLink(raw);
  if (!link) {
    log('link refused: not one of the things a link can do');
    return;
  }
  if (!linkLimiter.allow(Date.now())) return;
  const f = settings.features;
  switch (link.kind) {
    case 'banner':
      showBanner({ kind: 'info', title: link.title, text: link.text });
      break;
    case 'timer': {
      if (!f.timer) break;
      const now = Date.now();
      const t = state.timer;
      const next = link.action === 'pause' ? timerFns.pause(t, now)
        : link.action === 'reset' ? timerFns.reset(t)
          : link.action === 'skip' ? timerFns.skip(t)
            // With minutes: a focus session of that length, from the start.
            : link.minutes ? timerFns.start({ ...timerFns.reset(t), remainingMs: link.minutes * 60_000 }, now)
              : timerFns.start(t, now);
      push({ timer: next });
      break;
    }
    case 'awake':
      setKeepAwake(link.on === 'toggle' ? keepAwakeId == null : link.on);
      break;
    case 'shelf': {
      if (!f.shelf) break;
      // The path came from outside. It is shown first, and only read once the user clicks.
      const file = link.path;
      showBanner({ kind: 'info', title: 'Add to the shelf? Click to add', text: shownPath(file) }, 20_000, () => {
        if (shelf.add([file])) void loadShelfIcons();
        else showBanner({ kind: 'warn', title: 'Not added to the shelf', text: 'That file does not exist, or it is already there.' }, 4000);
      });
      break;
    }
    case 'open':
      if (!island || island.isDestroyed() || !islandReady) break;
      holdOpenUntil = Date.now() + 8000;
      island.webContents.send('island:open', link.tab);
      break;
  }
}

/** Windows starts the app with the link as an argument; the app says here that links are its to open. */
function syncLinkHandler() {
  if (!app.isPackaged || testMode) return;
  try {
    if (settings.links.on) app.setAsDefaultProtocolClient(LINK_SCHEME);
    else app.removeAsDefaultProtocolClient(LINK_SCHEME);
  } catch (err) {
    log(`link handler: ${(err as Error).message}`);
  }
}

// ---------------------------------------------------------------------------
// Finished alerts: downloads, Steam, watched apps

let downloadWatcher: DownloadWatcher | null = null;
let steamWatcher: SteamWatcher | null = null;
const finishedActions = new Map<string, () => void>();
let appWatch: { target: WatchTarget; condition: WatchCondition; startTicks: string; detector: BusyIdleDetector; timer: NodeJS.Timeout; since: number } | null = null;

function recordFinished(kind: FinishedItem['kind'], title: string, text: string, action: (() => void) | null, bannerMs = 8000) {
  const id = crypto.randomUUID();
  if (action) finishedActions.set(id, action);
  const recent = [{ id, kind, title, text, at: Date.now(), actionable: Boolean(action) }, ...state.finished.recent].slice(0, 8);
  for (const key of finishedActions.keys()) if (!recent.some((r) => r.id === key)) finishedActions.delete(key);
  push({ finished: { ...state.finished, recent } });
  showBanner({ kind, title, text }, bannerMs, action);
}

function syncFinishedWatchers() {
  const f = settings.features;
  const allowed = license.status().state !== 'expired';
  if (f.downloads && allowed) {
    if (!downloadWatcher) {
      downloadWatcher = new DownloadWatcher(app.getPath('downloads'), (file) => {
        const name = path.basename(file);
        if (settings.features.shelf && settings.finished.addToShelf && shelf.add([file])) loadShelfIcons();
        recordFinished('download', 'Download finished', name, () => shell.showItemInFolder(file));
      }, log);
    }
    downloadWatcher.start();
  } else {
    downloadWatcher?.stop();
  }
  if (f.steam && allowed) {
    if (!steamWatcher) {
      steamWatcher = new SteamWatcher((game) => {
        const appid = /^\d+$/.test(game.appid) ? game.appid : '';
        recordFinished('steam', `${game.name} is ready to play`, 'Steam finished downloading.', appid ? () => { shell.openExternal(`steam://nav/games/details/${appid}`); } : null, 10_000);
      }, log);
    }
    if (!steamWatcher.running) steamWatcher.start().then((ok) => push({ finished: { ...state.finished, steamFound: ok } }));
  } else {
    steamWatcher?.stop();
  }
  if (!f.watchApp && appWatch) cancelWatch();
  if (f.shelf && settings.shelf.screenshots && allowed) {
    if (!screenshotWatcher) {
      screenshotWatcher = new ScreenshotWatcher(path.join(app.getPath('pictures'), 'Screenshots'), (file) => {
        if (!shelf.add([file])) return;
        loadShelfIcons();
        showBanner({ kind: 'info', title: 'Screenshot added to the shelf', text: path.basename(file) }, 4000, () => shell.showItemInFolder(file));
      }, log);
    }
    // Windows creates the folder with the first screenshot, so keep trying until it exists.
    if (!screenshotWatcher.running) screenshotWatcher.start();
  } else {
    screenshotWatcher?.stop();
  }
}

let screenshotWatcher: ScreenshotWatcher | null = null;

let bluetoothBusy = false;
async function refreshBluetooth() {
  if (!settings.features.battery) {
    if (state.bluetooth.length) push({ bluetooth: [] });
    return;
  }
  if (bluetoothBusy || smokeDir) return;
  bluetoothBusy = true;
  try {
    const next = await readBluetoothBatteries();
    if (JSON.stringify(next) !== JSON.stringify(state.bluetooth)) push({ bluetooth: next });
  } finally {
    bluetoothBusy = false;
  }
}

function parseWindows(text: unknown): WatchTarget[] {
  if (typeof text !== 'string' || !text) return [];
  const own = new Set([process.pid, island?.webContents.getOSProcessId(), helper?.pid]);
  return text.split('\n').map((line) => {
    const [pid, name, ...title] = line.split('|');
    return { pid: Number(pid), name: (name || '').slice(0, 80), title: title.join('|').slice(0, 160) };
  }).filter((w) => Number.isInteger(w.pid) && w.pid > 0 && !own.has(w.pid) && w.name.toLowerCase() !== 'explorer');
}

async function treeCpu(pid: number): Promise<{ alive: boolean; cpuMs: number; startTicks: string }> {
  const r = String(await helper!.request('proc-cpu', { pid }, 5000));
  const [alive, cpu, , start] = r.split('|');
  return { alive: alive === '1', cpuMs: Number(cpu) || 0, startTicks: start || '0' };
}

async function startWatch(pid: number, condition: WatchCondition): Promise<{ ok: boolean; error?: string }> {
  if (!settings.features.watchApp) return { ok: false, error: 'Watching apps is turned off in Settings.' };
  if (!helper || helper.status !== 'running') return { ok: false, error: 'The Windows helper is not running.' };
  const windows = parseWindows(await helper.request('windows'));
  const target = windows.find((w) => w.pid === pid);
  if (!target) return { ok: false, error: 'That app is no longer open.' };
  cancelWatch();
  const first = await treeCpu(pid);
  if (!first.alive) return { ok: false, error: 'That app is no longer running.' };
  const detector = new BusyIdleDetector();
  detector.push({ t: Date.now(), cpuMs: first.cpuMs, alive: true });
  const timer = setInterval(() => void pollWatch(), 2000);
  appWatch = { target, condition, startTicks: first.startTicks, detector, timer, since: Date.now() };
  pushWatch();
  return { ok: true };
}

function pushWatch() {
  const w = appWatch;
  push({
    finished: {
      ...state.finished,
      watch: w ? { ...w.target, condition: w.condition, phase: w.detector.phase, quietMs: w.detector.quietForMs, since: w.since } : null,
    },
  });
}

let polling = false;
async function pollWatch() {
  const w = appWatch;
  if (!w || polling || !helper || helper.status !== 'running') return;
  polling = true;
  try {
    const s = await treeCpu(w.target.pid);
    if (appWatch !== w) return;
    const alive = s.alive && s.startTicks === w.startTicks; // a new process with a reused id is not ours
    const result = w.detector.push({ t: Date.now(), cpuMs: s.cpuMs, alive });
    if (result === 'closed') {
      finishWatch(`${w.target.name} closed`, w.condition === 'idle' ? 'It closed before it went quiet.' : w.target.title);
    } else if (result === 'idle' && w.condition === 'idle') {
      finishWatch(`${w.target.name} looks done`, 'It went quiet, which usually means loading finished.');
    } else pushWatch();
  } catch (err) {
    log(`watch poll: ${(err as Error).message}`);
  } finally {
    polling = false;
  }
}

function finishWatch(title: string, text: string) {
  if (appWatch) clearInterval(appWatch.timer);
  appWatch = null;
  state.finished = { ...state.finished, watch: null, doneAt: Date.now() };
  recordFinished('app', title, text, null, 10_000);
}

function cancelWatch() {
  if (!appWatch) return;
  clearInterval(appWatch.timer);
  appWatch = null;
  pushWatch();
}

// ---------------------------------------------------------------------------
// Shelf

function pushShelf() {
  push({ shelf: shelf.list(shelfIcons) });
}

async function loadShelfIcons() {
  for (const item of shelf.list()) {
    if (shelfIcons.has(item.path) || item.missing) continue;
    try {
      const icon = await app.getFileIcon(item.path, { size: 'normal' });
      shelfIcons.set(item.path, icon.isEmpty() ? null : icon.toDataURL());
    } catch {
      shelfIcons.set(item.path, null);
    }
  }
  pushShelf();
}

// ---------------------------------------------------------------------------
// IPC. Every handler checks which window sent the message.

const isIsland = (e: IpcMainEvent | IpcMainInvokeEvent) => Boolean(island && !island.isDestroyed() && e.sender === island.webContents);
const isSettings = (e: IpcMainEvent | IpcMainInvokeEvent) => Boolean(settingsWin && !settingsWin.isDestroyed() && e.sender === settingsWin.webContents);
const isOurs = (e: IpcMainEvent | IpcMainInvokeEvent) => isIsland(e) || isSettings(e);
const isFestive = (e: IpcMainEvent | IpcMainInvokeEvent) => Boolean(festiveWin && !festiveWin.isDestroyed() && e.sender === festiveWin.webContents);
const isFling = (e: IpcMainEvent | IpcMainInvokeEvent) => Boolean(flingWin && !flingWin.isDestroyed() && e.sender === flingWin.webContents);

function on(channel: string, guard: (e: IpcMainEvent) => boolean, fn: (e: IpcMainEvent, ...args: unknown[]) => void) {
  ipcMain.on(channel, (e, ...args) => {
    if (!guard(e)) return;
    try {
      fn(e, ...args);
    } catch (err) {
      log(`${channel} failed: ${(err as Error).message}`);
    }
  });
}

function handle(channel: string, guard: (e: IpcMainInvokeEvent) => boolean, fn: (e: IpcMainInvokeEvent, ...args: unknown[]) => unknown) {
  ipcMain.handle(channel, (e, ...args) => {
    if (!guard(e)) throw new Error('not allowed');
    return fn(e, ...args);
  });
}

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');

/** The browser extension ships next to the app, unpacked, so the browser can load it. */
const extensionDir = app.isPackaged ? path.join(process.resourcesPath, 'extension') : path.join(app.getAppPath(), 'extension');

const startupFolder = () => path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');

/** Startup apps for the settings page, each with its icon when Windows has one. */
async function startupApps(): Promise<StartupApp[]> {
  const entries = await listStartupApps({ folder: startupFolder() });
  return Promise.all(entries.map(async ({ iconPath, ...entry }) => {
    try {
      if (iconPath && fs.existsSync(iconPath)) return { ...entry, icon: (await app.getFileIcon(iconPath, { size: 'normal' })).toDataURL() };
    } catch { /* no icon */ }
    return entry;
  }));
}

function registerIpc() {
  on('island:ready', isIsland, () => {
    islandReady = true;
    island?.webContents.send('state', { ...state, ready: true });
    island?.showInactive();
    // The throw overlay waits hidden, so the first throw shows at once.
    if (!testMode) createFling();
    connectFling();
  });
  on('island:hover', isIsland, (_e, v) => {
    if (throwing) return; // the throw decides who has the pointer
    hoverOn = v === true;
    if (island && !island.isDestroyed() && !smokeDir) island.setIgnoreMouseEvents(!hoverOn, { forward: true });
  });
  on('island:fling', isIsland, (_e, v, direct) => {
    const m = v as { type?: unknown; x?: unknown; y?: unknown; vx?: unknown; vy?: unknown; line?: unknown; rect?: Record<string, unknown>; down?: Record<string, unknown> } | null;
    const num = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
    if (!m || !num(m.x) || !num(m.y)) return;
    if (m.type === 'start') {
      const r = m.rect, dn = m.down;
      if (!r || !dn || !num(r.x) || !num(r.y) || !num(r.width) || !num(r.height) || !num(dn.x) || !num(dn.y)) return;
      const rect = { x: r.x, y: r.y, width: Math.min(1000, Math.max(1, r.width)), height: Math.min(200, Math.max(1, r.height)) };
      startFling({ type: 'start', rect, line: m.line === true, down: { x: dn.x, y: dn.y }, x: m.x, y: m.y });
    } else if (m.type === 'move') moveFling(m.x, m.y);
    else if (m.type === 'up') releaseFling(m.x, m.y, num(m.vx) ? m.vx : 0, num(m.vy) ? m.vy : 0, direct === true);
  });
  on('fling:report', isFling, (_e, v) => {
    const m = v as { type?: unknown; edge?: unknown; x?: unknown; line?: unknown; over?: unknown } | null;
    if (!m) return;
    if (m.type === 'ready') {
      flingReady = true;
      connectFling();
      if (flingQueued) {
        sendFling(flingQueued);
        flingQueued = null;
      }
    } else if (m.type === 'shown') {
      if (throwing) {
        push({ flying: true });
        sendFestiveScene();
      }
    } else if (m.type === 'over') {
      // The pointer is on the flying ball (or the line it just became): the overlay takes it, so it can be caught.
      if (throwing && flingWin) {
        if (m.over === true) flingWin.setIgnoreMouseEvents(false);
        else flingWin.setIgnoreMouseEvents(true, { forward: true });
      }
    } else if (m.type === 'caught') {
      flingTurn++; // held again: no hurry to land
    } else if (m.type === 'thrown') {
      if (throwing) watchThrow();
    } else if (m.type === 'landed' && (m.edge === 'top' || m.edge === 'bottom') && typeof m.x === 'number' && Number.isFinite(m.x)) {
      landFling(m.edge, m.x, m.line === true);
    }
  });
  on('island:lock', isIsland, (_e, v) => {
    saveDisplay({ locked: v === true });
  });
  on('island:panel', isIsland, (_e, v) => setPanelOpen(v === true));
  on('island:size', isIsland, (_e, v) => setIslandSize(v === 'full' ? 'full' : 'compact'));
  on('decide', isIsland, (_e, msg) => {
    const m = msg as { id?: unknown; behavior?: unknown; feedback?: unknown };
    if (m && (m.behavior === 'allow' || m.behavior === 'deny' || m.behavior === 'always')) settle(str(m.id), m.behavior, undefined, str(m.feedback, MAX_TYPED));
  });
  on('answer', isIsland, (_e, msg) => {
    const m = msg as { id?: unknown; picks?: unknown; typed?: unknown };
    if (m) settle(str(m.id), 'allow', m.picks, m.typed);
  });
  on('island:typing', isIsland, (_e, v) => void setTyping(v === true));
  on('skip', isIsland, (_e, id) => {
    // "In terminal": leave the card and go to the session's window, when it is known.
    const entry = pending.get(str(id, 100));
    settle(str(id, 100), null);
    if (entry) void jumpTo(sessionKey(entry.view.agent, entry.sessionId));
  });
  on('media', isIsland, (_e, msg) => {
    const m = msg as { action?: unknown; positionMs?: unknown };
    const action = str(m?.action);
    if (!['toggle', 'next', 'previous', 'seek', 'shuffle', 'repeat'].includes(action) || !helper) return;
    let value: number | boolean | string | undefined = typeof m.positionMs === 'number' && Number.isFinite(m.positionMs) ? Math.max(0, m.positionMs) : undefined;
    // The page only says "shuffle" or "repeat"; what it changes to is worked out here.
    if (action === 'shuffle') {
      if (!state.media?.canShuffle) return;
      value = !state.media.shuffle;
    } else if (action === 'repeat') {
      if (!state.media?.canRepeat) return;
      value = nextRepeat(state.media.repeat);
    }
    helper.request('media', { action, value }).catch((err) => log(`media ${action}: ${err.message}`));
  });
  on('timer', isIsland, (_e, action) => {
    const now = Date.now();
    const t = state.timer;
    const next = action === 'start' ? timerFns.start(t, now)
      : action === 'pause' ? timerFns.pause(t, now)
        : action === 'reset' ? timerFns.reset(t)
          : action === 'skip' ? timerFns.skip(t) : t;
    push({ timer: next });
  });
  on('clip:copy', isIsland, (_e, id) => {
    const item = history?.get(str(id, 100));
    if (!item) return;
    if (item.kind === 'text') {
      clipboard.writeText(item.text).catch(() => {});
    } else {
      clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(item.png)], { type: 'image/png' }) })]).catch(() => {});
    }
    showBanner({ kind: 'info', title: 'Copied', text: item.kind === 'text' ? item.text : 'Image' }, 1500);
  });
  on('clip:remove', isIsland, (_e, id) => {
    history?.remove(str(id, 100));
    push({ clipboard: history?.list() ?? [] });
  });
  on('clip:clear', isOurs, () => {
    history?.clear();
    push({ clipboard: history?.list() ?? [] });
  });
  on('clip:pause', isOurs, (_e, v) => {
    settings = updateSettings(settings, { clipboard: { paused: v === true } });
    writeJson(userFile('settings.json'), settings);
    push({ settings });
  });
  on('calendar:join', isIsland, (_e, msg) => {
    // The page says which event; the link itself comes from the calendar data held here.
    const m = msg as { start?: unknown; title?: unknown };
    const event = state.calendar.events.find((e) => e.start === m?.start && e.title === m?.title);
    joinMeeting(event?.join);
  });
  on('clip:pin', isIsland, (_e, id) => {
    history?.togglePin(str(id, 100));
    push({ clipboard: history?.list() ?? [] });
  });
  const saveNotesSoon = debounced(() => writeJson(userFile('notes.json'), { text: state.notes }), 400);
  on('notes:save', isIsland, (_e, text) => {
    state.notes = str(text, 100_000);
    saveNotesSoon();
  });
  app.on('before-quit', () => saveNotesSoon.flush());
  on('shelf:add', isIsland, (_e, paths) => {
    if (!Array.isArray(paths)) return;
    if (shelf.add(paths.slice(0, 50))) loadShelfIcons();
  });
  on('shelf:remove', isIsland, (_e, id) => {
    shelf.remove(str(id, 100));
    pushShelf();
  });
  on('shelf:clear', isIsland, () => {
    shelf.clear();
    pushShelf();
  });
  on('shelf:open', isIsland, (_e, id) => {
    const p = shelf.pathOf(str(id, 100));
    if (p && fs.existsSync(p)) shell.showItemInFolder(p);
  });
  on('shelf:drag', isIsland, (e, id) => {
    const p = shelf.pathOf(str(id, 100));
    if (!p || !fs.existsSync(p)) return;
    const iconUrl = shelfIcons.get(p);
    const icon = iconUrl ? nativeImage.createFromDataURL(iconUrl) : trayIcon();
    e.sender.startDrag({ file: p, icon });
  });
  handle('shelf:convert', isIsland, async (_e, id, to) => {
    const p = shelf.pathOf(str(id, 100));
    if (!settings.features.converter) return { ok: false, error: 'The converter is turned off in Settings.' };
    if (!p) return { ok: false, error: 'That file is no longer on the shelf.' };
    if (to !== 'png' && to !== 'jpeg' && to !== 'webp' && to !== 'html' && to !== 'pdf') return { ok: false, error: 'Unknown format.' };
    try {
      const out = to === 'html' || to === 'pdf' ? await convertDocument(p, to) : await convertImage(p, to);
      shelf.add([out]);
      await loadShelfIcons();
      showBanner({ kind: 'done', title: 'Converted', text: path.basename(out) }, 3000);
      return { ok: true, path: out };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  });
  on('convert:done', isIsland, (_e, id, result) => {
    const job = convertJobs.get(str(id, 100));
    if (!job) return;
    convertJobs.delete(str(id, 100));
    clearTimeout(job.timer);
    const r = (result || {}) as { bytes?: unknown; error?: unknown };
    job.resolve(r.bytes instanceof Uint8Array ? { bytes: r.bytes } : { error: str(r.error) || 'Conversion failed.' });
  });
  on('keepAwake', isIsland, (_e, v) => setKeepAwake(v === true));
  on('volume:set', isIsland, (_e, v) => {
    if (typeof v === 'number' && Number.isFinite(v)) helper?.request('volume', { value: Math.round(Math.max(0, Math.min(100, v))) }).catch(() => {});
  });
  on('volume:mute', isIsland, (_e, v) => { helper?.request('mute', { value: v === true }).catch(() => {}); });
  on('mic:mute', isIsland, (_e, v) => {
    if (!settings.features.privacy || !helper) return;
    helper.request<boolean>('mic-mute', { value: v === true }, 4000)
      .then((ok) => { if (ok) push({ privacy: { ...state.privacy, micMuted: v === true } }); })
      .catch((err) => log(`mic mute: ${(err as Error).message}`));
  });
  on('call:return', isIsland, (_e, name) => returnToCall(str(name, 200)));
  on('displays:refresh', isIsland, () => { refreshDisplays(); });
  on('displays:set', isIsland, (_e, index, level) => {
    const d = state.displays.find((x) => x.index === index);
    if (!d || !d.max || typeof level !== 'number' || !Number.isFinite(level) || !helper) return;
    const pct = Math.round(Math.max(0, Math.min(100, level)));
    helper.request('ddc-set', { index: d.index, code: 0x10, value: Math.round((pct / 100) * d.max) }, 10_000)
      .then(() => push({ displays: state.displays.map((x) => (x.index === d.index ? { ...x, brightness: pct } : x)) }))
      .catch((err) => log(`ddc-set: ${err.message}`));
  });
  on('displays:contrast', isIsland, (_e, index, level) => {
    const d = state.displays.find((x) => x.index === index);
    if (!d || !d.contrastMax || typeof level !== 'number' || !Number.isFinite(level) || !helper) return;
    const pct = Math.round(Math.max(0, Math.min(100, level)));
    helper.request('ddc-set', { index: d.index, code: 0x12, value: Math.round((pct / 100) * d.contrastMax) }, 10_000)
      .then(() => push({ displays: state.displays.map((x) => (x.index === d.index ? { ...x, contrast: pct } : x)) }))
      .catch((err) => log(`ddc-set contrast: ${err.message}`));
  });
  on('displays:input', isIsland, (_e, index, value) => {
    const d = state.displays.find((x) => x.index === index);
    // Only for monitors that report their input, and only to the standard input values.
    if (!d || d.input == null || !DDC_INPUTS.some((i) => i.value === value) || !helper) return;
    helper.request('ddc-set', { index: d.index, code: 0x60, value }, 10_000)
      .then(() => setTimeout(refreshDisplays, 4000))
      .catch((err) => log(`ddc-set input: ${err.message}`));
  });
  on('banner:click', isIsland, () => {
    banners.click();
  });
  // The Winter tab. Main checks the season again: nothing from a page can start winter outside it.
  on('festive:act', isIsland, (_e, action) => {
    if (!(FESTIVE_ACTIONS as readonly unknown[]).includes(action) || !festiveActive()) return;
    festiveAct(action as FestiveAction);
  });
  on('festive:winter', isIsland, (_e, v) => {
    if (!isFestiveSeason(new Date())) return;
    const prev = settings;
    settings = updateSettings(settings, { features: { winter: v === true } });
    writeJson(userFile('settings.json'), settings);
    applySettings(prev);
  });
  on('festive:pill', isIsland, (_e, r) => {
    const m = r as { x?: unknown; y?: unknown; width?: unknown; height?: unknown } | null;
    const ok = m && [m.x, m.y, m.width, m.height].every((n) => typeof n === 'number' && Number.isFinite(n));
    pillRect = ok ? { x: m.x as number, y: m.y as number, width: m.width as number, height: m.height as number } : null;
    sendFestiveScene();
  });
  on('festive:ready', isFestive, () => {
    festiveReady = true;
    sendFestive({ type: 'snow', on: settings.festive.snow });
    sendFestive({ type: 'idle', idle: festiveIdle });
    lastFestiveScene = '';
    sendFestiveScene();
    applyFestiveRun(true);
  });
  // The island's right-click menu.
  on('island:aside', isIsland, (_e, forever) => stepAside(forever === true ? Infinity : ASIDE_MS));
  on('app:quit', isIsland, () => app.quit());
  // "Answer" or "Open" on a session in the Agents tab. Only a window remembered for that session is ever brought forward.
  on('session:jump', isIsland, (_e, key) => void jumpTo(str(key, 300)));
  handle('watch:windows', isIsland, async () => {
    if (!helper || helper.status !== 'running') return [];
    return parseWindows(await helper.request('windows'));
  });
  handle('watch:start', isIsland, (_e, pid, condition) => {
    if (typeof pid !== 'number' || (condition !== 'exit' && condition !== 'idle')) return { ok: false, error: 'Pick an app first.' };
    return startWatch(pid, condition).catch((err) => ({ ok: false, error: (err as Error).message }));
  });
  on('watch:cancel', isIsland, () => cancelWatch());
  on('finished:open', isIsland, (_e, id) => finishedActions.get(str(id, 100))?.());
  on('settings:open', isIsland, (_e, section) => openSettings(str(section, 30) || undefined));
  on('buy', isOurs, () => shell.openExternal(config.store.buyUrl));

  handle('settings:info', isSettings, () => settingsInfo());
  handle('diagnostics:copy', isSettings, () => {
    try {
      clipboard.writeText(diagnostics());
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  });
  on('diagnostics:openLog', isSettings, () => {
    if (fs.existsSync(logFile.file)) shell.showItemInFolder(logFile.file);
    else void shell.openPath(app.getPath('userData'));
  });
  on('sound:test', isSettings, () => chime(true));
  handle('settings:update', isSettings, (_e, patch) => {
    const prev = settings;
    settings = updateSettings(settings, patch);
    writeJson(userFile('settings.json'), settings);
    applySettings(prev);
    return settingsInfo();
  });
  on('web:openFolder', isSettings, () => void shell.openPath(extensionDir));
  on('web:add', isSettings, (_e, browser) => addExtension(browser === 'edge' || browser === 'chrome' ? browser : 'connect'));
  handle('startup:list', isSettings, () => startupApps());
  handle('startup:set', isSettings, async (_e, id, v) => {
    try {
      await setStartupApp(str(id, 400), v === true, { folder: startupFolder() });
      return { ok: true, apps: await startupApps() };
    } catch (err) {
      return { ok: false, error: (err as Error).message, apps: await startupApps() };
    }
  });
  handle('dictation:groqKey', isSettings, (_e, raw) => {
    const typed = typeof raw === 'string' ? raw.trim() : '';
    const key = cleanGroqKey(typed);
    if (typed && !key) return { ok: false, error: 'That does not look like a Groq key.', info: settingsInfo() };
    const error = saveGroqKey(key);
    syncHelperFeatures();
    return error ? { ok: false, error, info: settingsInfo() } : { ok: true, info: settingsInfo() };
  });
  handle('settings:startWithWindows', isSettings, (_e, v) => {
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: v === true });
    return settingsInfo();
  });
  handle('agents:connect', isSettings, (_e, agent, v) => {
    if (!(AGENT_NAMES as readonly unknown[]).includes(agent)) return { ok: false, error: 'Unknown agent.', info: settingsInfo() };
    try {
      connectAgent(agent as AgentName, v === true);
      return { ok: true, info: settingsInfo() };
    } catch (err) {
      return { ok: false, error: (err as Error).message, info: settingsInfo() };
    }
  });
  const licenseAction = (fn: (arg: unknown) => Promise<void>) => async (_e: IpcMainInvokeEvent, arg: unknown) => {
    try {
      await fn(arg);
      return { ok: true, status: license.status() };
    } catch (err) {
      return { ok: false, error: (err as Error).message, status: license.status() };
    } finally {
      push({ license: license.status() });
      refreshTray();
    }
  };
  handle('license:activate', isSettings, licenseAction((key) => license.activate(str(key, 200))));
  handle('license:deactivate', isSettings, licenseAction(() => license.deactivate()));
  handle('calendar:refresh', isSettings, async () => {
    try {
      await refreshCalendar();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: state.calendar.error || (err as Error).message };
    }
  });
}

async function refreshDisplays() {
  if (!settings.features.displays || !helper || helper.status !== 'running') return;
  try {
    const text = await helper.request<string>('ddc-list', { code: 0x10 }, 15_000);
    // Contrast (0x12) and the input in use (0x60); a monitor that does not answer just has no such control.
    const contrast = parseDdcValues(await helper.request<string>('ddc-list', { code: 0x12 }, 15_000).catch(() => ''));
    const input = parseDdcValues(await helper.request<string>('ddc-list', { code: 0x60 }, 15_000).catch(() => ''));
    push({
      displays: parseDdcList(text).map((d) => {
        const c = contrast.get(d.index);
        const hasContrast = Boolean(c && c.max > 0);
        return {
          ...d,
          contrast: hasContrast ? Math.round((c!.current / c!.max) * 100) : null,
          contrastMax: hasContrast ? c!.max : null,
          // The low byte is the input; some monitors put other data in the high bytes.
          input: input.has(d.index) ? input.get(d.index)!.current & 0xff : null,
        };
      }),
    });
  } catch (err) {
    log(`ddc-list: ${(err as Error).message}`);
  }
}

// ---------------------------------------------------------------------------
// Cursor direction for the mascot's eyes

let lastCursor = { x: 0, y: 0 };
// Which app is in front decides whether the idle island shrinks to just the face.
let foregroundApp = '';
let foregroundBusy = false;

function applyFaceOnly() {
  const next = faceOnly(settings.display.compact, foregroundApp);
  if (next !== state.faceOnly) push({ faceOnly: next });
}

/** The window in front lies under the closed island: while idle the island is a thin line. */
let windowAhead = false;
/** The window in front and its monitor, from the last poll. Null: none, or on another display. */
let front: { win: Box; monitor: Box } | null = null;

function updateWindowAhead() {
  const d = targetDisplay().bounds;
  windowAhead = front !== null && windowUnder(front.win, front.monitor, pillBox(), { left: d.x, top: d.y, right: d.x + d.width, bottom: d.y + d.height });
}

/** The helper gives monitors in Windows' pixels; Electron's own differ on a second display with scaling. */
function isOurMonitor(left: number, top: number, d: Electron.Rectangle) {
  if (left === d.x && top === d.y) return true;
  const p = screen.dipToScreenRect(null, d);
  return Math.abs(left - p.x) <= 2 && Math.abs(top - p.y) <= 2;
}

function applyTucked() {
  if (throwing) return; // decided where it lands
  const next = settings.display.tuck && windowAhead;
  if (next !== state.tucked) push({ tucked: next });
}

/** The middle of the closed island on the screen (beside a side of the screen the pill moves in to fit). */
function pillMiddle() {
  const d = targetDisplay().bounds;
  return Math.min(Math.max(islandSpot().x, d.x + 180), d.x + d.width - 180);
}

/** Where the closed island (the pill and the face) is on the screen. */
function pillBox() {
  const b = island && !island.isDestroyed() ? island.getBounds() : { x: 0, y: 0, width: 0, height: 0 };
  const mid = pillMiddle();
  const top = state.place.edge === 'top';
  return { left: mid - 180, right: mid + 180, top: top ? b.y : b.y + b.height - 36, bottom: top ? b.y + 36 : b.y + b.height };
}

/** A game or fullscreen video covers the island's screen: the island steps aside. */
let fullscreenAhead = false;

/** "Step aside": the island is off the screen until this time (Infinity: until it is shown again from the tray). */
let asideUntil = 0;
const ASIDE_MS = 60_000;

/** `ms`: how long the island stays away. 0 brings it back. */
function stepAside(ms: number) {
  asideUntil = ms ? Date.now() + ms : 0;
  if (ms && island && !island.isDestroyed()) {
    // It must not come back still holding the pointer.
    hoverOn = false;
    island.setIgnoreMouseEvents(true, { forward: true });
    island.webContents.send('island:collapse');
  }
  applyFullscreen();
  refreshTray();
}

function applyFullscreen() {
  if (!island || island.isDestroyed() || !islandReady) return;
  const aside = Date.now() < asideUntil;
  // A waiting Allow/Deny card is worth showing even over a game, and even when asked to step aside.
  const hide = pending.size === 0 && (aside || (fullscreenAhead && settings.display.hideInFullscreen && !panelOpen));
  if (hide && island.isVisible()) {
    if (!throwing) island.hide(); // it holds the pointer
  }
  else if (!hide && !island.isVisible()) {
    island.showInactive();
    // The winter overlay is always on top too: the island goes back above it.
    if (festiveWin && !festiveWin.isDestroyed()) raiseIsland();
  }
  applyFestiveRun();
}

async function pollForeground() {
  const wanted = settings.display.compact === 'browsers' || settings.display.hideInFullscreen || settings.display.tuck || Boolean(festiveWin);
  if (foregroundBusy || testMode || !helper || helper.status !== 'running' || !wanted) return;
  foregroundBusy = true;
  try {
    const [name, full, left, top, ...rect] = String(await helper.request('foreground-app', {}, 1500) || '').split('|');
    // Our own windows (the island, settings) do not count as "the app in front".
    if (name && !/^(electron|helo)$/i.test(name)) {
      foregroundApp = name;
      const d = targetDisplay().bounds;
      fullscreenAhead = full === '1' && isOurMonitor(Number(left), Number(top), d);
      // The winter overlay pauses for a fullscreen app or game even when the island is set to stay.
      festiveFullscreen = fullscreenAhead;
      // The desktop and the taskbar send no place, and nothing of theirs is under the island.
      const [wl, wt, wr, wb, ml, mt, mr, mb] = rect.map(Number);
      front = rect.length === 8 && isOurMonitor(ml, mt, d)
        ? { win: { left: wl, top: wt, right: wr, bottom: wb }, monitor: { left: ml, top: mt, right: mr, bottom: mb } }
        : null;
      updateWindowAhead();
      // Snow settles on the top edge of the window in front (when it is on the island's display).
      festiveLedge = front ? windowLedge(front.win, front.monitor, d) : null;
    }
    sendFestiveScene();
    applyFullscreen();
    applyFaceOnly();
    applyTucked();
  } catch { /* try again on the next tick */ } finally {
    foregroundBusy = false;
  }
}

function sendCursor() {
  if (!island || island.isDestroyed() || !islandReady || !settings.features.mascot || testMode) return;
  const p = screen.getCursorScreenPoint();
  const b = island.getBounds();
  const top = state.place.edge === 'top';
  const cx = pillMiddle() - (state.faceOnly ? 0 : settings.display.joined ? 120 : 130);
  const cy = top ? b.y + 16 : b.y + b.height - 16;
  const x = Math.max(-1, Math.min(1, (p.x - cx) / 400));
  const y = Math.max(-1, Math.min(1, (p.y - cy) / 300));
  if (Math.abs(x - lastCursor.x) < 0.02 && Math.abs(y - lastCursor.y) < 0.02) return;
  lastCursor = { x, y };
  island.webContents.send('cursor', lastCursor);
}

// ---------------------------------------------------------------------------
// The festive update: winter on the desktop, 1 December to 6 January only (see festive.ts)

let festiveWin: BrowserWindow | null = null;
let festiveReady = false;
/** The pill's place inside the island window, as the island's page measured it. */
let pillRect: { x: number; y: number; width: number; height: number } | null = null;
/** The top edge of the window in front, in the overlay's pixels, from the foreground poll. */
let festiveLedge: Ledge | null = null;
/** A fullscreen app or game is in front on the island's display (whatever the island itself does about it). */
let festiveFullscreen = false;
let screenLocked = false;
let asleep = false;
/** Nobody has touched the PC for a while: the overlay stops drawing until they do. */
let festiveAway = false;
const AWAY_IDLE_S = 600;
let festiveIdle = false;
let festiveShown = false;
let lastFestiveScene = '';
let lastFestiveCursor = { x: -1, y: -1 };
let plowDay = '';
let sleighAt = 0;
let festiveDisplayId = 0;

/** Winter runs only in season and while its switch is on. Checked again on every action. */
function festiveActive(): boolean {
  return !testMode && isFestiveSeason(new Date()) && settings.features.winter;
}

function sendFestive(msg: FestiveMessage) {
  if (festiveWin && !festiveWin.isDestroyed() && festiveReady) festiveWin.webContents.send('festive', msg);
}

/** Makes or removes the overlay to match the season and the switch, and tells the island. */
function syncFestive() {
  const season = !testMode && isFestiveSeason(new Date());
  const on = festiveActive();
  const next = { season, on, snow: settings.festive.snow };
  if (JSON.stringify(next) !== JSON.stringify(state.festive)) push({ festive: next });
  if (on && !festiveWin) createFestive();
  else if (!on && festiveWin) destroyFestive();
  else if (on && festiveWin && festiveDisplayId !== targetDisplay().id) placeFestive();
}

/**
 * The overlay: transparent, frameless, always on top (below the island), never focusable, out of the
 * taskbar and Alt+Tab, and click-through, so it never takes a click or the keyboard from anything.
 */
function createFestive() {
  const win = new BrowserWindow({
    ...MAC_OVERLAY,
    ...targetDisplay().bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    thickFrame: false,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // Hidden while paused, it must not keep drawing in the background either.
      backgroundThrottling: true,
    },
  });
  festiveWin = win;
  festiveReady = false;
  festiveShown = false;
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, 'floating');
  onAllSpaces(win);
  lockDown(win.webContents);
  placeFestive();
  pageUrl('festive', win);
  win.on('closed', () => {
    if (festiveWin !== win) return;
    festiveWin = null;
    festiveReady = false;
  });
  win.webContents.on('render-process-gone', () => {
    festiveReady = false;
    festiveShown = false;
    if (!win.isDestroyed()) win.webContents.reload();
  });
  // The first sleigh comes a while after the start, then every one to two hours.
  sleighAt = Date.now() + nextSleighMs(Math.random()) / 2;
}

function destroyFestive() {
  const win = festiveWin;
  festiveWin = null;
  festiveReady = false;
  festiveShown = false;
  if (win && !win.isDestroyed()) win.destroy();
}

/** Covers the island's display exactly (moved when the island goes to another display). */
function placeFestive() {
  if (!festiveWin || festiveWin.isDestroyed()) return;
  const d = targetDisplay();
  festiveDisplayId = d.id;
  festiveWin.setBounds(d.bounds);
  lastFestiveScene = '';
  sendFestiveScene();
}

/** Shows and runs the overlay, or hides and stops it: off while the screen is locked, a fullscreen app is in front or nobody is there. */
function applyFestiveRun(force = false) {
  if (!festiveWin || festiveWin.isDestroyed() || !festiveReady) return;
  const run = !screenLocked && !asleep && !festiveAway && !festiveFullscreen;
  if (run === festiveShown && !force) return;
  festiveShown = run;
  sendFestive({ type: 'run', on: run });
  if (run) {
    festiveWin.showInactive();
    festiveWin.setIgnoreMouseEvents(true);
    raiseIsland();
  } else {
    festiveWin.hide();
  }
}

/** Where snow can lie: the taskbar's edge, the island's pill and the window in front. Sent only when it changes. */
function sendFestiveScene() {
  if (!festiveWin || festiveWin.isDestroyed() || !festiveReady) return;
  const d = targetDisplay();
  let pill: { x0: number; x1: number; y: number; h: number } | null = null;
  // While it is thrown there is nothing there for snow to lie on.
  if (pillRect && !state.flying && island && !island.isDestroyed() && island.isVisible() && pillRect.width > 4) {
    const b = island.getBounds();
    const x0 = b.x + pillRect.x - d.bounds.x;
    const y = b.y + pillRect.y - d.bounds.y;
    pill = { x0: Math.round(x0), x1: Math.round(x0 + pillRect.width), y: Math.round(y), h: Math.round(pillRect.height) };
  }
  const msg: FestiveMessage = { type: 'scene', ground: groundY(d.bounds, d.workArea), island: pill, ledge: festiveLedge };
  const key = JSON.stringify(msg);
  if (key === lastFestiveScene) return;
  lastFestiveScene = key;
  sendFestive(msg);
}

/** The pointer, for wiping the frost. Only sent while the overlay runs and the pointer has moved. */
function sendFestiveCursor() {
  if (!festiveWin || !festiveReady || !festiveShown) return;
  const p = screen.getCursorScreenPoint();
  if (p.x === lastFestiveCursor.x && p.y === lastFestiveCursor.y) return;
  lastFestiveCursor = { x: p.x, y: p.y };
  const b = targetDisplay().bounds;
  sendFestive({ type: 'cursor', x: p.x - b.x, y: p.y - b.y });
}

function festiveAct(action: FestiveAction) {
  if (action === 'snow') {
    settings = updateSettings(settings, { festive: { snow: !settings.festive.snow } });
    writeJson(userFile('settings.json'), settings);
    push({ settings });
    syncFestive();
    sendFestive({ type: 'snow', on: settings.festive.snow });
    return;
  }
  sendFestive({ type: 'act', what: action });
}

/** Opens the panel on the Winter tab (a click on the "Festive update" banner). */
function openWinterTab() {
  if (!island || island.isDestroyed() || !islandReady || !state.festive.season) return;
  holdOpenUntil = Date.now() + 8000;
  island.webContents.send('island:open', 'winter');
}

/** Once a second: the season, the banner, idle frost, the evening bulldozer and the sleigh. */
function festiveTick(now: number, ticks: number) {
  if (ticks % 60 === 1) syncFestive(); // the season starts and ends at midnight
  if (!festiveActive()) return;
  const date = new Date(now);
  // It is shown once a season, so only when it can be seen.
  if (ticks >= 5 && islandReady && island?.isVisible() && !screenLocked && !throwing && shouldAnnounce(settings.festive.seenYear, date)) {
    settings = updateSettings(settings, { festive: { seenYear: seasonYear(date) } });
    writeJson(userFile('settings.json'), settings);
    push({ settings });
    showBanner({ kind: 'festive', title: 'Festive update', text: 'Tap to try!' }, 15_000, openWinterTab);
  }
  if (!festiveReady || !festiveWin) return;
  const away = powerMonitor.getSystemIdleTime() >= AWAY_IDLE_S;
  if (away !== festiveAway) {
    festiveAway = away;
    applyFestiveRun();
  }
  // The display changed size or scale (or the taskbar moved): cover it again and send the new edges.
  const d = targetDisplay();
  const wb = festiveWin.getBounds();
  if (d.id !== festiveDisplayId || Math.abs(wb.x - d.bounds.x) > 2 || Math.abs(wb.y - d.bounds.y) > 2 || Math.abs(wb.width - d.bounds.width) > 2 || Math.abs(wb.height - d.bounds.height) > 2) placeFestive();
  else sendFestiveScene();
  if (ticks % 5 === 0) {
    const idle = powerMonitor.getSystemIdleTime() >= FROST_IDLE_S;
    if (idle !== festiveIdle) {
      festiveIdle = idle;
      sendFestive({ type: 'idle', idle });
    }
  }
  const plow = eveningPlowDue(date, plowDay);
  if (plow.due && festiveShown) {
    plowDay = plow.day;
    sendFestive({ type: 'act', what: 'plow' });
  }
  if (now >= sleighAt && festiveShown) {
    sleighAt = now + nextSleighMs(Math.random());
    sendFestive({ type: 'act', what: 'sleigh' });
  }
}

// ---------------------------------------------------------------------------
// Startup

function loadBridgeInfo() {
  const file = userFile('bridge.json');
  const saved = readJson<{ port?: unknown; token?: unknown; webToken?: unknown }>(file, {});
  const newToken = () => crypto.randomBytes(24).toString('hex');
  if (Number.isInteger(saved.port) && typeof saved.token === 'string' && saved.token.length >= 32) {
    const info = { port: saved.port as number, token: saved.token, webToken: typeof saved.webToken === 'string' && saved.webToken.length >= 32 ? saved.webToken : newToken() };
    // Older installs have no secret for the browser extension yet.
    if (info.webToken !== saved.webToken) writeJson(file, info);
    return info;
  }
  const fresh = { port: config.defaultPort, token: newToken(), webToken: newToken() };
  writeJson(file, fresh);
  return fresh;
}

/**
 * Another program holds the saved port, so the bridge listens on `port` instead: saves it and
 * points the connected agents' hooks at it, so they stop posting (with the token) to that program.
 */
function usePort(port: number) {
  const old = { port: bridgeInfo.port, token: bridgeInfo.token };
  bridgeInfo = { ...bridgeInfo, port };
  writeJson(userFile('bridge.json'), bridgeInfo);
  const { moved, failed } = hooks.movePort(
    { claude: CLAUDE_SETTINGS, codex: CODEX_HOOKS, gemini: GEMINI_SETTINGS, cursor: CURSOR_HOOKS },
    old,
    { ...bridgeInfo, statusLine: settings.features.usage, map: settings.features.map },
  );
  log(`port ${old.port} is taken, now on ${port}; hooks moved: ${moved.join(', ') || 'none'}; failed: ${failed.join(', ') || 'none'}`);
  const text = failed.length
    ? `Now on ${port}. Reconnect ${failed.map((a) => AGENT_LABEL[a]).join(', ')} in Settings.`
    : moved.length ? `Now on ${port}. Restart agent sessions that are running.` : `Now on ${port}.`;
  showBanner({ kind: failed.length ? 'warn' : 'info', title: `Port ${old.port} was busy`, text }, 20_000);
}

// Starting the app again opens Settings; starting it with a link runs the link.
app.on('second-instance', (_e, argv) => {
  const link = findLink(argv);
  if (link) runLink(link);
  else {
    // Started again by hand: a hidden island comes back too.
    if (asideUntil) stepAside(0);
    openSettings();
  }
});
app.on('window-all-closed', () => { /* tray app: keep running */ });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('before-quit', () => {
  downloadWatcher?.stop();
  steamWatcher?.stop();
  if (appWatch) clearInterval(appWatch.timer);
  helper?.stop();
  if (keepAwakeId != null) powerSaveBlocker.stop(keepAwakeId);
});

/** What the uninstaller asks for: no hooks left in any agent's file, and no "start with Windows" entry. */
function disconnectAll() {
  const { removed, failed } = hooks.removeAll({ claude: CLAUDE_SETTINGS, codex: CODEX_HOOKS, gemini: GEMINI_SETTINGS, cursor: CURSOR_HOOKS });
  try {
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: false });
  } catch { /* the entry is also removed with the app */ }
  try {
    if (app.isPackaged) app.removeAsDefaultProtocolClient(LINK_SCHEME);
  } catch { /* nothing to remove */ }
  log(`disconnect-all: hooks removed from ${removed.join(', ') || 'nothing'}${failed.length ? `; could not change ${failed.join(', ')}` : ''}`);
  app.exit(failed.length ? 1 : 0);
}

app.whenReady().then(async () => {
  if (disconnectOnly) {
    disconnectAll();
    return;
  }
  if (IS_MAC) app.dock?.hide(); // it lives in the menu bar
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  const codec = clipCodec();
  license = createLicense({ file: userFile('license.json'), store: config.store, trialDays: config.trialDays, codec });
  // Run from the code (npm start / npm run dev) rather than installed: the developer's own copy never asks for a
  // key, so new features can be tried after the trial. Installed builds (app.isPackaged) are unchanged.
  if (!app.isPackaged && !smokeDir) {
    const real = license;
    license = { ...real, status: () => ({ state: 'licensed' }) };
  }
  loadSettings();
  bridgeInfo = loadBridgeInfo();
  log(`start ${app.getVersion()}${app.isPackaged ? '' : ' dev'}, Windows ${os.release()}, Electron ${process.versions.electron}`);
  if (!codec) log('clipboard history and license file are not encrypted: Windows data protection is not available');
  history = new ClipboardHistory(userFile('clipboard'), settings.clipboard.maxItems, Date.now, { codec, expireMs: settings.clipboard.expireHours * 3_600_000 });
  shelf = new Shelf(userFile('shelf.json'));
  state.settings = settings;
  state.license = license.status();
  state.clipboard = history.list();
  state.notes = readJson<{ text?: string }>(userFile('notes.json'), {}).text ?? '';
  state.timer = timerFns.configure(state.timer, settings.timer.focusMin, settings.timer.breakMin, settings.timer.longBreakMin, settings.timer.longEvery);
  state.shelf = shelf.list();
  registerIpc();

  const bridge = createBridge({ token: bridgeInfo.token, onPermission, onEvent, onStatus, webToken: bridgeInfo.webToken, onWeb, webPairCode, onWebSeen: () => { webConnected = true; } });
  let bridgePort = 0;
  try {
    bridgePort = testMode ? await bridge.listen(0) : await bridge.listenOrFallback(bridgeInfo.port);
    livePort = bridgePort;
  } catch (err) {
    bridgeError = err as Error;
    log(`bridge could not listen: ${bridgeError.message}`);
  }
  if (!testMode && bridgePort && bridgePort !== bridgeInfo.port) usePort(bridgePort);
  app.on('before-quit', () => { bridge.close(); });

  createIsland();
  const conn = connectionStates();
  Object.assign(state.agents, conn);

  if (smokeDir) {
    runSmoke({ dir: smokeDir, island: island!, push, state, openSettings, isReady: () => islandReady, convertDocument, quit: (code) => app.exit(code) });
    return;
  }

  helper = new WinHelper({ script: helperScript(), log });
  helper.on('message', onHelperMessage);
  helper.on('status', (s) => {
    log(`helper ${s}`);
    push({ helper: s });
    if (s === 'running') refreshDisplays();
    else if (state.dictation) push({ dictation: null }); // nobody is listening any more
  });
  syncHelperFeatures();

  if (selfTestOut) {
    runSelfTest({
      out: selfTestOut,
      island: island!,
      helper,
      state,
      push,
      isReady: () => islandReady,
      bridgeOpts: { port: bridgePort, token: bridgeInfo.token },
      claudeSettings: CLAUDE_SETTINGS,
      codexHooks: CODEX_HOOKS,
      geminiSettings: GEMINI_SETTINGS,
      cursorHooks: CURSOR_HOOKS,
      convertImage,
      convertDocument,
      setPanelOpen,
      captureClipboard,
      history: history!,
      setKeepAwake,
      decide: (id, behavior, picks) => settle(id, behavior, picks),
      treeCpu,
      isPanelOpen: () => panelOpen,
      openSettings,
      settingsFile: userFile('settings.json'),
      tmp: testRoot!,
      quit: (code) => {
        helper?.stop();
        setTimeout(() => app.exit(code), 500);
      },
    });
    return;
  }

  tray = new Tray(trayIcon());
  tray.on('click', () => tray?.popUpContextMenu());
  refreshTray();

  license.revalidate().then(() => {
    push({ license: license.status() });
    refreshTray();
  });

  let ticks = 0;
  setInterval(() => {
    const now = Date.now();
    ticks++;
    timerTick(now);
    calendarReminders(now);
    // The minute it stepped aside for is over.
    if (asideUntil && now >= asideUntil) stepAside(0);
    if (ticks % 30 === 0 && tracker.tick()) pushAgents();
    if (ticks % 60 === 0 && history?.prune()) push({ clipboard: history.list() });
    // Half a minute after start, then every ten minutes.
    if (ticks % 600 === 30) void checkDisk(now);
    // Two minutes after start, then once a day.
    if (ticks % 86_400 === 120) void checkForUpdate();
    void pollForeground();
    festiveTick(now, ticks);
    if (ticks % 900 === 0) refreshCalendar().catch(() => {});
    if (ticks % 300 === 0) void refreshBluetooth();
    if (ticks % 300 === 150) refreshCodexUsage();
    // The Screenshots folder appears with the first screenshot; start watching once it does.
    if (ticks % 60 === 0 && screenshotWatcher && !screenshotWatcher.running) syncFinishedWatchers();
    if (ticks % 3600 === 0) {
      push({ license: license.status() });
      refreshTray();
    }
  }, 1000);
  setInterval(() => {
    sendCursor();
    sendFestiveCursor();
  }, 66);
  // The overlay stops drawing while the screen is locked or the PC sleeps.
  powerMonitor.on('lock-screen', () => { screenLocked = true; applyFestiveRun(); });
  powerMonitor.on('unlock-screen', () => { screenLocked = false; applyFestiveRun(); });
  powerMonitor.on('suspend', () => { asleep = true; applyFestiveRun(); });
  powerMonitor.on('resume', () => { asleep = false; applyFestiveRun(); });
  applySettings(null);
  loadShelfIcons();
  // The app was started by a link: run it once the island is up.
  const startLink = findLink(process.argv.slice(1));
  if (startLink) setTimeout(() => runLink(startLink), 2000);
});
