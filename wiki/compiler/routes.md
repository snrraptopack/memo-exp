# Routes

**Folders:** `features/routes/`

Routing is two attributes, `route` and `route-to`. The compiler turns them into ordinary JSX before it analyzes the
program, so a route is tracked, taken over and delivered like any condition. How to use them is in
[docs/routing.md](../../docs/routing.md).

```tsx
<main>                                {$routeRegion("…/Home:%2F") && <Home key={$routeRegion("…/Home:%2F")} />}
  <Home route="/" />
  <a route-to="/about">About</a>      <a href="/about" aria-current={currentPage("/about")}>About</a>
</main>
```

- `routeRegion(id)` is the path that the route matched, or null. The router reports the read
  (`packages/router/src/route-reads.ts`), so the place follows navigation as it follows any state.
- The path is also the key: `/story/1` → `/story/2` makes `Story` new, while the layout above it stays. A change of the
  query or the hash keeps it.
- The module of each root component installs the route table with one call, `installRouteTable([…])`.

## Files

| File | What it does |
| --- | --- |
| `index.ts` | Runs the pass. It needs the whole program, as routes join across modules; the new text is analyzed again |
| `collect.ts` | Finds the route elements, the calls of components and the links of a module |
| `graph.ts` | Contexts, full patterns, and the checks between modules |
| `patterns.ts` | What a pattern may be |
| `lower.ts` | Writes the text, the table and the hidden context prop |
| `base.ts` | The `base` option |
| `routed.ts` | `$routed` |
| `split.ts` | Pages that load with their route |
| `route-modules.ts` | A module with several pages, split into one per page |
| `load-effects.ts`, `load-twin.ts` | What modules do as they load, and keeping that when one is split |
| `declarations.ts` | `.auwla/routes.d.ts` |
| `optimize/route-regions.ts` | A component's route shown as one place (`routeSlot`) |
| `core/emit/route-runs.ts` | Many such routes side by side in one call |

## Patterns

- `route` is a text written out, starting with `/`, on an element in a component. It can't have a `key` too.
- No query, hash or empty part. `*` only at the end. Each parameter's name once.
- Two routes that the router couldn't tell apart (`/a/:x` and `/a/:y`) are an error, unless one contains the other:
  `route="/"` inside a parent is the parent's own path.
- A route that ends in `*` has no routes inside it. A component with routes can't render itself.
- `route-to` is for `<a>`, with no `href` and no spread. Its target must be a route of the app. With parameters it is
  `{ path, params, query, hash }`.
- `route-status={404}` says what the server answers for that page.

## Route contexts

A route inside another adds its pattern to it. So do the routes of a component that is called inside a route. The route
around a call is its **context**, found where the call is written; children belong to the component that wrote them.

Most components have one context, which is then known while compiling, and nothing is passed. A component that is shown
in several gets a hidden prop, `route:context`.

## Reading the route

`route` from `@auwla/router` reports each field that is read, and a navigation wakes only the readers of fields whose
value changed. `query` is one field. A navigation commits its changes when it returns, as a handler does.

## Preparations

```tsx
export function Story() {
  const story = $routed(({ params }) => …);
```

- The callback moves to the top of the module and is registered there. So it can't use names of the component, only
  what it is given.
- The router runs it before the page shows. The old page stays until then. It may answer with a redirect.
- It is a server's when it reads `request`, `state`, `services` or `platform`, or imports from `#server/`. The browser's
  build then leaves its body out and asks the server (`/_aw/routed`).
- Requests inside it are waited for, so it gives data.
- **When it answers with `error()`**, the route can't show. The router matches the address again without it, usually
  ending at `/*`, and the server answers with the error's status. The browser is told which routes were left out.

A preparation that no route runs is an error in an app.

`reloadData()` starts the data and the page again as the person who is signed in now: every reader loads again, live
connections open anew, the current routes are prepared again, and every routed place is made new.

## Lazy route chunks

In a browser build a component that is only shown by routes loads with its route:

```tsx
installRouteTable([{ …, metadata: { componentKey: "./Profile.tsx#Profile",
  moduleLoader: () => import("./Profile.tsx").then((m) => [m["Profile"]]) } }]);
await $prepareInitialRouteModules();
```

- Only when every use of the import is a page of a route, and nothing else in the first page loads that module. It is a
  page where it has the route itself, and where only components stand between the route and it (`PageUses`, `split.ts`):
  inside `<SignedIn route="/inbox"><Inbox /></SignedIn>`, or in what a component of the same module shows,
  `user === null ? <SignIn /> : <Inbox />`, when only routes show that component.
- A component inside an element is a part of a page that is written out, `<main route="/"><Hero /></main>`, and stays
  with it. So do the parts of a route that is around every page.
- A route with several such pages loads them at once. The first is written as above, the others beside it:
  `also: [{ componentKey, moduleLoader }]`. The router waits for all of them before it shows the route.
- The component is compiled as always. Only the import is replaced, after linking.
- The export is read by name, so a bundler can leave out the rest. It is returned in an array, as a component with a
  method `then` would be taken for a promise.
- The server's build keeps every import.
- If the file is gone after a deploy, the router loads the address anew, once.

