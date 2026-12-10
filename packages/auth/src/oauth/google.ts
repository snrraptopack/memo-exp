import { normalizeEmail } from '../core/http';
import type { OAuthProfile, OAuthProviderDefinition } from './types';

/** Built-in Google OpenID Connect / OAuth 2.0 + PKCE provider definition. */
export const googleOAuthProvider: OAuthProviderDefinition = {
  id: 'google',
  defaultScopes: ['openid', 'email', 'profile'],
  authorizeEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
  authorizeParams: {
    response_type: 'code',
  },

  async fetchProfile(fetchImpl, accessToken): Promise<OAuthProfile | null> {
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
  },
};
