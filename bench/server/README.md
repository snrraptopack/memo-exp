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

Each server's answer is compared with the expected one before it is timed. `load.ts` keeps
64 connections busy from another process, on another core where Linux allows it, and
fails on any answer that isn't a 200. The table gives the median of the rounds, and the
order of the servers alternates between them.

The work is almost nothing, on purpose, so the numbers show what the server itself costs.
One database query takes longer than all of it. Compare runs made on the same machine at
the same time; a shared machine moves by 10% on its own.

## Results, 2026-12-24

`main` at 421e24c against the server rework of the same day, run in turn three times (2 s
each, the median) on a shared two-core VM: Bun 1.5.1, 64 connections. Elysia and `node` ran in
every round as controls. They stayed within 5% of themselves, except Elysia's `json`,
which moved by 25% between the two. Requests per second:

| | text | json | param | middleware | validated write |
|---|---:|---:|---:|---:|---:|
| `elysia` | 104,931 | 111,696 | 90,025 | 106,681 | 58,248 |
| `auwla-host`, before | 30,803 | 30,127 | 30,672 | 27,242 | 24,718 |
| `auwla-host`, after | 78,614 | 76,899 | 71,837 | 66,587 | 45,782 |
| `auwla-host function`, before | - | - | 26,795 | 27,796 | 18,591 |
| `auwla-host function`, after | - | - | 50,726 | 48,888 | 39,253 |
| `node` | 40,958 | 41,632 | 41,952 | 38,843 | 34,313 |
| `auwla-host-node`, before | 7,641 | 9,099 | 9,238 | 8,602 | 6,722 |
| `auwla-host-node`, after | 13,069 | 13,195 | 13,219 | 12,606 | 8,586 |
| `auwla-host-node function`, before | - | - | 8,485 | 7,960 | 6,167 |
| `auwla-host-node function`, after | - | - | 11,979 | 11,847 | 8,007 |

What changed is in `wiki/compiler/server.md`, "What a request costs".
