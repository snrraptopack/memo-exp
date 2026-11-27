export type RouteParamValue = string | number | boolean | bigint;

export type RouteQueryValue =
  | RouteParamValue
  | null
  | undefined
  | readonly (RouteParamValue | null | undefined)[];

export type RouteQueryInput = Readonly<Record<string, RouteQueryValue>>;

export type ParsedRouteQuery = Readonly<
  Record<string, string | readonly string[]>
>;

type SegmentParam<Segment extends string> =
  Segment extends `:${infer Name}`
    ? Name extends '' ? never : Name
    : Segment extends '*'
      ? '*'
    : never;

type PathParamNames<Path extends string> =
  Path extends `${infer Head}/${infer Tail}`
    ? SegmentParam<Head> | PathParamNames<Tail>
    : SegmentParam<Path>;

export type RouteParams<Path extends string> =
  string extends Path
    ? Record<string, RouteParamValue>
    : [PathParamNames<Path>] extends [never]
      ? Record<never, never>
      : { [Name in PathParamNames<Path>]: RouteParamValue };

export interface RouteMatch {
  readonly id: string;
  readonly pattern: string;
  readonly pathname: string;
  readonly params: Readonly<Record<string, string>>;
  readonly metadata?: unknown;
}

export interface RoutePatternDefinition {
  readonly id: string;
  readonly pattern: string;
  readonly parentId?: string;
  readonly metadata?: unknown;
}

export type NavigationType = 'load' | 'push' | 'replace' | 'pop';

/** The read-only portion of URLSearchParams exposed by route state. */
export interface RouteQuery extends Iterable<[string, string]> {
  readonly size: number;
  get(name: string): string | null;
  getAll(name: string): string[];
  has(name: string, value?: string): boolean;
  entries(): URLSearchParamsIterator<[string, string]>;
  keys(): URLSearchParamsIterator<string>;
  values(): URLSearchParamsIterator<string>;
  forEach(
    callback: (value: string, key: string, query: RouteQuery) => void,
    thisArg?: unknown,
  ): void;
  toString(): string;
}

export interface RouteLocationSnapshot {
  readonly href: string;
  readonly pathname: string;
  readonly search: string;
  readonly query: RouteQuery;
  readonly hash: string;
  readonly state: unknown;
  readonly navigationType: NavigationType;
  readonly signal: AbortSignal;
  /**
   * Routes that can't show at this location: their `$routed` returned an error response
   * (`preparation.ts`). A resolver matches as if they weren't there, so a catch-all shows instead.
   */
  readonly skippedRoutes?: ReadonlySet<string>;
}

export interface RouteSnapshot {
  readonly href: string;
  readonly pathname: string;
  readonly search: string;
  readonly query: RouteQuery;
  readonly hash: string;
  readonly state: unknown;
  readonly navigationType: NavigationType;
  readonly params: Readonly<Record<string, string>>;
  readonly matches: readonly RouteMatch[];
  readonly matched: RouteMatch | null;
  readonly signal: AbortSignal;
}

export interface RouteState {
  readonly href: string;
  readonly pathname: string;
  readonly search: string;
  readonly query: RouteQuery;
  readonly hash: string;
  readonly state: unknown;
  readonly navigationType: NavigationType;
  readonly params: Readonly<Record<string, string>>;
  readonly matches: readonly RouteMatch[];
  readonly matched: RouteMatch | null;
  readonly signal: AbortSignal;
  /** A navigation is waiting for its page: a `$routed` loader, or a lazy route's code (`waiting.ts`). */
  readonly pending: boolean;
  /** The page that navigation is loading, or null. */
  readonly next: RouteNavigationLocation | null;
}

/**
 * Application-owned server types available to extracted `$routed`
 * preparations. The Vite integration augments this registry from the
 * application's server config without making the router depend on the server
 * package.
 */
export interface RoutedTypeRegistry {}

type RegisteredRoutedApplication = RoutedTypeRegistry extends {
  application: infer TApplication;
}
  ? TApplication
  : Record<string, never>;

export type RegisteredRoutedState = RegisteredRoutedApplication extends {
  state: infer TLocals extends object;
}
  ? TLocals
  : Record<string, never>;

export type RegisteredRoutedPlatform = RegisteredRoutedApplication extends {
  platform?: infer TPlatform;
}
  ? TPlatform
  : unknown;

export type RegisteredRoutedServices = RegisteredRoutedApplication extends {
  services: infer TServices extends object;
}
  ? TServices
  : Record<string, never>;

/** Mutable application-owned bag retained for one `$routed` preparation. */
export interface RoutedCacheState {
  [key: string]: unknown;
}

/** Context supplied to a compiler-extracted `$routed` preparation. */
export interface RoutedContext<
  TParams extends Readonly<Record<string, string>> = Readonly<
    Record<string, string>
  >,
  TLocals extends object = RegisteredRoutedState,
  TPlatform = RegisteredRoutedPlatform,
  TServices extends object = RegisteredRoutedServices,
> {
  /** Route-level data cache state retained across matching navigations. */
  readonly routeState: RoutedCacheState;
  readonly params: TParams;
  readonly url: URL;
  readonly query: RouteQuery;
  readonly request: Request;
  /** Application request state. Reading it makes the preparation server-backed. */
  readonly state: TLocals;
  readonly platform: TPlatform | undefined;
  readonly services: TServices;
  readonly signal: AbortSignal;
}

