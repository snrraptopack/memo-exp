import { compileModules, inspectModules } from '@auwla/compiler/browser';

const path = './App.tsx';

async function compile(source: string) {
  const files = { [path]: source };
  const result = await compileModules(files, { sourceMaps: false });
  if (!result.ok) {
    const { line, column, reason } = result.diagnostics[0];
    return { error: reason, line, column };
  }

  const analysis = inspectModules(files).modules[0];
  const bindings = analysis.bindings
    .filter(binding => binding.componentOwned && binding.computation)
    .map(binding => ({
      id: binding.id,
      name: binding.name,
      kind: binding.kind,
      dependencies: binding.dependencies,
      range: analysis.coordinates === 'input-prefix' ? binding.declarations[0] : undefined,
    }));

  return { bindings, code: result.output[path] };
}

export type Compilation = Awaited<ReturnType<typeof compile>>;

self.onmessage = ({ data }: MessageEvent<{ id: number; source: string }>) => {
  const { id, source } = data;
  compile(source).then(
    result => self.postMessage({ id, ...result }),
    error => self.postMessage({ id, error: String(error) }),
  );
};
