# `<style>`

CSS, with three additions: it belongs to a component, `@use` takes rules from elsewhere, and a value may have conditions.
Everything else is plain CSS and is copied as written, also properties that are newer than Auwla.

```auwla
<style>
  .file-label { font-weight: bold; }        /* for this file */
</style>

<style id="card-look">                      /* a name, used elsewhere */
  .card { padding: 16px @.expanded:32px; }
</style>

export function Card() {
  <style>                                   /* for this component */
    @use("./Cards.auwla", "card-look");
    .title { color: navy; }
  </style>

  return <article class="card"><h2 class="title">"Card"</h2></article>;
}
```

## Blocks

- A `<style>` that stands as a statement is a style block. It is never run. Inside returned markup it is an ordinary
  element.
- **In a file** it is for the elements written in that file. **In a component** it is for the elements written in that
  component, and not for a component inside it.
- **`<style global>`** is for the whole page.
- **`<style id="…">`** is only a definition. It shows nothing until `@use` takes it. It stands in the file, not in a
  component.
- No block in an `if` or a loop. Use classes for that.
- Several blocks are one stylesheet, in order.
- `</style>` inside a CSS text or comment doesn't end the block.

## Scope

Each element gets an attribute, and each selector asks for it on its last part: `.card .title` becomes
`.card .title:where([data-aw-s-…])`. `:where` adds no weight, so which rule wins doesn't change.

- What stands before the last part is free: `body.dark .title` works.
- `html`, `body` and `:root` mean the page itself, also in a component's block.
- Children that a component is given keep the scope of where they were written.
- Inherited properties pass to components inside, as always in CSS.
- HTML that is put in as a text has no attribute.
- The attribute comes from the module's path and the component's place in it, so editing CSS doesn't change it.

`@media`, `@supports`, `@container`, `@layer`, `@starting-style` and `@scope` work in any block. `@import`,
`@keyframes` and `@font-face` need `<style global>`.

## Nesting

`&` may be left out: `.card { .title { … } h2:hover { … } }`.

## `@use(path, id)`

Puts the rules of a named block here. They get the scope of the block that uses them. Both are texts. The path is found as
an import is, and may be the file itself. A named block may use others; a circle is an error. It stands at the top of a
block.

Relative `url(…)`s keep pointing at the same file. The other file's JavaScript is not loaded.

## Conditions in a value

```css
.card {
  padding: 4px @700:24px @.open:30px;
}
```

is

```css
.card { padding: 4px; }
@media (min-width: 700px) { .card { padding: 24px; } }
.card.open { padding: 30px; }
```

- `@700` is a window at least 700 pixels wide. `@40rem` and `@40em` work too.
- `@.open` is the same element with the class `open`. It is added to the last part of the selector, before `::before`.
- There must be a value first, and a space before each `@`.
- The order is kept: when two hold, the later one wins as in CSS. Two conditions are not joined.
- `!important` at the end is for all of them.
- Inside a text, a comment, `url(…)` or other brackets, `@` is plain CSS.

## Groups

```css
.card {
  padding: 12px;
  @700 { padding: 24px; .title { font-size: 1.5rem; } }
}
```

`@700 { … }` is `@media (min-width: 700px) { … }` at the same place. Groups may be nested, and conditions in a value work
in them. For a class write `&.open { … }`.

## Errors

| Code | When |
| --- | --- |
| CSS1001 | Attributes other than `global` or `id`, an empty `id`, or a named block in a component |
| CSS1002 | `</style>` is missing |
| CSS1003 | A block in an `if`, a loop or another block |
| CSS2001 | A malformed condition or group |
| CSS3001 | A malformed `@use`, a name that is missing or there twice, a circle, or a file that isn't found |
| CSS3002 | Something that needs `<style global>`, or CSS that isn't complete |

A property that Auwla doesn't know is never an error. The editor may warn about it.
