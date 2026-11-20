# Decisions D1–D12 and the standing rules R1–R9

Why the architecture is what it is. A decision is reversed only by a new, recorded decision; the verified browser facts it rests on are `verified-facts.md`.

## Contents
- 2. Why this architecture (the decisions that shape everything)
- 2.0 The twelve decisions (D1–D12)
- 2.1 What v1 was, and what it could not do
- 2.2 Two engines, one tool layer (D2, D3)
- 2.3 Why no Chromium fork (D1)
- 2.4 Why the extension stays (Engine 1)
- 2.5 Why Electron is the shell only (D4)
- 2.6 One daemon, many agents (D5), no modes (D6), local trust (D7)
- 2.7 Facts the design rests on — and what v2 measured
- 2.9 Standing rules (R1–R9)

## 2. Why this architecture (the decisions that shape everything)

v2 was designed around twelve decisions (D1–D12, §2.0), taken with the owner on 2026-09-21 before any
v2 code was written. ARCHITECTURE_V2 §0 records where the build deviated and three decisions taken
during the build (D-a, D-b, D-c, see `constraints-control.md` §4.8 and `constraints-control.md` §4.10). The reasoning below is the part that constrains
later choices.

## 2.0 The twelve decisions (D1–D12)

These are settled. Do not reopen one silently: if one turns out to be impossible, stop and say so
rather than choosing another path.

| # | Decision | Why (short) |
|---|---|---|
| D1 | **No Chromium fork.** The execution engine is stock Chrome, Edge or Chrome for Testing, launched and driven by G9BrowserAgent over CDP. | Everything needed is reachable through launch switches, profile preferences, policies and full CDP. A fork costs a permanent build/rebase/sign/distribute cycle (Chrome ships a major every two weeks since 153) and its results are not results on the customer's browser. A two-week fork spike (`gaps.md` §8.4) would measure that cost; it was not run. |
| D2 | **Two engines, one tool layer.** Engine 1 = the extension in the QA's own browser (authoring, exploration, attended runs). Engine 2 = a browser process the daemon launches (unattended runs, parallel agents, long flows). Both run the same tool modules and the same FlowSpec. | The tool modules were already pure CDP (`interact`, `snapshot`, `record`, `replay`, `capture`, `navigate`, `qa`, `issues` contained no `chrome.*` call). Only the transport and a few platform calls differ (`constraints-control.md` §4.6). |
| D3 | **Engine 2 is unaffected by the desktop.** Default: `--headless=new`, no platform window at all. Optional: headed on a dedicated VM or session for stealth-critical scenarios. | Chromium stops rendering and silently drops CDP input for hidden, minimized, occluded, locked-screen or other-virtual-desktop windows (`verified-facts.md` §2.8.1). Headless has no window, so none of those states exist. |
| D4 | **Electron is the shell, never the engine.** The desktop app (UI, daemon, installer, updater) is Electron. Pages under test never load inside Electron's Chromium. | Third-party components fingerprint the browser identity; Electron is not Chrome. The shell only launches and watches real browsers (§2.5). |
| D5 | **One daemon, many agents.** A local daemon (`g9d`) owns every engine, context and tab. Each AI agent connects through a thin MCP stdio shim. Any number of agents; each tab has exactly one owner at a time. | v1's one-bridge limit and the runner's "port rule" go away. CDP is multi-client since Chrome 63. |
| D6 | **Extension: no modes, attach = full access.** Workspace / Pinned / Follow / Multi and the workspace allowlist are removed. Attach (manual or automatic) gives every tab, every title/URL, every cookie. | Owner decision. The deployment is local and trusted; the modes were a product safety boundary, not a technical one. |
| D7 | **Local trust model, fully.** No token, no origin games beyond binding to 127.0.0.1, no cookie scoping, no title withholding. The Stop button and the activity log stay as operational features. | Owner decision. Binding to loopback costs nothing and prevents an accidental LAN exposure (`security.md` §5 records the one addition: web origins are refused). |
| D8 | **Human input engine, shared.** Every pointer, wheel and keyboard action in both engines goes through `extension/humanize/`, which plans human-like paths and timings and dispatches trusted CDP input. A seeded PRNG makes each run reproducible. | The owner requires human-indistinguishable behaviour, including for third-party components that detect bots. The model and its defaults are docs/HUMANIZE.md. |
| D9 | **The cursor is rendered in the evidence, never in the DOM.** The pointer position is a timestamped track stored beside screencast frames; the watch window and the exporter draw it. | A DOM overlay is visible to the page and to MutationObservers. A track is invisible to the page and shows a moving cursor in every video and screenshot. |
| D10 | **Stealth is a per-profile level, not a global mode.** `off` / `human` / `stealth`. `stealth` changes which CDP domains may be enabled and where scripts may live (`constraints-control.md` §4.8). | Console capture and some conveniences are incompatible with undetectability; the trade-off must be explicit per run (docs/STEALTH.md). |
| D11 | **Zero dependencies stay in the core.** `extension/`, `engine/`, `daemon/`, `mcp/`, `runner/` have no npm dependencies. Only `desktop/` (Electron, electron-builder, electron-updater) has them. | The core is what has the browser access; the shell is replaceable. |
| D12 | **Every change bumps the version and lands in this file's change log.** One version string for the whole product (extension, daemon, desktop, shim). | Version skew has already bitten this project (v1.7.13). The rule as practised is in `working.md`. |

