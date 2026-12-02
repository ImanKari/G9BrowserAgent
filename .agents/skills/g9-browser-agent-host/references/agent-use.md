# Using G9BrowserAgent as an agent: the rules that matter

The MCP server sends its own core instructions and topic guides; this is what a project's agents must also respect, and
the habits that make browser work reliable. Every tool and argument: `docs/REFERENCE.md` "The 15 tools", or
`browser_status guide:"tool:<name>"`.

## Before the first call

- **Ask before driving a person's own browser** (Engine 1): it holds their sessions. Prefer Engine 2 for anything that does
  not need their sign-in. A project may forbid browser work on some products entirely — read the project's rules first.
- Start with `browser_status` (who else is working, what you own, whether Stop is pressed), then the guide for the work:
  `browser_status guide:"<topic>"` — start, perceive, act, waiting, console, network, debug, sharing, background,
  stealth, recording, issues, limits.

## Perceive, act, verify

- Read with `browser_snapshot` (refs `[ref=eN]`, scopes, filters, diffs) — cheaper and more exact than screenshots; act by
  ref or by role + name, never by a guessed CSS selector.
- **A dispatched action is not a delivered action.** Every result carries `delivery`; anything but `delivered` is unproven:
  check the page before relying on it, and never blindly repeat a state-changing action.
- A call that timed out may still have run: `browser_status calls:true` before repeating it. Long JavaScript:
  `browser_console evaluate job:true`; long waits in steps of at most 60 s.
- **A wait names every way the step can end, failure included** (guide `waiting`): `anyOf` / `failText` for the error the
  page may show, `settled` for a reply that streams in (no site selector needed), `navigated` for a click that changes the
  URL. Prefer the page's own state to a guessed selector; a wait that gives up says what the page shows.
- Saving an image or file the page made (blob:, canvas): `browser_network action:"fetch"` with its ref, not a download.
- A hidden or covered tab in the person's browser can drop input: bring it to the front (`focus:true`) before clicking.

## Sharing the daemon with other agents and the person

- Your first state-changing call on a tab claims it; a tab another agent owns is refused. Take one over only when the person
  asks.
- If the person pressed Stop, every tool but `browser_status` fails: stop and tell them.
- Never approve a recording, baseline or known-world change on your own initiative: approval is the person's act.
- When the task is done: `browser_tabs action:"finish"` — releases your tabs; the last agent's finish detaches the debugger
  from the person's browser (the "being debugged" bar goes away).
- Then clean up, always: close the tabs and launched browsers you opened, and delete every temp file, temp `G9_HOME`,
  test profile, download and Docker container, image or volume the task made. Leftovers fill the disk.

## Evidence and issues

Capture a defect with `browser_issue` (URL, previous page, console tail, failed requests, viewport, screenshots, files, tab
video) and write the ticket from it, instead of asking the person to repeat what happened. Ticket systems stay the agent's
job: G9BrowserAgent keeps the evidence, not the tracker.

## In a QA workflow

- A run the person should see happens in their browser or a live view; an unattended check runs on Engine 2.
- Say what you checked and how, in the person's language; a result you could not verify is reported as unverified.
- Flows worth keeping become regression tests (`flows.md`); one-off exploration does not.
