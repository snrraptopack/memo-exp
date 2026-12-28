# `@auwla/events`

Zero-dependency, tree-shakeable event modifier runtime for Auwla (`.auwla` / JSX+),
and standalone modifier utilities for TypeScript/JavaScript.

This package documents **implemented behavior** (spec revision 13, DX-53).

---

## How `@event` and `@auwla/events` work together

In `.auwla` files, `@event` is a compiler target handled by `@auwla/jsx-plus`:

1. **Pure inline path (0 bytes imported from `@auwla/events`):**
   Plain `@event` handlers and basic inline modifiers (`.prevent`, `.stop`,
   `.stopImmediate`, `.self`, `.ctrl`, `.shift`, `.alt`, `.meta`, `.exact`,
   key/mouse guards, `.if(...)`) compile directly to ordinary JSX `onEvent={...}`
   with no runtime import.
2. **Runtime modifier path (tree-shaken per modifier):**
   Timing, lifecycle, action, selector, and listener-option modifiers
   (`.debounce`, `.throttle`, `.cooldown`, `.delay`, `.once`, `.outside`, `.log`,
   `.emit`, `.flag`, `.sel`, `.closest`, `.mod`, `.key`, `.capture`, `.passive`)
   automatically import only the used helpers from `@auwla/events` and attach via
   `on(...)` (on HTML/SVG elements) or `pipe(...)` (on components).
3. **Lexical scope shadowing (DX-53):**
   If a function or modifier with the same name exists in lexical scope (local
   declaration, parameter, or import), **your in-scope binding wins** over the
   built-in helper from `@auwla/events`.

Every module in `@auwla/events` is built with `preserveModules: true` and
`"sideEffects": false`, so using `.debounce` never bundles `.throttle`, `.flag`,
`.emit`, or `.outside`.

---

## `.auwla` Usage Guide

### 1. Handler forms

```auwla
// Inline lazy expression (runs on each accepted event)
<button @click={count++}>"Count: {count}"</button>
<button @click=(count += 10)>"+10"</button>

// Call expression (invoked on each event; its return value is NOT invoked)
<button @click={save()}>"Save"</button>
<button @click={await saveAsync()}>"Save async"</button>

// Function reference (called with `event`)
<button @click=save>"Save"</button>
<button @click={save}>"Save"</button>

// Member reference (preserves receiver `this = store`, read freshly at event time)
<button @click={store.save}>"Save"</button>
<button @click={store?.save}>"Maybe save"</button>

// Explicit arrow or function expression (contextually typed `event` & `currentTarget`)
<button @click={(e) => inspect(e.clientX, e.currentTarget)}>"Inspect"</button>

// Implicit `$event` in inline expressions (never shadows an ordinary `e` variable)
<input @input={query = $event.currentTarget.value} />

// Modifier-only attribute (no handler value required)
<form @submit.prevent>
  <button type="submit">"Submit"</button>
</form>
```

### 2. Modifier execution order

Modifiers always execute **strictly left to right**:

```auwla
// Checks `target === currentTarget` FIRST; child clicks do NOT call preventDefault()
<div @click.self.prevent={open()}>...</div>

// Calls preventDefault() FIRST; then ignores child clicks
<div @click.prevent.self={open()}>...</div>

// Prevents native form submission synchronously at dispatch time, then debounces save()
<form @submit.prevent.debounce(300)={save()}>...</form>

// Only consumes `.once` after the Enter key is actually pressed
<input @keydown.enter.once={submit()} />

// Runs `.if(enabled)` AFTER the 300ms debounce timer fires
<button @click.debounce(300).if(enabled)={save()}>"Save"</button>
```

### 3. Basic inline modifiers (zero runtime import)

