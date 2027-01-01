/**
 * The code shown on the home page's timeline. `//@name` at the end of a line gives the line a name,
 * which is taken out of the shown code. The demo beside the code lights the lines it uses by these
 * names, so they belong to the demos in `src/story/`.
 */

export interface SampleSource {
  file: string;
  language: 'auwla' | 'typescript';
  source: string;
}

/** `vite.config.ts` for one place to deploy to. */
function config(options: string[], cloudflare = false): SampleSource {
  const lines = [
    "import { defineConfig } from 'vite';",
    "import auwla from '@auwla/vite';",
    ...(cloudflare ? ["import { cloudflare } from '@auwla/vite/cloudflare'; //@runtime"] : []),
    '',
    'export default defineConfig({',
    '  plugins: [',
    '    auwla({',
    ...options.map((option) => `      ${option}`),
    '    }),',
    ...(cloudflare ? ['    cloudflare(), //@runtime'] : []),
    '  ],',
    '});',
  ];
  return { file: 'vite.config.ts', language: 'typescript', source: lines.join('\n') };
}

function serverConfig(runtime: string, cloudflare = false): SampleSource {
  return config([
    "clientEntry: 'src/main.ts',",
    "serverEntry: 'server.ts',",
    "server: 'server',",
    `runtime: '${runtime}', //@runtime`,
  ], cloudflare);
}

const SEARCH = `import { searchDocs } from '#server-functions/docs';

export function Search() {
  let words = '';
  const pages = searchDocs(words); //@call

  return (
    <search>
      <input bind=words /> //@input
      for (const page of pages) { //@list
        <a href={page.path}>page.title</a> //@list
      }
    </search>
  );
}`;

export const HOME_SAMPLES = {
  split: {
    file: 'Split.auwla',
    language: 'auwla',
    source: `export function Split() {
  let bill = 60; //@bill
  let people = 3; //@people
  const each = bill / people; //@each

  return (
    <form>
      <input type="range" bind=bill min={10} max={200} /> //@bill-input
      <input type="range" bind=people min={1} max={10} /> //@people-input
      <output>"{each.toFixed(2)} each"</output> //@output
    </form>
  );
}`,
  },

  searchServer: {
    file: 'server/functions/docs.ts',
    language: 'typescript',
    source: `import { define } from '../define';
import { find } from '../pages';

export const searchDocs = define.function({
  async get(context, words: string) { //@server
    return find(words); //@server
  },
});`,
  },
  search: { file: 'src/Search.auwla', language: 'auwla', source: SEARCH },
  searchWrong: {
    file: 'src/Search.auwla',
    language: 'auwla',
    source: SEARCH.replace('searchDocs(words); //@call', 'searchDocs(42); //@wrong'),
  },

  notesServer: {
    file: 'server/functions/notes.ts',
    language: 'typescript',
    source: `import { define } from '../define';

export const getNotes = define.function({
  async get({ services }) { //@read
    return services.notes.list(); //@read
  },

  live: () => ['notes'], //@live
});

export const addNote = define.function({
  async post({ services }, text: string) { //@write
    return services.notes.add(text); //@write
  },

  updates: () => ['notes'], //@updates
});`,
  },
  notes: {
    file: 'src/Notes.auwla',
    language: 'auwla',
    source: `import { getNotes } from '#server-functions/notes';

export function Notes() {
  const notes = getNotes(); //@shown

  return (
    <ul>
      for (const note of notes) { //@shown
        <li key={note.id}>note.text</li> //@shown
      }
    </ul>
  );
}`,
  },

  routes: {
    file: 'src/App.auwla',
    language: 'auwla',
    source: `export function App() {
  return (
    <main>
      <nav>
        <a route-to="/">"Home"</a>
        <a route-to="/notes">"Notes"</a>
      </nav>

      <Home route="/" /> //@home
      <Notes route="/notes" /> //@notes
      <Note route="/notes/:id" /> //@note
      <Missing route="/*" route-status={404} /> //@missing
    </main>
  );
}`,
  },

  renderServer: {
    file: 'server.ts',
    language: 'typescript',
    source: `app.ssr(App, { mode: 'stream' }); //@request`,
  },
  render: {
    file: 'src/Note.auwla',
    language: 'auwla',
    source: `export function Note() {
  const note = $routed(({ params }) => getNote(params.id)); //@page
  const comments = getComments(note.id); //@comments

  return (
    <article>
      <h1>note.text</h1> //@page
      <Group pending=Loading> //@waiting
        <ul suspend> //@comments
          for (const comment of comments) { //@comments
            <li>comment.text</li> //@comments
          }
        </ul>
      </Group>
    </article>
  );
}`,
  },

  bun: serverConfig('bun'),
  node: serverConfig('node'),
  vercel: serverConfig('vercel-node'),
  cloudflare: serverConfig('cloudflare', true),
  static: config(["clientEntry: 'src/main.ts', //@runtime"]),
} satisfies Record<string, SampleSource>;

export type HomeSampleName = keyof typeof HOME_SAMPLES;
