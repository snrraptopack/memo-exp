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
- Someone who turned animations off for their whole phone sees none here either. Your own CSS can ask for that with
  `@media (prefers-reduced-motion: reduce)`, on the phone and on the desktop.
- The desktop shows the next page at once, as desktop apps do.

### One motion for the web, the desktop and the phone

To choose the motion yourself, wrap your routes in [`<Transition>`](../../docs-next/view-transitions.md), as in any
Auwla app. What you write there plays in all three places, and takes the place of Android's own:

```auwla
import { Transition, type TransitionLocation } from '@auwla/runtime/transition';
import '@auwla/runtime/transitions.css';

function page(location: TransitionLocation) {
  return location.pathname;
}

<Transition name="page" look="push" change=page>
  <HomePage route="/" />
  <StorePage route="/store/:id" />
</Transition>
```

`slide` looks like Android's pages and `push` like an iPhone's. The
[looks](../../docs-next/view-transitions.md#route-view-transitions-transition), your changes to them and looks of your own
work as on the web. So does [`createTransition()`](../../docs-next/view-transitions.md#animate-a-local-change-createtransition)
for a change within a page.

- **The phone's back button goes back**, so it plays the look the other way around.
- **Your `<Transition>` decides for every page**, those behind a `<nav>` too. Where `change` returns the same for two pages, or
  `undefined`, the next one is there at once.
- **A bar outside `<Transition>` stays over the pages.** It needs no `view-transition-name` for that, but a browser does need it.
- **The old page is the page itself, not a picture of it.** It goes with the end of its animation.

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
<button
  class="heart"
  onClick={(event) => {
    event.currentTarget.animate({ transform: ['scale(1)', 'scale(1.3)', 'scale(1)'] }, 250);
  }}
>
  "❤️"
</button>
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
  <p key={note.id} leave=fadeOut>note.text</p>
}
```

## Not yet

- An element that both pages have, with a `view-transition-name` of its own, does not move from its place in the one to its
  place in the other. It goes with its page.
- `@starting-style` does nothing. For something that fades in, use a `@keyframes` animation.
