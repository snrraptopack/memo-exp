# Event modifiers

In `.auwla` files, `@event` attributes let you attach event listeners with a
composable, left-to-right pipeline of **modifiers** — handling `preventDefault`,
key guards, debouncing, click-outside detection, loading flags, custom events,
and your own reusable middleware right on the element.

Basic modifiers compile straight into plain `onEvent` handlers with **zero
runtime imports**. Stateful and timing modifiers auto-import only the exact
tree-shaken helpers they need from `@auwla/events` and clean up timers and
listeners automatically when the element, branch, row, or component unmounts.

If you are new to DOM events in Auwla, start with [Events](./events.md).

---

## From normal handlers to event modifiers

Before learning the full modifier list, compare how common UI interactions look
with ordinary `onEvent` handlers versus `@event` modifiers.

### 1. Preventing form submission and handling keys

**How you normally write it:**

```tsx
export function QuickNote() {
  let text = '';
  const notes: string[] = [];

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    const trimmed = text.trim();
    if (trimmed === '') return;
    notes.push(trimmed);
    text = '';
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      text = '';
    }
  }

  return (
    <form onSubmit=handleSubmit>
      <input
        value=text
        onInput={(e) => { text = (e.currentTarget as HTMLInputElement).value; }}
        onKeyDown=handleKeyDown
      />
      <button type="submit">"Add"</button>
    </form>
  );
}
```

**With event modifiers:**

```tsx
export function QuickNote() {
  let text = '';
  const notes: string[] = [];

  function addNote() {
    const trimmed = text.trim();
    if (trimmed === '') return;
    notes.push(trimmed);
    text = '';
  }

  return (
    <form @submit.prevent={addNote()}>
      <input
        value=text
        @input={text = $event.currentTarget.value}
        @keydown.esc={text = ''}
      />
      <button type="submit">"Add"</button>
    </form>
  );
}
```

Notice what disappeared:
- `addNote` no longer takes a `SubmitEvent` just to call `event.preventDefault()`.
- `handleKeyDown` is replaced by `@keydown.esc={text = ''}`.
- Inside an inline expression like `@input={text = $event.currentTarget.value}`, Auwla provides the event object implicitly as `$event` — already typed for `<input>`, so `$event.currentTarget` is `HTMLInputElement` with no cast required. (You can also write an explicit arrow function `(e) => ...`; both compile to the same handler.)
- None of `.prevent` or `.esc` imports `@auwla/events` — they compile to inline JavaScript with zero extra bundle weight.

### 2. Debounced search with proper cleanup

**How you normally write it:**

```tsx
export function ProductSearch() {
  let query = '';
  let searched = '';
  let timer: ReturnType<typeof setTimeout> | undefined;

  $cleanup(() => {
    if (timer !== undefined) clearTimeout(timer);
  });

  function handleInput(event: InputEvent) {
    const value = (event.currentTarget as HTMLInputElement).value;
    query = value;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      searched = value;
    }, 300);
  }

  return (
    <section>
      <input value=query onInput=handleInput placeholder="Search products…" />
      <p>"Showing results for: {searched}"</p>
    </section>
  );
}
```

**With event modifiers:**

```tsx
export function ProductSearch() {
  let query = '';
  let searched = '';

  return (
    <section>
      <input
        value=query
        @input={query = $event.currentTarget.value}
        @input.debounce(300)={searched = $event.currentTarget.value}
        placeholder="Search products…"
      />
      <p>"Showing results for: {searched}"</p>
    </section>
  );
}
```

Three things are happening here that are easy to miss or get wrong by hand:
1. **Implicit `$event` is shorthand for `(e) => ...`:** writing an inline expression with `$event` is **identical** to writing an explicit arrow function — Auwla compiles both to the exact same handler, with `currentTarget` typed as `HTMLInputElement`:
   ```tsx
   // Short inline expression using implicit `$event`:
   <input @input.debounce(300)={searched = $event.currentTarget.value} />

   // Exact equivalent using an explicit arrow function:
   <input @input.debounce(300)={(e) => { searched = e.currentTarget.value; }} />
   ```
   Use `$event` for concise one-liners and `(e) => ...` when you prefer a multi-line body or your own parameter name.
