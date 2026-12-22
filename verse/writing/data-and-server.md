# Data and your server

Server functions, queries and live data work as in any Auwla app, and so does `fetch`. The Auwla
docs have how to write them: [data](../../docs-next/data.md) and [server functions](../../docs-next/server-functions.md).

## Which server the app talks to

A browser asks the server its page came from. A native app came from no server, so it has to be told:

| You run | The app talks to |
| --- | --- |
| `auwla desktop`, `auwla phone`, `auwla android` | the server on your PC |
| `auwla android --release` | `server` in [`native.config.ts`](../reference/settings.md) |
| any `auwla android` with `--server <url>` | that address |

So you can put your real server in `native.config.ts` early on. It is not touched while you develop.

## Data before a page shows

`$routed` works as on the web, also when it runs on your server or redirects to a sign-in page. While a
page's data loads, the page before it stays on the screen.

**Take care with the page your app opens at.** There is no page before it, so people see an empty screen
until the data arrives, and with no network they see it until they are back online. Load that page's data
with a server function inside a `Group` instead, which shows a loading sign and an error with a way to
try again. Keep `$routed` there for what must be decided first, such as whether someone is signed in.

## Live data

It arrives over a `WebSocket`, and reconnects by itself when the network comes back or
the person returns to the app.

## Calling someone else's server

`fetch('https://api.example.com/…')` works, with a server of your own or without. A native app is not held
back by CORS, but the same code in a browser is, so test it there too.

## Not yet

- `new FormData(form)`, which reads a form's fields. Fill a `FormData` with `append` instead.
- `import()`. Everything is in one bundle.
