# Core grammar

0.1-draft, revision 7. Status: provisional executable-design target.

## Host language and lexical contexts (G-HOST)

The host grammar is the JavaScript/TypeScript/JSX grammar accepted by
the compiler's existing parser. The separate syntax package uses the same pinned
host parser and adds productions only in the selected
extended format. An implementation MUST tokenize host code with a real host
lexer/parser, preserving comments, escapes, template substitutions, regex goals,
type syntax and balanced delimiters. Counting braces or matching tags with a
regular expression is insufficient.

| Context | Recognizes |
| --- | --- |
| Host code | Existing JS/TS with markup expressions in existing JSX operand positions |
| Opening/closing tags | Existing JSX names/delimiters and attributes, including parenthesized expression values |
| Child body | Child expressions, nested markup, direct conditional blocks and trivia; no raw text token |
| Quoted/template/regex content | Host token rules; markup delimiters inside the token are content |

Format selection MUST be explicit. A quote in an existing TSX child remains JSX
text under TSX rules; it does not opt the file into this grammar.

## Source and ranges (G-SOURCE)

Files are Unicode text, normally UTF-8 on disk. Offsets count UTF-16 code units.
LF, CRLF and CR are host line terminators; CRLF is one line break. Token spelling
and exact ranges are retained, including escapes and non-BMP characters. Trivia
outside string/template tokens does not produce a child.

## Productions (G-CORE)

Notation: quoted tokens are terminals; `?` is optional; `*` is repetition; `|`
separates alternatives. Referenced host/JSX productions retain their existing
meaning. The boundary rules below supplement this grammar.

```ebnf
ExtendedMarkup  ::= Element | Fragment
Element         ::= JSXSelfClosingElement
                  | JSXOpeningElement ChildBody JSXClosingElement
Fragment        ::= "<>" ChildBody "</>"
ChildBody       ::= (Trivia | EmptyChild | ConditionalChild | LoopChild | ExpressionChild)*
EmptyChild      ::= ";"
ConditionalChild ::= "if" "(" HostExpression ")" ChildBlock
                     ("else" (ConditionalChild | ChildBlock))?
LoopChild       ::= "for" "(" "const" HostBindingPattern "of" HostAssignmentExpression ")" ChildBlock
ChildBlock      ::= "{" ChildBody "}"
ExpressionChild ::= HostAssignmentExpression ChildEnd
ChildEnd        ::= ";" | HostASI | BodyEnd | AdjacentMarkupBoundary
```

