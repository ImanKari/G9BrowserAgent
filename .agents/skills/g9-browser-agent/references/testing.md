# Testing: choosing what to run, every suite

## Contents
- 7. Testing
- 7.0 Choosing what to run (since 3.0.1)

## 7. Testing

Every harness uses a fresh temp `G9_HOME`, temp browser profiles and random ports in 18000–18999,
never port 8765 (the owner's v1 bridge lives there), and ends with a leftover-process and temp-dir
check. Headed windows, where a harness uses them at all, are created at −32000,−32000 without
activation. Unset `ELECTRON_RUN_AS_NODE` in the shell before running (`env -u ELECTRON_RUN_AS_NODE …`):
some agent hosts export it, and it turns `npx electron` into Node.

**The release pipeline (3.1.0, `azure-pipelines.yml`).** Azure DevOps is the source of truth; GitHub is
a mirror. Stages: **Validate** (Windows: `check.mjs --all`, every offline check including the live
`live:` unit tests on the hosted Edge; Linux and macOS: the portable unit suites, self-test, extension
suite and desktop suite, with `G9_UNIT_NO_BROWSER=1`), **Package** (on each system: build the
packages, build the same source as an older version, and run `desktop/test/update-e2e.mjs` from the
older to the new — Windows and Linux through the local feed's full scenario set, macOS the manual
notice), **Release** (all packages together: `verify-artifacts --expect win,mac,linux`,
`SHA256SUMS.txt`, the release notes from this guide's change-log entry), and only on `main`
**Publish** (tag `v<version>` in Azure, mirror to GitHub, create the GitHub Release as a draft,
upload and verify every asset's size and SHA-256, publish, then check that `/releases/latest` and
the `latest*.yml` files name this version). A run on any other branch stops after Release.

## 7.0 Choosing what to run (since 3.0.1)

Run what the change needs, not everything. Measured on the owner's machine on 2026-09-25 (20
threads):

| Tier | Command | Time | When |
|---|---|---|---|
| What changed | `npm run check` (`node setup/check.mjs`) | a docs edit ~0.2 s; a panel change ~20 s; a shared-module change up to ~2.5 min | after every change, while working |
| Every offline check | `npm run check:all` | **142 s** (4 at a time; the same checks one after another take ~300 s: unit 240 s, of which interaction 141 s, self-test 10 s, extension suite 30 s, panel render 15 s) | before handing over a change that touched several areas |
| Live suites | `node setup/check.mjs --live`, or `npm run test:engine2` (~5.5 min) / `npm run test:live` (~3.5 min) | ~9 min together | when `check` names them: input, perception, launching, the seam, the suites' own pages. Before a release |
| Release | `npm run check:release`, then `cd desktop && npm run build:win && npm run test:packaged` | ~12 min, plus the build | a build the owner will install, or a change in `desktop/` |
| Measurement | `stealthtest`, `matrix`, `bench`, `endurance` | minutes to hours | only when the change is about what they measure |

How `check.mjs` decides (`setup/check-plan.mjs`): a check runs when a changed file is among the files
it imports, followed transitively, plus file names in its string literals (tests load modules
through helpers such as `extUrl('tools/interact.js')`), plus the globs it reads or spawns, listed by
hand (`reads`: the seam suite's source scan, the panel suite's text reads, the self-test's spawned
daemon). This over-approximates, which only runs a check too many. A changed file no check
reaches runs **every** offline check. Files nothing automated covers (PowerShell, the measurement
harnesses, templates) are named in `NO_CHECK` with the reason, and the run says so. Markdown counts only
for the checks that read it: the link check (`setup/doclinks.mjs`), and the panel suite for
ARCHITECTURE_V2.md. `setup/unit/check.test.mjs` keeps this honest. It fails when a unit suite has no
check, and when a tracked file is reached by nothing and not named in NO_CHECK (or FULL_RUN, the unit
runner). While checks run, a line every 15 s names each running check, its time and its PASS count,
and flags one silent for 90 s, so a slow check and a stuck one look different. `unittest.mjs` prints
the same kind of line for a suite running past 15 s.

Why this exists: the v3 task took about 5 hours. About 37 minutes of that was tests; the rest was
sub-agents writing the change. For a small change, though, the full battery was the whole wait:
about 4 min of unit suites, 9 min of live suites and an installer build, for a README edit or an
icon. The interaction suite is slow on purpose: its tests wait on real, human-paced timers and
real deadlines (the slowest, a slow server against `goto`'s deadline, takes 21 s). Faking the clock
would test less, so it runs in parallel with the rest instead.

| Command | What it covers | Latest recorded (marked 3.0.0: 2026-09-25, on the 3.0.0 tree; marked 2.0.2: 2026-09-24; the rest 2026-09-23, on 2.0.1 — the final pass) |
|---|---|---|
| `node setup/unittest.mjs` | every `setup/unit/*.test.mjs` in its own process (suites stub `chrome` before importing, and `platform.js` chooses at load). `G9_UNIT_NO_BROWSER=1` skips the `live:` tests; a filter argument runs matching files only. | **690 passed, 15 suites** (3.2.0, 2026-09-26, through `check.mjs --release`; 656 in 12 on the local 3.1.0 build; 651 on 3.0.1, three runs; 638 in 11 on 3.0.0; 620 three times in a row on 2.0.2). One after another: 240 s, interaction 141 s of it |
| · `daemon.test.mjs` | registry, router, handles/rewrites, ownership, queues, halts, D-c parking, settings, scheduler, storage, evidence, handoff helpers, the desktop timeout table cross-check, launched-engine watch ordering; (v3) environmentHosts/projectLabel, the `{type:"projects"}` push (after each welcome, coalesced on agent connect/disconnect), agent rows with project and current tab; (3.2) libraries per project (a stranger path refused, an approval written where the flow is), the viewer role (lists and watches, refused everything else), an agent's `watch` reaching the extension and the desktop | 102 (3.1.0; 100 on 3.0.0) |
| · `desktop.test.mjs` | runs `desktop/test/run.mjs` without `ELECTRON_RUN_AS_NODE`; SKIPs when `desktop/node_modules` is absent | 181 |
| · `downloads.test.mjs` | (3.11) the stuck-download reasons and hints (`extension/tools/downloads.js`) and the `.crdownload` search of `daemon/partial.js` (exact size, never another file's partial, ambiguous refused, no overwrite) | 5 (3.11.0) |
| · `engine.test.mjs` | pipe framing, launch args and refusals, CfT zip/lock/versions, profiles, find; `live:` Edge, system Chrome and cached CfT headless (D-a webdriver per level, the headless screen with its taskbar) | 56 |
| · `guides.test.mjs` | (3.8) the layered agent text; (3.11) tools/list within 6,000 tokens, every advertised argument real, every hidden one accepted and in the reference | 6 (3.11.0) |
| · `humanize.test.mjs` | determinism, bounds over 2000 random plans, every planner, calibration round trip | 51 |
| · `interaction.test.mjs` | the witness expression in `node:vm`, delivery states, re-timing, hidden checks, dispatcher timing (80 % rule), levels; (3.2) a screencast asked again while the page is between documents | 78 (3.1.0) |
| · `panel.test.mjs` | panel/welcome source checks, every §13 command, transport with fake socket/fetch/clock; (v3) no Attach button and Record from now, the three auto-attach settings, the blocked toast above the tab bar and agent rows, the no-HTML-from-strings scan (and http(s)-only links with `noopener noreferrer`), the pure helpers (flow filter and run scope, issue filter, evidence chips, `NO_SUITE`/`NO_SITE`), a lost daemon link forgetting project sites and blocked alerts; (3.2) the new §13 rows, `watch.js` against `watch.html`, `track.js` equal to the desktop's, the repository and report helpers | 84 (3.1.0; 82 on 3.0.0) |
| · `platform-cdp.test.mjs` | registration, sessions, held targets, F1, tabs, cookies, downloads attribution; `live:` headless Edge | 34 |
| · `seam.test.mjs` | R2 source scan, no top-level await, Node smoke through platform-cdp, `sw.js` boot and its panel and daemon commands over a stubbed `chrome` — since 2.0.3 also the popout's two callers (the panel's window focused and not buried, an agent's unfocused) and its default geometry; since 3.0.0 the auto-attach modes and their migration, Project sites attaching only project tabs, `focusTab` under Stop, `recordNow`, `attachedSince`, and the blocked-agent bookkeeping (set only by a relayed hidden refusal; cleared when shown, reached, popped out, disconnected or closed) | 16 (3.0.0: the v3 checks sit inside the existing tests) |
| · `world.test.mjs` | isolated world guard and invalidation over a vm-based fake browser | 26 |
| · `version.test.mjs` | one version in package.json, manifest, desktop, `lib/version.mjs` — compared, never pinned | 8 (3.0.0; 7 on 2.0.1) |
| · `check.test.mjs` | (3.0.1) `setup/check-plan.mjs` and `setup/doclinks.mjs` on the real repository: globs, the import graph through test helpers, docs-only / panel / input / unknown / NO_CHECK / live-only changes, `--all`, every unit suite has a check, every tracked file is reached or named, the estimate, GitHub slugs and broken links, `check.mjs --plan` running nothing | 13 (3.0.1) |
| · `sites.test.mjs` | (v3) `extension/lib/sites.js`: siteOf (origin, none for opaque), parseDomain, hostMatches (exact host or subdomain, port rules, http(s) only), displayUrl, and a purity scan (rule R2) | 7 (3.0.0) |
| · `mcp-http.test.mjs` | (3.2) `mcp/http.mjs` over a real HTTP server with fake daemon links: the constant-time token compare, 401 (with `WWW-Authenticate`) and 403 before any session exists, initialize → session → tools/list and tools/call (a tool failure is `isError`), two sessions are two agents, a batch, 400/404/DELETE and the close reason the daemon logs, 405/415/parse error, `/healthz`, a prefixed path, idle close and least-recently-used eviction, `main` refusing a network address without a strong token | 8 (3.2.0) |
| · `docker.test.mjs` | (3.2) `docker/` read as files: every COPY source exists and the base is pinned by digest; compose publishes only on 127.0.0.1, hardens the desktop, hides the apps panel, requires a distinct token per node, one data folder per node; the s6 services; the stop order and the TERM trap; the autostart refreshed from the image; the cached service worker cleared on a changed extension; the autostart loads the extension without the debugger bar; scripts have a shebang and LF | 6 (3.2.0) |
| · `runtime.test.mjs` | (3.1.0) `lib/runtime.mjs`: an AppImage recognised only when this executable runs inside `$APPDIR`; `scriptCommand` (node in a checkout, the executable as Node when installed, the .AppImage file plus bootstrap from an AppImage); `installId`; `cleanChildEnv` (a browser never inherits `ELECTRON_RUN_AS_NODE` or a path into the AppImage mount); `ensureBootstrap` | 5 (3.2.0) |
| `node setup/selftest.mjs` | a real daemon, two real shims (two agents), a fake extension over a real WebSocket: /health, Origin rule and version refusal, status composition, relay and id rewriting, ownership, queues, Stop from panel and desktop, extension requests/watch/update, dialogs, delivery tags, disconnects, D-c reconnect, protocol robustness, the v1 forwarder, shim auto-start, a v1 bridge named, idle exit, escaping in injected code | **136/136** (3.0.0) |
| `node setup/extensiontest.mjs` | extension modules through the real seam over an asynchronous `chrome` stub with a tab/window model; recording, replay, network, downloads, video (write-chain deadlock as behaviour), tab resolution, legacy cleanup, flow library, `/health` CORS, one daemon port, version skew, runner selection; fixture `setup/fixtures/tasks-browse-and-open.flow.json` (EXT-16); (v3) the issue index's severity/tags/site/evidence following the attachments, the one-time serialized completion of a pre-v3 index, `recUpdate` storing TC ids and only an http(s) start URL, an environment indexed only as a name; (3.2) push → sidecar → pull on another machine, no duplicates on a second pull, the later approval wins, local baselines kept without a sidecar, the approve listener, `import_spec`/`export_spec` with the sidecar, site filters | **88/88** (3.1.0; 82 on 3.0.0) |
| `cd desktop && node test/run.mjs` / `node test/daemon-contract.mjs` / `npm run build:win` + `npm run test:packaged` / `npm run test:render` | renderer in a fake DOM, main process against a fake Electron API, updater/policies/registration with fakes (never the real registry or configs); the real daemon's admin contract; the built `win-unpacked` with no `node` on PATH (shim starts the packaged daemon); the real window off-screen | **14/14 files (3.0.0; 22.6 s on 2.0.1); contract 15/15 (2.0.1); build OK (`G9-Setup-3.0.0.exe`, 103,620,667 bytes, 2026-09-25, unsigned, `resources/app-update.yml` present, payload identical to the repository); packaged 7/7 (3.0.0); render check PASS (2.0.1)** — 4 scenarios (empty and populated × dark and light), 23 pictures per populated run, 171 window samples in the last one, 0 ever on screen, 0 ever in the foreground |
| `node setup/engine2-livetest.mjs [--only …]` | Engine 2 through the product path (daemon + shims + headless Edge), every check against what the page, server or disk saw: tabs, snapshot, interact at three levels, frames, console, inspect, screenshots, emulate, dialogs, downloads (sha256), popups, HAR, recording/replay, video, agents/ownership, reads during actions, slots, 4 parallel contexts, watch, halt, handoff (fake Engine 1 payload), stealth, locale persona, downloads hub, stop | **373 passed, 0 failed** (3.2.0: 330 s) · 372 (3.1.0: 328 s, with the new `viewer` section; 3.0.0: 366, 327 s; 2.0.3: 322 s; 2.0.2: 325 s; on 2.0.1: 330 s) |
| `node setup/isolated-livetest.mjs` | Engine 1 in a real headless browser: private daemon, temp profile, extension copy with `dev-daemon.json` and a tripwire in place of its built-in default port; runs `setup/livetest.mjs` (27 sections: tabs, snapshot, levels, hidden tabs, witness, scroll settle, stealth screenshots, recording, regression memory, issue video, watch, cross-origin frame, popout, handoff, auto-attach in its three settings, version/welcome, Stop, main-world diff) and renders the panel. `G9_BROWSER` picks Chrome/CfT; `G9_LIVE_SECTIONS` narrows | **212 passed, 0 failed** on Edge (3.2.0, 223 s) · 202 on Edge (3.1.0, with section 28, the live view; daemon, extension and shim all reporting 3.1.0; 198 on 3.0.0; 196 on 2.0.2 and 2.0.3) **and 196 passed, 0 failed on system Chrome 153.0.8010.53** (2.0.1, `G9_BROWSER=chrome`), each with the harness checks (tripwire 0 hits, profile never signed in); CfT sections 12+16 ×20: 20/20 (earlier round) |
| `node setup/stealthtest.mjs [--matrix] [--local-only] [--configs …] [--repeat N]` | the pre-suite gate (docs/STEALTH.md, "Running the self-test"): local detector page (webdriver, Runtime probe, main-world globals/nodes/calls, listener stacks, untrusted events, cross-site frame, popup, worker, read-tool sweep, press/typing/wheel timing, screen, locale, EME, tabs at end, profile sign-in) + public pages (`stealth-pages.json`); human-level controls must be detected | 2026-09-23, both runs: **0 G9BrowserAgent leaks in every stealth configuration**, both human controls detected. Local page, final tree, 7 configurations: **edge-headed-stealth UNDETECTED**; the rest detected only by browser-inherent signals (the HeadlessChrome UA; CfT's missing Widevine). With the public pages (one full matrix): headed Edge stealth flagged by pixelscan alone (“Automated behavior detected”) and passed by sannysoft, creepjs, browserscan, fingerprint-bot-detection and rebrowser; headed CfT stealth flagged by rebrowser (its brand) alone; every headless stealth run flagged by sannysoft, creepjs, browserscan, pixelscan and fingerprint-bot-detection. Exit 1 by design while headless is detectable |
| `node setup/matrix.mjs` | P8 background-state matrix, Engine 1 (real extension) and Engine 2, per state: does input/screenshot/screencast reach the page, and does G9BrowserAgent's report agree | **exit 0, every cell agrees** (2026-09-23, the full default set: Engine 1 × Edge and Chrome × active/background/minimized/offscreen/hidemid/hidemidheaded, with and without the occlusion switch, and Engine 2 × active/background/popup/minimized/offscreen). The partial-delivery cells report themselves as partial and match the page |
| `node setup/bench.mjs` / `node setup/endurance.mjs --minutes N` | parallelism (1–24 contexts, CPU/RAM per process tree, per-step latency, maxParallel rule) / the flow in a loop with memory and listener sampling after `gc()` | **2026-09-23: 0 failures at every level.** Bench 1/4/8/16 contexts × 5 iterations, flow p50/p95 11,599/12,211 → 12,668/14,233 ms, recommendation maxParallel 8; endurance 10 min, 93 iterations, 0 failures, daemon +0.39 MB/min, browser +1.79 MB/min, listeners flat. Full tables in `CHANGELOG.md` 2.0.1 |
| `node setup/panel-render.mjs --out <dir>` | (v3) a dev harness, not a suite: the panel served over local http with a stubbed `chrome` and realistic fixtures (three agents in two projects, flows on three sites, issues with evidence, a blocked agent, a malformed stored flow, markup in titles), rendered by headless Edge at 360 and 1000 px, light and dark. Fails on a page error, console error, dialog, horizontal overflow at 360 px, fixture text turned into markup, `[object Object]` or `NaN` on screen, the toast not leaving on `agentUnblocked`, the malformed flow not opening, or ArrowLeft switching Auto-attach | **PASS, 26 pictures** (3.0.0) |
| `node setup/check.mjs [--all] [--live] [--release] [--plan] [--since ref] [--files …]` | (3.0.1) runs the checks above that the changed files reach, 4 at a time, longest first; live suites one at a time after them and only when asked; progress every 15 s; full output in a temp log (§7.0) | `--all`: **16/16 checks in 142 s**, three runs (3.0.1) |
| `node setup/doclinks.mjs [files]` | (3.0.1) every relative link and `#anchor` in the Markdown files git knows, with GitHub slugs | 14 files, 0 broken (3.0.1) |
| `node setup/livetest.mjs` by hand | against your own daemon and browser (`G9_PORT=…`); without the `G9_LIVE_*` variables the browser-level checks SKIP | — |

`setup/testpage.html` + `serve.mjs` keep v1's deliberate defects (2 load-time console errors + an
uncaught `ReferenceError`, a 404, a broken image, an unlabelled password input, 2400 px overflow, a
duplicate `id`, a transparent overlay over a button, a login form `admin`/`g9secret`) and `/hang`,
`/slow?ms=`; v2 added a runaway button, a pointerdown-cancelling page, popups, cross-origin frames
(`crossframe.html`) and the stealth page (`fixtures/stealth-local.html`).

> **The tool-count assertion (`=== 15`) will fail when you add a tool.** That is intentional — it forces
> this file and the README to be updated too.

> **Run the live suites before shipping anything that touches perception, input, launching or the
> seam.** Every v2 live round found defects the unit suites could not see (`CHANGELOG.md` v2.0.0): the popup wedge,
> the sign-in, the witness timing and the CfT frame rate were all invisible to a source read.

---
