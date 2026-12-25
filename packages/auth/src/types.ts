import type {
  ErrorResponse,
  GuardedState,
  JsonResponse,
  RegisteredServerPlatform,
  RegisteredServerServices,
  RegisteredServerState,
  ServerApplication,
  ServerAuthHandler,
  ServerContext,
  ServerGuard,
} from '@auwla/server';
import type {
  CustomOAuthProviderConfig,
  OAuthProfile,
  OAuthProviderConfig,
  OAuthProviderDefinition,
  OAuthProvidersConfig,
} from './oauth/types';

export type {
  CustomOAuthProviderConfig,
  OAuthProfile,
  OAuthProviderConfig,
  OAuthProviderDefinition,
  OAuthProvidersConfig,
};

/** Standard error payload returned by `@auwla/auth` so `$forms` renders `err.message`. */
export interface AuthErrorBody {
  readonly message: string;
  /** Set where a page may act on the reason: `verifyEmail` needs the password (`requirePasswordToVerify`). */
  readonly code?: 'password_required';
}

/** Standard JSON or typed error response returned by auth action helpers. */
export type AuthResult<T> = JsonResponse<T> | ErrorResponse<AuthErrorBody>;

/** Built-in user shape. Apps may extend this interface with custom fields (e.g. `role`). */
export interface AuthUser {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
  readonly emailVerified: boolean;
  readonly image?: string | null;
  readonly createdAt: string;
  readonly [key: string]: unknown;
}

/** User record persisted by an `AuthStore`. Password hashes live outside `user` to avoid leaks. */
export interface AuthStoredUser<TUser extends AuthUser = AuthUser> {
  readonly user: TUser;
  readonly passwordHash?: string | null;
  /**
   * Monotonic credential/session epoch incremented on password change or account-wide
   * session revocation. Used to reject sessions issued from stale sign-ins.
   */
  readonly sessionVersion?: number;
}

/** Active session resolved by `auth.session(ctx)`. */
export interface AuthSession<TUser extends AuthUser = AuthUser> {
  readonly id: string;
  readonly userId: string;
  readonly expiresAt: string;
  readonly user: TUser;
  readonly [key: string]: unknown;
}

/** Session record persisted by an `AuthStore`. */
export interface AuthSessionRecord {
  readonly id: string;
  readonly userId: string;
  /** Expiration timestamp in Unix milliseconds. */
  readonly expiresAt: number;
  /**
   * When provided to `createSession()`, stores must atomically verify the user's current
   * `sessionVersion` still matches and return `false` without inserting if credentials changed.
   */
  readonly sessionVersion?: number;
}

/**
 * What a one-time token is for. An `'attempt'` is never sent to anyone: it counts tries at one
 * password, or emails asked for by one address (`limits`), until it expires.
 */
export type AuthTokenPurpose = 'verify' | 'reset' | 'magic-link' | 'attempt';

/** Hashed one-time token persisted by an `AuthStore`. Raw tokens are never stored. */
export interface AuthTokenRecord {
  readonly tokenHash: string;
  readonly purpose: AuthTokenPurpose;
  readonly email: string;
  readonly userId?: string;
  /** Expiration timestamp in Unix milliseconds. */
  readonly expiresAt: number;
}

/** Linked external OAuth account stored by an `AuthStore`. */
export interface AuthOAuthAccount {
  readonly provider: string;
  readonly providerUserId: string;
  readonly userId: string;
  readonly email?: string | null;
}

/** Input passed to `AuthStore.createUser`. */
export interface CreateUserInput {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
  readonly emailVerified: boolean;
  readonly image?: string | null;
  readonly createdAt: string;
  readonly passwordHash: string | null;
}

/** Patch passed to `AuthStore.updateUser`. */
export interface UpdateUserInput {
  readonly name?: string | null;
  readonly emailVerified?: boolean;
  readonly image?: string | null;
  readonly passwordHash?: string | null;
  /**
   * When `true`, atomically apply the update ONLY if the user is currently unverified
   * (`emailVerified === false`), returning `null` if already verified or missing.
   */
  readonly onlyIfUnverified?: boolean;
}

