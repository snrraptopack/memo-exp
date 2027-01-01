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

Press the "Devtools" button in the corner, or `Alt A`, to turn it on, and then:

| Key | What it does |
| --- | --- |
| a click | picks the part under the pointer. After it, the page has its clicks again |
| `V` | picks another part |
| `R` | records what each click, key and server answer changes. `R` again stops |
| `P` | shows or hides the panel |
| `Esc` | goes one step back: out of a turn you look at, a recording, a picked part, and then off |

It works with `auwla dev`, and with the Bun plugin when `hot` is `true`.

The devtools look at the page only after it finished an update, and have a runtime of their own, so your app runs as it
does without them. A recording reads the whole page after each turn. On a page with thousands of parts you can notice
that; everything else costs next to nothing.
