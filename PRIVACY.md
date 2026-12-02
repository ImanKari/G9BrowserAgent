# Privacy policy

G9BrowserAgent (the desktop app, the browser extension, the daemon `g9d`, the MCP shim and the runner) is
software you run on your own machine. It has no servers, no accounts and no telemetry. This page covers every
version from 3.12.0.

## What it collects

Nothing. G9BrowserAgent does not collect, sell, share or transmit personal data, browsing data, page
content, usage statistics or crash reports, and it has no analytics.

## What stays on your machine

Everything it makes stays in the folder `G9_HOME` (by default your user's application-data folder) and in the
extension's own storage in your browser:

- recordings, flows, approvals and test reports;
- issues and their evidence (screenshots, console and network excerpts, tab video) that you or your agent
  asked for;
- the settings, and the daemon's log (`G9_HOME/logs/daemon.log`), which never leaves the machine;
- the profiles of browsers G9BrowserAgent launches for tests (never your own browser profile).

Deleting `G9_HOME` and removing the extension removes all of it ([README → Uninstall and reset](README.md#uninstall-and-reset)).

## The connections it makes

- **The pages you or your agent open.** Like any browser, the tested pages are loaded from their sites.
- **The update check** of the desktop app: the public release feed on GitHub (`updateMode: "off"` turns it
  off; `"custom"` points it at your own server).
- **Chrome for Testing**, only if you choose to use it: downloaded once from Google's public storage.

Nothing else. The daemon listens on `127.0.0.1` only and refuses web pages; the optional MCP endpoint over
HTTP (for a browser on a server) is off unless you configure it, and then needs a long bearer token.

## The extension's permissions

The extension talks only to the daemon on the same machine. It uses `debugger` to read the console, network
and performance of a tab under test and to deliver test input; `tabs`/`activeTab` to choose that tab;
`cookies` to keep a test session signed in; `storage`/`unlimitedStorage` for recordings and evidence;
`downloads` to save evidence you asked for; `alarms` to keep its connection alive; `sidePanel` for its panel;
host access to all sites because you test your own sites on any domain, including `localhost`. While it
controls a tab, the browser shows its own "started debugging this browser" bar.

## Changes

Changes to this policy are recorded in [CHANGELOG.md](CHANGELOG.md) with the version that makes them.
Questions: open an issue at https://github.com/ImanKari/G9BrowserAgent/issues.