/**
 * Transactional storage contract for `@auwla/auth`'s built-in mode.
 * Shipped implementations: `sqliteStore(db)`, `postgresStore(client)`, `d1Store(db)` (Cloudflare D1)
 * and `memoryStore()` (tests). For another database, implement this interface against a strongly consistent / transactional database (D1, Postgres, SQLite,
 * Durable Object SQLite) — eventually consistent KV stores cannot guarantee single-use token consumption
 * or complete session revocation.
 */
export interface AuthStore<TUser extends AuthUser = AuthUser> {
  getUserById(id: string): Promise<AuthStoredUser<TUser> | null>;
  getUserByEmail(email: string): Promise<AuthStoredUser<TUser> | null>;
  createUser(input: CreateUserInput): Promise<AuthStoredUser<TUser>>;
  updateUser(id: string, patch: UpdateUserInput): Promise<AuthStoredUser<TUser> | null>;

  /**
   * Persist a session. When `session.sessionVersion` is provided, atomically verify that the
   * user's current `sessionVersion` still matches; return `false` without inserting if it changed.
   */
  createSession(session: AuthSessionRecord): Promise<boolean>;
  getSession(id: string): Promise<AuthSessionRecord | null>;
  deleteSession(id: string): Promise<void>;
  /**
   * Revoke sessions for `userId`.
   * - Without `options.beforeVersion`: atomically increment `users.session_version` and delete all
   *   sessions for `userId` (used on password reset / log-out-all).
   * - With `options.beforeVersion`: delete only sessions strictly older than `beforeVersion`
   *   without incrementing `users.session_version` again (used right after an atomic credential
   *   claim so concurrent verified sign-ins are not signed out).
   */
  deleteUserSessions(userId: string, options?: { readonly beforeVersion?: number }): Promise<void>;

  createToken(token: AuthTokenRecord): Promise<void>;
  /**
   * Atomically look up and delete a token if present and unexpired.
   * Must return `null` on missing, expired, or already-consumed tokens.
   */
  consumeToken(purpose: AuthTokenPurpose, tokenHash: string): Promise<AuthTokenRecord | null>;
  /**
   * Delete every token of this purpose for `email` (lowercase). Called once a password is reset, so
   * that older reset and sign-in links stop working. Without it they last until they expire.
   */
  deleteTokens?(purpose: AuthTokenPurpose, email: string): Promise<void>;
  /**
   * Add one to the count kept for `key`, and give the new count and when it starts over (Unix ms).
   * The first one, or the first after the count expired, starts it at 1 and ends it at `expiresAt`.
   *
   * In one atomic step, so that of many at once each gets a number of its own. `limits` count with
   * it, and start over with `deleteTokens('attempt', key)`. Without both, each process counts for
   * itself.
   */
  countAttempt?(key: string, expiresAt: number): Promise<{ readonly count: number; readonly expiresAt: number }>;
  /** Delete expired tokens and sessions. Called now and then, after an answer. */
  deleteExpired?(): Promise<void>;

  getOAuthAccount(provider: string, providerUserId: string): Promise<AuthOAuthAccount | null>;
  linkOAuthAccount(account: AuthOAuthAccount): Promise<void>;
}

/** Transactional email callbacks run in `@auwla/server`'s `after()`. */
export interface EmailCallbacks<TUser extends AuthUser = AuthUser> {
  readonly sendVerification?: (params: {
    readonly user: TUser;
    readonly url: string;
    readonly token: string;
  }) => void | Promise<void>;
  readonly sendPasswordReset?: (params: {
    readonly user: TUser;
    readonly url: string;
    readonly token: string;
  }) => void | Promise<void>;
  readonly sendMagicLink?: (params: {
    readonly email: string;
    readonly user: TUser | null;
    readonly url: string;
    readonly token: string;
  }) => void | Promise<void>;
  /** Path appended to request origin when building verification links. Default `'/verify-email'`. */
  readonly verifyPath?: string;
  /** Path appended to request origin when building password reset links. Default `'/reset-password'`. */
  readonly resetPath?: string;
  /** Path appended to request origin when building magic links. Default `'/magic-link'`. */
  readonly magicLinkPath?: string;
}

