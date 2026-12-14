# Overview and repository layout

What G9BrowserAgent is, and where everything lives. The binding module contracts are `docs/ARCHITECTURE_V2.md` (signatures, message shapes, file locations) and `docs/DAEMON_PROTOCOL.md` (the wire): where a reference and those disagree about a signature, those win and the reference is wrong — fix it.

## Contents
- 1. What this is
- 3. Repo layout

## 1. What this is

G9BrowserAgent lets any number of AI agents drive real Chromium browsers at DevTools depth through MCP, with
human-like input and evidence a person can review afterwards. v2 has two engines behind one tool layer:

- **Engine 1 — the extension.** An MV3 extension in the QA person's own Edge or Chrome: their profile,
  cookies and logins. For authoring (recording), exploring and attended runs.
- **Engine 2 — a launched browser.** A stock Edge, Chrome or Chrome for Testing (CfT) that the daemon
  starts on a G9BrowserAgent-owned profile and drives over `--remote-debugging-pipe`, headless by default. For
  unattended runs, parallel agents and long flows. Headless, it has no window on the person's desktop,
  so the states that stop a window rendering (minimized, covered, locked, another virtual desktop) do
  not exist for it — a fact from Chromium's source (`verified-facts.md` §2.8.1); a locked session was not measured (`gaps.md` §8.2).

```
AI agent ──stdio MCP──▶ mcp/shim.mjs ──WS /g9──▶ daemon/g9d.mjs ──(in-process)──▶ Engine 2 runtime
AI agent ──stdio MCP──▶ mcp/shim.mjs ──WS /g9──┘      │   ▲                          engine/manager.js
runner/g9.mjs ────────▶ mcp/shim.mjs ──WS /g9──┘      │   │                          extension/tools/index.js (platform-cdp)
desktop (Electron) ───────────────────WS /g9──────────┘   │                          ──pipe CDP──▶ Edge/Chrome/CfT
                                                          │
extension/sw.js (Engine 1) ───────────WS /g9──────────────┘   tools run INSIDE the extension (platform-extension)
```

- **One daemon per machine**, `g9d`, on `127.0.0.1:${G9_PORT:-8765}`. It owns engines, browser
  contexts, tab handles, tab ownership, halts, evidence runs and the scheduler. Nobody has to start it:
  the first MCP shim that finds no daemon spawns it (detached, hidden), and it exits after
  `settings.idleExitMinutes` (default 60) with no client, no launched browser and no schedule.
- **One shim per agent.** Every AI client launches `mcp/shim.mjs` (stdio MCP). The shim serves the
  schemas and instructions and forwards calls verbatim, adding only `caller.name`.
- **The same tool code in both engines.** `extension/tools/*.js` run inside the extension's service
  worker over `chrome.debugger` (Engine 1) and inside the daemon over a CDP pipe (Engine 2). The
  difference is one seam, `extension/lib/platform.js` (`constraints-control.md` §4.6).
- **The runner is an agent.** `runner/g9.mjs` speaks MCP through the same shim; ownership, Stop and
  every refusal apply to it. The scheduler starts it as a child process.
- **The desktop app is a client and an installer**, never an engine (`decisions.md` §2.5).

**Browser operations are independent of the site's framework.** Product knowledge lives as data in
the project under test (`g9.project.json`, the FlowSpec library under its `flowsDir`, and since 3.7.0 the
device apps under `devices`); the runner has one generic device driver (`runner/drivers/device.mjs`, adb)
for any app that speaks the QA bridge protocol (docs/DEVICE_BRIDGE.md). None of that puts
framework-specific behaviour into the browser tools, and no app is named in this repository. Keep this repo separate from projects under test.

---


## 3. Repo layout

