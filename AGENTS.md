# G9BrowserAgent — agent instructions

Any agent, any tool (Claude Code, Codex, Cursor, Copilot, Gemini…). The knowledge is two skills in the Agent Skills format
(Claude Code reads their generated copies in `.claude/skills/`). Load the one for your task, then read only the references
its rows name:

- `.agents/skills/g9-browser-agent/SKILL.md` — working ON G9BrowserAgent: engines, daemon, MCP, runner, desktop, releases.
- `.agents/skills/g9-browser-agent-host/SKILL.md` — USING it in a project: setup, agent rules, flows, devices, CI.

G9BrowserAgent drives real Chrome and Edge browsers for AI agents: Engine 1 is an extension in the person's own browser,
Engine 2 browsers it launches; one local daemon (`g9d`), an MCP shim per agent, fifteen tools, a pure human-input library,
three stealth levels, an Electron desktop shell, a runner for unattended flows. One version in `package.json`.

## Always

- **A change that is not recorded did not happen:** an entry at the top of `CHANGELOG.md`, the reference that owns the topic,
  and `docs/ARCHITECTURE_V2.md` / `docs/DAEMON_PROTOCOL.md` when a signature or a message changes (they are binding).
- **Bump the version on every change** (`package.json`, mirrored in `extension/manifest.json`, `desktop/package.json`,
  `desktop/package-lock.json`, `server.json`).
- **Do not simplify past a constraint** (`references/constraints-input.md`, `constraints-control.md`) without recording why.
- **Test safely:** temp `G9_HOME` and profiles, random ports 18000–18999 (never 8765), never a person's profile, registry or
  MCP configuration, no on-screen windows; `npm run check` names what to run (`references/testing.md`).
- **Nothing temporary stays on a server:** after every publish, remove every temp file, staging folder, old image and
  build cache the publish made there; keep the running image plus one previous (`references/working.md`).
- **Clean up at the end of every task:** delete every temp folder, test profile, package, clone and Docker container, image,
  volume and build cache the task made, and say so in the report (`references/working.md`, "Testing safely").
- **Work on `main`**, no branch, no pull request; `git pull --rebase` before every push; commit as soon as a change is
  verified. A change to shipped code is released (`references/release.md`).
- **The boundary:** no product, company, customer, person, server, domain, private address, vault item or key of anyone
  who uses it; examples use `example.test`. `scripts/skills.mjs` checks every tracked file.
- Every report ends with `Knowledge: changed <files>` or `Knowledge: nothing, because <reason>`.

## The structure stays cheap

`scripts/skills.mjs` enforces it: a `SKILL.md` is a router of at most 1,500 tokens with a description of at most 300
characters; a reference is one topic, at most 220 lines and 5,000 tokens, with a `## Contents` list over 100 lines; this
file at most 70 lines. Split a file instead of raising a limit. History goes to `CHANGELOG.md`, never into a reference.
People read `README.md`, `README.fa.md` and `docs/`; agents of other projects read the product's own MCP guides
(`mcp/guides.js`).

## Commands

```bash
npm run check          # the offline checks the changed files reach; names the live suites the change calls for
npm run check:all      # every offline check
npm test               # unit + self-test + extension suite
node scripts/skills.mjs   # the knowledge checks (and the .claude/skills copies)
```