## 2.1 What v1 was, and what it could not do

v1 was an MV3 extension with the `debugger` permission plus a zero-dependency Node bridge: one
bridge, one extension, one agent. The extension was chosen over WebDriver/Playwright/Puppeteer
because `chrome.debugger` reaches the person's **default** profile with no remote-debugging switch —
Chrome 136+ ignores `--remote-debugging-port/-pipe` on the default user-data-dir, and a throwaway
`--user-data-dir` has none of the person's logins. That reason still holds and is why Engine 1 exists.

What v1 could not do, and no extension can (`verified-facts.md` §2.8.1, `verified-facts.md` §2.8.2; Chromium sources in `verified-facts.md` §2.8.6):

- **Input to a page that is not visible.** A background tab is always hidden; a minimized window is
  hidden; a covered window, a locked session or another virtual desktop is "occluded". Hidden or
  occluded pages stop rendering and pointer input does not reach them. `--disable-backgrounding-occluded-windows`
  and `--disable-features=CalculateNativeWinOcclusion` (policy `WindowOcclusionEnabled=0`) fix
  occluded, never minimized — and an extension cannot set switches at all.
- **The Browser domain, launch switches, relaunching, or avoiding the debugger infobar** (only a
  policy install or `--silent-debugger-extension-api` removes it).
