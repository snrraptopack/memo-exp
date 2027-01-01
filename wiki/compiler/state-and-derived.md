# Props, state and derived values

**Folders:** `features/props/`, `features/state/`, `features/derived/`

Decides, for every name in a component or a module, whether it is a constant, state or a derived value, and when
it is computed again. The compiler adds no meaning of its own: JavaScript runs as written, and the compiler only
decides **what to run again and when to update the page**.

## The rules

`let` and `const` mean the same here.

| Computed from | Given another value later? | It is |
| --- | --- | --- |
| nothing that changes | no | a **constant** |
| nothing that changes | yes | **state** |
| something that changes | no | **derived**: computed again when what it reads changes |
| something that changes | yes | derived until that write runs, then **state** |

```js
const total = price * qty;            // derived

let total = price * qty;              // derived until this click
<button onClick={() => (total = 0)} />

let label = user.name;                // the declaration and the `if`
if (!label) label = 'Anonymous';      // run again together

let sum = 0;                          // the loop runs again when items changes
for (const item of items) sum += item.price;
```

- **"Later"** means in code that runs after the component's body: a handler, an effect, a timer, a promise. The
  write itself ends the derivation, also when it gives the same value. A handler that never runs, and a `??=`
  that doesn't write, end nothing.
- **Writes in the body are part of the derivation.** The declaration and every statement that builds the value run
  again together, in order.
- **An edit is not a write.** `x.push(1)` shows, and lasts until the value is derived again.
- **A prop** is derived from the parent. Writing to it is a local value until the parent passes another one.
- **An import** is what it names: a constant, state, or opaque for a package.
- **An object literal updates field by field.** In `const form = { value: counter, input: '' }`, a change of
  `counter` leaves `input` and the object itself alone. Only at the top level, and only without spreads, computed
  keys and getters.
- **A property read may run code** (a getter), so it is opaque, except on plain data that nobody writes.
- Aliases, an in-place `sort`, a copy that loses its edit when it is made again: that is JavaScript, and needs no
  rule here.

A local of an ordinary function that only the same run reads is emitted as written.

### Callbacks

What counts is when a callback runs, not its name or where it stands. One that runs while the body builds a value
is part of that value. The same function called later makes a later write. So there is no list of timers or array
methods: `items.forEach((x) => total += x)` and `setTimeout(() => total = 0)` follow from when they run. What a
callback reads counts only once it has run.

The runtime knows which component is being built (`packages/runtime/src/build-scope.ts`), also for a write into
another component's state.

### Which statements build a value

A statement builds a name when it writes it, or changes the object it holds. Whether a call does:

- for a method the compiler knows (`push`, `map`), that is known;
- for anything else the first run is watched. If it changed the value, it builds it from then on. If not, it only
  read it, and does not run again for it.

```js
const rows = [];
for (const n of items) rows.push(<li key={n}>{n}</li>);       // builds rows
for (const x of others) if (picked.includes(x)) count++;      // builds count, only reads picked
```

So `const id = setInterval(() => seconds--, 1000)` runs once: the callback did not run during the call.

Values that share a statement form a group and are computed together. One is not made again only because another
was, or it would lose edits made to it.

A module's body follows the same rules as a component's.

### Body statements that build nothing

A statement at the top of a component that builds no value runs again when something it read changed:

```js
console.log('count is', count);      // again when count changes
if (count > 10) navigate('/');       // again too
```

It counts what the statement read while it ran, also inside calls. What it changed itself does not count, so
it can't run itself. Statements that register `$effect` or `$cleanup` run once. So does a statement after the
component's first `return` ([early returns](conditionals-and-lists.md#early-returns)).

### Plain functions

A function that is not a component runs when it is called, and its locals get their value then. In one
(`core/plan/plain-functions.ts`):

- a local is computed again only for a change the compiler can see: a write, an edit, a prop, a source;
- a local that only an unknown call might change runs once: `const id = options.id`;
- a parameter is state if a later call changes it.

### A global the program never writes is not an input

`Math.PI`, `document.title` and `console` are read as they are. A global the program writes
(`window.count = 1`) is an input: each read and write of it goes through `packages/runtime/src/globals.ts`, and
updates readers in every component. When code is made from text (`eval`), any global may have changed, so the
markup that shows one reads it again after each handler.

### Snapshots

`$snapshot(value)` takes a value once and follows nothing (`features/state/snapshot.ts`):

```js
const original = $snapshot(name);
const changed = name !== original;     // follows name
```

It must be the whole initializer of a declaration, with one value; anything else is an error. If the value waits
for a request, the snapshot is taken when it arrives.

### Conversions

JavaScript turns an object into text or a number by calling its `toString`, `valueOf` or `Symbol.toPrimitive`.
What that method reads is read by the conversion: `` `${box}` ``, `box < 2`, `<p>{box}</p>`. Such an expression is
computed inside a collector that sees those reads (`core/resolve/conversions.ts`). A program that defines no such
method pays nothing, and neither does a value that is proven to be a primitive. Each conversion happens once, as
JavaScript would do it.

### Function values

A function is a value like any other. `run.calls++` shows on the page, and a name given another function is an
input of whatever calls it.

## Values that need no tracking

