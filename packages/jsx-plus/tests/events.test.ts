import { afterEach, describe, expect, it } from 'bun:test';
import * as runtime from '../../runtime/src/index';
import * as eventsRuntime from '../../events/src/index';
import { toModuleFunction } from '../../compiler/src/core/parse/module-function';
import { compile, normalize, authoredOffset } from '../src';
import { createAuwlaGrammar } from '../src/editor/grammar';
import { Registry, parseRawGrammar, type IRawGrammar } from 'vscode-textmate';
import { loadWASM, OnigScanner, OnigString } from 'vscode-oniguruma';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const applications: runtime.MountedApplication[] = [];
afterEach(() => {
  for (const application of applications.splice(0)) application.unmount();
  runtime.resetScheduler();
  document.body.replaceChildren();
});

let sequence = 0;
function start(source: string, optimize: boolean, extraModules: Record<string, unknown> = {}) {
  const output = compile(source, { optimize });
  const module = toModuleFunction(output);
  const exports: Record<string, unknown> = {};
  const available: Record<string, unknown> = {
    '@auwla/runtime': runtime,
    '@auwla/events': eventsRuntime,
    ...extraModules,
  };
  const imports = module.specifiers.map((specifier) => {
    expect(Object.keys(available)).toContain(specifier);
    return available[specifier];
  });
  new Function('_imports', '_exports', '_exportStar', ...module.globals, module.body)(
    imports, exports, () => {}, ...module.globals.map((name) => (globalThis as Record<string, unknown>)[name]),
  );

  runtime.setScheduler((run) => run());
  const container = document.createElement('div');
  container.id = `jsx-plus-events-${sequence++}`;
  document.body.append(container);
  const application = runtime.mount(container.id, exports.App as Parameters<typeof runtime.mount>[1]);
  applications.push(application);
  return { container, exports, application, output };
}

