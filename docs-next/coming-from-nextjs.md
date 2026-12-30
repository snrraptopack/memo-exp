# Coming from Next.js

Most of a Next.js app has a direct match in Auwla, and the Auwla version is usually
shorter. The habits that cause trouble are the ones that go around the framework:
moving with `window.location`, writing `/api` routes for your own pages, and
reloading data after every change. Use this page as a map while you port.

## The map

| In Next.js | In Auwla | Guide |
| --- | --- | --- |
| `useState` | `let count = 0`, changed directly | [State](./state-and-derived.md) |
| `useMemo`, computed values | `const total = price * quantity` | [State](./state-and-derived.md) |
| `useEffect` that sets state from other state | nothing: compute it | [You might not need an effect](./you-might-not-need-an-effect.md#work-out-a-value-from-others) |
| `useEffect` for a timer that starts once | start it in the component body, stop it in `$cleanup` | [You might not need an effect](./you-might-not-need-an-effect.md#start-something-with-the-component) |
| `useEffect` for a listener on `window`, or a timer that follows a value | `$effect(() => { …; return cleanup; })` | [Effects](./effects.md#cleaning-up) |
| `useEffect` that waits for a flag a click sets | do it in the click's handler | [You might not need an effect](./you-might-not-need-an-effect.md#answer-something-a-person-did) |
| `useRef` | `ref=element` | [Refs](./refs.md) |
| Controlled inputs (`value` + `onChange`) | `bind=value` | [Two-way bindings](./bind.md) |
| `event.preventDefault()`, debounced / click-outside handlers | `@submit.prevent`, `@input.debounce(300)`, `@click.outside` | [Event modifiers](./event-modifiers.md) |
| `app/` folders and layouts | `route="/path"` on a component; a route inside a route is nested | [Routing](./routing.md) |
| `<Link href>` | `<a route-to="/path">`, checked when you build | [Routing](./routing.md) |
| `router.push`, `router.replace`, `window.location` | `navigate(path, { params, query, replace })` | [Routing](./routing.md#navigating-from-code) |
| `usePathname`, `useSearchParams`, `useParams` | `route.pathname`, `route.query`, `route.params` | [Routing](./routing.md#the-route-object) |
| `metadata`, `next/head` | `<head>` in the component | [Head management](./head-management.md) |
| `app/api/**/route.ts`, `pages/api` | server functions in `server/functions` | [Server](./server-functions.md) |
| Server Actions | a server function, submitted with `$forms` | [Server functions](./server-functions.md#forms) |
| `fetch` in a Server Component, `getServerSideProps` | call a `get` server function in the component | [Server](./server-rendering.md) |
| data a page can't show without, sign-in checks | `$routed` | [Routing](./routing.md#loading-data-before-a-page-shows) |
| SWR, React Query | the value a `get` function returns | [Data](./data.md) |
| `isLoading`, `error` | `Group`, or `$track(value).pending` and `.error` | [Data](./data.md) |
| `<Suspense>`, `loading.tsx`, `error.tsx` | `<Group pending=… error=…>` | [Data](./data.md#group) |
| `mutate()`, `revalidatePath`, `router.refresh()` | `live` and `updates` keys | [Server](./server-live.md) |
| SWR's `refreshInterval`, `revalidateOnFocus` | a `live` read, updated by the other service's webhook, or `refresh: '30s'` when it has none | [Server](./server-integrations.md#data-another-service-changes) |
| `middleware.ts` that redirects signed-out users | middleware that reads the session, `$routed` that redirects | [Server](./server-auth.md#signing-users-in) |
| `cookies()`, `headers()` | `getCookie(request, name)`, `setCookie(response, …)`, `request.headers` | [Server](./server-auth.md#cookies) |
| secrets in `process.env` | code in the `server` folder, which never reaches the browser | [Server](./server.md) |

## Move with the router

```tsx
// Don't
window.location.href = '/dashboard';

// Do
navigate('/dashboard', { replace: true });
```

`window.location` reloads the whole app. Links are `<a route-to="/path">`, not a
button that navigates in `@click`. See [Navigating from code](./routing.md#navigating-from-code).

## Call your server through server functions

An `/api` route and a `fetch` are two untyped pieces of code for one call. A server
function is one typed function. You import it in the component and call it:

```ts
// server/functions/profile.ts
export const getProfile = define.function({
  async get({ state, services }) {
    return services.users.profile(state.session!.userId);
  },
});

export const updateProfile = define.function({
  async patch({ state, services }, changes: ProfileChanges) {
    return services.users.update(state.session!.userId, changes);
  },
});
```

```tsx
import { getProfile, updateProfile } from '#server-functions';

export function ProfilePage() {
  const profile = getProfile();
  const save = $forms(async (fields: FormData) => {
    return await updateProfile({ name: String(fields.get('name') ?? '') });
  });
  // ...
}
```

Keep your own routes for what isn't a call from your app: webhooks, callbacks from
other services, and file uploads. See [Your own routes](./server-integrations.md#your-own-routes).

## Don't reload data after a change

In React it's usual to call `mutate()` or `router.refresh()` after saving. In Auwla:

- If this component shows what changed, use what the server function returns:
  change the loaded data in place.
- If other components or other browsers show it, give the `get` function a `live`
  key and the changing function an `updates` key. Everyone showing it gets the new
  value, with no reload calls in your components.

`$track(value).refresh()` is left for the rare value nobody else shows and you can't
work out yourself. See [Live data](./server-live.md).

## Let `$forms` handle pending and errors

`useFormStatus` and `useActionState` become `$forms`. `form.pending` and
`form.errors` follow the latest submission. Return `error({ message }, { status })`
from the server function, and the message lands in `form.errors`, with no
`try`/`catch` in the component. See [Forms](./server-functions.md#forms) and
[Errors](./server-functions.md#errors).

## Put loading states in a `Group`

Instead of `isLoading ? <Spinner /> : …` in every component, wrap the section in a
`<Group pending=Spinner error=Failed>`. Details that shouldn't hold up the page,
like an unread count in the menu, can use a fallback instead. See
[Data that shouldn't hold up the page](./data.md#data-that-shouldnt-hold-up-the-page).

## Patterns worth keeping

- **Filters and search in the URL.** Read `route.query`, write with
  `navigate(…, { query, replace: true })`. See
  [Keeping filters and search in the URL](./routing.md#keeping-filters-and-search-in-the-url).
- **A setting the server should render with**, like a collapsed sidebar: keep it in
  a cookie and read it with `getCookie(request, …)` in `$routed`, so the first
  render already has it.
- **Rules shared by the browser and the server**, like validation: put them in a
  module outside `server/` and import it on both sides.
