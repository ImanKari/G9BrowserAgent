# Releasing

A release is the desktop app for Windows, macOS and Linux, its update feed, and the extension inside it, all at the one
version of `package.json`. The update feed is the GitHub release: installed apps read `latest.yml`, `latest-mac.yml` and
`latest-linux.yml` there and update themselves.

## The pipeline (`azure-pipelines.yml`)

| Stage | What it does |
|---|---|
| Validate | Windows: every offline check (unit incl. the desktop suite, self-test, extension suite, panel render, links); Linux and macOS: the portable suites |
| Package | per OS: build the packages and verify them; build the PREVIOUS version from the same source and run the real update end to end (`desktop/test/update-e2e.mjs`) |
| Release | assemble every package as one release (`desktop/scripts/verify-artifacts.mjs <folder> --version <v> --expect win,mac,linux`), `SHA256SUMS.txt`, the notes (`setup/release-notes.mjs`, which takes this version's entry from `CHANGELOG.md`) |
| Publish | from `main` only: tag the release commit, mirror Azure DevOps → GitHub, then `setup/github-release.mjs`: draft, upload, verify, publish, check the update feed |

A pull-request build stops before Publish. The pipeline's secrets (an Azure DevOps PAT with Code read & write for the tag
and the mirror, a GitHub token for the mirror and the release) live in the pipeline, never in the repository.

## By hand, when the pipeline cannot run

When the organisation's build minutes are used up, do the stages by hand with the same scripts, in the same order:

1. The offline checks and the live suites on Windows (`npm run check:all`, then the live suites `check` names).
2. `desktop/scripts/build.mjs` on each OS: Windows locally, Linux in WSL (Ubuntu, Node 22), macOS on a Mac (a remote node).
3. The release folder verified as one release (`desktop/scripts/verify-artifacts.mjs <folder> --version <v> --expect win,mac,linux`), `SHA256SUMS.txt`, the
   notes (`setup/release-notes.mjs --version <v> --dir <folder> --out <file>`).
4. Tag `v<version>` on `main`, push the tag, mirror to GitHub, then `setup/github-release.mjs` as the Publish stage does.
5. Say in the CHANGELOG entry what was NOT repeated by hand (the per-OS update end-to-end test, when `desktop/` changed only
   its version number).

## After a release: the distribution channels

Once the release is published, `node setup/channels/channels.mjs publish all --version <v>` (keys from the secret
store) updates npm, the MCP Registry, the Homebrew tap, a winget pull request, and, when their keys exist, Chocolatey,
the AUR and the extension stores; `setup/channels/README.md` lists each channel, its key and how to check it.
`server.json` and `package.json` (`mcpName`, `bin.g9browseragent`, `files`) are part of the release. Then: approve npm's
staged publish (owner, 2FA), check that moderated channels (winget, Chocolatey) accepted the version, and answer any
reviewer comment there. The owner's private status of every listing and account is untracked (`.local/`).

## After a release

- Installed apps pick the update up from the feed; the extension is reloaded by the app. Users of a repository install
  pull and reload the extension by hand.
- Consumers that check for the latest version read `https://api.github.com/repos/<owner>/G9BrowserAgent/releases/latest`
  (asset `G9BrowserAgent-Setup-<ver>.exe`) — `.agents/skills/g9-browser-agent-host/references/setup.md`.
- The installers are not code-signed: SmartScreen and Gatekeeper ask once (`docs/INSTALL.md`).
