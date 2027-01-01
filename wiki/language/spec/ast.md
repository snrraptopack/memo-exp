# The tree

A small tree of a file's markup, which the cases in `cases.json` compare with. Attributes are left out.

## Places (A-RANGE)

A `range` is `[start, end)`, counted in UTF-16 units of the whole file. A parent contains its children, and children are in
order. An expression's `source` is exactly that part of the file, with its quotes. A block's range has its braces; the test
of an `if` leaves out its parentheses.

## Nodes (A-NODES)

```ts
type Child = Element | Fragment | Expression | Conditional | Loop;

type Element = { kind: 'element'; range: Range; name: string; children: Child[] };
type Fragment = { kind: 'fragment'; range: Range; children: Child[] };
type Expression = { kind: 'expression'; range: Range; source: string };
type Declaration = { kind: 'declaration'; range: Range; source: string };   // only in a block
type Block = { kind: 'block'; range: Range; children: (Child | Declaration)[] };

type Conditional = {
  kind: 'if'; range: Range; test: Expression; consequent: Block; alternate: Block | Conditional | null;
};
type Loop = { kind: 'for'; range: Range; binding: Expression; iterable: Expression; body: Block };
```

A text with `{…}` is an expression. Markup inside an expression stays part of that expression.

## Becoming TSX (A-NORMALIZE)

- Names and expressions are copied and keep their places. Everything generated has none.
- The order in which things are evaluated stays as written.
- It happens before the compiler looks at any name.
