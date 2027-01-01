# HTML tags on the native target

An app may write HTML tags, and an app that exists already can keep its markup. The web build does not change: the
tags are already what a browser wants. This is how the native target makes something of them.
[How to write them](../../verse/writing/html.md) is in the native docs.

```text
<li><Icon /> "Real-time chat"</li>
      │ compiled as on the web: ["li", 0, …]
      ▼
NativeNode "li"  ──▶  Flow decides: words, or a box  ──▶  <view> <view …/> <text>Real-time chat</text> </view>
```

## Words or a box

Lynx shows words only in a `<text>`, and what is in a `<text>` is part of its lines. A browser is not so strict, so
[flow.ts](../../packages/universal/lynx/layout/flow.ts) decides for each element, by what is in it and by its CSS:

- **Words**, a Lynx `<text>`: it holds words, and nothing but parts of a line.
- **A box**, a `<view>`: all others. Words straight in it get a `<text>` of their own, as a browser gives them an anonymous
  box. Pieces that stand in one line without words, such as two buttons, get a row.
- **A `<scroll-view>`** with a box in it, for `overflow: auto`.
- **A `<blur-view>`**, for a `backdrop-filter`. Words in it get a `<text>` of their own, as it shows none.
- **A line with a field in it** is a row, with its words as pieces: Lynx has no room for an `<input>` in a text.

A box among words, such as a button in a sentence, gets the class `aw-piece`, which puts its middle at the middle of the
letters. Android would otherwise stand it on the line by its lower edge.

It is worked out before a flush, once for all that changed, the innermost element first. An element can become the
other sort: `NativeNode.swapElement` puts another Lynx element in its place, with its classes and listeners.

**A text or a picture that changes between a line and a box gets a new Lynx element** (`NativeNode.standIn`). Lynx makes what
is put in a `<text>` part of the line for good (`inline-text`, `inline-image`), and shows nothing of it anywhere else. Android's Lynx
also loses a text that goes straight from a box into a line, or from one line into another. A `<span>` that gained a margin was gone
from the screen, and gone again when it lost it.

## Out of the line

Lynx counts all of an `absolute` box from the box it is in. A browser differs in two things, and
[apart.ts](../../packages/universal/lynx/layout/apart.ts) puts them right after each layout, by where Lynx has the others:

- **Without a `top` or a `bottom`** a box stays as far down as it would be in the line, and without a `left` or a `right` as far
  across. A menu stands under its button that way. In Lynx it lay over the button. So `Flow.boxes` puts a marker without a size in the
  line, also among words, and the box goes where the marker is. A flexbox would give a marker its `gap`. There Lynx has the right end
  or the middle by itself, and forgets the padding.
- **`top: 0` and `width: 50%` count from the nearest box around with a `position`**, a `transform` or a `filter`, and else from the
  window. The button that closes a dialog often stands in a head without one. The sides and the percents are written anew for the box it is in.

A box that has both sides said and is in a box with a `position` costs nothing. Nor does one of a pixel, `sr-only`. The box may have a
`transition: all`: it has none for the one flush that puts it right, or it would slide there from the wrong place.

## What the CSS says

Lynx applies the CSS and does not say which rules an element got. The build therefore notes the rules that decide how an
element is made (`StyleHint` in [css-notes.ts](../../packages/universal/src/css/css-notes.ts)): `display`, `overflow`, a size or an edge
of its own, `position: absolute`, `text-align`, `object-fit`, `backdrop-filter`. The page compares the element's own classes with them, and where a
rule asks for classes further out, such as `.hero h1`, those of the elements around it
([style-notes.ts](../../packages/universal/lynx/styles/style-notes.ts)). So an element changes its sort with a class that comes later, or as
the window gets wider.

**An element's own `style` counts too, and over the rules.** `style="overflow-y: auto"` makes a list that scrolls
([own-hints.ts](../../packages/universal/lynx/styles/own-hints.ts)). Both read a declaration with the same function
([built-styles.ts](../../packages/universal/src/shared/built-styles.ts)), so put a new one there.

