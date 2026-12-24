# Components and types

[Universal components](README.md) use PascalCase. The built-in names are
listed in [components.ts](../packages/universal/src/language/components.ts): `View`,
`Text`, `TextInput`, `TextArea`, `ScrollView` and `Image`. Authors can still
define their own components.

## A counter

Something to press is a `View` (or a `Text`) with `onClick`, as a `<div>` with
`onClick` is on the web. The quoted children use [existing JSX+ syntax](../wiki2/syntax.md).

```tsx
export function Counter() {
  let count = 0
  const double = count * 2

  function increment() {
    count++
  }

  return (
    <View>
      <Text>"Count {count}"</Text>
      <Text>"Double {double}"</Text>
      <View class="increment" onClick={increment} disabled={count >= 3}>
        <Text>"Increment"</Text>
      </View>
    </View>
  )
}
```

One click changes both labels. The third leaves the labels at 3 and 6 and
disables the control. A fourth has no effect. A tap on a native host is the
same click.

## Proposed types

These types describe the props an editor would suggest. The names are local
to this sketch. App authors would write only the markup above.

```ts
// What View, Text, ScrollView and Image all take: the events, with what a handler receives on the
// web, and what an element is.
interface ShownProps<Element> {
  id?: string
  ref?: Element
  class?: string
  // Inline styles, for what changes too often for a class.
  style?: string
  // What a screen reader says of it.
  role?: string
  'aria-label'?: string
  'aria-hidden'?: boolean
  'aria-checked'?: boolean | 'mixed'
  'aria-selected'?: boolean
  'aria-expanded'?: boolean
  onClick?: (event: MouseEvent) => void
  onPointerDown?: (event: PointerEvent) => void
  onPointerMove?: (event: PointerEvent) => void
  onPointerUp?: (event: PointerEvent) => void
  onPointerCancel?: (event: PointerEvent) => void
  // A finger held down, or the mouse's other button.
  onContextMenu?: (event: MouseEvent) => void
  onAnimationEnd?: (event: AnimationEvent) => void
  onTransitionEnd?: (event: TransitionEvent) => void
  // Stops the events, and marks the element aria-disabled.
  disabled?: boolean
}

// What both text fields take beside their text.
interface FieldProps {
  id?: string
  'aria-label'?: string
  value?: string
  onChangeText?: (text: string) => void
  placeholder?: string
  maxLength?: number
  readOnly?: boolean
  disabled?: boolean
  onFocus?: (event: FocusEvent) => void
  onBlur?: (event: FocusEvent) => void
  class?: string
}

interface UniversalComponentProps<Child> {
  View: ShownProps<HTMLDivElement> & {
    children?: Child
  }
  Text: ShownProps<HTMLSpanElement> & {
    // Words, and other Texts among them.
    children?: Child
    // Cut after so many lines, with an ellipsis.
    maxLines?: number
  }
  TextInput: FieldProps & {
    type?: 'text' | 'password' | 'email' | 'number' | 'tel' | 'search'
    enterKeyHint?: 'done' | 'go' | 'next' | 'search' | 'send'
    onSubmit?: () => void
  }
  TextArea: FieldProps
  ScrollView: ShownProps<HTMLDivElement> & {
    children?: Child
    // Its children side by side, scrolling sideways.
    horizontal?: boolean
    onScroll?: (event: Event) => void
    onScrollEnd?: (event: Event) => void
  }
  Image: ShownProps<HTMLImageElement> & {
    src: string
    alt: string
    fit?: 'fill' | 'contain' | 'cover'
    onLoad?: (event: Event) => void
    onError?: (event: Event) => void
  }
}

// Written only inside a <head>: the window's menus.
interface UniversalHeadProps<Child> {
  Menu: {
    label: string
    children?: Child
  }
  MenuItem: {
    label: string
    shortcut?: string
    disabled?: boolean
    onSelect: () => void
  }
}
```

`TextInput` is one line of text. The author keeps the text in their own state:
`value` shows it and `onChangeText` receives each edit, so
`value={draft} onChangeText={(text) => { draft = text; }}` keeps them in step,
and setting `draft = ''` clears the input. Enter calls `onSubmit`. `TextArea`
is several lines, kept the same way: it grows with its text up to the
`max-height` of its class, and Enter starts a new line. A
`ScrollView`'s content scrolls once it is taller than the view, so give it a
height in its class. `style` sets inline styles for what changes too
often for a class, such as a progress bar's `width: 40%`.

