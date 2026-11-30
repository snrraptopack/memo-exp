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
| `runtime` | `'bun' \| 'node' \| 'cloudflare'` | `'bun'` | Where the built server runs, and what `auwla dev` runs on |
| `languages` | `SourceLanguage[]` | | Extra source languages besides `.auwla`, which is built in |
| `runtimePath` | `string` | `'@auwla/runtime'` | Where compiled code imports the runtime from |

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

## Generated files

While you develop and build, the plugin writes type files into `.auwla/`:

| File | Contents |
| --- | --- |
| `routes.d.ts` | Your app's routes, for checking `route-to` and `navigate` |
| `server-functions.d.ts` | The types of `#server-functions` |
| `server-config.d.ts` | The types of `state`, `platform` and `services` |

Include `.auwla/**/*.d.ts` in `tsconfig.json`, and add `.auwla` to
`.gitignore`.
