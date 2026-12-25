# HTML tags on the native target

An app may write HTML tags, and an app that exists already can keep its markup. The web build does not change: the
tags are already what a browser wants. This is how the native target makes something of them.
[How to write them](../verse/writing/html.md) is in the native docs.

```text
<li><Icon /> "Real-time chat"</li>
      │ compiled as on the web: ["li", 0, …]
      ▼
NativeNode "li"  ──▶  Flow decides: words, or a box  ──▶  <view> <view …/> <text>Real-time chat</text> </view>
```

## Words or a box

Lynx shows words only in a `<text>`, and what is in a `<text>` is part of its lines. A browser is not so strict, so
[flow.ts](../packages/universal/lynx/layout/flow.ts) decides for each element, by what is in it and by its CSS:

- **Words**, a Lynx `<text>`: it holds words, and nothing but parts of a line.
- **A box**, a `<view>`: all others. Words straight in it get a `<text>` of their own, as a browser gives them an anonymous
  box. Pieces that stand in one line without words, such as two buttons, get a row.
- **A `<scroll-view>`** with a box in it, for `overflow: auto`.
- **A line with a field in it** is a row, with its words as pieces: Lynx has no room for an `<input>` in a text.

A box among words, such as a button in a sentence, gets the class `aw-piece`, which puts its middle at the middle of the
letters. Android would otherwise stand it on the line by its lower edge.

It is worked out before a flush, once for all that changed, the innermost element first. An element can become the
other sort: `NativeNode.swapElement` puts another Lynx element in its place, with its classes and listeners.

**A text or a picture that changes between a line and a box gets a new Lynx element** (`NativeNode.standIn`). Lynx makes what
is put in a `<text>` part of the line for good (`inline-text`, `inline-image`), and shows nothing of it anywhere else. Android's Lynx
also loses a text that goes straight from a box into a line, or from one line into another. A `<span>` that gained a margin was gone
from the screen, and gone again when it lost it.

## What the CSS says

Lynx applies the CSS and does not say which rules an element got. The build therefore notes the rules that decide how an
element is made (`StyleHint` in [css-notes.ts](../packages/universal/src/css/css-notes.ts)): `display`, `overflow`, a size or an edge
of its own, `position: absolute`, `text-align`, `object-fit`. The page compares the element's own classes with them, and where a
rule asks for classes further out, such as `.hero h1`, those of the elements around it
([style-notes.ts](../packages/universal/lynx/styles/style-notes.ts)).

- **A rule is read as a whole** ([css-rules.ts](../packages/universal/src/css/css-rules.ts)). A value for wide windows written inside a rule breaks
  it in pieces once the rules are flat, and what `align-items` has to become depends on `display` and the columns. So the pieces are
  put back together first, as far as no rule between them says something of the same.

- **A tag is a class**: `h1` is `.aw-h1`. A tag must weigh less than a class, so when an app styles tags, each of its own classes is
  written three times (`.card.card.card`), which Lynx counts as three.
- **The `width` and `height` of an `<img>` and an `<svg>`** weigh less than any rule, as in a browser. They are variables on the element
  ([attribute-size.ts](../packages/universal/lynx/styles/attribute-size.ts)), which a first rule in `initial-values.css` reads. For a picture they also
  give its shape until it has loaded, so `width: 100%; height: auto` keeps the room it will need.
- **The first styles** a browser gives the tags are in [html.css](../packages/universal/lynx/styles/html.css).
- **Nested rules** are taken apart by Lightning CSS, before the rest.
- **What Lynx lacks** is said in other words by [css-values.ts](../packages/universal/src/css/css-values.ts). Lynx leaves out a
  declaration it does not know without a word.
- **Rsbuild's own Lightning CSS step is off.** It joins `top`, `right`, `bottom` and `left` into `inset`, which Lynx does not know.
  Such an element had no size at all.

## Forms

