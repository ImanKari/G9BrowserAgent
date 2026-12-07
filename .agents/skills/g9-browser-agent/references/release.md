# Releasing

A release is the desktop app for Windows, macOS and Linux, its update feed, and the extension inside it, all at the one
version of `package.json`. The update feed is the GitHub release: installed apps read `latest.yml`, `latest-mac.yml` and
`latest-linux.yml` there and update themselves.

**Every release is made by hand (owner's rule, 2026-12-07).** The Azure organisation has no build minutes; 3.13.0 and
3.14.0 waited unpublished because a push was assumed to release. The agent that verified a shipped change does the
whole "By hand" route below, publishes, runs the channels and tells the projects that asked. Commit with `[skip ci]`
so a push starts no pipeline run. The pipeline below stays as the description of the stages.

## The pipeline (`azure-pipelines.yml`) — not used for releases

| Stage | What it does |
|---|---|
| Validate | Windows: every offline check (unit incl. the desktop suite, self-test, extension suite, panel render, links); Linux and macOS: the portable suites |
| Package | per OS: build the packages and verify them; build the PREVIOUS version from the same source and run the real update end to end (`desktop/test/update-e2e.mjs`) |
| Release | assemble every package as one release (`desktop/scripts/verify-artifacts.mjs <folder> --version <v> --expect win,mac,linux`), `SHA256SUMS.txt`, the notes (`setup/release-notes.mjs`, which takes this version's entry from `CHANGELOG.md`) |
| Publish | from `main` only: tag the release commit, mirror Azure DevOps → GitHub, then `setup/github-release.mjs`: draft, upload, verify, publish, check the update feed |

A pull-request build stops before Publish. The pipeline's secrets (an Azure DevOps PAT with Code read & write for the tag
and the mirror, a GitHub token for the mirror and the release) live in the pipeline, never in the repository.

## By hand (every release)

The stages, by hand, with the same scripts, in the same order:

1. The offline checks and the live suites on Windows (`npm run check:all`, then the live suites `check` names).
2. `desktop/scripts/build.mjs` on each OS: Windows locally, Linux in WSL (Ubuntu, Node 22), macOS on a Mac (a remote node).
3. The release folder verified as one release (`desktop/scripts/verify-artifacts.mjs <folder> --version <v> --expect win,mac,linux`), `SHA256SUMS.txt`, the
   notes (`setup/release-notes.mjs --version <v> --dir <folder> --out <file>`).
4. Tag `v<version>` on `main`, push the tag, mirror to GitHub, then `setup/github-release.mjs` as the Publish stage does.
5. Say in the CHANGELOG entry what was NOT repeated by hand (the per-OS update end-to-end test, when `desktop/` changed only
   its version number).

Field notes (3.14.0): large uploads straight from a Windows PC can fail (408, dropped) — send them to a server with a
steady link and upload from there; the Mac uploads its own files. A Mac job's shell is zsh unless `bash` is asked for
(unquoted `$FILES` does not split in zsh). The draft wants the FULL commit sha as `target_commitish`; compare every
asset's `digest` with the sha256 taken where it was built before publishing.

## After a release: the distribution channels

Once the release is published, `node setup/channels/channels.mjs publish all --version <v>` (keys from the secret
store) updates npm, the MCP Registry, the Homebrew tap, a winget pull request, and, when their keys exist, Chocolatey,
the AUR and the extension stores; `setup/channels/README.md` lists each channel, its key and how to check it.
`server.json` and `package.json` (`mcpName`, `bin.g9browseragent`, `files`) are part of the release. Then: approve npm's
staged publish (owner, 2FA), check that moderated channels (winget, Chocolatey) accepted the version, and answer any
reviewer comment there. The owner's private status of every listing and account is untracked (`.local/`).

## Browser nodes on a server

A server that runs browser nodes (`docker/`) may update them itself: a nightly script builds the newest release's
image from its source, swaps the containers in a quiet moment, health-checks and rolls back. Its end is part of the
publish: when the build ends (passed or failed) the source folder, any stand-in base tag and dangling build cache go
and only the last three build logs stay; after a good swap, every `g9-browser-node` image beyond the ones containers
use plus one previous is removed (`working.md`, "On a server, nothing temporary stays"). Docker Hub may refuse the
server (403): the Dockerfile copies only the `node` binary from `NODE_IMAGE`, so any local `node:<major>*` image can
stand in. The script and its paths are the server's, never written into this repository.

## After a release

- Installed apps pick the update up from the feed; the extension is reloaded by the app. Users of a repository install
  pull and reload the extension by hand.
- Consumers that check for the latest version read `https://api.github.com/repos/<owner>/G9BrowserAgent/releases/latest`
  (asset `G9BrowserAgent-Setup-<ver>.exe`) — `.agents/skills/g9-browser-agent-host/references/setup.md`.
- The installers are not code-signed: SmartScreen and Gatekeeper ask once (`docs/INSTALL.md`).
