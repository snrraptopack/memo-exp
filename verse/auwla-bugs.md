# Bugs in core Auwla

Found while building the native target, but not part of it: each one happens in a normal web app too. They
are kept here to be fixed on `main`. Once one is fixed there, remove its section.

## A `ref` set inside a slot does not update what reads it

**What happens.** A component gives an element to another component's slot, with a `ref` on it. Text in the
same slot that reads the `ref` shows its old value until something else updates the component.

```auwla
function Box() {
  return <section><slot /></section>;
}

export function App() {
  let box: HTMLElement | undefined;
  return (
    <Box>
      <p ref=box>"x"</p>
      <b>box !== undefined ? 'set' : 'not set'</b>
    </Box>
  );
}
```

| | The `<b>` shows, after the first render |
| --- | --- |
| Expected | `set` |
| Now | `not set` |
| The same markup in a `<div>` instead of `<Box>` | `set` |

Checked in Chromium with a production build. The native target does the same.

**Why.** The compiled component does these in this order:

```js
let value = evaluate();               // 1. reads `box`: still undefined
slot = write(slot, value);            // 2. mounts the slot, which assigns `box` and raises its version
let seen = boxVersion;                // 3. notes the version, after the change
```

Step 3 records the new version as already seen, so the next update finds nothing to do. Without a slot,
the `ref` is assigned before the text is read, so it is right from the start.

**Where.** `packages/compiler/src/core/emit/sites.ts`, where the snapshots are made
(`mount.push(statement('let $$seen = $$version;', …))`). The update has the same order: its
`$$seen = $$version` comes last too, so a `ref` that changes during an update is probably missed as well.
That part is not checked.

**Take care with the simple fix.** Noting the version before step 1 makes the component run again, as
wanted. But each run of `evaluate()` makes a new ref adapter
(`assignRef`, from `packages/compiler/src/features/refs/dom.ts`). If the slot takes that for a different
`ref`, it clears the old one and assigns the new one, which raises the version again, and the component
could update forever. This comes from reading the code; it was not tried. Keeping one adapter for as long as
the component lives may avoid it.

**Until then.** Keep the element and the text that reads its `ref` out of the slot, or in a component of
their own inside it.

## Calling a method on something large is slow, and slower the more it holds

**What happens.** A component calls a method the compiler does not know, and Auwla walks everything the
receiver and the arguments hold, twice, to see whether the call changed any of it. A store with 64 small
records in it took 2 to 5 ms for each call in Lynx's engine on a PC. A page that makes 35 such calls took half
a second for each press, and longer on a phone. Two forms of it, both of which the docs show or suggest:

```auwla
// 1. A store with methods. Each call walks all of `journal`.
for (const day of month) {
  <Orb mood={journal.page(day).mood} />
}

// 2. An array from a getter. Each `filter` walks every page, before and after.
const days = journal.all;
const counts = WEATHERS.map(({ mood }) => days.filter((page) => page.mood === mood).length);
```

**How it was measured.** In [Dusk](../examples/dusk/README.md), with 64 pages kept, one press on a month's
arrow. The function names are the source's, in `packages/runtime/src/mutation.ts`:

| | Before | With the work kept out of the component |
| --- | --- | --- |
| calls of `reachableFrom` | 27,113 | under 1,200 |
| calls of the function that lists an object's fields | 11,698 | 500 |
| the press, with a timer on every function | 526 ms | 58 ms |

A browser's engine is far quicker at this: the same press took about 120 ms in Node.

**Why.** Each call takes a snapshot of everything reachable from its receiver and arguments, and `check`
takes another when it ends. The work follows the size of the data, not of what the method touches, and
nothing is shared between two calls in the same render, though nothing was written between them.

**Ideas, none of them tried.** Keep the snapshot for the next call in the same render when no write came
between. Or skip it for a method of the program's own class that the compiler can read and see to be free of
writes, such as `page(day)` above.

**Until then.** Read fields in a component, and work out what screens show when the data changes. Dusk's
[journal.ts](../examples/dusk/src/journal.ts) is plain data with functions beside it for this reason.

## Every `Date` and options object handed to a method is watched, and compared again at each call

**What happens.** `date.toLocaleDateString(undefined, { month: 'long' })` in a list's row puts the `Date` and
the options on a list of watched objects (in
`packages/runtime/src/mutation.ts`). Each later opaque call compares the whole list. The cost grows with the
square of the rows.

**How it was measured.** Opening a list of 64 rows, each with a day and a weekday: 570 objects watched, and
20,341 comparisons. With the dates worked out as numbers and texts: 228 and 1,368. On its own this was not
what made that list slow, but it grows with the app: the list lets go of an object only when the engine has
collected it, which a phone's engine does late.

**Ideas, none of them tried.** Do not watch what a call can only read: `Date`'s and `Number`'s `toLocale…`
methods and `Date`'s getters, as is already done for `Map.get`. And an object literal written in the call
itself, which nothing else can hold.

**Until then.** In a list, format dates once, outside the rows
([dates.ts](../examples/dusk/src/dates.ts)).

## Adding one

Say what happens, with the smallest example that shows it, what was expected, and where it was checked. Then
why and where, as far as it is known, and what was not tried.
