# Recorder, replay and issue capture

## Contents
- 8b. Recorder, replay, and issue capture
- The problem that shapes it
- Timing
- Assertions, data, and results
- Recording transport
- Storage
- Media (decided with the user)
- External task systems stay agent-owned
- MCP surface

## 8b. Recorder, replay, and issue capture

Designed 2026-08-31, built in v1.2, expanded through v1.7, moved onto the platform seam in v2. Written
down before the code existed because the decisions are the expensive part; the implementation
followed from them, and the record of *why* is worth more than the diff.

## The problem that shapes it

A recorded test is only worth keeping if it still finds the same input next
month. No single selector does that — a CSS path breaks on a refactor, an id
breaks when the framework regenerates it, text breaks on a copy edit. So each
element gets **several independent locators**, ranked by durability, and replay
tries them in order:

| # | Locator | Survives |
|---|---|---|
| 1 | `data-testid` / `-test` / `-qa` / `-cy` | anything — it is a promise not to move |
| 2 | **role + accessible name** | restyling, DOM restructuring, class churn |
| 3 | bound `<label>` text | everything but a copy change |
| 4 | shortest unique visible text | good for buttons and links |
| 5 | CSS from stable attributes only | refactors that keep `name`/`type` |
| 6 | XPath | nothing much — last resort |

Priority 2 is the one that makes this ours rather than a copy of Chrome's
Recorder: the extension already perceives pages as an accessibility tree, so the
recorder and the agent address elements the same way. Role+name is also the best
answer to "how do I not lose an input", because it is derived from what the
control *means* rather than where it sits.

`lib/locators.js` also refuses to build a locator from anything
machine-generated — CSS Modules, styled-components, emotion, React `useId`,
Radix, Angular `ng-tns`, raw hashes, bare digits. Those are the single largest
source of recorded-test flakiness: stable within one build, different in the
next.

**A locator only counts when it matches exactly one visible element.** Two
matches is not a near miss, it is ambiguity, and resolving it by picking the
first is how a replay silently does the wrong thing.

**Replay reports which locator won.** Matching on `testid` means the page is
behaving; falling through to `xpath` means every durable identity has changed
and the step is one refactor from breaking. That is a warning worth having
before the failure, not after.

**When nothing matches, the fingerprint answers.** Tag, type, role, name, label,
placeholder, nearest heading, ordinal — none of it used to find the element, all
of it used to explain the miss: *"looked for a textbox labelled 'Email' under
'Billing details'; the nearest match is a textbox labelled 'E-mail address'"*
instead of "selector not found".

## Timing

Gaps between steps contribute readiness budgets (present, stable, actionable).
Modes are `recorded`, `fast`, `adaptive`; recorded mode also preserves the remaining pause after
readiness, capped at ten seconds per step. Assertions have their own bounded retry behavior.

## Assertions, data, and results

An action step is not a test unless its result is observable. Assertions are
ordinary recording steps, so backup/import, replay ordering, stop-on-failure,
history, and Playwright export all share one model. Element assertions persist
the same multi-locator target as actions. Screenshot baselines store a compact
fingerprint and normalized threshold, not an opaque pass bit. Parameter defaults
merge with environment variables and per-run values; unresolved placeholders
fail with the missing name. The last 20 summaries are retained, and mixed recent
pass/fail results are exposed as a flaky signal.

## Recording transport

