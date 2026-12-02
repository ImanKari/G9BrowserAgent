#!/usr/bin/env node
/**
 * Distribution channels: renders and publishes G9BrowserAgent to the catalogues and package managers that
 * list it, from a published GitHub release. One command per release:
 *
 *   node setup/channels/channels.mjs render  <channel…|all> [--version 3.12.0] [--out dir]
 *   node setup/channels/channels.mjs publish <channel…|all> [--version 3.12.0] [--dry-run]
 *
 * Channels: npm, mcp-registry, homebrew, winget, chocolatey, aur, extension-zip, chrome, edge.
 * Every value comes from the release (its SHA256SUMS.txt) and package.json; nothing is typed by hand.
 * Keys come from the environment only (run it through a secret store; see setup/channels/README.md):
 *   GITHUB_TOKEN (or GITHUB_PAT)  homebrew tap, winget pull request, MCP Registry login
 *   NPM_TOKEN (or NPMTOKEN)       npm
 *   CHOCOLATEY_API_KEY            chocolatey (needs the choco CLI)
 *   AUR_SSH_KEY_FILE or AUR_SSH_KEY  aur (a private key registered with the AUR account: a file, or the key itself)
 *   CWS_CLIENT_ID, CWS_CLIENT_SECRET, CWS_REFRESH_TOKEN, CWS_ITEM_ID      Chrome Web Store
 *   EDGE_CLIENT_ID, EDGE_API_KEY, EDGE_PRODUCT_ID                          Edge Add-ons
 * A channel whose key is missing is reported and skipped; the others still run.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const OWNER = new URL(PKG.homepage).pathname.split('/')[1];
const REPO = 'G9BrowserAgent';
const REPO_URL = `https://github.com/${OWNER}/${REPO}`;
const TAP_REPO = 'homebrew-tap';
const WINGET_ID = `${OWNER}.${REPO}`;
const SHORT = 'Local browser testing and debugging for AI agents: inspect console, network and DOM, record flows as regression tests, run them in CI.';
const LONG = 'G9BrowserAgent lets AI coding agents test and debug web apps in real Chrome and Edge. Agents read pages ' +
  'through the accessibility tree, inspect console and network, check performance, and turn recorded flows into ' +
  'regression tests that run unattended or in CI. It runs entirely on your machine: a local daemon on 127.0.0.1, ' +
  'no telemetry. Works with Claude Code, Cursor, VS Code and other MCP clients.';
const TAGS = ['mcp', 'browser-testing', 'test-automation', 'debugging', 'qa', 'devtools', 'ai-agents'];
const ALL = ['npm', 'mcp-registry', 'homebrew', 'winget', 'chocolatey', 'aur', 'extension-zip', 'chrome', 'edge'];

// ---------- arguments ----------
const argv = process.argv.slice(2);
const cmd = argv.shift();
const flag = (name) => { const i = argv.indexOf(name); if (i < 0) return undefined; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const dryRun = argv.includes('--dry-run'); if (dryRun) argv.splice(argv.indexOf('--dry-run'), 1);
const VERSION = flag('--version') ?? PKG.version;
const OUT = path.resolve(flag('--out') ?? path.join(os.tmpdir(), `g9-channels-${VERSION}`));
let channels = argv.includes('all') ? ALL : argv;
if (!['render', 'publish'].includes(cmd) || !channels.length || channels.some((c) => !ALL.includes(c))) {
  console.error(`usage: channels.mjs render|publish <${ALL.join('|')}|all> [--version x.y.z] [--out dir] [--dry-run]`);
  process.exit(2);
}
const env = (...names) => names.map((n) => process.env[n]).find(Boolean);
const log = (ch, msg) => console.log(`[${ch}] ${msg}`);

// ---------- the release ----------
const dl = (file) => `${REPO_URL}/releases/download/v${VERSION}/${file}`;
async function fetchRetry(url, init = {}, tries = 5) {
  for (let i = 1; ; i++) {
    try { return await fetch(url, init); } catch (err) {
      if (i >= tries) throw new Error(`${url}: ${err.cause?.code ?? err.message}`);
      await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
}
async function releaseSums() {
  const res = await fetchRetry(dl('SHA256SUMS.txt'));
  if (!res.ok) throw new Error(`v${VERSION} has no SHA256SUMS.txt (HTTP ${res.status}): is the release published?`);
  const sums = {};
  for (const line of (await res.text()).split('\n')) { const m = line.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/); if (m) sums[m[2]] = m[1]; }
  const need = { exe: `G9BrowserAgent-Setup-${VERSION}.exe`, dmgArm: `G9BrowserAgent-${VERSION}-mac-arm64.dmg`, dmgX64: `G9BrowserAgent-${VERSION}-mac-x64.dmg`, deb: `G9BrowserAgent_${VERSION}_amd64.deb` };
  const out = {};
  for (const [k, f] of Object.entries(need)) { if (!sums[f]) throw new Error(`SHA256SUMS.txt of v${VERSION} does not list ${f}`); out[k] = { file: f, url: dl(f), sha256: sums[f] }; }
  return out;
}

// ---------- GitHub ----------
async function gh(method, p, body) {
  const token = env('GITHUB_TOKEN', 'GITHUB_PAT');
  if (!token) throw new Error('GITHUB_TOKEN (or GITHUB_PAT) is not set');
  const res = await fetchRetry(p.startsWith('http') ? p : `https://api.github.com/${p}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'g9-channels', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok && !(method === 'GET' && res.status === 404)) throw new Error(`GitHub ${method} ${p}: HTTP ${res.status} ${json?.message ?? ''}`);
  return res.status === 404 ? null : json;
}
/** Create or update one file in a repository branch (the Contents API). */
async function putFile(repo, branch, file, content, message) {
  const cur = await gh('GET', `repos/${repo}/contents/${file}?ref=${branch}`);
  if (cur && Buffer.from(cur.content, 'base64').toString('utf8') === content) return 'unchanged';
  await gh('PUT', `repos/${repo}/contents/${file}`, { message, branch, content: Buffer.from(content).toString('base64'), ...(cur ? { sha: cur.sha } : {}) });
  return cur ? 'updated' : 'created';
}

