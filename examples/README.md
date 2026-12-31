# Memoized News

This is the real Vite application used to exercise auwla outside
compiler test fixtures.

```bash
bun run example:dev
bun run example:build
bun run example:preview
```

Restart the Vite dev process after changing compiler or Vite-plugin source.
Vite keeps build plugins in memory, so HMR can update authored TSX while an
already-running process still uses the previous compiler implementation.

`vite.config.ts` compiles the selected example's connected module graph.
Every example directory carries its own `index.html` + `main.ts` and serves
at its own URL (e.g. `/hacker-news/`); the root `/` is a link list. Pick the
graph for tooling with `AUWLA_EXAMPLE=<file>` (default `workspace/main.ts`).
The Hacker News client is backed by the live Algolia Hacker News API.

The [Common Ground](common-ground/README.md) example is a complete collaboration
studio written in `.auwla`, with a distinctive blue/yellow UI inspired by Talent
Connect Ghana. It showcases real routes (a URL per page, lazy page chunks),
component-scoped styles with class conditions and responsive values, slots, module
and component state, derived crew metrics and local browser storage. It routes from
`/`, so it runs on its own server: `bun run example:common-ground`.

It demonstrates:

- compiler-owned `route` and `route-to` JSX directives;
- compiler-owned `if`, `else-if`, and `else` branches for loading, error, and
  success states without JSX ternaries;
- nested route regions, parameterized story routes, and a `/*` catch-all;
- real `@auwla/data` loading, retry, error, and cleanup behavior;
- keyed story pages that are appended as scrolling approaches the document end;
- retained page results and per-page skeleton states;
- responsive, deliberately familiar Hacker News presentation.

The experimental `tsrx-todo` application exercises direct TSRX AST lowering
through the normal shared Vite adapter. Run it with `bun run example:tsrx` and
visit `/tsrx-todo/`.

The `suspension-lab` application mixes linked `.tsx` and `.tsrx` route modules
in one graph. It uses staggered in-app Fetch-compatible endpoints to contrast
site-local colorless fallback, atomic component suspension, source failure,
and targeted retry.

The Kanban, class-todo, CMS, incident, cart, dashboard, music, todo, and wizard
applications remain available as additional authored graphs under their
respective folders.

## Web apps that are native apps too

These apps are written with HTML tags for the browser, and run on the desktop and on Android from the same files
([the guide](../verse/README.md)). In the folder of one, `node ../../packages/vite/dist/cli.js desktop` opens it in a
window, `android` puts it on a phone, and `dev` serves it to a browser.

| App | What it is | Its server |
| --- | --- | --- |
| [`_dabi`](_dabi) | cards to swipe, a list to put in order, a board to drag things on | none |
| [`_kasa`](_kasa/README.md) | chats, groups, stories and games | its own, on Cloudflare |
| [`_plaza`](_plaza/README.md) | a canvas that people draw on together | its own, on Cloudflare |
| [`_device`](_device/README.md) | a row for each thing a page can ask a phone for, to try them on one | none |
| [`_ride`](_ride/README.md) | an app for an e-bike, with a knob to slide, a map and a drawing that moves | none |
