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
 */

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
