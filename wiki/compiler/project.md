# The project

**Folders:** `project/`, `project/packages/`, `features/hot/`

The compiler reads a whole program at once, so something has to find all its modules, read them again after an edit,
and hand out the result. The project does that once, for Vite, Bun and the command line. A tool only connects it.

```ts
import { createProject, fileSystemHost } from '@auwla/compiler';

const project = createProject({ entries: ['./src/main.tsx'], host: fileSystemHost(root) });
const build = await project.build();                       // { ok, output, css, modules, … } or { ok: false, error }
const update = await project.update(['./src/Title.tsx']);  // { build, changed, removed }
```

- **Entries** are where the program starts, and the only modules that code outside it uses.
- The **host** reads files and resolves what the default rule can't (aliases). `fileSystemHost` reads a folder.
- Imports are followed from the entries. Packages and files that are not source stay in the output for the bundler.
- An error in the author's code comes back with its place, so a watcher goes on. Anything else is a bug of the
  compiler and is thrown.
- `plain: ['src/visual']` names files that stay as they are, outside the reactive program.

With a server there are two programs, the browser's and the server's: an *application* ([server](server.md)).

## Files

| File | What it does |
| --- | --- |
| `project.ts`, `collect.ts` | Build, update, and which modules there are |
| `incremental.ts` | Compiles again only what an edit reaches |
| `host.ts`, `paths.ts` | Files and paths |
| `style-sources.ts`, `stylesheets.ts` | CSS from source languages, and the order of a program's stylesheets |
| `page.ts` | The page that is made while building |
| `packages/native.ts`, `library-config.ts`, `linked-types.ts` | Packages that ship source |
| `packages/package.ts`, `declarations.ts` | Publishing one |
| `report.ts`, `setup-errors.ts`, `diagnose.ts`, `editor.ts` | The build report; mistakes in setting up; errors for an editor; "open in editor" |
| `bun.ts`, `cli.ts` | The Bun plugin and the compiler's command line |
| `start.ts`, `deploy.ts`, `cloudflare.ts`, `vercel.ts` | Running and deploying a build |
| `features/hot/index.ts`, `boundary.ts`, `emit.ts`, `kept-state.ts` | Hot replacement: which modules accept an edit, what is emitted for it, what state stays |
| `project/index.ts` | What the package exports of the project |

## Updates

An edited module is read again, the others are not. A new or deleted file can change where any import leads, so then
all are read. `incremental.ts` keeps each module's output with everything it depended on, and the result is the same
as a build from nothing. So a fact about one module that changes another's output must be part of that.

Updates run one at a time. Edits that come during a build share the next one.

## Source maps

With `sourceMaps: true` each output has a map to the author's text. The printer maps to the text the analyzer read,
and every rewrite before that recorded where its text came from (`TracedText`, `core/parse/text-edits.ts`). Code the
compiler made itself is left unmapped.

## Hot replacement

With `hot: true`, for the browser's program only. It works with any dev server that has `import.meta.hot`.

- A component has a key, its path and name. When its module runs again, each living instance is made again with the new
  function, in its place.
- **What stays:** the state of every other module and component, and of the edited component every `let` that starts
  from a value written out (`let count = 0`), unless that line was edited (`kept-state.ts`). State that starts from
  code starts again.
- A module accepts its own edit when it only exports components. Otherwise the edit goes to its importers. An edit that
  reaches an entry reloads the page.
- Effects of a module are stopped before it runs again.
- An edit that fails keeps the last good page, and the error shows over it.
- The browser's program is compiled first and sent; the server's follows when needed.

`packages/runtime/src/hot.ts` has the records of what is mounted. The devtools read the same ones, with the notes that
a hot build writes about each place: its code, and what it reads. Nothing loads the devtools by itself; an app calls
`startDevtools()`.

## Mount in a component's file

`mount('root', App)` may be in the file of `App`, and the page loads that file (`core/resolve/mounts.ts`). On the server
it is left out. Under hot replacement it runs once.

