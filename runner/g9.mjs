#!/usr/bin/env node
/**
 * `g9` — run recorded flows with no agent and no QA present.
 *
 * ## What this is for
 *
 * The side panel can replay a flow, and an agent can drive one. Neither is a
 * thing you can put in Task Scheduler. This is: one command, a standard exit
 * code, and a report directory.
 *
 * It speaks MCP through `mcp/shim.mjs` — the same shim an agent uses — to the
 * one G9BrowserAgent daemon on this machine. That is deliberate: the runner can do nothing
 * an agent could not do, so ownership, the Stop button and every refusal apply
 * to an unattended run exactly as to an agent.
 *
 * ## v2: the port rule is gone
 *
 * v1 needed a second browser profile with its own extension copy, because the
 * extension talked to exactly one bridge and an editor usually held it. In v2
 * any number of clients share one daemon, and by default the runner does not
 * touch the person's browser at all: `--engine launched` (the default) runs in a
 * browser the daemon launches (headless unless `--headed`), with its own
 * profile — unaffected by a minimised window, a locked screen or someone
 * working in their own browser meanwhile. `--port` only says where the daemon is.
 *
 * Flows come from the repository: the FlowSpec files under the project's flow
 * library (g9.project.json → flowsDir, default QA/Flows) are imported into the
 * launched engine's store before they run — the repo is the source of truth, the
 * store a cache of it (the known world and run history stay in the store).
 *
 * ## Exit codes
 *
 *   0  everything passed (warnings allowed; skipped flows never redden a run)
 *   1  a product failure — an assertion or an oracle failed
 *   2  an automation failure — the test broke, not the product
 *   3  a confirmed surprise — the flow did something it has never done
 *   4  the runner could not run at all (no engine, no flows, bad arguments)
 *   5  a runner-internal error — a driver exception or engine failure mid-run
 *
 * Precedence when results are mixed: 1 > 2 > 5 > 3 > 0. Separating 1 from 2 is
 * the point of the whole classification: a pipeline that treats a rotted
 * locator as a product regression trains people to ignore it — and 5 is split
 * from 1 for the same reason: a crash of THIS tool is not a product regression.
 */

import path from 'node:path';
import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { McpClient } from './mcp-client.mjs';
import { writeReports } from './report.mjs';
// The extension's own comparison and FlowSpec logic, imported directly. They are
// plain ES modules with no browser APIs, so the runner reuses them rather than
// growing a second implementation that drifts.
import { calibrateVolatile } from '../extension/lib/signature.js';
import { validateFlowSpec, KNOWN_ACTIONS } from '../extension/lib/flowspec.js';
import { normalizeDevicePlatforms, DEFAULT_BRIDGE_PORT, PACKAGE } from '../lib/devices.mjs';

const EXIT = { OK: 0, PRODUCT: 1, AUTOMATION: 2, SURPRISE: 3, RUNNER: 4, ERROR: 5 };

// ------------------------------------------------------------------- CLI

/** Flags that never take a value, so `--headed suite:smoke` does not swallow the target. */
const BOOLEAN_FLAGS = new Set(['seed', 'no-compare', 'strict-pin', 'quiet', 'progress', 'headless', 'headed', 'help', 'keep-engine']);

function parseArgs(argv) {
  const [command = 'help', ...rest] = argv;
  const options = { _: [] };
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!token.startsWith('--')) { options._.push(token); continue; }
    const eq = token.indexOf('=');
    const key = eq > 2 ? token.slice(2, eq) : token.slice(2);
    if (eq > 2) { options[key] = token.slice(eq + 1); continue; }
    if (BOOLEAN_FLAGS.has(key)) { options[key] = true; continue; }
    const next = rest[i + 1];
    if (next === undefined || next.startsWith('--')) options[key] = true;
    else { options[key] = next; i++; }
  }
  return { command, options };
}

const HELP = `
g9 — run recorded G9BrowserAgent flows without an agent

  g9 list                              what flows exist (repository and browser stores)
  g9 run <target> [options]            replay one flow, a suite, a tag, or all
  g9 calibrate <flowId>                run twice on one build; mark what differs as noise
  g9 approve <flowId>                  fold the last run into the approved known world
  g9 spec <flowId> [--out file.json]   export a canonical, Git-diffable FlowSpec
  g9 ab <flowId> --a <url> --b <url>   run the same flow against two builds and diff them
  g9 harvest --platform <device>       pull recorded flow candidates off a device
                                       [--device <serial>] [--out <dir>]

Targets for "run":
  <flowId>            one flow, by id (or name); a bare suite name also works
  suite:<name>        every flow a suite selects (QA/Flows/suites/<name>.json)
  tag:<name>          every flow carrying a tag
  all                 everything

Engine:
  --engine <e>          launched (default): a browser the daemon launches, headless,
                        own profile — unaffected by the desktop. extension: the tab
                        the person's own browser has current (flows from its store).
  --browser <b>         auto | edge | chrome | cft (default: the daemon's defaultBrowser setting)
  --headless / --headed launched engine window mode (default: settings, normally headless)
  --profile <name>      launched engine profile (default "automation"; warm it once
                        with the desktop app or browser_engine action:"warm")
  --humanize <level>    off | human | stealth | <calibrated profile>
  --humanize-seed <n>   reproduce a run's exact motion (the report records every seed)
  --stealth <level>     off | human | stealth (launched engine)
  --keep-engine         leave an engine this run launched running afterwards
  --port <n>            the G9BrowserAgent daemon's port (default: G9_PORT, else 8765)

Run options:
  --env <name>          the environment to run against (g9.project.json "environments"):
                        rewrites the flows' URLs onto its baseUrl, selects its known
                        world, and is recorded in the report. Without it: a label only.
  --data <file.json>    variables substituted into {{placeholders}}; also the first
                        source for {{secret:NAME}} values (then G9_SECRET_<NAME> env vars)
  --report <dir>        where to write run.json / junit.xml / report.html
  --timing <mode>       recorded (default on the web) | adaptive (default on a device) | fast;
                        on a device "recorded" also waits a step's recorded gapMs (≤ 10 s)
  --signature <mode>    lite (default) | full | off
  --pin <file.har>      serve the network from a HAR; any difference is then the client's
  --strict-pin          fail requests the HAR does not contain
  --seed                seed the known world when a flow has none yet
  --no-compare          skip the known-world comparison (produces a reference run)
  --project <file>      project adapter (default: nearest g9.project.json upwards)
  --platform <name>     web (default), or a device platform the project declares in
                        g9.project.json "devices" — it drives a real device over adb through the
                        app's QA bridge (docs/DEVICE_BRIDGE.md); flows come from
                        <flowsDir>/<the platform's flowsFolder>/**
  --device <serial>     which device, when adb sees more than one (device platforms only)
  --device-port <n>     the device automation port (device platforms only; default: the
                        platform's "port", else 8799)
  --device-url <url>    (3.8.13) a bridge at this address, reached directly — no adb, no forward:
                        a phone on another machine through a relay, a simulator, a desktop build
  --package <id>        the Android package that must own the device port; the run refuses a
                        device whose port another app holds, and launches the app when nothing
                        listens (default: the platform's "package", else none)
  --token <t>           the device automation token, when the device requires one (device only)
  --fail-on <verdict>   lowest verdict that makes the exit code non-zero
                        (warning | surprise | failure — default: surprise)
  --quiet               only the summary line
  --progress            one line per passed step («· step 3/12 (tap)») — for a caller that shows progress

Options for "ab":
  --a <url>             the reference build (usually what is already released)
  --b <url>             the candidate build
  --timing <mode>       as for "run"
`;

// ------------------------------------------------------------- project config

/**
 * Find and read `g9.project.json`.
 *
 * Why it searches upward instead of only looking in the working directory:
 * the config lives at the repository root, but nobody runs the runner from
 * there reliably — QA runs it from the tool folder, CI from a job directory, an
 * editor from wherever the file being edited lives. A cwd-only lookup silently
 * returned `null` in every one of those cases, the flows directory then fell
 * back to a cwd-relative default, and the run failed with "No device flows
 * found under <a path that never existed>". So: walk up to the filesystem root,
 * the way git finds `.git`. Callers get `dir` back too, because every relative
 * path in the file must resolve against the file's own location.
 */
