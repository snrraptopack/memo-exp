# Auwla website

From the repository root, install the workspace and build its local packages.

```powershell
bun install
bun run build
bun run --cwd website dev
```

Open <http://127.0.0.1:3080> for the homepage and documentation.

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
