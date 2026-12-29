# Text fields

`<input>` is one line of text, and `<textarea>` several. `bind` keeps a variable of yours and the field the same:

```auwla
let email = '';
let note = '';

<input type="email" enterkeyhint="next" placeholder="Email" bind=email />
<textarea class="note" placeholder="A note" bind=note />
```

- `type` picks the phone's keyboard: `text`, `password`, `email`, `number`, `tel`, `url` or `search`.
- `enterkeyhint` is what the Enter key says: `done`, `go`, `next`, `search` or `send`.
- `placeholder`, `maxlength`, `readonly`, `disabled` and `required` work as on the web.
- `autofocus` opens the phone's keyboard as the field comes, or as the `<dialog>` it is in opens.
- To do more at each edit, add `onInput`: your variable has the new text by then.

## What the keyboard does by itself

As in a phone's browser, the keyboard begins a sentence with a capital and corrects mistakes. Turn that off for a name that has to
stay as it was typed:

```auwla
<input autocapitalize="none" autocorrect={false} spellcheck={false} placeholder="Your handle" bind=handle />
```

- `autocapitalize` is `sentences`, `words`, `characters` or `none`. A field for an email, a URL or a password has no capitals anyway.
- `autocorrect={false}` leaves the words as they are.
- `spellcheck={false}` takes away the red lines. On Android the keyboard's suggestions go with them.

## A field that grows

`field-sizing: content` has a `<textarea>` grow with its text. Give it a `max-height`, and it scrolls from there:

```css
.note { field-sizing: content; min-height: 48px; max-height: 160px; }
```

## Color the hint and the cursor

Color a field's hint and its cursor with the same CSS as on the web:

```css
.input {
  color: #eef5f0;
  caret-color: #ffc247;
}

.input::placeholder {
  color: #8fa59a;
}
```

Without them, the hint is the grey browsers use, and the cursor on Android is grey too. On a dark
page, give the hint a lighter color, as you would in a browser. A placeholder takes `color`,
`font-size`, `font-weight`, `font-style` and `font-family`; a phone ignores anything else on it.

## Send with Enter

Enter in an `<input>` sends the form it is in, as in a browser:

```auwla
function send(event: SubmitEvent) {
  event.preventDefault();
  messages.push(draft);
  draft = '';
}

<form onSubmit=send>
  <input enterkeyhint="send" bind=draft />
  <button>"Send"</button>
</form>
```

The keyboard stays open, so the person can write the next one. To close it, call `blur()` on the field. In a `<textarea>`, Enter
starts a new line.

Data that goes to your server is less work with [`$forms`](./html.md#forms).

## The focus

`ref` gives you the field, to open or close the keyboard:

```auwla
let field: HTMLInputElement | undefined;

<input ref=field bind=draft />
<button onClick={() => field?.focus()}>"Write"</button>
```

`blur()` closes it.
