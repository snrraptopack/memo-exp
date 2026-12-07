# @auwla/devtools

Browser devtools for auwla applications, in development: hover any part of the page to see the
component that made it and what it reads, record what each click or server answer changed, and
step back through it on the page.

An app adds them itself, in its client entry. Nothing loads them for you:

```ts
import { startDevtools } from '@auwla/devtools';

// In development only: a production build leaves the devtools out.
if (import.meta.env.DEV) startDevtools();
```

With Vite, `import.meta.env.DEV` is `false` in a production build, so the call is removed and the
package with it (it has no side effects of its own). With another bundler, guard the call with
that bundler's development flag. Use a static import, not `import()`: in development, an
`import()` anywhere makes an edit to a module that others read reload the page instead of
updating it (`wiki/compiler/project.md`).

A small "Devtools" button appears in a corner. Click it, or press `Alt A`, to turn them on; `Esc`
clears the selection, then turns them off. They are an Auwla application of their own, in a shadow
root, so the page's styles and updates and theirs stay apart. They read the development records
that a hot build makes (`auwla dev`, or the Bun plugin with `hot: true`), so in any other build
they have nothing to show.
