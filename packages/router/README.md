# @auwla/router

Pages and links in [Auwla](https://auwla.dev) apps. A route is an attribute of the markup:

```auwla
import { $fetch } from '@auwla/data';
import { route } from '@auwla/router';

export function App() {
  return (
    <div>
      <nav><a route-to="/">"Home"</a></nav>
      <h1 route="/">"Welcome"</h1>
      <Post route="/posts/:id" />
      <p route="/*" route-status={404}>"Page not found"</p>
    </div>
  );
}

function Post() {
  const post = $fetch<{ title: string }>(`/api/posts/${route.params.id}`);
  return <h1>post.title</h1>;
}
```

- `route="/path"` shows an element or a component at that path. Routes inside routes make layouts.
- `route-to` on a link goes there without a reload, and TypeScript checks the path.
- `route` has the address: `route.params`, `route.query`, `route.pathname`, and `route.pending` while a page loads.
- `navigate()` goes somewhere from code, and `$routed` loads a page's data before the page shows.
- Each page can load its own code, and going back returns to the same place on the page.

- [Routing](https://auwla.dev/docs/routing)
- [Router reference](https://auwla.dev/docs/reference/router)
