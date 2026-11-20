# Verified browser facts the design rests on

Chromium, Edge and platform behaviour checked against sources and measurement. Re-check a fact before building on it when the browser version moved.

## 2.8 Verified facts the design rests on (checked 2026-09-21)

Each claim below was checked against Chromium source, Chrome/Microsoft/Electron documentation or a real
GitHub issue on 2026-09-21, before v2 was built; the sources are in §2.8.6. Do not re-research them. If
a browser update contradicts one, record the new evidence here and in `CHANGELOG.md`.

#### 2.8.1 Why the extension fails when the tab is not visible (Chromium behaviour, Windows)

- Chromium's occlusion tracker (`ui/aura/native_window_occlusion_tracker_win.cc`) marks a window **HIDDEN** when minimized (`IsIconic`) and **OCCLUDED** when fully covered, on another virtual desktop, when the session is locked (`WTS_SESSION_LOCK`) or when the display is off. Occluded/hidden → `WebContents` hidden → the renderer stops producing frames, rAF pauses, JS is throttled. Minimize also goes through `DesktopWindowTreeHostWin::HandleWindowMinimizedOrRestored → window()->Hide()`, independently of the tracker.
- A non-active tab in a window is always hidden.
- In that state `Input.dispatchMouseEvent` / `Input.dispatchKeyEvent` **resolve normally and deliver nothing**. Reproduced by this project (the v1.4.0 change-log entry) and independently (OpenCLI #2520). Reads, `Runtime.evaluate` and `Page.captureScreenshot` keep working. (v2 measured the finer detail: key events do reach a hidden page's focused field — `decisions.md` §2.7.)
- `--disable-backgrounding-occluded-windows` rewrites OCCLUDED → VISIBLE (covers "covered" and "locked"), **not** HIDDEN (minimized). `--disable-features=CalculateNativeWinOcclusion` turns the tracker off entirely (covered, locked, other-desktop all become visible); minimized still hides. The policy `WindowOcclusionEnabled=false` does the same as the feature flag without touching the shortcut.
- `--headless=new` (Chrome 112+; the only headless since 132, old headless is the separate `chrome-headless-shell`) is the full browser that "creates but doesn't display any platform windows"; `native_window_occlusion_enabled_` is false under `--headless`, and headless HWNDs never get native focus. Extensions load in it.
- Playwright and Puppeteer both pass `--disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding`. Playwright also enables `Emulation.setFocusEmulationEnabled` on every main frame; Puppeteer does not by default.
- A tab with a `chrome.debugger` client attached is `kProtected` from Memory Saver discarding (`discard_eligibility_policy.cc`).
- Chrome 136+ ignores `--remote-debugging-port/-pipe` on the **default** user data dir; both work with a non-default `--user-data-dir`. Chrome for Testing is exempt.
- Chrome 127+ App-Bound Encryption: cookies in a Chrome profile cannot be decrypted by another binary or a copied profile. Reusing a person's Chrome profile from Engine 2 is impossible by design and is not attempted.

#### 2.8.2 What a Manifest V3 extension can never do

- Set launch switches, relaunch the browser, or run after it exits (`runtime.restart()` is ChromeOS kiosk only).
- Use the CDP `Browser` domain (untrusted client), or attach to `chrome://`, the Web Store, other extensions' pages or DevTools.
- Avoid the "is debugging this browser" infobar, except when installed by policy (`ExtensionInstallForcelist`) or when the browser runs with `--silent-debugger-extension-api`. DevTools and `chrome.debugger` coexist since Chrome 63.
- Move the real OS cursor or read the desktop. Native Messaging can launch a local exe that can, but such input takes over the person's mouse and never reaches a locked session (secure desktop).
- Stop a window from being hidden when the person minimizes it or switches tabs.

What it can do, and v2 uses: attach to every tab, `chrome.windows.create({tabId})` to pop a tab into its own window **without reloading it**, `chrome.cookies.getAll` (HttpOnly included), `chrome.downloads` (needs the permission), `chrome.runtime.reload()` to reload an unpacked extension after its folder was updated, and `Runtime.addBinding` scoped to an isolated world.

#### 2.8.3 CDP input is real input

`Input.dispatch*` in `content/browser/devtools/protocol/input_handler.cc` builds a `WebMouseEvent`, hit-tests and forwards it through `RenderWidgetHostImpl::ForwardMouseEvent`. Events are `isTrusted === true`, pointer type `mouse`, delivered on the same rAF-aligned queue as real mouse input. Nothing touches the OS cursor. What differs from a person is only the trajectory and the timing, which `extension/humanize/` supplies.

#### 2.8.4 Embedding options, and why they are not the engine

- **WebView2** (under .NET MAUI BlazorWebView): full CDP and Playwright support, but it needs an HWND and a UI thread, has no headless mode, pauses rendering when `IsVisible=false`, does not run in non-interactive sessions, cannot use the person's Edge profile, and is not Edge's identity. Strictly worse than launching Edge itself.
- **Electron**: `offscreen: true` rendering, `webContents.debugger` (full CDP), `sendInputEvent` (documented as requiring a focused window). Fine as a shell; wrong as an engine (identity, version lag).
- **CefSharp.OffScreen**: the .NET way to own an engine with no window; off-screen rendering has no accelerated compositing. Not needed.

#### 2.8.5 Real OS input

`SendInput` and libraries built on it (nut.js) require the target on the active input desktop; nothing reaches applications while the session is locked. Microsoft's guidance for UI test agents is an interactive session with autologon, screen lock disabled, and `tscon <id> /dest:console` when leaving RDP. Windows Sandbox (Windows 11 Pro+) or a Hyper-V VM gives a desktop that is independent of the host being locked. This matters only for the optional real-cursor "showroom" driver, which is not built (`gaps.md` §8.4).

#### 2.8.6 Sources

Chromium behaviour
- Occlusion tracking design: https://chromium.googlesource.com/chromium/src/+/main/docs/windows_native_window_occlusion_tracking.md
- Tracker source (lock, display off, minimized, virtual desktops): https://chromium.googlesource.com/chromium/src/+/main/ui/aura/native_window_occlusion_tracker_win.cc
- Minimize hides independently of the tracker: https://chromium.googlesource.com/chromium/src/+/main/ui/views/widget/desktop_aura/desktop_window_tree_host_win.cc
- `--disable-backgrounding-occluded-windows` only maps OCCLUDED→VISIBLE: https://chromium.googlesource.com/chromium/src/+/main/content/browser/web_contents/web_contents_impl.cc and https://chromium.googlesource.com/chromium/src/+/main/content/public/common/content_switches.cc
- Feature flag: https://chromium.googlesource.com/chromium/src/+/main/ui/base/ui_base_features.cc ; headless disables the tracker: https://chromium.googlesource.com/chromium/src/+/main/ui/aura/window_tree_host.cc
- CDP input path: https://chromium.googlesource.com/chromium/src/+/main/content/browser/devtools/protocol/input_handler.cc
- Discard protection with a debugger attached: https://chromium.googlesource.com/chromium/src/+/main/chrome/browser/performance_manager/policies/discard_eligibility_policy.cc
- Independent report of dropped input on hidden pages: https://github.com/jackwener/OpenCLI/issues/2520 ; hangs when minimized: https://github.com/puppeteer/puppeteer/issues/3156 , https://github.com/puppeteer/puppeteer/issues/4131
- New headless: https://developer.chrome.com/docs/chromium/new-headless ; headless shell split: https://developer.chrome.com/blog/chrome-headless-shell
- Chrome 136 remote debugging rule: https://developer.chrome.com/blog/remote-debugging-port
- App-Bound Encryption: https://security.googleblog.com/2024/07/improving-security-of-chrome-cookies-on.html
- Release cycle (two-week milestones since 153): https://chromium.googlesource.com/chromium/src/+/main/docs/process/release_cycle.md
- Windows build requirements: https://chromium.googlesource.com/chromium/src/+/main/docs/windows_build_instructions.md
- Chrome for Testing downloads: https://googlechromelabs.github.io/chrome-for-testing/ (JSON: `known-good-versions-with-downloads.json`)

Playwright / Puppeteer
- Launch switches: https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/server/chromium/chromiumSwitches.ts , https://github.com/puppeteer/puppeteer/blob/main/packages/puppeteer-core/src/node/ChromeLauncher.ts
- Focus emulation default: https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/server/chromium/crPage.ts
- `isTrusted` test: https://github.com/microsoft/playwright/blob/main/tests/page/page-mouse.spec.ts

Extension APIs and policies
- `chrome.debugger` (domains, restrictions, policies): https://developer.chrome.com/docs/extensions/reference/api/debugger ; attach rules in source: https://source.chromium.org/chromium/chromium/src/+/main:chrome/browser/extensions/api/debugger/debugger_api.cc
- Service-worker lifetime: https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
- Native messaging: https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging
- `chrome.windows`: https://developer.chrome.com/docs/extensions/reference/api/windows ; `chrome.tabCapture`: https://developer.chrome.com/docs/extensions/reference/api/tabCapture
- Policy definitions (WindowOcclusionEnabled, IntensiveWakeUpThrottlingEnabled, BackgroundTabFreezingEnabled, HighEfficiencyModeEnabled, TabDiscardingExceptions, DeveloperToolsAvailability, ExtensionInstallForcelist): https://source.chromium.org/chromium/chromium/src/+/main:components/policy/resources/templates/policy_definitions/
- Timer throttling: https://developer.chrome.com/blog/timer-throttling-in-chrome-88 ; page lifecycle: https://developer.chrome.com/docs/web-platform/page-lifecycle-api

Embedding
- WebView2 CDP: https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/chromium-devtools-protocol ; browser arguments: https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.core.corewebview2environmentoptions.additionalbrowserarguments ; visibility: https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.core.corewebview2controller.isvisible ; user data folder: https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/user-data-folder ; Playwright: https://playwright.dev/docs/webview2 ; headless request: https://github.com/MicrosoftEdge/WebView2Feedback/issues/1927 ; non-interactive: https://github.com/MicrosoftEdge/WebView2Feedback/issues/4259
- Electron: https://www.electronjs.org/docs/latest/tutorial/offscreen-rendering , https://www.electronjs.org/docs/latest/api/debugger , https://www.electronjs.org/docs/latest/api/web-contents , https://www.electronjs.org/docs/latest/tutorial/electron-timelines
- CefSharp: https://github.com/cefsharp/CefSharp/blob/master/CefSharp/IBrowserHost.cs , https://chromiumembedded.github.io/cef/general_usage

Human input and OS input
- ghost-cursor (Bézier + Fitts + overshoot over `Input.dispatchMouseEvent`): https://github.com/Xetera/ghost-cursor ; WindMouse: https://ben.land/post/2021/04/25/windmouse-human-mouse-movement/
- `SendInput`: https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput ; desktops/input desktop: https://learn.microsoft.com/en-us/windows/win32/winstation/desktops
- UI test agents (autologon, `tscon`): https://learn.microsoft.com/en-us/azure/devops/pipelines/test/ui-testing-considerations
- Windows Sandbox: https://learn.microsoft.com/en-us/windows/security/application-security/application-isolation/windows-sandbox/
