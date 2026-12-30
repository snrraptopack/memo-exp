/** A save right after another one of the same file, which Vite's watcher leaves out (`src/quick-saves.ts`). */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { waitFor } from '../../../test-support/helpers';
import auwla from '../src';
import { noticeQuickSaves } from '../src/quick-saves';

let root: string;

beforeEach(async () => {
  const parent = resolve(import.meta.dirname, 'fixtures/out');
  await mkdir(parent, { recursive: true });
  root = await mkdtemp(join(parent, 'quick-saves-'));
});
afterEach(() => rm(root, { recursive: true, force: true }));

/** Longer than a file is looked at again after its last change. */
const quiet = () => new Promise((done) => setTimeout(done, 200));

describe('a watcher that tells of one change of a file, and not of the next', () => {
  let watcher: EventEmitter;
  let file: string;
  /** What was in the file each time a change of it was passed on. */
  let seen: Promise<string>[];

  beforeEach(() => {
    watcher = new EventEmitter();
    file = join(root, 'App.tsx');
    seen = [];
    watcher.on('change', (path: string) => void seen.push(readFile(path, 'utf8')));
    noticeQuickSaves({ watcher: watcher as unknown as ViteDevServer['watcher'] });
  });

  /** A save that the watcher tells of. */
  async function save(text: string): Promise<void> {
    await writeFile(file, text);
    watcher.emit('change', file);
    await seen.at(-1);
  }

  it('has the next one passed on as well', async () => {
    await save('first');
    await writeFile(file, 'second, which it leaves out');
    await quiet();
    expect(await Promise.all(seen)).toEqual(['first', 'second, which it leaves out']);
  });

  it('has the last of several passed on', async () => {
    await save('first');
    await writeFile(file, 'second');
    await writeFile(file, 'the last');
    await quiet();
    expect((await Promise.all(seen)).at(-1)).toBe('the last');
  });

  it('is not told again of a file that stayed as it was', async () => {
    await save('alone');
    await quiet();
    expect(await Promise.all(seen)).toEqual(['alone']);
  });

  it('is not told of a file that is gone', async () => {
    await save('last');
    await rm(file);
    await quiet();
    expect(await Promise.all(seen)).toEqual(['last']);
  });

  it('keeps files apart', async () => {
    const other = join(root, 'Other.tsx');
    await writeFile(other, 'other');
    await save('first');
    watcher.emit('change', other);
    await writeFile(file, 'second');
    await quiet();
    expect(await Promise.all(seen)).toEqual(['first', 'other', 'second']);
  });
});

it('shows a dev server every save, however soon after another', async () => {
  const component = (text: string) => `export function App() { return <h1>${text}</h1>; }`;
  const app = join(root, 'src/App.tsx');
  await mkdir(join(root, 'src'));
  await writeFile(app, component('Before'));
  await writeFile(join(root, 'src/main.ts'), `import { mount } from '@auwla/runtime'; import { App } from './App'; mount('root', App);`);
  await writeFile(join(root, 'index.html'), '<div id="root"></div><script type="module" src="/src/main.ts"></script>');

  let shown = '';
  let told = Promise.withResolvers<void>();
  const server = await createServer({
    root, configFile: false, logLevel: 'silent', server: { port: 0 },
    plugins: [
      auwla({ clientEntry: 'src/main.ts' }),
      {
        name: 'shown',
        async hotUpdate({ file }) {
          if (this.environment.name !== 'client' || basename(file) !== 'App.tsx') return;
          shown = await readFile(file, 'utf8');
          told.resolve();
          told = Promise.withResolvers<void>();
        },
      },
    ],
  });
  try {
    await server.listen();
    // The page asks for it, so that the compiler has built and the watcher follows it.
    await server.environments.client.transformRequest('/src/main.ts');
    await server.environments.client.transformRequest('/src/App.tsx');
    await waitFor(() => expect(Object.values(server.watcher.getWatched()).flat()).toContain('App.tsx'), 5_000);

    // Each is written as soon as the one before it was passed on, when the watcher tells of no other change yet.
    for (let turn = 1; turn <= 12; turn++) {
      const saved = component(`Save ${turn}`);
      await writeFile(app, saved);

      // One save can be told of twice, so what is shown counts, and not that something was told.
      const late = setTimeout(() => told.reject(new Error(`Not shown: ${saved}. Shown: ${shown}`)), 3_000);
      while (shown !== saved) await told.promise;
      clearTimeout(late);
    }
  } finally {
    await server.close();
  }
}, 30_000);
