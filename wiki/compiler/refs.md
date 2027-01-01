# Refs

**Folder:** `features/refs/`.

`ref={box}` writes the element to `box` when it is on the page, and `undefined` when it leaves. It is a write like any
other, so markup, derived values and effects that read `box` follow.

## Files

| File | What it does |
| --- | --- |
| `classify.ts` | Finds what a ref assigns: a variable, an entry of an array, a field of an object, here or in another module |
| `plan.ts` | Hands those assignments to the code that emits writes. There is no second way to write |
| `dom.ts` | Makes the functions that assign or pass on |
| `runtime/src/refs.ts` | `mountRef`: assigns, calls callbacks once the element is on the page, and undoes both. Effects wait for it |
| `runtime/src/handles.ts` | Says which objects are never looked into: nodes, documents, windows, an element's `style` and `dataset`, and applications |

## Rules

- A ref read only in handlers (`input.focus()`) costs nothing when it mounts.
- **Work through a ref is not a write of state:** `box.textContent = …`, `box.classList.add(…)`. Only a new element in
  `box` is.
- Readers follow the element arriving, being replaced and leaving. They do not follow its size.
- `ref={nodes.box}` writes through `nodes`, which is ordinary state.
- A `const` passed by name (`ref={observe}`) is a callback, never something to assign.
- **A callback ref is a handler.** It runs once for its element, and what it returns is its cleanup. State it writes
  updates its readers. It is not run again when state it reads changes.
- **A ref made by a call,** `ref={on('click', () => pick(item))}`, is made anew each time a list's row renders. The
  mounted one stays, and is handed the newer one (`refreshRef`, `Symbol.for('auwla.refRefresh')`), which `@auwla/events`
  takes over.
- Each cleanup is attached as its ref mounts, so a setup that fails later still clears it.

## What other code may do to the page

Auwla owns the nodes it makes ([the docs](../../docs/refs.md)). Through a ref, code may read, measure, focus, scroll and
listen. An attribute, class or text that Auwla also sets is overwritten at the next update. Removing or moving single
nodes is not supported.

An element with no children in the markup is a library's to fill: a chart, an editor. Auwla never touches what is in
it, it moves with its row, and it goes with the element.

## Tests

`tests/cases/refs.test.ts`, and in the runtime `leave.test.ts`.
