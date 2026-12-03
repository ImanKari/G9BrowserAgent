# Working in G9BrowserAgent

The rules of every change. A change that is not recorded did not happen. The constraints (`constraints-input.md`,
`constraints-control.md`) exist because the obvious approach fails in a specific, non-obvious way: do not simplify past
one without recording why.

## Contents
- Every change
- Adding a tool, agent-facing text
- Platform rules
- Testing safely
- Git, versions, releases
- The boundary
- Keeping the knowledge true

## Every change

1. Make the change.
2. Add an entry at the top of `CHANGELOG.md` — date, version, what changed, why, and the bugs found and fixed: that history
   is more valuable than the diff.
3. Update the reference that owns the topic (architecture, components, gaps). When a signature or a message changes,
   update `docs/ARCHITECTURE_V2.md` (binding: module boundaries and signatures) or `docs/DAEMON_PROTOCOL.md` (the wire) in
   the same change; `docs/STEALTH.md` and `docs/HUMANIZE.md` when their behaviour changes; `docs/REFERENCE.md`, `README.md`
   and `README.fa.md` when what a user sees or does changes.
4. **Bump the version on every change** (decision D12) — that is how the owner knows a reload took effect. One string in
   `package.json`, mirrored in `extension/manifest.json`, `desktop/package.json`, `desktop/package-lock.json` and `server.json` (the MCP Registry entry);
   `setup/unit/version.test.mjs` compares them with each other and with `lib/version.mjs` (no test pins a literal number).
5. Run what the change needs (`testing.md`): `npm run check` runs the offline checks the changed files reach and names the
   live suites the change calls for; run those (`--live`) for input, perception, launching or the seam, and before a
   release; `npm run check:all` before handing over a change that touched several areas; the installer build
   (`cd desktop && npm run build:win && npm run test:packaged`) only for a change in `desktop/` or a build the owner will
   install. A new module no check reaches fails `check.test.mjs`: add it to a check's `reads` or to NO_CHECK in
   `setup/check-plan.mjs`. Before a step that takes more than a minute, say what it is and how long it should take.
6. If you remove a deliberate omission (`gaps.md`, `gaps-platform.md`), say so and explain what changed.

## Adding a tool, agent-facing text

- Prefer a new ACTION on an existing tool: definitions are re-sent with every request (`constraints-input.md` §4.4).
- A new tool needs: `TOOLS` in `extension/tools/index.js` (or `daemon/router.js` for a daemon-answered tool), its schema in
  `mcp/tools.js`, its read-only classification (`isReadOnly`, which ownership and queues depend on), its deadline in
  `timeoutFor` if it can run long (`desktop/lib/daemon-client.mjs` mirrors that table; `daemon.test` checks they agree),
  the README and `docs/REFERENCE.md` tool tables, the component reference here, and the count in `setup/selftest.mjs` —
  updated last, deliberately, not reflexively.
- **Agent-facing text is layered** (`mcp/guides.js`): the core (`INSTRUCTIONS`) stays under 2,048 characters and holds only
  what an agent must never miss plus the guide index (clients cut server instructions at 4,096, older ones at 2,048); a
  tool description stays under 700 characters (what it is for, its one pitfall, its guide); everything else goes into the
  topic guide, per-argument detail into the schema. `setup/unit/guides.test.mjs` enforces the sizes and that every tool,
  action and topic a guide names exists. A capability is not finished until its guide explains it.
- **(3.11) An argument has three homes:** its full text in `mcp/tools.js TOOLS` (the per-tool reference prints it), its
  short wire form (`BRIEFS`, or `ADVANCED` for a tuning knob — `constraints-input.md` §4.4; tools/list ≤ 6,000 tokens),
  and a line in `daemon/skew.js ARGUMENTS_SINCE` for the release that adds it (how a call relayed to an older extension
  names the argument it does not know). A rule an agent must never miss goes in the error or result text too: agents do
  not read guides reliably.

## Platform rules

- Code in `extension/tools/`, `extension/humanize/` and the shared `extension/lib/` uses no `chrome.*`, no `node:` imports
  and no other platform API: it goes through `platform.js` (rule R2; `seam.test.mjs` checks it).
- No npm dependencies outside `desktop/`.
- G9BrowserAgent's page code runs only in the isolated world `g9` — the one exception is `browser_console evaluate` (rule
  R4); the live tests compare the page's main world before and after.
- Electron is the shell, never an engine (D4, R5).

## Testing safely

A temp `G9_HOME`, temp profiles, random ports in 18000–18999 (never 8765, never an OS-chosen port), never a person's browser
profile, registry or MCP client configuration, no on-screen windows, and kill only processes the test started.

**Clean up at the end of every task, always** (owner's rule, 2026-12-03: leftover temp folders, test profiles and Docker
test images once filled drive C: and crashed the machine). Before the report, remove everything the task created: temp
`G9_HOME`s and profiles, downloaded browsers and packages, `npm pack` tarballs and install folders, clones, build outputs
outside the repository, Docker containers, images, volumes and build cache made for a test (`docker rm`, `docker rmi`,
`docker volume rm`, `docker builder prune`), and the processes the test started. Say in the report what was removed; a
leftover that must stay (a cache a later step needs) is named with its path and size.

**On a server, nothing temporary stays** (owner's rule, 2026-12-03: a server reached 94 % disk from build leftovers).
After every publish, remove every temp file, staging folder, old image and build cache the publish made on the
server. Keep only the image the containers run plus one previous (the rollback); the pinned base image stays (the node's
layers share it, so removing it frees nothing and the next build would pull 4.7 GB again). A server's own update script
does the same at its end (`release.md`, "Browser nodes on a server").

## Git, versions, releases

- Work on `main`, no branch, no pull request; `git pull --rebase` before every push; commit as soon as a change is verified,
  with a message another agent can follow. GitHub is a mirror (releases and the update feed live there).
- A change to shipped code is released (`release.md`); knowledge, tests or tooling alone need no release, but still bump
  nothing only if no shipped file changed.

## The boundary

This repository names no product, company, customer, person, server, domain, private address, vault item or key of anyone
who uses it. Example sites are `example.test` / `example.com`; projects describe their own app in their `g9.project.json`,
never in this repository. `scripts/skills.mjs` checks every tracked file (the words are stored as hashes);
`G9_FORBIDDEN_WORDS` adds more for one run. Before a commit, read the diff for domains, addresses and token shapes too.

## Keeping the knowledge true

After every task: correct what turned out wrong where it is written, add what the next agent needs next to the rule it
changes, delete what went stale, then `node scripts/skills.mjs`. A reference is one topic, ≤ 220 lines and 5,000 tokens:
split it, never raise a limit; history goes to `CHANGELOG.md`, never into a reference. Every report ends with
`Knowledge: changed <files>` or `Knowledge: nothing, because <reason>`.
