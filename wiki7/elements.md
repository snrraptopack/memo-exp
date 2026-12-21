# Components and types

[Universal components](README.md) use PascalCase. The built-in names are
listed in [components.ts](../packages/universal/src/components.ts): `View`,
`Text`, `Pressable`, `TextInput` and `ScrollView`. Authors can still define
their own components.

## A counter

This draft uses `Pressable` and `onPress` to explore activation. Both names
are provisional. The quoted children use [existing JSX+ syntax](../wiki2/syntax.md).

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
      <Pressable onPress={increment} disabled={count >= 3}>
        <Text>"Increment"</Text>
      </Pressable>
    </View>
  )
}
```

One activation changes both labels. The third activation leaves the labels
at 3 and 6 and disables the control. A fourth activation has no effect.
This should hold for a tap, a mouse click or keyboard activation on a host
that supports it.

## Proposed types

These types describe the props an editor would suggest. The names are local
to this sketch. App authors would write only the markup above.

```ts
interface UniversalComponentProps<Child> {
  View: {
    children?: Child
    style?: string
    class?: string
  }
  Text: {
    children?: string | number
    class?: string
  }
  Pressable: {
    children: Child
    onPress: () => void
    disabled?: boolean
    class?: string
  }
  TextInput: {
    value?: string
    placeholder?: string
    onChangeText?: (text: string) => void
    onSubmit?: () => void
    class?: string
  }
  ScrollView: {
    children?: Child
    class?: string
  }
  Image: {
    src: string
    alt: string
    fit?: 'fill' | 'contain' | 'cover'
    class?: string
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
and setting `draft = ''` clears the input. Enter calls `onSubmit`. A
`ScrollView`'s content scrolls once it is taller than the view, so give it a
height in its class. `View`'s `style` sets inline styles for what changes too
often for a class, such as a progress bar's `width: 40%`.

`Image` shows a picture. Import the file (`import kyoto from './kyoto.jpg'`)
and pass what the bundler gives as `src`: a URL the web build serves, or the
picture inlined into a Lynx bundle. `alt` is required: it is what a screen
reader says, and `""` marks a decoration. `fit` is how the picture fills the
box its class sizes: `fill` stretches it (the default on both hosts), `contain`
shows all of it and `cover` fills the box, cropping the rest. Give it a size in
its class; a native image has none until its picture loads.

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

`Child` is supplied by the target. The [current browser types](../packages/compiler/src/jsx-types.ts)
include DOM nodes in `JSX.Child`. A native project should be able to check
this interface without loading the DOM types.

Start with a single string or number in a label. Rich text, multiple text
children and formatting remain open. In this example the label supplies
the accessible name. Each renderer preserves the button role, disabled state,
focus behavior and one activation per action.

The callback needs no platform event object. Passing a DOM mouse event or
a Lynx touch event into shared code would bind the author to that host.
Decide what extra information to expose when a concrete gesture needs it.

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
    .remove:disabled { opacity: 0.5; }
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
view. `:disabled` selects a disabled `Pressable` or `TextInput` on both. A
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
