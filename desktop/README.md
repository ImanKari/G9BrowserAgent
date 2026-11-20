# G9BrowserAgent desktop

The G9BrowserAgent v2 desktop app: a tray icon, a window to watch and steer what the agents do, the first-run
setup, the installer and the updater. It is **the shell, never an engine** (D4 and R5, .agents/skills/g9-browser-agent/references/decisions.md §2): Electron's
Chromium only ever shows this app's own screens. Pages under test run in real Edge, Chrome or Chrome
for Testing that the daemon (`g9d`) launches; the Watch view shows their screencast frames on a
`<canvas>` and draws the cursor from the pointer track. Nothing you click there reaches the page.

The app talks to the daemon exactly like an agent does, over one WebSocket
(`ws://127.0.0.1:${G9_PORT:-8765}/g9`, role `ui`, [DAEMON_PROTOCOL.md](../docs/DAEMON_PROTOCOL.md)).
If nothing listens it starts the daemon (packaged: the app's own executable with
`ELECTRON_RUN_AS_NODE=1` runs `resources/daemon/g9d.mjs` — on a Linux AppImage through the stable
bootstrap `G9_HOME/bin/g9-run.mjs`, see `lib/runtime.mjs`; development: `node ../daemon/g9d.mjs`), detached, so the daemon keeps
serving agents after the window closes. If the port is held by something else, such as the v1
bridge, the app names it and leaves it alone.

## Run it

```powershell
cd desktop
npm ci             # electron, electron-builder, electron-updater: the only npm dependencies in G9BrowserAgent
npm start          # the app (scripts/start.mjs clears ELECTRON_RUN_AS_NODE first, see below)
npm test           # every test/*.test.mjs, plain node, no window, no browser, never port 8765
npm run test:daemon  # the live contract: this repo's real g9d on a temp G9_HOME and a port in 18000-18999
npm run test:packaged  # after build:win: dist/win-unpacked driven as a QA machine would (no Node needed; Windows)
npm run test:render  # the real window, off-screen: every view as PNGs in dark and light, for a person to look at
```

Latest recorded state (the dates and versions say which run):
- `npm test`: 14 of 14 files, 181 PASS lines (3.0.1, 2026-09-25; 176 on 2026-09-22);
- `test:daemon`: 15 of 15 (2.0.1, 2026-09-23);
- `test:packaged`: 7 of 7 (3.0.0, 2026-09-25, the build of `G9-Setup-3.0.0.exe`);
- `test:render`: 4 scenarios (empty and populated, dark and light), no problems reported, and no
  window ever on screen or in the foreground (2.0.1, 2026-09-23).

`setup/unittest.mjs` runs `npm test` as its `desktop` suite, and skips it with a message when
`desktop/node_modules` is missing.

`npm test` includes `test/views.test.mjs`: `renderer/app.js` boots on the real `index.html` in a small
fake DOM (`test/fake-dom.mjs`) and every view is clicked through against the daemon's shapes, without
a window. `test:daemon` (`test/daemon-contract.mjs`) starts `daemon/g9d.mjs` itself and drives it with
the app's own client, normalizers and wizard: handshake, settings round-trip, halt/resume events,
schedule add/list/remove, versions/profiles, `extension.install`, `--smoke` under node and under
Electron, restart-when-idle through the app's launcher, and shutdown. It never launches a browser.
`test:packaged` (`test/packaged.mjs`) checks the build itself: `G9BrowserAgent.exe --smoke --launch` starts the
daemon from `resources/` as `G9BrowserAgent.exe` + `ELECTRON_RUN_AS_NODE=1`, the exact MCP entry the wizard writes
for that build answers `initialize`, `tools/list` and `browser_status`, the runner runs under `G9BrowserAgent.exe`,
and `shutdown` frees the port. It removes every directory holding `node.exe` from the PATH it gives the
build, and checks that with nothing listening the packaged shim starts the packaged daemon itself.
`test:render` (`test/render-check.mjs`) runs `main.mjs --check-render` against the real g9d, once on an
empty home and once with a headless engine, flows, runs and a schedule, in both schemes. A poller fails
the run if the window ever reaches the screen or takes the focus. `--out <dir>` keeps the pictures.

