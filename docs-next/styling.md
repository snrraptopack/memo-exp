# Styling

You can style an Auwla app with plain CSS files, or write CSS inside your `.auwla`
files with a `<style>` block. Either way, the CSS is plain CSS and is bundled at
build time. Nothing runs in the browser to apply it.

## Plain CSS files

Import a stylesheet from any module, and Vite bundles it:

```ts
// src/main.ts
import { mount } from '@auwla/runtime';
import { App } from './App.auwla';
import './styles.css';

mount('root', App);
```

## Styles for one component

Put a `<style>` block at the top of a component. Its rules apply only to elements
that component writes.

```tsx
export function Card({ title, expanded }) {
  <style>
    .card {
      background: white @.expanded:#eef3ff;
      padding: 16px @.expanded:32px;
    }

    .title {
      font-size: 18px @700:24px;
      color: var(--brand);
    }
  </style>

  return (
    <article class="card {expanded ? 'expanded' : ''}">
      <h2 class="title">title</h2>
    </article>
  );
}
```

`.card` here only matches the `<article>` in `Card`. A `.card` in another
component isn't affected, and neither is any component that `Card` renders
inside itself. Auwla does this by adding an attribute to the component's elements
and to the selectors at build time, so class names never clash.

The `@.expanded:` and `@700:` parts are explained below.

## Styles shared by a file's components

Put the `<style>` block outside any function, and every component in that file
can use it. It can go anywhere in the file; we put it at the bottom, after the
components:

```tsx
// Buttons.auwla
export function SaveButton({ onSave }) {
  return <button class="button primary" onClick=onSave>"Save"</button>;
}

export function CancelButton({ onCancel }) {
  return <button class="button" onClick=onCancel>"Cancel"</button>;
}

<style>
  .button {
    padding: 10px 16px;
    border: none;
    border-radius: 8px;
    background: #eee @.primary:#0956ff;
    color: #121418 @.primary:white;
  }
</style>
```

`SaveButton` and `CancelButton` both get the `.button` styles. Components in other
files don't: a `.button` written in another file is left alone.

Use a file-level block for a family of components that look alike. Use a block
inside a component when only that component needs the styles.

## Global styles

Add `global` for styles that should apply everywhere, like colors, fonts and
resets:

```tsx
// theme.auwla
<style global>
  :root {
    --brand: #0956ff;
    --ink: #121418;
  }

  body {
    margin: 0;
    font-family: system-ui, sans-serif;
    color: var(--ink);
  }
</style>
```

Import the file once, from your root component:

```tsx
// App.auwla
import './theme.auwla';
```

Rules on `html`, `body` and `:root` always apply to the page, even in a
component's own `<style>`. So a component can set a variable on `:root`.

## A value for a class

`value @.name:other` sets a different value when the element also has the class
`name`:

```css
.card {
  padding: 16px @.expanded:32px;
}
```

This is the same as writing:

```css
.card {
  padding: 16px;
}

.card.expanded {
  padding: 32px;
}
```

You can chain several: `color: black @.loading:gray @.error:red;`.

## A value for wider screens

`value @700:other` uses the other value when the screen is at least 700px wide.
`@700` and `@700px` mean the same thing. You can also use `rem` or `em`, like
`@40rem`.

```css
.title {
  font-size: 18px @700:24px @1200:32px;
}
```

This is the same as:

```css
.title {
  font-size: 18px;
}

@media (min-width: 700px) {
  .title {
    font-size: 24px;
  }
}

@media (min-width: 1200px) {
  .title {
    font-size: 32px;
  }
}
```

To change several properties at the same width, group them:

```tsx
export function Layout({ children }) {
  <style>
    .layout {
      display: block;

      @900 {
        display: grid;
        grid-template-columns: 240px 1fr;
        gap: 24px;
      }
    }
  </style>

  return <div class="layout">children</div>;
}
```

For anything else, like maximum widths, ranges or dark mode, use a normal `@media`
rule. It works as usual.

## Sharing styles between components

Give a `<style>` block an `id` to make it a shared style. It isn't applied on its
own:

```tsx
// looks.auwla
<style id="panel">
  .panel {
    padding: 16px;
    border: 1px solid #e5e6e3;
    border-radius: 12px;
  }
</style>
```

Pull it into a component with `@use`, giving the file and the id:

```tsx
export function Card({ title }) {
  <style>
    @use("./looks.auwla", "panel");

    .card {
      background: white;
    }
  </style>

  return (
    <article class="panel card">
      <h2>title</h2>
    </article>
  );
}
```

The shared rules are scoped to the component that uses them, as if they were
written there.

## Rules for `<style>` blocks

- A `<style>` block goes outside any function or directly in a component's body.
  It can't go inside an `if` or a loop.
- `@keyframes`, `@font-face` and `@import` go in a `<style global>` block. Auwla
  can't scope them, so a component's own block doesn't accept them.
- A `<style>` block is fixed at build time. To change how something looks while the
  app runs, change its classes.
- A `<style>` element inside the markup you return is a normal `<style>` element on
  the page. It isn't scoped.
- Nesting works as in modern CSS: `.card { .title { … } }` and `&:hover { … }`.
