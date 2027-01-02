/**
 * A certificate for `localhost`, made anew for each check. A browser speaks HTTP/2 only over TLS, and a page that loads over
 * HTTP/1.1, six files at a time, is no measure of a deployed one. Only the browser that the check opens accepts it.
 *
 * Node can sign, but not write a certificate, so its few fields are written here (DER, RFC 5280).
 */
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';

const SEQUENCE = 0x30;
const SET = 0x31;
const INTEGER = 0x02;
const BIT_STRING = 0x03;
const OBJECT_ID = 0x06;
const TEXT = 0x0c;
const TIME = 0x17;
/** The version comes as a field of its own, numbered 0. */
const VERSION = 0xa0;

/** ecdsa-with-SHA256. */
const SIGNED_WITH = Buffer.from([0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02]);
const COMMON_NAME = Buffer.from([0x55, 0x04, 0x03]);

const DAY = 24 * 60 * 60 * 1000;

function field(tag: number, ...parts: readonly Uint8Array[]): Buffer {
  const content = Buffer.concat(parts);
  const { length } = content;

  if (length < 0x80) return Buffer.concat([Buffer.from([tag, length]), content]);

  const bytes: number[] = [];
  for (let rest = length; rest > 0; rest >>= 8) bytes.unshift(rest & 0xff);
  return Buffer.concat([Buffer.from([tag, 0x80 | bytes.length, ...bytes]), content]);
}

/** `270101120000Z`. */
function time(at: number): Buffer {
  const digits = new Date(at).toISOString().replace(/\D/g, '').slice(2, 14);
  return field(TIME, Buffer.from(`${digits}Z`));
}

export interface Certificate {
  /** Both as PEM texts. */
  readonly key: string;
  readonly cert: string;
}

export function localCertificate(now = Date.now()): Certificate {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });

  const algorithm = field(SEQUENCE, field(OBJECT_ID, SIGNED_WITH));
  const name = field(SEQUENCE, field(SET, field(SEQUENCE, field(OBJECT_ID, COMMON_NAME), field(TEXT, Buffer.from('localhost')))));
  // The first bit stays clear: a serial number is never negative.
  const serial = randomBytes(8);
  serial[0] = (serial[0]! & 0x7f) | 0x01;

  const facts = field(
    SEQUENCE,
    field(VERSION, field(INTEGER, Buffer.from([2]))),
    field(INTEGER, serial),
    algorithm,
    name,
    field(SEQUENCE, time(now - DAY), time(now + DAY)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
  );

  const signature = sign('sha256', facts, privateKey);
  const certificate = field(SEQUENCE, facts, algorithm, field(BIT_STRING, Buffer.from([0]), signature));
  const lines = certificate.toString('base64').match(/.{1,64}/g)!.join('\n');

  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    cert: `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`,
  };
}
