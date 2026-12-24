# Open issues

## Bugs and limitations

Compiler bugs and cases live on their `compiler/` page, under "Cases to test".

- **R23 on the old compiler** (`tests/r23-local-state.test.ts`, one failure):
  `new WeakMap([[token, …]])` reads a local, so since `6230c271` it is rebuilt and loses
  `.set`. Left unpatched by the 2026-10-19 decision to stop patching those passes.
  The compiler passes the same program (`tests/cases/state-and-derived.test.ts`), after
  this test exposed two bugs there: weak collection edits were never seen, and a group
  re-run created its other members again and lost their edits.

## Decisions needed from the user (2026-11-06)


- **Running authored code at build time to find static pages** (`compiler/delivery.md`). The old
  compiler's rule is "planning never executes an authored function": it models JavaScript in a
  1,095-line evaluator, and every builtin it does not model sends the whole page to the browser
  (a pure helper, `.filter().map()`, `Math.max`, a `for` loop, `if (x) return`). The compiler
  instead runs the program in a closed world, with only modules in the graph and allowed globals, so
  it has JavaScript's exact semantics and no list of builtins to keep up to date. The cost is that a
  component with an endless loop would hang the build, as it would hang the browser. Recommended:
  run it. Work is proceeding this way, and can be replaced by a model later if you prefer.

- **Uncompiled code editing data outside any call the compiler sees.** A package keeps a reference to
  `list`, and a later unrelated call pushes to it: the reference shows it and compiled code does not
  until that state updates (`handlers.md`). Seeing it means snapshotting every root that ever reached
  unknown code on every unknown call, which is about 70 ms a call at 10k rows. `rows = rows` is the
  way to report it by hand. Recommended: leave it, and document `rows = rows`. An animation library
  (`animate(box, { value: 100 })`) is the plainest case: the old compiler re-read such a value every
  frame, the compiler shows only the value at the call (found by the replay, `compiler/testing.md`).
- **Adopting server HTML detaches the nodes inside regions, components and rows for a moment**
  (`compiler/delivery.md`, "Adopting existing nodes"). They go back within the same task, before any
  paint. Focus, the window's scroll, each element's scroll and a playing medium's time and state are
  restored. An iframe inside such a node loads its page again, which script cannot prevent. In-place
  claiming would need every template walk to skip region content, which costs every client render.
  Recommended: accept it for iframes.

## To discuss with the user first (2026-11-05)

- **A plain function differs from the reference in one case.** A value only an unknown
  call might change runs once in the compiler, and is recomputed in the reference
  (`decisions.md`, 2026-11-05). JavaScript agrees with the compiler here. Reversible.
- **An opaque call snapshots everything the argument's root can reach.**
  `dset(models[index], …)` walks all of `models`: about 0.5 ms per click at 128 items.
  Narrowing to `models[index]` would miss a package that was given the whole list earlier
  and edits it when handed one element, which the full snapshot catches. Left as it is.
  Not when every argument is a primitive (2026-12-24, `handlers.md`, "Where values cross"),
  `sdk?.log(rows[5].id)` included. Three shapes still pay for all of `rows`: an optional call on the
  program's own object (`props.onPick?.(rows[5].id)`; the destructured `onPick?.(…)` does not), a
  link inside a longer chain (`sdk?.log(rows[5].id).then(f)`), and a call containing markup.
- **A chain that continues after an observed foreign call throws where it should stop**
  (found 2026-12-24, on `main` before it). `sdk?.track(rows[0].id).catch(f)` with `sdk` null gives
  `undefined` in JavaScript. The observation wraps the link, `finish(sdk?.track(…)).catch(f)`, which
  ends the short-circuit, so `.catch` is read from `undefined`. Seen in a handler of a program with
  foreign code. The observation belongs around the whole chain, or the chain needs lowering.
- **A receiver chosen in an optional call is not registered** (found 2026-12-24, on `main` before
  it): `(own ? box : lib)?.attach()`, where `attach` keeps its receiver and edits it later. The
  same call without `?.` works. Case shape: `handlers.foreign-values.test.ts`, "a receiver chosen
  between the program's object and a library".
- **A package loaded only with `import('lib')` is not seen as foreign code** (found 2026-12-24, on
  `main` before it). `sdk = await import('lib'); … sdk.keep(rows[0]); … sdk.poke();`, where `poke`
  edits the row `keep` was given, leaves the old row on the page. With a static import of any
  package, or `new Function`, in the program it works. Such a call also keeps the full snapshot of
  what it names. `mayBeForeign` and `certainlyForeign` know no `ImportExpression`.
- **An object holding a library's function hides an edit when the library also edits itself**
  (found 2026-12-24, on `main` before it). `own['att' + 'ach'] = lib.attach`, then a call that does
  `this.sent++` and edits `own.count`: the page keeps the old `own.count`. Without `sent++`, or
  without the library's function on `own`, it shows.
- **A package editing state during setup makes later edits of it vanish** (found 2026-12-24, on
  `main` before it). `lib.keep(rows[0]); const d = lib.poke(rows[1].n);`, where `poke` edits the row
  it kept: `d` counts as building `rows`, so `rows[1].n++` in a handler makes `rows` again and the
  edit is lost. A package call in setup that edits nothing is fine.

## To discuss with the user first (2026-11-04)

- **Unknown calls keep their deep before/after snapshot** (`observeMutation`,
  decision of 2026-10-19). Its code is about 1.5 kB minified (560 B gzip); the rest of
  `mutation.ts` is the alias index, which any compiled edit needs. Its real cost is
  speed: about 70 ms per call on 10k rows. Always reporting instead breaks effects:
  with handler calls always reported, 3 of 18 effect cases failed, and doing it during
  render hung the suite. Proposed: keep it as the fallback, and skip it where only
  render sites read the value, since re-rendering there cannot be seen.
- **A known name is trusted across modules.** A class in another file with its own
  `slice` that edits its receiver is no longer observed. A class in the same file is
  (`redefinedNames`). Four programs tried on 2026-11-06, including an `Array` subclass held in
  state, could not show a wrong page (`tests/cases/coverage.test.ts`, r01, r02). Widening the check
  to the whole graph would let one package's `map` method turn off list fast paths everywhere, so
  it is left as rule 3 has it unless a failing program turns up.

## To discuss with the user first

The user wants to explain these before any work starts:

- an `html` binding;
- `fail()`;
- GET object params;
- nested middleware;
- `$define`.