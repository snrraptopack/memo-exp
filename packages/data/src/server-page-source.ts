/** Server-build page source facade; avoids bundling browser SSE/live transport into Workers. */
import type { PageContent } from '@auwla/runtime';
import { pageSourceOptions, type PageBindingLoader } from './page-options';
import { createServerStreamingSource } from './server-streaming';
import type { FetchOptions, ResolvedValue } from './types';

export function createServerPageSource(
  target: string,
  options: FetchOptions,
  mode: 'live' | undefined,
  loader: PageBindingLoader,
): ResolvedValue<PageContent> {
  return createServerStreamingSource(target, pageSourceOptions(options, loader), mode ?? 'page');
}
