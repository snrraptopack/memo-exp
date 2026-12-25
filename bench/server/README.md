# Requests per second

How many requests a second a server answers over real connections: Auwla's own routes
and server functions, beside the same work in Bun alone, Elysia, Hono and plain Node.

```sh
bun install                       # at the repository root
bun run build                     # the packages it measures
cd bench/server && bun install    # Elysia and Hono, kept out of the workspace
bun run.ts
```

`bun run bench:server` from the root does the last step.

| Option | Effect |
|---|---|
| `--quick` | Checks every answer, with one short sample: does it all run |
| `--only=auwla-host,elysia` | Some of the servers |
| `--scenario=json,param` | Some of the scenarios |
| `--rounds=3` `--seconds=3` `--connections=64` | The size of the measurement |

## What is measured

| Server | What it is |
|---|---|
| `bun` | `Bun.serve` and a hand-written handler: the ceiling |
| `elysia`, `hono` | The same work in each, on Bun |
| `auwla` | `serve().fetch` given to `Bun.serve`, without the host |
| `auwla-host` | What `auwla build` writes for Bun and `auwla start` runs. **This is the one to compare** |
| `node` | `node:http` and a hand-written handler |
| `auwla-host-node` | What `auwla build` writes for Node |

`function` after a name is the same work as a server function, called as a page calls it.

| Scenario | Work |
|---|---|
| `text`, `json` | A fixed answer |
| `param` | One path parameter; as a function, one argument |
| `middleware` | Two middlewares: read a header, refuse without it |
| `validated write` | A JSON body checked by a Zod schema |
| `waiting read` | A path parameter, and a value that comes on a later turn, as from a database |
| `live read` | The same read by a function with `live`, called once. Functions only |
| `updating write` | A write by a function with `updates`. Functions only |

Each server's answer is compared with the expected one before it is timed. `load.ts` keeps
64 connections busy from another process, on another core where Linux allows it, and
fails on any answer that isn't a 200. The table gives the median of the rounds, and the
order of the servers alternates between them.

The work is almost nothing, on purpose, so the numbers show what the server itself costs.
One database query takes longer than all of it. Compare runs made on the same machine at
the same time; a shared machine moves by 10% on its own.

## Results: Node, and what each request makes, 2026-12-25

`main` at 76f2a2a against the Node host and the request context of the same day, in turn five times
(1.5 s each, the median), on a shared two-core VM: Node 22.24, Bun 1.5.1, 64 connections. In the same
hour plain `node` did 42,000 to 58,000. Requests per second:

| | text | json | param | middleware | validated write | waiting read |
|---|---:|---:|---:|---:|---:|---:|
| `auwla-host-node`, before | 12,163 | 14,384 | 14,499 | 13,854 | 8,858 | 14,736 |
| `auwla-host-node`, after | 35,008 | 33,849 | 33,473 | 32,925 | 26,912 | 40,624 |
| `auwla-host`, before | 111,898 | 105,600 | 97,379 | 92,707 | 51,972 | 99,276 |
| `auwla-host`, after | 134,551 | 125,928 | 121,473 | 98,707 | 54,132 | 104,315 |

| As a server function | param | validated write | waiting read | live read | updating write |
|---|---:|---:|---:|---:|---:|
| `auwla-host-node`, before | 12,681 | 8,519 | 13,962 | 8,325 | 9,899 |
| `auwla-host-node`, after | 26,349 | 24,968 | 36,038 | 27,334 | 29,451 |
| `auwla-host`, before | 63,734 | 46,263 | 83,111 | 67,760 | 69,778 |
| `auwla-host`, after | 70,144 | 51,227 | 87,488 | 71,295 | 71,944 |

The same on **Node 26.15**, three rounds. Plain `node` did 53,000 `/json` there and 40,000 validated writes:

| `auwla-host-node` | text | json | param | middleware | validated write | waiting read |
|---|---:|---:|---:|---:|---:|---:|
| before | 12,452 | 16,050 | 15,981 | 16,047 | 10,225 | 17,160 |
| after | 39,664 | 40,374 | 39,886 | 38,921 | 28,226 | 55,547 |

| As a server function | param | validated write | waiting read | live read | updating write |
|---|---:|---:|---:|---:|---:|
| before | 14,126 | 10,809 | 16,546 | 13,336 | 11,774 |
| after | 32,416 | 26,851 | 51,501 | 38,069 | 36,775 |

**Routes in Bun's own table** (`Bun.serve({ routes })`) were tried, as a way to find each route ahead of
time. Beside one `fetch` that looks at the path (three runs each), they answered 145,000 to 158,000
`/json` against 140,000 to 157,000, and 121,000 to 133,000 `/users/:id` against 136,000 to 151,000. So
nothing for a fixed path and less for one with a parameter: finding the route isn't what a request costs.

## Results: server functions, 2026-12-25

`main` at 533a220 against the faster server functions of the same day, on Bun. The machine was busy,
so these are the medians of eight short rounds (1.5 s) with the three servers in turn. Requests per second:

| | param | validated write | waiting read | live read | updating write |
|---|---:|---:|---:|---:|---:|
| `elysia` | 97,916 | 60,190 | 100,837 | - | - |
| `auwla-host`, after | 91,510 | 49,828 | 87,302 | - | - |
| `auwla-host function`, before | 52,314 | 42,420 | 67,796 | 40,785 | 49,908 |
| `auwla-host function`, after | 71,342 | 44,530 | 79,440 | 60,862 | 60,716 |

On Node a live read went from about 8,000 to 11,000; the rest changed by less than the noise.

## Results: routes, 2026-12-25

`main` at 5360ee4 against the synchronous answers of the same day, run in turn three times (2 s
each, the median) on a shared two-core VM: Bun 1.5.1, 64 connections. Elysia and `node` ran in
every round as controls, and stayed within 3% of themselves. Requests per second:

| | text | json | param | middleware | validated write |
|---|---:|---:|---:|---:|---:|
| `elysia` | 146,320 | 129,804 | 117,644 | 130,867 | 64,769 |
| `auwla-host`, before | 76,351 | 75,405 | 72,841 | 69,244 | 51,154 |
| `auwla-host`, after | 120,426 | 108,919 | 104,010 | 84,219 | 52,562 |
| `auwla-host function`, before | - | - | 51,313 | 55,000 | 42,191 |
| `auwla-host function`, after | - | - | 58,410 | 62,288 | 47,163 |
| `node` | 45,123 | 43,155 | 43,013 | 42,266 | 36,287 |
| `auwla-host-node`, before | 13,366 | 13,467 | 13,712 | 13,383 | 9,258 |
| `auwla-host-node`, after | 14,722 | 14,731 | 14,405 | 14,273 | 9,872 |
| `auwla-host-node function`, before | - | - | 12,613 | 12,486 | 8,369 |
| `auwla-host-node function`, after | - | - | 13,414 | 13,310 | 9,382 |

A server function is always asynchronous, so it gains less. The day before, the first rework had
taken `auwla-host` from about 30,000 to 75,000. Its numbers here are lower than the ones published
then, by 7 to 10%: the benchmark now wraps the application as a build does (`app-bun.ts`), with its
files and WebSockets, which it had left out.

What changed is in `wiki/compiler/server.md`, "What a request costs".
