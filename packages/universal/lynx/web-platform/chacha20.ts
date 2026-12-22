/** ChaCha20 (https://www.rfc-editor.org/rfc/rfc8439), which `crypto` makes its random bytes with (`apis/random.ts`). */

/** The first `length` bytes ChaCha20 makes from `secret`. The nonce is zero, as a key is used once. */
export function chacha20(secret: Uint8Array, length: number): Uint8Array {
  const state = new Uint32Array(16);
  // "expand 32-byte k"
  state.set([0x61707865, 0x3320646e, 0x79622d32, 0x6b206574]);
  for (let word = 0; word < 8; word++) {
    const at = word * 4;
    state[4 + word] = secret[at]! | secret[at + 1]! << 8 | secret[at + 2]! << 16 | secret[at + 3]! << 24;
  }

  const output = new Uint8Array(Math.ceil(length / 64) * 64);
  for (let block = 0; block * 64 < output.length; block++) {
    state[12] = block;
    const mixed = state.slice();
    for (let round = 0; round < 10; round++) {
      // The four columns, then the four diagonals.
      quarterRound(mixed, 0, 4, 8, 12);
      quarterRound(mixed, 1, 5, 9, 13);
      quarterRound(mixed, 2, 6, 10, 14);
      quarterRound(mixed, 3, 7, 11, 15);
      quarterRound(mixed, 0, 5, 10, 15);
      quarterRound(mixed, 1, 6, 11, 12);
      quarterRound(mixed, 2, 7, 8, 13);
      quarterRound(mixed, 3, 4, 9, 14);
    }
    for (let word = 0; word < 16; word++) {
      const value = mixed[word]! + state[word]!;
      const at = block * 64 + word * 4;
      output[at] = value;
      output[at + 1] = value >>> 8;
      output[at + 2] = value >>> 16;
      output[at + 3] = value >>> 24;
    }
  }
  return output.slice(0, length);
}

function quarterRound(words: Uint32Array, a: number, b: number, c: number, d: number): void {
  words[a]! += words[b]!;
  words[d] = rotate(words[d]! ^ words[a]!, 16);
  words[c]! += words[d]!;
  words[b] = rotate(words[b]! ^ words[c]!, 12);
  words[a]! += words[b]!;
  words[d] = rotate(words[d]! ^ words[a]!, 8);
  words[c]! += words[d]!;
  words[b] = rotate(words[b]! ^ words[c]!, 7);
}

function rotate(word: number, bits: number): number {
  return word << bits | word >>> (32 - bits);
}
