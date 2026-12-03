/** An element gets its content from innerHTML or from JSX children, not both (`content-rules.ts`). */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../..';

function compile(source: string): void {
  compileModules({ './App.tsx': source });
}

describe('innerHTML and JSX children', () => {
  it('refuses both on one element, at the first child', () => {
    expect(() => compile(`
      export function App() { return <div innerHTML="<b>x</b>"><i>y</i></div>; }
    `)).toThrow([
      'auwla: <div> sets `innerHTML` and also has children (./App.tsx:2:64)',
      '',
      '  2 | export function App() { return <div innerHTML="<b>x</b>"><i>y</i></div>; }',
      '    |                                                          ^',
      '',
      'Why: `innerHTML` replaces everything inside <div>, so the children written here would be thrown away.',
      'Fix: Keep one: the `innerHTML` attribute, or the children. To show both, put the HTML in an element of its own.',
      '  Not like this: <div innerHTML={html}>More</div>',
      '  Like this:     <div><div innerHTML={html} />More</div>',
      '',
      '[AW-C001] docs-next/reference/errors.md#aw-c001',
    ].join('\n'));
  });

  it('refuses a dynamic innerHTML with text or an expression child', () => {
    expect(() => compile(`
      export function App() { let html = '<b>x</b>'; return <section innerHTML={html}>fallback</section>; }
    `)).toThrow('auwla: <section> sets `innerHTML` and also has children (./App.tsx:2:87)');
    expect(() => compile(`
      export function App() { let n = 1; return <my-card innerHTML="<b>x</b>">{n}</my-card>; }
    `)).toThrow('auwla: <my-card> sets `innerHTML` and also has children');
  });

  it('accepts innerHTML with only whitespace or comments inside', () => {
    expect(() => compile(`
      export function App() {
        return <div innerHTML="<b>x</b>">
          {/* filled by innerHTML */}
        </div>;
      }
    `)).not.toThrow();
  });

  it('leaves a component its own innerHTML prop', () => {
    expect(() => compile(`
      function Html({ innerHTML, children }) { return <div><div innerHTML={innerHTML} />{children}</div>; }
      export function App() { return <Html innerHTML="<b>x</b>"><i>y</i></Html>; }
    `)).not.toThrow();
  });
});
