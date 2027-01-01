# Native apps

An Auwla app, written for a browser with HTML tags and CSS, also runs in a desktop window, on Android and in the iPhone
simulator. The package is `packages/universal`, published as `@auwla/universal`. It builds the app for
[Lynx](https://lynxjs.org), which draws native views; [Lynxtron](https://lynxjs.org/lynxtron) is Lynx in a desktop window.

`universal: true` in the app's Vite config turns it on. The app imports nothing for it and does not ask where it runs.
[docs/native/](../../docs/native/README.md) is the guide for people who build such apps. These pages are for work on the
target itself. **In all of them, a path without a link is in `packages/universal/`.**

## Pages

| Page | What it holds |
| --- | --- |
| [build.md](build.md) | How an app becomes a bundle, and what the build changes in its code |
| [page.md](page.md) | The tree of nodes over Lynx's elements, flushes, events, text fields, and where Lynx's engine differs from a browser's |
| [html-elements.md](html-elements.md) | How tags become native elements: words and boxes, tables, forms, canvas, SVG, dialogs |
| [layout-and-scrolling.md](layout-and-scrolling.md) | Scrollers, layers, fixed and sticky elements, what has to be right before it is seen |
| [styles.md](styles.md) | How the app's CSS is put in Lynx's words, and fonts |
| [style-engines.md](style-engines.md) | **Read it before you change a setting of Lynx's engine or take a new version of Lynx** |
| [long-lists.md](long-lists.md) | How only the rows near the reader are made |
| [window.md](window.md) | `window`, `document`, `navigator` and the observers |
| [pages-and-data.md](pages-and-data.md) | The network, routing, kept pages, saved values |
| [native-apis.md](native-apis.md) | What an app asks of the device, permissions, plugins, push |
| [webgl.md](webgl.md) | WebGL, and what another platform needs for it |
| [android.md](android.md), [desktop.md](desktop.md), [iphone.md](iphone.md) | The app around the page on each platform |
| [checks.md](checks.md) | The tests, and how to look at a page without a phone |
| [speed.md](speed.md) | What a page costs, how to measure it, and what is left to do |
| [limits.md](limits.md) | What does not work yet, and how each gap could be closed |

An app that starts slowly or freezes on Android writes down why: [how to read it](android.md#read-how-the-app-starts-and-why-it-froze).

## Who does what

| Part | What is its own |
| --- | --- |
| Auwla's compiler and runtime | State, derived values, effects, lists, when a component comes and goes. They know nothing of Lynx |
| The page (`lynx/`, `elements/`, `apis/`) | The part of the DOM that apps and the runtime use, over Lynx's elements |
| The host (`desktop/`, `android/`, `ios/`) | The window, its menus, the network, files, permissions |

Only `packages/universal` depends on Lynx, so a web app builds without any of it.

## Decisions

- An app has HTML tags and CSS, and no second set of components for native.
- What a browser does is right. Where Lynx differs, the framework closes the gap for every app, and no app works around it.
- `localStorage`, `fetch`, `history` and the like are the web's own, on every target.
- A device feature that the web has a name for has that name. One without is a small module of `@auwla/universal`.
- A feature is designed for Android, the iPhone and the desktop from the start, and its folders are the same for each.
- A component's `<head>` title is the window's title. `<menu>` and `<menuitem>` in it are the window's menus; a browser leaves them out.
- We stay on Lynx's engine.

## Where things are

| Folder | What is in it |
| --- | --- |
| `src/` | What runs on the PC: `build/` (an app as a bundle), `css/` (its CSS for Lynx), `android/`, `desktop/`, `ios/`, `commands/` (the commands and what they share), `shared/` (names that the build and the page both go by). At its top is what others import: `config.ts`, `vite.ts`, `cli.ts` |
| `lynx/` | What every page has: `page.ts` and `mount-app.ts` (a page from start to end), `tree/`, `window/`, `layout/`, `styles/`, `pages/` (the router and pages kept behind), `saved/`, `host/` (calls to the app around the page), `web-platform/`, `network/`, `locales/` |
| `elements/` | The elements that are more than a box or words, a folder for each |
| `apis/` | What a page asks of the device, a folder for each ([how](native-apis.md#how-it-works)) |
| `desktop/`, `android/`, `ios/` | The app around the page |
| `tests/` | Unit tests (`tests/lynx`), apps to test with (`tests/fixtures`), the checks in Lynxtron (`tests/smoke`) |

`bun run build` turns `src/` into `dist/`, which Node runs from an app's `node_modules`; Bun reads `src/` directly. The other
folders ship as they are, and `src/package-folders.ts` alone knows where they are.

## Use what Lynx has

**Before writing something for the native target, look whether Lynx has it, and use that.** Its own parts are tuned for each
phone, and a copy is slower and feels wrong. Animations, text fields, pull to refresh, `<svg>`, films, web pages, blur and what a
screen reader says are Lynx's.

What is ours, because Lynx's own does not do the job:

| What | Why Lynx's own is not used |
| --- | --- |
| `localStorage` | Its session storage lives in memory |
| `fetch` | The main thread has none. Its Android network ends a stream that is quiet for 10 seconds and does not stop a called-off request |
| Cookies, `WebSocket`, `URL`, `AbortController`, `TextEncoder`, `Intl`, `crypto` | The main thread has none |
| Long lists | In `<list>` each row has to be an item, which an app's markup does not say, and it kept pointing at rows that had left |
| `scroll-snap-type` | `item-snap` knows only what stands straight in the scroll view, where a box's content stands in one more box |
| `<dialog>` | `overlay` is a window of its own on Android, which knows nothing of the keyboard and the bars. The desktop has none |
| `<canvas>`, WebGL | There is none |

Lynx's sources are at [lynx-family/lynx](https://github.com/lynx-family/lynx): `platform/android/lynx_xelement` for the libraries of
elements, `platform/android/lynx_android` for the built-in ones. Read them at the tag of the version in
`android/app/build.gradle.kts`, not at the newest.

## Adding an element

An element's folder in `elements/` has its **kind** (`NativeKind`, `lynx/tree/native-kind.ts`): how its Lynx element is made, which
events it sends, what its attributes mean. `made(node)` runs once the element is there, `attributeChanged(node, name)` after an
attribute changed. `lynx/tree/elements.ts` names the kind by its tag.

- What the element has to remember stands in one field of the node (`node.field`, `node.modal`), or in a `WeakMap` when few have it.
- What an app calls on it (`dialog.showModal()`) is a line in `lynx/tree/tag-members.ts`. What every element has is in
  `lynx/tree/element-members.ts`.
- One that stands in another Lynx element, such as a dialog in its layer, gives the node a `Frame` (`lynx/tree/frame.ts`): which of
  the two gets the classes and the style.
- One that needs code on a platform has an `about.ts`, which says how its use shows and which libraries it needs, an `android/` and
  an `ios/`, and is named in `elements/index.ts`. An app gets only the ones that its finished code uses
  (`src/build/native-elements.ts`). A part that is missed is worse than one icon less: Android stops at the unknown tag and leaves
  out the rest of what it was building.
- A new Android element also needs its [mask](styles.md#masks).

For one of Lynx's Android libraries:

- **Look for what it needs and does not say.** `xelement-refresh` uses `androidx.viewpager2` and does not list it, so every touch
  inside failed without a word. Compare the imports in its source with its `.pom`, and name what is missing in `needs`.
- **Read the phone's log before explaining a fault** (`adb logcat`). Lynx catches such errors and goes on.
- **See that it rests.** `blur-view` counted its own drawing as a change behind it, and blurred the page again for every frame.

## Run the test apps

Use Bun and Node 24. On a fresh checkout:

```powershell
bun install --frozen-lockfile
bun run build
```

Auwla's command line is `packages/vite/dist/cli.js` in this repository:

```powershell
function auwla { node packages/vite/dist/cli.js @args }

auwla desktop --config packages/universal/tests/fixtures/todo/vite.config.ts     # also: counter, places
auwla desktop --config packages/universal/tests/fixtures/huddle/vite.config.ts   # a chat app, with its server

bun run --cwd packages/universal/tests/fixtures/todo vite                        # the same app in a browser
```

What an app saves on the desktop is `<app>.storage.json` in Lynxtron's data folder for it. Delete the file to start over.
