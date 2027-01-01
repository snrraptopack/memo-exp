# Speed on native

How long lists work is in [long-lists.md](long-lists.md), how to measure on a phone in [bench/native](../../bench/native/README.md).

## What a page costs

Lynx's main thread interprets JavaScript, and on Android the same thread draws the app.

- **Count calls before time.** The count is the same at each run where the time is not. A call costs 4 to 6 µs on a laptop, and a row
  that comes into view has 16 ms: about 2,500 calls. The count leaves out closures, freeing memory and Lynx's own time.
- **What the page knows of one row counts for the others.** Elements that stand alike share a `StyleContext` ([styles](styles.md#what-the-page-does)).
- **A node is made with only what differs from node to node.** The rest is on the prototype (`NativeNode.startAlike`), and a map of
  attributes or listeners comes with its first entry.
- **When a row gets slower** after an edit of the app or the compiler, look for `whenSourceInputs` in its compiled code first
  ([sources](../compiler/sources.md)).
- **The first look at a box with many children** has about 60 texts, and the rest follows in one go 32 ms later (`first-look.ts`). Many
  small steps are worse, as Lynx lays out the whole page again for each.
- **On the desktop, each element of the page costs time at each move of the mouse**, and three times that at each turn of the wheel: Lynx
  looks through all of them for the one under it. A page that freezes while none of our code runs is likely to be this
  ([long lists](long-lists.md#what-is-out-of-sight-is-not-searched-for-the-mouse)).
- A page that is shown again is [kept](pages-and-data.md#kept-pages), not built anew.

## Where the phone stands

**No new release before opening a chat, going back and scrolling are smooth with large and rich data.** Twenty short messages say
nothing; judge by `mixed-200`, `mixed-2000`, the feed and the people.

The longest time without a new frame, in milliseconds, on a Nokia G21 (90 Hz):

| Page | Opened first | Opened again | Back |
| --- | --- | --- | --- |
| text-20 | 200 | 122 | 100 |
| mixed-20 | 295 | 189 | 122 |
| text-200 | 211 | 167 | 100 |
| mixed-200 | 306 | 200 | 111 |
| mixed-2000 | 445 | 400 | 100 |
| feed of 1,000 | 267 | 222 | 100 |
| people, 5,000 | 189 | 178 | 111 |

Changes that came after this table and are not measured: dates, `isSpaced`, `fitting()` by the lowest row, `documentOf()`,
`madeElements()`. Measure these first, against the saved result: `bun bench/native/run.ts --only open --against saved-url`. `scroll`,
`send` and `start` have to be measured too.

## What is left to do

### The short blank before the content

A page slides in with its loading sign and shows its data only once it stands: a first opening always, and the feed, the people and
mixed-2000 at every opening. Two causes:

- `onceStill` (`lynx/network/arrivals.ts`) holds what comes from the network until the slide ended, at most 600 ms, as making the rows in
  the middle of a slide stopped it.
- Answers above 200,000 characters are not kept, not even in memory (`LARGEST_ANSWER`, `lynx/saved/saved-data.ts`).

What to try, in this order:

1. **Keep large answers in memory**, with a larger limit than the disk has. Such pages then open with their data the second time. Watch
   the memory: about 158 MB now.
2. **Ask at the press-down.** A tap takes about a tenth of a second. Prepare the page and its request on `pointerdown` of a link, and
   drop them when the finger scrolls. The router can prepare a page without showing it
   (`packages/router/src/preparation-capability.ts`), but nothing starts that before the click yet.
3. **Let the answer in earlier**, now that a list makes only the rows of its end. Or wait for a quick answer for a moment before the
   slide starts, which risks a small freeze at the press. Decide by film (`--only film`), not by numbers alone.

### The first opening

| What | Cost | Idea |
| --- | --- | --- |
| The navigation itself | 34 to 64 ms, 11 when opened again | See what the first time adds |
| `fetchTransferIdentity` (`packages/data/src/request-transfer.ts`) | 23 ms | It hashes the text of the schema's `validate`. Keep the result per schema |
| From the loading sign to the content | 27 ms to prepare, 55 and 105 to flush, 29 for `showEnd` | Fewer elements in the first rows; share the flush out |
| The look at the far rows after the slide | 40 + 14 ms | Do it in parts, between frames |

### Smaller costs

- `keepEqual` walks through a large answer that came again. Compare the texts of the two answers first.
- All saved answers are written as one. Give each its own key, and write the ones that changed.
- `toLocaleString()` of a number makes a new `NumberFormat` each time. Keep one, as is done for dates (`lynx/locales/dates.ts`).
- Guards that read a value first; guards over other shapes of rows.
- The background script holds the whole native layer (about 155 kB), because of `sideEffects` in `package.json`.

### To compare and to try

- The same app in Chrome on the same phone, to know what a browser reaches there.
- Lynx's own `<list>`, against ours, with a measurement.
- Saved data after an update of the app, on a real device.
- A small WebGL app reports 118 to 121 frames a second on a 90 Hz screen. Unexplained.

The phone is also the user's own: say so before measuring, and stop when it gets hot. The emulator is of no use for this, as it stands
still by itself.
