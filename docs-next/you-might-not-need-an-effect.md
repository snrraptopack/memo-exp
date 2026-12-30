# You might not need an effect

In some frameworks a component's code runs again at every change. Whatever must
happen once, or later, then goes into an effect. In Auwla the component's body
runs once, as the component is created. After that, only what reads a changed value
is updated.

So most of what you would put in an effect elsewhere is plain code here. Ask one
question before you write one:

**Does something outside the page have to follow a value that changes?**

If it does, use an [effect](./effects.md). If it doesn't, find what you want to do
below.

| You want to | Write |
| --- | --- |
| Work out a value from others | `const total = price * quantity` |
| Start a timer, and stop it at the end | the component's body, and `$cleanup` |
| Do something as a person clicks or types | the event's handler |
| Change two values together | the function that changes the first |
| Load data | `$fetch` or a server function |
| Set the page's title | a `<head>` in the component |
| Use an element as it appears | the ref itself |

## Work out a value from others

Write what the value is. It stays up to date:

```auwla
// Not like this
export function Order() {
  let quantity = 1;
  let total = 0;

  $effect(() => {
    total = quantity * 12;
  });

  return <button @click={quantity++}>"{quantity} for {total}"</button>;
}

// Like this
export function Order() {
  let quantity = 1;
  const total = quantity * 12;

  return <button @click={quantity++}>"{quantity} for {total}"</button>;
}
```

A value that needs a few lines can be a `let` and an `if` in the body. See
[State and derived values](./state-and-derived.md).

## Start something with the component

Start it in the body, and stop it in `$cleanup`:

```auwla
// Not like this
export function Stopwatch() {
  let seconds = 0;

  $effect(() => {
    const timer = setInterval(() => seconds++, 1000);
    return () => clearInterval(timer);
  });

  return <p>"{seconds} seconds"</p>;
}

// Like this
export function Stopwatch() {
  let seconds = 0;

  const timer = setInterval(() => seconds++, 1000);
  $cleanup(() => clearInterval(timer));

  return <p>"{seconds} seconds"</p>;
}
```

The timer follows no value: it starts once and stops once. See
[`$cleanup` for setup code](./effects.md#cleanup-for-setup-code).

An effect is right when a value decides how the timer runs, such as a speed that a
person can change. See [Cleaning up](./effects.md#cleaning-up).

## Answer something a person did

You know when it happens, so do it there. An effect that waits for a flag puts the
click in one place and what it does in another. It also runs whenever anything else
sets the flag:

```auwla
// Not like this
import { save } from './notes';

export function SaveButton() {
  let saving = false;

  $effect(() => {
    if (saving) {
      void save().then(() => {
        saving = false;
      });
    }
  });

  return <button @click={saving = true} disabled=saving>"Save"</button>;
}

// Like this
import { save } from './notes';

export function SaveButton() {
  let saving = false;

  async function onSave() {
    saving = true;
    await save();
    saving = false;
  }

  return <button onClick=onSave disabled=saving>"Save"</button>;
}
```

## Change two values together

When one value must be set again because another changed, change both in the same
function. The page is updated once, with both:

```auwla
// Not like this
export function Results() {
  let filter = 'all';
  let page = 1;

  $effect(() => {
    filter;
    page = 1;
  });

  return (
    <section>
      <button @click={filter = 'open'}>"Open only"</button>
      <button @click={page++}>"Page {page} of {filter}"</button>
    </section>
  );
}

// Like this
export function Results() {
  let filter = 'all';
  let page = 1;

  function show(next: string) {
    filter = next;
    page = 1;
  }

  return (
    <section>
      <button @click={show('open')}>"Open only"</button>
      <button @click={page++}>"Page {page} of {filter}"</button>
    </section>
  );
}
```

## Load data

A request follows the values it uses, and is sent again when one of them changes:

```ts
// Not like this
let user = null;
$effect(() => {
  fetchUser(id).then((data) => {
    user = data;
  });
});

// Like this
const user = $fetch<User>(`/api/users/${id}`);
```

See [Data](./data.md). To show what changes on the server, use a
[live read](./server-live.md) and not a timer that asks again.

## Set the page's title

A `<head>` in the component follows its values. See
[Head management](./head-management.md).

## Use an element as it appears

A ref changes as its element comes and goes, and what reads it is updated. You
don't need a ref and an effect to show whether something is there:

```auwla
export function Details() {
  let open = false;
  let panel: HTMLDivElement | undefined;

  return (
    <section>
      <button @click={open = !open}>panel === undefined ? "Show" : "Hide"</button>
      if (open) {
        <div ref=panel>"Details go here"</div>
      }
    </section>
  );
}
```

To draw in the element, or to hand it to a library, use an effect that reads the
ref. See [Refs and effects](./refs.md#refs-and-effects).

## When an effect is right

Something outside the page follows your values:

- `localStorage` keeps what a person typed.
- A connection joins another room when the room changes.
- A chart library draws again when its numbers change.
- `document` or `window` gets something only a browser has, such as a listener.
  An effect doesn't run on the server, where there is no `window`. See
  [Effects run only in the browser](./effects.md#effects-run-only-in-the-browser).
