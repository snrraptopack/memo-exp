# Styles

An app has ordinary CSS: `<style>` in components, and CSS files that modules import. The build puts all of it in words that Lynx
knows (`src/css/`, from `lynx-css.ts`), and notes for the page what Lynx does not tell (`css-notes.ts`). Each topic has a file there.

**Lynx leaves out a declaration it does not know without a word, and a whole rule for one selector it does not know.** So whatever is
missing on the screen, look first at what the build made of the rule.

What works differently for an app's author is in the [guide](../../docs/native/ui-and-styling.md#modern-css-and-fonts--what-differs), and
what does not work at all in [limits.md](limits.md#tags-styles-and-motion).

## Selectors

Lynx has class, id, type and combinator selectors. Everything else becomes a class that the page gives:

| In the app's CSS | For Lynx |
| --- | --- |
| The scope of a component, `:where([data-aw-s-<hash>])` | `.aw-s-<hash>` |
| A tag, `h1` | `.aw-h1` |
| `:disabled`, `[aria-current="page"]`, `:focus`, `:focus-within`, `:hover` | `.aw-disabled`, `.aw-current`, `.aw-focus`, `.aw-focus-within`, and one for `:hover` |
| `#main` | `.aw-id-<n>`, written twelve times over, so that it wins over any classes |
| `.a + .b`, `.a ~ .b` | `.aw-next-<n>.b` (`css-siblings.ts`). Lynx has both, but as a class changes it looks again only at that element and what is in it |
| `:not(…)`, `:has(…)`, places and attributes | a class each (`css-states.ts`, `has.ts`) |
| `body`, `html` | `page`, Lynx's root |
| `:is(a, b)` | a selector for each |
| `@layer` | the order of the rules, and more classes in those of a later layer (`css-cascade.ts`) |
| `@media` beyond the size and the dark look, `@container` | a class of the page, or of the box (`css-media.ts`, `css-containers.ts`) |
| `@supports` | answered by the build (`css-supports.ts`) |

**Weight.** A tag must weigh less than a class. So when an app styles tags, each of its own classes is written three times
(`.card.card.card`), or as often as it takes; what stands in `:where()` once. `css-weights.ts` works it out for the app.

**A rule is read as a whole** (`css-rules.ts`). A value for wide windows inside a rule breaks it in pieces once the rules are flat, and
what `align-items` has to become depends on `display`. So the pieces are put back together first.

## What the page does

- **Notes.** The page compares an element's classes, and those around it, with the noted rules (`lynx/styles/style-notes.ts`). Elements
  that stand alike share a `StyleContext`, which keeps each answer. **Anything new to ask of the CSS belongs there**, or it is worked
  out for each element of each row.
- **An element's own `style` counts too**, over the rules. Both are read by one function (`src/shared/built-styles.ts`), so put a new
  declaration there.
- **First styles.** `html.css` is what a browser gives the tags. `initial-values.css` gives every element the initial
  `text-decoration`, `opacity` and `background-color`: when a rule stops matching, Lynx keeps the value it gave. A `rem` is 16 px
  there, where Lynx's is 14.
- **Styles that count over all.** Some styles are read or written by the page itself, and `!important` has to count there too:
  - A rule that says one thing with `!important` and another without gives a note for each. `hintsOf` puts them in a browser's order.
  - What the page writes for itself, such as that a resting page is hidden, goes through `overAll` (`over-all.ts`). **So does anything
    new that has to hold whatever the app says.**
  - Set the style of an app's element with `showOwnStyle`, not `__SetInlineStyles`. An own style with `!important` that is replaced by
    an empty one stays in Lynx, so it then writes a variable that nobody reads.

## Settings of the engine

`TEMPLATE_CSS_OPTIONS` and `PAGE_CONFIG` are in `src/build/native-build.ts`. **Go through [style-engines.md](style-engines.md) before you
change one.**

- `enableCSSInheritance`, with the list of what CSS inherits. Lynx's own list also has `text-decoration`, which a browser never
  inherits.
- `enableCSSInvalidation`: a class restyles the descendants that a rule selects through it.
- `targetSdkVersion` is 3.9. Lower ones drop `!important` with its declaration, and `flex: 1` is read another way from 4.1 on.
- `enableNewStylingPipeline` stays off. The older engine keeps a stale copy of inherited colors and fonts, which `inherited.ts` renews.
- Rsbuild's own Lightning CSS step is off. It joins `top`, `right`, `bottom` and `left` into `inset`, which Lynx does not know.

## Layout

| On the web | In Lynx | What the build or the page does |
| --- | --- | --- |
| `display: block` | Its children are only as wide as their content | `display: linear` |
| A grid of one column | Rows are measured before the column's width is known, so a text of two lines is drawn over what is below | A column of flexbox (`stackSingleColumns`, `stackPlainGrids`) |
| A grid of one column whose rows share a height | The same | Each child gets what its row takes (`css-rows.ts`, `row-shares.ts`): see below |
| A box with a ratio in a grid | The ratio does not count | Its height in pixels, once laid out (`keepRatio`) |
| `grid-template-areas`, named lines, `grid-template`, `grid` | Passed over | Numbers (`css-areas.ts`) |
| `repeat(auto-fill, minmax(84px, 1fr))` | None | The page counts the columns (`fillColumns`) |
| `clamp(2rem, 5vw, 4rem)` | None | Two `@media` rules (`growWithWindow`) |
| `max-width: none`, `aspect-ratio: auto`, `display: inline` | They mean nothing, and the earlier value stays | A very large size, `-1`, `linear` |
| `isolation: isolate` | None | A `z-index` of 0 |

In a grid that shares its height, `auto` beside a `1fr` is `flex: 0 0 auto`; `1fr` is `flex: 1 0 auto`; `minmax(0, 1fr)` is
`flex: 1 1 auto; min-height: 0`; `56px` is `flex: 0 0 56px`. What flexbox can't do the same way stays a grid. In one with several
columns, a flexbox with a `max-width` in percent on what it holds still gets a gap above that.

## Values

| On the web | In Lynx | What the build or the page does |
| --- | --- | --- |
| `inherit`, `initial`, `unset`, `revert` | Passed over | The value, or a variable that each rule with the property sets too (`css-keywords.ts`) |
| `currentColor`, an edge or shadow without a color | Nothing is drawn | `--aw-color`, set with each `color` (`css-companions.ts`) |
| `calc()` with a variable, outside of lengths | The declaration is dropped | `opacity: var(--aw-sum-0, 0.4)`, which the page sets (`css-sums.ts`, `live-styles.ts`) |
| `color-mix()` of a variable | None | A variable that follows the first |
| `text-transform` | None | The page changes the words it gives Lynx (`lettersAsShown`) |
| `font` | None | Its parts |
| `margin: 0 -20px` | The packager writes `0-20px` | Side by side (`marginsBySide`) |
| A `polygon()` by the size of its box | None | A `path()` in pixels (`clips.ts`) |

What Lynx takes of a variable is little: as a whole function, `var(--a, scale(1))`, but not in one that stands for another variable;
in an own `style` not in a `transform` or a `calc()`; in the frames of `animate()` nowhere. A variable that is taken away from a `style`
keeps its last value, so the page says what counts without it.

## Moves and animations

- **`translate`, `rotate` and `scale`** go into the one `transform`, in a browser's order (`css-moves.ts`, `own-moves.ts`). A `transform`
  takes the place of the whole one before, so each rule says all that its element has. Where code sets one of them, the rules ask for
  each in a variable: `transform: var(--aw-rotate-2, rotate(3deg)) var(--aw-scale-2, scale(0.95))`.
- **Lightning CSS joins a rule's `rotate` and `transform` wrongly.** `flatCss` hides the three from it.
- **A variable in the first or last step of `@keyframes`** is taken as text. Such a step is written twice, 0.01 % apart (`css-steps.ts`).
- **Two `@keyframes` with one name**: a browser takes the last, Lynx the first. The build leaves only the last in.
- **Easings** (`css-easings.ts`): `ease` runs as `linear`, so it is written as a curve. Android takes an animation's easing once for all
  steps, so the steps say it. The desktop takes that of `animate()` from frame to frame, so the page cuts the curve (`whole-easing.ts`).
- **`transition: color`** keeps the words in the box at the old color, so it is left out.
- Android draws a plain element as part of the one around it, and then `animate()` does not move it. So `flatten` is `false` for frames
  with a `transform`.
- **A box that fades, on Android.** Android cut off all that stuck out of it, such as a shadow. `BoxView.java` fades itself, and reads its
  opacity (`getAlpha`) as it is drawn: what `onSetAlpha` is told is 255 after each drawing.

## Gradients

Lynx leaves out a picture, with all others of the box, for a length or a sum among the stops, `repeating-…`, two places for one color,
or stops outside at both ends. It draws 64 stops at most. `src/shared/gradients.ts` writes any gradient in what Lynx draws, for a box of a
known size. Where the build does not know the size, the rule asks for its pictures in a variable, and the page writes them once the box
is laid out (`lynx/styles/gradients.ts`).

On Android, a background in tiles has its tile rounded to whole pixels, so the 32nd line was ten pixels off. `TiledDrawable.java` steps by
the real size.

### Masks

A `mask` has the same limits, and goes through the same steps. On Android, Lynx draws one only for its plain `<view>`, and takes
`mask-image: none` for an empty mask that hides everything. So each element gives Lynx a mask of ours as it is made (`setLynxMask`).
**A new Android element needs that line**: `Mask.inView` where its class extends Lynx's `UIView`, `Mask.over` for any other. With the
wrong one a fade is there twice or not at all. `mask-composite` is said behind the boxes of `mask-clip` (`mask-joins.ts`).

## Blur

`backdrop-filter` is Lynx's `blur-view` (`elements/blur/`). It keeps the place of its last layout, and a sticky header moves without one, so
`android-capture-target` names the page, which is asked each time. The desktop draws a `blur-view` as a plain box.

## The desktop's edges

It smooths a round box only where all four radii are the same to the last bit. Anything else is a path with hard steps: a cut
(`overflow: hidden` with a radius, `clip-path`) and corners that differ.

- **A pill with an edge** had steps as the engine made `999px` fit. The page gives it the radius that fits (`round-corners.ts`).
- **A box with a shadow** had steps where the box is cut out of the shadow. One more shadow in the box's own color covers them
  (`css-shadows.ts`).

## Fonts

Lynx takes one TrueType file for a family.

- **Google Fonts** (`google-fonts.ts`): the build reads the addresses in `index.html` and the CSS, and takes the variable font from
  `github.com/google/fonts`. `font-variation-settings: "wght" 500` is written beside `font-weight: 500`.
- **Such a file may begin far from where a browser has it**, for example at its cut for posters. `axesOf` reads its axes, and each
  declaration says all of them: `"wght" 700, "opsz" 14`.
- **Android thickens letters** where a text asks for bold and the font says it is not. So a font with all weights is packed as one that
  says it is bold (`fontBytes`).
- **Italic on Android** came out upright, as Lynx keeps a font by its settings and not its style. `TextBehaviors.java` gives italic
  letters one more setting, an axis that no font has.
- **An app's own `@font-face`** (`own-fonts.ts`): the build picks the file nearest to an upright 400 with Latin letters. Bold and italic
  files go along for Android. A `.woff2` is unpacked (`web-font.ts`).
- **The phone's own fonts** have their CSS names from `AppFonts.java`, as Lynx on Android knows none.
- Of a list that begins with a font the app brings, only that one stays: the desktop's text field takes a list for one name.

Where the files go depends on the host (`FontPlace`): beside the bundle on the desktop, in the app's assets on Android, as `data:`
addresses in Lynx Explorer. On Android a font in the bundle made the app stand still for seconds, as Lynx compares the whole address for
each piece of text.

## Styles that will not show

`unseen-styles.ts` names the file and line of each, and `css-unseen.ts` decides. **It is no list of what Lynx lacks**: it gives each style
to the same steps as the build and looks at what comes out, so a style that the build learns to say is no longer named. Two short
lists are kept by hand: what has no look at all (`SAYS_NOTHING`), and values that Lynx takes and does not show (`NOT_AS_WRITTEN`). Keep the
second in step with [limits.md](limits.md#tags-styles-and-motion), and read `src/shared/style-names.ts` anew with each version of Lynx.
