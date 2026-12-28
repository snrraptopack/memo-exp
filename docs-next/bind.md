# Two-way bindings

`bind` ties a form control to a variable. The control shows the variable, and
what a person types or picks goes into the variable:

```auwla
export function Signup() {
  let email = '';

  return (
    <label>
      "Email" <input type="email" bind=email />
      <span>"We write to {email}"</span>
    </label>
  );
}
```

It is a shorter way to write the `value` and the handler that you see in
[Events](./events.md#form-inputs). Setting the variable from your code changes the
control as well: `email = ''` empties the field.

`bind` works in `.auwla` files.

## What you can bind to

Write a plain name as it is, and anything longer in braces:

```tsx
<input bind=email />
<input bind={user.email} />
<input bind={rows[index].name} />
```

It has to be something you could write on the left of an `=`. A `const` or a
calculation is an error at build time, since there is nothing to write to.

## What each control gives

| Control | Your variable is |
| --- | --- |
| `<input>` for text, email, password, search, a date or a color | a `string` |
| `<textarea>` | a `string` |
| `<input type="number">` | a `number`, and `NaN` while the field is empty |
| `<input type="range">` | a `number` |
| `<input type="checkbox">` | a `boolean` |
| `<input type="radio" value="…">` | the `value` of the one that is chosen |
| `<select>` | the `value` of the chosen option |
| `<select multiple>` | a list with the `value` of each chosen option |

So a number is a number already. You don't convert it:

```tsx
let seats = 2;

// Not like this
<input type="number" value=seats onInput={(event) => { seats = Number(event.currentTarget.value); }} />

// Like this
<input type="number" bind=seats />
```

Radio buttons share one variable, and each says its own `value`:

```auwla
export function Plan() {
  let plan: 'free' | 'pro' = 'free';
  let days = ['mon'];

  return (
    <form>
      <label><input type="radio" value="free" bind=plan /> "Free"</label>
      <label><input type="radio" value="pro" bind=plan /> "Pro"</label>

      <select multiple bind=days>
        <option value="mon">"Monday"</option>
        <option value="tue">"Tuesday"</option>
        <option value="wed">"Wednesday"</option>
      </select>

      <p>"{plan}, on {days.join(' and ')}"</p>
    </form>
  );
}
```

`<input type="file">` can't be bound, as a page may not choose files for a person.
Listen to its `change` event instead.

## Doing something else as well

Add a handler beside `bind`. Your variable has the new value by the time the
handler runs, in whatever order you write the two:

```tsx
<input bind=query @input={showSuggestions()} @keydown.esc={query = ''} />
```

For work that should wait until the typing pauses, such as asking a server, see
[Combining with `bind`](./event-modifiers.md#combining-with-bind).

## When you don't need it

- **A form that is sent as a whole.** `$forms` and `FormData` read every field that
  has a `name`. See [Data](./data.md).
- **A value you only show.** Use `value=total` with `readOnly`.

## On your own components

`bind` is for the form controls of HTML. To your own component, pass the value and
a function that changes it:

```tsx
<Stars count={ride.stars} change={(count) => { ride.stars = count; }} />
```
