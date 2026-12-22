# What does not work yet

| What | For now |
| --- | --- |
| iPhone | Android and the desktop only |
| An app for the desktop that others can install | `auwla desktop` runs it on your own PC |
| Dark mode on the desktop | the window does not follow the PC; [a look the app chooses](../features/dark-mode.md#let-the-person-choose) works |
| Notifications from your server | [the app's own](../features/notifications.md) work while it runs |
| Links that open the app | |
| Sharing files | [texts and links](../features/share.md) work |
| `<select>`, checkboxes, `<svg>`, `<video>` | build them from `View` and `Text`, or use a picture |
| Lists that draw only what is on the screen | very long lists cost memory, so load them in parts |
| `<Transition>` | [Android moves pages itself](../writing/motion.md) |
| Time zones other than the device's and UTC | [Dates and numbers](../writing/dates-and-numbers.md) |

[Which parts of the web work](./web-apis.md) has the smaller things.
