# Security model: the local trust decision (D7)

## 5. Security model: the local trust decision (D7)

**Owner decision (D6/D7, `decisions.md` §2.0, 2026-09-21): the deployment is local and trusted.** Attaching a tab gives
full access to every tab, title, URL and cookie; there is no token, no pairing, no mode, no allowlist,
no cookie scoping and no title withholding. v1's 2026-09-01 decision still applies: work whose purpose
is defending against a malicious local extension, user or process (bridge impersonation, local secret
theft, redaction, encrypted evidence, exact extension-id allowlists) is out of scope unless the
deployment model changes. Do not re-propose it.

What is still refused, and why each costs the owner nothing:

| Refusal | Why it stays |
|---|---|
| The daemon binds `127.0.0.1` only. **Never** `0.0.0.0`. | Prevents an accidental LAN exposure; loopback costs nothing. |
| WebSocket upgrades whose `Origin` is `http(s)://…`, the literal `null` (a sandboxed frame or a `file://` page) or any unknown scheme get 403 — pages on `127.0.0.1`/`localhost` included. Extension origins and a MISSING Origin (shim, runner, desktop) are accepted. | A web page in the person's own browser is not local: without this any site could `new WebSocket('ws://127.0.0.1:8765/g9')` and drive every tab. A page cannot forge its Origin; native clients send none. (A deviation from D7's wording, recorded in ARCHITECTURE_V2 §0.) |
| `/health` CORS header only for extension origins. | A blanket `*` would let any page probe for the daemon and read its home path. |
| A v1 extension is refused (close 4001, "reload the v2 extension"); a v1 bridge on the port is named by pid, never displaced. | Mixed versions fail loudly instead of half-working. |
| Admin ops (halt/resume, settings, schedule, extension install, shutdown) are UI-only. | An agent can never resume a Stop or reconfigure the machine. |
| Malformed/oversized frames (64 MiB cap) close that connection (1009), never the daemon. | A crash inside a socket handler would look like a daemon that never started. |
| `launchBrowser` refuses `--enable-automation` (always), `--remote-debugging-port/-address/-pipe/-io-pipes`, the switches owned by an option, `AutomationControlled` below stealth, and a default user-data-dir (or one inside it, junctions resolved). | Engine 2 has no debugging port anything else could reach; it never identifies as automation; it never touches a person's browser profile (Chrome 136 rule, App-Bound Encryption). |
| A profile signed in to a browser account is refused at stealth and warned otherwise. | Its synced passwords, history and extensions would enter agent runs (`CHANGELOG.md` v2.0.0 entry). |
| `browser_engine stop` refuses an extension engine, and a launched engine with another agent's tab or another client's `acquire` hold (unless `force`). | G9BrowserAgent never closes the person's browser; one agent does not end another's run silently. |
| (3.2) The ONE way off loopback is `mcp/http.mjs`, and it refuses to listen on a non-loopback address without a bearer token of at least 24 characters (compared in constant time). A request carrying an `Origin` is 403 unless listed in `G9_MCP_ALLOWED_ORIGINS`; bodies over 64 MiB 413; at most 32 sessions. | The daemon stays password-less and on `127.0.0.1` (D7 is unchanged for it). A browser node on a server is reached by agents elsewhere, so the token is the lock; a web page must not be able to use the endpoint through a visitor's browser (MCP's DNS-rebinding rule). |
| (3.2) The browser node (`docker/`): ports published on `127.0.0.1` only (a test fails otherwise), `HARDEN_DESKTOP=true` (no terminal, no sudo in the web desktop), no apps panel, no desktop commands, no MCP endpoint without a token; the desktop is reached only through TLS and a password at the reverse proxy. | Whoever reaches the desktop page drives a browser that is signed in to an account; nothing else should be reachable from it. |
| (3.11) Other extensions' own pages (`chrome-extension://<id>`) are refused (code `extension_page`) unless the id is in `settings.controlExtensions` (default `[]`, set by the owner through the UI or settings.json — Admin ops are UI-only, so never by an agent); G9BrowserAgent's own pages and `chrome://` are refused even with `"*"`. On the browser node the switch that lets Engine 1 reach them (`--extensions-on-chrome-urls`) is added only while the list is non-empty. | A deliberate, owner-set exception to D7's "no allowlist": an extension's popup can hold its own secrets and settings (a VPN's account), and the switch also opens `chrome://` to the node's other extensions — so it is off until someone names an id. |

Supply chain: **zero npm dependencies** in `extension/`, `engine/`, `daemon/`, `mcp/`, `lib/`,
`runner/` (D11); the WebSocket server, client and MCP are hand-written. Only `desktop/` has
dependencies (electron, electron-builder, electron-updater). The installer is **not code-signed**
(no certificate available; SmartScreen warns on first run).

Extension permissions (manifest 3.2.0, `minimum_chrome_version` 125 — flat child sessions):

| Permission | Reason |
|---|---|
| `debugger` | The CDP channel. The core of Engine 1. |
| `tabs`, `activeTab` | Tab list, full titles/URLs, attach, popout. |
| `cookies` | Cookie reads (HttpOnly included) and the handoff export. |
| `storage`, `unlimitedStorage` | State, recordings, issues; attachment bytes in IndexedDB. |
| `alarms` | Service-worker revival heartbeat. |
| `sidePanel` | The control UI. |
| `downloads` | Engine 1 download tracking (EXT-02; `Browser.setDownloadBehavior` is not reachable through `chrome.debugger`). |
| `<all_urls>` | Attaching to arbitrary pages. |

---