async function loadProject(file) {
  if (file) {
    const explicit = path.resolve(file);
    try {
      return { ...JSON.parse(await readFile(explicit, 'utf8')), dir: path.dirname(explicit) };
    } catch (err) {
      throw new Error(`Could not read project file ${explicit}: ${err.message}`);
    }
  }

  let dir = process.cwd();
  for (;;) {
    const candidate = path.join(dir, 'g9.project.json');
    try {
      return { ...JSON.parse(await readFile(candidate, 'utf8')), dir };
    } catch (err) {
      // A malformed file at the right place is a real error, not a reason to
      // keep climbing and then blame a missing file three directories up.
      if (err.code !== 'ENOENT') {
        throw new Error(`Could not read project file ${candidate}: ${err.message}`);
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** The flow library root, resolved against the project file rather than the cwd. */
function flowsRoot(project) {
  const configured = project?.flowsDir ?? 'QA/Flows';
  return path.resolve(project?.dir ?? process.cwd(), configured);
}

// ------------------------------------ environments, secrets, requires (preflight)

/**
 * An environment's base URL. `g9.project.json` accepts two forms:
 * `"test1": "https://test1.example"` and
 * `"test1": { "baseUrl": "https://test1.example", "features": [...], "build": "1.2.3" }`.
 */
function environmentBaseUrl(definition) {
  if (typeof definition === 'string') return definition.trim() || null;
  if (definition && typeof definition === 'object' && !Array.isArray(definition)) {
    return typeof definition.baseUrl === 'string' && definition.baseUrl.trim() ? definition.baseUrl.trim() : null;
  }
  return null;
}

/**
 * What a web environment DECLARES about itself, for `requires`: build and
 * features exist only in the object form — the string form declares neither,
 * and "not declared" must stay distinguishable from "declared empty".
 */
function environmentFacts(definition) {
  if (definition && typeof definition === 'object' && !Array.isArray(definition)) {
    return {
      build: typeof definition.build === 'string' ? definition.build : null,
      features: Array.isArray(definition.features) ? definition.features.filter((f) => typeof f === 'string') : null,
    };
  }
  return { build: null, features: null };
}

/**
 * Point a flow's URLs at the chosen environment.
 *
 * Two independent rewrites, because they answer two different recordings:
 * - `{{baseUrl}}` in a URL is resolved to the environment's base URL whenever
 *   one is known (a flow written portable on purpose);
 * - with `rewriteOrigins` (an explicit --env), every ABSOLUTE URL whose origin
 *   is ANY known environment's origin is moved to the chosen environment's
 *   origin — so a flow recorded on test1 runs against test2 without an edit,
 *   while a URL pointing somewhere none of the environments own is left alone
 *   (rewriting a third-party URL would test a page nobody named).
 *
 * Touches only where URLs live in a FlowSpec: startUrl, navigate steps, and
 * url oracles. Everything else — text assertions that happen to contain a URL,
 * data values — is content, not addressing, and stays byte-identical.
 */
function rewriteFlowUrls(flow, environments, envName, rewriteOrigins) {
  const base = environmentBaseUrl(environments?.[envName]);
  if (!base) return flow;
  let targetOrigin = null;
  try {
    targetOrigin = new URL(base).origin;
  } catch {
    throw new Error(`environment "${envName}" has a baseUrl that is not a URL: ${base}. Fix it in g9.project.json.`);
  }
  const origins = new Set();
  if (rewriteOrigins) {
    for (const definition of Object.values(environments ?? {})) {
      const sibling = environmentBaseUrl(definition);
      try {
        if (sibling) origins.add(new URL(sibling).origin);
      } catch {
        /* a broken sibling environment must not stop this run; loadProject reports it */
      }
    }
  }
  const rewrite = (value) => {
    if (typeof value !== 'string' || !value) return value;
    let text = value.split('{{baseUrl}}').join(base.replace(/\/+$/, ''));
    if (rewriteOrigins) {
      try {
        const url = new URL(text);
        if (origins.has(url.origin) && url.origin !== targetOrigin) text = targetOrigin + text.slice(url.origin.length);
      } catch {
        /* not an absolute URL: nothing to re-point */
      }
    }
    return text;
  };
  return {
    ...flow,
    ...(flow.startUrl != null ? { startUrl: rewrite(flow.startUrl) } : {}),
    steps: (flow.steps ?? []).map((step) => {
      let next = step;
      if (step?.url != null) next = { ...next, url: rewrite(step.url) };
      if (step?.oracle?.kind === 'url') {
        next = {
          ...next,
          oracle: {
            ...step.oracle,
            ...(step.oracle.expected != null ? { expected: rewrite(step.oracle.expected) } : {}),
            ...(step.oracle.contains != null ? { contains: rewrite(step.oracle.contains) } : {}),
          },
        };
      }
      return next;
    }),
  };
}

/** `db.password` → `G9_SECRET_DB_PASSWORD`: uppercased, every non-alphanumeric run one underscore. */
function secretEnvVarName(name) {
  return `G9_SECRET_${String(name).toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
}

/**
 * Resolve a flow's secretRef parameters: the --data file first (a value someone
 * deliberately provided for this run), then `G9_SECRET_<NAME>` from the
 * environment. Values are returned apart from ordinary variables so the caller
 * can mask them wherever they might be echoed; `missing` lists what a required
 * secret still lacks, with both ways to provide it — that list is a SKIP
 * reason, never a silent pass with an empty password.
 */
function resolveSecrets(parameters, data = {}, env = {}) {
  const values = {};
  const missing = [];
  for (const [name, param] of Object.entries(parameters ?? {})) {
    if (param?.type !== 'secretRef') continue;
    const envVar = secretEnvVarName(name);
    const value = data[name] ?? env[envVar];
    if (value != null && value !== '') {
      values[name] = String(value);
    } else if (param.required !== false) {
      missing.push(`secret "${name}" (put it in the --data file as "${name}", or set the environment variable ${envVar})`);
    }
  }
  return { values, missing };
}

/**
 * Lenient numeric-dotted build compare: "2.9.2" vs "2.10" by numeric segments,
 * missing segments are 0, non-numeric decoration ("v", "-beta") is ignored.
 * → -1 | 0 | 1.
 */
function compareBuilds(a, b) {
  const parse = (value) => String(value ?? '').split(/[^0-9]+/).filter(Boolean).map(Number);
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const x = left[i] ?? 0;
    const y = right[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/**
 * Evaluate a flow's `requires` against what is known about the target.
 *
 * `facts`: { environment, build, features, subject, hint } — `build`/`features`
 * null means UNKNOWN (as opposed to a declared empty list), and a requirement
 * that cannot be evaluated is a skip that says so, never a silent pass: a gate
 * that waves through what it could not check is not a gate.
 *
 * → null when the flow may run, else the skip reason.
 */
function evaluateRequires(requires, facts = {}) {
  if (!requires || typeof requires !== 'object') return null;
  if (Array.isArray(requires.environments) && requires.environments.length) {
    const env = facts.environment ?? null;
    if (!env || !requires.environments.includes(env)) {
      return `the flow requires environment ${requires.environments.map((e) => `"${e}"`).join(' or ')}, and this run is on ${env ? `"${env}"` : 'no named environment (pass --env)'}`;
    }
  }
  if (requires.minBuild != null) {
    if (facts.build == null) return `cannot evaluate requires.minBuild for ${facts.subject ?? 'this target'} — ${facts.hint ?? 'it declares no build'}`;
    if (compareBuilds(facts.build, requires.minBuild) < 0) {
      return `the flow requires build ${requires.minBuild} or newer, and ${facts.subject ?? 'this target'} is on ${facts.build}`;
    }
  }
  if (Array.isArray(requires.features) && requires.features.length) {
    if (!Array.isArray(facts.features)) return `cannot evaluate requires.features for ${facts.subject ?? 'this target'} — ${facts.hint ?? 'it declares no features'}`;
    const missing = requires.features.filter((feature) => !facts.features.includes(feature));
    if (missing.length) {
      return `the flow requires feature(s) ${missing.map((f) => `"${f}"`).join(', ')} that ${facts.subject ?? 'this target'} does not have`;
    }
  }
  return null;
}

/**
 * "risk-desc": most dangerous first — critical > high > medium > low, a flow
 * with no risk counts as medium ("normal" is accepted as its older spelling).
 * The sort is stable, so flows of one rank keep their selection order.
 * "name" (the other order daemon/flows.js resolveSuite knows) sorts by name.
 */
function orderFlows(flows, order) {
  if (order === 'risk-desc') {
    const rank = { critical: 0, high: 1, medium: 2, normal: 2, low: 3 };
    return [...flows].sort((a, b) => (rank[a.risk] ?? 2) - (rank[b.risk] ?? 2));
  }
  if (order === 'name') return [...flows].sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? '')));
  return flows;
}

/**
 * A suite file's run rules — `order` and `stopOn` — for a target that names a
 * suite (`suite:<name>` or a bare suite name). `{}` for everything else: a tag
 * or an id has no file to carry rules.
 */
async function suiteRules(project, target, platform = null) {
  if (!project || !target) return {};
  const name = target.startsWith('suite:') ? target.slice(6) : (target.startsWith('tag:') ? null : target);
  if (!name) return {};
  const suite = await readSuite(flowsRoot(project), name, platform);
  if (!suite) return {};
  // (3.8.4) "never" says outright what a missing stopOn means: every selected flow runs.
  if (suite.stopOn != null && suite.stopOn !== 'failure' && suite.stopOn !== 'never') {
    throw new Error(`Suite "${name}" has stopOn "${suite.stopOn}", which this runner does not implement. Supported: "failure", "never". Refusing rather than guessing.`);
  }
  if (suite.order != null && !['risk-desc', 'name'].includes(suite.order)) {
    throw new Error(`Suite "${name}" has order "${suite.order}", which this runner does not implement. Supported: "risk-desc", "name". Refusing rather than guessing.`);
  }
  return { order: suite.order ?? null, stopOn: suite.stopOn === 'never' ? null : (suite.stopOn ?? null) };
}

/** Does this verdict stop a `stopOn: "failure"` suite? SURPRISE and SKIPPED do not. */
function stopsSuite(rules, verdict) {
  return rules?.stopOn === 'failure' && ['FAIL_PRODUCT', 'FAIL_AUTOMATION', 'ERROR'].includes(verdict);
}

/**
 * Resolve {{placeholders}} (and {{secret:…}}) in a URL before navigating to it.
 * The replay engine substitutes step values, but the START URL is the runner's
 * own navigation — unsubstituted, it used to be sent to the browser literally.
 */
function resolveUrlPlaceholders(value, variables = {}) {
  return String(value).replace(/\{\{(secret:)?([A-Za-z_][A-Za-z0-9_.-]*)\}\}/g, (whole, secretPrefix, key) => {
    if (!(key in variables)) {
      throw new Error(
        `The start URL needs ${secretPrefix ? 'the secret' : 'the data parameter'} "${key}" (${whole}). ` +
          `Provide it with --data${secretPrefix ? `, or set ${secretEnvVarName(key)}` : ''}.`,
      );
    }
    return String(variables[key]);
  });
}

/**
 * Replace every occurrence of a secret's VALUE in a result with its
 * placeholder, recursively. Step echoes ("the field contains …"), failure
 * messages and evidence all flow into run.json and the reports; a report that
 * prints the password is a credential leak with a distribution list.
 */
function maskSecretsDeep(value, secrets = {}) {
  const entries = Object.entries(secrets).filter(([, secret]) => typeof secret === 'string' && secret.length);
  if (!entries.length) return value;
  const maskText = (text) => {
    let out = String(text);
    for (const [name, secret] of entries) out = out.split(secret).join(`{{secret:${name}}}`);
    return out;
  };
  const walk = (node) => {
    if (typeof node === 'string') return maskText(node);
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node).map(([key, item]) => [key, walk(item)]));
    }
    return node;
  };
  return walk(value);
}

// ------------------------------------------------------------- connecting

async function connect(options) {
  const env = {};
  if (options.port && options.port !== true) env.G9_PORT = String(options.port);
  const client = new McpClient({ env, name: 'g9-runner' });
  try {
    await client.initialize();
  } catch (err) {
    client.close();
    throw new Error(`The G9BrowserAgent MCP shim did not start: ${err.message}`);
  }

  let status;
  try {
    status = await client.call('browser_status', {});
  } catch (err) {
    client.close();
    // The shim's message already names the cause (a v1 bridge on the port, a
    // daemon that could not start) — pass it through rather than guess.
    throw new Error(`G9BrowserAgent is not reachable.\n  ${String(err.message ?? err).replace(/^browser_status: /, '')}`);
  }
  if (status.halted?.global || status.halted?.mine) {
    client.close();
    throw new Error('Stop is engaged (side panel or desktop app). Nothing will run until somebody presses Resume — by design.');
  }
  return { client, status };
}

function engineChoice(options) {
  const engine = options.engine === true || options.engine == null ? 'launched' : String(options.engine);
  if (!['launched', 'extension'].includes(engine)) throw new Error(`--engine must be "launched" or "extension" (got "${engine}").`);
  return engine;
}

/**
 * The launched engine this run uses: an engine already running on the same
 * profile is reused (a profile can be open in one browser at a time anyway);
 * otherwise one is launched with the run's options.
 *
 * Either way the run HOLDS it (a lease: browser_engine action:"acquire", or
 * launch lease:true) and RELEASES it at the end — it never stops it itself. The
 * daemon stops an engine launched for a run once every run using it has let go
 * and no agent owns a tab there. Two overlapping scheduled suites on one
 * profile used to break each other: the run that launched the engine stopped it
 * at its end, either between the other run's flows (every remaining flow failed
 * with 'Unknown engine') or not at all, silently (daemon review, 2026-09-22).
 */
async function ensureLaunchedEngine(client, options) {
  const profile = options.profile && options.profile !== true ? String(options.profile) : 'automation';
  // Another client (an agent's first "open") may be launching this very profile
  // right now; the daemon refuses a second launch of one profile, so wait for
  // that one to come up and reuse it instead of failing the run.
  const deadline = Date.now() + 120_000;
  for (;;) {
    try {
      return await ensureLaunchedEngineOnce(client, options, profile);
    } catch (err) {
      // (or finished launching between our list and our launch: the next list finds it)
      if ((err.listAgain !== true && !/being launched right now|is already in use by launched-/.test(String(err.message))) || Date.now() > deadline) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }
}

async function ensureLaunchedEngineOnce(client, options, profile) {
  const { engines = [] } = await client.call('browser_engine', { action: 'list' });
  const running = engines.find((e) => e.kind === 'launched' && e.profile === profile);
  if (running) {
    const mismatch = [];
    if (options.headed && running.headless) mismatch.push('it is headless but --headed was asked');
    if (options.headless && running.headless === false) mismatch.push('it is headed but --headless was asked');
    if (options.browser && options.browser !== true && options.browser !== 'auto' && running.browser !== options.browser) {
      mismatch.push(`it is ${running.browser}, not ${options.browser}`);
    }
    if (mismatch.length) {
      throw new Error(
        `Launched engine ${running.engineId} already uses profile "${profile}" but ${mismatch.join(' and ')}. ` +
          'Stop it (browser_engine action:"stop"), or run with another --profile.',
      );
    }
    let leased = false;
    try {
      await client.call('browser_engine', { action: 'acquire', engineId: running.engineId });
      leased = true;
    } catch (err) {
      // An engine that stopped between the list and the hold: the caller lists again.
      if (/No launched engine|Unknown engine"/.test(String(err.message))) throw Object.assign(new Error(err.message), { listAgain: true });
      if (!/Unknown engine action/.test(String(err.message))) throw err;
    }
    return { info: running, launchedHere: false, leased };
  }
  const launchArgs = { action: 'launch', profile };
  if (options.browser && options.browser !== true) launchArgs.browser = String(options.browser);
  if (options.headed) launchArgs.headless = false;
  else if (options.headless) launchArgs.headless = true;
  if (options.stealth && options.stealth !== true) launchArgs.stealth = String(options.stealth);
  if (options.humanize && options.humanize !== true) launchArgs.humanize = String(options.humanize);
  launchArgs.name = 'g9 runner';
  // Held for this run; stopped by the daemon once every run holding it has released it — unless
  // --keep-engine asked for it to stay.
  launchArgs.lease = true;
  launchArgs.stopWhenReleased = options['keep-engine'] !== true;
  const info = await client.call('browser_engine', launchArgs, 240_000);
  return { info, launchedHere: true, leased: !!info?.lease };
}

/**
 * The end of a run's use of its engine: release the hold (the daemon stops the engine when it was
 * launched for runs and nobody else holds it). A refused or failed release is LOGGED, never
 * swallowed. Against a daemon without leases, the old rule: stop what this run launched.
 */
async function releaseEngine(client, launched, options) {
  if (!launched?.info?.engineId) return;
  const engineId = launched.info.engineId;
  try {
    if (launched.leased) {
      const r = await client.call('browser_engine', { action: 'release', engineId });
      if (r?.stopped) log(options, `engine: ${engineId} stopped (no other run holds it)`);
      else if (r?.holders?.length) log(options, `engine: ${engineId} left running — still held by ${r.holders.join(', ')}`);
    } else if (launched.launchedHere && options['keep-engine'] !== true) {
      await client.call('browser_engine', { action: 'stop', engineId });
    }
  } catch (err) {
    console.error(`g9: engine ${engineId} was not released: ${String(err.message ?? err)}`);
  }
}

function engineRecord(info, launchedHere) {
  if (!info) return null;
  return {
    engineId: info.engineId,
    kind: info.kind ?? 'launched',
    browser: info.browser ?? null,
    version: info.version ?? null,
    headless: info.headless ?? null,
    profile: info.profile ?? null,
    stealth: info.stealth ?? null,
    humanize: info.humanize ?? null,
    pid: info.pid ?? null,
    launchedByRunner: launchedHere,
  };
}

/** One humanize seed per run: recorded in the report so a failing run replays with identical motion. */
function humanizeFor(options) {
  const level = options.humanize && options.humanize !== true ? String(options.humanize) : null;
  const raw = options['humanize-seed'];
  const seed = raw != null && raw !== true
    ? (Number.isFinite(Number(raw)) ? Number(raw) : String(raw))
    : crypto.randomBytes(4).readUInt32BE(0);
  return { level, seed };
}

// ------------------------------------------------------------- flows on disk

/** Every web FlowSpec file under the flow library (the device folders and suites/ excluded). */
async function loadDiskFlows(project) {
  if (!project) return [];
  const root = flowsRoot(project);
  const files = await collectJson(root);
  const deviceFolders = Object.values(devicePlatformsOf(project).platforms).map((p) => p.flowsFolder);
  const flows = [];
  for (const file of files) {
    const rel = path.relative(root, file).replace(/\\/g, '/');
    if (deviceFolders.some((folder) => rel.startsWith(`${folder}/`)) || rel.startsWith('suites/')) continue;
    let spec;
    try {
      spec = JSON.parse(await readFile(file, 'utf8'));
    } catch (err) {
      throw new Error(`${file} is not valid JSON: ${err.message}`);
    }
    if (spec?.target?.kind && spec.target.kind !== 'web') continue;
    const problems = validateFlowSpec(spec);
    if (problems.length) throw new Error(`${rel} is not a valid FlowSpec:\n- ${problems.join('\n- ')}`);
    flows.push({ ...spec, file: rel });
  }
  return flows;
}

/** The target grammar (id | name | suite:<n> | tag:<t> | all) over any list of flows. */
async function selectFlows(flows, target, project, label) {
  if (!target || target === 'all') {
    if (!flows.length) throw new Error(`There are no flows ${label}.`);
    return flows;
  }
  if (target.startsWith('suite:')) {
    const name = target.slice(6);
    // A suite is a query on both platforms or on neither — the same suite id
    // must mean the same thing whichever engine runs it.
    const suite = project ? await readSuite(flowsRoot(project), name) : null;
    const chosen = suite ? applySelect(flows, suite.select ?? {}) : flows.filter((f) => f.suite === name);
    return requireSelection(chosen, target, flows, suite);
  }
  if (target.startsWith('tag:')) {
    const tag = target.slice(4);
    return requireSelection(flows.filter((f) => (f.tags ?? []).includes(tag)), target, flows, null);
  }
  const byId = flows.filter((f) => f.id === target);
  if (byId.length) return byId;
  const byName = flows.filter((f) => f.name === target);
  if (byName.length) return byName;
  // A bare suite name ("smoke") — what the desktop's Schedule form sends: a
  // flow id or name wins, then a suite of that name. Never an empty selection.
  const suite = project ? await readSuite(flowsRoot(project), target) : null;
  const bySuite = suite ? applySelect(flows, suite.select ?? {}) : flows.filter((f) => f.suite === target);
  if (bySuite.length) return bySuite;
  throw new Error(
    `Nothing matched "${target}". Known flows ${label}:\n` +
      (flows.map((f) => `  ${f.id}  ${f.name}${f.suite ? `  [suite:${f.suite}]` : ''}`).join('\n') || '  (none)'),
  );
}

// -------------------------------------------------------------------- run

async function commandRun({ options }) {
  const target = options._[0] ?? 'all';
  const project = await loadProject(options.project === true ? undefined : options.project);
  const variables = options.data ? JSON.parse(await readFile(options.data, 'utf8')) : {};
  const reportDir = path.resolve(options.report === true || !options.report ? './g9-artifacts' : options.report);

  // Two kinds of platform, one report. The browser path talks to the daemon through the
  // shim; a device path talks to an app's QA bridge over `adb forward` and never
  // touches a browser at all. They share the flow format, the verdicts and the
  // artefacts — which is why FlowSpec carries `target.kind`.
  const platformName = options.platform === true ? null : (options.platform ?? 'web');
  if (platformName !== 'web') {
    // Refused, not defaulted: an unknown --platform used to fall through to the WEB path, so a typo
    // in a device name ran the browser suite and reported it under the device's name.
    const device = devicePlatformFor(project, platformName);
    return commandRunDevice({ options, project, reportDir, target, variables, device });
  }

  // An explicit --env must name a declared environment: a typo that silently
  // became "just a label" would run every flow against the WRONG environment
  // while every report proudly carries the right name.
  const explicitEnv = !!(options.env && options.env !== true);
  const knownEnvs = Object.keys(project?.environments ?? {});
  if (explicitEnv && knownEnvs.length && !knownEnvs.includes(options.env)) {
    throw new Error(
      `--env "${options.env}" is not declared in g9.project.json (environments: ${knownEnvs.join(', ')}). ` +
        'Add it there, or pick one of those.',
    );
  }
  const envName = explicitEnv ? options.env : (project?.defaultEnvironment ?? null);
  // {{baseUrl}} in step values resolves like any other variable; the URL fields
  // themselves are rewritten by rewriteFlowUrls before import.
  const envBase = envName ? environmentBaseUrl(project?.environments?.[envName]) : null;
  if (envBase && !('baseUrl' in variables)) variables.baseUrl = envBase.replace(/\/+$/, '');

  const engine = engineChoice(options);
  const humanize = humanizeFor(options);
  const { client, status } = await connect(options);
  const run = {
    format: 'g9/run',
    version: 1,
    startedAt: Date.now(),
    environment: envName,
    suite: target,
    pinned: false,
    daemon: { version: status.daemon?.version ?? null, port: status.daemon?.port ?? null },
    humanize,
    engine: null,
    flows: [],
    provenance: await collectProvenance(project?.dir ?? process.cwd(), environmentFacts(project?.environments?.[envName]).build),
  };

  let launched = null;
  try {
    const har = options.pin ? JSON.parse(await readFile(options.pin, 'utf8')) : null;
    if (engine === 'launched') {
      launched = await ensureLaunchedEngine(client, options);
      run.engine = engineRecord(launched.info, launched.launchedHere);
      log(options, `engine: ${run.engine.engineId} — ${run.engine.browser} ${run.engine.version ?? ''} ` +
        `(${run.engine.headless ? 'headless' : 'headed'}, profile ${run.engine.profile}${launched.launchedHere ? ', launched for this run' : ', reused'})`);
      const engine = {
        id: launched.info.engineId,
        // The engine went away mid-run (stopped by someone, crashed): get one again, once per loss,
        // instead of failing every remaining flow with 'Unknown engine'.
        again: async () => {
          await releaseEngine(client, launched, options);
          launched = await ensureLaunchedEngine(client, options);
          engine.id = launched.info.engineId;
          run.engine = { ...engineRecord(launched.info, launched.launchedHere), replaced: run.engine?.engineId ?? null };
          log(options, `engine: continuing on ${engine.id}${launched.launchedHere ? ' (launched again)' : ' (reused)'}`);
          return engine.id;
        },
      };
      await runLaunched({ client, options, project, target, variables, har, run, engine, humanize });
    } else {
      const ext = (status.engines ?? []).find((e) => e.kind === 'extension');
      if (!ext) {
        throw new Error(
          'No extension engine is connected, so --engine extension has nothing to run in. Open the browser with ' +
            'the G9BrowserAgent extension (v2) enabled, or run with the default --engine launched.',
        );
      }
      run.engine = { engineId: ext.engineId, kind: 'extension', browser: ext.browser ?? null, version: ext.version ?? null };
      await runExtension({ client, options, project, target, variables, har, run, humanize });
    }
  } finally {
    await releaseEngine(client, launched, options);
    client.close();
  }

  run.durationMs = Date.now() - run.startedAt;
  // The skip ledger: which flows keep being skipped, since when. A flow that
  // actually ran drops out; one skipped for 14+ days becomes a loud warning —
  // coverage that quietly evaporates is the failure mode `requires` invites.
  run.staleSkips = await updateSkipLedger(reportDir, run);
  await writeReports(reportDir, run);

  const code = exitCodeFor(run, options['fail-on'] ?? 'surprise');
  summarize(run, reportDir, code);
  return code;
}

/**
 * Launched engine: flows from the repository, imported into the launched
 * engine's store (their known world and history there are kept), each run in
 * a fresh tab on its start URL, closed afterwards.
 */
async function runLaunched({ client, options, project, target, variables, har, run, engine, humanize }) {
  const disk = await loadDiskFlows(project);
  let flows;
  let fromDisk = true;
  if (disk.length) {
    flows = await selectFlows(disk, target, project, `in ${flowsRoot(project)}`);
  } else {
    // No flow library (no g9.project.json, or an empty one): run what the
    // stores hold. A recording that only exists in the person's browser is
    // copied to the launched engine by the daemon when it replays.
    fromDisk = false;
    const { recordings = [] } = await client.call('browser_recording', { action: 'list' });
    const unique = [...new Map(recordings.map((r) => [r.id, r])).values()];
    flows = await selectFlows(unique, target, project, 'in the browser stores (no flow library found)');
  }

  const rules = await suiteRules(project, target);
  flows = orderFlows(flows, rules.order);
  const envName = run.environment;
  const explicitEnv = !!(options.env && options.env !== true);
  if (fromDisk && envName && project?.environments) {
    // Repository flows are re-pointed at the chosen environment BEFORE import,
    // so the imported copy, the replay and the comparison all see one truth.
    flows = flows.map((flow) => rewriteFlowUrls(flow, project.environments, envName, explicitEnv));
  }
  log(options, `${flows.length} flow(s) to run${fromDisk ? ' from the repository' : ' from the browser stores'}\n`);

  for (const [flowIndex, flow] of flows.entries()) {
    const started = Date.now();
    log(options, `▶ ${flow.name} (${flow.id})`);

    // Preflight, BEFORE a tab is opened: requires, then secrets. A skipped flow
    // costs nothing and reddens nothing — but it is recorded, aged, and shown.
    let full = flow;
    if (!fromDisk && (flow.requires === undefined || flow.parameters === undefined)) {
      // A store list row is a summary; requires/parameters live on the recording.
      full = await client.call('browser_recording', { action: 'get', id: flow.id }).catch(() => flow);
    }
    const skip = evaluateRequires(full.requires, {
      environment: envName,
      ...environmentFacts(project?.environments?.[envName]),
      subject: envName ? `environment "${envName}"` : 'this run',
      hint: 'declare it in g9.project.json (the environment object form: { "baseUrl", "features", "build" })',
    });
    if (skip) {
      pushSkipped(run, flow, skip, options);
      continue;
    }
    const secrets = resolveSecrets(full.parameters, variables, process.env);
    if (secrets.missing.length) {
      pushSkipped(run, flow, `missing ${secrets.missing.join('; ')}`, options);
      continue;
    }
    const flowVariables = { ...variables, ...secrets.values };

    let result;
    let tabId = null;
    try {
      if (fromDisk) {
        const { file, ...spec } = flow;
        // (3.2) With what a person approved (the known world, the baselines), from the sidecar.
        const side = await readSidecar(project, file);
        await client.call('browser_recording', { action: 'import_spec', spec, id: spec.id, engine: 'launched', ...side });
      }
      let opened;
      try {
        opened = await client.call('browser_tabs', { action: 'open', url: 'about:blank', engine: engine.id });
      } catch (err) {
        if (!/Unknown engine|No launched engine|is stopping/.test(String(err.message)) || !engine.again) throw err;
        log(options, `  engine ${engine.id} is gone (${String(err.message).split('\n')[0]})`);
        await engine.again();
        opened = await client.call('browser_tabs', { action: 'open', url: 'about:blank', engine: engine.id });
      }
      tabId = opened.tabId;
      if (har) {
        const pinned = await client.call('browser_network', { action: 'pin', har, strict: options['strict-pin'] === true, tabId });
        run.pinned = true;
        run.pinDetail ??= pinned;
      }
      const startUrl = flow.startUrl ? resolveUrlPlaceholders(flow.startUrl, flowVariables) : null;
      // timeoutMs is the whole goto's deadline (the server's first byte included — a cold staging server
      // can take longer than the 30 s default); the call budget stays above it.
      if (startUrl) await client.call('browser_navigate', { action: 'goto', url: startUrl, tabId, waitUntil: 'load', timeoutMs: 110_000 }, 140_000);
      result = await client.call('browser_recording', {
        action: 'replay',
        id: flow.id,
        tabId,
        timing: options.timing ?? 'recorded',
        signature: options.signature ?? 'lite',
        compare: options['no-compare'] !== true,
        seedKnownWorld: options.seed === true,
        stopOnFailure: true,
        variables: flowVariables,
        ...(envName ? { environment: envName } : {}),
        ...(project?.urlNormalizers?.length ? { urlNormalizers: project.urlNormalizers } : {}),
        ...(humanize.level ? { humanize: humanize.level } : {}),
        seed: humanize.seed,
      }, 1_900_000);
    } catch (err) {
      result = errorResult(flow, started, err);
    } finally {
      if (tabId != null) await client.call('browser_tabs', { action: 'close', tabId }).catch(() => {});
    }
    // A secret's value must never reach run.json or a report — not in a step
    // echo, not in a failure message quoting the field's content.
    pushFlow(run, flow, maskSecretsDeep(result, secrets.values), options);
    if (stopsSuite(rules, run.flows.at(-1).verdict)) {
      pushNotRun(run, flows.slice(flowIndex + 1), flow, options);
      break;
    }
  }
}

/** Extension engine: the v1 path — recordings in the person's browser, replayed on its current tab. */
async function runExtension({ client, options, project, target, variables, har, run, humanize }) {
  if (har) {
    const pinned = await client.call('browser_network', { action: 'pin', har, strict: options['strict-pin'] === true });
    run.pinned = true;
    run.pinDetail = pinned;
    log(options, `network pinned: ${pinned.operations} operations, ${pinned.responses} recorded responses`);
  }
  const { recordings = [] } = await client.call('browser_recording', { action: 'list', engine: 'extension' });
  let flows = await selectFlows(recordings, target, project, 'in this browser profile');
  const rules = await suiteRules(project, target);
  flows = orderFlows(flows, rules.order);
  const envName = run.environment;
  log(options, `${flows.length} flow(s) to run\n`);

  for (const [flowIndex, entry] of flows.entries()) {
    const started = Date.now();
    log(options, `▶ ${entry.name} (${entry.id})`);

    // The store's list rows are summaries: requires and parameters live on the
    // recording itself, and the preflight needs both before anything replays.
    const full = await client.call('browser_recording', { action: 'get', id: entry.id, engine: 'extension' }).catch(() => entry);
    const skip = evaluateRequires(full.requires, {
      environment: envName,
      ...environmentFacts(project?.environments?.[envName]),
      subject: envName ? `environment "${envName}"` : 'this run',
      hint: 'declare it in g9.project.json (the environment object form: { "baseUrl", "features", "build" })',
    });
    if (skip) {
      pushSkipped(run, entry, skip, options);
      continue;
    }
    const secrets = resolveSecrets(full.parameters, variables, process.env);
    if (secrets.missing.length) {
      pushSkipped(run, entry, `missing ${secrets.missing.join('; ')}`, options);
      continue;
    }

    let result;
    try {
      result = await client.call('browser_recording', {
        action: 'replay',
        id: entry.id,
        engine: 'extension',
        timing: options.timing ?? 'recorded',
        signature: options.signature ?? 'lite',
        compare: options['no-compare'] !== true,
        seedKnownWorld: options.seed === true,
        stopOnFailure: true,
        variables: { ...variables, ...secrets.values },
        ...(envName ? { environment: envName } : {}),
        ...(project?.urlNormalizers?.length ? { urlNormalizers: project.urlNormalizers } : {}),
        ...(humanize.level ? { humanize: humanize.level } : {}),
        seed: humanize.seed,
      }, 1_900_000);
    } catch (err) {
      result = errorResult(entry, started, err);
    }
    pushFlow(run, entry, maskSecretsDeep(result, secrets.values), options);
    if (stopsSuite(rules, run.flows.at(-1).verdict)) {
      pushNotRun(run, flows.slice(flowIndex + 1), entry, options);
      break;
    }
  }
  if (run.pinned) await client.call('browser_network', { action: 'unpin' }).catch(() => {});
}

function errorResult(flow, started, err) {
  return {
    id: flow.id, name: flow.name, verdict: 'ERROR', total: 0, passed: 0, failed: 1,
    durationMs: Date.now() - started, steps: [],
    failureMessage: String(err.message ?? err),
  };
}

function pushFlow(run, entry, result, options) {
  const failing = (result.steps ?? []).find((step) => !step.ok);
  run.flows.push({
    ...result,
    qaTestCaseIds: entry.qaTestCaseIds ?? [],
    tags: entry.tags ?? [],
    suite: entry.suite ?? null,
    ...(entry.file ? { file: entry.file } : {}),
    failureMessage: result.failureMessage ?? failing?.error ?? null,
    detail: failing ? `step ${failing.step} (${failing.type}): ${failing.error}` : null,
  });
  log(options, `  ${verdictLine(result)}\n`);
}

/**
 * A flow the preflight kept from running. SKIPPED is a first-class verdict —
 * it appears in run.json, junit.xml (<skipped>), report.html and the QA status
 * file — because a skip that is invisible is coverage silently lost, which is
 * the exact failure `requires` would otherwise introduce.
 */
function pushSkipped(run, flow, reason, options) {
  run.flows.push({
    id: flow.id,
    name: flow.name,
    verdict: 'SKIPPED',
    skipReason: reason,
    total: (flow.steps ?? []).length || (flow.stepCount ?? 0),
    passed: 0,
    failed: 0,
    durationMs: 0,
    steps: [],
    qaTestCaseIds: flow.qaTestCaseIds ?? [],
    tags: flow.tags ?? [],
    suite: flow.suite ?? null,
  });
  log(options, `  SKIPPED · ${reason}\n`);
}

/**
 * The flows a `stopOn: "failure"` suite never reached. NOT_RUN, deliberately
 * distinct from SKIPPED: a skip is a decision about THIS flow, not-run is
 * collateral of another flow's failure — and the entry names the culprit.
 */
function pushNotRun(run, remaining, stopper, options, { cause = 'stopOn' } = {}) {
  if (!remaining.length) return;
  // (3.8.2) A derailed app stops the suite whatever stopOn says; the reason says which of the two stopped it.
  const reason = cause === 'derailed'
    ? `not run — the app left its path in "${stopper.name}", so the suite stopped there`
    : `not run — the suite stopped after "${stopper.name}" (${run.flows.at(-1)?.verdict ?? 'failure'})`;
  for (const flow of remaining) {
    run.flows.push({
      id: flow.id,
      name: flow.name,
      verdict: 'NOT_RUN',
      skipReason: reason,
      total: (flow.steps ?? []).length || (flow.stepCount ?? 0),
      passed: 0,
      failed: 0,
      durationMs: 0,
      steps: [],
      qaTestCaseIds: flow.qaTestCaseIds ?? [],
      tags: flow.tags ?? [],
      suite: flow.suite ?? null,
    });
  }
  log(options, cause === 'derailed'
    ? `  the app left its path — ${remaining.length} flow(s) not run (stopped in "${stopper.name}")\n`
    : `  stopOn: failure — ${remaining.length} flow(s) not run (stopped after "${stopper.name}")\n`);
}

// -------------------------------------------------------------- devices

/**
 * The device platforms the project declares (g9.project.json "devices", lib/devices.mjs). This tool knows
 * no app by name: which package, port, flow folder and error screen belong to which app is the project's
 * data. The web loader reads the folders from here too, to skip them.
 */
function devicePlatformsOf(project) {
  return normalizeDevicePlatforms(project?.devices);
}

/** `--platform` -> the device platform profile, or an error naming the declared ones. */
function devicePlatformFor(project, name) {
  const { platforms, problems } = devicePlatformsOf(project);
  const device = Object.hasOwn(platforms, name ?? '') ? platforms[name] : null;
  if (!device) {
    const known = Object.keys(platforms);
    throw new Error(
      `--platform "${name ?? ''}" is not a known platform. Known: web${known.length ? `, ${known.join(', ')}` : ''}. ` +
        'A device platform is declared by the project under test, in g9.project.json "devices" (docs/DEVICE_BRIDGE.md)' +
        `${problems.length ? `; its entries have problems:\n- ${problems.join('\n- ')}` : '.'}`,
    );
  }
  return device;
}

/**
 * The one device a device command talks to: `--device`, or the only ready one adb sees.
 * Shared by `run` and `harvest`, which used to carry two copies of these messages.
 */
async function pickDevice(options, listDevices) {
  const devices = await listDevices();
  const usable = devices.filter((d) => d.state === 'device');
  if (!usable.length) {
    const detail = devices.length
      ? `adb sees ${devices.length} device(s) but none is ready: ` +
        devices.map((d) => `${d.serial} (${d.state})`).join(', ') +
        '. "unauthorized" means the tablet is showing a permission dialog — accept it.'
      : 'adb sees no devices. Check the cable and that USB debugging is on.';
    throw new Error(detail);
  }

  const serial = options.device === true ? null : (options.device ?? (usable.length === 1 ? usable[0].serial : null));
  if (!serial) {
    throw new Error(
      `${usable.length} devices are connected, so there is no unambiguous target: ` +
        usable.map((d) => `${d.serial}${d.model ? ` (${d.model})` : ''}`).join(', ') +
        '. Name one with --device <serial>.',
    );
  }
  return serial;
}

/** `--package`, else the platform's own package; `--package` with no value is a mistake, not "none". */
function packageFor(options, device) {
  if (options.package === true) throw new Error('--package needs a value, e.g. --package com.example.app');
  // (3.8.2) It goes into `adb shell` command lines: an application id, or nothing.
  if (options.package != null && !PACKAGE.test(String(options.package))) {
    throw new Error(`--package "${options.package}" is not an Android application id (e.g. com.example.app).`);
  }
  return options.package ?? device.package ?? null;
}

/** `--device-port` (`--port`, its v1 name on this path), else the platform's port. */
function devicePortFor(options, device) {
  return Number(options['device-port'] ?? options.port) || device.port || DEFAULT_BRIDGE_PORT;
}

/**
 * Run a suite against an app on a real device (or emulator) over the cable, through its QA bridge.
 *
 * ## Why this is a separate function and not a branch inside the browser path
 *
 * They share almost nothing operationally. There is no daemon, no extension, no tab, no HAR to
 * pin, no console to read. What they DO share is the flow format, the five verdicts and the report
 * — and those are shared through data, not through a common code path. Threading a device through
 * the browser runner's plumbing would have meant `if (device)` in a dozen places, which is how a
 * second platform quietly degrades the first.
 *
 * ## Flows come from disk here, not from a browser profile
 *
 * A device flow has no browser to live in, so `<flowsDir>/<the platform's flowsFolder>/**` IS the library.
 */
async function commandRunDevice({ options, project, reportDir, target, variables = {}, device }) {
  const { DeviceDriver, captureInto, deviceUrlFor, listDevices, needsNewerBridge, tapFidelity } = await import('./drivers/device.mjs');
  const { signingFor } = await import('./drivers/signing.mjs');

  // The flows first: a misplaced or invalid flow file is reported before anything talks to adb, so a
  // broken library is never mistaken for a missing device (and the check runs on a machine without one).
  let flows = await loadDeviceFlows(project, target, device, { warn: (message) => log(options, `  ! ${message}`) });
  const rules = await suiteRules(project, target, device.id);
  flows = orderFlows(flows, rules.order);

  const packageName = packageFor(options, device);
  // (3.8.13) --device-url: a bridge at an address (a relay to a phone on another machine, a simulator) — no adb at all.
  const direct = deviceUrlFor(options);
  const serial = direct ? false : await pickDevice(options, listDevices);

  const driver = new DeviceDriver({
    serial,
    ...(direct ? { host: direct.host } : {}),
    port: direct ? direct.port : devicePortFor(options, device),
    token: options.token === true ? '' : (options.token ?? ''),
    packageName,
    // (3.9) the project's folder: where the profile's savepoint commands run
    profile: { ...device, root: project?.dir ?? process.cwd() },
    signing: signingFor(device),
    log: (message) => log(options, `  ${message}`),
    // (3.8.9) `screenshot` steps keep their pictures beside the report
    artifactsDir: path.join(reportDir, 'screens'),
  });

  log(options, `${flows.length} ${device.id} flow(s) to run on ${direct ? direct.url : serial}${packageName ? ` (${packageName})` : ''}\n`);

  const envName = options.env && options.env !== true ? options.env : (project?.defaultEnvironment ?? null);
  const run = {
    format: 'g9/run',
    version: 1,
    // The app that was driven, not a constant: the platform's `label` (its name unless the project
    // keeps an older label for continuity). `app` says which build answered.
    platform: device.label,
    app: { framework: device.framework, package: packageName },
    // Labelled honestly. Actuating a control's own command proves the command works; it does not
    // prove a finger could have reached the control, and a report that does not say so invites
    // exactly that reading. Raised to `real-touch` below when the device declares it (tapFidelity).
    fidelity: 'gray-box',
    device: serial,
    startedAt: Date.now(),
    environment: envName,
    suite: target,
    pinned: false,
    flows: [],
  };

  const ready = await driver.connect();
  run.deviceInfo = ready.hello;
  run.app.package ??= DeviceDriver.helloPackage(ready.hello);
  await driver.acquire();

  // What this DEVICE declares, asked once per run and cached: qa.ping for the
  // build (also the report's provenance), qa.capabilities for the feature set.
  // An older app that does not answer them is an honest "unknown" — a flow
  // whose `requires` needs the answer is then SKIPPED with that reason, loudly.
  let deviceFactsCache = null;
  const deviceFacts = async () => {
    if (deviceFactsCache) return deviceFactsCache;
    const ping = await driver.command('qa.ping', {}).catch(() => null);
    const capabilities = await driver.command('qa.capabilities', {}).catch(() => null);
    const features = capabilities?.ok
      ? [...(capabilities.result?.features ?? []), ...(capabilities.result?.commands ?? [])].filter((f) => typeof f === 'string')
      : null;
    deviceFactsCache = {
      build: ping?.ok ? DeviceDriver.pingBuild(ping.result) : null,
      features,
      subject: `device ${serial}`,
      hint: 'the app build does not answer qa.ping/qa.capabilities — update the app on the device',
    };
    return deviceFactsCache;
  };
  run.provenance = await collectProvenance(project?.dir ?? process.cwd(), (await deviceFacts()).build);
  run.fidelity = tapFidelity((await deviceFacts()).features);

  try {
    for (const [flowIndex, flow] of flows.entries()) {
      const started = Date.now();
      log(options, `▶ ${flow.name} (${flow.id})`);

      // Preflight, BEFORE any command reaches the device.
      const skip = evaluateRequires(flow.requires, { environment: envName, ...(flow.requires ? await deviceFacts() : {}) });
      if (skip) {
        pushSkipped(run, flow, skip, options);
        continue;
      }
      const secrets = resolveSecrets(flow.parameters, variables, process.env);
      if (secrets.missing.length) {
        pushSkipped(run, flow, `missing ${secrets.missing.join('; ')}`, options);
        continue;
      }
      // A flow's own non-secret parameter defaults are its data when --data says nothing. Without
      // this a device flow that names `{{featureId}}` with a `default` failed on its first map step with
      // "Missing data parameter" — the default was documented and never read. --data still wins.
      const parameterDefaults = Object.fromEntries(
        Object.entries(flow.parameters ?? {})
          .filter(([, param]) => param && param.type !== 'secretRef' && 'default' in param)
          .map(([name, param]) => [name, param.default]),
      );
      const flowVariables = { ...parameterDefaults, ...variables, ...secrets.values };

      const steps = [];
      let failed = 0;
      // (3.8.8) Where the app's own checks stood before the flow: what they notice DURING it is the flow's.
      const noticedBefore = await driver.noticed(Number.MAX_SAFE_INTEGER).catch(() => null);
      // (3.8.9) A flow with an expectEvent step listens to the app's events for its whole length.
      await driver.prepareFlow(flow);
      // (3.9) A flow that writes (tag @write) is bracketed by savepoints of the app's data — the way back to before it,
      // and the evidence of what it left — when the device profile names a savepoint tool. A failed save is noted, not fatal.
      const writes = (flow.tags ?? []).includes('@write') && Array.isArray(driver.profile?.savepoint?.save);
      const spName = (when) => `${String(flow.id ?? 'flow').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 50)}.${when}`;
      const savepoints = {};
      if (writes) {
        const r = await driver.savepoint('save', spName('before')).catch((err) => ({ ok: false, error: String(err?.message ?? err) }));
        if (r.ok) savepoints.before = spName('before');
        else savepoints.beforeError = r.error;
        log(options, `  savepoint before: ${r.ok ? spName('before') : `not taken — ${r.error}`}`);
      }
      // (3.8.10) The start state the flow builds itself; a failed precondition fails the flow before any step.
      const pre = await driver.applyPreconditions(flow.preconditions).catch((err) => ({ ok: false, error: String(err?.message ?? err) }));
      if (pre.applied?.length) log(options, `  preconditions: ${pre.applied.join(', ')}`);
      if (!pre.ok) {
        failed += 1;
        steps.push({ step: 0, id: 'preconditions', action: 'preconditions', ok: false, error: pre.error });
        log(options, `  ✗ preconditions: ${pre.error}`);
      }

      // (3.9.4) Where a flow's time goes outside its steps (plan P2-07): before the first step, the steps, after the last.
      const stepsStarted = Date.now();
      let derailed = null;
      // (3.9) --timing on a device: every step already waits for the app's idle (adaptive, the device default; fast is
      // the same here). `recorded` also keeps the person's pause before a step (`gapMs`, from the app's recorder), what is
      // left of it after the previous step's own wait, capped at 10 s like the web replay — a debounce gets to fire.
      const recordedPace = options.timing === 'recorded';
      let lastStepEnd = Date.now();
      for (const [index, step] of (pre.ok ? (flow.steps ?? []) : []).entries()) {
        if (recordedPace && Number(step.gapMs) > 0) {
          const left = Math.min(Number(step.gapMs), 10_000) - (Date.now() - lastStepEnd);
          if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
        }
        let outcome;
        const stepStarted = Date.now();
        try {
          outcome = await driver.step(substituteDeviceStep(step, flowVariables), { first: index === 0 });
        } catch (err) {
          outcome = { ok: false, error: String(err.message ?? err) };
        }
        // (3.9.4) Every step's own time, waits and assertions included: where a flow's time goes (plan P2-07).
        // `durationMs` may be the bridge's own (the command on the device); `wallMs` is the step as the runner waited for it.
        outcome = { ...outcome, wallMs: Date.now() - stepStarted, ...(typeof outcome.durationMs === 'number' ? {} : { durationMs: Date.now() - stepStarted }) };
        // (3.9.2) `capture`: the answer's values for the later steps' {{name}} (taken before masking: a secret is never one).
        if (outcome.ok && step.capture) {
          const problem = captureInto(flowVariables, step.capture, outcome);
          if (problem) outcome = { ...outcome, ok: false, error: `Step "${step.id}": ${problem}` };
        }
        outcome = maskSecretsDeep(outcome, secrets.values);
        // (3.8.2) From the MASKED outcome: the reason and the crash-log evidence go to the reports and the log.
        if (outcome.derailed) derailed = { step: index + 1, id: step.id, action: step.action, reason: outcome.error, evidence: outcome.evidence ?? null };
        steps.push({ step: index + 1, id: step.id, action: step.action, ...outcome });
        // (3.16.1) A step that passed with a warning (an action that settled only after a busy reason's leak limit).
        for (const w of outcome.warnings ?? []) log(options, `  ⚠ step ${index + 1} (${step.action}): ${w}`);
        if (!outcome.ok) {
          failed += 1;
          log(options, `  ✗ step ${index + 1} (${step.action}): ${outcome.error}`);
          break; // stop on first failure: later steps run against a state nobody intended
        }
        lastStepEnd = Date.now();
        if (options.progress === true) log(options, `  · step ${index + 1}/${flow.steps.length} (${step.action})`);
      }

      const stepsEnded = Date.now();
      driver.endFlow();
      // (3.8.11) A failed flow keeps the app's state at the failure (trace + screen), before anything is put back.
      const failedStep = steps.find((s) => !s.ok);
      // (3.8.12) "flow failed: …" tells a trace explainer this capture IS the failure, not a trace taken on request.
      const failure = failed ? await driver.failureBundle(flow.id, `flow failed: step ${failedStep?.step ?? '?'} (${failedStep?.action ?? '?'}): ${failedStep?.error ?? ''}`).catch(() => null) : null;
      if (failure) log(options, `  failure bundle: ${[failure.trace, failure.screenshot].filter(Boolean).map((f) => path.relative(reportDir, f)).join(', ')}`);
      // (3.8.10) What the preconditions set is put back even when the flow failed: the next flow starts clean.
      const undoProblems = await driver.undoPreconditions();
      for (const p of undoProblems) log(options, `  ! precondition not undone: ${p}`);
      if (writes) {
        const r = await driver.savepoint('save', spName('after')).catch((err) => ({ ok: false, error: String(err?.message ?? err) }));
        if (r.ok) savepoints.after = spName('after');
        else savepoints.afterError = r.error;
        log(options, `  savepoint after: ${r.ok ? spName('after') : `not taken — ${r.error}`}`);
      }
      const passed = steps.filter((s) => s.ok).length;
      // (3.8.8) What the app's checks noticed while this flow ran — not a step's verdict, a finding to read.
      const noticedNow = noticedBefore ? await driver.noticed(noticedBefore.last).catch(() => null) : null;
      const noticed = (noticedNow?.violations ?? []).map((v) => ({ rule: v.rule, severity: v.severity, key: String(v.key ?? '').slice(0, 200), message: String(v.message ?? '').slice(0, 300), count: v.count ?? 1 }));
      for (const v of noticed) log(options, `  ⚠ noticed (${v.severity}): ${v.rule} — ${v.message}`);
      run.flows.push({
        id: flow.id,
        name: flow.name,
        // (3.8.2) A derailed flow is not a product verdict yet: the runner hands it to an agent and says "do not
        // file a bug until the cause is known" — FAIL_PRODUCT (what its DERAILED text matched) said the opposite.
        verdict: derailed ? 'FAIL_AUTOMATION' : (failed && needsNewerBridge(steps, driver.hello?.protocol ?? 1) ? 'SKIPPED' : verdictForDevice(steps, failed)),
        ...(failed && !derailed && needsNewerBridge(steps, driver.hello?.protocol ?? 1) ? { skipReason: needsNewerBridge(steps, driver.hello?.protocol ?? 1) } : {}),
        total: flow.steps?.length ?? 0,
        passed,
        failed,
        durationMs: Date.now() - started,
        phasesMs: { before: stepsStarted - started, steps: stepsEnded - stepsStarted, after: Date.now() - stepsEnded },
        steps,
        qaTestCaseIds: flow.qaTestCaseIds ?? [],
        tags: flow.tags ?? [],
        suite: flow.suite ?? null,
        ...(derailed ? { derailed } : {}),
        ...(noticed.length ? { noticed } : {}),
        ...(undoProblems.length ? { undoProblems } : {}),
        ...(writes ? { savepoints } : {}),
        ...(failure ? { failure: { ...failure, ...(failure.trace ? { trace: path.relative(reportDir, failure.trace) } : {}), ...(failure.screenshot ? { screenshot: path.relative(reportDir, failure.screenshot) } : {}) } } : {}),
      });
      log(options, `  ${failed ? '✗' : '✓'} ${passed}/${flow.steps?.length ?? 0}\n`);
      if (derailed) {
        // The app left the path: nothing after this can test what it was meant to, whatever stopOn says. Stop, and
        // hand the device to an agent with what it needs to look — never wait out the rest of the suite on it.
        log(options, [
          '  ⛔ مسیر عوض شد — فلو همین‌جا متوقف شد و به ایجنت سپرده می‌شود',
          `     کجا: قدم ${derailed.step} (${derailed.action}${derailed.id ? `، ${derailed.id}` : ''})`,
          `     چه دیدیم: ${derailed.reason}`,
          ...(derailed.evidence ? ['     آخرین خطای اپ:', ...derailed.evidence.split('\n').map((l) => `       ${l}`)] : []),
          '     ایجنت: صفحه را ببین (ui.snapshot / اسکرین‌شات)، لاگ اپ را بخوان، علت را پیدا و درست کن؛ تا آن موقع باگ ثبت نکن.',
          '',
        ].join('\n'));
        run.derailed = { flow: flow.id, ...derailed };
        pushNotRun(run, flows.slice(flowIndex + 1), flow, options, { cause: 'derailed' });
        break;
      }
      if (stopsSuite(rules, run.flows.at(-1).verdict)) {
        pushNotRun(run, flows.slice(flowIndex + 1), flow, options);
        break;
      }
    }
  } finally {
    // Always release. A crashed runner that keeps a lease locks the device until the TTL expires,
    // and the next person's first command is refused for a reason they cannot see.
    await driver.release();
  }

  run.finishedAt = Date.now();
  // The web path sets this and the summary line reads it; without it the device
  // path printed "NaNs". A summary that prints NaN is a summary people stop
  // reading, and it was one assignment away from being right.
  run.durationMs = run.finishedAt - run.startedAt;
  run.staleSkips = await updateSkipLedger(reportDir, run);
  const code = exitCodeFor(run, options['fail-on'] ?? 'surprise');
  await writeReports(reportDir, run);
  summarize(run, reportDir, code);
  return code;
}

/**
 * Substitute {{placeholders}} (and {{secret:…}}) into a device step's values.
 * The web replay engine substitutes inside the browser; the device path drives
 * steps itself, so it owes them the same resolution — a step is otherwise typed
 * into the app literally, braces and all.
 */
function substituteDeviceStep(step, variables = {}) {
  const resolve = (value) => {
    if (typeof value === 'string') {
      const exact = /^\{\{(?:secret:)?([A-Za-z_][A-Za-z0-9_.-]*)\}\}$/.exec(value);
      if (exact) {
        if (!(exact[1] in variables)) throw new Error(`Missing data parameter "${exact[1]}" required by ${JSON.stringify(value)}.`);
        return variables[exact[1]];
      }
      return value.replace(/\{\{(?:secret:)?([A-Za-z_][A-Za-z0-9_.-]*)\}\}/g, (whole, key) => {
        if (!(key in variables)) throw new Error(`Missing data parameter "${key}" required by ${JSON.stringify(value)}.`);
        return String(variables[key]);
      });
    }
    if (Array.isArray(value)) return value.map(resolve);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolve(item)]));
    }
    return value;
  };
  return resolve(step);
}

/**
 * Which device failures are the harness's fault rather than the product's.
 *
 * This is the same rule `AUTOMATION_FAILURE_PATTERNS` states for the browser
 * (extension/tools/replay.js) and `AutomationFailurePhrases` states for the
 * server: a message that describes the HARNESS or the ENVIRONMENT — a control
 * that could not be addressed, a command this bridge does not have, a device
 * that never answered, a readiness gate that never opened — is FAIL_AUTOMATION.
 * A message about something the app DID and did wrongly is FAIL_PRODUCT.
 *
 * It used to be four alternations inline, and the gap showed up the first time a
 * real device hit it: a background token refresh (`GET /api/session/refresh`) was still in
 * flight when the flow started, quiescence timed out with "still busy: …", and
 * the run was filed as FAIL_PRODUCT. `app.busy` reported `idle: true` seconds
 * later and the identical suite passed. Nothing was wrong with the product; a
 * readiness gate declining to proceed is that gate WORKING, which is exactly the
 * case the browser list calls out by name.
 *
 * Three copies of one rule is a defect in itself — three chances to drift, and
 * this is the drift. Keep them in step when any of them changes.
 */
const DEVICE_AUTOMATION_FAILURES = [
  // (3.8.10) The flow's own start state could not be built — setup, not the product.
  /^preconditions?[ .]/i,
  // Control identity — the recorded automation ids no longer address anything.
  /not found/i,
  /automationId/i,
  /no such/i,
  /could not find/i,
  /no visible control/i,

  // Commands this bridge cannot perform at all.
  /not supported/i,
  /unknown command/i,

  // The device was never reachable, or a person has not consented yet. Environment, never product.
  // (The bridge's own wording is "Live access has not been granted"; the older
  // paraphrase stays so a report written by an old build still classifies.)
  /did not answer/i,
  /live access has not been granted/i,
  /has not granted live access/i,
  /is offline/i,

  // Readiness gates that never opened. The gate doing its job is not a defect.
  /still busy/i,
  /timed out/i,
  /budget and was stopped/i,
];

function verdictForDevice(steps, failed) {
  if (!failed) return 'PASS';
  const bad = steps.find((s) => !s.ok);
  const message = bad?.error ?? '';
  return DEVICE_AUTOMATION_FAILURES.some((pattern) => pattern.test(message))
    ? 'FAIL_AUTOMATION'
    : 'FAIL_PRODUCT';
}

/**
 * Read a device platform's flows (`<flowsDir>/<flowsFolder>/**`) off disk and apply the same target grammar
 * the web path uses.
 *
 * (3.8.1) Only the flows a run selects must be valid. Every file was validated before selection, so one flow
 * written for a newer runner (or simply broken) stopped every run of the library, even of flows that did not
 * use what it used (field report, 2026-10-14). A selected flow that is invalid still refuses the run, naming
 * its file — as does any invalid file for `all`; one outside the run is a warning (`warn`).
 */
async function loadDeviceFlows(project, target, device, { warn = () => {} } = {}) {
  const root = flowsRoot(project);
  const folder = path.join(root, device.flowsFolder);

  // The same validator the web path runs, widened by the actions only the device
  // driver implements (dismiss, the map steps, list rows, popups, values — see
  // drivers/device.mjs). An invalid file used to reach the device and fail there,
  // step by step, with the file never named.
  const deviceActions = new Set([
    ...KNOWN_ACTIONS, 'dismiss', 'tapFeature', 'zoomToFeature', 'longPressFeature', 'selectItem', 'setValue', 'popupButton', 'bridge',
    'longPress', 'swipe', 'scroll', 'screenshot', 'expectEvent',
  ]);
  const entries = [];
  // (3.9) A FlowSpec FILE as the target (an agent's flow, an MCP server's pilot_flow): that one flow, validated the same
  // way — it need not live in the library.
  const fileTarget = typeof target === 'string' && /\.json$/i.test(target) && existsSync(path.resolve(target)) ? path.resolve(target) : null;
  for (const file of fileTarget ? [fileTarget] : await collectJson(folder)) {
    let spec;
    try {
      spec = JSON.parse(await readFile(file, 'utf8'));
    } catch (err) {
      entries.push({ file, spec: null, problems: [`it is not valid JSON: ${err.message}`] });
      continue;
    }
    const problems = validateFlowSpec(spec, { actions: deviceActions });
    // A flow written for another app is refused by name. Two apps (two builds of one product, say) can
    // share a vocabulary but not their automation ids, so a flow copied into the wrong folder would fail
    // step by step with "not found" and be filed as an automation failure instead of as a misplaced file.
    if (spec?.target?.kind && spec.target.kind !== device.flowKind) {
      problems.push(`target.kind is "${spec.target.kind}", but ${device.flowsFolder}/ holds "${device.flowKind}" flows.`);
    }
    problems.push(...foreignSecretSyntax(spec));
    entries.push({ file, spec, problems });
  }

  if (!entries.length) {
    throw new Error(
      `No ${device.id} flows found under ${folder}. Record one, or check flowsDir in g9.project.json.`,
    );
  }

  const flows = entries.filter((e) => e.spec && typeof e.spec === 'object').map((e) => e.spec);
  const all = !target || target === 'all' || !!fileTarget;
  let chosen;
  if (all) {
    chosen = flows;
  } else if (target.startsWith('suite:')) {
    const name = target.slice(6);
    const suite = await readSuite(root, name, device.id);
    chosen = requireSelection(suite ? applySelect(flows, suite.select ?? {}) : flows.filter((f) => f.suite === name), target, flows, suite);
  } else if (target.startsWith('tag:')) {
    const tag = target.slice(4);
    chosen = requireSelection(flows.filter((f) => (f.tags ?? []).includes(tag)), target, flows, null);
  } else {
    chosen = flows.filter((f) => f.id === target || f.name === target);
    if (!chosen.length) {
      throw new Error(
        `Nothing matched "${target}". Known ${device.id} flows:\n` +
          flows.map((f) => `  ${f.id}  ${f.name}`).join('\n'),
      );
    }
  }

  // A file that is not JSON has no id to select it by: it belongs to "all" and to nothing else.
  const selected = new Set(chosen);
  const invalid = entries.filter((e) => e.problems.length);
  const refused = invalid.filter((e) => (e.spec ? selected.has(e.spec) : all));
  if (refused.length) {
    throw new Error(refused.map((e) => `${e.file} is not a valid FlowSpec:\n- ${e.problems.join('\n- ')}`).join('\n\n'));
  }
  for (const e of invalid) {
    warn(`${e.file} is not a valid FlowSpec (not part of this run, so the run goes on): ${e.problems[0]}` +
      (e.problems.length > 1 ? ` (+${e.problems.length - 1} more)` : ''));
  }
  return chosen;
}

/**
 * `${secrets.NAME}` is not this runner's syntax, and nothing would resolve it: the step would type the
 * literal text into the app (a password field "filled" with a placeholder, the login failing as a
 * product defect). It is what CI systems and some agent briefs write, so it is refused with the fix.
 */
function foreignSecretSyntax(spec) {
  const names = [...new Set([...JSON.stringify(spec?.steps ?? []).matchAll(/\$\{\s*secrets\.([A-Za-z_][\w.-]*)\s*\}/g)].map((m) => m[1]))];
  return names.map((name) =>
    `"\${secrets.${name}}" is not resolved by this runner. Write "{{secret:${name}}}" and declare ` +
      `"parameters": { "${name}": { "type": "secretRef", "required": true } }; the value then comes from ` +
      `--data or the environment variable G9_SECRET_${name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}.`);
}

/** `suites/<name>.json`, else the platform's own `suites/<platform>.<name>.json`. */
async function readSuite(root, name, platform = null) {
  for (const candidate of [`${name}.json`, ...(platform ? [`${platform}.${name}.json`] : [])]) {
    try {
      return JSON.parse(await readFile(path.join(root, 'suites', candidate), 'utf8'));
    } catch {
      /* try the next shape */
    }
  }
  return null;
}

/**
 * Refuse a run that selected nothing.
 *
 * An empty selection is indistinguishable, in every report this runner writes,
 * from a suite whose flows all passed: `failed` is 0, the verdict is PASS and
 * the exit code is 0. Wire that to a release gate and the gate is green forever
 * — loudest exactly when someone renames a tag, points at the wrong flows
 * directory, or defines a suite before recording anything for it. A suite that
 * matches nothing is a broken suite, and the only safe report is a refusal that
 * says which selector emptied it.
 */
function requireSelection(chosen, target, all, suite) {
  if (chosen.length) return chosen;

  const criteria = suite?.select
    ? Object.entries(suite.select)
        .map(([k, v]) => `    ${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
        .join('\n')
    : target.startsWith('tag:')
      ? `    tag: ${target.slice(4)}`
      : '    (matched on the flow\'s own suite field)';

  throw new Error(
    `"${target}" selected 0 of ${all.length} flow(s), so there is nothing to run.\n` +
      `A suite that matches nothing reports PASS, which is why this is an error instead.\n` +
      `  selection:\n${criteria}\n` +
      `  available:\n` +
      all
        .slice(0, 20)
        .map((f) => `    ${f.id}  [${(f.tags ?? []).join(' ') || 'no tags'}]`)
        .join('\n') +
      (all.length > 20 ? `\n    … and ${all.length - 20} more` : ''),
  );
}

function applySelect(flows, select) {
  let chosen = flows;
  if (select.platform) chosen = chosen.filter((f) => (f.platform ?? f.target?.kind ?? 'web') === select.platform);
  if (select.folder) chosen = chosen.filter((f) => (f.folder ?? '').startsWith(select.folder));
  if (select.suite) chosen = chosen.filter((f) => f.suite === select.suite);
  if (select.tags?.length) chosen = chosen.filter((f) => select.tags.every((t) => (f.tags ?? []).includes(t)));
  if (select.anyTags?.length) chosen = chosen.filter((f) => select.anyTags.some((t) => (f.tags ?? []).includes(t)));
  if (select.excludeTags?.length) {
    chosen = chosen.filter((f) => !select.excludeTags.some((t) => (f.tags ?? []).includes(t)));
  }
  if (select.ids?.length) chosen = chosen.filter((f) => select.ids.includes(f.id));
  return chosen;
}

/**
 * (3.2) A flow file's sidecar (daemon/flows.js): `login.approved.json` and `login.baselines/*.png`
 * beside `login.flow.json`. `{}` when there is none — the launched store then keeps the baselines
 * and known world it already has (extension/lib/flowsync.js importFlow).
 */
async function readSidecar(project, relFile) {
  if (!relFile || !relFile.endsWith('.flow.json')) return {};
  const base = path.join(flowsRoot(project), relFile.slice(0, -'.flow.json'.length));
  let approved;
  try {
    approved = JSON.parse(await readFile(`${base}.approved.json`, 'utf8'));
  } catch (err) {
    if (err?.code === 'ENOENT') return {};
    throw new Error(`${relFile.replace(/\.flow\.json$/, '.approved.json')} is not valid JSON: ${err.message}`);
  }
  const images = {};
  for (const b of Object.values(approved?.baselines ?? {})) {
    if (!b?.image || !/^[\w.-]{1,80}\.png$/.test(b.image)) continue;
    try { images[b.image] = (await readFile(path.join(`${base}.baselines`, b.image))).toString('base64'); } catch { /* the fingerprint still compares */ }
  }
  return { approved, images };
}

async function collectJson(dir, out = []) {
  const { readdir } = await import('node:fs/promises');
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      await collectJson(full, out);
    } else if (entry.name.endsWith('.flow.json')) out.push(full);
  }
  return out;
}

// ------------------------------------------------------------ verdicts, summary

function verdictLine(result) {
  if (result.verdict === 'SKIPPED' || result.verdict === 'NOT_RUN') {
    return `${result.verdict} · ${result.skipReason ?? ''}`;
  }
  const bits = [`${result.verdict ?? 'ERROR'}`, `${result.passed ?? 0}/${result.total ?? 0} steps`];
  if (result.surprises?.length) {
    const fails = result.surprises.filter((s) => s.effectiveSeverity === 'fail').length;
    bits.push(`${result.surprises.length} surprise(s)${fails ? `, ${fails} at failure level` : ''}`);
  }
  if (result.warnings?.length) bits.push(`${result.warnings.length} warning(s)`);
  if (result.knownWorld && !result.knownWorld.runs) bits.push('no known world — run with --seed once');
  if (result.failureMessage && result.verdict === 'ERROR') bits.push(result.failureMessage.split('\n')[0].slice(0, 160));
  return bits.join(' · ');
}

/**
 * The exit code, and the reason it is configurable.
 *
 * A team adopting this will not want a brand-new surprise detector blocking
 * their pipeline on day one — they want to watch it for a fortnight first. So
 * `--fail-on failure` keeps the gate where it was, and moving to
 * `--fail-on surprise` is a decision somebody makes deliberately once they
 * trust it.
 */
function exitCodeFor(run, failOn) {
  const has = (verdict) => run.flows.some((flow) => flow.verdict === verdict);
  // Precedence when results are mixed: 1 > 2 > 5 > 3 > 0. A product failure
  // dominates everything; a broken test beats a broken runner (both need a
  // person, but different people); ERROR (5) is the runner's own fault and
  // must never masquerade as a product regression. SKIPPED and NOT_RUN never
  // redden a run by themselves — they are reported, aged and warned about.
  if (has('FAIL_PRODUCT')) return EXIT.PRODUCT;
  if (has('FAIL_AUTOMATION')) return EXIT.AUTOMATION;
  if (has('ERROR')) return EXIT.ERROR;
  if (failOn !== 'failure' && has('SURPRISE')) return EXIT.SURPRISE;
  if (failOn === 'warning' && has('PASS_WITH_WARNING')) return EXIT.SURPRISE;
  return EXIT.OK;
}

function summarize(run, reportDir, code) {
  const counts = run.flows.reduce((acc, f) => { acc[f.verdict] = (acc[f.verdict] ?? 0) + 1; return acc; }, {});
  const parts = Object.entries(counts).map(([verdict, n]) => `${verdict}=${n}`).join(' ');
  console.log(`\n${parts || 'nothing ran'}  ·  ${Math.round(run.durationMs / 100) / 10}s  ·  exit ${code}`);
  // A skip nobody re-visits is coverage silently rotting. 14 days is long
  // enough for "waiting on the next build" and far too long for "forgotten".
  for (const stale of run.staleSkips ?? []) {
    console.log(
      `⚠ ${stale.flowId} (${stale.environment}): این فلو ۱۴+ روز است اجرا نشده — پوشش در حال آب رفتن است ` +
        `(skipped since ${new Date(stale.firstSkippedAt).toISOString().slice(0, 10)}: ${stale.lastReason})`,
    );
  }
  if (run.humanize?.seed != null) console.log(`humanize seed: ${run.humanize.seed} (pass --humanize-seed ${run.humanize.seed} to reproduce the motion)`);
  console.log(`reports: ${reportDir}`);
}

/**
 * The skip ledger: `<reportDir>/skips.json`, `(flowId + environment)` →
 * `{ firstSkippedAt, lastReason }`.
 *
 * A run that SKIPS a flow files it (keeping the first date); a run that
 * actually executes the flow — any verdict, even a failure — removes it. A
 * NOT_RUN flow touches nothing: it was neither skipped on its own account nor
 * executed. Entries older than 14 days come back as `staleSkips`, which the
 * summary and report.html turn into a loud warning.
 *
 * → the stale entries. A ledger that cannot be read is reported and replaced,
 * never silently trusted or silently discarded.
 */
async function updateSkipLedger(reportDir, run) {
  const file = path.join(reportDir, 'skips.json');
  let ledger = { format: 'g9/skips', version: 1, entries: {} };
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object') {
      ledger.entries = { ...parsed.entries };
    } else {
      console.error(`g9: ${file} does not look like a skip ledger; starting a fresh one.`);
    }
  } catch (err) {
    if (err?.code !== 'ENOENT') console.error(`g9: ${file} could not be read (${err.message}); starting a fresh skip ledger.`);
  }

  const environment = run.environment ?? 'default';
  const now = Date.now();
  for (const flow of run.flows ?? []) {
    const key = `${flow.id}::${environment}`;
    if (flow.verdict === 'SKIPPED') {
      const existing = ledger.entries[key];
      ledger.entries[key] = {
        firstSkippedAt: Number(existing?.firstSkippedAt) || now,
        lastReason: flow.skipReason ?? '(no reason recorded)',
      };
    } else if (flow.verdict !== 'NOT_RUN') {
      delete ledger.entries[key];
    }
  }

  const cutoff = now - 14 * 24 * 60 * 60 * 1000;
  const stale = [];
  for (const [key, entry] of Object.entries(ledger.entries)) {
    const at = Number(entry?.firstSkippedAt) || now;
    if (at > cutoff) continue;
    const split = key.lastIndexOf('::');
    stale.push({
      flowId: split > -1 ? key.slice(0, split) : key,
      environment: split > -1 ? key.slice(split + 2) : environment,
      firstSkippedAt: at,
      lastReason: entry?.lastReason ?? null,
    });
  }

  await mkdir(reportDir, { recursive: true });
  await writeFile(file, `${JSON.stringify(ledger, null, 2)}\n`, 'utf8');
  return stale;
}

