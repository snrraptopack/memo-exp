import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compileModules } from '@auwla/compiler';

export function compileAuwlaApplication(root: string): string {
  const sourceId =
    './bench/frameworks/application/dist/auwla.generated.tsx';
  const modelId = './bench/frameworks/application/model.ts';
  const source = readFileSync(
    resolve(root, 'adapters/auwla.tsx'),
    'utf8',
  );
  const model = readFileSync(resolve(root, 'model.ts'), 'utf8');
  const compiled = compileModules(
    {
      [sourceId]: source,
      [modelId]: model,
      './bench/frameworks/application/dist/entry.ts': `
        import { mount } from '@auwla/runtime';
        import { ApplicationApp } from './auwla.generated';
        mount('app', ApplicationApp);
      `,
    },
    { runtimePath: '@auwla/runtime' },
  )[sourceId]!;

  const bootstrap = `
import { setScheduler } from '@auwla/runtime';
import { readApplicationDom } from '../dom-validation';
import { dispatchApplicationScenario } from '../events';
const target = document.querySelector('#app');
setScheduler((run) => queueMicrotask(run));
target.appendChild(ApplicationApp('ApplicationApp', null));
window.__applicationBench = {
  id: 'auwla',
  label: 'auwla TSX',
  version: 'workspace',
  reset(count, scenario) {
    applicationControls.reset(count, scenario);
    return Promise.resolve();
  },
  run(scenario) {
    dispatchApplicationScenario(target, scenario);
    return Promise.resolve();
  },
  validate() {
    return readApplicationDom(target);
  },
};
`;
  const output = resolve(root, 'dist/auwla.generated.tsx');
  writeFileSync(output, `${compiled}\n${bootstrap}`, 'utf8');
  return output;
}
