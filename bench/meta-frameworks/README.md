# Whole apps: requests per second and memory

Auwla beside Next.js, Nuxt, SolidStart, SvelteKit and TanStack Start. Each is a small app with a page,
built for production by its own command, and served as it says to, on Node and on Bun. `../server`
measures Auwla's server against bare servers instead, [PAGES.md](PAGES.md) renders a 2-route / 50-row
page in each framework (including Vessel), and `listening-room.ts` (`bun run bench:listening-room`)
runs Vessel's official 100-page Listening Room benchmark (100 routes, `/api/pulse`, `/poster.svg`,
`/wave.svg`, 60 s archive cache) comparing Auwla against Vessel's verbatim Vessel and Next.js fixtures.

```sh
bun install && bun run build      # at the repository root: Auwla's own packages
bun run bench:meta
```

It needs Node 24.11 or newer, Bun, and Chrome, Chromium or Edge (`AUWLA_CHROME_PATH` for another place).
Each framework is installed from its lockfile the first time. All of it takes about 45 minutes.

| Option | Effect |
|---|---|
| `--quick` | Checks every answer, with one short sample: does it all run. Its numbers mean nothing |
| `--only=auwla,nuxt` | Some of the frameworks |
| `--runtime=node` | One runtime |
| `--no-build` | The builds that are there already |
| `--rounds=3` `--seconds=2` `--warmup=10` `--connections=64` | The size of the measurement |

The tables are printed and written to `out/results.md`, and every sample to `out/results.json`.

## What is measured

| Column | Work |
|---|---|
| `json` | An API route with a fixed answer |
| `param` | An API route with one path parameter |
| `validated write` | An API route that takes a JSON body and checks it with a Zod schema |
| `function read`, `function write` | The work of `param` and `validated write`, as a function on the server that the page calls |

`work.ts` is copied into every app, so that only the framework differs. Each answer is compared with the
expected one before it is timed, and a single failed request stops the run.

**Functions are called as the page calls them.** Their formats differ, and some name a function by an id
made at build time. So `calls.ts` opens each app's page in a browser, presses its buttons, waits until
the page shows the answer, and what was sent is what is repeated. Only `accept-encoding` is left out, so
that nobody is timed on compression.

**Memory** is what the system counts as resident for the server and any process it started, read ten
times a second (`memory.ts`, on Linux only): once started, the middle of what was seen under load, the
highest and which test it came in, and 5 seconds after the last request. A server that answers more
requests also makes more to collect in the same time.

## What to keep in mind

- The handlers do almost nothing, on purpose. One database query takes longer than all of this, and
  makes the differences much smaller.
- **Functions aren't equal work.** Auwla sends plain JSON. TanStack Start, SolidStart and SvelteKit have
  formats that also carry a `Date` or a `Map`, and Next.js answers in React's own.
- Nuxt has no functions that a page calls, only routes.
- SvelteKit's are experimental (`remoteFunctions`). On Bun its Node server runs, as the adapter for Bun is
  for SvelteKit 2.
- Next.js gets faster for longer than the others, which is why the warm-up is 10 seconds.
- A server has one core to itself. More cores would help those that can use them.
- Compare runs of one machine only, and trust the order more than the numbers.

## Results, 2026-12-25

`main` at 971b6a1, on a shared two-core VM (Xeon at 2.1 GHz), 64 connections, three rounds of 2 s after
10 s of warm-up.

### Node 26.15.1

| Requests per second | json | param | validated write | function read | function write |
|---|---:|---:|---:|---:|---:|
| Auwla | 40,510 | 39,292 | 28,903 | 30,408 | 24,637 |
| Nuxt 4.7.1 | 31,185 | 30,048 | 23,595 | - | - |
| SolidStart 2.2.5 | 25,106 | 24,138 | 21,304 | 4,985 | 4,548 |
| TanStack Start 1.170.3 | 15,615 | 15,820 | 13,740 | 11,247 | 10,116 |
| SvelteKit 3.7.0 | 10,421 | 10,267 | 8,381 | 6,256 | 5,985 |
| Next.js 16.5.3 | 1,610 | 1,612 | 1,389 | 1,088 | 1,118 |

| Memory, MB | idle | under load | peak | peaked during | 5 s after |
|---|---:|---:|---:|---|---:|
| Auwla | 80 | 122 | 151 | function write | 148 |
| Nuxt | 80 | 197 | 199 | validated write | 187 |
| SolidStart | 67 | 125 | 365 | function write | 360 |
| TanStack Start | 70 | 213 | 224 | function write | 215 |
| SvelteKit | 78 | 246 | 260 | function write | 251 |
| Next.js | 132 | 358 | 371 | param | 347 |

### Bun 1.5.1

| Requests per second | json | param | validated write | function read | function write |
|---|---:|---:|---:|---:|---:|
| Auwla | 133,195 | 129,119 | 56,380 | 79,447 | 49,436 |
| Nuxt | 45,960 | 45,072 | 41,332 | - | - |
| SolidStart | 38,526 | 37,811 | 33,965 | 22,553 | 19,207 |
| TanStack Start | 35,239 | 36,051 | 31,244 | 26,126 | 24,127 |
| SvelteKit | 23,096 | 21,329 | 18,602 | 15,381 | 14,636 |
| Next.js | 5,397 | 4,575 | 3,932 | 1,942 | 2,369 |

| Memory, MB | idle | under load | peak | peaked during | 5 s after |
|---|---:|---:|---:|---|---:|
| Auwla | 39 | 52 | 67 | function write | 49 |
| Nuxt | 41 | 56 | 66 | validated write | 53 |
| SolidStart | 34 | 47 | 62 | function write | 51 |
| TanStack Start | 37 | 54 | 68 | function read | 55 |
| SvelteKit | 41 | 79 | 91 | function write | 78 |
| Next.js | 108 | 182 | 231 | function read | 188 |

On Bun, the first four hold about the same memory. On Node, Auwla has the lowest peak.
