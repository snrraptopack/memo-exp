# Auwla website

This is a full-stack Auwla app for Cloudflare Workers. It reads the guides
from `../docs-next/` and uses the framework in `../packages/`.
The [source map and styling notes](../wiki7/README.md#organization-and-styling)
describe the feature folders, scoped Auwla styles and shared theme.

From the repository root, install the workspace and build its packages on
the first checkout. Use Node 24.11 or later and Bun 1.4.3 or later.

```sh
bun install --frozen-lockfile
bun run build
cd website-v2
bun run cf-typegen
bun run dev
```

Development runs in workerd at <http://127.0.0.1:4077/>. The command
`bun check` from this folder runs the starter's type check, including the
TypeScript content mapper for `.auwla` files.

Open `/compiler` for the Living Compiler. The dev and build commands
bundle the workspace client runtime into `.auwla/preview-runtime.js` for
the sandboxed preview. After changing the compiler or runtime, rebuild
that package and restart the site. See [the walkthrough notes](../wiki7/living-compiler.md).

## Check a production build

Run these commands in this folder.

```sh
bun check
bun run build
bun x --no-install cf deploy --prebuilt --dry-run
bun run start --port 4176
```

Run `bun run smoke` here in another terminal while the preview is running.
Set `CHROME_PATH` if Chrome or Edge lives outside the common install paths.
Set `SITE_URL` to test another local port.

## Cloudflare

`cloudflare.config.ts` names a separate Worker, `auwla-website-v2`.
The build writes its assets and Worker to `.cloudflare/output/v1/`.
`bun run deploy` builds and publishes to the signed-in Cloudflare account.
There is no custom domain configured. See [wiki7](../wiki7/README.md)
for the plugin versions, design decisions and verification notes.
