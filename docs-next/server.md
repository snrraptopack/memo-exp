# Server

An Auwla app can have its own server. It renders pages before they reach the
browser, and it runs **server functions**: functions you write on the server and
call from your components as if they were local.

Start with the project layout and server entry below. The other guides cover
the parts you can add to that setup.

- [Server functions](./server-functions.md) for reads, writes, and form submissions.
- [Services](./server-services.md) for shared resources such as database clients.
- [Server rendering](./server-rendering.md) for the initial document and route data.
- [Server-rendered components](./server-components.md) for markup returned by a function.
- [Middleware](./server-middleware.md) and [cookies and sign-in](./server-auth.md) for request state and access checks.
- [Live data](./server-live.md) for server reads that update the UI as data changes.
- [Streaming and WebSockets](./server-streaming.md) for operation progress and two-way messages.
- [External backends and APIs](./server-integrations.md) for HTTP endpoints, providers, and hosting Auwla inside another server.
- [Server tracing](./server-tracing.md) for timings and request IDs.

```bash
npm install @auwla/server
```

## Project layout

```
my-app/
├── index.html
├── vite.config.ts
├── tsconfig.json
├── server.ts             the server's entry
├── server/               code that only runs on the server
│   ├── define.ts
│   ├── services/         shared resources, like a database
│   │   └── database.ts
│   └── functions/        server functions, one file per group
│       └── notes.ts
└── src/
    ├── main.ts
    └── App.auwla
```

Tell the Vite plugin about the server entry and the server folder:

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  appType: 'custom',
  plugins: [
    auwla({
      clientEntry: 'src/main.ts',
      serverEntry: 'server.ts',
      server: 'server',
      runtime: 'bun',
    }),
  ],
});
```

`runtime` is where the built server runs: `'bun'`, `'node'` or `'cloudflare'`. See
[Deploying](./deploying.md).

Nothing in the `server` folder is ever sent to the browser. If browser code imports
from it by mistake, the build stops and tells you.

Add `<!--ssr-outlet-->` inside your root element, so the server knows where to put
the rendered page:

```html
<div id="root"><!--ssr-outlet--></div>
```

In `tsconfig.json`, add two paths so TypeScript can find server code and the
generated server function types:

```json
{
  "compilerOptions": {
    "paths": {
      "#server-functions/*": ["./.auwla/functions/*.d.ts", "./.auwla/functions/*/index.d.ts"],
      "#server/*": ["./server/*"]
    }
  },
  "include": ["src", "server", "server.ts", ".auwla/**/*.d.ts"]
}
```

## The server entry

```ts
// server/define.ts
import { createDefine } from '@auwla/server';

type RequestState = {
  userName: string;
};

export const define = createDefine<RequestState>();
```

```ts
// server.ts
import { serve } from '@auwla/server';
import { define } from '#server/define';
import { App } from './src/App.auwla';

const app = serve({
  define,
  state: () => ({ userName: 'Guest' }),
});

app.ssr(App);

export default app;
```

- `createDefine<RequestState>()` sets the type of the per-request `state` object.
  You use the returned `define` to declare server functions, middleware and
  services.
- `serve` creates the app. `state` builds a fresh state object for each request.
- `app.ssr(App)` registers `App` as the default root for [server-rendered pages](./server-rendering.md).
- `#server/define` is how you import from the `server` folder. The next section says where
  you can.

## Importing server code

`#server/` stands for your `server` folder. Anything a file there exports can be imported
by its path: `#server/database` is `server/database.ts`. It works from any folder, so there
is no `../../server` to count.

Other server files import from it freely: `server.ts`, server functions, services,
middleware. A component can too, in one place: inside `$routed`.

```auwla
// src/pages/Orders.auwla
import { listOrders } from '#server/orders';

export function Orders() {
  const orders = $routed(async () => {
    return await listOrders();
  });

  return <p>"{orders.length} orders"</p>;
}
```

A `$routed` that uses something from `#server` runs on the server. The compiler takes it
out of the browser's file, together with the import, and the browser asks the server for
the result. See [Loading route data on the server](./server-rendering.md#loading-route-data-on-the-server).

Anywhere else in browser code, the import stops the build:

| Where a component uses it | |
| --- | --- |
| Inside `$routed` | Works. It runs on the server |
| `import type { Order } from '#server/orders'` | Works. Types are gone after compiling |
| At the top of the file, outside any function | Stops the build |
| In the component's body or its markup | Stops the build |
| In a click handler or `$effect` | Stops the build |
| Inside `$routed`, and somewhere else too | Stops the build |
| Imported, and never used | Stops the build |
| In a helper file in `src` that a component imports | Stops the build |
| With a path, `../../server/orders`, or `import('…')` | Stops the build |

While developing, the same mistake covers the page with an error that names the file and
the line.

To run server code from a click or a form, call a
[server function](./server-functions.md). It gives the browser a request to make instead
of the code.

The import is safe, but what `$routed` returns is still sent to the browser. Return only
what the page shows.