2. **Automatic cleanup:** if `ProductSearch` unmounts (or hides inside an `if` branch) while a 300 ms timer is pending, Auwla cancels the timer automatically.
3. **Preserved `$event.currentTarget`:** browsers reset `event.currentTarget` to `null` after dispatch finishes. Auwla's timing modifiers restore `currentTarget` for the duration of your delayed handler, so both `$event.currentTarget.value` and `e.currentTarget.value` work inside `.debounce(300)`.

### 3. Closing a dropdown when clicking outside

**How you normally write it:**

```tsx
export function ActionMenu() {
  let open = false;
  let menuEl: HTMLDivElement | undefined;

  $effect(() => {
    if (!open) return;

    function onDocumentClick(event: MouseEvent) {
      if (menuEl && !menuEl.contains(event.target as Node)) {
        open = false;
      }
    }

    document.addEventListener('click', onDocumentClick, true);
    $cleanup(() => document.removeEventListener('click', onDocumentClick, true));
  });

  return (
    <div>
      <button onClick={() => { open = !open; }}>"Actions"</button>

      if (open) {
        <div ref=menuEl class="menu">
          <button onClick={() => { open = false; }}>"Duplicate"</button>
          <button onClick={() => { open = false; }}>"Archive"</button>
        </div>
      }
    </div>
  );
}
```

**With event modifiers:**

```tsx
export function ActionMenu() {
  let open = false;

  return (
    <div>
      <button @click={open = !open}>"Actions"</button>

      if (open) {
        <div class="menu" @click.outside={open = false}>
          <button @click={open = false}>"Duplicate"</button>
          <button @click={open = false}>"Archive"</button>
        </div>
      }
    </div>
  );
}
```

`.outside` listens on `ownerDocument` in capture phase, handles Shadow DOM via
`composedPath()`, avoids immediately closing from the click that opened the
menu, and removes its document listener the moment `open` becomes `false`.

---

## Handler forms and `$event`

Every `@event` attribute supports the natural ways you express handlers in
TypeScript and `.auwla`:

```tsx
// 1. Inline expression — runs lazily on each accepted event
<button @click={count++}>"Count: {count}"</button>
<button @click=(count += 10)>"+10"</button>

// 2. Call expression — invoked on each event (its return value is NOT called)
<button @click={save()}>"Save"</button>
<button @click={await saveAsync()}>"Save async"</button>

// 3. Function reference — called with the DOM event
<button @click=save>"Save"</button>
<button @click={save}>"Save"</button>

// 4. Method reference — preserves `this = store`, read freshly at event time
<button @click={store.save}>"Save"</button>
<button @click={store?.save}>"Maybe save"</button>

// 5. Explicit arrow — parameter and `currentTarget` are contextually typed
<button @click={(e) => inspect(e.clientX, e.currentTarget)}>"Inspect"</button>

// 6. Implicit `$event` — available in inline expressions without shadowing any local `e`
<input @input={query = $event.currentTarget.value} />

// 7. Modifier-only — no handler required when the modifier does all the work
<form @submit.prevent>
  <button type="submit">"Submit"</button>
</form>
```

### Implicit `$event` vs explicit `(e) => ...`

When you pass an inline expression instead of a function (forms 1, 2, and 6 above),
Auwla wraps it in an event handler automatically and exposes the event object as
`$event`. These two lines compile to the exact same behavior:

```tsx
<input @input.debounce(200)={query = $event.currentTarget.value} />
<input @input.debounce(200)={(e) => { query = e.currentTarget.value; }} />
```

Both `$event` and `e` are contextually typed from the element and event name
(here `InputEvent` with `currentTarget: HTMLInputElement`), and `$event` is named
with a `$` prefix so it never shadows a local `e` or `event` variable in your
component.

### Delayed handlers and `currentTarget`

For `.debounce`, `.throttle`, and `.delay`, Auwla preserves `$event.currentTarget`
(and `e.currentTarget`) while your handler runs synchronously:

```tsx
<input @input.debounce(300)={query = $event.currentTarget.value} />
```

Once your handler suspends at an `await`, `currentTarget` returns to `null` just
like in any browser event listener. Read DOM properties **before** the first `await`:

