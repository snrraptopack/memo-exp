# Components

A component is a function that returns markup. You use it as a tag. It runs once,
when it's first shown.

A row in a [list](./conditionals-and-lists.md#lists) can be a component. Pass in
the item as a prop and let the row decide how to show it.

## Props

A component receives one object with all its props. Destructure it in the
parameter list, and give defaults the usual JavaScript way:

```tsx
type AvatarProps = {
  name: string;
  size?: number;
};

export function Avatar({ name, size = 32 }: AvatarProps) {
  const initials = name
    .split(' ')
    .map(part => part[0])
    .join('');

  return (
    <span class="avatar" style="width: {size}px; height: {size}px">
      initials
    </span>
  );
}
```

```tsx
<Avatar name="Ama Mensah" />
<Avatar name="Kofi" size={64} />
```

When the parent passes a new value, the parts of the child that use that prop
update. The child function doesn't run again, so anything it computed from the
prop, like `initials` here, is recomputed for it.

## Sending changes back to the parent

Pass a function as a prop, and call it from the child:

```tsx
// QuantityPicker.auwla
type QuantityPickerProps = {
  value: number;
  onChange: (value: number) => void;
};

export function QuantityPicker({ value, onChange }: QuantityPickerProps) {
  function decrease() {
    onChange(value - 1);
  }

  function increase() {
    onChange(value + 1);
  }

  return (
    <div class="picker">
      <button onClick=decrease>"−"</button>
      <span>value</span>
      <button onClick=increase>"+"</button>
    </div>
  );
}
```

```tsx
// Shop.auwla
import { QuantityPicker } from './QuantityPicker.auwla';

export function Shop() {
  let quantity = 1;
  const price = 25;

  function setQuantity(next: number) {
    quantity = Math.max(1, next);
  }

  return (
    <section>
      <QuantityPicker value={quantity} onChange=setQuantity />
      <p>"Total: GH₵ {quantity * price}"</p>
    </section>
  );
}
```

The parent owns `quantity`. The picker shows it and asks the parent to change it.

A child can also assign a prop directly, for example `value = value + 1`. It
then keeps its own value until the parent passes a different one. See
[State and derived values](./state-and-derived.md#changing-a-derived-value).

## Children

Content you put between a component's tags shows where the component writes
`<slot />`. Anything inside `<slot>` is the fallback, shown when the caller passes
nothing:

```tsx
// Button.auwla
export function Button({ onClick }) {
  return (
    <button class="button" onClick=onClick>
      <slot>"Continue"</slot>
    </button>
  );
}
```

```tsx
<Button onClick=save>"Save changes"</Button>
<Button onClick=save />
```

The first button says "Save changes". The second says "Continue".

You can also read the content as a prop called `children`, and place it
yourself: `<div class="body">children</div>`.

## Named slots

A component can have several places for content. Name each one, and mark the
content with `slot="name"`:

```tsx
// Dialog.auwla
export function Dialog() {
  return (
    <section class="dialog">
      <header>
        <slot name="title">"Untitled"</slot>
      </header>
      <div class="body">
        <slot />
      </div>
      <footer>
        <slot name="actions" />
      </footer>
    </section>
  );
}
```

```tsx
// Settings.auwla
import { Dialog } from './Dialog.auwla';

export function Settings() {
  let saved = false;

  function save() {
    saved = true;
  }

  return (
    <Dialog>
      <h2 slot="title">"Settings"</h2>
      <p>saved ? "Saved." : "You have unsaved changes."</p>
      <button slot="actions">"Cancel"</button>
      <button slot="actions" onClick=save>"Save"</button>
    </Dialog>
  );
}
```

The heading goes in the header, both buttons go in the footer in the order you
wrote them, and the unmarked paragraph goes to the default `<slot />`. The `slot`
attribute is removed. It never appears in the page.

Put `slot` on the elements directly inside the component's tag. They can be inside
an `if` or `else` there too.

The content belongs to the caller, so it uses the caller's state: clicking
"Save" updates the paragraph inside the dialog. It uses the caller's styles too.
To style the heading, write the rule in `Settings.auwla`, not in `Dialog.auwla`.

## Passing props through

Collect the props you don't use with `...rest`, and spread them onto an element:

```tsx
export function TextField({ label, ...inputProps }) {
  return (
    <label class="field">
      <span>label</span>
      <input {...inputProps} />
    </label>
  );
}
```

```tsx
<TextField label="Email" type="email" placeholder="you@example.com" />
```

The `<input>` gets `type` and `placeholder`. `label` is used by the component and
isn't passed on.

## Choosing a component at runtime

A variable that holds a component can be used as a tag. Change the variable, and
the component on the page changes:

```tsx
function GridView() {
  return <p>"Grid"</p>;
}

function ListView() {
  return <p>"List"</p>;
}

export function Preview() {
  let View = GridView;

  function showList() {
    View = ListView;
  }

  return (
    <section>
      <View />
      <button onClick=showList>"Show as list"</button>
    </section>
  );
}
```

Components can also live in an object and be used with a dot:

```tsx
// icons.auwla
function Star() {
  return <span>"★"</span>;
}

function Heart() {
  return <span>"♥"</span>;
}

export const Icons = { Star, Heart };
```

```tsx
import { Icons } from './icons.auwla';

export function Toolbar() {
  return (
    <nav>
      <Icons.Star />
      <Icons.Heart />
    </nav>
  );
}
```

## Components that render themselves

A component can use itself, which is handy for trees. Each copy keeps its own
state:

```tsx
type Node = {
  name: string;
  children: Node[];
};

export function Tree({ node }: { node: Node }) {
  let open = true;

  function toggle() {
    open = !open;
  }

  return (
    <li>
      <button onClick=toggle>node.name</button>
      if (open && node.children.length > 0) {
        <ul>
          for (const child of node.children) {
            <Tree key={child.name} node={child} />
          }
        </ul>
      }
    </li>
  );
}
```

## Set the document head from a component

A `<head>` block in component markup contributes `title`, `meta`, and `link`
tags to the document's head. Its values can come from the component's props.

```tsx
type Article = { title: string; summary: string; url: string };

export function ArticlePage({ article }: { article: Article }) {
  return (
    <article>
      <head>
        <title>article.title</title>
        <meta name="description" content={article.summary} />
        <link rel="canonical" href={article.url} />
      </head>
      <h1>article.title</h1>
    </article>
  );
}
```

The title, description and canonical link follow `article`. For these keyed
tags, a deeper component's block takes precedence. When it goes away, the
layout's tag or the original tag from `index.html` comes back. Auwla puts the
active tags in the initial HTML during SSR and updates them in the browser
after navigation. See [Page titles and meta tags](./routing.md#page-titles-and-meta-tags).

## Mistakes the compiler catches

Because a component receives one props object, two easy mistakes would silently
show the wrong thing. Auwla stops the build and tells you how to fix them.

A second parameter is always `undefined`:

```tsx
export function Row(item, suffix) {
  // ...
}
```

```
<Row> is used as a tag, so it receives one props object and its parameters
after the first are always undefined. Write `function Row({ item, suffix })`
to take those props.
```

Showing the props object itself would print `[object Object]`:

```tsx
function Count(value) {
  return <p>value</p>;
}
```

```
`value` is the whole props object of <Count>, so `{value}` shows
"[object Object]". To take the prop named `value`, write
`function Count({ value })`.
```

A function you only call directly, like `items.map(Row)`, isn't used as a tag, so
it can take any parameters you like.
