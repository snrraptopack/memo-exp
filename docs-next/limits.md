# What Auwla doesn't do yet

Some things you may expect from a framework aren't here yet. Each has a way around it
for now.

## Live data on several processes

With several server instances, a change reaches the others through a bus you give
`serve` ([Several server instances](./server-instances.md)); on Cloudflare Workers it's
set up for you. One process needs none of this. What's tested so far:

- **Postgres** (`postgresBus` and `pgBus`): against a real Postgres, between local
  processes and on Vercel.
- **Vercel**: deployed, with live readers spread over many instances.
- **Redis** (`redisBus`): not yet tested against a real Redis server.
- **Cloudflare Workers**: tested in Cloudflare's local runtime, not yet deployed.

When a browser's live reads land on different instances, each read gets its own
connection. Over HTTP/1, browsers allow six per site, so serve a page with many live
reads over HTTP/2 or HTTP/3 (most load balancers and CDNs do).

## The editor

`.tsx` and `.auwla` files are both supported, and one project can mix them. What the
editor shows depends on your TypeScript version:

| | TypeScript 5.7 to 6 | TypeScript 7.1 beta |
| --- | --- | --- |
| `.tsx` type checking | Yes | Yes |
| `.auwla` type checking | No | Yes, through the VS Code extension and `tsc --runExternalCode` |
| Auwla's own errors underlined in `.tsx` as you type (`@auwla/language-service`) | Yes | No |

The language service is a TypeScript editor plugin, and TypeScript 7 doesn't load
plugins yet. So in a project with `.auwla` files, which needs 7.1, Auwla's errors in
`.tsx` files (an invalid write, a link to a route that doesn't exist) show when you
build and in Vite's overlay, rather than as you type. The plugin moves to TypeScript 7
when 7 supports plugins. Other editors get no help with `.auwla` files yet.

## Animating an element as it leaves

An element is removed the moment its condition turns false or its row goes away, so
there is no time for an animation on the way out. Animations as an element appears
work as usual, with CSS (`@starting-style`, keyframes).

To animate a closing panel, keep it on the page and animate a class instead, and
remove it after the animation ends if you need to.

[View transitions](./view-transitions.md#animate-a-local-change) can animate
a browser capture of a closing panel while the DOM follows its normal lifetime.

## Portals

A component draws its elements where it is used. There is no way to put them in
another part of the document, such as a modal at the end of `<body>`.

For a modal, use `<dialog>` and `showModal()`: the browser shows it above everything
else, wherever it is in the document. A popover can use the `popover` attribute the
same way.

## Static sites

Auwla doesn't render pages to HTML files when you build. A page is rendered by your
server on each request, or by the browser. To host on a static file host, build a
browser-only app.

## Working offline

Nothing caches your app or its data for use without a network. A service worker you
write yourself works as on any site.

## Libraries from other frameworks

A library that works on the plain page works in Auwla: charts, maps, editors,
animation libraries. Create it on an element from a `ref`, and set it up and tear it
down in an `$effect` (see [Refs](./refs.md)).

React components, and component kits built on React, Vue or Svelte, don't work.
They need their own framework to run.

## Trusted Types

A Content Security Policy with `require-trusted-types-for 'script'` isn't supported
(see [Security](./security.md#content-security-policy)).
