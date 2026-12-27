import { writeFileSync, unlinkSync } from 'node:fs'; import { render } from '../src/index'; import { compileModules } from '../../compiler/src'; import { program } from '/tmp/prof/gen.ts';
process.on('unhandledRejection', () => {}); process.on('uncaughtException', () => {});
const delays: any = { '/fast': 1, '/slow': 9, '/other': 4, '/fail': 2 };
const fetch = (async (i: any) => { const p = new URL(String(i), 'http://l').pathname; await new Promise((r) => setTimeout(r, delays[p] ?? 1)); if (p === '/fail') return new Response('', { status: 500 }); return Response.json({ ok: true, name: p, list: [{ id: 1, name: 'x' }, { id: 5, name: 'y' }] }); }) as any;
let n = 0;
async function both(s: string) { let c; try { c = compileModules({ './f.tsx': s }, { entries: ['./f.tsx'], runtimePath: '@auwla/runtime', routedEnvironment: 'server', resolveImport: () => false })['./f.tsx']!; } catch { return null; }
  const out: string[] = []; for (const text of [false, true]) { const f = `${import.meta.dir}/fixtures/out/red-${process.pid}-${n++}.server.ts`; writeFileSync(f, c); try { const { App } = await import(f); out.push((await render(App, { mode: 'resolve', markers: true, text, fetch, timeout: 300 })).html.replace(/<!--[\s\S]*?-->/g, '')); } catch (e) { out.push('threw'); } unlinkSync(f); } return out; }
const bad = async (s: string) => { const o = await both(s); return o !== null && o[0] !== o[1] && !o.includes('threw'); };
let s = program(Number(process.argv[2])); console.log(await bad(s)); const stop = Date.now() + 80_000; let changed = true;
while (changed && Date.now() < stop) { changed = false;
  for (const re of [/\n[^\n]*/g, /\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g, /<(\w+)(?: [^<>]*)?>((?:(?!<\1\b)[\s\S])*?)<\/\1>/g, /<\w+ [^<>]*\/>/g, /\{[^{}]*\}/g, / \w+=\{[^{}]*\}/g, /\([^()]*\)/g, /\w+ && /g]) for (let at = 0;;) { re.lastIndex = at; const m = re.exec(s); if (!m || Date.now() > stop) break; let ok = false; for (const put of [m[2] ?? '', '', '<b/>']) { const c = s.slice(0, m.index) + put + s.slice(m.index + m[0].length); if (c.length < s.length && await bad(c)) { s = c; ok = changed = true; break; } } at = ok ? m.index : m.index + 1; } }
console.log(s.replace(/\n+/g, '\n')); console.log((await both(s))!.join('\n')); process.exit();
