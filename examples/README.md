# Examples

Apps written with Auwla, to read and to try. Install and build the workspace once, from the repository root:

```bash
bun install
bun run build
```

## Web apps

| App | What it shows | Run it |
| --- | --- | --- |
| [`hacker-news`](hacker-news) | a reader for Hacker News: routes, loading, errors, a list that grows as you scroll | `bun run example:dev`, then `/hacker-news/` |
| [`todo`](todo) | the smallest useful app | `bun run example:dev`, then `/todo/` |
| [`common-ground`](common-ground/README.md) | a studio of several pages in `.auwla`, with scoped styles | `bun run example:common-ground` |
| [`fullstack`](fullstack/README.md) | one server with API routes, server functions and rendered pages | `bun run example:fullstack` |
| [`server-pages`](server-pages/README.md) | parts of a page that only the server renders | `bun run example:server-pages` |
| [`conduit`](conduit) | a blog with accounts, comments and tags | `bun run example:conduit` |
| [`fieldnotes`](fieldnotes/README.md) | a journal that uses most of what the server has | `bun run example:fieldnotes` |
| [`octopulse`](octopulse) | a dashboard with a package and scripts of its own | `bun run --cwd examples/octopulse dev` |
| [`stress-lab`](stress-lab) | programs that try to break Auwla, with their tests | `bun test examples/stress-lab` |

## Apps for the browser, the desktop and phones

These are written with HTML tags, and the same files run as native apps
([the guide](../docs/native/README.md)). In the folder of one, `node ../../packages/vite/dist/cli.js desktop`
opens it in a window, `android` puts it on a phone, and `dev` serves it to a browser.

| App | What it is | Its server |
| --- | --- | --- |
| [`_dabi`](_dabi) | cards to swipe, a list to put in order, a board to drag things on | none |
| [`_kasa`](_kasa/README.md) | chats, groups, stories and games | its own, on Cloudflare |
| [`_plaza`](_plaza/README.md) | a canvas that people draw on together | its own, on Cloudflare |
| [`_device`](_device/README.md) | a row for each thing a page can ask a phone for | none |
| [`_ride`](_ride/README.md) | an app for an e-bike, with a knob to slide and a map | none |
| [`banter`](banter/README.md) | a small live chat | its own, on Cloudflare |
| [`dusk`](dusk/README.md) | a private journal that locks | none |
| [`parts`](parts/README.md) | the parts of a phone app, each in a file of its own | none |
| [`pocket`](pocket/README.md) | every phone feature, each behind a button | none |
