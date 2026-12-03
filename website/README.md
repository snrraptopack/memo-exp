# Auwla website

From the repository root, install the workspace and build its local packages.

```powershell
bun install
bun run build
bun run --cwd website dev
```

Open <http://127.0.0.1:3080> for the homepage and documentation.

To serve the production build locally, run both commands from `website/`:

```powershell
bun run build
bun run start
```

`bun run start --port 3080` selects a port. The start command uses the Vercel
build from the same configuration used for deployment.

The `/docs` section renders Markdown directly from `../docs-next/`. The overview
comes from `README.md`, and each guide and reference has its own URL. Edit the
Markdown there to update the content. The guide index in `docs-next/README.md`
sets the sidebar and reading order. The server applies Auwla's editor grammar
to JSX+ examples. Auwla server functions supply the sidebar and pages, and
`$routed` retains their results in the browser's route state.

`src/PageHead.auwla` sets the canonical URL and share tags for the homepage
and each guide. The preview images are 1200 × 630 screenshots of the site in
`public/social-home.png` and `public/social-docs.png`. Update `SITE_ORIGIN`
there if the public domain changes.

```powershell
bun run --cwd website check
```

## Vercel

Set the Vercel project's **Root Directory** to `website` and enable **Include
source files outside of the Root Directory**. The cloud build uses the workspace
packages and `docs-next/` from the same checkout. See the
[Vercel monorepo settings](https://vercel.com/docs/monorepos/monorepo-faq#can-i-share-source-files-between-projects-are-shared-packages-supported).

From the `auwla/` repository root, run the Vercel CLI with the project name.

```powershell
bunx vercel deploy --project auwla
```

From `auwla/website/`, use `--cwd ..` to upload from the workspace root.

```powershell
bunx vercel --cwd .. deploy --project auwla
```

Add `--prod` to deploy to the production domain. Each additional app can have
its own Vercel project and Root Directory in this workspace.

The website sets `runtime: 'vercel-bun'` in `vite.config.ts`. The build writes
`.vercel/output` with the browser assets and a Bun Function for SSR and server
functions. See the [Vercel CLI deployment guide](https://vercel.com/docs/cli/deploy).
