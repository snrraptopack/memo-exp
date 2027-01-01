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

`bun run start --port 3080` selects a port.

The `/docs` section renders Markdown directly from `../docs-next/`. The overview
comes from `README.md`, and each guide and reference has its own URL. Edit the
Markdown there to update the content. The guide index in `docs-next/README.md`
sets the sidebar and reading order. The server applies Auwla's editor grammar
to JSX+ examples. Auwla server functions supply the sidebar and pages, and
`$routed` retains their results in the browser's route state.

## The homepage

- `src/story/stops.ts` has the words of the timeline, `scripts/home-samples.ts` its code.
- `src/film/` plays the two films from `film-data.json`. The film itself, with its
  chapters, typed code and camera, is `film/build.ts`. Change it there, then run it
  from `website/`:

  ```powershell
  bun film/build.ts
  ```

- What the film's browsers show was recorded from the real app in `film/steps/`. After
  a change to those files, record it again in a new app, and build:

  ```powershell
  bun film/record.ts <folder of a new app>
  ```

## Addresses and previews

`src/PageHead.auwla` sets the canonical URL and share tags for the homepage
and each guide. The preview images are 1200 × 630 screenshots of the site in
`public/social-home.png` and `public/social-docs.png`. The build writes
`sitemap.xml` with every page. If the public domain changes, update
`SITE_ORIGIN` in `src/site.ts`, `public/robots.txt` and `vercel.json`.

```powershell
bun run --cwd website check
```

## Deploy

The website is a Cloudflare Worker on `auwla.dev` (`wrangler.jsonc`):

```powershell
bun run --cwd website deploy
```

## The old address

The website used to be at `auwla.vercel.app`. That Vercel project (`auwla`) has
one task left: to send visitors and search engines on to the same page at
`auwla.dev`. `vercel.json` says so, and builds nothing. It needs one deployment,
from the repository root:

```powershell
bunx vercel deploy --prod --project auwla
```

Keep the project. Without it the old links in search results lead nowhere.
