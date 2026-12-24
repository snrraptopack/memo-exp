# Pages and links

Routes and links are Auwla's own, written as in [any Auwla app](../../docs-next/routing.md):

```auwla
<a class="room" route-to={{ path: '/r/:code', params: { code: room.code } }}>
  <Text>room.name</Text>
</a>
```

A native app has no address bar, but it has addresses: `navigate()`, `params` and the current page work the
same. It opens at `/`.

## Going back

- **The phone's back button** goes to the page before, and leaves the app from the first one.
- **On the desktop** there is no such button, so put a link on the page.
- A link to the page the person just came from, such as a "‹" at the top, goes back to it instead of
  opening it again.
- A list is where the person left it.

## The current page's link

It has `aria-current="page"`, so you can style it:

```css
.tab[aria-current="page"] { font-weight: 700; }
```

## While a page loads

The page shown stays until the next one has its data (`$routed`). Style the wait, so that a press is seen at once:

```css
/* Every link to the page that is loading. */
.tab[aria-busy="true"] { opacity: 0.6; }

/* The whole page. The delay keeps a quick change from flashing. */
#main { transition: opacity 0.2s; }
html[data-navigating] #main { opacity: 0.7; transition-delay: 150ms; }
```

The router sets both, as [in a browser](../../docs-next/routing.md). `route.pending` says the same in a component.

## Pages stay ready to go back to

You write nothing for this. When a link opens a page, the page it was opened from stays behind it. Going back shows it at once, as it
was: the same place in its list, the same text in its form. The pages of your tabs (links in a `<nav>`) stay ready too.

- **At most five pages wait.** After that, the one left the longest ago ends, and is built again if someone goes back to it.
- **A page left by going back ends.** So does its state. A link always opens a new page.
- **An `$effect` stops while its page is behind another**, and runs again when the page returns. Its cleanup runs as the page is left, so a
  timer or a camera does not go on unseen. Put what must happen only once in the page's own code, not in an `$effect`.
- `$cleanup` runs once, when the page ends for good.
- Signing in or out ends every page that waits.
- `keepData: false` in [`native.config.ts`](../reference/settings.md) turns this off too.

In a browser nothing changes: a page ends as it is left.

## See also

- [Data before a page shows](./data-and-server.md#data-before-a-page-shows), for `$routed`.
- [Motion](./motion.md#from-page-to-page), for how pages move.
- [Links out of the app](../features/links-out.md).
