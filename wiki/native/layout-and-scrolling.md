# Layout and scrolling

What `lynx/layout/` does so that boxes stand and move as in a browser.

## Scrollers

- **The page itself.** A Lynx page does not scroll, so an app stands in a `<scroll-view>` as big as the page (`page-scroll.ts`).
  `document` and `window` get their `scroll` event from it, once for a frame.
- **A box that scrolls is two elements**: the `<scroll-view>` and a box in it that has the same classes (`flow.ts`). The size is for the
  outer one and the padding for the inner one. What the inner one must not do a second time, such as a fade or a blur, is in
  `SCROLLED`. The inner box lifts a `max-height` with `NO_LIMIT` (`src/shared/lynx-names.ts`), as Lynx has no `none` for it.
- **Padding outside the size.** Without `box-sizing: border-box`, `height: 60px; padding: 8px` is 76 px tall. There the scroll view gets
  the padding too, and the box in it a margin of as much below zero (`scroller-pads.ts`). Not covered: a padding in percent, and a
  list with `onRefresh`.
- **A percent in a sideways scroller** counts from what is seen, where Lynx counts from all of the content. `rooms.ts` writes pixels.
- **A scroll is done as it is said, for the app.** Lynx goes there after the next flush. Until it says that it is there,
  `scrollTop` and `getBoundingClientRect()` answer with where it is going (`destination.ts`). The framework's own parts go by the
  place that Lynx has told (`Scrolling.top`, `pageScrollTop()`).
- **Lynx also sends `scroll` when nothing moved.** The tree leaves those out.
- Pull to refresh is Lynx's, and asks only the innermost thing under the finger whether it can scroll up, so a list lets itself be
  pulled only at its top (`PullToRefresh.allow`).

### Resting at a place

`scroll-snap-type` is ours (`snapping.ts`). As the finger lets go, the page works out where the box would glide to, and has it glide
to the nearest place. A box that a wheel or `scrollTo` moved goes to the nearest place after 120 ms without a move.

**That nothing is heard of a box does not mean that it stands still.** The desktop sometimes draws nothing for 200 to 500 ms in the
middle of a smooth scroll, and frames and `getScrollInfo` go on meanwhile. So a box that was sent somewhere is left alone on its way,
and sent on after 600 ms without a move.

## What shows nothing

An element with `display: none`, one that is `hidden` and a closed `<dialog>` are left out of Lynx's tree by what holds them
(`NativeNode.isUnshown`). Lynx runs the animations of one that is only hidden, and keeps its room in a grid.

## Layers

A `transform`, a `filter`, an `opacity` below 1 and a `z-index` make a stacking context. Lynx hangs each element with a `z-index` in
the nearest one, and a good part of this folder is about what goes wrong as a box becomes one or stops being one:

- **A scroll view is none by itself**, so elements with a `z-index` left it and did not scroll. Each of ours has `aw-holds-layers`, a
  `transform` that moves nothing.
- **A box that becomes a layer takes the views in it along**, and a text field that is moved loses the keyboard. So a box that has such
  a state, such as `.search.focused { transform: … }`, is a layer all the time on a phone (`steadyLayers` in `src/css/css-layers.ts`).
  A `box-shadow` and an `outline` do the same the first time.
- **A pile must stay a layer.** As a box stops being one, Lynx no longer sorts what is in it the next time. `piles.ts` gives a box
  that holds two levels a `z-index` of 0 for good the first time. What is below 0 shows behind the background of a plain box and before
  that of a layer, so such a box stays one only where nothing is painted that it would come out from behind.
- **What hangs further out can stay behind** on Android when its box is hidden in the same update. So what holds such an element is
  hidden as it leaves and taken out after that update (`isHungElsewhere`).
- **Drawing order.** Lynx draws in the order of the elements. A browser draws what has a `position`, a `transform`, a `filter` or an
  `opacity` over what has none. `inDrawingOrder` puts them after.

## Fixed

