# Wiki

How Auwla is built, for people and agents who work on it. What its users read is in [docs/](../docs/README.md).

Start with the [rules](rules.md), then open the page of what you are changing.

| Page | What it holds |
| --- | --- |
| [rules.md](rules.md) | The ground rules every change satisfies |
| [decisions.md](decisions.md) | The choices that are settled, each with its reason |
| [open-work.md](open-work.md) | Known bugs and work not done yet |
| [compiler/](compiler/README.md) | The compiler, the runtime it targets, the server and the tests: one page per concept |
| [language/](language/README.md) | The `.auwla` language, its editor support, and its [spec](language/spec/README.md) |
| [native/](native/README.md) | Apps on the desktop, Android and the iPhone |
| [devtools.md](devtools.md) | The browser devtools |

## Keeping it true

- One concept, one page. A page changes in the same commit as its code.
- A page says how the code is now. No history, no progress log: git has that.
- Write only what the code does not say by itself: the rules, the reasons, the traps.
- A bug or a gap goes in [open-work.md](open-work.md), and is removed once it is closed.