// ---------- renderers: each returns { files: {relativePath: content} } ----------
const R = {};

R.homebrew = (s) => ({ files: { 'Casks/g9browseragent.rb': `cask "g9browseragent" do
  arch arm: "arm64", intel: "x64"

  version "${VERSION}"
  sha256 arm:   "${s.dmgArm.sha256}",
         intel: "${s.dmgX64.sha256}"

  url "${REPO_URL}/releases/download/v#{version}/G9BrowserAgent-#{version}-mac-#{arch}.dmg"
  name "G9BrowserAgent"
  desc "Local browser testing and debugging for AI agents (MCP)"
  homepage "${REPO_URL}"

  livecheck do
    url :url
    strategy :github_latest
  end

  auto_updates true
  depends_on macos: ">= :monterey"

  app "G9BrowserAgent.app"

  zap trash: [
    "~/.g9browseragent",
    "~/Library/Application Support/G9BrowserAgent",
    "~/Library/Logs/G9BrowserAgent",
    "~/Library/Preferences/com.g9.browseragent.plist",
  ]

  caveats <<~EOS
    G9BrowserAgent is not notarized yet. If macOS refuses to open it, run once:
      xattr -dr com.apple.quarantine /Applications/G9BrowserAgent.app
    The app updates itself; brew upgrade is not needed.
  EOS
end
` } });

