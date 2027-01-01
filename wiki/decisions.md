# Decisions

Choices that are settled, each with its reason. The date is when it was decided: comments in the code name
it. A decision that is replaced is edited here, not kept beside the new one.

## What the program means

| Date | Decision | Why |
| --- | --- | --- |
| 2026-10-18 | Reactivity comes from what a value depends on, never from `let` or `const`, a method's name or how the code is spelled. | It is JavaScript, replayed in the page ([rules](rules.md)). |
| 2026-10-19 | The page is updated at the end of every synchronous stretch, before each `await` too. | It follows what the console would show. |
| 2026-10-19 | A loop in a component's body is replayed with the value it builds, as an `if` is. | `for … sum += x` and `reduce` are the same derivation. |
| 2026-10-19 | In an effect, `x++` is a write and not a read, and an effect's own writes do not run it again. | Every counting effect would loop. |
| 2026-10-19 | A component may reassign a prop. That holds until the parent passes a different value. | The parent owns the prop, so its next value wins. |
| 2026-10-19 | Destructuring a request is valid: `const { name } = $fetch(…)`. | Every valid JavaScript program is accepted. |
| 2026-10-20 | A value follows its inputs until later code first assigns it, and then holds what was assigned. Registering a callback does not freeze it. | One rule for handlers, effects and all callbacks. |
| 2026-10-20 | A server function that is not a GET is called only from code that runs later. In a component's or module's body it is a compile error. | A change must not happen because something was shown. |
| 2026-10-21 | A global the program never writes is no input: `Math`, `setInterval`, `document.title`. One it assigns is. | Otherwise every call of a browser function would count. |
| 2026-10-21 | A call nobody can look into is never run again just because its component updated, only when an input changed. Functions that escape report the state they read. | JavaScript runs it once. |
| 2026-10-24 | A plain statement in a block that returns runs when control reaches it and what it reads changed since, or when it was not reached before. One that declares or uses the block's own variables runs each time. | The return needs those variables. |
| 2026-10-26 | Locals made in an effect belong to that run: its cleanup sees their values. An outer name read in the cleanup gives the current value. | A cleanup releases what its run made. |
| 2026-10-27 | `$fetch(null)` is a loaded `null` that nothing waits for, and its status stays `idle`. | No request ran. |
| 2026-11-05 | A write that leaves the same primitive changes nothing and runs nothing again. A new object is a change, even with equal contents. | Comparing contents would need a deep copy of everything that is read. |
| 2026-11-05 | A plain object literal is updated field by field: a field is computed again only when what it reads changed. | Editing one field keeps the others. |
| 2026-11-05 | A known reading method with a callback that only computes does not build the value it reads, so nothing waits for it. An unknown method or an edit does. | `items.length` shows while a total still waits. |
| 2026-11-05 | In a plain function, a value is computed again only for a change the compiler can see. What only an unknown call might change runs once. | So does JavaScript. |
| 2026-11-15 | A statement in a component's body that builds no value runs again when a value it read changed. Its own writes, and reads in a callback it only creates, do not count. | `if (count > 10) log(count)` has to keep working. |
| 2026-11-16 | A component takes one props object. A second parameter is a compile error. | It is an ordinary function. |
| 2026-11-16 | Edits are not reads: a value made by a call that only edits state is not made again when that state changes. | `const countAtom = atom(0)` must stay the same atom. |
| 2026-11-16 | `$snapshot(value)` takes a value once. Only the whole initializer of a declaration may call it. | The one way to say "do not follow this". |
| 2026-11-16 | `$effect` and `$cleanup` are called directly or are a compile error, and so is an element with `innerHTML` and children. | These would show something wrong; nothing else is refused. |
| 2026-11-17 | Conditions are JavaScript, or `if` in `.auwla`. There are no conditional attributes. | One way to say it. |
| 2026-11-18 | State that a package hides (a store's closure) shows: a call on a value the package made tells its readers when it ends. | People use such packages without wrapping them. |
| 2026-12-31 | A call of code nobody compiled is only noted. What it was handed is compared once, as the handler ends ([the rule](compiler/handlers.md#a-call-is-only-noted)). | Comparing around each call served nobody and was slow. |
| 2026-12-31 | What a library made is compared only where the page goes by it, and is made again only for the program's own data ([the rule](compiler/state-and-derived.md#what-a-library-made)). | No list of libraries to keep, and a 3D scene stays fast. |

## How it is compiled

| Date | Decision | Why |
| --- | --- | --- |
| 2026-10-18 | What the compiler cannot prove takes a general, correct path. It is never an error. | [Rules](rules.md), 4 and 10. |
| 2026-10-19 | One folder per concept. Fast paths live in `optimize/` and fall back to the general rule. | A fix touches one place. |
| 2026-10-20 | No virtual DOM, no signals, no proxies: plain variables, one update function per component, and derived values kept by version. | Ordinary edits work as written. |
| 2026-10-25 | A child updates only when a prop changed, or an edit reached a value that is passed again. | Work follows the change. |
| 2026-10-25 | A keyed list is matched from its array by a list region with compiled rows, not by a slot for each row. | It is the fastest shape we have measured. |
| 2026-10-26 | No event delegation: each row has a listener on its own element, which forwards to the row's current handler. | Only a native listener behaves like one. |
| 2026-11-04 | A method's name is decided when compiling: `slice` means the array's `slice`. Nothing checks it as the program runs. | A wrong method is the program's own mistake. |
| 2026-11-05 | Rows are skipped after a change of the list only where every item is proven to be closed data ([closed lists](compiler/optimize.md#closed-lists)). | Anything else could show an old text. |
| 2026-11-11 | One `catch` around a program's code is allowed, in the data runtime: for a read of a request that has not loaded, or failed ([where](compiler/sources.md#reads-the-compiler-cannot-name)). | Such a read cannot be named when compiling. |
| 2026-11-11 | Lowercase `<slot>` is the compiler's. The default slot is `children`, a named one the prop `slot:<name>`. | It is never a Web Component's slot. |
| 2026-11-12 | Every build feature is in the compiler's project and server layers. Vite, Bun and the command line only connect it. | They cannot drift apart. |
| 2026-11-16 | `.auwla` is read with no import and no option, everywhere. | No tool can forget it. |
| 2026-11-16 | `yuku` parses, analyzes and prints. It stays below 0.29 until type erasure without `strip` is measured. | One maintained library in place of our own. |
| 2026-12-05 | Compiled code reports its own edits, so a call of it is never compared. Only foreign code is. | The cost follows what changed. |
| 2026-12-06 | Reads are not recorded per object. | Tried twice: recording costs more than looking for an edit's readers when there is one. |
| 2026-12-06 | Auwla owns the nodes it makes. A library may read, measure, scroll and listen, and fills an empty element ([the contract](../docs/refs.md)). | Moving Auwla's own nodes cannot be made safe. |

## Packages

| Date | Decision | Why |
| --- | --- | --- |
| 2026-11-05 | A package from npm runs as it is. Only a native package, which ships its source, is compiled, with the app. | It keeps plain JavaScript's meaning. |
| 2026-11-05 | A native package is described by `.lib.config.ts`. Its `exports` are generated, and an app never runs an installed package's config. | One small file, and no code of others in a build. |

## Server and data

| Date | Decision | Why |
| --- | --- | --- |
| 2026-10-18 | Only a GET server function is a request of a component. The others are actions. | A change must not happen by showing something. |
| 2026-11-14 | Module state that a render can write is each request's own. The rest of the server is ordinary JavaScript. | Two people never see each other's state. |
| 2026-11-18 | A request that failed on the server sends its own message to the browser. | The page then shows what the server's HTML shows. |
| 2026-11-25 | Live readers share one check when their answers cannot differ. A `live` key does not decide it. | Sharing by key could send one person's answer to another. |
| 2026-11-25 | A form waiting for its handler is sent with `method="dialog"`, and same-origin checks trust `Sec-Fetch-Site` first. | People can type while the page loads, and proxies that end HTTPS work. |
| 2026-12-07 | On Cloudflare, one `AUWLA_LIVE` Durable Object per app serves live reads by default ([capacity](compiler/server.md#cloudflare-live-delivery-and-capacity)). | It is simple; an app splits it when it needs to. |
| 2026-12-11 | The server builds no DOM, real or fake: components are compiled to views that print HTML. | Measured about 30 times faster. |
| 2026-12-27 | A page sent whole is written as text while it renders. A page that streams uses views ([how](compiler/server-html.md)). | Nothing reads what a view keeps when a page is sent once. |

## Names and tools

| Date | Decision | Why |
| --- | --- | --- |
| 2026-11-26 | Packages are `@auwla/*`, messages start with `auwla:`, and what the browser receives uses `aw`. | Short, since it is sent with every page. |
| 2026-11-26 | `auwla-create` copies plain files: `shared/`, then `browser/` or `fullstack/`, then the folder of the chosen runtime. | A template is read and edited as an app. |
| 2026-12-01 | `@auwla/compiler/browser` compiles in a browser with the same pipeline. | For a playground. |

## Native apps

| Date | Decision | Why |
| --- | --- | --- |
| 2026-12-27 | A native app is written with [HTML tags](native/html-elements.md) alone. There is no second set of components. | An app for browsers runs as it is. |
| 2026-12-27 | What a browser does is right. Where Lynx differs, the framework closes the gap for every app. | No app works around it. |
| 2026-12-30 | What a device can do is asked with the web's own names. A plugin with native code is the last way out. | People write JavaScript, not Java. |
| 2026-12-30 | Everyday permissions follow from what the code uses. Sensitive ones need a line in `native.config.ts`. | Nobody asks for more than they know of. |