| Modifier | Compiled behavior | Example |
| --- | --- | --- |
| `.prevent` | Calls `event.preventDefault()` | `<form @submit.prevent={save()}>` |
| `.stop` | Calls `event.stopPropagation()` | `<button @click.stop={select()}>` |
| `.stopImmediate` | Calls `event.stopImmediatePropagation()` | `<button @click.stopImmediate={halt()}>` |
| `.self` | Passes only when `event.target === event.currentTarget` | `<div @click.self={close()}>` |
| `.ctrl` / `.shift` / `.alt` / `.meta` | Requires that system modifier key | `<button @click.shift={selectRange()}>` |
| `.exact` | Rejects any unlisted system modifier key (works with `.ctrl`/`.shift`/`.alt`/`.meta`/`.mod`) | `<button @click.ctrl.exact={copy()}>` |
| `.enter` / `.esc` / `.escape` / `.tab` / `.space` / `.backspace` / `.delete` / `.up` / `.down` | Matches `event.key` (`'Enter'`, `'Escape'`, `'Tab'`, `' '`/`'Spacebar'`, `'Backspace'`, `'Delete'`, `'ArrowUp'`, `'ArrowDown'`) | `<input @keydown.enter={submit()} @keydown.esc={cancel()} />` |
| `.left` / `.right` / `.middle` | On `keydown`/`keyup`/`keypress`: `.left` = `'ArrowLeft'`, `.right` = `'ArrowRight'`. On mouse/pointer events: `event.button` `0`, `2`, `1`. | `<input @keydown.left={prev()} />` / `<div @mousedown.right={openMenu()} />` |
| `.if(condition)` | Evaluates `condition` at event time (may read reactive state and `$event`); stops the chain if falsy | `<button @click.if(enabled && !busy)={save()}>` |

### 4. Built-in runtime modifiers (`@auwla/events`)

Auto-imported automatically when used (unless shadowed in scope):

| Modifier | Arguments & defaults | Behavior |
| --- | --- | --- |
| `.debounce(wait, options?)` | `wait = 250` (ms, static or reactive), `options?: { leading?: boolean; trailing?: boolean; maxWait?: number }` | Trailing debounce by default (`leading: false, trailing: true`). Pending timers cancel automatically on unmount / branch hide / row removal. |
| `.throttle(wait, options?)` | `wait = 250`, `options?: { leading?: boolean; trailing?: boolean }` | Fires at most once per `wait` ms (`leading: true, trailing: true` by default). Cancels pending trailing timer on unmount. |
| `.cooldown(wait)` | `wait = 250` | Leading-edge lock: runs immediately, ignores further events for `wait` ms (no trailing call). Cancels timer on unmount. |
| `.delay(wait)` | `wait = 0` | Delays each accepted event by `wait` ms. Cancels all pending timers on unmount. |
| `.once` | none | Runs at most once when reached in the chain; immediately detaches the native DOM listener without cancelling downstream timers (e.g. `.once.debounce(300)` still finishes). |
| `.outside` | none | Listens on `ownerDocument` (capture phase by default) and fires only for events outside the element (supports Shadow DOM via `composedPath()`). Because it uses capture phase, an opening click that mounts a menu does not immediately close it. |
| `.capture` | none | Registers the native listener with `{ capture: true }` (and removes it with `capture: true` on cleanup). |
| `.passive` | none | Registers the native listener with `{ passive: true }`. |
| `.log(...args)` | optional args | **Always logs** via `console.log` in both development and production (DX-53). No args logs the event; dynamic expressions evaluate fresh values at event time. |
| `.emit(name, detail?, options?)` | `name: string`, optional `detail`, optional `{ bubbles?, cancelable?, composed? }` | Dispatches a bubbling, cancelable `CustomEvent` from the element. Dynamic arguments evaluate fresh values at event time. |
| `.flag(className, duration?)` | `className: string`, optional `duration?: number` (ms) | Adds `className` to the element while the handler (or its returned `Promise`) executes, and for `duration` ms after it. Several classes can be given at once (`"busy opacity-50"`). Overlapping calls are reference-counted; cleans up timers and class on unmount. |
| `.sel(selector)` | `selector: string` | Passes only when `event.target` itself matches `selector` (`Element.prototype.matches`). |
| `.closest(selector)` | `selector: string` | Passes when `event.target.closest(selector)` matches an ancestor **inside the owning element**. |
| `.mod` | none | Requires `metaKey` on macOS/iOS and `ctrlKey` elsewhere (SSR-safe). |
| `.key(...keys)` | one or more `string` keys | Passes when `event.key` matches any of the given strings (`@keydown.mod.key("s", "S").prevent={save()}`). |

#### Real-world `.auwla` examples

```auwla
// Search input with reactive debounce delay and existing ref
let input: HTMLInputElement | undefined;
let delayMs = 300;
let query = "";

<input
  ref={input}
  @input.debounce(delayMs)={(ev) => {
    query = (ev.target as HTMLInputElement).value;
  }}
  @keydown.esc={query = ""}
/>

// Dropdown menu that closes on outside click or Escape
if (open) {
  <div class="menu" @click.outside={open = false}>
    <button @click.emit("picked", item).flag("saving")={save(item)}>
      item.label
    </button>
  </div>
}

// Multiple listeners for the same event on one element (both fire in order)
<button @click.shift={selectRange()} @click.ctrl={toggleItem()}>
  "Select"
</button>

// Component prop with runtime modifier (maps `@search` -> `onSearch`, bound to SearchBox's lifecycle)
function SearchBox(props: { onSearch?: (query: string) => void }) {
  return <input @input={props.onSearch?.($event.currentTarget.value)} />;
}

<SearchBox @search.debounce(250)={(query) => runSearch(query)} />
```

