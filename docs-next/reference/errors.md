# Errors reference

Auwla accepts any valid JavaScript. It stops the build only for code that would
show the wrong thing without telling you, or that can't work. Every message has
the same parts:

```
auwla: <div> sets `innerHTML` and also has children (./src/Card.tsx:4:27)

  4 |     <div innerHTML={html}><p>More</p></div>
    |                           ^^^^^^^^^^^^

Why: `innerHTML` replaces everything inside <div>, so the children written here would be thrown away.
Fix: Keep one: the `innerHTML` attribute, or the children. To show both, put the HTML in an element of its own.
  Not like this: <div innerHTML={html}>More</div>
  Like this:     <div><div innerHTML={html} />More</div>

[AW-C001] docs-next/reference/errors.md#aw-c001
```

- The first line says what is wrong and where: the file, line and column.
- The quoted line marks the spot.
- **Why** says in one sentence why it isn't allowed.
- **Fix** says what to do. When the fix is code, `Not like this:` is code like
  yours and `Like this:` is the same code written so it works.
- The code at the end is the heading of its entry on this page.

The examples on this page are the same pair: the code under `// Not like this`
is reported, and the code under `// Like this` is how to write it.

Your editor shows the same message without the file and quoted line, since it
marks the spot itself. Warnings start with `auwla: warning:` and don't stop the
build. Warnings in the browser console have the same shape.

The entries below are grouped by the letter after `AW-`:

| Code | Area |
| --- | --- |
| `AW-C` | Components and elements |
| `AW-E`, `AW-I` | `$effect`, `$cleanup`, `$snapshot` and `$id` |
| `AW-D` | Server data in components |
| `AW-H` | `<head>` |
| `AW-L` | Slots |
| `AW-R` | Routes and links |
| `AW-S` | Server functions and server pages |
| `AW-K` | Publishing a package |
| `AW-P` | Project setup |
| `AW-T` | Syntax and TypeScript |
| `AW-W` | Warnings |
| `AW-B` | Bugs in Auwla |
| `JPX` | `.auwla` markup |
| `CSS` | `<style>` blocks in `.auwla` files |

## Components and elements

### AW-C001

**An element sets `innerHTML` and also has children.**

`innerHTML` replaces everything inside the element, so the children would be
thrown away. Keep one of them. To show both, give the HTML its own element.

```auwla
// Not like this
<div innerHTML=html><p>"More"</p></div>

// Like this
<div>
  <div innerHTML=html />
  <p>"More"</p>
</div>
```

### AW-C002

**A component has more than one parameter.**

A component used as a tag receives all its props in one object, so a second
parameter is always `undefined`. Destructure the props from the first.

```tsx
// Not like this
function Row(item, suffix) { … }

// Like this
function Row({ item, suffix }) { … }
```

### AW-C003

**Markup shows the whole props object.**

The first parameter holds every prop at once, so `{value}` shows
`[object Object]`. Destructure the prop you meant.

```tsx
// Not like this
function Count(value) { return <p>{value}</p>; }

// Like this
function Count({ value }) { return <p>{value}</p>; }
```

### AW-C004

**An event attribute is given a change instead of a function.**

`onClick` takes a function, which runs when the click happens. A change written
there is made as the component renders, and can make it render again and again,
so the page stops. Put the change in a function, or use `@click`, whose value
may be the change itself.

```auwla
// Not like this
<button onClick={open = !open}>"Menu"</button>

// Like this
<button @click={open = !open}>"Menu"</button>
<button onClick={() => { open = !open; }}>"Menu"</button>
```

## Effects, snapshots and ids

### AW-E001

**`$effect` or `$cleanup` is used as a value instead of being called.**

The compiler replaces each call with its own code, so there is no function to
store or pass around. Call it directly, with a function.

```tsx
// Not like this
const run = $effect;
run(() => save(draft));

// Like this
$effect(() => save(draft));
```

