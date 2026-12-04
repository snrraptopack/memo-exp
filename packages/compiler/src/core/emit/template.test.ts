/**
 * A component's returned roots (`template.ts`, `whole`). `components.test.ts` compares the DOM
 * with the reference: "several roots: values at the roots grow and shrink in place".
 */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../../pipeline';

const compile = (source: string) => compileModules({ './App.tsx': source })['./App.tsx']!;

describe("a component's roots", () => {
  it('returns the clone of several roots, with no fragment per value', () => {
    const code = compile(`
      export function List({ items, more }) { return <>{items}<p>mid</p>{more && <b>more</b>}</>; }`);
    // The clone already holds every root; what a value expands into stays beside its text.
    expect(code).not.toContain('createDocumentFragment');
    expect(code).toMatch(/return _clone\d*;/);
  });

  it('keeps the fragment of a root value that is the only root', () => {
    // Its value can expand into several nodes, and the caller inserts the whole range.
    const code = compile(`export function One({ items }) { return <>{items}</>; }`);
    expect(code).toContain('createDocumentFragment');
    expect(code).toMatch(/return _valueRoot\d*;/);
  });
});
