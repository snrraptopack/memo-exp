# Auwla

A UI framework where you write plain TypeScript, and the page updates when your
variables change. Auwla is a compiler: it reads your components at build time, works
out which values depend on which, and outputs JavaScript that updates only the parts
of the page that changed. There is no virtual DOM, and no signals or hooks to write.

```tsx
// Counter.auwla
export function Counter() {
  let count = 0;
  const doubled = count * 2;

  return (
    <button onClick=(() => count++)>
      "{count} × 2 = {doubled}"
    </button>
  );
}
```

`count` is a normal variable. Clicking changes it, and the text updates. `doubled` is
worked out from `count`, so it follows. The component runs once.

> **Status: early preview.** The framework packages are on npm, and their APIs may still change.
> Versions stay `0.x` until it is ready for production.

## Start a project

```bash
npx auwla-create@latest
```

It asks whether your app has a server and where it runs (Node, Bun or Cloudflare
Workers), then sets everything up. Use `bunx auwla-create@latest` with Bun or
`pnpm dlx auwla-create@latest` with pnpm.

```bash
cd my-app
npm run dev
```

## What it does

- **State is variables.** `let`, objects, arrays, `Map`, `Set` and classes, in a
  component or at the top of a module. Edits are seen across files.
- **`.auwla` files**: markup with `if` and `for` blocks, text in quotes, and scoped
  styles with responsive values. `.tsx` works too.
- **Data**: `$fetch` and server function calls give you the value, not a promise; the
  page waits where it reads it. `$forms` for forms, `Group` for loading and errors.
- **Routing in the markup**: `route="/posts/:id"` on any element, `route-to` on links,
  nested layouts, `$routed` to load a page's data before it shows, type-checked links,
  and pages split into their own files.
- **A server**: server functions you call like local functions, server rendering that
  the browser takes over, live reads that update every open tab when data changes,
  WebSockets, middleware, cookies, and components rendered on the server only.
- **Safe defaults**: changes from other websites are refused, cookies are `HttpOnly`,
  `Secure` and `SameSite=Lax`, a user's pages stay out of shared caches, bodies are
  limited, and a live read ends when its session does.
- **Hot updates** that keep the state of every component you didn't edit.

## What it doesn't do yet

Each has a way around it, in [What Auwla doesn't do yet](./docs-next/limits.md):

- An app that runs as several server processes needs a [bus](./docs-next/server-instances.md)
  (Postgres or Redis) for live data. Redis is not tested against a real server yet.
- `.auwla` files are checked by TypeScript 7.1 in VS Code and on the command
  line. `.tsx` works in any editor.
- No exit animations, portals, static HTML output at build time, or offline support.
- React, Vue and Svelte components don't run in it. Plain browser libraries do.

## Support

| | |
| --- | --- |
| Node | 24.11 or later |
| Bun | 1.5 or later |
| Vite | 8 |
| TypeScript | 7.1 to check `.auwla` files. Any recent version for `.tsx` |
| Browsers | Chrome and Edge are tested. Firefox and Safari are not tested yet |
| Hosts | Static file hosts, Node and Bun servers, Vercel, Cloudflare Workers (live data tested in its local runtime, not yet deployed) |

## Packages

| Package | What it is |
| --- | --- |
| `auwla-create` | `npx auwla-create@latest` creates a new project |
| `@auwla/vite` | The Vite plugin, and the `auwla` command |
| `@auwla/compiler` | The compiler the plugin and the command use |
| `@auwla/jsx-plus` | The `.auwla` language |
| `@auwla/runtime` | What the compiled code runs on in the browser and the server |
| `@auwla/data` | `$fetch`, `$forms`, `Group` and live reads |
| `@auwla/router` | Routes, links, navigation and `$routed` |
| `@auwla/server` | `serve()`, server functions, rendering and live data |
| `@auwla/adapters` | Node and web-standard hosts for the server |
| `@auwla/utils` | Optional helpers |
| `auwla-vscode` | The VS Code extension for `.auwla` files |

## Docs

The docs are at [auwla.dev/docs](https://auwla.dev/docs), and here as
[Markdown](./docs-next/README.md). Go on with [How it works](./docs-next/how-it-works.md),
which is short and explains the ideas the rest builds on.

## Contributing

Questions go in [Discussions](https://github.com/amiheretheophilus/auwla/discussions),
bugs in [issues](https://github.com/amiheretheophilus/auwla/issues). To work on Auwla
itself, see [CONTRIBUTING.md](./CONTRIBUTING.md).