### AW-E002

**`$snapshot` isn't called as the whole value of a constant.**

This covers `$snapshot` used as a value, called with no value or several, given
a spread, or called inside a larger expression. A snapshot keeps one value as
it is now, in the constant it initializes.

```tsx
// Not like this
send($snapshot(draft));

// Like this
const saved = $snapshot(draft);
send(saved);
```

### AW-I001

**`$id` isn't called on its own in a component's body.**

This covers `$id` used as a value, given an argument, called inside an
expression, or called outside a component. Each call gives the component
instance one id, kept in a constant so every use agrees.

```auwla
// Not like this
<input id={`email-${$id()}`} />

// Like this
const email = $id();
<label for=email>"Email"</label>
<input id=email />
```

A list row that needs its own ids is written as a component.

### AW-D001

**A component sends a request that changes data while it is being set up.**

A `post`, `put`, `patch` or `delete` server function changes something on the
server. Called in a component's body or at the top of a module, it runs every
time the component appears. Send it when something happens instead.

```tsx
// Not like this
saveDraft(draft);
return <button>"Save"</button>;

// Like this
return <button @click={saveDraft(draft)}>"Save"</button>;
```

## `<head>`

### AW-H001

**A component's `<head>` has an attribute.**

A component's `<head>` only adds tags to the document's head, which the page
owns. Remove the attribute and put attributes on the tags inside.

### AW-H002

**A component's `<head>` holds something other than `<title>`, `<meta>` or `<link>`.**

The document's head isn't shown, so text and other elements there never reach
the page.

```tsx
// Not like this
<head>Orders</head>

// Like this
<head><title>Orders</title></head>
```

### AW-H003

**A `<head>` has a second `<title>`.**

A document has one title, so the second would replace the first. Put both parts
in one.

```tsx
// Not like this
<title>{page.title}</title>
<title>Desk</title>

// Like this
<title>{page.title} · Desk</title>
```

## Slots

### AW-L001

**`slot="…"` is on an element that isn't directly inside a component.**

`slot` says which slot an element fills, so it goes on an element written
directly between the component's tags.

```tsx
// Not like this
<Panel><div><h1 slot="header">Title</h1></div></Panel>

// Like this
<Panel><h1 slot="header">Title</h1></Panel>
```

### AW-L002

**A component with a `<slot>` takes its props in a form the compiler can't extend.**

Slot content arrives as a prop, which the compiler adds to the props parameter.
Take the props as a name or a destructured object.

```tsx
// Not like this
function Panel([tone]) { … }

// Like this
function Panel({ tone }) { … }
```

### AW-L003

**One `{…}` between a component's tags gives elements for different slots.**

A `{…}` is moved as one piece into one slot. Give every element in it the same
`slot`, or split it into one `{…}` per slot.

```tsx
// Not like this
{open ? <h1 slot="header">A</h1> : <p>B</p>}

// Like this
{open ? <h1 slot="header">A</h1> : <h1 slot="header">B</h1>}
```

### AW-L004

**Content is given to a slot the component doesn't have.**

That content would never appear, so the name is probably misspelled. The message
lists the slots the component has.

### AW-L005

**A `<slot>` is outside any component.**

`<slot>` marks where a component shows the content it is given. Components are
functions whose names start with a capital letter.

```tsx
// Not like this
function panel() { return <section><slot /></section>; }

// Like this
function Panel() { return <section><slot /></section>; }
```

### AW-L006

**A slot name isn't written out.**

Slots are matched when the app is built, so each name is a plain string of
letters, digits, `_` or `-`. To choose content while the app runs, choose it
inside the slot.

```auwla
// Not like this
<h1 slot=part>"Title"</h1>

// Like this
<h1 slot="header">"Title"</h1>
```

## Routes and links

### AW-R001

**A route's path isn't valid.**

A route is a plain string such as `"/posts/:id"`, written out so it can be
matched and its page split out when the app is built. The message says which
rule the path breaks:

