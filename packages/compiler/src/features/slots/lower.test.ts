/**
 * Slot lowering on its own (`lower.ts`): the props it gives a component, and the mistakes it
 * reports. Behaviour is compared with the reference in `tests/cases/components.slots.test.ts`.
 */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../../pipeline';
import { lowerSlots } from './lower';

const lower = (source: string) => lowerSlots('./App.tsx', source).replace(/\s+/g, ' ').trim();
const compile = (source: string) => compileModules({ './App.tsx': source }, {});

describe('the props a slot component reads its content from', () => {
  it('gives a component without props a pattern', () => {
    expect(lower('function Panel() { return <div><slot /></div>; }'))
      .toBe('function Panel({ children: $slot_default }) { return <div>{$slot_default}</div>; }');
  });

  it('adds to an existing pattern, before its rest', () => {
    expect(lower('function Card({ title, ...rest }) { return <div {...rest}><slot name="side" /></div>; }'))
      .toBe('function Card({ title, "slot:side": $slot_side, ...rest }) { return <div {...rest}>{$slot_side}</div>; }');
  });

  it('reuses a children binding the pattern already has', () => {
    expect(lower('function Box({ children: content }) { return <p><slot />{content}</p>; }'))
      .toBe('function Box({ children: content }) { return <p>{content}{content}</p>; }');
  });

  it('reads through a props name', () => {
    expect(lower('const Panel = (props) => <div><slot name="top">none</slot></div>;'))
      .toBe('const Panel = (props) => <div>{props["slot:top"] !== void 0 ? props["slot:top"] : <>none</>}</div>;');
  });

  it('moves marked children to slot props and removes the marker', () => {
    expect(lower('function App() { return <Panel><b slot="top">T</b><p>body</p></Panel>; }'))
      .toBe('function App() { return <Panel slot:top={<b>T</b>}><p>body</p></Panel>; }');
  });

  // A `.auwla` `if`/`else` child arrives as `(test)?<>…</>:<>…</>`: each branch in a fragment.
  // Found in Triaxis (2026-11-19): marked branches were refused as "not a direct child".
  it('looks through the fragments of a lowered if/else to its marked branches', () => {
    expect(lower('function App() { let c; return <Panel>{(c)?<><b slot="top">on</b></>:<><i slot="top">off</i></>}</Panel>; }'))
      .toBe('function App() { let c; return <Panel slot:top={(c)?<><b>on</b></>:<><i>off</i></>}></Panel>; }');
  });

  it('looks through an if with no else, whose missing branch is null', () => {
    expect(lower('function App() { let c; return <Panel>{(c)?<><b slot="top">on</b></>:null}</Panel>; }'))
      .toBe('function App() { let c; return <Panel slot:top={(c)?<><b>on</b></>:null}></Panel>; }');
  });
});

describe('slot mistakes are compile errors', () => {
  const DIFFERENT = 'The elements this `{…}` gives fill different slots (\'a\', \'b\') (./App.tsx:1:38)';
  const MIXED = 'Some elements this `{…}` gives have `slot="…"` and others don\'t (./App.tsx:1:38)';

  it.each([
    ['a dynamic slot name', 'function Panel() { return <div><slot name={which} /></div>; }', '<slot name="…"> isn\'t a plain name (./App.tsx:1:38)', 'AW-L006'],
    ['an empty slot name', 'function Panel() { return <div><slot name="" /></div>; }', '<slot name="…"> isn\'t a plain name (./App.tsx:1:38)', 'AW-L006'],
    ['a dynamic marker', 'function App() { return <Panel><b slot={which}>x</b></Panel>; }', '`slot="…"` isn\'t a plain name (./App.tsx:1:35)', 'AW-L006'],
    ['a marker inside a wrapper', 'function App() { return <Panel><div><b slot="top">x</b></div></Panel>; }', '`slot="…"` is on an element that isn\'t directly inside a component (./App.tsx:1:40)', 'AW-L001'],
    ['a marker outside any call', 'function App() { return <div><b slot="top">x</b></div>; }', '`slot="…"` is on an element that isn\'t directly inside a component (./App.tsx:1:33)', 'AW-L001'],
    ['elements targeting different slots', 'function App(){ let c; return <Panel>{c ? <b slot="a"/> : <i slot="b"/>}</Panel>; }', DIFFERENT, 'AW-L003'],
    ['marked and unmarked elements together', 'function App(){ let c; return <Panel>{c ? <b slot="a"/> : <i/>}</Panel>; }', MIXED, 'AW-L003'],
    ['if/else branches targeting different slots', 'function App(){ let c; return <Panel>{(c)?<><b slot="a"/></>:<><i slot="b"/></>}</Panel>; }', DIFFERENT, 'AW-L003'],
    ['a branch with unmarked text beside its marked element', 'function App(){ let c; return <Panel>{(c)?<><b slot="a"/>loose</>:null}</Panel>; }', MIXED, 'AW-L003'],
    ['a slot outside a component', 'const view = <div><slot /></div>;', '<slot> is outside any component (./App.tsx:1:19)', 'AW-L005'],
    ['an array pattern for props', 'function Panel([first]) { return <div><slot /></div>; }', 'This component has a <slot>, and its props parameter is neither a name nor a destructured object (./App.tsx:1:16)', 'AW-L002'],
  ])('%s', (_name, source, what, code) => {
    let message = '';
    try {
      compile(source);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toStartWith(`auwla: ${what}\n`);
    expect(message).toContain('\nWhy: ');
    expect(message).toContain('\nFix: ');
    expect(message).toEndWith(`[${code}] docs-next/reference/errors.md#${code.toLowerCase()}`);
  });

  it('content for a slot a component of the module does not show', () => {
    expect(() => compile(`
      function Panel() { return <section><slot name="title" /></section>; }
      export function App() { return <Panel><b slot="titel">x</b></Panel>; }`))
      .toThrow('auwla: <Panel> has no slot named \'titel\' (./App.tsx:3:45)');
  });

  it('not when the component can pass its props on', () => {
    for (const params of ['props', '{ tone, ...rest }']) {
      expect(() => compile(`
        function Inner() { return <i><slot name="extra" /></i>; }
        function Panel(${params}) { return <section><slot name="title" /></section>; }
        export function App() { return <Panel><b slot="extra">x</b></Panel>; }`)).not.toThrow();
    }
  });
});
