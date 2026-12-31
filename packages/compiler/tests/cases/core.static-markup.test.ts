/** Phase 3 template slice: visible output plus independent DOM assertions. */
import { expect } from 'bun:test';
import { behaves } from '../harness/run';

behaves('static markup: nested elements and attribute aliases', {
  source: `export function App() {
    return <main className="page"><label htmlFor="name">Name</label><input id="name" disabled /><br /><hr /></main>;
  }`,
  check(container) {
    expect(container.querySelector('main')!.className).toBe('page');
    expect(container.querySelector('label')!.htmlFor).toBe('name');
    expect(container.querySelector('input')!.disabled).toBe(true);
    expect(container.querySelector('main')!.children.length).toBe(4);
  },
});

behaves('static markup: whitespace entities and escaped attributes', {
  source: `export const App = () => <p title='a &quot;quote&quot; &amp; &lt;tag&gt;'>
    Hello
    <strong>wide &amp; bright</strong>
    world &lt;3
  </p>;`,
  check(container) {
    const p = container.querySelector('p')!;
    expect(p.textContent).toBe('Hellowide & brightworld <3');
    expect(p.title).toBe('a "quote" & <tag>');
  },
});

behaves('static markup: fragment roots and nested fragments', {
  source: `export function App() { return <>start<><b>bold</b>middle</><i>end</i></>; }`,
  check(container) {
    expect(container.textContent).toBe('startboldmiddleend');
    expect(container.children.length).toBe(2);
  },
});

behaves('static markup: empty fragment', {
  source: `export const App = () => <></>;`,
  check(container) {
    expect(container.childNodes.length).toBe(0);
  },
});

behaves('static markup: adjacent primitive expressions', {
  source: `export function App() {
    const word = 'text';
    return <p>{1}{2}{word}{false}{null}{undefined}{true}{0}</p>;
  }`,
  check(container) {
    expect(container.textContent).toBe('12text0');
  },
});

behaves('static markup: expression-only fragment root', {
  source: `export const App = () => <>{'hello'}</>;`,
  check(container) {
    expect(container.textContent).toBe('hello');
    expect(container.firstChild!.nodeType).toBe(Node.TEXT_NODE);
  },
});

behaves('static markup: initial DOM properties', {
  source: `export function App() {
    return <main><input value="initial" /><input type="checkbox" checked={true} />
      <select><option value="a">A</option><option value="b" selected>B</option></select></main>;
  }`,
  check(container) {
    expect(container.querySelector('input')!.value).toBe('initial');
    expect(container.querySelector<HTMLInputElement>('[type=checkbox]')!.checked).toBe(true);
    expect(container.querySelector('select')!.value).toBe('b');
  },
});

behaves('static markup: table tree without parser-inserted tbody', {
  source: `export const App = () => <table><tr><td>cell</td></tr></table>;`,
  check(container) {
    expect(container.querySelector('table')!.firstElementChild!.tagName).toBe('TR');
    expect(container.querySelector('tbody')).toBeNull();
    expect(container.textContent).toBe('cell');
  },
});

behaves('static markup: paragraph nesting stays as authored', {
  source: `export const App = () => <p><span><div>inside</div></span>after</p>;`,
  check(container) {
    expect(container.querySelector('p > span > div')!.textContent).toBe('inside');
    expect(container.children.length).toBe(1);
    expect(container.textContent).toBe('insideafter');
  },
});

behaves('static markup: nested buttons stay nested', {
  source: `export const App = () => <button>outer<button>inner</button></button>;`,
  check(container) {
    expect(container.querySelector('button > button')!.textContent).toBe('inner');
    expect(container.children.length).toBe(1);
  },
});

