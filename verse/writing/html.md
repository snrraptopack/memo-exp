# HTML tags

You can write a native app with the tags you know from the web. They work beside `View`, `Text` and the other
[components](./components.md), in the same file if you like.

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
| Pressing | `button`, `a` |
| Pictures | `img`, `svg` |
| Forms | `form`, `fieldset`, `legend`, `label`, `input`, `textarea`, `select`, `option` |
| Opening and closing | `details`, `summary`. With the same `name`, one of them is open at a time |
| Over the page | `dialog` |
| Sound | `audio` |

Any other tag, such as `<table>` or `<iframe>`, is a plain box that shows what is in it: a table's cells stand one below the other. The
build names each place where your app has one.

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
- **`<fieldset disabled>`** turns off all that is in it.
- **`onKeyDown`** runs only for Enter in an `<input>`. A phone's keyboard does not report its other keys.

## Dialogs and questions

A `<dialog>` opens over everything, in the middle, with its `::backdrop` behind it:

```auwla
let dialog: HTMLDialogElement | undefined;

<button onClick={() => dialog?.showModal()}>"New group"</button>
<dialog ref=dialog onClose={() => { creating = false; }}>
  <form method="dialog">
    <p>"Leave without saving?"</p>
    <button value="leave">"Leave"</button>
  </form>
</dialog>
```

The phone's back button closes it, after `onCancel`, as Escape does in a browser. `returnValue`, `closedby="any"` and
`<form method="dialog">` work too. `show()` does the same as `showModal()`.

`confirm()` and `alert()` show a question over the page. The code after one runs once the person has answered, as in a
browser:

```ts
function remove() {
  if (!confirm('Delete this message?')) return;
  deleteMessage(id);
}
```

To wait, the build makes the function `async`, and each function of the same module that calls it. So a helper may give the answer:

```ts
const sure = () => confirm('Delete this message?');

function remove() {
  if (sure()) deleteMessage(id);
}
```

A function that gives something and is called from elsewhere, as an exported one is, has to be `async` already. The build says so.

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
`toBlob()`. WebGL and `filter` are not, and neither is `drawImage()` of a `<video>` or an `<svg>`.

A picture is loaded in code first, as on the web:

```ts
const photo = new Image();
photo.src = URL.createObjectURL(file);
await photo.decode();
pen.drawImage(photo, 0, 0, 200, 200);
```

On the desktop the letters of a font take a moment to come. What you paint waits for them by itself, in the right order. `measureText()` answers at once,
so wait for the font before you measure:

```ts
await document.fonts.load('24px Georgia');
const { width } = pen.measureText('Hello');
```

A PC's canvas differs in a few more ways: emoji have one colour, the letters of Arabic do not join, and `toDataURL('image/jpeg')` gives a PNG.
`toBlob()` gives the JPEG. [What does not work yet](../reference/limits.md#canvas-and-drawings) has all that is missing.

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

## Sound

`<audio>` plays, without buttons of its own: use `play()`, `pause()`, `currentTime` and `playbackRate` through a `ref`, and `onPlay`,
`onPause`, `onEnded` and `onTimeUpdate`. On the desktop nothing is heard yet.

## Pictures

Import one, or put it in `public/` and name it from there. Both work in markup and in CSS:

```tsx
import logo from './logo.png';

<img src={logo} alt="Stall" />
<img src="/paper.png" alt="" />
<img src={`/flags/${code}.svg`} alt={country} />
```

- **In an app without a server**, the pictures of `public/` that your code names are in the app. Of a folder that you add the rest of the address
  to, as with the flags above, all are.
- **In an app with a server**, a phone and a desktop get them from the server, as a browser does. Import a picture to have it in the app.

## Pictures and sounds behind a sign-in

`<img src="/media/12">` is on your app's server, as in a browser, and gets the person's sign-in cookie. This is so for `<audio>` and
`<Video>` as well.

## Styles

Write CSS as you would for a browser. These work on HTML tags beside what [Styling](./styling.md) lists:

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
- `overflow: auto` and `overflow-y: auto`, which scroll
- a page taller than the window, which scrolls as a whole, with `position: sticky`, `window.scrollTo`, `window.scrollY`, the window's
  `scroll` event and links to `#a-part-of-it`. A new page starts at its top, and going back finds a page where it was left
- `position: absolute`, from the nearest box around with a `position`. Without a `top`, such as a menu under its button, it stands
  where it would be in the line
- `text-transform`, `clamp()` that grows with the window, and `repeat(auto-fill, minmax(…, 1fr))`
- `currentColor`, for an edge, a shadow or a background in the color of the words
- variables that a part of the page sets for itself, `[data-theme="kiosk"] { --title-weight: 700 }`, in any property
- `:focus`, `:focus-visible` and `:focus-within`, for the field a person types in. Nothing else gets the focus on a phone.
- gradients of any kind, repeating ones and those with stops in pixels too, also in a variable or in an element's own `style`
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
- **`position: sticky` keeps to its `top`** and to nothing else: `bottom` is not followed on the desktop. There it also needs an HTML
  tag, not a `View`.
- **How tall the text in a `<textarea>` is** cannot be read: its `scrollHeight` is no number (`NaN`). The usual script that has a field
  grow, `height = 'auto'` and then `scrollHeight` in pixels, leaves it at `auto`. The field then grows with what is typed by itself,
  up to its `max-height`, and so does one with `rows="1"`. Give it a `max-height` in your CSS: one that only the script knows is not
  seen. This works on the desktop, and is not tried on a phone yet.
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
