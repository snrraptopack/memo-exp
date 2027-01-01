# Stale checks

**Folder:** `features/stale/`.

A value follows what reports a change. An edit nobody sees reports nothing: one made in a library, or through something
plain code kept and edits later. The value stays as it was. In development, the browser build looks for such values and
says which one is out of date.

## How it works

- **Compiler** (`emit.ts`, `index.ts`): with `staleChecks` (on with `hot`, never on a server), each component registers its plain
  derived values: `_MD.watchStale(_entity, "./App.tsx#App", [{ name, inputs, read, compute }])`.
- **Runtime** (`runtime/src/stale.ts`): 300 ms after an update, with nothing pending, it computes each value again and
  compares the data. One that differs is looked at again a second later, and reported once if computing it gave the same
  both times. So a value that reads the clock is never reported.

`globalThis.__AUWLA_STALE_CHECKS__ = false` turns it off.

**Registered** is only what is safe to compute again: a derived value made by its initializer alone. Not one that is
assigned or edited later, that writes something, that reads a ref, that comes after an early return, or that is
`Opaque`.

**Not found:** an edit after which nothing updates, until the next update; what a library's own store holds; and an
expression written straight in the markup.

## Made again and again

The opposite: a library's object that is made too often. `const paint = new Material({ opacity: level })` is made again
as `level` changes, which is [the rule](state-and-derived.md#what-a-library-made). In an animation that is a new object
for each frame, and the page is slow without an error.

- **Compiler** (`emitMadeObjects` in `emit.ts`): registers the names that hold such an object (`madeByLibrary`).
- **Runtime** (`runtime/src/remade.ts`): twenty new objects in two seconds are reported, once for each name (`AW-W010`).

## Tests

`features/stale/stale.test.ts`.
