/** News to a phone or browser while the app is closed (`src/push/`). */
import { afterEach, describe, expect, it } from 'bun:test';
import { createPushKeys, PushError, sendPush, type PushKeys, type PushTarget } from '../src/push';
import { ascii, joined, toBytes, toText, type Bytes } from '../src/push/bytes';
import { closedFor, MOST_BYTES } from '../src/push/close';

const { fetch: realFetch } = globalThis;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** What a push service was sent. */
let sent: { readonly url: string; readonly init: RequestInit & { readonly headers: Record<string, string>; readonly body: Bytes } }[] = [];
function answer(status: number, body = ''): void {
  sent = [];
  globalThis.fetch = (async (url: URL, init: never) => {
    sent.push({ url: String(url), init });
    return new Response(body === '' ? null : body, { status });
  }) as unknown as typeof fetch;
}

/** A phone or browser that subscribed. */
async function subscriber() {
  const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const secret = crypto.getRandomValues(new Uint8Array(16));
  const target: PushTarget = { endpoint: 'https://push.example.net/send/abc:def', keys: { p256dh: toText(publicKey), auth: toText(secret) } };

  const hkdf = async (key: Bytes, salt: Bytes, info: Bytes, bits: number) => new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    await crypto.subtle.importKey('raw', key, 'HKDF', false, ['deriveBits']),
    bits,
  ));
  /** What it reads in a message. */
  const open = async (body: Bytes) => {
    const [salt, sender] = [body.slice(0, 16), body.slice(21, 86)];
    const theirs = await crypto.subtle.importKey('raw', sender, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, keys.privateKey, 256));
    const both = await hkdf(shared, secret, joined(ascii('WebPush: info\0'), publicKey, sender), 256);
    const key = await crypto.subtle.importKey('raw', await hkdf(both, salt, ascii('Content-Encoding: aes128gcm\0'), 128), 'AES-GCM', false, ['decrypt']);
    const iv = await hkdf(both, salt, ascii('Content-Encoding: nonce\0'), 96);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, body.slice(86)));
    expect(plain.at(-1)).toBe(2);
    return JSON.parse(new TextDecoder().decode(plain.slice(0, -1))) as unknown;
  };
  return { target, open };
}

const contact = 'mailto:help@example.com';
const message = { title: 'Ama needs you', body: 'Open her alert — now', navigate: '/alert/7' };