[fields.ts](../packages/universal/elements/form/fields.ts) holds the state of each control and what pressing it does, and
[forms.ts](../packages/universal/elements/form/forms.ts) reads, checks and sends a whole form. Text fields are Lynx's
own. A checkbox, a radio button and a `<select>` are made of boxes and words, since Lynx has none.

The list of a `<select>`, and a `<Dialog>`, have Lynx's `native-interaction-enabled`. Android gives a finger to the view under one
that has no use for it, so without this the page scrolled behind them.

`$forms` in core takes an event whose element is an `HTMLFormElement`, and reads it with `new FormData(form)`. The page has both:
the name is a class that knows a native `<form>` by its tag, and `FormData` asks the form for its entries.

## Only for apps that use it

The build looks for HTML tags in the compiled templates. Without any, `__AUWLA_HTML__` is false, and the bundle has neither the
layout, the fields nor the first styles.

`TextArea` and `Dialog` are `textArea` and `diaLog` inside the native build, so that they are not taken for the `<textarea>` and `<dialog>` of
HTML ([lowercase.ts](../packages/universal/src/language/lowercase.ts)).

## Canvas

Lynx has no `<canvas>`. Ours is in [elements/canvas/](../packages/universal/elements/canvas/canvas.ts), and only an app with a `<canvas>` gets it.

- **The context** ([context.ts](../packages/universal/elements/canvas/context.ts)) is the same on every host. Each call that draws becomes one paint: a box, a
  shape, words, pixels or blank.
- **Android** has an element of our own ([CanvasUI.java](../packages/universal/elements/canvas/android/CanvasUI.java)). It gets only what is new since the last
  flush, as lines of text, and draws it into a picture. Reading pixels, measuring words and `toDataURL()` are answered at once.
- **The desktop's Lynx takes no element of ours**, so there a canvas is an `<svg>` with all that was painted
  ([sheet.ts](../packages/universal/elements/canvas/sheet.ts)). What lies under a box that covers it is dropped, and past 3,000 paints all of it becomes one
  picture. Boxes of one size that stand in a grid are kept as cells and written as one path for each colour
  ([box-grid.ts](../packages/universal/elements/canvas/box-grid.ts)), with only the rows written again that changed: Lynx draws 1,024 squares so in
  2 ms, and as a `<rect>` each in 8. The same drawing as before is not given to Lynx at all. An app that painted all 1,024 squares for each move
  of the mouse stood still for 157 to 235 ms each time, and now for about 50. Pixels are read from a small painter of our own ([raster.ts](../packages/universal/elements/canvas/raster.ts)). There are no words and no soft shadows there.
- **Nowhere yet**: `drawImage()` and `createPattern()`. Each says so once, in a warning.
- **The context is a handle** (`markHandle`): nothing in it is the app's data. Without that, Auwla looked through all that was painted, at each call.
  A call that is handed only handles and numbers, such as `fillRect(x, y, 20, 20)`, is also observed without a snapshot
  (`holdsNoData` in [mutation.ts](../packages/runtime/src/mutation.ts)), as Lynx's engine only interprets: 25 µs a call, where it was 55.
  In a plain function the names are handed over as they are (`observeAliases`), which makes no functions for them.

A drawing app that paints all 1,024 squares anew for each stroke takes about 50 ms for that on the desktop, some 20 of them in the app's own loop.
Drawing only the square that changed takes 5 ms.

## Dialogs, questions and generated boxes

- **`<dialog>`** stands in a layer as big as the page, which has the classes of its `::backdrop` ([modal.ts](../packages/universal/elements/dialog/modal.ts)).
- **`confirm()` and `alert()`** cannot stop the code, which runs on the thread that draws. The build puts `await` before each call and
  makes the function around it `async` ([waited-calls.ts](../packages/universal/src/build/waited-calls.ts)). It refuses a function that returns something.
  [ask.ts](../packages/universal/elements/dialog/ask.ts) shows the question.
