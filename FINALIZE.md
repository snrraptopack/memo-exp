# Finalize: what is left before Auwla goes public

The one list of open work. Cleaned up 2026-11-28: every open item says what is wrong, what to build
and who it waits on. Finished work is a one-line log at the end, with its commits. Background for an
item is in its wiki page (`wiki/compiler/`, `wiki2/`), not here.

- **Build:** an agent can do it now. Ticked only with a test and a commit, named on the line.
- **Yours:** waits on your decision or your machine. My recommendation is on the line.
- **DRAFT:** an API not yet proven. Before it is built it is written out in a real screen beside the
  simplest thing that already works; if what exists reads better, it is dropped.

**Gate 1, people can try it:** the packed full-stack starter, installed outside this repository,
renders on the server, submits a form and shows a live read, built and in development.
**Gate 2, production:** parts 3 and 4.

---

# Part 1. Next to build

- [x] **N1. A page whose render throws answers 500 in `resolve` mode** (was D8). **Done `7f1dddeb`:** 500 with the document (empty outlet), so the browser still renders the page; checked in Edge. Today the head is
  sent after route preparation, before the render, so a crash leaves an empty page with status 200,
  which a crawler indexes. In `resolve` mode (the default) the page waits for all its data anyway:
  send nothing until the render ends, and on a throw answer 500 through `serve({ onError })` or the
  plain 500, as `delivery: 'buffer'` already does. `stream` and `shell` keep sending early; there a
  crash after the first byte keeps 200 and the browser renders the page (as React streaming does).
  Start at `renderPage` in `packages/server/src/application-handler.ts`. Tests: a throw in `resolve`
  answers 500 and calls `onError`; a normal page's HTML is unchanged; `stream` is unchanged.
- [x] **N2. Type the data passed to `error()`** (was D5). **Done `701ebfa4`:** `form.errors[i].data`
  and `.status`, typed from the function, in the browser and without JavaScript. `error({ message, invalidFields: ['email'] },
  { status: 409 })` already fails the call and lands in `form.errors`, but in the browser its extra
  fields are untyped. The generated client should type each error with the bodies the function can
  pass to `error()`, so `form.errors[0].data.invalidFields` checks. No new API. (Returning
  `{ ok: false }` was the old proposal; it answers 200 and `form.errors` never sees it.)
- [x] **N3. `miniflare` as a dev dependency.** Two compiler tests import it (`project/cli.test.ts`,
  `server/websocket.app.test.ts`) and no `package.json` declares it. **Done `7593cd3a`.**
