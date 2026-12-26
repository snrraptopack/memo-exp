# What does not work yet

What a native app cannot do yet, and what to do instead. The smaller things, one by one, are on the pages about them:

- [The web's APIs](../web/README.md#is-it-there), such as `indexedDB` and `Worker`
- [Styles that differ from a browser](../writing/html.md#styles)
- [Dates and numbers](../writing/dates-and-numbers.md#what-there-is-not)
- [What each device can do](../features/README.md)

## The app itself

| Missing | Where | What to do instead |
| --- | --- | --- |
| An app for iPhone | iPhone | publish the web app |
| An app that others can install | desktop | `auwla desktop` runs it on your own PC |
| `import()` in your own code | both | import it at the top; everything is in one bundle |

## The device

| Missing | Where | What to do instead |
| --- | --- | --- |
| Links that open the app | both | they open in the browser |
| Notifications from your server | both | [the app's own](../features/notifications.md) work while it runs |
| Sharing files | both | [texts and links](../features/share.md) work on Android |
| Following the PC's dark look | desktop | let the person [choose it in the app](../features/dark-mode.md#let-the-person-choose) |
| Time zones other than the device's own and UTC | both | have your server write the time |

## Tags, styles and motion

| Missing | Where | What to do instead |
| --- | --- | --- |
| `<table>` | both | its cells stand one below the other; use a grid |
| `<iframe>` | both | [`WebView`](../writing/video-and-web-pages.md#a-web-page), on Android |
| Motion within a page by `<Transition>` or `createTransition()` | both | the change is made at once; use CSS `transition` or [`leave`](../writing/motion.md) |
| A [Google font](../writing/html.md#google-fonts) whose cut follows the size of the text, `opsz,wght@12..96,400..800` | both | name one cut in its address: `opsz,wght@48,400;48,800` |
| `@starting-style` | both | a `@keyframes` animation |
| `animate()` on a part of an `<svg>`, such as a `<circle>` | both | it throws an error; put a `<div>` over the drawing and move that, or use a CSS `transition` |
| A repeating gradient with stops in pixels that is a radial one, or goes to a corner (`to top right`) | both | nothing is drawn; use percentages, or an angle such as `45deg` |
| A repeating gradient in a variable, or in an element's own `style` | both | nothing is drawn; write it in a class |
| A variable in the `calc()` of a turn or a size: `rotate: calc(var(--turn) * 10deg)` | both | the element is not turned; put the finished angle in the variable, and write `rotate: var(--angle)` |
| `mix-blend-mode` | both | the colors are not mixed; choose the mixed color yourself |
| `clip-path: polygon(…)`, and any `clip-path` that moves | both | nothing is cut; use an `<svg>`, or `mask-image` |
| Depth in a turn: `perspective`, also as `perspective(…)` in a `transform` | both | the first looks flat, and with the second the whole `transform` is left out; use `rotateY()` alone, which looks flat |
| Words filled with a gradient, `background-clip: text` | Android | a filled box is shown; give them one `color` |
| Styles that code adds as the app runs, `document.head.append(style)` | both | they do nothing; [import a CSS file](../web/document.md#head) |
| `getComputedStyle()` for `display`, `position`, `font-size` and [some others](../web/window.md#how-an-element-looks) | both | it gives an empty text; keep the value in a variable of your own |
| An `IntersectionObserver` for what `overflow: hidden` cuts away, or a CSS animation moves | both | give the box as `root`; an animation is noticed at the next change or scroll |
| Smooth round edges on a box whose corners differ, or on a picture that the box around it cuts | desktop | give all four corners one `border-radius`, and the picture its own |

## Films and sound

| Missing | Where | What to do instead |
| --- | --- | --- |
| Films, sound and web pages (`Video`, `<audio>`, `WebView`) | desktop | nothing is shown or heard; they work on Android |
| A film from the app's own files | Android | put it on the internet |
| Recording sound, and calls | both | [playing sound](../writing/html.md#sound) works on Android |

## Canvas and drawings

| Missing | Where | What to do instead |
| --- | --- | --- |
| `filter` on a canvas | both | it does nothing; `shadowBlur` works |
| `drawImage()` of an `<svg>` or a `<video>` | both | it throws an error; an `<img>` or another `<canvas>` works |
| WebGL | both | `getContext('webgl')` gives `null`; use `'2d'` |
| Emoji in colour on a canvas | desktop | they are drawn in the text's colour; put them in the page, over the canvas |
| Arabic that joins, and pairs such as `AV` set closer, on a canvas | desktop | put the text in the page, over the canvas |
| `.otf` fonts on a canvas | desktop | another font is used; take the `.ttf` |
| `toDataURL('image/jpeg')` | desktop | it gives a PNG; `toBlob()` gives the JPEG |
| An `<image>` in an `<svg>`, in another size than its file | desktop | it has the wrong size and place; use an `<img>`, or a canvas |
| A `<mask>` whose own shapes have a mask | desktop | the mask does nothing; draw it on a canvas |

---

# How each could be closed

For whoever works on Auwla. **These are ideas: none has been tried yet**, except where it says so. Once one is closed, remove it
here and above. How things work inside is in [wiki7](../../wiki7/README.md). Paths are in `packages/universal/`.

## We can build these

The small ones first.

- **`toDataURL('image/jpeg')`.** It has to answer at once, and the desktop's host cannot. So the page needs a small JPEG encoder of
  its own, beside `elements/canvas/png.ts`. Measure it on a large canvas, as Lynx only interprets the code.
- **An `<image>` in an `<svg>`.** Lynx scales it twice, and ignores its `x` and `y`. A canvas knows the size of the file, so it
  writes that size and a transform. An `<svg>` can ask the host for the size too (`apis/pictures/`), and be drawn again once the
  answer is there (`elements/svg/drawing.ts`).
- **`@starting-style`.** The build could write it as a `@keyframes` animation.
- **A font's cut by the size of its text.** The build writes `"opsz" 14` with each weight (`weightByAxis`, `src/css/css-companions.ts`).
  It could write the `font-size` of the same rule there. A size that comes from another rule needs a variable, as weights have.
- **Time zones.** Ask the host, as is done for the languages (`apis/locales/`): Node and Android both know all of them.
- **Sharing files.** Android needs the file where another app may read it, and then the same call that shares a text.
- **A film from the app's own files.** Put the file in the Android app, and hand the player its address there.
- **`<table>`.** Lay it out as a grid, with a column's width taken from all of its rows.
- **Emoji in colour.** The emoji font of Windows keeps each one as layers, with a colour for each (`COLR`, `CPAL`). Read them in
  `apis/letters/font-file.js`, and paint a shape for each layer. The font of a Mac keeps pictures instead.
- **`drawImage()` of an `<svg>`.** On the desktop its text can go into the drawing as it is. Android has to make a picture of it
  first.
- **`filter`.** The desktop's Lynx has filters for blur and colours, which shadows use already. `elements/canvas/raster.ts` needs the
  same for reading pixels. Android's own canvas can blur and change colours. Keep a filter's area small: Lynx leaves out one that is
  much larger than the screen.
- **Arabic, pairs of letters and `.otf` fonts.** Three things are missing: the order of a text that runs from right to left, the
  font's own rules for joining and for pairs (`GSUB`, `GPOS`), and `CFF` outlines. Try HarfBuzz in the host first, which may do all
  but the order. Weigh its size against reading the tables ourselves.
- **Links that open the app, notifications from the server, recording sound.** Their order and what each needs is in the
  [plan of the native APIs](../../wiki7/native-apis.md#first-what-almost-every-app-needs).
- **iPhone.** Lynx runs there. It needs a host like the one in `android/`, and a Mac to build and try it on.
- **Styles that code adds.** Lynx takes styles from the bundle. A small set of rules could be matched by the page itself and written as
  each element's own style. Look first at how many packages have no CSS file to import.
- **`getComputedStyle()` for more.** The build knows every rule and what it says (`src/css/`), and the page which classes an element has
  (`lynx/styles/style-notes.ts`). Note `display`, `position` and `overflow` there, as is done for a few already, and answer from it in
  `lynx/window/computed-style.ts`. `IntersectionObserver` then knows what `overflow: hidden` cuts away.
- **A pattern from a text.** Give the page a `RegExp` that spells out `\p{…}`, only when the app makes one with `u`. The lists are large.
- **The other repeating gradients.** The page knows how large a box is once it is laid out, and gives plain gradients their stops then
  (`stopsByBox`, `src/css/css-values.ts`). A radial one needs its reach (`radialLength`), one to a corner its angle, and then the stops
  written as often as they fit (`src/css/css-repeats.ts`). For one in a variable, the build can do that where the variable is set.
- **A `calc()` with a variable in a turn or a size.** The build could name each such sum, `rotate: var(--aw-sum-1)`, and note what it is.
  The page works it out for an element as the variable changes there, as it does for the variables in `lynx/styles/style-notes.ts`.
- **An element's own `rotate` beside the `scale` of its class.** The page writes both into one `transform`, and knows only the first. The
  build can note what each class says of the four, but not `:active`, which Lynx alone knows of.
- **A part of an `<svg>` that is animated.** Draw the picture again for each frame, as a CSS `transition` on it does.
- **To say so.** The build knows each style in this list, so it can name the file and the line of one that will not show.

## To find out first

- **`clip-path`, `mix-blend-mode`, `perspective` and words with a gradient.** Whether Lynx has a name of its own for each. Its desktop and
  Android differ in the last one.
- **`drawImage()` of a `<video>`.** Whether Android's player can give the frame that it shows.
- **An app for the desktop that others can install.** How to pack Lynxtron with an app's bundle.
- **Motion within a page.** Whether Lynx can show how a part of the page looked before a change, over how it looks after.

## It depends on Lynx

Look at these again with each new version, after the steps in
[lynx-style-engines.md](../../wiki7/lynx-style-engines.md). All are of the desktop's Lynx (Lynxtron 0.0.34).

- **Films, sound and web pages.** It has no player and no browser inside.
- **The PC's dark look.** It has no way to tell its engine of it, so `@media (prefers-color-scheme: dark)` never applies. Until it
  has, the build could turn those rules into a class that the host sets.
- **Smooth round edges.** It does not smooth the edge where it cuts a picture, or draws corners that differ.
- **A mask whose own shapes have a mask.** No way of writing it helped. Report it to Lynx, with a small example.
- **WebGL.** It takes no element of ours, so there is nothing to draw on. Android could have one.