- **More than one client.** One bridge per extension meant a second agent, a second editor window or
  the runner fought over one port and one browser (v1's "port rule").

## 2.2 Two engines, one tool layer (D2, D3)

Engine 2 is a real browser process the daemon launches, headless (`--headless=new`: the full browser,
no platform window, so none of the hidden states exist). Engine 1 stays for authoring. The tool
modules were already pure CDP, so the only thing that differs between engines is the platform seam
(`constraints-control.md` §4.6), not the tools. A tab moves from Engine 1 to Engine 2 with `browser_tabs action:"handoff"`
(cookies and storage travel, the page reloads; `components-extension.md` §6 daemon/handoff.js).

## 2.3 Why no Chromium fork (D1)

Everything v2 needs is reachable through launch switches, profile preferences, policies and full CDP
over the pipe. A fork is a permanent build/rebase/sign/distribute cycle — Chrome ships a major every
two weeks since 153 — and a result on a fork is not a result on the customer's browser. The one thing
the original design forbade that stealth turned out to need (the `AutomationControlled` switch) was solved by a
decision taken during the build (D-a, `constraints-control.md` §4.8, because the owner requires stealth runs to be
undetectable), not by a fork. `gaps.md` §8.4 describes a two-week fork spike if the owner wants the
cost measured; it was not run.

## 2.4 Why the extension stays (Engine 1)

- It is the only way to act in the person's own signed-in browser: Chrome 136+ refuses remote
  debugging on the default user-data-dir, and App-Bound Encryption (Chrome 127+) makes a person's
  cookies undecryptable by any other binary or copied profile. Engine 2 therefore never reuses a
  person's profile; it has its own (`G9_HOME/profiles/<name>`), warmed once by a person (`warm`).
- Authoring happens where the person works: recording, exploring, filing issues from what is on screen.
- It carries its costs knowingly: the debugger infobar (measured 2026-09-22 on headless Edge
  153.0.4234.32: the viewport is 760/761 px instead of 808 px, and every cross-document load in the
  browser — including tabs G9BrowserAgent never attached — sees two `resize` events 148–301 ms in), refused input
  to hidden tabs (`constraints-input.md` §4.3a), and the MV3 worker lifetime (`constraints-input.md` §4.1). For stealth, Engine 1 applies the input
  rules only (docs/STEALTH.md, "Engine 1 (the extension) and stealth").

## 2.5 Why Electron is the shell only (D4)

Pages under test never load inside Electron's Chromium. Electron is not Chrome: its identity and
fingerprint differ from the customer's browser and its Chromium lags. WebView2 was ruled out as an
engine too (`verified-facts.md` §2.8.4: needs an HWND and a UI thread, no headless mode, pauses rendering when not
visible, does not run in non-interactive sessions, cannot use the person's Edge profile). So Electron
hosts only G9BrowserAgent's own screens, served from the private `g9app://app/` scheme: tray, Watch (the daemon's
JPEG frames on a `<canvas>`, the cursor drawn from the pointer track), Runs, Approvals, Engines,
Agents, Schedule, Settings, Setup. It also packages the product: `G9BrowserAgent.exe` run with
`ELECTRON_RUN_AS_NODE=1` executes the daemon, the shim and the runner, so a QA machine needs no Node.

## 2.6 One daemon, many agents (D5), no modes (D6), local trust (D7)

The daemon owns every engine and decides per **tab**, not per socket, who may act: the first mutating
call claims a tab, reads are never refused, mutating calls on one tab are serialized (`constraints-control.md` §4.10). The four
v1 control modes, the workspace allowlist, cookie scoping and title withholding are removed by owner
decision: attach means full access, because the deployment is local and trusted (`security.md` §5).

## 2.7 Facts the design rests on — and what v2 measured

The verified facts of `verified-facts.md` §2.8 (sources in `verified-facts.md` §2.8.6) stand. v2 added these measurements, all
on the owner's workstation on 2026-09-21/22 (Windows 11 Pro 10.0.26200, Edge 153.0.4234.32, Chrome
153.0.8010.50–.53, CfT 153.0.8010.52), each now encoded in code with its reason:

| Fact (measured) | Where it is handled |
|---|---|
| `--remote-debugging-pipe` itself makes `navigator.webdriver === true`, headless and headed; only `--disable-blink-features=AutomationControlled` clears it (`Emulation.setAutomationOverride` does not) | D-a, `engine/stealth.js`, `engine/launch.js` |
| Headless reports an 800×600 screen inside a 1920×1080 window, and a screen with no work area (`availHeight === height`) | `--screen-info={W×H workAreaBottom=48}` + a maximized-size window, `launch.js headlessGeometry` |
| Edge signs every NEW user-data-dir into the Windows account and turns sync on | `msImplicitSignin` disabled + `--disable-sync` on every launch; `profile.signInState` checked before launch (`CHANGELOG.md` v2.0.0 entry) |
| Under browser-level auto-attach with `waitForDebuggerOnStart:false`, a `window.open()` popup is held until someone resumes it, and its opener wedges | every target held and resumed (`constraints-control.md` §4.11) |
| CfT 153.0.8010.52 renders at 10 fps (rAF every 100.5 ms) where Chrome/Edge run at 10.5 ms — re-confirmed 2026-09-23 with the firewall prompt answered (100.5 ms in 8/8 launches without the switch) | `--disable-frame-rate-limit` for CfT only (`launch.js KIND_SWITCHES`); 17.4 ms in 12/12 launches with it |
| `--disable-component-update` removes the Widevine CDM from Edge and Chrome | switch omitted at stealth and for `warm` |
| Mouse events to a hidden page are not delivered (often not even answered within 5 s); key events DO reach a hidden page's focused field (10/10) | input to hidden pages refused before dispatch (`constraints-input.md` §4.3a) |
| `--start-minimized` is not honoured by Edge/Chrome 153 (window state stays `normal`) | the matrix minimizes with `SW_SHOWMINNOACTIVE` |
| A headed window parked at −32000,−32000 is occluded (hidden) unless `CalculateNativeWinOcclusion` is disabled; Engine 2 always disables it | `launch.js DISABLED_FEATURES` |
| `Page.createIsolatedWorld` works with Runtime disabled and is idempotent per frame; `Runtime.addBinding` by `executionContextName` installs only while Runtime is enabled (by context id it works without) | `lib/world.js`, `tools/record.js` |
| Headless Edge does not push `Target.targetInfoChanged` for `<title>` changes | `platform-cdp` re-reads url/title on `tabs.get`/`query` |
| `Target.createTarget({newWindow:false})` is refused for the first page of a fresh browser context | `platform-cdp createTab` (F1) |
| Headless Edge opens `edge://downloads-hub/` after a download unless `browser.show_hub_popup_on_download_start` is false (8/8 A/B runs) | profile preference set by `manager.js` |
| A locale override per tab changes `Intl` only; `navigator.languages` and `Accept-Language` come from the profile's `intl.accept_languages`, and a UA-override approach left dedicated workers on the old language | launch locale written into the profile; a context locale in another language refused at stealth |


## 2.9 Standing rules (R1–R9)

The rules v2 was built under. The code cites them by number; `constraints-input.md` §4 explains the constraints behind R2
and R4, and `working.md` is how R7 is practised.

- **R1. Read before you write.** §`overview.md` §1–5 and `gaps.md` §8 of this file first. Do not start with a rewrite; every change keeps the product working at its end.
- **R2. No `chrome.*`, `browser.*`, `globalThis.chrome` or `node:` imports anywhere under `extension/tools/` or `extension/humanize/`.** Everything platform-specific goes through `extension/lib/platform.js` (`constraints-control.md` §4.6). A source check in `setup/unit/seam.test.mjs` fails on a violation.
- **R3. Shared code is imported from its home, not copied.** The daemon imports `extension/tools/*.js` directly. `extension/lib/platform.js` selects the implementation at module load with plain static imports of both (both are browser-safe); the daemon calls `setTransport()` on the CDP implementation before any tool runs. No top-level `await` in any module under `extension/` (service workers forbid it).
- **R4. Never enable `Runtime` at the `stealth` level; never add a binding to the main world at any level; never put the cursor or any helper element in the page DOM** (`constraints-control.md` §4.7, `constraints-control.md` §4.8).
- **R5. No fork, no Electron engine, no `tabCapture` keep-alive as a foundation, no modes, no allowlists.** The `tabCapture` and virtual-desktop ideas are spikes only (`gaps.md` §8.4).
- **R6. A dispatched action is not a delivered action.** Keep the input witness (EXT-01, `constraints-input.md` §4.3a); never auto-retry a state-changing action whose outcome is unknown.
- **R7. Every change** bumps the version, adds a change-log entry here and updates the affected sections, and runs the checks the change needs (`testing.md` §7.0).
- **R8. Do not claim a capability the tests did not exercise.** Background-state behaviour in particular is reported from the measured matrix (`gaps.md` §8.2), never inferred.
- **R9. Numbers are defaults, not laws.** Every humanize timing and threshold lives in the profiles (`extension/humanize/profiles.js`, a calibrated profile per team), not in the planners' code.

---
