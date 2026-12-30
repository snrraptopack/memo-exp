import { describe, expect, it } from 'bun:test';
import { createProject } from './project';

async function assertMatchesColdBuild(
  files: Record<string, string>,
  incrementalBuild: Awaited<ReturnType<ReturnType<typeof createProject>['update']>>['build'],
  options: {
    entries?: readonly string[];
    sourceMaps?: boolean;
    hot?: boolean;
    routedEnvironment?: 'client' | 'server';
  } = {},
) {
  const entries = options.entries ?? ['./src/App.auwla'];
  const cold = await createProject({
    entries,
    host: { readFile: (p) => files[p] },
    sourceMaps: options.sourceMaps,
    hot: options.hot,
    routedEnvironment: options.routedEnvironment,
  }).build();

  expect(incrementalBuild.ok).toBe(true);
  expect(cold.ok).toBe(true);
  if (!incrementalBuild.ok || !cold.ok) return;

  expect(Object.keys(incrementalBuild.output).sort()).toEqual(Object.keys(cold.output).sort());
  for (const [path, code] of Object.entries(cold.output)) {
    expect(incrementalBuild.output[path]).toBe(code);
  }
  if (options.sourceMaps === true) {
    expect(incrementalBuild.maps).toEqual(cold.maps);
  }
}

