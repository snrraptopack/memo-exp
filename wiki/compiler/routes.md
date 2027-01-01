# Routes

**Folders:** `features/routes/`; the router side is `packages/router/src/route-reads.ts`.

Status (2026-11-12): `route="…"` regions, `route-to` links, the route table, reads of `route` and
`$routed` preparations are built, and a `suspend` route page whose param changes waits behind its
pending policy (the router scrolls once it commits). A client build loads a component imported only
for its routes with its route ("Lazy route chunks"). Server-backed preparations work end to end,
and a page the server renders links its lazy routes' styles (both 2026-11-14, below).

## What it does

Lowers the two routing attributes (`docs/07-routing.md`) to ordinary JSX before analysis, so a
route region gets the same tracking, adoption and delivery as any conditional:

```tsx
<main>                                  <main>
  <Home route="/" />                       {$routeRegion("…/Home:%2F") && <Home key={$routeRegion("…/Home:%2F")} />}
  <a route-to="/about">About</a>           <a href="/about">About</a>
</main>                                 </main>
```

- `routeRegion(id)` is the region's identity while its route matches (the path its match
  consumed), and null otherwise. The compiler runs a call it cannot see into inside a tracked
  computation, and the router reports the read there (`route-reads.ts`), so the region follows
  navigation with no special case in the compiler.
- Keying the content by that identity remounts it on a new path: `/story/1` → `/story/2` starts
  `Story` afresh, while a layout above it stays mounted. A query or hash change keeps it.
- `route-to` becomes `href`; with params, a query or a hash it is built by the router's
  `buildRoutePath`. The router's click handler makes a click on it navigate in place.
- It also gets `aria-current={currentPage(href)}` (`router/src/internal.ts`), `'page'` while the
  link's path is the page shown. A call the compiler cannot see into, so it follows `route.href`
  as any route read does. A link that sets `aria-current` itself keeps it. The reference
  (`tests/reference/routes.ts`) adds the same, with its own `$routeCurrent`. Routed pages were
  never static (their regions read the route), so a link costs no delivery. The `aria-busy` the
  router puts on links while it waits (`router/src/waiting.ts`) is the router's, not compiled
  output, so the case harness leaves it out (`tests/harness/serialize.ts`).
- Native POST forms stay browser-owned in the Navigation API path. A navigation with
  `NavigateEvent.formData` bypasses route interception, so the server receives
  the submitted body and can return cookies or redirects.
- The module of each root component (one no other component calls) installs the route table at
  its top with one call, `installRouteTable([...])`. A table held in a module binding would be
  state the compiler follows, and cost far more code.

## Files

| File | What it owns |
| --- | --- |
| `features/routes/index.ts` | `lowerRoutes`: runs on a first analysis, since joining routes needs the whole program; the lowered text is analyzed again (`analysis/frontend.ts`). A program without routes is analyzed once |
| `features/routes/collect.ts` | Per module: route elements (templates), calls of components, `route-to` links |
| `features/routes/graph.ts` | Route contexts, instances, full patterns and the checks across modules |
| `features/routes/lower.ts` | The text edits, the table and the `route:context` prop |
| `features/routes/base.ts` | The `base` option: checked, `/app/` read as `/app`, and written in front of a link (below, "Base path") |
| `features/routes/patterns.ts` | Pattern rules: leading `/`, no query/hash/empty segment, terminal `*`, unique params |
| `features/routes/declarations.ts` | `.auwla/routes.d.ts` from the full patterns (below, "Route types"); tested in `declarations.test.ts` |
| `features/routes/routed.ts` | `$routed` calls: their checks, server classification and the sources they make |
| `features/routes/routes.test.ts` | Output shape and every compile error, routes and `$routed` |
| `features/routes/routed.dom.test.ts` | Sources made inside a preparation are settled before it caches or returns them |
| `features/routes/split.ts` | Lazy route chunks: which imports load with their routes (`planRouteSplits`), and the printed importer's swap (`splitRouteImports`) |
| `features/routes/route-modules.ts` | Route modules: a module of several route pages printed once per page (`planRouteModules`, `routeModuleTrees`); what several pages share goes to one shared copy, and an unused import stays when its module does something as it loads |
| `features/routes/load-effects.ts`, `load-effects.test.ts` | What modules do as they load (`loadEffects`): which imports a route module's copy may leave out, and the modules and stylesheets it imports in their place (`droppableImports`) |
| `features/routes/split.test.ts` | Which imports split and which stay, and the loader each table entry gets |
| `optimize/route-regions.ts`, `route-regions.test.ts` | A component's region, `{$routeRegion(id) && <X key=…/>}`, shown as one value slot instead of a conditional: `routeRegion` gives an id or null, so the falsy branch writes nothing and the selector never waits. About 65 lines per route became about 15 (2026-11-20). An element's region keeps its conditional, whose branch clones a template. Per navigation it does no more work: one computation instead of two, no region anchors. A region reads `routeRegion(id)` twice (to choose, and as the key); `router/src/region-identity.ts` works each identity out once per matches array, so the second read is a map lookup; a query or hash change keeps the published matches array (`runtime.ts`, `sameMatchesAndTable`), so no region works it out again. The component's props are the site's `whileShown` inputs: an unmatched region skips their changes, as the conditional's selector did (before that, a prop change in an app with 11 routes re-ran all 11, 1.26x slower in `bench/navigation`). Timed against the same build without the pass (`optimize: { skip: ['route-regions'] }`) by `bench/navigation`: faster to mount and navigate, equal elsewhere. A region whose component takes no prop that changes (`<Page route="/p" />`, `TextSite.routeRegion`, `core/emit/sites.ts` `isRouteSlot`) is one runtime call, `routeSlot(text, owner, eager, read)` (`runtime/src/render-value.ts`). The runtime holds its computation, slot, guarded update and disposal, in the order the site ran them. Each route then costs `const r = routeSlot(…)`, `r.update()` and `r.dispose()`; five or more side by side share one call (below, "Routes side by side"). Triaxis's 17 routes: first page −827 B gzipped (2026-12-03). A region with changing props keeps the general site and its `whileShown` |
| `tests/cases/routes.test.ts` | Behaviour compared with the reference's own lowering (`tests/reference/routes.ts`) |
| `tests/cases/routes.lazy.test.ts` | Lazy pages loaded on navigation and before mount: props, children, params, module state, nested lazy pages, preparations |
| `packages/router/src/route-reads.ts` | Reads of `route` fields and regions, published per key on navigation |
| `packages/router/tests/route-reads.test.ts` | Which reads a navigation wakes |

