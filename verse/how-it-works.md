# How it works

```text
                     your .auwla files
                            │
              ┌─────────────┴─────────────┐
          web build                  native build
              │                           │
     <div>, <span>, <input>      native views, text, fields
              │                           │
          a browser              a desktop window, a phone
```

**In a browser**, `View` is a `<div>` and `Text` is a `<span>`. Your web app is an ordinary Auwla web app,
with nothing native in it.

**In a native app**, there is no browser and no web page. The components become real native views, drawn by
[Lynx](https://lynxjs.org), an engine for native apps that understands CSS. Your code, with Auwla's
own state, router and data layer, runs in it.

## What that means for you

- **Text goes in a `Text`.** A native view can't hold words by itself.
- **There is no `document` and no HTML.** Use the components, and a `ref` where you need an element.
- **Most of the web's APIs are there**: `fetch`, `WebSocket`, `URL`, timers, `Intl`. Lynx has few of them,
  so Auwla brings them, and only the ones your app uses. [The whole list](./reference/web-apis.md).
- **CSS is mostly the same.** [Styling](./writing/styling.md) has the differences.
- **The app carries its pages.** It opens without a network. Data still comes from your server.
- **An update needs a new version of the app**, on a phone. Changes on your server reach everyone at once.
  So keep the server working with older versions of the app.

## The three places it runs

| | Browser | Desktop | Android |
| --- | --- | --- | --- |
| Started with | `auwla dev` | `auwla desktop` | `auwla android` |
| Can be published | yes | not yet | yes |
| Moves between pages | your own `<Transition>` | at once | slides |
| Goes back with | the browser's button | your own links | the phone's button |