### 5. Using `@event` on Components vs DOM Elements

On **uppercase component tags** (`<SearchBox />`, `<Button />`), there is no DOM
element to call `addEventListener` on — `@search` simply passes the ordinary
`onSearch` callback prop:

- `<SearchBox @search={runSearch()} />` compiles to `<SearchBox onSearch={() => { runSearch(); }} />`.
- `<SearchBox @search.debounce(250)={(q) => runSearch(q)} />` compiles to
  `<SearchBox onSearch={pipe("search", (q) => runSearch(q), [debounce(250)])} />`.
- Both DOM `Event` callbacks (`onClick?: (e: MouseEvent) => void`) and custom
  payload callbacks (`onSearch?: (query: string) => void`) work with `pipe(...)`.
- DOM-only listener modifiers (`.capture`, `.passive`, `.outside`) cannot be used
  on components and report `JPX1019`.
- **Lifecycle & prop updates:** `pipe(...)` tags its returned function with
  `Symbol.for('auwla.eventPipe')`, which `@auwla/runtime` binds to that child
  component instance. Sibling prop updates (e.g. changing `label` on
  `<Card label={label} @select.debounce(250)={...} />`) refresh the handler
  closure **without** resetting active debounce/throttle/cooldown/`once` timers,
  and unmounting `<Card>` (including hiding its `if` branch or removing its `for`
  row) cancels pending timers immediately.

### 6. Delayed handlers and `currentTarget`

The browser sets `event.currentTarget` back to `null` when it has finished dispatching. A handler
that `.debounce`, `.throttle` or `.delay` runs later still finds the element there, so this works:

```auwla
<input @input.debounce(300)={query = $event.currentTarget.value} />
```

It is there until the handler returns. After an `await` in the handler it is `null` again, as in
any handler, so read what you need first.

### 7. Modifiers in a list

A row's listener stays when the row gets a new item, with its running timers and its used-up
`.once`. The handler and the modifiers' arguments (`.debounce(item.wait)`, `.if(item.ready)`,
`.emit("picked", item)`) always read the newest item.

A modifier of your own is kept while its arguments are the same. When they change
(`.confirmAction("Delete " + item.name)`), its `onCleanup` callbacks run and it is made again with
the new ones. A function written in the arguments is new on every render of the row.

---

## Custom Modifiers, Typing & Editor Autocompletion

Any modifier name bound in lexical scope resolves directly to your binding — including
overriding built-in `@auwla/events` names such as `log` or `debounce` (DX-53):

- `.requireAuth` (without parentheses) passes `requireAuth` directly as an `EventModifier`.
- `.confirmAction("Delete?")` (with parentheses) calls `confirmAction("Delete?")`, which must return an `EventModifier`.

```auwla
import { compose, debounce, type EventModifier } from '@auwla/events';

// 1. Zero-argument custom modifier
const requireAuth: EventModifier = (next) => (event) => {
  if (isSignedIn()) return next(event);
};

// 2. Parameterized custom modifier
function confirmAction(message: string): EventModifier {
  return (next) => (event) => {
    if (window.confirm(message)) return next(event);
  };
}

// 3. Reusable composed modifier
const safeSearch = compose(debounce(300), requireAuth);

// 4. Shadowing a built-in modifier in a component's scope
function AuditPanel() {
  function log(action: string): EventModifier {
    return (next) => (event) => {
      auditTrail.push(action);
      return next(event);
    };
  }

  // Calls the local `log`, NOT `@auwla/events`'s `log`
  return (
    <button @click.requireAuth.confirmAction("Delete item?").log("delete")={remove()}>
      "Delete"
    </button>
  );
}
```

### How TypeScript 7.1 & VS Code support `@event`

- **Full type-checking on custom modifiers:** `requireAuth` and `confirmAction(...)`
  are copied verbatim into the normalized TSX and checked against
  `ModifierInput<ElementEvent<Event, Element>>`. Passing a non-modifier (e.g.
  `const bad = 123` in `@click.bad`) or wrong argument types (`@click.confirmAction(42)`)
  reports TypeScript errors directly at the authored span.