## Route contexts

A route element inside another joins its pattern to the outer one. So does every route a
component renders when the component is called inside a route: the route around a call is its
**route context**, found lexically in the caller (children and render props belong to the
component that wrote them, as in the old compiler). A component rendered in two contexts has two
instances of each of its routes, with different full patterns; an instance's id is the context's
id, `>>`, the template's id.

Most components render in one context, which the compiler then knows: their region ids are
constants and nothing is passed at run time. Only a component rendered in several contexts reads
its context from the hidden prop `route:context`, which its callers pass (after any spread, so it
wins) and which an element never takes as an attribute (`runtime/src/dom-props.ts`). It is added
to the component's props pattern, so it stays out of `...rest`. The old compiler passed a context
parameter to every route-owning component.

## Reading the route

`route` (`@auwla/router`) is a facade whose getters report a read of one field
(`trackRouteRead`). A navigation publishes the key of each field whose value changed, so
`route.params.id` runs again when the params change and not when only the hash does. `params`,
`matches` and `matched` compare by value. `query` is one field, compared by the search string: a
stored `route.query` must change whenever any of it does, so a value derived from
`route.query.get('tab')` also runs again when another query key changes. The old compiler selected
literal query keys statically and skipped that run (`tests/r47-router-runtime.test.ts`, "updates
static route reads only when their selected values change"); the DOM is the same either way.

A navigation commits what it changed as it returns, as an event handler does (`enterCallback`);
inside a handler that navigates, the handler's return commits it. The DOM then updates when the
scheduler runs, as for any other write. The old compiler updated route regions synchronously
outside the scheduler, so old tests that assert right after `navigateRoute` with the default
scheduler differ by design.

## Preparations

`$routed(callback)` (`docs/16-routed.md`) is lowered in the same pass:

```tsx
export function Story() {                       $registerRoutedPreparation({ id: "./Story.tsx#routed:Story:0",
  const story = $routed(({ params }) => …);        server: false, prepare: ({ params }) => … });
  return <h1>{story.title}</h1>;                export function Story() {
}                                                 const story = $readRoutedPreparation("./Story.tsx#routed:Story:0");
```

- A route runs the preparations of the component it shows: the one its element calls, or for an
  element the component that writes it. Their ids go in the table entry's `metadata`, and the
  router runs them before the route commits (`router/src/preparation.ts`): the old page stays
  until the new one is prepared, and a returned `redirectRoute(…)` navigates instead. A returned
  error response (`error()` from `@auwla/server`, any `Response` that isn't 2xx) means the route
  can't show: the runtime matches the same URL around it (`skipRoutes`, the matcher's `accept`),
  so the catch-all shows, and the server answers with its status (below).
- The callback moves to the top of the module, so it may not capture a binding of the component
  instance. It reads `params`, `query`, `routeState` and so on from its context.
- Reading `request`, `state`, `services` or `platform`, or a `#server/` import, makes it
  server-backed. With `routedEnvironment: 'client'` its body and the `#server/` imports only it
  reads are dropped, and the router asks the server for its value; a client build also waits for
  the first route's preparations (`await prepareInitialRoute()`) before anything mounts.
- `$fetch`, `$read` and server function calls inside it are settled where they are made
  (`withRoutedSources`, `await read(call)`), so it computes, caches and returns data.
- `readRoutedPreparation` reports a read of the route's location, so a navigation that keeps the
  page but prepares it again (a new query) shows the new value.
- In an application (a program with routes, or one that calls `mount`), a preparation no route
  runs is an error; a component compiled on its own may declare one.

Writing these found a bug in callback boundaries (`compiler/handlers.md`, "Callbacks"): a function
handed to unknown code that builds a value from a source lost the readiness records declared at the
top of its body, which it then used undeclared (`features/handlers/callbacks.test.ts`).

## Server-backed preparations end to end

Checked on 2026-11-14 with real builds and the real server, no new code needed:

- **the compiler's Bun plugin** (`packages/jsx-plus/tests/server.test.ts`, the directory app):
  the server renders `/people/2` with the value its preparation read from `#server/people`. A
  link click in the client sends `POST /_aw/routed`. A client that starts on a
  server-rendered `/people/1` adopts the page with the value the server prepared: no request,
  and its nodes stay. Coming back to it later is a navigation, which asks again. Both optimization
  modes.
- **`packages/vite`** (`tests/next-plugin.test.ts`): the built server
  renders the page with its prepared value and answers `/_aw/routed`. The client's chunks
  hold the endpoint and not the server-only module's data.

## The page built anew after signing in (FINALIZE G1.23, 2026-11-27)

`reloadData()` (`@auwla/data`) starts the data over as the person signed in now: every reader in
use loads again from no data, cached entries (`{ scope: 'app' }`, restored page data) are dropped,
and the live channels open a new connection at once, since the server refuses the old session's
controls with 403 (`Channel.renew`). `clear()` is unchanged: it ends a runtime (a server request, a
cancelled hydration, a test) and starts nothing.

It then calls the listeners registered under `Symbol.for('auwla.data-reload')`; the router
registers one at module load (`active-runtime.ts`), so neither package imports the other.
`reloadPage()` prepares the current URL's routes as a navigation does (`prepareRouteEntry`: a route
now failing shows what matches without it, a redirect goes there), leaving history, scroll and
blockers alone. On success it renews the regions: `routeRegionIdentity` includes a generation per
route state once a page was renewed, and the runtime publishes a new matches array, so every
routed region remounts and reads its `$routed` value again. A later navigation keeps an unchanged
layout, as the generation stays. `reloadData(); navigate(...)` lets the navigation supersede the
reload's preparation, and the navigation then builds every region anew (`renewalOwed`,
`runtime.ts`). Until 2026-12-23 it did not: signing out on `/` and going to `/` kept the page of the
person who had left, and a layout that stayed on screen kept their values. `packages/router/tests/reload-page.test.ts`, `packages/data/tests/reload.test.ts`
and `packages/vite/tests/reload-data-built.test.ts` (a built app in a browser) check it.

