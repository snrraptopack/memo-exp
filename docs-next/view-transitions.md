# Transitions and animations

Auwla gives you two built-in animation primitives—**view transitions**
(`<Transition>` and `createTransition()`) for region and route swaps, and
**exit animations** (`leave`) for individual elements leaving the DOM—on top of
ordinary CSS transitions and `@starting-style`.

## Choosing the right tool

Pick **one** mechanism per interaction rather than stacking them on the same
elements:

| Interaction | Use | Why |
| --- | --- | --- |
| Route navigation (`/` → `/docs/...`) | `<Transition name="page" change=…>` | Runs automatically after `$routed` data settles. |
| Switching tabs, panels, or filtering a card grid | `<Transition>` + `createTransition({ names })` | Cross-fades the whole region cleanly without leaving old cards occupying grid cells. |
| Modals, drawers, toasts, or deleting a list item | `leave="closing"` or `leave=fadeOut` | Animates the element out in place with no browser top-layer snapshot and no sticky-header z-index issues. |
| Hover, focus, or property changes on a mounted element | Plain CSS `transition` / `@starting-style` | Zero JS overhead. |

## Animating an element as it leaves (`leave`)

An element can animate as it appears with plain CSS (`@starting-style` or a
keyframe animation). When an `if` branch closes or a `for` row is removed,
though, the element is normally removed immediately before an exit animation can
run. Put `leave` on the root element of that branch or row to keep it in place
until its exit animation finishes.

With a CSS class, Auwla adds the class as the element leaves and removes the
element once the animations and transitions started by that class end:

```auwla
if (drawerOpen) {
  <aside class="drawer" leave="closing">
    <p>"Store chat"</p>
  </aside>
}

<style>
  .closing {
    animation: drawer-out 180ms ease forwards;
  }
</style>

<style global>
  @keyframes drawer-out {
    to {
      opacity: 0;
      transform: translateX(16px);
    }
  }
</style>
```

With a function, the element stays until the returned Promise settles (for
example with the Web Animations API `element.animate(...).finished` or an
animation library):

```auwla
function fadeOut(element: Element) {
  return element.animate({ opacity: [1, 0] }, 200).finished;
}

export function Notes({ notes }: { notes: Note[] }) {
  return (
    <ul>
      for (const note of notes) {
        <li key={note.id} leave=fadeOut>note.text</li>
      }
    </ul>
  );
}
```

While an element is leaving:

- It is marked `inert`, so it cannot be clicked or focused.
- Effects and cleanups inside it have already run, and sibling rows or alternate
  `if` branches update immediately.
- Already-running or infinite animations inside it (such as a spinner) are not
  waited for, and a 5-second safety limit ensures a broken animation cannot stick
  on screen.
- If the class starts no animation (for example under
  `prefers-reduced-motion: reduce`), the element is removed immediately.

