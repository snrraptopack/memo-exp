# Settings

## `native.config.ts`

This file sits beside `vite.config.ts` and describes the native app. You can leave it out until you
publish, and leave out any setting you don't need.

```ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'My App',
  background: '#ffffff',
});
```

| Setting | What it is | If you leave it out |
| --- | --- | --- |
| `name` | The name under the app's icon. | the name in `package.json` |
| `background` | The color behind the page, such as `'#18181b'`. It shows while the app opens, and behind the phone's bars. With a [dark look](./device.md#dark-mode), give two: `{ light: '#ffffff', dark: '#18181b' }`. | white |
| `icon` | A square PNG, 512 pixels or more. Phones often cut it to a circle, so keep the corners empty. | Auwla's icon |
| `version` | Three numbers, such as `'1.2.0'`. Raise it for each update you publish. | `'1.0.0'` |
| `id` | The app's permanent id, such as `'com.yourcompany.myapp'`. You can't change it after publishing. | one made for you while developing; a release needs its own |
| `server` | Your server's address on the internet. | needed for a release, if the app has a server |
| `edgeToEdge` | Whether the page goes under the phone's bars. See [Screen edges](./screen-edges.md). | `false` |
| `leaveOut` | [Phone features](./native-apis.md) you don't want in the app, such as `['vibrate']`. | the app has the ones it uses |
| `android.versionCode` | The whole number Google Play orders updates by. | made from `version` |

**Never put a password or an API key here.** The settings end up inside the app, where anyone can
read them. Keep secrets on your server.

### Which server does the app use?

| You run | The app talks to |
| --- | --- |
| `auwla desktop`, `auwla phone`, `auwla android` | the server on your PC |
| `auwla android --release` | `server` in this file |
| any `auwla android` with `--server <url>` | that address |

So you can put your real server in the file early on. It is not touched while you develop.

## Code for native only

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

Both files must export the same names. This works for `.ts`, `.auwla`, `.css` and pictures.