The web build writes each component with only the props a module uses, so a
`<View class="row">` costs no more than its `<div>`. A tag with `{...props}`
may have any, so it gets them all, and so does the type checker.

`Image` shows a picture. Import the file (`import kyoto from './kyoto.jpg'`)
and pass what the bundler gives as `src`: a URL the web build serves, or the
picture inlined into a Lynx bundle. `alt` is required: it is what a screen
reader says, and `""` marks a decoration. `fit` is how the picture fills the
box its class sizes: `fill` stretches it (the default on both hosts), `contain`
shows all of it and `cover` fills the box, cropping the rest. Give it a size in
its class; a native image has none until its picture loads.

## Events

`View`, `Text`, `ScrollView` and `Image` take the web's pointer events:
`onClick`, `onContextMenu`, `onPointerDown`, `onPointerMove`, `onPointerUp` and
`onPointerCancel`; and `onAnimationEnd` and `onTransitionEnd`. A `ScrollView`
also takes `onScroll` and `onScrollEnd`, and an `Image` `onLoad` and `onError`.
The text fields take `onFocus` and `onBlur`. A handler is written as for a `<div>`, and receives an
event shaped like the web's on every host:

```tsx
<View class="card" onClick={open}>
  <Text>place.name</Text>
  <View class="remove" onClick={(event) => {
    // The card's onClick does not run for this press.
    event.stopPropagation();
    remove(place.id);
  }}>
    <Text>"✕"</Text>
  </View>
</View>
```

- On the web, each built-in hands the handler to its element: the browser's
  own `MouseEvent` or `PointerEvent` arrives.
