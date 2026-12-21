# Lynx renderer experiment

The [Lynx experiment](../experiments/universal-lynx/package.json) runs the shared apps in a
Lynxtron desktop window. It compiles the same `.auwla` files as the web build:

| App | Files |
| --- | --- |
| Counter | [App.auwla](../packages/universal/tests/fixtures/counter/App.auwla), [Counter.auwla](../packages/universal/tests/fixtures/counter/Counter.auwla) |
| Todo | [App.auwla](../packages/universal/tests/fixtures/todo/App.auwla), [TodoRow.auwla](../packages/universal/tests/fixtures/todo/TodoRow.auwla) |
| Travel list | [App.auwla](../packages/universal/tests/fixtures/places/App.auwla), [PlaceCard.auwla](../packages/universal/tests/fixtures/places/PlaceCard.auwla), [places.ts](../packages/universal/tests/fixtures/places/places.ts) |

The todo app adds, finishes, filters, deletes and clears tasks, and saves them with `storage`
([saved values](#saved-values)). It uses a keyed list that reorders, a condition, component
`<style>` blocks and a `<head>` whose title follows the number of open tasks.

The travel list, Wanderlist, is the designed one: illustrated place cards (`Image`), a progress
bar (`View`'s `style`), a segmented filter, a field pinned to the bottom, and the window's
**View** and **Places** menus ([window menus](#window-menus)). It fills a narrow window, and in a
wide one, such as a maximized window, it stays a 560-pixel column in the middle (`max-width` and
auto margins on `.app`), the same on the web. It saves its places with
`storage`. Its pictures are original illustrations in `images/`.

The experiment keeps its Lynx dependencies outside the Auwla workspace. It uses
[Lynx's Element API](https://lynxjs.org/next/guide/scripting-runtime/main-thread-runtime) for
elements, events and classes, and follows the
[vanilla Lynx example](https://www.npmjs.com/package/%40lynx-example/vanilla) for its toolchain.

## Run on Windows

Use Bun and Node 24 for this experiment. The pinned Lynx script runtime declares support through
Node 24. On a fresh checkout, install the workspace and build the packages the build reads.

```powershell
bun install --frozen-lockfile
bun run --cwd packages/runtime build
bun run --cwd packages/compiler build
bun run --cwd packages/jsx-plus build
```

Build the apps and run their checks from the repository root.

```powershell
npm --prefix experiments/universal-lynx ci
npm --prefix experiments/universal-lynx run build
npm --prefix experiments/universal-lynx run smoke
```

Open an app in a desktop window:

```powershell
npm --prefix experiments/universal-lynx start                     # the todo app
npm --prefix experiments/universal-lynx start -- --app counter    # the counter
npm --prefix experiments/universal-lynx start -- --app places     # the travel list
npm --prefix experiments/universal-lynx start -- --data-dir saved # keep saved values in .\saved
```

Each app keeps what it saves in `<app>.storage.json`, in Lynxtron's data folder for the app
(`app.getPath('userData')`) unless `--data-dir` names another. Delete the file to start over.

The smoke test opens each app in Lynxtron's windowless mode and checks the results the engine
returns. See the [LynxWindow options](https://lynxjs.org/lynxtron/api/%40lynx-js/lynxtron/interface.lynxwindowconstructoroptions).

## How an app reaches Lynx

| Step | File | What it does |
| --- | --- | --- |
| Compile | [build/build-apps.ts](../experiments/universal-lynx/build/build-apps.ts) | Compiles each app with [`universalNativeLanguage`](../packages/universal/src/native.ts) and the experiment's runtime module, into `.auwla/<app>/`, and copies the files its modules import as they are (`places.ts`, `images/`). |
| Translate CSS | [build/lynx-css.ts](../experiments/universal-lynx/build/lynx-css.ts) | Rewrites each module's scoped CSS for Lynx and writes it beside the module, which imports it. |
| Bundle | [rsbuild.config.ts](../experiments/universal-lynx/rsbuild.config.ts) | One Lynx bundle per app: `dist/counter.bundle`, `dist/todo.bundle`, `dist/places.bundle`. Pictures go inside the bundle as data URLs: a bundle is one file the host loads or a phone downloads, with no server beside it for pictures. |
| Run | [desktop.js](../experiments/universal-lynx/desktop.js) | Opens the window with the app's saved values, sets its title and menu bar from the app, writes what the app saves, and checks the results in `--probe` mode. |

The native language lowercases each bare built-in tag: `<View>` reaches the compiler as `view`,
`<TextInput>` as `textinput`, and a `<head>`'s `<Menu>` as `menu`. The compiler treats it as an element, so the output is Auwla's
ordinary client output: templates, text writes, `className` and `value` writes, attribute writes,
event sites (`onPress` becomes `press`), keyed lists, conditions and the head.

## The runtime on Lynx

[native-runtime.ts](../experiments/universal-lynx/src/native-runtime.ts) is the compiled code's
runtime module. It re-exports Auwla's client runtime and replaces only template cloning, so
compiled templates become native nodes.

[native-tree.ts](../experiments/universal-lynx/src/native-tree.ts) gives the runtime the part of
the DOM it uses, on top of Lynx's element tree. The runtime's own code then runs unchanged on
desktop: state, listeners and their batches, attribute writes, lists, conditions, cleanup and
the head.

- **Native elements** own a Lynx element. [elements.ts](../experiments/universal-lynx/src/elements.ts)
  gives each built-in its element and events:

  | Built-in | Lynx element | Events |
  | --- | --- | --- |
  | `View` | `view` | |
  | `Text` | `text`, with a raw text child the label updates in place | |
  | `Pressable` | `view` | `press` from `tap` |
  | `TextInput` | `input`, its text set with `setValue` | `changetext` from `input` (`detail.value`), `submit` from `confirm`, after which the input takes the focus back, as a browser's does |
  | `ScrollView` | vertical `scroll-view` | |
  | `Image` | `image`: `src`, `fit` as its `mode` (`fill` is `scaleToFill`, `contain` is `aspectFit`, `cover` is `aspectFill`), `alt` as its accessibility label | `load` and `error`, which the checks may read |

- **Logical nodes** exist only in the tree: comments, fragments and the anchors regions and slots
  mark their places with. Lynx's layout never sees them. A native element inserted among them goes
  before the next native sibling.
- **Head elements** (`title`, `meta`, `link`, and the window menu's `menu` and `menuitem`) are
  logical too. The runtime's head store reads them. A menu item's `select` listeners run when the
  head store fires `select` on it (`dispatchEvent`).
- **Inline styles.** `style`, written as an attribute or through the runtime's `element.style`
  (its `cssText`, `setProperty` and `removeProperty`), becomes the Lynx element's inline styles
  (`__SetInlineStyles`).
- **Moves.** A view that moves keeps its Lynx element and everything in it. A removed view's
  native children leave their Lynx parents innermost first, before the view leaves its own, so
  Lynx never destroys a view that still holds children. The node keeps its children in the tree
  and gets them back natively if the runtime inserts it again. A list that empties at once reads
  its anchor's `parentElement` and replaces the parent's children in one call.
- **Events.** The runtime adds its batched listener with `addEventListener`, as on a DOM element.
  The tree registers the Lynx listener behind it, runs the listeners inside the app's runtime and
  flushes the element tree. An event that reaches a view off the page, or a disabled one, does
  nothing.
- **Text** shows only inside `<Text>`. Text written anywhere else stops with a message saying so.

The Lynx page uses one Auwla runtime per app, with a synchronous scheduler, so a handler's writes
are in the tree before the flush. PrimJS uses a local `queueMicrotask` fallback for Auwla's
recovery hooks. The compiler and runtime packages have no Lynx dependencies.

## Styles

Components style the built-ins with ordinary `<style>` blocks (`elements.md`, "Styling"). Lynx
CSS has class, id, type and combinator selectors, but no attribute selectors and no `:where`
([Lynx selectors](https://lynxjs.org/api/css/selectors)). So on Lynx:

- each scope attribute `data-aw-s-<hash>` becomes the class `aw-s-<hash>`, and the build rewrites
  each scoped selector `:where([data-aw-s-<hash>])` to `.aw-s-<hash>`;
- `:disabled` becomes `.aw-disabled`, the class a disabled element gets;
- `body` and `html` become `page`, Lynx's root element.

Two Lynx options, both off by default, give the CSS a browser's behavior. The build sets them on
each bundle's template plugin (`rsbuild.config.ts`, `TEMPLATE_CSS_OPTIONS`), because the vanilla
Lynx plugin has no option for them:

- `enableCSSInheritance`, with `customCSSInheritanceList` naming the properties CSS itself
  inherits: text inherits `font-family`, `color`, `font-size` and the others, so a font set on the
  page reaches every label. Lynx's default list also inherits `text-decoration`, which a browser
  never does.
- `enableCSSInvalidation`: a class change restyles the descendants a rule selects through it, so
  finishing a task strikes its title at once (`.row.done .title`).

When a rule stops matching, a browser falls back to the property's initial value; Lynx keeps the
value the rule gave until another rule sets it. A reopened task kept its strike, since nothing but
`.row.done .title` sets `text-decoration`. The page loads
[initial-values.css](../experiments/universal-lynx/src/initial-values.css) first: it gives the
elements the built-ins make the initial `text-decoration`, `opacity` and `background-color`.
A type selector weighs less than any class, so authored rules always win over it.

Lynx knows fonts by name, so a font list names the system fonts before the generic names a
browser understands: `"Segoe UI", "Helvetica Neue", system-ui, sans-serif`.

An element's Lynx classes are its scope classes, its authored `class`, then `aw-disabled` while
it is disabled. The scope class counts for one class of specificity, where `:where` counts for
none, so a scoped rule weighs slightly more on Lynx than in a browser. Between two scoped rules,
order and weight stay as written.

## One copy of the app per bundle

Lynx builds each entry twice, once for each thread, and puts both builds in the bundle. Only the
main thread runs the app; the background thread forwards messages to the host. Each entry
([todo-page.ts](../experiments/universal-lynx/src/todo-page.ts)) names the app only inside the
main thread's branch:

```ts
if (__MAIN_THREAD__) {
  renderPage({ name: 'todo', App, checks: { exercise: exerciseTodos, reopened: reopenedTodos } });
}

if (__BACKGROUND__) {
  forwardMessages('todo');
}
```

The Lynx plugin replaces the two flags with `true` or `false` in each build. The experiment's
`package.json` declares its modules free of side effects apart from CSS (`"sideEffects":
["*.css"]`), so the background build leaves out the app, the native tree and Auwla's runtime
instead of keeping modules it never runs.

| Bundle | Both threads holding the app | Main thread only |
| --- | --- | --- |
| `counter.bundle` | 130.5 kB | 79.9 kB |
| `todo.bundle` | 205.4 kB | 131.0 kB |
| `places.bundle` | | 315.6 kB, of which the seven pictures are about 173 kB |

The todo figure includes saving its tasks: `storage` and the runtime's `$effect` code. The same
todo app built for the web is 83.2 kB of JavaScript and 2.9 kB of CSS (26.3 kB and 0.7 kB
gzipped).

A desktop app also ships its host. Lynxtron 0.0.34's Linux x64 runtime, the devtools build the
experiment installs, is 84 MB on disk and 32 MB compressed. Electron 45.8.2's Linux x64 release
is 275 MB on disk and a 124 MB download (158.6 MB for Windows x64). These are runtime sizes
before an installer; measured on 2026-12-21.

## Saved values

`storage` ([storage.ts](../packages/universal/src/storage.ts)) gives every renderer the same
synchronous API: `get(key, fallback)`, `set(key, value)`, `remove(key)` and `has(key)`. Values are
saved as JSON text, and `set` refuses a value JSON would change, such as a `Date`. In a browser
the text lives in `localStorage`, under keys starting with `auwla:`.

A Lynx page can't read a file, and a question to the host would only be answered later. So the
host reads the app's file before it loads the page and passes the saved values with the page's
startup data (`window.loadFile(bundle, { data: { storage } })`):

1. On the main thread, `renderPage` installs a backend over those values
   ([host-storage.ts](../experiments/universal-lynx/src/host-storage.ts)) before the app mounts,
   so the app's first `storage.get` already sees them.
2. Reads come from that memory copy. Each write changes it at once and sends a `storage-change`
   message, which the background thread forwards to the host. A write that changes nothing sends
   nothing.
3. The host ([desktop.js](../experiments/universal-lynx/desktop.js)) applies the change and
   writes the whole file, first to `<app>.storage.json.tmp` and then over the old file, so a crash
   mid-write leaves the previous file whole.

A change made just before the window closes can be lost if its message hasn't reached the host.
The whole store is loaded at every start, so it suits settings and small lists.

## Window menus

A `<head>`'s `<Menu>` and `<MenuItem>` become the window's menu bar
([elements](elements.md#window-menus)). Lynx has no document head, so the runtime gives the
page's head target the menus as data (`showMenus`, `HeadMenu` in `wiki/compiler/head.md`), with
menus of the same label combined and each item's label, shortcut, disabled state and id:

1. The target ([head.ts](../experiments/universal-lynx/src/head.ts)) sends them as a
   `window-menu` message when they change, which the background thread forwards to the host.
2. The host builds the menu bar with Lynxtron's `Menu.buildFromTemplate` and
   `Menu.setApplicationMenu`: a shortcut becomes the item's accelerator, a disabled item is
   greyed out. With no menus left, the host's own menu bar shows again.
3. A click sends the item's id to the page's main thread through the page's data
   (`window.updateMetaData`, `menuSelect`). The page runs it with `selectHeadMenuItem` inside the
   app's runtime ([mount-app.ts](../experiments/universal-lynx/src/mount-app.ts)), which fires
   `select` on the item and runs its `onSelect`, then flushes the element tree.

The menu bar is the application's: on Windows and Linux each window shows it, and on macOS it is
the bar at the top of the screen, whose first menu macOS names after the app.

## The window title

The app's `<head>` sets the window's title. Lynx has no document head, so the page gives the
application runtime a head target ([head.ts](../experiments/universal-lynx/src/head.ts),
`setHeadTarget` in `wiki/compiler/head.md`). The runtime works out the winning tags as it does in
a browser, and the target sends the title through the background thread
([page.ts](../experiments/universal-lynx/src/page.ts)) to the host, which calls
`window.setTitle`. With no `<head>`, the window keeps its default title, `Auwla`.

## Try a bundle on Android

Install Lynx Explorer using the [official Android quick start](https://lynxjs.org/guide/start/quick-start.html),
and put the phone on the same Wi-Fi as the PC. Then build, serve and show a QR code with one
command:

```powershell
npm --prefix experiments/universal-lynx run phone                      # the todo app
npm --prefix experiments/universal-lynx run phone -- --app counter     # the counter
npm --prefix experiments/universal-lynx run phone -- --app places      # the travel list
```

Scan the code with Lynx Explorer, or type the URL printed under it into **Enter Card URL**.
[phone.js](../experiments/universal-lynx/phone.js) serves `dist/` on port 3000 on every network
adapter and puts the PC's likeliest Wi-Fi address in the code. A PC with virtual adapters (WSL,
Hyper-V, VirtualBox) has other addresses too; the script lists them, and `-- --ip <address>`
uses one of them. Windows asks once whether Node.js may accept connections; allow it on private
networks. In the standard Android Studio emulator, use `http://10.0.2.2:3000/todo.bundle`.

If the PC's firewall blocks the phone (Windows treats a public network that way), connect the
phone by USB with USB debugging on, run `adb reverse tcp:3000 tcp:3000` from Android's
platform-tools, and open `http://localhost:3000/todo.bundle` in Explorer instead.

Lynx Explorer is a test shell, not the desktop host: it has no window title or menu bar, and
nothing it saves outlasts the app. `storage` keeps an app's changes in memory until Explorer
closes. The page sends its messages only through Lynxtron's `bridge.send`, and drops them on a
host whose `bridge` has none.

## What the experiment verifies

The smoke test passes on Linux x64 with Lynxtron 0.0.34, in windowless mode. A windowless host
delivers no input, so each check delivers a tap, keystroke or Enter to its element the way Lynx
does (`NativeNode.dispatchNative`, with the same event data). From there everything is the app's
real path, and the checks read what Lynx holds: raw text, element ids, child order and classes.

- **Counter** ([counter-probe.ts](../experiments/universal-lynx/src/counter-probe.ts)): two
  independent counters, labels updated in their existing raw text, a disabled button that ignores
  presses and has `aw-disabled`, and the first counter toggled off and back at zero in its place.
- **Todo** ([todo-probe.ts](../experiments/universal-lynx/src/todo-probe.ts)): typing enables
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
- **Travel list** ([places-probe.ts](../experiments/universal-lynx/src/places-probe.ts)): every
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

The [unit tests](../experiments/universal-lynx/tests) check the tree's classes, moves, subtree
removal and reinsertion, events, `setValue`, the text rule, inline styles, the image element, a
menu item's `select` and the CSS translation against a fake element API, and the saved-values
backend's reads, reported changes and startup data.

Lynx's web renderer (`@lynx-js/web-core`, with the plugin's `web` environment) draws the same
bundles in a browser. The travel list drawn that way matched the browser build: pictures,
gradients, shadows, the inherited font and the badge over the picture.

A passing run still logs Lynxtron's extension, timing and thread shutdown messages, and the todo
app logs a few `target view not found` lines while the host closes. Physical pointer and keyboard
input, keyboard shortcuts pressed in a real window, focus, accessible roles, and Windows and macOS
runs of these checks are pending. The todo app runs in Lynx Explorer on Android over USB; iOS is
pending. SVG stays in a browser compatibility test.
