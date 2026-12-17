# Progress

## Slice 14: Lean `reconcile` Hot Loop, `neighbor(2)` Direct Reuse & Tight Non-Bulk `removeRows` on 2026-12-17

1. **Restored lean `reconcile()` bytecode & added `neighbor(2)` to `keepDirect` ([row-list.ts](../packages/runtime/src/row-list.ts))**: Removed the Slice 13 duplicated `allKept` / `fastRecord` / `reuseNow` locals from `reconcile()` and `tryPrefixSuffix()` (relying on `itemKept`'s inlined fast check, keeping `reuseNow` only in `tryInPlace`) and collapsed the candidate checks in `keepDirect` into `directMatch(row, item, stamp)` while adding `matches.neighbor(2)` — recovering the Slice 13 runtime regression on Octane `reverse`, `shuffle`, `rotateb`, and `removeevery10` and skipping `key()` / `identityOf()` / `ListPass.take()` on every skipped-row boundary in `removeevery10` and `table filter`.
2. **Inlineable `disposeAndDetach` & tight leaf-row `removeRows` ([row-list.ts](../packages/runtime/src/row-list.ts))**: Extracted the nested `try/finally` deferral frame out of `disposeAndDetach` into a cold `disposeDeferred` helper, and added a fast parent-cached removal loop in `removeRows` when `!holdsOnly && !leaveInUse()` for rows with `dispose === undefined` (re-reading `anchor.parentNode` only if a row actually runs a disposer).

Verified with `packages/runtime` build + full suite (344/344), `packages/compiler` (`row-lists.dom` + `conditionals-and-lists.closed`: 151/151), `bun bench/ui-bench/check.ts` in Edge, `bun run bench:ssr`, and `bun run bench:ssr:throughput --quick`.

## Slice 13: Zero-Allocation Removal Deferral, Lazy `restore(rows)` Map, Hoisted `reuseRow` & Octane Bundle Reduction on 2026-12-17

1. **Zero-allocation connected removal deferral & hoisted `reuseRow` (recovering setter-store UI-Bench regressions while keeping Slice 12's −30–32% `table removeAll` / −19% `tree removeAll` / −14% class-store wins)**:
   - Replaced per-call `deferredRemovals = []` + closure wrappers with pooled zero-allocation `beginDeferredRemoval` / `takeDeferredRemovals` / `flushDeferredRemovals` in [leave-bridge.ts](../packages/runtime/src/leave-bridge.ts), wired directly into `removeBounded` ([render-value.ts](../packages/runtime/src/render-value.ts)) and `disposeAndDetach` ([row-list.ts](../packages/runtime/src/row-list.ts)) — eliminating per-row closure/array allocations during single-node tree edits (`tree single edit`) and `table filter`.
   - Hoisted `reuseNow = reuse.time()` and inline `writeEpoch() === startEpoch` / `allKept` / `fastRecord` checks in [row-list.ts](../packages/runtime/src/row-list.ts) (`tryInPlace`, `tryPrefixSuffix`, `reconcile`) so immutable setter-store passes skip per-row indirect `reuse.time()` / `itemKept` calls.
   - Updated `restore(rows)` in [list-index.ts](../packages/runtime/src/list-index.ts) to build `entries` in a flat loop and allocate `lookup = new Map()` lazily only on non-increasing keys, removing the `Map`-allocation penalty on the first update after a fresh bounded `ValueSlot` mount.
2. **Real `bench/octane/auwla` client bundle reduction (`57.0 → 47.7 kB` minified / −16.2% vs Slice 12, −19.7% vs Slice 11; `19.6 → 16.7 kB` gzip)**:
   - Added `isCalleeOnlyConstant` in [shared-plan.ts](../packages/compiler/src/features/state/shared-plan.ts): unexported `const` bindings initialized without reactive reads or foreign imports whose every reference is a bare `CallExpression` callee (`fn(...)`, e.g. `const shuffleSeeds = mulberry32(42)` in `bench/octane/auwla/model.ts`) omit `_read_*` and `_MD.watchSharedRoots(...)`, removing all 8.8 kB of `mutation.js` from the real Octane js-framework app.
   - Extended `isElementHandler` in [callbacks.ts](../packages/compiler/src/features/handlers/callbacks.ts) so local unexported `const fn = () => …` / `function fn()` handlers used only in intrinsic element `on*` attributes (without spreads) or direct calls omit redundant `_MD.enterCallback()` / `_MD.leaveCallback(void 0)` wrappers.

Verified with `runtime`, `compiler`, and `server` type-checks + builds; full `packages/runtime` suite (344/344), `packages/compiler` (`callbacks`, `shared-dom`, `row-lists.dom`, `row-reuse.dom`, `primitive-values`, `closed-lists`, `structure`: 146/146; `conditionals-and-lists.closed` + `scheduling`: 82/82), `packages/server` (`view`, `render`: 44/44), `bun bench/ui-bench/check.ts` in Edge, `bun run bench:ssr`, and `bun run bench:ssr:throughput --quick`.

## Slice 12: Connected Subtree Removal Deferral, Fresh Bounded ValueSlot Mount, Static Row Namespace & Client Bundle Reduction on 2026-12-17

1. **Connected bulk-removal deferral (`table removeAll`, `table filter`, `tree removeAll`)**: In `packages/runtime/src/leave-bridge.ts`, `disposeBeforeRemoving` now opens a flat `[anchor, remove, ...]` deferral list on the outermost connected subtree removal when `leave` is not installed (`active === null`), skipping nested `removeUnlessEnclosed` DOM removals whose anchor is already disconnected once the outer removal runs while still executing removals for any subtree moved out during cleanup. Wired into `row-list.ts` (`removeRows` / `disposeAndDetach`) and `render-value.ts` (`clear` / `removeBounded` / bounded `removeAll`), skipping hundreds of redundant nested `tr.removeChild(td)` and inner `ul.replaceChildren(text)` calls on bulk clears and filters.
2. **UI-Bench mount & listener cuts (`table render`, `tree render`)**:
   - `ValueSlot.writeList` (`packages/runtime/src/render-value.ts`) adds a single-pass fresh-mount fast path when `rows === null && indexed && scope === undefined` (bypassing `rowOperations`, `RetainedListIndex`, `ListPass`, and `placeRows` on initial mount; later updates still rebuild lazily via `restore(rows)`), and guards `siteScopes.get(text)` behind `anySiteScope` to skip WeakMap lookups when hydration never ran.
   - `core/emit/sites.ts` emits `setRowListener` for leaf `localListeners` inside compiled rows (eliminating per-cell `batch.listener` wrapper closures) and computes static `templateSiteNamespace` so `core/emit/row-list.ts` skips `renderNamespace` and reuses `ownerRef` directly for non-SVG/non-`foreignObject` row lists (`_TableRow_row` inner cells and closed-list apps).
3. **Client bundle size reduction (−20.2% minified / −17.7% gzip on closed-list app: `51,780 → 41,300 B` minified, `18,306 → 15,057 B` gzip in Bun)**:
   - Decoupled `row-list.ts`, `shared-writes.ts`, and `list-map.ts` from `mutation.ts`: moved `iteratedItems` into `list-values.ts`; passed `_MD.reuseRow` (`mutation.ts`) instead of `1` for pure non-closed row reuse; moved `shared-writes.ts` watching to `_MD.watchSharedRoots` (`mutation.ts`, `shared-dom.ts`, `captured-dom.ts`); added standalone `editClosedArray` (`packages/runtime/src/closed-array.ts`, skipping O(n) `slice()` on deleting-only `splice` and avoiding `mutation.ts` on closed lists in `features/handlers/mutations.ts`); and compacted duplicated key/base/refresh helpers in `row-list.ts`.
   - Extracted `beginLeaf` / `endLeaf` (`packages/runtime/src/leaf-computation.ts`) out of `computation.ts` so apps without leaf programs never pull entity registration or write-batch creation through `createComputation`, and fixed `resetComputationScope` / `captureComputationScope` to reset/restore `singleNotifying`.
   - Compiler proofs eliminating dead mutation roots & shared readers: `optimize/primitive-values.ts` (`identityOnlyReads`) drops `watchMutationRoots` for bindings only read by `===` / `!==` / `!` / `typeof` / branch tests; `features/state/shared-plan.ts` (`isImmutablePrimitiveArray`) skips shared readers and mutation roots for unexported `const` arrays of primitive literals read only via indexing or `.length`.

Verified with `runtime`, `compiler`, and `server` type-checks + builds; full `packages/runtime` suite (343/343), `packages/compiler` (`row-lists.dom`, `row-reuse.dom`, `primitive-values`, `closed-lists`, `shared-dom`, `structure`: 144/144; `conditionals-and-lists.closed`: 67/67; `delivery/views.test.ts`: 1,018/1,018), `packages/server` (`view`, `render`: 44/44), `bun bench/ui-bench/check.ts` in Edge, `bun run bench:ssr`, and `bun run bench:ssr:throughput --quick`.

## Slice 11: Pure Non-Closed Row Reuse, Lazy Row-List Invalidation Tracking, Closed-Record Fast Path & Bidirectional Selection Routing on 2026-12-16

1. **Lazy invalidation tracking (`rowList.watch()`)**: `createRowList` (`packages/runtime/src/row-list.ts`) and `viewRowList` (`packages/runtime/src/view.ts`) now allocate and track `versionKey` only when `watch()` is called — emitted by `core/emit/row-list.ts` solely when a leaf component row actually has prop-mutating handlers (`factory.invalidates === true`). Eliminates 100 dead `trackRead`/`unsubscribe` subscriptions per pass from nested row lists such as `TableRow`'s inner `_rowList2.from(data.props)` (which accounted for 19% of filter/activate CPU time in the Slice 10 VM profile).
2. **Pure non-closed row reuse (`unedited === 1`)**: Added `isPureComponentBody` (`optimize/row-reuse.ts`, fixing stable-global checks with `isWrittenGlobal(graph.resolved.globals, node.name)` so `Array.from` inside leaf components qualifies) and `isPureLeafComponent` (`optimize/row-lists.ts`, marking `MutationPlan.method.reusable = true`, cleared by `closed-lists.ts` when a closed root lacks `moved` so closed-list `_edited_<name>` stores stay exact). Pure non-closed row lists emit `_rowList.from(items, 1)` (`features/handlers/mutations.ts`); in `packages/runtime/src/row-list.ts`, `makeRow` / `updateRow` / `reuseClean` skip updating surviving rows whose item identity, `mutationTime()` (`rowNeedsEvaluation`), and tracked reads are unchanged — including same-length immutable replacements in `tryInPlace` (fixing UI-Bench `table sort`, `table filter`, and `table activate` without weakening in-place mutation or tracked-read reactivity).
3. **Closed-record fast path & bidirectional selection routing**: In `row-list.ts`, `fastRecord && writeEpoch() === startEpoch` skips per-row `itemKept` calls when an `UneditedRecord` has `changed === false` (addressing `removeevery10`). In `optimize/row-lists.ts` (`qualifiesRowRoute`) and `core/emit/row-list.ts`, O(1) row-list selection routing now matches both `selected === item.id` and `item.id === selected` while preserving exact source operand order.

Verified with `runtime`, `compiler`, and `server` type-checks + builds; `runtime` (`row-list`: 56/56, `list-index`: 12/12, `render-value`: 24/24), `server` (`view`, `render`: 42/42), `compiler` (`row-lists.dom`, `row-reuse.dom`, `structure`: 93/93; `conditionals-and-lists.closed`: 67/67; `components`: 41/41), `bun bench/ui-bench/check.ts` in Edge, `bun run bench:ssr`, and `bun run bench:ssr:throughput --quick`.

## Slice 10: Compact `reconcile` + `mountFresh`, Nested Leaf Row Lists & Lightweight Leaf `RenderProgram`s on 2026-12-16

1. **Compact `row-list.ts` `reconcile()` + single-pass `mountFresh`**: Extracted `fastClear`, `mountFresh`, `tryInPlace`, and `tryPrefixSuffix` as sibling helpers inside `createRowList` (`packages/runtime/src/row-list.ts`) and moved `itemKept` to module scope (eliminating the per-call `kept` closure allocation and keeping `reconcile()` compact for V8 TurboFan on `shuffle`). Added single-pass `mountFresh` for `previous.length === 0 && length > 0`, bypassing `ListPass`, neighbor checks, `placeRows`, and the second commit scan (and skipping `identities` `Map` allocation completely for unkeyed lists and strictly increasing numeric keys) while preserving duplicate-key, sparse-hole, throwing-key recovery, and reentrancy semantics.
2. **Nested row lists inside leaf row components (`TableRow`)**: Turned `rowLists.match` (`packages/compiler/src/optimize/row-lists.ts`) into a bottom-up fixed-point pass and admitted non-recursive, unrouted nested `rowList: true` sites inside `leafComponent`, excluding `method.kind === 'read'` from `RowComponents.factory`'s `invalidates` check (`core/emit/row-list.ts`) and skipping redundant nested `SiteComputation`s inside compiled rows (`core/emit/sites.ts`, also guarding `printable` on `site.leaf === undefined`). In `bench/ui-bench/Main.auwla` and `bench/ui-bench/check.ts`, `Table` now mounts `_TableRow_row` directly through `createRowList`, eliminating 100 `TableRow` entities, 400 per-row `SiteComputation`s, and the last `<tbody>` comment anchor (`comments: 1 → 0`).
3. **Lightweight bounded `RenderProgram`s for general-position stateless leaf calls (`TreeLeaf`)**: Added `beginLeaf` / `endLeaf` (`packages/runtime/src/computation.ts`) using `spareSite` borrowing for zero allocations on non-reactive reads and lazy single-entity registration only when a tracked read occurs, plus `bounded` support on `createKeyedRenderValue` (`packages/runtime/src/render-value.ts`). Added `ModulePlan.leafCalls` (`optimize/row-lists.ts`, `RowComponents.reserveProgram`/`emitPrograms` in `core/emit/row-list.ts`, `core/emit/sites.ts`, `core/emit/dom.ts`, shared `memberPropAccesses` in `features/components/plan.ts`) lowering general-position calls to stateless local leaf components (e.g. `<TreeLeaf key={child.id} data={child} />` inside branch loops/conditionals) to bounded `RenderProgram`s instead of full component entities (`bench/ui-bench/Main.auwla` `593 → 430` compiled lines; `bench/ui-bench/check.ts` Tree `cleanupSites: 157 → 31`, `mountFrames: 1`, `batches: 0`, `initialNodes: 217`).

Verified with `runtime`, `compiler`, `server`, and `bench/ui-bench` type-checks + builds; `runtime` (`row-list`, `list-index`: 68/68; `render-value`, `components`, `computation`, `retention`: 59/59), `server` (`view`, `render`: 42/42), `compiler` (`row-lists.dom`, `structure`: 83/83; `conditionals-and-lists.closed`, `components`: 108/108; `delivery/views.test.ts`: 1,018/1,018), `bun bench/ui-bench/check.ts` in Edge, `bun run bench:ssr`, and `bun run bench:ssr:throughput --quick`.

## Slice 9: Printable Server `viewRowList`, Pure-Prefix `key` Reordering & Prefix/Suffix/Immutable List Fast Paths on 2026-12-16

1. **Printable server `viewRowList` (`ViewRows.printed`)**: Extended `viewRowList` (`packages/runtime/src/view.ts`), `packages/server/src/view.ts` (`printedViewRowsHtml`, `materializePrintedViewRows`), `core/emit/render-value.ts` (`buildPrintSpec`), and `core/emit/row-list.ts` so stateless printable reactive `.map`/`Array.from` row lists—both inline elements and positional leaf component rows—capture values into a single flat buffer on SSR and print via `PrintedWriter` / `classTag` with exact `<!--[${scope.id}r${index}:0-->` adoption markers, falling back cleanly on non-primitives, object keys, custom iterables, or updates and materializing lazily for streaming / `textContent`. Also fixed module hoisting order in `core/emit/dom.ts` so `names.hoisted` templates precede `rowComponents.declarations`.
2. **Pure-prefix `key` reordering for row lists**: `packages/compiler/src/optimize/row-lists.ts` (`pureBeforeKey`) now admits `key` after callback-parameter identifier or literal attributes (e.g. `<TableRow item={row} key={row.id} />`, `<Card item={m} key={m.id} />`) while keeping side-effect-capable expressions before `key` on the general path. Together with printable `viewRowList`, local `bench:ssr` `Table (1,000 Keyed Rows)` dropped **`7.038 → 1.073 ms`** (**6.6× faster**), marked HTML dropped **`93,793 → 77,779 B`** (49.2% → 23.8% overhead), and hydration dropped **`46.9 → 29.4 ms`**.
3. **Immutable in-place updates, common prefix/suffix removal & insertion, and fast clear**: Extended `packages/runtime/src/row-list.ts` `reconcile` with (a) `length === 0` fast clear without duplicate rows, (b) same-key immutable item replacements inside the in-place fast path (e.g. `result[i] = { ...row, label }` in React/Redux/Octane `updateRows`), (c) common prefix + suffix fast paths for pure removals (`remove`, `removeFirst`, `pop`) and pure insertions with fresh increasing numeric keys (`append`, `prepend`, `insertMid`, guarded by `writeEpoch()` for mid-pass custom-element writes), and (d) inlined superseding checks in the general loop.
4. **Package-size scanner fix**: Updated `bench/package-size/run.ts` to use `Bun.Transpiler.scanImports` instead of regex matching over string literals.

Verified with `runtime`, `compiler`, and `server` type-checks + builds; `runtime` (`row-list`, `list-index`), `compiler` (`structure`, `template`, `row-lists.dom`, `conditionals-and-lists.closed`, `delivery/views.test.ts` 1,018/1,018), `server` (`view`, `render`), `bun bench/ui-bench/check.ts` in Edge, `bun run bench:ssr`, and `bun run bench:ssr:throughput --quick`.

## Slice 8: In-Place Closed-List Edits, Single-Key Publish Fast Path & Direct Static Leaf Component Calls on 2026-12-16

1. **Zero-Set single-key publish fast path**: Added `publishVersion(key, written)` in `packages/runtime/src/computation.ts` and wired `shared-writes.ts` (`recomputed.length === 0`) and `row-list.ts` (`invalidate`) to it, eliminating per-write `Set` and `[written, ...recomputed]` array allocations in loops of shared edits while preserving cycle-breaking and queued recovery semantics.
2. **In-place closed-list edit reconciliation**: `uneditedItems` in `packages/runtime/src/row-list.ts` now returns a lightweight `UneditedRecord` so `reconcile` skips WeakMap lookups completely when nothing was edited before the pass and checks unknown-edit sentinels once instead of per row; when all rows keep their exact items at their positions (partial item edits or no-op copies), `reconcile` updates only the edited rows in place without allocating `ListPass`/`next`/`replaced` or running `placeRows`, verifying keys and watching `writeEpoch()` for mid-pass custom-element writes (`bench/dom/App.tsx` `update (100/1k)` `0.673 → 0.374 ms`, `create1k+clear` `8.502 → 7.355 ms`).
3. **Direct static leaf component calls (`TextSite.leaf`, `ViewLeaf`)**: Extended `packages/compiler/src/optimize/row-lists.ts` (`staticLeafCall`) and `core/emit/sites.ts` so static unkeyed child calls to local leaf components without prop mutations (e.g. `<TableCell text={'#' + data.id} />` in `bench/ui-bench/Main.auwla` or `<Badge>`/`<SvgDot>` in apps) mount and update directly through their compiled `_Leaf_row` factory via `_text.replaceWith(_leaf.node)` on the browser and `viewLeaf` / `ViewLeaf` (`packages/runtime/src/view.ts`, `packages/server/src/view.ts`) on the server—eliminating per-call `createCompiledValue`, `ValueSlot`, component entities, `propsCell`, and unused `function Leaf` definitions (`bench/ui-bench/Main.auwla` `655 → 593` lines, `TableCell` entity eliminated). Also guarded `setRowListener` for `batch === null` and narrowed `RowComponents.factory`'s `invalidates` to `mutations.some(m => m.targets.length > 0)`.

Verified with `runtime`, `compiler`, and `server` type-checks + builds; `runtime` (`row-list`, `computation`, `retention`), `compiler` (`structure`, `template`, `row-lists.dom`, `components`, `conditionals-and-lists.closed`, `delivery/views.test.ts` 1,018/1,018), `server` (`view`, `render`), `bun bench/ui-bench/check.ts` in Edge, `bun run bench:ssr`, and `bun run bench:ssr:throughput --quick`.

## Slice 7: Zero-Allocation List Mount/Select, Positional Non-Destructured Leaf Rows & Direct HTML `className` on 2026-12-16

1. **Runtime row-list / conditional / slot allocation cuts**: `row-list.ts`, `cond.ts`, and `render-value.ts` guard `scope === undefined` before calling `buildInScope` (skipping per-row scope key string and closure allocations during browser renders); `row-list.ts` hoists `findRoutedRow`, adds a zero-allocation fast path in `refresh()` when `routes.length === 1` (updating the 1–2 affected rows in DOM order without `filter`/`Set`/`sort`), and guards `syncRoutes()` when `routes === null`; `render-value.ts` reuses `owner` when `namespace === owner.namespace`.
2. **Non-destructured leaf row positional compilation**: `packages/compiler/src/core/emit/row-list.ts` (`memberPropAccesses`) compiles `function Row(props)` leaf rows positionally whenever every non-type reference is a read-only non-computed `props.<name>` access (never calling `props.fn()` with `props` as `this`, never writing/deleting `props.<name>`, and never reading inherited `Object.prototype` properties not passed by the caller), rewriting `props.<name>` into positional parameters before `emitMutations` and `emitRow` and enabling direct passthrough `(item) => _Row_row(_rowOwner, item)` with zero `{ item }` or wrapper objects.
3. **Direct browser HTML `className` (`AttributeSite.directClass`)**: `core/plan/template.ts` (`alwaysTrimmedString`) marks HTML `class` sites whose expressions syntactically yield pre-trimmed strings on elements without a static `class` attribute; `core/emit/sites.ts` (`emitDirectClass`) emits direct `node.className = value` (preserving SVG `setAttribute('class', ...)` when runtime namespace is `'svg'`) and skips initial `''` on mount for elements without a `ref` site, avoiding `setClassAttribute` calls and empty `class=""` DOM mutations during list creation and selection while keeping server views (`emitPrintedFill`/`emitPrintedWriter`/`classTag`) unchanged.

Verified with `runtime`, `compiler`, and `server` type-checks + builds; `runtime` (`row-list`, `list-index`, `render-value`, `components`), `compiler` (`structure`, `template`, `row-lists.dom`, `row-reuse.dom`, `keyed-comparisons.dom`, `bench`, `core.static-markup`, `conditionals-and-lists.closed`, `components`), `server` (`view`, `render`), `bun bench/ui-bench/check.ts` in Edge, and `bun run bench:ssr:throughput --quick`.

## Slice 6: Runtime Hot Paths, Sequential List Matching & Compiler Output Polish on 2026-12-16

1. **Runtime hot-path & allocation cuts**: `Scope` in `packages/runtime/src/build-scope.ts` reuses one non-captured `MutableBuildFrame` across calls and defaults `owner` to `this` (`bench/ui-bench/check.ts` Tree `mountFrames: 1`, `emptyScopes: 0`, `batches: 0`); `LocalWriteBatch` (`write-batch.ts`) indexes into `aw:write-batches` lazily on first queued boundary; `SiteComputation` (`computation.ts`) defers `ownershipReferenceFor(...)` until non-empty `endSite`; and `kernel.ts` / `cleanup.ts` guard empty `dirty` and `cleanups` stores on disposal.
2. **List matching & placement fast paths**: `ListPass` (`list-index.ts`) checks sequential numeric `identityBase` offsets before allocating a `Map`; `row-list.ts` tracks `identityBase`, checks `previous[index]` in the reuse path, and passes `created.length` to `placeRows`; and `list-order.ts` uses direct row `position` access (`lisRows`) with lazy `targetBefore` lookups and early exit once all moved/created rows are placed (`swap 10k` micro-profile `19.552 → 5.904 ms` cold, `5.667 → 2.263 ms` warm).
3. **Compiler output polish**: Added `alwaysDirectText` / `TextSite.directText` (`core/plan/template.ts`, `core/plan/model.ts`, `optimize/primitive-values.ts`) so proven `string | number | bigint` text sites emit `_text.data = value` (`String(value)` in server views) without `_MD.textValue`, direct single-version identifier sites update without `const _next`, and identifier memo assignments omit outer parentheses (`features/derived/dom.ts`).
4. **Bench harness fix**: `bench/ssr/scenarios.ts` and `bench/ssr/run.ts` now compile separate `'server'` and `'client'` modules so `renderToString` and client hydration adopt cleanly without throwing (`bench:ssr:throughput --quick` `3,029` renders/s marked, `4,603` plain, matching `expected.ts`).

Verified with `runtime`, `compiler`, and `server` type-checks + builds; `runtime` 159/159 across 10 files (`build-scope`, `write-batch`, `write-batch-recovery`, `computation`, `computation-ownership`, `cleanup`, `components`, `render-value`, `row-list`, `list-index`), `compiler` 118/118 (`structure`, `template`, `derived/dom`, `row-lists.dom`) + 13/13 (`primitive-values.dom`) + 1,018/1,018 (`views.test.ts`), `server` 42/42 (`view`, `render`), `bun bench/ui-bench/check.ts` in Edge (`individualRemovals: 0`, `mountFrames: 1`), `bun run bench:ssr`, and `bun run bench:ssr:throughput --quick`.

## Positional leaf rows, owner reuse, and ValueSlot bulk clear on 2026-12-15

1. `ValueSlot.writeList` clears a full list with one `parent.replaceChildren(opening, text)` call when `entries.length === 0`, more than one row is removed, no `leave` transition is active, and the parent still holds only `opening`, the removed rows, and `text`. Throws, reentry, `leave` activation, or DOM moves fall back row by row. In `bench/ui-bench/check.ts`, clearing the 5x5x5 tree reduced `individualRemovals` on the root `<ul>` from `6` to `0` (`remaining: 0`, `siblingReads: 0`).
2. Destructured leaf component rows without duplicate attributes, `__proto__`, or inferred-name literals receive positional parameters directly after `_rowOwner`, eliding per-row props object literals; single-argument item pass-throughs emit direct `(item) => _Row_row(_rowOwner, item)` without wrapper closures. Leaf factories reuse `_rowOwner` instead of allocating `_slotOwner`, `createRowList` reuses `_slotOwner`, and `_rowOwner` omits `invalidate` when the leaf never mutates its props (`bench/ui-bench/Main.auwla` 703 → 665 compiled lines).
3. Non-reassigned props omit separate `_propParent` state (`features/props/dom.ts`), while reassigned or rest props keep parent-copy tracking.

Verified with `packages/runtime` build + 123 tests across 5 files (`render-value`, `row-list`, `list-index`, `leave`, `components`), `packages/compiler` build + `structure` (2/2), `row-lists.dom` (73/73), `row-reuse.dom` (7/7), `features/props` (13/13), the 3 list/component case files (136/136), and `bun bench/ui-bench/check.ts` in Edge.

## Server integration on 2026-12-15

Compiled lists share matching with server views. Only the browser moves
rows. The server keeps the first list of printable values and uses the same
private JSX captures as the browser. The adoption test moves keyed components
and checks that the original nodes' listeners read updated props. Server view
tests cover disposal on a raw key change and nested writes during a proxy
presence check. Both the Edge list check and the 1,000-row SSR HTML gate passed.

## Initial work

Baseline `b1090740`. On 2026-12-13 the compiler type check and 213 focused tests passed.
The [browser probes](findings.md) exposed missing work and identity checks.

1. Done. Share list matching and movement across compiled elements and general values.
2. Done. Preserve keyed identity in JSX+ conditional loops and check the emitted program.
3. Done. Check the cached row timestamp against unrelated and in-place edits.
4. Done. Optimize private setter calls and local listener declarations.
5. Done. Check the combined changes in browser builds, including focus, teardown and updates.

## Shared reconciliation

Four red tests at the base showed extra removals on both slot strategies, an abandoned
anchor on a throwing read and two conversions of an object key. They pass with
`ListPass` and `placeRows`. The old independent matcher now lives in the runtime tests
as an oracle. The compiler still owns the proof that a row is one element.

On 2026-12-13 `bun check -p packages/runtime/tsconfig.build.json` and the runtime build
passed. In the runtime, 93 tests passed in row-list, render-value, list-index, leave
and route-slot. In the compiler, 228 tests passed in row-lists.dom, row-reuse.dom and
the three conditionals-and-lists case files, including adoption of server HTML.

## Conditional rows

Revision 12 of S-FOR covers branches, including nested conditionals, declarations and
authored groups. The three new normalization expectations failed before the change.
93 JSX+ loop and compile tests pass, including FOR-003 in both optimization modes.
`bun wiki2/spec/check.ts` checked 60 fixtures including 36 JSX baseline executions.
The task-board test revealed an independent strict wrapper error with callback
`arguments`. The compiler now keeps this function-local binding out of injected
globals. Added the missing incremental project cache entry found by the structure check.

## Verified row time

The first regression saw two walks after one unrelated edit. The second showed
stale text when a proxy edited an already visited leaf during inspection. Both
failed before the fix. Reuse now requires a complete check with a stable clock.
44 runtime list-map, mutation and mutation-roots tests and 7 compiler row-reuse
tests passed after rebuilding the runtime. Its build type check passed.

## Leaf handlers

Both a function declaration and a const arrow used as a direct event listener
missed the compiled row factory before the change. Both now retain their element,
read replaced props and stop propagation. 68 compiler row-list and row-reuse
tests passed with the compiler type check. Other setup still takes the full path.

## Private stores

The closed setter test initially found two nested snapshots. Class field writes
now use their module notifier when the receiver stays private. All other methods
keep the existing JavaScript path. A negative test exposed a namespace re-export
without a local use, so forwarding modules keep observation too. The incremental
test compares hot and cold builds when another importer gains and loses an escape.
63 handler, alias, mutation, project and compiled-call case tests passed, including
edits through aliases of a field value. The compiler type check passed.

The first browser run after removing snapshots still enumerated all 156 data
nodes once. Stamping the private instance advanced the shared mutation clock.
Only a proven private receiver with a module notifier now skips this stamp.
The write still publishes its binding and maintains indexed aliases. A runtime
test checks both the unchanged clock and the next write through an alias.
125 focused compiler tests passed across handler cases and structure checks.

## Browser verification

On 2026-12-13, from the repository root, in Edge with a synchronous scheduler

```sh
bun run --cwd packages/runtime build
bun check -p bench/ui-bench/tsconfig.json
bun bench/ui-bench/check.ts
```

Prepending to 100 rows kept every element and keyboard focus in all 20 combinations.
Counts include anchor nodes. Each cell shows added / removed nodes.

| Row | TSX and JSX+ optimized | TSX and JSX+ general |
| --- | ---: | ---: |
| Element with key first | 1 / 0 | 3 / 0 |
| Simple component | 1 / 0 | 3 / 0 |
| Dynamic attribute before key | 3 / 0 | 3 / 0 |
| Conditional returning keyed components | 3 / 0 | 3 / 0 |
| Keyed component with conditional root | 7 / 0 | 7 / 0 |

Moving the last row to the front moved one range in each case. Changing one
branch kept the other 99 elements. Each list cleared and repopulated correctly.

The optimized JSX+ table retained its row and cell after rotation, with
three nodes removed for the move. Its named click listener read the new text
and stopped propagation. Clearing the table removed all 100 rows and 500 cells.
The optimized JSX+ tree kept all 125 leaves when one was prepended and removed
zero nodes. Replacing the wrapper around the same tree caused zero calls to
`Reflect.ownKeys` on its 156 nodes. This measures enumerations, not total work.

The combined runtime checks passed 159 tests across 10 files, including leave
transitions and teardown. The JSX+ projection and loop checks passed 34 tests.
Compare these counts with [the baseline](findings.md). Timing all 96 UIBench
cases on the benchmark machine was completed at `ffc26de2`. See
[the measurements and subsequent changes](round-two.md).

## Final list review

Six additional regression tests cover a proxy replacing the list during an
index presence check in both representations, a positional key moving with an
unedited item, object key conversion, edits made during that conversion and
a change from positive to negative zero. The tests failed before their fixes.
The browser counts above held after rebuilding the runtime. All 230 tests
in the five compiler list files passed on the final run.
