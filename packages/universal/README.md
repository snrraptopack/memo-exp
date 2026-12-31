# @auwla/universal

One Auwla app for the browser, an Android phone and a desktop window. You write the same `.auwla` files, HTML tags and CSS. On a phone and
on the desktop they become the system's own views, drawn by [Lynx](https://lynxjs.org), with no web view. **Experimental.** An iPhone
build is in progress.

Start a new app:

```bash
npx auwla-create@latest --template universal            # an app without a server
npx auwla-create@latest --template universal-fullstack  # with an Auwla server
```

Or add it to an app you have:

```bash
npm install @auwla/universal
```

```ts
// vite.config.ts
import auwla from '@auwla/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [auwla({ clientEntry: 'src/main.ts', universal: true })],
});
```

`npx auwla android` puts the app on a phone or an emulator, and `npx auwla desktop` opens it in a window. The app's name, icon and
permissions go in `native.config.ts` beside `vite.config.ts`.

What a browser gives a page, a native app has under the same names where the device has it: `fetch`, `localStorage`, `<canvas>` with WebGL,
location, contacts, sharing, notifications and more. A plugin adds what is missing.

This package belongs to the same release as the other `@auwla` packages. Update them together.
