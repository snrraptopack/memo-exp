# CLI reference

To create a project, run `npx auwla-create@latest`. Its questions and options are in
[Getting started](../getting-started.md#create-a-project).

The `auwla` command comes with `@auwla/vite`.

```bash
auwla [command] [--config path] [--root path] [--port number]
```

## Commands

| Command | What it does |
| --- | --- |
| `dev` | Starts the development server with hot updates. The default when no command is given |
| `build` | Builds the app into `dist/`: the browser files, plus the server if there is one (and `dist/native/app.bundle` when `universal: true`) |
| `start` | Runs the finished build on the runtime it was made for |
| `check` | Looks at the types, builds the app, opens its pages as a phone does, and says what to fix. `auwla check /one /two` opens those pages. See [Checking your app](../checking.md) |
| `deploy` | Builds the app and deploys it to Cloudflare or Vercel (`--target cloudflare` or `vercel`, `--prod`, `--skip-build`). See [Deploying](../deploying.md) |
| `types` | Writes the generated type files into `.auwla/` without building |
| `package` | Packages an Auwla library for publishing. See [Publishing packages](../packages.md) |
| `desktop` | Builds and opens the native app in a desktop window; with `--release`, makes an installer for other people. See [The desktop app](../native/desktop.md) |
| `android` | Builds, installs, and launches the Android app (`--watch`, `--release`, `--server`, `--log-network`). See [Native CLI](../native/config-and-cli.md#native-cli-commands) |
| `ios` | On a Mac: builds the iPhone app and opens it in the simulator. See [Native CLI](../native/config-and-cli.md#native-cli-commands) |
| `phone` | Serves the native bundle over Wi-Fi with a QR code for Lynx Explorer (`--ip`, `--log-network`). See [Lynx Explorer](../native/running-and-publishing.md#quick-phone-preview-with-lynx-explorer-npx-auwla-phone) |
| `push-keys` | Prints a new pair of keys for `sendPush`. See [News from your server](../native/push.md#step-1-make-your-keys) |

`dev` runs on the runtime set in the Vite plugin's `runtime` option: Bun, Node, or
Cloudflare's local runtime. Apps without a server run on Node.

## Options

| Option | Meaning |
| --- | --- |
| `--config path` | The Vite config file. Default: `vite.config.ts` in the current folder |
| `--root path` | The project folder |
| `--port number` | The development server's port |

## Package scripts

```json
{
  "scripts": {
    "dev": "auwla dev",
    "build": "auwla build",
    "check": "tsc --runExternalCode"
  }
}
```
