import { normalizeEmail } from '../core/http';
import type { OAuthProfile, OAuthProviderDefinition } from './types';

/** Built-in GitHub OAuth 2.0 + PKCE provider definition. */
export const githubOAuthProvider: OAuthProviderDefinition = {
  id: 'github',
  defaultScopes: ['read:user', 'user:email'],
  authorizeEndpoint: 'https://github.com/login/oauth/authorize',
  tokenEndpoint: 'https://github.com/login/oauth/access_token',

  async fetchProfile(fetchImpl, accessToken): Promise<OAuthProfile | null> {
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
      // Public profile email alone is not guaranteed verified unless /user/emails confirmed it.
      emailVerified = false;
    }

    return {
      providerUserId: String(userData.id),
      email,
      emailVerified,
      name: userData.name ?? userData.login ?? null,
      image: userData.avatar_url ?? null,
    };
  },
};
