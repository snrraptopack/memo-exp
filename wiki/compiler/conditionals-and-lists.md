# Conditionals and lists

**Folders:** `features/conditionals/` (expression selectors built),
`features/lists/` _(planned)_.

## What it does

Turns JSX that changes shape (branches, repeated rows) into regions that update in
place.

## Current implementation

| File | What it does |
| --- | --- |
| `features/conditionals/plan.ts` | Plans native ternary/logical selection, primitive fallbacks and independently retained branch templates |
| `features/conditionals/dom.ts` | Emits lazy selection, preserving each logical left operand's single evaluation and its actual falsy value |
| `features/conditionals/returns.ts` | Separates setup from a return-only if/else tail and folds its paths into lazy selection without editing authored syntax |
| `features/conditionals/plan.test.ts` | Selector/branch dependencies and unchanged authored AST identities |
| `features/conditionals/dom.test.ts` | Branch identity, lazy attributes, primitive fallbacks, nested/fragment placement and SVG namespaces |
| `core/emit/sites.ts` | Composes branch templates/sites, guards selector reads separately, updates the active branch and disposes retired collectors/regions |
| `core/emit/render-value.ts` | Hoists a compiled binding program for stored JSX and captures its inputs at the authored expression |
| `packages/runtime/src/render-value.ts` | Mounts captured programs independently per consumer, updates matching programs in place and disposes replaced ranges |
| `packages/runtime/src/list-values.ts` | Native array-child traversal: holes, inherited indices and one read per present child |
| `packages/runtime/src/list-index.ts` | Shared key conversion, first occurrence matching, removal order and the value-slot adapter |
| `packages/runtime/src/list-order.ts` | Shared placement of inserted and displaced runs using old positions and the longest increasing subsequence |
| `optimize/retained-list-index.ts` | Chooses indexed child-value slots on a fresh plan; native calls and observation stay unchanged |
| `optimize/mapping-calls.ts` | Recognizes the row-producing call shapes, `items.map(row)` and the intrinsic `Array.from(items, row)` (`optimize.md`, "Row lists") |
| `optimize/row-lists.ts` | Marks a site whose whole value is a proven mapping call returning one keyed-first element, after any plain `const` names (`optimize.md`, "Row lists") |
| `core/emit/row-list.ts` | Emits that site's key function and row factory, where its callback is evaluated |
| `packages/runtime/src/row-list.ts` | Reconciles compiled rows from the array with the general path's identity and order; LIS moves, bulk clear, slot fallback |
| `packages/runtime/src/list-window.ts` | Lets a renderer have only some rows of a long list made; both list paths ask it, and without one every row is made (`wiki/native/long-lists.md`) |
| `packages/runtime/src/cond.ts` | Existing anchored branch lifecycle; an optional insertion point preserves surrounding sibling order |

Ternary branches and `&&`, `||`, `??` with ordinary left operands are built.
Selector dependencies exclude the JSX leaves' attributes/text, so changing branch
text does not repeat an unchanged condition call. A stable branch updates its
guarded sites and preserves DOM state; a different branch disposes the old sites
and mounts new nodes. Parent disposal drains regions, and retired collectors leave
their parent's ownership set. Primitive fallbacks retain values such as zero.
Branch templates inherit their surrounding namespace and parser constraints.
Root regions use movable fragments so their anchors stay with returned content.
Bare conditional returns and expression-bodied arrows use the same path. A
return-only if/else tail preserves its setup's state across branch swaps. A shared
fallthrough JSX leaf has one branch identity even when reached along different
paths. Four additional native checks and an early-return comparison pass.

Stored/assigned JSX, helper returns, body `if`/`switch` assignments and JSX on
logical left operands now use captured render values. Creating JSX evaluates its
inputs in native order; each consumer mounts independent DOM from a hoisted
program. Updating captures from the same authored JSX retains nodes, while
selecting another program disposes the old range. Namespace selection happens at
mount, so one stored value can be consumed in HTML and SVG. Nested values stay
lazy under native JavaScript control flow.

Keys occupy ordered capture sites alongside attributes and children. All key
expressions run at their authored positions, including overwritten duplicates;
the final root key's capture supplies list identity through
`createKeyedRenderValue`. DOM programs do not evaluate those captures again.
`src/optimize/packed-captures.dom.test.ts` preserves the native ordering,
duplicate-key identity and throwing-key regressions in both modes. Capture
packing remains unimplemented; these checks cover the general path it needs.

