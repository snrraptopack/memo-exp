import { createCipheriv, randomBytes } from 'node:crypto';
import type { ExchangeId } from '../../src/members/exchanges/exchanges';

export interface ExchangeCredentials {
  apiKey: string;
  secret: string;
  passphrase: string;
}

export function credentialEncryptionKey() {
  const value = process.env.TRIAXIS_EXCHANGE_KEY?.trim();
  if (!value || !/^[A-Za-z0-9+/]{43}=$/.test(value)) return null;
  return Buffer.from(value, 'base64');
}

export function sealCredentials(key: Buffer, memberId: string, exchange: ExchangeId, credentials: ExchangeCredentials) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify([memberId, exchange, 'demo'])));
  const sealed = Buffer.concat([cipher.update(JSON.stringify(credentials), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64');
}

export function readCredentials(exchange: ExchangeId, input: unknown): ExchangeCredentials | null {
  if (!input || typeof input !== 'object') return null;
  const { apiKey, secret, passphrase } = input as Partial<ExchangeCredentials>;
  if (!validCredential(apiKey) || apiKey.length <= 4 || !validCredential(secret)) return null;
  if (exchange === 'okx') {
    if (!validCredential(passphrase)) return null;
    return { apiKey, secret, passphrase };
  }

  return { apiKey, secret, passphrase: '' };
}

function validCredential(value: unknown): value is string {
  return typeof value === 'string' && /^[!-~]{1,256}$/.test(value);
}
