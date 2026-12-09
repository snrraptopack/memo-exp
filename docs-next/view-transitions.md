# View transitions

`<Transition>` gives a region a name to use in your CSS. Auwla schedules the DOM
change inside the browser's view transition. You choose how the old and new
views move, fade, and overlap.

## Animate navigation

Wrap your route content in `<Transition>` and give it a `change` function.
Mounting the wrapper makes it available to the router.

```auwla
import { Transition, type TransitionLocation } from '@auwla/runtime/transition';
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
      <Transition name="page" change=page>
        <Home route="/" />
        <About route="/about" />
      </Transition>
    </div>
  );
}

<style global>
  :root {
    view-transition-name: none;
  }

  ::view-transition-group(page) {
    animation-duration: 180ms;
  }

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

`name` identifies the captured region in CSS. Use a unique name for each
region you capture at the same time. `<Transition>` renders a `div`, and accepts
`id` and `class` for layout and styling. The example sets the root's capture
name to `none` so the navigation outside the named region stays visible in
the live document.

`change` is a function that receives the old and the new route location in
turn. Auwla animates the region when the two return values differ. Return a
pathname to animate page changes, or include `search` if a query string change
should animate too. Here, a jump to a heading keeps the same pathname.

The router prepares `$routed` data before starting the transition. The
existing [navigation loading state](./routing.md#showing-that-a-page-is-loading)
continues to describe that wait. Browsers that lack the API and people who
prefer reduced motion see the normal route update.

## Give a layout its own animation

Wrap the part of the layout that changes. Have its `change` function return
`undefined` outside the URLs it covers.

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

The innermost eligible region handles the navigation. A transition between
two docs pages uses `docs-article`. A transition from the docs to the home
page uses the app-wide `page` region. Give each name its own CSS.

## Shared-element transitions and pointer events

While a `<Transition>` runs, any single element in the old and new views that
shares a CSS `view-transition-name` automatically morphs between positions—for
example, an active indicator pill sliding down a sidebar list as you switch
pages:

```auwla
for (const page of group.pages) {
  <li>
    <a route-to=page.path>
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

Adding `::view-transition { pointer-events: none; }` prevents the view
transition overlay from blocking clicks while an animation is still finishing.
To coordinate scroll position with a route transition (such as opening the
incoming capture at the top and smoothly restoring its saved offset after the
animation), pair `<Transition>` with a
[`ScrollRestoration` policy](./routing.md#open-at-the-top-then-return-to-the-saved-position).
For animating individual elements as they are removed from `if` blocks or `for`
lists without a view transition, see
[`leave` animations](./conditionals-and-lists.md#animating-an-element-as-it-leaves).

## Animate a local change

Use `createTransition()` to place an explicit update inside a view transition.
Choose the names you want to capture with `names`, or leave it out to capture
all mounted `<Transition>` regions. The example captures a notice when it
appears or leaves.

```auwla
import { createTransition, Transition } from '@auwla/runtime/transition';

export function SaveNotice() {
  let shown = false;
  const transition = createTransition({ names: ['saved-notice'] });

  function toggle() {
    void transition.run(() => {
      shown = !shown;
    });
  }

  return (
    <section>
      <button onClick=toggle>"Toggle notice"</button>
      if (shown) {
        <Transition name="saved-notice">
          <p>"Saved"</p>
        </Transition>
      }
    </section>
  );
}

<style global>
  ::view-transition-new(saved-notice) {
    animation: notice-in 160ms ease-out both;
  }

  ::view-transition-old(saved-notice) {
    animation: notice-in 120ms ease-in reverse both;
  }

  @keyframes notice-in {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
  }
</style>
```

`run` takes a synchronous update and returns a promise that settles when the
DOM update runs. The browser can keep animating the capture afterward. A notice
that's appearing has only a new capture, and a notice that's leaving has only
an old one. The component and its effects follow their usual lifetime.
