# The project file: `g9.project.json`

Everything G9BrowserAgent knows about YOUR product lives in the product's own repository, as data — never in this tool, so
the tool stays usable on any site. Copy `g9.project.example.json` (the annotated example, every key optional) to
`g9.project.json` at the root of the repository of the app under test.

| Key | Status | What it does |
|---|---|---|
| `defaultEnvironment`, `environments` | consumed | name → base URL (or `{ baseUrl, features, build }`). `g9 run --env <name>` rewrites every flow URL whose origin is ANY environment's origin onto the chosen one, resolves `{{baseUrl}}`, and keys the flow's known world by environment. `features` / `build` feed `requires` preflight |
| `urlNormalizers` | consumed | `{ match, as }` regexes that collapse routes only your app knows are one operation (`/tasks/<guid>` → `/tasks/{id}`), applied to the network signature AND to the stored known world |
| `secretRefs` | consumed | NAMES only. A recording's password fields become `{{secret:<name>}}` steps; the runner resolves each from the `--data` file, then `G9_SECRET_<NAME>` environment variables, and SKIPS a flow whose secret has neither. A value here would be a committed credential |
| `devices` | consumed | the apps tested on phones and tablets through their QA bridge (`devices.md`): `package`, `port`, `errorScreens`, `crashLog`, `setupHint`, `selftestHints`; the flows of a platform live in `<flowsDir>/<flowsFolder>` |
| `destructiveActions` | advisory | accessible names an exploratory run must never click (`Delete`, `Sign out`, and the same in the product's own language) |
| `volatile`, `operationAliases`, `reportSink` | reserved | nothing reads them yet; use `g9 calibrate` for volatile noise |

## Rules

- Environments are named by role (`test1`, `staging`), with internal hosts only as the project allows; never a production
  host in a file flows can run against unattended.
- No credential in the file, a flow or a report: names here, values from the run's data file or the environment.
- The file is reviewed like code: a wrong normalizer hides real network changes.
