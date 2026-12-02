export type ConnectionCheck = 'connected' | 'rejected' | 'permissions' | 'futures-required' | 'unavailable';

type DemoAccountResponse = { body: Record<string, unknown> } | { failure: 'rejected' | 'unavailable' };

/** Keep provider response bodies and signed requests out of application errors. */
export async function demoAccount(url: string, headers: Record<string, string>): Promise<DemoAccountResponse> {
  const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(5000) })
    .catch(() => null);

  if (!response || response.status >= 500 || response.status === 429 || response.status === 418) {
    return { failure: 'unavailable' };
  }

  if (!response.ok) {
    return { failure: 'rejected' };
  }

  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)){
     return { failure: 'unavailable' };
  }
  return { body: body as Record<string, unknown> };
}
