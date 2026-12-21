# auwla-app

This is a universal **Auwla** app (not React): the same app runs in a browser, in a desktop window
(Lynxtron) and on a phone (Lynx).

State is plain TypeScript — both `let` bindings you reassign and `const`
objects, arrays, `Map`, `Set`, and classes you mutate in place. Derived values
are plain `const` calculations that stay in sync automatically. There is no
virtual DOM, no signals, and no hooks; components run once.

## Commands

Run `npm run check` after edits to verify types (including `.auwla` files).

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server; edits update the page in place. |
| `npm run check` | Type-checks the app, `.auwla` files included. |
| `npm run build` | Builds static files into `dist/`, and the native app into `dist/native/app.bundle`. |
| `npm run preview` | Serves the built `dist/` locally. |
| `npm run desktop` | Builds the app and opens it in a desktop window. |
| `npm run phone` | Builds the app and serves it to Lynx Explorer on a phone, with a QR code. |
| `npm run android` | Builds the app as an APK and opens it on the phone connected by USB (needs Java; the first run offers to install Google's Android tools). |

## Project layout

- `src/App.auwla`: root component.
- `src/main.ts`: mounts `App` into `<div id="root">` in `index.html`. The native build finds the
  app from this `mount('root', App)` call.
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
6. **Set the window's title with `<head><title>`.** It is the tab's title in a
   browser and the window's on the desktop.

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
   values as plain calculations (`const remaining = tasks.filter(...).length`).
   Do not use React habits (`useState`, `useEffect`, memoization, or fetching
   inside effects). Use `$effect` and `$cleanup` only for side effects such as
   storage or timers.
5. **Follow `.auwla` markup conventions.** Quote literal text (`"Hello {name}"`
   or `"{remaining} left"`), write child expressions bare (`task.title`), and
   use bare attribute values only for a single identifier (`onSubmit=addTask`;
   otherwise `value={title}` or `disabled={title.trim() === ''}`). Use `if` /
   `else` and `for` directly in markup with stable keys (`key={task.id}`). Use
   `<style>` for file-scoped CSS and `<style global>` for global styles.
6. **Use built-in data and routing APIs.** Use `$fetch` for HTTP reads, `Group`
   for loading and error UI. Use `route="/path"`, `route-to`, `$routed`, and
   `navigate()` for internal navigation — never `window.location`.
7. **Verify the behavior through the app.** Run `npm run check`, exercise the
   user flow you changed in the browser, and open it with `npm run desktop`.

## Documentation

Read the installed Auwla docs at `node_modules/@auwla/vite/docs/llms.txt`
before assuming behavior — starting with **Best practices**
(`node_modules/@auwla/vite/docs/best-practices.md`) and **State and derived
values** (`node_modules/@auwla/vite/docs/state-and-derived.md`), then `.auwla`
syntax (`auwla-files.md`), events, conditionals & lists, components, refs,
effects, styling, routing, data & forms, security, and deployment.
