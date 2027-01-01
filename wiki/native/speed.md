# Speed on the phone: what is left

Paused on 2026-12-31, to work on the desktop and the iPhone first. This page is where to go on. How long lists work is in
[long-lists.md](long-lists.md), and how to measure in [bench/native](../../bench/native/README.md).

**No new release before opening a chat, going back and scrolling are smooth with large and rich data** (the user's word).
Twenty short messages say nothing; judge by `mixed-200`, `mixed-2000`, the feed and the people.

## Where it stands

The longest time without a new frame, in milliseconds, on a Nokia G21 (90 Hz): opened first / opened again / back.

| Page | Before 2026-12-31 | Now |
| --- | --- | --- |
| text-20 | 189 / 111 / 144 | 200 / 122 / 100 |
| mixed-20 | 272 / – / – | 295 / 189 / 122 |
| text-200 | 361 / 288 / 122 | 211 / 167 / 100 |
| mixed-200 | 316 / 283 / 133 | 306 / 200 / 111 |
| mixed-2000 | 500 / 455 / 111 | 445 / 400 / 100 |
| feed of 1,000 | 666 / – / – | 267 / 222 / 100 |
| people, 5,000 | 910 / – / – | 189 / 178 / 111 |

Not measured since: dates that cost less, `isSpaced`, `fitting()` by the lowest row, `documentOf()`, `madeElements()`. Measure
these first, against the saved result `saved-url`: `bun bench/native/run.ts --only open --against saved-url`. Not measured at all
after these changes: `scroll`, `send` and `start`.

## 1. The short blank before the content

A page slides in with its loading sign and shows its data only once it stands: a first opening always, and the feed, the people
and mixed-2000 at every opening. Two causes:

- `onceStill` (`lynx/network/arrivals.ts`) holds what comes from the network until the slide ended, at most 600 ms. It is there
  because making the rows in the middle of a slide stopped the slide.
- Answers above 200,000 characters are not kept, not even in memory (`LARGEST_ANSWER`, `lynx/saved/saved-data.ts`).

What to try, in this order:

1. **Keep large answers in memory.** Give memory a larger limit of its own than the disk has. Such pages then open with their data
   the second time. Watch the memory: 156 to 159 MB now.
2. **Ask at the press-down.** A tap takes about a tenth of a second from finger down to finger up. Prepare the page and its
   request on `pointerdown` of a link, and drop them when the finger scrolls. The router can prepare a page without showing it
   (`packages/router/src/preparation-capability.ts`), but nothing starts that before the click yet.
3. **Let the answer in earlier**, now that a list makes only the rows of its end. Or wait for a quick answer for a moment before
   the slide starts. The second risks the small freeze at the press that the user does not want. Decide by film
   (`run.ts --only film`), not by numbers alone.

## 2. The first opening

From the profile of a chat opened for the first time:

| What | Cost | Idea |
| --- | --- | --- |
| The navigation itself | 34 to 64 ms, 11 when opened again | See what the first time adds |
| `fetchTransferIdentity` (`data/src/request-transfer.ts`) | 23 ms | It hashes the text of the schema's `validate`. Keep the result per schema |
| From the loading sign to the content | 27 ms to prepare, 55 and 105 to flush, 29 for `showEnd` | Fewer elements in the first rows; share the flush out |
| The look at the far rows after the slide | 40 + 14 ms | Do it in parts, between frames |

## 3. Smaller costs

- `keepEqual` walks through a large answer that came again. Compare the texts of the two answers first.
- All saved answers are written as one. Give each its own key, and write the ones that changed.
- `toLocaleString()` of a number makes a new `NumberFormat` each time. Keep one, as is done for dates (`lynx/locales/dates.ts`).
- Guards that read a value first; guards over other shapes of rows.
- The background script holds the whole native layer (about 155 kB), because of `sideEffects` in `packages/universal/package.json`.

## 4. To compare and to try

- The same app in Chrome on the same phone, to know what a browser reaches there.
- Lynx's own `<list>`, against ours, with a measurement.
- Saved data after an update of the app, on a real device.
- A small WebGL app (`gltry`) reports 118 to 121 frames a second on a 90 Hz screen. Unexplained.

## With the phone

It is also the user's own. Say so before measuring, stop when it gets hot, and let the user press while you take pictures. The
emulator is of no use for this: it stands still by itself. Take `dev.auwla.app.nativebench` and `dev.auwla.app.chattry` off the
phone when all is done.
