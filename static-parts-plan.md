# Less JavaScript for pages like Triaxis's landing page: measurements and options

Local proposal, 2026-11-20. Not part of the wiki. Follows `wiki/compiler/delivery.md`, steps 3 and 4.

## What the landing page loads now

Production build of Triaxis after the route pass (`a820e0dc`), gzipped:

| Chunk | Gzip | What is in it |
| --- | --- | --- |
| `internal` (shared by every page) | 47.2 KB | runtime ~21 KB, router ~14 KB, data ~12.7 KB, app code ~1.6 KB |
| `index` (landing page) | 10.7 KB | `App` and the landing components |
| `PlanLink` | 3.3 KB | plan cards, shared with pricing |
| **Total** | **~61 KB** | |

Of the landing page's own code, the parts that can never change are the hero (755 B), the
approach section (1,362 B) and the footer (562 B), about 2.7 KB measured alone, around 2.2 KB
bundled. `App` itself is 4.8 KB: its header changes with who is signed in, and it holds the routes.

So delivery step 3 ("ship nothing for parts that cannot change") would save about **2–2.5 KB, about
4%**, on this page. The framework code every page shares, **~48 KB**, is where the weight is.

## Why the shared code is there

- **Runtime (~21 KB).** Every live page needs mount, adoption (taking over the server's HTML),
  write batches, computations and value slots. Lists, conditionals, refs and the head are pulled in
  by some component somewhere in the app, since `internal` is shared by every page.
- **Router (~14 KB).** Matching, navigation, preparation (loading `$routed` data and lazy pages
  before showing them), scroll restoration (~6 KB rendered before minifying), query parsing,
  history, base path, the loading attributes.
- **Data (~12.7 KB).** Readiness and presentation (`Group`, pending values), needed here by lazy
  route components and by `MarketCoverage`'s server function. `$fetch` itself adds only ~2.5 KB.

## Options

### A. Delivery step 3: static components ship nothing

The compiler can already prove a component can never change: the readiness fix of `af155814` has
the test (no calls, member reads, globals, state, handlers; only literal markup and components that
pass the same test). For such a component:

- The server renders it as now. Its nodes sit under its own creation number, so the browser can
  leave them in place without shifting any other number (numbering by region, `delivery.md`).
- The parent's code takes those nodes as they are instead of running the component.
- When the browser must build it itself, on a client navigation back to the page, it needs the code.
  **Decision 1:** load it then, like a lazy route (the page waits for one small file), or load it
  in the background once the page is idle (no wait later, the same bytes, just not up front).

Saves ~2.2 KB on Triaxis's landing page. More on content-heavy pages (docs, marketing, blogs),
which are mostly static components. Work: compiler (proof at the call site, the skipped call), runtime
(take a component's nodes unrun), the lazy or idle load, and a `delivered` comparison mode for
the cases. Large.

### B. Delivery step 4, aimed at what Triaxis actually ships

As designed, step 4 is a smaller runtime for a page that only binds, which Triaxis's landing page is
not (it routes and hydrates). Aimed at the ~48 KB instead:

1. **Measure each shared module's use.** Which runtime, router and data code the landing page runs,
   and which is only there because another page (the desk, the member area) needs it. Code only one
   area needs could move to that area's chunk instead of `internal`.
2. **Router.** Scroll restoration, the Navigation API path and query parsing load for every app.
   Each could load with its first use, or be split so an app without nested routes or `$routed`
   pays less.
3. **Data.** Readiness for lazy route components may not need the full presentation machinery: a
   lazy route never shows a pending value (the router loads it before showing it), as the route pass
   found for `$routeRegion`.

Likely larger savings on every page, not only static ones. Needs measuring first; each finding is
its own change.

### C. Both, B first

Measure B.1 first (a day's work, no behaviour change), then decide which of B.2, B.3 and A pay most.

## Recommendation

**C.** A is the right long-term design for content pages and stays on the list, but on Triaxis it
saves 4%. B.1 shows where the 48 KB goes before anything is built.

## Decisions for the user

1. **Revisit with static components (A):** load their code on the navigation that needs it, or in
   the background when the page is idle?
2. **Order:** C (measure the shared code first), or A first?
