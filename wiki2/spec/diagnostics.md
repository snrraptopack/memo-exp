# Syntax diagnostics

0.1-draft, revision 10. Codes below are **proposed for the extension**; they have
not been added to the compiler's current `CompileError` API.

## Format and locations (D-FORMAT)

The conformance representation is:

```ts
type Diagnostic = {
  code: string;
  severity: "error";
  range: [number, number];
  message: string;
};
```

Ranges are authored UTF-16 `[start, end)` offsets, as in [ast.md](ast.md). Human
display uses one-based line and column; CRLF is one line break. End-of-input may
use a zero-width range `[source.length, source.length]` where appropriate.
Codes, severity and ranges are pinned by conformance fixtures; wording is not.
A fixture's `message` is a substring of the message's first part.

Every message takes the compiler's shape (`wiki/compiler/core.md`, "Messages"):
an `Explanation` with **what** is wrong, naming the author's markup; **why** it
isn't allowed, in one sentence; **how to fix** it, with a short before and after
when the fix is code; and the code, a heading of `docs-next/reference/errors.md`.
Printed, the place and the authored line follow the first part, marked across
the diagnostic's range:

```
auwla: `</div>` closes <p>, which has a different name (./src/Card.auwla:3:5)

  3 |     </div>
    |     ^^^^^^

Why: A closing tag closes the nearest open element, so its name has to match that element's.
Fix: Write `</p>` here, or add the missing `<div>` opening tag earlier.
  Before:  <p>…</div>
  After:   <p>…</p>

[JPX1001] docs-next/reference/errors.md#jpx1001
```

An editor shows the what, why and fix, then `[code]` on its own line, and marks
the range itself. The wording is in `packages/jsx-plus/src/messages.ts` (markup)
and `packages/jsx-plus/src/styles/messages.ts` (`<style>`).

An implementation maps these through the existing diagnostic path. It does not
replace all existing compiler diagnostics with new codes. A host parse error in
the TypeScript around the markup is AW-T001, the code the same mistake has in a
`.tsx` file, with the host's own words in its first part, mapped back to the
authored location. A failure inside the reader is AW-B001 (a compiler bug).

## Core draft codes (D-CODES)

