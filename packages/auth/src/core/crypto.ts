/**
 * Pure Web Crypto primitives for `@auwla/auth`.
 * Zero Node-specific imports so the exact same code runs on Cloudflare Workers,
 * Bun, Node 24+, and Vercel Edge/Functions.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_HASH = 'SHA-256';
const PBKDF2_KEY_BITS = 256;
const SALT_BYTES = 16;

/** Encode bytes as URL-safe base64 without padding. */
export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/** Decode URL-safe base64 (with or without padding) back into bytes. */
export function fromBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9\-_]+$/.test(value)) return null;
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

/** Encode bytes as lowercase hex. */
export function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

/** Generate a cryptographically random URL-safe token (`bytes` defaults to 32 = 256 bits). */
export function randomToken(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  return toBase64Url(buf);
}

/** Constant-time equality over byte arrays of arbitrary length. */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

/** Compute SHA-256 digest bytes for a UTF-8 string. */
async function sha256Bytes(input: string): Promise<Uint8Array> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(input));
  return new Uint8Array(digest);
}

/** Compute SHA-256 hex digest (used for storing one-time verification/reset/magic-link tokens). */
export async function sha256Hex(input: string): Promise<string> {
  return toHex(await sha256Bytes(input));
}

/** Compute SHA-256 base64url digest (used for OAuth PKCE `S256` code challenge). */
export async function sha256Base64Url(input: string): Promise<string> {
  return toBase64Url(await sha256Bytes(input));
}

async function derivePbkdf2(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: PBKDF2_HASH,
      salt: salt as BufferSource,
      iterations,
    },
    keyMaterial,
    PBKDF2_KEY_BITS,
  );
  return new Uint8Array(derived);
}

/**
 * Hash a password with Web Crypto PBKDF2-SHA256 (100,000 iterations, 16-byte random salt).
 * Format: `pbkdf2:sha256:<iterations>:<saltBase64Url>:<derivedBase64Url>`.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(SALT_BYTES);
  globalThis.crypto.getRandomValues(salt);
  const derived = await derivePbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2:sha256:${PBKDF2_ITERATIONS}:${toBase64Url(salt)}:${toBase64Url(derived)}`;
}

/**
 * Verify a plaintext password against a hash produced by `hashPassword()` using
 * constant-time comparison.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 5) return false;
  const [scheme, algo, iterRaw, saltRaw, hashRaw] = parts;
  if (scheme !== 'pbkdf2' || algo !== 'sha256') return false;
  const iterations = Number.parseInt(iterRaw!, 10);
  if (!Number.isSafeInteger(iterations) || iterations < 10_000 || iterations > 2_000_000) {
    return false;
  }
  const salt = fromBase64Url(saltRaw!);
  const expected = fromBase64Url(hashRaw!);
  if (!salt || !expected || expected.length === 0) return false;
  const derived = await derivePbkdf2(password, salt, iterations);
  return constantTimeEqual(derived, expected);
}

/** No password's hash: all zeros, with the cost of a real one. */
const NO_PASSWORD_HASH = `pbkdf2:sha256:${PBKDF2_ITERATIONS}:${'A'.repeat(22)}:${'A'.repeat(43)}`;

/**
 * As much work as checking a password, for an email that has none. Without it a wrong password is
 * answered many times slower than an unknown email, which tells anyone who has an account.
 */
export async function verifyNoPassword(password: string): Promise<false> {
  await verifyPassword(password, NO_PASSWORD_HASH);
  return false;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

/**
 * Sign a UTF-8 payload with HMAC-SHA256.
 * Output format: `<payloadBase64Url>.<signatureBase64Url>`.
 */
export async function signValue(payload: string, secret: string): Promise<string> {
  const encodedPayload = toBase64Url(encoder.encode(payload));
  const key = await importHmacKey(secret);
  const sig = await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(encodedPayload));
  return `${encodedPayload}.${toBase64Url(new Uint8Array(sig))}`;
}

/**
 * Verify a signed value produced by `signValue()` and return the original UTF-8 payload,
 * or `null` if malformed or tampered with.
 */
export async function verifySignedValue(signed: string, secret: string): Promise<string | null> {
  const dot = signed.indexOf('.');
  if (dot <= 0 || dot !== signed.lastIndexOf('.')) return null;
  const encodedPayload = signed.slice(0, dot);
  const encodedSig = signed.slice(dot + 1);
  const providedSig = fromBase64Url(encodedSig);
  const payloadBytes = fromBase64Url(encodedPayload);
  if (!providedSig || !payloadBytes) return null;

  const key = await importHmacKey(secret);
  const expectedSig = new Uint8Array(
    await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(encodedPayload)),
  );
  if (!constantTimeEqual(providedSig, expectedSig)) return null;
  return decoder.decode(payloadBytes);
}
