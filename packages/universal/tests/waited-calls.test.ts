/** `confirm()` and `alert()` waited for on a native page (`src/build/waited-calls.ts`). */
import { expect, it } from 'bun:test';
import { withWaitedCalls } from '../src/build/waited-calls.ts';

const waited = (code: string) => withWaitedCalls(code, './src/App.auwla').code;

it('has a handler wait for the answer, and be async', () => {
  expect(waited("function remove() { if (!window.confirm('Sure?')) return; gone = true; }"))
    .toBe("async function remove() { if (!(await globalThis.__auwlaConfirm('Sure?'))) return; gone = true; }");
  expect(waited('const leave = () => { alert(`Bye ${name}`); };')).toBe('const leave = async () => { (await globalThis.__auwlaAlert(`Bye ${name}`)); };');
  expect(waited("listen(node, 'click', () => confirm('Sure?') && remove());"))
    .toBe("listen(node, 'click', async () => (await globalThis.__auwlaConfirm('Sure?')) && remove());");
  // One that is async already, one asked twice, and one asked inside another.
  expect(waited("async function a() { confirm('1'); }")).toBe("async function a() { (await globalThis.__auwlaConfirm('1')); }");
  expect(waited('function b() { confirm(confirm(1)); }')).toBe('async function b() { (await globalThis.__auwlaConfirm((await globalThis.__auwlaConfirm(1)))); }');
  expect(waited('const c = { ask() { confirm(1); } };')).toBe('const c = { async ask() { (await globalThis.__auwlaConfirm(1)); } };');
});

it('waits where the compiler has the runtime make the call, as in an app with any package', () => {
  expect(waited('async function a() { if (!_MD.callHanded(_MD.calleeOf(confirm), [question], [0], false)) return; }'))
    .toBe('async function a() { if (!(await _MD.callHanded(_MD.calleeOf(globalThis.__auwlaConfirm), [question], [0], false))) return; }');
  expect(waited('async () => { _MD.callHanded(_MD.methodOf(window, "alert"), [text], [0], true); }'))
    .toBe('async () => { (await _MD.callHanded(_MD.methodOf(globalThis, "__auwlaAlert"), [text], [0], true)); }');
  // Another function, one of the app's own, and one that is only named.
  for (const code of ['_MD.callHanded(_MD.calleeOf(ask), [confirm])', 'function a(confirm) { _MD.callHanded(_MD.calleeOf(confirm), [1]); }', '_MD.callHanded(_MD.methodOf(form, "confirm"), [1])']) {
    expect(waited(code)).toBe(code);
  }
});

it('only makes the function that asks async, and not the one around it', () => {
  expect(waited('function App() { return html(() => { confirm(1); }); }')).toBe('function App() { return html(async () => { (await globalThis.__auwlaConfirm(1)); }); }');
});

it("leaves the app's own function by that name, and code without either", () => {
  for (const code of ['function confirm(text) {} confirm(1);', "import { confirm } from './ask'; const f = () => { confirm(1); };", 'form.confirm(1);', '"confirm(1)";']) {
    expect(withWaitedCalls(code, './a.ts')).toEqual({ code, asks: false });
  }
  expect(withWaitedCalls('() => { confirm(1); }', './a.ts').asks).toBe(true);
});

it('has whoever calls a function that waits wait too', () => {
  expect(waited("const sure = () => confirm('Sure?'); function remove() { if (sure()) gone = true; }"))
    .toBe("const sure = async () => (await globalThis.__auwlaConfirm('Sure?')); async function remove() { if ((await sure())) gone = true; }");
  // Several on the way, one that only sets what its caller reads, and one that is called before it is written.
  expect(waited('function a() { if (b()) gone = true; } function b() { return c(); } function c() { return confirm(1); }'))
    .toBe('async function a() { if ((await b())) gone = true; } async function b() { return (await c()); } async function c() { return (await globalThis.__auwlaConfirm(1)); }');
  expect(waited('function ask() { if (!confirm(1)) stay = true; } const leave = () => { ask(); if (!stay) go(); };'))
    .toBe('async function ask() { if (!(await globalThis.__auwlaConfirm(1))) stay = true; } const leave = async () => { (await ask()); if (!stay) go(); };');
  expect(waited('function sure() { return confirm(1); } async function a() { if (_MD.callHanded(_MD.calleeOf(sure), [], [], false)) go(); }'))
    .toBe('async function sure() { return (await globalThis.__auwlaConfirm(1)); } async function a() { if ((await _MD.callHanded(_MD.calleeOf(sure), [], [], false))) go(); }');
  // One that calls itself ends.
  expect(waited('function again() { if (confirm(1)) again(); }')).toBe('async function again() { if ((await globalThis.__auwlaConfirm(1))) (await again()); }');
});

it('does nothing before the person has answered, and nothing once they said no', async () => {
  const code = waited('const sure = () => confirm(1); function remove() { if (sure()) done.push("deleted"); } return remove;');
  for (const [answer, expected] of [[true, ['deleted']], [false, []]] as const) {
    const done: string[] = [];
    let tell = (_answer: boolean) => {};
    (globalThis as Record<string, unknown>).__auwlaConfirm = () => new Promise<boolean>((resolve) => { tell = resolve; });
    const remove = new Function('done', code)(done) as () => Promise<void>;
    const removing = remove();
    await Promise.resolve();
    expect(done).toEqual([]);
    tell(answer);
    await removing;
    expect(done).toEqual([...expected]);
  }
  delete (globalThis as Record<string, unknown>).__auwlaConfirm;
});

it('takes a handler without braces, whose value nobody uses', () => {
  expect(waited('_MD.setFixedListener(node, "click", () => confirm(1) && remove(), _writes);'))
    .toBe('_MD.setFixedListener(node, "click", async () => (await globalThis.__auwlaConfirm(1)) && remove(), _writes);');
  expect(waited('const ask = () => confirm(1); _MD.setFixedListener(node, "click", ask, _writes);')).toContain('const ask = async () =>');
});

it('refuses where nothing can wait, and says why', () => {
  expect(() => waited('const yes = confirm(1);')).toThrow('calls `confirm()` as it loads');
  expect(() => waited('function sure() { return confirm(1); } const yes = sure();')).toThrow('calls `confirm()`, by way of `sure()`, as it loads');
  expect(() => waited('const kept = list.filter((one) => confirm(one));')).toThrow('in a function that returns something');
  // Nobody knows who calls it, or what they make of a promise.
  expect(() => waited('export const sure = () => confirm(1);')).toThrow('Other modules may call `sure()`');
  expect(() => waited('function sure() { return confirm(1); } export { sure };')).toThrow('handed on');
  expect(() => waited('const sure = () => confirm(1); props(() => sure());')).toThrow('in a function that returns something');
  expect(() => waited('const sure = () => confirm(1); give(sure);')).toThrow('`sure` is handed on');
  expect(() => waited('const props = { onAsk: () => confirm(1) };')).toThrow('write it with braces');
  expect(() => waited('const o = { get sure() { return confirm(1); } };')).toThrow('in a function that returns something');
});
