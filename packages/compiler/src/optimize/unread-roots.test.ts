/** Which of a component's objects are followed for changes made elsewhere (`unread-roots.ts`). */
import { expect, it } from 'bun:test';
import { compileModules } from '../pipeline';

/** What each root of the component reads, `keyed` where it is followed only once something reads its key. */
function roots(source: string): string[] {
  const output = compileModules({ './App.tsx': source }, { entries: ['./App.tsx'] })['./App.tsx']!;
  const list = /watchMutationRoots\([^[]*\[([\s\S]*?)\n?\]\);/.exec(output)?.[1] ?? '';
  return [...list.matchAll(/read: \(\) => (\w+)[\s\S]*?(?=\{ read:|$)/g)].map(([entry, name]) => name + (/\bkey: /.test(entry) ? ' keyed' : ''));
}

function app(body: string, view = '', click = ''): string {
  return `import { Scene, fill } from 'three';
export function App() {
  let n = 0;
  ${body}
  return <main>{n}${view}<button onClick={() => { n++; ${click} }}>go</button></main>;
}`;
}

it('follows an object that the markup, a derived value or a function it calls shows', () => {
  const made = 'const rows = [{ id: 1 }]; fill(rows);';
  expect(roots(app(made, '<p>{rows[0].id}</p>', 'fill(rows);'))).toContain('rows');
  expect(roots(app(`${made} const first = rows[0].id;`, '<p>{first}</p>', 'fill(rows);'))).toContain('rows');
  expect(roots(app(`${made} const first = () => rows[0].id;`, '<p>{first()}</p>', 'fill(rows);')).join()).toContain('rows');
});

it('does not follow one that only handlers use', () => {
  expect(roots(app('const scene = new Scene(); const seen = { times: 0 };', '', 'scene.turn(); seen.times++; fill(seen);'))).toEqual([]);
});

it('follows one that an effect reads once the effect has read it', () => {
  expect(roots(app('const scene = new Scene(); $effect(() => { fill(scene); });', '', 'scene.turn();'))).toEqual(['scene keyed']);
});

it('leaves every object followed where `eval` may read any name', () => {
  expect(roots(app('const seen = { times: 0 };', '', 'seen.times++; fill(seen); eval("seen.times");'))).toContain('seen');
});
