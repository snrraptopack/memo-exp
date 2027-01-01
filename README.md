# Auwla

**A reactive compiler for the agentic era.** You write ordinary TypeScript, and the page updates when your variables
change.

```auwla
// Counter.auwla
export function Counter() {
  let count = 0;
  const doubled = count * 2;

  return (
    <button @click={count++}>
      "{count} × 2 = {doubled}"
    </button>
  );
}
```

`count` is a normal variable. Clicking changes it, and the text updates. `doubled` is worked out from `count`, so it
follows. There are no signals or hooks to learn, and no virtual DOM: the compiler reads your code, sees which values
depend on which, and writes JavaScript that updates only the parts of the page that changed.

The same holds for data from a server, for live data that changes in every open tab, and for the same app on a phone or
in a desktop window.

> **Early preview.** Auwla is on npm, and its APIs may still change. Versions stay `0.x` until it is ready for
> production.

## Start

```bash
npx auwla-create@latest
```

It asks whether your app has a server and where it runs, then sets everything up. `bunx` and `pnpm dlx` work too.

The docs are at **[auwla.dev/docs](https://auwla.dev/docs)**, and here as [Markdown](./docs/README.md).
[How it works](./docs/how-it-works.md) is short and explains the idea everything else builds on.

## What is in it

- **State is variables:** `let`, objects, arrays, `Map`, `Set` and classes, in a component or shared between files.
- **`.auwla` files:** markup with `if` and `for` in it, and styles that belong to their component. `.tsx` works too.
- **Data:** `$fetch` and server functions give you the value, not a promise. The page waits where it reads it.
- **Pages:** `route="/posts/:id"` on any element, with layouts, checked links and a file of code for each page.
- **A server:** functions you call as if they were local, pages rendered before they arrive, live data, WebSockets,
  middleware and cookies.
- **Motion:** elements that arrive and leave, and transitions between pages.
- **Native apps (experimental):** the same files as an Android, iPhone or desktop app, with the system's own views and
  no web view.

[What Auwla doesn't do yet](./docs/limits.md) has the way around each thing that is missing.

## What it runs on

| | |
| --- | --- |
| Node | 24.11 or later |
| Bun | 1.5 or later |
| Vite | 8 |
| TypeScript | 7.1 to check `.auwla` files, 5.7 or later for `.tsx` |
| Browsers | Tested in Chrome and Edge. Firefox and Safari are not tested yet |
| Hosts | Static file hosts, Node, Bun, Vercel and Cloudflare Workers |

## Packages

| Package | What it is |
| --- | --- |
| [`auwla-create`](./packages/create-auwla) | Creates a new project |
| [`@auwla/vite`](./packages/vite) | The Vite plugin, and the `auwla` command |
| [`@auwla/compiler`](./packages/compiler) | The compiler |
| [`@auwla/jsx-plus`](./packages/jsx-plus) | The `.auwla` language |
| [`@auwla/runtime`](./packages/runtime) | What compiled code runs on |
| [`@auwla/data`](./packages/data) | `$fetch`, `$forms` and `Group` |
| [`@auwla/router`](./packages/router) | Pages, links and `$routed` |
| [`@auwla/server`](./packages/server) | Server functions, rendering and live data |
| [`@auwla/events`](./packages/events) | Event modifiers such as `.debounce` and `.outside` |
| [`@auwla/universal`](./packages/universal) | Native apps |
| [`@auwla/devtools`](./packages/devtools) | See on the page what each part reads, and what a click changed |
| [`@auwla/adapters`](./packages/adapters), [`@auwla/utils`](./packages/utils), [`@auwla/language-service`](./packages/language-service) | Hosts, optional helpers, and errors in `.tsx` as you type |
| [`auwla-vscode`](./packages/editor-vscode) | The VS Code extension |

## Contributing

Questions, bugs and ideas go in [issues](https://github.com/snrraptopack/memo-exp/issues). To work on Auwla itself, see
[CONTRIBUTING.md](./CONTRIBUTING.md). How it is built is in the [wiki](./wiki/README.md), and apps to look at are in
[examples](./examples/README.md).

## License

[MIT](./LICENSE). Apps you build with Auwla are yours.