- it doesn't start with `/`;
- it has a query (`?`) or hash (`#`), which don't choose a page;
- it has an empty part (`//`);
- it has `*` before its end, where nothing after it could match;
- a parameter name isn't a JavaScript name;
- a parameter name is used twice, here or in a route around it;
- it is worked out while the app runs.

```tsx
// Not like this
<main route={`/posts/${id}`}>

// Like this
<main route="/posts/:id">
```

### AW-R002

**A component with routes renders itself.**

Each route is added to the path of the routes around it, so a component that
renders itself would have routes without end. Render it once from outside, or
move the repeated part into a component without routes.

### AW-R003

**A component calls `$routed`, but no route shows it.**

`$routed` runs when its route is visited, so it would never run. Give the
component a route where it is used, or remove the call.

```tsx
// Not like this
<Story />

// Like this
<Story route="/stories/:id" />
```

### AW-R004

**A route is inside a route that ends in `*`.**

`*` matches the whole rest of the path, so nothing is left for the inner route.
Move the inner route beside it, or end the outer route in a named part such as
`:section`.

### AW-R005

**Two routes match the same paths.**

Either the same route is declared twice, or two routes differ only in their
parameter names, which don't change what they match. The router can't choose
between them. Make the paths differ with a fixed part.

```tsx
// Not like this
<Post route="/posts/:id" />
<Tag route="/posts/:tag" />

// Like this
<Post route="/posts/:id" />
<Tag route="/posts/by-tag/:tag" />
```

### AW-R006

**`route-status` is misplaced or isn't a status code.**

`route-status` sets the HTTP status the server sends with a route's page. It
goes on the element with the `route`, as a number from 200 to 599 in braces.

```tsx
// Not like this
<NotFound route-status="404" />

// Like this
<NotFound route="/*" route-status={404} />
```

### AW-R007

**A `route` is outside any component.**

A route shows its element when its path is visited, and only a component's
markup is shown and taken away. Move the markup into a component.

### AW-R008

**An element with a `route` also has a `key`.**

The route already decides when the element is created and kept. To start the
page afresh for each value, put `key` on an element inside it.

```auwla
// Not like this
<main route="/posts/:id" key=id>"…"</main>

// Like this
<main route="/posts/:id"><article key=id>"…"</article></main>
```

### AW-R009

**A component shown under several routes takes its props in a form the compiler can't extend.**

The compiler passes the component the route it is under as a prop. Take the
props as a name or a destructured object.

### AW-R010

**`route-to` is on something other than a plain `<a>`.**

`route-to` writes the link's `href`, so it goes on an `<a>`, without `href` and
without a props spread that could replace it. To move to a page from code, call
`navigate()` in a handler.

```tsx
// Not like this
<a route-to="/about" href="/about">About</a>

// Like this
<a route-to="/about">About</a>
```

### AW-R011

**`route-to` links to a path no route declares.**

Links are checked against your routes when the app is built. Link to a declared
path, or add the route. For a page outside the app, use `href`.

### AW-R012

**A `route-to` value can't be checked.**

`route-to` is a string, or an object with a string `path` and the parts that
vary in `params`, `query` and `hash`. The message says which part is wrong: a
route with parameters given as a string, `params` missing, not an object or not
matching the route's parameters, an unknown field, a spread, a computed field
name, or a field given twice.

```tsx
// Not like this
<a route-to={`/posts/${post.id}`}>

// Like this
<a route-to={{ path: '/posts/:id', params: { id: post.id } }}>
```

### AW-R013

**`$routed` isn't called as the value of a constant in a component's body, with an inline function.**

`$routed` prepares a route's data before its page appears. The compiler moves
the function out of the component, and onto the server when it reads server
data, so it needs the call and the function written in place. The function
returns one value, so it isn't a generator.

