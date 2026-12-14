# Components: Engine 2, the daemon, MCP, the bridge, the runner

## Contents
- 6.5 `engine/` — Engine 2
- 6.6 `daemon/` — g9d
- 6.7 `mcp/`, `lib/`, `bridge/`
- 6.8 `runner/`

## 6.5 `engine/` — Engine 2

- **`find.js`** — installed Edge/Chrome/CfT and their versions, read from the executable's PE version
  resource (a staged update makes directories and manifests lie); `g9Home()`; the default-profile
  guard (realpath, junctions).
- **`cft.js`** — Chrome for Testing: pinned in `versions.json` (153.0.8010.52, sha256 trust-on-first-use
  cross-checked with Google's MD5), downloaded with Range resume and an IPv4/IPv6 retry
  (`storage.googleapis.com` answered HTTP 403 over IPv4 from this location; `HTTPS_PROXY` honoured),
  extracted with `tar -xf` (pure-JS zip reader fallback, byte-identical on the real 205 MB zip),
  installed atomically under a cross-process lock, one line per event in `engine-versions.log`.
- **`launch.js`** — `launchBrowser`/`buildArgs`: the designed switch list plus the recorded deviations
  (`msImplicitSignin` in `--disable-features`, `--disable-sync`, `--disable-component-update` omitted
  at stealth and for warm, `--disable-frame-rate-limit` for CfT only, headless `--screen-info` with a
  48 px taskbar and a maximized-size window), `--disable-features`/`--enable-features`/
  `--disable-blink-features` merged into one switch each, the refusals of `security.md` §5, argv recorded, a
  profile already in use refused, `close()` → `{exit, killed, leftovers, profileRemoved, gracefulMs,
  closeMs}`: `Browser.close`, up to `GRACEFUL_EXIT_MS` (30 s, sized from a measurement in 2.0.2) for a
  clean exit, then a process-tree kill and sweep; `exit` is never null once the process is gone
  (`{code:null, signal:null, gone:true}` when its exit event is late). `engine/README.md` explains
  every switch.
- **`pipe-cdp.js`** — CDP over fd 3/4: NUL-framed JSON decoded from raw Buffers (split UTF-8 and 24 MB
  replies in 64 KB chunks are tested), ids, `sessionId` routing, 20 s default timeout with the
  `SLOW_COMMANDS` table, every pending call failed at once by name when the browser exits.
- **`profile.js`** — `G9_HOME/profiles/<name>/` + `<name>.json`; preferences merged only while no
  browser uses the profile; `warm()` (a headed window for a one-time login); `signInState()` (booleans
  only); `clearSessionRestore()` (CfT reopened the previous session's tabs on every relaunch).
- **`stealth.js`** — levels, `autoEnableDomains`, `launchArgsFor` (D-a), `launchWarnings`,
  `checkConsistency` (locale/timezone/Accept-Language).
- **`firewall.js`** — Chrome for Testing has no Windows Firewall rule of its own, so the first launch
  from each new executable path carries a warning that Windows may ask and that either answer is fine
  (G9BrowserAgent uses a pipe, not a port); the paths already seen are kept in `G9_HOME/engines/firewall-seen.json`.
- **`manager.js` — `EngineManager`, owned by the daemon.** Configures `platform-cdp` (handles, file
  storage and blobs, the downloads `fileInfo` hook, broadcasts), wires `tools/events.js` as `sw.js`
  does, imports every shared module lazily (a broken Engine 2 must not stop the daemon serving the
  extension). Launch: sign-in check, persona (locale → profile languages, timezone), session-restore
  cleared, the downloads-hub preference, one launch per profile at a time (`reuse`), stray start-up
  pages closed and reported (`closedAtLaunch`), a headed window fitted to its screen's work area (size
  only, never moved or activated). `#prepareTab`/`#prepareChild` (`constraints-control.md` §4.11), contexts, tabs, the
  parallelism gate, evidence runs for replays (`result.json` keeps warnings, steps, surprise count),
  handoff import, `warm`, versions. `watch(tabId, on, consumerId)` runs the changes for one (tab,
  consumer) through a chain of its own, in the order they were asked for, so the last request wins for
  the whole watch: map, pointer subscription, watchdog and screencast (2.0.2).
  (3.2) `launchArgsFromEnv()`: `G9_LAUNCH_ARGS` (a JSON array or a space-separated list, `--`
  switches only) is added to every launch, before the caller's `extraArgs`; `buildArgs` still refuses
  the switches it owns. The browser node sets `--no-sandbox --test-type` (a container has no user
  namespaces for Chrome's sandbox; the container is the sandbox).
  (3.15) `closeContext` frees one created context (platform-cdp `disposeContext`, tabs removed at once, the
  download folder kept; never the default context). `engine/memory.js` measures the node (daemon RSS,
  cgroup limit and working set, `nearLimit` ≥ 85 %) and each engine's process tree from /proc (Linux only;
  elsewhere `unavailable`): read only by `browser_engine list` and `browser_status`, never by `engineRows()`
  (the desktop's live list stays synchronous). (3.16) Where /proc is not, `engineMemory` reads the browser's own
  process list (CDP `SystemInfo.getProcessInfo`) and `pidMemory` (one `tasklist` / `ps`), with `byType`.
  (3.16) The engine guard (`daemon/hostwatch.js`, fed by `EngineManager.engineProcesses`): every 2 min each ready
  engine's processes, memory and CPU seconds; over `hostWatch.engineWarnMb` (6144), growing ≥ `growthMbPerHour`, or
  on ≥ `engineCpuCores` (4) cores → a `hostWarning` naming the biggest process kind and the tabs; over
  `engineStopMb` (16384), or over the warn size with < 5 % of the machine free → `EngineManager.stop` (graceful,
  session cookies kept) and a `level:"stop"` warning kept 30 min. Not a frame-rate cap: CfT's
  `--disable-frame-rate-limit` (launch.js) stays — without it input arrives at 10 Hz; a headless page that animates
  still costs ~4 cores (measured 2026-12-14: renderer 1.7 + GPU 2.3 cores, memory flat at ~0.7 GB for 5 min).

## 6.6 `daemon/` — g9d

- **`g9d.mjs`** — the CLI (`--port`, `--home`, `--foreground`); a port held by another g9d exits 0
  (two shims raced), held by anything else logs the holder and exits 1; a home another live g9d
  already serves (`home-lock.js`, `G9_HOME/daemon.lock`) exits 0, naming that daemon's port
  (DAEMON_PROTOCOL §8).
- **`daemon.js`** — composition: WsServer → Registry → Router → extension relay | EngineManager;
  admin ops; `daemon.json`; idle exit; the log (`G9_HOME/logs/daemon.log`, rotated at 5 MB). The
  `watch` admin op answers `{watching:false, tabId, problem}` when a launched engine's stream did not
  start, and `{watching:false, tabId}` when an unwatch overtook the start; the watcher and its run are
  undone first (2.0.2).
- **`ws-server.js`** — hand-written RFC 6455 (codec in `lib/ws-codec.mjs`), many clients, the Origin
  rule (`security.md` §5), inline ping answers, `/health`.
- **`registry.js`** — clients, engines, handles, ownership, sessions, per-tab queues, halts, parked
  extension engines (D-c). No I/O, unit-tested without sockets.
- **`router.js`** — every call: halt → target → ownership → queue → relay (ids rewritten) or Engine 2;
  what the daemon answers itself (`browser_status` overlay, `browser_engine`, `browser_tabs`
  list/open/claim/release/popout/handoff/sessions, store-level recording/issue actions across both
  stores); per-tool timeouts (`G9_TIMEOUT_MS`, default 120 s, as a floor raised per tool — replay 30
  min, handoff 3 min, …; DAEMON_PROTOCOL §3); `deliveryFields`. (3.4) `caller.deadlineAt` on every call
  it sends (a retrying tool budgets from it — screenshots, EXT-04); `abandonCallsOn(handle)` for close;
  `#finishFiles` (fetch, screenshot `savePath`, Engine 1 download paths and hashes; relative paths under
  `<G9_HOME>/files/`, written atomically); waits to 2 h, evaluate to 4 h. (3.11) `#finishFiles` also
  recovers a partial download (`partial.js`); an error of a call relayed to an extension of another
  version names the skew and the call's arguments newer than it (`skew.js ARGUMENTS_SINCE`), the first
  success per connection and version carries a `notice`.
- **`capture-health.js`** (3.11) — per-engine capture health: `unhealthy` after stuck captures on 2
  tabs within 30 min or a failed self-check (`EngineManager.probeCapture`: a throw-away browser
  context, headless only, ~1.3 s); while unhealthy a screenshot self-checks first and fails fast with
  `capture_broken`, naming a fresh engine as the way out; a good capture clears it. No auto-recovery.
- **`handoff.js`** — cookie conversion (Chrome → CDP shapes; expired skipped), the one-shot storage
  seed script (world `g9`, top frame of that origin only), `NOT_TRANSFERRED` (in-memory state,
  IndexedDB, service workers). The result's `storageCheck` counts what actually holds after load.
- **`storage.js`** — `chrome.storage` semantics exactly (file-backed `local` written atomically and
  coalesced; in-memory `session`) and `FileBlobs`.
- **`evidence.js`** — `runs/<runId>/` (`engine.json`, `frames/`, `frames.jsonl`, `pointer.jsonl`,
  `downloads.jsonl`, `result.json`), caps from `settings.evidence` (counted, not written, beyond them),
  and `fileInfo` (size, sha256, magic bytes, sniffed mime) for downloads. `prune()` keeps the newest
  `keepRuns` run folders and never touches an active one; its passes run one at a time through a
  chain, and the delete retries Windows' EPERM/EBUSY (2.0.2).
- **`scheduler.js`** — entries in `settings.schedule` (daily or every N minutes); a due entry runs the
  runner as a child with the daemon's own `process.execPath` (under the desktop: G9BrowserAgent.exe as Node);
  accepts the runner's and the desktop's entry shapes. Enabled entries hold off idle exit.
- **`settings.js`** — `G9_HOME/settings.json`: port, defaultBrowser, headless, humanize, stealth,
  maxParallel (8), evidence caps, idleExitMinutes (60), updateUrl (`https://`, or `http://` only on
  localhost/127.0.0.1/::1; `file://` refused),
  updateChannel (stable|beta), schedule; (3.11) controlExtensions (`[]`; 32-letter ids or `"*"`,
  `security.md` §5). Unknown keys kept; bad values refused by name.
- **`paths.js`, `project.js`, `flows.js`, `extension-update.js`** — the home rule; the project adapter
  (`g9.project.json`, `workspaceDomains` ignored in v2); the FlowSpec library on disk; the desktop's
  extension updater (copy to `extension.new`, swap, `{type:'reload'}` when no relayed call is in
  flight — the folder path, and so the unpacked extension id, never changes).

## 6.7 `mcp/`, `lib/`, `bridge/`

- **`mcp/shim.mjs`** — the stdio front end: a `DaemonLink` and `createMcpServer(link)` on stdin/stdout.
  stdout is MCP only; diagnostics go to stderr. It connects to the daemon after the client's
  `initialize` (or 2 s after start, whichever comes first), so the daemon learns the client's name at
  hello; connecting at start registered agents as "mcp-agent" in a race (3.1.0).
- **`mcp/link.mjs`** (3.2, moved out of the shim) — `DaemonLink({ name, cwd, project })` connects to
  `ws://127.0.0.1:${G9_PORT||8765}/g9`; on `ECONNREFUSED` spawns `daemon/g9d.mjs` detached and hidden
  and retries for 8 s; a non-g9d `/health` (a v1 bridge) makes every tool fail naming its pid and the
  fix while MCP itself keeps working; a dropped daemon fails the calls in flight and the next call
  reconnects. How it starts the daemon (node, the app in Node mode, or an AppImage through the
  bootstrap) is `lib/runtime.mjs`. `close(reason)`: the daemon logs the reason beside "agent
  disconnected".
- **`mcp/server.mjs`** (3.2) — `createMcpServer(link, { transport })`: the 15 tools, resources
  `g9://guide` and `g9://status`, `browser_status` adding `shim: { version, pid, transport }`, and
  `initialize` naming the link after `clientInfo.name`. Shared by both front ends.
- **`mcp/http.mjs`** (3.2) — MCP Streamable HTTP (POST and DELETE on `/mcp` or any path ending in
  `/mcp`; GET 405; `/healthz` says only "ok"). Each `initialize` opens a session with a `DaemonLink` of
  its own: one agent per session, with its own tabs, ownership and queue; DELETE, 30 idle minutes
  (`G9_MCP_IDLE_MINUTES`) or eviction at the 32-session limit (least recently used idle one) ends it.
  Security rules in `security.md` §5. `G9_MCP_HTTP_HOST` (127.0.0.1), `G9_MCP_HTTP_PORT` (8931), `G9_MCP_TOKEN` or
  `G9_MCP_TOKEN_FILE`, `G9_MCP_AGENT_CWD` (whose `g9.project.json` the sessions get). (3.4) Each
  session's agent carries an identity (`X-G9-Agent`, else clientInfo.name; `G9_MCP_AGENT_IDENTITY`
  name|header|off), and a new session ends the idle older ones of the same identity (`constraints-control.md` §4.10).
- **`mcp/mcp.js`** — hand-written MCP (`initialize`, `ping`, `tools/*`, `resources/*`; protocol
  versions 2025-06-18, 2025-03-26, 2024-11-05); tool failures are `isError:true` results, never
  JSON-RPC errors; `dataBase64` results become image blocks; remembers `clientInfo.name`. (3.2)
  `handle(msg)` answers one message and returns the response (or null for a notification), so the
  HTTP transport uses the same routing as stdio. (3.4) Compact results by default (`G9_MCP_COMPACT=0`
  restores indented JSON): no indentation, and a long `tree`/`text` as a `tree:`-headed plain-text block
  after the JSON; `resultFromContent` puts it back for G9's own clients (the runner, the harnesses).
- **`docker/`** (3.2) — see docker/README.md. Base: LinuxServer.io's Chromium on
  Selkies (Debian 13, s6-overlay, user `abc`, home `/config`), pinned by digest. Adds Node 22,
  `google-chrome-stable` (Engine 2's browser), Noto, emoji and Vazirmatn fonts, `/opt/g9` (package.json,
  lib, daemon, engine, mcp, runner, extension: no tests, desktop app or docs), `svc-g9d` (the daemon as
  `abc`, loopback), `svc-g9mcp` (the endpoint on 8931; `sleep infinity` without a token), the desktop's
  Chromium started with `--load-extension=/opt/g9/extension --silent-debugger-extension-api` (Chromium
  still takes the flag; branded Chrome dropped it in 137), and a health check (desktop, daemon
  `/health`, endpoint `/healthz`). (3.2) The switches live in `/usr/local/bin/g9-chromium`; the
  autostart only calls it.
  - `init-g9-desktop` (oneshot, after `init-selkies-config`, before `svc-de`) copies the autostart
    from the image on every start.
  - `svc-g9-quit` (longrun) closes Chromium with SIGTERM from its `run` script's TERM trap. Its
    dependencies make it stop before `svc-de`, `svc-dbus` and `svc-pulseaudio`, and the watchdog
    depends on it.
  - `RESTART_APP=true` lets LinuxServer's watchdog start a closed browser again.
  - `g9-chromium` clears `Default/Service Worker` when `/opt/g9/extension.build` (a hash of the
    extension files) differs from `/config/g9/.extension-build`, and marks a killed profile as
    exited cleanly.
  - `/opt/g9/extension/deployment.json` `{"welcome":false}` is read by `sw.js` `readDeployment()`.
- **`mcp/tools.js`** — the 15 schemas and `INSTRUCTIONS` (loaded into the agent's context by
  `initialize`). Every sentence must describe behaviour that exists (EXT-17).
- **`lib/version.mjs`** — the one version, read from `package.json`; `setup/unit/version.test.mjs`
  fails when the manifest or `desktop/package.json` disagree. **`lib/ws-client.mjs`** — the shim's
  WebSocket (not Node's global one: under `ELECTRON_RUN_AS_NODE` the Node is Electron's, and a native
  client must send no Origin). **`lib/ws-codec.mjs`** — the shared frame codec, 64 MiB cap.
  **`lib/runtime.mjs`** (3.1.0) — how a G9BrowserAgent script is started by whatever runs G9BrowserAgent: plain `node`, the
  packaged app with `ELECTRON_RUN_AS_NODE=1`, or a Linux AppImage. An AppImage runs from a mount that
  vanishes when it exits, so nothing may name a path inside it: the command is
  `<$APPIMAGE> <G9_HOME>/bin/g9-run.mjs <script> --no-sandbox`, the bootstrap (`BOOTSTRAP_SOURCE`,
  written by `ensureBootstrap`) resolves the script in the current mount and drops `--no-sandbox`,
  which the AppImage's AppRun injects on systems without unprivileged user namespaces and Node
  rejects ("bad option", exit 9). Also `installId` (the install a daemon or app belongs to: the
  AppImage file, else the resource root) and `cleanChildEnv` (a launched browser gets no
  `ELECTRON_RUN_AS_NODE` and none of the AppImage's own variables).
- **`bridge/src/server.js`** — prints a note to stderr and imports `mcp/shim.mjs`, so MCP configs
  written by v1's `install.ps1` keep working (self-test section 14).

## 6.8 `runner/`

`g9.mjs`: `list`, `run <flowId|suite:<name>|tag:<name>|all>`, `calibrate`, `approve`, `spec`, `ab`,
`harvest` (a device platform: drains the app's passive flow recorder into
`<flowsDir>/<flowsFolder>/candidates/*.candidate.json` — raw material, never loaded as flows).
Default `--engine launched` (headless, own profile, flows imported from the repository's FlowSpec
library into the launched store); `--engine extension` runs on the person's browser's current tab.
`--browser`, `--headed/--headless`, `--profile`, `--humanize`, `--humanize-seed`, `--stealth`,
`--keep-engine`, `--port`, plus v1's run options (`--env`, `--data`, `--report`, `--timing`,
`--signature`, `--pin`, `--strict-pin`, `--seed`, `--no-compare`, `--project`, `--platform <device>`,
`--fail-on`). `--env` is real (3.3.0): it re-points flow URLs at the chosen environment's
baseUrl, resolves `{{baseUrl}}`, and selects that environment's known world; `--data` (then
`G9_SECRET_<NAME>`) resolves `{{secret:…}}` parameters, and a flow whose required secret or
`requires` preflight is unmet is SKIPPED, aged in `<reportDir>/skips.json`, and warned about after
14 days. Suites honour `order: "risk-desc"` and `stopOn: "failure"` (the rest become NOT_RUN).
Exit codes: 0 pass (warnings allowed; skips never redden), 1 product failure, 2 automation failure,
3 confirmed surprise, 4 could not run, 5 a runner-internal ERROR — precedence 1 > 2 > 5 > 3 > 0.
`report.mjs` writes `run.json`, `junit.xml`, `report.html`, `qa-automation-status.json` (plus
`skips.json`); the report records every humanize seed and the run's provenance (git commit/branch
of the project repo, the app build). `mcp-client.mjs` spawns the shim.
