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
| `TextInput` | `<input>` | typing |
| `ScrollView` | a scrolling `<div>` | long content |
| `Image` | `<img>` | pictures |

`onClick`, `class`, `style` and `<style>` blocks work as they do on the web. One difference: a native
view counts its padding and border inside its `width` and `height`. For the same size in a browser,
give a class with both `box-sizing: border-box`.

### Text fields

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

### Media queries

`@media` works, so an app can change with the window's size or the person's choice of a dark look:

```css
@media (min-width: 600px) { … }
@media (prefers-color-scheme: dark) { … }
```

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
- [Phone features](./native-apis.md): copy, share, vibrate, and links out of the app.
- [The device](./device.md): signing in, being offline, dark mode, and the app going to the background.
- [Motion](./motion.md): from page to page, animations, and things that leave.
- [Screen edges](./screen-edges.md): the status bar, the navigation bar and the keyboard.

## What does not work yet

- **Several lines of typing.** `TextInput` is one line.
- **Dark mode on the desktop.** It works in the browser and on Android; the desktop window stays light.
- **The phone's own features**, beyond [these](./native-apis.md): the camera, notifications,
  location.
- **iPhone.**
