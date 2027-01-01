# @auwla/adapters

Connects the server of an [Auwla](https://auwla.dev) app to where it runs.

| Import | For |
| --- | --- |
| `@auwla/adapters/bun` | Bun |
| `@auwla/adapters/node` | Node |
| `@auwla/adapters/cloudflare` | Cloudflare Workers |

**You don't use this yourself.** `auwla build` puts the right one in the built server, from the `runtime` you choose in
`vite.config.ts`.

- [Deploying](https://auwla.dev/docs/deploying)
