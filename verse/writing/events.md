# Events

What a person does to your app arrives as the web's own events, on every target.

| On | You can use |
| --- | --- |
| `View`, `Text`, `ScrollView`, `Image` | `onClick`, `onContextMenu`, `onPointerDown`, `onPointerMove`, `onPointerUp`, `onPointerCancel`, `onAnimationEnd`, `onTransitionEnd` |
| `ScrollView` | also `onScroll` and `onScrollEnd` |
| `Image` | also `onLoad` and `onError` |
| `TextInput`, `TextArea` | `onChangeText`, `onFocus`, `onBlur`; `TextInput` also `onSubmit` |

## Pressing something

`onClick` works on any `View`, `Text` or `Image`: there is no separate button. Add [`role="button"`](./accessibility.md), so a screen reader and a keyboard know it is one.

```auwla
<View class="button" role="button" disabled={sending} onClick={send}>
  <Text>"Send"</Text>
</View>
```

`disabled` stops the events. Style it with `.button[aria-disabled="true"]`.

## A long press

For a **long press**, use `onContextMenu`. On a phone it is a finger held down; in a desktop browser it
is the right mouse button. In a browser, call `event.preventDefault()` in it, or the browser's own menu
opens too.

## Dragging and swiping

Follow the pointer events. One small function does it for every target: [Drag and swipe](./web-first.md#drag-and-swipe).
