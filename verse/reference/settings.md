# `native.config.ts`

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
| `background` | The color behind the page, such as `'#18181b'`. It shows while the app opens, and behind the phone's bars. With a [dark look](../features/dark-mode.md), give two: `{ light: '#ffffff', dark: '#18181b' }`. | white |
| `icon` | A square PNG, 512 pixels or more. Phones often cut it to a circle, so keep the corners empty. | Auwla's icon |
| `version` | Three numbers, such as `'1.2.0'`. Raise it for each update you publish. | `'1.0.0'` |
| `id` | The app's permanent id, such as `'com.yourcompany.myapp'`. You can't change it after publishing. | one made for you while developing; a release needs its own |
| `server` | Your server's address on the internet, for a release. To use one while you develop too: `{ development: 'https://…', release: 'https://…' }`. | needed for a release, if the app has a server |
| `links` | The pages that [a link of the web opens in the app](../../docs-next/native/links.md): `['/alert/:id']`. | links open the browser |
| `edgeToEdge` | Whether the page goes under the phone's bars. See [Screen edges](../writing/screen-edges.md). | `false` |
| `keepData` | Whether the app keeps the last data it showed, on the phone too. `{ version: 2 }` when the data has another shape than before. See [Data from your server](../writing/data-and-server.md#pages-open-with-what-they-showed-last). | `true` |
| `leaveOut` | [Features](../features/README.md) you don't want in the app, such as `['vibrate']`. | the app has the ones it uses |
| `plugins` | Packages that may bring [native code of their own](../../docs-next/native/plugins.md): `['auwla-contacts']`. The app's own plugins need no line. | none may |
| `reasons` | Why the app wants what the person has to allow: `{ location: 'To show the bikes near you.' }`. See [What the person allows](../features/permissions.md#say-why). | the phone asks without one |
| `desktop` | [The window on a computer](../running/desktop.md#the-windows-size-and-a-title-bar-of-your-own): `width`, `height`, `minWidth`, `minHeight`, and `titleBar: 'none'` to draw your own bar. | 480 by 720, with the system's bar |
| `android.permissions` | What your [plugins](../../docs-next/native/plugins.md#permissions) may ask the person for: `['READ_CONTACTS']`. And `'FOREGROUND_SERVICE_LOCATION'` for [the location while the screen is off](../features/location.md#while-the-screen-is-off). | the build stops at one that is not here |
| `android.versionCode` | The whole number Google Play orders updates by. | made from `version` |
| `ios.team` | The Team ID of your Apple developer account, such as `'A1B2C3D4E5'`, for a real iPhone. [The simulator](../running/iphone.md) needs none. | Xcode asks |

**Never put a password or an API key here.** The settings end up inside the app, where anyone can
read them. Keep secrets on your server.

[Which server the app talks to](../writing/data-and-server.md#which-server-the-app-talks-to) has its own section.
