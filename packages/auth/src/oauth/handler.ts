import { deleteCookie, getCookie, setCookie, type ServerContext } from '@auwla/server';
import {
  randomToken,
  sha256Base64Url,
  sha256Hex,
  signValue,
  verifySignedValue,
} from '../core/crypto';
import { baseOrigin, isHttpsRequest, safeRedirectPath } from '../core/http';
import type { AuthUser, BuiltInAuthConfig } from '../types';
import { githubOAuthProvider } from './github';
import { googleOAuthProvider } from './google';
import type {
  OAuthProviderConfig,
  OAuthProviderDefinition,
  OAuthProvidersConfig,
} from './types';

interface OAuthStatePayload {
  readonly provider: string;
  readonly state: string;
  readonly codeVerifier: string;
  readonly redirectTo: string;
  readonly exp: number;
}

interface ResolvedOAuthEntry {
  readonly definition: OAuthProviderDefinition;
  readonly credentials?: OAuthProviderConfig;
}

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

const BUILT_IN_OAUTH_PROVIDERS: Readonly<Record<string, OAuthProviderDefinition>> = {
  github: githubOAuthProvider,
  google: googleOAuthProvider,
};

function oauthCookieName(config: { readonly cookieName?: string }): string {
  return `${config.cookieName ?? 'auwla_session'}_oauth`;
}

function redirect(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: { location },
  });
}

function errorRedirect(base: string, code: string): Response {
  const separator = base.includes('?') ? '&' : '?';
  return redirect(`${base}${separator}authError=${encodeURIComponent(code)}`);
}

function parseOAuthRoute(
  pathname: string,
  basePath: string,
): { readonly providerId: string; readonly isCallback: boolean } | null {
  const prefix = `${basePath}/oauth/`;
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length).replace(/\/+$/, '');
  if (!rest) return null;
  const segments = rest.split('/');
  if (segments.length === 1 && segments[0]) {
    return { providerId: segments[0], isCallback: false };
  }
  if (segments.length === 2 && segments[0] && segments[1] === 'callback') {
    return { providerId: segments[0], isCallback: true };
  }
  return null;
}

function resolveOAuthProvider(
  oauth: OAuthProvidersConfig | undefined,
  providerId: string,
): ResolvedOAuthEntry | null {
  const customMatch = oauth?.custom?.find((entry) => entry.provider.id === providerId);
  if (customMatch) {
    return { definition: customMatch.provider, credentials: customMatch };
  }

  const builtIn = BUILT_IN_OAUTH_PROVIDERS[providerId];
  if (!builtIn) return null;

  const credentials = providerId === 'github'
    ? oauth?.github
    : providerId === 'google'
      ? oauth?.google
      : undefined;
  return { definition: builtIn, credentials };
}

