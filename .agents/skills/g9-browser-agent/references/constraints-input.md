# Constraints: the service worker, selectors, input, delivery, tool size

Each constraint exists because the obvious approach fails in a specific, non-obvious way. Do not simplify past one without recording why.

## Contents
- 4. The constraints that shaped the code
- 4.1 The MV3 service worker can be suspended (Engine 1)
- 4.2 Agents are bad at CSS selectors
- 4.3 Synthetic events fail on real applications — and machine-timed ones are a tell
- 4.3a A dispatched event is not a delivered event
- 4.4 Tool definitions are re-sent on every request

## 4. The constraints that shaped the code

Every non-obvious decision traces back to one of these. Do not "simplify" past them.

## 4.1 The MV3 service worker can be suspended (Engine 1)

**Consequence:** no module-level variable in the extension is a source of truth.

- Transient state (refs, capture buffers, pointer position, per-tab tool state) lives in
  `platform.storage.session` (`chrome.storage.session` in the extension: cleared when the browser
  closes). Settings, recordings and issues use `storage.local`; attachment bytes and video frames use
  `platform.blobs` (IndexedDB `g9-attachments`). In the daemon the same calls go to a file-backed
  `storage.local`, an in-memory `storage.session` and file blobs (`daemon/storage.js`).
- `transport.js` pings every **20 s**; an active WebSocket keeps the worker alive while messages flow.
  A 30 s `chrome.alarms` heartbeat revives a worker after an offline period.
- Every listener that must be able to wake the worker is registered synchronously at top level
  (`sw.js`, and the `chrome.downloads` listeners in `platform-extension.js`).
- State mutations go through one promise chain, `state.js serialize()`; `observe.js`, `store.js` and
  `downloads.js` use it too. A function inside `serialize()` must never call another serialized
  function, or it deadlocks (v1.0.5, v1.0.7). (3.4) No step holds the chain longer than
  `WRITE_STEP_MS` (5 s): past it the next write runs while the slow one finishes on its own (its caller
  still gets the real outcome). A stalled storage call used to stop every later write and every reply
  waiting on one — a browser node's extension answered nothing until its container restarted. The
  activity line of a tool call is written after its reply, never before it.
- **A restart must not cost agents their tabs (D-c).** The extension sends a random `instanceId`
  (generated once, `storage.local`) and a `loadId` (`storage.session`: same across worker restarts, new
  after an extension reload or browser restart) plus its open tabs in every hello. The daemon parks a
  disconnected extension for `G9_ENGINE_RESUME_MS` (default 10 min) and gives the same engine id,
  handles, claims and session names back (`constraints-control.md` §4.10). It re-sends `watch` for watched tabs, because live
  streams lived in the old worker. The pointer track (`pointer.js`) is worker memory and is lost on a
  restart; the persisted position survives.

## 4.2 Agents are bad at CSS selectors

**Consequence:** the ref system in `lib/refs.js`.

`browser_snapshot` walks the accessibility tree, assigns `e1`, `e2`… to interactive nodes, and stores
`ref → {backendNodeId, sessionId?}` per tab. `resolveRef` rejects unknown refs and a URL change
(hash ignored); navigation clears refs. A node inside a cross-origin frame carries its child
`sessionId`, and `sessionForNode` looks it up from the table so no call site has to thread it.

**A ref names one element for good (EXT-03, fixed 2026-09-22).** v1 renumbered from `e1` on every
snapshot, so an old ref could silently resolve to another element of a newer snapshot, another agent's
included. Now a snapshot continues the page's numbering (`e1…e30`, then `e31…`), numbers are never
reused on a page, and the last `KEEP_GENERATIONS` (4) snapshots EACH caller took of a page stay
resolvable (`MAX_GENERATIONS`, 16, caps the table across callers). A ref from an older snapshot of your
own, from another page (numbering and history start over when the URL changes) or for a removed element
is refused with "take a fresh snapshot". Retention is per caller because reads are never queued: a
second agent snapshotting every 100 ms used to evict the working agent's refs mid-action (live round 4).
Replay's reserved refs live apart (`withPrivateRefs`).

**Refs are stable per element (3.4).** A snapshot hands an element the ref a kept snapshot of the page
already gave it (`refs.js knownRefs`, keyed by frame session + backend node id); new elements get new
numbers, and a number is still never reused for another element. So a ref lives as long as its element
does (it used to retire after four snapshots of your own), and a `diff:true` snapshot can leave out
everything unchanged: the agent's refs for those elements stay valid.

