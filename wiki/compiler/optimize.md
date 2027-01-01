# Optimizations

**Folder:** `optimize/`

The general rules in `features/` handle all valid code. An optimization makes a case faster and changes nothing that
anyone can see. It runs between the plan and the emitted code, in the order of `optimize/index.ts`.

## Rules

1. **An optimization never rejects code.** When it can't prove its case, it gives `null` and the general path runs.
2. **The general path comes first,** with its tests.
3. **A known method name means what it says,** decided while compiling. Nothing is checked at run time.
4. **Each one says what must be true,** and tests both a case where it holds and each way it can fail. Every case
   runs with and without optimizations, and both must match the reference ([testing](testing.md)).
5. **Size counts as much as speed.** Measure both, minified and compressed.

Rank an idea by where its proof lives. Changing the runtime with the same behavior is safest. Next is structure the
compiler made itself, with a check at run time. A claim about the author's code is the hardest: callbacks,
conversions, getters, aliases and replaced methods all break such claims.

`{ optimize: false }` turns all of them off; `{ optimize: { skip: ['route-regions'] } }` turns off the named ones, to
time one alone.

## Files

| File | What it does |
| --- | --- |
| `called-functions.ts` | A function that is only called, or only used as a listener, is no state |
| `inert-locals.ts` | Names that only handlers read, and data that never changes, are no state |
| `unread-roots.ts` | An object nothing computed reads is not watched |
| `handler-reads.ts` | A read in a handler is a plain read, as no computation is running |
| `primitive-values.ts` | Names that always hold a primitive |
| `text-fusion.ts` | Neighboring texts share one text node |
| `route-regions.ts` | A component's routes are one place on the page |
| `methods.ts`, `method-facts.ts`, `effects.ts` | What known methods, callbacks and host functions do |
| `aliased-results.ts`, `mapping-calls.ts` | `Object.values(x)`, and `Array.from(items, row)` as a `map` |
| `helpers.ts` | Our own functions that only edit what they make |
| `owned-objects.ts` | Stores into an object that only one name reaches |
| `keyed-comparisons.ts` | `selected === row.id` |
| `row-reuse.ts`, `row-lists.ts`, `closed-lists.ts`, `retained-list-index.ts` | Lists |
| `read-fields.ts` | Which fields of an object a component reads |

## Called functions

`const run = () => { … }` in a component, when it is never written, edited or passed on, and only called or given to
an element's event. It then compiles like the same function written in the markup.

## Primitive values

A component's name that always holds a primitive (`let count = 0`, and every write gives a primitive) needs no
slot for other content and is never watched. Types are not used as proof. A place where such a text may be
removed while it updates keeps a flag for that.

## Method calls

| Call | What is emitted |
| --- | --- |
| A method known to only read (`items.slice(1)`), with no callback or one that edits no object | The call as written |
| A method known to edit (`push`, `splice`, `sort`) | `editArray(receiver, 'push', [args], notify)`: the native call, then a report if something changed |
| `map` or `Array.from` that gives rows | A row list, or `mapRows` |
| An edit of a new array (`[...items].sort(f)`) | The call as written |
| Any other name | The data is compared before and after ([handlers](handlers.md#calls)) |

`method-facts.ts` has the names. It is not a list of what works: an unknown name works too, only slower. A name that
the module itself gives another meaning is unknown there, and a receiver that is not an array keeps its own method.

Two questions about a callback, and they differ. *May it edit an object?* decides about watching, so
`items.forEach((i) => total += i.price)` is fine. *Does it do anything at all?* decides about skipping it, and
there the same callback is not fine.

### Read-only helpers

`items = swapRows(items)` needs no comparing when `swapRows` only edits the copy it makes. It must be a function of
a module, edit only what it made itself, call only known array methods, and hand no unproven object to anything that
converts it.

## Keyed comparisons

When a thousand rows read `selected === row.id`, a change of `selected` matters to two of them. The comparison
becomes a dependency on "is it this value?", so only the rows for the old and the new value hear of it. The name
must be read plainly, and hold the value itself and not a request.

## Row reuse

`items.map(callback)` runs the callback again only for items that changed. The callback must

- take at most the item and the index;
- do nothing but compute, and give markup;
- read nothing that changes, except in ways the runtime follows.

`Math.random()` and `Date.now()` change nothing but give another value each time, so they don't qualify. A row is
kept when its item is the same, was not edited since, and nothing else it read changed. What the row read is asked
first, since that is cheap.

## Row lists

When a place shows only `items.map((item) => <li key={item.id}>…</li>)`, its rows are compiled: one factory that
makes a row and updates it, with no array of markup in between (`core/emit/row-list.ts`,
`packages/runtime/src/row-list.ts`). The callback must qualify for row reuse, and give one element or a few `const`s
and one element.

- **Keys** are compared as text; a row without one is known by its position. A second row with the same key is
  always made new.
- **Order of work**: rows that stay are found near the last match first. Moves are the fewest possible. A list that
  is all its parent holds is cleared with one call.
- If a row throws, the rows that were shown stay, and the next update clears away the unfinished ones.
- `Array.from(items, row)` is the same, as `.auwla`'s `for` becomes that.

**A small component as a row.** `<Row key={…} item={item} />` is written into the list when `Row` only shows its props:
no state, effects, refs or own list, one element. It is then not emitted at all if nothing else uses it.

### Selection routing

`selected === row.id`, where `row.id` is also the key, updates the two rows directly, without going through the list.
It needs unique, plain keys; otherwise the whole list is looked at.

### Closed lists

A list is **closed** when every item is a plain record of primitives that the program made, and no item ever reaches
code we can't follow. Then every edit of an item is known, so

- a row whose item was not edited is skipped without a look;
- an edit looks for no other holder;
- texts are written directly.

`closed-lists.ts` follows each value through every name and function it goes to. One use it doesn't know rejects the
list.

| Written | Closed? |
| --- | --- |
| `rows = build(10)`, `rows.slice()`, `[...rows, { id }]` | yes |
| `rows[i].label = 'x'`, a row's own `item.done = true` | yes |
| `<button onClick={() => rows.reverse()}>` | yes: nobody gets the result |
| `picked = rows[0]`, `lib.track(rows[0])` | no: an item left |
| `{ meta: { n: 1 } }`, `new Row()` | no: not a record of primitives |
| `const row = rows[0]; row.label = 'x'` | no: an edit under another name |

A row that also reads state outside the list is skipped only when nothing of that changed.

## Read fields

A component follows only the fields it reads of what it is given. A message that gets the whole chat for its
`members` doesn't run again for each new message:

```jsx
function Bubble({ message, chat }) {
  const sender = chat.members.find((member) => member.id === message.from);
  return <p>{sender.name}: {message.text}</p>;
}
```

`read-fields.ts` writes `{ members: 1 }` for `chat`. The runtime then compares and watches those fields only
(`stampField`, `packages/runtime/src/mutation-clock.ts`).

A value counts as a whole when it is passed on, spread, read by a computed name, or one of its methods is called. So
do arrays, instances of classes, objects with getters, and objects with more than 32 fields. Fields that only an
event handler reads don't count.

## Repeated code

An expression that a place needs for its first value and for updates is written once when it is long
(`worthSharing`, `core/emit/sites.ts`). A row keeps two copies, as it would pay with a function for each row.

## Where to add things

A new file here, its name in `optimize/index.ts`, its tests next to it. For a list, also a case in `bench/`.
