# Fieldnotes

A small expedition journal with a server: pages, server functions, services, sign-in and optimistic notes.

```bash
bun run example:fieldnotes
```

| File | What to look at |
| --- | --- |
| `server.ts`, `server/define.ts` | The server, its middleware, and the state of a request |
| `server/config/` | Services that depend on each other |
| `server/functions/expeditions.ts` | Server functions that read, add and remove |
| `src/App.tsx` | Nested routes and links |
| `src/Home.tsx` | `$fetch`, `$track` and `Group` |
| `src/ExpeditionDetail.tsx` | `$routed` on the server, an optimistic note, and a question before you leave a draft |

Try it: open an expedition, write a note and go to another page without saving. Then send a note with "spam" in it: it
shows at once, and goes away again with the server's error.
