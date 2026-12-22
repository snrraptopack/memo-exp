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
[flow.ts](../packages/universal/lynx/flow.ts) decides for each element, by what is in it and by its CSS:

- **Words**, a Lynx `<text>`: it holds words, and nothing but parts of a line.
- **A box**, a `<view>`: all others. Words straight in it get a `<text>` of their own, as a browser gives them an anonymous
  box. Pieces that stand in one line without words, such as two buttons, get a row.
- **A `<scroll-view>`** with a box in it, for `overflow: auto`.
- **A line with a field in it** is a row, with its words as pieces: Lynx has no room for an `<input>` in a text.

A box among words, such as a button in a sentence, gets the class `aw-piece`, which puts its middle at the middle of the
letters. Android would otherwise stand it on the line by its lower edge.

It is worked out before a flush, once for all that changed, the innermost element first. An element can become the
other sort: `NativeNode.swapElement` puts another Lynx element in its place, with its classes and listeners.

## What the CSS says

Lynx applies the CSS and does not say which rules an element got. The build therefore notes the rules that decide how an
element is made (`StyleHint` in [lynx-css.ts](../packages/universal/src/lynx-css.ts)): `display`, `overflow`, a size or an edge
of its own, `position: absolute`, `text-align`, `object-fit`. The page compares only the element's own classes with
them ([style-notes.ts](../packages/universal/lynx/style-notes.ts)), so `.card h2 { display: flex }` counts for every `<h2>` of that
component. A box in place of a line looks the same in most cases.

- **A tag is a class**: `h1` is `.aw-h1`. A tag must weigh less than a class, so when an app styles tags, each of its own classes is
  written three times (`.card.card.card`), which Lynx counts as three.
- **The first styles** a browser gives the tags are in [html.css](../packages/universal/lynx/html.css).
- **Nested rules** are taken apart by Lightning CSS, before the rest.
- **What Lynx lacks** is said in other words by [css-values.ts](../packages/universal/src/css-values.ts). Lynx leaves out a
  declaration it does not know without a word.
- **Rsbuild's own Lightning CSS step is off.** It joins `top`, `right`, `bottom` and `left` into `inset`, which Lynx does not know.
  Such an element had no size at all.

## Forms

[fields.ts](../packages/universal/lynx/fields.ts) holds the state of each control and what pressing it does. Text fields are Lynx's
own. A checkbox, a radio button and a `<select>` are made of boxes and words, since Lynx has none.

The list of a `<select>`, and a `<Dialog>`, have Lynx's `native-interaction-enabled`. Android gives a finger to the view under one
that has no use for it, so without this the page scrolled behind them.

`$forms` in core takes an event whose element is an `HTMLFormElement`, and reads it with `new FormData(form)`. The page has both:
the name is a class that knows a native `<form>` by its tag, and `FormData` asks the form for its entries.

## Only for apps that use it

The build looks for HTML tags in the compiled templates. Without any, `__AUWLA_HTML__` is false, and the bundle has neither the
fields nor the first styles.

`TextArea` and `Dialog` are `textArea` and `diaLog` inside the native build, so that they are not taken for the `<textarea>` and `<dialog>` of
HTML ([lowercase.ts](../packages/universal/src/lowercase.ts)).

## Tried on Kasa

Kasa is a chat app of about 700 tags, written for browsers alone. Its sign-in, chat list, people and conversation ran on
Lynxtron from their own source, against its own server: signing up, opening a chat and sending a message. The boxes of the sign-in screen
are within a pixel of Chromium's. Four files that talk to the browser itself got a `.native.ts` version: the theme on `<html>`,
the color of the browser's bar, the install banner, and the cookie with the time zone.

What it still needs, in the order it is missed:

1. `<dialog>` with `showModal()`, and `window.confirm`.
2. `::before` and `::after`.
3. A theme the app switches on `:root[data-theme]`, as there is no `document.documentElement`.
4. Recording and playing sound: `MediaRecorder`, `<audio>`, `AudioContext`.
5. Calls: WebRTC.

## Checks

`tests/fixtures/html` is a page of HTML alone. Its check in Lynxtron compares each box with what Chromium measured, and fills in and
sends its form (`bun run smoke`). On Android's emulator, a form in Parts was looked at by hand, and a
`<select>` chosen from.
