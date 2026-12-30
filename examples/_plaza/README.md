# Pixel Plaza as a native app

A copy of the web app Pixel Plaza, to try it on the desktop and on a phone.

```bash
npx auwla desktop            # a window on this PC
npx auwla android --watch    # the phone, and again on each save
npx auwla android --release
```

It talks to https://pixel-plaza.snrraptopack.workers.dev (`server` in `native.config.ts`), so what is painted in it is painted there.

Nothing in `src`, `server` and `shared` differs from the original. The files that are not Pixel Plaza's own:

- `package.json`, `vite.config.ts`, `wrangler.jsonc` (in place of `cloudflare.config.ts`) and `native.config.ts`, to build it here
- `public/icon-512.png`, the app's icon
