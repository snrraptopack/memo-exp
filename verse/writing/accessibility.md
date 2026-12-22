# For people who use a screen reader

A `View` you can press is only a box to a screen reader. Say what it is with `role`, and give it a name
with `aria-label` when it shows no words:

```auwla
<View role="button" aria-label="Send" onClick={send}><Image src={arrow} alt="" /></View>
<View role="switch" aria-label="Sounds" aria-checked={on} onClick={() => { on = !on; }} />
```

These work on every component, by the web's own names: `role`, `aria-label`, `aria-hidden`,
`aria-checked`, `aria-selected`, `aria-expanded`. The text fields take `aria-label`.

- **In a browser**, something with a role to press (`button`, `link`, `switch`, `checkbox`, `radio`,
  `tab`, `option`, `menuitem`) is also reached with the Tab key and pressed with Enter or Space.
- **On Android**, they are passed to TalkBack, the phone's screen reader. The state words ("checked",
  "expanded") are said in English for now.

Each picture needs an `alt`: what it shows, or `""` when it is only decoration.
