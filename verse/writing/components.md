# Components

You write these in place of HTML tags. There is nothing to import. Each becomes a normal element in the
browser and a real native view on the desktop and the phone.

| Component | In a browser it is | Use it for |
| --- | --- | --- |
| `View` | `<div>` | boxes and layout, and things to press |
| `Text` | `<span>` | all words |
| `TextInput` | `<input>` | [typing one line](./text-fields.md) |
| `TextArea` | `<textarea>` | [typing several lines](./text-fields.md) |
| `ScrollView` | a scrolling `<div>` | content longer than the screen |
| `Image` | `<img>` | pictures |

[Every prop](../reference/components.md) is in the reference.

## Words

Words always go in a `Text`. Put a `Text` inside a `Text` for the ones that look different:

```auwla
<Text>"Message from " <Text class="name">sender</Text></Text>
```

`maxLines` cuts a long text and ends it with `…`:

```auwla
<Text maxLines={2}>message.text</Text>
```

## Scrolling

```auwla
<ScrollView class="list">
  for (const room of rooms) {
    <RoomRow key={room.id} room={room} />
  }
</ScrollView>
```

A `ScrollView` needs [a height](./styling.md#layout). With `horizontal`, its children stand side by side
and it scrolls sideways.

## Pictures

```auwla
import kyoto from './kyoto.jpg';

<Image class="photo" src={kyoto} alt="A temple in Kyoto" fit="cover" />
```

- `alt` is required: what the picture shows, or `""` for a decoration.
- **Give it a size in its class.** A native picture has none until it has loaded.
- `fit` is how it fills that size: `cover` fills it and crops the rest, `contain` shows all of the
  picture, and `fill`, the default, stretches it.
- An imported picture is inside the app. One from the internet needs the network.

## Reach an element

`ref` gives you the element itself, as on the web. `scrollIntoView` moves the `ScrollView` around it
until it shows:

```auwla
let last: HTMLDivElement | undefined;

<View ref=last>…</View>
<View onClick={() => last?.scrollIntoView({ behavior: 'smooth', block: 'end' })}>…</View>
```

A `ref` element also has `scrollTo`, `scrollTop`, `scrollLeft` and `animate`. In a native app it has no
`querySelector` and no `getBoundingClientRect`.
