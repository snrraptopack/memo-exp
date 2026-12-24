# Long lists: `virtualize`

**Status: native hosts have it; a browser does not.** On a phone and the desktop,
`<ScrollView virtualize>` and HTML scroll containers with `virtualize` (such as `<div class="messages" virtualize>`)
use Lynx's own `<list>` ([list.ts](../packages/universal/lynx/layout/list.ts)): Auwla makes the row nodes, pauses off-screen
HTML flow settlement until Lynx asks for a row (`componentAtIndex`), and jumps straight to the last row when an app
scrolls to the bottom (`scrollTop = scrollHeight`). In Dusk's journal, 13 of 65 rows are drawn as it opens.

What is left is for core Auwla: not making the far rows at all, and doing the same in a browser. It holds
decisions, so it waits. The rest of this page is about that. None of it has been tried.

## The problem

A `for` creates a row for every item. 5,000 messages are 5,000 rows, built at once and kept in memory, though
a screen shows about ten.

Auwla's lists are fast at another thing: when one item changes, only its row is touched. That does not make
the first render or the memory smaller. Solid, React, Vue and Svelte create every row too, and leave this to
libraries such as TanStack Virtual.

A plain `ScrollView` on a phone draws them all too.

## The idea

One word on the element that scrolls. Only the rows near the screen exist.

```auwla
<div class="messages" virtualize>
  for (const message of messages) {
    <MessageRow key={message.id} message={message} />
  }
</div>
```

In a universal app the word goes on the `ScrollView`, which is this `<div>` on the web.

It is turned on by the author, never by default: most lists are short, and it has costs (below). An app that
does not write it should carry none of its code.

## Built once, in core

Every target needs the same thing, so it belongs in core Auwla, on `main`. The native target then plugs in.

| Part | Where | What it does |
| --- | --- | --- |
| Which rows exist | core runtime | keeps the rows of a range, by key; creates and removes rows as the range moves |
| The range, on the web | core runtime | finds it from the scroll position and the heights of the rows |
| The rows needed, on native | `packages/universal` | Lynx's `<list>` asks for each row already; core would then make it |

## What is there already

- **A row can be made on its own.** For the usual `for`, the compiler gives the runtime a function for the
  key and one that creates a row, which can then be updated and disposed of by itself (`RowKey`,
  `RowFactory` and `RowEntry` in `packages/runtime/src/row-list.ts`). Today `createRowList` calls it for
  every item.
- **Lynx has the list.** `__CreateList` takes a function that is asked for the row at an index
  (`componentAtIndex`), and one that takes a row back (`enqueueComponent`).

## To decide

1. **A row's own state.** What happens to its `let` values, a half-typed text or an open menu, when it
   scrolls away?
   - *Lost*: simple, and memory stays small. The author keeps such state outside the row.
   - *Kept*: no surprise, but the row's values have to live somewhere without its elements.
   - *The row stays while it has state*: a middle way, if the compiler can tell which rows have any.
2. **Rows of different heights.** A row's height is known only once it is shown. Until then it is a guess,
   and correcting the guess must not make the page jump. Does the author give the guess, or is it the
   average of the rows seen?
3. **The server.** It does not know how tall the screen is. How many rows does it send, and what does the
   browser do with them as it takes over the page?
4. **Which lists qualify.** Only some take the path above (`compiler/src/optimize/row-lists.ts` has the
   rules). The others, such as rows with several root elements, go through the general one
   (`render-value.ts`). Does that one learn it too, or does the build stop with a message?
5. **Other things in the scroller.** A heading above the `for`, a "load more" below it, or two `for`s.
6. **Chat.** It opens at the newest message, and older ones added above must not move what is being read.
7. **Finding and reading.** Ctrl+F finds only the rows that exist, and a screen reader has to be told how
   many there are (`aria-setsize`, `aria-posinset`).
8. **`leave` animations**, and focus in a row that scrolls away.

## The first step

Measure, before any design: 5,000 and 50,000 rows in a browser, in the desktop window and on a phone. How long
until the first screen, how much memory, how smooth the scrolling. If a browser copes well, the web part can
wait and the native part goes first.

## Until then

- On a phone, `virtualize`. Load thousands of rows in parts too, such as the last 50 messages, and more when
  the person scrolls up.
- In a browser, a row's class can skip the drawing of rows off the screen. The rows still exist:

  ```css
  .message {
    content-visibility: auto;
    contain-intrinsic-size: auto 60px;
  }
  ```
