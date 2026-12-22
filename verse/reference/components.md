# Every prop

## On `View`, `Text`, `ScrollView` and `Image`

| Prop | What it is |
| --- | --- |
| `class` | the classes from your `<style>` blocks |
| `style` | inline styles, as a text |
| `id` | the element's id |
| `ref` | [the element itself](../writing/components.md#reach-an-element) |
| `disabled` | stops the events, and sets `aria-disabled` |
| `role`, `aria-label`, `aria-hidden`, `aria-checked`, `aria-selected`, `aria-expanded` | what [a screen reader](../writing/accessibility.md) says |
| `onClick`, `onContextMenu` | a press, and a long one |
| `onPointerDown`, `onPointerMove`, `onPointerUp`, `onPointerCancel` | a finger or the mouse |
| `onAnimationEnd`, `onTransitionEnd` | a CSS animation or transition has ended |

## `View`

Its children, of any kind but words.

## `Text`

| Prop | What it is |
| --- | --- |
| `maxLines` | the most lines it shows |

Its children are words, and other `Text`s.

## `ScrollView`

| Prop | What it is |
| --- | --- |
| `horizontal` | scrolls sideways |
| `virtualize` | a phone draws only the rows near the screen ([long lists](../writing/components.md#long-lists)) |
| `onScroll`, `onScrollEnd` | it moves, and it has stopped. Read `event.currentTarget.scrollTop`. |

## `Image`

| Prop | What it is |
| --- | --- |
| `src` | the picture. Required. |
| `alt` | what it shows, or `""`. Required. |
| `fit` | `fill` (the default), `contain` or `cover` |
| `onLoad`, `onError` | it has loaded, or it could not |

## `<svg>`

[Icons and drawings](../writing/components.md#icons-and-drawings). It takes what `View` does, and the attributes and
shapes of SVG.

## `TextInput` and `TextArea`

| Prop | What it is |
| --- | --- |
| `value` | the text shown |
| `onChangeText` | gets the new text at each edit |
| `placeholder` | the hint in an empty field |
| `maxLength`, `readOnly`, `disabled` | as in HTML |
| `onFocus`, `onBlur` | the field gets the keyboard, or loses it |
| `class`, `id`, `ref`, `aria-label` | as above |

`TextInput` also has:

| Prop | What it is |
| --- | --- |
| `type` | `text` (the default), `password`, `email`, `number`, `tel` or `search` |
| `enterKeyHint` | `done`, `go`, `next`, `search` or `send` |
| `onSubmit` | the person pressed Enter |

## `Menu` and `MenuItem`

Only in a `<head>`, for [the desktop window](../running/desktop.md).

| Prop | What it is |
| --- | --- |
| `label` | what it says. Required on both. |
| `shortcut` | `CmdOrCtrl+N` |
| `disabled` | greyed |
| `onSelect` | the person chose it. Required on `MenuItem`. |
