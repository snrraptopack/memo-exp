/**
 * Bitmask dirty-tracking, staticProgram, mountSlot, inert-locals, and static-data proofs.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mount, setScheduler } from '@auwla/runtime/testing';
import { clearCompiledApps } from '../../../tests/harness/compilers';
import { compileModules } from '../../pipeline';

let sequence = 0;
const mounted: { root: HTMLElement; unmount: () => void }[] = [];

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    entry.unmount();
    entry.root.remove();
  }
  clearCompiledApps();
});

async function mountApp(
  source: string,
  extra: Record<string, string> = {},
  compileOptions: Parameters<typeof compileModules>[1] = {},
) {
  const id = sequence++;
  const entryPath = `./App${id}.tsx`;
  const modules = compileModules({ [entryPath]: source, ...extra }, {
    runtimePath: '@auwla/runtime/testing',
    optimize: true,
    ...compileOptions,
  });
  const directory = join(import.meta.dirname, '../../../tests/out/bitmask');
  mkdirSync(directory, { recursive: true });
  const dir = join(directory, `case-${id}`);
  mkdirSync(dir, { recursive: true });
  for (const [rel, code] of Object.entries(modules)) {
    const file = join(dir, rel.replace(/^\.\//, '').replace(/\.tsx?$/, '.js'));
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, code.replace(/from\s+["']\.\/([^"']+)\.tsx?["']/g, 'from "./$1.js"'));
  }
  const mod = await import(pathToFileURL(join(dir, `App${id}.js`)).href);
  setScheduler((run) => run());
  const root = document.createElement('div');
  document.body.append(root);
  const app = mount(root, mod.App);
  mounted.push({ root, unmount: () => app.unmount() });
  return { root, app, code: modules[entryPath]!, modules, mod };
}

describe('lean emission', () => {
  it('emits bitmask dirty tracking with fused derived text for multi-state components', async () => {
    const { root, code } = await mountApp(`
      export function App() {
        let a = 1;
        let b = 10;
        const doubled = a * 2;
        const sum = doubled + b;
        return (
          <section>
            <output id="a">{a}</output>
            <output id="b">{b}</output>
            <output id="d">{doubled}</output>
            <output id="s">{sum}</output>
            <button id="incA" onClick={() => a = a + 1}>a</button>
            <button id="sameA" onClick={() => a = a}>same</button>
            <button id="incB" onClick={() => b = b + 5}>b</button>
          </section>
        );
      }
    `);

    expect(code).toContain('let _dirty = 0;');
    expect(code).not.toContain('_aVersion');
    expect(code).not.toContain('_bVersion');
    expect(code).not.toContain('_from');

    const text = () => [...root.querySelectorAll('output')].map((el) => el.textContent);
    expect(text()).toEqual(['1', '10', '2', '12']);

    (root.querySelector('#sameA') as HTMLButtonElement).click();
    expect(text()).toEqual(['1', '10', '2', '12']);

    (root.querySelector('#incA') as HTMLButtonElement).click();
    expect(text()).toEqual(['2', '10', '4', '14']);

    (root.querySelector('#incB') as HTMLButtonElement).click();
    expect(text()).toEqual(['2', '15', '4', '19']);
  });

  it('uses staticProgram for zero-site stored templates and mountSlot for static child components', async () => {
    const { root, code, app, mod } = await mountApp(`
      export let cleaned = 0;
      function Badge() {
        $cleanup(() => { cleaned++; });
        return <span class="badge">ok</span>;
      }
      export function App() {
        let on = false;
        const icon = on ? <i class="on" /> : <i class="off" />;
        return <section><Badge /><div>{icon}</div><button onClick={() => on = !on}>toggle</button></section>;
      }
    `);

    expect(code).toContain('_MD.staticProgram(');
    expect(code).toContain('_MD.mountSlot(');
    expect(root.querySelector('.badge')!.textContent).toBe('ok');
    expect(root.querySelector('i.off')).not.toBeNull();

    (root.querySelector('button') as HTMLButtonElement).click();
    expect(root.querySelector('i.on')).not.toBeNull();

    app.unmount();
    expect(mod.cleaned).toBe(1);
  });

  it('strips reactive tracking from imperative-only locals while preserving aliased mutation tracking', async () => {
    const { root, code, app, mod } = await mountApp(`
      export let stopped = 0;
      export function App() {
        let playing = false;
        let handle;
        function toggle() {
          if (playing) {
            handle = undefined;
            playing = false;
            stopped++;
          } else {
            handle = { id: 1 };
            playing = true;
          }
        }
        $cleanup(() => { if (handle) stopped++; });
        return <button onClick={toggle}>{playing ? 'on' : 'off'}</button>;
      }
    `);

    expect(code).not.toContain('_handleVersion');
    expect(code).not.toContain('watchMutationRoots');

    const btn = root.querySelector('button') as HTMLButtonElement;
    expect(btn.textContent).toBe('off');
    btn.click();
    expect(btn.textContent).toBe('on');
    app.unmount();
    expect(mod.stopped).toBe(1);

    // Anti-aliasing check: an imperative local aliased to reactive state and mutated via a method MUST stay tracked.
    const aliased = await mountApp(`
      export function App() {
        const items = [1, 2];
        let alias;
        function grab() { alias = items; }
        function add() { alias.push(3); }
        return (
          <section>
            <output>{items.join(',')}</output>
            <button id="grab" onClick={grab}>grab</button>
            <button id="add" onClick={add}>add</button>
          </section>
        );
      }
    `);
    expect(aliased.root.querySelector('output')!.textContent).toBe('1,2');
    (aliased.root.querySelector('#grab') as HTMLButtonElement).click();
    (aliased.root.querySelector('#add') as HTMLButtonElement).click();
    expect(aliased.root.querySelector('output')!.textContent).toBe('1,2,3');
  });

  it('skips shared tracking for unmutated static record arrays and keeps mutated ones tracked', async () => {
    const staticCase = await mountApp(`
      const projects = [
        { name: 'Auwla', kind: 'Compiler' },
        { name: 'JASX', kind: 'JVM' },
      ];
      export function App() {
        let selected = 0;
        const current = projects[selected];
        return (
          <section>
            <h1>{current.name}</h1>
            <p>{current.kind}</p>
            <button onClick={() => selected = selected === 0 ? 1 : 0}>next</button>
          </section>
        );
      }
    `);

    expect(staticCase.code).not.toContain('watchSharedRoots');
    expect(staticCase.code).not.toContain('_read_projects');
    expect(staticCase.root.querySelector('h1')!.textContent).toBe('Auwla');
    (staticCase.root.querySelector('button') as HTMLButtonElement).click();
    expect(staticCase.root.querySelector('h1')!.textContent).toBe('JASX');
    expect(staticCase.root.querySelector('p')!.textContent).toBe('JVM');
    staticCase.app.unmount();

    // Mutating a record element MUST keep shared tracking intact.
    const mutatedCase = await mountApp(`
      const projects = [{ name: 'Auwla' }];
      export function App() {
        const current = projects[0];
        return (
          <section>
            <h1>{current.name}</h1>
            <button onClick={() => { projects[0].name = 'Renamed'; }}>rename</button>
          </section>
        );
      }
    `);

    expect(mutatedCase.code).toContain('watchSharedRoots');
    expect(mutatedCase.root.querySelector('h1')!.textContent).toBe('Auwla');
    (mutatedCase.root.querySelector('button') as HTMLButtonElement).click();
    expect(mutatedCase.root.querySelector('h1')!.textContent).toBe('Renamed');
  });

  it('proves transitive primitive bindings and primitive format calls as direct text', async () => {
    const { root, code } = await mountApp(`
      export function App() {
        let count = 1000;
        const copy = count;
        const label = copy.toLocaleString('en-US');
        return <section><output>{label}</output><button onClick={() => count += 500}>+</button></section>;
      }
    `);

    expect(code).toContain('Object.is(');
    expect(code).not.toContain('childSlot');
    expect(code).not.toContain('textValue');
    expect(root.querySelector('output')!.textContent).toBe((1000).toLocaleString('en-US'));
    (root.querySelector('button') as HTMLButtonElement).click();
    expect(root.querySelector('output')!.textContent).toBe((1500).toLocaleString('en-US'));
  });

  it('compiles prop + index-only conditional components with bitmask and no object discriminator', async () => {
    const { root, code } = await mountApp(`
      const paths = { a: 'M1', b: 'M2', special: 'M9' };
      export function Icon({ name }) {
        return (
          <svg>
            {name === 'special'
              ? <path class="special" d={paths.special} />
              : <path class="normal" d={paths[name]} />}
          </svg>
        );
      }
      export function App() {
        let name = 'a';
        return (
          <section>
            <Icon name={name} />
            <button id="toB" onClick={() => name = 'b'}>b</button>
            <button id="toS" onClick={() => name = 'special'}>s</button>
            <button id="toA" onClick={() => name = 'a'}>a</button>
          </section>
        );
      }
    `);

    const iconStart = code.indexOf('export function Icon(');
    const iconCode = code.slice(iconStart, code.indexOf('export function App('));
    expect(iconCode).toMatch(/let _dirty\d* = 0;/);
    expect(iconCode).not.toContain('createSiteComputation');
    expect(iconCode).not.toContain('value: void 0');
    expect(iconCode).not.toContain('_nameVersion');
    expect(iconCode).not.toContain('_branchNamespace');

    expect(root.querySelector('path.normal')!.getAttribute('d')).toBe('M1');
    (root.querySelector('#toB') as HTMLButtonElement).click();
    expect(root.querySelector('path.normal')!.getAttribute('d')).toBe('M2');
    (root.querySelector('#toS') as HTMLButtonElement).click();
    expect(root.querySelector('path.special')!.getAttribute('d')).toBe('M9');
    (root.querySelector('#toA') as HTMLButtonElement).click();
    expect(root.querySelector('path.normal')!.getAttribute('d')).toBe('M1');
  });

  it('preserves selector evaluation count and branch updates with multi-state bitmask conditionals', async () => {
    const { root, code, mod } = await mountApp(`
      export let checks = 0;
      function check(flag) { checks++; return flag; }
      export function App() {
        let show = true;
        let label = 'one';
        let count = 0;
        const doubled = count * 2;
        return (
          <section>
            {show ? <p>{label}:{doubled}</p> : <em>off:{doubled}</em>}
            <button id="label" onClick={() => label = 'two'}>label</button>
            <button id="inc" onClick={() => count++}>inc</button>
            <button id="toggle" onClick={() => show = !show}>toggle</button>
          </section>
        );
      }
    `);

    expect(code).toContain('let _dirty = 0;');
    expect(code).not.toContain('value: void 0');
    expect(root.querySelector('p')!.textContent).toBe('one:0');

    (root.querySelector('#label') as HTMLButtonElement).click();
    expect(root.querySelector('p')!.textContent).toBe('two:0');

    (root.querySelector('#inc') as HTMLButtonElement).click();
    expect(root.querySelector('p')!.textContent).toBe('two:2');

    (root.querySelector('#toggle') as HTMLButtonElement).click();
    expect(root.querySelector('em')!.textContent).toBe('off:2');

    (root.querySelector('#inc') as HTMLButtonElement).click();
    expect(root.querySelector('em')!.textContent).toBe('off:4');
    expect(mod.checks).toBe(0);
  });

  it('keeps called string constants and handler-only DOM refs off reactive tracking', async () => {
    const { root, code } = await mountApp(`
      const email = 'hello@example.com';
      export let copied = '';
      function copyText(v) { copied = v; }
      export function App() {
        let count = 0;
        let box;
        function focusBox() {
          if (box) box.dataset.focused = 'yes';
          copyText(email);
          count++;
        }
        return (
          <section>
            <span id="email">{email}</span>
            <div id="box" ref={box} />
            <button id="copy" onClick={focusBox}>{count}</button>
          </section>
        );
      }
    `);

    expect(code).not.toContain('_emailVersion');
    expect(code).not.toContain('_boxVersion');
    expect(code).not.toContain('createSiteComputation');
    expect(code).not.toContain('childSlot');
    expect(root.querySelector('#email')!.textContent).toBe('hello@example.com');
    (root.querySelector('#copy') as HTMLButtonElement).click();
    expect(root.querySelector('#copy')!.textContent).toBe('1');
    expect((root.querySelector('#box') as HTMLElement).dataset.focused).toBe('yes');
  });

  it('lowers Array.from(arr.entries(), ([i, item]) => ...) to createRowList and skips acyclic propagate loops', async () => {
    const { root, code } = await mountApp(`
      const labels = ['Alpha', 'Beta', 'Gamma'];
      export function App() {
        let active = 0;
        let items = ['A', 'B'];
        const upper = items.map((x) => x.toLowerCase());
        const summary = upper.join(',');
        return (
          <section>
            <p id="summary">{summary}</p>
            <div id="static">
              {Array.from(labels.entries(), ([i, label]) => (
                <button key={label} aria-pressed={active === i} onClick={() => active = i}>{i}:{label}</button>
              ))}
            </div>
            <ul id="dyn">
              {Array.from(items.entries(), ([idx, val]) => (
                <li key={val}>{idx}-{val}</li>
              ))}
            </ul>
            <button id="swap" onClick={() => items = ['B', 'C', 'A']}>swap</button>
          </section>
        );
      }
    `);

    expect(code).toContain('createRowList');
    expect(code).not.toContain('.entries()');
    expect(code).not.toContain('while (_propagate');
    expect(root.querySelector('#summary')!.textContent).toBe('a,b');
    const buttons = root.querySelectorAll('#static button');
    expect(buttons.length).toBe(3);
    expect(buttons[0]!.textContent).toBe('0:Alpha');
    expect(buttons[0]!.getAttribute('aria-pressed')).toBe('true');
    expect(buttons[1]!.getAttribute('aria-pressed')).toBe('false');

    (buttons[2] as HTMLButtonElement).click();
    expect(buttons[0]!.getAttribute('aria-pressed')).toBe('false');
    expect(buttons[2]!.getAttribute('aria-pressed')).toBe('true');

    (root.querySelector('#swap') as HTMLButtonElement).click();
    expect(root.querySelector('#summary')!.textContent).toBe('b,c,a');
    expect([...root.querySelectorAll('#dyn li')].map((n) => n.textContent)).toEqual(['0-B', '1-C', '2-A']);
  });

  it('unifies multi-site mount/update, prunes dead routed tracked reads and collectors, and emits mount-only row lists', async () => {
    const { root, code } = await mountApp(`
      const colors = ['red', 'green', 'blue'];
      const tags = ['one', 'two'];
      export function App() {
        let color = colors[0];
        let opened = false;
        let count = 0;
        return (
          <section data-open={opened ? 'yes' : 'no'}>
            <output id="out">{color}:{count}</output>
            <div id="swatches">
              {colors.map((swatch) => (
                <button key={swatch} class={swatch === color ? 'active' : ''} style={{ background: swatch }} onClick={() => color = swatch}>{swatch}</button>
              ))}
            </div>
            <ul id="tags">
              {tags.map((tag) => (
                <li key={tag} onClick={() => count++}>{tag}</li>
              ))}
            </ul>
            <button id="toggle" onClick={() => opened = !opened}>{opened ? 'close' : 'open'}</button>
          </section>
        );
      }
    `);

    expect(code).toContain('let _mask = -1;');
    expect(code).toContain('function _sync()');
    expect(code).not.toContain('createComputation');
    expect(code).not.toContain('createSiteComputation');
    expect(code).not.toContain('_readKey');
    expect(code).not.toContain('_publishedVersion');
    expect(code).not.toContain('_textActive');
    expect(code).toContain('.refresh()');
    expect(code).toContain('return { node: _clone');

    const swatches = [...root.querySelectorAll('#swatches button')] as HTMLButtonElement[];
    expect(swatches.map((b) => b.className)).toEqual(['active', '', '']);
    swatches[2]!.click();
    expect(swatches.map((b) => b.className)).toEqual(['', '', 'active']);
    expect(root.querySelector('#out')!.textContent).toBe('blue:0');

    const tagEls = [...root.querySelectorAll('#tags li')] as HTMLElement[];
    expect(tagEls.map((li) => li.textContent)).toEqual(['one', 'two']);
    tagEls[1]!.click();
    expect(root.querySelector('#out')!.textContent).toBe('blue:1');

    const toggle = root.querySelector('#toggle') as HTMLButtonElement;
    expect(toggle.textContent).toBe('open');
    toggle.click();
    expect(toggle.textContent).toBe('close');
    expect(root.querySelector('section')!.getAttribute('data-open')).toBe('yes');
  });

  it('lowers static record-array entries with pure string-method attributes before key', async () => {
    const { root, code } = await mountApp(`
      const projects = [
        { name: 'Alpha', tag: 'UI' },
        { name: 'Beta', tag: 'JVM' },
      ];
      export function App() {
        let opened = false;
        let picked = '';
        return (
          <section>
            <button id="open" onClick={() => opened = !opened}>toggle</button>
            <output id="picked">{picked}</output>
            <div id="deck">
              {Array.from(projects.entries(), ([index, item]) => (
                <button class={'release ' + item.name.toLowerCase()} key={item.name} disabled={!opened} onClick={() => picked = index + ':' + item.tag}>
                  <span>{item.name}</span>
                </button>
              ))}
            </div>
          </section>
        );
      }
    `);

    expect(code).toContain('createRowList');
    expect(code).not.toContain('_textActive');
    expect(code).not.toContain('childSlot');
    const buttons = [...root.querySelectorAll('#deck button')] as HTMLButtonElement[];
    expect(buttons.map((b) => b.className)).toEqual(['release alpha', 'release beta']);
    expect(buttons.map((b) => b.disabled)).toEqual([true, true]);

    (root.querySelector('#open') as HTMLButtonElement).click();
    expect(buttons.map((b) => b.disabled)).toEqual([false, false]);
    buttons[1]!.click();
    expect(root.querySelector('#picked')!.textContent).toBe('1:JVM');
  });

  it('uses staticBranch, slotBranch, inline bitmask writes, and mapping-call conditional branches', async () => {
    const { root, code } = await mountApp(`
      function PanelA() { return <em id="panel">A</em>; }
      function PanelB() { return <em id="panel">B</em>; }
      export function App() {
        let count = 0;
        let tab = 0;
        let items = [];
        return (
          <section>
            <h2 id="count">{'Count: ' + count}</h2>
            <button id="inc" aria-expanded={count >= 5} onClick={() => count = count + 1}>inc</button>
            <button id="tab" onClick={() => tab = tab === 0 ? 1 : 0}>tab</button>
            <button id="add" onClick={() => items = [...items, 'Item #' + (items.length + 1)]}>add</button>
            <button id="clear" onClick={() => items = []}>clear</button>
            {count >= 5 ? <p id="hot">Hot!</p> : null}
            <div id="tabs">{tab === 0 ? <PanelA /> : <PanelB />}</div>
            <ul id="list">
              {items.length === 0
                ? <li class="empty">Empty</li>
                : items.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </section>
        );
      }
    `);

    expect(code).toContain('_MD.staticBranch(');
    expect(code).toContain('_MD.slotBranch(');
    expect(code).toContain('_MD.createRowList(');
    expect(code).not.toContain('_MD.mapRows(');
    expect(code).not.toContain('renderNamespace');
    // Primitive `items` array is closed by `closed-lists`, so rows write text directly with
    // no `childSlot`, no `watchMutationRoots`, and no `_siteComputation` on the row list.
    expect(code).not.toContain('watchMutationRoots');
    expect(code).not.toContain('childSlot');

    expect(root.querySelector('#count')!.textContent).toBe('Count: 0');
    expect(root.querySelector('#hot')).toBeNull();
    expect(root.querySelector('#panel')!.textContent).toBe('A');
    expect(root.querySelector('#list li.empty')!.textContent).toBe('Empty');

    (root.querySelector('#tab') as HTMLButtonElement).click();
    expect(root.querySelector('#panel')!.textContent).toBe('B');

    const inc = root.querySelector('#inc') as HTMLButtonElement;
    for (let i = 0; i < 5; i++) inc.click();
    expect(root.querySelector('#count')!.textContent).toBe('Count: 5');
    expect(inc.getAttribute('aria-expanded')).toBe('true');
    expect(root.querySelector('#hot')!.textContent).toBe('Hot!');

    const add = root.querySelector('#add') as HTMLButtonElement;
    add.click();
    add.click();
    expect(root.querySelector('#list li.empty')).toBeNull();
    expect([...root.querySelectorAll('#list li')].map((li) => li.textContent)).toEqual(['Item #1', 'Item #2']);

    (root.querySelector('#clear') as HTMLButtonElement).click();
    expect(root.querySelector('#list li.empty')!.textContent).toBe('Empty');
  });

  it('updates readers of a ref assigned inside a component slot in both bitmask and version-tracked modes', async () => {
    const slotRefSource = `
      function Box({ children }) {
        return <section>{children}</section>;
      }
      export function App() {
        let box;
        let showExtra = false;
        let extra;
        return (
          <div>
            <Box>
              <p ref={box}>x</p>
              <b id="initial">{box !== undefined ? 'set' : 'not set'}</b>
              {showExtra ? <span ref={extra}>y</span> : null}
              <em id="later">{extra !== undefined ? 'extra-set' : 'extra-unset'}</em>
            </Box>
            <button id="toggle" onClick={() => showExtra = !showExtra}>toggle</button>
          </div>
        );
      }
    `;

    // Production bitmask path
    const prod = await mountApp(slotRefSource);
    expect(prod.code).toContain('let _dirty = 0;');
    expect(prod.root.querySelector('#initial')!.textContent).toBe('set');
    expect(prod.root.querySelector('#later')!.textContent).toBe('extra-unset');
    (prod.root.querySelector('#toggle') as HTMLButtonElement).click();
    expect(prod.root.querySelector('#later')!.textContent).toBe('extra-set');
    (prod.root.querySelector('#toggle') as HTMLButtonElement).click();
    expect(prod.root.querySelector('#later')!.textContent).toBe('extra-unset');
    prod.app.unmount();

    // Dev/hot mode now uses the unified bitmask path too (with version counters for devtools notes).
    const fallback = await mountApp(slotRefSource, {}, { hot: true });
    expect(fallback.code).toContain('let _dirty = 0;');
    expect(fallback.root.querySelector('#initial')!.textContent).toBe('set');
    expect(fallback.root.querySelector('#later')!.textContent).toBe('extra-unset');
    (fallback.root.querySelector('#toggle') as HTMLButtonElement).click();
    expect(fallback.root.querySelector('#later')!.textContent).toBe('extra-set');
    (fallback.root.querySelector('#toggle') as HTMLButtonElement).click();
    expect(fallback.root.querySelector('#later')!.textContent).toBe('extra-unset');
  });

  it('keeps components with > 30 bindings, replay writes, object merges, and whileShown on bitmask', async () => {
    const decls = Array.from({ length: 34 }, (_, i) => `let v${i} = ${i};`).join('\n');
    const { root, code } = await mountApp(`
      export function App() {
        ${decls}
        let sum = 0;
        for (let i = 0; i < 2; i++) sum += v0 + v33;
        const box = { a: v0, b: v33 };
        const extra = v0 > 0 && <em id="shown">{v33}</em>;
        return (
          <section>
            <output id="first">{v0}</output>
            <output id="last">{v33}</output>
            <output id="sum">{sum}</output>
            <output id="box">{box.a}:{box.b}</output>
            <div id="wrap">{extra}</div>
            <button id="b0" onClick={() => v0++}>b0</button>
            <button id="b33" onClick={() => v33 += 10}>b33</button>
          </section>
        );
      }
    `);

    expect(code).toContain('let _dirty = 0;');
    expect(code).toContain('let _dirty2 = 0;');
    expect(code).not.toContain('_v0Version');
    expect(code).not.toContain('_v33Version');
    expect(root.querySelector('#first')!.textContent).toBe('0');
    expect(root.querySelector('#last')!.textContent).toBe('33');
    expect(root.querySelector('#sum')!.textContent).toBe('66');
    expect(root.querySelector('#box')!.textContent).toBe('0:33');
    expect(root.querySelector('#shown')).toBeNull();

    (root.querySelector('#b0') as HTMLButtonElement).click();
    expect(root.querySelector('#first')!.textContent).toBe('1');
    expect(root.querySelector('#sum')!.textContent).toBe('68');
    expect(root.querySelector('#box')!.textContent).toBe('1:33');
    expect(root.querySelector('#shown')!.textContent).toBe('33');

    (root.querySelector('#b33') as HTMLButtonElement).click();
    expect(root.querySelector('#last')!.textContent).toBe('43');
    expect(root.querySelector('#sum')!.textContent).toBe('88');
    expect(root.querySelector('#box')!.textContent).toBe('1:43');
    expect(root.querySelector('#shown')!.textContent).toBe('43');
  });

  it('avoids observeMutation on compiled class store methods and compiled imported array methods while keeping reactivity', async () => {
    const { root, code } = await mountApp(`
      import { journal, WEATHERS } from './store.ts';
      export function App() {
        const days = journal.all;
        const counts = WEATHERS.map((mood) => days.filter((p) => p.mood === mood).length);
        return (
          <section>
            <output id="day1">{journal.page('d1').mood}</output>
            <output id="counts">{counts.join(',')}</output>
            <output id="log">{journal.logCount()}</output>
            <button id="write" onClick={() => journal.write('d1', 2)}>write</button>
            <button id="push" onClick={() => journal.pushLog('x')}>push</button>
          </section>
        );
      }
    `, {
      './store.ts': `
        export const WEATHERS = [1, 2];
        class Journal {
          pages = { d1: { day: 'd1', mood: 1 } };
          logs = [];
          page(day) { return this.pages[day] ?? { day, mood: 0 }; }
          write(day, mood) { this.pages = { ...this.pages, [day]: { day, mood } }; }
          get all() { return Object.values(this.pages); }
          pushLog(entry) { this.logs.push(entry); }
          logCount() { return this.logs.length; }
        }
        export const journal = new Journal();
      `,
    }, { entries: [`./App${sequence}.tsx`] });

    // `journal.page`, `journal.write`, `journal.logCount`, and `WEATHERS.map(... days.filter(...))`
    // must NOT wrap in `observeMutation`; `journal.pushLog` calls `this.logs.push` so it keeps observation.
    expect(code).not.toMatch(/observeMutation\(\[\(\) => days|observeAliases\(\[days/);
    expect(code).not.toContain(".finish(_importedRead().page('d1'))");
    expect(code).not.toContain('.finish(_importedRead().logCount())');
    expect(code).toContain("() => journal.write('d1', 2)");
    expect(code).toContain(".finish(journal.pushLog('x'))");

    expect(root.querySelector('#day1')!.textContent).toBe('1');
    expect(root.querySelector('#counts')!.textContent).toBe('1,0');
    expect(root.querySelector('#log')!.textContent).toBe('0');

    (root.querySelector('#write') as HTMLButtonElement).click();
    expect(root.querySelector('#day1')!.textContent).toBe('2');
    expect(root.querySelector('#counts')!.textContent).toBe('0,1');

    (root.querySelector('#push') as HTMLButtonElement).click();
    expect(root.querySelector('#log')!.textContent).toBe('1');
  });

  it('skips callHanded/makeTouchable for fresh literals, fresh host temporaries, and non-escaping locals in foreign programs', () => {
    const out = compileModules({
      './App.tsx': `
        import { track } from 'third-party-pkg';
        function dateOf(key) {
          return new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)), 12);
        }
        function formatMonth(key) {
          const date = dateOf(key);
          date.setDate(1);
          return date.toLocaleDateString(undefined, { month: 'long' });
        }
        export function App() {
          let state = { count: 0 };
          const quick = new Date(2026, 0, 4, 12).toLocaleDateString(undefined, { month: 'long' });
          const label = formatMonth('2026-02-14');
          return (
            <section>
              <p>{quick}</p>
              <p>{label}</p>
              <button onClick={() => track({ target: state, mode: 'fast' })}>go</button>
            </section>
          );
        }
      `,
    }, { runtimePath: '@auwla/runtime/testing', optimize: true });

    const code = out['./App.tsx']!;
    // Fresh temporary `new Date(...).toLocaleDateString(undefined, { month: 'long' })` and
    // non-escaping local `date` must NOT emit `callHanded` or `methodOf`.
    expect(code).not.toContain('methodOf(date,');
    expect(code).not.toContain('methodOf(new Date');
    expect(code).toContain('date.setDate(1);');
    // Passing an object literal containing program state (`{ target: state }`) MUST still hand it.
    expect(code).toContain('_MD.callHanded(');
  });

  for (const [where, open, close] of [['of a component', '<div class="lists">', '</div>'], ['of a branch', '{shown ? <div class="lists">', '</div> : null}']]) {
    it(`makes each of two lists ${where} over the same items before it shows them`, async () => {
      // The update of the second list once joined the block of the first, which runs before the second one is made.
      const { root } = await mountApp(`
        export function App() {
          let tags = ['a', 'b'];
          let shown = true;
          let count = 0;
          return (
            <section>
              <output>{count}</output>
              <button class="add" onClick={() => { tags = ['c', ...tags]; count = count + 1; }}>{count + 1}</button>
              <button class="hide" onClick={() => shown = !shown}>{shown ? 'hide' : 'show'}</button>
              ${open}
                <p>{tags.map((tag) => <i key={tag}>{tag}</i>)}</p>
                <p>tags: {tags.map((tag) => <b key={tag}>{tag}</b>)}</p>
              ${close}
            </section>
          );
        }
      `);
      const shown = () => [...root.querySelectorAll('.lists p')].map((list) => list.textContent);
      const press = (name: string) => (root.querySelector(name) as HTMLButtonElement).click();

      expect(shown()).toEqual(['ab', 'tags: ab']);
      press('.add');
      expect(shown()).toEqual(['cab', 'tags: cab']);
      press('.hide');
      press('.hide');
      expect(shown()).toEqual(['cab', 'tags: cab']);
    });
  }

  it('reuses parent _slotOwner in same-namespace branches, keeps Array.from().map() mount-only, and unwraps 1-component fragments', async () => {
    const { code, root, app } = await mountApp(`
      import { Icon } from './Icon';
      const colors = ['red', 'blue'];
      export function App() {
        let tab = 0;
        let picked = colors[0];
        return (
          <section>
            <div class="dots">
              {Array.from({ length: 4 }, (_, i) => i).map((n) => <span key={n} data-n={n} />)}
            </div>
            <div class="body">
              {tab === 0 ? (
                <div>
                  {colors.map((c) => (
                    <button key={c} onClick={() => picked = c}>
                      {picked === c ? <><Icon name="ok" /></> : null}
                    </button>
                  ))}
                </div>
              ) : (
                <p>other</p>
              )}
            </div>
            <button id="swap" onClick={() => tab = tab === 0 ? 1 : 0}>swap</button>
          </section>
        );
      }
    `, {
      './Icon.tsx': `export function Icon({ name }) { return <i>{name}</i>; }`,
    });

    // Transparent `<><Icon name="ok" /></>` unwraps directly to `createCompiledValue(Icon, ...)`.
    expect(code).not.toContain('_renderProgram');
    expect(code).toContain('_MD.createCompiledValue(Icon,');
    // Same-namespace branch reuses the parent `_slotOwner` rather than allocating `_slotOwner2`.
    expect(code).not.toContain('_slotOwner2');
    // `Array.from({ length: 4 }, (_, i) => i).map(...)` is mount-only (no `update()` and only the
    // `<Icon />` row list keeps a computation).
    expect(code).toContain('return { node: _clone2 };');
    expect(code.match(/createComputation\(/g)?.length ?? 0).toBe(1);
    expect(code).not.toContain('createSiteComputation(');

    expect(root.querySelectorAll('.dots span').length).toBe(4);
    expect(root.querySelectorAll('.body i').length).toBe(1);
    expect(root.querySelector('.body i')!.textContent).toBe('ok');
    (root.querySelectorAll('.body button')[1] as HTMLButtonElement).click();
    expect(root.querySelectorAll('.body button')[0]!.querySelector('i')).toBeNull();
    expect(root.querySelectorAll('.body button')[1]!.querySelector('i')!.textContent).toBe('ok');
    (root.querySelector('#swap') as HTMLButtonElement).click();
    expect(root.querySelector('.body p')!.textContent).toBe('other');
    app.unmount();
  });
});
