/** On Node, a response the framework makes carries its text, which the host sends in one write (`json-check.ts`). */
import { expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

it('leaves the text on a JSON or text response, and nothing on a copy of it', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'auwla-body-text-'));
  try {
    await Bun.write(join(folder, 'entry.ts'), `
      import { json } from ${JSON.stringify(join(import.meta.dirname, '../src/json.ts'))};
      import { jsonResponse, textResponse } from ${JSON.stringify(join(import.meta.dirname, '../src/json-check.ts'))};
      const text = (response) => response[Symbol.for('auwla:body-text')] ?? null;
      const made = json({ a: 1 }, { status: 201, headers: { 'x-own': '1' } });
      console.log(JSON.stringify({
        made: [text(made), made.status, made.headers.get('content-type'), made.headers.get('x-own'), await made.clone().text()],
        own: jsonResponse(1, { headers: { 'content-type': 'application/problem+json' } }).headers.get('content-type'),
        string: text(textResponse('hi')),
        copy: text(new Response(made.body, made)),
      }));
    `);
    const built = await Bun.build({ entrypoints: [join(folder, 'entry.ts')], target: 'node', format: 'esm', outdir: folder, naming: 'entry.mjs' });
    expect(built.success).toBe(true);
    const child = Bun.spawn(['node', join(folder, 'entry.mjs')], { stdout: 'pipe', stderr: 'inherit' });
    expect(JSON.parse(await new Response(child.stdout).text())).toEqual({
      made: ['{"a":1}', 201, 'application/json', '1', '{"a":1}'],
      own: 'application/problem+json',
      string: 'hi',
      copy: null,
    });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
