# The page on Lynx

`lynx/native-runtime.ts` is the compiled code's runtime module: Auwla's client runtime, with native nodes in place of a browser's.
`lynx/tree/native-tree.ts` gives it the part of the DOM it uses, on top of
[Lynx's Element API](https://lynxjs.org/next/guide/scripting-runtime/main-thread-runtime).

## Nodes

- **A native element** owns a Lynx element. Which one is decided by its tag, its content and its CSS
  ([words or a box](html-elements.md#words-or-a-box)).
- **A logical node** is only in the tree: comments, fragments, anchors, and what is in a `<head>`. Lynx never sees them.
- **A removed view leaves with everything in it, in one call.** Never take its children out first. An element with a `z-index` is
  drawn from further out, and Lynx looks for those only in what leaves: one taken out before stayed on the screen.
- **From one box into another.** To Lynx, what was taken out of a box is still that box's until a flush comes to the box.
  `moved-elements.ts` knows these elements and puts them in once more, with a second flush right after the first.
- **A node shows no fields of its own** (`hideFields`), or the runtime would walk from a `ref` through the whole page.
- **A listener is taken off as its element leaves the page**, and put back if it returns (`listeners.ts`). Lynx holds the listener,
  and the listener the page.
- **A new element stays *bare*** (`NativeNode.bare`) while it is put together, and Lynx is told nothing of it. What it is shows only
  where it stands, so all of it is worked out once, as it is laid out. Whatever writes to a node has to note it for a bare one too
  (`tests/lynx/dressing.test.ts`).

## Flushes

Writes settle together, as in a browser. A handler's are shown as it ends, any other's after the current work, with one flush
(`mount-app.ts`, `flush.ts`).

- **Nothing may flush, or call an element's own method, inside an update.** Lynx runs waiting promise callbacks during a flush, and
  may answer `setValue` with an `input` event before the call returns. Either starts a second update inside the first. What has to
  come after a flush waits with `afterFlush`.
- **No flush begins in the middle of another.** It would be undone as the outer one goes on. `flushPage` does it right after.
- **What changes the page need not flush it.** Each change says that there is one (`pageChanged`), and what no flush has shown by
  the next frame is shown then.
- **Never change the page while Lynx or Android is in the middle of something.** Lynx tells of some things right there, so the app
  hears of them later:

  | What Lynx tells | When | Where the app hears of it |
  | --- | --- | --- |
  | `scroll`, `scrollend`, `load`, `error` | while it draws or moves the content. A handler that took a view away closed the app | before the next frame (`after-drawing.ts`) |
  | `layoutchange` | while Android places the boxes one by one. Laid out again from there, some stay at their old places | as the next frame begins (`afterLayout`) |
  | any event during a flush | | after the flush (`isFlushing`) |

## Events

Every element takes the web's pointer events (`native-events.ts`). A finger arrives as Lynx's touches, a desktop's mouse as mouse
events, a press of either as `tap`:

| The web's event | A finger | A mouse |
| --- | --- | --- |
| `click` | `tap` | `tap` |
| `pointerdown`, `pointermove`, `pointerup`, `pointercancel` | `touchstart`, `touchmove`, `touchend`, `touchcancel` | `mousedown`, `mousemove`, `mouseup` |
| `contextmenu` | `longpress` | `mouseup` of the second button |
| `pointerenter`, `pointerleave`, `mouse…` | | the same |

- **The way of an event.** The first element that listens catches Lynx's event. The tree then runs the handlers from the target up,
  those with `capture` first, until `stopPropagation()`. `document` and `window` are around all elements (`outside-events.ts`). A
  disabled element on the way stops a press.
- **Lynx tells of one tap twice**, although the first listener catches it. The tree remembers for 40 ms which elements were around the
  last one told (`isHeardCloser`). Do not call `__StopPropagation`: it throws for some events, before the app's handlers run.
- **Where a touch is.** Lynx's `clientX` counts from the phone's window, status bar and all, and its `pageX` from the page. So the
  web's `clientX` is Lynx's `pageX` (`touchOf`). A mouse is in the page's coordinates already.
- **The last move.** Lynx leaves out moves that the lift has overtaken, so a quick swipe was last heard of a third of the way along.
  `last-move.ts` sends the missing one before the lift.
- **The `identifier` of a touch is no number to go by**: it is a place in Lynx's memory. `fingerOf` gives one number for the touch.
- **A mouse's events come to what is under it**, a touch's stay with where it began. So `setPointerCapture` and a slider hear of the
  mouse from the page's own element until its button is up (`mouse.ts`).
- **`touch-action`** is noted by the build and read by the view of the whole page as a finger comes down (`PageView.java`). Lynx's
  `consume-slide-event` begins too late, and `setPointerCapture` takes hold only with the next flush.
- An event is marked for the runtime as a handle (`markHandle`), or it would look into its fields for what a handler changed.

## Text fields

They are Lynx's own, with a class of ours around each: `TextFieldUI.java` and `TextAreaUI.java` on Android, `Fields.m` on the iPhone.
`FIELD_ATTRIBUTES` (`elements/form/text-field.ts`) has Lynx's names for the web's attributes.

- **Enter sends the form and keeps the focus**, as in a browser. The desktop's field loses the focus with Enter and gets it back at
  that `blur`, which the app does not hear of (`isLeftByEnter`).
- **A field takes its text only once it is on the page.** Lynx refuses `setValue` before that (code 2), so the text waits and is told
  again after the next flush (`tellText`). The wait asks for no flush itself.
- `text-transform` shows other letters than those typed (`FieldLetters.java`) and the value stays. On the desktop only the
  placeholder has it.
- Capitals, corrections, `autocapitalize`, `autocorrect` and `spellcheck` are set by `FieldKeyboard.java`, as Lynx asks the keyboard
  for no help.
- A field that Lynx moves keeps the focus (`FieldFocus.java`), and one that is gone takes the keyboard with it.
- `autofocus` waits until its field is on the page (`focusOnceShown`).
- The desktop writes in a `<textarea>` from its corner whatever its padding, so a box around it has the padding and the edge, and a
  hidden copy of the text gives the box its height (`text-frame.ts`).
- Lynx finds an element's attributes by the name of its class (`TextFieldUI$$PropsSetter`). Call no nested class `$PropsSetter`.

## Where the engine differs from a browser's

Put right for every app before any other module runs (`lynx/web-platform/first.ts`).

- **The main thread interprets JavaScript.** What a browser compiles and does in 20 ms can take a second, and on Android the same
  thread draws the app ([speed](speed.md)).
- **Promise jobs can run in the middle of a function.** As an element answers a question (`__InvokeUIMethod`), Lynx runs *all*
  waiting jobs. Auwla takes a microtask for the end of the turn, so `queueMicrotask` waits while the page is asking
  (`microtasks.ts`). An app's own `.then` still runs where Lynx runs it.
- **An entry of a `WeakMap` is never freed when its value leads back to its key.** So a `WeakMap` made before the app is on the page is
  our own (`weak-map.ts`): the key holds the value in a private field. One made later is the engine's. A map that the runtime or
  `@auwla/data` makes later for the whole page goes through `makeStore` (`packages/runtime/src/kernel.ts`).
- **A delay with a fraction counts as none**: `setTimeout(call, 300.5)` calls at once. Ours cuts the fraction off (`timers.ts`).
- **What the host or Lynx hands over is no plain JavaScript.** Its tables read like objects and lists, but `sort()` throws and
  `Proxy` refuses them. `ownData` (`host-calls.ts`) makes them JavaScript's own, and every new way in has to do the same.
- **Only one thread may run an app's engine.** On the desktop, `takeScreenshot` asked from the page's thread calls back in the
  drawing thread, which damages memory: about one start in three stood still. The background thread asks (`elements/canvas/shots.ts`).

To see whether pages are freed, put a `WeakRef` on what each page opens, change pages some times, and count those still there. A few
of the last ones always are.

## What the threads have

Lynx's main thread has very little of the web platform, so the page adds it as its first import, each global only where it is missing
(`lynx/web-platform/`):

| | Main thread | Background thread |
| --- | --- | --- |
| `fetch`, `Headers`, `Request`, `Response` | none | `lynx.fetch`; none in Lynxtron |
| `URL`, `URLSearchParams`, `AbortController` | none | present |
| `TextEncoder`, `TextDecoder`, `atob`, `btoa` | none | none |
| `setTimeout` | present | `lynx.setTimeout` |
| Built-ins after ES2020, such as `at`, `Object.hasOwn`, `replaceAll` | none | some |

Every page gets the built-ins of ES2021 to ES2024 (`language.ts`), `URL`, `atob`, `AbortController`, `Event`, `TextEncoder`,
`structuredClone` and `queueMicrotask`. ES2025's iterator helpers and new `Set` methods are not there. A page that asks a server also
gets `fetch`, `ReadableStream`, `Blob`, `FormData` and `WebSocket` ([the network](pages-and-data.md#the-network)). Each is written from its
standard, with what a page has no use for left out and named in its file. `URL` is held to the web platform tests (`tests/lynx/wpt/`).

Dates, numbers and names of languages come from the phone's own data (`lynx/locales/`, `apis/locales/`).
