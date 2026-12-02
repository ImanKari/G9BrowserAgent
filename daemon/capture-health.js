/**
 * (3.11) Capture health per ENGINE, not per tab.
 *
 * Field report (2026-12): one shared launched engine (launched-1, profile "automation", ~3 days up,
 * many agents) stopped producing screenshots for every tab — even a fresh data: probe tab — while
 * requestAnimationFrame still ran at ~43 fps in those tabs; the same page in a freshly launched engine
 * captured normally. Every agent retried (2 × 45 s each) and learned nothing, because each failure was
 * explained as a property of its own tab.
 *
 * What counts: a screenshot error with code `capture_stuck` (extension/tools/capture.js — the page
 * reports it is visible, in front, its window not minimized, and still no frame arrived). A hidden,
 * minimized or covered page is a cause of its own and is never counted. The engine is `unhealthy`
 * after such failures on UNHEALTHY_TABS distinct tabs, or after a failed self-check capture (a tiny
 * page in a fresh, throw-away browser context of that engine — EngineManager.probeCapture). Any
 * successful capture in that engine (a screenshot, or a self-check) clears it.
 *
 * Pure bookkeeping: no I/O, no timers; the clock is injected (unit-tested in setup/unit/daemon.test.mjs).
 */

/** Distinct tabs whose capture got stuck before the whole engine is called unhealthy. */
export const UNHEALTHY_TABS = 2;
/** A stuck capture older than this no longer counts towards the distinct tabs. */
export const FAILURE_WINDOW_MS = 30 * 60_000;

/** Is this screenshot error the "visible page, no frame" kind? → 'stuck' | 'broken' | null */
export function classifyCaptureError(err) {
  const code = err?.errorCode ?? /\[code: ([a-z_]+)\]/.exec(String(err?.message ?? '').slice(0, 400))?.[1] ?? null;
  if (code === 'capture_stuck') return 'stuck';
  if (code === 'capture_broken') return 'broken';
  return null;
}

export class CaptureHealth {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.byEngine = new Map(); // engineId → { failures, tabs: Map<tabId, at>, lastError, lastAt, since, probe }
  }

  #entry(engineId) {
    let e = this.byEngine.get(engineId);
    if (!e) {
      e = { failures: 0, tabs: new Map(), lastError: null, lastAt: null, since: null, probe: null };
      this.byEngine.set(engineId, e);
    }
    return e;
  }

  #distinct(e) {
    const cutoff = this.now() - FAILURE_WINDOW_MS;
    for (const [tab, at] of e.tabs) if (at < cutoff) e.tabs.delete(tab);
    return e.tabs.size;
  }

  /** A stuck capture on `tabId`. → { unhealthy, becameUnhealthy, distinctTabs } */
  failure(engineId, { tabId = null, error = '' } = {}) {
    const e = this.#entry(engineId);
    const at = this.now();
    const was = e.since != null;
    e.failures += 1;
    e.tabs.set(tabId ?? `?${e.failures}`, at);
    e.lastError = String(error).slice(0, 500);
    e.lastAt = at;
    const distinctTabs = this.#distinct(e);
    if (!was && distinctTabs >= UNHEALTHY_TABS) e.since = at;
    return { unhealthy: e.since != null, becameUnhealthy: !was && e.since != null, distinctTabs };
  }

  /** The self-check's answer: `{ ok, ms, error?, ... }`. A failed one makes the engine unhealthy at once. */
  probe(engineId, result) {
    const e = this.#entry(engineId);
    const at = this.now();
    e.probe = { ...result, at };
    if (result?.ok === true) {
      this.success(engineId);
      return false;
    }
    if (result?.ok === false) {
      e.lastError = e.lastError ?? String(result.error ?? 'the self-check capture failed').slice(0, 500);
      e.lastAt = e.lastAt ?? at;
      if (e.since == null) e.since = at;
    }
    return e.since != null;
  }

  /** A capture worked in this engine: whatever was recorded is forgotten. → was it unhealthy? */
  success(engineId) {
    const e = this.byEngine.get(engineId);
    if (!e) return false;
    const was = e.since != null;
    this.byEngine.delete(engineId);
    return was;
  }

  isUnhealthy(engineId) {
    return this.byEngine.get(engineId)?.since != null;
  }

  /** The status row's view: null when nothing is recorded. */
  state(engineId) {
    const e = this.byEngine.get(engineId);
    if (!e) return null;
    const distinct = this.#distinct(e);
    return {
      capture: e.since != null ? 'unhealthy' : 'suspect',
      ...(e.since != null ? { since: new Date(e.since).toISOString() } : {}),
      failures: e.failures,
      tabs: distinct,
      lastError: e.lastError,
      lastAt: e.lastAt != null ? new Date(e.lastAt).toISOString() : null,
      ...(e.probe ? { probe: { ...e.probe, at: new Date(e.probe.at).toISOString() } } : {}),
    };
  }

  forget(engineId) {
    this.byEngine.delete(engineId);
  }
}
