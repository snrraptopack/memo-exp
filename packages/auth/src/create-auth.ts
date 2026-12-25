import {
  after,
  deleteCookie,
  error,
  getCookie,
  json,
  setCookie,
  type ServerContext,
  type ServerDefinition,
} from '@auwla/server';
import { hashPassword, randomToken, sha256Hex, verifyNoPassword, verifyPassword } from './core/crypto';
import { knownDevice, rememberDevice } from './core/device';
import { attemptStore, countAttempt, forgetAttempts, limitOf, type AttemptStore } from './core/limits';
import {
  authError,
  baseOrigin,
  emailLinkOrigin,
  isHttpsRequest,
  isTrustedOrigin,
  isValidEmail,
  normalizeBasePath,
  normalizeEmail,
  sanitizeUser,
} from './core/http';
import { handleBuiltInOAuth } from './oauth';
import { memoryStore } from './stores/memory';
import type {
  AuthContext,
  AuthProvider,
  AuthResult,
  AuthSession,
  AuthStore,
  AuthTokenPurpose,
  AuthUser,
  AuwlaAuth,
  BuiltInAuthConfig,
  BuiltInAuthFactory,
  CreateAuthOptions,
  ProviderAuthOptions,
  RequireAuthOptions,
  ResetPasswordInput,
  SessionContext,
  SignInInput,
  SignUpInput,
} from './types';

const DEFAULT_COOKIE_NAME = 'auwla_session';
const DEFAULT_SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days
const DEFAULT_MIN_PASSWORD = 8;
const DEFAULT_MAX_PASSWORD = 128;
const DEFAULT_VERIFY_TTL = 60 * 60; // 1 hour
const DEFAULT_RESET_TTL = 60 * 60; // 1 hour
const DEFAULT_MAGIC_TTL = 15 * 60; // 15 minutes

/** One sign-in in this many also clears what expired. */
const CLEANUP_EVERY = 100;

function scheduleBackground(
  work: () => unknown,
  kind: AuthTokenPurpose,
  onBackgroundError?: (err: unknown, kind: AuthTokenPurpose) => void,
): void {
  const run = async (): Promise<void> => {
    try {
      await work();
    } catch (err) {
      if (onBackgroundError) {
        onBackgroundError(err, kind);
      } else {
        console.error(kind === 'attempt'
          ? '[auwla/auth] Clearing expired tokens and sessions failed:'
          : `[auwla/auth] Background ${kind} email callback failed:`, err);
      }
    }
  };
  try {
    after(run);
  } catch {
    // Invoked directly outside a serve() request (e.g., unit tests).
    void Promise.resolve().then(run);
  }
}

function isProviderOptions<
  TUser,
  TSession,
  TLocals extends object,
  TPlatform,
  TServices extends object,
>(
  options: CreateAuthOptions<TUser, TSession, TLocals, TPlatform, TServices>,
): options is ProviderAuthOptions<TUser, TSession, TLocals, TPlatform, TServices> {
  return 'provider' in options && options.provider !== undefined;
}

function isLazyBuiltInOptions<
  TUser extends AuthUser,
  TLocals extends object,
  TPlatform,
  TServices extends object,
>(
  options: unknown,
): options is { readonly basePath?: string; readonly resolve: BuiltInAuthFactory<TUser, TLocals, TPlatform, TServices> } {
  return (
    typeof options === 'object' &&
    options !== null &&
    'resolve' in options &&
    typeof (options as { resolve?: unknown }).resolve === 'function'
  );
}

function buildActionUrl(origin: string, path: string, token: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = new URL(normalizedPath, origin);
  url.searchParams.set('token', token);
  return url.toString();
}

/** The origins a mutation may come from besides the request's own: the site's address, and what the app adds. */
function ownOrigins(config: Pick<BuiltInAuthConfig, 'baseUrl' | 'trustedOrigins'>): readonly string[] | undefined {
  return config.baseUrl === undefined
    ? config.trustedOrigins
    : [baseOrigin(config.baseUrl), ...(config.trustedOrigins ?? [])];
}

/** For an email that would need a link to an address nobody vouched for (`emailLinkOrigin`). */
function noBaseUrl(): ReturnType<typeof authError> {
  console.error('[auwla/auth] No email was sent: set `baseUrl` in createAuth() to your site\'s address, like \'https://example.com\'. '
    + 'Its links can\'t use the request\'s own address, which whoever sends the request can choose.');
  return authError('Email is not configured.', 503);
}

const CONTEXT_FIELDS = ['url', 'params', 'state', 'platform', 'services', 'requestId'] as const;

