# The `.auwla` spec

The exact rules of the language. Each rule has an id, like `G-TEXT`, which the cases and the tests name.

| Page | What it covers | Cases in `packages/jsx-plus/tests/spec/` |
| --- | --- | --- |
| [grammar.md](grammar.md) | What may be written, and where a child ends | `cases.json` |
| [semantics.md](semantics.md) | What it means, as the JSX it becomes | `cases.json` |
| [events.md](events.md) | `@event` and its modifiers | `tests/events.test.ts` |
| [bind.md](bind.md) | `bind` on form fields | `tests/bind.test.ts` |
| [styles.md](styles.md) | `<style>` | `style*.cases.json` |
| [diagnostics.md](diagnostics.md) | The errors and their places | `cases.json` |
| [ast.md](ast.md) | The tree that the cases compare | `cases.json` |

**To change the language**, change the rule, its cases and the code together, and what users read in
[docs/auwla-files.md](../../../docs/auwla-files.md). Ids and error codes are never reused.

JavaScript and TypeScript are not described here: operators, types and functions are what they are everywhere. Code is
never refused because the compiler doesn't know a name or a method.