R.winget = (s) => {
  const dir = `manifests/${OWNER[0].toLowerCase()}/${OWNER}/${REPO}/${VERSION}`;
  const head = (type) => `# yaml-language-server: $schema=https://aka.ms/winget-manifest.${type}.1.6.0.schema.json\n\nPackageIdentifier: ${WINGET_ID}\nPackageVersion: ${VERSION}\n`;
  return { dir, files: {
    [`${dir}/${WINGET_ID}.yaml`]: `${head('version')}DefaultLocale: en-US\nManifestType: version\nManifestVersion: 1.6.0\n`,
    [`${dir}/${WINGET_ID}.installer.yaml`]: `${head('installer')}InstallerType: nullsoft\nScope: user\nInstallModes:\n- interactive\n- silent\nUpgradeBehavior: install\nReleaseDate: ${new Date().toISOString().slice(0, 10)}\nInstallers:\n- Architecture: x64\n  InstallerUrl: ${s.exe.url}\n  InstallerSha256: ${s.exe.sha256.toUpperCase()}\nManifestType: installer\nManifestVersion: 1.6.0\n`,
    [`${dir}/${WINGET_ID}.locale.en-US.yaml`]: `${head('defaultLocale')}PackageLocale: en-US\nPublisher: ${OWNER}\nPublisherUrl: https://github.com/${OWNER}\nPublisherSupportUrl: ${REPO_URL}/issues\nPrivacyUrl: ${REPO_URL}/blob/main/PRIVACY.md\nPackageName: G9BrowserAgent\nPackageUrl: ${REPO_URL}\nLicense: MIT\nLicenseUrl: ${REPO_URL}/blob/main/LICENSE\nShortDescription: ${JSON.stringify(SHORT)}\nDescription: ${JSON.stringify(LONG)}\nMoniker: g9browseragent\nTags:\n${TAGS.map((t) => `- ${t}`).join('\n')}\nReleaseNotesUrl: ${REPO_URL}/releases/tag/v${VERSION}\nManifestType: defaultLocale\nManifestVersion: 1.6.0\n`,
  } };
};

R.chocolatey = (s) => ({ files: {
  'g9browseragent.nuspec': `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://schemas.microsoft.com/packaging/2015/06/nuspec.xsd">
  <metadata>
    <id>g9browseragent</id>
    <version>${VERSION}</version>
    <title>G9BrowserAgent</title>
    <authors>${OWNER}</authors>
    <owners>${OWNER}</owners>
    <projectUrl>${REPO_URL}</projectUrl>
    <projectSourceUrl>${REPO_URL}</projectSourceUrl>
    <packageSourceUrl>${REPO_URL}/tree/main/setup/channels</packageSourceUrl>
    <docsUrl>${REPO_URL}#readme</docsUrl>
    <licenseUrl>${REPO_URL}/blob/main/LICENSE</licenseUrl>
    <requireLicenseAcceptance>false</requireLicenseAcceptance>
    <bugTrackerUrl>${REPO_URL}/issues</bugTrackerUrl>
    <releaseNotes>${REPO_URL}/releases/tag/v${VERSION}</releaseNotes>
    <tags>${TAGS.join(' ')}</tags>
    <summary>${SHORT}</summary>
    <description>${LONG}

The app installs for the current user and updates itself.</description>
  </metadata>
  <files>
    <file src="tools\\**" target="tools" />
  </files>
</package>
`,
  'tools/chocolateyinstall.ps1': `$ErrorActionPreference = 'Stop'
$packageArgs = @{
  packageName    = 'g9browseragent'
  fileType       = 'exe'
  url64bit       = '${s.exe.url}'
  checksum64     = '${s.exe.sha256}'
  checksumType64 = 'sha256'
  silentArgs     = '/S'
  validExitCodes = @(0)
}
Install-ChocolateyPackage @packageArgs
`,
  'tools/chocolateyuninstall.ps1': `$ErrorActionPreference = 'Stop'
$uninstaller = Join-Path $env:LOCALAPPDATA 'Programs\\G9BrowserAgent\\Uninstall G9BrowserAgent.exe'
if (Test-Path $uninstaller) {
  Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait
}
`,
} });