- **`::before` and `::after`** are `<span>`s of the page's own (`NativeNode.generate`), laid out with the children. `.card::before` is the
  class `card--before` in the CSS, and the box has each class of its element with `--before` after it. The build notes the `content`.
- **`color-mix()` of a variable** becomes a variable too, set wherever the app sets the first one. So it follows a theme.

## A browser's globals

`document.documentElement`, `document.querySelector`, `localStorage`, `confirm()` and `alert()` each come in a file of their own
(`BROWSER_PARTS` in [native-build.ts](../packages/universal/src/build/native-build.ts)), which only an app that uses them gets. So does
`document.cookie` ([native APIs](native-apis.md#the-devices-state-and-cookies)).

**`window.x` and `document.x`** are read from where a native page has them by [page-members.ts](../packages/universal/src/build/page-members.ts), which
asks the parser which `window` is meant. A pattern used to guess whether a module has a variable by that name, and took the compiler's own
`callHanded(methodOf(window, "prompt"), [link])` for one. The compiler writes a call so where an app has any package, the handler is `async` and the
call is given the app's data. The whole module then kept its `window`, and ended with "window is not defined". `confirm()` and `alert()`
([waited-calls.ts](../packages/universal/src/build/waited-calls.ts)) come in the same form (`callHanded(calleeOf(confirm), …)`), and so may whatever else
the build looks for in compiled code.

**An element's own members** that the tree does not need itself are in [element-members.ts](../packages/universal/lynx/tree/element-members.ts):
`children`, `append`, `before`, `replaceWith`, `insertAdjacentElement`, `dataset`, `classList`, `toggleAttribute`, `innerText` and more. They
only use what the tree has (`insertBefore`, `removeChild`, `setAttribute`), so Lynx hears of nothing new. The tests do the same steps in a
DOM beside it and compare. `textContent` could once be read and not set, and an app that set it saw nothing change and no error.

**`getBoundingClientRect` gives Lynx's last layout.** A browser lays the page out anew first, which here would be a flush inside a handler
([lynx.md](lynx.md)). So what the handler has just changed is not in the answer, and is there in the second frame after. `offsetWidth` and
`clientWidth` come from the same answer, and `clientWidth` has the edge in it, as Lynx does not say how thick that is.

It is asked in [measure.ts](../packages/universal/lynx/tree/measure.ts), and not with the same method everywhere. **On Android,
`boundingClientRect` answers later while the phone has still to place its views, and `requestUIInfo` never waits.** The first question in a
handler made the others wait: after each answer Lynx puts what the handler has changed so far on the screen (`LynxEngine::Flush`), which has
Android ask for a layout. All further ones got zeros until the next frame. What can wait still uses `boundingClientRect`, and gets the coming layout.

**Selectors** are read by [select.ts](../packages/universal/lynx/tree/select.ts), for `querySelector`, `matches()` and `closest()`: tags, classes, ids,
attribute tests, descendants and children.

**A tag without a counterpart**, such as `<table>`, is a plain box (`PLAIN_TAGS` in [html-tags.ts](../packages/universal/src/shared/html-tags.ts)). It used to
end the page. The build names where an app has one (`tagsWithoutNative`).

**The app's modules load inside the app, once the page has the host's data** (`App: () => require(…)`, `prepareApp`). They used to load with the
bundle. A module that read a saved value then found none, and a module's own `$effect` belonged to no app, so it ran once and never
again.

## Pictures and sounds from the server

`src="/media/12"` gets the server's address ([media-address.ts](../packages/universal/lynx/tree/media-address.ts)). Android's loaders for pictures and films ask the
process's `CookieHandler`, which is [MediaCookies.java](../packages/universal/android/app/src/main/java/dev/auwla/host/MediaCookies.java). On the
desktop they come through a small server of the host's own, which adds it ([media-proxy.js](../packages/universal/desktop/media-proxy.js)). An `<audio>` has Lynx's `<video>` as its player, made when it is first played
([sound.ts](../packages/universal/elements/video/sound.ts)).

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
