# Server HTML

How the server writes a page. Each component is compiled twice for the server, and neither way makes DOM nodes:

- **As text**: the component writes its HTML while it runs. For pages that are sent once they are complete, which is the
  default.
- **As views**: a record for each place keeps what it shows, so that it can change later. For pages that stream.

Both take their state, derived values and requests from the same emitters as the browser's program. They differ only in
what a place does with its value, so a rule about state is written once.

## Files

| File | What it does |
| --- | --- |
| `core/emit/text-component.ts` | A component's text program |
| `core/emit/text.ts` | Its markup: one function that gives a text from the fixed HTML and the values |
| `core/emit/flat-component.ts` | Components that need no instance |
| `core/emit/whole-pages.ts`, `src/server/whole-pages.ts` | A build with text programs only, and when that is possible |
| `packages/runtime/src/text-view.ts`, `text-numbers.ts` | Runs the text programs; the numbers in the HTML |
| `packages/runtime/src/view.ts`, `view-region.ts`, `view-cond.ts`, `view-bridge.ts` | Views |
| `packages/server/src/text-plan.ts`, `view.ts` | The server's side of both |

## As text

A text view keeps the instances of components and no more. It is evaluated again as a whole when what it wrote may be out
of date: its props or state changed, data it waited for came, or something was written after it.

Markup without anything to keep (a row, a small component) is a **flat program**: values in, HTML out. When a value
turns out to be markup or a list, it gives null and the ordinary text program shows the same values. No call runs twice.

Data is shown as it comes: each time a request ends, the parts that waited for it run again, and a request they make
starts at once. A page that still changes after 13 rounds fails.

## A component with no instance

Nothing is clicked on a server, and most components are printed once. So a component that only declares and has flat
markup is printed by a function of its props. It may hold props, derived values, handlers, state that only handlers
write, conditions and other components.

It needs an instance when it has an effect, a request of its own, state written while rendering, a list, or several
elements at its top. An instance is also made later, when a prop changes after all. It is then handed what each call gave
before, so a call runs as often as with an instance from the start.

## What is evaluated again

A text view evaluates all its places together. So a place that can do more than give a value is guarded by what it
reads, with the same condition that the browser's program uses for its update: `{nextId()}` runs once, and
`{label(busy)}` runs again when `busy` changes.

Guarded are calls, assignments, components that get a new object each time, and reads of a property that may run code
(`core/plan/evaluation.ts`, `core/plan/foreign-reads.ts`). A list is guarded as one place, so a request elsewhere
doesn't print 1,000 rows again.

When a component crashes, its cleanups run before the error UI reads anything.

## The numbers in the HTML

A browser takes over the server's nodes by number ([delivery](delivery.md#adopting-existing-nodes)). Text
writes only the numbers that the browser can't work out (`text-numbers.ts`, and `adoption.ts` completes them):

- No comments around regions, and none for an empty text. Only a page that streams needs those.
- A number leaves out what the numbered element around it says already.
- A row that follows another is `<!--.-->`.

A row's number is its place in the list as it is sent, also when rows were added before it during rendering.

## One program

A server that sends every page whole doesn't need views, so its build leaves them out, which halves the code. The build
reads the server's code to decide. Both programs stay when a page streams, when a policy is not written where it is given,
when the app is handed to other code, and for `renderToString`. A build with one program that is asked for the other
fails with a message that says so.

## What is covered

Everything that a whole page can show: components, conditions, lists, SVG, `<select>`, forms, tags that are known only
while rendering, `Group`, `<head>`, server pages, `<Transition>`.

Views are used for pages with `mode: 'stream'`, for server pages that send their parts later, for `renderToString`, and
for a component from a package that was built without a text program.

## How drift is ruled out

There are two ways to write a page, so they are compared:

- `tests/delivery/views.test.ts` renders every compiler case both ways and wants the same HTML with the same numbers.
  One case differs and is named there (`WRITES_WHILE_RENDERING`): text shows what a browser shows, a view does not.
- Every case is also taken over in a browser from such a page, and must take every node.
- `packages/server/tests/text-pages.test.ts` does it with a server's data, and `text-random.test.ts` with generated
  components.

## Under load

`bun run bench:ssr:mixed` mixes six kinds of pages on many connections, and `bun run bench:ssr:kinds --node` measures each
kind alone. Text took between a quarter and two thirds of the time of views, and sent about a third less.

## Memory

Collecting garbage decides much of a page's cost:

- **A finished page lets go of its HTML and rows** (`TextView.release`). Otherwise each small collection keeps them alive.
- **No `Set` that every render clears.** V8 links the old table to the new one, so one old render keeps all later ones
  alive. That is why `pendingResets` (`build-scope.ts`) and `liveRuntimes` (`mutation.ts`) are arrays.
- A benchmark with only one kind of page can still go wrong on Node: V8 then decides that its arrays live long.
  `--no-allocation-site-pretenuring` shows whether that is the cause. A mix of pages hardly has it.
