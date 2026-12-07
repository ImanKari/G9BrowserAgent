# Regression memory: signatures, the known world, surprises

## Contents
- 8c. Regression memory — signatures, the known world, and surprises
- The problem it answers
- The pieces
- Normalisation is the whole game
- Both directions, and the one people forget
- Confirmation, because one sighting is not drift
- Calibration replaces hand-written masks
- Only a human approves
- Visual: three levels, and why `layout` is the default
- Semantic (`aria`) baselines
- Network pinning
- The verdict
- Late evidence after the last step (v2)
- Evidence attribution is by identity, never by clock
- Cost control
- What deliberately did NOT happen

## 8c. Regression memory — signatures, the known world, and surprises

Added in v1.6.0. This is the largest single addition since the recorder, and the
reasoning matters more than the code.

## The problem it answers

Everything in `recorder.md` §8b makes a recorded flow *survive* change. None of it notices
change that nobody wrote an assertion for — and that is where real regressions
live. A flow can pass every assertion it has while the page starts throwing a
console error, stops making a request, or loses a control from a screen the
assertions do not mention.

So the question is inverted: instead of "did the expected thing happen?", each
run also asks **"did anything happen that has never happened before?"**

## The pieces

| File | Role |
|---|---|
| `lib/signature.js` | Build a run's signature; merge approved runs into a known world; detect surprises; calibrate volatility |
| `lib/flowspec.js` | The portable, canonical, Git-diffable form of a flow |
| `tools/netpin.js` | Serve the network from a HAR so the backend stops being a variable (3.13: exact query values first, then keys; binary bodies; child sessions; strict = nothing live) |
| `tools/replay.js` | Collects the evidence, builds the signature, runs the comparison, classifies the verdict |
| `daemon/evidence.js`, `engine/manager.js` | On Engine 2: the replay's evidence run (`engine.json`, frames, pointer track, `result.json` with verdict, warnings, steps and surprise count) |
| `runner/` | Drives all of it with no agent present — through the shim and the daemon, like any agent; a launched engine by default |

## Normalisation is the whole game

A signature containing a GUID, a timestamp or a row id differs on every run, so
everything is a surprise and the feature is noise. `normalizeText` and
`normalizeUrl` reduce run-specific values to visible placeholders *before*
anything is compared — `POST /api/task/{uuid} 2xx`, not the raw URL. Both
failure modes here are silent (too little normalisation → noise, too much →
blindness), which is why the placeholders appear in the output a human reads.

Two deliberate non-decisions:

- **Query VALUES are dropped, query KEYS are kept.** `?page=2` and `?page=3` are
  the same operation; `?page=2&debug=1` is not.
- **Small numbers are NOT normalised.** Collapsing every digit would also hide
  `level=2` becoming `level=3`. A live counter therefore *does* differ between
  runs — and that is exactly what calibration is for, rather than something to
  paper over in the normaliser.

## Both directions, and the one people forget

- **new** — something appeared that never appeared. Usually a regression.
- **missing** — something that happened on EVERY previous run did not happen.
  A request that always fired and now does not is a button that no longer does
  anything, and there was never an assertion for it.

Severity is opinionated: a new error (console error, 4xx/5xx, unexpected dialog)
is a failure; a universally-missing operation is a failure; a new or missing UI
node is a *warning* by default, because real products add and remove controls
constantly and treating that as a failure trains people to ignore the tool.
`sensitivity.surprise: "fail"` raises it per flow.

## Confirmation, because one sighting is not drift

The accepted rule in drift detection is that a single new failure is not drift —
a pattern of them is. `classifySurprises` requires the same surprise in 2 of the
last 3 runs before it reaches its declared severity; below that it is reported
at warning strength with its evidence attached. Without this, every transient
blip files a ticket and the tool is muted within a fortnight.

## Calibration replaces hand-written masks

`action:"calibrate"` runs the flow twice on the same build and marks everything
that differed as volatile. Whatever changes when nothing changed is noise by
definition, and this is the cheapest correct mask there is.

This matters because hand-masking is the documented way visual suites die:
teams tighten thresholds and mask dynamic regions until the tool only catches
regressions in the parts nobody masked. A calibrated mask only ever excludes
what was *proven* unstable.

Calibration refuses to run on a failing flow. Calibrating a broken run would
mark the breakage itself as noise — the single worst thing this feature could do.

## Only a human approves

`approveKnownWorld` is the one path that grows the known world, and nothing
calls it automatically. The single exception is `seedKnownWorld`, which creates
a first known world where there is none — it can never overwrite an approved
one. An automatic merge would write a real regression into the baseline as
normal, which is silent self-healing wearing a different hat.

## Visual: three levels, and why `layout` is the default

