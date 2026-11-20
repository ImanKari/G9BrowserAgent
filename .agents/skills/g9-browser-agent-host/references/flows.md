# Flows: recording, replay, the known world, approvals

A flow is a recorded or written sequence of steps (a FlowSpec) that replays as a regression test, on the web or on a
device. The design and its reasons: `.agents/skills/g9-browser-agent/references/recorder.md` and `regression-memory.md`;
the user-facing detail: `docs/REFERENCE.md` "Recording, replay and the known world".

## From a recording to a test

1. Record in the side panel or through `browser_recording` (an agent may record; only the person approves).
2. Steps find their element after a redeploy by more than one locator (role and name first, never a lone CSS path).
3. Replace typed values with data parameters, passwords with `{{secret:<name>}}` (`project-file.md`).
4. Add assertions the flow exists for (a text, a value, a URL, a response), not just "it did not fail".
5. `g9 calibrate` runs the flow twice and learns what is volatile (clocks, ids) instead of hand-written masks.
6. Approve the first known world (network signature, `aria` baseline, `layout` visual level by default).

## What a replay judges

- **The known world**: the requests a flow makes, normalised (ids collapsed, your `urlNormalizers` applied); a new or
  missing request is a surprise, confirmed by a second sighting before it is called drift.
- **Semantic baselines** (`aria`) and **visual** levels (`layout` is the default; pixel levels only where pixels matter).
- **HAR pinning**: record the real backend once, then replay against the recording for a backend-free run.
- A verdict names what changed and attributes evidence by identity, never by clock.

## Approvals

Only a person approves a new baseline or known world — in the panel or the desktop app's approval view; nothing approves on
a timer or in bulk. An agent reports what changed and asks.

## Where flows live

In the product's repository (a flow library per project and site), beside `g9.project.json`, with the approvals and
baselines that travel with them. Device flows sit in the platform's folder (`devices.md`). Review flow changes like code.

## Writing flows that last

- One user goal per flow; suites order flows (`order`) and stop on a failure that makes the rest meaningless (`stopOn`).
- Declare what a flow needs (`requires`: features, a minimum build, secrets) so an older build SKIPS it loudly instead of
  failing.
- Never click what `destructiveActions` names in an exploratory run; a flow that deletes data creates it first.