R.aur = (s) => {
  const deps = ['gtk3', 'nss', 'alsa-lib', 'libxss', 'libnotify', 'libsecret', 'xdg-utils'];
  const pkgbuild = `# Maintainer: ${OWNER} <${OWNER}@users.noreply.github.com>
pkgname=g9browseragent-bin
pkgver=${VERSION}
pkgrel=1
pkgdesc="Local browser testing and debugging for AI agents (MCP server, desktop app)"
arch=('x86_64')
url="${REPO_URL}"
license=('MIT')
depends=(${deps.map((d) => `'${d}'`).join(' ')})
optdepends=('microsoft-edge-stable-bin: a browser to test in' 'google-chrome: a browser to test in' 'chromium: a browser to test in')
provides=('g9browseragent')
conflicts=('g9browseragent')
options=('!strip' '!debug')
source=("${REPO_URL}/releases/download/v\${pkgver}/G9BrowserAgent_\${pkgver}_amd64.deb")
sha256sums=('${s.deb.sha256}')

package() {
  bsdtar -xf data.tar.* -C "\${pkgdir}"
  install -dm755 "\${pkgdir}/usr/bin"
  ln -sf /opt/G9BrowserAgent/g9browseragent "\${pkgdir}/usr/bin/g9browseragent"
}
`;
  const srcinfo = `pkgbase = g9browseragent-bin
\tpkgdesc = Local browser testing and debugging for AI agents (MCP server, desktop app)
\tpkgver = ${VERSION}
\tpkgrel = 1
\turl = ${REPO_URL}
\tarch = x86_64
\tlicense = MIT
${deps.map((d) => `\tdepends = ${d}`).join('\n')}
\toptdepends = microsoft-edge-stable-bin: a browser to test in
\toptdepends = google-chrome: a browser to test in
\toptdepends = chromium: a browser to test in
\tprovides = g9browseragent
\tconflicts = g9browseragent
\toptions = !strip
\toptions = !debug
\tsource = ${s.deb.url}
\tsha256sums = ${s.deb.sha256}

pkgname = g9browseragent-bin
`;
  return { files: { PKGBUILD: pkgbuild, '.SRCINFO': srcinfo } };
};

R['mcp-registry'] = () => {
  const server = JSON.parse(fs.readFileSync(path.join(ROOT, 'server.json'), 'utf8'));
  server.version = VERSION;
  for (const p of server.packages) p.version = VERSION;
  return { files: { 'server.json': JSON.stringify(server, null, 2) + '\n' } };
};

R.npm = () => ({ files: {} });

/** The extension as the stores take it: a zip of extension/ with manifest.json at its root. */
R['extension-zip'] = () => ({ files: {}, zip: true });
R.chrome = R['extension-zip'];
R.edge = R['extension-zip'];

function writeFiles(ch, files) {
  const dir = path.join(OUT, ch);
  fs.rmSync(dir, { recursive: true, force: true });
  for (const [rel, content] of Object.entries(files)) {
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content);
  }
  return dir;
}

function extensionZip() {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension', 'manifest.json'), 'utf8'));
  if (manifest.version !== VERSION) throw new Error(`extension/manifest.json is ${manifest.version}, not ${VERSION}: check out v${VERSION} first`);
  const zip = path.join(OUT, `g9browseragent-extension-${VERSION}.zip`);
  fs.mkdirSync(OUT, { recursive: true });
  fs.rmSync(zip, { force: true });
  if (process.platform === 'win32') {
    execFileSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${path.join(ROOT, 'extension')}\\*' -DestinationPath '${zip}'`], { stdio: 'inherit' });
  } else {
    execFileSync('zip', ['-qr', zip, '.'], { cwd: path.join(ROOT, 'extension'), stdio: 'inherit' });
  }
  return zip;
}

/**
 * A .nupkg is an OPC package: the nuspec at its root, linked by a manifest relationship, plus the files.
 * `choco pack` when it is installed; otherwise Windows PowerShell's System.IO.Packaging writes the same thing.
 */