The planner and emitter use named helpers for selection, return folding, capture
emission and guarded writes. Comments explain why selector inputs exclude branch
sites, why fallthrough leaves share identity and why range cleanup uses anchors.

### Early returns

A body whose returns interleave with setup, or sit in a `switch` or a loop,
compiles to a selector program (`features/conditionals/returns.ts`, `plan.ts`,
`dom.ts`). It follows how the reference runs a body:

- Statements before the first return are setup, as before.
- After that, a top-level statement without a return runs once, the first time
  control reaches it. Consecutive ones form a segment with one `_reached` flag.
  Their declarations are hoisted to the component's scope as `let` (or `var`),
  so every branch and handler sees them; the declaration becomes an assignment.
  A function declaration is hoisted whole, as JavaScript does.
- A memo declared in a segment replays only after its segment has run. Reaching
  the segment settles the memo's snapshots, so the first run is not counted as
  a change. A derived value after a return still follows its inputs:
  `let label = 'middle ' + step` shows the current `step`.
- A statement that contains a return (`if`, `switch`, a loop) is copied as
  written into a native arrow, `_select`, and runs each time the selector's
  inputs change. Each authored `return` gives its branch choice.
- The selector's inputs are the tests, discriminants, loop headers and plain
  statements of those statements. Return arguments record their own inputs, and
  once-only setup is not an input.
- A returned expression that reads a variable declared in the tail's own blocks
  (`case 0: { const label = …; return <p>{label}</p>; }`) cannot be a template
  branch, which is created outside `_select`. It is a captured render value in a
  value branch instead, updated in place while its program stays the same.
- When the body can end without a return, an extra branch shows nothing.
- A `var` inside those statements belongs to the component's scope, so later
  returns and handlers see it: it is declared there and assigned where it was
  written. Each run of `_select` is one run of the authored body, so it starts
  with each such `var` undefined again, as the reference does.
- A return-only tail folds into one `?:` expression only when that selects
  markup. Otherwise (text-only returns, an array return) it is a program too: a
  folded expression is new syntax without an authored position, so its inputs
  could not be found and the view would never update.

A hoisted name is still in its dead zone before its segment runs, as JavaScript requires
(`tests/cases/coverage.test.ts`, r24).

- **Statements inside a returning block** (`../decisions.md`, 2026-10-24): a
  plain statement there (`if (n > 0) { seen.push(n); return … }`) runs when
  control reaches it and what it reads changed since it last ran, or when it was
  not reached on the previous run. Its own writes do not count, so it cannot
  loop. Statements that declare or use the block's own variables run on every
  run of the block, since the return needs them, and so does anything in a loop.
  The compiler wraps each such statement in a version guard inside `_select`
  (`ReturningGuard`); hidden reads behind an unknown call are collected while it
  runs and shared with the selector's collector (`computation.share()`). The
  reference does the same with `$ctx.returning`. Before this, the reference ran
  them on every render and never settled.
- A `var` in once-only setup after a return (`for (var i = 0; …)`) is declared in
  the component's scope and derives with its statement, as `let` does
  (`state-and-derived.md`). The reference used to lose it: its setup thunk kept
  the `var`, and it gave no `var` a slot.

Six comparison cases cover the program (`conditional:` in
`cases/conditionals-and-lists.test.ts`): setup after a return, a derived value
after a return, setup between two returns, a switch, block-local markup, and a
return inside a loop. The old compiler fails three of them. The 2026-10-24 audit
added eighteen more: deferred setup that writes state, returns of null, text,
numbers, arrays and markup, `try`/labels around returns, `var` scoping, sibling
order through many toggles, nested regions, SVG branches, falsy `&&` operands,
a stored value consumed twice, fragment roots, derived values between returns,
nested setup between returns, shared fallthrough, switch fallthrough, and
logical/nullish selections. The audit found two bugs, now fixed: the `var`
scope, and a folded tail that never updated.

## Rules

### Conditionals

- `cond ? <A/> : <B/>`, `cond && <A/>`, `??`, `if` with early returns, and `switch`
  all become one `Conditional` region. Early returns are folded into it in
  `plan.ts`, not by rewriting the AST.
- A test may be any expression. A branch is rebuilt only when the chosen branch
  changes; inside a branch, sites update normally.

### Lists

- Array-child traversal captures the length, skips holes, includes inherited
  indices and reads each present value once. Rendering never calls an authored
  array's `map` method. Sparse arrays, duplicate getter reads and overridden
  methods exposed three general-path bugs during optimization preparation; native
  runtime checks and the sparse/overridden-method comparisons retain the expected
  behavior for both compiler strategies.
