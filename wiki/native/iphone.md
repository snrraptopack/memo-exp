# The iPhone app

`auwla ios` (`src/ios/ios.ts`) makes an app's own project from `ios/App/`, in `.auwla/ios/`, with only the phone features that the app uses,
and has Xcode build and open it in the simulator. `xcode-project.ts` writes the project file, so nobody needs XcodeGen. On anything but a
Mac it stops after writing the project. The app is in Swift, and Lynx comes as a Swift package of the version that Android has.
[ios/README.md](../../packages/universal/ios/README.md) says what the app can do.

**What Android has and the iPhone lacks is in `ios/compared.ts`.** A test fails when Android gets something that is not in there. There is
no `--release` and no `--watch` yet, and it has not run on an iPhone itself.

## How it is checked

GitHub's Mac builds it ([ios.yml](../../.github/workflows/ios.yml)), opens the apps in the simulator, goes through them by the steps in
`ios/steps/`, and brings back pictures, the app's log and a list of every box on the screen. When something is missing in a picture, look
for it in that list (`boxes.txt`) first: it says whether the box is there, where, and whether it is faded, hidden or moved.

When a page stands still, the debug app says so in its log (`Stalls.swift`), and the run keeps what it was busy with (`busy-*.txt`). Look for
"Captured accessibility snapshot data in" first: Apple's test tool can hold the app for many seconds itself.

## The network

What the iPhone does by itself is not always what a browser does (`ios/App/Network/`):

- **Cookies** are kept by the app, by the rules the desktop has. The iPhone's own cut a value at a comma.
- **Several `Set-Cookie` headers** arrive as one, joined with commas.
- **A stream of plain text** is held back until 512 bytes have come, unless the server sends `X-Content-Type-Options: nosniff`. Auwla's
  server sends it with each stream of a server function.

## Lynx's elements

Where they differ from a browser, the app has classes made from them (`ios/App/Elements/Elements.m`):

- **`mask-image: none`** is an empty mask to Lynx, and hides the element with all that is in it.
- **A class for `text` needs its measuring class named too.** Without it every word is gone.
- **`font-variation-settings` and `font-feature-settings`** end the app, and make the iPhone's own font Times. So the classes that
  measure words keep these settings from Lynx, and add them to the font it chose (`Words.m`). Apple's test tool hides the crash, so only
  an app opened without it shows the mistake.
- **A `<textarea>`** was too tall by its padding, which Lynx counts twice (`Fields.m`). Lynx lays a second field over it for the hint, and
  Apple's test tool takes that one, so the steps press the keyboard's keys.
- **The screen reader** (VoiceOver) was silent for headings and links, as Lynx puts an element's states in the place of its words, and a
  box with an `aria-label` hid all that is in it (`Spoken.m`). Apple's test tool finds things by the same names.
- **The keyboard** is drawn over the app, and nothing scrolls the field into view. `Keyboard.swift` does both.
