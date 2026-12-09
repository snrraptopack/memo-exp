import { describe, expect, it } from 'bun:test';
import { createProject } from './project';

async function assertMatchesColdBuild(
  files: Record<string, string>,
  incrementalBuild: Awaited<ReturnType<ReturnType<typeof createProject>['update']>>['build'],
  options: { entries?: readonly string[]; sourceMaps?: boolean; hot?: boolean } = {},
) {
  const entries = options.entries ?? ['./src/App.auwla'];
  const cold = await createProject({
    entries,
    host: { readFile: (p) => files[p] },
    sourceMaps: options.sourceMaps,
    hot: options.hot,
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
});
