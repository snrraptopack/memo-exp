# auwla-app

This is a universal full-stack **Auwla** app (not React): the same app runs in a
browser, in a desktop window (Lynxtron) and on a phone (Lynx), and its server
runs on **Bun**.

State is plain TypeScript — both `let` bindings you reassign and `const`
objects, arrays, `Map`, `Set`, and classes you mutate in place. Derived values
are plain `const` calculations that stay in sync automatically. There is no
virtual DOM, no signals, and no hooks; components run once.

## Commands

Run `npm run check` after edits to verify types (including `.auwla` files and
generated `#server-functions/*` types).

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server on Bun; edits update the page in place. |
| `npm run check` | Regenerates server types and type-checks the app, `.auwla` files included. |
| `npm run build` | Builds browser assets, `dist/server.js` and the native app, `dist/native/app.bundle`. |
| `npm run preview` | Runs the build locally through `auwla start`. |
| `npm run start` | Runs `dist/server.js` on Bun with production dependencies. |
| `npm run desktop` | Builds the app, starts its server and opens the app in a desktop window. |
| `npm run phone` | Builds the app, starts its server and serves the app to Lynx Explorer on a phone, with a QR code. |
| `npm run android` | Builds the app as an APK and opens it on the phone connected by USB (needs Java; the first run offers to install Google's Android tools). |

## Project layout

- `src/App.auwla`: root component. In a browser it is server-rendered first and
  hydrated; the desktop and phone apps render it themselves and call the server
  for their data.
- `src/main.ts`: browser entry. The native build finds the app from its
  `mount('root', App)` call.
- `server.ts`: server entry calling `serve({ define })` and `app.ssr(App)`.
- `server/define.ts`: `createDefine()` factory for server functions, services, and middleware.
- `server/functions/notes.ts`: server functions imported in components from `#server-functions/notes`.
- `server/services/notes.ts`: shared service (`define.service`) exposed on `context.services`.
- `native.config.ts`: the native app's name, id, version, icon and deployed server
  (`defineNative`). Never a secret: it ends up inside the app.
- A file `x.native.ts` beside `x.ts` replaces it in the desktop and phone builds; import `./x`.
- `vite.config.ts`: Vite + `@auwla/vite` configuration; `universal: true` turns on the desktop
  and phone builds.

## Writing for every target

1. **Build the interface from the universal components.** Use `View`, `Text`,
   `TextInput`, `ScrollView` and `Image`, which every target draws. HTML tags
   (`div`, `span`, `button`, `input`, `form`) exist only in a browser.
2. **Put text inside `<Text>`.** Text anywhere else stops the native app with a
   message saying so.
3. **Use the components' own props.** A `View` or `Text` with `onClick` is a
   button; `disabled` stops its events and gives it `aria-disabled` for styles.
   A `TextInput` shows `value`, reports each edit to `onChangeText` and Enter to
   `onSubmit`. A `ScrollView` needs a height, or `flex: 1` in a column.
4. **Style with `<style>` blocks and `class`, the same CSS on every target.**
   Keep to flex layouts with an explicit `flex-direction`, sizes in `px` and
   plain colors, and check other CSS with `npm run desktop`.
5. **Save values with `storage`** from `@auwla/universal/storage`
   (`storage.get(key, fallback)`, `storage.set(key, value)`), not
   `localStorage`, which only a browser has. Don't reach for `window` or
   `document`: the desktop and phone have neither.
6. **Wrap reads in `Group`.** The desktop and phone apps have no server render,
   so their first frame waits for the data: give it `pending` and `error` UI.
   Read saved values in `$effect`, since the server render has none.
7. **Call server functions with `await` and `try` / `catch`.** A refused call
   (`error(body, { status })`) throws with the server's message; show it.

## Writing Auwla code

1. **Read the guide before you implement.** Read the Auwla docs for the feature
   you are building and use the framework's built-in APIs instead of inventing
   helpers.
2. **Write code people can read.** Use descriptive names, one statement per
   line, and blank lines between logical steps. Write `if`, `else`, and loop
   bodies as full blocks. Give multi-step event handlers names and keep them
   above the markup. Put `<style>` blocks after the component code.
3. **Organize by feature.** Keep a feature's components, state, and helpers
   together. Give each substantial component its own file and keep `App.auwla`
   focused on composing routes and layouts. Put validation, parsing, and
   reusable calculations in `.ts` files alongside the feature.
4. **Keep state with its owner.** Use ordinary `let` bindings and `const`
   objects, arrays, `Map`, `Set`, and classes mutated in place. Declare derived
   values as plain calculations (`const remaining = notes.filter(...).length`).
   Do not use React habits (`useState`, `useEffect`, memoization, or fetching
   inside effects). Use `$effect` and `$cleanup` only for side effects such as
   storage or timers.
5. **Follow `.auwla` markup conventions.** Quote literal text (`"Hello {name}"`
   or `"{remaining} open"`), write child expressions bare (`note.text`), and
   use bare attribute values only for a single identifier (`onClick=retry`;
   otherwise `value={text}`, `disabled={saving}`, or
   `onClick={() => change(() => deleteNote(note.id))}`). Use `if` / `else` and
   `for` directly in markup with stable keys (`key={note.id}`). Use `<style>` for
   file-scoped CSS and `<style global>` for global styles.
6. **Use built-in data and routing APIs.** Call server functions directly from
   `#server-functions/<path>` (for example `#server-functions/notes`; reads
   return values, not promises) and use `$fetch` for external HTTP reads and
   `Group` for loading/error UI. Use `route="/path"`, `route-to`, `$routed`, and
   `navigate()` for navigation — never `window.location`.
7. **Choose the live API that matches the job.** Use `live` on reads with
   matching `updates` keys on mutations to keep query results current across
   browsers and the native apps. Use `refresh` on a live read to poll for
   external changes.
8. **Keep server functions thin.** Put app-facing endpoints in
   `server/functions/` using `define.function({ get | post | patch | delete, live, updates })`
   and return `error(body, { status })` for expected failures. Put shared
   resources in `server/services/` with an explicit `export const ... = define.service(...)`,
   shared access checks in middleware, and reusable logic in `server/helpers/`.
9. **Verify the behavior through the app.** Run `npm run check`, exercise the
   user flow you changed in the browser, and open it with `npm run desktop`.

## Runtime notes (Bun)

- `server/services/notes.ts` keeps notes in memory; replace it with a real
  database service (such as `bun:sqlite` or Postgres) before production.
- For multiple server replicas, pass a bus (`postgresBus`, `pgBus`, or
  `redisBus`) to `serve()` in `server.ts` so live reads propagate across
  instances. See `targets/bun.md` and `server-instances.md`.

## Documentation

Read the installed Auwla docs at `node_modules/@auwla/vite/docs/llms.txt`
before assuming behavior — starting with **Best practices**
(`node_modules/@auwla/vite/docs/best-practices.md`) and **State and derived
values** (`node_modules/@auwla/vite/docs/state-and-derived.md`), then `.auwla`
syntax (`auwla-files.md`), events, conditionals & lists, components, refs,
effects, styling, routing, data & forms, followed by server functions, services,
middleware, live data, server rendering, multi-instance buses, security, and
deployment (`targets/bun.md`).
