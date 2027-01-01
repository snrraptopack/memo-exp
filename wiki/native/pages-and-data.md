# Pages, the network and saved data

## The network

```text
main thread                     background thread               network
fetch() ── network-request ──▶ serveNetwork() ──▶ desktop: Node's fetch (host-network.js)
        ◀─ network-response ──                    Android: OkHttp (PageNetwork.java)
                                                  iPhone: URLSession (PageNetwork.swift)
                                                  Lynx Explorer: lynx.fetch
```

- The host says in the page's start data that it makes the requests (`network: 'host'`). Any other host gets Lynx's own `fetch`, with
  `enableFetchAPIStandardStreaming` on. Lynx's older `useStreaming` must stay off: on Android it fails every ordinary JSON answer.
- **An answer comes in parts**: its head, then the body a piece at a time, then its end. `fetch` resolves at the head, so live data and
  streaming server functions read each piece as it comes.
- **Text travels as text**, bytes as base64. A host never splits a character between two pieces. An answer keeps its pieces as they
  came until someone reads them (`arriving.ts`): as bytes, 400 kB took a phone a second to become text, and as text 8 ms.
- Aborting a request, or canceling its body, stops it at the host.
- **Sockets** go the same way (`background-sockets.ts`). In Lynx Explorer they are Lynx's own module, which takes text only.

**The app's server.** A native page comes from its bundle, so the server is a setting, and `location` is made from it. `auwla desktop`
passes it in the start data; `auwla phone` and `auwla android` build it into the bundle (`AUWLA_SERVER`). Without one, only whole
addresses can be fetched, and a relative one fails with a message that says how to name the server.

**Pictures and sounds** with `src="/media/12"` get the server's address (`media-address.ts`), and the app's cookies: on Android through
`MediaCookies.java`, on the desktop through a small server of the host's own (`media-proxy.js`). In an app without a server, the
pictures of `public/` that the code names are in the bundle (`public-files.ts`).

**Cookies** are the host's (`Cookies.java`, `cookies.js`), as a browser keeps them. A page reads and writes them with `document.cookie`,
but for those marked `HttpOnly` ([more](native-apis.md#the-devices-state-and-cookies)).

## Routing

Auwla's router runs as in a browser, with a history in memory (`lynx/pages/router.ts`).

- **Links.** A press on `<a route-to>` that no handler prevented goes to the router (`default-actions.ts`). Another origin opens outside
  the app (`open-link.ts`). A link to the page before goes back to it.
- **The first page's data.** Compiled code waits for a `$routed` with an `await` at the top of its module, which the main thread cannot
  run. So `renderPage` waits for `first-page.ts` before it mounts the app. Without an answer it tries again when the network or the
  person comes back, and after 2 seconds, then 4, up to 30.
- **While a page loads**, `<html>` has `data-navigating` and the link has `aria-busy`. `startRouter` hands the router the native page for
  that (`RouteRuntimeOptions.page`).
- **Back** on a phone goes through `$routed` and navigation blockers, and leaves the app on the first page. The page answers with
  `leave` when it has nowhere to go.

### From page to page

- **By itself**, on a phone, the new page comes in by its `opacity` and `transform` (`page-motion.ts`). The old one goes at once. The
  motion's time runs from the first frame in which the page is drawn, as building it takes longer than the motion. A link in a `<nav>`
  moves nothing: tabs are pages beside one another.
- **With a `<Transition>`**, `document.startViewTransition` works (`view-transition.ts`). Lynx has no picture of a page to give, so the old
  page's own elements stay a little longer, in a box out of the layout. The tree has let go of them, so nothing in them listens. Each
  of the two has a box under it with the background of what is around.
- **Work that can wait waits until the page stands still** (`still.ts`): the rest of a long list, asking the server again. What comes
  from the network waits too, 600 ms at most (`arrivals.ts`), as making rows in the middle of a slide stopped it.
- Someone who turned animations off gets none (`DeviceState.reducedMotion`).
- Lists are put back where they were left, by the page's entry in the history (`scroll-memory.ts`).
- A bench that times frames does not see an empty screen. `bench/native --only film` looks at the pictures.

### Kept pages

Building a page is most of what moving around costs. `kept-pages.ts` keeps a page that another was opened from, and the pages of tabs, five
at most. The runtime has one opening for it (`packages/runtime/src/page-keeper.ts`), which a browser leaves empty.

- While a page waits, its entities only note that they were asked to render, and its effects are cleaned up (`Entity.rest`). What was
  missed runs once on its return. Its `<head>` is set aside, and its data's connections stay open.
- **Nothing may be written to the Lynx elements of a page as it is set aside.** With pages that came back, that had Lynxtron go round in
  a flush for ever.
- **Its styles.** Lynx does not look again at an element that comes back into its tree, so a page returned in the old theme.
  `surroundings.ts` notes what was around each page as it left, and compares before the next swap. Where that differs, the page loses its
  classes, has a flush without them, and gets them back. Giving it the same classes, or others beside them, does not do.
- **The first press after a swipe back** was dropped, as Lynx does not forget a drag that Android canceled. `CanceledDrags.java` clears
  that note, from Lynx's own package.

## Saved values

`localStorage` is there, though a question to the host is only answered later. The host reads the app's file before it loads the page
and passes the values in the start data. Reads come from that copy in memory. A write changes the copy and sends a message, and the
host writes the whole file, first beside the old one and then over it. So it suits settings and small lists. A change made just before
the window closes can be lost.

### The data shown last

A page that is opened again shows what it showed last and asks the server behind it, also after the app was closed and without a
network (`saved-data.ts`). It is Auwla's own transfer of data from a server's page to the browser, used from the page to itself.

- Kept are answers to server functions and `$fetch` that read, without headers of their own, up to 200,000 characters each and 800,000
  together. Those not used the longest go first. They are kept as the text they came as.
- One that is on the screen is not offered to a second reader.
- **Signing in or out drops everything.** The page tells it by a cookie: a new one in the answer to a request that writes, or one
  removed by any answer.
- An answer that the server refuses (4xx) is not kept.
- **Data that an earlier build saved is on trial**: when an update or the mount fails while a request shows one, all of them are dropped
  and the page asks the server (`SavedData.failed`). Data of another server, or of another `keepData: { version }`, is not used.
- `keepData: false` in `native.config.ts` leaves all of it out.

## The title and the menus

The app's `<head>` sets the window's title, and its `<menu>` and `<menuitem>` are the window's menu bar
([guide](../../docs/native/desktop.md#the-title-and-the-menus)). Lynx has no head, so the page gives the runtime a target
(`lynx/pages/head.ts`, [head](../compiler/head.md)) that sends both to the host. A click on an item comes back with its id, and the page
fires `select` on it inside the app's runtime.
