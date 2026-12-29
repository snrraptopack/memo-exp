# The iPhone app around a page

A small Swift app: one screen that runs the app's Lynx bundle, as [`android/`](../android/) does on Android. Lynx comes
ready-made, as the Swift package its makers publish (`lynx-spm`), of the same version as on Android.

It shows a page, keeps its saved values, opens its links, and tells it of the phone's look, connection and edges. It cannot
do these yet: the page's requests (`fetch`), cookies, the phone's features ([`apis/`](../apis/)), and the elements that
Android has classes of ours for. There is no `auwla ios` command either.

| | |
| --- | --- |
| `App/` | The app |
| `Look/` | A test that opens the app and keeps pictures of it |
| `project.yml` | What Xcode's project is made of, for [XcodeGen](https://github.com/yonaskolb/XcodeGen) |
| `bundle.ts` | Puts an app of this repository in: its bundle and its colors |

GitHub's Mac builds it and takes the pictures (`.github/workflows/ios.yml`), at each push that changes this folder or what a
page is made of. It keeps the app it built: while this folder stays the same, a run only puts the new page in it. For another
app than Ride, start it by hand once the workflow is on `main`. On a Mac of one's own:

    bun packages/universal/ios/bundle.ts examples/_ride
    cd packages/universal/ios && xcodegen && open Host.xcodeproj
