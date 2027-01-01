# Devtools

`packages/devtools` is an Auwla app of its own that lies over the page, in development only. An app starts it with `startDevtools()` under
`import.meta.env.DEV` ([how to use it](../docs/devtools.md)). It is made for work with a coding agent: what a person points at or does on the
page becomes a report that says where the code is, what it holds and what happened.

## What it does

- **One card in a corner.** A bar with Select, Observe, Show and close, and a panel with three views. It is dragged to another corner, which
  `localStorage` keeps, and goes to the other side when it would lie over the part that is picked.
- **Select.** While it is on, each click picks a part, and the app hears neither the click nor the press before it. The panel shows the component
  with its file and line and those around it, what the part shows, what the component holds, its props and server data, the controls that can
  change it, and the element as it looks. Each place opens in the editor.
- **Observe.** A *reaction* begins at an event the page listens to, at a link, or at a change that no event started: a live update, a timer. It
  ends when the page was quiet for a moment and its requests are answered. It tells, in the order of cause and effect, what was done, where the
  page went, what the server was asked and answered, which state changed from what to what, and what the page shows differently.
- **Server.** The requests and live updates with their contents, each with the live reads it refreshed, and a hint for a write that announced no
  keys.
- **The report.** The picked parts, each with what the person wants there, the reactions, and errors of the page, as Markdown. A part without a
  note is replaced by the next one that is picked; one with a note stays.

## How it is made

| File | What it does |
| --- | --- |
| `index.ts`, `settings.ts` | Puts a host element on the page, renders into its shadow root, mounts the app in an application runtime of its own |
| `Devtools.tsx`, `corner.ts`, `theme.ts` | The card, the outlines on the page, the keys, and the styles |
| `Selected.tsx`, `Observed.tsx`, `Traffic.tsx`, `Value.tsx` | The three views, and a value that opens |
| `report.ts` | The Markdown |
| `page.ts` | What the page tells of itself, kept until the page is done |
| `observe.ts`, `reading.ts`, `places.ts` | Reactions, what the page shows before and after one, and where its parts were last seen |
| `inspect.ts`, `held.ts` | What is said of a picked part and its component |
| `relations.ts`, `changers.ts` | Which controls change what a part shows |
| `server.ts` | What the page and its server say to each other |
| `values.ts`, `sites.ts` | Values and places in words |
| `scripts/bundle.ts` | Builds all of it into one file, `dist/index.js` |

- **They take no part in the page.** The runtime keeps some things once for a whole page: how deep it is in the app's listeners, when something
  was last written, which objects other code may have changed. And the compiler looks at an app as a whole. So the devtools are published ready
  built, with a copy of the runtime that is theirs alone. Only `@auwla/runtime/hot`, the page's own records, stays an import. The page's styles
  never reach them either, and what is typed in them is not heard by the page.
- **They look at the page only when it is done.** The runtime tells of a write, a render, an update or a request in the middle of the page's
  work. `page.ts` only keeps these facts, and hands them over in the next animation frame, or before the next event that is observed.
- **They cost the page little.** An update of the page reads the notes of the picked part again; a scroll only moves the outlines. Observing
  reads every noted site at each reaction, so it compares the plain values, puts only what changed into words, and measures where the parts are
  while the page is idle. Whatever they read from the page is marked as a handle (`markHandle`), so their runtime never searches it for changes.
- **Only the `.tsx` files are compiled.** The other files hold no state, and stay plain JavaScript.
- **They never run the app's code.** What the page shows is read from the page, before and after a reaction, so a property such as a field's
  value counts too, which a DOM observer would miss. A variable is looked at through the function that the compiler noted for it, and its
  getters are not called, but for those of a request or a form, which are the framework's.
- **Values are copies.** An app edits its data in place, so what a component holds is copied while observing, to say later what changed
  (`values.ts`). A copy is bounded in depth and size. A name that says it is secret (`password`, `token`) is never copied.
- **A name is followed to who holds it.** `query` in two components is two states. `relations.ts` follows what a part reads from its component
  outwards to the one that holds the name, then to what that is made from, and looks for listeners that write the same.

What they read comes from a development build, and production output does not change:

- the compiler notes each site with its kind, what it reads and from what, what a listener writes and calls, and its file and line, and for each
  component what it holds, with a way to read it (`packages/compiler/src/core/emit/site-notes.ts`). Lines are those of the file as it is
  written, also for `.auwla`;
- `@auwla/runtime/hot` gives the component at a node, its props, its state and its source, and tells of each write, render and commit
  ([the project](compiler/project.md));
- requests and live updates come through the sink `Symbol.for('auwla:diagnostics:v1')`, with what was sent and answered. The contents go to the
  sink only, never to the console.

Tests: `bun run test` in `packages/devtools`.
