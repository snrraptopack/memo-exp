# `packages/jsx-plus`: the `.auwla` language

Read the repository's [AGENTS.md](../../AGENTS.md) first, then [wiki/language/README.md](../../wiki/language/README.md),
and the rules of what you change in [wiki/language/spec/](../../wiki/language/spec/README.md).

- **This package only knows syntax.** It turns `.auwla` into TSX, with a map of where each piece came from. What the
  program means is the compiler's: reactivity, refs, lists, optimizing, projects, imports, bundler plugins, source maps
  and hot updates. Where one of those falls short, change the compiler.
- For builds it gives one thing, `auwlaSource` (`src/language.ts`). Nothing in `src/` uses an API of Bun or Node, as
  the compiler also runs in a browser. Tests, tools and examples may.
- Type checking starts at `src/checking/` and does not load the compiler, except in `checking/facts`, which uses the
  compiler's public `./analysis`. All `yuku` packages have the compiler's version.
- **Changing syntax:** the rule in the spec, its fixtures (`tests/spec/`) and the code change together.
- Tests never read `examples/`, which anyone may change. A test that needs an app has its own in `tests/fixtures/apps/`.
- Run `bun check` and `bun test` here. Before type checks of `.auwla` anywhere else, build the package: `tsc` runs
  `dist/mapper.js`.