function packNupkg(dir, nupkg) {
  fs.rmSync(nupkg, { force: true });
  try { execFileSync('choco', ['pack', path.join(dir, 'g9browseragent.nuspec'), '--outputdirectory', dir], { stdio: 'ignore' }); if (fs.existsSync(nupkg)) return; } catch { /* no choco */ }
  if (process.platform !== 'win32') throw new Error('packing a .nupkg needs choco, or Windows PowerShell');
  const ps1 = path.join(dir, '..', 'pack-nupkg.ps1');
  fs.writeFileSync(ps1, `param([string]$Dir, [string]$Out)
Add-Type -AssemblyName WindowsBase
$pkg = [System.IO.Packaging.Package]::Open($Out, [System.IO.FileMode]::Create)
try {
  Get-ChildItem -Path $Dir -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($Dir.Length).TrimStart('\\').Replace('\\', '/')
    $uri = [System.IO.Packaging.PackUriHelper]::CreatePartUri([System.Uri]::new($rel, [System.UriKind]::Relative))
    $part = $pkg.CreatePart($uri, 'application/octet', [System.IO.Packaging.CompressionOption]::Maximum)
    $bytes = [System.IO.File]::ReadAllBytes($_.FullName)
    $s = $part.GetStream(); $s.Write($bytes, 0, $bytes.Length); $s.Close()
    if ($rel -like '*.nuspec') { [void]$pkg.CreateRelationship($uri, [System.IO.Packaging.TargetMode]::Internal, 'http://schemas.microsoft.com/packaging/2010/07/manifest') }
  }
} finally { $pkg.Close() }
`);
  const src = path.join(dir, '..', 'chocolatey-src');
  fs.rmSync(src, { recursive: true, force: true });
  fs.mkdirSync(src);
  fs.cpSync(path.join(dir, 'g9browseragent.nuspec'), path.join(src, 'g9browseragent.nuspec'));
  fs.cpSync(path.join(dir, 'tools'), path.join(src, 'tools'), { recursive: true });
  try {
    execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1, '-Dir', src, '-Out', nupkg], { stdio: 'inherit' });
  } finally {
    fs.rmSync(src, { recursive: true, force: true });
    fs.rmSync(ps1, { force: true });
  }
}

// ---------- publishers ----------
const P = {};

P.npm = async () => {
  const token = env('NPM_TOKEN', 'NPMTOKEN');
  if (!token) return 'skipped: NPM_TOKEN is not set';
  if (PKG.version !== VERSION) throw new Error(`package.json is ${PKG.version}: check out v${VERSION} first`);
  const res = await fetchRetry(`https://registry.npmjs.org/${PKG.name}/${VERSION}`);
  if (res.ok) return `already published: ${PKG.name}@${VERSION}`;
  if (dryRun) return `would publish ${PKG.name}@${VERSION}`;
  const npmrc = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'g9npm-')), '.npmrc');
  fs.writeFileSync(npmrc, '//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n');
  try {
    execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['publish', '--access', 'public', '--userconfig', npmrc], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, NPM_TOKEN: token }, shell: process.platform === 'win32' });
  } finally { fs.rmSync(path.dirname(npmrc), { recursive: true, force: true }); }
  return `published ${PKG.name}@${VERSION}`;
};

