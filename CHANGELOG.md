# Changelog

Every version of G9BrowserAgent, newest first: what changed, why, and the bugs found on the way. Entries dated before
2026-09-21 describe v1 (a bridge, four control modes, a workspace allowlist) and are superseded by the skills. Current
capability claims and open findings are in the skill (`.agents/skills/g9-browser-agent/`), never here. "§N" in an entry
named a section of the retired design guide; the skill reference that now holds it is given beside it.

## 2026-12-19 — v3.16.1: a device action's settle wait honours the step's budget; `value` asserts poll

**Why.** Field report (a project's lab, an Android phone and an iPhone, 2026-12-19): a `selectItem` with
`waitBudgetMs: 300000` failed «ran but the app never settled» while the app's first sync of a site was honestly
long (its busy reason past the 30 s leak limit). And an `assert` `value` with `waitBudgetMs: 10000` failed after one read.

- **Settle wait** (`runner/drivers/device.mjs actuate`): the wait after an action is 30 s, or the step's `waitBudgetMs`
  when that is longer (cap 10 min, `SETTLE_BUDGET_CAP_MS`). It was a fixed 30 s whatever the step said. Slices that
  answer "still busy" (a leak included) no longer end anything; when the app settles late, the step passes with
  `warnings: ["the app settled only after N s; while waiting: <the leak, else the last refusal>"]`, logged with ⚠ by
  `g9 run`. A wait that runs out names its budget.
- **`value` oracle:** with `waitBudgetMs` (cap 60 s) a mismatch is re-read every 250 ms until it matches, as `probe`
  does; without one it stays a single read. The failure quotes both sides (`is "zzqa", expected eq ""`). An empty
  control that answers null now equals `expected: ""`.
- Not in this repository: the lab session's printed `--device-url` hint (port 8799 while the app's bridge listened
  on 8797) comes from the lab that prints it. The runner itself takes `--device-port`, else the platform's `port`
  in `g9.project.json`, else 8799.
- Docs: `runner/README.md` (Waiting), `docs/DEVICE_BRIDGE.md` (`ui.waitIdle`). Tests: two in `setup/unit/device.test.mjs`.
- **Released by hand (2026-12-19):** Windows here, Linux in WSL, macOS on the Mac node (which uploaded its own nine
  files); all 16 asset digests matched the hashes taken where each was built. Checks: `check:all` 30/30. Not repeated by
  hand: the per-OS update end-to-end test and the live suites (`desktop/` changed only its version number; the change
  is the device runner, covered offline). Channels: npm 3.16.1 live, MCP Registry via the tap's Actions, tap, winget PR,
  Chocolatey moderation.
- **README pictures remade at 3.16.1** (`setup/docs-screenshots.mjs`, a throwaway container as user `demo`): they showed
  v3.2.1 and the old icon, also on npm (which loads them from `main`). The Linux app was built in WSL because Electron's
  download kept dropping inside the container; the launched Chrome needs `--cap-add=SYS_ADMIN --security-opt
  seccomp=unconfined` there (its sandbox), else it aborts with "Failed to move to new namespace".

## 2026-12-15 — v3.16.0: the engine guard — a launched browser that eats the machine is warned about, then stopped

**Why.** Field report, 2026-12-11, the owner's workstation: a headless Chrome for Testing (Engine 2, profile
`automation`) that another agent drove on a presentation page and a local preview server held **48 GB in its GPU
process and 6.7 GB in one renderer** 25 minutes after it started, using ~16 % of a 20-thread CPU. Nothing told the
agent or the person: the host watch (3.8.7) watched only local servers under test and the daemon, and
`browser_engine list` reported an engine's memory on Linux only.

- **The engine guard** (`daemon/hostwatch.js`, `EngineManager.engineProcesses`): every 2 minutes each ready launched
  engine is asked for its processes (CDP `SystemInfo.getProcessInfo`: pid, type, CPU seconds — the browser's own
  list, no process-tree walk) and their memory is read (`engine/memory.js pidMemory`: one `tasklist` on Windows, one
  `ps` on macOS, /proc on Linux). New `settings.hostWatch` keys: `engineWarnMb` 6144, `engineStopMb` 16384,
  `engineCpuCores` 4 (0 turns one off; a settings file without them stays valid). Over `engineWarnMb`, growing faster
  than `growthMbPerHour`, or on `engineCpuCores`+ cores between two samples → a `hostWarning` (once per agent, as
  before) naming the biggest kind of process (summed: renderers are many) and up to five tabs. Over `engineStopMb` —
  or over `engineWarnMb` while the machine has under 5 % memory free — the engine is **stopped** (`EngineManager.stop`:
  graceful, session cookies kept) and a `level:"stop"` warning stays in `hostWarnings` for 30 minutes so every
  agent learns why its tabs are gone; the next `browser_tabs open` launches a fresh browser.
- **`browser_engine list` memory on every platform:** where /proc is not (Windows, macOS) an engine's `memory` now
  comes from its own process list, with `byType` (GPU process, renderers, …). Was `unavailable`.
- `limitMb` and `growthMbPerHour` both 0 still turn the SERVER watch off (no probing); the engine guard has its own keys.
- **Not a frame-rate cap.** Measured 2026-12-14 (temp profile, CfT 153, the same page, 5 min, with and without a
  screencast plus a screenshot every 2 s): memory stayed flat at ~0.7 GB, so the 48 GB did not come from the page
  alone (the leak was not reproduced); CPU did reproduce — the page alone kept ~4 cores busy (renderer 1.7, GPU 2.3)
  because a headless browser draws on the CPU. CfT's `--disable-frame-rate-limit` stays (`engine/launch.js`: without
  it input reaches the page at 10 Hz); the CPU check tells the agent instead.
- Live check: a temp daemon (temp `G9_HOME`, random port, headless Edge) with a 0.9 GB stop limit warned at 126 s,
  stopped the engine in the same tick and reported the stop; two bugs found there and fixed: the biggest process was a
  single process (the browser process, 0.2 GB) rather than the biggest kind (renderers, 0.6 GB), and the "over"
  warning of the stopping tick was reported next to the stop until the next tick.
- **Released by hand (2026-12-15)**, together with 3.15.0 (never released on its own; its notes are folded into this
  release): Windows here, Linux in WSL, macOS on the Mac node (which uploaded its own nine files); all 16 asset digests
  matched the hashes taken where each was built. Checks: `check:all` 30/30, Engine 2 live 435/0, Engine 1 live PASS.
  Not repeated by hand: the per-OS update end-to-end test (`desktop/` changed only its version number).

## 2026-12-08 — v3.15.0: close one browser context; memory of the node and of each engine

**Why.** A production scan on two browser nodes (one Engine 2 per scan, a context per replay job) reached a node's
3 GiB container limit: a context lived until its engine stopped, so nothing was ever freed. From then on every
`browser_engine launch` failed "did not become ready: Browser.getVersion did not return after 30s", and the
scheduler, which could only count engines, kept sending work to that node.

- **`browser_engine action:"context_close" contextId:"…"`** (`EngineManager.closeContext`, platform-cdp
  `disposeContext`): `Target.disposeBrowserContext` closes the context's pages and workers and the browser frees
  their memory. Its tabs are removed at once (a browser whose `targetDestroyed` comes late leaves no handle), each
  announced removed once. The default context is refused (only a stop frees it); a context where another connected
  agent owns a tab is refused unless `force:true` (logged). Its download folder stays. `engineId` is optional: the
  engine is found from the context. `action:"context"` now returns a `note` saying to close it when done.
- **Memory in `browser_engine list`** (`engine/memory.js`): `node` = the daemon's RSS, the machine's total and free,
  in a container the cgroup's limit and working set (v2 `memory.max`/`memory.current` minus `inactive_file`, v1 the
  same files; usage as `docker stats` counts it), `usedFraction`, `nearLimit` (≥ 0.85) with a note, `cpus`,
  `loadAvg`, `launchedEngines`. Each launched engine: `memory {rssBytes, processes}` — its whole process tree read
  from `/proc` (Linux only, elsewhere `unavailable`; an upper bound, shared pages count per process) — plus
  `contextCount`, `tabCount`, and each context's `tabCount`. `browser_status` carries the node block as
  `daemon.memory`. `engineRows()` stays synchronous: /proc is read only on these two calls.
- **A launch that fails "did not become ready" on a node at ≥ 70 % memory** now says memory is the likely cause and
  what to free.
- **Bug fixed: `delete_profile` right after a stop failed `EPERM`** on Windows (rename of the profile folder while
  Edge's helper processes still held it; found by the Engine 2 live suite, wholepage section). The rename is retried
  for up to 5 s on EPERM/EBUSY/EACCES, then reported by name (`engine/profile.js remove`).
- Tests: `platform-cdp.test.mjs` "3.15 disposeContext" (fake browser, late destroy, default refused) and "live:
  headless Edge — 3.15 disposeContext …" (two open pages, the context and its targets gone, the browser answers);
  `daemon.test.mjs` "3.15: closeContext …", "router context_close …", "engine/memory.js …" (fake /proc and cgroup
  v1/v2). `processTreeMemory` and `nodeMemory` checked against a real Linux kernel (WSL, node 24).
- Docs: `REFERENCE.md`, `DAEMON_PROTOCOL.md`, `ARCHITECTURE_V2.md`, the background guide, `components-engine-daemon.md`.

## 2026-12-07 — v3.14.0: PDF from Chrome's own print engine (browser_screenshot format:"pdf")

**Why.** A website-review consumer prints its executive report, authorization letter and offer annex from its own
print route — Persian, right-to-left, web fonts. PDF libraries cannot shape Persian; Chrome's printing can.

- **`browser_screenshot format:"pdf"`** (`extension/tools/capture.js printPdf`): `Page.printToPDF` streamed
  (`transferMode:"ReturnAsStream"`, `IO.read` in 1 MiB chunks, `IO.close`), after `document.fonts.ready` (≤ 10 s, in
  G9BrowserAgent's isolated world; `fontsNote` when it did not settle). Options in `pdf`: `paper` (A3, A4, A5, Letter,
  Legal, Tabloid) or `width`/`height`, `margin` (one length or per side; a number is inches, or "12mm", "2cm",
  "96px"), `landscape`, `printBackground`, `preferCSSPageSize`, `scale` (0.1–2), `pageRanges`, `headerTemplate`/
  `footerTemplate` (a missing one prints nothing, not Chrome's date and title), `tagged`, `outline`, `waitForFonts`.
  Bad values are refused by name. A browser that cannot print (the person's, headed) says to use a launched engine.
- **The daemon** (`router.js #finishFiles`) adds `sha256`; inline up to 256 KiB (`PDF_INLINE_BYTES`, never an image
  block — `mime: application/pdf`), else written to `savePath` or `files/pdf/` for `read_file`. Printing claims the
  tab (`isReadOnly` false: beforeprint/afterprint run) and never counts toward capture health. `Page.printToPDF` may
  take 90 s (`SLOW_COMMANDS`).
- Tests: `seam.test.mjs` "(3.14) format:"pdf" …" (options, stream joined byte for byte, page count, not a read);
  `engine2-livetest.mjs` wholepage: a PDF of a pinned (replayed) page inline with no request at the server, and a
  two-page Persian right-to-left page in landscape A4 with a page-number footer written with `savePath` (62/62, Edge 158).
- Docs: `REFERENCE.md`, `DAEMON_PROTOCOL.md`, the perceive guide, `components-extension.md`.

## 2026-12-07 — v3.13.0: record a page once and replay it offline; rules and pins reach frames, workers and popups; the guard; profile delete

**Why.** A website-review consumer drives launched engines over MCP-HTTP and wants a client's site visited ONCE, then
14 viewports, a width sweep and accessibility checks served from that visit. It could not: `record_har` dropped every
body starting with `<` (documents, SVG, XML), omitted binary bodies, cut bodies at 512 KB and the HAR at 8 MB, read
bodies only at export (often evicted), buffered 400 requests; `pin` kept 600 entries in session storage and served
≤ 512 KB — a pinned replay of a real page served nothing. And a paused request on a CHILD session (a cross-origin frame,
a worker) was continued unconditionally (events.js), so a strict replay went live and a write filter or private-address
abort leaked exactly there.

- **`browser_network record_start` / `record_stop`** (`extension/tools/netrecord.js`): an explicit whole-page recording,
  in memory (never session storage), every body read at `Network.loadingFinished` on its own session — text as text,
  binary as base64 — bounded by `maxBodyBytes` (10 MB, ≤ 100), `maxTotalBytes` (64 MB, ≤ 512) and `maxEntries` (3000,
  ≤ 20000), with `leftOut` counting what a bound cut; redirect hops are entries; Chromium's network buffer is raised to
  match. Nothing before the start is in it (a sign-in POST never is).
- **`record_har`** exports the recording when the tab has one (24 MB of bodies inline; `savePath` writes the whole HAR on
  the browser's machine — daemon/router.js — and returns path, bytes, sha256). Without one, the buffer as before, and
  the result says how to get the whole page.
- **`pin`**: with no `har` it serves the tab's recording; `harPath` has the daemon read a HAR file (only what
  `read_file` may read, or a HAR it wrote). The index lives in memory (session storage keeps the counters), up to
  20000 entries, any body size, base64 bodies served as recorded, a recorded 304 with a body served as 200, recorded
  failures failed. Matching: the same query VALUES first, then the same keys (`matchQuery` true/false narrows it). A
  strict pin fails (BlockedByClient) also when serving fails; `Network.setBypassServiceWorker` while pinned. Bug found
  on the way: the 3.12 seam test's two `?n=1` requests got pages 1 and 2 only because values were ignored; it now pins
  with `matchQuery:false` and a new test covers the default.
- **Child sessions** (`extension/tools/netcontrol.js`): every frame, worker and service/shared worker that attaches while
  the tab intercepts gets the same `Fetch.enable` patterns (and `Network.enable` while recording), sent synchronously
  from the attach event — on Engine 2 the child is held, so before its first request; its pauses go through the guard,
  rules and pin and are answered on its session. Engine 2 ADOPTS the context's service workers (browser-level sessions)
  as children of the tab while it intercepts (`platform.debugger.adoptWorkers`); a removed tab hands them back with
  `Fetch.disable`, and a pause on a session nobody owns is continued. `netpin.refreshFetch` is now the one place that
  decides Fetch for pin + rules + guard, on the page and every child.
- **Rules** (`netrules.js`): `host` (exact or `*.example.test`), `regex` (+ `ignoreCase`), `methods`, `notMethods`,
  `match:"*"`, and `continue:true` (ends the rules, on to the pin or the network) — an allow-list is continue rules then
  a catch-all abort. 500 rules (was 40), `intercept append:true`. A tab the page opens inherits its opener's rules and
  guard before it runs (engine/manager.js `#prepareTab` returns `events.inheritFromOpener`; platform-cdp `tabInfo`
  gives `openerTabId`).
- **`browser_network guard`**: fails (`AddressUnreachable`) requests whose host is, or resolves to, 0/8, 10/8, 100.64/10,
  127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.168/16, 198.18/15, ::, ::1, fc00::/7, fe80::/10 (IPv4-mapped included)
  or a `cidrs` range, before any rule, on the page and its children, redirects included. Names are resolved by the daemon
  (`configure({lookup})` → `platform.net.lookup`); the extension refuses literals and localhost only. A rebinding DNS
  can pass it: the egress proxy is the first layer (`gaps.md`).
- **Found live** (Edge 158, the new `wholepage` section of `setup/engine2-livetest.mjs`): a cross-origin frame's
  document and a worker's script are announced on the PARENT session and answered on the child — both were recorded
  without a body (the script without a status), so the replay's frame and worker were empty. An event that matches
  nothing under its own session now joins the entry its request id has elsewhere, and a body is looked for on the
  entry's sessions, then the page and every child. After the fix: two strict replays and a replay from a HAR file render
  the whole page with zero requests at the server (59/59; har, frames, popup, console sections 81/81).
- **`browser_engine delete_profile`** and **`launch ephemeral:true`** (a throw-away profile deleted when the engine stops
  or exits; leftovers swept at daemon start).
- Not in this release: a headless-only node image (no Selkies desktop, no Engine 1). The full image stays the only
  published one; a slim one is the next infrastructure step.
- Docs: `ARCHITECTURE_V2.md` §3.2, `DAEMON_PROTOCOL.md` (files on the browser's machine), `REFERENCE.md`, the network
  guide (rewritten to stay one screen), `gaps.md` (Engine 1 limits, the guard's DNS), `components-extension.md`,
  `regression-memory.md`, `overview.md`. Tests: `seam.test.mjs` "(3.13) record a page once and pin it strict …"; `engine2-livetest.mjs --only wholepage` (fixtures
  in `setup/serve.mjs` `/e2/whole/`).

## 2026-12-03 — tooling and knowledge, no release: cleanup rule; Chocolatey without the choco CLI

**Why.** Old temp folders and Docker test leftovers filled the owner's system drive until the machine crashed; and the
Chocolatey channel needed the `choco` CLI, which is not on the release machines.

- **Cleanup is a rule** (`AGENTS.md`, `working.md` "Testing safely", host `agent-use.md`): at the end of every task an
  agent deletes every temp folder, test profile, package, clone and Docker container, image, volume and build cache it
  made (and closes the tabs and launched browsers it opened), and says what it removed in the report.
- **`setup/channels/channels.mjs` — Chocolatey:** packs the `.nupkg` with `choco` when present, otherwise with Windows
  PowerShell's `System.IO.Packaging` (an OPC package with the nuspec's manifest relationship), removing its helper files
  afterwards, and pushes with `dotnet nuget push`. The nuspec gains `packageSourceUrl` and `docsUrl`; the
  `VERIFICATION.txt` file is gone (the installer is downloaded from the release, which needs none). 3.12.1 was pushed
  this way and is in moderation.
- **Nothing temporary stays on a server** (`AGENTS.md`, `working.md`, `release.md` "Browser nodes on a server"): a
  server running browser nodes reached 94 % disk from build leftovers. After every publish the staging folders, stand-in
  tags, dangling build cache and every node image beyond the running ones plus one previous are removed; the pinned base
  stays (shared layers). The server's nightly update script now does this itself, and its Docker Hub stand-in accepts
  any local `node:<major>*` image (it had failed every night since 3.10.0 for want of a `*-bookworm-slim` tag).
- **Two field findings recorded** (`gaps.md` §8.2), from listing the product on public sites with it: controls inside a
  modal's shadow root reported as covered by the modal's own host (`force:true` worked), and `set_value` of long text
  at the human level running past its deadline.

## 2026-12-02 — v3.12.1: on npm and in the MCP Registry; channel tooling for every catalogue

**Why.** The owner asked for G9BrowserAgent to be listed wherever developers look for an MCP server or a desktop
tool, with each listing following new versions by a script rather than by hand.

- **npm** (`package.json`): no longer `private`; `files` ships only what runs (`daemon/ mcp/ lib/ engine/ runner/
  extension/ bridge/`, 134 files, 1.1 MB packed), `bin.g9browseragent` → `mcp/shim.mjs` so `npx -y g9browseragent`
  starts the shim, `mcpName` for the registry, a description and keywords that say what it is for. Verified: the packed
  tarball installed into an empty folder, its shim started a daemon of its own on a random port with a temporary
  `G9_HOME`, answered `initialize` (1,749-character instructions), `tools/list` (15 tools) and `browser_status`.
- **`server.json`** (new): the official MCP Registry entry `io.github.ImanKari/g9browseragent`, an npm package with stdio
  transport. It is versioned with the rest (AGENTS.md, `working.md` rule 4); `setup/unit/version.test.mjs` checks its
  version, its name against `mcpName`, the 100-character description limit and the `npx` bin.
- **`glama.json`** (new): claims the Glama listing, which had indexed the repository by itself.
- **`setup/channels/channels.mjs`** (new, with its README): renders and publishes npm, the MCP Registry, the Homebrew tap,
  a winget pull request, Chocolatey, the AUR and the two extension stores from a published release's
  `SHA256SUMS.txt`; keys only from the environment; a channel without its key is skipped. The winget manifests pass
  `winget validate`. `release.md` names it as the step after a release.
- README / README.fa: running it with `npx` (Engine 2 out of the box; the package's `extension` folder for Engine 1),
  the registry and Glama listings and the Glama card.

## 2026-12-02 — v3.12.0: the suggestions box is gone; privacy, security and intended use written down

**Why.** G9BrowserAgent is being listed in public catalogues (MCP registries, package managers, browser extension
stores), and the owner decided that nothing may leave a person's machine unless they send it. The temporary
suggestions box of 3.6 was the one exception: on by default, it posted an agent's text with the agent's name and the
project folder's name to the team's server.

- **Removed, completely** (the list `working.md` kept for this): `browser_issue action:"feedback"` and its
  `category` / `tool` properties (`mcp/tools.js`, schema and briefs), rule 6 of the core instructions (the old rule 7
  is now 6), the "Feedback about G9BrowserAgent itself" section of the issues guide (`mcp/guides.js`), the router's
  `#feedback` handler and its dispatch line (`daemon/router.js`), the `feedbackUrl` setting, its validation and the
  `G9_FEEDBACK_URL` override (`daemon/settings.js`; a 3.6–3.11 settings file loses the key at its next save), the
  daemon unit test, and the mentions in README, the skills (`working.md` section, `backlog.md` item 5 resolved,
  host `troubleshooting.md`). An agent that still sends `action:"feedback"` gets the ordinary refusal of an unknown
  enum value. The receiving service on the server is the server owner's to retire.
- **`PRIVACY.md`** (new): nothing is collected; what stays in `G9_HOME` (including the daemon's local log); the only
  outside connections (tested pages, the GitHub update check, the optional Chrome for Testing download); every
  extension permission and why. Required by the extension stores.
- **`SECURITY.md`** (new): private vulnerability reports through GitHub advisories; the trust model in short.
- **README / README.fa: "Intended use"** — a testing and debugging tool for apps you build, own or may test — and
  why human input and the stealth levels exist: human input finds the bugs machine input skips (an overlay or a
  sticky header over a button so a tap never reaches it, hover menus, drag, per-keystroke validation, double
  submits); stealth makes a launched test browser see what users see (apps that behave differently under
  `navigator.webdriver` or headless) and keeps locale and timezone consistent. The same rationale opens
  `docs/HUMANIZE.md` and `docs/STEALTH.md`. The tagline says "test and debug web apps and run their automated tests".
- "Nothing leaves your machine" now also names analytics, crash reports and the local log.

## 2026-12-02 — v3.11.0: the eight reports of the suggestions box after 3.10.0, answered

**Why.** The owner asked for the eight reports left in the suggestions box since 3.10.0 (2026-11-17 … 12-01, all from
claude-code agents on 3.10.0) to be done end to end — code, schemas, guides, tests — released, and the box emptied
(done on the server first; the box itself stays, owner's decision 2026-12-02). Each item names its report.

- **A wait names every way the step can end** (three reports of 2026-11-17, one asked for by the owner after watching
  an agent sit out a 400 s wait while ChatGPT had answered "Image generation failed"; selectors guessed for a chat site
  matched nothing, so "still busy" and "done" looked the same). `extension/tools/navigate.js` `waitAny`: `anyOf:[…]`,
  each entry one condition — text (a "/re/flags" with flags or a regex character is a regex), selector (+gone),
  predicate, ref + state, response, `quiet` (ms with no DOM change and no request start/end), `idle`, `settled`,
  `navigated` — plus `name` and `fail:true`; the shorthands `failText` (a text or list) and `quietMs` beside a single
  condition. The first that matches ends the wait; the result names `matched` {index, kind, name}. A failure ends it
  with `satisfied:false`, `outcome:"failure"`, the `excerpt` around the text and `page` (what it shows) — a result,
  not an error; in a batch it stops the batch with the new code `wait_failed` (a batch step and the batch now carry
  their error's `code`). One look reads every DOM condition in ONE isolated-world evaluation, the network buffer once
  for every response condition, each predicate bounded to 5 s a look. Stall: off when a condition may turn true
  without the page changing (a live predicate, a response, quiet/settled), else as before. Validated before anything
  is waited for (one kind per entry, known keys only, ≤ 12 conditions, at least one success): `bad_argument`.
- **`settled`: a reply that finished, on any site, with no selector of that site** (same reports; the rule of `overview.md` —
  no site in the tools). A region ("page", a CSS selector — its last match —, or a ref) whose text changed and then
  held still for `stableMs` (default 3 s) while no busy indicator is visible anywhere in the page (a visible
  aria-busy, role=progressbar or <progress>, a button named Stop/Cancel/Abort/توقف/لغو; `busy:false` ignores them).
  The region's text stays in the isolated world (a hash per look crosses CDP, not the text); the result is the `text`
  the region GAINED since the wait began (after the common prefix) and its new `images` (src, alt, size) — the answer
  and the generated picture. Live: a streamed reply under a Stop button ended at 3.4 s (the text was stable at 2 s;
  the button left at 3.2 s) with exactly the new words and the one new image.
- **A predicate's guessed selectors are checked** (2026-11-17: `[data-testid=stop-button]` no longer existed).
  `selectorsIn` finds the string literals passed to querySelector(All)/closest/matches; those matching nothing in the
  composed tree at the start come back as `warnings`, and such a predicate stalls after 60 s of the same value on a
  quiet page (`DEAD_SELECTOR_STALL_MS`) unless `stallMs` says otherwise.
- **A wait that gives up says what the page shows now** (2026-11-17, item 6): every timed-out or stalled wait appends
  the URL, title, busy indicators, visible alerts/status lines and the last 300 characters of the text — and the next
  condition to try (an alert's text as `failText`, `settled:"page"` while something is busy).
- **A guide topic "waiting"** (2026-11-17, docs report): every way to end, prefer the page's own state, short slices,
  check before resending, one big upload at a time on chat sites (2026-11-17: three 2 MB PNGs at once stalled
  ChatGPT's upload). Linked from the core (rule 7 now says "a wait names every way the step can end"), act and the
  browser_navigate description; the act guide's wait section moved there.
- **tools/list costs ~5,400 tokens, not ~14,200** (2026-11-20: the definitions cost every session of every agent
  ~14,100 tokens, browser or not). `mcp/tools.js wireTools()` — `constraints-input.md` §4.4: brief tool descriptions (`BRIEFS`), a short
  phrase per argument (`BRIEFS` or `autoBrief`, the first clause), the rare arguments of `ADVANCED` not advertised but
  still accepted, `+N rarer arguments: guide:"tool:<name>"`; `TOOLS` keeps every word for the per-tool reference and
  the strict argument check. `mcp/server.mjs` lists `wireTools()`. The recording and background guides name the
  hidden fields their work needs.
- **Stuck downloads explained; page bytes saved without the download pipeline** (two reports of 2026-11-17: Edge 157
  in Engine 1 kept a script-started blob: `<a download>` as `name.crdownload` with every byte in it and
  `wait_download` said only "timed out"; chat apps' generated images are blob: URLs). `wait_download` (its timeout
  text and `err.downloads`) and `downloads` describe every unfinished download from the browser's LIVE record
  (`downloads.status` in both platforms: `chrome.downloads.search`; Engine 2's last `Browser.downloadProgress`):
  `state`, `paused`, `canResume`, `danger`, `error`, bytes, target, `noBytesForMs` and `stuck {cause, hint}` (failed,
  dangerous, scanning, paused, no_target — a Save As or the automatic-downloads permission —, unfinalised, finishing,
  stalled, receiving), and the text itself says how to take the bytes with `action:"fetch"`; a lost completion is
  caught up from the live record. `recoverPartial:true` hands a download whose bytes all arrived but that has not
  been finalised for 3 s to the daemon (`daemon/partial.js`, router `#finishFiles`): it copies the `.crdownload`
  (`<target>.crdownload`, `<stem>.crdownload`, or exactly one size-matching `Unconfirmed N.crdownload` — never
  another file's partial, never a guess) to the final name or `savePath`, verifies the copy by sha256, never
  overwrites (" (2)"), and returns `recovery {…}`; `removePartial:true` deletes the partial only after a verified
  copy; a dangerous or scanning file is never recovered ("Keep" is the person's). `browser_network action:"fetch"`
  also takes an element (`ref` or `selector`, exactly one match): img/video/audio `currentSrc`/`src`/poster,
  a/area/link `href`, object `data`, a `<canvas>` as PNG, an `<svg>`, a CSS `background-image`, the single image
  inside a wrapper. data: URLs are decoded with no request; blob: URLs are read in G9's isolated world of the
  element's frame — measured to work, so the 3.5 main-world fallback is now skipped at stealth and for element
  sources (`constraints-control.md` §4.7–4.8, R4); an img whose blob: URL was revoked returns its pixels as PNG (`reencoded:true`, said so).
  Selectors are queried in the isolated world, not through DOM node ids (a concurrent `DOM.getDocument` renumbered
  them once in the live run and the wrong element was read). Not reproduced: a stuck download in a real Engine 1
  Edge (the reasons are proven over the chrome stub, the recovery in the daemon suite).
- **Per-engine capture health** (2026-11-20: the shared launched-1, three days up, stopped producing screenshots for
  every tab — "The page renders no frames" 2×45 s — while requestAnimationFrame ran at ~43 fps; a fresh engine
  captured the same page). A screenshot that never arrives although the page is visible and in front now carries code
  `capture_stuck` and the page's MEASURED rAF rate (`extension/tools/capture.js`; the old sentence was never
  measured). `daemon/capture-health.js` counts these per ENGINE: `capture:"unhealthy"` after stuck captures on 2
  distinct tabs within 30 min, or a failed self-check — `platform-cdp probeCapture` via `EngineManager.probeCapture`:
  a tiny page in a throw-away browser context (never a tab), plus `Browser.getVersion` and the GPU feature status;
  headless engines only (a `hidden:true` page never captured in 10 s; ~1.3 s measured on Edge and Chrome 158). The
  first stuck capture on a launched engine runs the self-check (a pass says "this tab, not the engine: close and
  reopen it"); while unhealthy, a screenshot runs the self-check first and fails in seconds with `capture_broken`,
  naming the way out (`browser_engine action:"launch" profileFrom:"<profile>"`, or the owner restarts it; never stop
  a shared engine). A successful capture clears the mark. Engine rows (`browser_status`, `browser_engine list`) carry
  `capture`/`captureHealth`; status adds `captureUnhealthy` and a hint. No automatic recovery: none was verifiable,
  and the real failure was not reproduced (the bookkeeping is proven with fakes, the self-check live on Edge).
- **Other extensions' own pages, opt-in** (2026-11-18: a node's VPN extension comes back disconnected after every
  container restart, and its popup was "a browser-internal page that cannot be controlled"). New setting
  `controlExtensions` (default `[]`; 32-letter ids or `"*"`, validated by name; the owner's, never an agent's). It
  reaches the tool layer as `caller.controlExtensions` and through `EngineManager #configure`; `tools/tabs.js
  isAttachable` allows only listed `chrome-extension://<id>` pages — never G9BrowserAgent's own (the panel holds
  Stop/Resume), never `chrome://`. The refusal, code `extension_page`, names the id to add. **Measured 2026-12-02**
  (headless, temp profiles, two test extensions): a launched engine's pipe drove such a page (evaluate, a trusted
  click, a screenshot) with no extra switch on Edge 158.0.4370.45 and CfT 153.0.8010.52 (Chrome 158 measured only
  with `--enable-unsafe-extension-debugging`, which loading the test extension needed); `chrome.debugger` (Engine
  1) was refused — "Cannot access a chrome-extension:// URL of different extension" — everywhere except CfT with
  `--extensions-on-chrome-urls`; `--silent-debugger-extension-api` changed nothing. `lib/cdp.js` turns that refusal
  into the guidance (a launched engine, or the node's switch). The browser node's `g9-chromium` adds
  `--extensions-on-chrome-urls` only while the list is non-empty (that switch also lets the node's other extensions
  script `chrome://` pages — hence opt-in; the node's Debian Chromium was not measured). `browser_status
  controlExtensions {allowed, inThisEngine}` comes from the new seam method `debugger.extensionTargets`. `security.md` §5 records
  the decision.
- **Version skew named on the failing call** (2026-12-01: `wait response:` "refused in 3.10.0" — the daemon was
  3.10.0, the person's extension still 3.9.x, and Engine 1 runs the extension's own tool code). Every error of a call
  relayed to an extension of another version now ends with "This tab is in the extension vX while the daemon is vY:
  the extension ran its own (older) tool code. Reload the extension…", plus the arguments the call carried that are
  newer than that extension (`daemon/skew.js ARGUMENTS_SINCE`, read off the released `mcp/tools.js`; `working.md`).
  The first successful relayed call per agent connection and extension version carries a `notice`.
- **The independent review of this release's wait code** (a read-only reviewer, before release) found and this
  release fixed: a predicate's "dead selector" counted at the START flagged every "wait until #result appears" and
  turned its stall on — now the selectors still matching nothing when the wait ENDS are named, and a predicate never
  stalls unless asked; `settled:true` beside a selector or ref dropped it silently — it is now the region; a reply
  already complete before the wait could never settle — `requireChange:false`; a busy indicator unrelated to the step
  held `settled` to the deadline with no way out named — the timeout names `busy:false`, now advertised; a ref region
  in an out-of-process frame read the wrong world — it is read through its own node (`callInWorld`); two waits on one
  tab shared one state slot — a map per wait id; page reads made while reporting (summary, excerpt, cleanup) are
  bounded to 3 s and predicates are not started past the deadline, so a wait on a stuck renderer reports instead of
  timing out the call; `navigated` takes `from` (the URL before the click); "/home/ims" is no longer a regex; a batch
  validates its waits' conditions before step 1 and carries delivery codes (`codeFor`); the self-test's escape scan
  caught a regex inside a template literal in batch.js.

**Tests.** `setup/extensiontest.mjs` (3.11) wait conditions: building, validation, regexes, `selectorsIn`,
`describePage`, the look expression parses. `setup/engine2-livetest.mjs` `sectionWaitAny` (inside launch): failText
ends at 0.8 s of a 30 s wait with the excerpt; settled waits out the Stop button and returns only the new words and
the new image; quietMs; navigated on pushState; a dead selector's warning and stall; the page summary on a timeout; a
batch stopped with `wait_failed` and the page's words quoted; requireChange:false and settled:true + selector; a two-kind condition refused — launch section 44/0. `savebytes` 58/0 (a blob URL, a ref, a selector, an `<a download>` blob, a canvas, a background image, data:, a revoked blob image, refusals, Engine 2's blob download by sha256, the timeout hint, no main-world globals). `extpage` 53/0 (refused unlisted with the id named; listed: snapshot, a trusted click, a screenshot, status; another id listed: refused again). `setup/unit/downloads.test.mjs` new (5); daemon 132 (capture-health bookkeeping and the router with a fake self-check, controlExtensions validation and `tabs.js`, skew, partial recovery); platform-cdp 35 (`probeCapture` live on Edge: no tab or context left); docker 6 (the conditional switch); self-test 139 (the skew notice over a real connection). `setup/unit/guides.test.mjs`:
tools/list ≤ 6,000 tokens (measured 5,397; the full schemas 14,191), every advertised argument real with the same
enum and default, every hidden one accepted and in the reference, every BRIEFS key real.

## 2026-11-17 — v3.10.0: every report in the suggestions box, answered

**Why.** The owner asked for everything still open in the suggestions box (seven reports, 2026-11-07 … 11-16) and in the
five agents' reports of 2026-11-17 to be done, then removed from the box. Each item below names its report.

- **Waits that cannot succeed end in seconds** (VirusTotal, 2026-11-07: a text wait polled 445 times for ten minutes
  while the score was on screen, inside nested shadow roots). `extension/tools/navigate.js`: `text:` and `selector:`
  search the composed tree — the document, every open shadow root, same-origin frames — in G9BrowserAgent's isolated
  world (`DEEP_SOURCE`, `presenceExpression`). A text/selector/ref wait whose page has had no DOM change (shadow roots
  observed too) and no request start or end for `stallMs` (default 30 s; off for a predicate unless given; 0 = never)
  ends with code `stalled` (`extension/lib/errcode.js`) and the hint to look with a snapshot. `response:"<url part>|/re/"`
  waits for a request the page makes — one that started up to 10 s before the wait counts (`RESPONSE_LOOKBACK_MS`: the click that sent it ran just before, calls on a tab run one at a time; live, "only after the wait" missed it), and `responseRegex` takes "/api/missing" for a URL part, not a regex with flags "missing". Results carry `polls`, `quietForMs`, `pendingRequests`. A
  predicate's timeout says it does not see shadow roots; its value now returns up to 64 KB (`PREDICATE_VALUE_MAX`,
  was 2,000 characters — 2026-11-16).
- **Scripts that survive reloads** (UI review, 2026-11-07): `browser_console action:"inject" name expression runNow` /
  `injected` / `uninject` (`extension/tools/inject.js`, `Page.addScriptToEvaluateOnNewDocument`, main world, kept per
  tab in session storage, dropped with the tab). `expressionFile` (an absolute path on the daemon's machine, ≤ 1 MB):
  `daemon/router.js expressionFromFile` reads it before the call reaches an engine, for evaluate and inject.
- **A hidden page says so** (2026-11-07: a headless tab behind a page-opened one drew no frames while evaluations
  answered): evaluate and `browser_tabs focus` results carry `painting:false, visibility:"hidden"` when the page is
  hidden (`paintingState`); Engine 2's focus also sends `Page.bringToFront`.
- **After a daemon restart** (2026-11-07, and the restarts of 11-17): `daemon/survivors.js` writes the launched
  engines and their tabs (url, title, owner) to `G9_HOME/state/launched.json` every 15 s and at stop; the next daemon
  tells each reconnecting agent (by its previous agentId or identity) what it lost, once (`daemonRestarted` on its
  next result, `you.lostOnRestart` in status), and `browser_tabs action:"restore"` relaunches those profiles and reopens
  the pages, old id → new.
- **Why is it slow?** (2026-11-16): `browser_status` `load` — calls running (the longest: tool, agent, tab, how long),
  calls waiting per tab (`registry.queueDepth`), the last minute's count, average and slowest (`CallLog.load`), and a
  note when one call or one tab holds others up.
- **A signed-in browser per agent** (2026-11-16): `browser_engine launch profileFrom:"<profile>"`
  (`EngineManager.launchFromProfile`): the source's cookies from the engine running it, or a short headless launch of
  it, set into a profile of the agent's own (`profile`, default `<source>-<n>`); `engine/profile.js cookieParams`
  (persistent cookies keep their expiry). Local storage is not copied.
- **Service accounts** (2026-11-07, items 2–4): `lib/runtime.mjs serviceAccount()` — Windows SYSTEM or root on
  macOS/Linux; the shim's rule of 3.9.6 now covers root; `/health` and `browser_status` say `serviceAccount`, the daemon
  logs a warning at start, and the desktop's data-folder notice names the one-button way back ("Shut down daemon").
- **From the agents' reports of 2026-11-17**: a CDP timeout on a renderer-bound command (Runtime, Accessibility, DOM,
  a screenshot, input) says the page itself is hung or saturated and to reopen the tab; an awaited evaluate that held
  the tab over 30 s says so and points at `job:true`; `browser_tabs open newWindow:true` opens straight into a window
  of its own in the person's browser. (Per-engine queues, a watchdog for status, fair scheduling: the 3.9.6 fix was the
  cause — calls on one tab run one at a time, other tabs and engines never waited on each other.)
- **Guides** (`mcp/guides.js`): act — the fastest correct "done" signal ranked, shadow roots, `stalled`, `response`;
  console — inject, expressionFile, painting; sharing — `load`, restore, a signed-in profile of one's own; limits —
  result caps, injected scripts' life, service accounts.
- **Tests**: `setup/extensiontest.mjs` +3 (inject, expressionFile, responseRegex), 119/119; `setup/unit/survivors.test.mjs` (new, 3);
  `setup/unit/engine.test.mjs` (cookieParams); `setup/unit/runtime.test.mjs` (serviceAccount); `setup/unit/daemon.test.mjs`
  (restore in the action list); `setup/engine2-livetest.mjs`: shadow-root text/selector waits, a stalled wait ending
  early, `wait response:`, `launch profileFrom` with the source stopped — Engine 2 live suite 379 passed, 0 failed.
- **The suggestions box** was emptied of the seven reports once this release was published.

## 2026-11-17 — v3.9.6: several agents at once no longer stall the daemon; a SYSTEM client never starts it

**Why.** Five agents on the owner's PC (ChatGPT tabs in the person's Edge, a Blazor app whose server restarted, two
launched engines) reported the same thing on 2026-11-16/17: every call — `browser_status` and `browser_issue` included —
"did not answer within 150 s" (up to 345 s), and the work HAD run (a navigation done, a tab opened, a message typed);
it answered late or never. Measured on the hung daemon through the Node inspector: its JS was not blocked in a
syscall — a 5-second CPU profile was 96% `clone` (`daemon/storage.js`), called from `extension/tools/observe.js`, one
core at 100%, and not even GET /health answered. Every console and network event of every tab was its own
read-modify-write of that tab's whole buffer through the shared `serialize()` chain: `storage.get` copies the buffer,
`storage.set` copies it again (chrome.storage semantics), so 400 records with their headers were JSON-copied twice per
event. The daemon's session store is in memory, so the chain ran on microtasks only and never gave the event loop a
turn; a busy page's burst of events kept it there for minutes. The same daemon had been started by a node agent's
service (session 0, Windows SYSTEM) at boot: its shim found no daemon and started one as SYSTEM, which every agent of
the person then used (Edge exits 1002 there, downloads went to the SYSTEM profile, a headed browser opens on no desktop).

- **`extension/tools/observe.js`**: events are queued per tab and written as ONE batch — one read, one write — from a
  `setTimeout`, so the loop runs between batches; `writeConsole` / `writeNetwork` apply a batch (the create-only rule
  of `requestWillBeSent` kept). Every reader (`consoleLog`, `network`, `networkDetail`, `har`) and `pruneToLoader`
  settle the tab's batch first; `clearBuffers` drops it. Both engines run this code.
- **`mcp/link.mjs`**: a client running as the Windows SYSTEM account connects to a daemon but never starts one
  (`systemMayStartDaemon`; `G9_ALLOW_SYSTEM_DAEMON=1` allows it); with none running it says why and what to do. The
  shim's timeout now says the call may still have run and to check `browser_status calls:true` before repeating it.
  **`lib/runtime.mjs`**: `runsAsWindowsSystem` moved here (re-exported by `engine/launch.js`).
- **`mcp/tools.js`** INSTRUCTIONS rule 7 (1,757 characters, under the 2,048 cut): other agents share the daemon — long
  JavaScript as `evaluate job:true`, long waits in steps of at most 60 s, a timed-out call checked before it is repeated.
  The agents' reports showed they had never seen `job:true` in a guide.
- **From the suggestions box** (seven reports since 2026-11-07, read through the gate; one of them, 11-07, had already
  named the SYSTEM shim): `browser_interact action:"scroll"` applies `modifiers` to every wheel notch at both levels
  (Shift + wheel arrived with `shiftKey` false and still said delivered); `browser_emulate reducedMotion:"reduce" |
  "no-preference"` (one `setEmulatedMedia` call with `colorScheme`, which it replaces). Left for later: shadow-aware
  `wait text:` and stall detection, a script kept across reloads and `expressionFile`, a `painting:false` flag for a
  headless tab that draws no frames, launched engines brought back after a daemon restart, queue depth in
  `browser_status`, one signed-in profile per agent.
- **Tests**: `setup/extensiontest.mjs` +3 (3,000 events in one turn are at most two writes, the caps and the console
  numbering hold; a reader sees the same turn's events, a cleared tab's batch is dropped; reducedMotion with
  colorScheme in one call), 116/116; `setup/unit/interaction.test.mjs` +1 (Shift on every notch, human and off);
  `setup/unit/runtime.test.mjs` +1 (a SYSTEM client may not start a daemon unless allowed). Engine 2 live suite on
  real headless Edge: 373 passed, 0 failed.
- **On the owner's PC**: the hung SYSTEM daemon (pid 10464) and its shim were stopped through g9node; the desktop app
  started the person's own daemon at once. The node's MCP entry for G9BrowserAgent stays: from 3.9.6 its shim only
  connects (G9ServerManager may point it at an HTTP endpoint, or start it as the signed-in user, later).

## 2026-11-05 — v3.9.5: a visible assertion can wait for what appears a moment later

**Why.** Since 3.9.4 a settled click gets no second idle wait, so a step right after it runs sooner. A control the app
draws a moment AFTER settling (a notice shown when an offline request fails) was asserted before it existed: an app's
read-only flow failed after 0.9 s with the notice drawn on its screenshot.

- **`runner/drivers/device.mjs`** `assert` `visible`: with `waitBudgetMs` the control is first waited for on the device
  (`ui.waitFor`, in slices, the off-path guard between them), then read with `ui.find`. Without it nothing changes: the
  read is immediate, as before.
- **Tests**: `setup/unit/device-steps.test.mjs` +1 (no budget = one `ui.find`; a budget = `ui.waitFor` then `ui.find`).
- **Proven on a device**: the flow above with `waitBudgetMs: 15000` on that step passed twice (the wait took 0.1 s), and
  an app's 13-flow read-only suite passed 13 of 13 in 105 s.

## 2026-11-05 — v3.9.4 (published as 3.9.5): a device suite 2.5 times faster; where a flow's time goes

**Why.** An app's read-only suite of 13 flows took 278 s, and the steps' own times added up to 100 s: the rest was
invisible. Measured per step, a click took 1.3 s of wall time for 0.65 s on the device.

- **`runner/drivers/device.mjs`** `derailment()` (the off-path check after every step) asked `ui.snapshot` for EVERY
  control on screen to find an error screen; it now passes `prefixes` (the profile's `errorScreens`) so only those are
  measured, and skips the snapshot when the profile names none. An older bridge ignores `prefixes` (as before).
  `actuate`: an answer that says `settled: true` gets no second idle wait from the runner.
- **`runner/g9.mjs`**: every device step carries `wallMs` (the runner's own time for it, waits included; `durationMs`
  may be the device's) and every flow `phasesMs {before, steps, after}`.
- **Measured** (an Android emulator, the same 13 flows): 278 s → 112 s, all PASS; the idle assertions 68 s → 6 s, a
  click 1308 → 761 ms of wall time. An error screen is still caught (the filtered snapshot finds it).
- **`runner/drivers/device.mjs`** (3.9.3): a protocol-2 bridge's command route is `/pilot`; `/qa` is its old name.

## 2026-11-04 — v3.9.2 (published as 3.9.5): `capture` — what the app chose becomes a variable; a bridge step's own budget

**Why.** A write flow that MAKES something (a drawing) has to reach it later by an id the app chose while the flow ran;
and a bridge step that waits on the app itself (a sync run, a phase) was cut at the driver's 30 s.

- **`runner/drivers/device.mjs`** `captureInto(variables, capture, outcome)`: a step's `capture: {"name": "dot.path"}`
  takes values from its answer (`result` first) into the flow's variables, for the LATER steps' `{{name}}`. A path that
  finds nothing (or an object) fails the step by name, so no step runs with `{{name}}` literally. A `bridge` step takes
  `waitBudgetMs` (at most 120 s) as its command's time limit.
- **`runner/g9.mjs`**: the device loop applies `capture` after a passed step (before secrets are masked).
- **Tests**: `setup/unit/device-preconditions.test.mjs` +1 (capture: a value, a missing path, an object, a bad name).
  The suite: 822 pass; `engine` and `platform-cdp` fail the same way without this change.
- **Proven on a device**: an app's write flow on the Android emulator makes a drawing, cuts the network while it is
  being sent, sends again, captures the drawing's id from a bridge answer and deletes it by `MapAnnotationRow.{{id}}`:
  44/44 steps, PASS twice in a row.

## 2026-11-04 — v3.9 (published as 3.9.5): savepoints, permissions and the OS as preconditions; `@write` flows bracketed; a flow file as the target; `--progress`

**Why.** A flow's start state often lives in the app's DATA (signed in, a site downloaded, a half-sent change), not in
anything a bridge command sets; a flow that writes leaves the data changed with no way back; and an agent's flow (or
an MCP server's `pilot_flow`) is a file, not a library entry — the runner refused it ("Nothing matched").

- **`runner/drivers/device.mjs`** `applyPreconditions`: `savepoint: "<name>"` FIRST (it replaces the data and
  restarts the app) through the device profile's own tool — the runner knows no savepoint format;
  `permissions: { grant: [..], revoke: [..] }` (`pm grant|revoke`) and `os: { appearance, fontScale }` (`cmd uimode
  night`, `settings … font_scale`), each put back as it WAS (read first), newest first. Over a `--device-url` (no adb)
  permissions/os are refused with the reason. `savepoint(verb, name)` fills `{name} {package} {serial} {port}` in
  `devices.<id>.savepoint.save|load` (`lib/devices.mjs` keeps it), runs it from the project's folder with `ADB` set to
  the runner's adb, then waits for the app's bridge again (a save stops the app too).
- **`runner/g9.mjs`**: a flow tagged `@write` takes `<flow>.before` before its preconditions and `<flow>.after` after
  its undo when the profile names a savepoint tool — the report keeps `savepoints: {before, after}` (or why not); a
  failed save is logged, never fatal. A `*.json` target that exists is that one FlowSpec (validated like the library's).
  `--progress` prints `· step n/m (action)` after each passed step (an MCP server turns them into progress notifications).
- **Tests**: `setup/unit/device-preconditions.test.mjs` +1 (a savepoint load from the profile's command, first, from
  the project folder; a save; a bad name; no tool / no adb refused). The suite: 820 pass; `engine` and `platform-cdp`
  fail the same way without this change (they need a browser engine).
- **Proven on a device**: a Lynx app on the Android emulator — a `@write` flow with `savepoint`, `permissions.grant`
  (a permission the app did not have) and `os` (dark, 1.15): before/after savepoints taken (470 MB each, ~25 s),
  PASS, and after it the theme, the text size and the permission were back as they were.

## 2026-11-04 — v3.8.13: `--device-url` — a device bridge at an address, no adb

The device path always chose its target through the local adb and forwarded the port; a phone cabled to ANOTHER machine
(a lab Mac, reached through a relay) or a simulator was out of reach although its bridge answered on an address.
`--device-url http://host:port` (runner/g9.mjs → `deviceUrlFor` in drivers/device.mjs) gives the driver `serial: false`
and that host and port: no adb, no forward, no package guard by process — the hello's own package check still runs.
Proven: a Lynx app on a real Android phone cabled to the lab Mac, reached from the PC at 127.0.0.1:18797 through a
relay, all device flows of a round. Tests: device-steps (+2: the option's parsing and refusals; a driver on an address).

## 2026-11-04 — v3.8.12: a failure bundle's trace says it is the failure

The 3.8.11 bundle took its trace with `trace.capture {reason: <the step's error>}`; an explainer then read it as a trace
taken on request ("not a failure"). The reason is now `flow failed: step <n> (<action>): <error>` (runner/g9.mjs), which
the app pilot's explainer recognises (`g9pilot trace --file <report>/failures/<flow>.trace.json` writes the static viewer
beside it). Offline unit run unchanged.

## 2026-11-04 — v3.8.11: the failure bundle of a device flow

**Why.** A failed device step said what it expected; the state the app was in had to be pieced together afterwards
from a log on the device, when the device was still there and nothing had moved since. A protocol-2 bridge keeps a
black box and answers `trace.capture` with all of it at once.

- **`runner/drivers/device.mjs`** `failureBundle(flowId, reason)`: `trace.capture { reason }` → `<report>/failures/
  <flow>.trace.json`, `ui.screenshot` → `<report>/failures/<flow>.jpg`, and `summarizeTrace(trace, { since })` — the busy
  reasons, the last warnings and errors the app logged, the failed requests — limited to the time since the flow
  began (`prepareFlow` notes it; device clock corrected, 1 s of slack), so an earlier flow's failures do not appear.
  A bridge without one or both gives what it has; null when it has neither, or when the run keeps no files.
- **`runner/g9.mjs`**: taken when a flow failed, BEFORE its preconditions are undone (the state as it was); kept on
  the flow as `failure { trace, screenshot, summary }` with paths relative to the report.
- **`runner/report.mjs`**: «بسته‌ی شکست» — the screen, the summary lines and a link to the trace.
- **Tests**: `setup/unit/device-failure.test.mjs` (3: both files and the summary; a bridge with neither and a run with
  no folder give null; the summary's filters, the flow's time window).
- **Proven on a device**: a Lynx app on the Android emulator, a flow failing on purpose: the trace (`T-4`) and the
  screen kept, the summary empty of the previous flow's cut requests once limited to the flow's own time.

## 2026-11-04 — v3.8.10: a device flow builds its own start state (`preconditions`)

**Why.** A flow assumed the state the one before it left. One failure (a network left cut, a clock left moved, a flag
left on) broke every later flow of the run — seen again and again in device rounds. A protocol-2 bridge can set those
states itself (`net.shape`, `clock.set`, `state.seed`, `flags.set`); the flow format had no place to ask for them.

- **`runner/drivers/device.mjs`** `applyPreconditions(pre)` / `undoPreconditions()`:
  `net: "offline" | [net.shape rules]`, `clock: { offsetMs | at }`, `seed: n`, `flags: { name: value }`,
  `bridge: [{ command, args }]` (anything else the app's bridge offers, such as a theme or a language), `cleanup:
  [{ command, args }]` (run after the flow). Sent in that order, then one settle wait; the first refused command
  stops it with `precondition <command> failed: …`. The undo (`net.shape {clear}`, `clock.reset`, `state.seed {off}`,
  `flags.set {value: null}`, newest first, then `cleanup`) runs after the flow even when it failed, and covers only
  what was really set. An unknown key is refused before anything is sent.
- **`runner/g9.mjs`**: applied after the event stream opens, before step 1; a failed precondition is a step 0
  `preconditions` that fails the flow as `FAIL_AUTOMATION` (setup, not the product) and runs no step; an undo that
  did not go through is logged and kept on the flow as `undoProblems`.
- **Tests**: `setup/unit/device-preconditions.test.mjs` (3: every kind in order and undone newest first with the
  cleanup, a second undo empty; an unknown key and a malformed net refused with nothing sent; a refused command stops
  there and only what was set comes back).
- **Proven on a device**: a Lynx app on the Android emulator — a flow with `net: "offline"`, a seed and a flag opens a
  page and refreshes it, gets the app's `net.shaped` event and its offline notice (15 s budget), and the next flow,
  with the network back, passes. The first run found that one page of the app fetched outside the app's HTTP door, so
  the cut did not reach it — fixed in the app.

## 2026-11-04 — v3.8.9: longPress, swipe, scroll, screenshot and expectEvent on a device

**Why.** A device flow could tap, type, pick and assert, but not hold a finger on a control, drag a list or a card,
keep a picture of what it saw, or say «after Save, the app said "saved"». The last is the strongest check a flow can
make about a write — the app's own announcement, not a guess from the screen — and a protocol-2 bridge already
streams those announcements (`GET /pilot/events`); the runner never read them.

- **`runner/drivers/device.mjs`**:
  - `longPress { target, durationMs? }` → `ui.longPress`; `swipe { target?, direction, distance?, durationMs? }` →
    `ui.swipe` with `direction` = where the finger goes; `scroll { target?, direction }` → the same drag the other way
    (scroll down = finger up), the way a person says it. All three settle like every action (`ui.waitIdle`).
  - `screenshot { name? }` → `ui.screenshot` (the app's JPEG), written to `<report>/screens/<time>-<name>.jpg`; the
    step result names the file and the HTML report shows the pictures under «عکس‌های فلو». Evidence, not a
    comparison: a lossless reference check is a G9AppPilot `visual check`.
  - `expectEvent { kind, match?, within? }`: `prepareFlow(flow)` opens the event stream when a flow has such a step
    (signed like a command when the bridge asks), `endFlow()` closes it. The step passes on an event of that kind
    raised since the step BEFORE it began (device time corrected by the known skew, 1 s of slack), whose data holds
    every `match` field (text = contains, objects nested); otherwise it waits up to `within` ms (5 000). An event
    from before the flow never counts; a miss names what WAS seen. A protocol-1 bridge answers with its reason.
- **`runner/g9.mjs`**: the five actions are valid device actions; the driver gets `artifactsDir`; `prepareFlow` /
  `endFlow` around each flow.
- **`runner/report.mjs`**: a flow's screenshots.
- **`docs/DEVICE_BRIDGE.md`**: `ui.longPress`, `ui.swipe`, `ui.screenshot` and the event stream in the tables.
- **Tests**: `setup/unit/device-steps.test.mjs` (5: the wire of longPress/swipe/scroll, a bad direction, a missing
  target; the picture kept or not; an event of the step before found, one from before the flow not, a non-match
  naming what was seen; a bridge without a stream; the SSE block and the matcher). `device.test.mjs` used `swipe` as
  its example of an unknown action — now `teleport`. `device-noticed.test.mjs` (3.8.8) listened on an OS-chosen port
  against rule 7 — moved to 18000–18999 like the rest.
- **Proven on a device**: a Lynx app on the Android emulator (G9AppPilot `ui.swipe` added for it): see the entry's
  numbers in the commit message.

## 2026-11-04 — v3.8.8: a device flow reports what the app's own checks noticed

**Why.** A flow asserts what its author thought of. An app built with an always-awake checker (G9AppPilot's oracles:
an uncaught JS error or rejection, an error log line, a busy reason that never cleared, a control with no name, a
string key drawn instead of its text, a control drawn off screen) notices more, on every screen the flow passes —
but until now nobody asked it. On the first run against such an app the runner found nothing new, which is the
point: the report now says so, per flow, instead of staying silent.

- **`runner/drivers/device.mjs`** `noticed(since)`: one `oracle.list {since}` call (8 s); the answer is
  `{ last, violations }`. A bridge without the command, an older build or a failed call answers `null`, and nothing
  else changes.
- **`runner/g9.mjs`**: before a flow's steps the runner reads where the checks stand
  (`noticed(Number.MAX_SAFE_INTEGER)` returns only the current number), and after them what came since. Each one is
  logged `⚠ noticed (<severity>): <rule> — <message>` and kept on the flow as `noticed: [{ rule, severity, key,
  message, count }]` (key 200, message 300 characters). A finding there is something to read, not a failed step: the
  flow's verdict is still its steps'.
- **`runner/report.mjs`**: a flow with `noticed` gets the section «آنچه بررسی‌های خود اپ دید» (what the app's own
  checks saw).
- **`docs/DEVICE_BRIDGE.md`**: `oracle.list` in the command table.
- **Tests**: `setup/unit/device-noticed.test.mjs` (2: the answer read from a bridge that has the command; `null`
  from one without it). The whole unit run: 806 passed, the live-browser suites skipped; with them, the two
  live-Edge cases of `engine` and `platform-cdp` fail on this PC exactly as they did on 3.8.7 unchanged.

## 2026-11-04 — v3.8.7: the host watch — a local server under test that eats the machine's memory is named

**Why.** The owner's workstation slowed down after one to five hours of agent work and applications crashed; Task
Manager showed a "Node.js JavaScript Runtime" at 7–20 GB, and Windows' low-memory diagnosis (System log, event 2004)
named `node.exe` at 51–109 GB of commit on 2026-10-28, 10-29, 10-30 and 11-03. **It was not G9BrowserAgent**: the
daemon log has no daemon at all from 10-23 to 11-03 19:31, the span of every one of those events, and an installed
daemon runs as `G9BrowserAgent.exe` (only a shim configured with `node` starts a daemon that shows as Node.js). It was
a Vite dev server an agent had started for the project under test: a `vite build` rewrote the `build/` folder that
`vite dev` watched, and from then on Windows reported ~2,200 `rename` events a second for that folder (the event's file
name was the folder's own `\\?\` path, so chokidar never settled — measured with a logpoint through the Node inspector);
the server grew ~100 MB a minute with no client connected, its JS heap at 110 MB (the growth was native). Excluding the
build output from the dev server's watch (`server.watch.ignored`) ended it: 333 watchers instead of 721, and twenty
create/delete cycles inside `build/` cost 63 ms of CPU. That fix belongs to the project; what G9BrowserAgent can do is
notice, because it knows which local servers its agents test.

- **`daemon/hostwatch.js`** (new): every `http(s)://localhost|127.x|[::1]:port` an agent passes (`url`) or lands on
  (a result's `url`) is remembered for six hours. Every two minutes, while such a port is known, the listening process
  is found and its memory read — `netstat -ano` + `tasklist` on Windows (listening = foreign `*:0`, so no localized
  state word; ~2 s, asynchronous), `ss -ltnpH` + `/proc/<pid>/status` on Linux, `lsof` + `ps` on macOS — and the
  daemon's own RSS. A process at `limitMb` or more, or growing at `growthMbPerHour` or more over ten minutes or more
  (and above 1 GB), is a warning: logged once per level, listed in `browser_status` as `hostWarnings`, and attached
  once to every agent's next result as `hostWarning`, with the likely cause and the fix. Nothing is stopped. A new pid
  on the port (a restart) starts a new history.
- **`daemon/settings.js`**: `hostWatch { limitMb: 4096, growthMbPerHour: 2048 }`; 0 turns a check off, both 0 the watch.
- **`daemon/router.js`** `#withHostWarning` (around every dispatched call), `#status` `hostWarnings`;
  **`daemon/daemon.js`** starts and stops it.
- **Tests**: `setup/unit/hostwatch.test.mjs` (9: loopback ports only; netstat in another language; tasklist digits in
  any locale; ss and lsof; growth over ten minutes; nothing probed before a local server is used; a 6 GB/h server
  warned once, a restarted one not; over the limit, the daemon itself, and off; the setting). The real probe on the
  owner's PC found the looping dev server (pid 54280, 3.2 GB) and the daemon in 2.2 s.
- **`setup/extensiontest.mjs`**: the source scan of the device driver's `command()` read a fixed 900 characters, and
  3.8.3's signing code had pushed the transport line (`AbortSignal.timeout(timeoutMs + 5_000)`) past them, so the
  extension suite failed since 3.8.3 with correct code; it now reads the whole method. 113/113.
- **The suggestions box** was read through the gate on 2026-11-04: empty since it was emptied on 10-21. Rules item 9
  still stands — ask the owner whether to remove it.

## 2026-11-03 — v3.8.6: a key signs only a bridge that asks

**Why.** A lab machine hands its key to every device lane through the environment; a protocol-1 bridge (no app id, no
`signatureRequired`) then received signature headers that meant nothing.

- **`runner/drivers/device.mjs`**: the headers go only to a bridge whose hello says `signatureRequired`.
- **Tests**: `device-signing.test.mjs` (10: an environment key and an unsigned bridge — no signature).

## 2026-11-03 — v3.8.5: the `bridge` setup step

**Why.** A flow that starts where no person's path leads (a developer menu, a mock, a feature flag) said so only in its
description, and failed at its first step whenever the suite had not happened to leave that state behind.

- **`runner/drivers/device.mjs`**: `{action: "bridge", command, args}` sends one bridge command; its result carries
  `setup: true` (it is not a user action). Without `command` the step is refused by name.
- **`runner/g9.mjs`**: the device validator knows the action. **Tests**: `device-signing.test.mjs` (9).
  **Docs**: runner/README.md.

## 2026-11-03 — v3.8.4: a lab's own signing key; `stopOn: "never"`

**Why.** A lab machine signs with ITS key, not the person's named in the project's device profile: 3.8.3 took the key from
`G9_SECRET_DEVICE_SIGNING_KEY` but the kid from the profile, so a lab key went out under the person's kid and the bridge
refused it (`SIG_INVALID`). And a suite file that said `"stopOn": "never"` — what a missing `stopOn` means — was refused
as unknown.

- **`runner/drivers/signing.mjs`**: a key from the environment names its own kid in `G9_DEVICE_SIGNING_KID`; the profile's
  kid stays the profile key's.
- **`runner/g9.mjs`** `suiteRules`: `"stopOn": "never"` runs every selected flow (as no `stopOn`); a derailed app still
  stops the suite.
- **Tests**: `device-signing.test.mjs` (8: the kid override). **Docs**: runner/README.md «Suites».

## 2026-11-03 — v3.8.3: signed device bridges

**Why.** A device bridge that can tap, type and read an app's data is a door; an app that wants it open on more
than the loopback (a second phone app on the device, a lab that reaches the phone over the network) needs every
request to prove who sent it. Protocol 2 does that with a signature per request; the app holds only public keys.

- **`runner/drivers/signing.mjs`** (new): `signRequest` (the protocol-2 signing string: `g9p2`, the app id, ts,
  nonce, METHOD, path, sha256 of the body), `privateKeyFrom` (PEM or base64 PKCS#8), `signingFor(profile, env)` —
  `G9_SECRET_DEVICE_SIGNING_KEY`, else the profile's file, Windows Credential Manager target or macOS keychain
  item. The key is held in memory only; a failure names the setting, never the key.
- **`runner/drivers/device.mjs`**: the hello is kept (`app`, `kids`, `signatureRequired`, `deviceTime` → the clock
  offset); a bridge that requires signatures with no key stops the run at connect; every POST is signed; a
  `CLOCK_SKEW` refusal corrects the offset from the answer's `deviceTime` and retries once.
- **`lib/devices.mjs`**: a device profile's `signing { kid, key: { file, windows, macos: { service, account } } }`
  is read and frozen (it was dropped as an unknown field).
- **`runner/g9.mjs`**: both driver constructions pass `signing: signingFor(device)`.
- **Tests**: `setup/unit/device-signing.test.mjs` (7: a profile keeps where the key is, never a key; the
  environment key wins and only its source is named; a signing bridge without a key is refused with the way to
  provide one; every command is signed and verifies with the profile's kid; a skewed clock is corrected once; a
  protocol-1 bridge gets no signature; the signature covers the app id); the device suite still passes.
- **Docs**: docs/DEVICE_BRIDGE.md «Signed bridges», runner/README.md `signing`.

## 2026-10-22 — v3.8.2: a code review of 3.7–3.8.1, and every finding fixed

**Why.** A code review of the work since 3.6.3 named ten defects; each was checked against the code and
each was real.

- **Secrets in a derailed flow's report** (`runner/g9.mjs`): the `derailed` record (reason, crash-log
  evidence) was built from the step outcome BEFORE `maskSecretsDeep`, so a password typed with
  `{{secret:…}}` reached `run.derailed`, the reports and the log in clear text. It is built from the
  masked outcome now.
- **A derailed flow was filed FAIL_PRODUCT** while the runner says "do not file a bug until someone has
  looked": it is `FAIL_AUTOMATION` now, and the flows after it are NOT_RUN with "the app left its path"
  (it said "stopOn: failure" for a suite without stopOn).
- **A hung browser read as one that exited** (`engine/launch.js`, 3.8.1): `exitInfo` was read after the
  cleanup had killed the browser, so a readiness timeout under `browser:"auto"` started the fallback
  (another full timeout), said "exited (code 1)" and scanned processes for 20 s. The early exit is
  taken before the cleanup.
- **A pushed flow could be written outside the library** (`daemon/flows.js relativePathFor`): the
  platform folder came from the spec's `target.kind` unslugged — `"../../x"` escaped `flowsDir`, and a
  non-string kind threw a TypeError. Each segment is made safe now (case kept, so existing folders stay).
  The project's `devices.<name>.flowsFolder` must be a folder inside flowsDir (`lib/devices.mjs`).
- **Device shell injection** (`runner/drivers/device.mjs`): `--package` was never checked and `crashLog`
  went unquoted into `adb shell` lines (`monkey`, `pidof`, `run-as … cat …`). `--package` must be an
  application id (refused before adb), a profile's `crashLog` a plain path, and the driver checks the
  package and single-quotes the path itself (`shellPackage`, `shellQuote`).
- **A spurious "your tab was lost"** (3.8.1): set on every reconnect that adopted no current tab, even
  for an agent that never had one, and never cleared by an explicit open/attach. Within one daemon the
  identity's adoption already returns what was held; after a daemon restart the notice needs the link's
  `previous.hadCurrent` (it sent a call without tabId/session); `setCurrent` clears it.
- **`finish` named the wrong kept tab**: `kept[].tabId` was mapped Chrome id → handle twice (relay()
  already rewrites `tabId`). Mapped once now.
- **A call during `finish`'s detach had its tab detached under it.** A detach in flight now makes new
  calls wait for it (bounded by its relay timeout), and a working agent's current tab is kept attached.
- **"No tab to act on" when a tab was in front**: when the default tab is another agent's, the error says
  so — `[code: tab_in_use]`, naming the agent and telling to pass tabId.
- **`detach_all` was a sequential loop** re-reading state per tab and could outrun the daemon's 20 s
  relay timeout: one parallel `detachMany` now (recording tabs still kept).

**Tests.** daemon +1 (kept handles; a call waits for a detach in flight) and the current-tab test
extended; device +5 (profile paths, the shell's package and quoting, a hostile flow kind, the derail
record and verdict, `--package` refused before adb). A readiness timeout under `auto` checked by hand:
fails in 4.4 s, no fallback, no "exited". `check.mjs` 19 of 19; live: Engine 2 373 passed, 0 failed;
Engine 1 207 passed, 0 failed. Built and published by hand as 3.8.1 was.

## 2026-10-21 — v3.8.1: Edge launches again, a SYSTEM daemon says so, one bad device flow no longer stops a run, and an agent keeps its own tab

**Why.** The first four reports in the 3.6 suggestions box (2026-10-13 … 10-15, all from agents on
3.6.3), checked against the code of 3.8.0 and reproduced where they could be. The box was emptied
afterwards. Part of one report (the device vocabulary) had already shipped in 3.7.0. This version was
built and published by hand: the Azure pipeline had no build minutes left (see "Built without the
pipeline" below).

**1. Launched Edge never started (Windows, Edge 155.0.4283.62, updated 2026-10-16).** Edge now relaunches
itself through a "compat layer": the process we start exits 0 and a second browser starts with
`--edge-skip-compat-layer-relaunch` — without our CDP pipe. Every Edge launch failed with "the browser
closed its end of the pipe … (The browser printed nothing.)" and left a headless Edge running on the
profile (not in our process tree, so the cleanup missed it). Measured on the owner's PC: 3 of 3 launches
failed; with the switch Edge answers in 0.6–0.8 s. `engine/launch.js` `KIND_SWITCHES.edge` passes it,
and a failed start also ends whatever still runs on its profile (`findProfileProcesses`).
`browser:"auto"` picks Edge when no pinned CfT is installed, so this was every default launch.

**2. Edge exits 1002 under the SYSTEM account.** Two reports, one with a daemon whose home was
`C:/WINDOWS/system32/config/systemprofile` (an agent started by a service). Reproduced through the
g9node service of the owner's PC, which runs as SYSTEM: Edge exits 1002 at once, with or without the
switch; Chrome starts there. Now the error says the daemon runs as SYSTEM, that Edge does not run there,
and what to do (`startFailureHint`, `runsAsWindowsSystem`); and `browser:"auto"` that hits an early exit
launches the next installed browser once (Chrome, then CfT, then Edge) and says so in `warnings` ("edge …
exited before it was ready (code 1002), so chrome … was launched instead"). An explicit `browser` never
changes. Measured as SYSTEM: explicit `edge` fails with that text; `auto` starts Chrome in 1.7 s with the
warning; no browser process is left.

**3. One invalid device flow stopped every run of the library.** `g9 run --platform <device>` validated
EVERY flow before selecting, so one flow with a step the runner did not know refused the run (exit 4)
even of flows that did not use it. 3.7.0 had already added the steps that report named (`selectItem`,
`setValue`, `popupButton`, the map steps, `onScreen`, parameter defaults, the map oracle's `featureId`).
Now only the flows a run selects must be valid; an invalid one outside the run is a warning
(`loadDeviceFlows(…, { warn })`); a selected one — or any file, for `all` — still refuses the run,
naming its file. Checked against the reporting project's real library (15 flows): every flow loads and
every step reaches the bridge with the command its `QaBridge` implements.

**4. An agent's calls landed on another session's tab.** Two Claude Code sessions on one browser: one
session's calls without `tabId` were answered from the other's tab. The stdio shim had no identity, so a
reconnect of its socket was a NEW agent with no tabs and no current tab, and the next call took the
browser's default tab — which could be another agent's (reads claim nothing, so a tab another agent only
read was free). Now: the stdio shim's identity is its own process (`stdio-<pid>-<random>`, unless
`G9_AGENT_ID`), so its reconnect takes its tabs back and two editors never share tabs, the call log or
`opId`s; a default tab is never another connected, working agent's current tab (one that said `finish`
holds nothing); and when an agent's current tab is gone (closed, or its connection or the daemon renewed:
`hello.client.previous`), the next call that acts on a default tab says so once in
`currentTab: { tabId, previous?, note }`. Tagging console and network entries with the agent that caused
them (also asked) is not done: with the tab no longer shared it would only add noise.

**Tests.** New: daemon (a default tab is never another agent's current tab; a lost current tab is said
once, also after a reconnect), engine (Edge's switch, the SYSTEM and 1002 hints), extension suite (invalid
flows outside a run). `check.mjs`: 17 of 17 (unit 637 in the 12 affected suites, self-test 137, extension
suite 113, panel render, links). Live, on the owner's PC: Engine 2 on Edge 155.0.4283.62 373 passed,
0 failed; Engine 1 207 passed, 0 failed.

**Built without the pipeline.** The Azure DevOps pipeline (azure-pipelines.yml) could not run (the
organisation's build minutes were used up), so its stages were done by hand with the same scripts: the
offline and live checks on Windows; `desktop/scripts/build.mjs` on each OS — Windows on the owner's PC,
Linux in WSL (Ubuntu 22.04, Node 22), macOS on the office Mac through g9node; the release folder verified
as one release (`verify-artifacts.mjs --expect win,mac,linux`), SHA256SUMS and the notes
(`release-notes.mjs`); then tag, mirror and `setup/github-release.mjs`, as the Publish stage does. Not
repeated by hand: the per-OS update end-to-end test (`desktop/test/update-e2e.mjs`) — `desktop/` did not
change in this version beyond its version number.

## 2026-10-15 — v3.8.0: the agent-facing text in layers, and "finish" lets the person's browser go

**Why — the instructions were being cut.** Clients cut an MCP server's instructions and send them with every
request: Claude Code at 4,096 characters (2,048 before v2.1.296; its MCP docs, "Tool search for MCP server
authors"). Ours were 13,300 characters, so an agent saw them up to "Acting" — ownership, Stop, background
work, stealth, long work, debugging and regression memory never arrived — while every request still paid for
them in clients that send everything (~3,300 tokens, plus ~14,600 for the tool schemas). And there was no
deeper layer: an agent debugging through the console had four lines and the tool's own description.

- **Three layers (`mcp/guides.js`).** (1) The core (`INSTRUCTIONS`, 1,524 characters, under the 2,048 of older
  clients): what the server is for (tool search matches on it), how to start, the six rules that must never be
  missed — delivery, ownership, Stop, never approve, **finish**, feedback — and the guide index. (2) Twelve topic
  guides, one per kind of work: start, perceive, act, console, network, debug, sharing, background, stealth,
  recording, issues, limits — workflow, recipes and pitfalls, 0.5–3 KB each, read when the work starts.
  (3) A per-tool reference generated from the schema (every action and argument), so it cannot drift.
- **Reachable everywhere**: resources `g9://guide`, `g9://guide/<topic>`, `g9://tool/<name>`,
  `g9://instructions` (Claude Code lists and reads them), and `browser_status guide:"<topic>"` /
  `guide:"tool:<name>"` for clients that do not let the model read resources — answered by the MCP server itself
  (and by the daemon for a direct client): no browser, no daemon needed.
- **Tool descriptions are the first layer only**: what the tool is for, its one pitfall, its guide — at most 700
  characters, keywords first (tool search reads the start). The repeated humanize / seed / tab-id argument texts
  are short and point at the stealth guide. Upfront text: ~71,800 → ~52,000 characters; the always-sent core
  13,300 → 1,524. The detail the descriptions lost is in the guides (nothing was dropped, only moved).
- **`browser_tabs action:"finish"`** — the agent's task is done. It releases the agent's claims and marks it as no
  longer working; when no OTHER agent is working, the daemon sends each connected extension a `detach_all`
  (daemon-internal) and every tab of the person's browser is detached, so its "started debugging this browser" bar
  goes. Kept attached: a tab a person watches live (`router.isWatched`), a tab another connected agent owns, a tab
  with a recording running. While another agent works the debugger stays and the result names who; the last
  one to finish lets go. Any later call attaches again where it needs to. **Working** = an agent's calls other
  than `browser_status` since it connected or last finished, within the 15-minute claim lapse; `browser_status`
  shows `working` per agent. **Safety net**: when the last working agent disconnects without finish, the daemon
  detaches after `AUTO_DETACH_MS` (60 s; `G9_AUTO_DETACH_MS`, 0 = never) unless a call arrives first — a
  stateless HTTP client's next session is the same agent.
- Rules item 10: the layering is a rule; item 9 names where the temporary feedback text now lives.

Tests: `setup/unit/guides.test.mjs` (5: the core under 2,048 and naming exactly the existing topics; every
description ≤ 700 with a real guide; every `tool action:"x"` a guide names exists; every argument in the
reference; the MCP server serving resources and `browser_status guide` with no daemon). `daemon.test.mjs` +3
(finish with two agents; what is kept; the disconnect grace and its cancellation).

## 2026-10-15 — v3.7.0: device apps are the project's data, and the device vocabulary grows

**Why.** The runner's device support had grown around one consuming project: its app's name was the
platform name, its package id and flow folders were constants, its error screen's automation id and crash-log
path were in the driver, and its own messages ("switch it on under …") were the hints. That broke this
repository's first rule — product knowledge lives as data in the project under test (§1 (overview.md), `daemon/project.js`)
— and it meant a second app needed a code change here. Nothing about the mechanism was app-specific; only the
data was.

- **`g9.project.json` `devices`** (read by the new `lib/devices.mjs`, used by the runner and the daemon). Each
  entry is a device platform: `flowsFolder`, `flowKind`, `label`, `framework`, `package`, `port`,
  `errorScreens`, `crashLog`, `setupHint`, `tokenHint`, `selftestHints` — all optional (runner/README.md
  "Devices"). A malformed entry is reported in the project's `problems` and kept out; the others survive.
- **One driver for any app: `runner/drivers/device.mjs` (`DeviceDriver`)**, the former app-named driver
  with every product constant moved to the profile. `--platform <name>` is `web` or a declared device;
  anything else is refused and the error lists the declared ones and where they are declared.
  `--device-port` / `--package` default to the profile's `port` / `package`.
- **The protocol is written down: [docs/DEVICE_BRIDGE.md](docs/DEVICE_BRIDGE.md)** — transport, hello,
  lease, token, `DERAILED:`, every command the driver sends with its arguments and result. An app that
  implements it can be tested; nothing in this repository has to change.
- **The daemon files a device flow under the folder the project maps its kind to** (`relativePathFor(spec,
  kindFolders)`, `FlowLibrary(root, kindFolders)`); an unmapped kind is its own folder. It used to translate
  one app's kind to that app's folder by name.
- **Device steps** (from work on a consuming project's map app, now generic): `tapFeature`, `zoomToFeature`,
  `longPressFeature` (`target: { layer, featureId, idField? }`), `selectItem` (a virtualized list's row by its
  data), `setValue` (a picker, date, wheel or switch), `popupButton` (a popup button by its caption), and the
  `onScreen` oracle (drawn fully, unclipped, clear of the system bars). A flow's own non-secret parameter
  defaults are its data when `--data` says nothing.
- **Port guard**: with a package to guard, the uid listening on the device port (`/proc/net/tcp{,6}`) must be
  the package's; nothing listening → the app is launched and its listener awaited; another app → refused by
  name. A hello that names a package must name the same one. **Off-path guard**: the profile's error screens,
  a dead process or a `DERAILED:` refusal stop the flow at once, with the head of the profile's crash log as
  evidence; long waits are sliced. **Reports** carry `app: { framework, package }` and `fidelity`
  (`real-touch` when the bridge declares `ui.tap:real-touch`, else `gray-box`).
- `${secrets.X}` in a device flow is refused with the `{{secret:X}}` fix; device flows are validated before
  adb is asked anything; `run` and `harvest` share one device-selection helper.
- History: the change-log entries v1.7.8–v1.7.10 were rewritten without one project's app internals; the
  tool-side facts are unchanged.

Tests: `setup/unit/device.test.mjs` (32, fictional apps `com.example.shop` / `com.example.shop.next`: the
profiles and their problems, the kind→folder map, the /proc/net and package parsers, every `ensureApp`
outcome against a scripted `adb shell`, the hello package check, the self-test hints, each step's wire
command and settle, the lease, the off-path guard with and without error screens, the CLI refusing bad input
before adb). `extensiontest.mjs` follows the rename.

## 2026-10-13 — v3.6.3: the 3.6 release — updates that always install, a Mac that updates itself, and the next field report

**Why this version.** 3.6.0, 3.6.1 and 3.6.2 were never published: the pipeline stopped each of them
(3.6.2's fix and 3.6.3's below). This release carries all of 3.6; the entries of those versions follow
this one. Coming from 3.5.0, everything here is new. Measured by the pipeline on 3.6.2: the update
end-to-end test on macOS, now with the app updating itself, 14/14 — corrupt and interrupted downloads,
skip, a busy daemon, and the install (3.6.1 → 3.6.2, the app started again on the new version and its
new daemon); on Windows, all of it too.

**What 3.6 brings (details in the 3.6.0 and 3.6.1 entries):**
- **One icon, "Human Wave"**, on the extension, the app, the installer and the tray.
- **Updates that install while agents are connected.** Every install first stops what holds the
  program open — the AI clients' G9BrowserAgent MCP servers and the daemon — and keeps the MCP servers
  from starting the daemon again meanwhile. **Force install** (Settings, the question after a busy
  **Install now**, or when quitting) installs at once after a confirmation.
- **macOS updates itself** when the app is in Applications: it downloads the zip, checks its SHA-512,
  and moves the new app into place after it quits (measured on a real Mac with macOS 26). Moving from
  3.5.0 or earlier is one manual install of this version; later ones arrive by themselves.
- **For agents:** `matchCase` / `exact` name matching; a `[code: …]` on every error an agent acts on
  (`not_found`, `ambiguous`, `missed`, `navigated`, `timeout` …); `navigated` in a result when an
  action leaves the page, and `expectSamePage:true` to make that an error; `set_value` that focuses a
  custom slider before its keys and says where focus was when it fails; an upload whose input the
  page emptied again is `indeterminate`, not an error; session cookies of a launched profile survive a
  relaunch, so sign-ins kept partly in them (Google, YouTube) stay.
- **Temporary in 3.6:** a suggestions box — the MCP instructions ask agents to send what they miss
  with `browser_issue action:"feedback"`.

**The fix in 3.6.3 (`desktop/lib/install-stop.mjs`).** Before installing, the app stops every other
process running its program — the agents' MCP servers and a leftover daemon — and kept its own
Chromium helpers only when their parent was the app itself. On Linux the helpers are forked from the
zygote, so the app's own GPU process was stopped, three times, and Electron aborted ("GPU process isn't
usable. Goodbye") before it could install: the pipeline's AppImage update test timed out waiting for
the new version. A process whose command line carries `--type=` (renderer, GPU, utility, zygote) is now
never stopped, whoever its parent; a new test case lists Linux's zygote-forked helpers.

## 2026-10-13 — v3.6.2: the swap-script test on Linux and macOS (not published)

**Why.** 3.6.0 and 3.6.1 never passed the pipeline: its Linux and macOS portable suites failed on the
test of the new macOS swap script. 3.6.2 passed them, then failed the Linux update end-to-end test
(fixed in 3.6.3), so it was not published either; the 3.6.3 entry sums up the whole 3.6 release.

**The fix in 3.6.2 (`desktop/lib/mac-update.mjs`, its test).** The swap script waits for the app to
exit with `kill -0`, which also succeeds for a process that exited but was not yet reaped by its parent
(a zombie). The test ran the script with `spawnSync`, which blocks Node's event loop, so the stand-in
"app" stayed a zombie and the script waited out the test's 60 s — on Linux and macOS; Git Bash on
Windows has no such pid, so it passed here. The test now runs the script without blocking, the script
counts a zombie as gone (`ps -o stat=`), and a new case checks that an exited, unreaped app is not
waited on. Run on the real Mac: 6/6 in that suite.

## 2026-10-13 — v3.6.1: the macOS self-update, measured on a real Mac

**Why.** 3.6.0's macOS self-update was tested on a hosted runner and in code on Windows; the owner
offered a real Mac (Apple M4 Pro, macOS 26.6, G9BrowserAgent 3.4.0 installed and running with two MCP
servers and its daemon). Run there in a sandbox — a copy of the installed app in a temporary folder,
nothing started with a window, the installed app, its data and port 8765 untouched — it found a defect.

**The defect.** The swap script copied the new bundle into the app's place with `ditto`, and macOS
(App Management) stopped the copy half-way: `Operation not permitted` on the frameworks, the helpers
and `Info.plist`. The script did what it promises on failure — the previous version went back in place
with a valid signature — but the update never installed. Renaming a whole bundle is allowed.

**The fix (`desktop/lib/mac-update.mjs`).** When the staged bundle and the app are on one volume (they
are: `~/Library/Caches` and `/Applications` are both on the data volume — measured), the script now
MOVES the new bundle into place; a copy is used only across volumes. Measured on the same Mac after the
fix, 15 of 15: the real 3.5.0 zip from the GitHub release downloaded (117 MB), SHA-512 verified, a wrong
SHA-512 refused, unpacked with `ditto`, no quarantine flag, the swap waited for the app to exit, moved
the bundle (3.4.0 → 3.5.0), removed the previous version and the staged copy, logged it, and the
replaced app's code signature is valid and its executable runs.

**Safer update tests on a real machine.** `G9_DESKTOP_USER_DATA` gives the app its own Electron
profile (`main.mjs`, before the single-instance lock): on macOS `userData` ignores HOME, so an update
test on a machine where G9BrowserAgent is installed and running shared the person's profile and its
lock, and would only have brought their window forward. The update end-to-end test sets it, and seeds
"Start at sign-in" off, so a test install never becomes a login item of the machine it runs on.

**Tests.** `desktop/test/install-update.test.mjs`: the swap script moves on one volume and copies
across volumes, and a failed move or copy puts the old bundle back. On the real Mac: the sandboxed
self-update test above, 15/15. Here: `check.mjs --keep-going`, desktop 16 files.

## 2026-10-13 — v3.6.0: updates that always install, a Mac that updates itself, and the next field report

**Why.** The owner's list for this version: the "Human Wave" icon on both products; an updater that
failed to install whenever an AI agent was connected, and a Mac that only opened the release page;
start-at-sign-in and the tray confirmed on every system; a temporary suggestions box so agents on the
company's machines report what they miss while they work; and the general points of another agent's
field report.

**1. The icon: "Human Wave" (`desktop/lib/icon.mjs`).** Chosen by the owner from 80 drawn candidates:
the curved path a person's pointer takes — what humanized input draws for every agent action — as one
white stroke on an ocean-blue tile, from a faint start point to the point it arrives at. One stroke and
two dots, legible at 16 px on light and dark toolbars. The same code draws the extension's PNGs
(`setup/make-icons.mjs`), the app, the installer and the tray (recoloured by state: blue, red, slate,
amber); the macOS menu bar gets the wave alone as a template image. The unused shape helpers went.

**2. Updates that install (desktop).**
- **Why every install failed with an agent connected.** Every AI client's MCP server is this same
  program (`G9BrowserAgent.exe` with `ELECTRON_RUN_AS_NODE`), so it held the files the installer must
  replace; and an agent that called a tool while the daemon was down started the daemon again from
  those files (`mcp/link.mjs`). An agent that kept a launched browser open also kept "Install now"
  deferred for ever.
- **Clearing the way (`lib/install-stop.mjs`), before every install:** the app writes
  `G9_HOME/updating.json` (`{version, until}`, 5 minutes) — while it is fresh, an MCP front end that
  finds no daemon refuses to start one and says to retry in a minute (`daemon/paths.js
  updatingMarker`); the daemon is asked to shut down (its browsers close, open runs end as
  interrupted); then every other process running this program — MCP servers, a daemon that did not
  exit — is stopped and waited for (Windows: `Win32_Process` by executable path; macOS/Linux: `ps`),
  never this process or its own Electron helpers. The new app removes the marker when it starts.
- **Force install:** Settings → Updates → **Force install**, the question "install anyway?" when
  **Install now** finds the daemon busy, and **Force install and quit** in the quit dialog. Each asks
  first, naming what stops, then installs without waiting (`UpdateController.forceInstall`; the state
  line says "(forced)").
- **macOS updates itself (`lib/mac-update.mjs`, install mode `self`).** Squirrel.Mac refuses an app
  without a Developer ID, so: electron-updater still checks `latest-mac.yml`; the app downloads the zip
  for its architecture over the same feed (Electron's `net.fetch`, so the system proxy applies),
  checks its SHA-512 (and its size), unpacks it with `ditto`, checks that the bundle is G9BrowserAgent
  at the announced version, and offers the same four choices as Windows. Installing runs a small
  shell script after the app quits: it moves the old bundle aside, copies the new one in (putting the
  old one back if the copy fails), and starts the new version unless the person was quitting. Only
  when the app can write where it is installed and is not running from App Translocation; otherwise
  `manual`, with the reason (move it to Applications). The update end-to-end test now runs the
  download scenarios (corrupt, interrupted, skip, busy, install, reload-busy) on macOS too.
- **Start at sign-in and the tray** (asked to be confirmed): unchanged from 3.5.0 — on by default for an
  installed app on Windows (login item), macOS (login item, `--hidden`) and Linux (XDG autostart entry
  naming the AppImage file or the installed command), closing the window keeps the app in the tray /
  menu bar, and the tray menu has the checkbox.

**3. TEMPORARY: the suggestions box.** For this version only (Rules item 9 says what to remove later):
the MCP instructions now open with "IMPORTANT — send us what G9BrowserAgent is missing", and
`browser_issue action:"feedback"` (`title`, `body`, `category`, `tool`) makes the daemon POST the
suggestion to the company's suggestions box (`settings.feedbackUrl`, https only, `''` turns it off;
`G9_FEEDBACK_URL` overrides). The box takes 5000 characters per suggestion and 100 suggestions an hour
in all; a full hour and a refusal are said as such. The agent name, the project folder's name and the
version travel with it — no page content.

**4. The field report, general points.**
- **Name matching:** `matchCase:true` (case-sensitive regex) and `exact:true` (the whole name,
  literally — no regex escaping; case-insensitive unless `matchCase`) on `browser_interact`
  role/name targets, `browser_snapshot` `name`, `browser_inspect what:"find"` and batch steps
  (`snapshot.js compileName`, `nameLabel`).
- **Error codes (`extension/lib/errcode.js`):** `not_found`, `ambiguous`, `bad_argument`,
  `unknown_argument`, `no_snapshot`, `stale_ref`, `not_delivered`, `tab_hidden`, `missed`, `partial`,
  `not_verified`, `navigated`, `dialog`, `timeout`, `halted`, `owned` — a `[code: …]` tag after any
  `[delivery: …]` / `[recovered]` tag (so readers of those tags keep working), `err.errorCode` in
  process (not `err.code`, which Node's own errors use), and `code` in the daemon's and the
  extension's result messages.
- **A click that navigates:** `browser_interact` results carry `navigated: {url, sameDocument}` when
  the action took the page to another URL (`lib/navwatch.js`: the top frame's requested, started,
  committed and same-document navigations since the action began; the top frame is identified first,
  so an iframe's navigation never counts). `expectSamePage:true` makes it an error, code `navigated`,
  that says the action happened and must not be repeated.
- **`set_value` on custom sliders:** keys go to whatever has focus, and a drag does not focus every
  custom slider. Before the arrow keys, an ARIA slider without focus gets a real click on its thumb
  where the value already is (then `focus()` if even that fails); keys go out at most five at a time,
  the value read again after each batch, stopping on a value that no longer moves or overshoots back
  and forth. An unverified result says where keyboard focus was.
- **Upload into an input the page emptied:** many sites take the file in their change handler and
  clear the input. That was an error, which made a working upload look failed and invited a second
  one; it is now `delivery:"indeterminate"` with a note to check the page first.
- **Signed out after a relaunch (Engine 2):** the previous session is not restored on purpose (its
  tabs came back), and with it went the SESSION cookies — part of how Google and YouTube keep a
  sign-in. A graceful stop now saves the profile's session cookies beside it
  (`profiles/<name>.session-cookies.json`, owner-only), and the next launch sets them again
  (`keepSessionCookies:false` opts out; older than 14 days → not restored). Measured live: a session
  cookie set before a stop is there after the relaunch, and no old tab came back.
- **Drag to a percentage on a third-party site:** nothing to build — no general defect was shown.

**Tests.** New: `desktop/test/install-update.test.mjs` (what is stopped and what never is; the marker;
the Mac download over a local feed with a changed and a cut file; the swap script run through `sh`,
including the copy that fails); updater force/self-mode tests; the feedback endpoint against a local
server; interaction tests for exact/matchCase lookups with their codes, a custom slider that loses
focus after a drag, a page that steals focus (the error names it), a navigating click with and
without `expectSamePage`, and the emptied file input; the session-cookie file functions; a live check
in the Engine 2 suite's relaunch. Two existing assertions now expect the code tag after the delivery
and recovered tags. On this machine: `check.mjs --keep-going` 17 of 17 after the seam assertion was
updated (unit 720+ across the suites, self-test 136, extension suite 112, desktop 16 files), Engine 2
live `--only locale,interact` 135/0. Not run here: the macOS packages and the update end-to-end test
on a Mac (the release pipeline runs it).

## 2026-10-12 — v3.5.0: one icon, a tray app that starts with you, and what weeks of real agent work asked for

**Why.** Three things from the owner. The extension and the desktop app had two different icons, and
neither read well at toolbar size. The desktop app had a tray but did not start at sign-in unless
someone found the setting. And an agent that had driven G9BrowserAgent for weeks — in the owner's own
browser and on a browser node on a server — wrote up everything that had cost it time. This release
takes every general point of that report (no site-specific code) and the two product asks.

**1. One icon, drawn in code (`desktop/lib/icon.mjs`).**
- **The design:** "an agent at work inside a real browser". A frosted browser window on an aurora tile
  (cyan → violet → pink), and a faceted pointer that reaches into the window from outside it. A click
  ripple at 32 px and up, the window's dots at 48 px and up. At 24 px and below a pixel-tuned variant
  (a larger window and pointer, no details) — checked at 16, 24, 32, 48 and 128 px on light and dark
  toolbars. Chosen by the owner from three finalists.
- **One source:** the same function draws the extension's toolbar icons (`setup/make-icons.mjs` writes
  `extension/panel/icon16/32/48/128.png`), the app window, the installer, the .ico/.icns (scripts/
  make-icons.mjs) and the tray. The panel suite decodes the committed PNGs and fails when they differ
  from the design, so a change cannot reach half the product. `setup/make-icons.ps1` (the old artwork
  pipeline) is gone.
- **Rendering:** signed distance fields with analytic anti-aliasing, one evaluation per pixel and shape:
  the 256 px window icon draws in about 0.4 s at start-up instead of seconds.
- **The tray** recolours the tile by state: aurora (connected), red (stopped), slate (offline), amber
  (port held). On macOS the menu bar gets a monochrome template image (`templatePng`) the system
  recolours for a light or dark bar; stopped and port-taken keep their colour there.

**2. A tray app that starts with you (desktop).**
- **Start at sign-in is on by default** for an installed app (`lib/settings.mjs decideLoginDefault`):
  applied once — a fresh install, and the first start after an update — and recorded. Once the person
  switches it off or on (Settings, or the new **Start at sign-in** checkbox in the tray menu) their
  choice stays; no later start overrides it. A development build never registers itself.
- **The first close to the tray** shows one notification: G9BrowserAgent is still running, in the
  notification area / menu bar / system tray, and Quit is in its menu. A window that vanished while
  the app kept running read as "it quit".

**3. Calls that outlive their client (`daemon/calls.js`, the call log).** An agent's MCP client gave
up on a publish click after its own 20–90 s; the page had published; the agent logged a failure and
risked publishing again (six times in a week).
- Every call gets an id; its outcome is kept for an hour (the last 300).
- **`opId`** on any tool: an idempotency key. The same agent and opId never act twice — a running call
  is joined, a finished one returns its recorded result (`deduplicated:true`). One that failed before
  acting may run again; one whose outcome is unknown is refused, with how to check.
- **`replyWithinMs`**: answer `{pending:true, callId}` by then and go on (`G9_REPLY_WITHIN_MS` for a
  whole daemon).
- **`browser_status callId:"…"`** (`waitMs` waits for the end) and **`calls:true`** (this identity's
  recent calls). A call the daemon answered "may still be running" that finished later in its engine
  is recorded with its real outcome (`late:true`) — relayed calls through their relay id, launched
  ones through the abandoned promise. Deadline errors name the call id.

**4. Interaction without a snapshot, retries that are safe, values that are proven.**
- **Targets** (`extension/tools/target.js`): `browser_interact` takes `role` + `name` (regex) or a CSS
  `selector`, with `nth`; several matches without `nth` are refused with the list, never guessed.
  `waitMs` (≤ 60 s) waits for a control that appears late. Selector matches get refs in the page's
  table (`refs.adoptNodes`). Batch steps take `selector` too.
- **Safe retries:** refusals made before anything was pressed — covered, moved, re-rendered (for a
  role/selector target) — now carry `predispatch`, and are tried again until clickable or `waitMs`
  (1.5 s without it) ends; the result says `retried`. R6 holds: nothing reached the element, and
  `missed`/`partial`/post-dispatch errors are never retried.
- **`set_value`** (`extension/tools/setvalue.js`): a range input by a click on its track then arrow
  keys; an ARIA slider by dragging its thumb then arrow keys; fields by type-with-clear; checkbox,
  radio, switch by a click when it differs; select by select. Every result proves it (`before`,
  `after`, `verified`, `via`). Script assignment only as a last resort for a native range, never at
  stealth, and said. A slider and a cover scrubber that ignored clicks and keys were the report.
- **`drag`** to `toPercent` or `toX`/`toY` (interact.js drags to a point), with the value before and
  after.
- **`ifHidden:"focus"|"popout"`** (the person's browser): a background tab is brought forward or moved
  into its own window and the call acts, instead of being refused. Two agents competing for one
  window's focus was the report.

**5. Strict arguments.** An argument a tool does not take is refused before anything runs, with the
closest real one (`browser_snapshot does not take "selector" (did you mean "scope"?)`) — it used to be
ignored, and a "scoped" snapshot quietly returned the whole page (`mcp/tools.js unknownArguments`,
checked in `Router.call`). Routing keys pass everywhere; `G9_STRICT_ARGS=0` lets an old client through.

**6. Session storage that cannot fill up with refs (`lib/refs.js`).** Snapshots on chat and media pages
failed with "Session storage quota bytes exceeded" (8 times, even with maxNodes 40) while the same page
in another tab was fine: ref entries kept the FULL accessible name (whole messages) in up to 16
generations, against one 10 MB quota shared with every tab's capture. Names are now cut to 80
characters, one tab's table stays under ~1 MB (oldest generations first), and `setWithRoom` turns a
quota refusal into room: other tabs' older snapshots and diff bases go first, then this tab's own
history; a final refusal names the cause and the fix.

**7. Dialogs scoped to their tab.**
- A dialog no longer blocks `browser_tabs` (open, list, wait, session…): the guard fell back to the
  engine's current tab, so a "Leave site?" there stopped another agent from opening a tab.
- **`leaveWithoutAsking:true`** on goto/reload/back/forward and on close accepts the page's own
  beforeunload prompt for that call (`lib/leave.js`; close attaches first when it was not attached).
- A recorded dialog older than 1.5 s is re-checked with a one-expression probe; a page that answers
  had no dialog any more, and the stale record is cleared (state that "did not match reality").

**8. Ownership that follows the agents.**
- **Idle claims:** a connected owner with no call running and none for 15 minutes no longer blocks
  others; the next state-changing call takes the tab (`registry.idleFor`, logged as a takeover, the
  result says `tookOver`). `G9_IDLE_CLAIM_MINUTES` (0 = never).
- **`release` detaches the debugger** in the person's browser (`detach:false` keeps it), and
  `browser_tabs action:"detach"` does only that: a released tab used to keep the debugger, which
  captcha and bot checks saw. A tab with a recording running stays attached.
- Relayed error text names G9 handles, not Chrome tab ids (`handlesInText`).
- **Closing a launched browser's last tab** opens a blank one first: Chromium quits with its last
  window, and the engine — its profile session and leases — ended silently (`engineKept:true`).

**9. Files.**
- **Downloads in the person's browser:** an attribution that could not be written (the quota) or that
  a restarted worker lost used to DROP the completion, and `wait_download` timed out on a finished file
  still showing its in-progress name. Attributions are also kept in memory, and a download that ENDS
  during a watch is attributed then — unless it began while nothing was watched (the person's own).
  An end event without a tab updates the watched item it belongs to.
- **A failed download ends the wait at once**, also one the browser could not tie to the tab, with the
  browser's reason and the fix (`downloadErrorHelp`: a missing or unwritable download folder, disk,
  network, server, blocked).
- **The browser node** creates `/config/Downloads` on every start; without it Chromium dropped every
  download without a word.
- **`browser_network action:"read_file"`**: the bytes of a file G9BrowserAgent saved or saw downloaded,
  base64, in chunks (≤ 8 MiB) with the whole file's sha256 — how a remote agent gets a file off a node
  without docker exec. Only under `G9_HOME/files|downloads|runs` or a reported download, real paths
  compared.
- **Upload brings its files:** `fileData` (`[{name, base64}]`, ≤ 40 MiB) or `fileUrls` (fetched as the
  page, through `fetch` on the same tab), written under `G9_HOME/files/uploads/` first; `waitMs` for a
  late or rebuilt file input; `inputHolds` (names and sizes) proves what the input holds. An input
  the page emptied is `indeterminate` (3.6; it was an error until then — pages that take the file and
  clear the input made a working upload look failed, inviting a second one).
- **`fetch` of a blob: URL** falls back to the page's own world when G9's world cannot read it (`via:"page"`).

**10. Launched browsers.**
- **Headless stealth no longer says HeadlessChrome** (`engine/launch.js headedUserAgent`). Measured
  2026-10-12 with a page, a cross-origin iframe, a dedicated worker and the request headers: on Edge 154
  headless only the user-agent STRING gave headless away; userAgentData brands and Sec-CH-UA were
  already real. A `--user-agent` switch with only HeadlessChrome → Chrome (learned from the browser's
  first start, cached per executable) fixed page, iframe, worker, appVersion and headers on Edge 154
  and Chrome 155, brands untouched. A CDP override was tried and rejected: it had to restate the brands
  and got the GREASE brand wrong. Off/human tell the truth; a caller's own --user-agent is kept. The
  first stealth headless start of a browser restarts once (1.9 s, then 0.7 s).
- **Handoff that stays:** `profile:"name"` launches (or reuses) an engine on that profile and imports
  into its persistent context, so the login stays (`persisted:true`); `proxy`, `headless`, `stealth`,
  `locale`, `timezone` set up that launch; `proxy` alone gives the fresh context that proxy. A handoff
  used to go into a temporary context with no proxy — the report finished the job in a headed window
  set up by hand.

**Found on the way.**
- The first late-attribution rule claimed a download the person had started before any watch, when it
  finished during a later one; the extension suite's existing test caught it, and downloads that began
  unwatched are now remembered and never claimed.
- The interaction suite's fake browser reported one URL through `chrome.tabs` and another through its
  document after a navigation — no real browser does; the new lookup tests line them up.

**Not done, and why.**
- **Input without the debugger in the person's browser.** An extension can only send trusted input
  through `chrome.debugger`; content-script events are untrusted, which captchas check first. What
  this release does instead: release detaches, handoff into a stealth profile with its proxy keeps the
  login, and headless stealth no longer announces itself.
- **A live view of a server browser for an agent.** An agent sees a remote tab through
  `browser_screenshot` (with `savePath` + `read_file` for the full image); the live view stays a
  person's tool.
- The public detector pages were not re-run with the headed user agent.

**Tests.**
- **New:** daemon 119 (+7: strict arguments, the call log and late outcomes, idle claims and handle
  text, release/detach, uploads and read_file, handoff into a profile); interaction 82 (+4 through the
  real runtime: selector and role lookup, waiting, ambiguity, the covered-target retry, set_value on a
  range input, an ARIA slider and a checkbox, drag toPercent, the ifHidden hint); seam 24 (+1 quota,
  and dialogs: a stale record, open past a dialog, an armed beforeunload); extension suite 112 (+1:
  a lost download completion, a missing download folder, an unattributed failure); engine 56 (live:
  the user agent at off and stealth; headedUserAgent); panel 85 (+1: the PNGs are the design); desktop
  203 (+2: the default once, the person's choice, the template, the tray notice); docker 6 (+1 check).
- **Offline:** `check.mjs` 18 of 18 checks in 150 s (14 unit suites with 721 tests, self-test 136,
  extension suite 112, the panel render).
- **Live** (2026-10-12, headless Edge 154): Engine 2 live 372/0 (353 s), Engine 1 live 213/0, and the
  long-work live suite 65/0 (with the harness's checks).

Version 3.5.0 in `package.json`, `extension/manifest.json`, `desktop/package.json` and
`desktop/package-lock.json`.

## 2026-10-07 — v3.4.0: long, unattended work — hang-proof, stateless-client-proof, and far fewer tokens

**Why.** Agents now run long jobs unattended through G9BrowserAgent: social-media business tools, a
music service, renders that take minutes inside the page. A field incident on a browser node showed
how such a job dies. An evaluate on a background tab Engine 1 had just opened hung for 120 s. After
that even `browser_tabs close` timed out, and only a container restart helped. A panel gate, whose
every request is a fresh MCP session, was told "No session named n-bs" on the call right after it
opened that session, and its own tabs were refused as "owned by agent-N". And every step re-read the
whole page. One release fixes all three, in seven parts.

**1. Hang-proofing.**
- **Nothing before a command is unbounded any more** (`lib/cdp.js`): the debugger attach (10 s), each
  domain enable (5 s, sent together), `Target.setAutoAttach` (5 s) and the state write (5 s). A domain
  that did not answer is not marked enabled, and is asked for again when a tool needs it. One attach
  per tab runs at a time. `platform-extension` now honours `timeoutMs` on attach, detach and
  sendCommand; it used to ignore it.
- **CSS left the attach set.** No capture needs it, and it is the enable most likely to block on a
  background page; `inspect styles` enables it when used. Engine 2's list (`engine/stealth.js`) lost it
  too.
- **The watchdog** (§4.10 (constraints-control.md), DAEMON_PROTOCOL §3). A cancelled call still running 1.5 s later has its tab
  recovered (`recoverTab`): every CDP command waiting there is abandoned, so the call ends at once with
  `[recovered] …`. In the extension the debugger is then detached and attached again; a launched
  engine re-enables its domains. The extension answers a cancelled call within 5 s whatever happens,
  and the daemon waits 8 s for that answer before it frees the tab's queue anyway. `browser_status`
  shows a tab's slow CDP commands under `debugger`.
- **close and focus bypass the tab's queue.** Close ends every call on the tab first (cancelled in
  its engine too) and abandons stuck CDP commands in the engine, so it works while a call is stuck.
- **The state chain cannot hold a reply.** A step longer than `WRITE_STEP_MS` (5 s) no longer blocks
  the next one. The activity line is written after the reply.
- **Background tabs.** Reads, evaluate and snapshots on hidden tabs are covered by tests, and
  `keepAwake:true` on open, or `browser_tabs action:"keep_awake"`, keeps a tab working: focus
  emulation plus `Page.setWebLifecycleState active`, applied again after any re-attach. Timer
  throttling of a hidden page is a browser switch, not a command, and the result says so. Engine 2
  already launches with `--disable-background-timer-throttling`; Engine 1 relies on the
  `IntensiveWakeUpThrottlingEnabled=0` policy.
- **Found by the tests:** a launched engine's recovery returned early from its re-attach, because the
  tab was still listed as attached. Its domains and keep-awake were therefore never applied again. It
  now forgets the attachment on both engines.

**2. Stateless clients.**
- **Session names.** The daemon's session names were never per agent. The report came from `open`
  reading only `name`, so `open session:"n-bs"` never named the tab. `open` now takes `session` too.
- **Agent identity.** An agent hello may carry `client.identity`. Over HTTP that is the `X-G9-Agent`
  header, else the MCP client's name (`G9_MCP_AGENT_IDENTITY` name|header|off). The stdio shim sends
  only `G9_AGENT_ID`, because two editors on one machine may share a client name.
- **Takeover.** A new connection with an identity takes over the claims, leases and current tab of
  the older connection with the same identity. If that connection is gone, it takes back what it
  owned and nobody has claimed since (remembered 10 min; a departed owner never blocks anyone). The
  HTTP endpoint ends the idle older sessions of that identity at once, which releases their claims
  instead of after 30 idle minutes.

**3. Token economy.**
- **Snapshot options.** `browser_snapshot` takes `scope` (a ref or a CSS selector), `roles`/`name`
  (regex) filters, `interactiveOnly` and `includeText:false`, with `maxNodes` as before.
- **Diff.** `diff:true` returns only `+` added, `~` changed (with what it was) and `-` removed nodes,
  against the caller's previous diff:true snapshot of the page with the same options.
- **Stable refs** (§4.2 (constraints-input.md)). An element keeps its ref across snapshots of a page.
- **find.** `browser_inspect what:"find"` (a role and/or a name regex) returns just the matching lines
  with refs.
- **Compact results** (`mcp/mcp.js`, default on, `G9_MCP_COMPACT=0` restores the old shape). JSON
  carries no indentation, and a `tree` or long `text` comes as a plain-text block of its own instead of
  an escaped string. `resultFromContent` reverses this for the runner and the harnesses.

**4. Waiting and jobs.**
- **Waits.** `browser_navigate wait` takes a `predicate` (a page expression, polled until truthy; the
  final value comes back) and `ref`+`state` (visible, hidden, enabled, disabled, checked, unchecked,
  gone, present), up to 2 h. The engine polls every 250 ms, then every 1 s after 10 s and every 2 s
  after 5 min.
- **Evaluate.** `browser_console evaluate` takes `timeoutMs` up to 4 h.
- **Jobs.** `job:true` answers at once with a jobId (`tools/jobs.js`). The job lives in the page
  (`window.__g9jobs`), so it outlives the caller, its MCP session and a worker restart, but not a
  navigation (`state:"lost"`). Page code reports progress with `__g9job.progress(fraction, note)`.
  `job_status` (`waitMs` waits up to 10 min), `job_cancel` (aborts `__g9job.signal`) and `jobs` read
  and manage it. Values are bounded at 256 KiB of JSON.

**5. Files on the browser's machine** (the daemon runs there for both engines; router `#finishFiles`).
- **fetch.** `browser_network fetch` runs from G9's isolated world, which has universal access: it
  sends the browser's cookies for the URL and is not refused by CORS. The method, headers and body are
  the caller's; the limit is 40 MiB. The daemon hashes the body and writes `savePath` (relative paths
  go under `<G9_HOME>/files/`), or returns a body bounded by `maxBytes`.
- **Screenshots.** `browser_screenshot savePath` writes the image and returns its path, size and
  sha256. With `thumbnail:true` it also returns a small JPEG of the viewport, or a scaled copy of the
  capture when there is no time for a second one.
- **Engine 1 downloads** now report the final path and, when the daemon can read the file, its sha256.

**6. Batch.**
- **The action.** `browser_recording action:"batch"` (`tools/batch.js`) runs a list of steps in one
  call: navigate; input by ref or role+name with `nth`; wait; evaluate; extract. Values saved with
  `saveAs` feed `{{name}}` in later steps.
- **Results.** The list is validated before anything runs. Each step gets one compact line, and the
  batch stops at the first failure with an excerpt: the same-role elements when a role+name matched
  nothing.
- **FlowSpec.** FlowSpec gained `evaluate` and `extract` steps (flowspec, replay, outline, Playwright
  export; runner/README.md). A FlowSpec `evaluate` runs through `cdp.evaluateUserExpression`, the one
  named main-world helper the interaction suite's scan allows.

**7. EXT-04 is done** (§8.5 (backlog.md)). The call's deadline travels with it (`caller.deadlineAt`), so the
screenshot's two attempts are budgeted from the time left. When both stall, the call ends with the
cause before its deadline. The relay-timeout text no longer guesses a dialog, and both the late-reply
and both-attempts-stall cases are tested. **EXT-13 stays open**: its probed capability model and a
measured worker restart were not part of this work.

**Tests.**
- **New:** daemon 112 (+12: identity, the session alias, close past a stuck call, the recovered relay,
  files, the deadlines, compact results, a late reply); seam 23 (+7 through the real runtime, with a
  `node:vm` main world for jobs); extension suite 111 (+4 Engine 1 hang tests, +7 FlowSpec
  value steps); mcp-http 9 (+1).
- **Changed:** one seam assertion — your own fifth snapshot no longer retires your first ref; it is
  the same element's stable ref. One F7 test now waits for the activity line, which is written after
  the reply.
- **The new live suite** `setup/longwork-livetest.mjs` runs inside the Engine 1 harness:
  `G9_TIMEOUT_MS=10000 G9_LIVE_SCRIPT=setup/longwork-livetest.mjs node setup/isolated-livetest.mjs`, or
  `check.mjs --live`, which learned a per-check `env`.

**Measured on the owner's workstation (2026-10-07), on headless Edge 154, Engine 1 = the real
extension, Engine 2 = a launched headless browser:** `setup/longwork-livetest.mjs` **54 passed, 0 failed**.
- **Background tab** (Engine 1: `visibilityState` "hidden"): evaluate answered in 35 ms, and a full
  snapshot (125 refs) in 225 ms.
- **Watchdog.** A command the page never answers was cut, and its tab recovered, 11.5 s into a call
  with a 10 s deadline, on both engines. The tab then answered in 12 ms (Engine 1) and 3 ms (Engine 2).
- **Close** returned in 23 ms (Engine 1) and 5 ms (Engine 2) while a call was stuck on the tab, and
  ended that call.
- **Snapshot bytes the agent receives**, on the same page (identical on both engines within 9 bytes):

  | Variant | Bytes | Less than full |
  |---|---|---|
  | full | 14,609 | — |
  | indented JSON (the pre-3.4 shape) | 15,396 | — |
  | `includeText:false` | 11,751 | −20 % |
  | `interactiveOnly` (the page has 125 links and buttons) | 11,419 | −22 % |
  | `roles:["button"]` | 245 | −98 % |
  | `scope:"form"` | 293 | −98 % |
  | `find` "^Save$" | 146 | −99 % |
  | `diff` after a change (+1 ~1 −1) | 453 | −97 % |
  | `diff` with no change | 263 | −98 % |

  Compact JSON alone saved 5 % here: the tree is most of the bytes.
- **Predicate wait.** The render, ready after 3 s, was seen after 4.7 s (14 looks) on Engine 1 and
  3.1 s (13 looks) on Engine 2, each in one call.
- **Evaluate jobs of 185 s** finished in one tab on each engine (185.0 s, value returned). Progress
  read while they ran: Engine 1 1 % → 7 % → 14 % → 60 % → 92 %; Engine 2 14 % → 17 % → 24 %.
- **Fetch to file.** 3,135 bytes, with a sha256 equal to the file served, in an answer of 471 bytes.
- **Screenshot to file.** Engine 1: 135 KB on disk, a 200 px PNG thumbnail scaled from the capture,
  because a background tab's second capture did not fit the 10 s deadline; answer 39 KB. Engine 2:
  187 KB on disk, a 320 px JPEG thumbnail; answer 6 KB.
- **Batch.** Seven steps ran 5, then stopped at the failing 6th with the page's buttons as the
  excerpt: 545 ms on Engine 1 and 281 ms on Engine 2, in a 759-byte answer. A value one step saved fed
  a later step.
- **MCP over HTTP.** A fresh session of the same client found "n-bs" (132 ms) and could act on it;
  `owned` and `current` had moved to it, while another client was still refused. A job outlived the
  session that started it.
- **Not clean on the first try.** In one earlier run the first tab of a launched browser started at
  that very moment, on a loaded machine, did not answer for about 15 s. The watchdog recovered it, as
  designed. The suite now starts the launched engine before the jobs. Another earlier run lost a
  thumbnail to the short deadline, which led to the time-budgeted thumbnail with its fallback.

**Runs on 3.4.0 (2026-10-07).** `check.mjs --release --keep-going` passed 20 of 22 checks in 906 s:
- **Unit:** 713 tests in 15 suites (desktop 201, daemon 112, panel 84, interaction 78, engine 56,
  humanize 51, platform-cdp 34, world 26, seam 23, check 13, mcp-http 9, version 8, sites 7, docker 6,
  runtime 5).
- **Other offline checks:** self-test 136, extension suite 111, the panel render, links.
- **Live:** Engine 1 live 212/0, and the long-work live suite 64/0 (counted with the harness's checks;
  54 of them its own).
- **The two failures:**
  - The engine suite's D-a launch: Chrome 154 closed its pipe at start while four checks ran at once.
    Alone, the suite passed, 56 with 1 skip.
  - Engine 2 live 371/1. Its recording replay had been failing since 3.3.0: the recorder no longer
    keeps the password, and the test gave no secret. The test now passes it, as the runner does, and
    that section passed 41/0.
- **Not rebuilt here:** the installers. The pipeline builds them and runs the update test.

Version 3.4.0 in `package.json`, `extension/manifest.json`, `desktop/package.json` and
`desktop/package-lock.json`.

## 2026-09-27 — v3.3.0: secrets, environments, requires, and an honest SKIPPED

**Why.** Ten approved runner/flow features in one batch: flows carrying credentials could not be
recorded safely, `--env` was only a label, the known world confused environments, a flow that could
not run either failed or silently "passed", and the device recorder's passive capture had no consumer.

**Password masking at record time** (`extension/tools/record.js`). The in-page recorder never emits
a password field's value (input type=password, or autocomplete current-/new-password — the same rule
the input sampler always used): the change event carries `value: '', secret: true`, so the
credential is not even in the raw session buffer. `normalize()` turns the marker into
`{{secret:password}}` (`password2`, … per distinct field, keyed by the strongest locator), and
`stopRecording` declares the matching `parameters: { password: { type: "secretRef", required: true } }`
(`secretParametersOf`). `validateFlowSpec` also refuses a secretRef carrying a literal under `value`,
next to the existing `default` rule; `qa.substitute` resolves `{{secret:NAME}}` exactly like
`{{NAME}}`.

**Secrets at run time** (`runner/g9.mjs`). `resolveSecrets`: the `--data` file first, then
`G9_SECRET_<NAME>` (uppercased, non-alphanumerics → `_`). A flow whose required secret has neither
is **SKIPPED**, the reason naming both ways to provide it. Secret VALUES are masked back to their
placeholder everywhere a result echoes them (`maskSecretsDeep` over the whole flow result — step
echoes, failure messages quoting field contents). Found and fixed on the way: `parameterDefaults`
(replay.js) handed the secretRef *declaration object* over as a value, so `{{password}}` typed
"[object Object]" into the field — a secretRef now contributes no default, and an unresolved one
fails substitution loudly.

**Real `--env`** (`runner/g9.mjs`, `daemon/project.js`). `environments` accepts the object form
`{ "baseUrl", "features", "build" }` beside the string form (a malformed entry is reported in
`problems` and kept out). With `--env <name>` (refused when it names no declared environment) every
flow URL — startUrl, navigate steps, url oracles — whose origin is ANY declared environment's origin
is re-pointed at the chosen one before import (`rewriteFlowUrls`); `{{baseUrl}}` resolves in URLs
and as a variable. Fixed on the way: the start URL was never substituted at all — `{{placeholders}}`
in it reached the browser literally (`resolveUrlPlaceholders` now runs before the goto).

**Known worlds per environment** (`extension/lib/signature.js`, `approved.js`, replay/flowsync/
router/flows). What "normal" looks like on test1 is not test2. `knownWorldFor`/`withKnownWorld`:
the flat `recording.knownWorld` IS the `default` environment's world (full compatibility — every
existing store, sidecar and panel keeps meaning what it meant), named environments live under
`knownWorlds[env]`. Replay compares, seeds and saves under the run's environment (the new
`environment` replay/calibrate argument; the runner passes `--env` through); `approve` folds the
reviewed run into the environment its signature names and refuses a contradicting `--env`. The
sidecar carries `knownWorlds` beside the flat `knownWorld` (validateApproved knows the shape;
`applyApproved` takes the later human approval PER ENVIRONMENT, so a repo approval on test2 never
overwrites a newer local one on test1); `knownWorlds` joined every local-truth list
(daemon/flows.js LOCAL_ONLY, daemon/router.js LOCAL_TRUTH, the import skip set). The desktop's
Approvals view still shows the default environment's approval only.

**urlNormalizers are consumed** (`extension/lib/signature.js`). The project's `[{match, as}]` rules
now reach the signature twice: `buildSignature` gets them from the new replay argument (the runner
reads g9.project.json), and `renormalizeKnownWorld` re-applies them to the STORED world's network
keys (and volatile masks) at comparison — so `/api/orders/<guid>` collapses to `/api/orders/{id}` on
both sides even for a world approved before the rule existed. Colliding keys keep the larger count,
never a sum past `runs`.

**`requires` preflight and SKIPPED** (`extension/lib/flowspec.js`, `runner/g9.mjs`,
`runner/report.mjs`). A flow may declare `requires: { minBuild?, features?, environments? }`
(validated; unknown keys refused; carried through toFlowSpec/fromFlowSpec — they used to drop
everything they did not know, so a Pull → Push would have silently erased it). Before a tab opens or
a device is driven: environments against `--env`; on a device, `qa.ping`/`qa.capabilities` once per
device per run (lenient numeric-dotted `minBuild` compare); on web, the environment object form —
data it does not declare is a SKIP saying "cannot evaluate requires.X … declare it in
g9.project.json", never a silent pass. SKIPPED is first-class: `skipReason` in run.json,
`<skipped message>` in junit.xml (with a testsuite `skipped` count), a distinct section in
report.html, `"SKIPPED"` in qa-automation-status.json. `<reportDir>/skips.json` maps
(flowId + environment) → { firstSkippedAt, lastReason }; an executed flow drops out, an entry
14+ days old warns loudly in the summary and the report («این فلو ۱۴+ روز است اجرا نشده — پوشش در
حال آب رفتن است»). Skips never make a run red.

**Suite `order` and `stopOn`** (`runner/g9.mjs`). `order: "risk-desc"` (critical > high > medium >
low; missing = medium, "normal" accepted; stable) and `stopOn: "failure"` — the suite stops after
FAIL_PRODUCT / FAIL_AUTOMATION / ERROR (not SURPRISE, not SKIPPED), and the rest are reported
NOT_RUN, naming the stopping flow. Any other `stopOn` value is refused by name.

**Exit code 5** (`runner/g9.mjs`, scheduler, desktop, README). A runner-internal ERROR exits 5,
distinct from product 1; precedence 1 > 2 > 5 > 3 > 0. The scheduler's exit-code fallback and the
desktop's verdict maps learned SKIPPED/NOT_RUN and 5.

**Provenance** (`runner/g9.mjs`, `report.mjs`). run.json/report.html/junit properties carry
`provenance: { gitCommit, gitBranch, appBuild }` — git asked in the directory holding
g9.project.json (nulls without git), appBuild from the device's qa.ping or the web environment's
declared `build`.

**`g9 harvest --platform <device>`** (`runner/g9.mjs`). Reaches the device exactly like
`run --platform <device>` (adb forward, the bridge port, lease), calls `flow.record.harvest` (drains the
app's passive ring buffer) and writes each candidate to
`<flowsDir>/<flowsFolder>/candidates/<yyyyMMdd-HHmm>-<n>.candidate.json` (`format: "g9/flow-candidate"`,
schemaVersion 1, tags `["@candidate"]`, capture time, device, provenance, the device's steps passed
through untouched). An app build without the command gets a friendly message naming its build.
Candidates are NOT flows: the runner's loaders read only `*.flow.json`, and the daemon's library
walk now skips `*.candidate.json` by name (it used to list any `.json` as a flow).

**Also found and fixed on the way.**
- Device `type` steps typed NOTHING: the driver sent `text`, the bridge reads `args.value` — every
  type step "passed" while the field stayed empty (the device driver).
- The device's consent refusal ("Live access has not been granted") was classified FAIL_PRODUCT:
  the runner's pattern said "has not granted live access". Both wordings classify as
  FAIL_AUTOMATION now.
- Device flows were never validated: `loadDeviceFlows` now runs `validateFlowSpec` with the action
  set widened by the driver's own `dismiss` (the validator takes `{ actions }`), so a malformed
  file stops the run with its name instead of failing step-by-step on the device.
- Device steps never saw `--data` variables at all; they are substituted now (including
  `{{secret:…}}`), and step outcomes are masked like the web path's.

**Docs/tests.** g9.project.example.json shows the environment object form and marks
`operationAliases`/`reportSink`/`volatile` RESERVED — not implemented; runner/README.md covers all
of the above; the extension suite grew from 88 to 100 tests (masking, secrets, requires, --env
rewriting, urlNormalizers both sides, per-env worlds and sidecars, junit `<skipped>`, exit
precedence, the skip ledger, candidate exclusion); the version stays 3.2.1 until this ships.

## 2026-09-27 — v3.2.1: G9 is G9BrowserAgent

**Why.** The product's name is G9BrowserAgent — the repository's, the GitHub releases' — but the app,
the extension, the installer and every screen said "G9". The owner asked for one name everywhere,
before anyone depends on the old one: in the app and the extension, in the files people install and
in what they read, and for the data folder and the AI clients' entry too.

**What was renamed.** Every mention of the product (1,571, by one script with its exceptions spelled
out, then read through): the app (`G9BrowserAgent.exe`, `G9BrowserAgent.app`, the Linux command
`g9browseragent`, `/opt/G9BrowserAgent`, the .deb package `g9browseragent`), the release files
(`G9BrowserAgent-Setup-<v>.exe`, `G9BrowserAgent-<v>-mac-<arch>.dmg/.zip`,
`G9BrowserAgent-x86_64.AppImage`, `G9BrowserAgent_<v>_amd64.deb`), the extension (its manifest name and
toolbar title; the description was shortened to stay within the store's 132 characters, which the
panel suite checks), the window, tray, notifications, the MCP server's name (`G9BrowserAgent`), the
AI clients' entry (`g9browseragent`), the data folder (`%LOCALAPPDATA%\G9BrowserAgent`,
`~/.g9browseragent`), the updater's cache, and the guides, both READMEs and their pictures (made
again). **Kept, on purpose** (docs/INSTALL.md, "Upgrading from G9"): `G9_*` variables, `g9d` and its
protocol (a new app must still recognise an old daemon), `runner/g9.mjs`, `g9.project.json`, the
export format id, the Docker image's `/opt/g9`, and this change log's older entries, which describe
what those versions were called.

**Existing installs follow by themselves.**
- The data folder moves once (`lib/home.mjs`, a copy in `desktop/lib/paths.mjs`): one atomic rename
  by one of its owners — the daemon at its start or the desktop app; every other caller only looks,
  the old folder until the move and the new one after — only for a folder that is
  recognisably G9's, and not at all while something holds files in it (Windows) — then the old folder
  stays in use by every component until a later start. A `migrated-from.json` note makes the app say
  so once and send Setup back to the extension step: the browser knows an unpacked extension by its
  folder.
- AI clients' entries (`migrateRegistrations`): an old-name entry moves to the new name — unchanged
  when its files exist (a developer's checkout), pointed at the app when they are gone; an entry naming
  a vanished executable is repointed; commented files and deliberate entries are left for Setup.
- Start at sign-in follows the new executable (Windows Run key, Linux autostart file).
- The .deb replaces `g9-desktop` (`fpm --replaces/--conflicts/--provides`).

**Found on the way.**
- **Only the folder's owners may move it.** The first version moved the old folder from every
  resolver, and twice that moved the owner's real `%LOCALAPPDATA%\G9`: a one-line check of
  `resolveHome()`, and later the update test's own browser lookup (`engine/find.js`, run by the
  harness in the real environment). Both times it was put back at once, unchanged. Now only the
  daemon at its start and the desktop app move it (`migrate: true`); every other caller only looks —
  the old folder until the move, the new one after — so a library call, a script or a test never
  moves a person's data, and all components still agree. After the change, a full `check.mjs --all`
  and the update test left the real folder where it was. Two daemon tests resolved the real default
  home too; they now run against a temporary profile. And the update
  end-to-end test started the packaged app with the real user profile — with the new start-up
  migration, that would have rewritten this machine's AI-client configs to point at a temporary
  install. The test now gives the app a profile of its own (`USERPROFILE`/`HOME`/`APPDATA`/`XDG_*`)
  and seeds an old-style `g9-browser` entry there to check that it follows the rename.
- The first migration rule repointed every old-name entry at the installed app, which would have
  silently replaced a developer's entry naming their repository. Now only a stale entry is repointed.
- `setup/unit/mcp-http.test.mjs` (3.2.0) ended with `process.exit(0)` while its sockets were closing;
  Node 24 on Windows aborts on that (a libuv assertion). It now exits a moment later.

**The 3.2.0 pipeline failure.** Its log could not be read from here (the credential available reads
code, not builds). Every stage the pipeline runs was repeated on 3.2.0 instead: all 18 offline checks
on Windows under Node 22 (the pipeline's version), the Linux job in a clean Node 22 container, and the
Windows packages with the update test (20 of 20). All passed, so the failure is in a stage that needs
the pipeline itself — most likely Publish, whose first step validates the Azure DevOps and GitHub
tokens stored in the pipeline: they were to be revoked after 3.1.1.

**Runs on 3.2.1 (2026-09-27).** `check.mjs --all` 16 of 18 on the owner's workstation — the two others
fail only there and pass from a clone elsewhere (the self-test's flow library finds the owner's own
`g9.project.json` in a folder above the repository) and under Node 22 (mcp-http, fixed
above). The update end to end on Windows 11, **3.2.0 → 3.2.1 across the rename, 21 of 21**: the
3.2.0 install (`G9.exe`) updated through its own updater, stayed in its folder as
`G9BrowserAgent.exe`, and its old `g9-browser` AI-client entry was moved to `g9browseragent` and
pointed at it; every earlier scenario passed too.

Version 3.2.1 in `package.json`, `extension/manifest.json`, `desktop/package.json` and
`desktop/package-lock.json`.

## 2026-09-26 — v3.2.0: a live view, approvals that travel, and a browser on a server

**One release, built in three steps.** The three parts below were built, tested and (the last two)
deployed as local versions 3.1.0, 3.2.0 and 3.2.1, before the published 3.0.2, 3.1.0 and 3.1.1 of the
shared history existed. They were then rebased onto that history as one release, 3.2.0. Where a part
below says 3.1, 3.2.0 or 3.2.1, it means that local step. The runs at the end are on the rebased tree.

### Part 1 — repositories per project and site, approvals that travel, and a live view

**Asked for.** The owner asked two questions: can an agent open a headless tab so that the person sees
it, humanized; and does the repository keep a site's automations with their history, so that another
install sees them? The answers were "yes, but only in the desktop app, which the agent cannot open"
and "the flows, yes — but not what anyone approved". The owner then asked for all three follow-ups,
"without limits". Reading the code for them turned up two defects.

**Found while reading, and fixed.**
- **A repo flow carried none of its baselines.** `toFlowSpec` keeps a screenshot or aria check's kind
  and a `baselineRef`, and drops the fingerprint, the layout map and the aria lines. `fromFlowSpec`
  cannot bring them back. So a flow with a screenshot or aria check, pulled on another machine or
  imported by the runner before a launched run, could never pass: an aria check with no lines calls
  every node "new", and a screenshot check has nothing to compare. It has been so since FlowSpecs
  existed. The runner's import dropped the launched store's own baselines before every run as well.
- **Pull duplicated every flow.** `flowPull` looked the local copy up by `recording.id`, which a
  FlowSpec never has (`fromFlowSpec` returns `flowId`). Every pull therefore saved every repo flow again
  under a new id, and the list showed each flow once more per pull. `flowStatus` keyed by flow id and
  did not show it.

**What travels (`extension/lib/approved.js`, `extension/lib/flowsync.js`).** Beside `x.flow.json`,
`x.approved.json` (format `g9-approved`) holds the known world a PERSON approved (`isApproved`: a seed
is not an approval) and each screenshot and aria check's baseline, keyed by the FlowSpec step id.
`x.baselines/<step>.png` holds the approved screenshot, to review in a diff (the fingerprint is what
compares).
- It is written on Push, and on every approval of a flow already in a library: `replay.onApproved`.
  The worker writes through the flow library, the launched store through the daemon
  (`writeApprovedAnywhere`: the library that holds the flow). Replays never touch the working tree.
- It is read by Pull, by `browser_recording import_spec` (`approved`, `images`) and by the runner
  (`readSidecar`). `runner spec --out` writes it too.
- `importFlow` is the one way into a store. It finds the local copy by flow id and keeps local truth
  (run history, flakiness, surprises, last signature). It takes each baseline from the sidecar, else
  keeps the local one, stores an image once per content, and takes the LATER human approval. The
  router no longer restores an older known world over one taken from the repository.
- `FlowLibrary` never lists a sidecar as a flow, and removes it with the flow.
- Run history stays local by design. **⤓ History report** (`panel/report.js`) shares it as one HTML
  file.

**Which library.** The daemon offers a library for its own project and for each connected agent's
(`flowlib projects`; `project` on every op; any other path is refused). The Repository card picks the
project and a site (`site` narrows list and status by start URL). The card's line adds "newer
approval in repo — pull" and "approval only here — push to share".

**The live view.** A new daemon role, `viewer`, may list tabs (`watchables`) and watch them, and
nothing else; any other message is refused. It is accepted from an extension origin (web origins
never reach a hello). `panel/watch.html` connects to the daemon as a viewer, because a sleeping
service worker cannot carry frames. It draws tiles of live tabs with the desktop's own cursor code
(`panel/track.js` is a byte copy, pinned by a test). An agent's `browser_tabs action:"watch"`
(read-only, no ownership) makes the daemon send `openWatch` to the newest extension, which opens the
window without taking the keyboard, flashes it, and shows a panel toast. The daemon also sends
`watchRequest` to the desktop app, whose Watch view switches to that tab. `on:false` closes the view.
The panel's Session offers **◉ Live view**, and **◉ Watch** next to an agent in a launched browser
(`currentHandle` in the agent rows).

**Found by the live suite, and fixed.** With these changes, a replay that opened its own launched tab
now and then recorded 0 evidence frames: 3 of 11 runs of the Engine 2 recording section, against 0 of
12 on 3.0.1 run from a worktree. The kept daemon log said `no screencast (Not attached to an active
page)`: the screencast was asked for while the new tab was between two documents. No changed line
touches that path, so 3.1 only changed the timing of a race that was already there.
`lib/screencast.js` now asks again (up to 4 tries, 150 ms apart and growing) for exactly that refusal,
inside its per-tab serial step so the consumer stays registered. Any other refusal fails at once. The
engine logs a start that needed a retry. With the retry the section passed 12 of 12 runs, and the
log showed the retry taking effect in one of them ("started on attempt 2 (the page was between two
documents)"). The full suite passed 372/0.

**Tests.**
- Extension suite: push → sidecar on disk → pull on another machine; no duplicate on a second pull,
  and no image stored twice; the later approval wins, and a seed never travels; a flow without a
  sidecar keeps local baselines; the approve listener, including one that fails; `import_spec` and
  `export_spec` with the sidecar; site filters.
- Daemon: libraries per project (a stranger path refused, `writeApproved` finds the right library).
  The viewer can do nothing but watch; an agent's `watch` reaches the extension; nobody to show it
  to is an answer, not an error.
- Panel: the §13 rows; `watch.js` looks up only `watch.html`'s ids; the page is CSP-clean;
  `track.js` equals the desktop's; the pure repository and report helpers.
- Interaction: the screencast retry.
- Render harness: the Repository card with two projects; a history report parsed back (a hostile
  scope, rows = flows, the data block); the watch page at 360 and 1000 px (a fake daemon socket,
  two tiles drawn, only viewer messages sent, a hostile tab title stays text).
- Live: Engine 2 section `viewer` (an extension-origin viewer watches a headless tab and gets real
  JPEG frames and the agent's pointer; `watch` reaches the desktop app). Engine 1 section 28 (the
  real extension opens `watch.html` on an agent's `watch`; it connects as a viewer and draws the tab
  at 30 fps; `on:false` removes the tile).

**Runs on 3.1.0 (2026-09-26).** `check.mjs --all`: 16 of 16 checks, unit 656 in 12 suites, self-test
136, extension suite 88, the panel render (with the watch page) clean, in 143 s. `engine2-livetest.mjs`
372/0 (328 s), `isolated-livetest.mjs` 202/0 on Edge (daemon, extension and shim all 3.1.0). Not rebuilt:
the installer (the last one is still `G9-Setup-3.0.0.exe`).

### Part 2 — a browser on a server, driven over MCP and watched in a web page

**Asked for.** The owner wants a browser on their server, in Docker, with the extension, that an AI
agent drives and gives tasks to, and whose screen they can watch, behind a password. Maybe two
accounts, so perhaps two containers, run through G9ServerManager (their panel, which has an AI
assistant and controls Docker). They asked for the best proposal, then for it to be built and
deployed on their server through the panel's AI gate.

**The decisions.**
- **One container per account.** Two accounts are two profiles, two logins, two desktops, two
  passwords and two tokens. A crash, a ban or a restore touches one. (One container with two
  profiles would share a desktop and a daemon.)
- **The base: LinuxServer.io's Chromium on Selkies** (a web desktop streamed over WebSocket, the
  browser maximised in it). It was chosen over noVNC stacks (Selkies is smoother and has view-only
  and per-feature switches) and over building a desktop (s6, users and hardening come with it). The
  image is pinned by digest, because it changes weekly.
- **The desktop's Chromium is Engine 1.** Unpacked extensions still load with `--load-extension` in
  Chromium; branded Chrome dropped the flag in 137. The person watching sees exactly what the agent
  does, and can take over for a sign-in or a two-step code. `google-chrome-stable` sits beside it for
  Engine 2 (headless work, watched through the live view).
- **The daemon keeps its local trust.** It stays on loopback inside the container. What is new is
  one front end that may leave loopback, MCP over HTTP (§5 (security.md), §6.7 (components-engine-daemon.md)), and it will not do so without a
  token.
- **A site's terms still apply.** Many social sites forbid automated access in their terms and offer an
  API for business accounts instead. G9 stays human-paced, with a person able to watch and step in,
  but that does not make automation allowed where a site forbids it. The owner was told.

**Built.**
- `mcp/link.mjs` and `mcp/server.mjs` were moved out of the shim unchanged in behaviour (self-test
  136/136 after the move). `mcp/mcp.js` gained `handle(msg)`, and `mcp/http.mjs` is the new transport.
- `engine/manager.js`: `G9_LAUNCH_ARGS` (§6.5 (components-engine-daemon.md)).
- `docker/`: Dockerfile, `compose.yaml` (browser1, browser2), the s6 services, the autostart, the
  health check, README. `.gitattributes` pins LF under `docker/root/`, and the build strips CR anyway.
- Two new unit suites (`mcp-http`, `docker`); `check-plan.mjs` knows them.

**Deployed (the owner's VPS, Ubuntu 24.04, Docker 29.8, through the AI gate).**
- The source was uploaded and `docker build` ran on the server (it has internet, so no image
  transfer): 5.55 GB, Chromium 153, Chrome 154, Node 22.23. A test container passed first.
- Then the panel stack `g9-browser` (created through the panel's API): `g9-browser-1` on 127.0.0.1:9101 (desktop) and 9111 (MCP), `g9-browser-2` on 9102 and 9112.
  Both are healthy with the desktop fixed at 1600×900, and each daemon logged "engine connected:
  engine-1 (extension) v3.2.0".
- Tokens were generated for the deployment and kept in the stack's `.env` (mode 600), never in the
  repository.
- Both endpoints were registered as the panel assistant's MCP servers (`browser1`, `browser2`). The
  panel's own test read "15 tool(s) from g9-browser-agent 3.2.0". The tools are `mcp_browser1_*` and
  `mcp_browser2_*` for the assistant and for gates.

**Checked on the server, per node.**
- The endpoint answered 401 without the token and 403 with a web Origin, and listed 15 tools.
- `browser_status` reported the extension engine connected, and the Chromium user agent.
- On Engine 1: opened a tab, took a snapshot (the page's tree), and a screenshot (a JPEG of the page).
- On Engine 2: headless `google-chrome` 154 launched from the container with a lease, opened a page
  and took its snapshot. The lease released on disconnect and the engine stopped.
- The same calls also went through the panel's gate (`mcp_browser1_browser_tabs`).

**Found on the server, and fixed.** Every HTTP session that ended was logged by the daemon as "shim
exiting". `DaemonLink.close(reason)` now takes a reason, and the endpoint says "MCP session ended",
"idle", "evicted" or "re-initialized". The test asserts it.

**Not done.** The two public names needed A records, which the owner was to add (the zone was not
in a panel DNS provider then). The nginx sites are ready and passed the
panel's preview (`problems: []`):
- the desktop behind basic auth, TLS from Let's Encrypt, HSTS and WebSockets;
- `location = /mcp` with `auth_basic off`, because the token is its lock.

**Runs on 3.2.0 (2026-09-26).** `check.mjs --live` for this change passed 15 of 15 checks in 587 s:
- unit suites: daemon 102, desktop 181, engine 56, panel 84, version 8, check 13, mcp-http 8, docker 5;
- self-test 136, extension suite 88, the panel render, links;
- `engine2-livetest.mjs` 373/0 (330 s), `isolated-livetest.mjs` 212/0 on Edge (223 s).

The unit suites this change does not reach (humanize, interaction, platform-cdp, world, seam, sites)
were not re-run; their last results are 3.1.0's. The extension suite first failed on one source pin:
it read the daemon port from `mcp/shim.mjs`, which moved to `mcp/link.mjs`, so the pin now follows
it. The installer was not rebuilt.


### Part 3 — the public names, and five things the running nodes showed

**Asked for.** The owner saw other sites on the server with certificates, but no browser1 or
browser2, and asked whether the settings were right.
- **Why they were missing:** none had been created. When I first looked, the panel had no DNS
  provider for the domain. One was added minutes later, and I did not check again; the DNS watch only
  looked for the records.
- **What was done:**
  - The A records were created through that provider, DNS-only, as the other sites are.
  - The nginx sites were created from the definitions that had passed the preview: Let's Encrypt
    certificates valid to 2026-12-25, basic auth, HSTS, WebSockets, and `/mcp` with `auth_basic off`.
- **Checked over the internet, per node:**
  - HTTP is redirected to HTTPS.
  - The desktop answers 401 without the password or with a wrong one, and 200 with the right one.
  - `/mcp` answers 401 without the token; with it, `initialize` and 15 tools.
  - Node 2's headless Chrome opened node 1's public desktop and showed its browser: TLS, the
    password and the WebSocket stream all worked.

**Found by looking at the running nodes, and fixed.** Each was measured on the server before and
after the fix.
- **A stop killed Chromium mid-shutdown.** The desktop's own stop (`svc-de` finish) signals every
  process at once, compositor included.
  - Before: the profile said `exit_type: "Crashed"`, and the next start showed "Restore pages?".
  - Fix: `svc-g9-quit` closes Chromium with SIGTERM before the desktop stops. SIGTERM alone ends the
    session properly; the profile then says `SessionEnded`.
  - Two wrong turns first. A `finish` script raced the desktop's stop, because s6-rc does not wait for
    finish. Depending on `svc-de` alone let D-Bus and PulseAudio stop beside it, and Chromium died
    anyway.
  - After the fix: `SessionEnded`, and no bubble.
- **A browser closed in the desktop stayed closed**, and Engine 1 with it.
  - Fix: `RESTART_APP=true`.
  - Measured: back in 3 s, and the extension reconnected ("engine-1 reconnected after 3 s").
- **An image update never reached an existing node.** LinuxServer copies `/defaults/autostart` into
  `/config` only when it is missing. Fix: `init-g9-desktop` copies it on every start, and the
  switches moved into the image (`g9-chromium`).
- **Chromium ran the first image's extension code.** The profile's service-worker script cache held
  3.2.0's `sw.js` and its modules, all from the first start, under a 3.2.1 manifest. The daemon
  reported 3.2.1, because it reads the manifest.
  - Fix: `g9-chromium` clears `Default/Service Worker` when the extension in the image changed (a
    hash of its files).
  - Measured: the cache then held the new `sw.js`.
- **A welcome tab on every start.** A `--load-extension` extension is installed again on every
  browser start and its storage is wiped, so each start is a first install.
  - `sw.js` now treats an `install` with a version on record as a restart. That helps wherever the
    storage survives.
  - On the node, the image's `deployment.json` (`welcome:false`) stops the tab.
  - Measured: only the New Tab after a start.
  - The storage wipe itself is a gap (§8.4 (gaps-platform.md)).

**On the side.** Docker Hub answered 403 to a metadata lookup for `node:22-bookworm-slim` during a
rebuild. Node was then taken from the previous local image (`--build-arg NODE_IMAGE=`); the
Dockerfile allows exactly that.

**Tests.**
- Seam: an `install` with a version on record (the same version opens nothing; another version is an
  update); a browser node's `deployment.json` opens no welcome tab.
- Docker: the stop order (the watchdog, then svc-g9-quit, then svc-de, D-Bus and PulseAudio); the
  TERM trap and no finish script; the autostart refreshed from the image; the service-worker cache
  cleared on a changed extension; `RESTART_APP` and `stop_grace_period`.

**Runs on 3.2.1 (2026-09-26).** `check.mjs --live` for this change passed 14 of 14 checks in 264 s:
- unit suites: seam 16, docker 6, daemon 102, desktop 181, engine 56, panel 84, version 8, check 13,
  mcp-http 8;
- self-test 136, extension suite 88, the panel render;
- `isolated-livetest.mjs` 212/0 on Edge.

Engine 2 was not reached by the change, so its live suite was not run. On the server, both nodes run
3.2.1: healthy, both public addresses as above, and the panel's MCP test reads "15 tool(s) from
g9-browser-agent 3.2.1".


**Runs on the rebased tree (3.2.0, 2026-09-26).** `check.mjs --release` passed 21 of 21 checks in 695 s:
- unit: 690 tests in 15 suites (desktop 194, daemon 103, panel 84, interaction 78, engine 57,
  humanize 51, platform-cdp 34, world 26, seam 16, check 13, version 8, mcp-http 8, sites 7, docker 6,
  runtime 5);
- self-test 136, extension suite 88, the panel render, links;
- `engine2-livetest.mjs` 373/0 (332 s) and `isolated-livetest.mjs` 212/0 on Edge (221 s).

The rebase moved the shim's daemon start (`lib/runtime.mjs`) into `mcp/link.mjs`, and its connection
after `initialize` into the split shim. It also renamed the markers of this work from (3.1) and (3.2.1)
to (3.2). The browser nodes already deployed run the local 3.2.1 build, whose code is this release's.

Version 3.2.0 in `package.json`, `extension/manifest.json`, `desktop/package.json` and
`desktop/package-lock.json`.

## 2026-09-26 — v3.1.1: the first update from the published releases, and pictures that say so

**Why.** 3.1.0 is the first release on GitHub. Two things could only be done after it existed: the
update test against the real feed, and README pictures whose update status is true.

**The update from GitHub, end to end** (`desktop/test/update-e2e.mjs --feed official`, real
packages, no settings written): an older build of the 3.1.0 source (3.0.999), freshly installed,
checked `github.com/ImanKari/G9BrowserAgent` by itself, downloaded the published 3.1.0 from GitHub's
storage (SHA-512 from the release's `latest*.yml`), installed it and restarted as 3.1.0.
**Windows 11, the owner's workstation: 6 of 6** (the extension in Chrome 153 connected before the
update). **Linux AppImage, a clean Ubuntu container: 6 of 6** (the published `G9-x86_64.AppImage`
replaced the installed file byte for byte; Chrome could not be downloaded into the container that
time, so the extension half ran only in the pipeline's local-feed test, 20 of 20 with Edge). Found on
the way: Node on the owner's workstation cannot reach `api.github.com` (a network timeout; git,
Docker and the app itself can), which is why the check goes through the app, as a person's would.

**The pictures.** Made again from the 3.1.1 source in the neutral container: the footer and
Settings → Updates now read "up to date (3.1.1)" — a real check against the published releases —
instead of "no G9 release is published yet", and the Engines view shows the launched tabs' titles
(the 3.1.0 fix). The README and README.fa gained the Updates picture.

No runtime behaviour changed. Version 3.1.1 in `package.json`, `extension/manifest.json`,
`desktop/package.json` and `desktop/package-lock.json`.

## 2026-09-26 — v3.1.0: Windows, macOS and Linux packages, updates from the official releases

**Why.** G9 is published on GitHub, so a person should be able to download it for their system, and
an installed G9 should find and install new versions by itself — with nothing to configure, never
in the middle of a run, and with the browser extension following the app.

**Packages.** `desktop/scripts/build.mjs` (replacing `build-win.mjs`) builds for the system it runs on:
Windows `G9-Setup-<v>.exe` (NSIS, per user, as before); macOS `G9-<v>-mac-{arm64,x64}.dmg` and `.zip`
(the ZIP is the updater's format); Linux `G9-x86_64.AppImage` and `G9_<v>_amd64.deb`, each with its
`latest*.yml`. What was Windows-only, found by reading every platform branch: the background policies
(registry; now reported as not applicable elsewhere), the browser search (App Paths in the registry;
macOS and Linux got their own candidate lists), the MCP config folders (`%APPDATA%`; now the system's
own), the extension picker's wording, the login item (Linux has none in Electron; G9 writes an XDG
autostart entry), the app menu (macOS needs one for Cmd+Q and editing shortcuts) and the Chrome for
Testing pin (now pinned for win64, mac-x64, mac-arm64 and linux64).

- **macOS is unsigned** (the owner's choice: no Apple Developer ID yet). It is signed ad hoc so it
  runs on Apple silicon, Gatekeeper asks once, and — because Squirrel.Mac installs only into a
  Developer-ID-signed app — updates are *manual*: G9 checks, downloads nothing, and says where the
  release is. An app started from a disk image or Downloads runs translocated; the wizard refuses to
  write that path into MCP configs.
- **The AppImage keeps one name.** electron-updater's `AppImageUpdater` (read in its source) replaces
  `$APPIMAGE` in place only when the file name has no version; otherwise it writes a new versioned
  file and deletes the old one — breaking every MCP entry that named it. So the AppImage is published
  as `G9-x86_64.AppImage`.
- **An AppImage cannot be named from inside.** It runs from a mount that vanishes when it exits, so
  MCP entries, the daemon and scheduled runs start `$APPIMAGE <G9_HOME>/bin/g9-run.mjs <script>` in
  Node mode (`lib/runtime.mjs`). **Found in a clean Ubuntu container:** the AppImage's AppRun adds
  `--no-sandbox` in front of the arguments when unprivileged user namespaces are off (Ubuntu 24.04,
  containers), and Node then exits "bad option: --no-sandbox" (9). G9 passes `--no-sandbox` after the
  script instead, where AppRun leaves it, and the bootstrap drops it.
- **The .deb** installs to `/opt/G9`; replacing it needs root, so it is updated by hand too.

**Updates.** The default source is now the official releases (`updateMode: 'official'`,
electron-updater's `github` provider on `ImanKari/G9BrowserAgent`: `releases.atom`, `/releases/latest`,
then that tag's `latest*.yml`, read from github.com, not the rate-limited API). `custom` keeps the old
https feed (a 3.0.x settings file with a URL and no mode stays on it); `off` never checks. New in the
prompt and in Settings: **Skip this version** (never downloaded again) and **Install when I quit G9**;
a manual install mode (macOS, .deb) with **Open the release page**. A 404 or an empty release list now
reads "no G9 release is published at the official releases yet" instead of a stack trace.

**The extension follows the app, and now always.** The daemon and its clients carry an `installId` (the
AppImage file or the resource folder) beside the version, so "same version, different install" is seen
too. **Found by the real update test:** after an update the app refreshed `G9_HOME/extension`, but the
extension was reconnecting at that moment, so the reload was sent to nobody (`reloadSent: 0`) and the
browser kept the old version. The daemon now catches it up: when an extension older than the daemon
says hello and `G9_HOME/extension` already holds the daemon's version, it asks that extension once to
reload, after its calls in flight (at most 60 s); never in a loop (`daemon.test`).

**The real update test** (`desktop/test/update-e2e.mjs`, no fakes). It installs an older build of the
same source (built with `--as-version`), gives it a temporary `G9_HOME` and a random port, serves the new
packages from a local feed that can corrupt or cut off a download, and drives the running app through
its own window over the DevTools protocol. Scenarios: corrupt download refused by SHA-512; a download
cut off 50 times still completes; skip; a busy daemon (a launched browser) defers the install; install
when I quit; the new version starts with a new daemon, `G9_HOME/extension` refreshed and reloaded, no
mismatch; the reload waits for a call in flight; macOS's manual notice; and, against GitHub, a fresh
install with no update settings finds, downloads and installs the published release. **Windows, on the
owner's workstation: 3.0.1 → 3.1.0, 20 of 20 checks** (installed silently into a temporary folder,
uninstalled at the end). **Linux AppImage, in a clean Ubuntu container: 13 of 13.** **In the pipeline, on hosted machines
(Azure DevOps run 487, 3.0.999 → 3.1.0 through the local feed): Windows 20 of 20, Linux AppImage 20 of
20 (with Edge 153 for the extension), macOS 6 of 6 (the manual path).** It also found:
`build.mjs` staging `node_modules` through a junction lost `electron-updater`'s dependencies in the
packed app (`fs-extra`; the older build could not update at all) — now copied, and
`verify-artifacts.mjs` checks every production dependency is inside each `app.asar`; and `main.mjs`
loaded Electron when run by plain Node (the smoke test printed two lines).

**CI/CD.** `azure-pipelines.yml` (§7 (testing.md)): Validate on Windows, Linux and macOS; Package and the real update
test on each; Release (checks, SHA-256 sums, notes from this entry); on `main` only, Publish: tag in
Azure, mirror to GitHub, and a GitHub Release whose assets are verified before and after it is made
public (`setup/github-release.mjs`). The first run on `main` (488) stopped at its first Publish step,
before anything was tagged or published: PowerShell read `"… is $head: bump …"` as a scope-qualified
variable and refused to parse the script. It is `${head}` now, and every `pwsh` block of the pipeline
was put through PowerShell's own parser. Publish runs only on `main`, so no branch run could have
shown it.

**Also.** The desktop Engines view refreshes the tab list when it opens, so a tab opened since no
longer shows as "Untitled" (seen in the README pictures). The MCP shim connects after `initialize` (an agent was
registered as "mcp-agent" in a race, seen as a flaky self-test on CI). `.gitattributes` makes every text
file LF: the extension suite compared file text and failed on a Windows checkout with `autocrlf`. The
unit runner's PASS counter had a control character where `\b` was meant, and counted nothing. The live
`window.open` test waits for the first paint before it clicks (a hosted CI machine received the click
before the button was hit-testable). On the hosted Ubuntu 24.04 machine a browser the daemon launched
aborted at start: without unprivileged user namespaces Chromium falls back to its setuid sandbox
helper, and that image's `msedge-sandbox` was not root-owned with mode 4755. The pipeline now restores
the helper as the package installs it (so G9's browsers run sandboxed there, as on a desktop), and
`engine/launch.js` turns that abort into the fix (`sandboxHint`), with `G9_BROWSER_NO_SANDBOX=1` as an
explicit, Linux-only opt-out for containers (`engine.test`). The README is new, for people who use G9, in English and Persian
(`README.fa.md`), with pictures from a real run (`setup/docs-screenshots.mjs`, `docs/assets/`); the
technical reference moved to `docs/REFERENCE.md`. License: MIT (`LICENSE`).

Version 3.1.0 in `package.json`, `extension/manifest.json`, `desktop/package.json` and
`desktop/package-lock.json`.

## 2026-09-26 — v3.0.2: ready for a public repository

**Why.** The repository is to be published and mirrored automatically, so it has to hold nothing
private and nothing that only made sense while v2 and v3 were being planned.

**The planning documents are gone.** The v2 implementation plan, the v3 UX plan and the v1 extension
backlog were removed, from this tree and from the history. What they held that still matters moved
into the guides before they went:
- the twelve decisions D1–D12 → §2.0 (decisions.md); the verified Chromium facts and their sources → §2.8 (verified-facts.md); the
  standing rules R1–R9 → §2.9 (decisions.md);
- the phases P0–P8 and what each shipped → the v2.0.0 entry below;
- the v3 decisions U1–U10 with their evidence and the as-built differences, and the icon prompt → §6.10 (components-desktop-panel.md);
- the backlog items EXT-01 … EXT-17 and what each still lacks → §8.5 (backlog.md); the owner decisions still open → §8.6 (backlog.md);
  the spikes that were described but never run (showroom driver, `tabCapture`, virtual desktop, the fork) → §8.4 (gaps-platform.md);
- the humanize and stealth specification was already in [docs/HUMANIZE.md](docs/HUMANIZE.md) and
  [docs/STEALTH.md](docs/STEALTH.md); HUMANIZE gained the one rule it lacked (where the pointer starts);
  the update and install design was already in [docs/INSTALL.md](docs/INSTALL.md), which gained the store option.

Every citation of a plan section in code, tests and docs (about 150) now names the guide section that
holds the content.

**Nothing private.** Test fixtures used a real product domain and a real admin site; they are now
`acme.example` and `contoso.example`, with the same shape, so the tests still exercise what they did.
Two personal showcase pages in `setup/` (not used by any test) were removed. A scan of every blob in
the history for keys, tokens, passwords, connection strings, private keys and local paths found no
credential; the few matches are documented test values (AWS's example key, `g9secret`, `v1-token`).

No runtime behaviour changed. Version 3.0.2 in `package.json`, `extension/manifest.json` and
`desktop/package.json`.

## 2026-09-25 — v3.0.1: the owner's icon, and checks that fit the change

**The icon (U9, §6.10 (components-desktop-panel.md)).** The owner generated the artwork (1254×1254, transparent: a browser
window with "G9", a robot, a cursor, an orbit). The new `setup/make-icons.ps1 -Source <png>` writes
`extension/panel/icon16/32/48/128.png`. It crops to the drawing, halves the image step by step, and
finishes with one bicubic resize in premultiplied alpha, so transparent edges stay clean. Looked at
in a preview sheet on light and dark: 128, 48 and 32 px read well. At 16 px the whole scene was a blur,
so 16 px uses a crop of the browser window with "G9" (three crops were compared). The manifest gained
a 32 px icon, which the toolbar uses on high-DPI screens. The desktop app's icons, drawn in code and
coloured by state, are unchanged.

**Why a change waited so long, measured.** The owner asked why tasks take hours with no sign of
progress. The session log answered it (tool calls against their results' timestamps, and the
sub-agents' own logs). The v3 task ran about 5 hours: stage 1 (daemon and worker) 42 min, stage 2
(the panel) 94 min, the review 35 min, then fixes, full test rounds and the docs. Only about 37 minutes
of it was tests. Inside the sub-agents, 7, 3 and 2 minutes of tool time against 35, 91 and 33 minutes
of writing code. So tests were not the main cost of a large task. They were the whole cost of a small
one, because every change got the full battery: unit 240 s (interaction 141 s of it, one suite after
another), self-test 10 s, extension suite 30 s, desktop, 9 minutes of live suites, and an installer
build. Nothing said what was running: the unit runner printed nothing during a suite, and a live suite
redirected to a file looked the same as a hang.

**What changed.**
- `setup/check.mjs` and `setup/check-plan.mjs` (§7.0 (testing.md)): only the checks the changed files reach, 4
  at a time, longest first, with a progress line every 15 s and a warning after 90 s of silence. Live
  suites are only named unless asked for. `--plan` shows the plan and an estimate. npm scripts `check`,
  `check:all`, `check:release`.
- `setup/doclinks.mjs`: the link check a documentation-only change runs (0.2 s for 14 files).
- `setup/unittest.mjs` prints a progress line every 15 s while a suite runs.
- New unit suite `setup/unit/check.test.mjs` (13): the plan never skips what a change reaches, and a
  new module no check reaches fails the suite instead of silently running everything each time.
- AIGuide rule 6 and §7.0 (testing.md) say what to run when; the README's Tests section says the same.
- Not changed, on purpose: the interaction suite's real timers (faking the clock would test less) and
  `npm test` (install.ps1 and the docs name it; it keeps running everything, one suite after another).

**Found while building it.** File names in comments are written in backticks, so the first literal
scan counted every comment that named a file as a dependency, and a test page pulled in half the
extension. Literals are now quotes only. The planner's own test names paths as strings, so the planner
counts those as references too. The tests look past that one-second over-approximation instead of
hiding it.

**Runs on 3.0.1 (2026-09-25).** `check.mjs --all` three times: 16 of 16 checks, 651 unit tests in
12 suites, in 142 s. The same checks one after another take ~300 s. The interaction suite took
142 s in parallel and 141 s alone, so no timing test felt the load. Not re-run for 3.0.1: live
suites, the installer build (the last one is still `G9-Setup-3.0.0.exe`), because the change touched
icons, test tooling and docs only.

Version 3.0.1 in `package.json`, `extension/manifest.json`, `desktop/package.json` and
`desktop/package-lock.json`.

## 2026-09-25 — v3.0.0: the side panel earns its place (U1–U10)

**Why.** The owner asked what Attach current tab, Auto-attach, Pop out tab and Send to background do,
and whether the panel could be better. Reading the code answered most of it: the daemon pins each
agent's tab at its first call, so **Attach** had no job left but early capture; three agents showed as
three identical rows; Pop out and Send to background prevent one failure, a hidden tab, but asked the
person to foresee it; Automation and Issues were flat lists that used none of the index fields already
stored. A UX plan set ten decisions (U1–U10, now in §6.10 (components-desktop-panel.md)); the owner approved all of them. No
engine capability, tool semantics, ownership or halt rule changed.

**Daemon and protocol.** `daemon/daemon.js` pushes `{type:'projects', domains, projects}` to extension
engines (DAEMON_PROTOCOL §5): the hosts of the `environments` URLs in each CONNECTED agent's
`g9.project.json`, one row per project file naming its agents, sent after each engine's welcome and
coalesced (≤ 100 ms) on agent connect and disconnect. `#agentsFor` rows now carry `project`, `cwd`,
`current` (this browser's Chrome tab id) and `currentEngine` (`'extension'`, `'launched'`, or
`'elsewhere'` for a tab in another browser's extension), pushed again when an agent's current tab
changes. The daemon line in the panel no longer names a project.

**Extension.** `extension/lib/sites.js` (new, pure): `siteOf` (origin), `parseDomain`, `hostMatches`
(the exact host or a subdomain, never a look-alike; a port only when the domain names one; http(s)
only), `displayUrl`. `state.js`: `autoAttach` is `'off' | 'project' | 'all'`, default `'project'`; a
stored v2 boolean becomes `'all'` or `'off'` once, with one activity line, so an existing install
keeps its choice. `sw.js`: Project sites attaches only tabs on `projectDomains` and never detaches a
tab; new panel commands `focusTab` (allowed while Stop is on: the person's own gesture), `recordNow`
(attach, optionally reload to capture the load, one activity line) and `setAutoAttach {mode}` (the
legacy `{enabled}` still accepted); an agent's input refused because its tab is hidden is recorded in
`state.blocked` and broadcast as `agentBlocked`, cleared (`agentUnblocked`) when the tab is shown, a
later call reaches it, it is popped out, handed off or closed, or its agent disconnects. `cdp.js`
records `attachedSince`. `store.js`: the issue index carries `site`, `severity`, `tags` and `evidence`
counts (from attachment metadata, never bytes) and follows each attachment added or removed; an index
written before v3 is completed once, serialized, the first time it is read, and never loses an
entry. `browser_status.autoAttach` stays a boolean (true only when auto-attach captures something), and
the mode is the new `autoAttachMode`, so `if (status.autoAttach)` in an agent keeps meaning what it did.

**Panel** (`extension/panel/`, rewritten; §6.10 (components-desktop-panel.md)). Session: no Attach button, **Record from now** with
*reload to capture page load*; Auto-attach as three radios; agents per project with a clickable tab
chip; the current tab as origin plus a middle-truncated path; Pop out and Send to background folded
into one **Keep working elsewhere** row and offered in a toast above the tab bar when an agent is
blocked. Automation: site → suite → flow, an affinity header for the site in front of the person,
filters (site, suite, tag, verdict, flaky, text), **Run N flows in** *scope* over exactly what the
filter shows, and a drawer per flow with its run history and editable section, suite, tags, test
cases and start URL. Issues: site → status, severity, age, tracker key and evidence chips, filters,
the editor restyled. One token and component system in `panel.css`, light and dark. No script builds
HTML from strings; links are http(s) only and open with `noopener noreferrer`.

**Independent review, then fixes.** A read-only review of the finished change found no security
problem and eight defects, all fixed with a test each:
1. The version had not been bumped (now 3.0.0, and the manifest's `default_title` names v3).
2. Project sites outlived the daemon, and 3. blocked-agent alerts outlived their agents after a daemon
   restart (agent ids restart at `agent-1`): `transport.js forgetDaemonState()` clears
   `projectDomains`, `projects` and `blocked` when the link closes or is dropped, and tells the panel.
4. One malformed flow froze the Automation list: `recUpdate` now requires lists of strings for `tags`
   and `qaTestCaseIds` (a comma string becomes a list, anything else is refused), and the panel reads
   stored strings as lists.
5. Arrow keys in the Auto-attach group switched the mode (native radios): an arrow key now only
   moves focus, and the panel says to press Space to switch.
6. Some hidden-tab refusals raised no alert: `interact.js noInputError()` marks every such error
   `hidden = true`, including the witnessed and `select` paths.
7. An environment with variables but no name showed as `[object Object]`: the recording index keeps
   an environment only as a name.
8. A suite named "none" merged into "No suite": the panel's no-suite key is now a value no suite can
   have (`NO_SUITE`).

Found while fixing: `recUpdate` dropped the `qaTestCaseIds` the panel sent (it was missing from the
allow-list), and a flow had no way to get a start URL, so it could never leave "No start URL". Both
fixed: `qaTestCaseIds` and `startUrl` (http(s) only; an empty value clears it) are accepted, the MCP
schema of `browser_recording` lists them, and the drawer has a Start URL field.

**Deviations from the approved decisions, on purpose.** `browser_status.autoAttach` stays a boolean beside the new
`autoAttachMode` (above). `currentEngine` has a third value, `'elsewhere'`. An agent working in a
launched engine is shown as "working in a launched browser", with no title or URL, as U4 asked. The migration keeps a v2 install's
choice (off → Off) instead of moving everyone to Project sites; only an install that never saved its
settings gets the new default. Verdict labels are short ("Product fail", "Test fail"). The dark
theme's accent is `#9d97f5` for contrast. **U9 (the icon) is not done:** it waits for the owner's
artwork (the prompt is in §6.10 (components-desktop-panel.md)); the v2 icons are unchanged.

**Tests.** New suite `setup/unit/sites.test.mjs` (7). Daemon 97 → 100 (projects push, agent rows,
environment hosts), panel 75 → 82 (v3 structure, the no-HTML scan, pure helpers, the transport
forgetting daemon state), extension suite 78 → 82 (issue index and its one-time completion, `recUpdate`
lists and start URL, environment as a name), seam checks inside the existing tests (auto-attach modes
and migration, project-only attach, `focusTab` under Stop, `recordNow`, `attachedSince`, the blocked
bookkeeping), interaction (the `hidden` flag), and the isolated live test's section 18 now drives the
three settings. New dev harness `setup/panel-render.mjs`: the panel with a stubbed `chrome` and
realistic fixtures, 26 pictures at 360 and 1000 px in light and dark, failing on page errors, overflow,
injected markup, `[object Object]`/`NaN`, a malformed flow that will not open, or an arrow key that
switches Auto-attach. Looking at those pictures is how the "none" and malformed-flow defects were
confirmed fixed.

**Runs on 3.0.0 (2026-09-25).** `unittest.mjs` 638 in 11 suites, `selftest.mjs` 136, `extensiontest.mjs`
82, desktop 14 files, `engine2-livetest.mjs` 366/0 (327 s), `isolated-livetest.mjs` 198/0 on Edge
(daemon, extension and shim all report 3.0.0), `panel-render.mjs` clean, and the installer
`G9-Setup-3.0.0.exe` (103,620,667 bytes, unsigned) with `test:packaged` 7/7 and a payload identical to
the repository.

Version 3.0.0 in `package.json`, `extension/manifest.json`, `desktop/package.json` and
`desktop/package-lock.json`; the docs that name the release moved with it.

## 2026-09-25 — v2.0.3: the popped-out window that opened behind the person's own

**Reported from real use.** The owner pressed **⧉ Pop out tab** in the side panel: the tab disappeared
from its window and no new window appeared.

**Cause (`extension/tools/tabs.js` `popout`).** The window was created unfocused, the size of the source
window (usually maximised) and 40 px lower, and then the person's window was raised again. The new
window therefore landed entirely behind the person's window. That is worse than confusing: on Windows a
window that another window covers completely is occluded, and Chromium stops rendering it unless the
`WindowOcclusionEnabled` policy is off (§2.8.1 (verified-facts.md)) — the opposite of what popping out is for. The
Engine 1 live test pops out through an agent's call, with an explicit size, in a headless browser
where no window can cover another, so it could not see this.

**Fix: two callers, two rules.**
- **The person** asked to see the window. The panel command `popout` (`extension/sw.js`, sent by
  `extension/panel/session.js`) calls `popout(tab, {focus:true})`: the window is created focused, in
  front, and nothing is handed back. As before, the panel's own button works while Stop is on.
- **An agent** (`browser_tabs action:"popout"`) must not take the person's keyboard. Its window is
  created unfocused, and focus goes back to the person's window only if the browser moved it (that
  window no longer reports `focused`): raising it unconditionally is exactly what buried the popout.
  The tool's `focus` argument now also applies to popout (`mcp/tools.js`): `focus:true` creates the
  window in front and focused.
- **Default geometry** (`popoutGeometry(source, {width, height, left, top})`, exported): half the
  source window's width and three quarters of its height, clamped to 640–1280 × 480–1000, at the
  source's top-right: its right edge 24 px inside the source window's, its top 72 px below the source's
  top. It is visibly a separate window, never an exact copy of a maximised one. Explicit
  `width`/`height`/`left`/`top` win.
- **The result says what the page says.** It carries `focused`, and `visible`: `document.visibilityState`
  read in G9's world about 600 ms after the move (`POPOUT_VISIBILITY_SETTLE_MS`; occlusion is computed a
  moment after the window settles), `null` when it could not be read. The note says that a window
  another window covers completely stops rendering on Windows unless the policy is off (docs/INSTALL.md);
  when `visible` is false it says the window is not visible now and names the remedies
  (`browser_tabs action:"focus"`, or the policy). The panel shows a `visible:false` result as a failure,
  with that note, and the help text under its button says the same (`extension/panel/panel.html`).

**Tests.** `setup/unit/seam.test.mjs` drives `sw.js` over its stubbed `chrome`. The panel's popout
creates the window with `focused:true` and `state:'normal'`, never raises the person's window over it,
and reports `focused:true`, a `visible` field and a note that says not to minimise the window; it also
works while Stop is on. The default geometry for a maximised 1936×1048 source is narrower and shorter
than the source and inside it, and explicit geometry comes back unchanged. An agent's popout (a relayed
`browser_tabs` call) is created with `focused:false`, does not raise the person's window, and reports
`focused:false`. The seam suite's count grows with these checks. **Not measured:** no harness puts a
window on screen, so the reported case, a real maximised window in front, has not been driven in a real
browser. The isolated Engine 1 live test's popout section (16) checks the move itself: headless, with
an explicit size, no reload, the same tab handle, input delivered.

**Found while testing the fix, and fixed in the same release.**
- **The browser refused the new placement outright.** The first run of the Engine 1 live test on the
  fix failed at section 16 with `Invalid value for bounds. Bounds must be at least 50% within visible
  screen space`: headless Edge there runs a window larger than its virtual screen, so the top-right
  placement fell off-screen and the tab stayed where it was. The extension cannot see the screen (that
  needs the `system.display` permission), so `createPopoutWindow` now tries the preferred placement,
  then the same size at the source window's top-left plus 40 px, then the size alone, then the
  browser's own choice. Only an explicit `left`/`top` from the caller is kept as given; a size alone
  still gets the fallbacks (the live test asks for 900x700 and no position). The seam suite's stub now
  answers Chromium's real refusal on demand and checks each step of that chain.
- **An agent's `focus:true` never reached the extension.** `daemon/router.js` forwarded only
  `width`/`height`/`left`/`top` for popout (found by the 2.0.3 documentation audit), so the
  argument the tool description advertises silently did nothing. It now travels, and a new router test
  in `setup/unit/daemon.test.mjs` checks that focus and geometry reach the extension with the Chrome tab
  id and that the result comes back as a handle.
- Smaller corrections the same audit found: the agent instructions said "the last four snapshots of a
  page" stay usable where `refs.js` keeps four **per caller**; the hidden-tab refusal now also says a
  completely covered popout stops rendering without the policy; the desktop's Setup view said the CfT
  download is about 150 MB (it is 205 MB); `runner/g9.mjs` help now states the real defaults of
  `--browser` and `--port` and lists `--token`; `engine/launch.js` documents close()'s full result.

**Runs on 2.0.3 (2026-09-25).** `unittest.mjs` 621 in 10 suites, `selftest.mjs` 136,
`extensiontest.mjs` 78, desktop 14 files, `engine2-livetest.mjs` 366/0, `isolated-livetest.mjs` 196/0 on
Edge with the real popout (a new window, no reload, the same handle, input delivered, not minimised),
and the installer `G9-Setup-2.0.3.exe` (103,591,675 bytes, unsigned) with `test:packaged` 7/7 and a
payload identical to the repository.

Version 2.0.3 in `package.json`, `extension/manifest.json`, `desktop/package.json` and
`desktop/package-lock.json`; the docs that name the release moved with it.

## 2026-09-24 — v2.0.2: three defects that only a flaky test could find

A full re-run of the suites on the untouched 2.0.1 tree failed where the same suites had passed twice
the day before. Three tests were flaky. Chasing each to its root found **three real product defects**
and six tests that measured the machine instead of the product. Nothing here was visible in a single
green run, which is the point worth remembering: on this codebase a flaky test has twice now been a
defect wearing a disguise.

**Defect 1 — replay could miss a late error (`extension/tools/replay.js`, `awaitQuiet`).** The quiet
window after the last step treated `pending` — a LEVEL, the count of requests still in flight — as if it
were an edge, and stamped the clock from the last poll that still saw one. `observe.js` moves no counter
when a request FINISHES, so nothing reset that clock afterwards: with a slipped poll, replay returned a
quiet verdict from a moment when the page demonstrably was not quiet, before the late response existed.
That is exactly the surprise-attribution race the function was added to close. The clock now cannot start
until a poll has observed `pending === 0`. Measured: `setTimeout(20)` on this machine lands at 21–168 ms
under load; a paired A/B of old against new, 30 blocks of 20 runs each under load, reproduced the
reported failure almost verbatim on the old code (29/30 blocks) and 30/30 clean on the new.

**Defect 2 — the evidence prune raced itself (`daemon/evidence.js`).** `startRun()` fired `prune()`
without awaiting it, so an explicit `prune()` or another run starting overlapped it and two recursive
deletes walked the same run directory. Measured under load: 16 of 80 concurrent pairs had the first
`rm` fail with EPERM, and in 5 of 80 the directory was still on disk when that call returned — so
`await prune()` did not mean pruned, and `settings.evidence.keepRuns` was silently not honoured.
Prune is now serialised through a chain, and the delete carries the same short Windows EPERM/EBUSY
retry that `paths.js` already uses for renames. A/B under load: 16/80 → 0/80 failures.

**Defect 3 — a launched-engine watch could be overtaken by its own stop (`engine/manager.js`,
`daemon/daemon.js`).** `#watch` awaited `engines.watch(handle, true, …)` after its cancel guard, and an
unwatch arriving during that await reached `EngineManager` first. `EngineManager.watch` had no ordering
of its own: every guarantee came from `extension/lib/screencast.js`'s private per-tab chain, a module it
imports optionally and treats as absent-able. Driving a real daemon with a gated screencast layer left a
tab `running=true` with zero consumers and zero watchers. `watch()` is now a thin wrapper over a
per-(tab, consumer) chain, so the last request wins for the whole of a watch — the map, the pointer
subscription, the watchdog and the screencast — not just the CDP calls. The opposite state needed no race
at all: when the start rejected, the daemon logged it and still answered `{watching:true}`. It now undoes
the watcher and answers `{watching:false, problem}`; `desktop/renderer/views/watch.js` shows that reason
instead of waiting forever for a first frame, and DAEMON_PROTOCOL §6 documents the field.

**Also in 2.0.2 — the browser close budget, sized from a measurement (`engine/launch.js`).** `close()`
sends `Browser.close` and waits for a clean exit before it kills the process tree, because a clean exit
is what flushes cookies and preferences to the profile: a killed browser can lose the last minutes of a
warmed login. The wait was 10 s. Measured on 2026-09-24 on headless Edge 153 (i9-10900X): a close took
0.4–0.5 s idle but up to 17.9 s with 24 CPU-bound processes running, and one of four loaded closes was
killed at the 10 s mark and exited with code 1. The budget is now the exported `GRACEFUL_EXIT_MS` =
30 000 ms; with it, 12 closes, loaded and idle, needed 0 kills. A browser that is truly hung still
dies, only later, and a caller that needs a fast shutdown passes its own `timeoutMs`. `close()` now also
reports `gracefulMs` (the clean-exit wait) and `closeMs` (the whole close), and its `exit` is never
null once the process is gone: when the child's exit event has not arrived yet it is `{code:null,
signal:null, gone:true}`, because a caller reading `exit.code` would crash on null for a shutdown that
worked. `setup/unit/engine.test.mjs` reports the wait when it asserts that no kill was needed, and
checks both new fields.

**Six tests that measured the machine.** Two in `daemon.test.mjs` hid `evidence.startRun/finishRun` file
I/O behind fixed sleeps of 20 and 60 ms; measured worst case under load was 806 ms. They now wait for the
admin reply, which the daemon sends only after the op completes. Four in `interaction.test.mjs` anchored
a humanized click's schedule at the first SENT event (absorbing its own lateness, so later events looked
early), assumed a saturated dispatcher would never merge (merging when behind is the design), assumed the
first sent sample is the first planned one, and assumed a Stop or a scroll settle inside a fixed window.
Each now asserts the invariant instead of the clock: no event before its due time, every merge justified
by the documented lateness threshold, every sent event a step of the replanned path, and the settle
bounded by the product's own cap. Three budget assertions in `daemon.test.mjs` were rewritten the same
way; one 500 ms poll was replaced by the file's bounded `waitUntil` after a 446 ms worst case was measured.

**Every changed test was proved to still have teeth**: the behaviour it covers was broken on purpose, the
test was shown to fail, and the product file was restored byte-for-byte (hashes verified). One of the new
interaction assertions catches an accumulating-delay regression that no previous assertion caught.

**Runs.** `daemon.test.mjs` 32/32 including 11 under load it generated itself, then 96/96 with the new
launched-watch test. `interaction.test.mjs` 11/11 (6 idle, 5 under 32 CPU hogs on 20 cores) against 0/3
before. `unittest.mjs`, `selftest.mjs`, `extensiontest.mjs`, the desktop suites and the live suites were
re-run for this release; the counts are in §7 (testing.md).

Version 2.0.2 in `package.json`, `extension/manifest.json`, `desktop/package.json` and
`desktop/package-lock.json`; the docs that name the release or the installer moved with it.

## 2026-09-23 — v2.0.1: the final pass, every suite re-run, and a measurement that nearly cost a switch

The 40 findings of the adversarial review were fixed under the frozen 2.0.0 number. This entry is the
pass that ran **every** suite on the tree that carries those fixes, and the bump the owner's standing
rule asks for: **2.0.1** in `package.json`, `extension/manifest.json`, `desktop/package.json` and
`desktop/package-lock.json`.

**No test pins a version any more.** Three did — `panel.test.mjs` (`assert.equal(manifest.version,
'2.0.0')`), `desktop/test/static.test.mjs` and `desktop/test/smoke.test.mjs` — and the bump failed all
three, which is exactly the cost the rule exists to avoid. They now read `package.json` (or
`desktop/package.json`) and compare; `version.test.mjs` already compared the three files and
`lib/version.mjs`. The desktop static test also lost its "the extension has not landed 2.x yet" escape
clause, which would have hidden a stale manifest. The version shows where it must: the panel header
badge and the About tab (from the manifest at runtime), the desktop window title (`G9 2.0.1` in the
render check's window samples), the daemon's `/health`, the shim's handshake, and the packaged
`G9.exe` (ProductVersion 2.0.1.0).

**Offline, on this tree:** unit **618/618** in 10 suites (daemon 95, desktop 181, engine 56, humanize
51, interaction 77, panel 75, platform-cdp 34, seam 16, version 7, world 26); self-test **136/136**;
extension suite **78/78**; `desktop/test/run.mjs` **14/14 files** in 22.6 s; `daemon-contract.mjs`
**15/15**.

**Installer, rebuilt from the final tree:** `G9-Setup-2.0.1.exe`, **103,585,971 bytes**, unsigned,
with `dist/win-unpacked/resources/app-update.yml` present; `npm run test:packaged` **7/7** (no `node`
on the PATH, the packaged shim starts the packaged daemon). `npm run test:render` **passed**: 4
scenarios (empty and populated x dark and light), 23 pictures per populated run, **0 samples on screen
and 0 in the foreground** out of 171 in the last run alone. The pictures were looked at, not only
counted — Runs with its steps, warnings and replay; Watch with a live frame and its LIVE/fps badge;
Setup's five steps; Approvals with a real surprise list; and the empty states. Nothing visibly broken
in either theme.

**Live, on this tree:** Engine 2 live test **366/0** in 330 s; isolated Engine 1 live test **196/0 on
Edge 153.0.4234.32** and **196/0 on system Chrome 153.0.8010.53**, each with its tripwire at 0 hits and
no profile signed in to a browser account; and the stealth matrix **twice** — once over the local
detector page alone and once including the public detector pages — with identical verdicts both times:
**edge-headed-stealth UNDETECTED on the local page**, **0 G9 leaks in any stealth configuration**, and
both human controls detected as they must be.

*Stealth, the full matrix including the public pages (run twice on 2026-09-23, before and after the
version bump, same verdicts):*

| configuration | local page | public detectors |
|---|---|---|
| edge-headless-stealth | 65 pass, 1 fail (0 G9): the HeadlessChrome UA | flagged by sannysoft, creepjs (headless 67 %), browserscan, pixelscan, fingerprint-bot-detection |
| edge-headless-human (control) | 60 pass, 6 fail (5 G9) — must be detected, and was | all of the above plus rebrowser (navigatorWebdriver) |
| edge-headed-stealth | 65 pass, 0 fail, 2 warn | **passed sannysoft, creepjs, browserscan, fingerprint-bot-detection and rebrowser; pixelscan alone said "Automated behavior detected"** |
| edge-headless-stealth-de | 68 pass, 1 fail (0 G9): the UA | local only by design |
| cft-headless-stealth | 63 pass, 2 fail (0 G9): the UA, no Widevine | the five above plus rebrowser (useragent) |
| cft-headed-stealth | 63 pass, 1 fail (0 G9): no Widevine | passed sannysoft, creepjs, browserscan, pixelscan and fingerprint-bot-detection; **rebrowser flagged the brand** |
| cft-headless-human (control) | 59 pass, 6 fail (4 G9) — detected, as it must be | all six |

Headless detection through the `HeadlessChrome` user agent is inherent and not a G9 leak. The run
exits 1 while any configuration is detected, by design.

**Live, on the tree as it stood an hour earlier — identical product behaviour, only the version string
and comments differ (the machine had to be quiet for the timing runs, so they were not repeated):**

*Background-state matrix:* **exit 0** over the full default set — Engine 1 x Edge and Chrome x
active/background/minimized/offscreen/hidemid/hidemidheaded, with and without
`--disable-features=CalculateNativeWinOcclusion`, and Engine 2 x active/background/popup/minimized/
offscreen. Every cell agrees with what the page recorded, including the partial deliveries, which
report themselves as partial.

*Bench (`setup/bench.mjs`, default levels, 5 iterations, shared seeds):*

| contexts | wall s | flow p50/p95 ms | interact p50/p95 ms | click overhead p50/p95 ms | browser priv peak | daemon priv peak | failures |
|---|---|---|---|---|---|---|---|
| 1 | 54.8 | 11,599 / 12,211 | 1,456 / 4,859 | 160 / 165 | 554.5 MB | 69.9 MB | 0 |
| 4 | 55.9 | 11,398 / 12,096 | 1,441 / 4,897 | 157 / 182 | 964.9 MB | 99.8 MB | 0 |
| 8 | 57.7 | 11,618 / 12,588 | 1,477 / 4,975 | 191 / 260 | 1,512.8 MB | 104.7 MB | 0 |
| 16 | 64.1 | 12,668 / 14,233 | 1,544 / 5,208 | 249 / 471 | 2,528.1 MB | 108.4 MB | 0 |
| 16, gated to 8 | 120.0 | 21,880 / 24,730 | 3,408 / 8,969 | 2,572 / 5,183 | 2,505.5 MB | 106.3 MB | 0 |

Recommendation: **maxParallel 8** (16 trips the rule on `select_env` p95 x3.44, +398 ms). The default
stays 8.

*Endurance (`--minutes 10`):* **93 iterations, 0 failures**, iteration p50 11,976 ms / p95 14,465 ms.
Slopes after warm-up: daemon **+0.39 MB/min** private (+0.5 working set), handles **-0.15/min**;
browser **+1.79 MB/min** private (+3.29 working set), process count flat at 20. Listener counts flat
(48 before and after, delta 0 over 47 samples); the single-page-app view flat at 48 listeners with
nodes +2 per pass; `gc()` collected in every sample. Spool: 4,085 frames seen by the UI, 300 on disk.

**Chrome for Testing's 10 Hz renderer: still real, and the switch stays.** The owner allowed the
Windows Firewall prompt for the newly installed `chrome.exe` that had been pending during live round 2
— the leading suspect for CfT's 100 ms frame interval. Two sequential probe runs then read CfT
*without* `--disable-frame-rate-limit` at 10.1 ms, as fast as Edge, and the switch was on its way out
of `KIND_SWITCHES`, tests and documents with it. An interleaved A/B put it back: 4 rounds, each
launching CfT+switch, CfT alone and Edge alone back to back on fresh temp profiles, the same GPU
(ANGLE/NVIDIA) in all 12 launches.

| 4 rounds, one line each | rAF | page mousemove | press hold | per dispatch |
|---|---|---|---|---|
| CfT + `--disable-frame-rate-limit` | 17.3–17.4 ms | 17.2–17.4 ms | 25.7–59.3 ms | 17.3 ms |
| CfT, nothing added | 100.5–100.6 ms | 100.5 ms | 1.4–3.1 ms | 100.5 ms |
| Edge, nothing added | 10.5 ms | 10.6–10.9 ms | 106–108 ms | 10.3–10.4 ms |

8 launches out of 8 at 10 Hz without the switch; 12 out of 12 at 17.4 ms with it. The two 10.1 ms
readings came from a window in which the machine had been running browser suites continuously for half
an hour, and could not be reproduced afterwards. **The lesson is the method, not the number:** a
sequential probe cannot tell a per-binary effect from a per-hour one, and a switch is not removed on a
reading that has not been reproduced against its own control in the same minutes. The removal was
reverted in full — `engine/launch.js`, `engine/stealth.js`, `setup/stealthtest.mjs`,
`setup/unit/engine.test.mjs` and the six documents that describe the switch — and each of them now
carries the A/B table instead of a bare assertion. The press hold in that table is short under the
switch because the probe dispatches on the plan's raw schedule at 17.3 ms per dispatch; it is
`perform` rule 1 (the 80 % rule) that brings the product's own hold back to 60–151 ms.

**Hygiene.** Every run used a fresh temp `G9_HOME`, temp profiles and a random port in 18000–18999;
each suite reported its own cleanup (`leftovers: []`, temp root removed). Port **8765 was never bound,
connected to or probed**: it is still held by the owner's v1 bridge (pid 71076, listening since
2026-09-21), and `setup/matrix.mjs`'s own guard counted `attempts8765: 0`.

## 2026-09-22 — v2.0.0: two engines, one daemon, human input — and what three live rounds found

**The release.** The whole v2 design (§2 (decisions.md); phases P0–P8, below) was built as
one release, 2.0.0, by parallel work packages against the contracts in
[docs/ARCHITECTURE_V2.md](docs/ARCHITECTURE_V2.md) (§12 lists who owned which files), then integrated
and driven through three rounds of live suites and fixes on the owner's workstation. §§1 (overview.md)–8 above
describe the result; this entry records how it got there. The two 2026-09-22 entries below are earlier
steps of the same release (the round-2 fixes, and the extension suite's migration). Round numbers here
are the live suites' rounds; some code comments call the final fix round's own measurements "round 4".

**The phases (P0–P8), as shipped.** The design split v2 into nine phases, each meant to end with a
working product; the owner asked for all of them in one release instead of 1.8.0 … 2.0.0-rc.

| Phase | Planned | Shipped, and the deviations |
|---|---|---|
| P0 | Relief now: the EXT-01 witness fix, EXT-16 portable tests, fleet policies documented, `minimum_chrome_version` 125 | The witness in G9's isolated world, timed from the end of dispatch; the fixture in `setup/fixtures/`; the browser version in `browser_status`; `docs/INSTALL.md`. The policies are written per user by the desktop wizard (HKCU only, never HKLM, with an undo); `ExtensionInstallForcelist` is described, not set up (no CRX is shipped); `BackgroundTabFreezingEnabled` is read by Chrome only from 155 |
| P1 | The platform seam (R2/R3), no behaviour change | `platform.js`, `platform-extension.js`, `platform-cdp.js`; the flat TOOLS table and pipeline in `extension/tools/index.js`; the CDP event fan-out in `tools/events.js`. Images decode through `platform.image` inside the launched browser (Node has no decoder and D11 forbids one); the R2 check is in `setup/unit/seam.test.mjs` |
| P2 | Engine 2: launcher, pipe CDP, the CfT fetcher, in-process tools, a first headless live test | `engine/cft.js` (pinned, hash-verified, `tar` with a JS zip fallback, IPv6 retry, ranged resume), `find.js`, `launch.js`, `pipe-cdp.js`, `profile.js`, `stealth.js`; `setup/engine2-livetest.mjs`. Contexts live in `engine/manager.js`. The switch list differs from the design, each change measured ([engine/README.md](engine/README.md), D-a above). The locked-session run was not done: locking the owner's workstation is not allowed |
| P3 | Daemon and shim: many agents, ownership, tab registry, handoff, popout; the runner through the daemon; the bridge deleted | `daemon/` (registry, ownership, per-tab queues, global and per-agent halt, handoff, popout, scheduler, evidence, extension update), `mcp/shim.mjs`. `bridge/src/server.js` stays as a forwarder so v1 MCP configs keep working; the shim retries 8 s, not 5; web origins are refused (403); D-c. Schedules run inside the daemon, so they fire without the desktop app. The popout was fixed in 2.0.3 (§8.2 (gaps.md)) |
| P4 | Extension v2: modes removed, attach = full access, `chrome.downloads`, isolated-world witness and recorder, popout button | As planned, plus D-b (the stricter level wins; in the extension only the panel's Stealth is a floor) |
| P5 | Humanize engine, stealth levels, stealth self-test, calibration | `extension/humanize/` (an unpacked extension cannot import outside its folder), the dispatcher `extension/lib/humanize.js`, `engine/stealth.js`, `setup/stealthtest.mjs`, `calibrate_humanize`, [docs/HUMANIZE.md](docs/HUMANIZE.md), [docs/STEALTH.md](docs/STEALTH.md). On Engine 1 stealth applies the input rules only (the debugger infobar changes the viewport on every load) |
| P6 | Evidence v2: screencast spool with the pointer track, watch stream, WebM export, download verification, bounded evidence | All but the `report.html` frame player and bounded/pageable console and network evidence (EXT-10) |
| P7 | Desktop shell, installer, updater, MCP registration, extension updater | Electron 44.4.3, electron-builder 26.15.3, electron-updater 6.8.9; the per-user NSIS installer. Unsigned (§8.6 (backlog.md)); no update feed exists, so the updater is tested with a fake; a real install, UAC prompt, update and MCP registration against real client configs were not exercised |
| P8 | Background-state matrix, endurance, parallelism limits, docs sync | `setup/matrix.mjs`, `bench.mjs`, `endurance.mjs`; versions, `versionMismatch` and `capabilities` in `browser_status`. Endurance ran 10 minutes per run, not 8 hours; the locked-session and virtual-desktop states were not measured; `capabilities` is configuration, not a probed per-feature set; `maxParallel` stays 8 |

**What was built.**

- **The platform seam** (`extension/lib/platform.js`, `platform-extension.js`, `platform-cdp.js`), and the
  tool runtime moved out of `sw.js` into `tools/index.js` (`runTool`, `status`) and `tools/events.js`,
  so the same tool modules run in the extension and in the daemon (§4.6 (constraints-control.md)).
- **Engine 2** (`engine/`): browser discovery by PE version, the Chrome for Testing fetcher (pinned
  153.0.8010.52, sha256 trust-on-first-use, Range resume, IPv4/IPv6 retry — Google's storage answered
  HTTP 403 over IPv4 from this location), `launchBrowser` over `--remote-debugging-pipe`, `PipeCdp`,
  G9 profiles with `warm`, stealth levels, and `EngineManager` in the daemon.
- **The daemon and shim** (`daemon/`, `mcp/`, `lib/`): one `g9d` per machine, many agents, daemon-wide
  tab handles, ownership, per-tab queues, global and per-agent halts, handoff, evidence runs, the
  scheduler, settings, the extension updater; the shim that starts the daemon on demand; the version
  in one place. `bridge/` was deleted except a forwarder for v1 MCP configs; the runner now talks to the
  daemon through the shim with `--engine launched` as the default, and v1's port rule is gone.
- **Extension v2**: modes, workspace allowlist, cookie scoping and title withholding removed; attach =
  full access; auto-attach; `chrome.downloads`; every internal evaluation in the isolated world `g9`;
  popout; handoff ("Send to background"); the panel rewritten around the daemon, agents, input level,
  Stop and activity; the version in the panel title, badge, About tab and welcome page.
- **Human input**: `extension/humanize/` (pure, seeded) and the dispatcher `extension/lib/humanize.js`,
  `pointer.js` (cursor track), `screencast.js` (shared), the rebuilt witness with delivery states,
  calibration from recordings (`calibrate_humanize`).
- **Evidence v2**: `G9_HOME/runs/<runId>/` with frames, `pointer.jsonl`, downloads verified on disk, the
  live watch stream to UI clients.
- **The desktop** (`desktop/`, Electron 44.4.3): tray, Watch, Runs, Approvals, Engines, Agents, Schedule,
  Settings, Setup wizard (browsers, CfT, profile warm, HKCU policies with Undo, MCP registration, the
  extension step), updater (generic feed), per-user NSIS installer.
- **Tests**: ten unit suites under `setup/unit/` run by `setup/unittest.mjs`; `selftest.mjs` rewritten
  around a real daemon and two shims; `extensiontest.mjs`, `livetest.mjs` and `isolated-livetest.mjs`
  migrated; new `engine2-livetest.mjs`, `stealthtest.mjs`, `matrix.mjs`, `bench.mjs`, `endurance.mjs`.
  Docs: ARCHITECTURE_V2, DAEMON_PROTOCOL, STEALTH, HUMANIZE, engine/README, desktop/README.

**Decisions taken during the build** (ARCHITECTURE_V2 §0; D-a answers the owner's requirement that stealth runs be undetectable):

- **D-a — the `AutomationControlled` switch, at stealth only.** Measured on Edge 153.0.4234.32, Chrome
  153 and CfT 153.0.8010.52: `--remote-debugging-pipe` itself makes `navigator.webdriver === true` on every
  Engine 2 page, headless or headed, with no `--enable-automation`; only
  `--disable-blink-features=AutomationControlled` clears it, and `Emulation.setAutomationOverride({enabled:false})`
  does not. The designed switch list (P2) forbade it. Decision: `stealth.launchArgsFor('stealth')` passes it;
  `off`/`human` refuse it in `extraArgs` and warn that webdriver is true; `--enable-automation` is refused
  always. Also every headless launch gets `--screen-info` (headless otherwise reports an 800×600 screen).
  Result (live round 3): webdriver `false` in 40/40 stealth runs, a native getter, not an own property;
  `true` in 14/14 human controls.
- **D-b — the stricter level wins.** The effective input level is the stricter of the call's `humanize`
  and the tab's `stealthFor`: a stealth context with `humanize:"human"` had fallen back to `DOM.focus` and
  programmatic scrolling. In the extension the first reading made the panel's Input setting (default
  Human) a floor, so an agent's `humanize:"off"` became human input; the converge stage flagged it for
  the owner. The shipped semantics, as `platform-extension.js` documents them: **only Stealth is a floor** in the extension (`stealthFor` is
  `'stealth'` only when the panel says Stealth), the panel's setting is otherwise the default level.
- **D-c — `instanceId` resume.** MV3 restarts the worker when it likes and the desktop reloads the
  extension after every update; each reconnect reshuffled every handle and agents lost their tabs
  mid-task. The extension now says which extension it is (`instanceId`, `loadId`, open tabs); the
  daemon parks a disconnected one for 10 minutes and gives its engine id, handles, claims and names back.

**Deviations from the design, and why** (all recorded in ARCHITECTURE_V2 §0 or in the code that carries them):

- `humanize/` lives under **`extension/humanize/`**: an unpacked extension cannot import outside its
  folder; the daemon imports it from there.
- **`bridge/src/server.js` stays as a forwarder** to `mcp/shim.mjs`: every QA machine's MCP config written
  by v1's `install.ps1` points there.
- **One release, 2.0.0**, instead of 1.8.0 … 1.14.0: the owner asked for the whole design in one release.
- **Web origins are refused** (403 on an `http(s)://` Origin): a page in the person's own browser is not
  local; without it any site could drive every tab (§5 (security.md)).
- **`platform.image`** instead of OffscreenCanvas in `visual.js`: Node has no image decoder and v2 has no
  dependencies, so Engine 2 decodes inside a hidden page of the launched browser.
- Launch switches beyond the designed list ([engine/README.md](engine/README.md)), each with its measurement in `engine/launch.js`: `msImplicitSignin`
  disabled, `--disable-sync`, `--disable-component-update` omitted at stealth and for warm,
  `--disable-frame-rate-limit` for CfT only, `--screen-info` with a taskbar work area.
- Auto-attach with **`waitForDebuggerOnStart:true`** (the design said `false`), resuming every held target (§4.11 (constraints-control.md)).
- Humanize profiles inlined as import-free objects in `extension/humanize/profiles.js` rather than
  `profiles/*.json` (ARCHITECTURE_V2 §6); calibrated profiles in `platform.storage.local`.

**Defects the live suites found, and what was done.** Live round 1: the Engine 1 suite (5 full runs,
Edge 153.0.4234.32 headless). Round 2: the stealth self-test (3 matrix passes, 50 local runs, 96 public
evaluations) and the P8 bench/matrix/endurance. Round 3: all five live suites again (Engine 1 on Edge,
branded Chrome and CfT; Engine 2; stealth; bench/matrix/endurance; desktop). Fixes followed rounds 2 and 3;
the round-2 fixes have their own entry below.

- **Blocker — Edge signed every new G9 profile into the owner's Windows account and synced it.** Edge
  153.0.4234.32 signed the first profile of every NEW user-data-dir into the Windows primary account
  (WAM single sign-on) within seconds of its first start and turned full sync on: passwords, history,
  open tabs, extensions (7/7 automation profiles, 13/13 test profiles, every launch longer than ~20 s;
  Local State `info_cache.user_name` set, `consented_to_sync` and `sync.has_setup_completed` true).
  `--no-first-run` did not prevent it, and a pre-seeded `signin.allowed=false` was rewritten to true by
  Edge. Consequences measured: synced extensions injected scripts (globals, DOM nodes, main-world calls)
  into stealth pages and then degraded a headed engine until input stopped arriving (hovers 30–62 s);
  without `--disable-sync` a sync-confirmation dialog and two onboarding tabs appeared ~75 s after
  launch and cost ~1.7 GB. Fix: every launch of every browser disables `msImplicitSignin` (measured: fresh profiles stay signed out, 6/6) and passes
  `--disable-sync`; `profile.signInState` (booleans only, no identity read) is checked before every
  launch — refused at stealth, warned otherwise; the harnesses that spawn Edge themselves carry the same
  switches. Round 3: 0 signed-in profiles across 40 Engine 1 profiles, every Engine 2 profile of the
  matrix, 16 bench level-runs, 2 endurance runs, the Engine 2 suite's profiles and 26 stealth
  configurations. **What it means for the owner:** the profiles involved were temporary and were deleted
  by the harnesses, but what synced *into the owner's Microsoft account* from those sessions cannot be
  undone from code — pages the round-1 and round-2 suites opened (the 127.0.0.1 fixtures, public
  detector pages) may be in the owner's synced Edge history; checking it is the owner's call. Any G9
  profile that an earlier v2 build launched stays signed in until someone signs it out; the launch check
  says how (`browser_engine action:"warm"`, then the browser's profile menu → Sign out).
- **Hidden-tab input hung, then was misreported.** Round 1: human/stealth input to a hidden background
  tab ran until the daemon's 120 s deadline (5/5 runs; a diagnostic was still dispatching at 330 s with 66
  trusted mousemoves and 0 clicks), and the error blamed a "JavaScript dialog"; round 2 found the first
  error blamed a screencast nobody was running (30/30 hidden-tab cells). Raw CDP: `mouseMoved` to a
  hidden page returned after ~5 s or not at all; key events DID reach its focused field (10/10, round 3).
  Fix: every input action asks for visibility first and sends nothing to a hidden page (policy (b) for
  keys), naming the agent's own remedies (focus, popout, handoff) — the round-3 wording no longer says
  "ask the user" or "headed Chromium"; a tab hidden part-way reports `partial` with the events sent and
  the page's measured scroll delta (round 3: a 2000 px scroll hidden 0.55 s in had delivered 3–6 notches
  and 300–600 px, yet said "never received"). Round 3 re-check: 20/20 hidden rows refused in 7–42 ms with
  nothing reaching the page; after the partial fix, reported px = page px 4/4. The relay-timeout text
  still guesses a dialog (open, §8.2 (gaps.md)).
- **The witness called delivered input lost, and lost input delivered.** Round 1/2: the verdict was
  timed from arming, so a slow dispatch outran it — an Engine 2 CDP trace showed the witness armed at
  t=20.7 s, ~64 moves and 19 notches at ~1 s each, the press at t=84.4 s, and the click reported
  not-delivered although the page had it (3/3). Round 2 also found presses on a page that cancels
  `pointerdown` reported lost (it gets no `mousedown`), and hovers/clicks that landed on another element
  after a scroll reported delivered (CfT 22/22 misses). Fix (§4.3 (constraints-input.md)a): timed from the end of dispatch,
  10-minute safety net answering `expired`, pressed by `pointerdown` OR `mousedown`, armed on the element
  to report `missed` with what was hit; the delivery state tagged into the error text and carried as
  protocol fields (round 3 found it was not machine-visible). Re-check: a minimized-window Engine 2 click
  reported delivered after 28–29 s, matching the page; cancelled pointerdown delivered at every level; a
  runaway button reported `missed` naming the track, 16/16, never repeated.
- **`window.open()` wedged its opener on Engine 2.** Round 3: the click that opened a popup failed after
  21–25 s ("Input.dispatchMouseEvent did not return after 20s") in 18/18 stealth runs and 7/7 Engine 2
  runs, the popup stayed at `url ''`, the opener's next goto timed out. Raw probe on Edge and Chrome 153:
  under browser-level auto-attach with `waitForDebuggerOnStart:false` the click did not return within
  15 s; with no auto-attach, 51 ms; resuming held targets, 37–46 ms. Fix: every target attached with
  `waitForDebuggerOnStart:true` and resumed after its preparation hook has SENT its commands (§4.11 (constraints-control.md)) —
  36–48 ms in the fixer's probes; the same mechanism made page-opened tabs capture their first load's
  network and carry the persona from their first script. Final: popup checks passed in all 15 stealth
  popup runs; Engine 2 suite 366/0.
- **CfT ran at 10 fps.** CfT 153.0.8010.52 ran `requestAnimationFrame` every 100.5 ms (Chrome
  153.0.8010.53 and Edge 10.5 ms), headless and headed; input is frame-aligned, so humanized paths reached
  pages as 100 ms jumps (mousemove median 100.4–100.6 ms) and each dispatch took ~85 ms; CfT press holds
  collapsed to 1.9–8.1 ms (20/22 runs). Ruled out: `--disable-gpu-vsync`, SkiaGraphite/TreesInViz off,
  restored tabs. Fix: `--disable-frame-rate-limit` for CfT only (rAF 17.4 ms; on Chrome/Edge it would
  slow them to 17.4 ms) plus the dispatcher's 80 % interval rule. Measured after: CfT mousemove median
  16.8–17.3 ms, stealth press holds 60–151 ms (Edge and CfT, round 3). Root cause not isolated (§8.1 (gaps.md)).
- **Cross-site iframes ignored the persona.** Round 3: under a de-DE/Europe/Berlin persona the
  out-of-process frame reported locale `de` and the host's own time zone (7/7 runs). Fix: overrides and a
  nested auto-attach sent to the held child's own session (`#prepareChild`); a cross-site popup gets its
  locale again at commit. oopif-vs-top then passed in every configuration of 3 local passes. Round 2 had
  also found a launch locale changed only `Intl` (navigator.languages and Accept-Language stayed en-US,
  6/6): the locale now becomes the profile's `intl.accept_languages` and is saved with the timezone as
  the profile's persona.
- **Pointer pressure 0.** Every CDP press read `pressure 0` (50/50 runs, round 2); a real mouse reports
  0.5 while a button is down. Fix: CDP `force: 0.5` on every mouse event while a button is held (`MOUSE_PRESSURE`). Round 3: 0.5 at
  every level in every run, both engines.
- **Screenshots were visible to the page.** Round 2: a full-page capture made the page see 1–2 resizes
  and a transient 1×1 viewport in 27/50 runs; an element capture `scrollIntoView`ed and left the page
  scrolled. Fix (§6.3 (components-extension.md) `capture.js`): wheel reach + viewport clip; full page refused at stealth, disclosed
  at human. Round 3: 0 resizes and 0 scrolls at stealth (520 read-tool calls in the sweep with 0
  page-visible change).
- **Widevine was missing.** Round 3: `requestMediaKeySystemAccess('com.widevine.alpha')` rejected in
  9/9 Edge runs (PlayReady worked). Raw probe on Edge and Chrome 153: `--disable-component-update`
  prevents the CDM from ever loading, even when already in the profile. Fix: the switch is omitted at
  stealth and for warm; eme-widevine then passed in every Edge stealth run. Side effect measured: with
  updates on, Edge records the machine's external-extension registrations as disabled permission-only
  stubs (no files; nothing runs in a page).
- **Also fixed in these rounds:** `goto` cut `Page.navigate` at a fixed 20 s and called a slow server
  "stuck" (4 public gotos failed at 20.01 s while 8 others took 20.1–49.3 s; a 25 s time-to-first-byte
  now returns after 26 s); headed windows 1920×1080 on a 1032 px work area (now fitted to the work
  area, position untouched, never activated); an Engine 2 tab behind a page-opened tab took 20.9 s per
  click (now brought to the front on headless engines: 4.9 s; warned on headed); a minimized window's
  stalled capture blamed "a compositor stall" (now names the minimized window); CfT restored previous
  tabs on every relaunch (session restore cleared, strays closed and reported); headless screen with no
  work area; Edge's `edge://downloads-hub/` tab; cookie values cut to 77 characters; `inspect frames`
  missing out-of-process frames; waits holding a `maxParallel` slot; the obstruction check blaming an
  ancestor for an element that had moved; replay `result.json` dropping warnings; surprise counts varying
  between identical replays (3, 3, 2, 3, 3, 3 → late evidence now awaited); a watch on a hidden tab
  freezing with no signal (`watchStatus`); the Watch picker empty on a second visit (desktop).
- **A regression the fixers introduced and caught:** moving the tool layer's attach earlier made the
  Runtime console probe hit in every stealth run (the attach ran before the context's stealth level was
  registered); the stealth self-test caught it and the attach moved to `openTab` only.
- **Incidents, recorded honestly.** One build agent's leftover check made a bare TCP connect to
  127.0.0.1:8765 (no bytes sent) against the test rule; a v1 bridge replaces its client only on a
  completed WebSocket upgrade, so it could not have affected the owner's session. Every run since used
  18000–18999; the matrix/bench guard proxy recorded 0 attempts on 8765 and the isolated test's tripwire 0
  connections. A daemon build report states the repository's `.mcp.json` was pointed at `mcp/shim.mjs`;
  that was not re-verified here (MCP configs are not touched by these runs). While a v1 bridge holds 8765,
  a v2 shim fails every tool naming the bridge's pid; a v1 extension is refused by a v2 daemon (4001)
  until the v2 extension is loaded.

**Measurements** (2026-09-22; Windows 11 Pro 10.0.26200, Intel i9-10900X with 20 logical CPUs, 63.7 GB,
Node 22.15.0, G9 2.0.0, Edge 153.0.4234.32, Chrome 153.0.8010.53, CfT 153.0.8010.52; other suites shared
the machine, 27–57 % busy):

- **Bench** (live round 3, three passes 07:59–08:59 UTC; Engine 2 headless Edge, human input, 5
  iterations, shared seeds, maxParallel 64): 815 humanized flows, 0 failures, every interaction
  delivered. One context: flow p50/p95 11.6–12.0 s / 12.4–12.5 s, humanized click p50 ~1.4 s of which
  143–149 ms is G9's overhead, screenshot p50 54–68 ms. Throughput (flows/min): 1 context 5.2–5.3, 4:
  20.6–20.7, 8: 39.8–40.5, 12: 57.9–58.2, 16: 73.4–74.4, 24: 101.1; 16 contexts gated to 8 give 39.8–40.3
  (the gate caps exactly). Browser ≈395 MB idle + ≈128 MB per loaded context; daemon 104–112 MB
  private, flat. The maxParallel rule gives **12** on this machine class (16 failed only on the select
  step's p95 in 2 of 3 passes; 24 failed flow p95 ×1.27; 16 contexts used ~1.9 cores). The default
  stays 8. Engine 2 launch: 737–1046 ms. Round 2 → after fixes: a gated `wait_signed_in` p50 535–700
  ms → 19 ms (waits no longer hold a slot).
- **Matrix** (live round 3, 2 full passes, Engine 1 real extension on Edge and Chrome; Engine 2
  daemon-launched Edge): Engine 1 visible states (active headless; off-screen headed with occlusion
  disabled) delivered every operation (142–147 animation frames per 1.5 s in round 2); hidden
  states (background tab ±switch, minimized ±switch, off-screen without the switch) — 20/20 rows `hidden`, every input refused in 7–42 ms, nothing reached
  the page, `watchStatus` exactly `["hidden"]`. Ground truth on the harness's own pipe: `mouseMoved` no
  answer within 5 s on every hidden page, a bare `keyDown` landed 10/10, `captureScreenshot` no answer
  within 5 s on a minimized window but 44–487 ms on background/off-screen tabs. Type hidden 1.55 s in:
  30/30 keydowns landed, reported delivered (correct). `--start-minimized` not honoured (8/8). Engine 2
  active headless click/type/wheel/screenshot 5408/4505/1407/91 ms and 5442/4511/1400/69 ms; minimized
  headed: delivered, click 28–29 s. After the round-3 fixes (hidemid and Engine 2 active/popup/minimized
  only): exit 0 — popup state click 4.9 s, type 5.1 s, screenshot 100 ms with a BEHIND warning. Not
  measured: a locked session, another virtual desktop.
- **Endurance** (live round 3, 2 × 10 min, 2 contexts of which one a single-page app, live watch on,
  30 s samples): 90 and 89 iterations, 766 and 757 steps, 0 failures; iteration p50/p95 12.4/15.0 s.
  JS listeners read after `gc()`: flow minus fresh load = 0 in 46/46 and 45/45 readings; the SPA stayed at
  exactly 47 and 48 listeners. A humanized `type` with `clear:true` keeps 1 DOM node alive per call
  (as does `clear` alone). Round-2-fixed code, 2 × 10 min: 0 failures, daemon +0.58/+0.43 MB/min,
  browser +3.0/+1.0 MB/min. No 8-hour run.
- **Stealth.** Round 3 (54 local runs, 59 public evaluations, before the round-3 fixes): Runtime probe 0
  hits in 40/40 stealth runs (every control hit, 55–63 per run); main world: 0 G9 globals, nodes,
  main-world calls, listener stacks or untrusted events, cross-site frame included; press hold 60–151 ms,
  pressure 0.5, keydown-interval medians 123.7–201 ms, wheel-notch interval medians 82–123 ms; headless
  screen 1920×1080 with avail 1920×1032; exactly one tab at the end 26/26; 0 signed-in profiles 26/26.
  Public pages: headless stealth detected by the user agent on every page; headed Edge passed sannysoft,
  creepjs, browserscan, Fingerprint and rebrowser and failed pixelscan (unexplained; headed Chrome passes
  2/2); headed CfT 5/6 (rebrowser brand). Final, after the round-3 fixes (local page only): 0 G9-class
  leaks in every stealth configuration, **headed Edge stealth UNDETECTED**, headless stealth detected
  only by the HeadlessChrome UA, controls detected. Host facts, not G9: the machine's time zone does
  not match where its public IP geolocates (a hosting range), which pixelscan flags on every run.
- **Engine 1** (live round 3): 204/0 (195 + 9 harness) on the final files; full runs passed 9/9 on Edge,
  7/7 on branded Chrome, 4/5 on CfT (a popout flake). Handoff 1.8–3.0 s (2 cookies incl. HttpOnly, 1
  localStorage item seen by the Engine 2 page); popout kept `timeOrigin` and JS state (no reload); a
  929-character JWT cookie came back whole; Stop mid-typing ended the call 37–94 ms later; issue
  video 72–87 frames with `pointer-track.json`.
- **Desktop** (live round 3): unit 14/14 files in 9 runs (176 checks on the final tree), contract
  15/15 ×8, installer built 3×, `test:packaged` 10× with no `node` on PATH, render check 6 runs / 24 off-screen windows / 0 on screen;
  the payload equalled the repo file for file. The final installer was rebuilt after the round-3 fixes
  (103,541,901 bytes, unsigned; `platform-cdp.js` and `manager.js` in it checked byte-identical).

**Final validation** (after the round-3 fixes): unit 580 in 10 suites, self-test 130/130, extension
suite 71/71, desktop 14/14 files + contract 15/15 + packaged 7/7, Engine 2 live 366/0 (348 s), isolated
Engine 1 live 195/0 twice, CfT Engine 1 sections 12+16 ×20 PASS, stealth local matrix as above, matrix
(hidemid + Engine 2 subset) exit 0. Mutation checks: each fixer re-introduced its defects in scratch
copies (19 mutants in round 2, 11 in the interaction review, 18 for the extension suite, 8 for the
panel); each failed the intended test. The version stayed 2.0.0 throughout (the release contract,
enforced by `version.test.mjs`); the reports record no commits.

**What remains open** is §8 (gaps.md): headless detectability by UA, pixelscan on headed Edge, the Engine 1
infobar, hidden-tab keys as policy, minimized headed Engine 2 at ~1 frame per 1.5 s, the relay-timeout
wording and overlap, locked-session/virtual-desktop/8-hour runs not measured, bench/endurance/public
stealth/full matrix/render check not re-run on the final tree, the unsigned installer and never-exercised
update server/UAC path, maxParallel 8 vs a measured 12, and the version-bump rule after the release.

## 2026-09-22 — v2 live round 2 fixed: Edge stops signing itself in, the witness says where input landed, a slow browser keeps its rhythm

Two live suites (the stealth self-test, and the P8 bench/matrix/endurance) measured the v2 build and
found 19 defects. Every one is fixed or answered below; version stays 2.0.0 (release contract).

- **Blocker — Edge signed every new profile into the Windows account** and turned full sync on
  (passwords, history, open tabs, extensions); synced extensions then injected scripts into every
  stealth page. Every launch now carries `--disable-features=msImplicitSignin` (measured: new
  profiles stay signed out) and `--disable-sync`; `profile.signInState` (booleans only, no identity)
  is checked before every launch — refused at stealth, warned otherwise, because a profile already
  signed in stays signed in. engine/README.md's "did not sign in … checked once" was wrong and says so.
  The harnesses that spawn Edge themselves (isolated live test, matrix) carry the same switches.
- **The input witness** is armed ON the element for ref actions and answers where the event landed:
  `delivery:"missed"` (an error naming the element hit) instead of "delivered" when a press or hover
  reached another element; presses are witnessed by pointerdown OR mousedown (a page that cancels
  pointerdown gets no mousedown — a delivered click used to be called lost); the in-page safety net is
  10 minutes and answers "expired", never "not delivered" (a slow dispatch outran the old ceiling and a
  received click was reported lost after 85 s).
- **Hidden tabs**: every input action asks for visibility first and sends nothing to a hidden page (the
  first error used to be a wheel "screencast" stall with no screencast running, then a 120 s "dialog"
  timeout); a wheel stall names the cause actually present; a live watch of a hidden tab tells the
  viewer (`watchStatus`), and the desktop's Watch view says "not live".
- **Timing**: `perform()` keeps at least 80 % of every interval that ends in a press, release, key or
  notch, and merges overdue pointer moves instead (CfT press holds were 2–8 ms); presses carry pressure 0.5;
  scrolls return only once the page has stopped moving, and a reach settles before aiming (hovers and
  clicks after a scroll missed); Chrome for Testing gets `--disable-frame-rate-limit` (its renderer ran
  at 10 fps on this machine: requestAnimationFrame every 100.5 ms, measured 17.4 ms with the switch).
- **Environment**: the headless screen has a 48 px taskbar work area and a maximized-size window; a launch
  locale becomes the profile's languages (`intl.accept_languages`/`selected_languages`) and is saved with
  its timezone as the profile's persona; a context locale in another language than the profile is
  refused at stealth (measured: a per-tab override does not reach workers); CfT's restored tabs are
  cleared before launch and stray start-up pages closed; the headless launch warning names what was
  measured; docs/STEALTH.md is written.
- **Screenshots** at the human levels bring an element in with the wheel and clip inside the viewport
  (no resize, no scrollIntoView); a full page taller than the viewport is refused at stealth and taken
  with a `pageSaw` note at human; a stalled capture names a hidden, background or minimized cause.
- **Engine 2**: every page G9 opens gets a real window of its own (a second tab in the same window put
  the first one behind it at ~1 frame per 1.5 s); `browser_status` warns about a minimized launched
  window; waits (`navigate wait`, `wait_download`, `tabs wait`) hold no maxParallel slot; the tool
  layer's attach happens before a new tab's first navigation (the first load's requests and its
  cross-origin iframe were missed); Edge's own `edge://downloads-hub/` tab is suppressed by a
  preference and never an agent's default tab.
- Found on the way by the re-run live suites and fixed: `browser_inspect cookies` cut values to 77
  characters (a JWT-sized session cookie came back unusable); `browser_inspect frames` left out
  cross-origin (out-of-process) iframes; the off-level drag centred its drop target and scrolled the
  grip away (the new witness reported that press as missed). The Engine 2 live test went from 289
  passed / 6 failed to 297 / 0; the isolated Engine 1 live test from 1 failure to none.

Regression tests in `setup/unit/` (interaction, engine, daemon, seam, platform-cdp, desktop views); 19
re-introduced defects each failed them. Live: the stealth self-test (both browsers, all
configurations), the Engine 2 and isolated live tests, the P8 matrix and bench — results in the
round's report.

## 2026-09-22 — v2: the extension regression suite migrated and made self-contained (EXT-16)

`setup/extensiontest.mjs` was still v1: it imported `bridge/src/*` and `extension/lib/workspace.js`
(both deleted in v2) and read a FlowSpec from a QA tree outside the repository. Now:

- It runs over the real platform seam (`lib/platform.js` → `platform-extension.js`): the `chrome`
  stub gained a tab/window model, debugger events and `chrome.downloads`, IndexedDB is the fake from
  `setup/unit/world.test.mjs`, and tool calls go through `tools/index.js runTool` as `sw.js` sends them.
- Tests of removed features went with them: the workspace allowlist and its refusals, the redaction
  rule, `requireTabControl`, Follow mode's target, `migrateModeDefault`, bridge port discovery and
  `normaliseDomains`. Tested in their place: a full-access listing keyed by `tabId`, attach making a
  tab current, the §4.1 (constraints-input.md) resolution order, `migrateLegacySettings`, one daemon port (the real `g9d` on a
  held private port exits and names the holder), `/health` CORS for extension origins only, version
  skew through the daemon's router, and a project adapter that still lists `workspaceDomains`.
- Text greps became behaviour where the code allowed it: video capture on a detached tab (the v1
  write-chain deadlock), the HAR body budget, the flow library (no history on disk, a hash that agrees
  with `sw.js specHash`, suites as queries), runner selection and `assertWithin` (lifted from their
  source and run), the witness expression in `node:vm`, watch-before-download, a broadcast with no
  receiver, and the popped-out panel never being taken for the page under test.
- EXT-16: `setup/fixtures/tasks-browse-and-open.flow.json`, written by `toFlowSpec` + `canonicalJson`
  in the shape the test asserts (19 steps, 10 interleaved assertions, each with a wait budget). The
  test also validates it, checks its bytes are canonical, and that the budgets survive `fromFlowSpec`.
- Fixed on the way: the ES-module parse check left a `g9-parse-*` folder in `%TEMP%` on every run;
  the `browser_tabs` schema had lost v1's note that a browser only delivers input to the tab it is
  SHOWING (still true of Engine 1), which the old test pinned — restored in `mcp/tools.js`.

Validation: unit 531 tests in 10 suites, self-test 126/126, extension suite 71/71, `desktop/test` 14
files, all passed. In a scratch copy of the repo, 18 re-introduced defects each failed the extension
suite (one more mutation changed nothing observable). No version bump: the release contract fixes
2.0.0 everywhere.

## 2026-09-21 — the v2 design: two engines, one flow (no runtime change)

Wrote the design and phase plan for G9 v2 (a planning document, retired in 3.0.2 once its lasting
content was in §2 (decisions.md)), after a research and design discussion with the owner. It fixes twelve decisions: no
Chromium fork; the extension stays for authoring (Engine 1) and a launched real Chrome/Edge/Chrome
for Testing driven over a CDP pipe becomes the execution engine (Engine 2, headless by default); one
local daemon that any number of agents connect to through an MCP stdio shim; the four control modes,
the workspace allowlist, cookie scoping and title withholding are removed (attach = full access,
local trust model); Electron is the desktop shell and installer, never the engine; a shared human
input engine with seeded, reproducible pointer/wheel/keyboard behaviour; the cursor rendered in the
evidence as a pointer track, never in the DOM; stealth as a per-profile level with a self-test.

It recorded the verified Chromium facts behind it (now §2.8 (verified-facts.md)): a hidden, minimized, occluded, locked-screen
or other-virtual-desktop window stops rendering and silently drops `Input.dispatch*`;
`--disable-backgrounding-occluded-windows` covers occluded and locked but not minimized; new headless
creates no platform window; Chrome 136+ needs a non-default `--user-data-dir` for remote debugging;
App-Bound Encryption prevents any other binary from reading the cookies of a Chrome profile. Sources
are in §2.8.6 (verified-facts.md). Nothing in the runtime changed and no version was bumped; the backlog items
were absorbed into the phases (their status is §8.5 (backlog.md)).

## 2026-09-12 — extension improvement backlog (no runtime change)

Wrote an English implementation backlog for the capability audit (retired in 3.0.2; the items
and their status are §8.5 (backlog.md)). Its 17 open items cover input
verification, downloads, ref/frame identity, capture deadlines, frame/shadow coverage, background
experiments, capture/evidence budgets, HAR fidelity, storage, recovery, multi-client routing,
Playwright export, portable tests and runtime guidance. Each item includes evidence, source links,
implementation direction and acceptance criteria. Extension-only changes, coordinated component
work and platform boundaries are distinguished. No defect was fixed and no version was bumped.

Validation: bridge/MCP 26/26 passed. The extension suite still stops on the missing external QA
fixture documented in §7 (testing.md); it is not a full pass. Local Markdown links and diff whitespace were
checked. Browser behavior was unchanged, so the isolated live suite was not rerun for this document.

## 2026-09-12 — documentation audit of v1.7.21 (no runtime change)

Updated README, this architecture reference, runner/README and scripts/README against current code,
official Chrome/CDP documentation and the targeted Edge audit. No version bump or executable-code
change: the defects below remain open.

- Corrected the unconditional bans on background screenshot/input and closed Shadow DOM. Recorded
  the successful hidden-page screenshot/typing and closed-root read, explicitly limited to the
  headless Edge environment tested. Headed/minimized/occluded/locked behavior remains unverified.
- Documented the live input-witness `sessionId` error and rejected `Browser.setDownloadBehavior`,
  plus source-level ref-generation and screenshot/bridge timeout defects. Did not call them fixed.
- Updated Workspace tab management and wildcard support, session/profile distinction, one-bridge
  ownership, cross-origin version requirement, restricted CDP domains and worker lifetime notes.
- Removed interception/fault injection from the absent-feature list because `netrules.js` and its
  router actions already exist. Download actions exist but fail in the audited transport; file
  content checks remain absent. Distinguished configurable budgets from platform limits.
- Updated the repo/component references, replay pacing, semantic baselines, runner commands/exit
  codes, fixture dependency and test evidence. Historical suite counts remain history rather than
  being copied into current status. Runtime comments and tool instruction strings are outside this
  documentation change and still contain some superseded claims.

Validation evidence from this audit: bridge/MCP 26/26 passed; extension suite stopped on the missing
external QA flow (§7 (testing.md)). Documentation links, stale current-reference claims and diff whitespace were
checked. No full isolated-browser suite was rerun for documentation-only edits.

Newest first. **Every change to this repo gets an entry.**

## 2026-09-10 — v1.7.0: the panel gets the engine, and three real complaints get answered

> Historical entry. The input/visibility claims below are superseded by §4.3 (constraints-input.md)a and the 2026-09-12
> audit. Named sessions support addressing, not independent cookie stores or universally reliable
> background interaction.

The engine had been complete for a release and a half; the side panel exposed five of its nineteen
actions. So a QA working alone could produce a **macro** — proof that the steps could be performed —
and never a **test**, which is proof that they did something. The assertion wizard, calibration, the
known world and the five verdicts were reachable only over MCP, by the agent. `approve` in
particular: the whole surprise-detection design rests on a human, and only a human, folding a run
into the known world — and it was callable only by the one caller it was written to exclude.

Three complaints came back from the first team to use this, and all three were real:

**1. "Why do we have to Attach a tab every time?"** — It was never a technical requirement.
`send()` already attaches whatever tab it is given, which is how follow and multi mode work, so the
extension has always attached without a user gesture. The Attach button existed to make the DEFAULT
"one tab", so that glancing at your inbox mid-task did not hand the agent your inbox. That reasoning
is right and the click was the wrong price for it.

**Workspace mode** (`lib/workspace.js`, now the default) keeps the protection and drops the
ceremony: tabs whose host is in the project's `workspaceDomains` are driven automatically, and every
other tab is not merely un-clickable but unlisted — origin only, no title, no URL. The rule that
makes it safe is one line and it is the line to never get backwards: **an empty allowlist denies
everything, never allows everything.** With no `g9.project.json`, Workspace behaves exactly as
Pinned. Three shapes are accepted (`example.com`, `*.example.com`, `localhost:5173`); paths and
regexes are refused by name, because this list is a security boundary a QA edits by hand and a
pattern language rich enough to be subtly wrong is the wrong tool for that.

Existing installs are migrated once, `pinned → workspace`. That is only acceptable because it cannot
widen anyone's exposure — with no allowlist the new mode is the old one — and it is written to the
activity log rather than done silently.

**2. "The port is always in use."** — Every MCP client launches its own bridge and every one of them
wanted 8765. The second got EADDRINUSE and said so every five seconds, correctly and uselessly;
meanwhile the extension was talking to whichever process won the race, and the others were alive,
listening on nothing, and timing out with no clue why.

Bridges now take the next free port from 8765–8775 (`bridge/src/registry.js`), publish their
identity on `/health`, and register in `~/.g9/bridges.json`. The panel scans the range and shows a
picker — including the fact that decides everything, which is whether a browser is already on that
bridge. An explicit `G9_PORT` is still honoured absolutely: if somebody pinned a port they also
typed it into the side panel, and a bridge that helpfully moved would break the setup they
configured. Verified live: with the developer's own bridge on 8765, a second one took 8766 and
explained itself in one line.

⚠️ `/health` gained CORS, and it is **conditional** — echoed only to extension origins. A blanket
`*` would hand a malicious page a way to probe for a bridge and read the project path off it,
defeating the Origin check the entire security model rests on.

**3. "We want to test two pages at once."** — Always possible at the CDP layer; `chrome.debugger`
attaches to many tabs and `attachedTabs` has been an array from the start. What was missing was an
ADDRESS. `browser_tabs action:"session"` names a tab, and `session` is accepted by every tool that
takes a tabId — injected in one pass over the schema rather than written into twelve of them, so the
thirteenth tool cannot be added without it. A session is a name for a tab and never a grant of
access to one: `resolveSession` re-checks the mode, so naming a tab cannot route around Workspace.

The honest limit is documented in the tool description itself, because it will otherwise be
discovered as a bug: a browser delivers input only to the tab it is SHOWING. Two sessions can be
READ simultaneously — snapshot, console, network, screenshot — but a click into a background one
does nothing. A two-user flow switches; it does not run in parallel.

**Also in this release:**

- **The panel is four modules** (`ui` / `session` / `automation` / `issues`). It was 657 lines
  covering three unrelated jobs, and this release roughly doubles the automation half. Splitting
  after that growth is strictly more expensive than splitting before it.
- **The verdict and the surprises are rendered.** They were computed on every panel replay and
  thrown away — so the most original thing in the tool had no user interface at all. Each verdict
  now carries what to DO about it, because separating `FAIL_PRODUCT` from `FAIL_AUTOMATION` only
  pays off if the reader is told the difference.
- **The flow library** (`bridge/src/flows.js`, `bridge/src/project.js`). Recordings lived in
  `chrome.storage.local`: invisible to every other QA, absent from review, missing from Git, gone
  with the browser profile. They now sync to FlowSpec files on disk through the bridge — the
  extension has no filesystem and must not get one. Run history deliberately does **not** travel:
  committing it would dirty the working tree on every replay, which trains people to
  `git checkout .` and eventually to discard a real edit.
- **Suites are queries, not lists.** A hand-maintained array shrinks the first time somebody forgets
  to add their flow, and the Full test still reports green.
- **A device driver** (`runner/drivers/`). FlowSpec always carried
  `target: { kind, adapter }`; this fills it in. `node runner/g9.mjs run suite:<name>
  --platform <device>` drives a real device over `adb forward` with no server, no operator and no
  browser. Runs are labelled `gray-box`, stated rather than implied: actuating a control's own
  command proves the command works, not that a finger could have reached the control.

**Tests: 26/26 bridge, 48/48 extension** (34 existing plus 14 written for this release, covering the
empty-allowlist rule, domain matching, session-is-not-a-grant, the before-the-tab-exists URL check,
and the two-sided hash agreement that stops the sync indicator lying).

A note on that last one, because it was nearly a silent bug: the two sides must hash the *same
bytes*. The bridge hashes what it wrote to disk; the extension hashes `canonicalJson(spec)`. Those
are the same string by construction — and had they drifted, every flow would have reported as
"differs" forever, which is an indicator people stop reading.

The consumer-facing QA documentation moved with this work: it now lives in a `QA/` folder at the
root of the consuming app's repository (guides, the flow library, an experience log, and a
tool-gap ledger), not inside the app project. It is written against the behaviour recorded here, so
a change to this tool still needs an edit there.

## 2026-09-12 (latest) — v1.7.21: three things that were wrong in ways tests could not see

All three came from somebody using the thing and describing what they saw.

**The progress bar was a lie, twice over.** First, no progress ever reached the panel: the
broadcast object set `type` twice —

```js
type: 'replayProgress',   // overwritten
type: step.type,          // wins
```

— so every message went out labelled `click` or `assert` and no listener recognised one. A duplicate
key is not an error in JavaScript, it is a silent last-one-wins, and the only symptom was a panel
reading `step 0/5` for a whole run. Second, the bar was driven by `max(byStep, byTime)`, so on a
five-step flow it slid to the end in seconds while the label still said step 0. Steps are now the
skeleton — floor is steps finished, ceiling is the step running, time only interpolates between
them — and the whole bar is capped at 98% until the run actually ends, because the last step is
usually the longest and a full bar sitting still is exactly when somebody decides it has hung.

**The agent lost its target whenever anybody touched the agent's own window.** `lastFocusedWindow`
means whichever window the OS focused last, and the popped-out panel is a window. Reported from real
use: with the panel detached, every call came back "9 workspace tabs are open and none is focused"
while a tab was plainly focused. A window whose `type` is not `normal` no longer counts as the
user's place; the last ordinary window is remembered in `storage.session` as it happens, because
`windows.getAll` has no ordering and the worker dies between events. And a pinned tab now outranks
every guess — it is the user saying "this one", and it should not be overruled by where the mouse
went.

**Another extension's traffic dominated the surprise detector.** The agent drives the user's REAL
browser, so Grammarly fetching its bundles lands in the same capture as the product's API calls. A
17-step flow came back with 103 surprises, 8 of them at `fail`, and every single one was somebody
else's asset. A detector whose loudest findings are never about the product is one nobody reads, and
the real regression arrives in the middle of that list. Foreign schemes are now excluded from the
signature — matched on the SCHEME, never a list of known extension ids, because a list of other
people's extensions is wrong the day it is written. The same rule also applies to keys ALREADY
stored in a known world, since otherwise every flow approved before this reports those bundles as
missing forever: not because the request stopped happening, but because we stopped looking, and
asking everyone to re-approve to silence that would be fixing it in the wrong place.

Also: a long flow's `Tasks` recording had an assertion that could never fail — it looked for the text
"لیست کارها", which is the left-menu entry present on every page, so it passed on `/sites` just as
happily. Replaced with the route. It now runs 17/17 twice in a row.

## 2026-09-11 — v1.7.20: a run you can watch, and a baseline that knows data from structure

Everything here came from one person running the thing and saying what was wrong with it. None of
it was found by a test.

**A replay showed nothing until it finished.** One message went out, one came back when it was all
over; on a twenty-step flow that is half a minute of a motionless panel, and the honest question
that follows is whether the button worked at all. `replay` now announces each step at its START —
after, not before, is useless: the announcement you need is the one that arrives while the slow step
is still running. The panel turns ▶ into ■, draws a bar, and labels it `step 7/20 · ~12s left`. The
step count is a fact and the time is an estimate from the last run, and they are worded differently
on purpose: a guess presented in the same voice as a measurement is how a progress bar loses its
audience the first time it is wrong. The bar advances on whichever of steps-or-time is further
along, so it keeps creeping through a long step instead of sitting still exactly when somebody is
wondering if it has hung. ■ sets the same halt flag the agent honours, so a run stops AFTER the
current step — stopping mid-click leaves the page in a state nobody can describe.

**Text ran out of the panel.** A surprise line carries a full URL, a URL has no spaces, and the
browser had nowhere to break it. `overflow-wrap: anywhere` (not `break-word`, which respects tokens
and therefore loses to a 200-character path) plus a scroll cap on the report, so a long failure
scrolls inside itself instead of shoving the flow list off screen.

**The panel had nowhere to go.** It is narrow, it sits on top of the page under test, and it moves
when that page scrolls. `detachPanel` opens the same document in a popup window — resizable,
movable to a second screen, and still. Same file, so there is no second implementation to keep in
step; inside it the ↗ button hides itself, because a control that spawns a copy of what you are
already looking at is just confusing. The id `detach` was already taken by the detach-the-debugger
button, and a duplicate id would have silently rerouted that one — the new button is `popout`.

**A semantic baseline could not tell live data from a structural change.** The first real page
`assertion:"aria"` met was a site list where every row carries a temperature, a humidity and a wind
speed. Every replay reported a hundred changed nodes and the flow went red seven runs out of seven
with nothing wrong. The fix is not a tolerance — a tree allowed to drift is not a baseline. A
vanished line and a new line are paired as the same row carrying new data only when BOTH hold: they
are identical once numbers are masked, AND that masked shape lost exactly as many lines as it
gained. The second condition is the one doing the work: on a list of sites named NL1, NL2, NL3 every
row masks to the same shape, so rule one alone would shrug at a search box that stopped filtering —
the very thing the flow exists to catch. A set that grew or shrank is always structural; only a
one-for-one swap can be data. And whatever is paired off is reported as a warning on the run, with
a sample: an assertion that silently ignored a hundred nodes is not an assertion.

## 2026-09-11 — v1.7.19: the first LONG flows, and the four things they broke

One long flow per platform, written against real screens rather than the seeded test page. Writing
them found four gaps that short flows had never touched — which is the argument for writing long
ones.

**Assertions could only be appended.** `addAssertion` always pushed to the end, so
"search, check it filtered, clear, check it came back" put all three checks after the last step,
where they describe the same final moment three times. That looks thorough and tests less.
`atStep` now inserts after a given step, refusing an out-of-range position rather than clamping it —
a silently relocated assertion checks the wrong thing and still passes.

**Assertions ignored their wait budget.** They ran the instant their turn came, so the first check
after a navigation raced the SPA's first paint: page text still `""`, verdict `FAIL_PRODUCT`, for an
app that was merely rendering. An assertion is *eventually* true; it now retries inside its declared
budget and rethrows the real error when the budget runs out. Dry runs deliberately do not wait —
"resolve everything, change nothing" must not become a slow partial execution.

**A flow could enter a bottom sheet and not leave it.** The tab bar underneath is behind the sheet's
scrim and the dismiss button has no id, so the FlowSpec had no way to express the exit the bridge
already supported. `dismiss` is now an action.

**The active tab carries no tappable id.** The bar offers only the tabs you are *not* on, so a flow
that opens by clicking its own end state passes once and fails on every rerun. The device flow
therefore starts on Tasks and ends on Map, and is verified by running it three times in a row rather
than once: **11.1s / 10.6s / 11.6s, 20/20 each time.**

A fifth thing was not a gap but a message: a `visible` assertion missing its id produced the
device's own complaint, which is about the command rather than the flow. It now names the step and
the shape to use.

The flows: a device `navigation.site-and-tabs` (20 steps — probes, every tab, the map, the site
sheet and its search) and `web.tasks.browse-and-open` (17 steps — the grid, the toolbar search,
clearing it, opening a task and closing it, with nine checks interleaved).

Tests: **26/26 bridge, 70/70 extension.** Both suites now resolve two flows per platform, so none of
the four is the empty-suite green the design exists to prevent.

## 2026-09-11 — v1.7.18: the flaky check was in the harness that checks for flakiness

Three consecutive runs of the live suite returned **PASS, SKIP and FAIL** from identical code. The
video-spool check did `sleep(600)` and then asked whether any frames had been captured, which made
it a race with the compositor — and keyed its SKIP branch on a `reason` string that is only set in
one of the two zero-frame cases, so the same environment reported SKIP when the wording matched and
FAIL when it did not.

Noticed only because the failure moved: re-running had made it green, and re-running until green is
exactly the habit this system exists to remove. It would have been easy to take the second result
and move on.

It now **waits for a frame rather than for a duration** — polling `video_status` to a bounded
deadline — and treats zero frames after that deadline as the environment, not a defect. Verified by
running it three times: `58 passed, 0 failed, 1 skipped` / `59 passed, 0 failed` /
`59 passed, 0 failed`. It still varies between PASS and SKIP depending on whether the browser
composited anything, which is honest; it can no longer report FAIL for a limitation of the harness.

Tests: **26/26 bridge, 68/68 extension, live CDP green three runs running.**

## 2026-09-11 — v1.7.17: the first thing a user sees after reloading the extension

Reported from actual use, and the timing is the whole point. Reloading the extension leaves you
standing on `edge://extensions`, so the very next thing anybody does is press **Attach & Pin** — on
a page no debugger is allowed to touch. The refusal said:

> Cannot attach to edge://extensions/ — browser-internal pages are off limits.

Accurate, and it reads as *the tool* refusing. The user asked what the error was, which is the
clearest possible signal that a message has failed: it named a rule without naming whose rule it is
or what to do about it. Now it says the **browser** forbids it and that this is not a setting, that
switching to the page under test is the entire fix, and — in Workspace mode — that attaching by
hand is usually unnecessary because focusing a project tab does it.

The page is also named properly. `originOf()` renders these as `(edge)`, because browser-internal
URLs carry the opaque origin — useless to somebody trying to work out which page they are on. The
naive fix, scheme + host, turns `about:blank` into `about://blank`; these schemes are not all
hierarchical. Both shapes are handled, and both are asserted, because **a message that renders its
own subject wrongly is one people stop believing.**

Tests: **26/26 bridge, 68/68 extension, 59/59 live CDP.**

## 2026-09-11 — v1.7.16: deleting the measurement nothing read

Housekeeping on v1.7.15, and worth its own entry because of what was deleted rather than added.

Getting a click into a cross-origin frame took four attempts, and three of them assumed the
coordinates needed translating into the top-level page. That machinery — `frames.offsetOf`, an
`offset` stored on every ref, a `frameContextForNode` that returned two facts instead of one —
survived into the working version even though the fix that actually worked made all of it dead:
input is dispatched into the frame's own session, in the frame's own space, so there is nothing to
convert.

It was not free. Every snapshot of a page with a cross-origin frame paid two extra CDP round trips
per frame to measure a number no code read. **And the real cost was the reading**: a future
maintainer finds `offset` on a ref and reasonably concludes it matters.

So it is gone, and `frames.js` carries a short note saying it is deliberately absent and why —
because the deleted code looked obviously necessary, and the next person to debug a mis-aimed click
in a frame will reach for it again.

Tests: **26/26 bridge, 66/66 extension, 59/59 live CDP** — including both cross-origin frame checks.

## 2026-09-11 — v1.7.15: cross-origin iframes, and a `wontfix` that was wrong

> Correction from the 2026-09-12 audit: the closed-Shadow-DOM conclusion at the end of this entry
> was also wrong. Privileged DOM access exposed a closed root in the real-Edge probe (§7 (testing.md)).
> Existing locator/recorder coverage is a separate implementation question (§8 (gaps.md)).

The QA ledger said a cross-origin iframe was `wontfix — a browser limit, no amount of development
removes it`. **That was wrong, and it sat in the ledger for a day because nobody checked it.** The
premise was right — an out-of-process frame's nodes are genuinely not in the tab's session — and
the conclusion did not follow: CDP has always reached those child targets, and since **Chrome 125**
`chrome.debugger` can too, through flat sessions. Checking took ten minutes. Believing it cost a
capability.

A payment page, an SSO form, a map widget, a help chat — anything an app embeds from another
origin — is now readable and clickable instead of being where a flow stops.

**Three wrong turns, and they share one lesson.** Getting the click to land took four attempts:

1. Threading `sessionId` from `resolveRef` down through every caller. interact.js has a dozen places
   that act on a node; two got patched and ten did not, so reading inside a frame worked and
   clicking did not. Replaced with a lookup — **`sessionForNode` asks the snapshot that produced
   the node**. A rule every new call site must remember is a rule that will be broken.
2. Adding the frame's offset, measured at snapshot time. `scrollIntoView` then moved the frame, so
   the offset was stale by exactly the scroll distance and the point landed off-screen. The error
   said "outside the viewport — close the overlay first", about an overlay that did not exist.
3. Measuring the offset live, after the scroll. Still missed.
4. **Not translating coordinates at all.** The frame's session accepts `Input` commands in its own
   space, so the answer was to dispatch where the numbers already made sense. *The arithmetic that
   is not done cannot be done wrong.*

Two more things had to be told which realm they were in: the child session needs its own
`DOM.enable` + `DOM.getDocument` (without them `DOM.resolveNode` says "Node with given id does not
belong to the document" — the nodes are real, the agent has just never been told about their
document), and the **input witness** has to listen in the frame, or a click that worked is reported
as "the page never received a trusted event", which is an accusation rather than a diagnosis.

**Proven live, not argued.** `setup/livetest.mjs` section 14 serves the page from `127.0.0.1` and
its frame from `localhost` — same server, different origin, genuinely out-of-process — then types
a card number, clicks Pay, and asserts the frame reports **PAID**.

One honest limit stays: a **closed** Shadow DOM. That one is a real boundary — the page has chosen
not to expose the tree and no protocol hands it over.

Tests: **26/26 bridge, 66/66 extension, 59/59 live CDP.**

## 2026-09-11 — v1.7.14: break the network on purpose, and prove the file downloaded

> Correction from the 2026-09-12 audit: interception exists, but the download implementation below
> calls a `Browser` command unavailable through `chrome.debugger`. Its live watch failed (§7 (testing.md)).
> Earlier source/stub checks did not prove that downloads could be observed through the extension.

The last two open gaps in the QA ledger are closed. Both were things a tester could describe and
the tool could not do.

**Forcing a failure** (a tool gap reported by a consuming project). `browser_network action:"intercept"` takes rules that match a URL
substring and then answer the request yourself (`status`, `body`, `headers`), fail it at the network
level (`abort: "TimedOut"`, `"ConnectionRefused"`, …), or just make it slow (`delayMs`). `times: 1`
fires once and steps aside, which is how "the first save fails, the retry succeeds" gets written.

The interception machinery already existed for HAR pinning, so this is a rules layer on the same
`Fetch` session rather than a second interceptor — two of those on one tab would fight over the same
paused request and one would lose. **Rules are consulted before the pinned HAR**, which is the order
that lets a flow be pinned for determinism and still have one endpoint forced to fail; the other way
round makes a rule unreachable for anything the HAR covers, which is most of it. Every injected
response carries `x-g9-intercepted`, so a fake 500 is never mistaken for a real one.

Validation is strict and loud, because the failure mode here is silent: a rule that never matches
means the test passes, the error path was never exercised, and nobody finds out.

**Downloads** (a tool gap reported by a consuming project). `watch_downloads` → `wait_download` → `downloads`. Built on
`Browser.setDownloadBehavior` with `eventsEnabled` rather than the `downloads` permission, so no QA
machine is asked for new trust at install time for one assertion. The result reports filename, URL,
byte count, and a computed **`empty`** flag — which is the actual defect this exists for: "the
export button produces a zero-byte file" is something a 200 response reports as success. Honest
limit, stated in the module and in the ledger: the bytes are what the browser reports, not what is
read back off disk, so asserting on file CONTENT is still outside this.

**And a bug in my own wiring, caught by the safety net rather than by me.** The new actions needed
`await`, and the `browser_network` handler was not `async` — so `sw.js` stopped parsing and the
extension loaded with a **dead service worker**. `node --check` passed it: given a `.js` file it
parses as CommonJS, where the enclosing structure differs. The only symptom anywhere was the
isolated live test refusing to start with "bridge port null" — a message about configuration, for a
syntax error two layers away. That guard did its job; nothing else in the suite would have noticed.

So the suite now parses **every** extension source as a real ES module (copied to `.mjs`, which
forces module parsing). Parsing rather than importing on purpose: importing needs a chrome stub
complete enough to survive every listener the worker registers, and a stub that drifts turns a guard
into a source of false failures.

Tests: **26/26 bridge, 66/66 extension, 57/57 live CDP**, plus a real-browser check that the worker
starts with the new modules loaded.

## 2026-09-11 — v1.7.13: the bridge had been lying about its own version

`"*"` went live and the first thing it revealed was a bug in the reporting around it. The bridge
announced **v1.7.4** while `bridge/package.json` said **1.7.12** — because `VERSION` was a
hand-typed constant in `server.js` that had not been touched in eight releases.

That is worse than a cosmetic slip. The bridge compares that constant against the extension's real
version and prints VERSION MISMATCH, so the warning had been measured against a number nobody
maintained: it told people to reload an extension that was already correct, repeatedly, all
session. A warning that is wrong often enough stops being read, and then it is worth less than no
warning at all.

`VERSION` is now read from `package.json`. **A version announced in two places will be wrong in one
of them**, so there is one place to bump and the test asserts both that the constant is gone and
that the extension manifest and the bridge package agree.

**`"*"` is confirmed live**, and two things that had never worked now do:

- `browser_tabs action:"open"` on a host nowhere near the allowlist — example.com opened,
  snapshotted, and closed.
- `file://` — the QA guide was driven in the real browser rather than parsed: 22 sections, 22 nav
  entries, no broken links. Every check that had been static is now a live one.

One operational note worth keeping: restarting the editor does **not** free the bridge port if a
second Claude session is still running. Two sessions were up, the older one held 8765, and the new
bridge sat with no extension. The registry says exactly who holds the port, which is what made it a
thirty-second diagnosis instead of a guess — and the bridge then took the port on its own, as its
own error message promises.

Tests: **26/26 bridge, 62/62 extension.**

## 2026-09-11 — v1.7.12: the isolated live test, and a third assertion pinned to copy

`setup/isolated-livetest.mjs` had not been run this session. It is the only check that drives a
**real Chrome** — its own profile, its own bridge, the user's browser untouched — so everything
Phase 2 changed had been verified against a stub and against the user's live session, but never
against a clean browser from cold. It passes: **57/57**, plus the panel render and the Automation
tab interaction.

It did not pass the first time, and the reason is now familiar. The harness asserted that the panel
contained the literal words **"Attached tab"**. Splitting `panel.js` into `session` / `automation` /
`issues` changed that label to "Re-attach current tab", so a panel that was rendering perfectly was
reported as broken. That is the **third** assertion in this repository to fail for this exact
reason — after the FAIL_AUTOMATION advice in v1.7.3 and the `app.busy` comment in v1.7.7.

Three times is a pattern, not bad luck, so the fix names it: the check now reads ids and counts
(`button[data-tab]`, `[data-body="session"]`, `#attachActive`) instead of prose. **A refactor is
supposed to keep ids and free to change wording.** An assertion that reads copy is testing the
wrong artefact, and it fails exactly when someone improves the thing it was meant to protect.

The screenshot it captures confirms the panel work end to end: Session / Automation / Issues tabs,
"Record a flow", "Saved flows", and the **Repository** bar with Pull / Push and an honest empty
state explaining that the bridge is not connected in this isolated profile.

Tests: **26/26 bridge, 61/61 extension, 57/57 live CDP.**

## 2026-09-11 — v1.7.11: `"*"` — a workspace that is the whole browser

Workspace mode could only ever be as wide as a host list. On a machine dedicated to QA that is
friction with nothing on the other side of it: the agent should be able to open a new tab, type any
address, and drive it. `"workspaceDomains": ["*"]` now means exactly that, `file://` included.

**It does not weaken the empty-list rule, and keeping the two apart is the whole design.** An empty
list is what a MISTAKE looks like — a missing file, a typo, a project nobody set up — and
guessing "allow everything" there would hand over a browser nobody decided to hand over. `"*"` is a
sentence somebody typed into a reviewed file. Silence is not consent; a line that says so is.

Two things caught during the change, both worth more than the feature:

**The bridge silently ate it.** `normaliseDomains` rejected `"*"` as "not host-shaped", so the
extension received an EMPTY list — which it correctly reads as deny-everything. A config line
saying *allow all* would have meant *allow nothing*: the worst possible direction for a rule about
permissions to fail, and invisible from the config file. Caught by checking what the bridge actually
produced rather than assuming the extension's half was the whole story.

**The existing test caught me breaking a real guarantee.** My first version returned `true` for
`chrome://settings` under `"*"`. The suite had pinned that as "never a browser-internal page,
whatever the list says", and it was right — not as policy but as fact: Chrome lets no debugger
attach to those, so answering "yes, that is in your workspace" is a promise the tool cannot keep,
and the caller gets an obscure CDP error instead of a sentence. `"*"` now means *every host the
debugger can actually reach*.

**The config keeps the real hosts listed under the `"*"`.** A bridge older than this version drops
the `"*"` and would be left with an empty list — deny-everything — the moment somebody edits the
file before restarting their client. With the hosts still there, an old bridge falls back to exactly
its previous behaviour and a new one allows everything. A config file should never be a trap for the
version that is currently running.

Tests: **26/26 bridge, 61/61 extension.** The two new ones assert that `"*"` and `[]` never
converge, and that the bridge stops stripping the entry.

## 2026-09-11 — v1.7.10: the last two unproven paths, both now driven end to end

(Rewritten in 3.7.0 without the app-side detail of the project that drove it; the tool-side facts are unchanged.)

**Remote execution works.** The one path that had never been run: a project's server relaying a device
command to the app. A `qa.ping` came back in **111ms**, and a four-step device-health flow ran remotely with
**PASS, 4/4, 552ms**, persisted to the run history. Everything about that path had been argued from code
until now. Why it took so long to reach is worth keeping: the app said it was connected while the server's
device list showed it offline for hours — both true, because a reinstall had given the device a **new client
id**. When two sources disagree about the same device, check that they are talking about the same device.

**The web flow library is no longer empty.** A sites-search smoke flow is recorded, replayed (**5/5 PASS**),
exported as a FlowSpec and saved under `QA/Flows/web/smoke/`. All four suites now select at least one flow,
so none of them is a vacuous green any more — which was the failure v1.7.5's `requireSelection` was built to
catch, now closed from the other end as well.

The first attempt at that flow is the more useful half of the story. Its `aria` assertion captured
the whole page **after** the weather widgets had loaded, so on replay it failed with
`7 node(s) gone, 9 new` — all of them `Loading...`. A baseline taken at one load stage and compared
at another is a coin flip, not a test. `calibrate` refused to paper over it, correctly: *"calibrating
a broken run would mark the breakage itself as noise."* The flow was rebuilt around two assertions
that cannot drift — a match that must appear and a non-match that must disappear — because a search
test that only checks what remained never tested the filter at all.

**`g9 run` now names the bridge that holds the extension.** A bridge owns its port exclusively, so
with an editor or MCP client running, the runner starts its own and nothing joins it. The old error
listed three things to check that were all fine. It now reads the registry and says which port and
pid actually has the extension, and what to do about it.

Tests: **26/26 bridge, 59/59 extension**, plus the device suite green.

## 2026-09-11 — v1.7.9: dialogs are automatable, and the report is written for the reader

(Rewritten in 3.7.0 without the app-side detail of the project that drove it.)

**A dialog no longer freezes quiescence — a lesson for every QA bridge.** An app that counts a command
handler as busy until it returns reports busy for as long as a modal that handler awaits is open (341 s,
measured), and every step after it times out. The bridge must stop counting such a handler while a
blocking overlay is up — and must ask the controls for their STATE (is a popup open, how many sheets are
showing) rather than infer it from type names: the first fix matched every element whose type name
contained "Popup" or "Sheet", found a permanently present (closed) debug popup, and would have made
quiescence never wait for anything. Asking beats guessing.

**`ui.dismissOverlay`** (docs/DEVICE_BRIDGE.md) closes any popup or sheet and needs no id: a popup host that
renders its buttons from a description gives them no id at all, and one command that works for every
dialog is a better answer than naming one button.

**Written for the person reading it.** The audience for `report.html` is a tester, not the person
who wrote the runner, so it is now Persian, RTL, and each verdict carries **one sentence saying what
to do next** — most importantly that `FAIL_AUTOMATION` must NOT be filed as a bug. A report that
names a category and stops has not told anybody anything they can act on. In the same spirit a failing
device self-test explains the ordinary states (an unfinished first sync, nobody signed in) instead of
printing SQL — since 3.7.0 from the project's own `selftestHints`.

Tests: **26/26 bridge, 59/59 extension**, and a clean end-to-end run.

## 2026-09-11 — v1.7.8: the wait budget was being sent where nothing reads it

The v1.7.7 fix made the `idle` oracle wait. This one makes the wait it asks for actually arrive.

A QA bridge reads `timeoutMs` off the **request root** (docs/DEVICE_BRIDGE.md) and defaults it to 30000; a
`timeoutMs` inside the `args` object is never looked at. The runner's driver was already correct — it passes
the budget through `command(cmd, args, { timeoutMs })`, which lands at the root — but a server that relayed
assertions put it in `args`, so every remote `idle` assertion silently got the default no matter what the
flow asked for. An oracle that promises a longer wait and does not take one is a flake with a delayed fuse.

Proven on the device rather than argued: `ui.waitIdle` with a root-level `timeoutMs: 45000` ran
**30.3s and returned `idle: true`**; the same value inside `args` had been cut off at exactly 30s.

Also worth keeping: an incremental Android build reported success twice without repackaging the APK;
`--no-incremental` was what actually produced a build carrying the change.

Tests: **26/26 bridge, 59/59 extension**, plus three consecutive green device runs.

## 2026-09-11 — v1.7.7: the `idle` oracle never actually waited

The v1.7.6 verdict fix was the right fix for the wrong layer. It correctly stopped filing
`still busy: …` as a product regression — but the run should not have been failing at all.

`case 'idle'` in the device driver called `app.busy`, which is an **instantaneous snapshot**, and
failed if anything whatsoever was in flight at that microsecond. It never waited. A smoke suite
asserts `idle` as its very first step, so the entire suite's colour depended on whether a background
request happened to overlap the moment the run started.

The background request is real and measurable: a periodic token refresh request that
takes **~20 seconds** from this emulator — `ui.waitIdle` returned `idle: true` after 22.9s of
genuine waiting. So the suite was a coin flip weighted by a 20-second window.

Every action in this driver already waits on `ui.waitIdle`, and the bridge's own capability notes
say "Every action waits for app quiescence rather than sleeping; a timeout names what was still
busy." An assertion that the app settles is that sentence. It now calls `ui.waitIdle` with a
per-flow-overridable 30s budget, and only asks `app.busy` **after** the wait fails, so the error
still names what was holding it.

Three consecutive runs after the fix: **21.5s, 0.6s, 0.6s — all green.** The first waited the
refresh out instead of failing on it, which is the whole point.

Worth recording that this is the second test in two versions to break on its own explanatory
comment: the new test compared the position of `ui.waitIdle` against `app.busy`, and the comment
above the fix names `app.busy` first. It now strips comment lines before comparing. A test that
reads prose is testing the wrong artefact.

Tests: **26/26 bridge, 58/58 extension**.

## 2026-09-11 — v1.7.6: the same verdict rule, written three times, had drifted

Found by running the device smoke suite once more after the v1.7.5 fixes: it came back
**FAIL_PRODUCT**, with `still busy: http:GET /api/session/refresh`. `app.busy` reported `idle: true`
seconds later and the identical suite passed. A background token refresh happened to be in flight
when the flow started — nothing was wrong with the product, and a readiness gate declining to
proceed is that gate working.

The cause was not the message but the classifier. `verdictForDevice` was four alternations inline
(`not found|no such|could not find|automationId`) while the browser had twenty documented patterns
in `AUTOMATION_FAILURE_PATTERNS` and the server ten in `AutomationFailurePhrases`. One rule, three
copies, and the copy with no documentation was the one that drifted: the browser list names
"readiness gates that never opened" as automation failures explicitly, and the device path filed
exactly that as a product regression.

The device rule is now a named list with the same categories and the same stated rule for adding to
it. This is the third defect of this exact shape (v1.7.2 browser, then the server, now the device),
which is the signal that three copies of one rule is itself the defect. Until they are merged, the
comment on each says to keep the others in step.

Tests: **26/26 bridge, 57/57 extension**. The new one classifies five real messages in both
directions rather than pinning the pattern list, because pinning copy is what broke the suite in
v1.7.3.

## 2026-09-11 — v1.7.5: the runner could only be run from one directory, and an empty suite passed

Three defects in `runner/g9.mjs`, all found by auditing the finished work rather than by using it,
and all in the same area: how a run decides *what to run*.

**1. The project file was only ever looked for in the working directory.** `loadProject` resolved
`g9.project.json` against `process.cwd()` and returned `null` on a miss — silently, because a
missing project file is a legitimate state for the browser path. `flowsDir` then fell back to a
cwd-relative default, and the run died with `No device flows found under
...(tool dir)/QA/Flows/<device>`, naming a directory that has never existed. The flows were
fine; only the search was wrong. Running from the tool's own folder — the most natural place for
QA to be — was the failing case, and the error blamed the flow library for it.

It now climbs to the filesystem root the way git finds `.git` and tsc finds `tsconfig.json`, and a
malformed file at the right path is an error instead of a reason to keep climbing and then blame a
missing file three directories up. The second half of the same bug: relative paths in the file now
resolve against **the file's own directory**, not the cwd, via `flowsRoot(project)`.

**2. A selector that matched nothing reported PASS.** Zero flows selected gave `failed === 0`,
verdict `PASS`, exit 0 — indistinguishable, in `run.json`, `junit.xml` and the exit code, from a
suite whose flows all really passed. `web.smoke` and `web.full` select zero flows *today*, because
no web flow has been recorded yet, so this was not hypothetical: a release gate wired to either
would have been green forever and loudest at exactly the wrong moment — a renamed tag, a wrong
`flowsDir`, a suite defined before anything was recorded for it.

The suite files carry a comment explaining that a suite is a query precisely so nobody can forget to
add a flow. That protects against a shrinking list and did nothing about an empty result.
`requireSelection` now refuses, naming the selector that emptied the run and listing what was
available. The one guard covers both platforms.

**3. A suite meant two different things depending on the platform.** The device path read
`QA/Flows/suites/*.json` and applied `select`; the browser path only matched a literal `suite`
field on the recording. Same id, two semantics, and a "Full-Test" that covered different things on
web than on a device. The browser path now reads the same suite files and applies the same query,
keeping the literal-field match as a fallback so recordings made before the suite files still run.

Also in this version: `bridge/package.json` was still 1.6.0 while the extension was at 1.7.4,
despite the bridge gaining `project.js`, `flows.js` and `registry.js`. Both are 1.7.5 now.

Tests: **26/26 bridge, 56/56 extension**. The three new ones assert behaviour, not phrasing —
that `loadProject` climbs and stops, that a non-empty selection passes through untouched while an
empty one throws, that *both* platform paths route through the guard, and that the browser path
reads the suite file.

## 2026-09-10 — v1.7.3: two more, both about honesty rather than function

**The self-test's port collided with the device bridge's.** `setup/selftest.mjs` used 8799, which is exactly
the default port of the device QA bridge (docs/DEVICE_BRIDGE.md) that people `adb forward`. Anyone with a device plugged in got
three failures reading "Port 8799 is in use by another program" — a true sentence about an
irrelevant collision, and one that reads like a broken bridge. Moved to 8859, outside the discovery
range as well so a running bridge cannot wander into it either.

**The FAIL_AUTOMATION advice named a cause the verdict no longer implies.** It said "An element
moved or was renamed" — correct when that verdict only covered locator rot, wrong now that it also
covers input the browser never delivered and a device that never answered. Someone reading it would
go re-record a flow when the real answer was "bring the tab to the front". Reworded on both
platforms to state what the verdict actually means and leave the cause to the step message.

Worth a note on the test that broke while fixing this: it asserted the exact sentence, so correcting
the copy failed the suite. That is a test guarding the phrasing instead of the behaviour. It now
asserts the meaning — that the advice says this is not the product — and that it does NOT claim a
single cause.

Tests: **26/26 bridge, 51/51 extension**, both now passing with a device cable attached.

## 2026-09-10 (later) — v1.7.2: three defects the first live run found

v1.7.0 was written, tested (26/26 + 48/48) and shipped without a browser ever having driven it.
The first real session found three things no offline suite could have, and each one is the kind
this project keeps a change log to avoid repeating.

**1. A refusal leaked the URL it was refusing.** `browser_tabs action:"session"` with a tabId
reached `requireTabControl` carrying a URL read off the BROWSER, and the refusal echoed it in
full — handing back `https://chatgpt.com/c/<conversation-id>` for a tab the agent was being told
it may not touch. Titles and URLs are precisely what pinned and workspace mode withhold, so a
refusal must never become the way to read them. It now names the origin. An agent that supplied
the URL itself already knows it; redacting costs nothing and closes the case where it did not.
`refusalFor` had the same shape in its fallback (`host ?? url`) and was tightened with it.

**2. Two harness failures were reported as product regressions.** Both live replays came back
`FAIL_PRODUCT`:

    "The click was dispatched but the page never received it: the attached tab is HIDDEN…"
    "Found textbox …, but it never stopped moving…"

The first is Chromium refusing to deliver input to a tab nobody is showing. The second is the
stability gate declining to click into a running animation — the gate WORKING. `AUTOMATION_FAILURE`
was a single regex anchored to `^Could not find |^Lost the resolved |…`, so anything phrased
differently fell through to "the product is broken". It is now a list of fifteen patterns with a
stated rule for extending it, and a test that asserts BOTH directions — because the worse error is
excusing a real defect as "just the test", and that is the direction that loses defects rather than
trust.

**3. One replay returned 103,553 characters.** A page with a live data list produced 180+ surprise
lines — every row counted as a new UI node — and the result exceeded the agent's token budget
outright. From a tool whose own README explains that it ships fourteen tools rather than fifty
precisely to protect context. `surpriseLines` is now ranked (failures, then warnings, then notes),
capped at twelve, and reports how many it is not showing; `summary.surprises` stays complete for
the panel and the report, which render locally and pay nothing for volume. A truncation that hid
its own existence would have been the same silent-omission bug in a new place.

Worth recording plainly: all three were invisible to 48 passing tests, and all three appeared
within twenty minutes of a real browser. The suites are not the problem — they are checks on
reasoning that has already happened. Only a live run produces the sentences nobody thought to write
an assertion about.

Tests: **26/26 bridge, 51/51 extension** (three added, one per defect).

## 2026-09-04 (later) — README figures corrected against a re-run

No code changed. Three numbers in `README.md` had gone stale while the suites grew and were
corrected after actually re-running them rather than trusting the file: the extension regression
suite is **34**, not 25 (it says so in its own output); the isolated Edge run is **57/57**, not
42/42; and `manifest.json` declares **eight** permissions, not seven — `unlimitedStorage` was added
for the IndexedDB video store and the sentence was never updated.

Worth stating because it is the failure mode this file exists to prevent: a count in prose is a
claim, and a claim that nobody re-checks quietly becomes wrong. When a suite grows, the number in
the README is part of the change.

A consumer-facing QA manual now also documents this tool end to end for non-engineers — a
`QAAutomationGuide.html` kept in the consuming app's repository. It is written against the
behaviour recorded here, so a change to the tool's behaviour needs an edit there too.

## 2026-09-04 — v1.6.0 completion: the wizard, A/B, and two normalisation bugs

Three additions that close the remaining gaps in the plan, plus the fixes the live run forced.

**`action:"suggest"` — the assertion wizard.** A recorded flow with no assertion is a macro: it
proves the steps could be performed, never that they did anything, and that is how a recorded suite
goes green for months while the feature underneath is broken. Asking a QA to hand-write oracles does
not fix it either, because the useful ones are the ones they cannot see — which request fired,
whether the console is clean, how big the semantic tree is. The tool watched all of that.

It proposes and adds **nothing**. Each suggestion carries a `strength` and a `why`, including
`blocked` for one that would fail immediately (offering a console-absence assertion on a page that
already has three errors is handing somebody a red test). The research on LLM-generated oracles is
blunt that the common defect is not a WRONG assertion but a WEAK one — it passes forever and catches
nothing — so a weak assertion a person consciously accepted is a decision, and one a tool added
quietly is a blind spot.

**`action:"signature"` and `g9 ab`.** An approved baseline answers "has this changed since somebody
blessed it"; in a product shipping several times a week that goes stale between blessings. A/B asks
the sharper question — what does THIS build do differently from THAT one, right now — with both
sides minutes apart on the same machine, so nearly all the noise cancels.

It reuses `calibrateVolatile` unchanged: that function already answers "what differed between two
signatures", written for two runs of the same build to find noise. Point it at two builds and the
identical computation answers "what changed". One implementation, two readings. The runner imports
`extension/lib/signature.js` **directly** — it is a plain ES module with no browser APIs — so there
is no second copy to drift.

`g9 ab` exits 0 on differences, and only fails when a side could not run. A difference is not a
verdict: a shipped feature and a regression look identical from here, and only a human can say which.

**Two normalisation bugs the live run found**, both of which would have produced constant false
surprises:

1. A request captured mid-flight produced a spurious PAIR — `GET /x pending` on one run,
   `GET /x 4xx` on the next, so one "new" key and one "missing" key against a page that had not
   changed. An unfinished request is not an observation; `buildSignature` now skips it.
2. Excluding pending was not enough alone: a request that had not finished when its step's evidence
   was collected stayed out of the known world, then appeared brand-new the next time it completed
   in time. `settleNetworkEvidence` re-reads the buffer once at the end of a run and patches every
   request to its FINAL status by `requestId`.

**The lesson worth keeping:** a detector has to be tested against an UNCHANGED world before it is
tested against a changed one. Both bugs were invisible while only checking whether real changes were
caught; they surfaced only in the "nothing changed, so nothing should be reported" assertion.

**Live suite: 56 passed, 0 failed** in isolated Edge (was 42 at v1.5.4). Section 9b now covers aria
baselines, known-world seeding, the quiet-run check, both surprise directions via offline emulation,
network pinning end to end, the wizard, and the FlowSpec round trip.

A third finding was about the TEST rather than the code: the wizard block initially ran straight
after the pinning block, so it saw a page served from a HAR and a console buffer pruned by that
navigation — and asserted against the previous section's leftovers. It now navigates first. Test
ordering is a fixture, not an accident.

## 2026-09-04 — v1.6.0, the tests grew a memory

Everything in §8c (regression-memory.md). The short version: a recorded flow now remembers what it
normally does, and reports anything new or newly missing even when every
assertion passes.

**Version bumped to 1.6.0 in all THREE places** — `extension/manifest.json`,
`bridge/package.json` and `bridge/src/server.js`'s `VERSION`. They must move together: the bridge
compares them and reports `versionSkew` to the agent, so bumping one is worse than bumping none.
(This was missed on the first pass and caught by the user reloading the extension and seeing 1.5.4.)

New files: `extension/lib/signature.js`, `extension/lib/flowspec.js`,
`extension/tools/netpin.js`, `runner/g9.mjs`, `runner/mcp-client.mjs`,
`runner/report.mjs`, `runner/README.md`, `g9.project.example.json`.

Changed: `extension/lib/visual.js` (structure maps, masks, diff image, three
comparison modes), `extension/tools/qa.js` (`aria` assertion, layout-mode
screenshots, baseline PNGs as attachments), `extension/tools/replay.js`
(evidence collection, signature, surprise detection, calibration, verdicts),
`extension/sw.js` (`Fetch.requestPaused` routing, seven new actions),
`bridge/src/tools.js` (schemas + a Regression-memory section in INSTRUCTIONS),
`setup/extensiontest.mjs` (+9 tests), `README.md`.

Nine regressions added to `extensiontest.mjs`, covering normalisation, both
surprise directions, seeding, confirmation, calibration (including that a
volatile key is then excluded even at the strictest sensitivity), FlowSpec
canonicalisation and its refusal to carry a secret, layout comparison with
masks, pinned-network answering, and schema/router parity. **34 passed.**

Three things were harder than they looked and are worth not rediscovering:

1. **The first test written was wrong about normalisation.** It assumed
   "3 users" and "4 users" collapse to the same string. They do not, and they
   should not — collapsing every digit would hide `level=2` → `level=3`. The
   right answer was that calibration catches a live counter, not the normaliser.
   The test now asserts that, which documents the boundary between the two
   mechanisms.
2. **`publicStep` had to exist.** The step record carries the whole accessibility
   tree and every request — that is the signature's input, and it is far too
   much for a tool result. Stripping it at the boundary, while keeping counts so
   a reader can see the evidence existed, is the difference between a usable
   result and a context-window flood.
3. **Calibration needed the raw signature back from `replay`.** The summary
   only carries `publicStep` output, so comparing two summaries would have
   compared two empty signatures and reported "fully deterministic" for
   everything. `includeSignature` is internal for exactly this reason.

**Live-verified on 2026-09-04** — `setup/livetest.mjs` gained section **9b**, which drives the new
paths against the real seeded page in isolated Edge: **53 passed, 0 failed** (was 42).

It proves the parts that module tests cannot:

- an aria baseline replays and seeds a known world;
- **an unchanged page produces no surprises** — the check that catches a noisy signature;
- offline emulation makes the flow do something it has never done, and the *missing* direction
  catches traffic that always happened and now does not, with **no assertion written for it**;
- a broken run is not reported as `PASS` (`FAIL_PRODUCT`, 61 surprises);
- the known world stays at its approved size — nothing grows it but an approval;
- `record_har` → `pin` → reload actually **serves** recorded responses (`served: 1`), then unpins;
- a FlowSpec round-trips through canonical JSON with every step intact.

**Two real defects that only a live run could find**, both in signature normalisation, both of
which would have produced constant false surprises in production use:

1. **A request captured mid-flight produced a spurious pair.** The same request recorded as
   `GET /x pending` on one run and `GET /x 4xx` on the next generated one "new" key and one
   "missing" key — against a page that had not changed at all. An unfinished request is not an
   observation, so `buildSignature` now skips any request with no status.
2. **Excluding pending was not enough on its own.** A request that had not finished when its step's
   evidence was collected stayed absent from the known world, then appeared as brand-new the next
   time it happened to complete in time. `settleNetworkEvidence` now re-reads the buffer once at
   the end of a run and patches every request to its FINAL status by `requestId`. Requests still
   unfinished then keep a null status and stay out of the signature.

The general lesson is the one this repo keeps relearning: **a detector has to be tested against an
unchanged world before it is tested against a changed one.** Both bugs were invisible while only
looking at whether real changes were caught — they only showed up in the "nothing changed, so
nothing should be reported" check.

## 2026-09-01 — v1.5.4, a script that drives the extension without an agent

`scripts/Save-TelegramImages.ps1` walks a Telegram Web channel backwards and
archives every photo, named from the post's own `data-timestamp`. It speaks MCP
over stdio to a bridge it spawns itself — the same interface the agent uses, no
agent present.

The pattern is worth naming, because it is what this toolset is FOR beyond
answering questions: an agent drives a flow once and learns how the site really
behaves, and that knowledge is then frozen into something schedulable. The
script is small; the exploration that produced it is the expensive part, so it
is written down in `scripts/README.md` as a table of assumption versus reality.

Six things a reasonable guess gets wrong about Telegram, all found by driving
it: the scroller is `.bubbles-scrollable` and `.bubbles` does not scroll;
Telegram restores `scrollTop` after each load so it cannot mark progress; posts
are UNMOUNTED as they leave the viewport (about 30 stay alive at any depth), so
images must be taken as they pass; `scrollHeight` plateaus long before the
history ends and the honest end signal is that no smaller `data-mid` arrives;
sponsored posts carry a real photo and must be filtered by `is-sponsored` /
`mid = -1` / `timestamp = 2`; and the images are `blob:` URLs, readable only
inside the page.

**A limitation worth stating plainly.** The extension attaches to ONE bridge, on
the port in its side panel, so a script cannot run while an editor's MCP client
holds that port — the extension is talking to that one. The script detects this
and refuses with an explanation rather than hanging. Giving the bridge an HTTP
endpoint for tool calls would remove the restriction and was deliberately NOT
done: any web page can POST to localhost, and §5 (security.md)'s Origin check is the primary
defence precisely because pages must not be able to issue commands.

Verified: PowerShell's MCP layer (spawn, initialize, notifications/initialized,
tools/call, error surfacing, clean shutdown) drives a real bridge end to end;
the port guard refuses correctly; and every page-side query in the script was
run against the live channel through the agent before being written into it.
The full run needs the MCP client closed, so it is the user's to make.

## 2026-09-01 — v1.5.3, the scroll that worked and said it had not

Asked "so is it done, are there no bugs left?" — and the honest way to answer
that is to go and look. A scroll on a real Instagram profile came back
`moved: false` with a note guessing about inner containers. The page had in
fact scrolled: `scrollY` was already 300 by the time anyone checked.

Wheel scrolling is handled on the COMPOSITOR thread. The CDP command resolves
once the event is queued, and the scroll position updates afterwards, so
reading it once immediately catches the old value. `scroll()` now polls for
movement with a 600ms budget and returns as soon as it sees any.

This is the same family of lie the whole 1.4/1.5 line exists to remove, pointing
the other way: not "it says it worked when it did not", but "it says it failed
when it did". Both send the agent somewhere untrue.

Worth recording WHY no suite caught it: `livetest.mjs` only exercises the plain
scroll path when it is NOT on the seeded test page, so in the isolated run that
branch never executes, and the one scroll that does run (during the video
capture) never asserts that the page moved. A check that never runs is not
coverage.

## 2026-09-01 — v1.5.2, the witness accused a working action

Found by using the tool for something real: posting a birthday carousel to
Instagram. The caption typed perfectly and `browser_interact` reported a
failure — the exact inverse of the v1.4.0 bug, and just as damaging, because an
agent that believes a working action failed will RETRY it, and retrying a click
is how you post something twice.

The witness kept its state in the page across two separate `evaluate` calls:
one installed a counting listener, a later one read the counter. That quietly
assumes both calls land in the same JavaScript execution context. On a
single-page application they do not — Instagram swaps context as its router
moves, so `window.__g9witness` was simply GONE by the time the count was read,
and a zero count was read as "the page received nothing".

It is now armed and read as ONE promise: `Runtime.evaluate` with
`awaitPromise:false` returns the moment the listener is installed (everything
before the first await is synchronous, so the page is definitely listening
before the caller dispatches), and `Runtime.awaitPromise` collects the answer
afterwards. If the context disappears in between, that rejects and resolves to
`null` — "cannot tell" — and null never accuses anyone. Typing additionally
passes a `verify` callback that compares the field's value before and after: an
observable outcome outranks any opinion about events.

**The harness was hiding its own test tab.** Waking an idle MV3 worker opens a
page from the extension's own origin, which pushed the test page into the
background — the one state where a browser stops delivering input. Every
interaction check then failed with a perfectly correct explanation about a
hidden tab, and the harness was testing its own side effect. It now brings the
test page back to the front, which is also what a real user's tab looks like.

**With that fixed, the live suite is fully green for the first time: 42 passed,
0 failed, over three consecutive runs — including the tab-video frame spool,
which needed a tab that is actually being painted and so had been skipped.**

## 2026-09-01 — v1.5.1, the live test runs, and three browser stalls it found

> Historical environment observations. The later live suite sometimes receives screencast frames
> in headless mode; zero frames is not universal. Current capture/input evidence is in §§4.3 (constraints-input.md)a and 7.

`setup/isolated-livetest.mjs` had never once passed. Making it work took fixing
why it could not connect, and then the real browser told us three things no
amount of source reading would have.

**It was driving the wrong browser.** A freshly loaded extension has no stored
settings, so `bootstrap()` connects to the default 8765 on its first line —
before any harness can configure it — and the bridge lets the newest client win.
The throwaway profile therefore took over whatever real session was on that port
and answered its tool calls. Nothing the harness does after launch can close
that window, so the address is now baked in ahead of it: the harness copies
`extension/` to a temp directory, writes `dev-bridge.json` beside the manifest,
and `sw.js` reads it before `transport.connect()`. Absent from the real
extension, where it is one failed fetch at startup. `assertPrivateBridge()`
verifies it took effect rather than trusting it.

**`Input.dispatchMouseEvent{mouseWheel}` never returns while a screencast is
running.** Not slow — stuck. The promise does not settle, which consumed the
bridge's whole 60s budget and then reported "the page may be blocked by a
JavaScript dialog": a diagnosis that was not merely unhelpful but WRONG, and
sent three debugging runs in the wrong direction. So `cdp.send()` now bounds
every command (20s; 45s for genuinely slow ones like capture and tracing), and
names the stuck method. `scroll()` falls back to a programmatic scroll when the
wheel wedges and SAYS it did, because scrolling while recording a bug is the
ordinary way someone reports a scrolling bug — but a programmatic scroll fires
no wheel event, so anything driven by wheel will not have reacted.

**`Page.captureScreenshot` intermittently never returns either**, on identical
code that passed the run before. `capture.js` retries a stall once and reports
that it did; a second failure is still a failure.

**Tab video needs a tab that is actually being painted.** `Page.startScreencast`
captures composited frames, so a hidden tab and a headless browser both deliver
ZERO — the command succeeds, frames never arrive, and the only symptom was an
empty video discovered long after the bug had gone. `video_start` now warns
immediately when the tab is not visible, and `video_stop` explains an empty
capture instead of returning a bare zero. This is the same shape as the input
problem in §4.3 (constraints-input.md)a: the browser accepts the request and quietly does nothing.

**The harness can hear the extension now.** A failing run prints the service
worker's own console and exceptions. Three runs were spent guessing at a hang
the worker could have explained, except nothing was listening.

Also in this range: the overflow finding scores evidence that an element's width
came from the element rather than the layout (v1.4.1); the scroll witness was
removed because `wheel` may never reach the renderer, and every version bump
since v1.4.0 is its own entry in this range because a hand-reloaded unpacked
extension has no other way to confirm the reload took.

**Result: bridge/MCP 26/26, extension 25/25, isolated real-Edge 41 passed /
0 failed / 1 skipped, three consecutive runs.** The skip is the video frame
spool, which headless cannot produce; it needs a headed run.

## 2026-09-01 — v1.4.1, the overflow finding, finished

Live verification of v1.4.0 caught its own overflow fix only half working, so
this is the second half plus the version discipline that should have carried it.

Ranking suspects by how far each exceeded its own container found NOTHING on the
seeded page. The reason is the same trap in a new costume: once a document
overflows, its containing block grows and every auto-width block inside stretches
to match, so the 2400px culprit and thirty-one innocent ancestors and siblings
all measured 2400–2434px and none of them exceeded its parent. The message fell
back to listing victims by width, honestly labelled and still useless.

Width cannot separate cause from effect here, so `pageAudit` now scores evidence
that an element's width came from the element rather than from the layout around
it: an empty box that is nonetheless wider than the viewport (+3), content that
does not fit inside its own element (+2), an intrinsically sized tag (+2), no
child accounting for the width (+1). Measured against the live page that scores
`div.too-wide` **4** and everything else **1**, and the finding now reads
"Most likely cause: div.too-wide at 2400px — an empty box this wide was given an
explicit width."

**Every change to this repo bumps the version, including this one.** The
extension is loaded unpacked and reloaded by hand, and the version in
`edge://extensions` is the only confirmation the reload took. v1.4.0 shipped the
first overflow fix without a bump, and the user reloaded with no way to tell
whether the new code was in. Small changes take the patch segment.

## 2026-09-01 — v1.4.0, the tools were reporting work they had not done

> Historical diagnosis, not current certification. The generic input witness is broken again in
> v1.7.21, and the audit found working background input in headless Edge. See §§4.3 (constraints-input.md)a and 8 for the
> actual defect and the headed states that still need testing.

A full audit — every source file read, all three suites run, and the tool driven
against a real browser through MCP. The suites were green and the product was
not, which is the finding that matters most here.

**`browser_interact` succeeded at nothing, repeatedly.** Typing `admin` into a
field returned `{"typed":"admin"}` and left the field empty. Clicks returned a
target and dispatched nothing. An armed recorder captured one step across four
interactions, because there were no events to record.

The cause is Chromium's, not ours: **a headed browser silently discards
`Input.dispatch*Event` for a page that is not visible.** No error, no event, the
CDP command resolves normally. Reproduced with raw CDP and no extension
involved, and it does NOT reproduce headless — a headless surface is always
paintable — which is why `isolated-livetest.mjs` never caught it and never
could.

Two things made it ours. First, `pinned` mode exists so the user can browse
elsewhere while the agent works, and browsing elsewhere is exactly what makes
the pinned tab hidden: the headline workflow is the trigger. Second, every
action returned an echo of its own arguments instead of checking anything —
`{ typed: text }` was built from the input, never from the page.

So `tools/interact.js` now **witnesses** every dispatch: a capture-phase
listener counts trusted events, and click/hover/type/key/scroll/drag each prove
the page received theirs. When it did not, the error names visibility as the
cause and the foreground as the fix. What is deliberately NOT asserted is the
resulting VALUE — a digit-only field keeping `1234` out of `12ab34` is the page
working (v1.0.15) — so the value is reported and the delivery is verified. This
is the rule the codebase already applied in `select` and `clear`, and `select`
was the only action that refused to lie about this bug; the audit found it
because `select` reported it.

**`browser_issue` video could deadlock the whole extension, permanently.**
`startVideo`, `ingestFrame` and `stopVideo` each called `cdp.send()` inside
`serialize()`. `send()` is not serialized — until the tab is missing from
`attachedTabs`, at which point `attach()` calls `setState()` and
`logActivity()`, and the one shared chain waits on itself forever. Every later
state write, activity entry, console line and network record in the extension
hangs behind it. The trigger is one click: the "browser is being debugged"
infobar's Cancel button fires `onDetach`. All three now reserve state under the
lock and talk to CDP outside it. §4.1 (constraints-input.md)'s rule is now enforced by a test.

**Connection status was overwriting configuration.** `setState` mirrored the
whole `bridge` object to `storage.local` whenever a patch mentioned `bridge` —
including `{connected:false, lastError}`, which every failed reconnect sends. On
a machine with no bridge that is a disk write per backoff tick, forever. It also
made `isolated-livetest.mjs` impossible to pass: the harness seeds a private
port, and the next status write put 8765 back, so the isolated browser connected
to whatever was on the default port. In this audit that was the developer's own
live session, which it displaced silently — running the test suite broke the
work it exists to protect. Only genuine setting changes mirror now.

**Version skew is now visible.** Both sides have always exchanged a version and
neither compared them, while the documented workflow drifts them every time:
reloading the extension is immediate, the bridge only changes when the MCP
client restarts, and the client caches tool schemas from startup. During this
audit the extension was v1.3.0 and the bridge v1.2.3, so `browser_diagnose` was
missing `vitals` and `memory` with nothing anywhere saying why.
`browser_status` now carries a `versionMismatch` explaining that both sides must
be restarted.

**Evidence that could not be delivered.** `browser_network format:"har"
includeBody:true` had no aggregate cap — 400 requests × 512KB in one frame,
against `ws-server.js`'s 64MB limit, which drops the CONNECTION rather than
truncating. `browser_inspect what:"storage"` dumped Web Storage unbounded. Both
are budgeted now, and both say what they left out.

**Smaller, all live-confirmed or read from the code:**

- `browser_snapshot` returned `title: ""` on every page since v1.0.0. It read
  `docInfo.root.title`; CDP's `Node` type has no such field. The RootWebArea's
  accessible name is the title, and it was already in hand.
- The overflow finding said "Widest offenders" and listed the first five
  elements in DOCUMENT ORDER. Once a page overflows, every centred ancestor is
  dragged past the viewport too, so it named five victims and never the cause —
  on the seeded page, `div, h1, p.lede, section, h2` while the 2400px block went
  unmentioned. It now ranks by how far an element exceeds its own container.
- `checkObscured` and `pointFor` mixed coordinate spaces for anything in an
  iframe: `DOM.getBoxModel` answers in top-level viewport coordinates,
  `getBoundingClientRect` inside `callOnNode` answers in the frame's. v1.3.0
  taught the locators to walk same-origin iframes, which made it reachable.
- Replay called a navigating click a failure. The proof lives on the node and
  the navigation destroys the node, so "did not observe the expected trusted
  event" was reported for exactly the steps whose job was to navigate —
  non-deterministically, since a slow server left the old document alive.
- `select`'s trust proof used `{once:true}` window listeners, which the first
  unrelated `input`/`change` on the page consumed.
- `uniqueText` could return text matching a DIFFERENT element, because the
  element being described need not be in the candidate set.
- `waitForIdle` left a MutationObserver on `documentElement` forever — and
  `diagnose.memory` reports node/listener growth as a leak signal, so the tool
  was contaminating the number it was asked to interpret.
- `locators.js` recomputed the full root walk on every `queryAll`; it is now
  cached for one microtask.
- `store.js usage()` did `getAll()` over every attachment record on every panel
  poll; it walks a cursor now. `deleteIssue` did `storage.session.get(null)`,
  deserialising every capture buffer to read a handful of small records.
- `resolveTarget` said "locks the agent to tab null" in follow mode.
  `originOf('about:blank')` rendered as the literal `null`; `sameOrigin` now
  refuses opaque origins explicitly rather than by accident.

**Tests and harness.** `extensiontest.mjs` goes from 15 to **25** assertions; the
ten new ones pin each defect above, including a brace-matching check that no CDP
call re-enters `serialize()`. `isolated-livetest.mjs` starts its private
bridge BEFORE pointing the extension at it, seeds session as well as local
storage (session outranks local in `getState`), and wakes an idle MV3 worker by
opening a page from its own origin instead of waiting for a target that will
never appear. It also **refuses to run while a bridge holds 8765**: a fresh
extension connects to the default port on its first line, before any seeding is
possible, so the takeover window cannot be closed from the harness — only
declined. `--force` overrides. Bridge/MCP **26/26**, extension **25/25**.

**Note for whoever next reads a green suite.** Both non-browser suites passed
throughout, before and after. They were not wrong; they were testing the layers
where the bugs were not. The interaction bug needed a headed browser and a
background tab, and nothing automated here has ever run in one.

## 2026-09-01 — v1.3.0, QA tests must prove outcomes

One deliberately combined phase: repair every non-security correctness finding
from the review, add the QA capabilities that fit the grouped-tool architecture,
and prove the result through the real browser boundary. No new MCP tools were
needed; the surface remains 14.

**Replay now earns a pass.** Drag executes the recorded source-to-target drag;
keys focus their recorded target; checkbox/select/type outcomes are read back;
click-like actions validate a trusted event on the intended element. Stability
includes element identity, so a replacement node at the same rectangle is not
called stable. The existing replay marker is now set in both session state and
the page for the entire run, including navigation, so an armed recorder cannot
record its own replay. Recursive `{{data}}` substitution fails by name when a
value is missing. Every run persists a summary and the recent window exposes a
mixed-result flaky signal.

**Recorder and select correctness.** Raw event ingestion is serialized, capped
at 5,000, and records truncation. `composedPath()` captures open-shadow targets.
Native select interactions now use CDP keyboard input, verify final selection,
and require trusted input/change when state changed; normalisation discards the
incidental click/key/change machinery and keeps the final values. Intermediate
checkbox/radio/file input events are likewise not mistaken for text entry.

**Evidence is bounded and durable.** Snapshot `maxNodes` now caps every emitted
line, not only ref-bearing nodes. Network pending status lasts until finish/fail,
idle waits require both zero filtered pending requests and 500ms DOM quiet, and
HAR 1.2 exports the captured lifecycle. Impossible history moves no longer erase
refs/evidence. Video frames spool one-by-one to an IndexedDB v2 store before
acknowledgement; session storage holds only metadata. Capture ownership prevents
mis-attribution/deletion and detach/tab-close cleanup reclaims incomplete spools.
Panel recording/issue refresh failures are visible, issue Back flushes edits,
and delete no longer races a pending save.

**Targeting and emulation.** Follow mode returns no target for an unattachable
active page instead of silently controlling the pinned tab. Locators traverse
open Shadow DOM and same-origin iframe documents. Multi mode can wait for a
popup/tab by URL, title, or opener. Network emulation uses
`Network.emulateNetworkConditionsByRule` + `Network.overrideNetworkState`, with
the deprecated command only as a capability fallback. Device/locale/timezone
failures are no longer swallowed; reset reports partial failure. Viewport
application is verified and, for Chromium's headless 4x mobile-layout anomaly,
returns an explicit compatibility warning while preserving exact responsive
dimensions plus mobile UA/DPR/touch.

**QA features.** Recording assertions now cover URL, text, visibility,
value/state, network, console presence/absence, accessibility findings, and a
32×32 normalized visual baseline. Recordings carry suite/folder/tags,
environment variables, data defaults, last-20 run history, and a flaky signal;
they export readable Playwright JavaScript. Diagnose gained actionable language,
image-alt, iframe-title and heading-order checks, buffered Web Vitals/long tasks,
and repeated memory/DOM/listener/document metrics for leak signals.

**Tests and operations.** `extensiontest.mjs` adds 15 extension-side regressions,
including concurrency and deliberate failure cases. `isolated-livetest.mjs`
launches an unpacked extension in a disposable real Edge profile and proves the
actual MCP/WS/CDP/panel chain. `install.ps1` and package scripts run both
non-browser suites. Final pre-release results: bridge/MCP **26/26**, extension
**15/15**, isolated Edge **42/42**, plus panel render and Automation interaction.

**Scope recorded, not rediscovered.** §5 (security.md) now makes the trusted-local deployment
decision explicit. Request interception/fault injection and download verification
were not added superficially; their reliable lifecycle/permission work remains
documented in §8 (gaps.md). Direct tracker integrations remain agent-owned and generic
evidence/export is the integration surface.

## 2026-09-01 — v1.2.3, upload only worked on pages nobody had styled

Found by using the tool for something real rather than testing it: posting to
Instagram end to end. Everything else held — the design was rendered in the
page, written to disk, uploaded, cropped, captioned and shared without a manual
click — and one thing did not.

**`browser_interact action:"upload"` accepted only a `ref`.**

Every upload UI worth the name hides its file input behind a styled button.
Instagram sets `display: none !important` on it; Gmail and GitHub do the
equivalent. A hidden input is not in the accessibility tree, so
`browser_snapshot` never gives it a ref, so `upload` could not address it.

The tool worked on `setup/testpage.html` because the probe input there was
created visible. It would have failed on essentially every real site. A fixture
that is easier than reality tests the fixture.

Clicking the visible button is not the fallback: that opens the OS file picker,
which is outside the browser and outside anything CDP can reach. Setting the
input directly is the entire reason this tool exists.

`upload` now takes `selector` as well, and the error names
`input[type=file]` when neither is given. The workaround used for the live post
— forcing the input visible with `!important` so the AX tree would expose it —
is exactly the friction the fix removes.

**Not yet verified live:** the fix landed after the Instagram session, so it has
been read and not run. First thing to prove next session.

## 2026-09-01 — v1.2.2, replay at the pace it was recorded

Three corrections from the first real use of the recorder, all reported by the
user watching it replay.

**1. A ten-second session replayed in 200ms.** The default was `adaptive`,
which waits only as long as each step needs. That is the wrong default: a flow
compressed to a fifth of a second never lets a debounce fire, an animation
finish, or an autosave race. Those are the bugs a QA is looking for. The default
is now `recorded` — the pace the person worked at — and speed is something you
opt into once you trust the flow, not something that happens to you.

**2. Nothing checked that the page was ready.** A step could run against a
document still loading, which is not the page that was recorded: the element may
exist and be about to move, or its section may not have arrived. Every step now
waits for `readyState === "complete"`, for the element to be visible and
enabled, and — the one that matters most — for **its box to be identical twice
in a row**. An element mid-animation is still moving, and clicking where it
*was* is precisely how a replay hits the wrong thing.

Each condition fails with its own message, because "still loading", "hidden",
"disabled" and "never stopped moving" are four problems with four fixes.

On a fast connection none of this ever shows up, which is exactly why it had to
be checked rather than assumed.

**3. A horizontal scroll the user never performed.** Focusing a field on a page
wider than the viewport makes the browser scroll to reveal it, and the recorder
saw that as an event. A scroll now earns a step only when no element-bound step
follows it — every element-bound step scrolls its own target into view anyway.
What survives is the case that meant something: the user scrolled to look at
something and stopped there.

## 2026-09-01 — v1.2.1, three jobs in three places, and an old mistake repeated

**Replay was broken from the moment it shipped.** `await import()` inside the
service worker — disallowed on `ServiceWorkerGlobalScope` by spec — so every
element-bound step threw. The v1.0.0 entry in this very file records the same
mistake ("dynamic `import()` inside a hot path in sw.js — hoisted to a static
import") and I made it again. Hoisted; the extension has no dynamic imports
left.

It was found by the panel error strip added in v1.0.11, which printed the spec
violation verbatim. Before that it would have surfaced as a replay that silently
did nothing.

**Three tabs.** Connecting an agent, recording a flow, and filing a defect share
nothing but the browser. Stacked in one column they buried each other, with
connection settings a person reads once sitting above the buttons they press
every day.

**Issue capture rebuilt around the right order.** "New issue" now captures
FIRST and asks questions second. The evidence — console tail, failed requests,
screenshot, surrounding DOM — is only true while the bug is on screen; a title
can be written any time after. The old form held itself open while the page
moved on underneath it. The issue then opens in its own editor: screenshot,
full page, tab video, file attach, re-capture, live-saving fields, delete.

**Context is written as real attachments**, not only as a nested object. An
agent filing to Jira uploads *files*: `console.log`, `failed-requests.log`,
`page-context.json` and `page-fragment.html` on a ticket are things a developer
opens and reads, while the same bytes in a JSON field are something the agent
must paste into a description and truncate. `page-fragment.html` is the one that
cannot be recovered later — the DOM around the element under suspicion, gone the
moment the tab moves on.

## 2026-09-01 — v1.2.0, recorder, replay, and issue capture

The three subsystems designed in §8b (recorder.md), built. 12 tools → 14: `browser_recording`
and `browser_issue`, grouped rather than flat, keeping §4.4 (constraints-input.md)'s budget (~4.7k
tokens of definitions, against the 18k `chrome-devtools-mcp` spends).

`lib/locators.js` is the core, and §8b (recorder.md) explains why. Verified live before
anything was built on top of it: the names it generates match `browser_snapshot`
exactly on all five controls of the test page, and all three recorded elements
survived a simulated redeploy that regenerated every id, replaced every class
with framework hashes, and moved the DOM — matched by `role`, first try, correct
element.

Two bugs that only a real DOM could have shown:

- A wrapping `<label>` made the accessible name of a `<select>` include every
  `<option>`, so the recorder called it *"Environment Development Staging
  Production"* where the AX tree says *"Environment"*. Recorder and agent would
  have disagreed about element identity — the exact failure the file exists to
  prevent.
- Name similarity was word-overlap first. "Username" and "User name" share no
  words, and splitting or joining words is the commonest label edit there is.
  Now character-bigram Dice.

`tools/record.js` keeps all judgement out of the page: the injected script emits
raw events, the extension decides what is one step. That is where the
interesting mistakes live — a double click arrives as click, click, dblclick,
and typing "admin" arrives as five input events — and keeping it in the
extension makes it ordinary code that can be tested without a browser.

## 2026-08-31 — v1.1.0, the stable base

Nineteen patch versions of finding and fixing, driven by actually running the
tool rather than reading it. All twelve tools have now been exercised live
against Edge, on both the seeded test page and a real heavy application. This is
the baseline that feature work starts from — hence the minor bump.

**Two deliberate omissions closed, both flagged in §8 (gaps.md) since v1.0.0.**

- `scripting` and `downloads` are gone from the manifest. Neither was ever
  called; grep confirms no reference in any module. They cost the user two extra
  lines in the install warning for capabilities that did not exist. Either is
  one manifest line to restore when a feature needs it — which is cheaper than
  asking for access that goes unused.
- `install.ps1 -WriteProjectConfig` writes `.mcp.json` at the repo root. Opt-in,
  because the installer is then writing into the user's project rather than
  under `setup/`; it refuses to overwrite an existing file, and the closing
  instructions drop to one manual step when it is used. This is the step that
  cost a full debugging session in v1.0.7 — the config was never installed, the
  bridge was never launched, and the side panel's honest "Bridge offline" read
  like a defect.

**One thing worth recording for whoever edits `install.ps1` next.** Editing it
produced a file that *tokenized* clean and did not *parse*: fourteen cascading
errors, the first pointing at a line that was fine in isolation. The cause was
mixed line endings — this repo is CRLF on disk under `core.autocrlf`, and
inserted LF-only text breaks the PowerShell parser in ways that report far from
the actual damage. Two lessons: **normalise line endings after editing the
`.ps1`**, and **`PSParser::Tokenize` is not a parse check** — use
`Language.Parser::ParseFile`, which is what caught it.

## 2026-08-31 — v1.0.19, follow mode, and the fourth door

First test in **follow** mode. The boundary held — `browser_tabs action:"open"`
was refused with the mode named — and two bugs showed up that only exist in that
mode or only show when two tools are compared.

**1. `browser_tabs action:"list"` disclosed every title and URL, in every
mode.**

`browser_status` redacts other tabs to their origin outside multi mode
(v1.0.7). `browser_tabs list` returned full titles and URLs — including, in the
test, the title of a YouTube video the user was watching. Same boundary, same
information, opposite behaviour.

The cause is not subtle: **the disclosure rule was written in two places, so it
drifted.** `inspect cookies` (v1.0.14) was a third place with no rule at all.
There is now one — `listTabs()` in `tabs.js`, the safety-boundary module — and
`browser_status` consumes its output instead of re-deriving it. `originOf` had
also been copy-pasted into three files; it is now exported from one.

That makes four doors on this boundary found one at a time: `browser_tabs`
actions, the `browser_status` tab list, `inspect cookies`, and now the
`browser_tabs` listing itself. The lesson has been recorded twice and is worth
sharpening: **a rule enforced in more than one place is a rule that will drift.**
Not "check every path" — *have one path*.

**2. `browser_status` reported the wrong tab in follow mode.**

`status()` described `pinnedTabId`. `resolveTarget()` acts on the *active* tab
when the mode is follow. So after the user switched tabs, the orientation tool
would report page A while every other tool operated on page B — and the health
counts belonged to A as well. Both now ask `currentTargetId()`, the same
question `resolveTarget()` asks, and the listing marks the effective target with
`target: true`.

For the tool whose entire job is "tell the agent where it is", describing the
wrong page is the only error that matters.

## 2026-08-31 — v1.0.18, detach batched, and made measurable

v1.0.17 fixed the banner; the user reported it now clears but takes 5–10
seconds. Part of that was mine.

`unpinTab()` detached tab by tab, and each `detach()` did its own
`getTargets()` verification plus its own `getState`/`setState`/`logActivity`
pair through the serialized write chain. For N held tabs that is N round trips
and 2N serialized writes, in sequence, while the user watches the banner.

`detachMany()` replaces it: the `debugger.detach` calls go out together (they
are independent), one `getTargets()` answers for all of them, and there is one
state write and one log entry. `unpinTab` also releases first and does the ref
and buffer cleanup afterwards — nothing behind the banner needs to block it.

**The rest of the delay may well be the browser's, and rather than guess, the
path is now timed.** `detachMany` records `ms` in the activity log and the
panel's Detach toast reports it. If that reads ~50ms while the banner lingers
for seconds, the remaining time is Chromium tearing the session down and there
is nothing here to fix; if it reads seconds, it is ours. Measuring cost one
line, and the alternative was another round of speculation about a component
whose timing we had never observed.

## 2026-08-31 — v1.0.17, "the banner didn't go away when I detached"

Reported by the user, and the right thing to notice: they could see the "browser
is being debugged" banner while the panel showed nothing attached. Two real bugs
behind it, both of the family this log keeps recording.

**1. `detach()` swallowed its own failure and reported success.**

```js
try { await api.debugger.detach({ tabId }); } catch { /* already gone */ }
…
await logActivity({ kind: 'detach', tabId, ok: true });
```

The catch assumed the only failure mode was "already gone". If the detach did
not take — another client holding the target is the common case — the tab was
still removed from `attachedTabs` and the activity log recorded a clean detach.
The user was then looking at a banner the extension insisted did not exist.
`detach()` now checks `chrome.debugger.getTargets()` afterwards and returns
`{ detached, stillAttached, error }`, logging the failure with the likely cause.

**2. `unpinTab()` detached only the pinned tab.**

`attachedTabs` accumulates — `send()` attaches whatever tab it is handed, so
follow mode picks up every tab the user visits and multi mode every tab the
agent touches. Detach released one of them. The banner is per attached tab, so
the rest kept theirs, on tabs the panel no longer even listed. It now detaches
everything held and returns a per-tab result.

**Made visible, since the user can see the banner and the tool could not.**
`browser_status` gained `debuggedTabs`, counted from what the *browser* reports
rather than from our own bookkeeping — a drift between the two is precisely what
made this invisible. The panel's Detach now toasts the warning instead of an
unconditional "Detached".

Worth naming, because it is the same shape as v1.0.15's `cleared: true` and
v1.0.12's `reset: true`, and because a `catch {}` with a reassuring comment is
how all three got written: **"already gone" is a guess about why a call failed.**
The call does not say that. Checking costs one API call and turns an invisible
wrong state into a reported one.

**Also this round.** `browser_snapshot` was exercised on a real heavy page
(Instagram: 1546 DOM nodes, 1.6MB of markup, 167 interactive elements) — the AX
tree came back clean and legible, `truncated: true` honest, names and refs
intact. Deliberately kept small: it is the user's live logged-in account, not a
fixture, and there is no reason to page their feed into a transcript.

## 2026-08-31 — v1.0.16, a parameter that read as working and did nothing

Both v1.0.15 fixes verified on the fields that defeated the old code: `clear`
now replaces (`123456cd78` → `9090`) on the key-filtered input, and on a field
that blocks `Delete` it throws — *"still contains \"STUCK VALUE\" … Nothing was
typed"* — leaving the value untouched rather than appending to it.

**Two design claims measured, both hold.** `browser_network status:"pending"`
returns a genuinely in-flight request (`status: null`, `durationMs: null`). And
§4.3 (constraints-input.md)'s drag claim: dragging a `draggable="true"` button produced the full native
sequence — `dragstart`, seven `drag`, `dragenter`, `dragover`, `drop`,
`dragend`. Chromium promotes the interpolated mouse moves into a real HTML5
drag; a single source→target jump would not. `mouseup: 0` on the page's own
listener is correct, because the browser stops delivering mouse events once a
native drag begins.

**The bug: `browser_inspect what:"dom"`'s `depth` did nothing.**

`depth` was passed to `DOM.getDocument`, which only controls how much of the
node tree CDP puts in its *response*. `DOM.getOuterHTML` then serialised the
whole document regardless, so `depth: 1` returned the same 15KB as `depth: 10` —
including the page's entire `<style>` block and every script. An agent asking
for a shallow overview got the opposite.

Depth is now applied where it has to be, in the page: a real walk that collapses
subtrees past the limit into `<!-- N child elements elided at depth D -->`. The
output is still HTML, so it stays recognisable, and one element's full markup is
a `ref` or `selector` away.

**Test harness:** `setup/serve.mjs` gained `/hang` (accepts the connection and
never answers) and `/slow?ms=` (answers after a delay). `pending` cannot be
observed any other way — network throttling does not help, because an agent's
round trip is slower than any latency you can emulate. Four attempts with
`slow-3g` all came back with the requests already finished.

Related to v1.0.15's lesson and worth stating separately, because it is a
different failure: **a parameter that is accepted, documented, and ignored is
indistinguishable from one that works** until someone compares two values of it.
`emulate reset` and `cleared: true` over-claimed an *effect*; this over-claimed
a *control*. Both are only visible if you check the result against the request.

## 2026-08-31 — v1.0.15, "cleared: true" was not true

Both v1.0.14 fixes verified: the cross-origin cookie read is refused with the
mode named, and `screenshot area:"element"` now returns the actual Sign in
button instead of a blank rectangle. Also confirmed live: `emulate` offline
(`navigator.onLine: false`, fetch failed) and manual `width`/`height`,
`key` with `repeat: 3` (three keydowns), and `F2` → `code: "F2"`, `keyCode: 113`.

**§4.3 (constraints-input.md)'s central claim, measured for the first time.** A field with a
`keydown` filter that rejects non-digits:

| mode | typed | landed |
|---|---|---|
| per-character (default) | `12ab34` | `1234` — filter respected |
| `fast: true` | `56cd78` | `cd` got through — filter bypassed |

That is exactly the trade-off §4.3 (constraints-input.md) describes, and it is now evidence rather
than reasoning. `insertText` is one IME-style insertion; the page never sees
per-key events and never gets to reject anything.

**The bug it exposed: `clear: true` did nothing and reported success.**

`clear` sent Ctrl+A then Delete. The field's own filter checks
`e.key.length === 1 && !/[0-9]/.test(e.key)` — which matches the "a" of the
chord and calls `preventDefault()`. Select-all never happened, Delete deleted
nothing, and the subsequent typing **appended**: `1234` became `123456cd78`
while the result said `cleared: true`.

Two changes, and the second matters more than the first:

- Selection now goes through the DOM (`this.select()`), not a key chord.
  Selecting is not an edit, so doing it directly costs nothing a framework needs
  to observe — the Delete that follows is still a real trusted key event, and
  that is what raises `input`/`change`. This is not a retreat from §4.3 (constraints-input.md): the
  edit stays trusted, only the selection stops being blockable.
- The clear is **verified**. If the field still holds text, the tool throws and
  names what is left, and types nothing — because typing after a failed clear
  silently turns "replace" into "append", which the agent cannot detect from
  the result.

This is the third instance of one pattern in nine versions: `emulate reset`
returned `reset: true` having cleared four of seven overrides (v1.0.12), the
element screenshot returned a valid image of the wrong region (v1.0.14), and now
`cleared: true` on a field that was never cleared. **A tool that reports success
it did not verify is worse than one that fails**, because the failure moves
downstream and arrives as a wrong result rather than an error. Where a tool
claims an effect, check the effect.

*(The filter in the probe was deliberately naive — real ones test `e.ctrlKey`
first and would not have swallowed the chord. The fix is worth having anyway:
it makes clearing independent of whatever the page does with keydown.)*

## 2026-08-31 — v1.0.14, the safety boundary had a third door

All v1.0.13 fixes verified live. Extracted text is intact — *"G9 Agent Test
Page"*, *"/api/missing"*, *"browser_interact"*, every "s" present. `inspect
styles` returned 7 declarations for the button rule instead of 60. Calling
`browser_dialog` with no dialog open self-healed and said so. Also confirmed:
`waitUntil:"idle"`, `console` level+contains filters, `network` method+status
filters (2 seeded 404s out of 15 requests), `inspect dom` by selector, and
`navigate back`/`forward`.

**1. `browser_inspect what:"cookies"` read any origin, in any mode.**

Pinned to `127.0.0.1:5199`, one call returned 39 live cookies for
`whatismyipaddress.com` — a domain the agent was not attached to and the user
never consented to. `chrome.cookies` is not scoped to the debugger session; it
reads every domain in the profile. So `url: "https://mail.google.com"` would
have handed over live session cookies for it.

This is the same hole as `browser_tabs` and the `browser_status` tab list, both
closed in v1.0.7 — and it was in the same file I was reading at the time. The
mode boundary is now enforced for the `url` override too: outside multi mode it
must match the attached tab's origin.

Three doors on one boundary, found one at a time, is the argument for asking
**"where else can this capability be reached?"** rather than "is this path
guarded?". The remaining answer for `chrome.*` privileges: `chrome.downloads`
and `chrome.storage` are declared but unused, and `chrome.tabs` is covered.

Also capped at 40 cookies with a `truncated` count. 39 cookies × 9 fields is a
large answer to a question the agent usually asks about one session cookie.

**2. `browser_screenshot area:"element"` captured the wrong region on any
scrolled page — and returned a blank image rather than an error.**

`DOM.getBoxModel` returns **viewport** coordinates. `Page.captureScreenshot`'s
`clip` is in **page** coordinates. They agree only at scroll offset zero, which
is exactly the condition every casual test runs under. On the test page — 2780px
wide, scrolled 1269px right by `scrollIntoView` — the Sign in button sat at
viewport x=1422 and page x=2691, and the capture took x=1422: a blank stretch of
background, returned as a valid 72×38 PNG.

Now measured in one page call that returns page coordinates directly
(`getBoundingClientRect()` plus `scrollX/scrollY`), with
`captureBeyondViewport: true`. Simpler than `getBoxModel` and the coordinate
space cannot drift again.

Worth noting what made this hard to see: **the failure produced a plausible
artifact.** A thrown error would have been found in v1.0.0. An image of the
wrong thing looks like a working tool with a boring subject.

**Not a bug:** `browser_network` returned 0 requests while the console held 22
entries, right after an extension reload. `Runtime.enable`/`Log.enable` replay
the messages a page has already produced; `Network.enable` does not replay past
requests. That asymmetry is real, is already documented for the agent in
`INSTRUCTIONS`, and explains a confusing pair of numbers.

## 2026-08-31 — v1.0.13, a regex that ate every letter "s"

Second full sweep. The v1.0.12 fixes all held — navigating from the noisiest
site available to the test page produced **6 console errors and 1 warning**
where the same navigation produced 29 and 469 before, with no `undefined
undefined` findings, no residue, all six seeded defects present, and nothing
omitted. `emulate reset` cleared all eight overrides (`Asia/Tehran` turned out
to be the host's real timezone, checked before reporting it as a bug). The
dialog guard rejected a blocked call instantly, naming the alert and its text.

Newly verified live: `upload` via `DOM.setFileInputFiles` (file set, `change`
fired, no picker), `drag` (1 mousedown, 13 moves along a real interpolated path,
1 mouseup), `right_click` (real `contextmenu`, button 2), `double_click`
(`detail: 2`), `hover`, `scroll`, `console since` polling, `inspect frames` and
`styles`, and ref behaviour across `pushState`.

**1. `browser_snapshot mode:"a11y+text"` corrupted every letter "s". Since
v1.0.0.**

The extracted text came back as *"G9 Agent Te t Page"*, *"U ername"*,
*"/api/mi ing"*, *"brow er_interact"*. The cause is one character in
`snapshot.js`:

```js
expression: `… .replace(/\s+/g, ' ') …`
```

That is a **template literal**, so the escape is parsed twice. `\s` is not a
valid JavaScript string escape, so the template literal quietly reduces it to a
bare `s`, and the page ran `/s+/g` — replacing runs of the letter "s" with a
space. Two other injected regexes in the codebase (`diagnose.js`,
`interact.js`) were already correctly written `\\s`; this one was not.

Nothing failed. No error, no exception, no empty result — just text that looked
like text and was wrong. It survived thirteen versions because `a11y+text` had
never been called.

**Guard added, because the bug class matters more than the bug.** Self-test
section 13 (**25 → 26**) extracts every template literal from `extension/lib`
and `extension/tools` and fails on any single-escaped regex class. It strips
comments first — the comment explaining this bug quotes `` `\s` `` in backticks,
and a checker that fires on its own documentation is a checker people learn to
ignore. Verified both ways: green on the fixed tree, and red with
`snapshot.js: \s` when the bug is reintroduced.

**2. `inspect styles` returned 60 declarations for a 7-declaration rule.**

CDP's `cssProperties` includes every longhand a shorthand expands into,
alongside what the author wrote. Most of the expansions had empty values
(`"border-top-color: "`) because the value lives in the shorthand, and
`box-sizing` appeared twice. Only authored declarations carry a `range` — their
span in the stylesheet text — so that is now the filter. The tool answers "what
does the CSS say", and it should answer with the CSS.

**3. A lockout I introduced in v1.0.12 and had to close.**

The new dialog guard rejects every tool while `dialogOpen` is set. If that flag
ever outlived its dialog — a missed `javascriptDialogClosed`, a worker restart
at the wrong moment — the agent would be permanently locked out, which is worse
than the 60s timeout the guard replaced. `handleDialog` now clears the flag both
when it handles a dialog and when CDP reports there is none, so the recovery the
error message already names always works. `browser_dialog` being exempt from the
guard is what makes it the escape hatch.

**Correction to §8 (gaps.md):** it claimed "SPA route changes via `pushState` invalidate
all refs". Only path changes do. `resolveRef` compares URLs with the hash
stripped, so hash routing — `#/orders/42`, the common SPA case — keeps its refs,
which is the correct behaviour and better than documented. Verified both ways.

**Not a bug, recorded so it is not chased again:** clicking `confirm()` did not
always block. Whether Chromium surfaces or auto-answers a dialog depends on
window focus and prior dialogs on that page. The guard was verified instead with
a `setTimeout`-scheduled `alert`, which blocks deterministically.

## 2026-08-31 — v1.0.12, a full sweep of every tool, and the five it broke on

First systematic pass over the whole toolset against the test page rather than
one tool at a time. Everything below was found in a single sweep.

**Confirmed working, live, for the first time:** `select` (value became `prd`),
physical key codes (`5`→`Digit5`/53, `-`→`Minus`/189, `Ctrl+b`→`KeyB`/66, all
`isTrusted`), full-page screenshot scaling (2780px page at `scale: 0.719`, the
whole overflow visible where the old crop cut it at 2000px), `inspect` box /
storage / cookies, `emulate` applying all six overrides, `navigate wait` in both
directions, `network` detail with response body, the stale-ref error, and a
14382-event performance trace rolled into a readable summary.

**1. `undefined undefined` findings in the health report.**

Seven of them. `upsertRequest` created a record for *any* `Network.*` event, so
a `loadingFailed` for a request whose `requestWillBeSent` we never saw produced
a record with a status and no method or URL — rendered as
`undefined undefined -> FAILED: net::ERR_CONNECTION_CLOSED`. Only
`requestWillBeSent` may create a record now; every other event updates one or is
dropped. A finding that names nothing is worse than no finding: the agent cannot
act on it and cannot tell that it is meaningless.

**2. The v1.0.9 buffer reset was necessary and not sufficient.**

Clearing before `Page.navigate` still left hundreds of the previous page's
entries. The outgoing page keeps running until the new document commits, and its
dying ad scripts, aborted requests, and tracking-prevention warnings all land
*after* the clear. The test page — three seeded console errors — reported 29
errors and 469 warnings, nearly all belonging to the site we had left.

Fixed with `loaderId`, which is the honest key: every request of a document
carries the same one, including the document request itself. On main-frame
`Page.frameNavigated`, `pruneToLoader()` keeps exactly the new document's
requests and drops the console. This also closes the §8 (gaps.md) limitation recorded in
v1.0.9 — **click-driven navigation is now handled too**, since it commits
through the same event, as is the internal reload in `diagnose.performance`.
Same-document `pushState` raises `Page.navigatedWithinDocument` instead, so SPA
route changes correctly keep their buffers.

**3. `browser_emulate reset:true` cleared four of seven overrides** — and
returned `reset: true` regardless, which is what makes it a bug rather than a
gap. After resetting an iPhone/Tehran emulation the page still reported an
iPhone user agent and `Asia/Tehran`. Touch emulation, timezone, and locale were
never cleared, and the user agent *cannot* be: CDP has no clear command for it,
only another set. So the real one is now captured before the first override and
restored on reset. `reset` returns the list of what it actually cleared.

**4. A JavaScript dialog cost a full 60-second timeout.**

`confirm()` freezes the renderer, so the call that opened it never returns. The
extension knew immediately — it already broadcast the dialog to the panel *and*
sent it to the bridge — and nothing acted on either. Two fixes, because there
are two distinct victims:

- The bridge fails the in-flight call the moment the dialog event arrives,
  naming `browser_dialog` as the recovery. It skips a pending `browser_dialog`,
  which is the call that would fix it. This is transport correlation, not
  browser logic: the extension decided what happened, the bridge only knows
  which promise is waiting.
- The extension tracks `dialogOpen` in state and rejects every later non-dialog
  tool call instantly, instead of each one burning its own 60s.

**5. Not a bug, recorded so it is not re-investigated:** under mobile emulation
on a horizontally overflowing page, `innerWidth` reports the zoomed-out layout
width (1572) while `clientWidth`, `screen.width`, `visualViewport.width`, and
`outerWidth` all correctly report 393. That is Chromium behaviour. An agent
checking `innerWidth` alone will misread it.

## 2026-08-31 — v1.0.11, the trust surface was lying

Reported by the user: pressing "Attach & Pin current tab" no longer showed the
tab in the panel. `browser_status` at the same moment returned a fully attached
tab, so the agent side was correct and only the panel was wrong — the panel was
showing "No tab attached yet" about a tab the agent was actively driving.

That is the worst possible thing for this particular component. §4.5 (constraints-control.md) makes the
panel the trust surface: the user's evidence of what the agent is allowed to
touch and what it has done. A panel that silently shows stale state is worse
than one that shows an error, because it invites exactly the wrong conclusion.

**Root cause: `refresh()` swallowed every failure in a bare `catch {}`.** The
comment defending it ("the worker may be starting up; the next poll will catch
it") is true for the first second and wrong forever after. `render()` mutates
the DOM section by section, so anything that throws part-way leaves the panel
half-updated with no clue — which matches the report exactly: the bridge card
and the MCP snippet were current, everything below them was the initial HTML.

- `panel.js` — `refresh()` now separates three failures that used to look
  identical: the message never reached the worker, the worker answered
  `ok:false`, and `render()` threw. Each surfaces in a new error strip, and
  clears when the next poll succeeds. A missing receiver on the very first poll
  is still tolerated silently, because that one really is normal.
- `panel.html` / `panel.css` — the `#panelError` strip.

**Also fixed, and visible in the user's screenshot:** the empty activity log
wrapped one word per line. `.log li` is a three-column grid, and the empty-state
`<li class="muted pad">` has a single text child, so its text landed in the 52px
time column. `.log li.pad` opts out of the grid.

**Also:** `getState` was shipping the whole 200-entry activity log on every poll
— every 2.5 seconds, for as long as the panel is open — when `renderLog()` draws
at most 120. Now sliced worker-side, with `PANEL_ACTIVITY_LIMIT` next to the
router so the two stay in step.

The underlying failure is the same one this change log has now recorded five
times: **a component reported a state that was not true, and the reason was
discarded at the point where it was known.** v1.0.2 exited without saying why,
v1.0.4 logged to a console nobody reads, v1.0.8 died before it could speak, and
here the panel caught the exception and dropped it. The pattern to watch for is
not a missing message — it is a `catch` with nothing in it.

## 2026-08-31 — v1.0.10, the fix for #3 moved the bug instead of removing it

Found by re-testing v1.0.9 live rather than by reading the diff. The v1.0.9
per-severity budget was a real improvement and did not solve the problem it was
written for.

`browser_diagnose health` on a heavy ad-tech page returned a report that
**contradicted itself in the same response**:

```
"formIssues": 7          <- the summary counted them
findings: [ … ]          <- and not one finding had kind:"a11y"
```

Findings are pushed console → network → page audit, and the sort is stable, so
within the warning severity the console entries all come first. The page had 60+
console warnings, which consumed the entire budget of 20 before a single audit
finding was reached. Same outcome as the flat `slice(60)`, reached by a
different route.

The lesson is about the shape of the fix, not the numbers. A *quantity* cap was
never the right tool, because the problem was never quantity — it was that
unrelated findings compete for one budget on equal terms. The fix is priority:
audit findings (`a11y`, `layout`, `dom`, `asset`) now outrank capture noise at
the same severity. They are the only findings this tool produces that no other
tool does — an agent can read the console and the request list directly, but
nothing else reports an unlabelled input or a horizontally overflowing layout —
and they are bounded by construction, so the priority costs nothing.

Verified against the exact live shape (14 console errors, 60 console warnings,
20 network errors, 9 audit findings): all 9 audit findings survive.

**Worth stating, because it nearly did not get caught:** this bug was found by
the *fix* for the previous one. Had the v1.0.9 diagnose fix not been re-run
against a noisy page, `slice()` would have been replaced with a budget that
reads more correct and behaves identically. **Re-test the fix, not just the
bug** — a fix that changes the mechanism without changing the outcome is the
easiest kind to ship.

## 2026-08-31 — v1.0.9, the first real live run, and what it caught

The first session where an agent actually drove this tool against the test page.
It closed the oldest open gap and immediately found three bugs that no amount of
re-reading the source had surfaced — including one in the exact function whose
entire purpose is to prevent the failure it was allowing.

**The gap is closed.** `setup/testpage.html` has carried six deliberate defects
since v1.0.0, and every version since has said "test-page defect detection still
unverified" because every live run happened to be against a third-party site.
`browser_diagnose health` on the page now finds all six: both seeded console
messages plus the uncaught `ReferenceError`, the 404, the broken image, the
unlabelled password input, `2780px content in 1511px viewport`, and
`Duplicate element IDs: dupe`.

**1. `checkObscured()` had a false negative — the worst class of bug this
codebase has.**

§4.3 (constraints-input.md) says silent misclicks are the worst possible failure and the check is
"deliberately strict". It was not. Clicking the deliberately-covered button
succeeded, and returned a cheerful `clicked: button "You cannot click me"`.

The overlay in the test page is `.cover::after { position:absolute; inset:0 }`.
`document.elementFromPoint()` **never returns a pseudo-element** — it returns
the element that generated it. So the hit came back as `section.cover`, which is
the button's own ancestor, and the guard clause

```js
if (top === this || this.contains(top) || top.contains(this)) return { ok: true };
```

waved it through on `top.contains(this)`.

The clause was not arbitrary; it was covering a real case. But it conflated two
opposite situations, and the asymmetry is the whole point:

- a **descendant** on top (a `<span>` inside the button) is fine — the event
  fires on it and bubbles *up* to the target;
- an **ancestor** on top means the target is covered — the event fires on the
  ancestor and bubbles *away*, and the target never sees it.

Now uses `elementsFromPoint` (plural) and asks the real question: will a click
here reach the target? The one ancestor that legitimately forwards activation is
`<label>`, so that is allowed explicitly rather than as a side effect of
`contains()`. The error also names the actual cause — "covered by its ancestor
`<section.cover>`, whose ::after pseudo-element is painted over it (a
click-shield overlay)" — because naming the ancestor alone reads as nonsense.

Verified live against five controls: the covered button is refused, and the two
inputs, the button, and the select all still pass.

**2. Capture buffers were never cleared on navigation, which made
`browser_diagnose` actively misleading.**

Navigating from a busy site to the test page produced a health report that was
roughly 90% the *previous* page's ad-tech noise — findings stamped
`"where": "https://whatismyipaddress.com/"` while that page was no longer
loaded, presented as defects of the page now open. That is worse than missing
data: an agent reads it and confidently reports a defect that does not exist.

`navigate`, `reload`, and `history` cleared refs and not the buffers. They now
share a `resetPageState()` that does both. Clearing happens **before**
`Page.navigate`, not after — the main document request is issued by the
navigation itself, so a clear afterwards would throw away the single most
useful record.

Still open, and recorded in §8 (gaps.md): navigation caused by a *click* goes through
`Page.frameNavigated`, which does not reset the buffers. Doing it there is not a
one-line change, because the document request arrives before the event.

**3. `findings.slice(0, 60)` silently dropped every warning.**

Findings are sorted by severity and then cut at 60. On the dirty run there were
~69 error-level findings, so the cut landed inside the errors and **all**
warnings were discarded — which is exactly where the accessibility, layout, and
duplicate-ID checks live. Those three are the only findings nothing else in the
toolset produces, and they are the reason to call `browser_diagnose` instead of
just reading the console. Any site carrying ad tech clears 60 errors easily, so
this was not an edge case.

Replaced with per-severity budgets (30 error / 20 warning / 10 info) and an
`omittedFindings` count so the agent knows something was cut.

Also: finding messages are now capped at 300 characters. One "Tracking
Prevention blocked access to storage" entry ran 2000 characters of encoded
tracking URL, and forty of those is 80KB of the agent's context spent on
nothing. The full text is still there via `browser_console`.

**What this run says about the review that preceded it.** The v1.0.7 audit read
every line of this codebase and found seven real problems. It did not find any
of these three, because all three are only visible when the tool is pointed at a
page that exercises them. `checkObscured` in particular reads correctly — the
bug is in the browser API's contract, not in the logic. **Reading code finds
different bugs than running it, and neither substitutes for the other.**

## 2026-08-31 — v1.0.8, a taken port looked like a broken server

Found immediately after v1.0.7, and **caused by me**: while verifying that the
configured path started a working bridge, I ran one in a background shell and
"killed" it with `kill $PID`. In Git Bash on Windows that killed the job wrapper,
not the `node.exe`. The orphan kept port 8765.

What the user then saw was a genuinely confusing pair of signals:

- the side panel said **Bridge connected** — true, the extension had connected to
  my orphan
- Claude Code said **`g9-browser` — Connection closed, Failed**

Both were accurate, and together they pointed nowhere. The actual chain was:
orphan holds 8765 → the client's own bridge hits `EADDRINUSE` → `process.exit(1)`
→ the client reports only that the process died. The bridge had written a
perfectly good `FATAL: port 8765 is already in use` to stderr, where nobody was
looking.

Diagnosis took one command, `netstat -ano | grep 8765` plus a parent-process
lookup, which named `bash.exe` and a creation time matching my own test to the
second. Recording that because the instinct in the moment is to re-read
extension code.

**The fix is not a better message — it already had one. It is not exiting.**
The stdio channel is completely independent of the WebSocket port, so the bridge
can serve MCP perfectly well while unable to reach the browser:

- `server.js` — `listenOrExplain()` replaces the `process.exit(1)`. On failure it
  records `startupFailure` and stays up. `call()` rejects every tool with that
  text, and `g9://status` reports it.
- `describeStartupFailure()` probes `/health` on the contested port to tell the
  two causes apart. "Another G9 bridge is already there, close the other editor
  window" and "some unrelated program has the port, free it or change G9_PORT"
  send the user to completely different places, and guessing wrong wastes the
  session.
- It retries the bind every 5s, so closing the other window heals this bridge
  without an editor restart. The retry timer is deliberately not `unref`'d: with
  no listening socket it is the only thing holding the loop open, and a bridge
  that quietly exits is the exact failure being removed.

`setup/selftest.mjs` — section 12, three assertions (**22 → 25**): a second
bridge on a taken port still answers `initialize`, still returns an error that
names the port, and identifies the holder as another G9 bridge. Self-healing was
verified by hand (kill the holder, watch the blocked bridge bind and start
answering) but left out of the self-test, which would have to sit through a 5s
retry for it.

**This is the fourth time the same shape has appeared** — v1.0.2 (bridge bound
the port then exited), v1.0.4 (`ERR_CONNECTION_REFUSED` in the extension
console), v1.0.7 item 8 (missing MCP config), and now this. Stated once, plainly,
because it keeps costing sessions: **the component that reports a failure is
usually not the component that caused it, and it is usually not wrong.** Before
changing the reporter, prove the thing it is reporting is false. `curl /health`
and a process list beat reading source code, every time so far.

## 2026-08-31 — v1.0.7, the safety boundary had a side door

A full read-through of the codebase against this file, at the user's request,
before starting a round of feature work. Seven findings, all fixed here. Two of
them are real defects; the rest are drift between what this file claims and what
the code does, which is the same thing one step earlier.

**1. `browser_tabs` bypassed both the mode boundary and the Stop button.**

The tool table marks it `needsTab: false` — correctly, it has no target to
resolve — and `resolveTarget()` was the only place `mode` and `halted` were
checked. So in pinned mode an agent could call
`browser_tabs {action:"pin", tabId: <any tab>}` and then work on that tab
entirely legitimately. Pinned mode exists precisely to stop that.

Worse, `pinTab()` ended with `setState({ pinnedTabId, halted: false })`. A halted
agent could therefore un-halt itself with one pin call. The kill switch was
documented as blocking "at the lowest level, not just at the router" — true for
`cdp.send()`, and irrelevant to `chrome.tabs.*`, which is not CDP and never
passes through it.

- `tools/tabs.js` — new `requireMultiMode(action)`, the second half of the
  boundary. `open`/`close`/`focus`/`pin`/`unpin` go through it; `list` stays
  free.
- `sw.js` — the halt check moved up to `handleBridgeMessage()`, so it covers
  every tool. `browser_status` is the one exception (`allowWhenHalted: true`):
  an agent that cannot ask why it is failing will guess instead.
- `tools/tabs.js` — `pinTab(tabId, { clearHalt })`. Only the panel's own
  `attachActive` / `attachTab` commands pass it. A stop is a user decision.

The general lesson, recorded in §4.5 (constraints-control.md): a permission check that lives at one layer
only is a permission check with a way around it. The question to ask is not "is
this checked" but "where else can this capability be reached".

**2. The v1.0.5 race was still live in `observe.js` — in the busiest writer.**

`state.js` was serialized in v1.0.5. `pushConsole()` and `upsertRequest()` were
not, and they are read-modify-write against a single storage key driven by
`chrome.debugger.onEvent`, which delivers in bursts: one page load fires dozens
of `Network.*` events in the same tick. So the module with by far the highest
write rate was the one left unguarded.

A stub reproducing the same read-modify-write against 40 concurrent events kept
**1 of 40**. Real `chrome.storage` timing differs, so the live loss rate will be
lower — but the mechanism is identical, and the symptom is the worst kind: a
network log that looks complete and is not. An agent reading it concludes "this
page makes no such request" and reports a wrong finding confidently.

`serialize()` is now exported from `state.js` and shared. Verified by driving 40
concurrent network events, 30 console events, and 50 activity writes through the
real modules under a stubbed `chrome` API: all survive.

**3. Capture could die silently, and leaked.**

Three separate problems in the same area:

- `console:<tabId>` and `network:<tabId>` were never removed. Closing a tab left
  them in session storage until the browser shut down. Now cleared on tab close
  and on unpin, alongside the refs that were already being cleared there.
- Console text was truncated on read but not on write, so the untruncated text
  still had to fit in storage. A page logging large strings could reach the
  quota.
- On a quota rejection, `set()` rejected, and `sw.js` swallowed it with
  `.catch(() => {})`. Capture simply stopped, with no signal anywhere. Now the
  buffer drops to its newest quarter and **says so in the data the agent reads**,
  and the failure is reported to the extension console.

**4. `browser_status` handed over every tab title and URL in pinned mode.**

Up to 25 of them, regardless of mode. Titles and full URLs carry subject lines,
document names, order numbers, and search queries — most of what pinned mode is
protecting. Outside multi mode the list is now origins only, with a note saying
so, which still supports "you also have localhost:5173 open, want me to use it?"

**5. Versions had drifted.** `manifest.json`, `bridge/package.json`, and
`server.js` all still said `1.0.0` while this file said v1.0.6. All three now say
`1.0.7` and move together.

**6. An oversized WebSocket frame killed the bridge.** `decodeFrame()` throws
past the 64MB cap, and it throws inside a socket `data` handler, where an
uncaught exception takes the process with it. From the agent's side a bridge that
dies mid-session is indistinguishable from one that never started — the same
two-layers-away failure as v1.0.2. The decode loop now catches, emits
`protocolError`, and drops the connection with close code 1009. Self-test
section 11 sends a header claiming a 1TB payload (ten bytes, no body needed —
the length is read before the payload is awaited) and asserts the process is
still serving `/health`. **20 assertions → 22.**

**7. Smaller corrections.**

- `interact.js` built `code: 'Key' + name.toUpperCase()` for any key not in
  `KEY_MAP`. That is wrong for every digit (`Digit1`, not `Key1`), symbol, and
  function key — and `keyCode` came from `charCodeAt(0)`, which is meaningless
  for a multi-character name. Pages that filter numeric input read exactly
  `event.code` and `event.keyCode`, so this silently broke the inputs that most
  need real key events. New `keyDefinition()` handles letters, digits,
  punctuation, and F1-F12, and **omits** what it cannot know honestly — a
  fabricated keyCode is worse than none. Per-character typing now sends
  `code`/`keyCode` too, which it never did.
- `type({clear:true})` hardcoded Ctrl+A. Now Cmd+A on macOS, read from the
  worker's `navigator`.
- `capture.js` clamped width and height to 2000px, which **cropped**. A
  full-page screenshot is usually taken to find content running off the side of
  the page; cropping removed the evidence and said nothing. Now it scales, and
  reports the `scale` applied.
- `snapshot.js` listed `searchbox` twice in `INTERACTIVE` (harmless, it is a
  Set).
- `tools.js` header said "11 tools"; there are 12. `browser_navigate`'s
  `timeoutMs` schema advertised a 15000 default while `goto`/`reload` use 30000.
- README's repo-layout block omitted `livetest.mjs`; §3 (overview.md) here omitted
  `setup/mcp.example.json`. `.gitignore` did not cover `.vs/`.

`INSTRUCTIONS` and the affected tool descriptions now state the enforced
boundaries plainly, including that the agent cannot lift a stop itself. An agent
that knows a limit is deliberate reports it; one that thinks it hit a bug retries
around it.

**8. The install still has a manual step that fails silently** — found minutes
later, on the user's own machine, exactly the way v1.0.1 and v1.0.4 were found.

The side panel said "Bridge offline" after a client restart. That report was
correct: nothing was listening on 8765 and there was no `node` process at all.
The cause was that **no MCP config existed anywhere** — no `.mcp.json`, no
`.vscode/mcp.json`, and an empty `mcpServers` for this project in
`~/.claude.json`. `install.ps1` writes `setup/mcp.json` and then asks the user to
copy it into their client config by hand, and that step had not happened.

Added `.mcp.json` at the repo root (the location Claude Code actually reads for
project scope) and gitignored it beside `setup/mcp.json` — both carry an
absolute, per-machine path, so committing either just confuses the next machine.

The pattern is worth naming, because this is now the third time: **the failure
appeared one layer away from its cause and looked like a defect in the layer
that reported it.** The panel is not wrong when it says the bridge is offline,
any more than `ERR_CONNECTION_REFUSED` was wrong in v1.0.4. Before changing
anything that reports a problem, confirm the problem is not real. Here the first
useful command was `curl /health` plus a process check, not reading extension
code.

Left as a rough edge rather than fixed: `install.ps1` could write `.mcp.json`
directly instead of asking for a copy-paste. That is the real fix for the class,
but it writes into the user's project root, so it should be a deliberate choice
rather than a side effect. See §8 (gaps.md).

## 2026-08-31 — v1.0.6, livetest ergonomics

Both changes come from the user asking "why does it say Bridge offline right
after your tests pass — is that normal?" It is normal, and that it needed
asking is the defect.

`livetest.mjs` spawns its own bridge (it has to: it speaks MCP over that
process's stdio and cannot attach to a bridge someone else started), then kills
it on exit so no stray process is left behind. The side panel therefore flips to
"Bridge offline" a second after a fully green run, which reads as though the
test broke something.

- The test now prints an explicit closing note saying the bridge it started has
  stopped, that the panel will say "Bridge offline", and that an MCP client
  keeps its own bridge up for the whole session.
- Added a port pre-flight. Previously, running livetest while another bridge
  held 8765 let the child die with EADDRINUSE and surfaced ~70s later as an
  opaque "initialize timed out". It now probes `/health` first and exits
  immediately with instructions for stopping the other bridge.

Latest live run: **20 passed, 0 failed, 2 skipped** — one better than v1.0.3,
because the page had accumulated real traffic by then and `request detail`
exercised `Network.getResponseBody` against a live request for the first time.

Still skipped, and still the one real gap: the six seeded defects in
`setup/testpage.html`, plus trusted-event login and obstruction detection. Every
live run so far has been against `time.ir`, which cannot exercise them.

## 2026-08-31 — v1.0.5, serialized state writes

Found while re-reading `state.js` during the v1.0.4 follow-up, not from a
reported symptom — but it is a genuine correctness bug, so it is recorded here.

`getState()` + `storage.session.set()` is a read-modify-write against a single
key, and there are ~24 call sites firing from independent async contexts: tool
calls, `chrome.debugger` events, connection state changes, and every
`logActivity()`. Two that interleave both read the same base state, and the
second write silently discards the first.

Observable consequences were: activity-log entries vanishing under concurrent
tool calls, and — more seriously — `pinnedTabId` or `attachedTabs` reverting to
an older value, which would let a later `resolveTarget()` refuse a tab that was
genuinely attached, or lose track of a debugger session.

`setState`, `logActivity`, and `clearActivity` now run through a single
`serialize()` promise chain, making every mutation atomic with respect to the
others. The chain survives a throwing mutation (`writeQueue = run.catch(...)`),
so one failure cannot wedge all later writes. Cost is negligible — these writes
are small and infrequent.

This is the kind of bug that would have surfaced later as rare, unreproducible
state corruption under a busy agent session. Worth fixing before that happened.

## 2026-08-31 — v1.0.4, two bugs from the user's own install

Both surfaced from screenshots of the Edge extensions page after a reload.

**1. The side panel forgot the bridge path.** `serverPath` arrives in the
`welcome` handshake and was written only to `chrome.storage.session`, which is
cleared on every extension reload and browser restart. So the panel reverted to
`REPLACE_WITH_ABSOLUTE_PATH` even though the bridge had connected successfully
minutes earlier. The repo does not move between sessions, so the path belongs in
`chrome.storage.local` alongside host/port/token. `state.js` now persists
`serverPath` and `repoRoot`, and both are declared in `DEFAULTS`.

**2. `ERR_CONNECTION_REFUSED` accumulating in the extension error console.**
The error itself is honest — it means no bridge is listening — and it cannot be
suppressed: the browser logs failed WebSocket handshakes below our JavaScript,
before any handler runs. So the only lever is *attempting less often*, and two
independent retry sources were competing:

- `transport.scheduleReconnect()` with a 15s backoff ceiling, and
- the `g9-heartbeat` alarm in `sw.js` firing every 30s and calling `connect()`
  regardless of whether a backoff was already pending.

Together they produced roughly four console entries a minute, indefinitely,
whenever the bridge was not running. Changes:

- Backoff ceiling raised from 15s to 60s (`[0.5, 1, 2, 5, 10, 20, 40, 60]`).
- `reconnectTimer` tracked, with `isReconnectPending()` exported. The alarm now
  stands down when a backoff is already queued — it exists only to revive a
  worker that was torn down mid-backoff, since the worker's timers die with it.
- `connectNow()` added for user-initiated retries: cancels the pending backoff,
  resets the attempt counter, connects immediately. Wired to the panel's
  Reconnect button, to Save-and-reconnect, and to the panel's first poll after
  it opens — when the user is looking at the problem, a 60s wait reads as broken.

Net effect: about one console entry a minute while idle, and an instant
connection the moment the user opens the panel or starts the bridge.

Worth stating plainly for future readers: **a red entry in the extension error
console does not mean the extension is broken.** When the bridge is not running
it is the correct, expected report. Do not "fix" it by swallowing the error.

## 2026-08-31 — v1.0.3, first live CDP run

`setup/livetest.mjs` added: a live counterpart to the self-test that acts as the MCP client itself, so real CDP can be exercised without configuring any agent. First run was against **Edge** on `https://www.time.ir/` — a heavy production Next.js site with RTL Persian content, which is a far better stress test than the synthetic test page.

**19 passed, 0 failed, 3 skipped.** Confirmed working against a real browser:

| Capability | Evidence |
|---|---|
| a11y snapshot + refs | 46-line tree, 30 interactive refs, Persian names intact |
| Computed styles | 941 non-default properties on `body` |
| Storage + cookies | localStorage, IndexedDB, CacheStorage, service workers, 2 cookies |
| Console capture | 3 entries, correct level counts |
| JS evaluation | returned title/url/form count |
| Screenshot | 95 KB JPEG as a proper MCP image block |
| Device emulation | iPhone viewport 393x852 applied and reset |
| Error quality | bogus ref rejected with the list of valid refs |
| Stability | zero disconnects |

`browser_diagnose` found four genuine accessibility defects on time.ir (unlabelled form controls including `provinceId` and `cityId`) — the health report works on real third-party code, not just the seeded test page.

**Gap found and fixed:** the run reported `networkRequests: 0`. Not a bug — `Network.enable` starts capture at attach time, and the tab had loaded long before. But an agent would have concluded "this page makes no requests", which is wrong and actionable in the worst way. Both the `INSTRUCTIONS` and the `browser_network` tool description now state that capture begins at attach and tell the agent to reload when it needs load-time traffic.

Also fixed: `livetest.mjs` was spreading its internal `__image` handle into every parsed result, so it appeared as a key in printed output (visible in the storage assertion). Now attached non-enumerably.

**Correction to the v1.0.2 diagnosis.** The connect/disconnect cycling seen in that session's log was caused by my own repeated bridge restarts, not by the MV3 idle timeout. A clean measurement showed the extension connected once and stayed up **1m44s with zero disconnects**, well past the 30s idle limit — the 20s keepalive ping works as designed.

**Still unverified:** the six deliberate defects in `setup/testpage.html`, because the attached tab was time.ir. Attach the test page and re-run `livetest.mjs` to close that gap.

## 2026-08-31 — v1.0.2, the bridge killed itself on startup

Reported as a WebSocket error in the extension console:

```
WebSocket connection to 'ws://127.0.0.1:8765/agent' failed: net::ERR_CONNECTION_REFUSED
```

That error was the extension behaving **correctly** — nothing was listening. The real bug was in the bridge: `mcp.js` had `process.stdin.on('end', () => process.exit(0))`. An MCP client holds stdin open for the session, so 'end' legitimately means "client went away". But run standalone — `node bridge/src/server.js`, or with output redirected — stdin has no writer, EOF arrives immediately, and the process exited a few milliseconds after binding the port.

Observed sequence:

```
[g9] bridge listening on ws://127.0.0.1:8765
[g9] waiting for the browser extension to connect…
[exited with code 0]
```

This made the exact command that README troubleshooting and the side panel hint both recommend for debugging silently impossible.

- `bridge/src/mcp.js` — `start()` now takes `{ standalone }` and tracks `sawTraffic`. On stdin 'end': exit only if MCP traffic was actually seen; otherwise announce STANDALONE mode and stay up. Debugging the extension without an MCP client now works, which is genuinely useful in its own right.
- `bridge/src/server.js` — passes `--standalone` through from argv.
- `setup/selftest.mjs` — section 10, three new assertions (now **20**): the bridge survives stdin EOF, announces standalone mode, and still serves `/health`. Spawned with `stdio: ['ignore', …]` to reproduce the exact condition.

**First live confirmation.** With the fix in place, the real extension connected:

```
[g9] extension connected (chrome-extension://nohpfobbcnbbeogifeahejmejlbihcgb)
[g9] extension v1.0.0 ready
{"ok":true,"extensionConnected":true}
```

Origin validation accepted a genuine extension origin — the security model works against a real browser, not just the test's synthetic origin.

Lesson: a process that binds a port and then exits looks identical, from the client side, to a process that never started. The error surfaced two layers away from its cause.

## 2026-08-31 — v1.0.1, first-connection path fix

Found on the user's first real install attempt: **the side panel's "copy guide" button emitted a literal `<path-to>` placeholder** (`panel.js` `buildSnippet`). It is the most convenient copy path in the whole UI, so it is what the user actually used — and Node failed with "Cannot find module", so the MCP server never started and no tools appeared.

Root cause: the extension cannot know where the repo lives on disk. Rather than document a manual edit, the bridge now reports its own location.

- `bridge/src/server.js` — derives `SERVER_PATH` from `import.meta.url` and replies to the extension's `hello` with a `welcome` message carrying `serverPath`, `repoRoot`, host, port, and version.
- `extension/lib/transport.js` — handles `welcome`, storing the path in bridge state.
- `extension/panel/panel.js` — `buildSnippet()` renders the real absolute path once the bridge has connected. Before first connection it says so explicitly and uses `REPLACE_WITH_ABSOLUTE_PATH`, which cannot be mistaken for something that works. The copy toast also warns when the path is still unresolved.
- `setup/mcp.json` — regenerated with the real absolute path.
- `setup/selftest.mjs` — two new assertions (now **17**): the bridge reports its own path, and that path is absolute. Regression guard.

Lesson worth keeping: a placeholder that *looks* like a path is worse than one that shouts. The failure surfaced at the point of highest user trust — the copy button — and cost a whole install cycle.

## 2026-08-31 — v1.0.0, initial build

Complete implementation in one pass.

- Researched and chose the extension + `debugger` architecture over WebDriver and external CDP (§2 (decisions.md)).
- Extension: manifest, service worker router, 4 lib modules, 9 tool modules, side panel, welcome page, generated icons.
- Bridge: zero-dependency MCP server, RFC 6455 WebSocket server, 12 tool schemas, agent instructions.
- Setup: `install.ps1`, 15-assertion self-test, static server, test page with 6 deliberate defects.
- Self-test: 15/15 passing. All 20 JS modules parse clean.

Bugs found and fixed during review, before any live run:

1. **Token model was incoherent** — the extension generated a random token the bridge could never know. Replaced with Origin validation, which is both stronger and frictionless.
2. **`slice(-0)` returns the whole array** — `browser_status` calls `consoleLog({ limit: 0 })` for counts only and would have dumped the entire buffer into every status response. Now special-cased.
3. **Double `pushNodesByBackendIdsToFrontend`** in `inspect.styles()` — called twice in a `Promise.all`, wasteful and able to return different nodeIds for the same node. Resolved once.
4. **Dynamic `import()` inside a hot path** in `sw.js` — hoisted to a static import.
5. **`chrome.*` used directly** in `transport.js` instead of the `api` alias, breaking the cross-browser wrapper convention.
6. Self-test had two false failures from handler-registration order; replaced with a single dispatcher plus a responder map.

---
