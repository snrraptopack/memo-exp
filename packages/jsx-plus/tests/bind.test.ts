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
function start(source: string, optimize: boolean) {
  const output = compile(source, { optimize });
  const module = toModuleFunction(output);
  const exports: Record<string, unknown> = {};
  const available: Record<string, unknown> = {
    '@auwla/runtime': runtime,
    '@auwla/events': eventsRuntime,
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
  container.id = `jsx-plus-bind-${sequence++}`;
  document.body.append(container);
  const application = runtime.mount(container.id, exports.App as Parameters<typeof runtime.mount>[1]);
  applications.push(application);
  return { container, exports, application, output };
}

describe('bind normalization, mappings, and diagnostics', () => {
  it('lowers HTML form bindings inline with zero @auwla/events imports and exact authored mappings', () => {
    const cases: readonly [string, RegExp][] = [
      ['<input bind=draft />', /value=\{draft\} onInput=\{\(_\$b\) => \{ draft = _\$b\.currentTarget\.value; \}\}/],
      ['<textarea bind={bio} />', /value=\{bio\} onInput=\{\(_\$b\) => \{ bio = _\$b\.currentTarget\.value; \}\}/],
      ['<input type="checkbox" bind=(todo.done) />', /checked=\{todo\.done\} onChange=\{\(_\$b\) => \{ todo\.done = _\$b\.currentTarget\.checked; \}\}/],
      ['<input type="radio" value="pro" bind=plan />', /checked=\{plan === "pro"\} onChange=\{\(_\$b\) => \{ if \(_\$b\.currentTarget\.checked\) \{ plan = "pro"; \} \}\}/],
      ['<input type="number" bind=age />', /Number\.isNaN\(_\$v\) \? "" : _\$v\)\(age\)\} onInput=\{\(_\$b\) => \{ age = _\$b\.currentTarget\.valueAsNumber; \}\}/],
      ['<input type="range" bind=vol />', /value=\{vol\} onInput=\{\(_\$b\) => \{ vol = _\$b\.currentTarget\.valueAsNumber; \}\}/],
      ['<select bind=country><option value="gh">"GH"</option></select>', /value=\{country\} onChange=\{\(_\$b\) => \{ country = _\$b\.currentTarget\.value; \}\}/],
      ['<select multiple bind=tags><option value="a">"A"</option></select>', /value=\{tags\} onChange=\{\(_\$b\) => \{ tags = Array\.from\(_\$b\.currentTarget\.options\)\.filter\(\(_\$o\) => _\$o\.selected\)\.map\(\(_\$o\) => _\$o\.value\); \}\}/],
    ];

    for (const [source, expected] of cases) {
      const normalized = normalize(source);
      expect(normalized.code).toMatch(expected);
      expect(normalized.code).not.toContain('@auwla/events');
    }

    // Verify exact UTF-16/CRLF authored span mapping on the bound target.
    const crlf = '// 😀\r\nexport function App() {\r\n  let draft = "";\r\n  return <input bind=draft />;\r\n}';
    const normalized = normalize(crlf);
    const authoredPos = crlf.indexOf('bind=draft') + 'bind='.length;
    const generatedWrite = normalized.code.indexOf('draft = _$b');
    expect(authoredOffset(normalized.mappings, generatedWrite)).toBe(authoredPos);
  });

  it('merges bind before inline @input and prepends bind in ref before runtime @input regardless of attribute order', () => {
    const inlineBefore = normalize('<input bind=query @input={log(query)} />');
    expect(inlineBefore.code).not.toContain('@auwla/events');
    expect(inlineBefore.code).toContain('onInput={(_$e) => { query = _$e.currentTarget.value; log(query); }}');

    const inlineAfter = normalize('<input @input={log(query)} bind=query />');
    expect(inlineAfter.code).not.toContain('@auwla/events');
    expect(inlineAfter.code).toContain('onInput={(_$e) => { query = _$e.currentTarget.value; log(query); }}');

    const runtimeAfter = normalize('<input @input.debounce(300)={search(query)} bind=query />');
    expect(runtimeAfter.code).toContain('ref={[_$aw_ev_on<"input", "input">("input", (_$b) => { query = _$b.currentTarget.value; }), _$aw_ev_on<"input", "input">("input", () => (search(query)), [_$aw_ev_debounce(300)])]}');
  });

  it('reports actionable diagnostics JPX1020 through JPX1022 at exact authored spans', () => {
    const errors = [
      ['<input bind />', 'JPX1020', 'bind'],
      ['<input bind= />', 'JPX1020', 'bind='],
      ['<input bind={} />', 'JPX1020', '{}'],
      ['<input bind="name" />', 'JPX1020', '"name"'],
      ['<input bind={count + 1} />', 'JPX1020', 'count + 1'],
      ['<input bind={fn()} />', 'JPX1020', 'fn()'],
      ['<input bind={a?.b} />', 'JPX1020', 'a?.b'],
      ['<input bind=a bind=b />', 'JPX1020', 'bind=b'],
      ['<div bind=name />', 'JPX1021', 'bind=name'],
      ['<button bind=filter value="active">"Active"</button>', 'JPX1021', 'bind=filter'],
      ['<Card bind=open />', 'JPX1021', 'bind=open'],
      ['<input type="file" bind=files />', 'JPX1021', 'bind=files'],
      ['<input type="radio" bind=plan />', 'JPX1022', 'bind=plan'],
      ['<input value={a} bind=b />', 'JPX1022', 'value={a}'],
      ['<input type="checkbox" checked={a} bind=b />', 'JPX1022', 'checked={a}'],
      ['<input type="radio" value="a" checked={x} bind=b />', 'JPX1022', 'checked={x}'],
      ['<select value={a} bind=b></select>', 'JPX1022', 'value={a}'],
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

describe('bind and what the user is doing', () => {
  for (const optimize of [true, false]) {
    it(`leaves a number box as typed while it means the state's number (optimize=${optimize})`, () => {
      const { container } = start(`
        export function App() {
          let age = 5;
          return <main><input type={'number'} bind=age /><p>"{age}"</p><button @click={age = 1}>"one"</button></main>;
        }
      `, optimize);
      const box = container.querySelector('input')!;
      const shown = () => container.querySelector('p')!.textContent;
      const type = (text: string) => {
        box.value = text;
        box.dispatchEvent(new Event('input', { bubbles: true }));
      };

      // On the way from 1.05 to 1.07 the box holds 1.0, which is the number 1.
      type('1.05');
      type('1.0');
      expect([box.value, shown()]).toEqual(['1.0', '1']);
      type('1e3');
      expect([box.value, shown()]).toEqual(['1e3', '1000']);
      type('-0');
      expect(box.value).toBe('-0');

      container.querySelector('button')!.click();
      expect([box.value, shown()]).toEqual(['1', '1']);
      type('');
      expect([box.value, shown()]).toEqual(['', 'NaN']);
    });

    it(`keeps a select's choice through updates that change neither its value nor its options (optimize=${optimize})`, () => {
      const { container } = start(`
        export function App() {
          let options = ['a', 'b', 'c'];
          let initial = 'b';
          let several = ['a'];
          let count = 0;
          return (
            <main>
              <select id="one" value={initial}>for (const option of options) { <option key={option} value={option}>option</option> }</select>
              <select id="many" multiple value={several}>for (const option of options) { <option key={option} value={option}>option</option> }</select>
              <select id="spread" {...{ title: 'x' }} value={initial}>for (const option of options) { <option key={option} value={option}>option</option> }</select>
              <button id="count" @click={count++}>"{count}"</button>
              <button id="options" @click={options = ['x', ...options]}>"options"</button>
              <button id="value" @click={initial = 'a'; several = ['b', 'c']}>"value"</button>
            </main>
          );
        }
      `, optimize);
      const one = container.querySelector('#one') as HTMLSelectElement;
      const many = container.querySelector('#many') as HTMLSelectElement;
      const spread = container.querySelector('#spread') as HTMLSelectElement;
      const click = (id: string) => (container.querySelector(id) as HTMLElement).click();
      const chosen = () => [one.value, [...many.options].filter((option) => option.selected).map((option) => option.value).join(), spread.value];
      const choose = () => {
        one.value = 'c';
        spread.value = 'c';
        [...many.options].forEach((option) => { option.selected = option.value === 'c'; });
      };

      expect(chosen()).toEqual(['b', 'a', 'b']);
      choose();
      click('#count');
      expect(chosen()).toEqual(['c', 'c', 'c']);
      // New options need the value selected again.
      click('#options');
      expect(chosen()).toEqual(['b', 'a', 'b']);
      choose();
      click('#value');
      expect(chosen()).toEqual(['a', 'b,c', 'a']);
    });
  }

  it('writes a range after its limits, which would cut the value off', () => {
    const output = compile('export function App() { let v = 150; let top = 200; return <input type="range" bind=v max={top} />; }');
    const limit = output.indexOf('"max"');
    const value = output.search(/\["value"\] = /);
    expect(limit).toBeGreaterThan(-1);
    expect(value).toBeGreaterThan(limit);
  });
});

describe('bind execution through @auwla/compiler', () => {
  for (const optimize of [true, false]) {
    it(`binds text input, textarea, checkbox, radio, number, range, and dynamic type (optimize=${optimize})`, () => {
      const source = `
        export function App() {
          let name = 'Ada';
          let bio = 'Hello';
          let done = false;
          let plan = 'free';
          let age = 25;
          let vol = 40;
          let dynType = 'email';
          let email = 'a@b.com';

          return (
            <form>
              <input id="name" bind=name />
              <textarea id="bio" bind=bio />
              <input id="done" type="checkbox" bind=done />
              <input id="r-free" type="radio" name="plan" value="free" bind=plan />
              <input id="r-pro" type="radio" name="plan" value="pro" bind=plan />
              <input id="age" type="number" bind=age />
              <input id="vol" type="range" bind=vol />
              <input id="email" type={dynType} bind=email />
              <button id="reset" type="button" @click={name = 'Grace'; bio = 'Updated'; done = true; plan = 'pro'; age = 30; vol = 80; email = 'g@h.com'}>"Reset"</button>
              <p id="out">"{name}|{bio}|{done}|{plan}|{Number.isNaN(age) ? 'EMPTY' : age}|{vol}|{email}"</p>
            </form>
          );
        }
      `;

      const { container } = start(source, optimize);
      const nameEl = container.querySelector('#name') as HTMLInputElement;
      const bioEl = container.querySelector('#bio') as HTMLTextAreaElement;
      const doneEl = container.querySelector('#done') as HTMLInputElement;
      const rFree = container.querySelector('#r-free') as HTMLInputElement;
      const rPro = container.querySelector('#r-pro') as HTMLInputElement;
      const ageEl = container.querySelector('#age') as HTMLInputElement;
      const volEl = container.querySelector('#vol') as HTMLInputElement;
      const emailEl = container.querySelector('#email') as HTMLInputElement;
      const out = container.querySelector('#out')!;

      // Initial state reflected into DOM
      expect(nameEl.value).toBe('Ada');
      expect(bioEl.value).toBe('Hello');
      expect(doneEl.checked).toBe(false);
      expect(rFree.checked).toBe(true);
      expect(rPro.checked).toBe(false);
      expect(ageEl.value).toBe('25');
      expect(volEl.value).toBe('40');
      expect(emailEl.value).toBe('a@b.com');
      expect(out.textContent).toBe('Ada|Hello|false|free|25|40|a@b.com');

      // DOM edits update reactive state
      nameEl.value = 'Linus';
      nameEl.dispatchEvent(new Event('input', { bubbles: true }));
      bioEl.value = 'Bio text';
      bioEl.dispatchEvent(new Event('input', { bubbles: true }));
      doneEl.checked = true;
      doneEl.dispatchEvent(new Event('change', { bubbles: true }));
      rPro.checked = true;
      rPro.dispatchEvent(new Event('change', { bubbles: true }));
      expect(rFree.checked).toBe(false);
      ageEl.value = '42';
      ageEl.dispatchEvent(new Event('input', { bubbles: true }));
      volEl.value = '75';
      volEl.dispatchEvent(new Event('input', { bubbles: true }));
      emailEl.value = 'x@y.com';
      emailEl.dispatchEvent(new Event('input', { bubbles: true }));
      expect(out.textContent).toBe('Linus|Bio text|true|pro|42|75|x@y.com');

      // Clearing `<input type="number">` writes NaN and keeps input visually empty (`""`, not `"NaN"`)
      ageEl.value = '';
      ageEl.dispatchEvent(new Event('input', { bubbles: true }));
      expect(out.textContent).toBe('Linus|Bio text|true|pro|EMPTY|75|x@y.com');
      expect(ageEl.value).toBe('');

      // Programmatic state updates reflect back into every control
      (container.querySelector('#reset') as HTMLButtonElement).click();
      expect(nameEl.value).toBe('Grace');
      expect(bioEl.value).toBe('Updated');
      expect(doneEl.checked).toBe(true);
      expect(rPro.checked).toBe(true);
      expect(ageEl.value).toBe('30');
      expect(volEl.value).toBe('80');
      expect(emailEl.value).toBe('g@h.com');
    });

    it(`binds single <select> (static, dynamic, and async options) and <select multiple> (including in-place push) bidirectionally (optimize=${optimize})`, () => {
      const source = `
        export function App() {
          let country = 'gh';
          let countries = ['us', 'gh', 'jp'];
          let asyncCountry = 'gh';
          let asyncOpts: string[] = [];
          let tags = ['a', 'c'];

          return (
            <div>
              <select id="single" bind=country>
                for (const c of countries) {
                  <option value={c}>c</option>
                }
              </select>
              <select id="async-single" bind=asyncCountry>
                for (const o of asyncOpts) {
                  <option value={o}>o</option>
                }
              </select>
              <select id="multi" multiple bind=tags>
                <option value="a">"A"</option>
                <option value="b">"B"</option>
                <option value="c">"C"</option>
              </select>
              <button id="load-opts" @click={asyncOpts = ['us', 'gh', 'uk']}>"Load"</button>
              <button id="set-state" @click={country = 'jp'; tags = ['b']}>"Set"</button>
              <button id="push-tag" @click={tags.push('c')}>"Push"</button>
              <p id="out">"{country}:{tags.join(',')}"</p>
            </div>
          );
        }
      `;

      const { container } = start(source, optimize);
      const single = container.querySelector('#single') as HTMLSelectElement;
      const asyncSingle = container.querySelector('#async-single') as HTMLSelectElement;
      const multi = container.querySelector('#multi') as HTMLSelectElement;
      const out = container.querySelector('#out')!;

      // Initial value applied AFTER dynamic `for` options mounted!
      const selectedValues = () => Array.from(multi.options).filter((o) => o.selected).map((o) => o.value);
      expect(single.value).toBe('gh');
      expect(selectedValues()).toEqual(['a', 'c']);
      expect(out.textContent).toBe('gh:a,c');

      // Async/late-loaded options re-sync `asyncCountry = 'gh'` (not browser default 'us')!
      (container.querySelector('#load-opts') as HTMLButtonElement).click();
      expect(asyncSingle.value).toBe('gh');

      // DOM changes update state
      single.value = 'us';
      single.dispatchEvent(new Event('change', { bubbles: true }));
      multi.options[0]!.selected = false;
      multi.options[1]!.selected = true;
      multi.options[2]!.selected = true;
      multi.dispatchEvent(new Event('change', { bubbles: true }));
      expect(out.textContent).toBe('us:b,c');

      // Reactive state changes (and in-place array mutations like `tags.push('c')`) update DOM `<select multiple>`
      (container.querySelector('#set-state') as HTMLButtonElement).click();
      expect(single.value).toBe('jp');
      expect(selectedValues()).toEqual(['b']);
      expect(out.textContent).toBe('jp:b');

      (container.querySelector('#push-tag') as HTMLButtonElement).click();
      expect(selectedValues()).toEqual(['b', 'c']);
      expect(out.textContent).toBe('jp:b,c');
    });

    it(`updates bind before authored @input, @input.debounce, @input.throttle, optional onInput, and triple bind+onInput+@input (optimize=${optimize})`, async () => {
      const source = `
        export const seen: string[] = [];
        function OptionalField(props: { onInput?: (e: Event) => void }) {
          let val = '';
          return (
            <div>
              <input id="opt-field" bind=val onInput={props.onInput} />
              <span id="opt-out">val</span>
            </div>
          );
        }
        export function App() {
          let q1 = '';
          let q2 = '';
          let q3 = '';
          let q4 = '';
          let q5 = '';
          let elRef: HTMLInputElement | undefined;

          return (
            <div>
              <input id="inline-after" bind=q1 @input={seen.push('inline-after:' + q1)} />
              <input id="inline-before" @input={seen.push('inline-before:' + q2)} bind=q2 />
              <input id="runtime-before" ref={elRef} @input.throttle(40)={seen.push('throttle:' + q3)} @input.debounce(25)={seen.push('debounce:' + q3)} bind=q3 />
              <input id="jsx-oninput" onInput={() => seen.push('jsx:' + q4)} bind=q4 />
              <input id="triple" bind=q5 onInput={() => seen.push('triple-onInput:' + q5)} @input={seen.push('triple-@input:' + q5)} />
              <OptionalField />
              <p id="ref-ok">elRef ? 'yes' : 'no'</p>
            </div>
          );
        }
      `;

      const { container, exports } = start(source, optimize);
      const seen = exports.seen as string[];

      const i1 = container.querySelector('#inline-after') as HTMLInputElement;
      i1.value = 'one';
      i1.dispatchEvent(new Event('input', { bubbles: true }));

      const i2 = container.querySelector('#inline-before') as HTMLInputElement;
      i2.value = 'two';
      i2.dispatchEvent(new Event('input', { bubbles: true }));

      const i3 = container.querySelector('#runtime-before') as HTMLInputElement;
      i3.value = 'three';
      i3.dispatchEvent(new Event('input', { bubbles: true }));

      const i4 = container.querySelector('#jsx-oninput') as HTMLInputElement;
      i4.value = 'four';
      i4.dispatchEvent(new Event('input', { bubbles: true }));

      const i5 = container.querySelector('#triple') as HTMLInputElement;
      i5.value = 'five';
      i5.dispatchEvent(new Event('input', { bubbles: true }));

      // Optional `props.onInput` (undefined) does not throw and still updates `bind=val`
      const optField = container.querySelector('#opt-field') as HTMLInputElement;
      optField.value = 'ok';
      optField.dispatchEvent(new Event('input', { bubbles: true }));
      expect(container.querySelector('#opt-out')!.textContent).toBe('ok');

      // Synchronous leading throttle + inline @input + JSX onInput + triple bind+onInput+@input ALL see the updated bound value!
      expect(seen).toEqual([
        'inline-after:one',
        'inline-before:two',
        'throttle:three',
        'jsx:four',
        'triple-onInput:five',
        'triple-@input:five',
      ]);

      await wait(45);
      expect(seen).toEqual([
        'inline-after:one',
        'inline-before:two',
        'throttle:three',
        'jsx:four',
        'triple-onInput:five',
        'triple-@input:five',
        'debounce:three',
      ]);
    });

    it(`supports property targets bind={todo.done}, dynamic radio value={opt}, and single-eval computed targets (optimize=${optimize})`, () => {
      const source = `
        export let modelCalls = 0;
        export let keyCalls = 0;
        export function App() {
          let todo = { title: 'Ship', done: false };
          let plan = 'starter';
          const tiers = ['starter', 'team'];
          const store: Record<string, number> = { count: 10 };
          function getModel() { modelCalls++; return store; }
          function getKey() { keyCalls++; return 'count'; }

          return (
            <div>
              <input id="todo-done" type="checkbox" bind={todo.done} />
              for (const tier of tiers) {
                <input class="tier" type="radio" name="tier" value={tier} bind=plan />
              }
              <input id="computed-num" type="number" bind={getModel()[getKey()]} />
              <p id="summary">"{todo.done}:{plan}:{store.count}"</p>
            </div>
          );
        }
      `;

      const { container, exports } = start(source, optimize);
      const todoEl = container.querySelector('#todo-done') as HTMLInputElement;
      const radios = container.querySelectorAll('.tier') as NodeListOf<HTMLInputElement>;
      const numEl = container.querySelector('#computed-num') as HTMLInputElement;
      const summary = container.querySelector('#summary')!;

      expect(radios[0]!.checked).toBe(true);
      expect(radios[1]!.checked).toBe(false);
      expect(numEl.value).toBe('10');

      const readsBefore = exports.modelCalls as number;
      const keysBefore = exports.keyCalls as number;

      // One write evaluates getModel() and getKey() exactly ONCE (not duplicated).
      numEl.value = '99';
      numEl.dispatchEvent(new Event('input', { bubbles: true }));
      expect((exports.modelCalls as number) - readsBefore).toBeLessThanOrEqual(2); // 1 write + at most 1 reactive re-read
      expect((exports.keyCalls as number) - keysBefore).toBeLessThanOrEqual(2);

      todoEl.checked = true;
      todoEl.dispatchEvent(new Event('change', { bubbles: true }));
      radios[1]!.checked = true;
      radios[1]!.dispatchEvent(new Event('change', { bubbles: true }));

      expect(summary.textContent).toBe('true:team:99');
    });
  }

  it('renders bound initial values including <select multiple> selected options cleanly during SSR', async () => {
    const serverRuntime = await import('../../runtime/src/server');
    const { renderToString } = await import('../../server/src/render');
    const source = `
      export function App() {
        let name = 'Ada';
        let done = true;
        let tags = ['a', 'c'];
        return (
          <form>
            <input bind=name />
            <input type="checkbox" bind=done />
            <select multiple bind=tags>
              <option value="a">"A"</option>
              <option value="b">"B"</option>
              <option value="c">"C"</option>
            </select>
          </form>
        );
      }
    `;
    const output = compile(source, { routedEnvironment: 'server', optimize: true });
    const module = toModuleFunction(output);
    const exports: Record<string, unknown> = {};
    const imports = module.specifiers.map((specifier) => {
      if (specifier === '@auwla/runtime') return serverRuntime;
      throw new Error(`Unexpected SSR import: ${specifier}`);
    });
    new Function('_imports', '_exports', '_exportStar', ...module.globals, module.body)(
      imports, exports, () => {}, ...module.globals.map((name) => (globalThis as Record<string, unknown>)[name]),
    );
    const html = renderToString(exports.App as Parameters<typeof renderToString>[0]);
    expect(html).toContain('<input');
    expect(html).toContain('Ada');
    expect(html).toContain('<option value="a" selected>A</option>');
    expect(html).toContain('<option value="b">B</option>');
    expect(html).toContain('<option value="c" selected>C</option>');
  });

  it('highlights bind in the shared TextMate grammar', async () => {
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
      loadGrammar: async (scopeName: string) => (scopeName === grammar.scopeName ? grammar : null),
    });
    const loaded = (await registry.loadGrammar(grammar.scopeName))!;
    const line = '<input bind=draft data-bind="keep" />';
    const tokens = loaded.tokenizeLine(line, null).tokens;
    const bindToken = tokens.find((t) => line.slice(t.startIndex, t.endIndex) === 'bind');
    expect(bindToken?.scopes).toContain('entity.other.attribute-name.bind.auwla');
  });
});