## 4.3 Synthetic events fail on real applications — and machine-timed ones are a tell

**Consequence:** all input is trusted CDP input (`Input.dispatchMouseEvent/KeyEvent`, `isTrusted ===
true`, the browser's own hit test), at one of three input levels (`lib/humanize.js levelFor`):

- `off` — v1's direct dispatch, event for event (one move, press, release; `scrollIntoView` first;
  12 ms per typed character; a 12-move drag). Kept exactly so flows debugged against it behave the same.
- `human` — curved, Fitts-timed paths from the pointer's last position to a sampled point inside the
  element (never the exact centre), minimum-jerk timing, 8–16 ms sampling, hover dwell, a 60–140 ms
  press hold, **pressure 0.5 while a button is down** (CDP's default 0 was a one-property tell in 50/50
  runs), off-screen targets reached with **wheel notches**, per-key rhythm with the odd corrected typo
  (never in password fields). Humanized pointer events go to the PAGE session in top-level
  coordinates, even for a node in a cross-origin frame — the browser routes them, as it routes a real
  mouse — so there is one pointer per tab. `off` keeps v1's routing through the frame's session.
- `stealth` — `human` minus every shortcut a page can see: no `DOM.focus` (focus is earned by a
  click), no programmatic scroll fallback (fail and say why), no `Input.insertText` unless
  `fast:true`; `clear:true` uses only keys a person would press (select-all chord, Backspace, then End
  and one Backspace per remaining character); `select` = a humanized click, Escape to close the native popup,
  then keyboard selection.

Kept from v1, and still load-bearing:

- `checkObscured()` uses `elementsFromPoint` (plural, so `::after` shields are seen) and treats an
  ancestor on top as an obstruction; `<label>` is the one exception. v2 first compares the point with
  the element's own `getClientRects()`: an element that simply MOVED gets "no longer where G9BrowserAgent measured
  it … nothing was pressed", not an overlay accusation (round-3 fix).
- Typing defaults to per-character key events; `fast:true` uses `Input.insertText` (fine for
  controlled inputs, wrong for masked/filtered fields — v1.0.15). `off`/`human` `clear:true` select
  through the DOM, then delete with a real key, then **verify** the field is empty and throw if not.
- Command chords use `rawKeyDown` without `text`; Shift alone gives `keyDown` with the shifted text.
  Modifier keys carry `location` (1 left, 2 right).
- Explicit `x`/`y` for a humanized pointer must be inside the viewport; outside it the call is refused
  before anything is dispatched (scroll first, or act by ref).
- `perform()` (the dispatcher) keeps an absolute schedule, but an interval that ends in a press,
  release, key or wheel notch keeps at least **80 %** of its planned length, and overdue pointer moves
  are merged instead. Without that, a slow transport (CfT: 35–54 ms per `mouseMoved`) collapsed 60–140
  ms press holds to 1.9–8.1 ms (20/22 CfT runs, live round 2).
- Scrolls return only once the page has stopped moving (a hover or click right after a scroll used to
  aim at stale geometry), and a reach settles before aiming.

## 4.3a A dispatched event is not a delivered event

**Consequence:** the input witness in `tools/interact.js` (v1's EXT-01 defect is fixed; the v1
`ReferenceError` account in `CHANGELOG.md` is history).

- **Armed first, in G9BrowserAgent's world.** Before any input goes out, a trusted-events-only capture listener is
  armed in the isolated world `g9` — ON the target element when there is one (`callInWorld`), so the
  page can say *where* the event landed, else on the frame (and attached cross-origin frames, for keys).
  If it cannot be armed, nothing is dispatched: "G9BrowserAgent does not act without a way to tell".
- **Timed from the end of dispatch.** The page is armed with a 10-minute safety net; after dispatch
  `settle()` re-times the verdict to `WITNESS_TIMEOUT_MS` (1.5 s) from that moment. v2.0's first
  witness timed out from arming: an Engine 2 click whose dispatch took ~64 s on a throttled tab was
  reported "not delivered" after 85 s although the page had it (live round 2, 3/3). If the safety net
  does fire, the page answers `expired`, which reads as "cannot tell", never as "not delivered".
- **Presses are witnessed by `pointerdown` OR `mousedown`**: a page that cancels `pointerdown` gets no
  `mousedown` by the Pointer Events spec, and that delivered click used to be reported lost.
- **An outcome outranks events:** typing verifies the field's value (`verify`).

The delivery states, and how each reaches the agent:

