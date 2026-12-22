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

## See also

- [Data before a page shows](./data-and-server.md#data-before-a-page-shows), for `$routed`.
- [Motion](./motion.md#from-page-to-page), for how pages move.
- [Links out of the app](../features/links-out.md).
