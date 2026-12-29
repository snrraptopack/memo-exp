/**
 * Official Vessel "Listening Room" 100-page benchmark fixture & oracle
 * (verbatim shared sources from https://github.com/handotdev/vessel `bench/fixture.mjs`
 * and `bench/shared/*`), adapted to generate Auwla, Vessel, and Next.js side by side.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const CATALOG_TITLES = [
  'Blue Hour', 'Silver Line', 'Red Planet', 'Water Music',
  'Paper Planes', 'First Light', 'Soft Focus', 'Night Drive',
  'Near Field', 'Main Street', 'Midnight Sun', 'After Rain',
] as const;

export const SHARED_CATALOG_SERVER = `import { randomUUID } from "node:crypto"

const catalog = [
  "Blue Hour", "Silver Line", "Red Planet", "Water Music",
  "Paper Planes", "First Light", "Soft Focus", "Night Drive",
  "Near Field", "Main Street", "Midnight Sun", "After Rain"
].map((title, index) => ({
  id: String(index + 1).padStart(2, "0"),
  title
}))

export async function readRecord(slug: string) {
  const offset = [...slug].reduce((n, letter) => n + letter.charCodeAt(0), 0) % catalog.length
  const tracks = catalog.slice(offset).concat(catalog.slice(0, offset))
  return { slug, serial: randomUUID(), tracks }
}
`;

export const SHARED_STYLE_CSS = `* { box-sizing: border-box }
body { margin: 0; background: #faf6ec; color: #221e18; font: 17px/1.5 system-ui }
header, main { margin: auto; max-width: 29rem; padding: 1rem }
header { border-bottom: 2px solid; letter-spacing: .15em; text-transform: uppercase }
h1 { margin: 0; font: bold 2.25rem/1.25 Georgia, serif }
input, button { font: inherit; padding: .3rem .5rem; border: 1px solid; border-radius: .25rem }
input { width: 64%; background: white }
button { margin-left: .35rem; cursor: pointer; color: white; background: #ac2215 }
ol { padding: 0 0 0 2rem }
li { border-bottom: 1px solid #d8d0c1 }
a { color: #ac2215 }
footer { margin-top: 1rem; font: .75rem/1.3 monospace }
`;

export const SHARED_POSTER_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 300 300">' +
  '<path fill="#faf6ec" d="M0 0h300v300H0z"/>' +
  '<circle cx="150" cy="150" r="138" fill="#221e18"/>' +
  '<circle cx="150" cy="150" r="40" fill="#ac2215"/>' +
  '<circle cx="150" cy="150" r="5" fill="#faf6ec"/></svg>\n';

export const SHARED_WAVE_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 900">',
  '<path fill="#faf6ec" d="M0 0h900v900H0z"/>',
  '<g stroke="#ac2215" stroke-width="1.5">',
  ...Array.from({ length: 400 }, (_, i) => {
    const amplitude = 10 + (i * i * 13 + i * 31) % (350 - Math.abs(i - 200));
    return `<path d="M${50 + 2 * i} ${450 - amplitude}v${2 * amplitude}"/>`;
  }),
  '</g><text x="50" y="830" font-size="58">Listening room</text></svg>\n',
].join('\n');

export const SHARED_FAVICON_ICO = Buffer.from(
  '00000100010001010000010020003000000016000000' +
  '28000000010000000200000001002000000000000400000000000000000000000000000000000000' +
  '1522acff00000000',
  'hex',
);

export const SHARED_REACT_VIEW = `import { useState } from "react"
import type { readRecord } from "./catalog.server"

type Entry = Awaited<ReturnType<typeof readRecord>>

export default function View({ data }: { data: Entry }) {
  const [query, setQuery] = useState("")
  const [count, setCount] = useState(0)
  const matches = data.tracks.filter(track => track.title.toLowerCase().includes(query.toLowerCase()))
  return (
    <main data-record={data.slug} data-serial={data.serial}>
      <h1>Listening room</h1>
      <p>On air <b>{data.slug}</b></p>
      <input aria-label="Search" placeholder="Search tracks" value={query}
        onChange={event => setQuery(event.target.value)} />
      <button onClick={() => setCount(n => n + 1)}>{\`Picks \${count}\`}</button>
      <ol>{matches.map(track => <li key={track.id}>{track.title}</li>)}</ol>
      <Link href={data.slug === "index" ? "/records/blue-hour" : "/"}>
        {data.slug === "index" ? "Play Blue Hour" : "Browse all"}
      </Link>
      <footer>{data.serial}</footer>
    </main>
  )
}
`;

export const SHARED_PULSE_ROUTE = `import { randomUUID } from "node:crypto"

export function GET() {
  return Response.json({ station: "Listening room", tracks: 12, serial: randomUUID() })
}
`;

function writer(dir: string) {
  const hash = createHash('sha256');
  return {
    put(relPath: string, content: string | Buffer) {
      const full = join(dir, relPath);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content);
      hash.update(relPath + '\0');
      hash.update(typeof content === 'string' ? content : content);
      hash.update('\0');
    },
    digest: () => hash.digest('hex'),
  };
}

/** Generate the official Auwla 100-page Listening Room app (separate module per route for code splitting). */
export function generateAuwla(dir: string, pageCount: number): string {
  rmSync(join(dir, 'src'), { recursive: true, force: true });
  rmSync(join(dir, 'server'), { recursive: true, force: true });
  rmSync(join(dir, 'public'), { recursive: true, force: true });
  const { put, digest } = writer(dir);

  put('package.json', JSON.stringify({ name: 'bench-listening-room-auwla', private: true, type: 'module' }, null, 2) + '\n');
  put('index.html', `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Listening room</title>
  </head>
  <body>
    <div id="root"><!--ssr-outlet--></div>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
`);
  put('vite.config.ts', `import { defineConfig } from 'vite';
import auwla from '@auwla/vite';

export default defineConfig({
  appType: 'custom',
  plugins: [
    auwla({
      clientEntry: 'src/main.ts',
      serverEntry: 'server.ts',
      server: 'server',
      runtime: process.env.BENCH_RUNTIME === 'node' ? 'node' : 'bun',
    }),
  ],
});
`);
  put('server/define.ts', `import { createDefine } from '@auwla/server';

export const define = createDefine();
`);
  put('server/catalog.server.ts', SHARED_CATALOG_SERVER);
  put('server/cache.server.ts', `import { readRecord } from './catalog.server';

const entries = new Map<string, { until: number; data: ReturnType<typeof readRecord> }>();

export function readCached(slug: string) {
  const value = entries.get(slug);
  const now = Date.now();
  if (value && value.until > now) return value.data;
  if (entries.size >= 512) entries.delete(entries.keys().next().value!);
  const data = readRecord(slug);
  entries.set(slug, { until: now + 60_000, data });
  return data;
}
`);
  put('server/functions/catalog.ts', `import { define } from '../define';
import { readRecord } from '../catalog.server';
import { readCached } from '../cache.server';

export const getRecord = define.function({
  async get(_context, slug: string) {
    return readRecord(slug);
  },
});

export const getCachedRecord = define.function({
  async get(_context, slug: string) {
    return readCached(slug);
  },
});
`);
  put('server.ts', `import { randomUUID } from 'node:crypto';
import { serve } from '@auwla/server';
import { define } from './server/define';
import { App } from './src/App.auwla';

const app = serve({ define });

app.get('/api/pulse', () => ({
  station: 'Listening room',
  tracks: 12,
  serial: randomUUID(),
}));

app.ssr(App);

export default app;
`);

  put('public/poster.svg', SHARED_POSTER_SVG);
  put('public/wave.svg', SHARED_WAVE_SVG);
  put('public/favicon.ico', SHARED_FAVICON_ICO);
  put('src/style.css', SHARED_STYLE_CSS);
  put('src/main.ts', `import './style.css';
import { mount } from '@auwla/runtime';
import { App } from './App.auwla';

mount('root', App);
`);
  put('src/View.auwla', `export interface Track {
  readonly id: string;
  readonly title: string;
}

export interface Entry {
  readonly slug: string;
  readonly serial: string;
  readonly tracks: readonly Track[];
}

export function View({ data }: { data: Entry }) {
  let query = '';
  let count = 0;
  const matches = data.tracks.filter((track) => track.title.toLowerCase().includes(query.toLowerCase()));

  function onSearch(event: InputEvent) {
    query = (event.currentTarget as HTMLInputElement).value;
  }

  return (
    <main data-record={data.slug} data-serial={data.serial}>
      <h1>"Listening room"</h1>
      <p>"On air "<b>data.slug</b></p>
      <input
        aria-label="Search"
        placeholder="Search tracks"
        value=query
        onInput=onSearch
      />
      <button onClick={() => count++}>"Picks {count}"</button>
      <ol>
        for (const track of matches) {
          <li key={track.id}>track.title</li>
        }
      </ol>
      if (data.slug === 'index') {
        <a route-to={{ path: '/records/:slug', params: { slug: 'blue-hour' } }}>"Play Blue Hour"</a>
      } else {
        <a route-to="/">"Browse all"</a>
      }
      <footer>data.serial</footer>
    </main>
  );
}
`);
  put('src/pages/Home.auwla', `import { getRecord } from '#server-functions/catalog';
import { View } from '../View.auwla';

export function HomePage() {
  const data = getRecord('index');
  return <View data={data} />;
}
`);
  put('src/pages/Record.auwla', `import { route } from '@auwla/router';
import { getRecord } from '#server-functions/catalog';
import { View } from '../View.auwla';

export function RecordPage() {
  const data = getRecord(route.params.slug!);
  return <View data={data} />;
}
`);
  put('src/pages/Archive.auwla', `import { route } from '@auwla/router';
import { getCachedRecord } from '#server-functions/catalog';
import { View } from '../View.auwla';

export function ArchivePage() {
  const data = getCachedRecord(route.params.slug!);
  return <View data={data} />;
}
`);

  const setImports: string[] = [];
  const setRoutes: string[] = [];
  for (let i = 1; i <= pageCount - 3; i++) {
    const slug = 'r' + String(i).padStart(4, '0');
    const comp = 'Set_' + slug;
    put(`src/sets/${slug}.auwla`, `import { getRecord } from '#server-functions/catalog';
import { View } from '../View.auwla';

export function ${comp}() {
  const data = getRecord(${JSON.stringify(slug)});
  return <View data={data} />;
}
`);
    setImports.push(`import { ${comp} } from './sets/${slug}.auwla';`);
    setRoutes.push(`      <${comp} route="/sets/${slug}" />`);
  }

  put('src/App.auwla', `import { HomePage } from './pages/Home.auwla';
import { RecordPage } from './pages/Record.auwla';
import { ArchivePage } from './pages/Archive.auwla';
${setImports.join('\n')}

export function App() {
  return (
    <div>
      <header>"Frequency FM"</header>
      <HomePage route="/" />
      <RecordPage route="/records/:slug" />
      <ArchivePage route="/archive/:slug" />
${setRoutes.join('\n')}
    </div>
  );
}
`);
  return digest();
}

