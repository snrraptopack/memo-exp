import { error } from '@auwla/server';
import { and, eq } from 'drizzle-orm';
import { isExchange, type ExchangeId } from '../../src/members/exchanges/exchanges';
import { demoExchangeConnections } from '../database/schema';
import { triaxisDatabase } from '../database/sqlite';
import { credentialEncryptionKey, readCredentials, sealCredentials } from './credentials';
import { checkBinanceDemo } from './providers/binance';
import { checkOkxDemo } from './providers/okx';

const connections = demoExchangeConnections;

const checkDemoCredentials = {
  binance: checkBinanceDemo,
  okx: checkOkxDemo,
};

export function demoConnectionsFor(memberId: string) {
  const linked = triaxisDatabase()
    .select({ exchange: connections.exchange, keySuffix: connections.keySuffix })
    .from(connections)
    .where(eq(connections.memberId, memberId))
    .all();

  return { 
    linked, 
    configured: credentialEncryptionKey() !== null 
  };
}

export async function linkDemoExchange(memberId: string, exchange: unknown, input: unknown) {
  if (!isExchange(exchange)){
     return invalidExchange();
  }
  const key = credentialEncryptionKey();

  if (!key) {
    return error({ message: 'Demo exchange connections are temporarily unavailable.' }, { status: 503 });
  }

  const credentials = readCredentials(exchange, input);

  if (!credentials) {
    return error({ message: 'Enter the API key and secret from your demo account, plus the passphrase where required.' }, { status: 400 });
  }

  const check = await checkDemoCredentials[exchange](credentials);

  if (check === 'unavailable') {
    return error({ message: 'The exchange is temporarily unavailable. Try again shortly.' }, { status: 503 });
  }

  if (check === 'permissions') {
    return error({ message: 'Use a futures demo key with trading enabled and withdrawals disabled.' }, { status: 400 });
  }

  if (check === 'futures-required') {
    return error({ message: 'Switch your OKX demo account to a futures-capable mode, then reconnect it.' }, { status: 400 });
  }

  if (check === 'rejected') {
    return error({ message: 'The exchange rejected these credentials. Check that they belong to your futures demo account.' }, { status: 400 });
  }

  const inserted = triaxisDatabase().insert(connections).values({
    memberId,
    exchange,
    keySuffix: credentials.apiKey.slice(-4),
    sealedCredentials: sealCredentials(key, memberId, exchange, credentials),
  })
    .onConflictDoNothing()
    .returning({ exchange: connections.exchange })
    .get();

  if (!inserted) {
    return error({ message: 'This exchange is already connected. Disconnect it before linking a new demo key.' }, { status: 409 });
  }
  return inserted;
}

export function unlinkDemoExchange(memberId: string, exchange: unknown) {
  if (!isExchange(exchange)){
     return invalidExchange();
  }
  triaxisDatabase()
  .delete(connections)
  .where(connectionFor(memberId, exchange))
  .run();
  
  return { exchange };
}

function connectionFor(memberId: string, exchange: ExchangeId) {
  return and(eq(connections.memberId, memberId), eq(connections.exchange, exchange));
}

function invalidExchange() {
  return error({ message: 'Select a supported demo exchange.' }, { status: 400 });
}
