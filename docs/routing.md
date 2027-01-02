# Routing

Routing is part of the markup. Put `route="/path"` on an element or component to
show it only at that path, and `route-to="/path"` on a link to go there. There's
no router to set up.

Routing comes from `@auwla/router`:

```bash
npm install @auwla/router
```

## Routes and links

```tsx
// pages.auwla
export function Home() {
  return <h1>"Welcome"</h1>;
}

export function About() {
  return <h1>"About us"</h1>;
}

export function NotFound() {
  return <h1>"Page not found"</h1>;
}
```

```tsx
// App.auwla
import { Home, About, NotFound } from './pages.auwla';

export function App() {
  return (
    <div>
      <nav>
        <a route-to="/">"Home"</a>
        <a route-to="/about">"About"</a>
      </nav>

      <main>
        <Home route="/" />
        <About route="/about" />
        <NotFound route="/*" route-status={404} />
      </main>
    </div>
  );
}
```

- `route` shows the element or component when the path matches. It works on plain
  elements too: `<p route="/">"Pick a page."</p>`.
- `/*` matches anything no other route matched, which makes it a good "not found"
  page. When several routes could match, the most specific one wins.
- `route-status={404}` makes your server answer with that status when the route
  shows, so search engines don't index the "not found" page. A wildcard alone can't
  say it, because `/docs/*` can be a real page.
- `route-to` on an `<a>` becomes a normal `href`, so links work before scripts load,
  open in new tabs and show the URL on hover. Clicking one changes the page without
  a reload.
- A plain `<a href="/about">` to a page in your app works the same way. `route-to`
  adds checked paths and parameters. Links with `download` or a `target` load the
  usual way.
- A `route-to` link to the page you're on gets `aria-current="page"`, so you can
  style it with `a[aria-current="page"]`. Set `aria-current` yourself to decide it.
- The `nav` stays on the page. Only the parts with a `route` change.

## Path parameters

Put `:name` in a path to capture that part of the URL. Read it from `route.params`:

```tsx
import { route } from '@auwla/router';

function ProductPage() {
  const id = route.params.id;

  return (
    <article>
      <h1>"Product {id}"</h1>
      <a route-to={{ path: '/products/:id', params: { id: Number(id) + 1 } }}>"Next product"</a>
    </article>
  );
}

export function Shop() {
  return (
    <main>
      <ProductPage route="/products/:id" />
    </main>
  );
}
```

For a link with parameters, pass an object to `route-to` with `path` and `params`.
You can add `query` and `hash` too:

```tsx
<a route-to={{ path: '/products/:id', params: { id: 7 }, query: { tab: 'reviews' } }}>
  "Reviews"
</a>
```

When you go from `/products/42` to `/products/43`, `ProductPage` is built again from
scratch, so it starts with fresh state. Parameters are always strings.

## Nested routes and layouts

A route inside another route adds to its path. The outer component is a layout: it
stays on the page, with its state, while the routes inside it change.

```tsx
function Profile() {
  return <p>"Your profile"</p>;
}

function Security() {
  return <p>"Password and sign-in"</p>;
}

export function Settings() {
  return (
    <section>
      <h1>"Settings"</h1>
      <nav>
        <a route-to="/settings/profile">"Profile"</a>
        <a route-to="/settings/security">"Security"</a>
      </nav>

      <Profile route="/profile" />
      <Security route="/security" />
      <p route="/">"Pick a section."</p>
    </section>
  );
}
```

```tsx
<Settings route="/settings" />
```

`Profile` shows at `/settings/profile` and `Security` at `/settings/security`.
`route="/"` inside a layout means the layout's own path, so "Pick a section."
shows at `/settings`. Links always use the full path.

A component can declare routes anywhere in its markup, and they nest under the
route it's shown at, even across files.

## Query strings

Read query parameters with `route.query`, which works like `URLSearchParams`:

