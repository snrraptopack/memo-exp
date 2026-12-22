# In Lynx Explorer

Lynx Explorer is an app that opens other apps. It shows yours on a phone with nothing to install on your PC:
no JDK and no Android tools.

1. Install [Lynx Explorer](https://lynxjs.org/guide/start/quick-start.html) on the phone.
2. Put the phone and the PC on the same Wi-Fi.
3. Run `npx auwla phone`, and scan the code it shows with Lynx Explorer.

If the phone can't reach the PC, it may have several addresses, or its firewall may be in the way. The
command lists the addresses: try another with `--ip <address>`, or allow Node.js through the firewall.

**Use it for a quick look.** It is not your app, so there is no [phone feature](../features/README.md),
nothing about [screen edges](../writing/screen-edges.md), and no `crypto`. For all of that,
[run the app itself](./android.md).
