# live-pulse

This is a full-stack **Auwla** app (not React) running on **Cloudflare Workers**.

State is plain TypeScript — both `let` bindings you reassign and `const`
objects, arrays, `Map`, `Set`, and classes you mutate in place. Derived values
are plain `const` calculations that stay in sync automatically. There is no
virtual DOM, no signals, and no hooks; components run once.

## Commands

Run `npm run check` after edits to verify types (including `.auwla` files,
generated `#server-functions/*` types, and Cloudflare binding types).

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the app in `workerd` with local bindings; edits update the page in place. |
| `npm run check` | Regenerates server types and type-checks the app, `.auwla` files included. |
| `npm run build` | Builds the Worker and static assets into `.cloudflare/output/v1/`. |
| `npm run preview` | Runs the built Worker locally through `auwla start`. |
| `npm run deploy` | Builds and deploys to Cloudflare (`cf deploy --prebuilt`). |
| `npm run cf-typegen` | Regenerates binding types in `.cloudflare/types/` from `cloudflare.config.ts`. |

## Project layout

- `src/App.auwla`: root layout and routes (`/`, `/room/:code`, not found), Worker-rendered first and hydrated on the client.
- `src/Home.auwla`: home page with the lobby canvas, room creation, join form, and live room list.
- `src/RoomPage.auwla`: room page for `/room/:code`.
- `src/CanvasStudio.auwla`: live canvas, drawing tools, palette, and presence UI.
- `src/lib/canvas-art.ts`: drawing and grid helpers.
- `shared/protocol.ts`: types, palette, and room helpers shared by browser and server.
- `src/main.ts`: browser entry.
- `server.ts`: Worker entry calling `serve({ define })` and `app.ssr(App)`.
- `server/define.ts`: `createDefine<RequestState, Platform>()` typing `context.platform.env`.
- `server/functions/canvas.ts`: `getRooms`, `getPresence`, `createRoom`, and the `joinCanvas` WebSocket room, imported in components from `#server-functions/canvas`.
- `server/services/canvas.ts`: rooms, pixels, and painters in the `DB` D1 binding, exposed on `context.services.canvas`.
- `cloudflare.config.ts`: Worker name and Cloudflare bindings (`DB`, a D1 database). Run `npm run cf-typegen` after changing bindings.

## Writing Auwla code

1. **Read the guide before you implement.** Read the Auwla docs for the feature
   you are building and use the framework's built-in APIs instead of inventing
   helpers.
2. **Write code people can read.** Use descriptive names, one statement per
   line, and blank lines between logical steps. Write `if`, `else`, and loop
   bodies as full blocks. Give multi-step event handlers names and keep them
   above the markup. Put `<style>` blocks after the component code.
3. **Organize by feature.** Keep a feature's components, state, and helpers
   together. Give each substantial component its own file and keep `App.auwla`
   focused on composing routes and layouts. Put validation, parsing, and
   reusable calculations in `.ts` files alongside the feature.
4. **Keep state with its owner.** Use ordinary `let` bindings and `const`
   objects, arrays, `Map`, `Set`, and classes mutated in place. Declare derived
   values as plain calculations (`const remaining = notes.filter(...).length`).
   Do not use React habits (`useState`, `useEffect`, memoization, or fetching
   inside effects). Use `$effect` and `$cleanup` only for side effects such as
   storage, timers, or browser APIs.
5. **Follow `.auwla` markup conventions.** Quote literal text (`"Hello {name}"`
   or `"{remaining} open"`), write child expressions bare (`note.text`), and
   use bare attribute values only for a single identifier (`onInput=updateText`;
   otherwise `value={text}`, `disabled=(form.pending)`, or
   `onClick=(() => void deleteNote(note.id))`). Use `if` / `else` and `for`
   directly in markup with stable keys (`key={note.id}`). Use `<style>` for
   file-scoped CSS and `<style global>` for global styles. Standard `.tsx` files
   also work.
6. **Use built-in data and routing APIs.** Call server functions directly from
   `#server-functions/<path>` (for example `#server-functions/notes`; reads
   return values, not promises) and use `$fetch` for external HTTP reads,
   `Group` for loading/error UI, and `$forms` for form pending and validation
   state. Use `route="/path"`, `route-to`, `$routed`, and `navigate()` for
   navigation — never `window.location`. After signing in or out, call
   `reloadData()` then `navigate()`.
7. **Choose the live API that matches the job.** Use `live` on reads with
   matching `updates` keys on mutations to keep query results current across
   browsers. Use `async *get` to stream progress from one request. Use a
   `websocket` server function and `$track(room).status` for two-way rooms. Use
   `refresh` on a live read to poll for external changes.
8. **Keep server functions thin.** Put app-facing endpoints in
   `server/functions/` using `define.function({ get | post | patch | delete, live, updates })`
   and return `error(body, { status })` for expected failures. Put shared
   resources in `server/services/` with an explicit `export const ... = define.service(...)`,
   shared access checks in middleware, and reusable logic in `server/helpers/`.
9. **Verify the behavior through the app.** Run `npm run check` and exercise
   the user flow you changed.

## Runtime notes (Cloudflare Workers)

- Bindings live in `cloudflare.config.ts`. Read them as `env.DB` (import `env`
  from `cloudflare:workers`) in services, or `context.platform.env` in server
  functions and middleware. Local secrets go in `.dev.vars`.
- `server/services/canvas.ts` creates its two tables (`rooms` and `painters`)
  with `CREATE TABLE IF NOT EXISTS` on first use, then inserts the seeded rooms
  with `INSERT OR IGNORE`. There is no migration step.
- Presence uses the live read `getPresence` with a 10-second `refresh`, D1
  `last_seen` timestamps, heartbeat messages, and a short close timer, because
  Auwla calls a socket session's `close()` once right after the first snapshot
  and Workers have no shared timer to prune idle painters.
- Live reads and WebSocket rooms run on Auwla's generated Durable Objects
  (`AuwlaLiveHost` and `AuwlaWebSocketHost`), added automatically during dev
  and builds. For high concurrency or multi-tenant isolation, configure
  `live: { shards, partition }` (and `socketHost: 'per-room'` for WebSocket
  rooms) in `serve()`. See `targets/cloudflare.md` and `server-instances.md`.

## Documentation

Read the installed Auwla docs at `node_modules/@auwla/vite/docs/llms.txt`
before assuming behavior — starting with **Best practices**
(`node_modules/@auwla/vite/docs/best-practices.md`) and **State and derived
values** (`node_modules/@auwla/vite/docs/state-and-derived.md`), then `.auwla`
syntax (`auwla-files.md`), events, conditionals & lists, components, refs,
effects, styling, routing, data & forms, followed by server functions, services,
middleware, auth/cookies, live data, streaming & WebSockets, server rendering,
multi-instance buses, security, and deployment and the Cloudflare Workers guide
(`targets/cloudflare.md`).