```tsx
<input
  @input.debounce(300)={async (e) => {
    const value = e.currentTarget.value; // Read before `await`
    results = await searchApi(value);
  }}
/>
```

---

## How modifier order works

Modifiers execute **strictly left to right**, like a pipeline. Each modifier
decides whether to run side effects, filter the event, delay it, or stop the
chain before passing control to the next stage and finally your handler.

Because order is explicit, you never have to guess which modifier "wins":

```tsx
// 1. Check `target === currentTarget` FIRST; child clicks do NOT call preventDefault()
<div @click.self.prevent={open()}>...</div>

// 2. Call preventDefault() FIRST; then ignore child clicks
<div @click.prevent.self={open()}>...</div>

// 3. Prevent native form submit synchronously at dispatch time, THEN debounce save()
<form @submit.prevent.debounce(300)={save()}>...</form>

// 4. Only consume `.once` AFTER the Enter key is actually pressed
<input @keydown.enter.once={submit()} />

// 5. Re-check `enabled` AFTER the 300ms debounce timer fires
<button @click.debounce(300).if(enabled)={save()}>"Save"</button>

// 6. Check `enabled` BEFORE starting the 300ms timer
<button @click.if(enabled).debounce(300)={save()}>"Save"</button>
```

### Catching impossible orders at compile time

Because `event.preventDefault()`, `event.stopPropagation()`, and
`event.stopImmediatePropagation()` only work synchronously during browser
dispatch, placing them **after** a timing modifier (`.debounce`, `.throttle`,
`.cooldown`, or `.delay`) would silently do nothing. Auwla rejects that at
compile time with `JPX1018`:

```tsx
// Compile error [JPX1018]: `.prevent` after `.debounce` runs too late
<form @submit.debounce(300).prevent={save()}>...</form>

// Correct: prevent synchronously first, then debounce
<form @submit.prevent.debounce(300)={save()}>...</form>
```

Likewise, combining `.passive` with `.prevent` is rejected at compile time with
`JPX1017` (browsers forbid `preventDefault()` inside passive listeners).

---

## Built-in modifiers

### Inline modifiers (zero runtime import)

When an `@event` uses only modifiers from this group, the compiler emits a plain
inline `onEvent` handler and imports **0 bytes** from `@auwla/events`.

| Modifier | Behavior | Example |
| --- | --- | --- |
| `.prevent` | Calls `event.preventDefault()` | `<form @submit.prevent={save()}>` |
| `.stop` | Calls `event.stopPropagation()` | `<button @click.stop={select()}>` |
| `.stopImmediate` | Calls `event.stopImmediatePropagation()` | `<button @click.stopImmediate={halt()}>` |
| `.self` | Fires only when `event.target === event.currentTarget` | `<div class="backdrop" @click.self={close()}>` |
| `.ctrl` / `.shift` / `.alt` / `.meta` | Requires that system modifier key to be held | `<button @click.shift={selectRange()}>` |
| `.exact` | Rejects any unlisted system modifier key (works with `.ctrl`, `.shift`, `.alt`, `.meta`, `.mod`) | `<button @click.ctrl.exact={copy()}>` |
| `.enter` / `.esc` / `.escape` / `.tab` / `.space` / `.backspace` / `.delete` / `.up` / `.down` | Matches `event.key` (`'Enter'`, `'Escape'`, `'Tab'`, `' '`/`'Spacebar'`, `'Backspace'`, `'Delete'`, `'ArrowUp'`, `'ArrowDown'`) | `<input @keydown.enter={submit()} @keydown.esc={cancel()} />` |
| `.left` / `.right` / `.middle` | Context-aware: on `keydown`/`keyup`/`keypress`, `.left` and `.right` match `'ArrowLeft'` and `'ArrowRight'`. On mouse/pointer events, `.left` / `.middle` / `.right` match `event.button` `0`, `1`, `2`. | `<input @keydown.left={prev()} />` and `<div @mousedown.right.prevent={openContextMenu()} />` |
| `.if(condition)` | Evaluates `condition` fresh at event time (may read reactive state and `$event`); stops the chain when falsy | `<button @click.if(enabled && !busy)={save()}>` |

#### Understanding `.exact`

Without `.exact`, `<button @click.ctrl={copy()}>` also fires if the user holds
`Ctrl + Shift`. Add `.exact` when you want **only** the listed system keys:

```tsx
// Fires on Ctrl+Click, NOT Ctrl+Shift+Click or Ctrl+Alt+Click
<button @click.ctrl.exact={copy()}>"Copy"</button>

// Fires only when NO system modifier key is held
<button @click.exact={selectSingle()}>"Select"</button>
```

---

### Timing and rate-limiting modifiers

Timing modifiers are auto-imported from `@auwla/events`, accept either static
numbers or reactive expressions (read freshly on every event), and cancel
pending timers automatically on unmount.

| Modifier | Signature & defaults | Behavior |
| --- | --- | --- |
| `.debounce` | `.debounce(wait = 250, options?)` | Waits until `wait` ms of silence before firing (`leading: false, trailing: true` by default). Supports `{ leading?, trailing?, maxWait? }`. |
| `.throttle` | `.throttle(wait = 250, options?)` | Fires at most once per `wait` ms (`leading: true, trailing: true` by default). |
| `.cooldown` | `.cooldown(wait = 250)` | Leading-edge lock: runs immediately, then ignores all events for `wait` ms with **no trailing call**. |
| `.delay` | `.delay(wait = 0)` | Delays every accepted event by `wait` ms. |

#### Choosing the right timing modifier

| Goal | Use | Why |
| --- | --- | --- |
| Live search / auto-save while typing | `.debounce(300)` | Waits for the user to pause; use `{ maxWait: 1000 }` if you still want periodic updates during continuous typing. |
| Scroll progress, drag, resize tracking | `.throttle(100)` | Gives steady updates during continuous motion and one final update at the end. |
| Prevent double-clicks on "Pay", "Submit", or "Resend code" | `.cooldown(1000)` | Runs immediately on the first click and drops accidental rapid repeats without firing a surprise trailing click later. |
| Hover preview or tooltip | `.delay(200)` | Waits a beat before showing; cancels automatically if the element unmounts. |

```tsx
let debounceMs = 300;

// Reactive wait duration — changing `debounceMs` takes effect on the next event
<input @input.debounce(debounceMs, { maxWait: 1200 })={runSearch($event.currentTarget.value)} />

// Continuous scroll tracking (passive for smooth scrolling + throttled)
<div class="scroller" @scroll.passive.throttle(100)={updateProgress($event.currentTarget)}>
  ...
</div>

// Prevent accidental double-submits
<button @click.cooldown(1000)={submitOrder()}>"Place order"</button>
```

---

### Lifecycle and DOM listener modifiers

| Modifier | Behavior |
| --- | --- |
| `.once` | Runs at most once when reached in the chain, then detaches the native DOM listener immediately. Does **not** cancel downstream timers, so `@click.once.debounce(300)={...}` still finishes its single pending call. |
| `.outside` | Listens on `ownerDocument` (capture phase by default) and fires only when the event occurs outside the element. Uses `composedPath()` so it works across Shadow DOM boundaries, and capture phase so an opening click that mounts a popup does not immediately close it. |
| `.capture` | Attaches the native listener in capture phase (`{ capture: true }`) and removes it with `{ capture: true }` on cleanup. |
| `.passive` | Attaches the native listener as `{ passive: true }` for scroll/touch responsiveness. Cannot be combined with `.prevent` (`JPX1017`). |

---

### Keyboard and selector matching modifiers

| Modifier | Signature | Behavior |
| --- | --- | --- |
| `.mod` | no args | Cross-platform primary shortcut key: requires `metaKey` (`⌘`) on macOS/iOS and `ctrlKey` (`Ctrl`) on Windows/Linux. Works with `.exact` (`@keydown.mod.exact`). |
| `.key` | `.key(...keys)` | Passes when `event.key` matches any of the given strings (`@keydown.mod.key("s", "S").prevent={save()}`). |
| `.sel` | `.sel(selector)` | Passes only when `event.target` itself matches the CSS selector (`Element.prototype.matches`). |
| `.closest` | `.closest(selector)` | Passes when `event.target.closest(selector)` finds a matching element **inside the owning element** (stops at the element boundary, so ancestors outside it never match). |

