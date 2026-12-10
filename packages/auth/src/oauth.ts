import { deleteCookie, getCookie, setCookie, type ServerContext } from '@auwla/server';
import {
  randomToken,
  sha256Base64Url,
  sha256Hex,
  signValue,
  verifySignedValue,
} from './crypto';
import {
  isHttpsRequest,
  normalizeEmail,
  safeRedirectPath,
} from './http';
import type {
  AuthUser,
  BuiltInAuthConfig,
  OAuthProviderConfig,
} from './types';

type SupportedOAuthProvider = 'github' | 'google';

interface OAuthStatePayload {
  readonly provider: SupportedOAuthProvider;
  readonly state: string;
  readonly codeVerifier: string;
  readonly redirectTo: string;
  readonly exp: number;
}

interface OAuthProfile {
  readonly providerUserId: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly name: string | null;
  readonly image: string | null;
}

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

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

function getProviderConfig(
  config: { readonly oauth?: BuiltInAuthConfig<AuthUser>['oauth'] },
  provider: SupportedOAuthProvider,
): OAuthProviderConfig | undefined {
  return config.oauth?.[provider];
}

function callbackUrl(
  ctx: ServerContext<object, unknown, object>,
  basePath: string,
  provider: SupportedOAuthProvider,
  providerConfig: OAuthProviderConfig,
): string {
  return providerConfig.redirectUri ?? `${ctx.url.origin}${basePath}/oauth/${provider}/callback`;
}

function authorizeUrl(
  provider: SupportedOAuthProvider,
  providerConfig: OAuthProviderConfig,
  redirectUri: string,
  state: string,
  codeChallenge: string,
): string {
  if (provider === 'github') {
    const url = new URL('https://github.com/login/oauth/authorize');
    url.searchParams.set('client_id', providerConfig.clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('scope', (providerConfig.scopes ?? ['read:user', 'user:email']).join(' '));
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.toString();
  }

  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', providerConfig.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', (providerConfig.scopes ?? ['openid', 'email', 'profile']).join(' '));
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

async function exchangeCodeForToken(
  fetchImpl: typeof globalThis.fetch,
  provider: SupportedOAuthProvider,
  providerConfig: OAuthProviderConfig,
  code: string,
  codeVerifier: string,
  redirectUri: string,
): Promise<string | null> {
  const tokenEndpoint = provider === 'github'
    ? 'https://github.com/login/oauth/access_token'
    : 'https://oauth2.googleapis.com/token';

  const body = new URLSearchParams({
    client_id: providerConfig.clientId,
    client_secret: providerConfig.clientSecret,
    code,
    code_verifier: codeVerifier,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });

  const response = await fetchImpl(tokenEndpoint, {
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

async function fetchGithubProfile(
  fetchImpl: typeof globalThis.fetch,
  accessToken: string,
): Promise<OAuthProfile | null> {
  const headers = {
    authorization: `Bearer ${accessToken}`,
    accept: 'application/vnd.github+json',
    'user-agent': 'auwla-auth',
  };

  const userRes = await fetchImpl('https://api.github.com/user', { headers });
  if (!userRes.ok) return null;
  const userData = await userRes.json().catch(() => null) as {
    id?: number | string;
    name?: string | null;
    login?: string | null;
    email?: string | null;
    avatar_url?: string | null;
  } | null;
  if (!userData || userData.id === undefined || userData.id === null) return null;

  let email: string | null = null;
  let emailVerified = false;

  const emailsRes = await fetchImpl('https://api.github.com/user/emails', { headers });
  if (emailsRes.ok) {
    const emails = await emailsRes.json().catch(() => null) as Array<{
      email?: string;
      primary?: boolean;
      verified?: boolean;
    }> | null;
    if (Array.isArray(emails)) {
      const primaryVerified = emails.find((e) => e.primary && e.verified && typeof e.email === 'string');
      const anyVerified = emails.find((e) => e.verified && typeof e.email === 'string');
      const chosen = primaryVerified ?? anyVerified;
      if (chosen?.email) {
        email = normalizeEmail(chosen.email);
        emailVerified = true;
      }
    }
  }

  if (!email && typeof userData.email === 'string' && userData.email.length > 0) {
    email = normalizeEmail(userData.email);
    // Public profile email alone isn't guaranteed verified unless /user/emails confirmed it.
    emailVerified = false;
  }

  return {
    providerUserId: String(userData.id),
    email,
    emailVerified,
    name: userData.name ?? userData.login ?? null,
    image: userData.avatar_url ?? null,
  };
}

async function fetchGoogleProfile(
  fetchImpl: typeof globalThis.fetch,
  accessToken: string,
): Promise<OAuthProfile | null> {
  const userRes = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: 'application/json',
    },
  });
  if (!userRes.ok) return null;
  const data = await userRes.json().catch(() => null) as {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  } | null;
  if (!data?.sub) return null;

  return {
    providerUserId: String(data.sub),
    email: typeof data.email === 'string' ? normalizeEmail(data.email) : null,
    emailVerified: data.email_verified === true,
    name: data.name ?? null,
    image: data.picture ?? null,
  };
}

function parseOAuthRoute(
  pathname: string,
  basePath: string,
): { readonly provider: SupportedOAuthProvider; readonly isCallback: boolean } | null {
  const prefix = `${basePath}/oauth/`;
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length).replace(/\/+$/, '');
  if (rest === 'github' || rest === 'google') {
    return { provider: rest, isCallback: false };
  }
  if (rest === 'github/callback') {
    return { provider: 'github', isCallback: true };
  }
  if (rest === 'google/callback') {
    return { provider: 'google', isCallback: true };
  }
  return null;
}