## A route that can't show (FINALIZE D7, 2026-11-27)

Until then a `$routed` returning `error({ message }, { status: 404 })` answered 200 with an empty
page: the response was taken as the route's data. Now the preparation's outcome is `error`, with
the status, the JSON body and the route's id (`RoutedPreparationError`), and:

- **The first page** (`prepareInitialRoutedRuntime`): the runtime skips the route at the current
  pathname (`skipRoutes`), which resolves again; the prepared matcher refuses a leaf whose chain
  holds a skipped route, and the trie backtracks to the next match, usually `/*`. Its preparations
  run, and the outcome is the first error, so `RenderSession.status` gives the server's answer
  (both deliveries; `application-handler.ts`). The payload's `routed.skipped` lists the routes, and
  the browser restoring it matches the same way before it adopts the page, with no request.
- **A navigation** (`prepareRouteEntry`, every host): an `error` outcome resolves the destination
  again around the failed routes and prepares that; the commit then resolves around them too. A
  hash change keeps the catch-all; any other navigation, Back included, asks again.
- A layout's failure skips its pages; with nothing else matching, the page is empty and keeps the
  status. A thrown error is unchanged: 500 on the server, and a navigation `error` event.

Tests: `router/tests/routed-errors.test.ts`, `server/tests/routed-errors.test.ts`, and in a real
browser `vite/tests/routed-errors-built.test.ts` (adoption without a request, a link, the browser
files without `@auwla/server`).

**`route-status={404}`** on a route element says what a page it shows answers, since a wildcard
alone can't (`/docs/*` is a real page). `collect.ts` reads it (a number literal from 200 to 599,
only beside `route`, refused otherwise); `lower.ts` removes the attribute, so it is never an
attribute or a prop, and writes `status` into the instance's table metadata. The server's
`RenderSession.prepare` takes the deepest matched route's `status` when no `$routed` error set one
(an error's own status is more precise). `features/routes/routes.test.ts` and the server test above
check it.

## A lazy route's styles

A route component's chunk brings its stylesheets when it runs. On a page the server rendered,
that is after the page shows, so the route's markup would show unstyled first. Built on
2026-11-14, split by the project's table (`project.md`, "Where they go"):

- **Compiler.** A server build plans the same splits as the browser's, and only names each split
  component in its table (`componentKey`, no loader; `split.ts`, `lower.ts`). The router skips a
  key with no loader. `compileModulesDetailed` reports `routeComponents` (key → module), and the
  project's build carries it.
- **Server.** `RenderSession.routeComponents()` reads the keys off the matched routes once they
  are prepared, before any HTML is sent (`render()` returns them, a stream's `prepared` resolves
  with them). `ServerIntegration.routeStyles` maps keys to stylesheet URLs, and
  `withRouteStyles` (`packages/server/src/route-styles.ts`) links the missing ones before
  `</head>`, or before the outlet when the template's prefix has no head.
- **Tool.** Vite's client build finds each key's chunk and its CSS, with the CSS of the chunks it
  imports (`generateBundle` in `packages/vite/src/plugin.ts`), and the production delivery
  module carries `routeStyles`. The compiler's generated `serve()` passes the delivery module's
  `routeStyles` on (`server/application.ts`). The command line needs none: Bun's HTML bundling
  links a lazy chunk's CSS in the page already.

**Its script, too** (2026-12-26). The browser found the route's chunk only after the page's own script had
run and matched the route, a round trip late. `ServerIntegration.routeScripts` maps the same keys to
the chunk and those it imports, and `withRouteScripts` adds a `modulepreload` link for each that the
page doesn't name already. On a slow phone the first click in `bench/meta-frameworks` works about 150 ms
sooner. A page without a script gets none, and with a policy's nonce the links carry it. Vite's
development server gives no scripts, and neither does the command line's build.

Checked by `packages/vite/tests/next-plugin.test.ts`: the built server's page for `/profile` links
the route's own stylesheet in its head, and the home page does not. Also `split.test.ts` (the
server table and `routeComponents`) and `packages/server/tests/route-styles.test.ts`.

## Lazy route chunks

In a client build (`routedEnvironment: 'client'`), a component imported only to be shown by routes
loads with its route, not with the page (`docs/07-routing.md`, `features/routes/split.ts`):

```tsx
import { Profile } from './Profile';        (gone from the printed module)
<Profile route="/profile" />                createCompiledValue($readRouteComponent("./Profile.tsx#Profile"), …)

installRouteTable([{ …, metadata: { componentKey: "./Profile.tsx#Profile",
  moduleLoader: () => import("./Profile.tsx").then((m) => [m["Profile"]]) } }]);
await $prepareInitialRouteModules();
```

- **The router registers the component** (2026-12-03): the loader resolves to it, and the router
  registers it under the key (`route-modules.ts`). Each loader had registered it itself,
  `.then((m) => $registerRouteComponent(key, m["Profile"]))`, naming the key a second time. The
  loader reads the export by name, so the bundler leaves the chunk's other exports out (review
  2026-12-03: `() => import(…)` kept them), checked through each tool: `project/cli.test.ts`,
  `project/bun.test.ts` and `packages/vite/tests/next-plugin.test.ts`. It returns
  it in an array: a promise resolved with a component that has a callable `then` takes it for a
  promise and calls it (review 2026-12-03: such a page failed to register). A loader written by
  hand may still register the component itself (`tests/module-resource.test.ts`).
- **No readiness in the loaders** (2026-12-03). In an app where unknown code may hold a source
  (`sources.md`), the source flow wrapped every loader: two `whenSourceInputs`, three
  `readSourceValue` and a `sourcePathInput` per route, in every visitor's first page (about 15 B
  gzipped a route). `tableLoader` (`sources/reach.ts`) knows a loader in the table handed to
  `installRouteTable` of `@auwla/router/internal`, the compiler's alone: its `import()` brings in
  no unknown code, and nothing in it holds a source or waits. An app's own manifest
  (`createRouteManifest`) keeps its readiness (review 2026-12-03: the rule took any framework
  call's table, and an inline manifest left a fetched message blank; `reach.test.ts`).
- **The table leaves out what the router tells from the rest** (2026-12-03): `fullPattern` when
  it is the route's own pattern, the parameters, which the router reads from the pattern, and
  `chain` for a route inside no other (`CompiledRouteEntry`, `router/src/internal.ts`;
  `routes.test.ts`, `tests/compiled-table.test.ts`). With the loaders, an app of 17 routes sends
  0.3–0.4 kB less gzipped with each page.

- The bundler splits at the `import()`. The router (`router/src/route-modules.ts`) runs a route's
  loader before a navigation to it commits; the module holding the table waits for the first
  route's before anything mounts (`prepareInitialRoute` when there are preparations, which loads
  modules too). A lazy page's `$routed` preparation registers when its module evaluates, which is
  before the router runs it.
