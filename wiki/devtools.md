# Devtools

`packages/devtools` is an Auwla app of its own that lies over the page, in development only. An app starts it with `startDevtools()` under
`import.meta.env.DEV` ([how to use it](../packages/devtools/README.md)).

## What it does

- **Turn it on** with the button in the corner or `Alt A`. `Esc` clears what is picked, and then turns it off.
- **Pick a part of the page.** The panel shows the component that made it, its source line with "Open in editor", its props, what it reads, and
  the controls on the page that can change it.
- **Record.** Each *turn* begins at an event the page listens to, or at a change that no event started: a server's answer, a timer. It ends when
  the page's update finishes, or goes quiet after the server's answers. It holds what started it, the state that changed, the components that ran
  again, the server calls and live updates, and what the page shows differently. The recording can be copied as text.
- **Server.** The requests and live updates, each with the live reads it refreshed, and a hint for a write that announced no keys.

## How it is made

| File | What it does |
| --- | --- |
| `index.ts` | Puts a host element on the page, renders into its shadow root, mounts the app in an application runtime of its own |
| `Devtools.tsx`, `theme.ts` | The button, the outlines and the panel, and their styles |
| `record.ts` | Turns |
| `server.ts` | What the page and its server say to each other |
| `changers.ts`, `sites.ts`, `describe.ts` | What can change a part, and the words for where a site writes |

- **The page's updates and the devtools' never share a batch**, and the page's styles never reach them.
- **They never run the app's code.** What the page shows is read from the page. Each noted site is read before and after a turn, so a property such
  as a field's value counts too, which a DOM observer would miss.
- **What the runtime tells** comes from `@auwla/runtime/hot`: the component at a node, its props and source, the sites that the compiler noted
  with what each reads, and each write, render and commit ([the project](compiler/project.md)). Requests and live updates come through the
  sink `Symbol.for('auwla:diagnostics:v1')`, without their contents.
- **All of it is development only.** Production output and the runtime's production paths do not change.

Tests: `bun run test` in `packages/devtools`.
