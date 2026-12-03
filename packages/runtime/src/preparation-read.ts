import { getEntity, type PreparationSite } from './kernel';

/** @internal Compiler-owned read scope. Ordinary mounted renders are a no-op. */
export function readPreparationScope<T>(owner: string, site: PreparationSite, read: () => T): T {
  const preparation = getEntity(owner)?.preparation;
  return preparation === undefined ? read() : preparation.collect(owner, read, site);
}

/** @internal A branch can disappear without unregistering its enclosing owner. */
export function releasePreparationRead(owner: string, site: PreparationSite): void {
  getEntity(owner)?.preparation?.releaseRead(owner, site);
}
