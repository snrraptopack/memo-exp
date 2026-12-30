/** Navigation discovers preparation work without importing its execution code. */
import { browserWindow } from './route-environment';
import type { RouteMatch } from './types';
import type { RoutedPreparationInput, RoutedPreparationOutcome, RoutedPreparationMetadata } from './preparation';
import type { CoreRouteRuntime as RouteRuntime } from './runtime';
import { getRouteModuleLoader } from './module-loader-slot';

export interface RoutePreparationTransaction {
  prepare(match: RouteMatch): Promise<RoutedPreparationOutcome | undefined>;
  commit(): void;
}
type PreparationRunner = (runtime: RouteRuntime, input: RoutedPreparationInput) => RoutePreparationTransaction;
type RedirectPathResolver = (fromPathname: string, to: string) => string;
let runner: PreparationRunner | undefined;
let redirectResolver: RedirectPathResolver | undefined;

export function installRoutePreparationRunner(preparation: PreparationRunner): void {
  runner = preparation;
}

export function installRedirectPathResolver(resolve: RedirectPathResolver): void {
  redirectResolver = resolve;
}

export function resolveRedirectPath(fromPathname: string, to: string): string {
  if (redirectResolver !== undefined) return redirectResolver(fromPathname, to);
  if (to.startsWith('/')) return to;
  const base = fromPathname.endsWith('/') ? fromPathname : `${fromPathname}/`;
  return new URL(to, `http://auwla.local${base}`).pathname;
}

export function hasRoutedPreparations(matches: readonly RouteMatch[]): boolean {
  return matches.some(match => {
    const metadata = match.metadata as RoutedPreparationMetadata | undefined;
    return (metadata?.preparations?.length ?? 0) > 0 || typeof metadata?.moduleLoader === 'function';
  });
}

const RELOADED = 'auwla:reloaded-for-module';

/**
 * After a deploy, a page that was open asks for a route's file the server no longer has, and the
 * browser's import fails with a `TypeError`. The page is loaded anew at the destination, where the
 * new files are. Once: if that page fails the same way within 30 seconds, the error stands.
 *
 * A native app has all of its files in it, so there the error always stands.
 */
function loadAnew(error: unknown, href: string): boolean {
  if (!(error instanceof TypeError) || browserWindow() === undefined || typeof location === 'undefined') return false;
  // Navigation stays on this origin: only the path, query and hash of the destination matter.
  const destination = new URL(href, location.href);
  const target = new URL(destination.pathname + destination.search + destination.hash, location.href).href;
  let previous: string | null = null;
  try { previous = sessionStorage.getItem(RELOADED); } catch { /* storage may be refused */ }
  const [at, last] = previous?.split(' ', 2) ?? [];
  if (last === target && Date.now() - Number(at) < 30_000) return false;
  try { sessionStorage.setItem(RELOADED, `${Date.now()} ${target}`); } catch { /* storage may be refused */ }
  location.assign(target);
  return true;
}

/** One parent-to-child pipeline; a parent gate can stop a later module load. */
export async function prepareRoutedMatches(
  runtime: RouteRuntime, matches: readonly RouteMatch[], input: RoutedPreparationInput,
): Promise<RoutedPreparationOutcome> {
  input.signal.throwIfAborted();
  let transaction: RoutePreparationTransaction | undefined;
  const loadModules = getRouteModuleLoader();
  for (const match of matches) {
    if (loadModules !== undefined) {
      const loaded = await loadModules([match], input.signal).then(() => true, (error: unknown) => {
        if (loadAnew(error, input.href)) return false;
        throw error;
      });
      // The browser is leaving for the page anew; nothing here is shown in the meantime.
      if (!loaded) return new Promise<never>(() => {});
    } else if (typeof (match.metadata as RoutedPreparationMetadata | undefined)?.moduleLoader === 'function') {
      throw new Error('auwla: route module capability is not installed');
    }
    if (runner !== undefined) {
      transaction ??= runner(runtime, input);
      const outcome = await transaction.prepare(match);
      // A failed route stops here too: its children don't show, so they don't prepare.
      if (outcome?.kind === 'redirect' || outcome?.kind === 'error') return outcome;
    } else if (((match.metadata as RoutedPreparationMetadata | undefined)?.preparations?.length ?? 0) > 0) {
      throw new Error('auwla: route preparation capability is not installed');
    }
  }
  input.signal.throwIfAborted();
  transaction?.commit();
  return {kind:'data',data:undefined};
}
