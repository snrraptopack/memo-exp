// Passwords are stored as PBKDF2-SHA256 hashes with a random salt, using the Web Crypto API
// that Workers provide. 100,000 iterations is the most Workers allow.

const ITERATIONS = 100_000;

function toHex(bytes: ArrayBuffer | Uint8Array) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function hashPassword(password: string, salt = toHex(crypto.getRandomValues(new Uint8Array(16)))) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: ITERATIONS },
    key,
    256,
  );
  return { hash: toHex(bits), salt };
}

export async function checkPassword(password: string, salt: string, expected: string) {
  const { hash } = await hashPassword(password, salt);
  // Compare every character so the time taken doesn't reveal where they differ.
  let difference = hash.length ^ expected.length;
  for (let index = 0; index < hash.length; index++) {
    difference |= hash.charCodeAt(index) ^ expected.charCodeAt(index % Math.max(1, expected.length));
  }
  return difference === 0;
}
