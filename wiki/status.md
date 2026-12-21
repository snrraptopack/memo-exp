# Status

Last updated: 2026-12-21.

The [universal components prototype](../wiki7/README.md) on
`prototype/universal-elements` runs a counter, a todo app and a designed
travel list from the same `.auwla` files in Chromium and in a Lynxtron desktop window
([native target](../wiki7/lynx.md)). The built-ins are `View`, `Text`,
`TextInput`, `ScrollView` and `Image`, styled by component
`<style>` blocks and `class` on both targets. A `<head>` can hold window
menus (`Menu`, `MenuItem`), which the desktop window shows in its menu bar
and a browser leaves out. A component's `<head>` sets the page
title in a browser and the window title on the desktop, through the runtime's
head target ([head](compiler/head.md)). `storage` saves values with one
synchronous API: in `localStorage` in a browser, and in a file the desktop
host reads before the page starts. An opt-in TypeScript mapper checks
component props and supports attribute completion. The SVG compatibility
check runs in a separate web fixture. The todo app and Huddle also run in
Lynx Explorer on an Android phone; iOS is pending. Huddle, a chat app with an Auwla
server, runs in Chromium and on the desktop from the same files: Auwla's router
with `<a route-to>` links, server functions and live queries all run on the
native page, over a web platform (`fetch`, `WebSocket`, `URL`, streams) the
target adds to Lynx's main thread. Live data goes over a WebSocket there, as in
a browser. Cookies are not supported on the native page yet. An app turns the target on with `universal: true` in
`@auwla/vite`: `auwla build` then writes its Lynx bundle beside the web build,
and `auwla desktop` and `auwla phone` open it in a desktop window or on a phone.
`auwla android` builds it as an Android app of its own, and `--release` signed for
Google Play, from the name, id, icon and server in its `native.config.ts`. The
app targets Android 16 and can fill the screen under the phone's bars
(`env(safe-area-inset-top)`). A `share.native.ts` beside `share.ts` replaces it
in the native build. Banter (`examples/banter`) is a chat app on Cloudflare, for a
browser, the desktop and Android. The starters run on an Android phone; the Android 16
changes and a release build are still to be tried on one.
`auwla-create` starts such an app from its universal templates, with or without
a server, and `@auwla/universal` is built and packed like the other packages.