```tsx
// Not like this
const story = $routed(loadStory);

// Like this
const story = $routed(({ params }) => loadStory(params.id));
```

### AW-R014

**The `$routed` function doesn't destructure its context.**

Take one parameter and name each field you use.

```tsx
// Not like this
$routed((context) => getStory(context.params.id))

// Like this
$routed(({ params }) => getStory(params.id))
```

### AW-R015

**The `$routed` function reads a value declared in the component.**

It runs before the component exists, so nothing the component declares has a
value yet. Read what it needs from its context (`params`, `query`) or from
imports.

```tsx
// Not like this
const id = selected.id;
const story = $routed(() => getStory(id));

// Like this
const story = $routed(({ params }) => getStory(params.id));
```

### AW-R016

**A server function is called inside the `$routed` function, in a function that isn't `async`.**

The compiler waits for the data where the call is made, which needs an `async`
function there.

```tsx
// Not like this
ids.map((id) => getStory(id))

// Like this
ids.map(async (id) => getStory(id))
```

### AW-R017

**The `base` option isn't a plain path.**

The app is served below `base`, so it is a fixed path starting with `/`, with no
parameters, query or hash.

```ts
// Not like this
base: 'app/:tenant'

// Like this
base: '/app/'
```

## Server

### AW-S001

**Browser code imports a module from the server folder.**

Code there runs only on the server and may hold secrets. Call it through a
server function instead.

```ts
// Not like this
import { getOrders } from '../server/orders';

// Like this
import { getOrders } from '#server-functions';
```

A component of an interactive server page runs in the browser too, so the same
applies to it: read the data in the server function that renders the page and
pass it as props.

### AW-S002

**Browser code imports a `#server/` module, or `#server/` is used without a server folder.**

`#server/` modules run only on the server. Call them through a server function,
or from a `$routed` function that runs on the server. If the app has no server
folder yet, name it in the build options (`server` in the Vite plugin's
options).

### AW-S003

**A server function module exports something that isn't a server function.**

Browser code imports this module's exports as calls to the server, so each
export is a server function made by `define.function()`, exported by name from
the module that defines it, with an `async` handler. The message also covers a
default export, a re-export, and a function in the folder's root `index`
module, which has no name for the URL.

```ts
// Not like this
export async function getOrders(id: string) { … }

// Like this
export const getOrders = define.function({
  async get(context, id: string) { … },
});
```

### AW-S005

**A server function module has markup outside `page(…)`.**

Markup becomes a page only through `page()`, which renders it on the server.

```auwla
// Not like this
return <Board items=items />;

// Like this
return page(<Board items=items />);
```

### AW-S006

**`page` isn't called with one piece of markup written in the call.**

The compiler turns each `page(…)` call into a page rendered on the server, so it
needs the call and its markup in place, and one page can't hold another. To
choose between pages, call `page(…)` in each branch.

```tsx
// Not like this
return page(open ? <Board /> : <Closed />);

// Like this
return open ? page(<Board />) : page(<Closed />);
```

### AW-S007

**A page uses a component the browser can't load on its own.**

Each component of a page is loaded from its import, so it is imported by name
from a component module, not declared in the server function module or reached
through a namespace.

```tsx
// Not like this
import * as UI from './ui';
page(<UI.Board />)

// Like this
import { Board } from './ui';
page(<Board />)
```

### AW-S008

**A service's name isn't a plain string, or two services share a name.**

The name becomes the property of `context.services` that holds the service.

```ts
// Not like this
define.service(name, () => …)

// Like this
define.service('mailer', () => …)
```

### AW-S009

**A server function module isn't inside the functions folder.**

Each server function's URL comes from its module's path inside that folder. Move
the module, or set the functions folder option.

### AW-S010

**A generator handler returns markup.**

`page()` renders one page and sends it, so it can't follow a series of results.
Use an ordinary `async` handler, or a live GET for updates.

### AW-S011

