# Keep it fast

A phone runs your code several times slower than your PC, so something that feels instant in the browser can
lag there. Three things make most of the difference.

## Show long lists in parts

A `for` makes every row, seen or not. Start with about a screen and a half, and add more as the person
scrolls:

```auwla
export function List({ rows }: { rows: Row[] }) {
  let count = 20;

  function showMore(event: Event) {
    const { scrollTop, clientHeight, scrollHeight } = event.currentTarget as HTMLElement;
    if (count < rows.length && scrollTop + clientHeight > scrollHeight - 500) {
      count += 20;
    }
  }

  return (
    <ScrollView class="list" onScroll=showMore>
      for (const row of rows.slice(0, count)) {
        <RowView key={row.id} row={row} />
      }
    </ScrollView>
  );
}
```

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

[Dusk](../../examples/dusk/README.md) does all three, in `journal.ts`, `dates.ts` and `JournalPage.auwla`.