- **A rule is read as a whole** ([css-rules.ts](../../packages/universal/src/css/css-rules.ts)). A value for wide windows written inside a rule breaks
  it in pieces once the rules are flat, and what `align-items` has to become depends on `display` and the columns. So the pieces are
  put back together first, as far as no rule between them says something of the same.

- **A tag is a class**: `h1` is `.aw-h1`. A tag must weigh less than a class, so when an app styles tags, each of its own classes is
  written three times (`.card.card.card`), which Lynx counts as three. So is one for a place or an attribute. An app with
  `nav ul li a` has every class written five times, as that names four tags, and an `id` is written as often as it takes to win over the
  classes. What stands in a `:where()` is written once. [css-weights.ts](../../packages/universal/src/css/css-weights.ts) works it out
  for the app, and tells the page how much a rule weighs where its classes do not say (`weight` in a note).
- **What Lynx does not select by is a class that the page gives**: a place, an attribute, what comes before
  ([css-siblings.ts](../../packages/universal/src/css/css-siblings.ts)), what an element is not and what is in it
  ([css-states.ts](../../packages/universal/src/css/css-states.ts)). `.tab:not(.active)` is `.tab.aw-not-0`, and the page works that out from
  the element's other classes. For `:has()` it looks into the elements before each flush in which a class, or an element, has changed
  ([has.ts](../../packages/universal/lynx/styles/has.ts)). An app without a `:has()` does none of that.
- **`:hover` is a class** that the page gives as the mouse comes and goes ([hover.ts](../../packages/universal/lynx/tree/hover.ts)), and only to those that
  a rule names with it.
- **What `@media` asks beyond the size and the dark look** is a class of the page while it holds
  ([css-media.ts](../../packages/universal/src/css/css-media.ts)), and `@container` one of the box
  ([css-containers.ts](../../packages/universal/src/css/css-containers.ts)). Both are read by
  [media-query.ts](../../packages/universal/lynx/window/media-query.ts), as `matchMedia` is.
  - A query adds nothing to what a rule weighs, and a class does. So this one is written once and all others more often, and each
    rule that comes after one with a query names a class of its own once more (`keepOrder`). Before 2026-12-31 `.pill` in a query won over a
    plain `.pill.active`.
  - Who knows what is in [css-queries.ts](../../packages/universal/src/css/css-queries.ts). On the desktop the dark look is asked of the page
    too, as Lynxtron can't tell its engine of it. On a phone, what is for a mouse is left out as the app is built.
- **`@layer` is an order.** [css-cascade.ts](../../packages/universal/src/css/css-cascade.ts) puts the rules of the layers first, over all style sheets
  of the app, and has every rule of a later one name so many classes more that the lightest wins over the heaviest of the earlier. Between two
  rules of one layer nothing changes. A rule with no class gets the one that all of HTML's tags have, `button.aw-html`. Only a rule for the
  page itself, `:root`, has nothing to write more often, and loses to one of an earlier layer that names more.
- **The `width` and `height` of an `<img>` and an `<svg>`** weigh less than any rule, as in a browser. They are variables on the element
  ([attribute-size.ts](../../packages/universal/lynx/styles/attribute-size.ts)), which a first rule in `initial-values.css` reads. For a picture they also
  give its shape until it has loaded, so `width: 100%; height: auto` keeps the room it will need.
- **`fill`, `stroke` and all that styles a shape.** Lynx draws an `<svg>` from one text, and no rule reaches what is in it. The build notes the
  rules for a drawing or a shape and takes them out of Lynx's CSS ([css-drawings.ts](../../packages/universal/src/css/css-drawings.ts)). The page
  finds those for each shape, by its tag, classes, attributes and place, and writes what they say into the text as attributes
  ([drawing-styles.ts](../../packages/universal/elements/svg/drawing-styles.ts)). A rule for `.high` alone may be for a shape or a box. Its `fill` is noted
  in any case, and its `opacity` only if the app's code has such a shape. Only apps with an `<svg>` have that file in their bundle. An `<svg>` has the
  class `aw-svg` for the notes, and stays a tag in Lynx's CSS.
