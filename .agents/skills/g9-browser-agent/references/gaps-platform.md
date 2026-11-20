# Known gaps: platform boundaries and things not built

The second half of the known gaps (the first: `gaps.md`).

## 8.4 Platform boundaries and things not built

| Boundary | What can and cannot change |
|---|---|
| Restricted `chrome.debugger` domains (Engine 1) | No `Browser` domain, no `HeapProfiler`, no `chrome://`/store/other-extension pages. Engine 2 has full CDP; a task needing more moves there (handoff). |
| Native dialogs, desktop input, general filesystem | Tools operate on pages. The optional real-cursor "showroom" driver is not built (below). |
| Person's own profile in Engine 2 | Impossible by design (Chrome 136 rule, App-Bound Encryption); Engine 2 profiles are per machine (a copied profile loses its cookies). |
| Browser/enterprise policy | Policy can deny debugger attachment; changing code does not grant an exemption. |
| Finite capture/history | Buffers are bounded; uncaptured requests cannot be recovered by a larger buffer. |
| (3.2) The browser node in a container | Chromium runs `--no-sandbox` (no user namespaces; the container is the sandbox), without a GPU (software rendering: WebGL reports it), on Linux, on a datacentre address. None of that was measured against detectors (the stealth matrix of `testing.md` §7 is Windows). Sites that forbid automation — Instagram among them — still forbid it; the node does not change a site's terms. |
| (3.2) Engine 1's storage on the browser node | Chromium installs a `--load-extension` extension again on every browser start and wipes its storage. Measured: a new `installedAt` at each start; every `onInstalled` is `install`. So recordings, issues and settings kept in the extension are gone after a restart. The daemon's data (`/config/g9`: flow libraries, the launched store, runs) stays. A policy install (`ExtensionInstallForcelist` with a signed CRX and an update URL) would keep the storage; it is not built. Until then, push flows to a repository library, or record on Engine 2. |

**Not implemented:** full heap snapshots, Lighthouse, Firefox/Safari, desktop/audio recording,
vendor-specific Jira/Azure/Linear clients, IndexedDB transfer on handoff, the showroom driver and the
spikes below, a
published extension (store or forcelist CRX). Local-adversary hardening remains outside the deployment
model (`security.md` §5).

**Described, never run.** Each is optional and off the critical path; none blocks anything.

- **The showroom driver (real OS cursor).** Only for demos or a rendering bug that needs the real
  cursor: humanize plans dispatched by a small native driver (`SendInput` through a Node addon or a
  small C# helper) on a dedicated desktop — a VM, Windows Sandbox or a QA PC with autologon and `tscon`
  — never on a person's own desktop (`verified-facts.md` §2.8.5). Same path generator, same profiles; the dispatcher's
  interface (`perform(tabId, plan)` in `extension/lib/humanize.js`) leaves room for it without touching
  `extension/humanize/`.
- **`tabCapture` keep-alive for Engine 1.** An active tab capture prevents `WasHidden` (the capturer
  count), so a captured background tab may stay rendered and accept input. It needs a user gesture,
  shows the "sharing" indicator, and is unproven for minimized windows. A two-day spike; R5 keeps it out
  of the foundation.
- **A second virtual desktop for popped-out windows.** With `WindowOcclusionEnabled=0` the tracker is
  off, so a non-minimized window on another virtual desktop should keep rendering. A one-day spike on
  the matrix machine.
- **Playwright as the launch/transport adapter** for Engine 2 instead of `engine/launch.js` and
  `pipe-cdp.js`: allowed only in `desktop/` (D11), and only if the zero-dependency implementation proved
  inadequate. It has not.
- **The fork spike (D1).** Two weeks, one engineer: build Chromium on a build machine; apply one small
  patch (a cursor overlay in the compositor); move to the next milestone, rebase and rebuild; produce a
  signed installer and install it on one QA machine — recording the wall-clock time of each step, the
  size of the toolchain and the conflicts met. The rule agreed with the owner: if all four steps were
  comfortable, a fork is realistic for this team; if any was painful, D1 stands. Everything v2 built
  (daemon, CDP transport, humanize, evidence) would be reused unchanged, because a fork is still driven
  over CDP.
