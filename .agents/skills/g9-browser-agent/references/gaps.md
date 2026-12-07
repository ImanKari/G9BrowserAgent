# Known gaps and deliberate omissions

Nothing here is fixed by being listed. Removing a deliberate omission is a recorded decision: say what changed.

## Contents
- 8. Known gaps and deliberate omissions
- 8.1 Detectability (stealth)
- 8.2 Engines, background states and delivery
- 8.3 Product, installer, measurement coverage

## 8. Known gaps and deliberate omissions

Re-audited 2026-09-22 against the live measurements and the fixers' open lists. Nothing here is fixed
by being written down.

## 8.1 Detectability (stealth)

| Gap | Evidence | Status |
|---|---|---|
| Headless is detected by its user agent (`HeadlessChrome` in the UA string; userAgentData brands were already real on Edge 154 / Chrome 155) | every headless stealth run until 3.4; public pages round 3: sannysoft (User Agent (Old), HEADCHR_UA, CHR_MEMORY), creepjs headless 67 %, browserscan "Robot", pixelscan, Fingerprint bot 3/3 | **(3.5) fixed at stealth**: headless stealth starts with the headed user agent of the same browser (`launch.js headedUserAgent`, a switch; measured page/iframe/worker/headers on Edge 154 and Chrome 155, brands untouched). Public pages not re-run; headless still differs otherwise (outer size, rendering). Use headed stealth for strict cases |
| Headed Edge stealth: pixelscan "Automated behavior detected" | round 3: 4/4 via the harness (with and without interaction); headed Chrome passes 2/2; no field attributable | unexplained. The final local self-test is UNDETECTED; public pages were not re-run after the round-3 fixes |
| Brand checks: rebrowser flags Edge ("no Google Chrome brand", a warning) and CfT ("Chrome for Testing") | round 3 | inherent to the binary |
| `outerWidth/outerHeight` 0×0 at the load event (a CDP-class signal) | live round 2: Edge headless stealth 8/8, headed 5/8, CfT headless 0/8; live round 3: 0/54 local runs | launch warning and STEALTH.md still mention it; not attributable to G9BrowserAgent code |
| Engine 1 debugger infobar: shorter viewport, two `resize` events per load in every tab | `decisions.md` §2.4 | only a policy install (`ExtensionInstallForcelist`) or `--silent-debugger-extension-api` removes it; Engine 1 does "input rules only" at stealth; the panel's Stealth option says so |
| Human-level full-page screenshots resize the viewport (a transient 1×1 the page can see) | live round 3: in 14/14 stealth-suite human controls, and 1/8 Engine 2 suite runs | deliberate at human (default level); disclosed in `pageSaw`; refused at stealth |
| Context locale in another language than its profile | a per-tab override does not reach dedicated workers; the UA-override approach left the worker on the old language | refused at stealth, warned otherwise; use a profile whose persona has that locale |
| A cross-site `window.open` popup's very first script can read the browser default locale | the locale is re-sent when its document commits; stealth popup-vs-top passed 2/2 but is timing-dependent | open |
| Widevine absent below stealth (by design) and always on CfT (the binary) | round 3 EME probe | by design / inherent |
| Humanize model limits | uniform ranges, one log-normal, one Bézier with at most one overshoot, white-noise tremor (not 8–12 Hz), 8–16 ms jittered sampling, no pointer-acceleration curve; US QWERTY only, no IME; notched wheel only; one dispatched event per frame (`getCoalescedEvents().length` 1, a weak CDP-class signal) | calibration narrows the gap, does not close it. Calibration bounds: settle rate a lower bound, typo rate an upper bound, the recorder's 16 ms throttle hides the mouse report rate, v1 recordings have no pointer data |
| Coordinates are whole CSS pixels | `interact.js layoutViewport` passes no `dpr` to the planners | right only at 100 % display scaling; changing it touches replay determinism and unit baselines |
| CfT's 10 fps root cause | ruled out: `--disable-gpu-vsync`, SkiaGraphite/TreesInViz off, restored tabs, and (2026-09-23) the pending Windows Firewall prompt for the new `chrome.exe` | workaround only (`--disable-frame-rate-limit`, CfT only). Engine 1 on a person's CfT is not given it: a humanized path reached the page as 4–5 mousemoves (Edge 17–23) |

## 8.2 Engines, background states and delivery

