# Status

Branch `devtools`, from `main` at `86b43223` (the merge of `architecture/write-barriers`).

## Done

- The approved design (`design.md`) and the plan (`plan.md`).
- Slice 1: on, hover, select, inspect (`plan.md`). Devtools tests 6, runtime 274, refs cases 22,
  `bun check` clean outside the examples.
- Slice 2: development browser startup, shared by the CLI and the Bun plugin. In Edge, the demo
  opens one inspector with `Alt A` and identifies `./src/App.auwla#App` on selection. The fullstack
  example opens it without an explicit import. The demo's production build omits the inspector,
  as does the Bun plugin's browser build with `hot` off. Devtools tests 7, application tests 22.
- The panel follows the page: it reads the selection again after each page update and drops a
  part the page removed. Devtools tests 8, runtime 274. Two type errors in the refs cases (index
  access under `noUncheckedIndexedAccess`) fixed.

- Slice 3: each component's line in the panel, and "Open in editor". Devtools tests 9, runtime
  274, hot unit tests 7, Vite adapter and HMR browser tests 16.

- Slice 4: what a selected part reads and listens to, from the compiler's development notes.
  Devtools tests 10 (one over a real compiled app: the app built with `hot` and the devtools,
  sharing one runtime), hot unit tests 8, runtime 274, cases 1,015, Vite adapter, HMR and editor
  tests 19.
- Slice 4 follow-up: stored markup and forms rendered through source presentation show notes on
  their own elements. The compiled Notes demo in Edge showed the input, Add button, note row and
  counter entries. The browser check ran offline with stubbed server functions.
- The panel names state, not code: "What this part reads" lists each name a part reads, with
  where it shows and what the page shows there now; "What it listens to" names the element and
  what it runs. Markup and scoping attributes no longer appear as reads. Checked against the
  real demo's dev build, counter included.

- Slice 5: recording a turn (`plan.md`). Over the compiled Notes demo, clicking Increment while
  recording lists `click on <button> "Increment 10"`, `runs () => count++`, `count (Notes)`
  changed, `Notes` ran again, and both places that show `count` with before and after; a double
  click on a note lists `notes` and the removed row. Devtools tests 12, hot unit tests 13,
  runtime 274, data 219, compiler 2,415 (one fails here without a network, as before).
- Recording fixes (the user's first try, 2026-12-06): the devtools' own state (`frame`,
  `hovered`, `stopRecording`) was recorded as the page's, which made a second turn of its own and
  counted twice. A component's writes and renders now belong to the application it was mounted in
  (`applicationOf` in `runtime/src/hot.ts`), not the active one, which a page-wide listener runs
  outside of. The Add button, which the runtime builds again at each update, was listed as
  removed and added on every turn: sites are now compared by node and what they write. The test
  builds the devtools with `hot`, as the dev server does, so it shows both.
- The user's second try (2026-12-06): the panel is opened and closed from the toolbar (Panel) or
  `P`, and can be dragged by its tabs bar anywhere on the page (a double click puts it back along
  the right side). Listeners are shown by event name only (`<button> "Increment 10"` · `click`),
  in Inspect and in turns, not the code a handler runs, which can be long. A turn no event started
  reads "The page updated on its own", with a line saying it was a server reply, a timer or a
  promise. Checked in headless Chrome against the demo's dev server: one turn per click, no
  devtools state in it, the panel dragged and reopened with `P`. Devtools tests 13.
- The devtools use Auwla's own way everywhere (the user, 2026-12-06: "don't hack"): their
  page-wide listeners, the recorder, the lit-up timer and the panel's drag are `$effect`s
  following state, not hand-kept listeners in a ref callback or a handler. Doing so found a
  framework bug: the listeners' effect ran again forever, since a call on `settings.document` or
  on `settings` (holding a runtime) looked like an edit of `settings`. Fixed in the runtime: DOM
  objects and runtimes are leaves for mutation walks (`runtime/src/handles.ts`, tests in
  `runtime/tests/handles.test.ts`). The devtools tests went from about 15 s to 2 s: the walks
  had been reading happy-dom's internals.
- The user's third look (2026-12-06): each name a part reads is labelled with what it is (state,
  derived with what from, prop, source with its call), listeners read `events: [onclick]`, a
  turn is its event on top with a timeline below (state, then derived, then what ran, then each
  change on the page), and Clear empties the turns. Checked in headless Chrome with a derived
  value added to the demo. Devtools tests 13, hot unit tests 14.
- Slice 6: asking the person to act (`plan.md`). Over the compiled Notes demo, selecting the
  `double` paragraph lists the Increment button (it changes `count`, which `double` is derived
  from), marked 1 on the page; "Do it for me" records its turn. The list shows the form and each
  row for notes, and the field and the form for the text. Checked in headless Chrome against the
  demo. Devtools tests 13, hot unit tests 14.
- "Do it for me" kept the selection (the user, 2026-12-06: it lost focus). Asked from Inspect,
  recording keeps the part selected and Inspect open, with its new values, and the controls that
  can change it stay marked and listed, read again as the page changes; the Turns tab counts the
  turns.
- Slice 7: the server (`plan.md`). In headless Chrome against the demo's dev server: adding a
  note while recording is one turn (`POST addNote · 200`, updates `notes`, `notes` sent to
  `getNotes`, `text` changed, the input cleared, the new row); a note added in another tab is a
  "Live update from the server" turn with the new row; selecting the list names `getNotes` as live
  for `notes` and the form as changing it through `addNote`. Devtools tests 14, data 222, hot unit
  tests 15. "Simulate message" is left for later: it needs a way to hand a read a made-up value.
