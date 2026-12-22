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

## Adding one

Say what happens, with the smallest example that shows it, what was expected, and where it was checked. Then
why and where, as far as it is known, and what was not tried.
