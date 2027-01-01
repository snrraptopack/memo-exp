# Events and modifiers (`@event`)

0.1-draft, revision 17 (DX-53). Status: implemented profile in `packages/jsx-plus`
with runtime helpers in `packages/events` (`@auwla/events`).

`@event` establishes an event context in `.auwla` markup. Ordinary JSX `onClick={handler}`
attributes remain available and keep their existing eager evaluation rules.

## Grammar (G-EVENT)

Inside an opening tag (at top-level attribute position, outside `{...}`), an attribute
starting with `@` is an event attribute:

```ebnf
EventAttribute ::= "@" EventName Modifier* ("=" ExtendedAttributeValue)?
EventName      ::= HostIdentifier ("-" HostIdentifier)*
Modifier       ::= "." ModifierName ("(" ModifierArgs ")")?
ModifierName   ::= HostIdentifier
ModifierArgs   ::= HostAssignmentExpression ("," HostAssignmentExpression)*
```

- `EventName` is a DOM event name (`click`, `keydown`, `submit`, `pointerdown`, `my-event`,
  or camelCase such as `keyDown`) or a component callback name (`select`, `pick`).
- `Modifier` chains run left to right after `EventName`, with optional parenthesized host
  argument lists (`debounce(300)`, `if(enabled)`, `log("saved", count)`, `emit("picked", item)`).
- `ExtendedAttributeValue` accepts `{ expression }`, `( expression )` or a single bare
  host identifier (`@click=save`), following G-ATTR. A quoted string value (`@click="run()"`)
  is rejected (JPX1016).
- An event attribute with at least one modifier may omit `=value` (`<form @submit.prevent>`
  or `<button @click.stop.log("clicked")>`). An event attribute with no modifiers and no value
  (`<button @click />`) is JPX1016.
- `@` outside opening tags (such as TypeScript decorators) is untouched.

## Handler forms (S-EVENT-VALUE)

| Form | Meaning |
| --- | --- |
| `@submit.prevent` | Run modifiers only; no handler call |
| `@click={save}` / `@click=save` | Call `save(event)` on each accepted event. A function without parameters is accepted too, with modifiers and beside `bind` as without (`@submit.prevent=add`) |
| `@click={obj.save}` / `@click={obj?.save}` | Call `obj.save(event)` / `obj?.save?.(event)` preserving receiver `obj` at event time |
| `@click={(e) => save(e)}` / `@click={function (e) { ... }}` | Call the authored function with `event` |
| `@click={count++}` / `@click={save()}` / `@click={makeHandler()}` | Evaluate the expression lazily on each accepted event; never implicitly invoke its return value |
| `@click={await save()}` | Wrap in an `async` handler when top-level `await` appears outside nested functions |
| `@click={a = 1; b = 2}` / `@click={if (ready) save()}` | Run the statements as the handler's body, with or without runtime modifiers, and `async` when one of them awaits. Only a single expression hands its value on, which `.flag(...)` waits for |

Inline expressions may read `$event` to access the typed event object without shadowing an
ordinary `e` binding in scope (`<input @input={query = $event.currentTarget.value} />`).
The parameter is named `$event` only when the expression references `$event`.

## Event names and targets (S-EVENT-TARGET)

- `@event` maps to `on` + capitalized event name (`@click` -> `onClick`, `@keydown` -> `onKeydown`,
  `@doubleclick` -> `onDoubleClick`) when lowered to a JSX event prop.
- On an intrinsic HTML/SVG element:
  - A single `@event` with no runtime modifiers or listener options lowers directly to `onEvent={...}`
    with **zero** imports from `@auwla/events`, keeping the compiler's fast listener paths.
  - An `@event` using runtime modifiers, listener options (`.capture`, `.passive`, `.outside`), or
    multiple `@event` attributes of the same event name on one element attaches via `@auwla/events`'s
    `on(...)` eager element ref, merging cleanly with any authored `ref` attribute.
- On a component (`<Card @select.debounce(200)={pick()} />`):
  - Passes `onSelect={...}` as an ordinary prop (matching `onEvent` callback conventions).
  - Runtime modifiers wrap the prop handler with `@auwla/events`'s `pipe(...)` (accepting
    both DOM `Event` and custom non-DOM callback payloads such as `(query: string) => void`)
    and register teardown through `$cleanup` on the enclosing component.
  - DOM-only listener modifiers (`.capture`, `.passive`, `.outside`) on a component are JPX1019.

## Modifier categories and order (S-EVENT-MOD)

Modifiers execute strictly **left to right** (`@click.self.prevent` tests `self` before calling
`preventDefault()`; `@click.prevent.self` calls `preventDefault()` first).

