# Conditionals and lists

**Folder:** `features/conditionals/`. Lists are in `core/emit/`, `optimize/` and the runtime.

Markup that changes shape becomes regions that update in place.

## Files

| File | What it has |
| --- | --- |
| `features/conditionals/plan.ts` | `?:`, `&&`, `\|\|`, `??`: the test, and the branches |
| `features/conditionals/dom.ts` | Emits the choice. Each left side is evaluated once, and its own false value shows |
| `features/conditionals/returns.ts` | Returns before the end of a component |
| `core/emit/sites.ts` | The places inside a branch |
| `core/emit/render-value.ts` | Markup that is stored, passed or returned |
| `core/emit/row-list.ts`, `optimize/row-lists.ts` | Lists whose rows are compiled |
| `optimize/mapping-calls.ts` | The calls that make rows: `items.map(row)` and `Array.from(items, row)` |
| `optimize/retained-list-index.ts` | Lists of other values that keep their index of keys |
| `runtime/src/cond.ts` | A branch between two comments |
| `runtime/src/render-value.ts` | Shows any value: text, markup, a component, an array |
| `runtime/src/list-values.ts`, `list-index.ts`, `list-order.ts` | Reading an array's children, matching by key, and the fewest moves |
| `runtime/src/row-list.ts` | Lists with compiled rows |
| `runtime/src/list-window.ts` | Lets a native page make only some rows of a long list |
| `runtime/src/leave.ts` | Elements that stay until their animation ends |

## Conditionals

- A branch is built anew only when another one is chosen. Inside it, places update as anywhere.
- The test does not depend on what the branches show.
- A false value of the left side shows as JavaScript says: `0 && <b />` shows `0`.
- **A branch that is no markup** (`null`, a text, a call, a list) is one function of the runtime, `valueBranch`.
- **Markup that is stored,** returned by a helper or assigned in an `if` or `switch` is a captured value: a program that
  is made once, and the values it shows, evaluated where the markup is written. Each place that shows it has its own
  nodes. The same program updates them, and another one takes their place.

### Early returns

A component may return in an `if`, a `switch` or a loop, with setup between the returns.

- Statements before the first return are setup.
- After it, a statement without a return runs once, when control first gets there. Its variables belong to the component,
  so each branch sees them. A derived value there still follows.
- A statement with a return is kept as written in a function, `_select`, which runs again when what it reads changed. Each
  `return` names its branch.
- A plain statement inside such a block runs when it is reached and what it reads changed, or when it was not reached
  the time before. One that declares or uses the block's own variables runs each time, as the return needs them.
- Markup that reads a variable of the block is a captured value.
- If the component can end without a return, it then shows nothing.

## Lists

**The rule: any expression whose value is an array is a list.** `items.map(…)`, `load().map(…)`, markup pushed into an array
in a loop, `{...rows}`: all the same. When what it reads changes, it is evaluated again and its rows are matched.

- A row matches by its element's `key`, or by its place without one. A matched row is updated. Another program or a new key
  is made anew.
- **Keys outside a list:** a fixed key does nothing. One that changes makes its element anew.
- The array is read as JavaScript reads it: its length once, holes skipped, each item once. The array's own `map` is never
  called to show it.
- Two rows with the same key: the first takes it.
- Rows that are still in order are not touched. Of the others, the longest run in order stays and the rest move
  (`list-order.ts`).
- A row is its element, or what is between two comments. A component with a stable outer node needs no comments.
- **The item and its index are the row's props,** so a row's places update like a component's.
- A nested write while a list is read makes that reading void, and the newer one counts.

The faster plans are in [optimize.md](optimize.md): compiled rows, kept indexes, rows that are skipped, and selection.
Each gives way to this rule. In a module that reads data, a row is not compiled if it may wait or has a component that
may: what shows meanwhile belongs to an instance, and a row has none.

## Leaving

`<p leave="closing">` or `<p leave={fadeOut}>`: an element that is removed stays until its animation ends.

- Text is classes that are added as it leaves. It waits for the animations those start, except endless ones. For a
  function it waits for the promise. Five seconds is the limit, and meanwhile the element is `inert`.
- Everything else moves on at once: what it held is cleaned up, and the next branch or row takes its place beside it. If the
  branch comes back meanwhile, it is a new element.
- Only for an element that is on the page, and never on the server. It is never an attribute.
- A page that never uses it pays one check for each removal.
- **The order of removing.** What an element holds is cleaned up first. A region inside it takes its own nodes out only after
  the outer one is gone. Then a list can clear its parent in one call, but only if the parent holds just its rows and its
  last comment: a cleanup may have moved a row or put something of its own there.

## Tests

`tests/cases/conditionals-and-lists.test.ts`, the tests beside the files, and in the runtime `leave.test.ts`,
`value-branch.test.ts`, `row-list*.test.ts` and `render-value*.test.ts`.