- Server functions named as the user does (2026-12-06): `update`, `live` or `call`, a hint when a
  write announces no keys, and the server's own steps forwarded by the dev server. In headless
  Chrome against the demo: adding a note reads `UPDATE addNote`, `notes changed → revision 1 (1
  page follows it)`, `ran getNotes again`, `sent getNotes`, `LIVE notes sent to getNotes`, then the
  page; repeated steps count (`×2`), and only a key changing starts a turn. Devtools tests 16.
  Nine Vite tests fail in this container; the four checked fail the same at the slice 4 commit
  with every package rebuilt.
- "Simulate message" was built and taken out again (the user, 2026-12-06: it doesn't make
  sense). The design's step 6 no longer has it.
- Opening the page showed `notes sent to getNotes, revision 2` and `ran getNotes again` before a
  single note was added (the user, 2026-12-06). That was the value the server sends a page when it
  starts following a key, and 2 is the server's count of changes since it started, not this
  page's. The data runtime now says which live frame is a read's first (`snapshot-applied`,
  `first`); the devtools call it the read's first value, and a read the server runs for a revision
  no change made is "for a page that started following" the key. No "again".
- Simpler server view (the user, 2026-12-06: "showing unnecessary things", "run, run again" read
  as if it ran more than once). The server's inner steps and their forwarding by the dev server
  are taken out again; the Server tab is one timeline per action: `UPDATE addNote · changed
  notes`, then `LIVE getNotes got the new notes`; a change from another tab is its own exchange.
  Checked in headless Chrome against the demo.
- Turns and server exchanges are listed newest first again, with a line between each, and each
  exchange's steps in the order they happened. Oldest first put the latest action at the bottom,
  so a note just removed read as if it came last (the user, 2026-12-06). The earlier complaint,
  an update shown after its live refresh, was about steps inside one exchange, and those stay in
  order.
- Slice 8, review: picking or stepping through turns outlines what each changed on the page,
  and Copy report copies the recording. Checked in headless Chrome against the demo, including the
  clipboard.
- Replay taken out (the user, 2026-12-06: unexpected behaviour). Looking at a turn that removed a
  note showed nothing on the page, and nor did the turn that added it once it was removed (the
  user, 2026-12-06). The recorder now keeps where each part was on the page; a part that is gone
  is outlined dashed there, `removed (was "Jam")`, `added "Jam", gone now`.

- The website could stall in development when a diagnostics subscription observed its own
  listener registry. The DevTools effects use `$snapshot` for subscription setup and still
  return the cleanup. The ambient browser runtime is marked as a handle, so commit callbacks
  cannot make its internal changes observable to foreign mutation tracking (`handles.test.ts`).
  Verified direct Docs loads and Docs-to-DevTools navigation in Firefox. Navigating into Docs
  while recording can still spend several seconds taking the page-wide snapshot.
- Selecting Docs content could also stall while the inspector indexed the page twice. The hot
  runtime's `siteRelations` gathers the page's notes once for both related listeners and server
  reads. A selection with no recorded reads skips the page traversal.
- Before merging (2026-12-06): five Vite tests failed on the branch and passed on `main`. The
  client entry started the devtools with `import()`, and any dynamic import puts each module whose
  state others read behind a facade (`./label.ts` re-exporting `./label.aw.ts`); an edit to that
  module then reloaded the page instead of updating it. The startup is now a static import and a
  call (`compiler/src/project/devtools.ts`), with a compiler test that fails on the old one. The
  devtools tests are now part of `bun run test`.
- Also before merging: the routed browser test (lazy routes, refs, effects, a package import)
  hung with the devtools on: about 1,750 devtools renders in 4 seconds. A framework bug, on `main`
  too: in a program with foreign code, an effect adding a new listener to a module's `Set` ran
  again forever (the devtools' server listener is one). The runtime reported the add twice, once
  from the call's observation and again from the next check of objects foreign code can touch,
  which woke the effect from outside it. An observed call's report now keeps that snapshot current
  (`runtime/src/mutation.ts`); a case in `handlers.foreign-values.test.ts` fails without it
  (the effect ran 21 times, capped).
- The website was slow with the devtools on and recording froze it (the user, 2026-12-06). In
  headless Chrome on `/docs`: starting a recording took 13.3 s, and a click while recording did
  not finish. Three framework costs, all from a program with foreign code (the website imports
  packages): the recorder's `Map.set` and `getBoundingClientRect` calls were treated as foreign
  calls, each comparing every touchable object first; and every site note the runtime handed the
  devtools became touchable, so every boundary compared thousands of them. The runtime now treats
  the language's own collection methods on untouchable collections and script-free page reads
  as plain calls, and its site notes as handles (`wiki/compiler/handlers.md`, tests in
  `runtime/tests/foreign-code.test.ts` and `handles.test.ts`). Now: starting a recording 0.23 s, a
  click on the docs page while recording about 0.5 s, a scroll 0.3 s, stopping 0.07 s. Each turn
  still compares every site on the page (`record.ts`, `read`); reading only the parts that
  rendered would cut that further.

- The devtools no longer load automatically (the user, 2026-12-07). An app imports
  `@auwla/devtools` and calls `startDevtools()` behind `import.meta.env.DEV`; the demo and the
  website do. A production build of the website kept the devtools at first: the compiler
  wrapped `import.meta.env` as a possible data source (`readSourceValue(import.meta.env).DEV`),
  which a bundler cannot fold. `import.meta.…` now never counts as one
  (`compiler/src/features/sources/reach.ts`); neither production build has the devtools now.

## Next

- Slice 9 in `plan.md`: performance.