describe('closing a message', () => {
  it('gives what the standard gives in its example (RFC 8291, section 5)', async () => {
    const publicKey = toBytes('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
    const privateKey = await crypto.subtle.importKey('jwk', {
      kty: 'EC', crv: 'P-256', x: toText(publicKey.slice(1, 33)), y: toText(publicKey.slice(33)), d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
    }, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
    const closed = await closedFor(
      toBytes('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4'),
      toBytes('BTBZMqHH6r4Tts7J_aSIgg'),
      ascii('When I grow up, I want to be a watermelon'),
      { salt: toBytes('DGv6ra1nlYgDCS1FRnbzlw'), privateKey, publicKey },
    );
    expect(toText(closed)).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });
});

describe('sendPush', () => {
  it('sends what to show, closed for the one it is for and signed by the server', async () => {
    const keys = await createPushKeys();
    const { target, open } = await subscriber();
    answer(201);
    expect(await sendPush(target, message, { keys, contact, topic: 'alert7' })).toBe('sent');

    const [{ url, init }] = sent as [typeof sent[number]];
    expect(url).toBe('https://push.example.net/send/abc:def');
    const { authorization, ...headers } = init.headers;
    expect(headers).toEqual({ 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '2419200', urgency: 'high', topic: 'alert7' });
    expect(await open(init.body)).toEqual({ web_push: 8030, notification: message });

    const [, token, key] = /^vapid t=(\S+), k=(\S+)$/.exec(authorization!)!;
    expect(key).toBe(keys.publicKey);
    const [head, claims, signature] = token!.split('.') as [string, string, string];
    const read = (part: string) => JSON.parse(new TextDecoder().decode(toBytes(part))) as Record<string, unknown>;
    expect(read(head)).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(read(claims)).toMatchObject({ aud: 'https://push.example.net', sub: contact });
    const hours = ((read(claims).exp as number) - Date.now() / 1000) / 3600;
    expect(hours).toBeGreaterThan(1);
    expect(hours).toBeLessThan(24);
    const verifier = await crypto.subtle.importKey('raw', toBytes(keys.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verifier, toBytes(signature), ascii(`${head}.${claims}`))).toBe(true);
  });

  it('sends what only the app is to know beside what is shown', async () => {
    const { target, open } = await subscriber();
    answer(201);
    const alert = { ...message, data: { ring: true, at: [5.6, -0.2] } };
    await sendPush(target, alert, { keys: await createPushKeys(), contact });
    expect(await open(sent[0]!.init.body)).toEqual({ web_push: 8030, notification: alert });
  });

  it('says when nobody is there any more, and why a service refuses', async () => {
    const keys = await createPushKeys();
    const { target } = await subscriber();
    for (const status of [404, 410]) {
      answer(status, 'gone');
      expect(await sendPush(target, message, { keys, contact })).toBe('gone');
    }
    answer(403, '<html><b>the VAPID   credentials</b> do not match</html>');
    const refused = await sendPush(target, message, { keys, contact }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(PushError);
    expect(refused).toMatchObject({ status: 403 });
    expect((refused as Error).message).toContain('answered 403: the VAPID credentials do not match. Fix: Send with the keys');
    // Where it points to is not followed.
    answer(302);
    await expect(sendPush(target, message, { keys, contact })).rejects.toThrow('answered 302');
  });

  it('takes no address that only the server can reach', async () => {
    const keys = await createPushKeys();
    const { target } = await subscriber();
    answer(201);
    for (const endpoint of [
      'http://push.example.net/a', 'https://localhost/a', 'https://127.0.0.1/a', 'https://[::1]/a', 'https://2130706433/a', 'https://metadata.google.internal/a',
      'https://printer.local/a', 'https://push.example.net:8443/a', 'https://me@push.example.net/a', '/a', '',
    ]) {
      await expect(sendPush({ ...target, endpoint }, message, { keys, contact })).rejects.toThrow('no address of a push service');
    }
    expect(sent).toEqual([]);
  });

  it('says what is wrong with what it is given', async () => {
    const keys = await createPushKeys();
    const { target } = await subscriber();
    answer(201);
    const send = (changed: { target?: unknown; message?: object; keys?: PushKeys; contact?: string }) => (
      sendPush((changed.target ?? target) as PushTarget, { ...message, ...changed.message }, { keys: changed.keys ?? keys, contact: changed.contact ?? contact })
    );
    await expect(send({ contact: 'help@example.com' })).rejects.toThrow('mailto:');
    await expect(send({ message: { title: '' } })).rejects.toThrow('`title`');
    await expect(send({ message: { navigate: undefined } })).rejects.toThrow('`navigate`');
    await expect(send({ message: { body: 'é'.repeat(MOST_BYTES / 2) } })).rejects.toThrow('Send less');
    await expect(send({ target: { endpoint: target.endpoint } })).rejects.toThrow('not only its endpoint');
    await expect(send({ target: { ...target, keys: { ...target.keys, auth: 'short' } } })).rejects.toThrow('not only its endpoint');
    // A setting that the server did not read.
    await expect(send({ keys: { publicKey: keys.publicKey, privateKey: undefined as never } })).rejects.toThrow('no private key');
    await expect(send({ keys: { publicKey: '', privateKey: keys.privateKey } })).rejects.toThrow('no public key');
    // The private key is said nowhere.
    const wrong = await send({ keys: { publicKey: keys.publicKey, privateKey: 'not-a-key' } }).catch((error: unknown) => error as Error);
    expect((wrong as Error).message).toContain('auwla push-keys');
    expect((wrong as Error).message).not.toContain('not-a-key');
    expect(sent).toEqual([]);
  });

  it('takes a message as long as a push service does', async () => {
    const keys = await createPushKeys();
    const { target, open } = await subscriber();
    answer(201);
    const empty = JSON.stringify({ web_push: 8030, notification: { ...message, body: '' } }).length;
    const body = 'a'.repeat(MOST_BYTES - empty);
    await sendPush(target, { ...message, body }, { keys, contact });
    expect(sent[0]!.init.body.length).toBe(4096);
    expect(await open(sent[0]!.init.body)).toMatchObject({ notification: { body } });
  });
});
