import { json, type ServerContext } from '@auwla/server';
import {
  authError,
  copyCookies,
  normalizeBasePath,
  normalizeEmail,
  trustedOrigins,
} from '../core/http';
import type {
  AuthProvider,
  AuthResult,
  AuthUser,
  ResetPasswordInput,
  SignInInput,
  SignUpInput,
} from '../types';

export { trustedOrigins };

/** Minimal structural shape of a `better-auth` instance so no hard runtime dependency is required. */
export interface BetterAuthLike {
  handler(request: Request): Response | Promise<Response>;
  readonly api: {
    getSession(input: { readonly headers: Headers }): Promise<{
      readonly session: Record<string, unknown>;
      readonly user: Record<string, unknown>;
    } | null>;
  };
}

/** Custom Better Auth endpoint paths if your version or plugins customize them. */
export interface BetterAuthEndpoints {
  readonly signInEmail?: string;
  readonly signUpEmail?: string;
  readonly signOut?: string;
  readonly sendVerificationEmail?: string;
  readonly verifyEmail?: string;
  readonly requestPasswordReset?: string;
  readonly resetPassword?: string;
  readonly sendMagicLink?: string;
  readonly verifyMagicLink?: string;
}

export interface BetterAuthProviderOptions {
  /** Base path matching your Better Auth config (`basePath`). Default `'/api/auth'`. */
  readonly basePath?: string;
  /** Optional custom Better Auth endpoint paths relative to `basePath`. */
  readonly endpoints?: BetterAuthEndpoints;
}

/** Session returned by `betterAuthProvider`, combining Auwla's standard shape with Better Auth's raw `session`. */
export interface BetterAuthSession<TUser = AuthUser> {
  readonly id: string;
  readonly userId: string;
  readonly expiresAt: string;
  readonly user: TUser;
  readonly session: Readonly<Record<string, unknown>>;
}

const FORWARDED_HEADERS = [
  'cookie',
  'user-agent',
  'accept-language',
  'x-forwarded-for',
  'x-forwarded-proto',
  'x-forwarded-host',
  'cf-connecting-ip',
] as const;

function stripRawTokens(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === 'token') continue;
    out[key] = entry;
  }
  return out;
}

async function readJsonSafe(response: Response): Promise<Record<string, unknown> | null> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) return null;
  try {
    const parsed = await response.json();
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function normalizeBetterAuthError(
  status: number,
  payload: Record<string, unknown> | null,
  upstream: Response,
  fallbackMessage: string,
): ReturnType<typeof authError> {
  const code = typeof payload?.code === 'string' ? payload.code : undefined;
  const rawMessage = typeof payload?.message === 'string' && payload.message.trim().length > 0
    ? payload.message.trim()
    : undefined;

  const headers = new Headers();
  const retryAfter = upstream.headers.get('retry-after');
  if (status === 429 && retryAfter) {
    headers.set('retry-after', retryAfter);
  }

  let message = rawMessage ?? fallbackMessage;
  if (status === 429) {
    message = rawMessage ?? 'Too many attempts. Please wait a moment and try again.';
  } else if (status === 403 && code === 'EMAIL_NOT_VERIFIED') {
    message = 'Please verify your email address before signing in.';
  } else if (status === 403 && code === 'INVALID_ORIGIN') {
    message = 'Cross-origin auth request rejected.';
  } else if (status >= 500) {
    message = 'Authentication service is temporarily unavailable.';
  }

  const safeStatus = status >= 400 && status <= 599 ? status : 500;
  const errResponse = authError(message, safeStatus, headers);
  copyCookies(upstream, errResponse);
  return errResponse;
}

function buildForwardedRequest(
  ctx: ServerContext<object, unknown, object>,
  url: string,
  method: 'GET' | 'POST',
  body?: unknown,
): Request {
  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = ctx.request.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set('origin', ctx.request.headers.get('origin') ?? ctx.url.origin);
  headers.set('accept', 'application/json');

  if (method === 'POST') {
    headers.set('content-type', 'application/json');
    return new Request(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body ?? {}),
    });
  }
  return new Request(url, { method: 'GET', headers });
}

/**
 * Wrap a `better-auth` instance (or a per-request factory for Cloudflare Workers D1/env)
 * behind `@auwla/auth`'s unified `AuthProvider` interface.
 *
 * ```ts
 * export const auth = createAuth(define, {
 *   provider: betterAuthProvider((ctx) => betterAuth({ database: ctx.platform.env.DB, ... })),
 * });
 * ```
 */
export function betterAuthProvider<
  TUser = AuthUser,
  TLocals extends object = Record<string, never>,
  TPlatform = unknown,
  TServices extends object = Record<string, never>,
