# Plan

Slices, each usable on its own and checked in a browser-like test before the next. Continue at
the first unchecked one.

- [x] **1. On, hover, select, inspect.** `@auwla/devtools` (`src/Devtools.tsx`, an Auwla
  application of its own): the corner button, `Alt A` and `Esc`, the toolbar, hover outlines with
  a tag (component, element, size), the dashed outline of the enclosing component, click to select
  (the app does not see that click), and the Inspect panel with the component's lineage, its
  definition key, its props and the element. The runtime answers "which component made this node"
  from the development records in `hot.ts` (`componentAt`, `inspectComponent`). Tests compile the
  sources with the compiler and run them over a page in happy-dom (`tests/devtools.test.ts`).
  Found on the way: `ref={observe}` with a `const` was planned as an assignment, which does not
  compile; fixed in the compiler (`wiki/compiler/refs.md`). The panel follows the page: after
  each update of the page (`onCommit` in `hot.ts`, the devtools' own skipped) it reads the
  selection again, and a part the page removed is dropped.
- [x] **2. Served in development.** An app imports `@auwla/devtools` and calls `startDevtools()`
  in its client entry, behind `import.meta.env.DEV`; a production build drops the call and the
  package (`packages/devtools/README.md`). Until 2026-12-07 the compiler appended this to the
  development entry by itself; the user wanted it left to the app.
- [x] **3. Source lines and "Open in editor".** A hot build notes each keyed component's line
  (`componentSource`, `compiler/src/features/hot/emit.ts`); the panel shows `./src/App.tsx:12`,
  and "Open in editor" asks the development host to resolve the file against the browser build
  and hand its absolute path and line to Vite's editor launcher. The panel shows whether the
  request reached the launcher and offers a direct VS Code link. Lines of sites (events,
  regions) come with recording (slice 5), where turns name them.
- [x] **4. What a part reads.** A development build (`hot`) notes each site on its node: what it
  writes (text, an attribute, a property, a listener, a conditional) and its code
  (`noteSite`, `compiler/src/core/emit/sites.ts`, `runtime/src/site-notes.ts`). The panel lists
  "What this part reads" (`todo.done → checked on <input>`) and "What it listens to" for the
  selected element and below it, leaving out child components' (`sitesWithin` in `hot.ts`), read
  again after each page update. A site that never changes is not listed. Shown as code, not yet
  as the runtime's live dependencies: recording (slice 5) ties a turn's writes to these sites.
  Stored JSX values (`render-value.ts`) and host values rendered through source presentation
  attach notes to their own nodes. Selecting a field inside a live form shows that field's value
  and listener. The user found the code-first panel vague (2026-12-06): it now lists each piece
  of state a part reads (`count`, `form.pending`) with where it shows and what the page shows
  there now (`→ text of <p> "coun 10"`, read from the page, never by running app code), the code
  on hover; each listener names the element a person would use (`click on <button> "Increment
  10"`) and what it runs.
- [x] **5. Recording a turn.** Record (`R`, or the toolbar) and Stop; while recording, clicks go
  to the page. A turn starts at an event an element listens to (its listener noted by the
  compiler) or at a change no event started, and ends when the page's update finishes
  (`devtools/src/record.ts`). The Turns tab lists each, newest first: what started it (the
  event and the element, not the handler's code), the state that changed by name and component (a development build calls
  `noteWrite(id, name)` at each version update: `noteStateChanges` in `compiler/src/core/emit/dom.ts`),
  the components that ran again (`onRender`), the time from the event to the end of the update,
  and what the page shows differently: every noted site on the page is read before and after, so
  an input's value counts too, which a DOM observer would miss. What changed lights up on the
  page for a moment. Not yet: the listener's source line, a change "from the server" (slice 7),
  and the timeline to step through (slice 8).
- [x] **6. Asking the person to act.** "What can change it" lists the controls on the page whose
  listeners write the state the selection reads, or what it is derived from (a development build
  notes, with each listener, the state its code writes, in its own code and in the functions it
  names: `writesOf` in `compiler/src/core/emit/site-notes.ts`; only sure writes, not a value
  handed to a function or a reading method). Each is numbered and marked on the page; "Do it for
  me" starts recording and uses it (a click, a double click, a submit; typing is left to the
  person), and "Start recording" asks the person to use a marked control. Live channels come
  with the server (slice 7).
- [x] **7. Server.** In development, the data runtime reports each request it makes to the
  diagnostics sink (`withServerDiagnostics` in `data/src/live-diagnostics.ts`: name, method,
  status, time, the keys a response updated; no payloads, nothing without a sink), as it already
  reported each live update a read applies. The devtools install the sink while they run
  (`devtools/src/server.ts`), passing on to one that was there before. The Server tab lists the
  calls and live updates; a turn lists the calls it made and waits until the page is quiet after
  their answers (a form's `await` and its live update are one turn); a live update no event
  started is a turn "Live update from the server". "What can change it" names the reads from the
  server a part shows (`getNotes`, and the keys it gets live updates for), and a control whose
  listener calls a server function seen updating one of those keys (a listener notes the imported
  functions it calls: `callsOf`). Each call is named for what the browser can tell of it: an
  `update` (its answer names the keys it changed), a `live` read (it gets live updates), or a plain
  `call`; a write that announced no keys says no live read refreshes. The Server tab shows one
  exchange per action, newest first, each a short timeline: an update and the live reads it
  refreshed (`getNotes got the new notes`), a read loading, or a change from another page or the
  server; what the server does inside (re-running a read for each page) is left out, as the user
  asked (2026-12-06). "Simulate message" was left out
  (the user, 2026-12-06).
- [x] **8. Review.** Pick a turn in the Turns tab, or step with ← →, and the parts it changed are
  outlined on the page with a tag under each, `"coun 11" → "coun 12"`. A part that is off the
  page now (a note the turn removed, or one it added that was removed later) is outlined dashed
  where it was when last seen, tagged `removed (was "Jam")` or `added "Jam", gone now`. Escape
  stops looking. Nothing is rewound: a recording holds what changed, not the whole page, so a page
  "as it was" would be a guess. Replay was built and taken out again (the user, 2026-12-06: it
  brought unexpected behaviour). Copy report puts
  the recording on the clipboard, oldest first, in the panel's words (`devtools/src/record.ts`,
  `report`). A frozen copy of the page was proposed as an option and not built.
- [ ] **9. Performance.** Update counts on the page, cost per turn, hints.
- [ ] **10. Leaf rows.** Rows compiled as leaf rows named and inspectable like components.
