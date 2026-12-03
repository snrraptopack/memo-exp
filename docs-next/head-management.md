# Head management

Put a `<head>` block in a component to set the document's title, metadata, or
links while that component is mounted. You can write it beside the markup it
describes. Auwla puts those tags in `document.head`, and the block takes up no
space in the component's layout.

## Set a page title and description

All three values here come from the `article` prop. If the component gets a
different article, the browser title, description, and canonical link update
with the headline.

```auwla
type Article = { title: string; summary: string; url: string };

export function ArticlePage({ article }: { article: Article }) {
  return (
    <article>
      <head>
        <title>"{article.title} · Field Notes"</title>
        <meta name="description" content={article.summary} />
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

## Share a page on social media

When someone shares a link, the preview can show a title, short description,
and image. Put Open Graph tags in the page's `<head>` to supply those values.
Set `twitter:card` to request a large image card on X. [Open Graph protocol](https://ogp.me/)

```auwla
// ArticlePreview.auwla
type Article = {
  title: string;
  summary: string;
  slug: string;
  cover: string;
  coverAlt: string;
};

const site = 'https://example.com';

export function ArticlePreview({ article }: { article: Article }) {
  const url = new URL('/articles/' + article.slug, site).href;
  const image = new URL(article.cover, site).href;

  return (
    <article>
      <head>
        <title>"{article.title} · Field Notes"</title>
        <meta name="description" content={article.summary} />
        <link rel="canonical" href=url />
        <meta property="og:type" content="article" />
        <meta property="og:site_name" content="Field Notes" />
        <meta property="og:title" content={article.title} />
        <meta property="og:description" content={article.summary} />
        <meta property="og:url" content=url />
        <meta property="og:image" content=image />
        <meta property="og:image:alt" content={article.coverAlt} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={article.title} />
        <meta name="twitter:description" content={article.summary} />
        <meta name="twitter:image" content=image />
        <meta name="twitter:image:alt" content={article.coverAlt} />
      </head>
      <h1>article.title</h1>
      <p>article.summary</p>
    </article>
  );
}
```

Use your public site address for `site`. For a cover at
`public/sharing/field-notes.png`, pass `/sharing/field-notes.png` as `cover`.
The crawler needs a full HTTPS URL it can fetch without signing in. A
1200 × 630 PNG or JPEG is a good starting point. Give the image a short alt
description and keep the important text away from the edges so it survives crops.
[Images and site files](./assets.md)

Link previews use the initial HTML. Server-render the page or put the tags
in the generated HTML at build time. For a browser-only app with one shared
preview, put the tags in `index.html`. Open the deployed page's source to check
the tags, and open `og:image` directly to check that the image is public.

## Set defaults that pages can override

Give the document its site-wide defaults in `index.html`. A layout can set its
own defaults for the pages it contains.

```auwla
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
