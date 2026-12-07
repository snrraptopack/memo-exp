# Writing `.auwla` files

A `.auwla` file is a TypeScript module with markup in it. Everything outside the
markup is ordinary TypeScript: imports, types, functions, classes. Inside the
markup, a few things work differently from JSX, so that text, values, conditions
and loops all read the same way.

Use TypeScript 7.1 beta for type checking in `.auwla` files. If you want to use
your current TypeScript version, use standard JSX in `.tsx` files.
See [Editor support](./getting-started.md#editor-support) for both setups.

## Text and values

Text is written in quotes. A value is written on its own.

```tsx
export function Welcome() {
  const user = { name: 'Ama', unread: 3 };

  return (
    <section>
      <h1>"Welcome back, {user.name}"</h1>
      <p>user.unread</p>
      <p>"You have " user.unread " new messages."</p>
      <p>"Use \{name} to insert a value."</p>
    </section>
  );
}
```

- `"Welcome back, {user.name}"` is text with a value inserted. Any expression
  works inside the braces.
- `user.unread` on its own shows the value: `3`.
- You can place text and values side by side. `"You have " user.unread " new messages."`
  shows `You have 3 new messages.`
- To show a literal `{`, write `\{`.

Spaces between pieces aren't added for you. Put the space inside the quotes, as in
`"You have "`.

Two things that look like JSX mean something else here:

- `<p>Hello</p>` doesn't show the word "Hello". It reads a variable called `Hello`.
  Write `<p>"Hello"</p>`.
- Don't wrap a value in braces. `<p>{count}</p>` is a JavaScript object literal,
  `{ count: count }`, not a value. Write `<p>count</p>`.

If you want to put two values on one line where JavaScript might join them, put a
`;` between them:

```tsx
<p>first; second</p>
```

## Attributes

```auwla
export function Card() {
  let size = 'large';
  let selected = false;

  function toggle() {
    selected = !selected;
  }

  return (
    <article
      class="card {size}"
      aria-selected=(selected ? 'true' : 'false')
      data-size=size
    >
      <button onClick=toggle>"Select"</button>
    </article>
  );
}
```

In `.auwla`, use a bare name for a single variable or function. Use JSX braces
or parentheses for a longer expression. In standard `.tsx`, use JSX braces.

| Form | Example | Use it for |
| --- | --- | --- |
| A quoted string | `class="card"` | Fixed text |
| A string with values | `class="card {size}"` | Text that includes a value |
| JSX braces | `onClick={toggle}` | Any expression |
| A bare name | `onClick=toggle` | Shorthand for `onClick={toggle}` |
| Parentheses | `aria-selected=(selected ? 'true' : 'false')` | Shorthand for `aria-selected={selected ? 'true' : 'false'}` |

Spread props are written `{...props}`.

Use `class`, not `className`.

An event attribute takes a function. Use an arrow function to pass your own
arguments when the event fires.

```tsx
<button onClick={() => remove(task)}>"Remove"</button>
```

## Conditions

Write `if`, `else if` and `else` directly in the markup. Each branch can hold any
number of elements.

```tsx
export function Status() {
  let state = 'loading';

  function next() {
    if (state === 'loading') {
      state = 'failed';
    } else {
      state = 'ready';
    }
  }

  return (
    <section>
      if (state === 'ready') {
        <p>"All set."</p>
      } else if (state === 'failed') {
        <p>"Something went wrong."</p>
        <button onClick=next>"Try again"</button>
      } else {
        <p>"Loading…"</p>
      }

      <button onClick=next>"Next"</button>
    </section>
  );
}
```

Only the branch that matches is shown. When `state` changes, Auwla swaps the
branch.

You can still use `&&` and `? :` where they read better:

```tsx
<p>count > 0 ? "Items in cart" : "Cart is empty"</p>
```

## Loops

Write `for (const item of items)` directly in the markup. Give each row a `key`
so Auwla can keep track of rows when the list changes.

```tsx
export function Team() {
  const people = [
    { id: 1, name: 'Ama', role: 'Design' },
    { id: 2, name: 'Kofi', role: 'Engineering' },
  ];

  function hire() {
    people.push({ id: people.length + 1, name: 'Esi', role: 'Sales' });
  }

  return (
    <section>
      <ul>
        for (const person of people) {
          <li key={person.id}>
            <strong>person.name</strong>
            " — "
            person.role
          </li>
        }
      </ul>

      <ol>
        for (const [index, person] of people.entries()) {
          <li key={person.id}>"{index + 1}. {person.name}"</li>
        }
      </ol>

      <button onClick=hire>"Hire"</button>
    </section>
  );
}
```

The loop works with anything you can iterate: arrays, `Set`, `Map`,
`array.entries()`, generators. You can destructure, as in
`const [index, person]`.

`.map()` still works if you prefer it:

```auwla
export function Tags() {
  const tags = new Set(['news', 'sport']);

  return (
    <ul>
      [...tags].map(tag => <li key=tag>tag</li>)
    </ul>
  );
}
```

## Values in a branch or loop

A branch or loop body can declare a `const`, for a value each row or branch
needs:

```tsx
export function Cart({ items, currency }: { items: Item[]; currency: string }) {
  return (
    <ul>
      for (const item of items) {
        const total = item.price * item.quantity
        <li key={item.id}>"{item.name}: {currency}{total.toFixed(2)}"</li>
      }
    </ul>
  );
}
```

Each row has its own `total`. When an item or `currency` changes, it's worked out
again, like any value computed from state. In an `if`, a `const` can use what
the condition checked: in `if (user) { const name = user.name }`, `user` isn't
`null`.

A body holds markup, text, values and these `const`s. It isn't a block of
statements, so these aren't allowed inside one:

- `let` or `var`. State goes before the `return`.
- A `const` directly inside an element, outside any `if` or `for`. Declare it
  before the `return`.
- `await` or `yield` inside a `for` body.
- `break`, `continue` or `return`.

## Comments

Use `//` or `/* */` anywhere in the markup:

```tsx
import { formatPrice } from './format';

export function Price() {
  const amount = 12.5;

  return (
    <p>
      // Prices always show two decimal places.
      formatPrice(amount)
    </p>
  );
}
```

## Mixing with `.ts` and `.tsx`

`.auwla` files can import from `.ts`, `.tsx` and other `.auwla` files, and the other
way around. The `.auwla` extension is optional in imports:

```ts
import { App } from './App.auwla';
import { NoteList } from './components/NoteList';
```

Keep logic that doesn't build markup, like data, helpers and API calls, in `.ts`
files if you like. Auwla follows state across all of them.

## Styles

A `.auwla` file can include its own CSS in a `<style>` block. See
[Styling](./styling.md).

## Next

The examples on this page put values in markup. [State and derived values](./state-and-derived.md)
shows what happens when those values change.
