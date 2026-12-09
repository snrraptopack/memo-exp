/**
 * Lightweight bridge for server-rendered `<Page>` content (`content-region.ts`, `page-content.ts`).
 * A `PageContent` can only become renderable via `acceptPageContent()`, which installs the full
 * renderer here—keeping server-page HTML/region machinery out of apps that never use `page()`.
 */
import type { Creations } from './adoption';
import type { MountedPage } from './content-region';
import type { PageContent } from './page-content';

export interface PageContentRuntime {
  isRenderablePage(value: unknown): value is PageContent;
  mountPage(value: PageContent, creations?: Creations): MountedPage;
}

let active: PageContentRuntime | null = null;

export function installPageContentRuntime(runtime: PageContentRuntime): void {
  active = runtime;
}

export function isRenderablePage(value: unknown): value is PageContent {
  return active !== null && active.isRenderablePage(value);
}

export function mountPage(value: PageContent, creations?: Creations): MountedPage {
  if (active === null) throw new Error('auwla: server page runtime is not installed');
  return active.mountPage(value, creations);
}
