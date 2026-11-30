# How it works

Auwla compiles a component into setup code and instructions for updating the
places where its values appear. Follow one change from an event through the
calculations it affects to the text the browser updates.

## From a write to a DOM update

In this `.auwla` component, the quantity and unit price feed the total shown
in the paragraph.

```tsx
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
      <button onClick={addTwo}>"Add two"</button>
    </section>
  );
}
```

1. When the component appears, setup creates its state and builds the DOM.
   The compiler can prepare the fixed markup, including the heading, ahead of
   time. It connects the paragraph's text to `label`.
2. The handler writes `quantity` twice in the same synchronous stretch. Each
   write marks the affected work. The browser can apply their result together.
3. `total` reads `quantity`, and `label` reads `total`, so the calculation moves
   through that chain. With quantity now at `3`, the text binding gets `Total: 30`.
4. The generated update writes the paragraph's text. The heading and button
   keep their DOM nodes, and the setup log stays at one line for this mount.

You can declare a mutable array with `const` or a derived value with `let`.
The compiler follows reads and writes. See
[State and derived values](./state-and-derived.md) for assignments, objects,
and ordinary function calls in the calculation.

## How a calculation is selected

Each calculation has inputs. An initializer like `const result = search(query)`
can run again when its inputs change. A calculation that uses the result then
gets the updated value. The resulting change can reach text, an attribute, a
branch, or another component's prop.

The unit of work can be a statement or a group of statements. For example, a
loop that builds a total can reset the accumulator and run again when a row
changes. An unrelated input can update another binding without restarting that
loop. See [the order example](./state-and-derived.md#statements-in-the-body-run-again).

If a later handler assigns a derived `let`, that write becomes the source of
its value. For the editable-copy pattern, see
[Changing a derived value](./state-and-derived.md#changing-a-derived-value).

## When the page updates

Writes in one synchronous stretch are batched. At an `await`, Auwla lets the
updates before the pause through. Changes after the promise resolves form a
new stretch.

```ts
async function save() {
  status = 'Saving…';
  await saveDraft();
  status = 'Saved';
}
```

`Saving…` reaches the DOM while the request is pending. `Saved` reaches it
after the request succeeds. An [effect](./effects.md) is useful when something
outside the rendered page, such as `localStorage` or a library, needs to
follow a value as well.

## How a list keeps its rows

In this example each row owns an input. Edit one input, then reverse the list.

```tsx
export function TaskList() {
  const tasks = [
    { id: 1, title: 'Write the guide' },
    { id: 2, title: 'Review the examples' },
  ];

  function reverse() {
    tasks.reverse();
  }

  return (
    <section>
      <button onClick={reverse}>"Reverse"</button>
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

A ready value can feed both markup and another read. If the second read needs
the first result, it starts after that input becomes available.

```tsx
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

The title can appear once the article is ready. The comment count waits for
its own response. `Group` supplies the feedback for these waits, and `suspend`
can wait for both values before revealing a section. See [Data](./data.md).

During [server rendering](./server-rendering.md), the server can settle these
reads and send the HTML with their results. The browser can reuse the rendered
nodes and the data that arrived with them.

## Opaque code

The compiler can follow calls and data it can see. When an external function
can read or change an object, Auwla uses a conservative update path so the UI
can reflect possible changes. That can do more work than a calculation with
known inputs. For libraries that ship source for Auwla to compile, see
[Publishing packages](./packages.md).