- [x] **N4. Say which TypeScript each editor feature needs** (was D25). **Done `36bf9b52`:** limits page table, plugin README, mixed-project test on 7 beta. `.tsx` and `.auwla` are both
  supported. `@auwla/language-service` is a TypeScript editor plugin that underlines Auwla's compile
  errors in `.tsx` files as you type; it uses TypeScript 6's plugin API, and TypeScript 7 has none.
  `.auwla` checking needs TypeScript 7.1. So a `.tsx`-only project on TypeScript
  5.7â€“6 gets the plugin, and a project with `.auwla` files gets `.auwla` checking but not the plugin's
  `.tsx` underlines (the build and Vite's overlay still report them). Keep the plugin; port it when
  TypeScript 7 has a plugin API. Build: put this on the limits page and in the plugin's README, and
  test both setups (a `.tsx` project on TypeScript 6 with the plugin and a mixed project on 7.1).
- [x] **N5. Accessibility of what the framework generates** (was P16, P21). The author's markup and
  behaviour stay theirs: the framework doesn't decide where focus goes or how a field shows an error.
  Ours:
  - [x] client navigation announces the new page's title, focus staying on the followed link
    (`31871344`, checked in Edge);
  - [x] `route-to` links get `aria-current="page"` on the current page (already built: the compiler's
    `currentPage`), and links to a page being loaded get `aria-busy` (already built: `waiting.ts`);
  - [x] the docs' form example renders `form.errors` with `aria-invalid` (`docs-next/data.md`, with N2);
  - [x] a `Group`'s pending UI is the author's own component, with no element of ours around it, so
    it stays theirs: the docs' examples use `role="status"`, and say why;
  - [x] checked, nothing to change: the native-form fallback adds only `type="hidden"` inputs; the
    default "Not Found" and "Internal Server Error" answers are plain text; the dev overlay is Vite's
    own component, given our message.
- [x] **N6. Ids unique to the component instance: `$id()`** (was P22, `f23f73e3`). `const id = $id();` in a
  component's body gives each use of the component its own id, the same on the server and in the
  browser (`features/ids/instance-id.ts`, `runtime/src/instance-id.ts`; wiki: components.md,
  "Instance ids"). Opt-in, by the user's decision (2026-11-29): an automatic rewrite of referenced
  ids was built first and reverted, since it silently broke code and CSS selecting the id by name.
  Found and fixed on the way: instance ids came from one counter for the whole process, so the
  server gave a component a different id on every request and the browser another; each owner now
  numbers its own children per runtime (`childId`, `runtime/src/components.ts`).
- [x] **N7. Every compile error and warning explains itself to a person** (was P23). A code alone
  (`AW-S003`) tells nobody anything. Each message says, in plain words:
  - **what** is wrong, naming the author's own code ("`count` is written inside `total`, which is a
    derived value"), not the compiler's internals;
  - **where**: file, line and column, with the line quoted and the spot marked;
  - **why** it isn't allowed, in one sentence;
  - **how to fix it**, with a short before and after when the fix is code.
  The code stays as a short tag at the end, linking to a docs entry with a longer example, so the
  message can be searched. Go through every error and warning the compiler and `.auwla` raise (some
  have codes, most don't), rewrite each to this shape, and test each message's text. Development
  warnings in the browser follow the same shape.
  Done 2026-12-02: one `Explanation` shape for the compiler, `.auwla`, packaging, setup, browser and
  server warnings; the reference is `docs-next/reference/errors.md`, one heading per code
  (`wiki/compiler/core.md`, "Messages").
- [x] **N8. Request-owned classes, functions and anonymous defaults.** Built 2026-12-04, uncommitted.
  In a server build only a top-level variable could move into a render's record. So
  `class Api { static cache = new Map() }`, with `Api.cache.set(…)` during a render, carried one
  user's entries into the next user's page. So did state kept on a function's properties. A default
  with no binding of its own (`export default { … }`, `export default class { … }`, `export default
  function () {}`) was never owned at all, even through a namespace.

  Each now gets a per-render copy:
  - An owned class becomes `record.Api = class Api { … }`.
  - An owned function is assigned first, keeping hoisting.
  - An owned anonymous default is captured in a server build and held under its captured name. A
    function stays hoisted, exported live and named `default`.

  The scope walker also learned that a class declaration's body names the class itself.
  Review added coverage for that name during static initialization, static fields that take a
  value from another binding, function properties written through an alias, and namespace
  calls and literal keys. A named array callback receives the receiver only if its signature
  or its use of `arguments` allows access to it.
  Two-render fixtures for each shape are in `request-dom.test.ts` (`wiki/compiler/server.md`,
  "Request isolation").

### Native apps: what a canvas and an `<svg>` still lack

On `prototype/universal-elements`. How both work, and what Lynx gets wrong, is in
`wiki7/html-elements.md`, "Canvas". The ways below are proposals: none has been tried yet. In the
order I would take them.

- [ ] **U1. An `<image>` in an app's own `<svg>` on the desktop is drawn in the wrong size and place.**
  Lynx scales it twice when its size is not the file's, and ignores `x` and `y`. A canvas already
  avoids that, since it knows the file's size. Ask the desktop's host for the size
  (`apis/pictures/`), and write the file's own size with a transform (`elements/svg/drawing.ts`).
- [ ] **U2. `toDataURL('image/jpeg')` gives a PNG on the desktop.** It has to answer at once, and the
  host cannot. Write a small JPEG encoder beside `png.ts`. Check its time on a large canvas, as
  Lynx only interprets it. `toBlob()` gives a JPEG already.
- [ ] **U3. Words on a desktop canvas: Arabic does not join, pairs are not set closer, `.otf` fonts are
  passed over.** Letters stand one after the other (`elements/canvas/words.ts`). Needed: right to
  left order, the font's own joining and pair rules (`GSUB`, `GPOS`), and `CFF` outlines. First try
  HarfBuzz in the host, which may do all but the order; weigh its size against reading the tables
  in `apis/letters/font-file.js`.
- [ ] **U4. Emoji have one colour on a desktop canvas.** Windows' emoji font keeps each as layers with
  colours (`COLR`, `CPAL`). Read them and paint a shape for each layer. macOS keeps pictures instead.
- [ ] **U5. `filter` on a canvas.** The desktop's Lynx has blur and colour filters, used for shadows
  already, and `raster.ts` needs the same for reading pixels. Android's own canvas can blur and
  change colours; the rest works on the pixels there.
- [ ] **U6. `drawImage()` of an `<svg>`.** On the desktop its text can go into the drawing. Android needs
  a picture of it first. It throws a clear error until then.
- [ ] **U7. `drawImage()` of a `<video>`.** Find out first whether each player can give its current frame.
  It throws a clear error until then.

Not in our hands alone:

- [ ] **U8. A mask whose own shapes have a mask does nothing**, in an app's own `<svg>` on the desktop.
  No way of writing it worked. It needs a fix in Lynx: report it there with a small example. The way
  round is to draw it on a canvas. Rare.
- [ ] **U9. WebGL.** The desktop's Lynx takes no element of ours (Lynxtron 0.0.34), so there is nothing
  to draw on. Android could have one. Wait until the desktop can too, or an app needs it.

---

# Part 2. Yours

### Decisions (my recommendation in bold)
- [ ] **D6. Carry `Date`, `Map`, `Set`, `BigInt` and `URL` as themselves** through server functions.
  Today a result is JSON: the types say `string` for a `Date`, and in development a `Map` or `Set`
  fails with a message. **Later, after gate 1;** it must not slow plain JSON or break live patches.
- [ ] **D14. Refetch when a tab regains focus.** **No:** live reads push changes, and reconnecting on
  wake is built (L3).
- [ ] **D15. What gate 1 promises for live data.** **One server process, nothing to configure,**
  said on the limits page. Two replicas, PM2 cluster mode or autoscaling are several processes.
- [ ] **D18. Which hosts.** **Gate 1:** static hosting; Node and Bun on one process; Cloudflare
  Workers with live data as a preview until L6. The command line gets `--runtime node`. **Gate 2:** a
  `vercel` target (P7).
- [ ] **D19. Two-way binding, `bind=`.** DRAFT spec in `wiki2/spec/`. **Write the screens first.**
- [ ] **D21. `{a}` as shorthand for `a={a}`.** **No for now;** `a=a` is short.
- [ ] **D23. State made from a prop follows the prop.** `const [count, setCount] = state(props.start)`:
  when the parent changes `start`, the count resets to it, like any derived value (React would keep
  the old count). **Keep it, and document `$snapshot(props.start)` for using only the first value.**
- [ ] **D27â€“D30. Compiler behaviours that already work this way,** listed in `open-issues.md`: code run
  at build time to find static pages; uncompiled code editing data outside a call the compiler sees
  (`rows = rows` is the fix); an iframe reloading when the browser takes over server HTML; three
  reference differences. **Accept and document each.**
- [ ] **D33â€“D34. Bytes.** The router split cost 0.4 KB; sending no code for static components would
  save about 2.2 of Triaxis's 61 KB, since most bytes are the shared runtime. **Decide after P9.**
- [ ] **D35. Release:** license (**MIT**), the `@auwla` npm scope, and publishing from a clean
  repository without Triaxis and its history. The workspace can prepare versioned tarballs with
  [`release:pack`](CONTRIBUTING.md#prepare-npm-packages).
- [ ] **D36. What we promise.** **`0.x` until gate 2,** a changelog per release, breaking changes in
  minor versions with a note; Node 24.11+, Bun 1.4.3+, Vite 8, the last two versions of each browser.
- [ ] **D37. CI on every push:** build, types and package tests on Linux, macOS and Windows; slow suites
  nightly. Needs your GitHub sign-in.
- [ ] **D38. Text that converts an object whose hook the source never names.** Reactivity assumes
  conversions use built-in methods in two ways (`core/resolve/conversions.ts`, `mayRunCode`):
  - When no module names `toString`, `valueOf` or `Symbol.toPrimitive`, a text or attribute site
    treats every value as converting without the program's code.
  - Literal data, functions, markup and host values are always trusted to convert with built-in
    methods.

  A proxy's `get` trap or a hook installed under a name built at run time slips past the first
  assumption. Replacing `Array.prototype.toString` through an alias slips past both. If such a hook
  reads state, the text does not update when the state changes. Request isolation trusts neither
  (`runsNoCode`, 2026-12-04). Proving every shown value instead costs about 1.2 KB gzipped per app
  (Triaxis, Conduit and Common Ground, 488 files) and a computation per text site showing a prop.
  **Keep both assumptions and document them:** such hooks are rare in UI code, and a miss shows
  stale text, not wrong data elsewhere.
- [ ] **D39. A class declaration naming itself, in yuku.** Inside `class Store { static self() {
  return Store; } }` the name is the class's own fixed binding. yuku resolves it to the module's
  binding instead; it gives a class expression its inner binding, but not a declaration. The
  difference is observable in JavaScript when the module's `Store` is reassigned. TypeScript
  diagnoses that reassignment. Auwla's shared-state emission preserves the inner name, including
  during static setup before the outer binding initializes. The underlying binding resolution
  remains a yuku issue (found 2026-12-04).

### Your machine or your hands
- [ ] **G1.1** pnpm installs, and Linux and macOS (through CI, D37). Windows with npm and Bun works.
- [ ] **G1.2** The packed gate test on Linux and macOS (`packed.yml`, once you allow a push).
- [ ] **G1.4** Try the editor extension's release file in VS Code itself, in a project outside the repo.
- [ ] **G1.15** The browser tests once in Firefox and WebKit: allow the browser installs.
- [ ] **G1.16** Your VM benchmark matching `d6e678b`. No speed claim without it.
- [ ] **G1.18** Commit `docs-next`, then deploy it as the site; every sample compiles in a test.
- [ ] **Repository settings:** Discussions and private vulnerability reporting, and a contact in the
  code of conduct (`[INSERT CONTACT METHOD]`).
- [ ] **P28** Two old reports: scroll restoration (which browser, how you went back) and the
  `$routed` repro's source. Closed if they don't come back.

---

# Part 3. Gate 2: production

### Hosts
- [ ] **P7** `vercel-bun` and `vercel-node` build the CDN assets and Function. The docs site verified
  the Bun cloud build and SSR. Local artifact tests cover `waitUntil`, live stream rotation, and
  native socket upgrades. A live app deployed on each target still needs testing, including a read
  and mutation on different instances with a real bus.
- [ ] **P29** WebSocket rooms on several processes. On Bun and Node a room lives in one process. Say
  which hosts share rooms, test a balancer that routes by URL, and change the docs' chat example so
  what must not be lost is saved and shown with a live read. With L7, rooms can go through the bus.

### Size and speed
- [ ] **P8** Incremental builds. A hot update still compiles the whole program: `2f6abfa0` made it
  faster (Common Ground's warm compile 351 â†’ 278 ms) but not incremental. Recompile only the changed
  module and what depends on it, with output identical to a full build.
  First step 2026-12-04 (uncommitted, for review): a speed pass on what every compile does.
  `findAll` walks `CHILD_KEYS` instead of building a `walk` dispatch each call (`syntax.test.ts`
  pins same nodes, same order, no depth limit); `clone`/`fillCopy` copy without per-field calls.
  Profiling found nodes asked of the wrong file (`toolchain.md`, "A node is asked of the file that
  holds it"): each such ask walked the whole asking file and found nothing. Fixed at every site.
  Asked of the right file, `mayFlowIntoValue` dropped reads that code had already received below
  an operator (an assignment, a method's receiver, a getter, a conversion, a tag, a spread, `in`,
  `instanceof`); review rounds found them one at a time. The rule is now reversed: a read flows
  unless every step is proven to pass or drop it without running code (`handlers.md`), with a
  two-render fixture per finding. A conversion drops only a proven primitive. A property read
  passes the value up only for a sealed literal (`core/resolve/sealed.ts`): private, never written,
  and only ever read by its own keys. So `settings.limit < 3` leaves a private `settings` one copy
  per process, and an exported `limits` in `limits.title < 3` still counts. Ownership also gained
  the write kinds the committed compiler missed: program methods using `this`, callbacks given the
  receiver, and later assignments. It no longer owns a package's import or a function nothing
  writes, since a render has no copy of either to make.

  App outputs match the committed compiler except five server modules, which lose a record that
  isolated nothing. Three are in Triaxis (`analysis.ts`, `crypto.ts`, `SignalCardPreview`) and two
  in Conduit (its functions module and `Article.tsx`). Each record repeated `z.object(…)` or a
  server-function definition per render. Triaxis update ~3.1 s vs 3.7 s, build ~5.3 vs 6.1 s on
  this machine (noisy; the VM's timing decides). Recompiling only what changed is not started.
- [x] **A1** Architecture defect: a failed `suspend` region resends unchanged requests whenever
  anything it reads changes. The reference (`tests/reference/runtime.ts`, `renderSuspended`)
  prepares the region again with its instances: a source whose request did not change keeps its
  failure, so only a changed request (new props, a changed captured value it reads) starts a new
  attempt. Compiled: `fail` (`runtime/src/prepared-region.ts`) disposes the region's content and
  sources, and `createSuspendedSourceValue` (`data/src/source-presentation.ts`) calls `restart()`
  when any of the compiler's inputs (`flow-plan.ts`, `suspensionInputs`: every value the region
  reads, displayed ones too) changes. The new attempt makes every source again and sends every
  request. Repro: `Detail` shows `{current()}:{data.name}` for `$fetch('/destination')`, the
  fetch answers 500, a click changes what `current()` returns: compiled sends a second request
  and shows "loading", the reference stays failed. A clock shown in a failed region would refetch
  every tick.
  Done 2026-12-04 (uncommitted, for review), in the runtime as `sources.md` already specified
  ("Failure belongs to the attempted inputs"): a draft that failed on a request is kept prepared
  off-screen (`prepared-region.ts`, `keepsDraft`), so its retained sources keep an unchanged
  request's failure and a changed or refreshed one ends it; a crash still releases the draft, and
  retry releases a kept one. No new source identity was needed: the kept instances' own
  `retainSourceValue` already compares request inputs. The compiler's inputs are unchanged.
  Also fixed: a transport rejection showed the platform's words (`Failed to fetch`, the harness's
  `offline`) where the reference shows `Network request failed`; now one message on every platform,
  cause kept (`data/src/errors.ts`, `networkError`). Cases, unit tests, `sources.md` and
  `docs-next/reference/data.md` updated; each new test fails on the old code except the retry guard.
- [ ] **P9** Measure what each route loads, then cut what every page shares (48 KB on Triaxis on
  2026-11-20: runtime 21, router 14, data 12.7; live client +0.76 since). Decides D33 and D34.
  Measured 2026-12-03 by the build report (P11): Triaxis's first page 65.7 kB gzipped (211 kB
  minified), runtime 35%, data 30%, router 24%, app 10%; routes add 15–51 kB. Done 2026-12-03: a
  module of several route pages is printed once per page (`route-modules.ts`): `/desk` 116.2 →
  85.2 kB, `/pricing` 113.2 → 84.2, `/sign-in` 113.2 → 89.5. Review fixes: a function several
  pages use is one object, in the module's shared copy, and a module that does something as it
  loads still loads first (`routes.md`, "Route modules"). Done 2026-12-03: the live transport
  loads only with pages that read a live source. `@auwla/data` ships a file per module, and an
  import from `#server-functions` is printed as imports from the facades it names
  (`link/specifiers.ts`). First page 66.1 → 60.6 kB; public routes −6 kB each (`/sign-in` 89.5 →
  83.6); live routes +0.5–1.2 kB gzipped for the same minified bytes in more files. Done
  2026-12-03: a route region with no props that change is one runtime `routeSlot` call
  (`core/emit/sites.ts`, `isRouteSlot`). First page 60.6 → 59.9 kB. `bench/navigation` gained a
  scenario for it ("without props"), checked locally; timing it is the VM's.
- [x] **P10** Statements whose inputs never change still get update code; emit none for them.
  `css-tree` loads with `.auwla` style support even for a file without styles; load it only when one
  has them. Done 2026-12-02: a declaration proven to reach no read that changes runs once, with no
  computation or replay (`features/derived/fixed.ts`; `const [a, setA] = pair(1)` 2705 → 2343
  chars); CSS Tree loads with the first file that has a `<style>` (`jsx-plus/src/styles/load.ts`,
  85 ms in Bun and 250 ms in Node saved otherwise).
- [x] **P11** A build report of what each route and component ships, and a budget that fails the build
  when it grows. Done 2026-12-03: `project/report.ts`, printed and written to
  `.auwla/build-report.json` by Vite and the command line; `budget` / `--budget-*` fail with AW-P007.
- [ ] **P19** Emit less code per component. The report shows app code at 1.7× (Triaxis) to 4.4×
  (Conduit) what was written, minified. Of the emitted code: source readiness 23–27%, stored-markup
  programs 14–17%, per-site computations and slots 17–18%, component setup 7–9%. Done: programs
  of one shape share a factory (minified −2%, gzipped flat); preparation reads are named by a
  number per module, not their place in the source (Triaxis emitted −1% gzipped); a conditional's
  value branch is one runtime function, not a copy per site (−1.5% gzipped). Measured and
  left: outside packages setting the unknown-code flag cost Conduit 0.2% gzipped (its readiness is
  real); a source-flow component's sites that read nothing changing are 20 of Triaxis's 226. A
  component whose setup runs nothing is only its clone, with no entity, batch or frame, even in a
  module that loads data (`core/emit/dom.ts`, `inert`; Triaxis −540 B shipped, −89 B gzipped in
  its two chunks; 2026-12-04). Measured and left: one runtime call for the setup preamble saves
  66 B minified but 2 B gzipped per component. Measured and left (2026-12-04): per-site helpers
  (`site(node, write, () => value, name)` with `.update()`, for attribute, property and text
  sites): Triaxis +286 B minified, +176 B gzipped (minified inline code is already as short, and
  each chunk imports the helpers); Conduit unchanged (its sites are value slots); Common Ground
  −445 B gzipped (−0.6%). Not worth a closure and an object per site per instance, so not timed.

### Proof
- [ ] **P12** 24 hours of a real app on a built server under load: memory flat, no timers or
  subscriptions left, 1,000 live tabs, a deploy in the middle.
- [ ] **P13** Fault tests: the database goes away, slow responses, a killed process, half-open sockets,
  two tabs, sleep and wake, Back and Forward during all of it.
- [ ] **P14** A testing package for app authors: render a component or visit a route, with server
  functions answered in the test. Only an internal `runtime/testing` exists.
- [ ] **P15** An outside security review, and a hostile-input run over server function arguments,
  forms, the live session and WebSockets.
- [ ] **P17** Three apps by other people in production for a month, with their bugs fixed.
- [ ] **P18** A deeper review of `runtime/mutation.ts`, `runtime/kernel.ts` and the dense server-page
  files.

### Tooling and language
- [ ] **P24** Devtools rewrite, with the runtime's trace calls back in development output
  (`cli.test.ts` skips that test).
- [ ] **P25** A formatter for `.auwla`, and the editor items P3-EDITING, P2-HARDEN and P4-FLOW
  (`wiki2/status.md`).
- [ ] **P26** JSX+: P5-EVENT and P6-BIND (after D19); streaming and live server functions written in
  `.auwla`; the DX-34 compiler changes reconciled with `compiler-rewrite`; the type mapper restarted
  when JSX+ changes. P4-MODULES and P7-APP look done (Triaxis has 56 `.auwla` files with server
  functions and SSR): check and close them.
- [ ] **P27** An interactive server page ships only its live parts (`wiki/compiler/server.md`, option
  (b)); decided with D34.

---

# Part 4. Live data on several processes

Live updates are a signal in one process's memory. With two processes behind a load balancer, a
change on one never reaches a tab connected to the other, and the shared session's control requests
answer 409 on the wrong process. The plan, nothing external first:

- [x] **L5. Your own change always shows** (`155ff394`), when the tab's stream is on another instance: the bus
  carries the mutation's stamp, the receiving instance's stamps say which other instances' changes
  a read includes (`covers`), and the page confirms against them (at most 3 s if a message is lost).
- [x] **L8. Any instance can answer a live read** (`155ff394`). A session control reaching an instance without the
  session answers 409 `x-aw-session: unknown`, apart from "out of order"; the browser then moves its
  reads to streams of their own, once. Open: the six-connection limit on HTTP/1 with many direct
  streams.
- [x] **L7. Other people's changes at once: a bus** (`155ff394`). `serve({ define, bus })`, any `{ publish,
  subscribe }`; `redisBus` and `postgresBus` with the app's own client (no new dependency),
  `memoryBus` for tests. Messages split under 7,500 bytes. Tested with two instances in one process
  and the real client behind an alternating balancer. Real Postgres (Neon), 2026-12-02:
  `postgresBus` between two local processes and on deployed Vercel (sync board: 30 readers over 13
  instances, every save reached every reader); `pgBus` (node-postgres API, added after) through
  Neon's `Pool`/`Client`, two instances. A failed subscribe is now retried. **Not yet tried with a
  real Redis server**, nor deployed Cloudflare.
- [ ] **L9. End a stream before the host does.** Vercel's adapter closes Auwla live streams five
  seconds before the invocation deadline. Both client transports reconnect at once after the
  planned close. Verified locally. Verify the deadline and reconnect on a deployed Function.
- [x] **L6. Cloudflare** (`155ff394`): every live request goes to one Durable Object (`AuwlaLiveHost`), and the bus
  is Durable Object RPC, automatic in the generated Worker; tested in workerd with the built Worker as
  two workers, so the change and the reader are in different isolates.
- [ ] **L10. Tests:** two processes behind a random balancer, one killed every few seconds; a host
  that cuts streams at 10 s.
- [x] **L11. Docs:** one table of hosts: what works live on each, and what to set.
  `docs-next/server-instances.md` (uncommitted, as all of `docs-next/`): the hosts table with what's
  tested, each bus, direct-not-pooled Postgres, rooms, limits; `deploying.md` points to it.

---

# Part 5. Ideas, not yet accepted

Each needs a real screen before it is built (DRAFT). Ticking one means "write it out", not "build it".

**Worth doing**
- [ ] **I1** Prepare a page when its link is hovered or focused; `data-prefetch="none"` turns it off.
- [ ] **I2** Rate limiting as middleware, keyed by account for sign-in. Needs a shared store for several
  processes.
- [ ] **I3** A signed session cookie with several secrets for rotation, in `utils`.
- [ ] **I4** Environment variables checked by a schema at startup, failing with their names.
- [ ] **I5** A form that must not run twice (payments): the same submission gets the first answer.
- [x] **I6** Deploy skew: a call to a server function that no longer exists reloads the page once.
  Done 2026-12-03: the router answers an unmatched `/_fn/` path with a marked 404 (it rendered the
  app's page before), the live session marks its refusal, and the browser reloads once per 30 s
  (`wiki/compiler/server.md`, "A page older than the server").
- [ ] **I7** Whole-site static output from the routes, with a 404 file. The docs site needs it.
- [ ] **I8** Form field helpers (name, `aria-invalid`, posted value, errors while typing). Weigh sending a
  schema to the browser. After D19.
- [ ] **I9** Server results cached between requests, dropped by key, under the live sharing rule.
- [ ] **I10** One call for many rows (batching). After gate 2.
- [ ] **I11** View transitions on navigation, nothing shipped when off.
- [ ] **I12** In `stream` mode, crawlers get finished HTML (`resolve`, the default, already does).

**Later**
- [ ] **I15** A value for everything below a component (theme, tabs, menus), for component libraries.
- [x] **I16** Leaving animations: a removed row stays until its animation ends. Built 2026-12-02.
  Use `leave="class"` or `leave={fn}` on the element a
  branch, row or value slot removes (`runtime/src/leave.ts`; `wiki/compiler/conditionals-and-lists.md`,
  "Leaving"). Not built: a branch coming back doesn't turn the leaving element round.
- [ ] **I17** Hide and keep: a tab's markup and state stay while another shows.
- [ ] **I18** Streamed parts shown in order or together.
- [ ] **I19** Long lists that render only what is in view.
- [ ] **I20** A click before the code has loaded waits for it instead of being lost. Costs bytes on every
  page: measure.
- [ ] **I21** Third-party scripts that wait for idle, view or first interaction.
- [ ] **I22** Accessible unstyled parts (dialog, menu, combobox). After I15.
- [ ] **I23** From `dx.md`: hotkeys, gestures, observers, custom events, conditional classes; from
  `dxcss.md`: property shorthands; from DX-30: backend `.auwla` files.

**Not for us:** `$signal`/`$memo`/`#if`/`<script>` sections (rule 1, plain JavaScript); resuming instead
of taking over HTML; `'use server'` inside components (`server/` keeps the boundary visible); portals
(`<dialog>` and `popover` do it natively); Nitro (`app.fetch` is standard); naming the queries a
mutation refreshes (`live` and `updates` already do it); web components (never part of the plan; `<slot>`
is ours, 2026-11-11).

---

# Part 6. Clean up, last

- [ ] **X1** Delete `framework-gaps-plan.md`, `package-audit.md`, `head-and-navigation-plan.md`,
  `static-parts-plan.md`.
- [ ] **X2** Delete `dx.md` and `dxcss.md` after moving what wiki2 links to.
- [ ] **X3** Delete the old `docs/`; `docs-next/` becomes `docs/`.
- [ ] **X4** Archive `wiki/status.md` and keep one page of current state.
- [ ] **X5** Close `open-issues.md` once D27â€“D30 are decided.
- [ ] **X6** Package READMEs and descriptions that still describe the prototype.
- [ ] **X7** Old-compiler wording in comments, tests and file names (`next-plugin.test.ts`, â€¦).
- [ ] **X8** One-off bench reports, test output folders, and examples nobody maintains.
- [ ] **X9** `AGENTS.md` and `rules.md` for people outside: keep the engineering rules, drop the machine
  and account notes.
- [ ] **X10** This file, when every box is ticked.

---

# Done

**Security and server:** D1 refuse changes from other websites `499f699b` Â· D2 no shared caching of a
user's pages `04aaa295` Â· D3 body limits `bef4dc16` Â· D4 safe cookies `0dd34ebb` Â· D9 address and
proxy `5fd2762a` Â· G1.8 security page and CSP `90b4932d` Â· G1.22 live reads end with the session
`bd080494` Â· G1.23 `reloadData()` after switching accounts `4b60d0ae` Â· P1 clean stop on SIGTERM
`8f7eb653` `853e8df9` Â· P2 static files `77b1cea8` Â· P3 time and size limits `05767337` Â· P4 `after()`
`3b74fec4` Â· P5 request id and `onTrace` `2da05f3c` Â· P6 serving below a base path `b4bdec11`.

**Data and live:** D6 gate 1, honest types and dev errors `60df8483` `eaef202d` Â· D7 page status,
`error()` from `$routed` `dffcc7b5` and `route-status` `347f71e6` Â· D10 live reads recover `8b03294b` Â·
D11 why a live read failed `f65a8204` Â· D12 a check refreshing related keys `60e09ffd` Â· D13 shared
reads after a change `17ba16ef` `16e13f6d` `a2ad8d8a` Â· D16 client heartbeat, jitter, `retry` `5629fe58`
Â· L1â€“L4 `8b03294b` `bdbeffd0` `5629fe58` `8ad9544b` Â· G1.24 WebSockets keep reconnecting `d54a8522`.

**Language and compiler:** D22 `const` in `for`/`if` bodies `56e8b69a`, its fast path `af5e90de` Â· D24
failed server renders shown in development `40e4050b`, browser globals warned at build `0f763d85`,
server-page fixes `93e85802` `9f5ed830` Â· D31 closed: `html` binding, `fail()`, GET object params,
nested middleware and `$define` exist as `innerHTML`, `error()`, an `input` schema, `_middleware.ts`
and `createDefine` Â· D32 settled: each request gets its own copy of module state.

**Gate 1:** G1.1 Windows with npm and Bun `05ad391a` `84836113` `a9aa7003` `02ceb399` Â· G1.2 packed gate
test on Windows `74683d2c` `b1c5a355` `0fb4cfd4` Â· G1.3 `npm create auwla` `cc01ba15` Â· G1.4 editor
extension in tests `75287d2f` Â· G1.5 `.auwla` checking from the command line `b199a74a` Â· G1.6 the rename
`9a191068` Â· G1.11 a missing chunk after a deploy reloads `de9d99d7` Â· G1.12 dev overlays and messages Â·
G1.14 the examples type-check `a94f73f4` `739e4062` `67d98c24` Â· G1.17 and G1.26 limits page Â· G1.19
README `4a69a86f` Â· G1.20 `llms.txt` Â· G1.21 contributing, code of conduct, issue templates `65b8b550` Â·
G1.25 dates and languages `df741a33` Â· G1.27 docs for jobs, health checks, assets, hot updates
`e1d43d84`.

**Dropped:** G1.9 `SECURITY.md` (your call) Â· P30 web components (never planned) Â· "Rule A for
deferred statements" (no source says what it was) Â· D20 events and class shorthand stays with DX-53, on
hold by you.
