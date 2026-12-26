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
- The counter is in the component that is edited, and starts from a value written in its code, which
  Auwla keeps (`docs-next/getting-started.md`, "What an edit keeps").
- Auwla's packages are linked from this repository, and the others are installed.
- On Bun, Vessel isn't measured: its server starts Node.

## Results, 2026-12-26

`compiler/settled-values`, on a shared two-core VM (Xeon at 2.6 GHz): three rounds of 3 s after 10 s of
warm-up, ten visits, three builds and three starts. The middle of each. The machine's own speed changes
from hour to hour, so compare within a run. Auwla before is `main` at 73910c8, from a run earlier that
day, when the others were up to a third faster.

### The server

| Node 26.15.1 | pages per second | median, ms | p99, ms | peak memory, MB |
|---|---:|---:|---:|---:|
| Vessel 0.2.0-alpha.18 | 2,673 | 11.4 | 26.6 | 252 |
| **Auwla** (568 before) | 1,669 | 14.3 | 90.6 | 256 |
| SvelteKit 3.7.0 | 1,533 | 15.7 | 75.5 | 264 |
| TanStack Start 1.170.3 | 1,417 | 18.7 | 56.1 | 266 |
| SolidStart 2.2.5 | 1,299 | 16.4 | 64.4 | 252 |
| Nuxt 4.7.1 | 677 | 46.3 | 100.7 | 260 |
| Next.js 16.5.3 | 312 | 97.7 | 192.3 | 379 |

| Bun 1.5.1 | pages per second | median, ms | p99, ms | peak memory, MB |
|---|---:|---:|---:|---:|
| SvelteKit | 2,506 | 11.9 | 31.2 | 102 |
| **Auwla** (818 before) | 2,453 | 11.7 | 31.2 | 105 |
| TanStack Start | 1,912 | 15.6 | 34.1 | 116 |
| SolidStart | 1,856 | 14.9 | 39.0 | 84 |
| Nuxt | 960 | 30.7 | 67.7 | 116 |
| Next.js | 426 | 68.3 | 169.0 | 289 |

What was done is in `wiki/compiler/sources.md`, "An app with server functions", and `server.md`, "A page".

### A visit

| | JavaScript, kB | HTML, kB | phone: shown, ms | phone: first click works, ms | phone: next page, ms |
|---|---:|---:|---:|---:|---:|
| SolidStart | 37.1 | 2.5 | 276 | 692 | 239 |
| SvelteKit | 40.5 | 1.6 | 276 | 695 | 208 |
| **Auwla** (962 before) | 59.4 | 1.8 | 260 | 808 | 217 |
| Nuxt | 77.0 | 1.9 | 248 | 815 | 201 |
| Vessel | 73.9 | 1.3 | 240 | 905 | 194 |
| TanStack Start | 113.1 | 1.7 | 256 | 1,154 | 250 |
| Next.js | 141.1 | 2.7 | 284 | 1,475 | 256 |

### Development

| | production build, ms | dev server until a click works, ms | edit until shown, ms | counter kept |
|---|---:|---:|---:|---:|
| Vessel | 428 | 769 | 30 | 30 of 30 |
| **Auwla** | 1,016 | 2,357 | 58 | 30 of 30 |
| TanStack Start | 1,546 | 3,175 | 87 | 30 of 30 |
| SvelteKit | 2,301 | 2,646 | 25 | 0 of 30 |
| SolidStart | 4,876 | 5,282 | 69 | 0 of 30 |
| Next.js | 5,438 | 4,319 | 24 | 30 of 30 |
| Nuxt | 5,742 | 6,015 | 29 | 30 of 30 |

Before, Auwla took 4,548 ms to start and 185 ms to show an edit, and kept the counter in 0 of 30. About a
second of that start was this repository's alone: its linked packages were transformed as if they were the
app's code, which a project with Auwla installed never had.