P['mcp-registry'] = async (r) => {
  const token = env('GITHUB_TOKEN', 'GITHUB_PAT');
  if (!token) return 'skipped: GITHUB_TOKEN is not set';
  const base = 'https://registry.modelcontextprotocol.io';
  const server = JSON.parse(r.files['server.json']);
  const have = await fetchRetry(`${base}/v0/servers?search=${encodeURIComponent(server.name)}`).then((x) => x.json()).catch(() => null);
  if (have?.servers?.some((e) => (e.server ?? e).name === server.name && (e.server ?? e).version === VERSION)) return `already published: ${server.name} ${VERSION}`;
  const npm = await fetchRetry(`https://registry.npmjs.org/${PKG.name}/${VERSION}`);
  if (!npm.ok) return `waiting: ${PKG.name}@${VERSION} is not on npm yet (publish npm first)`;
  if (dryRun) return `would publish ${server.name} ${VERSION}`;
  let login;
  try {
    login = await fetchRetry(`${base}/v0/auth/github-at`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ github_token: token }) }, 2);
  } catch (err) {
    // The registry is unreachable from some networks: publish from GitHub Actions instead (the tap repository's
    // mcp-registry.yml logs in with GitHub OIDC, so it needs no secret).
    await gh('POST', `repos/${OWNER}/${TAP_REPO}/actions/workflows/mcp-registry.yml/dispatches`, { ref: 'main', inputs: { version: VERSION } });
    return `registry unreachable here (${err.message}); started ${OWNER}/${TAP_REPO} Actions "MCP Registry" for ${VERSION}: https://github.com/${OWNER}/${TAP_REPO}/actions`;
  }
  const lj = await login.json().catch(() => ({}));
  if (!login.ok || !lj.registry_token) throw new Error(`MCP Registry login: HTTP ${login.status} ${JSON.stringify(lj).slice(0, 300)}`);
  const pub = await fetchRetry(`${base}/v0/publish`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${lj.registry_token}` }, body: r.files['server.json'] });
  const pj = await pub.text();
  if (!pub.ok) throw new Error(`MCP Registry publish: HTTP ${pub.status} ${pj.slice(0, 500)}`);
  return `published ${server.name} ${VERSION}`;
};

P.homebrew = async (r) => {
  const repo = `${OWNER}/${TAP_REPO}`;
  if (dryRun) return `would update ${repo} Casks/g9browseragent.rb`;
  if (!(await gh('GET', `repos/${repo}`))) {
    await gh('POST', 'user/repos', { name: TAP_REPO, description: 'Homebrew tap for G9BrowserAgent', homepage: REPO_URL, has_issues: true, has_wiki: false, auto_init: true });
    await new Promise((x) => setTimeout(x, 3000));
    await putFile(repo, 'main', 'README.md', `# ${OWNER}/tap\n\n\`\`\`sh\nbrew install --cask ${OWNER.toLowerCase()}/tap/g9browseragent\n\`\`\`\n\nThe cask is updated by G9BrowserAgent's release tooling (\`setup/channels/channels.mjs\` in ${REPO_URL}).\n`, 'README');
  }
  const state = await putFile(repo, 'main', 'Casks/g9browseragent.rb', r.files['Casks/g9browseragent.rb'], `g9browseragent ${VERSION}`);
  return `${repo}: Casks/g9browseragent.rb ${state}`;
};

