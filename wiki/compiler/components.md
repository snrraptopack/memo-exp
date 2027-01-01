# Components

**Folders:** `features/components/`, `features/props/` (general path built).

## What it does

Finds components, and compiles calls to them: props, children and slots.

## Files

| File | What it owns |
| --- | --- |
| `features/components/plan.ts` | Recognizes component calls and spread-bearing hosts that use ordered props |
| `features/components/dom.ts` | Tag evaluation, ordered attributes/spreads, children, and component-value creation |
| `features/components/dom.test.ts` | Native ordering, reserved props, disposal, SVG, direct arguments, opaque tags and shared tag reads |
| `features/components/root.test.ts` | Canonical callable aliases, authored root-factory overrides in both modes, and discarded alias setup/cleanup |
| `features/components/bench.test.ts` | Unchanged Octane inline rows and DOM component rows, mounted through the real application API with 1,000-row correctness and disposal checks |
| `features/props/classify.ts` | Component identities and native parameter bindings |
| `features/props/dom.ts` | Native parameter patterns, defaults/rest, per-binding parent snapshots and prop reception |
| `features/props/parameters.ts` | Compile errors for code written for the old positional props: a second parameter on a component used as a tag, and the whole props object shown as text ("Rules") |
| `features/props/parameters.test.ts` | Both errors, their messages and places, and the plain functions, direct calls, reassigned parameters and exported components they leave alone |
| `packages/runtime/src/components.ts` | Props cells, callable adapters, compiled/native tag mounting, generic host props and subtree disposal. A tag the compiler knows is a compiled component uses `createCompiledValue`, which retains no host-props or native renderer. `mount('root', App)` passes the function itself and needs no adapter; a root factory registered through either reference serves both (`aliasRoot`) |
| `packages/runtime/tests/components.test.ts` | Adapter identity/metadata, native argument lists, shared program caches, consumer isolation and setup disposal |
| `packages/runtime/tests/component-bundle.test.ts` | Production tree shaking excludes opaque value/list mounting from root-only adapters and retains it for dynamic tags |
| `tests/generator/components.test.ts` | Named/member/factory components, symbol/rest props, key order, retained state, and markup consumed in independent HTML/SVG destinations |
| `features/slots/lower.ts` | Lowers `<slot>` placeholders and `slot="x"` markers to props before analysis (below, "Slots") |
| `features/slots/lower.test.ts` | The props a slot component reads from, and the slot mistakes that are compile errors |
| `tests/cases/components.slots.test.ts` | Slots compared with the reference's own lowering (`tests/reference/slots.ts`) |
| `features/ids/instance-id.ts` | `$id()`: its checks and its lowering to `instanceId(<component id>, n)` (below, "Instance ids") |
| `features/ids/instance-id.test.ts` | Ids per use and per row component, no update work, text ids untouched, and each mistake's message |
| `packages/runtime/src/instance-id.ts` | `instanceId(owner, index)`: a 53-bit hash of the instance id, `aw` + base 36 |
| `packages/vite/tests/ids-built.test.ts` | A built app in a browser: server and browser ids equal, the same on every request, server nodes adopted, labels focus their own inputs |

## General path

A call is a render value shown through the existing value slot. The same callable
and key retain an instance; changing either disposes it and mounts another. Each
consumer of stored JSX has its own DOM and component state. Compiled callable
metadata lives in weak collections, outside authored objects. A tag whose body
was not classified as a component is invoked natively, with a collector for its
hidden reads, and its returned value is shown through a slot.

Attributes and spreads evaluate once in source order after the tag. The runtime
extracts `key` for identity and excludes `key`/`suspend` from child props. Explicit
children replace a spread's `children`, using a single value or an array. Native
tag props reuse `patchDomProps`, including listeners batched in the owning
application. SVG flows from the consuming slot through component roots and
conditional fragments; `foreignObject` restarts HTML. Custom and ordinary tag
names inherit SVG too; a tag-name list cannot prove a value's eventual
destination (`output.md`, "The calling convention").

An intrinsic host with an explicit `children` attribute uses this same ordered
props path. Its attribute expression still runs before JSX children overwrite
it; without JSX children, the explicit value supplies the content. The capture
ordering regressions exercise the overridden-expression case in both modes.

The child keeps native variables and numeric versions. A receiver evaluates the
native parameter patterns into temporaries. A different parent value replaces
that binding and bumps its version; an unchanged value preserves a local
override. A value passed again bumps only if a compiled edit reached it since the
last receive (`mutatedSince`, `output.md`, "Props in the child"), and the child
updates only when a binding changed. A child that reads some fields of its props
compares and follows those only (`optimize.md`, "Read fields"). Direct call adapters retain every argument,
including map's index/array and rest parameters; an adapter keeps the
component's `name`. A discarded direct call runs setup without mounting returned
markup.

