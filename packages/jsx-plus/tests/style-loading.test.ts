/**
 * CSS Tree loads with the first file that has a `<style>`, not with JSX+ (`src/styles/load.ts`,
 * FINALIZE P10). Each check runs in a fresh process, since this one's tests have loaded it already.
 */
import { expect, it } from 'bun:test';
import { packageRoot } from './rpc';

/** Runs `script` in a new process from the package, and returns what it printed. */
async function run(command: string[], script: string): Promise<string> {
  const child = Bun.spawn([...command, script], { cwd: packageRoot, stdout: 'pipe', stderr: 'pipe' });
  const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  expect(stderr).toBe('');
  return stdout.trim();
}

const STEPS = (load: string) => `
const { auwlaSource } = await import('${load}');
auwlaSource.toTsx('<main><p>"plain"</p></main>', './Plain.auwla');
const before = count();
const styled = auwlaSource.toTsx('<style>p { color: red; }</style>', './Styled.auwla');
console.log(JSON.stringify({ before, after: count(), stylesheet: styled.stylesheet }));
`;

it('loads CSS Tree only for a file with styles, from the sources under Bun', async () => {
  const printed = await run([process.execPath, '-e'], `
const count = () => Object.keys(require.cache).filter((path) => path.includes('css-tree')).length;
${STEPS('./src/language.ts')}`);
  const result = JSON.parse(printed);
  expect(result.before).toBe(0);
  expect(result.after).toBeGreaterThan(0);
  expect(result.stylesheet).toContain('color: red');
});

it('loads CSS Tree only for a file with styles, from the build under Node', async () => {
  // Needs `bun run build`, as the mapper's Node test does (`checking.test.ts`).
  const printed = await run(['node', '--input-type=module', '-e'], `
import { registerHooks } from 'node:module';
const resolved = [];
registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith('css-tree')) resolved.push(specifier);
  return next(specifier, context);
} });
const count = () => resolved.length;
${STEPS('./dist/language.js')}`);
  const result = JSON.parse(printed);
  expect(result.before).toBe(0);
  expect(result.after).toBeGreaterThan(0);
  expect(result.stylesheet).toContain('color: red');
});