describe('@event normalization and mappings', () => {
  it('compiles pure inline events and modifiers with zero @auwla/events imports', () => {
    const cases = [
      ['<button @click={count++}>"Add"</button>', '<button onClick={() => { count++; }}>{"Add"}</button>'],
      ['<button @click=save>"Save"</button>', '<button onClick={save}>{"Save"}</button>'],
      ['<button @click={save}>"Save"</button>', '<button onClick={save}>{"Save"}</button>'],
      ['<button @click={(e) => save(e)}>"Save"</button>', '<button onClick={(e) => save(e)}>{"Save"}</button>'],
      ['<button @click={obj.save}>"Save"</button>', '<button onClick={(_$e) => obj.save(_$e)}>{"Save"}</button>'],
      ['<button @click={obj?.save}>"Save"</button>', '<button onClick={(_$e) => obj?.save?.(_$e)}>{"Save"}</button>'],
      ['<button @click=(count++)>"Add"</button>', '<button onClick={() => { count++; }}>{"Add"}</button>'],
      ['<button @click={await save()}>"Save"</button>', '<button onClick={async () => { await save(); }}>{"Save"}</button>'],
      ['<input @input={q = $event.currentTarget.value} />', '<input onInput={($event) => { q = $event.currentTarget.value; }} />'],
      ['<form @submit.prevent />', '<form onSubmit={(_$e) => { _$e.preventDefault(); }} />'],
      [
        '<form @submit.prevent.stop={add()}>"Go"</form>',
        '<form onSubmit={(_$e) => { _$e.preventDefault(); _$e.stopPropagation(); add(); }}>{"Go"}</form>',
      ],
      [
        '<button @click.if(enabled).self={save()}>"Go"</button>',
        '<button onClick={(_$e) => { if (!(enabled)) return; if (_$e.target !== _$e.currentTarget) return; save(); }}>{"Go"}</button>',
      ],
    ] as const;

    for (const [source, expected] of cases) {
      const result = normalize(source);
      expect(result.code).toBe(expected);
      expect(result.code).not.toContain('@auwla/events');
      for (const mapping of result.mappings) {
        expect(result.code.slice(...mapping.generated)).toBe(source.slice(...mapping.authored));
      }
    }
  });

  it('imports only the used runtime helpers from @auwla/events and preserves exact UTF-16/CRLF spans', () => {
    const source = 'export function App() {\r\n  let q = "";\r\n  return <input\r\n    @input.debounce(300)={q = $event.currentTarget.value}\r\n  />;\r\n}';
    const result = normalize(source);
    expect(result.code).toContain("import { debounce as _$aw_ev_debounce, on as _$aw_ev_on } from '@auwla/events';");
    expect(result.code).not.toContain('throttle');

    for (const mapping of result.mappings) {
      expect(result.code.slice(...mapping.generated)).toBe(source.slice(...mapping.authored));
    }

    const expr = 'q = $event.currentTarget.value';
    expect(authoredOffset(result.mappings, result.code.indexOf(expr))).toBe(source.indexOf(expr));
    expect(authoredOffset(result.mappings, result.code.indexOf('300'))).toBe(source.indexOf('300'));
  });

  it('merges runtime @event refs with authored ref={...}, ref=ident, and ref=(...) without confusing data-ref', () => {
    const withBraced = normalize('<input ref={el} @input.debounce(200)={go()} />');
    expect(withBraced.code).toContain('ref={[el, _$aw_ev_on<"input", "input">("input", () => (go()), [_$aw_ev_debounce(200)])]}');

    const withBare = normalize('<input ref=el @input.debounce(200)={go()} />');
    expect(withBare.code).toContain('ref={[el, _$aw_ev_on<"input", "input">("input", () => (go()), [_$aw_ev_debounce(200)])]}');

    const withAfter = normalize('<input @input.debounce(200)={go()} ref=(el) />');
    expect(withAfter.code).toContain('ref={[(el), _$aw_ev_on<"input", "input">("input", () => (go()), [_$aw_ev_debounce(200)])]}');

    const withDataRef = normalize('<input data-ref="x" @input.debounce(200)={go()} />');
    expect(withDataRef.code).toContain('data-ref="x"');
    expect(withDataRef.code).toContain('ref={_$aw_ev_on<"input", "input">("input"');
  });

  it('keeps an authored ref beside events and a bind that need nothing at runtime', () => {
    expect(normalize('<button ref=el @click={save()} />').code).toContain('ref={el} onClick={');
    expect(normalize('<button @click.prevent={save()} ref=(el) />').code).toContain('ref={(el)}');
    expect(normalize('<input ref=el bind={name} />').code).toContain('ref={el} value={');
    expect(normalize('<input ref=el bind={name} @input={go()} />').code).toContain('ref={el} ');
  });

  it('reports actionable diagnostics JPX1016 through JPX1019 at exact authored spans', () => {
    const errors = [
      ['<button @={save()} />', 'JPX1016', '@'],
      ['<button @click.={save()} />', 'JPX1016', '.'],
      ['<button @click.debounce(300={save()} />', 'JPX1016', '('],
      ['<button @click />', 'JPX1016', '@click'],
      ['<button @click="count++" />', 'JPX1016', '"count++"'],
      ['<button @click.prevent(1)={save()} />', 'JPX1016', '(1)'],
      ['<button @click.if()={save()} />', 'JPX1016', '.if()'],
      ['<div @wheel.passive.prevent={onWheel()} />', 'JPX1017', '.prevent'],
      ['<div @wheel.prevent.passive={onWheel()} />', 'JPX1017', '.passive'],
      ['<form @submit.debounce(300).prevent={save()} />', 'JPX1018', '.prevent'],
      ['<form @submit.throttle(100).stop={save()} />', 'JPX1018', '.stop'],
      ['<Card @click.capture={save()} />', 'JPX1019', '.capture'],
      ['<Card @click.outside={close()} />', 'JPX1019', '.outside'],
      ['<button @click.sel={count++} />', 'JPX1016', '.sel'],
      ['<button @click.closest()={count++} />', 'JPX1016', '.closest()'],
      ['<button @click.emit()={count++} />', 'JPX1016', '.emit()'],
      ['<button @click.flag={count++} />', 'JPX1016', '.flag'],
      ['<input @keydown.key={count++} />', 'JPX1016', '.key'],
      ['<Card onSelect={a} @select={b()} />', 'JPX1016', '@select={b()}'],
      ['<Card @select={a()} @select.debounce(20)={b()} />', 'JPX1016', '@select.debounce(20)={b()}'],
    ] as const;

    for (const [source, code, token] of errors) {
      const start = source.indexOf(token);
      expect(() => normalize(source)).toThrow(
        expect.objectContaining({
          code,
          range: [start, start + token.length],
        }),
      );
    }
  });
});

