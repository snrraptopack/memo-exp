/** Each framework's app: how it is built for a runtime, and how its production server starts. */

export type Runtime = 'node' | 'bun';

export interface App {
  readonly name: string;
  /** The package whose version is reported. Auwla's is this repository's. */
  readonly package?: string;
  /** Where the copy of `work.ts` goes. */
  readonly work: string;
  /** Whether its pages can call functions on the server. */
  readonly functions: boolean;
  /** Its own command line, run by Node for either runtime. */
  readonly build: readonly string[];
  readonly buildEnv?: (runtime: Runtime) => Readonly<Record<string, string>>;
  /** What a build writes, which is kept apart for each runtime. Absent: one build runs on both. */
  readonly output?: string;
  /** What starts it, run by the runtime itself. In the kept output, where there is one. */
  readonly start: readonly string[];
  /** Its development server, on a port. */
  readonly dev: (port: number) => readonly string[];
  /** The file with the markup of the record page, which `pages.ts` edits. */
  readonly view: string;
  /** Only its page is measured, by `pages.ts`, and only on Node. */
  readonly pagesOnly?: boolean;
}

const VITE = ['node_modules/vite/bin/vite.js', 'build'];
const viteDev = (port: number) => ['node_modules/vite/bin/vite.js', 'dev', '--host', '127.0.0.1', '--port', String(port), '--strictPort'];
const nitro = (runtime: Runtime) => ({ NITRO_PRESET: runtime === 'node' ? 'node-server' : 'bun' });

export const APPS: readonly App[] = [
  {
    name: 'auwla',
    work: 'server/work.ts',
    functions: true,
    build: ['../../../../packages/vite/bin/auwla.js', 'build'],
    buildEnv: (runtime) => ({ BENCH_RUNTIME: runtime }),
    output: 'dist',
    start: ['server.js'],
    dev: (port) => ['../../../../packages/vite/bin/auwla.js', 'dev', '--port', String(port)],
    view: 'src/Record.auwla',
  },
  {
    name: 'nuxt',
    package: 'nuxt',
    work: 'server/utils/work.ts',
    functions: false,
    build: ['node_modules/nuxt/bin/nuxt.mjs', 'build'],
    buildEnv: nitro,
    output: '.output',
    start: ['server/index.mjs'],
    dev: (port) => ['node_modules/nuxt/bin/nuxt.mjs', 'dev', '--host', '127.0.0.1', '--port', String(port)],
    view: 'app/pages/records/[slug].vue',
  },
  {
    name: 'solidstart',
    package: '@solidjs/start',
    work: 'src/work.ts',
    functions: true,
    build: VITE,
    buildEnv: nitro,
    output: '.output',
    start: ['server/index.mjs'],
    dev: viteDev,
    view: 'src/routes/records/[slug].tsx',
  },
  {
    name: 'tanstack',
    package: '@tanstack/react-start',
    work: 'src/work.ts',
    functions: true,
    build: VITE,
    buildEnv: nitro,
    output: '.output',
    start: ['server/index.mjs'],
    dev: viteDev,
    view: 'src/routes/records.$slug.tsx',
  },
  {
    // Its Node adapter's server on Bun too: the adapter for Bun is for SvelteKit 2.
    name: 'sveltekit',
    package: '@sveltejs/kit',
    work: 'src/work.ts',
    functions: true,
    build: VITE,
    start: ['build/index.js'],
    dev: viteDev,
    view: 'src/routes/records/[slug]/+page.svelte',
  },
  {
    name: 'nextjs',
    package: 'next',
    work: 'app/work.ts',
    functions: true,
    build: ['node_modules/next/dist/bin/next', 'build'],
    start: ['node_modules/next/dist/bin/next', 'start'],
    dev: (port) => ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', String(port)],
    view: 'app/records/[slug]/record.tsx',
  },
  {
    // A server of its own in front of a Node process that renders. Its build also checks types.
    name: 'vessel',
    package: 'vessel-react',
    work: 'lib/work.server.ts',
    functions: false,
    build: ['node_modules/vessel-react/bin/vessel.mjs', 'build'],
    start: ['node_modules/vessel-react/bin/vessel.mjs', 'start'],
    dev: (port) => ['node_modules/vessel-react/bin/vessel.mjs', 'dev', '--no-open', '--port', String(port)],
    view: 'app/records/[slug]/page.tsx',
    pagesOnly: true,
  },
];