- **A shape that moves**, by `transition`, `animation` or `animate()`. The build notes the frames that a drawing needs (`takeDrawnStep`,
  [css-drawings.ts](../../packages/universal/src/css/css-drawings.ts)), and [shape-motion.ts](../../packages/universal/elements/svg/shape-motion.ts) works out
  where each shape is. While something moves, `showNext` ([redraw.ts](../../packages/universal/elements/svg/redraw.ts)) gives Lynx the text again for each
  frame. The styles are not looked up again for that: `nextOf` writes only what moves. The loop ends with the last movement, and as the drawing leaves
  the page. `currentColor` goes along with the `transition` of the element that has the color. How long an outline is, for `pathLength` and
  `getTotalLength()`, is in [path-measure.ts](../../packages/universal/elements/svg/path-measure.ts). Each of the two files is only in apps that need it.
- **The size of an `<svg>`** follows from its `viewBox` where one side is said, by `aspect-ratio`. With no side said, it is as wide as what it
  stands in (`sizeDrawing` in [redraw.ts](../../packages/universal/elements/svg/redraw.ts)).
- **The first styles** a browser gives the tags are in [html.css](../../packages/universal/lynx/styles/html.css).
- **Nested rules** are taken apart by Lightning CSS, before the rest.
- **A marker of a list** is a box of our own beside the item ([markers.ts](../../packages/universal/elements/lists/markers.ts)).
- **A shape by the size of its box**, such as a `polygon()`, the page writes as a `path()` in pixels
  ([clips.ts](../../packages/universal/lynx/layout/clips.ts)).
- **An `<img>` with an SVG** has Lynx's `<svg>` in its place ([vector.ts](../../packages/universal/elements/image/vector.ts)), and one with an
  `object-position` a background ([picture.ts](../../packages/universal/elements/image/picture.ts)), as Lynx's image has neither.
  The file's text goes through the same steps as an `<svg>` of the page (`drawingOfFile`, [redraw.ts](../../packages/universal/elements/svg/redraw.ts)):
  its colors in Lynx's words, its words as outlines, its pictures in their places. One step comes before: Lynx reads no `<style>`, and a file with
  one showed nothing at all, so [file-styles.ts](../../packages/universal/elements/svg/file-styles.ts) writes on each shape what the file's own rules say.
  An SVG file in an `<svg>` of a phone's page takes that step too. The build looks for words and pictures in the files that the app imports and in
  those of `public/` that it names (`drawingsOf`, [public-files.ts](../../packages/universal/src/build/public-files.ts)).
- **What Lynx lacks** is said in other words by [css-values.ts](../../packages/universal/src/css/css-values.ts). Lynx leaves out a
  declaration it does not know without a word.
- **Rsbuild's own Lightning CSS step is off.** It joins `top`, `right`, `bottom` and `left` into `inset`, which Lynx does not know.
  Such an element had no size at all.

## Tables

Lynx has no table. Each `<tr>` is a grid of its own, so it can have a background, an edge and a press as any box, and what makes a table of
the rows is that all have the same columns: one variable on the `<table>`, `--aw-columns`
([html.css](../../packages/universal/lynx/styles/html.css)). [table.ts](../../packages/universal/elements/table/table.ts) is only in apps with a
`<table>` (`HAS_TABLE`, [css-tables.ts](../../packages/universal/src/css/css-tables.ts)). It works before a frame is drawn, and the innermost table
goes first:

1. **`prepare`**, before the layout: rows with something new in them lose the class `aw-row-laid`, which gives a row the table's columns. Each cell
   is then as wide as all its words on one line.
2. **`look`**, after it: those cells are measured. Cells of other rows keep the sizes they had, so a new value costs one row and not the table.
3. **`share`**: [columns.ts](../../packages/universal/elements/table/columns.ts) shares the room out as CSS says for `table-layout: auto`. It has no
   elements in it, so its tests are numbers only. `<col>`, a `width` in a cell and `table-layout: fixed` are read here, from what the build
   noted (`tableHints`).
4. **`stretch`**: a cell with a `rowspan` is as tall as its rows, which only this layout says. What it needs more is shared out among them.

- **How narrow a column can get** is an estimate of its longest word (`leastOf`), and is only asked for where there is too little room. Lynx has no
  `min-content`.
