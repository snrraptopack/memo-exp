# Compiled output

What compiled code looks like, and why. A native app runs the same output, with a runtime module of its own
([native](../native/README.md)).

## The model

- **State and derived values are plain JavaScript variables.** There are no signals, no proxies and no virtual DOM.
- **A component is a function that makes its nodes once.** Its fixed markup is a template that is cloned.
- **One `_update` for each component** writes the places that can change, and only those whose inputs changed.
- **A write says what it changed.** The runtime collects the components that read it and runs their `_update` once, at the
  end of the stretch of code.

```js
export function App(_id, _parent) {
  let qty = 1;
  let total = 10 * qty;

  const _update = () => {
    _mask |= _dirty; _dirty = 0;            // what was written since
    if (_mask & 1) total = 10 * qty;        // only when qty changed
    if (_mask & 1) _MD.setTextData(_text, total);
    _mask = 0;
  };
  // … the template, and the component is registered
  _button.onclick = () => { qty++; _write(1); };
}
```

No `try`, `catch` or `finally` is ever added. `core/emit/verify.ts` walks the finished code and fails the compile if a name
we made is used where it is not declared.

## Versions and bits

- State that one component uses has a bit in the component's `_dirty`, 30 to a word. A write sets it, and `_update` reads it.
  What is not applied yet when something throws stays set.
- State that is shared has a version number beside the variable, a key, and a function that reads it
  (`createSharedCell`, `runtime/src/shared-writes.ts`). Who reads it is told by the runtime.
- Places with the same inputs share one `if`, but not across work that is done only once.
- With three places or more, mounting and updating are one function, `_sync`, where a first run is a full mask.

### State lives anywhere

A version belongs to the variable, wherever that is:

| Where | How a write reaches its readers |
| --- | --- |
| A component | Its bit |
| A module | A version of the module. Linking says who reads it |
| A closure, `createStore()` | The write is inside its function, and reports there |
| An object or a class | The edit is noted on the object, and reaches who goes by it |
| A prop | The component's own, until the parent passes another value |

## Derived values that are assigned later

A derived value that later code may assign has a flag, "taken". Only those places set it, and only when they run after the
owner's setup (`features/derived/takeover.ts`, `runtime/src/build-scope.ts`). No name of an API decides it: the same callback
builds the value when it runs during setup, and takes it over when it runs later.

## Statements that may build a value

`mySort(copy)`, `items.forEach(cb)` or `console.log(x)` may or may not change a value of the component. Such a statement runs
once and is watched. If a value changed, it runs again with that value. If not, it never runs again.

For several calls that build several values there is a small table of steps: what each reads, makes, and was seen to change
(`runtime/src/build-group.ts`, `madeAgain`). [What a library made](state-and-derived.md#what-a-library-made) has the rule.

## Unknown calls

A computation runs again only when one of its inputs changed, never because its component updated.
`const id = setInterval(…)` has no input that changes, so it runs once.

### Reads through unknown callers

A call we can't look into may still reach our own code: a method, a function taken out of a factory, a getter, a callback
that runs at once. So a function that leaves its place (stored, passed, returned, exported) and reads state says so:
`_MD.tracking !== null && _MD.track(_price, _qty)`. A computation with an unknown call listens, and those become inputs of it.

What stays unseen is state inside the browser and in packages nobody compiled. A call on a value that such a package made
tells its readers ([handlers.md](handlers.md)).

If a computation throws, the next batch puts the listening back in order.

## Components

`Name(_id, _parent, _props, _namespace, _setupOnly)`. The last is for a call whose result nobody uses.

- `_props` is a cell of the runtime. The authored pattern takes it apart, once as it is made, and again into other variables
  when the parent passes new ones. Each that differs is written and marked.
- Every compiled edit gives the object it changed a time (`runtime/src/mutation-clock.ts`). A value passed again counts as
  changed only if an edit reached it since. When nothing at all was edited, that is one comparison.
- **A component that runs nothing of its own** is only its clone: no entity, no batch.

  ```js
  export function Logo(_id, _parent, _props, _namespace, _setupOnly) {
    if (_setupOnly) return;
    return _MD.cloneTemplate(_template);
  }
  ```

## Small output

- Helpers of the runtime hold what every component repeats: `openComponent`, `createTakeover`
  (`runtime/src/component-helpers.ts`), `valueBranch`, `staticBranch`, `slotBranch`.
- A place with one input whose value is a primitive is written without keeping the old one.
- A call that our own code answers is not wrapped. Neither are fresh values that no one else has.

### Shared program shapes

Programs of markup that differ only in their template and their own names are one function with the template as its
argument (`core/emit/program-shapes.ts`). It saves the browser parsing and compiling, not download.

### Reads before a route shows

A page that is being prepared has to know what each of its places waits for. Those places have a number in their module, `0`,
`1`, …, the same for reading, updating and letting go. `@auwla/data` uses text for its own, so the two never meet.

## Tests

Most are the cases of each concept. `core/emit/inert.test.ts` and `program-shapes.test.ts` pin the two forms above.
