/**
 * Files written for the native build: `share.native.ts` beside `share.ts`.
 *
 * An app imports `./share`, as always. The web build reads `share.ts`; the native build reads
 * `share.native.ts` in its place. Both export the same names, so the rest of the app never asks
 * where it runs, and TypeScript checks the app against `share.ts`.
 *
 * The native build keeps the module's own path, `./share.ts`, and only reads the other file's
 * text. So nothing about imports changes: the native file imports its neighbours as `share.ts`
 * does. It works for any file a module imports, `.ts`, `.auwla` or `.css`, and for a picture
 * (`logo.native.png`), which the bundler reads by its path instead (`nativeFile`).
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { fileSystemHost } from '@auwla/compiler';

type ProjectHost = ReturnType<typeof fileSystemHost>;

/** The native build's file for `path`: `./src/share.native.ts` for `./src/share.ts`. */
function nativeVariant(path: string): string | undefined {
  const [, name, extension] = /^(.*[^/])(\.[^./]+)$/.exec(path) ?? [];
  return name === undefined || extension === undefined || name.endsWith('.native')
    ? undefined
    : `${name}.native${extension}`;
}

/** `file`, or the one written for the native build in its place, when there is one. */
export function nativeFile(file: string): string {
  const variant = nativeVariant(file.replaceAll('\\', '/'));
  return variant !== undefined && existsSync(variant) ? variant : file;
}

/**
 * The project as the native build reads it: `host`, with each native file's text in place of the
 * one it stands for. The server's own files are read as they are, since the server is the web
 * build's, and the native app only calls it.
 */
export function withNativeFiles(host: ProjectHost, server?: { readonly entry: string; readonly folder?: string }): ProjectHost {
  const serverFiles = [server?.entry, server?.folder]
    .filter((path) => path !== undefined)
    .map((path) => path.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/$/, ''));

  /** Whether `path` is the server's entry, or in its folder. */
  const onServer = (path: string) => {
    const plain = path.replace(/^\.\//, '');
    return serverFiles.some((file) => plain === file || plain.startsWith(`${file}/`));
  };

  return {
    ...host,
    readFile(path) {
      const text = host.readFile(path);
      const variant = text === undefined || onServer(path) ? undefined : nativeVariant(path);
      // A native file stands for another, so one with nothing beside it is only itself.
      return variant === undefined ? text : host.readFile(variant) ?? text;
    },
  };
}

/** The path to name in a message about `path`: the native file, when that is what was read. */
export function readPath(root: string, path: string): string {
  const variant = nativeVariant(path);
  return variant !== undefined && existsSync(join(resolve(root), variant)) ? variant : path;
}
