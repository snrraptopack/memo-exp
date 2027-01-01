# Lynx's two style engines, and what to check before the newer one is used

**We use the older engine, on the phone and on the desktop. Do not switch before every step under
[Before you switch](#before-you-switch) has passed.** We switched once, on 2026-12-25, after a check of colors and sizes
alone. Colors were right, and animations on phones were broken. It was pushed before anyone saw that, and taken out again
the same day.

The same steps are for a new version of Lynx or of Lynxtron, as either may bring other engines without a word about it.

## What the two are

Lynx works out what each element looks like from the CSS. It has two pieces of code for that, and the bundle's page config
says which one runs:

| | Older engine | Newer engine |
| --- | --- | --- |
| Switched on by | nothing, it is Lynx's default | `enableNewStylingPipeline: true` in `PAGE_CONFIG` ([native-build.ts](../../packages/universal/src/build/native-build.ts)) |
| How it works | puts what changed over what the element had | works all of an element's styles out again at each change |
| Its flaw | keeps a stale copy of inherited colors and fonts. We mend it (below) | breaks movement on a phone. Only Lynx can mend that |

Nothing else of the app or of Auwla differs. The switch is one line, and that is the danger: it reaches every element of
every app.

## What went wrong with each

Seen with Lynx 4.3.0 on an Android emulator and with Lynxtron 0.0.34 on Windows, by the check page below. The column of what we
ship is right with Lynxtron 0.0.35 too.

| | Older, by itself | Older, as we ship it | Newer, phone | Newer, desktop |
| --- | --- | --- | --- | --- |
| A color or font that a class, an own `style` or the theme gives | **lost at the next change** | right | right | right |
| `line-height: 2` on the page, for small letters in it | right | right | **too high** | **too high** |
| `:root[data-theme='dark'] { --x: … }` over a plain `:root { --x: … }` | right | right | see the note | **not always heard** |
| `@keyframes` and `transition` | right | right | **end and begin again at any change around them** | right |
| `element.animate()`, which the slide from page to page is | right | right | **often cancelled** | **cancelled if it begins before the element was drawn** |

The check page does not catch all of it. With the newer engine on a phone its lines `from code` say `right`, though page slides
were cancelled in other tests. That is why the steps below do not end with it. Whether a phone hears the theme's variables with the newer
engine was not looked at by itself.

The movements are not ours to mend. Lynx compares what it animates with the element's finished style and takes the
difference for an order to stop. Its `develop` branch has a repair for `element.animate()`
(`UpdateAuthorAnimationDataForNewPipeline`). Neither Lynx 4.3.0 nor Lynxtron 0.0.35 has it, and 4.3.0 is the newest for Android as of
2026-12-29. To see whether a new one has: look for that name in Lynx's source at the version's tag, and in `lynxtron.dll`.

Two workarounds were tried and thrown away, so that nobody tries them again. A flush before each animation helps the desktop
only. Naming the animation in the element's own `style` helps on a phone until anything restyles the element.

## How the older engine's flaw is mended

With each element, the older engine keeps a copy of what the element takes from around it. It does not go over that copy when a
class gives the element a color of its own. At the next change of any kind it applies the copy:

```
<button class="tool">           the page has dark letters     the copy: dark
<button class="tool active">    .active { color: white }      white, and the copy still says dark
… any other change              Lynx applies the copy         dark on dark
```

Pixel Plaza showed it: choose Brush, create a room, go back, and the word on the chosen button could not be read.

Lynx does make the copy anew when a property that the parent passes on is taken off the element. So where an element may have
come by an inherited property, the flush that shows it also gives it one that means nothing, and takes it off right after:

- The property is `implicit-animation` (`RENEWAL_PROPERTY`). Lynx's source calls it "only a placeholder". It is in the list of
  what is passed on, `customCSSInheritanceList`, and the page's element has it as `false`.
- With `false`, only the element's own copy is made anew. With `true`, the value differs from the page's, so all that is in the
  element hears of it too. That is for `.tool.active .label { color: white }`.
- The build notes the classes this is for (`noteInherited`, [css-themes.ts](../../packages/universal/src/css/css-themes.ts)). All other
  class changes cost nothing more.
- The rest is in [inherited.ts](../../packages/universal/lynx/styles/inherited.ts), called by `flushPage`.
- A page that rests is not on the screen, where Lynx would hear of it. What holds the page remembers it
  (`isInheritedStale`), and it is done as the page returns.

If the newer engine is ever used, all of this can go.

## The version a page is made for

Lynx also asks which version of it a page was made for (`targetSdkVersion`, our `ENGINE_VERSION` in
[native-build.ts](../../packages/universal/src/build/native-build.ts)), and keeps its old ways for old pages. So a higher number is a
switch too, though the Lynx in the app stays the same. **We say 3.9.** What each number brings, from Lynx 4.3.0's own source
(`config.h` and `lynx_config.yml`):

| From | What changes |
| --- | --- |
| 3.5 or a little before | A text in something with `display: none` is no longer drawn on Android |
| 3.8 | The bundle's code is made shorter as it is encoded |
| 3.9 | `!important` counts, and `@keyframes` may set variables. Below it, a declaration with `!important` was left out |
| 4.1 | **Not taken.** `flex: 1` starts from 0% and no longer from 0 px, and grid placements are read another way |
| 4.3 | **Not taken.** A mouse no longer drags what scrolls |

Before going past 3.9, find out what `flex: 1` does in a column without a height: that is where 0% and 0 px differ, in most apps.

## What was seen with 3.9

On 2026-12-29, Lynx 4.3.0 on an Android emulator and Lynxtron 0.0.34 and 0.0.35 on Windows, against 3.5. **Not yet seen on a
real phone.**

- The check page: all fourteen lines `right` on both, and all of `bun run smoke` passes.
- Every element of Parts (780), Pocket (480), Ride (2,230) and Dabi (1,102) on the desktop has the size, place and colors it had. Only
  what never stops moving differed.
- By hand on the emulator, in Ride, Dusk and Dabi: pages, a second tab while the first still slides, choosing and coming back, light and
  dark while open, a sheet, typing, a swiped and a dragged card, the phone turned. All as before.
- Speed is as it was: 400 rows made, restyled and made dark, on both; changes of page and a drag, on the emulator. Bundles are
  3 to 4 KB larger, which is what `!important` takes in our own code.

`!important` needed work of ours, as the page reads some styles itself and writes others:
[Styles that count over all](lynx.md#styles-that-count-over-all).

## Lynxtron stays at 0.0.34

**0.0.35 takes two to four times as long to measure words**, and all else in it is as good. Seen on 2026-12-29 on Windows, with the same
bundle in both, by turns, twice:

| | 0.0.34 | 0.0.35 |
| --- | --- | --- |
| 200 new boxes with a word each, laid out | 51 and 73 ms | 228 and 234 ms |
| 200 new boxes without words | 13 and 12 ms | 14 and 18 ms |
| 200 texts that get another width | 36 and 51 ms | 110 and 115 ms |
| A page of 400 rows, all restyled | 34 and 37 ms | 71 and 68 ms |

The likely cause is that Lynx moved its desktop's words to another interface in between ("Migrating Clay text integration to the Textra
C API"). It is in the engine that comes built, so nothing of ours can mend it. 0.0.35 brings nothing that we need: its other changes are of how it is packed.
With the next version, measure this first: many texts, made and then made narrower.

## Before you switch

A reading of the release notes is not enough, and neither is one app that looks right. **Every step, on the phone and on the
desktop.** The two have different builds of Lynx, and most of what broke showed on only one of them.

1. **The check page, on both.** [fixtures/styles](../../packages/universal/tests/fixtures/styles/App.auwla) checks itself. Each line has to say
   `right`.
   - Desktop: it is one of the checks of `bun run smoke` in `packages/universal`.
   - Phone: `auwla android --config packages/universal/tests/fixtures/styles/vite.config.ts`, press **Check**, and wait for all fifteen
     lines. Do it on an emulator and on a real phone.
   - Run it **without** the change first, too. If it is not all right there, you cannot tell what the change did.
2. **All of `bun run smoke`.** The check `motion` moves from page to page and heard nothing with the newer engine. That was the
   first sign.
3. **Real apps, by hand, on a phone.** Go through the table below, in at least two apps of different kinds.
4. **Sizes and colors of every element, old against new,** in real apps, light and dark. Read them from the page
   (`getBoundingClientRect`, `__GetComputedStyleByKey`) and compare the lists. Looking at pictures misses a pixel.
5. **Speed.** Time a long list, a page change and a drag, old against new, in the same session.
6. **Write here** what you saw, with the versions, and only then switch. Push it by itself, so that it can be taken back by itself.

| What to go through by hand | What broke before, or could |
| --- | --- |
| Open a page and go back, by the button and by a swipe, several times | The slide was cancelled |
| Press a button while something moves | The movement ended and began again |
| Choose one of several buttons, open another page, return | The chosen word was dark on dark |
| Switch light and dark while a page is open, and with others resting | Parts kept the old look |
| Open and close a dialog, a menu and a sheet | They fade and have a color of their own |
| Scroll a long list with chosen rows | Rows leave Lynx's tree and return |
| Type in a field, with its focus ring and its placeholder | Colors that come and go by a class |
| Turn the phone, and change the size of the desktop's window | All classes come off and go on again |
| Loading screens that give way to content | They fade, and are restyled meanwhile |
| Small letters in lines of `line-height: 1.5` | Lines were as high as those of large letters |

**One failure is enough to stay.** If it can be mended, mend it, and begin with step 1 again: the first mend was what hid the
second fault.