Each is an optimization that must be proven.

### Constant primitives

A module's name that is never written and always holds a primitive has no reader, and markup that shows it is
fixed text (`primitive-constants.ts`). That holds through imports and namespaces.

### Module state nothing reactive reads

A module's top level runs once, so a read there follows nothing. A module's name keeps its reader only when a
function, a class or another tracked value may read it later (`reactive-reads.ts`). Code that only runs on the
server never keeps one.

### Fixed declarations

`new Intl.NumberFormat('en')`, `JSON.parse('[]')` and `pair(1)` with `pair` our own function can reach nothing that
changes, so they run once with no collector (`fixed.ts`). Anything unproven keeps it.

### What a function keeps to itself

A game, a chart or an editor is often one function that sets everything up and gives back a few functions to call:

```js
function openScene(canvas) {
  let count = 0;
  renderer.setAnimationLoop(() => { places[0] += 1; });
  return { set(wanted) { count = wanted.count; }, close() { renderer.dispose(); } };
}
```

No page can ever show `places` or `count`, so the function is emitted as it was written. `keepsInside`
(`core/plan/kept-inside.ts`) decides for the whole function. It holds when

- it returns nothing, or functions that give nothing back;
- none of its values is handed to the program's own code outside it, numbers and texts aside. A library or the
  browser may have them;
- each function it returns does something to it, or doesn't depend on what changes in it.

A function with markup, a request, an effect, a class, `await` or `eval` never qualifies.

## What a library made

A 3D scene, a map or an editor has a life of its own. Making it again because something in it changed would lose
what happened to it:

```js
const world = new lib.World();
const box = new lib.Box();
world.add(box);
<button onClick={() => { box.turn++; }}>
```

**A library's object is made again only for the program's own data, never because another of the library's objects
changed.** In parts:

1. What a call reads only to change a value is no input of that value's initializer: `new lib.World()` doesn't
   depend on `box`.
2. What a step changed itself is no input of that step.
3. An object put into another one counts only by which object it is. If the paint of a mesh is edited, the mesh
   has it already. If the paint is made again, so is the mesh.
4. The program's data counts as always: `new lib.Mesh(color)` is made again when `color` changes.

`core/plan/made-by-library.ts` says which values these are: `const x = new C()`, never written again, where `C` is
certainly not ours. Within a group, the runtime works out what to make again from what each step really changed
(`packages/runtime/src/build-group.ts`). Between groups the read is emitted as `heldRead(() => …)`.

What calls into a library cost: [handlers](handlers.md#large-library-objects).

## How it is emitted

- Values stay ordinary JavaScript variables. Each has a **version**, a number that goes up when it changes. A
  place on the page remembers the versions it read, and looks again only when one differs.
- Derived values run again at the start of a component's update, in the order they were written, if an input's
  version changed.
- Values that several components share (a module's, or what a function's closures hold) have an *owner* with
  versions and readers. A read through the reader subscribes whoever is running. A shared derivation is brought
  up to date when it is read.
- Code that runs unseen (a getter, a callback in a library) reports its reads to the computation it runs in
  (`packages/runtime/src/computation.ts`).
- Giving a derived value another value goes through a flag that ends its derivation (`takeover.ts`).
- On a server, state that a render writes belongs to that render ([server](server.md#request-isolation)).

| File | What it does |
| --- | --- |
| `features/props/classify.ts`, `returns.ts`, `parameters.ts` | Which functions are components, and what their parameters are |
| `features/props/dom.ts` | A parent's value and a local one |
| `features/state/classify.ts` | The first kind of each name |
| `features/state/plan.ts`, `dom.ts` | State of a component |
| `features/state/shared-plan.ts`, `shared-dom.ts` | Shared state: who owns it, its readers and versions |
| `features/state/request-owned.ts`, `request-dom.ts`, `request-scope.ts` | State of one server render |
| `features/derived/computations.ts` | What builds each name |
| `features/derived/classify.ts` | Passes "changes" on through reads |
| `features/derived/plan.ts`, `dom.ts` | Groups, their order, and running them again |
| `features/derived/watched.ts` | Statements that build nothing |
| `features/derived/literal-fields.ts` | Objects updated field by field |
| `features/derived/takeover.ts` | Writes that end a derivation |

## Tests

`tests/cases/state-and-derived*.test.ts`, by topic: callbacks, memos, builders, shared, tracking, conversions,
functions, library objects. Unit tests are next to each file.

## Known bugs

A body that edits its own state through a function. `count` is state and `list` is `[{ n: 0 }]`:

- `const mark = () => { list[0].n = count; return 1; }; const size = mark();` never ends when `count` changes.
- `function late(list, n) { if (n > 1) list[0].n = n; return n; } const size = late(list, count);` edits `list` only
  in a later run. What is derived from `list` after it keeps the old value.
- `class Store { n = 0; set(n) { this.n = n; } }`, `const store = new Store();` and `const size = put(1);` in a
  module, where `put` calls `store.set`: a handler's `store.set(7)` runs `put(1)` again, which undoes it.
- `function fill(list, n) { list.push({ n }); return list.length; } const size = fill(list, count);`: the compiler
  makes `list` again with the statement, and the reference adds to the same list. The compiler is right.