| State | Meaning | Returned or thrown |
|---|---|---|
| `delivered` | the target (or, untargeted, the frame) received a trusted event of the expected kind, or the outcome was verified | result `delivery:"delivered"` |
| `indeterminate` | no verdict (the document was replaced mid-action — usually the action took effect; a lost handle; the safety net) | result `delivery:"indeterminate"` + `deliveryNote`; the action is NOT repeated |
| `missed` | the event reached the page at ANOTHER element (`hit` names it, with coordinates) | thrown; never retried — whatever that element does may have happened |
| `not-delivered` | nothing reached the page; or the tab is HIDDEN and nothing was sent | thrown |
| `partial` | the tab became hidden part-way: `sent`/`of` input events went out, the page's measured scroll delta is reported, an accepted event may still land later; a click whose button went down is `partial`, one with no press is `not-delivered` ("a click NOT made") | thrown |

`runTool` puts the state at the start of the error text — `[delivery: missed; hit <div#x>] …`,
`[delivery: not-delivered; tab hidden] …`, `[delivery: partial; 3 of 12 input events sent; tab hidden] …`
— because every relay keeps only the text; the daemon protocol also carries `delivery`, `hit`,
`hidden` as fields (DAEMON_PROTOCOL §3/§4), and the shim's MCP error shows the tagged text.

**Hidden pages.** Every input action first asks the page's `visibilityState` (one round trip, in G9BrowserAgent's
world). A hidden page gets nothing: pointer and wheel input measurably does not arrive; key events
would (10/10 hidden pages, live round 3), and refusing them is G9BrowserAgent's **policy** — nobody can see what
they do, and a type's focus click would be lost. The message names the agent's own remedies:
`browser_tabs action:"focus"`, `"popout"` (keep it un-minimized) or `"handoff"`. Reads keep working on
hidden tabs; screenshots of a background or off-screen tab took 44–487 ms, but on a minimized window
`Page.captureScreenshot` gave no answer within 5 s (matrix, live round 3). On a launched **headless** engine, a tab behind a page-opened tab is first
brought to the front (`platform.tabs.ensureFront`); headed engines and the extension never rearrange
windows, they report.

## 4.4 Tool definitions are re-sent on every request

**Consequence:** 15 grouped tools, not ~50 flat ones: `browser_status`, `browser_engine` (new in v2),
`browser_tabs`, `browser_snapshot`, `browser_interact`, `browser_navigate`, `browser_inspect`,
`browser_console`, `browser_network`, `browser_diagnose`, `browser_screenshot`, `browser_emulate`,
`browser_dialog`, `browser_recording`, `browser_issue`. Each takes an `action`/`what` discriminator;
new capabilities become actions, not tools. `setup/selftest.mjs` asserts 15 (`tools/list`, and through
the v1 forwarder). Token counts depend on the schemas, model and client; no benchmark is maintained.
3.4 kept the count at 15: snapshot options, `inspect find`, predicate/ref waits, evaluate jobs,
`network fetch`, screenshot `savePath`, `tabs keep_awake` and `recording batch` are all arguments or
actions of existing tools. Results are compact by default (`mcp/mcp.js`: JSON without indentation, a
`tree`/`text` as a plain-text block of its own).

**(3.11) What `tools/list` sends is generated and compact; `TOOLS` stays the full source.** A field report measured
the fifteen definitions at ~14,100 tokens in every session of every agent with the server configured, browser or not.
`mcp/tools.js wireTools()` sends a brief per tool (`BRIEFS`: ≤ 460 characters, still its pitfall and guide) and a
short phrase per argument (a `BRIEFS` entry, else `autoBrief`: the first clause of the full text; nothing for
`tabId`, `session`, `x`, `y`…; no descriptions nested in items). The rare arguments in `ADVANCED` are not advertised
but still ACCEPTED (`unknownArguments` reads `TOOLS`); the brief says `+N rarer arguments: guide:"tool:<name>"`, and
that reference prints every word of `TOOLS`. Measured on 3.11.0: ~5,800 tokens; `guides.test.mjs` pins ≤ 6,000 and
checks that every advertised argument is real with the same enum and default, every hidden one is accepted and in
the reference, every `BRIEFS` key is real. **Adding an argument:** the full text goes in `TOOLS`; a `BRIEFS` entry
when its first clause does not stand alone, or `ADVANCED` when it is a tuning knob; name it in the guide for that
work; and a line in `daemon/skew.js ARGUMENTS_SINCE` (`working.md`).