describe('@event handler bodies', () => {
  const lowered = (source: string) => normalize(source).code.replaceAll('_$aw_ev_', '').replace(/\s*\nimport .*$/s, '');

  it('takes statements with runtime modifiers as it does without', () => {
    expect(lowered('<button @click.debounce(30)={a = 1; b = 2} />')).toContain('() => { a = 1; b = 2; }, [debounce(30)]');
    expect(lowered('<button @click.once={if (a) b()} />')).toContain('() => { if (a) b(); }, [once()]');
    expect(lowered('<button @click.once={const x = $event.type; b(x)} />')).toContain('($event) => { const x = $event.type; b(x); }, [once()]');
    expect(lowered('<Card @select.once={a = 1; b = 2} />')).toContain('() => { a = 1; b = 2; }, [once()]');
    // One expression still hands its value on, which `.flag(...)` waits for.
    expect(lowered('<button @click.once={{ a: 1 }} />')).toContain('() => ({ a: 1 }), [once()]');
  });

  it('is async when any of its statements awaits', () => {
    expect(lowered('<button @click={await a(); b()} />')).toBe('<button onClick={async () => { await a(); b(); }} />');
    expect(lowered('<button @click.once={await a(); b()} />')).toContain('async () => { await a(); b(); }, [once()]');
    expect(lowered('<button @click={for await (const x of xs()) b(x)} />')).toBe('<button onClick={async () => { for await (const x of xs()) b(x); }} />');
    expect(lowered('<button @click={run(async () => { await a(); }); b()} />')).toBe('<button onClick={() => { run(async () => { await a(); }); b(); }} />');
  });

  it('explains that a modifier cannot await', () => {
    expect(() => normalize('<button @click.if(await allowed())={save()} />')).toThrow('`.if(…)` cannot `await`');
    expect(() => normalize('<button @click.flag(await name())={save()} />')).toThrow('`.flag(…)` cannot `await`');
  });

  it('keeps a trailing comment out of the code that follows it', () => {
    const cases = [
      '<button @click={b() // note\n} />',
      '<button @click.once={b() // note\n} />',
      '<button @click.if(a // note\n)={b()} />',
      '<button @click.debounce(w // note\n)={b()} />',
      '<input bind={q // note\n} />',
      '<input bind=q onInput={b // note\n} />',
      '<button ref={el // note\n} @click.once={b()} />',
    ];
    for (const markup of cases) {
      expect(() => compile(`export function App() { let a, b, q, w, el; return <p>${markup}</p>; }`)).not.toThrow();
    }
  });
});

describe('@event in list rows', () => {
  const items = `
    let items = [{ id: 1, v: 'a1', on: true, ms: 5 }, { id: 2, v: 'b1', on: true, ms: 5 }];
    let picked: string[] = [];
    const next = () => { items = items.map((item) => ({ ...item, v: item.v[0] + (Number(item.v.slice(1)) + 1), on: item.id === 1 })); };
  `;

  for (const optimize of [true, false]) {
    it(`gives a mounted listener its row's newest item (optimize=${optimize})`, async () => {
      const { container } = start(`
        function Pick({ name, onPick }: { name: string; onPick: (name: string) => void }) {
          return <button class="part" onClick={() => onPick(name)}>name</button>;
        }
        export function App() {
          ${items}
          return (
            <main>
              <button id="next" @click=next>"next"</button>
              <ul>for (const item of items) {
                <li key={item.id}>
                  <button class="debounced" @click.debounce(item.ms)={picked.push('debounced ' + item.v)}>"x"</button>
                  <button class="captured" @click.capture={picked.push('captured ' + item.v)}>"x"</button>
                  <button class="guarded" @click.prevent.if(item.on).stop.once={picked.push('guarded ' + item.v)}>"x"</button>
                  <button class="emitted" @click.emit("chosen", item.v).flag(item.v)={picked.push($event.currentTarget.className)}>"x"</button>
                  <Pick name={item.v} @pick.debounce(5).if(item.on)={(name) => picked.push('part ' + name + ' ' + item.v)} />
                </li>
              }</ul>
              <p id="picked">"{picked.join('|')}"</p>
            </main>
          );
        }
      `, optimize);
      const click = (selector: string, row: number) => (container.querySelectorAll(selector)[row] as HTMLElement).click();
      const chosen: unknown[] = [];
      container.addEventListener('chosen', (event) => { chosen.push((event as CustomEvent).detail); });
      const row = container.querySelector('li');

      click('#next', 0);
      expect(container.querySelector('li')).toBe(row!);
      for (const selector of ['.captured', '.guarded', '.emitted', '.debounced', '.part']) {
        click(selector, 0);
        click(selector, 1);
        await wait(12);
      }

      // The second row's item is off by then, so its two guards stop it.
      expect(container.querySelector('#picked')!.textContent).toBe(
        'captured a2|captured b2|guarded a2|emitted a2|emitted b2|debounced a2|debounced b2|part a2 a2',
      );
      expect(chosen).toEqual(['a2', 'b2']);
    });

    it(`makes the author's own modifier again only when its arguments change (optimize=${optimize})`, () => {
      const { container, exports } = start(`
        export const log: string[] = [];
        const ask = (question: string) => (next, context) => {
          let asked = 0;
          context.onCleanup(() => log.push('left ' + question));
          return (event) => { log.push(question + ' ' + ++asked); return next(event); };
        };
        export function App() {
          ${items}
          return (
            <main>
              <button id="next" @click=next>"next"</button>
              <ul>for (const item of items) {
                <li key={item.id}>
                  <button class="delete" @click.ask('Delete ' + item.v + '?')={picked.push(item.v)}>"x"</button>
                  <button class="same" @click.ask('Sure ' + item.id + '?')={picked.push(item.v)}>"x"</button>
                </li>
              }</ul>
              <p id="picked">"{picked.join('|')}"</p>
            </main>
          );
        }
      `, optimize);
      const click = (selector: string) => (container.querySelector(selector) as HTMLElement).click();
      const log = exports.log as string[];

      click('.delete');
      click('.same');
      click('#next');
      expect(log.splice(0)).toEqual(['Delete a1? 1', 'Sure 1? 1', 'left Delete a1?', 'left Delete b1?']);
      click('.delete');
      click('.same');
      expect(log.splice(0)).toEqual(['Delete a2? 1', 'Sure 1? 2']);
      expect(container.querySelector('#picked')!.textContent).toBe('a1|a1|a2|a2');
      applications.pop()!.unmount();
      expect(log.sort()).toEqual(['left Delete a2?', 'left Delete b2?', 'left Sure 1?', 'left Sure 2?']);
    });

    it(`keeps a running timer and a used-up once while the row changes (optimize=${optimize})`, async () => {
      const { container } = start(`
        export function App() {
          ${items}
          return (
            <main>
              <button id="next" @click=next>"next"</button>
              <ul>for (const item of items) {
                <li key={item.id}>
                  <button class="once" @click.once={picked.push('once ' + item.v)}>"x"</button>
                  <button class="debounced" @click.debounce(20)={picked.push('debounced ' + item.v)}>"x"</button>
                </li>
              }</ul>
              <p id="picked">"{picked.join('|')}"</p>
            </main>
          );
        }
      `, optimize);
      const click = (selector: string) => (container.querySelector(selector) as HTMLElement).click();

      click('.once');
      click('.debounced');
      click('#next');
      click('.once');
      await wait(40);
      expect(container.querySelector('#picked')!.textContent).toBe('once a1|debounced a2');
    });
  }
});

