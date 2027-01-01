# Publishing packages

You can publish Auwla components and helpers as an npm package. Auwla packages ship
their **source**. The app that installs one compiles it together with its own code,
so state inside the package updates the app's page exactly as if the code were
written in the app.

## Using ordinary npm packages

Any npm package works in an Auwla app: date libraries, chart libraries, utilities.
Auwla doesn't compile them. It treats their functions as opaque: if you pass your
state to one, Auwla assumes it may have changed it and updates the page. See
[How it works](./how-it-works.md#opaque-code).

This includes packages whose objects are very large, such as a map or a 3D
scene. Use them in your components like anything else.
[Working with a library](./effects.md#working-with-a-library) has an example.

## Making an Auwla package

A package needs a `package.json` and a `.lib.config.ts`:

```
kit/
├── package.json
├── .lib.config.ts
└── src/
    ├── index.ts
    ├── Badge.auwla
    └── counter.ts
```

```json
{
  "name": "@acme/kit",
  "version": "0.1.0",
  "type": "module",
  "peerDependencies": {
    "@auwla/runtime": "*"
  }
}
```

```ts
// .lib.config.ts
export default {
  entry: './src/index.ts',
  source: true,
};
```

```ts
// src/index.ts
export { Badge } from './Badge.auwla';
export { createCounter } from './counter';
```

```tsx
// src/Badge.auwla
export function Badge({ count }: { count: number }) {
  return <span class="badge">count > 99 ? "99+" : String(count)</span>;
}
```

```ts
// src/counter.ts
export function createCounter(start = 0) {
  let value = start;

  return {
    get value() {
      return value;
    },

    increment() {
      value++;
    },
  };
}
```

Write the package like any Auwla code. `value` inside `createCounter` is ordinary
state, and an app that shows `counter.value` updates when `increment()` runs.

### Package it

```bash
npx auwla package
```

This writes the package to `dist/`, ready to publish:

```
dist/
├── package.json
└── src/
    ├── index.ts
    ├── Badge.auwla
    └── counter.ts
```

The files are copied as you wrote them. Before writing anything, the command
compiles the package once, so a package that can't compile is never published. It
also checks every import, and stops if one points at a dependency missing from
`package.json` or at a file outside the package.

The generated `package.json` marks the package as Auwla source, so apps know to
compile it:

```json
{
  "auwla": {
    "source": true
  }
}
```

Publish from `dist/`:

```bash
cd dist
npm publish
```

### Options

| Option | Meaning |
| --- | --- |
| `entry` | The file for `import ... from '@acme/kit'`. Required |
| `source` | Must be `true` |
| `subpaths` | Folders whose files can also be imported by file name. With `['./src/icons']`, `src/icons/size.ts` is imported as `@acme/kit/size` |
| `outDir` | Where to write the package. Default `dist` |
| `declarations` | `false` to skip `.d.ts` files, or `{ tsconfig: './tsconfig.build.json' }` to choose the config used to make them |

`.lib.config.ts` is read, not run, so its default export must be a plain object.

## Using an Auwla package

Install it like any package:

```bash
npm install @acme/kit
```

```tsx
import { Badge, createCounter } from '@acme/kit';

export function App() {
  const counter = createCounter(98);

  return (
    <main>
      <Badge count={counter.value} />
      <button @click={counter.increment()}>"Add"</button>
    </main>
  );
}
```

Clicking "Add" shows `99`, then `99+`. Nothing needs to be configured: Auwla sees the
`"auwla": { "source": true }` marker and compiles the package with your app.

## Packages in a monorepo

A package in the same repository, linked through workspaces, is used straight from
its source folder. Auwla reads its `.lib.config.ts` to find the entry, so you never
need to build it first, and edits show up immediately in the app.
