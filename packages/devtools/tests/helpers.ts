/** What the tests of the devtools share: the devtools as they are published, and how a person uses them. */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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
  // Not at the top: it loads the router, which looks for a browser as it loads. A test makes that first.
  const { bundleDevtools } = await import('../scripts/bundle');
  await bundleDevtools(file, false);
  const module = await import(file) as { startDevtools: StartDevtools };
  return module.startDevtools;
}

/** Until the devtools have looked at the page (in the next frame) and shown what they found. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 40));
}

/**
 * Until the page was quiet for long enough to end a reaction (`observe.ts`), which also gives it the time to measure where
 * its parts are (`places.ts`).
 */
export function pageIsQuiet(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 220));
}

/** The text of `element` with one space between its parts. */
export function words(element: Element): string {
  if (element.children.length === 0) return (element.textContent ?? '').trim();
  return [...element.childNodes]
    .filter((node) => node.nodeType !== 8)
    .map((node) => node.nodeType === 1 ? words(node as Element) : (node.textContent ?? '').trim())
    .filter((text) => text !== '')
    .join(' ');
}

/** The rows of the panel's section titled `title`, each as its lines joined by ` | `. */
export function rows(panel: Element, title: string): string[] {
  const section = [...panel.querySelectorAll('section')].find((entry) => entry.querySelector('h2')?.textContent === title);
  if (section === undefined) return [];
  return [...section.querySelector('.card')!.children].map((row) => [...row.children].map(words).join(' | '));
}

/** Presses a key where a person's focus is: on the page, or in a field of the devtools. */
export async function press(target: Element, init: { key?: string; code?: string; altKey?: boolean }): Promise<void> {
  const view = target.ownerDocument.defaultView as unknown as typeof globalThis;
  target.dispatchEvent(new view.KeyboardEvent('keydown', { bubbles: true, composed: true, cancelable: true, ...init }));
  await settle();
}