- The program is analyzed with the static import in place, so the component compiles exactly as an
  eager one. Only the printed importer changes, after linking: its import goes, and each use reads
  the component from the router when the route shows it.
- An import is split only when every use of its name is the tag of a route element, it names one
  export (not a namespace) of a program module, no other binding of the importer has its name, and
  no static import reaches the target from an entry except through split imports. A module the page
  loads anyway would only add a wait. A server build keeps every import: it renders any route at
  once.
- The loader's specifier is relative to the module that holds the table, with its extension, so it
  names one module wherever the import was written.
- `compileModulesDetailed` reports `routeLoads`: the split components each full pattern loads
  before it shows, those of the routes around it included (`/settings/account` loads `Settings`).
  The build report adds up each route's chunks from it (`project.md`, "Build report").

Writing the cases found two router bugs, both fixed (`packages/router`):

- **A table installed again kept the old table's metadata on the current route.** A new resolver
  whose matches had the same ids and params kept the old match objects, so a hot update or a fresh
  app went on running the old loaders and preparations until a navigation. A new resolver's matches
  now replace them, without notifying anyone, since no read changed (`runtime.ts`,
  `tests/compiled-table.test.ts`).
- **A cached lazy component was trusted for any table.** The module cache is shared across
  runtimes, keyed by the component's key, so a second table whose key named another module (an app
  evaluated again, two builds in one page) was shown the first one's component. A component is now
  reused only for the loader that loaded it; another loader loads its own, and the page on screen
  keeps reading the old one meanwhile (`route-modules.ts`, `tests/module-resource.test.ts`).

And one more found by the router's own suite: a compiled table was replayed onto every runtime
activated after it, including one created with routes of its own, so tests run after a table
test used the table's routes. A runtime given `routes` or a `resolver` now keeps them
(`own-routes.ts`); a server request's runtime, created without, still gets the table.

**A chunk gone after a deploy.** A page open across a deploy asks for a lazy route's chunk the server
no longer has, and the import fails with a `TypeError`. `prepareRoutedMatches`
(`preparation-capability.ts`) then loads the destination anew with `location.assign`, where the new
chunks are, and keeps the navigation pending meanwhile. Once: a note in `sessionStorage` lets the
same destination failing again within 30 s keep its error. An error the module throws itself, and
a server, keep theirs (`tests/module-resource.test.ts`).

The harness's delivered run now renders from a server build (`routedEnvironment: 'server'`), as an
application's server does, and prepares the request's route before rendering
(`tests/harness/run.ts`). It had loaded the browser's build twice, which shared one router, so its
"server" render read the browser copy's lazy component.

## Routes side by side

An app lists its pages one after another, `<Home route="/" /><Docs route="/docs" />…`. Each is a
route slot (`routeSlot`, the `optimize/route-regions.ts` row above), and in a client build each
lazy page's slot differs from the next only in what it names: the region's id, its preparation
site, and the page, read from the router by its key. Five or more such slots side by side ship as
one call (`core/emit/route-runs.ts`):

```js
_MD.routeSlots(_text, _slotOwner, true, [["./src/App.auwla#route:App/Home:%2F", "./src/Home.auwla#Home"], …],
  (_row, _index) => _MD.readPreparationScope(_id, _index, () => $routeRegion(_row[0]) && …($readRouteComponent(_row[1]), …)),
  (_row, _index) => _MD.releasePreparationRead(_id, _index));
```

- **Which slots join.** Consecutive sites whose placeholders are consecutive siblings (`template.ts`,
  `follows`). The runtime (`routeSlots`, `runtime/src/render-value.ts`) reaches every placeholder
  from the first before any slot writes, and reads, updates and disposes the rows in order, a row's
  release before its slot, as the slots did one after another.
- **What a row may stand for.** The slots' reads and their own disposal must have one shape. A
  difference may be a primitive literal given to one of the framework's calls the compiler writes:
  `routeRegion(id)`, by the name the module imports it under, or the runtime's
  `readPreparationScope`/`releasePreparationRead`. A row gives it back unchanged. No other literal
  moves: a bundler reads some where they stand, `import("./data.ts")` or
  `new URL("./image.svg", import.meta.url)` in a page's props, and five such pages side by side lost
  their data modules and images in a Vite build when rows held them (review 2026-12-04; each tool's
  test "keeps the imports of pages side by side"). A list of such forms would miss the next tool's,
  so the rule names what may move, not what may not. Or it may be a lazy page: the emitter is
  given the module's splits (`compile-program.ts`, `emitDom`), and reads such a page as
  `reader(row[k])`, which is what `splitRouteImports` prints there, read at the same moment with
  the same key. A literal counting 0, 1, 2… is the index. Anything else, such as a local component
  or a prop that differs, keeps a slot per region.
- **Why five.** The call costs about 120 B gzipped (the runtime's loop, the rows' brackets) and
  saves about 26 B per slot. On apps of N lazy pages bundled whole, folding changed what ships by
  +67, +32, +14, −3 and −36 B for N = 2 to 6 (2026-12-04), so a shorter run keeps its slots and no
  app grows (`SHORTEST_RUN`).
- **Navigation.** The placeholders after the first are not named: `locals.ts` drops a navigation
  variable nothing reads, and one read only by a dropped one, so only what follows the run is still
  reached.

Triaxis's 17 routes (2026-12-04): its `App`'s render went from 1131 to 612 B gzipped; with a
component returning its clone (`core.md`), the first page −620 B and every route −574 to −732 B
against the day's start. Tested in `route-runs.test.ts`, the case "lazy routes: pages listed side by
side each show in their place", `runtime/tests/route-slot.test.ts`, and through each tool (the
command line's `cli.test.ts`, the Bun plugin's `bun.test.ts` and Vite's `next-plugin.test.ts`, each
pinned by turning folding off).