/** At most `max` in any `window`, in seconds. */
export interface AuthLimit {
  readonly max: number;
  readonly window: number;
}

/** How often something may be tried before the answer is a `429` with `Retry-After`. */
export interface AuthLimits {
  /**
   * Wrong passwords for one account. Default 10 in 15 minutes. A browser that signed in to the
   * account before is counted apart, so nobody can lock its owner out.
   */
  readonly signIn?: AuthLimit | false;
  /** Emails of one kind (verification, reset, magic link) to one address. Default 5 in an hour. */
  readonly email?: AuthLimit | false;
}

/** Configuration for built-in Web Crypto auth mode. */
export interface BuiltInAuthConfig<TUser extends AuthUser = AuthUser> {
  readonly store: AuthStore<TUser>;
  /** Secret used to sign OAuth state cookies (at least 16 characters recommended). */
  readonly secret: string;
  /**
   * Your site's address, like `'https://example.com'`: where the links in emails and the OAuth
   * callback go. Needed to send emails in production, since a request's own `Host` can't be trusted.
   */
  readonly baseUrl?: string;
  /** Base route prefix for HTTP auth endpoints (OAuth start/callback). Default `'/api/auth'`. */
  readonly basePath?: string;
  /** Session cookie name. Default `'auwla_session'`. */
  readonly cookieName?: string;
  /** Optional cookie Domain attribute. */
  readonly cookieDomain?: string;
  /** Session lifetime in seconds. Default `2592000` (30 days). */
  readonly sessionMaxAge?: number;
  /** Minimum password length on sign-up and reset. Default `8`. */
  readonly minPasswordLength?: number;
  /** Maximum password length on sign-up and reset. Default `128`. */
  readonly maxPasswordLength?: number;
  /** When `true`, `signIn` requires `user.emailVerified === true` (returns `403` otherwise). */
  readonly requireEmailVerification?: boolean;
  /**
   * When `true`, `verifyEmail` also needs the password chosen at sign-up, unless the link is opened in
   * the browser that signed up. Otherwise someone can sign up with another person's email, and their
   * password works once that person opens the link. Default `false`.
   */
  readonly requirePasswordToVerify?: boolean;
  /** How many passwords may be tried and emails asked for. On by default; `false` for no limits. */
  readonly limits?: AuthLimits | false;
  /** Email verification token TTL in seconds. Default `3600` (1 hour). */
  readonly verificationTokenTtl?: number;
  /** Password reset token TTL in seconds. Default `3600` (1 hour). */
  readonly resetTokenTtl?: number;
  /** Magic link token TTL in seconds. Default `900` (15 minutes). */
  readonly magicLinkTokenTtl?: number;
  /** Additional trusted origins for cross-origin mutation checks. */
  readonly trustedOrigins?: readonly string[];
  /** Transactional email callbacks triggered via `after()`. */
  readonly email?: EmailCallbacks<TUser>;
  /** Built-in GitHub / Google OAuth 2.0 + PKCE providers. */
  readonly oauth?: OAuthProvidersConfig;
  /** Optional hook invoked when a background `after()` email callback throws. */
  readonly onBackgroundError?: (error: unknown, kind: AuthTokenPurpose) => void;
}

/** Sign-in payload for email/password authentication. */
export interface SignInInput {
  readonly email: string;
  readonly password: string;
}

/** Sign-up payload for email/password registration. */
export interface SignUpInput {
  readonly name?: string | null;
  readonly email: string;
  readonly password: string;
}

/** Password reset completion payload. */
export interface ResetPasswordInput {
  readonly token: string;
  readonly password: string;
}

/** Options for `auth.require(allow?, options?)`. */
export interface RequireAuthOptions {
  /** Message returned on `401` when no session exists. Default `'Sign in to continue.'`. */
  readonly unauthenticated?: string;
  /** Message returned on `403` when `allow(session, ctx)` returns false. Default `'Forbidden.'`. */
  readonly forbidden?: string;
}

