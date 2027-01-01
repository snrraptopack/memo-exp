# Effects

**Folder:** `features/effects/`.

`$effect` runs after the page is updated, and again when something it read changed. Its cleanup runs before each new
run and when its owner goes. `$cleanup` runs when its owner goes.

## Files

| File | What it does |
| --- | --- |
| `plan.ts` | Finds `$effect` and `$cleanup` by binding, and the statements that reach them, in helpers too. Finds an effect's inputs (`inputAt`) |
| `handed.ts` | Finds what an effect only hands on: `scene` in `$effect(() => openView(canvas, scene))` |
| `markers.ts` | Refuses `$effect` or `$cleanup` used other than as a direct call, which would fail in the page. A function of the module's own with that name is left alone |
| `dom.ts` | Emits the calls and the watches around them. Arguments keep their order |
| `runtime/src/effect.ts` | Runs them: after the page's work and its refs, and each time with new subscriptions. An effect that throws can run again |
| `runtime/src/effect-scope.ts` | Which effects are active: for each place and each turn of a loop. One whose place is not reached is ended |
| `runtime/src/build-scope.ts` | Marks what belongs to a run, so that its cleanup keeps that run's values |

## Rules

- **The body of a component is setup and runs once.** `fetch(…).then(…)` there starts once, and what it writes later
  shows.
- **Its inputs are what it reads,** in its body, and through derived values and functions it calls. What a callback in
  it reads is not its own: that runs later.
  - Of a prop it follows the fields that its component reads ([optimize.md](optimize.md)).
  - Of a package imported whole, it follows the names it reads (`THREE.MathUtils`), and no class that it only makes
    objects of.
- **Writing is not reading.** `x++`, `x += 1`, `log.push(x)` and `state.count = 1` do not make it follow `x`, `log` or
  `state`. Its own writes never run it again. It still follows what it really reads, even of state it also writes: in
  `seen(log.length); if (log.length === 1) log.push('auto')` the next push by someone else runs it.
- **A write that leaves the same primitive changes nothing.** A new object is a change, even with equal contents, and
  so is `rows = rows`.
- **In an `if`, a loop or a helper** it is accepted. The condition is one of its inputs.
- **An `async` effect** is accepted. Its cleanup is what it resolves to, and belongs to that run: if that run is over
  by then, the cleanup runs at once.
- **Variables made in a run belong to it.** `const value = count; return () => log(value)` keeps that run's value.
  `return () => log(count)` reads the current one.
- **It waits for its refs,** for at most one frame. With sources that are loading, it first runs when they are there
  ([sources.md](sources.md)).
- **What an effect handed to code nobody compiled** is compared as it ends, before it notes its inputs (`checkCrossed`,
  [handlers.md](handlers.md#a-call-is-only-noted)). It counts as the effect's own edit.
- **What it only hands on:** if the effect gives a cleanup and a library made the object, an edit inside the object
  does not run it again. It set up something that lasts and holds the object itself; running again would open the view
  anew at each frame. Both are known only as it runs, so the plan marks the input (`handed`) and the runtime decides
  (`holdInputs`).
- **It belongs to the app it was made in.** What it reads may be written while no app is active, as by a timer in a
  native page, so it goes on its own app's list. A browser page never shows a mistake here.
- **Cleanups of one owner** run in the opposite order, and an error in one does not stop the others. An owner that is
  already being cleaned up is not cleaned up twice.

### State an effect makes

State that an effect makes is not its input. In `let n = 0; button.onclick = () => n++`, `n` is state, as a callback
shares it. If the effect followed it, the effect would run again at each change and make another. So as the call that
made the state ends, its reads are forgotten (`features/state/shared-dom.ts`, `settled`; `runtime/src/shared-writes.ts`):
at a return, an `await`, a jump out of the block, and the end.

What is read of it afterwards counts as ever. So does the component's own variable, also where the effect wrote it:
`view = make(); view.on(…)` reads `view`.

## Tests

`tests/cases/effects.test.ts`, `tests/cases/effects.own-state.test.ts`, `handed.test.ts`, `markers.test.ts`, and in the
runtime `effect-scope.test.ts` and `cleanup.test.ts`.