```tsx
// Cross-platform Cmd+S / Ctrl+S
<div @keydown.mod.key("s", "S").prevent={saveDocument()}>...</div>

// Delegated clicks on a single <ul> instead of attaching listeners to every <li>
<ul @click.closest("button[data-remove]")={removeByTarget($event.target)}>
  for (const item of items) {
    <li key={item.id}>
      <span>item.name</span>
      <button data-remove={item.id}>"Remove"</button>
    </li>
  }
</ul>
```

---

### Action and feedback modifiers

| Modifier | Signature | Behavior |
| --- | --- | --- |
| `.flag` | `.flag(className, duration?)` | Adds one or more CSS classes (space-separated, e.g. `"busy opacity-50"`) to the element while the handler (or its returned `Promise`) runs, plus an optional `duration` ms after completion. Reference-counted for overlapping calls, and **always cleans up** even if the handler throws synchronously, rejects asynchronously, or the element unmounts. |
| `.emit` | `.emit(name, detail?, options?)` | Dispatches a bubbling, cancelable `CustomEvent(name, { detail, bubbles: true, cancelable: true, ...options })` from the element. Dynamic arguments evaluate fresh at event time. |
| `.log` | `.log(...args)` | Logs via `console.log` in both development and production. With no arguments, logs the event; dynamic arguments evaluate fresh at event time. |

```tsx
// Adds `.is-saving` while `save()` resolves, then holds it 300ms for visual confirmation
<button @click.flag("is-saving", 300)={await save()}>"Save"</button>

// Dispatches a custom event carrying the current item
<button @click.emit("item-selected", item)={select(item)}>item.label</button>

// Quick debugging with live state values
<button @click.log("clicked row", item.id)={open(item)}>"Open"</button>
```

#### Dispatching and listening to custom DOM events

Pair `.emit("my-event", detail)` on a child element with a matching `@my-event`
listener on any ancestor. Use **hyphenated names** (like `item-selected` or
`swatch-picked`) for custom DOM events:

```tsx
type Swatch = { name: string; hex: string };

export function ThemePicker() {
  let picked = 'None';

  function handleSwatch(event: CustomEvent<Swatch>) {
    picked = `${event.detail.name} (${event.detail.hex})`;
  }

  return (
    <section @swatch-picked=handleSwatch>
      <p>"Selected: {picked}"</p>

      // Modifier-only emit — dispatches a bubbling CustomEvent up to <section>
      <button @click.emit("swatch-picked", { name: 'Indigo', hex: '#4f46e5' })>
        "Indigo"
      </button>
      <button @click.emit("swatch-picked", { name: 'Emerald', hex: '#059669' })>
        "Emerald"
      </button>
    </section>
  );
}
```

You can also read `$event` inline or chain modifiers on a custom event listener:

```tsx
// Inline expression with `$event` (typed as `Event`)
<section @swatch-picked={handleSwatch($event as CustomEvent<Swatch>)}>...</section>

// Chained with modifiers
<section @swatch-picked.debounce(150)={(e) => handleSwatch(e as CustomEvent<Swatch>)}>...</section>
```

> **Why hyphenated names?** Auwla's JSX types recognize any hyphenated custom
> event (`@*-*` / `on*-*`) and type `$event` as `Event` (accepting `CustomEvent<T>`
> handlers directly), while keeping single-word names strict so typos like
> `@clcik` are still caught by TypeScript.

---

## Multiple listeners, `bind`, and `ref`

### Multiple `@event` attributes on the same element

You can attach more than one `@event` listener for the same event type on one
element. Every matching listener fires in the order written:

```tsx
<input
  @keydown.enter={submit()}
  @keydown.esc={clear()}
  @keydown.up.prevent={moveSelection(-1)}
  @keydown.down.prevent={moveSelection(1)}
/>

<button
  @click.shift={selectRange(item.id)}
  @click.mod={toggleSelection(item.id)}
  @click.exact={selectOnly(item.id)}
>
  item.name
</button>
```

Avoid mixing `onClick` and `@click` for the same event on the same tag — pick
one style per event on that element (or use two `@click` attributes).

### Combining with `bind`

When an input has both `bind` and an `@input` / `@change` modifier, `bind`
**always updates the variable synchronously first**, and then your `@event`
chain runs:

