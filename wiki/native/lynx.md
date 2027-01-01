# Native target (Lynx)

`@auwla/universal` builds an Auwla app for Lynx as well as for the browser, and runs it in a
Lynxtron desktop window or on a phone. The native page compiles the same `.auwla` files as the web
build:

| App | Files |
| --- | --- |
| Counter | [App.auwla](../../packages/universal/tests/fixtures/counter/App.auwla), [Counter.auwla](../../packages/universal/tests/fixtures/counter/Counter.auwla) |
| Todo | [App.auwla](../../packages/universal/tests/fixtures/todo/App.auwla), [TodoRow.auwla](../../packages/universal/tests/fixtures/todo/TodoRow.auwla) |
| Travel list | [App.auwla](../../packages/universal/tests/fixtures/places/App.auwla), [PlaceCard.auwla](../../packages/universal/tests/fixtures/places/PlaceCard.auwla), [places.ts](../../packages/universal/tests/fixtures/places/places.ts) |
| Huddle | [App.auwla](../../packages/universal/tests/fixtures/huddle/src/App.auwla), [Channels.auwla](../../packages/universal/tests/fixtures/huddle/src/Channels.auwla), [ChannelPage.auwla](../../packages/universal/tests/fixtures/huddle/src/ChannelPage.auwla), and its server in [server/](../../packages/universal/tests/fixtures/huddle/server/functions/chat.ts) |

