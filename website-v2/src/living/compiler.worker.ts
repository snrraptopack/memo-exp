import { compileModules, inspectModules, mapBrowserImports } from '@auwla/compiler/browser';

async function compile(files: Record<string, string>) {
  const result = await compileModules(files, { sourceMaps: false });
  if (!result.ok) {
    const { path, line, column, reason } = result.diagnostics[0];
    return { error: reason, path, line, column };
  }

  const bindings = inspectModules(files).modules.flatMap(analysis => {
    // JSX+ rewrites markup. Declarations before the first changed character
    // still share their offsets with the authored document.
    const { inputSource, analysisSource } = analysis;
    let prefix = 0;
    while (prefix < inputSource.length && inputSource[prefix] === analysisSource[prefix]) prefix++;
    return analysis.bindings
      .filter(binding => binding.componentOwned && binding.computation)
      .map(binding => ({
        path: analysis.path,
        id: binding.id,
        name: binding.name,
        kind: binding.kind,
        dependencies: binding.dependencies,
        range: binding.declarations.find(([, end]) => end <= prefix),
      }));
  });

  const modules = mapBrowserImports(result, path => 'aw/' + path.slice(2));
  return { bindings, code: result.output, modules, css: result.css };
}

export type Compilation = Awaited<ReturnType<typeof compile>>;

self.onmessage = ({ data }: MessageEvent<{ id: number; files: Record<string, string> }>) => {
  const { id, files } = data;
  compile(files).then(
    result => self.postMessage({ id, ...result }),
    error => self.postMessage({ id, error: String(error) }),
  );
};
