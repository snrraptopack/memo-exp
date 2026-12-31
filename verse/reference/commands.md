# Commands

| I want to | Command |
| --- | --- |
| work on the app in the browser | `npx auwla dev` |
| open it in a desktop window | `npx auwla desktop` |
| install it on my Android phone | `npx auwla android` |
| see each change on the phone as I save it | `npx auwla android --watch` |
| open it in an iPhone simulator, on a Mac | `npx auwla ios` |
| build the Android app to publish | `npx auwla android --release` |
| make an installer of it for other people's computers | `npx auwla desktop --release` |
| try it on a phone without installing it | `npx auwla phone` |
| make the keys to [send news from my server](../../docs-next/native/push.md) | `npx auwla push-keys` |

If the app has a server, `desktop`, `phone`, `android` and `ios` start it on your PC for you.

## `auwla android`

| Option | What it does |
| --- | --- |
| `--watch` | Shows each change in the app as you save it. [How it works](../running/android.md#see-each-change-as-you-save-it). |
| `--release` | Builds the app to publish. |
| `--server <url>` | Uses this server, whatever the settings say. |
| `--port <number>` | Runs the server on your PC on another port. The default is 3001. |
| `--log-network` | Writes each request to the phone's log, to find out why one fails. |

## `auwla ios`

It needs [a Mac with Xcode](../running/iphone.md).

| Option | What it does |
| --- | --- |
| `--server <url>` | Uses this server, and starts none on your Mac. |
| `--port <number>` | Runs the server on your Mac on another port. The default is 3001. |

## `auwla desktop`

| Option | What it does |
| --- | --- |
| `--release` | Makes [an installer for other people](../running/desktop.md#give-it-to-other-people). |
| `--server <url>` | Uses this server, and starts none on your PC. |
| `--port <number>` | Runs the server on your PC on another port. The default is 3001. |

## `auwla phone`

| Option | What it does |
| --- | --- |
| `--ip <address>` | The address of your PC that the phone should use, when it has several. |
| `--port <number>` | Runs the server on your PC on another port. The default is 3001. |
| `--log-network` | Writes each request to the phone's log. |
