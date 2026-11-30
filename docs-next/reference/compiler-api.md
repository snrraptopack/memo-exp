# Compiler API reference

`@auwla/compiler` is used by the Vite plugin and the CLI. You only need it to
build your own tooling, like a plugin for another bundler or an online playground.

## `compile`

```ts
import { compile } from '@auwla/compiler';

const javascript = compile(source, { moduleId: './App.auwla' });
```

Compiles one module on its own. The extension of `moduleId` picks the language:
`.ts`, `.tsx`, `.js`, `.jsx` or `.auwla`. The default is `./App.tsx`.

A module compiled alone can't see the modules it imports, so Auwla treats what it
imports as opaque. Use `compileModules` to compile modules that work together.

## `compileModules`

```ts
import { compileModules } from '@auwla/compiler';

const output = compileModules({
  './App.auwla': appSource,
  './cart.ts': cartSource,
});

output['./App.auwla']; // JavaScript
```

Compiles a set of modules that import each other, following state across all of
them. Returns JavaScript by path.

`compileModulesDetailed` takes the same arguments and also returns:

| Field | Meaning |
| --- | --- |
| `css` | CSS from `<style>` blocks, by path |
| `maps` | Source maps, when `sourceMaps: true` |
| `initialRender` | How the first page can be delivered. `kind: 'html'` when it's fixed HTML |
| `routes` | Every route pattern the app renders |

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `entries` | every module | The modules code outside the program can use, such as the app's entry. Knowing this lets the compiler follow calls between the other modules |
| `resolveImport(specifier, importer)` | | Maps an import to one of the given modules. Return `false` for a module outside the set |
| `optimize` | `true` | `false` turns off the faster plans, keeping the general code |
| `sourceMaps` | `false` | Produce source maps |
| `hot` | `false` | Produce code for hot updates in a dev server |
| `base` | `/` | The path the app is served below |
| `serverOnly` | | Folders and modules that only run on the server |
| `languages` | | Extra source languages |
| `runtimePath` | `@auwla/runtime` | Where compiled code imports the runtime from |

## `createProject`

```ts
import { createProject, fileSystemHost } from '@auwla/compiler';

const project = createProject({
  entries: ['./src/main.ts'],
  host: fileSystemHost(process.cwd()),
});

const build = await project.build();

if (build.ok) {
  console.log(build.output);
} else {
  console.error(build.error);
}

const update = await project.update(['./src/App.auwla']);
```

Reads files itself, starting from `entries` and following imports, including Auwla
packages in `node_modules`. `update(paths)` rebuilds after files changed and reports
which outputs changed.

`fileSystemHost(root)` reads from disk. To read from somewhere else, pass your own
host with `readFile(path)` and, optionally, `resolve(specifier, importer)`.

## `CompileError`

Thrown for a program that can't be compiled.

| Property | Meaning |
| --- | --- |
| `message` | The full message, with the file and position |
| `reason` | The message alone |
| `path` | The file |
| `line`, `column` | The position, when known |

The messages are listed in [Errors](./errors.md).
