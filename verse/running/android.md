# On your Android phone

You need a JDK, version 17 to 24. If you have several Java versions, Auwla picks one that works. On
Windows, `scoop install temurin21-jdk` (from Scoop's `java` bucket) gives you a suitable one.

1. On the phone, turn on **Developer options**, then **USB debugging**.
2. Connect it by USB, and accept the question it shows.
3. Run:

```bash
npx auwla android
```

The first time, it asks to install Google's Android tools: press Enter, then type `y` to accept
Google's terms. You don't need Android Studio or administrator rights. The first build takes a few
minutes, as it downloads more.

Then the app is built, installed and opened.

If the app has a server, it runs on your PC and the phone reaches it through the cable. So keep the
cable in, and press Ctrl+C when you are done. Away from the cable, this copy of the app has no
server to talk to.

## See each change as you save it

```bash
npx auwla android --watch
```

This installs and opens the app once. From then on, save a file and the app shows the change soon after.
Press Ctrl+C to stop.

- **You stay on the page you were on**, and the back button still goes back from it. What was only in memory
  starts over, such as text you had typed. What you keep in [`localStorage`](../writing/storage.md) stays.
- **A mistake in your code** is shown in the terminal. The app stays as it was until you save the fix.
- **Your server follows too.** It is the one `auwla dev` runs, so you can have the app open in the browser at the
  same time. The terminal shows its address.
- **Some changes install the app again**, which takes longer: something new from the phone (the first time you use
  the camera, say), or a change in [`native.config.ts`](../reference/settings.md). It happens by itself.
- **It is not the finished app.** The code is left long so that each save is quick. To judge how fast the app
  starts, use `npx auwla android` without `--watch`.
- **If the cable comes out**, plug it in and save a file again.

It works the same in [the emulator](./emulator.md). Opened later without your PC, this copy of the app shows the
last change it got.

If something goes wrong, look in [Troubleshooting](../reference/troubleshooting.md). When the app is ready for other people, [publish it](./publishing.md).
