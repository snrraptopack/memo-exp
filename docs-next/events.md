# Events

A handler is one way to change the [state](./state-and-derived.md) a component
reads. A button click can change a count, and typing into an input can change a
query. Any values computed from that state update with it.

## Listening to an event

Add an attribute named `on` plus the event name: `onClick`, `onInput`,
`onSubmit`, `onKeyDown`, `onPointerMove`, and so on. Any DOM event works.

Auwla attaches a normal `addEventListener` listener to the element. Your function
receives the browser's own event object, so everything you know about DOM events
applies.

In `.auwla`, write `onClick=handleClick` when the handler is a single name.
It's shorthand for `onClick={handleClick}`, the form you use in standard `.tsx`.

```auwla
export function ClickTracker() {
  let lastButton = 'none';

  function handleClick(event: MouseEvent) {
    const button = event.currentTarget as HTMLButtonElement;
    lastButton = button.dataset.name!;
  }

  return (
    <section>
      <button data-name="Red" onClick=handleClick>"Red"</button>
      <button data-name="Blue" onClick=handleClick>"Blue"</button>
      <p>"Last clicked: {lastButton}"</p>
    </section>
  );
}
```

To pass your own arguments, use an arrow function. This calls `remove(task.id)`
when the button is clicked.

```tsx
<button onClick={() => remove(task.id)}>"Remove"</button>
```

The `.auwla` shorthand for an expression uses parentheses, as in
`onClick=(() => remove(task.id))`.

`onClick` takes a function. A change written there by itself would be made while
the component renders, so the build refuses it. In `.auwla`,
[`@click`](./event-modifiers.md) takes the change itself:

```auwla
// Not like this
<button onClick={open = !open}>"Menu"</button>

// Like this
<button @click={open = !open}>"Menu"</button>
<button onClick={() => { open = !open; }}>"Menu"</button>
```

## Form inputs

Show a value with `value` (or `checked` for checkboxes), and update your variable
when the input changes:

```auwla
export function Signup() {
  let email = '';
  let plan = 'free';
  let agreed = false;

  function updateEmail(event: InputEvent) {
    const input = event.currentTarget as HTMLInputElement;
    email = input.value;
  }

  function updatePlan(event: Event) {
    const select = event.currentTarget as HTMLSelectElement;
    plan = select.value;
  }

  function updateAgreed(event: Event) {
    const checkbox = event.currentTarget as HTMLInputElement;
    agreed = checkbox.checked;
  }

  const canSubmit = email.includes('@') && agreed;

  return (
    <form>
      <input type="email" value=email onInput=updateEmail />

      <select value=plan onChange=updatePlan>
        <option value="free">"Free"</option>
        <option value="pro">"Pro"</option>
      </select>

      <label>
        <input type="checkbox" checked=agreed onChange=updateAgreed />
        "I agree to the terms"
      </label>

      <button type="submit" disabled={!canSubmit}>"Sign up for {plan}"</button>
    </form>
  );
}
```

- Text inputs and text areas: `value` with `onInput`, which fires on every
  keystroke.
- Checkboxes: `checked` with `onChange`.
- Selects: `value` with `onChange`.

Setting the variable from code updates the input too. `email = ''` clears the box.

In `.auwla` files, `bind` writes the value and the handler for you:
`<input type="email" bind=email />`. See [Two-way bindings](./bind.md).

## Submitting a form

Call `event.preventDefault()` to stop the browser from reloading the page, then
read the fields however you like. `FormData` saves you from tracking every input:

```auwla
export function NewNote() {
  const notes: string[] = [];

  function addNote(event: SubmitEvent) {
    event.preventDefault();

    const form = event.currentTarget as HTMLFormElement;
    const fields = new FormData(form);
    const text = String(fields.get('note') ?? '').trim();

    if (text !== '') {
      notes.push(text);
      form.reset();
    }
  }

  return (
    <section>
      <form onSubmit=addNote>
        <input name="note" placeholder="Write a note" />
        <button type="submit">"Add"</button>
      </form>

      <ul>
        for (const [index, note] of notes.entries()) {
          <li key=index>note</li>
        }
      </ul>
    </section>
  );
}
```

For forms that send data to a server, with validation errors and a pending
state, see `$forms` in [Data](./data.md).

## Keyboard

```auwla
export function Search() {
  let query = '';
  let searched = '';

  function updateQuery(event: InputEvent) {
    const input = event.currentTarget as HTMLInputElement;
    query = input.value;
  }

  function handleKey(event: KeyboardEvent) {
    if (event.key === 'Enter') {
      searched = query;
    }

    if (event.key === 'Escape') {
      query = '';
    }
  }

  return (
    <section>
      <input value=query onInput=updateQuery onKeyDown=handleKey />
      <p>"Results for: {searched}"</p>
    </section>
  );
}
```

## Changing the handler

A handler is just a value, so it can change with state:

```tsx
export function EditableTitle() {
  let editing = false;
  let saves = 0;

  function edit() {
    editing = true;
  }

  function save() {
    editing = false;
    saves++;
  }

  return (
    <section>
      <button onClick={editing ? save : edit}>editing ? "Save" : "Edit"</button>
      <p>"Saved {saves} times"</p>
    </section>
  );
}
```

If the value isn't a function, for example `null`, no listener is attached.

## Async handlers

A handler can be `async`. The page updates before each `await`, so you can show
progress as you go:

```tsx
async function upload() {
  step = 'Uploading…';
  await sendFile(file);

  step = 'Processing…';
  await processFile(file);

  step = 'Done';
}
```

Each of the three messages shows in turn. All the changes made between two
`await`s show together, in one update.

## Event modifiers

In `.auwla` files, you can write `@event` attributes with chained modifiers —
such as `@submit.prevent`, `@keydown.esc`, `@input.debounce(300)`,
`@click.outside`, `.flag(...)`, and your own reusable modifiers — to avoid
repeating `preventDefault()`, timers, and cleanup boilerplate. See
[Event modifiers](./event-modifiers.md).
