# Long lists

An app writes an ordinary `for`, and on a phone and the desktop only the rows near the reader are made. Nothing turns it on. A list of 12
items or fewer has all its rows at once. A browser always makes them all ([below](#a-browser)).

A row costs a phone some milliseconds, most of it before Lynx has drawn anything. With all of 2,000 rows made, a page on the desktop took
more than 8 seconds to come and 90 to leave. Now both take about 0.1.

## Who does what

| Part | Where |
| --- | --- |
| Which items have a row | the runtime asks: `packages/runtime/src/list-window.ts`. A browser installs nothing there |
| Rows the compiler writes, without state | `row-list.ts` in the runtime: one run of rows, and what is outside of it can be dropped |
| Rows with state, rows of components, and stored JSX | `render-value.ts` in the runtime: a row that was made stays, so there may be several runs |
| Which rows are near, and the room of the others | `lynx/layout/far-rows.ts` |
| Putting a new row among hundreds | `settleTouched` in `lynx/layout/flow.ts` |
| Which rows Lynx searches for what the mouse is over | `lynx/layout/out-of-sight.ts` |

## How it goes

```text
|  row 0  |  row 1  |  …  |  row 19  |  an empty box, as tall as the other 1,980 are going to be  |
```

1. **The first look** has about sixty texts, a phone's screen full. The empty box after them makes the page as long as it is going to be.
2. **As the reader scrolls**, the rows ahead are made, a few in each frame, up to one and a half windows away.
3. **A jump** (`scrollTo`, `scrollTop = …`) has the rows at its end made before it happens, so that no empty box is seen.
4. **What is read stays where it is.** A box above the reader gives up just as much as its new rows take. Where it has nothing left, the
   list is scrolled by the rest.

Rows with state stay once made, or a half-typed text would be lost. A list of rows without state drops them on a jump to a far place.

### A chat that opens at its end

It is sent there in the first frame: an effect calls `requestAnimationFrame(() => box.scrollTo(…))`. So a new list begins with two rows, which
say how much a row holds. Right before the page is drawn (`firstLook`) it looks at whether the app has asked for a frame:

- **It has not**: the first screenful is made at once.
- **It has**: that frame comes before anything is drawn. If it sends the list to its end, only the rows there are made (`showEnd`), as many as
  fill the screen (`fitting`). If not, the first screenful comes right after it.

For that the page's effects must have run before the first flush, so a new page is flushed after the last microtask (`afterMicrotasks`).

### Who asks for all of it gets all of it

`querySelectorAll`, `children`, `textContent` and what a form sends make the rows that are missing, as the app would not find them otherwise.
`querySelector` and `getElementById` look at the rows there are first.

**The framework's own parts must not ask that way.** They have `node.madeElements(selector)`, which finds only what is made.

`:nth-child`, `:last-child` and the numbers of an `<ol>` count the rows that are not made.

### Rows with anchors

A row that the compiler knows to be one element is put in by itself. Any other, such as every `<Row />` in a file that loads data, gets two
anchors, a comment before it and a text after it. They come with the row (`mountRows`), and what goes by a row's place looks for the first
element at its anchor or after it (`rowAt`).

### Where no box can stand for rows

In a line of words, a row that goes on to the right, or a list that runs upwards (`column-reverse`), the rest is made right after the first
look. The choices of a `<select>` and the shapes of a drawing are all made at once.

### What stays the same is not looked at

A box of many boxes keeps, for each child, what its place was worked out from, and looks only at those that something happened to. So
**whoever changes something about a child has to say so**: `flow.update(child)` for one child, `flow.update(null)` when only which children
there are has changed, `flow.update()` when it may count for all of them. When in doubt, the last.
`tests/lynx/many-children.test.ts` makes hundreds of random changes and compares each with a look at everything.

All children are looked at where one gives something to those after it (`.day + .row`), and where a rule goes by the place among one tag.

### What is out of sight is not searched for the mouse

The desktop's Lynx looks for what the mouse is over at each turn of the wheel and in each frame, in every element of the page: 35 ms for a
chat with 120 messages, and no profile of our own code shows it. Lynx passes over an element with `user-interaction-enabled: false`. So a box
with 24 children or more, one below the other, says that of the children more than half a window away, and takes it back before the reader
comes to them. Where children stand in no order, as in a wall of pictures, all are searched.

## When you change it

- `packages/runtime/tests/list-window.test.ts`: the kinds of rows, with random edits and windows.
- `tests/lynx/far-rows.test.ts`: scrolling, jumps, chats, grids, forms.
- `tests/lynx/out-of-sight.test.ts`: compares what the mouse finds with a search of all.
- [bench/native](../../bench/native/README.md): how long the screen stands still, and what it shows, on a real phone.
- On a real screen: a chat that opens at its end, older messages added above, scrolling back up fast, a grid of pictures. An empty box that
  is seen for a frame shows in no test.

## A browser

A browser makes every row. It is fast at that, and much goes by all rows being there: finding a word in the page, a screen reader's count,
and the server's page, which does not know how tall the window is. The runtime's part is ready for it (`installListWindows`), and nothing uses
it there. An app can skip the drawing of rows off the screen with `content-visibility: auto` and `contain-intrinsic-size: auto 60px`.
