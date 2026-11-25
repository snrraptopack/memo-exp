/**
 * `route.query`: a read-only view of the search string. The `URLSearchParams` behind it is parsed
 * only when something reads it, since most navigations never look at the query.
 */
import type { RouteQuery } from './types';

const parsedQueries = new WeakMap<LazyRouteQuery, URLSearchParams>();

class LazyRouteQuery implements RouteQuery {
  private readonly _search: string;

  constructor(search: string) {
    this._search = search;
  }

  private _ensure(): URLSearchParams {
    let params = parsedQueries.get(this);
    if (params === undefined) {
      params = new URLSearchParams(this._search);
      parsedQueries.set(this, params);
    }
    return params;
  }

  get size(): number {
    return this._ensure().size;
  }

  get(name: string): string | null {
    return this._ensure().get(name);
  }

  getAll(name: string): string[] {
    return this._ensure().getAll(name);
  }

  has(name: string, value?: string): boolean {
    return this._ensure().has(name, value);
  }

  entries(): URLSearchParamsIterator<[string, string]> {
    return this._ensure().entries();
  }

  keys(): URLSearchParamsIterator<string> {
    return this._ensure().keys();
  }

  values(): URLSearchParamsIterator<string> {
    return this._ensure().values();
  }

  forEach(
    callback: (value: string, key: string, query: RouteQuery) => void,
    thisArg?: unknown,
  ): void {
    const params = this._ensure();
    params.forEach((value, key) => callback.call(thisArg, value, key, this as RouteQuery));
  }

  toString(): string {
    return this._search.startsWith('?') ? this._search.slice(1) : this._search;
  }

  [Symbol.iterator](): URLSearchParamsIterator<[string, string]> {
    return this._ensure()[Symbol.iterator]();
  }
}

export function readonlyQuery(search: string): RouteQuery {
  return Object.freeze(new LazyRouteQuery(search));
}
