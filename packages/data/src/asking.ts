/** Who asks for the requests being made now, and what each asker has asked for already. */
import { makeStore } from '@auwla/runtime';
import type { FetchResource } from './types';

/** Who asks now, if it keeps what it asked for. */
let asker: object | null = null;

/**
 * Runs `ask`, in which `$fetch` and `$read` give `who` the request it has already when it asks for the same thing again. A
 * render that makes a request where it uses it runs again after the answer. A new request there would start a failed one
 * anew, whose failure would run the render again, and a new read of an answered promise would wait for it again, both
 * without end. And each run would leave one more reader for every answer to tell.
 */
export function askingFor<T>(who: object, ask: () => T): T {
  const outer = asker;
  asker = who;
  try {
    return ask();
  } finally {
    asker = outer;
  }
}

/** The requests of one runtime. Kept with it, what one page of a server asked for never reaches another, whoever asks. */
export interface AskedStore<Key> {
  asked?: WeakMap<object, Map<Key, FetchResource<unknown>>>;
}

/** What whoever asks now has asked `store` for, by what makes it the same request. Undefined when nobody keeps it. */
export function askedOf<Key>(store: AskedStore<Key>): Map<Key, FetchResource<unknown>> | undefined {
  if (asker === null) return undefined;

  const all = store.asked ??= makeStore(() => new WeakMap());
  let requests = all.get(asker);
  if (requests === undefined) all.set(asker, requests = new Map());
  return requests;
}
