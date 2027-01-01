# HTML tags on the native target

An app writes HTML tags, and the web build does not change. This is how the native target makes something of them. The
[guide](../../docs/native/ui-and-styling.md) says what an app's author can write.

```text
<li><Icon /> "Real-time chat"</li>
      │ compiled as on the web: ["li", 0, …]
      ▼
NativeNode "li"  ──▶  Flow decides: words, or a box  ──▶  <view> <view …/> <text>Real-time chat</text> </view>
```

## Words or a box

Lynx shows words only in a `<text>`, and what is in a `<text>` is part of its lines. So `lynx/layout/flow.ts` decides for each element, by
what is in it and by its CSS:

- **Words**, a `<text>`: it holds words, and nothing but parts of a line.
- **A box**, a `<view>`: all others. Words straight in it get a `<text>` of their own, as a browser gives them an anonymous box. Pieces
  that stand in one line without words, such as two buttons, get a row.
- **A `<scroll-view>`** with a box in it, for `overflow: auto`. **A `<blur-view>`**, for a `backdrop-filter`.
- **A line with a field in it** is a row: Lynx has no room for an `<input>` in a text.

It is worked out before a flush, once for all that changed, the innermost element first. An element can become the other sort
(`NativeNode.swapElement`). A class that changes nothing about how an element is made has nothing laid out again (`areAlike`).

- A box among words, such as a button in a sentence, has `aw-piece`, which puts its middle at the middle of the letters.
- **A text or a picture that changes between a line and a box gets a new Lynx element** (`NativeNode.standIn`). Lynx makes what is put
  in a `<text>` part of the line for good, and shows nothing of it anywhere else.
- A tag without a counterpart, such as `<embed>`, is a plain box (`PLAIN_TAGS`), and the build names where an app has one.

Which rules an element got is not told by Lynx, so the page reads the build's notes ([styles](styles.md#what-the-page-does)).

## Lists

A marker is a box of our own beside the item (`elements/lists/markers.ts`). `::before` and `::after` are `<span>`s of the page's own
(`NativeNode.generate`), laid out with the children; `.card::before` is the class `card--before`.

## Tables

Lynx has none. Each `<tr>` is a grid of its own, and all rows have the same columns: one variable on the `<table>`, `--aw-columns`.
`elements/table/table.ts` works before a frame is drawn, the innermost table first:

1. **`prepare`**: rows with something new lose the class that gives them the columns, so each cell is as wide as its words on one line.
2. **`look`**: those cells are measured. The others keep their sizes, so a new value costs one row and not the table.
3. **`share`**: `columns.ts` shares the room out as CSS says for `table-layout: auto`, in plain numbers. `<col>`, a `width` in a cell and
   `table-layout: fixed` are read here.
4. **`stretch`**: a cell with a `rowspan` is as tall as its rows.

- How narrow a column can get is an estimate of its longest word, asked for only where there is too little room.
- Cells that share their edges lie over each other by one edge. Two edges that differ are not weighed against each other.
- All widths end on a pixel of the screen, or a line between two cells is two lines at 150 %.
- A row with a `display` of its own that is no `table-*` is left as it is, for rows that become cards.

## Progress bars and meters

`elements/progress/` makes both from two views: the bar, and as much of it as is full, which is as wide as a percent. `reading.ts` has the
HTML standard's rules for `value`, `low`, `high` and `optimum`. An app's rule for a browser's part, `::-webkit-progress-value`, becomes one
for that view (`css-bars.ts`). A `<progress>` without a `value` waits, so `value={undefined}` has to take the attribute away.

## Forms

