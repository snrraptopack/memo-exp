# @auwla/devtools

Browser devtools for auwla applications, in development: hover any part of the page to see the
component that made it, select it to inspect its props and element. Recording changes and tracing
them to their cause, from a click or from the server, come next (`wiki4/plan.md`).

```ts
import { startDevtools } from '@auwla/devtools';

startDevtools();
```

A small "Devtools" button appears in a corner. Click it, or press `Alt A`, to turn them on; `Esc`
clears the selection, then turns them off. They are an Auwla application of their own, in a shadow
root, so the page's styles and updates and theirs stay apart. They need a development build: the
component records they read exist only where hot replacement is loaded.
