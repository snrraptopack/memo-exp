/** Parameter mistakes from the old positional props (`parameters.ts`). */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../..';

function compile(source: string, modules: Record<string, string> = {}): void {
  compileModules({ ...modules, './App.tsx': source });
}

describe('a component used as a tag takes one props object', () => {
  it('refuses parameters after the first, and suggests destructuring them', () => {
    expect(() => compile(`
      function Row(item, sfx) { return <li>{item.label}{sfx}</li>; }
      export function App() { return <ul><Row item={{ label: 'a' }} sfx="!" /></ul>; }
    `)).toThrow([
      'auwla: <Row> has more than one parameter (./App.tsx:2:26)',
      '',
      '  2 | function Row(item, sfx) { return <li>{item.label}{sfx}</li>; }',
      '    |                    ^',
      '',
      'Why: <Row> is used as a tag, so it receives all its props in one object, and every parameter after the first is always undefined.',
      'Fix: Take every prop from the first parameter, by destructuring it.',
      '  Not like this: function Row(item, sfx)',
      '  Like this:     function Row({ item, sfx })',
      '',
      '[AW-C002] docs-next/reference/errors.md#aw-c002',
    ].join('\n'));
  });

  it('refuses them for a component imported from another module, at its own declaration', () => {
    expect(() => compile(`
      import { Row } from './Row';
      export function App() { return <ul><Row item="a" sfx="!" /></ul>; }
    `, {
      './Row.tsx': `export const Row = (item, sfx) => <li>{item}{sfx}</li>;`,
    })).toThrow('auwla: <Row> has more than one parameter (./Row.tsx:1:27)');
  });

  it('accepts a capitalized function that is only called, with any parameters', () => {
    expect(() => compile(`
      function Row(item, index) { return <li>{item}:{index}</li>; }
      function Label(text, count) { return <b>{text}{count}</b>; }
      export function App() { return <main><ul>{['a', 'b'].map(Row)}</ul>{Label('x', 2)}</main>; }
    `)).not.toThrow();
  });
});

describe('a component does not show its whole props object as text', () => {
  it('refuses `{value}` where value is the props object', () => {
    expect(() => compile(`
      function Count(value) { return <p>{value}</p>; }
      export function App() { return <Count value={1} />; }
    `)).toThrow([
      'auwla: `{value}` shows the whole props object of <Count> (./App.tsx:2:42)',
      '',
      '  2 | function Count(value) { return <p>{value}</p>; }',
      '    |                                    ^',
      '',
      'Why: `value` is the first parameter, which holds every prop at once, so it shows as "[object Object]".',
      'Fix: To take the prop named `value`, destructure it from the props.',
      '  Not like this: function Count(value)',
      '  Like this:     function Count({ value })',
      '',
      '[AW-C003] docs-next/reference/errors.md#aw-c003',
    ].join('\n'));
  });

  it('accepts the props object read by field, destructured, or passed on as an attribute', () => {
    expect(() => compile(`
      function Inner({ data }) { return <p>{data.value}</p>; }
      function Count(props) { return <div><p>{props.value}</p><Inner data={props} /></div>; }
      function Badge({ value }) { return <b>{value}</b>; }
      export function App() { return <main><Count value={1} /><Badge value={2} /></main>; }
    `)).not.toThrow();
  });

  it('accepts it when the function is also called directly, or reassigns its parameter', () => {
    expect(() => compile(`
      function Label(text) { return <b>{text}</b>; }
      function Fallback(value) { value = String(value.value); return <i>{value}</i>; }
      export function App() { return <main><Label text="a" />{Label('b')}<Fallback value={1} /></main>; }
    `)).not.toThrow();
  });

  it('accepts it for an exported entry component that code outside the program may call', () => {
    expect(() => compile(`
      export function Label(text) { return <b>{text}</b>; }
      export function App() { return <Label text="a" />; }
    `)).not.toThrow();
  });
});

describe('props parent tracking', () => {
  it('keeps separate parent copies only for rest targets or reassigned props', () => {
    const out = compileModules({
      './App.tsx': `
        function Row({ data, count }) {
          return <ul onClick={() => data.n++}>{data.items.map((x) => <li>{x}</li>)}{count}</ul>;
        }
        function Local({ data, count }) {
          return <p onClick={() => { data = { v: 1 }; count++; }}>{data.v}:{count}</p>;
        }
        export function App() {
          const data = { n: 0, v: 0, items: ['a'] };
          return <main><Row data={data} count={1} /><Local data={data} count={1} /></main>;
        }`,
    }, { optimize: true })['./App.tsx']!;
    const rowBody = out.slice(out.indexOf('function Row('), out.indexOf('function Local('));
    const localBody = out.slice(out.indexOf('function Local('), out.indexOf('export function App('));
    expect(rowBody).not.toContain('_dataParent');
    expect(rowBody).not.toContain('_countParent');
    expect(localBody).toContain('_dataParent');
    expect(localBody).toContain('_countParent');
  });
});