Lynx hangs a fixed element in the page itself. With a `z-index` it goes along when a box around it becomes a layer, and is then handed
to the page's scroll view, where it scrolls away. After a page's motion, a class or an `animate()` that made or ended a layer,
`fixed.ts` gives it a `z-index` of 0 for one flush and its own with the next, which has Lynx look for the right place.

- Lynx's setting `enableFixedNew` is no way out: a fixed element that is taken off and put back lays out what is new in it as 0 by 0.
- Not noticed: a `@keyframes` animation that makes a layer around such an element.
- A fixed element in a fixed one gets at least the `z-index` of the outer one (`keepOver`).

## Sticky

A phone's is Lynx's own (`enableNewSticky`). The desktop's engine closes the app at the first sticky element in a scroll view
(Lynxtron 0.0.34), so the CSS says `position: var(--aw-sticky, relative)`, a phone sets the variable, and `sticky.ts` moves the element
on the desktop. Once a newer Lynxtron has it right, `hasSticky` can say yes there and the file can go.

- In the page's scroller it becomes `position: fixed`, from `afterDrawing` and never within the scroll event: a flush there that takes
  an element out of the scroller closes the app. Until then it is moved by `translateY` within the event.
- In a layer, fixed counts from the layer. So it is let go as one is made around it (`layersChanged`) and moved by `translateY`.
- Where it belongs is asked anew at each scroll. What was kept from before was that of a page whose content was still to come.

## The keyboard and the window's size

- **The keyboard is no other window size.** A page that only becomes shorter while a field has the focus keeps its `@media` styles, as
  in a browser. Working them out again could take the field from the keyboard.
- **A turned phone or a resized window** works out the styles again only as it passes a size that a `@media` names (`stylesDiffer`).
  Each element gets its classes once more (`restyle` in `page.ts`). They must not come off in between: every animation would begin
  again.
- The edges of the screen are [Android's](android.md#the-phones-bars-and-keyboard).

## What has to be right before it is seen

A browser goes through each frame in one order: `requestAnimationFrame`, layout, `ResizeObserver`, drawing. An app that corrects
something in one of the first is never seen before it did. A chat relies on that to open at its last message.

| | |
| --- | --- |
| `requestAnimationFrame` | What it changes is flushed right after it, for the frame about to be drawn (`frames.ts`) |
| `ResizeObserver` | The app hears of a size as the next frame begins, before it is drawn (`afterLayout`) |
| `scrollTo`, `scrollTop = …` | Lynx's own can only follow the drawing. `initial-scroll-offset` is looked at *as* Lynx draws, so the box gets that first and `scrollTo` after it (`drawAt`) |

For the last one:

- It never goes past the end, and there may be more layouts before the drawing, so the place is worked out again after each.
- Who asks for the end gets the end as it is by then. An app that reads `scrollHeight` before the first layout gets 0, and still goes
  to the end.
- It is taken back after the drawing, or a list would jump there when it grows later.

**The desktop tells no late listener**: an element laid out before anyone listened never sends `layoutchange`. After each flush the
page looks at those itself (`late-layouts.ts`).

**A picture has its room before it has loaded.** A browser has a picture at hand the second time. Android keeps the sizes of 2,000
addresses on disk (`PictureSizes.java`), and `PictureBehavior.java` has Lynx's layout use them. The desktop and the iPhone have none of
this yet.

## Boxes out of the line

Lynx counts all of an `absolute` box from the box it is in. `apart.ts` puts two things right after each layout:

- **Without a `top` or `bottom`, `left` or `right`** a box stays where it would be in the line. `Flow.boxes` puts a marker without a size
  there, and the box goes where the marker is.
- **`top: 0` and `width: 50%` count from the nearest box with a `position`**, a `transform` or a `filter`. They are written anew for the
  box it is in.

A box with both sides said, in a box with a `position`, costs nothing.

## The middle

`margin: 0 auto` in a `linear` box forgets the padding of the box around it. The build notes such margins (`StyleHint.across`), and
`flow.ts` says them with `align-self`. Such a box then has to be told how wide it is, less its own padding and edges (`besideWidth`).
