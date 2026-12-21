# auwla-create

Creates an [Auwla](https://github.com/snrraptopack/memo-exp) app.

```bash
npx auwla-create@latest
# or
bunx auwla-create@latest
pnpm dlx auwla-create@latest
```

It asks for a folder, whether the app has a server and, if so, where the server runs: choose
with the arrow keys and Enter. Then it offers to install the dependencies and start a git
repository.

| Template | What you get |
| --- | --- |
| Browser | A browser-only app that builds to static files. |
| Full-stack on Bun | Server rendering, server functions and live data; the built server runs on Bun. |
| Full-stack on Node | The same, run on Node 24.11 or later. |
| Full-stack on Cloudflare | The same, run as a Cloudflare Worker, with notes kept in a KV namespace, typed bindings, local secrets and a deploy script. |
| Universal | A browser-only app that also runs in a desktop window and on a phone, from the same files (`@auwla/universal`). |
| Universal full-stack on Bun or Node | The same with a server, which the desktop and phone apps reach for their data too. |

Every full-stack starter is a small notes app: the page is rendered on the server, a form adds a
note, and every open tab shows it through a live read. The universal starters are written with the
universal components (`View`, `Text`, `TextInput`, `ScrollView`), and add `desktop`, `phone`
and `android` scripts: `auwla desktop` opens the app in a desktop window, `auwla phone` serves it to
Lynx Explorer on a phone with a QR code, and `auwla android` builds it as an Android app of its own.

## Without questions

```bash
npx auwla-create@latest my-app --template fullstack --runtime cloudflare
```

| Option | Meaning |
| --- | --- |
| `--template browser\|fullstack\|universal\|universal-fullstack` | A browser-only app, or one with a server; a universal one runs on the desktop and phones too |
| `--runtime bun\|node\|cloudflare\|vercel-bun\|vercel-node` | Where a full-stack app's server runs (`bun` or `node` for a universal one) |
| `--no-install` | Don't install the dependencies |
| `--no-git` | Don't start a git repository |
| `--yes`, `-y` | Take the defaults for anything not given |

Without a terminal to ask in, as in CI, it takes the defaults: a full-stack app, on Bun when Bun
ran it and on Node otherwise, installed, with a git repository.

## How the templates are kept

`templates/` holds plain files. A project is `shared/`, then `browser/` or `fullstack/`, then for
a full-stack project its folder in `runtime/`. A universal project adds `universal/browser/`, or
`universal/fullstack/` and its runtime's folder in `universal/runtime/`. A later file replaces an
earlier one at the same path, and the `package.json` files are merged. `tests/templates.test.ts`
type-checks, builds and runs each one in a browser; `packages/universal`'s smoke checks run the
universal ones on the desktop.
