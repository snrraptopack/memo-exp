import { expect, it } from 'bun:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openEditor, openEditorEndpoint } from '../src/open-editor';

const origin = 'http://127.0.0.1:3000';
const file = './open-editor.test.ts';
const absolute = resolve(import.meta.dirname, file);
const vscode = `vscode://file${pathToFileURL(absolute).pathname}:6`;

function inspectorRequest(source = file, from = origin) {
  const url = new URL(openEditorEndpoint, origin);
  url.searchParams.set('file', source);
  url.searchParams.set('line', '6');
  return new Request(url, { method: 'POST', headers: { origin: from } });
}

function editor(fetch: (url: URL) => Promise<Response>) {
  return openEditor({
    root: import.meta.dirname,
    async modules() {
      return new Set([file]);
    },
    launcher() {
      return new URL('http://127.0.0.1:5173/__open-in-editor');
    },
    fetch,
  });
}

it('hands Vite an absolute path and reports the request and VS Code link', async () => {
  const handle = editor(async (url) => {
    expect(url.origin).toBe('http://127.0.0.1:5173');
    expect(url.pathname).toBe('/__open-in-editor');
    expect(url.searchParams.get('file')).toBe(`${absolute}:6`);
    return new Response();
  });
  const response = await handle(inspectorRequest());
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result.vscode).toBe(vscode);
  expect(result.message).toContain('Editor request sent.');
});

it('reports an HTML success response as an unavailable launcher and offers the VS Code link', async () => {
  const handle = editor(async () => new Response('<main>App HTML</main>', { headers: { 'content-type': 'text/html' } }));
  const response = await handle(inspectorRequest());
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ vscode, message: 'The dev server could not reach the editor launcher.' });
});

it('rejects requests from another origin or for a file outside the browser build', async () => {
  let launches = 0;
  const handle = editor(async () => {
    launches++;
    return new Response();
  });
  expect((await handle(inspectorRequest(file, 'http://127.0.0.1:3001'))).status).toBe(403);
  expect((await handle(inspectorRequest(absolute))).status).toBe(404);
  expect(launches).toBe(0);
});
