# Ground rules

Every design and every fix follows these. Comments in the code name them by number.

> The goal is to write normal JavaScript and get efficient compiled output.

1. **Normal JavaScript is reactive.** People write ordinary `let` and `const`, functions and methods. What follows
   what comes from what a value depends on, never from how the code is spelled. The compiler adds no meaning of its
   own: it only decides what to run again, and when to update the page.
2. **`let` or `const` decides nothing.** `const` is the better choice for a value that is worked out, because it is
   stricter. `let` works too.
3. **Lists of method names only make things faster, and a known name is trusted.** A method that is on no list works.
   A name on a list means what it says, decided when compiling and never checked as the program runs.
4. **What the compiler can't prove, it handles carefully.** It is never an error.
5. **No `try`, `catch` or `finally`** in generated code, and none around authored code. There is one exception, in the
   data runtime: the guard around a read of a request, which catches only "not loaded yet" and that request's failure.
6. **Lists stay fast.** Check `bench/` when you touch them.
7. **A failing test is not changed to make it pass.** Fix the code, or say that it fails. A test may change when the
   new behavior is really better, or when it only pinned the text of the output.
8. **What depends on a value that is loading waits for it:** `$fetch`, `$read` and server functions.
9. **Refs are reactive,** so nobody needs a ref and an effect together.
10. **Every JavaScript expression is accepted, and what it does shows.** If the console would show it, so does the
    page. A compile error for valid JavaScript is a bug.
11. **Derived values and writes:**
    - `let` and `const` can each be state or derived.
    - A value follows what it was made from until later code (a handler, an effect, a callback) assigns it. Then it
      keeps what was assigned. Making a callback that could assign it changes nothing.
    - Assignments in the component's body are part of how the value is made, and run again with it:
      `let label = user.name; if (!label) label = 'Anonymous';`.
    - An edit is not an assignment. `const a = [...old]; a.push(x)` shows the edit, and `a` is made again when `old`
      changes.
    - A prop that was assigned keeps that until the parent passes a different value.
    - A variable made in an effect belongs to that run, and its cleanup sees that run's value.
12. **The page updates when the console would show a change:** at the end of each synchronous stretch, and before
    every `await`.
13. **No change makes the output slower or larger** without a reason that is worth it. Measure both.
14. **The wiki is the map of the code.** Each group of files has a page, changed in the same commit.
15. **Readable source.** Blank lines between steps, named helpers, and comments that say why.
16. **Tests hold what they need.** An app that a test uses is a copy in its own `tests/fixtures/`. No test reads
    `examples/`, which anyone may change.
17. **Compiler first.** What Vite, the Bun plugin and the command line would each need is written once, in
    `packages/compiler/src/project` or `src/server`, with its tests there. A tool's plugin only connects that to the
    tool: it writes the files, resolves, serves, watches and sets the tool's options. If a fix needs new logic in
    `packages/vite/src`, put the logic in the compiler first.