/**
 * Where this run's flows came from and what they ran against:
 * `{ gitCommit, gitBranch, appBuild }`. git is asked in the directory holding
 * g9.project.json (the flows' repository, not the runner's); a machine without
 * git, or a directory outside any repository, yields nulls rather than a
 * failed run — provenance is context, never a gate.
 */
async function collectProvenance(dir, appBuild = null) {
  const { execFile } = await import('node:child_process');
  const git = (args) => new Promise((resolve) => {
    execFile('git', args, { cwd: dir ?? process.cwd(), windowsHide: true }, (err, stdout) => {
      resolve(err ? null : (String(stdout).trim() || null));
    });
  });
  const [gitCommit, gitBranch] = await Promise.all([
    git(['rev-parse', 'HEAD']),
    git(['rev-parse', '--abbrev-ref', 'HEAD']),
  ]);
  return { gitCommit, gitBranch, appBuild: appBuild ?? null };
}

// ------------------------------------------------------------ other commands

async function commandList({ options }) {
  const project = await loadProject(options.project === true ? undefined : options.project);
  const disk = await loadDiskFlows(project).catch((err) => {
    console.log(`flow library: ${err.message}`);
    return [];
  });
  if (disk.length) {
    console.log(`Repository (${flowsRoot(project)}):`);
    for (const f of disk) console.log(`  ${[f.id, f.name, f.suite ? `suite:${f.suite}` : null, f.tags?.length ? f.tags.map((t) => `#${t}`).join(' ') : null, `${(f.steps ?? []).length} steps`].filter(Boolean).join('  ·  ')}`);
    console.log('');
  }
  const { client } = await connect(options);
  try {
    const { recordings = [], problems } = await client.call('browser_recording', { action: 'list' });
    if (!recordings.length && !disk.length) { console.log('No flows.'); return EXIT.OK; }
    if (recordings.length) console.log('Browser stores:');
    for (const r of recordings) {
      const bits = [r.id, r.name, r.engine ? `[${r.engine}]` : null];
      if (r.suite) bits.push(`suite:${r.suite}`);
      if (r.tags?.length) bits.push(r.tags.map((t) => `#${t}`).join(' '));
      bits.push(`${r.stepCount} steps`);
      if (r.flaky?.detected) bits.push('FLAKY');
      console.log(`  ${bits.filter(Boolean).join('  ·  ')}`);
    }
    for (const p of problems ?? []) console.log(`  (store unavailable: ${p})`);
    return EXIT.OK;
  } finally { client.close(); }
}

/**
 * A tab to run a flow in, for commands that need one. Launched: a fresh tab on
 * the flow's start URL in the run's engine (the flow imported from the
 * repository first, when it is there). Extension: the current tab.
 */
async function flowTab(client, options, id, { url = null } = {}) {
  if (engineChoice(options) === 'extension') return { tabId: null, engine: null, close: async () => {} };
  const launched = await ensureLaunchedEngine(client, options);
  const project = await loadProject(options.project === true ? undefined : options.project).catch(() => null);
  const disk = await loadDiskFlows(project).catch(() => []);
  const spec = disk.find((f) => f.id === id);
  if (spec) {
    const { file, ...clean } = spec;
    const side = await readSidecar(project, file);
    await client.call('browser_recording', { action: 'import_spec', spec: clean, id: clean.id, engine: 'launched', ...side });
  }
  const start = url ?? spec?.startUrl ?? (await client.call('browser_recording', { action: 'get', id, engine: 'launched' }).catch(() => null))?.startUrl ?? 'about:blank';
  const opened = await client.call('browser_tabs', { action: 'open', url: start, engine: launched.info.engineId });
  return {
    tabId: opened.tabId,
    engine: launched,
    close: async () => {
      await client.call('browser_tabs', { action: 'close', tabId: opened.tabId }).catch(() => {});
      await releaseEngine(client, launched, options);
    },
  };
}

async function commandCalibrate({ options }) {
  const id = requireTarget(options, 'calibrate');
  const { client } = await connect(options);
  let tab = null;
  try {
    tab = await flowTab(client, options, id);
    const project = await loadProject(options.project === true ? undefined : options.project).catch(() => null);
    const result = await client.call('browser_recording', {
      action: 'calibrate', id, timing: options.timing ?? 'recorded',
      ...(tab.tabId != null ? { tabId: tab.tabId } : {}),
      // The noise mask belongs to the environment it was measured on.
      ...(options.env && options.env !== true ? { environment: options.env } : {}),
      ...(project?.urlNormalizers?.length ? { urlNormalizers: project.urlNormalizers } : {}),
    }, 1_900_000);
    console.log(`${result.volatileKeys} volatile item(s) recorded.`);
    console.log(result.note);
    for (const key of result.volatile ?? []) console.log(`  · ${key}`);
    return EXIT.OK;
  } finally {
    await tab?.close();
    client.close();
  }
}

async function commandApprove({ options }) {
  const id = requireTarget(options, 'approve');
  const { client } = await connect(options);
  try {
    const result = await client.call('browser_recording', {
      action: 'approve', id, engine: engineChoice(options), by: options.by ?? 'runner', note: options.note === true ? null : options.note,
      // Approvals land in the environment the reviewed run ran on; naming one
      // that disagrees is refused by the engine (extension/tools/replay.js).
      ...(options.env && options.env !== true ? { environment: options.env } : {}),
    });
    console.log(
      `Known world for ${id} (${result.engine ?? engineChoice(options)} store): ${result.runs} approved run(s), ` +
      `${result.networkOperations} network operations, ${result.consoleSignatures} console signatures, ` +
      `${result.steps} steps, ${result.volatileKeys} volatile.`,
    );
    return EXIT.OK;
  } finally { client.close(); }
}

/**
 * A/B shadow run: the same flow against two builds, diffed against each other.
 *
 * ## Why this exists alongside the known world
 *
 * An approved baseline answers "has this flow changed since somebody last blessed it". In a product
 * that ships several times a week, that baseline goes stale between blessings and the answer drifts
 * towards "yes, lots, and nobody remembers which parts were fine".
 *
 * A/B asks a sharper question: **what does THIS build do differently from THAT one, right now.**
 * Both sides run minutes apart on the same machine, same browser, same data, so almost everything
 * that would otherwise be noise cancels out, and what is left is attributable to the build.
 *
 * ## Why it reuses `calibrateVolatile`
 *
 * Calibration already answers "what differed between two runs of the same flow" — it was written
 * for two runs of the SAME build, to find noise. Point it at two different builds and the identical
 * computation answers "what changed", because the only thing that varies is which side is supposed
 * to be identical. One implementation, two readings.
 *
 * ## The honest caveat
 *
 * This finds differences, not regressions. A deliberate feature and a defect look the same from
 * here, and only a human can say which is which — so the output is a diff to read, and the exit
 * code stays 0 unless a side actually failed to run.
 */
async function commandAb({ options }) {
  const id = requireTarget(options, 'ab');
  const urlA = options.a;
  const urlB = options.b;
  if (!urlA || !urlB || urlA === true || urlB === true) {
    throw new Error('g9 ab needs --a <url> and --b <url>: the two builds to compare.');
  }

  const { client } = await connect(options);
  const launched = engineChoice(options) === 'launched';
  const store = launched ? 'launched' : 'extension';
  try {
    const runSide = async (label, url) => {
      log(options, `▶ ${label}: ${url}`);
      const tab = launched ? await flowTab(client, options, id, { url }) : null;
      try {
        if (!launched) await client.call('browser_navigate', { action: 'goto', url, waitUntil: 'load' });
        const run = await client.call('browser_recording', {
          action: 'replay', id, timing: options.timing ?? 'recorded',
          signature: 'full', compare: false, stopOnFailure: false,
          ...(tab ? { tabId: tab.tabId } : { engine: 'extension' }),
        }, 1_900_000);
        const signature = await client.call('browser_recording', { action: 'signature', id, engine: store });
        log(options, `  ${run.verdict} · ${run.passed}/${run.total} steps`);
        return { run, signature };
      } finally {
        await tab?.close();
      }
    };

    const a = await runSide('A (reference)', urlA);
    const b = await runSide('B (candidate)', urlB);

    const differences = calibrateVolatile(a.signature, b.signature);

    console.log('');
    if (!differences.length) {
      console.log('No observable difference between the two builds for this flow.');
    } else {
      console.log(`${differences.length} difference(s) between A and B:`);
      for (const key of differences) console.log(`  · ${key}`);
      console.log('');
      console.log('These are DIFFERENCES, not verdicts — a shipped feature and a regression look the');
      console.log('same from here. Read them, then decide.');
    }

    if (options.report && options.report !== true) {
      const dir = path.resolve(options.report);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'ab.json'), `${JSON.stringify({
        flowId: id, a: { url: urlA, verdict: a.run.verdict }, b: { url: urlB, verdict: b.run.verdict },
        differences,
      }, null, 2)}\n`, 'utf8');
      console.log(`\nwrote ${path.join(dir, 'ab.json')}`);
    }

    // A difference is information, not a failure. Only a side that could not run is an error.
    const brokeA = a.run.verdict === 'FAIL_AUTOMATION' || a.run.verdict === 'ERROR';
    const brokeB = b.run.verdict === 'FAIL_AUTOMATION' || b.run.verdict === 'ERROR';
    return brokeA || brokeB ? EXIT.AUTOMATION : EXIT.OK;
  } finally {
    client.close();
  }
}

