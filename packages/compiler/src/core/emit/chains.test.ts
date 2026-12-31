/** Optional chains keep their short-circuit around a wrapped link (`chains.ts`). */
import { expect, it } from 'bun:test';
import { compileModules } from '../../pipeline';

const emitted = (chain: string, prelude = '') => compileModules({
  './App.tsx': `${prelude}
    export function App() {
      let list = null, own = null, seen = 0;
      const rows = [{ id: 1, tags: [] }];
      return <button onClick={() => { list = []; own = {}; seen = ${chain}; }}>{rows[0].id}{list}{own}{seen}</button>;
    }`,
}, { entries: ['./App.tsx'] })['./App.tsx']!;

it('tests the optional link before an observed call the chain goes on from', () => {
  expect(emitted('list?.push(1).toFixed()')).toMatch(
    /\(_chainHead = list\) == null \? void 0 : _MD\.observeMutation\(.*\)\.finish\(_chainHead\.push\(1\)\)\.toFixed\(\)/,
  );
});

it('leaves a chain that ends at the call, or that nothing wraps, as written', () => {
  // The call is the whole chain: `finish(…)` stands around it.
  expect(emitted('list?.push(1)')).toMatch(/\.finish\(list\?\.push\(1\)\)/);
  for (const chain of ['list?.map((x) => x + 1).join()', 'own?.a.b.toFixed()', 'list?.length', 'rows.at(0)?.id']) {
    expect(emitted(chain)).not.toContain('_chainHead');
  }
  // The skip is past the call, where no wrapper cuts it.
  expect(emitted('rows[0].tags.pop()?.name.length')).not.toContain('_chainHead');
});

it('registers a foreign call\'s arguments in the call inside a longer chain too', () => {
  const output = emitted('sdk?.track(rows[0].id).catch(() => {})', `import sdk from 'sdk';`);
  expect(output).toMatch(/\(_chainHead = sdk\) == null \? void 0 : /);
  expect(output).toContain('_MD.calledOptional(_chainHead.track(..._MD.handedArguments([rows[0].id], [0], true)), true)');
});
