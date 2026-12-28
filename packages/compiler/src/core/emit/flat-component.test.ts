/** Which components a server build can print without an instance (`flat-component.ts`). */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../../pipeline';

function flat(source: string, name = 'Box'): boolean {
  // Exported, so it stays a component: a local one can be compiled into its caller (`optimize/row-lists.ts`).
  const output = compileModules({ './App.tsx': `${source.replace('function Box', 'export function Box')}
    export function App() { return <main><Box a={1} b="x" /></main>; }` }, {
    entries: ['./App.tsx'], runtimePath: '@auwla/runtime', routedEnvironment: 'server', resolveImport: () => false,
  })['./App.tsx']!;
  return output.includes(`defineFlat(${name},`);
}

describe('a component is printed without an instance when', () => {
  it.each([
    ['it shows its props', 'function Box({ a }) { return <b class={a}>{a}</b>; }'],
    ['it derives values from them', "function Box({ a }) { const shown = '$' + a.toFixed(2); const { length } = shown; return <b title={length}>{shown}</b>; }"],
    ['it takes its props as one object', 'function Box(props) { return <b>{props.a}{format(props.b)}</b>; } function format(b) { return b + 1; }'],
    ['only its handlers write its state', `function Box({ a }) {
      let open = false; const flip = () => { open = !open; }; function shut() { open = false; }
      return <b class={open ? 'on' : 'off'} onClick={flip} onBlur={shut} onFocus={() => { open = a; }}>{a}</b>; }`],
    ['it shows a condition', 'function Box({ a }) { let open = false; return <b onClick={() => { open = !open; }}>{open ? <i>{a}</i> : <u>shut</u>}{a && <s>more</s>}</b>; }'],
    ['it shows other components', `import { Other } from './other'; function Leaf({ x }) { return <i>{x}</i>; }
      function Box({ a }) { return <b><Leaf x={a} /><Other a={a} /></b>; }`],
    ['it is another component', "import { Other } from './other'; function Box({ a }) { return <Other a={a} />; }"],
  ])('%s', (_name, source) => {
    expect(flat(source)).toBe(true);
  });

  it('data it is given may still load', () => {
    const output = compileModules({ './App.tsx': `import { $fetch } from '@auwla/data';
      function Box({ user }) { const name = user.name.trim(); return <b class={name}>{name}</b>; }
      export function App() { const user = $fetch('/user'); return <main><Box user={user} /></main>; }` }, {
      entries: ['./App.tsx'], runtimePath: '@auwla/runtime', routedEnvironment: 'server', resolveImport: () => false,
    })['./App.tsx']!;
    expect(output).toContain('defineFlat(Box, { template: null');
    // Asked before any call of its own.
    expect(output).toContain('if (!_data.printsWithoutInstance(');
  });
});

describe('a component keeps its instance when', () => {
  it.each([
    ['rendering writes its state', 'function Box({ a }) { let n = 0; const next = () => ++n; return <b>{next()}{a}</b>; }'],
    ['a function that writes is given away', "import { use } from './use'; function Box({ a }) { let n = 0; const next = () => { n++; }; const used = use(next); return <b>{used}{n}</b>; }"],
    ['rendering writes module state', 'let n = 0; function next() { return ++n; } function Box() { return <b>{next()}</b>; }'],
    ['its setup does more than declare', 'function Box({ a }) { let n = a; if (a) n = 2; return <b>{n}</b>; }'],
    ['it has an effect', "import { $effect } from '@auwla/runtime'; function Box({ a }) { $effect(() => { document.title = a; }); return <b>{a}</b>; }"],
    ['it loads data', "import { $fetch } from '@auwla/data'; function Box({ a }) { const user = $fetch(a); return <b>{user.name}</b>; }"],
    ['it shows a list', 'function Box({ a }) { return <b>{a.map((x) => <i>{x}</i>)}</b>; }'],
    ['it has several elements', 'function Box({ a }) { return <><b>{a}</b><i>{a}</i></>; }'],
  ])('%s', (_name, source) => {
    expect(flat(source)).toBe(false);
  });
});