- **Cells that share their edges** lie over each other by one edge (`--aw-cell-over`). All widths end on a pixel of the screen, or a line between
  two cells is two lines at 150%. Two edges that differ aren't weighed against each other.
- **A table in a box with `overflow-x: auto`** may be as wide as it wants to be. `scrollerAround` looks for that box, as the layout gives the
  table the same width either way.
- **Rows as cards.** With a `display` of its own that is no `table-*`, a row is left as it is (`asPart`).
- **A class that changes nothing about how an element is made**, such as one for a hover, no longer has its surroundings laid out again
  (`areAlike`, [flow.ts](../../packages/universal/lynx/layout/flow.ts)). This holds for all elements, and without it a table would be measured at
  each move of the mouse.

## Progress bars and meters

[elements/progress/](../../packages/universal/elements/progress/) makes a `<progress>` and a `<meter>` on every platform, from two views: the
bar (`aw-bar`), and as much of it as is full (`aw-bar-fill`). [reading.ts](../../packages/universal/elements/progress/reading.ts) has the rules of the
HTML standard for `value`, `max`, `low`, `high` and `optimum`, with nothing of Lynx in it.

- The full part is as wide as a percent of the bar, so an app's own `transition: width` moves it.
- An app's rule for a browser's part of the bar, `::-webkit-progress-value`, becomes one for that view
  ([css-bars.ts](../../packages/universal/src/css/css-bars.ts)). In Firefox `::-moz-progress-bar` is the full part, not the bar.
