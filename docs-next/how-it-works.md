# How it works

A component runs when it first appears. Change a value it shows, and Auwla
updates that part of the page. You can see this with a button and a console log.

## What changes when you click

In this `.auwla` component, the quantity and unit price feed the total shown
in the paragraph.

```auwla
export function OrderTotal() {
  console.log('OrderTotal setup');

  let quantity = 1;
  const unitPrice = 10;
  const total = quantity * unitPrice;
  const label = `Total: ${total}`;

  function addTwo() {
    quantity++;
    quantity++;
  }

  return (
    <section>
      <h2>"Your order"</h2>
      <p>label</p>
      <button @click=addTwo>"Add two"</button>
    </section>
  );
}
```

The page starts at `Total: 10`. Click **Add two**, and it goes straight to
`Total: 30`. Auwla batches the two writes in the click handler. When the
handler finishes, `quantity` is `3`, so `total` becomes `30` and `label`
follows it. The heading and button stay in place, and `OrderTotal setup`
still appears only once in the console.

Both `const` and `let` work with reactivity. For example, a `const` array can
change when you call `push`, and a `let` can hold a value computed from another
variable. See [State and derived values](./state-and-derived.md).

## What gets calculated again

In `const result = search(query)`, changing `query` runs `search` again. A
list that shows `result` then shows the new matches. Typing into a separate
input that the search never reads leaves those matches alone.

A `for` loop can do the same thing. If it adds up the rows in an order, changing
a row's price makes the loop add them up again and the page shows the new total.
See [the order example](./state-and-derived.md#statements-in-the-body-run-again).

You can also give a derived `let` a value of your own. If a handler assigns a
nickname to a display name that was computed from a first name, the page keeps
showing the nickname when the first name changes. See
[Changing a derived value](./state-and-derived.md#changing-a-derived-value).

## When the page updates

A save button can show that work is underway while the request is pending.
Here, `saveDraft` is a function the parent passes in.

```auwla
export function SaveButton({ saveDraft }: { saveDraft: () => Promise<void> }) {
  let status = 'Ready';

  async function save() {
    status = 'Saving…';
    await saveDraft();
    status = 'Saved';
  }

  return (
    <section>
      <button @click=save>"Save draft"</button>
      <p role="status">status</p>
    </section>
  );
}
```

Click **Save draft** and the page shows `Saving…` while the request is pending.
Auwla applies the first update when the handler pauses at `await`. When the
request succeeds, the page shows `Saved`. If you also need to write to storage
or update a chart library when a value changes, use an [effect](./effects.md).

## How a list keeps its rows

In this example each row owns an input. Edit one input, then reverse the list.

```auwla
export function TaskList() {
  const tasks = [
    { id: 1, title: 'Write the guide' },
    { id: 2, title: 'Review the examples' },
  ];

  return (
    <section>
      <button @click={tasks.reverse()}>"Reverse"</button>
      <ul>
        for (const task of tasks) {
          <li key={task.id}>
            <input aria-label={task.title} value={task.title} />
          </li>
        }
      </ul>
    </section>
  );
}
```

The list uses `task.id` to match the new order to the rows it already has.
The row with key `1` moves with its input, so what you typed moves with it.
A new key creates a row. A key that disappears removes its row and runs its
cleanup. See [Conditionals and lists](./conditionals-and-lists.md#lists).

## What waits for loaded data

The comments URL needs the article's slug. Auwla starts the comments request
once the article arrives and provides that slug.

```auwla
export function Article() {
  const article = $fetch<{ title: string; slug: string }>('/api/article');
  const comments = $fetch<{ id: number }[]>(`/api/comments/${article.slug}`);

  return (
    <article>
      <h1>article.title</h1>
      <p>"{comments.length} comments"</p>
    </article>
  );
}
```

The title can appear as soon as the article arrives. The comment count appears
when the second request finishes. Use `Group pending` to show a loading message,
or add `suspend` to show the title and count together. See [Data](./data.md).

With [server rendering](./server-rendering.md), the server can send the page
with the title and count already filled in. The browser can reuse that HTML
and the data that arrived with it.

## Opaque code

When you pass a task to an external library that can change it, Auwla may have
to check several values that read the task. With `task.done = true` in your
own code, it can see exactly which field changed.

An object that a library made can hold far more than you ever look at: a map
keeps its tiles and their shapes. Auwla checks the part closest to the object and
leaves the rest alone, so a call costs about the same however much the object
holds. What you show of it, such as `map.getZoom()`, is read again after each
call. Your own data is always checked in full, also after you gave it to a
library.

For libraries that ship
source for Auwla to compile, see
[Publishing packages](./packages.md).
