// The only bridge between the pages and the main process. It exposes a small,
// typed API (window.helo); pages never get ipcRenderer or Node access.
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type { FlingMessage, HeloApi } from '../shared/types';

function listen<T>(channel: string, fn: (value: T) => void): () => void {
  const handler = (_e: IpcRendererEvent, value: T) => fn(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

// A direct line between the island page and the fling overlay (main hands each of them one end): while the line is
// pulled and thrown, the pointer's moves and the release go straight from one page to the other, not through the
// main process, which can be busy for tens of milliseconds.
let flingPort: IpcRendererEvent['ports'][number] | null = null;
const flingFns = new Set<(msg: FlingMessage) => void>();
ipcRenderer.on('fling:port', (e) => {
  flingPort?.close();
  flingPort = e.ports[0] ?? null;
  if (flingPort) flingPort.onmessage = (ev: { data: unknown }) => flingFns.forEach((fn) => fn(ev.data as FlingMessage));
});

const api: HeloApi = {
  onState: (fn) => listen('state', fn),
  onSmoke: (fn) => listen('smoke', fn),
  onCursor: (fn) => listen('cursor', fn),
  onCollapse: (fn) => listen('island:collapse', () => fn()),
  onSound: (fn) => listen('sound', fn),
  onOpenTab: (fn) => listen('island:open', fn),
  onConvertJob: (fn) => listen('convert:job', fn),
  ready: () => ipcRenderer.send('island:ready'),
  hover: (on) => ipcRenderer.send('island:hover', Boolean(on)),
  fling: (msg) => {
    const direct = Boolean(flingPort) && msg.type !== 'start';
    if (direct) flingPort!.postMessage(msg);
    // Main starts the throw, and hears of the release too (it only forwards what did not go direct).
    if (msg.type !== 'move' || !direct) ipcRenderer.send('island:fling', msg, direct);
  },
  setLocked: (on) => ipcRenderer.send('island:lock', Boolean(on)),
  panel: (open) => ipcRenderer.send('island:panel', Boolean(open)),
  size: (size) => ipcRenderer.send('island:size', size === 'full' ? 'full' : 'compact'),
  decide: (id, behavior, feedback) => ipcRenderer.send('decide', { id: String(id), behavior, feedback: typeof feedback === 'string' ? feedback : undefined }),
  answer: (id, picks, typed) => ipcRenderer.send('answer', { id: String(id), picks, typed }),
  typing: (on) => ipcRenderer.send('island:typing', Boolean(on)),
  skip: (id) => ipcRenderer.send('skip', String(id)),
  media: (action, positionMs) => ipcRenderer.send('media', { action, positionMs }),
  timer: (action) => ipcRenderer.send('timer', action),
  clipCopy: (id) => ipcRenderer.send('clip:copy', String(id)),
  clipRemove: (id) => ipcRenderer.send('clip:remove', String(id)),
  clipClear: () => ipcRenderer.send('clip:clear'),
  clipPin: (id) => ipcRenderer.send('clip:pin', String(id)),
  clipPause: (on) => ipcRenderer.send('clip:pause', Boolean(on)),
  joinEvent: (start, title) => ipcRenderer.send('calendar:join', { start: Number(start), title: String(title) }),
  saveNotes: (text) => ipcRenderer.send('notes:save', String(text)),
  // Dropped File objects only carry their real path through webUtils, in the preload.
  shelfAdd: (files) => ipcRenderer.send('shelf:add', Array.from(files, (f) => webUtils.getPathForFile(f)).filter(Boolean)),
  shelfRemove: (id) => ipcRenderer.send('shelf:remove', String(id)),
  shelfClear: () => ipcRenderer.send('shelf:clear'),
  shelfOpen: (id) => ipcRenderer.send('shelf:open', String(id)),
  shelfDrag: (id) => ipcRenderer.send('shelf:drag', String(id)),
  shelfConvert: (id, to) => ipcRenderer.invoke('shelf:convert', String(id), to),
  convertDone: (id, result) => ipcRenderer.send('convert:done', String(id), result),
  setKeepAwake: (on) => ipcRenderer.send('keepAwake', Boolean(on)),
  setVolume: (level) => ipcRenderer.send('volume:set', Number(level)),
  setMute: (on) => ipcRenderer.send('volume:mute', Boolean(on)),
  setMicMute: (on) => ipcRenderer.send('mic:mute', Boolean(on)),
  callReturn: (name) => ipcRenderer.send('call:return', String(name)),
  setDisplayBrightness: (index, level) => ipcRenderer.send('displays:set', Number(index), Number(level)),
  setDisplayContrast: (index, level) => ipcRenderer.send('displays:contrast', Number(index), Number(level)),
  setDisplayInput: (index, input) => ipcRenderer.send('displays:input', Number(index), Number(input)),
  refreshDisplays: () => ipcRenderer.send('displays:refresh'),
  bannerClick: () => ipcRenderer.send('banner:click'),
  festive: (action) => ipcRenderer.send('festive:act', String(action)),
  setWinter: (on) => ipcRenderer.send('festive:winter', Boolean(on)),
  festivePill: (rect) => ipcRenderer.send('festive:pill', rect ? { x: Number(rect.x), y: Number(rect.y), width: Number(rect.width), height: Number(rect.height) } : null),
  onFestive: (fn) => listen('festive', fn),
  festiveReady: () => ipcRenderer.send('festive:ready'),
  onFling: (fn) => {
    const off = listen('fling', fn);
    flingFns.add(fn);
    return () => {
      off();
      flingFns.delete(fn);
    };
  },
  flingReport: (msg) => ipcRenderer.send('fling:report', msg),
  stepAside: (forever) => ipcRenderer.send('island:aside', Boolean(forever)),
  quit: () => ipcRenderer.send('app:quit'),
  sessionJump: (key) => ipcRenderer.send('session:jump', String(key)),
  listWindows: () => ipcRenderer.invoke('watch:windows'),
  startWatch: (pid, condition) => ipcRenderer.invoke('watch:start', Number(pid), condition),
  cancelWatch: () => ipcRenderer.send('watch:cancel'),
  openFinished: (id) => ipcRenderer.send('finished:open', String(id)),
  openSettings: (section) => ipcRenderer.send('settings:open', section ? String(section) : undefined),
  onSettingsSection: (fn) => listen('settings:section', fn),
  settingsInfo: () => ipcRenderer.invoke('settings:info'),
  copyDiagnostics: () => ipcRenderer.invoke('diagnostics:copy'),
  openLogFolder: () => ipcRenderer.send('diagnostics:openLog'),
  testSound: () => ipcRenderer.send('sound:test'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  setGroqKey: (key) => ipcRenderer.invoke('dictation:groqKey', String(key)),
  setStartWithWindows: (on) => ipcRenderer.invoke('settings:startWithWindows', Boolean(on)),
  connectAgent: (agent, on) => ipcRenderer.invoke('agents:connect', agent, Boolean(on)),
  activateLicense: (key) => ipcRenderer.invoke('license:activate', String(key)),
  deactivateLicense: () => ipcRenderer.invoke('license:deactivate'),
  buy: () => ipcRenderer.send('buy'),
  refreshCalendar: () => ipcRenderer.invoke('calendar:refresh'),
  listStartupApps: () => ipcRenderer.invoke('startup:list'),
  openExtensionFolder: () => ipcRenderer.send('web:openFolder'),
  addExtension: (browser) => ipcRenderer.send('web:add', browser === 'chrome' || browser === 'edge' ? browser : 'connect'),
  setStartupApp: (id, enabled) => ipcRenderer.invoke('startup:set', String(id), Boolean(enabled)),
};

contextBridge.exposeInMainWorld('helo', api);