## Route modules

A bundler splits chunks at modules, never inside one. So a module exporting several route pages
loaded all of them with any one: Triaxis's `DeskRoutes.auwla` holds `/desk`, `/desk/drafts`,
`/desk/analyses/:id` and `/desk/payments`, and opening `/desk` downloaded the analysis editor.
In a production browser build such a module is printed once more per page
(`features/routes/route-modules.ts`, 2026-12-03), each copy with its page and only what it uses:

```text
./src/desk/DeskRoutes.aw-AnalystDesk.auwla     AnalystDesk, AnalysesBoard's import, the shared helpers
./src/desk/DeskRoutes.aw-PaymentsPage.auwla    PaymentsPage, PaymentsBoard's import, …
componentKey: "./src/desk/DeskRoutes.auwla#AnalystDesk",
moduleLoader: () => import("./desk/DeskRoutes.aw-AnalystDesk.auwla").then((m) => [m["AnalystDesk"]])
```

- **The key stays the module's own.** The server renders the module as written and names its
  pages by the same key, so its stylesheet links (`routeComponents`, now the copy's path) and
  the page's takeover agree. A page's stylesheets are those its copy imports
  (`project/stylesheets.ts`, `withRouteModules`): the copy is read from its output, its
  specifiers resolved as in the module the key names, and that module counts as loading only as
  its copies (review 2026-12-03: `routeStylesheets` had come out empty).
- **The module's own lazy routes are split first** (`compile-program.ts`, review 2026-12-03). A
  page that shows a nested lazy route reads it through the router (`split.ts`). Split after
  copying, the copy had already dropped the router's reader as unread and then called it, so
  `/edit/nested` threw; the other pages' copies kept the nested route's module as a bare import
  and ran it early.
- **Only where copying changes nothing a program sees** (`planRouteModules`): the build is a
  browser's and not a dev build (hot replacement swaps modules by path); two or more of the
  module's exports are split pages; nothing but their route loaders imports it; and its top level
  only declares. That means imports, functions, types, `const` holding a primitive or a function,
  and its stylesheet. A module-level `let`, an object, a call, or any statement that runs on load
  would run once per copy, so such a module stays whole. So does one that assigns a top-level
  name anywhere (`common = other` in a page, review 2026-12-03). The shared copy's names reach
  the pages as read-only imports, and a page holding its own would change only its own, where
  the module had one binding every page saw change. A module that names the global `eval` at all
  stays whole too: `eval(…)`, `(eval)(…)` and `(eval as typeof eval)(…)` are direct calls whose
  code can read any of the module's names, and a copy keeps only those it sees read (review
  2026-12-03).
- **What a copy keeps** (`routeModuleTrees`, on the compiled module after linking): its export, and
  every top-level declaration it reaches. A statement that only does something stays when every
  declaration it names stays: `defineComponent(Page, …)` goes with its page. A routed
  preparation's registration names none, so every copy keeps every one; registering twice stores
  the same definition. One with no names (a stylesheet) stays. Each tree is printed from its own
  copy: printing changes nodes in place, and a specifier resolved for one copy was already
  relative for the next, which then skipped the `#server-functions` rewrite.
- **One function, one object** (review, 2026-12-03). Every page used to hold its own copy of a
  helper both used. A registry or cache keyed by the function then saw two objects where the
  module gave one. Now a function or class that two pages reach goes, with what it reaches, to
  the module's shared copy, `DeskRoutes.aw-0shared.auwla`. That copy exports what the pages
  read, and they import it. The name starts with a digit, so no export can take it. A page that
  another page renders is shared the same way, and its own copy re-exports it. Without shared
  functions there is no shared copy. If a shared page is a default export, a copy can't import
  it back by name, so each page's module re-exports the page from the whole module.
