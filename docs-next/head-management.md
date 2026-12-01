# Head management

Put a `<head>` block in a component to set the document's title, metadata, or
links while that component is mounted. You can write it beside the markup it
describes. Auwla puts those tags in `document.head`, and the block takes up no
space in the component's layout.

## Set a page title and description

All three values here come from the `article` prop. If the component gets a
different article, the browser title, description, and canonical link update
with the headline.

```tsx
type Article = { title: string; summary: string; url: string };

export function ArticlePage({ article }: { article: Article }) {
  return (
    <article>
      <head>
        <title>"{article.title} · Field Notes"</title>
        <meta name="description" content={article.summary} />
        <meta property="og:title" content={article.title} />
        <link rel="canonical" href={article.url} />
      </head>
      <h1>article.title</h1>
      <p>article.summary</p>
    </article>
  );
}
```

A routed page can take these values from its loader too. See
[loading data before a page shows](./routing.md#loading-data-before-a-page-shows).

## Set defaults that pages can override

Give the document its site-wide defaults in `index.html`. A layout can set its
own defaults for the pages it contains.

```tsx
export function NotesLayout() {
  return (
    <section>
      <head>
        <title>"Field Notes"</title>
        <meta name="description" content="Notes from the field." />
      </head>
      <slot />
    </section>
  );
}
```

When `ArticlePage` mounts inside `NotesLayout`, its title and description win.
When it leaves, the layout's values come back. When the layout leaves too,
the values from `index.html` come back. Auwla handles each tag independently,
so an article can supply its own title and inherit the layout's description.

| Tag | How it is managed |
| --- | --- |
| `<title>` | One active document title |
| `<meta name="…">` | One active tag per `name` |
| `<meta property="…">` | One active tag per `property` |
| `<link rel="canonical">` | One active canonical link |
| Other `meta` and `link` tags | Each mounted block contributes its own tags |

For a tag with a key, the deepest mounted component wins. Among components
at the same depth, the later mounted block wins. A component `<head>` accepts
`title`, `meta`, and `link`. Keep global setup such as `<base>` and scripts in
`index.html`.

## Initial HTML and browser navigation

On a server-rendered page, Auwla puts the active tags in the HTML response.
That makes them available to link previews and crawlers as soon as they read
the document. Once the browser takes over, component updates keep the tags
in sync. A browser-rendered app adds the active tags when its components mount.

After an in-app page navigation, the router announces the new document title
in a screen-reader live region. It can use the first `<h1>` when there is no
title. Query-only and hash-only changes leave that announcement alone.
