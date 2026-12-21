# Banter

A small chat app: rooms you join with a code, live on every screen. It is one Auwla app that runs in
a browser, in a desktop window and on an Android phone, with its server on Cloudflare.

- Pick a face and a name. There is no account.
- Make a room and share its code, such as `amber-otter-4821`, or its link.
- Messages, reactions and "is writing…" show on every screen at once.

Anyone with a room's code can read it and write in it, so treat a code like a link you share.

## Run it on your PC

From the repository's root, once, and again after changing a package:

```powershell
bun install
bun run --cwd packages/universal build
bun run --cwd packages/vite build
```

Then, in `examples/banter`:

```powershell
bun run dev          # in the browser
bun run desktop      # in a desktop window
bun run android      # on the phone connected by USB, with the server on your PC
```

## Put the server on Cloudflare

You need a Cloudflare account; its free plan is enough.

```powershell
bunx wrangler login
bun run deploy
```

It ends with the address of your app, such as `https://banter.your-name.workers.dev`. Open it: that is
the web version, ready to share.

If the name `banter` is taken in your account, change `name` in `wrangler.jsonc`.

## Build the Android app for it

1. Put that address in `native.config.ts`:

   ```ts
   server: 'https://banter.your-name.workers.dev',
   ```

2. Build it:

   ```powershell
   bun run release
   ```

The first time, it offers to make the key the app is signed with: answer `y`, and keep a copy of the
two files it names.

`dist/banter-release.apk` is the app. Send it to a phone and open it there, or install it over USB:

```powershell
adb install dist\banter-release.apk
```

A phone that has the development version refuses it, as that one is signed differently. Uninstall it
first.

## How it is made

| Where | What |
| --- | --- |
| `src/pages/`, `src/components/` | The screens, written once with the universal components. |
| `src/device.ts` | What the device remembers with `storage`: who you are, your rooms, what you have read. |
| `server/functions/rooms.ts` | The server functions the screens call. `live` and `updates` keep every screen current. |
| `server/functions/typing.ts` | Who is writing, over a WebSocket. It is never stored. |
| `server/storage/Room.ts` | One Durable Object for each room, with a database of its own. |
| `native.config.ts` | The native app's name, icon, colors and server. |

A device proves who it is with a secret it gets on its first start. Others see only an id made from
it, so nobody can write as someone else (`server/helpers/identity.ts`).
