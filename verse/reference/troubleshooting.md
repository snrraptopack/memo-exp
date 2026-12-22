# Troubleshooting

## Building and installing

| What you see | What to do |
| --- | --- |
| `needs a JDK, version 17 to 24` | Install one, or set `JAVA_HOME` to its folder. |
| `the Android tools were not all installed` | Run the command again. It continues where it stopped. |
| `No phone is connected` | Check the cable, and that USB debugging is on. |
| `The phone has not allowed this PC yet` | Unlock the phone and accept the question. |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | The phone has a copy signed with another key. Remove that copy from the phone, then install again. This also deletes what it saved. |
| It asks whether this is the first release, and it isn't | Answer no. Copy the app's two key files from your other PC, or your backup, to the folder it names. |

## In the app

| What you see | What it is |
| --- | --- |
| The page is empty as the app opens | The first page waits for its data. See [Data before a page shows](../writing/data-and-server.md#data-before-a-page-shows). |
| A list does not scroll | It needs a `ScrollView`, with a height. See [Layout](../writing/styling.md#layout). |
| People must sign in again each time | The cookie has no lifetime. See [Signing in](../features/sign-in.md). |
| A request fails, and you can't see why | Run with `--log-network`, which writes each one to the log. |
| Code after `typeof window !== 'undefined'` never runs | There is no `window` in a native app. See [the web's APIs](./web-apis.md#window-and-document). |
| `export … was not found in '@auwla/runtime/client'` | Only in Auwla's own repository: a package was not built again after an update. Run `bun run build` there. |
