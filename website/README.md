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

## The docs

The `/docs` pages are the Markdown files in `../docs-next/`. Edit them there.
`scripts/prebuild-docs.ts` turns them into HTML when the website is built, with the
code colored by Auwla's own editor grammar. Server functions supply the sidebar and
the pages, and `$routed` keeps them in the browser's route state.

- The lists under "Docs" in `docs-next/README.md` are the sidebar and the reading
  order. The text of a link there is the page's name in the sidebar.
- The docs have four parts, the links in the bar at the top: Learn, Server, Devices
  and Reference. `src/docs/parts.ts` says which part a page belongs to. All pages of
  one list must be in the same part.
- The build stops with a message when a page is in no list, a list mixes parts, or a
  link to another `.md` file leads to no page.
- The pages have one color, `--light` in `src/theme.auwla`. Only the homepage changes it.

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
