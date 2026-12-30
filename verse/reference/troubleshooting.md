# Troubleshooting

## Building and installing

| What you see | What to do |
| --- | --- |
| `needs a JDK, version 17 to 24` | Install one, or set `JAVA_HOME` to its folder. |
| `the Android tools were not all installed` | Run the command again. It continues where it stopped. |
| `No phone is connected` | Check the cable, and that USB debugging is on. |
| `port 3001 is in use` | The app's server already runs in another terminal. Stop it there, or add `--port 3002`. |
| The app starts slowly, or `isn't responding` | Run `npx auwla android --watch`. It says how long each part of the start took, and what the app was doing when its screen stood still. More is in `.auwla/app-report.txt`. A phone and a release are faster than the emulator. |
| The app closes by itself, or a press or a swipe does nothing | Run `npx auwla android --watch`, do it again, and open the app once more. `.auwla/app-report.txt` then says why the app closed (from Android 11 on), which errors there were, and how each touch went. |
| The emulator itself closes as the app opens | Its graphics crashed, not your app: a phone shows it. Start it again, and open the app with `npx auwla android`, which has the emulator draw in a way that works. That lasts until the emulator is started again. |
| `the phone is not connected`, with `--watch` | Plug it in, and save a file again. |
| `The phone has not allowed this PC yet` | Unlock the phone and accept the question. |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | The phone has a copy signed with another key. Remove that copy from the phone, then install again. This also deletes what it saved. |
| It asks whether this is the first release, and it isn't | Answer no. Copy the app's two key files from your other PC, or your backup, to the folder it names. |

## In the app

| What you see | What it is |
| --- | --- |
| The page is empty as the app opens | The first page waits for its data. See [Data before a page shows](../writing/data-and-server.md#data-before-a-page-shows). |
| A list does not scroll | It needs `overflow-y: auto` and a height. See [Scrolling](../writing/scrolling.md). |
| People must sign in again each time | The cookie has no lifetime. See [Signing in](../features/sign-in.md). |
| A request fails, and you can't see why | Run with `--log-network`, which writes each one to the log. |
| `Worker is not defined`, or another name | That API is not in a native app. See [what is there](../web/README.md#is-it-there). |
| A package runs, and looks as if it had no styles | It adds them as the app runs. [Import its CSS file](../web/document.md#head). |
| `export … was not found in '@auwla/runtime/client'`, or `Cannot find module …\packages\…\dist\…` | Only in Auwla's own repository: a package was not built again after an update, or lost its `dist` folder. Run `bun run build` there. |

## Read the phone's log

When the app misbehaves and shows nothing, the phone's log often says why. On Windows, in PowerShell:

```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& $adb logcat -c
```

That empties it. Now do what goes wrong, and then:

```powershell
& $adb logcat -d | Select-String -Pattern "Auwla|AndroidRuntime" | Select-Object -Last 60
```

- `Lynx reported an error` is something that failed inside the app while it went on. **Touches or scrolling that
  work only now and then** show here.
- `FATAL EXCEPTION`, with your app's id under it, is why the app closed.