/**
 * Handle built-in GitHub & Google OAuth 2.0 + PKCE routes:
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
  ) => Promise<void>,
): Promise<Response | null> {
  if (ctx.request.method !== 'GET') return null;

  const route = parseOAuthRoute(ctx.url.pathname, basePath);
  if (!route) return null;

  const providerConfig = getProviderConfig(config, route.provider);
  const errorTarget = safeRedirectPath(config.oauth?.errorRedirectTo, '/sign-in');

  if (!providerConfig?.clientId || !providerConfig?.clientSecret) {
    return Response.json(
      { message: `OAuth provider '${route.provider}' is not configured.` },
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
  const redirectUri = callbackUrl(ctx, basePath, route.provider, providerConfig);

  if (!route.isCallback) {
    const state = randomToken(24);
    const codeVerifier = randomToken(32);
    const codeChallenge = await sha256Base64Url(codeVerifier);
    const redirectTo = safeRedirectPath(ctx.url.searchParams.get('redirectTo'), defaultRedirect);

    const payload: OAuthStatePayload = {
      provider: route.provider,
      state,
      codeVerifier,
      redirectTo,
      exp: Date.now() + OAUTH_STATE_TTL_MS,
    };
    const signed = await signValue(JSON.stringify(payload), config.secret);
    const response = redirect(
      authorizeUrl(route.provider, providerConfig, redirectUri, state, codeChallenge),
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

  // Callback flow: always clear the short-lived state cookie.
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
    parsed.provider !== route.provider ||
    parsed.state !== stateParam ||
    typeof parsed.exp !== 'number' ||
    parsed.exp <= Date.now()
  ) {
    return clearStateCookie(errorRedirect(errorTarget, 'invalid_oauth_state'));
  }

  const fetchImpl = config.oauth?.fetch ?? globalThis.fetch;
  const accessToken = await exchangeCodeForToken(
    fetchImpl,
    route.provider,
    providerConfig,
    code,
    parsed.codeVerifier,
    redirectUri,
  );
  if (!accessToken) {
    return clearStateCookie(errorRedirect(errorTarget, 'oauth_token_exchange_failed'));
  }

  const profile = route.provider === 'github'
    ? await fetchGithubProfile(fetchImpl, accessToken)
    : await fetchGoogleProfile(fetchImpl, accessToken);
  if (!profile) {
    return clearStateCookie(errorRedirect(errorTarget, 'oauth_profile_failed'));
  }

  let userId: string | null = null;
  const linked = await config.store.getOAuthAccount(route.provider, profile.providerUserId);
  if (linked) {
    const existing = await config.store.getUserById(linked.userId);
    if (existing) {
      userId = existing.user.id;
    }
  }

  if (!userId) {
    if (!profile.email || !profile.emailVerified) {
      return clearStateCookie(errorRedirect(errorTarget, 'oauth_email_unverified'));
    }

    const byEmail = await config.store.getUserByEmail(profile.email);
    if (byEmail) {
      userId = byEmail.user.id;
      if (!byEmail.user.emailVerified) {
        // Proving mailbox ownership through OAuth must never activate an unverified
        // pre-existing password or preserve unverified sessions (prevents pre-hijacking).
        await config.store.updateUser(userId, {
          emailVerified: true,
          passwordHash: null,
          ...(!byEmail.user.image && profile.image ? { image: profile.image } : {}),
        });
        await config.store.deleteUserSessions(userId);
      } else if (!byEmail.user.image && profile.image) {
        await config.store.updateUser(userId, { image: profile.image });
      }
    } else {
      const id = `usr_${(await sha256Hex(`${route.provider}:${profile.providerUserId}:${randomToken(16)}`)).slice(0, 24)}`;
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
    }

    await config.store.linkOAuthAccount({
      provider: route.provider,
      providerUserId: profile.providerUserId,
      userId,
      email: profile.email,
    });
  }

  const destination = safeRedirectPath(parsed.redirectTo, defaultRedirect);
  const response = redirect(destination);
  clearStateCookie(response);
  await issueSessionCookie(ctx, config, userId, response);
  return response;
}
