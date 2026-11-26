/**
 * `copy` keeps every emitted tree one a printer accepts. A rewrite inside an optional chain can
 * leave the chain holding no call or member read at its top (`keepShortCircuits` in
 * `features/sources/flow-dom.ts`, under a guard), which yuku's `print` refuses.
 */
import { expect, it } from 'bun:test';
import { parse } from 'yuku';
import { compileModules } from '../../pipeline';
import { findAll } from '../syntax';

it('prints an optional chain whose top a rewrite replaced, as the expression it became', () => {
  // A module source anywhere in the program (`session.ts`) makes `document` a value whose reads
  // may wait, so the chain's optional link is tested first, inside the guard of `await`.
  const output = compileModules({
    './src/session.ts': `
      import { $read, $track } from '@memoized-dom/data';
      import { getMe, logout } from '#server-functions';
      export const me = getMe();
      export function signedIn(): void { $track(me).refresh(); }
      export function signOut(): void { $track($read(logout())).onSuccess(() => $track(me).refresh()); }`,
    './flow.ts': `
      const step = async (name: string, run: () => Promise<unknown>) => {
        try { await run(); console.log('ok  ', name); }
        catch (error) {
          console.log('FAIL', name, '-', String(error).split('\\n')[0]);
          problems.push(name);
          if (process.env.FLOW_DEBUG && currentPage) console.log('  at', new URL(currentPage.url()).pathname, '\\n  page:',
            (await currentPage.evaluate(() => document.querySelector('main, .app')?.textContent?.replace(/\\s+/g, ' ').slice(0, 500)).catch(String)));
        }
      };`,
  }, {});

  const program = parse(output['./flow.ts']!, { lang: 'js', sourceType: 'module' });
  expect(program.diagnostics).toEqual([]);
  // The optional link is still tested once, before the rest of the chain runs.
  expect(output['./flow.ts']).toContain('== null ? void 0 :');
  for (const chain of findAll(program.program, 'ChainExpression')) {
    expect(['CallExpression', 'MemberExpression']).toContain(chain.expression.type);
  }
});
