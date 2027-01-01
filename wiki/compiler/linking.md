# Several modules together

**Folder:** `link/`

The compiler reads the whole program at once, so a component, state or a source from another file behaves as if
it were written in the same one. Packages that ship Auwla source are part of it. This page is about what several
files add: exports, namespaces and packages.

## Files

| File | What it does |
| --- | --- |
| `core/resolve/exports.ts` | What each module exports as a value: live names, default values, namespaces, types, names that clash, cycles |
| `core/resolve/imports.ts` | Which file an import names |
| `link/modules.ts` | Keeps the compiler's own exports out of what the author sees in a namespace |
| `link/captured-plan.ts`, `link/captured-dom.ts` | The value of `export default <expression>` |
| `link/specifiers.ts` | Writes an import so that the output loads without the resolver, and imports past a barrel |
| `link/open-namespaces.ts` | Reads through a namespace that came from `import()` |
| `features/state/shared-plan.ts`, `shared-dom.ts` | State that modules share ([state](state-and-derived.md)) |

Exports and namespaces stay JavaScript's own: same object, same keys, same receiver of its methods. Linking adds
only what it takes to follow state through them.

## Exports

- `export { count as default }` passes a live name on. `export default count` takes the value at that statement.
  The two are kept apart through every re-export.
- A default value is kept in a place of its own. An edit inside that object still shows after `count` itself was
  given another value.
- Types disappear. Two `export *` with one name give nobody that name; a name exported directly wins.
- In a server build each render has its own anonymous default class or function, when it holds state
  ([server](server.md#request-isolation)).

## Namespaces

Reading a namespace follows everything in that module that can change. The observer records versions and reads no
values, so nothing that is not ready yet (a cycle) can throw.

The functions the compiler exports for this must not show in `Object.keys(namespace)`. So a module that needs
them is written as two files: the implementation under another name, and the original path with only the
author's exports. Only programs that use namespaces have the second file.

### A namespace from import()

`kit = await import('./store')` is only a value: nothing says `kit.count` is state. So a module reached by
`import()` that exports something that can change tells the runtime about its own namespace, and a read of any
value that might be one asks first:

```js
// In store's implementation:
import * as _namespace from './store.ts';
_namespaces.observeNamespace(_namespace, () => { _observe_count(); });

// Where it is read:
_namespaces.readNamespace(kit).count
```

- The module registers itself. If the importer did, it would have to import the lazy file at once.
- A module that exports only components, functions and constants adds nothing, and a program without such a
  module pays nothing.
- A path worked out at run time could be any module, so then every module counts.
- An optional chain that goes on after the read is written without `?.`, so that it still stops where the author's
  did. `(a?.b.c)()` keeps its form, as its receiver would be lost.
- Code we don't compile reads the namespace without asking, as it reads any other value.

## Installed packages

An ordinary npm package is not compiled. The compiler sees only the calls into it, and treats what it can't see
as opaque.

## Native packages

A native package ships its source, and the app compiles it with its own. So state, components and requests from
it work as the app's own do, optimizations cross the boundary, and there is no compiled format to keep
compatible.

The project finds and resolves them ([project](project.md)): a dependency whose `package.json` says
`"auwla": { "source": true }`, and the native packages it depends on. Vite, Bun and the command line get the same
answer. The bundler must not prebundle them, which would give the app a second copy of their state.

### Publishing and installing one

The author writes `.lib.config.ts`, never an `exports` map:

```ts
export default { entry: './src/index.ts', subpaths: ['./src/public'], source: true } satisfies LibraryConfig;
```

`auwla package` (`packageLibrary`, `project/packages/package.ts`) makes the folder to publish:

- the files that the public entries reach, exactly as written;
- a `package.json` with the `exports` map and the marker;
- types, unless turned off.

It compiles the result once, so a package that can't compile is never published. It stops at an import that would
break for a user: a dependency not listed, a missing file, a file outside the package, a `#x` path, an alias.

A package in the same workspace needs no build. The project reads its `.lib.config.ts` as plain data, without
running it, and resolves each public import to its source file. For TypeScript it writes `index.d.ts` and one
file for each subpath in the package's root (`project/packages/linked-types.ts`), and never over a file the author
wrote. Tests: `packages/vite/tests/native-package.test.ts` and `native-package-workspace.test.ts`.

### Specifiers

The compiler's unit is a path; `resolveImport` turns an import into one.

- Two imports that reach one file are one module with one state. Two copies at two paths are two modules.
- Imports the compiler adds are relative paths to the file, as a package's `exports` need not list it.
- Something outside the program stays an ordinary import, also through `export *`.
- Without `resolveImport`, a relative import tries the extensions and index files, and `./store.js` finds
  `store.ts`. A file with exactly that name wins.

## Tests

`tests/cases/linking*.test.ts`: `linking` (exports, namespaces, cycles), `linking.graphs` (dynamic imports, star
exports, cycles), `linking.packages` (packages against the same code as one program) and `linking.installed`
(packages under `node_modules`, two copies, dependencies outside).
