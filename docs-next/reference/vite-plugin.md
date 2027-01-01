# Vite plugin reference

`@auwla/vite` connects the Auwla compiler to Vite 8.

```ts
import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  plugins: [
    auwla({ clientEntry: 'src/main.ts' }),
  ],
});
```

The plugin is also exported by name: `import { auwla } from '@auwla/vite'`.

## Options

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `clientEntry` | `string` | | Required. The module that starts the app in the browser: a `.ts` file that calls `mount`, or an `.auwla` file that ends with `mount` |
| `serverEntry` | `string` | | The server's entry, such as `server.ts`. Leave it out for an app without a server |
| `server` | `string` | | The server-only folder, such as `server`. `#server/*` imports resolve into it, and server functions live in its `functions` folder |
| `runtime` | `'bun' \| 'node' \| 'cloudflare' \| 'vercel-bun' \| 'vercel-node'` | `'bun'` | Where the built server runs and which build `auwla start` serves |
| `languages` | `SourceLanguage[]` | | Extra source languages besides `.auwla`, which is built in |
| `runtimePath` | `string` | `'@auwla/runtime'` | Where compiled code imports the runtime from |
| `budget` | `{ initial?, route?, routes? }` | | The most JavaScript, gzipped, the first page or a route may load. A build that loads more fails. See [Build report](#build-report) |
| `universal` | `boolean` | `false` | Enables the native build (`@auwla/universal`), writing `dist/native/app.bundle` alongside your web build. See [Native apps](../native/README.md) |

Apps with a server should also set Vite's `appType: 'custom'`.

Vite's own `base` option sets the path the app is served below. Routes and links
take it into account. See [Routing](../routing.md#serving-from-a-sub-folder).

## `cloudflare()`

```ts
import { cloudflare } from '@auwla/vite/cloudflare';
```

Add it after the main plugin when `runtime` is `'cloudflare'`. It runs development
in Cloudflare's local runtime and writes a deployable Worker. Requires
`@cloudflare/vite-plugin` and a Wrangler config. See
[Deploying](../deploying.md#cloudflare-workers).

## Build report

Every build prints how much JavaScript the first page and each route load, gzipped,
and what those bytes are made of:

```
auwla: build report (JavaScript gzipped)
  first page  42.1 kB in 2 scripts, CSS 1.2 kB
  /           42.1 kB (nothing more)
  /reports    61.8 kB (+19.7 kB)
  first page by package: @auwla/runtime 38%, @auwla/router 26%, app 21%, @auwla/data 15%
  app code: 31.4 kB minified from 12.0 kB written (2.6×); largest:
    ./src/Reports.tsx 9.8 kB from 3.1 kB (3.2×)
```

A route's line counts what it loads beyond the first page: components shown only by
routes load with their route. The whole report, every module included, is in
`.auwla/build-report.json`.

A budget keeps it from growing unnoticed:

```ts
auwla({
  clientEntry: 'src/main.ts',
  budget: {
    initial: '50 kB',              // what the first page loads
    route: '70 kB',                // what any route loads, the first page included
    routes: { '/reports': '90 kB' }, // one route's own limit
  },
})
```

Sizes are bytes, or a number with `B`, `kB`, `KiB`, `MB` or `MiB`. A build over its
budget fails with [AW-P007](./errors.md#aw-p007).

## Generated files

While you develop and build, the plugin writes type files into `.auwla/`:

| File | Contents |
| --- | --- |
| `routes.d.ts` | Your app's routes, for checking `route-to` and `navigate` |
| `functions/*.d.ts` | Per-module types for `#server-functions/<path>` |
| `server-functions.d.ts` | Optional flat-barrel types for `#server-functions` (when function names are unique across modules) |
| `server-config.d.ts` | The types of `state`, `platform` and `services` |
| `build-report.json` | What the last build ships ([Build report](#build-report)) |
| `start.json` | The runtime and server entry that `auwla start` reads after a successful server build |

Include `.auwla/**/*.d.ts` in `tsconfig.json`, and add `.auwla` to
`.gitignore`.
