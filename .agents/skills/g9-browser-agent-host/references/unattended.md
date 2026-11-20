# Unattended runs: the runner, the scheduler, CI, servers

`g9` (`runner/g9.mjs`) replays a project's flows without an agent: on a launched browser by default, on a device with
`--platform`. Every option and exit code: `runner/README.md`; machines and services: `docs/INSTALL.md` "Unattended
machines" and "A browser on a server".

## Running

```bash
node runner/g9.mjs run all --env test1 --report ./g9-artifacts      # from the app's repository: web flows on a launched browser
node runner/g9.mjs run suite:smoke --platform shop-android         # device flows through the QA bridge
node runner/g9.mjs calibrate <flowId> --env test1                  # learn volatile noise once per flow and environment
```

- Flows come from the product's repository: every `*.flow.json` under `flowsDir` (default `QA/Flows`; `g9.project.json` is
  found by walking up like git, or named with `--project <file>`). Targets: a flow id or name, `suite:<name>`, `tag:<name>`,
  `all`; a selection that matches nothing is an error, never an empty pass.
- The runner speaks MCP to the daemon on purpose: an unattended run uses the same tools, ownership and evidence as an agent.
- Preflight: `requires` (features, build, secrets) is checked first; an unmet requirement is SKIPPED, loudly — a run whose
  flows all skipped proves nothing.
- Reports land in `--report` (default `./g9-artifacts`): the verdict per flow, evidence, screencast frames.

## Scheduling and CI

- The desktop app's scheduler runs suites on a timetable on a QA machine; a CI job calls the runner and reads its exit code
  (`runner/README.md` "Exit codes": pass, fail, skipped, infrastructure).
- A logged-off user runs nothing: unattended machines keep a signed-in session; Windows background policies keep a covered
  or minimised window working.
- A browser on a server (Docker node): MCP over HTTP with a bearer token, one container per account; watch it through its
  web desktop.

## Safety

- Unattended runs never use a person's browser profile: launched profiles only, persistent where a site login must survive.
- Never point an unattended suite at production; the project file names the environments it may use.
- Secrets come from the run's data file or the CI secret store as `G9_SECRET_<NAME>`, never from the repository.