```tsx
export function FilterBar() {
  let query = '';
  let activeFilter = '';

  function clear() {
    query = '';
    activeFilter = '';
  }

  return (
    <input
      bind=query
      @input.debounce(250)={activeFilter = query}
      @keydown.esc={clear()}
      placeholder="Filter items…"
    />
  );
}
```

`activeFilter` is an old value until the pause is over. Someone who types and
presses Enter at once is faster than that, so let Enter use `query`:

```tsx
// Not like this: Enter opens a result of the words before
<input
  bind=query
  @input.debounce(250)={activeFilter = query}
  @keydown.enter={openFirst(activeFilter)}
/>

// Like this
<input
  bind=query
  @input.debounce(250)={activeFilter = query}
  @keydown.enter={openFirst(query)}
/>
```

Wait only for work that costs something, such as asking a server. A list you
already have in memory needs no debounce: work it out from `query` itself.

```tsx
const found = places.filter((place) => place.name.includes(query));
```

What `bind` gives for each control is in [Two-way bindings](./bind.md).

### Combining with `ref`

Runtime modifiers attach through an internal ref callback. If your element
already has a `ref`, Auwla merges them automatically so both your `ref` and the
event modifiers work together:

```tsx
let inputEl: HTMLInputElement | undefined;

<input
  ref=inputEl
  @input.debounce(200)={query = $event.currentTarget.value}
/>
```

---

## Event modifiers on components

You can also use `@event` on **uppercase component tags**. Because a component
has no DOM element of its own, `@search` maps to the component's `onSearch` prop:

```tsx
function SearchBox(props: {
  placeholder?: string;
  onSearch?: (query: string) => void;
}) {
  return (
    <input
      placeholder={props.placeholder}
      @input={props.onSearch?.($event.currentTarget.value)}
    />
  );
}

export function Directory() {
  let term = '';

  return (
    <section>
      <SearchBox
        placeholder="Find a teammate…"
        @search.debounce(250)={(q) => { term = q; }}
      />
      <p>"Searching for: {term}"</p>
    </section>
  );
}
```

Key details for component `@event` props:
- **Works with both DOM events and custom payloads:** `onClick?: (e: MouseEvent) => void` and `onSearch?: (query: string) => void` both work with modifiers like `.debounce`, `.throttle`, `.cooldown`, `.delay`, `.once`, `.if`, `.log`, and custom modifiers.
- **Lifecycle stays bound to the child component:** Unmounting `<SearchBox />` (for example hiding its `if` branch or removing its `for` row) cancels pending timers immediately. Updating sibling props (such as `placeholder`) refreshes your handler closure **without** resetting active debounce/throttle/cooldown/`.once` state.
- **DOM-only listener modifiers are rejected:** `.capture`, `.passive`, and `.outside` require a DOM `addEventListener` target and report `JPX1019` on component tags.

---

## Custom modifiers and composition

Any modifier name bound in lexical scope — imported, declared in the file, or
declared inside a component — can be used directly in an `@event` chain.

A custom modifier is just a function `(next, context) => (event) => ...` typed
as `EventModifier` (from `@auwla/events`):
- **Bare (`.requireAuth`):** passes `requireAuth` directly as an `EventModifier`.
- **Parameterized (`.confirmAction("Delete?")`):** calls `confirmAction("Delete?")`, which returns an `EventModifier`.
- **Composed (`compose(...)`):** bundles several modifiers into one reusable modifier.
- **Scoped shadowing:** if a local variable or import has the same name as a built-in modifier (like `log` or `debounce`), **your in-scope binding wins**.

```tsx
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

// 3. Cleanup-aware custom modifier using `context.onCleanup`
function holdPress(ms: number): EventModifier {
  return (next, { element, onCleanup }) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };
    element?.addEventListener('pointerup', cancel);
    element?.addEventListener('pointerleave', cancel);
    onCleanup(() => {
      cancel();
      element?.removeEventListener('pointerup', cancel);
      element?.removeEventListener('pointerleave', cancel);
    });

    return (event) => {
      cancel();
      timer = setTimeout(() => {
        timer = undefined;
        next(event);
      }, ms);
    };
  };
}

// 4. Composed reusable modifier
const safeSearch = compose(debounce(300), requireAuth);

export function DangerZone() {
  // 5. Shadowing a built-in modifier in component scope
  function log(action: string): EventModifier {
    return (next) => (event) => {
      auditTrail.push(action);
      return next(event);
    };
  }

  return (
    <section>
      <input @input.safeSearch={(e) => runSearch(e.currentTarget.value)} />

      // Calls local `log`, NOT `@auwla/events`'s `log`
      <button @click.requireAuth.confirmAction("Delete item?").log("delete")={removeItem()}>
        "Delete"
      </button>

      <button @pointerdown.holdPress(600)={nukeCache()}>
        "Hold to clear cache"
      </button>
    </section>
  );
}
```

