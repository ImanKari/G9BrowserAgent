# The v1 backlog and the owner decisions still open

## 8.5 The v1 backlog (EXT-01 … EXT-17)

A capability audit of v1.7.21 (2026-09-12, temporary headless Edge 152 profile) produced seventeen
work items; the code and the tests cite them by number. The v2 phases absorbed them (`CHANGELOG.md`, the v2.0.0
entry). An item counts as done only when every one of its acceptance criteria has evidence, so none is
checked off. Status as of 2026-09-22 (v2.0.0); re-checked on 2026-09-25, and no release since changed
any item's status.

| ID | Work | Status | What remains |
|---|---|---|---|
| EXT-01 | Repair input-delivery verification | **Partly done** — the defect is fixed and verified live. The witness is armed in G9BrowserAgent's isolated world before dispatch, hears trusted events only, is timed from the end of dispatch, and results carry `delivery`; `not-delivered`, `missed` and `partial` are errors (`constraints-input.md` §4.3a) | The injected-checker-error and navigation-during-click cases are proven against the `node:vm` fake browser only; a frame removed mid-operation has no test; after Stop a witness can stay armed until its safety ceiling (mitigated, `gaps.md` §8.2) |
| EXT-02 | Replace unsupported download tracking | **Partly done** — `chrome.downloads` on Engine 1 (attribution `exact`/`probable`/`unknown`, never guessed), `Browser.setDownloadBehavior` plus a size/sha256/magic-bytes check from disk on Engine 2 | Live-verified on Engine 2 only; cancelled or interrupted transfers, repeated file names and concurrent unrelated downloads not exercised live |
| EXT-03 | Enforce snapshot generation and frame identity | **Done for renumbering** (2026-09-22): ref numbers are never reused on a page and each caller's last four snapshots stay resolvable (`constraints-input.md` §4.2) | Child-session node identity |
| EXT-04 | Align screenshot retry and request deadlines | **Done (3.4)** — deadlines follow the call (120 s floor), a stalled capture names its cause, a call that reaches its deadline is cancelled and its tab's queue held until it stops; the capture's two attempts are budgeted from the call's time left (`caller.deadlineAt`, `capture.js captureBudgets`), and when both stall the call ends with the cause before its deadline; a call stuck in a CDP command is ended by the watchdog (`constraints-control.md` §4.10); the relay-timeout text names what happened, not a dialog; tests: both attempts stalling (seam), a late reply after the grace (daemon) | — (a call stuck outside any CDP command is the `gaps.md` §8.2 residue, not a deadline-alignment item) |
| EXT-05 | Complete cross-origin frame routing and lifecycle | **Partly done** — snapshot, typing and clicking inside an out-of-process frame verified live; frames listed with `crossProcess`; Engine 2 holds every child target until the persona reaches it | The operation-by-operation coverage matrix; the recorder does not arm cross-origin frames that attach after recording starts; element screenshots in frames, nested/transformed frames, frame navigation, removal and reinsertion |
| EXT-06 | Extend closed Shadow DOM locator and recorder support | **Open** — locators and the recorder still rely on `element.shadowRoot` | Everything; no test covers a closed root |
| EXT-07 | Establish background-operation support by experiment | **Partly done** — `setup/matrix.mjs` measured headless and off-screen/minimized headed windows on both engines; every cell agrees with the page (`gaps.md` §8.2) | A locked session and another virtual desktop; separate key, drag and DOM-read columns; headed CfT after the round-3 fixes |
| EXT-08 | Improve screenshot resolution, regions and incremental capture | **Open** — captures still scale by `min(1, 2000/width, 8000/height)`; v2 changed only how a capture is taken at the human levels | Resolution, region, tiled and file-backed options |
| EXT-09 | Improve video capture state, duration and export | **Partly done** — one shared screencast per tab, write-before-ack, the pointer track, `live`/`idle`/`hidden` watch status, capped run spools, WebM export in the desktop | The issue video keeps v1's 600-frame / 40 MiB caps and reports no recording state; its pointer track does not survive a worker restart; the export is checked for format only; `report.html` has no frame player |
| EXT-10 | Add bounded, pageable and exportable evidence | **Open** — console (500), network (400) and text-body (512 KB) caps unchanged | Cursor-based network reads, chunked export, binary artifact files |
| EXT-11 | Make HAR matching and replay completeness explicit | **Open** — matching unchanged (method, origin/path, query keys); pin state is consistent under parallel requests and Stop | A HAR entry is still used up when its fulfil fails |
| EXT-12 | Expand storage inspection with bounded reads | **Open** — IndexedDB/CacheStorage names only; reads moved to the isolated world; cookies unscoped and whole | Bounded IndexedDB and Cache reads |
| EXT-13 | Verify version capabilities and worker recovery | **Partly done** — `minimum_chrome_version` 125; versions, `versionMismatch` and a `capabilities` block in `browser_status`; D-c resume across a worker restart or reload | The probed per-feature capability set; a real MV3 worker restart measured in a browser; `chrome.runtime.reload()` on CfT with `--load-extension` (`gaps.md` §8.2) |
| EXT-14 | Improve multi-client bridge routing and ownership | **Superseded** by the daemon (D5, `constraints-control.md` §4.10) | A call that times out while its engine still runs it can overlap the next queued call on that tab (mitigated, `gaps.md` §8.2) |
| EXT-15 | Expose and improve Playwright export fidelity | **Open** — `export_test` generates Playwright code as in v1 | An export coverage report and executed-export fixtures |
| EXT-16 | Make the regression suite portable and meaningful | **Partly done** — the fixture is in the repository and the suite passed from a copy outside the checkout; real-extension coverage through `setup/isolated-livetest.mjs` | A full clone plus `install.ps1` in another directory; no real-extension download case |
| EXT-17 | Synchronize runtime guidance and capability reporting | **Partly done** — `mcp/tools.js` and the error texts describe measured behaviour and name the agent's remedy; (3.4) the relay-timeout text no longer guesses a dialog, and `browser_status` reports a tab's slow CDP commands (`debugger`) | The probed capability model (EXT-13) |

