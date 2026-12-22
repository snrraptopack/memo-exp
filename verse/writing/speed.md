# Keep it fast

A phone runs your code several times slower than your PC, so something that feels instant in the browser can
lag there. Three things make most of the difference.

## Let the phone draw only what is near the screen

Write `virtualize` on a `ScrollView` with many rows:

```auwla
<ScrollView class="list" virtualize>
  for (const row of rows) {
    <RowView key={row.id} row={row} />
  }
</ScrollView>
```

The phone then uses [Lynx's own list](https://lynxjs.org/api/elements/built-in/list), which draws a row just
before it comes on the screen. [Long lists](./components.md#long-lists) has the details.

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
