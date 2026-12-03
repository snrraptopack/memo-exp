/**
 * Which conversions may run the program's code (`conversions.ts`). Behaviour, against the
 * reference, is pinned by `tests/cases/state-and-derived.conversions.test.ts`; this checks that
 * the usual program, and primitives in any program, gain nothing.
 */
import { describe, expect, it } from 'bun:test';
import { compileModules } from '../../pipeline';

const compile = (source: string) => compileModules({ './App.tsx': source })['./App.tsx']!;
const LABEL = 'function Label({ value }) { return <b title={value}>{value}</b>; }';
const CONVERTS = "const box = { toString: () => 'box' };";

describe('conversions', () => {
  it('cost nothing in a program that gives no object a conversion of its own', () => {
    const code = compile(`${LABEL}\nexport function App() { return <Label value={{ a: 1 }} />; }`);
    expect(code).not.toContain('convertShown');
  });

  it('are converted where shown once the program defines one, for a value that may be an object', () => {
    const code = compile(`${CONVERTS}\n${LABEL}\nexport function App() { return <Label value={box} />; }`);
    // The text and the attribute, each inside its site's computation, when mounted and updated:
    // the text as its slot shows it, the attribute as text.
    expect(code.match(/convertShown\(value\)/g)).toHaveLength(2);
    expect(code.match(/convertToText\(value\)/g)).toHaveLength(2);
  });

  it.each([
    ['a number held in state', 'let count = 0;', '<b onClick={() => count++}>{count}</b>'],
    ['a string built from state', 'let count = 0; const label = `n${count}`;', '<b onClick={() => count++}>{label}</b>'],
    ['literal data', "const sizes = ['s', 'm'];", '<b>{sizes}</b>'],
    ['a host value', '', '<b>{document.title}</b>'],
    ['markup', 'let open = false;', '<b onClick={() => open = !open}>{open ? <i /> : <u />}</b>'],
  ])('leave %s alone, even in a program that defines one', (_name, setup, markup) => {
    const code = compile(`${CONVERTS}\nexport function App() { ${setup} return <main>${markup}</main>; }`);
    expect(code).not.toContain('convertShown');
    expect(code).not.toContain('convertToText');
  });

  it('pass props to a component unconverted: the component shows them', () => {
    const code = compile(`${CONVERTS}\nfunction Card(props) { return <i />; }\nexport function App() { return <Card value={box} />; }`);
    expect(code).not.toContain('convertShown');
    expect(code).not.toContain('convertToText');
  });

  it('count a text-like attribute, not class, style or an event', () => {
    const code = compile(`${CONVERTS}\nexport function App() { return <i class={box} style={box} onClick={box} data-x={box} />; }`);
    // `data-x` alone, when mounted and updated.
    expect(code.match(/convertToText\(/g)).toHaveLength(2);
    expect(code).not.toContain('convertShown');
  });
});
