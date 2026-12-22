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

Any other tag, such as `<table>`, `<dialog>` or `<audio>`, stops the app with a message that names it. For a dialog,
use [`Dialog`](./dialogs.md).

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
- **`<input>`** has the types `text`, `password`, `email`, `number`, `tel`, `search`, `url`, `checkbox`, `radio`, `file` and
  `hidden`.
- **`type="file"`** opens the phone's own picker, as [`pickFiles`](../features/photos-and-files.md) does.
- **`<select>`** opens a list from the bottom of the screen.
- **`<fieldset disabled>`** turns off all that is in it.
- **`onKeyDown`** runs only for Enter in an `<input>`. A phone's keyboard does not report its other keys.

## Styles

Write CSS as you would for a browser. These work on HTML tags beside what [Styling](./styling.md) lists:

- tags: `h2 { … }`, `.card p { … }`
- `:first-child`, `:last-child`, `:nth-child(…)`, `:checked`, and attributes such as `[data-kind="note"]`
- `display: grid`
- `overflow: auto` and `overflow-y: auto`, which scroll

The build puts `inset`, `place-items`, `min()`, `max()`, `clamp()`, `color-mix()`, `dvh` and `margin-inline` in words that Lynx
knows.

What is different:

- **Two margins that meet both count.** In a browser the larger one wins. Most apps set margins to 0 and use `gap`.
- **The page itself does not scroll.** Give the part that should a height and `overflow-y: auto`.
- **`color-mix()` with a variable** uses the variable's first value. It does not follow a theme that changes it.
- **`::before`, `::after`, `:hover` and `:focus-visible`** do nothing.

## Browser-only code

`document`, `localStorage` and `window.confirm` are not there. Put a phone version in a [`.native.ts` file](./native-files.md)
beside the browser's.
