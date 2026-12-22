# The size of the window

It changes when a phone is turned, or a desktop window is dragged wider. Use `@media` where styles are
enough. Where the page itself must differ, ask in code:

```ts
const wide = window.matchMedia('(min-width: 600px)');
wide.addEventListener('change', () => {
  showSidebar = wide.matches;
});
```

- A native `matchMedia` knows `min-width`, `max-width`, `min-height`, `max-height`, `orientation` and
  `prefers-color-scheme`, joined with `and`. For any other question, `matches` is false.
- `window.innerWidth` and `window.innerHeight` are 0 until the page is first on the screen. Read them in
  an event, or use `matchMedia`, which tells you when its answer changes.
