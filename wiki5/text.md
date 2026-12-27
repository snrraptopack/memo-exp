# Pages written as text

How the server renders a page by default (2026-12-27, tried first on branch `experiment/text-ssr`). A
page that is sent once it is complete is written as HTML text while its components run, instead of into
views that are printed afterwards. What it shows is the same, and its numbers are shorter ("The numbers
in the HTML"). A page that streams still uses views ("What is covered").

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

**Markup that keeps nothing needs no view.** For one element whose sites show texts, conditions and leaf
components and write attributes, the compiler also prints a *flat program* (`RenderProgram.flat`): values
in, HTML out. A row of a list and a leaf component are printed so. When a value turns out to be markup or a
list the program gives null, and the ordinary text program shows the same values. What the flat program's
calls gave goes with them (`Left`), so no call runs twice.

## A component with no instance

A component keeps an instance so that it can change: its state, what its props were, what each derived
value read. On a server nothing is clicked, and most components are printed once. So a component whose
setup only declares, and whose markup is flat, is printed by a function of its props
(`core/emit/flat-component.ts`):

    function Price({ value }) { const shown = '$' + value.toFixed(2); return <span>{shown}</span>; }

    _MD.defineFlat(Price, { template: _text, svg: false, calls: 1, print: (_plan, _view, _props) => {
      const _html = _plan.statics;
      let { value } = _props;
      const shown = _view.gave(_view.calls(), '$' + value.toFixed(2));
      return `${_html[1]}${_view.text(shown)}${_html[2]}`;
    } });

**What it can hold.** Props, derived values, state that only handlers write (they never run here),
handlers, conditions, leaf components, and any other component, which it keeps (`UnmadeEntry.child`).
Values that come from a request too: when one has not come, no call of the component runs and the instance
takes over. A component that is only another component, or an element that waits as a whole, is one value.

**What needs the instance**: an effect or a cleanup, a request of its own, state written while it renders,
a setup that does more than declare, a list, several elements at its top.

**The instance is made when it is needed** (`UnmadeEntry.make`): the props changed, something it read or
holds was edited, or a value is markup. It takes the same numbers and the same place among its owner's
components, and it is handed what was already done:

- what each call gave, with what the call read (`TextView.take`). The calls of the setup come first, and
  the sites' follow in the order the instance guards them, so both programs count them alike. Setup that
  makes an object counts as a call: the instance has to hold the same object;
- the components it showed, which the instance's sites take as their own.

It is made as of when the first print was (`mutationTimeOf`), so when a prop was edited in place since, its own
rules find what that made out of date: `const id = nextId()` keeps its value, and `const long = item.name.length
* scale(item)` runs again. Before 2026-12-27 every call ran again, and an id was given twice.

So a call runs as often as with an instance from the start. A component whose program calls nothing is
printed again instead, which costs less than an instance. `server/tests/text-unmade.test.ts` counts the
calls. A comparison of 800 generated programs with and without this found no more calls with it.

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

What is guarded (`core/plan/evaluation.ts`, `acts`): a call, an assignment, a read of a property that may run
code, and a component given a new object each time (`style={{ … }}`, markup, a value that can wait), which
would otherwise evaluate again what reads it. A property may run code when some module gives that name a
getter, when the program makes a `Proxy` or installs descriptors (any property then), or when the object may
be one that code outside the program made: a package's, or a global no host defines, followed through props
and arguments (`core/plan/foreign-reads.ts`). A request's answer is plain data. Any other site is evaluated
with its view: that costs less than asking.

**A list is guarded as one site.** When its guard holds, `_rowList.again()` gives the same HTML without
looking at an item. Of the rows that hold an instance, only those that wait for data are asked while nothing
in the page was written (`WrittenRows`). A request elsewhere on the page does not print 1,000 rows again, nor
ask 1,000 cards.

**Data is shown as it comes** (`session.ts`, `settleText`). Each time a request ends, with whatever ends in
the same turn, the views that waited are evaluated again. A request such a part makes starts at once
rather than after unrelated ones, and a page whose time runs out shows all that came. Each request is told of
as it starts (`DataRuntimeProvider.started`), so 500 that end one by one are looked at 1,499 times, not
125,749.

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
  `<!--.4b0-->` inside the element `3b0:2v:0` is `3b0:2v:4b0:0`. The first node of a region leaves out `:0`,
  in a whole number too.
- **A row after another is `<!--.-->`**, when each is one element.

A view shown inside such a page writes whole numbers (`<!--[3b0:2v:0-->`), as a page that streams does.

**A row's number is its place in the list as it is sent.** A row kept while others came before it takes the
number of its new place: what its element holds is numbered from that element, so only its own number changes
(`RowNumbers`, `TextNode.renumber`). One that cannot, such as a component of several nodes, keeps its number
and no other row gets it. Before 2026-12-27 a row put in front had the number of the one it moved, and the
browser kept one of the two nodes. A view's row list, whose numbers are in its nodes, counts on instead.

| | HTML, before → now | gzip, before → now | gzip without any comment |
|---|---:|---:|---:|
| Table, 200 rows | 17,148 → 15,861 | 1,371 → 982 | 942 |
| 100 cards with state | 27,293 → 14,043 | 2,239 → 723 | 641 |
| Tree, 121 nested | 35,944 → 5,981 | 2,024 → 465 | 378 |
| Todo list | 5,769 → 3,022 | 734 → 399 | 369 |
| Data page, 50 rows | 4,280 → 3,163 | 632 → 503 | 447 |

Every compiler case is adopted from such a page and has to take each of its nodes
(`compiler/tests/harness/compilers.ts`; `DELIVERED=views` adopts the other kind).

## One program

A server that sends every page whole never asks for the ordinary program, so its build leaves it out
(`CompileModulesOptions.wholePages`, `core/emit/whole-pages.ts`): each component holds its text program,
stored JSX its text and flat programs, and the templates and rows only a view shows go.

The build decides it by reading the server's code (`src/server/whole-pages.ts`). It holds when each `serve()`
and `app.ssr()` has its policy written where it is given, and none says `mode: 'stream'`. Both programs stay
when a page streams, when the code renders to a string or sends a server page, and when something cannot be
read: a policy that is a variable, or an app given to other code. A registration has to be called where it is
named, on the app or what another registration returned (`app.use(auth).ssr(App)`): `const register = app.ssr`
could be given any policy, and before 2026-12-27 such a server sent an empty page. A build with one program that is asked for
the other fails with a message that says so (`needsView`).

| | Both programs | One |
|---|---:|---:|
| Bun server file of the page benchmark's app (`bench/meta-frameworks/apps/auwla`), when this was added | 51.3 kB, 12.7 gzipped | 30.8 kB, 9.3 gzipped |
| A module of 401 components: its code | 2,194 kB, 305 gzipped | 978 kB, 133 gzipped |
| to compile it | 3.1 s | 1.8 s |
| to load it, Node / Bun | 38 / 46 ms | 20 / 35 ms |
| its first page, Node / Bun | 52 / 73 ms | 40 / 67 ms |

"Both programs" is this branch without the change, not `main`, which has only the views. The same app
against `main`, each built whole (the server file is the app's own code; the framework's packages are beside
it):

| | `main` | `555f7f81` | `7bef4a57` |
|---|---:|---:|---:|
| Server file, Node | 50.5 kB, 13.9 gzipped | 43.9, 12.9 | 43.9, 12.9 |
| Server file, Bun | 38.6 kB, 10.5 gzipped | 32.0, 9.5 | 32.0, 9.5 |
| All the browser's JavaScript, three files | 179.5 kB, 59.9 gzipped | 180.3, 60.3 | 180.7, 60.4 |

The small app starts and answers its first page in the same time either way (91 ms, then 23): the framework
is most of what it loads. Every compiler case is rendered as text from such a build
(`compiler/tests/delivery/views.test.ts`).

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
- `renderToString`, unless it is asked: a build runs it to see what a page attaches. A stream of a page that
  does not stream regions (`shell`, and a HEAD request) is text.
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

The views stay for streaming only. Streaming could move to text as well: a region that waits could be
written on its own when its data comes.

## Measured

`bun run bench:ssr:kinds --node` on the two-core VM, µs a page, one process for each kind and way:

| Page | Components | Node: views | text | | Bun: views | text | |
|---|---:|---:|---:|---:|---:|---:|---:|
| Static markup | 4 | 28 | 18 | 1.56x | 24 | 17 | 1.43x |
| Table, 200 rows | 1 | 206 | 62 | 3.32x | 386 | 94 | 4.09x |
| 100 cards with state | 301 | 624 | 151 | 4.13x | 934 | 258 | 3.62x |
| Todo list | 32 | 118 | 48 | 2.46x | 132 | 62 | 2.12x |
| Tree, 121 nested | 122 | 520 | 211 | 2.46x | 831 | 289 | 2.88x |
| Data page, 50 rows | 53 | 423 | 180 | 2.35x | 338 | 157 | 2.16x |

Node's are medians of three runs. One of them gave the tree 378 as text, and an earlier day 919 as views:
see "Memory", the last point.

Before components were printed without an instance, the cards took 299 µs on Node, the todo list 89 and the
data page 289.

### Under load

`bun run bench:ssr:mixed`: six pages in turn on every connection, the server on one core and the load on
another, medians of three runs. The pages are cards with state, a list beside a 20 ms request, three
requests that follow one another, a list with one edited row, a list whose keys repeat and whose order
changes once data came, and an article. Requests take 1 to 3 ms otherwise, so one connection mostly waits.

| | Connections | | Pages/s | p50 ms | p95 ms | p99 ms | CPU µs a page | Allocated kB | GC ms a second | Longest GC ms | Sent kB |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Bun 1.5 | 1 | views | 177 | 3.7 | 20.8 | 22.8 | 1,103 |  |  |  | 8.5 |
|  |  | text | 184 | 3.6 | 20.7 | 21.7 | 941 |  |  |  | 5.8 |
|  | 8 | views | 1,112 | 4.1 | 23.3 | 28.6 | 734 |  |  |  | 8.5 |
|  |  | text | 1,294 | 3.7 | 21.4 | 24.9 | 512 |  |  |  | 5.8 |
|  | 32 | views | 1,591 | 17.3 | 44.9 | 55.3 | 629 |  |  |  | 8.5 |
|  |  | text | 2,548 | 9.8 | 32.3 | 38.0 | 390 |  |  |  | 5.8 |
|  | 128 | views | 1,622 | 73.4 | 169.5 | 208.3 | 620 |  |  |  | 8.5 |
|  |  | text | 2,387 | 50.9 | 116.3 | 139.7 | 422 |  |  |  | 5.8 |
| Node 26 | 1 | views | 162 | 3.6 | 21.4 | 33.2 | 1,606 | 529 | 55 | 16.5 | 8.6 |
|  |  | text | 173 | 3.5 | 21.3 | 21.6 | 1,188 | 315 | 22 | 10.7 | 5.8 |
|  | 8 | views | 822 | 5.9 | 28.8 | 39.6 | 1,123 | 511 | 277 | 18.4 | 8.6 |
|  |  | text | 1,133 | 4.3 | 22.5 | 28.8 | 680 | 302 | 119 | 18.1 | 5.9 |
|  | 32 | views | 1,006 | 30.2 | 72.6 | 95.3 | 1,002 | 504 | 366 | 32.8 | 8.5 |
|  |  | text | 1,874 | 14.1 | 39.7 | 59.9 | 534 | 296 | 207 | 24.6 | 5.8 |
|  | 128 | views | 876 | 129.9 | 297.6 | 364.7 | 1,164 | 513 | 391 | 29.9 | 8.6 |
|  |  | text | 1,923 | 58.2 | 139.2 | 190.0 | 524 | 295 | 295 | 35.9 | 5.8 |

Text wins every column but one: the longest collection with 128 connections on Node. Bun does not say what
it allocates.

A row of a list asked whether each value it showed still waited, where the list was built from several
requests or the app had such a list anywhere or imported a package. Since 2026-12-27 it asks once for the row, or
not at all (`wiki/compiler/sources.md`).

**What the second review's work changed**, `555f7f81` and `623b3313` built whole and run in turn, both as
text, medians. CPU a page on Node:

| Shape | Before, µs | After, µs |
|---|---:|---:|
| Cards with state | 394 | 171 |
| A list beside a slow request | 941 | 430 |
| Three requests in a row (longer runs, the payload's JSON joined directly) | 311 | 319 |
| A list with one edited row | 1,210 | 557 |
| Keys that repeat, order that changes | 1,032 | 621 |
| Article | 25 | 24 |

Pages a second under the mixed load, three runs each:

| Connections | Node before | after | Bun before | after |
|---:|---:|---:|---:|---:|
| 1 | 169 | 175 | 175 | 181 |
| 8 | 872 | 1,144 | 1,032 | 1,272 |
| 32 | 979 | 1,847 | 1,213 | 2,405 |
| 128 | 800 | 1,855 | 1,173 | 2,259 |

The page of the framework benchmark, six runs each: 3,316 to 3,649 on Node, 5,357 to 6,132 on Bun. The
page kinds above did not get faster: each is within 3% of what it was, more often slower than faster.

Whole requests, on the page of `bench/meta-frameworks/PAGES.md` (`bun run bench:pages --parts=requests`,
32 connections, pages a second). All in one run. The VM is shared, and the same build gives up to a tenth
more or less from one hour to the next, Bun more than that (Auwla gave 2,942 and 4,781 before the last
step, when SvelteKit gave 2,470 and 3,793), so only compare within a run.

| | Node 26.15 | Bun 1.5 |
|---|---:|---:|
| Vessel 0.2.0-alpha.18 | 5,019 | |
| **Auwla, this branch** | **3,596** | **6,279** |
| SvelteKit 3.7.0 | 2,663 | 5,128 |
| TanStack 1.170.3 | 1,629 | 2,917 |
| SolidStart 2.2.5 | 1,431 | 2,796 |
| Nuxt 4.7.1 | 747 | 1,233 |
| Next.js 16.5.3 | 421 | 568 |

This page is one component with a list, and most of its time is the request around it: printing components
without an instance changed nothing on it. Sending an answer's own text and copying a function's value did
(349 to 304 µs of CPU a page on Node; `wiki/compiler/server.md`, "What a request costs").

Where a page can stream, the cost is code: the server's build then holds both programs ("One program").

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