describe('incremental project compilation', () => {
  it('matches a cold build byte-for-byte (including source maps) after editing a leaf component', async () => {
    const files: Record<string, string> = {
      './src/App.auwla': `
import { Alpha } from './Alpha.auwla';
import { Beta } from './Beta.auwla';
export function App() { return <main><Alpha /><Beta /></main>; }
`,
      './src/Alpha.auwla': `
export function Alpha() {
  let n = 0;
  return <button onClick=(() => n++)>"Alpha {n}"</button>;
}
`,
      './src/Beta.auwla': `
export function Beta() {
  let m = 10;
  const doubled = m * 2;
  return <p>"Beta {m} / {doubled}"</p>;
}
`,
    };

    const project = createProject({
      entries: ['./src/App.auwla'],
      host: { readFile: (p) => files[p] },
      sourceMaps: true,
      hot: true,
    });
    const initial = await project.build();
    expect(initial.ok).toBe(true);

    files['./src/Alpha.auwla'] = `
export function Alpha() {
  let n = 0;
  return <button onClick=(() => n += 2)>"Alpha updated {n}"</button>;
}
`;
    const updated = await project.update(['./src/Alpha.auwla']);
    expect(updated.changed).toEqual(['./src/Alpha.auwla']);
    await assertMatchesColdBuild(files, updated.build, { sourceMaps: true, hot: true });
  });

  it("keeps the build-time page's server build current, from a cache of its own", async () => {
    // A browser build runs the server's build to write a page that cannot change; a rebuild
    // compiles that build again through its own cache (`pipeline.ts`).
    const files: Record<string, string> = {
      './src/main.ts': `import { mount } from '@auwla/runtime'; import { App } from './App.auwla'; mount('root', App);`,
      './src/App.auwla': `import { Title } from './Title.auwla';\nexport function App() { return <main><Title /><p>"Body"</p></main>; }\n`,
      './src/Title.auwla': `export function Title() { return <h1>"First"</h1>; }\n`,
    };
    const project = createProject({ entries: ['./src/main.ts'], host: { readFile: (p) => files[p] } });
    const initial = await project.build();
    expect(initial.ok && initial.initialDelivery?.html).toContain('<h1>First</h1>');

    files['./src/Title.auwla'] = `export function Title() { return <h1>"Second"</h1>; }\n`;
    const updated = await project.update(['./src/Title.auwla']);
    expect(updated.build.ok && updated.build.initialDelivery?.html).toContain('<h1>Second</h1>');
    const cold = await createProject({ entries: ['./src/main.ts'], host: { readFile: (p) => files[p] } }).build();
    expect(updated.build.ok && updated.build.initialDelivery?.html).toBe(cold.ok && cold.initialDelivery?.html);
  });

  it('invalidates a target store when an importer begins reading its exported mutable state', async () => {
    const files: Record<string, string> = {
      './src/store.ts': `
export let count = 0;
export function bump() { count++; }
`,
      './src/Other.auwla': `
export function Other() { return <span>"static"</span>; }
`,
      './src/App.auwla': `
import { Other } from './Other.auwla';
export function App() { return <main><Other /></main>; }
`,
    };

    const project = createProject({
      entries: ['./src/App.auwla'],
      host: { readFile: (p) => files[p] },
    });
    expect((await project.build()).ok).toBe(true);

    // Now App starts importing mutable `count` and `bump` from store.ts.
    files['./src/App.auwla'] = `
import { count, bump } from './store.ts';
import { Other } from './Other.auwla';
export function App() {
  return <main><button onClick=bump>"{count}"</button><Other /></main>;
}
`;
    const updated = await project.update(['./src/App.auwla']);
    expect(updated.changed).toContain('./src/store.ts');
    expect(updated.changed).toContain('./src/App.auwla');
    await assertMatchesColdBuild(files, updated.build);
  });

  it('invalidates cleanly when a file starts writing a host global read by another module', async () => {
    const files: Record<string, string> = {
      './src/Reader.auwla': `
declare const theme: string;
export function Reader() { return <p>theme</p>; }
`,
      './src/Writer.auwla': `
export function Writer() { return <button>"noop"</button>; }
`,
      './src/App.auwla': `
import { Reader } from './Reader.auwla';
import { Writer } from './Writer.auwla';
export function App() { return <main><Reader /><Writer /></main>; }
`,
    };

    const project = createProject({
      entries: ['./src/App.auwla'],
      host: { readFile: (p) => files[p] },
    });
    expect((await project.build()).ok).toBe(true);

    // Writer now writes global `theme`, which changes Reader's reactivity!
    files['./src/Writer.auwla'] = `
declare let theme: string;
export function Writer() {
  return <button onClick=(() => { theme = 'dark'; })>"dark"</button>;
}
`;
    const updated = await project.update(['./src/Writer.auwla']);
    await assertMatchesColdBuild(files, updated.build);
  });

  it('invalidates cleanly when an edit introduces an external package (inForeignProgram flip)', async () => {
    const files: Record<string, string> = {
      './src/List.auwla': `
export function List() {
  const items = [1, 2];
  return <button onClick=(() => items.push(3))>"{items.length}"</button>;
}
`,
      './src/Helper.ts': `export function label() { return 'hi'; }`,
      './src/App.auwla': `
import { List } from './List.auwla';
import { label } from './Helper.ts';
export function App() { return <main><h1>label()</h1><List /></main>; }
`,
    };

    const project = createProject({
      entries: ['./src/App.auwla'],
      host: { readFile: (p) => files[p] },
    });
    expect((await project.build()).ok).toBe(true);

    files['./src/Helper.ts'] = `
import external from 'some-foreign-pkg';
export function label() { return String(external()); }
`;
    const updated = await project.update(['./src/Helper.ts']);
    await assertMatchesColdBuild(files, updated.build);
  });

  it('handles removing a module and re-evaluating cleanly', async () => {
    const files: Record<string, string> = {
      './src/Extra.auwla': `export function Extra() { return <em>"extra"</em>; }`,
      './src/App.auwla': `
import { Extra } from './Extra.auwla';
export function App() { return <main><Extra /></main>; }
`,
    };

    const project = createProject({
      entries: ['./src/App.auwla'],
      host: { readFile: (p) => files[p] },
    });
    expect((await project.build()).ok).toBe(true);

    delete files['./src/Extra.auwla'];
    files['./src/App.auwla'] = `export function App() { return <main>"clean"</main>; }`;
    const updated = await project.update(['./src/Extra.auwla', './src/App.auwla']);
    expect(updated.removed).toContain('./src/Extra.auwla');
    await assertMatchesColdBuild(files, updated.build);
  });

  it('invalidates sibling consumers when an edit causes a shared dependency to gain a reactive reader', async () => {
    const files: Record<string, string> = {
      './src/store.ts': `export const box = { count: 0 };`,
      './src/writer.ts': `
import { box } from './store.ts';
box.count = 1;
`,
      './src/reader.tsx': `
import { box } from './store.ts';
console.log(box);
export function Reader() { return <p>hi</p>; }
`,
      './src/App.auwla': `
import './writer.ts';
import { Reader } from './reader.tsx';
export function App() { return <Reader />; }
`,
    };

    const project = createProject({
      entries: ['./src/App.auwla'],
      host: { readFile: (p) => files[p] },
    });
    expect((await project.build()).ok).toBe(true);

    // Reader now reads box.count inside a component, turning `box` into a shared read.
    // `./src/writer.ts` does not import `./src/reader.tsx`, yet must re-emit to use `_read_box`.
    files['./src/reader.tsx'] = `
import { box } from './store.ts';
export function Reader() { return <p>{box.count}</p>; }
`;
    const updated = await project.update(['./src/reader.tsx']);
    expect(updated.changed).toContain('./src/writer.ts');
    await assertMatchesColdBuild(files, updated.build);
  });

  it('compiles a file again when another, which it does not import, lets its values hold a request', async () => {
    // Before 2026-12-27 `Rows` kept its output from the last build, without the readiness code a cold
    // build gives it, until the dev server was started again.
    const files: Record<string, string> = {
      './src/side.ts': `export const title = 'x';`,
      './src/rows.tsx': `export function Rows({ rows }) { return <ul>{rows.map((row) => <li key={row.id}>{row.name}</li>)}</ul>; }`,
      './src/App.tsx': `
import { $fetch } from '@auwla/data';
import { title } from './side.ts';
import { Rows } from './rows.tsx';
export function App() { const user = $fetch('/user'); return <main title={title}><p>{user.name}</p><Rows rows={[{ id: 1, name: 'a' }]} /></main>; }
`,
    };
    const project = createProject({ entries: ['./src/App.tsx'], host: { readFile: (p) => files[p] } });
    expect((await project.build()).ok).toBe(true);

    files['./src/side.ts'] = `import { $fetch } from '@auwla/data'; export const title = 'x'; export const all = [$fetch('/all')];`;
    const updated = await project.update(['./src/side.ts']);
    expect(updated.changed).toContain('./src/rows.tsx');
    await assertMatchesColdBuild(files, updated.build, { entries: ['./src/App.tsx'] });
  });

  it('compiles a component again when another file gives it a request, or a value that waits', async () => {
    // What `Card` gets is told by `App`, which `card.tsx` does not import, and neither edit sets one of the two flags.
    const app = (declared: string, given: string) => `
import { $fetch } from '@auwla/data';
import { Card } from './card.tsx';
export function App() { ${declared} return <main><Card user={${given}} /></main>; }
`;
    const files: Record<string, string> = {
      './src/card.tsx': `export function Card(props) { return <p>{props.user.name}</p>; }`,
      './src/App.tsx': app("const user = $fetch('/user');", "{ name: 'a' }"),
    };
    const project = createProject({ entries: ['./src/App.tsx'], host: { readFile: (p) => files[p] } });
    const cardOf = (build: Awaited<ReturnType<typeof project.build>>) => build.ok ? build.output['./src/card.tsx'] : undefined;
    const first = cardOf(await project.build());
    expect(first).toBeDefined();
    expect(first).not.toContain('readSourceValue');

    for (const given of ['user', '{ name: user.name }']) {
      files['./src/App.tsx'] = app("const user = $fetch('/user');", given);
      const updated = await project.update(['./src/App.tsx']);
      expect(updated.changed).toContain('./src/card.tsx');
      await assertMatchesColdBuild(files, updated.build, { entries: ['./src/App.tsx'] });

      files['./src/App.tsx'] = app("const user = $fetch('/user');", "{ name: 'a' }");
      const back = await project.update(['./src/App.tsx']);
      expect(cardOf(back.build)).toBe(first);
      await assertMatchesColdBuild(files, back.build, { entries: ['./src/App.tsx'] });
    }
  });

  it('invalidates cleanly on server builds when request-owned defaults swap without changing binding count', async () => {
    const files: Record<string, string> = {
      './src/d1.ts': `export default { items: [] as number[] };`,
      './src/d2.ts': `export default { items: [] as number[] };`,
      './src/u1.tsx': `import d1 from './d1.ts'; export function U1() { d1.items.push(1); return <p>{d1.items.length}</p>; }`,
      './src/u2.tsx': `import d2 from './d2.ts'; export function U2() { return <p>{d2.items.length}</p>; }`,
      './src/r2.tsx': `import d2 from './d2.ts'; export function R2() { return <span>{d2.items.length}</span>; }`,
      './src/App.auwla': `
import { U1 } from './u1.tsx';
import { U2 } from './u2.tsx';
import { R2 } from './r2.tsx';
export function App() { return <div><U1 /><U2 /><R2 /></div>; }
`,
    };

    const project = createProject({
      entries: ['./src/App.auwla'],
      host: { readFile: (p) => files[p] },
      routedEnvironment: 'server',
    });
    expect((await project.build()).ok).toBe(true);

    files['./src/u1.tsx'] = `import d1 from './d1.ts'; export function U1() { return <p>{d1.items.length}</p>; }`;
    files['./src/u2.tsx'] = `import d2 from './d2.ts'; export function U2() { d2.items.push(1); return <p>{d2.items.length}</p>; }`;
    const updated = await project.update(['./src/u1.tsx', './src/u2.tsx']);
    await assertMatchesColdBuild(files, updated.build, { routedEnvironment: 'server' });
  });
});