/** `auth.session({ request })` with the rest of a context, which `resolve` or a provider may read. */
function wholeContext<TPlatform, TServices extends object>(
  ctx: SessionContext<TPlatform, TServices>,
): AuthContext<TPlatform, TServices> {
  // A route's or a function's own context, given as it is. `in`, since reading `requestId` makes one.
  if (CONTEXT_FIELDS.every((field) => field in ctx)) return ctx as AuthContext<TPlatform, TServices>;
  const { request } = ctx;
  return {
    request,
    url: ctx.url ?? new URL(request.url),
    params: ctx.params ?? {},
    state: ctx.state ?? {},
    platform: ctx.platform,
    services: ctx.services ?? {} as TServices,
    get requestId() { return ctx.requestId ?? request.headers.get('x-request-id') ?? ''; },
  };
}

/**
 * `auth.require()`: a guard that puts the session it found on `state`. `any`, since TypeScript can't
 * work out a guard's state while the app's own is still a type parameter; `AuwlaAuth.require` types it.
 */
function sessionGuard<TSession, TLocals extends object, TPlatform, TServices extends object>(
  define: ServerDefinition<TLocals, TPlatform, TServices>,
  sessionOf: (ctx: AuthContext<TPlatform, TServices>) => Promise<TSession | null>,
  allow?: (session: TSession, ctx: ServerContext<TLocals, TPlatform, TServices>) => boolean | Promise<boolean>,
  options?: RequireAuthOptions,
): any {
  return define.guard(async (ctx) => {
    const session = await sessionOf(ctx);
    if (session === null) return authError(options?.unauthenticated ?? 'Sign in to continue.', 401);
    if (allow !== undefined && !(await allow(session, ctx))) return authError(options?.forbidden ?? 'Forbidden.', 403);
    return { session };
  });
}

function validatePassword(
  password: string,
  config: { readonly minPasswordLength?: number; readonly maxPasswordLength?: number },
): string | null {
  const min = config.minPasswordLength ?? DEFAULT_MIN_PASSWORD;
  const max = config.maxPasswordLength ?? DEFAULT_MAX_PASSWORD;
  if (typeof password !== 'string' || password.length < min) {
    return `Password must be at least ${min} characters.`;
  }
  if (password.length > max) {
    return `Password must be at most ${max} characters.`;
  }
  return null;
}

/**
 * Create an Auwla auth controller bound to your `define` instance from `server/define.ts`.
 *
 * Supports:
 * 1. **Built-in Web Crypto mode** (static config or `{ resolve: (ctx) => config }` for Cloudflare Workers `platform.env`)
 * 2. **Pluggable provider mode** (`{ provider: betterAuthProvider(...) }`)
 *
 * Attach HTTP routes with `app.auth(auth)` and protect handlers with `auth.require(...)`.
 */
export function createAuth<
  TLocals extends object,
  TPlatform,
  TServices extends object,
  TUser,
  TSession,
>(
  define: ServerDefinition<TLocals, TPlatform, TServices>,
  options: ProviderAuthOptions<TUser, TSession, TLocals, TPlatform, TServices>,
): AuwlaAuth<TUser, TSession, TLocals, TPlatform, TServices>;
export function createAuth<
  TLocals extends object,
  TPlatform,
  TServices extends object,
  TUser extends AuthUser = AuthUser,
>(
  define: ServerDefinition<TLocals, TPlatform, TServices>,
  options: BuiltInAuthConfig<TUser>,
): AuwlaAuth<TUser, AuthSession<TUser>, TLocals, TPlatform, TServices>;
export function createAuth<
  TLocals extends object,
  TPlatform,
  TServices extends object,
  TUser extends AuthUser = AuthUser,
>(
  define: ServerDefinition<TLocals, TPlatform, TServices>,
  options: {
    readonly basePath?: string;
    readonly resolve: BuiltInAuthFactory<TUser, TLocals, TPlatform, TServices>;
  },
): AuwlaAuth<TUser, AuthSession<TUser>, TLocals, TPlatform, TServices>;
export function createAuth<
  TLocals extends object,
  TPlatform,
  TServices extends object,
  TUser = AuthUser,
  TSession = AuthSession<TUser & AuthUser>,