A chain mounts once with its element or component and lives as long as it. When a list row renders
again with a new item, the mounted chain keeps its timers and its used-up `.once`, and its handler
and modifier arguments read the new item (`refreshRef`, `../../wiki/compiler/refs.md`). A handler
that a timing modifier runs after the dispatch finds its element in `$event.currentTarget`.

A modifier's arguments cannot `await` (JPX1016): a modifier decides while the event is handled.

### Basic inline modifiers (compiled inline, zero runtime import)

| Group | Modifiers | Compiled behavior |
| --- | --- | --- |
| Dispatch effects | `.prevent`, `.stop`, `.stopImmediate` | `preventDefault()`, `stopPropagation()`, `stopImmediatePropagation()` |
| Target guard | `.self` | `if (event.target !== event.currentTarget) return;` |
| System keys | `.ctrl`, `.shift`, `.alt`, `.meta`, `.exact` | Require listed system keys; `.exact` rejects unlisted system keys |
| Keyboard keys | `.enter`, `.esc` / `.escape`, `.tab`, `.space`, `.backspace`, `.delete`, `.up`, `.down` | Match `event.key` |
| Context-aware | `.left`, `.right`, `.middle` | On `keydown`/`keyup`/`keypress`: `.left` = `ArrowLeft`, `.right` = `ArrowRight`. Otherwise mouse buttons `0`, `2`, `1`. |
| Conditional guard | `.if(condition)` | Evaluates `condition` at event time; stops chain if falsy. In a chain with runtime modifiers it is `@auwla/events`'s `when(...)` |
| Listener options | `.capture`, `.passive` | Native `addEventListener` options (attached via `on(...)`) |

### Runtime modifiers (`@auwla/events`, auto-imported unless shadowed in scope)

Per DX-53, these modifiers are functions exported from `@auwla/events`. The compiler imports
them automatically (aliased at the end of the module) only when used and **not** shadowed by
a binding of the same name in lexical scope. Any function or modifier of that name in lexical
scope wins.

| Modifier | Behavior |
| --- | --- |
| `.debounce(wait = 250, options?)` | Debounces trailing (and optional `leading`/`maxWait`) calls; cancels pending timer on unmount |
| `.throttle(wait = 250, options?)` | Throttles with `leading: true, trailing: true` by default; cancels pending timer on unmount |
| `.cooldown(wait = 250)` | Leading-edge lock: runs once, ignores further events until `wait` ms pass; cancels timer on unmount |
| `.delay(wait = 0)` | Delays each accepted event by `wait` ms; cancels all pending timers on unmount |
| `.once` | Runs at most once when reached in the chain; detaches native DOM listener without cancelling downstream timers |
| `.outside` | Listens on `ownerDocument` (capture phase by default) and passes events whose target/composedPath is outside the element |
| `.log(...args)` | Always logs via `console.log` in development and production (DX-53). No args logs `event`; expressions evaluate at event time |
| `.emit(name, detail?, options?)` | Dispatches a bubbling, cancelable `CustomEvent` from the element; expressions evaluate at event time |
| `.flag(className, duration?)` | Adds `className` while the handler (or its returned Promise) runs, and for `duration` ms after it; several classes are separated by spaces; cleans up on unmount |
| `.sel(selector)` | Passes when `event.target` is an `Element` matching `selector` |
| `.closest(selector)` | Passes when `event.target` has an ancestor matching `selector` within the owning element |
| `.mod` | Platform primary modifier (`metaKey` on macOS/iOS, `ctrlKey` elsewhere) |
| `.key(...keys)` | Passes when `event.key` matches one of `keys` |

### Custom modifiers in scope

Any modifier whose name is bound in lexical scope (including any unknown modifier name such as
`.confirm("Delete?")` or `.auth`) resolves directly to that binding:

- `.name(a, b)` calls `name(a, b)`, which must return an `EventModifier`. A build emits
  `made(name, a, b)`, which remembers the arguments: a list row's modifier is made again, after its
  cleanup, only when they change. Checking emits the plain call.
- `.name` (without parentheses) passes `name` directly as an `EventModifier`.

```ts
export type EventModifier<E = Event> = (
  next: (event: E) => unknown,
  context: ModifierContext,
) => (event: E) => unknown;
```

## Early errors (D-EVENT)

| Code | Condition |
| --- | --- |
| JPX1016 | Invalid `@event` syntax: missing event name, trailing `.`, unclosed `(`, unexpected/missing modifier args, `await` in modifier args, string value, duplicate component `onEvent`/`@event`, or `@event` with neither modifiers nor value |
| JPX1017 | `.passive` combined with `.prevent` on the same event |
| JPX1018 | Dispatch-time modifier (`.prevent`, `.stop`, `.stopImmediate`) placed after a timing modifier (`.debounce`, `.throttle`, `.cooldown`, `.delay`) |
| JPX1019 | DOM-only listener modifier (`.capture`, `.passive`, `.outside`) used on a component tag |
