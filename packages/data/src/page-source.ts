/** Compiler-owned page transport; readiness includes loading its allowlisted bindings. */
import type { PageContent } from '@auwla/runtime';
import { pageSourceOptions, type PageBindingLoader } from './page-options';
import { createStreamingSource } from './streaming';
import type { FetchOptions, ResolvedValue } from './types';

export function createPageSource(
  target: string,
  options: FetchOptions,
  mode: 'live' | undefined,
  loader: PageBindingLoader,
): ResolvedValue<PageContent> {
  return createStreamingSource(target, pageSourceOptions(options, loader), mode ?? 'page');
}
