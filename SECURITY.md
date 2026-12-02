# Security

## Reporting a vulnerability

Please report it privately through GitHub: **Security → Report a vulnerability** on
https://github.com/ImanKari/G9BrowserAgent (a private security advisory). Do not open a public issue for it.
Include the version (`browser_status` shows it), the operating system, and the steps to reproduce. You will
get an answer within a week; a confirmed issue is fixed in a release whose CHANGELOG entry credits you,
unless you prefer otherwise.

Supported: the latest release. Installed apps update themselves from the release feed.

## The trust model, in short

G9BrowserAgent gives AI agents full control of the browser tabs they use, so it is designed for machines whose
users and software you trust:

- The daemon listens on `127.0.0.1` only, never on the network. Web pages are refused by origin (including
  `Origin: null` from sandboxed frames and `file://` pages), so a page cannot reach it.
- The one way in from another machine is the MCP endpoint over HTTP, which is off by default and will not
  listen beyond loopback without a bearer token of at least 24 characters.
- Browsers it launches never open your own profile, have sync off, and are driven over a pipe with no
  debugging port open.
- Stop is always available and agents cannot undo it.
- No telemetry and no outside service: see [PRIVACY.md](PRIVACY.md).

The full model: [docs/REFERENCE.md → Security and trust model](docs/REFERENCE.md#security-and-trust-model).
