# The iPhone app around a page

A small Swift app: one screen that runs the app's Lynx bundle, as [`android/`](../android/) does on Android. Lynx comes
ready-made, as the Swift package its makers publish (`lynx-spm`), of the same version as on Android.

It shows a page, makes its requests, keeps its cookies and its saved values, opens its links, and tells it of the phone's
look, connection and edges. What Android has and this does not yet is in [`compared.ts`](compared.ts), and a test
([`iphone.test.ts`](../tests/iphone.test.ts)) fails when something new on Android is not in there.

`auwla ios` makes an app's own Xcode project from `App/` ([`src/ios/`](../src/ios/)). What is described here is this repository's
own test app, for looking at what `App/` does.

| | |
| --- | --- |
| `App/` | The app |
| `Host/` | What only the test app has: the list of all native APIs |
| `Look/` | A test that opens the app and does what a file of `steps/` says |
| `steps/` | What to touch in an app, and when to take a picture, by the app's folder in `examples/` |
| `touch.sh` | Does those steps for one app, on a Mac |
| `project.yml` | What Xcode's project is made of, for [XcodeGen](https://github.com/yonaskolb/XcodeGen) |
| `bundle.ts` | Puts an app of this repository in: its bundle and its colors |
| `check-bundle.ts` | Puts the page of the network check in instead, the same as for the desktop (`../tests/smoke/network-page.ts`) |

GitHub's Mac builds it, checks the network and takes the pictures (`.github/workflows/ios.yml`), at each push that changes
this folder or what a page is made of. It keeps the app it built: while `App/`, `Host/`, `Look/`, `project.yml` and
the iPhone's part of `apis/` and `elements/` stay the same, a run only puts the new pages in it. On a Mac of one's own:

    bun packages/universal/ios/bundle.ts examples/_ride
    cd packages/universal/ios && xcodegen && open Host.xcodeproj
