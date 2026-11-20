---
name: g9-browser-agent
description: Maintains G9BrowserAgent - two browser engines (an extension in the user's own Chrome/Edge, launched browsers), one daemon, MCP tools, the runner, the Electron desktop app. Use for any change, test or release in this repository. Using it in a project is the g9-browser-agent-host skill.
---

# G9BrowserAgent (maintaining it)

Read `AGENTS.md` first, then this router, then **only** the references your task names. References live in
`.agents/skills/g9-browser-agent/references/`; paths are from the repository root. Using G9BrowserAgent in a project
(setup, flows, devices, CI): `.agents/skills/g9-browser-agent-host/SKILL.md`.

## Pick the job

| Job | Read |
|---|---|
| Any change at all: the rules, adding a tool, testing safely, the boundary | `working.md` |
| Understand the whole: what it is, the repository layout | `overview.md`, then `decisions.md` |
| Change the extension (Engine 1): host, seam, libraries, tools, humanize | `components-extension.md`, `constraints-input.md`, `constraints-control.md` |
| Change Engine 2, the daemon, MCP, the bridge or the runner | `components-engine-daemon.md`, `constraints-control.md` |
| Change the desktop app or the side panel | `components-desktop-panel.md` |
| Input, delivery, stealth, humanize | `constraints-input.md`, `constraints-control.md`, `verified-facts.md` |
| Recording, replay, issues; regression memory | `recorder.md`, `regression-memory.md` |
| Run the right tests | `testing.md` |
| Release a version (pipeline or by hand) | `release.md` |
| Before promising a feature | `gaps.md`, `gaps-platform.md`, `backlog.md` |
| Why something is the way it is | `decisions.md`, `verified-facts.md` |

## Pick the topic

| Topic | Reference |
|---|---|
| The rules of every change, tools, agent-facing text, platform rules, safe tests, the suggestions box, the boundary | `working.md` |
| What it is, repository layout | `overview.md` |
| Decisions D1–D12, v1 and why it changed, standing rules R1–R9 | `decisions.md` |
| Chromium / Edge / OS facts checked against sources and measurement | `verified-facts.md` |
| MV3 suspension, selectors, synthetic and machine-timed events, dispatched vs delivered, tool-definition size | `constraints-input.md` |
| Stop and ownership, the seam, isolated worlds, stealth levels, pure humanize, one daemon, holding new targets | `constraints-control.md` |
| The local trust decision (D7) | `security.md` |
| Extension host, seam, shared libraries, tools, humanize | `components-extension.md` |
| `engine/`, `daemon/`, `mcp/`, `lib/`, `bridge/`, `runner/` | `components-engine-daemon.md` |
| `desktop/` and the side panel (U1–U10) | `components-desktop-panel.md` |
| Choosing what to run, every suite | `testing.md` |
| Pipeline stages, releasing by hand, after a release | `release.md` |
| Detectability, engines and background states, product coverage | `gaps.md` |
| Platform boundaries and things not built | `gaps-platform.md` |
| The v1 backlog EXT-01 … EXT-17, owner decisions still open | `backlog.md` |
| The recorder: locators, timing, assertions, storage, media, the MCP surface | `recorder.md` |
| Signatures, the known world, confirmation, calibration, approvals, visual and aria baselines, pinning | `regression-memory.md` |

Binding contracts: `docs/ARCHITECTURE_V2.md` (module boundaries, signatures) and `docs/DAEMON_PROTOCOL.md` (the wire) win
over any reference. People-facing documentation: `README.md`, `README.fa.md`, `docs/REFERENCE.md`, `docs/INSTALL.md`,
`docs/STEALTH.md`, `docs/HUMANIZE.md`, `docs/DEVICE_BRIDGE.md`; agent-facing product text: `mcp/tools.js` and
`mcp/guides.js`. History: `CHANGELOG.md`.

## Keep it true

After every task: correct what turned out wrong, add what the next agent needs next to the rule it changes, delete what
went stale, then `node scripts/skills.mjs`. Every report ends with a `Knowledge:` line (`working.md`).
