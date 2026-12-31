/**
 * The chunks of a response's body as the page gets them (`lynx/network/messages.ts`): text wherever the bytes are UTF-8,
 * which costs the page nothing to read, and base64 for all others. A character never comes in two parts: its first bytes
 * wait for the rest. The phones do the same (`PageNetwork.java`, `PageNetwork.swift`).
 */

/** Tells `send` each chunk as `{ text }` or `{ base64 }`. Call `end` once the last has been added. */
export function textChunks(send) {
  let waiting = Buffer.alloc(0);

  const sendBytes = (bytes) => {
    if (bytes.length > 0) {
      send(encode(bytes));
    }
  };

  return {
    add(chunk) {
      const bytes = waiting.length === 0 ? Buffer.from(chunk) : Buffer.concat([waiting, chunk]);
      const whole = endOfCharacters(bytes);
      waiting = Buffer.from(bytes.subarray(whole));
      sendBytes(bytes.subarray(0, whole));
    },
    end() {
      sendBytes(waiting);
    },
  };
}

function encode(bytes) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    // The way to the page may take a NUL for the end of the text.
    if (!text.includes('\0')) {
      return { text };
    }
  } catch {
    // Not UTF-8.
  }
  return { base64: bytes.toString('base64') };
}

/** How many of `bytes` end where a character does: all, or all but the one to three with which a longer one begins. */
function endOfCharacters(bytes) {
  for (let back = 1; back <= 3 && back <= bytes.length; back++) {
    const byte = bytes[bytes.length - back];
    if (byte < 0x80) {
      return bytes.length;
    }
    if (byte >= 0xc0) {
      const size = byte < 0xe0 ? 2 : byte < 0xf0 ? 3 : 4;
      return size > back ? bytes.length - back : bytes.length;
    }
  }
  return bytes.length;
}
