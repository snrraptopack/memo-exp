# @auwla/devtools

Developer tools for [Auwla](https://auwla.dev) apps, on the page itself. Point at any part of the page to see the
component that made it and what it reads. Record what a click or an answer changed, and go back through it.

```bash
npm install --save-dev @auwla/devtools
```

```ts
// src/main.ts
import { startDevtools } from '@auwla/devtools';

if (import.meta.env.DEV) startDevtools();
```

A production build leaves it out. Import it as above and not with `import()`, which would make some edits reload the
page.

Press the "Devtools" button in the corner, or `Alt A`, to turn it on. `Esc` clears what you picked, and then turns it
off. It works with `auwla dev`, and with the Bun plugin when `hot` is `true`.
