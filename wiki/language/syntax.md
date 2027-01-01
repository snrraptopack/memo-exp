# Reading markup

How `packages/jsx-plus/src` reads the syntax. The rules themselves are in [the spec](spec/README.md).

## The idea

JavaScript is hard to read by hand: `<` may compare, `/` may start a regular expression, a `}` may be in a text. So
the package never guesses. It asks the real parser, with the markup blanked out.

1. `normalize.ts` finds each place in the code where markup starts.
2. `markup/element.ts` reads the opening tag and its attributes, then goes through the body for nested markup, `if`, `for`
   and the closing tag.
3. `markup/children.ts` reads what is between them as children.
4. `source.ts` joins copied and generated pieces to TSX. The whole module is parsed once more, so an error in the
   JavaScript around the markup is found too.

**Masks** (`masks.ts`). Before the parser sees a piece, markup in it is replaced by something harmless of the same
length. So every position stays right. Masks are never emitted.

`await` and `yield` must work in an expression in markup, so a piece is parsed as if in an async generator. The real
surroundings are checked with the whole module.

## Children

A piece between tags is tried as an expression first and then as statements. Where JavaScript would need a `;`, a new
child starts. So `"Total: " count " people"` is three children, and `"a" + b` is one.

Two things depend on a space, as both readings are valid code:

- `count <span>` is a value and a tag, while `value < limit` compares and `count<span>` is an error that asks for the space.
- `` name `text` `` is two children, while `` html`text` `` calls `html`.

## Text

`"Count: {count}"` becomes a template, `` `Count: ${count}` `` (`markup/text.ts`, `attributes/interpolated.ts`). It holds only
for texts that are children or attribute values; a text inside a call is ordinary. `\{` is a brace.

## Attributes

`prop=(expression)` and `prop=name` become `prop={…}`. A bare value must be one name. `onClick=save()` is an error, since it
would call `save` while rendering.

`@event` is in `events/`, `bind` in `bind/`. Both become ordinary props, or a `ref` when a listener needs its own options
or timers.

## Conditions

`if (a) { … } else { … }` becomes `{(a) ? … : …}`. The body of a block is read once, and blanked out before the `if` itself
is parsed.

## Direct loops

```auwla
for (const task of visible) {
  <li key={task.id}>task.title</li>
}
```

becomes `{Array.from(visible, (task) => <li key={task.id}>{task.title}</li>)}`.

`Array.from` takes anything that can be looped over, and the compiler treats it like `visible.map(…)`, so it is a
[compiled list](../compiler/optimize.md#row-lists). One element as the body is the row. Several children become a
fragment for each row, which is slower. A body that is only an `if` gives the chosen branch as the row, so its `key` counts.

A `const` in the block makes the function a longer one: `(task) => { const …; return <li>…</li>; }`.
