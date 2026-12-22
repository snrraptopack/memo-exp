# Text fields

`TextInput` is one line of text, and `TextArea` several. You keep the text in your own state.

```auwla
<TextInput
  value={email}
  onChangeText={(text) => { email = text; }}
  type="email"
  enterKeyHint="next"
  placeholder="Email"
/>
<TextArea value={note} onChangeText={(text) => { note = text; }} class="note" />
```

- `type` picks the phone's keyboard: `text`, `password`, `email`, `number`, `tel` or `search`.
- `enterKeyHint` is what the Enter key says: `done`, `go`, `next`, `search` or `send`.
- Both fields take `placeholder`, `maxLength`, `readOnly` and `disabled`.
- A `TextArea` grows with its text. Give it a `max-height`, and it scrolls from there. Enter starts a new
  line, so it has no `onSubmit`: put a button beside it.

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

```auwla
<TextInput value={draft} onChangeText={(text) => { draft = text; }} onSubmit={send} enterKeyHint="send" />
```

`onSubmit` runs when the person presses Enter. Set `draft = ''` in it to empty the field.
The keyboard stays open, so the person can write the next one. To close it, call `blur()` on the field (see below).

## The focus

`ref` gives you the field, to open or close the keyboard:

```auwla
let field: HTMLInputElement | undefined;

<TextInput ref=field value={draft} onChangeText={(text) => { draft = text; }} />
<View onClick={() => field?.focus()}><Text>"Write"</Text></View>
```

`blur()` closes it.
