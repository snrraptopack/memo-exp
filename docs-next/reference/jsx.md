# JSX attributes reference

Attributes and elements with special meaning in Auwla markup. Everything else is a
normal DOM attribute or property.

## Special attributes

| Attribute | Goes on | Meaning | Guide |
| --- | --- | --- | --- |
| `key` | Rows in a loop, or any element | Identifies a row in a list. Outside a list, a changing key rebuilds the element | [Lists](../conditionals-and-lists.md) |
| `ref` | Elements, components that pass it on | Receives the element | [Refs](../refs.md) |
| `leave` | The root element of a branch or a row | Animates the element before it's removed: a class it gets while leaving (`leave="closing"`), or a function returning a promise (`leave=fadeOut`) | [Conditionals and lists](../conditionals-and-lists.md#animating-an-element-as-it-leaves) |
| `slot="name"` | Children of a component | Sends this child to the component's `<slot name="name">` | [Components](../components.md#named-slots) |
| `suspend` | Elements and components inside a `Group` | Waits for all the data inside before showing | [Data](../data.md#what-shows-while-data-loads) |
| `route="/path"` | Elements and components | Shows only at that path | [Routing](../routing.md) |
| `route-to` | `<a>` | A link to a route | [Routing](../routing.md) |
| `on…` | Elements | An event listener: `onClick`, `onInput`, `onKeyDown`… | [Events](../events.md) |
| `@event.…` | Elements and components (`.auwla`) | Composable event listener and modifiers: `@submit.prevent`, `@input.debounce(300)`, `@click.outside`… | [Event modifiers](../event-modifiers.md) |
| `bind=name` | `<input>`, `<textarea>`, `<select>` (`.auwla`) | Ties the control to a variable, both ways | [Two-way bindings](../bind.md) |

## `<slot>`

Inside a component, `<slot />` shows the content the caller put between the
component's tags. `<slot name="x" />` shows the children marked `slot="x"`. Content
inside `<slot>` is shown when the caller passes nothing. `<slot>` doesn't add an
element to the page.

## Ordinary attributes

- **`class`**, not `className`. A value can include other values:
  `class="card {size}"` in `.auwla`.
- **`style`** takes a string: `style="width: {size}px"`.
- **Boolean attributes**, like `disabled`, `checked` and `hidden`, are set when the
  value is truthy and removed when it's falsy.
- **`aria-*` and `data-*`** are set as attributes, with the value converted to a
  string. `aria-pressed={false}` sets `aria-pressed="false"`.
- **`spellcheck`, `autocorrect`, `translate`, `draggable` and `contentEditable`** take
  `true` or `false`, and you get the word HTML has for it. `spellcheck={false}` turns
  off the red lines, and `translate={false}` sets `translate="no"`.
- **`value` and `checked`** set the element's property, so they stay in sync after the
  user types.
- **`innerHTML`** sets the element's HTML. An element can't have both `innerHTML` and
  children.
- **Spread props** pass every property of an object: `<input {...props} />`.
- **Custom elements**, any tag with a `-`, accept any attribute.

## `.auwla` attribute forms

| Form | Example |
| --- | --- |
| String | `type="email"` |
| String with values | `class="card {size}"` |
| One name | `onClick=save` |
| Parentheses | `disabled=(count === 0)` |
| Braces | `data-id={item.id}` |

See [Writing `.auwla` files](../auwla-files.md#attributes).
