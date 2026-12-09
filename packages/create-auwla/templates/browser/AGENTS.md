# auwla-app

This is a browser-only **Auwla** app (not React).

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
| `npm run build` | Builds static files into `dist/`. |
| `npm run preview` | Serves the built `dist/` locally. |

## Project layout

- `src/App.auwla`: root component.
- `src/main.ts`: mounts `App` into `<div id="root">` in `index.html`.
- `vite.config.ts`: Vite + `@auwla/vite` configuration.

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
   storage, timers, or browser APIs.
5. **Follow `.auwla` markup conventions.** Quote literal text (`"Hello {name}"`
   or `"{remaining} left"`), write child expressions bare (`task.title`), and
   use bare attribute values only for a single identifier (`onClick=save`;
   otherwise `value={title}`, `disabled=(title.trim() === '')`, or
   `onClick=(() => count++)`). Use `if` / `else` and `for` directly in markup
   with stable keys (`key={task.id}`). Use `<style>` for file-scoped CSS and
   `<style global>` for global styles. Standard `.tsx` files also work.
6. **Use built-in data and routing APIs.** Use `$fetch` for HTTP reads, `Group`
   for loading and error UI, and `$forms` for submissions with pending and
   validation state. Use `route="/path"`, `route-to`, `$routed`, and
   `navigate()` for internal navigation — never `window.location`. Use `href`
   for external links, downloads, and same-page anchors.
7. **Verify the behavior through the app.** Run `npm run check` and exercise
   the user flow you changed.

## Documentation

Read the installed Auwla docs at `node_modules/@auwla/vite/docs/llms.txt`
before assuming behavior — starting with **Best practices**
(`node_modules/@auwla/vite/docs/best-practices.md`) and **State and derived
values** (`node_modules/@auwla/vite/docs/state-and-derived.md`), then `.auwla`
syntax (`auwla-files.md`), events, conditionals & lists, components, refs,
effects, styling, routing, data & forms, security, and deployment.
