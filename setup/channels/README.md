# Distribution channels

Where G9BrowserAgent is listed besides its GitHub release, and how each one follows a new version.
`channels.mjs` renders every channel's files from the release (its `SHA256SUMS.txt`) and `package.json`, and
publishes them. Run it after the release is published, from a checkout of that version:

```bash
node setup/channels/channels.mjs render all --version 3.12.1        # write every channel's files, publish nothing
node setup/channels/channels.mjs publish all --version 3.12.1 --dry-run
node setup/channels/channels.mjs publish npm mcp-registry homebrew winget
```

Keys come from the environment only (a secret store injects them; never a file in this repository). A channel whose
key is missing says so and is skipped; the others still run. Order matters once: `npm` before `mcp-registry` (the
registry checks the npm package's `mcpName`).

| Channel | What it updates | Key | Follows a release |
|---|---|---|---|
| `npm` | the package `g9browseragent` (the MCP shim, daemon, runner, extension; `npx -y g9browseragent`) | `NPM_TOKEN` | `publish npm` |
| `mcp-registry` | the official MCP Registry entry `io.github.<owner>/g9browseragent` (`server.json`) | `GITHUB_TOKEN` (the owner's) | `publish mcp-registry`; where the registry is unreachable it starts the tap repository's Actions workflow `mcp-registry.yml` (GitHub OIDC, no secret) |
| `homebrew` | the tap `<owner>/homebrew-tap`, `Casks/g9browseragent.rb` (created on first run) | `GITHUB_TOKEN` | `publish homebrew` |
| `winget` | a pull request to `microsoft/winget-pkgs` (`<Owner>.G9BrowserAgent`) from the owner's fork | `GITHUB_TOKEN` | `publish winget`; the first PR needs the owner's CLA comment |
| `chocolatey` | the community package `g9browseragent` (moderated) | `CHOCOLATEY_API_KEY`; packs with `choco` or Windows PowerShell, pushes with `dotnet nuget push` | `publish chocolatey` |
| `aur` | the AUR package `g9browseragent-bin`, from the `.deb` | `AUR_SSH_KEY_FILE` or `AUR_SSH_KEY` | `publish aur` |
| `extension-zip` | the extension as the stores take it | — | `render extension-zip` |
| `chrome` | the Chrome Web Store item | `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN`, `CWS_ITEM_ID` | `publish chrome` (review follows) |
| `edge` | the Edge Add-ons product | `EDGE_CLIENT_ID`, `EDGE_API_KEY`, `EDGE_PRODUCT_ID` | `publish edge` (review follows) |

Listed without a step per release: the AppImage catalogue (`appimage.github.io`, found the release by itself),
Glama (indexes the repository; `glama.json` names the maintainers), the `awesome-mcp-servers` list (one line, by pull
request) and AlternativeTo (a listing kept by hand).

## Text for listings

Every listing describes a testing and debugging tool: inspecting pages, console and network, regression tests from
recorded flows, CI runs, on the person's own machine. The short and long descriptions live at the top of
`channels.mjs`; the README's "Intended use" section says why human input and the stealth levels exist (test
fidelity). Keep the same words everywhere.

## Checking a channel

| Channel | Check |
|---|---|
| npm | `npm view g9browseragent version` |
| MCP Registry | `https://registry.modelcontextprotocol.io/v0/servers?search=g9browseragent` |
| Homebrew | `brew info --cask <owner>/tap/g9browseragent` |
| winget | `winget show <Owner>.G9BrowserAgent` (after the PR is merged) |
| Chocolatey | `https://community.chocolatey.org/packages/g9browseragent` |
| AUR | `https://aur.archlinux.org/packages/g9browseragent-bin` |
