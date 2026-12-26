# The same page: rendering, visits and development

One page in Auwla, Next.js, Nuxt, SolidStart, SvelteKit, TanStack Start and Vessel: 50 tracks read from
memory on the server, a filter, a counter, and a link to another record. Each app is written the way its
framework says to, and gives the same markup. [README.md](README.md) measures routes and functions.

```sh
bun install && bun run build      # at the repository root: Auwla's own packages
bun run bench:pages
```

It needs what the other benchmark needs, and takes about 35 minutes. `--quick`, `--only=auwla,vessel` and
`--no-build` work here too. `--parts=requests,visits,builds,development` chooses what is measured. The
last two clear the frameworks' caches and with them some builds, so don't use `--no-build` after them.
The tables are written to `out/pages.md`, and every sample to `out/pages.json`.

## What is measured

| Part | What |
|---|---|
| Requests | 32 connections that each ask for the page again when the last one has come. Every page holds a new id, so one that was kept is noticed |
| Visits | Chrome with an empty cache. "First click works" is when the counter first counts, with a script pressing it all the time. "Next page" is a click on the link until the other record is there |
| Builds | The production build with no caches |
| Development | From the command, with no caches, until the counter counts. Then ten edits of the heading, each from the save until the page shows it, and whether the counter kept its number |

**The phone** is Chrome slowed down four times, on 1.6 Mbit/s with 150 ms to the server.

## What to keep in mind

- Everything runs on one machine, with one core for the server. Vessel has two processes, which share it.
- A small proxy compresses every answer to the browser with gzip, as some servers do that and others
  leave it to a proxy. It holds an answer until it is complete, so streaming gains nothing here.
- Vessel's build checks types, and the others' leave that out or do it in part.
- The counter is in the component that is edited. Auwla starts that one over and keeps the others
  (`docs-next/getting-started.md`, "What an edit keeps").
- On Bun, Vessel isn't measured: its server starts Node.

## Results, 2026-12-26

`main` at 73910c8, on a shared two-core VM (Xeon at 2.6 GHz): three rounds of 3 s after 10 s of warm-up,
ten visits, three builds and three starts. The middle of each.

### The server

| Node 26.15.1 | pages per second | median, ms | p99, ms | peak memory, MB |
|---|---:|---:|---:|---:|
| Vessel 0.2.0-alpha.18 | 3,023 | 10.4 | 27.6 | 256 |
| SvelteKit 3.7.0 | 2,022 | 13.0 | 44.8 | 281 |
| SolidStart 2.2.5 | 1,384 | 17.1 | 56.3 | 250 |
| TanStack Start 1.170.3 | 1,361 | 17.8 | 93.8 | 264 |
| Nuxt 4.7.1 | 608 | 51.9 | 97.0 | 263 |
| **Auwla** | 568 | 51.2 | 149.4 | 304 |
| Next.js 16.5.3 | 344 | 87.9 | 181.1 | 364 |

| Bun 1.5.1 | pages per second | median, ms | p99, ms | peak memory, MB |
|---|---:|---:|---:|---:|
| SvelteKit | 2,715 | 10.9 | 28.8 | 102 |
| TanStack Start | 2,101 | 14.6 | 29.6 | 116 |
| SolidStart | 1,880 | 14.3 | 39.0 | 85 |
| Nuxt | 1,141 | 25.9 | 61.0 | 119 |
| **Auwla** | 818 | 33.9 | 82.3 | 99 |
| Next.js | 544 | 52.6 | 121.5 | 289 |

**Why Auwla is slow here.** Its fast way to print a page isn't used in an app with a server function.
The page was built again with less in the app, and the server's time for one page on Node was:

| The app | ms for one page | pages per second |
|---|---:|---:|
| This one | 1.9 to 2.4 | about 500 |
| Its tracks written in the file, and another page that calls functions | 1.3 to 1.5 | about 760 |
| The same, and no server function anywhere | 0.5 to 0.6 | about 1,870 |

See `wiki/open-issues.md`, "A server function anywhere takes components off the fast path".

### A visit

| | JavaScript, kB | HTML, kB | phone: shown, ms | phone: first click works, ms | phone: next page, ms |
|---|---:|---:|---:|---:|---:|
| SvelteKit | 40.5 | 1.6 | 272 | 679 | 200 |
| SolidStart | 37.1 | 2.5 | 276 | 709 | 234 |
| Nuxt | 77.0 | 1.9 | 256 | 827 | 205 |
| Vessel | 73.9 | 1.3 | 268 | 933 | 205 |
| **Auwla** | 59.9 | 1.8 | 256 | 962 | 228 |
| TanStack Start | 113.1 | 1.7 | 264 | 1,171 | 237 |
| Next.js | 141.1 | 2.7 | 284 | 1,565 | 264 |

### Development

| | production build, ms | dev server until a click works, ms | edit until shown, ms | counter kept |
|---|---:|---:|---:|---:|
| Vessel | 474 | 930 | 38 | 30 of 30 |
| **Auwla** | 1,357 | 4,548 | 185 | 0 of 30 |
| TanStack Start | 1,844 | 3,871 | 103 | 30 of 30 |
| SvelteKit | 2,776 | 3,693 | 33 | 0 of 30 |
| SolidStart | 5,770 | 5,973 | 85 | 0 of 30 |
| Next.js | 6,932 | 5,290 | 29 | 30 of 30 |
| Nuxt | 7,009 | 7,522 | 34 | 30 of 30 |
