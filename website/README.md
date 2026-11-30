# Auwla website and playground

From the repository root, install the workspace and build its local packages.

```powershell
bun install
bun run build
bun run --cwd website dev
```

Open <http://127.0.0.1:3080>. The main routes are `/`, `/docs`, `/playground`,
`/playground/list`, and `/playground/notes`.

The `/docs` section renders Markdown directly from `../docs-next/`. The overview
comes from `README.md`, and each guide and reference has its own URL. Edit the
Markdown there to update the content. The guide index in `docs-next/README.md`
sets the sidebar and reading order. The server applies Auwla's editor grammar
to JSX+ examples. Auwla server functions supply the sidebar and pages, and
`$routed` retains their results in the browser's route state.

```powershell
bun run --cwd website check
bun run --cwd website build
$env:PORT = '3080'
bun run --cwd website start
```

The editable examples send one `App.auwla` module to the Bun server for compilation.
Run the edited example with **Run** or **Ctrl/Command + Enter**.
The browser runs the bundled result in an isolated iframe and shows the raw compiler output
and preview console separately. The compiler accepts the listed browser-safe Auwla packages
and styles declared in that module.

Live Notes runs on the site's own Auwla server. Each visit starts a temporary in-memory
session shared by that page's two previews. The example includes a read-only view of the
server functions. Sessions expire after 30 minutes or when the server restarts.