- On a native host, the renderer turns the host's event into the same shape
  ([Lynx](lynx.md#events)): `type`, `target`, `currentTarget`, the pointer's
  `clientX`/`clientY`/`pageX`/`pageY`, `pointerId`, `pointerType`,
  `timeStamp`, `preventDefault()` and `stopPropagation()`. The host's own event
  is `event.nativeEvent`.
- Pointer events bubble, as on the web: a press on a `Text` inside a `View`
  reaches the text's handler, then the view's, until one calls
  `stopPropagation()`. The others, such as `scroll` and `load`, stay at their
  element.
- `disabled` stops a built-in's events, and those of the elements around it
  for a press that began on it. On the web the element is marked
  `aria-disabled="true"`, which a screen reader announces and a style selects.

A `<div>` with `onClick` is not a `<button>` on the web: it takes no keyboard
focus and has no button role. Give a press that needs them its own
component, or a real `<button>` in web-only markup.

## Links

Links between pages are Auwla's own `<a route-to>`, the same element a web
app writes; there is no link built-in. The router fills in `href` and marks
the current page's link with `aria-current="page"`:

```tsx
<a class="channel" route-to={{ path: '/channels/:id', params: { id: channel.id } }}>
  <Text>channel.name</Text>
</a>
```

On the web it is the browser's `<a>`. On a native host it is a view that
follows its `href` when pressed ([Lynx](lynx.md#routing)), so it takes the
pointer events too, and an `onClick` that calls `preventDefault()` keeps the
page where it is. Text inside it goes in a `Text`, as anywhere else.

## Window menus

A `<head>` can hold the window's menus. Like the title, they belong to the
component that declares them, follow what they read, and go when it goes.

```tsx
<head>
  <title>"{left} left · Todos"</title>
  <Menu label="Places">
    <MenuItem label="Remove visited" disabled={visited === 0} onSelect={removeVisited} />
    <MenuItem label="Start over" shortcut="CmdOrCtrl+R" onSelect={startOver} />
  </Menu>
</head>
```

- Every build compiles `Menu` and `MenuItem` to the `<menu>` and `<menuitem>`
  a `<head>` holds as window menus ([head](../wiki/compiler/head.md#window-menus)).
  Menus of the same label combine, so a layout's and a page's File items show
  in one File menu. A nested `Menu` is a submenu.
- `shortcut` is an accelerator: `CmdOrCtrl+N` is Ctrl+N on Windows and Linux
  and Cmd+N on macOS.
- A browser has no window menu, so the web leaves them out. The Lynx desktop
  host builds the window's menu bar from them, and a click runs `onSelect`
  ([Lynx](lynx.md#window-menus)). Lynx Explorer shows none.
- Each language passes the two names to JSX+ as element components
  (`createAuwlaSource`'s `elementComponents`), so the compiler's checks read
  them as the elements the build compiles. Only the type checker sees them as
  components, with each prop typed.

The compiler stops a window menu it can't show:

| Code | When | Fix |
| --- | --- | --- |
| AW-H004 | A `Menu` or `MenuItem` has no `label`. | Add the label: the menu's name in the menu bar, or the item's words. |
| AW-H005 | A `Menu` holds something other than `MenuItem`s and `Menu`s, or a `MenuItem` has content. | Use `<MenuItem label="…" />` for an item and a nested `<Menu label="…">` for a submenu. |

`Child` is supplied by the target. The [current browser types](../packages/compiler/src/jsx-types.ts)
include DOM nodes in `JSX.Child`. A native project should be able to check
this interface without loading the DOM types.

Start with a single string or number in a label. Rich text, multiple text
children and formatting remain open.

## Styling

Built-ins are styled the way Auwla styles any markup: a component's
`<style>` block and the `class` prop ([styling](../wiki2/styling.md)). A
local style reaches a built-in as it reaches a `<div>`, and class
conditions, file-level styles, `@use` and `<style global>` keep their
meaning.

```tsx
export function Row({ done }: { done: boolean }) {
  <style>
    .row { padding: 10px; }
    .row.done .title { text-decoration: line-through; }
    .remove[aria-disabled="true"] { opacity: 0.5; }
  </style>

  return (
    <View class={done ? "row done" : "row"}>
      <Text class="title">"Buy milk"</Text>
    </View>
  );
}
```

JSX+ marks the built-ins as host components (`createAuwlaSource`'s
`hostComponents`, [style scopes](../wiki2/spec/style-scopes.md)): each
resolved built-in tag gets the scope attributes of its component and file.
The web definitions pass `class` and those attributes to the element they
render. A native renderer receives them in the template and translates them
for its host ([Lynx](lynx.md#styles)). An imported or local component with a
built-in's name is the author's own component and gets no scope attribute.

Use properties both hosts support, such as flex layout, padding, margin,
borders, colors, font size, border radius, shadows (`box-shadow`), linear
gradients (`background-image`) and absolute positioning inside a relative
view. `[aria-disabled="true"]` selects a disabled `View` or `Text`, and
`:disabled` a disabled `TextInput`, on both. A
global `body` rule styles the page behind the app; write `html, body` with
`height: 100%` for an app as tall as the window.

## Existing names

Lowercase tags keep the [current web element types](../packages/compiler/src/jsx/dom-types.ts).
For example, `<svg><text>"Map"</text></svg>` still draws an SVG label.
Capitalization makes that distinction explicit in the source.

### Rules for the web prototype

| Source | Meaning |
| --- | --- |
| `<View />` with no local binding | Auwla's built-in container |
| `<Text>"Map"</Text>` with no local binding | Auwla's built-in label |
| `<Text />` after `import { Text } from './ui'` | The imported component and its own props |
| `<View />` inside a function with a parameter named `View` | The parameter, with normal type checking |
| `<UI.Text />` | The component on `UI` |
| `new Text("Map")` in browser code | The DOM constructor, subject to normal JavaScript scope |

Only listed names in component tag position get the built-in fallback.
Local declarations and imports win even when their props are invalid.
Report that error against the author's component. An unknown name such as
`<Veiw />` keeps the usual missing-name diagnostic.

The browser already defines `Text`. The built-in meaning applies only to
markup, so `new Text("Map")` still uses the browser constructor. A project
opts in at the build entry. The generated TSX carries the prop types and the
source origin. The universal mapper uses the same component definitions
for prop diagnostics and attribute completion. Configure the mapper through
`contentMappers` in the project's TypeScript settings.
