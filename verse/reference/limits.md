# What does not work yet

What a native app cannot do yet, and what to do instead. The smaller things, one by one, are on the pages about them:

- [The web's APIs](../web/README.md#is-it-there), such as `indexedDB` and `Worker`
- [Styles that differ from a browser](../writing/html.md#styles)
- [Dates and numbers](../writing/dates-and-numbers.md#what-there-is-not)
- [What each device can do](../features/README.md)

## The app itself

| Missing | Where | What to do instead |
| --- | --- | --- |
| An app for the App Store | iPhone | publish the web app; [`auwla ios`](../running/iphone.md) opens the app in a simulator |
| An [installer](../running/desktop.md#give-it-to-other-people) that is signed, and an app that updates itself | desktop | people press past a warning, and install the new file over the old app |
| `app-region` in an element's own `style` | desktop | write it in a style sheet |
| The menus of a `<head>` in a window with a [title bar of your own](../running/desktop.md#the-windows-size-and-a-title-bar-of-your-own) | desktop, not a Mac | put them in the page |
| An `import()` whose path is worked out as the app runs, `import(path)` | both | write the path out: `import('./later')` |

## The device

| Missing | Where | What to do instead |
| --- | --- | --- |
| [Links that open the app](../features/links-out.md#links-into-the-app) | desktop | they open in the browser |
| [News from your server](../features/notifications.md#from-your-server-while-the-app-is-closed) while the app is closed | desktop, and Android without Google Play | the app's own notifications work while it runs |
| Pictures in a notification: `icon`, `image`, `badge` | Android | it shows the app's own icon |
| A button of a notification that opens a website takes the notification away | Android | it stays until the person swipes it away; one that opens a page of the app takes it away |
| Sharing files | both | [texts and links](../features/share.md) work on Android |
| A plugin that draws in the page, or sends bytes | both | [open a screen of its own](../../docs-next/native/plugins.md#opening-another-app-and-getting-its-answer); send small ones as base64 text |
| Time zones other than the device's own and UTC | both | have your server write the time |

## Tags, styles and motion

`auwla desktop` and `auwla android` name the file and the line of [each style that will not show](../writing/html.md#styles-that-will-not-show).

| Missing | Where | What to do instead |
| --- | --- | --- |
| In a table with `border-collapse: collapse`, the wider of two different edges that meet | both | the later cell's edge lies over the other; give both cells the same edge, or an edge to one side only, such as `border-bottom` |
| `table.rows`, `insertRow()`, `row.cells` and `insertCell()` | both | they are not there; write the rows with `for`, or use `querySelectorAll('tr')` and `append()` |
| `<meter>` and `<progress>` | both | nothing is drawn; use a box in a box, with a `width` in percent |
| `scroll-snap-type` on the page as a whole | both | put it on a [box that scrolls](../writing/scrolling.md#pages-to-swipe-between) |
| An element that moves from its place in one page to its place in the next, by a `view-transition-name` of its own | both | it goes with its page |
| A [Google font](../writing/html.md#google-fonts) whose cut follows the size of the text, `opsz,wght@12..96,400..800` | both | name one cut in its address: `opsz,wght@48,400;48,800` |
| `!important` on something that an animation moves | both | the animation wins; take the element out of the animation |
| `@starting-style` | both | a `@keyframes` animation |
| `mix-blend-mode` | both | the colors are not mixed; choose the mixed color yourself |
| `filter` with `brightness()`, `contrast()` or `saturate()` | desktop | nothing changes; they work on Android. `blur()` and `grayscale()` work on both |
| `filter` with `invert()`, `sepia()` or `hue-rotate()`, or a second function beside the first | both | nothing changes, and of two only the first counts; `opacity()` always does |
| `filter: drop-shadow()` on a picture, or on anything whose rule gives no background and no `font-size` | both | there is no shadow; use `box-shadow` for a box, `text-shadow` for words |
| [`backdrop-filter: blur()`](../writing/styling.md#blur-what-is-behind) | desktop | what is behind shows through sharp; give the box a color that lets less through |
| An inset `box-shadow` that is blurred | desktop | it is not drawn; one without a blur is |
| A dotted or a wavy underline | desktop | it is dashed |
| `text-underline-offset`, how thick a line is, `word-spacing`, `font-variant` with `small-caps` or `tabular-nums`, `font-stretch`, `text-wrap: balance`, `writing-mode` | both | nothing changes |
| An `outline` that stands apart from the edge on its inside: `outline: 2px solid; outline-offset: -6px` | both | it is drawn around the box; `-2px` works, and so does any `outline-offset` above 0 |
| `::first-letter` and `::first-line` | both | nothing changes; put a `<span>` around the letter |
| `counter()` | both | it shows no number; an `<ol>` counts, or write the number |
| `float` and `columns` | both | what is in them stands as without; use flexbox or a grid |
| `border-image`, and an SVG as a `background` | both | the edge has the color of the `border`, and no picture is shown; an `<img>` shows an SVG |
| `subgrid` | both | the grid within has columns of its own |
| `:not()` around several elements, `:not(.a .b)`, and `:nth-child(2 of .a)` | both | the rule does not count; give the element a class |
| A `clip-path` that moves, or one in a `@keyframes` | both | it changes at once, and in the steps nothing is cut; move an `<svg>` |
| Depth in a turn: `perspective`, also as `perspective(…)` in a `transform` | both | the first looks flat, and with the second the whole `transform` is left out; use `rotateY()` alone, which looks flat |
| A `z-index` below 0 in a box with a background, while a `transform` or an `opacity` moves or fades the box | both | the second time it lies over what else is in the box; give the box itself `z-index: 0` |
| Words filled with a gradient, `background-clip: text` | Android | a filled box is shown; give them one `color` |
| Styles that code adds as the app runs, `document.head.append(style)` | both | they do nothing; [import a CSS file](../web/document.md#head) |
| `getComputedStyle()` for `display`, `position`, `font-size` and [some others](../web/window.md#how-an-element-looks) | both | it gives an empty text; keep the value in a variable of your own |
| An `IntersectionObserver` for what `overflow: hidden` cuts away, or a CSS animation moves | both | give the box as `root`; an animation is noticed at the next change or scroll |
| Smooth round edges on a box whose corners differ, or on a picture that the box around it cuts | desktop | give all four corners one `border-radius`, and the picture its own |

## Films and sound

| Missing | Where | What to do instead |
| --- | --- | --- |
| `<video>`, `<audio>` and `<iframe>` | desktop | nothing is shown or heard; they work on Android and the iPhone |
| The buttons that `controls` gives | both | [make your own](../writing/video-and-web-pages.md#a-film) |
| A `mask-image` on a film, or on a box around one | Android | the film stays whole; lay a gradient in the page's color over it |
| A film from the app's own files | Android | put it on the internet |
| Recording sound, and calls | both | [playing sound](../writing/video-and-web-pages.md#sound) works on Android |

## Canvas and drawings

| Missing | Where | What to do instead |
| --- | --- | --- |
| `filter` on a canvas | both | it does nothing; `shadowBlur` works |
| `drawImage()` of an `<svg>` or a `<video>` | both | it throws an error; an `<img>` or another `<canvas>` works |
| WebGL | desktop | `getContext('webgl2')` gives `null`; use `'2d'` |
| a `<video>` as a texture, and MapLibre | Android | draw a picture of it; a map library needs a `Worker`, which there is none of |
| Emoji in colour on a canvas | desktop | they are drawn in the text's colour; put them in the page, over the canvas |
| Arabic that joins, and pairs such as `AV` set closer, on a canvas | desktop | put the text in the page, over the canvas |
| `.otf` fonts on a canvas | desktop | another font is used; take the `.ttf` |
| `<textPath>`, `rotate`, `textLength`, and several numbers in the `x` or the `dy` of a `<text>` | both | the words of a `<textPath>` are not shown, and of several numbers the first counts; write a `<text>` or a `<tspan>` for each part |
| Words and pictures in an SVG file that is only on your server, in an app with none in its other drawings | desktop | they are not shown; import the file, put it in `public/`, or write the `<svg>` in the page |
| `@media`, `@keyframes`, and rules for an attribute or a state, in the `<style>` of an SVG file | both | they do not count; the other rules do |
| `:hover` on a shape in an `<svg>` | both | it does not count; one on the `<svg>`, or on what it stands in, does |
| A `<mask>` whose own shapes have a mask | desktop | the mask does nothing; draw it on a canvas |

---

# How each could be closed

For whoever works on Auwla. **These are ideas: none has been tried yet**, except where it says so. Once one is closed, remove it
here and above. How things work inside is in [wiki7](../../wiki7/README.md). Paths are in `packages/universal/`.

## We can build these

The small ones first.

- **`@media` in an SVG file.** `rulesIn` (`elements/svg/file-styles.ts`) leaves these rules out. For the dark look, have it keep two
  texts, and have the `<img>` ask for the other one as the look changes.
- **`@starting-style`.** The build could write it as a `@keyframes` animation.
- **A font's cut by the size of its text.** The build writes `"opsz" 14` with each weight (`weightByAxis`, `src/css/css-companions.ts`).
  It could write the `font-size` of the same rule there. A size that comes from another rule needs a variable, as weights have.
- **Time zones.** Ask the host, as is done for the languages (`apis/locales/`): Node and Android both know all of them.
- **Sharing files.** Android needs the file where another app may read it, and then the same call that shares a text.
- **A mask on a film.** Android's player draws on a surface behind the page (`SurfaceView`), which nothing in the page can cut. It can
  draw into the page too (`TextureView`), which takes more battery. So have it do that only for a film with a mask.
- **A film from the app's own files.** Put the file in the Android app, and hand the player its address there.
- **Edges in a table that differ.** `spacesOf` (`elements/table/table.ts`) knows how wide the edges of each cell are. For two that meet it could
  take away the narrower one.
- **`<meter>` and `<progress>`.** Two boxes, one in the other, made as `<select>` makes its own, with the width from `value`, `min` and `max`.
- **Emoji in colour.** The emoji font of Windows keeps each one as layers, with a colour for each (`COLR`, `CPAL`). Read them in
  `apis/letters/font-file.js`, and paint a shape for each layer. The font of a Mac keeps pictures instead.
- **`drawImage()` of an `<svg>`.** On the desktop its text can go into the drawing as it is. Android has to make a picture of it
  first.
- **`::first-letter` and `counter()`.** The page could put the letter in a box of its own, as it does with `::before`, and count as it
  numbers the items of a list (`elements/lists/markers.ts`).
- **`columns`.** Put the children in as many boxes beside each other, by how tall Lynx has laid them out.
- **An SVG as a `background`.** An `<svg>` behind what is in the box, as an `<img>` has one (`elements/image/vector.ts`).
- **`filter`.** The desktop's Lynx has filters for blur and colours, which shadows use already. `elements/canvas/raster.ts` needs the
  same for reading pixels. Android's own canvas can blur and change colours. Keep a filter's area small: Lynx leaves out one that is
  much larger than the screen.
- **Arabic, pairs of letters and `.otf` fonts.** Three things are missing: the order of a text that runs from right to left, the
  font's own rules for joining and for pairs (`GSUB`, `GPOS`), and `CFF` outlines. Try HarfBuzz in the host first, which may do all
  but the order. Weigh its size against reading the tables ourselves.
- **Links that open the app, on the desktop.** They need an app that is installed, which `auwla desktop --release` makes now. The
  installer has to tell the system of the app's own kind of address, `notes://alert/7` (`protocols` of electron-builder), and
  `desktop/packed.js` gets the address as the app starts, or as `second-instance`. Windows and Macs open an `https://` address in
  an app only with a store's or Apple's word for it.
- **An installer that is signed, and updates.** electron-builder signs with a certificate that it finds in the environment, and its
  updater asks a server for a newer file. Its fuses, which turn off `NODE_OPTIONS` and `--inspect` in an installed app, need a program
  of Lynxtron's that has any: 0.0.34 and 0.0.35 have none.
- **`app-region` in a `style`.** The page would have to write Lynx's name for it, `-x-app-region`, as it does for a few others.
- **Recording sound.** What it needs is in the [plan of the native APIs](../../wiki7/native-apis.md#later).
- **Pictures in a notification.** `PushReceiver` could load `image` before it shows one, with a short limit of time, and `icon` as the large
  one. Show it without at first, so that a slow picture never holds up the news.
- **A notification's button to a website.** Let it open a screen of ours that is never seen, which takes the notification away and opens
  the browser. Android forbids that only to a receiver or a service.
- **iPhone.** `auwla ios` makes an app's own project (`src/ios/`) from the one in `packages/universal/ios/`, and GitHub's Mac opens
  it in the simulator. What Android has and it lacks is in `compared.ts` there. A `--release` has to archive the project and sign it. Trying
  it on an iPhone itself needs a Mac and an Apple account.
- **Styles that code adds.** Lynx takes styles from the bundle. A small set of rules could be matched by the page itself and written as
  each element's own style. Look first at how many packages have no CSS file to import.
- **`getComputedStyle()` for more.** The build knows every rule and what it says (`src/css/`), and the page which classes an element has
  (`lynx/styles/style-notes.ts`). Note `display`, `position` and `overflow` there, as is done for a few already, and answer from it in
  `lynx/window/computed-style.ts`. `IntersectionObserver` then knows what `overflow: hidden` cuts away.
- **A pattern from a text.** Give the page a `RegExp` that spells out `\p{…}`, only when the app makes one with `u`. The lists are large.
- **`<textPath>`, `rotate` and `textLength`.** The words are outlines already (`elements/svg/words.ts`). For these, each letter has to be
  asked for alone and placed by itself, along the path or turned.

## To find out first

- **`mix-blend-mode`, `perspective` and words with a gradient.** Whether Lynx has a name of its own for each. Its desktop and
  Android differ in the last one.
- **`drawImage()` of a `<video>`.** Whether Android's player can give the frame that it shows.
- **The installer on a Mac and on Linux.** `auwla desktop --release` makes one there too, and nobody has opened it yet.
- **An element that moves from one page to the next.** Both pages are there while they move (`lynx/pages/view-transition.ts`), and
  only `<Transition>` gives an element a name. A `view-transition-name` in a rule would have to reach the page, which then
  measures the element in both and moves the new one from the place of the old.

## It depends on Lynx

Look at these again with each new version, after the steps in
[lynx-style-engines.md](../../wiki7/lynx-style-engines.md). All are of the desktop's Lynx (Lynxtron 0.0.34, and 0.0.35 is no different).

- **Films, sound and web pages.** It has no player and no browser inside.
- **Smooth round edges.** It does not smooth the edge where it cuts a picture, or draws corners that differ.
- **A mask whose own shapes have a mask.** No way of writing it helped. Report it to Lynx, with a small example.
- **WebGL.** It takes no element of ours, and a page has no call to its host that answers at once, which WebGL needs. The page's side is
  done and is the same for every platform. What a new one adds is in [WebGL](../../wiki7/webgl.md#another-platform).