### A lazy route's styles

Its stylesheet would come only when its script runs, after the page shows. So the server links it in the head. The
server's build names each lazy component, the bundler says which files belong to it (`routeStyles`, `routeScripts`), and
`packages/server/src/route-styles.ts` adds the links. Its script gets a `modulepreload` link the same way.

## Routes side by side

Five or more lazy pages in a row, `<Home route="/" /><Docs route="/docs" />…`, become one call with a row for each: the
region's id and the page's key. Fewer than five cost more than they save. A row may only hold what the compiler itself
wrote. Any other text stays where it is, since a bundler reads some of them in place (`import("./data.ts")`,
`new URL("./image.svg", import.meta.url)`).

## Route modules

A bundler never splits a module, so a module with four pages would load all four with any one. In a production build for
the browser such a module is printed once per page:

```text
./src/desk/DeskRoutes.aw-Board.tsx       the page Board and what only it uses
./src/desk/DeskRoutes.aw-Payments.tsx    the page Payments and what only it uses
./src/desk/DeskRoutes.aw-0shared.tsx     functions that two pages use
```

It is done only when nobody can notice:

- two or more exports are lazy pages, and only their routes import the module;
- its top level only declares: imports, functions, types, and `const`s with a primitive or a function. A `let`, an
  object or a call would otherwise exist once per copy;
- it assigns none of its top-level names, and doesn't use `eval`.

A function that two pages use must stay one object, as a registry may be keyed by it. So it goes to the shared copy.

### What loads first

A copy leaves out imports that its page doesn't read, but loading those may have done something. `load-effects.ts`
decides:

- **A module only declares** when computing its values runs no code: texts and numbers, its own names, objects and
  arrays of those, functions. A call counts as doing something, even `Object.freeze`. So do reading a property, a spread,
  `a + b`, a class with an imported parent, and `using`.
- An import of a module that only declares is left out. Otherwise the copy imports whatever below it does something, in
  the order it ran, and its stylesheets.
- An import that TypeScript may erase is kept as written, as the build decides about it. A package's import stays, and
  one of `@auwla/…` goes only when that package says it has no side effects.

**Load twins** (`load-twin.ts`). `const date = new Intl.DateTimeFormat(…)` at the top of a component's module does
something, so every page would load that whole component. Such a module is printed in two: one holds the statements that
do something, the other the rest. A copy then imports only the first.

## Base path

An app served below `/app/` sets `base`, which Vite's own `base` gives. Patterns stay written from `/`.

- Links get it in front while compiling, so they are right in the server's HTML too.
- The router reads addresses below it, and `navigate('/about')` adds it. A link outside it loads a page.
- The browser calls the server's functions, live data and `$routed` below it, and the server takes it off again.
- A page outside it is Not Found.

It must be a path, without parameters, query or hash.

## Route types

`.auwla/routes.d.ts` lists every full pattern with what a link to it takes and what its parameters are, so TypeScript
checks `route-to` and `navigate`. The compiler gives the text and a tool writes the file.

## Around a navigation

These belong to the router and the runtime, and the compiler only puts them in place.

| | Where | Rule |
| --- | --- | --- |
| View transitions | `packages/runtime/src/transition.ts`, `route-transition.ts` | `<Transition>` holds the page back until the browser has its picture of the old one. A navigation that a newer one replaced never shows. The ready-made looks are CSS (`transitions.css`) |
| Scroll | `packages/router/src/scroll.ts` | `<ScrollRestoration>` wraps routes in markers without a box. It scrolls once, before the new picture is taken, and not at all when the reader scrolled meanwhile |
| The page's name | `packages/router/src/announce.ts` | After a change of path, the new title is read out to a screen reader |
| Links | `packages/router/src/waiting.ts` | `aria-current="page"` on links to the page shown, `aria-busy` while one loads |

Two things about the looks. One that moves sideways must clip its `::view-transition-group`, or it is drawn over the rest
of a wide page. In `fade` both pages are added up (`plus-lighter`), so what they share never flashes.

### What a navigation waits for

Each thing that waits for the one before costs a round trip, which on a phone is 150 ms. So:

- The code that navigates (`navigation-engine.ts`) loads once the first page shows. A program that has it already, as one
  that calls `navigate`, uses its own (`provideNavigationEngine`) and asks for no file. The host for the Navigation API is
  part of it; only the one for older browsers is a file of its own.
- The code that sends requests (`packages/data/src/lazy-transport.ts`) loads when the page has loaded and the browser has
  nothing to do (`loadTransportWhenIdle`, `resource.ts`), and not with the first request.
- A page's components load at once, and its `$routed` runs after them. A parent's `$routed` ends before its child's
  begins, as it may turn the visitor away. Data that only changes with a build belongs in a module, and not in a request.

## Tests

A case with routes sets `url`, and every step records the address (`tests/harness/case.ts`). The reference joins patterns
in its own way (`tests/reference/routes.ts`). `tests/cases/routes.test.ts` has the behavior and
`routes.lazy.test.ts` lazy pages; the output and the errors are in `features/routes/*.test.ts`. The router's own tests are
in `packages/router/tests`, and built apps in a browser in `packages/vite/tests`.
