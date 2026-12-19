# The device QA bridge protocol

What an app implements so that `runner/g9.mjs --platform <device>` can replay FlowSpec flows on a phone or
tablet. The runner side is `runner/drivers/device.mjs`; which apps exist is the project's data
(`g9.project.json` `devices`, read by `lib/devices.mjs`, described in runner/README.md "Devices").

The bridge belongs in **test builds only**. It can tap, type and read the app's data; a production build
must not contain it.

## Transport

An HTTP/1.1 listener inside the app, bound to the device's loopback on one port (default **8799**, a
platform's `port` overrides it). The runner reaches it with `adb forward tcp:<port> tcp:<port>`, so nothing
is exposed to the network. (A signed bridge may listen on every interface: «Signed bridges».)

| Request | Body | Answer |
|---|---|---|
| `GET /qa` | — | the hello (below), within 5 s |
| `POST /qa` | `{ "command", "args": {}, "timeoutMs", "leaseId"? }` (JSON) | `{ "ok": true, "result": {…} }` or `{ "ok": false, "error": "…" }` |

- `timeoutMs` is on the request ROOT: it is the command's own budget. The runner waits `timeoutMs + 5 s` for
  the HTTP answer.
- When the hello says `tokenRequired`, every POST carries `x-qa-token: <token>`; a wrong token is HTTP 401.
- When the hello says `signatureRequired`, every request is signed instead (below, «Signed bridges»).
- Once a lease is taken (`lease.acquire`), every command carries its `leaseId`; a command without the current
  lease is refused while another runner holds the device.
- An unknown command answers `ok: false` with an error that contains `unknown command`.

### The hello

```json
{ "ok": true, "service": "shop-qa-local", "environment": "Development", "tokenRequired": false,
  "package": "com.example.shop.next" }
```

`package` (or `app`, when it is an application id) names the app. When the runner was told which package must
own the port, a hello naming another one is refused before any command.

### Signed bridges (protocol 2)

A bridge may refuse every command that is not signed. Its hello then says so:

```json
{ "ok": true, "protocol": 2, "app": "com.example.shop.next", "kids": ["lab-1"], "signatureRequired": true,
  "deviceTime": 1762171200000 }
```

The app holds only PUBLIC keys; the runner signs each request with the matching private key (ECDSA P-256,
SHA-256) in four headers:

| Header | Value |
|---|---|
| `X-G9P-Kid` | the key id (one of `kids`) |
| `X-G9P-Ts` | unix milliseconds (the runner corrects for the device clock from `deviceTime`) |
| `X-G9P-Nonce` | base64url of 16 random bytes; a nonce is accepted once |
| `X-G9P-Sig` | base64url DER signature of `"g9p2
" + app + "
" + ts + "
" + nonce + "
" + METHOD + "
" + path + "
" + hex(sha256(body))` |

A refusal is HTTP 401 with `{ ok: false, code }`: `SIG_MISSING`, `UNKNOWN_KID`, `CLOCK_SKEW` (the answer carries
`deviceTime`; the runner corrects and retries once), `SIG_INVALID`, `REPLAY`. A signed bridge may listen beyond
loopback, because nothing unsigned gets through.

Where the runner finds the key — never in the project file itself, only WHERE it is:

```json
"devices": { "shop-next": { "signing": { "kid": "lab-1",
  "key": { "file": "…", "windows": "<Credential Manager target>", "macos": { "service": "…", "account": "…" } } } } }
```

