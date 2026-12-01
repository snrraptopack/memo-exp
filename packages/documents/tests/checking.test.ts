import { expect, it } from 'bun:test';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const fixtures = join(import.meta.dirname, 'fixtures', 'checking');
const platformPackage = `@typescript/typescript-${process.platform}-${process.arch}/package.json`;
const tsc = join(dirname(fileURLToPath(import.meta.resolve(platformPackage))), 'lib', process.platform === 'win32' ? 'tsc.exe' : 'tsc');

async function check(project: string) {
  const child = Bun.spawn([tsc, '-p', join(fixtures, project), '--runExternalCode', '--pretty', 'false'], {
    stdout: 'pipe', stderr: 'pipe',
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
  ]);
  return { output: stdout + stderr, exitCode };
}

it('checks document imports, named exports and component props in TypeScript', async () => {
  expect(await check('tsconfig.json')).toEqual({ output: '', exitCode: 0 });
  const invalid = await check('tsconfig.error.json');
  expect(invalid.exitCode).toBe(2);
  expect(invalid.output).toMatch(/Wrong\.auwla\.md\(5,\d+\): error TS2322/);
  const syntax = await check('tsconfig.syntax.json');
  expect(syntax.exitCode).toBe(2);
  expect(syntax.output).toMatch(/Syntax\.auwla\.md\(3,1\): error .*JPD1001/);
}, 30_000);
