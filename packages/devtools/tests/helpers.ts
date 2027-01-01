/** What the tests of the devtools share: the devtools as they are published, and how a person uses them. */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { bundleDevtools } from '../scripts/bundle';
import type { DevtoolsOptions, StartedDevtools } from '../src';

export type StartDevtools = (options?: DevtoolsOptions) => StartedDevtools;

/** An empty folder for one test file's generated modules. */
export function emptyFolder(name: string): string {
  const folder = join(import.meta.dir, name);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  return folder;
}

export function writeModules(folder: string, modules: Record<string, string>): void {
  for (const [id, code] of Object.entries(modules)) {
    const file = join(folder, id);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, code);
  }
}

/** The devtools built as `bun run build` builds them: one file, with a runtime of their own. */
export async function builtDevtools(folder: string): Promise<StartDevtools> {
  const file = join(folder, 'devtools.js');
  await bundleDevtools(file, false);
  const module = await import(file) as { startDevtools: StartDevtools };
  return module.startDevtools;
}

/** Until the devtools have looked at the page (in the next frame) and shown what they found. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 40));
}

/** Until the page had nothing to do for a while, so that the recording also measured where its parts are (`places.ts`). */
export function pageIsIdle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 150));
}

/** The rows of the panel section titled `title`, each as its lines joined by ` | `. */
export function rows(panel: Element, title: string): string[] {
  const section = [...panel.querySelectorAll('section')].find((entry) => entry.querySelector('h2')!.textContent === title);
  if (section === undefined) return [];

  return [...section.querySelectorAll('.read')].map((row) => [...row.children].map((line) => {
    const hasCells = line.classList.contains('target') || line.classList.contains('name-line');
    if (!hasCells) return line.textContent;
    return [...line.children].map((cell) => cell.textContent).filter((text) => text !== '').join(' ');
  }).join(' | '));
}
