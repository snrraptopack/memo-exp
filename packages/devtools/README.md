# @auwla/devtools

Browser devtools for auwla applications, in development: hover any part of the page to see the
component that made it, select it to inspect its props and element. Recording changes and tracing
them to their cause, from a click or from the server, come next (`wiki4/plan.md`).

`auwla dev` starts the inspector automatically. With the Bun plugin, pass `hot: true` to the
development client plugin. A Vite browser entry can also import it explicitly in development:

```ts
if (import.meta.hot) {
  void import('@auwla/devtools').then(({ startDevtools }) => {
    startDevtools();
  });
}
```

A small "Devtools" button appears in a corner. Click it, or press `Alt A`, to turn them on; `Esc`
clears the selection, then turns them off. They are an Auwla application of their own, in a shadow
root, so the page's styles and updates and theirs stay apart. Both startup paths share one
inspector on the page. Component inspection uses the development records that hot replacement
creates.