## 8.6 Owner decisions still open

Recorded on 2026-09-25; none blocks a release.

1. **Primary browser, Edge or Chrome.** v2 was built and measured mostly on Edge 153; `defaultBrowser`
   is `auto` (the pinned CfT if installed, else Edge, else Chrome). Branded Chrome 153 ignores
   `--load-extension`, and CfT's brand is flagged by a public detector, so stealth runs prefer Edge or
   Chrome.
2. **A code-signing certificate** for the installer and `G9BrowserAgent.exe` (`gaps.md` §8.3).
3. **Where updates are hosted** — an http(s) URL for `updateUrl` (docs/INSTALL.md,
   "Updates and update hosting").
4. ~~Whether the device driver is still needed.~~ Resolved in 3.7.0: kept, made generic — it names no
   app; the project declares its apps in `g9.project.json` `devices` (docs/DEVICE_BRIDGE.md).
5. ~~When to retire the suggestions box.~~ Resolved in 3.12.0: removed (`browser_issue action:"feedback"`,
   `feedbackUrl`); nothing leaves the machine unless the person sends it.
5. **The stealth-critical third-party components.** `setup/stealth-pages.json` lists only the six
   public detector pages; the product's own widgets would join them.
6. **A dedicated VM or desktop for headed stealth runs.** Headed runs were measured only off-screen on
   the owner's workstation.
7. **Human vs Stealth defaults.** The daemon defaults to `humanize:"human"`, `stealth:"off"`,
   `headless:true`, and the extension's Input setting to Human. Stealth gives up page console capture
   and full-page screenshots and asks for a warm persona profile; choose which suites run at which level.
8. **Headed stealth by default?** Headless stealth is always detectable by its user agent; headed Edge
   stealth was undetected, but a headed engine needs a desktop that nobody minimizes or locks (a
   minimized headed Engine 2 window renders about once per 1.5 s).
9. **D-b as built:** a launched context's `stealth` level and the side panel's Stealth choice are floors
   an agent's `humanize` cannot loosen; the panel's Human and Direct are only defaults. Confirm.
10. **D-a as built:** stealth passes `--disable-blink-features=AutomationControlled`, against the
    designed switch list, because stealth runs must be undetectable. Confirm.
11. **The version cadence.** Every change bumps the version (D12); confirm that cadence for releases.
12. **`maxParallel` default:** 8 (live round 2) or 12 (round 3's data) on this machine class (`gaps.md` §8.3).
13. **Keys to a hidden page:** G9BrowserAgent refuses them by policy; typing into an already-focused field would be
    delivered (`gaps.md` §8.2).
14. **Full-page screenshots at human** resize the viewport (a transient 1×1 the page can see, disclosed
    as `pageSaw`); keep it, or build stitched viewport captures.
15. **Owner action, not a decision:** profiles signed in by early v2 builds stay signed in until someone
    signs them out (launches refuse them at stealth and warn otherwise), and test browsing from the
    early live rounds may already be in the owner's synced Edge history.

---
