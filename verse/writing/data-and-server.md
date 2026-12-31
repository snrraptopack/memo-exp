# Data and your server

Server functions, queries and live data work as in any Auwla app, and so does `fetch`. The Auwla
docs have how to write them: [data](../../docs-next/data.md) and [server functions](../../docs-next/server-functions.md).

## Which server the app talks to

A browser asks the server its page came from. A native app came from no server, so it has to be told:

| You run | The app talks to |
| --- | --- |
| `auwla desktop`, `auwla phone`, `auwla android` | the server on your PC |
| `auwla android --release` | `server` in [`native.config.ts`](../reference/settings.md) |
| `auwla desktop` or `auwla android` with `--server <url>` | that address |

So you can put your real server in `native.config.ts` early on. It is not touched while you develop.

To develop on a server on the internet too, name one for each:

```ts
server: {
  development: 'https://yourapp.com', // `auwla desktop`, `phone` and `android`
  release: 'https://yourapp.com',     // `auwla android --release`
},
```

Leave out `development`, and the server on your PC is used again. The command says which server the app
talks to. **If it is your real one, what you do in the app is real too:** messages go to real people. Your changes
to server functions show only once you deploy them.

## Data before a page shows

`$routed` works as on the web, also when it runs on your server or redirects to a sign-in page. While a
page's data loads, the page before it stays on the screen.

**Take care with the page your app opens at.** There is no page before it, so people see an empty screen
until the data arrives, and with no network they see it until they are back online. Load that page's data
with a server function inside a `Group` instead, which shows a loading sign and an error with a way to
try again. Keep `$routed` there for what must be decided first, such as whether someone is signed in.

## Pages open with what they showed last

You write nothing for this. A page that someone opens again shows its last data at once, and gets the new
data from your server behind it. The app does the same as it starts, so it opens without a network too.

- It works for server functions that read, live or not, and for `$fetch`. Requests with headers of their own, such
  as a token, are left out.
- The first time a page is opened there is nothing to show yet, so keep your loading signs.
- For a moment people may see data that has changed since. Where that must not happen, such as a bank balance, set
  `keepData: false` in [`native.config.ts`](../reference/settings.md).
- When someone signs in or out, all of it is thrown away. The app notices this by your server setting or removing a
  cookie. **If you sign people in without a cookie, set `keepData: false`.**
- An update of your app keeps the data. If your pages need it in another shape than before, set
  `keepData: { version: 2 }`, and a higher number at the next such change: the new app then starts with none. When you
  forget, and a page fails over an old answer, the old data is thrown away and your server is asked again.

In a browser nothing changes.

## Live data

It arrives over a `WebSocket`, and reconnects by itself when the network comes back or
the person returns to the app. You never write code to connect again.

**Don't call `$track` on a connection in the effect that opens it.** The effect then depends on the connection's
status. The connection opens, the effect runs again, closes it and opens another, without end. This is the same on
the web. Ask for the status where you use it:

```ts
$effect(() => {
  const room = joinPresence();

  const timer = setInterval(() => {
    // Here it is asked in the timer, which is no part of the effect.
    if ($track(room).status === 'open') {
      void room.send('ping');
    }
  }, 30_000);

  return () => {
    clearInterval(timer);
    room.close();
  };
});
```

## Calling someone else's server

`fetch('https://api.example.com/…')` works, with a server of your own or without. A native app is not held
back by CORS, but the same code in a browser is, so test it there too.