| Code | Condition | Primary range |
| --- | --- | --- |
| JPX1001 | Closing element name does not match the opener, or the closing tag is incomplete (no `>` after its name) | The closing tag, including delimiters; for an incomplete one, `</` through its name |
| JPX1002 | Element/fragment has no closing delimiter at end of input | Its opening tag/fragment |
| JPX1003 | String/template child or parenthesized attribute token is unterminated | Opening quote/backtick, one UTF-16 unit |
| JPX1004 | Expression has begun but is incomplete at its body end | The body-end delimiter, or EOF |
| JPX1005 | A comma used between children, or a tag written directly after a value (`count<span>`) that only a space would make a tag | The comma; or the intended tag's opening tag |
| JPX1006 | Direct `if`/`else` or `for` body is not a block | First token where the required `{` was expected |
| JPX1007 | Conditional child block is unclosed at EOF | The opening `{` |
| JPX1008 | Parenthesized attribute expression has no matching outer `)` | The opening `(` |
| JPX1009 | Undelimited attribute value is not a single host identifier, or the value is missing before `>` | The undelimited value, up to attribute whitespace or `>`/`/>`; for a missing value, the `>` |
| JPX1010 | Child loop is not `for (const binding of iterable)`: `let`/`var`, no declaration, `for...in`, C-style or `for await` | The `for` keyword |
| JPX1011 | A child-level `if`/`for` header `(` has no matching `)` before the body end | The opening `(` |
| JPX1012 | Quoted text interpolation has no matching `}` | The opening `{` |
| JPX1013 | Quoted text interpolation contains no expression (including trivia-only content) | The opening `{` |
| JPX1014 | A substitution in quoted text or an attribute string is not one host expression (`"{a b}"`; not checked in the editor, which keeps the host's error), or an attribute substitution is only a count (`pattern="\d{3}"`) | The substitution, `{` through `}` |
| JPX1015 | A statement where a child is expected: a declaration other than `const` in an `if`/`for` block, any declaration directly in an element or fragment body, `return`/`break`/`continue`, or another statement (G-DECLARE, revision 11) | The statement, without its `;` |
| JPX1016 | Invalid `@event` attribute syntax: missing event name, trailing `.`, unclosed modifier `(`, wrong modifier arguments, string handler value, or `@event` with neither modifiers nor a value | The malformed `@event`, modifier, or value span |
| JPX1017 | `.passive` combined with `.prevent` on the same `@event` | The conflicting modifier |
| JPX1018 | Dispatch-time modifier (`.prevent`, `.stop`, `.stopImmediate`) placed after a timing modifier (`.debounce`, `.throttle`, `.cooldown`, `.delay`) | The dispatch-time modifier |
| JPX1019 | DOM-only listener modifier (`.capture`, `.passive`, `.outside`) used on a component tag | The DOM-only modifier |
| JPX1020 | Invalid `bind` target: missing target, quoted string, non-assignable expression, or duplicate `bind` on one element | The malformed `bind` attribute or target span |
| JPX1021 | `bind` used on an unsupported element (other than `<input>`, `<textarea>`, `<select>`, or `<input type="file">`) | The `bind` attribute |
| JPX1022 | Missing `value` on `<input type="radio" bind=…>`, or conflicting `value`/`checked` attribute alongside `bind` | The `bind` or conflicting attribute |

Do not infer duplicate-attribute, unknown-tag, unknown-method or key restrictions
from this table. Existing JSX/host rules and agreed framework contracts decide
those. Bare `message` is an identifier, including when it reads a host global.
Any missing-name error follows ordinary host/tooling behavior; it is not literal
text or a JSX+ unknown-text error. Valid JavaScript is not rejected merely because
a name or method is unknown to the compiler.

For JPX1005, a tag token means its opening-tag span, and a host token means that
token's span. If code has more than one plausible intention, the diagnostic should
state the candidate repair rather than change a comparison into sibling markup.
A tag written directly after a value, with no space before its `<`, is a
comparison under G-BOUNDARY rule 5. When that comparison fails, it is JPX1005
over the tag's opening tag, with an inserted space as the repair. A self-closing
tag (`count<input />`) breaks the host comparison directly. A tag with a body
(`count<button>"Retry"</button>`) is read as `count < button > ...`, so the scan
meets `</button>` as if it closed the enclosing element. JPX1005 takes
precedence over that JPX1001 only when the closer's name follows a `<` read as
a comparison and the text from that `<` through the closer reads as one whole
element. When the joined tag has the enclosing element's name
(`<p>count<p>"b"</p></p>`), its closer matches, so the outer element closes there
and the comparison is valid host code. Such a comparison is only a candidate. If
the file then fails anywhere after it, and the same file with a space before that
`<` gets past the failure, the error is JPX1005 over that opening tag instead.
Code that does not fail (`<b>x<b>y</b>`) is never reported. Before revision 10
the same reports covered a tag after text with a space, `"Retry?" <button>`,
which is now a sibling.
A top-level comma operator used as a child (`<p>a, b</p>`) is also JPX1005, with
the first top-level comma as its range: the author may have meant two children,
quoted text or a parenthesized comma expression, and the message names those repairs.

JPX1009 applies only to an undelimited value: one that does not begin with a
quote, `{`, `(` or `<`. Examples are `onClick=handlers.add`, `value=true` and
`onClick=addTask()`. The message names `(...)` or `{...}` as the repair. Plain
JSX has no valid undelimited value, so no existing JSX program is affected.
An empty value directly before the tag's `>` (`<input value=>`) is JPX1009 too,
ranged over that `>`; the host lexer would otherwise read `=>` as one token and
run the tag on to a later `>`.

JPX1011 takes precedence over the surrounding element's JPX1002. While the
header is open the closing tag is not at child level, so the scan reaches the
end of input, and the open token is reported first (D-RECOVERY).

A host error inside an opening tag is mapped to its authored cause where one is
known. An attribute `{` that never closes, or whose content up to a later
unrelated `}` holds no single expression, is reported at that `{` rather than
over the rest of the file. An opening tag that meets a closing tag's `</` before
its own `>` (`<section><Badg</section>`, a tag still being typed) is incomplete
there: a closing tag is never part of an opening tag, so its `>` does not end
this one. The error covers the opening tag up to that `</`, and recovery closes it
as ` />` for checking only, so native tag-name completion works.

### Unfinished tags while typing (D-TAG-EDITING)

An unclosed element message names its opening tag and expected closer, for
example `Unclosed <section>; add </section> to close it`. Fragments name `<>`
and `</>`. Mismatched closers name both the encountered and expected closer.
Codes and authored ranges stay unchanged.

Checking recovery may insert unmapped tag delimiters at EOF or before an
unmatched host `)`/`}` or the `;` following an incomplete opening tag. It preserves the typed tag name and existing host code
for native intrinsic/component completion, and keeps the authored syntax error.
Production compilation still rejects the original source.

Editor auto-closing is offered immediately after an actual opening tag's `>`
or fragment's `>`, using this same frontend. It does not pair arbitrary `<`
characters, comparisons, generics, comments, strings or CSS. Existing complete
elements are not closed twice. The shared proposal contains only a closer;
the editor owns settings, document versions, cancellation and applying edits.

## Recovery and error precedence (D-RECOVERY)

At a token boundary a complete mismatched closing tag takes JPX1001 over a generic
host-expression error, unless it closes a tag joined to the previous child by a
missing space (JPX1005, above). EOF with an open token reports the unterminated token
before an unclosed surrounding element/block. Otherwise the earliest decisive
syntax error is primary. More recovery diagnostics may follow, in source order.

Within quoted text, a missing substitution closer reports JPX1012 before a
missing outer quote. For checking only, an empty substitution may remain in the
TSX view for native syntax recovery and scope completion; strict builds retain
JPX1013. Inserted checking-only closers never become authored edit spans.

An editor MAY retain a partial syntax tree and incomplete ranges to offer useful
tooling after an error. A build MUST NOT silently treat that partial tree as a
successful executable parse. Recovery must respect string/comment/template/regex
boundaries rather than finding the next `>` textually.

Stable codes are not renumbered/reused. A changed condition or range expectation
is a spec revision recorded with its fixture changes. Integration may choose an
existing code if it already expresses the exact condition; record that mapping
before reporting diagnostic conformance.