- **Hover, go-to-definition, and rename:** work on both bare (`.requireAuth`) and
  parameterized (`.confirmAction(...)`) custom modifiers, as well as shadowed
  built-in names (local `log`). Built-in unshadowed modifiers (`.prevent`, `.debounce`,
  `.outside`, …) show inline markdown hover docs via `@auwla/jsx-plus/editor/events`.
- **Autocompletion right after `@` and `.`:**
  - Typing `<button @` suggests common DOM event names (`click`, `input`, `keydown`, `submit`, …).
  - Typing `<button @click.` or `<button @click.prevent.` suggests **both**:
    1. Context-aware built-in modifiers (with snippets like `debounce(250)` and `if(condition)`,
       filtered for keyboard vs mouse events, component vs DOM tags, and order/conflict rules), via
       `@auwla/jsx-plus/editor/events` (wired into `packages/editor-vscode`).
    2. Your in-scope and auto-importable custom modifiers (`requireAuth`, `confirmAction`,
       `safeSearch`) via TypeScript 7.1's content mapper, including right after the trailing dot.
- **Typed `event` and `currentTarget`:** both `(ev) => ...` and `$event` are
  contextually typed from the event name and HTML/SVG tag (e.g. `HTMLInputElement`
  on `<input @input.debounce(200)={(ev) => ...} />` and `PointerEvent` on
  `<button @click.prevent={(ev) => ...} />`).

---

## Lifecycle, Refs, and SSR

- **Synchronous mount on DOM elements:** `on()` returns a ref callback tagged with
  `Symbol.for('auwla.refAssign')`. `@auwla/runtime`'s `mountRef` runs it eagerly and
  synchronously during element creation (matching native `onClick` timing).
- **Existing `ref` merging:** If an element already has `ref={el}`, `ref=el`, `ref=(el)`,
  or `ref={[a, b]}`, `@auwla/jsx-plus` merges them into `ref={[existingRef, on(...)]}`.
- **Fine-grained teardown:** On DOM elements, listeners and pending timers are disposed
  when that exact component, `if` branch, or `for` row unmounts. Moving a keyed `for`
  row preserves its element and pending timers.
- **Component props:** Runtime modifiers on component tags (`<Card @select.debounce(200)={...} />`)
  wrap the prop via `pipe(...)` and register teardown with `$cleanup` on the owning component.
- **SSR:** Server rendering skips `mountRef`, so no DOM listeners or timers are created on
  the server.

---

## Compile Diagnostics

| Code | Cause |
| --- | --- |
| `JPX1016` | Malformed `@event` syntax: missing event name (`@=`), trailing `.`, unclosed `(`, unexpected args on a no-arg modifier (`.prevent(1)`), missing condition in `.if()`, string handler (`@click="count++"`), or `@click` with neither modifiers nor a handler |
| `JPX1017` | `.passive` combined with `.prevent` on the same event |
| `JPX1018` | Dispatch-time modifier (`.prevent`, `.stop`, `.stopImmediate`) placed after a timing modifier (`.debounce`, `.throttle`, `.cooldown`, `.delay`) |
| `JPX1019` | DOM-only listener modifier (`.capture`, `.passive`, `.outside`) used on a component tag |

---

## Standalone TypeScript / JavaScript API

`@auwla/events` can also be used directly in `.ts` / `.tsx` files:

```ts
import { on, pipe, compose, debounce, throttle, cooldown, delay, once, log, emit, flag, when, sel, closest, mod, key } from '@auwla/events';

// Attach to any DOM element (returns a disposer function)
const dispose = on(
  'click',
  (event) => { console.log(event.clientX); },
  [debounce(200), flag('busy')],
  { capture: false },
)(button);

// Later: removes listener and cancels pending timers / classes
dispose();

// Wrap a plain callback with optional cleanup registration
const onSearch = pipe('search', runSearch, [debounce(250)], (disposer) => $cleanup(disposer));
```

### Exported functions

- **Core:** `on`, `pipe`, `compose`
- **Timing:** `debounce`, `throttle`, `cooldown`, `delay`
- **Lifecycle:** `once`
- **Actions:** `log`, `emit`, `flag` (plus compiler event-time helpers `logLazy`, `emitLazy`, `flagLazy`)
- **Guards:** `when`, `sel`, `closest`, `mod`, `isMac`, `key` (plus compiler event-time helpers `selLazy`, `closestLazy`, `keyLazy`)

### Exported types

`EventHandler`, `BivariantEventHandler`, `EventModifier`, `GenericEventModifier`,
`ModifierInput`, `ModifierContext`, `ListenerOptions`, `EventFor`, `ElementEvent`,
`TagElement`, `Duration`, `DebounceOptions`, `ThrottleOptions`, `EmitOptions`.