**A `define.function()` definition isn't written in a form the compiler can read.**

A definition is one object, written in the call, with one handler named after
its HTTP method (`get`, `post`, `put`, `patch`, `delete` or `websocket`),
written in place, and the options `input`, `middleware`, `live`, `updates` and
`refresh`. The message says which rule is broken:

- the definition is passed by name, spread, or has a computed field;
- a field isn't one of those above;
- there is no handler, or a second one;
- a websocket handler returns markup, has no `live` key, or has `updates`;
- `live` is on a change (`post`, …), or `refresh` is on something other than a
  live `get`.

```ts
// Not like this
define.function({ async get() { … }, async post() { … } })

// Like this
export const getOrders = define.function({ async get() { … } });
export const addOrder = define.function({ async post() { … } });
```

### AW-S012

**Two server functions have the same name.**

Code imported from the flat `#server-functions` barrel, where two modules export
the same function name. Import each module by path instead — for example
`#server-functions/notes` and `#server-functions/users` — or rename one.

### AW-S013

**A handler's parameters can't be sent in a request.**

Each argument travels under its parameter's name, so parameters after the
context are named, not destructured. With an `input` schema, the handler takes
the context and one value. A `get` sends its arguments in the URL, so each is a
string, number or boolean; use `post` for objects.

```ts
// Not like this
async post(context, { id, title }) { … }

// Like this
async post(context, draft: Draft) {
  const { id, title } = draft;
  …
}
```

### AW-S014

**An option is written before the handler it depends on.**

TypeScript types the definition from top to bottom, so `live`, `updates` or
`refresh` written first gets the handler's types as `unknown`. Move it after
the handler.

```ts
// Not like this
live: (context, id) => [`order:${id}`],
async get(context, id: string) { … },

// Like this
async get(context, id: string) { … },
live: (context, id) => [`order:${id}`],
```

### AW-S015

**A `_middleware` file doesn't export `middleware`.**

The file applies its `middleware` export to every server function in its folder
and below.

### AW-S016

**No server function module matches `#server-functions/<path>`.**

`#server-functions/<path>` resolves to a file inside your server functions
folder that exports at least one `define.function(...)` (excluding `_middleware`
files). Check the path or add a `define.function(...)` export.

```ts
// Not like this
export default [requireUser];

// Like this
export const middleware = [requireUser];
```

## Publishing a package

These come from `auwla package`, which publishes a package's source for apps to
build, and from an app's build when it links a package from the workspace.

### AW-K001

**A setting in the package's `.lib.config.ts` is missing or wrong.**

The config is read, never run, so each setting is written out as data. It needs
an `entry` and `source: true`. The message names the setting: the `entry` or a
`subpaths` folder that doesn't exist, an option that only applies to compiled
output (`minify`, `sourcemap`), `aliases`, an `outDir` that isn't a folder of
its own inside the package, `package` fields that `auwla package` writes itself,
or a missing name or version.

```ts
// Not like this
export default { entry: resolve('./src/index.ts') };

// Like this
export default { entry: './src/index.ts', source: true };
```

### AW-K002

**Something the package imports or depends on can't be published.**

Only the package's own files are published, and an app installs only the
dependencies its `package.json` lists. The message quotes the import: a file
that doesn't exist or is outside the package, an import only this project
understands (`#…`), or a package missing from `dependencies`. It also covers
`workspace:` ranges that can't be turned into a version.

```ts
// Not like this
import { format } from '#utils/format';

// Like this
import { format } from './utils/format';
```

### AW-K003

**The package's type declarations can't be written.**

Declarations are written by the package's own TypeScript, only from code it
accepts. Install `typescript` in the package's `devDependencies` and fix the
errors it reports, or set `declarations: false` in the config.

## Project setup

### AW-P001

**An entry file doesn't exist.**

The build starts from its entry files and follows their imports. Create the
file, or point the entry option at the file your app starts from.

### AW-P002

