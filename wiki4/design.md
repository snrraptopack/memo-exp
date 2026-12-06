# Design

The approved workflow, and what each step needs. Look and copy follow the canvas; colours and
type follow the website (`website/src/theme.auwla`): paper `#f4f1ea`, ink `#33241e`, accent
`#a43812`, Geist and a monospace stack.

## The workflow

1. **Turn it on.** A small "Devtools" button in a corner of the page, in development only.
   Clicking it or `Alt A` turns the devtools on; `Esc` turns them off.
2. **Hover.** A floating toolbar (Select `V`, Record `R`, server status). The part under the
   pointer gets an outline and a tag naming its component, its element and its size; the
   component around it gets a dashed outline. A tip at the bottom says what the keys do.
3. **Select.** Clicking selects. A panel opens on the right: the component, its source line and
   "Open in editor", its props, what it reads (and which attribute or text each read drives), and
   what can change it. It ends with "Start recording".
4. **Record: your turn.** The devtools ask the person to act: a tip ("Now use the page: tick it,
   rename it, or wait for the server"), marks on the page next to what can be used, and the same
   list in the panel with "Do it for me" (fires the real event) and "Simulate message" (a made-up
   server message to this tab only).
5. **A change is traced.** Everything that changed lights up, inside the selection and outside
   it. The panel traces the turn: the event, the handler and its source line, the writes, server
   calls, what re-ran and how long it took, what changed on the page.
6. **A change from the server.** A live message is recorded the same way; the new or changed
   parts are marked "from the server", and the trace starts at the message.
7. **Stop and review.** A timeline of the turns; dragging it shows the page as it was; a turn can
   be replayed; the recording can be copied as a bug report.

The panel also has Server (requests, server functions, live messages) and Performance (update
counts on the page, cost per turn, hints) tabs.

## What the runtime must expose

| Need | Where it can come from |
| --- | --- |
| The component that made a node, its props, its key | `runtime/src/hot.ts` already keeps, in development, a record per mounted component: its definition key (`./App.tsx#App`), its mount (`id`, `parent`, props cell) and its nodes |
| Source lines | Definition keys give the file and the component; the compiler's trace locations (`diagnostics.ts`, `TraceLocation`) give lines for events and regions |
| What a part reads | Computations' dependencies (`computation.ts`); a binding's name needs the compiler to say which binding a version belongs to, in development |
| A turn: event, handler, writes, re-runs, DOM writes | `diagnostics.ts` traces events, updates, writes and DOM work (`traceEvent`, `traceWrite`, `traceDom`, `traceText`) to an inspector hook |
| Server calls and live messages | The client side of server functions and of `/_aw/live` |
| Rows compiled as leaf rows (no component instance) | The row list knows each row's node and item; it needs to name the row component in development |

Every hook is development-only: production output and the runtime's production paths do not
change, and the devtools add nothing to a production bundle.
