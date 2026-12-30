# Adding a page

For whoever writes these docs.

## Where it goes

| It is about | Folder |
| --- | --- |
| how to write the app | `writing/` |
| something the device can do | `features/` |
| an API of the web: `window`, `document`, an element | `web/` |
| running or publishing it | `running/` |
| facts to look up | `reference/` |

One page per subject. Then add a line for it in [README.md](./README.md), and for a feature in the table of
[features/README.md](./features/README.md) instead.

## Rules

- Write only what differs from the web. For the rest, link to `docs-next`.
- Describe how it is now. No history, and no "new".
- Say where something does not work, on the page about it. If it is not built yet, add it to
  [What does not work yet](./reference/limits.md) too: in its table, with what to do instead, and in the list below, with how it
  could be closed. Remove both once it works.
- Each fact has one place. Other pages link to it.
- How it is built inside goes in `wiki7/`, not here.
- A bug that a normal web app has too goes in [Bugs in core Auwla](./auwla-bugs.md).

## A feature's page

```md
# What it is, in the reader's words

The shortest example that works.

One or two sentences on what happens when it runs.

- What the person sees, and is asked.
- What differs between the browser, the desktop and Android.
- Limits.
```