### TypeScript checking and editor support

In `.auwla` files with TypeScript 7.1 and the Auwla VS Code extension:
- Custom modifiers are type-checked directly against the element's event type. Passing a non-modifier or the wrong argument type (such as `.confirmAction(42)`) reports a TypeScript error on that exact modifier span.
- Typing `@` suggests common DOM event names; typing `.` after `@click.` suggests both context-aware built-in modifiers and your in-scope / auto-importable custom modifiers.
- Hover, go-to-definition, and rename work on custom and shadowed modifiers, and built-in modifiers show inline documentation on hover.

---

## Real-world patterns

### Pattern 1: Modal dialog with backdrop click, Escape, and Cmd+Enter submit

```tsx
export function RenameModal(props: {
  open: boolean;
  initialName: string;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  let name = props.initialName;

  function commit() {
    const trimmed = name.trim();
    if (trimmed === '') return;
    props.onSave(trimmed);
  }

  return (
    <>
      if (props.open) {
        <div class="backdrop" @click.self={props.onClose()}>
          <form
            class="dialog"
            @submit.prevent={commit()}
            @keydown.esc.stop={props.onClose()}
            @keydown.mod.enter.prevent={commit()}
          >
            <h2>"Rename project"</h2>
            <input bind=name autofocus />
            <div class="actions">
              <button type="button" @click={props.onClose()}>"Cancel"</button>
              <button type="submit" disabled={name.trim() === ''}>"Save"</button>
            </div>
          </form>
        </div>
      }
    </>
  );
}
```

### Pattern 2: Async action button with double-submit guard and feedback flag

```tsx
export function PublishButton(props: { onPublish: () => Promise<void> }) {
  let status = 'Ready';

  async function publish() {
    status = 'Publishing…';
    try {
      await props.onPublish();
      status = 'Published';
    } catch {
      status = 'Failed — try again';
    }
  }

  return (
    <button
      class="publish-btn"
      @click.cooldown(800).flag("is-busy", 250)={await publish()}
    >
      status
    </button>
  );
}
```

`.cooldown(800)` blocks rapid double-clicks immediately, while `.flag("is-busy", 250)`
keeps the `.is-busy` class active across the entire `await publish()` promise
(plus 250 ms after) and still removes `.is-busy` cleanly if `publish()` throws.

### Pattern 3: Delegated table actions without per-button closures

```tsx
export function InvoiceList(props: {
  invoices: { id: string; title: string }[];
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  function handleAction(event: MouseEvent) {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-action]');
    if (!button) return;

    const id = button.dataset.id!;
    if (button.dataset.action === 'open') props.onOpen(id);
    if (button.dataset.action === 'delete') props.onDelete(id);
  }

  return (
    <ul @click.closest("button[data-action]")=handleAction>
      for (const invoice of props.invoices) {
        <li key={invoice.id}>
          <span>invoice.title</span>
          <button data-action="open" data-id={invoice.id}>"Open"</button>
          <button data-action="delete" data-id={invoice.id}>"Delete"</button>
        </li>
      }
    </ul>
  );
}
```

### Pattern 4: Live search with `bind`, debounced query, and Escape reset

```tsx
export function LiveSearch(props: { onQuery: (value: string) => void }) {
  let query = '';

  function clear() {
    query = '';
    props.onQuery('');
  }

  return (
    <div class="search">
      <input
        bind=query
        @input.debounce(250)={props.onQuery(query)}
        @keydown.enter.prevent={props.onQuery(query)}
        @keydown.esc={clear()}
        placeholder="Search…"
      />
      if (query !== '') {
        <button type="button" @click={clear()}>"Clear"</button>
      }
    </div>
  );
}
```