An adapter is canonical even when read through an alias: adapting the adapter
returns the same function. Its root factory is the snapshot copied on creation;
an authored registration on that adapter takes precedence at mount. Rebranding
the raw function does not silently replace the adapter's factory. Discarded
calls unwrap adapted aliases before invoking the compiled setup convention,
then dispose that invocation immediately. The root and runtime tests establish
these observations without changing the mount argument to the raw function.

`componentProgram` keeps one cache for adapted calls and JSX. Only dynamic tags
pass the native program factory; an adapter has already branded its function and
can omit that dependency. The cache is checked before branding, preserving a
native program created before a later adapter. Cached calls do not repeat the
brand check or allocate a factory closure. Root-only bundles can now omit opaque
mounting and its generic value/list renderer without altering adapter identity,
native arguments, program identity or root-factory observations.

Props are the bindings declared in the component's own parameter list, at any
position. A name inside a parameter's type (`id` in
`props: { select: (id: number) => void }`) is a parameter binding to yuku but
does not exist at runtime; `isRuntimeBinding` excludes every binding declared
inside a type. Found by the DOM benchmark's `AppOwned` (2026-10-25), whose rows
threw `id is not defined`; the case `component props: parameter names inside a
prop type are not props` covers it.

Module-level components and component function expressions are registered as
compiled where they are defined. A component declaration nested in another
function is registered where its tag is evaluated, or by `componentValue` when
it is used as a value.

`<div {...props}>` (a host with spread attributes) takes the generic host path:
`patchDomProps` for attributes and a value slot for children. It is correct but
not compiled to a template; Phase 5's fast paths cover it (`plan.md`).

Nested declarations are emitted before their enclosing component is sealed, so
captured parent reads/writes receive the parent's version instrumentation. Local
versions read across an owner boundary publish notifications after the owner
settles. Disposal removes the child entity and its owned collectors and slots.
The entity registers before authored setup, as the kernel requires parents to
register before children. The batch stays inactive while sites initialize.
`beginMount` remembers writes from later sites and child setup; `activate`
settles those writes only after the sites are ready. Initial module and parent
reads are both checked against a child writing during mount.

An ordinary DOM binding keeps its own site handle even when its first
property read finds no hidden dependency. Empty frames can be reused
sequentially within one application. A later getter may subscribe, so
every evaluation still runs under tracking. The batch binds its stable
`mark` callback on first use. See [creation and ownership](conditionals-and-lists.md)
for the lifetime rules and browser check.

