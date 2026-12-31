# Auwla on desktop and phone

One Auwla app can run in a browser, in a desktop window and on an Android phone. You write it once,
with the same `.auwla` files, state, routing and server functions as any Auwla app.

These pages cover only what is different from a web app. For everything else, read the
[Auwla docs](../docs-next/README.md).

**New here?** Read [Getting started](./getting-started.md), then [How it works](./how-it-works.md).

## Write the app

| Page | What it covers |
| --- | --- |
| [Build it on the web first](./writing/web-first.md) | the order, what to keep to, drag and swipe |
| [HTML tags](./writing/html.md) | which tags and styles work, forms, drawing on a canvas, fonts |
| [Scrolling](./writing/scrolling.md) | lists, pulling to refresh, pages to swipe between |
| [Pictures and icons](./writing/pictures.md) | `img` and `svg` |
| [Dialogs and sheets](./writing/dialogs.md) | over the page |
| [Films, sound and web pages](./writing/video-and-web-pages.md) | `video`, `audio` and `iframe` |
| [Events](./writing/events.md) | pressing, long presses, dragging |
| [Text fields](./writing/text-fields.md) | keyboards, hints, sending with Enter |
| [Styling](./writing/styling.md) | what differs from CSS in a browser |
| [Screen readers](./writing/accessibility.md) | roles, names and states |
| [Motion](./writing/motion.md) | from page to page, animations, things that leave |
| [Screen edges](./writing/screen-edges.md) | the status bar, the navigation bar, the keyboard |
| [Pages and links](./writing/pages-and-links.md) | routes, the back button |
| [Data and your server](./writing/data-and-server.md) | which server, `$routed`, live data |
| [Saving on the device](./writing/storage.md) | `localStorage` |
| [Dates, numbers and random ids](./writing/dates-and-numbers.md) | in the person's language |
| [Keep it fast](./writing/speed.md) | long lists, stores, dates |
| [Code for native only](./writing/native-files.md) | `.native.ts` files |

## Use the web's APIs

[`window`, `document` and `navigator`](./web/README.md) are real in a native app. That page says of each API whether it is there.

| Page | What it covers |
| --- | --- |
| [`window`](./web/window.md) | its size and events, `matchMedia`, scrolling, `getComputedStyle`, `location` |
| [`document`](./web/document.md) | finding and making elements, the title, cookies, clicks outside |
| [`navigator`](./web/navigator.md) | the network, languages, sharing, copying, location, buzzing |
| [Elements](./web/elements.md) | reading, changing and measuring one, and its events |
| [Observers](./web/observers.md) | an element that is seen, resized or changed |
| [Packages from npm](./web/packages.md) | which ones work |

## Use the device

[What the device can do](./features/README.md) lists every feature and where it works: photos,
notifications, location, copying, sharing, signing in, being offline, dark mode and more. Each has a page
of its own.

## Run and publish it

| Page | What it covers |
| --- | --- |
| [On the desktop](./running/desktop.md) | the window, its title and its menus |
| [On your Android phone](./running/android.md) | setting up your PC, once; seeing each change as you save it |
| [On an iPhone](./running/iphone.md) | the simulator of a Mac, and why the iPhone asks |
| [On an Android phone on your PC](./running/emulator.md) | Google's emulator, without Android Studio |
| [In Lynx Explorer](./running/lynx-explorer.md) | a quick look on a phone, with nothing installed on the PC |
| [Publish for Android](./running/publishing.md) | signing, the APK, Google Play |

## Look something up

| Page | What it has |
| --- | --- |
| [Commands](./reference/commands.md) | every option |
| [Settings](./reference/settings.md) | `native.config.ts` |
| [What does not work yet](./reference/limits.md) | what to do instead, and how each gap could be closed |
| [Troubleshooting](./reference/troubleshooting.md) | messages, and what to do |

## See a whole app

- [Banter](../examples/banter/README.md): a chat app with its server on Cloudflare, from running it to
  putting it on a phone.
- [Dusk](../examples/dusk/README.md): a private journal, with a light and a dark look, navigation at the
  bottom and a fingerprint lock.
- [Parts](../examples/parts/README.md): icons, swiped pages, a sheet, pull to refresh, blur, a film and a web page, on
  one screen.
- [Pocket](../examples/pocket/README.md): a button for each phone feature.
- [Ride](../examples/_ride/README.md): an app for an e-bike, with a knob to slide, a map and a drawing that moves. It uses `bind`
  and event modifiers throughout.

Writing one of these pages? See [Adding a page](./adding-a-page.md).
Found a bug in Auwla itself? It goes in [Bugs in core Auwla](./auwla-bugs.md).