describe('@event execution through @auwla/compiler', () => {
  for (const optimize of [true, false]) {
    it(`runs inline expressions, references, receiver preservation, $event, and modifier order (optimize=${optimize})`, () => {
      const source = `
        export const logEntries: string[] = [];
        const obj = {
          prefix: 'ok:',
          save(ev: Event) { logEntries.push(this.prefix + ev.type); },
        };
        function makeHandler() {
          logEntries.push('factory-called');
          return () => { logEntries.push('returned-fn-must-not-run'); };
        }

        export function App() {
          let count = 0;
          let text = '';
          let enabled = false;
          const e = 'outer-e';

          return (
            <section>
              <button id="inc" @click={count++}>"Count: {count}"</button>
              <button id="obj" @click={obj.save}>"Obj"</button>
              <button id="factory" @click={makeHandler()}>"Factory"</button>
              <button id="no-shadow" @click={logEntries.push(e)}>"NoShadow"</button>
              <button id="guarded" @click.if(enabled)={count += 10}>"Guarded"</button>
              <button id="enable" @click={enabled = true}>"Enable"</button>
              <input id="field" @input={text = $event.currentTarget.value} />
              <span id="out">text</span>
            </section>
          );
        }
      `;

      const { container, exports } = start(source, optimize);
      const logEntries = exports.logEntries as string[];

      expect(container.querySelector('#inc')!.textContent).toBe('Count: 0');
      (container.querySelector('#inc') as HTMLElement).click();
      expect(container.querySelector('#inc')!.textContent).toBe('Count: 1');

      // Receiver preserved on `obj.save`
      (container.querySelector('#obj') as HTMLElement).click();
      expect(logEntries).toContain('ok:click');

      // Factory return value is NOT implicitly invoked (dx.md §4.1)
      (container.querySelector('#factory') as HTMLElement).click();
      expect(logEntries).toContain('factory-called');
      expect(logEntries).not.toContain('returned-fn-must-not-run');

      // Outer `e` is not shadowed
      (container.querySelector('#no-shadow') as HTMLElement).click();
      expect(logEntries).toContain('outer-e');

      // `.if(enabled)` evaluates freshly at click time
      (container.querySelector('#guarded') as HTMLElement).click();
      expect(container.querySelector('#inc')!.textContent).toBe('Count: 1');
      (container.querySelector('#enable') as HTMLElement).click();
      (container.querySelector('#guarded') as HTMLElement).click();
      expect(container.querySelector('#inc')!.textContent).toBe('Count: 11');

      // `$event` reads typed event target
      const field = container.querySelector('#field') as HTMLInputElement;
      field.value = 'hello';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      expect(container.querySelector('#out')!.textContent).toBe('hello');
    });

    it(`preserves left-to-right modifier order for .self.prevent vs .prevent.self and keyboard/mouse guards (optimize=${optimize})`, () => {
      const source = `
        export const hits: string[] = [];
        export function App() {
          return (
            <div>
              <div id="self-first" @click.self.prevent={hits.push('self-first')}>
                <span id="c1">"c1"</span>
              </div>
              <div id="prevent-first" @click.prevent.self={hits.push('prevent-first')}>
                <span id="c2">"c2"</span>
              </div>
              <input id="keys"
                @keydown.enter={hits.push('enter')}
                @keydown.ctrl.shift.exact={hits.push('ctrl-shift-exact')}
                @keydown.left={hits.push('arrow-left')}
              />
              <button id="multi" @click.shift={hits.push('shift')} @click.ctrl={hits.push('ctrl')}>"Multi"</button>
            </div>
          );
        }
      `;

      const { container, exports } = start(source, optimize);
      const hits = exports.hits as string[];

      const ev1 = new MouseEvent('click', { bubbles: true, cancelable: true });
      container.querySelector('#c1')!.dispatchEvent(ev1);
      expect(ev1.defaultPrevented).toBe(false);

      const ev2 = new MouseEvent('click', { bubbles: true, cancelable: true });
      container.querySelector('#c2')!.dispatchEvent(ev2);
      expect(ev2.defaultPrevented).toBe(true);
      expect(hits).toEqual([]);

      const keys = container.querySelector('#keys')!;
      keys.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      keys.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      keys.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      keys.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', ctrlKey: true, shiftKey: true, altKey: true, bubbles: true }));
      keys.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', ctrlKey: true, shiftKey: true, bubbles: true }));
      expect(hits).toEqual(['enter', 'arrow-left', 'ctrl-shift-exact']);

      // Multiple `@click` on one element both fire in registration order!
      const multi = container.querySelector('#multi')!;
      multi.dispatchEvent(new MouseEvent('click', { shiftKey: true, ctrlKey: true, bubbles: true }));
      expect(hits).toEqual(['enter', 'arrow-left', 'ctrl-shift-exact', 'shift', 'ctrl']);
    });

    it(`runs debounced writes reactively, preserves keyed row timers, and cleans up on branch/row removal (optimize=${optimize})`, async () => {
      const source = `
        export let savedRef: HTMLInputElement | undefined;
        export function App() {
          let show = true;
          let waitMs = 25;
          let query = '';
          let runs = 0;
          let items = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];

          return (
            <main>
              <button id="toggle" @click={show = !show}>"Toggle"</button>
              <button id="reverse" @click={items = [...items].reverse()}>"Reverse"</button>
              <button id="drop-last" @click={items = items.slice(0, 1)}>"Drop"</button>
              if (show) {
                <input id="search" ref={savedRef} @input.debounce(waitMs)={(ev) => { query = (ev.target as HTMLInputElement).value; runs++; }} />
              }
              <p id="status">"{query}:{runs}"</p>
              <ul>
                for (const item of items) {
                  <li key={item.id}>
                    <button class="row-btn" @click.debounce(30)={runs += item.id}>item.name</button>
                  </li>
                }
              </ul>
            </main>
          );
        }
      `;

      const { container, exports } = start(source, optimize);
      const input = container.querySelector('#search') as HTMLInputElement;
      expect(exports.savedRef).toBe(input);

      input.value = 'a';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.value = 'ab';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      expect(container.querySelector('#status')!.textContent).toBe(':0');

      await wait(45);
      expect(container.querySelector('#status')!.textContent).toBe('ab:1');

      // Hiding the `if` branch cancels any pending debounce timer and clears `savedRef`!
      input.value = 'cancelled';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      (container.querySelector('#toggle') as HTMLElement).click();
      expect(exports.savedRef).toBeUndefined();
      await wait(45);
      expect(container.querySelector('#status')!.textContent).toBe('ab:1');

      // Moving a keyed `for` row preserves its pending debounce timer!
      const buttons = () => [...container.querySelectorAll('.row-btn')] as HTMLButtonElement[];
      buttons()[0]!.click(); // item id 1 (+1 after 30ms)
      (container.querySelector('#reverse') as HTMLElement).click();
      await wait(50);
      expect(container.querySelector('#status')!.textContent).toBe('ab:2');

      // Removing a keyed `for` row cancels its pending debounce timer!
      buttons()[1]!.click(); // item id 1 is now at index 1 after reverse
      (container.querySelector('#drop-last') as HTMLElement).click();
      await wait(50);
      expect(container.querySelector('#status')!.textContent).toBe('ab:2');
    });

    it(`handles .outside modal open/close without self-closing on the opening click (optimize=${optimize})`, () => {
      const source = `
        export function App() {
          let open = false;
          return (
            <div>
              <button id="open" @click={open = true}>"Open"</button>
              <button id="other">"Other"</button>
              if (open) {
                <div id="menu" @click.outside={open = false}>
                  <button id="inside">"Inside"</button>
                </div>
              }
            </div>
          );
        }
      `;

      const { container } = start(source, optimize);
      expect(container.querySelector('#menu')).toBeNull();

      // Opening click must NOT trigger `.outside` on the freshly mounted menu!
      (container.querySelector('#open') as HTMLElement).click();
      expect(container.querySelector('#menu')).not.toBeNull();

      // Clicking inside keeps it open.
      (container.querySelector('#inside') as HTMLElement).click();
      expect(container.querySelector('#menu')).not.toBeNull();

      // Clicking outside closes it.
      (container.querySelector('#other') as HTMLElement).click();
      expect(container.querySelector('#menu')).toBeNull();
    });

    it(`supports DX-53 lexical scope shadowing and custom user modifiers in scope (optimize=${optimize})`, () => {
      const source = `
        import type { EventModifier } from '@auwla/events';
        export const trace: string[] = [];

        const auth: EventModifier = (next) => (e) => {
          trace.push('auth');
          return next(e);
        };

        function tag(label: string): EventModifier {
          return (next) => (e) => {
            trace.push('tag:' + label);
            return next(e);
          };
        }

        function LocalShadow() {
          // Shadows built-in \`log\` ONLY inside this component!
          function log(label: string): EventModifier {
            return (next) => (e) => {
              trace.push('custom-log:' + label);
              return next(e);
            };
          }
          return <button id="shadowed" @click.log("local")={trace.push('run-a')}>"A"</button>;
        }

        function BuiltinUser() {
          return <button id="builtin" @click.auth.tag("go").log("builtin-msg")={trace.push('run-b')}>"B"</button>;
        }

        export function App() {
          return <div><LocalShadow /><BuiltinUser /></div>;
        }
      `;

      const logged: unknown[][] = [];
      const originalLog = console.log;
      console.log = (...args: unknown[]) => { logged.push(args); };
      try {
        const { container, exports } = start(source, optimize);
        const trace = exports.trace as string[];

        (container.querySelector('#shadowed') as HTMLElement).click();
        expect(trace).toEqual(['custom-log:local', 'run-a']);
        expect(logged).toEqual([]);

        (container.querySelector('#builtin') as HTMLElement).click();
        expect(trace).toEqual(['custom-log:local', 'run-a', 'auth', 'tag:go', 'run-b']);
        expect(logged).toEqual([['builtin-msg']]);
      } finally {
        console.log = originalLog;
      }
    });

    it(`supports @event with runtime modifiers on component tags, preserves timers across sibling prop updates, and cleans up on child unmount (optimize=${optimize})`, async () => {
      const source = `
        // Even with a local binding named \`$cleanup\`, component \`@event\` teardown still works.
        const $cleanup = () => { throw new Error('local $cleanup must not be called'); };

        function Picker(props: { label: string; onSelect?: (value: string) => unknown }) {
          return <button id="pick" onClick={() => props.onSelect?.(props.label)}>props.label</button>;
        }

        export function App() {
          let show = true;
          let label = 'v1';
          let hits: string[] = [];
          void $cleanup;
          return (
            <div>
              <button id="hide" @click={show = false}>"Hide"</button>
              <button id="rename" @click={label = 'v2'}>"Rename"</button>
              if (show) {
                <Picker label={label} @select.debounce(35)={hits = [...hits, $event]} />
              }
              <p id="hits">hits.join(',')</p>
            </div>
          );
        }
      `;

      const { container, application } = start(source, optimize);

      // 1. Sibling reactive prop update mid-debounce keeps the same debounce timer
      //    so 'v1' is debounced away and only 'v2' fires.
      (container.querySelector('#pick') as HTMLElement).click();
      await wait(10);
      (container.querySelector('#rename') as HTMLElement).click();
      expect(container.querySelector('#pick')!.textContent).toBe('v2');
      (container.querySelector('#pick') as HTMLElement).click();
      expect(container.querySelector('#hits')!.textContent).toBe('');

      await wait(55);
      expect(container.querySelector('#hits')!.textContent).toBe('v2');

      // 2. Hiding the `if` branch unmounts `<Picker>` while `App` stays mounted:
      //    any pending debounce timer on `<Picker>` MUST be cancelled immediately.
      (container.querySelector('#pick') as HTMLElement).click();
      (container.querySelector('#hide') as HTMLElement).click();
      expect(container.querySelector('#pick')).toBeNull();
      await wait(55);
      expect(container.querySelector('#hits')!.textContent).toBe('v2');

      application.unmount();
    });

    it(`handles .mod.meta.exact, .mod.ctrl.exact, mixed onClick+@click, and switch-case shadowing (optimize=${optimize})`, () => {
      const source = `
        export const events: string[] = [];
        function renderSwitch(mode: number) {
          switch (mode) {
            case 1: {
              const log = () => (next: (e: Event) => unknown) => (e: Event) => {
                events.push('switch-shadow');
                return next(e);
              };
              return <button id="sw" @click.log()={events.push('sw-click')}>"Switch"</button>;
            }
            default:
              return <span />;
          }
        }
        function renderDirectCase(mode: number) {
          switch (mode) {
            case 1:
              const log = () => (next: (e: Event) => unknown) => (e: Event) => {
                events.push('case-shadow');
                return next(e);
              };
              return <button id="direct-sw" @click.log()={events.push('direct-click')}>"Case"</button>;
            default:
              return <span />;
          }
        }
        export function App() {
          return (
            <div>
              <button id="mixed" onClick={() => events.push('onClick')} @click={events.push('@click')}>"Mix"</button>
              <input id="mod-meta" @keydown.mod.meta.exact={events.push('mod-meta')} />
              <input id="mod-ctrl" @keydown.mod.ctrl.exact={events.push('mod-ctrl')} />
              renderSwitch(1)
              renderDirectCase(1)
            </div>
          );
        }
      `;

      const originalNavigator = globalThis.navigator;
      try {
        // Test on Windows/Linux (isMac() === false):
        // - .mod.meta.exact allows ctrl+meta (disallows shift/alt)
        // - .mod.ctrl.exact allows ctrl only (disallows meta/shift/alt)
        Object.defineProperty(globalThis, 'navigator', {
          configurable: true,
          value: { platform: 'Win32', userAgent: 'Windows' },
        });
        const { container, exports } = start(source, optimize);
        const events = exports.events as string[];

        // Mixed onClick + @click both run on intrinsic elements
        (container.querySelector('#mixed') as HTMLElement).click();
        expect(events).toEqual(['onClick', '@click']);

        const modMeta = container.querySelector('#mod-meta')!;
        modMeta.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, metaKey: true, bubbles: true }));
        expect(events).toContain('mod-meta');

        const modCtrl = container.querySelector('#mod-ctrl')!;
        modCtrl.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, metaKey: true, bubbles: true }));
        expect(events).not.toContain('mod-ctrl');
        modCtrl.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, metaKey: false, bubbles: true }));
        expect(events).toContain('mod-ctrl');

        // Test on macOS (isMac() === true):
        // - .mod.meta.exact allows meta only (disallows ctrl)
        // - .mod.ctrl.exact allows meta+ctrl
        events.length = 0;
        Object.defineProperty(globalThis, 'navigator', {
          configurable: true,
          value: { platform: 'MacIntel', userAgent: 'Macintosh' },
        });
        modMeta.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, metaKey: true, bubbles: true }));
        expect(events).not.toContain('mod-meta');
        modMeta.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: false, metaKey: true, bubbles: true }));
        expect(events).toContain('mod-meta');

        modCtrl.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, metaKey: true, bubbles: true }));
        expect(events).toContain('mod-ctrl');

        // Switch-case lexical shadowing (both braced and direct case declarations)
        events.length = 0;
        (container.querySelector('#sw') as HTMLElement).click();
        (container.querySelector('#direct-sw') as HTMLElement).click();
        expect(events).toEqual(['switch-shadow', 'sw-click', 'case-shadow', 'direct-click']);
      } finally {
        Object.defineProperty(globalThis, 'navigator', {
          configurable: true,
          value: originalNavigator,
        });
      }
    });

    it(`compiles .capture, .once, .cooldown, .sel, .closest, .key, and scoped <style> together (optimize=${optimize})`, async () => {
      const source = `
        <style>
          .card { padding: 8px; }
        </style>
        export const order: string[] = [];
        export function App() {
          let locked = 0;
          return (
            <section class="card" @click.capture={order.push('capture')}>
              <ul @click.closest("li")={order.push('closest-li')} @click.sel("span.hit")={order.push('sel-span')}>
                <li><span class="hit" id="target">"Target"</span></li>
              </ul>
              <input id="once-input" @keydown.enter.once={order.push('enter-once')} @keydown.key("k")={order.push('key-k')} />
              <button id="cool" @click.cooldown(40)={locked++}>"Locked: {locked}"</button>
            </section>
          );
        }
      `;

      const { container, exports } = start(source, optimize, { './App.auwla.css': {} });
      const order = exports.order as string[];

      (container.querySelector('#target') as HTMLElement).click();
      expect(order).toEqual(['capture', 'closest-li', 'sel-span']);

      const input = container.querySelector('#once-input')!;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
      expect(order).toEqual(['capture', 'closest-li', 'sel-span', 'enter-once', 'key-k']);

      const cool = container.querySelector('#cool') as HTMLButtonElement;
      cool.click();
      cool.click();
      expect(cool.textContent).toBe('Locked: 1');
      await wait(55);
      cool.click();
      expect(cool.textContent).toBe('Locked: 2');
    });

    it(`emits custom events with .emit and toggles classes with .flag (optimize=${optimize})`, async () => {
      const source = `
        export const picked: number[] = [];
        export function App() {
          let id = 7;
          let finish: (() => void) | null = null;
          function save() {
            return new Promise<void>((resolve) => { finish = resolve; });
          }
          return (
            <div @picked={picked.push(($event as CustomEvent).detail)}>
              <button id="go" @click.emit("picked", id).flag("busy")={save()}>"Save"</button>
              <button id="done" @click={finish?.()}>"Done"</button>
            </div>
          );
        }
      `;

      const { container, exports } = start(source, optimize);
      const go = container.querySelector('#go') as HTMLButtonElement;
      const done = container.querySelector('#done') as HTMLButtonElement;

      go.click();
      expect(exports.picked).toEqual([7]);
      expect(go.classList.contains('busy')).toBe(true);

      done.click();
      await Promise.resolve();
      await Promise.resolve();
      expect(go.classList.contains('busy')).toBe(false);
    });
  }

  it('does not attach listeners or start timers during SSR', async () => {
    const serverRuntime = await import('../../runtime/src/server');
    const { renderToString } = await import('../../server/src/render');
    const source = `
      export function App() {
        let count = 0;
        return (
          <div @click.outside={count++}>
            <button @click.debounce(10)={count++}>"Count: {count}"</button>
          </div>
        );
      }
    `;

    const output = compile(source, { routedEnvironment: 'server', optimize: true });
    const module = toModuleFunction(output);
    const exports: Record<string, unknown> = {};
    const available: Record<string, unknown> = {
      '@auwla/runtime': serverRuntime,
      '@auwla/events': eventsRuntime,
    };
    const imports = module.specifiers.map((specifier) => available[specifier]);
    new Function('_imports', '_exports', '_exportStar', ...module.globals, module.body)(
      imports, exports, () => {}, ...module.globals.map((name) => (globalThis as Record<string, unknown>)[name]),
    );

    const html = renderToString(exports.App as Parameters<typeof renderToString>[0]);
    expect(html).toContain('Count: 0');
  });

  it('highlights @event and modifiers in the shared TextMate grammar', async () => {
    const require = createRequire(import.meta.url);
    const wasm = readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm'));
    await loadWASM(wasm.buffer);

    const tsxPath = new URL('../editor-assets/vendor/TypeScriptReact.tmLanguage', import.meta.url);
    const tsx = parseRawGrammar(readFileSync(tsxPath, 'utf8'), 'TypeScriptReact.tmLanguage') as IRawGrammar;
    const grammar = createAuwlaGrammar(tsx);

    const registry = new Registry({
      onigLib: Promise.resolve({
        createOnigScanner: (patterns: string[]) => new OnigScanner(patterns),
        createOnigString: (value: string) => new OnigString(value),
      }),
      loadGrammar: async (scopeName) => (scopeName === grammar.scopeName ? grammar : null),
    });

    const loaded = (await registry.loadGrammar(grammar.scopeName))!;
    const line = '<button @click.prevent.debounce(300)={count++}>"Go"</button>';
    const tokens = loaded.tokenizeLine(line, null).tokens;
    const scopeOf = (text: string) => {
      const offset = line.indexOf(text);
      return tokens.find((token) => token.startIndex <= offset && offset < token.endIndex)?.scopes ?? [];
    };

    expect(scopeOf('@')).toContain('punctuation.definition.event.auwla');
    expect(scopeOf('click')).toContain('entity.other.attribute-name.event.auwla');
    expect(scopeOf('prevent')).toContain('support.type.modifier.auwla');
    expect(scopeOf('debounce')).toContain('entity.name.function.modifier.auwla');
  });
});

describe('a change given to onClick', () => {
  const page = (button: string) => `export function App() {
  let open = false;
  return <main>${button}<p>open</p></main>;
}`;

  it('is refused at its place, with the @event that takes it', () => {
    expect(() => compile(page('<button onClick={open = !open}>"Menu"</button>'))).toThrow('(./App.auwla:3:33)');
    expect(() => compile(page('<button onClick={open = !open}>"Menu"</button>')))
      .toThrow('Fix: Write it as `@click={open = !open}`, or put it in a function.');
    expect(() => compile(page('<button onClick=(open = !open)>"Menu"</button>'))).toThrow('[AW-C004]');
  });

  it('is what @click takes', () => {
    expect(() => compile(page('<button @click={open = !open}>"Menu"</button>'))).not.toThrow();
    expect(() => compile(page('<button onClick={() => { open = !open; }}>"Menu"</button>'))).not.toThrow();
  });
});