>(
  instanceOrFactory:
    | BetterAuthLike
    | ((ctx: ServerContext<TLocals, TPlatform, TServices>) => BetterAuthLike | Promise<BetterAuthLike>),
  options?: BetterAuthProviderOptions,
): AuthProvider<TUser, BetterAuthSession<TUser>, TLocals, TPlatform, TServices> {
  const basePath = normalizeBasePath(options?.basePath);
  const endpoints = {
    signInEmail: options?.endpoints?.signInEmail ?? 'sign-in/email',
    signUpEmail: options?.endpoints?.signUpEmail ?? 'sign-up/email',
    signOut: options?.endpoints?.signOut ?? 'sign-out',
    sendVerificationEmail: options?.endpoints?.sendVerificationEmail ?? 'send-verification-email',
    verifyEmail: options?.endpoints?.verifyEmail ?? 'verify-email',
    requestPasswordReset: options?.endpoints?.requestPasswordReset ?? 'request-password-reset',
    resetPassword: options?.endpoints?.resetPassword ?? 'reset-password',
    sendMagicLink: options?.endpoints?.sendMagicLink ?? 'sign-in/magic-link',
    verifyMagicLink: options?.endpoints?.verifyMagicLink ?? 'magic-link/verify',
  };

  const instanceCache = new WeakMap<Request, Promise<BetterAuthLike>>();

  const resolveInstance = (
    ctx: ServerContext<TLocals, TPlatform, TServices>,
  ): Promise<BetterAuthLike> => {
    if (typeof instanceOrFactory !== 'function') {
      return Promise.resolve(instanceOrFactory);
    }
    const cached = instanceCache.get(ctx.request);
    if (cached !== undefined) return cached;
    const pending = Promise.resolve(instanceOrFactory(ctx)).catch((err) => {
      instanceCache.delete(ctx.request);
      throw err;
    });
    instanceCache.set(ctx.request, pending);
    return pending;
  };

  const joinPath = (origin: string, relativePath: string): string => {
    const trimmed = relativePath.replace(/^\/+/, '');
    return `${origin}${basePath}/${trimmed}`;
  };

  const callJson = async (
    ctx: ServerContext<TLocals, TPlatform, TServices>,
    relativePath: string,
    method: 'GET' | 'POST',
    body?: unknown,
    query?: Record<string, string>,
  ): Promise<{ readonly response: Response; readonly payload: Record<string, unknown> | null }> => {
    const instance = await resolveInstance(ctx);
    const targetUrl = new URL(joinPath(ctx.url.origin, relativePath));
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        targetUrl.searchParams.set(k, v);
      }
    }
    const req = buildForwardedRequest(ctx, targetUrl.toString(), method, body);
    const response = await instance.handler(req);
    const payload = await readJsonSafe(response);
    return { response, payload };
  };

  return {
    basePath,

    async getSession(ctx): Promise<BetterAuthSession<TUser> | null> {
      const instance = await resolveInstance(ctx);
      const result = await instance.api.getSession({ headers: ctx.request.headers });
      if (!result || !result.user || !result.session) return null;

      const rawSession = result.session;
      const rawUser = result.user;
      const expiresAtRaw = rawSession.expiresAt;
      const expiresAt = expiresAtRaw instanceof Date
        ? expiresAtRaw.toISOString()
        : typeof expiresAtRaw === 'string'
          ? expiresAtRaw
          : new Date(Number(expiresAtRaw ?? Date.now())).toISOString();

      const sanitizedSession = stripRawTokens(rawSession) as Record<string, unknown>;
      return {
        id: String(rawSession.id ?? ''),
        userId: String(rawSession.userId ?? rawUser.id ?? ''),
        expiresAt,
        user: rawUser as unknown as TUser,
        session: sanitizedSession,
      } satisfies BetterAuthSession<TUser>;
    },

    async signIn(ctx, input: SignInInput): Promise<AuthResult<TUser>> {
      const { response, payload } = await callJson(ctx, endpoints.signInEmail, 'POST', {
        email: normalizeEmail(input.email ?? ''),
        password: input.password ?? '',
      });
      if (!response.ok) {
        return normalizeBetterAuthError(response.status, payload, response, 'Invalid email or password.');
      }
      const user = (payload?.user ?? stripRawTokens(payload)) as TUser;
      const out = json(user);
      copyCookies(response, out);
      return out;
    },

    async signUp(ctx, input: SignUpInput): Promise<AuthResult<TUser>> {
      const { response, payload } = await callJson(ctx, endpoints.signUpEmail, 'POST', {
        name: input.name ?? '',
        email: normalizeEmail(input.email ?? ''),
        password: input.password ?? '',
      });
      if (!response.ok) {
        return normalizeBetterAuthError(response.status, payload, response, 'Could not create account.');
      }
      const user = (payload?.user ?? stripRawTokens(payload)) as TUser;
      const out = json(user, { status: 201 });
      copyCookies(response, out);
      return out;
    },

    async signOut(ctx): Promise<AuthResult<{ readonly ok: true }>> {
      const { response, payload } = await callJson(ctx, endpoints.signOut, 'POST', {});
      if (!response.ok) {
        return normalizeBetterAuthError(response.status, payload, response, 'Could not sign out.');
      }
      const out = json({ ok: true as const });
      copyCookies(response, out);
      return out;
    },

    async sendVerification(ctx, emailArg?: string): Promise<AuthResult<{ readonly ok: true }>> {
      let email = emailArg ? normalizeEmail(emailArg) : undefined;
      if (!email) {
        const current = await this.getSession(ctx);
        const currentEmail = (current?.user as { email?: unknown } | undefined)?.email;
        if (typeof currentEmail === 'string') {
          email = normalizeEmail(currentEmail);
        }
      }
      if (!email) {
        return authError('Sign in or provide an email address to request verification.', 401);
      }
      const { response, payload } = await callJson(ctx, endpoints.sendVerificationEmail, 'POST', {
        email,
      });
      if (!response.ok) {
        return normalizeBetterAuthError(
          response.status,
          payload,
          response,
          'Could not send verification email.',
        );
      }
      const out = json({ ok: true as const });
      copyCookies(response, out);
      return out;
    },

    async verifyEmail(ctx, token: string): Promise<AuthResult<TUser>> {
      const { response, payload } = await callJson(ctx, endpoints.verifyEmail, 'GET', undefined, {
        token,
      });
      if (!response.ok) {
        return normalizeBetterAuthError(
          response.status,
          payload,
          response,
          'Verification link is invalid or has expired.',
        );
      }
      const user = (payload?.user ?? stripRawTokens(payload)) as TUser;
      const out = json(user);
      copyCookies(response, out);
      return out;
    },

    async requestPasswordReset(ctx, email: string): Promise<AuthResult<{ readonly ok: true }>> {
      const { response, payload } = await callJson(ctx, endpoints.requestPasswordReset, 'POST', {
        email: normalizeEmail(email ?? ''),
      });
      if (!response.ok) {
        return normalizeBetterAuthError(
          response.status,
          payload,
          response,
          'Could not request password reset.',
        );
      }
      const out = json({ ok: true as const });
      copyCookies(response, out);
      return out;
    },

    async resetPassword(ctx, input: ResetPasswordInput): Promise<AuthResult<{ readonly ok: true }>> {
      const { response, payload } = await callJson(ctx, endpoints.resetPassword, 'POST', {
        token: input.token,
        newPassword: input.password,
      });
      if (!response.ok) {
        return normalizeBetterAuthError(
          response.status,
          payload,
          response,
          'Password reset link is invalid or has expired.',
        );
      }
      const out = json({ ok: true as const });
      copyCookies(response, out);
      return out;
    },

    async sendMagicLink(ctx, email: string): Promise<AuthResult<{ readonly ok: true }>> {
      const { response, payload } = await callJson(ctx, endpoints.sendMagicLink, 'POST', {
        email: normalizeEmail(email ?? ''),
      });
      if (!response.ok) {
        return normalizeBetterAuthError(
          response.status,
          payload,
          response,
          'Could not send magic link.',
        );
      }
      const out = json({ ok: true as const });
      copyCookies(response, out);
      return out;
    },

    async verifyMagicLink(ctx, token: string): Promise<AuthResult<TUser>> {
      const { response, payload } = await callJson(ctx, endpoints.verifyMagicLink, 'GET', undefined, {
        token,
      });
      if (!response.ok) {
        return normalizeBetterAuthError(
          response.status,
          payload,
          response,
          'Magic link is invalid or has expired.',
        );
      }
      const user = (payload?.user ?? stripRawTokens(payload)) as TUser;
      const out = json(user);
      copyCookies(response, out);
      return out;
    },

    async forward(ctx, path: string, body?: unknown): Promise<Response> {
      const { response, payload } = await callJson(ctx, path, 'POST', body);
      if (!response.ok) {
        return normalizeBetterAuthError(
          response.status,
          payload,
          response,
          'Authentication request failed.',
        );
      }
      const out = json(stripRawTokens(payload ?? { ok: true }));
      copyCookies(response, out);
      return out;
    },

    async handle(ctx): Promise<Response | null> {
      const instance = await resolveInstance(ctx);
      return instance.handler(ctx.request);
    },
  };
}