`Page.addScriptToEvaluateOnNewDocument({worldName:'g9'})` + `Runtime.addBinding`, over the CDP
session already open, in either engine. Injects before the page's own scripts, survives navigation by
construction, and gives the injected listener a direct channel back — with **no content script and no
new permission**; all browser logic still goes through CDP. v2 moved it into G9BrowserAgent's isolated world
(`constraints-control.md` §4.7): v1 left `window.__g9rec`, `window.__g9loc` and the `__g9emit` binding where the page could see
them. The binding is added by `executionContextName` AND by context id, because a binding by name is
installed only while Runtime is enabled and stealth never enables it (measured on Edge 153); the script
buffers events emitted before its binding exists. Alongside the steps it samples the person's hand
(pointer ≈60 Hz, presses with the target's size, wheel notches, key timing by class — never text, and
nothing in password fields) into `input-samples.json` for humanize calibration. A second recording on
a tab that is already recording is refused (v1 silently replaced the session and leaked the first
one's scripts). Cross-origin frames that attach after recording starts are not armed.

## Storage

`platform.storage.local` for structured records, **`platform.blobs` for attachment bytes**: in the
extension `chrome.storage.local` + IndexedDB (`g9-attachments`, the v1 schema, so existing data
survives), in the daemon `G9_HOME/store/kv-local.json` + `store/blobs/<store>/<id>.bin`. Screenshots
and tab video are the only things that get large, and a JSON store would deserialise megabytes of
base64 on every read of any key. The split is what keeps listing issues fast when one of them has a
20MB video. `unlimitedStorage` is requested for durable data; transient page state still uses session
storage, so `constraints-input.md` §4.1 is a transient/durable distinction, not a blanket ban on persistence.

**Two stores in v2.** The extension's store (Engine 1) and the launched-engine store (Engine 2) are
separate. The daemon merges `list` across both (each row labelled `engine`), tries the caller's current
engine first for id-based actions, copies a recording from the extension store before replaying it on a
launched tab, and keeps the launched store's local truth (known world, run history, flakiness) on
`import_spec`. The runner imports the repository's FlowSpec files into the launched store before a run:
the repository is the source of truth.

Screencast frames are written one record per frame and acknowledged only after the record is durable
(`lib/screencast.js` `backpressure:true`), which gives Chromium back-pressure and removes asynchronous
read/modify/write loss; each frame record carries the pointer sample of that moment. Session storage
holds only frame count/bytes/owner metadata.

Backup and restore is a single self-contained JSON bundle with attachments
inlined — a manifest plus a folder is the kind of backup that arrives
incomplete. Import defaults to `merge`; `replace` has to be asked for by name.

## Media (decided with the user)

Screenshot plus **tab video via `Page.startScreencast`**, in v2 one stream per tab shared by the issue
video and the live watch (`lib/screencast.js`). No microphone, no desktop capture: the screencast
captures exactly the tab, needs no permission beyond `debugger`, and has no source picker. The cursor
is a **track, not a picture** (D9): every dispatched mouse event is recorded (`lib/pointer.js`), each
frame record carries the pointer, the video stores `pointer-track.json` (`g9-pointer/1`), and the
desktop's Watch view and the reports draw the cursor from it — a DOM cursor would be visible to the
page. On Engine 2, replays and UI watches spool frames and `pointer.jsonl` into
`G9_HOME/runs/<runId>/`, capped by `settings.evidence` (3000 frames per run by default; beyond a cap
frames are counted, not written). Audio/desktop capture would need another implementation and consent
model; do not assume every capture API has the same lifetime or visibility rules.

## External task systems stay agent-owned

The browser tool produces portable structured issues, attachments, HAR, and
reproducible test steps. The connected AI agent normally already has the right
GitHub/Jira/Azure/Linear connector and should file from that evidence. No
vendor-specific tracker client or token handling is implemented here; keeping
it out preserves the zero-dependency core and avoids duplicating the agent.

## MCP surface

Two grouped tools, keeping `constraints-input.md` §4.4's discipline: `browser_recording` (list/get/status/start/stop/replay/
assert/update/delete/export/import/export_test/export_spec/import_spec/calibrate/approve/known_world/
signature/suggest/calibrate_humanize) and `browser_issue` (list/get/create/update/delete/screenshot/
attach/attachment/video_start/video_stop/video_status). v2 added `engine` and `humanize`/`seed` to
replay — `engine:"launched"` opens the recording's start URL in a launched engine when needed and
reports `ranOn` — and `calibrate_humanize`, which fits a profile from one or more recordings' input
samples; with `name` it is saved where unattended runs look it up (a profile fitted on a launched
engine is not installed into the extension's store, `gaps.md` §8.2).
