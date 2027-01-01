# Errors

The code, and the place it points at, are fixed by the cases. The words are not; they are in
`packages/jsx-plus/src/messages.ts` and `styles/messages.ts`. What a user reads about each code is in
[docs/reference/errors.md](../../../docs/reference/errors.md).

## Form (D-FORMAT)

Every message says what is wrong in the author's own names, why, and how to fix it, like all messages of
[the compiler](../../compiler/core.md#messages):

```
auwla: `</div>` closes <p>, which has a different name (./src/Card.auwla:3:5)

  3 |     </div>
    |     ^^^^^^

Why: A closing tag closes the nearest open element, so its name has to match that element's.
Fix: Write `</p>` here, or add the missing `<div>` opening tag earlier.

[JPX1001] docs/reference/errors.md#jpx1001
```

An error in the TypeScript around the markup is `AW-T001`, as in a `.tsx` file. A failure of the reader itself is `AW-B001`.

## Codes (D-CODES)

| Code | When | Points at |
| --- | --- | --- |
| JPX1001 | A closing tag has another name, or no `>` | The closing tag |
| JPX1002 | An element is never closed | Its opening tag |
| JPX1003 | A text or template is never closed | The opening quote |
| JPX1004 | An expression is not finished | Where the body ends |
| JPX1005 | A comma between children, or a tag right after a value (`count<span>`) | The comma, or the tag |
| JPX1006 | `if`, `else` or `for` without braces | Where the `{` belongs |
| JPX1007 | A block is never closed | Its `{` |
| JPX1008 | `prop=(` is never closed | The `(` |
| JPX1009 | A value without quotes or braces that isn't one name | The value |
| JPX1010 | A loop that isn't `for (const x of y)` | `for` |
| JPX1011 | The `(` of an `if` or `for` is never closed | The `(` |
| JPX1012 | `{` in a text is never closed | The `{` |
| JPX1013 | `{}` in a text is empty | The `{` |
| JPX1014 | `{…}` in a text isn't one expression, or is only a count | The braces |
| JPX1015 | A statement where a child belongs | The statement |
| JPX1016 | A malformed `@event` | The part that is wrong |
| JPX1017 | `.passive` with `.prevent` | The modifier |
| JPX1018 | `.prevent` or `.stop` after a modifier that waits | The modifier |
| JPX1019 | `.capture`, `.passive` or `.outside` on a component | The modifier |
| JPX1020 | `bind` without something to write to, or twice | The attribute |
| JPX1021 | `bind` on another element, or on a file input | The attribute |
| JPX1022 | `bind` beside `value` or `checked`, or a radio button without `value` | The attribute |
| CSS1001–CSS3002 | Styles | [styles.md](styles.md#errors) |

**A tag right after a value.** `count<button>"Retry"</button>` reads as a comparison, and fails later at `</button>`. The
error is still JPX1005 at the tag, when a space before the `<` would have made it work.

## Which error first (D-RECOVERY)

The earliest one that decides. A text that is never closed comes before the element around it, and so does an open `(`. A
wrong closing tag comes before an error in the expression it cuts off. A missing `}` in a text comes before its missing quote.

An editor goes on after an error ([how](../tooling.md#a-file-with-errors)). A build never does.

## While typing (D-TAG-EDITING)

An unfinished tag (`<d`) keeps its name for completion, also before `)`, `}` or `;`. Closing tags that the editor needs are
added for checking only. The editor offers a closing tag right after the `>` of a real opening tag, unless it is closed
already.
