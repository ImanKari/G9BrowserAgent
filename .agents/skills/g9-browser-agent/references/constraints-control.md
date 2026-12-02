# Constraints: control, the seam, isolated worlds, stealth, humanize, the daemon, new targets

The second half of the constraints (the first: `constraints-input.md`).

## Contents
- 4.5 The person must stay in charge: Stop, activity, ownership
- 4.6 The platform seam (rule R2)
- 4.7 Isolated worlds only (rule R4)
- 4.8 Stealth levels, and the Runtime rule
- 4.9 Humanize is pure and deterministic
- 4.10 One daemon; handles and ownership are the daemon's
- 4.11 Engine 2 holds every new target until it is prepared

## 4.5 The person must stay in charge: Stop, activity, ownership

v2 removed the modes that v1 treated as a safety boundary (D6). What remains is operational, and it
must work everywhere a capability can be reached:

1. **Stop is checked at every layer that can act.** Global halt (the panel's Stop, reported by the
   extension; or the desktop's Stop) and per-agent halts live in the daemon registry. The daemon
   refuses every tool except `browser_status` while halted (including tools it answers itself, such as
   `browser_engine`); a call waiting in a tab queue is checked again at its turn; the halt is mirrored
   into the extension (`{type:'halt'}`) and into launched engines, so in-flight Engine 2 work stops at
   its next CDP command. Inside each engine `runTool` checks it at the router (tab management is not
   CDP) **and** `cdp.send()` checks it; the dispatcher checks it between steps, so humanized typing
   stops mid-word (measured: 37–94 ms after Stop, live round 3).
2. **Only a person resumes.** Admin ops (`resume`, `resumeAgent`) are UI-only; an agent gets "Admin
   operations are for the G9BrowserAgent desktop app" — and since 2026-09-22 the `ui` role itself is only accepted
   from a NATIVE connection (no Origin header), so a browser extension cannot say hello as the
   desktop and rewrite the settings the desktop's updater reads. A Stop pressed while the extension
   was disconnected is re-asserted after the welcome; the extension now also tries to connect at once
   when the Stop could not be sent (instead of waiting out a backoff of up to 60 s), and the panel
   says "Stopped in this browser. The G9BrowserAgent daemon is not connected; it will be told when it connects"
   rather than "Agents stopped".
   Stop blocks AGENTS, not the person: the side panel's own Stop-and-save, issue screenshot and tab
   video keep working while Stop is on (`lib/cdp.js asPerson` — reads, captures and clean-up on that
   tab only, never input and never a navigation), and the panel shows the recording that is still
   running instead of calling the tab "another tab".
3. **Activity is logged once per call.** Every call is recorded (tool, tab, ok, detail, duration,
   caller); the daemon reports agent calls itself and drops the engines' `relayed:true` echoes, so the
   desktop and the panel show each call once and the side panel's own actions still appear (F7).
4. **Ownership.** A tab another connected agent owns is refused to your mutating calls with the owner's
   name; `claim force:true` takes it over and is logged as `takeover`. `browser_engine stop` refuses an
   extension engine (G9BrowserAgent never closes the person's browser) and a launched engine where another agent
   owns a tab or that another client holds with `acquire`, unless `force`.

Stop acts at guards and step boundaries; it cannot undo side effects. After Stop, G9BrowserAgent still ends and
releases its own witness listener: `interact.js cleanupSend` sends that clean-up on the live session,
bounded at 2 s, because taking G9BrowserAgent's listener away is not acting on the page; only if that fails does
it stay armed until its 10-minute safety net (`gaps.md` §8). The general rule from v1
still applies: a check that lives at one layer only has a way around it.

## 4.6 The platform seam (rule R2)

Nothing under `extension/tools/`, `extension/humanize/` or the shared parts of `extension/lib/` may
reference `chrome.`, `browser.`, `globalThis.chrome`, `indexedDB`, `OffscreenCanvas`,
`createImageBitmap`, `FileReader`, or import `node:` modules. Everything platform-specific goes through
`extension/lib/platform.js`, which statically imports BOTH implementations and exports one:
`platform-extension.js` (chrome.*, IndexedDB, OffscreenCanvas) when `chrome.debugger` exists, else
`platform-cdp.js`. Allowed exceptions: `platform-extension.js`, `sw.js`, `lib/transport.js`,
`panel/**`. No top-level `await` anywhere under `extension/` (service workers forbid it), and
`platform-extension.js` must evaluate cleanly where `chrome` does not exist (the daemon imports it).
Page-side code inside strings passed to `evaluate`/`callOnNode`/`inWorld` is not a violation.
`setup/unit/seam.test.mjs` enforces the rule with a tokenizer-based source scan plus a Node smoke
test; extending `platform.*` means changing both implementations and ARCHITECTURE_V2 §3.

## 4.7 Isolated worlds only (rule R4)

Everything G9BrowserAgent evaluates for itself — the witness, the recorder and its binding, the locator engine,
snapshot text extraction, `qa.js` reads, replay's element resolution, the navigation idle watcher,
handoff storage reads, emulation reads — runs in the isolated world `g9` (`lib/world.js`), never in
the page's main world. v1 left `__g9loc`, `__g9target`, `__g9rec` and the recorder binding on
`window`, where any MutationObserver or bot detector could see them. Context ids restart per renderer
process, so a cached id can point at a different context (even the main world) after a cross-process
navigation: every evaluation carries a guard (`__g9world` token) instead of trusting the cache, with
one transparent retry. `browser_console action:"evaluate"` is the one deliberate main-world call — the
agent is asking about the page's own JavaScript. Measured after the whole live suites: no `__g9*` or
binding names in the main world (Engine 1: 1233 own-property names unchanged after recording + replay;
Engine 2: 0 names beyond a pristine window). The cursor is never drawn in the page either (D9). Two more
agent-asked reads use the page's world: a wait `predicate`, and (3.5) a blob: URL fetch G9's world could not read —
(3.11) never at stealth and never for an element's source, read in its own frame's isolated world (measured to work).

## 4.8 Stealth levels, and the Runtime rule

A stealth level (`off` / `human` / `stealth`) is set per launched engine or browser context (D10); in
the extension it is the panel's Input setting. `docs/STEALTH.md` is the owner's guide.

- **Runtime is never enabled at `stealth`** (`cdp.js AUTO_ENABLE`, `engine/stealth.js
  autoEnableDomains`), in page sessions and in child sessions. Enabling it makes the renderer serialise
  console arguments, which a page can observe (a getter on a logged `Error` is read twice with Runtime
  enabled — the probe the stealth self-test uses). Costs, stated in results: no page console capture
  (`browser_console` says so; `Log` still gives browser-side entries), evaluation only through
  isolated worlds, the recorder's binding added by context id.
- **Decision D-a: the `AutomationControlled` switch at stealth only.** `launchArgsFor('stealth')`
  = `['--disable-blink-features=AutomationControlled']`; `launchBrowser` refuses it in `extraArgs` at
  `off`/`human` (those levels make no claim about the environment and say "navigator.webdriver is
  true" in `launchWarnings`), and refuses `--enable-automation` always. Measured: webdriver `false` in
  40/40 stealth runs (a native getter, not an own property) and `true` in 14/14 human controls (live
  round 3).
- **Environment at stealth** (Engine 2): headless screen with a work area; a warm persona profile
  whose languages follow its locale; timezone/locale overrides applied to held targets before their
  first script, including cross-site iframes and popups (§4.11); Widevine kept (no
  `--disable-component-update`); a signed-in profile refused; a context locale in another language than
  the profile refused; screenshots that would resize the viewport refused (a full page taller than the
  viewport; elements are brought in with the wheel and clipped inside the viewport).
- **Decision D-b: the stricter level wins.** The effective input level is the stricter of the
  call's `humanize` (else the tab's default) and `platform.settings.stealthFor(tabId)`, order off <
  human < stealth. In the extension `stealthFor` is `'stealth'` only when the panel says Stealth, else
  `'off'` — so **only Stealth is a floor**: with the panel at Human or Direct an agent's
  `humanize:"off"` gets direct input; with the panel at Stealth every action gets stealth input.
  Results carry `humanize {level, profile, seed, raisedFrom?, stealthLevel?}` when a level was raised.
- Consistency beats spoofing: G9BrowserAgent never overrides the UA, Client Hints, platform, plugins or WebGL.
  What stays detectable (the HeadlessChrome UA, the Engine 1 infobar, …) is in `gaps.md` §8.

## 4.9 Humanize is pure and deterministic

`extension/humanize/` decides WHAT a hand would do and WHEN, as a timed list of steps, from a seed:
no I/O, no timers, no globals, no platform (R2 applies). `createRng` is mulberry32; every planner takes
the RNG first. Every humanized result carries its `seed`; passing it back (`seed`, the runner's
`--humanize-seed`) reproduces the identical plan FROM THE SAME POINTER POSITION and viewport — a
plan's first step starts where the last action left the pointer on that tab, so a replay homes the
pointer to a seed-derived point before step 1 and reports it as `pointerStart` (2026-09-22), and
replay records `humanizeSeed`. Only
`extension/lib/humanize.js` turns plans into `Input.dispatch*`, adding the three things a pure library
cannot have: time (`performance.now()` against the plan's absolute `at`), Stop between steps, and the
pointer track. So delivered timing is the plan plus transport latency, bounded by the 80 % rule
(`constraints-input.md` §4.3). Profile values live in `extension/humanize/profiles.js` (`off`, `human`, `stealth`), not in
code paths; calibrated profiles are stored under `humanize:profile:<name>`. `setup/unit/humanize.test.mjs`
checks determinism per seed, every distribution's bounds over 2000 random plans, no teleports, ≤ 1 px
press/release drift and no typos in password fields.

## 4.10 One daemon; handles and ownership are the daemon's

- **Handles.** Tab ids an agent sees are daemon-wide integers. Engine 2 tabs are born with one
  (`platform-cdp` `allocTabId` → registry). Engine 1 tabs are Chrome tab ids mapped `(engineId,
  chromeTabId) ↔ handle`; the router rewrites every numeric `tabId`, `openerTabId` and `tabIds[]`, at
  any depth, both ways (never inside data keys such as `value`, `har`, `spec`, `variables`). A handle of
  another engine is refused before anything is sent.
- **Resolution.** `args.tabId` → `args.session` → the caller's current tab → the default engine's
  current tab. Every agent has its own current tab (set by open, attach, focus, handoff, session). A
  default is never a tab another connected agent owns. Inside an engine, `tools/tabs.js resolveTarget`
  follows ARCHITECTURE_V2 §4.1 and refuses rather than guesses.
- **Ownership and queues.** First mutating call claims; reads (`isReadOnly`) are never refused and
  never queued — and `browser_screenshot` is a read only for `area:"viewport"`: an element or
  full-page capture scrolls or resizes the page, so it claims the tab and queues like any action
  (2026-09-22). Mutating calls on one tab run one at a time in arrival order (`browser_dialog` is
  exempt, it is how a queue stuck behind a dialog is freed); a disconnect releases claims; a dialog
  fails every pending call on its tab at once, scoped to that tab. At a queued call's turn — and at
  the moment it gets its maxParallel slot — liveness, the halt and ownership are checked again, so a
  call queued behind a long one never runs for an agent that left or on a tab that changed hands.
- **Parallelism.** `settings.maxParallel` (default 8) limits concurrent MUTATING Engine 2 calls; waits
  (`navigate wait`, `wait_download`, `tabs wait`) hold no slot (a waiting agent used to block others:
  7.6 s for a 67 ms click, live round 2).
- **Identity across reconnects (D-c)**, as in `constraints-input.md` §4.1. A hello that races the old socket supersedes it;
  an extension closed as "superseded" does not reconnect by itself (two browsers sharing a copied
  profile would otherwise displace each other in turn).
- **(3.4) Agent identity across connections.** A stateless MCP client (a panel gate) may open a new
  MCP session — a new agent-N — per request; its tabs stayed with the previous agent-N, refused as
  "owned by agent-N" for 30 idle minutes. An agent hello may carry `client.identity`
  (`mcp/http.mjs`: the X-G9-Agent header, else the MCP client's name; the stdio shim: `G9_AGENT_ID`
  only, since two editors may share a client name): the new connection takes over the older
  connection's claims, leases and current tab, or, when that one is gone, what it owned and nobody
  claimed since (`registry.adoptIdentity`, remembered 10 min; a departed owner never blocks anyone).
  The HTTP endpoint ends the idle older sessions of that identity at once. Session names were already
  the daemon's, not an agent's; the field report ("No session named n-bs" right after `open
  session:"n-bs"`) was `open` reading only `name`.
- **(3.5) The call log** (`daemon/calls.js`). Every call except `browser_status` gets an id and its
  outcome is kept an hour: `opId` (an idempotency key per identity — never acted on twice; an unknown
  outcome refuses a resend), `replyWithinMs` (answer `pending` and go on), `browser_status callId` /
  `calls:true`, and late outcomes of calls the daemon gave up on (relayed: the relay id is kept in
  `lateRelays`; launched: the abandoned promise reports). An MCP client's own timeout is shorter than
  real actions; this is what makes "did it happen?" answerable.
- **(3.5) Idle claims.** `ensureOwnership` refuses only for an owner that is connected AND active (a
  call running, or one within `G9_IDLE_CLAIM_MINUTES`, default 15); otherwise the next mutating call
  takes the tab and says so (`tookOver`). Connections outlive their agents.
- **(3.5) Strict argument names.** `Router.call` refuses an argument the tool's schema does not list
  (`mcp/tools.js unknownArguments`, with a did-you-mean) — except routing keys. It used to be ignored.
- **(3.4) close and focus never queue.** `browser_tabs close` first ends every call running or waiting
  on that tab (cancelled in its engine too), then closes it under its own 20 s; focus likewise goes
  straight to the engine. Closing is how anyone gets out of a stuck tab.
- **(3.4) The watchdog.** A cancelled call still running 1.5 s later has its tab recovered
  (`cdp.recoverTab`): every CDP command waiting there is rejected, so the call ends with
  `[recovered] …`; the extension detaches and re-attaches the debugger (a launched engine re-enables
  its domains). The extension answers a cancelled call within 5 s whatever happens; the daemon gives a
  relayed call 8 s after the cancel before it frees the queue.

## 4.11 Engine 2 holds every new target until it is prepared

`platform-cdp` runs browser-level `Target.setAutoAttach({autoAttach:true, waitForDebuggerOnStart:true,
flatten:true})`, and forces `waitForDebuggerOnStart:true` on the tool layer's page-level auto-attach
too. Every target that attaches is resumed with `Runtime.runIfWaitingForDebugger` right after the
daemon's `prepareTab`/`prepareChild` hooks have SENT their commands (bounded by `PREPARE_BUDGET_MS`,
3 s); non-tabs are resumed at once; nothing is ever left paused. Why (all measured on Edge and Chrome
153, live round 3):

- With `waitForDebuggerOnStart:false` (the original design's setting) Chromium still held a
  `window.open()` popup until somebody resumed it, and the opener wedged: the click that opened it
  never returned (raw probe: 15 s; product: failed after 21–25 s in 18/18 stealth runs and 7/7 Engine 2
  runs), the popup stayed at `url ''`, and the opener's next goto timed out. Resuming held targets:
  the click returns in 36–48 ms.
- A tab the page opens must get its persona (timezone, locale) and the tool layer's domains before its
  first document, or its first load's network is missed and its first script reads the host's time
  zone. A held target answers nothing while held (`Network.enable` did not return in 8 s) but applies,
  in order, every command sent before the resume — so the hooks SEND and never await.
- A cross-site iframe runs in its own renderer: per-page `Emulation.setTimezoneOverride` does not reach
  it (it reported the host's time zone and `de` under a de-DE/Europe/Berlin persona, 7/7 runs), so the overrides
  go to the held child's own session. A cross-site popup starts in the opener's renderer (a second
  locale override there is refused) and gets its locale again when its own document commits.

---