- A `<progress>` without a `value` waits: `aw-bar-waits` moves the full part from side to side. So `value={undefined}` has to take the
  attribute away, which compiled code does on the web too (`isProperty`, in the compiler's `core/plan/jsx.ts`).
- An element that has no `flow` shows nothing of its children, so the words in a `<progress>`, for browsers without one, are not there.
- Only an app with one of the two has the code (`BROWSER_PARTS`).

## Forms

[fields.ts](../../packages/universal/elements/form/fields.ts) holds the state of each control and what pressing it does, and
[forms.ts](../../packages/universal/elements/form/forms.ts) reads, checks and sends a whole form. Text fields are Lynx's
own. A checkbox, a radio button and a `<select>` are made of boxes and words, since Lynx has none.

Which options of a `<select>` are chosen is worked out in one place, `chosenOptions`, for its words, its `value`, its list and its
form. Each option says whether it is on. A value that no option has yet is kept (`awaited`), as the options may come after it.

Compiled code writes some attributes as properties where their value may change: `required={isNew}`. An element without a setter for one
keeps it as a field of its own that nobody reads, and nothing says so. So each name in `HTML_PROPERTIES` of core's
[dom-props.ts](../../packages/runtime/src/dom-props.ts) needs a setter in
[tag-members.ts](../../packages/universal/lynx/tree/tag-members.ts) or on the node itself.

The list of a `<select>`, and a `<dialog>`, have Lynx's `native-interaction-enabled`. Android gives a finger to the view under one
that has no use for it, so without this the page scrolled behind them.

`$forms` in core takes an event whose element is an `HTMLFormElement`, and reads it with `new FormData(form)`. The page has both:
the name is a class that knows a native `<form>` by its tag, and `FormData` asks the form for its entries.

## Canvas

Lynx has no `<canvas>`. Ours is in [elements/canvas/](../../packages/universal/elements/canvas/canvas.ts), and only an app with a `<canvas>` gets it.

- **The context** ([context.ts](../../packages/universal/elements/canvas/context.ts)) is the same on every host. Each call that draws becomes one paint: a box, a
  shape, words, a picture, pixels or blank. What needs a picture or a font that is not here yet waits, and all that is painted after it waits too
  (`Canvas.paint`), so the order stays that of the calls. An app that reads meanwhile gets a copy with all but what is really missing
  (`Canvas.readable`). Until 2026-12-31 it got nothing of what was painted after the first word.
- **A phone** draws with its own canvas: Android with its `Canvas`, the iPhone with Core Graphics. One hidden element, the workshop ([phone-board.ts](../../packages/universal/elements/canvas/phone-board.ts),
  [CanvasUI.java](../../packages/universal/elements/canvas/android/CanvasUI.java), [Canvas.m](../../packages/universal/elements/canvas/ios/Canvas.m)), draws and reads for every canvas of the page by its name, also for one that is on no page. It
  gets only what is new since the last flush, as lines of text. Reading pixels, measuring words and `toDataURL()` are answered at once.
  Core Graphics counts upwards from the bottom, so its canvas is turned over first, and pictures and letters once more
  ([CanvasPicture.m](../../packages/universal/elements/canvas/ios/CanvasPicture.m)). `examples/_device` has a page that paints one of everything and
  reads it back; it says the same in a browser, on the desktop and on both phones, or which painting differs.
- **The desktop's Lynx takes no element of ours**, so there a canvas is an `<svg>` with all that was painted
  ([sheet.ts](../../packages/universal/elements/canvas/sheet.ts)). What lies under a box that covers it is dropped. All of it becomes one
  picture past 3,000 paints, or once 400 of them stay from one drawing to the next, as strokes do that follow one another. An app that
  paints everything anew each time has none that stay, and goes on being shapes. Boxes of one size that stand in a grid are kept as cells and written as one path for each colour
  ([box-grid.ts](../../packages/universal/elements/canvas/box-grid.ts)), with only the rows written again that changed: Lynx draws 1,024 squares so in
  2 ms, and as a `<rect>` each in 8. The same drawing as before is not given to Lynx at all. An app that painted all 1,024 squares for each move
  of the mouse stood still for 157 to 235 ms each time, and now for about 50. Pixels are read from a small painter of our own ([raster.ts](../../packages/universal/elements/canvas/raster.ts)), and
  `toDataURL()`, which must answer at once, makes its file in the page too ([png.ts](../../packages/universal/elements/canvas/png.ts),
  [jpeg.ts](../../packages/universal/elements/canvas/jpeg.ts)).
- **A canvas is not resampled there.** An `<svg>` stays shapes, so it is as sharp as the screen, sharper than a browser's canvas. The picture that takes the
  place of many paints ([still.ts](../../packages/universal/elements/canvas/still.ts)) is made in exactly as many pixels as the screen shows it in. Measured side by side with
  thousands of strokes left as shapes: no pixel differs by more than 1 of 255, at 640, 400 and 160 CSS pixels wide.
- **Pictures** ([pictures.ts](../../packages/universal/elements/canvas/pictures.ts)) are loaded once more by the host (`apis/pictures/`), as Lynx gives nobody the pixels of an
  `<img>`. The desktop's host turns a photo upright by its Exif, and Lynx draws the pixels of a WebP or a GIF, which the host cannot read.
- **Words on the desktop** ([words.ts](../../packages/universal/elements/canvas/words.ts)) are the outlines of their letters, which the host reads from the PC's own font files
  (`apis/letters/`): Lynx has no words in an `<svg>`. A font with all weights in one file is read too.
- **What an `<svg>` cannot say** becomes something that it can: a conic gradient is 360 pieces, an eraser a mask, hard edges a picture with larger
  pixels ([fitting.ts](../../packages/universal/elements/canvas/fitting.ts)). A mix that looks at the colour below it, such as `multiply`, becomes the
  pixels that it makes, only where it is painted. One that changes what is beside it, such as `source-in`, makes all of the canvas pixels.
- **The context is a handle** (`markHandle`): nothing in it is the app's data. Without that, Auwla looked through all that was painted, at each call.
  A call that is handed only handles and numbers, such as `fillRect(x, y, 20, 20)`, is also observed without a snapshot
  (`holdsNoData` in [mutation.ts](../../packages/runtime/src/mutation.ts)), as Lynx's engine only interprets: 25 µs a call, where it was 55.
  In a plain function the names are handed over as they are (`observeAliases`), which makes no functions for them.

A drawing app that paints all 1,024 squares anew for each stroke takes about 50 ms for that on the desktop, some 20 of them in the app's own loop.
Drawing only the square that changed takes 5 ms.

How long the page is held up by one move of the hand on the desktop, beyond the frame it is in, on a canvas of 640 by 640 with 60 moves:

| | Middle | Slowest |
| --- | --- | --- |
| A brush | 7 ms | 28 ms |
| A brush over 2,000 lines painted before | 15 ms | 85 ms |
| An eraser over 500 lines | 12 ms | 40 ms |
| `multiply` | 16 ms | 137 ms |

**A large `<svg>` that changes would flash empty on the desktop**, and so would a canvas there. As Lynx gets a new `content`, it lets go of the picture it has, and
draws the new one beside its work on the frame. A small one is there in time. On a canvas as wide as 840 of the page's pixels, live painting left 13 frames
in 12 seconds without it, and a smaller window showed none, so test such things in a large one too. Now
[shown-drawing.ts](../../packages/universal/elements/svg/shown-drawing.ts) has a hidden `<svg>` beside the page draw each new text first. The one on the page gets
the text once that one has its picture, which Lynx shares between all with the same text. Both `<canvas>` and `<svg>` go through it, from 90,000 of the
screen's pixels on. Never set `content` on a shown element yourself.

- 51 seconds of recorded live painting gave no empty frame, 9 of them in `auwla desktop`'s own window.
- Lynx draws plain shapes with the processor. An empty group with an `opacity` has the graphics card do it, which gave 9 to 14 drawings in a second and not 4 to 7.
  Its edges are a little coarser, so the last drawing is made finely a quarter of a second later. One with only squares does not need that.
- A new drawing takes about 0.1 s until it is seen in a window that large, and most of that is Lynx's own.

**Never ask Lynx for a `takeScreenshot` from the page's own thread.** The desktop's Lynx (Lynxtron 0.0.34) runs the answer's callback in the thread that
made the picture, `lynx.clay.io`, while the page's own thread goes on running the app. Two threads in one JavaScript engine damage its memory. About
one start in three of a page with several pictures then stood still for good, within the engine's garbage collector, and others crashed. It looked like
a slow machine, as it never happened twice in the same place. The background thread asks now ([shots.ts](../../packages/universal/elements/canvas/shots.ts)), where Lynx hands
the answer over as it should. The answers of `boundingClientRect` and the like come in the page's own thread and are safe.

**What the desktop's Lynx gets wrong in an `<svg>`**, each found by trying it, and what is written instead ([as-svg.ts](../../packages/universal/elements/canvas/as-svg.ts)):

- **Clips and masks**, for which [limits.ts](../../packages/universal/elements/svg/limits.ts) has the one right form. The canvas and an app's own `<svg>`
  ([drawing.ts](../../packages/universal/elements/svg/drawing.ts)) both use it; write none by hand. Lynx gives a group's mask to each thing in the group, in a layer
  as large as the drawing: an eraser over 500 lines took 13 GB within half a second, which ended the window and the Android emulator beside it. It applies
  both before the element's own transform. And it goes by how bright a mask's shapes are or by how opaque, but by only one of them, depending on whether
  something under the mask has a mask too. A mask whose own shapes have a mask still does nothing, in an app's own `<svg>` as well.
- A `<filter>` with an area much larger than the screen is left out without a word, and what is in it is not shown. Android's Lynx has no filter at all.
- A colour is grey unless it is `#0af`, `rgba(0, 170, 255, 0.5)` or one of the common names: `hsl(…)`, `rgb(0 170 255)`, a name in capitals and
  `inherit` are not known, nor is one that is not in whole numbers. `hexOf` rounds. In an app's own `<svg>`, `paintFor`
  ([drawing-styles.ts](../../packages/universal/elements/svg/drawing-styles.ts)) writes each in words that it knows.
- **An `<svg>` and a `<g>` hand on `fill`, `stroke`, `stroke-width` and the opacities, and nothing else.** The round ends of an icon,
  `stroke-linecap="round"` on its `<svg>`, its joins, `fill-rule` and dashes were lost. [handed-on.ts](../../packages/universal/elements/svg/handed-on.ts)
  writes them on each shape.
- Dashes begin elsewhere on an ellipse and a rounded box on an Android phone, and on a circle on the emulator, which draws with another library.
  [outlines.ts](../../packages/universal/elements/svg/outlines.ts) writes them as paths.
- `opacity: 30%`, dashes in `px`, dashes without a pair (`stroke-dasharray: 251`), `display` and `visibility` count for nothing. That file says these in
  other words too, and a `transform` with its origin as one matrix. `paint-order` and `vector-effect` still do nothing.
- An `<image>` whose size is not that of its file is made larger or smaller twice, and its `x` and `y` count for nothing. A canvas gives it its own size and a
  transform, and so does an app's own `<svg>` ([pictures.ts](../../packages/universal/elements/svg/pictures.ts)), which asks the host for the size of the file.
  A phone's Lynx places one itself. There the page ([phone-pictures.ts](../../packages/universal/elements/svg/phone-pictures.ts)) names the app's server
  in the address, cuts one that fills its box (`slice`), and puts the shapes of an SVG file in its place. On an iPhone, our element loads it
  ([Drawing.m](../../packages/universal/elements/svg/ios/Drawing.m)).
- `<text>` is not drawn on the desktop. An app's own `<svg>` has its words written as the outlines of their letters, as a canvas has
  ([words.ts](../../packages/universal/elements/svg/words.ts)). Their font may come from any element around the drawing, and Lynx tells nobody what it is. So an app
  with such words has the rules for fonts in its notes too (`hasWords`, [css-drawings.ts](../../packages/universal/src/css/css-drawings.ts)). What goes over
  the finished text of a drawing says so itself (`rewriteDrawingsBy`, [redraw.ts](../../packages/universal/elements/svg/redraw.ts)), and a build takes the
  desktop's files or a phone's, never both.
- **A phone's `<text>`** is Lynx's as long as it says nothing but its size and color. Lynx draws every other in the phone's usual font too: no bold,
  no italic, no font of the app's, and a `<tspan>` counts for nothing. Those become outlines there as well
  ([phone-words.ts](../../packages/universal/elements/svg/phone-words.ts)), which the phone makes of its own letters
  ([Letters.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/Letters.java), [Letters.m](../../packages/universal/ios/App/Elements/Letters.m)).
  A text with an emoji, which has no outline, stays Lynx's.
- A picture in a `<pattern>`, the even-odd rule in a `<clipPath>`, and `mix-blend-mode` do nothing.

WebGL has [a page of its own](./webgl.md).

**Not there**: `drawImage()` of a `<video>` or an `<svg>`, and `filter`. On the desktop letters stand one after the other as wide as the font says, so
Arabic does not join and pairs are not set closer, emoji have one colour, and fonts with `CFF` outlines (`.otf`) are passed over. How each could be closed is in
[What does not work yet](limits.md#how-each-could-be-closed).

## Dialogs, questions and generated boxes

- **`<dialog>`** stands in a layer as big as the page, which has the classes of its `::backdrop` ([modal.ts](../../packages/universal/elements/dialog/modal.ts)).
- **`confirm()` and `alert()`** cannot stop the code, which runs on the thread that draws. The build puts `await` before each call and
  makes the function around it `async`, and so on for all that call that one in the module ([waited-calls.ts](../../packages/universal/src/build/waited-calls.ts)).
  It refuses a function that gives a caller something whom it does not know: a promise counts as yes, and what was cancelled would be done.
  [ask.ts](../../packages/universal/elements/dialog/ask.ts) shows the question.
- **`::before` and `::after`** are `<span>`s of the page's own (`NativeNode.generate`), laid out with the children. `.card::before` is the
  class `card--before` in the CSS, and the box has each class of its element with `--before` after it. The build notes the `content`.
- **`color-mix()` of a variable** becomes a variable too, set wherever the app sets the first one. So it follows a theme.

## A browser's globals

`window`, `document`, `navigator` and the observers have [a page of their own](window.md).

**The compiler may write a call as data.** Where an app has any package, a handler is `async` and the call is given the app's data, it writes
`callHanded(calleeOf(confirm), …)`. So may whatever the build looks for in compiled code come, such as `confirm()` and `alert()`
([waited-calls.ts](../../packages/universal/src/build/waited-calls.ts)).

**An element's own members** that the tree does not need itself are in [element-members.ts](../../packages/universal/lynx/tree/element-members.ts):
`children`, `append`, `before`, `replaceWith`, `insertAdjacentElement`, `dataset`, `classList`, `toggleAttribute`, `innerText` and more. They
only use what the tree has (`insertBefore`, `removeChild`, `setAttribute`), so Lynx hears of nothing new. The tests do the same steps in a
DOM beside it and compare. `textContent` could once be read and not set, and an app that set it saw nothing change and no error.

**`getBoundingClientRect` gives Lynx's last layout.** A browser lays the page out anew first, which here would be a flush inside a handler
([lynx.md](lynx.md)). So what the handler has just changed is not in the answer, and is there in the second frame after.
Lynx leaves every `transform` out of it. `boxIn` puts them in for `getBoundingClientRect`, from the element's and its parents'
computed `transform` ([transforms.ts](../../packages/universal/lynx/window/transforms.ts)), and `offsetWidth` stays without.

It is asked in [measure.ts](../../packages/universal/lynx/tree/measure.ts), and not with the same method everywhere. **On Android,
`boundingClientRect` answers later while the phone has still to place its views, and `requestUIInfo` never waits.** The first question in a
handler made the others wait: after each answer Lynx puts what the handler has changed so far on the screen (`LynxEngine::Flush`), which has
Android ask for a layout. All further ones got zeros until the next frame. What can wait still uses `boundingClientRect`, and gets the coming layout.

**Selectors** are read by [select.ts](../../packages/universal/lynx/tree/select.ts), for `querySelector`, `matches()` and `closest()`: tags, classes, ids,
attribute tests, descendants and children.

**A tag without a counterpart**, such as `<embed>`, is a plain box (`PLAIN_TAGS` in [html-tags.ts](../../packages/universal/src/shared/html-tags.ts)). It used to
end the page. The build names where an app has one (`tagsWithoutNative`).

**The app's modules load inside the app, once the page has the host's data** (`App: () => require(…)`, `prepareApp`). They used to load with the
bundle. A module that read a saved value then found none, and a module's own `$effect` belonged to no app, so it ran once and never
again.

## Pictures and sounds from the server

`src="/media/12"` gets the server's address ([media-address.ts](../../packages/universal/lynx/tree/media-address.ts)). Android's loaders for pictures and films ask the
process's `CookieHandler`, which is [MediaCookies.java](../../packages/universal/android/app/src/main/java/dev/auwla/host/MediaCookies.java). On the
desktop they come through a small server of the host's own, which adds it ([media-proxy.js](../../packages/universal/desktop/media-proxy.js)). An `<audio>` has Lynx's `<video>` as its player, made when it is first played
([sound.ts](../../packages/universal/elements/video/sound.ts)).

An app without a server has nobody to ask for `src="/logo.png"`. Its build puts the pictures of `public/` that the code names in the bundle
([public-files.ts](../../packages/universal/src/build/public-files.ts)), and `mediaAddress` gives those by their addresses. In CSS,
`url(/logo.png)` is a file of `public/` for every app (`withFilesAt`, [style-files.ts](../../packages/universal/src/build/style-files.ts)): the bundler takes it in.

## Tried on Kasa

Kasa is a chat app of about 700 tags, written for browsers alone. It runs on Lynxtron from its own source, against its own server built with
Auwla 0.1.3, the version it was deployed with: signing in, the chats, sending and deleting a message, the group dialog, chat info, the settings with their theme and
text size, and the composer of a status. Three files that talk to the browser itself have a `.native.ts` version: the color of the browser's bar, the
install banner, and the cookie with the time zone.

A copy for the phone is in `examples/_kasa` on the user's PC, left out of git. `bun run android` there builds it for
`https://kasa.snrraptopack.workers.dev`.

What it still needs: recording a voice message (`MediaRecorder`), its message tones (`AudioContext`), and calls (WebRTC). The menu of a message
differs a little: a button with `width: 100%` in a box that is only as wide as its content does not fill it.

## Checks

`tests/fixtures/html` is a page of HTML alone. Its check in Lynxtron compares each box with what Chromium measured, and fills in and
sends its form (`bun run smoke`). `tests/fixtures/web` does the same for what is below the tags: a theme, dialogs, generated
boxes and a question. On Android's emulator, a form in Parts was looked at by hand, and a
`<select>` chosen from.
