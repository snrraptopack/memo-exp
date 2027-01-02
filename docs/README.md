# Auwla

Auwla is a reactive compiler. You write ordinary JavaScript or TypeScript, and
the page updates when the values it reads change.

You can write components in standard `.tsx` or in `.auwla`. We prefer `.auwla`
and use it in these guides:

```auwla
export function Counter() {
  let count = 0;
  const doubled = count * 2;

  function increment() {
    count++;
  }

  return (
    <button onClick=increment>
      "{count} × 2 = {doubled}"
    </button>
  );
}
```

`count` is a normal variable. Clicking the button changes it, and the text updates.
`doubled` is computed from `count`, so it updates too. You don't wrap anything in
`useState` or a signal.

The compiler reads your code at build time, sees which values depend on
which, and outputs JavaScript that updates only the parts of the page that changed.
Components run once. There is no virtual DOM.

Data works the same way. `$fetch('/api/user')` gives you the user, not a promise,
and the parts of the page that use it wait until it arrives.

Reactivity can start on the server too. A [live server function](./server-live.md)
keeps its result up to date in every subscribed browser. When a note is saved in
one tab, the server runs the live read again and the list updates in both tabs.

Start a project with:

```bash
npx auwla-create@latest
```

It asks whether your app has a server and where it runs, and sets everything up. See
[Getting started](./getting-started.md).

## Docs

Follow the guides in order when learning Auwla. Each section uses the pieces you
already know and adds one more part of an app.

### Start here

Set up a project and learn how TypeScript and markup fit together in an `.auwla`
file.

- [Getting started](./getting-started.md)
- [Writing `.auwla` files](./auwla-files.md)

### Build the interface

Start with a value that changes. Use a DOM event to change it, show different
markup as it changes, then split the interface into components.

- [State and derived values](./state-and-derived.md)
- [Events](./events.md)
- [Two-way bindings](./bind.md)
- [Event modifiers](./event-modifiers.md)
- [Conditionals and lists](./conditionals-and-lists.md)
- [Components](./components.md)
- [Head management](./head-management.md)
- [Refs](./refs.md)
- [Effects](./effects.md)
- [You might not need an effect](./you-might-not-need-an-effect.md)

### Style the interface

Add styles to the components and bring in the images and fonts they use.

- [Styling](./styling.md)
- [Images, fonts and site files](./assets.md)

### Build an app

Give the interface pages and URLs. Load and submit data from those pages. Look into
the running app, and hand what you see to your coding agent.

- [Routing](./routing.md)
- [Transitions and animations](./view-transitions.md)
- [Data](./data.md)
- [Devtools](./devtools.md)

### Run an Auwla server

Set up the server and give your components typed reads and writes. Then choose
how pages render, add access checks, and connect live reads to the systems that
change the data.

- [Server](./server.md)
- [Server functions](./server-functions.md)
- [Services](./server-services.md)
- [Server rendering](./server-rendering.md)
- [Server-rendered components](./server-components.md)
- [Middleware](./server-middleware.md)
- [Cookies and sign-in](./server-auth.md)
- [Live data](./server-live.md)
- [Streaming and WebSockets](./server-streaming.md)
- [External backends and APIs](./server-integrations.md)
- [Server tracing](./server-tracing.md)
- [Dates, numbers and languages](./dates-and-languages.md)

### Prepare for production

Review how the pieces fit together, then protect and deploy the app. Package
components and helpers when you need to share them across apps.

- [Best practices](./best-practices.md)
- [Security](./security.md)
- [Checking your app](./checking.md)
- [Deploying](./deploying.md)
- [Several server instances](./server-instances.md)
- [Publishing packages](./packages.md)

### Targets

Platform-specific guides for running and deploying Auwla apps.

- [Bun](./targets/bun.md)
- [Node.js](./targets/node.md)
- [Cloudflare Workers](./targets/cloudflare.md)
- [Vercel](./targets/vercel.md)

### Native (Experimental)

Write as one: compile your standard Auwla web app — HTML tags, CSS, reactivity,
routing, and server functions — into a native desktop, Android or iPhone app with a
single command. The iPhone app runs in the simulator so far.

- [Overview and getting started](./native/README.md)
- [HTML, styling, forms, media and motion](./native/ui-and-styling.md)
- [Routing, data, server and storage](./native/routing-and-data.md)
- [Device and native APIs](./native/device-apis.md)
- [News from your server (push)](./native/push.md)
- [Links that open your app](./native/links.md)
- [Your own native code (plugins)](./native/plugins.md)
- [Web APIs, DOM and npm packages](./native/web-apis-and-packages.md)
- [The desktop app](./native/desktop.md)
- [Running and publishing](./native/running-and-publishing.md)
- [Configuration, CLI and troubleshooting](./native/config-and-cli.md)

### Further reading

See how a click changes what the page shows, review the current limits, or look
up familiar patterns when moving from Next.js.

- [How it works](./how-it-works.md)
- [What Auwla doesn't do yet](./limits.md)
- [Coming from Next.js](./coming-from-nextjs.md)

### Reference

- [Runtime](./reference/runtime.md)
- [Data](./reference/data.md)
- [Router](./reference/router.md)
- [Server](./reference/server.md)
- [Utils](./reference/utils.md)
- [JSX attributes](./reference/jsx.md)
- [CLI](./reference/cli.md)
- [Vite plugin](./reference/vite-plugin.md)
- [Compiler API](./reference/compiler-api.md)
- [Errors](./reference/errors.md)