1. `luma-32x32-v1` fingerprint — 1KB, inline, a prefilter. Unchanged, because
   every existing recording carries one.
2. `edge-64x64-v1` structure map — a binarised gradient. Blind to colour, font
   smoothing and copy is the design goal, not a guarantee: changed contrast or text can alter
   edges too. This is what `mode: "layout"` compares to detect movement, clipping and overlays.
3. The full PNG — an attachment (IndexedDB in the extension, a blob file under `G9_HOME/store/blobs/` on
   a launched engine), for a human. Never compared.

An old baseline has no structure map, and `compareVisual` throws rather than
silently falling back to `strict`: a comparison the caller did not ask for is a
lie about what was verified.

## Semantic (`aria`) baselines

The accessibility tree, refs stripped and values normalised, stored as a line
list. It is less sensitive to restyling, but role, accessible-name, copy and state changes can alter
the tree. Balanced numeric-only substitutions are paired as data changes and reported as warnings;
the paired counts must match, so adding/removing rows is still structural. Tolerance defaults to zero.

The Playwright export writes `toMatchAriaSnapshot()` and lets Playwright own its
own snapshot file rather than translating our normalised form into their YAML;
a translated snapshot that never matches is worse than no snapshot.

## Network pinning

`Fetch` interception, matched on **method + normalised URL**, first unconsumed
entry wins. Request bodies are not matched on — that needs a normaliser per API
and is the kind of cleverness that fails silently.

The normalised URL retains origin/path and sorted query **keys**, but ignores query values.
Different payloads or query values can therefore consume the same ordered response queue. Body and
entry caps also apply. Live-versus-pinned comparison narrows a diagnosis; it is not proof that all
remaining variation belongs to the frontend.

Every path in `onRequestPaused` ends in exactly one of `fulfillRequest`,
`continueRequest` or `failRequest`, including the catch-all: a paused request
that is never answered hangs the tab forever, so a bug in that file must not be
able to freeze the page.

Unmatched requests pass through by default and fail under `strict: true`. Strict
is the honest setting for a test claiming to be hermetic, and it is opt-in
because one un-recorded font should not look like a product bug.

## The verdict

`PASS` · `PASS_WITH_WARNING` · `SURPRISE` · `FAIL_PRODUCT` · `FAIL_AUTOMATION`.

`FAIL_AUTOMATION` is decided from the *wording* of the step error
(`AUTOMATION_FAILURE` in `replay.js`) because those two outcomes have different
owners: one is a bug, one is a broken test, and filing the second as the first is
how a QA system loses its audience. That pattern list (`AUTOMATION_FAILURE_PATTERNS`) is a heuristic and
will need extending as new failure sentences are written — keep it beside the messages it
matches.

## Late evidence after the last step (v2)

The same replay on an unchanged page used to count 3, 3, 2, 3, 3, 3 surprises in six identical runs
(desktop render check, live round 3): the page logged an error and fired a failing request just after
the final click, sometimes before the signature was built and sometimes after. Replay now waits,
bounded (500 ms of quiet, 2 s cap), for new console entries and requests after the last step, attaches
what arrived to that step, and reports `settledAfterLastStep`. A page that never goes quiet costs only
the cap. The quiet window opens only once a poll has seen no request in flight (`pending === 0`):
`pending` is a level, not an edge, and until 2.0.2 the window could open from the last poll that still
saw a request running, so a late response and its status could be missed (`CHANGELOG.md` 2.0.2).

## Evidence attribution is by identity, never by clock

Console entries carry a monotonic `seq` and requests carry an id, so "what
happened during this step" is a set difference against a watermark taken at the
start of the run. Filtering by timestamp quietly mis-assigns everything on a
slow page. The watermark is *recorded*, not cleared — a replay must not destroy
the console history a human is reading.

## Cost control

`signature: "lite"` (the default) captures network and console for every step
and the accessibility tree only at assertion steps and the final step.
`getFullAXTree` is the most expensive thing replay can ask for, and taking one
after every step of a forty-step flow doubles the run for evidence nobody reads.
`"full"` is what calibration uses, because calibration needs the UI layer.

## What deliberately did NOT happen

- **No new tool for regression memory.** Pinning went into `browser_network` and the
  known-world actions into `browser_recording`. `constraints-input.md` §4.4's budget is spent on tool
  *definitions*, which are re-sent every request; actions are free. (v2's fifteenth
  tool, `browser_engine`, exists because launched browsers are a new noun, not a new
  action on an old one.)
- **No signature in a tool result.** A full signature is kilobytes of normalised
  evidence. `includeSignature` is an internal flag for calibration; the agent
  gets counts and surprises.
- **No automatic approval, no automatic baseline update, no automatic locator
  repair.** Same rule, three places.
