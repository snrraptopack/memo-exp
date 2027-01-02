# Getting started

You'll need Node 24.11 or newer. Bun 1.5 or newer works too.

The starter and these guides use `.auwla`. For type checking and editor features
in `.auwla` files, use **TypeScript 7.1**. If you prefer to stay on your
current TypeScript version, write components in standard JSX in `.tsx` files.
Both formats compile with Auwla and can be used in the same app.

## Create a project

```bash
npx auwla-create@latest
```

Use `bunx auwla-create@latest` with Bun or `pnpm dlx auwla-create@latest` with pnpm.

It asks a few questions. Move with the arrow keys and press Enter:

```
? Project folder: (auwla-app) my-app
? What kind of app? (↑/↓, Enter)
❯ Full-stack — server rendering, server functions, live data
  Browser only — static files, no server
? Where will the server run? (↑/↓, Enter)
❯ Node — node dist/server.js, Node 24.11 or later
  Bun — bun dist/server.js
  Cloudflare Workers — KV, typed bindings, cf deploy
  Vercel (Node.js) — .vercel/output, vercel deploy --prebuilt
  Vercel (Bun) — .vercel/output, vercel deploy --prebuilt
? Install dependencies with npm? (↑/↓, Enter)
? Start a git repository? (↑/↓, Enter)
```

Then run it:

```bash
cd my-app
npm run dev
```

| Starter | What you get |
| --- | --- |
| Browser only | An interactive task board with filters, live remaining count, and completion toggles. Builds to static files any host can serve. |
| Full-stack | A live notes app. The page is rendered on the server, notes can be added, checked off, or deleted, and every open tab stays in sync through a live read. Notes are kept in a service in `server/services/`. |
| Full-stack on Cloudflare | The same notes app as a Worker. Notes are kept in a KV namespace, bindings are typed from `cloudflare.config.ts` (`npm run cf-typegen`), secrets for development go in `.dev.vars`, and `npm run deploy` deploys it. |
| Full-stack on Vercel | The same notes app built to Vercel's Build Output API (`.vercel/output`) on Bun (`vercel-bun`) or Node.js (`vercel-node`), ready for `vercel deploy --prebuilt`. |

Every starter has `npm run dev`, `npm run build` and `npm run check`, and its README
lists the rest.

For Cloudflare, `npm run cf-typegen` regenerates the binding types after you
edit `cloudflare.config.ts`. The build and type-check commands also generate them.

To answer the questions up front, for a script or CI, pass them as options:

```bash
npx auwla-create@latest my-app --template fullstack --runtime cloudflare --no-git
```

| Option | Meaning |
| --- | --- |
| `--template browser\|fullstack` | A browser-only app, or one with a server |
| `--runtime bun\|node\|cloudflare\|vercel\|vercel-bun\|vercel-node` | Where a full-stack app's server runs (`vercel` picks `vercel-bun` under Bun and `vercel-node` otherwise) |
| `--no-install` | Don't install the dependencies |
| `--no-git` | Don't start a git repository |
| `--yes`, `-y` | Take the defaults for anything not given |

Without a terminal to ask in, it takes the defaults: a full-stack app on Node (on Bun
when you ran it with Bun), installed, with a git repository.

The rest of this page builds the browser-only starter by hand, so you can see what each
file does.

## Set it up by hand

```bash
mkdir hello-auwla
cd hello-auwla
npm init -y
npm pkg set type=module
```

Install Auwla, Vite and TypeScript:

```bash
npm install @auwla/runtime@0.1.0
npm install -D @auwla/vite@0.1.0 @auwla/jsx-plus@0.1.0 vite@8 typescript@7.1.2
```

- `@auwla/runtime` is the small library your compiled app runs on.
- `@auwla/vite` connects the Auwla compiler to Vite.
- `@auwla/jsx-plus` lets TypeScript understand `.auwla` files.

## Add the files

Your project will look like this:

```
hello-auwla/
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
└── src/
    ├── App.auwla
    └── main.ts
```

### `index.html`

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Hello Auwla</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
```

### `vite.config.ts`

```ts
import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  plugins: [
    auwla({ clientEntry: 'src/main.ts' }),
  ],
});
```

`clientEntry` is the file that starts your app in the browser.

### `src/App.auwla`

```auwla
export function App() {
  let name = '';

  function updateName(event: InputEvent) {
    const input = event.currentTarget as HTMLInputElement;
    name = input.value;
  }

  return (
    <main>
      <label>
        "Your name"
        <input value=name onInput=updateName />
      </label>

      if (name === '') {
        <p>"Type your name above."</p>
      } else {
        <h1>"Hello, {name}!"</h1>
      }
    </main>
  );
}
```

### `src/main.ts`

```ts
import { mount } from '@auwla/runtime';
import { App } from './App.auwla';

