# Dusk

A private journal. Each day is a weather and a few words, and the sky over the page takes the weather you
pick. There is no server: the pages stay on the device.

From this folder:

```bash
bun run android   # on the phone connected by USB
bun run dev       # in a browser
bun run desktop   # in a desktop window
```

It starts empty. **Settings → Fill it with made-up days** gives it ten weeks to look at.

## What it shows

| In the app | How it is done |
| --- | --- |
| A light and a dark look, the phone's own or the person's choice | CSS variables on `.app` and `.app.dark` in [App.auwla](./src/App.auwla), and `<meta name="theme-color">` for the phone's bars |
| Navigation at the bottom | [TabBar.auwla](./src/components/TabBar.auwla): links, styled with `[aria-current="page"]` |
| A lock with a fingerprint, a face or the PIN | `unlock()` in [App.auwla](./src/App.auwla) |
| The moving sky | [Sky.auwla](./src/components/Sky.auwla): views, gradients and `@keyframes`, with no picture |
| Pages kept on the device | [journal.ts](./src/journal.ts), in `localStorage` |
| Dates in the person's language | `toLocaleDateString` |

The guides are in [the native docs](../../docs/native/README.md), such as
[locking an app](../../docs/native/device-apis.md#biometric--pin-unlock-auwlauniversalunlock).
