# Motion

How things move in a native app: from page to page, as they appear, and as they leave.

## From page to page

**On Android this is done for you.** The next page slides in from the side as soon as it
is drawn. Going back, it comes from the other side. Only the part that changes moves, so a bar that is the
same on both pages stays still.

- Links in a `<nav>`, such as the tabs at the bottom, show their page at once, without motion. For a menu that is not
  a `<nav>`, write `role="navigation"` on what holds the links.
- Going back also finds your lists where you left them.
- A link to the page you just came from, such as a "‹" at the top, goes back to it. So the phone's back
  button never returns to a page the person has already left.
- Someone who turned animations off for their whole phone sees none here either.
- The desktop shows the next page at once, as desktop apps do.

In the browser nothing changes. There, use
[`<Transition>`](../../docs-next/view-transitions.md) as usual. Wrapping your routes in
`<Transition change=…>` works on both: the browser runs your View Transitions, and Android keeps its own
page motion and kept pages automatically (since native hosts have no `document.startViewTransition`).

## With CSS

`transition`, `animation` and `@keyframes` work as on the web:

```css
.card {
  transition: background-color 150ms ease;
}
```

`@keyframes` goes in a `<style global>` block, as in any Auwla app.

## From code

`animate()` works on any element, as on the web. An event's `currentTarget` is the element:

```auwla
<View
  class="heart"
  onClick={(event) => {
    event.currentTarget.animate({ transform: ['scale(1)', 'scale(1.3)', 'scale(1)'] }, 250);
  }}
>
  <Text>"❤️"</Text>
</View>
```

It gives back an animation with `finished`, `cancel()`, `pause()`, `play()` and `onfinish`. An element
runs one animation at a time.

## As something leaves

[`leave`](../../docs-next/conditionals-and-lists.md#animating-an-element-as-it-leaves) keeps an element until
it has gone, with a class or a function:

```auwla
function fadeOut(element: Element) {
  return element.animate({ opacity: [1, 0] }, 150).finished;
}

for (const note of notes) {
  <View key={note.id} leave=fadeOut>
    <Text>note.text</Text>
  </View>
}
```

## Not yet

- In-page View Transitions (`createTransition().run(…)` and `::view-transition-*` CSS) apply their update
  immediately without motion in a native app, and `::view-transition-*` rules are stripped from the native
  CSS bundle. For in-page motion that works on both web and mobile, use CSS `transition`, `@keyframes`,
  `element.animate()`, or `leave`.
- `@starting-style` does nothing. For something that fades in, use a `@keyframes` animation.
