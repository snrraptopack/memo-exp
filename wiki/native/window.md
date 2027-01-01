# `window`, `document` and `navigator`

What an app may write is in [verse/web/](../../verse/web/README.md). This page is about how it is made.

They are real objects on the main thread, where the page and the app run. A package that keeps `window` in a variable, or asks
`typeof document`, gets the answer a browser gives. The build changes no name for it.

## Where things are

All of it is in [lynx/window/](../../packages/universal/lynx/window/index.ts):

| File | What it has |
| --- | --- |
| `index.ts` | The list of what code writes, and the file of each. Start here |
| `window.ts` | `window`: the global object with a browser's names added |
| `document.ts`, `document-elements.ts` | `document`: its state and title, and its elements |
| `html-element.ts` | `<html>`, which Lynx has no element for |
| `navigator.ts` | The network and the languages. What needs the phone is in `apis/`, a folder for each |
| `match-media.ts`, `location.ts` | `matchMedia`, `location` |
| `computed-style.ts`, `transforms.ts` | `getComputedStyle`. Which styles `element.style` has is in `src/shared/style-names.ts` |
| `element-types.ts`, `event-types.ts` | `HTMLElement`, `NodeList`, `CustomEvent`, `MouseEvent` and the like |
| `observers/` | `ResizeObserver`, `IntersectionObserver`, `MutationObserver` |
| `device.ts`, `host-news.ts`, `outside-events.ts` | How things are now, what the host says of it, and events that go on from the page to `document` |

What an element itself has is in [element-members.ts](../../packages/universal/lynx/tree/element-members.ts), and what needs no window
(`fetch`, `URL`, timers) in `web-platform/`.

To **add a name**: put it in its file here, with `defineMissing`, so that it stays Lynx's own where Lynx gets it one day. Add it to the
table of its page in `verse/web/`, and to [window.test.ts](../../packages/universal/tests/lynx/window.test.ts). Where it is large, make it a
part of its own (below).

## Only what an app uses

A larger part is a file that `BROWSER_PARTS` in [native-build.ts](../../packages/universal/src/build/native-build.ts) names, with a pattern
for the code that needs it. The build looks twice: in the app's own code, and in the finished bundle, which has the packages too. When the
second look finds more, the page is written again with it.

- Such a file is imported for its effect alone, so it must be in `sideEffects` of `package.json`. If not, the bundler drops it.
- The second look reads the engine's code as well. A part that the engine mentions itself needs `inBundle`, a narrower pattern.
  A list with `["canvas"` in `element-types.ts` once put the canvas into every app.

## No browser, all the same

`typeof window` no longer tells a browser from a native app, so Auwla's own packages ask for what they mean:

- The **router** drives a browser's page only where there is a `history` (`browserWindow` in
  [route-environment.ts](../../packages/router/src/route-environment.ts)), and all of it asks that one function. A router starts as its
  module loads, before the native page has given it anything. When it took any `window` for a browser's, it heard each pressed link as
  a browser's router does, and ended with an error.
- After a deploy a browser may ask for a file that is gone, and **the router loads the page anew**. A native page has all of its files, so
  there the error stands, and the app does not start over for ever.

An error in a listener on `window` does not stop the page, so a check of what is shown may pass all the same. The smoke checks
([run.ts](../../packages/universal/tests/smoke/run.ts)) fail for any error that nothing caught.

## The observers

- **`IntersectionObserver`** looks once a frame after something may have moved: [moves.ts](../../packages/universal/lynx/tree/moves.ts) is
  told by each flush, each scroll and each new size. What the look itself changes goes to the screen with `showWhatChanged()`, which does
  nothing when there is nothing. `flushPage()` there would count as a move, and it would look for ever.
- **`MutationObserver`** hears of changes where the tree makes them (`treeChanges` in
  [native-tree.ts](../../packages/universal/lynx/tree/native-tree.ts)). No page has these calls before the first observer is made.
- **`ResizeObserver`** uses the events of Lynx's layout.
- All three call the app as the app's own code (`observers/tell.ts`), so what a callback changes is shown.

## Computed styles

`getComputedStyle` asks `__GetComputedStyleByKey`, which Lynx has and does not document. It gives the same text on the desktop and on
Android. **Never ask it for `transform-origin`: that closes the app.** `transforms.ts` works that out from the styles.

It knows about thirty styles. For the others the answer is an empty text, and
[limits.md](limits.md#we-can-build-these) says how to close that.