`HostAssignmentExpression` includes literals, arrays, objects, calls, chains,
functions, assignments, templates, ternaries and existing markup primaries. A
comma operator used as one child is parenthesized, as in `<p>(first(), last())</p>`;
commas inside arrays, calls and other nested host constructs are ordinary tokens.
An unparenthesized top-level comma in a child is JPX1005 (see
[diagnostics](diagnostics.md#core-draft-codes-d-codes)).

An element/fragment in expression position is still a host primary: it can be
returned, stored, passed, or used inside a function/ternary. Adjacent top-level
markup children get the additional boundary rule below.

## Text and expressions (G-TEXT)

`<p>"Hello"</p>` contains a string-expression child. `<p>message</p>` contains an
identifier-expression child. There is no implicit conversion of bare words into
literal text and no JSX text-entity decoding of a host string.

Single/double-quoted strings and template literals follow host escaping rules.
Quoted source delimiters are not displayed. For example, `"&amp;"` evaluates to
the literal characters `&amp;`, and `"a\nb"` contains a newline.

`//` and `/* ... */` use host comment rules; they are trivia, not children. A
closing tag inside a string, comment, template text or regex token does not close
the element. A line comment continues to its line terminator, including any tag
spelling on that line. HTML comment syntax has no special child-body meaning.

### Quoted text interpolation (G-INTERP)

At a child body's own delimiter level, a single/double-quoted text literal MAY
contain `{ HostExpression }` substitutions (DX-37). The same rule applies in
direct conditional and loop child blocks. Unescaped `{` opens a substitution;
the matching `}` is found with host tokens, respecting nested delimiters,
comments, regexes, templates and strings. The expression may use the same quote
character as the enclosing text. Empty substitutions are errors.

`<p>"Count: {count}"</p>` is interpolated text. Ordinary host strings inside
parentheses, calls, arrays, objects, conditions or functions retain their host
meaning. For example, `format("Count: {count}")` passes a literal string; use a
native template argument when interpolation is wanted there. Interpolated child
text may participate in ordinary continuation, such as
`"Name: {name}".toUpperCase()`.

Write `\{` for a literal opening brace in quoted child text. A `}` without an
opening substitution is literal text. Existing string escapes retain their host
values, including Unicode escapes that cook to a brace. This revision reserves
an unescaped opening brace in child-level quoted text; earlier static text with
that spelling must escape it. Backtick templates continue to use native `${...}`.

A substitution holds exactly one host expression; anything else, such as
`"{a b}"`, is JPX1014 at its braces (revision 10).

**Attribute strings** (revision 10). A quoted attribute value MAY contain the same
substitutions: `class="card {size} {active ? "on" : ""}"` becomes the template
value ``class={`card ${size} ${active ? "on" : ""}`}``. Matching, nesting, empty
substitutions (JPX1013) and `\{` follow the child-text rules above. A value
without `{` or `\{` keeps its JSX meaning, including entity decoding. An
interpolated value is template text: a backslash and an HTML entity are literal
characters there, as JSX attribute strings have no escapes.

A substitution that is only a count, `{3}` or `{2,4}`, is JPX1014: in
`pattern="\d{3}"` it would silently insert the number. Write `\{3}` for literal
braces, or pass the value in braces, `pattern={"\\d{3}"}`.

## Expression boundaries (G-BOUNDARY)

1. A semicolon at the child body's current nesting level terminates an expression
   child. It produces no child itself. Semicolons inside a function or string
   have their ordinary host role.
2. Host expression continuation and automatic semicolon insertion apply. A line
   break does not invariably mean a new child. `getValue()` followed by `[index]`
   on the next line is one indexing expression; `value` followed by `+offset` is
   one addition. Where the host would need a `;` between two pieces at the
   child level, the second piece starts a new child, on the same line or the
   next (revision 10): `"Total: " count " people"` is three children,
   `<b>"x"</b> "text"` two, `first second` two. A piece that can continue the
   one before it still does: an operator, `(` or `[` after a value makes one
   expression (`"a" + b`, `label (x)` is a call); for a template see rule 7.
   Inside parentheses,
   a function body or another delimiter the host's own error stands. A comma is
   never a child separator (JPX1005).
3. The enclosing closing tag/fragment or conditional block's `}` supplies a body
   end after a complete expression. Thus `<p>count + 1</p>` needs no semicolon.
   Body-end recognition applies only at the current nesting level and outside
   host tokens. Nested function/object/template delimiters are not body ends.
4. After a complete bare element/fragment child, another opening tag or a direct
   `if`/`for` at the same child level starts a sibling: `<div><A /><B /></div>`,
   `<ul><li>"first"</li> if (more) { ... }</ul>`. A statement keyword can never
   continue an expression, so this is unambiguous. An ordinary postfix
   continuation belongs to its expression: `<A />.value` is one member expression.
   If an expression starting with markup could be confused with sibling tags,
   parentheses explicitly select the host expression, e.g. `(<A /> < limit)`.
5. After a non-markup expression at the child level, `<` followed directly by
   a name starts a sibling tag when the `<` follows whitespace (a space or line
   break) or touches quoted text (revision 10): `"Label" <input />`,
   `count <span>"items"</span>`, `"Price:"<b>price</b>`. A comparison keeps a
   space after `<` (`value < limit`); a generic call has no space before it
   (`format<string>(x)`). Written directly after another value, `count<span>`,
   the `<` stays a comparison; when that comparison then fails as a tag would
   not, JPX1005 asks for the space. Inside parentheses `<` keeps its host
   meaning, so `(a <b)` is a comparison. A `;` separator remains valid.
6. A closing-tag token at body depth wins as a delimiter. Parenthesize a host
   expression if its operator/regex spelling would otherwise form that exact
   delimiter. Within parentheses, host tokenization determines the expression.
7. At the child level, a template (a text in backticks) starts a new child when
   it follows whitespace or a line break, or touches a text, another template or
   markup (revision 16): ``<b>"New"</b> `${count} messages` ``, ``name `(${age})` ``.
   In JavaScript it would be a tagged template there, which calls the value
   before it. A tagged template is written with no space after its tag,
   `` html`…` ``, or inside parentheses.

Examples of the draft rule:

```tsx
<p>"Hello " user.name "!"</p>
<div>
  "Label"
  <input ref={input} />
</div>
<p><span class="star">"✳"</span> "A little ambition."</p>
<p>value < limit ? "small" : "large"</p>
<p>(value < /p>/.test(text))</p>
```

Revision 10 removed the separators that rules 2 and 5 used to require between
same-line children and before a tag after text. The fixture catalog includes host
continuation probes and separated equivalents.

## Conditional children (G-IF)

`if` begins a conditional child only at a child-item boundary. Its test is an
ordinary host expression and its bodies MUST be blocks. `else if` associates
with that conditional exactly as in host control flow.

```tsx
<section>
  if (ready) {
    <p>"Ready"</p>
    count + 1
  } else if (failed) {
    <p>"Failed"</p>
  } else {
    <p>"Waiting"</p>
  }
</section>
```

The core child blocks contain child items, not arbitrary statement lists. A
`const` declaration is the one statement they also take (G-DECLARE). Outward
`return`/`break`/`continue` inside those blocks await a later profile, and their
behavior MUST NOT be invented through a hidden function wrapper. Ordinary
function expressions inside an expression child have ordinary host bodies and
statements. Direct loops are defined by G-FOR.

## Loop children (G-FOR)

`for` begins a loop child only at a child-item boundary, including inside a
conditional or loop block. The only loop form is `for (const binding of iterable)`
with a block body. The binding is any host binding pattern: an identifier or a
destructuring pattern such as `[index, task]`. The iterable is an ordinary host
expression.

```auwla
<ul>
  for (const task of visible) {
    <li key={task.id}>task.title</li>
  }
</ul>
```

The body is a ChildBlock: it holds child items (text, expressions, markup,
nested `if` and `for`), not statements. These are JPX1010: `let`/`var`
bindings, a missing declaration, `for...in`, C-style `for (;;)` and
`for await`. A non-block body is JPX1006. `break`, `continue` and `return` in
the body are outside this profile (JPX1015); a `const` is G-DECLARE.

## Declarations in child blocks (G-DECLARE)

Revision 11, from the user's direction (DX-55, FINALIZE D22). At a child-item
boundary inside an `if`/`else` or `for` block, a host `const` declaration is a
block item. It is written as in host code, with any binding pattern and one or
more declarators; a `;` or a line break ends it as it ends any child.

```auwla
<nav>
  for (const section of sections) {
    const current = section.path === path
    <a aria-current={current} href={section.path}>section.label</a>
  }
</nav>
```

The initializer is read as a child would be: nested markup is markup, and quoted
text with `{...}` is interpolated text (G-INTERP), so
`const greeting = "Hi {name}"` holds the interpolated string.

These are JPX1015, over the statement: `let`, `var`, `using` or another
declaration kind in a block; any declaration directly in an element or fragment
body (outside an `if`/`for` block); `return`, `break` or `continue` in markup;
and any other statement where a child is expected.

## Attributes and existing refs (G-ATTR)

```ebnf
ExtendedAttributeValue ::= JSXAttributeValue | "(" HostExpression ")" | HostIdentifier
                         | InterpolatedString   (* a quoted value with "{", G-INTERP *)
```

Names, spreads, string attributes, boolean attributes and `prop={expression}`
retain the current JSX grammar and ordering. The extended format also accepts
`prop=(expression)`, where the matching outer parentheses delimit one ordinary
host expression. Nested parentheses, objects, templates, regexes, comparisons,
functions and markup follow host token rules. A comma expression remains grouped
by those parentheses. Empty expressions are invalid.

```auwla
<button aria-label=("Remove " + task.title) onClick=(() => removeTask(task.id))>
  "Remove"
</button>
```

This normalizes to ordinary JSX `prop={(expression)}` and preserves evaluation
order. It does not make a value lazy: `onClick=(handler)` supplies a handler;
`onClick=(() => run())` supplies a callback; `onClick=(run())` evaluates the call
when the attribute value is evaluated, exactly like `onClick={run()}`. TypeScript
checks whether the resulting value is valid for that prop.

`ref={input}` and `ref=(input)` refer to the same normally declared writable
target. Neither declares a binding. No new ref node or `$`-ref syntax is introduced.
The extended format also accepts a single bare host identifier: `prop=name`.
It becomes `prop={name}`, reading the binding with ordinary JSX semantics.
For example, `onClick=addTask` passes that function directly and native dispatch
supplies the event argument. This rule applies to any prop, including `ref=input`;
it neither turns unknown names into strings nor introduces event-specific timing.

The identifier ends at attribute whitespace or the tag's `>`/`/>` boundary.
Its spelling must parse as one host identifier, including valid Unicode/escapes.
Bare calls, members, operators and literals are not part of this small form;
use parentheses or existing braces for them. Thus `onClick=addTask()` is not
accepted or made lazy. Any undelimited value that is not one identifier is
JPX1009, ranged over that value. Spreads keep `{...props}`. Existing `.tsx` retains its
existing attribute grammar; these forms belong to the extended format.

This profile does not define `@event`, modifier chains, `bind:property`, shorthand
classes or special raw CSS blocks. Those remain open design work in
[features.md](../features.md). Ordinary `onClick={handler}` remains available.

## Early errors and recovery (G-ERROR)

Matching element/fragment names, balanced literals/expressions and required `if`
blocks are checked at authored ranges. See [diagnostics.md](diagnostics.md).
Name lookup and type errors follow existing host/tooling rules. A free name may
refer to a global; unknown names/methods do not authorize rejecting valid JS or
treating code as text. A genuinely missing binding keeps its ordinary host error.
Incomplete source may yield recovery nodes for tooling, but
MUST NOT silently become an executable successful parse.