async function commandSpec({ options }) {
  const id = requireTarget(options, 'spec');
  const { client } = await connect(options);
  try {
    const args = { action: 'export_spec', id, includeImages: true };
    if (options.engine && options.engine !== true) args.engine = engineChoice(options);
    const result = await client.call('browser_recording', args);
    if (options.out && options.out !== true) {
      const out = path.resolve(options.out);
      await mkdir(path.dirname(out), { recursive: true });
      await writeFile(out, result.json, 'utf8');
      console.log(`Wrote ${out}`);
      // (3.2) What a person approved goes beside it, the way the flow library writes it:
      // login.flow.json → login.approved.json and login.baselines/<step>.png.
      if (result.approved && out.endsWith('.flow.json')) {
        const base = out.slice(0, -'.flow.json'.length);
        const { approvedJson } = await import('../extension/lib/approved.js');
        await writeFile(`${base}.approved.json`, approvedJson(result.approved), 'utf8');
        const names = Object.keys(result.images ?? {}).filter((n) => /^[\w.-]{1,80}\.png$/.test(n));
        if (names.length) await mkdir(`${base}.baselines`, { recursive: true });
        for (const name of names) await writeFile(path.join(`${base}.baselines`, name), Buffer.from(result.images[name], 'base64'));
        console.log(`Wrote ${base}.approved.json${names.length ? ` and ${names.length} baseline image(s)` : ''}`);
      }
    } else {
      process.stdout.write(result.json);
    }
    return EXIT.OK;
  } finally { client.close(); }
}

