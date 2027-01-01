# Handlers, writes and edits

**Folder:** `features/handlers/`

Finds every place that changes state, and makes the page follow. Two kinds of change:

- a **write** gives a name another value: `count++`, `open = true`, `[a, b] = pair`;
- an **edit** changes an object: `user.name = 'Ada'`, `rows.push(x)`, `delete row.tag`.

Both stay the JavaScript the author wrote. What the compiler adds only tells the runtime that something changed.

## Files

| File | What it does |
| --- | --- |
| `plan.ts` | Groups the write sites that `core/resolve/writes.ts` found, and says what each one may change |
| `dom.ts` | Emits writes |
| `mutations.ts`, `receivers.ts` | Emits edits: of members, and of `this`, private fields and `super` |
| `callbacks.ts` | Functions handed to other code |
| `handler-values.ts` | Refuses `onClick={open = !open}` |
| `compiled-calls.ts` | Calls of functions we compiled, which report their own edits |
| `store-methods.ts` | Setters of a private store class |
| `foreign-values.ts`, `foreign-crossings.ts`, `host-globals.ts` | Code we don't compile |
| `core/emit/await.ts` | Edits before and after an `await` |
| `optimize/methods.ts`, `aliased-results.ts` | Methods the compiler knows ([optimizations](optimize.md#method-calls)) |

The runtime's side, in `packages/runtime/src/`:

| File | What it does |
| --- | --- |
| `write-batch.ts` | Collects what changed in a stretch of code and updates once, at its end |
| `mutation.ts` | Edits, and comparing what a call may have changed |
| `mutation-roots.ts` | Which state holds an object |
| `mutation-clock.ts` | When an object or a field was last edited |
| `foreign.ts`, `library-objects.ts` | Data that foreign code can touch. Left out of an app that hands nothing to such code |
| `setters.ts`, `recovery-hooks.ts` | Event listeners; putting things right after an error |

## When the page updates

**The page shows what the console would show.** Changes in one stretch of code are shown together, when it ends:

- when the handler returns;
- before each `await`, since the handler pauses there;
- when a callback returns: a timer, a `.then`, a subscription.

```js
async function run() {
  step = 'uploading';
  await upload();      // the page says uploading
  step = 'processing';
  await process();     // the page says processing
  step = 'done';       // the page says done
}
```

- Nested handlers update once, as the outermost returns. Parents update before children.
- A component that is being updated anyway, by its parent, doesn't update twice.
- A handler that throws leaves its changes; they show at the next microtask. Nothing wraps the author's code in a
  `try`.
- A late callback can't update a component that took the place of its own.

### Callbacks

A function that changes state and is handed to other code updates the page as it returns, as an event handler does.
It gets `enterCallback()` at its start and `leaveCallback(value)` at each return, so it stays the same function
with its name and length. Which functions: those that write, or call one that writes by name, and that escape
(`core/resolve/escapes.ts`). Not components, generators, or `on…` handlers, which the listener itself wraps.

- A `return` inside a `try` with a `finally` leaves at the end of the `finally`, which may still write.
- An async function leaves at its first `await`.
- A callback that runs while a component is being built, or in an effect, leaves its changes to that.

## Handlers

Any expression that gives a function is a handler: an arrow, a name, `actions.go`, `make()`. `setListener` keeps
one listener on the element and calls the newest handler. A handler that can't change uses `setFixedListener`,
which is smaller. `onDoubleClick` and `onDblClick` both mean `dblclick`.

### A handler is a function

`onClick={open = !open}` would run while the component renders, and change `open`, and render again, forever. So
it is an error (`AW-C004`), in every form: `count++`, `ready && (open = true)`. `save ??= makeSave()` may give a
function and is allowed. In `.auwla`, `@click={open = !open}` is right, as the syntax makes the function.

## Writes

A write is followed by a call that marks the name as changed, and gives the write's own value back. In a pattern or
a loop each name reports for itself, so a getter that throws halfway hides nothing. Writing to a `const` throws
the `TypeError` that JavaScript gives.

A write to a derived value (`let total = a + b; … total = 0`) ends its derivation: see
[state](state-and-derived.md#callbacks).

## Edits

An edit reports the object it changed. The runtime then finds every state that holds that object, under whatever
name:

```js
const row = rows[0];
row.label = 'b';        // `rows` changed
```

`mutation-roots.ts` keeps, for each root (a piece of state), the set of objects it reaches. An edit looks up
only the roots that hold the object, so its cost does not grow with the page.

- The set is kept up to date by compiled edits. After a delete, or a method that may remove something, it is
  *stale*: a hit is then checked against the data as it is now, and the root is walked again if that fails. So an
  object that was removed never updates its old list.
- A root may name the fields its component reads; an edit of any other field is no change for it
  ([read fields](optimize.md#read-fields)).
- A component's roots go when it goes. Nothing stays behind in data that lives longer.
- Reading the roots to find one is never a read of the code that is running.
- An edit is told to every application on the page, as nothing says whose code runs after an `await`. A server
  keeps each request apart.

Edits that hide their object:

- **A choice.** `(first ? a : b).n++` is an edit of `a` or of `b`. Both are watched, and the one that changed
  reports.
- **A getter.** With `const store = { get list() { return items; } }`, `store.list.push(2)` edits `items`. What a
  getter reads is watched with the object.

### Edits are not reads

To run `log.push(x)`, `log` has to be read, but the code does not depend on what is in it. So the object of an
edit is read untracked: an effect that only writes to a list doesn't run again when somebody else writes to it.
This holds for stores, `delete`, known methods, `Map` and `Set` edits, and functions like
`Object.assign(state, patch)`, when the call stands on its own (`core/resolve/edit-roots.ts`,
`editing-functions.ts`). `+=`, a lookup, and a call whose result is used stay as they are.

If a function reads the state, edits it and reads it again (`if (!seen.includes(x)) seen.push(x)`), it goes on
following it. If it edits without looking first, it runs once, as in JavaScript.

### Edits through a literal

A literal hands on what it holds. `save([user.a])` and `[a, b].forEach((c) => c.n++)` may edit `user.a`, `a` and
`b`, as `save(user.a)` may.

### Edits through a call's result

`Object.values(counters)` edits nothing, but what it gives are the objects of `counters`. So
`Object.values(counters).forEach((c) => c.n++)` is observed as a whole. The same for `Object.entries`,
`Object.fromEntries`, `Array.from` and `Array.of`.

### What a read may hand on

A piece of state is only watched when its value can end up in something that is edited (`mayFlowIntoValue`,
`features/state/classify.ts`). **A read counts unless it is proven to be dropped.** Comparing with `===`,
`typeof`, `!` and arithmetic on a proven primitive drop it. Everything else keeps it, since a getter, a
conversion or a proxy may run code there.

## Calls

Every call on or with a piece of state may change it. What a call costs depends on what we know about the
function:

| The call | What is done |
| --- | --- |
| A method the compiler knows: `items.map`, `items.push` | Nothing, or its one edit is reported |
| A function we compiled | It reports its own edits. Afterwards the runtime only asks whether anything was edited |
| A function handed only numbers, texts or DOM nodes | It can edit nothing we can see |
| A library's function | Only noted: see below |
| Anything else | The data it was handed is compared before and after |

What is done is about the call the program makes. Another feature may have written something around it, such as the
guard of a request; the call is then watched inside of that, never the guard (`wrappedCall`, `mutations.ts`).

The last one costs as much as the data is large, so it must stay rare. Three more calls never need it: a method of
a `ref` that can only hold an element, a method of a `$track` handle, and a step of a derived value that can edit
nothing.

An async function returns at its first `await`. What it changed by then is reported, and again as its promise
settles.

A `WeakMap` can't be listed, so a call that may have changed one counts as a change, except during a render.

## Code we don't compile

*Foreign* code is an installed package, code made from text, a global that no browser defines, or a file the
compiler was not given. It can change data it was handed, under any name, at any time. The runtime finds those
changes; the compiler only marks where data crosses. None of this is in a program without such code.

**What is not foreign**, though nobody compiled it: a JSON file, which is data; every global of the platform
(`host-globals.ts`, compared with TypeScript's own libraries by a test); the language's own functions; and
Auwla's packages. A name missing from that list makes a page slower, never wrong.

### State foreign code keeps

- **What crosses is remembered**, weakly, with everything it reaches (`makeTouchable`): arguments, the object a
  method is called on, what a call gives back, what is stored in a foreign object, what a callback of ours is
  given. The runtime makes such a call itself (`callHanded`), from the values the program found, in its order.
- **It is compared at a boundary**: where a handler or callback of the app ends, and around an `await`. What
  changed is reported as an edit would be.
- **What a boundary compares follows what ran.** If foreign code ran, everything that crossed. If none ran, only
  the 32 newest objects, and the rest a slice at a time within about a second. That finds what a library changed
  on its own timer.
- Comparing reads property descriptors and never runs a getter. A proxy the program made is never looked at; its
  target is.
- Most crossings are calls, but code also runs unseen: a getter, `` `${box}` ``, `{ ...box }`, `instanceof`, a loop.
  The compiler notes those too.

### A call is only noted

A call of a library compares nothing. It notes what it was handed and that such code ran. One look follows, as
the handler ends, whether it made one call or ten thousand.

Nobody can see the difference. The handler's own code reads its variables as they are; derived values and views
are made after the handler. An effect is the one place that may ask sooner, and there what crossed since is
compared as it asks.

- While a view or an effect is computed, a call asks for no look. A render that calls `store.getState()` would
  otherwise cause itself again.
- A known object that crosses again costs one lookup.

### State a package keeps

A store made by a package can keep its state where nobody sees it, in a closure. `store.setState(…)` changes
nothing in `store`. So after such a call every view that reads a value made by foreign code reads it again, once,
as the handler ends. A value derived from it is not computed again, as nothing it read visibly changed. A
`setState` made directly in an effect's body is not seen.

### Large library objects

A map or a 3D scene reaches thousands of objects. Two rules keep that cheap:

1. **Only what the page goes by is compared.** An object of a library that no view shows, and no effect, derived
   value, prop or shared state reads, is *unseen*: no walk enters it. Who goes by a value says so as it reads it
   (`noteReader`), and from then on it is compared.
2. **As far as there is room.** An object that the page does go by is followed up to 500 values, the nearest
   first. What is beyond that is left out. So an effect that follows something deep inside a large library object
   may miss a change there.

The program's own data is always followed in full, also where only a library's object holds it. There is no list
of libraries, and nothing to mark in an app.

### A film at 8 frames a second

Four rules, all about telling our code from foreign code, decide whether an app that draws at every frame is fast:

- A call of our own function that is handed foreign data compares nothing: the function reports its edits.
- A JSON file is data.
- A callback that runs inside a render (`rows.map((row) => …)`) is not a stretch of its own.
- A name for `document` or `window` that is only read from makes nothing foreign.

## Tests

`tests/cases/handlers*.test.ts`; `packages/runtime/tests/{write-batch,mutation,mutation-roots,foreign-code,unseen-objects,retention}.test.ts`;
`tests/scheduling.test.ts` for when updates run. `foreign-code.test.ts` counts what a boundary reads, so a cost
that comes back is seen.

## Where to add things

A new way JavaScript can change something goes in `core/resolve/writes.ts`. Everything here follows from it.