`ELECTRON_RUN_AS_NODE=1` is exported by some shells (the VS Code terminal and several agent hosts).
Electron then runs as plain Node and cannot open a window: `npx electron --version` prints Node's
version (v24.x) instead of Electron's (v44.x). `npm start` and `npm run smoke` remove it.

Flags of `main.mjs`:

| flag | what it does |
|---|---|
| `--smoke` | No windows: connect to the daemon at `G9_PORT`, do hello and `admin settings.get`, print one line of JSON, exit 0 or 1. Works under Electron (`npm run smoke`) and plain Node (`node main.mjs --smoke`). It never starts a daemon and never touches a foreign listener. |
| `--smoke --launch` | The same, but start the daemon first when nothing listens. |
| `--hidden` | Start in the tray without opening the window (once setup is complete). |
| `--check-render <dir>` | Diagnostic: an off-screen, transparent, unfocusable window opens every view in turn, collects console errors and writes `<dir>/<view>.png`. Prints JSON, exits. `G9_CHECK_THEME=light\|dark` forces a scheme. |

## What is in the window

| view | what it shows, what it does |
|---|---|
| Agents | Connected agents, the tabs each one owns, Halt/Resume per agent, the live activity log. |
| Engines | Running engines (the extension in your browser and the browsers the daemon launched), with contexts and tabs; a launch form (browser, headless, profile, human input, stealth, locale, time zone, proxy) that starts at the daemon's defaults; Stop for launched engines (asks first); Reload for the extension, or Update and reload when the daemon reports it runs another version; the browsers installed here and the pinned Chrome for Testing with an Install button; profiles with "Warm (open headed)" to sign in once. |
| Watch | Pick a tab, see it live: JPEG frames scaled to fit, a cursor sprite interpolated between pointer samples, a ring on each press. View only. Watching pauses while the window is hidden or minimized. When the daemon could not start the stream (the tab closed or navigated during the start, or an unwatch overtook it), the view says "That tab is not being watched" with the daemon's reason (or, when it gives none, asks you to pick the tab again) instead of waiting for a first frame (2.0.2). (3.2) When an agent calls `browser_tabs action:"watch"`, the view opens on that tab by itself (the daemon's `watchRequest`). The extension has a live view of its own (the side panel's Live view), for machines without this app. |
| Runs | Every run the daemon recorded (replays, calibrations, scheduled suites, watch sessions): verdict, steps (a scheduled run lists each flow of the runner's report, with Open report for its `report.html`, opened by Windows in your default browser), surprises, and a replay of the frames with the cursor. Export video records that replay into `runs/<runId>/video.webm`. |
| Approvals | Flows whose last run has surprises, with what differed. Approve calls `browser_recording action:"approve"` with `by` = your sign-in user name, supplied by the main process. Nothing approves on its own; every approval asks once more. |
| Schedule | Suites the daemon runs by itself: daily at a time or every N minutes, with engine options. Every option the form shows becomes an explicit runner flag, so a later change of the defaults never changes a scheduled suite — except a browser left at "auto", which passes no `--browser` and so follows the daemon's `defaultBrowser`. Run now, Remove (addressed by `entryId`). The last result is the suite's worst verdict. In an installed app, a warning appears while there is an entry and G9BrowserAgent does not start at sign-in, because after a restart nothing else starts the daemon. |
| Settings | The daemon's settings (`settings.get` / `settings.set`), the raw JSON for everything else, the updater, the daemon connection, "Start G9BrowserAgent when I sign in" (installed builds: a login item with `--hidden`; (3.5) **on by default**, see [In the tray](#in-the-tray)), and this app's folders. **Shut down daemon** stops it and the app does not start it again by itself: **Reconnect** brings it back (an agent's next call also starts it). |
| Setup | The first-run wizard, runnable again at any time. |

Human input (Settings, the launch form, the schedule form) takes a level (`off`, `human`, `stealth`)
or the name of a calibrated profile (docs/HUMANIZE.md, Calibration; e.g. `team-qa`); a stored name is shown and kept.

The Agents view's activity log shows each call once: the daemon's record, with the agent's name and
what it did. An engine's own copy of an agent's call is dropped; a person's own action in the side
panel (which only the engine knows about) is kept.

The top bar always shows the connection and the **Stop all** control. When the agents are
stopped the bar turns red, with **Resume**. The same two actions are in the tray menu.
The version of the app is in the window title, the tray tooltip and the badge next to the name.

## In the tray

G9BrowserAgent is a tray app (the notification area on Windows, the menu bar on macOS, the system
tray on Linux): the daemon connection, schedules and the updater live while it runs, window or not.

- **Closing the window** keeps it running in the tray. (3.5) The first time, one notification says
  where it went; **Quit G9BrowserAgent** is in the tray menu.
- **Start at sign-in** (3.5) is **on by default** for an installed app: the first start of 3.5 —
  a fresh install, or the first start after an update — turns it on once and records that it did.
  Switching it off (Settings, or the tray menu's **Start at sign-in** checkbox) is the person's
  choice, and no later start turns it back on. A development build never registers itself.
  Started at sign-in, G9BrowserAgent opens no window (`--hidden`; macOS's own login flag).
- **The icon** is the same design as the extension's: "Human Wave", the curved path a person's
  pointer takes, in white on an ocean-blue tile. The tray recolours the tile by state: blue
  (connected), red (agents stopped), slate (daemon offline), amber (the port is held by something else). On macOS
  the menu-bar image is a monochrome template, so the system draws it for a light or dark bar;
  stopped and port-taken keep their colour there.

## Setup (the wizard)

Everything the wizard does is written to `G9_HOME/logs/install.log`.

1. **Browsers.** Edge and Chrome found on this machine (from the daemon's `engines.versions`, or the
   app's own probe when the daemon is down) and the pinned Chrome for Testing, with Install. Once CfT
   is installed, `browser:"auto"` picks it over Edge and Chrome. Windows Firewall may then ask once
   about the new `chrome.exe`; either answer is fine, because G9BrowserAgent uses a pipe, not a port
   (`docs/INSTALL.md`).
2. **Automation profile.** Lists profiles; "Open the automation profile" asks the daemon to open it
   headed (`profiles.warm`) so you can sign in once. Unattended runs then start signed in.
3. **Background policies** (Windows only; on macOS and Linux the step reports that there is nothing
   to set, and Apply/Undo refuse). Per-user browser policies that keep a covered or locked window drawing:
   `WindowOcclusionEnabled=0`, `HighEfficiencyModeEnabled=0`, `IntensiveWakeUpThrottlingEnabled=0`,
   `BackgroundTabFreezingEnabled=0`, `DeveloperToolsAvailability=1`, under
   `HKCU\Software\Policies\Microsoft\Edge` and `HKCU\Software\Policies\Google\Chrome`. Never HKLM.
   The current values are recorded in `G9_HOME/logs/policies.json` before anything changes, and
   **Undo** puts back exactly what was there (a value that did not exist is deleted again).
   On a default Windows install `HKCU\Software\Policies` is read-only for the user (only
   Administrators may write it — checked on the owner's machine), so Apply may ask for one
   administrator approval; the result is then verified by reading the values back as you. The
   approval is offered whenever Windows refused a write, whatever language `reg.exe` answered in
   (its messages are localized). The elevated step is one `.cmd` batch in which every argument is
   quoted and `%` doubled, so no value can act as a command in the elevated shell.
   Chromium's policy list says Chrome reads `BackgroundTabFreezingEnabled` only from version 155; an
   unknown name is ignored and shows as unknown on `chrome://policy` / `edge://policy`.
   Microsoft's Edge policy reference (read 2026-09-22) documents `WindowOcclusionEnabled`,
   `IntensiveWakeUpThrottlingEnabled` and `DeveloperToolsAvailability`, but has no
   `HighEfficiencyModeEnabled` or `BackgroundTabFreezingEnabled`. Which names Edge 153 honours was
   **not verified**: the policies were never applied on the owner's machine, and apply/undo were
   tested with a fake `reg` runner. The table in `docs/INSTALL.md` has the details.
4. **AI clients.** Claude Code (`~/.claude.json`, `mcpServers`), Cursor (`~/.cursor/mcp.json`),
   VS Code (`<config>/Code/User/mcp.json`, `servers`) and Claude Desktop
   (`<config>/Claude/claude_desktop_config.json`), where `<config>` is `%APPDATA%`,
   `~/Library/Application Support` or `$XDG_CONFIG_HOME` (`~/.config`). The entry is `g9browseragent`: the
   app's executable with `ELECTRON_RUN_AS_NODE=1` and `resources/mcp/shim.mjs` when installed (a Linux
   AppImage: the `.AppImage` file, `G9_HOME/bin/g9-run.mjs`, `mcp/shim.mjs`, `--no-sandbox`),
   `node <repo>/mcp/shim.mjs` in development. On macOS the step refuses while the app runs from a disk
   image or a translocated copy, because that path is gone at the next start. The file is backed up (`<file>.g9-backup-<time>`) before any write; everything
   else in it is kept; a *different* existing `g9browseragent` entry (for example v1's
   `bridge/src/server.js`) is shown as a diff and replaced only when you confirm; a file with
   comments asks before they are dropped; a file that does not parse is never written. **Remove**
   takes the `g9browseragent` entry out again, after the same backup. Registration was tested on
   temporary files only.
5. **Extension.** The daemon copies the bundled extension to `G9_HOME/extension` (`extension.install`),
   the path goes on the clipboard, and the button opens `edge://extensions` or `chrome://extensions` by
   starting the browser's executable with that page (Windows: the registry's App Paths; macOS:
   `/Applications` and `~/Applications`; Linux: the usual `/usr/bin` and `/opt` names). Then the three
   clicks: Developer mode, Load unpacked, paste the path (the wording follows the system's folder
   picker). The folder never moves, because the browser knows the extension by its folder.

## Packages and updates

```bash
npm run build:win     # on Windows → dist/G9BrowserAgent-Setup-<version>.exe (+ .blockmap) and latest.yml
npm run build:mac     # on macOS   → dist/G9BrowserAgent-<version>-mac-{arm64,x64}.{dmg,zip} and latest-mac.yml
npm run build:linux   # on Linux   → dist/G9BrowserAgent-x86_64.AppImage, dist/G9BrowserAgent_<version>_amd64.deb and latest-linux.yml
npm run verify:artifacts   # every file latest*.yml lists: present, its size, its SHA-512
```

`scripts/build.mjs` builds only for the system it runs on (electron-builder cannot build a DMG off
macOS, and the release pipeline builds each on its own machine). It refuses to run when one of the
bundled folders is missing or when the four version files disagree (ARCHITECTURE_V2 §2), makes the
icons, builds, and then checks every `app.asar` it produced: each production dependency in
`package-lock.json` must be inside it (an older build once shipped `electron-updater` without
`fs-extra`). `--as-version <v> --out <dir>` builds the same source under another version into
another folder: the "older build" the update test installs first.

* **Windows:** NSIS, assisted, **per user**, no administrator rights, fixed folder
  (`%LOCALAPPDATA%\Programs\G9BrowserAgent`). `electron-builder.yml`: `perMachine: false`, `allowElevation: false`,
  `allowToChangeInstallationDirectory: false`, `requestedExecutionLevel: asInvoker`;
  `build/installer.nsh` forces the per-user mode. The uninstaller removes the program folder only:
  `G9_HOME` is outside it, and `deleteAppDataOnUninstall: false` keeps `%APPDATA%\G9BrowserAgent`.
* **macOS:** a DMG to install from and a ZIP for the updater, for `arm64` and `x64`. Signed ad hoc
  only (`identity: '-'`, hardened runtime off): not notarized, so Gatekeeper asks on the first start.
  `CSC_IDENTITY_AUTO_DISCOVERY=false` keeps a build machine's own certificates out of it.
* **Linux:** an AppImage named without a version, `G9BrowserAgent-x86_64.AppImage`, because electron-updater
  replaces an AppImage in place only when its name carries no version (otherwise it writes a new
  versioned file and deletes the old one, and every MCP entry naming the old file breaks); and a .deb
  (`/opt/G9BrowserAgent`, command `g9browseragent`, package `g9browseragent`, which replaces the pre-3.2.1 `g9-desktop`).
* `resources/` carries `extension/`, `engine/`, `daemon/`, `mcp/`, `runner/`, `lib/` and the root
  `package.json`, so a QA machine needs no Node, no git and no npm.
* **Code signing:** none. Windows SmartScreen and macOS Gatekeeper ask once; see
  `docs/INSTALL.md`.

**Updates** (`lib/updater.mjs`, electron-updater; the full description is in `docs/INSTALL.md`,
"Updates and update hosting"):

* **Source** — the daemon setting `updateMode`, mirrored in this app's `desktop.json`: `official`
  (the default: the `github` provider on `ImanKari/G9BrowserAgent`, nothing to configure), `custom`
  (`updateUrl`, an `https://` folder; `http://` only on the loopback address, for a test feed) or
  `off`. The app updates only from its own copy: a different custom URL that arrives through the
  daemon's settings (any local client can write them) is used only after a dialog naming the new
  host. `updateChannel` `beta` also takes prereleases.
* **Install mode** (`installMode`) — `auto` on Windows and a Linux AppImage: it checks on start and
  every 6 hours, downloads by itself (SHA-512 checked), then asks: install now, install when you quit
  G9BrowserAgent, not now, or skip this version (a skipped version is never downloaded again). `self`
  on macOS (3.6, `lib/mac-update.mjs`): Squirrel.Mac installs only into a Developer-ID-signed app, so
  the app downloads the release's zip for its architecture itself, checks its SHA-512 against
  `latest-mac.yml`, unpacks it, and after it quits a small script swaps the app bundle — moved into
  place, since macOS refuses writes into an installed app's place (3.6.1, measured on macOS 26); the old
  one is put back if that fails — and starts the new version — the same four choices as `auto`. `manual`
  only for a Mac that cannot write its own bundle (opened from Downloads, or installed by another user:
  move it to Applications) and a .deb (needs root): the same check, no download, a notification once
  per version, and **Open the release page**.
* **Force install** (3.6) — **Settings → Updates → Force install**, the "install anyway?" question
  after **Install now** finds the daemon busy, and **Force install and quit** when quitting: after a
  confirmation naming what stops, it installs without waiting. Every install, forced or not, first
  writes `G9_HOME/updating.json` (so no AI client's MCP server starts the daemon from the files being
  replaced), shuts the daemon down (its launched browsers close, open runs end as interrupted), and
  stops every other process running this program — the agents' MCP servers, which held the program
  open and made every install fail while an agent was connected (`lib/install-stop.mjs`). The AI
  client starts its G9BrowserAgent server again (or reconnect it there), and its next call reaches
  the new version; the extension is refreshed as after any update.
* **Never mid-run** — installing restarts the daemon, so it waits until the daemon reports no run in
  progress and no launched browser; a busy daemon defers it (re-checked every minute), and quitting
  while busy leaves it for the next quit. `autoInstallOnAppQuit` is off, because the installer closes
  every G9BrowserAgent process it finds.
* **After an update** the app refreshes `G9_HOME/extension` (`extension.install`), the extension
  reloads once idle, and an older daemon is restarted once it is idle. A daemon that sees an older
  extension connect while `G9_HOME/extension` already holds the new version asks it to reload, once.
* **Known gap:** MCP shims run as the app's executable, and connected agents do not count as busy.
  The installer may close them mid-session, so quit the AI clients before installing an update.

**The update, end to end** (`test/update-e2e.mjs`) — real packages, no fakes: it installs an older
build (Windows: the NSIS installer silently into a temporary folder; Linux: the AppImage under its
published name; macOS: the app from the ZIP), gives it a temporary `G9_HOME` and a random port,
serves the new packages from a local feed that can corrupt or cut off a download, and drives the
running app through its own window over the DevTools protocol:

```bash
node desktop/test/update-e2e.mjs --old <dir of the older build> --new desktop/dist [--browser chrome] [--only corrupt,skip] [--report out.json]
node desktop/test/update-e2e.mjs --old <dir of an older build> --new <dir> --feed official   # against the published GitHub release
```

Scenarios: `corrupt` (a wrong SHA-512 is refused, nothing installed), `interrupted` (a download cut
off again and again still completes), `skip`, `busy` (a launched browser defers the install),
`install` (install when I quit, the new version starts, a new daemon, `G9_HOME/extension` refreshed,
the extension reloads, no version mismatch), `reload-busy` (the reload waits for a call in flight),
`manual` (macOS: the notice, nothing downloaded), and with `--feed official`, `official` (a fresh
install with no update settings finds, downloads and installs the published release). The release
pipeline runs it on Windows, macOS and Ubuntu for every build; everything it started is stopped
and uninstalled at the end.

## Files

| file | written by | what |
|---|---|---|
| `G9_HOME/desktop.json` | this app | window size, last view, wizard progress, the version that last ran, the update source (mode, URL, channel) this app updates from |
| `G9_HOME/logs/install.log` | this app | every setup action and its outcome |
| `G9_HOME/logs/desktop.log` | this app | connection, daemon starts, updates |
| `G9_HOME/logs/policies.json` | this app | the previous registry values, for Undo |
| `G9_HOME/runs/<runId>/video.webm` | this app | Export video |

## Code

```
main.mjs            Electron main: lock, tray, window, g9app:// protocol, IPC allowlist, state, flags
preload.cjs         window.g9 = { invoke(op, args), on(topic, fn) } — nothing else reaches the page
renderer/           index.html (CSP), styles.css, app.js (shell), ui.js, views/*.js, lib/*.js (pure:
                    track, runs, schedule, engines, settings-form, activity, format, dom)
lib/ws.mjs          RFC 6455 client (no Origin header; 64 MiB frames) + a server half for tests
lib/daemon-client.mjs   hello/welcome, call/admin with timeouts, events, keep-alive, backoff states
lib/daemon-launch.mjs   start g9d when absent, name a foreign listener, restart only when idle
lib/policies.mjs    HKCU policy apply/undo with a record, elevation batch, read-back verification
lib/mcp-register.mjs    client detection, entry, plan/diff, backup, atomic write, verify
lib/extension-install.mjs, lib/wizard.mjs, lib/updater.mjs, lib/settings.mjs, lib/paths.mjs,
lib/runs-store.mjs (frames and cursor track from disk), lib/icon.mjs (THE icon, drawn in code: the app,
                    installer and tray here, and the extension's PNGs via setup/make-icons.mjs)
scripts/            start.mjs, build.mjs (win/mac/linux), verify-artifacts.mjs (latest*.yml and app.asar checks),
                    make-icons.mjs
test/               *.test.mjs + run.mjs; fake-daemon.mjs is a fake g9d, fake-dom.mjs a fake DOM for the
                    views; daemon-contract.mjs is the live check against the real g9d (npm run test:daemon);
                    packaged.mjs checks dist/win-unpacked (npm run test:packaged); render-check.mjs drives
                    the real window off-screen (npm run test:render); update-e2e.mjs installs and updates
                    real packages
```

Security shape: `contextIsolation`, `sandbox`, no Node in the page, a Content-Security-Policy that
allows only the app's own files (`connect-src 'none'`), every permission request denied, no
`<webview>`, no new windows, navigation pinned to `g9app://app/`. The page can call a fixed list of
admin ops and tool actions — the reads, plus `browser_engine` `launch`, `stop` and `context` for the
Engines view; approval goes through main, which adds `by` itself.
