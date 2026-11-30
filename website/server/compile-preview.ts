import { compile } from '@auwla/compiler';
import { auwlaSource } from '@auwla/jsx-plus/language';
import { build } from 'esbuild';

const allowedImports = new Set([
  '@auwla/data',
  '@auwla/router',
  '@auwla/runtime',
]);

export async function compileRequest(request: Request): Promise<Response> {
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return Response.json({ error: 'Send playground source as JSON.' }, { status: 415 });
  }

  const input: unknown = await request.json().catch(() => null);
  if (input === null || typeof input !== 'object' || !('source' in input) || typeof input.source !== 'string') {
    return Response.json({ error: 'Add the contents of App.auwla.' }, { status: 400 });
  }

  if (input.source.length > 16_000) {
    return Response.json({ error: 'App.auwla must be shorter than 16,000 characters.' }, { status: 413 });
  }

  return buildPreview(input.source).catch(error => {
    const message = error instanceof Error ? error.message : 'App.auwla could not be compiled.';
    return Response.json({ error: message }, { status: 422 });
  });
}

async function buildPreview(source: string) {
  const normalized = auwlaSource.toTsx(source, './App.auwla');
  if (normalized.stylesheet !== undefined && typeof normalized.stylesheet !== 'string') {
    return Response.json({ error: 'Keep styles in App.auwla for this playground.' }, { status: 422 });
  }

  // The single-module API emits JavaScript without evaluating the authored program.
  const javascript = compile(source, {
    moduleId: './App.auwla',
    dataDelivery: 'client',
    languages: [{
      extensions: ['.auwla'],
      toTsx() {
        return { code: normalized.code, origin: normalized.origin };
      },
    }],
  });

  const result = await build({
    stdin: {
      contents: [
        "import { mount } from '@auwla/runtime';",
        "import { App } from 'playground:app';",
        "mount('preview-root', App);",
      ].join('\n'),
      resolveDir: process.cwd(),
    },
    write: false,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    logLevel: 'silent',
    plugins: [{
      name: 'playground-module',
      setup(context) {
        context.onResolve({ filter: /.*/ }, ({ path, namespace }) => {
          if (namespace === 'playground' && !allowedImports.has(path)) {
            return { errors: [{ text: `App.auwla cannot import "${path}" in this playground.` }] };
          }

          if (path !== 'playground:app') {
            return undefined;
          }

          return { namespace: 'playground', path: 'App.auwla' };
        });

        context.onLoad({ filter: /.*/, namespace: 'playground' }, () => ({
          contents: javascript,
          loader: 'js',
          resolveDir: process.cwd(),
        }));
      },
    }],
  });

  return Response.json({
    javascript,
    stylesheet: normalized.stylesheet ?? '',
    preview: result.outputFiles[0]!.text,
  });
}