The compiler emits `scope.enterSetup(entity)` for registered components.
The frame records that unfinished entity directly. During recovery the
runtime checks that the registry still holds the same object for the id.
An update uses `scope.enter()` and cannot abandon its mounted entity.
When a scope reuses a build frame, `frame.pass` advances even for two entries
in one synchronous turn. [Socket calls](server.md#websocket-server-functions)
use this to count calls afresh without losing the owner's connections.
Restoring an authored error boundary or recovering a failed commit disposes the
unfinished child even when its existing parent remains mounted. Root setup,
later sibling expressions, nested setup, retry and application isolation have
independent checks in the feature/runtime tests. This uses the existing build
scope recovery rather than adding exception wrappers to generated code.

Compiled component entries share `update` and `dispose` on their prototype.
Each entry keeps its own nodes, id, props cell and field comparison mode.
Runtime consumers call these methods on the entry. Native callables and
host tags retain separate programs. The component runtime tests mount
the same capture twice, dispose one entry and update its surviving sibling.

Top-level compiled components also register root factories. Callable adapters
carry that factory metadata so an authored `mount(host, Component)` entry uses
the same runtime API as the existing compiler. This is covered independently of
the comparison harness's direct root call.

The reference retains a nested function declaration per setup invocation
(`retainFunction`), as compiled setup creates it once. Recreating it on every
render made each nested component a new type, which never settled. This changes
the oracle for every nested function declaration, components or not; it is
recorded in `../decisions.md` (2026-10-25).

The reference recognizes discarded calls to local components through stable
identifier aliases. Each call receives a separate setup instance and immediate
cleanup, including calls from handlers; otherwise `$enter` had no active
instance there. The transform re-analyzes the introduced invocation boundary
before dependency queries. This is test-only and uses no production helpers.

## Rules

- A component is a function used as a JSX tag. `definition()` finds it in the same
  module or across imports.
- Any tag expression works:
  - `<Box>`;
  - member tags `<UI.Box>`, which the old compiler rejected;
  - dynamic tags (`<Tag>` where `Tag` is state or a prop).
- `const Kept = Item; <Kept />` works. Reading `Item` as a value gives its callable
  adapter, so a tag takes the fast `createCompiledValue` only when its own name was
  declared with the function (`declaredWithFunction`). Any other name takes
  `createComponentValue`, which unwraps the adapter.
- **Props are one object.** An extra prop the component does not declare is valid
  and simply unused; the old compiler rejected it. Spread props work.
- **One props object, as in plain JavaScript** (`../decisions.md`, 2026-11-16). A component used as
  a tag receives exactly one argument: `function Count(props)` reads `props.value`, and
  `function Count({ value })` destructures it. The old compiler's positional props gave each
  parameter the prop of its name (`function Row(item, sfx)`), which JavaScript and TypeScript do
  not do. Code written that way reads wrong here without failing, so `features/props/parameters.ts`
  makes two forms compile errors:
  - a parameter after the first, on a function used as a tag: it is always `undefined`;
  - the whole props object shown as text (`function Count(value)` with `{value}`), which shows
    "[object Object]". Only when the function is never called directly, its parameter is never
    reassigned, and nothing outside the program can call it, since a direct call may pass a string.

  A capitalized function that is only called (`items.map(Row)`, `Label('x', 2)`) is a plain
  function and may take any parameters.
- Each prop is a `Prop` node in the child (`state-and-derived.md`). It is reactive
  when the parent's expression is.
- Children and named slots are plans passed to the child. Render callbacks
  (`render={item => <Row/>}`) are functions that return a plan. Slots are lowered to props
  ("Slots", below); until 2026-11-11 the compiler had none, and `<slot>` was emitted as an
  element while the caller's content went unread.
- A component that returns different JSX on different paths gets a `Conditional`
  at its root (`conditionals-and-lists.md`).

## Keys

The optional fifth argument of `createCompiledValue` records a compiler proof
that a call has stable outer nodes. An indexed child site can use the
element or the first marker of a root conditional as its start. A list row
can also reuse the end marker. The active branch can change shape.
The ordinary component mount, child id, prop receiver, tracked reads and
unregistration still run. A cached native program or installed component hooks
disable the shortcut. A key or component change disposes the old entry.

With an explicit key first and no spreads, further keys, `__proto__` or
`suspend`, `createKeyedComponent` receives the key separately. Children still
evaluate after attributes. This builds the forwarded props once. The normal
receiver compares whole props objects if the child can observe their identity.
If both calls prove that only named fields are visible, the receiver's existing
field comparisons and mutation checks suffice. Only simple destructuring of
explicit own properties with no `arguments` access qualifies. Otherwise
`sameProps` preserves the last equivalent object.

With that same proof and a single forwarded property, `createKeyedField`
captures its name and evaluated value. Each consuming mount creates its
own props object and argument array. A later call with the same field
can skip delivery only if the value is the same under `Object.is` and
the mutation clock has not advanced since the start of the previous
successful delivery. Otherwise it updates that private object and runs
the regular receiver, preserving in-place edits and local overrides.
An interrupted delivery cannot authorize a skip. A change to a whole
props object or a direct argument list goes through normal delivery.
An equivalent retained general object stays general, so future field
updates cannot overwrite an authored argument. Component hooks and native
programs receive full objects.

Keep anonymous functions, arrows and anonymous classes in the original
object literal. Moving one into a function argument loses its inferred
property name. This applies to the key too. A class static initializer
can read `this.name` before the call, so filling in the name later would
already be too late.

A module-level component is defined with a key, `defineComponent(App, "./App.tsx#App")`
(`core/emit/component-key.ts`, in core because the emitter and the hot feature both use it). The key is the root id `mount()` gives it, and what hot
replacement matches a new definition by after an edit (`project.md`, "Hot replacement"). So it is
a name, never an offset:

- `function Card() {}` and `const Card = () => …` (through parentheses) are `#Card`;
- `export default () => …` is `#default`;
- only a component with no name at all (`{ Card: () => … }`) falls back to its offset.

Until 2026-11-12 a function expression was keyed by its offset, which any edit above it moved.

## Slots

Lowercase `<slot>` is compiler syntax, never an element (the user, 2026-11-11: "just slot not
web component"). `features/slots/lower.ts` lowers it to props in the parse stage, so every later
stage sees ordinary JSX and props, and slot content gets the same tracking, rows and delivery:

- `<slot />` shows the caller's unmarked content, the `children` prop. `<slot name="x" />` shows the
  content marked `slot="x"`, the prop `slot:x`. The key is added to the component's props pattern
  (or a pattern is given to a component with no props), so it is a prop like any other and stays
  out of `...rest`. No authored prop can be named `slot:x`, and an element never takes one as an
  attribute (`runtime/src/dom-props.ts`), even when a slot component spreads its props.
- A placeholder's own children are its fallback, shown while the slot's value is `undefined`, as a
  default parameter is. `{false}` is content that shows nothing; `{undefined}` shows the fallback.
- A direct child of a component call marked `slot="x"` goes to `slot:x` in authored order and loses
  the marker, a component child included. So does a direct expression child whose elements, through
  `?:`, `&&`, `||`, `??`, a `.map` callback and a fragment's children, are all marked `x`. Fragments
  matter because a `.auwla` `if`/`else` child lowers to `(test)?<>…</>:<>…</>`; before 2026-11-19
  its marked branches were refused as "not a direct child" (found in Triaxis). Text in such a
  fragment is unmarked content, so it still fails the same-slot check (`slots/lower.test.ts`).
- A placeholder written as a direct child of a component call forwards: its `name` reads the
  enclosing component's slot and its `slot` picks the inner component's. Alone in its group it
  passes `undefined` on, so the inner component's fallback shows.
- A slot may appear more than once, and beside `children`: the same content shows each time.
- Errors: a dynamic or empty name or marker, a marker not on a direct child of a component call, an
  expression child whose elements target different slots, `<slot>` outside a component, props taken
  as anything but a name or an object pattern, and content for a slot that a component of the same
  module does not show, unless its props can pass content on (a name, or `...rest`).

Decided against the old compiler (`docs/slot.md`), which rejected `<slot>` beside `children`, a slot
declared twice and a slot name equal to a prop. Each was a limit of its model: here the default slot
is `children`, rendering content twice works in both compilers and the reference, and a `slot:` key
cannot collide. Its rule that a supplied conditional always counts as content is replaced by
`undefined` meaning absent, which also gives forwarding its meaning. The reference lowers slots with
its own code (`tests/reference/slots.ts`) on its AST, so a shared mistake cannot hide. Cases:
`tests/cases/components.slots.test.ts`, 12 programs in all three modes; errors and the props rewrite
in `features/slots/lower.test.ts`. The old `tests/r50-component-slots.test.ts` behaviour test
passes through the acceptance switch.

## Instance ids

A component used twice puts its markup on the page twice, so an id written in it as text repeats,
and the second copy's `<label for>` points at the first copy's input. `$id()` gives each use of a
component its own id, which the author writes where it belongs (FINALIZE N6, 2026-11-29):

```tsx
function Field(props) {
  const input = $id();
  const hint = $id();
  return <p><label for={input}>{props.label}</label><input id={input} aria-describedby={hint} /><small id={hint}>…</small></p>;
}
```

- **Opt-in.** Ids written as text are never renamed. An automatic rewrite of ids the component
  refers to was built and reverted the same day: it silently broke author code and CSS that select
  the id by name (`querySelector('#new-task')` in the task-board example), so the author decides.
- **Value:** `instanceId(<instance id>, n)` (`runtime/src/instance-id.ts`), `n` the call's order in
  the component, hashed to `aw` + base 36: valid in HTML and in a CSS selector without escaping.
- **Same on the server and in the browser.** The instance id is the component's place in the tree:
  its owner's id and its number among that owner's components (`root/c0/c1`). Each owner numbers its
  own children, per application runtime (`childId` in `runtime/src/components.ts`; the count lives
  on the owner's entity). Until 2026-11-29 one counter served the whole process, so a server gave a
  component another id on every request and the browser yet another; that is fixed for every use of
  instance ids, not only `$id()`.
- **Rows.** A row component is an instance like any other, so each row gets its own ids, and a row
  added later gets new ones. Inline row markup (`items.map((item) => <li>…</li>)`) is not a
  component; a row that needs ids is written as one.
- **Rules**, each a compile error with what to write instead: `$id` used as a value, given
  arguments, called inside an expression rather than as a declaration's whole initializer, at the
  top of a module, or in a function inside the component (a handler or a `.map` callback, which can
  run many times for one instance). A module that declares or assigns its own `$id` has an ordinary
  function, as with `$snapshot`.
- The id is a constant: the analysis reads nothing in the call (`core/graph/inputs.ts`), so using it
  adds no computation and no update work. Also usable in `.auwla` files (`const id = $id();`).

## Inputs and outputs

- In: `Resolved`, linked summaries for imported components (`linking.md`).
- Out: `ComponentCall` regions; `Prop` nodes for each component.

## Cases to test

In `packages/compiler/tests/cases/components.test.ts`.

The old compiler rejects both:

- `<UI.Box>`, a member tag;
- `<Child a={1} b={2} />` where `Child` does not declare `b`.

The current component comparisons pass on the compiler, including five
new direct-call/import, nested-owner, parameter-pattern and independent-slot
cases. All 64 state/derived comparisons also pass, including deferred prop and
keyed-override cases. Native regressions and unchanged benchmark-fixture checks
cover observations that do not depend on the reference, including the ownership,
initial-render, symbol/key-order and namespace boundaries above. The broad CI
audit and the unmet performance gate are tracked in `../status.md`.

Six `complex JSX:` cases combine state with fragments, render callbacks, JSX stored
in variables, helper-produced JSX, nested arrays, conditional nodes, spread props,
class-backed keyed rows, and dynamic component tags. Explicit checks verify text,
tag changes, keyed order and retained DOM after row edits/reordering/insertion.
Three pass on the old compiler and three fail:

| Case | Expected | Old compiler result |
| --- | --- | --- |
| `complex JSX: render callbacks combine fragments module state and local state` | Call `render(value)` and update its fragment with module/local changes | Rejects JSX prop `render` as "not rendered by the callee", although the callee calls it |
| `complex JSX: spread props carry class values and setter callbacks to children` | A child callback invokes the setter and changes `A:1` to `A:2` | Keeps showing `A:1` |
| `complex JSX: keyed class-backed rows retain local state through reordering and insertion` | Editing row `a` changes it from `a:v1` to `a:v2`, then state and DOM survive reorder/insert | First edit leaves `a:v1`; later old-compiler steps are not reached |

The reference passes all six. Five have both generated versions in `tests/out/`;
the render-callback rejection has its reference output and the diagnostic above,
with no old compiled module. All three failures must pass on the compiler.
Class/accessor rules, cases and reference snapshot details are on
`state-and-derived.md`.

Six further cases check rest-prop forwarding with explicit spread overrides,
dynamic native tags, stateful member tags, distinct same-name factory components,
recursive components with per-node state/remount, and recursive JSX helpers.
All six pass the reference. The old compiler passes rest-prop forwarding, native
tag switching and the recursive component; three cases fail:

| Case | Expected | Old compiler result |
| --- | --- | --- |
| `tag patterns: member components preserve their own local state` | `<Panels.Counter>` keeps edits across unrelated parent updates | Rejects `Panels` as containing JSX but not being a plain function |
| `tag patterns: distinct components with the same name do not share local state` | Switching between factory-created `Counter` functions resets each mount's state | Rejects dynamic `Tag` as having no finite string or linked-component candidates |
| `recursive patterns: recursive JSX helpers update nested arrays and replacement branches` | Native recursion renders `AB`, `ABB`, `ABBC`, then `D` | Compilation does not finish; repeated isolated runs exceed the 15,000 ms guard |

The last fixture has `compileTimeoutMs: 15000`: a synchronous compiler loop cannot
be interrupted by Bun's in-process test timer. This is a diagnostic deadline, not
a benchmark or an expected failure. The original unbounded run was stopped, and
the fixture source/assertions remain intact. All three failures must pass on the
rewrite. The three passing cases have both outputs; the failures have reference
output plus rejection/timeout diagnostics, with no compiled module.

Two assertions also caught reference bugs. Capitalized object-property functions
with JSX block bodies now receive component slots; previously a member component
reset on every render. Authored component calls now match function identity as
well as site/position/key, so different functions named `Counter` do not share
state. Synthesized presentation callbacks retain their established policy slots
as their parent closures are refreshed. Cases and fixes are in
`tests/reference/transform.ts` and `tests/reference/runtime.ts`.

## Open questions

- Which component forms does the old compiler support that are not listed here
  (`page(...)`, presentation components)? Port each with a test.
- Extend the generated combinations with recursive trees, nested slots, native
  callbacks, computed members and changing captured values. The current component
  generator covers named/member/factory tags, keyed state, spread/explicit props,
  enumerable symbols, rest-key order, reordering, row removal, and custom markup
  consumed independently in HTML and SVG.
- Expand locally declared component, computed-member and factory combinations;
  the current cases do not establish every callable/tag pattern.