P.winget = async (r) => {
  const upstream = 'microsoft/winget-pkgs';
  const existing = await gh('GET', `repos/${upstream}/contents/${r.dir}/${WINGET_ID}.yaml`);
  if (existing) return `already in ${upstream}: ${WINGET_ID} ${VERSION}`;
  const open = await gh('GET', `search/issues?q=${encodeURIComponent(`repo:${upstream} is:pr is:open "${WINGET_ID}" "${VERSION}"`)}`);
  if (open?.total_count) return `pull request already open: ${open.items[0].html_url}`;
  if (dryRun) return `would open a pull request to ${upstream} with ${Object.keys(r.files).length} manifests`;
  const me = (await gh('GET', 'user')).login;
  let fork = await gh('GET', `repos/${me}/winget-pkgs`);
  if (!fork) { await gh('POST', `repos/${upstream}/forks`, { default_branch_only: true }); for (let i = 0; i < 20 && !fork; i++) { await new Promise((x) => setTimeout(x, 5000)); fork = await gh('GET', `repos/${me}/winget-pkgs`); } }
  // A ref in the fork may only point at a commit the fork has: bring its master up to date, then branch from it.
  for (let i = 0; i < 10; i++) {
    try { await gh('POST', `repos/${me}/winget-pkgs/merge-upstream`, { branch: 'master' }); break; } catch (err) {
      if (i === 9) throw err;
      await new Promise((x) => setTimeout(x, 6000)); // a fork just made is still being copied
    }
  }
  const base = await gh('GET', `repos/${me}/winget-pkgs/git/ref/heads/master`);
  const branch = `${WINGET_ID}-${VERSION}`;
  const had = await gh('GET', `repos/${me}/winget-pkgs/git/ref/heads/${branch}`);
  if (!had) await gh('POST', `repos/${me}/winget-pkgs/git/refs`, { ref: `refs/heads/${branch}`, sha: base.object.sha });
  for (const [rel, content] of Object.entries(r.files)) await putFile(`${me}/winget-pkgs`, branch, rel, content, `${WINGET_ID} ${VERSION}`);
  const pr = await gh('POST', `repos/${upstream}/pulls`, { title: `New version: ${WINGET_ID} version ${VERSION}`, head: `${me}:${branch}`, base: 'master', body: `${WINGET_ID} ${VERSION}, from the GitHub release ${REPO_URL}/releases/tag/v${VERSION} (installer SHA-256 from its SHA256SUMS.txt).` });
  return `pull request: ${pr.html_url}`;
};

P.chocolatey = async (r, dir) => {
  const key = env('CHOCOLATEY_API_KEY', 'G9BA_CHOCOLATEY_APIKEY');
  if (!key) return 'skipped: CHOCOLATEY_API_KEY is not set';
  const nupkg = path.join(dir, `g9browseragent.${VERSION}.nupkg`);
  packNupkg(dir, nupkg);
  if (dryRun) return `would push ${nupkg}`;
  // A .nupkg is pushed the NuGet way; no choco CLI needed (dotnet ships the client).
  execFileSync('dotnet', ['nuget', 'push', nupkg, '--source', 'https://push.chocolatey.org/', '--api-key', key], { stdio: 'inherit' });
  return `pushed g9browseragent ${VERSION} (moderation follows: https://community.chocolatey.org/packages/g9browseragent)`;
};

P.aur = async (r, dir) => {
  let keyFile = env('AUR_SSH_KEY_FILE');
  const keyText = env('AUR_SSH_KEY', 'G9BA_AUR_SSHKEY');
  if (!keyFile && !keyText) return 'skipped: AUR_SSH_KEY_FILE (or AUR_SSH_KEY, the key itself) is not set';
  if (dryRun) return 'would push PKGBUILD and .SRCINFO';
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'g9aur-'));
  if (!keyFile) {
    keyFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'g9aurkey-')), 'id');
    fs.writeFileSync(keyFile, keyText.endsWith('\n') ? keyText : keyText + '\n', { mode: 0o600 });
    process.on('exit', () => fs.rmSync(path.dirname(keyFile), { recursive: true, force: true }));
  }
  const sshCmd = `ssh -i "${keyFile.replace(/\\/g, '/')}" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new`;
  const git = (...a) => execFileSync('git', a, { cwd: work, stdio: 'inherit', env: { ...process.env, GIT_SSH_COMMAND: sshCmd } });
  git('clone', 'ssh://aur@aur.archlinux.org/g9browseragent-bin.git', '.');
  for (const f of ['PKGBUILD', '.SRCINFO']) fs.copyFileSync(path.join(dir, f), path.join(work, f));
  git('add', 'PKGBUILD', '.SRCINFO');
  try { git('-c', `user.name=${OWNER}`, '-c', `user.email=${OWNER}@users.noreply.github.com`, 'commit', '-m', `${VERSION}`); } catch { return 'unchanged'; }
  git('push', 'origin', 'HEAD:master');
  return `pushed g9browseragent-bin ${VERSION}`;
};

P['extension-zip'] = async () => `zip: ${extensionZip()}`;

