# Setting G9BrowserAgent up for a team, a machine or a server

Where it runs, how agents reach it, and how a machine stays current. The full operator guide is `docs/INSTALL.md`; this is
the decision path through it.

## Pick the install

| Who | Install | Notes |
|---|---|---|
| QA and developers on their own PC | the desktop app (Windows per-user installer, macOS dmg, Linux AppImage/deb) | updates itself from the GitHub release feed; starts at sign-in; the tray app owns the daemon |
| A developer changing G9BrowserAgent | the repository (`npm ci` in `desktop/` only; no other npm dependencies) | load the extension unpacked from `extension/` |
| A browser on a server (agents in CI, a shared QA node) | `docker/`: a browser node image (a web desktop to watch, Chromium with the extension, the daemon, MCP over HTTP with a bearer token) | one container per account; the extension's own storage does not survive a browser start there; another extension's pages (a VPN popup) are reachable only once the owner lists its id in `controlExtensions` (`docker/README.md`) |
| Unattended machines (scheduled runs) | the desktop app plus the runner (`unattended.md`) | a logged-off user runs nothing; background policies keep a covered window working (`docs/INSTALL.md` "Background policies (HKCU)") |

The installers are NOT code-signed: SmartScreen and Gatekeeper ask once before the first start (`docs/INSTALL.md`).

## Connect the agents (MCP)

- The setup wizard registers the MCP server in the AI clients it finds (`docs/INSTALL.md` "AI clients (MCP registration)");
  a client added later is registered the same way. Each agent gets its own MCP shim; all share one local daemon (`g9d`).
- A server install exposes MCP over HTTP with a bearer token: keep the token in the client's secret configuration, never in
  a repository.
- The agent-facing core instructions and the topic guides come from the server itself (`browser_status guide:"<topic>"`),
  so an agent needs no copy of them in your repository (`agent-use.md`).

## The extension (Engine 1)

Loaded once into the person's own Chrome or Edge (the one manual step), then reloaded by the app after each update. It
works on the browser the person is signed in to — their sessions, their cookies — which is why every agent rule about
asking first exists (`agent-use.md`). Engine 2 (browsers G9BrowserAgent launches, headless or headed, with their own
profiles) needs no extension and touches nothing of the person's.

## Choose the engine per task

| Engine 1 — the person's browser | Engine 2 — a launched browser |
|---|---|
| sites only the person's own sign-in reaches; showing the person something; debugging what they see | everything unattended; CI; a clean or a persistent test profile; stealth levels; parallel contexts |
| visible: the person sees every action; never drive it without their go-ahead | invisible by default (a live view can be opened to watch) |

## Keeping machines current

The desktop app updates itself (asks before installing; Force install exists). An agent that should offer an install or an
update compares the installed version with the latest release
(`https://api.github.com/repos/<owner>/G9BrowserAgent/releases/latest`, asset `G9BrowserAgent-Setup-<ver>.exe`): not
installed → offer to install; older → offer the update; current → say nothing. Install or update only when the person
agrees.

After an update the app reloads the extension in the person's browser (a manual load: `chrome://extensions`). While it
is older than the daemon, every failing call says so and names the newer arguments it did not understand.
