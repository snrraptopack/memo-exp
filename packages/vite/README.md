# @auwla/vite

The Vite plugin for [Auwla](https://auwla.dev), and the `auwla` command. It needs Vite 8.

To start a new app, run `npx auwla-create@latest`. To add Auwla to a Vite project:

```bash
npm install @auwla/runtime
npm install --save-dev @auwla/vite vite
```

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  plugins: [auwla({ clientEntry: 'src/main.ts' })],
});
```

An app with a server names its entry, its folder and where it runs:

```ts
auwla({
  clientEntry: 'src/main.ts',
  serverEntry: 'server.ts',
  server: 'server',
  runtime: 'node', // or 'bun', 'cloudflare', 'vercel-node', 'vercel-bun'
});
```

## The command

| | |
| --- | --- |
| `auwla dev` | The development server. An edit shows at once, and the other components keep their state |
| `auwla build` | The app in `dist/`, with a report of what each page loads |
| `auwla start` | Runs the build |
| `auwla package` | Packs a library of components |
| `auwla android`, `auwla desktop`, `auwla ios` | The same app on a device, with `@auwla/universal` |

- [Getting started](https://auwla.dev/docs/getting-started)
- [Plugin options](https://auwla.dev/docs/reference/vite-plugin)
- [Commands](https://auwla.dev/docs/reference/cli)
- [Deploying](https://auwla.dev/docs/deploying)
