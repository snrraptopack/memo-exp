# Wiki 5: the SSR renderer

Notes for the server renderer rework, on branch `ssr-renderer`. The goal, in one line: **the
server prints a page's HTML from compiled string writers, with no DOM, fake or real, and the
browser adopts that HTML exactly as it adopts today's.**

An external benchmark (a 1,000-row table) put Auwla's server rendering at about 30× slower than
Vue, Svelte and Solid. The user's direction (2026-12-11): "we need max optimization and
correctness not some two path that will drift". So there is one server path, and the string DOM
it replaces is deleted at the end.

A new session reads `../AGENTS.md`, `../wiki/rules.md`, then these pages in this order.

| Page | What it holds |
| --- | --- |
| [design.md](design.md) | The measurements, the design, how drift is ruled out, alternatives rejected |
| [plan.md](plan.md) | The slices, in order. Continue at the first unchecked one |
| [text.md](text.md) | Pages sent whole, written as text while they render: the default since 2026-12-27 |
| [audit.md](audit.md) | Every place the server creates or reads a node today, and what replaces it |
| [decisions.md](decisions.md) | Decisions made on this branch, with the reason for each |
| [status.md](status.md) | What is done, what is verified, what is next |

## Keeping it current

- Record a decision when it is made, with what it trades and what would reverse it.
- A slice that changes the compiler or the runtime updates its `../wiki/compiler/` page in the
  same commit (`server.md`, `delivery.md`, `output.md`).
- Pages describe the code as it is; history stays in git.