// ----------------------------------------------------------------- harvest

/**
 * `g9 harvest --platform <device> [--device <serial>] [--out <dir>]`
 *
 * Pull recorded flow CANDIDATES off a device: the app's passive recorder keeps
 * what a person did (command/activity steps with timing) in a ring buffer, and
 * `flow.record.harvest` returns and drains it. Each candidate lands as
 * `<flowsDir>/<flowsFolder>/candidates/<yyyyMMdd-HHmm>-<n>.candidate.json` — raw
 * material for a human to turn INTO a flow, deliberately NOT a FlowSpec: the
 * flow loaders only read `*.flow.json`, and the daemon's library skips
 * `*.candidate.json` by name, so a candidate can never run by accident.
 *
 * The device's steps are passed through OPAQUELY: whatever shape the app's
 * recorder emits is what the file holds. This side only wraps them in an
 * envelope (format, capture time, device, provenance) — interpreting them here
 * would weld the runner to a recorder that is still growing.
 */
async function commandHarvest({ options }) {
  if (!options.platform || options.platform === true || options.platform === 'web') {
    throw new Error('g9 harvest works on a device: pass --platform <a device platform from g9.project.json "devices"> (web flows are recorded in the browser, side panel → Record).');
  }
  const project = await loadProject(options.project === true ? undefined : options.project);
  const device = devicePlatformFor(project, options.platform);
  const { DeviceDriver, listDevices } = await import('./drivers/device.mjs');
  const { signingFor } = await import('./drivers/signing.mjs');

  const packageName = packageFor(options, device);
  const serial = await pickDevice(options, listDevices);
  const driver = new DeviceDriver({
    serial,
    port: devicePortFor(options, device),
    token: options.token === true ? '' : (options.token ?? ''),
    packageName,
    // (3.9) the project's folder: where the profile's savepoint commands run
    profile: { ...device, root: project?.dir ?? process.cwd() },
    signing: signingFor(device),
    log: (message) => log(options, `  ${message}`),
  });

  const outDir = options.out && options.out !== true
    ? path.resolve(options.out)
    : path.join(flowsRoot(project), device.flowsFolder, 'candidates');

  await driver.connect();
  await driver.acquire('g9-harvest');
  try {
    const ping = await driver.command('qa.ping', {}).catch(() => null);
    const build = ping?.ok ? DeviceDriver.pingBuild(ping.result) : null;

    const res = await driver.command('flow.record.harvest', {});
    if (!res.ok) {
      if (/unknown command|not supported/i.test(String(res.error ?? ''))) {
        console.log(
          `This device's app build (${build ?? 'unknown — it does not answer qa.ping either'}) does not know ` +
            '"flow.record.harvest" yet. Harvesting needs a harvest-capable app build: update the app ' +
            'on the device, use it for a while, then run this again.',
        );
        return EXIT.RUNNER;
      }
      throw new Error(`flow.record.harvest failed on ${serial}: ${res.error}`);
    }

    const candidates = Array.isArray(res.result?.candidates) ? res.result.candidates : [];
    if (!candidates.length) {
      console.log(`No candidates on ${serial} — the recorder's buffer is empty. Use the app, then harvest again.`);
      return EXIT.OK;
    }

    const provenance = await collectProvenance(project?.dir ?? process.cwd(), build);
    const stamp = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const prefix = `${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}-${pad(stamp.getHours())}${pad(stamp.getMinutes())}`;
    await mkdir(outDir, { recursive: true });
    const files = [];
    for (const [index, candidate] of candidates.entries()) {
      const body = {
        ...candidate,
        format: 'g9/flow-candidate',
        schemaVersion: 1,
        tags: ['@candidate'],
        capturedAt: candidate?.startedAt ?? Date.now(),
        device: serial,
        provenance,
        steps: candidate?.steps ?? [],
      };
      const file = path.join(outDir, `${prefix}-${index + 1}.candidate.json`);
      await writeFile(file, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
      files.push(file);
      console.log(`wrote ${file} (${body.steps.length} step(s))`);
    }
    console.log(`\n${files.length} candidate(s) from ${serial}. They are raw material, not flows: review one, turn it into a *.flow.json, and delete the candidate.`);
    return EXIT.OK;
  } finally {
    await driver.release();
  }
}

function requireTarget(options, command) {
  const id = options._[0];
  if (!id) throw new Error(`g9 ${command} needs a flow id. Run "g9 list" to see them.`);
  return id;
}

function log(options, message) {
  if (options.quiet !== true) console.log(message);
}

// ------------------------------------------------------------------- entry

const COMMANDS = {
  run: commandRun,
  list: commandList,
  calibrate: commandCalibrate,
  approve: commandApprove,
  spec: commandSpec,
  ab: commandAb,
  harvest: commandHarvest,
};

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (command === 'help' || options.help) {
    console.log(HELP);
    return EXIT.OK;
  }
  const handler = COMMANDS[command];
  if (!handler) {
    console.error(`Unknown command "${command}".`);
    console.log(HELP);
    return EXIT.RUNNER;
  }
  try {
    return await handler({ options });
  } catch (err) {
    console.error(`\n${err.message ?? err}`);
    return EXIT.RUNNER;
  }
}

process.exitCode = await main();
