# Pages written as text

An experiment on branch `experiment/text-ssr` (2026-12-27). A server page that is sent once it is
complete is written as HTML text while its components run, instead of into views that are printed
afterwards. What it shows is the same, and its numbers are shorter ("The numbers in the HTML").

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

## What is evaluated again

A text view evaluates all its sites together, so a site that can do more than give its value is
**guarded by its own inputs**, with the condition the ordinary program puts around its update
(`guarded`, `core/emit/text.ts`):

    const _shown = _view.show(1, _view.same(0, _mask & 2) ? _view.was : _view.keep(0, label(busy)), true);

- `_mask & 2`: a binding of the component that it reads changed. The compiler knows these inputs for the
  ordinary program already.
- `same` asks the rest: whether state it was *found* to read, such as a module's variable or a request,
  changed since (`Computation`, polled rather than subscribed).

So `{nextId()}` runs once, `{label(busy)}` runs again when `busy` changes although it wrote state, and a
request that ends re-runs only what reads it. In a row or a leaf component the condition is that it was
given values again, as an ordinary row evaluates every site then.

What is guarded (`core/plan/evaluation.ts`, `acts`): a call, an assignment, a read of a property some
module gives a getter (any property, once the program makes a `Proxy`), and a component given a new object
each time (`style={{ … }}`, markup, a value that can wait), which would otherwise evaluate again what reads
it. Any other site is evaluated with its view: that costs less than asking.

**A list is guarded as one site.** When its guard holds, `_rowList.again()` gives the same HTML without
looking at an item; only rows that hold an instance are asked. A request elsewhere on the page does not
print 1,000 rows again.

**Data is shown as it comes** (`session.ts`, `settleText`). Each time a request ends, with whatever ends in
the same turn, the views that waited are evaluated again. A request such a part makes starts at once
rather than after unrelated ones, and a page whose time runs out shows all that came.

**A component that crashes in suspended content is undone first**: its cleanups run, the last made
first, before the error UI reads anything (`SuspendEntry.attempt`).

**Rendering that never settles fails the page** after 13 passes, as an update that never ends does.

The first version kept what a site gave by the page's clocks instead. A review (2026-12-27) showed the
faults of that: a call that had written state kept its first value for good, a writing getter ran for
every pass, and one request held back the others (`server/tests/text-evaluation.test.ts`).

## The numbers in the HTML

A browser takes the server's node for each node its program creates, by number
(`../wiki/compiler/delivery.md`, "Adopting existing nodes"). As views write them, a nested page is mostly
numbers and region comments: 88% of a recursive tree. Text writes less, which the browser completes as it
collects the nodes (`runtime/src/text-numbers.ts`, `adoption.ts`):

- **Nothing a browser makes itself.** A region's comments, a slot's comment and an empty text hold nothing
  from the server. Only a page that streams needs the regions, to fill them later.
- **A number is written from the numbered element around it**, whose region it would repeat:
  `<!--.4b0-->` inside the element `3b0:2v:0` is `3b0:2v:4b0:0`. The first node of a region leaves out `:0`.
- **A row after another is `<!--.-->`**, when each is one element.

A view shown inside such a page writes whole numbers (`<!--[3b0:2v:0-->`), as a page that streams does.

| | HTML, before → now | gzip, before → now | gzip without any comment |
|---|---:|---:|---:|
| Table, 200 rows | 17,148 → 15,861 | 1,371 → 982 | 942 |
| 100 cards with state | 27,293 → 14,043 | 2,239 → 723 | 641 |
| Tree, 121 nested | 35,944 → 5,981 | 2,024 → 465 | 378 |
| Todo list | 5,769 → 3,022 | 734 → 399 | 369 |
| Data page, 50 rows | 4,280 → 3,163 | 632 → 503 | 447 |

Every compiler case is adopted from such a page and has to take each of its nodes
(`compiler/tests/harness/compilers.ts`; `DELIVERED=views` adopts the other kind).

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

## How drift is ruled out

`decisions.md` (2026-12-11) chose one server path so that two could not drift. This adds a second, so the
two are compared: `compiler/tests/delivery/views.test.ts` renders every compiler case both ways and
wants the same HTML with the same numbers, written whole (`test-support/page-numbers.ts`). `server/tests/text-pages.test.ts` does it for what needs
a server's data and for rendering that writes state. One compiler case differs and is named there
(`WRITES_WHILE_RENDERING`): the text shows what a browser shows, and the view does not.

`text-random.test.ts` does it for generated components: 24 on every run, more on request. Over 1,200 were
compared, and what the page showed never differed. Two other things can. How often a call that writes state
runs can: mostly the view repeats it, and in two programs the text ran one more in a pending UI. And a row
that moved when data came keeps its first number in a view, where the text numbers the rows it first
shows by their place.

If this is kept, the views stay for streaming only, or streaming moves to text as well: a region that
waits could be written on its own when its data comes.

## Measured

`bun run bench:ssr:kinds --node` on the two-core VM, µs a page, one process for each kind and way:

| Page | Components | Node: views | text | | Bun: views | text | |
|---|---:|---:|---:|---:|---:|---:|---:|
| Static markup | 4 | 25 | 27 | 0.92x | 22 | 18 | 1.18x |
| Table, 200 rows | 1 | 203 | 65 | 3.11x | 367 | 103 | 3.58x |
| 100 cards with state | 301 | 604 | 339 | 1.78x | 756 | 469 | 1.61x |
| Todo list | 32 | 116 | 97 | 1.20x | 128 | 118 | 1.08x |
| Tree, 121 nested | 122 | 506 | 361 | 1.40x | 782 | 644 | 1.21x |
| Data page, 50 rows | 53 | 382 | 289 | 1.32x | 294 | 233 | 1.26x |

The guards cost up to a tenth of a page with many small components (todo list, Node: 87 to 92 µs, ten
processes each), and nothing measurable on a table.

Whole requests, on the page of `bench/meta-frameworks/PAGES.md` (`bun run bench:pages --parts=requests`,
32 connections, pages a second). `main` was measured in an earlier run, on a slightly slower hour of the
same VM: 2,718 on Node and 4,342 on Bun.

| | Node 26.15 | Bun 1.5 |
|---|---:|---:|
| Vessel 0.2.0-alpha.18 | 5,030 | |
| **Auwla, this branch** | **3,287** | **5,485** |
| SvelteKit 3.7.0 | 2,783 | 5,154 |
| TanStack 1.170.3 | 1,732 | 2,964 |
| SolidStart 2.2.5 | 1,502 | 2,925 |
| Nuxt 4.7.1 | 747 | 1,376 |
| Next.js 16.5.3 | 435 | 565 |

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