See also [Conditionals and lists](./conditionals-and-lists.md#animating-an-element-as-it-leaves).

## Route view transitions (`<Transition>`)

Wrap your route content in `<Transition>`, say when the page changes, and pick
a look:

```auwla
import { Transition, type TransitionLocation } from '@auwla/runtime/transition';
import '@auwla/runtime/transitions.css';
import { Home, About } from './pages.auwla';

function page(location: TransitionLocation) {
  return location.pathname;
}

export function App() {
  return (
    <div>
      <nav>
        <a route-to="/">"Home"</a>
        <a route-to="/about">"About"</a>
      </nav>
      <Transition name="page" look="slide" change=page>
        <Home route="/" />
        <About route="/about" />
      </Transition>
    </div>
  );
}

<style global>
  /* Only the region moves. Everything around it stays live. */
  :root {
    view-transition-name: none;
  }

  /* Links work while a page is still moving. */
  ::view-transition {
    pointer-events: none;
  }
</style>
```

`transitions.css` has four looks:

| `look` | How the new page comes | Going back |
| --- | --- | --- |
| `fade` | The old page fades into the new one. What both have, such as a colored header, stays still. | The same. |
| `slide` | Both move a little to the left as they fade, as between Android's pages. | They move to the right. |
| `push` | From the right edge, over the old page, as between an iPhone's pages. | The page leaves to the right, and the one below appears. |
| `rise` | From below, for something that opens over the page. | It sinks again. |

In a wide window, a region that is only a column stays one: the pages of `slide`
and `push` are cut off at its left and right edge.

The router tells the look which way a navigation goes. The browser's back
button goes back, and so does a link to the page you just came from.

`name` identifies the captured region in CSS. Use a unique name for each region
you capture at the same time. `<Transition>` renders a `div`, and accepts `id`
and `class` for layout and styling.

`change` receives the old and new route location in turn. Auwla animates the
region when the two return values differ. Return `location.pathname` to animate
page changes, or include `location.search` if query string changes should
animate too.

The router prepares `$routed` data before starting the transition. The existing
[navigation loading state](./routing.md#showing-that-a-page-is-loading)
continues to describe that wait. Browsers that lack the API and people who
prefer reduced motion see the normal route update.

### Change a look

Your own rules for the region's name come on top of the look. Put them in a file
or a `<style global>` that loads after `transitions.css`:

```css
/* The same slide, slower. */
::view-transition-old(page) { animation-duration: 200ms; }
::view-transition-new(page) { animation-duration: 500ms; }
```

`rise` has a whole animation of its own for the way back, so change that one
where it is asked for:

```css
:root:active-view-transition-type(back)::view-transition-old(page) {
  animation-duration: 400ms;
}
```

### Tabs go left and right

Tabs lie beside one another. The one to the left should come in from the left,
even when it was never visited before. Give `types` a function that says which
way a change goes:

```auwla
const tabs = ['/', '/bike', '/map'];

function way(from: TransitionLocation, to: TransitionLocation) {
  return tabs.indexOf(to.pathname) > tabs.indexOf(from.pathname) ? 'forward' : 'back';
}

<Transition name="page" look="slide" change=page types=way>
  <HomePage route="/" />
  <BikePage route="/bike" />
  <MapPage route="/map" />
</Transition>
```

What `types` returns takes the place of the router's `forward`, `back` or
`replace`. It can be any word, or a list of words, that your CSS asks for with
`:active-view-transition-type(…)`.

## Write a look of your own

Without `look`, or with a name of your own, your CSS says how the pages move.
`<Transition>` gives the region its `view-transition-name` only while a
transition runs and clears it afterward. Auwla makes the DOM change inside the
browser's `document.startViewTransition()`:

```auwla
<Transition name="page" change=page>
  <Home route="/" />
  <About route="/about" />
</Transition>

<style global>
  ::view-transition-old(page) {
    animation: away 120ms ease-in both;
  }

  ::view-transition-new(page) {
    animation: enter 180ms ease-out both;
  }

  @keyframes away {
    to {
      opacity: 0;
    }
  }

  @keyframes enter {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
</style>
```

Here the old page is gone before the new one is all there, so for a moment you see
what is behind them. On pages with a colored header that looks like a flash. Use
`look="fade"` for those, or keep the header outside the region.

To use one look for several regions, name it: `look="lift"` is
`::view-transition-old(.lift)` and `::view-transition-new(.lift)` in CSS.

## Give a layout its own animation

Wrap the part of the layout that changes. Have its `change` function return
`undefined` outside the URLs it covers:

```auwla
function docsPage(location: TransitionLocation) {
  const path = location.pathname;
  if (path === '/docs' || path.startsWith('/docs/')) {
    return path;
  }
}

<Transition name="docs-article" change=docsPage>
  <DocArticle />
</Transition>
```

The innermost eligible region handles the navigation. A transition between two
docs pages uses `docs-article`. A transition from the docs to the home page uses
the app-wide `page` region. Give each name its own CSS.

## Shared-element transitions and pointer events

While a `<Transition>` runs, any single element in the old and new views that
shares a CSS `view-transition-name` automatically morphs between positions—for
example, an active indicator pill sliding down a sidebar list as you switch
pages:

```auwla
for (const page of group.pages) {
  <li>
    <a href={page.path}>
      if (current === page.path) {
        <span class="current-mark" aria-hidden="true" />
      }
      page.title
    </a>
  </li>
}

<style global>
  .current-mark {
    view-transition-name: current-nav;
  }

  ::view-transition {
    /* Let clicks pass through while the animation is finishing. */
    pointer-events: none;
  }

  ::view-transition-group(current-nav) {
    animation-duration: 220ms;
    animation-timing-function: ease;
  }
</style>
```

To coordinate scroll position with a route transition (such as opening the
incoming capture at the top and smoothly restoring its saved offset after the
animation), pair `<Transition>` with a
[`ScrollRestoration` policy](./routing.md#open-at-the-top-then-return-to-the-saved-position).

## Animate a local change (`createTransition`)

Use `createTransition()` to place an explicit state update—such as switching
category tabs or filtering a grid—inside a view transition. Pass `names` so only
that region is captured (omitting `names` captures all mounted `<Transition>`
regions):

```auwla
import { createTransition, Transition } from '@auwla/runtime/transition';

export function Catalog({ items }: { items: Item[] }) {
  let category = 'All';
  const gridTransition = createTransition({ names: ['catalog-grid'] });

  const visible = items.filter((item) => category === 'All' || item.category === category);

  function selectCategory(next: string) {
    if (next === category) return;
    void gridTransition.run(() => {
      category = next;
    });
  }

  return (
    <section>
      <div class="tabs">
        <button type="button" @click={selectCategory('All')}>"All"</button>
        <button type="button" @click={selectCategory('Ceramics')}>"Ceramics"</button>
      </div>
      <Transition name="catalog-grid">
        <div class="grid">
          for (const item of visible) {
            <article key={item.id}>item.name</article>
          }
        </div>
      </Transition>
    </section>
  );
}
```

`run` takes a synchronous update and returns a promise that settles when the DOM
update runs. The browser can keep animating the capture afterward. A region
that's appearing has only a new capture, and a region that's leaving has only an
old one. The component and its effects follow their usual lifetime.

## Common pitfalls with view transitions

1. **Sticky navbars going beneath transitioning content.** The browser's
   `::view-transition` layer renders in the **top layer**, above `position: sticky`
   and above any `z-index` in the normal document. That applies to both
   `<Transition name="page">` route transitions and inline `view-transition-name`
   elements (like product photos or banners): while a transition runs, any
   scrolled-past content inside a named transition group paints **over** a sticky
   header that has no `view-transition-name` of its own. Give your sticky header
   its own `view-transition-name` and lift its group above the page groups:
   ```css
   header.bar { view-transition-name: app-header; }
   ::view-transition-group(app-header) { z-index: 100; animation: none; }
   ::view-transition-old(app-header), ::view-transition-new(app-header) { animation: none; }
   ```
   Also avoid permanent inline `view-transition-name` on elements that scroll
   behind sticky bars during unrelated local transitions.
2. **Overlapping outer and inner `<Transition>` regions.** When an outer
   `<Transition name="page">` and a nested `<Transition name="store-page">` both
   return `location.pathname` from `change`, navigating between child routes
   triggers *both* transitions at once (snapshotting the shared layout header
   inside `page` while `store-page` also animates). Have the outer `change`
   collapse nested sections (for example returning `'/@' + handle` for any
   `/@handle/...` URL) so only the inner `<Transition>` runs inside that layout.
3. **Changing list keys on filter switches.** Always key `for` rows by their
   stable data ID (`key={item.id}`), never by `key="{filter}-{item.id}"`.
   Changing the key destroys and recreates every DOM node and `<img>`, causing
   visible image flicker during transitions.
4. **CSS entrance animations inside `<Transition>`.** Do not combine
   `opacity: 0` or staggered `animation-delay` CSS entrance animations on cards
   inside a `<Transition>` region. The view transition captures the new snapshot
   while cards are still invisible waiting for their delay, producing a
   double-flash. Let `<Transition>` own the entrance fade instead.
