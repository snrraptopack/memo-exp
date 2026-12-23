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
| `Video` | `<video>` | [films](./video-and-web-pages.md) |
| `WebView` | `<iframe>` | [a web page inside the app](./video-and-web-pages.md#a-web-page) |
| `Dialog` | `<dialog>` | [questions and sheets over the page](./dialogs.md) |
| `<svg>` | itself | [icons and drawings](#icons-and-drawings) |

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

## Pull to refresh

```auwla
<ScrollView class="list" onRefresh={() => loadRooms()}>
```

On a phone, pulling the content down at its top runs `onRefresh`, and a ring turns until what it returns is
done: return the promise, or make the function `async`.

Nothing is pulled in a browser or on the desktop, so `onRefresh` never runs there. If people need it there too,
add a button.

It can be pulled only while the list stands at its top.

## Pages to swipe between

With `pages`, each child is as wide as the `ScrollView`, and people swipe from one to the next:

```auwla
let page = 0;

<ScrollView class="slides" pages page={page} onPageChange={(now) => { page = now; }}>
  <Welcome />
  <HowItWorks />
  <Start />
</ScrollView>
<View onClick={() => { page++; }}><Text>"Next"</Text></View>
```

- `page` is the one to show, from 0. Change it and the pages move. `onPageChange` gets the one the person
  swiped to. You can leave both out.
- Give it a height. Every child becomes that tall.
- A swipe goes one page on, however hard it is, and always ends on a whole page.
- `onPageChange` runs once the page has come to rest, not on the way there.
- For dots, show one for each page and light the one `page` names: [Slides.auwla](../../examples/parts/src/parts/Slides.auwla).
- Write `pages` as it is. It can't be turned on and off with a value, and it does not go with `virtualize`.

## Long lists

```auwla
<ScrollView class="list" virtualize>
  <Text class="title">"Journal"</Text>
  for (const day of days) {
    <DayRow key={day.date} day={day} />
  }
</ScrollView>
```

With `virtualize`, a phone and the desktop draw only the rows near the screen. In a browser it changes nothing.

- **Each direct child is one row**: here the title, and each `DayRow`. A `View` around the whole `for` would be
  one very tall row, and nothing would be gained.
- A row keeps its state while it is off the screen, such as a half-typed text.
- When rows are added above, the ones being read stay where they are.
- `scrollIntoView`, `scrollTo` and `onScroll` work. `scrollHeight` is a guess until all the rows have been
  drawn once.
- Write it as it is. It can't be turned on and off with a value.
- Auwla still makes every row, though they are not drawn. For thousands, load them in parts as well.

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

## Icons and drawings

Write `<svg>` as on the web. Most icon sets give you one to copy, such as [Lucide](https://lucide.dev):

```auwla
<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
  <path d="M5 12h14" />
  <path d="M12 5v14" />
</svg>

<style>
  .icon { width: 24px; height: 24px; color: var(--accent); }
</style>
```

It stays sharp at any size. `currentColor` is the `color` of the `<svg>`, so an icon can follow your light and
dark looks. Shapes can come from components, conditions and lists, and their values can change.

In a native app Lynx draws the whole `<svg>` as one picture, so:

- **Color shapes with attributes** (`fill="red"`, or `currentColor`). A `<style>` reaches the `<svg>`, but not
  the shapes in it, and neither does `var(--accent)`.
- Put `onClick` on the `<svg>`, or on a `View` around it. A shape takes no events.
- Give it a size, in its class or with `width` and `height`.
- An `Image` can't show an `.svg` file on a phone. Copy the drawing into a component instead.

## Reach an element

`ref` gives you the element itself, as on the web. `scrollIntoView` moves the `ScrollView` around it
until it shows:

```auwla
let last: HTMLDivElement | undefined;

<View ref=last>…</View>
<View onClick={() => last?.scrollIntoView({ behavior: 'smooth', block: 'end' })}>…</View>
```

A `ref` element also has `scrollTo`, `scrollTop`, `scrollLeft`, `animate` and `querySelector`, and what you know from the DOM to
change it with: `classList`, `dataset`, `toggleAttribute`, `textContent`, `append`, `before`, `replaceWith`. What a timer or an
answer from the server changes shows with the next frame, as in a browser.

### Where an element is

`getBoundingClientRect()` says where an element is on the screen, and `offsetWidth` and `offsetHeight` how large it is. In a native
app that is **as it was last shown**. A browser first works out what you have just changed; a native app does not.

```ts
// Not like this: it is as tall as before the text went in.
note.textContent = message;
const { height } = note.getBoundingClientRect();
```

```ts
// Like this: the next frame but one knows the new height.
note.textContent = message;
requestAnimationFrame(() => requestAnimationFrame(() => {
  const { height } = note.getBoundingClientRect();
}));
```