/** Generate Vessel's verbatim official 100-page Listening Room app (`handotdev/vessel/bench/fixture.mjs`). */
export function generateVessel(dir: string, pageCount: number, templateDir: string): string {
  rmSync(join(dir, 'app'), { recursive: true, force: true });
  rmSync(join(dir, 'public'), { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const file of ['package.json', 'bun.lock', 'tsconfig.json']) {
    const src = join(templateDir, file);
    if (existsSync(src)) copyFileSync(src, join(dir, file));
  }
  const { put, digest } = writer(dir);
  const page = (slug: string | null, cached = false, base = '../../') => `import type { ${slug ? '' : 'LoadContext, '}PageProps } from "vessel-react"
import { readRecord } from "${base}catalog.server"
import View from "${base}view"

${cached ? 'export const cache = { seconds: 60 } as const\n\n' : ''}export async function load(${slug ? '' : '{ params }: LoadContext<"slug">'}) {
  return readRecord(${slug ? JSON.stringify(slug) : 'params.slug'})
}

export default function Page({ data }: PageProps<typeof load>) {
  return <View data={data} />
}
`;
  put('app/view.tsx', 'import { Link } from "vessel-react"\n' + SHARED_REACT_VIEW);
  put('app/catalog.server.ts', SHARED_CATALOG_SERVER);
  put('app/style.css', SHARED_STYLE_CSS);
  put('app/api/pulse/route.ts', SHARED_PULSE_ROUTE);
  put('public/poster.svg', SHARED_POSTER_SVG);
  put('public/wave.svg', SHARED_WAVE_SVG);
  put('public/favicon.ico', SHARED_FAVICON_ICO);
  put('app/layout.tsx', `import "./style.css"

export default function Layout({ children }: { children: React.ReactNode }) {
  return <><header>Frequency FM</header>{children}</>
}
`);
  put('app/page.tsx', page('index', false, './'));
  put('app/records/[slug]/page.tsx', page(null));
  put('app/archive/[slug]/page.tsx', page(null, true));
  for (let i = 1; i <= pageCount - 3; i++) {
    const slug = 'r' + String(i).padStart(4, '0');
    put(`app/sets/${slug}/page.tsx`, page(slug));
  }
  return digest();
}

/** Generate Next.js's verbatim official 100-page Listening Room app (`handotdev/vessel/bench/fixture.mjs`). */
export function generateNext(dir: string, pageCount: number, templateDir: string): string {
  rmSync(join(dir, 'app'), { recursive: true, force: true });
  rmSync(join(dir, 'public'), { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const file of ['package.json', 'bun.lock', 'tsconfig.json']) {
    const src = join(templateDir, file);
    if (existsSync(src)) copyFileSync(src, join(dir, file));
  }
  const { put, digest } = writer(dir);
  put('next.config.mjs', `import { fileURLToPath } from "node:url"

export default {
  devIndicators: false,
  turbopack: { root: fileURLToPath(new URL(".", import.meta.url)) },
}
`);
  const page = (slug: string | null, cached = false, base = '../../') => `import { connection } from "next/server"
${cached ? 'import { unstable_cache } from "next/cache"\n' : ''}import { readRecord } from "${base}catalog.server"
import View from "${base}view"

${cached ? 'const readCached = unstable_cache(readRecord, ["archive"], { revalidate: 60 })\n\n' : ''}export default async function Page(${slug ? '' : '{ params }: { params: Promise<{ slug: string }> }'}) {
  await connection()
  return <View data={await ${cached ? 'readCached' : 'readRecord'}(${slug ? JSON.stringify(slug) : '(await params).slug'})} />
}
`;
  put(
    'app/view.tsx',
    '"use client"\nimport Link from "next/link"\n' + SHARED_REACT_VIEW.replace('<Link href=', '<Link prefetch={false} href='),
  );
  put('app/catalog.server.ts', SHARED_CATALOG_SERVER);
  put('app/style.css', SHARED_STYLE_CSS);
  put('app/api/pulse/route.ts', SHARED_PULSE_ROUTE);
  put('public/poster.svg', SHARED_POSTER_SVG);
  put('public/wave.svg', SHARED_WAVE_SVG);
  put('public/favicon.ico', SHARED_FAVICON_ICO);
  put('app/layout.tsx', `import "./style.css"

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body><header>Frequency FM</header>{children}</body></html>
}
`);
  put('app/page.tsx', page('index', false, './'));
  put('app/records/[slug]/page.tsx', page(null));
  put('app/archive/[slug]/page.tsx', page(null, true));
  for (let i = 1; i <= pageCount - 3; i++) {
    const slug = 'r' + String(i).padStart(4, '0');
    put(`app/sets/${slug}/page.tsx`, page(slug));
  }
  return digest();
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Expected rotated track titles for `slug`, matching `catalog.server.ts`. */
export function expectedTracks(slug: string): string[] {
  const offset = [...slug].reduce((n, letter) => n + letter.charCodeAt(0), 0) % CATALOG_TITLES.length;
  return [...CATALOG_TITLES.slice(offset), ...CATALOG_TITLES.slice(0, offset)];
}

/** Vessel's Listening Room HTML oracle (`bench/http.mjs` `validateHTML`), stripping hydration comments. */
export function validateListeningRoomHTML(rawHtml: string, slug: string): string {
  const html = rawHtml.replaceAll(/<!--[\s\S]*?-->/g, '');
  const serialMatch = /data-serial="([^"]+)"/.exec(html);
  const serial = serialMatch?.[1] ?? '';
  if (!UUID.test(serial)) throw new Error(`Invalid or missing data-serial for '${slug}'`);
  if (!html.includes('<header>Frequency FM</header>')) throw new Error(`Missing header for '${slug}'`);
  if (!html.includes(`data-record="${slug}"`)) throw new Error(`Missing data-record="${slug}"`);
  if (!html.includes('<h1>Listening room</h1>')) throw new Error(`Missing <h1> for '${slug}'`);
  if (!html.includes(`<b>${slug}</b>`)) throw new Error(`Missing slug <b>${slug}</b>`);
  if (!html.includes('Picks 0</button>')) throw new Error(`Missing Picks 0 button for '${slug}'`);
  if (!html.includes('aria-label="Search"')) throw new Error(`Missing Search input for '${slug}'`);
  if (!html.includes(`<footer>${serial}</footer>`)) throw new Error(`Footer serial mismatch for '${slug}'`);
  const expectedLink = slug === 'index' ? '/records/blue-hour' : '/';
  if (!html.includes(`href="${expectedLink}"`)) throw new Error(`Expected link href="${expectedLink}" for '${slug}'`);
  const expectedOl = '<ol>' + expectedTracks(slug).map((t) => `<li>${t}</li>`).join('') + '</ol>';
  if (!html.includes(expectedOl)) throw new Error(`Track list mismatch for '${slug}'`);
  return serial;
}
