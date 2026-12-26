# Universal components

Branch `prototype/universal-elements` starts from `main` at `f0454a68`.
The web prototype and its TypeScript content mapper live in
`packages/universal`. The web build and the [Lynx desktop build](lynx.md)
compile the same two apps:

| App | Files | What it shows |
| --- | --- | --- |
| Counter | [App.auwla](../packages/universal/tests/fixtures/counter/App.auwla), [Counter.auwla](../packages/universal/tests/fixtures/counter/Counter.auwla) | Two independent counters and a toggle that remounts the first. |
| Todo | [App.auwla](../packages/universal/tests/fixtures/todo/App.auwla), [TodoRow.auwla](../packages/universal/tests/fixtures/todo/TodoRow.auwla) | Add, finish, filter, delete and clear tasks, with the open count in the title. The tasks are saved between runs. |
| Travel list | [App.auwla](../packages/universal/tests/fixtures/places/App.auwla), [PlaceCard.auwla](../packages/universal/tests/fixtures/places/PlaceCard.auwla) | Wanderlist: illustrated place cards, a progress bar, a segmented filter, and View and Places window menus. The places are saved between runs. |

## What you write

**Option B** gives Auwla built-in components with PascalCase names. Write
`<View>`, `<Text>`, `<TextInput>`, `<ScrollView>` and `<Image>`
directly in a `.auwla` file without UI imports or platform checks, and
`<Menu>` and `<MenuItem>` inside a `<head>` for the window's menus. Lowercase `<view>`
and `<text>` keep their SVG meaning. Style them with a component's `<style>`
block and `class`, as any Auwla markup.

```tsx
export function Greeting({ name }: { name: string }) {
  <style>
    .card { padding: 12px; border-radius: 8px; }
  </style>

  return (
    <View class="card">
      <head>
        <title>"Hello, {name}"</title>
      </head>
      <Text>"Hello, {name}"</Text>
    </View>
  )
}
```

The author chooses a container and a text label. The project supplies the
target. The web build uses `div` and `span`, updates the label when `name`
changes and sets the page title. The Lynx build uses native views and text,
and sets the window title.

### Saving values

`storage` saves small values between runs, with the same code on every
target. Reads are synchronous, so saved values are there at the first render.

```tsx
import { storage } from '@auwla/universal/storage';

export function App() {
  // The saved tasks, or an empty list on the first start.
  let todos = storage.get<Todo[]>('todos', []);

  // Save every change.
  $effect(() => {
    storage.set('todos', todos);
  });
}
```

| Call | What it does |
| --- | --- |
| `storage.get(key, fallback)` | The saved value, or `fallback` when nothing is saved. |
| `storage.set(key, value)` | Saves a JSON value. Throws for one JSON would change, such as a `Date`, a `Map` or `NaN`. |
| `storage.remove(key)` | Forgets the key. |
| `storage.has(key)` | Whether something is saved under the key. |

The web keeps the values in `localStorage`, under keys starting with
`auwla:`. The desktop host keeps them in a file of its own
([saved values](lynx.md#saved-values)). A server render has no saved values;
read them in an `$effect` there.

## Decisions

| Status | Direction |
| --- | --- |
| Chosen | Built-in universal components such as `<View>` and `<Text>`, without imports. |
| Chosen | Keep platform behavior separate so another renderer can be added later. |
| Chosen | Preserve existing HTML and SVG behavior. |
| Chosen | Style built-ins with Auwla's own `<style>` blocks and `class` ([styling](elements.md#styling)). |
| Chosen | On the desktop, a component's `<head>` title is the window's title. |
| Chosen | `storage` saves values with one synchronous API on every target ([saved values](#saving-values)). |
| Chosen | Window menus live in `<head>`, beside the title: `<Menu>` and `<MenuItem>` ([window menus](elements.md#window-menus)). A browser leaves them out. |
| Implemented | Local and imported components take precedence over built-ins with the same name. |
| Implemented | Web and Lynx desktop (Lynxtron) run the counter, the todo app, the travel list and Huddle from the same files. |
| Prototype | A Vite project opts in with `universal: true`, which also builds its Lynx bundle; `auwla desktop`, `auwla phone` and `auwla android` run it ([native target](lynx.md#use-it-in-an-app)). `onChangeText` and `onSubmit` are provisional names. |
| Prototype | The TypeScript mapper checks built-in props and offers attribute completion in configured projects. |
| Open | Further components (lists that virtualize, a picker), `onLoad` for `Image`, focus and keyboard shortcuts in a real window, accessibility on native hosts, and completion for partial built-in tag names. |

## Run the apps on the web

From the repository root, with workspace dependencies installed, run

```powershell
bun run --cwd packages/universal/tests/fixtures/todo vite
bun run --cwd packages/universal/tests/fixtures/counter vite
bun run --cwd packages/universal/tests/fixtures/places vite
```

Open the local URL Vite prints. In the todo app, type a task and press Enter,
tick it off, and switch between All, Active and Done; the tab's title follows
the number of open tasks. Reload the page and the tasks are as you left them. In the counter, press **Increment** until the count
stops at 3, and press **Toggle first counter** twice to remount the first
counter at zero while the second keeps its count. In the travel list, add
`Lisbon, Portugal`, mark places visited and watch the bar fill, and switch
between All, To visit and Visited.

Huddle, the chat app, has a server. Build it and start the server:

```powershell
bun run huddle:build
bun run huddle:start
```

Open `http://localhost:3000` in two tabs, pick a name, open a channel and send
a message: it shows in both tabs. The page arrives rendered by the server, and
links between the channel list and a channel are Auwla's `<a route-to>`.

[Run them on the desktop](lynx.md#run-on-windows) with Lynxtron. The SVG
compatibility case lives in a separate
[web regression fixture](../packages/universal/tests/fixtures/counter/WebChecks.auwla).

Each app's `tsconfig.json` enables the universal TypeScript mapper. Build
the JSX+ tooling once after a fresh checkout and run the checker with

```powershell
bun run --cwd packages/jsx-plus build
bun run tsc -p packages/universal/tests/fixtures/todo --runExternalCode
```

## Reading order

1. [Components and types](elements.md) covers the built-ins, their props, window menus, styling and name conflicts.
2. [Renderer boundaries](renderers.md) explains which decisions belong to the target and how to keep host APIs separate.
3. [Prototype plan](plan.md) lists the checks and what remains unverified.
4. The guide for people building native apps is in [verse/](../verse/README.md), apart from `docs-next`. [Native target](lynx.md) covers the package, `universal: true`, the desktop build, the native tree, styles, bundle sizes, saved values, the window title and menus, phones and the smoke tests.
5. [Native APIs](native-apis.md) lists what an app will be able to ask a phone or a PC for, and in which order to build it.
6. [`window`, `document` and `navigator`](window.md) says where each of them is made, and how to add a name.
7. [HTML tags](html-elements.md) says how `<main>`, `<h1>`, `<button>` and a `<form>` become native elements.
8. [Long lists](virtualize.md) keeps an idea for later: `virtualize` in core, so that only the rows near the screen are made, in a browser too. Native hosts have it with Lynx's list.
9. **[Lynx's two style engines](lynx-style-engines.md)**: read it before you change a setting of Lynx's engine or take a new version of Lynx. It has what broke when we did, and all that has to be checked first, on a phone and on the desktop.

An app that starts slowly or freezes on Android writes down why, in `.auwla/app-report.txt`:
[how to read it](lynx.md#read-how-the-app-starts-and-why-it-froze).

Use the existing [Auwla authoring rules](../wiki2/syntax.md) and
[project ground rules](../wiki/rules.md).