/**
 * Pluggable backend provider contract (implemented by `@auwla/auth/better-auth`
 * or custom enterprise adapters).
 */
export interface AuthProvider<
  TUser = AuthUser,
  TSession = AuthSession<TUser & AuthUser>,
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> {
  readonly basePath?: string;
  getSession(ctx: ServerContext<TLocals, TPlatform, TServices>): Promise<TSession | null>;
  signIn(
    ctx: ServerContext<TLocals, TPlatform, TServices>,
    input: SignInInput,
  ): Promise<AuthResult<TUser>>;
  signUp(
    ctx: ServerContext<TLocals, TPlatform, TServices>,
    input: SignUpInput,
  ): Promise<AuthResult<TUser>>;
  signOut(
    ctx: ServerContext<TLocals, TPlatform, TServices>,
  ): Promise<AuthResult<{ readonly ok: true }>>;
  sendVerification?(
    ctx: ServerContext<TLocals, TPlatform, TServices>,
    email?: string,
  ): Promise<AuthResult<{ readonly ok: true }>>;
  verifyEmail?(
    ctx: ServerContext<TLocals, TPlatform, TServices>,
    token: string,
  ): Promise<AuthResult<TUser>>;
  requestPasswordReset?(
    ctx: ServerContext<TLocals, TPlatform, TServices>,
    email: string,
  ): Promise<AuthResult<{ readonly ok: true }>>;
  resetPassword?(
    ctx: ServerContext<TLocals, TPlatform, TServices>,
    input: ResetPasswordInput,
  ): Promise<AuthResult<{ readonly ok: true }>>;
  sendMagicLink?(
    ctx: ServerContext<TLocals, TPlatform, TServices>,
    email: string,
  ): Promise<AuthResult<{ readonly ok: true }>>;
  verifyMagicLink?(
    ctx: ServerContext<TLocals, TPlatform, TServices>,
    token: string,
  ): Promise<AuthResult<TUser>>;
  forward?(
    ctx: ServerContext<TLocals, TPlatform, TServices>,
    path: string,
    body?: unknown,
  ): Promise<Response>;
  handle(
    ctx: ServerContext<TLocals, TPlatform, TServices>,
  ): Promise<Response | null>;
}

/** Options accepted when delegating to an external `AuthProvider` (such as `betterAuthProvider`). */
export interface ProviderAuthOptions<
  TUser,
  TSession,
  TLocals extends object,
  TPlatform,
  TServices extends object,
> {
  readonly provider: AuthProvider<TUser, TSession, TLocals, TPlatform, TServices>;
  readonly basePath?: string;
  readonly trustedOrigins?: readonly string[];
}

/** Lazy per-request config resolver for built-in mode (ideal for Cloudflare Workers `platform.env`). */
export type BuiltInAuthFactory<
  TUser extends AuthUser,
  TLocals extends object,
  TPlatform,
  TServices extends object,
> = (
  ctx: ServerContext<TLocals, TPlatform, TServices>,
) => BuiltInAuthConfig<TUser> | Promise<BuiltInAuthConfig<TUser>>;

/** Options accepted by `createAuth(define, options)`. */
export type CreateAuthOptions<
  TUser = AuthUser,
  TSession = AuthSession<TUser & AuthUser>,
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> =
  | (TUser extends AuthUser ? BuiltInAuthConfig<TUser> : never)
  | (TUser extends AuthUser
      ? {
          readonly basePath?: string;
          readonly resolve: BuiltInAuthFactory<TUser, TLocals, TPlatform, TServices>;
        }
      : never)
  | ProviderAuthOptions<TUser, TSession, TLocals, TPlatform, TServices>;

/**
 * The context of any route, server function or middleware of the app. Whatever its `state`: after a
 * guard it has another type, and nothing here reads it.
 */
export type AuthContext<TPlatform, TServices extends object> = ServerContext<object, TPlatform, TServices>;