- **The general rule:** any child expression whose value is an array is a list.
  [JSX+ conditional loops](../language/spec/semantics.md) pass the selected row
  directly so its key participates in the same matching as a TSX ternary.
  When what it reads changes, it is evaluated again and its rows are reconciled: by
  `key` when rows have one, otherwise by position. That covers:
  - `items.map(…)`, including callbacks that use the third argument `(item, i, all)`;
  - `load().map(…)` and any other call result;
  - JSX pushed into an array in a `for` loop, then rendered as `{rows}`;
  - `{...items}` spread children.

  The old compiler rejected all four. Built 2026-10-24 (`759c689`) in the value
  slot (`runtime/src/render-value.ts`): an array is a list of rows, each a child
  slot whose range runs from an opening comment to its text anchor, or a
  [component with stable boundaries](components.md#keys). A single element is
  its own boundary. A conditional that is the only root owns two anchors.
  Only those two nodes are stable. Move the live contents between them,
  including any remaining exit animation. Let the conditional dispose its
  current branch and anchors. Other fragments keep the general range.
  Direct rows mount in source order after matching and placement. When
  retained rows are ordered and every insertion is a deferred component,
  the placement pass has no nodes to move. Check only the newly created
  entries. A new ordinary slot still needs its anchor placed, and a reorder
  still goes through the shared placement algorithm. A run of
  unmounted rows inserts before the next mounted sibling. A failed mount can
  retry there. Changing to an unbounded value creates a slot at that
  position. Numbered server and adoption builds keep their ranges. A row
  matches by its element's `key` (captured with the stored JSX), or by position
  without one, as the reference matches children. A matched row is written
  again: the same program updates in place, and another program or a new key
  mounts anew. Both representations use `ListPass`. Browser lists use
  `placeRows`, while server views print committed rows in order. A server
  list can keep its first printable rows as values and defer matching until
  its next write. Matched rows
  in increasing order stay attached. Before building an identity map the
  matcher looks across a single gap, leaving skipped rows available for
  later moves. Only distinct first occurrences count as kept. Keeping every
  previous row proves the removal pass has no work. Otherwise a second
  removal scan is needed only if the first scan encountered duplicates.
  The matcher checks the numeric upper bound before probing neighboring
  rows. Neighbor probes stay within the dense internal row list, so an
  inherited getter at a negative or past-the-end index cannot run. Authored
  arrays still include inherited elements within their length.
  An actual permutation keeps one longest
  increasing subsequence. Value slots insert detached anchors at the final position
  and move existing live ranges. A failed getter leaves no extra anchor. A nested
  write supersedes the interrupted list read. A proxy's `has` trap can do
  this before the item getter runs, so both representations check for a newer
  write between those operations. Nested arrays are nested lists.
  Stored JSX has a private field installed on a plain object
  (`runtime/src/render-capture.ts`). Its prototype and own keys stay those
  of `{}`. A brand check has no observable property reads, even on a proxy.
  Spreading the value, wrapping it or using it as a prototype does not copy
  its identity. This avoids a weak map insertion per evaluation while still
  evaluating conditional decisions and keys in source order. All slots own
  their own DOM. Row cache verification uses the same hidden record, is
  consumed once and expires on mutation, even for frozen JSX. Arbitrary
  callback results still use a weak map. See the `render-value` and
  `list-map` runtime tests.

  A call has one row cache, even when two owners plan it.
  `Array.from([kind, end], row)` in a component, with `end` the module's,
  is a read of both the component's and the module's data. The component
  writes the cache, and the module's plan keeps the call as a plain read
  (`withoutCachesOf` in `optimize/methods.ts`). When both wrote one, the
  second rewrote the first's output and took its cache for the callback, so
  the page failed with "not a function" and stayed empty. Covered in
  `optimize/mapping-calls.dom.test.ts`.

  When a compiled list shares a parent with an earlier child or text
  anchor, first check whether the list owns the first child. An unrelated
  sibling rules out bulk removal without reading a live `childNodes` list.
  Disposal order can differ from DOM order for duplicates. Keep the full
  ownership check for eligible parents. For individual removals, dispose
  each row before detaching it even when a later cleanup can throw. Check
  the node's parent against the current anchor and honor a transition
  installed during cleanup. See the `row-list` and `leave` runtime tests.

  A text site reserves its creation number on the first write, including
  a primitive. Only an actual numbered scope needs a weak map entry. The
  browser's ordinary creation path can leave the map empty.
  Markup a conditional cannot template (a
  call or a list) is a value branch. A component used for its value
  (`items.map(Row)`) fails with Phase 6 until components return markup.
- **A value branch is one runtime function** (`valueBranch(document, id, batch, entity,
  namespace, read)`, `runtime/src/render-value.ts`, 2026-12-03). It holds the `null` of an `if`
  without `else` and the text of `cond ? <b /> : text`. Each build makes a text node in a fragment
  and a value slot, and writes `read()` into it at mount and on each update. The owner's parts come
  one by one and the owner object is made only when the branch is built, so a branch that never
  shows allocates none (found by review: a first version took the owner made up front). Before, every such site emitted
  its own copy, 56 in Triaxis: 21k characters and 3.2 kB gzipped of its emitted code (1.5%).
  Tests: `runtime/tests/value-branch.test.ts`, and every conditional case.
- **Fast paths** live in `optimize/` and keep list performance (`../rules.md`,
  rule 6):
  - retained private row matching (built; `optimize.md`), also used for nested
    array values; duplicate/throwing keys and reentry preserve general matching;
  - keyed `.map` over state, reusing rows;
  - targeted `push`, `splice` and `sort`;
  - DOM-only rows (built), including leaf components;
    in a module that reads data, not a leaf that shows what can wait or another component: its pending
    policy belongs to an instance, which a row does not have (2026-12-27: this failed to compile);
  - selection routed to old/new keys (built; `optimize.md`, "Selection routing").

  Selection comparisons cover local/shared state and inline/leaf rows through
  moves, removal, clearing, repopulation and simultaneous data/selection writes.
  Duplicate, colliding and null keys retain strict comparison behavior. This
  exposed a reference-renderer bug: sibling key collisions shared a DOM position
  and overwrote each other's props. Preparation and rendering now assign
  distinct occurrence positions; the failing assertions were kept unchanged.

  Every current list optimization stays until a plan pass reproduces it, and the
  `bench/` numbers are the gate (`../decisions.md`).
- **A `key` outside a list row** (React semantics): a literal key is ignored; a
  dynamic key makes a keyed list of one row, so a changed key remounts. Built:
  in a component template, an element whose key can change is shown through a
  keyed value slot; in stored JSX, a nested element with a non-literal key is.
- Inside a row, the item and index are props of the row. A row's sites update
  like a component's.

### Leaving (`leave`, FINALIZE I16)

`<p leave="closing">` or `<p leave={fadeOut}>`: an element a branch, a row or a value slot
removes stays until its exit ends (`runtime/src/leave.ts`). The compiler adds nothing of its own:
`leave` is in `PROPERTIES` (`core/plan/jsx.ts`), so it plans as a property site, and its write is
`setLeave(node, value)` instead of `node.leave = value` (`core/emit/sites.ts`, `writeValue`); a
spread's `leave` takes the same call (`runtime/src/dom-props.ts`). It is never an attribute, on the
server either.

- Removal goes through `removeNode` in `cond.ts` (`clearContent`), `row-list.ts` (`detach`) and
  `render-value.ts` (`clear`). Until some element has had `leave`, `removeNode` is one flag check and
  `removeChild`, so pages without it pay nothing; a row list that would clear its parent in one call
  (`replaceChildren`) takes the per-row path only when a removed row stays to leave.
- A region that removes nodes first disposes what they hold inside `disposeBeforeRemoving`, and a
  region inside one of them (`removedWithEnclosing`) takes its own nodes out only after the
  enclosing region has removed its nodes (`removeUnlessEnclosed`), or after they have left when
  they stay to leave. A branch holding a list of a thousand rows was cleared row by row while still
  on the page, then removed again as a whole; the application benchmark's `navigate` costs 11 to
  19 % less without that (`wiki/compiler/handlers.md`). By the time the list clears, it is usually out
  of the page and clears its parent in one call, which measures the same as not clearing it at
  all. That call is made only when, at that moment, the parent holds exactly the rows being
  removed and the anchor last: a cleanup can have moved a row out or put a node the list does not
  own in its place, which one call would delete (a review of `ab37edf4`); otherwise the rows go
  one by one. It always clears, though: whether it could be skipped depended on where code run meanwhile
  had moved it (a row's ref cleanup, a later sibling's, a custom element's `disconnectedCallback`
  during the removal or another region's, an author's code during an exit), and four reviews
  (`a12c9402`, `4027dee3`, `1868042f`, `23bab886`) each found one more such moment that left
  disposed rows visible. Inside an element that stays to leave, the content stays with it until it
  has left. Each waiting removal runs once; one that throws does not stop the others, and the
  errors are thrown together, the cleanup's own first. Roots are looked up in a map, made only
  when a nested region asks; rows with nothing to dispose clear without one.
- Until a transition has been installed, the bridge has no use for a list
  or branch snapshot. Skip the pre-disposal walk. When retiring an entire
  value list, check again after cleanup. If the opening marker is still first
  in the parent element, the end marker is last, and no transition is active,
  the live range can clear in one `replaceChildren` retaining the end marker.
  A surviving sibling or a leave transition keeps the normal removal loop.
  An individually removed component still disposes if a previous cleanup
  moved its element to another parent. It leaves the element there.
- A string is classes added on removal; the element waits for the animations started after they
  were added (`getAnimations({ subtree: true })` before and after), leaving out endless ones. A
  function's promise is waited for. Either way the element is `inert`, and `LEAVE_LIMIT` (5 s) ends
  the wait. A throw or rejection removes it and logs; the region's removal loop carries on.
- Only in `client-create` and `hydrate` modes, and only an attached element: a server render
  removes at once.
- The region moves on at once: the branch's disposal has run, the next branch or row is inserted
  beside the leaving element, and a later clear of the same range skips it (`leaving` set). A value
  slot list checks placement past leaving rows (`nextStaying`), or a leaving row between two rows
  would make the first look out of place and move it.
- Not built: a branch coming back while its old element leaves gets a new element; the old one
  doesn't turn round.

Tests: `packages/runtime/tests/leave.test.ts` (region, list, limit, throws, detached, stubs for
the class form), `packages/compiler/src/features/leave/leave.dom.test.ts` (compiled, optimized and
general: not an attribute, branch, row, class, spread). Real CSS was checked in Edge on 2026-12-02:
keyframes and a transition wait about 300 ms, a class with no animation goes at once, a looping
spinner inside isn't waited for.

## Inputs and outputs

- In: JSX sites from the graph.
- Out: `Conditional` and `List` regions in the plan.

## Where to add things

- A new list operation that can be done faster: an optimization, never a change to
  the general rule.

## Cases to test

In `packages/compiler/tests/cases/conditionals-and-lists.test.ts`.

The unchanged full generator saved `tests/corpus/generated-20261021.json`:
`{(0 > 0) ? <b>{0}</b> : <i>{0}</i>}` now passes unchanged on the compiler.
Six `conditional:` comparisons in this file pass alongside eighteen native
execution checks and one plan check. The full generator still requires Phase 5 list support.
The scoped conditional generator passes 200 programs with seed 20261021. Its
additional state regression, `tests/corpus/conditional-state-20261021.json`, now
passes after correcting resolver target positions (`core.md`). The unchanged full
generator saved a Phase 5 map-chain failure as `generated-20261022.json` (its
shrunk empty-list case now passes alongside the two saved conditional cases); the later
run saves a nonempty list mismatch as `generated-20261023.json`. Both remain
unchanged in the corpus; the full generator is not passing.

The old compiler rejects these:

- `items.map((item, i, all) => …)`;
- JSX pushed into an array in a `for` loop, rendered as `{rows}`;
- JSX assigned in a body `switch`: `switch (mode) { case 'a': view = <p/>; … }`.

These pass today and must keep passing:

- `load().map(…)` over module state;
- `<p key="x">` outside a list, and a dynamic key that remounts;
- maps over module constants;
- filter-then-map;
- `??` in JSX;
- an early return.
- an inline array list reading state;
- `map(Row)` with a function reference;
- literal keys on interactive markup;
- keyed components retaining state on unrelated updates and remounting on key
  changes, including a key on a returned component root;
- keyed host nodes being replaced (asserted by DOM identity);
- keys in conditional branches and component roots.

Two `spread/rest:` cases now cover JSX spread children and pass explicit text/DOM
checks on the reference. Both fail on the old compiler:

| Case | Expected | Old compiler result |
| --- | --- | --- |
| `spread/rest: JSX spread children update and preserve keyed nodes` | Spread stored JSX rows, append a row, and keep the first keyed node | Rejects the stored map with "list rendering must be a direct JSX child" before reaching the spread behavior |
| `spread/rest: JSX spread primitive children retain order and update` | `<p>{...items}</p>` shows `12`, then `123` | Rejects "spread children are not supported" |

Both retain reference output. Compilation rejects them before producing an old
module. These are valid JSX cases required to pass on the compiler.

Old messages not yet checked against valid code: "control flow … test is not
replayable", "conditional cannot choose between two data sources".
