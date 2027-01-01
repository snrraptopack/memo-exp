# From an app to a bundle

`buildNative` (`src/build/native-build.ts`) makes one file, `dist/native/app.bundle`, in a work folder of its own (`.auwla/native/`):

| Step | What it does |
| --- | --- |
| Find the app | Reads the browser's entry for its `mount('root', App)` and where `App` comes from |
| Compile | Compiles the app as `auwla build` does (`createApplication` of `@auwla/compiler`), with the native runtime module in place of the browser's |
| Translate CSS | Rewrites each module's CSS for Lynx and writes it beside the module ([styles](styles.md)) |
| Write the page | Writes the page's entry. Only an app with routes gets the router, and only one that asks a server gets the network |
| Bundle | Bundles with Rsbuild and the Lynx plugin. Pictures go inside as data URLs |

**The compiler knows nothing of the native target.** Its output is the ordinary client output. The build replaces the runtime's
`markup` module (`lynx/tree/native-markup.ts`), which makes elements from templates, so both the compiled code and the runtime's own
get native nodes.

Settings are in `native.config.ts` ([guide](../../docs/native/config-and-cli.md)), read by `src/build/native-config.ts`. What it holds
ends up in the app, so it is no place for a secret. `share.native.ts` beside `share.ts` takes its place in a native build
(`native-files.ts`), for `.ts`, `.auwla`, `.css` and pictures, but not in the server's folder.

## Two threads, one copy of the app

Lynx builds each entry twice, once for each thread, and puts both in the bundle. Only the main thread runs the app. The background
thread forwards messages to the host and makes network requests. So the entry names the app in the main thread's branch alone:

```ts
if (__MAIN_THREAD__) {
  renderPage({ name: 'todo', App, checks: {} });
}

if (__BACKGROUND__) {
  runBackground('todo');
}
```

The background build leaves out what it never runs because `package.json` says which modules have side effects (`sideEffects`). **A
module that is imported for its effect alone has to be in that list**, or the bundler drops it.

## What the build changes

- **The hydration import** is taken out: a native page starts empty.
- **Pages loaded on demand** are imported with the app and registered with the router at once (`loadPagesWithTheApp`). A bundle is one
  script, and its main thread cannot run a top-level `await`.
- **Any other `import()`** stays. Its module is in the same script and runs when it is first asked for. The path has to be written
  out; the build stops at `import(path)`.
- **Newer syntax**, in the app and in packages, goes through SWC. Class fields and `#private` names are left as written
  (`READ_BY_THE_MAIN_THREAD`), as rewritten they cost a call for each field of each object. `??` must be rewritten: the engine reads
  it and gives `null` for `null ?? 'other'`, but only in a finished bundle. **So try a piece of syntax in a finished bundle, never with
  `new Function` alone.**
- **`\-` in a pattern with `u`** stops the engine, and is written as `\x2d` (`patterns.ts`).
- **`\p{…}`** is not read by the engine. `\p{L}` is ten thousand characters, so they are one module that all patterns share
  (`unicode-classes.ts`), and a pattern is kept after its first use.
- **Calls between modules.** Rspack calls a getter for each use of another module's function, which was one call in six. A function
  that is never assigned to is given as a plain value (`plain-exports.ts`). Its test holds the shape of Rspack's output.
- **The encoder** is WebAssembly on every system (`page-encoder.ts`). The compiled one ended the process on our pages.
- **Folders** go to the bundler by the disk's own spelling (`disk-path.ts`). VS Code's terminal opens in `c:\`, and the bundler took
  `c:\Notes` and `C:\Notes` for two folders with two copies of each module.
- **`confirm()` and `alert()`** are waited for ([dialogs](html-elements.md#dialogs-and-questions)).

## Only what an app uses

The build bundles the app, looks in the finished code, its packages' included, for each device API, element and part of the window
that is there on demand, and bundles once more with those it found (`native-apis.ts`, `native-elements.ts`, `BROWSER_PARTS`). An
element whose attributes come from props is made by a call and not by a template, so those calls are read as well (`madeByCall`).

## Watching

`auwla android --watch` keeps the build between two saves (`native-watch.ts`). The compiler compiles the modules it reaches, and Rspack
bundles again with the others as they were, not shortened. What an app uses is told exactly only by a finished bundle, so the watch
begins with one, then looks in each changed module, and begins again when it finds something new or when `vite.config.ts` or
`package.json` changed. A quick build must be the same, byte for byte, as a new beginning (`tests/native-watch.test.ts`).

Windows also tells of files that were only read, so a file counts as saved when its time or size changed.
