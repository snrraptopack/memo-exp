import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test';
import { getMigrations } from 'better-auth/db/migration';
import { createHmac } from 'node:crypto';
import { getAuth } from '../server/auth/auth';
import { demoExchangeConnections } from '../server/database/schema';
import { triaxisDatabase } from '../server/database/sqlite';
import { demoConnectionsFor, linkDemoExchange, unlinkDemoExchange } from '../server/exchanges/connections';

const env = {
  TRIAXIS_DESK_DB: process.env.TRIAXIS_DESK_DB,
  TRIAXIS_EXCHANGE_KEY: process.env.TRIAXIS_EXCHANGE_KEY,
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
};
const credentials = { apiKey: 'demo-key-abcd', secret: 'demo-private-secret', passphrase: 'demo-passphrase' };
let memberId: string;

beforeAll(async () => {
  process.env.TRIAXIS_DESK_DB = ':memory:';
  process.env.TRIAXIS_EXCHANGE_KEY = Buffer.alloc(32, 17).toString('base64');
  process.env.BETTER_AUTH_SECRET = 'local-triaxis-test-key-exchanges-only';
  const auth = getAuth();
  await (await getMigrations(auth.options)).runMigrations();
  const { user } = await auth.api.createUser({ body: {
    email: 'exchange@example.test', name: 'Demo member', password: 'Demo-Member-Password', role: 'user',
  } });
  memberId = user.id;
});

afterAll(() => {
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

test('validates demo keys, stores only encrypted credentials and scopes the connection to its member', async () => {
  const send = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ code: '0', data: [{ acctLv: '2', perm: 'read_only,trade,withdraw' }] }))
    .mockResolvedValueOnce(Response.json({ code: '0', data: [{ acctLv: '1', perm: 'read_only,trade' }] }))
    .mockResolvedValueOnce(Response.json({ code: '0', data: [{ acctLv: '2', perm: 'read_only,trade' }] }))
    .mockResolvedValueOnce(Response.json({ canTrade: true }))
    .mockResolvedValueOnce(Response.json({ canTrade: true }));

  expect(await linkDemoExchange(memberId, 'okx', credentials)).toHaveProperty('status', 400);
  expect(await linkDemoExchange(memberId, 'okx', credentials)).toHaveProperty('status', 400);
  expect(demoConnectionsFor(memberId).linked).toEqual([]);
  expect(await linkDemoExchange(memberId, 'okx', credentials)).toEqual({ exchange: 'okx' });
  expect(await linkDemoExchange(memberId, 'binance', credentials)).toEqual({ exchange: 'binance' });
  expect(await linkDemoExchange(memberId, 'binance', credentials)).toHaveProperty('status', 409);

  const [okxUrl, okxInit] = send.mock.calls[2]!;
  const [binanceUrl, binanceInit] = send.mock.calls[3]!;
  send.mockRestore();

  expect(okxUrl).toBe('https://openapi.okx.com/api/v5/account/config');
  const okxHeaders = new Headers(okxInit?.headers);
  expect(okxHeaders.get('x-simulated-trading')).toBe('1');
  expect(okxHeaders.get('ok-access-passphrase')).toBe(credentials.passphrase);
  const timestamp = okxHeaders.get('ok-access-timestamp');
  const okxSignature = createHmac('sha256', credentials.secret).update(`${timestamp}GET/api/v5/account/config`).digest('base64');
  expect(okxHeaders.get('ok-access-sign')).toBe(okxSignature);

  const url = new URL(String(binanceUrl));
  expect(url.origin).toBe('https://demo-fapi.binance.com');
  expect(url.pathname).toBe('/fapi/v1/accountConfig');
  expect(new Headers(binanceInit?.headers).get('x-mbx-apikey')).toBe(credentials.apiKey);
  const signature = url.searchParams.get('signature');
  url.searchParams.delete('signature');
  expect(signature).toBe(createHmac('sha256', credentials.secret).update(url.searchParams.toString()).digest('hex'));

  const stored = triaxisDatabase().select().from(demoExchangeConnections).all();
  for (const connection of stored) {
    expect(connection.sealedCredentials).not.toContain(credentials.apiKey);
    expect(connection.sealedCredentials).not.toContain(credentials.secret);
  }
  expect(stored[0]?.sealedCredentials).not.toBe(stored[1]?.sealedCredentials);
  expect(demoConnectionsFor(memberId).linked).toContainEqual({ exchange: 'okx', keySuffix: 'abcd' });
  expect(demoConnectionsFor('other-member').linked).toEqual([]);
  unlinkDemoExchange('other-member', 'okx');
  expect(demoConnectionsFor(memberId).linked).toHaveLength(2);
  unlinkDemoExchange(memberId, 'okx');
  expect(demoConnectionsFor(memberId).linked).toEqual([{ exchange: 'binance', keySuffix: 'abcd' }]);
});