**`auwla()` has no client entry, or it is empty.**

The browser build starts from the client entry. Set it to the file that mounts
your app: `clientEntry` in the Vite plugin, `client` in the Bun plugin.

```ts
// Not like this
auwla()

// Like this
auwla({ clientEntry: 'src/main.tsx' })
```

### AW-P003

**A tool needs an option the app's setup doesn't have.**

`cloudflare()` needs `auwla({ serverEntry, runtime: 'cloudflare' })`. The
development server for an app with a server needs `serverEntry`. `auwla types`
needs `auwla()` in the Vite config. A Bun server build needs the `server`
option. The message names which.

```ts
// Not like this
plugins: [auwla({ clientEntry: 'src/main.tsx' }), cloudflare()]

// Like this
plugins: [auwla({ clientEntry: 'src/main.tsx', serverEntry: 'server.ts', runtime: 'cloudflare' }), cloudflare()]
```

### AW-P004

**The Worker's config turns off Node compatibility.**

The server keeps each request's context with `AsyncLocalStorage`, which a
Worker has only with Node compatibility. Remove `no_nodejs_compat` from
`compatibilityFlags` in `cloudflare.config.ts` or `compatibility_flags` in
`wrangler.jsonc`.

### AW-P005

**The runtime the app runs on can't be started.**

The development server runs the app's server with the runtime `auwla()` names
(`bun` unless set). Install it, or set `runtime` to one you have.

### AW-P006

**The server entry is loaded without the development server.**

In development the server entry gets its pages from the development server.
Start development with `auwla dev`. To run the server alone, build the app
first.

### AW-P007

**The build loads more JavaScript than its budget allows.**

The budget is how much JavaScript, gzipped, a visitor downloads before a page
works. The message names what is over. Open `.auwla/build-report.json` to see
which package or module grew, then load it with the route that needs it.

```ts
// Not like this: a chart package imported where every page loads it
import { Chart } from 'chart-kit';

// Like this: imported by the page that shows it, which loads with its route
<Reports route="/reports" />
```

If the growth is wanted, raise the budget. A size is bytes, or a number with
`B`, `kB`, `KiB`, `MB` or `MiB`: `budget: { initial: '70 kB' }`.

### AW-P008

**`auwla start` needs a build for the configured runtime.**

Run `auwla build` before `auwla start`, and rebuild after switching the runtime.

### AW-P009

**The standalone compiler needs Wrangler to start a built Cloudflare Worker.**

Install `wrangler` in the project and run `auwla start` again.

### AW-P010

**The Cloudflare Vite plugin version needs to match the project config.**