behaves('static markup: SVG and foreignObject namespaces', {
  source: `export const App = () => <svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="2" />
    <foreignObject><div>HTML</div></foreignObject></svg>;`,
  check(container) {
    expect(container.querySelector('circle')!.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(container.querySelector('foreignObject')!.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(container.querySelector('div')!.namespaceURI).toBe('http://www.w3.org/1999/xhtml');
    expect(container.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 10 10');
  },
});

behaves('static markup: raw text is text rather than parsed markup', {
  source: `export const App = () => <main><textarea>{'<b>plain & text</b>'}</textarea>
    <style>{'.a > .b { color: red; }'}</style></main>;`,
  check(container) {
    expect(container.querySelector('textarea')!.textContent).toBe('<b>plain & text</b>');
    expect(container.querySelector('textarea b')).toBeNull();
    expect(container.querySelector('style')!.textContent).toBe('.a > .b { color: red; }');
  },
});

behaves('static markup: generated names do not shadow authored bindings', {
  source: `const _MD = 'module';
    export function App() {
      const _document = 'document', _nodes = 'nodes', _p = 'p', _text = 'text';
      return <p>{_MD}{_document}{_nodes}{_p}{_text}</p>;
    }`,
  check(container) {
    expect(container.textContent).toBe('moduledocumentnodesptext');
  },
});

behaves('static markup: attribute and child expressions run in authored order', {
  source: `export function App() {
    const calls = new Set();
    const record = value => { calls.add(value); return value; };
    return <main data-first={record('parent')}><p title={record('child')}>{record('text')}</p>
      <output>{Array.from(calls).join(',')}</output></main>;
  }`,
  check(container) {
    expect(container.querySelector('main')!.getAttribute('data-first')).toBe('parent');
    expect(container.querySelector('p')!.title).toBe('child');
    expect(container.querySelector('output')!.textContent).toBe('parent,child,text');
  },
});

behaves('static markup: setup and native event callback run once', {
  source: `export function App() {
    const label = 'once';
    return <button onClick={event => { event.currentTarget.textContent += '!'; }}>{label}</button>;
  }`,
  steps: [{ click: 'button' }, { click: 'button' }],
  check(container, observation) {
    expect(container.querySelector('button')!.textContent).toBe('once' + '!'.repeat(observation));
  },
});

behaves('static markup: repeated attributes keep the last value', {
  source: `export function App() {
    const first = 'first';
    return <div id={first} id="last" title="before" title={first} data-omit="present" data-omit={false} />;
  }`,
  check(container) {
    const div = container.querySelector('div')!;
    expect(div.id).toBe('last');
    expect(div.title).toBe('first');
    expect(div.hasAttribute('data-omit')).toBe(false);
  },
});

behaves('static markup: nested markup in expression containers', {
  source: `export const App = () => (<main>{(<p>inside</p> as any)}{<>tail<b>end</b></>}</main> as any);`,
  check(container) {
    expect(container.querySelector('main > p')!.textContent).toBe('inside');
    expect(container.querySelector('main > b')!.textContent).toBe('end');
    expect(container.textContent).toBe('insidetailend');
  },
});

behaves('static markup: attribute conversion does not use an authored String binding', {
  source: `export function App() {
    const String = () => 'wrong';
    const label = 42;
    return <div data-label={label} />;
  }`,
  check(container) {
    expect(container.querySelector('div')!.getAttribute('data-label')).toBe('42');
  },
});

// An object would print as `[object Object]` through `setAttribute`.
behaves('attributes: a style object, changing, losing a property and becoming a string', {
  source: `export function App() {
    let style = { color: 'red', marginTop: 4, opacity: 0.5 };
    const go = () => {
      style = style.color === 'red' ? { color: 'blue', marginTop: 4 } : 'width: 10px';
    };
    return <main><p style={style}>a</p><button id="go" onClick={go}>go</button></main>;
  }`,
  steps: [{ click: '#go' }, { click: '#go' }],
  check(container, observation) {
    const style = (container.querySelector('p') as HTMLElement).style;
    expect(style.color).toBe(['red', 'blue', ''][observation]!);
    expect(style.width).toBe(['', '', '10px'][observation]!);
  },
});

behaves('attributes: a literal style object', {
  source: `export function App() {
    return <p style={{ color: 'red', fontSize: 12 }}>a</p>;
  }`,
  check(container) {
    const style = (container.querySelector('p') as HTMLElement).style;
    expect(style.color).toBe('red');
    expect(style.fontSize).toBe('12px');
  },
});

behaves('attributes: class as an array and an object of conditions', {
  source: `export function App() {
    let on = true;
    const go = () => { on = !on; };
    return <main>
      <p id="a" class={['one', on && 'two', { three: on, four: !on }]}>a</p>
      <p id="b" class={{ five: on }}>b</p>
      <p id="c" class={on ? '  spaced  ' : null}>c</p>
      <button id="go" onClick={go}>go</button>
    </main>;
  }`,
  steps: [{ click: '#go' }, { click: '#go' }],
  check(container, observation) {
    const on = observation % 2 === 0;
    expect(container.querySelector('#a')!.getAttribute('class')).toBe(on ? 'one two three' : 'one four');
    expect(container.querySelector('#c')!.getAttribute('class')).toBe(on ? 'spaced' : null);
  },
});

behaves('attributes: innerHTML is a property, and changes', {
  source: `export function App() {
    let markup = '<strong id="raw">first</strong>';
    const go = () => { markup = '<em id="raw">second</em>'; };
    return <main><section innerHTML={markup} /><button id="go" onClick={go}>go</button></main>;
  }`,
  steps: [{ click: '#go' }],
  check(container, observation) {
    expect(container.querySelector('#raw')!.tagName).toBe(observation === 0 ? 'STRONG' : 'EM');
    expect(container.querySelector('section')!.hasAttribute('innerHTML')).toBe(false);
  },
});

// HTML sees one attribute, and the later one wins, including after the earlier one changes.
behaves('attributes: one written twice, in different case', {
  source: `export function App() {
    let n = 0;
    const label = 'last';
    return <button data-x={n} DATA-X={label} onClick={() => n++}>add</button>;
  }`,
  steps: [{ click: 'button' }],
  check(container) {
    expect(container.querySelector('button')!.getAttribute('data-x')).toBe('last');
  },
});

// A boolean writes the same text whether it is written in the markup or comes from a value
// (`wiki/compiler/core.md`, "Dynamic attribute values"): `true` is presence only on an HTML boolean
// attribute, `"true"` elsewhere and in SVG; `false` is `"false"` on ARIA and left out elsewhere.
// Found by the Vite acceptance run: `<main data-ssr-probe>` was written `data-ssr-probe=""`.
behaves('attributes: booleans written in the markup and from values', {
  source: `export function App() {
    let on = true;
    return <div>
      <main data-probe aria-hidden={false} hidden={false} title={true}><input disabled /></main>
      <p data-on={on} aria-busy={!on} hidden={!on}><button onClick={() => on = !on}>toggle</button></p>
      <svg><rect data-flag focusable={true} /></svg>
      <nav><a href="/a.txt" download>a</a><a href="/a.txt" download="b.txt">b</a><a href="/a.txt" download={on}>c</a></nav>
    </div>;
  }`,
  steps: [{ click: 'button' }],
  check(container, observation) {
    const main = container.querySelector('main')!;
    expect(main.getAttribute('data-probe')).toBe('true');
    expect(main.getAttribute('aria-hidden')).toBe('false');
    expect(main.hasAttribute('hidden')).toBe(false);
    expect(main.getAttribute('title')).toBe('true');
    expect(container.querySelector('input')!.getAttribute('disabled')).toBe('');
    const rect = container.querySelector('rect')!;
    expect(rect.getAttribute('data-flag')).toBe('true');
    expect(rect.getAttribute('focusable')).toBe('true');
    // A file with the name "true" is what a bare `download` once asked for.
    const names = [...container.querySelectorAll('a')].map((link) => link.getAttribute('download'));
    expect(names).toEqual(['', 'b.txt', observation === 0 ? '' : null]);
    const p = container.querySelector('p')!;
    expect(p.getAttribute('data-on')).toBe(observation === 0 ? 'true' : null);
    expect(p.getAttribute('aria-busy')).toBe(observation === 0 ? 'false' : 'true');
    expect(p.getAttribute('hidden')).toBe(observation === 0 ? null : '');
  },
});

// These have a word for no. A browser that finds none of them does as it would by itself: it underlines what was typed, and
// lets a picture be dragged. Found by Kasa's sign-in, whose `spellcheck={false}` did nothing.
behaves('attributes: false is a word where HTML has one for it', {
  source: `export function App() {
    let on = true;
    const spread = () => ({ spellcheck: on, translate: on });
    return <div>
      <input spellcheck={false} autocorrect={false} />
      <img draggable={false} alt="" />
      <p contentEditable={false} translate={false}>fixed</p>
      <textarea spellcheck={!on} autocorrect={!on} translate={!on} />
      <span {...spread()}>spread</span>
      <button onClick={() => on = !on}>toggle</button>
    </div>;
  }`,
  steps: [{ click: 'button' }],
  check(container, observation) {
    const read = (tag: string, name: string) => container.querySelector(tag)!.getAttribute(name);
    expect([read('input', 'spellcheck'), read('input', 'autocorrect')]).toEqual(['false', 'off']);
    expect(read('img', 'draggable')).toBe('false');
    expect([read('p', 'contenteditable'), read('p', 'translate')]).toEqual(['false', 'no']);
    expect([read('textarea', 'spellcheck'), read('textarea', 'autocorrect'), read('textarea', 'translate')])
      .toEqual(observation === 0 ? ['false', 'off', 'no'] : ['true', 'on', 'yes']);
    expect([read('span', 'spellcheck'), read('span', 'translate')])
      .toEqual(observation === 0 ? ['true', 'yes'] : ['false', 'no']);
  },
});

behaves('attributes: class and className together, with the later one changing', {
  source: `export function App() {
    let n = 0;
    return <button class="first" className={'n' + n} onClick={() => n++}>add</button>;
  }`,
  steps: [{ click: 'button' }],
  check(container, observation) {
    expect(container.querySelector('button')!.getAttribute('class')).toBe('n' + observation);
  },
});

behaves('attributes: a literal class is trimmed like a written one', {
  source: `export function App() { return <div className="  a b  " />; }`,
  check(container) {
    expect(container.querySelector('div')!.getAttribute('class')).toBe('a b');
  },
});

// What `value` holds depends on `type`, which must be there first.
for (const [type, expected] of [['range', '50'], ['checkbox', ''], ['radio', '']] as const) {
  behaves(`attributes: an empty value on a ${type} input`, {
    source: `export function App() {
      let value = '';
      return <input type="${type}" value={value} onInput={(event) => { value = event.target.value; }} />;
    }`,
    check(container) {
      expect((container.querySelector('input') as HTMLInputElement).value).toBe(expected);
    },
  });
}

// A browser throws at `progress.value = undefined`, and a list item would be the number 0.
behaves('attributes: a value that is none on a progress bar, a meter, a list item and a button', {
  source: `export function App() {
    let loaded: number | undefined = undefined;
    const spread = () => ({ value: loaded });
    return <main>
      <progress value={loaded} max={4} /><meter value={loaded ?? 1} /><ol><li value={loaded}>first</li></ol>
      <button value={loaded} onClick={() => { loaded = loaded === undefined ? 0 : loaded === 0 ? 3 : undefined; }}>next</button>
      <progress {...spread()} /><progress value={2} />
    </main>;
  }`,
  steps: [{ click: 'button' }, { click: 'button' }, { click: 'button' }],
  check(container, observation) {
    const wanted = [null, '0', '3', null][observation]!;
    const read = (selector: string) => [...container.querySelectorAll(selector)].map((element) => element.getAttribute('value'));
    expect(read('progress')).toEqual([wanted, wanted, '2']);
    expect([read('li'), read('button')]).toEqual([[wanted], [wanted]]);
    expect(read('meter')).toEqual([wanted ?? '1']);
  },
});

behaves('attributes: the same name twice, the later one changing', {
  source: `export function App() {
    let n = 0;
    return <div id="first" id={'n' + n} onClick={() => n++} />;
  }`,
  steps: [{ click: 'div' }],
  check(container, observation) {
    expect(container.querySelector('div')!.id).toBe('n' + observation);
  },
});