| Gap | Evidence | Status |
|---|---|---|
| Input to a hidden Engine 1 tab is refused | pointer/wheel do not arrive (physics); keys would arrive (10/10) but are refused by policy (b) | agent remedies in the message (focus, popout, handoff); allowing typing into an already-focused hidden field (option a) was not built |
| A headed Engine 2 window that is minimized renders about 1 frame per 1.5 s | matrix: click delivered after 28–29 s, screenshots 33–46 s | warned in `browser_status` and the capture note; the fix is not minimizing, or headless |
| A popped-out Engine 1 window renders only while it is on screen | on Windows a window that another window covers completely is occluded, and Chromium stops rendering it unless the `WindowOcclusionEnabled` policy is off; a minimized one always stops. Reported from real use before 2.0.3: the side panel's Pop out put the new window behind the person's maximized window, and the tab seemed to vanish | **fixed for the panel in 2.0.3** (the window is created focused and in front, smaller than the source, and the person's window is not raised over it). An agent's popout stays unfocused so the person keeps the keyboard, and can still open behind another window: its result reports `visible:false` and the remedy. Checked against a stubbed browser only (`seam.test.mjs`); no harness puts a window on screen |
| Locked session, another virtual desktop | not measured — both would disrupt the owner's workstation (the Engine 2 phase, P2, asked for a locked-session run) | open |
| A call that reaches its deadline may still be running | live round 1; `daemon/router.js`. **Fixed 2026-09-22:** the call is cancelled (an `AbortSignal` into `lib/humanize.js perform` on Engine 2, a `{type:'cancel'}` frame to the extension) and the tab's queue is held until it stops, up to 5 s; only if it does not stop does the answer say it may still be running. `browser_interact`'s deadline also grows with the text it types (450 ms per character), which is what used to make a long humanized type hit the deadline and keep typing into the next call's target. **(3.4)** A field incident on a browser node — an evaluate on a background tab hung 120 s, then even `close` timed out until the container restarted — led to the watchdog (`constraints-control.md` §4.10): a call stuck in a CDP command is ended 1.5 s after its cancel and its tab recovered (detach + re-attach); every step of an attach is bounded; close/focus bypass the queue; the state chain cannot hold a reply | mitigated; a call stuck OUTSIDE a CDP command (a storage call that never returns) is answered and abandoned, but if it later resumes it could still send commands |
| A per-agent halt does not interrupt an Engine 2 call already running | only the global halt is mirrored into launched engines. **Fixed 2026-09-22:** `router.cancelFor(agentId)` aborts that agent's running calls and sends `cancel` for relayed ones | closed |
| A witness listener may stay armed after Stop | `cdp.send` refuses every command while halted, so the release waited for the 10-minute safety net (live round 2) | mitigated: `interact.js cleanupSend` ends and releases G9BrowserAgent's own witness on the live session after Stop, bounded at 2 s; only if that fails does it stay armed until the safety net. It lives in G9BrowserAgent's world and reacts only to trusted events |
| D-c limits | after an extension reload/browser restart a tab that navigated during the gap loses its handle (checked by URL on purpose); two browsers sharing a copied profile share one `instanceId` (the newer wins; the other waits for Reconnect); parked 10 min | by design |
| Handoff moves cookies + local/session storage only; the page reloads | IndexedDB, service-worker state and in-memory state do not travel (listed in every result); a recording's screenshot-baseline attachments are not copied when it is relayed to the launched store | by design (v2.0) |
| Engine 1 downloads | attribution inferred (`exact`/`probable`/`unknown`) | inherent to `chrome.downloads`. (3.4) The daemon hashes the file at the browser's final path when it can read it (same machine); Engine 2 hashes from disk |
| Smaller known limits | a prerender activation gives the tab a new handle; `tabs.remove` on a page with a `beforeunload` prompt can re-register it under a new handle; netpin's HAR entry stays consumed when a fulfil fails and the request then goes to the live server (put back only when cancelled; a strict pin fails it); `verifiedContextFor` checks then uses a context in two commands (a cross-process navigation exactly between them is not excluded); `select` at stealth untested against a headed real popup | open, recorded |
| Ref generations are not enforced | `constraints-input.md` §4.2. **Fixed 2026-09-22 (EXT-03):** ref numbers are never reused on a page (a snapshot continues the page's numbering) and the last four snapshots each caller took stay resolvable (16 per page in all; per caller since live round 4), so a ref always names the element ITS snapshot showed — another agent's snapshot cannot renumber yours. A ref from an evicted snapshot, another page or a removed element is refused | closed |
| Engine 1 downloads were attributed to a watched tab against contrary evidence | a download whose referrer origin belongs to no watched tab was claimed by the single watcher, and two tabs that had both requested the URL gave a false `exact`. **Fixed 2026-09-22:** `exact` needs exactly one watched tab that requested that URL since its own watch began; origin evidence (referrer, blob creator) is matched against the tab, its cross-origin frames and the tabs it opened, and evidence pointing elsewhere gives `unknown` instead of a time-based guess | closed |
| (3.13) Network control on Engine 1 | children not held (first request can beat Fetch); no SW adoption, popup inheritance or guard resolver; recordings die with the worker | by design; guard vs DNS rebinding too (proxy = layer 1) |
| Calibrated profiles from a launched engine are not installed into the extension's store | no daemon → extension message for it | open |
| CfT-only flakes in live round 3: popout listed an empty title (1 in 11); an identical second replay failed (1 in 14, cause not captured) | mitigations (popout waits for title + renderer; snapshot re-asks on a root-only tree); 20/20 clean runs after them — also ≈15 % / 23 % likely by chance at those rates | not proven fixed; replay flake cause unknown |
| Extension reload on Chrome/CfT | with `--load-extension` on CfT, `chrome.runtime.reload()` left the extension disabled (`DISABLE_UNSUPPORTED_DEVELOPER_EXTENSION`); with CDP `Extensions.loadUnpacked` the full suite passed (branded Chrome 7/7). Branded Chrome 153 ignores `--load-extension`. A person's Developer-mode "Load unpacked" followed by the desktop's reload was not measured on Chrome | open on Chrome; Edge reloads work (5 per isolated run) |
| (3.11) A launched engine whose capture breaks for every tab | the field report of 2026-11-20 (launched-1, three days up); not reproduced here | detected and named (`capture_broken`, a self-check measured live on Edge 158; the counting proven with fakes); no automatic recovery — none could be verified. The way out is a fresh engine |
| (3.11) Other extensions' pages in Engine 1 | measured with a separate test extension: `chrome.debugger` refused on Edge 158 and Chrome 158 even with `--extensions-on-chrome-urls`; allowed on CfT 153 with it | only Engine 2 is proven through the product (`engine2-livetest extpage`); the node's Debian Chromium with the switch was not measured; no Engine 1 live section |
| (3.12.1) A control inside a modal's shadow root is reported "covered" by the modal's own host | field use on reddit.com (Engine 1, Edge 158): every button and radio in `<r-post-flairs-modal>` (and the composer's textarea under `<shreddit-composer>`) came back `not_delivered`, "covered by" that host element; `force:true` clicked them correctly. The hit test seems to stop at the shadow host and not count it as an ancestor of the target | open — not reproduced in a suite yet |
| (3.12.1) `set_value` with long text at the human level runs past the call's deadline | field use: about 1,500 characters into a markdown textarea; cancelled at 120 s after 783 of 3,047 input events. The 450 ms-per-character deadline growth covers `type`, apparently not `set_value`'s typing path | open; `type` with `humanize:"off"` was the way through |
| (3.11) A stuck download in a real Engine 1 Edge | the reasons and the early hand-over are proven over the chrome stub, the `.crdownload` recovery in the daemon suite | the field case (Edge 157 never finalising a blob download) was not reproduced; `action:"fetch"` with the element is the dependable path |

## 8.3 Product, installer, measurement coverage

- **Installer and updates (3.1.0).** No package is signed (SmartScreen and Gatekeeper warn; macOS and
  the .deb update by hand, `CHANGELOG.md` 3.1.0). The update is tested end to end with real packages on Windows,
  macOS and Linux (`desktop/test/update-e2e.mjs`, in the pipeline for every build) and against the
  published GitHub release. Not exercised: an install into the default Windows folder on the owner's
  machine, the real UAC prompt, SmartScreen and Gatekeeper themselves (a CI download carries no
  quarantine mark), a .deb upgrade, and installing an update while AI clients run shims as the app's
  executable — the installer may close those shims mid-session and a shim may respawn the old daemon
  while files are replaced (design-level, not fixed). `docs/INSTALL.md` is the operator guide; policies are also applied and documented by the
  desktop (`desktop/README.md`, `lib/policies.mjs`); `BackgroundTabFreezingEnabled` is read by Chrome only from
  155 (an unknown name is ignored).
- **maxParallel default is 8.** Live round 3's data put the rule at 12 on this machine class (`CHANGELOG.md`
  v2.0.0); the default was not changed.
- **Not measured:** an 8-hour endurance run (only 10-minute runs), the live matrices on macOS/Linux
  (3.1.0 runs the portable suites, the desktop suite and the update test there, not the live
  browser matrices, bench, endurance or stealth), the `HTTPS_PROXY` tunnel, zip64, two real processes racing one CfT install, new
  headed Engine 2 windows copying bounds, headed CfT after the round-3 fixes, a full clone + `install.ps1`
  on another directory (EXT-16's last criterion).
- **Re-run on the 2.0.1 tree (2026-09-23, the final pass):** every suite. Unit, self-test, extension, desktop
  (files, contract, packaged, render), Engine 2 live, isolated Engine 1 live on Edge and Chrome, the
  stealth matrix including the public pages, the background-state matrix, bench and a 10-minute
  endurance run. Numbers in the `CHANGELOG.md` 2.0.1 entry. **Re-run on 2.0.2 (2026-09-24):** unit, self-test,
  extension, desktop files, the packaged build, Engine 2 live and isolated Engine 1 live on Edge (`testing.md` §7).
  2.0.3 changed only the popout; its checks are in the seam suite. **Re-run on 3.0.0 (2026-09-25):**
  unit, self-test, extension, desktop files, the packaged build, Engine 2 live, isolated Engine 1 live
  on Edge, and the new panel render harness. Not re-run on 3.0.0: the daemon contract, the desktop
  render check, isolated Engine 1 on Chrome, the stealth and background-state matrices, bench and
  endurance — 3.0.0 changed no launch switch, stealth rule, input path or desktop code, only the side
  panel and what the daemon and the extension tell it.
- **The v3 panel (3.0.0).** Checked by source scans, the seam and extension suites, the isolated live
  test's panel section and `setup/panel-render.mjs` (a stubbed `chrome`, looked at in pictures). Not
  checked: a screen reader, high-contrast or forced-colors mode, right-to-left page titles, and a
  real Windows desktop with the panel detached. **Project sites** depends on the connected agents'
  `g9.project.json` environments; with no agent connected it attaches nothing, which the panel says.
- **The icon (3.5; "Human Wave" since 3.6.0).** One design, drawn in code by `desktop/lib/icon.mjs` for the extension
  (`setup/make-icons.mjs` writes the PNGs; the panel suite checks them pixel for pixel), the app, the
  installer and the tray; looked at in pictures at 16–128 px on light and dark backgrounds, not in a
  real toolbar here (the harnesses are headless). The 16 px
  size is a crop, the browser window with "G9BrowserAgent", because the whole drawing is a blur at 16 px; not
  looked at in a real toolbar here (the harnesses are headless). The desktop app's icons (tray,
  window, installer) are still drawn in code by `desktop/lib/icon.mjs`, coloured by state.
- **The live view (3.2).** View only by design: nothing reaches the page from it. The daemon shows an
  agent's `watch` in the NEWEST connected extension; with two browsers connected, the other gets
  nothing (the agent can say which tab, not which browser). The window's placement is Chromium's
  (no size or position is asked), and an unfocused window relies on `drawAttention` to be noticed;
  neither was seen on a real desktop here (the harnesses are headless). Frames arrive at the rate the
  tab paints, so an idle page shows IDLE, not a frozen LIVE. The desktop's Watch view shows one tab: an
  agent's request replaces what it was showing.
- **Approvals in the repository (3.2).** The later human approval wins (`approvedAt`), which is a
  rule, not a merge: two people approving different runs on two machines keep the later one's known
  world only. Baseline screenshots are committed as PNG (a viewport picture per screenshot check).
  Nothing is written for a flow that is not in a library yet — push it first; the approval result says
  so (`repo.written:false`).
- **What `check.mjs` does not know (3.0.1).** It maps a change to checks by the files each check
  imports or reads, not by behaviour. A change that alters behaviour only through data a check never
  loads, or through the browser (Chromium, Edge) itself, is not detected — the live suites and the
  matrices are for that. Its guard test only keeps every tracked file reachable or named; it cannot
  prove the `reads` lists complete.
- **Version rule.** The owner's standing rule is "bump on every change". 2.0.0 was released under a
  fixed-2.0.0 contract; the first change after it — the 40 review fixes and the final pass — is
  **2.0.1**, then **2.0.2** (three flaky-test defects and the close budget), **2.0.3** (the
  popout) and **3.0.0** (the side panel, U1–U10 in `components-desktop-panel.md` §6.10; a major bump because the panel, the
  auto-attach setting and the issue index changed shape — a 3.x extension and a 2.x daemon still
  connect to each other), **3.0.1**, **3.0.2** and **3.1.0** (packages for three systems and updates
  from the official releases). Since 3.1.0 a version is released by merging to `main`: the pipeline
  tags it and publishes it, and refuses a tag that already names another commit. No test pins a literal version any more: `version.test.mjs`, `panel.test.mjs`,
  `desktop/test/static.test.mjs` and `desktop/test/smoke.test.mjs` all compare the files with each
  other and with `lib/version.mjs`, so a bump is one edit in each of four JSON files: `package.json`,
  `extension/manifest.json`, `desktop/package.json` and `desktop/package-lock.json` (the lock file is
  compared too, since `npm ci` in `desktop/` installs from it).
- **Desktop duplication.** The per-call timeout table is copied into `desktop/lib/daemon-client.mjs`
  (the packaged app cannot import the repo's `lib/`); `daemon.test.mjs` checks the copy never ends a
  call before the daemon does.

Platform boundaries and things not built: `gaps-platform.md`.
