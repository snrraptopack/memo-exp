# Auwla on desktop and phone

One Auwla app can run in a browser, in a desktop window and on an Android phone. You write it once,
with the same `.auwla` files, state, routing and server functions as any Auwla app.

These pages cover only what is different from a web app. For everything else, read the
[Auwla docs](../docs-next/README.md).

## Start

```bash
npx auwla-create@latest --template universal            # no server
npx auwla-create@latest --template universal-fullstack  # with a server
```

To turn on an app you already have, install `@auwla/universal` and add one line to
`vite.config.ts`:

```ts
auwla({ universal: true })
```

## Write the app

Use these components in place of HTML tags. Each becomes a normal element in the browser and a real
native view on the desktop and the phone.

| Component | In a browser it is | Use it for |
| --- | --- | --- |
| `View` | `<div>` | boxes and layout |
| `Text` | `<span>` | text |
| `TextInput` | `<input>` | typing one line |
| `TextArea` | `<textarea>` | typing several lines |
| `ScrollView` | a scrolling `<div>` | long content; `horizontal` makes it scroll sideways |
| `Image` | `<img>` | pictures |

`onClick`, `class`, `style` and `<style>` blocks work as they do on the web. One difference: a native
view counts its padding and border inside its `width` and `height`. For the same size in a browser,
give a class with both `box-sizing: border-box`.

### Events

They are the web's, on every target:

| On | You can use |
| --- | --- |
| `View`, `Text`, `ScrollView`, `Image` | `onClick`, `onContextMenu`, `onPointerDown`, `onPointerMove`, `onPointerUp`, `onPointerCancel`, `onAnimationEnd`, `onTransitionEnd` |
| `ScrollView` | also `onScroll` and `onScrollEnd` |
| `Image` | also `onLoad` and `onError` |
| `TextInput`, `TextArea` | `onChangeText`, `onFocus`, `onBlur`; `TextInput` also `onSubmit` |

For a **long press**, use `onContextMenu`. On a phone it is a finger held down; in a desktop browser it
is the right mouse button. In a browser, call `event.preventDefault()` in it, or the browser's own menu
opens too.

### Words inside words, and long text

Put a `Text` inside a `Text` for words that look different. `maxLines` cuts a long text and ends it
with `…`:

```auwla
<Text maxLines={2}>"Message from " <Text class="name">sender</Text></Text>
```

### Reach an element

`ref` gives you the element itself, as on the web. `scrollIntoView` moves the `ScrollView` around it
until it shows:

```auwla
let last: HTMLDivElement | undefined;

<View ref=last>…</View>
<View onClick={() => last?.scrollIntoView({ behavior: 'smooth', block: 'end' })}>…</View>
```

A `ref` element also has `scrollTo`, `scrollTop`, `scrollLeft` and `animate`. On the phone it has no
`querySelector` and no `getBoundingClientRect`.

### For people who use a screen reader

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

### Text fields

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

### Data before a page shows

`$routed` works as on the web, also when it runs on your server or redirects to a sign-in page. While a
page's data loads, the page before it stays on the screen.

**Take care with the page your app opens at.** There is no page before it, so people see an empty screen
until the data arrives, and with no network they see it until they are back online. Load that page's data
with a server function inside a `Group` instead, which shows a loading sign and an error with a way to
try again. Keep `$routed` there for what must be decided first, such as whether someone is signed in.

### Media queries

`@media` works, so an app can change with the window's size or the person's choice of a dark look:

```css
@media (min-width: 600px) { … }
@media (prefers-color-scheme: dark) { … }
```

In code, `window.matchMedia('(min-width: 600px)')`, `window.innerWidth` and the `resize` event
[work too](./device.md#the-size-of-the-window).

## Run it

| I want to | Command |
| --- | --- |
| work on it in the browser | `npx auwla dev` |
| open it in a desktop window | `npx auwla desktop` |
| install it on my Android phone | `npx auwla android` |
| try it on a phone without installing it | `npx auwla phone`, then scan the code with Lynx Explorer |

If the app has a server, these start it on your PC for you.

## See a whole app

[Banter](../examples/banter/README.md) is a chat app with its server on Cloudflare. Its README goes from
running it to putting it on the internet and on a phone.

## Read next

- [Android](./android.md): set up your PC once, run on your phone, publish to Google Play.
- [Settings](./settings.md): the app's name, icon and server, and code for native only.
- [Phone features](./native-apis.md): photos, notifications, location, copy, share, and links out of the app.
- [The device](./device.md): signing in, being offline, dark mode, and the app going to the background.
- [Dates, numbers and random ids](./dates-and-numbers.md): in the person's language.
- [Motion](./motion.md): from page to page, animations, and things that leave.
- [Screen edges](./screen-edges.md): the status bar, the navigation bar and the keyboard.

## What does not work yet

- **Dark mode on the desktop.** It works in the browser and on Android; the desktop window stays light.
- **The phone's own features**, beyond [these](./native-apis.md). Notifications from a server are the main
  one missing.
- **iPhone.**
