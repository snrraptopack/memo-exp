# Lynx renderer experiment

The [Lynx experiment](../experiments/universal-lynx/package.json) runs the shared apps in a
Lynxtron desktop window. It compiles the same `.auwla` files as the web build:

| App | Files |
| --- | --- |
| Counter | [App.auwla](../packages/universal/tests/fixtures/counter/App.auwla), [Counter.auwla](../packages/universal/tests/fixtures/counter/Counter.auwla) |
| Todo | [App.auwla](../packages/universal/tests/fixtures/todo/App.auwla), [TodoRow.auwla](../packages/universal/tests/fixtures/todo/TodoRow.auwla) |

The todo app adds, finishes, filters, deletes and clears tasks. It uses every built-in, a keyed
list that reorders, a condition, component `<style>` blocks and a `<head>` whose title follows the
number of open tasks.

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

Build both apps and run their checks from the repository root.

```powershell
npm --prefix experiments/universal-lynx ci
npm --prefix experiments/universal-lynx run build
npm --prefix experiments/universal-lynx run smoke
```

Open an app in a desktop window:

```powershell
npm --prefix experiments/universal-lynx start                     # the todo app
npm --prefix experiments/universal-lynx start -- --app counter    # the counter
```

The smoke test opens each app in Lynxtron's windowless mode and checks the results the engine
returns. See the [LynxWindow options](https://lynxjs.org/lynxtron/api/%40lynx-js/lynxtron/interface.lynxwindowconstructoroptions).

## How an app reaches Lynx

| Step | File | What it does |
| --- | --- | --- |
| Compile | [build/build-apps.ts](../experiments/universal-lynx/build/build-apps.ts) | Compiles each app with [`universalNativeLanguage`](../packages/universal/src/native.ts) and the experiment's runtime module, into `.auwla/<app>/`. |
| Translate CSS | [build/lynx-css.ts](../experiments/universal-lynx/build/lynx-css.ts) | Rewrites each module's scoped CSS for Lynx and writes it beside the module, which imports it. |
| Bundle | [rsbuild.config.ts](../experiments/universal-lynx/rsbuild.config.ts) | One Lynx bundle per app: `dist/counter.bundle`, `dist/todo.bundle`. |
| Run | [desktop.js](../experiments/universal-lynx/desktop.js) | Opens the window, sets its title from the app and checks the results in `--probe` mode. |

The native language lowercases each bare built-in tag: `<View>` reaches the compiler as `view`,
`<TextInput>` as `textinput`. The compiler treats it as an element, so the output is Auwla's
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

- **Logical nodes** exist only in the tree: comments, fragments and the anchors regions and slots
  mark their places with. Lynx's layout never sees them. A native element inserted among them goes
  before the next native sibling.
- **Head elements** (`title`, `meta`, `link`) are logical too. The runtime's head store reads them.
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

## The window title

The app's `<head>` sets the window's title. Lynx has no document head, so the page gives the
application runtime a head target ([head.ts](../experiments/universal-lynx/src/head.ts),
`setHeadTarget` in `wiki/compiler/head.md`). The runtime works out the winning tags as it does in
a browser, and the target sends the title through the background thread
([page.ts](../experiments/universal-lynx/src/page.ts)) to the host, which calls
`window.setTitle`. With no `<head>`, the window keeps its default title, `Auwla`.

## Try a bundle on Android

After building, serve the bundles on a network both devices can reach.

```powershell
npm --prefix experiments/universal-lynx run preview -- --host 0.0.0.0 --port 3000 --strict-port
```

Install Lynx Explorer using the [official Android quick start](https://lynxjs.org/guide/start/quick-start.html).
In **Enter Card URL**, use `http://<your-PC-LAN-IP>:3000/todo.bundle` or `.../counter.bundle`.
In the standard Android Studio emulator, use `10.0.2.2` for the host. The window title has no
counterpart in Lynx Explorer. Running the bundles in an Android host is pending.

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

The [unit tests](../experiments/universal-lynx/tests) check the tree's classes, moves, subtree
removal and reinsertion, events, `setValue`, the text rule and the CSS translation against a fake
element API.

A passing run still logs Lynxtron's extension, timing and thread shutdown messages, and the todo
app logs a few `target view not found` lines while the host closes. Physical pointer and keyboard
input, focus, accessible roles, Windows and macOS runs of these checks, Android and iOS are
pending. SVG stays in a browser compatibility test.