`G9_SECRET_DEVICE_SIGNING_KEY` (PEM or base64 PKCS#8) wins over the profile, and `G9_DEVICE_SIGNING_KID` names that key
(a lab machine's own key; without it the profile's kid is used). The key is never printed or written
by the runner. A bridge that requires signatures with no key configured fails the run at connect, with a message
that names the missing setting.

### Off the path: `DERAILED:`

An error that starts with `DERAILED:` means the app has left the path every flow assumes (its crash screen,
a fatal error popup). The runner stops the flow at once instead of waiting out step budgets. A bridge may
also refuse actions while such a screen is up. The runner independently checks the screen for the
platform's `errorScreens` prefixes and checks that the app's process is alive.

## Commands

| Command | Args | Result | Used for |
|---|---|---|---|
| `qa.selftest` | — | `{ verdict: "PASS"\|"FAIL", checks: [{ name, ok, detail? }] }` | run before anything else; every check that fails silently in production code should be a named check here |
| `qa.ping` | — | `{ build? , versionName? }` | the report's provenance; `requires.minBuild` |
| `qa.capabilities` | — | `{ features: [], commands: [] }` | `requires.features`; `ui.tap:real-touch` marks a bridge whose taps are real touches |
| `lease.acquire` | `{ owner, ttlSeconds }` | `{ leaseId }` | one runner per device |
| `lease.release` | `{ leaseId }` | — | |
| `ui.snapshot` | `{ maxNodes? }` | `{ nodes: [{ automationId, … }], nodeCount, tree }` | the `aria` oracle; the off-path check |
| `ui.find` | `{ automationId }` | `{ value?, text?, bounds? }` | `visible`, `value`, `onScreen` |
| `ui.waitFor` | `{ automationId, timeoutMs }` | — | `navigate` (wait until that screen is shown) |
| `ui.waitIdle` | `{ timeoutMs }` | `{ idle }` | after every action (asked in slices of ≤5 s for 30 s or the step's longer `waitBudgetMs`; a refusal mid-wait is a warning); the `idle` oracle |
| `app.busy` | — | `{ reasons: [] }` | names what kept the app busy when `idle` failed |
| `ui.tap` | `{ automationId }` | — | `click` |
| `ui.type` | `{ automationId, value }` | — | `type` |
| `ui.dismissOverlay` | — | — | `dismiss` (close the top dialog or sheet) |
| `ui.selectItem` | `{ automationId, itemId?, idField?, text? }` | — | `selectItem`: a row of a virtualized list by its data |
| `ui.setValue` | `{ automationId, value }` | — | `setValue`: a picker, date, wheel or switch |
| `ui.tapPopupButton` | `{ text }` | — | `popupButton`: a button of the open popup by its caption |
| `map.tapFeature` | `{ layer, featureId, idField? }` | — | `tapFeature` (the app's real tap pipeline) |
| `map.zoomToFeature` | `{ layer, featureId, idField? }` | — | `zoomToFeature` |
| `map.longPressFeature` | `{ layer, featureId, idField? }` | — | `longPressFeature` |
| `map.assertFeatureVisible` | `{ layer, featureId, idField? }` | — | the `map` oracle |
| `db.probe` | `{ name, args: [] }` | `{ value }` | the `probe` oracle: a named, read-only question about the app's data |
| `flow.record.harvest` | — | `{ candidates: [] }` | `g9 harvest`: drain the app's passive flow recorder |
| `ui.longPress` | `{ automationId, durationMs? }` | — | (3.8.9) `longPress` |
| `ui.swipe` | `{ automationId?, direction, distance?, durationMs? }` | — | (3.8.9) `swipe` / `scroll`: a finger drag; `direction` is where the finger goes |
| `ui.screenshot` | `{ maxLongEdgePx? }` | `{ base64, width, height }` | (3.8.9) `screenshot`: the window as a JPEG, kept beside the report |
| `oracle.list` | `{ since? }` | `{ last, violations: [{ rule, severity, key, message, count }] }` | (3.8.8) the flow's `noticed`: what the app's own always-awake checks saw while the flow ran — never a step's verdict |

`idField` defaults to `Id`. `bounds` is `{ x, y, width, height, visibleFraction, onScreen, screenWidth,
screenHeight, safeBottom }` in dp, where `onScreen` means fully drawn, unclipped and clear of the system bars
showing now.

(3.8.9) `expectEvent` reads a protocol-2 bridge's `GET /pilot/events?since=0` (Server-Sent Events, `id:` / `event:` /
`data: {seq, t, kind, data}`), signed like a command when the bridge asks for signatures, for the length of a flow
that has such a step.

A bridge implements what its app needs: the map commands only in a map app, `flow.record.harvest` only with a
recorder. A step whose command the bridge does not know fails with the bridge's own `unknown command`, and a
flow can declare what it needs (`requires.features`) so that it is SKIPPED, not failed, on an older build.

## Addressing

Controls are addressed by a stable **automation id** (`Page.Control`), never by coordinates or text. A list's
recycled rows have no stable id: `selectItem` names the list and the row's data. A popup host that renders its
buttons from a description gives them no id: `popupButton` names the caption.

## Honesty

A bridge that actuates a control's command instead of touching the screen proves the command works, not that a
finger could reach the control. Its runs are labelled `gray-box`. A bridge that injects a real touch at the
control's measured centre says so (`ui.tap:real-touch`), and a covered or off-screen control then fails the
step.