- **What loads first** (review, 2026-12-03). A copy used to drop an in-program import its page
  reads nothing from. If `./Init` registered something as it loaded, `/board` then rendered
  before it ran. Now a copy drops such an import only when the module only declares, and imports
  in its place what loading it did, in the order it ran (`load-effects.ts`): each module beneath
  it that does something and each stylesheet, passing through the modules that only
  declare. A module's imports run depth first, in the order it names them, before its own top
  level, so leaving out top levels that do nothing leaves what runs, and its order, as it was.
  - A module only declares when computing its values runs no code: literals; its own names and
    imports; objects and arrays of such values; functions; `&&`, `||`, `?:`, `===`; `undefined`,
    `NaN` and `Infinity`. A regular expression is an object: making one runs nothing, but
    converting it (`` `${/x/}` ``, `/x/ + ''`, or as a computed key, `{ [/x/]: 1 }`,
    `class { [/x/]() {} }`) runs `RegExp.prototype`'s, which a program may replace (review
    2026-12-03). A computed key counts only when it is such a value (`quietKey`).
  - No call counts, not even of a built-in (review 2026-12-03). A program or a polyfill may
    replace `Intl.DateTimeFormat` while it runs, so the compiler's own proves nothing, and the
    bundler keeps `new Intl.*(…)`, `Object.freeze(…)` and `Math.PI * 2` as effects too (checked
    with rolldown). An earlier rule ran the built-in in the compiler, which ran whatever the
    build's host had put there.
  - A property read may run a getter, a spread an iterator or getters, and `+`, `` `${x}` `` or
    `-x` an object's `valueOf` or `toString`. None counts, except on literals (review 2026-12-03:
    `const flag = config.flag` ran a getter on load). Nor does a destructuring declaration
    (`const { flag } = config`, `const [a] = list`).
  - No name may be read before it holds a value: `const a = b; const b = 1;` throws (`readyBefore`),
    and so may an import on an import cycle, whose module may not have run yet. The modules of a
    cycle are passed through only together, when each only declares and none reads an import as it
    loads; otherwise the copy imports the one it reached, which runs the cycle as it did (review
    2026-12-03: a two-module cycle threw a `ReferenceError` before, and loaded once split).
  - Stylesheets come along (review 2026-12-03): opening `/board` first showed black text, and red
    after visiting `/edit`, because the copy left out a module whose only effect was `form.css`.
    Each page now links the global stylesheets of every module its copy leaves out.
  - A class only declares when `extends` names a class declared above and nothing is decorated:
    `class Tool extends Base {}` reads `Base.prototype`, which ran a proxy's getter on load when
    `Base` was imported (review 2026-12-03).
  - A copy moves an import when the compiler resolved its module or the project host confirmed
    its stylesheet path. The project asks the host about the stylesheet from its original
    importer and verifies the file (`project/collect.ts`). The copy uses the resolved path, which
    can differ from the authored specifier. If the host leaves the stylesheet unresolved or
    returns a virtual module, the copy imports the original module so the bundler sees the
    original importer. A stylesheet extension alone cannot establish where an import points.
    `#server-functions` and the aliases `resolveImport` maps to program modules still use the
    resolved module path.
  - Each import keeps its attributes. A JSON module the compiler doesn't resolve stays with its
    module, which keeps its `with { type: 'json' }`: moved without it, it failed with
    `ERR_IMPORT_ATTRIBUTE_MISSING` (review 2026-12-03).
  - `using` and `await using` dispose of their value as the module finishes loading, so they
    count as doing something (review 2026-12-03). A module with `import defer` or `import source`
    does too, since a bare import in its place would run the module now; a copy reading nothing
    of such an import drops it.
  - An import whose names nothing reads as a value is the build's to decide: TypeScript erases
    it, unless `verbatimModuleSyntax` keeps it, and the compiler doesn't know which (review
    2026-12-03: split, a page ran an initializer the unsplit build erased, and under
    `verbatimModuleSyntax` dropped one it ran). A copy keeps such an import of its module as
    written, so the build makes the same choice, and passes through a module holding one only
    when what it imports does nothing either way (`buildDecides`). Checked in production builds
    under both settings (`packages/vite/tests/next-plugin.test.ts`). Its cost falls only on an
    unread import of a module that does something, which linters flag.
  - An `@auwla/…` import is left out only when its package declares it free of side effects
    (`"sideEffects"`, which the bundler follows too): `@auwla/runtime/hydrate` installs the
    hydration runtime, and a split route skipped it when the rule was the `@auwla/` prefix (review
    2026-12-03). `load-effects.test.ts` checks `frameworkQuiet` against every package's exports.
  - A path is written from the copy, however far up it lies: a workspace's sibling package's
    `../business/src/global.css` was printed as written, one folder short, and the build failed
    (review 2026-12-03, `specifierFrom`).
  - A pure barrel adds nothing, by its contract.
  - A component's own `<style>` (`.auwla`) moves with it (review 2026-12-03). Compiling turns it
    into an import of `./X.auwla.css` appended to the component, a file no host can confirm, since
    the compiler writes it. That made every styled `.auwla` component count as doing something,
    and each page loaded every styled component of its module. A copy now takes the module's own
    stylesheet path from the program (`ownStylesheets`) before asking the host.
  - **Load twins** (`load-twin.ts`, 2026-12-03). A component that makes a formatter at its top
    level (`const date = new Intl.DateTimeFormat(…)`) does something as it loads, so every page of
    its module downloaded the whole component for that one call. Such a module is printed in two:
    `X.aw-0load.tsx` holds the declarations that do something and what they read, and the module
    imports it after all its other imports, once bare and once by name. A copy that reads nothing
    of the module imports the effects of the module's imports and then the twin, so the work runs
    once, in the same order, and the page downloads none of the component.
    - `twinNames` (`load-effects.ts`) decides which modules can be: not on a cycle; no global
      `eval`; the moved statements are `const`, `let`, functions or classes, render nothing, read
      no import, `import.meta`, `import()` or top-level `await`, and nothing else assigns their
      names; every statement left behind only declares.
    - Compiling may rewrite a declaration after that decision, so `loadTwinTrees` checks the
      compiled tree again. A declaration may read the framework's imports that only declare
      (`_data.whenSourceInputs(…)`); the twin imports those too. A declaration inside the frame the
      compiler opens for a module's state (`_sharedScope.enter()`) or a computation (`.begin()`)
      ran with what the frame tracks, so it stays. When the check fails the twin is
      `import "./X.tsx"`, which loads the whole module as a copy did before; the bundler merges it
      away.
    - The twin imports first what loading the module's imports did, without stylesheets
      (`LoadTwin.after`): the modules beneath them that do something, and their twins. The
      module's top level ran once its imports had finished. A twin importing nothing sat beside
      them in the copy, and ran while one waited on a top-level `await` (review 2026-12-03:
      `setup started → formatter → setup finished`; `tests/cases/routes.lazy.test.ts`, "… waits
      for what its module waited for"). A component's imports usually only declare, so a twin
      usually imports nothing.
    - Behind a namespace boundary the module's code is printed at its implementation, not its
      facade (`EmittedModule.implementation`, `link/modules.ts`); the twin splits that.
    - A twin's specifier keeps its extension, and its stylesheets are collected under its source
      (`project/stylesheets.ts`).

  A re-export a page keeps (`export { Board } from './Board'`) stays among the imports, where it
  was: printed after them, `./Init` named below it ran first (review 2026-12-03). A nameless
  import of a module an earlier nameless import already loads goes (`addImports`): the
  compiler's own import of a module (`_read_format`) and the author's would each go bare. An
  import with names doesn't count, since the build may erase it: after `import { unused } from
  './Init'`, dropping `import './Init'` lost the initializer (review 2026-12-03).

  Any other unused import stays without names, where it was, and so does a re-export a page
  doesn't keep: `export { marker } from './Init'` ran `./Init` with the module whatever a page
  used (`reexportedModule`, review 2026-12-03). A package's import follows the same rule: a copy
  keeps the names it reads, or none, and the package still loads first. An earlier rule kept an
  import it guessed was a package's whole, from the specifier, so an alias (`~/Table`) loaded the
  other pages' components in every copy (review 2026-12-03). An import the module never read as
  a value is dropped, since a TypeScript build drops it anyway. For the same reason a copy that
  reads only a type of an import (`(): Shape`) keeps it without names: `import { Shape } from
  './Init'` alone would be erased with the types, and `./Init` would no longer run first
  (`valueNames`, found in review 2026-12-03). On Triaxis the shared copies are 0.4–0.7 kB.
- **Measured on Triaxis** (gzipped JavaScript a visitor downloads, first page included):

  | Route | Before | After |
  | --- | --- | --- |
  | `/desk` | 116.2 kB | 85.2 kB |
  | `/desk/drafts` | 116.2 kB | 82.4 kB |
  | `/desk/payments` | 116.2 kB | 81.2 kB |
  | `/desk/analyses/:id` | 116.2 kB | 106.7 kB |
  | `/pricing` | 113.2 kB | 84.2 kB |
  | `/sign-in` | 113.2 kB | 89.5 kB |

  The first page grew 0.6 kB: the table's loaders name more chunks, each with its own preload list.
- Tests: `route-modules.test.ts` (the copies); `load-effects.test.ts` (which modules do nothing
  as they load, and which get a load twin); `load-twin.test.ts` (the compiled module printed in
  two, or left whole); `project/page.test.ts` (a route's stylesheets through a twin);
  `tests/cases/routes.lazy.test.ts` ("pages of one module each load
  their own copy of it", server-rendered and taken over too; "… keep what loads first and one
  object per function", which runs the copies); `server/application.test.ts` (each copy imports its
  own facades); a Vite build's chunks and stylesheet
  links (`packages/vite/tests/next-plugin.test.ts`); the command line's report (`cli.test.ts`).

## Base path

An application served below a prefix (`/app/`) declares it with the compiler's `base` option, which
the Vite plugin takes from Vite's own `base` when that is a path (2026-11-16). Route patterns stay
written from `/`; the prefix belongs to where the app is served, not to its routes.

- **Links** carry it: `<a route-to="/about">` compiles to `href="/app/about"`, and the root to
  `href="/app"`, so the `href` is right in server HTML, in a new tab and before any script runs.
  The object form writes `"/app" + buildRoutePath(…)`.
- **The router** reads route pathnames below it. The table gets it as a second argument,
  `installRouteTable([…], "/app")`, which calls the router's `setApplicationBasePath`
  (`packages/router/src/active-runtime.ts`): the runtime made before any application code ran
  (the browser's default one) reads its pathname again under the base (`replaceBasePath`,
  `runtime.ts`), and every runtime activated later gets it before the table, as a server request's
  does. A runtime with routes of its own keeps its own base, as it keeps its own routes, and so
  does one created with a `basePath` (`own-routes.ts`). `serve()` gives each request's runtime its
  integrated application's base, or `/`, so another application in the process (a test loading
  several built apps) cannot move it; a page a server function returns reads its routes from `/`,
  since the function's path has the base taken off (2026-12-12). A page request outside that base
  is Not Found (`withinBasePath`, the router's own rule, asked in `application-handler.ts`): its
  router would refuse the URL, and the render threw it as a 500 (`cloudflare-host.test.ts`, a
  Worker at `/demo/` asked for `/`). The base names the table too:
  the router keeps each table by the base it was installed at, and a render given a base matches
  with that one (`routeTableAt`), or with none when no table was installed there. So a host that
  mounts two applications at two bases, with one copy of the router, serves each with its own
  routes; replaying the latest table gave the first the second's (2026-12-12). A table
  without the argument mounts the application at `/` again (2026-11-21): an application has one
  table, so a hot update that removed `base` must not keep the old prefix.
  `navigate('/about')` writes the base in front; a link outside the base is a document navigation.
- **No base, or `/`**, adds nothing: the output is byte for byte what it was.
- A base must be a path (`./` and full URLs only place assets) with no parameter, wildcard, query
  or hash; anything else is a compile error.
- Checked in a browser: Common Ground served by Vite at `/cg/` loads, its links carry `/cg`, a
  click navigates in place, back returns and a deep link loads its page. Tests:
  `features/routes/routes.test.ts` (output) and `packages/router/tests/base-path.test.ts`
  (behaviour, in its own file: a base belongs to the process once declared).
- A runtime with no location yet (no page and no history: a server bundle installing its table as
  it loads, before any request) has only the fallback `/`, so a base moves it to the base's root
  instead of refusing it. Once a location is set, one outside the base is refused again (found by
  the Vite acceptance run, 2026-11-16).
- **The server's own endpoints** (FINALIZE P6, 2026-11-28). The browser calls `/_fn/…`,
  `/_aw/live` and `/_aw/routed` below the base, so a proxy that sends only `/app/` to the server
  reaches all of it. Their paths stay `/_fn/…` as names (a read's key, the data sent with a page, a
  live subscription, a page's in-memory calls); only the request sent moves. The client facades set
  the base in the browser (`serverFunctionClient`, `__aw_base("/app")`, `@auwla/data`
  `server-base.ts`): the data runtime's fetch, which the shared live stream also uses, and a
  socket's URL put it in front. The router's routed fetch uses `applicationBasePrefix()`. The
  delivery module gives the server `base` (`delivery.ts`), and the application takes it off those
  three paths before routing (`@auwla/server` `base-path.ts`); calls at the root still work. The
  author's routes (`app.get`) are matched as written. Tests: `packages/data/tests/server-base.test.ts`,
  `packages/server/tests/base-path.test.ts`, `compiler/src/server/functions.test.ts` and
  `delivery.test.ts`, and `packages/vite/tests/base-path-built.test.ts` (a built app behind a proxy
  that forwards only `/app/`: reads, a live read, routed work, a change and navigation, nothing
  outside the base).

## View transitions at publication (FINALIZE I11)

Mounting `<Transition>` installs an optional callback in the active application
runtime. `publishNavigation` calls it once the destination is prepared. The
callback checks the navigation ID before running the delayed publication. The
registration is released when the last boundary leaves. Route completion
waits for publication and DOM readiness. The browser's animation finish is
independent of route completion.

A `<Transition>` without `change` is only for `createTransition()` and does not install the callback. A host other
than a browser puts its own way between pages around the app's (`installRouteHost`, `runtime/src/route-transition.ts`):
it is given the app's callback, if there is one, and its answer is what the router goes by.

The callback is also told which way the navigation went, once the page is published: `forward`, `back` or `replace`,
by the place in the history before and after (`publishNavigation`). A link to the page that a step back leads to counts
as `back`. The region passes that on as a view transition type, or what its `types` returns in place of it. A step that
the browser has shown itself, as Safari does for a swipe (`hasUAVisualTransition`), plays nothing more.

`look` becomes the region's `view-transition-class` while it is captured. The ready-made looks are plain CSS
(`runtime/transitions.css`). An old page that was scrolled would be drawn at the top of its box, where the new one
begins, so the region also has `--aw-shift` set on the root: how far down the old one starts.
The browser draws both above the whole page, so nothing the region stands in cuts them off. A look that moves sideways
(`slide`, `push`) therefore clips its `::view-transition-group` at the sides, for a region that is a column in a wide
window (`transition.test.ts`). A new look with `translateX` needs the same.
In `fade` both pages take the same time in the same way and are added up (`plus-lighter`), so what they have in common
never changes. One out before the other is in shows what is behind them: a colored band flashed white at each page of
the website. A native page has no blending, and shows a little of what is behind them halfway.

`@auwla/runtime/transition` provides the named DOM region and the explicit
`createTransition().run(update)` API. The region stores its selection function
in the current application. The callback chooses a mounted region by comparing
the old and new locations, with a containing region giving precedence to a
chosen descendant. The browser captures the old view, the callback performs
the update and drains the application commit, and the new region is named for
the second capture. Temporary inline names are restored after capture. CSS
names authored by the app can capture additional elements in the same transition.

The public transition entries are optional. Browsers without the API, hidden
documents, reduced-motion preferences, and equal selector values use ordinary
publication. Test that a superseded callback cannot publish its older route
(`packages/router/tests/transition.test.ts`).

## Scroll policy around a destination

`ScrollRestoration` exposes the existing viewport coordinator with a scoped
policy. When the program imports the component, route lowering wraps matched
values in `scrollRoute(id, value)`. Those markers and the component register
DOM ranges in the application runtime. The router reads the deepest applicable
policy against the destination's rendered match. A policy on an outgoing route
does not affect the incoming route. There is no layout box around either range.
Programs without the import keep their existing route lowering.

On the server both wrappers render their children through a content holder.
The holder accounts for the fragment and end text, and the wrapper reserves
one more creation for the browser's opening comment. This keeps nested route
content aligned during adoption. Only the browser registers scroll ranges.
The scroll policy case in `tests/delivery/adopt.test.ts` checks plain rendering
and reuse of the original section and input.

Before a view transition captures its new DOM, `publishNavigation` gives the
coordinator a chance to run the pending restore. `isRenderReady` distinguishes a
synchronous commit that already happened from a region still waiting for data.
Scroll applies once, before capture when the DOM is ready, and otherwise waits
for render readiness. An `after-transition` policy waits for the browser's
finish promise. A `delay` begins at the chosen phase, and its timer shares
the cancellation path with scheduled frames. The coordinator records the viewport
position after applying the policy, so movement during a wait cancels restoration
even when a scrollbar drag sends no wheel or key event. Scroll intent also skips
the active route view transition so the browser shows the live page. The Navigation
API retargets the pending restore to the committed history key.

Focused tests are in `packages/router/tests/scroll.test.ts`. The built browser
test records the scroll position inside the native update callback and covers
Back and Forward into both root and nested policies.

## Announcing the new page (FINALIZE N5, 2026-11-28)

A page load announces itself; a client navigation only swaps content, so a screen reader user
didn't know the page changed. The router's runtime (`packages/router/src/announce.ts`, wired in
`runtime.ts`'s `setLocation`) calls `announce(ready)` when a connected browser runtime moves to
another pathname, for every navigation type but `load`: a link, `navigate()`, Back and Forward. A
query or hash change alone says nothing. Once the page's render is ready (the same `ready` the
scroll coordinator waits for) and a timer turn later, after the page's `<head>` wrote the title,
it writes `document.title` (or the first `<h1>`) into a visually hidden `aria-live="assertive"`
region (`data-aw-announcer`), created on first use and emptied at each navigation so an equal title
is said again. Focus is not moved (`f2efb822`). A server's runtime, never connected, says nothing.
About 0.46 KB gzip on its own. Already there before this: `route-to` links get
`aria-current="page"` (the compiler, `currentPage`) and links to a page being loaded get
`aria-busy="true"` (`waiting.ts`). Tests: `packages/router/tests/announce.test.ts`;
`packages/vite/tests/announce-built.test.ts` (a built app in Edge: a link and Back).

## Route types

`.auwla/routes.d.ts` gives the router's `RouteTable` the app's full patterns, so TypeScript checks
`route-to` and `navigate` against routes the app has: each pattern's `input` (what building a link
takes) and `params` (what the router reads back, always text). The route lowering reports every full
pattern, sorted and once each (`CompiledModules.routes`); `routeDeclarations` makes the file's text
and the application gives it as `ApplicationBuild.routeDeclarations`: null when the app has no
routes, undefined when the client failed to build, so a tool keeps the file it has. A tool only
writes the text (`../rules.md`, rule 17); `auwla types` asks the Vite plugin to build for it.

## Rules

- `route` is a static string beginning with `/` on an element inside a component. A route element
  cannot also have `key`: its route keys it.
- Two routes the router could not tell apart (`/a/:x` and `/a/:y`, or `/` twice) are an error,
  unless one contains the other: `route="/"` inside a parent is the parent's own path, and the
  deeper route is the one a path shows.
- A catch-all cannot have child routes; a child cannot redeclare a parameter of its context.
- A component that renders routes cannot render itself.
- `route-to` goes on `<a>` only, with no `href` and no spread. Its target is a declared full
  pattern; with params it takes the object form `{ path, params, query, hash }`, params matching
  exactly.

## Testing

A case with routes sets `url`, its starting location (`tests/harness/case.ts`). Each observation
then records the location, so a link must navigate to the same place on the reference and in
compiled code. Each run gets a fresh route runtime; compiled code connects it itself (its route
table does), so a compiler that forgot to would show links that do not navigate. The reference
asks the router's public matcher which instance a path matches, and gives the router its own
matches so `route.params` means the same on both sides; which instance an element is, and what
it shows, is its own (`tests/reference/routes.ts`). It carries every route context on the calling
element rather than as a prop.

## Still to do

- A project's `stylesheets` still follows split imports, so a build-time page (no server) links a
  lazy route's stylesheet with the page's own.
- The reference settles no sources inside a preparation (its `$fetch` is its own), so cases with
  `$fetch` in `$routed` are compiled-only (`routed.dom.test.ts`).
