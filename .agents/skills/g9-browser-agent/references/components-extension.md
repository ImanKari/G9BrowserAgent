# Components: the extension (Engine 1) and the humanize library

## Contents
- 6. Component reference
- 6.1 Extension — host and seam
- 6.2 Extension — shared libraries
- 6.3 Extension — tools
- 6.4 `extension/humanize/` — the pure library

## 6. Component reference

Signatures are in ARCHITECTURE_V2 §3–§11; this section says what each module is for and what must
not be broken.

## 6.1 Extension — host and seam

- **`extension/sw.js` — Engine 1's host.** Lifecycle (install/update, the welcome tab once per
  version, heartbeat, auto-attach), the transport to g9d (`call` → `runTool`, halts, `reload` when
  idle, `watch` streams frames and pointer samples), and the panel commands (ARCHITECTURE_V2 §13). It
  reads `dev-daemon.json` (or v1's `dev-bridge.json`) before the first connect — the isolated live
  test's private daemon address. No tool logic lives here any more.
- **`lib/platform.js`, `platform-extension.js`, `platform-cdp.js` — the seam (`constraints-control.md` §4.6).** The extension
  side is thin wrappers over `chrome.*`; its `settings` cache the panel's Input level synchronously
  (D-b semantics, `constraints-control.md` §4.8). `platform-cdp` supports several launched browsers at once: tab handles from
  the daemon, page sessions from browser-level flat auto-attach, the child → tab map updated
  synchronously before any listener runs, held targets (`constraints-control.md` §4.11), `ensureFront`, real window state via
  `Browser.getWindowForTarget`, cookies over `Storage.*` per browser context, downloads over the
  BROWSER session (`Browser.setDownloadBehavior allowAndName`, attribution by frame id; a popup's
  download is attributed to its watched opener with `viaTabId`), and `platform.image` decoded inside a
  hidden utility page of the launched browser (Node has no image decoder and v2 has no dependencies).
- **`lib/cdp.js` — the choke point.** `send()` with the halt check, attach check, per-command
  timeouts (`timeoutFor`; slow commands such as `Page.captureScreenshot` 45 s), named timeout errors
  (a navigation timeout names the server, not "stuck"), the auto-enable set per stealth level, and
  `sendOnLiveSession` for per-frame acks. v1's functions kept their signatures; v2 added exports
  (`timeoutFor`, `COMMAND_TIMEOUT_MS`, `SLOW_COMMANDS`, `NAVIGATION_COMMANDS`, `timeoutMessage`, `asPerson`,
  `attachHeld`, `forgetTab`, `applyStealthLevel`, `runtimeEnabledTabs`), and `sendOnLiveSession` takes a
  `sessionId` (ARCHITECTURE_V2 §4.1b). (3.4) Every step before a command is bounded — the debugger
  attach 10 s, each domain enable 5 s (sent together; one that does not answer is enabled later, when a
  tool needs it), `Target.setAutoAttach` 5 s, the state write 5 s — and one attach per tab runs at a
  time. `CSS` left the attach set (`inspect styles` enables it). `pendingCommands`, `recoverTab`
  (the watchdog, `constraints-control.md` §4.10), `keepAwake` (focus emulation + `Page.setWebLifecycleState active`, applied
  again after any re-attach), `evaluate(…, { timeoutMs })`, `evaluateUserExpression` (the one named
  main-world helper for an agent's or a flow's own expression). `platform-extension` honours
  `timeoutMs` on attach, detach and sendCommand (it used to ignore it).
- **`lib/state.js`** — state over `platform.storage` (no modes: `currentTabId`, `attachedTabs`,
  `sessions`, `inputMode`, `autoAttach`, `dialogs`, daemon link state, activity), `serialize()`,
  `migrateLegacySettings()` (removes v1 `settings.mode` once), `getAbout/setAbout`.
- **`lib/store.js`** — recordings and issues in `storage.local`, attachment bytes and video frames in
  `platform.blobs` (extension: IndexedDB `g9-attachments` v2, unchanged schema; daemon:
  `G9_HOME/store/blobs`). Writes go through `serialize()`.
- **`lib/transport.js`** (extension only) — one daemon, one port, path `/g9`; `/health` preflight so a
  still-running v1 bridge is never displaced; "connected" means welcomed; stale-socket guard; a refusal
  (`welcome.problem`, 4001) stops retrying until a person presses Reconnect; `instanceId`/`loadId`/tabs
  in the hello (D-c); handoff requests default to 185 s.

## 6.2 Extension — shared libraries

- **`lib/world.js`** — the isolated world `g9` (`constraints-control.md` §4.7): `contextFor`, `inWorld`, `callInWorld`,
  `verifiedContextFor` (an id proven by the guard, for `Runtime.addBinding` by id), `callOnObject`.
- **`lib/humanize.js`** — the dispatcher (`constraints-input.md` §4.3, `constraints-control.md` §4.9): `perform()`, `levelFor()` (D-b), per-tab seeds,
  calibrated profile storage, the hidden-page checks and messages (`HIDDEN_REMEDY`), `MOUSE_PRESSURE`.
- **`lib/pointer.js`** — the pointer position per tab (persisted) and the cursor track (10 000
  samples/tab ring, in memory), in top-level CSS pixels on the `Date.now` clock that frames use.
- **`lib/screencast.js`** — one `Page.startScreencast` per tab shared by consumers (`video:<issueId>`,
  `watch`): the most demanding parameters win; frames are acked before fan-out, except for
  `backpressure:true` consumers (the issue video: ack only after the frame is written, 5 s cap). An
  orphan stream after a worker restart is acked and stopped.
- **`lib/refs.js`, `lib/frames.js`** — refs (`constraints-input.md` §4.2) and cross-origin child sessions: flat auto-attach
  repeated on each child so nested frames are reachable; `browser_inspect frames` includes
  out-of-process frames (a round-2 fix).
- **`lib/locators.js`, `lib/signature.js`, `lib/flowspec.js`, `lib/visual.js`** — recorder identity,
  regression memory and FlowSpec (`recorder.md` §8b, `regression-memory.md` §8c); `visual.js` decodes through `platform.image`.

## 6.3 Extension — tools

- **`tools/index.js` — the shared runtime.** The `TOOLS` table and `runTool`: halted → resolve →
  dialog (scoped to the call's own tab) → run → activity log; `isReadOnly` (stricter for
  `console clear`, `network clear`, `diagnose performance reload`); `status({tabId})` reports THAT tab
  (F4); the delivery tag on input errors (`constraints-input.md` §4.3a). The extension and the daemon both call it: an agent
  must never get a different result from the same call on another engine.
- **`tools/events.js`** — the CDP event fan-out moved out of `sw.js`: console/network ingestion,
  recorder bindings, dialogs, screencast frames, world invalidation, per-tab cleanup. Every handler
  reports its own failure and never throws into the event source.
- **`tools/tabs.js`** — target resolution without modes, `listTabs` (full titles/URLs, keyed by
  `tabId`), attach, sessions, `waitForTab`, `popout` (Engine 1: `chrome.windows.create({tabId})`, the
  renderer is kept; waits until the tab lists with its title, then reports `visible` from the page's
  `visibilityState` about 600 ms later. Two callers, two rules since 2.0.3: the side panel's button
  passes `focus:true` and its window comes up in front; an agent's is created unfocused and focus goes
  back to the person's window only if the browser moved it. Default geometry: `popoutGeometry()`),
  `handoffExport` (daemon-only), `realWindowState`.
- **`tools/interact.js`** — click/double/right/hover/type/key/scroll/drag/select/upload at three
  levels, the witness and delivery states, obstruction checks, hidden-page refusal, wheel-based reach.
- **`tools/snapshot.js`** — accessibility tree, pruned (interactive roles always kept, unnamed
  structure dropped, 900 emitted lines); `a11y+text` extracts text in G9BrowserAgent's world; a tree with only
  its root while the body has elements is asked for again (a CfT flake mitigation). Every regex escape
  in injected code is doubled (self-test section 17). (3.4) `scope` (a ref, or a CSS selector — the
  element's AX node, else the topmost AX nodes inside it), `roles`/`name` (regex) filters and
  `interactiveOnly` (flat lines; every filtered match with a DOM node gets a ref), `diff:true` (against
  the caller's previous diff:true snapshot of the page with the same options, kept in `snapdiff:<tab>`
  for 8 callers, cleared on navigation: `+` added, `~` changed with what it was, `-` removed), and
  `find()` behind `browser_inspect what:"find"`.
- **`tools/navigate.js`** — goto/reload/back/forward/wait with real conditions; at human/stealth a
  post-load human idle (600–1500 ms, `humanIdleMs`). `timeoutMs` is the whole goto's deadline and
  `Page.navigate` gets it (at least 20 s): v2.0 cut `Page.navigate` at a fixed 20 s and called a slow
  server "stuck" (round-3 fix; measured: a 25 s time-to-first-byte now returns after 26 s). (3.4)
  `wait` also takes `predicate` (a main-world expression, polled until truthy; the final value comes
  back) and `ref`+`state` (visible/hidden/enabled/disabled/checked/unchecked/gone/present, in G9's
  world), up to 2 h, polling every 250 ms, then 1 s after 10 s, 2 s after 5 min; a cancelled call stops
  the wait at its next look. (3.11) `waitFor` routes `anyOf`/`failText`/`quietMs`/`settled`/`navigated`
  to `waitAny`: conditions validated first (`buildConditions`, ≤ 12, one kind each, `bad_argument`), every
  DOM condition read in ONE isolated-world look (`lookExpression`; per-wait state in
  `window.__g9Waits[id]`), the network buffer once per look, predicates bounded to 5 s and not started past
  the deadline; `settled` = a region's text changed then held `stableMs` (3 s) with no busy indicator
  (`BUSY_SOURCE`), hashed page-side, returning only the text and images it GAINED. A timed-out or stalled
  wait appends `describePage` (bounded 3 s reads); a predicate's selectors matching nothing at the END
  come back as `warnings`. Guide topic `waiting`.
- **`tools/capture.js`** — screenshots; at human/stealth an element is brought in with the wheel and
  clipped inside the viewport (no `captureBeyondViewport` resize, no `scrollIntoView`); full page
  refused at stealth when taller than the viewport, taken with a `pageSaw` note at human; results carry
  `pointer`; a capture over 10 s gets a cause (hidden, background, behind another tab, minimized).
  (3.11) A frame that never arrives on a visible, front page: code `capture_stuck` with the page's
  measured rAF rate; the daemon counts them per engine (`daemon/capture-health.js`).
- **`tools/observe.js`** — console/network ring buffers (500 console entries, 400 requests, 512 KB per
  text body, 8 MB of bodies per HAR, 4 000 characters per console entry at write time), cleared before
  every navigation; on quota rejection the buffer keeps its newest quarter and says so. At stealth
  `read` reports that page console capture is unavailable.
- **`tools/inspect.js`** — dom/styles/box/storage/cookies/frames; any domain's cookies, full values
  (a 929-character JWT comes back whole — v2.0 cut values to 77 characters, a round-2 fix).
- **`tools/downloads.js`** — Engine 1 via `chrome.downloads` (attribution `exact`/`probable`/`unknown`,
  file facts = the browser's record, no hash); Engine 2 via the browser session with file facts from
  disk (size, sha256, magic bytes, sniffed type, `source:'disk'`). `verified:false` with the reason
  when nothing could be checked; `watch_downloads` starts a fresh list. (3.4) For Engine 1 the daemon
  reads the file at the browser's final path and adds `path`, `sha256` and `file` (`source:'disk
  (daemon)'`) when it can. (3.11) Unfinished downloads are described from the browser's live record
  (`downloads.status`: state, bytes, `noBytesForMs`, `stuck {cause, hint}`); `recoverPartial` hands a
  complete-but-unfinalised `.crdownload` to the daemon (`daemon/partial.js`: verified copy, never
  overwrites, never another file's partial); `removePartial` deletes it only after that copy.
- **`tools/jobs.js`** (3.4) — `evaluate job:true`: the job lives in the PAGE (`window.__g9jobs[id]`:
  state, progress, bounded value), so it survives its caller, a new MCP session and a worker restart,
  not a navigation (`state:"lost"`). `__g9job.progress(fraction, note)`, `__g9job.signal` (aborted by
  `job_cancel`). Status values ≤ 256 KiB of JSON, 20 finished jobs per page; visible to the page (not
  for stealth runs).
- **`tools/fetch.js`** (3.4) — `network fetch` from G9's isolated world (universal access: the
  browser's cookies for the URL, no CORS refusal for the read), ≤ 40 MiB; the bytes go to the daemon
  (router `#finishFiles`), which hashes them and writes `savePath` or bounds the body. (3.11) Also by
  element (`ref`/`selector`, one match): media src, href, a canvas as PNG, an svg, a CSS
  background-image; data: decoded locally, blob: read in the element frame's isolated world (no
  main-world fallback for element sources or at stealth); a revoked blob image returns its pixels.
- **`tools/batch.js`** (3.4) — `recording batch`: up to 200 steps validated before any runs, run in
  the engine (navigate, input by ref or role+name with `nth`, wait, evaluate, extract, `saveAs` →
  `{{name}}`), a compact line per step, stop at the first failure with an excerpt (the same-role
  elements when a role+name matched nothing, else the step's area or the page's controls).
- **`tools/record.js`** — the recorder in world `g9` (script by `worldName`, binding by name and by
  context id), raw input samples for calibration (`input-samples.json`: key classes and timing, never
  text; nothing from password fields), a second start on a recording tab refused, `calibrateFromRecording`.
- **`tools/replay.js`, `tools/qa.js`, `tools/netpin.js`, `tools/netrules.js`, `tools/issues.js`,
  `tools/diagnose.js`, `tools/emulate.js`** — as in `recorder.md` §8b/`regression-memory.md` §8c and v1, moved onto the seam. Replay passes
  `humanize`/`seed` and waits (500 ms quiet, 2 s cap) for late evidence after the last step
  (`settledAfterLastStep`); `awaitQuiet` starts the quiet window only once a poll has seen no request
  in flight (2.0.2). Issue video is a screencast consumer and stores `pointer-track.json`
  (`g9-pointer/1`). `diagnose health` caps findings per severity (30/20/10); `performance` returns
  aggregates only.
- **(3.14) `tools/capture.js printPdf`** — `format:"pdf"`: `Page.printToPDF` streamed after `document.fonts.ready`; `pdfParams`
  maps the options to inches; the daemon adds sha256 and decides inline / savePath / files/pdf/.
- **(3.13) `tools/netrecord.js`** — the whole-page recording (`record_start`/`record_stop`): in memory, never session
  storage; bodies read at `Network.loadingFinished` on the session they came from; bounded per body, in total and in
  entries, with `leftOut` counted; redirect hops are entries. **`tools/netcontrol.js`** — child sessions (frames,
  workers, adopted service workers) get the tab's `Fetch.enable` patterns and, while recording, `Network.enable`,
  synchronously from `Target.attachedToTarget` (held on Engine 2, racy on Engine 1); the private-address guard.
  `netpin.refreshFetch` is the ONE place that decides Fetch for pin + rules + guard; the pin's index is in memory.

## 6.4 `extension/humanize/` — the pure library

`prng.js` (mulberry32 + normal/log-normal), `profiles.js` (built-in `off`/`human`/`stealth`),
`profile.js` (resolve/validate; `off` is the only direct level), `plan.js` (pointer start, target point
sampling, `sequence`, `planGap`), `mouse.js` (Bézier path, Fitts duration, minimum-jerk, overshoot and
correction, jittered sampling, tremor, clicks, drags), `wheel.js` (100 px notches in bursts, drift,
optional overshoot), `keys.js` (US QWERTY key definitions, shifted characters, chords, `location`,
typos from an adjacency table), `calibrate.js` (`fitProfile` from v1 raw events or the v2 recorder's
samples), `index.js` (re-exports). Planners throw a `RangeError` for an off-screen target ("scroll it
into view first"). Model limits are in `gaps.md` §8.
