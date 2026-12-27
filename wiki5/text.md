# Pages written as text

An experiment on branch `experiment/text-ssr` (2026-12-27). A server page that is sent once it is
complete is written as HTML text while its components run, instead of into views that are printed
afterwards. The HTML is the same, so nothing changes for a browser.

## Why

A view (`design.md`) keeps what each site shows, so that a later write can change that site. A streamed
page needs this: its HTML goes out in parts as data comes. A page sent whole needs none of it. On the
default delivery every page is sent whole (`renderForDocument`), so each render made subscriptions,
slots and records that nothing read again.

## How

**Two programs per component.** In a server build the compiler gives each component a second program,
in the same function. The runtime calls it with a text view where an id goes:

- `core/emit/text-component.ts` prints the component's setup with the emitters the ordinary program
  uses: props, derived values, effects, sources. A rule about state is written once.
- `core/emit/text.ts` prints its markup: one function that evaluates every site in order and returns a
  template literal of the constant HTML and what the sites gave.

**A text view** (`runtime/src/text-view.ts`) keeps instances only: a component's state, its children, the
rows of a list that hold a component. It is evaluated again, whole, when what it wrote can be out of
date:

| What happened | How it is known |
|---|---|
| Its props or state changed | its batch marks it (`written`) |
| It waited for data, which came | it is `open`, and the page's `round` moved |
| Something was written after it was | the page's `clock` moved |

**Markup that keeps nothing needs no view.** For one element whose sites show texts and write
attributes, the compiler also prints a *flat program* (`RenderProgram.flat`): values in, HTML out. When a
value turns out to be markup or a list it gives null, and the ordinary text program shows the same
values. A site that calls something which may give markup gets no flat program, because the call would
run twice.

**A call does not run again because the component does** (`../wiki/compiler/output.md`, "Unknown calls").
A text view evaluates all its sites together, so the compiler marks each site that calls or assigns
(`kept`) and the view keeps what it gave (`TextView.keep`):

- One that wrote state, such as `{nextId()}`, never runs again for the same props. Without this it kept
  writing until the page's most passes: `Hello!!!!!!!!!!`.
- Another runs again only once something was written, its props changed, or it waited for data. When the
  component's own setup waited, its locals can change with the data, so all its sites run again.
- The rows of a compiled list share this: rows that wrote state and hold no instance are not made again.

## What is covered

Everything a page sent whole can show. Noted on 2026-12-27 over the compiler's 1,092 cases and the
server, router, data, JSX+ and Vite suites: no page fell back to an ordinary mount.

| Content | Where |
|---|---|
| Components, stored JSX, conditionals, lists, fused texts, SVG, `<select>`, forms | `TextView`, `ComponentView` |
| Tags only known when they render, elements with a spread | `HostEntry` |
| Tags that name an ordinary function | `NativeEntry` |
| `Group` and `suspend`, nested and failing | `SuspendEntry` |
| `<head>` blocks | `HeadEntry` |
| Lists in lists, lists with holes | a row with a slot of its own (`placeRows`) |
| Server pages (`page()`), and one shown inside an app | `pageText`, `placePage` |
| Scroll ranges and `Transition` | their programs' `text` and `attributes` |

**Not written as text**, and why:

- A page that streams (`mode: 'stream'`), and a progressive server page: views are what let it send a
  region later.
- `renderToString`, unless it is asked: a build runs it to see what a page attaches.
- A component compiled without a text program, such as one from a package built before this. It mounts
  as before inside the page, and the page follows it.
- An array whose keys are objects: turning such a key into text runs the program's code, whose order the
  region keeps.

## How drift is ruled out

`decisions.md` (2026-12-11) chose one server path so that two could not drift. This adds a second, so the
two are compared: `compiler/tests/delivery/views.test.ts` renders every compiler case both ways and
wants the same HTML, creation numbers included. `server/tests/text-pages.test.ts` does it for what needs
a server's data and for rendering that writes state. One case differs and is named there
(`WRITES_WHILE_RENDERING`): the text shows what a browser shows, and the view does not.

If this is kept, the views stay for streaming only, or streaming moves to text as well: a region that
waits could be written on its own when its data comes.

## Measured

`bun run bench:ssr:kinds --node` on the two-core VM, µs a page, one process for each kind and way:

| Page | Components | Node: views | text | | Bun: views | text | |
|---|---:|---:|---:|---:|---:|---:|---:|
| Static markup | 4 | 27 to 54 | 35 to 40 | none sure | 20 | 16 | 1.28x |
| Table, 200 rows | 1 | 203 | 64 | 3.16x | 368 | 102 | 3.62x |
| 100 cards with state | 301 | 594 | 327 | 1.82x | 758 | 498 | 1.52x |
| Todo list | 32 | 112 | 88 | 1.27x | 131 | 108 | 1.21x |
| Tree, 121 nested | 122 | 483 | 347 | 1.39x | 824 | 628 | 1.31x |
| Data page, 50 rows | 53 | 359 | 278 | 1.30x | 290 | 241 | 1.20x |

Whole requests, on the page of `bench/meta-frameworks/PAGES.md` (`bun run bench:pages --parts=requests`,
32 connections, the same afternoon): Node 2,718 pages a second on `main` and 3,267 to 3,310 here; Bun 4,342
and 5,327 to 5,433.

The cost is code: a server build holds both programs. That page's server file went from 50.5 to 62.0 kB
(13.9 to 15.8 gzipped).

## Memory

Garbage collection decided several of these numbers, so read this before profiling one:

- **A finished page must let go of its HTML and rows** (`TextView.release`). V8's young collections
  treat what a dead old object points at as alive, so a finished page that kept them made each
  collection take twice as long.
- **A `Set` that every render clears chains renders together.** V8 links the table a `Set` drops to the
  one after it, so one finished render that outlived a young collection kept all later ones alive until
  a full collection. `pendingResets` (`build-scope.ts`) and `liveRuntimes` (`mutation.ts`) are arrays for
  this reason.
- **One kind of page rendered for seconds after another can still go wrong on Node.** V8 decides early
  that some of a page's arrays live long and allocates them in its old space, where they keep the page
  alive; collecting then takes as long as rendering, views or text. `--no-allocation-site-pretenuring`
  ends it, which shows the cause. With six kinds of page mixed over HTTP it hardly appears (views 565 to
  707 µs of CPU a page, text 382 to 442; with the flag 523 to 543 and 363 to 381), so no flag is set.
  What first keeps the early pages alive was not found.
