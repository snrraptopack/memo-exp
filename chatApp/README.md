# Ember Chat

Ember is a public guest chat for exercising Auwla live data on Cloudflare Workers. It has
three channels, editable display names, and persistent room history. Each channel shows its
latest 100 messages and stores up to 500. Anyone with the link can read and send messages.

## Run locally

From the Auwla repository root, build the workspace packages if their `dist/` files are missing
or out of date.

```powershell
bun install
bun run build
cd chatApp
bun run cf-typegen
bun run dev
```

`chatApp` is a workspace package, so Bun resolves `@auwla/*` from this checkout. For a live
check, open the same channel in two independent browser sessions. Change each display name,
send messages from both sessions, and compare their history. Open a different channel to
check that its history stays independent. Reload a tab to check that messages persist.

## Run the production build locally

```powershell
bun run check
bun run build
bun run start --port 3097
```

## Deploy to Cloudflare

```powershell
bun run deploy
```

The script builds and deploys with `dist/ssr/wrangler.json`. The generated configuration
includes Auwla's live host as well as the `CHAT_ROOMS` Durable Object binding. Wrangler uses
the Cloudflare account you have authenticated with. Share the Worker URL printed by Wrangler.

## How a message reaches another tab

`sendMessage` validates the draft and writes it through the exported `rooms` service.
Each channel has its own SQLite Durable Object, where the send rate check and insert run in
one transaction. The browser's draft ID makes retrying a recent send idempotent. A successful
send invalidates `['messages', room]`. The framework's `AUWLA_LIVE` Durable Object coordinates
that invalidation. Auwla re-runs `getMessages` for the channel and delivers the updated
history to subscribed browsers using server-sent events (SSE). Browsers submit new messages
with HTTP POST. The guest identity comes from an HTTP-only cookie. Display names are stored
in the browser and appear on new messages.

Room storage scales separately from live delivery. All channels use the same Auwla live
host. A send wakes the readers of its own channel, and each browser receives either a
patch or a snapshot of the latest result. Local workerd checks covered 16 concurrent
sends and a duplicate retry. Capacity on a deployed Worker remains unmeasured.

See [Live data](../docs-next/server-live.md), [Services](../docs-next/server-services.md),
[Deploying to Cloudflare](../docs-next/deploying.md#cloudflare-workers), and the
[live delivery design notes](../wiki/compiler/server.md#cloudflare-live-delivery-and-capacity).
