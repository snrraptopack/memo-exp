/** Normalized identity returned by an `OAuthProviderDefinition.fetchProfile()`. */
export interface OAuthProfile {
  readonly providerUserId: string;
  readonly email: string | null;
  /** Must only be `true` when the OAuth provider explicitly verified ownership of `email`. */
  readonly emailVerified: boolean;
  readonly name: string | null;
  readonly image: string | null;
}

/**
 * Shared contract implemented by every OAuth 2.0 + PKCE provider (GitHub, Google,
 * or custom providers). The shared handler in `oauth/handler.ts` owns state cookies,
 * PKCE `S256`, code exchange, verified-email linking, and redirects.
 */
export interface OAuthProviderDefinition {
  /** URL slug mounted at `<basePath>/oauth/<id>` and `<basePath>/oauth/<id>/callback`. */
  readonly id: string;
  /** Default OAuth scopes requested when `config.scopes` is omitted. */
  readonly defaultScopes: readonly string[];
  /** Provider authorization endpoint URL. */
  readonly authorizeEndpoint: string;
  /** Provider token exchange endpoint URL. */
  readonly tokenEndpoint: string;
  /** Optional extra query parameters added to the authorization URL (e.g. `response_type: 'code'`). */
  readonly authorizeParams?: Readonly<Record<string, string>>;
  /** Fetch and normalize the user profile using the exchanged access token. */
  fetchProfile(
    fetchImpl: typeof globalThis.fetch,
    accessToken: string,
  ): Promise<OAuthProfile | null>;
}

/** Credentials for a single OAuth 2.0 + PKCE provider. */
export interface OAuthProviderConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly scopes?: readonly string[];
  /** Explicit callback URI override. Defaults to `${origin}${basePath}/oauth/${id}/callback`. */
  readonly redirectUri?: string;
}

/** Custom OAuth provider combining a `OAuthProviderDefinition` with its app credentials. */
export interface CustomOAuthProviderConfig extends OAuthProviderConfig {
  readonly provider: OAuthProviderDefinition;
}

/** Built-in and custom OAuth provider settings passed to `createAuth()`. */
export interface OAuthProvidersConfig {
  readonly github?: OAuthProviderConfig;
  readonly google?: OAuthProviderConfig;
  /** Optional extra OAuth 2.0 + PKCE providers (e.g. Discord, Linear, Microsoft). */
  readonly custom?: readonly CustomOAuthProviderConfig[];
  /** Safe relative path to redirect to after successful OAuth sign-in. Default `'/'`. */
  readonly redirectTo?: string;
  /** Safe relative path to redirect to on OAuth failure. Default `'/sign-in'`. */
  readonly errorRedirectTo?: string;
  /** Optional fetch override for tests or custom HTTP transports. */
  readonly fetch?: typeof globalThis.fetch;
}
