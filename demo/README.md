# Demo

The full-stack starter, running on this repository's packages. Delete the folder when you're
done; nothing else depends on it.

```bash
cd demo
bun run dev      # development server with hot updates
bun run build    # production build into dist/
bun run start    # run the built server
```

The packages come from the repository's `node_modules`, so there's nothing to install. After
changing a package, rebuild it (`bun run build` at the root) and restart.

| File | What it shows |
| --- | --- |
| `src/App.auwla` | A component: state, a live read, a form, `if` and `for`, scoped styles |
| `server/functions/notes.ts` | Server functions: `getNotes` is live, `addNote` updates it |
| `server/services/notes.ts` | A service, the notes kept in memory |
| `server.ts` | The server: renders the app and answers its functions |

Open the page in two tabs: a note added in one shows in both.
