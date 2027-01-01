# Long lists

An app writes an ordinary list, and on a phone and the desktop only the rows near the reader are made. Nothing turns it on:

```auwla
<ul class="messages">
  for (const message of messages) {
    <MessageRow key={message.id} message={message} />
  }
</ul>
```

A list of 12 items or fewer has all its rows at once. A browser always makes them all ([below](#a-browser)).

## Why

A row costs a phone some milliseconds, most of it before Lynx has drawn anything. On the desktop, 2,000 rows kept the page away for 8 to
12 seconds, and leaving that page took longer still. What a list costs now, on the same PC:

| | All rows made | Now |
| --- | --- | --- |
| 500 rows, until the page is there | 1.7 s | 0.1 s |
| 2,000 rows, until the page is there | 8 s and more | 0.1 s |
| Leaving a page with 2,000 rows | 90 s | under 0.1 s |
| One step of scrolling, with 750 rows made | 243 ms | 36 ms, of which 33 are the two frames it waits |

On Google's emulator a chat of 1,500 messages opens at its last one after 0.9 s, and after 0.2 s the second time.

## Who does what

| Part | Where |
| --- | --- |
| Which items have a row | the runtime asks: [list-window.ts](../../packages/runtime/src/list-window.ts). A browser installs nothing there, and pays for one `null` |
| Rows the compiler writes, without state | [row-list.ts](../../packages/runtime/src/row-list.ts): one run of rows, and what is outside of it can be dropped |
| Rows with state, rows of components, and stored JSX | [render-value.ts](../../packages/runtime/src/render-value.ts): a row that was made stays, so there may be several runs |
| Which rows are near, and the room of the others | [far-rows.ts](../../packages/universal/lynx/layout/far-rows.ts) |
| Putting a new row among hundreds | `settleTouched` in [flow.ts](../../packages/universal/lynx/layout/flow.ts) |
| Which rows Lynx searches for what the mouse is over | [out-of-sight.ts](../../packages/universal/lynx/layout/out-of-sight.ts) |

## How it goes

```text
|  row 0  |  row 1  |  …  |  row 19  |  an empty box, as tall as the other 1,980 are going to be  |
```

1. **The first look** has about sixty texts: a phone's screen full. The empty box after them makes the page as long as it is going to be.
   Until the page is about to be drawn there are two rows only ([below](#a-chat-that-opens-at-its-end)).
2. **As the reader scrolls**, the rows ahead are made, a few in each frame, up to one and a half windows away.
3. **A jump** (`scrollTo`, `scrollTop = …`) has the rows at its end made before it happens, so that no empty box is seen.
4. **What is read stays where it is.** A box above the reader gives up just as much as its new rows take. Where it has nothing left, the
   list is scrolled by the rest.

Rows that were made stay. With state they have to: a half-typed text would be lost. Only a list of rows without state drops them, on a
jump to a far place, as it makes them again quickly.

### A chat that opens at its end

It is sent there in the first frame, as chats do on the web: an effect calls `requestAnimationFrame(() => box.scrollTo(…))`. The rows of its
start were made and laid out by then, for nobody. So a new list begins with two rows, which say how much a row holds. Right before the
page is drawn (`firstLook`) it looks at whether the app has asked for a frame:

- **It has not**: the first screenful is made at once.
- **It has**: that frame comes before anything is drawn. If it sends the list to its end, only the rows there are made (`showEnd`), as many
  as fill the screen by the height of the two that Lynx has laid out by now (`fitting`). If not, the first screenful comes right after it.

For that the page's effects must have run before the first flush. They run in microtasks, so a new page is flushed after the last of these
(`afterMicrotasks`, [microtasks.ts](../../packages/universal/lynx/web-platform/microtasks.ts)), as a browser draws only then.

### Who asks for all of it gets all of it

`querySelectorAll`, `children`, `textContent` and what a form sends make the rows that are missing, as the app would not find them
otherwise. That takes as long as making them does, about a second for 1,200, so an app that wants to be fast asks for one row:
`querySelector` and `getElementById` look at the rows there are first.

**The framework's own parts must not ask that way.** They have `node.madeElements(selector)`, which finds only what is made. The router looks for
the page's links after each navigation, and with `querySelectorAll` it had every list on the page make all its rows.

### Rows of any kind

A row that the compiler knows to be one element is put in by itself. Any other gets two anchors, a comment before it and a text after it. That
is every `<Row />` in a file that loads data (`plan.sourceFlow`, `retained-list-index.ts`), so most rows of most apps. Until 31 December 2026
such a list had all its rows made at once: 200 messages stood still for 1.3 s after the press on a Nokia G21, and 0.4 s without them. Now their
anchors come with them (`mountRows`), and what goes by a row's place looks for the first element at its anchor or after it (`rowAt`).

`:nth-child`, `:last-child` and the numbers of an `<ol>` count the rows that are not made.

### Where no box can stand for rows

In a line of words, a row that goes on to the right, or a list that runs upwards (`column-reverse`), the rest is made right after the
first look. The choices of a `<select>` and the shapes of a drawing are all made at once.

### What stays the same is not looked at

Each new row used to have the layout of all the others worked out again. Now a box of many boxes keeps, for each child, what its place was
worked out from, and looks only at those that something happened to. So **whoever changes something about a child has to say so**:
`flow.update(child)` for one child, `flow.update(null)` when only which children there are has changed, and `flow.update()` when it may count
for all of them. When in doubt, the last. `tests/lynx/many-children.test.ts` makes hundreds of random changes and compares each with a look
at everything.

This goes by the children the list has, not by what the app's CSS asks for elsewhere. All of them are looked at where a child gives something
to those after it (`.day + .row`), and where they are of several tags and a rule goes by the place among one tag (`:first-of-type`).

### What is out of sight is not searched for the mouse

The desktop's Lynx looks for what the mouse is over about three times at each turn of the wheel, and once more in each frame. It goes into
every element of the page, wherever that is, as the content of an HTML element may stand out past its edge (`overflow: visible`). A chat
with 120 messages has 4,200 elements, and each turn of the wheel took 35 ms. The next frame waits until every turn so far has had its
answer: the chat stood still for one to two seconds, and then it was at its end. No profile of the page's own code shows any of this.

Lynx passes over an element with `user-interaction-enabled: false`, and over all that is in it. So a box with 24 children or more, one below
the other, says that of the children that are more than half a window away from what is seen, and takes it back before the reader comes to
them. Only the mouse asks for it, so an app cannot tell. On the PC above, with all 120 messages made and 60 turns of the wheel:

| | Before | Now |
| --- | --- | --- |
| The longest frame, down | 2,275 ms | 43 ms |
| The longest frame, up | 1,488 ms | 50 ms |
| A frame on average | 43 to 226 ms | 21 ms |

Where the children turn out to stand in no order, as in a wall of pictures that the app puts in place itself, all of them are searched as
before. A phone looks once, as the finger comes down, so it has none of this.

## To look at when you change it

- `packages/runtime/tests/list-window.test.ts`: the three kinds of rows, with random edits and windows.
- `packages/universal/tests/lynx/far-rows.test.ts`: scrolling, jumps, chats, grids, forms.
- `packages/universal/tests/lynx/out-of-sight.test.ts`: searches the page as Lynx does, and compares what the mouse finds with a search of all.
  Both are on the page of `laid-out-page.ts`, which lays its boxes out one below the other.
- [bench/native](../../bench/native/README.md): how long the screen stands still, and what it shows, on a real phone.
- On a real screen: a chat that opens at its end, older messages added above, scrolling back up fast, a grid of pictures. An empty box that
  is seen for a frame shows in no test.

## A browser

A browser makes every row. It is fast at that, and much of what an app may count on goes by all rows being there: finding a word in the page
(Ctrl+F), a screen reader's count of them, and the server's page, which does not know how tall the window is. The runtime's part is ready for
it (`installListWindows`), and nothing uses it there. Until something does, a class can skip the drawing of rows off the screen:

```css
.message {
  content-visibility: auto;
  contain-intrinsic-size: auto 60px;
}
```