/**
 * What `auth.session()` needs to find the session: the request it came with. A page's `$routed` has to
 * name the fields it reads, so it passes `{ request }`, and `platform` too on Cloudflare, where
 * `createAuth`'s `resolve` reads it.
 */
export type SessionContext<TPlatform, TServices extends object> =
  & Pick<AuthContext<TPlatform, TServices>, 'request'>
  & Partial<Pick<AuthContext<TPlatform, TServices>, 'url' | 'params' | 'state' | 'platform' | 'services' | 'requestId'>>;

/** Unified Auwla auth controller returned by `createAuth(...)`. */
export interface AuwlaAuth<
  TUser = AuthUser,
  TSession = AuthSession<TUser & AuthUser>,
  TLocals extends object = RegisteredServerState,
  TPlatform = RegisteredServerPlatform,
  TServices extends object = RegisteredServerServices,
> extends ServerAuthHandler<TLocals, TPlatform, TServices> {
  /** Base HTTP path mounted by `app.auth(auth)`. Default `'/api/auth'`. */
  readonly basePath: string;

  /**
   * Resolve the current session for this request.
   * Cached per `ctx.request` in a `WeakMap` so calling it across middleware and handlers
   * hits storage only once per request. In a page's `$routed`: `auth.session({ request })`.
   */
  session(ctx: SessionContext<TPlatform, TServices>): Promise<TSession | null>;

  /**
   * A guard (`define.guard`) that lets signed-in people in: `401` for anyone else, and `403` when
   * `allow(session, ctx)` returns `false`. Use it as middleware, or make functions with it, whose
   * `state.session` is the session, never null:
   *
   *     export const member = auth.require();
   *     export const myOrders = member.function({ async get({ state }) { … state.session.user.id … } });
   */
  require(
    allow?: (
      session: TSession,
      ctx: ServerContext<TLocals, TPlatform, TServices>,
    ) => boolean | Promise<boolean>,
    options?: RequireAuthOptions,
  ): ServerGuard<TLocals, GuardedState<TLocals, { session: TSession }>, TPlatform, TServices>;

  signIn(ctx: AuthContext<TPlatform, TServices>, input: SignInInput): Promise<AuthResult<TUser>>;
  signUp(ctx: AuthContext<TPlatform, TServices>, input: SignUpInput): Promise<AuthResult<TUser>>;
  signOut(ctx: AuthContext<TPlatform, TServices>): Promise<AuthResult<{ readonly ok: true }>>;

  /** To `email`, or to the signed-in person. */
  sendVerification(ctx: AuthContext<TPlatform, TServices>, email?: string): Promise<AuthResult<{ readonly ok: true }>>;
  /** `password` is asked for with `requirePasswordToVerify` (`code: 'password_required'`). */
  verifyEmail(ctx: AuthContext<TPlatform, TServices>, token: string, password?: string): Promise<AuthResult<TUser>>;

  requestPasswordReset(ctx: AuthContext<TPlatform, TServices>, email: string): Promise<AuthResult<{ readonly ok: true }>>;
  resetPassword(ctx: AuthContext<TPlatform, TServices>, input: ResetPasswordInput): Promise<AuthResult<{ readonly ok: true }>>;

  sendMagicLink(ctx: AuthContext<TPlatform, TServices>, email: string): Promise<AuthResult<{ readonly ok: true }>>;
  verifyMagicLink(ctx: AuthContext<TPlatform, TServices>, token: string): Promise<AuthResult<TUser>>;

  /** Forward a JSON POST to an underlying provider path (e.g. Better Auth plugin endpoints). */
  forward(ctx: AuthContext<TPlatform, TServices>, path: string, body?: unknown): Promise<Response>;

  /** Handle HTTP auth routes under `basePath` (used automatically by `app.auth(auth)`). */
  handle(
    ctx: ServerContext<TLocals, TPlatform, TServices>,
  ): Promise<Response | null>;

  /** Convenience alias for `app.auth(auth)`. */
  mount(
    app: ServerApplication<TLocals, TPlatform, TServices>,
  ): ServerApplication<TLocals, TPlatform, TServices>;
}