---

## Best practices and gotchas

### Put cheap guards before stateful modifiers

Place `.self`, `.enter`, `.sel`, `.closest`, and `.if(...)` **before** `.once`,
`.cooldown`, `.debounce`, or `.flag`. Otherwise rejected events will still
consume `.once`, start timers, or flash loading classes:

```tsx
// Good: only consumes `.once` when Enter is actually pressed
<input @keydown.enter.once={submit()} />

// Avoid: any keystroke consumes `.once`, even if it wasn't Enter
<input @keydown.once.enter={submit()} />
```

### Put dispatch-time modifiers first

Always put `.prevent`, `.stop`, and `.stopImmediate` at the start of the chain
(or right after synchronous guards like `.self` / `.enter`), never after timing
modifiers (`JPX1018`).

### Keep business logic in named functions

Use modifiers for event plumbing (preventing default, filtering keys, debouncing,
adding a busy flag) and keep multi-step logic in a named function above `return`:

```tsx
// Easy to scan: the markup states the interaction contract; `saveDraft` owns the logic
<form @submit.prevent.cooldown(500).flag("saving")={await saveDraft()}>
```

### Prefer inline modifiers when you don't need timing or actions

`.prevent`, `.stop`, `.self`, `.ctrl`, `.shift`, `.alt`, `.meta`, `.exact`,
built-in key names, mouse buttons, and `.if(...)` compile to inline JS with
**zero `@auwla/events` bundle cost**. Reach for runtime modifiers only when you
actually want timing, `.outside`, `.flag`, `.emit`, `.sel`/`.closest`, or custom
middleware.

### Behavior inside `for` lists

When a keyed row receives an updated item, its listener stays attached — keeping
running timers and used-up `.once` state intact. Built-in modifier arguments
(`.debounce(item.wait)`, `.if(item.ready)`, `.emit("pick", item)`) always read
the newest item automatically.

For **custom** modifiers in a list, the modifier instance is reused while its
arguments stay equal. When an argument changes (for example
`.confirmAction("Delete " + item.name)`), its `onCleanup` callbacks run and the
modifier is recreated with the new argument. Avoid passing a freshly created
inline arrow function as an argument to a custom modifier inside a list if that
modifier holds internal timer state, because a new function reference is unequal
on every row update.

### Server-side rendering (SSR)

On the server, DOM refs and listeners do not run, so `@event` modifiers create
no timers or document listeners during SSR and hydrate cleanly in the browser.

---

## Using `@auwla/events` directly in `.tsx` / `.ts`

`@event` syntax is a `.auwla` feature. In standard `.tsx` or plain `.ts` files,
you can import the same tree-shakeable runtime directly from `@auwla/events`:

```ts
import { on, pipe, compose, debounce, flag } from '@auwla/events';

// Attach to a DOM element (returns a disposer)
const dispose = on(
  'click',
  (event) => {
    console.log(event.clientX);
  },
  [debounce(200), flag('is-busy')],
  { capture: false },
)(button);

// Later: removes listener and cancels pending timers / classes
dispose();

// Wrap a component callback with cleanup registration
const onSearch = pipe('search', runSearch, [debounce(250)], (stop) => $cleanup(stop));
```

---

## Compile errors

| Code | Cause | Fix |
| --- | --- | --- |
| `JPX1016` | Malformed `@event` syntax (missing event name, trailing `.`, missing required modifier argument such as `.sel` or `.if()`, unexpected argument on a no-arg modifier like `.prevent(1)`, string handler `@click="…"`, or bare `@click` with neither modifiers nor a handler) | Fix the modifier syntax or pass the required argument |
| `JPX1017` | `.passive` combined with `.prevent` on the same event | Remove `.passive` if you need `preventDefault()`, or remove `.prevent` |
| `JPX1018` | `.prevent`, `.stop`, or `.stopImmediate` placed after `.debounce`, `.throttle`, `.cooldown`, or `.delay` | Move `.prevent`/`.stop`/`.stopImmediate` before the timing modifier |
| `JPX1019` | DOM-only modifier (`.capture`, `.passive`, or `.outside`) used on an uppercase component tag | Apply it to a DOM element inside the component instead |