export type RoutedPreparation<
  TResult,
  TParams extends Readonly<Record<string, string>> = Readonly<
    Record<string, string>
  >,
  TLocals extends object = RegisteredRoutedState,
  TPlatform = RegisteredRoutedPlatform,
  TServices extends object = RegisteredRoutedServices,
> = (
  context: RoutedContext<TParams, TLocals, TPlatform, TServices>,
) => TResult;

export interface NavigateOptions<Path extends string = string> {
  readonly params?: RouteParams<Path>;
  readonly query?: RouteQueryInput;
  readonly hash?: string;
  readonly state?: unknown;
  readonly replace?: boolean;
}

export interface RelativeNavigateOptions<Path extends string = string>
  extends NavigateOptions<Path> {
  /** Path used as the relative base. Defaults to the active pathname. */
  readonly from?: string;
}

export type NavigateArguments<Path extends string> =
  string extends Path
    ? [options?: NavigateOptions<Path>]
    : keyof RouteParams<Path> extends never
      ? [options?: NavigateOptions<Path>]
      : [options: NavigateOptions<Path> & { readonly params: RouteParams<Path> }];

export type RelativeNavigateArguments<Path extends string> =
  string extends Path
    ? [options?: RelativeNavigateOptions<Path>]
    : keyof RouteParams<Path> extends never
      ? [options?: RelativeNavigateOptions<Path>]
      : [options: RelativeNavigateOptions<Path> & { readonly params: RouteParams<Path> }];

export type RouteListener = (snapshot: RouteSnapshot) => void;

export type RouteSelector<Value> = (route: RouteState) => Value;

export type RouteSelectionListener<Value> = (
  value: Value,
  route: RouteState,
) => void;

export type RouteSelectionEquality<Value> = (
  previous: Value,
  next: Value,
) => boolean;

export interface RouteNavigationLocation {
  readonly href: string;
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
  readonly state: unknown;
}

export interface RouteNavigation {
  readonly id: number;
  readonly from: RouteNavigationLocation;
  readonly to: RouteNavigationLocation;
  readonly type: Exclude<NavigationType, 'load'>;
}

export interface RouteRedirect {
  readonly to: string | URL;
  readonly replace?: boolean;
  readonly state?: unknown;
}

export type RouteNavigationDecision = boolean | void | RouteRedirect;

/** A synchronous navigation guard. Async work belongs to the data boundary. */
export type RouteNavigationBlocker = (
  navigation: RouteNavigation,
) => RouteNavigationDecision;

export type RouteNavigationPhase =
  | 'start'
  | 'prepare'
  | 'redirect'
  | 'blocked'
  | 'error'
  | 'complete';

export interface RouteNavigationEvent {
  readonly phase: RouteNavigationPhase;
  readonly navigation: RouteNavigation;
  readonly redirect?: RouteRedirect;
  readonly error?: unknown;
  /** Re-run the failed destination preparation. Present only for `error`. */
  readonly retry?: () => RouteNavigationResult;
}

export type RouteNavigationListener = (event: RouteNavigationEvent) => void;

export type RouteNavigationSettledResult =
  | {
      readonly status: 'completed';
      readonly navigation: RouteNavigation;
      readonly redirects: number;
    }
  | {
      readonly status: 'blocked';
      readonly navigation: RouteNavigation;
      readonly redirects: number;
    };

export type RouteNavigationResult =
  | RouteNavigationSettledResult
  | {
      /** Entry preparation or first destination DOM activation is still pending. */
      readonly status: 'preparing';
      readonly navigation: RouteNavigation;
      readonly redirects: number;
      readonly finished: Promise<RouteNavigationSettledResult>;
    };

export function redirectRoute(
  to: string | URL,
  options: Omit<RouteRedirect, 'to'> = {},
): RouteRedirect {
  return Object.freeze({ to, ...options });
}

export type RouteResolver = (
  location: RouteLocationSnapshot,
) => readonly RouteMatch[];

export interface PatternMatch {
  readonly pattern: string;
  readonly pathname: string;
  readonly params: Readonly<Record<string, string>>;
  readonly consumed: string;
  readonly remaining: string;
}

export interface MatchPatternOptions {
  readonly end?: boolean;
}

/**
 * Open application route registry. The Vite plugin's generated
 * `.auwla/routes.d.ts` augments this interface with the application's
 * expanded route patterns; outside an application (or before generation)
 * it stays empty so path types fall back to `string` instead of `never`.
 */
export interface RouteTable {}

/**
 * Path accepted by `navigate()`/`navigateRelative()`. When the generated
 * registry is present this unions the application's route patterns (for
 * autocomplete) with `string` so runtime-computed destinations still
 * compile; parameter checking still comes from the literal pattern.
 */
export type ApplicationRoutePath = [keyof RouteTable] extends [never]
  ? string
  : Extract<keyof RouteTable, string> | (string & {});

export interface RouteTableMatcher {
  /**
   * The most specific route for `pathname`. With `accept`, a route it refuses doesn't match, and
   * the search goes on to the next most specific one (a parameter, then a wildcard).
   */
  match(pathname: string, accept?: (id: string) => boolean): RouteMatch | null;
  resolve(location: RouteLocationSnapshot): readonly RouteMatch[];
}

export interface RouteManifestEntry extends RoutePatternDefinition {
  readonly fullPattern: string;
  readonly depth: number;
}

export interface RouteManifest extends RouteTableMatcher {
  readonly entries: readonly RouteManifestEntry[];
  get(id: string): RouteManifestEntry | undefined;
  matchAll(pathname: string): readonly RouteMatch[];
  build(
    id: string,
    options?: NavigateOptions<string>,
  ): string;
}
