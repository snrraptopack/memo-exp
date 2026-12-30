# Code for native only

Sometimes one file must do something else in the native app. Put a second file beside it, with
`.native` in its name:

```text
src/
  greeting.ts          used in the browser
  greeting.native.ts   used on the desktop and the phone
```

```ts
// greeting.ts
export const greeting = 'Welcome to our website';
```

```ts
// greeting.native.ts
export const greeting = 'Welcome to our app';
```

Import it by its normal name, and each build takes the right one:

```ts
import { greeting } from './greeting';
```

Both files must export the same names. This works for `.ts`, `.auwla`, `.css` and pictures. It is
also how to give a style another version: `looks.native.auwla` beside `looks.auwla`, taken in with `@use` as before.

TypeScript checks your app against the file without `.native`. A `.native` file does not work in the server's folder, as only the browser's build runs that.
