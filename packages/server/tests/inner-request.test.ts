/**
 * The request a page makes of its own server on Node isn't made until something needs it
 * (`src/inner-request.ts`). A function can't tell: whatever it does with one gives what a real
 * `Request` gives (`fixtures/inner-request.ts`).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { InnerRequest } from '../src/inner-request';

let folder: string;
let seen: Record<string, [real: unknown, ours: unknown]>;

beforeAll(async () => {
  const parent = join(import.meta.dirname, 'out');
  mkdirSync(parent, { recursive: true });
  folder = mkdtempSync(join(parent, 'inner-request-'));
  const built = await Bun.build({ entrypoints: [join(import.meta.dirname, 'fixtures/inner-request.ts')], target: 'node', format: 'esm', outdir: folder, naming: 'inner.mjs' });
  if (!built.success) throw new AggregateError(built.logs);
  const child = Bun.spawn(['node', join(folder, 'inner.mjs')], { stdout: 'pipe', stderr: 'inherit' });
  seen = JSON.parse(await new Response(child.stdout).text()) as typeof seen;
}, 30_000);

afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe('a page\'s own request on Node', () => {
  it.each(['address', 'kind', 'options', 'headers', 'copies', 'body', 'signals', 'asking', 'fetched'])('is a real one to a function: %s', (name) => {
    const [real, ours] = seen[name]!;
    expect(real).toBeDefined();
    expect(ours).toEqual(real);
  });

  it('carries who asks, and what the page named itself first', () => {
    const [headers] = seen.headers![1] as [string[][]];
    expect(Object.fromEntries(headers)).toEqual({ cookie: 'b=2', 'accept-language': 'en', 'x-own': 'yes', 'x-later': '1' });
  });

  it('is only for a read without a body', () => {
    expect(seen.refused as unknown).toEqual([true, true, false]);
  });

  it('is not used where the host makes real requests', () => {
    expect(InnerRequest.of('http://app.test/x', new Request('http://app.test/'), {})).toBeUndefined();
  });
});
