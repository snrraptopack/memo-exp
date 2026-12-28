# For people who use a screen reader

Use the tag that says what a thing is, and most is done: a `<button>`, an `<h1>`, a checkbox and a `<summary>` tell the phone's screen
reader (TalkBack, on Android) what they are, whether they are on, and that they can be pressed.

Give it a name with `aria-label` when it shows no words:

```auwla
<button aria-label="Send" onClick=send><Icon name="arrow" /></button>
```

For what no tag says, such as a switch or a row of tabs, use the web's own attributes:

```auwla
<button role="switch" aria-label="Sounds" aria-checked={on} onClick={() => { on = !on; }} />
```

- `role`, `aria-label`, `aria-hidden`, `aria-checked`, `aria-selected` and `aria-expanded` reach the phone. The others do nothing there.
- The state words ("checked", "expanded") are said in English for now.
- Prefer a `<button>` to a `<div>` with `onClick`, also with a `role`: in a browser only the button is reached with the Tab key.
- Each picture needs an `alt`: what it shows, or `""` when it is only decoration.
