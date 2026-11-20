# Testing a mobile app: the device QA bridge

`g9 run --platform <name>` replays flows on a phone or tablet through a QA bridge the APP implements: an HTTP listener in
test builds. The protocol is `docs/DEVICE_BRIDGE.md` (binding); the runner side `runner/drivers/device.mjs`; the project
side the `devices` key of `g9.project.json` (`project-file.md`) and `runner/README.md` "Devices".

## What the app implements

- **Test builds only.** The bridge can tap, type and read the app's data; a production build must not contain it.
- An HTTP/1.1 listener on the device's loopback (default port 8799), reached with `adb forward`; nothing is exposed to the
  network unless the bridge is signed (protocol 2: requests carry a signature the bridge checks).
- `GET /qa` answers the hello within 5 s; `POST /qa` takes `{ command, args, timeoutMs, leaseId? }` and answers
  `{ ok, result }` or `{ ok: false, error }`.
- The commands it needs: `qa.selftest` (every check that would fail silently in production is a named check here),
  `qa.ping`, `qa.capabilities`, a lease (one runner per device), `ui.*` (snapshot, find, waitFor, waitIdle, tap, type,
  dismissOverlay, selectItem, setValue, tapPopupButton, longPress, swipe, screenshot), `app.busy`, `db.probe` (named,
  read-only questions about the app's data), optional `map.*`, `flow.record.harvest`, `oracle.list`. An unknown command
  fails with the bridge's own error; a flow declares what it needs so an older build SKIPS it.

## Addressing and honesty

- Controls are addressed by a stable automation id (`Page.Control`), never coordinates or text; a recycled list row by the
  list and the row's data (`selectItem`); a popup button by its caption.
- A bridge that invokes a control's command proves the command, not that a finger could reach the control: such runs are
  labelled `gray-box`. A bridge that injects a real touch at the measured centre says so (`ui.tap:real-touch`), and a
  covered or off-screen control then fails, as it would for a person.
- `DERAILED:` — a flow that ends up off its path (an unexpected screen) stops with the screen it found, never wanders on.

## Practice from a field app

- Put every invariant the app can check about itself into `qa.selftest` and run it before each flow; selftest hints in
  `g9.project.json` turn known failures into instructions ("the first sync has not finished yet").
- Probes answer data questions the UI cannot show reliably (a row count, a pending-upload count) — read-only, named.
- A device under test belongs to one runner at a time (the lease); a phone shared with people is used only with their
  go-ahead, and its screen is turned off afterwards.