The todo app adds, finishes, filters, deletes and clears tasks, and saves them in `localStorage`
([saved values](#saved-values)). It uses a keyed list that reorders, a condition, component
`<style>` blocks and a `<head>` whose title follows the number of open tasks.

The travel list, Wanderlist, is the designed one: illustrated place cards (`<img>`), a progress
bar (an element's own `style`), a segmented filter, a field pinned to the bottom, and the window's
**View** and **Places** menus ([window menus](#window-menus)). It fills a narrow window, and in a
wide one, such as a maximized window, it stays a 560-pixel column in the middle (`max-width` and
auto margins on `.app`), the same on the web. It saves its places in
`localStorage`. Its pictures are original illustrations in `images/`.

Huddle is the full-stack one: a team chat with an Auwla server. The same app runs in a browser
(rendered by the server, then hydrated), in a desktop window and on a phone. It has two pages, the
channel list at `/` and a channel at `/channels/:id`, joined by `<a route-to>` links
([routing](#routing)). Its data comes from server functions: the list and each channel are live
queries, and sending a message is a server function that updates them, so every window and
browser on a channel sees a new message without reloading ([data](#data-and-server-functions)).
The name a person posts as is saved in `localStorage`.

The native page uses
[Lynx's Element API](https://lynxjs.org/next/guide/scripting-runtime/main-thread-runtime) for
elements, events and classes, and follows the
[vanilla Lynx example](https://www.npmjs.com/package/%40lynx-example/vanilla) for its toolchain.
The browser build uses none of it: there the app runs on Auwla's own runtime, as any web app does.

## The package

| Folder | What is in it |
| --- | --- |
| [src/](../../packages/universal/src) | What runs on the PC: the native build ([native-build.ts](../../packages/universal/src/build/native-build.ts)) and its CSS translation ([lynx-css.ts](../../packages/universal/src/css/lynx-css.ts)), `auwla desktop` and `auwla phone` ([cli.ts](../../packages/universal/src/cli.ts)), `auwla android` ([android.ts](../../packages/universal/src/android/android.ts)), and an app's settings ([config.ts](../../packages/universal/src/config.ts)). |
| [lynx/](../../packages/universal/lynx) | What every page has, inside the Lynx bundle ([its folders](#where-things-are)). |
| [elements/](../../packages/universal/elements) | The elements that are more than a box or some words, each in a folder with [all it does](#adding-an-element): a form's fields, `<dialog>`, `<video>`, `<svg>`. What a phone needs for one is there too: its Java in `android/`, its Objective-C in `ios/`. |
| [apis/](../../packages/universal/apis) | What a page asks of the device, each API in a folder: its page's side, its Java in `android/`, and what the desktop needs for it ([native APIs](native-apis.md#how-it-works)). |
| [desktop/](../../packages/universal/desktop) | The Lynxtron side of the desktop window: [desktop.js](../../packages/universal/desktop/desktop.js) opens it, [app-host.js](../../packages/universal/desktop/app-host.js) loads the page, keeps its saved values and builds its menu bar, and [host-network.js](../../packages/universal/desktop/host-network.js) makes its requests and sockets. |
| [android/](../../packages/universal/android) | The Android app that runs the bundle on a phone: a Gradle project `auwla android` copies and builds ([Android app](#the-android-app)). |
| [ios/](../../packages/universal/ios) | A first iPhone app around the bundle ([iPhone app](#the-iphone-app)). |
| [tests/lynx/](../../packages/universal/tests/lynx) | The native target's unit tests, run in Bun. |
| [tests/smoke/](../../packages/universal/tests/smoke) | The smoke checks, run in Lynxtron ([checks](#checks-in-lynxtron)). |

The package is published like Auwla's others. `bun run build` turns `src/` into JavaScript in
`dist/` ([rolldown.config.ts](../../packages/universal/rolldown.config.ts)), which Node runs from an
app's `node_modules`; Bun reads `src/` directly (the `bun` export condition). The other folders ship
as they are: the native build bundles `lynx/`, `elements/` and `apis/` into each app's bundle, Lynxtron
runs `desktop/`, and Gradle builds `android/`. [package-folders.ts](../../packages/universal/src/package-folders.ts)
alone knows where they are.

### Where things are

| In `lynx/` | |
| --- | --- |
| `page.ts`, `mount-app.ts` | A page from its start to its end |
| `tree/` | The part of the DOM that apps and the runtime work on, over Lynx's elements: nodes, attributes, events, and when a change goes to the screen (`flush.ts`) |
| `window/` | `window`, `document`, `navigator`, the kinds of elements and events, and `observers/` ([its page](window.md)) |
| `layout/` | How HTML becomes Lynx elements that stand as in a browser: `flow.ts`, sticky and fixed elements, long lists (`far-rows.ts`), scrolling, the safe area |
| `styles/` | What the page knows of the app's CSS (`style-notes.ts`), and a browser's first styles |
| `pages/` | The router, going from page to page, and the pages kept behind |
| `saved/` | What outlives the app: `localStorage`, cookies, data shown before |
| `host/` | The calls to the Android app or the desktop window around the page |
| `web-platform/`, `network/`, `locales/` | What Lynx's main thread lacks of a browser: `fetch`, `URL`, `Blob`, timers, dates and numbers |

| In `src/` | |
| --- | --- |
| at its top | What apps, `@auwla/vite` and Auwla's command line import: `config.ts`, `vite.ts` and `cli.ts` |
| `build/` | An app as a Lynx bundle |
| `css/` | Its CSS as Lynx takes it: `lynx-css.ts` is the way through, and each topic has a file (`css-grids.ts`, `css-layers.ts`) |
| `android/`, `desktop/`, `commands/` | `auwla android`, `auwla desktop`, and what the commands share |
| `shared/` | Names that both the build and the page go by |

### Adding an element

An element's folder in `elements/` has its **kind** (`NativeKind`, [native-kind.ts](../../packages/universal/lynx/tree/native-kind.ts)): how
its Lynx element is made, which events it sends, and what its attributes mean. Two of a kind's functions are for one that does more:
`made(node)` runs once the element is there, and `attributeChanged(node, name)` after an attribute of it is another.
[elements.ts](../../packages/universal/lynx/tree/elements.ts) names the kind by its tag, which is all that `lynx/tree/` has to be told.

- **What the element does** is functions or a class in its folder, which take the `NativeNode`. What it has to remember stands in one
  field of the node (`node.field`, `node.modal`, `node.player`), or in a `WeakMap` of its own when few elements have it.
- **What an app calls on it** (`dialog.showModal()`, `video.play()`) is a line in
  [tag-members.ts](../../packages/universal/lynx/tree/tag-members.ts) that hands it on. What every element has is in
  [element-members.ts](../../packages/universal/lynx/tree/element-members.ts).
- **One that stands in another Lynx element** (a dialog in its layer, a list in what is pulled to refresh) gives the node a `Frame`
  ([frame.ts](../../packages/universal/lynx/tree/frame.ts)): which of the two gets the classes and the style.
- **One that Android has as a library** has an `about.ts` and an `android/` too, and is named in
  [elements/index.ts](../../packages/universal/elements/index.ts).
- **What the iPhone draws with a class of ours** is in an `ios/` beside `android/`, and `Elements.m` tells Lynx of it. The folders are the
  same for every platform; what is in them need not be. Only what several elements share is in the apps themselves
  (`android/app/`, `ios/App/Elements/`).

## Use it in an app

`auwla-create` starts one: `--template universal` for an app without a server, and
`--template universal-fullstack` for one whose server runs on Bun or Node. Each is the browser or
full-stack starter, with `desktop`, `phone` and `android` scripts.

In an existing app, turn the target on in the Vite config, and install `@auwla/universal` beside
`@auwla/vite`:

```ts
import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  plugins: [auwla({ universal: true })],
});
```

`universal: true` adds the Lynx bundle to `auwla build`: after the web build (and the server's, for a
full-stack app) it writes `dist/native/app.bundle`. The app keeps its HTML tags
([how they become native](html-elements.md)), and its web build stays as it was. An app without the
setting needs none of this, and `@auwla/vite` does not depend on the package.

Three commands of Auwla's command line run the app natively. Each runs `auwla build` first, and
starts the built server the way `auwla start` does when the app has one:

| Command | What it does |
| --- | --- |
| `auwla desktop` | Opens the app in a Lynxtron desktop window, on its server at `http://localhost:3001` (`--port` changes the port), or on a deployed one with `--server <url>`. Needs `@lynx-js/lynxtron` in the project, as a development dependency. Lynxtron sets up its desktop runtime when it is installed, or on its first run where the package manager skipped its install script (Bun does by default). `--release` makes [an installer](#an-app-that-people-install). |
| `auwla phone` | Builds the bundle again with the server's address in it, serves it on port 3000 and shows a QR code for Lynx Explorer ([phone](#try-an-app-in-lynx-explorer)). `--ip` picks the PC's address; `--log-network` logs the phone's requests. |
| `auwla android` | Builds the app as an Android app of its own (an APK), and installs and opens it on the phone connected by USB ([Android app](#the-android-app)). `--watch` shows each change there as it is saved ([how](#show-each-change-as-it-is-saved)); `--server <url>` names a deployed server; `--release` builds it signed for a store ([release](#release-the-android-app)); `--log-network` logs the phone's requests. |

### The app's settings

`native.config.ts`, beside `vite.config.ts`, holds what a native app must be told that a web app
need not ([config.ts](../../packages/universal/src/config.ts),
[native-config.ts](../../packages/universal/src/build/native-config.ts)):

```ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'My App',
  id: 'com.yourcompany.myapp',
  version: '1.0.0',
  icon: './icon.png',
  server: 'https://api.yourapp.com',
  background: '#ffffff',
  edgeToEdge: false,
});
```

| Setting | What it is |
| --- | --- |
| `name` | The name under the icon, and the desktop window's title until a `<head>` sets one. Default: the package's name. |
| `id` | The app's id in a store, which can never change. Default while developing: `dev.auwla.app.<name>`. |
| `version` | Three numbers. A store orders uploads by a number made from it (1.4.0 is 1004000), or by `android.versionCode`. |
| `icon` | A square PNG of 512 pixels or more. |
| `server` | Where the app's server is deployed. A release uses it; `auwla desktop`, `phone` and `android` use the one they start on the PC. `{ development, release }` names one for each (`onDevelopmentServer` in [run-app.ts](../../packages/universal/src/commands/run-app.ts)). |
| `background` | The color behind the page: while the app opens, and behind the phone's bars. |
| `edgeToEdge` | Whether the page also fills the space under the phone's bars ([phone's bars](#the-phones-bars-and-keyboard)). |
| `desktop` | The window on a computer: its size, the smallest it can be, and whether the page draws [its own title bar](#a-title-bar-of-the-pages-own). |

The file and every setting are optional until a release. A misspelled or impossible setting stops
the command with a message. What it holds ends up in the app, where anyone can read it, so it is no
place for a secret.

### Files for native hosts

`share.native.ts` beside `share.ts` takes its place in the native build
([native-files.ts](../../packages/universal/src/build/native-files.ts)). The app imports `./share`; the web
build reads `share.ts` and the native build `share.native.ts`, and both export the same names. It
works for `.ts`, `.auwla` and `.css` files and for pictures, but not in the server's folder, which
only the web build runs. TypeScript checks the app against `share.ts`.

A native file runs where the rest of the app does, on Lynx's main thread. It has what the native
page has: `fetch`, `localStorage`, timers, and the phone's own APIs ([native-apis.md](native-apis.md)).

## Use what Lynx has

**Before writing something for the native target, look whether Lynx has it, and use that.** Its own parts are
tuned for each phone, and a copy written here is slower and feels wrong.

| What | Lynx's own | Here |
| --- | --- | --- |
| Animations | `__ElementAnimate`, CSS | `animate()`, [animate.ts](../../packages/universal/lynx/tree/animate.ts) |
| Text fields | XElement's input and textarea | `<input>`, `<textarea>`, [text-field.ts](../../packages/universal/elements/form/text-field.ts) |
| Enter in a field | a listener of our own, on Android ([text fields](#text-fields)) | [TextFieldUI.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/TextFieldUI.java) |
| Opening a list where it was left | `initial-scroll-offset`, `initial-scroll-index` | [scroll-memory.ts](../../packages/universal/lynx/pages/scroll-memory.ts) |
| What a screen reader says | the `accessibility-…` attributes | `role`, `aria-…` |
| Pull to refresh | XElement `refresh`, on Android | `onRefresh` on a box that scrolls, [refresh.ts](../../packages/universal/elements/refresh/refresh.ts) |
| Something over the whole page | `position: fixed` | `<dialog>`, [modal.ts](../../packages/universal/elements/dialog/modal.ts) |
| Drawings | XElement `svg` | `<svg>`, [drawing.ts](../../packages/universal/elements/svg/drawing.ts), and its styles, [drawing-styles.ts](../../packages/universal/elements/svg/drawing-styles.ts) |
| Films | XElement `video`, on Android | `<video>`, [playback.ts](../../packages/universal/elements/video/playback.ts) |
| A web page | XElement `webview` | `<iframe>`, [webview.ts](../../packages/universal/elements/webview/webview.ts) |
| What an app draws itself | nothing | `<canvas>`, [canvas.ts](../../packages/universal/elements/canvas/canvas.ts) ([below](html-elements.md#canvas)) |
| Blurring what is behind | XElement `blur-view`, on a phone | `backdrop-filter`, [blur.ts](../../packages/universal/elements/blur/blur.ts) |
| A background in tiles | `view`, which rounds their size | the same `view` with a background of ours, on Android, [tiles](../../packages/universal/elements/tiles/about.ts) |
| A row's or view's coming on the screen | exposure events, `IntersectionObserver` | not connected |

The XElements are libraries of their own on Android. An app gets only the ones it uses, as the build finds them in
its finished code ([native-elements.ts](../../packages/universal/src/build/native-elements.ts)). Each has a folder in
[elements/](../../packages/universal/elements/index.ts): `about.ts` says how its use shows and which libraries it
needs, and `android/` has the class that registers it. The desktop's Lynx has
`svg` and `blur-view` built in, and takes `refresh`, `viewpager`, `overlay` and `video` for plain views.

Its sources are at [lynx-family/lynx](https://github.com/lynx-family/lynx): `platform/android/lynx_xelement` for
the XElements, `platform/android/lynx_android` for the built-in ones, and `js_libraries` for what its scripts
can call. An app uses the version in [build.gradle.kts](../../packages/universal/android/app/build.gradle.kts), so
check there that it has what the newest sources show.

What is written here, because Lynx's own does not do the job:

| What | What Lynx has | Why ours |
| --- | --- | --- |
| `localStorage` | session storage: `lynx.setSessionStorageItem` | It is for sharing data between several Lynx views, and lives in memory: closing the app loses it. For saved data Lynx's guide has each app write its own native module, which `SavedValues.java` is. |
| `fetch` | one on the background thread | Auwla runs on the main thread, which has none. Lynx's Android service also ends a stream that is quiet for 10 seconds, and does not stop a request the page called off. |
| Sign-in cookies, `WebSocket` | none | |
| `URL`, `AbortController`, `TextEncoder`, `Event` | some, on the background thread | The main thread has none of them. |
| `Intl`, `crypto` | none | Lynx's guide names polyfills for `Intl`; ours reads the phone's own language data. |
| Long lists | [`<list>`](https://lynxjs.org/api/elements/built-in/list) | Each row has to be an item of the list, which an app's markup does not say, and it kept pointing at rows that had left. Ours makes the rows near the reader in an ordinary scroll view ([long lists](long-lists.md)). |
| `scroll-snap-type` | `item-snap` on `scroll-view`, and XElement `viewpager` on Android | `item-snap` knows only what stands straight in the scroll view, where all of a box's content stands in one more box ([how ours works](#how-a-box-comes-to-rest-at-a-place)). `viewpager` stayed empty on a phone inside a view that is pulled to refresh. |
| `<dialog>` | XElement `overlay` | On Android it is a window of its own, as big as the phone's screen. It knows nothing of the space our window keeps clear of the keyboard and the bars, so a sheet would end under them. The desktop's Lynx has none. |
| `env(safe-area-inset-top)` | no value on Android | |

### Adding one of Lynx's Android libraries

- **Look for what it needs and does not say.** Its `.pom` on Maven lists what it brings. A library it is made with
  may use more: `xelement-refresh` is made with one that asks of each view under a finger whether it is an
  `androidx.viewpager2` one, and lists nothing. The app was built, and then every touch inside failed with
  `NoClassDefFoundError` and was lost, so it scrolled and answered only now and then. Compare the imports in its
  source with its list, and name what is missing in `needs`
  of its `about.ts`.
- **Read the phone's log before explaining a fault** ([how](../../verse/reference/troubleshooting.md#read-the-phones-log)).
  Lynx catches such errors and goes on, so nothing shows in the app.
- **See that it rests.** `blur-view` counts its own drawing as a change behind it, and so blurred the page again for
  every frame. [RestingBlurView](../../packages/universal/elements/blur/android/RestingBlurView.java) lets by the frames
  it asked for itself. An animation nobody sees costs the same, so the ring of a pull to refresh turns only while
  it is seen.
- `refresh` asks the innermost thing under the finger whether it can scroll up. A web page in a list answers for
  itself, so the list lets itself be pulled only at its top (`PullToRefresh.allow`).

### How a box comes to rest at a place

`scroll-snap-type`, as for pages to swipe between, is ours ([snapping.ts](../../packages/universal/lynx/layout/snapping.ts)):

1. The build notes `scroll-snap-type`, `-align`, `-stop`, `scroll-padding` and `scroll-margin` as hints
   ([scrolled-styles.ts](../../packages/universal/src/shared/scrolled-styles.ts)).
2. As the finger lets go, the page takes its speed over the last 100 ms, works out where the box would glide to, and has it glide
   to the nearest place instead.
3. Whatever else moves the box, a wheel or `scrollTo`, it goes to the nearest place once it has stood still for 120 ms.

**That nothing is heard of a box does not mean that it stands still.** The desktop's Lynx draws nothing for 200 to 500 ms in the
middle of a smooth scroll now and then, and goes on after that. The box had been taken to the nearest page by then, one that it
only passed. Frames (`requestAnimationFrame`) and `getScrollInfo` are no proof either: they come from the page's own thread, and go
on as if nothing was wrong. Only a picture of an element (`takeScreenshot`) waits for the thread that draws. So a box that the page
sent somewhere is left alone while it is between where it left and where it goes, and is sent on after 600 ms without a move. What
anything else moved goes to the nearest place once it is where it was after two more frames, which is proof on a phone, where the
page runs on the thread that draws.

**A percent in a sideways scroller counts from what is seen.** Lynx counts it from the box with all the content, which is as wide as all of it.
So `width: 100%` for each of three pages gets its pixels from the page ([rooms.ts](../../packages/universal/lynx/layout/rooms.ts)), before
the frame in which the scroller has a new size.

## Run on Windows

Use Bun and Node 24. The pinned Lynx script runtime declares support through Node 24. On a fresh
checkout, install the workspace and build the packages the build reads.

```powershell
bun install --frozen-lockfile
bun run --cwd packages/runtime build
bun run --cwd packages/compiler build
bun run --cwd packages/jsx-plus build
bun run --cwd packages/vite build
bun run --cwd packages/universal build
```

The example apps live in the package's test fixtures. In this repository, Auwla's command line is
`packages/vite/dist/cli.js`; a PowerShell function gives it its usual name for the session:

```powershell
function auwla { node packages/vite/dist/cli.js @args }

auwla desktop --config packages/universal/tests/fixtures/todo/vite.config.ts     # the todo app
auwla desktop --config packages/universal/tests/fixtures/counter/vite.config.ts  # the counter
auwla desktop --config packages/universal/tests/fixtures/places/vite.config.ts   # the travel list
auwla desktop --config packages/universal/tests/fixtures/huddle/vite.config.ts   # the chat app, with its server
```

Open `http://localhost:3001` in a browser while Huddle's window is open: a message sent in either
shows in both.

Each app keeps what it saves in `<app>.storage.json`, in Lynxtron's data folder for the app
(`app.getPath('userData')`). The app's name is the `name` in its `package.json`, or its folder's
name. Delete the file to start over.

Run the unit tests and the smoke checks from the package's folder:

```powershell
cd packages/universal
bun run test
bun run smoke
```

## How an app reaches Lynx

[native-build.ts](../../packages/universal/src/build/native-build.ts) (`buildNative`) makes the bundle in
five steps, in a work folder of its own (`.auwla/native/` in the project):

| Step | What it does |
| --- | --- |
| Find the app | Reads the browser's entry (`client.entry`) for its `mount('root', App)` call and the import `App` comes from. That component is the native page's root. |
| Compile | Compiles the app as Auwla's Vite plugin does (`createApplication` from `@auwla/compiler`, with the app's server when it has one), with the native runtime module in place of the browser's. Files the compiler does not compile, such as `places.ts` and the pictures, are imported from where they are in the project. |
| Translate CSS | Rewrites each module's scoped CSS for Lynx ([lynx-css.ts](../../packages/universal/src/css/lynx-css.ts)) and writes it beside the module, which imports it ([styles](#styles)). |
| Write the page | Generates the page's entry, which calls [page.ts](../../packages/universal/lynx/page.ts) in each thread's branch ([one copy of the app](#one-copy-of-the-app-per-bundle)). An app with routes gets the router, and an app with a server or routes, or that calls `fetch`, gets the network. |
| Bundle | Bundles the page with Rsbuild and the Lynx plugin into `app.bundle`. Pictures go inside the bundle as data URLs: a bundle is one file the host loads or a phone downloads, with no server beside it for pictures. |

The compiler knows nothing of the native target. Its output is Auwla's
ordinary client output: templates, text writes, `className` and `value` writes, attribute writes,
event sites (`onClick` becomes `click`), keyed lists, conditions and the head.

Every folder the build starts from goes to the bundler by the disk's own spelling
([disk-path.ts](../../packages/universal/src/build/disk-path.ts)). Windows takes `c:\Notes` and `C:\Notes` for one folder, and
VS Code's terminal opens in `c:\`. The bundler took them for two: what the page put in one copy of a module,
the app looked for in the other.

### What the build changes

For a full-stack app, the compile step generates the client side of each server function
(`#server-functions/chat`, a module that calls the server), and route modules the router loads.
The native build keeps that output and changes three things a Lynx bundle cannot hold:

- **The hydration import.** The client entry gets `import '@auwla/runtime/hydrate'` for a page a
  server rendered. A native page starts empty, so the build removes the import.
- **Pages loaded on demand.** The router loads each page with `import()`, and the entry waits for
  the first page with a top-level `await`. A Lynx bundle is one script with no modules to load
  later, and Lynx's runtime for asynchronous modules does not run on the main thread. So each
  page is imported with the app, and registered with the router at once
  (`loadPagesWithTheApp`).
- **Any other `import()`**, in the app's own code or in Auwla's packages, which load what a page
  may never need that way. It stays as it is: the bundler puts its module in the same script, and
  runs it when it is first asked for (`dynamicImportMode: 'eager'`, `native-build.ts`). So there
  is never a file to wait for. The path has to be written out: the build stops with a message at
  `import(path)`.
- **Newer syntax.** Compiled `.auwla` files can hold `??=`, which Lynx's main-thread engine
  cannot parse; the bundle runs them through the same SWC lowering as the package's own
  TypeScript (`bundleLynxPage`). Class fields and `#private` names are left as written on the main thread
  (`READ_BY_THE_MAIN_THREAD`): its engine reads them, and rewritten they cost a call for each field of each object.
  `??` must stay rewritten. The engine parses it and then gives `null` for `null ?? 'other'`, only once the bundle is
  bytecode. So try a piece of syntax in a finished bundle, never with `new Function` alone.
- **Packages from npm** go through the same lowering. Rsbuild leaves `node_modules` as it is, and one `??=` in a package stopped the
  whole build. The engine also stops at `\-` in a pattern with `u`, which no lowering covers: `withDashesSpelledOut`
  ([patterns.ts](../../packages/universal/src/build/patterns.ts)) writes `\x2d`.
- **`\p{…}` in a pattern.** The engine does not read it, so it is spelled out: `\p{L}` is ten thousand characters. Lynx's plugin does that
  in each pattern, and the split of texts into words (`segmenter.ts`) alone was 220 KB of Kasa. So the build does it first: the
  characters of `\p{L}` are a module of their own ([unicode-classes.ts](../../packages/universal/src/build/unicode-classes.ts)), which every
  pattern with it is made from. A pattern with the flag `i`, `v` or `y`, or with named groups, is left to Lynx's plugin.
  Reading the characters takes milliseconds, each time the code comes by: two of them made writing one price take 5 to 9 ms on a
  desktop. The build keeps such a pattern after its first use, where nothing can hold on to it
  ([patterns.ts](../../packages/universal/src/build/patterns.ts)): 0.2 ms.
- **Calls between modules.** Rspack cannot join modules that both the page and the app use, and then each call of another
  module's function first calls a getter for it. An interpreter pays for that each time: it was one call in six. The build
  gives a function that is declared and never assigned to as a plain value instead
  ([plain-exports.ts](../../packages/universal/src/build/plain-exports.ts), 456 of Kasa's 511 exports). A test holds the shape of
  Rspack's output it reads (`plain-exports.test.ts`), and code it does not know stays as it was.
- **The encoder**, which writes the finished bundle. Lynx's plugin takes a compiled one on a Mac and on Linux, and WebAssembly on
  Windows. The compiled one ended the whole process on our pages, on both systems, so every system takes WebAssembly
  ([page-encoder.ts](../../packages/universal/src/build/page-encoder.ts)).

## The runtime on Lynx

[native-runtime.ts](../../packages/universal/lynx/native-runtime.ts) is the compiled code's
runtime module. It re-exports Auwla's client runtime and replaces only template cloning, so
compiled templates become native nodes.

[native-tree.ts](../../packages/universal/lynx/tree/native-tree.ts) gives the runtime the part of
the DOM it uses, on top of Lynx's element tree. The runtime's own code then runs unchanged on
desktop: state, listeners and their batches, attribute writes, lists, conditions, cleanup and
the head.

- **Native elements** own a Lynx element. [elements.ts](../../packages/universal/lynx/tree/elements.ts)
  gives each tag its element and events. All take the pointer events ([events](#events)):

  | Tag | Lynx element | Events of its own |
  | --- | --- | --- |
  | Most, such as `<div>`, `<p>` and `<li>` | `text` for words, `scroll-view` with `overflow: auto`, `blur-view` with a `backdrop-filter`, and else `view` ([how it is decided](html-elements.md#words-or-a-box)) | `scroll` and `scrollend` |
  | `<input>` for a line of text | `input`, its text set with `setValue` | `input`, `keydown` for Enter (Lynx's `confirm`); `focus` and `blur` |
  | `<textarea>` | `textarea`, its text set the same way | the same |
  | `<img>` | `image`: `src`, `object-fit` as its `mode` (`fill` is `scaleToFill`, `contain` is `aspectFit`, `cover` is `aspectFill`), `alt` as its accessibility label | `load` and `error` |
  | `<a>` | as most, and it follows its `href` when pressed ([routing](#routing)) | |

- **Logical nodes** exist only in the tree: comments, fragments and the anchors regions and slots
  mark their places with. Lynx's layout never sees them. A native element inserted among them goes
  before the next native sibling.
- **Head elements** (`title`, `meta`, `link`, and the window menu's `menu` and `menuitem`) are
  logical too. The runtime's head store reads them. A menu item's `select` listeners run when the
  head store fires `select` on it (`dispatchEvent`).
- **Inline styles.** `style`, written as an attribute or through the runtime's `element.style`
  (its `cssText`, `setProperty` and `removeProperty`), becomes the Lynx element's inline styles
  (`__SetInlineStyles`).
- **Moves.** A view that moves keeps its Lynx element and everything in it. A removed view
  leaves with everything in it, in one call, as in React on Lynx. **Taking its children out first is wrong**: an
  element with a `z-index` is drawn from further out, and Lynx looks for those only in what leaves. One that was
  taken out before, such as the bar over a chat, stayed on an Android phone's screen after its page had gone. A list that empties at once reads
  its anchor's `parentElement` and replaces the parent's children in one call.
- **From one box into another.** To Lynx, what was taken out of a box is still that box's until a flush comes to the box, and a flush goes
  from the top of the page to its end. So a card put into an empty column from a place further down was in the tree and not on the screen.
  [moved-elements.ts](../../packages/universal/lynx/tree/moved-elements.ts) knows which these are, and puts them in once more, with a second
  flush right after the first. Nothing is drawn between the two.
- **Events.** The runtime adds its batched listener with `addEventListener`, as on a DOM element.
  The tree registers the Lynx listener behind it, runs the listeners inside the app's runtime and
  flushes the element tree ([events](#events)). An event that reaches a view off the page, or a
  disabled one, does nothing.
- **Text** may stand anywhere, as in a browser. Lynx shows it only in a `<text>`, so words beside boxes get one of their own
  ([words or a box](html-elements.md#words-or-a-box)).
- **Templates the runtime makes itself.** A list whose rows come from data
  (`createSourceComponentValue`) builds its row template with `document.createElement` and copies
  it with `cloneNode`, and sets `disabled` as a property. The tree's document creates native nodes,
  and a node copies itself, its attributes and, when asked, its children.

The Lynx page uses one Auwla runtime per app. Writes settle together, as in a browser: a handler's
as it ends, just before the flush that shows them, and any other, such as a response arriving or a
timer firing, once the current work is done, with one flush after them (`mount-app.ts`). The
compiler and runtime packages have no Lynx dependencies.

**Nothing may flush, or call an element's own method, inside an update.** Lynx runs waiting promise
callbacks during a flush, and may answer `setValue` with an `input` event before the call returns.
Either starts a second update inside the first, which once left the screen empty. So every flush goes
through [flush.ts](../../packages/universal/lynx/tree/flush.ts), from outside an update, and what must come
after it waits there: an emptied view's own removal (`removeOnceEmptied`), and calls such as
`setValue` (`afterFlush`).

**A field takes its text only once it is on the page.** Lynx answers `setValue` with code 2, "node not found", for one that has never been
there, as are those of a form that is made while the data around it loads. Nobody read the answer, and a form for saved data opened empty,
with the values in the page and only the placeholders on the screen. A text that is refused now waits, and is told again after the next flush
(`tellText` in `text-field.ts`). The wait asks for no flush itself, or it would go on for as long as the field stays away.

**What changes the page need not flush it.** An app may change an element in a timer or after an `await`: `box.style.color = 'red'`. No
flush followed that, and it stayed unseen until something else happened. So every change says that there is one (`pageChanged`), and what no
flush has shown by the next frame is shown then, all of it at once. A handler's flush comes sooner, and leaves nothing for the frame to do.

## Events

Every element takes the web's pointer events. Lynx has its own
([view events](https://lynxjs.org/api/elements/built-in/view)): a finger arrives as touches, the desktop's
mouse as [mouse events](https://lynxjs.org/api/lynx-api/event/mouse-event), and a press of either as a `tap`. The tree sends each as the web's event:

| Author's prop | Lynx event | The desktop's mouse |
| --- | --- | --- |
| `onClick` | `tap` | `tap` |
| `onPointerDown` | `touchstart` | `mousedown` |
| `onPointerMove` | `touchmove` | `mousemove`, also without a button held |
| `onPointerUp` | `touchend` | `mouseup` |
| `onPointerCancel` | `touchcancel` | |
| `onContextMenu` | `longpress` | `mouseup` of the second button |
| `onPointerEnter`, `onPointerLeave` | | `mouseenter`, `mouseleave` |
| `onMouseDown`, `onMouseMove`, `onMouseUp`, `onMouseEnter`, `onMouseLeave` | | the same |

The rest is the same for both:

| Author's prop | Lynx event |
| --- | --- |
| `onAnimationEnd`, `onTransitionEnd` | `animationend`, `transitionend` |
| `onFocus`, `onBlur` (the text fields) | `focus`, `blur` |
| `onScroll`, `onScrollEnd` (a box that scrolls) | `scroll`, `scrollend` |
| `onLoad`, `onError` (`<img>`) | `load`, `error` |

The handler receives a web-shaped event ([native-events.ts](../../packages/universal/lynx/tree/native-events.ts)):
`type`, `target`, `currentTarget`, `eventPhase`, `timeStamp`, the pointer's `clientX`,
`clientY`, `pageX` and `pageY` (from Lynx's `touches`, or a tap's `detail`), `pointerId`,
`pointerType` (`touch` or `mouse`), `button` and `buttons`,
`preventDefault()`, `stopPropagation()` and `composedPath()`. Lynx's own event is
`event.nativeEvent`. The modifier keys are those of a mouse event, and read false for a touch and a click: Lynx does not report them there.

**Where a touch is.** Lynx's own `clientX` and `clientY` of a touch count from the corner of the phone's window, status bar and all. Its `pageX` and
`pageY` count from the page's corner, as `getBoundingClientRect()` does. So the web's `clientX` is Lynx's `pageX` (`touchOf`), the web's `screenX` is
Lynx's `clientX`, and `pageY` is `clientY` with `window.scrollY` on top. Taken by their names, every touch counted as one status bar lower than the
finger, and nothing could be painted at the top of a canvas. A mouse on the desktop is given in the page's coordinates already.

**The last move of a finger.** A browser always tells of the move to where the finger goes up, and then of the lift. Lynx leaves out the moves that
the lift has overtaken: on Android a quick swipe was last heard of a third of the way along. The `touchend` has the right place, so where it is
another one than the app last heard of, the app gets a `pointermove` and a `touchmove` there first
([last-move.ts](../../packages/universal/lynx/tree/last-move.ts)). Whatever listens for moves, `document` too, therefore hears `touchend` as well.
`<input type="range">` follows the finger to that place by itself.

**A mouse sends no touches.** For long the tree listened for touches alone, and no app on the desktop heard a pointer: nothing could be painted,
swiped or dragged with a mouse, a slider neither. A phone has no listener for the mouse's events (`isPhone`). Lynx numbers a mouse's buttons in
its own way unless the page says `alignMouseEventWithW3C` ([native-build.ts](../../packages/universal/src/build/native-build.ts)).

**A mouse's events come to what is under it**, where those of a touch stay with the element it began on. So an element that calls
`setPointerCapture`, and a slider, hear of the mouse from the page's own element, until its button is up
([mouse.ts](../../packages/universal/lynx/tree/mouse.ts)). Lynx does not tell of a button that comes up outside the window. The next move
says that none is held, and the capture ends then.

**`touch-action` is kept to on a phone.** The build notes it (`StyleHint.touch`), the page tells the Lynx element of it as an attribute
([touch-action.ts](../../packages/universal/lynx/layout/touch-action.ts)), and the view of the whole page reads it as a finger comes down
([PageView.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/PageView.java)). Once the finger moves a way that the element
has for itself, the scroll views get no more of the touch, and the page's code goes on hearing all of it. Before, someone who drew on a
`<canvas>` with `touch-action: none` moved the page along. Lynx's own `consume-slide-event` begins only after 10 dp, when a scroll view has
begun after 8, and does not stop at a scroll view within the element, as the web does. `setPointerCapture` came too late as well: it takes
hold with the next flush. A mouse that is dragged scrolls nothing, so the desktop has nothing to do.

Pointer events bubble as the web's do. The first element listening catches the Lynx event (Lynx's
catch binding, so Lynx does not deliver it again to an ancestor); the tree then runs the handlers
from the element Lynx names as the target up through its ancestors, until one calls
`stopPropagation()`. A disabled element on the way stops the event: a press on a disabled control
reaches nothing around it. A scroll view's `scroll` stays at the scroll view, and its position is
`event.currentTarget.scrollTop`, as on the web.

Listeners take the web's options ([listener-options.ts](../../packages/universal/lynx/tree/listener-options.ts)). Those with `capture` run first, on the way
in from `window`. `dispatchEvent` sends an event of the app's own along the same way (`dispatch` in
[event-delivery.ts](../../packages/universal/lynx/tree/event-delivery.ts)).

The window and `document` are around all elements (`passDown` and `passUp` in
[outside-events.ts](../../packages/universal/lynx/window/outside-events.ts)). Their listeners with `capture` run before any element's, also
for an event that does not bubble, such as `focus` or the `scroll` of a box. The others run last, `document` before the window, so
`window.addEventListener('click', close)` closes a menu. For a press that no element listens for, the page's own element listens, once something out there does
(`hearOutside`). `focusin` and `focusout` follow each `focus` and `blur`.

An event of ours is an `Event` to code that asks, and no `EventTarget`. It is marked for the runtime (`markHandle`), which else looks
into its fields for what a handler changed.

### Text fields

A text field's web attributes get Lynx's names and values in `FIELD_ATTRIBUTES`
([text-field.ts](../../packages/universal/elements/form/text-field.ts)): `enterkeyhint` is `confirm-type`, and the type
`number` is `digit`, since Lynx's own `number` takes whole numbers only. Each `<input>` has Lynx's `confirm-enter`, with which
Enter leaves the focus in the field, as in a browser. A `<textarea>` has it only with an `enterkeyhint`: with it, Enter makes no
new line. The desktop's Lynx has `confirm-enter` since 25 December 2026, and no Lynxtron with it is out: there the field loses the
focus as soon as the handlers have run. It takes it back at that `blur`, and the app hears of neither (`isLeftByEnter`). Enter also
says `change` before the form is sent (`finishText`). On Android the app registers
both fields itself, from Lynx's `xelement-input` library (`TextFieldBehavior.java`,
`TextAreaBehavior.java`), each with a class of our own around Lynx's (`TextFieldUI.java`, `TextAreaUI.java`):

- **Enter sends the form.** Lynx's field does nothing with Enter unless the app gives an `enterkeyhint`. Android then went on to the next
  field, and no form was sent. Ours tells the page each time, once, and keeps the focus and the keyboard, as a browser does.
- **`text-transform` shows other letters** than those typed ([FieldLetters.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/FieldLetters.java)),
  and the value stays what was typed. The page says which in the attribute `letters`. On the desktop only the placeholder has it.
- **The keyboard helps as in a browser** ([FieldKeyboard.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/FieldKeyboard.java)):
  capitals at the start of a sentence, corrections, and `autocapitalize`, `autocorrect` and `spellcheck`. Lynx asks for no help in any
  field, and says of an address or a password only that it is one, not that it is text.
- **A field stretches in a row**, beside a taller button. It has `height: auto` and a `min-height` there (`OWN_HEIGHT` in
  [fields.ts](../../packages/universal/elements/form/fields.ts)). The desktop's Lynx makes a field with `height: auto` endlessly tall, so there it keeps a height of its own.

Lynx finds what sets an element's attributes by the name of its class (`TextFieldUI$$PropsSetter`), and looks through all methods where there is none.
A nested class called `$PropsSetter` has just that name.

### Scrolling and focus

**The page itself.** On the web a page taller than the window scrolls. A Lynx page does not, so an app that writes HTML stands
in a `<scroll-view>` as big as the page ([page-scroll.ts](../../packages/universal/lynx/layout/page-scroll.ts)). One that fits in the page
notices nothing. The places of pages are kept by their entry in the history, like those of lists. `document` and `window` get their
`scroll` event from it, once for a frame, after Lynx has drawn (`tellPageScrolled`).

**A box that scrolls is two elements**, the `<scroll-view>` and a box in it that has the same classes (`flow.ts`). What the classes say
of the size is for the outer one, so the inner one takes it back in its own style. Lynx has no `none` for `max-height`: it leaves that out,
and the inner box kept the limit of the outer. It was then never taller, and a list with a `max-height` did not scroll. `NO_LIMIT`
(`src/shared/lynx-names.ts`) is what lifts a limit, in the CSS, in an element's own `style` and here. It is larger than any list is tall:
2,000 rows pass 100,000 px, and what is beyond the limit is cut off.

**What shows nothing is not in Lynx's tree.** An element with `display: none` by a class or its own `style`, one that is `hidden`, and a closed
`<dialog>` are left out by what holds them (`NativeNode.isUnshown`, `flow.ts`). Lynx runs the animation of an element that is only hidden, so
a dialog came without its entrance. It also keeps the room of one in a grid. A box in a `<view>` or another tag of Lynx's own is only hidden.

**`z-index` in a scroll view.** Lynx hangs an element with a `z-index` in the nearest stacking context
(`Element::IsStackingContextNode`), and a scroll view is none by itself. So the element left it for the page: it did not scroll, and
on Android a sticky header with a `z-index` moved down by as much as the page scrolled. Every scroll view of ours has the class
`aw-holds-layers`, a `transform` that moves nothing, which makes it a stacking context.

**What hangs further out can stay behind.** On Android, an element with a `z-index`, a fixed or a sticky one stayed on the screen when it
was removed in the same update that hid the box around it. "Back" from a chat does both: the route takes the chat away, and
`display: none` its half of the page. The chat's bar then lay over the list until the app was started again. So whatever holds such an element
is hidden as it leaves, and taken out after that update, also a page that is kept to come back to (`NativeNode.detach`, `isHungElsewhere`).

**A box that becomes a layer takes what is in it along.** A `transform` or an `opacity` below 1 makes a stacking context as well. When a
class adds one, Lynx moves every element with a `z-index` in the box to it, as views (`MoveZChildrenRecursively`). A text field that is
moved loses the keyboard: `.search.focused { transform: translateY(-2px) }` made a search field that took no letter. So a box that has such
a state is a layer all the time on a phone (`steadyLayers` in `css-layers.ts`, `--aw-steady`). And as the field loses the focus in the middle
of Lynx's update, its `blur` came there too, and what the page changed then broke Lynx's list of what to draw, which it went through
without an end. Events that come during a flush now wait for its end (`isFlushing` in `flush.ts`).

The same happens the first time a box gets a `box-shadow` or an `outline`: Android then makes a view of what it drew into the one around it.
Such a box is one from the start (`transform-origin: 50% 50%`, also in `steadyLayers`).

The state may be of something around the box, as in `html[data-navigating] #main { opacity: 0.7 }`. Lynx draws a `transition` of the `opacity`
on a short way that does not look at what else it changes, and in a box with nothing to draw of its own it leaves the elements with a `z-index`
where they were. A store's page faded while the next one loaded, and its filter bar did not. So `#main` is a layer from the start too. Where
no rule is for the box without its state, `ruleWithoutState` writes one. A tag alone gets none, which would make layers of all of them, but
`main` does: a page has one.

**A pile of boxes must stay a layer.** Lynx sorts what is in a layer by `z-index`. As the box stops being one, Lynx takes it off the list of
those to sort, but leaves the mark that it is on it (`ElementContainer::ZIndexChanged`, 4.3). The next time the same `opacity`, `transform` or
animation makes it a layer, nothing in it is sorted, and a deck of cards lay upside down, on both hosts.
[piles.ts](../../packages/universal/lynx/layout/piles.ts) gives such a box a `z-index` of 0 for good the first time it may be a layer. Only one that
holds two different levels gets it, or one below 0, which else lies over its plain neighbors the second time. The build says which classes may
make a layer (`noteLifts`), and whether the app has such levels at all.

What is below 0 shows where the layer is. In a box that is none, a glow of -1 lies behind the background of the box, and in a layer before it.
So a box with one stays a layer only where nothing is painted that the glow would come out from behind (`notePaints`). Else it is right at rest.

**What is `position: fixed` has to be hung in the window again.** Lynx hangs such an element in the page itself, where nothing scrolls it. With
a `z-index` it goes along as well when a box around it becomes a layer. As the box is one no more, Lynx hands it to the next layer out, which is
the page's scroll view: a button in the corner of the window then scrolled away. Every page that slides in is such a box.
[fixed.ts](../../packages/universal/lynx/layout/fixed.ts) knows the elements that are both. After a page's motion, a class that made or ended a layer
(`Flow.settle`) and an `element.animate()`, those in the box have a `z-index` of 0 for one flush and their own with the next, which has Lynx
look for the right place. Both come before the drawing. An app with no such element does none of this.

- Lynx's own setting for it, `enableFixedNew`, is no way out: a fixed element that is taken off the page and put back lays out what is new in it
  as 0 by 0. The second time a chat was opened, it was empty.
- Not noticed: a CSS `@keyframes` animation that makes a layer of a box around such an element.

**The keyboard is no other window size.** It takes its room from the page, which may then pass a height that a `@media` names. Working
the styles out again for that (`restyle` in `page.ts`) may take the field from the keyboard. So a page that only becomes shorter while a field has the focus keeps its styles, as in a browser. Widths and heights are kept apart in the notes (`breakpoints`).

**A field that Lynx moves all the same keeps the focus** on Android: `FieldFocus.java` gives it back as the view is on the screen again, and the
page hears of neither. While `auwla android --watch` runs, the report has each time a field got or lost the focus, with the calls that led to it.
A field that is gone for good, with the page it was on, takes the keyboard with it, as in a browser.

**A key of a keyboard shades nothing.** The view of the whole page has the focus when no field has. Android draws a grey over what has it, from the
first key that is pressed, and the whole app went darker. `MainActivity` turns that off for this view (`setDefaultFocusHighlightEnabled`).

**`position: sticky`** is Lynx's own on a phone. `enableNewSticky` in the template options makes it work at any depth. The desktop's
engine, Clay, stops the whole app at the first sticky element in a scroll view: `BaseView::CheckStickyOnParentScrollAndReset` writes to
`post_translation_`, an empty `std::optional` (Lynxtron 0.0.34). One with a `z-index` only escaped that because it had left the scroll
view. So the CSS says `position: var(--aw-sticky, relative)`: a phone's page sets the variable, and on the desktop
[sticky.ts](../../packages/universal/lynx/layout/sticky.ts) moves the element as its scroller scrolls. `boundingClientRect` there does not count
that movement. When a newer Lynxtron has this right,
`hasSticky` can say yes there too, and the file can go.

Where it belongs is asked anew at each scroll, and nothing of it is kept: `boundingClientRect` answers at once there, in 0.03 ms, and what it says
of several elements goes together, also in the middle of a scroll. Kept from before, it was that of a page whose content was still to come. And
an element right in what scrolls has no end to stay within: what Lynx says of its parent is the part that shows, so Pixel Plaza's header left
the window as soon as that much was scrolled, until the scroller had been still for a moment.

In the page's scroller it stands still as `position: fixed`. In a layer that counts from the layer, not the window, and Lynx moved the bar by all
that was scrolled: it left the page as that faded. So it is let go in the flush that makes a layer around it (`layersChanged`,
`unpinInLayer`) and moved by `translateY` until 600 ms after the last such change.

**Nothing changes the page while Lynx tells of a scroll.** Lynxtron calls the listeners while it moves what is in the scroller. A flush
right there that takes an element out of the scroller, as going to `position: fixed` does, closed the whole app with 0xC0000005: on a
store's page, `scrollTo(0, 401)` was enough, one pixel past where its bar sticks. A microtask is too soon as well. The next frame is not,
so `sticky.ts` pins from `afterDrawing` ([after-drawing.ts](../../packages/universal/lynx/tree/after-drawing.ts)), as whatever else hears of a
scroll has to. A frame later is late for a bar that a fast scroll takes past its place: it was out of the window for that frame. So until it is pinned
it is moved by `translateY` within the event (`showInThisFrame`), which takes nothing off the page and is in that same frame. A bar that is in its place
before anything scrolls, as most headers, is pinned from the start. A `top` instead of the `translateY` is rounded to whole pixels, and the bar shook.
On Android a flush at that moment closes an app too, for a reason of its own that the same file tells.

An app's own `<Transition>` installs itself as the router's way between pages, which took it away from `page-motion.ts`, and the
scrolling with it. So the native page puts itself around it (`installRouteHost`), and has the app's own move what it publishes. The router asks for the way
outside the app's runtime once it has waited for a page. The app's `<Transition>` is only known inside it, so the host asks there both times.

A `ref` gives the element, as on the web. A box that scrolls has
`scrollTop`, to read and to set, `scrollTo()` and `scrollBy()`, with two numbers or `{ top, left, behavior }`; a distance past the end stops at
the end. A text field has `focus()` and `blur()`, which open and close the phone's keyboard.

**A scroll is done as it is said, for the app.** Lynx goes there after the coming flush, and tells of it in a `scroll` event that comes later still.
Read in between, `scrollTop` gave the place from before, so `scrollTop += 10` twice went 10 further. So the app reads where it is going until Lynx says
that it is there ([destination.ts](../../packages/universal/lynx/tree/destination.ts)), and `getBoundingClientRect()` counts what is still to go. The end
to stop at is asked of Lynx itself, by the scroll view's `getScrollInfo`, which answers before the call returns. What the framework does by itself goes by
the place that Lynx has told (`Scrolling.top`, `pageScrollTop()`). A smooth scroll has nothing of this, as a browser too says where it is on its way.

`autofocus` waits until its field is on the page (`focusOnceShown` in [controls.ts](../../packages/universal/elements/form/controls.ts)). It takes
nothing from a field someone is typing in, and in a `<dialog>` it is `showModal()` that looks for it.

### What an app corrects before anyone sees it

A browser goes through each frame in one order: `requestAnimationFrame`, the layout, `ResizeObserver`, and only then the drawing. An app that
puts something right in one of the first is never seen before it did. A chat relies on that to open at its last message, and to stay there
while its photos load. Here Lynx drew in between. Kasa's chat was seen at its first message, then at its end, then twenty messages higher as
the photos got their heights, and then right.

| | |
| --- | --- |
| `requestAnimationFrame` | What it changes is flushed right after it, for the frame about to be drawn ([frames.ts](../../packages/universal/lynx/web-platform/frames.ts)) |
| `ResizeObserver` | Lynx tells of sizes in the middle of a flush (`updateLayout` sends `layoutchange`). The app hears of it as the next frame begins, before that is drawn (`hearSize`, `afterLayout` in [flush.ts](../../packages/universal/lynx/tree/flush.ts)) |
| `scrollTo`, `scrollTop = …` | Lynx's own `scrollTo` goes by what is on the screen, so it can only follow the drawing. `initial-scroll-offset` can do what is needed at any time: Lynx looks at it **as it draws** (`handleComputeScroll`), and goes there if the content reaches that far. So an app that has read `scrollHeight` gets that first, and `scrollTo` after it (`drawAt` in `native-tree.ts`) |

Three things to know of the last one:

- **It never goes to a place past the end**, and there may be more layouts before the drawing. Kasa's tab bar left in one of them, and the place
  was a hundred pixels too far. So the place is worked out again after each layout.
- **Who asks for the end gets the end as it is by then**, and not as it was when `scrollHeight` was read. In a browser reading it lays the page
  out. Here that is not possible in the middle of an update, so an app that reads it before the first layout gets 0, and still goes to the end.
- **It is taken back after the drawing**, or a list would jump there when it grows later. Lynx may run the callback of a
  `requestAnimationFrame` in the very frame that asks for it, before the drawing. A `setTimeout` set in such a callback comes after it.

**Nothing changes the page where a size is told**, and right after that flush is too soon as well. Android tells of a size in the middle of placing
the boxes of a layout, one after the other. Laid out again from there, the boxes that only move stay at the places of the layout before: Lynx has
the new ones, and never tells Android. In a store, going back and forth between the filters left "About" lying over the product cards. All that
goes by a size, the framework's own grids and pictures too, waits for the next frame through `afterLayout`. The desktop has all in its
place once the flush is over, and draws before the next frame begins. What must not be seen in the wrong place looks right after the flush
there (`apart.ts`).

**The desktop tells no late listener.** An element that was laid out before anyone listened never sends a `layoutchange`, whatever changes on
it. So a `ResizeObserver` on what was on the page already heard nothing. After each flush the page looks at those elements itself, until Lynx
says something of them ([late-layouts.ts](../../packages/universal/lynx/tree/late-layouts.ts)).

**No flush begins in the middle of another.** Lynx runs waiting promise callbacks as it flushes, and one that writes something asks for a flush.
Done right there, it was undone: the outer flush went on with what it had, and an element stayed where it was until something else
changed. `flushPage` does it right after the outer one.

To see it, take pictures of the emulator as fast as it can from the moment of the press (`screencap` to raw files), and look at each.
A page that comes in looks too large and moved to the side in its first frame. That is the motion (`page-motion.ts`), and no missing padding.

### A picture has its room before it has loaded

An `<img>` that the CSS gives no height is a flat line until its file has said how large it is, and then everything below it jumps. A browser does
the same the first time. The next time it has the picture at hand, and a phone's app should be no worse.

Lynx has a place for it: a cache of the sizes by address, which it fills as pictures load and asks as it lays one out. Only views in a group get
one, for as long as the app runs. Any view takes one by `LynxContext.setRuntimeCacheManager`, so the page has ours, which is kept on disk
([PictureSizes.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/PictureSizes.java)): 2000 addresses, those used last.

**That alone makes it worse.** Lynx's part in the layout (`AutoSizeImage`, 4.3.0) hears of `auto-size` only from the picture that has loaded. So it did
not use the size it had looked up, and when the picture came it found that the size was not new, and laid nothing out: the photo stayed flat for good.
[PictureBehavior.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/PictureBehavior.java) registers Lynx's own image with a part
in the layout that takes the `auto-size` attribute itself, and fits a picture of a known size as Lynx does. A file that changed at the same address
has its new size once it has loaded. The desktop has none of this yet.

### Look at the page, and touch it, without a phone or a graphics card

Lynxtron runs without a window (`windowless: true`), and its developer tools work there: `devtool.setDevToolEnabled(true)`, then
`devtool.connectDevtool('lynx://remote_debug_lynx/enable?url=<a WebSocket server of ours>&room=1')`. The server answers `Initialize` and
`Registered`, and then sends commands as `Customized` messages of the type `CDP`. `Input.emulateTouchFromMouseEvent` is a real touch, which
goes through Lynx's own hit testing. `Lynx.getScreenshot` gives a picture, though without `<svg>`.

**Its developer mode stays on for the next runs**, and makes each call into Lynx some ten to thirty times slower. Turn it off
(`devtool.setDevToolEnabled(false)`) before measuring anything.

**Test presses this way, and not by calling a node's listeners** (`dispatchNative`). Called directly, Kasa's emoji button worked for days
while no finger could open its panel: Lynx told both the button and the page around it of the tap, and each of the two ran the button's handler. So it
opened and closed. Lynx does that although the first listener catches the event (`isHeardCloser` in `event-delivery.ts`).

Do not call `__StopPropagation` on an event. Lynx answers some of them with `FiberStopPropagation param 0 should be RefCounted`, an
error that ends the listener before the app's handlers run. Which events, depends on the platform, and Linux had none. The tree
remembers instead which elements were around the last one told, for 40 ms, and which one was pressed. The page's own listener, which
`document` hears a press by, asks the same: on the desktop it is told of a tap that an element has passed on already.

**The `identifier` of a touch is no number to go by.** With one finger, Lynx gives a place in its own memory
(`reinterpret_cast<int64_t>(&touch)` in its `touch_event.cc`). On Linux it happens to stay the same from the press to the lift, so swipes worked there.
On Android it need not, and an app that compares `event.pointerId`, as it should, then follows no finger. `fingerOf` in
[native-events.ts](../../packages/universal/lynx/tree/native-events.ts) gives one number for the whole touch.

**Never change the page while Android draws it.** A list that glides on is moved while it is drawn, and Lynx sends its `scroll` right
there, on the same thread. A handler that took a view away then closed the app: `Attempt to read from field 'View.mViewFlags' on a null
object reference`, in `ViewGroup.dispatchDraw`. So the handlers of `scroll`, `scrollend`, `load` and `error` run before the next frame, as
in a browser ([after-drawing.ts](../../packages/universal/lynx/tree/after-drawing.ts)). Do the same with any other event Lynx may send while it draws.

**Lynx takes a delay with a fraction for none**: `setTimeout(call, 300.5)` calls at once. Ours cuts the fraction off
([timers.ts](../../packages/universal/lynx/web-platform/timers.ts)). Without that, live data without a network tried again some five times a second
in place of once in 30 s, used a whole processor core, and Android ended the app in the background.

**Lynx sends `scroll` when nothing has moved, too.** The tree leaves those out, as a browser sends none, and an app may close a menu on each.

### Where the runtime makes elements itself

The compiled code gets its elements from `cloneTemplate`, which the native build has always replaced. Since "lean emission" the runtime
calls it itself too (`staticBranch`, `staticProgram` in `mount-slot.ts`), and got the browser's: a page with such an `if` failed with "cannot read
property 'length' of undefined". So the build now replaces the runtime's `markup` module as a whole
([native-markup.ts](../../packages/universal/lynx/tree/native-markup.ts), `pluginNativeMarkup`), for whatever uses it.

### What makes a page slow, and what kept the app slower and slower

Measured with Kasa and as much data as a real account has (23 chats, 46 people, 70 messages in a chat), in Lynx on Linux, on
22 December 2026. A phone's numbers are others. What they have in common is where the time goes.

- **Lynx's main thread runs an interpreter.** What a browser compiles and does in 20 ms can take a second here. On Android the same
  thread draws the app, so nothing answers meanwhile.
- **A listener kept a page for good.** Lynx held the listener, the listener the node, and the node the Lynx element. So each page
  visited stayed in memory with all it held. Every listener is now taken off as its element leaves the page, and put back if it returns
  ([listeners.ts](../../packages/universal/lynx/tree/listeners.ts)). On the desktop circles of objects are never freed, so there the
  gain cannot be seen in full; Android's Lynx collects them.
- **The runtime walked through the whole page.** `$track` and in-place edits look at all an object holds, and a `ref` holds a node.
  In a browser an element shows no fields of its own; a native node showed its parent, children and listeners. Now it shows none
  (`hideFields`). A short chat opened in 450 ms in place of 900.
- **A page was worked out again although nothing in it changed.** This is as it was on 22 December. Since the 24th an answer that says
  nothing new runs nothing ([sources](../compiler/sources.md)), and an answer with one other field still runs all. Opening the long chat does so three to five times: as the server's
  answer comes, as the live connection answers the same, and as the page scrolls to its end. Each takes up to a second and changes no
  element. This is the core's (`wiki/open-work.md`). The page now waits 300 ms before it asks the server anew, so the first of them
  no longer holds back the first look.
- **A page of a tab is built from nothing each time.** Kasa's list of chats has about 980 elements and takes 1.5 to 2 s here, each
  time it is returned to. Taking the same finished page out of Lynx and putting it back took 7 ms. A phone's own apps keep the pages of
  their tabs. Auwla ends a page as it is left, so keeping it needs the core (`wiki/open-work.md`).

**The number of our own calls is what a page costs.** Opening a chat of 120 messages (8,600 nodes) took 8.2 s on a slow laptop and 7.2 million
calls, on 24 December 2026. It now takes 5.0 s and 2.1 million. The count is the same at each run where the time is not, so count first. What had
been called for nothing:

- each edit looked at every shared root ([handlers](../compiler/handlers.md));
- rewritten class fields and getters between modules ("Newer syntax" and "Calls between modules", above);
- each element put anywhere asked all it holds for pictures and for layouts that wait. Now a mark says whether there is one
  (`holdsImages`, `isPaused`);
- each change of a class asked every attribute rule of the CSS, and worked out the color for drawings that were not there;
- each mark on `<html>`, as the router puts there while a page loads, made every drawing of the page anew. Now nothing is asked again unless a
  style selects by that mark (`classesNow`), and a drawing whose text is the same stays as it is ([shown-drawing.ts](../../packages/universal/elements/svg/shown-drawing.ts)).

A node is made with only what differs from node to node: the rest is on the prototype (`NativeNode.startAlike`), and a map of
attributes or listeners comes with its first entry. That is 8 µs in place of 18, and reading it costs the same.

**A row that comes into view has 16 ms, and a call costs 4 to 6 µs**, on the desktop (i7-10510U). So a row has room for about 2,500 calls. One of
Kasa's test chat (120 messages) took 25,600 as the chat opened and 15,800 while it was scrolled. On 30 December 2026 it is 11,000 and 6,000:

- **Rows are nearly the same, so what the page knows of one counts for the others.** All that stand alike as far as the app's rules go share a
  `StyleContext` ([style-notes.ts](../../packages/universal/lynx/styles/style-notes.ts)), which keeps each answer once it was worked out. A new
  thing to ask of the CSS belongs there, or it is worked out for each element of each row.
- **A new element is worked out once.** It stays *bare* (`NativeNode.bare`, [native-tree.ts](../../packages/universal/lynx/tree/native-tree.ts))
  while it is put together, and Lynx is told nothing of it. What it is shows only where it stands: which rules are for it, and whether it is
  words or a box. All of it is worked out as that is laid out, from the outside in. Whatever writes to a node has to do so for a bare one too,
  by only noting it. `tests/lynx/dressing.test.ts` compares both.
- **A check that waits for nothing makes 11 calls**, and made 23 ([sources](../compiler/sources.md)). A row went through about a hundred. Most
  are gone since the compiler proves which values can wait, across files and into the pages that load with their route. When a row gets
  slower after an edit of the app or of the compiler, look for `whenSourceInputs` in its compiled code first.

Count the calls first, as above. What the count leaves out: making closures, freeing memory (a single stop of 135 ms was seen), and Lynx's own time.

**Of a long `for`, only the rows near the reader are made** ([long-lists.md](long-lists.md)). What follows is for the rest: children that are all
made, as those written one by one or a list whose rows some code has asked for.

**The first look at a box with many children** ([first-look.ts](../../packages/universal/lynx/layout/first-look.ts)) has about 60 texts, and the rest follows in one
go 32 ms later. Kasa's list of people showed after 0.95 s in place of 1.75, and its emoji panel after 0.75 s in place of 1.4. The whole takes
as long as before or a little longer. Many small steps were tried and were worse: Lynx lays out the whole page again for each. A list
whose scrolling the app listens to gets all its rows at once, as a chat opens at its end.

**On the desktop, each element of the page costs 2.4 µs at each move of the mouse, and three times that at each turn of the wheel**, wherever it
is: Lynx looks through all of them for the one under the mouse, before it draws the next frame. This is C++ on the page's own thread, so a
timer around our functions shows nothing, and a page that freezes while none of our code runs is likely to be this. A long box has the
children that are out of sight passed over ([long-lists.md](long-lists.md#what-is-out-of-sight-is-not-searched-for-the-mouse)).

**A touch made while the page is still busy with the one before is left out** (`MainActivity.dispatchTouchEvent`). Android keeps them and gives them all
afterwards, so an emoji button pressed three times opened, closed and opened its panel, with a stop of seconds each time. In a report of
22 December 2026 the screen stood still for 18 s this way.

**A turned phone or a resized window** needs its `@media` styles worked out again. Lynx marks the elements for that by itself
(`RefreshStyle`), and each is given the classes it has once more, outside Lynx's own layout (`restyle` in `page.ts`), so that what Auwla
works out from them follows. That happens only as the page passes a size that a `@media` names, or turns (`stylesDiffer`). The classes must
not come off in between: every animation then began again, and for a frame nothing had a style.

**Laying out text is most of Lynx's own part** in this measurement: 150 ms for a list without its texts, and 1,050 ms with them. The
app's classes made no difference. This may well be the test machine's fonts.

### Two things that Lynx's engine does unlike a browser's

Both were found with a three.js app on a phone, on 31 December 2026. It opened its 3D view again at each picture, and each page that the person
left stayed in memory until the phone ended other apps. Both are put right for every app, before any other module runs
([first.ts](../../packages/universal/lynx/web-platform/first.ts)).

**Promise jobs can run in the middle of a function.** When a page asks an element something (`__InvokeUIMethod`: its size, or a question about
its WebGL), Lynx answers with a callback right there. As that callback ends, Lynx runs *all* waiting promise jobs, though the function that
asked has yet to go on. Auwla takes a microtask for the end of the turn and clears up in it. So `queueMicrotask` waits while the page is asking
([microtasks.ts](../../packages/universal/lynx/web-platform/microtasks.ts)). A new page is drawn after the last of them, with what its
effects did (`afterMicrotasks`). `__InvokeUIMethod` itself is replaced for that
([builtins.ts](../../packages/universal/lynx/web-platform/builtins.ts)). An app's own `.then` still runs where Lynx runs it.

**An entry of a `WeakMap` is never freed when its value leads back to its key.** PrimJS counts who holds an object, and takes the map for one who
holds the value:

```js
const cleanups = new WeakMap();
cleanups.set(element, () => element.remove());   // `element` and all it holds stay for good
```

Many packages have such maps, and so has Auwla's runtime. So a `WeakMap` that is made before the app is on the page is our own
([weak-map.ts](../../packages/universal/lynx/web-platform/weak-map.ts)): the key itself holds the value, in a private field, and a circle of plain
objects is freed. One made later is the engine's, since it may go before its keys do. What the runtime and `@auwla/data` make later for the whole
page they make through `makeStore` (`runtime/src/kernel.ts`), so that it counts as made before. Use that for a new map of theirs. A `WeakSet`, and a map
with plain values, are no trouble.

To see whether pages are freed, put a `WeakRef` on what each page opens, change pages some times, and count those that are still there. A few
of the last ones always are.

## Styles

Components have ordinary `<style>` blocks. Lynx
CSS has class, id, type and combinator selectors, but no attribute selectors and no `:where`
([Lynx selectors](https://lynxjs.org/api/css/selectors)). So on Lynx:

- each scope attribute `data-aw-s-<hash>` becomes the class `aw-s-<hash>`, and the build rewrites
  each scoped selector `:where([data-aw-s-<hash>])` to `.aw-s-<hash>`;
- `:disabled` and `[aria-disabled="true"]` become `.aw-disabled`, the class a disabled element gets;
- `[aria-current="page"]` (the router's mark on the current page's link) becomes `.aw-current`,
  the class such a link gets;
- `:focus` and `:focus-visible` become `.aw-focus`, and `:focus-within` becomes `.aw-focus-within`. The native tree gives them as Lynx
  tells of a field's focus (`showFocus`);
- `body` and `html` become `page`, Lynx's root element;
- `#main` becomes the class `.aw-id-<n>` (`idsAsClasses`), which the page gives to the element with that `id` as it does for an attribute some
  style selects by. It is written twelve times over, so that it wins over any classes, as an `id` does. Lynx knows ids, but the page's own notes on
  the CSS did not: `#menu.open { display: flex }` counted for every `.open`;
- `input:checked + .chip` and `.a ~ .b` become a class on what comes after, `.aw-next-<n>.chip` (`siblingsAsClasses`). The page gives it by
  the element's own classes (`classesForThoseAfter`), as they change and as the children do (`Flow.markPlaces`). Lynx has both selectors, but
  as an element's classes change it looks again only at that element and what is in it: a chosen size was not filled. It also goes by its own
  elements, where a line of words and boxes has a box around it that the app never wrote. A selector that asks for more than classes before
  the `+`, such as `.a:hover + .b`, is left to Lynx.

`::placeholder` needs no rewriting: Lynx's engine matches it for an `input` that has a placeholder.
Its default color on Android is a dark, mostly see-through grey, so `initial-values.css` gives it
the browsers' grey. The Android theme (`themes.xml`) makes the cursor and selection grey in place
of Android's teal, and `caret-color` sets the cursor's color from CSS.

Two Lynx options, both off by default, give the CSS a browser's behavior. The build sets them on
each bundle's template plugin (`native-build.ts`, `TEMPLATE_CSS_OPTIONS`), because the vanilla
Lynx plugin has no option for them:

- `enableCSSInheritance`, with `customCSSInheritanceList` naming the properties CSS itself
  inherits: text inherits `font-family`, `color`, `font-size` and the others, so a font set on the
  page reaches every label. Lynx's default list also inherits `text-decoration`, which a browser
  never does.
- `enableCSSInvalidation`: a class change restyles the descendants a rule selects through it, so
  finishing a task strikes its title at once (`.row.done .title`).

The build also sets `targetSdkVersion` to 3.9, where Lynx's own plugin says 3.2. With a lower one Lynx keeps old
mistakes for old pages: a text in something with `display: none` was still drawn on Android, at the top left corner, and `!important`
was left out with its whole declaration. A higher one changes how `flex: 1` is read:
[The version a page is made for](style-engines.md#the-version-a-page-is-made-for).

**Lynx has two style engines, and we use the older one.** Do not turn on `enableNewStylingPipeline`: on a phone it breaks movements that are
under way. The older one keeps a stale copy of the colors and fonts that an element inherits, which
[inherited.ts](../../packages/universal/lynx/styles/inherited.ts) has it make anew. [Lynx's two style engines](style-engines.md) has what broke
with each, and every step to go through before switching, or before a new version of Lynx.

**Tiles of a broken size, on Android.** Lynx rounds the size of a background's tile to whole pixels and steps by that, so the 32nd line of a grid with
`background-size: calc(100% / 32)` was ten pixels off. [TiledDrawable.java](../../packages/universal/elements/tiles/android/TiledDrawable.java) steps by
the real size and rounds only where each tile begins and ends. An app gets it when its styles lay tiles (`laysTiles`), in place of Lynx's own `view`.

`display: block` becomes `display: linear`. Lynx has a `block`, but its children are only as wide as what is in
them; its `linear` lays out as a browser's block does.

`margin: 0 auto` in a `linear` box is wrong in Lynx: it forgets the padding of the box around it, so the element stands that
much too far to the right. With 12 px of padding, Kasa's message bar ended 12 px outside its place. The build notes such margins
(`StyleHint.across`), and [flow.ts](../../packages/universal/lynx/layout/flow.ts) says it with `align-self` where the parent is no flexbox.

Such a box then has to be told how wide it is, and `100%` is too much for one with padding beside its width:
`.page { max-width: 1100px; margin: 0 auto; padding: 0 20px }` ran 20 px over both edges of a phone's screen. So the build notes
the padding and the edges too ([css-sides.ts](../../packages/universal/src/css/css-sides.ts)), and the page takes them off (`besideWidth`).
An app with `* { box-sizing: border-box }` needs none of that, and gets no such notes. A `<button>` and a `<table>` in the middle are
as wide as what is in them, as in a browser.

**Gradients.** Lynx draws less of them than a browser, and what it cannot draw it leaves out, with all other pictures of the box:

- a length or a sum among the stops, and `repeating-…-gradient()`: nothing is drawn
- two places for one color, `red 0% 25%`, and a place between two colors, `red, 20%, blue`: nothing is drawn. Lightning CSS,
  which takes the nested rules apart, writes the first by itself, for `red 0%, red 25%`
- a conic one whose last color stands before the end: the rest of the circle is empty
- a stop before the start and one behind the end, `red -20%, blue 120%`: nothing is drawn. One of the two alone is fine
- the first 64 stops only, and on a radial one none behind 100%
- the middle in pixels, `at 40px 20px`: Android takes them for pixels of the screen

[gradients.ts](../../packages/universal/src/shared/gradients.ts) writes any gradient with what Lynx does draw, for a picture of a known size:
stops in percent, one place for each, what repeats written out, one of many stops as several over each other. For a place between two colors
it writes seven mixed ones ([colors.ts](../../packages/universal/src/shared/colors.ts)). Where stops lie outside at both ends, it writes the colors that
the two edges have. Stripes in pixels need no size: they become one small
picture that is set side by side. The build does it where it knows the size
([css-gradients.ts](../../packages/universal/src/css/css-gradients.ts)). For the rest the rule takes its pictures from a variable,
`background-image: var(--aw-image-0, none)`, and the page writes that once the box is laid out
([styles/gradients.ts](../../packages/universal/lynx/styles/gradients.ts)). So it does for a gradient in an element's own `style`, for one in a
variable, and for `<body>`.

A `mask` has the same limits: Lynx leaves it out, and shows the whole element. So both go through the same steps. A mask is read as a
background without a color (`picturesOf`), and what only a mask says, `content-box` and `exclude`, stands beside it as
`mask-clip`, `mask-origin` and `mask-composite`. A small mask without a place gets `0% 0%`, as Lynx would put it in the middle.

On Android Lynx draws a mask only for its plain `<view>`, and takes `mask-image: none` for a mask with nothing in it, which leaves
nothing of the element. So each element of ours gives Lynx a mask of its own as it is made, `setLynxMask(…)` with
[Mask.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/Mask.java), and every mask style then goes there. That is why
[BoxBehaviors.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/BoxBehaviors.java) registers `<view>` and `<scroll-view>`
again. **A new Android element needs that line too**: `Mask.inView` where its class extends Lynx's `UIView`, which draws the mask itself, and
`Mask.over` for any other. With the wrong one a fade is there twice, or not at all. Android has no `mask-composite` either, so the build says it
behind the boxes of `mask-clip` ([mask-joins.ts](../../packages/universal/src/shared/mask-joins.ts)).

The box in a `<scroll-view>` has the element's classes too, and must not take its looks a second time: a fade over the whole length of
a list, or a blur twice. What it leaves to the scroll view is in `SCROLLED` ([flow.ts](../../packages/universal/lynx/layout/flow.ts)).

The padding is that box's, so that it scrolls and `top: 0` in there is the corner. The scroll view has none. But where boxes count
their padding outside of their size, `height: 60px; padding: 8px` has to be 76 px tall, and the scroll view has the size. There it gets
the padding too, and the box in it a margin of as much below zero, to lie over that
([scroller-pads.ts](../../packages/universal/lynx/layout/scroller-pads.ts)). The build notes the four sides for it (`needsSides`,
[css-sides.ts](../../packages/universal/src/css/css-sides.ts)). An app with `* { box-sizing: border-box }` gets none of that. Not covered:
a padding in percent, and a list with `onRefresh`, are as tall as their height alone.

**Moves.** `translate`, `rotate` and `scale` are unknown to it, and all go into the one `transform`, in the order of a browser. A `transform`
takes the place of the whole one before, where a browser keeps the four apart. So each rule says all that its element has: from the other
rules for it, in a rule for the elements that two may meet on (`.tilted.big`), and in the steps of an animation
([css-moves.ts](../../packages/universal/src/css/css-moves.ts)). The page does the same for an element's `style` and for `animate()`
([own-moves.ts](../../packages/universal/lynx/styles/own-moves.ts)). An app without the three gets no rule more.

An element's own `rotate` has to stay while `.card:active { scale: 0.95 }` presses it, and only Lynx knows that it is pressed. So where an
app's code sets any of the four, the rules ask for each in a variable that the page can set:
`transform: var(--aw-rotate-2, rotate(3deg)) var(--aw-scale-2, scale(0.95))`. The number is that of the rules that count for the same element,
or what is in the card would turn by it too.

**Sums.** Lynx works out a `calc()` with a variable for a length alone. In an `opacity`, a turn, a time or a color it drops the whole
declaration. The build works out what never changes, and gives each of the others a name: `opacity: var(--aw-sum-0, 0.4)`
([css-sums.ts](../../packages/universal/src/css/css-sums.ts)). The page sets it for each element, and again as a variable around it changes
([live-styles.ts](../../packages/universal/lynx/styles/live-styles.ts)). It also works out those in an element's own `style`. A variable in a
variable is that of the place where the outer one is set, as in a browser (`valueAt`,
[style-notes.ts](../../packages/universal/lynx/styles/style-notes.ts)).

**A box that fades, on Android.** Android fades a view by drawing it into a layer first, as large as the view. All that sticks out of a box with
an `opacity` was cut off at it: the shadow of a card in it, a child that a margin or a `transform` puts further out. So a box has a view of
the host's own ([BoxView.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/BoxView.java)), which says that it fades itself
(`View.onSetAlpha`) and takes a layer for all it holds. It asks for its opacity (`getAlpha`) each time it is drawn, and does not go by
what `onSetAlpha` is told: Android says 255 there of every such view without a `transform`, just after it has drawn it. A box with
`opacity: 0` that kept that showed at the next change in it. Ride's bars stood over its first page after a ride. Around a shadow, whose size Lynx keeps to itself, that is all of the window that shows.

**Two `@keyframes` with one name.** A browser takes the last, Lynx the first. Two parts of an app may each have a `rise` in a `<style global>`,
so the build leaves only the last one in ([css-steps.ts](../../packages/universal/src/css/css-steps.ts), `withLastSteps`). Which one is last goes
by the order in which the modules are imported, with a route's pages after the app itself, as in a browser (`stylesOf`,
[native-build.ts](../../packages/universal/src/build/native-build.ts)).

**Animations.** `var()` works in the steps of `@keyframes`, but not at the very start and end: there Lynx takes the text `var(…)` itself, which
says nothing. The element stops a little before its end, and does not wait at its start during a delay. So a step with a variable is written
twice, 0.01% apart, and an easing keeps the outer one from being reached ([css-steps.ts](../../packages/universal/src/css/css-steps.ts)).

While an animation moves an element, its `transform` is that of the steps alone. They ask for what is beside them in variables, which the rules
of the element set: `--aw-beside-rotate-0: rotate(3deg)`. A rule with an `animation-name` of its own would start the animation again whenever
its class comes or goes. An element with a `transform` of its own tells it in `--aw-transform-0` (`plays`,
[css-notes.ts](../../packages/universal/src/css/css-notes.ts)).

**Easings.** Three things differ, and [css-easings.ts](../../packages/universal/src/css/css-easings.ts) and
[easings.ts](../../packages/universal/src/shared/easings.ts) make them the same as in a browser:

- `ease`, and no easing at all, run as `linear`. They are written as `cubic-bezier(0.25, 0.1, 0.25, 1)`.
- An animation's easing counts from each step to the next. Android takes it once, for all steps together. So the steps say it, and the
  animation is `linear`.
- The easing of `animate()` is for all frames together. The desktop takes it from each to the next. So the page cuts the curve at the frames
  ([whole-easing.ts](../../packages/universal/lynx/tree/whole-easing.ts)).

Android draws a plain element as a part of the one around it, and then `animate()` does not move it. So it sets `flatten` to `false` for frames
with a `transform` ([animate.ts](../../packages/universal/lynx/tree/animate.ts)).

Lynx mixes two colors so that what is between them is lighter than in a browser. `-x-animation-color-interpolation: linearRGB` helps on Android
alone, and makes a color that comes from `transparent` too dark. So it is not used.

What the page does of all this is in two files that only the apps that need them get (`leavesStyles`,
[native-build.ts](../../packages/universal/src/build/native-build.ts)). What Lynx takes of a variable is little:

- as a whole function, `var(--a, scale(1))`, but not in one that stands for another variable, `var(--a, rotate(var(--b)))`
- in an element's own `style` not in a `transform` or a `calc()`, and in the frames of `animate()` nowhere
- one that is taken away from a `style` keeps its last value, so the page says what counts without it

Lightning CSS, which takes the nested rules apart, makes one `transform` of a rule's `rotate` and `transform` by itself, and wrongly:
one of the two is lost, or they come in the other order. `flatCss` hides the three from it.

**A blur is of what lies under it at that moment.** Lynx's `blur-view` keeps the place it was last laid out at, and a sticky header moves without a
layout: it blurred a part of the page that was no longer there. `android-capture-target` names the page itself, which is asked anew each time
([blur.ts](../../packages/universal/elements/blur/blur.ts)). It costs some frames while the page scrolls, for an app that asks for a blur.

The desktop's Lynx writes in a `<textarea>` from its corner, whatever its padding, so there a box around it has the padding, the edge and the
size ([text-frame.ts](../../packages/universal/elements/form/text-frame.ts)). Behind the field in it lies a copy of its text that nobody sees, and that
gives the box its height where it has none: so a field with `rows="1"` or `height: auto` grows as a person types, up to its `max-height`.
The desktop also passes over `outline: none`, which becomes an outline of no width.

**Its round edges are smooth only where it draws the shape itself, with four equal corners.** It draws with Skity, which smooths a
rounded box by its shape only if the four radii are the same to the last bit. Any other shape it draws as a path, and paths have hard
edges: `msaa-samples` does nothing on Windows, and the engine never turns on Skity's smoothing of paths. So what is cut to a shape has
steps (`overflow: hidden` with a `border-radius`, and `clip-path`), and so has a box, an edge or a picture whose corners differ, such as a
chat bubble with one small corner. A picture with its own equal `border-radius` is smooth. Lynxtron 0.0.35 is the same. It was not seen on
Android.

A pill with an edge had steps too: `border-radius: 999px; border: 1px solid`. A radius that the box has no room for is made to fit by
the engine, and with an edge around it the four came out some millionths apart, at some heights and not at others. No large number is
safe. A radius that fits is left as it is, so on the desktop the page gives such a box the radius that fits its size, a little under
half of its shorter side (`lynx/layout/round-corners.ts`). The build notes which rules ask for that (`corners` and `edge`,
`shared/round-corners.ts`), so an app without them does no work for it. A mask in the shape of the corners was tried for the other shapes: it is
drawn in low resolution, and cuts shadows off.

A box with a shadow had steps as well, the most visible ones on a light card. The engine draws the background, then the shadows with the
shape of the box cut out of them, and that cut (`ClipPath` in `box_shadow_painter.cc`) is hard. So the desktop's bundle has one more shadow on
top, `0 0 0 0.3px` in the color of the box: its smooth edge covers the steps ([css-shadows.ts](../../packages/universal/src/css/css-shadows.ts)).
Where the color differs by a state, a class or the dark look, each rule with a background sets it in `--aw-fill`. A box whose background
one can see through gets none, and neither does one with its shadow or its color in its own `style`.

**It does not blur what is behind.** It takes a `<blur-view>` and draws it as a plain box, so a `backdrop-filter` shows only its own color
there. Nothing in the engine calls its layer for that (`BackdropFilterLayer`).

It breaks a line after an "@", where a browser keeps `@name` whole. A word joiner (U+2060) does not stop it.

`grid-area: 1 / 2`, which a build makes of `grid-row` and `grid-column` to save room, is taken apart again.

What the Stores app needed, each for every app:

| On the web | In Lynx | Here |
| --- | --- | --- |
| A grid's row is as tall as what is in it | Its height is worked out before the column's width is known: a picture counts with its own size, an `aspect-ratio` not at all | One column is said as a stack (`stackSingleColumns`). In a grid, a box with a ratio gets its height in pixels once it is laid out (`NativeNode.keepRatio`) |
| A grid of one column with a height, whose rows share it | It measures what is in it once without a width, and a box with `max-width: 78%` in a flexbox keeps what that came to: a chat's message was as wide as its words, with a gap above it | A column of flexbox too. The build notes what each row takes ([css-rows.ts](../../packages/universal/src/css/css-rows.ts)), and the page gives each child a class for its row (`row-shares.ts`): see below |
| A grid without columns | Its rows are too low for a text of two lines, which is drawn over what is below | A column of flexbox (`stackPlainGrids`), but for one whose children lie over each other, and `grid-auto-flow: column`. `justify-items` is its `align-items`, and `justify-self` a class that the page gives (`acrossStack`, `flow.ts`) |
| `grid-template-areas`, `[name]` in columns, `grid-template`, `grid` | Passed over, and a variable in a grid's lines too | Numbers, which the build works out, for each `@media` that has other areas ([css-areas.ts](../../packages/universal/src/css/css-areas.ts)) |
| `repeat(auto-fill, minmax(84px, 1fr))` | None | The page counts the columns (`fillColumns` in `measured.ts`) |
| `text-transform` | None | The page changes the words it gives Lynx (`lettersAsShown`), and again as a class or an attribute further out changes them. Where the value is a variable, it looks for the nearest rule that sets it (`valueAt`, `style-notes.ts`), as for the color of an icon |
| `currentColor`, and an edge or a shadow without a color | Nothing is drawn | Each rule with a `color` sets `--aw-color` too, and these take it, in an app that has one of them ([css-companions.ts](../../packages/universal/src/css/css-companions.ts)) |
| `font-weight: var(--heavy)` | The font's weights are chosen by a number that the build writes, and there is none | Where the variable is set, so is one with the number (there too). Letters without a weight get 400, as a font may begin at a lighter one |
| `input::-webkit-search-cancel-button { display: none }` | None | It says nothing of the field itself (`isForPart`) |
| `clamp(2rem, 5vw, 4rem)` | None | Two `@media` rules (`growWithWindow`) |
| `:is(a, b)` | None | A selector for each (`writeOutChoices`) |
| `margin: 0 -20px` | The packager saves the space, and `0-20px` is read as something else | Side by side (`marginsBySide`) |
| `transition: color` | The words in the box keep the color from before | Left out, and `all` is written out without it (`withoutColor`) |
| A fixed element in a fixed one lies over it | They are side by side, by their `z-index` alone | The inner one gets at least the outer one's (`keepOver` in `fixed.ts`) |
| A text field is as tall as its text and padding | It needs a height | Worked out from the padding (`Field.style` in `fields.ts`) |
| A text field in a flexbox's row is about 180 pixels wide by itself | The desktop's asks for all the room there is, and pushes the rest of the row away | The class `aw-in-row` gives it 180 pixels to start from (`Flow.settle`). Any `width` or `flex` of the app's counts before it |
| `window` | No such name | [The global object](window.md), as in a browser |

**A grid that shares its height.** `grid-template-rows: auto minmax(0, 1fr)` becomes what each child does in a column of flexbox:

| Row | Its child |
| --- | --- |
| `auto` beside a `1fr`, or with an `align-content` | `flex: 0 0 auto`: as tall as it is |
| `auto` where no row is a `1fr`, and `1fr` | `flex: 1 0 auto`: that, and its part of the rest |
| `minmax(0, 1fr)`, or either of those with a child that scrolls or has `min-height: 0` | `flex: 1 1 auto; min-height: 0` |
| `56px`, `calc(…)` | `flex: 0 0 56px`, in a class that the build writes |

`grid-row: 2` is an `order`, and `align-self` in a taller row is an `auto` margin. The page works this out anew as a child is
hidden or put in. The rows may come with another class than the grid (`class="panel bars"`): `joinLooseTracks` passes them on, and
makes the element a grid again where that class asks for columns. What flexbox can't do in the same way stays a grid: things over
one another or in several rows, two rows with an `fr`, and rows in a variable. The smoke check of the HTML fixture has thirteen such
grids, each with the boxes Chromium gives it.

A grid with **several columns** still has the fault: a flexbox in it, with a `max-width` in percent on what it holds, gets a gap
above that. In such a place, a `max-width` in pixels or `em` is right.

Lynx draws elements in the order they come. A browser draws what has a `position` over what has none, so an "@" laid over the
start of a field may come before it. `inDrawingOrder` in `flow.ts` puts it after. A browser lifts what has a `transform`, a `filter` or an
`opacity` below 1 in the same way, such as the knob of a slider beside the icon laid over its track, so a box laid out of the line stays before
those (`isDrawnOver` in `apart.ts`). An element whose own `style` has said one of them once counts so from then on, as a knob that comes back
to rest would change the order each time.

When a rule stops matching, a browser falls back to the property's initial value; Lynx keeps the
value the rule gave until another rule sets it. A reopened task kept its strike, since nothing but
`.row.done .title` sets `text-decoration`. The page loads
[initial-values.css](../../packages/universal/lynx/styles/initial-values.css) first: it gives
every element the initial `text-decoration`, `opacity` and `background-color`.
A type selector weighs less than any class, so authored rules always win over it.

Lynx knows fonts by name, so a font list names the system fonts before the generic names a
browser understands: `"Segoe UI", "Helvetica Neue", system-ui, sans-serif`. On Android it knows none at all, `serif` and `monospace` neither, and
showed one font for everything. [AppFonts.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/AppFonts.java) gives it the phone's own.

An element's Lynx classes are its scope classes, its authored `class`, then `aw-disabled` while
it is disabled. The scope class is written once, where `:where` counts for
none, so a scoped rule weighs slightly more on Lynx than in a browser (`css-weights.ts`). Between two scoped rules,
order and weight stay as written.

### Styles that count over all

Lynx knows `!important` in a rule and in an element's own style. But some styles never reach it as the app wrote them. The page reads those
itself, or says something of its own in the element's style, and there it has to know which one counts:

- **What the build notes** (`css-hints.ts`). A rule may say one thing with `!important` and another without, so it gives a note for each,
  and the first kind has `important` on it. `hintsOf` ([style-notes.ts](../../packages/universal/lynx/styles/style-notes.ts)) puts them in
  the order of a browser: rules, the element's own `style`, rules with `!important`. `importantHintsOf` has the last alone.
- **What the page writes for itself**: that a resting page is hidden, that a scroller's outer box has no padding, where a sticky box
  stands. An app's `!important` must not win there, so it goes through `overAll`
  ([over-all.ts](../../packages/universal/lynx/styles/over-all.ts)), which marks each declaration. **Anything new that has to hold whatever
  the app says goes through it too.** What the app may change does not.
- **An element's `style`** keeps the mark with each value (`setProperty(name, value, 'important')`, `getPropertyPriority`).

Lynx has one fault here. An own style with `!important` that is replaced by an empty one stays on the element. By anything at all it goes,
so `showOwnStyle` ([show-style.ts](../../packages/universal/lynx/styles/show-style.ts)) then writes a variable that nobody reads,
`--aw-none: 0`. Set the style of an app's own element there, and not with `__SetInlineStyles`.

One difference to a browser is left: an animation plays over `!important`, where a browser keeps the marked value.

### Fonts

[google-fonts.ts](../../packages/universal/src/build/google-fonts.ts) reads the Google Fonts addresses in `index.html` and the CSS, and gets one
TrueType file for each family, as Lynx takes no more. For a family with more weights than the regular one, that is the variable font from
`github.com/google/fonts`; Google Fonts itself sends a file for each weight to whoever is no browser. `lynx-css.ts` then writes
`font-variation-settings: "wght" 500` beside `font-weight: 500`, and the property is among those that are inherited
(`customCSSInheritanceList`).

Two things about that one file, both found with Bricolage Grotesque:

- **It may begin far from where a browser has it.** That file is at its cut for posters (`opsz` 96) and extra bold by itself. Google gives
  a browser the cut for text (`opsz` 14), so the native letters stood closer together. `axesOf` reads the file's axes (`fvar`), and has
  what must be said besides the weight: `"wght" 700, "opsz" 14`. It must be in each such declaration, as one takes the place of the
  other: the app's own rules, `page` (`firstWeights`, `native-build.ts`), and HTML's bold tags (`--aw-bold`). A place that the address
  names wins. A canvas has the usual places too (`USUAL_PLACES` in `apis/letters/font-weights.js`, and `CanvasPicture.java`).
- **Android thickens letters by itself** where a text asks for bold and the font says it is not (`usWeightClass`, in `OS/2`). It did so
  on top of the real bold. So a font that has all weights is packed as one that says it is bold (`fontBytes`), and only its own bold
  is drawn. Before, a phone got the font's own beginning for bold, which was a thickened regular one for most fonts.

**Italic letters on Android** came out upright in an app with web fonts. Lynx keeps each font it has made ready by its settings, its family
and its size (`FontSettingsKey`), and not by its style, so an `<em>` got the upright one that was shown before it.
[TextBehaviors.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/TextBehaviors.java) registers Lynx's own `<text>` and inline text
with a part in the layout that gives italic letters one more setting, an axis that no font has.

**An app's own `@font-face`** ([own-fonts.ts](../../packages/universal/src/build/own-fonts.ts)) goes the same way, and the rule is taken out of the CSS.
Lynx keeps one file for a family, the first (`FontCollection::PreLoadFontOnMem`), whatever a rule says of its weight or letters. So the
build picks it: upright, nearest to 400, with the Latin letters. Real bold and italic files go along for Android alone
(`<family>_bold.ttf`), whose Lynx asks for a font by its style. A `.woff2` is unpacked
([web-font.ts](../../packages/universal/src/build/web-font.ts)), as Android reads none.

Where the fonts go is the host's (`FontPlace`, `native-build.ts`):

- **On the desktop**, files in `fonts/` beside the bundle (`beside`). The module `first-styles.css` names them with `@font-face`, and Lynxtron
  looks for an address without a host in the bundle's folder. A canvas takes its letters from the same files. Dabi's bundle is 777 KB
  so, with a font of 408 KB beside it, and was 1.3 MB with the font as text in it. It starts as fast either way.
- **In Lynx Explorer** (`auwla phone`), inside the bundle as `data:` addresses (`inside`), as it is given nothing else.
- **On Android**, files in the app's assets (`apart`), which `AppFonts.java` gives to Lynx by their names. In the bundle they made the app
  stand still for seconds: Lynx knows such a font by its address, here the whole font as text, and compares it for each piece of
  text it draws.

`lynx-css.ts` puts three more things in Lynx's words:

- `font`, which Lynx does not have, as `font-style`, `font-weight`, `font-size`, `line-height` and `font-family`.
- `font-family: inherit` is never left as it is, for Lynx looks for a font of that name ([below](#words-that-any-property-takes-and-questions)).
- Of a list that begins with a font the app brings, only that one stays, in variables too. The desktop's text field takes a whole list for
  the name of one font (`EditableView::SetFontFamily`). Letters the font does not have still come from the system's.

### Sizes, and values Lynx does not have

A `rem` is 16 pixels, as `initial-values.css` sets on the page; Lynx's own is 14. `display: inline`, `max-width: none` and
`aspect-ratio: auto` mean nothing to Lynx, and what a rule for smaller windows said stayed. They are written as `linear`, a very large size
and `-1`. The desktop's Lynx does not know the window's size before the first layout, so the host sends it (`StartData.size`): the page was
built for a window of no width first, and then again.

### Words that any property takes, and questions

`plainCss` (`src/css/lynx-css.ts`) comes before all other steps. It is given all of the app's styles at once:

- **`inherit`, `initial`, `unset`, `revert`** (`css-keywords.ts`). Lynx passes over them, for every property. `initial` is written as the
  value it stands for. `inherit` becomes a variable, `var(--aw-its-font-weight, normal)`, which each rule that says such a property sets
  too, as variables do pass on. Only what some rule inherits has one, and none is needed for `button { font: inherit }`, as a text takes its
  letters from around it anyway. If one rule gives an element a value and another says `inherit`, the variable has the first one's value.
- **`@supports`** (`css-supports.ts`) is answered by the build. Lynx is asked about what the app wrote, and said no to much of what the
  build puts in other words.
- **Prefixes** (`css-names.ts`): `-webkit-mask-image` is `mask-image`, and `isolation: isolate` a `z-index` of 0.

**Lynx leaves out a whole rule for one selector that it does not know**, and Lightning CSS joins rules that say the same:
`.lead::first-letter, .title { color: red }`. So such selectors are taken out of their rule (`dropLostSelectors`).

### CSS files

`style-files.ts` reads the CSS files that modules import, a package's too, and gives each to the same steps as a component's
`<style>`. What one file takes with `@import` is a piece of its own, so each line keeps its number. A package's go to `package-styles/`,
as the bundler would look for packages themselves in a folder `node_modules`.

### Say which styles will not show

`unseen-styles.ts` names the file and the line, and `css-unseen.ts` decides. **It is not a list of what Lynx lacks.** It gives each style to
the same steps as the build, and looks at what comes out: a property that Lynx draws (`src/shared/style-names.ts`), or a note for the page. So
a style that the build learns to say is no longer named, with nothing to change there.

Two short lists are needed besides: what has no look at all (`SAYS_NOTHING`), and the values that Lynx takes and does not show
(`NOT_AS_WRITTEN`). Keep the second in step with [What does not work yet](limits.md#tags-styles-and-motion), and read
`style-names.ts` anew with each version of Lynx.

### Elements made by a call

The native parts an app needs, such as `svg`, are found in its compiled code (`usedNativeElements`). An element whose attributes come from
props is not in a template there but in a call, `createSourceComponentValue("svg", …)`, so those calls are read as well (`madeByCall` in
[native-build.ts](../../packages/universal/src/build/native-build.ts)). A part that is missed is worse than one icon less: Android stops at the
unknown tag and leaves out the rest of what it was building, such as the text field beside the icon.

## One copy of the app per bundle

Lynx builds each entry twice, once for each thread, and puts both builds in the bundle. Only the
main thread runs the app; the background thread forwards messages to the host and makes the
network requests ([network](#network)). The page's entry the build writes names the app only
inside the main thread's branch; for the todo app it is:

```ts
import { renderPage, runBackground } from '<the package>/lynx/page.ts';
import { App } from '<the project>/App.auwla';

if (__MAIN_THREAD__) {
  renderPage({ name: 'todo', App, checks: {} });
}

if (__BACKGROUND__) {
  runBackground('todo');
}
```

The Lynx plugin replaces the two flags with `true` or `false` in each build. The package's
`package.json`, and the work folder's, declare their modules free of side effects apart from CSS
(`"sideEffects": ["*.css", ...]`), so the background build leaves out the app, the native tree,
Auwla's runtime and the main thread's web platform instead of keeping modules it never runs. The
one module listed beside the CSS, `web-platform/builtins.ts`, is imported only for its effect; it
is in the main thread's build alone.

| Bundle | Both threads holding the app | Main thread only | With the web platform |
| --- | --- | --- | --- |
| Counter | 130.5 kB | 79.9 kB | 128.8 kB |
| Todo | 205.4 kB | 131.0 kB | 178.3 kB |
| Travel list | | 315.6 kB, of which the seven pictures are about 173 kB | 364.9 kB |
| Huddle | | | 372.7 kB, with the network, the router and the data layer |

The last column adds the web platform ([network](#network)). Every page carries about 51 kB of it:
the built-ins, `URL` (about 17 kB of that), `AbortController`, events, the text codecs and
`structuredClone`. An app with a server or routes, or that calls `fetch`, also carries the network, about 40 kB with the
background thread's side of it, which is why Huddle's bundle is the one that has it.

The todo figure includes saving its tasks: `localStorage` and the runtime's `$effect` code. The same
todo app built for the web is 83.2 kB of JavaScript and 2.9 kB of CSS (26.3 kB and 0.7 kB
gzipped).

A desktop app also ships its host. Lynxtron 0.0.34's Linux x64 runtime, the devtools build the
package installs, is 84 MB on disk and 32 MB compressed. Electron 45.8.2's Linux x64 release
is 275 MB on disk and a 124 MB download (158.6 MB for Windows x64). These are runtime sizes
before an installer; measured on 2026-12-21.

## Saved values

An app saves in `localStorage`, on a native page too
([local-storage.ts](../../packages/universal/lynx/saved/local-storage.ts)). An app without it has none of that in its bundle.

A Lynx page can't read a file, and a question to the host would only be answered later. So the
host reads the app's file before it loads the page and passes the saved values with the page's
startup data (`window.loadFile(bundle, { data: { storage } })`):

1. On the main thread, `renderPage` keeps those values
   ([host-storage.ts](../../packages/universal/lynx/saved/host-storage.ts)) before the app mounts,
   so the app's first `getItem` already sees them.
2. Reads come from that memory copy. Each write changes it at once and sends a `storage-change`
   message, which the background thread forwards to the host. A write that changes nothing sends
   nothing.
3. The host ([app-host.js](../../packages/universal/desktop/app-host.js)) applies the change and
   writes the whole file, first to `<app>.storage.json.tmp` and then over the old file, so a crash
   mid-write leaves the previous file whole.

A change made just before the window closes can be lost if its message hasn't reached the host.
The whole store is loaded at every start, so it suits settings and small lists.

The Android app does the same with `storage.json` in its own folder on the phone
([SavedValues.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/SavedValues.java)).
The values stay until the app is uninstalled or its data is cleared.

## Window menus

A `<head>`'s `<menu>` and `<menuitem>` become the window's menu bar
([how to write them](../../verse/running/desktop.md)). Lynx has no document head, so the runtime gives the
page's head target the menus as data (`showMenus`, `HeadMenu` in `wiki/compiler/head.md`), with
menus of the same label combined and each item's label, shortcut, disabled state and id:

1. The target ([head.ts](../../packages/universal/lynx/pages/head.ts)) sends them as a
   `window-menu` message when they change, which the background thread forwards to the host.
2. The host builds the menu bar with Lynxtron's `Menu.buildFromTemplate` and
   `Menu.setApplicationMenu`: a shortcut becomes the item's accelerator, a disabled item is
   greyed out. With no menus left, the host's own menu bar shows again.
3. A click sends the item's id to the page's main thread through the page's data
   (`window.updateMetaData`, `menuSelect`). The page runs it with `selectHeadMenuItem` inside the
   app's runtime ([mount-app.ts](../../packages/universal/lynx/mount-app.ts)), which fires
   `select` on the item and runs its `onSelect`, then flushes the element tree.

The menu bar is the application's: on Windows and Linux each window shows it, and on macOS it is
the bar at the top of the screen, whose first menu macOS names after the app.

## The window title

The app's `<head>` sets the window's title. Lynx has no document head, so the page gives the
application runtime a head target ([head.ts](../../packages/universal/lynx/pages/head.ts),
`setHeadTarget` in `wiki/compiler/head.md`). The runtime works out the winning tags as it does in
a browser, and the target sends the title through the background thread
([page.ts](../../packages/universal/lynx/page.ts)) to the host, which calls
`window.setTitle`. With no `<head>`, the window keeps its default title, `Auwla`.

## Network

Lynx runs a page's script on two threads, and the main thread, where Auwla runs, has very little
of the web platform: no `fetch`, `URL`, `AbortController`, `TextDecoder`, `structuredClone` or
`queueMicrotask`, and none of the JavaScript built-ins after about ES2020 (`Array.prototype.at`,
`Object.hasOwn`, `String.prototype.replaceAll`, `Error`'s `cause`). Probed on Lynxtron 0.0.34:

| | Main thread | Background thread |
| --- | --- | --- |
| `fetch`, `Headers`, `Request`, `Response` | none | `lynx.fetch`; unimplemented in Lynxtron ("request_func is unimplemented") |
| `URL`, `URLSearchParams`, `AbortController` | none | present |
| `TextEncoder`, `TextDecoder`, `atob`, `btoa` | none | none |
| `setTimeout` | present | `lynx.setTimeout` |
| Built-ins after ES2020 | none | some |

Auwla's router reads every path with `URL`, and its data layer is written for a browser's
`fetch`. So the page adds the web platform to the main thread as its first import, before any of the
app's modules run ([web-platform/](../../packages/universal/lynx/web-platform/index.ts)), each global
only where the thread lacks it. Every page gets:

- The JavaScript built-ins of ES2021 to ES2024 (`Array.prototype.at`, `findLast`, `toSorted`,
  `toSpliced`, `with` and their typed array forms, `Object.hasOwn`, `Object.groupBy`,
  `Map.groupBy`, `String.prototype.replaceAll`, `isWellFormed`, `toWellFormed`,
  `Promise.withResolvers`, and `Error`'s `cause`)
  ([language.ts](../../packages/universal/lynx/web-platform/language.ts)). ES2025's additions
  (iterator helpers, the new `Set` methods) are not there.
- `URL` and `URLSearchParams` ([url.ts](../../packages/universal/lynx/web-platform/url.ts)),
  `DOMException`, `atob` and `btoa`.
- `AbortController`, `AbortSignal` (`any`, `timeout`), `Event` and `EventTarget`;
  `TextEncoder` and `TextDecoder` for UTF-8; `structuredClone`; `queueMicrotask`.
- `location`: the app's server ([location.ts](../../packages/universal/lynx/window/location.ts)).

A page that talks to a server, or has routes (the router makes a `Request` for each page it
prepares), also gets the network
([network.ts](../../packages/universal/lynx/web-platform/network.ts)):

- `fetch` with `Request`, `Response` and `Headers`; `ReadableStream` (the default kind, with its
  reader, `tee` and async iteration); `Blob`, `File` and `FormData` with multipart bodies.
- `WebSocket`, with `MessageEvent` and `CloseEvent`
  ([websocket.ts](../../packages/universal/lynx/web-platform/websocket.ts)), its sockets on
  the background thread's network ([sockets](#sockets)).

Its entry asks for both halves of the network, so an app without a server bundles neither:

```ts
if (__MAIN_THREAD__) {
  renderPage({ name: 'huddle', App, checks, router: startRouter, network: pageNetwork });
}
if (__BACKGROUND__) {
  runBackground('huddle', { network: serveNetwork });
}
```

In a page without it, `fetch` and `WebSocket` fail with a message naming what to pass; an app
with routes and no network stops with a message too.

Each part is written from its standard (the URL Standard, ECMAScript, Web IDL, Fetch, Streams,
Encoding, WebSockets), with the parts a native page has no use for left out and named in its file
(byte streams, `pipeTo`, `new FormData(form)`). `URL` maps a domain written
in Unicode with a small part of Unicode's IDNA mapping (UTS #46), whose full tables would be larger
than the whole `URL`: full-width letters, Unicode's dots, ignored and disallowed characters. Of the
URL Standard's own 987 parsing cases (the web platform tests'), it answers 986 as a browser does;
the one left needs mathematical letters (`𝐋𝐨𝐂𝐀𝐋𝐇𝐨𝐬𝐭`) mapped to plain ones.

### Where requests go

```text
main thread                     background thread               network
fetch() ── network-request ──▶ serveNetwork() ──▶ desktop host: Node's fetch (host-network.js)
        ◀─ network-response ──                  or the Android app: OkHttp (PageNetwork.java)
                                                or Lynx's lynx.fetch in Lynx Explorer
```

The main thread's `fetch` sends each request to the background thread as a message
([messages.ts](../../packages/universal/lynx/network/messages.ts)), which passes it to the
host's network ([background.ts](../../packages/universal/lynx/network/background.ts)):

- The desktop host makes requests with Node's `fetch`, over Lynxtron's bridge
  ([host-network.js](../../packages/universal/desktop/host-network.js)). It says so in the page's
  start data (`network: 'host'`). Each window serves its own page's requests.
- The Android app makes them with OkHttp, over its own bridge, and says so the same way
  ([PageNetwork.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/PageNetwork.java)). Lynx's Android network ends a stream that stays quiet
  for 10 seconds, while Auwla's live streams are quiet for up to 15, and it never stops a request
  the page called off.
- Any other Lynx host, such as Lynx Explorer on a phone, uses Lynx's own `fetch` (the global one
  [Lynx documents](https://lynxjs.org/api/lynx-api/global/fetch), or `lynx.fetch` where only that
  is present), with `enableFetchAPIStandardStreaming` on so its bodies stream. Lynx's older
  `useStreaming` option must stay off: on Android it reads a body as raw chunks with their lengths,
  and fails every ordinary JSON answer. A failed request is
  logged as `auwla network: ...` as well as failing the page's `fetch`.

The response comes back in parts: the head (status and headers) as soon as it arrives, then the
body a chunk at a time, then its end or an error. `fetch` resolves at the head, with the body as a
stream that fills as the chunks come, so a reader sees each chunk as it arrives: Auwla's live
data and streaming server functions read their responses that way. Bodies travel as text when
they are UTF-8 and as base64 otherwise, in both directions, and a host never splits a character
between two chunks of text ([text-chunks.js](../../packages/universal/desktop/text-chunks.js), and the
same in `PageNetwork.java` and `PageNetwork.swift`). A response keeps its parts as they came until
someone reads them ([arriving.ts](../../packages/universal/lynx/web-platform/arriving.ts)):
`response.text()` and `response.json()` join the text that is there, and only a reader of bytes or of
the stream has bytes made of it. All of it came as base64 before 2026-12-31. Lynx interprets the
page's script, so an answer of 400 kB took a phone about 1,000 ms to become text, and takes 8 ms now.
Bytes that do become text (`TextDecoder`) go through the engine's own `escape` and
`decodeURIComponent`, some thousands at a time. Aborting a request's signal stops the request at the
host, as does canceling its body. A response's `Set-Cookie` headers arrive one by one
(`headers.getSetCookie()`), and the host keeps them for later requests
([the device's state and cookies](native-apis.md#the-devices-state-and-cookies)).

### Sockets

A `WebSocket` travels the same way as a request: the main thread asks the background thread to
open, send on and close a socket, and the background thread sends back what happens to it (its
opening, each message, an error, its close) ([messages.ts](../../packages/universal/lynx/network/messages.ts),
[background-sockets.ts](../../packages/universal/lynx/network/background-sockets.ts)).

- The desktop host opens each socket with Node's `WebSocket`
  ([host-network.js](../../packages/universal/desktop/host-network.js)).
- A phone uses Lynx's native WebSocket module (`LynxWebSocketModule`, from Lynx 2.16), the one
  `@lynx-js/websocket` uses and Lynx Explorer's hot reload runs on. It sends text messages only;
  a byte message fails its socket with a message saying so.
- A host with neither fails each socket as it opens.

As in a browser, a socket's events never arrive during the call that caused them, `close` checks
its code and reason, and relative URLs resolve against the page's `location`, with `http` and
`https` meaning `ws` and `wss`.

### The app's server

A browser page comes from its server, so relative URLs and Auwla's data layer find the server
through the page's `location`. A native page comes from its bundle, so the server is a setting,
and `location` is made from it: the server's origin, at the root path.

`auwla desktop` gives the window the server it started, in the page's start data. `auwla phone`
builds the phone's bundle with the server's address in it (`serverURL`, which the page reads as
`AUWLA_SERVER`), since Lynx Explorer cannot pass a page start data, and so does `auwla android`; a host's own setting
overrides the built one. With neither, there is no `location`, and
only absolute URLs can be fetched; a relative one fails with a message saying how to give the app
its server. A link or a `location.assign` to another origin opens outside the app, in the person's
browser, mail or phone, and the app stays as it is ([open-link.ts](../../packages/universal/lynx/pages/open-link.ts)).

### Checks

`bun run smoke` includes the network check
([network-smoke.js](../../packages/universal/tests/smoke/network-smoke.js)): a windowless window runs
[network-probe.ts](../../packages/universal/tests/smoke/network-probe.ts) against a test server and
compares each step with what a browser's `fetch` gives. It covers the built-ins, `location`, GET
and POST with JSON and with bytes, a body arriving in three parts 400 ms apart (read as they come,
and with `for await`), aborting during the body (the server sees the request end), a timeout
before the response, a refused connection (a `TypeError`), two `Set-Cookie` headers, redirects
followed and returned (`redirect: 'manual'`), a multipart form with a file read by the server, a
multipart response read with `formData()`, `clone()` of a response still arriving, and a 1 MB
body. The unit tests ([web-platform.test.ts](../../packages/universal/tests/lynx/web-platform.test.ts),
[network.test.ts](../../packages/universal/tests/lynx/network.test.ts)) compare the codecs,
base64 and multipart encoding with Bun's, and run `fetch` over the phone's network with Bun's
`fetch` playing Lynx's. [websocket.test.ts](../../packages/universal/tests/lynx/websocket.test.ts)
runs `WebSocket` against a Bun socket server, over a channel like the desktop host's and over the
phone's (`lynxSockets`) with a stand-in for Lynx's native module: text and bytes, both
`binaryType`s, a subprotocol, closes from either side with their codes, a refused socket, a byte
message on the phone's text-only sockets, and the URL and close checks.

[url.test.ts](../../packages/universal/tests/lynx/url.test.ts) runs `URL` through the URL
Standard's own parsing and setter cases, copied from the web platform tests into
[tests/wpt/](../../packages/universal/tests/lynx/wpt/README.md), and `URLSearchParams` beside
Bun's. [language.test.ts](../../packages/universal/tests/lynx/language.test.ts) runs each built-in
beside Bun's own on the cases its specification spells out (negative and fractional indexes,
holes, out-of-range indexes, `$` patterns, lone surrogates), `Error`'s `cause` on a stand-in
engine that ignores it, and `DOMException`, `atob` and `btoa`. The network check's `builtins` step
runs a sample of them on Lynx's main thread itself.

The Android app's network (`PageNetwork`) has run on a PC against a test server: bodies both ways,
redirects, cookies' headers, failures, ten live streams at once with one more request beside them,
a stream quiet for 11 seconds, and calling requests off.

## Routing

Auwla's router runs on the native page as it does in a browser, with a memory history in place
of the browser's address bar ([router.ts](../../packages/universal/lynx/pages/router.ts)). The build
passes the router to `renderPage` only for an app whose compiled code uses `@auwla/router`, so
apps with one page do not carry it:

```ts
renderPage({ name: 'huddle', App, checks: {}, router: startRouter, network: pageNetwork });
```

`startRouter` makes the route runtime with `createMemoryRouteHistory`, starting at the page's
start path (`/` unless the host's start data names one in `path`, as the Huddle check does for
its second window), and makes it the active one. The app's compiled route table then registers its pages on it, and `<Route>`,
`route.params`, `$navigate` and `<a route-to>` work unchanged.

- **Links.** `<a route-to>` gets its `href` and `aria-current` from the router, as in a browser.
  On Lynx it is a view; a press on it, or on anything inside it, that no handler prevented, goes
  to the router as a navigation to its `href` (`setLinkFollower` in
  [default-actions.ts](../../packages/universal/lynx/tree/default-actions.ts)). A disabled element between
  the press and the link stops it.
- **Data before a page (`$routed`).** It runs as in a browser: on the device, or on the server through
  the router's own request. For the page an app opens at, compiled code waits with an `await` at the top
  of its module, which Lynx's main thread cannot run. The build takes that line out
  (`loadPagesWithTheApp`), and `renderPage` waits for
  [first-page.ts](../../packages/universal/lynx/pages/first-page.ts) before it mounts the app. If the data can't
  be had, it tries again: when the network or the person comes back, and after 2 seconds, then 4, up to
  30. An app without a `$routed` mounts at once.
- **While a page loads.** The page has `data-navigating` on `document.documentElement`, and each link to the page being loaded has
  `aria-busy="true"`, so an app's own styles show the wait. The router marks a browser's `document` by itself; `startRouter` hands it the
  native page (`RouteRuntimeOptions.page`). It also connects the router (`runtime.connect`), which a browser's route table does. The
  table loads before `startRouter` here, so it connected the router that was active until then, and a native page was never marked. A
  link's `href` gives its whole address, from the page shown, as in a browser; the attribute keeps what was written.
- **`location`.** The page's `location` follows the current route, so code that reads
  `location.pathname` sees the page shown. `location.assign` and `location.replace` with a path on
  the app's server navigate; `location.reload()` loads the current page's data again
  (`reloadPage`).
- **From page to page.** The router's own hook for moving between pages (`installRouteTransition`,
  which `<Transition>` uses in a browser) goes to
  [page-motion.ts](../../packages/universal/lynx/pages/page-motion.ts). It publishes the new page just after the
  handler that navigated, and watches what the tree swaps (`TreeWatcher`). With `pageMotion` in the
  start data, as the Android app gives it, the new page comes in with `__ElementAnimate`
  ([animate.ts](../../packages/universal/lynx/tree/animate.ts)), by its `opacity` and `transform` alone. The old
  page goes at once: keeping it beside the new one needs it out of the layout, and on a phone the two
  then shared the screen, half each. The motion's time runs from the first frame the new page is drawn in. A long page takes
  longer to build and lay out than the whole motion lasts, and counted from the press it was over before anyone saw it. Work
  that can wait, such as the rest of a long list or asking the server again, waits until the page stands still
  ([still.ts](../../packages/universal/lynx/pages/still.ts)). So does what comes from the network, 600 ms at most
  ([arrivals.ts](../../packages/universal/lynx/network/arrivals.ts)): the answer a page asks for as it opens comes in the middle of
  its slide. On a Nokia G21 a chat of 20 short messages stood still for 185 ms half way and for 139 ms more a moment later, and
  now slides through (2026-12-31). Lists are put back where they were left by
  the page's entry in the history ([scroll-memory.ts](../../packages/universal/lynx/pages/scroll-memory.ts)).
  A link in a `<nav>` moves nothing (`switchAtOnce`): tabs are pages beside one another.
- **What an app says of that itself.** The page has `document.startViewTransition`, so `<Transition>` and `createTransition()` work as in a
  browser ([view-transition.ts](../../packages/universal/lynx/pages/view-transition.ts)). Lynx has no picture of a page to give. So the
  old page's own elements stay a little longer, in a box out of the layout, over the place where they were seen. The tree has let go
  of them by then: nothing in them listens. The build writes `::view-transition-old(page)` and what stands before it as classes
  ([css-transitions.ts](../../packages/universal/src/css/css-transitions.ts)), which the box and the new page have until their
  animations end. The two are not in a layer above all else, so a bar beside them stays over them. A page has seldom a background of
  its own, and with `push` one lies over the other. So each has a box under it, as large as the region, with the background of the
  nearest box around it that has one (`CssNotes.backs`). The box of an old page that lies under the new one stands before the region it
  left, so Lynx passes over what is put in it ([moved-elements.ts](../../packages/universal/lynx/tree/moved-elements.ts)). Until 2026-12-31 it was put in
  only once: with `push`, the old page was gone at the press, and the new one slid in over an empty screen for up to half a second. A bench that
  only times the frames does not see that, so `bench/native --only film` looks at the pictures. Where the app's `<Transition>` has nothing for two pages, nothing moves, and
  Android's own motion does not either.
- **Someone who turned animations off.** Both hosts say so (`DeviceState.reducedMotion`), and `(prefers-reduced-motion)` answers by it:
  in the app's CSS, in `matchMedia`, and in `<Transition>`. Lynxtron does not tell, so the desktop asks Windows and the Mac for the
  setting itself, as it starts and as its window comes to the front ([device.js](../../packages/universal/desktop/device.js)).
- **Pages that wait behind the one shown.** Building a page is most of what moving around costs, as Lynx has no
  compiler for JavaScript on its main thread. So [kept-pages.ts](../../packages/universal/lynx/pages/kept-pages.ts) keeps a
  page that another was opened from, and the pages of tabs, five at most. The router has no part in it. The core runtime
  has one opening for it, [page-keeper.ts](../../packages/runtime/src/page-keeper.ts): the slot or list that shows a page asks
  an installed keeper to mount it, and offers it the page as it leaves. A browser installs none, and pays a null check and
  86 bytes (gzip). Each route's page is mounted with an entity of its own, by which all that belongs to it is found. While it
  waits, the `render` of each entity only notes that it was asked for, and an effect is cleaned up (`Entity.rest`). On its
  return what was missed runs once. Its `<head>` is out of the head for as long (`setHeadAside`), or the window would keep the title
  of a page that nobody sees. Its nodes wait in a fragment, where they stay put away
  (`setAside` and `insertBefore` in [native-tree.ts](../../packages/universal/lynx/tree/native-tree.ts)). **Nothing may be written to the Lynx
  elements of a page as it is set aside.** Elsewhere the desktop hides an element with a `z-index` as it leaves. With pages that came
  back, that had Lynxtron go round in a flush for ever after a few times (100 % of a processor, no way out). Its data's connections stay open.
  Measured in Lynx on Linux, as the time a press holds the thread:
  Kasa's chats tab 1,700 ms before and 90 to 125 now, its people tab 1,350 and 140; in Stores, back to a store 340 and 53, back to the
  home page 380 and 44.
  A page opened for the first time costs what it did.
- **The styles of a page that waited.** Lynx works styles out again when something around an element changes, but only for
  what is in its tree, and does not look again as an element comes back into it. So after a change of the theme in the settings, the page
  before returned in its old colors: every variable of `<html>` or of an element around it, and every rule such as `.dark .card`. Only what is
  inherited had followed. Now the page notes what was around each page as it left, and compares as the next swap begins
  ([surroundings.ts](../../packages/universal/lynx/styles/surroundings.ts)): the classes that matter to those within (the build lists them,
  `noteSurroundings` in [css-themes.ts](../../packages/universal/src/css/css-themes.ts)), variables set by a `style`, a phone set to dark, and a window that a
  `@media` answers for otherwise. Where they differ, the page that waits loses its classes, has a flush without them, and
  gets them back as it returns. Giving it the same classes, or others beside them, does not do: Lynx keeps what the old
  rules gave until a flush has seen none. Nothing differs on most swaps, and those cost only the comparison.
  Checked by `newLook` in the motion smoke check, which gives the old sizes without it.
- **The first press after a swipe back.** Lynx (4.3.0) notes that a finger drags a scroll view as it comes down, and forgets it as it is
  lifted, but not when Android cancels the touch, which it does as it takes the swipe over. Once the page then scrolled by itself, to where it was left,
  the next press counted as part of a drag and was dropped. [CanceledDrags.java](../../packages/universal/android/app/src/main/java/com/lynx/tasm/behavior/ui/scroll/CanceledDrags.java)
  clears that note, from Lynx's own package, as nothing else can reach it.
- **The motion of a long page.** `transform` works around the middle of the element, which for a page of several screens is far below what is seen:
  a page that came in at 1.03 of its size began too high, and came down. `around` in page-motion.ts moves it back, so the middle of the screen stands still.
- **The phone's icons over the page.** [BarIcons.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/BarIcons.java) looks at what an edge-to-edge app has
  drawn under the bars (`PixelCopy`), 200 ms after it drew, and makes the icons dark or light to suit.
- **A link to the page before** goes back to it in place of adding it again (`follow` in
  [router.ts](../../packages/universal/lynx/pages/router.ts)).
- **Back.** In the Android app, the phone's back button goes back a page, through `$routed`
  preparations and navigation blockers, and leaves the app on the first page. The app sends the page
  `back` in its data, and the page answers with a `leave` message when it has nowhere to go
  ([page.ts](../../packages/universal/lynx/page.ts)). The desktop window has no back key, and Lynx
  Explorer keeps the phone's button for itself, so an app also gives its pages a link back, as
  Huddle does.

## Data and server functions

With the web platform and the router in place, Auwla's data layer runs on the native page
unchanged. Huddle uses it as a web app would:

- `getChannels()` and `getChannel(id)` are **live queries**. Where a page has a `WebSocket`, the
  data layer opens one to the server (`/_aw/live`) and subscribes to the queries on it, and the
  server sends a new value on it whenever a server function updates a query's key. The native
  page has one ([sockets](#sockets)), so its live data goes over a socket, as a browser's does.
  Where a socket cannot open, the data layer falls back to a streamed response from `fetch`,
  which the desktop also streams a chunk at a time.
- `sendMessage(channelId, author, text)` is a **server function** called with `await`. It
  updates `['channels', channelId]`, so every page showing that channel, in a browser or a native
  window, gets the new message.

WebSocket server functions use the same `WebSocket`.

### The data shown last

A page that is opened again shows what it showed last, and asks the server for the new data behind it
([saved-data.ts](../../packages/universal/lynx/saved/saved-data.ts)). The app also saves it with its other values, so it opens
with it too, and without a network. In Kasa a chat opened again is there within 60 ms, whatever the network does.

It is Auwla's own transfer of data from a server's page to the browser, used from the page to itself: `serializeState`
before a page leaves, `restoreState` for the next. An answer is kept as the text it came as (`answerText`, `rememberAnswer`), so none is gone
through while a page slides in. What that means:

- Kept are the answers to server functions and `$fetch` that read, without headers of their own, up to 200,000
  characters each and 800,000 together. The ones not used the longest go first.
- One that is on the screen is never offered, as a second reader would take the older one.
- **Signing in or out drops everything**, and what was on the screen then is not kept either. The page tells it by a
  cookie: a new one in the answer to a request that writes, or one removed by any answer.
- An answer the server refuses (4xx) is not kept again.
- Data from another server is not used, nor data of another version (`keepData: { version: 2 }`).
- Data that an earlier build of the app saved is used, so an updated app opens without a network too. Such an answer
  is on trial: when an update of the page, or the mount, fails while a request shows one, all of them are dropped and the
  page asks the server (`SavedData.failed`). Until 2026-12-31 another build's data was not used at all, and SentryLink
  kept a store of its own for that.
- `keepData: false` in `native.config.ts` leaves all of it out.

`revalidate` alone does not ask the server outside a page's first load, so an answer is offered as part of a stream
that then ends (`endStream`). That is a gap in the data layer (`wiki/open-work.md`).

The host keeps the cookies, as a browser does, and sends them with requests to the app's server
([cookies.js](../../packages/universal/desktop/cookies.js) on the desktop,
[Cookies.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/Cookies.java) on Android).
A page reads and writes them with `document.cookie`, but for those marked `HttpOnly`
([native APIs](native-apis.md#the-devices-state-and-cookies)).

## The Android app

`auwla android` ([android.ts](../../packages/universal/src/android/android.ts)) makes the app an Android app of
its own, with its own icon, which runs without Lynx Explorer. It needs a JDK (Java 17 to 24) and the
Android SDK, and not Android Studio. On a PC without the SDK's parts, the command offers to install
them; nothing needs administrator rights.

This downloads Google's command line tools into the folder Android Studio also uses
(`%LOCALAPPDATA%\Android\Sdk`, or `ANDROID_HOME`), and Google's `sdkmanager` asks you to accept its
terms. Connect a phone by USB, with USB debugging on:

```powershell
auwla android --config packages/universal/tests/fixtures/todo/vite.config.ts     # the todo app
auwla android --config packages/universal/tests/fixtures/huddle/vite.config.ts   # the chat app, with its server
```

The command runs `auwla build`, builds the Lynx bundle again with the server's address in it, copies
the Android project into `.auwla/android/` with the bundle and the app's settings, and builds it with
Gradle, which downloads itself and Lynx's libraries the first time. The APK is `dist/<name>.apk`, and
its id is the one in `native.config.ts`, or `dev.auwla.app.<name>`. An app with a server uses the one the command starts, at
`localhost:3001` through the cable (`adb reverse`), until Ctrl+C. With `--server <url>` it uses a
deployed one, and works without the cable.

The JDK is the one `JAVA_HOME` names, or the `java` on the PATH, or one in the usual folders,
Scoop's included: the first whose version will do ([java.ts](../../packages/universal/src/android/java.ts)).
The app is built for Android 16 (API 36), which Google Play asks for, and runs on Android 8.1 and
later.

The project ([android/](../../packages/universal/android)) is one screen:

| File | What it does |
| --- | --- |
| [AuwlaApplication.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/AuwlaApplication.java) | Starts Lynx, with the services it leaves to the app: pictures and the log. |
| [MainActivity.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/MainActivity.java) | Shows the page, gives it its saved values, and sends it the phone's back button. Shows why when the page cannot start. |
| [PageNetwork.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/PageNetwork.java) | Makes the page's requests ([where requests go](#where-requests-go)). |
| [LiveUpdates.java](../../packages/universal/android/app/src/debug/java/dev/auwla/host/LiveUpdates.java) | Shows each change while the app is worked on ([below](#show-each-change-as-it-is-saved)). |
| [HostCalls.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/HostCalls.java) | Answers the page's calls to the phone's own features, of which the app has the ones it uses ([native APIs](native-apis.md)). |
| [SystemBars.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/SystemBars.java) | Keeps the page clear of the phone's bars and keyboard, or tells it their sizes. |
| [HostBridgeModule.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/HostBridgeModule.java) | Takes the page's messages (`NativeModules.AuwlaHost`), as Lynxtron's bridge does on the desktop. |
| [Cookies.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/Cookies.java) | Keeps the app's cookies, for its requests and its sockets. |
| [Device.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/Device.java) | Tells the page of the phone's network, its dark look, its languages, and the app going behind and coming back. |
| [SavedValues.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/SavedValues.java) | Keeps the saved values in a file. |
| [WebSocketModule.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/WebSocketModule.java) | WebSockets for live data, with the interface of the module in Lynx's devtool library, which would bring the V8 engine with it. |
| [TextFieldBehavior.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/TextFieldBehavior.java) | Registers the `<input>`, which every app has from Lynx's XElement libraries. |
| [TextFieldUI.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/TextFieldUI.java), [TextAreaUI.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/TextAreaUI.java) | Lynx's fields, with what a browser's do beside ([text fields](#text-fields)). |
| [FieldLetters.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/FieldLetters.java) | `text-transform` in a field. |
| [FieldFocus.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/FieldFocus.java) | Keeps the focus with a field that is moved, and closes the keyboard with one that is gone. |
| [AppFonts.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/AppFonts.java) | The app's web fonts, and the phone's own by their names in CSS. |

The tasks starter runs this way on an Android phone, back button included. The notes starter's live
list and its writes reach its server from the phone. Banter's release and Pocket, which has a
button for each native API, run on a phone too. The Java compiles against Android 16 and Lynx's sources. The desktop's clipboard
has run only with a stand-in: Lynxtron's gives nothing back on the Linux machine the checks run on.

### Show each change as it is saved

`auwla android --watch` installs the app once, and then gives it a new bundle for each file that is saved.
The Android app itself is built again only for what a bundle cannot bring: a native API or an element it
does not have yet, or a changed `native.config.ts` or icon (`needsNewApp` in
[android.ts](../../packages/universal/src/android/android.ts)).

```text
a file is saved ─▶ watchProject() ─▶ watchNative() ─▶ publish() ─▶ GET /next answers 200
                                                                        │
             the page opens where it was ◀─ GET /bundle ◀─ Activity.recreate()
```

- **On the PC**, [live-updates.ts](../../packages/universal/src/android/live-updates.ts) follows the project's files and serves
  the bundle, on `127.0.0.1` alone. `adb reverse` leads the phone's port 3100 to whichever port that is, and
  is set again for each change, since pulling the cable out ends it.
- **On the phone**, [LiveUpdates.java](../../packages/universal/android/app/src/debug/java/dev/auwla/host/LiveUpdates.java) asks
  for the next bundle and is answered once there is one. It then starts the screen again, the whole
  `Activity`, so nothing of the old page can linger. It is in debug builds only: a release has
  [a class of that name that does nothing](../../packages/universal/android/app/src/release/java/dev/auwla/host/LiveUpdates.java),
  and a build without `--watch` has 0 for its port.
- **The pages** the person went through are in the start data (`history`): the router reports them, and the next
  page's router starts on them. Everything else in memory starts over.
- **Changing only a component in place**, as Vite does in a browser, is not built, and looks possible. Lynx's main
  thread runs code it is given as text (`(0, eval)(code)`), tried on Lynxtron and not on Android yet. So a changed
  module could be sent alone, for Auwla's own hot runtime
  ([hot.ts](../../packages/runtime/src/hot.ts)) to swap its components. Styles are the open question: Lynx takes
  those in its own encoded form, so a change of them may still need the whole page.
- **The build stays** between two saves ([native-watch.ts](../../packages/universal/src/build/native-watch.ts)), so a save costs
  what it changed. Auwla's compiler compiles the modules it reaches (`Application.update`), and Rspack bundles
  again with every other module as it was. The code is not shortened, which took a third of the time. On the Linux
  machine the checks run on, a save of Parts went from 1.2 to 0.3 seconds. What is left is mostly the compiler
  and Lynx's own packing of the bundle.
- **What the app uses** is only told exactly by a finished, shortened bundle, so the watch begins with one. After
  that it looks in each changed module, and at what those import from packages. When it finds something new it
  begins again, as it does for a change to `vite.config.ts` or `package.json`. A quick build must be the same,
  byte for byte, as a new beginning (`tests/native-watch.test.ts`).
- **Windows also tells of files that were only read**, such as by a build, so a file counts as saved when its time or its
  size changed.
- **The server is `auwla dev`'s**, not the built one, so a changed server function needs no build. The dev server
  does not watch `.auwla/native*` and `dist/native*`, which each build empties: Windows does not let a watched
  folder be deleted and made again.

It runs in Google's emulator, from Windows. The checks here run on Linux with a stand-in for `adb` and the phone,
which runs `LiveUpdates.java` itself in plain Java, and the pages in the Huddle check on Lynxtron.

### A picked file stays with the host

The page's script shares its thread with the screen on Android, and goes through bytes one by one. A photo of some MB was turned from
base64 into bytes, copied into a form and turned into base64 again, and the phone stood still for ten seconds: Android closed the app.

So the page has only a picked file's number, name, type and size (`HostPiece` in
[blob.ts](../../packages/universal/lynx/web-platform/blob.ts)). A request body with one goes to the host in `parts`, and the host puts the
file's bytes in ([PartsBody.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/PartsBody.java),
[picked-files.js](../../packages/universal/apis/files/picked-files.js)). An `<img>` gets its `file:` address. The bytes come to the
page only when the app reads them, 48 KB at a time.

Nothing of this is on the screen's thread: a picked file is copied on a thread of its own, and OkHttp reads and sends it on its own. No
picture is made smaller unless the app gives a `maxSize`. What the phone draws is another matter: Fresco decodes a picture with 2048 pixels on
its longer side at most (`setDownsampleEnabled` in `AuwlaApplication.java`), as `auto-size`, which an HTML `<img>` needs, has Lynx ask for all of
them, and Android closes an app that draws more than 100 MB. The file is not touched.

### The app's icon stays until the page is there

Android shows the app's icon until the app draws its first frame. An Auwla page is laid out a second or two after that, so there was an empty
screen in between. `MainActivity` now draws nothing until Lynx says that the page is laid out (`waitForPage`), for 6 s at most.

Nor is a page that is laid out always one with something on it. An app whose first page loads its data with `$routed` mounts once the server has
answered (`lynx/pages/first-page.ts`). Lynx lays out the empty page before that and calls it the first screen, so Storefront showed white between
the icon and its page, and Stores, whose pages have no `$routed`, did not. So the host also asks whether the page has an element with a size
(`hasContent`). A scroll view does not count by itself, only what is in it: a page of HTML tags stands in one as big as the screen
(`lynx/layout/page-scroll.ts`), which is there before the app is. Counting it let the icon go too early in most starts, and not in those where the
server answered before the first frame. So look at several starts, and at one with a slow server.

### A desktop window appears with its page

Lynxtron's `ready-to-show` comes when the page is laid out, 150 ms before anything of it is painted, so each start began with a white window. A
window that is hidden is never painted, though. So it is shown at once with `opacity` 0, and becomes visible when the page says that it is
drawn ([first-look.js](../../packages/universal/desktop/first-look.js)).

**A frame that has begun is not on the screen yet.** Counting two or three frames showed the white one all the same, as Lynx paints on another
thread and tells nobody when it is done. It makes the picture of an element (`takeScreenshot`) on that same thread, after the frames before it. So the
page asks for a picture of a dot of 1 px, and the answer means that the page is there
([first-drawing.ts](../../packages/universal/lynx/pages/first-drawing.ts)).

A page that takes longer than 1.5 s, as while a server is slow, no longer keeps its window: that comes with the color of `background` in
`native.config.ts`.

**The app's `background` lies under the whole page.** Lynx's desktop engine paints white first, and once the window grew it paints only
what a box is in, so an app with a colored window had white strips. A build for the desktop has one more rule for the page
(`DESKTOP_GROUND`, `native-build.ts`), with the color of the look the PC has
([safe-area.ts](../../packages/universal/lynx/layout/safe-area.ts)). A phone's window has the color itself.

### A title bar of the page's own

`desktop: { titleBar: 'none' }` in `native.config.ts` ([how to draw one](../../docs/native/desktop.md#your-own-title-bar)). All of it is
in words that the web has, so a web app that is installed can use the same:

| What the app writes | Whose name it is | What is behind it |
| --- | --- | --- |
| `app-region: drag` | Chrome's | Lynx's `-x-app-region` ([css-names.ts](../../packages/universal/src/css/css-names.ts)) |
| `(display-mode: borderless)`, `window-controls-overlay` on a Mac | the web's | the window's options (`WITHOUT_BAR`, [app-host.js](../../packages/universal/desktop/app-host.js)), told to the page as `DeviceState.displayMode` |
| `(display-state: maximized)` | Chrome's | `DeviceState.displayState`, from [device.js](../../packages/universal/desktop/device.js) |
| `env(titlebar-area-x)` | the web's | variables of the page, which only a Mac sets ([css-insets.ts](../../packages/universal/src/css/css-insets.ts)) |
| `window.minimize()`, `maximize()`, `restore()`, `close()` | Chrome's | [apis/window/](../../packages/universal/apis/window) |

A phone's build leaves out what is for such a window (`OWN_BAR`, [css-queries.ts](../../packages/universal/src/css/css-queries.ts)).

What Lynxtron 0.0.34 does with a window that has no frame, on Windows:

- `unmaximize()` tells of `unmaximize` and changes nothing. `restore()` does it, and tells only of `resize`.
- A press that a program posts moves no window; a mouse does. So try a handle by hand.
- **Maximizing it shows a broken picture**: the old page in a corner of the large window for one to three frames, and a piece of the
  large one in the small. Lynx draws on a thread of its own and is late. Other kinds of windows (`transparent`, `thickFrame`,
  `softwareRendering`, `titleBarStyle`) have it too. So the window can't be seen until the page says that it is drawn at its new size
  ([new-size.js](../../packages/universal/desktop/new-size.js)). It is hidden as Windows says that it will move the window
  (`WM_WINDOWPOSCHANGING`), as hiding it at `resize` was one frame late. Measured on the screen, 20 of 20 jumps before and none of 80
  after. With the system's bar, Windows blends the two pictures as the window grows, and nothing has to be hidden.

### An app that people install

`auwla desktop --release` ([desktop-release.ts](../../packages/universal/src/desktop/desktop-release.ts)) writes what goes in it to
`.auwla/desktop/` ([desktop-project.ts](../../packages/universal/src/desktop/desktop-project.ts)), and `electron-builder`, which the project
installs, packs it: an installer on Windows, a disk image on a Mac, an AppImage on Linux. Ride's is 26 MB, made in 35 s. It was installed,
opened, opened twice and removed on Windows; **nobody has tried the other two**.

- **Not Lynxtron's own packer.** `@lynx-js/lynxtron-builder` stops at the program's fuses, and no program of Lynxtron 0.0.34 or 0.0.35
  has any.
- **The program is named `electron.exe` while it is packed.** Otherwise electron-builder puts the app's files where Lynxtron doesn't look.
- **`@lynx-js/lynxtron` goes along**, one file in `resources/node_modules`. An installed app has no `node_modules` above it, and
  without this it opened no window and said nothing. A copy inside a project works by luck, so try an installer outside of one.
- The page can't be in an archive (`asar`), as Lynx opens its files by itself.

### Read why the desktop app closed

`auwla desktop` writes `.auwla/desktop-report.txt`. The window's side is [report.js](../../packages/universal/desktop/report.js): pages, clicks,
mistakes and windows that are gone, each written at once, as nothing can be written after a crash. What the program prints and its exit code
are added by [desktop-report.ts](../../packages/universal/src/desktop/desktop-report.ts), which also puts Windows' codes in words. The page tells its
clicks because the start data has `notes: true`.

### Read how the app starts, and why it froze

**Look here first when an app starts slowly, stutters or "isn't responding" on Android.** Nobody has to run `adb` for it.

While `auwla android --watch` runs, the app reports of itself
([StartReport.java](../../packages/universal/android/app/src/debug/java/dev/auwla/host/StartReport.java)):

- **Its start**, once for each time its screen is made: the time to open, for its screen, to get the bundle, and for the page.
- **Each stop** of its main thread of more than 0.4 s: how long, and the three places in the code it was seen in most.
- **Why it closed the last time**, at its next start, from Android 11 on
  ([LastEnd.java](../../packages/universal/android/app/src/debug/java/dev/auwla/host/LastEnd.java)). Android keeps the reason, and for a
  crash in native code also which code each thread was in. An error in Java code comes with its place.
- **Errors Lynx reports**, the ones the red bar shows on the desktop.
- **Each touch, twice**: as the phone saw it
  ([TouchReport.java](../../packages/universal/android/app/src/debug/java/dev/auwla/host/TouchReport.java)) and as the page heard it
  ([touch-notes.ts](../../packages/universal/lynx/tree/touch-notes.ts)). When a press or a swipe does nothing, compare the two. No second line
  means that Lynx told no element. A `pointerup` missing after a `pointerdown` means that the app cannot follow the
  finger. The number after the `#` is Lynx's own, and may differ. These go to the file only, not to the terminal.

The command prints a line or two of each and adds the whole to `.auwla/app-report.txt` in the app's own folder, such as
`examples/parts/.auwla/app-report.txt`. The app writes it by itself; nobody is told, so whoever looks into a problem opens the file.
It is added to for each run and never emptied, so go by the times (they are in UTC). It can be deleted at any time. A build without
`--watch`, and a release, report nothing.

How to read a stop, by the first lines of its place:

| It was in | It means |
| --- | --- |
| `HardwareRenderer.nSyncAndDrawFrame` | It waits for the graphics to finish a frame. On the emulator, that is mostly the emulator. |
| `nativeLoadTemplate…`, `createUI`, `createView` | Lynx builds the page |
| `WebViewChromium`, `AwBrowserProcess`, `J.N…` | Android's browser engine, for an `<iframe>` |
| `dev.auwla.host…` | Our own Java |
| `MessageQueue.nativePollOnce` | For a short stop, nothing: it had just become free. For a long one, **our own code**: Lynx runs the page's script and its layout inside this call, and the report cannot look into it |

"0.0 s to open" means that the app was in memory still, so that start is no fair measure of a cold one.

**Parts on the emulator, 22 December 2026.** Its first start after an install took 9.7 s (3.9 to open, 1.2 for its screen, 0.2 for the
bundle, 4.4 for the page), and 2.5 s opened again with the app in memory. Most of the longest stops after the page showed, of 1.5 to 3.4 s,
were in `nSyncAndDrawFrame`. The browser engine took 3 to 4 s more the first time, after the page was there. The same was not measured on a phone.

**The phone's languages** ([LocalesApi.java](../../packages/universal/apis/locales/android/LocalesApi.java)) take half a second to a whole one to read. They are
saved, but for the app as it was installed, so each update and each `auwla android` read them again, on the main thread. Now they are kept
until the languages, Android or what is read of them changes (`LocaleReader.VERSION`), and are read on a thread of their own while the screen is made.

**Dates are written once** ([dates.ts](../../packages/universal/lynx/locales/dates.ts)). A chat writes the day of each message, to
see where the next one begins, and most of them are the same day. What a format gave for a day of the phone, or for a minute if it shows the
time, is given again for any other moment in it. The last few are remembered, and a format with seconds is always worked out.

**The app is not marked debuggable** ([build.gradle.kts](../../packages/universal/android/app/build.gradle.kts)). A debug build is by default, and
Android then runs its Java without the usual speed-ups, so that a debugger can stop it anywhere. Lynx makes and lays out every element in Java, so
it cost far more than any code of ours. A build that Android Studio starts still has the mark, which its debugger needs. The page's log and
`--watch` do without it. A release never had it.

Measured on the emulator, 24 December 2026, with a chat app, the two builds in turn, three times each:

| | Debuggable | Not |
| --- | --- | --- |
| Until the first page is drawn | 4.5 to 4.8 s | 1.4 to 2.1 s |
| Opening a chat of 120 messages | 4.7 to 5.5 s | 2.7 to 3 s, once 5 s |

So measure an app in a build without the mark: with it, reading the cookies looked like half a second, and takes 10 ms. Translating the whole
app to machine code beforehand (`cmd package compile -m speed`) gained nothing more.

An `<iframe>` is made after the page's first frame ([WebViewBehavior.java](../../packages/universal/elements/webview/android/WebViewBehavior.java)).
Android starts a browser engine for the first one, on the main thread, and Lynx did so while it built the page.

### The phone's bars and keyboard

The app's window fills the whole screen, under the status and navigation bars, as Android 15 and
later require. By default the page gets the space between the bars, with `background` behind them
and their icons dark or light to show on it. That is what a page gets in a browser.

With `edgeToEdge: true` the page gets the whole screen, as `viewport-fit=cover` gives it on the
web, and keeps clear of the bars with the same CSS:

An app that asks for it and has `env(safe-area-inset-top)` in none of its styles is built without it (`keepClear` in
[android.ts](../../packages/universal/src/android/android.ts)), and the command says so.

```css
.header {
  padding-top: env(safe-area-inset-top);
}
```

Lynx on Android gives these no value, so the native build writes each as a CSS variable
([css-insets.ts](../../packages/universal/src/css/css-insets.ts)), and the page sets the variables from what
the app sends, at the start and whenever it changes
([safe-area.ts](../../packages/universal/lynx/layout/safe-area.ts)). They are zero on the desktop and in Lynx
Explorer. They work in `calc()`, in the app's own variables (`--top: env(safe-area-inset-top)`) and in an element's own `style`.

`max(16px, env(safe-area-inset-top))` works too, and with `rem`, a variable that is a plain length, or a few pixels added to the
edge. Lynx itself takes a `max()` with a variable in it for the plain length, so the page works these out and sets a variable for
each. In an element's own `style` it is `px` and an edge.

The keyboard takes its space from the page either way, so a field at the bottom stays in view.

### Release the Android app

1. Give the app its `id`, `version`, `icon` and, when it has one, `server` in `native.config.ts`.
2. Build it: `auwla android --release`.
3. The first time, it offers to make the app's key. Android takes an update only when it is signed
   with the same key, so keep a copy somewhere safe
   ([android-key.ts](../../packages/universal/src/android/android-key.ts)). It is kept in
   `~/.auwla/keys/`, outside the project.

Lynx's drawing library (`libserval_svg.so`) comes for phones only, so on the emulator an `<svg>` stayed empty. A debug build
draws it there with AndroidSVG ([EmulatorSvg.java](../../packages/universal/elements/svg/android/debug/EmulatorSvg.java)). A phone
always has Lynx's own, and a release has no trace of the other. It draws in CSS pixels as Lynx's does, and not in the screen's, which made
every icon tiny on the emulator.

Google's emulator (37.3.10) draws an app with OpenGL unless told otherwise, and with that it ends by itself, or stands still, at a soft
shadow: one `<div>` with `box-shadow: 0px 3px 12px …` is enough. With Vulkan it draws them. So before `auwla android` opens an app on an
emulator that has Vulkan, it sets `debug.hwui.renderer` to `skiavk` there (`openCommands` in
[android.ts](../../packages/universal/src/android/android.ts)). It never does so on a phone, whose settings are its owner's.

A release holds the libraries for phones only. The emulator's (`x86_64`) are in debug builds:
Fresco 2.3.0's do not load with the 16 KB memory pages Google Play asks 64-bit libraries to
support, while its phone libraries (`arm64-v8a`) and all of Lynx's do.

This writes `dist/<name>.aab`, which Google Play takes, and `dist/<name>-release.apk`, to try on a
phone. A released app talks to its server over HTTPS only. The command stops when the app has no
`id`, no key, or a server it cannot say the address of. Each upload needs a higher `version`.

A build machine names the key in its environment instead: `AUWLA_KEYSTORE`,
`AUWLA_KEYSTORE_PASSWORD`, `AUWLA_KEY_ALIAS` and, when it differs, `AUWLA_KEY_PASSWORD`.

## The iPhone app

A first one, in [ios/](../../packages/universal/ios), whose [README](../../packages/universal/ios/README.md) says what it can do and what
not yet. It is in Swift, and Lynx comes ready-made as a Swift package of the version Android has.

`auwla ios` ([ios.ts](../../packages/universal/src/ios/ios.ts)) makes an app's own project from `ios/App/`, in `.auwla/ios/`, with only the
phone features that the app uses, and has Xcode build it for the simulator. The project file is written by
[xcode-project.ts](../../packages/universal/src/ios/xcode-project.ts), so nobody needs XcodeGen. On anything but a Mac it stops after
writing the project. The job `command` of [ios.yml](../../.github/workflows/ios.yml) runs it on Ride, and on Banter with its server.

Nobody here has a Mac, so GitHub's builds it, opens Ride and Kasa in the simulator, goes through them by the steps in
[steps/](../../packages/universal/ios/steps), and brings back pictures, the app's log and a list of every box on the screen
([ios.yml](../../.github/workflows/ios.yml)). Kasa has its own server there, with nothing in it. When something is missing in a picture,
look for it in that list (`boxes.txt`) first: it says whether the box is there, where, and whether it is faded, hidden or moved.

What Android has and the iPhone does not yet is in [compared.ts](../../packages/universal/ios/compared.ts). A test fails when Android gets
something that is not in there.

The same run makes the [network check](#checks) of the desktop on the iPhone. What the iPhone does by itself is not always what a
browser does, and the app makes up for it ([App/Network/](../../packages/universal/ios/App/Network)):

- **Cookies.** Its own `HTTPCookie` cuts a value at a comma, and its storage gives cookies back in no particular order. The app keeps
  them itself, by the rules the desktop has.
- **Several `Set-Cookie` headers** arrive as one, joined with commas.
- **A stream of plain text** is held back until 512 bytes have come, or its end, unless the server sends
  `X-Content-Type-Options: nosniff`. No setting of `URLSession` turns that off. Auwla's server sends it with each stream that a server
  function returns.
- **The keyboard** is drawn over the app, which is not told to make room, and Lynx turns off what scrolls a field into view. The app
  does both ([Keyboard.swift](../../packages/universal/ios/App/Keyboard.swift)).

Where Lynx's own elements differ from a browser, the app has classes made from them, as on Android
([Elements.m](../../packages/universal/ios/App/Elements/Elements.m)):

- **`mask-image: none`** is an empty mask to Lynx on an iPhone, and hides the element with all that is in it. Each scroller has that
  style on the box inside, so all of them were empty.
- **A class for `text` needs its measuring class named too.** Without it every word is gone.
- **`font-variation-settings` and `font-feature-settings`** end the app: Lynx calls a method on the setting's name that a text does
  not have. Every page of ours has the first ([firstWeights](../../packages/universal/src/build/native-build.ts)). Past that, Lynx
  makes the font anew by its name, which turns the iPhone's own font into Times. So the classes that measure words keep these
  settings from Lynx, and add them to the font it chose ([Words.m](../../packages/universal/ios/App/Elements/Words.m)). Apple's test
  tool adds the missing method to the app it opens, so only an app opened without it shows the mistake.
- **A `<textarea>` was too tall** by its padding: Lynx counts it in as it measures the field, and the layout adds it again
  ([Fields.m](../../packages/universal/ios/App/Elements/Fields.m)). Lynx lays a second field over it for the hint, and Apple's test tool
  takes that one. It says that nothing has the focus then, and cannot type, so the steps press the keyboard's keys (`keys`).
- **`autocapitalize`** has no attribute in Lynx, and has one in ours. `autocorrect` and `spellcheck` are Lynx's `ios-auto-correct` and
  `ios-spell-check` (`FIELD_ATTRIBUTES`).
- **What the screen reader says** (VoiceOver) needs more than on Android, and Lynx does not do it
  ([Spoken.m](../../packages/universal/ios/App/Elements/Spoken.m)). Lynx puts an element's states in the place of its words, also when there
  are none, so headings and links were silent. A box with an `aria-label` hid all that is in it. A button with a picture and words had no
  name, and nothing said that it is a button. Apple's test tool finds things by the same names, so the steps notice.

When a page stands still, the debug app says so in its log ([Stalls.swift](../../packages/universal/ios/App/Stalls.swift)), and the run
keeps what the app was busy with (`busy-*.txt`). Look in the log for "Captured accessibility snapshot data in" first: Apple's test tool
can hold the app for many seconds itself, before its first touch.

## Try an app in Lynx Explorer

Install Lynx Explorer using the [official Android quick start](https://lynxjs.org/guide/start/quick-start.html),
and put the phone on the same Wi-Fi as the PC. Then build, serve and show a QR code with one
command (with the `auwla` function from [Run on Windows](#run-on-windows)):

```powershell
auwla phone --config packages/universal/tests/fixtures/todo/vite.config.ts     # the todo app
auwla phone --config packages/universal/tests/fixtures/huddle/vite.config.ts   # the chat app, with its server
```

For an app with a server, the command starts it on port 3001 of the PC's address, builds the
phone's bundle again with that address in it (`dist/native-phone/app.bundle`), and prints the
server's address, which a browser on the PC can open to chat with the phone. On a phone Huddle's requests go through Lynx's own `fetch`, and its live
data through Lynx's own WebSocket ([sockets](#sockets)); the unit tests imitate both.

To see what the phone's network does, build with the network log:

```powershell
auwla phone --config packages/universal/tests/fixtures/huddle/vite.config.ts --ip localhost --log-network
```

Each request then logs when it is sent, its status, whether its body arrives as a stream, each
part, and its end, and each socket its opening and close. The lines go to the phone's system log;
with the phone on USB:

```powershell
adb logcat -c                                        # empty the log, then open the app
adb logcat -d | Select-String "auwla network" > network-log.txt
```

Scan the code with Lynx Explorer, or type the URL printed under it into **Enter Card URL**.
`auwla phone` serves the bundle as `/app.bundle` on port 3000 of every network adapter and puts
the PC's likeliest Wi-Fi address in the code. A PC with virtual adapters (WSL, Hyper-V,
VirtualBox) has other addresses too; the command lists them, and `--ip <address>` uses one of
them. Windows asks once whether Node.js may accept connections; allow it on private networks. In
the standard Android Studio emulator, use `http://10.0.2.2:3000/app.bundle`.

If the PC's firewall blocks the phone (Windows treats a public network that way), connect the
phone by USB with USB debugging on, run `adb reverse tcp:3000 tcp:3000` from Android's
platform-tools (and `adb reverse tcp:3001 tcp:3001` for the app's server), and use
`--ip localhost`, which opens `http://localhost:3000/app.bundle` in Explorer.

Lynx Explorer is a test shell, not the desktop host: it has no window title or menu bar, and
nothing it saves outlasts the app. `localStorage` keeps an app's changes in memory until Explorer
closes. The page sends its messages only through Lynxtron's `bridge.send`, and drops them on a
host whose `bridge` has none.

## Checks in Lynxtron

`bun run smoke` ([run.ts](../../packages/universal/tests/smoke/run.ts)) builds each example with
`buildNative`, adding its checks to the page, and opens it in Lynxtron's windowless mode
([desktop-smoke.js](../../packages/universal/tests/smoke/desktop-smoke.js)), which reads the results
the engine returns. See the [LynxWindow options](https://lynxjs.org/lynxtron/api/%40lynx-js/lynxtron/interface.lynxwindowconstructoroptions).

The smoke checks pass on Linux x64 with Lynxtron 0.0.34, in windowless mode. A windowless host
delivers no input, so each check delivers a tap, keystroke or Enter to its element the way Lynx
does (`NativeNode.dispatchNative`, with the same event data). From there everything is the app's
real path, and the checks read what Lynx holds: raw text, element ids, child order and classes.

- **Counter** ([counter-probe.ts](../../packages/universal/tests/smoke/counter-probe.ts)): two
  independent counters, labels updated in their existing raw text, a disabled button that ignores
  presses and has `aw-disabled`, and the first counter toggled off and back at zero in its place.
- **Todo** ([todo-probe.ts](../../packages/universal/tests/smoke/todo-probe.ts)): typing enables
  Add, Enter adds the task and clears the input through `setValue`, finishing a task moves its row
  below the open tasks as the same Lynx view, the filters show their tasks with the chosen one
  marked, clearing the finished tasks while Done shows both empties the list at once and shows the
  empty message, and delete removes a row. After every change Lynx's child order matches the list.
- **Window title**: the host records each title the app sends. The todo app sends
  `2 left · Todos`, `3 left`, `2 left`, `1 left`, and the window shows the last one. The counter
  sends none.
- **Saved values**: the checks start from an empty temporary folder. After the todo checks the
  file holds the one task left, `Buy milk` with id 4. The host then opens a second window with the
  values read from the file again. It shows `Buy milk` and `1 left`, and a task added there gets
  id 5. The folder is deleted when every check passes and kept when one fails.
- **Travel list** ([places-probe.ts](../../packages/universal/tests/smoke/places-probe.ts)): every
  card's picture is inlined as a JPEG data URL with `fit="cover"`; a place typed with its country
  joins the top; visiting one gives its card the visited classes, badge and label; the progress
  bar's inline width follows the visited share (33%, 29%, 43%); the filters show their places;
  removing one updates the counts. The host compares the menu bar it built (labels, shortcuts,
  enabled states) and then clicks **View > Visited**, **Places > Remove visited** and
  **View > All places** in it, reading the app after each: Remove visited runs, the empty
  message shows, and the item is greyed out once nothing is visited. A second window from the
  saved file shows what was left, and a place added there without a country says
  `Somewhere new` and gets the next id.
- **Layout**: the `layout` check asks Lynx where it laid the app out (the `boundingClientRect` UI
  method, which answers once layout is done; a check may return a promise). The host measures with
  the window at its own 440 pixels, where the app fills it, and again after widening it to 1400
  (`setSize`), where the app is a 560-pixel column centered at 420. The browser lays the web build
  out the same way.

- **Huddle** ([huddle-smoke.js](../../packages/universal/tests/smoke/huddle-smoke.js),
  [huddle-probe.ts](../../packages/universal/tests/smoke/huddle-probe.ts)): the smoke run
  builds the web app with its server, starts the server with Bun and opens two windowless windows
  on it. The first shows the three channels from the server and takes a name; a tap on a channel
  follows its `<a route-to>` to `/channels/general`, which loads two messages; a message sent from
  there reaches the server and shows, and the field empties. The second window, started at
  `/channels/general`, shows that message. A message the script posts to the server, as a browser
  would, then reaches both windows by itself (live data), and the back link shows the list again
  with that message as the channel's preview and `3 channels · 6 messages`. The script also
  watches what each page asks the host's network for: each window's live data went over a socket
  to `/_aw/live`, and neither asked for a streamed live response.
- **The universal starters** ([tasks-probe.ts](../../packages/universal/tests/smoke/tasks-probe.ts),
  [notes-probe.ts](../../packages/universal/tests/smoke/notes-probe.ts)): the smoke run writes both
  from `auwla-create`'s templates, as a person gets them. In the tasks app a typed task joins the
  top and the field empties, ticking it shows Clear done, the filters count and select, and a
  second window shows what the first saved. The notes app runs on its own built server: the notes
  arrive (none yet), an empty note shows the server's refusal, and a note added, ticked and
  deleted goes through the server and back through the live read. Its window title is
  `Loading…` until the notes arrive, as every value still loading is.

- The styles fixture ([styles](../../packages/universal/tests/fixtures/styles/App.auwla)) checks itself: colors that classes and styles give and
  take, and movements that go on while their element is restyled. It says `right` or what is wrong in lines on the page, so a phone can run it too.
- The phone fixture ([phone](../../packages/universal/tests/fixtures/phone)) is a page laid out around
  a phone's bars: the host gives it their sizes, then new ones as if the phone was turned, and the
  check measures where Lynx puts each part. It also reads a `.native.ts` file.

The [unit tests](../../packages/universal/tests/lynx) check the tree's classes, moves, subtree
removal and reinsertion, events, `setValue`, the text rule, inline styles, the image element, a
menu item's `select` and the CSS translation against a fake element API, and the saved-values
backend's reads, reported changes and startup data.

Lynx's web renderer (`@lynx-js/web-core`, with the plugin's `web` environment) draws the same
bundles in a browser. The travel list drawn that way matched the browser build: pictures,
gradients, shadows, the inherited font and the badge over the picture.

A passing run still logs Lynxtron's extension, timing and thread shutdown messages, and the todo
app logs a few `target view not found` lines while the host closes. Physical pointer and keyboard
input, keyboard shortcuts pressed in a real window, focus, accessible roles, and Windows and macOS
runs of these checks are pending. The todo app and Huddle run in Lynx Explorer on Android over USB, and
the two starters as [Android apps](#the-android-app). SVG stays in a browser compatibility test.