P.chrome = async () => {
  const [id, secret, refresh, item] = ['CWS_CLIENT_ID', 'CWS_CLIENT_SECRET', 'CWS_REFRESH_TOKEN', 'CWS_ITEM_ID'].map((n) => process.env[n]);
  if (!id || !secret || !refresh || !item) return 'skipped: CWS_CLIENT_ID / CWS_CLIENT_SECRET / CWS_REFRESH_TOKEN / CWS_ITEM_ID are not all set';
  const zip = extensionZip();
  if (dryRun) return `would upload ${zip}`;
  const tok = await (await fetchRetry('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: 'refresh_token' }) })).json();
  if (!tok.access_token) throw new Error(`Chrome Web Store token: ${JSON.stringify(tok).slice(0, 200)}`);
  const auth = { authorization: `Bearer ${tok.access_token}`, 'x-goog-api-version': '2' };
  const up = await (await fetchRetry(`https://www.googleapis.com/upload/chromewebstore/v1.1/items/${item}`, { method: 'PUT', headers: auth, body: fs.readFileSync(zip) })).json();
  if (up.uploadState !== 'SUCCESS') throw new Error(`Chrome Web Store upload: ${JSON.stringify(up).slice(0, 300)}`);
  const pub = await (await fetchRetry(`https://www.googleapis.com/chromewebstore/v1.1/items/${item}/publish`, { method: 'POST', headers: auth })).json();
  return `uploaded and submitted for review: ${JSON.stringify(pub.status ?? pub)}`;
};

P.edge = async () => {
  const [clientId, apiKey, product] = ['EDGE_CLIENT_ID', 'EDGE_API_KEY', 'EDGE_PRODUCT_ID'].map((n) => process.env[n]);
  if (!clientId || !apiKey || !product) return 'skipped: EDGE_CLIENT_ID / EDGE_API_KEY / EDGE_PRODUCT_ID are not all set';
  const zip = extensionZip();
  if (dryRun) return `would upload ${zip}`;
  const base = `https://api.addons.microsoftedge.microsoft.com/v1/products/${product}`;
  const headers = { authorization: `ApiKey ${apiKey}`, 'x-clientid': clientId };
  const up = await fetchRetry(`${base}/submissions/draft/package`, { method: 'POST', headers: { ...headers, 'content-type': 'application/zip' }, body: fs.readFileSync(zip) });
  if (up.status !== 202) throw new Error(`Edge upload: HTTP ${up.status} ${await up.text()}`);
  const op = up.headers.get('location');
  for (let i = 0; i < 30; i++) {
    await new Promise((x) => setTimeout(x, 5000));
    const st = await (await fetchRetry(`${base}/submissions/draft/package/operations/${op}`, { headers })).json();
    if (st.status === 'Succeeded') break;
    if (st.status === 'Failed') throw new Error(`Edge package: ${JSON.stringify(st).slice(0, 400)}`);
  }
  const pub = await fetchRetry(`${base}/submissions`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ notes: `${VERSION}: ${REPO_URL}/releases/tag/v${VERSION}` }) });
  if (pub.status !== 202) throw new Error(`Edge publish: HTTP ${pub.status} ${await pub.text()}`);
  return 'uploaded and submitted for review';
};

// ---------- run ----------
let failed = 0;
const needSums = channels.some((c) => ['homebrew', 'winget', 'chocolatey', 'aur'].includes(c));
const sums = needSums ? await releaseSums() : null;
for (const ch of channels) {
  try {
    const r = R[ch](sums);
    const dir = writeFiles(ch, r.files);
    if (Object.keys(r.files).length) log(ch, `rendered ${Object.keys(r.files).length} file(s) in ${dir}`);
    if (cmd === 'render') { if (r.zip) log(ch, `zip: ${extensionZip()}`); continue; }
    log(ch, await P[ch](r, dir));
  } catch (err) {
    failed++;
    log(ch, `FAILED: ${err.message}`);
  }
}
process.exit(failed ? 1 : 0);
