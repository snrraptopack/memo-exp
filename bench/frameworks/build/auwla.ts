/**
 * @file auwla.ts
 * Compiles the authored auwla TSX into temporary benchmark material.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compileModules } from '@auwla/compiler';

export function compileAuwla(root: string): string {
  const sourceId = './bench/frameworks/dist/auwla.generated.tsx';
  const modelId = './bench/frameworks/model.ts';
  const source = readFileSync(resolve(root, 'adapters/auwla.tsx'), 'utf8');
  const model = readFileSync(resolve(root, 'model.ts'), 'utf8');
  const compiled = compileModules(
    {
      [sourceId]: source,
      [modelId]: model,
      './bench/frameworks/dist/entry.ts': `
        import { mount } from '@auwla/runtime';
        import { AuwlaApp } from './auwla.generated';
        mount('app', AuwlaApp);
      `,
    },
    { runtimePath: '@auwla/runtime' },
  )[sourceId]!;

  const bootstrap = `
import { setScheduler } from '@auwla/runtime';
const target = document.querySelector('#app');
target.appendChild(AuwlaApp('AuwlaApp', null));
let currentMode = 'reactive';
function configureScheduler(mode) {
  currentMode = mode;
  setScheduler(mode === 'forced' ? (run) => run() : (run) => queueMicrotask(run));
}
window.__frameworkBench = {
  id: 'auwla',
  label: 'auwla TSX',
  version: 'workspace',
  reset(count, mode) {
    configureScheduler(mode);
    auwlaControls.reset(count, mode);
    return mode === 'reactive' ? Promise.resolve() : undefined;
  },
  run(scenario) {
    auwlaControls.run(scenario);
    return currentMode === 'reactive' ? Promise.resolve() : undefined;
  },
  validate() {
    return {
      rows: target.querySelectorAll('li').length,
      firstTitle: target.querySelector('li')?.textContent?.trim() ?? '',
      order: Array.from(target.querySelectorAll('li'), (row) => row.dataset.id).join(','),
      remaining: Number(target.querySelector('#remaining')?.textContent ?? -1),
      state: Array.from(target.querySelectorAll('li'), (row) => \`\${row.dataset.id}:\${row.classList.contains('completed') ? 1 : 0}:\${row.textContent?.trim() ?? ''}\`).join('|'),
    };
  },
};
`;
  const output = resolve(root, 'dist/auwla.generated.tsx');
  writeFileSync(output, `${compiled}\n${bootstrap}`, 'utf8');
  return output;
}