## Build-time page

A page that can't change is sent as HTML with no script ([delivery](delivery.md)). `initialPage` writes it into the
app's HTML file, with a `<link>` for each stylesheet the script would have brought. It does so only when the file is
clear: one module script, one empty `<div>` with the mount's id. Otherwise the browser draws the page as usual. Only for
apps without a server.

## Vite

`packages/vite/src/plugin.ts` connects an application to Vite. What is its own:

- loads each module from the program's output, and asks Vite about aliases and stylesheets;
- gives edits to the application, and errors to Vite's overlay;
- passes on a save that Vite's watcher leaves out because it came right after another (`quick-saves.ts`);
- the page and files in development (`fullstack.ts`), and styles of pages the server renders (`dev-assets.ts`);
- **keeps the server's files from the browser** in development (`server-files.ts`): the server folder, the server's
  entry, built servers and database files. What the browser's own program uses is let through;
- keeps native packages out of prebundling.

The framework's packages stay imports in a built server, so one copy of each runs, as installed.

## Bun

```ts
await Bun.build({ entrypoints: ['./src/main.ts'], plugins: [auwla({ client: './src/main.ts' })] });
```

`target: 'server'` with `server: { entry, folder }` gives the server's program. Each `Bun.build` reads every file again.
`auwlaApplication(options)` shares one compiled application between the builds of both, and `app.rebuild(changed)`
reads only what changed.

## Command line

`project/cli.ts`, run with Bun, works without Vite: `check`, `build`, `start` and `package`. The `auwla` command of
`@auwla/vite` has the rest, and calls the same code.

### Starting a build

A finished build writes `.auwla/start.json`: its runtime and its entry. `auwla start` reads that, so it can't start an
old one. Cloudflare's runs in workerd, Vercel's through a local launcher.

## Deploy

`deploy.ts` finds the target and runs its tool; `auwla deploy` calls it.

| Target | With a server | Without one |
| --- | --- | --- |
| Cloudflare | A Worker, its files, and the Durable Objects for live data and WebSockets when they are used | Files, and every address gives `index.html` |
| Vercel | `.vercel/output` with the server as a function | `.vercel/output` with files |

With version 2 of Cloudflare's Vite plugin the build is in `.cloudflare/output`; with version 1 in `dist/ssr`, with a
`wrangler.json`.

## Native packages

A package that ships source is compiled with the app ([linking](linking.md#native-packages)). `packages/native.ts` finds
it: Node's own lookup, then the marker in its `package.json`, or for a package in the workspace its `.lib.config.ts`.
That file is read as a plain object and never run. Files keep their real paths, so two copies are two packages.

## Package build

`packages/compiler` is built to `dist/` for Node, which can't load its TypeScript. Bun and type checks use `src/`. The
language of `.auwla` is loaded from `@auwla/jsx-plus/language`, and both must share one copy of the compiler's
`CompileError`.

## Build report

Every build for the browser prints what it ships, compressed, and writes `.auwla/build-report.json`:

```
auwla: build report (JavaScript gzipped)
  first page  65.7 kB in 3 scripts, CSS 0.7 kB
  /desk       117.1 kB (+51.4 kB)
  first page by package: @auwla/runtime 35%, @auwla/data 30%, @auwla/router 24%, app 10%
```

The first page is what the HTML names, all they import, and what is imported while they start. A route adds the files
of its own components. A `budget` in the config fails the build when it is exceeded (`AW-P007`).

## Diagnostics

`diagnoseModules(modules, options)` gives the error that stops a program, with its module and line, for an editor.
Mistakes in setting up a project have their texts in `setup-errors.ts`, so every tool says the same.

## Start-up time

A fresh process compiles its first program three to four times slower than the next, as its code is not warm yet. So
work that is done for nothing counts: load a thing when it is first needed, and copy a tree only when something
changes in it.

**A question about a whole module or function is asked once and its answer kept.** Asked again for each name, a file of
1.6 MB never finished.
