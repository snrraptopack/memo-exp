# Wiki 4: Auwla Devtools

Notes for the browser devtools, on branch `devtools`. The design the user approved on
2026-12-06 is the canvas "Auwla Devtools", page "Todo workflow"
(https://claude.ai/artifact/2cAsJmVygzArqrAGs8u2Yh#page-flow): seven screens of one workflow on a
shared todo list with a live server.

The goal, in one line: **with the devtools on, hovering any part of the page names it, and
recording shows every change to the selected part traced back to what caused it, from a click or
from the server.**

The devtools run in the browser, over the app, in development only. They are served by the
`auwla` CLI's dev server and the Bun plugin, never configured as a Vite plugin by the app. An
earlier inspector (removed in `e049ea9a`) is not the starting point.

A new session reads `../AGENTS.md`, `../wiki/rules.md`, then these pages in this order.

| Page | What it holds |
| --- | --- |
| [design.md](design.md) | The workflow, screen by screen, and what each needs from the runtime |
| [plan.md](plan.md) | The slices, in order. Continue at the first unchecked one |
| [decisions.md](decisions.md) | Decisions made on this branch, with the reason for each |
| [status.md](status.md) | What is done, what is verified, what is next |

## Keeping it current

- Record a decision when it is made, with what it trades and what would reverse it.
- A slice that changes the runtime or the compiler updates its `../wiki/compiler/` page in the
  same commit.
- Pages describe the code as it is; history stays in git.
