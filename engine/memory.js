/**
 * (3.15) Memory of the node and of each launched browser, for a scheduler that spreads work over
 * several nodes (browser_engine action:"list", browser_status).
 *
 * Field report, 2026-12-08: a node ran one Engine 2 per scan and one context per replay job; it reached
 * its container's 3 GiB limit, and from then on every launch failed with "Browser.getVersion did not
 * return after 30s". The scheduler could only count engines. Now it can read how full the node is.
 *
 * - `nodeMemory()`: the daemon's own RSS, the machine's total/free, and — in a container — the cgroup's
 *   limit and working set (usage minus inactive file cache, as `docker stats` counts it). `usedFraction`
 *   is the working set over the cgroup limit when there is one, else used over total; `nearLimit` is
 *   true from NEAR_LIMIT on. Two small file reads; never throws.
 * - `processTreeMemory(pid)`: the RSS summed over a browser's process tree. Linux only (/proc): the
 *   nodes run there, and Windows/macOS have no cheap way without spawning a process per call. The sum
 *   counts pages shared between Chrome's processes more than once, so it is an upper bound.
 * - (3.16) `pidMemory(pids)` / `processListMemory(list)`: the memory of the processes a browser lists itself
 *   (CDP SystemInfo.getProcessInfo), on every platform — one `tasklist` on Windows, one `ps` on macOS,
 *   /proc on Linux — with the share of each process type. Used where /proc is not, and by the engine guard
 *   (daemon/hostwatch.js).
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const NEAR_LIMIT = 0.85;

async function readText(file) {
  try {
    return (await fs.readFile(file, 'utf8')).trim();
  } catch {
    return null;
  }
}

const num = (s) => (s != null && /^\d+$/.test(s) ? Number(s) : null);

/** cgroup v2 (memory.max, memory.current, memory.stat inactive_file), else v1. → { limitBytes, usageBytes, workingSetBytes } | null */
export async function cgroupMemory({ root = '/sys/fs/cgroup', platform = process.platform } = {}) {
  if (platform !== 'linux') return null;
  const stat = async (file, key) => {
    const text = await readText(file);
    const m = text && new RegExp(`^${key} (\\d+)$`, 'm').exec(text);
    return m ? Number(m[1]) : 0;
  };
  const v2 = num(await readText(path.join(root, 'memory.current')));
  if (v2 != null) {
    const max = await readText(path.join(root, 'memory.max'));
    const inactive = await stat(path.join(root, 'memory.stat'), 'inactive_file');
    return { limitBytes: num(max), usageBytes: v2, workingSetBytes: Math.max(0, v2 - inactive) };
  }
  const v1 = num(await readText(path.join(root, 'memory', 'memory.usage_in_bytes')));
  if (v1 == null) return null;
  let limit = num(await readText(path.join(root, 'memory', 'memory.limit_in_bytes')));
  // v1 says "no limit" with a huge number (PAGE_COUNTER_MAX), not "max".
  if (limit != null && limit >= 2 ** 60) limit = null;
  const inactive = await stat(path.join(root, 'memory', 'memory.stat'), 'total_inactive_file');
  return { limitBytes: limit, usageBytes: v1, workingSetBytes: Math.max(0, v1 - inactive) };
}

/** The node as a whole. → { daemonRssBytes, totalBytes, freeBytes, cgroup?, usedFraction, nearLimit, cpus, loadAvg? } */
export async function nodeMemory(opts = {}) {
  const totalBytes = opts.totalBytes ?? os.totalmem();
  const freeBytes = opts.freeBytes ?? os.freemem();
  let cgroup = null;
  try {
    cgroup = await cgroupMemory(opts);
  } catch {
    cgroup = null;
  }
  const limited = cgroup?.limitBytes && cgroup.limitBytes < totalBytes;
  const usedFraction = limited ? cgroup.workingSetBytes / cgroup.limitBytes : totalBytes ? (totalBytes - freeBytes) / totalBytes : null;
  const platform = opts.platform ?? process.platform;
  return {
    daemonRssBytes: opts.daemonRssBytes ?? process.memoryUsage.rss(),
    totalBytes,
    freeBytes,
    ...(cgroup ? { cgroup } : {}),
    limitBytes: limited ? cgroup.limitBytes : totalBytes,
    usedFraction: usedFraction == null ? null : Math.round(usedFraction * 1000) / 1000,
    nearLimit: usedFraction != null && usedFraction >= NEAR_LIMIT,
    cpus: os.cpus()?.length ?? null,
    ...(platform === 'win32' ? {} : { loadAvg: os.loadavg().map((n) => Math.round(n * 100) / 100) }),
  };
}

/**
 * The RSS of `rootPid` and every process under it. One pass over /proc (PPid and VmRSS of each
 * process). → { rssBytes, processes } | { rssBytes: null, unavailable }
 */