>(
  define: ServerDefinition<TLocals, TPlatform, TServices>,
  options: CreateAuthOptions<TUser, TSession, TLocals, TPlatform, TServices>,
): AuwlaAuth<TUser, TSession, TLocals, TPlatform, TServices> {
  const sessionCache = new WeakMap<Request, Promise<TSession | null>>();

  // --- Mode 1: Pluggable external provider (e.g. Better Auth) ---
  if (isProviderOptions(options)) {
    // Any context of the app has the state the provider was typed with, and maybe more (`AuthContext`).
    const provider = options.provider as unknown as AuthProvider<TUser, TSession, object, TPlatform, TServices>;
    const basePath = normalizeBasePath(options.basePath ?? provider.basePath);

    const resolveSession = (ctx: AuthContext<TPlatform, TServices>): Promise<TSession | null> => {
      const cached = sessionCache.get(ctx.request);
      if (cached !== undefined) return cached;
      const pending = Promise.resolve(provider.getSession(ctx)).catch((err) => {
        sessionCache.delete(ctx.request);
        throw err;
      });
      sessionCache.set(ctx.request, pending);
      return pending;
    };

    const checkOrigin = (ctx: AuthContext<TPlatform, TServices>) => {
      if (!isTrustedOrigin(ctx.request, options.trustedOrigins)) {
        return authError('Cross-origin auth request rejected.', 403);
      }
      return null;
    };

    const unsupported = (feature: string) =>
      authError(`Auth provider does not support ${feature}.`, 501);

    const auth: AuwlaAuth<TUser, TSession, TLocals, TPlatform, TServices> = {
      basePath,

      session: (ctx) => resolveSession(wholeContext(ctx)),

      require(allow, requireOptions?: RequireAuthOptions) {
        return sessionGuard(define, resolveSession, allow, requireOptions);
      },

      async signIn(ctx, input) {
        const denied = checkOrigin(ctx);
        if (denied) return denied;
        sessionCache.delete(ctx.request);
        return provider.signIn(ctx, input);
      },

      async signUp(ctx, input) {
        const denied = checkOrigin(ctx);
        if (denied) return denied;
        sessionCache.delete(ctx.request);
        return provider.signUp(ctx, input);
      },

      async signOut(ctx) {
        const denied = checkOrigin(ctx);
        if (denied) return denied;
        sessionCache.delete(ctx.request);
        return provider.signOut(ctx);
      },

      async sendVerification(ctx, email) {
        const denied = checkOrigin(ctx);
        if (denied) return denied;
        if (!provider.sendVerification) return unsupported('email verification');
        return provider.sendVerification(ctx, email);
      },

      async verifyEmail(ctx, token) {
        const denied = checkOrigin(ctx);
        if (denied) return denied;
        sessionCache.delete(ctx.request);
        if (!provider.verifyEmail) return unsupported('email verification');
        return provider.verifyEmail(ctx, token);
      },

      async requestPasswordReset(ctx, email) {
        const denied = checkOrigin(ctx);
        if (denied) return denied;
        if (!provider.requestPasswordReset) return unsupported('password reset');
        return provider.requestPasswordReset(ctx, email);
      },

      async resetPassword(ctx, input) {
        const denied = checkOrigin(ctx);
        if (denied) return denied;
        sessionCache.delete(ctx.request);
        if (!provider.resetPassword) return unsupported('password reset');
        return provider.resetPassword(ctx, input);
      },

      async sendMagicLink(ctx, email) {
        const denied = checkOrigin(ctx);
        if (denied) return denied;
        if (!provider.sendMagicLink) return unsupported('magic links');
        return provider.sendMagicLink(ctx, email);
      },

      async verifyMagicLink(ctx, token) {
        const denied = checkOrigin(ctx);
        if (denied) return denied;
        sessionCache.delete(ctx.request);
        if (!provider.verifyMagicLink) return unsupported('magic links');
        return provider.verifyMagicLink(ctx, token);
      },

      async forward(ctx, path, body) {
        const denied = checkOrigin(ctx);
        if (denied) return denied;
        sessionCache.delete(ctx.request);
        if (!provider.forward) return unsupported('request forwarding');
        return provider.forward(ctx, path, body);
      },

      async handle(ctx) {
        return provider.handle(ctx);
      },

      mount(app) {
        return app.auth(auth);
      },
    };

    return auth;
  }

  // --- Mode 2: Built-in Web Crypto Auth (zero external auth dependencies) ---
  type BuiltInUser = TUser & AuthUser;
  const staticBasePath = isLazyBuiltInOptions<BuiltInUser, TLocals, TPlatform, TServices>(options)
    ? normalizeBasePath(options.basePath)
    : normalizeBasePath((options as BuiltInAuthConfig<BuiltInUser>).basePath);

  const configCache = new WeakMap<Request, Promise<BuiltInAuthConfig<BuiltInUser>>>();

  const resolveConfig = (ctx: AuthContext<TPlatform, TServices>): Promise<BuiltInAuthConfig<BuiltInUser>> => {
    if (!isLazyBuiltInOptions<BuiltInUser, TLocals, TPlatform, TServices>(options)) {
      return Promise.resolve(options as BuiltInAuthConfig<BuiltInUser>);
    }
    const cached = configCache.get(ctx.request);
    if (cached !== undefined) return cached;
    const own = ctx as ServerContext<TLocals, TPlatform, TServices>;
    const pending = Promise.resolve(options.resolve(own)).catch((err) => {
      configCache.delete(ctx.request);
      throw err;
    });
    configCache.set(ctx.request, pending);
    return pending;
  };

  const issueSessionCookie = async (
    ctx: ServerContext<object, unknown, object>,
    config: BuiltInAuthConfig<BuiltInUser>,
    userId: string,
    response: Response,
    expectedSessionVersion?: number,
  ): Promise<boolean> => {
    const rawToken = randomToken(32);
    const sessionId = await sha256Hex(rawToken);
    const maxAge = config.sessionMaxAge ?? DEFAULT_SESSION_MAX_AGE;
    const created = await config.store.createSession({
      id: sessionId,
      userId,
      expiresAt: Date.now() + maxAge * 1000,
      ...(expectedSessionVersion !== undefined ? { sessionVersion: expectedSessionVersion } : {}),
    });
    if (created !== true) {
      return false;
    }
    setCookie(response, config.cookieName ?? DEFAULT_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: isHttpsRequest(ctx.request),
      sameSite: 'lax',
      path: '/',
      maxAge,
      ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
    });
    await rememberDevice(ctx.request, response, config, userId);
    clearExpired(config);
    return true;
  };

  /** Counts for a store that can't. It outlives the request, as `resolve` may make a store for each. */
  const attemptsHere = memoryStore() as AttemptStore;
  const attemptsOf = (config: BuiltInAuthConfig<BuiltInUser>): AttemptStore =>
    attemptStore(config.store as unknown as AuthStore, attemptsHere);

  /** Expired tokens and sessions are refused whether or not they are still stored; this keeps them few. */
  const clearExpired = (config: BuiltInAuthConfig<BuiltInUser>): void => {
    if (Math.random() * CLEANUP_EVERY >= 1) return;
    scheduleBackground(async () => {
      await config.store.deleteExpired?.();
      await attemptsHere.deleteExpired?.();
    }, 'attempt', config.onBackgroundError);
  };

  /**
   * Counts a try at an account's password. `device` is the browser's id if it used the account
   * before: it is counted apart from strangers, who would otherwise lock the owner out.
   */
  const tryPassword = async (
    config: BuiltInAuthConfig<BuiltInUser>,
    email: string,
    device: string | null,
  ) => {
    const store = attemptsOf(config);
    const key = device === null ? `sign-in:${email}` : `sign-in:${email}:${device}`;
    const limit = limitOf(config.limits, 'signIn');
    clearExpired(config);
    return {
      refused: await countAttempt(store, key, limit),
      succeeded: async () => { if (limit !== undefined) await forgetAttempts(store, key); },
    };
  };

  /** Counts an email asked for. Known and unknown addresses alike, so the answer tells nothing. */
  const askForEmail = (config: BuiltInAuthConfig<BuiltInUser>, kind: AuthTokenPurpose, email: string) => {
    clearExpired(config);
    return countAttempt(attemptsOf(config), `${kind}:${email}`, limitOf(config.limits, 'email'));
  };

  /**
   * Whether whoever opened a verification link also signed up. The link only proves that they read
   * this mailbox, and the password on the account may be someone else's.
   */
  const signedUpHere = async (
    ctx: AuthContext<TPlatform, TServices>,
    config: BuiltInAuthConfig<BuiltInUser>,
    userId: string,
  ): Promise<boolean> => {
    if (await knownDevice(ctx.request, config, userId) !== null) return true;
    const session = await resolveSession(ctx) as AuthSession<BuiltInUser> | null;
    return session?.userId === userId;
  };

  const clearSessionCookie = (
    ctx: ServerContext<object, unknown, object>,
    config: BuiltInAuthConfig<BuiltInUser>,
    response: Response,
  ): void => {
    deleteCookie(response, config.cookieName ?? DEFAULT_COOKIE_NAME, {
      httpOnly: true,
      secure: isHttpsRequest(ctx.request),
      sameSite: 'lax',
      path: '/',
      ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
    });
  };

  const resolveSession = (ctx: AuthContext<TPlatform, TServices>): Promise<TSession | null> => {
    const cached = sessionCache.get(ctx.request);
    if (cached !== undefined) return cached;

    const pending = (async (): Promise<TSession | null> => {
      const config = await resolveConfig(ctx);
      const rawToken = getCookie(ctx.request, config.cookieName ?? DEFAULT_COOKIE_NAME);
      if (!rawToken) return null;

      const sessionId = await sha256Hex(rawToken);
      const sessionRecord = await config.store.getSession(sessionId);
      if (!sessionRecord || sessionRecord.expiresAt <= Date.now()) {
        return null;
      }

      const storedUser = await config.store.getUserById(sessionRecord.userId);
      if (!storedUser) return null;
      if (
        sessionRecord.sessionVersion !== undefined &&
        storedUser.sessionVersion !== undefined &&
        sessionRecord.sessionVersion !== storedUser.sessionVersion
      ) {
        return null;
      }

      const resolved: AuthSession<BuiltInUser> = {
        id: sessionRecord.id,
        userId: sessionRecord.userId,
        expiresAt: new Date(sessionRecord.expiresAt).toISOString(),
        user: sanitizeUser(storedUser.user),
      };
      return resolved as unknown as TSession;
    })().catch((err) => {
      sessionCache.delete(ctx.request);
      throw err;
    });

    sessionCache.set(ctx.request, pending);
    return pending;
  };

  const createOneTimeToken = async (
    config: BuiltInAuthConfig<BuiltInUser>,
    purpose: AuthTokenPurpose,
    email: string,
    ttlSeconds: number,
    userId?: string,
  ): Promise<string> => {
    const rawToken = randomToken(32);
    const tokenHash = await sha256Hex(rawToken);
    await config.store.createToken({
      tokenHash,
      purpose,
      email,
      ...(userId ? { userId } : {}),
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
    return rawToken;
  };

  const auth: AuwlaAuth<TUser, TSession, TLocals, TPlatform, TServices> = {
    basePath: staticBasePath,

    session: (ctx) => resolveSession(wholeContext(ctx)),

    require(allow, requireOptions?: RequireAuthOptions) {
      return sessionGuard(define, resolveSession, allow, requireOptions);
    },

    async signIn(ctx, input: SignInInput): Promise<AuthResult<TUser>> {
      const config = await resolveConfig(ctx);
      if (!isTrustedOrigin(ctx.request, ownOrigins(config))) {
        return authError('Cross-origin auth request rejected.', 403);
      }

      const email = normalizeEmail(input.email ?? '');
      const password = input.password;
      if (!email || typeof password !== 'string' || !password) {
        return authError('Email and password are required.', 400);
      }

      const stored = await config.store.getUserByEmail(email);
      const device = stored ? await knownDevice(ctx.request, config, stored.user.id) : null;
      const attempt = await tryPassword(config, email, device);
      if (attempt.refused) return attempt.refused;

      if (!stored || !stored.passwordHash) {
        await verifyNoPassword(password);
        return authError('Invalid email or password.', 401);
      }

      const expectedSessionVersion = stored.sessionVersion ?? 0;
      const valid = await verifyPassword(password, stored.passwordHash);
      if (!valid) {
        return authError('Invalid email or password.', 401);
      }
      await attempt.succeeded();

      if (config.requireEmailVerification && !stored.user.emailVerified) {
        return authError('Please verify your email address before signing in.', 403);
      }

      sessionCache.delete(ctx.request);
      const user = sanitizeUser(stored.user);
      const response = json(user as unknown as TUser);
      const issued = await issueSessionCookie(
        ctx,
        config,
        stored.user.id,
        response,
        expectedSessionVersion,
      );
      if (!issued) {
        return authError('Invalid email or password.', 401);
      }
      return response;
    },

    async signUp(ctx, input: SignUpInput): Promise<AuthResult<TUser>> {
      const config = await resolveConfig(ctx);
      if (!isTrustedOrigin(ctx.request, ownOrigins(config))) {
        return authError('Cross-origin auth request rejected.', 403);
      }

      const email = normalizeEmail(input.email ?? '');
      if (!isValidEmail(email)) {
        return authError('Please enter a valid email address.', 400);
      }

      const passwordError = validatePassword(input.password ?? '', config);
      if (passwordError) {
        return authError(passwordError, 400);
      }

      // Asked before anything is made, so a sign-up that can't mail its link leaves no account behind.
      const linkOrigin = config.email?.sendVerification ? emailLinkOrigin(ctx.url, config.baseUrl) : '';
      if (linkOrigin === null) return noBaseUrl();

      const existing = await config.store.getUserByEmail(email);
      if (existing) {
        return authError('An account with this email already exists.', 409);
      }

      const passwordHash = await hashPassword(input.password);
      const id = `usr_${(await sha256Hex(`${email}:${randomToken(16)}`)).slice(0, 24)}`;
      const trimmedName = typeof input.name === 'string' && input.name.trim().length > 0
        ? input.name.trim()
        : null;

      let created;
      try {
        created = await config.store.createUser({
          id,
          email,
          name: trimmedName,
          emailVerified: false,
          createdAt: new Date().toISOString(),
          passwordHash,
        });
      } catch (err) {
        // Guard against concurrent sign-up race on unique email without masking real storage failures.
        const raced = await config.store.getUserByEmail(email).catch(() => null);
        if (raced) {
          return authError('An account with this email already exists.', 409);
        }
        throw err;
      }

      const user = sanitizeUser(created.user);

      if (config.email?.sendVerification) {
        // Counted with the ones asked for again, but never refused: a stranger who asked emails for
        // this address would keep its owner from signing up. An address signs up only once.
        await askForEmail(config, 'verify', email);
        const token = await createOneTimeToken(
          config,
          'verify',
          email,
          config.verificationTokenTtl ?? DEFAULT_VERIFY_TTL,
          created.user.id,
        );
        const url = buildActionUrl(linkOrigin, config.email.verifyPath ?? '/verify-email', token);
        const sendVerification = config.email.sendVerification;
        scheduleBackground(
          () => sendVerification({ user, url, token }),
          'verify',
          config.onBackgroundError,
        );
      }

      sessionCache.delete(ctx.request);
      const response = json(user as unknown as TUser, { status: 201 });
      if (!config.requireEmailVerification) {
        const issued = await issueSessionCookie(
          ctx,
          config,
          created.user.id,
          response,
          created.sessionVersion ?? 0,
        );
        if (!issued) {
          return authError('Unable to start session. Please sign in again.', 401);
        }
      } else if (config.requirePasswordToVerify) {
        // No session yet, but the link opened in this browser needs no password.
        await rememberDevice(ctx.request, response, config, created.user.id);
      }
      return response;
    },

    async signOut(ctx): Promise<AuthResult<{ readonly ok: true }>> {
      const config = await resolveConfig(ctx);
      if (!isTrustedOrigin(ctx.request, ownOrigins(config))) {
        return authError('Cross-origin auth request rejected.', 403);
      }

      const rawToken = getCookie(ctx.request, config.cookieName ?? DEFAULT_COOKIE_NAME);
      if (rawToken) {
        const sessionId = await sha256Hex(rawToken);
        await config.store.deleteSession(sessionId);
      }

      sessionCache.delete(ctx.request);
      const response = json({ ok: true as const });
      clearSessionCookie(ctx, config, response);
      return response;
    },

    async sendVerification(ctx, emailArg?: string): Promise<AuthResult<{ readonly ok: true }>> {
      const config = await resolveConfig(ctx);
      if (!isTrustedOrigin(ctx.request, ownOrigins(config))) {
        return authError('Cross-origin auth request rejected.', 403);
      }
      if (!config.email?.sendVerification) {
        return authError('Email verification is not configured.', 503);
      }
      const linkOrigin = emailLinkOrigin(ctx.url, config.baseUrl);
      if (linkOrigin === null) return noBaseUrl();

      let targetUser: BuiltInUser | null = null;
      if (emailArg !== undefined) {
        const normalized = normalizeEmail(emailArg);
        if (!isValidEmail(normalized)) {
          return authError('Please enter a valid email address.', 400);
        }
        const refused = await askForEmail(config, 'verify', normalized);
        if (refused) return refused;
        const stored = await config.store.getUserByEmail(normalized);
        if (stored && !stored.user.emailVerified) {
          targetUser = sanitizeUser(stored.user);
        }
      } else {
        const current = await resolveSession(ctx) as AuthSession<BuiltInUser> | null;
        if (!current) {
          return authError('Sign in to request a verification email.', 401);
        }
        if (!current.user.emailVerified) {
          const refused = await askForEmail(config, 'verify', current.user.email);
          if (refused) return refused;
          targetUser = current.user;
        }
      }

      if (targetUser) {
        const { sendVerification, verifyPath } = config.email;
        const userForEmail = targetUser;
        // After the answer, the token too: storing it would make a known address answer later.
        scheduleBackground(
          async () => {
            const ttl = config.verificationTokenTtl ?? DEFAULT_VERIFY_TTL;
            const token = await createOneTimeToken(config, 'verify', userForEmail.email, ttl, userForEmail.id);
            const url = buildActionUrl(linkOrigin, verifyPath ?? '/verify-email', token);
            await sendVerification({ user: userForEmail, url, token });
          },
          'verify',
          config.onBackgroundError,
        );
      }

      return json({ ok: true as const });
    },

    async verifyEmail(ctx, token: string, password?: string): Promise<AuthResult<TUser>> {
      const config = await resolveConfig(ctx);
      if (!isTrustedOrigin(ctx.request, ownOrigins(config))) {
        return authError('Cross-origin auth request rejected.', 403);
      }
      if (typeof token !== 'string' || token.trim().length === 0) {
        return authError('Verification link is invalid or has expired.', 400);
      }

      const tokenHash = await sha256Hex(token.trim());
      const record = await config.store.consumeToken('verify', tokenHash);
      if (!record) {
        return authError('Verification link is invalid or has expired.', 400);
      }

      const stored = record.userId
        ? await config.store.getUserById(record.userId)
        : await config.store.getUserByEmail(record.email);
      if (!stored) {
        return authError('Verification link is invalid or has expired.', 400);
      }

      if (
        config.requirePasswordToVerify && stored.passwordHash && !stored.user.emailVerified
        && !(await signedUpHere(ctx, config, stored.user.id))
      ) {
        const given = typeof password === 'string' && password !== '';
        const attempt = given ? await tryPassword(config, stored.user.email, null) : undefined;
        const known = given && attempt?.refused === undefined && await verifyPassword(password, stored.passwordHash);
        if (!known) {
          // The link is still good: it was taken out only so that two requests can't both use it.
          await config.store.createToken(record);
          return attempt?.refused ?? error({
            message: given
              ? 'That isn\'t the password this account was made with.'
              : 'Enter the password you signed up with to confirm this email.',
            code: 'password_required' as const,
          }, { status: 401 });
        }
        await attempt?.succeeded();
      }

      const updated = (await config.store.updateUser(stored.user.id, { emailVerified: true })) ?? stored;
      const user = sanitizeUser(updated.user);

      sessionCache.delete(ctx.request);
      const response = json(user as unknown as TUser);
      const issued = await issueSessionCookie(
        ctx,
        config,
        updated.user.id,
        response,
        // The version read before the password was checked, not the one after the update: a reset in
        // between replaced that password, and must not leave it with a session.
        stored.sessionVersion ?? 0,
      );
      if (!issued) {
        return authError('Unable to start session. Please sign in again.', 401);
      }
      return response;
    },

    async requestPasswordReset(ctx, emailArg: string): Promise<AuthResult<{ readonly ok: true }>> {
      const config = await resolveConfig(ctx);
      if (!isTrustedOrigin(ctx.request, ownOrigins(config))) {
        return authError('Cross-origin auth request rejected.', 403);
      }
      if (!config.email?.sendPasswordReset) {
        return authError('Password reset is not configured.', 503);
      }
      const linkOrigin = emailLinkOrigin(ctx.url, config.baseUrl);
      if (linkOrigin === null) return noBaseUrl();

      const email = normalizeEmail(emailArg ?? '');
      if (!isValidEmail(email)) {
        return authError('Please enter a valid email address.', 400);
      }

      const refused = await askForEmail(config, 'reset', email);
      if (refused) return refused;

      const stored = await config.store.getUserByEmail(email);
      if (stored) {
        const user = sanitizeUser(stored.user);
        const { sendPasswordReset, resetPath } = config.email;
        // After the answer, the token too: storing it would make a known address answer later.
        scheduleBackground(
          async () => {
            const token = await createOneTimeToken(config, 'reset', email, config.resetTokenTtl ?? DEFAULT_RESET_TTL, user.id);
            const url = buildActionUrl(linkOrigin, resetPath ?? '/reset-password', token);
            await sendPasswordReset({ user, url, token });
          },
          'reset',
          config.onBackgroundError,
        );
      }

      // Always return 200 to avoid leaking whether an account exists.
      return json({ ok: true as const });
    },

    async resetPassword(ctx, input: ResetPasswordInput): Promise<AuthResult<{ readonly ok: true }>> {
      const config = await resolveConfig(ctx);
      if (!isTrustedOrigin(ctx.request, ownOrigins(config))) {
        return authError('Cross-origin auth request rejected.', 403);
      }
      if (typeof input.token !== 'string' || input.token.trim().length === 0) {
        return authError('Password reset link is invalid or has expired.', 400);
      }

      const passwordError = validatePassword(input.password ?? '', config);
      if (passwordError) {
        return authError(passwordError, 400);
      }

      const tokenHash = await sha256Hex(input.token.trim());
      const record = await config.store.consumeToken('reset', tokenHash);
      if (!record) {
        return authError('Password reset link is invalid or has expired.', 400);
      }

      const stored = record.userId
        ? await config.store.getUserById(record.userId)
        : await config.store.getUserByEmail(record.email);
      if (!stored) {
        return authError('Password reset link is invalid or has expired.', 400);
      }

      const passwordHash = await hashPassword(input.password);
      // The link was read in this mailbox, which is what verifying the email proves.
      await config.store.updateUser(stored.user.id, { passwordHash, emailVerified: true });
      await config.store.deleteUserSessions(stored.user.id);
      // Whoever could read this mailbox before may hold older links.
      await config.store.deleteTokens?.('reset', stored.user.email);
      await config.store.deleteTokens?.('magic-link', stored.user.email);

      sessionCache.delete(ctx.request);
      const response = json({ ok: true as const });
      clearSessionCookie(ctx, config, response);
      return response;
    },

    async sendMagicLink(ctx, emailArg: string): Promise<AuthResult<{ readonly ok: true }>> {
      const config = await resolveConfig(ctx);
      if (!isTrustedOrigin(ctx.request, ownOrigins(config))) {
        return authError('Cross-origin auth request rejected.', 403);
      }
      if (!config.email?.sendMagicLink) {
        return authError('Magic link sign-in is not configured.', 503);
      }
      const linkOrigin = emailLinkOrigin(ctx.url, config.baseUrl);
      if (linkOrigin === null) return noBaseUrl();

      const email = normalizeEmail(emailArg ?? '');
      if (!isValidEmail(email)) {
        return authError('Please enter a valid email address.', 400);
      }

      const refused = await askForEmail(config, 'magic-link', email);
      if (refused) return refused;

      const stored = await config.store.getUserByEmail(email);
      const user = stored ? sanitizeUser(stored.user) : null;
      const token = await createOneTimeToken(
        config,
        'magic-link',
        email,
        config.magicLinkTokenTtl ?? DEFAULT_MAGIC_TTL,
        stored?.user.id,
      );
      const url = buildActionUrl(linkOrigin, config.email.magicLinkPath ?? '/magic-link', token);
      const sendMagicLink = config.email.sendMagicLink;
      scheduleBackground(
        () => sendMagicLink({ email, user, url, token }),
        'magic-link',
        config.onBackgroundError,
      );

      return json({ ok: true as const });
    },

    async verifyMagicLink(ctx, token: string): Promise<AuthResult<TUser>> {
      const config = await resolveConfig(ctx);
      if (!isTrustedOrigin(ctx.request, ownOrigins(config))) {
        return authError('Cross-origin auth request rejected.', 403);
      }
      if (typeof token !== 'string' || token.trim().length === 0) {
        return authError('Magic link is invalid or has expired.', 400);
      }

      const tokenHash = await sha256Hex(token.trim());
      const record = await config.store.consumeToken('magic-link', tokenHash);
      if (!record) {
        return authError('Magic link is invalid or has expired.', 400);
      }

      let stored = record.userId
        ? await config.store.getUserById(record.userId)
        : await config.store.getUserByEmail(record.email);

      if (!stored) {
        const id = `usr_${(await sha256Hex(`${record.email}:${randomToken(16)}`)).slice(0, 24)}`;
        try {
          stored = await config.store.createUser({
            id,
            email: record.email,
            name: null,
            emailVerified: true,
            createdAt: new Date().toISOString(),
            passwordHash: null,
          });
        } catch (err) {
          // Concurrent first-time magic link (or concurrent sign-up) won the unique email insert.
          const raced = await config.store.getUserByEmail(record.email).catch(() => null);
          if (!raced) throw err;
          stored = raced;
        }
      }

      if (!stored.user.emailVerified) {
        // Atomically claim the unverified account: only the single request that flips
        // `emailVerified` from false -> true clears the unverified password and cleans up
        // pre-claim sessions (`session_version < claimed.sessionVersion`), so a concurrent
        // magic link on another device is never signed out.
        const claimed = await config.store.updateUser(stored.user.id, {
          emailVerified: true,
          passwordHash: null,
          onlyIfUnverified: true,
        });
        if (claimed) {
          stored = claimed;
          await config.store.deleteUserSessions(stored.user.id, {
            beforeVersion: claimed.sessionVersion ?? 1,
          });
        } else {
          stored = (await config.store.getUserById(stored.user.id)) ?? stored;
        }
      }

      const user = sanitizeUser(stored.user);
      sessionCache.delete(ctx.request);
      const response = json(user as unknown as TUser);
      const issued = await issueSessionCookie(
        ctx,
        config,
        stored.user.id,
        response,
        stored.sessionVersion ?? 0,
      );
      if (!issued) {
        return authError('Unable to start session. Please sign in again.', 401);
      }
      return response;
    },

    async forward(): Promise<Response> {
      return authError('auth.forward() is only available when using a pluggable auth provider.', 501);
    },

    async handle(ctx): Promise<Response | null> {
      const config = await resolveConfig(ctx);
      const effectiveBasePath = normalizeBasePath(config.basePath ?? staticBasePath);
      return handleBuiltInOAuth(ctx, config, effectiveBasePath, issueSessionCookie);
    },

    mount(app) {
      return app.auth(auth);
    },
  };

  return auth;
}