```tsx
import { route, navigate } from '@auwla/router';

export function SearchPage() {
  const query = route.query.get('q') ?? '';

  function searchFor(term: string) {
    navigate('/search', { query: { q: term } });
  }

  return (
    <section>
      <h1>"Results for {query}"</h1>
      <button @click={searchFor('waakye')}>"Search waakye"</button>
    </section>
  );
}
```

Changing only the query or hash keeps the page on screen with its state. Anything
that reads `route.query` updates.

### Keeping filters and search in the URL

Search terms, filters and the page number belong in the query, so a reload or a
shared link shows the same thing. Read them from `route.query`, and pass them to
the request. Write them back with `replace: true`, so typing doesn't add a history
entry for every letter:

```tsx
import { route, navigate } from '@auwla/router';
import { getOrders } from '#server-functions';

export function Orders() {
  const search = route.query.get('search') ?? '';
  const page = Number(route.query.get('page') ?? '1');
  const orders = getOrders(page, search);

  function searchFor(value: string) {
    navigate('/orders', { query: value ? { search: value } : {}, replace: true });
  }

  return (
    <input
      type="search"
      value=search
      @input.debounce(200)={searchFor($event.currentTarget.value)}
    />
  );
}
```

`orders` loads again whenever the search or page changes, because it reads them.

## The `route` object

`route` always describes the current location, and anything that reads it updates
when you navigate.

| Property | Example |
| --- | --- |
| `params` | `{ id: '42' }` |
| `query` | `route.query.get('tab')` |
| `pathname` | `'/products/42'` |
| `search` | `'?tab=reviews'` |
| `hash` | `'#top'` |
| `href` | The full URL |
| `state` | The `state` passed to `navigate` |
| `pending` | `true` while the next page loads |
| `next` | The page that's loading, or `null` |

## Navigating from code

```tsx
import { navigate } from '@auwla/router';

function Checkout() {
  async function pay() {
    await submitPayment();
    navigate('/orders/:id', { params: { id: 'A17' } });
  }

  return <button @click=pay>"Pay now"</button>;
}
```

`navigate(path, options)` takes the same `params`, `query` and `hash` as
`route-to`, plus:

- `replace: true` to replace the current history entry instead of adding one.
- `state` to attach any value to the entry. Read it back from `route.state`.

`back()` and `forward()` move through history. `navigateRelative` goes to a path
relative to the current one: from `/posts/7`, `navigateRelative('./edit')` goes to
`/posts/7/edit`.

Always move through the router. Setting `window.location` reloads the whole app, and
`history.pushState` changes the URL without the router knowing, so `route`,
`$routed` and the page's code loading all fall out of step.

## Loading data before a page shows

`$routed` loads what a page needs before the page appears. While it loads, the
current page stays on screen:

```tsx
import { loadPost } from './api';

function PostPage() {
  const post = $routed(async ({ params }) => {
    return await loadPost(params.slug);
  });

  return (
    <article>
      <h1>post.title</h1>
      <p>post.body</p>
    </article>
  );
}
```

```tsx
<PostPage route="/posts/:slug" />
```

Clicking a link to a post leaves the list visible until the post has loaded, then
switches. On the first page load, the app waits for the first page's data before
it shows.

The function receives `params`, `query` and `url`. It's moved out of the component
when compiled, so it can't use the component's variables. `$routed` is available
without an import.

To send the user elsewhere instead, return `redirectRoute`:

```tsx
import { redirectRoute } from '@auwla/router';

const post = $routed(async ({ params }) => {
  const found = await loadPost(params.slug);

  if (found.movedTo) {
    return redirectRoute(`/posts/${found.movedTo}`);
  }

  return found;
});
```

