/**
 * Who a person is, without an account. Their device keeps a secret, which only it and the server
 * ever see. The id everyone sees is made from the secret in one direction, so knowing someone's id
 * does not let anyone write as them.
 */

/** The public id that goes with a device's secret. */
export async function publicId(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return [...new Uint8Array(digest).slice(0, 8)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/** Whether `secret` is one this server gave out, by its shape. */
export function isSecret(secret: unknown): secret is string {
  return typeof secret === 'string' && /^[0-9a-f-]{36}$/.test(secret);
}
