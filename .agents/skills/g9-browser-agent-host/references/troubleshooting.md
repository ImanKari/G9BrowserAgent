# Troubleshooting for projects using G9BrowserAgent

The full table is `docs/REFERENCE.md` "Troubleshooting"; what works in which window state, measured, is its "What works in
which state". The cases projects meet first:

| Symptom | Cause | Fix |
|---|---|---|
| Clicks "succeed" but nothing happens | a hidden or covered tab of the person's browser drops input; the result's `delivery` says it | `focus:true` before acting; check `delivery`; or use Engine 2 |
| "Tab owned by another agent" | another agent's claim | wait for its `finish`, or ask the person to hand it over |
| Every tool fails but `browser_status` | the person pressed Stop | stop and tell them |
| A wait runs for minutes | a condition that can never come true, or only the success case was named | name every way the step can end: `anyOf`, `failText`, `settled` (guide `waiting`); a timed-out wait says what the page shows |
| A screenshot fails with `capture_stuck` / `capture_broken` | the tab, or the whole launched engine, stopped producing frames | `capture_stuck`: close and reopen the tab; `capture_broken`: launch a fresh engine (`profileFrom`), never stop a shared one |
| A download never finishes (`.crdownload`) | the browser did not finalise it, a Save As, or the automatic-downloads permission | read `stuck.hint`; `browser_network action:"fetch"` with the element, or `recoverPartial:true` |
| `extension_page`: another extension's popup refused | other extensions' pages are opt-in | the owner adds its id to `controlExtensions` (settings, never an agent); Engine 1 also needs a launched engine or the node switch |
| An error ends "This tab is in the extension vX while the daemon is vY" | the person's extension is older than the daemon | reload the extension (`chrome://extensions`) or update it |
| A launched Edge never starts after an Edge update | the browser's compat relaunch | update G9BrowserAgent; `auto` falls back to Chrome |
| A launched profile is signed in to a work account by itself | Edge implicit sign-in | `docs/INSTALL.md` "Edge implicit sign-in" |
| A scheduled run did nothing overnight | the user was logged off, or a policy throttled the background window | `docs/INSTALL.md` "Unattended machines", "Background policies (HKCU)" |
| Every flow SKIPPED | an unmet `requires` or a missing secret | read the preflight lines; give the run its data file or `G9_SECRET_<NAME>` |
| A device flow fails at once with `unknown command` | the app's bridge is older than the flow | declare `requires.features`; update the test build |
| A replay reports drift after a harmless deploy | an unnormalised route or a volatile value | `urlNormalizers`; `g9 calibrate`; the person approves the new known world |
| The installer is blocked | the installers are not code-signed | SmartScreen "More info → Run anyway", Gatekeeper "Open" once (`docs/INSTALL.md`) |

Report a tool that is missing or misbehaving with `browser_issue action:"feedback"` while the suggestions box exists.
