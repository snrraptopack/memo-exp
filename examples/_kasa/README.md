# Kasa as an Android app

A copy of the web app Kasa, to try it on a phone and on the desktop.

```bash
bun run android
```

It talks to https://kasa.snrraptopack.workers.dev. The files that are not Kasa's own:

- `package.json`, `vite.config.ts`, `wrangler.jsonc` and `native.config.ts`, to build it here
- `src/main.ts`, without the font package
- three files for the native app alone, in `src/lib`: `install.native.ts`, `system-bars.native.ts` and `time.native.ts`
