# Components: the desktop shell and the side panel

## Contents
- 6.9 `desktop/` — the Electron shell
- 6.10 `extension/panel/` — the side panel (v3)

## 6.9 `desktop/` — the Electron shell

`main.mjs` (single-instance lock, tray, one `ui` connection to g9d, starting the daemon detached when
nothing listens, IPC allowlist, updater, wizard side effects; flags `--smoke [--launch]`, `--hidden`,
`--check-render <dir>` which renders every view off-screen at −32000,−32000 without activation),
`preload.cjs`, `renderer/` (views: agents, engines, watch, runs, approvals, schedule, settings, setup;
Watch draws frames on a canvas with the cursor from the pointer track, says "not live" for a hidden
tab, and shows the daemon's `problem` when a watch did not start), `lib/` (daemon-client with per-call
timeouts mirroring DAEMON_PROTOCOL `overview.md` §3 — a copy, checked by
`daemon.test.mjs`; daemon-launch; extension-install; mcp-register for Claude Code, Cursor, VS Code and
Claude Desktop, backing up first and never overwriting a `g9browseragent` entry silently; policies — HKCU
`WindowOcclusionEnabled=0`, `HighEfficiencyModeEnabled=0`, `IntensiveWakeUpThrottlingEnabled=0`,
`BackgroundTabFreezingEnabled=0`, `DeveloperToolsAvailability=1`, recorded first for Undo, one UAC
prompt when HKCU\Software\Policies is not user-writable, Windows only; updater — electron-updater
from the official GitHub releases by default (`updateMode` official/custom/off), `installMode` auto
on Windows and an AppImage and manual on macOS and a .deb, restarting the daemon only when no run is
active and no launched engine is open; wizard). Packaging (3.1.0): `electron-builder.yml` (Windows
NSIS per-user `asInvoker`; macOS DMG + ZIP, arm64 and x64, ad-hoc signed; Linux `G9BrowserAgent-x86_64.AppImage`
and a .deb; `publish: github ImanKari/G9BrowserAgent`), `scripts/build.mjs --win|--mac|--linux`
(host only; `--as-version`/`--out` for the update test's older build), `scripts/verify-artifacts.mjs`
(every file `latest*.yml` lists, and every production dependency inside each `app.asar`),
`test/update-e2e.mjs` (real install and update). Versions installed: electron 44.4.5,
electron-builder 26.15.3, electron-updater 6.8.9. Pages under test are never loaded here.

---

## 6.10 `extension/panel/` — the side panel (v3)

The panel is a client of the same service-worker commands an agent's calls end in (ARCHITECTURE_V2
§13): a QA and an agent must never get different results from one button. v3 (decisions U1–U10, below) changed
what it shows, not what the engine does.

- **No Attach button.** The daemon pins each agent's tab on its first call (`daemon/router.js`
  `#defaultTab` → `registry.setCurrent`), so the v1 button's job no longer exists. What was left —
  starting console/network capture before the agent's first action — is **Record from now**
  (`recordNow`: `attachTab` with `clearHalt`, optionally a reload, ONE activity line). The card
  reads `attachedSince` to say "Recording … since HH:MM".