```
G9BrowserAgent/
├── package.json                  the ONE version (3.5.0) for the whole product; no dependencies; node >=22
├── extension/                    Engine 1 (MV3), and the HOME of the shared tool code
│   ├── manifest.json             3.5.0; minimum_chrome_version 125; permissions in `security.md` §5
│   ├── sw.js                     service worker: lifecycle, transport to g9d, panel commands; calls tools/index.js
│   ├── lib/
│   │   ├── platform.js           THE SEAM: exports platform-extension or platform-cdp (rule R2)
│   │   ├── platform-extension.js chrome.* implementation (debugger, tabs, cookies, storage, IndexedDB blobs, image, downloads)
│   │   ├── platform-cdp.js       the same surface over CDP pipes to launched browsers (browser-safe, no node:)
│   │   ├── cdp.js                the CDP choke point: send/evaluate/ensureDomain, halt check, timeouts, stealth domains
│   │   ├── state.js              platform.storage-backed state, serialize() chain, activity log
│   │   ├── store.js              recordings + issues (storage.local) and attachment bytes (platform.blobs)
│   │   ├── refs.js               element refs (eN → backendNodeId, child sessionId)
│   │   ├── frames.js             cross-origin child sessions (flat auto-attach, recursive)
│   │   ├── world.js              G9BrowserAgent's isolated world 'g9' — every internal evaluation runs here
│   │   ├── pointer.js            per-tab pointer position + cursor track (never drawn in the page)
│   │   ├── screencast.js         one Page.startScreencast per tab, shared by video and live watch
│   │   ├── humanize.js           the dispatcher: humanize plans → Input.dispatch*, levelFor, hidden checks
│   │   ├── locators.js           multi-locator element identity (recorder core, `recorder.md` §8b)
│   │   ├── signature.js          journey signature, known world, surprise detector (`regression-memory.md` §8c)
│   │   ├── flowspec.js           canonical, Git-diffable FlowSpec
│   │   ├── approved.js           (3.2) what a person approved, as a sidecar beside the flow (known world, baselines)
│   │   ├── flowsync.js           (3.2) a FlowSpec into a store with its sidecar (Pull, import_spec, the runner)
│   │   ├── visual.js             fingerprint + structure map + diff image (through platform.image)
│   │   ├── sites.js              (v3) pure URL helpers: siteOf (origin), parseDomain, hostMatches, displayUrl
│   │   ├── leave.js              (3.5) "leave without asking": a tab armed to accept its own beforeunload prompt
│   │   └── transport.js          WebSocket client to g9d (extension only)
│   ├── humanize/                 PURE human-input library (no I/O, no timers, seeded): prng, profiles, profile,
│   │                             plan, mouse, wheel, keys, calibrate, index
│   ├── tools/                    21 modules behind the 15 tools; NO chrome.* / node: (rule R2)
│   │   ├── index.js              TOOLS table + runTool pipeline + status() — shared by both engines
│   │   ├── events.js             CDP event fan-out (console, network, recorder, dialogs, frames)
│   │   ├── tabs.js               target resolution, listTabs, attach, popout, handoffExport, ensureFront
│   │   ├── snapshot.js  interact.js  inspect.js  observe.js  navigate.js  capture.js  diagnose.js
│   │   ├── emulate.js   record.js    replay.js   qa.js       netpin.js   netrules.js  downloads.js  netrecord.js  netcontrol.js
│   │   ├── issues.js
│   │   ├── jobs.js  fetch.js  batch.js   (3.4) evaluate jobs, fetch as the page, step batches
│   │   └── target.js  setvalue.js         (3.5) interaction targets by role/name/selector; set_value and drag to a position
│   └── panel/                    side panel (v3): Session (daemon, agents + their tabs, current tab and capture,
│                                 auto-attach, keep working elsewhere, input level, Stop, activity), Automation
│                                 (site → suite → flow), Issues (site → status), About; welcome.html/.js;
│                                 (3.2) watch.html/.js + track.js (the live view), report.js (history report)
├── engine/                       Engine 2 (Node): find.js, cft.js, launch.js, pipe-cdp.js, profile.js,
│                                 stealth.js, firewall.js, manager.js (EngineManager, owned by the daemon), versions.json,
│                                 README.md
├── daemon/                       g9d: g9d.mjs (CLI), daemon.js (composition), ws-server.js, registry.js,
│                                 router.js, handoff.js, storage.js, evidence.js, scheduler.js, settings.js,
│                                 paths.js, home-lock.js, project.js, flows.js, extension-update.js,
│                                 calls.js (3.5: the call log — call ids, opId, pending answers, late outcomes),
│                                 hostwatch.js (3.8.7: memory of the local servers under test and of the daemon;
│                                 3.16: the engine guard — Engine 2 browsers warned about, stopped past a limit),
│                                 survivors.js (3.10: the launched engines and tabs a restart would take),
│                                 partial.js (3.11: a finished download left as .crdownload, recovered on request),
│                                 capture-health.js (3.11: per-engine screenshot health), skew.js (3.11: the arguments
│                                 each version added — the extension/daemon skew hint)
├── mcp/                          shim.mjs (what an AI client launches), mcp.js (stdio MCP), tools.js (schemas + INSTRUCTIONS);
│                                 (3.2) link.mjs (the daemon link), server.mjs (tools + resources on a link),
│                                 http.mjs (MCP over HTTP, bearer token: agents on other machines)
├── docker/                       (3.2) the browser node image: Dockerfile, compose.yaml (two nodes), root/ (s6
│                                 services svc-g9d + svc-g9mcp, the desktop autostart, the health check), README.md
├── lib/                          version.mjs (reads package.json), ws-client.mjs, ws-codec.mjs (RFC 6455, shared),
│                                 devices.mjs (3.7: g9.project.json "devices" → device platform profiles)
├── runner/                       g9.mjs (run · list · calibrate · approve · spec · ab · harvest; exit 0–5), mcp-client.mjs,
│                                 report.mjs, drivers/device.mjs (any app's QA bridge over adb), README.md
├── bridge/src/server.js          v1 entry point kept as a 9-line forwarder to mcp/shim.mjs (v1 MCP configs)
├── desktop/                      Electron shell (the ONLY npm dependencies): main.mjs, preload.cjs, lib/, renderer/,
│                                 test/, build/, scripts/, electron-builder.yml, dist/ (built installer)
├── docs/                         ARCHITECTURE_V2.md, DAEMON_PROTOCOL.md, STEALTH.md, HUMANIZE.md, INSTALL.md (operators)
├── setup/
│   ├── check.mjs + check-plan.mjs (3.0.1) only the checks a change reaches, several at a time (`testing.md` §7.0)
│   ├── doclinks.mjs              (3.0.1) relative links and anchors in the Markdown files
│   ├── unittest.mjs + unit/      15 unit suites (`testing.md` §7), one child process each
│   ├── selftest.mjs              real daemon + two real shims + a fake extension, no browser
│   ├── extensiontest.mjs         extension modules through the real seam over a chrome stub
│   ├── engine2-livetest.mjs      Engine 2 through the product path, real headless Edge
│   ├── isolated-livetest.mjs     Engine 1: private daemon + temp profile + extension copy; runs livetest.mjs
│   ├── livetest.mjs              the Engine 1 live checks (an MCP client)
│   ├── panel-render.mjs          (v3) the side panel over a stubbed chrome, rendered to PNGs by headless Edge (a dev harness)
│   ├── stealthtest.mjs           stealth self-test / pre-suite gate (+ stealth-pages.json, fixtures/stealth-local.html)
│   ├── matrix.mjs  bench.mjs  endurance.mjs   P8 background-state matrix, parallelism, endurance
│   ├── serve.mjs  testpage.html  crossframe.html  fixtures/
│   ├── install.ps1               install from a clone: Node 22 check, unit/self/extension tests, MCP config → mcp/shim.mjs
│   ├── make-icons.mjs            (3.5) extension/panel/icon16/32/48/128.png from desktop/lib/icon.mjs (the one design)
│   └── mcp.example.json          committed template (mcp.json is generated, gitignored)
├── scripts/                      standalone MCP automations and their README
├── g9.project.example.json       project adapter template
├── README.md  README.fa.md  CHANGELOG.md  AGENTS.md  CLAUDE.md
├── .agents/skills/              the knowledge: g9-browser-agent (working on it), g9-browser-agent-host (using it)
```

`G9_HOME` (default `%LOCALAPPDATA%\G9BrowserAgent`, else `~/.g9browseragent`) holds `daemon.json`, `daemon.lock`, `settings.json`,
`engine-versions.log`, `engines/cft-<version>/`, `engines/log/`, `engines/firewall-seen.json`, `profiles/<name>/`, `store/`,
`runs/<runId>/`, `downloads/<contextId>/`, `extension/` (the desktop-managed unpacked copy) and `logs/`
(ARCHITECTURE_V2 §9).

**Where does new code go?** Browser capability → `extension/tools/` (and nothing platform-specific —
extend `platform.*` instead). Schema/description → `mcp/tools.js`. Routing, ownership, evidence,
scheduling → `daemon/`. Launching and profiles → `engine/`. Human motion → `extension/humanize/`
(pure) and `extension/lib/humanize.js` (dispatch). The daemon stays "deliberately dumb" about pages:
it never clicks or reads a page itself.

---
