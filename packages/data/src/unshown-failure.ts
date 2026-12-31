/**
 * A request that failed where the author wrote no `error` for it.
 *
 * What the page shows there stays: the pending text, or the content from before. Taking it away left an empty page, without so
 * much as its way back, on a phone out of reach of its server (2026-12-31). The failure is reported, and the request is sent
 * again where that can help, as a live connection comes back: after a second, two, and at most thirty, or as soon as the
 * network is there again.
 *
 * Only for a page: a server answers with the failure, so it throws there.
 */
import { ownCleanup } from '@auwla/runtime';
import { canHeal } from './errors';
import { reconnectDelay, waitToReconnect } from './live-reconnect';
import { resolvedValuesError, retryResolvedValues } from './transparent';
import type { ResolvedValue } from './types';

/** Whether a failure here can stay unshown. */
export function showsPage(): boolean {
  return typeof document !== 'undefined';
}

/** To where a browser, and who collects an app's errors, hear of an error that nobody caught. */
function report(cause: unknown): void {
  if (typeof reportError === 'function') {
    reportError(cause);
  } else {
    console.error(cause);
  }
}

/** For a `suspend` region, whose retry prepares it anew. It ends with the region's owner `id`. */
export function askRegionAgain(id: string): (cause: unknown, retry: () => Promise<void>) => void {
  const ended = new AbortController();
  let failures = 0;
  ownCleanup(id, () => ended.abort());

  return (cause, retry) => {
    if (failures === 0) {
      report(cause);
    }
    if (canHeal(cause)) {
      void waitToReconnect(reconnectDelay(failures), ended.signal).then(retry).catch(() => {});
    }
    failures++;
  };
}

/** How often a source failed in a row, and its last failure: several places of a page may read the same one. */
const failing = new WeakMap<object, { cause: unknown; failures: number }>();
const never = new AbortController().signal;

/**
 * For places that read `sources` by themselves. A place that is gone reads no failure, so no more than one request is sent
 * after it, and none for a source that ended with it.
 */
export function askSourcesAgain(sources: readonly ResolvedValue<unknown>[]): void {
  for (const source of sources) {
    const cause = resolvedValuesError([source]);
    const known = failing.get(source as object);
    if (cause === null || known?.cause === cause) {
      continue;
    }

    const failures = known === undefined ? 0 : known.failures + 1;
    failing.set(source as object, { cause, failures });
    if (failures === 0) {
      report(cause);
    }
    if (!canHeal(cause)) {
      continue;
    }

    void waitToReconnect(reconnectDelay(failures), never)
      // Asked again by something else in the meantime, it isn't asked twice.
      .then(() => resolvedValuesError([source]) === cause ? retryResolvedValues([source]) : undefined)
      .then(() => {
        if (resolvedValuesError([source]) === null) {
          failing.delete(source as object);
        }
      })
      .catch(() => {});
  }
}