[WebSocket rooms](compiler/server.md#websocket-server-functions) keep their session
through the Node and Vercel Node upgrade. Cloudflare releases a prepared session
if the native handshake fails. The browser retries interrupted or silent first
connections and reuses matching connections across component updates.

[Scroll policies](compiler/routes.md#scroll-policy-around-a-destination) now
render through server views and preserve child identity during adoption.

[List reconciliation](../wiki6/README.md) shares row matching across browser
and server builds. The [progress page](../wiki6/status.md) tracks verification.

The [app agent rules](../docs-next/best-practices.md#rules-for-your-agentsmd)
lead with reading the relevant guide, using Auwla's APIs, organizing code by
feature, and writing readable code. `docs-next/llms.txt` links to the rules.

The Cloudflare starter uses `cloudflare.config.ts` and `cf deploy --prebuilt`.
Wrangler projects use the existing delivery path with asset metadata from the
bundle. See [Cloudflare build output](compiler/project.md#cloudflare-build-output).

`bun run release:pack` prepares npm tarballs for selected framework packages and
prints each package as it packs. The package list scrolls within the terminal.
The picker, packed workspace dependencies, and starter version map use npm's
`latest` tags by default, with overrides from an earlier release batch
or explicitly set versions. It uses Bun's pack list and applies the release
versions in the staged tarballs. The workspace keeps its local links.
`bun run release:publish` checks and publishes a selected batch, with the starter
last. See [Prepare npm packages](../CONTRIBUTING.md#prepare-npm-packages).

The npm starter and its executable are now named `auwla-create`. The source is
in `packages/create-auwla`. A starter-only pack can reuse published dependency
versions from an earlier batch with `release:pack --versions-from`.

The [editor setup guide](../docs-next/getting-started.md#editor-support) describes
how to select stable TypeScript 7.1 for `.auwla` in VS Code and how to use standard
JSX in `.tsx` with TypeScript 5.7 through 6. The workspace and starter pin 7.1.2.
The tsserver plugin keeps its TypeScript 6 dependency.

The Cloudflare live-host decision records how the shared Durable Object is sized,
using Ember's room storage and SSE frames as examples. The browser checks ran in
local workerd. See [Cloudflare live delivery and capacity](compiler/server.md#cloudflare-live-delivery-and-capacity).

Elements removed by a branch, list or value slot can use `leave` with a CSS class
or a callback. The runtime keeps the element inert until the exit finishes.
See [leaving animations](compiler/conditionals-and-lists.md#leaving-leave-finalize-i16).

The compiler project supports `vercel-bun` and `vercel-node`. The Vite and Bun
build paths share the Function handler generator and the Build Output API writer.
The website selects `vercel-bun` in `vite.config.ts`. See
[deployment targets](compiler/server.md#delivery-and-runtimes).

The compiler's general type check keeps the Cloudflare `Element` augmentation
in the separate Worker JSX project. Source tracking and derivation share form
callback recognition through the core graph, and the structure check passes.

`@auwla/compiler/browser` compiles in-memory modules with Yuku WASM. A real
Chromium worker test compares output, styles, source maps and authored diagnostics
to the build-tool compiler, then mounts and interacts with the emitted app.
See [browser compiler](compiler/toolchain.md#browser-compiler).

`ScrollRestoration` selects a viewport policy for the destination route.
View transitions restore the ready destination's offset before the new
capture by default. A policy can delay restoration from readiness or
the end of the transition. Viewport movement during that wait cancels the
restore, and manual scrolling skips the active route animation. See
[routes](compiler/routes.md#scroll-policy-around-a-destination).

Named view transitions can wrap a route region or an explicit local update.
Browser captures start around publication of the prepared route so user CSS
can animate the old and new views. See [routes](compiler/routes.md#view-transitions-at-publication-finalize-i11).

The old compiler is gone (Phase 10's exit, `compiler/plan.md`). compiler-next is now
`packages/compiler`, published as `@auwla/compiler`; its CI workflow is `compiler.yml`.
Entries below this one keep the name they were written with.

Form actions execute on submission. The compiler skips treating their writes
as possible builders during form setup, which removes the extra checks around
the Notes demo's form initializer. See [derived values](compiler/state-and-derived.md).

The Notes demo exposed an event name mismatch. Explicit `onDoubleClick` now
registers the native `dblclick` event, matching `onDblClick` and spread props.
See [handlers](compiler/handlers.md#files-and-current-slice).

The Notes app exposed a snapshot initializer replaying when a shared body
builder woke up. Replay now preserves the snapshot once it has its first value,
including when it starts out waiting for a source. See
[snapshots](compiler/state-and-derived.md#snapshots).

Equivalent live reads in one server process now share scheduled `refresh`
checks, between different people too when `get` reads neither `request` nor `state`. The
existing `live` key still drives invalidation, and each subscription
runs its own middleware and initial read. See [server functions](compiler/server.md).

Triaxis exposed an unhandled rejection when a live query had rendered and the
error policy's retry failed again. The data runtime now handles the failure for
DOM listeners and preserves the rejected promise for callers awaiting the retry.
See [source error policies](compiler/sources.md).

Server-rendered forms that depend on a browser submit handler submit nothing until
the runtime attaches it, and can be filled in meanwhile. Triaxis's shared auth form uses normal `$forms` state
for its pending button. See [adoption](compiler/delivery.md#adopting-existing-nodes).

Interactive `page()` results now adopt their own numbered DOM on the first bind.
Generated POST server functions with an input schema or no arguments can be
HTML form actions. `$forms(action)` adds in-place submissions and carries
native validation state through SSR and hydration. See
[server function forms](compiler/server.md#server-function-forms).

WebSocket server functions use `define.function({ live, websocket })` and a typed
`#server-functions` connection. Draftroom uses one board connection for its
initial read, persisted edits, collaborator presence, cursors, and drag previews.
Bun uses native room topics and releases handshake data after opening. The
adapter disconnects subscribers whose native write buffers overflow.
See [WebSocket server functions](compiler/server.md#websocket-server-functions).

Draftroom exposed a compiler crash when source readiness wrapped a member ref.
The mutation emitter now uses the authored write target's receiver and key.
See [refs](compiler/refs.md).

Draftroom drawing also exposed missing readiness declarations in helpers with
nested reactive blocks. Readiness storage now stays with the enclosing
function invocation. See [sources](compiler/sources.md).

Prototype branch integration: the compiler-owned [read-only analysis API](compiler/analysis.md)
is built under `src/analysis/` and shares the existing frontend with production.
Its focused analysis/graph/parse/core/ref checks pass (82 tests); this does not
close the rewrite's acceptance or performance gates. JSX+'s first paired checking
profile passes 34 flow targets. Bounded mapper reuse and a runnable authored
task-board example are now built; their evidence, limits and next work are in
[wiki2/status.md](../wiki2/status.md).

The prototype also exposed an uncached attribute-setter mismatch: ARIA false
was omitted and true became empty. `runtime/src/setters.ts` now follows the
existing cached/spread rules; focused DOM and compiled loop examples cover it.
See [dynamic attribute values](compiler/core.md#dynamic-attribute-values).

## Current: Phase 10 (2026-11-06)

**Measured (2026-11-16): acceptance, second run** (`compiler/testing.md`, "Acceptance"). 779 pass and
1,111 fail on the 199 root files. 350 of the failures call the old program entry points, which throw
since 2026-11-10 (the old hydration plans and package artifact). Of the other 761, the 62 failing
lines that check the page or a call were each run: none is a compiler-next bug. They come from
positional props, effect and scheduling timing, approved rules, globals edited outside
compiled code, and the old hydration and runtime APIs. The rest assert the old generated text, its
errors, its internal signature or counts of its internal work. The run found one reference gap, a
source read inside a JSX spread, now fixed with two cases. Next: the old compiler's deletion.

**Decided and done (2026-11-16): which old error messages stay** (`decisions.md`). Only those for
programs that would show wrong output or fail: `innerHTML` with JSX children (`compiler/core.md`,
"plan") and `$effect` or `$cleanup` used other than as a direct call (`compiler/effects.md`). The
rest were the old compiler's limits and go with its tests.

**Decided and done (2026-11-16): one props object** (`decisions.md`; `compiler/components.md`,
"Rules"). Components take one props object, as in plain JavaScript; positional props are not kept.
A second parameter on a component used as a tag, and the whole props object shown as text, are
compile errors that say how to destructure instead.

**Done (2026-11-15): `mount` in the root component's own file** (`compiler/project.md`, "Mount in a
component's file"). `App.auwla` (or `.tsx`) can end with `mount('root', App)` and be the page's
entry, with no `main.ts`: the server build leaves the call out, hot replacement runs it once so the
file accepts its own edits, and a page that cannot change is still rendered at build time from it,
exported or not. The server pages example now works this way.

**Decided (2026-11-15): deleting the old compiler deletes everything only it uses** (`decisions.md`):
its tests and every piece of runtime, data, server or tool code only its output reaches. Programs
worth keeping stay as replay cases. Next: acceptance, measured again, then that cleanup.

**Done (2026-11-15): server pages, in the application** (`compiler/server.md`, "Server pages";
`decisions.md`, 2026-11-15). A server function's `page(<Board … />)` is extracted into a generated
page module, compiled as UI in both builds, while the handler stays backend code. Each page gets a
contract from what it alone reaches: a page that cannot change ships HTML and no code; an
interactive one ships its component and only the input paths its components read. The browser's
table of pages is a generated module every tool resolves. compiler-next's value slot now shows page
content, and the browser renders a bound page's component into its region (it does not adopt the
server's nodes yet, which the containing app's numbering prevents). A built application passes in
`server/pages.app.test.ts`, browser included (on Edge). The old plugin's remaining features are now
all in the project, devtools aside. `page()` works in `.auwla` server function modules too
(`packages/jsx-plus/tests/server-pages.test.ts`). The Vite suite's server pages test is written in
`.tsrx`, which compiler-next does not support, so it stays on the old compiler.

Also on 2026-11-15: rule A (body statements that build nothing run again when their reads change)
came over from `prototype/jsx-plus` with its merge (`compiler/state-and-derived.md`).

**Done (2026-11-14): native packages are found by the project, not a plugin** (`compiler/project.md`,
"Native packages"; `decisions.md`, 2026-11-14). `fileSystemHost` resolves an import of a native
package, installed or linked from the workspace, to its source file, with Node's lookup from the
importing file, so Vite, Bun and the command line compile the same files. `.lib.config.ts` is read
as a literal object and never run. The new Vite plugin only configures Vite around it; the old
plugin's native package suites (26 tests: built apps run, a linked workspace, live edits, a real
type check) pass through `AUWLA_COMPILER=next`. Packaging one is the project's too
(`packageLibrary`, `cli.ts package`), with no bundler, since the package is its source; the old
plugin's `auwla package` hands `source: true` configs to it, and both native package suites
pass on either compiler. Cloudflare is a build target of the application (`compiler/server.md`,
"Delivery and runtimes"): `cli.ts build --runtime cloudflare` writes `worker.js`, `client/` and
`wrangler.json`, and the built Worker renders, serves its assets and answers server functions in
workerd (Miniflare) in `project/cli.test.ts`. Server pages followed on 2026-11-15 (above).

**Done (2026-11-14): each server render owns the module state it writes** (`compiler/server.md`,
"Request isolation"; `decisions.md`, 2026-11-14). In a server build, a module whose state a
function outside server-only code writes keeps that state, with its versions, keys and batches, in
a record per render. The record is built from the module's own setup the first time the render
touches it, on the render's application runtime (`runtime/src/module-state.ts`). Bindings nothing
writes, server-only modules and the browser's build are unchanged. A module whose setup waits
(`let n = await load()`) is built per render too, before the render mounts (the user asked for it
the same day). `server/request-state.test.ts` is
no longer an expected failure: three requests to a built server each show `visits 1, items 1,
total 2`. The delivered cases found one mistake on the way, a module source described again for
every render, which replaced the browser copy's description in the same process; descriptions now
stay process-wide like templates. **Server-backed `$routed` end to end** was checked through the
Bun plugin and `packages/vite`, and needed no code (`compiler/routes.md`): a client starting on a
server-rendered page reuses the prepared value without a request. **A lazy route's styles on a
page the server renders** are linked in its head (`compiler/routes.md`, "A lazy route's styles"):
the server build's table names split components, the build reports `routeComponents`, Vite maps
them to their chunks' CSS (`routeStyles`), and the server links those of the routes it rendered.

Gate: types, 825 unit, 191 runtime, 171 data, 851 cases, 10 generators. Also jsx-plus 490 of 491;
the one failure, an editor LSP test, passes alone. Vite `compiler: 'next'` 8, editor extension 10.

**Done: a runtime `namespace`, `import x = a.b`, `import x = require('m')` and `export =` are
lowered** (`compiler/core.md`, "A namespace and export ="), so `tests/cases/core.namespaces.test.ts`
has state and components inside namespaces updating as the reference does. The old compiler rejects
all of these. Writing the cases found one real bug, in any module: a statement that assigns a value
and reads it (`let s; s = s || {}`, or what a namespace lowers to) depended on that value, so an edit
from a handler ran it again and reset it. `export enum E {}` written twice was also a syntax error.

Gate: 534 unit, 179 runtime, 171 data, 744 cases, 10 generators at 200 programs. Sizes: about +20 B
raw where a module has shared state.

**Done: a page that cannot change is plain HTML with no JavaScript** (`compiler/delivery.md`), at the
compiler level; `packages/vite` does not use it yet. The compiled program runs at build time in a closed
world, on the server's document. Pure helpers, `.filter().map()`, `Math.max`, loops, `if` returns,
classes and well-formed tables are now static, and each of those sends the whole page to the browser on
the old compiler. Every comparison case checks this: when the build says a page is static, its HTML must
match the reference and no step of the case may change it.

**Done: the acceptance switch** (`test-support/compiler-next.ts`, `compiler/testing.md`, "Acceptance"):
1,060 pass and 826 fail on the 199 root files that use the public compiler. It found that `style={…}`,
`class={[…]}` and `innerHTML` were written as plain attributes, in the browser too. All fixed, and the
reference with them, since it shared the mistake. Server rendering also runs compiled output now:
`string-document.ts` lacked `ownerDocument`, `remove()` and `replaceChildren()`.

Gate: 568 unit, 179 runtime, 171 data, 748 cases. Sizes: FlowOS +60 B raw, Octane +247 B raw for class
arrays and objects, which a class known to be a string should not pay for; that is still to do.

Adoption of server HTML is built (`compiler/delivery.md`, "Adopting existing nodes"): the server numbers
creations, the browser pools numbered nodes and a client render takes them. Every case also runs
**delivered** (server HTML, then adoption), and the reference now shares no code with compiler-next:
TypeScript 7.1 lowers its input (`typescript/sync`). A review's eight findings are fixed with cases.
Gate: 579 unit, 181 runtime, 171 data, 764 cases.

What a user typed, ticked or chose before adoption is put back and reported to its handlers.

Adoption numbers creations by region, so a branch the server builds once its data settles is reused
like the rest, and a server node the client could not use is reported to `onHydrateError`. Old
hydration markers over compiler-next output recover with a client render. A second review's two
findings are fixed (re-export modules before the root, same-named enums). Gate: 581 unit, 182 runtime,
171 data, 764 cases.

Re-running the root files with behaviour or hydration failures (2026-11-09): 31 of 283 now pass, plus
the 4 hydration tests fixed since. Of the rest read so far, most check the old compiler's internal work
(its generated text, its `App('App', null, [{ items }])` signature, hand-written old markers).

Reading the rest of those root failures (2026-11-10) found real bugs, each now fixed with a case:
an inline `Group` policy, an object rebuilt from its own fields (stack overflow in source reach),
region streaming of numbered pages, a module source that did not request again when its input
changed, a closed list missing an item edit made earlier in the same pass, a custom element in an
owner list, a stateless component's handler and a handed-out callback (a subscription, a timer, a
listener added by hand) whose writes waited for a microtask instead of committing as they returned
(`compiler/handlers.md`, "Callbacks"), and a `$read` whose replay went to a wrapper around the call,
so `refresh()` threw. The rest of those files check the old compiler's generated text, its positional
props (`Row(item)`), its entity ids or `setProps`, or differ by a decision: a global only test code
writes is not an input, a binding follows its source until a callback reassigns it, a function with
an effect in rows keeps them off row reuse, and refresh replays a promise from its initializer only
when a `const` in the same function makes it. Adoption still creates one empty text node per empty
dynamic slot (HTML cannot carry an empty text); the old compiler created none. Gate: 585 unit, 182
runtime, 171 data, 774 cases, 10 generators at 200 programs (the component generators now allow 600 s,
as the others do).

**Done: slots** (`compiler/components.md`, "Slots"), lowered to props and checked against the
reference's own lowering.

**Done: routes and `route-to`** (`compiler/routes.md`, 2026-11-12). A route region lowers to a keyed
conditional on `routeRegion(id)`, which the router reports to compiled computations
(`router/src/route-reads.ts`); reads of `route` follow each field. The reference lowers routes on
its own. Of the old router root tests, the remaining failures assert synchronous route updates with
the default scheduler, generated text, old options (`routedEnvironment`), `$routed`, the old
compiler's `if`/`else` attribute directives (not in compiler-next). A `suspend` element given a new
key now prepares again behind its pending policy (it showed its static part at once), which fixed
`tests/route-destination-identity.test.ts` (5 of 5, scrolling included).

**Done: `$routed`** (`compiler/routes.md`, "Preparations"). Callbacks register at the module's top,
routes list the preparations of the component they show, and a client build prepares the first route
before it mounts. Through the switch, `route-navigation-readiness` passes 8 of 8 and the reused-callsite
`$routed` test passes; the rest check the old compiler's metadata API or generated text. Writing it
found a callback-boundary bug (a handed-out function lost its source readiness declarations), fixed.

**Done: projects** (`compiler/project.md`). `createProject({ entries, host })` collects the modules
an app's entries reach and compiles them; `update(paths)` rebuilds after edits, reading only what
changed, and names the outputs that changed. Any tool can now compile an app without collecting
modules itself (the user asked, so the compiler works without Vite). Size so far: compiler-next's
source is 21.8k lines in 117 files (16.6k without comments and blank lines); the old compiler's is
50.9k in 259 (45.6k), though it still also holds package builds, server-function and server-page
analysis, source maps and `$snapshot`.

**Done: constant primitives** (`compiler/state-and-derived.md`, "Constant primitives"). A binding
that holds one primitive forever (`export const page = 1`, a `let` nothing writes, a template of
constants) has no reader, and markup reading it is static; before, it got a version, a reader and a
shared write batch, and each reading site a computation. Generated reader names now also avoid names
a module forwards with `export *`.

**Done: source maps** (`compiler/project.md`, "Source maps"). With `sourceMaps: true`, each output
has a map back to the authored file, through the TypeScript, slot, route and `require` rewrites;
moved authored code (slot content, `$routed` callbacks) keeps its places, and code the compiler
builds is unmapped.

**Done: constants through namespaces.** `config.title`, with `import * as config` and `title` a
literal `const`, reads that constant; a namespace's own property read no longer makes a value opaque.
A page reading two such constants went from 3.8 KB with a companion module to 1.3 KB.

**Done: Bun plugin and command line** (`compiler/project.md`, "Bun", "Command line"). `Bun.build`
with `auwla({ entries })` bundles an app compiled by compiler-next, companion outputs and
source maps included; `cli.ts check|build` wraps it.

**SSR from the project** (`compiler/server.md`), as the user asked, so Vite and the Bun plugin share
it. Done: server function analysis and facades (matching the old compiler exactly); the application,
a client and a server build over one host with generated barrel, facades, registry and `serve()`
integration; resolved specifiers printed as relative paths. The server folder is declared
(`server: { entry, folder }`), never assumed from a name. Module state nothing reactive reads needs no
reader (a server entry went from 2,757 bytes to 280; client builds benefit too). The Bun plugin and
command line build both programs: `cli.ts build src/main.ts --server server.ts --server-folder server`
writes `dist/client` and `dist/server.js`, which renders the page, serves the client's files and
answers server functions (tested).

**HMR, the compiler and runtime half** (`compiler/project.md`, "Hot replacement"), as the user
asked. With `hot: true`, a module exporting only components accepts its own update: the runtime
(`@auwla/runtime/hot`) remembers each component instance and mounts each live instance of an
edited component again in place, with its props, while other modules keep their state. Component
keys are names now, not offsets (`compiler/components.md`, "Keys"). Tested end to end on compiled
output.

**Vite on applications** (`compiler/project.md`, "Vite"): `auwla({ compiler: 'next' })` (or
`AUWLA_COMPILER=next`) compiles with compiler-next. Tested: a client build resolving an alias; dev
modules with hot boundaries, where a component edit is accepted by itself, a helper edit by its
component, and an entry edit reloads; a compile error in the overlay and its fix; SSR in development
(the native launcher) showing an edit on the next request; a full-stack build serving its page, its
script and a server function. Found while building it: the dependency scan deadlocked waiting for the
build, fixed by leaving scan resolutions alone. Since 2026-11-17 this is the only plugin: the old
one, the `compiler` option and `AUWLA_COMPILER` are gone (`compiler/plan.md`, Phase 10 "Exit", step
3), and what the Vite suite still finds is in `compiler/testing.md` ("Read again on the single
plugin").

Fixed: 7 `packages/vite/tests/vite-adapter.test.ts` failures, each "Failed to load /src/main.ts"
from a temp copy of the fixture. Windows gives the temp folder by its short name (`THEOPH~1`).
Vite 8.2.2, even with no plugin, refused to load a file whose real path differs from the root's
spelling; Vite is now 8.3.8 (root, `examples/octopulse`, and the plugin's peer range), which accepts
it. That exposed the plugins' own bug: Vite 8.3 gives the root by its real name, while an entry
given by its short name keeps that spelling in module ids, so comparing them as text put the app's
modules outside it, and Vite compiled their JSX as React. Both plugins now spell short names out
before comparing (`packages/vite/src/paths.ts`, `longPath`), and a test builds an app from its short
name (`next-plugin.test.ts`). Many other Vite tests hand temp-folder paths straight to the plugin's
internal functions, mixing spellings no Vite build produces (Vite resolves roots and ids to real
names); the tests' preload (`test-support/setup.ts`) gives the temp folder its real name, as Vite
would.

**The build-time page, in the project** (`compiler/project.md`, "Build-time page"), following the
user's direction that build features live in the compiler project: `initialPage` writes a page that
cannot change into its HTML, with no script and a `<link>` for each stylesheet the program imports,
in the order a browser applies them. Vite (`transformIndexHtml`), the Bun plugin (loading `.html`)
and the command line all use it; tested in each. Found on the way: a plain `import './app.css'` sent
any page to the browser (it was taken for code), and Bun gives a script-less page an empty script,
which the command line now removes. Styles need no extraction: compiler-next compiles no TSRX, so
the styles still to do are lazy routes' (after lazy route chunks).

**Lazy route chunks, in the compiler** (`compiler/routes.md`, "Lazy route chunks"): a client build
loads a component imported only for its routes by `import()` in the route table, before the route
commits, and before mount for the first route. The command line turns on Bun's `splitting`, and a
test checks that the page's script leaves the route's code out. Found on the way, all fixed: the
router kept the old table's metadata on the current route when a table was installed again, trusted
a cached lazy component for any table with the same key, and replayed a compiled table over a
runtime that had routes of its own (the cause of two `packages/router` tests that failed only in a
whole-suite run). The harness's delivered run now renders from a server build, as a real server
does. Still to do: a lazy route's styles on a server-rendered page.

**Synced with `prototype/jsx-plus` (2026-11-14).** `compiler-rewrite` was fast-forwarded to the
prototype branch at `6bbb6aa0`, so the two share one history and changes sync both ways without
drift (the user's direction). It brings the prototype's compiler-next, runtime and router changes
(`wiki2/status.md`, "Compiler changes to reconcile"): source languages, also for server code;
the `serverOnly` option; effects running once per change; a lazy route loader no longer counted as
unknown code; the router releasing window listeners on unmount; no unreachable completion after a
shared setup's `return`; native CSS delivery; and an expected-failure test for module state leaking
between server requests. It also brings `packages/jsx-plus`, `packages/editor-vscode` and `wiki2`.
Checked on this branch: the full gate (806 unit, 851 cases, generators) and the router suite (134).
Open, for the user: shared or per-request module state in server renders (decided and built the
same day, above), and the bundle size measurements in `wiki2/status.md`.

Fixed: `tests/ssr-payload-transport.test.ts` and
`tests/transparent-source-mutations-and-routes.test.ts` failed after certain other root test files
and passed alone, the same with the router changes above switched off. The compilers were not
involved and no assertion changed; three test files left shared state behind, each found with a
probe of the state the next file started from:

- `r47-router-runtime` and `hydration-route-fragment` left the router's default runtime and the
  window at the last path they visited, so the next file's app started away from `/`, where its
  route's prepared value does not apply. Both now go back to `/` after each test.
- `hydration-route-fragment` left an empty `<div id="root">`, which the next file's
  `mount('root', …)` found before its own, so it mounted fresh instead of adopting the server's
  page and its payload. It now empties the body after each test.
- `router-capability-bundle` evaluates bundled copies of the router in the same process. The last
  router copy evaluated takes the realm's one payload-restorer slot (`router/src/preparation.ts`), so
  a later file's payload restored into a bundled copy's runtime. The bundled copies also navigated
  the shared window, and the default runtime an earlier file had connected followed them there. The
  file now puts the workspace router's restorer back, and returns the window to `/` with a
  `popstate`, which a connected runtime follows.

A whole root run in one process (`bun test ./tests`) then still failed `optimistic-utils-integration`
("duplicate list key: undefined"), `ssr-query-fallback` and two `ssr-region-streaming` tests, each
passing alone, and ended with Bun failing to allocate 32 GB. Two more files left a data runtime
active: `module-source-descriptions` and `snapshot-envelope` call `setActiveDataRuntime`, which is
process-wide, and never restored it, so later files fetched through their stubs and canned
responses. Each now restores none after every test. The whole root run now completes, with no
crash: 2967 pass, and the one failure is the recorded R23 (`open-issues.md`), an old-compiler bug
whose assertion is the correct result.

These had not shown before because the root suite was never run whole here (the old machine's
rule was to run files alone, where each passes).

The Vite package's dependencies now list what its bundle imports (`yuku-*`, `@auwla/server`),
with compiler-next, which is bundled, as a dev dependency; `bun.lock` is updated to match, as CI
installs with `--frozen-lockfile`.

Seen while checking the server change, not caused by it (the same with and without it): in a whole
`packages/server` run, 8 tests fail (`initial-request`, `pages`, `serve`: in-memory `$fetch` reaches
the network), and they pass when their files run alone, so an earlier test leaves state behind. In
`packages/runtime`, `effect-scope.test.ts` "clears an assigned ref owned before later setup fails"
fails on `document is not defined`.

Fixed (2026-11-14), and it was a server bug the leak exposed, not only a test leak: six server test
files register happy-dom on `globalThis` (`test-support/dom.ts`, at `http://localhost:3000`), and a
render session created its data runtime with no `baseURL`, so the data package fell back to the
process-wide `location.href`. Relative `$fetch` targets then resolved to that origin instead of the
request's, and serve()'s in-memory dispatch, which matches only the request's origin, sent them to
the network. A real server has the same exposure through any DOM shim on `globalThis` or Deno's
`--location`. The session now passes `baseURL: null`, a new data option meaning "resolve nothing",
so relative targets reach the request's fetch as written, as they did in a clean process
(`compiler/server.md`, "Relative `$fetch` targets"). `initial-request.test.ts` checks it under a
foreign `location`; both new tests fail without the fix. `packages/server`: 244 pass in one process
and with `--isolate`; data 171 with its package script. The `effect-scope` failure came only from
running the runtime tests from their own folder, which skips the root DOM preload; from the root, as
the gate runs them, runtime passes 191. Under the parallel gate `component-bundle.test.ts` timed out
at bun's 5 s default while starting esbuild, and the stopped service failed its second case; it now
has a 30 s timeout like the retention control test.

## Closing documented issues before Phase 10 (2026-11-06)

The user: fix every bug or issue that is documented or that we meet, rather than carrying
known limits into the last phase. Items that are the user's to explain or decide stay in
`open-issues.md`.

Coverage for dynamic imports, star exports and cycles (`tests/cases/linking.graphs.test.ts`,
39 cases) found:

- **A namespace from `import()` held in a variable did not update the page**
  (`compiler/linking.md`, "A namespace from import()"). Fixed; a graph pays only when a lazy
  module exports something that can change.
- **`const { value } = box` went stale when `value` was a getter**, while `box.value` worked.
  A pattern now counts as a property read (`compiler/state-and-derived.md`). No fixture has
  such a pattern, so the audit shows no change and cannot show the cost, which is one
  computation per destructure of a non-constant value, the same as `box.value`.
- **The reference never ran a lazy module's memos or effects, and a module memo did not follow
  reads inside a helper from another file.** Both fixed in the reference.

The reference's documented crashes are fixed, so those programs now have comparisons: a module
value picking a component by state and a copy of a copy of one (generated code has no position,
which read as inside a component that opens the file), a dead-zone write caught by the call's own
`try`, and a declaration that awaits or yields. Root tests are in CI (`suite=root`).

Gate: 517 unit, 179 runtime, 171 data, 680 cases, 10 generators at 200 programs. No standby
during it; an earlier attempt was lost to one (Kernel-Power 506/507).

Probing every gap the concept pages list found these, all fixed with cases:

- **One revoked or hostile proxy in watched data made every later handler in the app throw**,
  since the compiled code asks it questions the authored code never did. It is now a leaf, and an
  interrupted walk is tried again at the next edit. `mutation-roots.test.ts` had pinned the old
  behaviour with `expect(() => store(…)).toThrow(…)`; that one line changed, for the reason in
  `compiler/handlers.md`, and what it was there for, that indexing recovers, still holds.
- **`run.calls++` on a function declaration** did not update a value derived from it.
- **`arguments` in a component** read the compiled signature, and crashed. It now reads what the
  parent sent, and follows the next thing it sends.
- **`first().tags.push(await x)`** was never observed. The receiver now waits in a variable.

In the reference: a reassigned function is a value, `rows = rows` reports as the 2026-11-05 decision
says, and a module's body builds values as a component's does.

A second round (`tests/cases/coverage.test.ts`) found two more: `const [one] = walk()` on a visible
generator never ran again, and `$cleanup` in a helper never ran, since a component with no effects
had no activation for the helper to find. Two questions for the user are in `open-issues.md`,
"Decisions needed".

## Phase 9, linking for native packages (2026-11-05)

The goal, from the user: linking that lets us write native packages effectively. Ordinary
npm packages run opaque, since `bench/third-party-runtime` shows the new opaque path has no
idle work and correct results (`compiler/linking.md`, "Installed packages run opaque"). A
native package ships its source and compiles in the app's graph (`compiler/linking.md`,
"Native packages"; the user approved this, replacing compiled output with metadata).

Found while compiling `packages/utils`: a factory's parameter edited by a later call did
not update the page, in any form (`make(start)`, `{ nested }`, `...rest`). Fixed. A new
rule for plain functions (`compiler/state-and-derived.md`) stops replaying what the
compiler cannot see change. It differs from the reference in one case, recorded in
`open-issues.md`. `optimistic.ts` fell from 115 KB to 100 KB, still far too large; FlowOS and
the other fixtures did not change, except `octane`, up 431 B: `mulberry32(seed)` returns a
closure that writes its parameter, so `seed` now has the reader a `let` would have. Whether
that shows in the shuffle timing is for the VM. Next: that size, then bare specifiers and
copies.

`entries` (`compiler/sources.md`) tells the compiler which modules outside code can use,
so the source proof follows the real calls of every other export. The harness now compiles
with it. `optimistic.ts` hardly moves, because `$read` hands it a raw handle; without `$read`
it would be 35 KB. It is runtime-level code, so the next measure of package size is a sample
of ordinary package code rather than this file.

That sample (`compiler/linking.md`, "Size") fell from 42.1 KB to 35.1 KB; the old compiler
gives 15.8 KB from 4.7 KB of source. A module that cannot touch a source skips source flow,
and a factory or block with nothing to replay uses the `simple` owner form.

`entries` as pushed in `7692e892` made real apps larger, and no test saw it, because
behaviour stayed correct and the harness graphs have no `main.ts`. Following importers
reached `mount('root', App)`, which counted as unknown code running a function that waits,
so every host call in the graph was guarded: `request-list` +10.6 KB, FlowOS +4.5 KB. The
size audit found it on the next batch; it was not run before that push. `mount` no longer
counts (`compiler/sources.md`), which also fixes the older same-file form, and all those
fixtures are back to their earlier sizes. Against the sizes before `entries`, `octane` is
656 B smaller, two `request-recreated-slot` fixtures are 322 B smaller, and
`request-row-children` is 70 B larger, not investigated. The audit does not pass `entries`
yet, so these sizes are all without it.

Verified on this batch: compiler-next 509 unit, 610 cases with `entries`, 610 with
`ENTRIES=all`, and 10 generators at 200 runs in a 649 s gate; runtime 179, data 171.

A native package can now be published and installed (`compiler/linking.md`, "Publishing and
installing one"): the author writes `.lib.config.ts`, `auwla package` generates the
package, and the app's plugin finds it from its dependencies. An app compiles it with the old
compiler until `packages/vite` moves to compiler-next in Phase 10. `source: true` selects this
for now, since `packages/utils` and the older output's tests use the artifact path.

Verified: `packages/vite/tests/native-package.test.ts`, 14 tests, including a built app run
with clicks in happy-dom; they fail if native detection is disabled. Of the suites loading
this code in-process, `vite-adapter`, `fullstack-ssr-isolation`, `package-artifacts` and
`installed-packages` give 43 pass and 6 fail. The same 6 fail on a clean worktree of the
commit before, so they already failed on this machine. Not verified: 15 tests that need
`node`, which is not installed here (14 in `cli.test.ts` run the built `dist/cli.js`, built
before this work, so they neither break from it nor test it), every browser suite (no Chrome
here), so a dev server in a real browser has not been tried, and the rest of the Vite suite.

A package linked from the same workspace did not work: a fresh checkout failed to build, and
the one form that ran needed a hand-written `exports` map and packaging after each edit. The
plugin now reads a linked package's `.lib.config.ts` and uses its source directly, with
generated `.d.ts` files in the package's root so TypeScript finds its imports. My first
version of those types, a declared module in `.auwla`, passed by appearing to work:
`skipLibCheck` hid TS2439 and every import was empty. The test now requires a real type
check to report exactly three deliberate mistakes.

Verified: the two native package test files, 26 tests. `vite-adapter`,
`fullstack-ssr-isolation`, `package-artifacts`, `installed-packages` and `library-build` give
63 pass and 7 fail: the 6 that fail without this work, and one that needs `node`.

`bench/linker` and `bench/package-compilation` are ported to compiler-next and to compiling a
package in the app's graph, and fail on a wrong link. Their checks pass locally; the VM has
not timed them. Still open for Phase 9: a package's size, more dynamic-import, star-export and
cycle coverage, and that VM run.

A fixed child component no longer needs a computation, since `<Label />` counted as reading
`Label` (`compiler/linking.md`, "Size"): `composition` and `route-lazy` each fall about 3.1 KB,
and no fixture grows. A prop nothing assigns keeps no copy of its parent's value. Compile
time needs no work: it grows with project size and is close to the old compiler's, and
`gsap`, the one slow result, is not compiled in a real app. Verified on the batch with both:
compiler-next 517 unit, 635 cases with `entries` and 635 with `ENTRIES=all`, 10 generators at
200 runs in a 431 s gate with no clock gaps; runtime 179, data 171. Compile times and sizes
are from local runs.

Packages installed under `node_modules` and imported by a bare specifier
(`compiler/linking.md`, "Installed copies and specifiers") found three general bugs, none
about installing as such:

- A file holding only `function` helpers was emitted untouched, so its reads of imported
  state never reached the page. It failed with plain relative imports too, and no case had
  this shape: a `const` in the same file hid it.
- `./store.js` did not find `store.ts`, so that import did not link and its state was not
  tracked.
- Absolute paths lost their leading `/` in the default resolver, so relative imports
  inside a package silently failed to link.

Two copies of a package, subpaths, hoisted dependencies, cycles between packages,
self-imports and `export *` from outside the graph needed no fix. The reference gained
a test-only Node lookup, `tests/harness/installed.ts`, so it can see into a package.

Verified: compiler-next 517 unit, 628 cases and 10 generators at 200 runs in a 741 s gate;
runtime 179, data 171. With `ENTRIES=all`, 628 cases before a one-line change to one test,
then the two affected files, 47, after it. The size audit shows no fixture changed, nor the
sample package. One gate before this failed: the machine entered Modern Standby at 19:46
and left it at 20:48 (Kernel-Power events 506 and 507, System log), matching a 3,800 s gap
in the clock sampler, and the generators count wall-clock time. So that failure was the
machine. The earlier hour-long generator failure looked the same but was not checked
against the log. That gate also failed one new case of mine, racing a real file `import()`
against the harness's wait, which is now loaded up front.

Verified on the batch before `entries`: compiler-next 496 unit, 605 cases and 10 generators
at 200 runs; runtime 179, data 171. The first full gate on it failed: the `sources` generator ran for an hour
against its 10-minute limit, reached 125 of 200 programs, and took the next test down with
it, as a generator did once before. That program passes alone. The `sources` generator
then passed alone in 183 s, and the full gate in 660 s with a clock sampler showing no
gaps. The cause is not established. The machine going to sleep would look like this, but
a stall in the run cannot be ruled out.

Compiling real npm packages as a bug hunt found four crashes and four files that did not
parse, all general compiler bugs:

- Module-level groups of every file are planned as one list, and each file filtered it
  while `upstream` still held indexes into the whole list. That crashed, or silently
  used the wrong edge in a multi-file program (`groupsOfModule`).
- A statement with a `continue`, a labelled `break` or an `await`, or a declaration with
  an `await` or `yield`, was replayed in a synchronous refresh outside its loop or
  function (`cannotReplay`).

Verified: compiler-next 496 unit, 602 cases and 10 generators at 200 runs; runtime 179,
data 171. The other package suites and root were not rerun for this fix, since no
runtime or data code changed. Of 28 packages tried, 26 compile to files that parse.
`happy-dom` still takes over 180 s, and `pure-rand` was not tried because the probe did
not find its entry. Whether their output behaves as the original package does was not
checked, since these packages are no longer compiled.

## The VM report for `a98c1e88`, and what followed (2026-11-05)

Chrome Headless Shell 149 on an 8-CPU AMD EPYC VM, new compiler against old.

- **Octane**: new ranks 2 of 10 (average 2.5833) and old 2 of 10 (3.0208), behind Ripple.
  New has the lower median in 15 of 24 scenarios, old in 7, with 2 ties. Bundle 34.50 kB /
  12.15 gzip against 35.69 / 12.74, so new is now the smaller one.
- **Octane, where old is still ahead**: run 5.4 against 7.5, replace 10.4 against 12.9,
  add 5.0 against 6.8, runlots 53.1 against 57.6, select 0.1 against 0.2.
- **DOM tables, 10k rows**: new is ahead on moves, remove, pop, prepend and reverse, and
  behind on create (15.4 to 21.2 against 12.7 to 15.1, vanilla 9.3 to 9.9), replace (16.9
  to 22.4 against 12.9 to 18.2), update (1.1 to 2.3 against 0.9 to 1.8) and clear (1.1 to
  1.4 against 0.6 to 0.7).
- **Mutable/immutable matrix**: the 10x gap on component rows is gone. They are level with
  inline rows and mostly ahead of old.

This report ran the DOM tables one after another in one page, which the `a44b43e7` report
did not, so its DOM numbers cannot be compared with that report's.

What the numbers point at, measured locally and so only a guide:

- Create is mostly browser time. Much of the remaining 10k gap is probably one listener
  per row, which the decision against event delegation (2026-10-26) keeps.
- `clear` pays for two checks old does not make: 0.3 ms for every row's `parentNode` and
  0.2 ms for `childNodes.length` on 10k rows. They stay, since they are what makes clearing
  a parent with other children correct.

Done since, none of it timed on the VM yet:

- `f4a97019`: a row-list pass does less for each row. A number above every identity seen
  needs no lookup, the index map is only built when holes exist, and the commit loop is
  skipped when the rows and their order did not change.
- `eee7166e`: no deep snapshot where observing could never find a change. FlowOS now makes
  no `observeMutation` calls. The possible builder stays in the plan, because its flags
  also stop its own reads counting as inputs (`compiler/optimize.md`).
- A large site expression is written once, and a value taken over by several writes shares
  one store (`compiler/optimize.md`, "Repeated code"). Repeated generated lines in FlowOS
  fell from 15.5% to 5.8%. Neither applies to the `bench/dom` sources, whose output did
  not change.

Sizes (minified source fixture, gzip in brackets), old against now:

| Fixture | Old | Now |
| --- | ---: | ---: |
| `octane` | 35,340 (12,821) | 34,464 (12,299) |
| `primitive-inline-list` | 24,268 (9,400) | 29,432 (11,071) |
| `closed-nested-structures` | 28,461 (10,653) | 32,805 (12,423) |
| `flowos` | 114,310 (35,481) | 130,014 (41,880) |
| `request-data` | 38,781 (12,942) | 51,838 (17,364) |
| `request-list` | 54,443 (18,389) | 53,963 (18,169) |
| `request-nested-list` | 67,550 (22,382) | 66,947 (22,001) |
| `owner-counter` | 8,372 (3,411) | 12,974 (5,180) |
| `module-counter` | 11,703 (4,604) | 18,934 (7,066) |

FlowOS fell by 7,112 B minified and 1,348 B gzip from the last table, so gzip gained less
than the minified figure suggests. `octane` rose 140 B over the same stretch; which change
added it was not isolated. What remains in FlowOS is about 10 kB of app code and these runtime
modules: `mutation.ts` (6,038 against 1,257, the alias index), `components.ts`,
`dom-props.ts`, `render-value.ts`, `source-readiness.ts`, `source-presentation.ts` and
`effect-scope.ts`.

Verified on this batch: compiler-next 492 unit, 596 cases and 10 generators at 200 runs;
runtime 179, data 171, server 242, router 127, devtools 18, utils 24, language service
11, adapters 6. Root is 2,966 passing and 2 failing, the same two as before: R23 and the
Chromium launch. The vite suite still cannot finish here, since this machine has no
`node`. The full gate's type check failed on two lines of a new test, which were fixed
afterwards; `bun check` and that case file were then rerun, not the whole gate.

Next: a VM run on this commit, then the phase after it, decided with the user.

## The VM report for `a44b43e7`, and what followed (2026-11-05)

Chrome Headless Shell 149 on an 8-CPU AMD EPYC VM, new compiler against old.

- **Octane**: new ranks 2 of 10 (average 2.375) and old 2 of 10 (3.6458), behind Ripple
  (1.6042). New has the lower median in 18 of 24 scenarios, old in 5, with 1 tie.
  Bundle 38.70 kB / 13.57 gzip against 35.69 / 12.74.
- **DOM tables, 10k rows**: new is ahead on moves, remove, pop, append, prepend and
  reverse, and behind on create (about 24 to 35 ms against 15 to 20), replace (27 to 37.6
  against 18 to 31), update (2.2 to 5.1 against 1.5 to 3.3) and clear (1.5 to 2.7 against
  0.8 to 1.1).
- **Mutable/immutable matrix, component rows**: about 10x slower. Update 10k took 18 to
  33 ms against 2.2 to 3.1 for inline rows. The benchmark's `function Row({ item, … })`
  destructures its props, and only a plain `props` parameter got the light row form.

Done since, in `842bef22` and `798d5db3` (`compiler/optimize.md`, "Row lists"):

- Destructured props get the row form. A closed list writes a leaf's text directly, and
  a component used only as rows is not emitted, so a component row now costs what an
  inline row costs. One local run of that matrix (Edge, median of 3, so noisy) shows them
  level, with update 10k at 4 to 6 ms in most placements. Timing is still to be repeated
  on the VM.
- Sites are cheaper. Joined text writes `node.data`, `class` uses `className`, a row with
  nothing to clean up has no `dispose`, and replacing every row removes the old ones
  and then inserts the new ones in one step each.
- A direct call of a function that only stores plain names is not observed.

Two bugs fixed: removing a row with nothing to clean up threw (`842bef22` introduced
it; `798d5db3` fixed it within the same stretch), and `const Kept = Item; <Kept />`
crashed on mount in both modes (`compiler/components.md`).

Sizes (minified source fixture, gzip in brackets), old against now:

| Fixture | Old | Now |
| --- | ---: | ---: |
| `octane` | 35,340 (12,821) | 34,324 (12,242) |
| `owner-list` | 23,786 (9,237) | 23,960 (9,255) |
| `primitive-component-list` | 24,414 (9,444) | 29,828 (10,984) |
| `primitive-inline-list` | 24,268 (9,400) | 29,221 (10,993) |
| `closed-nested-structures` | 28,461 (10,653) | 32,528 (12,317) |
| `flowos` | 114,310 (35,481) | 137,126 (43,228) |
| `request-data` | 38,781 (12,942) | 51,879 (17,359) |
| `request-list` | 54,443 (18,389) | 54,151 (18,188) |

Verified at `798d5db3`: compiler-next 486 unit, 581 cases and 10 generators at 200 runs;
runtime 172, data 171, server 242, router 127, devtools 18, utils 24, language service
11, adapters 6; the update-style matrix's correctness check on all 16 variants. Root is
2,966 passing and 2 failing, the same two as before: R23 and the Chromium launch, both
below. One full gate run had its `components` generator time out and take two later
tests down with it. It took 51 minutes for no reason I could find, and did not recur in
three capped reruns at 200 runs or in the next full gate.

Next: the data runtime and the counter fixtures are where the size gap is largest.

## Closed lists and alias edits (2026-11-05)

`optimize/closed-lists.ts` skips rows on a structural change, with a compile-time proof
that it cannot show stale text (`compiler/optimize.md`, "Closed lists"). Six DOM
benchmark apps and Octane's list are proven (`closed-lists.test.ts`). A value a known read method reads no longer
waits for it, which fixes generator seed 194088594 (`decisions.md`).

Bug found while testing this: an edit through a name that is not state (`const row =
rows[0]; row.label = 'b'`, a row handler's `item.done = true`) did not update the page,
in either compiler mode. The mutation planning that causes it is unchanged since
`685e262c`, and the old compiler does not have it. Fixed (`compiler/handlers.md`).

10k rows in local headless Edge, median of 7, in ms, old / now, measured in one run.
This run was about 2.5x slower than the 2026-11-04 tables below, so compare within a
table only. VM runs are still needed:

| Scenario | Inline rows (owner) | Component rows (owner) |
| --- | ---: | ---: |
| create | 49.8 / 51.0 | 41.4 / 57.8 |
| replace | 42.6 / 77.9 | 44.9 / 78.2 |
| update | 3.4 / 3.7 | 4.4 / 5.2 |
| swap | 3.5 / 2.1 | 4.2 / 2.3 |
| remove | 3.7 / 0.9 | 4.3 / 1.0 |
| clear | 3.0 / 3.9 | 2.7 / 3.4 |
| append 1k | 7.6 / 5.0 | 9.0 / 5.7 |
| prepend 1k | 6.4 / 5.6 | 6.7 / 5.9 |
| pop 1k | 4.9 / 1.9 | 3.6 / 2.1 |
| reverse | 16.7 / 13.4 | 18.1 / 14.4 |
| remove 100 | 3.7 / 1.7 | 4.1 / 1.8 |

These two runs on the final code, old / now, in ms, show how noisy this machine is: the
old compiler's own component create moved from 53.0 to 26.4 between them. Only trust what
holds in both. VM runs are still needed.

| Scenario (owner-inline) | Run 1 | Run 2 |
| --- | ---: | ---: |
| create | 32.8 / 29.2 | 32.1 / 35.6 |
| replace | 41.5 / 53.7 | 29.1 / 40.8 |
| update | 2.6 / 3.9 | 2.7 / 2.7 |
| swap | 1.5 / 2.2 | 2.4 / 1.5 |
| remove | 3.5 / 0.8 | 2.2 / 1.0 |
| clear | 2.3 / 2.2 | 1.7 / 2.4 |
| append 1k | 5.7 / 3.4 | 5.1 / 3.3 |
| prepend 1k | 4.4 / 3.5 | 5.1 / 4.5 |
| pop 1k | 2.8 / 1.2 | 2.5 / 1.3 |
| reverse | 12.9 / 7.9 | 13.0 / 10.3 |
| remove 100 | 2.4 / 1.1 | 3.2 / 1.4 |

Ahead in both runs: remove, pop, remove 100, reverse, prepend, append. Behind in both:
replace (about 1.3 to 1.4x). The rest moves with the noise.

Bundles, minified, against the old compiler: Octane 38,525 (35,340), FlowOS 137,051
(114,310), `closed-nested-structures` 32,344 (28,461; 33,932 at `685e262c`). No app is
above its `685e262c` size any more, and 4 of 50 are below the old compiler. Client-only
data delivery took about 9 kB off each data app that qualifies (`compiler/sources.md`,
"Delivery"): `request-data` 60,828 → 51,879 (old 38,781), `request-group` 62,900 → 53,947
(old 38,964), `request-list` 63,109 → 54,151 (old 54,443). Data apps remain the largest
gap. `promise-data` and `request-opaque` did not change.

Later on 2026-11-05, running the root suite for the first time since it stopped building
found these, now fixed: edits to a `WeakMap` or `WeakSet` never showed (`compiler/handlers.md`);
re-running a computation group re-created its other members and lost their edits
(`compiler/state-and-derived.md`); chained requests crashed at mount on the old compiler
(`decisions.md`). A plain object literal now updates field by field, at the user's request.

Verified at `0e836a95` and after: 454 unit (477 with delivery), 168 runtime, 171 data and
531 case tests, and all 10 generators at 200 programs on fresh seeds, with all cases and
generators passing again as a client-only build (`DATA_DELIVERY=client`). Server 242, utils 24, router 127,
adapters 6, language service 11 and devtools 18 all pass. Root, with `bun test --parallel=2
./tests`, is 2,966 passing and 2 failing: R23 (`open-issues.md`), and a Chromium test,
since Chrome is not installed here. The vite suite was not completed: its CLI tests need
`node`, which is not installed here, and it hit a 400s limit; the failures seen were all
that. Browser tests did not run. CI was not started.

## Output and runtime reduction (2026-11-04)

The user: the rewrite made the output "more verborse and not optimized compared to
the old one", and method checks at runtime are "the user bug", not ours
(`decisions.md`). Runtime callee proofs are gone; method names are decided at compile
time (`compiler/optimize.md`, "Method calls"). All suites run locally now, at the
user's request ("run it on this machine"); `gh` is not installed here, so CI was not
started. Open questions for the user are in `open-issues.md`.

Minified bytes (gzip), source graph, against old and against `685e262c`:

| Fixture | Old compiler | `685e262c` | Now |
| --- | ---: | ---: | ---: |
| static | 5,461 (2,333) | 9,481 (3,949) | 7,512 (3,163) |
| counter | 8,372 (3,411) | 16,496 (6,481) | 13,016 (5,203) |
| module counter | 11,703 (4,604) | 24,280 (9,167) | 18,976 (7,088) |
| composition | 10,239 (4,035) | 33,689 (12,541) | 24,125 (9,043) |
| inline list | 24,268 (9,400) | 37,626 (14,001) | 28,368 (10,681) |
| Octane | 35,340 (12,821) | 48,110 (16,893) | 41,262 (14,702) |
| request list | 54,443 (18,389) | 68,811 (22,764) | 62,874 (20,680) |
| request component structures | 67,458 (22,486) | 139,971 (45,386) | 85,938 (28,417) |
| FlowOS | 114,310 (35,481) | 177,456 (55,058) | 137,968 (43,489) |

10k rows in local headless Edge, median of 7, in ms, old / now (`bench/dom/quick.ts`,
one desktop machine, so compare large differences only; VM runs are still needed):

| Scenario | Inline rows (owner) | Component rows (owner) |
| --- | ---: | ---: |
| create | 15.7 / 32.4 | 16.2 / 25.2 |
| replace | 16.7 / 26.5 | 20.0 / 27.2 |
| update | 1.6 / 5.2 | 2.1 / 6.6 |
| swap | 1.6 / 2.5 | 2.0 / 3.9 |
| remove | 1.8 / 2.0 | 2.6 / 3.3 |
| clear | 1.1 / 2.4 | 1.0 / 2.8 |
| append 1k | 2.9 / 4.0 | 4.7 / 5.5 |
| prepend 1k | 3.6 / 4.3 | 4.8 / 5.8 |
| pop 1k | 2.0 / 2.6 | 3.6 / 2.1 |
| reverse | 7.7 / 7.7 | 10.4 / 9.2 |
| remove 100 | 2.1 / 2.3 | 3.7 / 2.7 |

At `685e262c`, three-sample, the same inline row was create 47, replace 59, update 7.5;
the component row create 40, replace 45, update 10, append 19, prepend 19.

Still behind the old compiler: bundles remain larger in every fixture, and create,
replace, update and clear remain slower. Next, by what the profiles show: first-run
store cost in `mutation.ts`, and the bytes it adds to any app with an unknown call
(`open-issues.md`).

Verified at the final commit: 441 unit, 160 runtime, 170 data and 430 case tests pass.
Generators pass on fresh seeds; one seed fails exactly as it does at `685e262c`
(`open-issues.md`). Router (127), adapters (6) and language service (11) pass.

Compared with `685e262c`, run the same way on this machine, the root suite (12
failures, 4 errors) and server package (8 failures) fail the identical tests, so
those predate this work and are not explained here. Utils and the vite CLI tests cannot
run on this machine: their build and CLI need `node`, which is not installed, so
`bun run build` also stops at utils. They were not verified.

## Branches

- Repository: `amiheretheophilus/auwla` (remote `origin`), from 2026-10-19. Push
  only there. The old `snrraptopack/memo-exp` is remote `memo-exp`, with its push URL
  disabled. Its account has a billing lock, so CI cannot run there. See `../AGENTS.md`.
- `compiler-rewrite` (working branch, from `compiler-refactor` at `6230c27`):
  the new compiler, designed in `compiler/`. Phases 1–4, the Phase 5 general list
  rule, Phase 6 components/props, Phase 7 effects/cleanup/refs and Phase 8
  sources/Group are built. Existing suites pass within their coverage, with
  later-phase failures explicitly diagnosed. The `30c9b29` VM report ranks the
  new compiler 3rd and the old 2nd of ten in Octane; the new compiler's Octane
  app is 82.20 kB minified against 35.62 kB. Phase 5 fast paths and VM
  measurements remain release gates. The first two size batches share namespace
  emission and remove duplicate SVG planning. Primitive-only local storage/site
  proofs now retain disposal semantics. Callable aliases preserve their identity
  and factories; root-only adapters no longer retain opaque rendering. Bundle
  work is paused for Phase 9 at the user's request. Native module boundaries,
  default-export identity and namespace observation are built and verified. The
  independent package source-graph oracle also passes; next is artifact-linked
  compilation with package sources absent. Speed,
  memory and bundle gates remain open. `tmp/perf-rows` preserves the earlier
  paused step.
- `compiler-refactor`: the old compiler's refactor, stopped on 2026-10-19. The
  sections below record that work.
- `codex/package-conditional-sync` at `9e35480` (third-party package compilation,
  development inspector, authored JSX diagnostics) is merged in as `616348a`,
  without conflicts. Merged so that branch is not stranded by the refactor.
- The user put the agent in charge of the refactor on 2026-10-18 ("you are in charge now").

## Done

- Phase 9 package reference foundation (`cb7f4ba1`, 2026-10-28): four new
  source-graph cases pin status-only and mixed status/payload forwarding, returned
  sources, shared package state and retained per-component state. The independent
  reference now links untouched modules before proving cross-file parameter flow;
  all proofs finish before any reference AST rewrite. This fixes premature payload
  unwrapping and unnecessary waiting across helper barrels. Existing expectations
  remain unchanged. Types pass (171 files), the four reference-only cases pass,
  and all 56 linking/package/component/shared-state comparisons pass in both
  compiler modes. Full [CI 40711206850](https://github.com/amiheretheophilus/auwla/actions/runs/40711206850)
  passes all four jobs: compiler types/units, runtime/data types and tests, every
  reference and compiled case, and generators at 200 programs. Separate package
  artifacts are still unimplemented; the next
  gate runs these same expectations with package sources absent and JSON metadata.

- Phase 9 native-linking batch (`cf3c7d1e`, 2026-10-28): live re-exports,
  captured default values and native namespace boundaries now share the existing
  state/mutation machinery. Public namespaces exclude private compiler exports;
  cyclic hoisted calls avoid reading unrelated uninitialized exports. Captured
  objects keep their own identity after the source variable is replaced, and
  anonymous default expressions retain their native name. New coverage: 27
  reference/compiled comparisons in both optimizer modes and 11 export-fact
  checks, including cached star conflicts. Existing test expectations are unchanged.
  Compiler types pass (170 files); the broader affected graph/resolve, pipeline,
  structure, shared-state and component batch passes 115 tests, with 14 additional
  source/helper comparisons and five existing mutation checks passing. Emitted
  JavaScript hashes match `ab177c86` exactly for eight unchanged fixtures: counter,
  primitive inline/component lists, composition, static children, Octane, FlowOS
  and request/data. These are output checks, not VM timing or memory results.
  Full shared-machinery [CI 40709432600](https://github.com/amiheretheophilus/auwla/actions/runs/40709432600)
  passes: compiler types/units, runtime/data types and tests, every reference and
  compiled case, and generators at 200 programs. Separate package artifacts, incremental
  invalidation and Phase 9 benchmark gates remain open (`compiler/linking.md`).

- Root-adapter validation (2026-10-28): correctness `14c1aec9` and dependency
  reduction `89c3a788` are pushed to `origin/compiler-rewrite`. All jobs pass at
  `89c3a788` in
  [CI 40663381136](https://github.com/amiheretheophilus/auwla/actions/runs/40663381136):
  compiler types/units, runtime tests, data types/tests, every reference and
  compiled case, and generators at 200 programs. The additional local
  Group/suspend slice passes all 28 comparisons in both compiler modes. Existing
  case expectations and the eight uncommitted benchmark edits remain unchanged.
  Next, establish which readiness capabilities can be omitted without excluding
  opaque, cross-module or child-provided loading values; retain general behavior
  wherever that absence cannot be proved. VM speed and memory remain open gates.

- Root-adapter dependency batch (2026-10-28): only dynamic tags supply the native
  program factory. The canonical callable adapter remains intact; one shared
  cache preserves native-before-branding programs and avoids repeat brand checks
  on cached calls. New production bundle checks distinguish root-only from opaque
  tag graphs. Runtime/compiler types, 32 focused runtime checks and 72 component,
  primitive, structure and unchanged benchmark correctness checks pass locally.
  Against `14c1aec9`, identical source-runtime production builds:

  | Fixture | Minified before -> after (B) | Gzip before -> after (B) |
  | --- | ---: | ---: |
  | Counter | 23,644 -> 17,213 | 8,912 -> 6,690 |
  | Primitive inline list | 40,228 -> 39,652 | 14,678 -> 14,455 |
  | Primitive component list | 46,245 -> 46,274 | 16,574 -> 16,603 |
  | Composition | 35,055 -> 35,084 | 12,836 -> 12,861 |
  | 60 static children | 134,508 -> 134,537 | 23,900 -> 23,917 |
  | Octane | 77,907 -> 77,328 | 21,286 -> 21,090 |
  | FlowOS | 208,619 -> 208,648 | 59,415 -> 59,438 |
  | Request/data | 62,320 -> 61,746 | 20,531 -> 20,290 |

  Full-renderer graphs pay 29 B minified for the dependency boundary. These are
  payload measurements, not timing evidence; VM performance and the reported
  OOM remain open. Existing cases and benchmark sources are unchanged.

- Callable-alias correctness (`14c1aec9`, 2026-10-28): cache each adapter as its own canonical
  value, and unwrap it for discarded setup calls. New native checks exposed
  double wrapping: aliases compared unequal and authored root-factory overrides
  could be lost in either compiler mode. Discarded aliases also failed to run
  their original setup. The reference now gives known discarded component calls
  separate setup slots and immediate cleanup when invoked from handlers;
  assertions remain unchanged. Runtime source types (77 files), compiler types
  (162 files), 30 focused runtime checks and 46 component/structure checks pass.
  Existing benchmark edits are preserved. Root-adapter retention is the next
  separate batch; this correctness fix alone adds 12 B to sampled bundles.

- Primitive-value validation (2026-10-28): `ec1f45b6` is pushed to
  `origin/compiler-rewrite` and every job passes in
  [CI 40656699839](https://github.com/amiheretheophilus/auwla/actions/runs/40656699839):
  compiler types/units, runtime tests, data types/tests, all reference and compiled
  cases, and generators at 200 programs. The root-adapter review explains why
  the counter still retains generic component rendering after its text slot is
  removed: the authored mount argument becomes a callable component adapter.
  Skipping that adapter just at mount is not yet proven to retain canonical
  function identity and root-factory behavior (`compiler/components.md`).

- Primitive-value batch (2026-10-28): an optional, binding-identity proof checks
  component-local lexical initialization and every reassignment before omitting
  mutable-root registration or a generic child slot. Unsupported stores, props,
  refs, sources, implicit iteration values, var, aliases and dynamic scope stay
  general (`compiler/optimize.md`). Native coercion can dispose a view during its
  update: the new fast path retains per-site disposal guards and static cleanup
  ownership. The new native regression failed optimized-only before that guard;
  existing expectations were not changed. Local package types, 53 primitive/
  component checks, 105 state/memo/callback comparisons, 44 mutation/ref/benchmark
  checks and 21 plan/structure/stored-view checks pass. Against `e514b8ae`,
  identical source-runtime production builds: counter 24,356 -> 23,632 B
  minified (9,150 -> 8,909 B gzip), composition 35,517 -> 35,043 B
  (12,998 -> 12,830 B gzip), 60 static children 135,188 -> 134,496 B
  (24,069 -> 23,893 B gzip). The other five sampled fixtures are unchanged.
  These are payload results; VM speed/memory gates remain open.

- Namespace batch validation (2026-10-28): implementation commits `50d37266`
  and `d32fd7d7` are pushed to `origin/compiler-rewrite`. At `d32fd7d7`,
  [CI 40651032963](https://github.com/amiheretheophilus/auwla/actions/runs/40651032963)
  passes the complete compiled-case gate, reference cases and generators at
  200 programs. Its unit runner stalled during dependency installation before
  checks ran, so it was replaced with the unit-only
  [CI 40651844616](https://github.com/amiheretheophilus/auwla/actions/runs/40651844616),
  which passes compiler types/units, runtime tests and data types/tests at the
  same implementation commit. No failing test was bypassed or changed. Existing
  uncommitted DOM benchmark changes were preserved and excluded from the commits.

- Row-factory emission batch (2026-10-28): extend the shared namespace-aware
  emitter to compiled element rows, and remove the duplicate SVG template from
  `RenderValuePlan` and planning. The stored-view batch is pushed as `50d37266`.
  Existing expectations and benchmark sources remain unchanged; a new reference
  comparison covers custom rows, explicit SVG and foreignObject across both
  destinations, edits, reordering and clearing. Local type checking, 49
  row/planning checks, all 18 authored benchmark correctness checks, seven
  stored-view/plan/structure checks and 18 selected list comparisons pass.
  Relative to `50d37266`, Octane falls from 80,224 to 77,895 B minified
  (21,906 -> 21,286 B gzip); primitive inline rows 40,514 -> 40,216 B
  (14,773 -> 14,669 B gzip). Other sampled fixtures retain the stored-view
  batch's sizes. Cumulatively against `cf3ce626`, Octane saves 4,852 B
  minified / 1,142 B gzip, FlowOS 16,681 / 3,075 B, and the 60-static-child
  fixture 18,710 / 1,762 B. No VM timing or OOM resolution is claimed.

- Stored-view emission batch (2026-10-28): share one mount/update/disposal
  program across HTML and SVG, using the existing namespace-aware component
  template emitter. No authored-code proof or runtime behavior changed. Added
  reference comparisons for dual-namespace update/remounting and fragment text
  roots; all existing cases and expectations are unchanged. Local type checking,
  29 focused emitter/component/capture checks and 79 component/list comparisons
  pass, plus three benchmark correctness checks and 28 Group/suspend comparisons.
  Source-runtime production builds against `cf3ce626`, using unchanged
  size fixtures: 60 static children 153,898 -> 135,188 B minified (25,831 ->
  24,069 B gzip); FlowOS 225,288 -> 208,607 B (62,495 -> 59,420 B gzip);
  Octane 82,747 -> 80,224 B (22,428 -> 21,906 B gzip). The counter and
  direct-data fixtures are unchanged. These are payload savings, not VM timings;
  the performance/memory floor and OOM reproduction remain open.

- Phase 8 completed and reviewed (2026-10-27). The paused agent left source
  flow, `Group` policies, `suspend` and the action contract uncommitted; the
  review committed that work on `tmp/phase8-review` and checked it against
  `rules.md` and every suite. The data package tests, which CI does not run,
  showed a broken existing assertion; full CI showed six exception-recovery
  unit failures and a reference crash. Once the source generator compared
  compiled output with the reference, it found eleven more programs; each now
  has a case under "Found by the generated source programs".
  Fixed in the compiler, data and runtime: `copy.ts` hid sealed trees from
  exception recovery; the null-target status (`idle`, decisions); status-only
  transitions re-derived payload values (separate status/payload keys); stale
  builder records deadlocked two builders of one value; member arguments made
  values wait; takeovers did not release skipped statements or initializers;
  statements seen not to change a value made it wait again; the proven
  array-edit fast path reported no-op edits (`optimize.md`). Fixed in the
  reference: optional chains split by unwrapping (`$chain`), builder readiness
  moved from a declaration-time thunk to run-time tracking, a builder's own
  record, retrying blocked statements and waiting memos, and initializers
  overwritten by body writes. Added: the action compile errors for a body `if`
  and a destructuring default, and the replay-count case the Phase 8 exit
  listed. Structure: case files renamed to `<page>.<topic>.test.ts`,
  `sources/flow.ts` to `flow-plan.ts`, two unmapped core files documented, and
  `src/structure.test.ts` enforces file mapping and feature boundaries.
  Local: 392 reference cases, 108 source comparisons in both modes, 339
  compiler unit, 161 runtime and 170 data tests pass. CI passes every job at
  `cd3b3443` (generators at 200 programs), with at least three further random
  generator samples passing. No timing benchmark or full root suite was run.

- Phase 8 component source execution (2026-10-26, `1478f380`, `9c8711ea`): direct component-owned
  `$read`/GET `$fetch` declarations, payload readiness, delayed seeds and early
  undefined takeover, chained requests, retained payloads during request input
  changes and component disposal are built on existing data/runtime hooks.
  Source settlements wake memo groups without repeating requests; request
  initializers follow their own arguments, independently of payload builders.
  Payload methods use the existing general mutation observer and data mutation
  publication. The null-target data runtime bug is fixed for initial creation
  and both rebind paths. No existing behavioral assertion was weakened.
  The source code was expanded with spacing, named helpers and comments, as
  requested; rule 15 records this requirement. Ten new behavioral cases, four
  planning checks and three data checks were added. Local checks so far pass:
  compiler/data types, the data build, 13 source comparisons in both compiler
  modes, 28 source/plan checks, 62 mutation/list checks and 103 existing
  state/memo/mutation/shared/handler comparisons, 40 data checks and 160 source/
  lifecycle/reference cases. The complete local source gate reports 13 passing
  comparisons and 75 explicit Phase 8 deferrals. The phase-guard unit checks
  supported source planning separately from deferred Group/internal APIs.
  All jobs pass at `9c8711ea` in
  [CI 40398563771](https://github.com/amiheretheophilus/auwla/actions/runs/40398563771):
  331 compiler checks, 158 runtime checks, 372 reference cases and ten generator
  checks at `FC_RUNS=200`. Compiled comparisons increase from 281 to 294 passes
  (three existing status cases plus ten new source cases); all 78 remaining
  comparisons explicitly name Phase 8. No previously passing comparison regressed.
  General source flow, patterns, lazy execution, source effects/reassignment,
  Group and atomic preparation remain explicit Phase 8 work. Performance is
  still paused. No timing benchmark or full root suite was run locally.

- Phase 8 graph foundation (2026-10-26, `a2c78c10`, `baae24d6`): source-valued
  calls and visible helper returns are classified by binding identity, including aliases, named imports
  and re-exports. Changing request inputs preserves `Source`; a status-only
  `$track` dependency stays reactive without propagating a payload wait.
  Four new behavioral assertions caught and fixed reference guards waiting on
  status-only captures/arguments, and argument lowering losing the handle used
  by `$track` in a mixed-use helper. Existing assertions are unchanged.
  Local package type checking, 64 focused compiler checks and 150 source/
  lifecycle/ref/callback reference cases pass. Source emission, ownership,
  delayed computations and Group remain unfinished; the explicit Phase 8 guard
  remains in place. All jobs pass at `baae24d6` in
  [CI 40383963500](https://github.com/amiheretheophilus/auwla/actions/runs/40383963500):
  325 compiler checks, 158 runtime checks, 362 reference cases, 281 compiled
  comparisons and ten generator checks at `FC_RUNS=200`. The 81 deferred
  comparisons all explicitly name Phase 8 (77 existing plus four new source
  cases); no previously passing comparison regressed. Next: source subscriptions
  and payload lowering, then delayed seeds/computations and Group preparation,
  reusing the existing data resource and runtime ownership APIs. Performance is
  still paused; no timing benchmark or full root suite was run locally.

- Phase 7 completed (2026-10-26, `4e15dc31`): effects, cleanup, module
  effects, loop/conditional/helper registrations and reactive refs are built on
  existing runtime ownership, collectors, write batches and ref mounting. Ref
  assignments reuse ordinary write/mutation emission; imported member roots and
  generic hosts are covered. Early-return paths dispose and reactivate effects.
  Effect execution locals retain that run's values, as the user explicitly chose;
  obsolete async cleanup runs immediately without replacing current teardown.
  The reference fixes retain the original assertions and independently cover
  loop occurrences, generated guard bindings and async cleanup generations.
  Local checks pass: 18 effect and 19 ref comparisons in both compiler modes,
  74 focused compiler/plan/benchmark checks total, 63 runtime checks and 64 existing
  lifecycle/ref integration checks. Both package type checks and the runtime
  build pass. No full root suite or timing benchmark was run.
  [CI 40355236792](https://github.com/amiheretheophilus/auwla/actions/runs/40355236792)
  passes all jobs at that commit: 305 compiler checks, 158 runtime checks, 358
  reference cases, 281 compiler comparisons and ten generator checks at
  `FC_RUNS=200`. The 77 remaining failures all explicitly name Phase 8; six cases
  combining lifecycle and sources now reach the source guard instead of Phase 7.
  No existing behavioral expectation was weakened. Next: Phase 8 sources and
  readiness, starting with `$read`/`$fetch` and the dependency/seed rules before
  Group publication and request lifecycle. Performance remains paused.

- Work order updated (2026-10-26): performance is paused at the user's request.
  Phase 7 effects, cleanup and reactive refs are next, followed by the remaining
  feature phases. Reuse existing runtime ownership and tracking, keep code readable
  and avoid duplicate implementations. The paused row-list step is preserved on
  `tmp/perf-rows` at `b5166fb7`; Phase 7 proceeds on `compiler-rewrite`. Outstanding
  performance and memory gates still apply before replacing the old compiler.

- Quick browser benchmark after routing (2026-10-26):
  [run 40324188637](https://github.com/amiheretheophilus/auwla/actions/runs/40324188637)
  passes at `50c92d29`, comparing old/next at the same snapshot with seven DOM
  samples per cell, three Octane samples and targeted profiles. Selection at
  10k is 0.1–0.2 ms across the framework placements. Module-component
  create/update/clear remain 32.7/5.5/2.3 ms next versus 19.4/1.6/0.8 old.
  Octane has eleven faster next medians, three ties and ten slower out of 24;
  `runlots` remains 107.5 versus 63.5 ms. Every timed DOM sample and Octane's
  harness/identity checks pass. Decoded profiles, guard limits, runner drift
  and the next text-fusion candidate are on `compiler/optimize.md`. Full reports
  and bundles are downloaded to ignored `bench/dom/dist/ci-40324188637/`.
  These quick results do not close the VM speed/memory gate or the prior OOM.

- Selection routing completed (2026-10-26, `a4a6b06e`): inline rows and leaf component rows
  now refresh old/new keys when only a proven strict key comparison changes.
  The unchanged Octane and four component-row benchmark fixtures each update
  1 row on first selection and 2 on changed selection, with zero key evaluation;
  a native 10k-row check verifies the same bound and no work on reselection.
  Fallbacks preserve other inputs, custom methods, ambiguous/accessor keys,
  recovery, dependency collection and disposal (`compiler/optimize.md`). A new
  mixed-key case also fixed reference siblings overwriting one another's props.
  Both package type checks, the runtime build, 113 focused compiler/benchmark/
  comparison checks and 40 runtime checks pass locally.
  [CI 40318873066](https://github.com/amiheretheophilus/auwla/actions/runs/40318873066)
  at `a4a6b06e` passes every job: 301 compiler checks, 150 runtime checks, 341
  reference cases, 241 compiler comparisons with the same 100 deferred failures
  (29 Phase 7, 71 Phase 8), and ten generator checks at `FC_RUNS=200`.
  No VM speedup or OOM resolution is claimed from these work counts. The routing
  and toolchain work is committed and pushed; the working tree is clean.

- Allocation-free write observation (2026-10-26, step 1 of the gap plan):
  - A store or delete reports its one object without building sets or arrays.
  - Shared roots are visited without a generator.
  - A primitive value adds nothing to a reach.
  - String, symbol and number keys skip the computed-key probe; other keys still
    convert once, through it (new runtime test).

  Notifications, stamps and alias records are unchanged.
  [ABBA run 40332528139](https://github.com/amiheretheophilus/auwla/actions/runs/40332528139)
  (same compiler, nine samples, both orders) improves update 10k in all eight
  placements, for example module-component 5.5 → 3.4 and 4.2 → 3.5 ms, and
  owner-inline 3.5 → 2.6 and 3.4 → 2.5 ms. Create and clear are unchanged
  within noise. Runtime mutation/method/row-list tests (64) and 173 compiler
  handler, list, optimize and benchmark checks pass locally.

- Gap analysis against the old compiler (2026-10-26): hand-edited variants of
  the module-component output, timed interleaved with a forced GC per sample.
  These attribute the gaps (`compiler/optimize.md`, "Gap analysis"):
  - **Update** (old 5 ms, next 20–24 locally): about 9 ms is per-write
    observation, 2 ms the routing proof, and the rest per-pass allocation.
  - **Create** (old 73–82, next 152): fused text, delegation and `className`
    bring next to 96–101.
  - **Clear:** per-row teardown JS.

  Next steps, in order:
  1. Allocation-free write observation.
  2. Row-list buffers, a cached routing proof, and a bulk clear.
  3. Guarded text fusion.
  4. Per-row objects.
  5. A shared native listener per list instead of a wrapper per row.
     Delegation is rejected for correctness (`decisions.md`).

  Every optimization keeps its general path. Phases 7/8 remain deferred.

- Bun development types (2026-10-26, `21aed36f`): completed the pending `@types/bun`
  update from `latest` to `^1.4.4`, with matching 1.4.4 lockfile resolutions.
  The frozen install makes no changes, and compiler-next (139 files) and
  runtime (76 files) pass `bun check` (`compiler/toolchain.md`).

- Helper method/prototype correctness gate (2026-10-26, `0f072957`): explicit member stores
  and native method calls on the same fresh array keep observation, since entry
  guards cannot establish that a later call still reaches the native method.
  Prototype stores stay observed, and computed store parameters are checked for
  `__proto__` as well as primitive type. Locally concatenated prototype keys also
  keep observation. Six new reference comparisons first failed on optimized
  output and now pass in both compiler modes (`compiler/optimize.md`). Both
  package type checks, the runtime build, 56 focused compiler/handler/benchmark
  checks and 18 runtime method-call checks pass locally.
  [CI 40311997300](https://github.com/amiheretheophilus/auwla/actions/runs/40311997300)
  at `0f072957` passes every job: 281 compiler checks, 138 runtime checks, 336
  reference cases, 236 compiler comparisons with the unchanged 100 deferred
  failures (29 Phase 7, 71 Phase 8), and ten generator checks at `FC_RUNS=200`.
  Routing/toolchain work was deferred from this fix and is completed above; no
  timing improvement or OOM resolution is claimed for the helper fix.

- Fresh-allocation correctness gate (2026-10-26, `7edc5540`): helper proofs retain
  observation for object accessors and custom prototypes, and require primitive
  computed store/object-literal keys. The pre-fix optimized output missed edits
  from own/inherited setters, an own getter, object/array store-key conversion,
  and a setter that edited before throwing. Reference comparisons cover those
  effects and computed literal keys. Primitive numeric loop indices still
  qualify (`compiler/optimize.md`). The package type check and 37 focused
  helper, handler and benchmark integration checks pass locally; benchmark
  checks verify row text, identity, selection and disposal without timing.

- Catalog fallback gate (2026-10-26, `6e97a597`): an unlisted, dynamically
  installed array method is accepted directly and through a helper, and its edits match the
  reference in both compiler modes. A native method reached through an unlisted
  alias is proven by function identity, never rejected by its property name.
  The shared catalog's compiler capability is named `helperProof` to distinguish
  it from permission to call an authored method (`compiler/optimize.md`). The
  package type check, runtime build, 16 focused compiler checks and 17 native
  method-call checks pass locally.

- Shared array-method facts (2026-10-26): the compiler and runtime now consume
  one immutable, data-only catalog (`runtime/src/array-methods.ts`), exported
  through `@auwla/runtime/array-methods`. This removes the duplicate
  compiler copy/read/edit, callback, conversion and primitive-result tables and
  the runtime's separate intrinsic registration list. The compiler still proves
  authored effects, and the runtime still checks actual callee identity; method
  names do not establish semantics (`compiler/optimize.md`). The earlier helper
  correctness fix is committed and pushed as `babb31b6`. Both package type
  checks, the runtime build, 29 compiler/handler checks and 16 native method-call
  checks pass locally. [CI 40307783732](https://github.com/amiheretheophilus/auwla/actions/runs/40307783732)
  at `42ca548e` passes every job: 279 compiler checks, 136 runtime checks, 322
  reference cases, 222 compiler comparisons with the unchanged 100 deferred
  failures (29 Phase 7, 71 Phase 8), and ten generator checks at `FC_RUNS=200`.

- Helper correctness gate (2026-10-26): the supplied review is audited on
  `compiler/optimize.md`, and correctness fixes precede further performance
  changes (`decisions.md`). Named array callbacks stay observed unless their
  executed body is proven; helper parameters used as native indices are checked
  as primitive before skipping observation. The new handler cases fail on the
  previous optimized output and pass on the reference and both compiler modes
  after the fix. Runtime checks also preserve edits before a coercion throws.
  Local validation: both type checks, 20 compiler/handler checks and 16 native
  method-call checks pass. The current selection-routing work and toolchain
  edits are unrelated and remain outside this change. Full CI follows the push;
  no performance or OOM resolution is claimed.

- Component roots skip their own edits (2026-10-26): an edit through a
  component's state binding no longer walks that binding's root, as for shared
  roots (`compiler/handlers.md`). At `a3427110` the owner placements still took
  ~20 ms for update/swap/remove 10k against ~2 ms old.
  [Quick run 40298575648](https://github.com/amiheretheophilus/auwla/actions/runs/40298575648)
  at `a3427110`: Octane next is at or under old on 12 of 24 operations (remove,
  reverse, rotatef/b, prepend100, append100, removefirst, displace3–8);
  runlots 68.7 against 51.8 ms, select_lots 1.9 against 0.1.

- Leaf rows with handler edits (2026-10-26): a row component whose handlers edit
  its props (`props.select(id)`) is compiled into the row list too; the edit
  stays observed and re-renders the list (`compiler/optimize.md`, "Row lists").
  The owner and module-data component placements now use row lists. A both-mode
  check edits a row's item through its props and through a prop method's `this`.

- Read-only helpers (2026-10-26, `decisions.md`): a call of a helper proven to
  edit only what it allocates skips the whole-input snapshot once the runtime
  proves the array methods it assumed (`compiler/optimize.md`, "Read-only
  helpers"). Octane's `updateRows`, `swapRows` and `removeRow` qualify.

- Old-model fast paths, step 5 (2026-10-26): templates built once and cloned.
  Every component, branch, stored JSX value and row now clones a template built
  with DOM calls once per document (`compiler/core.md`), reaching nodes through
  `firstChild`/`nextSibling`; a row list inserts runs of new or moved rows as one
  fragment. The creation profile no longer shows `replaceWith`, the clone walk,
  per-row `createTextNode` or markup lookup, which were about half of creation.
  Hydration and server documents keep the general creation (runtime
  `markup.test.ts`). Both type checks, 270 compiler and 133 runtime tests, the
  case files (unchanged 100 deferred failures) and the Chrome gates pass. Prompted
  by a second outside review, whose other points (read-only helpers, targeted
  list refreshes, rows whose handlers call `props.select`, delegated events)
  are the next steps.

- Old-model fast paths, step 4 (2026-10-26): row matching without rebuilding.
  A row list keeps its identity index across passes and matches the rows next
  to the last match before looking up, so a swap, a removal, an insertion or a
  reversal of 10k rows no longer builds a 10k-entry lookup with a key string per
  row, nor a duplicate set. Same reuse, creation and disposal order as the
  general path: the model checks now include 60 random 20-step sequences per
  mode on one list. Locally, inline reverse and remove100 at 10k are at or under
  old. Both type checks, 270 compiler and 131 runtime tests, the case files
  (unchanged 100 deferred failures) and the Chrome gates pass.
  [Quick run 40290911237](https://github.com/amiheretheophilus/auwla/actions/runs/40290911237)
  and [CI 40290905464](https://github.com/amiheretheophilus/auwla/actions/runs/40290905464)
  pass at `289dd9dd`. Module rows now match or beat old on swap and remove 10k
  (component 2.3/2.1 against 2.6/2.2 ms; inline 1.9/1.6 against 2.0/1.8). Octane
  beats old on 10 of 24 operations (reverse, rotatef/b, removefirst,
  removeevery10, displace3–8). Still behind: creation about 3× (Octane runlots
  146 against 64 ms), update 5×, selection, and the owner and module-data
  component placements, whose rows are not leaves yet.
  [Quick run 40289536569](https://github.com/amiheretheophilus/auwla/actions/runs/40289536569)
  at step 3 (`403d9e19`): module-component 10k create/update/clear 54/6.7/1.7 ms
  (step 2: 129/24/27.5; old 19/1.3/0.8). Octane swap 5.5, runlots 149 (old 67).
  [CI 40289531456](https://github.com/amiheretheophilus/auwla/actions/runs/40289531456) passes.

- Old-model fast paths, step 3 (2026-10-26): leaf component rows. A row list's
  row can be `<Row key={…} … />` for a component whose instance only shows its
  props; its template is compiled once more as a module-level row factory
  (`compiler/optimize.md`, "Row lists"). No entity, write batch, build scope,
  props cell or computation per row. Both-mode DOM traces match the general
  path's node identity for keyed and unkeyed component rows, and the props
  object stays the same while its fields do. Locally, module-component 10k
  create/update/clear went from 684/161/90 ms to 425/69/11 ms (old 175/10/4).
  Rows calling `props.select(…)` are not leaves (the call is observed as an edit
  of `props`), so the owner and module-data placements are still general.
  [Quick run 40245549997](https://github.com/amiheretheophilus/auwla/actions/runs/40245549997)
  at step 2 (`cd041270`): module-inline 10k update 4.7 ms (was 27), clear 1.5
  (was 15), pop1k 1.5 against old 2.2; Octane runlots 144 ms (was 303, old 64),
  swap 4.1 (was 11.8), rotatef 0.32 (was 2.8), prepend100 1.5 (was 13.1).
  [CI 40245546170](https://github.com/amiheretheophilus/auwla/actions/runs/40245546170) passes.

- Old-model fast paths, step 2 (2026-10-25): row lists and cheaper shared reads.
  A text site whose whole value is a proven `map` returning one keyed-first
  element is shown by compiled rows reconciled from the array (`compiler/optimize.md`,
  "Row lists"): no render value, capture array, nested slot or listener swap per
  row, LIS moves, one-call clearing. Its identity and order equal the general
  path's: a runtime model check covers every two-step sequence of up to three keys
  (14,450 transitions), and both-mode DOM traces compare node identity through
  moves, duplicates, holes, `'1'`/`1` keys, `reverse`, `splice` and edits. Shared
  owners refresh once per write instead of once per read (`write-epoch.ts`),
  readers reuse one version function, repeated tracked reads allocate nothing, and
  an edit through a shared binding no longer walks that binding's 10k items
  (`handlers.md`). Locally (slow desktop, three samples) module-inline 10k went
  from create/update/clear 328/135/10 ms to 236/27/9 ms against old 115/10/4 ms;
  component rows are unchanged until light row components land. Both type checks,
  265 compiler unit/native tests, 126 runtime tests, the case files (220 pass,
  the same 100 deferred failures) and the Chrome gates pass.

- Old-model fast paths, step 1 (2026-10-25, `decisions.md`): a text site not
  proven primitive creates its value slot on the first object value and writes
  text directly until then. A component row's `{props.item.id}` and
  `{props.item.label}` no longer allocate two slots per row. A native regression
  moves one site through text, stored JSX, an array, a number, null and a symbol
  description. Both type checks, 253 compiler unit/native tests, 118 runtime
  tests, the case files (220 pass, the unchanged 100 deferred failures) and the
  Chrome gates (all placements, all 16 update styles) pass. Next: the keyed
  `map` list region with compiled row updates.

- Compiler-next snapshot comparison (2026-10-25). The DOM runner now accepts
  `--before-compiler=next` and pairs each compiler snapshot with its runtime.
  `bench-quick.yml` exposes this through `compiler_ref`. Local validation against
  `12f687b3` passes every scenario and mixed sequence on both snapshots, with
  **identical browser hashes** and no timed samples or report writes. The CLI's
  `--validate-only` output is kept separate from timing artifacts.

- Ordered row matching (2026-10-25). The controlled retained-table result below
  regressed creation, so matching now consumes the unchanged ordered prefix
  directly and builds a temporary lookup only after its first mismatch. Creation,
  append, truncation and unchanged mappings need no matching map or per-item
  generation bookkeeping. A linear model checks all 3,375 three-step binary-item
  sequences with index use both enabled and disabled; duplicate/hole, reentry,
  exception and retention regressions remain. Both type checks, 33 focused
  runtime checks and 72 compiled feature/comparison checks pass. Chrome passes
  all placement/identity/mixed gates and all 16 mutable/immutable variants.
  Shared-code CI and a controlled comparison against `331ea92a` follow before
  accepting a timing benefit.
  [CI 40240409464](https://github.com/amiheretheophilus/auwla/actions/runs/40240409464)
  at `12f687b3` passes every job. The controlled timing run is `40240414329`.

- Notification GC verification (2026-10-25).
  [Unit CI 40239785266](https://github.com/amiheretheophilus/auwla/actions/runs/40239785266)
  at `922ee4d1` passes the unchanged payload release assertion and the queued
  strong-reference control. All 252 compiler checks and 116 runtime checks pass.
  The fixture collects and probes in fresh timer tasks, avoiding conservative
  roots from warm awaiting frames; no runtime workaround or version pin was
  needed. Temporary heap diagnostics are removed. This closes that CI failure,
  not the reported VM OOM.

- Retained map-result lookup trial (2026-10-25, superseded by ordered matching).
  `dedfdb38` removed replacement matching maps, but
  [ABBA run 40237496644](https://github.com/amiheretheophilus/auwla/actions/runs/40237496644)
  passes all correctness gates and does not justify the extra bookkeeping:
  creation regresses in most placements, updates are mixed, and clear improves
  modestly. The allocation count alone does not establish a speed improvement.
  Its duplicate, reentry, throw and retention regressions remain in the new
  matcher. The notification GC fixture failure from its CI is resolved above;
  no runtime workaround was kept. The ignored raw artifacts are under
  `bench/dom/dist/retained-map-comparison/`.

- Receiver-edit alias correction (2026-10-25). Native `reverse` could move an
  accessor/inherited value into an own data element while an already cached
  reach missed that new alias. The optimized compiled UI stayed at `10` after
  the object changed to `11`, while general mode correctly updated. Reaches now
  record accessors/holes and rebuild conservatively after such receiver edits.
  Proven insertions also record only actual inserted values, rather than the
  temporary arguments array or comparator. Four native regressions include
  partial-throw recovery and getter-call counts; the DOM regression passes in
  both modes. Both type checks, 47 focused runtime checks, 36 compiled
  native/fixture/comparison checks and all eight placement/16 update-style Chrome
  gates pass. The general fallback and existing proxy-reflection limits remain.
  [CI 40235925144](https://github.com/amiheretheophilus/auwla/actions/runs/40235925144)
  at `331ea92a` passes all four jobs: 252 compiler unit/native tests, 109 runtime
  tests, 320 reference cases, 220 compiler comparisons with the same 100 Phase
  7/8 failures, and ten generator/corpus checks at `FC_RUNS=200`.

- Shared mutation-cache lifetime (2026-10-25). A shared write now releases cached
  reaches whose native binding identity changed. Lazy shared derivations check
  again after replay, so a completed render does not retain their previous graph
  until some later mutation. The native reassignment GC check and both-mode
  compiled refresh GC checks fail before the fix and pass after it. An unchanged
  binding check does no data reflection and invokes no unused getter. Both type
  checks, 26 runtime lifecycle/mutation/retention checks and 87 focused compiled
  native/fixture/comparison checks pass. Chrome gates pass all eight compiled
  placements and all 16 update styles, with retained identity and mixed sequences.
  This fixes two reproduced lifetimes; the VM OOM remains unverified.
  [CI 40234242114](https://github.com/amiheretheophilus/auwla/actions/runs/40234242114)
  at `951aad5b` passes all four jobs: 250 compiler unit/native tests, 105 runtime
  tests, 320 reference cases, 220 compiler comparisons with the same 100 Phase
  7/8 failures, and ten generator/corpus checks at `FC_RUNS=200`.
  [Quick run 40234242313](https://github.com/amiheretheophilus/auwla/actions/runs/40234242313)
  passes DOM/Octane gates but still misses the floor: module-component
  create/update/clear 10k are 144.7/50.5/34.2 ms next versus 18.9/2.0/0.8 ms old
  (seven samples). Octane runlots is 293.6 versus 63.4 ms (three samples), and all
  24 operations remain slower. These columns compare current compilers within
  one run; separate-run numbers do not isolate either lifetime fix. The clear
  profile shows individual DOM removals and GC as major costs. The ignored local
  artifact copy is `bench/dom/dist/shared-cache-audit/`.

- Mutation-index ownership cleanup (2026-10-25). Indexed roots now detach their
  memberships on disposal and reindexing. Completed updates release changed or
  stale graphs before rebuilding lazily, and failed reflection leaves a retry
  pending. Eight native regressions cover repeated mount/dispose, binding
  replacement, retained aliases, opaque edits, stale reaches, interrupted walks
  and disposal during a proxy trap. The 200-cycle check leaves **zero dead
  memberships instead of 200**. Focused runtime checks, both type checks,
  37 compiled native/fixture tests and 34 both-mode comparison cases pass.
  Chrome correctness gates pass all eight compiled placements and all 16 update
  variants, including retained identity and mixed sequences. The shared-cache
  batch above also fixes retention of a shared binding's previous data.
  Neither finding establishes the VM OOM's
  cause or resolution.
  [CI 40233278523](https://github.com/amiheretheophilus/auwla/actions/runs/40233278523)
  at `7bd641e0` passes all four jobs: 248 compiler unit/native tests, 103 runtime
  tests, 320 reference cases, 220 compiler comparisons with the unchanged 100
  Phase 7/8 failures, and ten generator/corpus checks at `FC_RUNS=200`.

- Controlled write-batch measurement (2026-10-25).
  [Run 40231260866](https://github.com/amiheretheophilus/auwla/actions/runs/40231260866)
  compares `d5abe1f0` with `248f8a83` using identical compiler-next output, seven
  samples per cell and before/after/after/before order. All placement, identity
  and mixed-sequence gates pass in all four passes. Component-row update 10k
  improves in both orders: module-component **57.2 to 28.2 ms**, then **75.2 to
  52.8 ms**; owner-component **69.3 to 36.7 ms**, then **85.6 to 52.7 ms**;
  module-data component **60.2 to 39.4 ms**, then **78.2 to 51.6 ms**. Component
  creation is lower in both orders, but other cells show substantial runner
  drift, including vanilla. Clearing is mixed: module-component is 39.6 to
  42.6 ms, then 60.9 to 50.7 ms; owner-inline updates also disagree by order.
  The evidence supports the component-update benefit; it does not establish a
  general clearing or inline-row improvement.
  The same-run old/next check still has a large gap: module-component create,
  update and clear are **21.8/1.6/0.9 ms** old against **175.9/50.2/41.5 ms** next.
  Octane passes its harness and retained-identity gates but remains slower on
  all 24 operations (runlots **326.9 vs 83.0 ms**). The update profile still shows
  mutation reachability walks, `mutatedSince`, row mapping/reconciliation and GC;
  creation still pays row setup and DOM work. Full-list scans, capture packing
  and the VM OOM remain open. Raw samples and bundle hashes are in the
  `bench-quick` artifact at `bench/dom/dist/compare/d5abe1f0-runtime/results.json`;
  the report's dirty-tree flag contains only generated `quick.md` and
  `profiles.md`. A local ignored copy is under
  `bench/dom/dist/write-batch-comparison/`.

- Bounded write-batch recovery and grouped commits (2026-10-25). The native
  200-row listener check now uses **one kernel commit and one queued recovery**,
  rather than 200 commits and 201 callbacks, while rendering all 200 rows.
  Completed row data can be collected while recovery is still queued. Parent
  marks of already queued children are acknowledged at actual render start;
  later writes still run. Focused checks cover explicit renders, cross-application
  order, observer/render errors, extracted methods and propagation in the same
  boundary. Local type checks, 60 runtime/kernel/ownership checks, 40 compiled
  native checks, two both-mode callback-budget checks and 34 comparison cases
  pass. Chrome correctness gates pass all eight compiled state placements and
  all 16 mutable/immutable update variants, including retained DOM identity and
  mixed sequences.
  [CI 40231249500](https://github.com/amiheretheophilus/auwla/actions/runs/40231249500)
  at `248f8a83` passes all four jobs: **248 compiler unit/native tests**, **95
  runtime tests**, **320 reference cases**, **220 compiler comparisons** in both
  modes with the unchanged **100 deferred failures** (29 Phase 7, 71 Phase 8),
  and all ten generator/corpus checks at `FC_RUNS=200`. The controlled measurement
  above closes this implementation step; the Phase 5 performance floor remains
  unmet.

- Isolated ownership measurement (2026-10-25).
  [ABBA run 40220315808](https://github.com/amiheretheophilus/auwla/actions/runs/40220315808)
  compares the runtime before ownership changes (`4fde956e`) with the changed
  runtime, using identical current compiler output, seven samples per cell,
  deterministic inputs and all placement/identity gates. Owner-component clear
  10k improves in both orders: **33.5 to 26.0 ms**, then **29.4 to 25.5 ms**.
  Module-data component clear is **33.8 to 27.8 ms**, then **28.1 to 27.2 ms**.
  Creation is mixed, and module-component clear has a slower first-order result
  (37.9 to 50.8 ms) followed by 34.6 to 33.7 ms. The evidence supports the
  deterministic registration reduction and a limited clearing benefit, not a
  broad creation win or the Phase 5 floor. The report's dirty-tree flag is only
  the generated `quick.md`; raw status and bundle hashes are in its artifact.
  Next work remains row setup/teardown costs, full-list scans and capture
  allocations. Capture packing and the reported VM OOM remain unresolved.

- Shared-code audit at `8ede65b2` (2026-10-25).
  [CI 40219352965](https://github.com/amiheretheophilus/auwla/actions/runs/40219352965)
  passes all four jobs: **246 compiler unit/native tests**, **82 runtime tests**,
  **320 reference cases**, **220 compiler comparisons** in both modes with the
  unchanged **100 deferred failures** (29 Phase 7, 71 Phase 8), and all ten
  generator/corpus checks at `FC_RUNS=200`.
  [Quick timing 40219352792](https://github.com/amiheretheophilus/auwla/actions/runs/40219352792)
  passes DOM/Octane gates, but next is still slower than old: module-component
  create/clear 10k are 163.4/31.4 ms versus 21.1/0.9 ms (five samples); Octane
  runlots is 405.9 versus 61.7 ms (three samples). Separate-run timing changes
  do not prove a regression or win from the ownership change. `bench-quick.yml`
  now accepts `runtime_ref` to run the existing same-compiler ABBA create/clear
  comparison and retain its raw samples, so that change can be isolated.

- Lazy computation ownership (2026-10-25). Profiling row creation and clearing
  at `bd89c47c` confirmed allocation/GC, lifecycle and DOM removal costs
  ([run 40217588825](https://github.com/amiheretheophilus/auwla/actions/runs/40217588825)).
  Empty collectors now avoid disposal registration until their first actual
  subscription. The unchanged 1,000-row module-data component fixture adds
  **0 ownership entries instead of 3,000**, in both compiler modes; later
  subscriptions still belong to their creating application. A shared weak
  registry handle prevents a retained empty collector from keeping application
  storage alive. The first draft's strong handle failed the new GC regression;
  the weak version passes it unchanged. Local checks pass both type checks,
  28 lifecycle/retention tests and 44 compiler/native/fixture tests. Chrome
  correctness gates pass all eight compiled state placements and all 16
  mutable/immutable update styles, including identity and mixed sequences.
  Four tracked inline fixtures reflect the corrected key capture layout.
  Broad CI and runner timings follow after this commit.
  This removes one fixed row cost; it does not eliminate computation objects,
  per-row batches, props cells, DOM work or full-list scans.

- Row-reuse boundary audit (2026-10-25). Three newly failing runtime checks
  reproduced signed-zero conflation, non-native proxy length conversion and a
  species proof invalidated during argument evaluation. Reuse now confirms
  candidates with `Object.is`, shares native length conversion with child
  traversal, and rechecks species after arguments. A native DOM regression
  fails only with optimizations before the fix and passes in both modes after
  it. Both type checks, 32 focused runtime checks and 14 compiler/native checks
  pass. These fixes preserve the opaque fallback and add no method-name rule.

- Capture-order audit (2026-10-25). The eight pending native regressions now
  pass in both modes: stored keys run at their attribute position, the final
  duplicate key controls identity, a throwing key prevents later evaluation,
  and an overridden explicit `children` expression still runs. Keys are ordered
  capture sites; their final root capture supplies identity without a second
  evaluation. Explicit host children use the existing ordered props path.
  Both type checks, 25 focused planner/native checks and 74 component/list
  comparisons pass. Capture packing
  remains unimplemented; no allocation or speed claim accompanies this fix.

- Row reuse and keyed selection for component state (2026-10-25). Component
  bindings read in a row callback are already tracked reads, so row reuse accepts
  them, and `x === e` at such a read is keyed. Every bench variant and Octane's
  rows qualify. Compiler tests: 234 pass (the 8 failures are the untracked
  `packed-captures` work). Cases: 220 pass, with the same 100 deferred failures.
  DOM gates pass. `bench-quick.yml` can also run Octane `--quick` for
  auwla, old against next (`-f octane=true`).
  - GitHub quick timing at `7df981a4`, next against old at 10k, in ms:
    component-row remove 15 vs 2.4; inline-row update 28 vs 1.0, select 12 vs 0.2.

- Row reuse for `items.map` (2026-10-25). An unchanged item no longer re-runs
  the callback or re-checks its row, when the callback is proven to allow it
  (`compiler/optimize.md`, "Row reuse").
  - Applies to the module-state bench variants. Callbacks reading component
    state or props keep the general path until component reads are tracked
    per row.
  - Bug found by the DOM gates and fixed here. `share()` copied each keyed
    dependency under its key, so several rows' `selected === id` collapsed to
    the last one, and `module-inline` select 1k failed. Keyed reads of
    different values now merge into a plain dependency (`depend` in
    `runtime/src/computation.ts`). The same overwrite could already miss a
    change in `807c0f8b`, through an opaque guarded statement's hidden reads.
    Regression tests are in `computation.test.ts` and `row-reuse.dom.test.ts`.
  - Cases: 220 pass, with the same 100 deferred failures. Runtime tests pass
    (75). Compiler tests pass, apart from the untracked `packed-captures` work
    in progress. The DOM gates pass: all 8 state placements and 16 update styles.
  - GitHub quick timing at `807c0f8b` (before this change), next vs old in ms
    at 10k, component rows: select 1.2 vs 0.2, update 61 vs 1.4, remove 53 vs 2.6.

- Targeted selection for component rows (2026-10-25). `optimize/keyed-comparisons.ts`
  plus the runtime's `trackEquals`: a selection wakes the rows whose
  `selected === id` can flip, not every row (`compiler/optimize.md`, "Keyed
  comparisons").
  - GitHub quick timing at `634fcd59`, before this change, next against old in
    ms at 10k: component-row select 58 vs 0.2, update 75 vs 1.7, remove 62 vs 2.6.
  - Every list operation still costs 15–90 ms, because each change re-runs the
    whole `map` and reconciles all rows. Per-item reuse in lists is next.
  - Cases: 220 pass, with the same 100 deferred failures. Compiler unit tests
    pass, apart from the untracked `packed-captures` work in progress. All 9
    computation tests pass.

- Per-row costs found by profiling (2026-10-25). `bench/dom/quick.ts` times
  chosen DOM scenarios, old against next, without a full run. On GitHub the same
  runs through `bench-quick.yml`, which can also CPU-profile a scenario
  (`bench/dom/profile.ts`). The desktop is too noisy for close comparisons.
  - Store alias lookup: every store visited every mounted component's root entry,
    and each component row registered one, even an empty one. It is now an object
    index, with re-checks after a component updates (`compiler/handlers.md`).
    Update 10k with component rows dropped from 3.5 s to about 0.3 s locally.
  - Computations are a class whose maps are created on first use. Each component
    row creates three, and most track nothing.
  - All runtime tests pass, and so do the compiler unit/DOM tests (apart from the
    untracked `packed-captures` work in progress). Every case file matches the
    100 deferred failures. Under full-suite load on the desktop, seven
    two-strategy cases exceed the 5 s timeout; they pass when rerun alone.

- Method-call observation proof (2026-10-25). Review of the `874c826` report found
  the main cost: every observed call snapshots all the data it reaches. That was
  about 70 ms per call on 10k rows, including the `data.map(...)` render site that
  runs on every list update (select, update). `optimize/methods.ts` lowers member
  calls to `observeMethod`. `runtime/src/method-calls.ts` skips the snapshot when
  the actual callee is a captured array intrinsic and its receiver, arguments and
  callbacks satisfy the proof (`compiler/optimize.md`, "Method calls").
  - Micro timings on 10k rows: `slice` 84 → 0.11 ms, `map` 68 → 0.47 ms,
    `reverse` 82 → 0.03 ms.
  - Every observation in the compiled DOM component app is now lowered and
    provable at runtime: concat, slice, filter, map, reverse and splice.
  - Octane's calls into compiled helpers (`updateRows`, `swapRows`, `removeRow`,
    `shuffleRows`) stay observed (`decisions.md`).
  - Local validation: both type checks; 8 runtime method-call tests plus 10
    mutation tests; 59 compiler unit and DOM checks in both modes.
  - The eight case files that use array methods give 177 pass and the same 93
    deferred failures as without the change (identical list).
  - DOM bench gates pass on compiler-next: state-placement validation and all 16
    update-style variants.
  - VM timings are pending.

- First list optimization (2026-10-25, `84b52062`).
  `optimize/retained-list-index.ts` selects private row-index retention on fresh
  plans; the authored expressions, calls, graph identities and opaque observation
  remain intact. The runtime cache follows first-unused identity matching,
  disposes unmatched primary rows before old duplicates, and detaches before
  getters/key coercion/cleanup so exceptions or reentry cannot reuse a partial
  index. Local matcher work counts are one map for 30 updates versus 30 general
  maps; four selections in the unchanged 1,000-row inline fixture build zero new
  matching maps with the pass versus four without it. Native custom-method and
  callback checks pass in both modes. These are work counts, not speed/memory
  results. Iteration lowering, capture removal, snapshot proofs, listener work
  and targeted selection remain pending before the Phase 5/VM gate.
  Local validation passes both package type checks (126 compiler and 71 runtime
  source files), 84 focused compiler/behavior checks, 19 runtime/retention checks
  including all 3,375 tested three-step key sequences, and 12 generated programs
  (four component, four namespace and four conditional programs; seed 20261025)
  through both strategies.
  Manual CI [40186447841](https://github.com/amiheretheophilus/auwla/actions/runs/40186447841)
  passes all four jobs: **220 compiler-next cases** through both strategies,
  with the same **100 deferred failures** (**29 Phase 7**, **71 Phase 8**);
  **320 reference cases**, **218 compiler unit tests**, **57 runtime tests**,
  and all ten generator/corpus checks at `FC_RUNS=200`. Compiler-comparison
  generators exercise both strategies; the source/readiness generator keeps its
  existing reference-only baseline. No VM speed or OOM conclusion follows.

- Array-child traversal corrected before the first list pass (2026-10-25, `af93949f`).
  Three new native checks reproduced a sparse-array crash, duplicate reads of
  indexed getters, and accidental invocation of an authored array's `map` method.
  General traversal now uses native length/index semantics, preserves source
  positions across holes, and stores each child value once for its later write.
  Row matching lives in `runtime/src/list-values.ts`; the reference is unchanged.
  Local validation passes both package type checks, all nine runtime value tests,
  53 conditional/list comparisons with both strategies, and all six unchanged
  benchmark-fixture correctness/work checks. No timing improvement is claimed.

- Optimization stage and comparison switch (2026-10-25, `bb3bd733`). `pipeline.ts`
  calls `optimize/index.ts` between the general planner and emission.
  `optimize: false` bypasses the passes. The harness runs compiler-next
  with passes on and off for each comparison/generated program, saving the
  general output in `next-general/` and checking it against both the reference
  and default output. Local validation passes `bun check` (123 files), four
  pipeline tests and all 21 component comparisons through both strategies.
  The first list pass above uses this boundary.

- Optimization plan clarified (2026-10-25). `compiler/optimize.md` records the
  folder boundaries and implementation order: establish emitted work, add the
  plan-stage/on-off boundary, then one proven list pass before further passes.
  Removed the unsafe claim that names such as `map` justify skipping mutation
  observation; even native callbacks/accessors can mutate state. Unknown and
  overridden calls keep the general path. This is a documentation correction,
  not an implemented optimization or a performance result.

- Boundary audit after the `874c826` benchmark report (2026-10-25, `e995061a`). Independent
  native checks exposed failed-mount entity/collector leaks, stale earlier reads
  after child setup writes, skipped symbol-only props and changed rest-key order,
  and incorrect namespaces for custom markup consumed in SVG. Setup now registers
  its inactive entity before owned work and disposes abandoned subtrees through
  existing build-scope recovery. Rendering remembers writes until all sites are
  ready, then activation settles them. Props compare ordered enumerable own keys,
  including symbols; markup follows its consuming namespace without a tag table.
  Retention checks also found finished mutation observations and notification waves
  held payloads until queued recovery. Completed work now releases those payloads
  and queues at most one recovery of each kind per application turn; abandoned
  calls retain their first recovery so partial edits still notify. Recovery runs
  in its originating application. These fixes do not establish the cause or
  resolution of the reported OOM, and no speed improvement is claimed. Local
  validation passes both package type checks, 21 component comparisons, 45 native
  compiler/benchmark/recovery tests, 42 runtime tests and 16 generated programs
  (eight component combinations and eight namespace combinations, seed 20261025).
  Manual CI [40183522441](https://github.com/amiheretheophilus/auwla/actions/runs/40183522441)
  passes all four jobs at `e995061a`: **218 compiler-next cases**, with the same
  **100 deferred failures** (**29 Phase 7**, **71 Phase 8**); **318 reference
  cases**, **210 compiler unit tests**, **48 runtime tests**, and all ten
  generator/corpus checks with `FC_RUNS=200`, including 200 component combinations
  and 200 namespace combinations. This establishes the tested contracts, not
  universal correctness or the performance floor.

- Phase 6 review fixes (2026-10-25, `42ec7c07` and the benchmark commit after
  it). A child component updates only when a prop changed or a compiled edit
  reached it; a shared write wakes only readers of what it wrote and of derived
  values. Its SVG tag restriction is superseded by the boundary audit above.
  On the component-row app,
  editing 100 labels now runs 101 updates instead of 1,001, and a swap, removal or
  append runs 1 instead of about 1,000 (`features/components/bench.test.ts`). CI
  [40168517752](https://github.com/amiheretheophilus/auwla/actions/runs/40168517752)
  passes all four jobs: 217 compiler-next cases (100 Phase 7/8 failures), 317
  reference cases, unit/runtime tests and all generators at 200 programs.
  Running the DOM suite's gates on compiler-next found that a name inside a
  prop's type (`(id: number) => void`) was treated as a prop; fixed in
  `isRuntimeBinding`. All four component-row DOM apps are now mounted by
  `bench.test.ts`. `bun run bench:vm` runs the DOM suite (against vanilla JS) and
  Octane with compiler-next in one command; compiler-next's output is kept apart
  (`compiled-*.next.ts`, `octane/auwla/dist.next/`).

- Phase 6 general component/props integration (2026-10-24, `58a130a8`).
  Ordered call values cover named/member/dynamic/native tags, factories,
  recursive components, children, spread props and keyed identity. Parameter
  bindings receive versions and independent parent snapshots, preserving local
  prop overrides. Direct-call adapters retain all arguments and native defaults/
  rest; discarded calls run setup without mounting output. Native checks found
  and fixed reserved-prop leakage, inherited SVG/foreignObject handling, lost
  module tag reads and delayed child batch commits. Local cross-owner reads now
  notify their consumers. The reference retains nested setup function identity.
  Local verification: **84 component/state comparisons, nine native component
  tests, 22 affected runtime tests and ten generated component programs pass**.
  Compiler-next and runtime type checks pass. Manual CI audit
  [40128972595](https://github.com/amiheretheophilus/auwla/actions/runs/40128972595)
  passes: **217 compiler-next cases**, with all **100 failures** belonging to
  later phases (**29 Phase 7**, **71 Phase 8**); **317 reference cases**, **195
  compiler unit tests**, **37 runtime tests**, and the full generator/corpus
  batch with `FC_RUNS=200`, including 200 new component combinations.
  A follow-up real-entry check adds root-factory registration for authored
  `mount`, one native root test and two checks against the unchanged Octane/DOM
  benchmark apps. The latter verify 1,000-row correctness and identity using the
  test DOM, not browser timings. Octane now accepts an explicit compiler source
  entry; the user can measure the rewrite rather than the old default compiler.
  The follow-up is `5ca4cdec`; final audit
  [40129337301](https://github.com/amiheretheophilus/auwla/actions/runs/40129337301)
  passes all four jobs: **217 compiler-next cases**, the same **100 explicitly
  deferred Phase 7/8 failures**, **317 reference cases**, **198 compiler unit
  tests**, **37 runtime tests**, and all nine generator/corpus checks with
  `FC_RUNS=200`. The full upstream browser suite needs its absent submodule/
  dependencies here; Octane timing on the user's VM remains the Phase 6 exit
  gate before Phase 5 fast paths. No performance improvement is claimed.

- Decision A and the `var` fixes (2026-10-24, `../decisions.md`). A plain
  statement inside a returning block runs again only when what it reads changed,
  or on re-entry; the reference (`$ctx.returning`) and compiler-next (version
  guards in `_select`, `computation.share()`) agree. `var` now behaves like
  `let`: the reference gives a once-only setup `var` a slot and hoists it out of
  its thunk; compiler-next hoists nested `var`s out of the selector and derives a
  `var` declared in a loop header with its loop. The full generator found an
  older Phase 3 bug, now fixed: an initializer that calls an unknown method
  replayed only on its own reads, not its builders' (`state-and-derived.md`).
  Reference: all 311 cases pass. `COMPILER=next`: **183 pass, 129 fail**, every
  failure naming a later phase. 186 unit tests, 34 runtime tests, and the plain,
  conditional, state and corpus generators (200 programs each, plus the failing
  seed) pass. Next: Phase 6, then Phase 5's fast paths and bench gate.
- Phase 4 audit and Phase 5 general rule (2026-10-24). The user asked to finish
  earlier phases well before new work. Eighteen new `conditional:` comparisons
  found two bugs, both fixed: a `var` in a returning block was local to the
  selector, and a return-only tail that could not be one markup selection
  (text-only returns, an array return) never updated. All 30 `conditional:`
  cases pass. Two reference problems are recorded for the user
  (`compiler/conditionals-and-lists.md`, "Early returns"). The general list rule
  (`759c689`) is built; its fast paths and the bench gate wait, since the bench
  app renders rows as components (Phase 6).
  `COMPILER=next bun test tests/cases`: **179 pass, 129 fail**, every failure
  naming a later phase (data imports 71, components 28, `$effect`/`$cleanup`
  19, refs 10, spread attributes 1). 186 compiler-next unit tests pass. The
  plain and conditional generators pass 200 programs; the reference-only sources
  generator passes 200 when run alone (it hit its time limit once after the full
  suite).
- Phase 4 finished (2026-10-24): setup between early returns, `switch` returns
  and returns inside loops compile to a selector program
  (`compiler/conditionals-and-lists.md`, "Early returns"). Six new comparison
  cases pass on the reference and on compiler-next; the old compiler fails three.
  `COMPILER=next bun test tests/cases`: **140 pass, 150 fail**, every failure
  naming a later phase. 185 compiler-next unit tests pass.
- Review of the Phase 3 and Phase 4 commits (2026-10-24). Fixed:
  - A read that only feeds arithmetic or a comparison no longer makes a constant
    reactive (`68b6bba` made `const LIMIT = 3` state; `handlers.md`).
  - The case harness disposes leftover runs before each case. Bun registers the
    `afterEach` hook in shared `run.ts` only for the first test file, so a failed
    case could leave a `#count` button that the next file read.
  - A later-phase feature used to compile to wrong output: `$effect`/`$cleanup`
    threw `ReferenceError`, sources ran without waiting, arrays rendered as
    `[object Object]`, and a changing host `key` was dropped. Each now fails with
    its "from Phase N" error (`plan.md`, "How progress is measured"). A key that
    cannot change is still left out, as before.

  `COMPILER=next bun test tests/cases`: **134 pass, 150 fail**, and every failure
  names its phase: 71 data imports (8), 27 components (6), 17 changing keys and
  6 array children (5), 19 `$effect`/`$cleanup` and 10 refs (7), 2 spread
  children (5), 1 spread attribute (6). 182 compiler-next unit tests and 4
  value-slot runtime tests pass; `bun check` passes.
  Then, before benchmarking, two costs the review found were removed:
  - A text site whose syntax guarantees a primitive writes its text node directly,
    without a value slot (`2db5c16`).
  - The mutation runtime no longer walks all data reachable from every mounted
    root on each write. Each root keeps a cached reach set, and an opaque call
    takes shallow snapshots only (`handlers.md`). 34 runtime tests pass,
    including three new alias tests.
- Readability pass through the recent compiler/runtime rewrite: expanded compound
  statements and traversal branches, extracted named helpers for site inputs,
  return searches, jump targets and render program construction, and documented
  capture timing, ownership, notification waves and anchor cleanup. This responds
  to the user's concern that the code was too compact and lacked comments.
  Stored JSX work already in progress is included: native capture order, helper
  returns, body switch assignments, independent consumers and HTML/SVG mounting.
  Shared writes flush all applications at the outer listener return. The reference
  seeds new memo snapshots after setup, preserving initial captures without
  changing assertions. Verification: **58 focused compiler tests, eight conditional
  comparisons and 30 runtime tests pass**. Compiler/runtime checks pass for
  **114/68 files**, and runtime rebuild passes. The older `an early return` case
  still fails when it reaches a JSX list; its failure is retained for Phase 5.
  Before this readability pass, **200 affected reference cases and 200 scoped
  generated programs passed**. The unchanged full
  generator's nonempty-list failure is saved as `generated-20261023.json` for
  Phase 5. Next: general interleaved early returns and switch returns; Phase 4 is
  not complete.

- Phase 4 root returns: bare ternary/logical returns and expression-bodied arrows
  now render through anchored root fragments. Return-only if/else tails fold into
  selection plans while retaining setup state and shared fallthrough identities.
  **54 focused compiler tests and five conditional comparisons pass**, including
  four new native checks and one new comparison. Package type check passes for
  **112 files**. General branch setup and switch returns remain next; stored JSX
  is covered by the later slice above.

- Phase 4 expression conditionals are built: native ternary/logical selection,
  retained branch DOM and guarded sites, lazy inactive branches, correct primitive
  fallbacks, nested/root fragments, inherited SVG namespaces and branch disposal.
  **Six native checks, four comparisons, one plan check and the unchanged saved
  generator regression pass**. The full generator is not claimed as passing;
  list support is still required. Stored/assigned JSX and control-flow returns
  remain next in Phase 4. No fixture expectations changed.
  **200 generated conditional/text programs pass, seed 20261021**. They exposed
  an assignment-RHS member incorrectly classified as a write, resetting unrelated
  array state; the resolver fix and `conditional-state-20261021.json` now pass.
  The unchanged full generator now stops on a Phase 5 list, preserved as
  `generated-20261022.json`. **131 focused compiler tests, 26 runtime tests and
  five existing root conditional/hydration checks pass**. Package checks pass
  (**111 compiler-next files**, **67 runtime files**); runtime rebuild passes.

- Phase 3 exit passes under the user-approved view scope: **52 comparisons and
  200 generated text-view programs pass**, with 17 existing list/component cases
  deferred by name above/below. Descriptor/prototype reflection also passes a
  focused native regression without calling an unused getter. Hostile proxy
  traps and WeakMap-backed state remain explicit conformance gaps on `handlers.md`;
  they are not expected failures. Phase 4 conditional regions are next. The
  unchanged full generator and its saved JSX conditional still fail until later
  rendering support is implemented.

- Nested-block state/memo storage is built. Native lexical values, shadowed
  bindings, escaped closures, factory returns, loop activations, builder replay
  and updates across nested blocks are verified. Abrupt exits and authored catch
  recovery settle escaped storage without generated exception wrappers. Shared
  collectors isolate setup dependencies and forward invalidation across owners.
  **Eight new native compiler regressions pass**. The Phase 3 rerun still has
  **52 supported passes and the same 17 later-phase failures**. The completed
  classification audit passes **43 tests**, including an eight-case table matrix.
  The text-view generator passes another **200 programs, seed 20261021** after
  these changes. **26 runtime tests pass**; runtime rebuild and package checks
  pass (**106 compiler-next files**, **67 runtime files**).
  Remaining reflection/proxy coverage stays open; no expectations changed.

- Phase 3 audit and initializer fixes: **52 supported exit comparisons pass**;
  the other **17 require later list/component support**, listed below. The
  separate text-view state generator passes **200 programs, seed 20261021**.
  The unchanged full generator fails on a JSX conditional, saved in
  `tests/corpus/generated-20261021.json`; it has not passed. The user approved
  requiring that full 200-program gate after Phase 5 instead of before Phase 4.
  Possible builders in initializers now retain independent inputs; callback
  registration does not repeat when a sibling builder changes. Copy composition
  retains callback writes/reads across shared/local wrappers. Collectors exclude
  their own shared writes without losing other owner inputs. **57 focused compiler
  tests and 23 runtime tests pass**; type checks pass for **105 compiler-next**
  and **67 runtime files**. Remaining Phase 3 storage/reflection coverage is still
  open on the concept pages; this is not a claim that all Phase 3 work is complete.

### Phase 3 exit cases deferred to their implementation phases

All are existing cases in `tests/cases/state-and-derived.test.ts`; none count as
passing, and their fixtures/expectations remain unchanged.

- Phase 5 lists (nine): `a mutated derived copy keeps the edit until its source
  changes`; `a call result that is written`; the five `a written value from ...`
  cases (helper, concat, spread member, Array.from, let helper);
  `a handler reads an array-literal method chain`; `each keyed row keeps its own
  prop override` (also requires Phase 6).
- Phase 6 components (eight): `a reassigned prop holds until the parent sends a
  new value`; `a prop override survives updates to another prop`; `prop writes
  update derivations while local state keeps its snapshot`; the five
  `complex state:` cases for shared module/independent component instances,
  static fields/getters, object getters/setters with child props, imported class
  stores with component changes, and module setters seen by sibling components.

### Earlier verified slices

- Phase 3 explicit await boundaries: pending writes flush after evaluating each
  operand, before native suspension, including nested listeners and shared writes.
  Calls with awaited arguments retain mutation observation on resumption and
  after exceptions. Async factory suspension restores its caller's owner.
  **Five new native execution checks pass**; all six handler comparisons, four
  shared-state comparisons and five ownership-recovery checks pass (**20 compiler
  checks**). **22 focused runtime tests pass**. Runtime build and type checks pass
  (**104 compiler-next files**, **67 runtime files**). No expectations changed.
  Next: complete the Phase 3 exit audit and remaining storage/reflection gaps.

- Phase 3 shared storage: module bindings and top-level captured factory bindings
  keep native values, per-owner versions/readers, memo replay and takeover.
  Reexports resolve to live readers of the defining module. Shared subscriptions
  notify consumers in their own applications and are removed on disposal.
  Receiver stores preserve this/private/super access and notify aliases.
  **25 focused compiler tests pass**, including four new shared comparisons and
  a native two-application disposal regression. **21 runtime tests pass**.
  Ten selected existing module/class/recursive comparisons pass after fixing
  lazy shared-memo propagation. Two new cases also exposed reference gaps:
  factory derivations now register per invocation, and private stores carry a
  test-only version for snapshots. **174 reference cases pass**, with no authored
  fixture or expectation changes. Explicit pre-await flushing and the Phase 3
  exit audit remain next; component/list/prop cases belong to later phases.
  Runtime build passes; type checks pass for 102 compiler-next and 67 runtime files.

- Phase 3 local call observation and hidden reads: opaque calls detect data
  mutations, preserve results and recover partial edits; identity roots notify
  aliases and shared nested data. Possible body builders join replay only after
  their first run changes an output. Opaque initializers/sites capture executed
  escaping reads, and dynamic memo edges propagate in the same update.
  Verified: seven mutation and two tracking comparisons plus 23 focused memo,
  ownership and takeover checks (**32 tests**); runtime observation/tracking,
  ownership and batching (**19 tests**). State/derived classification still
  passes (**30 tests**). Existing local callback comparisons pass. Broader state
  cases still expose the planned shared-storage/class and later component/list
  work. No expectations changed; no full root suite was run.

- Phase 3 direct property mutations: member assignments, updates, patterns,
  loop targets and delete commit root versions without binding takeover.
  Computed key order, getter/setter receivers and partial stores are verified.
  **36 focused compiler tests pass**, including three new comparison cases and
  four new native execution tests. Unknown-call observation and aliases remain
  next; this does not complete the mutation slice.

- Fixed synchronous ownership recovery after caught nested setup failures.
  Existing authored catch/finally boundaries restore the dynamically captured
  owner, before catch-pattern evaluation, without adding exception wrappers.
  Five new execution regressions pass alongside eight takeover and three pipeline
  checks (**16 compiler tests**); **14 runtime tests** pass. Runtime build and
  type checks pass (**92 compiler-next files**, **64 runtime files**).
  No existing expectations changed. Mutation commits are the next Phase 3 step.

- Phase 3 local takeover: actual successful assignments outside the binding
  owner's setup/replay stop derivation. Temporary native targets preserve logical
  assignment, loop, postfix and partial-pattern behavior. Shared builders preserve
  taken values while active siblings continue. Direct dependency propagation stops
  at taken bindings, so downstream calls do not replay on former input changes.
  Runtime ownership is per invocation and application, with nested-owner restoration
  and exception-boundary recovery. Synchronous caught-error recovery is fixed
  above; remaining limits are on `compiler/state-and-derived.md`.
  Verification: **90 compiler checks pass**: 73 memo/counter/template, native
  execution, plan and pipeline checks, 12 selected callback comparisons (four new),
  and five existing state-and-derived comparisons. **12 runtime tests pass**
  (four ownership tests and eight batching tests). Runtime build passes; type checks
  pass for **90 compiler-next files** and **64 runtime files**. No expectations or
  reference behavior changed. No full root suite or Phase 3 exit run. Next:
  mutation commits and possible-builder observation, then escaping reads, shared
  storage and explicit pre-await flushing.

- Phase 3 local memos: component-body declarations and patterns replay with
  definite builders in source order. Shared statements run once and reset their
  outputs together; memo outputs have versions for downstream sites. Authored
  const writes retain their errors. A shared-builder feedback bug in the reference
  was fixed without changing expected behavior. Scope and remaining boundaries:
  `compiler/state-and-derived.md`.
  Verification: **63 passing compiler checks** across the new memo comparison,
  execution and plan files, existing counters/templates, handler execution and
  core plan/pipeline files; **4 existing derived-value comparisons** also pass on
  `COMPILER=next`. **8 runtime batching tests** pass after rebuilding runtime.
  **167 reference cases** pass across state-and-derived, callbacks and sources.
  Package type checks pass: **88 compiler-next files**, **63 runtime files**.
  No full root suite or Phase 3 exit run. Local takeover is verified above;
  mutation observation, dynamic reads, shared storage and pre-await flushing remain.

- Phase 3 local counters: state and handler feature plans/emitters consume graph
  identities; sites update from local version changes. The runtime batches local
  writes and retains application/instance identity. Native assignment results,
  short-circuiting, pattern defaults/rest, partial writes before an exception and
  lexical shadows are verified. Rules and remaining limits: `compiler/handlers.md`.
  Verification: 9 new counter comparison cases plus the existing counter, enum,
  input-typing and promise-callback cases pass on `COMPILER=next`; the 18 static
  markup cases still pass. Seven handler execution tests, 10 plan/pipeline tests
  and eight runtime batching tests pass. Package `bun check`: 83 compiler-next
  files and 63 runtime files, no errors; runtime build passes. No root suite or
  full Phase 3 acceptance run. Memo replay and local takeover are verified above; mutation
  checks, dynamic tracking, shared state and pre-`await` flushing remain.

- Phase 3 static markup: completed the existing uncommitted plan/template files
  and connected graph → plan → DOM emit in `compileModules`. Hoisted templates,
  direct creation when parsing would change the tree, fragments, initial sites,
  namespaces and collision-free names. Authored ASTs remain unchanged. No runtime
  package changes. Details and limits: `compiler/core.md`.
  Verification: `COMPILER=next bun test src/core/plan/plan.test.ts
  src/pipeline.test.ts tests/cases/static-markup.test.ts`: **28 pass, 0 fail**,
  including **18 behavior cases**. Package `bun check`: **76 files, no errors**.
  The root suite was not run. One initial check was mistakenly run at the root
  and reported unrelated generated-example errors; the package check above is
  the relevant validation. State commits and reactive updates are not implemented
  by this slice, so the Phase 3 exit and its generator gate remain unchecked.

- `73f5f34`: readiness. Code that depends on a loading source waits for it:
  state seeds, early returns, effects (also through derivations), chained requests,
  for module and local sources alike. `tests/body-readiness.test.ts` (10 cases).
- `73f5f34`: server renders real HTML; SSR group errors and null-source branches.
- `8a12eaf`: this wiki.

## Baseline (merged tree, 2026-10-18)

- `bun install` was needed after the merge (devtools adds `@fontsource-variable/geist*`).
- `bun run build` passes.
- Root tests: **every file passes when run alone.** Run in batches of 15 files
  in one process, 42 tests fail; all of them pass alone, so they are cross-file
  interference (shared global state), not compiler bugs. Use the same batches to
  compare before/after; use single-file runs to confirm a failure is real.
- Batch runner: `run.sh` in the scratchpad (`bun test $(15 files)` per batch).

## Slice 1, one readiness pass (committed, vite suite not yet re-verified)

Replaced `dom/read-rewriting.ts`, `dom/read-transforms.ts` (gating parts) and
`dom/module-read-lowering.ts` with `src/readiness/`:

- `facts.ts`: per component, read once on the untouched tree: sources (local,
  module, event), every source occurrence (payload read or holder use), every
  derivation reference, seeds, skipped containers, parents.
- `lower.ts`: builders that copy authored nodes into lowered form (`param`,
  `render`, `throw` read modes; derivations inlined). They never read their own output.
- `index.ts`: decides each sink (derivation, chained call, seed, effect, render
  site, imperative read), collects edits, applies them once, one scope refresh.
- `normalize.ts`: helper payload reads and early-return normalization (moved as is).
- `dom/data-sites.ts`: `automaticSiteExpression` is the pure builder;
  `wrapAutomaticSite` (still used by group lowering) wraps it.

Intended behaviour changes, to check against tests:

- Module sources follow the same render-site rules as local ones (before, a module
  read in a plain slot never got the pending/error presentation, but the same read
  through a derivation did).
- A module source is referenced by its import binding (it already is
  `sourceRef(key)` at runtime), not a re-created `sourceRef(key)`.
- A source handed to a child (`<Card user={article}/>`) inside a control-flow site
  stays the source; before, it became the payload.
- Nested automatic sites inside an outer site that already waits are not emitted.

### Verification tools

- `packages/compiler/src/corpus.ts`: with `MEMO_DOM_CORPUS=<dir>`, every public
  compile call with plain-JSON arguments is recorded with its output.
- `packages/compiler/scripts/corpus-diff.ts <dir> [diff-dir]`: replays the corpus
  against the built compiler; reports changes, ignoring generated-name numbering.

## Slice 1 verification (2026-10-18)

- Corpus: 1,632 recorded compile calls; 1,587 identical, 45 changed. All 45 reviewed:
  intended unifications (module sources follow local rules; selectors stay immediate;
  sources handed to children stay sources) and two old bugs fixed (reads lowered inside
  generated arrays like `throwResolvedValuesError([readResolvedValueForRender(..)])`;
  handler mutations of module source lists never notified readers).
- Root suite, batched: identical to baseline (2,882 pass, same 42 interference failures).
- Vite suite: NOT verified. The first run hit a full disk (a stale 4.4 GB `Temp/load.log`
  from an Oct 17 run, now deleted); the rerun was stopped by low memory. Baseline vite had
  3 slow end-to-end failures (likely timeouts). Rerun on a bigger machine.
- Watch: module `.map` lists now sit inside a pending site rather than an empty-list
  region; check `bench/` list numbers.
- Lesson: copying whole authored subtrees breaks plans keyed by node identity
  (group call policies, prepared list plans). Edit leaves in place wherever authored
  nodes must survive; copy only where code is moved into generated callbacks.

## Slice 2, reactive refs

`ref={box}` is a write to `box`. Markup, derivations and effects that read a ref
update when its node mounts, is replaced by another branch, or leaves.

- `analysis/instance.ts` `includeRefBindings` (was `excludeRefBindings`): a ref
  sink root that something renders, derives or effects from is instance state and
  is recorded in `ctx.reactiveRefRoots`. A ref read only by event handlers stays
  out of state (unchanged output: `input.focus()` costs no mount update).
- `dom/refs.ts`: the assign adapter of a reactive ref is analyzed like any
  callback (`instrumentRefCallback` in `dom/handlers.ts`), so its `box = node` and
  teardown `box = undefined` commit to their readers. Static member sinks
  (`nodes.box`) are written directly so the write routes; computed keys keep the
  captured receiver. Authored ref callbacks are instrumented too: state they write
  now updates its readers (before, `ref={n => { w = n.offsetWidth }}` never did).
- `handlers/write-routing.ts` `writesThroughRef`: writes and method calls through a
  ref node (`host.textContent = …`, `host.classList.add(…)`) are DOM work, for
  identifier refs as well as member refs. Only rebinding the sink is a write.
- Runtime `mountRef` holds commit scheduling while eager adapters run outside a
  commit (`holdScheduling` in `kernel.ts`): the owner is still creating its nodes,
  so the update waits for the end of the task, whatever the scheduler. A later
  synchronous commit picks up the held marks. Inside a commit (a branch switch)
  updates stay synchronous.
- The adapter's mount write and teardown write are analyzed as two callbacks, so
  each commit sits right after its write (no completion lowering).
- `effects/emission.ts`: an effect first runs after its owner's refs mounted, so it
  already saw those nodes. For an identifier ref it re-runs only when the node is
  another one (an identity slot set after the mounts). A member ref's root
  (`nodes`) is ordinary state and keeps the plain reason mark.
- Tests: `tests/reactive-refs.test.ts` (9 cases).
- Corpus diff against slice 1 (`corpus-rebase.ts` re-records a corpus with a
  build): 1,616 same, 16 changed, all refs read by effects or markup gaining their
  mount commit, and static member adapters written directly.
- Tried and reverted: committing before a trailing `return` instead of the
  `_completion` label. `tests/m53.test.ts` asserts the label form.
- Not reactive yet: module-level ref targets (`export let node` with
  `ref={node}`); their readers in other modules are not tracked.

## Slice 3, freeze the tree for analysis (plan step "symbol table with no refresh")

Measured first (a probe in `refreshAstAnalysis` over the corpus, 6,557 programs):
of the index rebuilds, the ones between normalization and lowering never saw a
changed tree, except two hidden mutations, now fixed:

- `lists/map-site.ts` `allocateMapSite` replaced a row callback's body (the
  const-only block beta-reduction) in the middle of read collection, so passes
  before it saw the block and passes after it saw the JSX. Now
  `lists/normalize-callbacks.ts` does it once, at the end of normalization.
- `jsx/component-slots.ts` put one slot accessor node at several places
  (`slot == null ? fallback : slot`, and every repeated slot). One node at two
  places breaks every node-keyed map; each use is now its own clone.

Then the boundary:

- `freezeAst(ctx, root)` (`context/ast.ts`) ends normalization in
  `dom/analyze.ts`; all analysis reads that one index. While frozen,
  `refreshAstAnalysis` throws.
- `thawAst(ctx)` in `dom/program.ts`, where lowering starts
  (`analyzeRoutedPreparations(…, true)`), checks that every node still has its
  frozen parent and none was removed; a violation is an internal error.
- 16 rebuilds inside analysis are gone.
- Corpus against slice 2 (re-recorded as `corpus-slice2`): 1,632 identical.
  Root suite, batched: 2,890 pass, the same 42 interference failures.
- Unit tests that hand-build a partial `Ctx` have no `frozenAst`; the checks
  treat a missing field as not frozen.
- The probe used for the measurement is kept in the scratchpad
  (`ast.probed.ts`); it fingerprints the tree and node identities per rebuild.

Still mutating outside the window, by design for now: normalization (before
the freeze) and lowering/emission (after the thaw). Generated code after
emission still shares nodes (`_initialRow`, `_routeContext`…); the backends will
build fresh output from the render plan (plan step 5).

## Written `const` is state (rule 1, bounded)

Found while probing name-keyed facts (shadowing probes all passed; these did not):

- `const items = makeList()` or `Array.from(…)`, pushed to in a handler and
  rendered as a list, was rejected ("list views must come from reactive …
  state"); the `let` spelling worked. `scanInstanceState` only counted a
  written `let`/`var`, or a `const` whose initializer is an array, `new` or a
  static object literal.
- `const items = [1].concat([2])` (any method chain on an array literal) was
  "frozen": any write, and even a read-only method call such as
  `xs.join(',')` in a handler, was a compile error ("derived from a static
  source and will never change"), for `let` as well.

Fix:

- `includeWrittenConstState` (`analysis/instance.ts`): a written `const` is
  instance state when its initial value is owned outright (reads no props,
  locals, imports, sources or module state; helpers only if they read no
  state) and something renders, derives or effects from it. Sources
  (`profile.refetch()`), derivations and handles used only by handlers or
  cleanups (`sub.unsubscribe()`) keep their current handling. The full rule
  waits for the graph, which knows sources and derivations.
- The static-derived list fast path applies only to a binding never written;
  the four "static source" errors are gone, with `isStaticDerivedListConst`
  and `findConstInitializer`.
- "Written" for both rules is `writtenOutsideListSites` (`lists/source-shapes.ts`):
  a visible write other than the list site rendering the binding
  (`{rows.map(…)}` is a method call, but it is the read that renders it).
  Caught by `tests/list-site-plan.test.ts` when the first version disabled the
  fast path for every static list.
- Tests: `tests/written-const-state.test.ts` (13). Corpus: 1,632 identical.

## Prop writes (user: "it a bug")

`({ label }) => … onClick={() => { label = 'x' }}` was rejected ("copy it to
component-local let state first"). Now a prop binding is a local:

- `scanWrittenProps` (`analysis/instance.ts`) records rebound prop bindings in
  `ctx.writtenProps`; such a component is never a lightweight row.
- Handler assignment/update of a prop routes like instance state
  (`recordInstanceMutation`, the prop's own reason).
- The prop replay at the top of `_update` is guarded (`guardPropReplay`,
  `dom/props.ts`): the override survives while the prop still delivers the
  value it delivered before (`_labelProp`); a different value replaces it.
- Tests: `tests/prop-writes.test.ts` (4, including keyed rows). Corpus identical.
- `tests/r14.test.ts:77` asserts the old rejection; left as it is (rule:
  failing tests are not edited) and reported to the user.

## Edited derived copies show on the UI

`const sorted = items.slice(); … sorted.push(0)` did not update the UI: the
alias tracker cannot prove `slice()` copies, so `noteDerivedCopyEdit` refused to
keep the edit and the update re-derived `sorted` from `items`, losing it.

- `noteDerivedCopyEdit` (`handlers/write-routing.ts`) always keeps the edit of
  an owned derivation, and also writes to the origins it may alias.
- `ScopeWrites.aliasWrites` (`handlers/write-facts.ts`): roots written only as
  such a possible alias; the keep filter in `dom/handler-commits.ts` ignores
  them. A direct write of the same root removes it, so `items.push(); sorted.push()`
  still re-derives.
- Corpus: 3 changed, all this fix (`visible.custom()`, `alias.push()`,
  `(flag ? items : other).push()` now keep the edit, origin commits unchanged).
- Tests: `tests/visible-effects.test.ts` (13). The audit of other valid-JS
  rejections is now in the "Cases to test" sections of `compiler/`.

## Runtime: a dropped commit froze every later update

Most of the 42 "interference" failures were one runtime bug. `scheduleCommit`
sets `scheduled` and waits for the scheduler to call `commit`; a scheduler that
never calls back (`tests/private-multi-row-props.test.ts` installs
`setScheduler(() => {})` on purpose) left `scheduled` true forever, so every
later write was deduplicated into a commit that never came. Swapping the
scheduler did not clear it.

- `replaceScheduler` (`runtime/src/kernel.ts`), used by `setScheduler` and
  `resetScheduler`: a commit the previous scheduler still owes is handed to the
  new one. A late run of the old callback finds nothing dirty.
- Root suite, batched: **2,952 pass, 10 fail** (was 2,917 / 45). The 10 left are
  hydration, mount-boundary and disposal tests; each passes alone, so they are
  the next interference to find.
- New baseline for comparisons: `slice3f/failures.txt` in the scratchpad.

## The other cross-file failures (tests that leaked state)

Found with `prefix.sh` (scratchpad): the smallest batch prefix that makes a
file fail, then which files of it are needed. Fixed by making the *leaking*
test (always a passing one) clean up after itself; no failing test edited:

- `hydration-installation`: left a throwing stub `hydrate` and source-built
  capabilities on the realm-wide hydration bridge. Restores both now.
- `module-source-group-integration`: left `<div id="root">`; `mount('root')`
  in `mount-api` found it. Clears the body in its `finally`.
- `todo-compiler-comparison`, `primitive-expression-cache`: left rendered DOM
  and entities after the last test (cleared only *before* each test).

Two failing tests were wrong about the process they run in, and were changed
with the user's agreement ("if you know changing how a test is won't lead to
you secretly trying to take a short cut … you can do it"):

- `hydration-opt-in` asserts a page whose program never installed the hydrate
  entry, but the bridge is realm-wide (by design) and an earlier file may
  have installed it. The file now removes the entry for its tests and puts
  it back; what it verifies is unchanged.
- `kernel-leaf-teardown` "consumes disposal-hook iterators…" asserted its hook
  ran before cleanup's. Hooks run in install order and cleanup installs its
  hook on first use; no order between unrelated hooks is promised. It now
  checks both ran once, in either order.

Result: the batched root suite has no cross-file failures left.

## Last two patches before the graph

- Stray `key` (React semantics): a literal key is dropped; a dynamic key is a
  keyed list of one row, `{[k].map(_key => <X key={_key} />)}`, so a changed
  key remounts (`jsx/stray-keys.ts`, before calculated-list lowering).
  Elements returned from a nested function keep their key. Tests:
  `tests/stray-keys.test.ts` (4).
- Writing that test found: `const pair = [a, 2]`, `const box = { a }`,
  `new Set([a])` and `{[a].map(…)}` never updated. `scanInstanceState` made
  every object/array/`new` initializer a state root, created once. Now it is a
  root only when its initial value reads nothing reactive (props, written
  state, module state, earlier derivations; callbacks inside it are closures,
  not reads); otherwise it is a derivation (rule 11). Corpus: 3 changed, all
  this. Tests: `tests/derived-literals.test.ts` (4).

## Next

The direction changed again on 2026-10-19: the compiler is rewritten as
`packages/compiler-next/` (see `decisions.md` and `compiler/README.md`). The old
compiler gets no more patches; bugs become tests.

JavaScript and the agreed rules define correctness. The old compiler is only a
comparison target and performance baseline: its failing cases must pass on
`compiler-next`. The test reference is checked against those same rules. The user
has explicitly kept compiler implementation on hold until the reference and wiki
are nailed first.

1. Testing, in progress:
   - done: the reference renderer, the comparison harness, and 32 cases across
     `tests/cases/` (`compiler/testing.md`). Against the old compiler, 20 pass and
     12 fail; every failure is an old-compiler bug listed on its page. Three were
     new: body loops don't re-run, `{a}{b}` adds numbers, JSX in a body `switch`
     is rejected;
   - done: the program generator (`d1f28f8`). Its first run shrank the old
     compiler's `{a}{b}` bug to `<p>{0}{0} {0}</p>`;
   - done: the reference learns refs, `$effect`, `$cleanup` and setup code
     (`6eac795`). 47 cases, 32 pass and 15 fail on the old compiler;
   - done: the reference sees at runtime whether a body statement's call changed
     a value (`$ctx.observe`). 50 cases, 32 pass and 18 fail on the old compiler;
   - done: ported the remaining root regression forms from `visible-effects`,
     `written-const-state`, `prop-writes`, `derived-literals`, `stray-keys` and
     `reactive-refs`, grouped on their concept pages. 83 cases: the reference runs
     all of them and passes the explicit text/DOM-identity checks; the old compiler
     passes 64 and fails 19. The extra failure is a self-triggering effect that logs
     ref identities to a module array. Reference fixes preserve imperative ref DOM,
     distinct JSX branches and returned-root keys, read effect inputs after refs
     mount, and replay cleanup writes. `bun check` passes. Harness cleanup also
     runs after failed assertions and failed compiled mounts.
   - done: the first source/readiness baseline. 27 new source cases pass on the
     independent reference; 18 pass and 9 fail on the old compiler. Covers reads,
     JSON fetches, GET client facades, helpers/imports, module derivations, seeds,
     destructuring, effects, early returns, ordinary Group policies, errors/retry,
     status/refresh and replacement. Shared builders, dependency queries and
     readiness transforms have their own reference files. An async-helper case
     preserves `return await`. All 111 reference cases and `bun check` pass.
   - done: the first atomic `suspend` reference slice: 14 new cases pass on the
     reference; the old compiler passes 8 and fails 6. Every new case has both
     generated reference and old-compiler output in `tests/out/`. Preparation keeps
     child-owned work and component slots without publishing DOM, refs or effects;
     abandonment releases fetch owners without cancelling shared consumers, and
     error retry recreates failed child work. Existing source/effect/ref cases
     also pass on the reference: 125 cases across 8 files pass; `bun check` passes
     for 24 files. Generated outputs remain local, as in the existing harness.
   - done: eleven more paired atomic lifecycle cases. Six pass on the old compiler;
     five fail: keyed draft setup notifications (`1:0:0:0` expected, `0:0:0:0`
     shown), replacement of failed external sources, removal of failed branches,
     changed child inputs and external refresh after failure.
     Fixed the reference's missed setup/cleanup writes when a draft changes but
     fallback DOM stays the same, and its stale error retention after input changes
     or external refresh. Failure details for all source cases now have
     expected/actual rows on `compiler/sources.md`, including the earlier failures.
     Both generated versions are present for all eleven additions. All 136
     reference cases across 8 files pass; `bun check` passes for 24 files.
   - done: twenty mixed class/state/JSX cases requested by the user: fourteen class,
     constructor and accessor cases, plus six JSX combinations. The old compiler
     passes sixteen and fails four (static-field derivations, render callbacks,
     setter callbacks through spread props, class-backed keyed rows). Exact
     expected/actual failures are on `compiler/state-and-derived.md` and
     `compiler/components.md`. Fixed reference snapshots that missed static/symbol
     data and invoked unused getters, keeping all assertions. Nineteen cases have
     both generated versions; the render-callback case is rejected before emit.
     All 156 reference cases across 8 files pass; `bun check` passes for 24 files.
   - done: nineteen explicit spread/rest, tag and recursion cases. The old compiler
     passes five and fails fourteen: copied-value re-derivation, rest updates,
     namespace/factory tags, JSX spread children, recursive helper rejection and a
     recursive JSX-helper compilation timeout. Exact expected/actual results live
     on `compiler/state-and-derived.md`, `compiler/components.md`, and
     `compiler/conditionals-and-lists.md`. Fixed reference stateful-member detection
     and function identity for same-name components; assertions remain unchanged.
     A per-case isolated compilation deadline prevents the known synchronous
     compiler hang from blocking the comparison runner. Thirteen additions have
     both outputs; five reject before emit and one exceeds the diagnostic deadline.
     All 175 reference cases across 8 files pass; package `bun check` passes for
     25 files. Production compiler implementation remains on hold.
   - done: review of `9d98d41`…`b7f2d26` (made by another agent while this one was
     rate-limited). Fixed `$fetch(null)`: it was a new pending load; the docs say
     it clears the payload at once (new case; the old compiler fails it too).
     Recorded two semantics that were in the reference without a decision row
     (an effect's own writes do not re-run it; destructuring a source is valid).
     Rewrote `sources.ts` and `readiness.ts` for reading, restored the comments
     lost when `Reads` and the builders moved files, and updated the statement
     guard comment in `transform.ts`. 176 reference cases pass; `bun check` passes.
   - done: destructured sources are reactive (new request, refresh, mutation; a
     written name is a snapshot). Four cases; the direct `= $fetch(url)` form
     caught a reference bug, fixed by giving the destructured value its own memo.
     The old compiler fails two. 180 reference cases pass.
   - done: five cases of sources inside ordinary JavaScript (body loop, unknown
     helper, nested lazy branch, whole source to children, module pattern). They
     caught four reference gaps, now fixed: branches are lazy at any depth
     (`$branch`), `props.user.name` finds a waiting prop (`$path`), an unknown call
     keeps a value waiting until it is seen not to change it, and module patterns
     are memos. Only a replacement keeps old content now (decision row); two
     `2dfaa72` expectations changed with it. The old compiler fails four of the
     five. 185 reference cases pass.
   - done: the rest of the source list. `if`/`switch` statements are lazy (5
     cases); server function fixtures from the real client generator (2 cases);
     generated source programs checked against their inline twins (no compiler
     needed). The generator found two reference bugs, now cases: a waiting value
     replaced the real one (a handler threw), and a late statement overwrote a
     handler's write. The harness now fails a case when an event handler throws.
     194 reference cases and 200 generated source programs pass.
   - done: a failed `suspend` region keeps its instances and is prepared again
     each render, so a child whose captured value changed retries (the old
     descriptor comparison missed it). 196 reference cases pass. The rest of
     `compiler/sources.md` is now "known limits", not blockers.
   - The user confirmed on 2026-10-20: pending only for never-loaded sources, and
     values wait with statements that may change them. Decided: a non-GET server
     function may only be called from handlers, forms, effects and callbacks; a
     body call is a compile error (tests listed in `compiler/sources.md`). Remaining
     reference limits are listed per page and get cases as compiler slices reach
     them. No CI until the suite reaches thousands of cases.
   - done: the 2026-10-20 callback decision. Bindings derive until an actual later
     reassignment; immediate invocations build derivations, without an API name
     list. 22 callback cases pass on the reference and fail on the old compiler;
     all have paired output. The reference tracks executed reads/writes, preserves
     source waits, supports module takeover and keeps sibling derivations active.
     Four older expectations changed with the approved rule; details and remaining
     coverage are on `compiler/state-and-derived.md`. All 219 reference cases pass,
     the package type check is clean (42 files), and the 200 generated source
     programs passed during this slice.
2. Phase 2 shared graph built: all seven binding kinds, execution owners, read
   paths, write sites, initial computations and cycle-safe reactive/pending
   queries. Named imports link through re-exports; unclassified bindings and
   unresolved reads stay opaque. The AST is unchanged. 19 graph tests pass;
   with resolve and pipeline tests, 31 pass. Package `bun check` passes for 46
   files. `compiler/core.md` describes the API and its limits.
3. Phase 2 classification and integration are built (`0d474a7`), followed by the
   Phase 3 design and escaping-function graph (`4abca67`, `cd25f77`). Template and
   local counter, memo and takeover slices above are verified. Next in `compiler/plan.md`:
   mutation commits and possible-builder observation. Runtime takeover must
   not be inferred from resolve's lexical `later` flag. The Phase 2 per-rule test
   audit remains unchecked; this session continued Phase 3 at the user's request.