If your app has a server, a `$routed` function can run there instead and read
cookies and request data. See [Server rendering](./server-rendering.md#loading-route-data-on-the-server).

### Caching data between visits

Use `routeState` to keep data from one visit for the next. When the router
prepares the same route again, it runs the loader with the same mutable object.
The loader decides whether to reuse an entry or fetch fresh data.

```tsx
import { loadPost } from './api';

function PostPage() {
  const post = $routed(async ({ params, routeState }) => {
    const key = params.slug;
    const cached = routeState[key] as Awaited<ReturnType<typeof loadPost>> | undefined;
    if (cached !== undefined) {
      return cached;
    }

    const loaded = await loadPost(key);
    routeState[key] = loaded;
    return loaded;
  });

  return <h1>post.title</h1>;
}
```

For `/posts/:slug`, opening `/posts/first` saves the post under `first`. Opening
`/posts/second` adds a separate entry. Returning to `/posts/first` reads the saved
post and skips `loadPost`. The router keeps one object for each pair of route
definition and `$routed` loader. Values such as `params.slug` and `query` are yours
to include in the key. Include the relevant query values if they change the result.

The cache lives in the browser router's memory while the current document is open.
A new tab or a hard refresh starts with its own cache. The compiled route manifest
contains route patterns and loader IDs. On a server-rendered page, the response's
[hydration payload can seed the cache](./server-rendering.md#reusing-public-route-data).

If data can go stale, store an expiry with the value and check it in the loader
before reusing the entry. `reloadData()` runs the current page's loaders again
with their existing `routeState` objects, so your cache-hit logic still applies.

## When a page can't show

When there's nothing to show, a story that doesn't exist or a page the reader may
not see, return `error` from `@auwla/server` in a `$routed` that runs on the server:

```tsx
import { error } from '@auwla/server';

function StoryPage() {
  const story = $routed(async ({ params, services }) => {
    const found = await services.stories.find(params.id);

    if (found === null) {
      return error({ message: 'No such story' }, { status: 404 });
    }

    return found;
  });

  return <h1>story.title</h1>;
}
```

The page doesn't show. What would match if it didn't exist shows instead, at the
same URL: usually your `/*` route, your "not found" page. The server answers with
the status you gave, even if that route has a different `route-status`, so search
engines don't index the page.

- A layout's `$routed` works the same way: the layout and every page inside it are
  left out.
- Clicking a link to such a page shows your `/*` route too. A later visit asks again,
  so a story created meanwhile shows.
- If nothing else matches, the page is empty, with the status.

A `$routed` that throws is a failure, not a missing page: the server answers 500
(see [Errors](./server-functions.md#errors)), and a link to it leaves the current page in place.

## Showing that a page is loading

While the router waits for `$routed` data or a lazy route's code, Auwla marks
the current document and links to the destination.

- `<html>` gets `data-navigating`.
- Each link to the page that's loading gets `aria-busy="true"`, unless you set
  `aria-busy` yourself.

Both attributes clear when the wait ends. The current page stays visible while
the next page is prepared. Instant navigations skip the loading state.

### Loading styles in CSS

Target the part you want to dim. The Docs site dims the article and leaves the
sidebar readable. Use the same selector to reveal an indeterminate progress bar,
as the site does under its header.

```css
.page-content {
  transition: opacity 180ms ease;
}

html[data-navigating] .page-content {
  opacity: .72;
  transition-delay: 150ms;
}

.nav-link[aria-busy="true"] {
  text-decoration: underline;
}
```

The delay keeps quick navigations from flashing. Use a global stylesheet or a
component's `<style>` for these selectors.

### Loading UI in markup

Read `route.pending` when your component needs to render something during the
wait. `route.next` describes the destination and is `null` when the router is
idle.

```tsx
import { route } from '@auwla/router';

export function NavigationProgress() {
  return (
    <>
      if (route.pending) {
        <div class="progress" role="progressbar" aria-label="Loading page" />
      }
    </>
  );
}
```

Once the page is shown, [`Group` and `suspend`](./data.md#what-shows-while-data-loads)
can show pending UI for data inside it.

## Page titles and meta tags

Give each route its own title with `<head>` in the route component. The router
announces that title after navigation. See [Head management](./head-management.md)
for the full example, layout defaults, and browser and server behavior.

## Animate a route change

Wrap the route content in a named `<Transition>` and pick a `look`: `fade`,
`slide`, `push` or `rise`. Going back plays it the other way around.
See [View transitions](./view-transitions.md#route-view-transitions-transition)
for the looks, one of your own, and a separate animation inside a layout.

## Reacting to completed navigation

`subscribeNavigation` receives the router's events while your component is on
the page. The Docs menu uses it to close a native `<details>` after the new
article is ready. The pathname check leaves it open when a reader follows a
heading link or changes a query on the same page.

```auwla
import { subscribeNavigation } from '@auwla/router';

export function DocsMenu() {
  let menu: HTMLDetailsElement | undefined;

  $effect(() => {
    return subscribeNavigation(event => {
      const { from, to } = event.navigation;
      if (event.phase === 'complete' && from.pathname !== to.pathname && menu) {
        menu.open = false;
      }
    });
  });

  return (
    <details ref=menu>
      <summary>"Documentation"</summary>
      <slot />
    </details>
  );
}
```

`subscribeNavigation` returns an unsubscribe function. Returning it from
`$effect` lets Auwla remove the listener before the effect runs again or when
the menu is removed. See the [event phases](./reference/router.md#subscribenavigation)
and [effect cleanup](./effects.md#cleaning-up).

## Stopping navigation

`blockNavigation` lets you cancel a navigation, for example when a form has unsaved
changes. Return `false` to stop it:

```tsx
import { blockNavigation } from '@auwla/router';

function EditPage() {
  let dirty = false;

  const stopBlocking = blockNavigation(() => {
    if (dirty) {
      return false;
    }
  });

  $cleanup(stopBlocking);

  return (
    <section>
      <textarea @input={dirty = true} />
      <a route-to="/">"Leave"</a>
    </section>
  );
}
```

`blockNavigation` returns a function that removes the block. The block function
receives the navigation's `from` and `to`, and can also return a `redirectRoute(...)`
to send the user somewhere else.

## Scroll position

Auwla puts the page where you'd expect it after you navigate:

- A link opens a page at the top. If you've been on that page before, it opens
  where you left it, so going from a list to an item and back to the list keeps
  your place.
- Back and forward return to where you were on that page.
- Reloading keeps your place.
- A link with a hash, like `/docs#install`, scrolls to the element with that `id`,
  even if it only appears once its data loads.
- If you scroll while a page is still loading, Auwla leaves you where you are.

### Choose a scroll policy for a section

You don't need `<ScrollRestoration>` for the default behavior above—Auwla handles
reloads, Back/Forward, and first visits automatically. Wrap routes in
`<ScrollRestoration>` only when you want to override that behavior for an app or
a section. The closest wrapper around the destination page provides the policy.
The wrapper scrolls the browser viewport and adds no layout element.

```tsx
import { ScrollRestoration, type ScrollContext, type ScrollDecision } from '@auwla/router';
import { About, Docs, Home } from './pages.auwla';

// Start at the top on link clicks, while keeping reload and Back/Forward positions.
function topOnLink({ type }: ScrollContext): ScrollDecision {
  return type === 'push' ? 'top' : 'default';
}

export function App() {
  return (
    <ScrollRestoration policy=topOnLink>
      <main>
        <Home route="/" />
        <About route="/about" />

        <ScrollRestoration route="/docs" policy="default">
          <Docs />
        </ScrollRestoration>
      </main>
    </ScrollRestoration>
  );
}
```

| Policy | Behavior |
| --- | --- |
| `'default'` | Keep saved positions on reload (`'load'`) and Back/Forward (`'pop'`), and restore a page's last position on revisit; explicit heading links jump to the heading. |
| `'top'` | Scroll to `(0, 0)` on **every** navigation—including Back/Forward and page reloads (`'load'`). Explicit heading links still jump to the heading. |
| `'preserve'` | Leave the viewport where it is. The router skips its automatic scroll, including heading jumps. |

> **Watch out for `policy="top"` on reloads:** Because `'top'` applies to
> `type === 'load'` as well, wrapping your whole app in `<ScrollRestoration policy="top">`
> causes a hard refresh while scrolled down to briefly hold the browser's restored
> position and then jump to the top once hydration finishes. Use the `topOnLink`
> function above (or the default behavior with no wrapper) if you want reloads
> and Back/Forward to stay where the reader was.

The policy callback receives `{ type, url, transition }`:

| `type` | When it fires |
| --- | --- |
| `'load'` | Initial page load or browser refresh. |
| `'push'` | Clicking a `route-to` link or calling `navigate(path)`. |
| `'replace'` | Calling `navigate(path, { replace: true })`. |
| `'pop'` | Browser Back or Forward. |

### Choose when to scroll during a transition

A policy can be a function of `type`, the destination `url`, and whether a
view `transition` started. This page group scrolls smoothly to the top after
a link's animation and otherwise uses the usual restoration.

```auwla
import { ScrollRestoration, type ScrollContext, type ScrollDecision } from '@auwla/router';

function restoreScroll({ type, transition }: ScrollContext): ScrollDecision {
  if (type === 'push' && transition) {
    return { position: 'top', behavior: 'smooth', timing: 'after-transition' };
  }

  return 'default';
}

<ScrollRestoration policy=restoreScroll>
  <AppPages />
</ScrollRestoration>
```

By default the router moves to the destination position before the browser
captures the incoming view, once that view is ready. If it is still loading,
restoration waits for its content. `after-transition` waits for the animation
to finish, and reduced-motion preferences make smooth scrolling instant.

### Open at the top, then return to the saved position

For a longer pause, set `delay` in milliseconds. With `after-transition`, the
delay starts when the animation finishes. With the default timing, or when no
animation runs, it starts once the destination is ready. A delay lets the
browser capture and show the new view while the scroll is waiting.

This policy puts the incoming page at the top for its transition, waits another
250 ms, then scrolls to the position Auwla saved when you left. It uses the
usual behavior for explicit heading links and visits without a transition.

```auwla
function restoreFromTop({ type, url, transition }: ScrollContext): ScrollDecision {
  if (!transition || url.hash || (type !== 'push' && type !== 'pop')) {
    return 'default';
  }

  window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
  return { behavior: 'smooth', timing: 'after-transition', delay: 250 };
}

<ScrollRestoration policy=restoreFromTop>
  <AppPages />
</ScrollRestoration>
```

A new navigation cancels the waiting restore. When you start scrolling,
Auwla stops the waiting restore and shows the live page immediately.

## Pages load when they're needed

A component that you import only to show at a route is split into its own file
when you build. It's downloaded the first time someone visits that route. You
don't have to do anything for this.

It works for pages behind a check too, such as one that asks whether the visitor is
signed in:

```auwla
import { getCurrentUser, type User } from './account.server';
import { HomePage } from './pages/HomePage.auwla';
import { InboxPage } from './pages/InboxPage.auwla';
import { SignInPage } from './pages/SignInPage.auwla';

function InboxRoute({ user }: { user: User | null }) {
  if (user === null) {
    return <SignInPage />;
  }
  return <InboxPage user=user />;
}

export function App() {
  let user = getCurrentUser();

  return (
    <main>
      <HomePage route="/" />
      <InboxRoute route="/inbox" user=user />
    </main>
  );
}
```

`/inbox` loads both pages, as it can show either of them. `/` loads neither.

A page's file is its own only while nothing else needs it at the start. It stays in the
first file when:

- it's also shown somewhere without a route, or used as a value, like
  `const pages = [InboxPage]`;
- another file that the first page loads imports it;
- it's a part of markup you wrote in the route itself. In
  `<main route="/"><Hero /></main>`, `Hero` comes with the `<main>` around it.

## Type-checked links

Auwla writes your app's routes to `.auwla/routes.d.ts` while you work. With
that file included in your `tsconfig.json`, TypeScript suggests your routes in
`route-to` and `navigate`, and checks that you pass the right parameters.

## Serving from a sub-folder

If your app lives below a path, like `example.com/app/`, set Vite's `base`:

```ts
export default defineConfig({
  base: '/app/',
  plugins: [
    auwla({ clientEntry: 'src/main.ts' }),
  ],
});
```

Keep writing routes and links from `/`. Auwla adds `/app` to every link and reads
paths below it.
