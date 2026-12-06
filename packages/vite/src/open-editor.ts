import { editorLocation } from '@auwla/compiler';

export const openEditorEndpoint = '/__aw/open-in-editor';

interface EditorOptions {
  readonly root: string;
  readonly modules: () => Promise<ReadonlySet<string>>;
  readonly launcher: () => URL | undefined;
  readonly fetch?: (url: URL, init: RequestInit) => Promise<Response>;
}

/** The development host supplies Vite's launcher. Its OK means the request was handed off. */
export function openEditor(options: EditorOptions): (request: Request) => Promise<Response> {
  const dispatch = options.fetch ?? globalThis.fetch;
  return async (request) => {
    const url = new URL(request.url);
    if (request.method !== 'POST') {
      return Response.json({ message: 'Use POST to open an editor.' }, { status: 405 });
    }
    if (request.headers.get('origin') !== url.origin) {
      return Response.json({ message: 'Open the inspector from this dev server.' }, { status: 403 });
    }

    const file = url.searchParams.get('file');
    const target = file === null ? null : editorLocation(options.root, await options.modules(), file, url.searchParams.get('line'));
    if (target === null) {
      return Response.json({ message: 'This source file is unavailable in the current browser build.' }, { status: 404 });
    }

    const launcher = options.launcher();
    if (launcher !== undefined) {
      launcher.searchParams.set('file', target.file);
      const response = await dispatch(launcher, { redirect: 'manual', signal: request.signal }).catch(() => null);
      if (response?.ok && (await response.text().catch(() => null)) === '') {
        return Response.json({
          vscode: target.vscode,
          message: 'Editor request sent. If it did not open, use the VS Code link or check the dev terminal.',
        });
      }
    }

    return Response.json({ vscode: target.vscode, message: 'The dev server could not reach the editor launcher.' }, { status: 502 });
  };
}
