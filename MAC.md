# Blink on a Mac

Prepared on Windows on 2026-12-22. **Nothing here has been run on a Mac yet.** It is the same Electron app; only the
Windows helper has to be written again. (A Mac app, not an iPhone app: iOS does not let an app draw over other apps.)

## Start

    git clone https://github.com/primocera/helo-win && cd helo-win/app
    npm install
    npm test && npm run typecheck
    npm run dev          # try it
    npm run dist:mac     # the .dmg, in app/dist

Then tell Claude Code on the Mac: "Read MAC.md and continue from the first open box."

## Already prepared

- The Windows helper is not started on a Mac, so the app should open without it.
- The island and both overlays are panels: over the menu bar, on every Space, never taking the focus. No Dock icon.
- Agent hooks use `curl` instead of `curl.exe`.
- A `dist:mac` build for Apple silicon and Intel.

## Expected to work without the helper

Agent cards (Claude Code, Codex, Gemini CLI, Cursor), answers, the work map, usage rings, timer, notes, shelf, converter,
calendar, throwing the line, falling snow on the ground, the license.

## Open, in this order

- [ ] Run it and fix what breaks. Look first at: the place at the top (the menu bar, and the notch on newer MacBooks), the
      click-through and hover, tests that assume Windows paths, and the tray icon's size.
- [ ] Write the Mac helper: a small Swift program that speaks the same JSON lines as `resources/winhelper.ps1`
      (`{"id","cmd",...}` in; `{"type":"reply","id","ok","result"}` and events out; `{"type":"ready"}` first). Start it from
      `WinHelper` through its `command` and `args` options, and let `syncHelperFeatures` start it on a Mac. Useful order:
  - [ ] `foreground-app`: the window in front and its place (the line, snow on windows, fullscreen). Needs a permission.
  - [ ] `foreground-window`, `foreground-info`, `activate`: giving the keyboard back, click a banner to go to its window.
  - [ ] `clipboard` events (`excluded` when a password manager marks a copy as private).
  - [ ] `volume`, `mute`, `mic-mute`, `power`.
  - [ ] `media`: Apple restricts what other apps may read about the song playing; check what is possible first.
  - [ ] `privacy`, `brightness`, `ddc-*`, dictation.
- [ ] Hide what a Mac cannot do (startup apps, Windows notifications, Steam through the registry), and change the texts that
      say "Windows" or "PC".
- [ ] Apple Developer Program (paid yearly) to sign and notarize the .dmg. Without it macOS warns people off.
- [ ] Polar: add the .dmg to the same product. A key then works on both.
- [ ] Site: "Coming soon for Mac" becomes a download.