export async function processTreeMemory(rootPid, { procRoot = '/proc', platform = process.platform } = {}) {
  if (!Number.isInteger(rootPid) || rootPid <= 0) return { rssBytes: null, unavailable: 'the browser\'s process id is not known' };
  if (platform !== 'linux') return { rssBytes: null, unavailable: `measured on Linux only (this node runs ${platform})` };
  let entries;
  try {
    entries = (await fs.readdir(procRoot)).filter((n) => /^\d+$/.test(n));
  } catch (err) {
    return { rssBytes: null, unavailable: `${procRoot} could not be read: ${err.message}` };
  }
  const rows = await Promise.all(entries.map(async (n) => {
    const text = await readText(path.join(procRoot, n, 'status'));
    if (!text) return null;
    const ppid = /^PPid:\s+(\d+)/m.exec(text);
    const rss = /^VmRSS:\s+(\d+)\s*kB/m.exec(text);
    return { pid: Number(n), ppid: ppid ? Number(ppid[1]) : 0, rss: rss ? Number(rss[1]) * 1024 : 0 };
  }));
  const children = new Map();
  const byPid = new Map();
  for (const r of rows) {
    if (!r) continue;
    byPid.set(r.pid, r);
    if (!children.has(r.ppid)) children.set(r.ppid, []);
    children.get(r.ppid).push(r.pid);
  }
  if (!byPid.has(rootPid)) return { rssBytes: null, unavailable: `process ${rootPid} is not running` };
  let rssBytes = 0;
  let processes = 0;
  const seen = new Set();
  const stack = [rootPid];
  while (stack.length) {
    const pid = stack.pop();
    if (seen.has(pid)) continue;
    seen.add(pid);
    const r = byPid.get(pid);
    if (!r) continue;
    rssBytes += r.rss;
    processes += 1;
    stack.push(...(children.get(pid) ?? []));
  }
  return { rssBytes, processes };
}

const run = (cmd, args) =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout: 15_000, windowsHide: true, maxBuffer: 16 * 2 ** 20 }, (err, stdout) => resolve(err ? null : String(stdout)));
  });

/** Windows: `tasklist /FO CSV /NH` → pid → { name, mb } (working set; the digits of "1,706,123 K" in any locale). */
export function parseTasklist(text) {
  const out = new Map();
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const cols = [...line.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
    if (cols.length < 5) continue;
    const pid = Number(cols[1]);
    const kb = Number(cols[cols.length - 1].replace(/\D/g, ''));
    if (Number.isInteger(pid) && Number.isFinite(kb)) out.set(pid, { name: cols[0], mb: Math.round(kb / 1024) });
  }
  return out;
}

/**
 * (3.16) Memory of the given processes, in MB → Map pid → mb. Windows: one `tasklist` (working set);
 * Linux: /proc/<pid>/status VmRSS; macOS: one `ps`. A process that is gone is absent.
 */
export async function pidMemory(pids, platform = process.platform) {
  const out = new Map();
  const want = [...new Set(pids)].filter((p) => Number.isInteger(p) && p > 0);
  if (!want.length) return out;
  if (platform === 'win32') {
    const procs = parseTasklist(await run('tasklist', ['/FO', 'CSV', '/NH']));
    for (const pid of want) if (procs.has(pid)) out.set(pid, procs.get(pid).mb);
    return out;
  }
  if (platform === 'darwin') {
    for (const line of String(await run('ps', ['-o', 'pid=,rss=', '-p', want.join(',')]) ?? '').split('\n')) {
      const m = /^\s*(\d+)\s+(\d+)/.exec(line);
      if (m) out.set(Number(m[1]), Math.round(Number(m[2]) / 1024));
    }
    return out;
  }
  for (const pid of want) {
    try {
      const m = /VmRSS:\s+(\d+)\s*kB/.exec(await fs.readFile(`/proc/${pid}/status`, 'utf8'));
      if (m) out.set(pid, Math.round(Number(m[1]) / 1024));
    } catch { /* gone */ }
  }
  return out;
}

/**
 * (3.16) The memory of a browser from its own process list (CDP SystemInfo.getProcessInfo → [{ id, type }]),
 * on every platform. → { rssBytes, processes, byType: { gpu-process: bytes, renderer: bytes, … } }
 */
export async function processListMemory(processes, { memoryOf = pidMemory } = {}) {
  const mem = await memoryOf(processes.map((p) => p.id));
  const byType = {};
  let mb = 0;
  let n = 0;
  for (const p of processes) {
    if (!mem.has(p.id)) continue;
    n += 1;
    mb += mem.get(p.id);
    byType[p.type] = (byType[p.type] ?? 0) + mem.get(p.id) * 2 ** 20;
  }
  return { rssBytes: mb * 2 ** 20, processes: n, byType };
}
