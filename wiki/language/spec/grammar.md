# Grammar

## Where the rules hold (G-HOST)

They hold between the tags of an element in a `.auwla` file, and in its attributes. Everything else is TypeScript. Inside a
text, a template, a regular expression or a comment nothing is markup.

Places are counted in UTF-16 units (G-SOURCE).

## Productions (G-CORE)

```ebnf
Element          ::= SelfClosingElement | OpeningTag ChildBody ClosingTag
Fragment         ::= "<>" ChildBody "</>"
ChildBody        ::= (";" | Conditional | Loop | Expression ChildEnd)*
Conditional      ::= "if" "(" Expression ")" Block ("else" (Conditional | Block))?
Loop             ::= "for" "(" "const" Binding "of" Expression ")" Block
Block            ::= "{" (ChildBody | ConstDeclaration)* "}"
```

`Expression` is any JavaScript expression without a comma at its top. Write such a comma in parentheses:
`<p>(first(), last())</p>`.

## Text (G-TEXT)

`<p>"Hello"</p>` shows a text, `<p>message</p>` the value of `message`. Words without quotes are never text.

A text follows JavaScript: `"\n"` is a new line, and `"&amp;"` shows those five characters. Space between children shows
nothing; write `" "` for a space. `//` and `/* */` are comments.

### Values in a text (G-INTERP)

A text that is a child may hold `{expression}`, and so may a quoted attribute:

```auwla
<p class="card {size}">"Count: {count}"</p>
```

- Anything may stand in the braces, also quotes and other braces. It must be one expression, and not empty.
- `\{` is a brace. A `}` alone is one too.
- A text inside a call or a condition is an ordinary text: `format("Count: {n}")` holds the braces.
- In an attribute with `{…}`, a backslash and `&amp;` are just characters. A count such as `{3}` in `pattern="\d{3}"` is an
  error, as it would put in the number: write `\{3}`.

## Where a child ends (G-BOUNDARY)

1. At a `;`, which shows nothing.
2. Where JavaScript would need a `;`, on the same line too: `"Total: " count " people"` is three children. What can go on
   does: `"a" + b` is one, and `label (x)` is a call.
3. At the closing tag or the `}` of a block.
4. After an element, the next tag, `if` or `for` is a new child. `<A />.value` is one expression.
5. After a value, `<` and a name right behind it start a tag when a space stands before the `<`, or a text does:
   `count <span>`. `value < limit` compares. `count<span>` compares too, and when that makes no sense the error asks for the
   space. In parentheses `<` always compares.
6. A closing tag wins over an operator that looks the same. Use parentheses for the operator.
7. A template after a space is a new child: `` <b>"New"</b> `${count} messages` ``. Without a space it is called by what
   stands before it: `` html`…` ``.

A comma never separates children.

## `if` (G-IF)

Only where a child may start, and always with braces. A block holds children and `const`s. `return`, `break` and `continue`
are errors in it. A function inside an expression holds ordinary code.

## `for` (G-FOR)

Only `for (const x of items) { … }`, with braces. `x` may be a pattern such as `[index, task]`. `let`, `for … in`,
`for (;;)` and `for await` are errors.

## `const` in a block (G-DECLARE)

```auwla
for (const section of sections) {
  const current = section.path === path
  <a aria-current={current} href={section.path}>section.label</a>
}
```

Only `const`, and only in the block of an `if` or a `for`. Its value may hold markup and texts with `{…}`.

## Attributes (G-ATTR)

All of JSX, and:

| Written | Means |
| --- | --- |
| `title=(a + b)` | `title={a + b}` |
| `onClick=save` | `onClick={save}`. One name only: `onClick=save()` is an error |
| `class="card {size}"` | a text with values |

`ref=input` uses a variable that is declared as usual. `@event` is on [events.md](events.md), and `bind` on
[bind.md](bind.md).

## Errors (G-ERROR)

They are on [diagnostics.md](diagnostics.md). A name that doesn't exist is TypeScript's error, as everywhere. A file with an
error never builds.