- **Auto-attach is three-state** (`autoAttach: 'off'|'project'|'all'`, fresh installs `'project'`; a
  stored boolean migrates once, `true→'all'`, `false→'off'`, preserving existing installs' choice).
  *Project sites* matches tabs against `projectDomains`, the union of connected agents' project
  environment hosts the daemon pushes as `{type:'projects'}`. It is a CAPTURE filter only: it never
  detaches a tab attached by hand or by an agent and never refuses access (D6/D7). *All tabs* is not
  the default because it shares one 10 MB `storage.session` quota across every site browsed, enables
  `Runtime` everywhere (a debugger any site can detect), and keeps every tab out of Memory Saver.
  `browser_status.autoAttach` stays a boolean for agent code; the string is `autoAttachMode`.
- **Agents are told apart.** `#agentsFor` rows carry `project`, `cwd`, `current` (this browser's
  Chrome tab id) and `currentEngine` (`extension`/`launched`/`elsewhere`/null); the tab chip calls
  `focusTab`, the person's own gesture, allowed while Stop is on. The daemon line no longer shows a
  project name: it was the folder of whichever session started the daemon.
- **Popout/handoff in the moment of need.** A relayed call refused because its tab is hidden records
  `blocked[tabId]` and broadcasts `agentBlocked`; the panel shows an alert above the tabs with Pop
  out / Send to background / Dismiss. It clears on `agentUnblocked` (tab closed, focused, popped out,
  handed off, a later delivered call, or the agent gone).
- **Automation** groups by site (origin of `startUrl`, with a "No start URL" bucket) then suite; the
  filter row (site, suite, tag, verdict, flaky, search) is built from values already in the index and
  persists in `localStorage` (wrapped in try/catch); "Run N flows in <scope>" runs only the filtered
  set. The drawer keeps every per-flow action and edits section, suite, tags, covered test cases and
  start URL (`qa.updateRecording` validates http(s); `qaTestCaseIds` was silently dropped before v3).
- **Issues** group by site then status; the issue index now carries `site`, `severity`, `tags` and an
  `evidence` summary, backfilled once and serialized for issues saved before v3.
- **Rendering rule:** the panel shows strings from arbitrary pages (titles, URLs, flow and issue names,
  agent names). Build DOM with `createElement`/`textContent` only; `innerHTML` is allowed solely to
  clear (`''`) or with a static literal, and `panel.test.mjs` scans for it. Links validate http(s)
  and carry `rel="noopener noreferrer"`.
- **Looking at it:** `node setup/panel-render.mjs --out <dir>` serves the panel with a stubbed `chrome`
  and realistic fixtures (hostile titles included), screenshots every tab at 360 and 1000 px in light
  and dark, and fails on any page exception, console error or horizontal overflow at 360 px.

**The decisions behind v3 (U1–U10, approved by the owner on 2026-09-25).** Every item had to be
justified by observed behaviour — a measured cost, a reported confusion, or a code path that makes a
control redundant — never by taste. Non-goals: no UI framework, no build step, no telemetry, no change to
tool semantics, to the daemon's ownership or halt model, or to the desktop app.

| # | Decision | Evidence | As built, where it differs |
|---|---|---|---|
| U1 | The big **Attach current tab** button goes; a small **Record from now** control replaces it | The daemon pins each agent's tab on its first call and consults the extension's current tab only when the agent has none, so the button's v1 job was gone; only early console/network capture remained | A new `recordNow` panel command does attach and the optional reload, so the activity log shows one entry |
| U2 | **Auto-attach** becomes three-state: Off / **Project sites (default)** / All tabs | All-tabs capture shares one 10 MB `storage.session` quota (`observe.js` MAX_CONSOLE/MAX_NETWORK and the quota-drop path), enables `Runtime` on every site (detected 12/12 in v2 stealth runs), exempts every tab from Memory Saver, and keeps the debugger bar up | `browser_status.autoAttach` stays a boolean (an agent testing `if (status.autoAttach)` would read `'off'` as true); the mode is `autoAttachMode`. Project sites is the default for a new install only; a stored v2 value maps on → All tabs, off → Off. Project domains are the hosts of the `environments` URLs in each connected agent's `g9.project.json` (a project file has no separate domain list) |
| U3 | Pop out / Send to background stay, but are offered in the moment of need (an alert when an agent's tab is hidden) and otherwise folded into one group | The two buttons exist to prevent one failure, `[delivery: not-delivered; tab hidden]`; they demanded foresight and carried four lines of copy each | As decided (`agentBlocked` / `agentUnblocked`, above) |
| U4 | The **Agents** list shows who each agent is (project folder) and which tab it is on (a chip that focuses it); the daemon line drops the misleading project name | `daemon/daemon.js #agentsFor` sent only `owned`, so three agents rendered as identical rows; the daemon line showed the project of whichever session started the daemon | `currentEngine` also takes `'elsewhere'` (a tab in another browser's extension), shown as "working in another browser" rather than a wrong "no tab yet"; a launched-engine agent shows "working in a launched browser" with no title or URL |
| U5 | The current tab's URL shows the origin plus a truncated path, never many wrapped lines | A real-use screenshot: a signed URL filled a third of the panel | As decided (`extension/lib/sites.js`) |
| U6 | **Automation** is organised site → suite → flow, with filters and a per-flow drawer | The store index already carried `startUrl`, `suite`, `folder`, `tags`, `lastRun`, `flaky`, `assertionCount`, `environment`; the list rendered flat and used none of it | `recUpdate` also accepts `startUrl` (http(s) only) and `qaTestCaseIds`, and the drawer has a Start URL field (the ids the panel sent were being dropped, and nothing could give an old flow a start URL). Verdict labels are short ("Product fail", "Test fail", "Surprise", "Warnings") to fit one row at 360 px |
| U7 | **Issues** are organised by site and status, with severity and tags shown and filterable | The issue index carried only id, title, url, status, filedAs and dates; severity and tags lived in the record, so the list could not show or filter them | The index also carries `site` and an `evidence` summary, backfilled once for issues saved before v3 |
| U8 | One visual system: tokens, components, density, accessibility — still zero-dependency vanilla JS/CSS | `panel.css` defined tokens but applied them unevenly, and helper prose was always expanded | The dark theme's accent is `#9d97f5`, for a contrast of at least 4.5:1 on the dark card |
| U9 | The icon is replaced with one generated elsewhere from a prompt; G9BrowserAgent's work is wiring only | Owner decision | Built in 3.0.1 from the owner's artwork; since 3.5 one design drawn in code (`desktop/lib/icon.mjs`, `setup/make-icons.mjs`). At 16 px the whole drawing is a blur, so that size is a crop of the browser window with "G9BrowserAgent" — a deviation from "one design at every size" that the toolbar at 100 % scaling needs |
| U10 | The panel stays a client of the same commands agents use | Existing repo rule: a QA and an agent must never get different results from one button | As decided |

The icon prompt (U9) asked for a toolbar icon for "G9BrowserAgent" that reads at 16 px and looks
good at 128 px: automation meeting a real browser (a cursor with a browser or tab shape, a stylised
"G9BrowserAgent", or a pointer that doubles as a play or test glyph), no robot face and no gears; flat, geometric,
two or three colours with deep indigo or violet (around `#4f46e5`) as the primary, on a transparent
background; PNG at 16, 48 and 128 px plus a 512 px master, correct on light and dark toolbars.

**3.2 additions** (the live view, repositories per project and site, the history report).

- **The live view** (`panel/watch.html` + `watch.js`). A window of tiles, one per watched tab, each
  drawing the daemon's screencast frames with the cursor interpolated from pointer samples (the same
  code as the desktop's Watch: `panel/track.js` is `desktop/renderer/lib/track.js`, kept identical by
  `panel.test.mjs`). It connects to the daemon ITSELF as a `viewer` (DAEMON_PROTOCOL `overview.md` §1, §10) with the
  address from `watchAddress`, because a service worker that sleeps cannot carry a frame stream; a
  viewer may list and watch tabs and nothing else. Opened by the panel's **◉ Live view** / **◉ Watch**
  (focused: the person's press) or by an agent's `browser_tabs action:"watch"` (unfocused, flashing,
  with a panel toast naming the agent; `focus:true` brings it forward). One window at a time
  (`storage.session g9:watchWindow`); a later request adds a tile (`watchAdd`), `on:false` removes it
  (`closeWatch` → `watchRemove`). The daemon picks the NEWEST connected extension to show it and
  tells the desktop (`watchRequest`), whose Watch view switches to that tab (`views/watch.js watchTab`).
- **The Repository card** chooses the project (the daemon's own or any connected agent's: flowlib
  `projects`, `project` on every op; a path the daemon does not know is refused) and the scope (all
  flows or one site, by start URL). Its line adds approvals: newer in the repo (pull) or only here
  (push). Pull and Push carry the approval sidecar (`lib/approved.js`, `lib/flowsync.js`; `CHANGELOG.md` 3.2.0).
- **⤓ History report** (`panel/report.js`): the run history of the flows the filter shows, as one
  self-contained HTML file built as a DOM document (no HTML from strings) with the data as JSON inside.
  Run history never goes into the repository; this is how it is shared.
