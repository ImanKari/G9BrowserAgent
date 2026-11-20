---
name: g9-browser-agent-host
description: Using G9BrowserAgent in a project - installing it for a team or a server, connecting agents, agent rules in a person's browser, g9.project.json, flows and approvals, unattended and CI runs, the device QA bridge, troubleshooting. Use when a project tests web or mobile apps with it.
---

# G9BrowserAgent in a project (using it)

Read `AGENTS.md` first, then this router, then **only** the references your task names. References live in
`.agents/skills/g9-browser-agent-host/references/`. The tool's own internals: `.agents/skills/g9-browser-agent/SKILL.md`.
Everything here is generic: a project's own names, environments and rules belong in the project's repository.

## Pick the job

| Job | Read |
|---|---|
| Install it for a person, a QA machine or a server; connect AI clients; keep it current | `setup.md` |
| Work as an agent in someone's browser or a launched one | `agent-use.md` |
| Describe your product to it (environments, secrets, devices) | `project-file.md` |
| Turn a recording into a regression test; approvals; baselines | `flows.md` |
| Run suites unattended, on a schedule, in CI, on a server | `unattended.md` |
| Test a phone or tablet app (the QA bridge the app implements) | `devices.md` |
| Something misbehaves | `troubleshooting.md` |

## Pick the topic

| Topic | Reference |
|---|---|
| Install paths, MCP registration, the extension, engine choice, version checks | `setup.md` |
| Ask first, perceive by snapshot, delivery, timeouts, ownership, Stop, finish, evidence | `agent-use.md` |
| Every key of `g9.project.json` and its rules | `project-file.md` |
| Recording to test, what a replay judges, approvals, where flows live, flows that last | `flows.md` |
| The runner, targets, preflight, reports, scheduling, servers, safety | `unattended.md` |
| The bridge protocol in short, addressing, honesty, field practice | `devices.md` |
| Symptom → cause → fix | `troubleshooting.md` |

The user-facing detail behind every reference: `docs/REFERENCE.md`, `docs/INSTALL.md`, `docs/DEVICE_BRIDGE.md`,
`runner/README.md`, `g9.project.example.json`.

## Keep it true

A lesson about USING G9BrowserAgent (true for any project) goes here, next to the rule it changes; a lesson about the tool
itself goes to `g9-browser-agent`. Then `node scripts/skills.mjs`. Every report ends with a `Knowledge:` line.
