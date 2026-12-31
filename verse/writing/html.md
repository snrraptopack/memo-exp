# HTML tags

You write a native app with the tags you know from the web. There is nothing to import, and nothing else to learn first.

```auwla
export function Rooms() {
  return (
    <main>
      <h1>"Rooms"</h1>
      <p>"You have " <strong>"3"</strong> " new notes."</p>
      <button onClick={open}>"Open"</button>
    </main>
  );
}
```

In a browser nothing changes: these are the browser's own tags. On a phone each becomes a native view or a native
text, laid out as a browser would.

## Which tags

| For | Tags |
| --- | --- |
| Boxes | `div`, `section`, `article`, `main`, `nav`, `header`, `footer`, `aside`, `figure`, `figcaption`, `blockquote`, `hr` |
| Words | `p`, `h1` to `h6`, `span`, `strong`, `b`, `em`, `i`, `small`, `u`, `s`, `mark`, `code`, `pre`, `sub`, `sup`, `time`, `br` and the like |
| Lists | `ul`, `ol`, `li`, `dl`, `dt`, `dd` |
| Tables | [`table`, `caption`, `colgroup`, `col`, `thead`, `tbody`, `tfoot`, `tr`, `th`, `td`](#tables) |
| Pressing | `button`, `a` |
| Pictures | [`img`, `svg`](./pictures.md), [`canvas`](#draw-on-a-canvas) |
| Forms | [`form`, `fieldset`, `legend`, `label`, `select`, `option`](#forms), [`input`, `textarea`](./text-fields.md) |
| How far, how much | [`progress`, `meter`](#progress-bars-and-meters) |
| Opening and closing | `details`, `summary`. With the same `name`, one of them is open at a time |
| Over the page | [`dialog`](./dialogs.md) |
| Films, sound and web pages | [`video`, `audio`, `iframe`](./video-and-web-pages.md) |
| The desktop window | [`menu` and `menuitem`](../running/desktop.md#the-windows-title-and-menus) in a `<head>` |

Any other tag, such as `<embed>` or `<object>`, is a plain box that shows what is in it. The build names each place where your app
has one.

One attribute is Auwla's own: `onRefresh`, for [pulling a list down](./scrolling.md#pull-to-refresh).

## Tables

Write a table as you would for a browser. All rows get the same columns, each as wide as what is in it asks for:

```auwla
interface Sale {
  id: number;
  day: string;
  sold: number;
}

export function Sales({ sales }: { sales: Sale[] }) {
  return (
    <table class="sales">
      <caption>"Sold this week"</caption>
      <thead>
        <tr><th>"Day"</th><th class="number">"Sold"</th></tr>
      </thead>
      <tbody>
        for (const sale of sales) {
          <tr key={sale.id}>
            <td>sale.day</td>
            <td class="number">sale.sold</td>
          </tr>
        }
      </tbody>
    </table>
  );
}

<style>
  .sales { width: 100%; border-collapse: collapse; }
  .sales th, .sales td { padding: 8px 12px; border-bottom: 1px solid #d9dce3; text-align: left; }
  .sales tr:nth-child(even) { background-color: #f4f5f8; }
  .sales .number { text-align: right; }
</style>
```

- **How wide a table is.** Without a `width` it is as wide as its columns need. With `width: 100%` it fills the box it is in, and the
  room left over goes to its columns. Where there is too little room, the words go onto more lines, and a column stays wide enough
  for its longest word.
- **How wide a column is** you can say with a `width` on its cells or on its `<col>`, in pixels or in percent. With
  `table-layout: fixed` only the first row counts, and all columns without a width are alike.
- **A cell over several columns or rows** has a `colspan` or a `rowspan`.
- **Edges and spaces** are as in a browser: `border-spacing`, or `border-collapse: collapse` for cells that share their edges.
- **`vertical-align`** in a cell can be `top`, `middle` or `bottom`, and `caption-side: bottom` puts the title below.
- **A cell that changes**, a new row and a row that goes away change the columns in the same frame.

**A table wider than a phone** goes in a box that scrolls sideways. Give the box the scrolling, and say in the cells what has to stay on one
line:

```auwla
export function Prices() {
  return (
    <div class="wide">
      <table>
        <tbody>
          <tr><th>"Room"</th><th>"Monday to Thursday"</th><th>"Friday to Sunday"</th></tr>
          <tr><td>"Garden"</td><td>"GHS 480 a night"</td><td>"GHS 620 a night"</td></tr>
        </tbody>
      </table>
    </div>
  );
}

<style>
  .wide { overflow-x: auto; }
  .wide th, .wide td { padding: 8px 12px; white-space: nowrap; }
</style>
```

**Rows that become cards on a phone** work as well: give the `<table>`, its rows and its cells `display: block` in a `@media (max-width: 600px)`.

## Progress bars and meters

A `<progress>` shows how far something has come. Give it the `value` that is done and the `max` there is to do, which is 1 if
you leave it out. Without a `value` nobody knows how far it is, and the bar moves until you give it one:

```auwla
export function Upload() {
  let sent: number | undefined;
  let total = 1;

  return (
    <section class="upload">
      <label>"Your photos" <progress class="sent" value={sent} max={total} /></label>
      <p>sent === undefined ? "Getting ready" : `${sent} of ${total} sent`</p>
      <button onClick={() => { total = 12; sent = (sent ?? 0) + 1; }}>"Send one"</button>
    </section>
  );
}

<style>
  .upload { display: flex; flex-direction: column; gap: 8px; }
  .sent { width: 100%; accent-color: #1098ad; }
</style>
```

A `<meter>` shows how much there is of something, such as the space used on a disk. `min` and `max` are its ends, 0 and 1 if you
leave them out. `low` and `high` part it in three, and `optimum` is a number in the part that is best. The bar is green
there, yellow one part further, and red in the third:

```auwla
export function Disk() {
  let used = 0.82;

  return <p>"Used " <meter value={used} low={0.5} high={0.8} optimum={0} /> ` ${Math.round(used * 100)} percent`</p>;
}
```

A width, a height and `accent-color` work as in a browser. For a look of your own, take away the browser's with
`appearance: none` and style the two parts of the bar. Chrome and Safari have other names for them than Firefox, so a web app
writes both. On a phone and on the desktop either will do:

```css
.sent { appearance: none; height: 12px; border: none; border-radius: 6px; background: #e9ecf4; overflow: hidden; }
/* All of the bar, in Chrome and Safari. In Firefox it is the element itself. */
.sent::-webkit-progress-bar { background: #e9ecf4; }
/* As much of it as is done. */
.sent::-webkit-progress-value { background: #7048e8; transition: width 300ms; }
.sent::-moz-progress-bar { background: #7048e8; }
```

For a `<meter>` the parts are `::-webkit-meter-bar`, and `::-webkit-meter-optimum-value`, `::-webkit-meter-suboptimum-value` and
`::-webkit-meter-even-less-good-value` for the green, the yellow and the red bar. Firefox has `::-moz-meter-bar`.

Words between `<progress>` and `</progress>` are for browsers that have no such bar. They don't show.

## Forms

A form works as in a browser, [`$forms`](../../docs-next/data.md#forms-with-forms) included:

```auwla
const form = $forms(async (fields: FormData) => {
  await signIn(String(fields.get('handle')), String(fields.get('password')));
});

<form onSubmit=(form.submit)>
  <label>"Username" <input name="handle" required /></label>
  <label>"Password" <input name="password" type="password" required /></label>
  <button disabled={form.pending}>"Sign in"</button>
</form>
```

- **Pressing the button, or Enter in a field**, sends the form. A `required` field left empty gets the focus instead.
- **`<input>`** has the types `text`, `password`, `email`, `number`, `tel`, `search`, `url`, `checkbox`, `radio`,
  `range`, `color`, `file` and `hidden`. The checkbox, the radio button and the slider take your `accent-color`. A color field
  opens a sheet with three sliders, as Lynx has no color picker.
- **`type="file"`** opens the phone's own picker, as [`pickFiles`](../features/photos-and-files.md) does.
- **`<select>`** opens a list from the bottom of the screen on a phone, and right below itself in a desktop window.
  With `multiple`, the list stays open while the person ticks several, and closes with a press beside it. The `<select>` shows the
  words of all that are chosen.
- **`bind`** works on each of them but `type="file"`: `<input type="range" bind={bike.help} />` gives a number, `<select multiple bind=days>`
  a list.
- **`<fieldset disabled>`** turns off all that is in it.
- **`onKeyDown`** runs only for Enter in an `<input>`. A phone's keyboard does not report its other keys.

## Draw on a canvas

`<canvas>` works as in a browser, with `getContext('2d')`:

```auwla
let board: HTMLCanvasElement | undefined;

function paint(event: PointerEvent) {
  const box = board!.getBoundingClientRect();
  const pen = board!.getContext('2d')!;
  pen.fillStyle = '#ef476f';
  pen.fillRect(event.clientX - box.left - 5, event.clientY - box.top - 5, 10, 10);
}

<canvas ref=board class="board" width={320} height={320} onPointerDown=paint onPointerMove=paint />

<style>
  .board { touch-action: none; }
</style>
```

`touch-action: none` has the page stand still while a finger draws. A row that is swiped to the side takes `touch-action: pan-y`: up and down
still scrolls the page. Both work in a phone's app as they do in a browser.

Everything the web's 2D canvas draws with is there: shapes, words, pictures, patterns, gradients, shadows, clips, mixes, pixels, `toDataURL()` and
`toBlob()`. `filter` is not, and neither is `drawImage()` of a `<video>` or an `<svg>`. [WebGL](../../docs-next/native/ui-and-styling.md#webgl-and-threejs), also
with three.js, is there on Android.

A picture is loaded in code first, as on the web:

```ts
const photo = new Image();
photo.src = URL.createObjectURL(file);
await photo.decode();
pen.drawImage(photo, 0, 0, 200, 200);
```

On the desktop the letters of a font take a moment to come. What you paint waits for them by itself, in the right order. `measureText()`, `getImageData()`
and `toDataURL()` answer at once, so wait for the font before you measure words or read them back:

```ts
await document.fonts.load('24px Georgia');
const { width } = pen.measureText('Hello');
```

A PC's canvas differs in a few more ways: emoji have one colour, and the letters of Arabic do not join. [What does not work yet](../reference/limits.md#canvas-and-drawings) has all that is missing.

An app, on a phone or a PC, takes longer for each call than a browser does. So draw what changed, and not all of it again:

```ts
// Not like this
pixels[index] = color;
drawAll(pixels);

// Like this
pixels[index] = color;
drawCell(index, color);
```

An effect that reads `pixels` runs again for each change to them, and draws all of it each time. For the first picture, draw as the element is there:

```auwla
// Not like this
$effect(() => {
  if (board) {
    drawAll(board, pixels);
  }
});

// Like this
function showBoard(element: HTMLCanvasElement) {
  board = element;
  drawAll(element, pixels);
}

<canvas ref=showBoard width={640} height={640} />
```

## Let a person keep a file

```auwla
<a href="/invoices/12.pdf" download="Invoice 12.pdf">"Save the invoice"</a>
```

A phone puts it among its downloads, and a PC asks where to. This works for files of your own server and for what your code made, such as
`canvas.toDataURL()`. The usual way in code does too: `document.createElement('a')`, then its `href`, its `download` and `click()`.

## Styles

Write CSS as you would for a browser. [Styling](./styling.md) has the first things to know. These work:

- tags: `h2 { … }`, `.card p { … }`
- what comes after something else: `input:checked + .chip { … }` for the next element, `h2 ~ p { … }` for all that follow
- places: `:first-child`, `:nth-child(…)`, `:last-of-type`, `:only-child`, `:empty` and the others
- what an element is not, and what is in it: `.tab:not(.active)`, `.card:has(img)`, `body:has(.menu)`
- `:checked`, `:disabled`, `:enabled`, `:required`, `:placeholder-shown`, and attributes in any way: `[data-kind="note"]`, `[href^="http"]`
- `:is()`, `:where()`, `@layer` and rules within rules
- `::before` and `::after`, with a text or `attr(…)` as their `content`
- bullets and numbers of lists: `list-style`, `::marker`, and `start`, `reversed` and `value` on the tags
- `:hover` with a mouse, on the desktop. On a phone it does nothing
- `@media` of any kind, `(hover: hover)` and `(orientation: landscape)` too, and `@container`
- `:root[data-theme='dark']`, for [a theme on `<html>`](#a-theme-on-html)
- `display: grid`, with `grid-template-areas`, named lines, `justify-items` and `justify-self`
- `overflow: auto`, `overflow-y: auto` and `overflow-x: auto`, which [scroll](./scrolling.md), with `scroll-snap-type` and what goes with it
- sizes in percent, also of what is in a box that scrolls: they are a part of what is seen of it
- a page taller than the window, which scrolls as a whole, with `position: sticky`, `window.scrollTo`, `window.scrollY`, the window's
  `scroll` event and links to `#a-part-of-it`. A new page starts at its top, and going back finds a page where it was left
- `position: absolute`, from the nearest box around with a `position`. Without a `top`, such as a menu under its button, it stands
  where it would be in the line
- `text-transform`, `clamp()` that grows with the window, and `repeat(auto-fill, minmax(…, 1fr))`
- `currentColor`, for an edge, a shadow or a background in the color of the words
- variables that a part of the page sets for itself, `[data-theme="kiosk"] { --title-weight: 700 }`, in any property
- `:focus`, `:focus-visible` and `:focus-within`, for the field a person types in. Nothing else gets the focus on a phone.
- gradients of any kind, repeating ones and those with stops in pixels too, also in a variable or in an element's own `style`
- `mask` and `mask-image` with any of those gradients: `mask-image: linear-gradient(black calc(100% - 40px), transparent)` has a
  list fade out at its end. Several go together as `mask-composite` says, such as `exclude` for an edge with a gradient. Only
  [a film](../reference/limits.md#films-and-sound) can have none.
- `calc()` with a variable in any property: `animation-delay: calc(var(--i) * 80ms)`
- `line-clamp`, `clip-path` of any shape that stays as it is, and `object-fit` with `object-position`
- an SVG file as a picture: `<img src={logo}>`

The build puts `inset`, `place-items`, `min()`, `max()`, `clamp()`, `color-mix()`, `oklch()`, `lab()`, `dvh` and `margin-inline` in words that Lynx
knows.

What is different:

- **Two margins that meet both count.** In a browser the larger one wins. Most apps set margins to 0 and use `gap`.
- **A `color` changes at once.** `transition: color` is left out: while Lynx fades the color of a box, the words in it keep the old one.
- **Italic letters are the upright ones, slanted**, also of a [Google font](#google-fonts) that has its own.
- **`ch`** is taken as 0.6 of the letters' size, which is near to most fonts.
- **`position: sticky` keeps to its `top`** and to nothing else: `bottom` is not followed on the desktop.
- **How tall the text in a `<textarea>` is** cannot be read: its `scrollHeight` is no number (`NaN`). The usual script that has a field
  grow, `height = 'auto'` and then `scrollHeight` in pixels, leaves it at `auto`. The field then grows with what is typed by itself,
  up to its `max-height`, and so does one with `rows="1"`. Give it a `max-height` in your CSS: one that only the script knows is not
  seen. `field-sizing: content` needs [no script at all](./text-fields.md#a-field-that-grows).
- **`text-transform` in a field** changes what the person sees on a phone, and only the placeholder on the desktop. The value is what was typed, as in a browser.
- **`translate`, `rotate`, `scale` and `transform` move together.** A `transition` of one of them moves all four in the same time.
- **On the way from one color to another** the shades in between are a little lighter. The first and the last are the same.
- **An animation that is `paused` with a negative `animation-delay`** shows its start, not the moment that the delay names.
- **What is not drawn at all** is in [What does not work yet](../reference/limits.md#tags-styles-and-motion).

### CSS files, yours and a package's

Import them as on the web. They work as the styles in a component do, with their own `@import`s, pictures and fonts:

```ts
import './theme.css';
import 'photoswipe/style.css';
```

Do it in your own code. A CSS file that a package imports by itself, from its own JavaScript, is not read yet.

### Styles that will not show

A browser passes over a style it does not know, and says nothing. Here the build tells you, once for each:

```
auwla: a native page does not show these styles as they are written:
  src/theme.css:12, 40: columns: 2
  src/Card.auwla:31: filter: brightness(1.2) (desktop)
  photoswipe/style.css:88: mix-blend-mode: multiply
```

The numbers are lines. `(desktop)` is there when only that one does not show it. Nothing is wrong with your app on the web, and the app
runs. What to use instead is in [What does not work yet](../reference/limits.md#tags-styles-and-motion).

It reads your CSS files and each `<style>`, not an element's own `style="…"`. Styles that only a browser has a use for, such as
`user-select` or a scroll bar's color, are not named.

## Google Fonts

Link to them as on the web, in `index.html` or with an `@import` in your CSS:

```html
<link href="https://fonts.googleapis.com/css2?family=Syne:wght@400;700&family=Fraunces&display=swap" rel="stylesheet">
```

`auwla desktop` and `auwla android` get the fonts and put them in the app, so they are there without a network.

- **The first build with a font needs the internet.** After that it is kept in `node_modules/.cache/auwla-fonts`. If Google cannot be
  reached, the build says so and goes on, and the next font of your `font-family` is used.
- **Weights work as in a browser** (`font-weight: 500`) for a family that you ask more weights of and that has one file with all of them,
  as most have. For the others, and those larger than 700 KB, bold is drawn from the regular letters.
- **A font with a cut for small text and one for large** (`opsz` in its address) has the one for text at every size. In a browser it
  changes with the size when the address has a range, `opsz,wght@12..96,400..800`. Name one, and it is the same everywhere:
  `opsz,wght@48,400;48,800`.
- **Each family adds its font file to the app**, some hundred KB with all weights. Leave out the ones you do not use.

## Fonts of your own

Font files in your project or in a package work as on the web:

```css
@font-face {
  font-family: 'Own';
  src: url('./own.woff2') format('woff2');
  font-weight: 100 900;
}
```

```ts
import '@fontsource-variable/geist';
```

The build puts them in the app: `.woff2`, `.woff`, `.ttf` and `.otf`, beside the style that names them or in `public/`.

- **Use a file with all weights** where there is one, a "variable" font. Each `font-weight` then looks as in a browser. With a file for each
  weight, Android shows the regular one and the bold one, and the desktop makes the bold itself out of the regular one. An italic of
  your own is shown on Android, and the desktop slants the upright one.
- **Of a font that is split by its letters** (`unicode-range`), as `@fontsource` packages are, the app has the part with the Latin ones. All others
  are shown in the system's font. For another script, name one file that has it.
- **A file on another server** (`url(https://…)`) is not brought in. Copy it into your project.

## A theme on `<html>`

This works as it is, saved choice included:

```ts
// theme.ts
export const settings = { theme: 'system' };

$effect(() => {
  settings.theme = localStorage.getItem('theme') ?? 'system';
});

$effect(() => {
  localStorage.setItem('theme', settings.theme);
  document.documentElement.dataset.theme = settings.theme;
});
```

## Browser-only code

`window`, `document` and most of what is in them [are there](../web/README.md). For what is not, put a phone version in a
[`.native.ts` file](./native-files.md) beside the browser's.
