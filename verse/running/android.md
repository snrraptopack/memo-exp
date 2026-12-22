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

If something goes wrong, look in [Troubleshooting](../reference/troubleshooting.md). When the app is ready for other people, [publish it](./publishing.md).
