# Checks of the native target

From `packages/universal`:

| Command | What it runs |
| --- | --- |
| `bun test --isolate tests/lynx/<name>` | The page's unit tests, over a stand-in for Lynx's Element API. Some lay the page out themselves (`laid-out-page.ts`) |
| `bun run test` | All unit tests, the build's and the hosts' too |
| `bun run smoke` | Builds the apps of `tests/fixtures` and opens them in Lynxtron without a window |
| `bun run --cwd bench/native …`, from the root | How long the screen of a real phone stands still ([bench/native](../../bench/native/README.md)) |

The iPhone is checked [on GitHub](iphone.md#how-it-is-checked).

## The smoke checks

`tests/smoke/run.ts` adds each app's checks to its page and reads what Lynx holds: raw text, children, classes, sizes. Each app has a
probe (`todo`, `places`, `html`, `web`, `styles`, `huddle` with its server, the starters of `auwla-create`, plugins). `html` compares each box
with what Chromium measured. `styles` checks itself and says `right` or what is wrong in lines on the page, so a phone can run it too.
`network-probe.ts` compares `fetch` with a browser's against a test server. Any error that nothing caught fails the run.

Without a window there is no input, so a check delivers a tap with `NativeNode.dispatchNative`. **That does not show that a finger reaches
the element**: an emoji button passed for days while no finger could open its panel. For that, use a real touch (below).

Keyboard shortcuts in a real window, physical input, and the checks on a Mac have not been run.

## Look at a page, and touch it, without a phone

Lynxtron runs without a window (`windowless: true`), and its developer tools work there:

1. `devtool.setDevToolEnabled(true)`
2. `devtool.connectDevtool('lynx://remote_debug_lynx/enable?url=<a WebSocket server of ours>&room=1')`
3. The server answers `Initialize` and `Registered`, and then sends commands as `Customized` messages of the type `CDP`.
   `Input.emulateTouchFromMouseEvent` is a real touch, which goes through Lynx's own hit testing. `Lynx.getScreenshot` gives a picture,
   though without `<svg>`.

**Its developer mode stays on for the next runs**, and makes each call into Lynx ten to thirty times slower. Turn it off
(`devtool.setDevToolEnabled(false)`) before measuring anything.

To see what a phone shows for a few frames only, take pictures as fast as it can from the moment of the press (`screencap` to raw files), and
look at each.

## Lynx Explorer

`auwla phone` serves the bundle and shows a QR code for it, the quickest way to see a page on a phone
([guide](../../docs/native/running-and-publishing.md#quick-phone-preview-with-lynx-explorer-npx-auwla-phone)). There is no host of ours around the
page there: no saved values, no device APIs, and Lynx's own network. `--log-network` logs each request to the phone's log:

```powershell
adb logcat -c                                        # empty the log, then open the app
adb logcat -d | Select-String "auwla network"
```
