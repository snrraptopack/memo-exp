# On an iPhone

`npx auwla ios` builds your app as an iPhone app and opens it in the simulator: an iPhone in a window on your Mac.

## What you need

Apple lets only a Mac build iPhone apps. On the Mac:

1. Install **Xcode** from the App Store. It is free, and large.
2. Open it once, and let it install what it asks for. Choose **iOS** when it asks which platforms you want.

You need no Apple account and no payment for the simulator.

## Open the app

```bash
npx auwla ios
```

The first time takes several minutes, as it downloads Lynx, which draws the app. After that it is much faster. If your app has a
server, the command starts it on your Mac, and the app in the simulator uses it. Press `Ctrl+C` to stop.

To use a server that runs somewhere else:

```bash
npx auwla ios --server https://yourapp.com
```

## What the iPhone asks the person

An iPhone asks before an app may see where the person is, use the camera or look at their face. It shows a sentence of yours in the
question, so write what it is for in `native.config.ts`:

```ts
import { defineNative } from '@auwla/universal/config';

export default defineNative({
  name: 'My App',
  reasons: {
    location: 'To show the bikes near you.',
    files: 'To take a picture for your profile.',
    unlock: 'To see that it is you.',
  },
});
```

`files` is for the camera, and `unlock` for Face ID. Write only those that your app uses. The command prints which ones it asks, and
which have no sentence of yours yet. For notifications an iPhone asks in its own words.

## Without a Mac

On Windows and Linux the command writes the iPhone project to `.auwla/ios/`, and stops there. Your web app works in Safari on every
iPhone meanwhile.

## Not yet

- A command that builds the app for the App Store. The project in `.auwla/ios/` opens in Xcode, but nobody has published an app from
  it yet.
- A change shown as you save it, as with `npx auwla android --watch`. Run the command again.
- [News from your server](../../docs-next/native/push.md), [links that open the app](../../docs-next/native/links.md),
  [your own native code](../../docs-next/native/plugins.md), the location while the screen is off, and WebGL. The command names those
  that your app uses and has to do without.
