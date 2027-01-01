# Examples

Apps for the browser, the desktop and phones. They are written with HTML tags, and the same files run everywhere
([the guide](../docs/native/README.md)).

Install and build the workspace once, from the repository root:

```bash
bun install
bun run build
```

Then, in the folder of an app:

```bash
node ../../packages/vite/dist/cli.js dev       # in the browser
node ../../packages/vite/dist/cli.js desktop   # in a window
node ../../packages/vite/dist/cli.js android   # on a phone
```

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