function buildAuthorizeUrl(
  definition: OAuthProviderDefinition,
  credentials: OAuthProviderConfig,
  redirectUri: string,
  state: string,
  codeChallenge: string,
): string {
  const url = new URL(definition.authorizeEndpoint);
  url.searchParams.set('client_id', credentials.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', (credentials.scopes ?? definition.defaultScopes).join(' '));
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (definition.authorizeParams) {
    for (const [key, value] of Object.entries(definition.authorizeParams)) {
      url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

async function exchangeCodeForToken(
  fetchImpl: typeof globalThis.fetch,
  definition: OAuthProviderDefinition,
  credentials: OAuthProviderConfig,
  code: string,
  codeVerifier: string,
  redirectUri: string,
): Promise<string | null> {
  const body = new URLSearchParams({
    client_id: credentials.clientId,
    client_secret: credentials.clientSecret,
    code,
    code_verifier: codeVerifier,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });

  const response = await fetchImpl(definition.tokenEndpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    body: body.toString(),
  });

  if (!response.ok) return null;
  const payload = await response.json().catch(() => null) as { access_token?: unknown } | null;
  return typeof payload?.access_token === 'string' && payload.access_token.length > 0
    ? payload.access_token
    : null;
}

/**
 * Shared OAuth 2.0 + PKCE (`S256`) HTTP route handler:
 * - `GET <basePath>/oauth/:provider`
 * - `GET <basePath>/oauth/:provider/callback`
 */
export async function handleBuiltInOAuth<TUser extends AuthUser>(
  ctx: ServerContext<object, unknown, object>,
  config: BuiltInAuthConfig<TUser>,
  basePath: string,
  issueSessionCookie: (
    ctx: ServerContext<object, unknown, object>,
    config: BuiltInAuthConfig<TUser>,
    userId: string,
    response: Response,
    expectedSessionVersion?: number,
  ) => Promise<boolean>,
): Promise<Response | null> {
  if (ctx.request.method !== 'GET') return null;

  const route = parseOAuthRoute(ctx.url.pathname, basePath);
  if (!route) return null;

  const resolved = resolveOAuthProvider(config.oauth, route.providerId);
  if (!resolved) return null;

  const { definition, credentials } = resolved;
  const errorTarget = safeRedirectPath(config.oauth?.errorRedirectTo, '/sign-in');

  if (!credentials?.clientId || !credentials?.clientSecret) {
    return Response.json(
      { message: `OAuth provider '${definition.id}' is not configured.` },
      { status: 503 },
    );
  }
  if (!config.secret) {
    return Response.json(
      { message: 'Authentication secret is not configured.' },
      { status: 503 },
    );
  }

  const secure = isHttpsRequest(ctx.request);
  const stateCookie = oauthCookieName(config);
  const defaultRedirect = safeRedirectPath(config.oauth?.redirectTo, '/');
  const siteOrigin = config.baseUrl === undefined ? ctx.url.origin : baseOrigin(config.baseUrl);
  const redirectUri = credentials.redirectUri ?? `${siteOrigin}${basePath}/oauth/${definition.id}/callback`;

  if (!route.isCallback) {
    const state = randomToken(24);
    const codeVerifier = randomToken(32);
    const codeChallenge = await sha256Base64Url(codeVerifier);
    const redirectTo = safeRedirectPath(ctx.url.searchParams.get('redirectTo'), defaultRedirect);

    const payload: OAuthStatePayload = {
      provider: definition.id,
      state,
      codeVerifier,
      redirectTo,
      exp: Date.now() + OAUTH_STATE_TTL_MS,
    };
    const signed = await signValue(JSON.stringify(payload), config.secret);
    const response = redirect(
      buildAuthorizeUrl(definition, credentials, redirectUri, state, codeChallenge),
    );
    setCookie(response, stateCookie, signed, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: basePath,
      maxAge: Math.floor(OAUTH_STATE_TTL_MS / 1000),
      ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
    });
    return response;
  }

  const clearStateCookie = (res: Response): Response => {
    deleteCookie(res, stateCookie, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: basePath,
      ...(config.cookieDomain ? { domain: config.cookieDomain } : {}),
    });
    return res;
  };

  if (ctx.url.searchParams.get('error')) {
    return clearStateCookie(errorRedirect(errorTarget, 'oauth_denied'));
  }

  const code = ctx.url.searchParams.get('code');
  const stateParam = ctx.url.searchParams.get('state');
  const rawCookie = getCookie(ctx.request, stateCookie);
  if (!code || !stateParam || !rawCookie) {
    return clearStateCookie(errorRedirect(errorTarget, 'invalid_oauth_state'));
  }

  const verifiedRaw = await verifySignedValue(rawCookie, config.secret);
  if (!verifiedRaw) {
    return clearStateCookie(errorRedirect(errorTarget, 'invalid_oauth_state'));
  }

  let parsed: OAuthStatePayload;
  try {
    parsed = JSON.parse(verifiedRaw) as OAuthStatePayload;
  } catch {
    return clearStateCookie(errorRedirect(errorTarget, 'invalid_oauth_state'));
  }

  if (
    parsed.provider !== definition.id ||
    parsed.state !== stateParam ||
    typeof parsed.exp !== 'number' ||
    parsed.exp <= Date.now()
  ) {
    return clearStateCookie(errorRedirect(errorTarget, 'invalid_oauth_state'));
  }

  const fetchImpl = config.oauth?.fetch ?? globalThis.fetch;
  const accessToken = await exchangeCodeForToken(
    fetchImpl,
    definition,
    credentials,
    code,
    parsed.codeVerifier,
    redirectUri,
  );
  if (!accessToken) {
    return clearStateCookie(errorRedirect(errorTarget, 'oauth_token_exchange_failed'));
  }

  const profile = await definition.fetchProfile(fetchImpl, accessToken);
  if (!profile) {
    return clearStateCookie(errorRedirect(errorTarget, 'oauth_profile_failed'));
  }

  let userId: string | null = null;
  let expectedSessionVersion = 0;
  const linked = await config.store.getOAuthAccount(definition.id, profile.providerUserId);
  if (linked) {
    const existing = await config.store.getUserById(linked.userId);
    if (existing) {
      userId = existing.user.id;
      expectedSessionVersion = existing.sessionVersion ?? 0;
    }
  }

  if (!userId) {
    if (!profile.email || !profile.emailVerified) {
      return clearStateCookie(errorRedirect(errorTarget, 'oauth_email_unverified'));
    }

    let byEmail = await config.store.getUserByEmail(profile.email);
    if (!byEmail) {
      const id = `usr_${(await sha256Hex(`${definition.id}:${profile.providerUserId}:${randomToken(16)}`)).slice(0, 24)}`;
      try {
        const created = await config.store.createUser({
          id,
          email: profile.email,
          name: profile.name,
          emailVerified: true,
          image: profile.image,
          createdAt: new Date().toISOString(),
          passwordHash: null,
        });
        userId = created.user.id;
        expectedSessionVersion = created.sessionVersion ?? 0;
      } catch (err) {
        // Concurrent first-time OAuth / sign-up won the unique email insert.
        const raced = await config.store.getUserByEmail(profile.email).catch(() => null);
        if (!raced) throw err;
        byEmail = raced;
      }
    }

    if (byEmail) {
      userId = byEmail.user.id;
      expectedSessionVersion = byEmail.sessionVersion ?? 0;
      if (!byEmail.user.emailVerified) {
        // Atomically claim the unverified account: only the request that flips
        // `emailVerified` from false -> true clears the unverified password and cleans up
        // strictly older sessions (`beforeVersion`), leaving concurrent verified sessions intact.
        const claimed = await config.store.updateUser(userId, {
          emailVerified: true,
          passwordHash: null,
          onlyIfUnverified: true,
          ...(!byEmail.user.image && profile.image ? { image: profile.image } : {}),
        });
        if (claimed) {
          expectedSessionVersion = claimed.sessionVersion ?? 1;
          await config.store.deleteUserSessions(userId, {
            beforeVersion: expectedSessionVersion,
          });
        } else {
          const refreshed = await config.store.getUserById(userId);
          expectedSessionVersion = refreshed?.sessionVersion ?? expectedSessionVersion;
          if (refreshed && !refreshed.user.image && profile.image) {
            await config.store.updateUser(userId, { image: profile.image });
          }
        }
      } else if (!byEmail.user.image && profile.image) {
        await config.store.updateUser(userId, { image: profile.image });
      }
    }

    if (!userId) {
      return clearStateCookie(errorRedirect(errorTarget, 'oauth_profile_failed'));
    }

    await config.store.linkOAuthAccount({
      provider: definition.id,
      providerUserId: profile.providerUserId,
      userId,
      email: profile.email,
    });
  }

  const destination = safeRedirectPath(parsed.redirectTo, defaultRedirect);
  const response = redirect(destination);
  clearStateCookie(response);
  const issued = await issueSessionCookie(ctx, config, userId, response, expectedSessionVersion);
  if (issued !== true) {
    return clearStateCookie(errorRedirect(errorTarget, 'oauth_session_failed'));
  }
  return response;
}
