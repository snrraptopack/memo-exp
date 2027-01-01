# Styles

How `<style>` in `.auwla` works inside. The rules are in [spec/styles.md](spec/styles.md), and how to use it in
[docs/styling.md](../../docs/styling.md).

CSS stays CSS. The package takes the blocks out of the code, adds a few things that become plain CSS, and hands the text
to the compiler. Nothing about styles runs in the browser.

## The steps

1. `styles/blocks.ts` and `placement.ts` find the blocks. A `<style>` that stands as a statement is a declaration; one
   inside returned markup is an ordinary element.
2. `styles/uses.ts` puts in what `@use` names, from the same file or another.
3. `styles/conditions/` turns `padding: 4px @700:24px` and `@.open:24px` into plain rules.
4. `styles/scopes/` limits the rules to the component's own elements: each gets an attribute, and each selector asks for
   it with `:where([data-aw-s-…])`, which doesn't change how strong the selector is.
5. `styles/stylesheet.ts` gives the compiler the text, or a recipe when other files are needed. The compiler reads those,
   watches them, and makes `<module>.css`, which the bundler treats like any stylesheet.

CSS is parsed by CSS Tree, with two additions in `styles/syntax.ts`: nested rules without `&`, and `@700 { … }`. It takes
a quarter of a second to load on Node, so only a file with a `<style>` loads it (`styles/load.ts`).

A file that is only used for its styles adds no JavaScript: its imports are not followed and its code never runs.

The attribute's name comes from the module's path and the component's place in it, not from the CSS. So an edit of the CSS
leaves the page as it is, and the server and the browser agree.

## In the editor

`styles/tooling.ts` gives each block to VS Code's CSS service with everything else blanked out, so places stay right. Our
additions are blanked out too, and their values are checked as values of the property. `styles/sources/` completes the path
and the name in `@use`, through a host that reads files, so the package itself reads none.

## Tests

`tests/style*.test.ts`. They compile the cases in `tests/spec/style*.cases.json` and compare with plain CSS, and run small
apps in a page at several widths. `styles-vite.test.ts` builds and hot-updates them.

## Not there

- `@keyframes`, `@font-face` and `@import` in a component's own block: they need `<style global>`.
- Source maps for CSS, and a formatter.
- Names for widths (`@md`).
