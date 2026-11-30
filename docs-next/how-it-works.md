# How it works

In Auwla you write JavaScript the way you normally would. When a value changes,
the page shows the change, the same way `console.log` would. This page explains
what that means in practice.

The examples are `.auwla` files. Text inside an element is written in quotes, and
`{...}` inside the quotes inserts a value. A value on its own, like `<p>status</p>`,
needs no quotes. [Writing `.auwla` files](./auwla-files.md) covers the full syntax.

## Components run once

```tsx
export function Counter() {
  console.log('Counter ran');

  let clicks = 0;

  function handleClick() {
    clicks++;
  }

  return (
    <button onClick=handleClick>
      "Clicked {clicks} times"
    </button>
  );
}
```

`Counter` runs when it's first shown and builds a `<button>`. Clicking the button
changes `clicks`, and Auwla updates the text inside the button. `Counter` doesn't
run again, so `Counter ran` is logged once.

## Variables are state

Values your code changes later, in a click handler, a timer or a callback, are
state. Both `let` and `const` can hold state or derived values. The compiler
follows how your code uses them. See [State and derived values](./state-and-derived.md).

## Values computed from state stay up to date

```tsx
export function Price() {
  let price = 10;
  let quantity = 2;

  const total = price * quantity;
  let label = `Total: ${total}`;

  function addOne() {
    quantity++;
  }

  return (
    <section>
      <p>"{quantity} × {price}"</p>
      <p class="total">label</p>
      <button onClick=addOne>"Add one"</button>
    </section>
  );
}
```

Clicking "Add one" changes `quantity`. `total` and `label` are both recomputed, and
the page shows `Total: 30`.

It doesn't matter whether you use `let` or `const`. We suggest `const` for computed
values, because it stops you from reassigning them by accident.

### Assigning a computed value

A computed `let` follows its inputs until your code assigns it. After that, it keeps
the value you gave it.

```tsx
export function Profile() {
  let firstName = 'Ada';
  let displayName = firstName.toUpperCase();

  function changeFirstName() {
    firstName = firstName + '!';
  }

  function useNickname() {
    displayName = 'The Countess';
  }

  return (
    <section>
      <h1>displayName</h1>
      <button onClick=changeFirstName>"Change first name"</button>
      <button onClick=useNickname>"Use a nickname"</button>
    </section>
  );
}
```

At first the heading follows `firstName`: clicking "Change first name" shows
`ADA!`. Once you click "Use a nickname", the heading shows `The Countess` and stays
that way, even if `firstName` changes again.

This only applies to assignments that run later, from a handler or a callback. Code
in the component body that adjusts a value is part of how it's computed, and runs
again each time:

```tsx
export function Greeting({ user }) {
  let name = user.name;

  if (!name) {
    name = 'Anonymous';
  }

  return <h1>"Hello, {name}"</h1>;
}
```

If the parent passes a different `user`, both lines run again. A user with no name
shows `Hello, Anonymous`.

## Changing objects and arrays

You don't need to copy arrays or objects to change them.

```tsx
export function Todos() {
  const todos = [
    { id: 1, text: 'Buy milk', done: false },
    { id: 2, text: 'Write docs', done: false },
  ];
  let nextId = 3;

  const left = todos.filter(todo => !todo.done).length;

  function add() {
    todos.push({ id: nextId, text: `Task ${nextId}`, done: false });
    nextId++;
  }

  function complete(todo) {
    todo.done = true;
  }

  function remove(todo) {
    const index = todos.indexOf(todo);
    todos.splice(index, 1);
  }

  return (
    <section>
      <ul>
        for (const todo of todos) {
          <li key={todo.id}>
            if (todo.done) {
              <s>todo.text</s>
            } else {
              <span>todo.text</span>
            }
            <button onClick=(() => complete(todo))>"Done"</button>
            <button onClick=(() => remove(todo))>"Remove"</button>
          </li>
        }
      </ul>

      <p>"{left} left"</p>
      <button onClick=add>"Add"</button>
    </section>
  );
}
```

`push`, setting `todo.done` and `splice` all update the list, and `left` is
recomputed each time.

Classes work the same way. Here a method changes `this.seconds`, and the getter
that reads it shows the new value every second:

```tsx
class Stopwatch {
  seconds = 0;

  tick() {
    this.seconds++;
  }

  get label() {
    return `${this.seconds}s`;
  }
}

export function StopwatchView() {
  const watch = new Stopwatch();

  setInterval(() => {
    watch.tick();
  }, 1000);

  return <p>watch.label</p>;
}
```

## When the page updates

Auwla updates the page when your code finishes what it's doing synchronously: at
the end of a click handler, and before each `await`.

```tsx
import { saveDraft } from './api';

export function SaveButton() {
  let status = 'Not saved';

  async function save() {
    status = 'Saving…';
    await saveDraft();
    status = 'Saved';
  }

  return (
    <div>
      <button onClick=save>"Save"</button>
      <p>status</p>
    </div>
  );
}
```

`Saving…` shows as soon as you click, and `Saved` shows when `saveDraft` finishes.
If a handler changes five values, the page updates once, not five times.

## Sharing state between components

Put the state in a module and import it where you need it.

```ts
// cart.ts
export const cart: string[] = [];

export function addToCart(item: string) {
  cart.push(item);
}
```

```tsx
// CartBadge.auwla
import { cart } from './cart';

export function CartBadge() {
  return <span>"Cart ({cart.length})"</span>;
}
```

```tsx
// AddToCart.auwla
import { addToCart } from './cart';

export function AddToCart({ item }) {
  function add() {
    addToCart(item);
  }

  return <button onClick=add>"Add {item}"</button>;
}
```

Clicking an `AddToCart` button updates every `CartBadge` on the page. There's no
store to set up.

## Props

A component receives one props object. When the parent passes a new value, the
child shows it. If the child assigns a prop itself, it keeps its own value until
the parent passes a different one. More in [Components](./components.md).

## Data that loads

`$fetch`, `$read` and server functions return the value itself, not a promise.
Anything that uses the value waits until it has loaded.

```tsx
export function Article() {
  const article = $fetch('/api/article');
  const comments = $fetch(`/api/comments/${article.slug}`);

  return (
    <article>
      <h1>article.title</h1>
      <p>"{comments.length} comments"</p>
    </article>
  );
}
```

The second request needs `article.slug`, so it starts once the article has
arrived. Use `<Group>` to choose what to show while data is loading or if it fails.
More in [Data](./data.md).

## Opaque code

Sometimes Auwla can't tell what a piece of code does. You might pass an array to a
library function, or read a property by a computed name. Auwla treats that code as
opaque: it assumes the value might have changed and updates the page anyway.

Your code still works. Opaque code is less efficient than code Auwla can follow,
and it's getting faster with each release.

## Next

[The guide index](./README.md#docs) links to the detailed guides for the features
on this page.
