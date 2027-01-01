# @auwla/devtools

Developer tools for [Auwla](https://auwla.dev) apps, on the page itself. Select a part of the page to see where it is
written and what it holds. Observe what a click does, from the server's answer to what the page shows. Then copy it as a
report for your coding agent.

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
| `V` | starts and stops selecting: each click picks the part under the pointer, and the app does not see it |
| `O` | starts and stops observing: each thing you do is listed with all that follows from it |
| `C` | copies the report: the parts with what you want there, and what was observed |
| `P` | shows or hides the panel |
| `Esc` | goes one step back, and in the end turns it off |

A report holds values of your running app. Values whose names say that they are secret are left out, and nothing is sent
anywhere. More in the [guide](https://auwla.dev/docs/devtools).

It works with `auwla dev`, and with the Bun plugin when `hot` is `true`.

The devtools look at the page only after it finished an update, and have a runtime of their own, so your app runs as it
does without them. Observing reads the whole page after each thing you do. On a page with thousands of parts you can
notice that; everything else costs next to nothing.