Use v2 with `cloudflare.config.ts` and the `cf` CLI. Use v1 with `wrangler.jsonc` and
Wrangler. See [Cloudflare Workers](../deploying.md#cloudflare-workers) for the two build flows.

## Syntax and TypeScript

### AW-T001

**The file isn't valid JavaScript, TypeScript or JSX.**

The compiler reads the whole file before compiling it, so it stops at the first
syntax mistake. An unclosed bracket or tag above the marked spot is a common
cause.

### AW-T003

**A TypeScript construct does something at run time that Auwla doesn't convert.**

Auwla removes types itself. Write the same thing in plain JavaScript with type
annotations, such as an object instead of an `enum`.

### AW-T004

**A `namespace` holds an export list, a default export or `import … = require(…)`.**

TypeScript itself refuses these inside a namespace.

```ts
// Not like this
namespace Shapes { const square = 4; export { square }; }

// Like this
namespace Shapes { export const square = 4; }
```

## Warnings

### AW-W001

**A browser-only global is read while a component renders.**

The server has no `window`, `document` or `localStorage`, so rendering the page
there fails and the browser renders it instead. Read it in an `$effect` or an
event handler, which run only in the browser.

```tsx
// Not like this
const width = window.innerWidth;

// Like this
let width = 0;
$effect(() => { width = window.innerWidth; });
```

### AW-W002

**A package will be sent to the browser with an interactive server page.**

The page's components run in the browser too, with everything they import. If
the package is meant for the server only, use it in the server function that
renders the page and pass the result as a prop.

### AW-W003

**An element's `leave` exit failed** (browser console).

Its `leave` class or function threw or was rejected, so the element was removed
without its exit. A `leave` function returns a promise that settles when the
exit is done.

### AW-W004

**The page has HTML from the server, but the client entry can't adopt it** (browser console).

Adopting server HTML needs the hydration runtime, so the page is rendered again
in the browser. Import it in the client entry, before `mount`:

```ts
import '@auwla/runtime/hydrate';
```

### AW-W005

**A value shows something older than what it is computed from** (browser console, development only).

Something edited the data it reads where the compiler couldn't see: in a file
it doesn't compile, inside a library, or through a value it can't follow. Make
the edit in compiled code, such as the component itself.

```ts
// Not like this: a library function pushes into `rows`
addRow(rows, row);

// Like this
rows.push(row);
```

### AW-W006

**The Worker has no Durable Object binding for live updates** (server log).

Live readers hear of changes made on other Worker isolates through that
binding, so without it each hears only of its own. Deploy with the
`wrangler.json` the build writes, which declares it.

### AW-W007

**A live key is too long to send to the app's other instances** (server log).

Changes reach live readers on other instances through a shared bus that carries
messages up to 7,500 bytes. Use a short key that names the data.

```ts
// Not like this
live: (context, filter) => [JSON.stringify(filter)]

// Like this
live: (context, filter) => [`orders:${filter.status}`]
```

### AW-W008

**A WebSocket room message is too large to send to the app's other instances** (server log).

People connected to this instance got it; people on other instances didn't.
Send less in one message, such as an id the client reads the rest by.

### AW-W009

**A request took longer than `requestTimeout` and was answered 504** (server log).

The server answers a request that hasn't started its response in time, so a
stuck handler can't hold the connection open. Find what the handler waits on,
or raise the limit.

```ts
// Not like this
serve({ define })

// Like this
serve({ define, requestTimeout: 120_000 })
```

### AW-W010

**A library's object is made again many times** (browser console, development only).

You made the object from a value of yours, and that value keeps changing, as in
an animation. Auwla makes the object again each time, so that it always fits the
value. That takes time, and each new object starts from nothing: a map is back
at its first place, and a color you gave it later is gone.

Make the object once, and change it.

```ts
// Not like this: a new paint for each new `level`
const paint = new MeshStandardMaterial({ opacity: level });

// Like this
const paint = new MeshStandardMaterial();
$effect(() => { paint.opacity = level; });
```

The same happens when you give the library an object of yours and change that
one. Change it through the library's object.

```ts
const uniforms = { time: { value: 0 } };
const water = new ShaderMaterial({ uniforms });

// Not like this
uniforms.time.value = now;

// Like this
water.uniforms.time.value = now;
```

## Bugs in Auwla

### AW-B001

**The compiler got your code wrong.**

Your code is fine. Please report the message with the code around the marked
line. Until it is fixed, writing the marked code another way, such as a helper
function or a separate variable, usually avoids it.

## `.auwla` markup

### JPX1001

**A closing tag doesn't match the element it closes, or has no `>`.**

A closing tag closes the nearest open element.

```auwla
// Not like this
<p>…</div>

// Like this
<p>…</p>
```

### JPX1002

**An element is never closed.**

Add its closing tag after its last child, or write it as `<Tag />`.

### JPX1003

**A string or quoted text is never closed.**

Add the closing quote or backtick.

### JPX1004

**An expression is unfinished when the element ends.**

```auwla
// Not like this
<p>{count +}</p>

// Like this
<p>{count + 1}</p>
```

### JPX1005

**Children aren't separated correctly.**

Children are separated by spaces or new lines. A comma makes one comma
expression, and a tag written directly after a value is read as a less-than
comparison.

```auwla
// Not like this
<p>count<span>"items"</span></p>

// Like this
<p>count <span>"items"</span></p>
```

### JPX1006

**An `if` or `for` in markup has children without braces.**

```auwla
// Not like this
if (open) <Menu />

// Like this
if (open) { <Menu /> }
```

### JPX1007

**The `{` of an `if` or `for` block is never closed.**

Add the `}` after the block's last child.

### JPX1008

**A `(` that starts an attribute value has no matching `)`.**

```auwla
// Not like this
disabled=(count === 0

// Like this
disabled=(count === 0)
```

### JPX1009

**An attribute value is missing, or isn't a single name without delimiters.**

A value without quotes, `(…)` or `{…}` ends at the next space, so only a single
name can be written that way.

```auwla
// Not like this
value=count + 1

// Like this
value={count + 1}
```

### JPX1010

**A `for` in markup isn't written `for (const item of items)`.**

A `for` in markup repeats its children for each item of a list. For a range of
numbers, loop over an array of them.

### JPX1011

**The `(` of an `if` or `for` in markup has no matching `)`.**

```auwla
// Not like this
if (items.length > 0 {

// Like this
if (items.length > 0) {
```

### JPX1012

**A `{` in quoted text has no matching `}`.**

In quoted text, `{…}` inserts a value. Close it, or write `\{` for a literal
brace.

### JPX1013

**`{}` in quoted text has nothing inside.**

Put a value inside, or write `\{` for a literal brace.

### JPX1014

**A `{…}` in quoted text isn't one expression, or inserts a bare number.**

`{…}` inserts one value. In a quoted attribute, `{3}` inserts the number 3, so
a pattern such as `\d{3}` would lose its braces.

```auwla
// Not like this
pattern="\d{3}"

// Like this
pattern={"\\d{3}"}
```

### JPX1015

**A statement is written in markup where it can't be.**

Only a `const` can be declared in markup, inside an `if` or `for` block, where
it is worked out again from what it reads. State goes before the `return`.
`return`, `break` and `continue` have nothing to leave in markup: filter the
list before the `return`, or choose with `if`/`else`.

```auwla
// Not like this
for (const item of items) {
  if (item.hidden) continue
  <li>{item.name}</li>
}

// Like this
for (const item of items.filter((item) => !item.hidden)) {
  <li>{item.name}</li>
}
```

## `<style>` in `.auwla` files

### CSS1001

**A `<style>` tag has an attribute it doesn't accept, or a named style is misplaced.**

A style block is `<style>` (local to its component), `<style global>`, or
`<style id="name">`, a named style at the top of the module that others reuse
with `@use`.

### CSS1002

**A `<style>` block has no `</style>`.**

### CSS1003

**A `<style>` block is inside markup or a nested function.**

Styles are read when the app is built, so a `<style>` block goes at the top of
the module or directly in a component's body.

### CSS2001

**A condition (`@.name:`, `@700:`) or viewport group (`@700 { }`) isn't written correctly.**

A condition is one value of a property, inside a style rule:

```css
.card {
  color: black @.dark:white;
  padding: 8px @700:16px;
  @700 { gap: 24px; }
}
```

The message names the part that is wrong: the space before `@`, the class name
or width, the `:`, the value before or after, the place of the rule, or a `!`
that isn't a final `!important`.

### CSS3001

**A `@use` or named style can't be resolved.**

`@use("./Cards.auwla", "card-look");` copies a named style from another module.
The message says whether it is written wrongly, names a module or style that
doesn't exist, two named styles share an id, or styles use each other in a
circle.

### CSS3002

**A local style isn't made of complete rules.**

A local style is scoped rule by rule, so each rule is a complete selector with
its declarations in braces. Rules that apply to the whole page, such as
`@font-face`, go in `<style global>`.
