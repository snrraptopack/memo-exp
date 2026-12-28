# Keep it fast

A phone runs your code several times slower than your PC, so something that feels instant in the browser can
lag there. Three things make most of the difference.

## Long lists

Write an ordinary list. A phone and the desktop make only the rows near the reader, and the others as they scroll:

```auwla
<ul class="list">
  for (const row of rows) {
    <RowView key={row.id} row={row} />
  }
</ul>
```

Two thousand rows open as fast as twenty. There is nothing to turn on, and it works in a page that scrolls and in a box of your own with
[`overflow-y: auto`](./scrolling.md). A row keeps its state when it is scrolled away, and rows added above do not move the ones being read.

- **Give each row a `key`** that belongs to the item, such as its `id`.
- **Ask your data, not the page, for what is in the list.** `querySelectorAll` and `children` have to make every row
  first, which takes about a second for a thousand of them:

  ```js
  // Not like this
  const unread = list.querySelectorAll('.unread').length;

  // Like this
  const unread = messages.filter((message) => message.unread).length;
  ```

- A list that goes on to the right, or that runs upwards with `flex-direction: column-reverse`, has all its rows made right after it is
  first shown. For a chat, scroll to its end instead: `list.scrollTop = list.scrollHeight`.

## Work things out when the data changes, not in the component

A component runs its calculations again whenever something they read changes. Sorting, counting and grouping
belong where the data is written, with the result kept as a field the component reads.

**Keep a store as plain data with functions beside it**, rather than a class whose methods a component calls:

```ts
export const journal = { pages: {}, rows: [] };

export function writePage(day, change) {
  journal.pages = { ...journal.pages, [day]: change };
  journal.rows = rowsOf(journal.pages);
}
```

Calling a method on a large store is slow for now: see [the bug](../auwla-bugs.md#calling-a-method-on-something-large-is-slow-and-slower-the-more-it-holds).

## Give rows ready texts

Format a row's date and numbers once, when the row is made, not inside the row's component.

[Dusk](../../examples/dusk/README.md) does all three, in `JournalPage.auwla`, `journal.ts` and `dates.ts`.
