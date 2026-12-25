# What does not work yet

| What | For now |
| --- | --- |
| iPhone | Android and the desktop only |
| An app for the desktop that others can install | `auwla desktop` runs it on your own PC |
| Dark mode on the desktop | the window does not follow the PC; [a look the app chooses](../features/dark-mode.md#let-the-person-choose) works |
| Notifications from your server | [the app's own](../features/notifications.md) work while it runs |
| Links that open the app | |
| Sharing files | [texts and links](../features/share.md) work |
| `<table>`, `<iframe>` | [other HTML tags](../writing/html.md) work |
| Recording sound, calls | [playing sound](../writing/html.md#sound) works |
| Smooth round edges on the desktop, for a box with different corners or a picture cut by the box around it | give all four corners the same `border-radius`, and the picture its own |
| Films and web pages on the desktop | `Video` and `WebView` are for Android |
| A film from the app's own files | one on the internet works |
| `<Transition>` | [Android moves pages itself](../writing/motion.md) |
| Time zones other than the device's and UTC | [Dates and numbers](../writing/dates-and-numbers.md) |
| Some things on a canvas and in an `<svg>`: `filter`, WebGL, emoji in colour, Arabic that joins | [what happens with each](../gaps.md) |

[Which parts of the web work](./web-apis.md) has the smaller things.
