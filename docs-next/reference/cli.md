# CLI reference

To create a project, run `npm create auwla@latest`. Its questions and options are in
[Getting started](../getting-started.md#create-a-project).

The `auwla` command comes with `@auwla/vite`.

```bash
auwla [command] [--config path] [--root path] [--port number]
```

## Commands

| Command | What it does |
| --- | --- |
| `dev` | Starts the development server with hot updates. The default when no command is given |
| `build` | Builds the app into `dist/`: the browser files, plus the server if there is one |
| `types` | Writes the generated type files into `.auwla/` without building |
| `package` | Packages an Auwla library for publishing. See [Publishing packages](../packages.md) |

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