`elements/form/fields.ts` holds the state of each control and what pressing it does; `forms.ts` reads, checks and sends a form. Text fields
are [Lynx's own](page.md#text-fields). A checkbox, a radio button and a `<select>` are made of boxes and words.

- Which options are chosen is worked out in one place, `chosenOptions`. A value that no option has yet is kept (`awaited`).
- **Compiled code writes some attributes as properties.** An element without a setter for one keeps it as a field that nobody reads, and
  nothing says so. So each name in `HTML_PROPERTIES` (`packages/runtime/src/dom-props.ts`) needs a setter in `lynx/tree/tag-members.ts` or on
  the node.
- The list of a `<select>`, and a `<dialog>`, have Lynx's `native-interaction-enabled`, or a finger on them scrolls the page behind.

## Dialogs and questions

- **`<dialog>`** stands in a layer as big as the page, which has the classes of its `::backdrop` (`elements/dialog/modal.ts`).
- **`confirm()` and `alert()`** cannot stop the code, which runs on the thread that draws. The build puts `await` before each call and makes
  the function around it `async`, and so on for all that call that one in the module (`waited-calls.ts`). It refuses a function that
  gives a caller something whom it does not know: a promise counts as yes, and what was cancelled would be done.
- The compiler may write such a call as data, `callHanded(calleeOf(confirm), …)`. So may whatever else the build looks for.

## Pictures

The `width` and `height` of an `<img>` and an `<svg>` weigh less than any rule (`attribute-size.ts`), and give a picture its shape until it has
loaded. One with an SVG has Lynx's `<svg>` in its place (`elements/image/vector.ts`), one with an `object-position` a background
(`picture.ts`).

## SVG

Lynx draws an `<svg>` from one text, and no rule reaches what is in it. So the page writes that text (`elements/svg/drawing.ts`), and the
styles go into it as attributes:

- **Styles.** The build notes the rules for shapes (`css-drawings.ts`), and the page finds those for each shape (`drawing-styles.ts`).
- **What moves.** The page works out where each shape is, and gives Lynx the text again for each frame (`shape-motion.ts`, `redraw.ts`).
- **A file in an `<img>`** goes through the same steps (`drawingOfFile`), after its own `<style>` was written on each shape
  (`file-styles.ts`).
- **Words.** The desktop draws no `<text>`, and a phone only a plain one. They are written as the outlines of their letters (`words.ts`,
  `phone-words.ts`). A text with an emoji stays Lynx's.
- **What goes over the finished text** of a drawing says so itself (`rewriteDrawingsBy`).

What Lynx gets wrong in an `<svg>`, and what is written instead:

- **Clips and masks**: `limits.ts` has the one right form for each. Write none by hand. Lynx gives a group's mask to each thing in it, in a
  layer as large as the drawing, which once took 13 GB. A mask whose own shapes have a mask does nothing.
- A `<filter>` with an area much larger than the screen is left out, with what is in it.
- A color is grey unless it is `#0af`, `rgba(0, 170, 255, 0.5)` in whole numbers or a common name (`paintFor`).
- An `<svg>` and a `<g>` hand on `fill`, `stroke`, `stroke-width` and the opacities, and nothing else. `handed-on.ts` writes the rest on each
  shape.
- Dashes begin elsewhere on a circle, and some values count for nothing. `outlines.ts` says them in other words. `paint-order` and
  `vector-effect` do nothing.
- An `<image>` is scaled twice, and its place ignored, unless it has the size of its file (`pictures.ts`).

**A large `<svg>` that changes would flash empty on the desktop**, as Lynx lets go of its picture before it has the new one.
`shown-drawing.ts` has a hidden `<svg>` draw each new text first. Never set `content` on a shown element yourself. Small windows do not show
this, so test such things in a large one.

## Canvas

Ours, in `elements/canvas/`. [WebGL](webgl.md) has a page of its own.

- **The context** (`context.ts`) is the same on every host. Each call that draws becomes one paint. What needs a picture or a font that is
  not here yet waits, and all that is painted after it too, so the order stays.
- **A phone** draws with its own canvas (`CanvasUI.java`, `Canvas.m`). One hidden element draws and reads for every canvas of the page,
  and gets only what is new since the last flush. Reading pixels, measuring words and `toDataURL()` are answered at once.
- **The desktop takes no element of ours**, so a canvas there is an `<svg>` with all that was painted (`sheet.ts`). What lies under a box
  that covers it is dropped. All of it becomes one picture past 3,000 paints, or once 400 of them stay. Boxes in a grid are written as one
  path for each color (`box-grid.ts`). Pixels are read from a small painter of our own (`raster.ts`).
- **What an `<svg>` cannot say** becomes something that it can (`fitting.ts`): a conic gradient is 360 pieces, an eraser a mask,
  `multiply` the pixels that it makes.
- **Pictures** are loaded once more by the host (`apis/pictures/`), as Lynx gives nobody the pixels of an `<img>`. **Words** on the desktop are
  the outlines of their letters, read from the PC's fonts (`apis/letters/`).
- **The context is a handle** (`markHandle`): nothing in it is the app's data, so Auwla does not look through it at each call.

`examples/_device` has a page that paints one of everything and reads it back, on every platform and in a browser.

## Elements in code

- **An element's own members** that the tree does not need itself are in `lynx/tree/element-members.ts`. The tests do the same steps in a
  DOM beside it and compare.
- **Selectors** are read by `select.ts`: tags, classes, ids, attribute tests, descendants and children.
- **`getBoundingClientRect` gives Lynx's last layout.** A browser lays the page out anew first, which here would be a flush inside a
  handler. So what the handler has just changed is in the answer only two frames later. Lynx leaves every `transform` out, and `boxIn` puts
  them in.
- **On Android it is asked with `requestUIInfo`** (`measure.ts`). `boundingClientRect` answers later while the phone has still to place its
  views, and the first question in a handler made all further ones answer with zeros. What can wait still uses it.
- **The app's modules load inside the app**, once the page has the host's data (`prepareApp`), so that a module can read a saved value and
  its `$effect` belongs to the app.
- An `<audio>` has Lynx's `<video>` as its player, made when it is first played (`elements/video/sound.ts`).