mount('root', App);
```

`mount` finds the element with the id `root` and shows `App` inside it.

### `tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "Preserve",
    "moduleResolution": "Bundler",
    "lib": ["ESNext", "DOM", "DOM.Iterable"],
    "jsx": "preserve",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "types": ["@auwla/jsx-plus/types", "vite/client"]
  },
  "contentMappers": [
    { "package": "@auwla/jsx-plus", "extensions": [".auwla"] }
  ],
  "include": ["src", ".auwla/**/*.d.ts"]
}
```

Two settings matter here. `"jsx": "preserve"` leaves JSX for the Auwla compiler
to handle. `contentMappers` tells TypeScript how to read `.auwla` files.

Auwla writes some type files into a `.auwla` folder as you work, for example the
list of your routes. Including that folder lets TypeScript check links against
the routes your app has. Add `.auwla` to your `.gitignore`.

## Add the scripts

```bash
npm pkg set scripts.dev="auwla dev"
npm pkg set scripts.build="auwla build"
npm pkg set scripts.check="tsc --runExternalCode"
```

`--runExternalCode` lets TypeScript load the `.auwla` reader from
`@auwla/jsx-plus`. Without it, TypeScript can't find your `.auwla` modules.

## Run it

```bash
npm run dev
```

Open the address it prints. Type in the box and the greeting changes. Edit
`App.auwla` and save, and the page updates without a reload.

### What an edit keeps

When you save a file, only the components it defines are replaced:

- Each component you edited is built again where it's shown. It keeps the state that
  starts from a value you wrote out, like `let count = 0` or `let items = []`. Change that
  first value, and the state starts over from the new one.
- State that starts from code, like `let draft = loadDraft()`, starts over.
- Every other component keeps its state, the parents and siblings of the one you
  edited included.
- State at the top of a file you didn't edit is kept. State at the top of the file
  you edited starts over.
- A file that exports something other than components, like a helper, updates the
  files that import it, up to the nearest one that only defines components. Editing
  `src/main.ts` reloads the page.
- Styles update in place.
- An edit that doesn't compile shows the error over the page and keeps the last
  working page. The next good save replaces it.
- An edited server function or server file is used from the next request on. Data
  already on the page stays until it loads again.

## Check types

```bash
npm run check
```

Type errors inside `.auwla` files are reported with their real line and column:

```
src/App.auwla(6,43): error TS2339: Property 'nope' does not exist on type 'string'.
```

## Build for production

```bash
npm run build
```

Before you put the app online, `npx auwla check` opens its pages like a phone with a slow connection does, and tells
you what to fix. See [Checking your app](./checking.md).

The finished site is written to `dist/`. Any static file host can serve it. To try
the build locally, run `npx vite preview`.

## Editor support

### For `.auwla` files

1. Install **Auwla** (`amiheretheophilus.auwla-vscode`) and **TypeScript 7**
   (`TypeScriptTeam.native-preview`) in VS Code. You can also
   [build and install the Auwla extension from source](https://github.com/snrraptopack/memo-exp/tree/main/packages/editor-vscode#working-on-this-extension).
2. Use `typescript@7.1.2` in your project. The starter pins this
   version and installs `@auwla/jsx-plus`, which provides the mapper that lets
   TypeScript read `.auwla` files.
3. In the Command Palette, run **TypeScript: Enable TypeScript 7** if needed.
   Then run **TypeScript: Select TypeScript Version… → Use Workspace Version**.

In a monorepo, open its root in VS Code so the installed mapper is inside the
workspace. VS Code needs workspace trust and content mapper permission to run it.

Run `npm run check` to check the project from the terminal. It uses
`tsc --runExternalCode` to load the same mapper.

### For standard JSX

Use `.tsx` and your editor's normal TypeScript support. A project written
entirely in `.tsx` can use TypeScript 5.7 through 6 for type checking. Use JSX
braces for expressions and attributes:

```tsx
export function Counter() {
  let count = 0;

  function increment() {
    count++;
  }

  return <button onClick={increment}>Count: {count}</button>;
}
```

Use the TypeScript 7.1 setup if the project also includes `.auwla` files.

## Next

Now that the starter runs, read [Writing `.auwla` files](./auwla-files.md) to
see how its markup and TypeScript work together.
