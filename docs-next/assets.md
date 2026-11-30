# Images, fonts and site files

Auwla builds with Vite, so files work the way Vite handles them. This page shows the
common cases.

## Images

Import an image from a component. You get its URL:

```tsx
// Header.auwla
import logo from './logo.svg';

export function Header() {
  return <img src=logo alt="Acme" width="120" height="32" />;
}
```

When you build, the file gets a name that changes with its content, like
`/assets/logo-4f2a9c.svg`, so browsers can keep it cached for as long as they like.
The page your server renders and the browser's code use the same URL. A small image
is put inside the code instead of being a separate file.

Give an image its `width` and `height`, so the page doesn't move when it loads.

TypeScript knows these imports through `vite/client` in your `tsconfig.json`, which
`npm create auwla` adds.

## Fonts

Name the font file in your styles, relative to the stylesheet:

```css
/* src/style.css */
@font-face {
  font-family: Brand;
  src: url('./fonts/brand.woff2') format('woff2');
  font-display: swap;
}

body {
  font-family: Brand, system-ui, sans-serif;
}
```

Import the stylesheet from `src/main.ts`. The font is built like an image: a name that
changes with its content, served by your server. In a component's `<style global>`
block, `@font-face` works the same way.

## Files at a fixed address

Put files that must keep their name in `public/`. They're served at the root, as they
are: `public/robots.txt` is `/robots.txt`, and `public/favicon.ico` is `/favicon.ico`.

```
public/
├── favicon.ico
└── robots.txt
```

Refer to them by that address, `<link rel="icon" href="/favicon.ico" />`. Don't import
them.

## `robots.txt` and a sitemap

A `robots.txt` that never changes goes in `public/`:

```
User-agent: *
Sitemap: https://example.com/sitemap.xml
```

A sitemap usually lists pages from your database, so make it a route in `server.ts`:

```ts
app.get('/sitemap.xml', async ({ services }) => {
  const posts = await services.posts.list();
  const urls = posts.map((post) => `<url><loc>https://example.com/posts/${post.slug}</loc></url>`);

  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>`
      + `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`,
    { headers: { 'content-type': 'application/xml' } },
  );
});
```

Without a server, write the sitemap into `public/` before you build.

## Link previews

Chat apps and social sites show a preview of a shared link from the page's meta tags.
Set them in the page's `<head>`, like its title (see
[Page titles and meta tags](./routing.md#page-titles-and-meta-tags)):

```tsx
import cover from './cover.png';

function PostPage() {
  const post = $routed(async ({ params }) => {
    return await loadPost(params.slug);
  });

  return (
    <article>
      <head>
        <title>"{post.title} · Blog"</title>
        <meta property="og:title" content={post.title} />
        <meta property="og:description" content={post.summary} />
        <meta property="og:image" content="https://example.com{cover}" />
        <meta name="twitter:card" content="summary_large_image" />
      </head>
      <h1>post.title</h1>
    </article>
  );
}
```

Previews need a server: link previewers read the HTML your server sends and don't
run the page's code. `og:image` must be a full URL, so add your site's address in front
of the imported path.
