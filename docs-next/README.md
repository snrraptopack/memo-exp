# Auwla

Auwla is a UI framework where you write plain TypeScript, and the page updates
when your variables change.

Components are written in `.auwla` files:

```tsx
export function Counter() {
  let count = 0;
  const doubled = count * 2;

  function increment() {
    count++;
  }

  return (
    <button onClick=increment>
      "{count} × 2 = {doubled}"
    </button>
  );
}
```

`count` is a normal variable. Clicking the button changes it, and the text updates.
`doubled` is computed from `count`, so it updates too. You don't wrap anything in
`useState` or a signal.

Auwla is a compiler. It reads your code at build time, sees which values depend on
which, and outputs JavaScript that updates only the parts of the page that changed.
Components run once. There is no virtual DOM.

Data works the same way. `$fetch('/api/user')` gives you the user, not a promise,
and the parts of the page that use it wait until it arrives.

Start a project with:

```bash
npm create auwla@latest
```

It asks whether your app has a server and where it runs, and sets everything up. See
[Getting started](./getting-started.md).

## Docs

Start with [How it works](./how-it-works.md). It's short and explains the ideas
the rest of the docs build on. Then read [Best practices](./best-practices.md).

**Guides**

- [Getting started](./getting-started.md)
- [Writing `.auwla` files](./auwla-files.md)
- [Styling](./styling.md)
- [Images, fonts and site files](./assets.md)
- [State and derived values](./state-and-derived.md)
- [Components](./components.md)
- [Conditionals and lists](./conditionals-and-lists.md)
- [Events](./events.md)
- [Effects](./effects.md)
- [Refs](./refs.md)
- [Data](./data.md)
- [Routing](./routing.md)
- [Server](./server.md)
- [Dates, numbers and languages](./dates-and-languages.md)
- [Deploying](./deploying.md)
- [Security](./security.md)
- [What Auwla doesn't do yet](./limits.md)
- [Publishing packages](./packages.md)
- [Coming from Next.js](./coming-from-nextjs.md)

**Reference**

- [Runtime](./reference/runtime.md)
- [Data](./reference/data.md)
- [Router](./reference/router.md)
- [Server](./reference/server.md)
- [Utils](./reference/utils.md)
- [JSX attributes](./reference/jsx.md)
- [CLI](./reference/cli.md)
- [Vite plugin](./reference/vite-plugin.md)
- [Compiler API](./reference/compiler-api.md)
- [Errors](./reference/errors.md)
