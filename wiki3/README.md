# Wiki 3: cost follows change

Notes for the architecture rework on branch `architecture/write-barriers`. It started from
the application benchmark of 2026-12-04 (`bench/frameworks/application`), where every
interaction on 1,000 tickets cost about 10 ms and 12 MB of allocation, whatever it changed.

The goal, in one line: **correctness comes from the base mechanism, and its cost follows
what changed, not how much data exists.** Optimizations may only skip work; they never
decide whether an edit shows.

A new session reads `../AGENTS.md`, `../wiki/rules.md`, then these pages in this order.
The compiler rewrite's own pages (`../wiki/compiler/`) still describe the code; a page here
says when a step changes what they describe, and that page is updated in the same commit.

| Page | What it holds |
| --- | --- |
| [findings.md](findings.md) | What the benchmark showed, measured on the compiled output, and why |
| [plan.md](plan.md) | The steps, in order. Continue at the first unchecked one |
| [decisions.md](decisions.md) | Decisions made on this branch, with the reason for each |
| [measurements.md](measurements.md) | Numbers after each step, and how to reproduce them |
| [status.md](status.md) | What is done, what is verified, what is next |

## Keeping it current

- Record a decision when it is made, with what it trades and what would reverse it.
- Every step lists the checks that ran and the numbers it produced.
- Pages describe the code as it is; history stays in git.
