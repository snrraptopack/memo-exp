# Devtools

`packages/devtools` is an Auwla app of its own that lies over the page, in development only. An app starts it with `startDevtools()` under
`import.meta.env.DEV` ([how to use it](../packages/devtools/README.md)).

## What it does

- **Turn it on** with the button in the corner or `Alt A`. `Esc` clears what is picked, and then turns it off.
- **Pick a part of the page.** One click picks. Then the page has its clicks and its typing again, and the panel follows what it does, until
  `V` picks another part. The panel shows the component that made the part, its source line with "Open in editor", its props, what it reads,
  and the controls on the page that can change it.
- **Record.** Each *turn* begins at an event the page listens to, or at a change that no event started: a server's answer, a timer. It ends when
  the page's update finishes, or goes quiet after the server's answers. It holds what started it, the state that changed, the components that ran
  again, the server calls and live updates, and what the page shows differently. The recording can be copied as text.
- **Server.** The requests and live updates, each with the live reads it refreshed, and a hint for a write that announced no keys.

## How it is made

| File | What it does |
| --- | --- |
| `index.ts` | Puts a host element on the page, renders into its shadow root, mounts the app in an application runtime of its own |
| `Devtools.tsx`, `theme.ts` | The button, the outlines and the panel, and their styles |
| `page.ts` | What the page tells of itself, kept until the page is done |
| `record.ts`, `places.ts` | Turns, and where the parts of the page were last seen |
| `inspect.ts` | What the panel shows of a picked part |
| `server.ts` | What the page and its server say to each other |
| `changers.ts`, `sites.ts`, `describe.ts` | What can change a part, and the words for where a site writes |
| `scripts/bundle.ts` | Builds all of it into one file, `dist/index.js` |

- **They take no part in the page.** The runtime keeps some things once for a whole page: how deep it is in the app's listeners, when something
  was last written, which objects other code may have changed. And the compiler looks at an app as a whole. So the devtools are published ready
  built, with a copy of the runtime that is theirs alone. Only `@auwla/runtime/hot`, the page's own records, stays an import. The page's styles
  never reach them either.
- **They look at the page only when it is done.** The runtime tells of a write, a render, an update or a request in the middle of the page's
  work. `page.ts` only keeps these facts, and hands them over in the next animation frame, or before the next event that a recording sees.
- **They cost the page little.** An update of the page reads the notes of the picked part again; a scroll only moves the outlines. A recording
  reads every noted site at each turn, so it compares the plain values, puts only what changed into words, and measures where the parts are while
  the page is idle. Whatever they read from the page is marked as a handle (`markHandle`), so their runtime never searches it for changes.
- **Only `Devtools.tsx` is compiled.** The other files hold no state, and stay plain JavaScript.
- **They never run the app's code.** What the page shows is read from the page. Each noted site is read before and after a turn, so a property such
  as a field's value counts too, which a DOM observer would miss.
- **What the runtime tells** comes from `@auwla/runtime/hot`: the component at a node, its props and source, the sites that the compiler noted
  with what each reads, and each write, render and commit ([the project](compiler/project.md)). Requests and live updates come through the
  sink `Symbol.for('auwla:diagnostics:v1')`, without their contents.
- **All of it is development only.** Production output and the runtime's production paths do not change.

Tests: `bun run test` in `packages/devtools`.
