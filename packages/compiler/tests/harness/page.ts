/**
 * A compiled page whose requests wait for the test (`requests.ts`): for a test that follows what the page shows and what it
 * asks for, step by step. A case against the reference (`run.ts`) says what a page shows; this one also says how often it asked.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createDataRuntime, setActiveDataRuntime } from '@auwla/data';
import { setScheduler } from '@auwla/runtime/testing';
import { compileModules } from '../../src/pipeline';
import { clearCompiledApps } from './compilers';
import { clearRequests, fetchForCase } from './requests';

const hosts: HTMLElement[] = [];
let sequence = 0;

/** Before each test. */
export function startPages(): void {
  clearRequests();
  setActiveDataRuntime(createDataRuntime({ fetch: fetchForCase }));
}

/** After each test. */
export function closePages(): void {
  clearCompiledApps();
  for (const host of hosts.splice(0)) host.remove();
  setActiveDataRuntime(null);
}

/**
 * The page of an app with one entry, `./App.tsx`, so the compiler knows every call of what the other modules export. Its
 * output goes to `tests/out/<folder>/`: each test file has its own. `uncompiled`: files the compiler is not given, such as
 * JSON or a package's code, written beside it as they are.
 */
export async function openPage(
  folder: string, modules: Record<string, string>, uncompiled: Record<string, string> = {},
): Promise<HTMLElement> {
  const id = `${folder}-${sequence++}`;
  const directory = join(import.meta.dirname, '../out', folder, id);
  mkdirSync(directory, { recursive: true });
  for (const [path, text] of Object.entries(uncompiled)) writeFileSync(join(directory, path), text);

  const output = compileModules(modules, { runtimePath: '@auwla/runtime/testing', entries: ['./App.tsx'] });
  const file = (path: string) => path.replace(/\.tsx?$/, '.js');
  for (const [path, code] of Object.entries(output)) {
    const linked = Object.keys(modules).reduce((text, other) => {
      const specifier = other.replace(/\.tsx?$/, '');
      return text.replaceAll(`"${specifier}"`, `"${file(other)}"`).replaceAll(`'${specifier}'`, `'${file(other)}'`);
    }, code);
    writeFileSync(join(directory, file(path)), linked);
  }

  setScheduler((run) => run());
  const { App } = await import(pathToFileURL(join(directory, 'App.js')).href) as { App: (id: string, parent: null) => Node };
  const host = document.createElement('div');
  document.body.append(host);
  hosts.push(host);
  host.append(App(id, null));
  return host;
}

/** Long enough for an answer to be read and shown. */
export async function settled(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Clicks what the selector finds, and waits for what follows. */
export async function click(host: HTMLElement, selector: string): Promise<void> {
  host.querySelector<HTMLElement>(selector)!.click();
  await settled();
}
